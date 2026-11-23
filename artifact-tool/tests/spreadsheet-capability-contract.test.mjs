import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/index.mjs";

test("Workbook reports stable local spreadsheet capabilities and exclusions", () => {
  const capabilities = Workbook.capabilities();
  const byId = new Map(capabilities.map((item) => [item.id, item]));

  assert.equal(byId.get("xlsx.create")?.status, "supported");
  assert.equal(byId.get("xlsx.import")?.status, "partial");
  assert.match(byId.get("xlsx.export")?.limitation ?? "", /refused/i);
  assert.equal(byId.get("csv.import")?.status, "supported");
  assert.match(byId.get("range.operations")?.description ?? "", /display formulas and formula metadata/i);
  assert.equal(byId.get("data-validation")?.status, "partial");
  assert.equal(byId.get("pivot-tables")?.status, "partial");
  assert.match(byId.get("pivot-tables")?.limitation ?? "", /block export/i);
  assert.equal(byId.get("formulas.evaluate")?.status, "partial");
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /CHOOSE/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /\bADDRESS\b/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /\bISFORMULA\b.*\bFORMULATEXT\b/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /\bISNONTEXT\b.*\bN\b.*\bNA\b/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /DATEDIF.*DAYS360.*NETWORKDAYS.*WORKDAY.*YEARFRAC.*DATEVALUE.*TIMEVALUE/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /GCD.*LCM.*FACT.*COMBIN.*PERMUTATIONA/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /AVEDEV.*CORREL.*COVARIANCE\.P.*STEYX/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /F\.DIST.*F\.DIST\.RT.*F\.INV.*F\.INV\.RT.*F\.TEST.*FDIST.*FINV.*FTEST/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /GAMMA\.DIST.*GAMMA\.INV.*GAMMALN.*GAMMADIST.*GAMMAINV.*EXPON\.DIST.*EXPONDIST/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /SLN.*SYD.*DB.*DDB.*VDB.*depreciation/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /BINOM\.DIST.*BINOM\.DIST\.RANGE.*BINOM\.INV.*BINOMDIST.*CRITBINOM/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /POISSON\.DIST.*POISSON.*NEGBINOM\.DIST.*NEGBINOMDIST/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /MODE\/MODE\.SNGL\/MODE\.MULT.*RANK\.AVG/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /AVERAGEA.*MAXA.*MINA.*STDEVA.*STDEVPA.*VARA.*VARPA/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /NORM\.DIST.*NORM\.S\.DIST.*NORM\.INV.*NORM\.S\.INV/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /LOGNORM\.DIST.*LOGNORM\.INV.*LOGNORMDIST.*LOGINV/);
  for (const functionName of ["COUNTIF", "SUMIF", "AVERAGEIF", "COUNTIFS", "SUMIFS", "AVERAGEIFS"]) {
    assert.match(byId.get("formulas.evaluate")?.description ?? "", new RegExp(`\\b${functionName}\\b`));
  }
  assert.equal(byId.get("formulas.indirect")?.status, "partial");
  assert.equal(byId.get("formulas.offset")?.status, "partial");
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /SEQUENCE.*UNIQUE.*FILTER.*SORT.*VSTACK.*HSTACK.*spill references/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /MAP.*REDUCE.*SCAN.*MAKEARRAY/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /GROUPBY/);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /PIVOTBY/);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /PIVOTBY.*hierarchical subtotals.*relative_to/s);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /ordinary value\/formula\/clear\/copy edits recalculate dependent formulas/i);
  assert.match(byId.get("formulas.evaluate")?.description ?? "", /opt-in iterative calculation/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /disabled by default/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /100,000 cells/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /locale-specific numeric date order/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /GCD inputs and LCM results must be below 2\^53/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /paired statistical functions require equal-sized arrays/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /F-distribution functions truncate degrees of freedom.*F\.DIST requires a Boolean cumulative flag/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /GAMMA\.DIST requires nonnegative x.*GAMMA\.INV accepts probabilities.*EXPON\.DIST requires nonnegative x/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /BINOM\.DIST truncates counts.*BINOM\.DIST\.RANGE returns inclusive success ranges.*BINOM\.INV requires probabilities/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /POISSON\.DIST truncates x.*NEGBINOM\.DIST truncates failure\/success counts/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /SLN, SYD, DB, DDB, and VDB require nonnegative cost\/salvage values/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /MODE\.MULT spills every tied mode vertically.*RANK\.AVG averages tied ranks/i);
  assert.match(byId.get("formulas.evaluate")?.limitation ?? "", /A statistical functions count logical values as 1\/0 and text in arrays or ranges as zero/i);
  assert.equal(byId.get("workbook.render")?.status, "partial");
  assert.match(byId.get("workbook.render")?.limitation ?? "", /100,000 cells/i);
  assert.match(byId.get("workbook.render")?.limitation ?? "", /omits .*charts, images, shapes, and sparklines/i);
  assert.match(byId.get("xlsx.import")?.limitation ?? "", /external workbook link parts.*not resolved or refreshed/i);
  assert.match(byId.get("workbook.inspect")?.description ?? "", /supported workbook base-style inheritance/i);
  assert.equal(byId.get("google-sheets")?.status, "excluded");
  assert.equal(byId.get("comments.create")?.status, "partial");
  assert.match(byId.get("workbook.render")?.limitation ?? "", /render/i);
});

test("capability inventory covers Codex-local workbook workflows and reports implemented objects accurately", () => {
  const capabilities = Workbook.capabilities();
  const byId = new Map(capabilities.map((item) => [item.id, item]));

  for (const id of [
    "xlsx.export",
    "defined-names",
    "range.operations",
    "worksheet.structure",
    "worksheet.visibility",
    "worksheet.autoFilter",
    "formulas.indirect",
    "formulas.offset",
    "formatting",
    "worksheet-view",
    "data-validation",
    "conditional-formatting",
    "tables.create",
    "pivot-tables",
    "chart.create",
    "images.create",
    "shapes.create",
    "comments.create",
    "notes.create",
    "sparklines.create",
    "data-tables.create",
    "workbook.inspect",
    "workbook.trace",
    "workbook.render",
    "openai-backend",
  ]) {
    assert.ok(byId.has(id), `missing capability ${id}`);
  }

  assert.equal(byId.get("images.create")?.status, "partial");
  assert.equal(byId.get("notes.create")?.status, "supported");
  assert.match(byId.get("notes.create")?.limitation ?? "", /VML geometry|metadata/i);
  assert.equal(byId.get("shapes.create")?.status, "partial");
  assert.match(byId.get("shapes.create")?.description ?? "", /preset.*shapes/i);
  assert.match(byId.get("shapes.create")?.limitation ?? "", /custom geometry/i);
  assert.equal(byId.get("sparklines.create")?.status, "partial");
  assert.match(byId.get("sparklines.create")?.description ?? "", /axis color/i);
  assert.equal(byId.get("worksheet-view")?.status, "partial");
  assert.equal(byId.get("openai-backend")?.status, "excluded");
  assert.equal(byId.get("defined-names")?.status, "partial");
  assert.equal(byId.get("worksheet.autoFilter")?.status, "partial");
  assert.match(byId.get("worksheet.autoFilter")?.limitation ?? "", /block(?:s)? export/i);
  assert.match(byId.get("worksheet.autoFilter")?.limitation ?? "", /imported worksheet AutoFilters with list and one\/two string or numeric custom conditions round-trip/i);
  assert.equal(byId.get("worksheet.structure")?.status, "partial");
  assert.equal(byId.get("worksheet.visibility")?.status, "supported");
  assert.match(byId.get("worksheet.structure")?.description ?? "", /Insert or delete worksheet rows and columns/i);
  assert.match(byId.get("worksheet.structure")?.limitation ?? "", /push populated cells beyond worksheet limits/i);
  assert.ok(byId.get("images.create")?.limitation);
  assert.ok(byId.get("notes.create")?.limitation);
});

test("workbook.help returns bounded matching capability documentation", () => {
  const workbook = Workbook.create();
  const help = workbook.help("chart", { maxResults: 1 });

  assert.equal(help.results.length, 1);
  assert.match(help.results[0].id, /chart/i);
  assert.equal(help.truncated, true);
});

test("workbook.help looks up supported formula syntax and emits bounded NDJSON", () => {
  const workbook = Workbook.create();
  const help = workbook.help("fx.PMT", { include: "index,examples,notes", maxChars: 3000 });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "fx.PMT");
  assert.equal(entries[0].category, "financial");
  assert.match(entries[0].signature, /^PMT\(/);
  assert.ok(entries[0].examples.length > 0);
  assert.ok(entries[0].notes.length > 0);
  assert.ok(help.ndjson.length <= 3000);
});

test("workbook.help documents LET bindings and local-name prefixes", () => {
  const workbook = Workbook.create();
  const help = workbook.help("fx.LET", { include: "index,examples,notes" });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "fx.LET");
  assert.equal(entries[0].category, "logical");
  assert.match(entries[0].signature, /^LET\(/);
  assert.ok(entries[0].examples.some((example) => example.includes("_xlpm.")));
  assert.ok(entries[0].notes.some((note) => note.includes("scope")));
});

test("workbook.help documents BYROW, BYCOL, and LAMBDA formula support", () => {
  const workbook = Workbook.create();
  for (const [name, category] of [["BYROW", "lookup-reference"], ["BYCOL", "lookup-reference"], ["LAMBDA", "logical"]]) {
    const help = workbook.help(`fx.${name}`, { include: "index,examples,notes" });
    const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, `fx.${name}`);
    assert.equal(entries[0].category, category);
    assert.match(entries[0].signature, new RegExp(`^${name}\\(`));
    assert.ok(entries[0].examples.length > 0);
  }
});

test("workbook.help searches formula categories and limits matching functions", () => {
  const workbook = Workbook.create();
  const help = workbook.help("fx.*", {
    search: "financial",
    include: "index,examples",
    maxResults: 2,
  });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.equal(entries.length, 2);
  assert.ok(entries.every((entry) => entry.category === "financial"));
  assert.equal(help.truncated, true);
  assert.ok(help.results.every((entry) => entry.id.startsWith("fx.")));
});

test("workbook.help looks up documented local API members", () => {
  const workbook = Workbook.create();
  const help = workbook.help("range.setNumberFormat", { include: "index,examples,notes" });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "range.setNumberFormat");
  assert.match(entries[0].signature, /setNumberFormat\(/);
  assert.ok(entries[0].examples.length > 0);
  assert.ok(entries[0].notes.length > 0);
});

test("workbook.help indexes file, calculation, and advanced worksheet operations", () => {
  const workbook = Workbook.create();
  const importHelp = workbook.help("SpreadsheetFile.importXlsx", { include: "index,examples,notes" });
  const importEntry = JSON.parse(importHelp.ndjson);
  const calculationHelp = workbook.help("workbook.*", { search: "recalculate", include: "index" });
  const notesHelp = JSON.parse(workbook.help("workbook.notes.add", { include: "index,examples,notes" }).ndjson);

  assert.equal(importEntry.id, "SpreadsheetFile.importXlsx");
  assert.equal(importEntry.status, "partial");
  assert.match(importEntry.signature, /ArrayBuffer/);
  assert.match(importEntry.description, /byte-array view/);
  assert.ok(calculationHelp.results.some((entry) => entry.id === "workbook.recalculate"));
  assert.equal(notesHelp.status, "supported");
  assert.match(notesHelp.notes.join(" "), /VML|unsupported/i);

  const usedRange = JSON.parse(workbook.help("worksheet.getUsedRange", { include: "index,notes" }).ndjson);
  assert.match(usedRange.notes.join(" "), /direct cell formats/);
  const tabColor = JSON.parse(workbook.help("worksheet.tabColor", { include: "index,examples,notes" }).ndjson);
  assert.match(tabColor.notes.join(" "), /color object.*rgb/i);
  const borders = JSON.parse(workbook.help("range.format.borders", { include: "index,notes" }).ndjson);
  assert.match(borders.notes.join(" "), /-4138 \(medium\)/);
});

test("API help index has unique, serializable operation IDs", () => {
  const workbook = Workbook.create();
  const entries = workbook.help("*", { maxResults: 100, maxChars: 100_000 }).results;
  const ids = entries.map((entry) => entry.id);

  assert.ok(entries.length >= 50);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(entries.every((entry) => entry.signature && entry.description && ["supported", "partial"].includes(entry.status)));
  assert.doesNotThrow(() => JSON.stringify(entries));
});

test("workbook.help searches API entries by regex and bounds NDJSON", () => {
  const workbook = Workbook.create();
  const help = workbook.help("*", {
    search: "fill|borders|autofit",
    include: "index,examples",
    maxChars: 1000,
  });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.ok(entries.length > 0);
  assert.ok(entries.some((entry) => /fill|borders|autofit/i.test(entry.id + entry.description)));
  assert.ok(help.ndjson.length <= 1000);

  const rangeHelp = workbook.help("range.*", { search: "sort", include: "index" });
  assert.ok(rangeHelp.results.some((entry) => entry.id === "range.sort"));
});

test("workbook.help falls back to intent-based formula search", () => {
  const workbook = Workbook.create();
  const help = workbook.help("cash flow return rate", {
    search: "IRR|XIRR|NPV|XNPV",
    include: "index,examples,notes",
  });
  const entries = help.ndjson.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.ok(entries.length > 0);
  assert.ok(entries.every((entry) => entry.id.startsWith("fx.")));
});
