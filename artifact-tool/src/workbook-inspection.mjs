import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { columnLabel, rangeAddress } from "./workbook-address.mjs";
import { evaluateStructuredTableReference } from "./workbook-structured-references.mjs";

const INSPECTION_METADATA = new Set(["ok", "valid", "kind", "truncated", "sampleTruncated"]);
const INSPECTION_CONTAINERS = new Set(["workbook", "sheets", "tables", "results"]);

export function projectInspectionFields(result, include) {
  if (include === undefined) return result;
  if (typeof include !== "string" || !include.trim()) {
    throw new ArtifactToolError("invalid_inspection", "include must be a comma-separated list of field names");
  }
  const fields = new Set(include.split(",").map((field) => field.trim()).filter(Boolean));
  if (!fields.size) throw new ArtifactToolError("invalid_inspection", "include must contain at least one field name");
  const project = (value) => {
    if (Array.isArray(value)) return value.map(project);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key, item]) => INSPECTION_METADATA.has(key)
        || fields.has(key)
        || (INSPECTION_CONTAINERS.has(key) && (Array.isArray(item) || (key === "workbook" && item && typeof item === "object"))))
      .map(([key, item]) => [key, project(item)]));
  };
  return project(result);
}

function inspectionLength(value) {
  return JSON.stringify(value).length;
}

function collectArrays(value, depth = 0, arrays = []) {
  if (Array.isArray(value)) {
    arrays.push({ value, depth });
    for (const item of value) collectArrays(item, depth + 1, arrays);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectArrays(item, depth + 1, arrays);
  }
  return arrays;
}

function collectStrings(value, strings = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, strings);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, strings);
  } else if (typeof value === "string" && value.length > 16) {
    strings.push(value);
  }
  return strings;
}

export function boundInspectionOutput(result, maxChars) {
  if (maxChars === undefined) return result;
  if (!Number.isInteger(maxChars) || maxChars < 128 || maxChars > 100_000) {
    throw new ArtifactToolError("invalid_inspection", "maxChars must be an integer from 128 through 100000");
  }
  if (inspectionLength(result) <= maxChars) return result;
  const bounded = structuredClone(result);
  bounded.truncated = true;
  while (inspectionLength(bounded) > maxChars) {
    const arrays = collectArrays(bounded).filter(({ value }) => value.length > 0)
      .sort((left, right) => right.value.length - left.value.length || right.depth - left.depth);
    if (arrays.length) {
      const { value } = arrays[0];
      const excessRatio = 1 - maxChars / inspectionLength(bounded);
      const removeCount = Math.min(value.length, Math.max(1, Math.ceil(value.length * excessRatio * 1.25)));
      value.splice(value.length - removeCount, removeCount);
      continue;
    }
    const strings = collectStrings(bounded).sort((left, right) => right.length - left.length);
    if (strings.length) {
      const current = strings[0];
      const replacement = `${current.slice(0, Math.max(8, Math.floor(current.length / 2)))}…`;
      const replace = (value) => {
        if (Array.isArray(value)) return value.map((item) => replace(item));
        if (!value || typeof value !== "object") return value === current ? replacement : value;
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replace(item)]));
      };
      const next = replace(bounded);
      for (const key of Object.keys(bounded)) delete bounded[key];
      Object.assign(bounded, next);
      continue;
    }
    return { ok: true, ...(typeof bounded.kind === "string" ? { kind: bounded.kind.slice(0, 40) } : {}), truncated: true };
  }
  return bounded;
}

export async function inspectWorkbook(workbook, options = {}) {
    options = { ...options, sheetName: options.sheetName ?? options.sheetId };
    const kinds = typeof options.kind === "string" ? options.kind.split(",").map((kind) => kind.trim()).filter(Boolean) : [];
    const inspectionSheets = () => {
      const selected = workbook.worksheets.items.filter((sheet) => !options.sheetName || sheet.name === options.sheetName);
      if (options.sheetName && selected.length === 0) {
        throw new ArtifactToolError("worksheet_not_found", `worksheet not found: ${options.sheetName}`);
      }
      return selected;
    };
    const sheetSummaries = (selected) => selected.map((sheet) => ({
      id: `ws/${encodeURIComponent(sheet.name)}`,
      name: sheet.name,
      ...sheet.dimensions(),
      formulas: sheet.formulaRows.flat().filter((formula) => formula !== null).length,
      merges: sheet.merges.length,
      tables: sheet._tableData.length,
      pivotTables: sheet._pivotTableData.length,
      charts: sheet._chartData.length,
      formats: sheet.formats.size,
      images: sheet.images.length,
      shapes: sheet.shapes.length,
      sparklines: sheet.sparklineGroups.length,
    }));
    const tableSummaries = (selected) => {
      const tableMaxRows = options.tableMaxRows ?? 6;
      const tableMaxCols = options.tableMaxCols ?? 6;
      const tableMaxCellChars = options.tableMaxCellChars ?? 80;
      if (!Number.isInteger(tableMaxRows) || tableMaxRows < 1 || tableMaxRows > 100
        || !Number.isInteger(tableMaxCols) || tableMaxCols < 1 || tableMaxCols > 50
        || !Number.isInteger(tableMaxCellChars) || tableMaxCellChars < 1 || tableMaxCellChars > 1000) {
        throw new ArtifactToolError("invalid_inspection", "tableMaxRows must be 1-100, tableMaxCols 1-50, and tableMaxCellChars 1-1000");
      }
      return selected.flatMap((sheet) => sheet._tableData.map((table) => {
        const bounds = parseRange(table.range);
        const rows = Math.min(bounds.rows, tableMaxRows);
        const columns = Math.min(bounds.columns, tableMaxCols);
        const values = sheet.getRangeByIndexes(bounds.start.row, bounds.start.column, rows, columns).values
          .map((row) => row.map((value) => typeof value === "string" && value.length > tableMaxCellChars
            ? `${value.slice(0, tableMaxCellChars - 1)}…`
            : value));
        return {
          sheetName: sheet.name,
          name: table.name,
          range: table.range,
          rowCount: bounds.rows,
          columnCount: bounds.columns,
          hasHeaders: table.hasHeaders,
          showTotals: table.showTotals,
          style: table.style,
          showBandedRows: table.showBandedRows,
          showBandedColumns: table.showBandedColumns,
          showFilterButton: table.showFilterButton,
          values,
          sampleTruncated: rows < bounds.rows || columns < bounds.columns,
        };
      }));
    };
    if (kinds.length > 1) {
      const supportedKinds = new Set(["workbook", "sheet", "table"]);
      if (kinds.some((kind) => !supportedKinds.has(kind)) || new Set(kinds).size !== kinds.length) {
        throw new ArtifactToolError("unsupported_operation", `unsupported combined inspection kind: ${options.kind}`);
      }
      const selected = inspectionSheets();
      return {
        ok: true,
        kind: options.kind,
        ...(kinds.includes("workbook") ? { workbook: {
          sheetCount: workbook.worksheets.items.length,
          definedNameCount: workbook.names.items.length,
          formulaCount: workbook.worksheets.items.reduce((count, sheet) => count + sheet.formulaRows.flat().filter(Boolean).length, 0),
        } } : {}),
        ...(kinds.includes("sheet") ? { sheets: sheetSummaries(selected) } : {}),
        ...(kinds.includes("table") ? { tables: tableSummaries(selected) } : {}),
      };
    }
    if (options.kind === "workbook") {
      return { ok: true, kind: "workbook", sheetCount: workbook.worksheets.items.length, definedNameCount: workbook.names.items.length,
        formulaCount: workbook.worksheets.items.reduce((count, sheet) => count + sheet.formulaRows.flat().filter(Boolean).length, 0) };
    }
    if (options.kind === "table") {
      return { ok: true, kind: "table", results: tableSummaries(inspectionSheets()), truncated: false };
    }
    if (options.kind === "thread") {
      const maxResults = options.options?.maxResults ?? options.maxResults ?? 100;
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
        throw new ArtifactToolError("invalid_inspection", "maxResults must be an integer from 1 through 1000");
      }
      const results = inspectionSheets().flatMap((sheet) => sheet._commentData.map((thread) => ({
        ...structuredClone(thread),
        id: `th/${thread.id}`,
        sheetName: sheet.name,
      })));
      return { ok: true, kind: "thread", results: results.slice(0, maxResults), truncated: results.length > maxResults };
    }
    if (options.kind === "definedName") {
      const results = workbook.names.items;
      return { ok: true, kind: "definedName", results, truncated: false };
    }
    if (options.kind === "pivotTable") {
      const selectedSheets = workbook.worksheets.items.filter((sheet) => !options.sheetName || sheet.name === options.sheetName);
      if (options.sheetName && selectedSheets.length === 0) {
        throw new ArtifactToolError("worksheet_not_found", `worksheet not found: ${options.sheetName}`);
      }
      const results = selectedSheets.flatMap((sheet) => sheet._pivotTableData.map((pivotTable) => ({ sheetName: sheet.name, ...structuredClone(pivotTable) })));
      return { ok: true, kind: "pivotTable", results };
    }
    if (options.kind === "drawing") {
      const maxResults = options.options?.maxResults ?? options.maxResults ?? 100;
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
        throw new ArtifactToolError("invalid_inspection", "maxResults must be an integer from 1 through 1000");
      }
      const selectedSheets = workbook.worksheets.items.filter((sheet) => !options.sheetName || sheet.name === options.sheetName);
      if (options.sheetName && selectedSheets.length === 0) {
        throw new ArtifactToolError("worksheet_not_found", `worksheet not found: ${options.sheetName}`);
      }
      const drawings = selectedSheets.flatMap((sheet) => [
        ...sheet._chartData.map((chart) => ({ sheetName: sheet.name, drawingType: "chart", chartType: chart.type, ...structuredClone(chart) })),
        ...sheet._imageData.map((image) => {
          const { dataUrl, ...metadata } = image;
          return { sheetName: sheet.name, drawingType: "image", ...metadata, format: /^data:image\/([^;]+)/i.exec(dataUrl)?.[1]?.toLowerCase() ?? null };
        }),
        ...sheet._shapeData.map((shape) => ({ sheetName: sheet.name, drawingType: "shape", shapeType: shape.type, ...structuredClone(shape) })),
        ...sheet._sparklineData.map((sparkline) => ({ sheetName: sheet.name, drawingType: "sparkline", sparklineType: sparkline.type, ...structuredClone(sparkline) })),
      ]);
      return { ok: true, kind: "drawing", results: drawings.slice(0, maxResults), truncated: drawings.length > maxResults };
    }
    if (options.kind === "formula" || options.kind === "match") {
      const { kind } = options;
      const maxResults = options.options?.maxResults ?? options.maxResults ?? 100;
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
        throw new ArtifactToolError("invalid_inspection", "maxResults must be an integer from 1 through 1000");
      }
      const selectedSheets = workbook.worksheets.items.filter((sheet) => !options.sheetName || sheet.name === options.sheetName);
      if (options.sheetName && selectedSheets.length === 0) {
        throw new ArtifactToolError("worksheet_not_found", `worksheet not found: ${options.sheetName}`);
      }
      let match;
      if (kind === "match") {
        if (typeof options.searchTerm !== "string" || !options.searchTerm.length || options.searchTerm.length > 256) {
          throw new ArtifactToolError("invalid_inspection", "match inspection requires a searchTerm of 1 through 256 characters");
        }
        try {
          match = options.options?.useRegex
            ? new RegExp(options.searchTerm, "i")
            : new RegExp(options.searchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        } catch (error) {
          throw new ArtifactToolError("invalid_inspection_regex", `invalid match expression: ${error.message}`);
        }
      }
      const results = [];
      let truncated = false;
      for (const sheet of selectedSheets) {
        if (options.range && (kind !== "formula" || options.sheetName)) {
          if (!options.sheetName) throw new ArtifactToolError("invalid_inspection", "range inspection requires sheetName");
        }
        const bounds = options.range
          ? parseRange(options.range)
          : { start: { row: 0, column: 0 }, end: { row: sheet.dimensions().rows - 1, column: sheet.dimensions().columns - 1 }, rows: sheet.dimensions().rows, columns: sheet.dimensions().columns };
        if (bounds.rows * bounds.columns > 100_000) throw new ArtifactToolError("inspection_limit", "formula and match inspection are limited to 100,000 cells per sheet");
        for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
          for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
            const formula = sheet.formulaRows[row]?.[column] ?? null;
            const value = sheet.rows[row]?.[column] ?? null;
            if (kind === "formula" && formula) {
              results.push({ sheetName: sheet.name, cell: `${columnLabel(column)}${row + 1}`, formula, value });
            } else if (kind === "match" && match && [value, formula].some((item) => item !== null && match.test(String(item)))) {
              results.push({ sheetName: sheet.name, cell: `${columnLabel(column)}${row + 1}`, value, formula });
            }
            if (results.length > maxResults) {
              results.pop();
              truncated = true;
              break;
            }
          }
          if (truncated) break;
        }
        if (truncated) break;
      }
      return { ok: true, kind, results, truncated };
    }
    if (options.kind === "range") {
      if (typeof options.sheetName !== "string" || !options.sheetName || typeof options.range !== "string") {
        throw new ArtifactToolError("invalid_inspection", "range inspection requires sheetName and range");
      }
      const sheet = workbook.worksheets.getItem(options.sheetName);
      const bounds = parseRange(options.range);
      if (bounds.rows * bounds.columns > 100_000) throw new ArtifactToolError("inspection_limit", "range inspection is limited to 100,000 cells");
      const range = sheet.getRange(bounds.reference);
      return { ok: true, kind: "range", sheetName: sheet.name, range: bounds.reference, values: range.values, formulas: range.formulas };
    }
    if (options.kind === "computedStyle") {
      if (typeof options.sheetName !== "string" || !options.sheetName || typeof options.range !== "string") {
        throw new ArtifactToolError("invalid_inspection", "computedStyle inspection requires sheetName and range");
      }
      const sheet = workbook.worksheets.getItem(options.sheetName);
      const bounds = parseRange(options.range);
      if (bounds.rows * bounds.columns > 100_000) throw new ArtifactToolError("inspection_limit", "computedStyle inspection is limited to 100,000 cells");
      const maxResults = options.options?.maxResults ?? options.maxResults ?? 100;
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
        throw new ArtifactToolError("invalid_inspection", "maxResults must be an integer from 1 through 1000");
      }
      const formats = [...sheet.formats.values()].map((format) => ({ bounds: parseRange(format.range), format }));
      const results = [];
      let truncated = false;
      for (let row = bounds.start.row; row <= bounds.end.row && !truncated; row += 1) {
        for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
          const style = structuredClone(sheet.defaultFormat ?? {});
          for (const { bounds: formatBounds, format } of formats) {
            if (row < formatBounds.start.row || row > formatBounds.end.row
              || column < formatBounds.start.column || column > formatBounds.end.column) continue;
            for (const [key, value] of Object.entries(format)) {
              if (key === "range") continue;
              if (value && typeof value === "object" && !Array.isArray(value)) {
                style[key] = { ...(style[key] ?? {}), ...structuredClone(value) };
              } else {
                style[key] = value;
              }
            }
          }
          const rowHeight = sheet.rowHeights.get(row);
          const columnWidth = sheet.columnWidths.get(columnLabel(column));
          if (rowHeight !== undefined) style.rowHeight = rowHeight;
          if (columnWidth !== undefined) style.columnWidth = columnWidth;
          results.push({ cell: `${columnLabel(column)}${row + 1}`, style });
          if (results.length >= maxResults) {
            truncated = row !== bounds.end.row || column !== bounds.end.column;
            break;
          }
        }
      }
      return { ok: true, kind: "computedStyle", sheetName: sheet.name, range: bounds.reference, results, truncated };
    }
    if (options.kind === "region") {
      if (typeof options.sheetName !== "string" || !options.sheetName || typeof options.range !== "string") {
        throw new ArtifactToolError("invalid_inspection", "region inspection requires sheetName and range");
      }
      const sheet = workbook.worksheets.getItem(options.sheetName);
      const bounds = parseRange(options.range);
      if (bounds.rows * bounds.columns > 100_000) throw new ArtifactToolError("inspection_limit", "region inspection is limited to 100,000 cells");
      const maxRows = options.maxRows ?? 6;
      const maxCols = options.maxCols ?? 6;
      const maxCellChars = options.maxCellChars ?? 80;
      const maxResults = options.options?.maxResults ?? options.maxResults ?? 100;
      if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > 100
        || !Number.isInteger(maxCols) || maxCols < 1 || maxCols > 50
        || !Number.isInteger(maxCellChars) || maxCellChars < 1 || maxCellChars > 1000
        || !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
        throw new ArtifactToolError("invalid_inspection", "maxRows must be 1-100, maxCols 1-50, maxCellChars 1-1000, and maxResults 1-1000");
      }
      const occupied = (row, column) => {
        const value = sheet.rows[row]?.[column];
        return value !== null && value !== undefined && value !== "" || Boolean(sheet.formulaRows[row]?.[column]);
      };
      const segments = (start, end, hasContent) => {
        const result = [];
        let segmentStart = null;
        for (let index = start; index <= end; index += 1) {
          if (hasContent(index)) {
            if (segmentStart === null) segmentStart = index;
          } else if (segmentStart !== null) {
            result.push({ start: segmentStart, end: index - 1 });
            segmentStart = null;
          }
        }
        if (segmentStart !== null) result.push({ start: segmentStart, end });
        return result;
      };
      const rowSegments = segments(bounds.start.row, bounds.end.row, (row) =>
        Array.from({ length: bounds.columns }, (_value, index) => occupied(row, bounds.start.column + index)).some(Boolean));
      const columnSegments = segments(bounds.start.column, bounds.end.column, (column) =>
        Array.from({ length: bounds.rows }, (_value, index) => occupied(bounds.start.row + index, column)).some(Boolean));
      const regions = [];
      for (const rowSegment of rowSegments) {
        for (const columnSegment of columnSegments) {
          let hasContent = false;
          for (let row = rowSegment.start; row <= rowSegment.end && !hasContent; row += 1) {
            for (let column = columnSegment.start; column <= columnSegment.end; column += 1) {
              if (occupied(row, column)) { hasContent = true; break; }
            }
          }
          if (!hasContent) continue;
          const rowCount = rowSegment.end - rowSegment.start + 1;
          const columnCount = columnSegment.end - columnSegment.start + 1;
          const sampleRows = Math.min(rowCount, maxRows);
          const sampleColumns = Math.min(columnCount, maxCols);
          const sample = sheet.getRangeByIndexes(rowSegment.start, columnSegment.start, sampleRows, sampleColumns);
          const trimCell = (value) => typeof value === "string" && value.length > maxCellChars
            ? `${value.slice(0, maxCellChars - 1)}…`
            : value;
          regions.push({
            sheetName: sheet.name,
            range: rangeAddress(rowSegment.start, columnSegment.start, rowSegment.end, columnSegment.end),
            rowCount,
            columnCount,
            values: sample.values.map((row) => row.map(trimCell)),
            formulas: sample.formulas.map((row) => row.map(trimCell)),
            sampleTruncated: sampleRows < rowCount || sampleColumns < columnCount,
          });
        }
      }
      return { ok: true, kind: "region", results: regions.slice(0, maxResults), truncated: regions.length > maxResults };
    }
    if (options.kind && options.kind !== "sheet") {
      throw new ArtifactToolError("unsupported_operation", `unsupported inspection kind: ${options.kind}`);
    }
    const sheets = sheetSummaries(inspectionSheets());
    return { ok: true, valid: true, sheets };
  }

export function traceWorkbook(workbook, reference, options = {}) {
    if (typeof reference !== "string" || !reference.trim()) throw new ArtifactToolError("invalid_trace_reference", "trace requires a cell reference");
    const maxNodes = options.maxNodes ?? 1000;
    if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 10_000) throw new ArtifactToolError("invalid_trace_options", "maxNodes must be from 1 through 10000");
    const split = (value, defaultSheet) => {
      const separator = value.lastIndexOf("!");
      const sheetName = separator < 0 ? defaultSheet : value.slice(0, separator).replace(/^'|'$/g, "").replaceAll("''", "'");
      const address = separator < 0 ? value : value.slice(separator + 1);
      if (!sheetName) throw new ArtifactToolError("invalid_trace_reference", "a sheet name is required when the workbook has no active worksheet");
      return { sheet: workbook.worksheets.getItem(sheetName), address };
    };
    const rootSheet = workbook.worksheets.getActiveWorksheet();
    const root = split(reference.trim(), rootSheet.name);
    const rootBounds = parseRange(root.address);
    if (rootBounds.rows !== 1 || rootBounds.columns !== 1) throw new ArtifactToolError("invalid_trace_reference", "trace target must be a single cell");
    let count = 0;
    const visit = (sheet, address, active = new Set()) => {
      const cell = `${sheet.name}!${address.replaceAll("$", "")}`;
      count += 1;
      if (count > maxNodes) throw new ArtifactToolError("trace_limit", `formula trace exceeds ${maxNodes} cells`);
      if (active.has(cell)) return { cell, cycle: true, precedents: [] };
      const formula = sheet.getRange(address).formulas[0][0];
      const node = { cell, value: sheet.getRange(address).values[0][0], formula, precedents: [] };
      if (!formula) return node;
      const nextActive = new Set(active).add(cell);
      const references = new Map();
      const pattern = /((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?[A-Z]{1,3}\$?[1-9][0-9]*)(?::(\$?[A-Z]{1,3}\$?[1-9][0-9]*))?/gi;
      const collectReferences = (source, formulaSheet, formulaRow, activeNames = new Set()) => {
        const expression = source.replace(/"(?:[^"]|"")*"/g, "");
        for (const match of expression.matchAll(pattern)) {
          const referenceSheet = split(`${match[1] ?? ""}${match[2]}`, formulaSheet.name).sheet;
          const bounds = parseRange(match[3] ? `${match[2]}:${match[3]}` : match[2]);
          if (bounds.rows * bounds.columns > 10_000) throw new ArtifactToolError("trace_limit", "a single formula dependency range exceeds 10,000 cells");
          for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
            for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
              const cellAddress = rangeAddress(row, column, row, column);
              references.set(`${referenceSheet.name}!${cellAddress}`, { sheet: referenceSheet, address: cellAddress });
            }
          }
        }
        for (let index = 0; index < expression.length; index += 1) {
          if (expression[index] !== "[") continue;
          const prefix = /([A-Za-z_][A-Za-z0-9_.]*)$/.exec(expression.slice(0, index))?.[1] ?? "";
          let depth = 0;
          let end = index;
          for (; end < expression.length; end += 1) {
            if (expression[end] === "[") depth += 1;
            else if (expression[end] === "]" && --depth === 0) break;
          }
          if (depth !== 0) break;
          const structuredReference = `${prefix}${expression.slice(index, end + 1)}`;
          try {
            const tableRange = evaluateStructuredTableReference(workbook, structuredReference, formulaSheet, formulaRow, null);
            const cellCount = (tableRange.endRow - tableRange.startRow + 1) * tableRange.columns.length;
            if (cellCount > 10_000) throw new ArtifactToolError("trace_limit", "a single structured dependency range exceeds 10,000 cells");
            for (let row = tableRange.startRow; row <= tableRange.endRow; row += 1) {
              for (const column of tableRange.columns) {
                const cellAddress = rangeAddress(row, column, row, column);
                references.set(`${tableRange.sheet.name}!${cellAddress}`, { sheet: tableRange.sheet, address: cellAddress });
              }
            }
          } catch (error) {
            if (error instanceof ArtifactToolError && error.code === "trace_limit") throw error;
          }
          index = end;
        }
        const names = workbook.names.items;
        for (const name of names) {
          const key = `${name.scope ?? ""}:${name.name.toLocaleLowerCase("en-US")}`;
          if (activeNames.has(key)) continue;
          if (name.scope !== undefined && name.scope !== formulaSheet.name) continue;
          const hasLocalOverride = name.scope === undefined && names.some((candidate) =>
            candidate.scope === formulaSheet.name && candidate.name.toLocaleLowerCase("en-US") === name.name.toLocaleLowerCase("en-US"));
          if (hasLocalOverride) continue;
          const escapedName = name.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (!new RegExp(`(^|[^A-Za-z0-9_.])${escapedName}(?![A-Za-z0-9_.])`, "i").test(expression)) continue;
          collectReferences(name.refersTo, formulaSheet, formulaRow, new Set(activeNames).add(key));
        }
      };
      collectReferences(formula, sheet, parseRange(address).start.row);
      node.precedents = [...references.values()].map(({ sheet: precedentSheet, address: precedentAddress }) => visit(precedentSheet, precedentAddress, nextActive));
      return node;
    };
    return visit(root.sheet, root.address);
  }
