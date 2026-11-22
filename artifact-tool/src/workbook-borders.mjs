import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { rangeAddress } from "./workbook-address.mjs";

const BORDER_WEIGHT_STYLES = new Map([
  [1, "hair"],
  [2, "thin"],
  [-4138, "medium"],
  [4, "thick"],
]);

const WEIGHTED_DASH_STYLES = new Map([
  ["dashed", { 2: "dashed", "-4138": "mediumDashed" }],
  ["dashDot", { 2: "dashDot", "-4138": "mediumDashDot" }],
  ["dashDotDot", { 2: "dashDotDot", "-4138": "mediumDashDotDot" }],
]);

function borderStyleForWeight(style, weight) {
  const weightStyle = BORDER_WEIGHT_STYLES.get(weight);
  if (!weightStyle) {
    throw new ArtifactToolError("invalid_format", "border weight must be an Excel numeric weight: 1 (hairline), 2 (thin), -4138 (medium), or 4 (thick)");
  }
  if (style === undefined || ["hair", "thin", "medium", "thick"].includes(style)) return weightStyle;
  const weightedStyles = WEIGHTED_DASH_STYLES.get(style);
  const combined = weightedStyles?.[weight];
  if (combined) return combined;
  throw new ArtifactToolError("invalid_format", `border style ${style} cannot be combined with numeric weight ${weight}`);
}

export function normalizeBorderWeights(format) {
  if (!format || typeof format !== "object" || Array.isArray(format)
    || !format.borders || typeof format.borders !== "object" || Array.isArray(format.borders)) return format;
  const normalized = structuredClone(format);
  for (const side of ["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"]) {
    const border = normalized.borders[side];
    if (!border || typeof border !== "object" || Array.isArray(border) || border.weight === undefined) continue;
    border.style = borderStyleForWeight(border.style, border.weight);
    delete border.weight;
  }
  return normalized;
}

function withStyle(spec, style = spec.style ?? "thin") {
  return {
    style,
    ...(spec.color === undefined ? {} : { color: spec.color }),
  };
}

export function expandRangeBorderFormat(format) {
  const source = format.borders;
  if (!source || (!Object.hasOwn(source, "preset")
    && !Object.hasOwn(source, "insideHorizontal")
    && !Object.hasOwn(source, "insideVertical"))) return [format];

  const bounds = parseRange(format.range);
  const expanded = [];
  const base = { ...format };
  delete base.borders;
  if (Object.keys(base).some((key) => key !== "range")) expanded.push(base);

  for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
    for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
      const borders = {};
      const preset = source.preset;
      if (preset === "none") {
        Object.assign(borders, {
          top: withStyle(source, "none"),
          bottom: withStyle(source, "none"),
          left: withStyle(source, "none"),
          right: withStyle(source, "none"),
        });
      } else if (preset === "outside" || preset === "all") {
        if (row === bounds.start.row) borders.top = withStyle(source);
        if (row === bounds.end.row) borders.bottom = withStyle(source);
        if (column === bounds.start.column) borders.left = withStyle(source);
        if (column === bounds.end.column) borders.right = withStyle(source);
        if (preset === "all") {
          if (row < bounds.end.row) borders.bottom = withStyle(source);
          if (column < bounds.end.column) borders.right = withStyle(source);
        }
      } else if (preset === "inside") {
        if (row < bounds.end.row) borders.bottom = withStyle(source);
        if (column < bounds.end.column) borders.right = withStyle(source);
      } else if (preset === "doubleBottom" && row === bounds.end.row) {
        borders.bottom = withStyle(source, "double");
      }

      if (source.insideHorizontal && row < bounds.end.row) {
        borders.bottom = withStyle(source.insideHorizontal);
      }
      if (source.insideVertical && column < bounds.end.column) {
        borders.right = withStyle(source.insideVertical);
      }
      for (const side of ["top", "bottom", "left", "right"]) {
        if (source[side]) borders[side] = structuredClone(source[side]);
      }

      if (Object.keys(borders).length) {
        expanded.push({
          ...format,
          range: rangeAddress(row, column, row, column),
          borders,
        });
      }
    }
  }

  return expanded;
}
