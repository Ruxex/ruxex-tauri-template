import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SpreadsheetFile, Workbook } from "../src/index.mjs";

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
