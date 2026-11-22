import { FormulaEvaluationError } from "./formula-engine.mjs";
import { parseRange } from "./a1-range.mjs";
import { valueAt } from "./workbook-cell-data.mjs";

export function evaluateStructuredTableReference(workbook, reference, currentSheet, currentRow, evaluateCell) {
  const tableNameMatch = /^([A-Za-z_][A-Za-z0-9_.]*)/.exec(reference);
  const tableName = tableNameMatch && reference[tableNameMatch[0].length] === "[" ? tableNameMatch[0] : null;
  const body = tableName ? reference.slice(tableName.length) : reference;
  const selectors = parseStructuredReferenceSelectors(body);
  if (!selectors.length) throw new FormulaEvaluationError("unsupported_formula", "invalid structured table reference");

  const tables = workbook.worksheets.items.flatMap((sheet) => sheet._tableData
    .filter((table) => tableName
      ? table.name.toLocaleLowerCase("en-US") === tableName.toLocaleLowerCase("en-US")
      : sheet === currentSheet && parseRange(table.range).start.row <= currentRow && parseRange(table.range).end.row >= currentRow)
    .map((table) => ({ sheet, table })));
  if (!tables.length) throw new FormulaEvaluationError("unsupported_formula", `table not found for structured reference: ${reference}`);
  const selected = tables.length === 1 ? tables[0] : tables.find(({ sheet }) => sheet === currentSheet);
  if (!selected) throw new FormulaEvaluationError("unsupported_formula", `table name is ambiguous: ${tableName}`);

  const { sheet, table } = selected;
  const bounds = parseRange(table.range);
  const special = selectors.find((selector) => selector.raw.startsWith("#"))?.raw.toLocaleLowerCase("en-US");
  const rowSpecific = selectors.some((selector) => selector.rowSpecific)
    || special === "#this row";
  const headerRow = bounds.start.row;
  const dataStart = headerRow + (table.hasHeaders ? 1 : 0);
  const dataEnd = bounds.end.row - (table.showTotals ? 1 : 0);
  let startRow = dataStart;
  let endRow = dataEnd;
  if (special === "#headers") {
    if (!table.hasHeaders) throw new FormulaEvaluationError("unsupported_formula", "table has no header row");
    startRow = headerRow;
    endRow = headerRow;
  } else if (special === "#totals") {
    if (!table.showTotals) throw new FormulaEvaluationError("unsupported_formula", "table has no totals row");
    startRow = bounds.end.row;
    endRow = bounds.end.row;
  } else if (special === "#all") {
    startRow = bounds.start.row;
    endRow = bounds.end.row;
  } else if (special !== undefined && special !== "#data" && special !== "#this row") {
    throw new FormulaEvaluationError("unsupported_formula", `unsupported table selector: ${special}`);
  }

  const fields = selectors.filter((selector) => !selector.raw.startsWith("#") && selector.raw !== "");
  const columnFor = (field) => {
    const name = field.trim();
    if (!table.hasHeaders) throw new FormulaEvaluationError("unsupported_formula", "column-name references require table headers");
    for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
      const header = valueAt(sheet, headerRow, column);
      if (typeof header === "string" && header.toLocaleLowerCase("en-US") === name.toLocaleLowerCase("en-US")) return column;
    }
    throw new FormulaEvaluationError("unsupported_formula", `table column not found: ${name}`);
  };
  let columns = Array.from({ length: bounds.columns }, (_value, index) => bounds.start.column + index);
  if (fields.length) {
    const selectedColumns = fields.flatMap((field) => field.columns);
    const first = columnFor(selectedColumns[0]);
    if (fields.some((field) => field.columnRange)) {
      const last = columnFor(selectedColumns.at(-1));
      columns = Array.from({ length: Math.abs(last - first) + 1 }, (_value, index) => Math.min(first, last) + index);
    } else {
      columns = [first];
    }
  }
  if (rowSpecific) {
    if (sheet !== currentSheet || currentRow < dataStart || currentRow > dataEnd) {
      throw new FormulaEvaluationError("unsupported_formula", "this-row structured references must be evaluated inside their table data rows");
    }
    startRow = currentRow;
    endRow = currentRow;
  }
  if (endRow < startRow) throw new FormulaEvaluationError("unsupported_formula", "structured reference has no rows");

  if (evaluateCell === null) return { sheet, startRow, endRow, columns };

  const matrix = Array.from({ length: endRow - startRow + 1 }, (_value, rowIndex) =>
    columns.map((column) => evaluateCell(sheet, startRow + rowIndex, column)));
  if (rowSpecific && columns.length === 1) return matrix[0][0];
  if (matrix.length === 1 && columns.length === 1) return matrix[0][0];
  return matrix;
}

function parseStructuredReferenceSelectors(body) {
  const splitTopLevel = (source, delimiter) => {
    const parts = [];
    let start = 0;
    let depth = 0;
    for (let index = 0; index < source.length; index += 1) {
      const character = source[index];
      if (character === "'" && "'[]#@".includes(source[index + 1] ?? "")) {
        index += 1;
      } else if (character === "[") {
        depth += 1;
      } else if (character === "]") {
        depth -= 1;
      } else if (character === delimiter && depth === 0) {
        parts.push(source.slice(start, index).trim());
        start = index + 1;
      }
    }
    parts.push(source.slice(start).trim());
    return parts;
  };
  const unwrap = (source) => {
    const value = source.trim();
    if (!value.startsWith("[") || !value.endsWith("]")) return value;
    let depth = 0;
    for (let index = 0; index < value.length; index += 1) {
      const character = value[index];
      if (character === "'" && "'[]#@".includes(value[index + 1] ?? "")) {
        index += 1;
      } else if (character === "[") {
        depth += 1;
      } else if (character === "]") {
        depth -= 1;
        if (depth === 0 && index !== value.length - 1) return value;
      }
    }
    return depth === 0 ? value.slice(1, -1).trim() : value;
  };
  const decodeColumn = (source) => {
    let decoded = "";
    for (let index = 0; index < source.length; index += 1) {
      if (source[index] === "'" && "'[]#@".includes(source[index + 1] ?? "")) {
        decoded += source[++index];
      } else {
        decoded += source[index];
      }
    }
    return decoded.trim();
  };
  const splitColumnRange = (source) => {
    const parts = splitTopLevel(source, ":");
    return parts.length === 2 ? parts.map(unwrap) : null;
  };

  const trimmed = body.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  const inner = trimmed.slice(1, -1);
  return splitTopLevel(inner, ",").filter(Boolean).map((raw) => {
    const range = splitColumnRange(raw);
    const columnRaw = range ? null : unwrap(raw);
    const rowSpecific = columnRaw?.startsWith("@") ?? false;
    const columns = range
      ? range.map(decodeColumn)
      : [decodeColumn(rowSpecific ? columnRaw.slice(1) : columnRaw)];
    return { raw: columnRaw ?? raw, rowSpecific, columnRange: Boolean(range), columns };
  });
}
