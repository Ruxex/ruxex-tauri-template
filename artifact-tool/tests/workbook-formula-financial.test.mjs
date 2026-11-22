import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/index.mjs";

test("Workbook evaluates common financial formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:A7").formulas = [
    ["=NPV(10%,100,100,100)"],
    ["=PMT(10%,3,1000)"],
    ["=FV(10%,3,-100)"],
    ["=PV(10%,3,-100)"],
    ["=PMT(10%,3,1000,0,1)"],
    ["=PMT(0,3,900)"],
    ["=FV(0,3,-100)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 7);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A7").values.flat();
  assert.ok(Math.abs(values[0] - 248.685199098) < 1e-8);
  assert.ok(Math.abs(values[1] + 402.1148036) < 1e-7);
  assert.ok(Math.abs(values[2] - 331) < 1e-9);
  assert.ok(Math.abs(values[3] - 248.685199098) < 1e-8);
  assert.ok(Math.abs(values[4] + 365.5589124) < 1e-7);
  assert.equal(values[5], -300);
  assert.equal(values[6], 300);
});

test("Workbook evaluates MIRR with separate financing and reinvestment rates", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A6").values = [[-120000], [39000], [30000], [21000], [37000], [46000]];
  sheet.getRange("B1:B2").values = [[0.1], [0.12]];
  sheet.getRange("C1:C2").formulas = [["=MIRR(A1:A6,B1,B2)"], ["=MIRR(B1:B2,0.1,0.12)"]];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 1);
  assert.equal(result.unsupported, 1);
  assert.ok(Math.abs(sheet.getRange("C1").values[0][0] - 0.13) < 0.005);
});

test("Workbook evaluates RATE with end-of-period and beginning-of-period payments", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A4").formulas = [
    ["=RATE(48,-200,8000)"],
    ["=RATE(48,-200,8000,0,1,0.1)"],
    ["=RATE(3,-300,900,0,0,0)"],
    ["=RATE(48,-200,8000)*12"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 4);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("A1:A4").values.flat();
  assert.ok(Math.abs(values[0] - 0.007701472488) < 1e-7);
  assert.ok(Math.abs(values[1] - 0.008052981924) < 1e-7);
  assert.ok(Math.abs(values[2]) < 1e-7);
  assert.ok(Math.abs(values[3] - 0.092417669859) < 1e-6);
});

test("Workbook evaluates NPER and RRI financial formulas", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A5").formulas = [
    ["=NPER(0.12/12,-100,-1000,10000,1)"],
    ["=NPER(0.12/12,-100,-1000)"],
    ["=RRI(96,10000,11000)"],
    ["=NPER(0.1,-100,1000,0,2)"],
    ["=RRI(0,10000,11000)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 3);
  assert.equal(result.unsupported, 2);
  const values = sheet.getRange("A1:A3").values.flat();
  assert.ok(Math.abs(values[0] - 59.6738657) < 1e-6);
  assert.ok(Math.abs(values[1] + 9.57859404) < 1e-6);
  assert.ok(Math.abs(values[2] - 0.0009933) < 1e-7);
});

test("Workbook evaluates IPMT and PPMT across annuity periods", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Amortization");
  sheet.getRange("A1:A8").formulas = [
    ["=IPMT(10%/12,1,36,8000)"],
    ["=IPMT(10%,3,3,8000)"],
    ["=PPMT(10%/12,1,24,2000)"],
    ["=IPMT(0,2,3,900)"],
    ["=PPMT(0,2,3,900)"],
    ["=PPMT(10%,1,3,1000,0,1)-PMT(10%,3,1000,0,1)"],
    ["=IPMT(10%,0,3,1000)"],
    ["=PPMT(10%,2.5,3,1000)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 6);
  assert.equal(result.unsupported, 2);
  const values = sheet.getRange("A1:A6").values.flat();
  assert.ok(Math.abs(values[0] + 66.666666667) < 1e-7);
  assert.ok(Math.abs(values[1] + 292.454) < 0.01);
  assert.ok(Math.abs(values[2] + 75.62) < 0.01);
  assert.equal(values[3], 0);
  assert.equal(values[4], -300);
  assert.ok(Math.abs(values[5]) < 1e-8);
});

test("Workbook evaluates periodic and dated internal rates of return", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A5").values = [[-10000], [2750], [4250], [3250], [2750]];
  sheet.getRange("B1:B5").formulas = [
    ["=DATE(2008,1,1)"],
    ["=DATE(2008,3,1)"],
    ["=DATE(2008,10,30)"],
    ["=DATE(2009,2,15)"],
    ["=DATE(2009,4,1)"],
  ];
  sheet.getRange("C1:C3").formulas = [
    ["=IRR(A1:A5)"],
    ["=XIRR(A1:A5,B1:B5)"],
    ["=XNPV(0.09,A1:A5,B1:B5)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.evaluated, 8);
  assert.equal(result.unsupported, 0);
  const values = sheet.getRange("C1:C3").values.flat();
  assert.ok(Math.abs(values[0] - 0.115412783) < 1e-7);
  assert.ok(Math.abs(values[1] - 0.373362535) < 1e-7);
  assert.ok(Math.abs(values[2] - 2086.65) < 0.01);
});

test("Workbook reports IRR family inputs without a solution or matching date dimensions as unsupported", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Returns");
  sheet.getRange("A1:A2").values = [[1], [2]];
  sheet.getRange("B1:B2").formulas = [["=DATE(2026,1,1)"], ["=DATE(2026,2,1)"]];
  sheet.getRange("C1:C2").formulas = [
    ["=IRR(A1:A2)"],
    ["=XNPV(0.1,A1:A2,B1)"],
  ];

  const result = workbook.recalculate();
  assert.equal(result.unsupported, 2);
});
