/* global Zotero */
/*
 * Item context menu integration.
 *
 * Zotero rebuilds the item context menu every time it opens, so the plugin
 * adds its nodes both immediately and from a popupshowing listener.  The
 * listener is registered after Zotero's own menu builder and therefore runs
 * last, keeping "使用AI查找文献信息" at the bottom of the menu.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});
  const LABEL = "使用AI查找文献信息";
  const ID = "zotero-ai-metadata-itemmenu";
  const SEPARATOR_ID = ID + "-separator";
  const attached = new WeakMap();

  function xul(doc, tag) {
    if (typeof doc.createXULElement === "function") return doc.createXULElement(tag);
    return doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", tag);
  }

  function selectedItems(window) {
    try {
      const pane = (window && window.ZoteroPane) || Zotero.getActiveZoteroPane();
      return pane ? pane.getSelectedItems() : [];
    }
    catch (e) {
      return [];
    }
  }

  function run(window) {
    const items = selectedItems(window);
    const first = (items || []).find(Boolean);
    if (!first) {
      if (root.dialog) root.dialog.alertMessage(window, LABEL, "请先选择一条文献或一个 PDF 附件。");
      return;
    }
    // The controller keeps its own "running" guard and reports user-facing errors.
    root.controller.run(window, [first]);
  }

  function ensureNodes(popup, window) {
    if (!popup || !window) return;
    const doc = popup.ownerDocument;
    if (doc.getElementById(ID)) return;

    const oldSeparator = doc.getElementById(SEPARATOR_ID);
    if (oldSeparator) oldSeparator.remove();

    const separator = xul(doc, "menuseparator");
    separator.id = SEPARATOR_ID;
    const item = xul(doc, "menuitem");
    item.id = ID;
    item.setAttribute("label", LABEL);
    item.addEventListener("command", (event) => {
      try {
        event.preventDefault();
        event.stopPropagation();
      }
      catch (e) {}
      run(window);
    });
    popup.appendChild(separator);
    popup.appendChild(item);
  }

  function addToWindow(window) {
    if (!window || !window.document) return;
    const popup = window.document.getElementById("zotero-itemmenu");
    if (!popup) return;
    ensureNodes(popup, window);
    if (attached.has(window)) return;
    const handler = () => ensureNodes(popup, window);
    popup.addEventListener("popupshowing", handler);
    attached.set(window, { popup, handler });
  }

  function removeFromWindow(window) {
    if (!window || !window.document) return;
    const record = attached.get(window);
    if (record) {
      try {
        record.popup.removeEventListener("popupshowing", record.handler);
      }
      catch (e) {}
      attached.delete(window);
    }
    const doc = window.document;
    for (const id of [SEPARATOR_ID, ID]) {
      try {
        const node = doc.getElementById(id);
        if (node) node.remove();
      }
      catch (e) {}
    }
  }

  root.menu = { addToWindow, removeFromWindow, ID, LABEL };
})();
