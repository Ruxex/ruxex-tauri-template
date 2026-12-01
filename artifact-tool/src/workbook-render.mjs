import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { runEngine } from "./engine-client.mjs";
import { exportWorkbookXlsx, Workbook } from "./workbook.mjs";

function columnLabel(index) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

function cellReference(row, column) {
  return `${columnLabel(column)}${row + 1}`;
}

function sheetInput(sheet, bounds) {
  if (bounds) {
    const rows = Array.from({ length: bounds.rows }, (_value, offset) => {
      const source = sheet.rows[bounds.start.row + offset] ?? [];
      return Array.from({ length: bounds.columns }, (_cell, columnOffset) => source[bounds.start.column + columnOffset] ?? null);
    });
    const directFormats = [];
    for (const format of sheet.formats.values()) {
      let formatBounds;
      try {
        formatBounds = parseRange(format.range);
      } catch {
        continue;
      }
      const startRow = Math.max(bounds.start.row, formatBounds.start.row);
      const startColumn = Math.max(bounds.start.column, formatBounds.start.column);
      const endRow = Math.min(bounds.end.row, formatBounds.end.row);
      const endColumn = Math.min(bounds.end.column, formatBounds.end.column);
      if (startRow > endRow || startColumn > endColumn) continue;
      directFormats.push({ format, startRow, startColumn, endRow, endColumn });
    }
    const defaultFormat = structuredClone(sheet.defaultFormat ?? {});
    const formats = Object.keys(defaultFormat).length
      ? [{ range: `A1:${cellReference(bounds.rows - 1, bounds.columns - 1)}`, ...defaultFormat }]
      : [];
    const effectiveFormats = new Map();
    for (const { format, startRow, startColumn, endRow, endColumn } of directFormats) {
      for (let row = startRow; row <= endRow; row += 1) {
        for (let column = startColumn; column <= endColumn; column += 1) {
          const cell = `${row - bounds.start.row}:${column - bounds.start.column}`;
          const style = effectiveFormats.get(cell) ?? structuredClone(defaultFormat);
          for (const [key, value] of Object.entries(format)) {
            if (key === "range") continue;
            if (value && typeof value === "object" && !Array.isArray(value)) {
              style[key] = { ...(style[key] ?? {}), ...structuredClone(value) };
            } else {
              style[key] = structuredClone(value);
            }
          }
          effectiveFormats.set(cell, style);
        }
      }
    }
    for (const [cell, style] of effectiveFormats) {
      const [row, column] = cell.split(":").map(Number);
      formats.push({ range: cellReference(row, column), ...style });
    }
    const merges = sheet.merges.flatMap((merge) => {
      const mergeBounds = parseRange(merge.range);
      if (mergeBounds.start.row < bounds.start.row || mergeBounds.start.column < bounds.start.column
        || mergeBounds.end.row > bounds.end.row || mergeBounds.end.column > bounds.end.column) return [];
      return [{ ...merge, range: `${cellReference(mergeBounds.start.row - bounds.start.row, mergeBounds.start.column - bounds.start.column)}:${cellReference(mergeBounds.end.row - bounds.start.row, mergeBounds.end.column - bounds.start.column)}` }];
    });
    const columnWidths = [];
    for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
      const width = sheet.columnWidths.get(columnLabel(column));
      if (width !== undefined) columnWidths.push({ column: columnLabel(column - bounds.start.column), width });
    }
    const rowHeights = [...sheet.rowHeights.entries()]
      .filter(([row]) => row >= bounds.start.row && row <= bounds.end.row)
      .map(([rowIndex, height]) => ({ rowIndex: rowIndex - bounds.start.row, height }));
    return {
      name: sheet.name,
      rows,
      formats,
      merges,
      columnWidths,
      rowHeights,
      tables: [],
      charts: [],
      images: [],
      notes: [],
    };
  }
  return {
    name: sheet.name,
    rows: sheet.rows,
    formulas: sheet.formulaRows,
    formats: [...sheet.formats.values()],
    merges: sheet.merges,
    columnWidths: [...sheet.columnWidths.entries()].map(([column, width]) => ({ column, width })),
    tables: sheet._tableData,
    charts: sheet._chartData,
    images: sheet._imageData,
    notes: sheet._noteData,
  };
}

export async function renderWorkbook(workbook, options = {}) {
  if (options.format !== undefined && options.format !== "png") {
    throw new ArtifactToolError("invalid_render_options", "render format must be png");
  }
  const sheetName = options.sheetName ?? workbook.worksheets.getActiveWorksheet().name;
  const sheet = workbook.worksheets.getItem(sheetName);
  let printAreaRange;
  let bounds;
  if (options.range !== undefined) {
    try {
      bounds = parseRange(options.range);
      if (bounds.end.row >= 1_048_576 || bounds.end.column >= 16_384) {
        throw new ArtifactToolError("invalid_range", "range exceeds worksheet limits");
      }
      if (bounds.rows * bounds.columns > 100_000) {
        throw new ArtifactToolError("invalid_range", "range rendering is limited to 100,000 cells");
      }
      printAreaRange = `$A$1:$${columnLabel(bounds.columns - 1)}$${bounds.rows}`;
    } catch (error) {
      throw new ArtifactToolError("invalid_render_options", `render range is invalid: ${error.message}`);
    }
  }
  const scale = options.scale ?? 1;
  if (!Number.isFinite(scale) || scale < 0.5 || scale > 2) {
    throw new ArtifactToolError("invalid_render_options", "render scale must be between 0.5 and 2");
  }
  if (options.autoCrop !== undefined && options.autoCrop !== "all") {
    throw new ArtifactToolError("invalid_render_options", "autoCrop must be all when specified");
  }
  const directory = await mkdtemp(join(tmpdir(), "ruxex-spreadsheet-render-"));
  const inputPath = join(directory, "preview.xlsx");
  const imagePath = join(directory, "preview.png");
  try {
    const selected = new Workbook([sheetInput(sheet, bounds)]);
    await exportWorkbookXlsx(selected, inputPath, { printAreaRange: bounds ? printAreaRange : undefined });
    await runEngine({
      version: 1,
      operation: "xlsx_render",
      input_path: inputPath,
      output_path: imagePath,
      scale,
    });
    const rawImage = await readFile(imagePath);
    const image = printAreaRange
      ? await sharp(rawImage).trim({ background: "#ffffff", threshold: 10 }).png().toBuffer()
      : rawImage;
    if (image.length > 24 * 1024 * 1024) throw new ArtifactToolError("render_output_limit", "rendered workbook preview exceeds 24 MiB");
    return new Blob([image], { type: "image/png" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
