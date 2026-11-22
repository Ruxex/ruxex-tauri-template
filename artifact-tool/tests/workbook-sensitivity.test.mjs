import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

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
