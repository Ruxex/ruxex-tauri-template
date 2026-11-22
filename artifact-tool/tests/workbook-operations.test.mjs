import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook.fromCSV preserves CSV fields as text by default", () => {
  const workbook = Workbook.fromCSV('Name,Note,Value,Code\r\nAda,"said ""hello"", yes",2.5,00123\r\nGrace,ready,0,00001', {
    sheetName: "Imported",
  });

  assert.deepEqual(workbook.worksheets.getItem("Imported").getUsedRange().values, [
    ["Name", "Note", "Value", "Code"],
    ["Ada", 'said "hello", yes', "2.5", "00123"],
    ["Grace", "ready", "0", "00001"],
  ]);
});

test("Workbook.fromCSV supports explicit type inference", () => {
  const workbook = Workbook.fromCSV("Flag,Amount,Code\nTRUE,2.5,00123", { inferTypes: true });
  assert.deepEqual(workbook.worksheets.getActiveWorksheet().getUsedRange().values, [
    ["Flag", "Amount", "Code"],
    [true, 2.5, "00123"],
  ]);
});

test("Workbook.fromCSV instance method fills only an empty workbook", () => {
  const workbook = Workbook.create();
  const result = workbook.fromCSV("Name,Count\nAda,3", { sheetName: "Imported" });

  assert.equal(result, workbook);
  assert.deepEqual(workbook.worksheets.getItem("Imported").getUsedRange().values, [["Name", "Count"], ["Ada", "3"]]);

  const populated = Workbook.create();
  populated.worksheets.add("Existing");
  assert.throws(
    () => populated.fromCSV("Name,Count\nGrace,4"),
    (error) => error.code === "invalid_csv_target",
  );
  assert.deepEqual(populated.worksheets.items.map((sheet) => sheet.name), ["Existing"]);
});

test("worksheet range helpers select by index, cell, smallest used extent, and item index", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Data");
  sheet.getRange("B2:C3").values = [[1, 2], [3, 4]];

  assert.equal(workbook.worksheets.getItemAt(0), sheet);
  assert.equal(workbook.worksheets.getActiveWorksheet(), sheet);
  assert.deepEqual(sheet.getRangeByIndexes(1, 1, 2, 2).values, [[1, 2], [3, 4]]);
  assert.deepEqual(sheet.getCell(2, 2).values, [[4]]);
  assert.deepEqual(sheet.getUsedRange().values, [[1, 2], [3, 4]]);
  assert.deepEqual(sheet.getUsedRange(true).values, [[1, 2], [3, 4]]);
  assert.deepEqual(sheet.getUsedRange().bounds, {
    start: { row: 1, column: 1 }, end: { row: 2, column: 2 }, rows: 2, columns: 2,
    reference: "B2:C3",
  });
});

test("worksheet used range includes formulas and direct formats, while valuesOnly ignores formats", () => {
  const sheet = Workbook.create().worksheets.add("Data");
  sheet.getRange("C4").formulas = [["=2+3"]];
  sheet.getRange("F7:G8").format = { fill: "#DDEEFF" };

  assert.deepEqual(sheet.getUsedRange().bounds, {
    start: { row: 3, column: 2 }, end: { row: 7, column: 6 }, rows: 5, columns: 5,
    reference: "C4:G8",
  });
  assert.deepEqual(sheet.getUsedRange(true).bounds, {
    start: { row: 3, column: 2 }, end: { row: 3, column: 2 }, rows: 1, columns: 1,
    reference: "C4",
  });
});

test("blank worksheet used range is the top-left cell", () => {
  const sheet = Workbook.create().worksheets.add("Empty");
  assert.equal(sheet.getUsedRange().bounds.reference, "A1");
});

test("range values broadcasts a single-cell matrix across the target range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-range-broadcast-"));
  const output = join(directory, "broadcast.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Data");
  sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];

  sheet.getRange("A1:B2").values = [[7]];
  assert.deepEqual(sheet.getRange("A1:B2").values, [[7, 7], [7, 7]]);

  sheet.getRange("D1:E2").formulas = [["=1"]];
  assert.deepEqual(sheet.getRange("D1:E2").formulas, [["=1", null], [null, null]]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.import(output);
  assert.deepEqual(reopened.worksheets.getItem("Data").getRange("A1:B2").values, [[7, 7], [7, 7]]);
});

test("range values writes only the anchor cell when targeting one merged range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-merged-value-"));
  const output = join(directory, "merged.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Layout");
  const merged = sheet.getRange("A1:C1").merge();

  merged.values = [["Merged title"]];
  assert.deepEqual(merged.values, [["Merged title", null, null]]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.import(output);
  assert.deepEqual(reopened.worksheets.getItem("Layout").getRange("A1:C1").values, [["Merged title", null, null]]);
});

test("ranges merge across rows, unmerge, and expose worksheet merge aliases", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-merge-operations-"));
  const output = join(directory, "merged.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Layout");

  const across = sheet.getRange("A1:C2");
  assert.equal(across.merge(true), across);
  assert.deepEqual(sheet.merges, [{ range: "A1:C1" }, { range: "A2:C2" }]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  assert.deepEqual(imported.worksheets.getItem("Layout").merges, sheet.merges);

  assert.equal(across.unmerge(), across);
  assert.deepEqual(sheet.merges, []);

  sheet.mergeCells("E1:F1");
  assert.deepEqual(sheet.merges, [{ range: "E1:F1" }]);
  sheet.unmergeCells("E1:F1");
  assert.deepEqual(sheet.merges, []);
});

test("range merge rejects overlap without leaving partial merges", () => {
  const sheet = Workbook.create().worksheets.add("Layout");
  sheet.mergeCells("B2:C2");

  assert.throws(() => sheet.getRange("A1:B2").merge(true), (error) => error.code === "invalid_range");
  assert.deepEqual(sheet.merges, [{ range: "B2:C2" }]);
});

test("range borders accept supported side styles and reject invalid styles or colors", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  const range = sheet.getRange("A1:B2");

  range.format = { borders: { top: { style: "thin", color: "#123456" }, bottom: { style: "double" } } };
  assert.deepEqual(range.format.borders, {
    top: { style: "thin", color: "#123456" },
    bottom: { style: "double" },
  });
  assert.throws(() => { range.format = { borders: { top: { style: "hairline" } } }; }, (error) => error.code === "invalid_format");
  assert.throws(() => { range.format = { borders: { left: { style: "thin", color: "red" } } }; }, (error) => error.code === "invalid_format");
});

test("range border numeric weights map to supported Excel border styles and round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-border-weights-"));
  const output = join(directory, "weighted.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1:A2").values = [[1], [2]];
  sheet.getRange("A1").format = {
    borders: {
      top: { weight: 1, color: "#111111" },
      bottom: { weight: 2 },
      left: { weight: -4138 },
      right: { weight: 4 },
    },
  };
  sheet.getRange("A2").format = { borders: { top: { style: "dashed", weight: -4138 } } };

  assert.deepEqual(sheet.getRange("A1").format.borders, {
    top: { style: "hair", color: "#111111" },
    bottom: { style: "thin" },
    left: { style: "medium" },
    right: { style: "thick" },
  });
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.deepEqual(imported.worksheets.getItem("Styled").getRange("A1").format.borders, sheet.getRange("A1").format.borders);
  assert.deepEqual(imported.worksheets.getItem("Styled").getRange("A2").format.borders, { top: { style: "mediumDashed" } });
  assert.throws(() => { sheet.getRange("B1").format = { borders: { top: { weight: 0 } } }; }, (error) => error.code === "invalid_format");
});

test("range border presets create cell-specific XLSX borders", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-border-presets-"));
  const output = join(directory, "bordered.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1:C2").values = [[1, 2, 3], [4, 5, 6]];
  sheet.getRange("A1:C2").format = {
    borders: { preset: "all", style: "thin", color: "#123456" },
  };

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const importedSheet = imported.worksheets.getItem("Styled");
  const borderAt = (cell) => importedSheet.getRange(cell).format.borders;

  assert.deepEqual(borderAt("A1"), {
    top: { style: "thin", color: "#123456" },
    bottom: { style: "thin", color: "#123456" },
    left: { style: "thin", color: "#123456" },
    right: { style: "thin", color: "#123456" },
  });
  assert.deepEqual(borderAt("B1"), {
    top: { style: "thin", color: "#123456" },
    bottom: { style: "thin", color: "#123456" },
    right: { style: "thin", color: "#123456" },
  });
  assert.deepEqual(borderAt("C2"), {
    bottom: { style: "thin", color: "#123456" },
    right: { style: "thin", color: "#123456" },
  });
});

test("range inside borders apply only to internal cell boundaries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-border-inside-"));
  const output = join(directory, "bordered.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];
  sheet.getRange("A1:B2").format = {
    borders: { insideHorizontal: { style: "thin" }, insideVertical: { style: "dashed" } },
  };

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const importedSheet = imported.worksheets.getItem("Styled");

  assert.deepEqual(importedSheet.getRange("A1").format.borders, {
    bottom: { style: "thin" },
    right: { style: "dashed" },
  });
  assert.deepEqual(importedSheet.getRange("B1").format.borders, { bottom: { style: "thin" } });
  assert.deepEqual(importedSheet.getRange("A2").format.borders, { right: { style: "dashed" } });
  assert.equal(importedSheet.getRange("B2").format.borders, undefined);
});

test("range border presets distinguish outside, inside, double-bottom, and none", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-border-presets-all-"));
  const output = join(directory, "bordered.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1:J2").values = [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]];
  sheet.getRange("A1:B2").format = { borders: { preset: "outside", style: "thin" } };
  sheet.getRange("C1:D2").format = { borders: { preset: "inside", style: "dashed" } };
  sheet.getRange("E1:F2").format = { borders: { preset: "doubleBottom", style: "thin" } };
  sheet.getRange("G1:H2").format = { borders: { preset: "none" } };
  sheet.getRange("I1:J2").format = { borders: { preset: "outside" } };

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const importedSheet = imported.worksheets.getItem("Styled");
  const borderAt = (cell) => importedSheet.getRange(cell).format.borders;

  assert.deepEqual(borderAt("A1"), { top: { style: "thin" }, left: { style: "thin" } });
  assert.deepEqual(borderAt("B2"), { bottom: { style: "thin" }, right: { style: "thin" } });
  assert.deepEqual(borderAt("C1"), { bottom: { style: "dashed" }, right: { style: "dashed" } });
  assert.equal(borderAt("D2"), undefined);
  assert.deepEqual(borderAt("E2"), { bottom: { style: "double" } });
  assert.equal(borderAt("G1"), undefined);
  assert.deepEqual(borderAt("I1"), { top: { style: "thin" }, left: { style: "thin" } });
});

test("range setNumberFormat updates only the number format and validates its input", () => {
  const workbook = Workbook.create();
  const range = workbook.worksheets.add("Styled").getRange("A1:A2");
  range.format = { fill: "#DDEEFF", font: { bold: true } };

  range.setNumberFormat("yyyy-mm-dd");

  assert.equal(range.format.numberFormat, "yyyy-mm-dd");
  assert.equal(range.format.fill, "#DDEEFF");
  assert.deepEqual(range.format.font, { bold: true });
  assert.throws(() => range.setNumberFormat(12), (error) => error.code === "invalid_format");
});

test("range font.name follows the Codex API and round trips through XLSX", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-font-name-"));
  const output = join(directory, "font-name.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  const range = sheet.getRange("A1");
  range.values = [["Font"]];

  range.format.font = { name: "Arial", size: 11 };

  assert.equal(range.format.font.name, "Arial");
  assert.equal(range.format.font.family, "Arial");
  assert.throws(
    () => { range.format.font = { name: "Arial", family: "Calibri" }; },
    (error) => error.code === "invalid_format",
  );
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const importedFont = imported.worksheets.getItem("Styled").getRange("A1").format.font;
  assert.equal(importedFont.name, "Arial");
  assert.equal(importedFont.family, "Arial");
});

test("clear formats removes styles only from the selected part of a larger formatted range", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-clear-partial-formats-"));
  const output = join(directory, "cleared.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Styled");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("A1:C3").format = {
    fill: "#DDEEFF",
    font: { bold: true },
    borders: { preset: "all", style: "thin" },
  };
  sheet.getRange("B2").format = { numberFormat: "0.00" };
  sheet.getRange("B2").clear({ applyTo: "formats" });

  const beforeExport = await workbook.inspect({ kind: "computedStyle", sheetName: "Styled", range: "A2:C2" });
  assert.deepEqual(beforeExport.results.map(({ style }) => style.fill ?? null), ["#DDEEFF", null, "#DDEEFF"]);
  assert.deepEqual(beforeExport.results.map(({ style }) => style.font?.bold ?? false), [true, false, true]);
  assert.equal(beforeExport.results[1].style.numberFormat, undefined);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const afterExport = await imported.inspect({ kind: "computedStyle", sheetName: "Styled", range: "A2:C2" });
  assert.deepEqual(afterExport.results.map(({ style }) => style.fill ?? null), ["#DDEEFF", null, "#DDEEFF"]);
  assert.deepEqual(afterExport.results.map(({ style }) => style.font?.bold ?? false), [true, false, true]);
  assert.equal(afterExport.results[1].style.numberFormat, undefined);
  assert.deepEqual(afterExport.results.map(({ style }) => style.borders ?? null), [
    { left: { style: "thin" }, right: { style: "thin" }, bottom: { style: "thin" } },
    null,
    { right: { style: "thin" }, bottom: { style: "thin" } },
  ]);
  assert.deepEqual(sheet.getRange("A1:C3").values, [[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
});

test("range numberFormat accepts per-cell matrices and preserves other formats through XLSX", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-number-format-matrix-"));
  const output = join(directory, "formats.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Formats");
  sheet.getRange("A1:B2").values = [[1, 15.25], [2.5, "ID-03"]];
  const range = sheet.getRange("A1:B2");
  range.format = { fill: "#DDEEFF", font: { bold: true } };
  range.format.numberFormat = [["0", "$0.00"], ["0.0", "@"]];

  assert.deepEqual(range.format.numberFormat, [["0", "$0.00"], ["0.0", "@"]]);
  assert.equal(range.format.fill, "#DDEEFF");
  range.format.fill = "#CCDDEE";
  assert.equal(range.format.fill, "#CCDDEE");
  assert.throws(() => { range.format.numberFormat = [["0"], ["0.00"]]; }, (error) => error.code === "invalid_format");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedRange = reopened.worksheets.getItem("Formats").getRange("A1:B2");
  assert.deepEqual(reopenedRange.format.numberFormat, [["0", "$0.00"], ["0.0", "@"]]);
  assert.deepEqual(["A1", "B1", "A2", "B2"].map((address) => reopened.worksheets.getItem("Formats").getRange(address).format.fill), [
    "#CCDDEE", "#CCDDEE", "#CCDDEE", "#CCDDEE",
  ]);
});

test("ranges resize, offset, select rows and columns, copy, fill, and clear contents", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Data");
  sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];

  const source = sheet.getRange("A1:B1");
  assert.deepEqual(sheet.getRange("A1:B2").getRow(1).values, [[3, 4]]);
  assert.deepEqual(sheet.getRange("A1:B2").getColumn(1).values, [[2], [4]]);
  source.copyTo(sheet.getRange("A2:B2"), "values");
  assert.deepEqual(sheet.getRange("A2:B2").values, [[1, 2]]);
  assert.deepEqual(source.offset(1, 0).resize(1, 2).values, [[1, 2]]);

  sheet.getRange("A1:B2").clear({ applyTo: "contents" });
  assert.deepEqual(sheet.getRange("A1:B2").values, [[null, null], [null, null]]);
});

test("copyFrom all copies effective source formats from overlapping and cell-level styles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-copy-effective-formats-"));
  const output = join(directory, "copied.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Copy");
  sheet.getRange("A1:C2").values = [[1, 2, 3], [4, 5, 6]];
  sheet.getRange("A1:C2").format = { fill: "#DDEEFF", borders: { preset: "all", style: "thin" } };
  sheet.getRange("B1").format = { numberFormat: "0.00" };

  sheet.getRange("B1:B2").copyTo(sheet.getRange("D1:D2"), "all");

  const beforeExport = await workbook.inspect({ kind: "computedStyle", sheetName: "Copy", range: "D1:D2" });
  assert.deepEqual(beforeExport.results.map(({ style }) => style.fill), ["#DDEEFF", "#DDEEFF"]);
  assert.deepEqual(beforeExport.results.map(({ style }) => style.numberFormat ?? null), ["0.00", null]);
  assert.deepEqual(beforeExport.results.map(({ style }) => style.borders), [
    { top: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } },
    { bottom: { style: "thin" }, right: { style: "thin" } },
  ]);
  assert.deepEqual(sheet.getRange("D1:D2").values, [[2], [5]]);

  sheet.getRange("F1:F2").format = { fill: "#FF0000" };
  sheet.getRange("E1:E2").copyTo(sheet.getRange("F1:F2"), "all");
  const clearedDestination = await workbook.inspect({ kind: "computedStyle", sheetName: "Copy", range: "F1:F2" });
  assert.deepEqual(clearedDestination.results.map(({ style }) => style.fill ?? null), [null, null]);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.import(output);
  const afterExport = await imported.inspect({ kind: "computedStyle", sheetName: "Copy", range: "D1:D2" });
  assert.deepEqual(afterExport.results.map(({ style }) => style.fill), ["#DDEEFF", "#DDEEFF"]);
  assert.deepEqual(afterExport.results.map(({ style }) => style.numberFormat ?? null), ["0.00", null]);
  assert.deepEqual(afterExport.results.map(({ style }) => style.borders), [
    { top: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } },
    { bottom: { style: "thin" }, right: { style: "thin" } },
  ]);

});

test("range sort reorders rows stably, leaves headers fixed, and relocates relative formulas", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Sortable");
  sheet.getRange("A1:C5").values = [
    ["ID", "Name", "Score"],
    [2, "Zed", null],
    [1, "Amy", null],
    [1, "Bea", null],
    [3, "Cal", null],
  ];
  sheet.getRange("C2:C5").formulas = [["=A2*10"], ["=A3*10"], ["=A4*10"], ["=A5*10"]];

  const sorted = sheet.getRange("A1:C5").sort({ key: 0, ascending: true, hasHeaders: true });
  assert.equal(sorted.bounds.reference, "A1:C5");
  assert.deepEqual(sheet.getRange("A1:C5").values, [
    ["ID", "Name", "Score"],
    [1, "Amy", 10],
    [1, "Bea", 10],
    [2, "Zed", 20],
    [3, "Cal", 30],
  ]);
  assert.deepEqual(sheet.getRange("C2:C5").formulas, [["=A2*10"], ["=A3*10"], ["=A4*10"], ["=A5*10"]]);
  assert.throws(() => sheet.getRange("A1:C5").sort({ key: 3 }), (error) => error.code === "invalid_sort_options");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-sort-roundtrip-"));
  const output = join(directory, "sorted.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.deepEqual(reopened.worksheets.getItem("Sortable").getRange("A1:C5").values, sheet.getRange("A1:C5").values);
  assert.deepEqual(reopened.worksheets.getItem("Sortable").getRange("C2:C5").formulas, sheet.getRange("C2:C5").formulas);
  assert.throws(() => sheet.getRange("A1:C5").sort(null), (error) => error.code === "invalid_sort_options");
  sheet.getRange("E1").formulas = [["=SEQUENCE(2)"]];
  assert.throws(() => sheet.getRange("E1:E2").sort(), (error) => error.code === "invalid_sort_range");
  sheet.getRange("G1:H1").merge();
  assert.throws(() => sheet.getRange("G1:H2").sort(), (error) => error.code === "invalid_sort_range");
});

test("range sort moves direct cell formats with sorted rows and preserves them through XLSX", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("FormattedSort");
  sheet.getRange("A1:C4").values = [
    ["ID", "Name", "Value"],
    [3, "Cedar", 30],
    [1, "Ash", 10],
    [2, "Birch", 20],
  ];
  sheet.getRange("A2:C2").format = { fill: "#F4CCCC" };
  sheet.getRange("A3:C3").format = { fill: "#D9EAD3" };
  sheet.getRange("B2").format = { numberFormat: "$0.00" };

  sheet.getRange("A1:C4").sort({ key: 0, hasHeaders: true });

  assert.deepEqual(sheet.getRange("A1:C4").values, [
    ["ID", "Name", "Value"],
    [1, "Ash", 10],
    [2, "Birch", 20],
    [3, "Cedar", 30],
  ]);
  assert.equal(sheet.getRange("A2").format.fill, "#D9EAD3");
  assert.equal(sheet.getRange("A3").format.fill, undefined);
  assert.equal(sheet.getRange("A4").format.fill, "#F4CCCC");
  assert.equal(sheet.getRange("B4").format.numberFormat, "$0.00");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-sort-format-roundtrip-"));
  const output = join(directory, "sorted.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSheet = reopened.worksheets.getItem("FormattedSort");
  assert.equal(reopenedSheet.getRange("A2").format.fill, "#D9EAD3");
  assert.equal(reopenedSheet.getRange("A4").format.fill, "#F4CCCC");
  assert.equal(reopenedSheet.getRange("B4").format.numberFormat, "$0.00");
});

test("range sort can reorder columns by a row and relocates formulas and formats", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ColumnSort");
  sheet.getRange("A1:D3").values = [
    ["Metric", "West", "East", "North"],
    ["Revenue", 300, 100, 200],
    ["Cost", null, null, null],
  ];
  sheet.getRange("B3:D3").formulas = [["=B2/2", "=C2/2", "=D2/2"]];
  sheet.getRange("B1:B3").format = { fill: "#F4CCCC" };
  sheet.getRange("C1:C3").format = { fill: "#D9EAD3" };
  sheet.getRange("D1:D3").format = { fill: "#CFE2F3" };

  sheet.getRange("A1:D3").sort({ key: 1, ascending: true, hasHeaders: true, orientation: "columns" });

  assert.deepEqual(sheet.getRange("A1:D3").values, [
    ["Metric", "East", "North", "West"],
    ["Revenue", 100, 200, 300],
    ["Cost", 50, 100, 150],
  ]);
  assert.deepEqual(sheet.getRange("B3:D3").formulas, [["=B2/2", "=C2/2", "=D2/2"]]);
  assert.deepEqual(["B1", "C1", "D1"].map((address) => sheet.getRange(address).format.fill), ["#D9EAD3", "#CFE2F3", "#F4CCCC"]);
  assert.throws(() => sheet.getRange("A1:D3").sort({ orientation: "diagonal" }), (error) => error.code === "invalid_sort_options");
  assert.throws(() => sheet.getRange("A1:D3").sort({ key: 3, orientation: "columns" }), (error) => error.code === "invalid_sort_options");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-sort-columns-roundtrip-"));
  const output = join(directory, "sorted.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSheet = reopened.worksheets.getItem("ColumnSort");
  assert.deepEqual(reopenedSheet.getRange("A1:D3").values, sheet.getRange("A1:D3").values);
  assert.deepEqual(reopenedSheet.getRange("B3:D3").formulas, [["=B2/2", "=C2/2", "=D2/2"]]);
  assert.deepEqual(["B1", "C1", "D1"].map((address) => reopenedSheet.getRange(address).format.fill), ["#D9EAD3", "#CFE2F3", "#F4CCCC"]);
});

test("worksheet AutoFilter imports, exports, and retains supported list and custom criteria", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Filterable");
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
  assert.equal(sheet.autoFilter.range, "A1:B5");
  assert.deepEqual(sheet.autoFilter.filters, [
    { column: 0, values: ["East", "West"], includeBlanks: false },
    { column: 1, operator: "greaterThan", value: 200, operator2: "lessThan", value2: 150, logic: "or" },
  ]);

  const directory = await mkdtemp(join(tmpdir(), "ruxex-autofilter-"));
  const output = join(directory, "filtered.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSheet = reopened.worksheets.getItem("Filterable");
  assert.equal(reopenedSheet.autoFilter.range, "A1:B5");
  assert.deepEqual(reopenedSheet.autoFilter.filters, [
    { column: 0, values: ["East", "West"], includeBlanks: false },
    { column: 1, operator: "greaterThan", value: 200, operator2: "lessThan", value2: 150, logic: "or" },
  ]);
  assert.deepEqual([...reopenedSheet._hiddenRows], [2, 4]);
  assert.ok(!reopened.lossyFeatures.some((feature) => feature.id === "worksheet-auto-filters"));
  assert.doesNotThrow(() => reopened.assertExportSafe());
  const roundTrip = join(directory, "round-trip.xlsx");
  await SpreadsheetFile.exportXlsx(reopened).save(roundTrip);
  const reopenedAgain = await SpreadsheetFile.importXlsx(await FileBlob.load(roundTrip));
  assert.deepEqual(reopenedAgain.worksheets.getItem("Filterable").autoFilter.filters, reopenedSheet.autoFilter.filters);
  assert.deepEqual([...reopenedAgain.worksheets.getItem("Filterable")._hiddenRows], [2, 4]);

  reopenedSheet.autoFilter.clear();
  assert.equal(reopenedSheet.autoFilter.range, null);
});

test("hidden and very hidden worksheet states round-trip through XLSX", async () => {
  const workbook = Workbook.create();
  const visible = workbook.worksheets.add("Visible");
  const hidden = workbook.worksheets.add("Hidden");
  const veryHidden = workbook.worksheets.add("VeryHidden");
  visible.getRange("A1").values = [["Visible"]];
  hidden.getRange("A1").values = [["Hidden"]];
  veryHidden.getRange("A1").values = [["Very hidden"]];
  hidden.visibility = "hidden";
  veryHidden.visibility = "veryHidden";

  const directory = await mkdtemp(join(tmpdir(), "ruxex-sheet-visibility-"));
  const output = join(directory, "visibility.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));

  assert.equal(reopened.worksheets.getItem("Visible").visibility, "visible");
  assert.equal(reopened.worksheets.getItem("Hidden").visibility, "hidden");
  assert.equal(reopened.worksheets.getItem("VeryHidden").visibility, "veryHidden");
  assert.ok(!reopened.lossyFeatures.some((feature) => feature.id === "hidden-sheets"));
  const roundTrip = join(directory, "visibility-round-trip.xlsx");
  await SpreadsheetFile.exportXlsx(reopened).save(roundTrip);
  const reopenedAgain = await SpreadsheetFile.importXlsx(await FileBlob.load(roundTrip));
  assert.equal(reopenedAgain.worksheets.getItem("Hidden").visibility, "hidden");
  assert.equal(reopenedAgain.worksheets.getItem("VeryHidden").visibility, "veryHidden");
});

test("range rowHidden and columnHidden edit and round trip visibility state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-hidden-dimensions-"));
  const output = join(directory, "hidden.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Hidden");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];

  sheet.getRange("B1:B3").columnHidden = true;
  sheet.getRange("A2:C2").rowHidden = true;

  assert.equal(sheet.getRange("A1:A3").columnHidden, false);
  assert.equal(sheet.getRange("B1:B3").columnHidden, true);
  assert.equal(sheet.getRange("A1:B3").columnHidden, null);
  assert.equal(sheet.getRange("A1:C1").rowHidden, false);
  assert.equal(sheet.getRange("A2:C2").rowHidden, true);
  assert.equal(sheet.getRange("A1:C3").rowHidden, null);
  assert.throws(() => { sheet.getRange("A1").columnHidden = "yes"; }, { code: "invalid_range_hidden_state" });

  sheet.insertRows(0, 1);
  sheet.insertColumns(0, 1);
  assert.equal(sheet.getRange("B1:B4").columnHidden, false);
  assert.equal(sheet.getRange("C1:C4").columnHidden, true);
  assert.equal(sheet.getRange("A2:D2").rowHidden, false);
  assert.equal(sheet.getRange("A3:D3").rowHidden, true);

  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const importedSheet = imported.worksheets.getItem("Hidden");
  assert.deepEqual(imported.lossyFeatures, []);
  assert.equal(importedSheet.getRange("C1:C4").columnHidden, true);
  assert.equal(importedSheet.getRange("A3:D3").rowHidden, true);

  importedSheet.getRange("A2").values = [[40]];
  const roundTrip = join(directory, "hidden-round-trip.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(roundTrip));
  assert.deepEqual(reopened.lossyFeatures, []);
  assert.equal(reopened.worksheets.getItem("Hidden").getRange("C1:C4").columnHidden, true);
  assert.equal(reopened.worksheets.getItem("Hidden").getRange("A3:D3").rowHidden, true);
  assert.equal(reopened.worksheets.getItem("Hidden").getRange("A2").values[0][0], 40);
});

test("worksheet row and column insertion/deletion moves cells, formulas, names, and basic layout", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Input");
  const summary = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B3").values = [[10, null], [20, null], [30, null]];
  sheet.getRange("B1:B3").formulas = [["=A1"], ["=$A$2"], ["=SUM(A1:A3)"]];
  sheet.getRange("A2:B2").format = { fill: "#DDEEFF" };
  sheet.getRange("A2:B2").format.rowHeight = 24;
  summary.getRange("A1:B2").formulas = [["=Input!$A$2", "=SUM(Input!A1:B1)"], ["=SUM(Input!A1:A3)", null]];
  workbook.names.add("InputValue", "=Input!$A$2");

  sheet.insertRows(1, 1);
  assert.deepEqual(sheet.getRange("A1:B4").values, [[10, 10], [null, null], [20, 20], [30, 60]]);
  assert.deepEqual(sheet.getRange("B3:B4").formulas, [["=$A$3"], ["=SUM(A1:A4)"]]);
  assert.deepEqual(summary.getRange("A1:A2").formulas, [["=Input!$A$3"], ["=SUM(Input!A1:A4)"]]);
  assert.equal(workbook.names.getItem("InputValue").refersTo, "=Input!$A$3");
  assert.deepEqual(sheet.getRange("A3:B3").format.fill, "#DDEEFF");
  assert.equal(sheet.rowHeights.get(2), 24);

  sheet.deleteRows(1, 1);
  assert.deepEqual(sheet.getRange("A1:B3").values, [[10, 10], [20, 20], [30, 60]]);
  assert.deepEqual(summary.getRange("A1:A2").formulas, [["=Input!$A$2"], ["=SUM(Input!A1:A3)"]]);

  sheet.insertColumns(1, 1);
  assert.deepEqual(sheet.getRange("A1:C3").values, [[10, null, 10], [20, null, 20], [30, null, 60]]);
  assert.equal(summary.getRange("B1").formulas[0][0], "=SUM(Input!A1:C1)");
  sheet.deleteColumns(1, 1);
  assert.deepEqual(sheet.getRange("A1:B3").values, [[10, 10], [20, 20], [30, 60]]);
  assert.equal(summary.getRange("B1").formulas[0][0], "=SUM(Input!A1:B1)");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-structure-roundtrip-"));
  const output = join(directory, "structured.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.deepEqual(reopened.worksheets.getItem("Input").getRange("A1:B3").formulas, sheet.getRange("A1:B3").formulas);
  assert.deepEqual(reopened.worksheets.getItem("Summary").getRange("A1:B2").values, [[20, 20], [60, null]]);
  assert.equal(reopened.names.getItem("InputValue").refersTo, "=Input!$A$2");

  const guarded = workbook.worksheets.add("Guarded");
  guarded.getRange("A1:B2").values = [[1, 2], [3, 4]];
  guarded.charts.add("line", guarded.getRange("A1:B2"));
  assert.throws(() => guarded.insertRows(1), (error) => error.code === "unsupported_structure_operation");
  assert.deepEqual(guarded.getRange("A1:B2").values, [[1, 2], [3, 4]]);
  assert.throws(() => sheet.insertRows(1_048_575, 2), (error) => error.code === "invalid_structure_operation");

  const edge = workbook.worksheets.add("Edge");
  edge.getRange("A1048576").values = [["last row"]];
  edge.getRange("XFD1").values = [["last column"]];
  assert.throws(() => edge.insertRows(0), (error) => error.code === "structure_operation_would_discard_cells");
  assert.throws(() => edge.insertColumns(0), (error) => error.code === "structure_operation_would_discard_cells");
  assert.equal(edge.getRange("A1048576").values[0][0], "last row");
  assert.equal(edge.getRange("XFD1").values[0][0], "last column");
});

test("getCurrentRegion stops at blank rows and columns and treats an empty cell as a one-cell region", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Data");
  sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];
  sheet.getRange("D1:E2").values = [[5, 6], [7, 8]];
  sheet.getRange("A4:B4").values = [[9, 10]];

  assert.equal(sheet.getRange("B2").getCurrentRegion().bounds.reference, "A1:B2");
  assert.equal(sheet.getRange("E1").getCurrentRegion().bounds.reference, "D1:E2");
  assert.equal(sheet.getRange("C3").getCurrentRegion().bounds.reference, "C3");
});

test("fillDown and fillRight translate relative A1 references and retain anchored references", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Calc");
  sheet.getRange("A1:C3").values = [[2, null, null], [3, null, null], [4, null, null]];
  sheet.getRange("B1").formulas = [['=A1+$A$1+"A1"']];
  sheet.getRange("B1:B3").fillDown();
  assert.deepEqual(sheet.getRange("B1:B3").formulas, [['=A1+$A$1+"A1"'], ['=A2+$A$1+"A1"'], ['=A3+$A$1+"A1"']]);

  sheet.getRange("A1").formulas = [["=1"]];
  sheet.getRange("A1:C1").fillRight();
  assert.deepEqual(sheet.getRange("A1:C1").formulas, [["=1", "=1", "=1"]]);
});

test("CSV parser rejects an unterminated quoted field", () => {
  assert.throws(() => Workbook.fromCSV('a,"broken'), (error) => error.code === "invalid_csv");
});

test("SpreadsheetFile imports CSV and TSV paths through the local workbook API", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-csv-"));
  const csvPath = join(directory, "source.csv");
  const tsvPath = join(directory, "source.tsv");
  await writeFile(csvPath, "Account,Amount\n00123,4.5\n", "utf8");
  await writeFile(tsvPath, "Account\tAmount\n00008\t12\n", "utf8");

  const csv = await SpreadsheetFile.import(await FileBlob.load(csvPath));
  const tsv = await SpreadsheetFile.import(tsvPath);
  assert.deepEqual(csv.worksheets.getActiveWorksheet().getUsedRange().values, [["Account", "Amount"], ["00123", "4.5"]]);
  assert.deepEqual(tsv.worksheets.getActiveWorksheet().getUsedRange().values, [["Account", "Amount"], ["00008", "12"]]);
});
