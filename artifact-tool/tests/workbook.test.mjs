import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook exposes Codex-shaped worksheet and range operations", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-sdk-"));
  const output = join(directory, "report.xlsx");
  const workbook = Workbook.create();
  assert.equal(workbook instanceof Promise, false);
  assert.equal(typeof workbook.load, "undefined");
  assert.equal(typeof workbook.exportXlsx, "undefined");
  const sheet = workbook.worksheets.add("Summary");
  const range = sheet.getRange("A1:B2");

  range.values = [
    ["Name", "Count"],
    ["Ada", 3],
  ];

  assert.deepEqual(range.values, [
    ["Name", "Count"],
    ["Ada", 3],
  ]);
  workbook.recalculate();
  const workbookFile = SpreadsheetFile.exportXlsx(workbook);
  await workbookFile.save(output);
  assert.equal((await readFile(output)).subarray(0, 2).toString(), "PK");

  const loaded = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.deepEqual(loaded.worksheets.getItem("Summary").getRange("A1:B2").values, [
    ["Name", "Count"],
    ["Ada", 3],
  ]);
});

test("SUBTOTAL excludes AutoFilter rows and honors manual row hiding modes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Subtotal");
  sheet.getRange("A1:B5").values = [
    ["Region", "Sales"],
    ["East", 100],
    ["West", 200],
    ["East", 300],
    ["North", 400],
  ];
  sheet.autoFilter.apply("A1:B5", [
    { column: 0, values: ["East", "West"] },
    { column: 1, operator: "greaterThan", value: 200, operator2: "lessThan", value2: 150, logic: "or" },
  ]);
  sheet.getRange("B4").rowHidden = true;
  sheet.getRange("D1:D3").formulas = [
    ["=SUBTOTAL(9,B2:B5)"],
    ["=SUBTOTAL(109,B2:B5)"],
    ["=SUBTOTAL(3,B2:B5)"],
  ];

  workbook.recalculate();

  assert.deepEqual(sheet.getRange("D1:D3").values, [[400], [100], [2]]);
});

test("SUBTOTAL ignores nested SUBTOTAL formulas when aggregating a referenced range", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("NestedSubtotal");
  sheet.getRange("A2:A5").values = [[10], [20], [null], [40]];
  sheet.getRange("A4").formulas = [["=SUBTOTAL(9,A2:A3)"]];
  sheet.getRange("B1").formulas = [["=SUBTOTAL(9,A2:A5)"]];

  workbook.recalculate();

  assert.equal(sheet.getRange("B1").values[0][0], 70);
});

test("SUBTOTAL implements its eleven supported aggregate function numbers", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("SubtotalFunctions");
  sheet.getRange("A1:A2").values = [[2], [4]];
  sheet.getRange("B1:B11").formulas = Array.from({ length: 11 }, (_value, index) => [
    `=SUBTOTAL(${index + 1},A1:A2)`,
  ]);

  workbook.recalculate();

  const actual = sheet.getRange("B1:B11").values.flat();
  assert.equal(actual[0], 3);
  assert.equal(actual[1], 2);
  assert.equal(actual[2], 2);
  assert.equal(actual[3], 4);
  assert.equal(actual[4], 2);
  assert.equal(actual[5], 8);
  assert.equal(actual[6], Math.SQRT2);
  assert.equal(actual[7], 1);
  assert.equal(actual[8], 6);
  assert.equal(actual[9], 2);
  assert.equal(actual[10], 1);
});

test("SUBTOTAL recalculates when AutoFilter criteria or row visibility changes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("SubtotalRecalculation");
  sheet.getRange("A1:B4").values = [
    ["Region", "Sales"],
    ["East", 100],
    ["West", 200],
    ["East", 300],
  ];
  sheet.getRange("D1:D2").formulas = [["=SUBTOTAL(9,B2:B4)"], ["=SUBTOTAL(109,B2:B4)"]];
  assert.deepEqual(sheet.getRange("D1:D2").values, [[600], [600]]);

  sheet.autoFilter.apply("A1:B4", [{ column: 0, values: ["East"] }]);
  assert.deepEqual(sheet.getRange("D1:D2").values, [[400], [400]]);
  sheet.getRange("B4").rowHidden = true;
  assert.deepEqual(sheet.getRange("D1:D2").values, [[400], [100]]);
  sheet.getRange("B4").rowHidden = false;
  assert.deepEqual(sheet.getRange("D1:D2").values, [[400], [400]]);
  sheet.autoFilter.clear();
  assert.deepEqual(sheet.getRange("D1:D2").values, [[600], [600]]);
});

test("SUBTOTAL preserves filtered and manually hidden row behavior through XLSX reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-subtotal-roundtrip-"));
  const output = join(directory, "subtotal.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B4").values = [
    ["Region", "Sales"],
    ["East", 100],
    ["West", 200],
    ["East", 300],
  ];
  sheet.autoFilter.apply("A1:B4", [{ column: 0, values: ["East"] }]);
  sheet.getRange("B2").rowHidden = true;
  sheet.getRange("D1:D2").formulas = [["=SUBTOTAL(9,B2:B4)"], ["=SUBTOTAL(109,B2:B4)"]];
  await SpreadsheetFile.exportXlsx(workbook).save(output);

  const reopened = await SpreadsheetFile.importXlsx(output);
  const reopenedSheet = reopened.worksheets.getItem("Summary");
  reopened.recalculate();

  assert.deepEqual(reopenedSheet.getRange("D1:D2").values, [[400], [300]]);
});

test("database formulas aggregate records selected by AND and OR criteria rows", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("DatabaseFormulas");
  sheet.getRange("A1:C5").values = [
    ["Name", "Region", "Sales"],
    ["Alpha", "East", 100],
    ["Beta", "East", 200],
    ["Gamma", "West", 300],
    ["Delta", "South", 400],
  ];
  sheet.getRange("E1:F3").values = [
    ["Region", "Sales"],
    ["East", ">150"],
    ["West", null],
  ];
  sheet.getRange("E5:F6").values = [["Region", "Sales"], ["East", ">150"]];
  sheet.getRange("H1:H12").formulas = [
    ['=DAVERAGE(A1:C5,"Sales",E1:F3)'],
    ["=DCOUNT(A1:C5,3,E1:F3)"],
    ['=DCOUNTA(A1:C5,"Region",E1:F3)'],
    ['=DMAX(A1:C5,"Sales",E1:F3)'],
    ['=DMIN(A1:C5,"Sales",E1:F3)'],
    ['=DPRODUCT(A1:C5,"Sales",E1:F3)'],
    ['=DSUM(A1:C5,"Sales",E1:F3)'],
    ['=DSTDEV(A1:C5,"Sales",E1:F3)'],
    ['=DSTDEVP(A1:C5,"Sales",E1:F3)'],
    ['=DVAR(A1:C5,"Sales",E1:F3)'],
    ['=DVARP(A1:C5,"Sales",E1:F3)'],
    ['=DGET(A1:C5,"Sales",E5:F6)'],
  ];

  workbook.recalculate();

  const results = sheet.getRange("H1:H12").values.flat();
  assert.equal(results[0], 250);
  assert.equal(results[1], 2);
  assert.equal(results[2], 2);
  assert.equal(results[3], 300);
  assert.equal(results[4], 200);
  assert.equal(results[5], 60_000);
  assert.equal(results[6], 500);
  assert.equal(results[7], Math.sqrt(5_000));
  assert.equal(results[8], 50);
  assert.equal(results[9], 5_000);
  assert.equal(results[10], 2_500);
  assert.equal(results[11], 200);
});

test("database text criteria match prefixes while equals criteria match whole text", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("DatabaseCriteria");
  sheet.getRange("A1:B4").values = [
    ["Salesperson", "Sales"],
    ["Davolio", 10],
    ["David", 20],
    ["Smith", 30],
  ];
  sheet.getRange("D1:D2").values = [["Salesperson"], ["Dav"]];
  sheet.getRange("E1:E2").values = [["Salesperson"], ["=Davolio"]];
  sheet.getRange("G1:G2").formulas = [
    ['=DSUM(A1:B4,"Sales",D1:D2)'],
    ['=DSUM(A1:B4,"Sales",E1:E2)'],
  ];

  workbook.recalculate();

  assert.deepEqual(sheet.getRange("G1:G2").values, [[30], [10]]);
});

test("DGET requires exactly one matching record and database functions appear in formula help", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("DatabaseHelp");
  sheet.getRange("A1:B3").values = [["Region", "Sales"], ["East", 10], ["East", 20]];
  sheet.getRange("D1:D2").values = [["Region"], ["East"]];
  sheet.getRange("F1").formulas = [['=DGET(A1:B3,"Sales",D1:D2)']];

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 1);
  assert.equal(workbook.help("fx.DSUM").results[0]?.category, "database");
  assert.match(workbook.help("fx.DSUM", { include: "index,examples,notes" }).results[0]?.signature ?? "", /DSUM\(database, field, criteria\)/);
});

test("SpreadsheetFile.importXlsx accepts ArrayBuffer and preserves imported drawings through export", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-xlsx-arraybuffer-"));
  const source = join(directory, "source.xlsx");
  const output = join(directory, "edited.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["before"]];
  sheet.images.add({
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nZsAAAAASUVORK5CYII=",
    anchor: { from: { row: 1, col: 1 }, extent: { widthPx: 32, heightPx: 24 } },
  });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const fileBytes = await readFile(source);
  const arrayBuffer = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength);
  const paddedBytes = new Uint8Array(fileBytes.byteLength + 2);
  paddedBytes.set(fileBytes, 1);
  const importedView = await SpreadsheetFile.importXlsx(paddedBytes.subarray(1, -1));
  assert.equal(importedView.worksheets.getItem("Summary").getRange("A1").values[0][0], "before");

  const imported = await SpreadsheetFile.importXlsx(arrayBuffer);
  imported.worksheets.getItem("Summary").getRange("A1").values = [["after"]];
  await SpreadsheetFile.exportXlsx(imported).save(output);

  const reopened = await SpreadsheetFile.importXlsx(output);
  assert.equal(reopened.worksheets.getItem("Summary").getRange("A1").values[0][0], "after");
  assert.equal(reopened.worksheets.getItem("Summary").images.items.length, 1);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "images"), false);
});

test("SpreadsheetFile preserves the 1904 date system through XLSX export", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-1904-date-system-"));
  const sourcePath = join(directory, "source.xlsx");
  const outputPath = join(directory, "roundtrip.xlsx");
  const sourceWorkbook = Workbook.create();
  sourceWorkbook.worksheets.add("Dates").getRange("A1").values = [["date-placeholder"]];
  await SpreadsheetFile.exportXlsx(sourceWorkbook).save(sourcePath);

  const sourceZip = await JSZip.loadAsync(await readFile(sourcePath));
  const sheetXml = await sourceZip.file("xl/worksheets/sheet1.xml").async("string");
  const dateCellXml = sheetXml.replace(
    '<c r="A1" t="s"><v>0</v></c>',
    '<c r="A1" t="d"><v>2026-01-01</v></c>',
  );
  assert.notEqual(dateCellXml, sheetXml);
  sourceZip.file("xl/worksheets/sheet1.xml", dateCellXml);
  const workbookXml = await sourceZip.file("xl/workbook.xml").async("string");
  const workbookXml1904 = workbookXml.replace(
    /<workbookPr([^>]*)\/>/,
    '<workbookPr$1 date1904="1"/>',
  );
  assert.notEqual(workbookXml1904, workbookXml);
  sourceZip.file("xl/workbook.xml", workbookXml1904);
  await writeFile(sourcePath, await sourceZip.generateAsync({ type: "nodebuffer" }));

  const imported = await SpreadsheetFile.importXlsx(sourcePath);
  assert.equal(imported.worksheets.getItem("Dates").getRange("A1").values[0][0], 44_561);
  assert.equal(imported.lossyFeatures.some(({ id }) => id === "iso-date-cells"), false);
  imported.worksheets.getItem("Dates").getRange("B1").values = [[new Date("2026-01-01T00:00:00.000Z")]];
  assert.equal(imported.worksheets.getItem("Dates").getRange("B1").values[0][0], 44_561);
  imported.worksheets.getItem("Dates").getRange("C1").formulas = [["=DATE(2026,1,1)"]];
  assert.equal(imported.worksheets.getItem("Dates").getRange("C1").values[0][0], 44_561);
  await SpreadsheetFile.exportXlsx(imported).save(outputPath);

  const outputZip = await JSZip.loadAsync(await readFile(outputPath));
  const outputWorkbookXml = await outputZip.file("xl/workbook.xml").async("string");
  assert.match(outputWorkbookXml, /<workbookPr[^>]*date1904="(?:1|true)"/);
  const reopened = await SpreadsheetFile.importXlsx(outputPath);
  assert.equal(reopened.worksheets.getItem("Dates").getRange("A1").values[0][0], 44_561);
  assert.equal(reopened.worksheets.getItem("Dates").getRange("B1").values[0][0], 44_561);
  assert.equal(reopened.worksheets.getItem("Dates").getRange("C1").values[0][0], 44_561);
});

test("SpreadsheetFile preserves standard external hyperlinks through unrelated cell edits", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-hyperlink-preservation-"));
  const sourcePath = join(directory, "source.xlsx");
  const outputPath = join(directory, "output.xlsx");
  const sourceWorkbook = Workbook.create();
  sourceWorkbook.worksheets.add("Links").getRange("A1:A2").values = [["Open link"], ["Alpha"]];
  await SpreadsheetFile.exportXlsx(sourceWorkbook).save(sourcePath);

  const sourceZip = await JSZip.loadAsync(await readFile(sourcePath));
  let sheetXml = await sourceZip.file("xl/worksheets/sheet1.xml").async("string");
  sheetXml = sheetXml.replace(
    "</worksheet>",
    '<hyperlinks><hyperlink ref="A1" r:id="rId77"/><hyperlink ref="B1" location="\'Links\'!A1"/></hyperlinks></worksheet>',
  );
  sourceZip.file("xl/worksheets/sheet1.xml", sheetXml);
  sourceZip.file(
    "xl/worksheets/_rels/sheet1.xml.rels",
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId77" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/report" TargetMode="External"/></Relationships>',
  );
  await writeFile(sourcePath, await sourceZip.generateAsync({ type: "nodebuffer" }));

  const imported = await SpreadsheetFile.importXlsx(sourcePath);
  assert.equal(imported.lossyFeatures.some(({ id }) => id === "hyperlinks"), false);
  imported.worksheets.getItem("Links").getRange("B1").values = [["unrelated edit"]];
  await SpreadsheetFile.exportXlsx(imported).save(outputPath);

  const outputZip = await JSZip.loadAsync(await readFile(outputPath));
  const outputSheetXml = await outputZip.file("xl/worksheets/sheet1.xml").async("string");
  const outputRelationships = await outputZip.file("xl/worksheets/_rels/sheet1.xml.rels").async("string");
  assert.match(outputSheetXml, /<hyperlinks><hyperlink ref="A1" r:id="rIdRuxexHyperlink\d+"\/><hyperlink ref="B1" location="'Links'!A1"\/><\/hyperlinks>/);
  assert.match(outputRelationships, /Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/hyperlink" Target="https:\/\/example\.com\/report" TargetMode="External"/);
  const reopened = await SpreadsheetFile.importXlsx(outputPath);
  assert.equal(reopened.worksheets.getItem("Links").getRange("B1").values[0][0], "unrelated edit");
  assert.equal(reopened.lossyFeatures.some(({ id }) => id === "hyperlinks"), false);

  const shifted = await SpreadsheetFile.importXlsx(sourcePath);
  shifted.worksheets.getItem("Links").insertRows(0);
  assert.ok(shifted.lossyFeatures.some(({ id }) => id === "hyperlinks"));
  assert.throws(() => SpreadsheetFile.exportXlsx(shifted), (error) => error.code === "lossy_export_refused");

  const sorted = await SpreadsheetFile.importXlsx(sourcePath);
  sorted.worksheets.getItem("Links").getRange("A1:A2").sort();
  assert.ok(sorted.lossyFeatures.some(({ id }) => id === "hyperlinks"));
  assert.throws(() => SpreadsheetFile.exportXlsx(sorted), (error) => error.code === "lossy_export_refused");
});

test("imported array formulas survive unrelated edits and reject edits within the array range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-array-formula-roundtrip-"));
  const seedPath = join(directory, "seed.xlsx");
  const outputPath = join(directory, "array-formula.xlsx");
  const seed = Workbook.create();
  const seedSheet = seed.worksheets.add("ArrayFormula");
  seedSheet.getRange("A1:A3").values = [[1], [2], [3]];
  seedSheet.getRange("B1:B3").values = [[2], [4], [6]];
  seedSheet.getRange("B1").formulas = [["=A1*2"]];
  seed.recalculate();
  await SpreadsheetFile.exportXlsx(seed).save(seedPath);

  const sourceZip = await JSZip.loadAsync(await readFile(seedPath));
  const worksheet = await sourceZip.file("xl/worksheets/sheet1.xml").async("string");
  const arrayWorksheet = worksheet.replace("<f>A1*2</f>", '<f t="array" ref="B1:B3">A1*2</f>');
  assert.notEqual(arrayWorksheet, worksheet);
  sourceZip.file("xl/worksheets/sheet1.xml", arrayWorksheet);
  const fixtureBytes = await sourceZip.generateAsync({ type: "nodebuffer" });
  const imported = await SpreadsheetFile.importXlsx(fixtureBytes);
  const sheet = imported.worksheets.getItem("ArrayFormula");

  assert.equal(imported.lossyFeatures.some(({ id }) => id === "array-formulas"), false);
  assert.deepEqual(sheet.getRange("B1:B3").values, [[2], [4], [6]]);
  assert.deepEqual(sheet.getRange("B1").formulas, [["=A1*2"]]);
  assert.deepEqual(sheet.getRange("B1:B3").formulaInfos, [
    [{ type: "arrayFormula", formula: "=A1*2", anchor: "B1", range: "B1:B3" }],
    [{ type: "arrayFormulaResult", formula: "=A1*2", anchor: "B1", range: "B1:B3" }],
    [{ type: "arrayFormulaResult", formula: "=A1*2", anchor: "B1", range: "B1:B3" }],
  ]);
  sheet.getRange("C1").values = [["unrelated edit"]];
  const recalculation = imported.recalculate();
  assert.equal(recalculation.unsupported, 1);
  assert.deepEqual(sheet.getRange("B1:B3").values, [[2], [4], [6]]);
  await SpreadsheetFile.exportXlsx(imported).save(outputPath);
  const outputZip = await JSZip.loadAsync(await readFile(outputPath));
  const exportedWorksheet = await outputZip.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(exportedWorksheet, /<f t="array" ref="B1:B3">A1\*2<\/f>/);
  const reopened = await SpreadsheetFile.importXlsx(outputPath);
  assert.equal(reopened.lossyFeatures.some(({ id }) => id === "array-formulas"), false);
  assert.deepEqual(reopened.worksheets.getItem("ArrayFormula").getRange("B1:B3").values, [[2], [4], [6]]);

  sheet.getRange("B2").values = [[99]];
  assert.throws(() => SpreadsheetFile.exportXlsx(imported), (error) =>
    error.code === "lossy_export_refused" && error.details.features.some(({ id }) => id === "array-formulas"));

  const structurallyEdited = await SpreadsheetFile.importXlsx(fixtureBytes);
  structurallyEdited.worksheets.getItem("ArrayFormula").insertRows(0);
  assert.throws(() => SpreadsheetFile.exportXlsx(structurallyEdited), (error) =>
    error.code === "lossy_export_refused" && error.details.features.some(({ id }) => id === "array-formulas"));
});

test("JavaScript Date inputs use the workbook date system", () => {
  const date = new Date("2026-01-01T00:00:00.000Z");
  const workbook = new Workbook([{ name: "Dates", rows: [[date]] }], { uses1904DateSystem: true });
  const sheet = workbook.worksheets.getItem("Dates");

  assert.equal(sheet.getRange("A1").values[0][0], 44_561);
  sheet.getRange("B1").values = [[date]];
  assert.equal(sheet.getRange("B1").values[0][0], 44_561);
});

test("range formulasR1C1 reads and writes relative and absolute references", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Model");
  const range = sheet.getRange("D4:E4");

  range.formulasR1C1 = [["=RC[-1]*R2C3+$B3+C$3", "='Other Sheet'!R[1]C1+\"R[-1]C[-1]\""]];

  assert.deepEqual(range.formulas, [["=C4*$C$2+$B3+C$3", "='Other Sheet'!$A5+\"R[-1]C[-1]\""]]);
  assert.deepEqual(range.formulasR1C1, [["=RC[-1]*R2C3+R[-1]C2+R3C[-1]", "='Other Sheet'!R[1]C1+\"R[-1]C[-1]\""]]);
});

test("range.write and writeValues expand from the anchor cell", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");

  sheet.getRange("B2").writeValues([["Name", "Count"], ["Ada", 3]]);
  sheet.getRange("E2").write({ formulas: [["=C3+1"]] });
  sheet.getRange("F2").write([["note", true]]);

  assert.deepEqual(sheet.getRange("B2:C3").values, [["Name", "Count"], ["Ada", 3]]);
  assert.deepEqual(sheet.getRange("E2").formulas, [["=C3+1"]]);
  assert.deepEqual(sheet.getRange("F2:G2").values, [["note", true]]);
  assert.throws(() => sheet.getRange("A1").writeValues([[1], [2, 3]]), (error) => error.code === "invalid_values");
  assert.throws(() => sheet.getRange("A1").write({ values: [[1]], formulas: [["=1"]] }), (error) => error.code === "invalid_write_payload");
});

test("Workbook creates threaded comments with replies and resolution state", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const authorId = workbook.comments.setSelf({ displayName: "Ada" });
  const thread = workbook.comments.addThread({ cell: sheet.getRange("B2") }, "Review this value");

  assert.equal(thread.cell.address, "B2");
  assert.equal(thread.authorId, authorId);
  assert.equal(thread.replies.length, 0);
  const reply = thread.addReply("Updated");
  assert.equal(reply.text, "Updated");
  thread.resolve();
  assert.equal(thread.resolved, true);
  thread.reopen();
  assert.equal(thread.resolved, false);
  assert.equal(workbook.comments.items.length, 1);
  const threads = await workbook.inspect({ kind: "thread", sheetId: "Summary" });
  assert.equal(threads.results[0].id, `th/${thread.id}`);
  assert.equal(threads.results[0].text, "Review this value");
  assert.equal(workbook.resolve(threads.results[0].id).text, "Review this value");
  assert.equal(workbook.resolve("ws/Summary").name, "Summary");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-comments-"));
  const output = join(directory, "comments.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.equal((await readFile(output)).subarray(0, 2).toString(), "PK");
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "threaded-comments"), false);
  assert.equal(imported.comments.items.length, 1);
  assert.equal(imported.comments.items[0].id, thread.id);
  assert.equal(imported.comments.items[0].text, "Review this value");
  assert.deepEqual(imported.comments.items[0].replies.map((item) => item.text), ["Updated"]);
  assert.equal(imported.comments.items[0].resolved, false);
  assert.equal(imported.comments.items[0].sheetName, "Summary");

  const importedThread = imported.comments.getThread(thread.id);
  assert.equal(imported.comments.setSelf({ displayName: "Ada" }), authorId);
  const reviewerId = imported.comments.setSelf({ displayName: "Grace" });
  importedThread.addReply("Verified after import");
  importedThread.resolve();
  const roundTrip = join(directory, "comments-roundtrip.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);
  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "threaded-comments"), false);
  assert.equal(reopened.comments.items[0].resolved, true);
  assert.deepEqual(reopened.comments.items[0].replies.map((item) => item.text), ["Updated", "Verified after import"]);
  assert.equal(reopened.comments.items[0].replies[1].personId, reviewerId);

  const unsupportedPath = join(directory, "unsupported-thread.xlsx");
  const unsupportedZip = await JSZip.loadAsync(await readFile(output));
  const threadXml = await unsupportedZip.file("xl/threadedComments/threadedComment1.xml").async("string");
  unsupportedZip.file("xl/threadedComments/threadedComment1.xml", threadXml.replace("</threadedComment>", "<mention personId=\"unknown\"/> </threadedComment>"));
  await writeFile(unsupportedPath, await unsupportedZip.generateAsync({ type: "nodebuffer" }));
  const unsupported = await SpreadsheetFile.importXlsx(unsupportedPath);
  assert.ok(unsupported.lossyFeatures.some((feature) => feature.id === "threaded-comments"));
  assert.throws(() => SpreadsheetFile.exportXlsx(unsupported), (error) => error.code === "lossy_export_refused");
});

test("Workbook inspection reports sheet dimensions", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:C2").values = [[1, 2, 3], [4, 5, 6]];

  const inspection = await workbook.inspect({ kind: "sheet", sheetName: "Summary" });

  assert.equal(inspection.sheets[0].name, "Summary");
  assert.equal(inspection.sheets[0].rows, 2);
  assert.equal(inspection.sheets[0].columns, 3);
});

test("Workbook inspection projects requested fields with include", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Item", "Value"], ["Total", 5]];

  const inspection = await workbook.inspect({ kind: "sheet", include: "id,name" });

  assert.deepEqual(Object.keys(inspection.sheets[0]).sort(), ["id", "name"]);
  assert.equal(inspection.sheets[0].name, "Summary");
  assert.equal(inspection.sheets[0].id, "ws/Summary");
  assert.equal(inspection.ok, true);
});

test("Workbook inspection bounds serialized output by maxChars", async () => {
  const workbook = Workbook.create();
  for (let index = 0; index < 20; index += 1) workbook.worksheets.add(`A long worksheet name ${index}`);

  const inspection = await workbook.inspect({ kind: "sheet", maxChars: 256 });

  assert.equal(inspection.truncated, true);
  assert.ok(JSON.stringify(inspection).length <= 256);
  await assert.rejects(workbook.inspect({ kind: "sheet", maxChars: 127 }), /maxChars must be an integer from 128 through 100000/);
});

test("Workbook inspection returns a bounded workbook, sheet, and table summary", async () => {
  const workbook = Workbook.create();
  const sales = workbook.worksheets.add("Sales");
  workbook.worksheets.add("Notes");
  sales.getRange("A1:C5").values = [
    ["Region", "Item", "Revenue"],
    ["Northwind", "A", 10],
    ["South", "B", 20],
    ["East", "C", 30],
    ["West", "D", 40],
  ];
  sales.tables.add("A1:C5", true, "SalesTable");

  const inspection = await workbook.inspect({
    kind: "workbook,sheet,table",
    sheetId: "Sales",
    tableMaxRows: 3,
    tableMaxCols: 2,
    tableMaxCellChars: 4,
  });
  assert.equal(inspection.workbook.sheetCount, 2);
  assert.deepEqual(inspection.sheets.map((sheet) => sheet.name), ["Sales"]);
  assert.equal(inspection.tables.length, 1);
  assert.equal(inspection.tables[0].name, "SalesTable");
  assert.equal(inspection.tables[0].rowCount, 5);
  assert.equal(inspection.tables[0].columnCount, 3);
  assert.deepEqual(inspection.tables[0].values, [["Reg…", "Item"], ["Nor…", "A"], ["Sou…", "B"]]);
});

test("Workbook region inspection finds data blocks separated by blank rows and columns", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Data");
  sheet.getRange("A1:B2").values = [["Region", "Sales"], ["North", 10]];
  sheet.getRange("D1:E2").values = [["Region", "Cost"], ["North", 4]];
  sheet.getRange("A4").values = [["Total"]];
  sheet.getRange("B4").formulas = [["=SUM(B2,E2)"]];

  const inspection = await workbook.inspect({ kind: "region", sheetId: "Data", range: "A1:E5" });
  assert.deepEqual(inspection.results.map((region) => region.range), ["A1:B2", "D1:E2", "A4:B4"]);
  assert.deepEqual(inspection.results[0].values, [["Region", "Sales"], ["North", 10]]);
  assert.equal(inspection.results[2].formulas[0][1], "=SUM(B2,E2)");
  assert.equal(inspection.results[2].rowCount, 1);
  assert.equal(inspection.results[2].columnCount, 2);
});

test("Workbook inspection reports imported PivotTable layout metadata", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet._pivotTableData.push({
    name: "SalesByRegion",
    range: "A1:B3",
    source: { sheet: "Sales", range: "A1:D25", table: "" },
    fields: {
      rows: [{ index: 0, name: "Region" }],
      columns: [{ index: 1, name: "Quarter" }],
      filters: [],
      values: [{ index: 3, name: "Revenue", aggregation: "sum" }],
    },
    refreshOnLoad: true,
  });

  assert.deepEqual(await workbook.inspect({ kind: "pivotTable" }), {
    ok: true,
    kind: "pivotTable",
    results: [{ sheetName: "Summary", ...sheet._pivotTableData[0] }],
  });
  assert.equal((await workbook.inspect({ kind: "sheet" })).sheets[0].pivotTables, 1);
});

test("Worksheet creates a native PivotTable from a source range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-pivot-create-"));
  const output = join(directory, "pivot.xlsx");
  const workbook = Workbook.create();
  const source = workbook.worksheets.add("Sales");
  source.getRange("A1:C4").values = [
    ["Region", "Quarter", "Revenue"],
    ["West", "Q1", 100],
    ["East", "Q1", 200],
    ["West", "Q2", 150],
  ];
  const summary = workbook.worksheets.add("Summary");
  summary.pivotTables.add({
    sourceRange: "Sales!A1:C4",
    destination: "A1",
    rowFields: ["Region"],
    columnFields: ["Quarter"],
    valueFields: [{ field: "Revenue", function: "sum", name: "Total Revenue" }],
  });

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const originalZip = await JSZip.loadAsync(await readFile(output));
  const originalCache = await originalZip.file("xl/pivotCache/pivotCacheDefinition1.xml").async("string");
  originalZip.file("xl/pivotCache/pivotCacheDefinition1.xml", originalCache.replace('refreshOnLoad="1"', 'refreshOnLoad="0"'));
  await writeFile(output, await originalZip.generateAsync({ type: "nodebuffer" }));
  const imported = await SpreadsheetFile.importXlsx(output);
  const inspection = await imported.inspect({ kind: "pivotTable", sheetName: "Summary" });

  assert.equal(inspection.results.length, 1);
  assert.equal(inspection.results[0].range, "A1");
  assert.deepEqual(inspection.results[0].fields.rows, [{ index: 0, name: "Region" }]);
  assert.deepEqual(inspection.results[0].fields.columns, [{ index: 1, name: "Quarter" }]);
  assert.deepEqual(inspection.results[0].fields.values, [{ index: 2, name: "Total Revenue", aggregation: "sum" }]);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "pivot-tables"), false);
  const importedPivot = imported.worksheets.getItem("Summary").pivotTables.getItem(inspection.results[0].name);
  importedPivot.setFields({
    rowFields: ["Quarter"],
    columnFields: ["Region"],
    filterFields: [],
    valueFields: [{ field: "Revenue", function: "count", name: "Revenue Count" }],
  });
  assert.deepEqual(importedPivot.fields.rows, [{ index: 1, name: "Quarter" }]);
  assert.deepEqual(importedPivot.fields.columns, [{ index: 0, name: "Region" }]);
  assert.deepEqual(importedPivot.fields.values, [{ index: 2, name: "Revenue Count", aggregation: "count" }]);
  imported.worksheets.getItem("Sales").getRange("C2").values = [[120]];

  const roundTrip = join(directory, "pivot-roundtrip.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);
  const roundTripZip = await JSZip.loadAsync(await readFile(roundTrip));
  assert.ok(roundTripZip.file("xl/pivotTables/pivotTable1.xml"));
  assert.ok(roundTripZip.file("xl/pivotCache/pivotCacheDefinition1.xml"));
  const cacheDefinition = await roundTripZip.file("xl/pivotCache/pivotCacheDefinition1.xml").async("string");
  assert.match(cacheDefinition, /refreshOnLoad="1"/);
  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.equal(reopened.worksheets.getItem("Sales").getRange("C2").values[0][0], 120);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "pivot-tables"), false);
  const reopenedPivot = (await reopened.inspect({ kind: "pivotTable", sheetName: "Summary" })).results[0];
  assert.deepEqual(reopenedPivot.fields.rows, [{ index: 1, name: "Quarter" }]);
  assert.deepEqual(reopenedPivot.fields.columns, [{ index: 0, name: "Region" }]);
  assert.deepEqual(reopenedPivot.fields.values, [{ index: 2, name: "Revenue Count", aggregation: "count" }]);

  const changedStructure = await SpreadsheetFile.importXlsx(roundTrip);
  changedStructure.worksheets.add("Extra");
  assert.ok(changedStructure.lossyFeatures.some((feature) => feature.id === "pivot-tables"));
  assert.throws(() => SpreadsheetFile.exportXlsx(changedStructure), (error) => error.code === "lossy_export_refused");

  const inPlace = await SpreadsheetFile.importXlsx(output);
  inPlace.worksheets.getItem("Sales").getRange("C2").values = [[130]];
  await SpreadsheetFile.exportXlsx(inPlace).save(output);
  const inPlaceReopened = await SpreadsheetFile.importXlsx(output);
  assert.equal(inPlaceReopened.worksheets.getItem("Sales").getRange("C2").values[0][0], 130);
  assert.equal((await inPlaceReopened.inspect({ kind: "pivotTable", sheetName: "Summary" })).results.length, 1);
});

test("worksheet freeze panes and screen gridlines persist through XLSX export and import", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-sheet-view-"));
  const output = join(directory, "view.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Name", "Value"], ["Total", 10]];
  sheet.freezePanes.freezeRows(1);
  sheet.freezePanes.freezeColumns(1);
  sheet.showGridLines = false;

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  const result = reopened.worksheets.getItem("Summary");

  assert.deepEqual(result.freezePanes.position, { rows: 1, columns: 1 });
  assert.equal(result.showGridlines, false);
  assert.equal(result.showGridLines, false);
});

test("worksheet tab colors persist through XLSX export and import", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-worksheet-tab-color-"));
  const output = join(directory, "tabs.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["Summary"]];
  sheet.tabColor = "#1A2B3C";
  assert.equal(typeof sheet.tabColor, "object");
  assert.equal(sheet.tabColor.rgb, "#1A2B3C");

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  const importedSheet = imported.worksheets.getItem("Summary");
  assert.equal(importedSheet.tabColor.rgb, "#1A2B3C");
  assert.deepEqual(imported.lossyFeatures, []);
});

test("row heights and approximate autofit column widths persist through XLSX export and import", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-sheet-size-"));
  const output = join(directory, "size.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["A longer heading", "Value"], ["Row", 10]];
  sheet.getRange("A1:B1").format = { rowHeight: 30 };
  sheet.autofitColumns();

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  const result = reopened.worksheets.getItem("Summary");

  assert.equal(result.getRange("A1:B1").format.rowHeight, 30);
  assert.ok(result.columnWidths.get("A:A") > 15);
});

test("range format supports pixel dimensions and row autofit through XLSX round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-range-format-pixels-"));
  const output = join(directory, "format.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Layout");
  sheet.getRange("A1").format.columnWidthPx = 140;
  sheet.getRange("B1").format.rowHeightPx = 30;
  sheet.getRange("B2").values = [["First line\nSecond line"]];
  sheet.getRange("B2").format.wrapText = true;
  sheet.getRange("B2").format.autofitRows();

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  const result = reopened.worksheets.getItem("Layout");

  assert.ok(Math.abs(result.columnWidths.get("A:A") - (140 - 5) / 7) < 1);
  assert.ok(result.getRange("B2").format.rowHeightPx >= 30);
  assert.doesNotThrow(() => structuredClone(result.getRange("B2").format));
  assert.throws(() => { result.getRange("C1").format.columnWidthPx = 5; }, (error) => error.code === "invalid_format");
});

test("range column autofit only sizes columns covered by the selected range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-range-autofit-columns-"));
  const output = join(directory, "fit.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Layout");
  sheet.getRange("A1:A2").values = [["A very long value that should keep column A wide"], ["more text"]];
  sheet.getRange("B1:B2").values = [["A longer label should widen column B"], ["x"]];
  sheet.getRange("A1:A2").format.columnWidth = 12;
  sheet.getRange("B1:B2").format.autofitColumns();

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  const widths = reopened.worksheets.getItem("Layout").columnWidths;

  assert.ok(widths.get("A:A") <= 13);
  assert.ok(widths.get("B:B") > widths.get("A:A"));
});

test("Workbook inspection can return bounded range values and formulas", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Item", 2], ["Total", null]];
  sheet.getRange("B2").formulas = [["=B1*2"]];

  const inspection = await workbook.inspect({ kind: "range", sheetName: "Summary", range: "A1:B2" });
  assert.deepEqual(inspection.values, [["Item", 2], ["Total", 4]]);
  assert.deepEqual(inspection.formulas, [[null, null], [null, "=B1*2"]]);
});

test("Workbook computedStyle inspection merges overlapping cell formats within a bounded range", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").format = { font: { family: "Arial", bold: true }, horizontalAlignment: "center" };
  sheet.getRange("B2").format = { fill: "#F0F0F0", font: { italic: true } };
  sheet.getRange("A1:B1").format.rowHeight = 22;

  const inspection = await workbook.inspect({ kind: "computedStyle", sheetName: "Summary", range: "A1:B2" });
  const bottomRight = inspection.results.find((item) => item.cell === "B2");
  assert.deepEqual(bottomRight.style, {
    font: { family: "Arial", bold: true, italic: true },
    horizontalAlignment: "center",
    fill: "#F0F0F0",
  });
  assert.equal(inspection.results.find((item) => item.cell === "A1").style.rowHeight, 22);
  const bounded = await workbook.inspect({ kind: "computedStyle", sheetName: "Summary", range: "A1:B2", maxResults: 2 });
  assert.equal(bounded.results.length, 2);
  assert.equal(bounded.truncated, true);
});

test("Workbook inspection finds formulas and scans bounded cell content with regular expressions", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Review");
  sheet.getRange("A1:B2").values = [["Value", "#DIV/0!"], [3, null]];
  sheet.getRange("B2").formulas = [["=A2/0"]];

  const formulas = await workbook.inspect({ kind: "formula", sheetName: "Review", range: "A1:B2" });
  assert.equal(formulas.results.length, 1);
  assert.deepEqual(formulas.results[0], {
    sheetName: "Review",
    cell: "B2",
    formula: "=A2/0",
    value: null,
  });

  const errors = await workbook.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!",
    options: { useRegex: true },
  });
  assert.equal(errors.results.length, 1);
  assert.equal(errors.results[0].cell, "B1");
  assert.equal(errors.results[0].value, "#DIV/0!");
});

test("Workbook inspection lists chart, image, shape, and sparkline drawings without image payloads", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Month", "Revenue"], ["Jan", 10]];
  sheet.charts.add({ type: "column", position: "D1:H10", series: [{ categories: "A2:A2", values: "B2:B2" }] });
  sheet.images.add({ dataUrl: "data:image/png;base64,AAAA", anchor: { from: { row: 0, col: 8 }, extent: { widthPx: 40, heightPx: 30 } } });
  sheet.shapes.add({ cell: "J1", text: "Review", altText: "Review note" });
  sheet.sparklineGroups.add({ targetRange: "K1", sourceData: "B2:B2" });

  const inspection = await workbook.inspect({ kind: "drawing", sheetName: "Summary" });
  assert.deepEqual(inspection.results.map((item) => item.drawingType), ["chart", "image", "shape", "sparkline"]);
  assert.equal(inspection.results[0].chartType, "column");
  assert.equal(inspection.results[0].position, "D1:H10");
  assert.deepEqual(inspection.results[1].anchor.extent, { widthPx: 40, heightPx: 30 });
  assert.equal("dataUrl" in inspection.results[1], false);
  assert.equal(inspection.results[2].altText, "Review note");
  assert.equal(inspection.results[3].targetRange, "K1");
  const bounded = await workbook.inspect({ kind: "drawing", sheetName: "Summary", maxResults: 2 });
  assert.equal(bounded.results.length, 2);
  assert.equal(bounded.truncated, true);
});

test("Workbook.trace expands formula range precedents", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B1").values = [[2, 3]];
  sheet.getRange("C1").formulas = [["=SUM(A1:B1)*2"]];

  const trace = workbook.trace("Summary!C1");
  assert.equal(trace.cell, "Summary!C1");
  assert.deepEqual(trace.precedents.map((node) => node.cell), ["Summary!A1", "Summary!B1"]);
});

test("Range rejects unsupported A1 addresses explicitly", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  assert.throws(() => sheet.getRange("A0:B2"), (error) => error.code === "invalid_range");
  assert.throws(() => sheet.getRange("not-a-range"), (error) => error.code === "invalid_range");
});

test("render reports a structured unsupported-operation error when unavailable", async () => {
  const workbook = Workbook.create();

  await assert.rejects(
    workbook.render({ sheetName: "Summary" }),
    (error) => error.code === "missing_runtime_resource",
  );
});

test("Workbook supports formulas, formatting, merges, tables, and charts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-rich-workbook-sdk-"));
  const output = join(directory, "rich.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  sheet.getRange("A1:B3").values = [
    ["Name", "Count"],
    ["Ada", 3],
    ["Grace", 5],
  ];
  sheet.getRange("B4").formulas = [["=SUM(B2:B3)"]];

  assert.deepEqual(sheet.getRange("B4").formulas, [["=SUM(B2:B3)"]]);
  const recalculated = workbook.recalculate();
  assert.deepEqual(recalculated, { ok: true, formulas: 1, evaluated: 1, unsupported: 0 });
  assert.deepEqual(sheet.getRange("B4").values, [[8]]);

  sheet.getRange("A1:B1").format = {
    font: { bold: true, color: "#ffffff" },
    fill: "#1f4e78",
    horizontalAlignment: "center",
    wrapText: true,
    borders: { bottom: { style: "thin", color: "#123456" } },
  };
  sheet.getRange("A1:B1").merge();
  sheet.getRange("A1:A4").format = { columnWidth: 18 };
  sheet.tables.add({ name: "SummaryTable", range: "A1:B3", hasHeaders: true });
  sheet.charts.add({
    type: "column",
    position: "D2:J16",
    title: "Counts by person",
    xAxisTitle: "Person",
    yAxisTitle: "Count",
    legend: { visible: true, position: "bottom" },
    series: [{ name: "Count", categories: "A2:A3", values: "B2:B3" }],
  });

  assert.deepEqual(sheet.charts.items[0], {
    type: "column",
    position: "D2:J16",
    series: [{ name: "Count", categories: "A2:A3", values: "B2:B3" }],
    title: "Counts by person",
    xAxisTitle: "Person",
    yAxisTitle: "Count",
    legend: { visible: true, position: "bottom" },
  });
  assert.throws(() => sheet.charts.add({
    type: "column", position: "D18", title: "x".repeat(256),
    series: [{ categories: "A2:A3", values: "B2:B3" }],
  }), (error) => error.code === "invalid_chart");
  assert.throws(() => sheet.charts.add({
    type: "column", position: "D18", legend: { position: "center" },
    series: [{ categories: "A2:A3", values: "B2:B3" }],
  }), (error) => error.code === "invalid_chart");

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.equal((await readFile(output)).subarray(0, 2).toString(), "PK");
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const importedSheet = imported.worksheets.getItem("Summary");
  assert.equal(importedSheet.tables.items[0].name, "SummaryTable");
  assert.equal(importedSheet.charts.items[0].type, "column");
  assert.equal(importedSheet.charts.items[0].position, "D2:J16");
  assert.deepEqual(importedSheet.charts.items[0].series, [
    { name: "Count", categories: "A2:A3", values: "B2:B3" },
  ]);
  const importedDrawings = await imported.inspect({ kind: "drawing", sheetName: "Summary" });
  assert.deepEqual(importedDrawings.results[0].series, importedSheet.charts.items[0].series);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "charts"), false);
  assert.equal(importedSheet.merges[0].range, "A1:B1");
});

test("Workbook creates area, radar, and scatter chart variants supported by the local writer", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-chart-families-"));
  const output = join(directory, "families.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Charts");
  sheet.getRange("A1:B3").values = [[1, 10], [2, 20], [3, 15]];
  for (const [index, type] of ["area", "areaStacked", "radar", "radarWithMarkers", "scatter", "scatterSmoothWithMarkers"].entries()) {
    sheet.charts.add({
      type,
      position: `D${index * 10 + 1}`,
      series: [{ categories: "A1:A3", values: "B1:B3", name: type }],
    });
  }
  assert.equal(sheet.charts.items.length, 6);
  assert.throws(() => sheet.charts.add({ type: "stock", position: "D70", series: [{ categories: "A1:A3", values: "B1:B3" }] }), (error) => error.code === "invalid_chart");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "charts"), false);
});

test("editing cells outside imported chart data preserves the chart package", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-imported-chart-preservation-"));
  const source = join(directory, "source.xlsx");
  const output = join(directory, "edited.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B3").values = [["Month", "Revenue"], ["Jan", 10], ["Feb", 20]];
  sheet.charts.add({
    type: "column",
    position: "D2:J15",
    title: "Revenue trend",
    series: [{ name: "Revenue", categories: "A2:A3", values: "B2:B3" }],
  });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  assert.equal(imported.lossyFeatures.some((feature) => ["charts", "drawings"].includes(feature.id)), false);
  imported.worksheets.getItem("Summary").getRange("B5").values = [["Reviewed"]];
  await SpreadsheetFile.exportXlsx(imported).save(output);

  const reopened = await SpreadsheetFile.importXlsx(output);
  const chart = reopened.worksheets.getItem("Summary").charts.getItemOrNullObject("Chart 1");
  assert.equal(chart.isNullObject, false);
  assert.equal(chart.title.text, "Revenue trend");
  assert.deepEqual(chart.series.items.map((series) => ({ name: series.name, categories: series.categoryFormula, values: series.formula })), [
    { name: "Revenue", categories: "A2:A3", values: "B2:B3" },
  ]);
  assert.equal(reopened.worksheets.getItem("Summary").getRange("B5").values[0][0], "Reviewed");

  const inPlace = await SpreadsheetFile.importXlsx(source);
  inPlace.worksheets.getItem("Summary").getRange("B6").values = [["Saved in place"]];
  await SpreadsheetFile.exportXlsx(inPlace).save(source);
  const inPlaceReopened = await SpreadsheetFile.importXlsx(source);
  assert.equal(inPlaceReopened.worksheets.getItem("Summary").charts.items.length, 1);
  assert.equal(inPlaceReopened.worksheets.getItem("Summary").getRange("B6").values[0][0], "Saved in place");

  const editedChart = await SpreadsheetFile.importXlsx(source);
  const editableChart = editedChart.worksheets.getItem("Summary").charts.getItemOrNullObject("Chart 1");
  editableChart.title = "Changed title";
  editableChart.setPosition("E3", "K17");
  const editedChartOutput = join(directory, "edited-chart.xlsx");
  await SpreadsheetFile.exportXlsx(editedChart).save(editedChartOutput);
  const reopenedEditedChart = await SpreadsheetFile.importXlsx(editedChartOutput);
  const reopenedChart = reopenedEditedChart.worksheets.getItem("Summary").charts.getItemOrNullObject("Chart 1");
  assert.equal(reopenedChart.title.text, "Changed title");
  assert.equal(reopenedChart.position, "E3:K17");

  const editedSourceData = await SpreadsheetFile.importXlsx(source);
  editedSourceData.worksheets.getItem("Summary").getRange("B2").values = [[15]];
  const editedSourceOutput = join(directory, "edited-source.xlsx");
  await SpreadsheetFile.exportXlsx(editedSourceData).save(editedSourceOutput);
  const editedSourceZip = await JSZip.loadAsync(await readFile(editedSourceOutput));
  const editedSourceChartXml = await editedSourceZip.file("xl/charts/chart1.xml").async("string");
  const reopenedSourceData = await SpreadsheetFile.importXlsx(editedSourceOutput);
  assert.equal(reopenedSourceData.worksheets.getItem("Summary").charts.items.length, 1);
  assert.equal(reopenedSourceData.worksheets.getItem("Summary").getRange("B2").values[0][0], 15);
  assert.match(editedSourceChartXml, /<c:pt idx="0"><c:v>15<\/c:v><\/c:pt>/);
});

test("imported charts can rebind series and update their source values", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-imported-chart-data-"));
  const source = join(directory, "source.xlsx");
  const output = join(directory, "rebound.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:C3").values = [
    ["Month", "Revenue", "Profit"],
    ["Jan", 10, 6],
    ["Feb", 20, 12],
  ];
  sheet.charts.add({
    type: "column",
    position: "E2:K16",
    series: [{ name: "Revenue", categories: "A2:A3", values: "B2:B3" }],
  });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  const importedSheet = imported.worksheets.getItem("Summary");
  const chart = importedSheet.charts.getItemOrNullObject("Chart 1");
  chart.setData([
    importedSheet.getRange("A1:A3"),
    importedSheet.getRange("C1:C3"),
    importedSheet.getRange("B1:B3"),
  ]);
  importedSheet.getRange("C2:C3").values = [[8], [18]];
  await SpreadsheetFile.exportXlsx(imported).save(output);

  const reopened = await SpreadsheetFile.importXlsx(output);
  const exportedZip = await JSZip.loadAsync(await readFile(output));
  const exportedChartXml = await exportedZip.file("xl/charts/chart1.xml").async("string");
  const reopenedSheet = reopened.worksheets.getItem("Summary");
  const reopenedChart = reopenedSheet.charts.getItemOrNullObject("Chart 1");
  assert.deepEqual(reopenedChart.series.items.map((series) => ({ name: series.name, categories: series.categoryFormula, values: series.formula })), [
    { name: "Profit", categories: "A2:A3", values: "C2:C3" },
    { name: "Revenue", categories: "A2:A3", values: "B2:B3" },
  ]);
  assert.deepEqual(reopenedChart.categories, ["Jan", "Feb"]);
  assert.match(exportedChartXml, /<c:v>8<\/c:v><\/c:pt><c:pt idx="1"><c:v>18<\/c:v>/);
  assert.equal((exportedChartXml.match(/<c:ser>/g) ?? []).length, 2);
  assert.equal(reopened.lossyFeatures.some((feature) => ["charts", "drawings"].includes(feature.id)), false);

  const reduced = await SpreadsheetFile.importXlsx(output);
  const reducedSheet = reduced.worksheets.getItem("Summary");
  reducedSheet.charts.getItemOrNullObject("Chart 1").setData([
    reducedSheet.getRange("A1:A3"),
    reducedSheet.getRange("C1:C3"),
  ]);
  const reducedOutput = join(directory, "reduced.xlsx");
  await SpreadsheetFile.exportXlsx(reduced).save(reducedOutput);
  const reducedZip = await JSZip.loadAsync(await readFile(reducedOutput));
  const reducedChartXml = await reducedZip.file("xl/charts/chart1.xml").async("string");
  assert.equal((reducedChartXml.match(/<c:ser>/g) ?? []).length, 1);
  const reopenedReduced = await SpreadsheetFile.importXlsx(reducedOutput);
  assert.equal(reopenedReduced.worksheets.getItem("Summary").charts.getItemOrNullObject("Chart 1").series.items.length, 1);
});

test("chart data labels expose selected values, positions, and number formats", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-chart-labels-"));
  const output = join(directory, "labels.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Charts");
  sheet.getRange("A1:B3").values = [["Month", "Revenue"], ["Jan", 100], ["Feb", 120]];
  const chart = sheet.charts.add({
    type: "column",
    position: "D1",
    series: [{ name: "Revenue", categories: "A2:A3", values: "B2:B3" }],
    dataLabels: { showValue: true, showCategoryName: true, showSeriesName: true, position: "center", separator: ";", numberFormatCode: "$#,##0" },
  });

  assert.deepEqual(chart.dataLabels, { showValue: true, showCategoryName: true, showSeriesName: true, position: "center", separator: ";", numberFormatCode: "$#,##0" });
  assert.throws(() => {
    chart.dataLabels = { showPercentage: true };
  }, (error) => error.code === "invalid_chart");
  assert.throws(() => {
    chart.dataLabels = { showValue: true, separator: "|" };
  }, (error) => error.code === "invalid_chart");
  const pie = sheet.charts.add({
    type: "pie",
    position: "D18",
    series: [{ name: "Revenue", categories: "A2:A3", values: "B2:B3" }],
    dataLabels: { showPercentage: true },
  });
  assert.deepEqual(pie.dataLabels, { showPercentage: true });
  await SpreadsheetFile.exportXlsx(workbook).save(output);
});

test("chart collections create and rebind charts from contiguous and nonadjacent ranges", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Charts");
  sheet.getRange("A1:C3").values = [
    ["Month", "Revenue", "Costs"],
    ["Jan", 100, 60],
    ["Feb", 120, 70],
  ];
  const chart = sheet.charts.add("line", sheet.getRange("A1:C3"));

  assert.equal(chart.type, "line");
  assert.deepEqual(chart.categories, ["Jan", "Feb"]);
  assert.equal(chart.name, "Chart 1");
  assert.equal(sheet.charts.getItemOrNullObject("Chart 1").isNullObject, false);
  assert.equal(sheet.charts.getItemOrNullObject("Missing chart").isNullObject, true);
  assert.equal(chart.hasLegend, true);
  chart.hasLegend = false;
  assert.equal(chart.legend.visible, false);
  chart.hasLegend = true;
  assert.equal(chart.hasLegend, true);
  assert.deepEqual(chart.series.items.map((series) => ({ name: series.name, categories: series.categoryFormula, values: series.formula })), [
    { name: "Revenue", categories: "A2:A3", values: "B2:B3" },
    { name: "Costs", categories: "A2:A3", values: "C2:C3" },
  ]);
  chart.series.items[0].fill = "#F472B6";
  assert.equal(chart.series.items[0].fill, "#F472B6");
  chart.series.items[0].line = { color: "#123456", width: 2.5, dashType: "dashDot" };
  assert.deepEqual(chart.series.items[0].line, { color: "#123456", width: 2.5, dashType: "dashDot" });
  chart.series.items[1].line = { fill: "#123456", width: 2, style: "dashed" };
  assert.deepEqual(chart.series.items[1].line, { fill: "#123456", width: 2, style: "dashed" });
  assert.throws(() => {
    chart.series.items[0].line = { width: 0.3 };
  }, (error) => error.code === "invalid_chart");
  chart.title = "Revenue and costs";
  chart.legend = { position: "top" };
  chart.xAxis.title.text = "Month";
  chart.yAxis.title.text = "Dollars";
  chart.titleTextStyle.fontSize = 12;
  chart.titleTextStyle.typeface = "Arial";
  chart.legend = { position: "top", textStyle: { typeface: "Arial", fontSize: 10 } };
  chart.xAxis = { axisType: "textAxis", textStyle: { typeface: "Arial", fontSize: 10 } };
  chart.yAxis = { textStyle: { typeface: "Arial", fontSize: 10 } };
  chart.xAxis.numberFormatCode = "mmm yyyy";
  chart.xAxis.numberFormatSourceLinked = false;
  chart.xAxis.tickLabelInterval = 2;
  chart.yAxis.numberFormatCode = "$#,##0";
  chart.yAxis.numberFormatSourceLinked = false;
  chart.yAxis = { minimumScale: 0, maximumScale: 150, majorUnit: 25 };
  assert.equal(chart.title.text, "Revenue and costs");
  assert.equal(chart.titleTextStyle.fontSize, 12);
  assert.equal(chart.titleTextStyle.typeface, "Arial");
  assert.deepEqual(chart.legend, { visible: true, position: "top", textStyle: { typeface: "Arial", fontSize: 10 } });
  assert.equal(chart.xAxis.title.text, "Month");
  assert.equal(chart.yAxis.title.text, "Dollars");
  assert.deepEqual(chart.xAxis.textStyle, { typeface: "Arial", fontSize: 10 });
  assert.deepEqual(chart.yAxis.textStyle, { typeface: "Arial", fontSize: 10 });
  assert.equal(chart.xAxis.numberFormatCode, "mmm yyyy");
  assert.equal(chart.xAxis.tickLabelInterval, 2);
  assert.equal(chart.yAxis.numberFormatCode, "$#,##0");
  assert.equal(chart.yAxis.numberFormatSourceLinked, false);
  assert.equal(chart.yAxis.minimumScale, 0);
  assert.equal(chart.yAxis.maximumScale, 150);
  assert.equal(chart.yAxis.majorUnit, 25);
  assert.throws(() => {
    chart.yAxis = { minimumScale: 150, maximumScale: 0 };
  }, (error) => error.code === "invalid_chart");
  assert.throws(() => {
    chart.xAxis = { minimumScale: 0 };
  }, (error) => error.code === "unsupported_chart_option");
  chart.setPosition("E1", "L16");
  chart.setData([sheet.getRange("A1:A3"), sheet.getRange("C1:C3")]);
  chart.series.items[0].fill = "#F472B6";
  assert.equal(chart.title.text, "Revenue and costs");
  assert.equal(chart.position, "E1:L16");
  assert.equal(chart.series.items[0].fill, "#F472B6");
  assert.deepEqual(chart.series.items.map((series) => ({ name: series.name, categories: series.categoryFormula, values: series.formula })), [
    { name: "Costs", categories: "A2:A3", values: "C2:C3" },
  ]);
  const directory = await mkdtemp(join(tmpdir(), "ruxex-chart-range-api-"));
  const output = join(directory, "chart.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const savedChart = reopened.worksheets.getItem("Charts").charts.items[0];
  assert.equal(savedChart.type, "line");
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "charts"), false);
  sheet.charts.deleteAll();
  assert.deepEqual(sheet.charts.items, []);
  assert.deepEqual(sheet.getRange("A1:C3").values, [["Month", "Revenue", "Costs"], ["Jan", 100, 60], ["Feb", 120, 70]]);
  assert.throws(() => sheet.charts.add("line", sheet.getRange("A1:A1")), (error) => error.code === "invalid_chart");
});

test("stock charts accept three or four data series and reject incomplete inputs", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Stock");
  sheet.getRange("A1:E3").values = [
    ["Date", "Open", "High", "Low", "Close"],
    [1, 10, 12, 9, 11],
    [2, 11, 14, 10, 13],
  ];

  const chart = sheet.charts.add("stock", sheet.getRange("A1:E3"));

  assert.equal(chart.type, "stock");
  assert.equal(chart.series.items.length, 4);
  assert.throws(() => sheet.charts.add({
    type: "stock",
    position: "G1",
    series: [{ name: "Close", categories: "A2:A3", values: "E2:E3" }],
  }), (error) => error.code === "invalid_chart");
  assert.throws(() => sheet.charts.add({
    type: "stock",
    position: "G1",
    series: [
      { name: "High", categories: "A2:A3", values: "C2:C3" },
      { name: "Low", categories: "A2:A3", values: "D2:D3" },
      { name: "Close", categories: "B2:B3", values: "E2:E3" },
    ],
  }), (error) => error.code === "invalid_chart");
  const directory = await mkdtemp(join(tmpdir(), "ruxex-stock-chart-"));
  const output = join(directory, "stock.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "charts"), false);
});

test("bubble charts bind X, Y, and bubble-size ranges and export as native bubbles", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Bubble");
  sheet.getRange("A1:C4").values = [
    ["X", "Y", "Size"],
    [5, 5500, 3],
    [14, 12200, 12],
    [20, 60000, 33],
  ];

  const chart = sheet.charts.add("bubble", sheet.getRange("A1:C4"));

  assert.equal(chart.type, "bubble");
  assert.deepEqual(chart.series.items.map((series) => ({ x: series.categoryFormula, y: series.formula, sizes: series.bubbleSizes })), [
    { x: "A2:A4", y: "B2:B4", sizes: "C2:C4" },
  ]);
  const directory = await mkdtemp(join(tmpdir(), "ruxex-bubble-chart-"));
  const output = join(directory, "bubble.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "charts"), false);
});

test("range border formats are serialized into XLSX cell styles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-border-"));
  const output = join(directory, "border.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1").values = [["Header"]];
  sheet.getRange("A1").format = { borders: { bottom: { style: "thin", color: "#123456" } } };

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(output);
  assert.deepEqual(reopened.worksheets.getItem("Styled").getRange("A1").format.borders, {
    bottom: { style: "thin", color: "#123456" },
  });
  assert.deepEqual(reopened.lossyFeatures, []);
});

test("supported imported cell styles remain editable and exportable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-import-style-roundtrip-"));
  const output = join(directory, "styled.xlsx");
  const roundTrip = join(directory, "round-trip.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [[12.34]];
  sheet.getRange("A1").format = {
    font: { family: "Arial", bold: true, color: "#123456" },
    fill: "#ABCDEF",
    horizontalAlignment: "center",
    verticalAlignment: "center",
    wrapText: true,
    numberFormat: "0.00",
    borders: { bottom: { style: "thin", color: "#654321" } },
  };

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.deepEqual(imported.lossyFeatures, []);
  assert.deepEqual(imported.worksheets.getItem("Summary").getRange("A1").format, {
    font: { family: "Arial", bold: true, color: "#123456" },
    fill: "#ABCDEF",
    horizontalAlignment: "center",
    verticalAlignment: "center",
    wrapText: true,
    numberFormat: "0.00",
    borders: { bottom: { style: "thin", color: "#654321" } },
    range: "A1",
  });
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);
  assert.ok((await readFile(roundTrip)).length > 1000);
});

test("imported XLSX cell notes survive edits and an export round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cell-note-round-trip-"));
  const source = join(directory, "source.xlsx");
  const roundTrip = join(directory, "round-trip.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Input");
  sheet.getRange("A1:B2").values = [["Status", "Owner"], ["Done", "Ada"]];
  workbook.notes.add({ target: { cell: { sheetName: "Input", address: "A2" } }, authorId: "Analyst", body: { plainText: "Review the source." } });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  assert.deepEqual(imported.notes.items, [
    { cell: "A2", text: "Review the source.", author: "Analyst", sheetName: "Input" },
  ]);
  assert.equal(imported.lossyFeatures.some((feature) => ["cell-notes", "drawings"].includes(feature.id)), false);
  imported.worksheets.getItem("Input").getRange("B2").values = [["Lin"]];
  imported.notes.add({ target: { cell: { sheetName: "Input", address: "B2" } }, authorId: "Reviewer", body: { plainText: "Checked after import." } });
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);

  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.deepEqual(reopened.notes.items, [
    { cell: "A2", text: "Review the source.", author: "Analyst", sheetName: "Input" },
    { cell: "B2", text: "Checked after import.", author: "Reviewer", sheetName: "Input" },
  ]);
  assert.equal(reopened.worksheets.getItem("Input").getRange("B2").values[0][0], "Lin");
});

test("Workbook tables support Codex-shaped add, row access, append, toggles, and delete", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-table-sdk-"));
  const output = join(directory, "table.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Name", "Count"], ["Ada", 3]];
  const table = sheet.tables.add("A1:B2", true, "SummaryTable");

  assert.equal(table.name, "SummaryTable");
  assert.equal(table.getHeaderRowRange().values[0][0], "Name");
  assert.deepEqual(table.getDataRows().values, [["Ada", 3]]);
  table.rows.add(null, [["Grace", 5]]);
  assert.equal(sheet.getRange("A3:B3").values[0][0], "Grace");
  table.showTotals = true;
  table.showBandedColumns = true;
  table.style = "TableStyleLight11";
  assert.equal(table.showTotals, true);
  assert.equal(table.showBandedColumns, true);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const importedTable = imported.worksheets.getItem("Summary").tables.items[0];
  assert.equal(importedTable.showTotals, true);
  assert.equal(importedTable.showBandedColumns, true);
  assert.equal(importedTable.style, "TableStyleLight11");
  assert.deepEqual(imported.lossyFeatures, []);
  table.delete();
  assert.equal(sheet.tables.items.length, 0);
});

test("Workbook clears stale formulas when values replace them", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  sheet.getRange("A1").formulas = [["=1+1"]];
  sheet.getRange("A1").values = [[7]];

  assert.deepEqual(sheet.getRange("A1").formulas, [[null]]);
  assert.deepEqual(sheet.getRange("A1").values, [[7]]);
});

test("ordinary value and formula edits recalculate dependent formulas and dynamic spills", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("AutoCalc");
  sheet.getRange("A1").values = [[3]];
  sheet.getRange("B1").formulas = [["=A1*2"]];
  sheet.getRange("C1").formulas = [["=SEQUENCE(A1)"]];

  assert.equal(sheet.getRange("B1").values[0][0], 6);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[1], [2], [3]]);

  sheet.getRange("A1").values = [[2]];
  assert.equal(sheet.getRange("B1").values[0][0], 4);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[1], [2], [null]]);

  sheet.getRange("B1").formulas = [["=A1+10"]];
  assert.equal(sheet.getRange("B1").values[0][0], 12);
});

test("Workbook reports unsupported and circular formulas without executing them", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  sheet.getRange("A1:A3").formulas = [["=UNKNOWN(1)"], ["=A3"], ["=A2"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 3);
  assert.equal(result.evaluated, 0);
  assert.equal(result.unsupported, 3);
  assert.deepEqual(sheet.getRange("A1:A3").formulas, [["=UNKNOWN(1)"], ["=A3"], ["=A2"]]);
});

test("iterative calculation converges circular formulas within configured limits", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Iteration");
  sheet.getRange("B1").values = [[12]];
  sheet.getRange("A1").formulas = [["=(A1+B1)/2"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.0001 };

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 0);
  assert.equal(result.iterativeCalculation.enabled, true);
  assert.equal(result.iterativeCalculation.converged, true);
  assert.equal(result.iterativeCalculation.circularReferences, 1);
  assert.ok(result.iterativeCalculation.iterations > 1 && result.iterativeCalculation.iterations <= 100);
  assert.ok(Math.abs(sheet.getRange("A1").values[0][0] - 12) <= 0.0001);
});

test("iterative calculation reports a circular formula that reaches its iteration limit", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("NoConvergence");
  sheet.getRange("A1").formulas = [["=A1+1"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 3, maxChange: 0.001 };

  const result = workbook.recalculate();

  assert.equal(result.iterativeCalculation.converged, false);
  assert.equal(result.iterativeCalculation.iterations, 3);
  assert.equal(sheet.getRange("A1").values[0][0], 3);
});

test("iterative calculation rejects invalid iteration limits", () => {
  const workbook = Workbook.create();
  assert.throws(() => {
    workbook.calculation.iteration = { enabled: true, maxIterations: 0, maxChange: 0.001 };
  }, (error) => error.code === "invalid_calculation_settings");
  assert.throws(() => {
    workbook.calculation.iteration = { enabled: true, maxIterations: 10, maxChange: Infinity };
  }, (error) => error.code === "invalid_calculation_settings");
});

test("iterative calculation settings round trip through XLSX and recalculate after reopening", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-iteration-roundtrip-"));
  const output = join(directory, "iteration.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Iteration");
  sheet.getRange("B1").values = [[12]];
  sheet.getRange("A1").formulas = [["=(A1+B1)/2"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.0001 };
  workbook.recalculate();
  await SpreadsheetFile.exportXlsx(workbook).save(output);

  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.deepEqual(reopened.calculation.iteration, { enabled: true, maxIterations: 100, maxChange: 0.0001 });
  assert.deepEqual(reopened.lossyFeatures, []);
  const result = reopened.recalculate();
  assert.equal(result.iterativeCalculation.converged, true);
  assert.ok(Math.abs(reopened.worksheets.getItem("Iteration").getRange("A1").values[0][0] - 12) <= 0.0001);
});

test("iterative formulas retain captured case outputs while recalculating the active case", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-case-capture-"));
  const output = join(directory, "captured-cases.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Cases");
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.001 };
  sheet.getRange("B1").values = [["Base"]];
  sheet.getRange("B2").formulas = [['=IF(B1="Base",100,200)']];
  sheet.getRange("C1:D1").values = [["Base", "Downside"]];
  sheet.getRange("C2:D2").formulas = [['=IF($B$1=C$1,$B$2,C2)', '=IF($B$1=D$1,$B$2,D2)']];
  assert.deepEqual(sheet.getRange("C2:D2").values, [[100, 0]]);

  sheet.getRange("B1").values = [["Downside"]];
  assert.deepEqual(sheet.getRange("B2:D2").values, [[200, 100, 200]]);
  await SpreadsheetFile.exportXlsx(workbook).save(output);

  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const result = reopened.recalculate();
  assert.equal(result.iterativeCalculation.converged, true);
  assert.deepEqual(reopened.worksheets.getItem("Cases").getRange("B2:D2").values, [[200, 100, 200]]);
});

test("Workbook evaluates common math, text, logical, conditional aggregation, and lookup formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B4").values = [["North", 10], ["South", 20], ["North", 30], ["South", 40]];
  sheet.getRange("D1:D8").formulas = [
    ["=ROUND(2.345,2)"], ["=ABS(-5)"], ["=LEFT(\"Ruxex\",3)"], ["=LEN(\"Excel\")"],
    ["=AND(TRUE,1>0)"], ["=COUNTIF(A1:A4,\"North\")"], ["=SUMIF(A1:A4,\"South\",B1:B4)"], ["=VLOOKUP(\"North\",A1:B4,2,FALSE)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D8").values, [[2.35], [5], ["Rux"], [5], [true], [2], [60], [10]]);
});

test("Workbook evaluates CHOOSE selectors, truncates fractional indexes, and returns selected ranges", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Choices");
  sheet.getRange("A1:B2").values = [[3, 5], [4, 6]];
  sheet.getRange("D1:D3").formulas = [
    ['=CHOOSE(2,"Red","Blue","Green")'],
    ["=CHOOSE(2.8,10,20,30)"],
    ["=CHOOSE(1,A1:A2,B1:B2)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D2").values, [["Blue"], [20]]);
  assert.deepEqual(sheet.getRange("D3:D4").values, [[3], [4]]);
});

test("Workbook evaluates LET bindings in order, with nested scope and future-function prefixes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Let");
  sheet.getRange("A1:A3").values = [[2], [3], [4]];
  sheet.getRange("C1:C4").formulas = [
    ["=LET(_xlpm.rate,0.1,_xlpm.periods,3,_xlpm.payment,_xlpm.rate*_xlpm.periods,_xlpm.payment)"],
    ["=LET(data,A1:A3,SUM(data))"],
    ["=_xlfn.LET(_xlpm.base,2,_xlpm.offset,_xlpm.base+1,_xlpm.base*_xlpm.offset)"],
    ["=LET(value,1,LET(value,2,value)+value)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("C1").values[0][0] - 0.3) < 1e-12);
  assert.deepEqual(sheet.getRange("C2:C4").values, [[9], [6], [3]]);
  assert.equal(sheet.getRange("C1").formulas[0][0], "=LET(_xlpm.rate,0.1,_xlpm.periods,3,_xlpm.payment,_xlpm.rate*_xlpm.periods,_xlpm.payment)");
});

test("Workbook evaluates LAMBDA through BYROW and BYCOL with lexical LET bindings", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lambda");
  sheet.getRange("A1:C2").values = [[1, 2, 3], [4, 5, 6]];
  sheet.getRange("E1").formulas = [["=_xlfn._xlws.BYROW(A1:C2,_xlfn.LAMBDA(_xlpm.row,SUM(_xlpm.row)))"]];
  sheet.getRange("G1").formulas = [["=_xlfn._xlws.BYCOL(A1:C2,_xlfn.LAMBDA(_xlpm.column,MAX(_xlpm.column)))"]];
  sheet.getRange("K1").formulas = [["=LET(_xlpm.bump,10,_xlfn._xlws.BYROW(A1:C2,_xlfn.LAMBDA(_xlpm.row,SUM(_xlpm.row)+_xlpm.bump)))"]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E2").values, [[6], [15]]);
  assert.deepEqual(sheet.getRange("G1:I1").values, [[4, 5, 6]]);
  assert.deepEqual(sheet.getRange("K1:K2").values, [[16], [25]]);
});

test("Workbook evaluates OFFSET from cells and ranges with optional dimensions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Offsets");
  const source = workbook.worksheets.add("Data Set");
  sheet.getRange("A1:C3").values = [[10, 20, 30], [40, 50, 60], [70, 80, 90]];
  source.getRange("A1:C3").values = [[1, 2, 3], [4, 77, 6], [7, 8, 9]];
  sheet.getRange("E1:E3").formulas = [
    ["=OFFSET(A1,1,1)"],
    ["=SUM(OFFSET(A1:A2,1,1))"],
    ["=OFFSET(A1,1.9,1,2,2)"],
  ];
  sheet.getRange("E5").formulas = [['=SUM(OFFSET(\'Data Set\'!A1,1,1))']];
  sheet.getRange("E6:E7").formulas = [
    ["=SUM(OFFSET(A1,1,1,2))"],
    ["=SUM(OFFSET(B2:A1,1,1))"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.equal(sheet.getRange("E1").values[0][0], 50);
  assert.equal(sheet.getRange("E2").values[0][0], 130);
  assert.deepEqual(sheet.getRange("E3:F4").values, [[50, 60], [80, 90]]);
  assert.equal(sheet.getRange("E5").values[0][0], 77);
  assert.equal(sheet.getRange("E6").values[0][0], 130);
  assert.equal(sheet.getRange("E7").values[0][0], 280);
});

test("Workbook reports invalid OFFSET dimensions and out-of-bounds targets as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Offsets");
  sheet.getRange("A1").values = [[10]];
  sheet.getRange("C1:C2").formulas = [
    ["=OFFSET(A1,-1,0)"],
    ["=OFFSET(A1,1,1,0,1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 2);
  assert.deepEqual(sheet.getRange("C1:C2").values, [[null], [null]]);
});

test("Workbook accepts defined-name references as OFFSET sources", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const source = workbook.worksheets.add("Data Set");
  source.getRange("A1:B3").values = [[10, 20], [30, 77], [40, 8]];
  workbook.names.add("StartCell", "='Data Set'!$A$1");
  workbook.names.add("StartRange", "='Data Set'!$A$1:$A$2");
  sheet.getRange("A1:A2").formulas = [
    ["=OFFSET(StartCell,1,1)"],
    ["=SUM(OFFSET(StartRange,1,1))"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A2").values, [[77], [85]]);
});

test("Workbook resolves INDIRECT A1, R1C1, range, and quoted cross-sheet references", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const source = workbook.worksheets.add("Data Set");
  sheet.getRange("A1:C1").values = [["Alpha", "Beta", "Gamma"]];
  sheet.getRange("A2").values = [["B1"]];
  sheet.getRange("A4:A6").values = [[10], [20], [30]];
  source.getRange("B2").values = [[77]];
  workbook.names.add("NamedSource", "='Data Set'!$B$2");
  sheet.getRange("F1").values = [["above"]];
  sheet.getRange("G1").values = [["A1"]];
  sheet.getRange("D1:D5").formulas = [
    ['=INDIRECT("A1")'],
    ["=INDIRECT(A2)"],
    ['=SUM(INDIRECT("A4:A6"))'],
    ['=INDIRECT("\'Data Set\'!B2")'],
    ['=INDIRECT("NamedSource")'],
  ];
  sheet.getRange("F2").formulas = [['=INDIRECT("R[-1]C",FALSE)']];
  sheet.getRange("G2").formulas = [["=INDIRECT(G1)"]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D5").values, [["Alpha"], ["Beta"], [60], [77], [77]]);
  assert.equal(sheet.getRange("F2").values[0][0], "above");
  assert.equal(sheet.getRange("G2").values[0][0], "Alpha");

  sheet.getRange("G1").values = [["C1"]];
  assert.equal(sheet.getRange("G2").values[0][0], "Gamma");
});

test("Workbook resolves INDIRECT A1 whole-row and whole-column references", () => {
  const workbook = Workbook.create();
  const summary = workbook.worksheets.add("Summary");
  const data = workbook.worksheets.add("Data Q4");
  const regions = workbook.worksheets.add("Regions");
  data.getRange("A1:A3").values = [[2], [3], [5]];
  regions.getRange("B1:B3").values = [["East"], ["West"], ["East"]];
  summary.getRange("A1:A5").formulas = [
    ['=SUM(INDIRECT("\'Data Q4\'!A:A"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!1:1"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!$A:$A"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!$1:$1"))'],
    ['=COUNTIF(INDIRECT("Regions!B:B"),"East")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(summary.getRange("A1:A5").values, [[10], [2], [10], [2], [2]]);
});

test("INDIRECT whole-row and whole-column references enforce worksheet and cell limits", () => {
  const workbook = Workbook.create();
  const data = workbook.worksheets.add("Data");
  const summary = workbook.worksheets.add("Summary");
  data.getRange("A100001").values = [[1]];
  summary.getRange("A1:A3").formulas = [
    ['=SUM(INDIRECT("Data!A:A"))'],
    ['=SUM(INDIRECT("XFE:XFE"))'],
    ['=SUM(INDIRECT("1048577:1048577"))'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 3);
  assert.deepEqual(summary.getRange("A1:A3").values, [[null], [null], [null]]);
});

test("Workbook reports an out-of-bounds INDIRECT target as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1").formulas = [['=INDIRECT("XFE1")']];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
  assert.equal(sheet.getRange("A1").values[0][0], null);
});

test("Workbook does not reinterpret A1 addresses as R1C1 text", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1").values = [[1]];
  sheet.getRange("B1").formulas = [['=INDIRECT("A1",FALSE)']];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
});

test("HLOOKUP evaluates exact, wildcard, approximate, and not-found lookups", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:C3").values = [["Q1", "Q2", "Q3"], [10, 20, 30], [100, 200, 300]];
  sheet.getRange("E1:G3").values = [[10, 20, 30], ["a", "b", "c"], [1, 2, 3]];
  sheet.getRange("I1:I4").formulas = [
    ['=HLOOKUP("q2",A1:C3,3,FALSE)'],
    ['=HLOOKUP("Q?",A1:C3,2,FALSE)'],
    ['=HLOOKUP(25,E1:G3,2,TRUE)'],
    ['=IFNA(HLOOKUP("Q9",A1:C3,2,FALSE),"missing")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("I1:I4").values, [[200], [10], ["b"], ["missing"]]);
});

test("LOOKUP supports vector and array forms with ascending approximate matches", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:B4").values = [[4.14, "orange"], [5.17, "yellow"], [6.39, "blue"], [7.66, "green"]];
  sheet.getRange("D1:G2").values = [[1, 2, 3, 4], ["a", "b", "c", "d"]];
  sheet.getRange("I1:J4").values = [[1, "a"], [2, "b"], [3, "c"], [4, "d"]];
  sheet.getRange("L1:L6").formulas = [
    ["=LOOKUP(5.75,A1:A4,B1:B4)"],
    ["=LOOKUP(5.75,A1:A4)"],
    ["=LOOKUP(2.5,D1:G2)"],
    ["=LOOKUP(2.5,I1:J4)"],
    ['=IFNA(LOOKUP(1,A1:A4,B1:B4),"missing")'],
    ["=LOOKUP(2,B1:B4)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 5);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("L1:L6").values, [["yellow"], [5.17], ["b"], ["b"], ["missing"], [null]]);
});

test("XLOOKUP supports exact and approximate binary search on sorted lookup arrays", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:B5").values = [[10, "a"], [20, "b"], [30, "c"], [40, "d"], [50, "e"]];
  sheet.getRange("D1:E5").values = [[50, "e"], [40, "d"], [30, "c"], [20, "b"], [10, "a"]];
  sheet.getRange("F1:F3").values = [[3], [1], [2]];
  sheet.getRange("G1:G9").formulas = [
    ['=XLOOKUP(35,A1:A5,B1:B5,"missing",-1,2)'],
    ['=XLOOKUP(35,A1:A5,B1:B5,"missing",1,2)'],
    ['=XLOOKUP(40,A1:A5,B1:B5,"missing",0,2)'],
    ['=XLOOKUP(35,D1:D5,E1:E5,"missing",-1,-2)'],
    ['=XLOOKUP(35,D1:D5,E1:E5,"missing",1,-2)'],
    ['=XLOOKUP(40,D1:D5,E1:E5,"missing",0,-2)'],
    ['=XLOOKUP(5,A1:A5,B1:B5,"missing",-1,2)'],
    ['=XLOOKUP(60,A1:A5,B1:B5,"missing",1,2)'],
    ['=XLOOKUP(2,F1:F3,F1:F3,"missing",0,2)'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("G1:G9").values, [["c"], ["d"], ["d"], ["c"], ["d"], ["d"], ["missing"], ["missing"], [null]]);
});

test("Workbook evaluates common logarithmic, exponential, and trigonometric formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Math");
  sheet.getRange("A1:A10").formulas = [
    ["=EXP(1)"], ["=LN(EXP(2))"], ["=LOG(1000,10)"], ["=LOG10(100)"], ["=PI()"],
    ["=SIGN(-4)"], ["=SIN(PI()/2)"], ["=COS(0)"], ["=DEGREES(PI())"], ["=RADIANS(180)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 10);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A10").values.flat();
  assert.ok(Math.abs(values[0] - Math.E) < 1e-12);
  assert.equal(values[1], 2);
  assert.ok(Math.abs(values[2] - 3) < 1e-12);
  assert.equal(values[3], 2);
  assert.ok(Math.abs(values[4] - Math.PI) < 1e-12);
  assert.equal(values[5], -1);
  assert.equal(values[6], 1);
  assert.equal(values[7], 1);
  assert.equal(values[8], 180);
  assert.equal(values[9], Math.PI);
});

test("Workbook evaluates ROW, COLUMN, ROWS, and COLUMNS reference functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1:E6").formulas = [
    ["=ROWS(A1:C3)"],
    ["=COLUMNS(A1:C3)"],
    ["=ROW(B2)"],
    ["=COLUMN(B2)"],
    ["=ROW()"],
    ["=COLUMN()"],
  ];
  sheet.getRange("G1").formulas = [["=ROW(A2:A4)"]];
  sheet.getRange("I1").formulas = [["=COLUMN(B1:D1)"]];

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E6").values, [[3], [3], [2], [2], [5], [5]]);
  assert.deepEqual(sheet.getRange("G1:G3").values, [[2], [3], [4]]);
  assert.deepEqual(sheet.getRange("I1:K1").values, [[2, 3, 4]]);
});

test("Workbook evaluates multi-criteria aggregates and additional statistics", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:D5").values = [
    ["North", "Widget", 10, 2], ["South", "Widget", 20, 3], ["North", "Gadget", 30, 4],
    ["North", "Widget", 40, 5], ["South", "Gadget", 50, 6],
  ];
  sheet.getRange("F1:F11").formulas = [
    ['=SUMIFS(C1:C5,A1:A5,"North",B1:B5,"Widget")'],
    ['=COUNTIFS(A1:A5,"North",C1:C5,">=30")'],
    ['=AVERAGEIFS(C1:C5,A1:A5,"South",B1:B5,"Widget")'],
    ["=PRODUCT(C1:C3)"],
    ["=MEDIAN(C1:C5)"],
    ["=SUMPRODUCT(C1:C5,D1:D5)"],
    ['=XLOOKUP("gadget",B1:B5,C1:C5,"missing",0)'],
    ['=COUNTIF(A1:A5,"n*")'],
    ['=XLOOKUP("Gad?et",B1:B5,C1:C5,"missing",2)'],
    ['=AVERAGEIF(A1:A5,"north",C1:C5)'],
    ["=COUNTBLANK(E1:E3)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 11);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("F1:F9").values, [[50], [2], [20], [6000], [30], [700], [30], [3], [30]]);
  assert.ok(Math.abs(sheet.getRange("F10").values[0][0] - 80 / 3) < 1e-12);
  assert.equal(sheet.getRange("F11").values[0][0], 3);
});

test("Workbook evaluates conditional minimum and maximum aggregates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Aggregates");
  sheet.getRange("A1:B4").values = [["North", 2], ["South", 4], ["North", 1], ["North", 8]];
  sheet.getRange("D1:D3").formulas = [
    ['=MINIFS(B1:B4,A1:A4,"north")'],
    ['=MAXIFS(B1:B4,A1:A4,"north",B1:B4,">2")'],
    ['=MINIFS(B1:B4,A1:A4,"missing")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D3").values, [[1], [8], [0]]);
});

test("Workbook evaluates sample and population statistics with ranked values", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Stats");
  sheet.getRange("A1:A5").values = [[1], [2], [3], [4], [5]];
  sheet.getRange("C1:C6").formulas = [
    ["=LARGE(A1:A5,2)"], ["=SMALL(A1:A5,2)"], ["=STDEV(A1:A5)"],
    ["=STDEVP(A1:A5)"], ["=VAR(A1:A5)"], ["=VARP(A1:A5)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 6);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("C1:C6").values.flat();
  assert.deepEqual(values.slice(0, 2), [4, 2]);
  assert.ok(Math.abs(values[2] - Math.sqrt(2.5)) < 1e-12);
  assert.ok(Math.abs(values[3] - Math.sqrt(2)) < 1e-12);
  assert.equal(values[4], 2.5);
  assert.equal(values[5], 2);
});

test("Workbook evaluates RANK.EQ with ties, ascending order, and future-function prefixes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Rank");
  sheet.getRange("A1:A4").values = [[5], [10], [10], [20]];
  sheet.getRange("C1:C3").formulas = [
    ["=_xlfn.RANK.EQ(10,A1:A4)"], ["=RANK.EQ(10,A1:A4,1)"], ["=RANK.EQ(15,A1:A4,1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[2], [2], [4]]);
});

test("Workbook evaluates dynamic array formulas and spills their results", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Arrays");
  sheet.getRange("A1:A4").values = [[1], [2], [2], [4]];
  sheet.getRange("B1:B4").values = [[8], [7], [6], [5]];
  sheet.getRange("D1").formulas = [["=SEQUENCE(3,2,1,2)"]];
  sheet.getRange("G1").formulas = [["=UNIQUE(A1:A4)"]];
  sheet.getRange("H1").formulas = [["=FILTER(A1:A4,A1:A4>2)"]];
  sheet.getRange("I1").formulas = [["=SORT(A1:A4,1,-1)"]];
  sheet.getRange("J1").formulas = [["=VSTACK(A1:A2,A3:A4)"]];
  sheet.getRange("K1").formulas = [["=HSTACK(A1:A2,B1:B2)"]];
  sheet.getRange("M1").formulas = [["=SUM(D1#)"]];
  sheet.getRange("O1").formulas = [["={1,2;3,4}"]];
  sheet.getRange("R1").formulas = [['=XLOOKUP("b",{"a","b"},{10,20})']];

  const result = workbook.recalculate();

  assert.equal(result.formulas, 9);
  assert.equal(result.evaluated, 9);
  assert.equal(result.unsupported, 0);
  assert.equal(result.dynamicArrays.spilledArrays, 7);
  assert.deepEqual(sheet.getRange("D1:E3").values, [[1, 3], [5, 7], [9, 11]]);
  assert.deepEqual(sheet.getRange("G1:G3").values, [[1], [2], [4]]);
  assert.deepEqual(sheet.getRange("H1").values, [[4]]);
  assert.deepEqual(sheet.getRange("I1:I4").values, [[4], [2], [2], [1]]);
  assert.deepEqual(sheet.getRange("J1:J4").values, [[1], [2], [2], [4]]);
  assert.deepEqual(sheet.getRange("K1:L2").values, [[1, 8], [2, 7]]);
  assert.deepEqual(sheet.getRange("M1").values, [[36]]);
  assert.deepEqual(sheet.getRange("O1:P2").values, [[1, 2], [3, 4]]);
  assert.deepEqual(sheet.getRange("R1").values, [[20]]);

  const directory = await mkdtemp(join(tmpdir(), "ruxex-dynamic-arrays-"));
  const output = join(directory, "arrays.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.equal(reopened.lossyFeatures.some(({ id }) => id === "array-formulas"), false);
  const recalculated = reopened.recalculate();
  const reopenedSheet = reopened.worksheets.getItem("Arrays");
  assert.equal(recalculated.unsupported, 0);
  assert.deepEqual(reopenedSheet.getRange("D1:E3").values, [[1, 3], [5, 7], [9, 11]]);
  assert.deepEqual(reopenedSheet.getRange("G1:G3").values, [[1], [2], [4]]);
  assert.deepEqual(reopenedSheet.getRange("I1:I4").values, [[4], [2], [2], [1]]);
  assert.deepEqual(reopenedSheet.getRange("K1:L2").values, [[1, 8], [2, 7]]);
  assert.deepEqual(reopenedSheet.getRange("O1:P2").values, [[1, 2], [3, 4]]);
  assert.deepEqual(reopenedSheet.getRange("R1").values, [[20]]);
});

test("MATCH and XMATCH return positions with Excel match and search modes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Positions");
  sheet.getRange("A1:A6").values = [[2], [4], [4], [6], [8], ["Bravo"]];
  sheet.getRange("B1:B5").values = [[1], [3], [5], [7], [9]];
  sheet.getRange("C1:C5").values = [[9], [7], [5], [3], [1]];
  sheet.getRange("D1:D11").formulas = [
    ["=MATCH(4,A1:A6,0)"],
    ['=MATCH("br*",A6:A6,0)'],
    ["=MATCH(6,A1:A5)"],
    ["=XMATCH(4,A1:A6)"],
    ["=XMATCH(4,A1:A6,0,-1)"],
    ['=XMATCH("br*",A6:A6,2)'],
    ["=XMATCH(4,B1:B5,-1)"],
    ["=XMATCH(4,B1:B5,1)"],
    ["=XMATCH(5,B1:B5,0,2)"],
    ["=XMATCH(5,C1:C5,0,-2)"],
    ["=MATCH(6,C1:C5,-1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 11);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D11").values, [[2], [1], [4], [2], [3], [1], [2], [3], [3], [3], [2]]);
});

test("dynamic arrays transpose and take or drop bounded rows and columns", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ArraySlices");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1").formulas = [["=TRANSPOSE(A1:C3)"]];
  sheet.getRange("I1").formulas = [["=TAKE(A1:C3,2,2)"]];
  sheet.getRange("L1").formulas = [["=TAKE(A1:C3,-2,-2)"]];
  sheet.getRange("O1").formulas = [["=DROP(A1:C3,1,1)"]];
  sheet.getRange("Q1").formulas = [["=DROP(A1:C3,-1,-1)"]];
  sheet.getRange("S1").formulas = [["=TAKE(A1:C3,0)"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 6);
  assert.equal(result.evaluated, 5);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("E1:G3").values, [[1, 4, 7], [2, 5, 8], [3, 6, 9]]);
  assert.deepEqual(sheet.getRange("I1:J2").values, [[1, 2], [4, 5]]);
  assert.deepEqual(sheet.getRange("L1:M2").values, [[5, 6], [8, 9]]);
  assert.deepEqual(sheet.getRange("O1:P2").values, [[5, 6], [8, 9]]);
  assert.deepEqual(sheet.getRange("Q1:R2").values, [[1, 2], [4, 5]]);
});

test("Workbook evaluates ADDRESS formulas during dependent recalculation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:C1").formulas = [[
    "=ADDRESS(2,3)",
    "=ADDRESS(2,3,4)",
    '=ADDRESS(2,3,1,FALSE,"Quarter 1")',
  ]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:C1").values, [["$C$2", "C2", "'Quarter 1'!R2C3"]]);
});

test("Workbook exposes formula text and formula presence while recalculating", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Review");
  sheet.getRange("A1:A2").formulas = [["=1/0"], ["=SUM(2,3)"]];
  sheet.getRange("B1:B3").values = [["literal"], [null], ["end"]];
  sheet.getRange("C1:C4").formulas = [
    ["=FORMULATEXT(A1)"],
    ["=FORMULATEXT(A2)"],
    ["=ISFORMULA(A1)"],
    ["=ISFORMULA(B1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("C1:C4").values, [["=1/0"], ["=SUM(2,3)"], [true], [false]]);
});

test("Workbook recalculates N, NA, and ISNONTEXT information formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Review");
  sheet.getRange("A1:A3").values = [["text"], [true], [null]];
  sheet.getRange("B1:B6").formulas = [
    ["=N(A1)"],
    ["=N(A2)"],
    ["=ISNONTEXT(A3)"],
    ['=ISNONTEXT("text")'],
    ["=ISNONTEXT(NA())"],
    ['=IFNA(NA(),"missing")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("B1:B6").values, [[0], [1], [true], [false], [false], ["missing"]]);
});

test("CHOOSECOLS and CHOOSEROWS select ordered positive and negative indexes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ArraySelection");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1").formulas = [["=CHOOSECOLS(A1:C3,3,1,-1)"]];
  sheet.getRange("I1").formulas = [["=CHOOSEROWS(A1:C3,-1,1)"]];
  sheet.getRange("N1").formulas = [["=CHOOSECOLS(A1:C3,0)"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 3);
  assert.equal(result.evaluated, 2);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("E1:G3").values, [[3, 1, 3], [6, 4, 6], [9, 7, 9]]);
  assert.deepEqual(sheet.getRange("I1:K2").values, [[7, 8, 9], [1, 2, 3]]);
});

test("Workbook evaluates SORTBY with stable multi-key row and column ordering", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("SortBy");
  sheet.getRange("A1:C4").values = [
    ["B", 2, 50], ["A", 1, 100], ["C", 1, 100], ["D", 2, 25],
  ];
  sheet.getRange("E1:H2").values = [["a", "b", "c", "d"], [3, 9, 7, 1]];
  sheet.getRange("J1").formulas = [["=SORTBY(A1:C4,C1:C4,-1,B1:B4,1)"]];
  sheet.getRange("J7").formulas = [["=SORTBY(E1:H2,E2:H2,-1)"]];
  sheet.getRange("J10").formulas = [["=SORTBY(A1:C4,C1:C3)"]];
  sheet.getRange("J11").formulas = [["=SORTBY(A1:C4,C1:C4,0)"]];
  sheet.getRange("N1").formulas = [["=SORTBY(A1:C4,C1:C4,,B1:B4,1)"]];

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 2);
  assert.deepEqual(sheet.getRange("J1:L4").values, [
    ["A", 1, 100], ["C", 1, 100], ["B", 2, 50], ["D", 2, 25],
  ]);
  assert.deepEqual(sheet.getRange("J7:M8").values, [["b", "c", "a", "d"], [9, 7, 3, 1]]);
  assert.equal(sheet.getRange("J10").values[0][0], null);
  assert.deepEqual(sheet.getRange("N1:P4").values, [
    ["D", 2, 25], ["B", 2, 50], ["A", 1, 100], ["C", 1, 100],
  ]);
});

test("range formula display and metadata identify dynamic spill children and sensitivity outputs", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("FormulaInfo");
  sheet.getRange("A1").formulas = [["=SEQUENCE(2,2)"]];
  sheet.getRange("D1").values = [[10]];
  sheet.getRange("D2").formulas = [["=D1*2"]];
  sheet.getRange("G1").values = [[2]];
  sheet.getRange("G2").values = [[3]];
  sheet.getRange("H1:I1").values = [[10, 20]];
  sheet.getRange("H2:H3").values = [[1], [2]];
  sheet.getRange("G1").formulas = [["=D2"]];
  sheet.dataTables.add("G1:I3", { rowInput: "D1", columnInput: "D2" });
  workbook.recalculate();

  assert.deepEqual(sheet.getRange("A1:B2").displayFormulas, [
    ["=SEQUENCE(2,2)", "=A1#"],
    ["=A1#", "=A1#"],
  ]);
  assert.deepEqual(sheet.getRange("A1:B2").formulaInfos, [
    [{ type: "dynamicArray", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }, { type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }],
    [{ type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }, { type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }],
  ]);
  assert.deepEqual(sheet.getRange("H2:I3").displayFormulas, [["=TABLE(D1,D2)", "=TABLE(D1,D2)"], ["=TABLE(D1,D2)", "=TABLE(D1,D2)"]]);
  assert.deepEqual(sheet.getRange("H2").formulaInfos, [[{
    type: "dataTable",
    formula: "=TABLE(D1,D2)",
    outputFormula: "=D2",
    anchor: "G1",
    range: "G1:I3",
    rowInput: "D1",
    columnInput: "D2",
  }]]);
  assert.deepEqual(sheet.getRange("D2").displayFormulas, [["=D1*2"]]);
});

test("defined names calculate, resolve local scope, inspect, and round trip through XLSX", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-defined-names-"));
  const output = join(directory, "names.xlsx");
  const workbook = Workbook.create();
  const model = workbook.worksheets.add("Model");
  const data = workbook.worksheets.add("Data");
  data.getRange("A1:A3").values = [[10], [20], [30]];
  model.getRange("A1").values = [[100]];
  workbook.names.add("TaxRate", "=0.1");
  workbook.names.add({ name: "Revenue", refersTo: "=SUM(Data!$A$1:$A$3)" });
  workbook.names.add("Rate", "=0.2", { scope: "Model" });
  workbook.names.add("Rate", "=0.3", { scope: "Data" });
  model.getRange("B1:B3").formulas = [["=A1*TaxRate"], ["=Revenue"], ["=A1*Rate"]];
  data.getRange("B1").formulas = [["=A1*Rate"]];

  assert.deepEqual(model.getRange("B1:B3").values, [[10], [60], [20]]);
  assert.deepEqual(data.getRange("B1").values, [[3]]);
  assert.deepEqual(workbook.trace("Model!B2").precedents.map((node) => node.cell), ["Data!A1", "Data!A2", "Data!A3"]);
  assert.equal(workbook.names.items.length, 4);
  assert.throws(() => workbook.names.add("A1", "=1"), (error) => error.code === "invalid_defined_name");
  assert.throws(() => workbook.names.add("TaxRate", "=0.5"), (error) => error.code === "duplicate_defined_name");
  const names = await workbook.inspect({ kind: "definedName" });
  assert.equal(names.results.length, 4);
  assert.equal(names.results.find((name) => name.name === "Rate" && name.scope === "Model").refersTo, "=0.2");

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "defined-names"), false);
  assert.equal(reopened.recalculate().unsupported, 0);
  assert.deepEqual(reopened.worksheets.getItem("Model").getRange("B1:B3").values, [[10], [60], [20]]);
  assert.deepEqual(reopened.worksheets.getItem("Data").getRange("B1").values, [[3]]);
  assert.equal(reopened.names.items.length, 4);
});

test("structured table references calculate column aggregates, selectors, current-row formulas, and round trip", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Orders");
  sheet.getRange("A1:D4").values = [
    ["Item", "Qty", "Price", "Amount"],
    ["Apple", 2, 1.5, null],
    ["Pear", 3, 2, null],
    ["Pear", 5, 2, null],
  ];
  sheet.tables.add("A1:D4", true, "OrdersTable");
  sheet.getRange("D2:D4").formulas = [["=[@Qty]*[@Price]"], ["=[@Qty]*[@Price]"], ["=OrdersTable[@Qty]*OrdersTable[@Price]"]];
  sheet.getRange("F1:F4").formulas = [
    ["=SUM(OrdersTable[Amount])"],
    ["=INDEX(OrdersTable[Item],2)"],
    ["=OrdersTable[[#Headers],[Amount]]"],
    ["=SUM(OrdersTable[[#Data],[Qty]])"],
  ];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("D2:D4").values, [[3], [6], [10]]);
  assert.deepEqual(sheet.getRange("F1:F4").values, [[19], ["Pear"], ["Amount"], [10]]);
  assert.deepEqual(workbook.trace("Orders!F1").precedents.map((node) => node.cell), ["Orders!D2", "Orders!D3", "Orders!D4"]);

  const directory = await mkdtemp(join(tmpdir(), "ruxex-structured-refs-"));
  const output = join(directory, "orders.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSheet = reopened.worksheets.getItem("Orders");
  assert.equal(reopened.recalculate().unsupported, 0);
  assert.deepEqual(reopenedSheet.getRange("D2:D4").values, [[3], [6], [10]]);
  assert.deepEqual(reopenedSheet.getRange("F1:F4").values, [[19], ["Pear"], ["Amount"], [10]]);
});

test("structured table references resolve escaped special characters in column names", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Items");
  sheet.getRange("A1:F3").values = [
    ["#OfItems", "Name, SKU", "Left]Right", "@Owner", "Cost [USD]", "Name's SKU"],
    [2, "SKU-1", "first", "Alice", 1, "A's"],
    [3, "SKU-2", "second", "Bob", 2, "B's"],
  ];
  sheet.tables.add("A1:F3", true, "SpecialTable");
  sheet.getRange("H1:H6").formulas = [
    ["=SUM(SpecialTable['#OfItems])"],
    ["=INDEX(SpecialTable[[Name, SKU]],2)"],
    ["=INDEX(SpecialTable[[Left']Right]],2)"],
    ["=INDEX(SpecialTable['@Owner],2)"],
    ["=INDEX(SpecialTable[[Cost '[USD']]],2)"],
    ["=INDEX(SpecialTable[[Name''s SKU]],2)"],
  ];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("H1:H6").values, [[5], ["SKU-2"], ["second"], ["Bob"], [2], ["B's"]]);

  const directory = await mkdtemp(join(tmpdir(), "ruxex-escaped-structured-refs-"));
  const output = join(directory, "special-columns.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSheet = reopened.worksheets.getItem("Items");
  assert.equal(reopened.recalculate().unsupported, 0);
  assert.deepEqual(reopenedSheet.getRange("H1:H6").values, [[5], ["SKU-2"], ["second"], ["Bob"], [2], ["B's"]]);
});

test("dynamic array spills report blocked cells and clear stale children after recalculation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Arrays");
  sheet.getRange("C1").values = [[3]];
  sheet.getRange("A1").formulas = [["=SEQUENCE(C1)"]];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [2], [3]]);
  sheet.getRange("C1").values = [[2]];
  workbook.recalculate();
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [2], [null]]);

  sheet.getRange("A2").values = [[99]];
  const blocked = workbook.recalculate();
  assert.equal(blocked.unsupported, 1);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [99], [null]]);
});

test("Workbook IF formulas evaluate only the selected branch", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").formulas = [
    ["=IF(TRUE,42,1/0)"],
    ["=IF(FALSE,UNKNOWN(),7)"],
    ["=IF(1=1,9,UNKNOWN())"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[42], [7], [9]]);
});

test("Workbook IFS formulas choose the first true branch and expose no-match errors", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Logic");
  sheet.getRange("A1").values = [[1]];
  sheet.getRange("B1:B3").formulas = [
    ["=_xlfn.IFS(A1=1,\"one\",TRUE,UNKNOWN(2))"],
    ["=_xlfn.IFS(A1=2,UNKNOWN(3),A1=1,\"matched\")"],
    ["=IFNA(_xlfn.IFS(A1=0,\"zero\"),\"no match\")"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("B1:B3").values, [["one"], ["matched"], ["no match"]]);
});

test("Workbook IFERROR and IFNA handle supported formula errors", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A2").values = [["north"], ["south"]];
  sheet.getRange("C1:C4").formulas = [
    ['=IFERROR(1/0,"n.a.")'],
    ['=IFNA(MATCH("east",A1:A2,0),"missing")'],
    ["=IFNA(UNKNOWN(),0)"],
    ['=IFERROR(1/0,"recovered")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 4);
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("C1:C4").values, [["n.a."], ["missing"], [null], ["recovered"]]);
});

test("Workbook evaluates common information functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:D1").values = [[null, 42, "text", true]];
  sheet.getRange("E1:E12").formulas = [
    ["=ISBLANK(A1)"],
    ["=ISNUMBER(B1)"],
    ["=ISTEXT(C1)"],
    ["=ISLOGICAL(D1)"],
    ["=TYPE(A1)"],
    ["=TYPE(B1)"],
    ["=TYPE(C1)"],
    ["=TYPE(D1)"],
    ["=ISERROR(1/0)"],
    ["=ISERR(1/0)"],
    ["=ISNA(MATCH(\"missing\",C1:C1,0))"],
    ["=TYPE(1/0)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 12);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E12").values, [[true], [true], [true], [true], [1], [1], [2], [4], [true], [true], [true], [16]]);
});

test("Workbook evaluates Excel text concatenation, search, and replacement formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B1").values = [["Ruxex", "Excel"]];
  sheet.getRange("C1:C7").formulas = [
    ['=A1&" "&B1'],
    ['=CONCATENATE(A1," ",B1)'],
    ['=TEXTJOIN("-",TRUE,A1,"",B1)'],
    ['=FIND("ex",A1)'],
    ['=SEARCH("EX",A1)'],
    ['=SUBSTITUTE(A1,"ex","EX")'],
    ['=TRUE&"?"'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C7").values, [
    ["Ruxex Excel"], ["Ruxex Excel"], ["Ruxex-Excel"], [4], [4], ["RuxEX"], ["TRUE?"],
  ]);
});

test("Workbook TEXT formats numbers, percentages, and Excel dates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").formulas = [
    ['=TEXT(1234.5,"$#,##0.00")'],
    ['=TEXT(0.125,"0.0%")'],
    ['=TEXT(DATE(2026,11,22),"yyyy-mm-dd")'],
  ];

  const result = workbook.recalculate();

  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [["$1,234.50"], ["12.5%"], ["2026-11-22"]]);
  assert.equal(workbook.help("fx.TEXT").results[0].status, "supported");
});

test("Workbook evaluates the Codex logical functions SWITCH, XOR, TRUE, and FALSE", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Logic");
  sheet.getRange("A1:A6").formulas = [
    ['=SWITCH(2,1,"one",2,"two","other")'],
    ['=SWITCH(3,1,"one",2,"two","other")'],
    ["=SWITCH(2,1,1/0,2,7,1/0)"],
    ["=XOR(TRUE,FALSE,TRUE)"],
    ["=TRUE()"],
    ["=FALSE()"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 6);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A6").values, [["two"], ["other"], [7], [false], [true], [false]]);
  assert.equal(workbook.help("fx.SWITCH").results[0].status, "supported");
  assert.equal(workbook.help("fx.XOR").results[0].status, "supported");
});

test("Workbook evaluates Codex TEXTBEFORE and TEXTAFTER formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Text");
  sheet.getRange("A1:A3").formulas = [
    ['=TEXTBEFORE("alpha-beta-gamma","-",2)'],
    ['=TEXTAFTER("alpha-beta-gamma","-",-1)'],
    ['=IFNA(TEXTAFTER("alpha","-"),"fallback")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [["alpha-beta"], ["gamma"], ["fallback"]]);
  assert.equal(workbook.help("fx.TEXTBEFORE").results[0].status, "supported");
  assert.equal(workbook.help("fx.TEXTAFTER").results[0].status, "supported");
});

test("Workbook evaluates additional Codex text functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Text");
  sheet.getRange("A1:A6").formulas = [
    ['=EXACT("Case","case")'],
    ['=PROPER("rUXEX spreadsheet")'],
    ['=REPT("ab",3)'],
    ['=REPLACE("abcdefgh",3,4,"-")'],
    ["=T(42)"],
    ['=T("text")'],
  ];
  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A6").values, [[false], ["Ruxex Spreadsheet"], ["ababab"], ["ab-gh"], [""], ["text"]]);
  for (const name of ["EXACT", "PROPER", "REPT", "REPLACE", "T"]) {
    assert.equal(workbook.help(`fx.${name}`).results[0].status, "supported");
  }
});

test("Workbook evaluates WEEKNUM and ISO 8601 week boundaries", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A5").formulas = [
    ["=WEEKNUM(DATE(2021,1,1))"],
    ["=WEEKNUM(DATE(2021,1,3),2)"],
    ["=WEEKNUM(DATE(2021,1,1),21)"],
    ["=ISOWEEKNUM(DATE(2021,1,1))"],
    ["=ISOWEEKNUM(DATE(2021,1,4))"],
  ];
  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A5").values, [[1], [1], [53], [53], [1]]);
  assert.equal(workbook.help("fx.WEEKNUM").results[0].status, "supported");
  assert.equal(workbook.help("fx.ISOWEEKNUM").results[0].status, "supported");
});

test("Workbook evaluates Excel date, time, and component formulas using serial values", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A11").formulas = [
    ["=DATE(2024,2,29)"], ["=YEAR(A1)"], ["=MONTH(A1)"], ["=DAY(A1)"],
    ["=TIME(12,30,0)"], ["=HOUR(A5)"], ["=MINUTE(A5)"],
    ["=DATE(1900,2,28)"], ["=DATE(1900,2,29)"], ["=DATE(1900,3,1)"], ["=DAY(A9)"],
  ];
  const result = workbook.recalculate();
  assert.equal(result.evaluated, 11);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A11").values, [[45351], [2024], [2], [29], [0.5208333333333334], [12], [30], [59], [60], [61], [29]]);
});

test("Workbook evaluates TODAY and NOW as current local Excel date/time serials", () => {
  const before = new Date();
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A2").formulas = [["=TODAY()"], ["=NOW()"]];

  const result = workbook.recalculate();
  const after = new Date();
  const [today, now] = sheet.getRange("A1:A2").values.flat();
  const localSerial = (date) => {
    const localDate = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const localTime = (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) / 86_400;
    return (localDate - Date.UTC(1899, 11, 30)) / 86_400_000 + localTime;
  };
  const beforeSerial = localSerial(before);
  const afterSerial = localSerial(after);
  const expectedDates = [Math.floor(beforeSerial), Math.floor(afterSerial)];

  assert.equal(result.unsupported, 0);
  assert.ok(expectedDates.includes(today));
  assert.ok(now >= beforeSerial - 1 / 86_400 && now <= afterSerial + 1 / 86_400);
  assert.equal(workbook.help("fx.TODAY").results[0].status, "supported");
  assert.equal(workbook.help("fx.NOW").results[0].status, "supported");
});

test("Workbook evaluates month shifts and weekday numbering for Excel dates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A7").formulas = [
    ["=EDATE(DATE(2024,1,31),1)"], ["=EOMONTH(DATE(2024,2,3),0)"],
    ["=EOMONTH(DATE(2024,2,3),1)"], ["=WEEKDAY(DATE(2024,1,7),1)"],
    ["=WEEKDAY(DATE(2024,1,7),2)"], ["=WEEKDAY(DATE(2024,1,7),3)"],
    ["=EDATE(DATE(2024,3,31),-1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A7").values.flat();
  assert.equal(values[0], values[1]);
  assert.equal(values[1], 45351);
  assert.equal(values[2], 45382);
  assert.deepEqual(values.slice(3, 6), [1, 7, 6]);
  assert.equal(values[6], 45351);
});

test("range values accepts JavaScript Dates and stores Excel 1900-system serials in UTC", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-date-values-"));
  const output = join(directory, "dates.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A4").values = [
    [new Date("1900-01-01T00:00:00.000Z")],
    [new Date("1900-02-28T00:00:00.000Z")],
    [new Date("1900-03-01T00:00:00.000Z")],
    [new Date("2024-04-05T12:30:00.000Z")],
  ];

  const serials = sheet.getRange("A1:A4").values.flat();
  assert.deepEqual(serials.slice(0, 3), [1, 59, 61]);
  assert.ok(Math.abs(serials[3] - 45387.5208333333) < 1e-9);
  assert.throws(
    () => sheet.getRange("A5").values = [[new Date(Number.NaN)]],
    (error) => error.code === "unsupported_cell_value",
  );

  const exported = await SpreadsheetFile.exportXlsx(workbook);
  await exported.save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSerials = reopened.worksheets.getItem("Dates").getRange("A1:A4").values.flat();
  assert.deepEqual(reopenedSerials.slice(0, 3), [1, 59, 61]);
  assert.ok(Math.abs(reopenedSerials[3] - 45387.5208333333) < 1e-9);

  const seeded = new Workbook([{ name: "Seeded", rows: [[new Date("2024-04-05T00:00:00.000Z")]] }]);
  assert.equal(seeded.worksheets.getItem("Seeded").getRange("A1").values[0][0], 45387);
});

test("Workbook calculates a two-variable native sensitivity table without changing model inputs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-data-table-"));
  const output = join(directory, "sensitivity.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Model");
  sheet.getRange("B2:B3").values = [[10], [2]];
  sheet.getRange("B5").formulas = [["=B2*B3"]];
  sheet.getRange("E4").formulas = [["=B5"]];
  sheet.getRange("F4:H4").values = [[10, 20, 30]];
  sheet.getRange("E5:E7").values = [[1], [2], [3]];
  sheet.dataTables.add("E4:H7", { rowInput: "B2", columnInput: "B3" });
  assert.equal(sheet.getRange("F5").values[0][0], null);
  sheet.getRange("B2").values = [[11]];
  assert.equal(sheet.getRange("F5").values[0][0], null);

  const result = workbook.recalculate();
  assert.equal(result.dataTables.evaluated, 9);
  assert.equal(result.dataTables.unsupported, 0);
  assert.deepEqual(sheet.getRange("F5:H7").values, [[10, 20, 30], [20, 40, 60], [30, 60, 90]]);
  assert.deepEqual(sheet.getRange("B2:B3").values, [[11], [2]]);
  assert.deepEqual(sheet.dataTables.items, [{ range: "E4:H7", rowInput: "B2", columnInput: "B3" }]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const importedSheet = imported.worksheets.getItem("Model");
  assert.deepEqual(importedSheet.dataTables.items, [{ range: "E4:H7", rowInput: "B2", columnInput: "B3" }]);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-tables"), false);
  importedSheet.getRange("B2").values = [[12]];
  importedSheet.getRange("F4:H4").values = [[12, 24, 36]];
  imported.recalculate();
  assert.deepEqual(importedSheet.getRange("F5:H7").values, [[12, 24, 36], [24, 48, 72], [36, 72, 108]]);
  assert.deepEqual(importedSheet.getRange("B2:B3").values, [[12], [2]]);
  const importedOutput = join(directory, "sensitivity-imported.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(importedOutput);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(importedOutput));
  const reopenedSheet = reopened.worksheets.getItem("Model");
  assert.deepEqual(reopenedSheet.dataTables.items, [{ range: "E4:H7", rowInput: "B2", columnInput: "B3" }]);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "data-tables"), false);
  assert.deepEqual(reopenedSheet.getRange("F5:H7").values, [[12, 24, 36], [24, 48, 72], [36, 72, 108]]);
});

test("Workbook validates native data-table formulas, inputs, result cells, and overlapping ranges", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Model");
  sheet.getRange("B2:B3").values = [[10], [2]];
  sheet.getRange("B5").formulas = [["=B2*B3"]];

  assert.throws(() => sheet.dataTables.add("E4:F5", { rowInput: "B2", columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  assert.throws(() => sheet.dataTables.add("E4:F5", {}), (error) => error.code === "invalid_data_table");
  assert.throws(() => sheet.dataTables.add("E4:H7", { rowInput: "B2", columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  assert.throws(() => sheet.dataTables.add("E4:F5", { rowInput: "B2" }), (error) => error.code === "invalid_data_table");
  assert.throws(() => sheet.dataTables.add("E4:F5", { columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  sheet.getRange("E4").formulas = [["=B5"]];
  assert.throws(() => sheet.dataTables.add("E4:F5", { rowInput: "B2", columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  assert.throws(() => sheet.dataTables.add("E4:H7", { rowInput: "E4", columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  sheet.getRange("F5").formulas = [["=1+1"]];
  assert.throws(() => sheet.dataTables.add("E4:H7", { rowInput: "B2", columnInput: "B3" }), (error) => error.code === "invalid_data_table");
  sheet.getRange("F5").clear({ applyTo: "contents" });
  sheet.dataTables.add("E4:H7", { rowInput: "B2", columnInput: "B3" });
  assert.throws(() => sheet.dataTables.add("F5:I8", { rowInput: "B2", columnInput: "B3" }), (error) => error.code === "overlapping_data_table");
});

test("Workbook evaluates common financial formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A7").formulas = [
    ["=NPV(10%,100,100,100)"],
    ["=PMT(10%,3,1000)"],
    ["=FV(10%,3,-100)"],
    ["=PV(10%,3,-100)"],
    ["=PMT(10%,3,1000,0,1)"],
    ["=PMT(0,3,900)"],
    ["=FV(0,3,-100)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A7").values.flat();
  assert.ok(Math.abs(values[0] - 248.685199098) < 1e-8);
  assert.ok(Math.abs(values[1] + 402.1148036) < 1e-7);
  assert.ok(Math.abs(values[2] - 331) < 1e-9);
  assert.ok(Math.abs(values[3] - 248.685199098) < 1e-8);
  assert.ok(Math.abs(values[4] + 365.5589124) < 1e-7);
  assert.equal(values[5], -300);
  assert.equal(values[6], 300);
});

test("Workbook evaluates MIRR with separate financing and reinvestment rates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A6").values = [[-120000], [39000], [30000], [21000], [37000], [46000]];
  sheet.getRange("B1:B2").values = [[0.1], [0.12]];
  sheet.getRange("C1:C2").formulas = [["=MIRR(A1:A6,B1,B2)"], ["=MIRR(B1:B2,0.1,0.12)"]];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 1);
  assert.equal(result.unsupported, 1);
  assert.ok(Math.abs(sheet.getRange("C1").values[0][0] - 0.13) < 0.005);
});

test("Workbook evaluates RATE with end-of-period and beginning-of-period payments", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A4").formulas = [
    ["=RATE(48,-200,8000)"],
    ["=RATE(48,-200,8000,0,1,0.1)"],
    ["=RATE(3,-300,900,0,0,0)"],
    ["=RATE(48,-200,8000)*12"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A4").values.flat();
  assert.ok(Math.abs(values[0] - 0.007701472488) < 1e-7);
  assert.ok(Math.abs(values[1] - 0.008052981924) < 1e-7);
  assert.ok(Math.abs(values[2]) < 1e-7);
  assert.ok(Math.abs(values[3] - 0.092417669859) < 1e-6);
});

test("Workbook evaluates NPER and RRI financial formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A5").formulas = [
    ["=NPER(0.12/12,-100,-1000,10000,1)"],
    ["=NPER(0.12/12,-100,-1000)"],
    ["=RRI(96,10000,11000)"],
    ["=NPER(0.1,-100,1000,0,2)"],
    ["=RRI(0,10000,11000)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 2);
  const values = sheet.getRange("A1:A3").values.flat();
  assert.ok(Math.abs(values[0] - 59.6738657) < 1e-6);
  assert.ok(Math.abs(values[1] + 9.57859404) < 1e-6);
  assert.ok(Math.abs(values[2] - 0.0009933) < 1e-7);
});

test("Workbook evaluates IPMT and PPMT across annuity periods", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Amortization");
  sheet.getRange("A1:A8").formulas = [
    ["=IPMT(10%/12,1,36,8000)"],
    ["=IPMT(10%,3,3,8000)"],
    ["=PPMT(10%/12,1,24,2000)"],
    ["=IPMT(0,2,3,900)"],
    ["=PPMT(0,2,3,900)"],
    ["=PPMT(10%,1,3,1000,0,1)-PMT(10%,3,1000,0,1)"],
    ["=IPMT(10%,0,3,1000)"],
    ["=PPMT(10%,2.5,3,1000)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 6);
  assert.equal(result.unsupported, 2);
  const values = sheet.getRange("A1:A6").values.flat();
  assert.ok(Math.abs(values[0] + 66.666666667) < 1e-7);
  assert.ok(Math.abs(values[1] + 292.454) < 0.01);
  assert.ok(Math.abs(values[2] + 75.62) < 0.01);
  assert.equal(values[3], 0);
  assert.equal(values[4], -300);
  assert.ok(Math.abs(values[5]) < 1e-8);
});

test("Workbook evaluates periodic and dated internal rates of return", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A5").values = [[-10000], [2750], [4250], [3250], [2750]];
  sheet.getRange("B1:B5").formulas = [
    ["=DATE(2008,1,1)"],
    ["=DATE(2008,3,1)"],
    ["=DATE(2008,10,30)"],
    ["=DATE(2009,2,15)"],
    ["=DATE(2009,4,1)"],
  ];
  sheet.getRange("C1:C3").formulas = [
    ["=IRR(A1:A5)"],
    ["=XIRR(A1:A5,B1:B5)"],
    ["=XNPV(0.09,A1:A5,B1:B5)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("C1:C3").values.flat();
  assert.ok(Math.abs(values[0] - 0.115412783) < 1e-7);
  assert.ok(Math.abs(values[1] - 0.373362535) < 1e-7);
  assert.ok(Math.abs(values[2] - 2086.65) < 0.01);
});

test("Workbook reports IRR family inputs without a solution or matching date dimensions as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A2").values = [[1], [2]];
  sheet.getRange("B1:B2").formulas = [["=DATE(2026,1,1)"], ["=DATE(2026,2,1)"]];
  sheet.getRange("C1:C2").formulas = [
    ["=IRR(A1:A2)"],
    ["=XNPV(0.1,A1:A2,B1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 2);
});

test("Workbook evaluates Excel exponent and percent precedence", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A4").formulas = [["=-2^2"], ["=2^3^2"], ["=10%^2"], ["=2^-2"]];
  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A4").values.flat();
  assert.deepEqual([values[0], values[1], values[3]], [-4, 512, 0.25]);
  assert.ok(Math.abs(values[2] - 0.01) < 1e-12);
});

test("Workbook retains imported cached values when a formula is unsupported", () => {
  const workbook = new Workbook([{ name: "Summary", rows: [[42]], formulas: [["=UNSUPPORTED(1)"]] }]);
  const result = workbook.recalculate();

  assert.equal(result.unsupported, 1);
  assert.deepEqual(workbook.worksheets.getItem("Summary").getRange("A1").values, [[42]]);
});

test("Workbook evaluates quoted and unquoted cross-sheet cell and range references", () => {
  const workbook = Workbook.create();
  const inputs = workbook.worksheets.add("Input Data");
  inputs.getRange("A1:A2").values = [[4], [6]];
  const summary = workbook.worksheets.add("Summary");
  summary.getRange("A1:A2").formulas = [["='Input Data'!A1+2"], ["=SUM('Input Data'!A1:A2)"]];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 2);
  assert.deepEqual(summary.getRange("A1:A2").values, [[6], [10]]);
});

test("Workbook rejects malformed rich metadata", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  assert.throws(
    () => {
      sheet.getRange("A1").format = { fill: "not-a-color" };
    },
    (error) => error.code === "invalid_format",
  );
  assert.throws(
    () => sheet.tables.add({ name: "Broken", range: "A0:B2" }),
    (error) => error.code === "invalid_range",
  );
});

test("Workbook writes list and numeric data validation rules through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-sdk-"));
  const output = join(directory, "validation.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  sheet.getRange("A1:A2").values = [["Status"], ["Ready"]];
  sheet.dataValidations.add({ range: "A2:A20", rule: { type: "list", values: ["Ready", "Blocked"] } });
  sheet.getRange("B2:B10").dataValidation = { rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 } };
  sheet.dataValidations.add({ range: "C2:C20", rule: { type: "list", formula1: "=$D$1:$D$2" } });

  assert.equal(sheet.dataValidations.items.length, 3);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items, [
    { range: "A2:A20", rule: { type: "list", values: ["Ready", "Blocked"] }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
    { range: "B2:B10", rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
    { range: "C2:C20", rule: { type: "list", formula1: "=$D$1:$D$2" }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
  ]);
  imported.worksheets.getItem("Inputs").getRange("C1").values = [["Edited"]];
  const resavedPath = join(directory, "validation-resaved.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(resavedPath);
  const resaved = await SpreadsheetFile.importXlsx(resavedPath);
  assert.equal(resaved.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.equal(resaved.worksheets.getItem("Inputs").dataValidations.items.length, 3);
});

test("Workbook accepts and round trips date, time, text length, and custom-formula validation rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-types-"));
  const output = join(directory, "validation-types.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const definitions = [
    { range: "A2:A10", rule: { type: "date", operator: "between", formula1: "=DATE(2026,1,1)", formula2: "=DATE(2026,12,31)" } },
    { range: "B2:B10", rule: { type: "time", operator: "lessThanOrEqual", formula1: "=TIME(17,0,0)" } },
    { range: "C2:C10", rule: { type: "textLength", operator: "between", formula1: 2, formula2: 24 } },
    { range: "D2:D10", rule: { type: "custom", formula1: "=COUNTIF($D$2:$D$10,D2)=1" } },
  ];
  for (const definition of definitions) sheet.dataValidations.add(definition);

  assert.deepEqual(sheet.dataValidations.items.map((item) => item.rule.type), ["date", "time", "textLength", "custom"]);
  assert.throws(
    () => sheet.dataValidations.add({ range: "E1", rule: { type: "textLength", operator: "between", formula1: 1.5, formula2: 2 } }),
    (error) => error.code === "invalid_data_validation",
  );
  assert.throws(
    () => sheet.dataValidations.add({ range: "E1", rule: { type: "textLength", operator: "greaterThan", formula1: -1 } }),
    (error) => error.code === "invalid_data_validation",
  );
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items.map(({ range, rule }) => ({ range, type: rule.type })), [
    { range: "A2:A10", type: "date" },
    { range: "B2:B10", type: "time" },
    { range: "C2:C10", type: "textLength" },
    { range: "D2:D10", type: "custom" },
  ]);
});

test("Workbook preserves validated data-validation prompts and error messages", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-prompts-"));
  const output = join(directory, "validation-prompts.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const added = sheet.dataValidations.add({
    range: "A2:A20",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 },
    inputTitle: "Enter a score",
    inputMessage: "Choose a whole number from 1 through 5 & retry.",
    errorTitle: "Invalid score",
    errorMessage: "The score must be from 1 through 5.",
    errorStyle: "warning",
    showInputMessage: true,
    showErrorAlert: true,
    ignoreBlank: false,
  });

  assert.deepEqual(added, sheet.dataValidations.items[0]);
  assert.equal(added.inputTitle, "Enter a score");
  assert.equal(added.errorStyle, "warning");
  assert.equal(added.ignoreBlank, false);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items[0], added);
  assert.throws(
    () => sheet.dataValidations.add({ range: "B2", rule: { type: "list", values: ["x"] }, errorMessage: "x".repeat(256) }),
    (error) => error.code === "invalid_data_validation",
  );
});

test("Workbook preserves a hidden in-cell dropdown on list validation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-dropdown-"));
  const output = join(directory, "validation-dropdown.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const added = sheet.dataValidations.add({
    range: "A2:A20",
    rule: { type: "list", values: ["Ready", "Blocked"] },
    showDropdown: false,
  });

  assert.equal(added.showDropdown, false);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.equal(imported.worksheets.getItem("Inputs").dataValidations.items[0].showDropdown, false);
});

test("Workbook writes numeric conditional formatting rules through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-sdk-"));
  const output = join(directory, "conditional.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").values = [[1], [2], [3]];
  sheet.getRange("A1:A3").conditionalFormats.add("cellIs", {
    operator: "greaterThanOrEqual",
    formula: 2,
    format: {
      fill: "#D9EAD3",
      font: { bold: true, color: "#38761D" },
      borders: { bottom: { style: "thin", color: "#123456" } },
      numberFormat: "0.00",
    },
  });
  sheet.getRange("A1:A3").conditionalFormats.add("cellIs", {
    operator: "between", formula: 2, formula2: 3, format: { font: { italic: true } },
  });

  assert.equal(sheet.getRange("A1:A3").conditionalFormats.items.length, 2);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").getRange("A1:A3").conditionalFormats.items, [
    {
      range: "A1:A3", ruleType: "cellIs", operator: "greaterThanOrEqual", formula: 2,
      format: { font: { bold: true, color: "#38761D" }, fill: "#D9EAD3", borders: { bottom: { style: "thin", color: "#123456" } }, numberFormat: "0.00" },
    },
    { range: "A1:A3", ruleType: "cellIs", operator: "between", formula: 2, formula2: 3, format: { font: { italic: true } } },
  ]);
  imported.worksheets.getItem("Summary").getRange("B1").values = [["Edited"]];
  const resavedPath = join(directory, "conditional-resaved.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(resavedPath);
  const resaved = await SpreadsheetFile.importXlsx(resavedPath);
  assert.equal(resaved.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.equal(resaved.worksheets.getItem("Summary").getRange("A1:A3").conditionalFormats.items.length, 2);
});

test("Workbook writes data bar conditional formatting rules through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-data-bar-sdk-"));
  const output = join(directory, "conditional-data-bar.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").values = [[1], [2], [3]];
  const rule = sheet.getRange("A1:A3").conditionalFormats.add("dataBar", {
    color: "#638EC6",
    showValue: false,
  });

  assert.equal(rule.ruleType, "dataBar");
  assert.equal(sheet.getRange("A1:A3").conditionalFormats.items[0].showValue, false);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").conditionalFormattings.items, [
    { range: "A1:A3", ruleType: "dataBar", color: "#638EC6", showValue: false, gradient: true, thresholds: [{ type: "min" }, { type: "max" }] },
  ]);
});

test("Workbook imports and re-exports color-scale, data-bar, and icon-set conditional formats", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-visual-import-sdk-"));
  const output = join(directory, "conditional-visuals.xlsx");
  const resavedPath = join(directory, "conditional-visuals-resaved.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:C3").values = [[1, 1, 1], [2, 2, 2], [3, 3, 3]];
  sheet.getRange("A1:A3").conditionalFormats.add("colorScale", {
    colors: ["#F8696B", "#63BE7B"], thresholds: ["min", "max"],
  });
  sheet.getRange("B1:B3").conditionalFormats.add("dataBar", {
    color: "#638EC6", showValue: false, gradient: false, thresholds: ["min", { type: "num", value: 3 }],
  });
  sheet.getRange("C1:C3").conditionalFormats.add("iconSet", {
    iconSet: "3TrafficLights1", showValue: false, reverse: true,
    thresholds: ["min", { type: "percent", value: 50 }, "max"],
  });
  const expected = [
    { range: "A1:A3", ruleType: "colorScale", colors: ["#F8696B", "#63BE7B"], thresholds: [{ type: "min" }, { type: "max" }] },
    { range: "B1:B3", ruleType: "dataBar", color: "#638EC6", showValue: false, gradient: false, thresholds: [{ type: "min" }, { type: "num", value: 3 }] },
    { range: "C1:C3", ruleType: "iconSet", iconSet: "3TrafficLights1", showValue: false, reverse: true, thresholds: [{ type: "percent", value: 0 }, { type: "percent", value: 50 }, { type: "percent", value: 0 }] },
  ];

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);

  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").conditionalFormattings.items, expected);
  await SpreadsheetFile.exportXlsx(imported).save(resavedPath);
  const reopened = await SpreadsheetFile.importXlsx(resavedPath);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(reopened.worksheets.getItem("Summary").conditionalFormattings.items, expected);
});

test("Workbook writes three-color scale conditional formatting rules", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const rule = sheet.getRange("B2:B20").conditionalFormats.add("colorScale", {
    minColor: "#F8696B",
    midColor: "#FFEB84",
    maxColor: "#63BE7B",
  });

  assert.deepEqual(rule, {
    range: "B2:B20",
    ruleType: "colorScale",
    minColor: "#F8696B",
    midColor: "#FFEB84",
    maxColor: "#63BE7B",
  });
});

test("Workbook accepts supported conditional format icon sets", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const rule = sheet.getRange("C2:C20").conditionalFormats.add("iconSet", {
    iconType: "threeTrafficLights",
    iconOnly: true,
  });

  assert.deepEqual(rule, {
    range: "C2:C20",
    ruleType: "iconSet",
    iconType: "threeTrafficLights",
    iconOnly: true,
  });
});

test("Workbook writes formula-based conditional formatting rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-formula-sdk-"));
  const output = join(directory, "conditional-formula.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B4").values = [["Name", "Amount"], ["A", 10], ["B", 20], ["C", 30]];
  const rule = sheet.getRange("A2:B4").conditionalFormats.addCustom("=$B2>=20", {
    fill: "#D9EAD3",
    font: { bold: true },
  });

  assert.equal(rule.ruleType, "formula");
  assert.equal(rule.formula, "=$B2>=20");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").getRange("A2:B4").conditionalFormats.items, [
    { range: "A2:B4", ruleType: "formula", formula: "=$B2>=20", format: { font: { bold: true }, fill: "#D9EAD3" } },
  ]);
});

test("Workbook round trips text-matching conditional formatting rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-text-sdk-"));
  const output = join(directory, "conditional-text.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").values = [["North"], ["South"], ["Northeast"]];
  const rule = sheet.getRange("A1:A3").conditionalFormats.add("containsText", {
    text: "north & east",
    format: { fill: "#D9EAD3" },
  });

  assert.equal(rule.ruleType, "containsText");
  assert.equal(rule.text, "north & east");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").getRange("A1:A3").conditionalFormats.items, [
    { range: "A1:A3", ruleType: "containsText", text: "north & east", format: { fill: "#D9EAD3" } },
  ]);
  imported.worksheets.getItem("Summary").getRange("B1").values = [["Updated"]];
  const resavedPath = join(directory, "conditional-text-resaved.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(resavedPath);
  const resaved = await SpreadsheetFile.importXlsx(resavedPath);
  assert.equal(resaved.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
});

test("Workbook round trips duplicate, blank, error, top-ten, and average conditional rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-families-sdk-"));
  const output = join(directory, "conditional-families.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const range = sheet.getRange("A1:A20");
  const configurations = [
    ["duplicateValues", {}],
    ["uniqueValues", {}],
    ["containsBlanks", {}],
    ["notContainsBlanks", {}],
    ["containsErrors", {}],
    ["notContainsErrors", {}],
    ["top10", { rank: 5, percent: true, bottom: true }],
    ["aboveAverage", { aboveAverage: false, equalAverage: true }],
  ];
  for (const [type, options] of configurations) {
    assert.equal(range.conditionalFormats.add(type, options).ruleType, type);
  }
  assert.throws(
    () => range.conditionalFormats.add("top10", { rank: 1001 }),
    (error) => error.code === "invalid_conditional_format",
  );
  assert.equal(range.conditionalFormats.items.length, configurations.length);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  const importedRules = imported.worksheets.getItem("Summary").getRange("A1:A20").conditionalFormats.items;
  assert.deepEqual(importedRules.map((item) => item.ruleType), configurations.map(([type]) => type));
  assert.deepEqual({ rank: importedRules[6].rank, percent: importedRules[6].percent, bottom: importedRules[6].bottom }, { rank: 5, percent: true, bottom: true });
  assert.deepEqual({ aboveAverage: importedRules[7].aboveAverage, equalAverage: importedRules[7].equalAverage, stdDev: importedRules[7].stdDev }, { aboveAverage: false, equalAverage: true, stdDev: 0 });
});

test("Workbook round trips date-relative time-period conditional rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cf-period-sdk-"));
  const output = join(directory, "conditional-period.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").values = [[46000], [46001], [46002]];
  const rule = sheet.getRange("A1:A3").conditionalFormats.add("timePeriod", {
    timePeriod: "thisWeek",
    format: { fill: "#D9EAD3" },
  });

  assert.equal(rule.ruleType, "timePeriod");
  assert.equal(rule.timePeriod, "thisWeek");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "conditional-formatting"), false);
  assert.deepEqual(imported.worksheets.getItem("Summary").getRange("A1:A3").conditionalFormats.items, [
    { range: "A1:A3", ruleType: "timePeriod", timePeriod: "thisWeek", format: { fill: "#D9EAD3" } },
  ]);
});

test("Workbook validates Codex-shaped color-scale, data-bar, and icon-set options", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const range = sheet.getRange("A1:A10");
  const scale = range.conditionalFormats.add("colorScale", {
    colors: ["#F8696B", "#63BE7B"],
    thresholds: ["min", { type: "percentile", value: 90 }],
  });
  const bar = range.conditionalFormats.add("dataBar", {
    color: "#638EC6",
    gradient: false,
    thresholds: ["min", { type: "num", value: 25 }],
  });
  const icons = range.conditionalFormats.add("iconSet", {
    iconSet: "3TrafficLights1",
    showValue: false,
    reverse: true,
  });

  assert.equal(scale.colors.length, 2);
  assert.equal(scale.thresholds[1].value, 90);
  assert.equal(bar.gradient, false);
  assert.equal(bar.thresholds[1].value, 25);
  assert.equal(icons.iconSet, "3TrafficLights1");
  assert.equal(icons.reverse, true);
  assert.throws(
    () => range.conditionalFormats.add("colorScale", { colors: ["#FFFFFF"], thresholds: ["min"] }),
    (error) => error.code === "invalid_conditional_format",
  );
});

test("Workbook writes worksheet images and cell notes through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-drawing-sdk-"));
  const output = join(directory, "drawing.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["Result"]];
  sheet.images.add({
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=",
    anchor: { from: { row: 1, col: 1 }, extent: { widthPx: 32, heightPx: 24 } },
  });
  workbook.notes.add({
    target: { cell: { sheetName: "Summary", address: "A1" } },
    authorId: "Analyst",
    body: { plainText: "Imported from the local source file." },
  });

  assert.equal(sheet.images.items.length, 1);
  assert.equal(workbook.notes.items.length, 1);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
});

test("worksheet images validate cell offsets as non-negative pixel integers", () => {
  const sheet = Workbook.create().worksheets.add("Summary");
  const dataUrl = "data:image/png;base64,AAAA";
  assert.throws(
    () => sheet.images.add({ dataUrl, anchor: { from: { row: 0, col: 0, rowOffsetPx: -1 }, extent: { widthPx: 1, heightPx: 1 } } }),
    (error) => error.code === "invalid_image",
  );
  assert.throws(
    () => sheet.images.add({ dataUrl, anchor: { from: { row: 0, col: 0, colOffsetPx: 1.5 }, extent: { widthPx: 1, heightPx: 1 } } }),
    (error) => error.code === "invalid_image",
  );
});

test("imported PNG images survive cell edits and an export round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-image-round-trip-"));
  const source = join(directory, "source.xlsx");
  const roundTrip = join(directory, "round-trip.xlsx");
  const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=";
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["Before"]];
  sheet.images.add({ dataUrl, anchor: { from: { row: 1, col: 1, rowOffsetPx: 5, colOffsetPx: 7 }, extent: { widthPx: 32, heightPx: 24 } } });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  const importedSheet = imported.worksheets.getItem("Summary");
  assert.deepEqual(importedSheet.images.items, [
    { dataUrl, anchor: { from: { row: 1, col: 1, rowOffsetPx: 5, colOffsetPx: 7 }, extent: { widthPx: 32, heightPx: 24 } } },
  ]);
  assert.equal(imported.lossyFeatures.some((feature) => ["images", "drawings"].includes(feature.id)), false);
  importedSheet.getRange("A1").values = [["After"]];
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);

  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.deepEqual(reopened.worksheets.getItem("Summary").images.items, importedSheet.images.items);
  assert.equal(reopened.worksheets.getItem("Summary").getRange("A1").values[0][0], "After");
});

test("Workbook writes native textbox shapes with cell anchors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-shapes-"));
  const output = join(directory, "shapes.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.shapes.add({ type: "textbox", cell: "C3", text: "Quarterly summary", width: 240, height: 90, altText: "Quarterly summary note" });

  assert.deepEqual(sheet.shapes.items, [{ type: "textbox", cell: "C3", text: "Quarterly summary", width: 240, height: 90, altText: "Quarterly summary note" }]);
  assert.equal((await workbook.inspect()).sheets[0].shapes, 1);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "drawings"), false);
});

test("Workbook writes Codex preset shapes with anchored fill and line styles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-codex-shapes-"));
  const output = join(directory, "codex-shapes.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Shapes");
  const shape = sheet.shapes.add({
    geometry: "rect",
    anchor: { from: { row: 2, col: 3 }, extent: { widthPx: 260, heightPx: 140 } },
    fill: "#156082",
    line: { style: "dashed", fill: "#0F9ED5", width: 1 },
    text: "Summary",
    altText: "Summary shape",
  });

  assert.equal(shape.geometry, "rect");
  assert.deepEqual(shape.anchor, { from: { row: 2, col: 3, rowOffsetPx: 0, colOffsetPx: 0 }, extent: { widthPx: 260, heightPx: 140 } });
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const archive = await JSZip.loadAsync(await readFile(output));
  const drawing = await archive.file("xl/drawings/drawing1.xml").async("string");
  assert.match(drawing, /<a:prstGeom prst="rect"/);
  assert.match(drawing, /<a:solidFill><a:srgbClr val="156082"\/><\/a:solidFill>/);
  assert.match(drawing, /<a:prstDash val="dash"\/>/);
});

test("Workbook writes native sparkline groups for matching row data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-sparklines-"));
  const output = join(directory, "sparklines.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [[1, 3], [5, 2]];
  const group = sheet.sparklineGroups.add({
    type: "line", targetRange: "D1:D2", sourceData: "A1:B2", seriesColor: "#2563EB",
    markersColor: "#00BEEF", highMarkerColor: "#008800", displayHidden: true,
    axisColor: "#FF0000", markers: { high: true, low: true }, axis: { showAxis: true },
  });

  assert.equal(group.type, "line");
  assert.equal(group.displayHidden, true);
  assert.equal(group.axisColor, "#FF0000");
  assert.equal(sheet.sparklineGroups.length, 1);
  assert.equal((await workbook.inspect()).sheets[0].sparklines, 1);
  assert.throws(
    () => sheet.sparklineGroups.add({ type: "line", targetRange: "F1:F2", sourceData: "A1:B3" }),
    (error) => error.code === "invalid_sparkline",
  );
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.ok(imported.lossyFeatures.some((feature) => feature.id === "extension-parts"));
});

test("Sparkline group handles retain property edits after creation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const group = sheet.sparklineGroups.add({ targetRange: "D1", sourceData: "A1:B1" });

  group.seriesColor = "#008800";
  group.markers = { high: true };
  group.axis = { showAxis: true };

  assert.deepEqual(sheet.sparklineGroups.items[0], {
    type: "line",
    targetRange: "D1",
    sourceData: "A1:B1",
    seriesColor: "#008800",
    markers: { high: true },
    axis: { showAxis: true },
  });
});

test("worksheet exposes Codex aliases for sparklines and conditional formatting", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B1").values = [[1, 2]];

  const group = sheet.sparklines.add({ type: "line", targetRange: "C1", sourceData: "A1:B1" });
  assert.equal(group.type, "line");
  assert.equal(sheet.sparklineGroups.length, 1);

  sheet.getRange("A1:A2").conditionalFormats.add("containsText", { text: "flag" });
  sheet.getRange("B1:B2").conditionalFormats.add("containsText", { text: "review" });
  assert.equal(sheet.conditionalFormattings.items.length, 2);
  sheet.getRange("A1:A2").conditionalFormats.deleteAll();
  assert.deepEqual(sheet.conditionalFormattings.items.map((rule) => rule.range), ["B1:B2"]);
  sheet.conditionalFormattings.deleteAll();
  assert.equal(sheet.conditionalFormats.items.length, 0);
});

test("worksheet deleteAllDrawings removes charts, shapes, and images without changing cells", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Month", "Sales"], ["Jan", 10]];
  sheet.charts.add({ type: "line", position: "D1:G10", series: [{ categories: "A2:A2", values: "B2:B2" }] });
  sheet.shapes.add({ type: "textbox", cell: "D12", text: "Note" });
  sheet.images.add({
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nZsAAAAASUVORK5CYII=",
    anchor: { from: { row: 0, col: 7 }, extent: { widthPx: 12, heightPx: 12 } },
  });
  sheet.sparklineGroups.add({ type: "line", targetRange: "D2", sourceData: "A2:B2" });

  sheet.deleteAllDrawings();

  assert.deepEqual(sheet.charts.items, []);
  assert.deepEqual(sheet.shapes.items, []);
  assert.deepEqual(sheet.images.items, []);
  assert.equal(sheet.sparklineGroups.length, 1);
  assert.deepEqual(sheet.getRange("A1:B2").values, [["Month", "Sales"], ["Jan", 10]]);
});

test("Workbook evaluates and round-trips one-variable row and column sensitivity tables", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-one-variable-data-table-"));
  const output = join(directory, "one-variable-sensitivity.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Model");
  sheet.getRange("B1").values = [[1]];

  sheet.getRange("A4:A5").formulas = [["=B1*2"], ["=B1+10"]];
  sheet.getRange("B3:D3").values = [[1, 2, 3]];
  sheet.dataTables.add("A3:D5", { rowInput: "B1" });

  sheet.getRange("G3:H3").formulas = [["=B1*3", "=B1+5"]];
  sheet.getRange("F4:F6").values = [[1], [2], [3]];
  sheet.dataTables.add("F3:H6", { columnInput: "B1" });

  const result = workbook.recalculate();
  assert.deepEqual(result.dataTables, { total: 2, evaluated: 12, unsupported: 0 });
  assert.deepEqual(sheet.getRange("B4:D5").values, [[2, 4, 6], [11, 12, 13]]);
  assert.deepEqual(sheet.getRange("G4:H6").values, [[3, 6], [6, 7], [9, 8]]);
  assert.deepEqual(sheet.getRange("B4").formulaInfos, [[{
    type: "dataTable",
    formula: "=TABLE(B1,)",
    outputFormula: "=B1*2",
    anchor: "A3",
    range: "A3:D5",
    rowInput: "B1",
  }]]);
  assert.deepEqual(sheet.getRange("G4").formulaInfos, [[{
    type: "dataTable",
    formula: "=TABLE(,B1)",
    outputFormula: "=B1*3",
    anchor: "F3",
    range: "F3:H6",
    columnInput: "B1",
  }]]);
  assert.equal(sheet.getRange("B1").values[0][0], 1);
  assert.deepEqual(sheet.dataTables.items, [
    { range: "A3:D5", rowInput: "B1" },
    { range: "F3:H6", columnInput: "B1" },
  ]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const importedSheet = imported.worksheets.getItem("Model");
  assert.deepEqual(importedSheet.dataTables.items, sheet.dataTables.items);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-tables"), false);
  importedSheet.getRange("B1").values = [[2]];
  const importedResult = imported.recalculate();
  assert.equal(importedResult.dataTables.evaluated, 12);
  assert.deepEqual(importedSheet.getRange("B4:D5").values, [[2, 4, 6], [11, 12, 13]]);
  assert.deepEqual(importedSheet.getRange("G4:H6").values, [[3, 6], [6, 7], [9, 8]]);
});
