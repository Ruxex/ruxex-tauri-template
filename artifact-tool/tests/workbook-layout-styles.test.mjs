import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SpreadsheetFile, Workbook } from "../src/index.mjs";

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
