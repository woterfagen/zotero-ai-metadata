/* global Zotero */
/*
 * Mapping from normalized metadata to Zotero item fields.
 *
 * "Fill blanks" is the default: a non-empty Zotero field is never replaced.
 * With write.overwrite enabled the AI values win for every field and creator
 * role the model supplied; creator roles the model did not mention survive.
 */
(function () {
  "use strict";

  const Z = globalThis.Zotero || (globalThis.Zotero = {});
  const root = Z.AIMetadata || (Z.AIMetadata = {});

  const VENUE_FIELDS = {
    journalArticle: "publicationTitle",
    magazineArticle: "publicationTitle",
    newspaperArticle: "publicationTitle",
    bookSection: "bookTitle",
    conferencePaper: "proceedingsTitle",
    thesis: "university",
    report: "institution",
    preprint: "repository",
    webpage: "websiteTitle",
  };

  const VENUE_LABELS = {
    journalArticle: "期刊",
    magazineArticle: "杂志",
    newspaperArticle: "报纸",
    bookSection: "书名",
    conferencePaper: "会议论文集",
    thesis: "大学",
    report: "机构",
    preprint: "预印本平台",
    webpage: "网站",
  };

  const SCALAR_FIELDS = [
    ["shortTitle", "shortTitle", "短标题"],
    ["originalDate", "originalDate", "原出版日期"],
    ["volume", "volume", "卷"],
    ["numberOfVolumes", "numberOfVolumes", "总卷数"],
    ["issue", "issue", "期"],
    ["pages", "pages", "页码"],
    ["numPages", "numPages", "总页数"],
    ["edition", "edition", "版次"],
    ["series", "series", "丛书"],
    ["seriesNumber", "seriesNumber", "丛书编号"],
    ["seriesTitle", "seriesTitle", "丛书题名"],
    ["seriesText", "seriesText", "丛书说明"],
    ["section", "section", "分册/分栏"],
    ["partNumber", "partNumber", "部编号"],
    ["partTitle", "partTitle", "部题名"],
    ["journalAbbreviation", "journalAbbreviation", "期刊缩写"],
    ["conferenceName", "conferenceName", "会议名称"],
    ["eventPlace", "eventPlace", "会议地点"],
    ["publisher", "publisher", "出版社"],
    ["place", "place", "出版地"],
    ["originalPublisher", "originalPublisher", "原出版社"],
    ["originalPlace", "originalPlace", "原出版地"],
    ["format", "format", "载体/装帧"],
    ["thesisType", "thesisType", "学位类型"],
    ["reportNumber", "reportNumber", "报告编号"],
    ["reportType", "reportType", "报告类型"],
    ["genre", "genre", "体裁"],
    ["websiteType", "websiteType", "网页类型"],
    ["manuscriptType", "manuscriptType", "手稿类型"],
    ["archive", "archive", "档案馆/收藏机构"],
    ["archiveLocation", "archiveLocation", "馆藏位置"],
    ["archiveID", "archiveID", "馆藏编号"],
    ["libraryCatalog", "libraryCatalog", "编目来源"],
    ["callNumber", "callNumber", "索书号"],
    ["rights", "rights", "版权"],
    ["citationKey", "citationKey", "引用键"],
    ["language", "language", "语言"],
    ["doi", "DOI", "DOI"],
    ["isbn", "ISBN", "ISBN"],
    ["issn", "ISSN", "ISSN"],
    ["pmid", "PMID", "PMID"],
    ["pmcid", "PMCID", "PMCID"],
    ["url", "url", "URL"],
    ["accessDate", "accessDate", "访问日期"],
  ];

  const CREATOR_ROLES = [
    { key: "authors", role: "author", label: "作者", axis: "作者" },
    { key: "editors", role: "editor", label: "编者", axis: "编者" },
    { key: "translators", role: "translator", label: "译者", axis: "译者" },
    { key: "seriesEditors", role: "seriesEditor", label: "丛书主编", axis: "丛书" },
    { key: "bookAuthors", role: "bookAuthor", label: "原著作者", axis: "原著作者" },
    { key: "contributors", role: "contributor", label: "贡献者", axis: "贡献者" },
    { key: "reviewedAuthors", role: "reviewedAuthor", label: "被评论作者", axis: "被评论作者" },
  ];

  function safeGetField(item, field) {
    try {
      return String(item.getField(field) || "").trim();
    }
    catch (e) {
      return "";
    }
  }

  function validField(field, typeID) {
    try {
      const fieldID = Zotero.ItemFields.getID(field);
      return fieldID && Zotero.ItemFields.isValidForType(fieldID, typeID);
    }
    catch (e) {
      return false;
    }
  }

  function typeName(typeID) {
    try {
      return Zotero.ItemTypes.getName(typeID) || "";
    }
    catch (e) {
      return "";
    }
  }

  function creatorTypeID(role) {
    try {
      return Zotero.CreatorTypes.getID(role);
    }
    catch (e) {
      return 0;
    }
  }

  function roleValidForType(role, typeID) {
    try {
      const id = creatorTypeID(role);
      return id && Zotero.CreatorTypes.isValidForItemType(id, typeID);
    }
    catch (e) {
      return false;
    }
  }

  function toZoteroCreators(creators, role) {
    return (creators || []).map((creator) => {
      if (creator.name) {
        return { creatorType: role, lastName: creator.name, firstName: "", fieldMode: 1 };
      }
      return {
        creatorType: role,
        firstName: creator.firstName || "",
        lastName: creator.lastName || "",
        fieldMode: 0,
      };
    });
  }

  function creatorsDisplay(creators) {
    return (creators || []).map((creator) => {
      if (creator.name) return creator.name;
      return [creator.firstName, creator.lastName].filter(Boolean).join(" ");
    }).filter(Boolean).join(", ");
  }

  function creatorMatchesRole(creator, role) {
    if (!creator) return false;
    const id = creatorTypeID(role);
    if (id && Number(creator.creatorTypeID) === Number(id)) return true;
    return creator.creatorType === role;
  }

  function roleCreators(item, role) {
    try {
      return item.getCreators().filter((creator) => creatorMatchesRole(creator, role));
    }
    catch (e) {
      return [];
    }
  }

  function venueFieldFor(type) {
    return VENUE_FIELDS[type] || "";
  }

  function venueValue(type, metadata) {
    if (metadata.venue) return metadata.venue;
    if (["thesis", "report", "preprint"].includes(type)) return metadata.publisher || "";
    return "";
  }

  function arxivLine(value) {
    return value ? "arXiv: " + value : "";
  }

  /**
   * Compute changes without mutating the item.
   */
  function computeChanges(item, metadata, overwrite) {
    const m = metadata || {};
    const changes = [];
    const currentType = typeName(item.itemTypeID);
    const desiredType = m.type && ZOTERO_TYPE_EXISTS(m.type) ? m.type : "";
    let typeChanged = false;
    let effectiveType = currentType;
    if (desiredType && desiredType !== currentType && (overwrite || currentType === "document")) {
      typeChanged = true;
      effectiveType = desiredType;
    }
    let effectiveTypeID = item.itemTypeID;
    if (typeChanged) {
      effectiveTypeID = Zotero.ItemTypes.getID(effectiveType);
    }

    if (typeChanged) {
      changes.push({
        kind: "type",
        key: "type",
        label: "条目类型",
        axis: "类型",
        old: root.core.typeLabel(currentType),
        new: root.core.typeLabel(effectiveType),
        type: effectiveType,
      });
    }

    for (const spec of CREATOR_ROLES) {
      const incoming = m[spec.key];
      if (!Array.isArray(incoming) || !incoming.length) continue;
      if (!roleValidForType(spec.role, effectiveTypeID)) continue;
      const existing = roleCreators(item, spec.role);
      if (!overwrite && existing.length) continue;
      const value = toZoteroCreators(incoming, spec.role).map((c) => ({
        creatorType: c.creatorType,
        firstName: c.firstName,
        lastName: c.lastName,
        fieldMode: c.fieldMode,
      }));
      const oldDisplay = creatorsDisplay(existing);
      const newDisplay = incoming.map((creator) => {
        if (creator.name) return creator.name;
        return [creator.firstName, creator.lastName].filter(Boolean).join(" ");
      }).filter(Boolean).join(", ");
      if (!existing.length || oldDisplay !== newDisplay) {
        changes.push({
          kind: "creators",
          role: spec.role,
          key: spec.key,
          label: spec.label,
          axis: spec.axis,
          old: oldDisplay,
          new: newDisplay,
          creators: value,
        });
      }
    }

    // title and date
    const title = root.core.cleanSpace(m.title);
    if (title && validField("title", effectiveTypeID)) {
      const old = safeGetField(item, "title");
      if ((!old || overwrite) && old !== title) {
        changes.push({ kind: "field", field: "title", key: "title", label: "标题", axis: "标题", old, new: title });
      }
    }
    const date = root.core.cleanSpace(m.date || m.year);
    if (date && validField("date", effectiveTypeID)) {
      const old = safeGetField(item, "date");
      if ((!old || overwrite) && old !== date) {
        changes.push({ kind: "field", field: "date", key: "date", label: "日期", axis: "日期", old, new: date });
      }
    }

    // venue (journal / proceedings / university / institution / repository)
    const venueField = venueFieldFor(effectiveType);
    const venue = root.core.cleanSpace(venueValue(effectiveType, m));
    if (venueField && venue && validField(venueField, effectiveTypeID)) {
      const old = safeGetField(item, venueField);
      if ((!old || overwrite) && old !== venue) {
        changes.push({
          kind: "field",
          field: venueField,
          key: "venue",
          label: VENUE_LABELS[effectiveType] || "刊名",
          axis: "期刊/会议",
          old,
          new: venue,
        });
      }
    }

    for (const [key, field, label] of SCALAR_FIELDS) {
      let value = m[key] != null ? String(m[key]) : "";
      value = key === "doi" ? root.core.normalizeDoi(value) : root.core.cleanSpace(value);
      if (!value) continue;
      if (!validField(field, effectiveTypeID)) continue;
      const old = safeGetField(item, field);
      if ((!old || overwrite) && old !== value) {
        changes.push({ kind: "field", field, key, label, axis: label, old, new: value });
      }
    }

    // abstract
    const abstract = root.core.cleanMultiline(m.abstract);
    if (abstract && validField("abstractNote", effectiveTypeID)) {
      const old = safeGetField(item, "abstractNote");
      if ((!old || overwrite) && old !== abstract) {
        changes.push({ kind: "field", field: "abstractNote", key: "abstract", label: "摘要", axis: "摘要", old, new: abstract });
      }
    }

    // arXiv identifier is kept in Extra without discarding unrelated lines.
    if (m.arxivId) {
      const old = safeGetField(item, "extra");
      const line = arxivLine(m.arxivId);
      if (!old.includes(m.arxivId)) {
        const value = old ? old.replace(/\s+$/, "") + "\n" + line : line;
        changes.push({ kind: "field", field: "extra", key: "arxiv", label: "arXiv", axis: "arXiv", old, new: value });
      }
    }

    return changes;
  }

  function ZOTERO_TYPE_EXISTS(type) {
    try {
      return !!Zotero.ItemTypes.getID(type);
    }
    catch (e) {
      return false;
    }
  }

  /**
   * Apply the planned changes and save.  Returns the applied change list.
   */
  async function applyChanges(item, changes) {
    if (!changes || !changes.length) return [];
    const list = changes.slice();
    // Type must change first so field validity and creator types are correct.
    const typeChange = list.find((change) => change.kind === "type");
    if (typeChange) {
      item.setType(Zotero.ItemTypes.getID(typeChange.type), true);
    }
    for (const change of list) {
      if (change.kind === "type") continue;
      if (change.kind === "field") {
        item.setField(change.field, change.new);
        continue;
      }
      if (change.kind === "creators") {
        const existing = item.getCreators();
        const keep = existing.filter((creator) => !creatorMatchesRole(creator, change.role));
        const additions = change.creators.map((creator) => Object.assign({}, creator));
        item.setCreators(keep.concat(additions));
      }
    }
    await item.saveTx();
    return list;
  }

  function changesText(changes) {
    if (!changes || !changes.length) return "没有需要补全的字段。";
    return changes.map((change, index) => {
      const oldPart = change.old ? `（原：${change.old}）` : "（原为空）";
      return `${index + 1}. ${change.label}：${change.new} ${oldPart}`;
    }).join("\n");
  }

  root.apply = {
    computeChanges,
    applyChanges,
    changesText,
    venueFieldFor,
  };
})();
