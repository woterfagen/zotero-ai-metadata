/* global Zotero */
/*
 * Pure metadata helpers.  This file has no Zotero runtime dependency beyond
 * attaching to Zotero.AIMetadata, which makes it directly testable in Node.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});

  const TYPE_ALIASES = {
    article: "journalArticle",
    "journal-article": "journalArticle",
    journalarticle: "journalArticle",
    journal_article: "journalArticle",
    paper: "journalArticle",
    book: "book",
    monograph: "book",
    "book-chapter": "bookSection",
    bookchapter: "bookSection",
    book_chapter: "bookSection",
    chapter: "bookSection",
    "conference-paper": "conferencePaper",
    conferencepaper: "conferencePaper",
    conference_paper: "conferencePaper",
    proceedings: "conferencePaper",
    thesis: "thesis",
    dissertation: "thesis",
    phdthesis: "thesis",
    masters_thesis: "thesis",
    report: "report",
    technical_report: "report",
    preprint: "preprint",
    posted_content: "preprint",
    webpage: "webpage",
    website: "webpage",
    magazine_article: "magazineArticle",
    newspaper_article: "newspaperArticle",
    manuscript: "manuscript",
    document: "document",
  };

  const TYPE_LABELS = {
    journalArticle: "期刊论文",
    book: "图书",
    bookSection: "图书章节",
    conferencePaper: "会议论文",
    thesis: "学位论文",
    report: "报告",
    preprint: "预印本",
    webpage: "网页",
    magazineArticle: "杂志文章",
    newspaperArticle: "报纸文章",
    manuscript: "手稿",
    document: "文档",
  };

  const CREATOR_KEYS = {
    authors: ["authors", "author", "creators"],
    editors: ["editors", "editor"],
    translators: ["translators", "translator"],
    seriesEditors: ["seriesEditors", "seriesEditor"],
    bookAuthors: ["bookAuthors", "bookAuthor"],
    contributors: ["contributors", "contributor"],
    reviewedAuthors: ["reviewedAuthors", "reviewedAuthor"],
  };

  const TEXT_FIELD_ALIASES = {
    shortTitle: ["shortTitle", "short_title"],
    originalDate: ["originalDate", "original_date", "originalYear"],
    journalAbbreviation: ["journalAbbreviation", "journal_abbreviation", "journalAbbr", "journalAbbrv"],
    conferenceName: ["conferenceName", "conference_name"],
    eventPlace: ["eventPlace", "event_place"],
    volume: ["volume"],
    numberOfVolumes: ["numberOfVolumes", "number_of_volumes", "totalVolumes"],
    issue: ["issue", "number"],
    pages: ["pages", "page", "pageRange", "page_range"],
    numPages: ["numPages", "num_pages", "totalPages", "pageCount"],
    edition: ["edition"],
    series: ["series"],
    seriesNumber: ["seriesNumber", "series_number"],
    seriesTitle: ["seriesTitle", "series_title"],
    seriesText: ["seriesText", "series_text"],
    section: ["section"],
    partNumber: ["partNumber", "part_number"],
    partTitle: ["partTitle", "part_title"],
    publisher: ["publisher", "journalPublisher"],
    place: ["place", "location", "publisherPlace"],
    originalPublisher: ["originalPublisher", "original_publisher"],
    originalPlace: ["originalPlace", "original_place"],
    format: ["format", "medium"],
    thesisType: ["thesisType", "thesis_type"],
    reportNumber: ["reportNumber", "report_number", "reportNo"],
    reportType: ["reportType", "report_type"],
    genre: ["genre"],
    websiteType: ["websiteType", "website_type"],
    manuscriptType: ["manuscriptType", "manuscript_type"],
    archive: ["archive"],
    archiveLocation: ["archiveLocation", "archive_location"],
    archiveID: ["archiveID", "archive_id"],
    libraryCatalog: ["libraryCatalog", "library_catalog", "catalog"],
    callNumber: ["callNumber", "call_number"],
    rights: ["rights"],
    citationKey: ["citationKey", "citation_key", "citekey"],
    language: ["language", "lang"],
    doi: ["doi", "DOI"],
    isbn: ["isbn", "ISBN"],
    issn: ["issn", "ISSN"],
    pmid: ["pmid", "PMID"],
    pmcid: ["pmcid", "PMCID"],
    url: ["url", "URL"],
    accessDate: ["accessDate", "access_date", "accessed"],
  };

  // Every plain-text field handled by normalizeMetadata/computeChanges,
  // excluding title/date/venue/abstract/arXiv which have dedicated handling.
  const TEXT_FIELDS = Object.keys(TEXT_FIELD_ALIASES);

  const VENUE_ALIASES = [
    "venue", "journal", "containerTitle", "publicationTitle", "proceedingsTitle",
    "bookTitle", "university", "institution", "repository", "websiteTitle",
  ];

  function cleanSpace(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function cleanMultiline(value) {
    return String(value == null ? "" : value)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function stripAccents(value) {
    try {
      return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    }
    catch (e) {
      return value;
    }
  }

  function normalizeTitle(value) {
    return stripAccents(cleanSpace(value).toLowerCase())
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function titleTokens(value) {
    const normalized = normalizeTitle(value);
    if (!normalized) return [];
    const parts = normalized.split(" ").filter(Boolean);
    // Single-character CJK words do not carry much identity; keep the whole
    // string as one token for CJK titles without spaces.
    if (parts.length === 1 && /[\u3400-\u9fff]/.test(parts[0])) {
      const chars = Array.from(parts[0]);
      const out = new Set();
      for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1]);
      return Array.from(out);
    }
    return parts;
  }

  function titleSimilarity(a, b) {
    const na = normalizeTitle(a);
    const nb = normalizeTitle(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.includes(nb) || nb.includes(na)) {
      return Math.min(1, Math.min(na.length, nb.length) / Math.max(na.length, nb.length) + 0.25);
    }
    const ta = new Set(titleTokens(a));
    const tb = new Set(titleTokens(b));
    if (!ta.size || !tb.size) return 0;
    let overlap = 0;
    for (const token of ta) if (tb.has(token)) overlap++;
    return (2 * overlap) / (ta.size + tb.size);
  }

  function hasCjk(value) {
    return /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(value);
  }

  /**
   * Convert a model-supplied author string into Zotero's creator shape.
   * Chinese names are kept whole (lastName), western names are split at the
   * last whitespace, and explicit "Last, First" is supported.
   */
  function creatorFromName(value) {
    if (value && typeof value === "object") {
      if (value.name && !value.lastName) {
        return { name: cleanSpace(value.name) };
      }
      if (value.lastName) {
        return {
          firstName: cleanSpace(value.firstName || ""),
          lastName: cleanSpace(value.lastName),
        };
      }
      const nested = value.fullName || value.literal || value.family || "";
      if (nested) value = nested;
      else return null;
    }
    let name = cleanSpace(value);
    if (!name) return null;
    // Drop leading bibliographic roles the model sometimes leaves in place.
    name = name.replace(/^(by|edited by|authors?:?)\s+/i, "");
    name = name.replace(/[，、]+/g, ",");
    if (name.includes(",")) {
      const [lastName, ...rest] = name.split(",");
      const first = cleanSpace(rest.join(","));
      if (lastName.trim() && first) {
        return { firstName: first, lastName: cleanSpace(lastName) };
      }
      name = cleanSpace(lastName) || cleanSpace(first);
    }
    if (/\s/.test(name)) {
      const parts = name.split(" ").filter(Boolean);
      return {
        firstName: parts.slice(0, -1).join(" "),
        lastName: parts[parts.length - 1],
      };
    }
    return { firstName: "", lastName: name };
  }

  function normalizeCreators(value) {
    const input = Array.isArray(value) ? value : value ? [value] : [];
    const out = [];
    const seen = new Set();
    for (const entry of input) {
      let parts = [];
      if (typeof entry === "string") {
        // A single string may contain several authors separated by semicolons
        // or " and ".  A comma is kept because it may mean "Last, First".
        parts = entry.split(/\s*(?:;|\band\b|&)\s*/i);
      }
      else {
        parts = [entry];
      }
      for (const part of parts) {
        const creator = creatorFromName(part);
        if (!creator) continue;
        const key = (creator.name || (creator.lastName + "|" + creator.firstName)).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(creator);
      }
    }
    return out;
  }

  function normalizeDoi(value) {
    return cleanSpace(value)
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .replace(/[.,;)\]]+$/, "")
      .toLowerCase();
  }

  function normalizeIsbn(value) {
    const compact = cleanSpace(value).replace(/[^0-9Xx]/g, "").toUpperCase();
    if (![10, 13].includes(compact.length)) return "";
    let digits = compact;
    if (digits.length === 13) {
      if (!/^\d{13}$/.test(digits)) return "";
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(digits[i]) * (i % 2 ? 3 : 1);
      const check = (10 - (sum % 10)) % 10;
      if (check !== Number(digits[12])) return "";
    }
    else {
      if (!/^\d{9}[\dX]$/.test(digits)) return "";
      let sum = 0;
      for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
      sum += digits[9] === "X" ? 10 : Number(digits[9]);
      if (sum % 11 !== 0) return "";
    }
    return digits;
  }

  function normalizeArxiv(value) {
    let s = cleanSpace(value)
      .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
      .replace(/^arxiv:\s*/i, "")
      .replace(/\.pdf$/i, "");
    // Old-style and new-style identifiers; strip a trailing version suffix.
    const match = s.match(/^(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?$/i);
    if (match) return match[1] + (match[2] || "");
    return "";
  }

  function normalizeYear(value) {
    const match = String(value == null ? "" : value).match(/(1[5-9]\d{2}|20\d{2}|21\d{2})/);
    return match ? match[1] : "";
  }

  function normalizeType(value) {
    const raw = cleanSpace(value).toLowerCase().replace(/\s+/g, "_");
    return TYPE_ALIASES[raw] || "";
  }

  function typeLabel(type) {
    return TYPE_LABELS[type] || type || "未知";
  }

  function asString(value) {
    if (value == null) return "";
    if (Array.isArray(value)) return value.map(asString).filter(Boolean).join("; ");
    if (typeof value === "object") {
      return cleanSpace(value.name || value.value || value.title || Object.values(value).join(" "));
    }
    return cleanSpace(value);
  }

  function firstValue(obj, keys) {
    for (const key of keys) {
      const value = obj[key];
      if (value == null || value === "") continue;
      if (Array.isArray(value) && !value.length) continue;
      return value;
    }
    return "";
  }

  /**
   * Normalize the JSON returned by the model.  Unknown types are dropped so
   * the caller can keep the current Zotero item type.
   */
  function normalizeMetadata(raw, fallbackType) {
    const source = raw && typeof raw === "object" ? raw : {};
    const type = normalizeType(firstValue(source, ["type", "itemType", "zoteroType"])) || fallbackType || "";
    const year = normalizeYear(firstValue(source, ["year", "date", "issued"]));
    const title = cleanSpace(firstValue(source, ["title", "articleTitle", "bookTitle"]))
      .replace(/[.。]+$/, "");
    const metadata = {
      type,
      title,
      year,
      date: cleanSpace(firstValue(source, ["date", "published", "publishedDate"])) || year,
      venue: cleanSpace(firstValue(source, VENUE_ALIASES)),
      arxivId: normalizeArxiv(firstValue(source, ["arxivId", "arxiv", "arxiv_id", "eprint"])),
      abstract: cleanMultiline(firstValue(source, ["abstract", "abstractNote"])),
      confidence: clampNumber(firstValue(source, ["confidence"]), 0, 1, 0),
      readable: source.readable !== false,
      searchable: source.searchable === true,
      missing: Array.isArray(source.missing) ? source.missing.map(cleanSpace).filter(Boolean) : [],
      evidence: cleanSpace(firstValue(source, ["evidence", "reason"])),
    };
    for (const key of Object.keys(CREATOR_KEYS)) {
      metadata[key] = normalizeCreators(firstValue(source, CREATOR_KEYS[key]));
    }
    for (const key of TEXT_FIELDS) {
      metadata[key] = asString(firstValue(source, TEXT_FIELD_ALIASES[key]));
    }
    metadata.pages = metadata.pages.replace(/\s*[-–—]\s*/g, "-");
    metadata.doi = normalizeDoi(firstValue(source, ["doi", "DOI"]));
    metadata.isbn = normalizeIsbn(firstValue(source, ["isbn", "ISBN"]));
    metadata.issn = metadata.issn.replace(/[^0-9Xx-]/g, "");
    metadata.pmid = metadata.pmid.replace(/^PMID:?\s*/i, "");
    metadata.pmcid = metadata.pmcid.replace(/^PMCID:?\s*/i, "").toUpperCase();
    metadata.accessDate = metadata.accessDate.replace(/[.。]+$/, "");
    metadata.url = metadata.url.replace(/[.,;)\]}>。]+$/, "");
    if (!metadata.year) {
      metadata.year = normalizeYear(metadata.date);
      if (!metadata.date) metadata.date = metadata.year;
    }
    return metadata;
  }

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function isSearchable(metadata) {
    if (!metadata || metadata.readable === false) return false;
    if (metadata.doi || metadata.isbn || metadata.arxivId) {
      return !!(normalizeTitle(metadata.title) || metadata.doi || metadata.isbn || metadata.arxivId);
    }
    if (normalizeTitle(metadata.title).length < 3) return false;
    const hasName = (metadata.authors && metadata.authors.length > 0)
      || (metadata.editors && metadata.editors.length > 0);
    return hasName || !!metadata.year;
  }

  /**
   * Merge `upper` over `base`: non-empty scalar values win, arrays win when
   * non-empty, and fields absent from `upper` are retained from `base`.
   */
  function mergeMetadata(base, upper) {
    const a = base || {};
    const b = upper || {};
    const out = {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      if (key === "missing") {
        out.missing = Array.isArray(b.missing) ? b.missing.slice() : (Array.isArray(a.missing) ? a.missing.slice() : []);
        continue;
      }
      if (key === "readable") {
        out.readable = b.readable !== false;
        continue;
      }
      if (key === "confidence") {
        out.confidence = Math.max(Number(a.confidence) || 0, Number(b.confidence) || 0);
        continue;
      }
      const bv = b[key];
      const av = a[key];
      const bEmpty = bv == null || bv === "" || (Array.isArray(bv) && bv.length === 0);
      const avEmpty = av == null || av === "" || (Array.isArray(av) && av.length === 0);
      out[key] = bEmpty ? (avEmpty ? "" : av) : bv;
    }
    return out;
  }

  function creatorDisplay(creator) {
    if (!creator) return "";
    if (creator.name) return creator.name;
    if (!creator.firstName) return creator.lastName || "";
    return `${creator.firstName} ${creator.lastName}`.trim();
  }

  function authorsDisplay(metadata) {
    const parts = [];
    for (const creator of metadata.authors || []) parts.push(creatorDisplay(creator));
    return parts.join(", ");
  }

  /**
   * Build the read order:
   *  1. Read the first `frontPages` pages sequentially (10 by default), so the
   *     title page and copyright page are covered before jumping around.
   *  2. If the caller has not found searchable metadata by then, read the
   *     remaining pages alternately from the two ends toward the middle:
   *     [10,11], [n-2,n-1], [12,13], ...
   * Never returns duplicate pages and never reads more than maxPages pages.
   */
  function makePagePlan(totalPages, batchSize, maxPages, frontPages) {
    const total = Math.max(0, Math.floor(Number(totalPages) || 0));
    if (!total) return [];
    const batch = Math.max(1, Math.floor(Number(batchSize) || 1));
    const cap = Math.max(1, Math.floor(Number(maxPages) || total));
    const front = Math.max(0, Math.min(total, cap, Math.floor(Number(frontPages == null ? 10 : frontPages) || 0)));
    const batches = [];
    for (let start = 0; start < front; start += batch) {
      batches.push(Array.from({ length: Math.min(batch, front - start) }, (_, offset) => start + offset));
    }
    let head = front;
    let tail = total - 1;
    let count = front;
    while (head <= tail && count < cap) {
      const fromHead = [];
      while (fromHead.length < batch && head <= tail && count + fromHead.length < cap) {
        fromHead.push(head);
        head++;
      }
      if (fromHead.length) {
        batches.push(fromHead);
        count += fromHead.length;
      }
      if (head > tail || count >= cap) break;
      const fromTail = [];
      while (fromTail.length < batch && tail >= head && count + fromTail.length < cap) {
        fromTail.unshift(tail);
        tail--;
      }
      if (fromTail.length) {
        batches.push(fromTail);
        count += fromTail.length;
      }
    }
    return batches;
  }

  /**
   * Build a small front-matter plan used after a searchable result has already
   * been found.  Pages already scanned are skipped; extra pages are taken from
   * the beginning (copyright page, contents, preface) before the middle.
   */
  function makeEnrichmentPlan(totalPages, scannedPages, batchSize, maxPages) {
    const total = Math.max(0, Math.floor(Number(totalPages) || 0));
    const batch = Math.max(1, Math.floor(Number(batchSize) || 1));
    const cap = Math.max(0, Math.floor(Number(maxPages) || 0));
    if (!total || !cap) return [];
    const used = new Set((Array.isArray(scannedPages) ? scannedPages : []).map(Number));
    const chosen = [];
    for (let i = 0; i < total && chosen.length < cap; i++) {
      if (!used.has(i)) chosen.push(i);
    }
    const batches = [];
    for (let i = 0; i < chosen.length; i += batch) batches.push(chosen.slice(i, i + batch));
    return batches;
  }

  function pageTextParts(text) {
    // Zotero's PDF worker separates pages with a form feed and separately
    // returns the ordered page indices, so splitting is lossless for our use.
    return String(text == null ? "" : text).split("\f");
  }

  function textQuality(text) {
    const compact = String(text == null ? "" : text).replace(/\s+/g, "");
    const meaningful = (compact.match(/[\p{L}\p{N}]/gu) || []).length;
    const bad = (compact.match(/[\uFFFD\uE000-\uF8FF]/g) || []).length;
    return { chars: compact.length, meaningful, badRatio: compact.length ? bad / compact.length : 1 };
  }

  function isUsableText(text, minMeaningful) {
    const quality = textQuality(text);
    return quality.meaningful >= (minMeaningful || 40) && quality.badRatio < 0.2;
  }

  function truncatePageText(text, maxChars) {
    const clean = cleanMultiline(text);
    const max = Math.max(200, Math.floor(Number(maxChars) || 4500));
    if (clean.length <= max) return clean;
    const headLength = Math.ceil(max * 0.72);
    const tailLength = max - headLength;
    return clean.slice(0, headLength)
      + "\n…（本页中间部分省略）…\n"
      + clean.slice(clean.length - tailLength);
  }

  function formatBatchPages(pages) {
    const list = Array.isArray(pages) ? pages : [];
    if (!list.length) return "";
    const first = list[0] + 1;
    const last = list[list.length - 1] + 1;
    return first === last ? `第 ${first} 页` : `第 ${first}–${last} 页`;
  }

  function serializeCandidate(metadata) {
    if (!metadata) return "无";
    const payload = {
      type: metadata.type || "",
      title: metadata.title || "",
      year: metadata.year || "",
      date: metadata.date || "",
      venue: metadata.venue || "",
    };
    for (const key of Object.keys(CREATOR_KEYS)) {
      payload[key] = (metadata[key] || []).map(creatorDisplay).filter(Boolean);
    }
    for (const key of TEXT_FIELDS) payload[key] = metadata[key] || "";
    payload.arxivId = metadata.arxivId || "";
    payload.abstract = metadata.abstract || "";
    payload.confidence = metadata.confidence || 0;
    payload.missing = metadata.missing || [];
    return JSON.stringify(payload, null, 2);
  }

  const PREVIEW_FIELDS = [
    ["shortTitle", "短标题"],
    ["originalDate", "原出版日期"],
    ["venue", "刊名/会议/授予单位/平台"],
    ["journalAbbreviation", "期刊缩写"],
    ["conferenceName", "会议名称"],
    ["eventPlace", "会议地点"],
    ["volume", "卷"],
    ["numberOfVolumes", "总卷数"],
    ["issue", "期"],
    ["pages", "起止页码"],
    ["numPages", "总页数"],
    ["edition", "版次"],
    ["series", "丛书"],
    ["seriesNumber", "丛书编号"],
    ["seriesTitle", "丛书题名"],
    ["seriesText", "丛书说明"],
    ["section", "分册/分栏"],
    ["partNumber", "部编号"],
    ["partTitle", "部题名"],
    ["publisher", "出版社"],
    ["place", "出版地"],
    ["originalPublisher", "原出版社"],
    ["originalPlace", "原出版地"],
    ["format", "载体/装帧"],
    ["thesisType", "学位类型"],
    ["reportNumber", "报告编号"],
    ["reportType", "报告类型"],
    ["genre", "体裁"],
    ["websiteType", "网页类型"],
    ["manuscriptType", "手稿类型"],
    ["archive", "档案馆/收藏机构"],
    ["archiveLocation", "馆藏位置"],
    ["archiveID", "馆藏编号"],
    ["libraryCatalog", "编目来源"],
    ["callNumber", "索书号"],
    ["rights", "版权"],
    ["citationKey", "引用键"],
    ["language", "语言"],
    ["doi", "DOI"],
    ["isbn", "ISBN"],
    ["issn", "ISSN"],
    ["pmid", "PMID"],
    ["pmcid", "PMCID"],
    ["arxivId", "arXiv"],
    ["url", "URL"],
    ["accessDate", "访问日期"],
  ];

  function previewText(metadata, info) {
    const lines = [];
    const m = metadata || {};
    lines.push(`标题：${m.title || "（未识别）"}`);
    const roleLabels = {
      authors: "作者",
      editors: "编者",
      translators: "译者",
      seriesEditors: "丛书主编",
      bookAuthors: "原著作者",
      contributors: "贡献者",
      reviewedAuthors: "被评论作者",
    };
    for (const key of Object.keys(roleLabels)) {
      if (m[key] && m[key].length) {
        lines.push(`${roleLabels[key]}：${m[key].map(creatorDisplay).filter(Boolean).join(", ")}`);
      }
    }
    lines.push(`类型：${typeLabel(m.type)}`);
    if (m.year || m.date) lines.push(`年份：${m.year || m.date}`);
    for (const [key, label] of PREVIEW_FIELDS) {
      if (m[key]) lines.push(`${label}：${m[key]}`);
    }
    if (m.confidence) lines.push(`AI 置信度：${Math.round(m.confidence * 100)}%`);
    if (info) {
      const bits = [];
      if (info.pagesScanned) bits.push(`已读 ${info.pagesScanned} 页`);
      if (info.totalPages) bits.push(`全文 ${info.totalPages} 页`);
      if (info.ocrPages) bits.push(`OCR ${info.ocrPages} 页`);
      if (info.verifiedBy) bits.push(`已由 ${info.verifiedBy} 校验`);
      if (info.enrichmentPages) bits.push(`富化阅读 ${info.enrichmentPages} 页`);
      if (bits.length) lines.push(`扫描：${bits.join("，")}`);
    }
    return lines.join("\n");
  }

  root.core = {
    TYPE_ALIASES,
    TYPE_LABELS,
    CREATOR_KEYS,
    TEXT_FIELDS,
    TEXT_FIELD_ALIASES,
    cleanSpace,
    cleanMultiline,
    normalizeTitle,
    titleSimilarity,
    normalizeCreators,
    creatorFromName,
    normalizeDoi,
    normalizeIsbn,
    normalizeArxiv,
    normalizeYear,
    normalizeType,
    normalizeMetadata,
    isSearchable,
    mergeMetadata,
    creatorDisplay,
    authorsDisplay,
    makePagePlan,
    makeEnrichmentPlan,
    pageTextParts,
    textQuality,
    isUsableText,
    truncatePageText,
    formatBatchPages,
    serializeCandidate,
    previewText,
    typeLabel,
    clampNumber,
  };
})();
