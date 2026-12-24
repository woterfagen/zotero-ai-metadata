/* global Zotero, Services */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});
  const XHTML = "http://www.w3.org/1999/xhtml";

  function el(doc, name, style, text) {
    const node = doc.createElementNS(XHTML, name);
    if (style) node.setAttribute("style", style);
    if (text != null) node.textContent = text;
    return node;
  }

  function alertMessage(window, title, message) {
    try {
      Services.prompt.alert(window, title, String(message || ""));
    }
    catch (e) {
      try {
        window.alert(String(message || ""));
      }
      catch (e2) {}
    }
  }

  /**
   * Ask before writing.  `data` is { metadata, info, modeText, warning }.
   */
  function confirmMetadata(window, data) {
    return new Promise((resolve) => {
      const doc = window.document;
      const overlay = el(doc, "div",
        "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.48);"
        + "display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;");
      const panel = el(doc, "div",
        "width:min(720px,100%);max-height:82vh;display:flex;flex-direction:column;"
        + "background:#ffffff;color:#202124;border-radius:10px;box-shadow:0 18px 60px rgba(0,0,0,.35);"
        + "font-family:system-ui,-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;"
        + "font-size:14px;line-height:1.55;overflow:hidden;");
      const header = el(doc, "div",
        "padding:16px 20px 10px;border-bottom:1px solid #e6e8eb;");
      header.appendChild(el(doc, "div", "font-size:18px;font-weight:700;", "使用AI查找文献信息"));
      header.appendChild(el(doc, "div", "margin-top:4px;color:#5f6368;font-size:12px;",
        "请核对识别结果。写入后仍可在 Zotero 中手动修改。"));
      panel.appendChild(header);

      const body = el(doc, "div", "padding:14px 20px;overflow:auto;");
      if (data.warning) {
        body.appendChild(el(doc, "div",
          "margin-bottom:12px;padding:9px 11px;border-left:4px solid #d97706;background:#fff7e6;color:#7a4b00;",
          data.warning));
      }
      if (data.modeText) {
        body.appendChild(el(doc, "div", "margin-bottom:10px;color:#3c4043;", data.modeText));
      }
      const pre = el(doc, "pre",
        "margin:0;padding:12px;background:#f6f7f9;border:1px solid #e6e8eb;border-radius:6px;"
        + "white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;"
        + "font-size:12.5px;line-height:1.6;",
        root.core.previewText(data.metadata, data.info));
      body.appendChild(pre);
      if (data.metadata && data.metadata.abstract) {
        const details = el(doc, "details", "margin-top:10px;color:#3c4043;");
        const summary = el(doc, "summary", "cursor:pointer;", "查看 AI 识别到的摘要");
        details.appendChild(summary);
        details.appendChild(el(doc, "div", "margin-top:6px;padding:8px 10px;background:#fafafa;border:1px solid #eceff1;",
          data.metadata.abstract));
        body.appendChild(details);
      }
      panel.appendChild(body);

      const footer = el(doc, "div",
        "padding:12px 20px;border-top:1px solid #e6e8eb;display:flex;justify-content:flex-end;gap:10px;background:#fafbfc;");
      const cancel = el(doc, "button",
        "padding:7px 18px;border:1px solid #c9cdd2;border-radius:6px;background:#ffffff;color:#202124;cursor:pointer;font-size:14px;",
        "取消");
      const ok = el(doc, "button",
        "padding:7px 18px;border:1px solid #1a73e8;border-radius:6px;background:#1a73e8;color:#ffffff;cursor:pointer;font-size:14px;",
        "写入到条目");
      cancel.type = "button";
      ok.type = "button";
      footer.appendChild(cancel);
      footer.appendChild(ok);
      panel.appendChild(footer);
      overlay.appendChild(panel);

      const previousFocus = doc.activeElement;
      function cleanup() {
        doc.removeEventListener("keydown", onKey, true);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        try {
          if (previousFocus && previousFocus.focus) previousFocus.focus();
        }
        catch (e) {}
      }
      function finish(value) {
        cleanup();
        resolve(value);
      }
      function onKey(event) {
        if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }
      cancel.addEventListener("click", () => finish(false));
      ok.addEventListener("click", () => finish(true));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) finish(false);
      });
      doc.addEventListener("keydown", onKey, true);
      doc.documentElement.appendChild(overlay);
      setTimeout(() => {
        try { ok.focus(); }
        catch (e) {}
      }, 30);
    });
  }

  root.dialog = { confirmMetadata, alertMessage };
})();
