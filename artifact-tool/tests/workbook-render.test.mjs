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
