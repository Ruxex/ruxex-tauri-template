import { parseRange } from "./a1-range.mjs";
import { FormulaEvaluationError, evaluateFormula } from "./formula-engine.mjs";
import { formulaAt } from "./workbook-cell-data.mjs";
import { expandRangeBorderFormat } from "./workbook-borders.mjs";

export function withDefinedNames(workbook, context, defaultSheet, nameStack = new Set()) {
  return {
    ...context,
    getFormula: (reference, scopeSheet = defaultSheet) => {
      const bounds = parseRange(reference);
      const targetSheet = workbook.worksheets.getItem(scopeSheet);
      return formulaAt(targetSheet, bounds.start.row, bounds.start.column);
    },
    getNamedReference: (name, scopeSheet = defaultSheet) => {
      const definedName = workbook.names._resolve(name, scopeSheet);
      if (!definedName) throw new FormulaEvaluationError("unsupported_formula", `undefined name: ${name}`);
      const reference = /^\s*=?\s*(?:(?<sheet>'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(?<start>\$?[A-Z]{1,3}\$?[1-9][0-9]*)(?::(?<end>\$?[A-Z]{1,3}\$?[1-9][0-9]*))?\s*$/i.exec(definedName.refersTo);
      if (!reference) throw new FormulaEvaluationError("unsupported_formula", `defined name is not a direct cell or range reference: ${name}`);
      const sheetName = reference.groups.sheet
        ? reference.groups.sheet.replace(/^'|'$/g, "").replaceAll("''", "'")
        : definedName.scope ?? scopeSheet;
      return { start: reference.groups.start, end: reference.groups.end ?? reference.groups.start, sheetName };
    },
    getName: (name, scopeSheet = defaultSheet) => {
      const definedName = workbook.names._resolve(name, scopeSheet);
      if (!definedName) throw new FormulaEvaluationError("unsupported_formula", `undefined name: ${name}`);
      const key = `${definedName.scope ?? "*"}!${definedName.name.toLocaleLowerCase("en-US")}`;
      if (nameStack.has(key)) throw new FormulaEvaluationError("unsupported_formula", `circular defined name: ${definedName.name}`);
      const nextStack = new Set(nameStack).add(key);
      return evaluateFormula(definedName.refersTo, withDefinedNames(workbook, context, scopeSheet, nextStack));
    },
  };
}

function formatForEngine(format) {
  return {
    range: format.range,
    font: format.font,
    fill: format.fill,
    horizontal_alignment: format.horizontalAlignment,
    vertical_alignment: format.verticalAlignment,
    wrap_text: format.wrapText,
    number_format: format.numberFormat,
    borders: format.borders,
    style_index: format.styleIndex,
  };
}

export function sheetForEngine(sheet) {
  const formatEntries = [...sheet.formats.values()];
  const formats = formatEntries.flatMap((format) => expandRangeBorderFormat(format).map(formatForEngine));
  for (const entry of formatEntries) {
    if (!Object.hasOwn(entry, "numberFormat")) continue;
    const cell = parseRange(entry.range);
    if (cell.rows !== 1 || cell.columns !== 1) continue;
    const currentNumberFormat = [...formatEntries].reverse().find((format) => {
      if (!Object.hasOwn(format, "numberFormat")) return false;
      const range = parseRange(format.range);
      return cell.start.row >= range.start.row && cell.start.row <= range.end.row
        && cell.start.column >= range.start.column && cell.start.column <= range.end.column;
    });
    if (currentNumberFormat !== entry) continue;
    const effectiveFormat = { range: cell.reference };
    for (const format of formatEntries) {
      const range = parseRange(format.range);
      if (cell.start.row < range.start.row || cell.start.row > range.end.row
        || cell.start.column < range.start.column || cell.start.column > range.end.column) continue;
      for (const [key, value] of Object.entries(format)) {
        if (key !== "range") effectiveFormat[key] = value;
      }
    }
    formats.push(...expandRangeBorderFormat(effectiveFormat).map(formatForEngine));
  }
  const columnWidths = [...sheet.columnWidths.entries()].map(([column, width]) => ({ column, width }));
  return {
    name: sheet.name,
    visibility: sheet.visibility,
    rows: Array.from({ length: sheet.rows.length }, (_, index) =>
      (sheet.rows[index] ?? []).map((value, column) => sheet._spillCells.has(`${index}:${column}`) ? null : value)),
    formulas: Array.from({ length: sheet.formulaRows.length }, (_, index) => sheet.formulaRows[index] ?? []),
    array_formulas: (sheet._arrayFormulas ?? []).map(({ cell, range, attributes }) => ({ cell, range, attributes })),
    formats,
    merges: sheet.merges,
    column_widths: columnWidths,
    row_heights: [...sheet.rowHeights.entries()].map(([rowIndex, height]) => ({ row_index: rowIndex, height })),
    hidden_rows: [...sheet._hiddenRows],
    hidden_columns: [...sheet._hiddenColumns],
    autofit_columns: sheet._autofitColumns,
    autofit_column_ranges: sheet._autofitColumnRanges,
    tables: sheet._tableData.map((table) => ({
      name: table.name,
      range: table.range,
      has_headers: table.hasHeaders,
      style: table.style,
      show_totals: table.showTotals,
      show_banded_columns: table.showBandedColumns,
      show_banded_rows: table.showBandedRows,
      show_filter_button: table.showFilterButton,
    })),
    auto_filter: sheet._autoFilterData
      ? {
        range: sheet._autoFilterData.range,
        columns: sheet._autoFilterData.columns.map((filter) => ({ index: filter.column, ...filter })),
      }
      : null,
    pivot_tables: sheet._pivotTableData,
    charts: [...sheet._chartData],
    images: sheet._imageData,
    shapes: sheet._shapeData,
    sparklines: sheet._sparklineData,
    data_tables: sheet._dataTableData,
    notes: sheet._noteData,
    comments: sheet._commentData,
    comment_person: sheet.workbook.comments.self,
    comment_people: sheet.workbook.comments.people,
    freeze_panes: sheet._freezePanes,
    show_gridlines: sheet._showGridlines,
    tab_color: sheet._tabColor,
    data_validations: sheet._dataValidationData,
    conditional_formats: sheet._conditionalFormatData,
  };
}
