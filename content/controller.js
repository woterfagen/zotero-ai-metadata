/* global Zotero */
/*
 * Orchestration for "使用AI查找文献信息".
 *
 * Flow: locate the PDF -> read text-layer pages from both ends toward the
 * middle -> OCR only pages whose text layer is unusable -> ask the model ->
 * stop as soon as the result is searchable and confident enough -> show a
 * confirmation preview -> fill the Zotero item.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});
  const TITLE = "使用AI查找文献信息";
  let running = false;

  function debug(message) {
    try {
      if (root.settings.get("debug")) Zotero.debug("[AIMetadata] " + message);
    }
    catch (e) {}
  }

  function makeProgress(initial) {
    let pw = null;
    try {
      pw = new Zotero.ProgressWindow({ closeOnClick: false });
      pw.changeHeadline(TITLE);
      pw.addDescription(initial || "正在准备…");
      pw.show();
    }
    catch (e) {
      pw = null;
    }
    return {
      setStatus(text) {
        if (!pw) return;
        try {
          pw.changeHeadline(TITLE, null, " · " + text);
        }
        catch (e) {}
      },
      close() {
        if (!pw) return;
        try { pw.close(); }
        catch (e) {}
        pw = null;
      },
    };
  }

  function notify(title, details, ms) {
    try {
      const pw = new Zotero.ProgressWindow({ closeOnClick: true });
      pw.changeHeadline(title);
      if (details) pw.addDescription(details);
      pw.show();
      pw.startCloseTimer(ms || 7000);
    }
    catch (e) {}
  }

  function safeField(item, field) {
    try {
      return String(item.getField(field) || "").trim();
    }
    catch (e) {
      return "";
    }
  }

  function itemSummary(item) {
    if (!item) return null;
    let creators = "";
    try {
      creators = item.getCreators().map((creator) => {
        const name = [creator.firstName, creator.lastName].filter(Boolean).join(" ");
        return creator.name || name;
      }).filter(Boolean).join(", ");
    }
    catch (e) {}
    let itemType = "";
    try {
      itemType = Zotero.ItemTypes.getName(item.itemTypeID) || "";
    }
    catch (e) {}
    const date = safeField(item, "date");
    const yearMatch = date.match(/(1[5-9]\d{2}|20\d{2}|21\d{2})/);
    return {
      title: safeField(item, "title"),
      creators,
      year: yearMatch ? yearMatch[1] : "",
      itemType,
    };
  }

  function asTextPages(textResultPage) {
    const text = root.core.truncatePageText(textResultPage.text, root.settings.get("read.pageChars"));
    return {
      index: textResultPage.index,
      text,
      source: "text",
      truncated: text.length !== root.core.cleanMultiline(textResultPage.text).length,
    };
  }

  function asOcrPage(page) {
    const text = root.core.truncatePageText(page.text, root.settings.get("read.pageChars"));
    return {
      index: page.index,
      text,
      source: "ocr",
      truncated: text.length !== root.core.cleanMultiline(page.text).length,
    };
  }

  async function extractMetadata(pages, info, fallbackType, config, readReason) {
    const messages = root.prompts.buildExtractionMessages(info, pages, { readReason });
    let maxTokens = Math.max(512, Math.min(8192, Number(config.maxTokens) || 4096));
    let lastRaw = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await root.api.requestChat(config, messages, { maxTokens, temperature: 0.1 });
      lastRaw = result.content;
      const parsed = root.api.extractJsonObject(result.content)
        || root.api.extractJsonObject(result.reasoning);
      if (parsed) {
        const metadata = root.core.normalizeMetadata(parsed, fallbackType);
        debug(`model reply parsed: type=${metadata.type} confidence=${metadata.confidence}`
          + ` pages=${pages.map((p) => p.index + 1).join(",")}`);
        return metadata;
      }
      if (result.finishReason === "length" && attempt === 0 && maxTokens < 8192) {
        maxTokens = Math.min(8192, maxTokens * 2);
        debug("JSON was truncated; retrying with max_tokens=" + maxTokens);
        continue;
      }
      break;
    }
    const snippet = String(lastRaw || "").replace(/\s+/g, " ").slice(0, 200);
    throw new Error("AI 返回的内容无法解析为 JSON。" + (snippet ? " 返回开头：" + snippet : ""));
  }

  function isSearchableConfident(metadata, minConfidence) {
    return !!metadata
      && metadata.readable !== false
      && root.core.isSearchable(metadata)
      && Number(metadata.confidence || 0) >= minConfidence;
  }

  function mergeCandidate(best, incoming) {
    if (!best) return incoming;
    if (best.readable === false && incoming.readable !== false) return incoming;
    const merged = root.core.mergeMetadata(incoming, best);
    merged.confidence = Math.max(Number(best.confidence) || 0, Number(incoming.confidence) || 0);
    merged.readable = best.readable !== false || incoming.readable !== false;
    // The best candidate usually contains the title; a later batch may supply
    // an identifier that was not on the first pages.
    for (const key of ["doi", "isbn", "issn", "arxivId", "venue", "volume", "issue", "pages"]) {
      if (!merged[key] && incoming[key]) merged[key] = incoming[key];
    }
    return merged;
  }

  async function findMetadata(window, attachment, path, target, progress) {
    const batchSize = root.settings.asInt(root.settings.get("read.batchSize"), 1, 6, 2);
    const maxPages = root.settings.asInt(root.settings.get("read.maxPages"), 1, 100, 12);
    const frontPages = root.settings.asInt(root.settings.get("read.frontPages"), 0, 30, 10);
    const minConfidence = root.settings.asFloat(root.settings.get("read.minConfidence"), 0, 1, 0.65);
    const enrichPages = root.settings.asInt(root.settings.get("read.enrichPages"), 0, 30, 6);
    const ocrLimit = root.settings.asInt(root.settings.get("ocr.maxPages"), 0, 50, 4);
    const config = root.settings.getApiConfig("api");
    if (!config.key) throw new Error("未配置 API Key。请打开 Zotero 设置 → AI 文献信息 填写。");
    if (!config.baseUrl || !config.model) throw new Error("未配置 API 地址或模型名。请打开 Zotero 设置 → AI 文献信息 填写。");
    const fallbackType = target ? safeItemType(target) : "";
    const info = itemSummary(target);

    progress.setStatus("正在打开 PDF 并探测页数");
    const probe = await root.pdf.readTextBatch(attachment, [0]);
    const totalPages = Math.max(1, Number(probe.totalPages) || 1);
    const pageCap = Math.min(maxPages, totalPages);
    const plan = root.core.makePagePlan(totalPages, batchSize, pageCap, frontPages);
    const frontBatchCount = Math.ceil(Math.min(totalPages, pageCap, frontPages) / batchSize);
    debug(`totalPages=${totalPages} frontPages=${frontPages} frontBatches=${frontBatchCount}`
      + ` plan=${plan.map((b) => b.map((p) => p + 1).join(",")).join(" | ")}`);
    if (!plan.length) throw new Error("无法从 PDF 读取页面。");

    let best = null;
    let scanned = 0;
    let ocrUsed = 0;
    let pagesWithContent = 0;
    let lastOcrError = "";
    let enrichmentPlanned = false;
    let enrichmentStartIndex = -1;
    let enrichmentPages = 0;
    const scannedSet = new Set();
    const ocrEnabled = !!root.settings.get("ocr.enabled");

    for (let batchIndex = 0; batchIndex < plan.length; batchIndex++) {
      const batch = plan[batchIndex];
      if (enrichmentStartIndex >= 0 && batchIndex >= enrichmentStartIndex) {
        enrichmentPages += batch.length;
      }
      const isFrontPhase = batchIndex < frontBatchCount;
      const isEnrichmentPhase = enrichmentStartIndex >= 0 && batchIndex >= enrichmentStartIndex;
      const stageLabel = isFrontPhase
        ? "开头顺序读取"
        : (isEnrichmentPhase ? "补读字段页面" : "首尾交替读取");
      progress.setStatus(`${stageLabel}${root.core.formatBatchPages(batch)}（第 ${batchIndex + 1}/${plan.length} 批）`);
      const textResult = await root.pdf.readTextBatch(attachment, batch);
      const pagesOut = [];
      const needOcr = [];
      for (const page of textResult.pages) {
        if (page.usable) pagesOut.push(asTextPages(page));
        else needOcr.push(page.index);
      }
      scanned += batch.length;
      for (const pageIndex of batch) scannedSet.add(pageIndex);
      pagesWithContent += pagesOut.length;

      if (needOcr.length) {
        if (!ocrEnabled) {
          debug(`pages without usable text (OCR disabled): ${needOcr.map((p) => p + 1).join(",")}`);
        }
        else {
          const allowed = needOcr.slice(0, Math.max(0, ocrLimit - ocrUsed));
          const skipped = needOcr.length - allowed.length;
          if (skipped > 0) debug(`OCR page limit reached; skipping ${skipped} page(s) this run`);
          if (allowed.length) {
            progress.setStatus(`第 ${allowed.map((p) => p + 1).join("、")} 页无可用文字层，正在 OCR`);
            try {
              const recognized = await root.ocr.recognizePages(window, attachment, path, allowed, (p) => {
                progress.setStatus(`正在 OCR 第 ${p.page} 页（${p.current}/${p.total}）`);
              });
              for (const page of recognized) {
                pagesOut.push(asOcrPage(page));
                ocrUsed++;
                pagesWithContent++;
              }
            }
            catch (e) {
              lastOcrError = String((e && e.message) || e);
              debug("OCR failed: " + lastOcrError);
            }
          }
        }
      }

      pagesOut.sort((a, b) => a.index - b.index);
      if (!pagesOut.length) continue;

      progress.setStatus(`正在请 AI 识别文献信息（第 ${batchIndex + 1} 批）`);
      const readReason = `这是${stageLabel}阶段的第 ${batchIndex + 1} 批，共计划读取 ${plan.length} 批；`
        + `本批页面为 ${root.core.formatBatchPages(pagesOut.map((p) => p.index))}。`;
      const metadata = await extractMetadata(pagesOut, info, fallbackType, config, readReason);
      best = mergeCandidate(best, metadata);
      if (isSearchableConfident(best, minConfidence)) {
        // Even if the first pages already look searchable, finish the initial
        // front-matter window.  The copyright page often lists ISBN, edition,
        // original publisher, etc., which are needed for a complete record.
        if (isFrontPhase && batchIndex + 1 < frontBatchCount) {
          debug(`searchable result found early; finishing front pages (${frontBatchCount} batches)`);
          continue;
        }
        if (!enrichmentPlanned) {
          enrichmentPlanned = true;
          const extraCap = Math.max(0, Math.min(enrichPages, maxPages - scanned));
          const extraPlan = extraCap > 0
            ? root.core.makeEnrichmentPlan(totalPages, scannedSet, batchSize, extraCap)
            : [];
          if (extraPlan.length) {
            enrichmentStartIndex = plan.length;
            plan.push(...extraPlan);
            const pages = extraPlan.flat().map((p) => p + 1).join("、");
            debug(`searchable found; reading ${pages} for field enrichment`);
            progress.setStatus(`已找到可检索信息，追加阅读第 ${pages} 页补全字段`);
            continue;
          }
        }
        debug("stop: searchable result found with confidence " + best.confidence);
        break;
      }
    }

    if (!best || !root.core.isSearchable(best)) {
      if (lastOcrError) {
        throw new Error("PDF 没有可用文本层，OCR 回退也失败了：" + lastOcrError);
      }
      if (!pagesWithContent) {
        throw new Error("未能从 PDF 读取到可用文字（文字层为空，且 OCR 未得到有效内容）。"
          + "可在设置中启用 OCR 并配置支持图片的模型后重试。");
      }
      throw new Error(`已读取 ${scanned} 页，但未能识别出足够可检索的文献信息（标题/作者/年份或 DOI/ISBN/arXiv）。`
        + "可在设置中增大读取页数后重试。");
    }

    return {
      metadata: best,
      info: {
        pagesScanned: scanned,
        totalPages,
        ocrPages: ocrUsed,
        enrichmentPages,
        verifiedBy: "AI 识别",
        stoppedEarly: scanned < totalPages,
      },
    };
  }

  function safeItemType(item) {
    try {
      const type = Zotero.ItemTypes.getName(item.itemTypeID) || "";
      return type === "document" ? "" : type;
    }
    catch (e) {
      return "";
    }
  }

  function newItemFor(metadata, libraryID) {
    let type = metadata.type || "journalArticle";
    try {
      if (!Zotero.ItemTypes.getID(type)) type = "journalArticle";
    }
    catch (e) {
      type = "journalArticle";
    }
    const item = new Zotero.Item(type);
    item.libraryID = libraryID;
    return item;
  }

  async function run(window, selectedItems) {
    if (running) {
      root.dialog.alertMessage(window, TITLE, "已有一个 AI 查找任务正在进行，请稍候。");
      return;
    }
    running = true;
    let progress = null;
    try {
      const items = Array.isArray(selectedItems) ? selectedItems : [];
      const selected = items.find(Boolean);
      if (!selected) {
        root.dialog.alertMessage(window, TITLE, "请先选择一条文献或一个 PDF 附件。");
        return;
      }
      progress = makeProgress("正在定位 PDF 文件…");
      const resolved = await root.pdf.resolvePdfForItem(selected);
      if (!resolved) {
        throw new Error("所选条目没有找到可读取的 PDF 附件。请右键点击 PDF 附件，或右键其父条目后重试。");
      }
      const { attachment, target, path } = resolved;
      const found = await findMetadata(window, attachment, path, target, progress);
      const metadata = found.metadata;
      const overwrite = !!root.settings.get("write.overwrite");
      const isOrphan = !target;
      let previewItem;
      if (isOrphan) {
        previewItem = newItemFor(metadata, attachment.libraryID);
      }
      else {
        previewItem = target;
      }
      const changes = root.apply.computeChanges(previewItem, metadata, isOrphan ? true : overwrite);
      progress.close();
      progress = null;

      if (!changes.length) {
        root.dialog.alertMessage(window, TITLE,
          "AI 识别到以下信息，但当前设置只补全空白字段，而条目对应字段已有内容，因此没有可写入的字段。\n\n"
          + root.core.previewText(metadata, found.info)
          + "\n\n如需覆盖已有字段，请在 Zotero 设置 → AI 文献信息 中勾选“覆盖已有字段”。");
        return;
      }

      let modeText;
      if (isOrphan) {
        modeText = `这个 PDF 没有父条目。确认后将新建一条${root.core.typeLabel(metadata.type || "journalArticle")}，并把 PDF 挂到新条目下。将写入 ${changes.length} 项：`
          + "\n" + root.apply.changesText(changes);
      }
      else if (overwrite) {
        modeText = `将用 AI 结果覆盖以下 ${changes.length} 项：\n` + root.apply.changesText(changes);
      }
      else {
        modeText = `将只补全以下 ${changes.length} 个空白字段（已有内容保持不变）：\n` + root.apply.changesText(changes);
      }
      const lowConfidence = Number(metadata.confidence || 0) < root.settings.asFloat(
        root.settings.get("read.minConfidence"), 0, 1, 0.65
      );
      const warning = lowConfidence
        ? `AI 置信度较低（${Math.round(Number(metadata.confidence || 0) * 100)}%）。请仔细核对标题、作者和年份后再写入。`
        : "";
      const ok = await root.dialog.confirmMetadata(window, {
        metadata,
        info: found.info,
        modeText,
        warning,
      });
      if (!ok) return;

      let item = target;
      let applied;
      if (isOrphan) {
        item = newItemFor(metadata, attachment.libraryID);
        const newChanges = root.apply.computeChanges(item, metadata, true);
        applied = await root.apply.applyChanges(item, newChanges);
        attachment.parentItemID = item.id;
        await attachment.saveTx();
        try {
          const pane = window.ZoteroPane || Zotero.getActiveZoteroPane();
          if (pane) await pane.selectItem(item.id);
        }
        catch (e) {}
      }
      else {
        applied = await root.apply.applyChanges(item, changes);
      }
      notify("已写入 AI 识别结果",
        `已${isOrphan ? "新建条目并" : ""}补全 ${applied.length} 项${metadata.title ? "：" + metadata.title : ""}`, 8000);
    }
    catch (e) {
      if (progress) progress.close();
      progress = null;
      const message = String((e && e.message) || e || "未知错误");
      debug("run failed: " + message);
      root.dialog.alertMessage(window, TITLE, message);
    }
    finally {
      if (progress) progress.close();
      running = false;
    }
  }

  root.controller = { run, findMetadata, extractMetadata, mergeCandidate };
})();
