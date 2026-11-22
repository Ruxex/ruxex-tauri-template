import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";

import { SpreadsheetFile, Workbook } from "../src/index.mjs";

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
