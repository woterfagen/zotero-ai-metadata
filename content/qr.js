/* global Zotero */
/*
 * Local QR decoding for OCR pages.  The bundled jsQR library reads the QR
 * module directly from the rendered page image, so the decoded payload is
 * exact rather than a vision model's guess.  OCR text and decoded QR payloads
 * are kept as separate, clearly labelled blocks for the extraction model.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});

  function getDecoder() {
    if (typeof globalThis.jsQR === "function") return globalThis.jsQR;
    if (root && typeof root.jsQR === "function") return root.jsQR;
    return null;
  }

  function normalizeQrCodes(codes) {
    const seen = new Set();
    const out = [];
    for (const item of Array.isArray(codes) ? codes : []) {
      const raw = typeof item === "string" ? item : (item && item.data);
      const data = String(raw == null ? "" : raw).replace(/\u0000/g, "").trim();
      if (!data || seen.has(data)) continue;
      seen.add(data);
      out.push(data);
    }
    return out;
  }

  function appendQrContent(text, codes) {
    const base = String(text == null ? "" : text).trim();
    const values = normalizeQrCodes(codes);
    if (!values.length) return base;
    const blocks = values.map((value, index) => {
      const label = values.length > 1 ? `【二维码解码内容 ${index + 1}】` : "【二维码解码内容】";
      return `${label}\n${value}`;
    });
    return [base, ...blocks].filter(Boolean).join("\n\n");
  }

  function loadImage(window, dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new window.Image();
      let timer = null;
      const done = (fn, value) => {
        if (timer) window.clearTimeout(timer);
        timer = null;
        image.onload = null;
        image.onerror = null;
        fn(value);
      };
      image.onload = () => done(resolve, image);
      image.onerror = () => done(reject, new Error("二维码识别：页面图片加载失败"));
      timer = window.setTimeout(() => done(reject, new Error("二维码识别：页面图片加载超时")), 15000);
      image.src = dataUrl;
    });
  }

  /**
   * Decode a QR code from a data URL.  Returns [] when the page has no QR
   * code or the decoder is unavailable; it never throws for a "not found".
   */
  async function decodeDataUrl(window, dataUrl) {
    const decoder = getDecoder();
    if (!decoder || !window || !window.document) return [];
    const image = await loadImage(window, dataUrl);
    const width = Number(image.naturalWidth || image.width) || 0;
    const height = Number(image.naturalHeight || image.height) || 0;
    if (!width || !height) return [];
    const canvas = window.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    const result = decoder(pixels.data, width, height, { inversionAttempts: "attemptBoth" });
    if (!result || !result.data) return [];
    const data = String(result.data).replace(/\u0000/g, "").trim();
    return data ? [{ data, format: "QR" }] : [];
  }

  root.qr = {
    getDecoder,
    normalizeQrCodes,
    appendQrContent,
    decodeDataUrl,
  };
})();
