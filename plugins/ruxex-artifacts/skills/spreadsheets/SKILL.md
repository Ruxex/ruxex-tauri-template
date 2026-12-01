---
name: spreadsheets
description: Use when creating, editing, analyzing, or answering questions about local spreadsheet files with the bundled Ruxex APIs.
---

# Spreadsheets

Use the bundled `ruxex-artifacts` command and the Ruxex-owned JavaScript API for local spreadsheet work. The skill supports creating and importing `.xlsx`, `.csv`, and `.tsv` files. The bundled engine can read legacy `.xls` values as source data; it does not export `.xls`. Do not install packages or depend on a system office application.

## Choose the workflow

**Resolve the applicable workflow and read its guides before inspecting data for
an answer or starting a workbook builder. The references below are mandatory
when their stated task condition matches; they are not optional suggestions.
Do not rely on memory or skip a matching guide because the task is simple or
urgent. If unsure whether a guide applies, read it before proceeding.**

- For the supported local API and format limitations, read [local API reference](references/local_api.md).
- For a feature-by-feature comparison with the Codex local workflow, read [local capability parity](references/codex-parity.md).
- For a new workbook, follow [create workflow](workflows/create_workflows.md).
- For an existing workbook or follow-up edit, follow [edit workflow](workflows/edit_workflows.md).
- For a question or audit without requested edits, follow [read-only Q&A](references/read_only_qna.md). Do not modify or export the workbook.
- For structure, formula flow, and workbook complexity, read [workbook design](references/workbook_design.md).
- For formula design and business rules, read [formula guidance](references/formula_guidance.md).
- For templates and references, read [template workflow](references/template_workflow.md).
- For validation depth, read [verification workflow](workflows/verification.md).
- For formatting, read [style guidance](style_guidelines.md).
- For charts, read [chart guidance](features/charts.md).
- For PivotTables, read [PivotTable guidance](features/pivot_tables.md).
- For native one- or two-variable sensitivity tables, read [data table guidance](features/data_tables.md).
- Apply [domain guidance](#domain-guidance) only when it matches the task.

Before creating a workbook, read [workbook design](references/workbook_design.md),
[formula guidance](references/formula_guidance.md), and [style guidance](style_guidelines.md).
Before editing an existing workbook, read the [edit workflow](workflows/edit_workflows.md);
also read style guidance before any formatting or layout change and formula
guidance before any formula or business-rule change. Read chart, PivotTable,
data-table, template, and domain guides whenever the requested work uses those
features or conditions. Complete all required reading before the first edit or
builder run. Do not treat an existing workbook's style or a supplied template
as a reason to skip the relevant guide; use the guide to preserve and follow it.

## Ruxex authoring workflow

1. Find the sibling `ruxex-artifacts` executable from the absolute path to this `SKILL.md`. Invoke the executable by its full path; do not rely on `PATH`.
2. Check available operations with `"/absolute/path/to/skill/ruxex-artifacts" capabilities --json`.
3. Write one `.mjs` builder that imports `@ruxex/artifact-tool`. Use only documented Ruxex APIs and the capabilities reported by the executable. Do not inspect package internals or prototypes to discover APIs.
4. For a new file, create a `Workbook`. For an existing `.xlsx`, use `SpreadsheetFile.importXlsx`; use `SpreadsheetFile.import` for CSV/TSV or legacy XLS source data. Inspect the sheet summary, `workbook.lossyFeatures`, and relevant ranges before editing. If lossy features are reported, keep the original file and do not export the imported workbook through Ruxex.
5. Populate or update values, formulas, formats, tables, and supported charts. A 1×1 `range.values` matrix repeats across an ordinary range; `range.formulas` does not broadcast. For a single merged range, a 1×1 `range.values` matrix writes only the top-left cell. `range.values` also accepts JavaScript Date objects and converts UTC date/time fields using the workbook's 1900 or 1904 date system; date strings are not parsed. Keep changes within the user's requested scope.
   - Use `workbook.inspect({kind: "sheet", include: "id,name", maxChars: 2500})` to project useful fields and bound summary output. For local API details, query `workbook.help("range.setNumberFormat", {include: "index,examples,notes"})` or search with `workbook.help("*", {search: "fill|borders|autofit", include: "index,examples"})`. For formula syntax and evaluator limits, query `workbook.help("fx.NAME", {include: "index,examples,notes"})` or search a function family with `workbook.help("fx.*", {search: "financial", include: "index,examples"})`.
   - Preserve or set `sheet.visibility` as `visible`, `hidden`, or `veryHidden`. Keep at least one worksheet visible in the exported workbook.
   - `range.sort({key, ascending, hasHeaders, matchCase, orientation})` stably sorts rows or columns by one zero-based key (`orientation` defaults to `rows`) and translates relative formula references. Values, formulas, and direct cell formats move along the sorted axis; validation and conditional-format metadata stay at their destination cells. Sorting ranges containing dynamic arrays, merged cells, sensitivity tables, or PivotTables is rejected.
   - Use `sheet.autoFilter.apply(range, filters)` for native list or basic text/number filters. Supported imported list and custom criteria round-trip; unsupported date/group/color/icon filters and sort states block export.
   - `sheet.insertRows(index, count)`, `deleteRows`, `insertColumns`, and `deleteColumns` use zero-based indexes and update cell formulas, defined names, and basic layout references. Check the structural-edit limitations in the local API guide before using them; sheets with unsupported object metadata are rejected.
6. Recalculate only when safe for the workbook, then inspect it following [verification workflow](workflows/verification.md). For imported workbooks, follow [edit workflow](workflows/edit_workflows.md) before recalculating or exporting. Review formula and unsupported counts instead of assuming every formula was evaluated.
7. Run the builder with `"/absolute/path/to/skill/ruxex-artifacts" run /absolute/path/build.mjs`.
8. Run `"/absolute/path/to/skill/ruxex-artifacts" xlsx validate --input /absolute/path/report.xlsx --json` on the saved file.
9. Report the absolute output path, validation result, and any material limitation or unsupported calculation.

Example:

```js
import { SpreadsheetFile, Workbook } from "@ruxex/artifact-tool";

const workbook = Workbook.create();
const sheet = workbook.worksheets.add("Summary");
sheet.getRange("A1:B3").values = [["Area", "Status"], ["Spreadsheets", "Ready"], ["Total", 1]];
sheet.getRange("A1:B1").format = { font: { bold: true } };

const calculation = workbook.recalculate();
if (!calculation.ok || calculation.unsupported > 0) {
  throw new Error(`Formula review required: ${JSON.stringify(calculation)}`);
}
const inspection = await workbook.inspect();
if (!inspection.ok) throw new Error("Workbook inspection failed");

const output = SpreadsheetFile.exportXlsx(workbook);
await output.save("/absolute/path/report.xlsx");
```

Cell value, formula, clear, and copy edits automatically recalculate dependent formulas. Sensitivity data tables are not recalculated automatically; after creating or changing one, call `workbook.recalculate()` before reading its outputs. Call it after the final edits to inspect formula status before export.

`Workbook.inspect()` returns sheet-level dimensions and object counts by default; `Workbook.inspect({kind: "range", sheetName, range})` returns bounded cell values and formulas. `Workbook.inspect({kind: "computedStyle", sheetName, range})` combines supported imported base styles with direct cell formatting, row heights, and column widths; conditional formatting and table styles are not evaluated. `Workbook.inspect({kind: "pivotTable"})` reports native PivotTable layouts and source metadata. PivotTables can be created with `sheet.pivotTables.add()`; generated tables refresh when opened in an app that refreshes them, while other spreadsheet apps may show them empty. Imported PivotTable definitions and caches are preserved through worksheet value or field assignment edits and export, with cache refresh requested on open. Use `sheet.pivotTables.getItem(name).setFields(...)` for imported field assignments; worksheet name/order changes block export. `Workbook.trace()` follows ordinary A1 references with a node limit. `Workbook.render({sheetName, range: "B2:E12", format: "png"})` renders a selected cell area using a temporary print area on the preview copy. `Workbook.render({sheetName, autoCrop: "all", format: "png"})` fits the full selected worksheet onto one custom-sized page; without either option it returns the first printed page. Rendering uses bundled LibreOffice and Poppler and returns a PNG `Blob`; other formats are unsupported. General print-area and pagination controls are not exposed. Standard imported external workbook link package parts survive unrelated edits and XLSX export while worksheet names/order remain unchanged; Ruxex does not resolve, refresh, or recalculate external sources. External data connections and query tables remain unsupported. `xlsx validate` checks the saved file's supported structure; it does not prove formula correctness or behavior in a native spreadsheet application.

## Workbook design and writing

Follow the required [workbook design](references/workbook_design.md), [formula guidance](references/formula_guidance.md), and [style guidance](style_guidelines.md) when authoring. User instructions and supplied templates take precedence over defaults, but do not skip reading these guides; use them to apply the user's style and scope. Keep labels specific, factual, concise, and meaningful to the intended reader. Preserve important units, periods, populations, comparison bases, and uncertainty.

## Domain guidance

Before authoring, identify the task/function, role, audience, and industry separately. A role or industry label alone does not determine workbook structure. Use only relevant guidance:

- Finance, budgeting, forecasting, or valuation: [financial models](domain_guidance/financial_models.md).
- Healthcare records or operations: [healthcare](domain_guidance/healthcare.md).
- Campaigns and advertising: [marketing and advertising](domain_guidance/marketing_advertising.md).
- Research observations and analysis: [scientific research](domain_guidance/scientific_research.md).

Financial planning and valuation use Finance guidance in any industry. Add industry guidance only when it changes definitions, units, source handling, or workflow.

## Runtime limits

- The bundled formula evaluator covers common math, logical and information formulas, aggregates, statistics, text including `TEXT()` number/date formatting, date/time (including `TODAY()` and `NOW()`, which use the host local clock and refresh on recalculation), financial calculations, conditional aggregates, lookups, and the functions listed in the [local API reference](references/local_api.md). It supports common table structured references (`Table[Column]`, header/data/totals/all selectors, and current-row selectors), plus spilling arrays `SEQUENCE`, `UNIQUE`, `FILTER`, `SORT`, `TRANSPOSE`, `TAKE`, `DROP`, `CHOOSECOLS`, `CHOOSEROWS`, `VSTACK`, `HSTACK`, and `TEXTSPLIT`; `BYROW`, `BYCOL`, `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `GROUPBY`, and `PIVOTBY` support the documented scalar LAMBDA and grouping modes. `A1#` spill references are supported. Structured-reference names can escape `[`, `]`, `#`, `@`, apostrophes, and commas; other unlisted structured-reference and dynamic-array forms remain unsupported. `SEQUENCE` is limited to 100,000 cells; `VSTACK` inputs must have equal column counts and `HSTACK` inputs equal row counts. `TRANSPOSE` swaps rows and columns; `TAKE` and `DROP` select or remove rows and columns from either end; `CHOOSECOLS` and `CHOOSEROWS` select requested indexes, including negative indexes from the end. Empty-array results and out-of-range indexes remain unsupported. XMATCH and XLOOKUP binary modes `2` and `-2` require ascending and descending sorted arrays; XMATCH also supports approximate, wildcard, and reverse linear search; unsorted inputs and wildcard matching with binary search are rejected. `BYROW` and `BYCOL` apply one-parameter `LAMBDA` functions to each row or column, return scalar results, and accept `_xlfn._xlws.` / `_xlpm.` compatibility prefixes. Supported functions accept `_xlfn.` prefixes. `IF` and `IFS` evaluate only selected branches. Workbook- and worksheet-scoped defined names resolve, with worksheet scope taking precedence; relative-reference names are not modeled. Iterative calculation is opt-in through `workbook.calculation.iteration = {enabled, maxIterations, maxChange}`; check `result.iterativeCalculation.converged` and `result.unsupported`, and verify the saved/reopened workbook when iteration is used. Native one-variable row/column and two-variable What-If Data Tables can be created, imported, recalculated and exported through the worksheet data-table collection for up to 10,000 result cells; one-variable tables can include multiple output formulas, while malformed native structures remain guarded. Unsupported formulas remain unevaluated; circular references require explicitly enabled iteration and may still remain unevaluated when a formula is unsupported or the configured limit does not converge. Cached values are retained. Check `Workbook.recalculate()` results and independently verify consequential calculations where possible.
- Charts support contiguous or nonadjacent range bindings, rebinding and positioning, title/axis/legend text styles, axis number formats, category label intervals, value-axis bounds and major units, bubble charts with X/Y/size ranges, stock charts with three or four OHLC series, per-series solid fills and Codex-compatible line fill/style/width, and data labels. Stock volume variants and category-axis bounds are not exposed. Imported two-cell chart titles and positions are editable; `setData()` can add, remove, or rebind direct-range series and source-value edits refresh chart caches. Added series inherit the last existing series' chart XML formatting; style/settings edits and unsupported reference shapes remain guarded.
- `Workbook.inspect()` supports combined workbook/sheet/table summaries, bounded table samples, blank-row/column-delimited data-region inspection, range values/formulas, formula listing, PivotTable and threaded-comment inspection, authored drawing inventories, computed direct cell styles, and bounded text/regex scans. Standard one- and two-cell-anchor PNG/JPEG images import with content, cell offsets, and dimensions; unchanged imported drawings can pass through unrelated edits; unsupported drawing geometry and imported chart/source-data/style edits remain guarded; imported two-cell chart titles and positions can be changed. Theme/base-style inheritance is not exposed; use `workbook.resolve()` for worksheet or comment-thread IDs.
- Use `autoCrop: "all"` to review the full selected worksheet in one preview. Without it, the render covers only the first printed page.
- Use `range: "B2:E12"` when only part of a worksheet needs review; this applies a temporary print area to the preview copy and does not alter the workbook.
- Do not claim that unsupported workbook features were preserved or verified. If an import/export fidelity issue or unsupported feature affects the result, report it clearly.

## Error recovery

- On the first API or command error, read the full error and check the reported Ruxex capabilities or relevant skill guidance.
- Retry once with the smallest supported correction. Keep the existing builder and patch it instead of creating duplicate builders.
- If the error repeats or the requested feature is unsupported, stop the retry loop, preserve the original file, and report the limit and a workable alternative.
- Do not inspect package internals or alter the bundled runtime to work around a documented capability limit.

## Completion

For a create or edit request, complete the relevant inspection, recalculation, export, saved-file validation, and applicable checks in [verification workflow](workflows/verification.md). Final response should state what changed, where the file was saved, what validation was performed, and any material limits. For read-only requests, answer from workbook evidence without modifying or exporting it. Cite the supporting sheet and cell or range in plain text when workbook evidence is available; do not invent a citation if the runtime cannot inspect the source.
