import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import JSZip from "jszip";

import { FileBlob, SpreadsheetFile, Workbook } from "../src/index.mjs";

test("Workbook creates threaded comments with replies and resolution state", async () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const authorId = workbook.comments.setSelf({ displayName: "Ada" });
  const thread = workbook.comments.addThread({ cell: sheet.getRange("B2") }, "Review this value");

  assert.equal(thread.cell.address, "B2");
  assert.equal(thread.authorId, authorId);
  assert.equal(thread.replies.length, 0);
  const reply = thread.addReply("Updated");
  assert.equal(reply.text, "Updated");
  thread.resolve();
  assert.equal(thread.resolved, true);
  thread.reopen();
  assert.equal(thread.resolved, false);
  assert.equal(workbook.comments.items.length, 1);
  const threads = await workbook.inspect({ kind: "thread", sheetId: "Summary" });
  assert.equal(threads.results[0].id, `th/${thread.id}`);
  assert.equal(threads.results[0].text, "Review this value");
  assert.equal(workbook.resolve(threads.results[0].id).text, "Review this value");
  assert.equal(workbook.resolve("ws/Summary").name, "Summary");

  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-comments-"));
  const output = join(directory, "comments.xlsx");
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.equal((await readFile(output)).subarray(0, 2).toString(), "PK");
  const imported = await SpreadsheetFile.importXlsx(await FileBlob.load(output));
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "threaded-comments"), false);
  assert.equal(imported.comments.items.length, 1);
  assert.equal(imported.comments.items[0].id, thread.id);
  assert.equal(imported.comments.items[0].text, "Review this value");
  assert.deepEqual(imported.comments.items[0].replies.map((item) => item.text), ["Updated"]);
  assert.equal(imported.comments.items[0].resolved, false);
  assert.equal(imported.comments.items[0].sheetName, "Summary");

  const importedThread = imported.comments.getThread(thread.id);
  assert.equal(imported.comments.setSelf({ displayName: "Ada" }), authorId);
  const reviewerId = imported.comments.setSelf({ displayName: "Grace" });
  importedThread.addReply("Verified after import");
  importedThread.resolve();
  const roundTrip = join(directory, "comments-roundtrip.xlsx");
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);
  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.equal(reopened.lossyFeatures.some((feature) => feature.id === "threaded-comments"), false);
  assert.equal(reopened.comments.items[0].resolved, true);
  assert.deepEqual(reopened.comments.items[0].replies.map((item) => item.text), ["Updated", "Verified after import"]);
  assert.equal(reopened.comments.items[0].replies[1].personId, reviewerId);

  const unsupportedPath = join(directory, "unsupported-thread.xlsx");
  const unsupportedZip = await JSZip.loadAsync(await readFile(output));
  const threadXml = await unsupportedZip.file("xl/threadedComments/threadedComment1.xml").async("string");
  unsupportedZip.file("xl/threadedComments/threadedComment1.xml", threadXml.replace("</threadedComment>", "<mention personId=\"unknown\"/> </threadedComment>"));
  await writeFile(unsupportedPath, await unsupportedZip.generateAsync({ type: "nodebuffer" }));
  const unsupported = await SpreadsheetFile.importXlsx(unsupportedPath);
  assert.ok(unsupported.lossyFeatures.some((feature) => feature.id === "threaded-comments"));
  assert.throws(() => SpreadsheetFile.exportXlsx(unsupported), (error) => error.code === "lossy_export_refused");
});

test("imported XLSX cell notes survive edits and an export round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-cell-note-round-trip-"));
  const source = join(directory, "source.xlsx");
  const roundTrip = join(directory, "round-trip.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Input");
  sheet.getRange("A1:B2").values = [["Status", "Owner"], ["Done", "Ada"]];
  workbook.notes.add({ target: { cell: { sheetName: "Input", address: "A2" } }, authorId: "Analyst", body: { plainText: "Review the source." } });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  assert.deepEqual(imported.notes.items, [
    { cell: "A2", text: "Review the source.", author: "Analyst", sheetName: "Input" },
  ]);
  assert.equal(imported.lossyFeatures.some((feature) => ["cell-notes", "drawings"].includes(feature.id)), false);
  imported.worksheets.getItem("Input").getRange("B2").values = [["Lin"]];
  imported.notes.add({ target: { cell: { sheetName: "Input", address: "B2" } }, authorId: "Reviewer", body: { plainText: "Checked after import." } });
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);

  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.deepEqual(reopened.notes.items, [
    { cell: "A2", text: "Review the source.", author: "Analyst", sheetName: "Input" },
    { cell: "B2", text: "Checked after import.", author: "Reviewer", sheetName: "Input" },
  ]);
  assert.equal(reopened.worksheets.getItem("Input").getRange("B2").values[0][0], "Lin");
});

test("Workbook writes worksheet images and cell notes through the local XLSX engine", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-drawing-sdk-"));
  const output = join(directory, "drawing.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["Result"]];
  sheet.images.add({
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=",
    anchor: { from: { row: 1, col: 1 }, extent: { widthPx: 32, heightPx: 24 } },
  });
  workbook.notes.add({
    target: { cell: { sheetName: "Summary", address: "A1" } },
    authorId: "Analyst",
    body: { plainText: "Imported from the local source file." },
  });

  assert.equal(sheet.images.items.length, 1);
  assert.equal(workbook.notes.items.length, 1);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  assert.ok((await readFile(output)).length > 1000);
});

test("worksheet images validate cell offsets as non-negative pixel integers", () => {
  const sheet = Workbook.create().worksheets.add("Summary");
  const dataUrl = "data:image/png;base64,AAAA";
  assert.throws(
    () => sheet.images.add({ dataUrl, anchor: { from: { row: 0, col: 0, rowOffsetPx: -1 }, extent: { widthPx: 1, heightPx: 1 } } }),
    (error) => error.code === "invalid_image",
  );
  assert.throws(
    () => sheet.images.add({ dataUrl, anchor: { from: { row: 0, col: 0, colOffsetPx: 1.5 }, extent: { widthPx: 1, heightPx: 1 } } }),
    (error) => error.code === "invalid_image",
  );
});

test("imported PNG images survive cell edits and an export round trip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-image-round-trip-"));
  const source = join(directory, "source.xlsx");
  const roundTrip = join(directory, "round-trip.xlsx");
  const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=";
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1").values = [["Before"]];
  sheet.images.add({ dataUrl, anchor: { from: { row: 1, col: 1, rowOffsetPx: 5, colOffsetPx: 7 }, extent: { widthPx: 32, heightPx: 24 } } });
  await SpreadsheetFile.exportXlsx(workbook).save(source);

  const imported = await SpreadsheetFile.importXlsx(source);
  const importedSheet = imported.worksheets.getItem("Summary");
  assert.deepEqual(importedSheet.images.items, [
    { dataUrl, anchor: { from: { row: 1, col: 1, rowOffsetPx: 5, colOffsetPx: 7 }, extent: { widthPx: 32, heightPx: 24 } } },
  ]);
  assert.equal(imported.lossyFeatures.some((feature) => ["images", "drawings"].includes(feature.id)), false);
  importedSheet.getRange("A1").values = [["After"]];
  await SpreadsheetFile.exportXlsx(imported).save(roundTrip);

  const reopened = await SpreadsheetFile.importXlsx(roundTrip);
  assert.deepEqual(reopened.worksheets.getItem("Summary").images.items, importedSheet.images.items);
  assert.equal(reopened.worksheets.getItem("Summary").getRange("A1").values[0][0], "After");
});

test("Workbook writes native textbox shapes with cell anchors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-shapes-"));
  const output = join(directory, "shapes.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.shapes.add({ type: "textbox", cell: "C3", text: "Quarterly summary", width: 240, height: 90, altText: "Quarterly summary note" });

  assert.deepEqual(sheet.shapes.items, [{ type: "textbox", cell: "C3", text: "Quarterly summary", width: 240, height: 90, altText: "Quarterly summary note" }]);
  assert.equal((await workbook.inspect()).sheets[0].shapes, 1);
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.equal(imported.lossyFeatures.some((feature) => feature.id === "drawings"), false);
});

test("Workbook writes Codex preset shapes with anchored fill and line styles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-codex-shapes-"));
  const output = join(directory, "codex-shapes.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Shapes");
  const shape = sheet.shapes.add({
    geometry: "rect",
    anchor: { from: { row: 2, col: 3 }, extent: { widthPx: 260, heightPx: 140 } },
    fill: "#156082",
    line: { style: "dashed", fill: "#0F9ED5", width: 1 },
    text: "Summary",
    altText: "Summary shape",
  });

  assert.equal(shape.geometry, "rect");
  assert.deepEqual(shape.anchor, { from: { row: 2, col: 3, rowOffsetPx: 0, colOffsetPx: 0 }, extent: { widthPx: 260, heightPx: 140 } });
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const archive = await JSZip.loadAsync(await readFile(output));
  const drawing = await archive.file("xl/drawings/drawing1.xml").async("string");
  assert.match(drawing, /<a:prstGeom prst="rect"/);
  assert.match(drawing, /<a:solidFill><a:srgbClr val="156082"\/><\/a:solidFill>/);
  assert.match(drawing, /<a:prstDash val="dash"\/>/);
});

test("Workbook writes native sparkline groups for matching row data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-sparklines-"));
  const output = join(directory, "sparklines.xlsx");
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [[1, 3], [5, 2]];
  const group = sheet.sparklineGroups.add({
    type: "line", targetRange: "D1:D2", sourceData: "A1:B2", seriesColor: "#2563EB",
    markersColor: "#00BEEF", highMarkerColor: "#008800", displayHidden: true,
    axisColor: "#FF0000", markers: { high: true, low: true }, axis: { showAxis: true },
  });

  assert.equal(group.type, "line");
  assert.equal(group.displayHidden, true);
  assert.equal(group.axisColor, "#FF0000");
  assert.equal(sheet.sparklineGroups.length, 1);
  assert.equal((await workbook.inspect()).sheets[0].sparklines, 1);
  assert.throws(
    () => sheet.sparklineGroups.add({ type: "line", targetRange: "F1:F2", sourceData: "A1:B3" }),
    (error) => error.code === "invalid_sparkline",
  );
  await SpreadsheetFile.exportXlsx(workbook).save(output);
  const imported = await SpreadsheetFile.importXlsx(output);
  assert.ok(imported.lossyFeatures.some((feature) => feature.id === "extension-parts"));
});

test("Sparkline group handles retain property edits after creation", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  const group = sheet.sparklineGroups.add({ targetRange: "D1", sourceData: "A1:B1" });

  group.seriesColor = "#008800";
  group.markers = { high: true };
  group.axis = { showAxis: true };

  assert.deepEqual(sheet.sparklineGroups.items[0], {
    type: "line",
    targetRange: "D1",
    sourceData: "A1:B1",
    seriesColor: "#008800",
    markers: { high: true },
    axis: { showAxis: true },
  });
});

test("worksheet exposes Codex aliases for sparklines and conditional formatting", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B1").values = [[1, 2]];

  const group = sheet.sparklines.add({ type: "line", targetRange: "C1", sourceData: "A1:B1" });
  assert.equal(group.type, "line");
  assert.equal(sheet.sparklineGroups.length, 1);

  sheet.getRange("A1:A2").conditionalFormats.add("containsText", { text: "flag" });
  sheet.getRange("B1:B2").conditionalFormats.add("containsText", { text: "review" });
  assert.equal(sheet.conditionalFormattings.items.length, 2);
  sheet.getRange("A1:A2").conditionalFormats.deleteAll();
  assert.deepEqual(sheet.conditionalFormattings.items.map((rule) => rule.range), ["B1:B2"]);
  sheet.conditionalFormattings.deleteAll();
  assert.equal(sheet.conditionalFormats.items.length, 0);
});

test("worksheet deleteAllDrawings removes charts, shapes, and images without changing cells", () => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Summary");
  sheet.getRange("A1:B2").values = [["Month", "Sales"], ["Jan", 10]];
  sheet.charts.add({ type: "line", position: "D1:G10", series: [{ categories: "A2:A2", values: "B2:B2" }] });
  sheet.shapes.add({ type: "textbox", cell: "D12", text: "Note" });
  sheet.images.add({
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nZsAAAAASUVORK5CYII=",
    anchor: { from: { row: 0, col: 7 }, extent: { widthPx: 12, heightPx: 12 } },
  });
  sheet.sparklineGroups.add({ type: "line", targetRange: "D2", sourceData: "A2:B2" });

  sheet.deleteAllDrawings();

  assert.deepEqual(sheet.charts.items, []);
  assert.deepEqual(sheet.shapes.items, []);
  assert.deepEqual(sheet.images.items, []);
  assert.equal(sheet.sparklineGroups.length, 1);
  assert.deepEqual(sheet.getRange("A1:B2").values, [["Month", "Sales"], ["Jan", 10]]);
});
