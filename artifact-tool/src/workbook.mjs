import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { recalculateWorkbook } from "./workbook-recalculation.mjs";
import { FormulaEvaluationError, shiftFormulaReferences } from "./formula-engine.mjs";
import { runEngine } from "./engine-client.mjs";
import { searchSpreadsheetCapabilities, spreadsheetCapabilities } from "./spreadsheet-capabilities.mjs";
import { searchFormulaHelp } from "./formula-help.mjs";
import { searchApiHelp } from "./api-help.mjs";
import { boundInspectionOutput, inspectWorkbook, projectInspectionFields, traceWorkbook } from "./workbook-inspection.mjs";
import { parseCsv } from "./csv.mjs";
import {
  normalizeCellValue,
  validateColor,
} from "./workbook-validation.mjs";

import { columnLabel, rangeAddress, shiftRangeAddress } from "./workbook-address.mjs";
import { TableCollection, PivotTableCollection } from "./workbook-tables.mjs";
import { ChartCollection } from "./workbook-charts.mjs";
import { formulaAt } from "./workbook-cell-data.mjs";
import { sheetForEngine } from "./workbook-engine-adapter.mjs";
import { ConditionalFormatCollection } from "./workbook-conditional-formats.mjs";
import { Range } from "./workbook-range.mjs";
import { WorkbookCalculation, WorkbookComments, DataValidationCollection } from "./workbook-metadata.mjs";
import { ShapeCollection } from "./workbook-shapes.mjs";
import { chartReferencesEqual, chartSourceReferences, importedChartEdits, importedDrawingModel } from "./workbook-imported-drawings.mjs";
import {
  DataTableCollection,
  DefinedNameCollection,
  FreezePaneControl,
  ImageCollection,
  SparklineGroupCollection,
  WorkbookNoteCollection,
  WorksheetAutoFilter,
} from "./workbook-collections.mjs";

function cloneRows(rows) {
  return rows.map((row) => [...row]);
}

class RgbColor {
  constructor(rgb) {
    this.rgb = rgb;
    Object.freeze(this);
  }

  toString() {
    return this.rgb;
  }
}

class WorksheetCollection {
  constructor(workbook) {
    this.workbook = workbook;
  }

  add(name) {
    if (typeof name !== "string" || !name.trim()) {
      throw new ArtifactToolError("invalid_sheet_name", "worksheet name must be a non-empty string");
    }
    if (this.workbook.sheets.has(name)) {
      throw new ArtifactToolError("duplicate_sheet_name", `duplicate sheet name: ${name}`);
    }
    const sheet = new Worksheet(this.workbook, name, []);
    this.workbook.sheets.set(name, sheet);
    return sheet;
  }

  getItem(name) {
    const sheet = this.workbook.sheets.get(name);
    if (!sheet) throw new ArtifactToolError("worksheet_not_found", `worksheet not found: ${name}`);
    return sheet;
  }

  getItemAt(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.workbook.sheets.size) {
      throw new ArtifactToolError("worksheet_not_found", `worksheet index is out of range: ${index}`);
    }
    return this.items[index];
  }

  getActiveWorksheet() {
    const sheet = this.items[0];
    if (!sheet) throw new ArtifactToolError("worksheet_not_found", "workbook has no worksheets");
    return sheet;
  }

  get items() {
    return [...this.workbook.sheets.values()];
  }
}

class Worksheet {
  constructor(workbook, name, input = {}) {
    this.workbook = workbook;
    this.name = name;
    this._visibility = "visible";
    this.visibility = input.visibility ?? "visible";
    this.rows = cloneRows(input.rows ?? []).map((row) => row.map((value) => normalizeCellValue(value, workbook._uses1904DateSystem)));
    this.formulaRows = cloneRows(input.formulas ?? []).map((row) => row.map((value) => value ?? null));
    this.defaultFormat = structuredClone(input.defaultFormat ?? {});
    this._arrayFormulas = (input.arrayFormulas ?? []).map((formula) => ({
      ...structuredClone(formula),
      snapshot: JSON.stringify({
        values: this.getRange(formula.range).values,
        formulas: this.getRange(formula.range).formulas,
      }),
    }));
    this.formats = new Map((input.formats ?? []).map((format) => [format.range, format]));
    this.merges = [...(input.merges ?? [])];
    this.columnWidths = new Map((input.columnWidths ?? []).map((item) => [item.column, item.width]));
    this.rowHeights = new Map((input.rowHeights ?? []).map((item) => [item.rowIndex, item.height]));
    this._hiddenRows = new Set(input.hiddenRows ?? []);
    this._hiddenColumns = new Set(input.hiddenColumns ?? []);
    this._addressMetadataUnstable = false;
    this._autofitColumns = false;
    this._autofitColumnRanges = [];
    this._spillRanges = new Map();
    this._spillCells = new Set();
    this._spillOwners = new Map();
    this._freezePanes = { rows: input.freezePanes?.rows ?? 0, columns: input.freezePanes?.columns ?? 0 };
    this._showGridlines = input.showGridlines ?? true;
    this.tabColor = input.tabColor ?? null;
    this.freezePaneControl = new FreezePaneControl(this);
    this._imageData = [...(input.images ?? [])];
    this._shapeData = [...(input.shapes ?? [])];
    this._sparklineData = [...(input.sparklines ?? [])];
    this._noteData = [...(input.notes ?? [])];
    this._commentData = [...(input.comments ?? [])];
    this.imagesCollection = new ImageCollection(this);
    this.shapesCollection = new ShapeCollection(this);
    this.sparklineGroupsCollection = new SparklineGroupCollection(this);
    this._tableData = [...(input.tables ?? [])];
    this._autoFilterData = input.autoFilter ?? null;
    this.autoFilter = new WorksheetAutoFilter(this);
    this._pivotTableData = (input.pivotTables ?? []).map((item) => {
      const data = { ...item };
      const fieldNames = Array.isArray(data.fieldNames) ? [...data.fieldNames] : [];
      delete data.fieldNames;
      Object.defineProperty(data, "_fieldNames", { value: fieldNames, enumerable: false });
      return data;
    });
    this._chartData = [...(input.charts ?? [])];
    this._dataValidationData = [...(input.dataValidations ?? [])];
    this._conditionalFormatData = [...(input.conditionalFormats ?? [])];
    this._dataTableData = [...(input.dataTables ?? [])];
    this.tablesCollection = new TableCollection(this);
    this.pivotTablesCollection = new PivotTableCollection(this);
    this.chartsCollection = new ChartCollection(this);
    this.dataValidationsCollection = new DataValidationCollection(this);
    this.dataTablesCollection = new DataTableCollection(this);
  }

  getRange(reference) {
    return new Range(this, parseRange(reference));
  }

  mergeCells(reference) {
    return this.getRange(reference).merge();
  }

  unmergeCells(reference) {
    return this.getRange(reference).unmerge();
  }

  insertRows(index, count = 1) { return this._shiftStructure("row", index, count, "insert"); }
  deleteRows(index, count = 1) { return this._shiftStructure("row", index, count, "delete"); }
  insertColumns(index, count = 1) { return this._shiftStructure("column", index, count, "insert"); }
  deleteColumns(index, count = 1) { return this._shiftStructure("column", index, count, "delete"); }

  _shiftStructure(axis, index, count, operation) {
    const limit = axis === "row" ? 1_048_576 : 16_384;
    if (!Number.isInteger(index) || index < 0 || index >= limit
      || !Number.isInteger(count) || count < 1 || count > limit - index) {
      throw new ArtifactToolError("invalid_structure_operation", `${axis} index and count must fit worksheet limits`);
    }
    if (operation === "insert") {
      const firstDiscarded = limit - count;
      const rowsToCheck = Math.max(this.rows.length, this.formulaRows.length);
      for (let row = axis === "row" ? firstDiscarded : 0; row < rowsToCheck; row += 1) {
        const values = this.rows[row] ?? [];
        const formulas = this.formulaRows[row] ?? [];
        const cellsToCheck = axis === "column" ? firstDiscarded : 0;
        if (values.slice(cellsToCheck).some((value) => value !== null && value !== undefined)
          || formulas.slice(cellsToCheck).some((formula) => formula !== null && formula !== undefined)) {
          throw new ArtifactToolError("structure_operation_would_discard_cells", `inserting ${count} ${axis}${count === 1 ? "" : "s"} would push populated cells beyond the worksheet limit`);
        }
      }
    }
    const unsupported = [
      [this._spillRanges.size > 0, "dynamic arrays"],
      [this._dataTableData.length > 0, "sensitivity tables"],
      [this._pivotTableData.length > 0, "PivotTables"],
      [this._chartData.length > 0, "charts"],
      [this._imageData.length > 0, "images"],
      [this._shapeData.length > 0, "shapes"],
      [this._sparklineData.length > 0, "sparklines"],
      [this._noteData.length > 0 || this._commentData.length > 0, "notes or threaded comments"],
      [this._dataValidationData.length > 0, "data validation"],
      [this._conditionalFormatData.length > 0, "conditional formatting"],
    ].find(([present]) => present);
    if (unsupported) {
      throw new ArtifactToolError("unsupported_structure_operation", `structural edits are not supported on sheets containing ${unsupported[1]}`);
    }
    if (axis === "column" && this._autoFilterData) {
      throw new ArtifactToolError("unsupported_structure_operation", "column edits are not supported on sheets with an AutoFilter");
    }
    if (this.workbook.names._items.some((item) => item.scope === undefined
      && /(?<![A-Za-z0-9_.!$])\$?[A-Z]{1,3}\$?[1-9][0-9]*/i.test(item.refersTo))) {
      throw new ArtifactToolError("unsupported_structure_operation", "structural edits require workbook-scoped defined names to use explicit worksheet references");
    }

    for (const formulaSheet of this.workbook.worksheets.items) {
      for (let row = 0; row < formulaSheet.formulaRows.length; row += 1) {
        for (let column = 0; column < (formulaSheet.formulaRows[row]?.length ?? 0); column += 1) {
          const formula = formulaSheet.formulaRows[row][column];
          if (formula) formulaSheet.formulaRows[row][column] = shiftFormulaReferences(
            formula,
            this.name,
            formulaSheet.name,
            axis,
            index,
            count,
            operation,
          );
        }
      }
    }
    for (const name of this.workbook.names._items) {
      name.refersTo = shiftFormulaReferences(name.refersTo, this.name, name.scope ?? "", axis, index, count, operation);
    }

    const transformRanges = (items, key) => items.flatMap((item) => {
      const nextRange = shiftRangeAddress(item[key], axis, index, count, operation);
      return nextRange ? [{ ...item, [key]: nextRange }] : [];
    });
    const formats = [...this.formats.values()].flatMap((format) => {
      const nextRange = shiftRangeAddress(format.range, axis, index, count, operation);
      return nextRange ? [[nextRange, { ...format, range: nextRange }]] : [];
    });
    this.formats = new Map(formats);
    this.merges = transformRanges(this.merges, "range");
    this._tableData = transformRanges(this._tableData, "range");
    this._autofitColumnRanges = this._autofitColumnRanges.flatMap((range) => {
      const next = shiftRangeAddress(range, axis, index, count, operation);
      return next ? [next] : [];
    });
    if (this._autoFilterData) {
      const nextRange = shiftRangeAddress(this._autoFilterData.range, axis, index, count, operation);
      this._autoFilterData = nextRange ? { ...this._autoFilterData, range: nextRange } : null;
    }

    const shiftDimensionMap = (map) => {
      const entries = [];
      for (const [key, value] of map) {
        const position = axis === "row" ? Number(key) : parseRange(`${key}1`).start.column;
        const updated = shiftRangeAddress(
          axis === "row" ? `A${position + 1}` : `${columnLabel(position)}1`,
          axis,
          index,
          count,
          operation,
        );
        if (updated) {
          const cell = parseRange(updated).start;
          entries.push([axis === "row" ? cell.row : columnLabel(cell.column), value]);
        }
      }
      map.clear();
      for (const [key, value] of entries) map.set(key, value);
    };
    if (axis === "row") shiftDimensionMap(this.rowHeights);
    else shiftDimensionMap(this.columnWidths);
    if (axis === "row") {
      const hiddenRows = [...this._hiddenRows].flatMap((row) => {
        const shifted = shiftRangeAddress(`A${row + 1}`, axis, index, count, operation);
        return shifted ? [parseRange(shifted).start.row] : [];
      });
      this._hiddenRows = new Set(hiddenRows);
    } else {
      const hiddenColumns = [...this._hiddenColumns].flatMap((column) => {
        const shifted = shiftRangeAddress(`${columnLabel(column)}1`, axis, index, count, operation);
        return shifted ? [parseRange(shifted).start.column] : [];
      });
      this._hiddenColumns = new Set(hiddenColumns);
    }

    const freezeKey = axis === "row" ? "rows" : "columns";
    const frozen = this._freezePanes[freezeKey];
    if (operation === "insert" && index < frozen) this._freezePanes[freezeKey] = frozen + count;
    else if (operation === "delete" && index < frozen) this._freezePanes[freezeKey] = Math.max(index, frozen - Math.min(count, frozen - index));

    if (axis === "row") {
      const targetRows = operation === "insert" ? Math.max(index, this.rows.length, this.formulaRows.length) : 0;
      while (this.rows.length < targetRows) this.rows.push([]);
      while (this.formulaRows.length < targetRows) this.formulaRows.push([]);
      if (operation === "insert") {
        this.rows.splice(index, 0, ...Array.from({ length: count }, () => []));
        this.formulaRows.splice(index, 0, ...Array.from({ length: count }, () => []));
      } else {
        this.rows.splice(index, count);
        this.formulaRows.splice(index, count);
      }
    } else {
      const rows = Math.max(this.rows.length, this.formulaRows.length);
      for (let row = 0; row < rows; row += 1) {
        if (!this.rows[row]) this.rows[row] = [];
        if (!this.formulaRows[row]) this.formulaRows[row] = [];
        if (operation === "insert") {
          this.rows[row].splice(index, 0, ...Array(count).fill(null));
          this.formulaRows[row].splice(index, 0, ...Array(count).fill(null));
        } else {
          this.rows[row].splice(index, count);
          this.formulaRows[row].splice(index, count);
        }
      }
    }
    this.workbook.recalculate({ dataTables: false });
    this._addressMetadataUnstable = true;
    return this;
  }

  get tabColor() {
    return this._tabColor === null ? null : new RgbColor(this._tabColor);
  }

  set tabColor(color) {
    if (color === null || color === undefined) {
      this._tabColor = null;
      return;
    }
    validateColor(color);
    this._tabColor = color;
  }

  get visibility() {
    return this._visibility;
  }

  set visibility(value) {
    if (!["visible", "hidden", "veryHidden"].includes(value)) {
      throw new ArtifactToolError("invalid_sheet_visibility", "worksheet visibility must be visible, hidden, or veryHidden");
    }
    this._visibility = value;
  }

  getRangeByIndexes(startRow, startColumn, rowCount, columnCount) {
    for (const [name, value] of Object.entries({ startRow, startColumn, rowCount, columnCount })) {
      if (!Number.isInteger(value) || value < 0 || ((name === "rowCount" || name === "columnCount") && value === 0)) {
        throw new ArtifactToolError("invalid_range", `${name} must be a non-negative integer${name.endsWith("Count") ? " greater than zero" : ""}`);
      }
    }
    return this.getRange(rangeAddress(startRow, startColumn, startRow + rowCount - 1, startColumn + columnCount - 1));
  }

  getCell(row, column) {
    return this.getRangeByIndexes(row, column, 1, 1);
  }

  getUsedRange(valuesOnly = false) {
    let firstRow = Infinity;
    let firstColumn = Infinity;
    let lastRow = -1;
    let lastColumn = -1;
    const include = (startRow, startColumn, endRow = startRow, endColumn = startColumn) => {
      firstRow = Math.min(firstRow, startRow);
      firstColumn = Math.min(firstColumn, startColumn);
      lastRow = Math.max(lastRow, endRow);
      lastColumn = Math.max(lastColumn, endColumn);
    };
    for (let row = 0; row < this.rows.length; row += 1) {
      for (let column = 0; column < (this.rows[row]?.length ?? 0); column += 1) {
        if (this.rows[row][column] !== null && this.rows[row][column] !== undefined && this.rows[row][column] !== "") {
          include(row, column);
        }
      }
    }
    if (!valuesOnly) {
      for (let row = 0; row < this.formulaRows.length; row += 1) {
        for (let column = 0; column < (this.formulaRows[row]?.length ?? 0); column += 1) {
          if (this.formulaRows[row][column]) {
            include(row, column);
          }
        }
      }
      for (const format of this.formats.values()) {
        const bounds = parseRange(format.range);
        include(bounds.start.row, bounds.start.column, bounds.end.row, bounds.end.column);
      }
    }
    if (lastRow < 0 || lastColumn < 0) return this.getRange("A1");
    return this.getRange(rangeAddress(firstRow, firstColumn, lastRow, lastColumn));
  }

  clearSpillAt(row, column) {
    const cellKey = `${row}:${column}`;
    const anchorKey = this._spillOwners.get(cellKey) ?? cellKey;
    const spill = this._spillRanges.get(anchorKey);
    if (!spill) {
      this._spillCells.delete(cellKey);
      this._spillOwners.delete(cellKey);
      return;
    }
    const [anchorRow, anchorColumn] = anchorKey.split(":").map(Number);
    for (let spillRow = anchorRow; spillRow < anchorRow + spill.rows; spillRow += 1) {
      for (let spillColumn = anchorColumn; spillColumn < anchorColumn + spill.columns; spillColumn += 1) {
        const spillKey = `${spillRow}:${spillColumn}`;
        if (spillKey !== anchorKey && this._spillCells.has(spillKey)) {
          if (formulaAt(this, spillRow, spillColumn) === null) {
            this.rows[spillRow] ??= [];
            this.rows[spillRow][spillColumn] = null;
          }
          this._spillCells.delete(spillKey);
          this._spillOwners.delete(spillKey);
        }
      }
    }
    this._spillRanges.delete(anchorKey);
  }

  get tables() {
    return this.tablesCollection;
  }

  get pivotTables() {
    return this.pivotTablesCollection;
  }

  get images() { return this.imagesCollection; }
  get shapes() { return this.shapesCollection; }
  get sparklineGroups() { return this.sparklineGroupsCollection; }
  get sparklines() { return this.sparklineGroups; }

  autofitColumns(bounds = undefined) {
    if (bounds) {
      const reference = rangeAddress(bounds.start.row, bounds.start.column, bounds.end.row, bounds.end.column);
      if (!this._autofitColumnRanges.includes(reference)) this._autofitColumnRanges.push(reference);
      return this.getRange(reference);
    }
    this._autofitColumns = true;
    return this;
  }

  autofitRows(bounds) {
    const defaultColumnWidth = 8.43;
    const defaultRowHeight = 15;
    for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
      let rowLines = 1;
      for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
        const value = this.rows[row]?.[column];
        const text = value === null || value === undefined ? "" : String(value);
        let wrapText = false;
        for (const format of this.formats.values()) {
          if (!format.wrapText) continue;
          const range = parseRange(format.range);
          if (row >= range.start.row && row <= range.end.row && column >= range.start.column && column <= range.end.column) {
            wrapText = true;
          }
        }
        const columnWidth = this.columnWidths.get(columnLabel(column)) ?? defaultColumnWidth;
        const maxCharacters = Math.max(1, Math.floor(columnWidth));
        const lines = text.split(/\r?\n/).reduce((count, line) => count + (wrapText ? Math.max(1, Math.ceil(Array.from(line).length / maxCharacters)) : 1), 0);
        rowLines = Math.max(rowLines, lines);
      }
      this.rowHeights.set(row, Math.min(409, Math.max(defaultRowHeight, rowLines * defaultRowHeight)));
    }
    return this.getRangeByIndexes(bounds.start.row, bounds.start.column, bounds.rows, bounds.columns);
  }

  get freezePanes() { return this.freezePaneControl; }

  get showGridlines() { return this._showGridlines; }

  set showGridlines(value) {
    if (typeof value !== "boolean") throw new ArtifactToolError("invalid_gridlines", "showGridlines must be boolean");
    this._showGridlines = value;
  }

  get showGridLines() { return this.showGridlines; }

  set showGridLines(value) { this.showGridlines = value; }

  get charts() {
    return this.chartsCollection;
  }

  deleteAllDrawings() {
    this._chartData = [];
    this._shapeData = [];
    this._imageData = [];
  }

  get dataValidations() {
    return this.dataValidationsCollection;
  }

  get dataTables() { return this.dataTablesCollection; }

  get conditionalFormats() {
    return new ConditionalFormatCollection(this);
  }

  get conditionalFormattings() {
    return this.conditionalFormats;
  }

  dimensions() {
    let columns = 0;
    for (const row of this.rows) columns = Math.max(columns, row?.length ?? 0);
    for (const row of this.formulaRows) columns = Math.max(columns, row?.length ?? 0);
    return { rows: Math.max(this.rows.length, this.formulaRows.length), columns };
  }

  rawTables() {
    return this._tableData;
  }

  rawCharts() {
    return this._chartData;
  }
}

export class Workbook {
  #lossyFeatures;
  #importedDrawings;
  #importedPivotTables;
  #importedHyperlinks;
  #importedExternalLinks;
  #importedArrayFormulaSheetNames;

  constructor(sheets = [], options = {}) {
    this.sheets = new Map();
    this.#lossyFeatures = structuredClone(options.lossyFeatures ?? []);
    this._uses1904DateSystem = options.uses1904DateSystem === true;
    this.calculation = new WorkbookCalculation(options.calculation);
    this.comments = new WorkbookComments(this, options.commentPerson, options.commentPeople ?? []);
    this.worksheets = new WorksheetCollection(this);
    for (const input of sheets) {
      this.sheets.set(input.name, new Worksheet(this, input.name, input));
    }
    this.#importedArrayFormulaSheetNames = this.worksheets.items.some((sheet) => sheet._arrayFormulas.length)
      ? this.worksheets.items.map((sheet) => sheet.name)
      : null;
    this.names = new DefinedNameCollection(this, options.definedNames ?? []);
    const sourceXlsxBytes = options.sourceXlsxBytes ? new Uint8Array(options.sourceXlsxBytes) : undefined;
    this.#importedDrawings = (options.sourceXlsxPath || sourceXlsxBytes) && options.preservableDrawingParts?.length
      ? {
        sourcePath: options.sourceXlsxPath,
        sourceBytes: sourceXlsxBytes,
        parts: new Set(options.preservableDrawingParts),
        sheets: new Map(this.worksheets.items.map((sheet) => [sheet.name, {
          objects: JSON.stringify(importedDrawingModel(sheet)),
          charts: structuredClone(sheet._chartData),
        }])),
        references: chartSourceReferences(this),
      }
      : null;
    this.#importedPivotTables = (options.sourceXlsxPath || sourceXlsxBytes) && options.preservablePivotTables
      ? {
        sourcePath: options.sourceXlsxPath,
        sourceBytes: sourceXlsxBytes,
        sheetNames: this.worksheets.items.map((sheet) => sheet.name),
        sheets: new Map(this.worksheets.items.map((sheet) => [sheet.name, sheet._pivotTableData.map((pivot) => ({
          ...structuredClone(pivot),
          _fieldNames: [...(pivot._fieldNames ?? [])],
        }))])),
      }
      : null;
    this.#importedHyperlinks = (options.sourceXlsxPath || sourceXlsxBytes) && options.preservableHyperlinks
      ? {
        sourcePath: options.sourceXlsxPath,
        sourceBytes: sourceXlsxBytes,
        sheetNames: this.worksheets.items.map((sheet) => sheet.name),
      }
      : null;
    this.#importedExternalLinks = (options.sourceXlsxPath || sourceXlsxBytes) && options.preservableExternalLinks
      ? {
        sourcePath: options.sourceXlsxPath,
        sourceBytes: sourceXlsxBytes,
        sheetNames: this.worksheets.items.map((sheet) => sheet.name),
      }
      : null;
  }

  static create() {
    return new Workbook();
  }

  static fromCSV(text, options = {}) {
    const workbook = new Workbook();
    return workbook.fromCSV(text, options);
  }

  fromCSV(text, options = {}) {
    if (this.worksheets.items.length > 0) {
      throw new ArtifactToolError("invalid_csv_target", "CSV can only be imported into a workbook with no worksheets");
    }
    const rows = parseCsv(text, options);
    const sheet = this.worksheets.add(options.sheetName ?? "Sheet1");
    if (rows.length) sheet.getRangeByIndexes(0, 0, rows.length, rows[0].length).values = rows;
    return this;
  }

  static capabilities() {
    return spreadsheetCapabilities();
  }

  help(query, options = {}) {
    try {
      if (typeof query === "string" && /^fx\./i.test(query.trim())) {
        return searchFormulaHelp(query, options);
      }
      if (typeof query === "string" && (options.search !== undefined || /^\*$/i.test(query.trim()) || /^[a-z][a-z0-9-]*\.[a-z0-9_*.-]+$/i.test(query.trim()))) {
        const apiHelp = searchApiHelp(query, options);
        if (apiHelp.ndjson || /^\*$/i.test(query.trim()) || query.trim().endsWith(".*") || /^[a-z][a-z0-9-]*\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(query.trim())) {
          return apiHelp;
        }
        return searchFormulaHelp("fx.*", options);
      }
      return searchSpreadsheetCapabilities(query, options);
    } catch (error) {
      throw new ArtifactToolError("invalid_help_query", error.message);
    }
  }

  resolve(id) {
    if (typeof id !== "string") return null;
    const separator = id.indexOf("/");
    if (separator < 0) return null;
    const kind = id.slice(0, separator);
    const value = id.slice(separator + 1);
    if (!value) return null;
    if (kind === "th") return this.comments.getThread(value);
    if (kind === "ws") {
      let name;
      try { name = decodeURIComponent(value); } catch { return null; }
      return this.worksheets.items.find((sheet) => sheet.name === name) ?? null;
    }
    return null;
  }

  get lossyFeatures() {
    const preserveDrawings = this.#getImportedDrawingEdits() !== null;
    const preservePivotTables = this.#preserveImportedPivotTables() !== null;
    const preserveHyperlinks = this.#preserveImportedHyperlinks() !== null;
    const preserveExternalLinks = this.#preserveImportedExternalLinks() !== null;
    const hasArrayFormulas = this.worksheets.items.some((sheet) => sheet._arrayFormulas.length);
    const preservedArrayFormulas = this.#preserveImportedArrayFormulas();
    const features = structuredClone(this.#lossyFeatures.filter((feature) => {
      if (["charts", "drawings", "images"].includes(feature.id)) {
        return !(preserveDrawings && feature.parts?.length && feature.parts.every((part) => this.#importedDrawings.parts.has(part)));
      }
      if (feature.id === "pivot-tables") return !preservePivotTables;
      if (feature.id === "hyperlinks") return !preserveHyperlinks;
      if (feature.id === "external-links") return !preserveExternalLinks;
      if (feature.id === "array-formulas") return !(hasArrayFormulas && preservedArrayFormulas !== null);
      return true;
    }));
    if (hasArrayFormulas && preservedArrayFormulas === null) {
      features.push({
        id: "array-formulas",
        parts: this.worksheets.items.flatMap((sheet, index) =>
          sheet._arrayFormulas.length ? [`xl/worksheets/sheet${index + 1}.xml`] : []),
        message: "Imported array formula ranges were edited or structurally changed and cannot be safely preserved.",
      });
    }
    return features;
  }

  #preserveImportedArrayFormulas() {
    const originalNames = this.#importedArrayFormulaSheetNames;
    if (!originalNames) return [];
    const sheets = this.worksheets.items;
    if (sheets.length !== originalNames.length
      || sheets.some((sheet, index) => sheet.name !== originalNames[index] || sheet._addressMetadataUnstable)) return null;
    const formulas = [];
    for (const [sheetIndex, sheet] of sheets.entries()) {
      for (const formula of sheet._arrayFormulas) {
        const currentSnapshot = JSON.stringify({
          values: sheet.getRange(formula.range).values,
          formulas: sheet.getRange(formula.range).formulas,
        });
        if (currentSnapshot !== formula.snapshot) return null;
        formulas.push({ sheetIndex, cell: formula.cell, range: formula.range, attributes: formula.attributes });
      }
    }
    return formulas;
  }

  #preserveImportedHyperlinks() {
    const imported = this.#importedHyperlinks;
    if (!imported || this.worksheets.items.length !== imported.sheetNames.length) return null;
    for (const [index, sheet] of this.worksheets.items.entries()) {
      if (sheet.name !== imported.sheetNames[index] || sheet._addressMetadataUnstable) return null;
    }
    return imported;
  }

  _preserveImportedHyperlinksForExport() {
    return this.#preserveImportedHyperlinks();
  }

  #preserveImportedExternalLinks() {
    const imported = this.#importedExternalLinks;
    if (!imported || this.worksheets.items.length !== imported.sheetNames.length) return null;
    for (const [index, sheet] of this.worksheets.items.entries()) {
      if (sheet.name !== imported.sheetNames[index] || sheet._addressMetadataUnstable) return null;
    }
    return imported;
  }

  _preserveImportedExternalLinksForExport() {
    return this.#preserveImportedExternalLinks();
  }

  #getImportedDrawingEdits() {
    const imported = this.#importedDrawings;
    if (!imported || this.worksheets.items.length !== imported.sheets.size) return null;
    const refreshCaches = !chartReferencesEqual(imported.references, chartSourceReferences(this));
    const edits = [];
    for (const [sheetIndex, sheet] of this.worksheets.items.entries()) {
      const original = imported.sheets.get(sheet.name);
      if (!original || original.objects !== JSON.stringify(importedDrawingModel(sheet))) return null;
      const chartEdits = importedChartEdits(this, sheet, original.charts, sheet._chartData, sheetIndex, refreshCaches);
      if (!chartEdits) return null;
      edits.push(...chartEdits);
    }
    return edits;
  }

  _preserveImportedDrawingsForExport() {
    const edits = this.#getImportedDrawingEdits();
    return edits ? { ...this.#importedDrawings, edits } : null;
  }

  _preserveImportedPivotTablesForExport() {
    return this.#preserveImportedPivotTables();
  }

  #preserveImportedPivotTables() {
    const imported = this.#importedPivotTables;
    if (!imported || this.worksheets.items.length !== imported.sheetNames.length) return null;
    const edits = [];
    for (const [sheetIndex, sheet] of this.worksheets.items.entries()) {
      if (sheet.name !== imported.sheetNames[sheetIndex]) return null;
      const originalPivots = imported.sheets.get(sheet.name);
      if (!originalPivots || sheet._pivotTableData.length !== originalPivots.length) return null;
      for (const [pivotIndex, current] of sheet._pivotTableData.entries()) {
        const original = originalPivots[pivotIndex];
        const originalMetadata = { ...original };
        const currentMetadata = { ...current };
        delete originalMetadata.fields;
        delete currentMetadata.fields;
        delete originalMetadata._fieldNames;
        delete currentMetadata._fieldNames;
        if (JSON.stringify(currentMetadata) !== JSON.stringify(originalMetadata)) return null;
        if (JSON.stringify(current.fields) === JSON.stringify(original.fields)) continue;
        if (!current.fields || !Array.isArray(current.fields.rows) || !Array.isArray(current.fields.columns)
          || !Array.isArray(current.fields.filters) || !Array.isArray(current.fields.values)) return null;
        edits.push({
          sheetIndex,
          name: current.name,
          fields: {
            rows: current.fields.rows,
            columns: current.fields.columns,
            filters: current.fields.filters,
            values: current.fields.values,
          },
        });
      }
    }
    return { ...imported, edits };
  }

  assertExportSafe() {
    const lossyFeatures = this.lossyFeatures;
    if (lossyFeatures.length) {
      const features = structuredClone(lossyFeatures);
      throw new ArtifactToolError(
        "lossy_export_refused",
        `cannot export this workbook without losing unsupported Excel features: ${features.map((feature) => feature.id).join(", ")}`,
        { features },
      );
    }
  }

  get notes() {
    if (!this.notesCollection) this.notesCollection = new WorkbookNoteCollection(this);
    return this.notesCollection;
  }

  recalculate(options = {}) {
    return recalculateWorkbook(this, options);
  }

  async inspect(options = {}) {
    const result = await inspectWorkbook(this, options);
    return boundInspectionOutput(projectInspectionFields(result, options.include), options.maxChars);
  }

  trace(reference, options = {}) {
    return traceWorkbook(this, reference, options);
  }

  async render(options = {}) {
    const { renderWorkbook } = await import("./workbook-render.mjs");
    return renderWorkbook(this, options);
  }
}

export async function loadWorkbook(inputPath, options = {}) {
  const response = await runEngine({ version: 1, operation: "read", input_path: inputPath });
  return new Workbook(response.sheets, {
    lossyFeatures: response.lossyFeatures ?? [],
    uses1904DateSystem: response.dateSystem1904 === true,
    definedNames: response.definedNames ?? [],
    calculation: response.calculation,
    commentPeople: response.commentPeople ?? [],
    sourceXlsxPath: options.sourceXlsxBytes ? undefined : inputPath,
    sourceXlsxBytes: options.sourceXlsxBytes,
    preservableDrawingParts: response.preservableDrawingParts ?? [],
    preservablePivotTables: response.preservablePivotTables ?? false,
    preservableHyperlinks: response.preservableHyperlinks ?? false,
    preservableExternalLinks: response.preservableExternalLinks ?? false,
  });
}

export async function exportWorkbookXlsx(workbook, outputPath, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "ruxex-artifact-input-"));
  const inputPath = join(directory, "workbook.json");
  try {
    const importedDrawings = workbook._preserveImportedDrawingsForExport();
    const importedPivotTables = workbook._preserveImportedPivotTablesForExport();
    const importedHyperlinks = workbook._preserveImportedHyperlinksForExport();
    const importedExternalLinks = workbook._preserveImportedExternalLinksForExport();
    let sourceXlsxPath = importedDrawings?.sourcePath ?? importedPivotTables?.sourcePath ?? importedHyperlinks?.sourcePath ?? importedExternalLinks?.sourcePath;
    const sourceXlsxBytes = importedDrawings?.sourceBytes ?? importedPivotTables?.sourceBytes ?? importedHyperlinks?.sourceBytes ?? importedExternalLinks?.sourceBytes;
    if (!sourceXlsxPath && sourceXlsxBytes) {
      sourceXlsxPath = join(directory, "source.xlsx");
      await writeFile(sourceXlsxPath, sourceXlsxBytes);
    } else if (sourceXlsxPath && resolve(sourceXlsxPath) === resolve(outputPath)) {
      const preservedSourcePath = join(directory, "source.xlsx");
      await copyFile(sourceXlsxPath, preservedSourcePath);
      sourceXlsxPath = preservedSourcePath;
    }
    await writeFile(inputPath, JSON.stringify({
      dateSystem1904: workbook._uses1904DateSystem,
      definedNames: workbook.names.items,
      calculation: workbook.calculation.toJSON(),
      sourceXlsxPath,
      importedDrawingEdits: importedDrawings?.edits ?? [],
      preserveImportedPivotTables: Boolean(importedPivotTables),
      importedPivotEdits: importedPivotTables?.edits ?? [],
      preserveImportedHyperlinks: Boolean(importedHyperlinks),
      preserveImportedExternalLinks: Boolean(importedExternalLinks),
      renderPrintArea: options.printAreaRange,
      sheets: workbook.worksheets.items.map((sheet) => {
        const serialized = sheetForEngine(sheet);
        if (importedDrawings) {
          serialized.charts = [];
          serialized.images = [];
          serialized.shapes = [];
          serialized.sparklines = [];
        }
        if (importedPivotTables) serialized.pivot_tables = [];
        return serialized;
      }),
    }));
    return await runEngine({ version: 1, operation: "create", input_path: inputPath, output_path: outputPath });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
