/*
 * Dedicated-Worker PDF page rasterizer for Zotero AI Metadata.
 *
 * PDF.js patches built-in prototypes while loading, which can fail in the
 * parent-process chrome scope.  Running it in this worker keeps that from
 * affecting Zotero and matches how Zotero's own document worker loads it.
 * The parent sends { type: "render", buffer, pageIndex, targetWidth } and
 * receives { type: "rendered", dataUrl, width, height, numPages }.
 */
"use strict";

const PDFJS_CANDIDATES = [
  "resource://zotero/reader/pdf/build/pdf.mjs",
  "resource://zotero/pdf.js/build/pdf.mjs",
];

// pdf.js touches a few DOM globals while loading even when only rendering to
// an OffscreenCanvas.
if (typeof document === "undefined") {
  const makeElement = (tag) => {
    if (tag === "canvas") return new OffscreenCanvas(300, 150);
    return {
      style: {},
      classList: { add() {} },
      setAttribute() {},
      remove() {},
      appendChild() {},
      _value: "",
      get value() { return this._value; },
      set value(v) { this._value = v; },
    };
  };
  globalThis.document = {
    baseURI: "about:blank",
    createElement: makeElement,
    body: { append() {} },
    fonts: { add() {}, delete() {} },
  };
}

let loaded = null;

function errorMessage(e) {
  return String((e && e.name ? e.name + ": " : "") + ((e && e.message) || e));
}

async function loadPdfjs() {
  if (loaded) return loaded;
  let lastError = null;
  for (const uri of PDFJS_CANDIDATES) {
    try {
      const module = await import(uri);
      const lib = module.default || module;
      if (!lib || typeof lib.getDocument !== "function") {
        throw new Error("PDF.js 模块缺少 getDocument");
      }
      // Importing pdf.worker.mjs makes pdf.js run its worker code on this
      // thread instead of spawning a nested Worker.
      try {
        const workerModule = await import(uri.replace(/pdf\.mjs$/, "pdf.worker.mjs"));
        if (workerModule && workerModule.WorkerMessageHandler) {
          globalThis.pdfjsWorker = workerModule;
        }
      }
      catch (e) {}
      loaded = {
        lib,
        base: uri.replace(/pdf\.mjs$/, ""),
      };
      return loaded;
    }
    catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error("PDF.js 不可用");
}

function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function render({ buffer, pageIndex, targetWidth }) {
  const { lib, base } = await loadPdfjs();
  const loadingTask = lib.getDocument({
    data: new Uint8Array(buffer),
    wasmUrl: base + "web/wasm/",
    cMapUrl: base + "web/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: base + "web/standard_fonts/",
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    // No document.fonts in a worker; text is drawn as glyph paths.
    disableFontFace: true,
  });
  try {
    const doc = await loadingTask.promise;
    if (pageIndex < 0 || pageIndex >= doc.numPages) {
      throw new Error(`页索引 ${pageIndex + 1} 超出范围（共 ${doc.numPages} 页）`);
    }
    const page = await doc.getPage(pageIndex + 1);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const widthLimit = Number(targetWidth) || 1600;
      const scale = Math.min(2.2, Math.max(1, widthLimit / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });
      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);
      if (typeof OffscreenCanvas === "undefined") {
        throw new Error("当前环境不支持 OffscreenCanvas");
      }
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("无法创建画布上下文");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      await page.render({ canvasContext: context, viewport }).promise;
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 });
      const imageBuffer = await blob.arrayBuffer();
      const dataUrl = "data:image/jpeg;base64," + toBase64(new Uint8Array(imageBuffer));
      self.postMessage({
        type: "rendered",
        dataUrl,
        width,
        height,
        numPages: doc.numPages,
      });
    }
    finally {
      try { page.cleanup(); }
      catch (e) {}
    }
  }
  finally {
    try { await loadingTask.destroy(); }
    catch (e) {}
  }
}

self.onmessage = async (event) => {
  const data = (event && event.data) || {};
  if (data.type !== "render") return;
  try {
    await render(data);
  }
  catch (e) {
    self.postMessage({ type: "error", error: errorMessage(e) });
  }
};
