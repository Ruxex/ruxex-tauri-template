import { ArtifactToolError } from "../a1-range.mjs";
import { resolvePresentationColor, resolveColorSpec } from "./colors.mjs";
import { pixelsPerInch } from "./constants.mjs";
import { resolveImageBorderRadius } from "./images.mjs";
import { pptxTextStyleOptions } from "./text.mjs";
import { tableStyleFill } from "./values.mjs";

function pptxRichText(runs = [], theme) {
  return runs.map((run) => {
    const style = run.style ?? {};
    const options = pptxTextStyleOptions(style);
    delete options.color;
    for (const key of ["bold", "italic", "breakLine", "charSpacing", "transparency"]) {
      if (style[key] !== undefined) options[key] = style[key];
    }
    if (style.fontSize !== undefined) {
      const size = typeof style.fontSize === "number" ? style.fontSize * 0.75 : String(style.fontSize);
      options.fontSize = typeof size === "string" && size.endsWith("px") ? Number.parseFloat(size) * 0.75 : size;
    }
    if (style.typeface !== undefined || style.fontFace !== undefined) options.fontFace = style.typeface ?? style.fontFace;
    if (style.color !== undefined) Object.assign(options, pptxTextColor(style.color, theme));
    if (run.link) {
      const internalSlide = run.link.isExternal === false && /^slide:(\d+)$/.exec(run.link.uri ?? "");
      if (internalSlide) options.hyperlink = { slide: Number(internalSlide[1]) };
      else if (run.link.isExternal !== false) options.hyperlink = { url: run.link.uri };
    }
    return { text: run.text, ...(Object.keys(options).length > 0 ? { options } : {}) };
  });
}

function pptxTextRuns(model, theme) {
  return pptxRichText(model.textRuns ?? [{ text: model.text ?? "" }], theme);
}

function textNeedsRichParagraphRuns(model) {
  return model.textRuns?.some((run) => run.style || run.link) ?? false;
}

export function pptxParagraphOptions(model) {
  const paragraphs = model.textParagraphs;
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return {};
  const bullets = paragraphs.map((item) => item.bulletCharacter).filter(Boolean);
  const spacesBefore = paragraphs.map((item) => item.spaceBefore).filter(Number.isFinite);
  const spacesAfter = paragraphs.map((item) => item.spaceAfter).filter(Number.isFinite);
  const options = {};
  if (bullets.length === paragraphs.length && bullets.every((value) => value === bullets[0])) {
    options.bullet = {
      characterCode: [...bullets[0]].map((character) => character.codePointAt(0).toString(16).toUpperCase()).join(""),
      ...(Number.isFinite(paragraphs[0].marginLeft) ? { indent: paragraphs[0].marginLeft * 0.75 } : {}),
    };
  }
  if (spacesBefore.length === paragraphs.length && spacesBefore.every((value) => value === spacesBefore[0])) options.paraSpaceBefore = spacesBefore[0] * 0.75;
  if (spacesAfter.length === paragraphs.length && spacesAfter.every((value) => value === spacesAfter[0])) options.paraSpaceAfter = spacesAfter[0] * 0.75;
  return options;
}

export function pptxTextValue(model, theme) {
  return model.textParagraphs?.length && !textNeedsRichParagraphRuns(model)
    ? model.text
    : model.textRuns ? pptxTextRuns(model, theme) : model.text;
}

export function mapPptxPosition(options = {}) {
  const mapped = { ...options };
  for (const key of ["x", "y", "w", "h"]) {
    if (Number.isFinite(mapped[key])) mapped[key] /= pixelsPerInch;
  }
  return mapped;
}

export function pptxTableRows(object, theme) {
  return object.rows.map((row, rowIndex) => row.map((value, columnIndex) => {
    const cell = object.cellOptions?.[rowIndex]?.[columnIndex] ?? {};
    const options = {};
    const styleFill = tableStyleFill(object, rowIndex, columnIndex);
    const fill = cell.fill ?? styleFill;
    if (fill !== undefined && fill !== "none") options.fill = pptxColor(fill, theme);
    if (cell.borders !== undefined) options.border = pptxTableBorder(cell.borders, theme);
    if (cell.margins !== undefined) options.margin = pptxMargins(cell.margins);
    if (cell.anchor !== undefined) options.valign = cell.anchor;
    if (cell.horizontalOverflow !== undefined) options.wrap = cell.horizontalOverflow === "wrap";
    const textStyle = cell.textStyle ?? {};
    if (Number.isInteger(cell.colspan) && cell.colspan > 1) options.colspan = cell.colspan;
    if (Number.isInteger(cell.rowspan) && cell.rowspan > 1) options.rowspan = cell.rowspan;
    for (const key of ["bold", "italic", "align", "valign", "fontFace"]) {
      if (textStyle[key] !== undefined) options[key] = textStyle[key];
    }
    if (Number.isFinite(textStyle.fontSize)) options.fontSize = textStyle.fontSize * 0.75;
    if (textStyle.color !== undefined) Object.assign(options, pptxTextColor(textStyle.color, theme));
    return Object.keys(options).length > 0 ? { text: value, options } : value;
  }));
}

function pptxMargins(value) {
  const sides = typeof value === "number"
    ? { top: value, right: value, bottom: value, left: value }
    : { top: value.top ?? 0, right: value.right ?? 0, bottom: value.bottom ?? 0, left: value.left ?? 0 };
  return [sides.top, sides.right, sides.bottom, sides.left].map((side) => side / pixelsPerInch);
}

export function pptxTableOptions(object) {
  const options = mapPptxPosition(object.options);
  if (Array.isArray(object.options.columnWidths)) options.colW = object.options.columnWidths.map((width) => width / pixelsPerInch);
  if (Array.isArray(object.options.rowHeights)) options.rowH = object.options.rowHeights.map((height) => height / pixelsPerInch);
  if (object.options.margins !== undefined) options.margin = pptxMargins(object.options.margins);
  if (object.options.anchor !== undefined) options.valign = object.options.anchor;
  delete options.columnWidths;
  delete options.rowHeights;
  delete options.columnTracks;
  delete options.styleOptions;
  delete options.style;
  return options;
}

function pptxTableBorder(borders, theme) {
  const edge = (value) => {
    if (value === undefined || value === null || value === "none") return { color: "FFFFFF", transparency: 100, pt: 0 };
    const config = typeof value === "string" ? { fill: value } : value;
    const fill = config.fill;
    const color = typeof fill === "string" ? pptxColor(fill, theme) : fill?.color ? pptxColor(fill.color, theme) : "000000";
    return { color, pt: Number.isFinite(config.width) ? config.width * 0.75 : 0.75 };
  };
  if (["top", "right", "bottom", "left"].some((key) => borders[key] !== undefined)) {
    return [edge(borders.top), edge(borders.right), edge(borders.bottom), edge(borders.left)];
  }
  return edge(borders);
}

export function pptxColor(color, theme) {
  if (typeof color !== "string") {
    throw new ArtifactToolError("invalid_color", "presentation colors must be strings");
  }
  const input = color.trim();
  const value = resolvePresentationColor(input, theme);
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.slice(1).toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
  throw new ArtifactToolError("invalid_color", `unsupported presentation color: ${color}`);
}

export function pptxTextColor(color, theme) {
  const resolved = resolveColorSpec(color, theme);
  return {
    color: pptxColor(resolved.color, theme),
    ...(resolved.opacity < 1 ? { transparency: Math.round((1 - resolved.opacity) * 100) } : {}),
  };
}

export function pptxFill(fill, theme) {
  if (fill === "none") return { color: "FFFFFF", transparency: 100 };
  if (fill?.type === "image") return { color: "FFFFFF", transparency: 100 };
  if (fill?.type === "gradient") return { color: pptxColor(fill.stops[0].color, theme) };
  if (fill?.type === "solid") {
    const resolved = resolveColorSpec(fill.color, theme);
    return { color: pptxColor(resolved.color, theme), ...(resolved.opacity < 1 ? { transparency: Math.round((1 - resolved.opacity) * 100) } : {}) };
  }
  const resolved = resolveColorSpec(fill, theme);
  return { color: pptxColor(resolved.color, theme), ...(resolved.opacity < 1 ? { transparency: Math.round((1 - resolved.opacity) * 100) } : {}) };
}

export function pptxLine(line, theme) {
  if (line === "none" || line.fill === "none" || line.width === 0) {
    return { color: "FFFFFF", transparency: 100, width: 0 };
  }
  const lineFill = line.fill?.type === "gradient" ? line.fill.stops[0].color
    : line.fill?.type === "solid" ? line.fill.color
      : line.fill?.type === "image" ? "#FFFFFF"
        : line.fill;
  const resolvedFill = resolveColorSpec(lineFill, theme);
  return {
    color: pptxColor(resolvedFill.color, theme),
    width: Number.isFinite(line.width) ? line.width * 0.75 : 1,
    ...((line.transparency !== undefined || resolvedFill.opacity < 1) ? { transparency: Math.round(100 - (100 - Number(line.transparency ?? 0)) * resolvedFill.opacity) } : {}),
    ...(line.beginArrowType ? { beginArrowType: line.beginArrowType } : {}),
    ...(line.endArrowType ? { endArrowType: line.endArrowType } : {}),
  };
}

export function pptxImageOptions(options = {}) {
  const mapped = mapPptxPosition(options);
  const { rotation, flipHorizontal, flipVertical, hyperlink, ...rest } = mapped;
  return {
    ...rest,
    ...(hyperlink ? { hyperlink: { url: hyperlink.uri, ...(hyperlink.tooltip ? { tooltip: hyperlink.tooltip } : {}) } } : {}),
    ...(Number.isFinite(rotation) ? { rotate: rotation } : {}),
    ...(flipHorizontal ? { flipH: true } : {}),
    ...(flipVertical ? { flipV: true } : {}),
  };
}

export function mapPptxShapeOptions(options = {}, theme) {
  const mapped = mapPptxPosition(options);
  const { borderRadius, shadow, rotation, horizontalFlip, verticalFlip, ...shapeOptions } = mapped;
  Object.assign(mapped, shapeOptions);
  delete mapped.borderRadius;
  delete mapped.rotation;
  delete mapped.horizontalFlip;
  delete mapped.verticalFlip;
  if (Number.isFinite(rotation)) mapped.rotate = rotation;
  if (horizontalFlip) mapped.flipH = true;
  if (verticalFlip) mapped.flipV = true;
  if (mapped.fill !== undefined) mapped.fill = pptxFill(mapped.fill, theme);
  if (mapped.line !== undefined) mapped.line = pptxLine(mapped.line, theme);
  if (borderRadius !== undefined && Number.isFinite(options.w) && Number.isFinite(options.h) && Math.min(options.w, options.h) > 0) {
    mapped.rectRadius = Math.min(1, resolveImageBorderRadius(borderRadius, Math.min(options.w, options.h)) * 2 / Math.min(options.w, options.h));
  }
  if (typeof shadow === "string") {
    const shadows = {
      "shadow-none": { type: "none" },
      "shadow-sm": { type: "outer", color: "000000", opacity: 0.12, blur: 2, offset: 1, angle: 45 },
      shadow: { type: "outer", color: "000000", opacity: 0.16, blur: 4, offset: 2, angle: 45 },
      "shadow-md": { type: "outer", color: "000000", opacity: 0.18, blur: 8, offset: 4, angle: 45 },
      "shadow-lg": { type: "outer", color: "000000", opacity: 0.2, blur: 14, offset: 7, angle: 45 },
      "shadow-xl": { type: "outer", color: "000000", opacity: 0.22, blur: 20, offset: 10, angle: 45 },
      "shadow-2xl": { type: "outer", color: "000000", opacity: 0.26, blur: 30, offset: 15, angle: 45 },
    };
    const custom = /^(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px\s+(#[0-9a-f]{6})(?:\/(\d{1,3}))?$/i.exec(shadow.trim());
    if (shadows[shadow]) mapped.shadow = shadows[shadow];
    else if (custom) {
      const [, dx, dy, blur, color, opacity = "17"] = custom;
      const x = Number(dx);
      const y = Number(dy);
      mapped.shadow = {
        type: "outer",
        color: color.slice(1).toUpperCase(),
        opacity: Math.min(1, Number(opacity) / 100),
        blur: Number(blur) * 0.75,
        offset: Math.hypot(x, y) * 0.75,
        angle: (Math.atan2(-y, x) * 180 / Math.PI + 360) % 360,
      };
    } else throw new ArtifactToolError("invalid_shape_shadow", `unsupported shape shadow token: ${shadow}`);
  } else if (shadow !== undefined) mapped.shadow = structuredClone(shadow);
  return mapped;
}

export function pptxPlaceholderType(type) {
  const types = { title: "title", subtitle: "subTitle", body: "body", content: "body", picture: "pic", chart: "chart", table: "tbl" };
  return types[type] ?? "body";
}

export function pptxSlidePlaceholder(slideModel, object, presentationModel) {
  if (!presentationModel.layouts.getItem(slideModel.layout, false) || !object.options.placeholderType) return {};
  const layout = presentationModel.layouts.getItem(slideModel.layout, false);
  const placeholders = layout?._placeholders ?? [];
  const index = placeholders.findIndex((item) =>
    item.type === object.options.placeholderType && item.index === (object.options.placeholderIndex ?? 0),
  );
  return index < 0 ? {} : {
    placeholder: pptxPlaceholderType(object.options.placeholderType),
    _placeholderType: pptxPlaceholderType(object.options.placeholderType),
    _placeholderIdx: placeholders[index].index,
  };
}
