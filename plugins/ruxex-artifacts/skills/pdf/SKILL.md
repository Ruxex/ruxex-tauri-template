---
name: office-pdf
description: Use when reading, creating, rendering, or validating local PDF files, or inspecting and filling supported AcroForm fields.
---

# Office Files: PDF

Use `office-files` and `@ruxex/artifact-tool` for local PDF work. Resolve and
invoke the sibling executable by its full path. OCR and editing arbitrary
content in imported PDFs are not supported.

## Read and review

1. Check available operations with
   `"/absolute/path/to/skill/office-files" capabilities --json`.
2. Load the PDF and inspect its structure and extractable text:

```js
import { PdfDocument } from "@ruxex/artifact-tool";

const pdf = await PdfDocument.load("/absolute/path/source.pdf");
const inspection = await pdf.inspect();
console.log(JSON.stringify(inspection, null, 2));
```

`inspection.text` has one string per page. An empty string does not prove a page
is blank; render image-only pages or review appearance when it matters.

## Create a PDF

The API creates pages from bounded text, rectangular tables, and local PNG/JPEG
images. Keep referenced images under the configured allowed roots. Choose a new
absolute output path, then validate and render the saved file.

```js
import { PdfDocument } from "@ruxex/artifact-tool";

const pdf = PdfDocument.create({ title: "Project Review" });
pdf.addPage({ width: 595, height: 842 })
  .addText("Project Review", { x: 48, y: 780, size: 20 })
  .addTable([["Area", "Status"], ["Schedule", "On track"]], { x: 48, y: 720 });
await pdf.exportPdf("/absolute/path/review.pdf");
```

Validate the saved PDF with
`"/absolute/path/to/skill/office-files" pdf validate --input /absolute/path/review.pdf --json`,
then render and review its pages. Rendering needs an empty absolute output
directory; default is 144 DPI and the supported range is 36–600.

## Fill an AcroForm

Inspect field names, types, values, widgets, and diagnostics first. Fill only
fields the user specified, using the exact names returned. Supported field
types are text, checkbox, radio, dropdown, and list. `fillForm(values, outputPath)`
creates a separate interactive copy and verifies written values and widget
appearances. Render and review the output.

Flatten only when the user requests a static copy. Flattening removes fields and
widgets; keep the interactive original. Signed PDFs cannot be modified, and a
PDF with any signature field cannot be flattened.

## Limits and checks

- Read, render, and form operations support unencrypted PDFs up to 16 MiB and
  500 pages. OCR is not provided.
- XFA forms and unsupported field types cannot be filled. Duplicate field names
  and orphaned widget annotations are reported and refused during filling; do
  not claim they were repaired.
- `pdf validate` checks PDF structure; it does not confirm text accuracy or
  visual quality. Review every rendered output page after the final change.
- `fillForm` refuses an existing output file. Rendering requires an empty
  directory. `exportPdf` can replace an existing file, so choose a new path or
  confirm replacement with the user first.
- Encrypted PDFs are unsupported. Preserve signed source PDFs; never overwrite
  or flatten them.

For create or fill tasks, report the output path, checks performed, and material
limits. Answer read-only questions from extracted text and page images when
available.
