import assert from "node:assert/strict";
import { test } from "node:test";

import { Workbook } from "../src/workbook.mjs";

function pngSize(blob) {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new DataView(buffer);
    assert.equal(bytes.getUint32(0), 0x89504e47);
    return { width: bytes.getUint32(16), height: bytes.getUint32(20) };
  });
}

test("workbook.render rejects unsupported output formats before needing the renderer", async () => {
  const workbook = Workbook.create();
  workbook.worksheets.add("Summary");

  await assert.rejects(
    workbook.render({ sheetName: "Summary", format: "jpeg" }),
    (error) => error.code === "invalid_render_options",
  );
});

test("workbook.render validates an optional range before needing the renderer", async () => {
  const workbook = Workbook.create();
  workbook.worksheets.add("Summary");

  await assert.rejects(
    workbook.render({ sheetName: "Summary", range: "not a range" }),
    (error) => error.code === "invalid_render_options",
  );
});

test("workbook.render autoCrop all includes the full selected worksheet", async (context) => {
  if (!process.env.RUXEX_RUNTIME_BIN_DIR) {
    context.skip("requires the bundled LibreOffice and Poppler runtime");
    return;
  }
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Long");
  sheet.getRange("A1:A120").values = Array.from({ length: 120 }, (_value, index) => [
    index === 0 ? "Top of sheet" : index === 119 ? "Bottom of sheet" : `Row ${index + 1}`,
  ]);
  sheet.getRange("A1:A120").format.columnWidth = 24;

  const firstPage = await pngSize(await workbook.render({ sheetName: "Long", scale: 1, format: "png" }));
  const fullSheet = await pngSize(await workbook.render({ sheetName: "Long", autoCrop: "all", scale: 1, format: "png" }));

  assert.ok(fullSheet.height > firstPage.height * 1.5, `full-sheet preview ${fullSheet.height}px should include more than the ${firstPage.height}px first page`);
  await assert.rejects(workbook.render({ sheetName: "Long", autoCrop: "first" }), (error) => error.code === "invalid_render_options");
});

test("workbook.render can crop a selected range without changing source cells", async (context) => {
  if (!process.env.RUXEX_RUNTIME_BIN_DIR) {
    context.skip("requires the bundled LibreOffice and Poppler runtime");
    return;
  }
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Range Preview");
  sheet.getRange("A1:F60").values = Array.from({ length: 60 }, (_value, row) =>
    Array.from({ length: 6 }, (_cell, column) => `${row + 1}:${column + 1}`));
  sheet.getRange("A1:F60").format.columnWidth = 20;

  const fullSheet = await pngSize(await workbook.render({ sheetName: "Range Preview", autoCrop: "all" }));
  const selectedRange = await pngSize(await workbook.render({ sheetName: "Range Preview", range: "C20:D22", autoCrop: "all" }));

  assert.ok(selectedRange.height < fullSheet.height / 2);
  assert.ok(selectedRange.width < fullSheet.width / 2);
  assert.equal(sheet.getRange("C20:D22").values[0][0], "20:3");
});
