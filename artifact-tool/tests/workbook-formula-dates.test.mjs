import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("JavaScript Date inputs use the workbook date system", () => {
  const date = new Date("2026-01-01T00:00:00.000Z");
  const workbook = new Workbook([{ name: "Dates", rows: [[date]] }], { uses1904DateSystem: true });
  const sheet = workbook.worksheets.getItem("Dates");

  assert.equal(sheet.getRange("A1").values[0][0], 44_561);
  sheet.getRange("B1").values = [[date]];
  assert.equal(sheet.getRange("B1").values[0][0], 44_561);
});

test("Workbook evaluates WEEKNUM and ISO 8601 week boundaries", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A5").formulas = [
    ["=WEEKNUM(DATE(2021,1,1))"],
    ["=WEEKNUM(DATE(2021,1,3),2)"],
    ["=WEEKNUM(DATE(2021,1,1),21)"],
    ["=ISOWEEKNUM(DATE(2021,1,1))"],
    ["=ISOWEEKNUM(DATE(2021,1,4))"],
  ];
  const result = workbook.recalculate();
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A5").values, [[1], [1], [53], [53], [1]]);
  assert.equal(workbook.help("fx.WEEKNUM").results[0].status, "supported");
  assert.equal(workbook.help("fx.ISOWEEKNUM").results[0].status, "supported");
});

test("Workbook evaluates Excel date, time, and component formulas using serial values", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A11").formulas = [
    ["=DATE(2024,2,29)"], ["=YEAR(A1)"], ["=MONTH(A1)"], ["=DAY(A1)"],
    ["=TIME(12,30,0)"], ["=HOUR(A5)"], ["=MINUTE(A5)"],
    ["=DATE(1900,2,28)"], ["=DATE(1900,2,29)"], ["=DATE(1900,3,1)"], ["=DAY(A9)"],
  ];
  const result = workbook.recalculate();
  assert.equal(result.evaluated, 11);
  assert.equal(result.unsupported, 0);
  assert.deepEqual(sheet.getRange("A1:A11").values, [[45351], [2024], [2], [29], [0.5208333333333334], [12], [30], [59], [60], [61], [29]]);
});

test("Workbook evaluates TODAY and NOW as current local Excel date/time serials", () => {
  const before = new Date();
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A2").formulas = [["=TODAY()"], ["=NOW()"]];

  const result = workbook.recalculate();
  const after = new Date();
  const [today, now] = sheet.getRange("A1:A2").values.flat();
  const localSerial = (date) => {
    const localDate = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const localTime = (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) / 86_400;
    return (localDate - Date.UTC(1899, 11, 30)) / 86_400_000 + localTime;
  };
  const beforeSerial = localSerial(before);
  const afterSerial = localSerial(after);
  const expectedDates = [Math.floor(beforeSerial), Math.floor(afterSerial)];

  assert.equal(result.unsupported, 0);
  assert.ok(expectedDates.includes(today));
  assert.ok(now >= beforeSerial - 1 / 86_400 && now <= afterSerial + 1 / 86_400);
  assert.equal(workbook.help("fx.TODAY").results[0].status, "supported");
  assert.equal(workbook.help("fx.NOW").results[0].status, "supported");
});

test("Workbook evaluates month shifts and weekday numbering for Excel dates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A7").formulas = [
    ["=EDATE(DATE(2024,1,31),1)"], ["=EOMONTH(DATE(2024,2,3),0)"],
    ["=EOMONTH(DATE(2024,2,3),1)"], ["=WEEKDAY(DATE(2024,1,7),1)"],
    ["=WEEKDAY(DATE(2024,1,7),2)"], ["=WEEKDAY(DATE(2024,1,7),3)"],
    ["=EDATE(DATE(2024,3,31),-1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A7").values.flat();
  assert.equal(values[0], values[1]);
  assert.equal(values[1], 45351);
  assert.equal(values[2], 45382);
  assert.deepEqual(values.slice(3, 6), [1, 7, 6]);
  assert.equal(values[6], 45351);
});

test("range values accepts JavaScript Dates and stores Excel 1900-system serials in UTC", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-date-values-"));
  const output = join(directory, "dates.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Dates");
  sheet.getRange("A1:A4").values = [
    [new Date("1900-01-01T00:00:00.000Z")],
    [new Date("1900-02-28T00:00:00.000Z")],
    [new Date("1900-03-01T00:00:00.000Z")],
    [new Date("2024-04-05T12:30:00.000Z")],
  ];

  const serials = sheet.getRange("A1:A4").values.flat();
  assert.deepEqual(serials.slice(0, 3), [1, 59, 61]);
  assert.ok(Math.abs(serials[3] - 45387.5208333333) < 1e-9);
  assert.throws(
    () => sheet.getRange("A5").values = [[new Date(Number.NaN)]],
    (error) => error.code === "unsupported_cell_value",
  );

  const exported = await SpreadsheetFile.exportXlsx(workbook);
  await exported.save(output);
  const reopened = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  const reopenedSerials = reopened.worksheets.getItem("Dates").getRange("A1:A4").values.flat();
  assert.deepEqual(reopenedSerials.slice(0, 3), [1, 59, 61]);
  assert.ok(Math.abs(reopenedSerials[3] - 45387.5208333333) < 1e-9);

  const seeded = new Workbook([{ name: "Seeded", rows: [[new Date("2024-04-05T00:00:00.000Z")]] }]);
  assert.equal(seeded.worksheets.getItem("Seeded").getRange("A1").values[0][0], 45387);
});
