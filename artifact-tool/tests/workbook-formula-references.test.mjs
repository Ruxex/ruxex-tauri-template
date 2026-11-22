import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/index.mjs";

test("Workbook evaluates CHOOSE selectors, truncates fractional indexes, and returns selected ranges", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Choices");
  sheet.getRange("A1:B2").values = [[3, 5], [4, 6]];
  sheet.getRange("D1:D3").formulas = [
    ['=CHOOSE(2,"Red","Blue","Green")'],
    ["=CHOOSE(2.8,10,20,30)"],
    ["=CHOOSE(1,A1:A2,B1:B2)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D2").values, [["Blue"], [20]]);
  assert.deepEqual(sheet.getRange("D3:D4").values, [[3], [4]]);
});

test("Workbook evaluates OFFSET from cells and ranges with optional dimensions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Offsets");
  const source = workbook.worksheets.add("Data Set");
  sheet.getRange("A1:C3").values = [[10, 20, 30], [40, 50, 60], [70, 80, 90]];
  source.getRange("A1:C3").values = [[1, 2, 3], [4, 77, 6], [7, 8, 9]];
  sheet.getRange("E1:E3").formulas = [
    ["=OFFSET(A1,1,1)"],
    ["=SUM(OFFSET(A1:A2,1,1))"],
    ["=OFFSET(A1,1.9,1,2,2)"],
  ];
  sheet.getRange("E5").formulas = [['=SUM(OFFSET(\'Data Set\'!A1,1,1))']];
  sheet.getRange("E6:E7").formulas = [
    ["=SUM(OFFSET(A1,1,1,2))"],
    ["=SUM(OFFSET(B2:A1,1,1))"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.equal(sheet.getRange("E1").values[0][0], 50);
  assert.equal(sheet.getRange("E2").values[0][0], 130);
  assert.deepEqual(sheet.getRange("E3:F4").values, [[50, 60], [80, 90]]);
  assert.equal(sheet.getRange("E5").values[0][0], 77);
  assert.equal(sheet.getRange("E6").values[0][0], 130);
  assert.equal(sheet.getRange("E7").values[0][0], 280);
});

test("Workbook reports invalid OFFSET dimensions and out-of-bounds targets as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Offsets");
  sheet.getRange("A1").values = [[10]];
  sheet.getRange("C1:C2").formulas = [
    ["=OFFSET(A1,-1,0)"],
    ["=OFFSET(A1,1,1,0,1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 2);
  assert.deepEqual(sheet.getRange("C1:C2").values, [[null], [null]]);
});

test("Workbook accepts defined-name references as OFFSET sources", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const source = workbook.worksheets.add("Data Set");
  source.getRange("A1:B3").values = [[10, 20], [30, 77], [40, 8]];
  workbook.names.add("StartCell", "='Data Set'!$A$1");
  workbook.names.add("StartRange", "='Data Set'!$A$1:$A$2");
  sheet.getRange("A1:A2").formulas = [
    ["=OFFSET(StartCell,1,1)"],
    ["=SUM(OFFSET(StartRange,1,1))"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A2").values, [[77], [85]]);
});

test("Workbook resolves INDIRECT A1, R1C1, range, and quoted cross-sheet references", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const source = workbook.worksheets.add("Data Set");
  sheet.getRange("A1:C1").values = [["Alpha", "Beta", "Gamma"]];
  sheet.getRange("A2").values = [["B1"]];
  sheet.getRange("A4:A6").values = [[10], [20], [30]];
  source.getRange("B2").values = [[77]];
  workbook.names.add("NamedSource", "='Data Set'!$B$2");
  sheet.getRange("F1").values = [["above"]];
  sheet.getRange("G1").values = [["A1"]];
  sheet.getRange("D1:D5").formulas = [
    ['=INDIRECT("A1")'],
    ["=INDIRECT(A2)"],
    ['=SUM(INDIRECT("A4:A6"))'],
    ['=INDIRECT("\'Data Set\'!B2")'],
    ['=INDIRECT("NamedSource")'],
  ];
  sheet.getRange("F2").formulas = [['=INDIRECT("R[-1]C",FALSE)']];
  sheet.getRange("G2").formulas = [["=INDIRECT(G1)"]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D5").values, [["Alpha"], ["Beta"], [60], [77], [77]]);
  assert.equal(sheet.getRange("F2").values[0][0], "above");
  assert.equal(sheet.getRange("G2").values[0][0], "Alpha");

  sheet.getRange("G1").values = [["C1"]];
  assert.equal(sheet.getRange("G2").values[0][0], "Gamma");
});

test("Workbook resolves INDIRECT A1 whole-row and whole-column references", () => {
  const workbook = Workbook.create();
  const summary = workbook.worksheets.add("Summary");
  const data = workbook.worksheets.add("Data Q4");
  const regions = workbook.worksheets.add("Regions");
  data.getRange("A1:A3").values = [[2], [3], [5]];
  regions.getRange("B1:B3").values = [["East"], ["West"], ["East"]];
  summary.getRange("A1:A5").formulas = [
    ['=SUM(INDIRECT("\'Data Q4\'!A:A"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!1:1"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!$A:$A"))'],
    ['=SUM(INDIRECT("\'Data Q4\'!$1:$1"))'],
    ['=COUNTIF(INDIRECT("Regions!B:B"),"East")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(summary.getRange("A1:A5").values, [[10], [2], [10], [2], [2]]);
});

test("INDIRECT whole-row and whole-column references enforce worksheet and cell limits", () => {
  const workbook = Workbook.create();
  const data = workbook.worksheets.add("Data");
  const summary = workbook.worksheets.add("Summary");
  data.getRange("A100001").values = [[1]];
  summary.getRange("A1:A3").formulas = [
    ['=SUM(INDIRECT("Data!A:A"))'],
    ['=SUM(INDIRECT("XFE:XFE"))'],
    ['=SUM(INDIRECT("1048577:1048577"))'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 3);
  assert.deepEqual(summary.getRange("A1:A3").values, [[null], [null], [null]]);
});

test("Workbook reports an out-of-bounds INDIRECT target as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1").formulas = [['=INDIRECT("XFE1")']];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
  assert.equal(sheet.getRange("A1").values[0][0], null);
});

test("Workbook does not reinterpret A1 addresses as R1C1 text", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1").values = [[1]];
  sheet.getRange("B1").formulas = [['=INDIRECT("A1",FALSE)']];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
});

test("HLOOKUP evaluates exact, wildcard, approximate, and not-found lookups", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:C3").values = [["Q1", "Q2", "Q3"], [10, 20, 30], [100, 200, 300]];
  sheet.getRange("E1:G3").values = [[10, 20, 30], ["a", "b", "c"], [1, 2, 3]];
  sheet.getRange("I1:I4").formulas = [
    ['=HLOOKUP("q2",A1:C3,3,FALSE)'],
    ['=HLOOKUP("Q?",A1:C3,2,FALSE)'],
    ['=HLOOKUP(25,E1:G3,2,TRUE)'],
    ['=IFNA(HLOOKUP("Q9",A1:C3,2,FALSE),"missing")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("I1:I4").values, [[200], [10], ["b"], ["missing"]]);
});

test("LOOKUP supports vector and array forms with ascending approximate matches", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:B4").values = [[4.14, "orange"], [5.17, "yellow"], [6.39, "blue"], [7.66, "green"]];
  sheet.getRange("D1:G2").values = [[1, 2, 3, 4], ["a", "b", "c", "d"]];
  sheet.getRange("I1:J4").values = [[1, "a"], [2, "b"], [3, "c"], [4, "d"]];
  sheet.getRange("L1:L6").formulas = [
    ["=LOOKUP(5.75,A1:A4,B1:B4)"],
    ["=LOOKUP(5.75,A1:A4)"],
    ["=LOOKUP(2.5,D1:G2)"],
    ["=LOOKUP(2.5,I1:J4)"],
    ['=IFNA(LOOKUP(1,A1:A4,B1:B4),"missing")'],
    ["=LOOKUP(2,B1:B4)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 5);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("L1:L6").values, [["yellow"], [5.17], ["b"], ["b"], ["missing"], [null]]);
});

test("XLOOKUP supports exact and approximate binary search on sorted lookup arrays", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lookup");
  sheet.getRange("A1:B5").values = [[10, "a"], [20, "b"], [30, "c"], [40, "d"], [50, "e"]];
  sheet.getRange("D1:E5").values = [[50, "e"], [40, "d"], [30, "c"], [20, "b"], [10, "a"]];
  sheet.getRange("F1:F3").values = [[3], [1], [2]];
  sheet.getRange("G1:G9").formulas = [
    ['=XLOOKUP(35,A1:A5,B1:B5,"missing",-1,2)'],
    ['=XLOOKUP(35,A1:A5,B1:B5,"missing",1,2)'],
    ['=XLOOKUP(40,A1:A5,B1:B5,"missing",0,2)'],
    ['=XLOOKUP(35,D1:D5,E1:E5,"missing",-1,-2)'],
    ['=XLOOKUP(35,D1:D5,E1:E5,"missing",1,-2)'],
    ['=XLOOKUP(40,D1:D5,E1:E5,"missing",0,-2)'],
    ['=XLOOKUP(5,A1:A5,B1:B5,"missing",-1,2)'],
    ['=XLOOKUP(60,A1:A5,B1:B5,"missing",1,2)'],
    ['=XLOOKUP(2,F1:F3,F1:F3,"missing",0,2)'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("G1:G9").values, [["c"], ["d"], ["d"], ["c"], ["d"], ["d"], ["missing"], ["missing"], [null]]);
});

test("Workbook evaluates ROW, COLUMN, ROWS, and COLUMNS reference functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("References");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1:E6").formulas = [
    ["=ROWS(A1:C3)"],
    ["=COLUMNS(A1:C3)"],
    ["=ROW(B2)"],
    ["=COLUMN(B2)"],
    ["=ROW()"],
    ["=COLUMN()"],
  ];
  sheet.getRange("G1").formulas = [["=ROW(A2:A4)"]];
  sheet.getRange("I1").formulas = [["=COLUMN(B1:D1)"]];

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E6").values, [[3], [3], [2], [2], [5], [5]]);
  assert.deepEqual(sheet.getRange("G1:G3").values, [[2], [3], [4]]);
  assert.deepEqual(sheet.getRange("I1:K1").values, [[2, 3, 4]]);
});

test("MATCH and XMATCH return positions with Excel match and search modes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Positions");
  sheet.getRange("A1:A6").values = [[2], [4], [4], [6], [8], ["Bravo"]];
  sheet.getRange("B1:B5").values = [[1], [3], [5], [7], [9]];
  sheet.getRange("C1:C5").values = [[9], [7], [5], [3], [1]];
  sheet.getRange("D1:D11").formulas = [
    ["=MATCH(4,A1:A6,0)"],
    ['=MATCH("br*",A6:A6,0)'],
    ["=MATCH(6,A1:A5)"],
    ["=XMATCH(4,A1:A6)"],
    ["=XMATCH(4,A1:A6,0,-1)"],
    ['=XMATCH("br*",A6:A6,2)'],
    ["=XMATCH(4,B1:B5,-1)"],
    ["=XMATCH(4,B1:B5,1)"],
    ["=XMATCH(5,B1:B5,0,2)"],
    ["=XMATCH(5,C1:C5,0,-2)"],
    ["=MATCH(6,C1:C5,-1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 11);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D11").values, [[2], [1], [4], [2], [3], [1], [2], [3], [3], [3], [2]]);
});

test("Workbook evaluates ADDRESS formulas during dependent recalculation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:C1").formulas = [[
    "=ADDRESS(2,3)",
    "=ADDRESS(2,3,4)",
    '=ADDRESS(2,3,1,FALSE,"Quarter 1")',
  ]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:C1").values, [["$C$2", "C2", "'Quarter 1'!R2C3"]]);
});

test("Workbook exposes formula text and formula presence while recalculating", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Review");
  sheet.getRange("A1:A2").formulas = [["=1/0"], ["=SUM(2,3)"]];
  sheet.getRange("B1:B3").values = [["literal"], [null], ["end"]];
  sheet.getRange("C1:C4").formulas = [
    ["=FORMULATEXT(A1)"],
    ["=FORMULATEXT(A2)"],
    ["=ISFORMULA(A1)"],
    ["=ISFORMULA(B1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("C1:C4").values, [["=1/0"], ["=SUM(2,3)"], [true], [false]]);
});

test("Workbook evaluates quoted and unquoted cross-sheet cell and range references", () => {
  const workbook = Workbook.create();
  const inputs = workbook.worksheets.add("Input Data");
  inputs.getRange("A1:A2").values = [[4], [6]];
  const summary = workbook.worksheets.add("Summary");
  summary.getRange("A1:A2").formulas = [["='Input Data'!A1+2"], ["=SUM('Input Data'!A1:A2)"]];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 2);
  assert.deepEqual(summary.getRange("A1:A2").values, [[6], [10]]);
});
