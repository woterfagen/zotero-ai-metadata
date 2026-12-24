/* global Zotero, Services */
/*
 * Zotero AI Metadata - bootstrap entry point.
 *
 * The implementation lives in content/*.js.  This file only loads those
 * scripts, registers the preferences pane and installs the item context menu.
 */
"use strict";

const PLUGIN_ID = "zotero-ai-metadata@local";
const PREFS_PANE_ID = "zotero-ai-metadata-pane";
const SCRIPT_FILES = [
  "content/core.js",
  "content/settings.js",
  "content/api.js",
  "content/prompts.js",
  "content/vendor/jsQR.js",
  "content/qr.js",
  "content/pdf.js",
  "content/ocr.js",
  "content/dialog.js",
  "content/apply.js",
  "content/controller.js",
  "content/menu.js",
];

function log(message) {
  try {
    Zotero.debug("[AIMetadata] " + message);
  }
  catch (e) {}
}

function mainWindows() {
  try {
    if (typeof Zotero.getMainWindows === "function") return Zotero.getMainWindows();
    const win = Zotero.getMainWindow();
    return win ? [win] : [];
  }
  catch (e) {
    return [];
  }
}

function loadScript(rootURI, relativePath) {
  Services.scriptloader.loadSubScript(rootURI + relativePath, globalThis, "UTF-8");
}

function loadPluginScripts(rootURI) {
  for (const file of SCRIPT_FILES) loadScript(rootURI, file);
  const meta = globalThis.Zotero && globalThis.Zotero.AIMetadata;
  if (!meta || !meta.controller || !meta.menu || !meta.api) {
    throw new Error("Zotero AI Metadata 插件脚本未能完成加载。");
  }
}

function install() {}

function uninstall() {}

async function startup({ id, version, rootURI }, reason) {
  await Zotero.initializationPromise;
  await Zotero.unlockPromise;

  const meta = globalThis.Zotero.AIMetadata = globalThis.Zotero.AIMetadata || {};
  meta.pluginID = id || PLUGIN_ID;
  meta.version = version || "1.0.3";
  meta.rootURI = rootURI;

  if (!meta.loaded) {
    loadPluginScripts(rootURI);
    meta.settings.writeDefaults();
    meta.loaded = true;
  }

  try {
    Zotero.PreferencePanes.unregister(PREFS_PANE_ID);
  }
  catch (e) {}

  try {
    await Zotero.PreferencePanes.register({
      id: PREFS_PANE_ID,
      pluginID: meta.pluginID,
      label: "AI 文献信息",
      image: rootURI + "content/icons/icon48.png",
      src: rootURI + "content/preferences.xhtml",
      scripts: [rootURI + "content/preferences.js"],
      stylesheets: [rootURI + "content/preferences.css"],
    });
    meta.prefsPaneID = PREFS_PANE_ID;
  }
  catch (e) {
    log("注册首选项面板失败: " + ((e && e.message) || e));
  }

  for (const win of mainWindows()) {
    try {
      meta.menu.addToWindow(win);
    }
    catch (e) {
      log("添加右键菜单失败: " + ((e && e.message) || e));
    }
  }

  log(`started ${meta.version} (reason=${reason})`);
}

async function shutdown() {
  const meta = globalThis.Zotero && globalThis.Zotero.AIMetadata;
  if (!meta) return;
  for (const win of mainWindows()) {
    try {
      meta.menu && meta.menu.removeFromWindow(win);
    }
    catch (e) {}
  }
  try {
    Zotero.PreferencePanes.unregister(meta.prefsPaneID || PREFS_PANE_ID);
  }
  catch (e) {}
  meta.loaded = false;
  log("shutdown");
}

function onMainWindowLoad({ window }) {
  const meta = globalThis.Zotero && globalThis.Zotero.AIMetadata;
  if (!meta || !meta.menu || !meta.loaded) return;
  try {
    meta.menu.addToWindow(window);
  }
  catch (e) {
    log("新窗口添加右键菜单失败: " + ((e && e.message) || e));
  }
}

function onMainWindowUnload({ window }) {
  const meta = globalThis.Zotero && globalThis.Zotero.AIMetadata;
  if (!meta || !meta.menu) return;
  try {
    meta.menu.removeFromWindow(window);
  }
  catch (e) {}
}
