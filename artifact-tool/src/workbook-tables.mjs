import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { validateMatrix } from "./workbook-validation.mjs";
import { rangeAddress } from "./workbook-address.mjs";

export class TableCollection {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  add(options, hasHeaders = true, name = undefined) {
    const input = typeof options === "string" ? { range: options, hasHeaders, name } : options;
    if (!input || typeof input !== "object") {
      throw new ArtifactToolError("invalid_table", "table options must be a range string or object");
    }
    if (typeof input.name !== "string" || !input.name.trim()) {
      throw new ArtifactToolError("invalid_table", "table name must be a non-empty string");
    }
    const bounds = parseRange(input.range);
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(input.name) || /^[A-Za-z]{1,3}[1-9][0-9]*$/.test(input.name)) {
      throw new ArtifactToolError("invalid_table", `invalid Excel table name: ${input.name}`);
    }
    if (this.worksheet._tableData.some((table) => table.name === input.name)) throw new ArtifactToolError("duplicate_table_name", `duplicate table name: ${input.name}`);
    for (const table of this.worksheet._tableData) {
      const other = parseRange(table.range);
      const overlaps = bounds.start.row <= other.end.row && bounds.end.row >= other.start.row && bounds.start.column <= other.end.column && bounds.end.column >= other.start.column;
      if (overlaps) throw new ArtifactToolError("overlapping_table", `table range overlaps ${table.name}`);
    }
    const table = {
      name: input.name,
      range: bounds.reference,
      hasHeaders: input.hasHeaders ?? true,
      style: input.style ?? "TableStyleMedium2",
      showTotals: input.showTotals ?? false,
      showBandedColumns: input.showBandedColumns ?? false,
      showBandedRows: input.showBandedRows ?? true,
      showFilterButton: input.showFilterButton ?? true,
    };
    this.worksheet._tableData.push(table);
    return new WorksheetTable(this.worksheet, table);
  }

  getItem(name) {
    const table = this.worksheet._tableData.find((item) => item.name === name);
    if (!table) throw new ArtifactToolError("table_not_found", `table not found: ${name}`);
    return new WorksheetTable(this.worksheet, table);
  }

  get items() {
    return this.worksheet._tableData.map((table) => new WorksheetTable(this.worksheet, table));
  }
}

export class PivotTableCollection {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  add(options) {
    const allowed = ["sourceRange", "destination", "rowFields", "columnFields", "filterFields", "valueFields", "layout"];
    if (!options || typeof options !== "object" || Array.isArray(options) || Object.keys(options).some((key) => !allowed.includes(key))) {
      throw new ArtifactToolError("invalid_pivot_table", "PivotTable options must specify a sourceRange and destination with supported field options");
    }
    if (typeof options.sourceRange !== "string" || !options.sourceRange.trim()) {
      throw new ArtifactToolError("invalid_pivot_table", "sourceRange must be a non-empty worksheet range");
    }
    if (typeof options.destination !== "string") {
      throw new ArtifactToolError("invalid_pivot_table", "destination must be a single-cell address");
    }
    const destination = parseRange(options.destination);
    if (destination.rows !== 1 || destination.columns !== 1) {
      throw new ArtifactToolError("invalid_pivot_table", "destination must be a single cell");
    }
    const fields = {};
    for (const [key, label] of [["rowFields", "row"], ["columnFields", "column"], ["filterFields", "filter"]]) {
      const values = options[key] ?? [];
      if (!Array.isArray(values) || values.some((field) => typeof field !== "string" || !field.trim())) {
        throw new ArtifactToolError("invalid_pivot_table", `${key} must be an array of non-empty field names`);
      }
      fields[key] = values.map((field) => field.trim());
      if (new Set(fields[key]).size !== fields[key].length) {
        throw new ArtifactToolError("invalid_pivot_table", `${label} fields cannot contain duplicates`);
      }
    }
    const allAxisFields = [...fields.rowFields, ...fields.columnFields, ...fields.filterFields];
    if (new Set(allAxisFields).size !== allAxisFields.length) {
      throw new ArtifactToolError("invalid_pivot_table", "a field can only be assigned to one row, column, or filter area");
    }
    const allowedFunctions = new Set(["sum", "count", "average", "max", "min", "product", "countNumbers", "stdDev", "stdDevP", "var", "varP"]);
    if (!Array.isArray(options.valueFields) || options.valueFields.length === 0) {
      throw new ArtifactToolError("invalid_pivot_table", "valueFields must contain at least one value field");
    }
    fields.valueFields = options.valueFields.map((value) => {
      if (!value || typeof value !== "object" || typeof value.field !== "string" || !value.field.trim() || Object.keys(value).some((key) => !["field", "function", "name", "numberFormat"].includes(key))) {
        throw new ArtifactToolError("invalid_pivot_table", "each value field requires a field name and supported aggregation options");
      }
      const aggregation = value.function ?? "sum";
      if (!allowedFunctions.has(aggregation)) throw new ArtifactToolError("invalid_pivot_table", `unsupported PivotTable aggregation: ${aggregation}`);
      if (value.name !== undefined && (typeof value.name !== "string" || !value.name.trim())) throw new ArtifactToolError("invalid_pivot_table", "value field name must be a non-empty string");
      if (value.numberFormat !== undefined && (typeof value.numberFormat !== "string" || !value.numberFormat)) throw new ArtifactToolError("invalid_pivot_table", "value field numberFormat must be a non-empty string");
      return {
        field: value.field.trim(),
        function: aggregation,
        ...(value.name !== undefined ? { name: value.name.trim() } : {}),
        ...(value.numberFormat !== undefined ? { numberFormat: value.numberFormat } : {}),
      };
    });
    const layout = options.layout ?? "compact";
    if (!new Set(["compact", "outline", "tabular"]).has(layout)) {
      throw new ArtifactToolError("invalid_pivot_table", "layout must be compact, outline, or tabular");
    }
    const pivotTable = {
      sourceRange: options.sourceRange.trim(),
      destination: destination.reference,
      ...fields,
      layout,
    };
    this.worksheet._pivotTableData.push(pivotTable);
    return structuredClone(pivotTable);
  }

  getItem(name) {
    const pivotTable = this.worksheet._pivotTableData.find((item) => item.name === name);
    if (!pivotTable) throw new ArtifactToolError("pivot_table_not_found", `PivotTable not found: ${name}`);
    if (!Array.isArray(pivotTable._fieldNames) || pivotTable._fieldNames.length === 0) {
      throw new ArtifactToolError("pivot_table_not_editable", `PivotTable fields are unavailable for editing: ${name}`);
    }
    return new WorksheetPivotTable(pivotTable);
  }

  get items() {
    return structuredClone(this.worksheet._pivotTableData);
  }
}

class WorksheetPivotTable {
  constructor(data) {
    this.data = data;
  }

  get name() { return this.data.name; }
  get range() { return this.data.range; }
  get source() { return structuredClone(this.data.source); }
  get fields() { return structuredClone(this.data.fields); }

  setFields(options) {
    const keys = ["rowFields", "columnFields", "filterFields", "valueFields"];
    if (!options || typeof options !== "object" || Array.isArray(options)
      || Object.keys(options).some((key) => !keys.includes(key))) {
      throw new ArtifactToolError("invalid_pivot_table", "setFields accepts rowFields, columnFields, filterFields, and valueFields");
    }
    const fieldNames = this.data._fieldNames;
    const current = this.data.fields;
    const configured = {
      rowFields: options.rowFields ?? current.rows.map((field) => field.name),
      columnFields: options.columnFields ?? current.columns.map((field) => field.name),
      filterFields: options.filterFields ?? current.filters.map((field) => field.name),
      valueFields: options.valueFields ?? current.values.map((value) => ({
        field: fieldNames[value.index],
        function: value.aggregation,
        ...(value.name !== fieldNames[value.index] ? { name: value.name } : {}),
      })),
    };
    const axisFields = {};
    for (const key of ["rowFields", "columnFields", "filterFields"]) {
      const values = configured[key];
      if (!Array.isArray(values) || values.some((field) => typeof field !== "string" || !field.trim())) {
        throw new ArtifactToolError("invalid_pivot_table", `${key} must be an array of non-empty field names`);
      }
      axisFields[key] = values.map((field) => field.trim());
      if (new Set(axisFields[key]).size !== axisFields[key].length) {
        throw new ArtifactToolError("invalid_pivot_table", `${key} cannot contain duplicate fields`);
      }
      if (axisFields[key].some((field) => !fieldNames.includes(field))) {
        throw new ArtifactToolError("invalid_pivot_table", `${key} contains a field that is not in the PivotTable source`);
      }
    }
    const assignedFields = [...axisFields.rowFields, ...axisFields.columnFields, ...axisFields.filterFields];
    if (new Set(assignedFields).size !== assignedFields.length) {
      throw new ArtifactToolError("invalid_pivot_table", "a field can only be assigned to one row, column, or filter area");
    }
    const allowedFunctions = new Set(["sum", "count", "average", "max", "min", "product", "countNumbers", "stdDev", "stdDevP", "var", "varP"]);
    if (!Array.isArray(configured.valueFields)) {
      throw new ArtifactToolError("invalid_pivot_table", "valueFields must be an array");
    }
    const valueFields = configured.valueFields.map((value) => {
      if (!value || typeof value !== "object" || typeof value.field !== "string" || !value.field.trim()
        || Object.keys(value).some((key) => !["field", "function", "name"].includes(key))) {
        throw new ArtifactToolError("invalid_pivot_table", "each value field requires a field name and supported aggregation options");
      }
      const field = value.field.trim();
      const aggregation = value.function ?? "sum";
      if (!fieldNames.includes(field)) throw new ArtifactToolError("invalid_pivot_table", `value field is not in the PivotTable source: ${field}`);
      if (!allowedFunctions.has(aggregation)) throw new ArtifactToolError("invalid_pivot_table", `unsupported PivotTable aggregation: ${aggregation}`);
      if (value.name !== undefined && (typeof value.name !== "string" || !value.name.trim())) {
        throw new ArtifactToolError("invalid_pivot_table", "value field name must be a non-empty string");
      }
      const index = fieldNames.indexOf(field);
      return {
        index,
        name: value.name?.trim() ?? field,
        aggregation,
      };
    });
    if (assignedFields.length === 0 && valueFields.length === 0) {
      throw new ArtifactToolError("invalid_pivot_table", "a PivotTable needs at least one assigned field");
    }
    this.data.fields = {
      rows: axisFields.rowFields.map((name) => ({ index: fieldNames.indexOf(name), name })),
      columns: axisFields.columnFields.map((name) => ({ index: fieldNames.indexOf(name), name })),
      filters: axisFields.filterFields.map((name) => ({ index: fieldNames.indexOf(name), name })),
      values: valueFields,
    };
    return this;
  }
}

export class WorksheetTable {
  constructor(worksheet, data) {
    this.worksheet = worksheet;
    this.data = data;
    this.rows = { add: (index, values) => this.addRows(index, values) };
  }

  get name() { return this.data.name; }
  set name(value) { this.data.name = value; }
  get range() { return this.data.range; }
  get style() { return this.data.style; }
  set style(value) { this.data.style = value; }
  get showHeaders() { return this.data.hasHeaders; }
  set showHeaders(value) { this.data.hasHeaders = Boolean(value); }
  get showTotals() { return this.data.showTotals; }
  set showTotals(value) { this.data.showTotals = Boolean(value); }
  get showBandedColumns() { return this.data.showBandedColumns; }
  set showBandedColumns(value) { this.data.showBandedColumns = Boolean(value); }
  get showBandedRows() { return this.data.showBandedRows; }
  set showBandedRows(value) { this.data.showBandedRows = Boolean(value); }
  get showFilterButton() { return this.data.showFilterButton; }
  set showFilterButton(value) { this.data.showFilterButton = Boolean(value); }

  getDataRows() {
    const bounds = parseRange(this.data.range);
    const startRow = bounds.start.row + (this.data.hasHeaders ? 1 : 0);
    const endRow = bounds.end.row - (this.data.showTotals ? 1 : 0);
    if (endRow < startRow) return this.worksheet.getRangeByIndexes(startRow, bounds.start.column, 1, bounds.columns);
    return this.worksheet.getRangeByIndexes(startRow, bounds.start.column, endRow - startRow + 1, bounds.columns);
  }

  getHeaderRowRange() {
    const bounds = parseRange(this.data.range);
    if (!this.data.hasHeaders) throw new ArtifactToolError("table_has_no_headers", `table ${this.name} has no header row`);
    return this.worksheet.getRangeByIndexes(bounds.start.row, bounds.start.column, 1, bounds.columns);
  }

  addRows(index, values) {
    validateMatrix(values);
    const bounds = parseRange(this.data.range);
    if (values.some((row) => row.length !== bounds.columns)) throw new ArtifactToolError("invalid_table_rows", "table rows must match the table column count");
    if (index !== null && index !== undefined && index !== this.getDataRows().bounds.rows) {
      throw new ArtifactToolError("unsupported_table_row_position", "rows can currently be appended to the end of a table");
    }
    const insertion = this.data.showTotals ? bounds.end.row : bounds.end.row + 1;
    this.worksheet.getRangeByIndexes(insertion, bounds.start.column, values.length, bounds.columns).values = values;
    this.data.range = rangeAddress(bounds.start.row, bounds.start.column, bounds.end.row + values.length, bounds.end.column);
    return this.getDataRows();
  }

  delete() {
    const index = this.worksheet._tableData.indexOf(this.data);
    if (index >= 0) this.worksheet._tableData.splice(index, 1);
  }
}
