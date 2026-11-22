import { ArtifactToolError } from "./a1-range.mjs";

export function validateCell(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (value instanceof Date) {
    const timestamp = value.getTime();
    if (Number.isFinite(timestamp) && timestamp >= Date.UTC(1900, 0, 1) && timestamp < Date.UTC(10000, 0, 1)) return;
  }
  throw new ArtifactToolError("unsupported_cell_value", "cell values must be strings, finite numbers, booleans, null, or valid JavaScript Dates from 1900 through 9999");
}

export function normalizeCellValue(value, uses1904DateSystem = false) {
  if (value === undefined) return value;
  validateCell(value);
  if (!(value instanceof Date)) return value;
  let serial = value.getTime() / 86_400_000 + (uses1904DateSystem ? 24_107 : 25_569);
  if (!uses1904DateSystem && serial < 61) serial -= 1;
  return serial;
}

export function validateMatrix(values, code = "invalid_values") {
  if (!Array.isArray(values) || !values.every(Array.isArray)) {
    throw new ArtifactToolError(code, "range values must be a matrix");
  }
  const width = values[0]?.length ?? 0;
  for (const row of values) {
    if (row.length !== width) throw new ArtifactToolError(code, "range values must be rectangular");
    row.forEach(validateCell);
  }
}

export function validateColor(value) {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new ArtifactToolError("invalid_format", "colors must use #RRGGBB");
  }
}

export function normalizeConditionalThreshold(value) {
  const fail = () => { throw new ArtifactToolError("invalid_conditional_format", "threshold must be min, max, a number, a percent string, or a typed threshold object"); };
  if (value === "min" || value === "max") return { type: value };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fail();
    return { type: "num", value };
  }
  if (typeof value === "string" && /^-?(?:\d+\.?\d*|\.\d+)%$/.test(value)) {
    const percent = Number(value.slice(0, -1));
    if (percent < 0 || percent > 100) return fail();
    return { type: "percent", value: percent };
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !["type", "value"].includes(key))) return fail();
  if (!["min", "max", "num", "percent", "percentile"].includes(value.type)) return fail();
  if (value.type === "min" || value.type === "max") {
    if (value.value !== undefined) return fail();
    return { type: value.type };
  }
  const threshold = typeof value.value === "string" && value.value.trim() !== "" ? Number(value.value) : value.value;
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || ((value.type === "percent" || value.type === "percentile") && (threshold < 0 || threshold > 100))) return fail();
  return { type: value.type, value: threshold };
}

export function validateConditionalColors(colors, expectedLengths) {
  if (!Array.isArray(colors) || !expectedLengths.includes(colors.length)) {
    throw new ArtifactToolError("invalid_conditional_format", `conditional colors must contain ${expectedLengths.join(" or ")} colors`);
  }
  colors.forEach((color) => {
    if (typeof color !== "string" || !/^#?[0-9A-Fa-f]{6}$/.test(color)) {
      throw new ArtifactToolError("invalid_conditional_format", "conditional colors must be six-digit RGB values");
    }
  });
  return colors.map((color) => color.startsWith("#") ? color : `#${color}`);
}

export function validateFormat(format) {
  if (!format || typeof format !== "object" || Array.isArray(format)) {
    throw new ArtifactToolError("invalid_format", "format must be an object");
  }
  if (format.fill !== undefined) validateColor(format.fill);
  if (format.font !== undefined) {
    if (!format.font || typeof format.font !== "object" || Array.isArray(format.font)) {
      throw new ArtifactToolError("invalid_format", "font must be an object");
    }
    if (format.font.color !== undefined) validateColor(format.font.color);
    for (const key of ["bold", "italic"]) {
      if (format.font[key] !== undefined && typeof format.font[key] !== "boolean") {
        throw new ArtifactToolError("invalid_format", `${key} must be boolean`);
      }
    }
    if (format.font.family !== undefined && (typeof format.font.family !== "string" || !format.font.family.trim())) {
      throw new ArtifactToolError("invalid_format", "font family must be a non-empty string");
    }
    if (format.font.size !== undefined && (!Number.isFinite(format.font.size) || format.font.size <= 0)) {
      throw new ArtifactToolError("invalid_format", "font size must be positive");
    }
  }
  for (const key of ["horizontalAlignment", "verticalAlignment"]) {
    if (format[key] !== undefined && typeof format[key] !== "string") {
      throw new ArtifactToolError("invalid_format", `${key} must be a string`);
    }
  }
  if (format.numberFormat !== undefined) {
    if (typeof format.numberFormat === "string") {
      // A single string applies uniformly to the whole range.
    } else if (Array.isArray(format.numberFormat)
      && format.numberFormat.length > 0
      && format.numberFormat.every((row) => Array.isArray(row)
        && row.length > 0
        && row.every((numberFormat) => typeof numberFormat === "string")
        && row.length === format.numberFormat[0].length)) {
      // Matrix dimensions are checked against the target range by Range.format.
    } else {
      throw new ArtifactToolError("invalid_format", "numberFormat must be a string or a rectangular matrix of strings");
    }
  }
  if (format.wrapText !== undefined && typeof format.wrapText !== "boolean") {
    throw new ArtifactToolError("invalid_format", "wrapText must be boolean");
  }
  if (format.columnWidth !== undefined && (!Number.isFinite(format.columnWidth) || format.columnWidth <= 0)) {
    throw new ArtifactToolError("invalid_format", "columnWidth must be positive");
  }
  if (format.columnWidthPx !== undefined && (!Number.isFinite(format.columnWidthPx) || format.columnWidthPx <= 5 || format.columnWidthPx > 1790)) {
    throw new ArtifactToolError("invalid_format", "columnWidthPx must be greater than 5 and no greater than 1790");
  }
  if (format.columnWidth !== undefined && format.columnWidthPx !== undefined) {
    throw new ArtifactToolError("invalid_format", "set either columnWidth or columnWidthPx, not both");
  }
  if (format.rowHeight !== undefined && (!Number.isFinite(format.rowHeight) || format.rowHeight <= 0 || format.rowHeight > 409)) {
    throw new ArtifactToolError("invalid_format", "rowHeight must be positive and no greater than 409");
  }
  if (format.rowHeightPx !== undefined && (!Number.isFinite(format.rowHeightPx) || format.rowHeightPx <= 0 || format.rowHeightPx > 409 * 4 / 3)) {
    throw new ArtifactToolError("invalid_format", "rowHeightPx must be positive and no greater than 545.33");
  }
  if (format.rowHeight !== undefined && format.rowHeightPx !== undefined) {
    throw new ArtifactToolError("invalid_format", "set either rowHeight or rowHeightPx, not both");
  }
  if (format.borders !== undefined) {
    const styles = new Set(["none", "thin", "medium", "dashed", "dotted", "thick", "double", "hair", "mediumDashed", "dashDot", "mediumDashDot", "dashDotDot", "mediumDashDotDot", "slantDashDot"]);
    const source = format.borders;
    const borderKeys = ["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"];
    if (!source || typeof source !== "object" || Array.isArray(source)
      || Object.keys(source).some((key) => ![...borderKeys, "preset", "style", "color"].includes(key))) {
      throw new ArtifactToolError("invalid_format", "borders must contain supported edges or a preset");
    }
    if (source.preset !== undefined) {
      if (!["none", "outside", "inside", "all", "doubleBottom"].includes(source.preset)
        || Object.keys(source).some((key) => !["preset", "style", "color"].includes(key))) {
        throw new ArtifactToolError("invalid_format", "invalid border preset configuration");
      }
      if (source.style !== undefined && !styles.has(source.style)) {
        throw new ArtifactToolError("invalid_format", "border preset style is unsupported");
      }
      if (source.color !== undefined) validateColor(source.color);
    } else {
      if (source.style !== undefined || source.color !== undefined) {
        throw new ArtifactToolError("invalid_format", "style and color require a border preset");
      }
      for (const [side, border] of Object.entries(source)) {
        if (!border || typeof border !== "object" || Array.isArray(border)
          || (border.style !== undefined && !styles.has(border.style))
          || Object.keys(border).some((key) => !["style", "color"].includes(key))) {
          throw new ArtifactToolError("invalid_format", `invalid ${side} border configuration`);
        }
        if (border.color !== undefined) validateColor(border.color);
      }
    }
  }
}

export function validateConditionalFormat(format, range) {
  if (!format || typeof format !== "object" || Array.isArray(format) ||
      Object.keys(format).some((key) => !["fill", "font", "borders", "numberFormat"].includes(key))) {
    throw new ArtifactToolError("invalid_conditional_format", "conditional formats support fill, font, borders, and numberFormat");
  }
  validateFormat({ ...format, range });
}

export function validateFormulaMatrix(formulas) {
  if (!Array.isArray(formulas) || !formulas.every(Array.isArray)) {
    throw new ArtifactToolError("invalid_formulas", "range formulas must be a matrix");
  }
  const width = formulas[0]?.length ?? 0;
  for (const row of formulas) {
    if (row.length !== width) throw new ArtifactToolError("invalid_formulas", "range formulas must be rectangular");
    for (const formula of row) {
      if (formula !== null && (typeof formula !== "string" || !formula.trim().startsWith("="))) {
        throw new ArtifactToolError("invalid_formula", "formulas must be strings beginning with '=' or null");
      }
    }
  }
}
