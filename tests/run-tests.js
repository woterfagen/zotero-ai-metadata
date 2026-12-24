/* Minimal Node test harness for the pure plugin logic (no Zotero needed). */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
globalThis.Zotero = {};

function load(file) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "content", file), "utf8"), { filename: file });
}

load("core.js");
load("api.js");
load("qr.js");

const core = Zotero.AIMetadata.core;
const api = Zotero.AIMetadata.api;
const qr = Zotero.AIMetadata.qr;

// --- page planning: sequential front window, then head/tail alternating ------
assert.deepEqual(core.makePagePlan(10, 2, 6, 0), [[0, 1], [8, 9], [2, 3]]);
assert.deepEqual(core.makePagePlan(10, 2, 6), [[0, 1], [2, 3], [4, 5]]);
assert.deepEqual(core.makePagePlan(10, 2, 20, 10), [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]);
assert.deepEqual(core.makePagePlan(25, 2, 20, 10), [
  [0, 1], [2, 3], [4, 5], [6, 7], [8, 9],
  [10, 11], [23, 24], [12, 13], [21, 22], [14, 15],
]);
assert.deepEqual(core.makePagePlan(3, 2, 10), [[0, 1], [2]]);
assert.deepEqual(core.makePagePlan(10, 2, 5), [[0, 1], [2, 3], [4]]);
assert.deepEqual(core.makePagePlan(1, 2, 6), [[0]]);
assert.deepEqual(core.makePagePlan(0, 2, 6), []);
for (let total = 1; total <= 20; total++) {
  for (let cap = 1; cap <= total + 2; cap++) {
    for (const frontPages of [0, 10]) {
      const plan = core.makePagePlan(total, 2, cap, frontPages);
      const pages = plan.flat();
      assert.ok(pages.length <= cap, `${total}/${cap} exceeded cap`);
      assert.equal(new Set(pages).size, pages.length, `${total}/${cap} duplicated a page`);
      assert.ok(pages.every((p) => p >= 0 && p < total));
      const front = Math.min(total, cap, frontPages);
      assert.deepEqual(pages.slice(0, front), Array.from({ length: front }, (_, i) => i),
        `${total}/${cap}/${frontPages} front pages are not sequential`);
    }
  }
}

// --- QR payload formatting and deduplication --------------------------------
assert.equal(qr.appendQrContent("OCR text", []), "OCR text");
assert.equal(qr.appendQrContent("", []), "");
assert.equal(
  qr.appendQrContent("OCR text", [
    { data: " https://doi.org/10.1234/abc " },
    { data: "https://doi.org/10.1234/abc" },
  ]),
  "OCR text\n\n【二维码解码内容】\nhttps://doi.org/10.1234/abc"
);
assert.equal(
  qr.appendQrContent("", ["ISBN 9780306406157", "https://example.test/book"]),
  "【二维码解码内容 1】\nISBN 9780306406157\n\n【二维码解码内容 2】\nhttps://example.test/book"
);

// --- text quality -------------------------------------------------------------
assert.equal(core.isUsableText("A".repeat(80)), true);
assert.equal(core.isUsableText("1 2 3"), false);
assert.equal(core.isUsableText("\uFFFD".repeat(200)), false);
assert.equal(core.isUsableText("word ".repeat(30) + "\uFFFD".repeat(200)), false);

// --- metadata normalisation ---------------------------------------------------
const meta = core.normalizeMetadata({
  type: "journal-article",
  title: "  A Study of Things. ",
  authors: ["Doe, Jane", "张三", "A. Smith and B. Jones"],
  year: "2023",
  journal: "Journal of Tests",
  volume: "12",
  issue: "3",
  pages: "45–67",
  doi: "https://doi.org/10.1234/ABC.567",
  confidence: 0.92,
  searchable: true,
}, "journalArticle");
assert.equal(meta.type, "journalArticle");
assert.equal(meta.title, "A Study of Things");
assert.equal(meta.authors.length, 4);
assert.deepEqual(meta.authors[0], { firstName: "Jane", lastName: "Doe" });
assert.deepEqual(meta.authors[1], { firstName: "", lastName: "张三" });
assert.deepEqual(meta.authors[2], { firstName: "A.", lastName: "Smith" });
assert.deepEqual(meta.authors[3], { firstName: "B.", lastName: "Jones" });
assert.equal(meta.year, "2023");
assert.equal(meta.venue, "Journal of Tests");
assert.equal(meta.pages, "45-67");
assert.equal(meta.doi, "10.1234/abc.567");
assert.equal(core.isSearchable(meta), true);

assert.equal(core.normalizeIsbn("978-0-306-40615-7"), "9780306406157");
assert.equal(core.normalizeIsbn("0-306-40615-2"), "0306406152");
assert.equal(core.normalizeIsbn("978-0-306-40615-8"), ""); // bad check digit
assert.equal(core.normalizeArxiv("arXiv:2301.12345v2"), "2301.12345v2");
assert.equal(core.normalizeArxiv("https://arxiv.org/abs/2301.12345"), "2301.12345");

assert.equal(core.isSearchable(core.normalizeMetadata({ title: "Only a title" })), false);
assert.equal(core.isSearchable(core.normalizeMetadata({ title: "Only a title", year: "2020" })), true);
assert.equal(core.isSearchable(core.normalizeMetadata({ readable: false, title: "X", doi: "10.1/x" })), false);

const merged = core.mergeMetadata(
  { title: "Old", year: "2020", authors: [{ firstName: "A", lastName: "B" }] },
  { title: "", year: "2021", authors: [] }
);
assert.equal(merged.title, "Old");
assert.equal(merged.year, "2021");
assert.equal(merged.authors.length, 1);

assert.ok(core.titleSimilarity("A Study of Things", "A study of things.") === 1);
assert.ok(core.titleSimilarity("Deep Learning for OCR", "Deep Learning for OCR: A Survey") > 0.7);

// --- richer metadata and enrichment planning ---------------------------------
const rich = core.normalizeMetadata({
  type: "book",
  title: "A Rich Book.",
  shortTitle: "ARB",
  authors: ["Doe, Jane"],
  translators: ["李 四"],
  contributors: ["王五"],
  year: "2010",
  date: "2010-05-01",
  originalDate: "1998",
  publisher: "Example Press",
  place: "Beijing",
  originalPublisher: "Old Press",
  originalPlace: "Shanghai",
  edition: "2",
  series: "Test Series",
  seriesNumber: "7",
  numPages: "320",
  format: "平装",
  language: "zh",
  isbn: "978-0-306-40615-7",
  doi: "https://doi.org/10.1234/ABC",
  rights: "© 2010 Example Press",
  abstract: "  First line.  \n\n\nSecond line. ",
  accessDate: "2024-02-29.",
  missing: ["issn"],
});
assert.equal(rich.type, "book");
assert.equal(rich.shortTitle, "ARB");
assert.equal(rich.originalDate, "1998");
assert.equal(rich.publisher, "Example Press");
assert.equal(rich.originalPublisher, "Old Press");
assert.equal(rich.seriesNumber, "7");
assert.equal(rich.numPages, "320");
assert.equal(rich.format, "平装");
assert.equal(rich.isbn, "9780306406157");
assert.equal(rich.doi, "10.1234/abc");
assert.equal(rich.accessDate, "2024-02-29");
assert.equal(rich.abstract, "First line.\n\nSecond line.");
assert.equal(rich.translators.length, 1);
assert.equal(rich.contributors[0].lastName, "王五");
assert.deepEqual(Array.from(rich.missing), ["issn"]);

assert.deepEqual(core.makeEnrichmentPlan(10, [0, 1, 8, 9], 2, 6), [[2, 3], [4, 5], [6, 7]]);
assert.deepEqual(core.makeEnrichmentPlan(10, [0, 1, 8, 9], 2, 2), [[2, 3]]);
assert.deepEqual(core.makeEnrichmentPlan(4, [0, 1, 2, 3], 2, 6), []);
assert.deepEqual(core.makeEnrichmentPlan(10, [0, 1], 3, 100), [[2, 3, 4], [5, 6, 7], [8, 9]]);

// --- API helpers --------------------------------------------------------------
assert.equal(api.endpointFor("https://api.deepseek.com").endpoint, "https://api.deepseek.com/chat/completions");
assert.equal(api.endpointFor("https://api.openai.com/v1").endpoint, "https://api.openai.com/v1/chat/completions");
assert.equal(api.endpointFor("https://openai.example.com").endpoint, "https://openai.example.com/v1/chat/completions");
assert.equal(api.endpointFor("https://x.test/v1/chat/completions").endpoint, "https://x.test/v1/chat/completions");
assert.ok(api.endpointFor("").error);

assert.deepEqual(api.extractJsonObject('```json\n{"title":"A {B}","year":"2020"}\n```'), { title: "A {B}", year: "2020" });
assert.deepEqual(api.extractJsonObject('Here: {"title":"X",} done'), { title: "X" });
assert.deepEqual(api.extractJsonObject('{"title":"X","reason":"has } inside"} trailing'), { title: "X", reason: "has } inside" });
assert.equal(api.extractJsonObject("no json here"), null);

// --- settings (stubbed prefs) ------------------------------------------------
const prefs = new Map();
globalThis.Services = {
  prefs: {
    prefHasUserValue: (name) => prefs.has(name),
    getBoolPref: (name, fallback) => (prefs.has(name) ? prefs.get(name) : fallback),
    getIntPref: (name, fallback) => (prefs.has(name) ? prefs.get(name) : fallback),
    getFloatPref: (name, fallback) => (prefs.has(name) ? prefs.get(name) : fallback),
    getStringPref: (name, fallback) => (prefs.has(name) ? prefs.get(name) : fallback),
    setBoolPref: (name, value) => prefs.set(name, value),
    setIntPref: (name, value) => prefs.set(name, value),
    setFloatPref: (name, value) => prefs.set(name, value),
    setStringPref: (name, value) => prefs.set(name, value),
  },
};
load("settings.js");
const settings = Zotero.AIMetadata.settings;
settings.writeDefaults();
assert.equal(settings.get("api.provider"), "deepseek");
assert.equal(settings.get("read.enrichPages"), 6);
assert.equal(settings.get("read.frontPages"), 10);
assert.equal(settings.getApiConfig("api").baseUrl, "https://api.deepseek.com");
const inherited = settings.getApiConfig("ocr");
assert.equal(inherited.baseUrl, "https://api.deepseek.com");
assert.equal(inherited.model, "deepseek-chat");
assert.equal(inherited.inherited, true);
settings.set("ocr.baseUrl", "https://api.openai.com/v1");
settings.set("ocr.model", "gpt-4o-mini");
const own = settings.getApiConfig("ocr");
assert.equal(own.baseUrl, "https://api.openai.com/v1");
assert.equal(own.model, "gpt-4o-mini");
assert.equal(own.inherited, false);
settings.set("ocr.baseUrl", "");
settings.set("ocr.model", "");
assert.equal(settings.asInt("999", 2, 60, 12), 60);
assert.equal(settings.asInt("abc", 2, 60, 12), 12);
assert.equal(settings.detectProvider("https://api.deepseek.com", "deepseek-chat"), "deepseek");
assert.equal(settings.detectProvider("https://api.openai.com/v1", "gpt-4o-mini"), "openai");
assert.equal(settings.detectProvider("https://api.openai.com/v1", "custom-model"), "custom");

// --- apply: Zotero stores creator roles as creatorTypeID ----------------------
Zotero.ItemTypes = {
  getID: (name) => ({ journalArticle: 1, book: 2, document: 34 })[name] || 0,
  getName: (id) => ({ 1: "journalArticle", 2: "book", 34: "document" })[id] || "",
};
const FIELD_IDS = {
  title: 1, date: 2, publicationTitle: 3, volume: 4, issue: 5, pages: 6,
  DOI: 7, ISBN: 8, ISSN: 9, publisher: 10, place: 11, edition: 12,
  series: 13, language: 14, url: 15, abstractNote: 16, extra: 17,
  seriesNumber: 18, numPages: 19, format: 20, shortTitle: 21, originalDate: 22,
  originalPublisher: 23, originalPlace: 24, numberOfVolumes: 25, rights: 26,
};
Zotero.ItemFields = {
  getID: (name) => FIELD_IDS[name] || 0,
  isValidForType: (fieldID, typeID) => fieldID > 0 && (typeID === 1 || typeID === 2 || typeID === 34),
};
Zotero.CreatorTypes = {
  getID: (role) => ({
    author: 1, editor: 2, translator: 3, seriesEditor: 4,
    bookAuthor: 5, contributor: 6, reviewedAuthor: 7,
  })[role] || 0,
  isValidForItemType: () => true,
};
load("apply.js");
const apply = Zotero.AIMetadata.apply;

function makeMockItem(initialType = 1, seedFields, seedCreators) {
  let typeID = initialType;
  let fields = seedFields || {
    title: "Existing Title",
    date: "2020",
    publicationTitle: "Old Journal",
    volume: "1",
    DOI: "",
    extra: "",
  };
  let creators = seedCreators || [
    { firstName: "Ada", lastName: "Lovelace", creatorTypeID: 1, fieldMode: 0 },
    { firstName: "Grace", lastName: "Hopper", creatorTypeID: 2, fieldMode: 0 },
    { firstName: "Alan", lastName: "Turing", creatorTypeID: 3, fieldMode: 0 },
  ];
  return {
    get itemTypeID() { return typeID; },
    getField: (field) => fields[field] || "",
    getCreators: () => creators.map((creator) => Object.assign({}, creator)),
    setType: (id) => { typeID = id; },
    setField: (field, value) => { fields[field] = value; },
    setCreators: (list) => { creators = list.map((creator) => Object.assign({}, creator)); },
    saveTx: async () => {},
    debug: () => ({ typeID, fields, creators }),
  };
}

const item = makeMockItem();
const fillChanges = apply.computeChanges(item, {
  title: "AI Title",
  authors: [{ firstName: "New", lastName: "Author" }],
  editors: [{ firstName: "New", lastName: "Editor" }],
  year: "2024",
  venue: "New Journal",
  volume: "9",
  issue: "4",
  doi: "https://doi.org/10.5555/ABC",
}, false);
assert.deepEqual(fillChanges.map((change) => change.key), ["issue", "doi"]);
(async () => {
  await apply.applyChanges(item, fillChanges);
  assert.equal(item.debug().fields.issue, "4");
  assert.equal(item.debug().fields.DOI, "10.5555/abc");
  assert.equal(item.debug().creators.length, 3, "fill mode must not touch existing roles");
  assert.equal(item.debug().creators[0].creatorTypeID, 1);

  const overwriteChanges = apply.computeChanges(item, {
    title: "AI Title",
    authors: [{ firstName: "New", lastName: "Author" }],
    editors: [{ firstName: "New", lastName: "Editor" }],
    year: "2024",
    venue: "New Journal",
    volume: "9",
    doi: "https://doi.org/10.5555/ABC",
  }, true);
  assert.ok(overwriteChanges.some((change) => change.key === "authors"));
  assert.ok(overwriteChanges.some((change) => change.key === "editors"));
  await apply.applyChanges(item, overwriteChanges);
  const debug = item.debug();
  assert.equal(debug.fields.title, "AI Title");
  assert.equal(debug.fields.date, "2024");
  assert.equal(debug.fields.publicationTitle, "New Journal");
  assert.equal(debug.fields.volume, "9");
  assert.equal(debug.creators.length, 3, "translator must be preserved");
  assert.ok(debug.creators.some((creator) => creator.creatorType === "author" && creator.lastName === "Author"));
  assert.ok(debug.creators.some((creator) => creator.creatorType === "editor" && creator.lastName === "Editor"));
  assert.ok(debug.creators.some((creator) => creator.creatorTypeID === 3 && creator.lastName === "Turing"));
  assert.ok(!debug.creators.some((creator) => creator.lastName === "Lovelace"));

  // Rich book metadata: all new scalar fields and creator roles reach the item.
  const book = makeMockItem(2, {}, []);
  const bookMeta = {
    type: "book",
    title: "Book Title",
    shortTitle: "BT",
    authors: [{ firstName: "A.", lastName: "Author" }],
    translators: [{ firstName: "", lastName: "李四" }],
    contributors: [{ firstName: "B.", lastName: "Contributor" }],
    seriesEditors: [{ firstName: "C.", lastName: "SeriesEditor" }],
    bookAuthors: [{ firstName: "D.", lastName: "BookAuthor" }],
    reviewedAuthors: [{ firstName: "E.", lastName: "Reviewed" }],
    year: "2010",
    originalDate: "1998",
    publisher: "Example Press",
    place: "Beijing",
    originalPublisher: "Old Press",
    originalPlace: "Shanghai",
    edition: "2",
    series: "Test Series",
    seriesNumber: "7",
    numPages: "320",
    format: "平装",
    language: "zh",
    isbn: "9780306406157",
    doi: "10.1234/abc",
    rights: "© 2010 Example Press",
  };
  const bookChanges = apply.computeChanges(book, bookMeta, false);
  const bookFields = bookChanges.filter((change) => change.kind === "field").map((change) => change.field);
  for (const field of [
    "shortTitle", "date", "originalDate", "publisher", "place", "originalPublisher",
    "originalPlace", "edition", "series", "seriesNumber", "numPages", "format",
    "language", "ISBN", "DOI", "rights",
  ]) {
    assert.ok(bookFields.includes(field), `missing book field ${field}`);
  }
  assert.ok(!bookFields.includes("pages"), "a whole book must not use article pages");
  await apply.applyChanges(book, bookChanges);
  const bookDebug = book.debug();
  assert.equal(bookDebug.fields.publisher, "Example Press");
  assert.equal(bookDebug.fields.numPages, "320");
  assert.equal(bookDebug.fields.DOI, "10.1234/abc");
  assert.equal(bookDebug.creators.length, 6);
  for (const role of ["author", "translator", "contributor", "seriesEditor", "bookAuthor", "reviewedAuthor"]) {
    assert.ok(bookDebug.creators.some((creator) => creator.creatorType === role), `missing role ${role}`);
  }

  // Fill mode must preserve an existing non-empty new field.
  const filledBook = makeMockItem(2, { publisher: "Keep Me" }, []);
  const fillRich = apply.computeChanges(filledBook, bookMeta, false);
  assert.ok(!fillRich.some((change) => change.field === "publisher"));
  const overwriteRich = apply.computeChanges(filledBook, bookMeta, true);
  assert.ok(overwriteRich.some((change) => change.field === "publisher" && change.new === "Example Press"));
  console.log("All tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
