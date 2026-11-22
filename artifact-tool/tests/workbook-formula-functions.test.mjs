import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluateLookupFunction } from "../src/formula-lookup-functions.mjs";
import { evaluateFormula } from "../src/formula-engine.mjs";
import { evaluateBuiltinFunction } from "../src/formula-functions.mjs";
import { searchFormulaHelp } from "../src/formula-help.mjs";
import { Workbook } from "../src/workbook.mjs";

test("lookup evaluator handles exact and approximate XLOOKUP modes", () => {
  assert.equal(evaluateLookupFunction("XLOOKUP", [35, [10, 20, 40], ["a", "b", "d"], "missing", -1], []), "b");
  assert.equal(evaluateLookupFunction("XLOOKUP", [35, [10, 20, 40], ["a", "b", "d"], "missing", 1], []), "d");
});

test("random formulas generate bounded values and spill RANDARRAY results", () => {
  const originalRandom = Math.random;
  const randomValues = [0, 0.25, 0.5, 0.75, 0.999, 0, 0.5, 0.7, 0, 0];
  Math.random = () => randomValues.shift() ?? 0;
  try {
    assert.equal(evaluateFormula("=RAND()", {}), 0);
    assert.equal(evaluateFormula("=RANDBETWEEN(2,5)", {}), 3);
    assert.deepEqual(evaluateFormula("=RANDARRAY(2,2)", {}), [[0.5, 0.75], [0.999, 0]]);
    assert.deepEqual(evaluateFormula("=RANDARRAY(2,2,10,20,TRUE)", {}), [[15, 17], [10, 10]]);
  } finally {
    Math.random = originalRandom;
  }
});

test("random formulas validate bounds and document their signatures", () => {
  assert.throws(() => evaluateFormula("=RANDBETWEEN(5,2)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=RANDARRAY(0,2)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=RANDARRAY(2,2,5,5)", {}), (error) => error.code === "unsupported_formula");
  assert.equal(searchFormulaHelp("fx.RAND").results[0]?.signature, "RAND()");
  assert.equal(searchFormulaHelp("fx.RANDBETWEEN").results[0]?.signature, "RANDBETWEEN(bottom, top)");
  assert.equal(searchFormulaHelp("fx.RANDARRAY").results[0]?.signature, "RANDARRAY([rows], [columns], [min], [max], [whole_number])");
});

test("RAND and RANDARRAY recalculate as volatile formulas", () => {
  const originalRandom = Math.random;
  const randomValues = [0.1, 0.8, 0.2, 0.6, 0.4, 0.7, 0.9];
  Math.random = () => randomValues.shift() ?? 0;
  try {
    const workbook = Workbook.create();
    const sheet = workbook.worksheets.add("Random");
    sheet.getRange("A1").formulas = [["=RAND()"]];
    assert.equal(sheet.getRange("A1").values[0][0], 0.1);
    sheet.getRange("B1").formulas = [["=RANDARRAY(1,2)"]];
    assert.deepEqual(sheet.getRange("A1:C1").values, [[0.8, 0.2, 0.6]]);
    workbook.recalculate();
    assert.deepEqual(sheet.getRange("A1:C1").values, [[0.4, 0.7, 0.9]]);
  } finally {
    Math.random = originalRandom;
  }
});

test("full-row and full-column formulas use bounded worksheet extents", () => {
  const workbook = Workbook.create();
  const data = workbook.worksheets.add("Sales Q4");
  const regions = workbook.worksheets.add("Regions");
  const summary = workbook.worksheets.add("Summary");
  data.getRange("A1:A4").values = [[10], [20], [null], [5]];
  regions.getRange("B1:B4").values = [["East"], ["West"], ["East"], ["East"]];
  summary.getRange("A1:A5").formulas = [
    ["=SUM('Sales Q4'!A:A)"],
    ["=SUM('Sales Q4'!1:1)"],
    ["=COUNTIF(Regions!B:B,\"East\")"],
    ["=SUM('Sales Q4'!$A:$A)"],
    ["=SUM('Sales Q4'!$1:$1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(summary.getRange("A1:A5").values, [[35], [10], [3], [35], [10]]);
});

test("full-row and full-column formula references enforce the used-cell limit", () => {
  const workbook = Workbook.create();
  const data = workbook.worksheets.add("Data");
  const summary = workbook.worksheets.add("Summary");
  data.getRange("A100001").values = [[1]];
  summary.getRange("A1").formulas = [["=SUM(Data!A:A)"]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 1);
  assert.equal(summary.getRange("A1").values[0][0], null);
});

test("inline array constants calculate as rectangular arrays and feed lookup formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Arrays");
  sheet.getRange("A1").formulas = [["={1,2;3,4}"]];
  sheet.getRange("C1").formulas = [['=XLOOKUP("b",{"a","b","c"},{10,20,30})']];
  sheet.getRange("A3").formulas = [["={TRUE,FALSE}"]];
  sheet.getRange("C3").formulas = [['="say ""yes"""']];
  sheet.getRange("D1").formulas = [['=TEXTSPLIT("a,b;c",{",",";"})']];
  sheet.getRange("D3").formulas = [["={1E3,-2.5e-2}"]];

  assert.deepEqual(sheet.getRange("A1:B2").values, [[1, 2], [3, 4]]);
  assert.equal(sheet.getRange("C1").values[0][0], 20);
  assert.deepEqual(sheet.getRange("A3:B3").values, [[true, false]]);
  assert.equal(sheet.getRange("C3").values[0][0], 'say "yes"');
  assert.deepEqual(sheet.getRange("D1:F1").values, [["a", "b", "c"]]);
  assert.deepEqual(sheet.getRange("D3:E3").values, [[1000, -0.025]]);
  assert.equal(evaluateFormula("=.5+1."), 1.5);
});

test("inline array constants reject ragged and oversized shapes", () => {
  assert.throws(() => evaluateFormula("={1,2;3}"), (error) => error.code === "invalid_formula");
  assert.throws(() => evaluateFormula("={1,}"), (error) => error.code === "invalid_formula");
  assert.throws(() => evaluateFormula(`={${Array(100_001).fill("1").join(",")}}`), (error) => error.code === "unsupported_formula");
});

test("lookup evaluator preserves MATCH and XMATCH positions", () => {
  assert.equal(evaluateLookupFunction("MATCH", ["B", ["a", "b", "c"], 0], []), 2);
  assert.equal(evaluateLookupFunction("XMATCH", [4, [1, 2, 3, 4], 0, -1], []), 4);
});

test("ADDRESS builds A1 and R1C1 references with absolute modes and sheet names", () => {
  assert.equal(evaluateFormula("=ADDRESS(2,3)", {}), "$C$2");
  assert.equal(evaluateFormula("=ADDRESS(2,3,2)", {}), "C$2");
  assert.equal(evaluateFormula("=ADDRESS(2,3,3)", {}), "$C2");
  assert.equal(evaluateFormula("=ADDRESS(2,3,4)", {}), "C2");
  assert.equal(evaluateFormula("=ADDRESS(2,3,2,FALSE)", {}), "R2C[3]");
  assert.equal(evaluateFormula('=ADDRESS(2,3,1,TRUE,"Quarter 1")', {}), "'Quarter 1'!$C$2");
  assert.equal(evaluateLookupFunction("ADDRESS", [2, 3, 1, false, "O'Brien"], []), "'O''Brien'!R2C3");
  assert.throws(() => evaluateFormula("=ADDRESS(0,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=ADDRESS(1,16385)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=ADDRESS(1,1,5)", {}), (error) => error.code === "unsupported_formula");
});

test("formula help indexes ADDRESS and documents supported reference styles", () => {
  const help = searchFormulaHelp("fx.ADDRESS");
  assert.equal(help.results[0]?.name, "ADDRESS");
  assert.match(help.results[0]?.description ?? "", /cell reference/i);
});

test("formula help documents INDIRECT whole-axis A1 references and limits", () => {
  const help = searchFormulaHelp("fx.INDIRECT");
  assert.equal(help.results[0]?.signature, "INDIRECT(ref_text, [a1])");
  assert.match(help.results[0]?.description ?? "", /whole-row and whole-column/i);
  assert.deepEqual(help.results[0]?.examples, ['=INDIRECT("A1")', '=SUM(INDIRECT("A:A"))']);
});

test("date formulas use the workbook's 1904 date system", () => {
  const workbook = new Workbook([], { uses1904DateSystem: true });
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:P1").formulas = [[
    "=DATE(2026,1,1)",
    "=YEAR(A1)",
    '=DATEVALUE("2026-01-01")',
    "=EDATE(A1,1)",
    "=WEEKDAY(A1)",
    "=WORKDAY(A1,1)",
    "=DAYS(A1,DATE(2025,12,31))",
    "=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,5))",
    "=EOMONTH(A1,1)",
    "=WEEKNUM(A1,2)",
    "=ISOWEEKNUM(A1)",
    '=DATEDIF(A1,DATE(2026,2,1),"M")',
    "=DAYS360(A1,DATE(2026,2,1))",
    "=YEARFRAC(A1,DATE(2027,1,1),1)",
    "=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,5),DATE(2026,1,2))",
    '=TEXT(A1,"yyyy-mm-dd")',
  ]];

  assert.deepEqual(sheet.getRange("A1:P1").values, [[
    44_561, 2026, 44_561, 44_592, 5, 44_562, 1, 3, 44_619, 1, 1, 1, 30, 1, 2, "2026-01-01",
  ]]);
});

test("FORMULATEXT and ISFORMULA inspect direct and named cell references", () => {
  const context = {
    getCell: () => 7,
    getRange: () => [[7]],
    getFormula: (address, sheetName = "Current") => ({
      "Input Data!B2": "=SUM(A1:A3)",
      "Input Data!A1": "=1/0",
      "Current!C3": null,
    })[`${sheetName}!${address.replaceAll("$", "")}`] ?? null,
    getNamedReference: () => ({ start: "$A$1", end: "$B$2", sheetName: "Input Data" }),
  };

  assert.equal(evaluateFormula("=FORMULATEXT('Input Data'!B2)", context), "=SUM(A1:A3)");
  assert.equal(evaluateFormula("=FORMULATEXT('Input Data'!B2:C3)", context), "=SUM(A1:A3)");
  assert.equal(evaluateFormula("=FORMULATEXT(SourceRange)", context), "=1/0");
  assert.equal(evaluateFormula("=ISFORMULA('Input Data'!A1)", context), true);
  assert.equal(evaluateFormula("=ISFORMULA(C3)", context), false);
  assert.throws(() => evaluateFormula("=FORMULATEXT(C3)", context), (error) => error.code === "lookup_not_found");
  assert.throws(() => evaluateFormula("=FORMULATEXT(1+1)", context), (error) => error.code === "invalid_formula");
});

test("formula help indexes FORMULATEXT and ISFORMULA", () => {
  assert.equal(searchFormulaHelp("fx.FORMULATEXT").results[0]?.category, "lookup-reference");
  assert.equal(searchFormulaHelp("fx.ISFORMULA").results[0]?.category, "information");
});

test("MAP, REDUCE, SCAN, and MAKEARRAY evaluate LAMBDAs over arrays", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lambda arrays");
  sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];
  sheet.getRange("C1:D2").values = [[10, 20], [30, 40]];
  sheet.getRange("F1").formulas = [["=MAP(A1:B2,LAMBDA(x,x*2))"]];
  sheet.getRange("F4").formulas = [["=_xlfn.MAP(A1:B2,C1:D2,_xlfn.LAMBDA(x,y,x+y))"]];
  sheet.getRange("F7").formulas = [["=REDUCE(0,A1:B2,LAMBDA(acc,x,acc+x))"]];
  sheet.getRange("F9").formulas = [["=SCAN(0,A1:B2,LAMBDA(acc,x,acc+x))"]];
  sheet.getRange("F13").formulas = [["=MAKEARRAY(2,3,LAMBDA(r,c,r*10+c))"]];
  sheet.getRange("F16").formulas = [["=REDUCE(,A1:B2,LAMBDA(acc,value,acc+value))"]];
  sheet.getRange("F18").formulas = [["=SCAN(,A1:B2,LAMBDA(acc,value,acc+value))"]];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("F1:G2").values, [[2, 4], [6, 8]]);
  assert.deepEqual(sheet.getRange("F4:G5").values, [[11, 22], [33, 44]]);
  assert.equal(sheet.getRange("F7").values[0][0], 10);
  assert.deepEqual(sheet.getRange("F9:G10").values, [[1, 3], [6, 10]]);
  assert.deepEqual(sheet.getRange("F13:H14").values, [[11, 12, 13], [21, 22, 23]]);
  assert.equal(sheet.getRange("F16").values[0][0], 10);
  assert.deepEqual(sheet.getRange("F18:G19").values, [[1, 3], [6, 10]]);

  sheet.getRange("A1").values = [[5]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("F1:G2").values, [[10, 4], [6, 8]]);
  assert.deepEqual(sheet.getRange("F4:G5").values, [[15, 22], [33, 44]]);
  assert.equal(sheet.getRange("F7").values[0][0], 14);
  assert.deepEqual(sheet.getRange("F9:G10").values, [[5, 7], [10, 14]]);
  assert.equal(sheet.getRange("F16").values[0][0], 14);
  assert.deepEqual(sheet.getRange("F18:G19").values, [[5, 7], [10, 14]]);
});

test("MAP, REDUCE, SCAN, and MAKEARRAY reject invalid dimensions and lambda shapes", () => {
  for (const formula of [
    "=MAP(A1:B2,A1:A2,LAMBDA(x,y,x+y))",
    "=MAP(A1:B2,LAMBDA(x,y,x+y))",
    "=REDUCE(0,A1:B2,LAMBDA(x,x+1))",
    "=REDUCE(A1:B2,LAMBDA(acc,value,acc+value))",
    "=SCAN(0,A1:B2,LAMBDA(x,x+1))",
    "=MAKEARRAY(0,2,LAMBDA(row_index,column_index,row_index+column_index))",
    "=MAKEARRAY(100001,1,LAMBDA(row_index,column_index,row_index+column_index))",
    "=MAP(A1:B2,LAMBDA(x,SEQUENCE(2)))",
  ]) {
    const workbook = Workbook.create();
    const sheet = workbook.worksheets.add("Invalid lambda");
    sheet.getRange("A1:B2").values = [[1, 2], [3, 4]];
    sheet.getRange("D1").formulas = [[formula]];
    assert.equal(workbook.recalculate().unsupported, 1, formula);
  }
});

test("formula help documents array LAMBDA functions and their limits", () => {
  for (const name of ["MAP", "REDUCE", "SCAN", "MAKEARRAY"]) {
    const entry = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(entry?.category, "logical");
    assert.ok(entry?.signature);
    assert.ok(entry?.notes?.length);
  }
});

test("GROUPBY aggregates, filters, sorts, adds headers and recalculates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Grouped data");
  sheet.getRange("A1:C7").values = [
    ["Region", "Sales", "Keep"],
    ["West", 10, true],
    ["East", 20, false],
    ["West", 5, true],
    ["North", 7, true],
    ["East", 3, true],
    ["North", 4, false],
  ];
  sheet.getRange("E1").formulas = [["=_xlfn.GROUPBY(A1:A7,B1:B7,SUM)"]];
  sheet.getRange("E7").formulas = [["=GROUPBY(A1:A7,B1:B7,SUM,,0,-2)"]];
  sheet.getRange("E12").formulas = [["=GROUPBY(A1:A7,B1:B7,SUM,3,0)"]];
  sheet.getRange("E18").formulas = [["=GROUPBY(A2:A7,B2:B7,LAMBDA(group,MAX(group)),0,0,2,C2:C7)"]];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:F4").values, [["East", 23], ["North", 11], ["West", 15], ["Grand Total", 49]]);
  assert.deepEqual(sheet.getRange("E7:F9").values, [["East", 23], ["West", 15], ["North", 11]]);
  assert.deepEqual(sheet.getRange("E12:F15").values, [["Region", "Sales"], ["East", 23], ["North", 11], ["West", 15]]);
  assert.deepEqual(sheet.getRange("E18:F20").values, [["East", 3], ["North", 7], ["West", 10]]);

  sheet.getRange("A24:D27").values = [
    ["West", 2024, 10, 1],
    ["East", 2024, 20, 2],
    ["West", 2024, 5, 3],
    ["West", 2025, 7, 4],
  ];
  sheet.getRange("F24").formulas = [["=GROUPBY(A24:B27,C24:D27,SUM,0,0)"]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("F24:I26").values, [["East", 2024, 20, 2], ["West", 2024, 15, 4], ["West", 2025, 7, 4]]);

  sheet.getRange("B2").values = [[100]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:F4").values, [["East", 23], ["North", 11], ["West", 105], ["Grand Total", 139]]);
});

test("GROUPBY rejects incompatible ranges and unsupported total modes", () => {
  for (const formula of [
    "=GROUPBY(A1:A4,B1:B3,SUM)",
    "=GROUPBY(A1:A3,B1:B3,SUM,,0,,C1:C1)",
    "=GROUPBY(A1:A3,B1:B3,SUM,,2)",
  ]) {
    const workbook = Workbook.create();
    const sheet = workbook.worksheets.add("Invalid grouping");
    sheet.getRange("A1:C4").values = [["Region", "Sales", "Keep"], ["West", 10, true], ["East", 5, false], ["West", 4, true]];
    sheet.getRange("E1").formulas = [[formula]];
    assert.equal(workbook.recalculate().unsupported, 1, formula);
  }
});

test("formula help indexes GROUPBY as a logical aggregation formula", () => {
  const entry = searchFormulaHelp("fx.GROUPBY").results[0];
  assert.equal(entry?.category, "logical");
  assert.equal(entry?.signature, "GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array], [field_relationship])");
  assert.match(entry?.notes?.join(" ") ?? "", /row-major|filter/i);
});

test("information evaluator supports N, NA, and ISNONTEXT without coercing text", () => {
  assert.equal(evaluateFormula("=N(7)", {}), 7);
  assert.equal(evaluateFormula("=N(TRUE())", {}), 1);
  assert.equal(evaluateFormula("=N(FALSE())", {}), 0);
  assert.equal(evaluateFormula('=N("7")', {}), 0);
  assert.equal(evaluateFormula("=ISNONTEXT(7)", {}), true);
  assert.equal(evaluateFormula('=ISNONTEXT("seven")', {}), false);
  assert.equal(evaluateFormula("=ISNONTEXT(A1)", { getCell: () => null }), true);
  assert.equal(evaluateFormula("=ISNONTEXT(1/0)", {}), false);
  assert.equal(evaluateFormula('=IFNA(NA(),"missing")', {}), "missing");
  assert.throws(() => evaluateFormula("=NA(1)", {}), (error) => error.code === "invalid_formula");
});

test("formula help indexes N, NA, and ISNONTEXT as information functions", () => {
  for (const name of ["N", "NA", "ISNONTEXT"]) {
    assert.equal(searchFormulaHelp(`fx.${name}`).results[0]?.category, "information");
  }
});

test("formula help documents SUBTOTAL's visible-row modes", () => {
  const entry = searchFormulaHelp("fx.SUBTOTAL").results[0];
  assert.equal(entry?.category, "statistical");
  assert.equal(entry?.signature, "SUBTOTAL(function_num, ref1, [ref2], ...)");
  assert.match(entry?.notes?.join(" ") ?? "", /AutoFilter-excluded rows are always omitted/i);
  assert.match(entry?.notes?.join(" ") ?? "", /nested SUBTOTAL formulas are ignored/i);
});

test("logical evaluator supports XOR and lazy SWITCH selection", () => {
  assert.equal(evaluateBuiltinFunction("XOR", [[true, false, true]], [true, false, true]), false);
  assert.equal(evaluateBuiltinFunction("XOR", [[true, false]], [true, false]), true);
  assert.equal(evaluateFormula("=TRUE()", {}), true);
  assert.equal(evaluateFormula("=FALSE()", {}), false);
  assert.equal(evaluateFormula('=SWITCH(2, 1, "one", 2, "two", "other")', {}), "two");
  assert.equal(evaluateFormula('=SWITCH(3, 1, "one", 2, "two", "other")', {}), "other");
  assert.equal(evaluateFormula('=SWITCH(2, 1, "one", 2, "two", 1/0)', {}), "two");
});

test("text evaluator supports TEXTBEFORE and TEXTAFTER delimiter modes", () => {
  assert.equal(evaluateBuiltinFunction("TEXTBEFORE", ["alpha-beta-gamma", "-", 2], []), "alpha-beta");
  assert.equal(evaluateBuiltinFunction("TEXTBEFORE", ["a:b:c", ":", -1], []), "a:b");
  assert.equal(evaluateBuiltinFunction("TEXTAFTER", ["a:b:c", ":", -1], []), "c");
  assert.equal(evaluateBuiltinFunction("TEXTAFTER", ["Alpha/Beta", "/", 1, 1], []), "Beta");
  assert.equal(evaluateBuiltinFunction("TEXTBEFORE", ["alpha", "-", 1, 0, false, "missing"], []), "missing");
  assert.equal(evaluateBuiltinFunction("TEXTBEFORE", ["alpha", "-", 1, 0, true], []), "alpha");
  assert.equal(evaluateBuiltinFunction("TEXTAFTER", ["alpha", "-", 1, 0, true], []), "");
  assert.equal(evaluateBuiltinFunction("TEXTBEFORE", ["alpha", "", 1], []), "");
  assert.equal(evaluateBuiltinFunction("TEXTAFTER", ["alpha", "", 1], []), "alpha");
});

test("TEXTSPLIT returns horizontal and vertical dynamic arrays with optional empty arguments", () => {
  assert.deepEqual(evaluateFormula('=TEXTSPLIT("a,b,,c",",")', {}), [["a", "b", "", "c"]]);
  assert.deepEqual(evaluateFormula('=TEXTSPLIT("a,b,,c",",",,TRUE)', {}), [["a", "b", "c"]]);
  assert.deepEqual(evaluateFormula('=TEXTSPLIT("a;b",,";")', {}), [["a"], ["b"]]);
  assert.deepEqual(evaluateFormula('=TEXTSPLIT("A<sep>B<SEP>C","<sep>",,FALSE,1)', {}), [["A", "B", "C"]]);
  assert.throws(() => evaluateFormula('=TEXTSPLIT("",",",,TRUE)', {}), (error) => error.code === "unsupported_formula");
});

test("TEXTSPLIT combines row and column delimiters, pads explicit values, and rejects unsupported jagged defaults", () => {
  assert.deepEqual(evaluateFormula('=TEXTSPLIT("a,b;c",",",";",FALSE,0,"")', {}), [["a", "b"], ["c", ""]]);
  assert.throws(() => evaluateFormula('=TEXTSPLIT("a,b;c",",",";")', {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula('=TEXTSPLIT("a,b","")', {}), (error) => error.code === "invalid_formula");
});

test("TEXTSPLIT spills through workbook recalculation and appears in formula help", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Split");
  sheet.getRange("A1:A2").values = [["North,East"], ["one;two"]];
  sheet.getRange("C1:C2").formulas = [['=TEXTSPLIT(A1,",")'], ['=TEXTSPLIT(A2,,";")']];
  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:D1").values, [["North", "East"]]);
  assert.deepEqual(sheet.getRange("C2:C3").values, [["one"], ["two"]]);
  const help = searchFormulaHelp("fx.TEXTSPLIT");
  assert.equal(help.results[0]?.category, "text");
  assert.equal(help.results[0]?.signature, "TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])");
  assert.ok(help.results[0]?.notes.some((note) => note.includes("inline array constants")));
});

test("date evaluator supports week numbers and ISO week numbering", () => {
  assert.equal(evaluateBuiltinFunction("WEEKNUM", [44197], []), 1);
  assert.equal(evaluateBuiltinFunction("WEEKNUM", [44199, 2], []), 1);
  assert.equal(evaluateBuiltinFunction("WEEKNUM", [44197, 21], []), 53);
  assert.equal(evaluateBuiltinFunction("ISOWEEKNUM", [44197], []), 53);
  assert.equal(evaluateBuiltinFunction("ISOWEEKNUM", [44200], []), 1);
});

test("date evaluator supports date differences, 360-day conventions, and year fractions", () => {
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,1,1),DATE(2003,1,1),"Y")', {}), 2);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,6,1),DATE(2002,8,15),"D")', {}), 440);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,6,1),DATE(2002,8,15),"M")', {}), 14);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,6,1),DATE(2002,8,15),"MD")', {}), 14);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,6,1),DATE(2002,8,15),"YM")', {}), 2);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2001,6,1),DATE(2002,8,15),"YD")', {}), 75);
  assert.equal(evaluateFormula('=DATEDIF(DATE(2021,1,31),DATE(2021,3,1),"M")', {}), 1);
  assert.equal(evaluateFormula('=DAYS360(DATE(2021,1,31),DATE(2021,2,28))', {}), 30);
  assert.equal(evaluateFormula('=DAYS360(DATE(2021,1,31),DATE(2021,2,28),FALSE)', {}), 30);
  assert.equal(evaluateFormula('=DAYS360(DATE(2021,1,31),DATE(2021,2,28),TRUE)', {}), 28);
  assert.equal(evaluateFormula('=YEARFRAC(DATE(2021,1,31),DATE(2021,2,28),0)', {}), 30 / 360);
  assert.equal(evaluateFormula('=YEARFRAC(DATE(2021,1,31),DATE(2021,2,28),4)', {}), 28 / 360);
  assert.equal(evaluateFormula('=DAYS360(DATE(2011,1,1),DATE(2011,12,31))', {}), 360);
  assert.equal(evaluateFormula('=YEARFRAC(DATE(2020,1,1),DATE(2021,1,1),3)', {}), 366 / 365);
  assert.equal(evaluateFormula('=YEARFRAC(DATE(2020,1,1),DATE(2021,1,1),2)', {}), 366 / 360);
  assert.ok(Math.abs(evaluateFormula('=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),1)', {}) - 0.5765027322404371) < 1e-12);
  assert.throws(() => evaluateFormula('=DATEDIF(DATE(2022,1,1),DATE(2021,1,1),"D")', {}), (error) => error.code === "unsupported_formula");
});

test("date evaluator supports weekend-aware business-day calculations", () => {
  const friday = 44197;
  const monday = 44200;
  assert.equal(evaluateFormula("=NETWORKDAYS(44197,44202)", {}), 4);
  assert.equal(evaluateFormula("=NETWORKDAYS(44202,44197)", {}), -4);
  assert.equal(evaluateFormula("=NETWORKDAYS(44197,44202,44201)", {}), 3);
  assert.equal(evaluateFormula('=NETWORKDAYS.INTL(44197,44202,"0000011")', {}), 4);
  assert.equal(evaluateFormula('=NETWORKDAYS.INTL(44197,44202,11)', {}), 5);
  assert.equal(evaluateFormula('=WORKDAY(44197,1)', {}), monday);
  assert.equal(evaluateFormula('=WORKDAY(44197,-1)', {}), friday - 1);
  assert.equal(evaluateFormula('=WORKDAY.INTL(44197,1,11)', {}), friday + 1);
  assert.equal(evaluateFormula('=WORKDAY(44197,1,44200)', {}), 44201);
  assert.equal(evaluateFormula('=WORKDAY(44197,0)', {}), friday);
  assert.equal(evaluateFormula('=NETWORKDAYS.INTL(44197,44202,"1111111")', {}), 0);
  assert.throws(() => evaluateFormula('=WORKDAY.INTL(44197,1,"1111111")', {}), (error) => error.code === "unsupported_formula");
});

test("date and business-day formulas recalculate from worksheet inputs", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Calendar");
  sheet.getRange("A1:B1").values = [[44197, 44202]];
  sheet.getRange("D1").values = [[44200]];
  sheet.getRange("C1:C3").formulas = [
    ["=NETWORKDAYS.INTL(A1,B1,\"0000011\",D1)"],
    ["=WORKDAY(A1,1,D1)"],
    ['=DATEDIF(DATEVALUE("2021-01-01"),DATEVALUE("2021-01-06"),"D")'],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[3], [44201], [5]]);
  sheet.getRange("D1").values = [[44201]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C2").values, [[3], [44200]]);
});

test("date and time text conversion handles ISO and explicit clock formats", () => {
  assert.equal(evaluateFormula('=DATEVALUE("2021-01-05")', {}), 44201);
  assert.equal(evaluateFormula('=DATEVALUE("2021/1/5")', {}), 44201);
  assert.equal(evaluateFormula('=DATEVALUE("2021-01-05T18:45")', {}), 44201);
  assert.equal(evaluateFormula('=DATEVALUE("22-Aug-2011")', {}), 40777);
  assert.equal(evaluateFormula('=TIMEVALUE("18:45")', {}), (18 * 60 + 45) / 1440);
  assert.equal(evaluateFormula('=TIMEVALUE("6:45 PM")', {}), (18 * 60 + 45) / 1440);
  assert.equal(evaluateFormula('=TIMEVALUE("2021-01-05 6:45 PM")', {}), (18 * 60 + 45) / 1440);
  assert.throws(() => evaluateFormula('=DATEVALUE("not a date")', {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula('=TIMEVALUE("25:00")', {}), (error) => error.code === "unsupported_formula");
});

test("formula help indexes the expanded date and time family with clear limits", () => {
  for (const name of ["DATEDIF", "DATEVALUE", "DAYS360", "NETWORKDAYS", "NETWORKDAYS.INTL", "TIMEVALUE", "WORKDAY", "WORKDAY.INTL", "YEARFRAC"]) {
    const result = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(result?.name, name);
    assert.equal(result?.category, "date-time");
    assert.ok(result?.signature);
  }
  assert.match(searchFormulaHelp("fx.DATEVALUE").results[0]?.description ?? "", /ISO/i);
});

test("text evaluator supports EXACT, PROPER, REPT, REPLACE, and T", () => {
  assert.equal(evaluateBuiltinFunction("EXACT", ["Ruxex", "Ruxex"], []), true);
  assert.equal(evaluateBuiltinFunction("EXACT", ["Ruxex", "RUXEX"], []), false);
  assert.equal(evaluateBuiltinFunction("PROPER", ["rUXEX spreadsheet"], []), "Ruxex Spreadsheet");
  assert.equal(evaluateBuiltinFunction("REPT", ["ab", 3], []), "ababab");
  assert.equal(evaluateBuiltinFunction("REPLACE", ["abcdefgh", 3, 4, "-"], []), "ab-gh");
  assert.equal(evaluateBuiltinFunction("T", [42], []), "");
  assert.equal(evaluateBuiltinFunction("T", ["text"], []), "text");
});

test("math evaluator supports Excel multiple rounding and integer division", () => {
  assert.equal(evaluateFormula("=CEILING.MATH(24.3,5)", {}), 25);
  assert.equal(evaluateFormula("=CEILING.MATH(-8.1,2)", {}), -8);
  assert.equal(evaluateFormula("=CEILING.MATH(-5.5,2,-1)", {}), -6);
  assert.equal(evaluateFormula("=FLOOR.MATH(-6.7)", {}), -7);
  assert.equal(evaluateFormula("=FLOOR.MATH(-6.3,1,-1)", {}), -6);
  assert.equal(evaluateFormula("=MROUND(10,3)", {}), 9);
  assert.equal(evaluateFormula("=MROUND(1.3,0.2)", {}), 1.4);
  assert.equal(evaluateFormula("=QUOTIENT(-10,3)", {}), -3);
  assert.throws(() => evaluateFormula("=MROUND(5,-2)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=QUOTIENT(1,0)", {}), (error) => error.code === "unsupported_formula");
});

test("hyperbolic formulas evaluate and enforce Excel domains", () => {
  assert.equal(evaluateFormula("=ACOSH(1)", {}), 0);
  assert.ok(Math.abs(evaluateFormula("=ACOSH(COSH(2))", {}) - 2) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=ASINH(-SINH(2))", {}) + 2) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=ATANH(TANH(0.4))", {}) - 0.4) < 1e-12);
  assert.equal(evaluateFormula("=COSH(0)", {}), 1);
  assert.equal(evaluateFormula("=SINH(0)", {}), 0);
  assert.ok(Math.abs(evaluateFormula("=TANH(1)", {}) - 0.7615941559557649) < 1e-12);
  assert.throws(() => evaluateFormula("=ACOSH(0.9)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=ATANH(1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=ATANH(-1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=SINH(1,2)", {}), (error) => error.code === "invalid_formula");
  for (const [name, signature] of [
    ["ACOSH", "ACOSH(number)"], ["ASINH", "ASINH(number)"], ["ATANH", "ATANH(number)"],
    ["COSH", "COSH(number)"], ["SINH", "SINH(number)"], ["TANH", "TANH(number)"],
  ]) assert.equal(searchFormulaHelp(`fx.${name}`).results[0]?.signature, signature);
});

test("inverse, reciprocal, and remaining hyperbolic trig formulas follow Excel domains", () => {
  assert.equal(evaluateFormula("=ACOT(0)", {}), Math.PI / 2);
  assert.ok(Math.abs(evaluateFormula("=ACOT(2)", {}) - Math.atan2(1, 2)) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=ACOTH(2)", {}) - Math.log(3) / 2) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=ACOTH(-2)", {}) + Math.log(3) / 2) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=COT(PI()/4)", {}) - 1) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=CSC(PI()/2)", {}) - 1) < 1e-12);
  assert.equal(evaluateFormula("=SEC(0)", {}), 1);
  assert.ok(Math.abs(evaluateFormula("=COTH(1)", {}) - 1.3130352854993312) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=CSCH(1)", {}) - 0.8509181282393216) < 1e-12);
  assert.equal(evaluateFormula("=SECH(0)", {}), 1);
  for (const formula of ["=ACOTH(1)", "=ACOTH(-1)", "=COT(0)", "=CSC(0)", "=COTH(0)", "=CSCH(0)"]) {
    assert.throws(() => evaluateFormula(formula, {}), (error) => error.code === "unsupported_formula", formula);
  }
  for (const formula of ["=COT(134217728)", "=CSC(134217728)", "=SEC(134217728)", "=COTH(134217728)", "=CSCH(134217728)", "=SECH(134217728)"]) {
    assert.throws(() => evaluateFormula(formula, {}), (error) => error.code === "unsupported_formula", formula);
  }
  for (const name of ["ACOT", "ACOTH", "COT", "COTH", "CSC", "CSCH", "SEC", "SECH"]) {
    const result = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(result?.name, name);
    assert.equal(result?.category, "math-trig");
    assert.equal(result?.signature, `${name}(number)`);
  }
});

test("math evaluator supports integer divisors, factorials, combinations, and permutations", () => {
  assert.equal(evaluateFormula("=GCD(24,36,18)", {}), 6);
  assert.equal(evaluateFormula("=GCD(7.9,0)", {}), 7);
  assert.equal(evaluateFormula("=LCM(5,2,6)", {}), 30);
  assert.equal(evaluateFormula("=LCM(24,36)", {}), 72);
  assert.equal(evaluateFormula("=LCM(10,0)", {}), 0);
  assert.equal(evaluateFormula("=FACT(5)", {}), 120);
  assert.equal(evaluateFormula("=FACT(1.9)", {}), 1);
  assert.equal(evaluateFormula("=FACTDOUBLE(7)", {}), 105);
  assert.equal(evaluateFormula("=COMBIN(8,2)", {}), 28);
  assert.equal(evaluateFormula("=COMBINA(4,3)", {}), 20);
  assert.equal(evaluateFormula("=PERMUT(3,2)", {}), 6);
  assert.equal(evaluateFormula("=PERMUTATIONA(3,2)", {}), 9);
  assert.equal(evaluateFormula("=COMBIN(0,0)", {}), 1);
  assert.throws(() => evaluateFormula("=GCD(-1,2)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=LCM(2^53,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=FACT(-1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=COMBIN(4,5)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=PERMUT(0,0)", {}), (error) => error.code === "unsupported_formula");
});

test("Workbook recalculates the integer and combinatorics function family", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Math");
  sheet.getRange("A1:A3").values = [[24], [36], [18]];
  sheet.getRange("B1").values = [[4]];
  sheet.getRange("C1:C5").formulas = [
    ["=GCD(A1:A3)"],
    ["=LCM(A1,A2)"],
    ["=FACT(B1)"],
    ["=COMBIN(8,2)"],
    ["=PERMUTATIONA(3,2)"],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C5").values, [[6], [72], [24], [28], [9]]);
  sheet.getRange("A3").values = [[12]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.equal(sheet.getRange("C1").values[0][0], 12);
});

test("formula help indexes the added math and trigonometry functions", () => {
  for (const name of ["GCD", "LCM", "FACT", "FACTDOUBLE", "COMBIN", "COMBINA", "PERMUT", "PERMUTATIONA"]) {
    const result = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(result?.name, name);
    assert.equal(result?.category, "math-trig");
    assert.ok(result?.signature);
  }
});

test("statistical evaluator supports descriptive and paired regression functions", () => {
  const xs = [1, 2, 3];
  const ys = [3, 5, 8];
  assert.equal(evaluateBuiltinFunction("AVEDEV", [xs], xs), 2 / 3);
  assert.equal(evaluateBuiltinFunction("DEVSQ", [xs], xs), 2);
  assert.equal(evaluateBuiltinFunction("GEOMEAN", [[1, 4, 16]], [1, 4, 16]), 4);
  assert.ok(Math.abs(evaluateBuiltinFunction("HARMEAN", [[1, 2, 4]], [1, 2, 4]) - 12 / 7) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("CORREL", [ys, xs], ys) - 0.9933992677987828) < 1e-12);
  assert.equal(evaluateBuiltinFunction("CORREL", [[3, "skip", 7], [1, null, 3]], [3, "skip", 7]), 1);
  assert.ok(Math.abs(evaluateBuiltinFunction("PEARSON", [ys, xs], ys) - 0.9933992677987828) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("COVARIANCE.P", [ys, xs], ys) - 5 / 3) < 1e-12);
  assert.equal(evaluateBuiltinFunction("COVARIANCE.S", [ys, xs], ys), 2.5);
  assert.equal(evaluateBuiltinFunction("SLOPE", [ys, xs], ys), 2.5);
  assert.ok(Math.abs(evaluateBuiltinFunction("INTERCEPT", [ys, xs], ys) - 1 / 3) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("RSQ", [ys, xs], ys) - 0.9868421052631579) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("STEYX", [ys, xs], ys) - Math.sqrt(1 / 6)) < 1e-12);
  assert.throws(() => evaluateBuiltinFunction("CORREL", [[1, 2], [1]], [1, 2]), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("SLOPE", [[3, 5], [2, 2]], [3, 5]), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("GEOMEAN", [[1, 0]], [1, 0]), (error) => error.code === "unsupported_formula");
});

test("skewness and kurtosis functions match Excel sample and population formulas", () => {
  const data = [3, 4, 5, 2, 3, 4, 5, 6, 4, 7];
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Statistics");
  sheet.getRange("A1:A10").values = data.map((value) => [value]);
  sheet.getRange("B1:B3").formulas = [["=SKEW(A1:A10)"], ["=SKEW.P(A1:A10)"], ["=KURT(A1:A10)"]];
  assert.ok(Math.abs(sheet.getRange("B1").values[0][0] - 0.359543) < 1e-6);
  assert.ok(Math.abs(sheet.getRange("B2").values[0][0] - 0.303193) < 1e-6);
  assert.ok(Math.abs(sheet.getRange("B3").values[0][0] + 0.151799637) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=SKEW.P({3,4,5,2,3,4,5,6,4,7})", {}) - 0.303193) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=KURT({3,4,5,2,3,4,5,6,4,7})", {}) + 0.151799637) < 1e-8);
  assert.ok(Math.abs(evaluateFormula('=SKEW(1,2,"3",TRUE())', {}) - evaluateFormula("=SKEW({1,2,3,1})", {})) < 1e-12);
  assert.throws(() => evaluateFormula("=SKEW({1,2})", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=SKEW.P({1,2})", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=KURT({1,2,3})", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=SKEW({5,5,5})", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=KURT({5,5,5,5})", {}), (error) => error.code === "unsupported_formula");
  assert.equal(searchFormulaHelp("fx.SKEW").results[0]?.signature, "SKEW(number1, [number2], ...)");
  assert.equal(searchFormulaHelp("fx.SKEW.P").results[0]?.signature, "SKEW.P(number1, [number2], ...)");
  assert.equal(searchFormulaHelp("fx.KURT").results[0]?.signature, "KURT(number1, [number2], ...)");
  sheet.getRange("A1").values = [[10]];
  assert.notEqual(sheet.getRange("B1").values[0][0], 0.359543);
});

test("Student t-distribution and inverse functions match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=T.DIST(60,1,TRUE)", {}) - 0.99469533) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=T.DIST(8,3,FALSE)", {}) - 0.00073691) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=T.DIST(-1.96,60,TRUE)", {}) - 0.027322465) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=T.DIST.2T(1.959999998,60)", {}) - 0.05464493) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=T.DIST.RT(1.959999998,60)", {}) - 0.027322465) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=T.INV(0.75,2)", {}) - 0.8164966) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=T.INV.2T(0.546449,60)", {}) - 0.606533076) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=TDIST(1.959999998,60,2)", {}) - 0.05464493) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=TDIST(1.959999998,60,1)", {}) - 0.027322465) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=TINV(0.05464,60)", {}) - 1.96) < 1e-3);
  assert.equal(evaluateFormula("=T.DIST.RT(0,4)", {}), 0.5);
  assert.equal(evaluateFormula("=T.DIST.2T(0,4)", {}), 1);
  assert.equal(evaluateFormula("=T.INV.2T(1,4)", {}), 0);
  assert.throws(() => evaluateFormula("=T.DIST(1,0,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=T.DIST(1,3,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=T.DIST.2T(-1,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=TDIST(-1,3,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=TDIST(1,3,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=T.INV(0,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=T.INV.2T(0,3)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["T.DIST", "T.DIST(x, deg_freedom, cumulative)"],
    ["T.DIST.2T", "T.DIST.2T(x, deg_freedom)"],
    ["T.DIST.RT", "T.DIST.RT(x, deg_freedom)"],
    ["T.INV", "T.INV(probability, deg_freedom)"],
    ["T.INV.2T", "T.INV.2T(probability, deg_freedom)"],
    ["TDIST", "TDIST(x, deg_freedom, tails)"],
    ["TINV", "TINV(probability, deg_freedom)"],
  ]) assert.equal(searchFormulaHelp(`fx.${name}`).results[0]?.signature, signature);
});

test("T.TEST evaluates paired and two-sample Student tests", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Samples");
  sheet.getRange("A1:B9").values = [
    [3, 6], [4, 19], [5, 3], [8, 2], [9, 14], [1, 4], [2, 5], [4, 17], [5, 1],
  ];
  sheet.getRange("C1:C6").formulas = [
    ["=T.TEST(A1:A9,B1:B9,2,1)"],
    ["=T.TEST(A1:A9,B1:B9,1,1)"],
    ["=T.TEST(A1:A9,B1:B9,2,2)"],
    ["=T.TEST(A1:A9,B1:B9,2,3)"],
    ["=T.TEST(A1:A9,B1:B9,2.9,1.8)"],
    ["=T.TEST(A1:A9,B1:B9,2,3)"]
  ];
  const values = sheet.getRange("C1:C6").values.flat();
  assert.ok(Math.abs(values[0] - 0.196016) < 1e-6);
  assert.ok(Math.abs(values[1] * 2 - values[0]) < 1e-12);
  assert.ok(values[2] > 0 && values[2] < 1);
  assert.ok(values[3] > 0 && values[3] < 1);
  assert.equal(values[4], values[0]);
  assert.equal(values[5], values[3]);
  sheet.getRange("A1").values = [[30]];
  assert.notEqual(sheet.getRange("C1").values[0][0], values[0]);
  assert.throws(() => evaluateFormula("=T.TEST({1,2},{1,2,3},2,1)", {}), (error) => error.code === "lookup_not_found");
  assert.throws(() => evaluateFormula("=T.TEST({1,2},{3,4},3,2)", {}), (error) => error.code === "unsupported_formula");
  const equalVarianceResult = evaluateFormula("=T.TEST({1,2},{2,3,7},2,2)", {});
  const pooledVarianceExpected = evaluateFormula("=T.DIST.2T(ABS(AVERAGE({1,2})-AVERAGE({2,3,7}))/SQRT(((VAR.S({1,2})+2*VAR.S({2,3,7}))/3)*(1/2+1/3)),3)", {});
  assert.ok(Math.abs(equalVarianceResult - pooledVarianceExpected) < 1e-12);
  assert.equal(searchFormulaHelp("fx.T.TEST").results[0]?.signature, "T.TEST(array1, array2, tails, type)");
});

test("F distribution and F-test functions match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=F.DIST(15.2069,6,4,TRUE)", {}) - 0.99) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=F.DIST(15.2069,6,4,FALSE)", {}) - 0.0012238) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=F.DIST.RT(15.2068649,6,4)", {}) - 0.01) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=F.INV(0.01,6,4)", {}) - 0.10930991) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=F.INV.RT(0.01,6,4)", {}) - 15.20686) < 1e-5);
  assert.ok(Math.abs(evaluateFormula("=FDIST(15.20686486,6,4)", {}) - 0.01) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=FINV(0.01,6,4)", {}) - 15.20686) < 1e-5);
  assert.ok(Math.abs(evaluateFormula("=F.TEST({6,7,9,15,21},{20,28,31,38,40})", {}) - 0.64831785) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=FTEST({6,7,9,15,21},{20,28,31,38,40})", {}) - 0.64831785) < 1e-8);
  assert.equal(evaluateFormula("=F.DIST.RT(0,6,4)", {}), 1);
  assert.equal(evaluateFormula("=F.DIST(0,6,4,TRUE)", {}), 0);
  assert.ok(Math.abs(evaluateFormula("=F.INV(F.DIST(2.5,6,4,TRUE),6,4)", {}) - 2.5) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=F.INV.RT(F.DIST.RT(2.5,6,4),6,4)", {}) - 2.5) < 1e-8);
  assert.equal(evaluateFormula("=F.INV(0,6,4)", {}), 0);
  assert.equal(evaluateFormula("=F.INV.RT(1,6,4)", {}), 0);
  assert.throws(() => evaluateFormula("=F.DIST(-1,6,4,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=F.DIST.RT(-1,6,4)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=F.DIST(1,0,4,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=F.TEST({1,1},{2,3})", {}), (error) => error.code === "unsupported_formula");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Variance");
  sheet.getRange("A1:B5").values = [[6, 20], [7, 28], [9, 31], [15, 38], [21, 40]];
  sheet.getRange("C1").formulas = [["=F.TEST(A1:A5,B1:B5)"]];
  const originalResult = sheet.getRange("C1").values[0][0];
  assert.ok(Math.abs(originalResult - 0.64831785) < 1e-8);
  sheet.getRange("A1").values = [[30]];
  assert.notEqual(sheet.getRange("C1").values[0][0], originalResult);
  for (const [name, signature] of [
    ["F.DIST", "F.DIST(x, deg_freedom1, deg_freedom2, cumulative)"],
    ["F.DIST.RT", "F.DIST.RT(x, deg_freedom1, deg_freedom2)"],
    ["F.INV", "F.INV(probability, deg_freedom1, deg_freedom2)"],
    ["F.INV.RT", "F.INV.RT(probability, deg_freedom1, deg_freedom2)"],
    ["F.TEST", "F.TEST(array1, array2)"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("chi-square distributions, inverses, and tests match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=CHISQ.DIST(0.5,1,TRUE)", {}) - 0.52049988) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.DIST(2,3,FALSE)", {}) - 0.20755375) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.DIST.RT(18.307,10)", {}) - 0.0500006) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.INV(0.93,1)", {}) - 3.283020286) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.INV(0.6,2)", {}) - 1.832581464) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.INV.RT(0.050001,10)", {}) - 18.306973) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=CHIDIST(18.307,10)", {}) - 0.0500006) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=CHIINV(0.050001,10)", {}) - 18.306973) < 1e-6);
  const actual = "{58,35;11,25;10,23}";
  const expected = "{45.35,47.65;17.56,18.44;16.09,16.91}";
  assert.ok(Math.abs(evaluateFormula(`=CHISQ.TEST(${actual},${expected})`, {}) - 0.0003082) < 1e-7);
  assert.ok(Math.abs(evaluateFormula(`=CHITEST(${actual},${expected})`, {}) - 0.0003082) < 1e-7);
  assert.equal(evaluateFormula("=CHISQ.DIST.RT(0,3)", {}), 1);
  assert.equal(evaluateFormula("=CHISQ.DIST(0,3,TRUE)", {}), 0);
  assert.equal(evaluateFormula("=CHISQ.INV(0,3)", {}), 0);
  assert.equal(evaluateFormula("=CHISQ.INV.RT(1,3)", {}), 0);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.INV(CHISQ.DIST(2.5,3,TRUE),3)", {}) - 2.5) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CHISQ.INV.RT(CHISQ.DIST.RT(2.5,3),3)", {}) - 2.5) < 1e-8);
  assert.throws(() => evaluateFormula("=CHISQ.DIST(-1,3,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=CHISQ.DIST(1,0,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=CHISQ.DIST(1,3,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=CHISQ.TEST({1,2},{1,2,3})", {}), (error) => error.code === "lookup_not_found");
  assert.throws(() => evaluateFormula("=CHISQ.TEST({1},{1})", {}), (error) => error.code === "lookup_not_found");
  assert.throws(() => evaluateFormula("=CHISQ.TEST({1,2;2,1},{1,0;1,2})", {}), (error) => error.code === "unsupported_formula");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ChiSquare");
  sheet.getRange("A1:B3").values = [[58, 35], [11, 25], [10, 23]];
  sheet.getRange("D1:E3").values = [[45.35, 47.65], [17.56, 18.44], [16.09, 16.91]];
  sheet.getRange("G1").formulas = [["=CHISQ.TEST(A1:B3,D1:E3)"]];
  const originalResult = sheet.getRange("G1").values[0][0];
  assert.ok(Math.abs(originalResult - 0.0003082) < 1e-7);
  sheet.getRange("A1").values = [[30]];
  assert.notEqual(sheet.getRange("G1").values[0][0], originalResult);
  for (const [name, signature] of [
    ["CHISQ.DIST", "CHISQ.DIST(x, deg_freedom, cumulative)"],
    ["CHISQ.DIST.RT", "CHISQ.DIST.RT(x, deg_freedom)"],
    ["CHISQ.INV", "CHISQ.INV(probability, deg_freedom)"],
    ["CHISQ.INV.RT", "CHISQ.INV.RT(probability, deg_freedom)"],
    ["CHISQ.TEST", "CHISQ.TEST(actual_range, expected_range)"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("gamma and exponential distributions match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=GAMMA.DIST(10.00001131,9,2,FALSE)", {}) - 0.032639) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=GAMMA.DIST(10.00001131,9,2,TRUE)", {}) - 0.068094) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=GAMMA.INV(0.068094,9,2)", {}) - 10.0000112) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=GAMMADIST(10.00001131,9,2,TRUE)", {}) - 0.068094) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=GAMMAINV(0.068094,9,2)", {}) - 10.0000112) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=GAMMA(5)", {}) - 24) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=GAMMALN(4)", {}) - 1.791759469228055) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=GAMMALN.PRECISE(4)", {}) - 1.791759469228055) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=EXPON.DIST(0.2,10,TRUE)", {}) - 0.86466472) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=EXPON.DIST(0.2,10,FALSE)", {}) - 1.35335283) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=EXPONDIST(0.2,10,TRUE)", {}) - 0.86466472) < 1e-8);
  assert.throws(() => evaluateFormula("=GAMMA.DIST(-1,2,3,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=GAMMA.DIST(1,0,3,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=GAMMA.INV(1.1,2,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=EXPON.DIST(1,0,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=GAMMALN(0)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["GAMMA.DIST", "GAMMA.DIST(x, alpha, beta, cumulative)"],
    ["GAMMA.INV", "GAMMA.INV(probability, alpha, beta)"],
    ["EXPON.DIST", "EXPON.DIST(x, lambda, cumulative)"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("beta distributions, inverses, and compatibility names match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=BETA.DIST(2,8,10,TRUE,1,3)", {}) - 0.6854706) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BETA.DIST(2,8,10,FALSE,1,3)", {}) - 1.4837646) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BETA.INV(0.685470581,8,10,1,3)", {}) - 2) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BETADIST(2,8,10,1,3)", {}) - 0.6854706) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BETAINV(0.685470581,8,10,1,3)", {}) - 2) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BETA.DIST(0.5,2,3,TRUE)", {}) - 0.6875) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=BETA.DIST(0.5,2,3,FALSE)", {}) - 1.5) < 1e-12);
  assert.equal(evaluateFormula("=BETA.INV(1,2,3)", {}), 1);
  assert.throws(() => evaluateFormula("=BETA.INV(0,2,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BETA.DIST(0.5,0,3,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BETA.DIST(4,2,3,TRUE,1,3)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BETA.DIST(2,2,3,TRUE,1,1)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["BETA.DIST", "BETA.DIST(x, alpha, beta, cumulative, [A], [B])"],
    ["BETA.INV", "BETA.INV(probability, alpha, beta, [A], [B])"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("binomial distributions, range probabilities, inverses, and aliases match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST(6,10,0.5,FALSE)", {}) - 0.2050781) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST(6,10,0.5,TRUE)", {}) - 0.828125) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST.RANGE(60,0.75,48)", {}) - 0.084) < 5e-4);
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST.RANGE(60,0.75,45,50)", {}) - 0.524) < 5e-4);
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST.RANGE(10,0.5,3,)", {}) - 0.1171875) < 1e-12);
  assert.equal(evaluateFormula("=BINOM.INV(6,0.5,0.75)", {}), 4);
  assert.ok(Math.abs(evaluateFormula("=BINOMDIST(6,10,0.5,FALSE)", {}) - 0.2050781) < 1e-7);
  assert.equal(evaluateFormula("=CRITBINOM(6,0.5,0.75)", {}), 4);
  assert.equal(evaluateFormula("=BINOM.DIST(0.9,3.9,0,TRUE)", {}), 1);
  assert.equal(evaluateFormula("=BINOM.DIST(3,3,1,TRUE)", {}), 1);
  assert.ok(Math.abs(evaluateFormula("=BINOM.DIST.RANGE(10,0.5,0,10)", {}) - 1) < 1e-12);
  assert.throws(() => evaluateFormula("=BINOM.DIST(-1,10,0.5,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BINOM.DIST(2,1,0.5,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BINOM.DIST.RANGE(10,0.5,8,7)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BINOM.INV(6,0.5,1)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["BINOM.DIST", "BINOM.DIST(number_s, trials, probability_s, cumulative)"],
    ["BINOM.DIST.RANGE", "BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2])"],
    ["BINOM.INV", "BINOM.INV(trials, probability_s, alpha)"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("Poisson and negative binomial distributions match Excel examples", () => {
  assert.ok(Math.abs(evaluateFormula("=POISSON.DIST(2,5,TRUE)", {}) - 0.124652) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=POISSON.DIST(2,5,FALSE)", {}) - 0.08422434) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=POISSON(2,5,TRUE)", {}) - 0.124652) < 1e-6);
  assert.equal(evaluateFormula("=POISSON.DIST(0,0,FALSE)", {}), 1);
  assert.ok(Math.abs(evaluateFormula("=NEGBINOM.DIST(10,5,0.25,FALSE)", {}) - 0.05504866) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=NEGBINOM.DIST(10,5,0.25,TRUE)", {}) - 0.3135141) < 1e-7);
  assert.ok(Math.abs(evaluateFormula("=NEGBINOMDIST(10,5,0.25)", {}) - 0.05504866) < 1e-8);
  assert.throws(() => evaluateFormula("=POISSON.DIST(-1,5,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=POISSON.DIST(2,-1,FALSE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=POISSON.DIST(2,5,1)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=NEGBINOM.DIST(2,0,0.5,TRUE)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=NEGBINOM.DIST(2,5,0.5,1)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["POISSON.DIST", "POISSON.DIST(x, mean, cumulative)"],
    ["NEGBINOM.DIST", "NEGBINOM.DIST(number_f, number_s, probability_s, cumulative)"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});

test("statistical evaluator supports MODE and average ranks", () => {
  assert.equal(evaluateBuiltinFunction("MODE", [[1, 2, 2, 3, 3]], [1, 2, 2, 3, 3]), 2);
  assert.equal(evaluateBuiltinFunction("MODE.SNGL", [[1, 2, 2, 3, 3]], [1, 2, 2, 3, 3]), 2);
  assert.deepEqual(evaluateBuiltinFunction("MODE.MULT", [[1, 2, 2, 3, 3]], [1, 2, 2, 3, 3]), [[2], [3]]);
  assert.throws(() => evaluateBuiltinFunction("MODE.SNGL", [[1, 2, 3]], [1, 2, 3]), (error) => error.code === "lookup_not_found");
  assert.throws(() => evaluateBuiltinFunction("MODE.MULT", [[1, 2, 3]], [1, 2, 3]), (error) => error.code === "lookup_not_found");
  assert.equal(evaluateBuiltinFunction("RANK.AVG", [80, [90, 80, 80, 70]], [80, 90, 80, 80, 70]), 2.5);
  assert.equal(evaluateBuiltinFunction("RANK.AVG", [80, [70, 80, 80, 90], 1], [80, 70, 80, 80, 90, 1]), 2.5);
});

test("A statistical functions include text and logical values in aggregates", () => {
  const values = [2, true, "label", null, 4, false];
  const args = [values];
  assert.equal(evaluateBuiltinFunction("AVERAGEA", args, values), 1.4);
  assert.equal(evaluateBuiltinFunction("MAXA", args, values), 4);
  assert.equal(evaluateBuiltinFunction("MINA", args, values), 0);
  assert.equal(evaluateBuiltinFunction("VARA", args, values), 2.8);
  assert.ok(Math.abs(evaluateBuiltinFunction("VARPA", args, values) - 2.24) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("STDEVA", args, values) - Math.sqrt(2.8)) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("STDEVPA", args, values) - Math.sqrt(2.24)) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("AVERAGEA", [2, true, "4"], [2, true, "4"]) - 7 / 3) < 1e-12);
  assert.equal(evaluateBuiltinFunction("MAXA", [[-4, -1]], [-4, -1]), -1);
  assert.equal(evaluateBuiltinFunction("MINA", [[-4, -1]], [-4, -1]), -4);
  assert.throws(() => evaluateBuiltinFunction("AVERAGEA", ["not a number"], ["not a number"]), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("STDEVA", [[1]], [1]), (error) => error.code === "unsupported_formula");
  assert.equal(evaluateBuiltinFunction("STDEVPA", [[1]], [1]), 0);
});

test("A statistical formulas recalculate from worksheet references", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("InclusiveStats");
  sheet.getRange("A1:A6").values = [[2], [true], ["label"], [null], [4], [false]];
  sheet.getRange("C1:C7").formulas = [
    ["=AVERAGEA(A1:A6)"], ["=MAXA(A1:A6)"], ["=MINA(A1:A6)"],
    ["=STDEVA(A1:A6)"], ["=STDEVPA(A1:A6)"], ["=VARA(A1:A6)"], ["=VARPA(A1:A6)"],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  const results = sheet.getRange("C1:C7").values.map(([value]) => value);
  assert.equal(results[0], 1.4);
  assert.deepEqual(results.slice(1, 3), [4, 0]);
  assert.ok(Math.abs(results[3] - Math.sqrt(2.8)) < 1e-12);
  assert.ok(Math.abs(results[4] - Math.sqrt(2.24)) < 1e-12);
  assert.equal(results[5], 2.8);
  assert.ok(Math.abs(results[6] - 2.24) < 1e-12);
  sheet.getRange("A5").values = [[8]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.equal(sheet.getRange("C1").values[0][0], 2.2);
});

test("normal distribution functions support density, cumulative, inverse, and compatibility names", () => {
  const expectedDensity = Math.exp(-0.5 * (2 / 1.5) ** 2) / (1.5 * Math.sqrt(2 * Math.PI));
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.DIST", [42, 40, 1.5, false], []) - expectedDensity) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.DIST", [42, 40, 1.5, true], []) - 0.9087887802741321) < 1e-10);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORMDIST", [42, 40, 1.5, true], []) - 0.9087887802741321) < 1e-10);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.DIST", [1, true], []) - 0.8413447460685429) < 1e-10);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.DIST", [2, true], []) - 0.9772498680518208) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.DIST", [-2, true], []) - 0.02275013194817921) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.DIST", [1, false], []) - 0.24197072451914337) < 1e-12);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORMSDIST", [1], []) - 0.8413447460685429) < 1e-10);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.INV", [0.9087887802741321, 40, 1.5], []) - 42) < 1e-8);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORMINV", [0.9087887802741321, 40, 1.5], []) - 42) < 1e-8);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.INV", [0.975], []) - 1.959963984540054) < 1e-8);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORM.S.INV", [0.025], []) + 1.959963984540054) < 1e-8);
  assert.ok(Math.abs(evaluateBuiltinFunction("NORMSINV", [0.975], []) - 1.959963984540054) < 1e-8);
  assert.throws(() => evaluateBuiltinFunction("NORM.DIST", [0, 0, 0, true], []), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("NORM.S.INV", [0], []), (error) => error.code === "unsupported_formula");
});

test("normal distribution formulas recalculate after parameter edits and appear in formula help", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Normal");
  sheet.getRange("A1:B1").values = [[40, 1.5]];
  sheet.getRange("D1:D3").formulas = [
    ["=NORM.DIST(42,A1,B1,TRUE)"],
    ["=NORM.S.DIST(1,TRUE)"],
    ["=NORM.S.INV(0.975)"],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("D1").values[0][0] - 0.9087887802741321) < 1e-10);
  sheet.getRange("B1").values = [[3]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("D1").values[0][0] - 0.7475074624530771) < 1e-10);
  for (const name of ["NORM.DIST", "NORM.S.DIST", "NORM.INV", "NORM.S.INV", "NORMDIST", "NORMSDIST", "NORMINV", "NORMSINV"]) {
    const entry = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(entry?.category, "statistical");
    assert.ok(entry?.signature);
    assert.ok(entry?.notes?.length);
  }
});

test("lognormal distribution functions support density, cumulative, inverse, and compatibility names", () => {
  const cumulative = evaluateBuiltinFunction("LOGNORM.DIST", [4, 3.5, 1.2, true], []);
  const density = evaluateBuiltinFunction("LOGNORM.DIST", [4, 3.5, 1.2, false], []);
  assert.ok(Math.abs(cumulative - 0.0390836) < 1e-7);
  assert.ok(Math.abs(density - 0.0176176) < 1e-7);
  assert.equal(evaluateBuiltinFunction("LOGNORMDIST", [4, 3.5, 1.2], []), cumulative);
  assert.ok(Math.abs(evaluateBuiltinFunction("LOGNORM.INV", [cumulative, 3.5, 1.2], []) - 4) < 1e-10);
  assert.ok(Math.abs(evaluateBuiltinFunction("LOGINV", [cumulative, 3.5, 1.2], []) - 4) < 1e-10);
  assert.throws(() => evaluateBuiltinFunction("LOGNORM.DIST", [0, 0, 1, true], []), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("LOGNORM.INV", [1, 0, 1], []), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateBuiltinFunction("LOGNORM.INV", [0.5, 0, 0], []), (error) => error.code === "unsupported_formula");
});

test("lognormal distribution formulas recalculate and appear in formula help", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lognormal");
  sheet.getRange("A1:C1").values = [[4, 3.5, 1.2]];
  sheet.getRange("E1:E3").formulas = [
    ["=LOGNORM.DIST(A1,B1,C1,TRUE)"],
    ["=LOGNORM.INV(E1,B1,C1)"],
    ["=LOGNORMDIST(A1,B1,C1)"],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("E2").values[0][0] - 4) < 1e-10);
  assert.equal(sheet.getRange("E3").values[0][0], sheet.getRange("E1").values[0][0]);
  sheet.getRange("A1").values = [[8]];
  assert.equal(workbook.recalculate().unsupported, 0);
  for (const name of ["LOGNORM.DIST", "LOGNORM.INV", "LOGNORMDIST", "LOGINV"]) {
    const entry = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(entry?.category, "statistical");
    assert.ok(entry?.signature);
    assert.ok(entry?.notes?.length);
  }
});

test("MODE.MULT spills all tied modes and recalculates after source edits", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Modes");
  sheet.getRange("A1:A5").values = [[1], [2], [2], [3], [3]];
  sheet.getRange("C1").formulas = [["=MODE.MULT(A1:A5)"]];
  sheet.getRange("D1").formulas = [["=RANK.AVG(2,A1:A5)"]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C2").values, [[2], [3]]);
  assert.equal(sheet.getRange("D1").values[0][0], 3.5);
  sheet.getRange("A5").values = [[4]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C2").values, [[2], [null]]);
});

test("Workbook recalculates regression statistics when source values change", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Regression");
  sheet.getRange("A1:B3").values = [[1, 3], [2, 5], [3, 8]];
  sheet.getRange("D1:D4").formulas = [
    ["=CORREL(A1:A3,B1:B3)"],
    ["=SLOPE(B1:B3,A1:A3)"],
    ["=INTERCEPT(B1:B3,A1:A3)"],
    ["=STEYX(B1:B3,A1:A3)"],
  ];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("D1").values[0][0] - 0.9933992677987828) < 1e-12);
  assert.equal(sheet.getRange("D2").values[0][0], 2.5);
  assert.ok(Math.abs(sheet.getRange("D3").values[0][0] - 1 / 3) < 1e-12);
  assert.ok(Math.abs(sheet.getRange("D4").values[0][0] - Math.sqrt(1 / 6)) < 1e-12);
  sheet.getRange("B3").values = [[7]];
  assert.equal(workbook.recalculate().unsupported, 0);
  assert.equal(sheet.getRange("D2").values[0][0], 2);
});

test("formula help indexes the new statistical and regression functions", () => {
  for (const name of ["AVERAGEA", "AVEDEV", "CORREL", "COVARIANCE.P", "COVARIANCE.S", "DEVSQ", "GEOMEAN", "HARMEAN", "INTERCEPT", "MAXA", "MINA", "MODE", "MODE.MULT", "MODE.SNGL", "PEARSON", "RANK.AVG", "RSQ", "SLOPE", "STDEVA", "STDEVPA", "STEYX", "VARA", "VARPA"]) {
    const result = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(result?.name, name);
    assert.equal(result?.category, "statistical");
    assert.ok(result?.signature);
    if (["AVERAGEA", "MAXA", "MINA", "MODE.MULT", "RANK.AVG", "STDEVA", "STDEVPA", "VARA", "VARPA"].includes(name)) assert.ok(result?.notes?.length);
  }
});

test("formula help describes multiple rounding and integer division functions", () => {
  const help = searchFormulaHelp("fx.*", { search: "CEILING\\.MATH|FLOOR\\.MATH|MROUND|QUOTIENT", maxResults: 10 });
  assert.deepEqual(help.results.map((entry) => entry.name).sort(), ["CEILING.MATH", "FLOOR.MATH", "MROUND", "QUOTIENT"]);
});

test("math and text evaluators support precise rounding, EVEN, ODD, and CLEAN", () => {
  assert.equal(evaluateFormula("=CEILING.PRECISE(-4.3,2)", {}), -4);
  assert.equal(evaluateFormula("=FLOOR.PRECISE(-3.2,-1)", {}), -4);
  assert.equal(evaluateFormula("=CEILING.PRECISE(3.2,0)", {}), 0);
  assert.equal(evaluateFormula("=EVEN(1.5)", {}), 2);
  assert.equal(evaluateFormula("=EVEN(-1)", {}), -2);
  assert.equal(evaluateFormula("=ODD(0)", {}), 1);
  assert.equal(evaluateFormula("=ODD(-2)", {}), -3);
  assert.equal(evaluateFormula('=CLEAN("a\tb\u001fc\u007f")', {}), "abc\u007f");
  assert.throws(() => evaluateFormula("=EVEN(1,2)", {}), (error) => error.code === "invalid_formula");
});

test("CEILING and FLOOR preserve legacy multiple rounding for negative numbers", () => {
  assert.equal(evaluateFormula("=CEILING(2.5,1)", {}), 3);
  assert.equal(evaluateFormula("=CEILING(-2.5,-2)", {}), -4);
  assert.equal(evaluateFormula("=CEILING(-2.5,2)", {}), -2);
  assert.equal(evaluateFormula("=FLOOR(3.7,2)", {}), 2);
  assert.equal(evaluateFormula("=FLOOR(-2.5,-2)", {}), -2);
  assert.equal(evaluateFormula("=FLOOR(-2.5,2)", {}), -4);
  assert.throws(() => evaluateFormula("=FLOOR(2.5,-2)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=CEILING(1)", {}), (error) => error.code === "invalid_formula");
  assert.throws(() => evaluateFormula("=FLOOR(1,1,1)", {}), (error) => error.code === "invalid_formula");
  assert.equal(evaluateFormula("=CEILING(5,0)", {}), 0);
  assert.equal(evaluateFormula("=FLOOR(5,0)", {}), 0);
  assert.equal(searchFormulaHelp("fx.CEILING").results[0]?.signature, "CEILING(number, significance)");
  assert.equal(searchFormulaHelp("fx.FLOOR").results[0]?.signature, "FLOOR(number, significance)");
});

test("ISO.CEILING uses the absolute significance for either sign", () => {
  assert.equal(evaluateFormula("=ISO.CEILING(4.3,2)", {}), 6);
  assert.equal(evaluateFormula("=ISO.CEILING(-4.3,2)", {}), -4);
  assert.equal(evaluateFormula("=ISO.CEILING(-4.3,-2)", {}), -4);
  assert.equal(evaluateFormula("=ISO.CEILING(4.3,0)", {}), 0);
  assert.equal(searchFormulaHelp("fx.ISO.CEILING").results[0]?.signature, "ISO.CEILING(number, [significance])");
});

test("CUMIPMT and CUMPRINC aggregate loan interest and principal over periods", () => {
  assert.ok(Math.abs(evaluateFormula("=CUMIPMT(0.09/12,360,125000,13,24,0)", {}) - (-11135.23213)) < 1e-5);
  assert.ok(Math.abs(evaluateFormula("=CUMPRINC(0.09/12,360,125000,13,24,0)", {}) - (-934.1071234)) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=CUMIPMT(0.09/12,360,125000,1,1,0)", {}) - (-937.5)) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=CUMPRINC(0.09/12,360,125000,1,1,0)", {}) - (-68.27827118)) < 1e-8);
  assert.equal(evaluateFormula("=CUMIPMT(0.09/12,360,125000,1,1,1)", {}), 0);
  assert.ok(Math.abs(evaluateFormula("=CUMPRINC(0.09/12,360,125000,1,1,1)", {})
    - evaluateFormula("=PMT(0.09/12,360,125000,0,1)", {})) < 1e-8);
  assert.equal(searchFormulaHelp("fx.CUMIPMT").results[0]?.signature, "CUMIPMT(rate, nper, pv, start_period, end_period, type)");
  assert.equal(searchFormulaHelp("fx.CUMPRINC").results[0]?.signature, "CUMPRINC(rate, nper, pv, start_period, end_period, type)");
});

test("cumulative loan payment formulas reject invalid ranges and assumptions", () => {
  for (const formula of [
    "=CUMIPMT(0,12,100,1,2,0)",
    "=CUMPRINC(0.1,0,100,1,2,0)",
    "=CUMIPMT(0.1,12,0,1,2,0)",
    "=CUMPRINC(0.1,12,100,0,2,0)",
    "=CUMIPMT(0.1,12,100,4,3,0)",
    "=CUMPRINC(0.1,12,100,1,13,0)",
    "=CUMIPMT(0.1,100001,100,1,100001,0)",
    "=CUMIPMT(0.1,12,100,1,2,2)",
  ]) {
    assert.throws(() => evaluateFormula(formula, {}), (error) => error.code === "unsupported_formula", formula);
  }
  assert.throws(() => evaluateFormula("=CUMIPMT(0.1,12,100,1,2)", {}), (error) => error.code === "invalid_formula");
  assert.throws(() => evaluateFormula("=CUMPRINC(0.1,12,100,1,2,0,1)", {}), (error) => error.code === "invalid_formula");
});

test("cumulative loan formulas recalculate when their assumptions change", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Loan");
  sheet.getRange("A1:F1").values = [[0.09 / 12, 360, 125_000, 13, 24, 0]];
  sheet.getRange("G1:H1").formulas = [["=CUMIPMT(A1,B1,C1,D1,E1,F1)", "=CUMPRINC(A1,B1,C1,D1,E1,F1)"]];
  const before = sheet.getRange("G1:H1").values[0];
  sheet.getRange("A1").values = [[0.1 / 12]];
  const after = sheet.getRange("G1:H1").values[0];
  assert.notDeepEqual(after, before);
  assert.ok(after.every((value) => Number.isFinite(value)));
});

test("cumulative loan calculations handle intervals beyond 100000 periods without linear work", () => {
  assert.ok(Math.abs(evaluateFormula("=CUMIPMT(0.000001,100001,100000,1,100001,0)", {}) - (-5083.421072215)) < 1e-6);
  assert.ok(Math.abs(evaluateFormula("=CUMPRINC(0.000001,100001,100000,1,100001,0)", {}) - (-100000)) < 1e-7);
});

test("formula help indexes CLEAN, precise rounding, EVEN, and ODD", () => {
  for (const name of ["CEILING.PRECISE", "FLOOR.PRECISE", "EVEN", "ODD", "CLEAN"]) {
    assert.equal(searchFormulaHelp(`fx.${name}`).results[0]?.name, name);
  }
});

test("statistical evaluator supports inclusive and exclusive percentiles and quartiles", () => {
  const evaluate = (formula, values) => evaluateFormula(formula, {
    getCell: (address) => values[address],
    getRange: () => [[values.A1], [values.A2], [values.A3], [values.A4]],
  });
  const values = { A1: 1, A2: 2, A3: 3, A4: 4 };
  assert.equal(evaluate("=PERCENTILE.INC(A1:A4,0.3)", values), 1.9);
  assert.equal(evaluate("=PERCENTILE.EXC(A1:A4,0.3)", values), 1.5);
  assert.equal(evaluate("=QUARTILE.INC(A1:A4,1)", values), 1.75);
  assert.equal(evaluate("=QUARTILE.EXC(A1:A4,1)", { A1: 1, A2: 2, A3: 4, A4: 7 }), 1.25);
  assert.equal(evaluate("=QUARTILE.INC(A1:A4,1.9)", values), 1.75);
  assert.throws(() => evaluate("=PERCENTILE.EXC(A1:A4,0.1)", values), (error) => error.code === "unsupported_formula");
});

test("statistical evaluator supports standard STDEV.S, STDEV.P, VAR.S, and VAR.P names", () => {
  assert.equal(evaluateFormula("=STDEV.S(1,2,3)", {}), 1);
  assert.equal(evaluateFormula("=STDEV.P(1,2,3)", {}), Math.sqrt(2 / 3));
  assert.equal(evaluateFormula("=VAR.S(1,2,3)", {}), 1);
  assert.equal(evaluateFormula("=VAR.P(1,2,3)", {}), 2 / 3);
});

test("formula help indexes percentile, quartile, and modern variance function names", () => {
  for (const name of ["PERCENTILE.INC", "PERCENTILE.EXC", "QUARTILE.INC", "QUARTILE.EXC", "STDEV.S", "STDEV.P", "VAR.S", "VAR.P"]) {
    assert.equal(searchFormulaHelp(`fx.${name}`).results[0]?.name, name);
  }
});

test("engineering functions convert between binary, octal, hexadecimal, and decimal", () => {
  const context = { getCell: () => null, getRange: () => [[null]] };
  const formulas = {
    '=BIN2DEC("1111111111")': -1,
    '=BIN2HEX("1111111111")': "FFFFFFFFFF",
    '=BIN2OCT("1111111111")': "7777777777",
    "=DEC2BIN(-100)": "1110011100",
    "=DEC2HEX(-1)": "FFFFFFFFFF",
    "=DEC2OCT(-1)": "7777777777",
    '=HEX2BIN("FFFFFFFFFF")': "1111111111",
    '=HEX2DEC("FFFFFFFFFF")': -1,
    '=HEX2OCT("FFFFFFFFFF")': "7777777777",
    '=OCT2BIN("7777777777")': "1111111111",
    '=OCT2DEC("7777777777")': -1,
    '=OCT2HEX("7777777777")': "FFFFFFFFFF",
    '=DEC2HEX(10,4)': "000A",
    '=BIN2HEX("1001",4)': "0009",
  };
  for (const [formula, expected] of Object.entries(formulas)) {
    assert.equal(evaluateFormula(formula, context), expected, formula);
  }
});

test("engineering bit functions validate Excel integer limits and handle signed shift counts", () => {
  const context = { getCell: () => null, getRange: () => [[null]] };
  assert.equal(evaluateFormula("=BITAND(13,25)", context), 9);
  assert.equal(evaluateFormula("=BITOR(13,25)", context), 29);
  assert.equal(evaluateFormula("=BITXOR(13,25)", context), 20);
  assert.equal(evaluateFormula("=BITLSHIFT(4,2)", context), 16);
  assert.equal(evaluateFormula("=BITRSHIFT(13,2)", context), 3);
  assert.equal(evaluateFormula("=BITLSHIFT(13,-2)", context), 3);
  assert.equal(evaluateFormula("=BITRSHIFT(4,-2)", context), 16);
  assert.equal(evaluateFormula("=DELTA(5,5)", context), 1);
  assert.equal(evaluateFormula("=DELTA(5,4)", context), 0);
  assert.equal(evaluateFormula("=GESTEP(5,4)", context), 1);
  assert.equal(evaluateFormula("=GESTEP(-1)", context), 0);
  assert.throws(() => evaluateFormula("=BITAND(1.2,3)", context), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=BITLSHIFT(1,54)", context), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula('=BIN2DEC("102")', context), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=DEC2BIN(512)", context), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula('=HEX2DEC("123456789ABC")', context), (error) => error.code === "unsupported_formula");
});

test("PIVOTBY groups rows and columns and includes grand totals", () => {
  const ranges = {
    "A1:A4": [["North"], ["South"], ["North"], ["South"]],
    "B1:B4": [["2025"], ["2025"], ["2026"], ["2026"]],
    "C1:C4": [[10], [20], [30], [40]],
  };
  const context = { getRange: (start, end) => ranges[`${start}:${end}`] };
  assert.deepEqual(
    evaluateFormula("=PIVOTBY(A1:A4,B1:B4,C1:C4,SUM,0,1,,1)", context),
    [["", "2025", "2026", "Grand Total"], ["North", 10, 30, 40], ["South", 20, 40, 60], ["Grand Total", 30, 70, 100]],
  );
});

test("PIVOTBY filters rows and sorts row and column groups", () => {
  const ranges = {
    "A1:A4": [["North"], ["South"], ["North"], ["South"]],
    "B1:B4": [["2025"], ["2025"], ["2026"], ["2026"]],
    "C1:C4": [[10], [20], [30], [40]],
    "D1:D4": [[true], [true], [false], [true]],
  };
  const context = { getRange: (start, end) => ranges[`${start}:${end}`] };
  assert.deepEqual(
    evaluateFormula("=PIVOTBY(A1:A4,B1:B4,C1:C4,SUM,0,0,-1,0,-1,D1:D4)", context),
    [["", "2026", "2025"], ["South", 40, 20], ["North", 0, 10]],
  );
});

test("PIVOTBY accepts a LAMBDA aggregator and places grand totals at the top", () => {
  const ranges = {
    "A1:A4": [["North"], ["South"], ["North"], ["South"]],
    "B1:B4": [["2025"], ["2025"], ["2026"], ["2026"]],
    "C1:C4": [[10], [20], [30], [40]],
  };
  const context = { getRange: (start, end) => ranges[`${start}:${end}`] };
  assert.deepEqual(
    evaluateFormula("=PIVOTBY(A1:A4,B1:B4,C1:C4,LAMBDA(items,SUM(items)),0,-1,,-1)", context),
    [["", "Grand Total", "2025", "2026"], ["Grand Total", 100, 30, 70], ["North", 40, 10, 30], ["South", 60, 20, 40]],
  );
});

test("PIVOTBY spills and recalculates when a source value changes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("PivotBy");
  sheet.getRange("A1:C4").values = [
    ["North", "2025", 10],
    ["South", "2025", 20],
    ["North", "2026", 30],
    ["South", "2026", 40],
  ];
  sheet.getRange("E1").formulas = [["=PIVOTBY(A1:A4,B1:B4,C1:C4,SUM,0,1,,1)"]];
  const initial = workbook.recalculate();
  assert.equal(initial.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:H4").values, [
    ["", "2025", "2026", "Grand Total"],
    ["North", 10, 30, 40],
    ["South", 20, 40, 60],
    ["Grand Total", 30, 70, 100],
  ]);
  sheet.getRange("C1").values = [[15]];
  assert.equal(sheet.getRange("H4").values[0][0], 105);
});

test("PIVOTBY help documents the formula-driven two-axis summary", () => {
  assert.equal(searchFormulaHelp("fx.PIVOTBY").results[0]?.name, "PIVOTBY");
});

test("engineering formula help exposes supported conversion and bitwise operations", () => {
  const help = searchFormulaHelp("fx.*", { search: "BITAND|BITLSHIFT|BIN2DEC|DEC2HEX|DELTA|GESTEP", maxResults: 20 });
  assert.ok(help.results.length >= 6);
  assert.ok(help.results.every((entry) => entry.category === "engineering"));
});

test("Workbook recalculates engineering formulas and keeps base conversions as text", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Engineering");
  sheet.getRange("A1:B2").values = [[13, 25], ["1111111111", null]];
  sheet.getRange("C1:C4").formulas = [
    ["=BITAND(A1,B1)"],
    ["=BITXOR(A1,B1)"],
    ["=BIN2DEC(A2)"],
    ["=DEC2HEX(C3)"],
  ];
  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("C1:C4").values, [[9], [20], [-1], ["FFFFFFFFFF"]]);
});

test("depreciation financial functions match Excel examples", () => {
  assert.equal(evaluateFormula("=SLN(30000,7500,10)", {}), 2250);
  assert.ok(Math.abs(evaluateFormula("=SYD(30000,7500,10,1)", {}) - 4090.909090909091) < 1e-9);
  assert.ok(Math.abs(evaluateFormula("=SYD(30000,7500,10,10)", {}) - 409.09090909090907) < 1e-9);
  assert.ok(Math.abs(evaluateFormula("=DB(1000000,100000,6,1,7)", {}) - 186083.33333333334) < 1e-8);
  assert.ok(Math.abs(evaluateFormula("=DDB(2400,300,10,2,1.5)", {}) - 306) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=DDB(2400,300,10,10)", {}) - 22.12) < 0.01);
  assert.ok(Math.abs(evaluateFormula("=VDB(2400,300,10,0,1)", {}) - 480) < 1e-12);
  assert.ok(Math.abs(evaluateFormula("=VDB(2400,300,120,6,18)", {}) - 396.31) < 0.01);
  assert.ok(Math.abs(evaluateFormula("=VDB(2400,300,120,6,18,1.5)", {}) - 311.81) < 0.01);
  assert.throws(() => evaluateFormula("=SLN(30000,7500,0)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=SYD(30000,7500,10,11)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=DDB(2400,300,10,0)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=DB(1000,100,6,1,13)", {}), (error) => error.code === "unsupported_formula");
  assert.throws(() => evaluateFormula("=VDB(2400,300,120,8,7)", {}), (error) => error.code === "unsupported_formula");
  for (const [name, signature] of [
    ["SLN", "SLN(cost, salvage, life)"],
    ["SYD", "SYD(cost, salvage, life, per)"],
    ["DB", "DB(cost, salvage, life, period, [month])"],
    ["DDB", "DDB(cost, salvage, life, period, [factor])"],
    ["VDB", "VDB(cost, salvage, life, start_period, end_period, [factor], [no_switch])"],
  ]) {
    const help = searchFormulaHelp(`fx.${name}`).results[0];
    assert.equal(help?.signature, signature);
    assert.ok(help?.examples?.length > 0);
    assert.ok(help?.notes?.length > 0);
  }
});
