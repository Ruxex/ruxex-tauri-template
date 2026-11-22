# Spreadsheet Engine Modularization Design

## Intent

Reduce coupling in the local spreadsheet runtime so Codex parity work can continue in smaller, reviewable units. The first increment extracts formula-reference transformations from `formula-engine.mjs` without changing public imports or workbook behavior.

## Goals

- Move A1/R1C1 conversion, formula translation, and structural-reference shifting into a focused module.
- Keep existing imports from `formula-engine.mjs` working through re-exports.
- Keep `FormulaEvaluationError` identity and error codes unchanged.
- Make only a behavior-neutral module boundary change in this increment.

## Non-goals

- Splitting the FormulaParser or changing formula evaluation semantics.
- Splitting `workbook.mjs` or the Rust XLSX engine in this increment.
- Changing user-facing workbook APIs or file formats.

## Constraints

- Preserve the current spreadsheet feature-parity work and unrelated dirty changes.
- Do not introduce runtime dependencies.
- Keep the existing `formula-engine.mjs` import paths compatible.

## Approaches

- **Extract references first (chosen):** move the cohesive reference transformations and shared coordinate helpers into `formula-references.mjs`, and move the shared error type into a tiny leaf module. This gives a clear boundary with low behavioral risk.
- **Split the parser and function evaluator now:** this would create a larger dependency redesign while many parity features are still being added, raising regression and merge risk.
- **Leave the engine intact:** no immediate change, but the mixed parser, helper, and reference responsibilities continue to slow parity work.

## Design

Create `formula-evaluation-error.mjs` as the single definition of `FormulaEvaluationError`. Create `formula-references.mjs` for column coordinate helpers, quoted-string-aware formula mapping, A1/R1C1 conversion, reference translation, and structural formula-reference updates. Create `formula-values.mjs` for shared array, scalar, criteria, and date helpers, and `formula-functions.mjs` for eager built-in function evaluation. `formula-engine.mjs` retains tokenization, expression parsing, reference functions, and control-flow/error-aware functions, then delegates ordinary built-ins. Move workbook cell, matrix, formula, color, format, and conditional-format validation to `workbook-validation.mjs`. Move table collections and address formatting/shifting helpers to `workbook-tables.mjs` and `workbook-address.mjs`. Move chart authoring classes to `workbook-charts.mjs`, the range model to `workbook-range.mjs`, conditional-format models to `workbook-conditional-formats.mjs`, and shared cell accessors to `workbook-cell-data.mjs`. Existing public worksheet properties and methods remain in place.

This is the first increment of a staged refactor. Later increments can split parser/evaluation concerns and workbook domain collections after their interfaces are identified independently.

## Validation

Preserve behavior by keeping the existing formula and workbook test coverage as the regression gate in the normal development workflow. Review exports and imports for compatibility after extraction. This increment adds no behavior.
