import sharp from "sharp";
import { ArtifactToolError } from "../a1-range.mjs";
import { renderedThemeColor, resolveColorSpec, PresentationTheme } from "./colors.mjs";
import { connectorPosition, connectorRoute } from "./connectors.mjs";
import { imageSourceBytes, renderedImageSource, imagePlacement, resolveImageBorderRadius } from "./images.mjs";
import { textOptions } from "./text.mjs";
import { tableStyleFill } from "./values.mjs";
import { xmlEscape } from "./xml.mjs";

function presetShapePath(shape) {
  const paths = {
    triangle: "M 50 0 L 100 100 L 0 100 Z",
    rtTriangle: "M 0 0 L 0 100 L 100 100 Z",
    diamond: "M 50 0 L 100 50 L 50 100 L 0 50 Z",
    parallelogram: "M 24 0 L 100 0 L 76 100 L 0 100 Z",
    trapezoid: "M 20 0 L 80 0 L 100 100 L 0 100 Z",
    pentagon: "M 50 0 L 100 38 L 81 100 L 19 100 L 0 38 Z",
    hexagon: "M 25 0 L 75 0 L 100 50 L 75 100 L 25 100 L 0 50 Z",
    chevron: "M 0 0 L 62 0 L 100 50 L 62 100 L 0 100 L 38 50 Z",
    rightArrow: "M 0 25 L 65 25 L 65 0 L 100 50 L 65 100 L 65 75 L 0 75 Z",
    leftArrow: "M 100 25 L 35 25 L 35 0 L 0 50 L 35 100 L 35 75 L 100 75 Z",
    upArrow: "M 25 100 L 25 35 L 0 35 L 50 0 L 100 35 L 75 35 L 75 100 Z",
    downArrow: "M 25 0 L 25 65 L 0 65 L 50 100 L 100 65 L 75 65 L 75 0 Z",
    star5: "M 50 0 L 62 35 L 100 38 L 71 61 L 81 100 L 50 78 L 19 100 L 29 61 L 0 38 L 38 35 Z",
  };
  return paths[shape];
}

function customPathSvg(paths, x, y, w, h) {
  return paths.map((path) => {
    const commands = path.commands.map((command) => {
      if (command.moveTo) return `M ${command.moveTo.x} ${command.moveTo.y}`;
      if (command.lineTo) return `L ${command.lineTo.x} ${command.lineTo.y}`;
      if (command.quadBezTo) return `Q ${command.quadBezTo.x1} ${command.quadBezTo.y1} ${command.quadBezTo.x} ${command.quadBezTo.y}`;
      if (command.cubicBezTo) return `C ${command.cubicBezTo.x1} ${command.cubicBezTo.y1} ${command.cubicBezTo.x2} ${command.cubicBezTo.y2} ${command.cubicBezTo.x} ${command.cubicBezTo.y}`;
      return "Z";
    }).join(" ");
    return `<path d="${commands}" transform="translate(${x} ${y}) scale(${w / path.width} ${h / path.height})"`;
  });
}

async function svgShapeFill(fill, presentation, id, slide, position, geometry) {
  if (fill?.type === "solid") {
    const base = renderedThemeColor(fill.color, presentation);
    if (!fill.pattern) return { value: base, defs: "" };
    const patternId = `pattern-${id.replaceAll(/[^\w-]/g, "")}`;
    const foreground = renderedThemeColor(fill.pattern.color ?? "#000000", presentation);
    const patternType = fill.pattern.type.toLowerCase();
    const size = ["smallgrid", "dotgrid", "percent5", "percent10", "percent20"].includes(patternType) ? 4 : 8;
    const patterns = {
      horizontal: `path d="M 0 4 H 8"`,
      lighthorizontal: `path d="M 0 4 H 8"`,
      darkhorizontal: `path d="M 0 2 H 8 M 0 5 H 8"`,
      vertical: `path d="M 4 0 V 8"`,
      lightvertical: `path d="M 4 0 V 8"`,
      darkvertical: `path d="M 2 0 V 8 M 5 0 V 8"`,
      cross: `path d="M 0 4 H 8 M 4 0 V 8"`,
      smallgrid: `path d="M 0 0 H 4 M 0 0 V 4"`,
      largegrid: `path d="M 0 0 H 8 M 0 0 V 8"`,
      dotgrid: `circle cx="1" cy="1" r="0.8"`,
      downwarddiagonal: `path d="M -2 2 L 2 -2 M 2 10 L 10 2"`,
      upwarddiagonal: `path d="M -2 6 L 2 10 M 2 -2 L 10 6"`,
      diagonalcross: `path d="M -2 2 L 2 -2 M 2 10 L 10 2 M -2 6 L 2 10 M 2 -2 L 10 6"`,
      narrowvertical: `path d="M 2 0 V 8 M 6 0 V 8"`,
      narrowhorizontal: `path d="M 0 2 H 8 M 0 6 H 8"`,
    };
    const mark = patterns[patternType] ?? patterns.diagonalcross;
    const element = mark.startsWith("circle")
      ? `<${mark} fill="${xmlEscape(foreground)}"/>`
      : `<${mark} stroke="${xmlEscape(foreground)}" stroke-width="1"/>`;
    const defs = `<defs><pattern id="${patternId}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${xmlEscape(base)}"/>${element}</pattern></defs>`;
    return { value: `url(#${patternId})`, defs };
  }
  if (fill?.type === "image") {
    const image = slide.objects.find((object) => object.kind === "image" && object.id === fill.imageReference.id);
    if (!image || typeof image.src !== "string") throw new ArtifactToolError("invalid_fill_reference", `image fill reference not found on this slide: ${fill.imageReference.id}`);
    const rendered = await renderedImageSource(image.src, image.options);
    const bytes = await imageSourceBytes(rendered.src);
    const metadata = await sharp(bytes).metadata();
    const mime = metadata.format === "svg" ? "image/svg+xml" : `image/${metadata.format === "jpeg" ? "jpeg" : metadata.format}`;
    const data = `data:${mime};base64,${bytes.toString("base64")}`;
    const patternId = `image-fill-${id.replaceAll(/[^\w-]/g, "")}`;
    const opacity = fill.alphaModFix === undefined ? 1 : fill.alphaModFix / 100000;
    const defs = `<defs><pattern id="${patternId}" width="${position.w}" height="${position.h}" patternUnits="userSpaceOnUse"><image x="0" y="0" width="${position.w}" height="${position.h}" preserveAspectRatio="none" href="${xmlEscape(data)}" opacity="${opacity}"/></pattern></defs>`;
    return { value: `url(#${patternId})`, defs };
  }
  if (fill?.type !== "gradient") return { value: fill === "none" || fill === undefined ? "none" : renderedThemeColor(fill, presentation), defs: "" };
  const gradientId = `fill-${id.replaceAll(/[^\w-]/g, "")}`;
  const stops = fill.stops.map((stop) => {
    const resolved = resolveColorSpec(stop.color, presentation.theme);
    return `<stop offset="${stop.offset / 1000}%" stop-color="${xmlEscape(resolved.color)}"${resolved.opacity < 1 ? ` stop-opacity="${resolved.opacity}"` : ""}/>`;
  }).join("");
  const angle = ((fill.angleDeg ?? 0) % 360 + 360) % 360;
  let defs;
  if (fill.gradientKind === "path") {
    const rect = fill.fillRect ?? {};
    const left = (rect.l ?? 0) / 100000;
    const top = (rect.t ?? 0) / 100000;
    const right = (rect.r ?? 0) / 100000;
    const bottom = (rect.b ?? 0) / 100000;
    const width = Math.max(0.00001, 1 - left - right);
    const height = Math.max(0.00001, 1 - top - bottom);
    const cx = position.x + position.w * (left + width / 2);
    const cy = position.y + position.h * (top + height / 2);
    const radiusX = position.w * width / 2;
    const radiusY = position.h * height / 2;
    const circleRadius = Math.min(radiusX, radiusY);
    const circlePath = fill.pathType === "circle"
      || (fill.pathType === "shape" && ["ellipse", "circle"].includes(geometry));
    const scaleX = Number((circlePath ? circleRadius * 2 : radiusX * 2).toFixed(6));
    const scaleY = Number((circlePath ? circleRadius * 2 : radiusY * 2).toFixed(6));
    defs = `<radialGradient id="${gradientId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="0.5" gradientTransform="translate(${cx} ${cy}) scale(${scaleX} ${scaleY})">${stops}</radialGradient>`;
  } else {
    defs = `<linearGradient id="${gradientId}" gradientTransform="rotate(${angle} .5 .5)">${stops}</linearGradient>`;
  }
  return { value: `url(#${gradientId})`, defs: `<defs>${defs}</defs>` };
}

function formatChartAxisValue(value, formatCode) {
  if (typeof formatCode !== "string" || !formatCode) return Number(value.toPrecision(4)).toString();
  const percent = formatCode.includes("%");
  const decimals = Math.min(6, (formatCode.match(/\.([0#]+)/)?.[1]?.length ?? 0));
  const formatted = new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(percent ? value * 100 : value);
  const currency = formatCode.match(/[$€£¥]/)?.[0] ?? "";
  return `${currency}${formatted}${percent ? "%" : ""}`;
}

export async function svgForSlide(presentation, slide) {
  const slideLayout = presentation.layouts.getItem(slide.layout, false);
  const master = slideLayout && presentation.masters._items.find((item) => item.id === slideLayout.parentMasterId);
  if (master?.colorMap && Object.keys(master.colorMap).length > 0) {
    const colorScheme = presentation.theme.colorScheme;
    for (const [source, target] of Object.entries(master.colorMap)) colorScheme.themeColors[source] = structuredClone(colorScheme.themeColors[target]);
    presentation = { ...presentation, theme: new PresentationTheme({ defaultFont: presentation.theme.defaultFont, colorScheme }) };
  }
  const { width, height } = slide.size;
  const backgroundFill = slide.background.fill === "none" ? master?.background?.ref ?? "none" : slide.background.fill;
  const backgroundRender = await svgShapeFill(backgroundFill, presentation, `background-${slide.id}`, slide, { x: 0, y: 0, w: width, h: height });
  const background = backgroundRender.value;
  const nodes = backgroundRender.defs ? [backgroundRender.defs] : [];
  const slideObjects = presentation.view.placeholdersVisible ? slide.objects : slide.objects.filter((object) =>
    !object.options?.placeholderType || Boolean(object.text),
  );
  const layout = slideLayout;
  const inheritedObjects = [...(layout?._masterObjects ?? []), ...(layout?._objects ?? [])];
  const visibleObjects = [...inheritedObjects, ...slideObjects];
  if (presentation.view.gridlinesVisible) {
    const spacingX = Math.max(1, presentation.view.gridSpacingCxEmu / 9525);
    const spacingY = Math.max(1, presentation.view.gridSpacingCyEmu / 9525);
    nodes.push(`<defs><pattern id="ruxex-grid" width="${spacingX}" height="${spacingY}" patternUnits="userSpaceOnUse"><path d="M ${spacingX} 0 L 0 0 0 ${spacingY}" fill="none" stroke="#94A3B8" stroke-opacity="0.22" stroke-width="0.5"/></pattern></defs><rect width="100%" height="100%" fill="url(#ruxex-grid)"/>`);
  }
  for (const object of visibleObjects) {
    const baseOptions = object.options ?? {};
    const options = object.kind === "shape" && baseOptions.connector
      ? { ...baseOptions, ...connectorPosition(slide, object) }
      : object.kind === "text" ? textOptions(baseOptions) : baseOptions;
    const x = Number(options.x ?? 0);
    const y = Number(options.y ?? 0);
    const w = Number(options.w ?? 0);
    const h = Number(options.h ?? 0);
    if (object.kind === "text") {
      const style = options.textStyle ?? options;
      const size = Number(style.fontSize ?? 24);
      const fill = style.color ?? "#000000";
      const lines = String(object.text ?? "").split("\n");
      nodes.push(`<text x="${x}" y="${y}" fill="${xmlEscape(renderedThemeColor(fill, presentation))}" font-size="${size}" font-family="${xmlEscape(style.fontFace ?? presentation.theme.defaultFont)}" font-weight="${style.bold ? "700" : "400"}" font-style="${style.italic ? "italic" : "normal"}" dominant-baseline="hanging">${lines.map((line, index) => `<tspan x="${x}" dy="${index === 0 ? 0 : size * 1.25}">${xmlEscape(line)}</tspan>`).join("")}</text>`);
    } else if (object.kind === "shape") {
      const shapeFill = await svgShapeFill(object.options.fill, presentation, object.id, slide, options, object.shape);
      const fill = shapeFill.value;
      if (shapeFill.defs) nodes.push(shapeFill.defs);
      const lineFill = await svgShapeFill(object.options.line?.fill ?? "none", presentation, `${object.id}-stroke`, slide, options, object.shape);
      const stroke = lineFill.value;
      if (lineFill.defs) nodes.push(lineFill.defs);
      const strokeWidth = Number(object.options.line?.width ?? 1);
      if (object.shape === "ellipse") nodes.push(`<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${strokeWidth}"/>`);
      else if (object.shape === "line") {
        const route = baseOptions.connector ? connectorRoute(slide, object) : [];
        if (route.length === 4 && baseOptions.connector.kind === "curved") {
          nodes.push(`<path d="M ${route[0].x} ${route[0].y} C ${route[1].x} ${route[1].y}, ${route[2].x} ${route[2].y}, ${route[3].x} ${route[3].y}" fill="none" stroke="${xmlEscape(stroke === "none" ? "#000000" : stroke)}" stroke-width="${strokeWidth}"/>`);
        } else if (route.length > 2) {
          nodes.push(`<polyline points="${route.map((point) => `${point.x},${point.y}`).join(" ")}" fill="none" stroke="${xmlEscape(stroke === "none" ? "#000000" : stroke)}" stroke-width="${strokeWidth}"/>`);
        } else {
          nodes.push(`<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="${xmlEscape(stroke === "none" ? "#000000" : stroke)}" stroke-width="${strokeWidth}"/>`);
        }
      }
      else if (object.shape === "custom" && options.customPaths) {
        for (const path of customPathSvg(options.customPaths, x, y, w, h)) nodes.push(`${path} fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${strokeWidth}"/>`);
      }
      else if (presetShapePath(object.shape)) nodes.push(`<path d="${presetShapePath(object.shape)}" transform="translate(${x} ${y}) scale(${w / 100} ${h / 100})" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke"/>`);
      else {
        const radius = object.options.borderRadius === undefined
          ? (object.shape === "roundRect" ? Math.min(12, h / 8) : 0)
          : resolveImageBorderRadius(object.options.borderRadius, Math.min(w, h));
        nodes.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${strokeWidth}"/>`);
      }
      if (object.text !== undefined) {
        const style = options.textStyle ?? options;
        nodes.push(`<text x="${x + 8}" y="${y + 8}" fill="${xmlEscape(renderedThemeColor(style.color ?? "#000000", presentation))}" font-size="${Number(style.fontSize ?? 24)}" font-family="${xmlEscape(style.fontFace ?? presentation.theme.defaultFont)}" dominant-baseline="hanging">${xmlEscape(object.text)}</text>`);
      }
    } else if (object.kind === "image") {
      if (typeof object.src !== "string" || object.src.length === 0) throw new ArtifactToolError("image_generation_pending", "regenerate the prompt-based image before rendering the presentation");
      const imageSource = await renderedImageSource(object.src, options);
      const bytes = await imageSourceBytes(imageSource.src);
      const metadata = await sharp(bytes).metadata();
      const mime = metadata.format === "svg" ? "image/svg+xml" : `image/${metadata.format === "jpeg" ? "jpeg" : metadata.format}`;
      const data = `data:${mime};base64,${bytes.toString("base64")}`;
      const placement = await imagePlacement(object.src, options);
      const mask = object.options.geometry ?? "rect";
      const clipId = `clip-${object.id.replaceAll(/[^\w-]/g, "")}`;
      const radius = resolveImageBorderRadius(object.options.borderRadius, Math.min(placement.w, placement.h));
      const clipShape = mask === "ellipse"
        ? `<ellipse cx="${placement.x + placement.w / 2}" cy="${placement.y + placement.h / 2}" rx="${placement.w / 2}" ry="${placement.h / 2}"/>`
        : `<rect x="${placement.x}" y="${placement.y}" width="${placement.w}" height="${placement.h}" rx="${mask === "roundRect" ? radius : 0}"/>`;
      if (mask !== "rect" || radius > 0) nodes.push(`<defs><clipPath id="${clipId}">${clipShape}</clipPath></defs>`);
      nodes.push(`<image x="${placement.x}" y="${placement.y}" width="${placement.w}" height="${placement.h}" preserveAspectRatio="none" href="${xmlEscape(data)}"${mask !== "rect" || radius > 0 ? ` clip-path="url(#${clipId})"` : ""}/>`);
    } else if (object.kind === "table") {
      const rows = object.rows;
      const columnCount = Math.max(1, rows[0]?.length ?? 1);
      const columnWidths = object.options.columnWidths?.length === columnCount
        ? object.options.columnWidths
        : Array(columnCount).fill(w / columnCount);
      const rowHeights = object.options.rowHeights?.length === rows.length
        ? object.options.rowHeights
        : Array(rows.length).fill(h / Math.max(1, rows.length));
      const covered = new Set();
      rows.forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
        const key = `${rowIndex}:${columnIndex}`;
        if (covered.has(key)) return;
        const left = x + columnWidths.slice(0, columnIndex).reduce((sum, width) => sum + width, 0);
        const top = y + rowHeights.slice(0, rowIndex).reduce((sum, height) => sum + height, 0);
        const cell = object.cellOptions?.[rowIndex]?.[columnIndex] ?? {};
        const colSpan = Math.max(1, cell.colspan ?? 1);
        const rowSpan = Math.max(1, cell.rowspan ?? 1);
        for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
          for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
            if (rowOffset || columnOffset) covered.add(`${rowIndex + rowOffset}:${columnIndex + columnOffset}`);
          }
        }
        const textStyle = cell.textStyle ?? {};
        const cellFill = renderedThemeColor(cell.fill ?? tableStyleFill(object, rowIndex, columnIndex) ?? (rowIndex === 0 ? "#E8EEF7" : "#FFFFFF"), presentation);
        const cellW = columnWidths.slice(columnIndex, columnIndex + colSpan).reduce((sum, width) => sum + width, 0);
        const cellH = rowHeights.slice(rowIndex, rowIndex + rowSpan).reduce((sum, height) => sum + height, 0);
        nodes.push(`<rect x="${left}" y="${top}" width="${cellW}" height="${cellH}" fill="${xmlEscape(cellFill)}" stroke="#CBD5E1"/>`);
        const borderSides = { left: [left, top, left, top + cellH], top: [left, top, left + cellW, top], right: [left + cellW, top, left + cellW, top + cellH], bottom: [left, top + cellH, left + cellW, top + cellH] };
        for (const [side, [x1, y1, x2, y2]] of Object.entries(borderSides)) {
          const border = cell.borders?.[side];
          if (!border) continue;
          const config = typeof border === "string" ? { fill: border } : border;
          const color = renderedThemeColor(config.fill ?? "#CBD5E1", presentation);
          nodes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${xmlEscape(color)}" stroke-width="${Number(config.width ?? 1)}"/>`);
        }
        const margin = cell.margins ?? object.options.margins ?? {};
        const leftMargin = typeof margin === "number" ? margin : margin.left ?? 8;
        const topMargin = typeof margin === "number" ? margin : margin.top ?? 6;
        const textY = cell.anchor === "middle" ? top + cellH / 2 : cell.anchor === "bottom" ? top + cellH - topMargin : top + topMargin;
        const baseline = cell.anchor === "middle" ? "central" : cell.anchor === "bottom" ? "auto" : "hanging";
        nodes.push(`<text x="${left + leftMargin}" y="${textY}" font-size="${Number(textStyle.fontSize ?? 16)}" font-family="${xmlEscape(textStyle.fontFace ?? presentation.theme.defaultFont)}" font-weight="${textStyle.bold ? "700" : "400"}" fill="${xmlEscape(renderedThemeColor(textStyle.color ?? "#172033", presentation))}" dominant-baseline="${baseline}">${xmlEscape(value)}</text>`);
      }));
    } else if (object.kind === "chart") {
      const palette = ["#3B82F6", "#F97316", "#10B981", "#8B5CF6", "#EF4444", "#14B8A6"];
      if (object.type === "line") {
        const values = object.series.flatMap((series) => series.values);
        const min = Math.min(0, ...values);
        const max = Math.max(1, ...values);
        const plotHeight = h * 0.86;
        const plotTop = y + h * 0.05;
        object.series.forEach((series, seriesIndex) => {
          const points = series.values.map((value, index) => {
            const pointX = x + (series.values.length === 1 ? w / 2 : index * w / (series.values.length - 1));
            const pointY = plotTop + (max - value) / (max - min || 1) * plotHeight;
            return [pointX, pointY];
          });
          const color = palette[seriesIndex % palette.length];
          nodes.push(`<polyline points="${points.map(([pointX, pointY]) => `${pointX},${pointY}`).join(" ")}" fill="none" stroke="${color}" stroke-width="3"/>`);
          for (const [pointIndex, [pointX, pointY]] of points.entries()) {
            nodes.push(`<circle cx="${pointX}" cy="${pointY}" r="4" fill="${color}"/>`);
            const pointOverride = series.dataLabelOverrides?.find((item) => item.idx === pointIndex) ?? {};
            const labels = { ...(object.options.dataLabels ?? {}), ...(series.dataLabels ?? {}), ...pointOverride };
            if (labels.showValue || labels.showCategoryName || labels.showSeriesName) {
              const parts = [];
              if (labels.showSeriesName && series.name) parts.push(series.name);
              if (labels.showCategoryName) parts.push(series.labels?.[pointIndex] ?? object.options.categories?.[pointIndex] ?? "");
              if (labels.showValue) parts.push(String(series.values[pointIndex]));
              nodes.push(`<text x="${pointX}" y="${pointY - 7}" text-anchor="middle" font-size="12" fill="#334155">${xmlEscape(pointOverride.text ?? parts.filter(Boolean).join(pointOverride.separator ?? " "))}</text>`);
            }
          }
        });
      } else if (object.type === "pie") {
        const values = object.series[0]?.values.map((value) => Math.max(0, value)) ?? [];
        const total = values.reduce((sum, value) => sum + value, 0);
        const radius = Math.max(0, Math.min(w, h) / 2 - 2);
        const centerX = x + w / 2;
        const centerY = y + h / 2;
        if (total > 0 && values.length === 1) {
          nodes.push(`<circle cx="${centerX}" cy="${centerY}" r="${radius}" fill="${palette[0]}"/>`);
        } else if (total > 0) {
          let startAngle = -Math.PI / 2;
          values.forEach((value, index) => {
            if (value === 0) return;
            const endAngle = startAngle + value / total * Math.PI * 2;
            const startX = centerX + radius * Math.cos(startAngle);
            const startY = centerY + radius * Math.sin(startAngle);
            const endX = centerX + radius * Math.cos(endAngle);
            const endY = centerY + radius * Math.sin(endAngle);
            const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
            nodes.push(`<path d="M ${centerX} ${centerY} L ${startX} ${startY} A ${radius} ${radius} 0 ${largeArc} 1 ${endX} ${endY} Z" fill="${palette[index % palette.length]}"/>`);
            startAngle = endAngle;
          });
        }
      } else {
        const values = object.series.flatMap((series) => series.values);
        const maximum = Math.max(1, ...values);
        const categoryCount = Math.max(1, ...object.series.map((series) => series.values.length));
        const categoryWidth = w / categoryCount;
        const barWidth = categoryWidth * 0.72 / Math.max(1, object.series.length);
        object.series.forEach((series, seriesIndex) => series.values.forEach((value, categoryIndex) => {
          const barHeight = h * 0.78 * Math.max(0, value) / maximum;
          const barX = x + categoryIndex * categoryWidth + categoryWidth * 0.14 + seriesIndex * barWidth;
          const barY = y + h - barHeight;
          const color = series.fill ?? palette[seriesIndex % palette.length];
          nodes.push(`<rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" fill="${xmlEscape(renderedThemeColor(color, presentation))}"/>`);
          const pointOverride = series.dataLabelOverrides?.find((item) => item.idx === categoryIndex) ?? {};
          const labels = { ...(object.options.dataLabels ?? {}), ...(series.dataLabels ?? {}), ...pointOverride };
          if (labels.showValue || labels.showCategoryName || labels.showSeriesName) {
            const parts = [];
            if (labels.showSeriesName && series.name) parts.push(series.name);
            if (labels.showCategoryName) parts.push(series.labels?.[categoryIndex] ?? object.options.categories?.[categoryIndex] ?? "");
            if (labels.showValue) parts.push(String(value));
            nodes.push(`<text x="${barX + barWidth / 2}" y="${Math.max(y, barY - 4)}" text-anchor="middle" font-size="12" fill="#334155" dominant-baseline="auto">${xmlEscape(pointOverride.text ?? parts.filter(Boolean).join(pointOverride.separator ?? " "))}</text>`);
          }
        }));
      }
      const chartOptions = object.options ?? {};
      const titleStyle = chartOptions.titleTextStyle ?? {};
      if (chartOptions.title) nodes.push(`<text x="${x + w / 2}" y="${y + Number(titleStyle.fontSize ?? 18)}" text-anchor="middle" font-size="${Number(titleStyle.fontSize ?? 18)}" font-weight="${titleStyle.bold === false ? "400" : "700"}" fill="${xmlEscape(renderedThemeColor(titleStyle.fill ?? "#172033", presentation))}">${xmlEscape(chartOptions.title)}</text>`);
      const cartesian = !["pie", "doughnut", "ofPie", "pie3D"].includes(object.type);
      const categories = chartOptions.categories ?? object.series[0]?.labels ?? [];
      if (cartesian && categories.length > 0) {
        const values = object.series.flatMap((series) => series.values.filter((value) => Number.isFinite(value)));
        const min = Number.isFinite(chartOptions.yAxis?.min) ? chartOptions.yAxis.min : Math.min(0, ...values);
        const max = Number.isFinite(chartOptions.yAxis?.max) ? chartOptions.yAxis.max : Math.max(1, ...values);
        const range = max - min || 1;
        const axisStartY = y + h * 0.9;
        const axisEndY = y + h * 0.16;
        const tickCount = Number.isFinite(chartOptions.yAxis?.majorUnit) && chartOptions.yAxis.majorUnit > 0
          ? Math.min(8, Math.max(1, Math.floor(range / chartOptions.yAxis.majorUnit)))
          : 4;
        const grid = chartOptions.yAxis?.majorGridlines;
        const gridColor = grid ? renderedThemeColor(grid.fill ?? grid.color ?? "#CBD5E1", presentation) : "#E2E8F0";
        const gridWidth = Number(grid?.width ?? grid?.weight ?? 1);
        if (chartOptions.yAxis?.visible !== false) {
          for (let tick = 0; tick <= tickCount; tick += 1) {
            const value = min + range * tick / tickCount;
            const tickY = axisStartY - (axisStartY - axisEndY) * tick / tickCount;
            if (grid !== null) nodes.push(`<line x1="${x + w * 0.1}" y1="${tickY}" x2="${x + w * 0.98}" y2="${tickY}" stroke="${xmlEscape(gridColor)}" stroke-width="${gridWidth}"/>`);
            nodes.push(`<text x="${x + w * 0.08}" y="${tickY}" text-anchor="end" dominant-baseline="central" font-size="11" fill="#64748B">${xmlEscape(formatChartAxisValue(value, chartOptions.yAxis?.numberFormatCode))}</text>`);
          }
        }
        categories.forEach((category, index) => {
          const categoryX = x + w * 0.1 + (index + 0.5) * w * 0.88 / categories.length;
          nodes.push(`<text x="${categoryX}" y="${y + h * 0.94}" text-anchor="middle" font-size="11" fill="#64748B">${xmlEscape(category)}</text>`);
        });
        const xTitle = typeof chartOptions.xAxis?.title === "string" ? chartOptions.xAxis.title : chartOptions.xAxis?.title?.text;
        const yTitle = typeof chartOptions.yAxis?.title === "string" ? chartOptions.yAxis.title : chartOptions.yAxis?.title?.text;
        if (xTitle) nodes.push(`<text x="${x + w / 2}" y="${y + h - 1}" text-anchor="middle" font-size="12" fill="#475569">${xmlEscape(xTitle)}</text>`);
        if (yTitle) nodes.push(`<text x="${x + 10}" y="${y + h / 2}" text-anchor="middle" font-size="12" fill="#475569" transform="rotate(-90 ${x + 10} ${y + h / 2})">${xmlEscape(yTitle)}</text>`);
      }
      const showLegend = chartOptions.hasLegend !== false && (chartOptions.legend !== undefined || chartOptions.hasLegend === true);
      if (showLegend) {
        const legend = chartOptions.legend ?? {};
        const position = legend.position ?? "bottom";
        const right = position === "right" || position === "left";
        const startX = right ? x + w - 88 : x + 12;
        const startY = right ? y + 24 : position === "top" ? y + 14 : y + h - 13;
        object.series.forEach((series, index) => {
          const lx = right ? startX : startX + index * Math.max(80, w / object.series.length);
          const ly = startY + (right ? index * 20 : 0);
          const color = series.fill ?? palette[index % palette.length];
          nodes.push(`<rect x="${lx}" y="${ly - 8}" width="10" height="10" fill="${xmlEscape(renderedThemeColor(color, presentation))}"/><text x="${lx + 14}" y="${ly}" font-size="11" fill="#475569">${xmlEscape(series.name)}</text>`);
        });
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${xmlEscape(background)}"/>${nodes.join("")}</svg>`;
}

function svgBlob(svg) {
  return new Blob([svg], { type: "image/svg+xml" });
}

export async function renderBlob(svg, format) {
  if (format === "svg") return svgBlob(svg);
  const output = format === "jpg" ? "jpeg" : format;
  if (!["png", "jpeg", "webp"].includes(output)) {
    throw new ArtifactToolError("unsupported_render_format", `unsupported presentation render format: ${format}`);
  }
  const bytes = await sharp(Buffer.from(svg)).toFormat(output).toBuffer();
  const mime = output === "jpeg" ? "image/jpeg" : `image/${output}`;
  return new Blob([bytes], { type: mime });
}

export function resizeSvg(svg, options = {}) {
  const root = /<svg\b([^>]*)>/.exec(svg);
  if (!root) return svg;
  const widthMatch = /\bwidth="([\d.]+)"/.exec(root[1]);
  const heightMatch = /\bheight="([\d.]+)"/.exec(root[1]);
  const scale = options.scale ?? 1;
  const width = options.width ?? (Number(widthMatch?.[1] ?? 0) * scale);
  const height = options.height ?? (Number(heightMatch?.[1] ?? 0) * scale);
  if (![width, height].every((value) => Number.isFinite(value) && value > 0)) {
    throw new ArtifactToolError("invalid_render_options", "render width, height, and scale must be positive finite values");
  }
  const tag = `<svg${root[1].replace(/\bwidth="[\d.]+"/, `width="${width}"`).replace(/\bheight="[\d.]+"/, `height="${height}"`)}>`;
  return svg.replace(root[0], tag);
}
