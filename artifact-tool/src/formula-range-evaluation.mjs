import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { columnIndex } from "./formula-references.mjs";

const MAX_BOUNDED_FORMULA_REFERENCE_CELLS = 100_000;

export function evaluateFormulaRange(sheet, bounds, evaluateCell, fullReference = false) {
  const cellCount = (bounds.end.row - bounds.start.row + 1) * (bounds.end.column - bounds.start.column + 1);
  if (fullReference && cellCount > MAX_BOUNDED_FORMULA_REFERENCE_CELLS) {
    throw new FormulaEvaluationError("unsupported_formula", "full-row and full-column references are limited to 100000 used cells");
  }
  const values = [];
  for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
    const rowValues = [];
    for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
      rowValues.push(evaluateCell(sheet, row, column));
    }
    values.push(rowValues);
  }
  return values;
}

export function fullColumnBounds(sheet, startReference, endReference) {
  const startColumn = columnIndex(startReference.replaceAll("$", ""));
  const endColumn = columnIndex(endReference.replaceAll("$", ""));
  const rows = Math.max(sheet.dimensions().rows, 1);
  if (startColumn < 0 || endColumn >= 16_384 || endColumn < startColumn) {
    throw new FormulaEvaluationError("unsupported_formula", "full-column range is outside worksheet limits or reversed");
  }
  return {
    start: { row: 0, column: startColumn },
    end: { row: rows - 1, column: endColumn },
  };
}

export function fullRowBounds(sheet, startRow, endRow) {
  const columns = Math.max(sheet.dimensions().columns, 1);
  if (startRow < 1 || endRow > 1_048_576 || endRow < startRow) {
    throw new FormulaEvaluationError("unsupported_formula", "full-row range is outside worksheet limits or reversed");
  }
  return {
    start: { row: startRow - 1, column: 0 },
    end: { row: endRow - 1, column: columns - 1 },
  };
}
