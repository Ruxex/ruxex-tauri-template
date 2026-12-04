---
name: office-spreadsheets
description: Use when creating, importing, analyzing, validating, or editing local XLSX workbooks, legacy XLS source data, or CSV/TSV files, especially when formulas, charts, or workbook fidelity matter.
---

# Office Files: Spreadsheets

Use the bundled `office-files` command and `@ruxex/artifact-tool` for local
spreadsheet work. Resolve the sibling executable from the absolute path to this
`SKILL.md`; invoke it by full path. Do not install packages or depend on a
system spreadsheet application.

## Choose a workflow

- For a new workbook, follow [create workflow](workflows/create_workflows.md).
- For an existing workbook or follow-up edit, follow
  [edit workflow](workflows/edit_workflows.md).
- For a read-only question or audit, follow
  [read-only Q&A](references/read_only_qna.md); do not modify or export it.
- Read the [local API reference](references/local_api.md) for supported APIs,
  import/export behavior, and format limits.
- Before authoring, read [workbook design](references/workbook_design.md),
  [formula guidance](references/formula_guidance.md), and
  [style guidance](style_guidelines.md). Follow a template or domain guide when
  the task uses one. Read chart, PivotTable, data-table, and verification guides
  when those features apply.

## Authoring workflow

1. Check installed operations with
   `"/absolute/path/to/skill/office-files" capabilities --json`.
2. Read the applicable guides, inspect the source, and review
   `workbook.lossyFeatures` before editing an imported XLSX.
3. Write one `.mjs` builder with documented `@ruxex/artifact-tool` APIs. Use
   `workbook.help()` and capabilities output for API and formula details; do
   not inspect package internals to discover undocumented behavior.
4. Apply only the requested changes. Recalculate when safe, then review
   `workbook.recalculate()` for unsupported formulas or unconverged iteration.
5. Export with `SpreadsheetFile.exportXlsx()`, validate the saved file, and
   follow the [verification workflow](workflows/verification.md).

```js
import { SpreadsheetFile, Workbook } from "@ruxex/artifact-tool";

const workbook = Workbook.create();
const sheet = workbook.worksheets.add("Summary");
sheet.getRange("A1:B3").values = [["Area", "Status"], ["Revenue", "Ready"], ["Total", 1]];
const result = workbook.recalculate();
if (!result.ok || result.unsupported > 0) throw new Error(JSON.stringify(result));
const output = SpreadsheetFile.exportXlsx(workbook);
await output.save("/absolute/path/report.xlsx");
```

## Key limits

- `.xlsx`, `.csv`, and `.tsv` are supported inputs. Legacy `.xls` supplies cell
  values and dimensions only. Ruxex exports `.xlsx` only. CSV fields stay
  strings unless `inferTypes: true` is requested.
- Do not export an imported workbook when `workbook.lossyFeatures` reports
  unsupported content. Preserve the original and explain the reported loss.
- Formula evaluation is partial. Check recalculation results and independently
  verify consequential calculations. Consult the local API reference for exact
  formula, chart, PivotTable, and preservation support.
- `Workbook.render()` returns a PNG of the selected worksheet's used range.
  `autoCrop: "all"` is accepted for compatibility and has no effect. A `range`
  preview shows cell values and direct formatting, but omits formula text,
  tables, conditional formatting, charts, images, shapes, and sparklines. Print
  pagination is not modeled.
- `xlsx validate` checks supported package structure. It does not prove formula
  correctness or behavior in Excel or another spreadsheet application.

For finance, healthcare, marketing, or research tasks, use the matching guide
under `domain_guidance/` when it changes assumptions, units, or data handling.
For read-only answers, cite the supporting sheet and cell or range when known.
Final responses should state the saved path, validation performed, and material
limitations.
