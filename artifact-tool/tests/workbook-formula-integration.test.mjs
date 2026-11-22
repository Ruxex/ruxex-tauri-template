import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/index.mjs";

test("Workbook evaluates common math, text, logical, conditional aggregation, and lookup formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B4").values = [["North", 10], ["South", 20], ["North", 30], ["South", 40]];
  sheet.getRange("D1:D8").formulas = [
    ["=ROUND(2.345,2)"], ["=ABS(-5)"], ["=LEFT(\"Ruxex\",3)"], ["=LEN(\"Excel\")"],
    ["=AND(TRUE,1>0)"], ["=COUNTIF(A1:A4,\"North\")"], ["=SUMIF(A1:A4,\"South\",B1:B4)"], ["=VLOOKUP(\"North\",A1:B4,2,FALSE)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("D1:D8").values, [[2.35], [5], ["Rux"], [5], [true], [2], [60], [10]]);
});

test("Workbook evaluates common logarithmic, exponential, and trigonometric formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Math");
  sheet.getRange("A1:A10").formulas = [
    ["=EXP(1)"], ["=LN(EXP(2))"], ["=LOG(1000,10)"], ["=LOG10(100)"], ["=PI()"],
    ["=SIGN(-4)"], ["=SIN(PI()/2)"], ["=COS(0)"], ["=DEGREES(PI())"], ["=RADIANS(180)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 10);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A10").values.flat();
  assert.ok(Math.abs(values[0] - Math.E) < 1e-12);
  assert.equal(values[1], 2);
  assert.ok(Math.abs(values[2] - 3) < 1e-12);
  assert.equal(values[3], 2);
  assert.ok(Math.abs(values[4] - Math.PI) < 1e-12);
  assert.equal(values[5], -1);
  assert.equal(values[6], 1);
  assert.equal(values[7], 1);
  assert.equal(values[8], 180);
  assert.equal(values[9], Math.PI);
});

test("Workbook recalculates N, NA, and ISNONTEXT information formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Review");
  sheet.getRange("A1:A3").values = [["text"], [true], [null]];
  sheet.getRange("B1:B6").formulas = [
    ["=N(A1)"],
    ["=N(A2)"],
    ["=ISNONTEXT(A3)"],
    ['=ISNONTEXT("text")'],
    ["=ISNONTEXT(NA())"],
    ['=IFNA(NA(),"missing")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("B1:B6").values, [[0], [1], [true], [false], [false], ["missing"]]);
});

test("Workbook IF formulas evaluate only the selected branch", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").formulas = [
    ["=IF(TRUE,42,1/0)"],
    ["=IF(FALSE,UNKNOWN(),7)"],
    ["=IF(1=1,9,UNKNOWN())"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[42], [7], [9]]);
});

test("Workbook IFS formulas choose the first true branch and expose no-match errors", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Logic");
  sheet.getRange("A1").values = [[1]];
  sheet.getRange("B1:B3").formulas = [
    ["=_xlfn.IFS(A1=1,\"one\",TRUE,UNKNOWN(2))"],
    ["=_xlfn.IFS(A1=2,UNKNOWN(3),A1=1,\"matched\")"],
    ["=IFNA(_xlfn.IFS(A1=0,\"zero\"),\"no match\")"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("B1:B3").values, [["one"], ["matched"], ["no match"]]);
});

test("Workbook IFERROR and IFNA handle supported formula errors", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A2").values = [["north"], ["south"]];
  sheet.getRange("C1:C4").formulas = [
    ['=IFERROR(1/0,"n.a.")'],
    ['=IFNA(MATCH("east",A1:A2,0),"missing")'],
    ["=IFNA(UNKNOWN(),0)"],
    ['=IFERROR(1/0,"recovered")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 4);
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("C1:C4").values, [["n.a."], ["missing"], [null], ["recovered"]]);
});

test("Workbook evaluates common information functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:D1").values = [[null, 42, "text", true]];
  sheet.getRange("E1:E12").formulas = [
    ["=ISBLANK(A1)"],
    ["=ISNUMBER(B1)"],
    ["=ISTEXT(C1)"],
    ["=ISLOGICAL(D1)"],
    ["=TYPE(A1)"],
    ["=TYPE(B1)"],
    ["=TYPE(C1)"],
    ["=TYPE(D1)"],
    ["=ISERROR(1/0)"],
    ["=ISERR(1/0)"],
    ["=ISNA(MATCH(\"missing\",C1:C1,0))"],
    ["=TYPE(1/0)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 12);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E12").values, [[true], [true], [true], [true], [1], [1], [2], [4], [true], [true], [true], [16]]);
});

test("Workbook evaluates Excel text concatenation, search, and replacement formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B1").values = [["Ruxex", "Excel"]];
  sheet.getRange("C1:C7").formulas = [
    ['=A1&" "&B1'],
    ['=CONCATENATE(A1," ",B1)'],
    ['=TEXTJOIN("-",TRUE,A1,"",B1)'],
    ['=FIND("ex",A1)'],
    ['=SEARCH("EX",A1)'],
    ['=SUBSTITUTE(A1,"ex","EX")'],
    ['=TRUE&"?"'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C7").values, [
    ["Ruxex Excel"], ["Ruxex Excel"], ["Ruxex-Excel"], [4], [4], ["RuxEX"], ["TRUE?"],
  ]);
});

test("Workbook TEXT formats numbers, percentages, and Excel dates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A3").formulas = [
    ['=TEXT(1234.5,"$#,##0.00")'],
    ['=TEXT(0.125,"0.0%")'],
    ['=TEXT(DATE(2026,11,22),"yyyy-mm-dd")'],
  ];

  const result = workbook.recalculate();

  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [["$1,234.50"], ["12.5%"], ["2026-11-22"]]);
  assert.equal(workbook.help("fx.TEXT").results[0].status, "supported");
});

test("Workbook evaluates the Codex logical functions SWITCH, XOR, TRUE, and FALSE", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Logic");
  sheet.getRange("A1:A6").formulas = [
    ['=SWITCH(2,1,"one",2,"two","other")'],
    ['=SWITCH(3,1,"one",2,"two","other")'],
    ["=SWITCH(2,1,1/0,2,7,1/0)"],
    ["=XOR(TRUE,FALSE,TRUE)"],
    ["=TRUE()"],
    ["=FALSE()"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 6);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A6").values, [["two"], ["other"], [7], [false], [true], [false]]);
  assert.equal(workbook.help("fx.SWITCH").results[0].status, "supported");
  assert.equal(workbook.help("fx.XOR").results[0].status, "supported");
});

test("Workbook evaluates Codex TEXTBEFORE and TEXTAFTER formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Text");
  sheet.getRange("A1:A3").formulas = [
    ['=TEXTBEFORE("alpha-beta-gamma","-",2)'],
    ['=TEXTAFTER("alpha-beta-gamma","-",-1)'],
    ['=IFNA(TEXTAFTER("alpha","-"),"fallback")'],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [["alpha-beta"], ["gamma"], ["fallback"]]);
  assert.equal(workbook.help("fx.TEXTBEFORE").results[0].status, "supported");
  assert.equal(workbook.help("fx.TEXTAFTER").results[0].status, "supported");
});

test("Workbook evaluates additional Codex text functions", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Text");
  sheet.getRange("A1:A6").formulas = [
    ['=EXACT("Case","case")'],
    ['=PROPER("rUXEX spreadsheet")'],
    ['=REPT("ab",3)'],
    ['=REPLACE("abcdefgh",3,4,"-")'],
    ["=T(42)"],
    ['=T("text")'],
  ];
  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A6").values, [[false], ["Ruxex Spreadsheet"], ["ababab"], ["ab-gh"], [""], ["text"]]);
  for (const name of ["EXACT", "PROPER", "REPT", "REPLACE", "T"]) {
    assert.equal(workbook.help(`fx.${name}`).results[0].status, "supported");
  }
});

test("Workbook evaluates Excel exponent and percent precedence", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A4").formulas = [["=-2^2"], ["=2^3^2"], ["=10%^2"], ["=2^-2"]];
  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A4").values.flat();
  assert.deepEqual([values[0], values[1], values[3]], [-4, 512, 0.25]);
  assert.ok(Math.abs(values[2] - 0.01) < 1e-12);
});
