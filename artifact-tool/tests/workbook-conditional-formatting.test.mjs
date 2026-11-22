import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SpreadsheetFile, Workbook } from "../src/index.mjs";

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
