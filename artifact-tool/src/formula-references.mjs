import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";

export function columnIndex(label) {
  let value = 0;
  for (const character of label.toUpperCase()) value = value * 26 + character.charCodeAt(0) - 64;
  return value - 1;
}

export function columnName(index) {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

const CELL_REFERENCE = /(?<![A-Za-z0-9_.])(?:(?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*)(?![A-Za-z0-9_(])/g;
const STRUCTURAL_REFERENCE = /(?<![A-Za-z0-9_.])((?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*)(?::((?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*))?(?![A-Za-z0-9_(])/g;

export function shiftFormulaReferences(formula, targetSheet, contextSheet, axis, index, count, operation) {
  if (typeof formula !== "string" || typeof targetSheet !== "string" || typeof contextSheet !== "string"
    || !["row", "column"].includes(axis) || !Number.isInteger(index) || index < 0
    || !Number.isInteger(count) || count < 1 || !["insert", "delete"].includes(operation)) {
    throw new FormulaEvaluationError("invalid_formula", "structural formula updates require a formula, sheet, axis, index, count, and operation");
  }
  const target = targetSheet.toLocaleLowerCase("en-US");
  const axisPosition = (column, row) => axis === "row" ? Number(row) - 1 : columnIndex(column);
  const transform = (start, end) => {
    if (operation === "insert") {
      if (index <= start) return [start + count, end + count];
      if (index <= end) return [start, end + count];
      return [start, end];
    }
    const deletedEnd = index + count - 1;
    if (deletedEnd < start) return [start - count, end - count];
    if (index > end) return [start, end];
    const nextStart = start < index ? start : index;
    const nextEnd = end > deletedEnd ? end - count : index - 1;
    return nextEnd < nextStart ? null : [nextStart, nextEnd];
  };
  const sheetValue = (prefix) => prefix ? prefix.slice(0, -1).replace(/^'|'$/g, "").replaceAll("''", "'") : contextSheet;
  return mapOutsideFormulaStrings(formula, (segment) => segment.replace(
    STRUCTURAL_REFERENCE,
    (match, sheetPrefix = "", absoluteColumn = "", column = "", absoluteRow = "", row = "", secondSheetPrefix = "", secondAbsoluteColumn = "", secondColumn = "", secondAbsoluteRow = "", secondRow = "") => {
      const firstSheet = sheetValue(sheetPrefix).toLocaleLowerCase("en-US");
      if (firstSheet !== target) return match;
      const isRange = Boolean(secondColumn);
      if (isRange && secondSheetPrefix && sheetValue(secondSheetPrefix).toLocaleLowerCase("en-US") !== target) return match;
      const startPosition = axisPosition(column, row);
      const endPosition = isRange ? axisPosition(secondColumn, secondRow) : startPosition;
      const updated = transform(startPosition, endPosition);
      if (!updated) return "#REF!";
      const [nextStart, nextEnd] = updated;
      const maximum = axis === "row" ? 1_048_576 : 16_384;
      if (nextStart < 0 || nextEnd >= maximum) return "#REF!";
      const format = (columnText, rowText, absoluteColumnText, absoluteRowText, position) => axis === "row"
        ? `${absoluteColumnText}${columnText}${absoluteRowText}${position + 1}`
        : `${absoluteColumnText}${columnName(position)}${absoluteRowText}${rowText}`;
      const first = format(column, row, absoluteColumn, absoluteRow, nextStart);
      if (!isRange) return `${sheetPrefix}${first}`;
      const last = format(secondColumn, secondRow, secondAbsoluteColumn, secondAbsoluteRow, nextEnd);
      return `${sheetPrefix}${first}:${secondSheetPrefix}${last}`;
    },
  ));
}

function mapOutsideFormulaStrings(formula, map) {
  let output = "";
  let index = 0;
  while (index < formula.length) {
    if (formula[index] === '"') {
      const start = index;
      index += 1;
      while (index < formula.length) {
        if (formula[index] === '"' && formula[index + 1] === '"') index += 2;
        else if (formula[index++] === '"') break;
      }
      output += formula.slice(start, index);
      continue;
    }
    const nextQuote = formula.indexOf('"', index);
    const end = nextQuote < 0 ? formula.length : nextQuote;
    output += map(formula.slice(index, end));
    index = end;
  }
  return output;
}

function r1c1Part(index, base, absolute) {
  if (absolute) return String(index + 1);
  const offset = index - base;
  return offset === 0 ? "" : `[${offset}]`;
}

export function formulaToR1C1(formula, baseRow, baseColumn) {
  if (typeof formula !== "string" || !Number.isInteger(baseRow) || !Number.isInteger(baseColumn)) {
    throw new FormulaEvaluationError("invalid_formula", "R1C1 conversion requires a formula and integer cell coordinates");
  }
  return mapOutsideFormulaStrings(formula, (segment) => segment.replace(
    /(?<![A-Za-z0-9_.])((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]*)(?![A-Za-z0-9_(])/g,
    (match, sheet = "", absoluteColumn, letters, absoluteRow, rowText) => {
      const row = Number(rowText) - 1;
      const column = columnIndex(letters);
      return `${sheet}R${r1c1Part(row, baseRow, Boolean(absoluteRow))}C${r1c1Part(column, baseColumn, Boolean(absoluteColumn))}`;
    },
  ));
}

export function formulaFromR1C1(formula, baseRow, baseColumn) {
  if (typeof formula !== "string" || !Number.isInteger(baseRow) || !Number.isInteger(baseColumn)) {
    throw new FormulaEvaluationError("invalid_formula", "R1C1 conversion requires a formula and integer cell coordinates");
  }
  return mapOutsideFormulaStrings(formula, (segment) => segment.replace(
    /(?<![A-Za-z0-9_.])((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?R(\[-?\d+\]|\d*)C(\[-?\d+\]|\d*)(?![A-Za-z0-9_])/gi,
    (match, sheet = "", rowPart, columnPart) => {
      const coordinate = (part, base) => part.startsWith("[")
        ? base + Number(part.slice(1, -1))
        : part === "" ? base : Number(part) - 1;
      const row = coordinate(rowPart, baseRow);
      const column = coordinate(columnPart, baseColumn);
      if (row < 0 || row >= 1_048_576 || column < 0 || column >= 16_384) return "#REF!";
      const absoluteRow = !rowPart.startsWith("[") && rowPart !== "";
      const absoluteColumn = !columnPart.startsWith("[") && columnPart !== "";
      return `${sheet}${absoluteColumn ? "$" : ""}${columnName(column)}${absoluteRow ? "$" : ""}${row + 1}`;
    },
  ));
}

export function translateFormula(formula, rowDelta, columnDelta) {
  if (typeof formula !== "string" || !Number.isInteger(rowDelta) || !Number.isInteger(columnDelta)) {
    throw new FormulaEvaluationError("invalid_formula", "formula translation requires a formula and integer offsets");
  }
  let output = "";
  let index = 0;
  while (index < formula.length) {
    if (formula[index] === '"') {
      const start = index;
      index += 1;
      while (index < formula.length) {
        if (formula[index] === '"' && formula[index + 1] === '"') index += 2;
        else if (formula[index++] === '"') break;
      }
      output += formula.slice(start, index);
      continue;
    }
    const nextQuote = formula.indexOf('"', index);
    const end = nextQuote < 0 ? formula.length : nextQuote;
    const unquoted = formula.slice(index, end).replace(CELL_REFERENCE, (match, absoluteColumn, letters, absoluteRow, rowText) => {
      let row = Number(rowText) - 1;
      let column = columnIndex(letters);
      if (!absoluteRow) row += rowDelta;
      if (!absoluteColumn) column += columnDelta;
      if (row < 0 || row >= 1_048_576 || column < 0 || column >= 16_384) return "#REF!";
      return `${absoluteColumn}${columnName(column)}${absoluteRow}${row + 1}`;
    });
    output += unquoted;
    index = end;
  }
  return output;
}
