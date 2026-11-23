import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/index.mjs";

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

test("Workbook computedStyle inspection includes the imported base style and direct overrides", async () => {
  const workbook = new Workbook([{
    name: "Styled",
    rows: [["Inherited", "Override"]],
    defaultFormat: { font: { family: "Aptos", size: 12, color: "#123456" }, horizontalAlignment: "left" },
    formats: [{ range: "B1", font: { bold: true, size: 16 }, fill: "#ABCDEF" }],
  }]);

  const inspection = await workbook.inspect({ kind: "computedStyle", sheetName: "Styled", range: "A1:B1" });

  assert.deepEqual(inspection.results.map((item) => item.style), [
    { font: { family: "Aptos", size: 12, color: "#123456" }, horizontalAlignment: "left" },
    { font: { family: "Aptos", size: 16, color: "#123456", bold: true }, horizontalAlignment: "left", fill: "#ABCDEF" },
  ]);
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
