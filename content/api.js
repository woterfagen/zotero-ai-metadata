/* global Zotero */
/*
 * Minimal OpenAI-compatible Chat Completions client.
 *
 * DeepSeek (https://api.deepseek.com), OpenAI (https://api.openai.com/v1) and
 * most local/cloud OpenAI-compatible gateways are supported by a base URL, a
 * key and a model name.  Requests are deliberately non-streaming: Zotero's
 * HTTP helper returns the whole response, and our replies are short JSON.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});

  function normalizeBaseUrl(value) {
    return String(value == null ? "" : value).trim().replace(/\/+$/, "");
  }

  function endpointFor(baseUrl) {
    let base = normalizeBaseUrl(baseUrl);
    if (!base) return { error: "未配置 API 地址" };
    if (/\/chat\/completions$/i.test(base)) return { endpoint: base };
    if (/\/v1$/i.test(base)) return { endpoint: base + "/chat/completions" };
    try {
      const url = new URL(base);
      if (url.pathname === "/" || url.pathname === "") {
        if (/(^|\.)api\.deepseek\.com$/i.test(url.hostname)) {
          return { endpoint: base + "/chat/completions" };
        }
        return { endpoint: base + "/v1/chat/completions" };
      }
    }
    catch (e) {
      return { error: "API 地址格式不正确" };
    }
    return { endpoint: base + "/chat/completions" };
  }

  function errorDetailFromResponse(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    try {
      const parsed = JSON.parse(text);
      const error = parsed.error || parsed;
      if (typeof error === "string") return error;
      if (error && typeof error.message === "string") return error.message;
    }
    catch (e) {}
    return text.slice(0, 500);
  }

  function friendlyError(error) {
    const xhr = error && (error.xmlhttp || error.xhr);
    if (xhr) {
      const status = xhr.status;
      const detail = errorDetailFromResponse(xhr.responseText);
      if (status === 401) return `API 鉴权失败（HTTP 401），请检查 API Key。${detail ? " " + detail : ""}`;
      if (status === 403) return `API 拒绝访问（HTTP 403），请检查 API Key 权限或账户状态。${detail ? " " + detail : ""}`;
      if (status === 404) return `API 地址或模型不存在（HTTP 404），请检查 API 地址与模型名。${detail ? " " + detail : ""}`;
      if (status === 429) return `API 请求过于频繁或额度不足（HTTP 429）。${detail ? " " + detail : ""}`;
      if (status >= 500) return `API 服务端错误（HTTP ${status}）。${detail ? " " + detail : ""}`;
      return `API 请求失败${status ? `（HTTP ${status}）` : ""}${detail ? "：" + detail : ""}`;
    }
    const message = String((error && error.message) || error || "未知错误");
    if (/timed?\s*out|timeout/i.test(message)) return "API 请求超时，请检查网络或在设置中增大超时时间。";
    if (/Could not connect|NetworkError|NS_ERROR|unreachable/i.test(message)) {
      return "无法连接 API 地址，请检查网络和 API 地址。";
    }
    return message;
  }

  function timeoutError() {
    const error = new Error("请求超时");
    error.code = "TIMEOUT";
    return error;
  }

  async function requestChat(config, messages, options) {
    const opts = options || {};
    const baseUrl = normalizeBaseUrl(config && config.baseUrl);
    const key = String((config && config.key) || "").trim();
    const model = String((config && config.model) || "").trim();
    if (!baseUrl) throw new Error("未配置 API 地址，请打开 Zotero 设置 → AI 文献信息 填写。");
    if (!key) throw new Error("未配置 API Key，请打开 Zotero 设置 → AI 文献信息 填写。");
    if (!model) throw new Error("未配置模型名，请打开 Zotero 设置 → AI 文献信息 填写。");
    const { endpoint, error: endpointError } = endpointFor(baseUrl);
    if (endpointError) throw new Error(endpointError);

    const maxTokensCap = 8192;
    let maxTokens = Math.max(64, Math.min(maxTokensCap, Number(opts.maxTokens || config.maxTokens) || 4096));
    const timeout = Math.max(5000, Number(opts.timeoutMs || config.timeoutMs) || 90000);
    let attempt = 0;
    let lastError = null;

    while (attempt < 2) {
      attempt++;
      const body = {
        model,
        messages,
        max_tokens: maxTokens,
        stream: false,
      };
      const temperature = Number(opts.temperature != null ? opts.temperature : config.temperature);
      if (Number.isFinite(temperature) && temperature >= 0 && temperature <= 2) {
        body.temperature = temperature;
      }
      let xhr;
      try {
        xhr = await Zotero.HTTP.request("POST", endpoint, {
          body: JSON.stringify(body),
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": "Bearer " + key,
          },
          timeout,
          responseType: "text",
        });
      }
      catch (e) {
        lastError = new Error(friendlyError(e));
        const status = e && e.xmlhttp && typeof e.xmlhttp.status === "number" ? e.xmlhttp.status : -1;
        if (status === 0) {
          // Connection-level failure: retrying the same request is not useful.
          throw lastError;
        }
        if (status >= 400 && status < 500 && status !== 429) {
          // Bad request / auth / model / route errors won't change on retry.
          throw lastError;
        }
        if (attempt > 1) throw lastError;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        continue;
      }

      let data;
      try {
        data = JSON.parse(xhr.responseText);
      }
      catch (e) {
        throw new Error("API 返回的不是有效 JSON：" + String(xhr.responseText || "").slice(0, 300));
      }
      const choice = data && data.choices && data.choices[0];
      const message = (choice && choice.message) || {};
      let content = extractTextContent(message.content);
      if (!content && message.reasoning_content) {
        content = String(message.reasoning_content);
      }
      if (choice && choice.finish_reason === "length" && !String(content || "").trim() && maxTokens < maxTokensCap) {
        maxTokens = Math.min(maxTokensCap, maxTokens * 2);
        lastError = new Error("API 输出被截断，正在以更大 token 上限重试。");
        if (attempt < 2) continue;
      }
      if (!String(content || "").trim()) {
        const refusal = message.refusal ? `：${message.refusal}` : "";
        throw new Error("API 未返回可用内容" + refusal + "。若使用推理模型，可尝试增大 max_tokens。");
      }
      return {
        content: String(content),
        reasoning: message.reasoning_content ? String(message.reasoning_content) : "",
        finishReason: choice ? choice.finish_reason : "",
        usage: data.usage || null,
        model: data.model || model,
      };
    }
    throw lastError || new Error("API 请求失败");
  }

  function extractTextContent(content) {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content.map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        return "";
      }).join("");
    }
    return "";
  }

  /**
   * Pull the first balanced JSON object out of model text.  Handles markdown
   * fences, leading reasoning and trailing prose, and braces inside strings.
   */
  function extractJsonObject(text) {
    let source = String(text == null ? "" : text).trim();
    if (!source) return null;
    source = source.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
    const candidates = [];
    const first = source.indexOf("{");
    if (first >= 0) candidates.push(source.slice(first));
    try {
      const parsed = JSON.parse(source);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
    catch (e) {}
    for (const candidate of candidates) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = 0; i < candidate.length; i++) {
        const ch = candidate[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === "\"") inString = false;
          continue;
        }
        if (ch === "\"") inString = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            const slice = candidate.slice(0, i + 1);
            try {
              const parsed = JSON.parse(slice);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
            }
            catch (e) {}
            break;
          }
        }
      }
    }
    // Last resort for common model quirks: remove trailing commas.
    try {
      const relaxed = source
        .replace(/,\s*([}\]])/g, "$1")
        .replace(/[\u201C\u201D]/g, "\"");
      const start = relaxed.indexOf("{");
      const end = relaxed.lastIndexOf("}");
      if (start >= 0 && end > start) {
        const parsed = JSON.parse(relaxed.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      }
    }
    catch (e) {}
    return null;
  }

  function imageContent(text, imageDataUrl) {
    return [
      { type: "text", text },
      { type: "image_url", image_url: { url: imageDataUrl } },
    ];
  }

  async function testConnection(config) {
    const started = Date.now();
    const result = await requestChat(config, [
      { role: "user", content: "Reply with exactly: pong" },
    ], { maxTokens: 16, timeoutMs: Math.min(Number(config.timeoutMs) || 30000, 30000) });
    return {
      ok: true,
      ms: Date.now() - started,
      model: result.model,
      preview: result.content.slice(0, 80),
    };
  }

  root.api = {
    normalizeBaseUrl,
    endpointFor,
    requestChat,
    extractJsonObject,
    extractTextContent,
    imageContent,
    testConnection,
    friendlyError,
  };
})();
