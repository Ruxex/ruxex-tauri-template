import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook evaluates LET bindings in order, with nested scope and future-function prefixes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Let");
  sheet.getRange("A1:A3").values = [[2], [3], [4]];
  sheet.getRange("C1:C4").formulas = [
    ["=LET(_xlpm.rate,0.1,_xlpm.periods,3,_xlpm.payment,_xlpm.rate*_xlpm.periods,_xlpm.payment)"],
    ["=LET(data,A1:A3,SUM(data))"],
    ["=_xlfn.LET(_xlpm.base,2,_xlpm.offset,_xlpm.base+1,_xlpm.base*_xlpm.offset)"],
    ["=LET(value,1,LET(value,2,value)+value)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  assert.ok(Math.abs(sheet.getRange("C1").values[0][0] - 0.3) < 1e-12);
  assert.deepEqual(sheet.getRange("C2:C4").values, [[9], [6], [3]]);
  assert.equal(sheet.getRange("C1").formulas[0][0], "=LET(_xlpm.rate,0.1,_xlpm.periods,3,_xlpm.payment,_xlpm.rate*_xlpm.periods,_xlpm.payment)");
});

test("Workbook evaluates LAMBDA through BYROW and BYCOL with lexical LET bindings", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Lambda");
  sheet.getRange("A1:C2").values = [[1, 2, 3], [4, 5, 6]];
  sheet.getRange("E1").formulas = [["=_xlfn._xlws.BYROW(A1:C2,_xlfn.LAMBDA(_xlpm.row,SUM(_xlpm.row)))"]];
  sheet.getRange("G1").formulas = [["=_xlfn._xlws.BYCOL(A1:C2,_xlfn.LAMBDA(_xlpm.column,MAX(_xlpm.column)))"]];
  sheet.getRange("K1").formulas = [["=LET(_xlpm.bump,10,_xlfn._xlws.BYROW(A1:C2,_xlfn.LAMBDA(_xlpm.row,SUM(_xlpm.row)+_xlpm.bump)))"]];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("E1:E2").values, [[6], [15]]);
  assert.deepEqual(sheet.getRange("G1:I1").values, [[4, 5, 6]]);
  assert.deepEqual(sheet.getRange("K1:K2").values, [[16], [25]]);
});

test("Workbook evaluates dynamic array formulas and spills their results", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Arrays");
  sheet.getRange("A1:A4").values = [[1], [2], [2], [4]];
  sheet.getRange("B1:B4").values = [[8], [7], [6], [5]];
  sheet.getRange("D1").formulas = [["=SEQUENCE(3,2,1,2)"]];
  sheet.getRange("G1").formulas = [["=UNIQUE(A1:A4)"]];
  sheet.getRange("H1").formulas = [["=FILTER(A1:A4,A1:A4>2)"]];
  sheet.getRange("I1").formulas = [["=SORT(A1:A4,1,-1)"]];
  sheet.getRange("J1").formulas = [["=VSTACK(A1:A2,A3:A4)"]];
  sheet.getRange("K1").formulas = [["=HSTACK(A1:A2,B1:B2)"]];
  sheet.getRange("M1").formulas = [["=SUM(D1#)"]];
  sheet.getRange("O1").formulas = [["={1,2;3,4}"]];
  sheet.getRange("R1").formulas = [['=XLOOKUP("b",{"a","b"},{10,20})']];

  const result = workbook.recalculate();

  assert.equal(result.formulas, 9);
  assert.equal(result.evaluated, 9);
  assert.equal(result.unsupported, 0);
  assert.equal(result.dynamicArrays.spilledArrays, 7);
  assert.deepEqual(sheet.getRange("D1:E3").values, [[1, 3], [5, 7], [9, 11]]);
  assert.deepEqual(sheet.getRange("G1:G3").values, [[1], [2], [4]]);
  assert.deepEqual(sheet.getRange("H1").values, [[4]]);
  assert.deepEqual(sheet.getRange("I1:I4").values, [[4], [2], [2], [1]]);
  assert.deepEqual(sheet.getRange("J1:J4").values, [[1], [2], [2], [4]]);
  assert.deepEqual(sheet.getRange("K1:L2").values, [[1, 8], [2, 7]]);
  assert.deepEqual(sheet.getRange("M1").values, [[36]]);
  assert.deepEqual(sheet.getRange("O1:P2").values, [[1, 2], [3, 4]]);
  assert.deepEqual(sheet.getRange("R1").values, [[20]]);

  const directory = await mkdtemp(join(tmpdir(), "ruxex-dynamic-arrays-"));
  const output = join(directory, "arrays.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.equal(reopened.lossyFeatures.some(({ id }) => id === "array-formulas"), false);
  const recalculated = reopened.recalculate();
  const reopenedSheet = reopened.worksheets.getItem("Arrays");
  assert.equal(recalculated.unsupported, 0);
  assert.deepEqual(reopenedSheet.getRange("D1:E3").values, [[1, 3], [5, 7], [9, 11]]);
  assert.deepEqual(reopenedSheet.getRange("G1:G3").values, [[1], [2], [4]]);
  assert.deepEqual(reopenedSheet.getRange("I1:I4").values, [[4], [2], [2], [1]]);
  assert.deepEqual(reopenedSheet.getRange("K1:L2").values, [[1, 8], [2, 7]]);
  assert.deepEqual(reopenedSheet.getRange("O1:P2").values, [[1, 2], [3, 4]]);
  assert.deepEqual(reopenedSheet.getRange("R1").values, [[20]]);
});

test("dynamic arrays transpose and take or drop bounded rows and columns", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ArraySlices");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1").formulas = [["=TRANSPOSE(A1:C3)"]];
  sheet.getRange("I1").formulas = [["=TAKE(A1:C3,2,2)"]];
  sheet.getRange("L1").formulas = [["=TAKE(A1:C3,-2,-2)"]];
  sheet.getRange("O1").formulas = [["=DROP(A1:C3,1,1)"]];
  sheet.getRange("Q1").formulas = [["=DROP(A1:C3,-1,-1)"]];
  sheet.getRange("S1").formulas = [["=TAKE(A1:C3,0)"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 6);
  assert.equal(result.evaluated, 5);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("E1:G3").values, [[1, 4, 7], [2, 5, 8], [3, 6, 9]]);
  assert.deepEqual(sheet.getRange("I1:J2").values, [[1, 2], [4, 5]]);
  assert.deepEqual(sheet.getRange("L1:M2").values, [[5, 6], [8, 9]]);
  assert.deepEqual(sheet.getRange("O1:P2").values, [[5, 6], [8, 9]]);
  assert.deepEqual(sheet.getRange("Q1:R2").values, [[1, 2], [4, 5]]);
});

test("CHOOSECOLS and CHOOSEROWS select ordered positive and negative indexes", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("ArraySelection");
  sheet.getRange("A1:C3").values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  sheet.getRange("E1").formulas = [["=CHOOSECOLS(A1:C3,3,1,-1)"]];
  sheet.getRange("I1").formulas = [["=CHOOSEROWS(A1:C3,-1,1)"]];
  sheet.getRange("N1").formulas = [["=CHOOSECOLS(A1:C3,0)"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 3);
  assert.equal(result.evaluated, 2);
  assert.equal(result.unsupported, 1);
  assert.deepEqual(sheet.getRange("E1:G3").values, [[3, 1, 3], [6, 4, 6], [9, 7, 9]]);
  assert.deepEqual(sheet.getRange("I1:K2").values, [[7, 8, 9], [1, 2, 3]]);
});

test("Workbook evaluates SORTBY with stable multi-key row and column ordering", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("SortBy");
  sheet.getRange("A1:C4").values = [
    ["B", 2, 50], ["A", 1, 100], ["C", 1, 100], ["D", 2, 25],
  ];
  sheet.getRange("E1:H2").values = [["a", "b", "c", "d"], [3, 9, 7, 1]];
  sheet.getRange("J1").formulas = [["=SORTBY(A1:C4,C1:C4,-1,B1:B4,1)"]];
  sheet.getRange("J7").formulas = [["=SORTBY(E1:H2,E2:H2,-1)"]];
  sheet.getRange("J10").formulas = [["=SORTBY(A1:C4,C1:C3)"]];
  sheet.getRange("J11").formulas = [["=SORTBY(A1:C4,C1:C4,0)"]];
  sheet.getRange("N1").formulas = [["=SORTBY(A1:C4,C1:C4,,B1:B4,1)"]];

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 2);
  assert.deepEqual(sheet.getRange("J1:L4").values, [
    ["A", 1, 100], ["C", 1, 100], ["B", 2, 50], ["D", 2, 25],
  ]);
  assert.deepEqual(sheet.getRange("J7:M8").values, [["b", "c", "a", "d"], [9, 7, 3, 1]]);
  assert.equal(sheet.getRange("J10").values[0][0], null);
  assert.deepEqual(sheet.getRange("N1:P4").values, [
    ["D", 2, 25], ["B", 2, 50], ["A", 1, 100], ["C", 1, 100],
  ]);
});

test("range formula display and metadata identify dynamic spill children and sensitivity outputs", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("FormulaInfo");
  sheet.getRange("A1").formulas = [["=SEQUENCE(2,2)"]];
  sheet.getRange("D1").values = [[10]];
  sheet.getRange("D2").formulas = [["=D1*2"]];
  sheet.getRange("G1").values = [[2]];
  sheet.getRange("G2").values = [[3]];
  sheet.getRange("H1:I1").values = [[10, 20]];
  sheet.getRange("H2:H3").values = [[1], [2]];
  sheet.getRange("G1").formulas = [["=D2"]];
  sheet.dataTables.add("G1:I3", { rowInput: "D1", columnInput: "D2" });
  workbook.recalculate();

  assert.deepEqual(sheet.getRange("A1:B2").displayFormulas, [
    ["=SEQUENCE(2,2)", "=A1#"],
    ["=A1#", "=A1#"],
  ]);
  assert.deepEqual(sheet.getRange("A1:B2").formulaInfos, [
    [{ type: "dynamicArray", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }, { type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }],
    [{ type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }, { type: "spill", formula: "=SEQUENCE(2,2)", anchor: "A1", range: "A1:B2" }],
  ]);
  assert.deepEqual(sheet.getRange("H2:I3").displayFormulas, [["=TABLE(D1,D2)", "=TABLE(D1,D2)"], ["=TABLE(D1,D2)", "=TABLE(D1,D2)"]]);
  assert.deepEqual(sheet.getRange("H2").formulaInfos, [[{
    type: "dataTable",
    formula: "=TABLE(D1,D2)",
    outputFormula: "=D2",
    anchor: "G1",
    range: "G1:I3",
    rowInput: "D1",
    columnInput: "D2",
  }]]);
  assert.deepEqual(sheet.getRange("D2").displayFormulas, [["=D1*2"]]);
});

test("dynamic array spills report blocked cells and clear stale children after recalculation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Arrays");
  sheet.getRange("C1").values = [[3]];
  sheet.getRange("A1").formulas = [["=SEQUENCE(C1)"]];

  assert.equal(workbook.recalculate().unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [2], [3]]);
  sheet.getRange("C1").values = [[2]];
  workbook.recalculate();
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [2], [null]]);

  sheet.getRange("A2").values = [[99]];
  const blocked = workbook.recalculate();
  assert.equal(blocked.unsupported, 1);
  assert.deepEqual(sheet.getRange("A1:A3").values, [[1], [99], [null]]);
});
