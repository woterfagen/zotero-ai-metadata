/* global Zotero, Services */
/*
 * Settings live in Zotero preferences under extensions.zotero-ai-metadata.*.
 * The API key is never logged or included in prompts.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});
  const PREFIX = "extensions.zotero-ai-metadata.";

  const PROVIDERS = {
    deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
    openai: { label: "OpenAI / ChatGPT", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  };

  const DEFAULTS = {
    "api.provider": "deepseek",
    "api.baseUrl": "https://api.deepseek.com",
    "api.key": "",
    "api.model": "deepseek-chat",
    "api.maxTokens": 4096,
    "api.timeoutMs": 90000,
    "api.temperature": 0.1,
    "read.batchSize": 2,
    "read.maxPages": 12,
    "read.frontPages": 10,
    "read.enrichPages": 6,
    "read.minConfidence": 0.65,
    "read.pageChars": 4500,
    "write.overwrite": false,
    "write.confirm": true,
    "ocr.enabled": true,
    "ocr.baseUrl": "",
    "ocr.key": "",
    "ocr.model": "",
    "ocr.maxPages": 4,
    "debug": false,
  };

  const prefTypes = {
    "api.maxTokens": "int",
    "api.timeoutMs": "int",
    "api.temperature": "float",
    "read.batchSize": "int",
    "read.maxPages": "int",
    "read.frontPages": "int",
    "read.enrichPages": "int",
    "read.minConfidence": "float",
    "read.pageChars": "int",
    "write.overwrite": "bool",
    "write.confirm": "bool",
    "ocr.enabled": "bool",
    "ocr.maxPages": "int",
    "debug": "bool",
  };

  function defaultValue(key) {
    return DEFAULTS[key];
  }

  function get(key) {
    const name = PREFIX + key;
    try {
      const prefType = prefTypes[key];
      if (prefType === "bool") return Services.prefs.getBoolPref(name, !!DEFAULTS[key]);
      if (prefType === "int") return Services.prefs.getIntPref(name, Number(DEFAULTS[key]));
      if (prefType === "float") return Services.prefs.getFloatPref(name, Number(DEFAULTS[key]));
      return Services.prefs.getStringPref(name, String(DEFAULTS[key]));
    }
    catch (e) {
      return DEFAULTS[key];
    }
  }

  function set(key, value) {
    const name = PREFIX + key;
    const prefType = prefTypes[key];
    try {
      if (prefType === "bool") Services.prefs.setBoolPref(name, !!value);
      else if (prefType === "int") Services.prefs.setIntPref(name, Math.round(Number(value)));
      else if (prefType === "float") Services.prefs.setFloatPref(name, Number(value));
      else Services.prefs.setStringPref(name, String(value == null ? "" : value));
    }
    catch (e) {
      Zotero.debug("[AIMetadata] failed to set preference " + key + ": " + e);
    }
  }

  function getApiConfig(section) {
    const prefix = section === "ocr" ? "ocr." : "api.";
    const fallback = section === "ocr" ? "api." : "";
    let baseUrl = String(get(prefix + "baseUrl") || "").trim();
    let key = String(get(prefix + "key") || "").trim();
    let model = String(get(prefix + "model") || "").trim();
    if (section === "ocr" && !baseUrl) baseUrl = String(get(fallback + "baseUrl") || "").trim();
    if (section === "ocr" && !key) key = String(get(fallback + "key") || "").trim();
    if (section === "ocr" && !model) model = String(get(fallback + "model") || "").trim();
    return {
      baseUrl,
      key,
      model,
      maxTokens: Number(get("api.maxTokens")) || 4096,
      timeoutMs: Number(get("api.timeoutMs")) || 90000,
      temperature: Number(get("api.temperature")),
      inherited: section === "ocr"
        && !String(get("ocr.baseUrl") || "").trim()
        && !String(get("ocr.model") || "").trim(),
    };
  }

  function writeDefaults() {
    for (const key of Object.keys(DEFAULTS)) {
      try {
        if (!Services.prefs.prefHasUserValue(PREFIX + key)) set(key, DEFAULTS[key]);
      }
      catch (e) {}
    }
  }

  function asInt(value, min, max, fallback) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function asFloat(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function detectProvider(baseUrl, model) {
    const base = String(baseUrl || "").trim().replace(/\/+$/, "");
    const name = String(model || "").trim();
    for (const key of Object.keys(PROVIDERS)) {
      if (PROVIDERS[key].baseUrl === base && PROVIDERS[key].model === name) return key;
    }
    return "custom";
  }

  root.settings = {
    PREFIX,
    DEFAULTS,
    PROVIDERS,
    get,
    set,
    getApiConfig,
    writeDefaults,
    asInt,
    asFloat,
    detectProvider,
    defaultValue,
  };
})();
