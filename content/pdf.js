/* global Zotero, IOUtils, ChromeUtils */
/*
 * PDF access:
 *  - text-layer extraction goes through Zotero's own PDF worker, one page
 *    index array at a time;
 *  - page rasterization uses the PDF.js build shipped with Zotero's reader,
 *    and is only needed when a page has no usable text layer.
 *
 * PDF.js is imported first inside a dedicated Worker: in recent Zotero
 * versions it patches built-in prototypes at load time, which fails in the
 * parent-process chrome scope.  A direct import is kept only as a fallback.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});
  const PDFJS_CANDIDATES = [
    "resource://zotero/reader/pdf/build/pdf.mjs",
    "resource://zotero/pdf.js/build/pdf.mjs",
  ];
  const moduleCache = new WeakMap();
  const workerSourceCache = new Map();

  async function resolvePdfForItem(item) {
    if (!item) return null;
    let attachment = null;
    let target = null;
    try {
      if (item.isAttachment && item.isAttachment()) {
        const parent = item.parentItemID ? await Zotero.Items.getAsync(item.parentItemID) : null;
        if (parent) {
          target = parent;
          attachment = item;
        }
        else {
          target = null;
          attachment = item;
        }
      }
      else {
        target = item;
        const ids = item.getAttachments ? item.getAttachments() : [];
        const candidates = await Zotero.Items.getAsync(ids);
        const pdfs = candidates.filter((candidate) => candidate && candidate.isAttachment
          && String(candidate.attachmentContentType || "").toLowerCase().includes("pdf"));
        if (!pdfs.length) return null;
        // Prefer a PDF that actually exists on disk.
        for (const candidate of pdfs) {
          const path = await candidate.getFilePathAsync();
          if (path) {
            attachment = candidate;
            break;
          }
        }
        if (!attachment) attachment = pdfs[0];
      }
    }
    catch (e) {
      return null;
    }
    if (!attachment || !attachment.isAttachment || !attachment.isAttachment()) return null;
    let path;
    try {
      path = await attachment.getFilePathAsync();
    }
    catch (e) {
      path = null;
    }
    if (!path) return null;
    return { attachment, target, path };
  }

  async function getFullText(attachment, pages) {
    if (!Zotero.PDFWorker || typeof Zotero.PDFWorker.getFullText !== "function") {
      throw new Error("当前 Zotero 版本不支持 PDF 全文提取接口（PDFWorker.getFullText）。");
    }
    const result = await Zotero.PDFWorker.getFullText(attachment.id, pages, false);
    const raw = String((result && result.text) || "");
    const parts = raw ? raw.split("\f") : [];
    const totalPages = Number(result && result.totalPages) || 0;
    const out = [];
    const supplied = Array.isArray(pages) ? pages : [];
    for (let i = 0; i < supplied.length; i++) {
      out.push({ index: supplied[i], text: parts[i] != null ? parts[i] : "" });
    }
    // If a provider ignores the page array, fall back to positional mapping.
    if (!out.length && parts.length) {
      for (let i = 0; i < parts.length; i++) out.push({ index: i, text: parts[i] });
    }
    return { pages: out, totalPages };
  }

  async function readTextBatch(attachment, pages) {
    const result = await getFullText(attachment, pages);
    const out = result.pages.map((page) => {
      const quality = root.core.textQuality(page.text);
      return {
        index: page.index,
        text: page.text,
        quality,
        usable: root.core.isUsableText(page.text),
      };
    });
    return { pages: out, totalPages: result.totalPages };
  }

  async function loadPdfjs(window) {
    if (window && moduleCache.has(window)) return moduleCache.get(window);
    let lastError = null;
    for (const url of PDFJS_CANDIDATES) {
      try {
        const loader = (window && window.ChromeUtils && window.ChromeUtils.importESModule)
          || (typeof ChromeUtils !== "undefined" && ChromeUtils.importESModule);
        if (!loader) throw new Error("ChromeUtils.importESModule 不可用");
        const pdfjs = loader.call(window && window.ChromeUtils ? window.ChromeUtils : ChromeUtils, url);
        if (!pdfjs || typeof pdfjs.getDocument !== "function") {
          throw new Error("PDF.js 模块缺少 getDocument");
        }
        if (pdfjs.GlobalWorkerOptions) {
          try {
            pdfjs.GlobalWorkerOptions.workerSrc = url.replace(/pdf\.mjs$/, "pdf.worker.mjs");
          }
          catch (e) {}
        }
        if (window) moduleCache.set(window, pdfjs);
        return pdfjs;
      }
      catch (e) {
        lastError = e;
      }
    }
    throw new Error("无法加载 Zotero 内置 PDF 渲染模块，OCR 不可用：" + String((lastError && lastError.message) || lastError
      || "未知错误"));
  }

  async function readPdfBytes(path) {
    if (typeof IOUtils !== "undefined" && IOUtils.read) {
      try {
        return await IOUtils.read(path);
      }
      catch (e) {}
    }
    if (Zotero.File && Zotero.File.getBinaryContentsAsync) {
      const binary = await Zotero.File.getBinaryContentsAsync(path);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    throw new Error("无法读取 PDF 文件字节");
  }

  async function getWorkerSource() {
    const url = String(root.rootURI || "") + "content/pdf-render-worker.js";
    if (workerSourceCache.has(url)) return workerSourceCache.get(url);
    let lastError = null;
    try {
      const response = await fetch(url);
      if (response.ok) {
        const text = await response.text();
        if (text) {
          workerSourceCache.set(url, text);
          return text;
        }
      }
    }
    catch (e) {
      lastError = e;
    }
    try {
      if (Zotero.File && Zotero.File.getContentsAsync) {
        const text = await Zotero.File.getContentsAsync(url);
        if (text) {
          workerSourceCache.set(url, text);
          return text;
        }
      }
    }
    catch (e) {
      lastError = e;
    }
    throw new Error("无法读取页面渲染脚本：" + String((lastError && lastError.message) || lastError || "未知错误"));
  }

  /**
   * Render one page in a dedicated Worker and return a JPEG data URL.
   * A new Worker is created per call so OCR state is never shared.
   */
  async function renderPageInWorker(window, path, pageIndex, targetWidth) {
    if (!window || typeof window.Worker !== "function") {
      throw new Error("当前环境不支持 Worker");
    }
    const source = await getWorkerSource();
    const blob = new window.Blob([source], { type: "text/javascript" });
    const blobUrl = window.URL.createObjectURL(blob);
    const worker = new window.Worker(blobUrl);
    let timer = null;
    try {
      const bytes = await readPdfBytes(path);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const result = await new Promise((resolve, reject) => {
        timer = window.setTimeout(() => reject(new Error("页面渲染超时")), 90000);
        worker.onmessage = (event) => {
          const message = (event && event.data) || {};
          if (message.type === "rendered") resolve(message);
          else if (message.type === "error") reject(new Error(message.error || "PDF.js 工作线程渲染失败"));
        };
        worker.onerror = (event) => {
          reject(new Error((event && event.message) || "PDF.js 工作线程异常"));
        };
        worker.postMessage({
          type: "render",
          buffer,
          pageIndex,
          targetWidth,
        }, [buffer]);
      });
      return {
        dataUrl: result.dataUrl,
        width: result.width,
        height: result.height,
        numPages: result.numPages,
      };
    }
    finally {
      if (timer) window.clearTimeout(timer);
      try { worker.terminate(); }
      catch (e) {}
      try { window.URL.revokeObjectURL(blobUrl); }
      catch (e) {}
    }
  }

  /**
   * Fallback used on Zotero builds where PDF.js can be imported directly in
   * the parent-process chrome scope.  Newer builds normally use the Worker
   * path above.
   */
  async function renderPageDirect(window, path, pageIndex) {
    const pdfjs = await loadPdfjs(window);
    const bytes = await readPdfBytes(path);
    const loadingTask = pdfjs.getDocument({
      data: bytes,
      isEvalSupported: false,
      useSystemFonts: true,
      disableFontFace: false,
    });
    let doc;
    try {
      doc = await loadingTask.promise;
      if (pageIndex < 0 || pageIndex >= doc.numPages) {
        throw new Error(`页索引 ${pageIndex + 1} 超出范围（共 ${doc.numPages} 页）`);
      }
      const page = await doc.getPage(pageIndex + 1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.2, Math.max(1, 1600 / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });
      const docEl = window.document;
      const canvas = docEl.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("无法创建画布上下文");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport, canvas }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      try {
        page.cleanup();
      }
      catch (e) {}
      return { dataUrl, width: canvas.width, height: canvas.height, numPages: doc.numPages };
    }
    finally {
      try {
        await loadingTask.destroy();
      }
      catch (e) {}
    }
  }

  /**
   * Render one 0-based page to a JPEG data URL.  The image is capped at about
   * 1600 px wide so a page stays readable without uploading a huge payload.
   */
  async function renderPageToDataUrl(window, path, pageIndex) {
    let workerError = null;
    try {
      return await renderPageInWorker(window, path, pageIndex, 1600);
    }
    catch (e) {
      workerError = e;
    }
    try {
      return await renderPageDirect(window, path, pageIndex);
    }
    catch (e) {
      throw new Error(`Worker 渲染失败：${String((workerError && workerError.message) || workerError)}；`
        + `直接渲染失败：${String((e && e.message) || e)}`);
    }
  }

  root.pdf = {
    resolvePdfForItem,
    getFullText,
    readTextBatch,
    renderPageToDataUrl,
  };
})();
