import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { formulaFromR1C1, formulaToR1C1, translateFormula } from "./formula-engine.mjs";
import { columnLabel, rangeAddress } from "./workbook-address.mjs";
import { normalizeCellValue, validateFormat, validateFormulaMatrix, validateMatrix } from "./workbook-validation.mjs";
import { cloneValue, formulaAt, valueAt } from "./workbook-cell-data.mjs";
import { ConditionalFormatCollection } from "./workbook-conditional-formats.mjs";
import { expandRangeBorderFormat, normalizeBorderWeights } from "./workbook-borders.mjs";

function formatForCell(worksheet, row, column, property) {
  const entries = [...worksheet.formats.values()];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const format = entries[index];
    if (!Object.hasOwn(format, property)) continue;
    const bounds = parseRange(format.range);
    if (row >= bounds.start.row && row <= bounds.end.row
      && column >= bounds.start.column && column <= bounds.end.column) {
      return { value: format[property], range: bounds.reference, bounds };
    }
  }
  return null;
}

function hasCellNumberFormatOverride(worksheet, bounds) {
  for (const format of worksheet.formats.values()) {
    if (!Object.hasOwn(format, "numberFormat")) continue;
    const cellBounds = parseRange(format.range);
    if (cellBounds.rows !== 1 || cellBounds.columns !== 1
      || cellBounds.start.row < bounds.start.row || cellBounds.end.row > bounds.end.row
      || cellBounds.start.column < bounds.start.column || cellBounds.end.column > bounds.end.column) continue;
    const effective = formatForCell(worksheet, cellBounds.start.row, cellBounds.start.column, "numberFormat");
    if (effective?.range === cellBounds.reference) return true;
  }
  return false;
}

function hiddenState(hiddenIndexes, start, end) {
  let state;
  for (let index = start; index <= end; index += 1) {
    const hidden = hiddenIndexes.has(index);
    if (state !== undefined && state !== hidden) return null;
    state = hidden;
  }
  return state ?? false;
}

function rangeFragmentsOutside(bounds, removed) {
  const top = Math.max(bounds.start.row, removed.start.row);
  const left = Math.max(bounds.start.column, removed.start.column);
  const bottom = Math.min(bounds.end.row, removed.end.row);
  const right = Math.min(bounds.end.column, removed.end.column);
  if (top > bottom || left > right) return [bounds.reference];

  const fragments = [];
  const add = (startRow, startColumn, endRow, endColumn) => {
    if (startRow <= endRow && startColumn <= endColumn) {
      fragments.push(rangeAddress(startRow, startColumn, endRow, endColumn));
    }
  };
  add(bounds.start.row, bounds.start.column, top - 1, bounds.end.column);
  add(bottom + 1, bounds.start.column, bounds.end.row, bounds.end.column);
  add(top, bounds.start.column, bottom, left - 1);
  add(top, right + 1, bottom, bounds.end.column);
  return fragments;
}

function clearFormatsInRange(worksheet, removed) {
  const formats = new Map();
  for (const storedFormat of worksheet.formats.values()) {
    for (const format of expandRangeBorderFormat(storedFormat)) {
      for (const reference of rangeFragmentsOutside(parseRange(format.range), removed)) {
        formats.set(reference, { ...structuredClone(format), range: reference });
      }
    }
  }
  worksheet.formats = formats;
}

function effectiveCellFormat(formatEntries, row, column) {
  const format = {};
  for (const { bounds, style } of formatEntries) {
    if (row < bounds.start.row || row > bounds.end.row
      || column < bounds.start.column || column > bounds.end.column) continue;
    for (const [key, value] of Object.entries(style)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        format[key] = { ...(format[key] ?? {}), ...structuredClone(value) };
      } else {
        format[key] = structuredClone(value);
      }
    }
  }
  return format;
}

export class Range {
  constructor(worksheet, bounds) {
    this.worksheet = worksheet;
    this.bounds = bounds;
  }

  get rowHidden() {
    return hiddenState(this.worksheet._hiddenRows, this.bounds.start.row, this.bounds.end.row);
  }

  set rowHidden(value) {
    if (typeof value !== "boolean") {
      throw new ArtifactToolError("invalid_range_hidden_state", "rowHidden must be a boolean");
    }
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      if (value) this.worksheet._hiddenRows.add(row);
      else this.worksheet._hiddenRows.delete(row);
    }
    this.worksheet.workbook.recalculate({ dataTables: false });
  }

  get columnHidden() {
    return hiddenState(this.worksheet._hiddenColumns, this.bounds.start.column, this.bounds.end.column);
  }

  set columnHidden(value) {
    if (typeof value !== "boolean") {
      throw new ArtifactToolError("invalid_range_hidden_state", "columnHidden must be a boolean");
    }
    for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
      if (value) this.worksheet._hiddenColumns.add(column);
      else this.worksheet._hiddenColumns.delete(column);
    }
  }

  get values() {
    const result = [];
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      const values = [];
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        values.push(this.worksheet.rows[row]?.[column] ?? null);
      }
      result.push(values);
    }
    return result;
  }

  set values(values) {
    validateMatrix(values);
    const singleValue = values.length === 1 && values[0].length === 1;
    const isSingleMergedRange = this.worksheet.merges.some((merge) => merge.range === this.bounds.reference);
    const repeatSingleValue = singleValue && !isSingleMergedRange;
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      if (!this.worksheet.rows[row]) this.worksheet.rows[row] = [];
      if (!this.worksheet.formulaRows[row]) this.worksheet.formulaRows[row] = [];
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        const value = repeatSingleValue
          ? values[0][0]
          : values[row - this.bounds.start.row]?.[column - this.bounds.start.column] ?? null;
        this.worksheet.clearSpillAt(row, column);
        this.worksheet.rows[row][column] = cloneValue(normalizeCellValue(value, this.worksheet.workbook._uses1904DateSystem));
        this.worksheet.formulaRows[row][column] = null;
      }
    }
    this.worksheet.workbook.recalculate({ dataTables: false });
  }

  get formulas() {
    const result = [];
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      const values = [];
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        values.push(this.worksheet.formulaRows[row]?.[column] ?? null);
      }
      result.push(values);
    }
    return result;
  }

  get formulaInfos() {
    const result = [];
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      const infos = [];
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        const cellKey = `${row}:${column}`;
        const formula = formulaAt(this.worksheet, row, column);
        if (formula !== null) {
          const arrayFormula = this.worksheet._arrayFormulas.find((item) => item.cell === rangeAddress(row, column, row, column));
          const spill = this.worksheet._spillRanges.get(cellKey);
          const range = arrayFormula?.range ?? (spill
            ? rangeAddress(row, column, row + spill.rows - 1, column + spill.columns - 1)
            : rangeAddress(row, column, row, column));
          infos.push({
            type: arrayFormula ? "arrayFormula" : spill ? "dynamicArray" : "formula",
            formula,
            anchor: rangeAddress(row, column, row, column),
            range,
          });
          continue;
        }

        const arrayFormula = this.worksheet._arrayFormulas.find((item) => {
          const bounds = parseRange(item.range);
          return row >= bounds.start.row && row <= bounds.end.row
            && column >= bounds.start.column && column <= bounds.end.column;
        });
        if (arrayFormula) {
          infos.push({
            type: "arrayFormulaResult",
            formula: formulaAt(this.worksheet, parseRange(arrayFormula.cell).start.row, parseRange(arrayFormula.cell).start.column),
            anchor: arrayFormula.cell,
            range: arrayFormula.range,
          });
          continue;
        }

        const anchorKey = this.worksheet._spillOwners.get(cellKey);
        if (anchorKey) {
          const [anchorRow, anchorColumn] = anchorKey.split(":").map(Number);
          const spill = this.worksheet._spillRanges.get(anchorKey);
          if (spill) {
            infos.push({
              type: "spill",
              formula: formulaAt(this.worksheet, anchorRow, anchorColumn),
              anchor: rangeAddress(anchorRow, anchorColumn, anchorRow, anchorColumn),
              range: rangeAddress(anchorRow, anchorColumn, anchorRow + spill.rows - 1, anchorColumn + spill.columns - 1),
            });
            continue;
          }
        }

        const dataTable = this.worksheet._dataTableData.find((table) => {
          const bounds = parseRange(table.range);
          return row > bounds.start.row && column > bounds.start.column
            && row <= bounds.end.row && column <= bounds.end.column;
        });
        if (dataTable) {
          const bounds = parseRange(dataTable.range);
          const outputFormulaCell = dataTable.rowInput && !dataTable.columnInput
            ? { row: bounds.start.row + 1, column: bounds.start.column }
            : dataTable.columnInput && !dataTable.rowInput
              ? { row: bounds.start.row, column: bounds.start.column + 1 }
              : bounds.start;
          infos.push({
            type: "dataTable",
            formula: `=TABLE(${dataTable.rowInput ?? ""},${dataTable.columnInput ?? ""})`,
            outputFormula: formulaAt(this.worksheet, outputFormulaCell.row, outputFormulaCell.column),
            anchor: rangeAddress(bounds.start.row, bounds.start.column, bounds.start.row, bounds.start.column),
            range: dataTable.range,
            ...(dataTable.rowInput ? { rowInput: dataTable.rowInput } : {}),
            ...(dataTable.columnInput ? { columnInput: dataTable.columnInput } : {}),
          });
          continue;
        }
        infos.push(null);
      }
      result.push(infos);
    }
    return result;
  }

  get displayFormulas() {
    return this.formulaInfos.map((row) => row.map((info) => {
      if (!info) return null;
      if (info.type === "spill") return `=${info.anchor}#`;
      return info.formula;
    }));
  }

  get formulasR1C1() {
    return this.formulas.map((row, rowIndex) => row.map((formula, columnIndex) => formula === null
      ? null
      : formulaToR1C1(formula, this.bounds.start.row + rowIndex, this.bounds.start.column + columnIndex)));
  }

  get dataValidation() {
    return this.worksheet._dataValidationData.find((item) => item.range === this.bounds.reference) ?? null;
  }

  get conditionalFormats() {
    return new ConditionalFormatCollection(this.worksheet, this.bounds.reference);
  }

  set dataValidation(value) {
    this.worksheet.dataValidations.add({ range: this.bounds.reference, ...value });
  }

  set formulas(formulas) {
    validateFormulaMatrix(formulas);
    for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
      if (!this.worksheet.rows[row]) this.worksheet.rows[row] = [];
      if (!this.worksheet.formulaRows[row]) this.worksheet.formulaRows[row] = [];
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        const formula = formulas[row - this.bounds.start.row]?.[column - this.bounds.start.column] ?? null;
        this.worksheet.clearSpillAt(row, column);
        this.worksheet.formulaRows[row][column] = formula;
        this.worksheet.rows[row][column] = null;
      }
    }
    this.worksheet.workbook.recalculate({ dataTables: false });
  }

  set formulasR1C1(formulas) {
    validateFormulaMatrix(formulas);
    this.formulas = formulas.map((row, rowIndex) => row.map((formula, columnIndex) => formula === null
      ? null
      : formulaFromR1C1(formula, this.bounds.start.row + rowIndex, this.bounds.start.column + columnIndex)));
  }

  writeValues(matrix) {
    validateMatrix(matrix);
    if (!matrix.length || !matrix[0].length) {
      throw new ArtifactToolError("invalid_values", "writeValues requires a non-empty matrix");
    }
    const target = this.worksheet.getRangeByIndexes(
      this.bounds.start.row,
      this.bounds.start.column,
      matrix.length,
      matrix[0].length,
    );
    target.values = matrix;
    return target;
  }

  write(payload) {
    if (Array.isArray(payload)) return this.writeValues(payload);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ArtifactToolError("invalid_write_payload", "write expects a matrix or an object with values or formulas");
    }
    const keys = Object.keys(payload);
    if (keys.length !== 1 || !["values", "formulas"].includes(keys[0])) {
      throw new ArtifactToolError("invalid_write_payload", "write payload must contain exactly one of values or formulas");
    }
    if (keys[0] === "values") return this.writeValues(payload.values);
    validateFormulaMatrix(payload.formulas);
    if (!payload.formulas.length || !payload.formulas[0].length) {
      throw new ArtifactToolError("invalid_formulas", "write formulas requires a non-empty matrix");
    }
    const target = this.worksheet.getRangeByIndexes(
      this.bounds.start.row,
      this.bounds.start.column,
      payload.formulas.length,
      payload.formulas[0].length,
    );
    target.formulas = payload.formulas;
    return target;
  }

  get format() {
    const format = { ...(this.worksheet.formats.get(this.bounds.reference) ?? {}) };
    if (format.font?.family !== undefined && format.font.name === undefined) {
      format.font = { ...format.font };
      Object.defineProperty(format.font, "name", {
        configurable: true,
        get: () => format.font.family,
      });
    }
    const isNumberFormatMatrix = this.bounds.rows > 1 || this.bounds.columns > 1
      ? hasCellNumberFormatOverride(this.worksheet, this.bounds)
      : false;
    const numberFormatMatrix = isNumberFormatMatrix
      ? Array.from({ length: this.bounds.rows }, (_row, rowIndex) =>
        Array.from({ length: this.bounds.columns }, (_column, columnIndex) =>
          formatForCell(this.worksheet, this.bounds.start.row + rowIndex, this.bounds.start.column + columnIndex, "numberFormat")?.value ?? ""))
      : null;
    const rowHeights = Array.from({ length: this.bounds.rows }, (_, index) => this.worksheet.rowHeights.get(this.bounds.start.row + index));
    if (rowHeights.length && rowHeights[0] !== undefined && rowHeights.every((height) => height === rowHeights[0])) {
      format.rowHeight = rowHeights[0];
    }
    const columnWidths = Array.from({ length: this.bounds.columns }, (_, index) => this.worksheet.columnWidths.get(columnLabel(this.bounds.start.column + index)));
    if (columnWidths.length && columnWidths[0] !== undefined && columnWidths.every((width) => width === columnWidths[0])) {
      format.columnWidth = columnWidths[0];
    }
    const configurableProperties = ["fill", "font", "horizontalAlignment", "verticalAlignment", "wrapText", "numberFormat", "borders", "columnWidth", "columnWidthPx", "rowHeight", "rowHeightPx"];
    for (const property of configurableProperties) {
      let current = property === "rowHeightPx"
        ? (format.rowHeight === undefined ? undefined : format.rowHeight * 4 / 3)
        : property === "columnWidthPx"
          ? (format.columnWidth === undefined ? undefined : format.columnWidth * 7 + 5)
          : format[property];
      if (property === "numberFormat") {
        if (numberFormatMatrix) current = numberFormatMatrix;
        else if (this.bounds.rows === 1 && this.bounds.columns === 1) {
          current = formatForCell(this.worksheet, this.bounds.start.row, this.bounds.start.column, property)?.value ?? current;
        }
      }
      Object.defineProperty(format, property, {
        configurable: true,
        enumerable: Object.hasOwn(format, property),
        get: () => current,
        set: (value) => {
          const next = { ...format };
          if (property === "rowHeight" || property === "rowHeightPx") delete next[property === "rowHeight" ? "rowHeightPx" : "rowHeight"];
          if (property === "columnWidth" || property === "columnWidthPx") delete next[property === "columnWidth" ? "columnWidthPx" : "columnWidth"];
          next[property] = value;
          this.format = next;
          current = value;
        },
      });
    }
    Object.defineProperty(format, "autofitRows", {
      enumerable: false,
      value: () => this.worksheet.autofitRows(this.bounds),
    });
    Object.defineProperty(format, "autofitColumns", {
      enumerable: false,
      value: () => this.worksheet.autofitColumns(this.bounds),
    });
    return format;
  }

  set format(format) {
    format = normalizeBorderWeights(format);
    if (format?.font && typeof format.font === "object" && !Array.isArray(format.font)
      && Object.hasOwn(format.font, "name")) {
      const { name, ...font } = format.font;
      if (font.family !== undefined && font.family !== name) {
        throw new ArtifactToolError("invalid_format", "font name and family must match when both are provided");
      }
      format = { ...format, font: { ...font, family: font.family ?? name } };
    }
    validateFormat(format);
    const numberFormatMatrix = Array.isArray(format.numberFormat) ? format.numberFormat : null;
    if (numberFormatMatrix && (numberFormatMatrix.length !== this.bounds.rows
      || numberFormatMatrix.some((row) => row.length !== this.bounds.columns))) {
      throw new ArtifactToolError("invalid_format", "numberFormat matrix dimensions must match the target range");
    }
    const rowHeight = format.rowHeight ?? (format.rowHeightPx === undefined ? undefined : format.rowHeightPx * 3 / 4);
    const columnWidth = format.columnWidth ?? (format.columnWidthPx === undefined ? undefined : (format.columnWidthPx - 5) / 7);
    const { rowHeight: _rowHeight, rowHeightPx: _rowHeightPx, columnWidth: _columnWidth, columnWidthPx: _columnWidthPx, numberFormat: _numberFormat, ...cellFormat } = format;
    if (!numberFormatMatrix && format.numberFormat !== undefined) cellFormat.numberFormat = format.numberFormat;
    if (Object.keys(cellFormat).length) {
      this.worksheet.formats.delete(this.bounds.reference);
      this.worksheet.formats.set(this.bounds.reference, { range: this.bounds.reference, ...structuredClone(cellFormat) });
    }
    if (numberFormatMatrix) {
      for (let row = 0; row < this.bounds.rows; row += 1) {
        for (let column = 0; column < this.bounds.columns; column += 1) {
          const rowIndex = this.bounds.start.row + row;
          const columnIndex = this.bounds.start.column + column;
          const reference = rangeAddress(rowIndex, columnIndex, rowIndex, columnIndex);
          const current = this.worksheet.formats.get(reference) ?? { range: reference };
          this.worksheet.formats.delete(reference);
          this.worksheet.formats.set(reference, { ...current, numberFormat: numberFormatMatrix[row][column] });
        }
      }
    }
    if (columnWidth !== undefined) {
      for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
        this.worksheet.columnWidths.set(columnLabel(column), columnWidth);
      }
    }
    if (rowHeight !== undefined) {
      for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) this.worksheet.rowHeights.set(row, rowHeight);
    }
  }

  setNumberFormat(numberFormat) {
    const format = this.format;
    format.numberFormat = numberFormat;
    return this;
  }

  merge(across = false) {
    if (typeof across !== "boolean") {
      throw new ArtifactToolError("invalid_range", "merge across must be a boolean");
    }
    const ranges = across
      ? Array.from({ length: this.bounds.rows }, (_, row) => rangeAddress(
        this.bounds.start.row + row,
        this.bounds.start.column,
        this.bounds.start.row + row,
        this.bounds.end.column,
      ))
      : [this.bounds.reference];

    const targets = ranges.map((reference) => ({ reference, bounds: parseRange(reference) }));
    for (const { reference, bounds: target } of targets) {
      for (const merge of this.worksheet.merges) {
        const existing = parseRange(merge.range);
        const overlaps = target.start.row <= existing.end.row && target.end.row >= existing.start.row
          && target.start.column <= existing.end.column && target.end.column >= existing.start.column;
        if (overlaps && merge.range !== reference) {
          throw new ArtifactToolError("invalid_range", `merged range overlaps an existing merge: ${merge.range}`);
        }
      }
    }
    for (const { reference } of targets) {
      if (!this.worksheet.merges.some((merge) => merge.range === reference)) {
        this.worksheet.merges.push({ range: reference });
      }
    }
    return this;
  }

  unmerge() {
    const selection = this.bounds;
    this.worksheet.merges = this.worksheet.merges.filter(({ range }) => {
      const merged = parseRange(range);
      return !(selection.start.row <= merged.end.row && selection.end.row >= merged.start.row
        && selection.start.column <= merged.end.column && selection.end.column >= merged.start.column);
    });
    return this;
  }

  offset(rowOffset, columnOffset) {
    if (!Number.isInteger(rowOffset) || !Number.isInteger(columnOffset)) {
      throw new ArtifactToolError("invalid_range", "range offsets must be integers");
    }
    const startRow = this.bounds.start.row + rowOffset;
    const startColumn = this.bounds.start.column + columnOffset;
    if (startRow < 0 || startColumn < 0) throw new ArtifactToolError("invalid_range", "range offset is before the first cell");
    return this.worksheet.getRangeByIndexes(startRow, startColumn, this.bounds.rows, this.bounds.columns);
  }

  resize(rowCount, columnCount) {
    return this.worksheet.getRangeByIndexes(this.bounds.start.row, this.bounds.start.column, rowCount, columnCount);
  }

  getRow(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.bounds.rows) throw new ArtifactToolError("invalid_range", "row index is outside the range");
    return this.worksheet.getRangeByIndexes(this.bounds.start.row + index, this.bounds.start.column, 1, this.bounds.columns);
  }

  getColumn(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.bounds.columns) throw new ArtifactToolError("invalid_range", "column index is outside the range");
    return this.worksheet.getRangeByIndexes(this.bounds.start.row, this.bounds.start.column + index, this.bounds.rows, 1);
  }

  getCurrentRegion() {
    let { start: { row: top, column: left }, end: { row: bottom, column: right } } = this.bounds;
    const containsValue = (row, column) => {
      const value = this.worksheet.rows[row]?.[column];
      return (value !== null && value !== undefined && value !== "") || Boolean(this.worksheet.formulaRows[row]?.[column]);
    };
    let changed = true;
    while (changed) {
      changed = false;
      if (top > 0 && Array.from({ length: right - left + 1 }, (_, index) => containsValue(top - 1, left + index)).some(Boolean)) {
        top -= 1;
        changed = true;
      }
      if (Array.from({ length: right - left + 1 }, (_, index) => containsValue(bottom + 1, left + index)).some(Boolean)) {
        bottom += 1;
        changed = true;
      }
      if (left > 0 && Array.from({ length: bottom - top + 1 }, (_, index) => containsValue(top + index, left - 1)).some(Boolean)) {
        left -= 1;
        changed = true;
      }
      if (Array.from({ length: bottom - top + 1 }, (_, index) => containsValue(top + index, right + 1)).some(Boolean)) {
        right += 1;
        changed = true;
      }
    }
    return this.worksheet.getRangeByIndexes(top, left, bottom - top + 1, right - left + 1);
  }

  clear(options = {}) {
    const applyTo = options.applyTo ?? "all";
    if (!["contents", "formats", "all"].includes(applyTo)) throw new ArtifactToolError("invalid_clear_options", `unsupported clear mode: ${applyTo}`);
    if (applyTo === "contents" || applyTo === "all") {
      for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) {
        for (let column = this.bounds.start.column; column <= this.bounds.end.column; column += 1) {
          this.worksheet.clearSpillAt(row, column);
          if (this.worksheet.rows[row]) this.worksheet.rows[row][column] = null;
          if (this.worksheet.formulaRows[row]) this.worksheet.formulaRows[row][column] = null;
        }
      }
      this.worksheet.workbook.recalculate({ dataTables: false });
    }
    if (applyTo === "formats" || applyTo === "all") {
      clearFormatsInRange(this.worksheet, this.bounds);
      for (let row = this.bounds.start.row; row <= this.bounds.end.row; row += 1) this.worksheet.rowHeights.delete(row);
    }
    return this;
  }

  copyFrom(source, mode = "all") {
    if (!(source instanceof Range) || source.worksheet.workbook !== this.worksheet.workbook) throw new ArtifactToolError("invalid_copy_source", "copy source must be a range in the same workbook");
    if (!["values", "formulas", "all"].includes(mode)) throw new ArtifactToolError("invalid_copy_mode", `unsupported copy mode: ${mode}`);
    const rows = source.bounds.rows;
    const columns = source.bounds.columns;
    const sameShape = rows === this.bounds.rows && columns === this.bounds.columns;
    const scalarBroadcast = rows === 1 && columns === 1;
    const rowBroadcast = rows === 1 && columns === this.bounds.columns;
    const columnBroadcast = columns === 1 && rows === this.bounds.rows;
    if (!sameShape && !scalarBroadcast && !rowBroadcast && !columnBroadcast) {
      throw new ArtifactToolError("invalid_copy_shape", "copy ranges must have matching dimensions or a single-cell source");
    }
    const sourceValues = source.values;
    const sourceFormulas = source.formulas;
    const sourceFormatEntries = mode === "all"
      ? [...source.worksheet.formats.values()]
        .flatMap(expandRangeBorderFormat)
        .map((format) => {
          const { range, ...style } = format;
          return { bounds: parseRange(range), style };
        })
      : [];
    const copiedFormats = mode === "all"
      ? Array.from({ length: this.bounds.rows }, (_, row) => Array.from({ length: this.bounds.columns }, (_, column) => {
        const sourceRow = rows === 1 ? 0 : row;
        const sourceColumn = columns === 1 ? 0 : column;
        return effectiveCellFormat(
          sourceFormatEntries,
          source.bounds.start.row + sourceRow,
          source.bounds.start.column + sourceColumn,
        );
      }))
      : null;
    for (let row = 0; row < this.bounds.rows; row += 1) {
      for (let column = 0; column < this.bounds.columns; column += 1) {
        const sourceRow = rows === 1 ? 0 : row;
        const sourceColumn = columns === 1 ? 0 : column;
        const targetRow = this.bounds.start.row + row;
        const targetColumn = this.bounds.start.column + column;
        this.worksheet.clearSpillAt(targetRow, targetColumn);
        if (!this.worksheet.rows[targetRow]) this.worksheet.rows[targetRow] = [];
        if (!this.worksheet.formulaRows[targetRow]) this.worksheet.formulaRows[targetRow] = [];
        if (mode === "values" || mode === "all") this.worksheet.rows[targetRow][targetColumn] = cloneValue(sourceValues[sourceRow][sourceColumn]);
        if (mode === "formulas" || mode === "all") {
          const formula = sourceFormulas[sourceRow][sourceColumn];
          this.worksheet.formulaRows[targetRow][targetColumn] = formula === null
            ? null
            : translateFormula(formula, targetRow - (source.bounds.start.row + sourceRow), targetColumn - (source.bounds.start.column + sourceColumn));
        }
        if (mode === "values") this.worksheet.formulaRows[targetRow][targetColumn] = null;
        if (mode === "formulas") this.worksheet.rows[targetRow][targetColumn] = null;
      }
    }
    if (mode === "all") {
      clearFormatsInRange(this.worksheet, this.bounds);
      for (let row = 0; row < this.bounds.rows; row += 1) {
        for (let column = 0; column < this.bounds.columns; column += 1) {
          const style = copiedFormats[row][column];
          if (!Object.keys(style).length) continue;
          const targetRow = this.bounds.start.row + row;
          const targetColumn = this.bounds.start.column + column;
          const reference = rangeAddress(targetRow, targetColumn, targetRow, targetColumn);
          this.worksheet.formats.set(reference, { range: reference, ...style });
        }
      }
    }
    this.worksheet.workbook.recalculate({ dataTables: false });
    return this;
  }

  copyTo(destination, mode = "all") {
    if (!(destination instanceof Range)) throw new ArtifactToolError("invalid_copy_destination", "copy destination must be a range");
    return destination.copyFrom(this, mode);
  }

  fillDown() {
    if (this.bounds.rows < 2) return this;
    return this.worksheet.getRangeByIndexes(this.bounds.start.row + 1, this.bounds.start.column, this.bounds.rows - 1, this.bounds.columns)
      .copyFrom(this.worksheet.getRangeByIndexes(this.bounds.start.row, this.bounds.start.column, 1, this.bounds.columns), "all");
  }

  fillRight() {
    if (this.bounds.columns < 2) return this;
    return this.worksheet.getRangeByIndexes(this.bounds.start.row, this.bounds.start.column + 1, this.bounds.rows, this.bounds.columns - 1)
      .copyFrom(this.worksheet.getRangeByIndexes(this.bounds.start.row, this.bounds.start.column, this.bounds.rows, 1), "all");
  }

  sort(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new ArtifactToolError("invalid_sort_options", "sort options must be an object");
    }
    const allowed = ["key", "ascending", "hasHeaders", "matchCase", "orientation"];
    const unknown = Object.keys(options).filter((key) => !allowed.includes(key));
    if (unknown.length) throw new ArtifactToolError("invalid_sort_options", `unsupported sort options: ${unknown.join(", ")}`);
    const key = options.key ?? 0;
    const ascending = options.ascending ?? true;
    const hasHeaders = options.hasHeaders ?? false;
    const matchCase = options.matchCase ?? false;
    const orientation = options.orientation ?? "rows";
    if (!new Set(["rows", "columns"]).has(orientation)) {
      throw new ArtifactToolError("invalid_sort_options", "sort orientation must be rows or columns");
    }
    const crossLength = orientation === "rows" ? this.bounds.columns : this.bounds.rows;
    if (!Number.isInteger(key) || key < 0 || key >= crossLength
      || typeof ascending !== "boolean" || typeof hasHeaders !== "boolean" || typeof matchCase !== "boolean") {
      throw new ArtifactToolError("invalid_sort_options", "sort key must be a valid zero-based column or row index for the selected orientation, and sort flags must be booleans");
    }
    const axisStart = orientation === "rows" ? this.bounds.start.row : this.bounds.start.column;
    const axisEnd = orientation === "rows" ? this.bounds.end.row : this.bounds.end.column;
    const firstSorted = axisStart + Number(hasHeaders);
    if (axisEnd - firstSorted < 1) return this;

    const intersects = (startRow, startColumn, endRow, endColumn) =>
      startRow <= this.bounds.end.row && endRow >= this.bounds.start.row
      && startColumn <= this.bounds.end.column && endColumn >= this.bounds.start.column;
    for (const anchor of this.worksheet._spillRanges.keys()) {
      const [row, column] = anchor.split(":").map(Number);
      const spill = this.worksheet._spillRanges.get(anchor);
      if (intersects(row, column, row + spill.rows - 1, column + spill.columns - 1)) {
        throw new ArtifactToolError("invalid_sort_range", "ranges containing dynamic-array spills cannot be sorted");
      }
    }
    for (const merge of this.worksheet.merges) {
      const bounds = parseRange(merge.range);
      if (intersects(bounds.start.row, bounds.start.column, bounds.end.row, bounds.end.column)) {
        throw new ArtifactToolError("invalid_sort_range", "ranges containing merged cells cannot be sorted");
      }
    }
    for (const table of this.worksheet._dataTableData) {
      const bounds = parseRange(table.range);
      if (intersects(bounds.start.row, bounds.start.column, bounds.end.row, bounds.end.column)) {
        throw new ArtifactToolError("invalid_sort_range", "ranges containing sensitivity tables cannot be sorted");
      }
    }
    for (const pivot of this.worksheet._pivotTableData) {
      const bounds = parseRange(pivot.destination);
      if (intersects(bounds.start.row, bounds.start.column, bounds.end.row, bounds.end.column)) {
        throw new ArtifactToolError("invalid_sort_range", "ranges containing PivotTables cannot be sorted");
      }
    }

    this.worksheet.workbook.recalculate({ dataTables: false });
    const sortedFormatBounds = {
      start: orientation === "rows"
        ? { row: firstSorted, column: this.bounds.start.column }
        : { row: this.bounds.start.row, column: firstSorted },
      end: orientation === "rows"
        ? this.bounds.end
        : { row: this.bounds.end.row, column: axisEnd },
    };
    const formatEntries = [...this.worksheet.formats.values()]
      .flatMap(expandRangeBorderFormat)
      .map((format) => {
        const { range, ...style } = format;
        return { bounds: parseRange(range), style };
      });
    const records = [];
    for (let axisIndex = firstSorted; axisIndex <= axisEnd; axisIndex += 1) {
      records.push({
        axisIndex,
        values: Array.from({ length: crossLength }, (_value, index) => {
          const row = orientation === "rows" ? axisIndex : this.bounds.start.row + index;
          const column = orientation === "rows" ? this.bounds.start.column + index : axisIndex;
          return cloneValue(valueAt(this.worksheet, row, column));
        }),
        formulas: Array.from({ length: crossLength }, (_value, index) => {
          const row = orientation === "rows" ? axisIndex : this.bounds.start.row + index;
          const column = orientation === "rows" ? this.bounds.start.column + index : axisIndex;
          return formulaAt(this.worksheet, row, column);
        }),
        formats: Array.from({ length: crossLength }, (_value, index) => {
          const row = orientation === "rows" ? axisIndex : this.bounds.start.row + index;
          const column = orientation === "rows" ? this.bounds.start.column + index : axisIndex;
          return effectiveCellFormat(formatEntries, row, column);
        }),
      });
    }
    records.sort((left, right) => {
      const a = left.values[key];
      const b = right.values[key];
      const isBlankA = a === null || a === undefined || a === "";
      const isBlankB = b === null || b === undefined || b === "";
      let order = 0;
      if (isBlankA !== isBlankB) order = isBlankA ? 1 : -1;
      else {
        const typeOrder = (value) => typeof value === "number" ? 0 : typeof value === "string" ? 1 : typeof value === "boolean" ? 2 : 3;
        const typeDifference = typeOrder(a) - typeOrder(b);
        if (typeDifference) order = typeDifference;
        else if (typeof a === "number") order = a - b;
        else if (typeof a === "boolean") order = Number(a) - Number(b);
        else {
          const leftText = String(a ?? "");
          const rightText = String(b ?? "");
          const leftValue = matchCase ? leftText : leftText.toLocaleLowerCase("en-US");
          const rightValue = matchCase ? rightText : rightText.toLocaleLowerCase("en-US");
          order = leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
        }
      }
      return (ascending ? order : -order) || left.axisIndex - right.axisIndex;
    });

    clearFormatsInRange(this.worksheet, sortedFormatBounds);
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const targetAxisIndex = firstSorted + index;
      for (let crossIndex = 0; crossIndex < crossLength; crossIndex += 1) {
        const sourceRow = orientation === "rows" ? record.axisIndex : this.bounds.start.row + crossIndex;
        const sourceColumn = orientation === "rows" ? this.bounds.start.column + crossIndex : record.axisIndex;
        const targetRow = orientation === "rows" ? targetAxisIndex : this.bounds.start.row + crossIndex;
        const targetColumn = orientation === "rows" ? this.bounds.start.column + crossIndex : targetAxisIndex;
        if (!this.worksheet.rows[targetRow]) this.worksheet.rows[targetRow] = [];
        if (!this.worksheet.formulaRows[targetRow]) this.worksheet.formulaRows[targetRow] = [];
        this.worksheet.rows[targetRow][targetColumn] = cloneValue(record.values[crossIndex]);
        this.worksheet.formulaRows[targetRow][targetColumn] = record.formulas[crossIndex] === null
          ? null
          : translateFormula(record.formulas[crossIndex], targetRow - sourceRow, targetColumn - sourceColumn);
        if (Object.keys(record.formats[crossIndex]).length) {
          const reference = rangeAddress(targetRow, targetColumn, targetRow, targetColumn);
          this.worksheet.formats.set(reference, { range: reference, ...record.formats[crossIndex] });
        }
      }
    }
    this.worksheet.workbook.recalculate({ dataTables: false });
    this.worksheet._addressMetadataUnstable = true;
    return this;
  }
}
