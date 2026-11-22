import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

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
