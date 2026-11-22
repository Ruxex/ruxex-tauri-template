import { ArtifactToolError } from "../a1-range.mjs";
import { ElementHandle } from "./elements.mjs";
import { mapPosition, validateCell, displayCell, normalizeTableMargins } from "./values.mjs";

export class TableCollection {
  constructor(slide) {
    this.slide = slide;
  }

  add(config = {}) {
    const { rows = config.values, values: _values, ...options } = config;
    this.slide.addTable(rows, mapPosition(options));
    return new TableHandle(this.slide, this.slide.objects.at(-1));
  }
}

function tableCellOptions(table, rowIndex, columnIndex) {
  if (!Number.isInteger(rowIndex) || !Number.isInteger(columnIndex) ||
    rowIndex < 0 || columnIndex < 0 || rowIndex >= table.rows.length ||
    columnIndex >= table.rows[0].length) {
    throw new ArtifactToolError("invalid_table_cell", "table cell index is outside the table bounds");
  }
  table.cellOptions ??= table.rows.map((row) => row.map(() => ({})));
  return table.cellOptions[rowIndex][columnIndex];
}

class TableCellText {
  constructor(options) {
    this.options = options;
  }

  get style() { return { ...(this.options.textStyle ?? {}) }; }

  set style(style) {
    if (!style || typeof style !== "object" || Array.isArray(style)) {
      throw new ArtifactToolError("invalid_text_style", "table cell text style must be an object");
    }
    this.options.textStyle = { ...style };
  }
}

class TableCellHandle {
  constructor(table, rowIndex, columnIndex) {
    this.table = table;
    this.rowIndex = rowIndex;
    this.columnIndex = columnIndex;
    this.options = tableCellOptions(table.model, rowIndex, columnIndex);
    this.text = new TableCellText(this.options);
  }

  get value() { return this.table.model.rows[this.rowIndex][this.columnIndex]; }
  set value(value) {
    validateCell(value);
    this.table.model.rows[this.rowIndex][this.columnIndex] = displayCell(value);
  }

  get fill() { return this.options.fill; }
  set fill(fill) { this.options.fill = fill; }
  get borders() { return structuredClone(this.options.borders ?? {}); }
  set borders(borders) {
    if (!borders || typeof borders !== "object" || Array.isArray(borders)) {
      throw new ArtifactToolError("invalid_table_borders", "table cell borders must be an object");
    }
    this.options.borders = structuredClone(borders);
  }
  get margins() { return structuredClone(this.options.margins ?? {}); }
  set margins(value) { this.options.margins = normalizeTableMargins(value); }
  get anchor() { return this.options.anchor; }
  set anchor(value) {
    if (!["top", "middle", "bottom"].includes(value)) throw new ArtifactToolError("invalid_table_anchor", "table cell anchor must be top, middle, or bottom");
    this.options.anchor = value;
  }
  get horizontalOverflow() { return this.options.horizontalOverflow; }
  set horizontalOverflow(value) {
    if (!["clip", "overflow", "wrap"].includes(value)) throw new ArtifactToolError("invalid_table_overflow", "table cell horizontalOverflow must be clip, overflow, or wrap");
    this.options.horizontalOverflow = value;
  }
}

export class TableHandle extends ElementHandle {
  getCell(rowIndex, columnIndex) {
    return new TableCellHandle(this, rowIndex, columnIndex);
  }

  constructor(slide, model) {
    super(slide, model);
    model.cellOptions ??= model.rows.map((row) => row.map(() => ({})));
    this.cells = {
      set: (rowIndex, columnIndex, value) => {
        const cell = this.getCell(rowIndex, columnIndex);
        cell.value = value;
        return cell;
      },
      block: ({ row, column, rowCount = 1, columnCount = 1 } = {}) => {
        const table = this;
        const cells = [];
        if (![row, column, rowCount, columnCount].every(Number.isInteger) || row < 0 || column < 0 || rowCount < 1 || columnCount < 1 || row + rowCount > model.rows.length || column + columnCount > model.rows[0].length) {
          throw new ArtifactToolError("invalid_table_range", "table cell range is outside the table bounds");
        }
        for (let r = row; r < row + rowCount; r += 1) for (let c = column; c < column + columnCount; c += 1) cells.push(table.getCell(r, c));
        const textStyle = new Proxy({}, {
          get: (_target, key) => cells[0]?.text.style[key],
          set: (_target, key, value) => {
            for (const cell of cells) cell.text.style = { ...cell.text.style, [key]: value };
            return true;
          },
          ownKeys: () => Reflect.ownKeys(cells[0]?.text.style ?? {}),
          getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
        });
        return {
          get fill() { return cells[0]?.fill; },
          set fill(value) { for (const cell of cells) cell.fill = value; },
          get textStyle() { return textStyle; },
          set textStyle(value) { for (const cell of cells) cell.text.style = value; },
          get borders() { return cells[0]?.borders ?? {}; },
          set borders(value) { for (const cell of cells) cell.borders = value; },
          get margins() { return cells[0]?.margins ?? {}; },
          set margins(value) { for (const cell of cells) cell.margins = value; },
          get anchor() { return cells[0]?.anchor; },
          set anchor(value) { for (const cell of cells) cell.anchor = value; },
          get horizontalOverflow() { return cells[0]?.horizontalOverflow; },
          set horizontalOverflow(value) { for (const cell of cells) cell.horizontalOverflow = value; },
          assign(value = {}) {
            if (value.fill !== undefined) this.fill = value.fill;
            if (value.textStyle !== undefined) this.textStyle = value.textStyle;
            if (value.borders !== undefined) this.borders = value.borders;
            if (value.margins !== undefined) this.margins = value.margins;
            if (value.anchor !== undefined) this.anchor = value.anchor;
            if (value.horizontalOverflow !== undefined) this.horizontalOverflow = value.horizontalOverflow;
            return this;
          },
        };
      },
    };
  }

  get rows() {
    return this.model.rows.map((row, index) => new Proxy(row, {
      get: (target, key, receiver) => key === "height"
        ? (this.model.options.rowHeights?.[index] ?? this.model.options.h / this.model.rows.length)
        : Reflect.get(target, key, receiver),
      set: (target, key, value, receiver) => {
        if (key !== "height") return Reflect.set(target, key, value, receiver);
        if (!Number.isFinite(value) || value <= 0) throw new ArtifactToolError("invalid_table_rows", "row height must be positive");
        const heights = this.model.options.rowHeights ?? Array(this.model.rows.length).fill(this.model.options.h / this.model.rows.length);
        heights[index] = value;
        this.model.options.rowHeights = heights;
        return true;
      },
    }));
  }

  get columns() {
    const table = this;
    return { get: (index) => {
      if (!Number.isInteger(index) || index < 0 || index >= this.model.rows[0].length) throw new ArtifactToolError("invalid_table_columns", "table column index is out of range");
      return { get width() { return table.model.options.columnWidths?.[index] ?? table.model.options.w / table.model.rows[0].length; }, set width(value) {
        if (!Number.isFinite(value) || value <= 0) throw new ArtifactToolError("invalid_table_columns", "column width must be positive");
        const widths = table.model.options.columnWidths ?? Array(table.model.rows[0].length).fill(table.model.options.w / table.model.rows[0].length);
        widths[index] = value;
        table.model.options.columnWidths = widths;
      } };
    } };
  }

  get columnTracks() { return structuredClone(this.model.options.columnTracks ?? []); }
  set columnTracks(value) {
    if (!Array.isArray(value) || value.length !== this.model.rows[0].length || value.some((entry) =>
      !(Number.isFinite(entry) && entry > 0) && !(entry && ["fr", "fixed"].includes(entry.mode) && Number.isFinite(entry.value) && entry.value > 0) && !(entry && Number.isFinite(entry.fr) && entry.fr > 0) && !(entry && Number.isFinite(entry.fixed) && entry.fixed > 0))) {
      throw new ArtifactToolError("invalid_table_columns", "columnTracks must match the table columns and contain positive widths or fixed/fr descriptors");
    }
    const trackMode = (entry) => typeof entry === "number" ? "fixed" : entry.mode ?? (entry.fixed !== undefined ? "fixed" : "fr");
    const trackValue = (entry) => typeof entry === "number" ? entry : entry.value ?? entry.fixed ?? entry.fr;
    const fixed = value.reduce((sum, entry) => sum + (trackMode(entry) === "fixed" ? trackValue(entry) : 0), 0);
    const fr = value.reduce((sum, entry) => sum + (trackMode(entry) === "fr" ? trackValue(entry) : 0), 0);
    const remainder = Math.max(0, (this.model.options.w ?? 0) - fixed);
    this.model.options.columnTracks = structuredClone(value);
    this.model.options.columnWidths = value.map((entry) => trackMode(entry) === "fixed" ? trackValue(entry) : (fr ? remainder * trackValue(entry) / fr : 0));
  }

  get style() { return this.model.options.style; }
  set style(value) {
    if (typeof value !== "string" || !value.trim()) throw new ArtifactToolError("invalid_table_style", "table style must be a non-empty string");
    if (!/^(?:\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?|[a-z0-9_.-]+)$/i.test(value.trim())) throw new ArtifactToolError("invalid_table_style", "table style must be a PowerPoint table style identifier");
    this.model.options.style = value;
  }

  get styleOptions() { return structuredClone(this.model.options.styleOptions ?? {}); }
  set styleOptions(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ArtifactToolError("invalid_table_style", "table styleOptions must be an object");
    this.model.options.styleOptions = structuredClone(value);
  }

  get borders() {
    const table = this;
    return { assign(borderConfig) {
      for (let row = 0; row < table.model.rows.length; row += 1) {
        for (let column = 0; column < table.model.rows[row].length; column += 1) table.getCell(row, column).borders = borderConfig;
      }
    } };
  }

  merge({ startRow, endRow, startColumn, endColumn }) {
    const rowSpan = endRow - startRow + 1;
    const colSpan = endColumn - startColumn + 1;
    if (![startRow, endRow, startColumn, endColumn].every(Number.isInteger) || startRow < 0 || startColumn < 0 ||
      endRow >= this.model.rows.length || endColumn >= this.model.rows[0].length || rowSpan < 1 || colSpan < 1) {
      throw new ArtifactToolError("invalid_table_merge", "table merge range is outside the table");
    }
    for (let row = startRow; row <= endRow; row += 1) {
      for (let column = startColumn; column <= endColumn; column += 1) {
        const cell = tableCellOptions(this.model, row, column);
        if ((row !== startRow || column !== startColumn) && (cell.colspan || cell.rowspan)) {
          throw new ArtifactToolError("invalid_table_merge", "table merge ranges cannot overlap");
        }
      }
    }
    const anchor = tableCellOptions(this.model, startRow, startColumn);
    anchor.colspan = colSpan;
    anchor.rowspan = rowSpan;
    return this;
  }

  unmerge({ startRow, startColumn }) {
    const cell = tableCellOptions(this.model, startRow, startColumn);
    delete cell.colspan;
    delete cell.rowspan;
    return this;
  }

  insertRows({ index, count = 1 }) {
    if (!Number.isInteger(index) || index < 0 || index > this.model.rows.length || !Number.isInteger(count) || count < 1) {
      throw new ArtifactToolError("invalid_table_rows", "table row insertion index or count is invalid");
    }
    const width = this.model.rows[0].length;
    this.model.rows.splice(index, 0, ...Array.from({ length: count }, () => Array(width).fill("")));
    this.model.cellOptions.splice(index, 0, ...Array.from({ length: count }, () => Array.from({ length: width }, () => ({}))));
    if (this.model.options.rowHeights) this.model.options.rowHeights.splice(index, 0, ...Array(count).fill(this.model.options.h / (this.model.rows.length)));
    return this;
  }

  deleteRows({ index, count = 1 }) {
    if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 1 || index + count > this.model.rows.length || count >= this.model.rows.length) {
      throw new ArtifactToolError("invalid_table_rows", "table row deletion index or count is invalid");
    }
    this.model.rows.splice(index, count);
    this.model.cellOptions.splice(index, count);
    this.model.options.rowHeights?.splice(index, count);
    return this;
  }

  insertColumns({ index, count = 1 }) {
    const width = this.model.rows[0].length;
    if (!Number.isInteger(index) || index < 0 || index > width || !Number.isInteger(count) || count < 1) {
      throw new ArtifactToolError("invalid_table_columns", "table column insertion index or count is invalid");
    }
    for (let row = 0; row < this.model.rows.length; row += 1) {
      this.model.rows[row].splice(index, 0, ...Array(count).fill(""));
      this.model.cellOptions[row].splice(index, 0, ...Array.from({ length: count }, () => ({})));
    }
    if (this.model.options.columnWidths) this.model.options.columnWidths.splice(index, 0, ...Array(count).fill(this.model.options.w / (width + count)));
    if (this.model.options.columnTracks) this.model.options.columnTracks.splice(index, 0, ...Array(count).fill({ mode: "fr", value: 1 }));
    return this;
  }

  deleteColumns({ index, count = 1 }) {
    const width = this.model.rows[0].length;
    if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 1 || index + count > width || count >= width) {
      throw new ArtifactToolError("invalid_table_columns", "table column deletion index or count is invalid");
    }
    for (let row = 0; row < this.model.rows.length; row += 1) {
      this.model.rows[row].splice(index, count);
      this.model.cellOptions[row].splice(index, count);
    }
    this.model.options.columnWidths?.splice(index, count);
    this.model.options.columnTracks?.splice(index, count);
    return this;
  }
}
