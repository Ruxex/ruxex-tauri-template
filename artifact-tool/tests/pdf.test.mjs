import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { test } from "node:test";

import { PdfDocument } from "../src/pdf.mjs";

test("PdfDocument creates a local multi-page text PDF", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-sdk-"));
  const output = join(directory, "nested", "report.pdf");
  const imagePath = join(directory, "mark.png");
  await writeFile(imagePath, Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ));
  const document = PdfDocument.create({ title: "Project Report", allowedRoots: [directory] });
  const page = document.addPage();
  page.addText("Page one", { x: 48, y: 780, size: 18 });
  page.addTable([["Name", "Value"], ["Ada", 3]], { x: 48, y: 700 });
  page.addImage(imagePath, { x: 48, y: 500, width: 72, height: 72 });
  document.addPage().addText("Page two", { x: 48, y: 780, size: 18 });

  assert.deepEqual(await document.inspect(), {
    ok: true,
    valid: true,
    pages: 2,
    textBlocks: 4,
  });
  await document.exportPdf(output);
  assert.equal((await readFile(output)).subarray(0, 5).toString(), "%PDF-");
  const loadedInspection = await (await PdfDocument.load(output)).inspect();
  assert.ok(loadedInspection.text.some((pageText) => pageText.includes("Page one")));
});

test("PdfDocument rejects oversized PDF inputs before parsing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-size-limit-"));
  const input = join(directory, "large.pdf");
  await writeFile(input, "%PDF-1.7");
  await truncate(input, 16 * 1024 * 1024 + 1);
  await assert.rejects(PdfDocument.load(input), /16 MiB/);
});


test("PdfDocument inspects AcroForm values and widgets", async () => {
  const bytes = await formFixture();
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-inspect-"));
  const input = join(directory, "form.pdf");
  await writeFile(input, bytes);

  const pdf = await PdfDocument.load(input);
  const inspection = await pdf.inspectForm();
  assert.equal(inspection.ok, true);
  assert.equal(inspection.fields.find((field) => field.name === "Name").value, "Ada");
  assert.equal(inspection.fields.find((field) => field.name === "Consent").value, false);
  assert.equal(inspection.widgetCount, 2);
});

test("PdfDocument fills and verifies an interactive AcroForm copy", async () => {
  const bytes = await formFixture();
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-fill-"));
  const input = join(directory, "source.pdf");
  const output = join(directory, "filled.pdf");
  await writeFile(input, bytes);

  const pdf = await PdfDocument.load(input);
  const result = await pdf.fillForm({ Name: "Grace", Consent: true }, output);
  assert.equal(result.flattened, false);
  assert.deepEqual(result.updatedFields, ["Name", "Consent"]);
  const reopened = await PdfDocument.load(output);
  const inspection = await reopened.inspectForm();
  assert.equal(inspection.fields.find((field) => field.name === "Name").value, "Grace");
  assert.equal(inspection.fields.find((field) => field.name === "Consent").value, true);
  assert.equal(inspection.widgetCount, 2);
  assert.equal((await readFile(input)).subarray(0, 5).toString(), "%PDF-");
});

test("PdfDocument fills supported text, choice, button, and list form fields", async () => {
  const bytes = await fullFormFixture();
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-types-"));
  const input = join(directory, "source.pdf");
  const output = join(directory, "filled.pdf");
  await writeFile(input, bytes);
  const values = {
    Name: "Grace",
    Consent: true,
    Shift: "Night",
    Role: "Engineer",
    Skills: ["Rust", "PDF"],
  };

  await (await PdfDocument.load(input)).fillForm(values, output);
  const fields = new Map((await (await PdfDocument.load(output)).inspectForm()).fields.map((field) => [field.name, field.value]));
  assert.equal(fields.get("Name"), "Grace");
  assert.equal(fields.get("Consent"), true);
  assert.equal(fields.get("Shift"), "Night");
  assert.deepEqual(fields.get("Role"), ["Engineer"]);
  assert.deepEqual(fields.get("Skills"), ["Rust", "PDF"]);
});

test("PdfDocument rejects unknown or wrongly typed values without replacing the source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-invalid-"));
  const input = join(directory, "source.pdf");
  const output = join(directory, "filled.pdf");
  await writeFile(input, await formFixture());
  const pdf = await PdfDocument.load(input);
  await assert.rejects(pdf.fillForm({ Missing: "value" }, output), /not found/i);
  await assert.rejects(pdf.fillForm({ Consent: "yes" }, output), /boolean/i);
  assert.equal((await readFile(input)).subarray(0, 5).toString(), "%PDF-");
  await writeFile(output, "existing output");
  await assert.rejects(pdf.fillForm({ Name: "Grace" }, output), /overwrite|exists/i);
  assert.equal(await readFile(output, "utf8"), "existing output");
});

test("PdfDocument reports orphan widgets and refuses to fill ambiguous forms", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-orphan-"));
  const input = join(directory, "source.pdf");
  const document = await PDFDocument.create();
  const page = document.addPage([300, 200]);
  const form = document.getForm();
  const field = form.createTextField("Name");
  field.setText("Ada");
  field.addToPage(page, { x: 20, y: 150, width: 150, height: 20 });
  const orphan = document.context.obj({ Type: "Annot", Subtype: "Widget", Rect: [20, 80, 40, 100] });
  page.node.addAnnot(document.context.register(orphan));
  await writeFile(input, await document.save());

  const pdf = await PdfDocument.load(input);
  const inspection = await pdf.inspectForm();
  assert.equal(inspection.ambiguous, true);
  assert.ok(inspection.diagnostics.some((item) => item.includes("not attached")));
  await assert.rejects(pdf.fillForm({ Name: "Grace" }, join(directory, "filled.pdf")), /ambiguous/i);
});

test("PdfDocument refuses to modify signed forms", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-signed-"));
  const input = join(directory, "signed.pdf");
  const document = await PDFDocument.create();
  document.addPage([300, 200]);
  const signature = document.context.obj({
    FT: PDFName.of("Sig"),
    T: PDFString.of("Approval"),
    V: document.context.obj({ ByteRange: [0, 0, 0, 0], Contents: PDFHexString.of("") }),
  });
  document.catalog.getOrCreateAcroForm().addField(document.context.register(signature));
  await writeFile(input, await document.save());

  const pdf = await PdfDocument.load(input);
  const inspection = await pdf.inspectForm();
  assert.equal(inspection.signed, true);
  await assert.rejects(pdf.fillForm({}, join(directory, "copy.pdf")), /signed/i);
});

test("PdfDocument flattens only when requested and removes form widgets", async () => {
  const bytes = await formFixture();
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-form-flat-"));
  const input = join(directory, "source.pdf");
  const output = join(directory, "flat.pdf");
  await writeFile(input, bytes);

  const result = await (await PdfDocument.load(input)).fillForm(
    { Name: "Grace", Consent: true }, output, { flatten: true },
  );
  assert.equal(result.flattened, true);
  const reopened = await PdfDocument.load(output);
  const inspection = await reopened.inspectForm();
  assert.deepEqual(inspection.fields, []);
  assert.equal(inspection.widgetCount, 0);
  assert.equal(inspection.hasAcroForm, false);
});

async function formFixture() {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 250]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const form = document.getForm();
  form.createTextField("Name").setText("Ada");
  form.createCheckBox("Consent");
  form.getTextField("Name").addToPage(page, { x: 40, y: 170, width: 240, height: 28, font });
  form.getCheckBox("Consent").addToPage(page, { x: 40, y: 120, width: 18, height: 18 });
  form.updateFieldAppearances(font);
  return Buffer.from(await document.save());
}

async function fullFormFixture() {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 400]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const form = document.getForm();
  const name = form.createTextField("Name");
  name.setText("Ada");
  name.addToPage(page, { x: 40, y: 340, width: 240, height: 28, font });
  form.createCheckBox("Consent").addToPage(page, { x: 40, y: 290, width: 18, height: 18 });
  const shift = form.createRadioGroup("Shift");
  shift.addOptionToPage("Day", page, { x: 40, y: 240, width: 18, height: 18 });
  shift.addOptionToPage("Night", page, { x: 80, y: 240, width: 18, height: 18 });
  shift.select("Day");
  const role = form.createDropdown("Role");
  role.addOptions(["Designer", "Engineer"]);
  role.select("Designer");
  role.addToPage(page, { x: 40, y: 180, width: 180, height: 28, font });
  const skills = form.createOptionList("Skills");
  skills.addOptions(["Rust", "PDF", "Forms"]);
  skills.enableMultiselect();
  skills.select(["Rust"]);
  skills.addToPage(page, { x: 40, y: 80, width: 180, height: 80, font });
  form.updateFieldAppearances(font);
  return Buffer.from(await document.save());
}

test("PdfDocument renders every page using the bundled Poppler executable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-render-"));
  const input = join(directory, "source.pdf");
  const outputDir = join(directory, "rendered");
  const runtimeRoot = join(directory, "runtime");
  const runtimeBin = join(runtimeRoot, "bin", "override");
  const pdftoppm = join(runtimeBin, "pdftoppm");
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await mkdir(runtimeBin, { recursive: true });
  await writeFile(join(runtimeRoot, "runtime-manifest.json"), "{}");
  const source = await PDFDocument.create();
  for (let page = 0; page < 5; page += 1) source.addPage([200, 200]);
  await writeFile(input, await source.save());
  await writeFile(pdftoppm, [
    "#!/bin/sh",
    "count=1",
    "previous=",
    "for arg in \"$@\"; do",
    "  if [ \"$previous\" = -l ]; then count=$arg; fi",
    "  previous=$arg",
    "done",
    "for last; do :; done",
    `for page in $(seq 1 "$count"); do printf '%s' '${tinyPng.toString("base64")}' | base64 -d > "$last-$page.png"; done`,
    "",
  ].join("\n"));
  await chmod(pdftoppm, 0o755);

  const previousBin = process.env.RUXEX_RUNTIME_BIN_DIR;
  const previousRoot = process.env.RUXEX_RUNTIME_ROOT;
  process.env.RUXEX_RUNTIME_BIN_DIR = runtimeBin;
  process.env.RUXEX_RUNTIME_ROOT = runtimeRoot;
  try {
    const result = await (await PdfDocument.load(input)).render({ outputDir, dpi: 144 });
    assert.equal(result.dpi, 144);
    assert.equal(result.pages.length, 5);
    assert.equal((await readFile(result.pages[0])).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  } finally {
    if (previousBin === undefined) delete process.env.RUXEX_RUNTIME_BIN_DIR;
    else process.env.RUXEX_RUNTIME_BIN_DIR = previousBin;
    if (previousRoot === undefined) delete process.env.RUXEX_RUNTIME_ROOT;
    else process.env.RUXEX_RUNTIME_ROOT = previousRoot;
  }
});

test("PdfDocument rendering validates DPI and refuses a non-empty output directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-pdf-render-errors-"));
  const input = join(directory, "source.pdf");
  const outputDir = join(directory, "rendered");
  await writeFile(input, await formFixture());
  await mkdir(outputDir);
  await writeFile(join(outputDir, "keep.png"), "keep");
  const runtimeRoot = join(directory, "runtime");
  const runtimeBin = join(runtimeRoot, "bin", "override");
  await mkdir(runtimeBin, { recursive: true });
  await writeFile(join(runtimeRoot, "runtime-manifest.json"), "{}");
  await writeFile(join(runtimeBin, "pdftoppm"), "");
  const pdf = await PdfDocument.load(input);
  const previousBin = process.env.RUXEX_RUNTIME_BIN_DIR;
  const previousRoot = process.env.RUXEX_RUNTIME_ROOT;
  process.env.RUXEX_RUNTIME_BIN_DIR = runtimeBin;
  process.env.RUXEX_RUNTIME_ROOT = runtimeRoot;
  try {
    await assert.rejects(pdf.render({ outputDir, dpi: 10 }), /DPI|dpi/);
    await assert.rejects(pdf.render({ outputDir }), /empty|already contains/i);
    assert.equal(await readFile(join(outputDir, "keep.png"), "utf8"), "keep");
  } finally {
    if (previousBin === undefined) delete process.env.RUXEX_RUNTIME_BIN_DIR;
    else process.env.RUXEX_RUNTIME_BIN_DIR = previousBin;
    if (previousRoot === undefined) delete process.env.RUXEX_RUNTIME_ROOT;
    else process.env.RUXEX_RUNTIME_ROOT = previousRoot;
  }
});
