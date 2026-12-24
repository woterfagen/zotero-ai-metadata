/* Default preferences for Zotero AI Metadata.
 * These are defaults only; user values are stored in Zotero's profile prefs.
 */
pref("extensions.zotero-ai-metadata.api.provider", "deepseek");
pref("extensions.zotero-ai-metadata.api.baseUrl", "https://api.deepseek.com");
pref("extensions.zotero-ai-metadata.api.key", "");
pref("extensions.zotero-ai-metadata.api.model", "deepseek-chat");
pref("extensions.zotero-ai-metadata.api.maxTokens", 4096);
pref("extensions.zotero-ai-metadata.api.timeoutMs", 90000);
pref("extensions.zotero-ai-metadata.api.temperature", 0.1);

pref("extensions.zotero-ai-metadata.read.batchSize", 2);
pref("extensions.zotero-ai-metadata.read.maxPages", 12);
pref("extensions.zotero-ai-metadata.read.minConfidence", 0.65);
pref("extensions.zotero-ai-metadata.read.pageChars", 4500);

pref("extensions.zotero-ai-metadata.write.overwrite", false);
pref("extensions.zotero-ai-metadata.write.confirm", true);

pref("extensions.zotero-ai-metadata.ocr.enabled", true);
pref("extensions.zotero-ai-metadata.ocr.baseUrl", "");
pref("extensions.zotero-ai-metadata.ocr.key", "");
pref("extensions.zotero-ai-metadata.ocr.model", "");
pref("extensions.zotero-ai-metadata.ocr.maxPages", 4);

pref("extensions.zotero-ai-metadata.debug", false);
