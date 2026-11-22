import { parseRange } from "./a1-range.mjs";
import { evaluateFormula, FormulaEvaluationError } from "./formula-engine.mjs";
import { evaluateSubtotal, subtotalFunction } from "./formula-subtotal-functions.mjs";
import { formulaAt, valueAt } from "./workbook-cell-data.mjs";
import { withDefinedNames } from "./workbook-engine-adapter.mjs";
import { evaluateStructuredTableReference } from "./workbook-structured-references.mjs";
import { autoFilterIncludesRow } from "./workbook-filtering.mjs";
import { validateCell } from "./workbook-validation.mjs";
import { evaluateFormulaRange, fullColumnBounds, fullRowBounds } from "./formula-range-evaluation.mjs";

export function recalculateWorkbook(workbook, options = {}) {
  const iteration = workbook.calculation.iteration;
  if (!iteration.enabled || options._iterationPass) {
    const { circularReferences: _circularReferences, ...result } = recalculateWorkbookOnce(workbook, options);
    return result;
  }

  const cells = workbook.worksheets.items.flatMap((sheet) => sheet.formulaRows.flatMap((row, rowIndex) =>
    row.map((formula, columnIndex) => formula === null || formula === undefined ? null : { sheet, rowIndex, columnIndex })
      .filter(Boolean)));
  let result;
  let circularReferences = 0;
  let converged = false;
  let iterations = 0;
  for (; iterations < iteration.maxIterations; iterations += 1) {
    const before = cells.map(({ sheet, rowIndex, columnIndex }) => valueAt(sheet, rowIndex, columnIndex));
    result = recalculateWorkbookOnce(workbook, { ...options, _allowCircular: true });
    circularReferences = result.circularReferences;
    let maximumChange = 0;
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      const { sheet, rowIndex, columnIndex } = cells[cellIndex];
      const after = valueAt(sheet, rowIndex, columnIndex);
      const previous = before[cellIndex];
      const change = typeof previous === "number" && typeof after === "number"
        ? Math.abs(after - previous)
        : Object.is(previous, after) ? 0 : Number.POSITIVE_INFINITY;
      maximumChange = Math.max(maximumChange, change);
    }
    if (circularReferences === 0 || (result.unsupported === 0 && maximumChange <= iteration.maxChange)) {
      converged = true;
      iterations += 1;
      break;
    }
  }
  const { circularReferences: _circularReferences, ...publicResult } = result;
  return {
    ...publicResult,
    iterativeCalculation: { enabled: true, iterations, maxIterations: iteration.maxIterations, maxChange: iteration.maxChange, converged, circularReferences },
  };
}

function recalculateWorkbookOnce(workbook, options = {}) {
  let formulas = 0;
  let evaluated = 0;
  let unsupported = 0;
  let spilledArrays = 0;
  let spilledCells = 0;
  let blockedSpills = 0;
  const circularReferenceCells = new Set();
  const evaluating = new Set();
  const evaluatedValues = new Map();
  const importedArrayFormulaAnchors = new Set(workbook.worksheets.items.flatMap((sheet) =>
    sheet._arrayFormulas.map((formula) => `${sheet.name}!${parseRange(formula.cell).start.row}:${parseRange(formula.cell).start.column}`)));

  for (const sheet of workbook.worksheets.items) {
    for (const cellKey of sheet._spillCells) {
      const [row, column] = cellKey.split(":").map(Number);
      if (formulaAt(sheet, row, column) === null) {
        sheet.rows[row] ??= [];
        sheet.rows[row][column] = null;
      }
    }
    sheet._spillCells.clear();
    sheet._spillOwners.clear();
    sheet._spillRanges.clear();
    for (let row = 0; row < sheet.formulaRows.length; row += 1) {
      for (let column = 0; column < (sheet.formulaRows[row]?.length ?? 0); column += 1) {
        if (formulaAt(sheet, row, column) !== null) formulas += 1;
      }
    }
  }

  const evaluateCell = (sheet, row, column) => {
    const formula = formulaAt(sheet, row, column);
    if (formula === null) return valueAt(sheet, row, column);
    const key = `${sheet.name}!${row}:${column}`;
    if (evaluatedValues.has(key)) return evaluatedValues.get(key);
    if (importedArrayFormulaAnchors.has(key)) {
      unsupported += 1;
      const cachedValue = valueAt(sheet, row, column);
      evaluatedValues.set(key, cachedValue);
      return cachedValue;
    }
    if (evaluating.has(key)) {
      if (options._allowCircular) {
        circularReferenceCells.add(key);
        return valueAt(sheet, row, column) ?? 0;
      }
      throw new FormulaEvaluationError("unsupported_formula", "circular formula reference");
    }
    evaluating.add(key);
    try {
      const value = evaluateFormula(formula, withDefinedNames(workbook, {
        baseRow: row,
        baseColumn: column,
        uses1904DateSystem: workbook._uses1904DateSystem,
        getCell: (reference, sheetName = sheet.name) => {
          const bounds = parseRange(reference);
          return evaluateCell(workbook.worksheets.getItem(sheetName), bounds.start.row, bounds.start.column);
        },
        getRange: (startReference, endReference, sheetName = sheet.name) => {
          const bounds = parseRange(`${startReference}:${endReference}`);
          const referenceSheet = workbook.worksheets.getItem(sheetName);
          return evaluateFormulaRange(referenceSheet, bounds, evaluateCell);
        },
        getFullColumnRange: (startReference, endReference, sheetName = sheet.name) => {
          const referenceSheet = workbook.worksheets.getItem(sheetName);
          return evaluateFormulaRange(referenceSheet, fullColumnBounds(referenceSheet, startReference, endReference), evaluateCell, true);
        },
        getFullRowRange: (startRow, endRow, sheetName = sheet.name) => {
          const referenceSheet = workbook.worksheets.getItem(sheetName);
          return evaluateFormulaRange(referenceSheet, fullRowBounds(referenceSheet, startRow, endRow), evaluateCell, true);
        },
        getSubtotal: (functionNumber, references) => {
          const { includeHiddenRows } = subtotalFunction(functionNumber);
          const values = [];
          for (const reference of references) {
            const referenceSheet = workbook.worksheets.getItem(reference.sheetName ?? sheet.name);
            const bounds = parseRange(`${reference.start}:${reference.end}`);
            for (let currentRow = bounds.start.row; currentRow <= bounds.end.row; currentRow += 1) {
              if (!autoFilterIncludesRow(referenceSheet, currentRow, evaluateCell)) continue;
              if (!includeHiddenRows && referenceSheet._hiddenRows.has(currentRow)) continue;
              for (let currentColumn = bounds.start.column; currentColumn <= bounds.end.column; currentColumn += 1) {
                const nestedFormula = formulaAt(referenceSheet, currentRow, currentColumn);
                if (nestedFormula && /^\s*=\s*(?:_xlfn\.)?SUBTOTAL\s*\(/i.test(nestedFormula)) continue;
                values.push(evaluateCell(referenceSheet, currentRow, currentColumn));
              }
            }
          }
          return evaluateSubtotal(functionNumber, values);
        },
        getTableReference: (reference) => evaluateStructuredTableReference(workbook, reference, sheet, row, evaluateCell),
        getSpill: (reference, sheetName = sheet.name) => {
          const bounds = parseRange(reference);
          const target = workbook.worksheets.getItem(sheetName);
          const anchorKey = `${bounds.start.row}:${bounds.start.column}`;
          const spill = target._spillRanges.get(anchorKey);
          if (!spill) throw new FormulaEvaluationError("unsupported_formula", "cell does not contain a dynamic array spill");
          return Array.from({ length: spill.rows }, (_value, spillRow) => Array.from({ length: spill.columns }, (_item, spillColumn) =>
            valueAt(target, bounds.start.row + spillRow, bounds.start.column + spillColumn)));
        },
      }, sheet.name));
      let anchorValue = value;
      if (Array.isArray(value)) {
        const matrix = value.length && Array.isArray(value[0]) ? value : value.map((item) => [item]);
        const columns = matrix[0]?.length ?? 0;
        const cellCount = matrix.length * columns;
        if (!matrix.length || !columns || matrix.some((spillRow) => !Array.isArray(spillRow) || spillRow.length !== columns)
          || cellCount > 100_000 || row + matrix.length > 1_048_576 || column + columns > 16_384) {
          throw new FormulaEvaluationError("unsupported_formula", "dynamic array result is empty, irregular, too large, or outside the worksheet");
        }
        for (const spillRow of matrix) for (const spillValue of spillRow) validateCell(spillValue);
        for (let spillRow = 0; spillRow < matrix.length; spillRow += 1) {
          for (let spillColumn = 0; spillColumn < columns; spillColumn += 1) {
            if (spillRow === 0 && spillColumn === 0) continue;
            const targetRow = row + spillRow;
            const targetColumn = column + spillColumn;
            if (formulaAt(sheet, targetRow, targetColumn) !== null || valueAt(sheet, targetRow, targetColumn) !== null) {
              blockedSpills += 1;
              throw new FormulaEvaluationError("unsupported_formula", "dynamic array spill range is blocked by existing cell content");
            }
          }
        }
        for (let spillRow = 0; spillRow < matrix.length; spillRow += 1) {
          for (let spillColumn = 0; spillColumn < columns; spillColumn += 1) {
            const targetRow = row + spillRow;
            const targetColumn = column + spillColumn;
            sheet.rows[targetRow] ??= [];
            sheet.rows[targetRow][targetColumn] = matrix[spillRow][spillColumn];
            if (spillRow !== 0 || spillColumn !== 0) {
              const spillKey = `${targetRow}:${targetColumn}`;
              sheet._spillCells.add(spillKey);
              sheet._spillOwners.set(spillKey, key.split("!").at(-1));
              spilledCells += 1;
            }
          }
        }
        sheet._spillRanges.set(`${row}:${column}`, { rows: matrix.length, columns });
        spilledArrays += 1;
        anchorValue = matrix[0][0];
      } else {
        validateCell(value);
      }
      sheet.rows[row] ??= [];
      sheet.rows[row][column] = anchorValue;
      evaluated += 1;
      evaluatedValues.set(key, anchorValue);
      return anchorValue;
    } finally {
      evaluating.delete(key);
    }
  };

  for (const sheet of workbook.worksheets.items) {
    for (let row = 0; row < sheet.formulaRows.length; row += 1) {
      for (let column = 0; column < (sheet.formulaRows[row]?.length ?? 0); column += 1) {
        if (formulaAt(sheet, row, column) === null) continue;
        try {
          evaluateCell(sheet, row, column);
        } catch (error) {
          if (error instanceof FormulaEvaluationError || error?.code === "unsupported_formula" || error?.code === "worksheet_not_found") {
            unsupported += 1;
          } else {
            throw error;
          }
        }
      }
    }
  }

  let dataTableCount = 0;
  let dataTableEvaluated = 0;
  let dataTableUnsupported = 0;
  if (options.dataTables !== false) for (const sheet of workbook.worksheets.items) {
    for (const table of sheet._dataTableData) {
      dataTableCount += 1;
      const bounds = parseRange(table.range);
      const rowInput = table.rowInput ? parseRange(table.rowInput).start : null;
      const columnInput = table.columnInput ? parseRange(table.columnInput).start : null;
      const twoVariable = Boolean(rowInput && columnInput);
      for (let row = bounds.start.row + 1; row <= bounds.end.row; row += 1) {
        for (let column = bounds.start.column + 1; column <= bounds.end.column; column += 1) {
          const formulaRow = table.rowInput && !table.columnInput ? row
            : table.columnInput && !table.rowInput ? bounds.start.row
              : bounds.start.row;
          const formulaColumn = table.columnInput && !table.rowInput ? column : bounds.start.column;
          const outputFormula = formulaAt(sheet, formulaRow, formulaColumn);
          const overrides = new Map();
          if (rowInput) overrides.set(`${sheet.name}!${rowInput.row}:${rowInput.column}`, valueAt(sheet, bounds.start.row, column));
          if (columnInput) overrides.set(`${sheet.name}!${columnInput.row}:${columnInput.column}`, valueAt(sheet, row, bounds.start.column));
          const scenarioCache = new Map();
          const scenarioStack = new Set();
          const evaluateScenarioCell = (targetSheet, targetRow, targetColumn) => {
            const key = `${targetSheet.name}!${targetRow}:${targetColumn}`;
            if (overrides.has(key)) return overrides.get(key);
            const formula = formulaAt(targetSheet, targetRow, targetColumn);
            if (formula === null) return valueAt(targetSheet, targetRow, targetColumn);
            if (scenarioCache.has(key)) return scenarioCache.get(key);
            if (scenarioStack.has(key)) throw new FormulaEvaluationError("unsupported_formula", "circular formula reference");
            scenarioStack.add(key);
            try {
              const result = evaluateFormula(formula, withDefinedNames(workbook, {
                baseRow: targetRow,
                baseColumn: targetColumn,
                uses1904DateSystem: workbook._uses1904DateSystem,
                getCell: (reference, sheetName = targetSheet.name) => {
                  const cell = parseRange(reference).start;
                  return evaluateScenarioCell(workbook.worksheets.getItem(sheetName), cell.row, cell.column);
                },
                getRange: (startReference, endReference, sheetName = targetSheet.name) => {
                  const range = parseRange(`${startReference}:${endReference}`);
                  const referenceSheet = workbook.worksheets.getItem(sheetName);
                    return evaluateFormulaRange(referenceSheet, range, evaluateScenarioCell);
                  },
                  getFullColumnRange: (startReference, endReference, sheetName = targetSheet.name) => {
                    const referenceSheet = workbook.worksheets.getItem(sheetName);
                    return evaluateFormulaRange(referenceSheet, fullColumnBounds(referenceSheet, startReference, endReference), evaluateScenarioCell, true);
                  },
                  getFullRowRange: (startRow, endRow, sheetName = targetSheet.name) => {
                    const referenceSheet = workbook.worksheets.getItem(sheetName);
                    return evaluateFormulaRange(referenceSheet, fullRowBounds(referenceSheet, startRow, endRow), evaluateScenarioCell, true);
                },
                getTableReference: (reference) => evaluateStructuredTableReference(workbook, reference, targetSheet, targetRow, evaluateScenarioCell),
              }, targetSheet.name));
              validateCell(result);
              scenarioCache.set(key, result);
              return result;
            } finally {
              scenarioStack.delete(key);
            }
          };
          try {
            const result = evaluateFormula(outputFormula, withDefinedNames(workbook, {
              baseRow: twoVariable ? row : formulaRow,
              baseColumn: twoVariable ? column : formulaColumn,
              uses1904DateSystem: workbook._uses1904DateSystem,
              getCell: (reference, sheetName = sheet.name) => {
                const cell = parseRange(reference).start;
                return evaluateScenarioCell(workbook.worksheets.getItem(sheetName), cell.row, cell.column);
              },
              getRange: (startReference, endReference, sheetName = sheet.name) => {
                const range = parseRange(`${startReference}:${endReference}`);
                const referenceSheet = workbook.worksheets.getItem(sheetName);
                return evaluateFormulaRange(referenceSheet, range, evaluateScenarioCell);
              },
              getFullColumnRange: (startReference, endReference, sheetName = sheet.name) => {
                const referenceSheet = workbook.worksheets.getItem(sheetName);
                return evaluateFormulaRange(referenceSheet, fullColumnBounds(referenceSheet, startReference, endReference), evaluateScenarioCell, true);
              },
              getFullRowRange: (startRow, endRow, sheetName = sheet.name) => {
                const referenceSheet = workbook.worksheets.getItem(sheetName);
                return evaluateFormulaRange(referenceSheet, fullRowBounds(referenceSheet, startRow, endRow), evaluateScenarioCell, true);
              },
              getTableReference: (reference) => evaluateStructuredTableReference(workbook, reference, sheet, bounds.start.row, evaluateScenarioCell),
            }, sheet.name));
            validateCell(result);
            sheet.rows[row] ??= [];
            sheet.rows[row][column] = result;
            dataTableEvaluated += 1;
          } catch (error) {
            if (!(error instanceof FormulaEvaluationError) && error?.code !== "unsupported_formula") throw error;
            sheet.rows[row] ??= [];
            sheet.rows[row][column] = null;
            dataTableUnsupported += 1;
          }
        }
      }
    }
  }
  return {
    ok: true,
    formulas,
    evaluated,
    unsupported,
    ...(spilledArrays || blockedSpills ? { dynamicArrays: { spilledArrays, spilledCells, blockedSpills } } : {}),
    ...(dataTableCount ? { dataTables: { total: dataTableCount, evaluated: dataTableEvaluated, unsupported: dataTableUnsupported } } : {}),
    circularReferences: circularReferenceCells.size,
  };
}
