import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook clears stale formulas when values replace them", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  sheet.getRange("A1").formulas = [["=1+1"]];
  sheet.getRange("A1").values = [[7]];

  assert.deepEqual(sheet.getRange("A1").formulas, [[null]]);
  assert.deepEqual(sheet.getRange("A1").values, [[7]]);
});

test("ordinary value and formula edits recalculate dependent formulas and dynamic spills", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("AutoCalc");
  sheet.getRange("A1").values = [[3]];
  sheet.getRange("B1").formulas = [["=A1*2"]];
  sheet.getRange("C1").formulas = [["=SEQUENCE(A1)"]];

  assert.equal(sheet.getRange("B1").values[0][0], 6);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[1], [2], [3]]);

  sheet.getRange("A1").values = [[2]];
  assert.equal(sheet.getRange("B1").values[0][0], 4);
  assert.deepEqual(sheet.getRange("C1:C3").values, [[1], [2], [null]]);

  sheet.getRange("B1").formulas = [["=A1+10"]];
  assert.equal(sheet.getRange("B1").values[0][0], 12);
});

test("Workbook reports unsupported and circular formulas without executing them", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");

  sheet.getRange("A1:A3").formulas = [["=UNKNOWN(1)"], ["=A3"], ["=A2"]];

  const result = workbook.recalculate();
  assert.equal(result.formulas, 3);
  assert.equal(result.evaluated, 0);
  assert.equal(result.unsupported, 3);
  assert.deepEqual(sheet.getRange("A1:A3").formulas, [["=UNKNOWN(1)"], ["=A3"], ["=A2"]]);
});

test("iterative calculation converges circular formulas within configured limits", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Iteration");
  sheet.getRange("B1").values = [[12]];
  sheet.getRange("A1").formulas = [["=(A1+B1)/2"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.0001 };

  const result = workbook.recalculate();

  assert.equal(result.unsupported, 0);
  assert.equal(result.iterativeCalculation.enabled, true);
  assert.equal(result.iterativeCalculation.converged, true);
  assert.equal(result.iterativeCalculation.circularReferences, 1);
  assert.ok(result.iterativeCalculation.iterations > 1 && result.iterativeCalculation.iterations <= 100);
  assert.ok(Math.abs(sheet.getRange("A1").values[0][0] - 12) <= 0.0001);
});

test("iterative calculation reports a circular formula that reaches its iteration limit", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("NoConvergence");
  sheet.getRange("A1").formulas = [["=A1+1"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 3, maxChange: 0.001 };

  const result = workbook.recalculate();

  assert.equal(result.iterativeCalculation.converged, false);
  assert.equal(result.iterativeCalculation.iterations, 3);
  assert.equal(sheet.getRange("A1").values[0][0], 3);
});

test("iterative calculation rejects invalid iteration limits", () => {
  const workbook = Workbook.create();
  assert.throws(() => {
    workbook.calculation.iteration = { enabled: true, maxIterations: 0, maxChange: 0.001 };
  }, (error) => error.code === "invalid_calculation_settings");
  assert.throws(() => {
    workbook.calculation.iteration = { enabled: true, maxIterations: 10, maxChange: Infinity };
  }, (error) => error.code === "invalid_calculation_settings");
});

test("iterative calculation settings round trip through XLSX and recalculate after reopening", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-iteration-roundtrip-"));
  const output = join(directory, "iteration.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Iteration");
  sheet.getRange("B1").values = [[12]];
  sheet.getRange("A1").formulas = [["=(A1+B1)/2"]];
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.0001 };
  workbook.recalculate();
  await SpreadsheetFile.exportXlsx(workbook).save(output);

  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.deepEqual(reopened.calculation.iteration, { enabled: true, maxIterations: 100, maxChange: 0.0001 });
  assert.deepEqual(reopened.lossyFeatures, []);
  const result = reopened.recalculate();
  assert.equal(result.iterativeCalculation.converged, true);
  assert.ok(Math.abs(reopened.worksheets.getItem("Iteration").getRange("A1").values[0][0] - 12) <= 0.0001);
});

test("iterative formulas retain captured case outputs while recalculating the active case", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-case-capture-"));
  const output = join(directory, "captured-cases.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Cases");
  workbook.calculation.iteration = { enabled: true, maxIterations: 100, maxChange: 0.001 };
  sheet.getRange("B1").values = [["Base"]];
  sheet.getRange("B2").formulas = [['=IF(B1="Base",100,200)']];
  sheet.getRange("C1:D1").values = [["Base", "Downside"]];
  sheet.getRange("C2:D2").formulas = [['=IF($B$1=C$1,$B$2,C2)', '=IF($B$1=D$1,$B$2,D2)']];
  assert.deepEqual(sheet.getRange("C2:D2").values, [[100, 0]]);

  sheet.getRange("B1").values = [["Downside"]];
  assert.deepEqual(sheet.getRange("B2:D2").values, [[200, 100, 200]]);
  await SpreadsheetFile.exportXlsx(workbook).save(output);

  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const result = reopened.recalculate();
  assert.equal(result.iterativeCalculation.converged, true);
  assert.deepEqual(reopened.worksheets.getItem("Cases").getRange("B2:D2").values, [[200, 100, 200]]);
});

test("Workbook retains imported cached values when a formula is unsupported", () => {
  const workbook = new Workbook([{ name: "Summary", rows: [[42]], formulas: [["=UNSUPPORTED(1)"]] }]);
  const result = workbook.recalculate();

  assert.equal(result.unsupported, 1);
  assert.deepEqual(workbook.worksheets.getItem("Summary").getRange("A1").values, [[42]]);
});
