/* global Zotero, Services */
/*
 * Preference pane logic.  This file is loaded into the pane's own sandbox by
 * Zotero.PreferencePanes.register().  It deliberately talks only to
 * Zotero.Prefs and Zotero.HTTP instead of reaching into the main-window
 * plugin modules, so the settings pane keeps working even while the main
 * plugin scope is reloading.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero;
  if (!Z) return;

  const P = "extensions.zotero-ai-metadata.";
  const PROVIDERS = {
    deepseek: { baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
    openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  };
  const initializedRoots = new WeakSet();

  function pref(name, fallback) {
    try {
      const value = Z.Prefs.get(P + name, true);
      return value === undefined || value === null ? fallback : value;
    }
    catch (e) {
      return fallback;
    }
  }

  function setPref(name, value) {
    try {
      Z.Prefs.set(P + name, value, true);
    }
    catch (e) {}
  }

  function asInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function detectProvider(baseUrl, model) {
    const base = String(baseUrl || "").trim().toLowerCase();
    const name = String(model || "").trim().toLowerCase();
    if (base.includes("api.deepseek.com") || name.startsWith("deepseek")) return "deepseek";
    if (base.includes("api.openai.com") || /^(gpt-|chatgpt|o[134](\b|-))/.test(name)) {
      return "openai";
    }
    return "custom";
  }

  function endpointFor(baseUrl) {
    let base = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!base) throw new Error("未配置 API 地址");
    if (/\/chat\/completions$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return base + "/chat/completions";
    try {
      const url = new URL(base);
      if (url.pathname === "/" || url.pathname === "") {
        if (/(^|\.)api\.deepseek\.com$/i.test(url.hostname)) {
          return base + "/chat/completions";
        }
        return base + "/v1/chat/completions";
      }
    }
    catch (e) {
      throw new Error("API 地址格式不正确");
    }
    return base + "/chat/completions";
  }

  function controlValue(el) {
    const kind = el.getAttribute("data-kind");
    if (kind === "bool") return !!el.checked;
    if (kind === "int") {
      const min = Number(el.getAttribute("data-min") || -Infinity);
      const max = Number(el.getAttribute("data-max") || Infinity);
      const fallback = Number(el.getAttribute("data-fallback") || 0);
      return asInt(el.value, min, max, fallback);
    }
    return String(el.value == null ? "" : el.value).trim();
  }

  function setControlValue(el, value) {
    if (el.type === "checkbox") el.checked = !!value;
    else el.value = value == null ? "" : String(value);
  }

  async function testConnection(config) {
    const started = Date.now();
    const xhr = await Z.HTTP.request("POST", endpointFor(config.baseUrl), {
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + config.key,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 16,
        temperature: 0,
        stream: false,
      }),
      timeout: 30000,
      successCodes: false,
    });
    if (xhr.status < 200 || xhr.status >= 300) {
      let detail = String(xhr.responseText || "").replace(/\s+/g, " ").trim().slice(0, 180);
      try {
        const parsed = JSON.parse(xhr.responseText);
        const error = parsed.error || parsed;
        detail = String(error.message || error.detail || error || detail);
      }
      catch (e) {}
      throw new Error(`HTTP ${xhr.status}：${detail || "请求失败"}`);
    }
    return { ms: Date.now() - started };
  }

  function init() {
    const root = document.getElementById("zotero-ai-metadata-prefs-root");
    if (!root || initializedRoots.has(root)) return;
    initializedRoots.add(root);

    const controls = Array.from(root.querySelectorAll("[data-pref]"));
    const byId = (id) => root.querySelector("#" + id);
    const providerEl = byId("aim-provider");
    const baseEl = byId("aim-base-url");
    const modelEl = byId("aim-model");
    const testButton = byId("aim-test-button");
    const testResult = byId("aim-test-result");

    function saveControl(el) {
      const key = el.getAttribute("data-pref");
      if (key) setPref(key, controlValue(el));
    }

    function applyProvider(name) {
      const preset = PROVIDERS[name];
      if (!preset) return;
      baseEl.value = preset.baseUrl;
      modelEl.value = preset.model;
      saveControl(baseEl);
      saveControl(modelEl);
    }

    function syncProviderFromInputs() {
      const provider = detectProvider(baseEl.value, modelEl.value);
      if (providerEl.value !== provider) {
        providerEl.value = provider;
        saveControl(providerEl);
      }
    }

    // Initial values.
    for (const el of controls) {
      const kind = el.getAttribute("data-kind");
      const fallback = kind === "bool"
        ? false
        : kind === "int" ? Number(el.getAttribute("data-fallback") || 0) : "";
      setControlValue(el, pref(el.getAttribute("data-pref"), fallback));
    }

    const base = pref("api.baseUrl", "");
    const model = pref("api.model", "");
    const stored = pref("api.provider", "deepseek");
    let provider;
    if (stored === "custom") provider = "custom";
    else if (stored === "deepseek" || stored === "openai") {
      provider = detectProvider(base, model) === stored ? stored : "custom";
    }
    else provider = detectProvider(base, model);
    providerEl.value = provider;
    setPref("api.provider", provider);

    function onControlEdit(event) {
      const el = event.target && event.target.closest ? event.target.closest("[data-pref]") : null;
      if (!el || !root.contains(el)) return;

      if (el === providerEl && event.type === "change") {
        applyProvider(el.value);
      }
      else if ((el === baseEl || el === modelEl) && event.type === "change") {
        syncProviderFromInputs();
      }

      saveControl(el);

      if (event.type === "change" && el.getAttribute("data-kind") === "int") {
        el.value = pref(el.getAttribute("data-pref"), el.getAttribute("data-fallback") || "0");
      }

      if ((el === baseEl || el === modelEl) && event.type === "input") {
        syncProviderFromInputs();
      }
    }

    for (const el of controls) {
      el.addEventListener("input", onControlEdit);
      el.addEventListener("change", onControlEdit);
    }

    // Show / hide API keys.
    for (const button of root.querySelectorAll(".aim-toggle-key")) {
      button.addEventListener("click", () => {
        const input = document.getElementById(button.getAttribute("data-target"));
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        button.textContent = showing ? "显示" : "隐藏";
      });
    }

    if (testButton) {
      testButton.addEventListener("click", async () => {
        if (testButton.disabled) return;
        const baseUrl = String(baseEl.value || "").trim();
        const key = String(byId("aim-api-key").value || "").trim();
        const modelName = String(modelEl.value || "").trim();
        if (!baseUrl) {
          testResult.textContent = "请先填写 API 地址。";
          testResult.className = "aim-test-result is-error";
          return;
        }
        if (!key) {
          testResult.textContent = "请先填写 API Key。";
          testResult.className = "aim-test-result is-error";
          return;
        }
        testButton.disabled = true;
        const oldLabel = testButton.textContent;
        testButton.textContent = "测试中…";
        testResult.textContent = "";
        testResult.className = "aim-test-result";
        try {
          const result = await testConnection({ baseUrl, key, model: modelName });
          testResult.textContent = `连接成功（${result.ms} ms，模型 ${modelName}）`;
          testResult.className = "aim-test-result is-ok";
        }
        catch (error) {
          testResult.textContent = String((error && error.message) || error || "连接失败");
          testResult.className = "aim-test-result is-error";
        }
        finally {
          testButton.disabled = false;
          testButton.textContent = oldLabel;
        }
      });
    }
  }

  if (Z) Z.AIMetadataPrefs = { init };

  // The root vbox calls init() from onload.  Some Zotero builds do not fire
  // load for a pane fragment inserted after its scripts run, so poll briefly
  // as a safety net.  init() is idempotent via initializedRoots.
  let initRetries = 0;
  function tryInit() {
    if (!Z) return;
    try {
      if (document.getElementById("zotero-ai-metadata-prefs-root")) {
        init();
        return;
      }
    }
    catch (e) {}
    if (initRetries++ < 60) setTimeout(tryInit, 50);
  }
  setTimeout(tryInit, 0);
})();
