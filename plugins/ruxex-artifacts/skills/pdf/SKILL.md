---
name: pdf
description: Read, create, inspect AcroForms, fill supported fields, validate, and render local PDF files with Ruxex's bundled runtime.
---

# PDF

Use the bundled `ruxex-artifacts` helper and `@ruxex/artifact-tool` for local
PDF work. Use the absolute path to this `SKILL.md` to locate the helper beside
the Skill; invoke the helper by its full path. Use the bundled JavaScript
runtime and embedded Rust PDF renderer. Do not install packages, use host
renderer tools, or send PDF content to a cloud service.

## Read and review a PDF

1. Check the installed operations and runtime with
   `"/absolute/path/to/skill/ruxex-artifacts" capabilities --json`.
2. Load the file and inspect its structure and extractable text:

```js
import { PdfDocument } from "@ruxex/artifact-tool";

const pdf = await PdfDocument.load("/absolute/path/source.pdf");
const inspection = await pdf.inspect();
console.log(JSON.stringify(inspection, null, 2));
```

For a loaded PDF, `inspection.text` contains one extracted text string per page;
empty strings mean that page has no extractable text.

3. Render every page to PNG for visual review. Choose a new absolute, empty
   output directory; the default resolution is 144 DPI and the supported range
   is 36-600 DPI.

```js
const preview = await pdf.render({
  outputDir: "/absolute/path/source-review",
  dpi: 144,
});
console.log(JSON.stringify(preview, null, 2));
```

Review every returned page image for clipped text, overlap, broken glyphs,
missing images, and unreadable tables. Text extraction and structural
validation do not prove visual correctness.

## Create a PDF

1. Create one `.mjs` builder that imports `PdfDocument` from
   `@ruxex/artifact-tool`.
2. Build pages from bounded text, rectangular tables, and local PNG/JPEG
   images. Keep image paths inside the configured allowed roots.
3. Export to an absolute output path, validate the PDF, then render and review
   every page before delivery.

```js
import { PdfDocument } from "@ruxex/artifact-tool";

const pdf = PdfDocument.create({ title: "Project Review" });
pdf.addPage({ width: 595, height: 842 })
  .addText("Project Review", { x: 48, y: 780, size: 20 })
  .addTable([["Metric", "Value"], ["Status", "Ready"]], { x: 48, y: 720 });

const output = "/absolute/path/review.pdf";
await pdf.exportPdf(output);
const validation = await (await PdfDocument.load(output)).inspect();
const preview = await (await PdfDocument.load(output)).render({
  outputDir: "/absolute/path/review-pages",
});
console.log(JSON.stringify({ validation, preview }, null, 2));
```

Run builders with the bundled helper:

```sh
"/absolute/path/to/skill/ruxex-artifacts" run /absolute/path/build.mjs
"/absolute/path/to/skill/ruxex-artifacts" pdf validate --input /absolute/path/review.pdf --json
```

## Inspect and fill AcroForms

1. Inspect field names, types, current values, Widget annotations, and reported
   structural issues before filling. Use the exact field names returned.
2. Fill only the fields the user specified. The supported field types are
   text, checkbox, radio, dropdown, and list. Values are strings, booleans, or
   string arrays as appropriate.
3. `fillForm` writes a separate PDF and keeps the form interactive by default.
   It reopens the output and checks the written values and widget appearances.
4. Render and review every output page. Confirm the visible values match the
   requested values and are not clipped.

```js
import { PdfDocument } from "@ruxex/artifact-tool";

const source = await PdfDocument.load("/absolute/path/form.pdf");
const inventory = await source.inspectForm();
console.log(JSON.stringify(inventory, null, 2));

const result = await source.fillForm(
  { Applicant: "Ada Lovelace", Consent: true },
  "/absolute/path/filled-form.pdf",
);
const completed = await PdfDocument.load(result.output);
const verified = await completed.inspectForm();
const preview = await completed.render({
  outputDir: "/absolute/path/filled-form-review",
});
console.log(JSON.stringify({ result, verified, preview }, null, 2));
```

The call shape is `fillForm(values, outputPath, { flatten })`; omit `flatten`
to keep the filled form interactive.

Only flatten a form when the user explicitly requests a static copy. Flattening
preserves the displayed values and removes form fields and Widget annotations;
the output is reopened to verify that no AcroForm tree or Widget annotations
remain. Keep the original PDF as the editable copy.

```js
const result = await source.fillForm(
  { Applicant: "Ada Lovelace", Consent: true },
  "/absolute/path/completed-static.pdf",
  { flatten: true },
);
const staticCopy = await PdfDocument.load(result.output);
const verification = await staticCopy.inspectForm();
if (verification.hasAcroForm || verification.widgetCount !== 0) {
  throw new Error("flattened PDF still contains interactive form fields");
}
```

## Limits and failure handling

- PDF creation supports bounded text, rectangular tables, and local PNG/JPEG
  images. The API does not edit arbitrary page content in an imported PDF.
- Read and form operations support unencrypted PDFs up to 16 MiB and 500 pages;
  PDFs with no extractable text still need visual review. OCR is not provided.
- AcroForm values can be read and written for text, checkbox, radio, dropdown,
  and list fields. XFA forms and other field types are not fillable.
- Ambiguous duplicate field names and orphaned Widget annotations are reported
  and refused during filling. Do not reattach widgets blindly or claim the
  source form was repaired.
- Signed PDFs cannot be modified. Flattening is also refused when the document
  contains a signature field.
- Existing output files are not overwritten. Rendering requires an absolute
  empty output directory. Encrypted PDFs are not supported by the renderer.
- The source PDF is preserved. Never flatten or overwrite a signed PDF.

## Final checks

- Run `pdf validate` for structural validation.
- Reopen filled PDFs and confirm expected field values and appearance streams;
  confirm a flattened copy has no fields or Widget annotations.
- Render and visually inspect every final page after the last change.
- Report the absolute output path, validation result, and any unsupported form
  fields or structural diagnostics.
