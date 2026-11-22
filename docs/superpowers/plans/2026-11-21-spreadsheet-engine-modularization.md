# Spreadsheet Engine Modularization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract formula-reference operations into focused modules while preserving the existing formula-engine public imports and behavior.

**Architecture:** Move the shared evaluation error class, formula-reference transformations, and shared formula-value helpers into focused modules. Separate ordinary built-in function evaluation from parser control flow; keep `formula-engine.mjs` as the home of tokenization, parsing, and special reference/control functions.

**Tech Stack:** JavaScript ESM, existing Node.js runtime.

**Spec:** `docs/superpowers/specs/2026-11-21-spreadsheet-engine-modularization-design.md`

## Global Constraints

- Preserve all existing feature-parity behavior and unrelated worktree changes.
- Do not add runtime dependencies.
- Keep existing imports from `formula-engine.mjs` compatible.
- Do not change formula semantics or workbook API behavior.

## Review Focus

- Existing callers importing reference helpers from `formula-engine.mjs` must keep working through the re-export facade.
- Formula evaluation errors thrown from extracted helpers must retain the same class identity, `name`, and `code`.
- Formula strings, quoted sheet names, and escaped string literals must pass through unchanged by the moved transformations.
- Relative and absolute A1/R1C1 reference behavior must remain unchanged.
- Structural insert/delete reference updates must keep their prior boundary and `#REF!` behavior.

---

### Task 1: Extract formula reference transformations

**Files:**
- Create: `artifact-tool/src/formula-evaluation-error.mjs`
- Create: `artifact-tool/src/formula-references.mjs`
- Modify: `artifact-tool/src/formula-engine.mjs`
- Existing regression coverage: `artifact-tool/tests/workbook.test.mjs` and `artifact-tool/tests/workbook-operations.test.mjs`

**Interfaces:**
- `formula-evaluation-error.mjs` exports `FormulaEvaluationError`.
- `formula-references.mjs` exports `columnIndex`, `columnName`, `shiftFormulaReferences`, `formulaToR1C1`, `formulaFromR1C1`, and `translateFormula`.
- `formula-engine.mjs` continues to export `FormulaEvaluationError` and its four existing reference helpers.

- [x] Move the existing `FormulaEvaluationError` definition verbatim into the leaf module and import/re-export it from `formula-engine.mjs`.
- [x] Move the existing coordinate and formula-reference transformation helpers into `formula-references.mjs`, preserving their implementations.
- [x] Import the coordinate helpers into `formula-engine.mjs` for parser/evaluator use and re-export the current helper API.
- [x] Review exports/imports and whitespace; `node --check` passes for all three modules and `git diff --check` passes. The Node test suites were not rerun after this extraction.

### Task 2: Separate built-in function evaluation from expression parsing

**Files:**
- Create: `artifact-tool/src/formula-functions.mjs`
- Modify: `artifact-tool/src/formula-engine.mjs`
- Use: `artifact-tool/src/formula-values.mjs`

**Interfaces:**
- `formula-functions.mjs` exports `evaluateBuiltinFunction(name, args, values)` for the eager, non-control-flow built-in function switch.
- `formula-engine.mjs` retains argument parsing, lazy/error-aware functions, `INDIRECT`, and `OFFSET`, then delegates the remaining built-ins.

- [x] Move the existing built-in switch into `evaluateBuiltinFunction` without changing its cases or error messages.
- [x] Replace the switch in `FormulaParser.parseFunction()` with the delegation while preserving its argument validation and flattened values.
- [x] Review module imports and confirm all modified modules pass JavaScript syntax checks and `git diff --check`; do not change formula semantics. The Node test suites were not rerun after this extraction.

### Task 3: Extract workbook input and format validation

**Files:**
- Create: `artifact-tool/src/workbook-validation.mjs`
- Modify: `artifact-tool/src/workbook.mjs`

**Interfaces:**
- `workbook-validation.mjs` exports `validateCell`, `validateMatrix`, `validateColor`, `normalizeConditionalThreshold`, `validateConditionalColors`, `validateFormat`, `validateConditionalFormat`, and `validateFormulaMatrix`.
- `workbook.mjs` imports these helpers and preserves all existing call sites.

- [x] Move the validation helpers verbatim into `workbook-validation.mjs`.
- [x] Replace their definitions in `workbook.mjs` with imports from the new module.
- [x] Review named imports and run JavaScript syntax checks and `git diff --check`; do not change validation behavior. Tests were not rerun after this extraction.

### Task 4: Extract worksheet table collections and address helpers

**Files:**
- Create: `artifact-tool/src/workbook-address.mjs`
- Create: `artifact-tool/src/workbook-tables.mjs`
- Modify: `artifact-tool/src/workbook.mjs`

**Interfaces:**
- `workbook-address.mjs` exports `columnLabel`, `rangeAddress`, and `shiftRangeAddress`.
- `workbook-tables.mjs` exports `TableCollection`, `PivotTableCollection`, and `WorksheetTable`; the collections construct table instances internally.
- `workbook.mjs` imports the collection classes and keeps the existing worksheet properties and methods.

- [x] Move the address helpers and table classes without changing their implementations.
- [x] Update `workbook.mjs` imports and remove the moved definitions.
- [x] Review named imports and run JavaScript syntax checks and `git diff --check`; do not change workbook behavior. Tests were not rerun after this extraction.

### Task 5: Extract chart authoring objects

**Files:**
- Create: `artifact-tool/src/workbook-charts.mjs`
- Modify: `artifact-tool/src/workbook.mjs`

**Interfaces:**
- `workbook-charts.mjs` exports `ChartCollection`; chart models and series/title/axis helpers stay private to the module.
- `workbook.mjs` imports `ChartCollection` and retains the same `worksheet.charts` interface.

- [x] Move chart creation, series, title, axis, text-style, and chart collection implementations unchanged.
- [x] Replace the definitions in `workbook.mjs` with an import from `workbook-charts.mjs`.
- [x] Review named imports and run JavaScript syntax checks and `git diff --check`; do not change chart behavior. Tests were not rerun after this extraction.

### Task 6: Extract range and conditional-formatting models

**Files:**
- Create: `artifact-tool/src/workbook-range.mjs`
- Create: `artifact-tool/src/workbook-conditional-formats.mjs`
- Create: `artifact-tool/src/workbook-cell-data.mjs`
- Modify: `artifact-tool/src/workbook.mjs`

**Interfaces:**
- `workbook-range.mjs` exports `Range` and imports its validation, cell-data, address, and formula helpers.
- `workbook-conditional-formats.mjs` exports `ConditionalFormatCollection` for Worksheet and Range use.
- `workbook-cell-data.mjs` exports `cloneValue`, `valueAt`, and `formulaAt`.
- `workbook.mjs` imports these models and keeps the existing range and worksheet API.

- [x] Move `Range` and `ConditionalFormatCollection` implementations without changing their behavior.
- [x] Move shared cell value/formula helpers and update both modules' imports.
- [x] Review named imports and run JavaScript syntax checks and `git diff --check`; do not change workbook behavior. Tests were not rerun after this extraction.

### Follow-up: Separate Rust XLSX tests from production code

**Files:**
- Create: `crates/artifact-xlsx/src/tests.rs`
- Modify: `crates/artifact-xlsx/src/lib.rs`

- [x] Move the existing `#[cfg(test)]` module to `tests.rs`, retaining `super::*` access and registering it as a child module.
- [x] Format the extracted module and confirm `git diff --check` passes. Test execution is pending.

### Follow-up: Isolate structured references and chart package patching

**Files:**
- Create: `artifact-tool/src/workbook-structured-references.mjs`
- Modify: `artifact-tool/src/workbook.mjs`
- Create: `crates/artifact-xlsx/src/xlsx_chart_patch.rs`
- Modify: `crates/artifact-xlsx/src/xlsx_writer.rs`

- [x] Move structured table selector parsing and evaluation behind a focused module while preserving workbook call sites.
- [x] Move bubble chart OOXML package rewriting behind a writer child module and normalize its size-range formula.
- [x] Run the complete spreadsheet Node and Rust verification suites after extraction.

At that checkpoint, the 190-test artifact-tool Node suite, `make rust-test` (including 33 XLSX tests), `make package-test`, and `make fmt-check` passed after those extractions.

### Follow-up: Isolate workbook metadata collections

**Files:**
- Create: `artifact-tool/src/workbook-metadata.mjs`
- Modify: `artifact-tool/src/workbook.mjs`

- [x] Move threaded comments, calculation settings, and data-validation collection classes into the metadata module without changing their public workbook/worksheet properties.
- [x] Keep `Workbook` and `Worksheet` as the wiring layer and import the extracted classes.
- [x] Run all workbook tests, the full artifact-tool Node suite (209 tests), `make package-test` (27 tests), syntax checks, and `git diff --check`.

2026-11-21: Extracted XLSX data-validation and conditional-format serialization from `xlsx_writer.rs` into `xlsx_data_validations.rs` and `xlsx_conditional_formats.rs`. The existing helper names and call sites are preserved through crate-local re-exports. This replaces one mixed ~980-line module with focused ~335-line and ~649-line feature modules; `xlsx_writer.rs` now has 1,452 lines. `cargo check -p ruxex-artifact-xlsx`, targeted rustfmt check, and `git diff --check` pass; Rust tests were not run in this step.

### Follow-up: Isolate workbook recalculation

- [x] Move formula recalculation, iterative calculation, dynamic-array spills, and native What-If Data Table evaluation to `workbook-recalculation.mjs`.
- [x] Keep `Workbook.recalculate()` as the public facade and preserve the existing method's result shapes and workbook mutations.
- [x] Run focused formula/workbook regressions, the full Artifact Tool suite, package tests, syntax checks, and `git diff --check`.

2026-11-22: Extracted the 316-line recalculation path from `workbook.mjs` into a focused module; `workbook.mjs` is now 805 lines and its public method delegates to the module. The extraction retains access to workbook state through an explicit argument and introduces no circular module dependency. Focused formula and workbook tests pass (227), the full Artifact Tool suite passes (321 passed, 1 renderer-dependent skip), `make package-test` passes (28 repository and 27 plugin tests), JavaScript syntax checks pass, and `git diff --check` passes.

2026-11-21: Added formula `LET` with ordered local bindings, references to prior bindings, nested shadowing, range values, and `_xlfn.LET` / `_xlpm.` compatibility. Added a regression that failed before implementation and now passes; added `fx.LET` help, capability metadata, and aligned formula guidance. Corrected stale guidance that said standard imported two-variable What-If Data Tables could not be edited/exported. Spreadsheet Node suites pass (154 passed, 1 skipped), artifact-xlsx Rust tests pass (36), and `make package-test` passes (27 plugin skill-contract tests). The full artifact-tool suite has 233 passes, 1 skip, and one unrelated Presentation fixture path failure (`artifact-tool/src-tauri/icons/icon.png` missing).

### Follow-up: Isolate worksheet feature collections

- [x] Move data-table, defined-name, image, sparkline, note, freeze-pane, and AutoFilter collection/control classes into `workbook-collections.mjs` without changing their implementations.
- [x] Keep `workbook.mjs` responsible for constructing the collections and wiring worksheet/workbook state.
- [x] Run JavaScript syntax checks for both modules and `git diff --check`.
- [x] Run the spreadsheet Node suite after this extraction (verified as part of the 2026-11-22 full Artifact Tool run).

2026-11-22: This split reduced `workbook.mjs` from 1,501 to 1,159 lines and placed the seven related collection/control classes in a 356-line module. The independent module imports `Range` from `workbook-range.mjs`; that dependency does not point back to `workbook.mjs`. Syntax checks and whitespace validation pass. The later full Artifact Tool suite covers this extraction.

### Follow-up: Isolate financial formula evaluation

- [x] Move the NPV/IRR, annuity, and period-based financial evaluator cases into `formula-financial-functions.mjs`.
- [x] Keep the existing built-in evaluator entry point and route financial names through it.
- [x] Syntax-check both modules and confirm `git diff --check` passes.
- [x] Run formula and workbook regression suites after extraction.

2026-11-22: `formula-functions.mjs` is now 592 lines, with the 252-line financial family in `formula-financial-functions.mjs`. The full bundled artifact-tool suite passes after extraction (264 passed, 1 skipped), and `make package-test` passes (27 tests).

### Follow-up: Isolate formula tokenization and LAMBDA function parsing

- [x] Move formula tokenization unchanged to `formula-tokenizer.mjs` and import it through `formula-engine.mjs`.
- [x] Move BYROW/BYCOL, MAP/REDUCE/SCAN/MAKEARRAY, GROUPBY, and PIVOTBY argument parsing to `formula-lambda-functions.mjs`; keep FormulaParser construction and LAMBDA identity injected from the engine.
- [x] Run the full Artifact Tool suite with the local engine and `make package-test` after extraction.

The spec deferred parser separation until cohesive interfaces were identified. This follow-up uses the existing parser instance for grammar operations and injects the parser constructor and private LAMBDA marker, avoiding a new public API or a circular import. The core engine dropped from 1,010 to 698 lines; the extracted parser families are 99 and 233 lines. The focused formula and capability tests pass (69/69) after extraction.

2026-11-22: The full Artifact Tool suite passes (316 passed, 1 renderer-dependent skip); `make package-test` passes (28 repository and 27 plugin tests); syntax checks and `git diff --check` pass. Independent review found no actionable issues in the extracted parser boundaries.

### Architecture review before resuming parity work

2026-11-22: Reviewed the largest remaining spreadsheet modules. `formula-engine.mjs` is the formula parser and keeps tokenizer, reference rewriting, and LAMBDA-family parsing outside its core; `workbook.mjs` is the public model/wiring layer, with range, recalculation, validation, collections, charts, tables, and metadata extracted. The Rust reader/writer remain over 1,000 lines, but their feature readers and writers are already separated into child modules. No further split is a prerequisite for adding parity features; split only when a concrete feature reveals a stable, cohesive seam.

### Follow-up: Isolate statistical probability distributions

- [x] Move probability-distribution implementations and shared incomplete gamma/beta numeric routines into `formula-statistical-distributions.mjs`.
- [x] Keep descriptive statistics and regression evaluation in `formula-statistical-functions.mjs`; preserve `STATISTICAL_FUNCTION_NAMES` and the existing evaluator entry point.
- [x] Run the complete Artifact Tool Node suite, `make package-test`, syntax checks, and `git diff --check` after extraction.

2026-11-22: Gamma and beta distribution additions grew the statistical module beyond 1,000 lines and revealed a stable seam. Extracted the distribution families into a 781-line module and reduced descriptive/regression statistics to 252 lines. The 348-test Artifact Tool suite passes (347 passed, 1 renderer-dependent skip); `make package-test`, JavaScript syntax checks, and `git diff --check` pass.

### Follow-up: Separate discrete distributions and probability primitives

- [x] Move binomial, Poisson, and negative-binomial evaluators into `formula-statistical-discrete.mjs` behind one name set and evaluator.
- [x] Move reusable log-gamma and regularized gamma/beta routines into the leaf module `formula-probability-math.mjs` to keep the dependency graph acyclic.
- [x] Preserve the statistical distribution evaluator and run JavaScript syntax checks plus `git diff --check`.

2026-11-22: The statistical distribution module is now 681 lines; discrete distributions have a 151-line module and shared probability primitives a 104-line leaf module. Syntax and whitespace checks pass. Runtime regression suites have not been rerun after this extraction.
