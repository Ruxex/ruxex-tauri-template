import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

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
