import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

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

test("Range rejects unsupported A1 addresses explicitly", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  assert.throws(() => sheet.getRange("A0:B2"), (error) => error.code === "invalid_range");
  assert.throws(() => sheet.getRange("not-a-range"), (error) => error.code === "invalid_range");
});

test("external workbook links stay safe for unrelated edits and become lossy after structural changes", () => {
  const workbook = new Workbook(
    [{ name: "Data", rows: [[1]] }],
    {
      sourceXlsxPath: "/tmp/source-with-external-links.xlsx",
      preservableExternalLinks: true,
      lossyFeatures: [{
        id: "external-links",
        parts: ["xl/workbook.xml", "xl/externalLinks/externalLink1.xml"],
        message: "External workbook links are not reconstructed.",
      }],
    },
  );
  const sheet = workbook.worksheets.getItem("Data");

  assert.deepEqual(workbook.lossyFeatures, []);
  sheet.getRange("A1").values = [[2]];
  assert.deepEqual(workbook.lossyFeatures, []);

  sheet.insertRows(0, 1);
  assert.equal(workbook.lossyFeatures[0].id, "external-links");
});

test("render reports a structured unsupported-operation error when unavailable", async (context) => {
  if (process.env.RUXEX_RUNTIME_BIN_DIR) {
    context.skip("renderer is configured");
    return;
  }
  const workbook = Workbook.create();
  workbook.worksheets.add("Summary");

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
