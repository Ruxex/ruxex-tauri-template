import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook writes list and numeric data validation rules through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-sdk-"));
  const output = join(directory, "validation.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  sheet.getRange("A1:A2").values = [["Status"], ["Ready"]];
  sheet.dataValidations.add({ range: "A2:A20", rule: { type: "list", values: ["Ready", "Blocked"] } });
  sheet.getRange("B2:B10").dataValidation = { rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 } };
  sheet.dataValidations.add({ range: "C2:C20", rule: { type: "list", formula1: "=$D$1:$D$2" } });

  assert.equal(sheet.dataValidations.items.length, 3);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items, [
    { range: "A2:A20", rule: { type: "list", values: ["Ready", "Blocked"] }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
    { range: "B2:B10", rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
    { range: "C2:C20", rule: { type: "list", formula1: "=$D$1:$D$2" }, showInputMessage: true, showErrorAlert: true, ignoreBlank: true },
  ]);
  imported.worksheets.getItem("Inputs").getRange("C1").values = [["Edited"]];
  const resavedPath = join(directory, "validation-resaved.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(resavedPath);
  const resaved = await SpreadsheetFile.importXlsx(resavedPath);
  assert.equal(resaved.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.equal(resaved.worksheets.getItem("Inputs").dataValidations.items.length, 3);
});

test("Workbook accepts and round trips date, time, text length, and custom-formula validation rules", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-types-"));
  const output = join(directory, "validation-types.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const definitions = [
    { range: "A2:A10", rule: { type: "date", operator: "between", formula1: "=DATE(2026,1,1)", formula2: "=DATE(2026,12,31)" } },
    { range: "B2:B10", rule: { type: "time", operator: "lessThanOrEqual", formula1: "=TIME(17,0,0)" } },
    { range: "C2:C10", rule: { type: "textLength", operator: "between", formula1: 2, formula2: 24 } },
    { range: "D2:D10", rule: { type: "custom", formula1: "=COUNTIF($D$2:$D$10,D2)=1" } },
  ];
  for (const definition of definitions) sheet.dataValidations.add(definition);

  assert.deepEqual(sheet.dataValidations.items.map((item) => item.rule.type), ["date", "time", "textLength", "custom"]);
  assert.throws(
    () => sheet.dataValidations.add({ range: "E1", rule: { type: "textLength", operator: "between", formula1: 1.5, formula2: 2 } }),
    (error) => error.code === "invalid_data_validation",
  );
  assert.throws(
    () => sheet.dataValidations.add({ range: "E1", rule: { type: "textLength", operator: "greaterThan", formula1: -1 } }),
    (error) => error.code === "invalid_data_validation",
  );
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items.map(({ range, rule }) => ({ range, type: rule.type })), [
    { range: "A2:A10", type: "date" },
    { range: "B2:B10", type: "time" },
    { range: "C2:C10", type: "textLength" },
    { range: "D2:D10", type: "custom" },
  ]);
});

test("Workbook preserves validated data-validation prompts and error messages", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-prompts-"));
  const output = join(directory, "validation-prompts.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const added = sheet.dataValidations.add({
    range: "A2:A20",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 },
    inputTitle: "Enter a score",
    inputMessage: "Choose a whole number from 1 through 5 & retry.",
    errorTitle: "Invalid score",
    errorMessage: "The score must be from 1 through 5.",
    errorStyle: "warning",
    showInputMessage: true,
    showErrorAlert: true,
    ignoreBlank: false,
  });

  assert.deepEqual(added, sheet.dataValidations.items[0]);
  assert.equal(added.inputTitle, "Enter a score");
  assert.equal(added.errorStyle, "warning");
  assert.equal(added.ignoreBlank, false);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.deepEqual(imported.worksheets.getItem("Inputs").dataValidations.items[0], added);
  assert.throws(
    () => sheet.dataValidations.add({ range: "B2", rule: { type: "list", values: ["x"] }, errorMessage: "x".repeat(256) }),
    (error) => error.code === "invalid_data_validation",
  );
});

test("Workbook preserves a hidden in-cell dropdown on list validation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-validation-dropdown-"));
  const output = join(directory, "validation-dropdown.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Inputs");
  const added = sheet.dataValidations.add({
    range: "A2:A20",
    rule: { type: "list", values: ["Ready", "Blocked"] },
    showDropdown: false,
  });

  assert.equal(added.showDropdown, false);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "data-validation"), false);
  assert.equal(imported.worksheets.getItem("Inputs").dataValidations.items[0].showDropdown, false);
});
