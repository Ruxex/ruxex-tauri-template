import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { formulaAt } from "./workbook-cell-data.mjs";
import { validateColor } from "./workbook-validation.mjs";
import { Range } from "./workbook-range.mjs";

export class DataTableCollection {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  add(fullRange, options = {}) {
    const bounds = parseRange(fullRange);
    const rows = bounds.end.row - bounds.start.row + 1;
    const columns = bounds.end.column - bounds.start.column + 1;
    const twoVariable = options?.rowInput !== undefined && options?.columnInput !== undefined;
    if (rows < (twoVariable ? 3 : 2) || columns < (twoVariable ? 3 : 2) || (rows - 1) * (columns - 1) > 10_000) {
      throw new ArtifactToolError("invalid_data_table", "a data table needs at least one result cell and may contain at most 10000 results");
    }
    if (!options || typeof options !== "object" || Array.isArray(options)
      || Object.keys(options).some((key) => !["rowInput", "columnInput"].includes(key))) {
      throw new ArtifactToolError("invalid_data_table", "data-table options support only rowInput and columnInput");
    }
    const hasRowInput = options.rowInput !== undefined;
    const hasColumnInput = options.columnInput !== undefined;
    if (!hasRowInput && !hasColumnInput) {
      throw new ArtifactToolError("invalid_data_table", "provide a rowInput, a columnInput, or both for a two-variable table");
    }
    const rowInput = hasRowInput ? parseRange(options.rowInput) : null;
    const columnInput = hasColumnInput ? parseRange(options.columnInput) : null;
    if ([rowInput, columnInput].some((input) => input && (input.start.row !== input.end.row || input.start.column !== input.end.column))) {
      throw new ArtifactToolError("invalid_data_table", "each data-table input must be one cell address on this worksheet");
    }
    if (rowInput && columnInput && rowInput.reference === columnInput.reference) {
      throw new ArtifactToolError("invalid_data_table", "rowInput and columnInput must be different cells");
    }
    const overlaps = (left, right) => left.start.row <= right.end.row && left.end.row >= right.start.row
      && left.start.column <= right.end.column && left.end.column >= right.start.column;
    if ((rowInput && overlaps(bounds, rowInput)) || (columnInput && overlaps(bounds, columnInput))) {
      throw new ArtifactToolError("invalid_data_table", "data-table inputs must be outside its sensitivity range");
    }
    for (const existing of this.worksheet._dataTableData) {
      if (overlaps(bounds, parseRange(existing.range))) {
        throw new ArtifactToolError("overlapping_data_table", "data-table ranges must not overlap");
      }
    }
    const outputFormulas = [];
    if (hasRowInput && hasColumnInput) {
      outputFormulas.push(formulaAt(this.worksheet, bounds.start.row, bounds.start.column));
    } else if (hasRowInput) {
      for (let row = bounds.start.row + 1; row <= bounds.end.row; row += 1) {
        outputFormulas.push(formulaAt(this.worksheet, row, bounds.start.column));
      }
    } else {
      for (let column = bounds.start.column + 1; column <= bounds.end.column; column += 1) {
        outputFormulas.push(formulaAt(this.worksheet, bounds.start.row, column));
      }
    }
    if (outputFormulas.some((formula) => formula === null) || !outputFormulas.length) {
      throw new ArtifactToolError("invalid_data_table", "the formula edge of the data-table range must contain output formulas");
    }
    const outputBody = {
      start: { row: bounds.start.row + 1, column: bounds.start.column + 1 },
      end: bounds.end,
    };
    for (let row = outputBody.start.row; row <= outputBody.end.row; row += 1) {
      for (let column = outputBody.start.column; column <= outputBody.end.column; column += 1) {
        if (formulaAt(this.worksheet, row, column)) {
          throw new ArtifactToolError("invalid_data_table", "data-table result cells must not contain formulas");
        }
      }
    }
    const table = {
      range: bounds.reference,
      ...(rowInput ? { rowInput: rowInput.reference } : {}),
      ...(columnInput ? { columnInput: columnInput.reference } : {}),
    };
    this.worksheet._dataTableData.push(table);
    return structuredClone(table);
  }

  get items() { return this.worksheet._dataTableData.map((item) => structuredClone(item)); }
  get length() { return this.worksheet._dataTableData.length; }
}

export class DefinedNameCollection {
  constructor(workbook, items = []) {
    this.workbook = workbook;
    this._items = items.map(({ scope, ...item }) => scope === null || scope === undefined ? item : { ...item, scope });
  }

  add(name, refersTo, options = {}) {
    if (name && typeof name === "object" && !Array.isArray(name)) {
      const definition = name;
      name = definition.name;
      refersTo = definition.refersTo ?? definition.formula;
      options = definition.scope === undefined ? {} : { scope: definition.scope };
    }
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)
      || /^(?:[A-Za-z]{1,3}[1-9][0-9]*|R[1-9][0-9]*C[1-9][0-9]*)$/i.test(name)
      || ["TRUE", "FALSE"].includes(name.toUpperCase())) {
      throw new ArtifactToolError("invalid_defined_name", "defined name must be a valid Excel name and cannot look like a cell reference");
    }
    if (typeof refersTo !== "string" || !refersTo.trim().startsWith("=") || refersTo.length > 8192) {
      throw new ArtifactToolError("invalid_defined_name", "refersTo must be an Excel formula beginning with = and at most 8192 characters");
    }
    const allowedOptions = new Set(["scope"]);
    if (!options || typeof options !== "object" || Array.isArray(options) || Object.keys(options).some((key) => !allowedOptions.has(key))) {
      throw new ArtifactToolError("invalid_defined_name", "defined-name options only support scope");
    }
    const scope = options.scope;
    if (scope !== undefined && (typeof scope !== "string" || !this.workbook.worksheets.items.some((sheet) => sheet.name === scope))) {
      throw new ArtifactToolError("invalid_defined_name", "defined-name scope must identify an existing worksheet");
    }
    if (this._items.some((item) => item.name.toLocaleLowerCase("en-US") === name.toLocaleLowerCase("en-US") && item.scope === scope)) {
      throw new ArtifactToolError("duplicate_defined_name", `defined name already exists in this scope: ${name}`);
    }
    const item = { name, refersTo: refersTo.trim(), ...(scope === undefined ? {} : { scope }) };
    this._items.push(item);
    this.workbook.recalculate({ dataTables: false });
    return structuredClone(item);
  }

  getItem(name, scope = undefined) {
    const item = this._items.find((candidate) => candidate.name.toLocaleLowerCase("en-US") === String(name).toLocaleLowerCase("en-US")
      && (scope === undefined || candidate.scope === scope));
    if (!item) throw new ArtifactToolError("defined_name_not_found", `defined name not found: ${name}`);
    return structuredClone(item);
  }

  delete(name, options = {}) {
    const scope = options.scope;
    const index = this._items.findIndex((candidate) => candidate.name.toLocaleLowerCase("en-US") === String(name).toLocaleLowerCase("en-US")
      && candidate.scope === scope);
    if (index < 0) throw new ArtifactToolError("defined_name_not_found", `defined name not found in this scope: ${name}`);
    this._items.splice(index, 1);
    this.workbook.recalculate({ dataTables: false });
  }

  _resolve(name, scope) {
    const key = String(name).toLocaleLowerCase("en-US");
    return this._items.find((item) => item.scope === scope && item.name.toLocaleLowerCase("en-US") === key)
      ?? this._items.find((item) => item.scope === undefined && item.name.toLocaleLowerCase("en-US") === key)
      ?? null;
  }

  get items() { return this._items.map((item) => structuredClone(item)); }
  get length() { return this._items.length; }
}

export class ImageCollection {
  constructor(worksheet) { this.worksheet = worksheet; }

  add(options) {
    if (typeof options?.dataUrl !== "string" || !/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(options.dataUrl)) {
      throw new ArtifactToolError("invalid_image", "image data must be a base64 PNG or JPEG data URL");
    }
    const { row, col, rowOffsetPx = 0, colOffsetPx = 0 } = options.anchor?.from ?? {};
    const { widthPx, heightPx } = options.anchor?.extent ?? {};
    if (![row, col].every((value) => Number.isInteger(value) && value >= 0)
      || ![rowOffsetPx, colOffsetPx].every((value) => Number.isInteger(value) && value >= 0)
      || ![widthPx, heightPx].every((value) => Number.isFinite(value) && value > 0)) {
      throw new ArtifactToolError("invalid_image", "image anchor requires non-negative row/column and pixel offsets, and positive pixel dimensions");
    }
    if (Buffer.byteLength(options.dataUrl, "utf8") > 12 * 1024 * 1024) throw new ArtifactToolError("image_size_limit", "base64 image data exceeds 12 MiB");
    const image = structuredClone(options);
    this.worksheet._imageData.push(image);
    return image;
  }

  get items() { return this.worksheet._imageData.map((image) => structuredClone(image)); }
  get length() { return this.worksheet._imageData.length; }
}

export class SparklineGroupCollection {
  constructor(worksheet) { this.worksheet = worksheet; }

  add(options) {
    const type = options?.type ?? "line";
    if (!['line', 'column', 'stacked'].includes(type)) throw new ArtifactToolError("invalid_sparkline", `unsupported sparkline type: ${type}`);
    const target = parseRange(options?.targetRange);
    const source = parseRange(options?.sourceData);
    const validTarget = (target.columns === 1 && (target.rows === 1 || source.rows === target.rows && source.columns > 0))
      || (target.rows === 1 && target.columns > 1 && source.columns === target.columns && source.rows > 0);
    const validSource = target.rows === 1 && target.columns === 1
      ? source.rows === 1 || source.columns === 1
      : true;
    if (!validTarget || !validSource) {
      throw new ArtifactToolError("invalid_sparkline", "sparkline target and source ranges must be single cells or matching one-dimensional groups");
    }
    for (const name of ["seriesColor", "negativeColor", "axisColor", "markersColor", "firstMarkerColor", "lastMarkerColor", "highMarkerColor", "lowMarkerColor"]) {
      if (options[name] !== undefined) validateColor(options[name]);
    }
    if (options.displayHidden !== undefined && typeof options.displayHidden !== "boolean") {
      throw new ArtifactToolError("invalid_sparkline", "displayHidden must be a boolean");
    }
    const markers = options.markers ?? {};
    for (const [name, enabled] of Object.entries(markers)) {
      if (!['show', 'high', 'low', 'first', 'last', 'negative'].includes(name) || typeof enabled !== "boolean") {
        throw new ArtifactToolError("invalid_sparkline", `invalid sparkline marker option: ${name}`);
      }
    }
    const axis = options.axis ?? {};
    for (const [name, enabled] of Object.entries(axis)) {
      if (!['showAxis', 'rightToLeft'].includes(name) || typeof enabled !== "boolean") {
        throw new ArtifactToolError("invalid_sparkline", `invalid sparkline axis option: ${name}`);
      }
    }
    if (options.lineWeight !== undefined && (!Number.isFinite(options.lineWeight) || options.lineWeight < 0.25 || options.lineWeight > 6)) {
      throw new ArtifactToolError("invalid_sparkline", "lineWeight must be from 0.25 through 6 points");
    }
    const group = {
      type,
      targetRange: target.reference,
      sourceData: source.reference,
      ...(options.seriesColor ? { seriesColor: options.seriesColor } : {}),
      ...(options.negativeColor ? { negativeColor: options.negativeColor } : {}),
      ...(options.axisColor ? { axisColor: options.axisColor } : {}),
      ...(options.markersColor ? { markersColor: options.markersColor } : {}),
      ...(options.firstMarkerColor ? { firstMarkerColor: options.firstMarkerColor } : {}),
      ...(options.lastMarkerColor ? { lastMarkerColor: options.lastMarkerColor } : {}),
      ...(options.highMarkerColor ? { highMarkerColor: options.highMarkerColor } : {}),
      ...(options.lowMarkerColor ? { lowMarkerColor: options.lowMarkerColor } : {}),
      ...(options.displayHidden !== undefined ? { displayHidden: options.displayHidden } : {}),
      ...(options.lineWeight !== undefined ? { lineWeight: options.lineWeight } : {}),
      ...(Object.keys(markers).length ? { markers: structuredClone(markers) } : {}),
      ...(Object.keys(axis).length ? { axis: structuredClone(axis) } : {}),
    };
    this.worksheet._sparklineData.push(group);
    return group;
  }

  delete(group) {
    const index = this.worksheet._sparklineData.findIndex((item) => item.targetRange === group?.targetRange);
    if (index >= 0) this.worksheet._sparklineData.splice(index, 1);
  }

  deleteAll() { this.worksheet._sparklineData = []; }
  get items() { return this.worksheet._sparklineData.map((group) => structuredClone(group)); }
  get length() { return this.worksheet._sparklineData.length; }
}

export class WorkbookNoteCollection {
  constructor(workbook) { this.workbook = workbook; }

  add(options) {
    const cell = options?.target?.cell;
    if (typeof cell?.sheetName !== "string" || typeof cell?.address !== "string" || typeof options?.body?.plainText !== "string") {
      throw new ArtifactToolError("invalid_note", "note requires a sheet, cell address, and plain text body");
    }
    parseRange(cell.address);
    if (cell.address.includes(":")) throw new ArtifactToolError("invalid_note", "a note target must be a single cell");
    const note = { cell: parseRange(cell.address).reference, text: options.body.plainText, author: options.authorId || "" };
    this.workbook.worksheets.getItem(cell.sheetName)._noteData.push(note);
    return structuredClone(note);
  }

  get items() {
    return this.workbook.worksheets.items.flatMap((sheet) => sheet._noteData.map((note) => ({ ...structuredClone(note), sheetName: sheet.name })));
  }
}

export class FreezePaneControl {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  get position() {
    return { ...this.worksheet._freezePanes };
  }

  freezeRows(rows) {
    this.setPosition(rows, this.worksheet._freezePanes.columns);
    return this;
  }

  freezeColumns(columns) {
    this.setPosition(this.worksheet._freezePanes.rows, columns);
    return this;
  }

  freezeAt(rows, columns) {
    this.setPosition(rows, columns);
    return this;
  }

  unfreeze() {
    this.worksheet._freezePanes = { rows: 0, columns: 0 };
    return this;
  }

  setPosition(rows, columns) {
    if (!Number.isInteger(rows) || rows < 0 || rows >= 1_048_576
      || !Number.isInteger(columns) || columns < 0 || columns >= 16_384) {
      throw new ArtifactToolError("invalid_freeze_panes", "freeze pane rows and columns must be within Excel worksheet limits");
    }
    this.worksheet._freezePanes = { rows, columns };
  }
}

const AUTO_FILTER_OPERATORS = new Set([
  "equalTo", "notEqualTo", "greaterThan", "greaterThanOrEqualTo", "lessThan", "lessThanOrEqualTo",
  "beginsWith", "doesNotBeginWith", "endsWith", "doesNotEndWith", "contains", "doesNotContain",
]);

export class WorksheetAutoFilter {
  constructor(worksheet) { this.worksheet = worksheet; }

  get range() { return this.worksheet._autoFilterData?.range ?? null; }
  get filters() { return structuredClone(this.worksheet._autoFilterData?.columns ?? []); }

  apply(target, filters) {
    const range = target instanceof Range
      ? (target.worksheet === this.worksheet ? target : null)
      : typeof target === "string" ? this.worksheet.getRange(target) : null;
    if (!range || range.bounds.rows < 2 || !Array.isArray(filters) || !filters.length) {
      throw new ArtifactToolError("invalid_auto_filter", "AutoFilter requires a range with a header and at least one filter column");
    }
    const bounds = range.bounds;
    const overlap = (other) => {
      const otherBounds = parseRange(other);
      return otherBounds.start.row <= bounds.end.row && otherBounds.end.row >= bounds.start.row
        && otherBounds.start.column <= bounds.end.column && otherBounds.end.column >= bounds.start.column;
    };
    if (this.worksheet._tableData.some((table) => overlap(table.range))) {
      throw new ArtifactToolError("invalid_auto_filter", "worksheet AutoFilters cannot overlap Excel tables");
    }
    const usedColumns = new Set();
    const columns = filters.map((filter) => {
      if (!filter || typeof filter !== "object" || Array.isArray(filter)) {
        throw new ArtifactToolError("invalid_auto_filter", "each AutoFilter column must be an object");
      }
      const column = filter.column;
      if (!Number.isInteger(column) || column < 0 || column >= bounds.columns || usedColumns.has(column)) {
        throw new ArtifactToolError("invalid_auto_filter", "filter column indexes must be unique and within the range");
      }
      usedColumns.add(column);
      if (Object.hasOwn(filter, "values")) {
        const allowed = ["column", "values", "includeBlanks"];
        if (Object.keys(filter).some((key) => !allowed.includes(key)) || !Array.isArray(filter.values)
          || (!filter.values.length && filter.includeBlanks !== true)
          || filter.values.some((value) => !(typeof value === "string" || (typeof value === "number" && Number.isFinite(value))))) {
          throw new ArtifactToolError("invalid_auto_filter", "list filters require string or numeric values and may include blanks");
        }
        if (filter.includeBlanks !== undefined && typeof filter.includeBlanks !== "boolean") {
          throw new ArtifactToolError("invalid_auto_filter", "includeBlanks must be a boolean");
        }
        return { column, values: [...filter.values], includeBlanks: filter.includeBlanks ?? false };
      }
      const allowed = ["column", "operator", "value", "operator2", "value2", "logic"];
      if (Object.keys(filter).some((key) => !allowed.includes(key))
        || !AUTO_FILTER_OPERATORS.has(filter.operator)
        || !(typeof filter.value === "string" || (typeof filter.value === "number" && Number.isFinite(filter.value)))) {
        throw new ArtifactToolError("invalid_auto_filter", "custom filters require a supported operator and string or numeric value");
      }
      const secondDefined = filter.operator2 !== undefined || filter.value2 !== undefined;
      if (secondDefined && (!AUTO_FILTER_OPERATORS.has(filter.operator2)
        || !(typeof filter.value2 === "string" || (typeof filter.value2 === "number" && Number.isFinite(filter.value2))))) {
        throw new ArtifactToolError("invalid_auto_filter", "a second custom filter requires a supported operator and value");
      }
      const logic = filter.logic ?? "and";
      if (!['and', 'or'].includes(logic) || (!secondDefined && filter.logic !== undefined)) {
        throw new ArtifactToolError("invalid_auto_filter", "custom filter logic must be and/or and requires two conditions");
      }
      return {
        column,
        operator: filter.operator,
        value: filter.value,
        ...(secondDefined ? { operator2: filter.operator2, value2: filter.value2, logic } : {}),
      };
    });
    this.worksheet._autoFilterData = { range: bounds.reference, columns };
    this.worksheet.workbook.recalculate({ dataTables: false });
    return this;
  }

  clear() {
    this.worksheet._autoFilterData = null;
    this.worksheet.workbook.recalculate({ dataTables: false });
    return this;
  }
}
