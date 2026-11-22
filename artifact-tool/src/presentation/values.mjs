import { ArtifactToolError } from "../a1-range.mjs";

export function fr(value) {
  if (!Number.isFinite(value) || value <= 0) throw new ArtifactToolError("invalid_table_columns", "fr track weight must be positive");
  return { mode: "fr", value };
}

export function fixed(value) {
  if (!Number.isFinite(value) || value <= 0) throw new ArtifactToolError("invalid_table_columns", "fixed track width must be positive pixels");
  return { mode: "fixed", value };
}

export function validateCell(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  throw new ArtifactToolError(
    "unsupported_cell_value",
    "presentation tables support strings, numbers, booleans, and null",
  );
}

export function validateRows(rows) {
  if (!Array.isArray(rows) || !rows.every(Array.isArray) || rows.length === 0) {
    throw new ArtifactToolError("invalid_table", "presentation tables must be a non-empty matrix");
  }
  const width = rows[0].length;
  if (width === 0 || rows.some((row) => row.length !== width)) {
    throw new ArtifactToolError("invalid_table", "presentation tables must be rectangular");
  }
  rows.flat().forEach(validateCell);
}

export function normalizeChartSeries(series, categories = []) {
  if (!Array.isArray(series) || series.length === 0) {
    throw new ArtifactToolError("invalid_chart", "presentation charts require at least one series");
  }
  for (const item of series) {
    if (
      !item ||
      typeof item.name !== "string" ||
      !Array.isArray(item.values) ||
      item.values.length === 0 ||
      item.values.some((value) => value !== null && (typeof value !== "number" || !Number.isFinite(value)))
    ) {
      throw new ArtifactToolError(
        "invalid_chart_series",
        "chart series require a name and non-empty finite numeric or null values",
      );
    }
    const labels = item.labels ?? item.categories ?? categories;
    if (!Array.isArray(labels) || labels.length !== item.values.length || labels.some((label) => typeof label !== "string")) {
      throw new ArtifactToolError("invalid_chart_series", "chart series require matching string labels or chart categories");
    }
    for (const field of ["xValues", "bubbleSizes"]) {
      if (item[field] !== undefined && (!Array.isArray(item[field]) || item[field].length !== item.values.length || item[field].some((value) => value !== null && (typeof value !== "number" || !Number.isFinite(value))))) {
        throw new ArtifactToolError("invalid_chart_series", `${field} must contain one finite number or null per data point`);
      }
    }
    if (item.categoryPaths !== undefined && (!Array.isArray(item.categoryPaths) || item.categoryPaths.length !== item.values.length || item.categoryPaths.some((path) => !Array.isArray(path) || path.some((part) => typeof part !== "string")))) {
      throw new ArtifactToolError("invalid_chart_series", "categoryPaths must contain a string path for each data point");
    }
    if (item.bubbleSizeFormula !== undefined && typeof item.bubbleSizeFormula !== "string") throw new ArtifactToolError("invalid_chart_series", "bubbleSizeFormula must be a string");
    if (item.bubbleSizesFormatCode !== undefined && typeof item.bubbleSizesFormatCode !== "string") throw new ArtifactToolError("invalid_chart_series", "bubbleSizesFormatCode must be a string");
    if (item.explosion !== undefined && (!Number.isFinite(item.explosion) || item.explosion < 0)) throw new ArtifactToolError("invalid_chart_series", "series explosion must be a non-negative number");
    if (item.smooth !== undefined && typeof item.smooth !== "boolean") throw new ArtifactToolError("invalid_chart_series", "series smooth must be a boolean");
    if (item.marker !== undefined && (!item.marker || typeof item.marker !== "object" || Array.isArray(item.marker) || (item.marker.symbol !== undefined && !["circle", "diamond", "dot", "none", "plus", "square", "star", "triangle", "x"].includes(item.marker.symbol)) || (item.marker.size !== undefined && (!Number.isFinite(item.marker.size) || item.marker.size < 0)))) {
      throw new ArtifactToolError("invalid_chart_series", "marker requires a supported symbol and a non-negative size");
    }
    if (item.points !== undefined && (!Array.isArray(item.points) || item.points.some((point) => !Number.isInteger(point?.idx) || point.idx < 0 || point.idx >= item.values.length))) {
      throw new ArtifactToolError("invalid_chart_point", "series points require valid zero-based data indexes");
    }
    if (item.trendlines !== undefined && (!Array.isArray(item.trendlines) || item.trendlines.some((trendline) => !trendline || typeof trendline !== "object" || Array.isArray(trendline) || (trendline.type !== undefined && !["linear", "exponential", "logarithmic", "polynomial", "power", "movingAverage"].includes(trendline.type))))) {
      throw new ArtifactToolError("invalid_chart_series", "trendlines must use a supported trendline type");
    }
    if (item.errorBars !== undefined && (!item.errorBars || typeof item.errorBars !== "object" || Array.isArray(item.errorBars) || (item.errorBars.type !== undefined && !["standardError", "percentage", "standardDeviation", "none"].includes(item.errorBars.type)) || (item.errorBars.value !== undefined && (!Number.isFinite(item.errorBars.value) || item.errorBars.value < 0)) || (item.errorBars.endStyle !== undefined && !["cap", "noCap"].includes(item.errorBars.endStyle)))) {
      throw new ArtifactToolError("invalid_chart_series", "errorBars must use supported type, value, and endStyle options");
    }
  }
  return series.map((item) => ({ ...structuredClone(item), name: item.name, labels: [...(item.labels ?? item.categories ?? categories)], values: [...item.values] }));
}

export function mergeConfig(current, value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ArtifactToolError("invalid_chart_config", `${label} must be an object`);
  }
  return { ...(current ?? {}), ...structuredClone(value) };
}

export function displayCell(value) {
  return value === null ? "" : String(value);
}

export function mapPosition(options = {}) {
  const { position, ...rest } = options;
  if (!position) return { ...rest };
  return {
    ...rest,
    ...(position.left !== undefined ? { x: position.left } : {}),
    ...(position.top !== undefined ? { y: position.top } : {}),
    ...(position.width !== undefined ? { w: position.width } : {}),
    ...(position.height !== undefined ? { h: position.height } : {}),
  };
}

export function normalizeCustomPaths(value) {
  if (!Array.isArray(value) || value.length === 0) throw new ArtifactToolError("invalid_custom_path", "custom geometry requires one or more customPaths");
  return value.map((path) => {
    if (!path || typeof path !== "object" || !Number.isFinite(path.width) || path.width <= 0 || !Number.isFinite(path.height) || path.height <= 0 || !Array.isArray(path.commands) || path.commands.length === 0) {
      throw new ArtifactToolError("invalid_custom_path", "each custom path requires positive width and height and at least one command");
    }
    const commands = path.commands.map((command) => {
      if (command?.close && Object.keys(command).length === 1) return { close: {} };
      for (const [key, required] of [["moveTo", ["x", "y"]], ["lineTo", ["x", "y"]], ["quadBezTo", ["x1", "y1", "x", "y"]], ["cubicBezTo", ["x1", "y1", "x2", "y2", "x", "y"]]]) {
        if (!command?.[key]) continue;
        if (required.some((field) => !Number.isFinite(command[key][field]))) throw new ArtifactToolError("invalid_custom_path", `${key} coordinates must be finite numbers`);
        return { [key]: { ...command[key] } };
      }
      throw new ArtifactToolError("invalid_custom_path", "custom path commands must be moveTo, lineTo, quadBezTo, cubicBezTo, or close");
    });
    if (!commands.some((command) => command.moveTo)) throw new ArtifactToolError("invalid_custom_path", "each custom path must begin with moveTo");
    return { ...(typeof path.id === "string" ? { id: path.id } : {}), width: path.width, height: path.height, commands };
  });
}

export function normalizeTableMargins(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((side) => !Number.isFinite(side) || side < 0)) {
    throw new ArtifactToolError("invalid_table_margins", "table margins must be non-negative pixels");
  }
  return structuredClone(value);
}

export function tableStyleFill(object, rowIndex, columnIndex) {
  const options = object.options.styleOptions ?? {};
  if (options.headerRow && rowIndex === 0) return object.options.headerFill ?? "accent1";
  if (options.totalRow && rowIndex === object.rows.length - 1) return object.options.totalFill ?? "#E8EEF7";
  if (options.firstColumn && columnIndex === 0) return object.options.firstColumnFill ?? "#E8EEF7";
  if (options.lastColumn && columnIndex === object.rows[rowIndex].length - 1) return object.options.lastColumnFill ?? "#E8EEF7";
  if (options.bandedRows && rowIndex % 2 === 1) return object.options.bandedRowFill ?? "#F1F5F9";
  if (options.bandedColumns && columnIndex % 2 === 1) return object.options.bandedColumnFill ?? "#F8FAFC";
  return undefined;
}
