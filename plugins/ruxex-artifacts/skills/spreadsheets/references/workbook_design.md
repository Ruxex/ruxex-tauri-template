# Workbook structure, formulas, and calculation flow

Keep the workbook simple, especially for a focused question or workflow. A focused workbook needs one main answer supported by relevant inputs and calculations. It may use one sheet or several; use a separate sheet only when it serves a distinct source, calculation, reader, refresh boundary, or workflow.

## Calculation flow

Use this logical flow:

**Sources and assumptions → build calculations → outputs**

These roles can share a sheet. The flow describes dependencies, not mandatory tab order.

- **Sources** contain original data with its source meaning intact. Keep cleaning, mapping, and derived fields separate from the original values, with clear labels and provenance.
- **Assumptions** contain editable drivers. Keep one authoritative selector when a scenario is required. Label each case and show the active selection clearly.
- **Builds** bring relevant source inputs and active assumptions together. Show meaningful steps, subtotals, and totals in chronological periods. Avoid repeating the assumptions grid or hiding the calculation in one dense formula.
- **Outputs** present the main answer first and link to finished build results. Do not repeat business calculations in the summary.
- **Checks** can review source data and calculations, but they should not drive business assumptions, calculations, or outputs.
- Use a cover only for a complex workbook that needs a separate front page. Add a ReadMe only when sources, joins, scoring, or refresh steps need more explanation than nearby notes.

For a focused task, prefer one output sheet and a source sheet only when the original data needs to remain separate. Preserve a supplied template and existing design during narrow edits.

## Tabs and layout

- Use concise tab names that describe their contents. Preserve established names during unrelated edits.
- For a multi-sheet workbook, use Outputs → Assumptions → Builds → Sources/Internal as the default left-to-right order. Keep assumptions easy to reach near the main output. Preserve intentional template order.
- On a single sheet, put the main answer before supporting detail when that fits the task. Keep raw source tables intact and clearly labeled.
- Do not add a sheet for every role or a separate tab for a small block that fits naturally on an existing sheet.
- Make each row and column purpose clear. Keep periods aligned and chronological, and preserve the source's time grain.
- Use concise names such as `Summary`, `Revenue build`, or `Source data`. For recurring or complex shared workflows, use a cover only when it adds orientation; use a ReadMe only when the source, joins, or refresh method cannot be explained near the data.

For detailed formula choices, dates, missing inputs, lookups, overrides, and supported calculations, also read [formula guidance](formula_guidance.md).

## Formula construction

- Use clear references to source and assumption cells. Show calculation steps that help a reader follow the result.
- Check formula references in representative cells at the beginning, middle, and end of copied ranges. Ruxex evaluates relative and absolute A1 references, including cross-sheet references, but not every Excel reference form. Check the runtime capability list and unsupported count for the workbook's actual formulas.
- Use blank cells for missing inputs when blank has a distinct meaning from zero. Do not make missing values appear as successful zero results.
- Checks and audits are terminal review outputs. No assumption, build, summary, displayed status, or output gate may depend on a check result, directly or through another formula. Keep diagnostics separate from the logic they review.
- Avoid circular references unless the user's requirements and a supported calculation engine explicitly require them. Ruxex iteration is disabled by default; enable `workbook.calculation.iteration` with explicit `maxIterations` and `maxChange`, then check convergence and unsupported counts.
- Do not claim a formula is correct because it was written or exported. Check the computed result against an independent calculation or source where possible.

## Scenario selection

For scenarios, maintain one editable case selector. Group each driver's active selection with its labeled case inputs, and link the build to the active value for each period. A selector should change the assumptions used by the build and its outputs. Keep historical actuals separate from forecast assumptions.

When simultaneous case comparisons are requested, each case must have correctly evaluated results. If the supported Ruxex workflow cannot calculate the requested comparison, explain the limit and agree on a calculation or refresh method. Do not show duplicate copies of the active result as if they represented different cases.

An explicit user or template workflow may capture each selected case's result with self-retaining formulas only when iteration is enabled and verified. Label captured results as snapshots, show the case that was captured, and provide a visible stale-state warning plus clear initialization and refresh steps. Keep snapshots out of assumptions and business calculations; they do not calculate all cases simultaneously. Verify each case is captured and remains unchanged when another case is selected, including after saving and reopening the workbook. Do not add this pattern to ordinary scenario comparisons.

## Formula and runtime limits

The Ruxex evaluator supports arithmetic, percentages, comparisons, relative/absolute A1 cell and range references, cross-sheet references, workbook- and worksheet-scoped defined names, common aggregate/statistical/logical/math/text/date/time/financial functions, including `MODE.MULT` dynamic-array results, A-family statistics that include logical/text values, and average tie ranking with `RANK.AVG`, conditional aggregates, `INDEX`/`MATCH`/`XMATCH`/`VLOOKUP`/`XLOOKUP`, and dynamic arrays `SEQUENCE`, `UNIQUE`, `FILTER`, `SORT`, `TRANSPOSE`, `TAKE`, `DROP`, `CHOOSECOLS`, `CHOOSEROWS`, `VSTACK`, `HSTACK`, `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `GROUPBY`, and `PIVOTBY`, including `A1#` spill references. For tables, it evaluates common structured references such as `Sales[Revenue]`, `Sales[[#Headers],[Revenue]]`, `Sales[[#Data],[Revenue]]`, and `[@Qty]`. `SEQUENCE` is capped at 100,000 cells; `VSTACK` requires equal input widths and `HSTACK` equal input heights. `TAKE` and `DROP` empty-array results are unsupported. Worksheet-scope names take precedence; relative-reference name behavior is not modeled. `INDIRECT` resolves bounded in-workbook A1/R1C1 references and defined names; `OFFSET` resolves direct in-workbook cell, range, and defined-name references. External-workbook, full-row, and full-column references remain unsupported. `BYROW` and `BYCOL` apply a one-parameter `LAMBDA` to each row or column. `MAP` requires matching array dimensions and scalar lambda results, `REDUCE` returns one row-major accumulator, `SCAN` spills row-major accumulators, and `MAKEARRAY` passes one-based row/column indexes; these functions handle arrays up to 100,000 cells. `_xlpm.` parameter prefixes are accepted. `GROUPBY` aggregates rectangular fields with supported scalar aggregators or LAMBDAs, filtering, sorting, optional headers and grand totals; multi-aggregation vectors, subtotals, and table relationships remain unsupported. `PIVOTBY` supports two-axis grouping, filtering, sorting, and grand totals; hierarchical subtotals, aggregation vectors, `relative_to`, and value-based multi-key sorts are unsupported. The full Excel function catalog is not covered. Structured-reference column names can escape `[` and `]`, `#`, `@`, apostrophes, and commas. Iterative calculations require `workbook.calculation.iteration` to be explicitly enabled. Native one-variable row/column and two-variable What-If Data Tables are available through `sheet.dataTables.add()` for up to 10,000 result cells; one-variable tables can include multiple outputs, and standard imported tables can be recalculated and exported after edits. Malformed tables remain lossy. Check `Workbook.capabilities()` and `Workbook.recalculate()` before relying on a formula. Unsupported formulas remain unevaluated; a nonzero unsupported count requires review.

Ordinary cell edits recalculate dependent formulas automatically. `Workbook.recalculate()` reports formulas evaluated and unsupported, and is required after creating or changing a sensitivity data table. A successful recalculation call does not mean every formula produced a result. Treat nonzero unsupported counts as a review requirement. Verify important results in an available target application when Ruxex cannot evaluate them.

Unsupported formulas can leave their computed values blank. Do not interpret a blank result as zero or as a successful check. Read both formula text and calculated values in the affected ranges when supported.
