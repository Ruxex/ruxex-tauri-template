import { ArtifactToolError } from "../a1-range.mjs";
import { presentationColorTokens } from "../presentation-color-tokens.mjs";
import { supportedChartTypes } from "./constants.mjs";

function composeNodeRecord(input) {
  if (input === null || input === undefined || typeof input === "boolean") return [];
  if (Array.isArray(input)) return input.flatMap(composeNodeRecord);
  if (typeof input === "string" || typeof input === "number") return [{ type: "paragraph", props: {}, children: String(input) }];
  const isReactElement = typeof input === "object" && typeof input.$$typeof === "symbol";
  if (!input || typeof input !== "object" || (!isReactElement && typeof input.type !== "string")) {
    throw new ArtifactToolError("invalid_compose_node", "compose nodes must be JSX elements or nodes with a string type");
  }
  if (isReactElement && typeof input.type === "function") {
    try {
      return composeNodeRecord(input.type(input.props ?? {}));
    } catch (error) {
      throw new ArtifactToolError("invalid_compose_component", `JSX function component failed: ${error.message}`);
    }
  }
  if (input.type === Symbol.for("react.fragment")) return composeNodeRecord(input.props?.children);
  const props = input.props ?? {};
  return [{ type: input.type, props, children: props.children ?? input.children }];
}

function composePadding(value = 0) {
  if (Number.isFinite(value)) return { left: value, right: value, top: value, bottom: value };
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const x = value.x ?? value.horizontal ?? 0;
    const y = value.y ?? value.vertical ?? 0;
    const padding = { left: value.left ?? x, right: value.right ?? x, top: value.top ?? y, bottom: value.bottom ?? y };
    if (Object.values(padding).every((side) => Number.isFinite(side) && side >= 0)) return padding;
  }
  throw new ArtifactToolError("invalid_compose_padding", "compose padding must be non-negative pixels");
}

function composeTextStyle(props, inherited = {}) {
  const style = {
    ...inherited,
    ...normalizeComposeTextStyle(props.textStyle),
    ...normalizeComposeTextStyle(props.style),
  };
  for (const key of [
    "fontSize", "fontFace", "typeface", "bold", "italic", "color", "fill", "outline",
    "align", "alignment", "valign", "verticalAlignment", "breakLine", "lineSpacing", "lineSpacingMultiple", "leading",
    "wrap", "autoFit", "insets", "underline", "charSpacing",
  ]) {
    if (props[key] !== undefined) style[key] = props[key];
  }
  if (style.typeface !== undefined) {
    style.fontFace ??= style.typeface;
    delete style.typeface;
  }
  if (style.alignment !== undefined) {
    style.align ??= style.alignment;
    delete style.alignment;
  }
  if (style.verticalAlignment !== undefined) {
    style.valign ??= style.verticalAlignment;
    delete style.verticalAlignment;
  }
  if (style.leading !== undefined) {
    style.lineSpacingMultiple ??= style.leading;
    delete style.leading;
  }
  const classes = String(props.className ?? "").split(/\s+/).filter(Boolean);
  const sizes = { "text-xs": 12, "text-sm": 14, "text-base": 16, "text-lg": 18, "text-xl": 20, "text-2xl": 24, "text-3xl": 30, "text-4xl": 36, "text-5xl": 48, "text-6xl": 60 };
  const weights = { "font-normal": false, "font-medium": false, "font-semibold": true, "font-bold": true, "font-extrabold": true };
  for (const token of classes) {
    if (token.startsWith("text-") && !style.color) {
      const colorToken = token.slice(5);
      if (sizes[token] !== undefined) style.fontSize ??= sizes[token];
      else if (presentationColorTokens[colorToken] || ["white", "black"].includes(colorToken)) style.color = colorToken;
    }
    if (weights[token] !== undefined) style.bold ??= weights[token];
    if (token === "italic") style.italic ??= true;
    if (token === "not-italic") style.italic ??= false;
    if (token.startsWith("leading-")) {
      const leading = { "leading-none": 1, "leading-tight": 1.25, "leading-snug": 1.375, "leading-normal": 1.5, "leading-relaxed": 1.625, "leading-loose": 2 }[token];
      if (leading !== undefined) style.lineSpacingMultiple ??= leading;
    }
    if (token.startsWith("font-") && !weights[token]) style.fontFace ??= token.slice(5);
    if (token.startsWith("bg-")) style.fill ??= token.slice(3);
    if (token.startsWith("rounded-")) style.borderRadius ??= token;
    if (token.startsWith("shadow")) style.shadow ??= token;
  }
  if (props.fill !== undefined) style.fill = props.fill;
  if (props.line !== undefined) style.line = props.line;
  if (props.borderRadius !== undefined) style.borderRadius = props.borderRadius;
  if (props.shadow !== undefined) style.shadow = props.shadow;
  return style;
}

function parseComposeTextStyle(value) {
  if (typeof value !== "string") return {};
  const result = {};
  if (!value.includes(":") && !value.includes(";")) return value.trim() ? { styleName: value.trim() } : result;
  for (const declaration of value.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 0) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const content = declaration.slice(separator + 1).trim();
    if (!content) continue;
    if (property === "font") {
      const font = /^(?:(italic|oblique)\s+)?(?:(\d{3,}|normal|bold)\s+)?(?:(italic|oblique)\s+)?(\d+(?:\.\d+)?)px(?:\s*\/\s*(\d+(?:\.\d+)?))?\s+(.+)$/i.exec(content);
      if (font) {
        const weight = font[2];
        if (weight) result.bold = weight.toLowerCase() === "bold" || (weight !== "normal" && Number(weight) >= 600);
        if (font[1] || font[3]) result.italic = true;
        result.fontSize = Number(font[4]);
        if (font[5]) result.breakLine = Number(font[5]);
        result.fontFace = font[6].split(",")[0].trim().replace(/^['"]|['"]$/g, "");
      }
    } else if (["font-size", "size"].includes(property) && /^\d+(?:\.\d+)?px$/i.test(content)) result.fontSize = Number.parseFloat(content);
    else if (["font-family", "family", "typeface"].includes(property)) result.fontFace = content.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
    else if (["font-weight", "weight"].includes(property)) result.bold = content.toLowerCase() === "bold" || (content.toLowerCase() !== "normal" && Number(content) >= 600);
    else if (["font-style", "italic"].includes(property)) result.italic = !["normal", "false", "0"].includes(content.toLowerCase());
    else if (["color", "fill"].includes(property)) result.color = content;
    else if (["line-height", "leading"].includes(property) && Number.isFinite(Number(content))) result.lineSpacingMultiple = Number(content);
    else if (["text-align", "align", "alignment"].includes(property) && ["left", "center", "right", "justify"].includes(content)) result.align = content;
    else if (["vertical-align", "valign"].includes(property) && ["top", "middle", "bottom"].includes(content)) result.valign = content;
    else if (property === "wrap" && ["square", "none"].includes(content)) result.wrap = content;
    else if (["auto-fit", "autofit"].includes(property)) {
      const aliases = { shrink: "shrinkText", resize: "resizeShapeToFitText", "resize-shape": "resizeShapeToFitText" };
      result.autoFit = aliases[content] ?? content;
    } else if (property === "underline") result.underline = ["none", "false", "0"].includes(content.toLowerCase()) ? false : content;
    else if (["inset", "insets", "padding"].includes(property)) result.insets = parseComposeInsets(content);
  }
  return result;
}

function normalizeComposeTextStyle(value) {
  if (typeof value === "string") return parseComposeTextStyle(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...value };
}

function parseComposeInsets(value) {
  const tokens = value.trim().split(/\s+/).map((token) => {
    const match = /^(-?\d+(?:\.\d+)?)(?:px)?$/i.exec(token);
    return match ? Number(match[1]) : Number.NaN;
  });
  if (tokens.length < 1 || tokens.length > 4 || tokens.some((item) => !Number.isFinite(item) || item < 0)) return undefined;
  if (tokens.length === 1) return tokens[0];
  const [top, right = top, bottom = top, left = right] = tokens;
  return { top, right, bottom, left };
}

function composeTextContent(input, inheritedStyle = {}) {
  const runs = [];
  const rawText = (value) => {
    if (value === null || value === undefined || typeof value === "boolean") return "";
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (Array.isArray(value)) return value.map(rawText).join("");
    if (typeof value === "object") return rawText(value.props?.children ?? value.children);
    return "";
  };
  const visit = (value, style) => {
    const records = composeNodeRecord(value);
    for (const record of records) {
      if (record.type === "run") {
        const nextStyle = composeTextStyle(record.props, style);
        const text = rawText(record.children);
        runs.push({ run: text, style: nextStyle, ...(record.props.link ? { link: record.props.link } : {}) });
      } else if (record.type === "paragraph") {
        visit(record.children, composeTextStyle(record.props, style));
      } else if (record.children !== undefined) visit(record.children, style);
    }
  };
  const hasRun = (value) => {
    if (Array.isArray(value)) return value.some(hasRun);
    if (!value || typeof value !== "object") return false;
    const type = value.type;
    return type === "run" || hasRun(value.props?.children ?? value.children);
  };
  if (!hasRun(input)) return rawText(input);
  visit(input, inheritedStyle);
  return runs;
}

function composeMeasure(node, axis, crossSize) {
  const props = node.props ?? {};
  const explicit = props[axis === "x" ? "width" : "height"];
  if (Number.isFinite(explicit)) return explicit;
  if (explicit === "hug") {
    const text = typeof node.children === "string" ? node.children : "";
    const style = composeTextStyle(props);
    return axis === "x" ? Math.min(crossSize, Math.max(24, text.length * Number(style.fontSize ?? 16) * 0.58)) : Math.max(24, Number(style.fontSize ?? 16) * 1.4);
  }
  if (explicit === "fill") return undefined;
  return axis === "x" ? crossSize : Math.max(36, Number(composeTextStyle(props).fontSize ?? 16) * 1.5);
}

function composeChildren(slide, childInput, frame, flow, inheritedStyle, options) {
  const children = composeNodeRecord(childInput);
  if (children.length === 0) return [];
  const horizontal = flow === "row";
  const padding = composePadding(frame.padding ?? 0);
  const gap = Number(frame.gap ?? 0);
  const mainAvailable = horizontal ? frame.width - padding.left - padding.right : frame.height - padding.top - padding.bottom;
  const crossAvailable = horizontal ? frame.height - padding.top - padding.bottom : frame.width - padding.left - padding.right;
  const mainAxisName = horizontal ? "x" : "y";
  const fixedSizes = children.map((child) => composeMeasure(child, mainAxisName, crossAvailable));
  const fillCount = fixedSizes.filter((size) => size === undefined).length;
  const remainder = Math.max(0, mainAvailable - gap * (children.length - 1) - fixedSizes.filter(Number.isFinite).reduce((sum, size) => sum + size, 0));
  const sizes = fixedSizes.map((size) => size ?? (fillCount ? remainder / fillCount : 0));
  const align = frame.align ?? "start";
  const justify = frame.justify ?? "start";
  const used = sizes.reduce((sum, size) => sum + size, 0) + gap * (children.length - 1);
  const extraGap = justify === "between" && children.length > 1 ? Math.max(0, (mainAvailable - used) / (children.length - 1)) : 0;
  let cursor = (horizontal ? frame.left + padding.left : frame.top + padding.top) + (justify === "center" ? (mainAvailable - used) / 2 : justify === "end" ? mainAvailable - used : 0);
  const result = [];
  children.forEach((child, index) => {
    const childMain = sizes[index];
    const childCrossProp = child.props?.[horizontal ? "height" : "width"];
    let childCross = Number.isFinite(childCrossProp) ? childCrossProp : (childCrossProp === "hug" ? composeMeasure(child, horizontal ? "y" : "x", crossAvailable) : crossAvailable);
    if (childCrossProp === "hug") childCross = composeMeasure(child, horizontal ? "y" : "x", crossAvailable);
    const crossOffset = align === "center" ? (crossAvailable - childCross) / 2 : align === "end" ? crossAvailable - childCross : 0;
    const childFrame = horizontal
      ? { left: cursor, top: frame.top + padding.top + crossOffset, width: childMain, height: childCross }
      : { left: frame.left + padding.left + crossOffset, top: cursor, width: childCross, height: childMain };
    result.push(...materializeComposeNode(slide, child, childFrame, options, inheritedStyle));
    cursor += childMain + gap + extraGap;
  });
  return result;
}

function composeGridTrackSizes(trackInput, count, available, gap) {
  const tracks = Array.isArray(trackInput) && trackInput.length > 0
    ? trackInput
    : Array.from({ length: count }, () => ({ mode: "fr", value: 1 }));
  if (tracks.length !== count) throw new ArtifactToolError("invalid_compose_grid", "grid track count must match its column or row count");
  const normalized = tracks.map((track) => {
    if (Number.isFinite(track)) return { mode: "fixed", value: track };
    if (!track || typeof track !== "object" || !["fr", "fixed"].includes(track.mode)
      || !Number.isFinite(track.value) || track.value <= 0) {
      throw new ArtifactToolError("invalid_compose_grid", "grid tracks must be positive fixed or fr track records");
    }
    return track;
  });
  const fixedTotal = normalized.filter((track) => track.mode === "fixed").reduce((sum, track) => sum + track.value, 0);
  const frTotal = normalized.filter((track) => track.mode === "fr").reduce((sum, track) => sum + track.value, 0);
  const remaining = Math.max(0, available - gap * Math.max(0, count - 1) - fixedTotal);
  return normalized.map((track) => track.mode === "fixed" ? track.value : (frTotal ? remaining * track.value / frTotal : 0));
}

function composeChartConfig(props, children) {
  const config = { ...props };
  delete config.chartType;
  delete config.type;
  const rawNodes = composeNodeRecord(children);
  const nodes = rawNodes.flatMap((node) => supportedChartTypes.has(node.type)
    ? [{ ...node, isChartFamily: true }, ...composeNodeRecord(node.children)]
    : [node]);
  const series = [];
  for (const node of nodes) {
    if (node.isChartFamily) {
      config.chartType ??= node.type;
      Object.assign(config, node.props);
    } else if (node.type === "series") {
      const item = { ...node.props };
      const children = composeNodeRecord(node.children);
      const points = children.filter((child) => child.type === "point").map((point) => {
        const value = { ...point.props };
        for (const child of composeNodeRecord(point.children)) {
          if (child.type === "data-label" || child.type === "data-labels") {
            value.dataLabels = { ...(value.dataLabels ?? {}), ...child.props };
          } else if (child.type === "marker") {
            value.marker = { ...(value.marker ?? {}), ...child.props };
          }
        }
        return value;
      });
      if (points.length) item.points = points;
      for (const child of children) {
        if (child.type === "marker") item.marker = { ...(item.marker ?? {}), ...child.props };
        else if (child.type === "data-label" || child.type === "data-labels") item.dataLabels = { ...(item.dataLabels ?? {}), ...child.props };
        else if (child.type === "error-bars") item.errorBars = { ...(item.errorBars ?? {}), ...child.props };
        else if (child.type === "trendline") {
          const trendline = { ...child.props };
          const label = composeNodeRecord(child.children).find((entry) => entry.type === "trendline-label");
          if (label) trendline.label = { ...(trendline.label ?? {}), ...label.props };
          item.trendlines = [...(item.trendlines ?? []), trendline];
        }
      }
      series.push(item);
    } else if (node.type === "legend") config.legend = { ...(config.legend ?? {}), ...node.props };
    else if (node.type === "data-labels" || node.type === "data-label") config.dataLabels = { ...(config.dataLabels ?? {}), ...node.props };
    else if (node.type === "x-axis") config.xAxis = { ...(config.xAxis ?? {}), ...node.props };
    else if (node.type === "y-axis") config.yAxis = { ...(config.yAxis ?? {}), ...node.props };
    else if (node.type === "axis") {
      const key = node.props.axis === "y" || node.props.id === "y" ? "yAxis" : "xAxis";
      config[key] = { ...(config[key] ?? {}), ...node.props };
    } else if (node.type === "major-gridlines" || node.type === "minor-gridlines") {
      const key = node.props.axis === "x" ? "xAxis" : "yAxis";
      const gridlineKey = node.type === "major-gridlines" ? "majorGridlines" : "minorGridlines";
      config[key] = { ...(config[key] ?? {}), [gridlineKey]: { ...(config[key]?.[gridlineKey] ?? {}), ...node.props } };
    } else if (node.type === "view-3d") config.view3D = { ...(config.view3D ?? {}), ...node.props };
    else if (node.type === "data-table") config.dataTable = { ...(config.dataTable ?? {}), ...node.props };
  }
  if (series.length) config.series = series;
  return { type: config.chartType ?? "bar", config };
}

function composeAlignedItemFrame(child, frame, alignItems = "stretch", justifyItems = "stretch") {
  if (!["start", "center", "end", "stretch"].includes(alignItems)
    || !["start", "center", "end", "stretch"].includes(justifyItems)) {
    throw new ArtifactToolError("invalid_compose_alignment", "grid and layers alignment must be start, center, end, or stretch");
  }
  const props = child.props ?? {};
  const width = Number.isFinite(props.width) ? props.width
    : props.width === "hug" ? composeMeasure(child, "x", frame.height)
      : justifyItems === "stretch" || props.width === "fill" ? frame.width
        : Math.min(frame.width, composeMeasure(child, "x", frame.height) ?? frame.width);
  const height = Number.isFinite(props.height) ? props.height
    : props.height === "hug" ? composeMeasure(child, "y", frame.width)
      : alignItems === "stretch" || props.height === "fill" ? frame.height
        : Math.min(frame.height, composeMeasure(child, "y", frame.width) ?? frame.height);
  const left = justifyItems === "center" ? frame.left + (frame.width - width) / 2
    : justifyItems === "end" ? frame.left + frame.width - width : frame.left;
  const top = alignItems === "center" ? frame.top + (frame.height - height) / 2
    : alignItems === "end" ? frame.top + frame.height - height : frame.top;
  return { left, top, width, height };
}

export function materializeComposeNode(slide, input, frame, options, inheritedStyle = {}) {
  const nodes = composeNodeRecord(input);
  const handles = [];
  for (const node of nodes) {
    const { type, props } = node;
    const style = composeTextStyle(props, inheritedStyle);
    const nodeFrame = {
      left: frame.left,
      top: frame.top,
      width: Number.isFinite(props.width) ? props.width : frame.width,
      height: Number.isFinite(props.height) ? props.height : frame.height,
    };
    if (type === "slide") {
      if (props.background !== undefined) slide.background.fill = props.background;
      handles.push(...materializeComposeNode(slide, node.children, nodeFrame, options, style));
    } else if (type === "background") {
      slide.background.fill = props.fill ?? props.ref ?? "none";
    } else if (type === "row" || type === "column") {
      handles.push(...composeChildren(slide, node.children, { ...nodeFrame, gap: props.gap ?? 0, align: props.align ?? "start", justify: props.justify ?? "start", padding: props.padding ?? 0 }, type, style, options));
    } else if (type === "grid") {
      const children = composeNodeRecord(node.children);
      const columnTracks = Array.isArray(props.columns) ? props.columns : undefined;
      const columns = columnTracks?.length ?? (Number.isInteger(props.columns) && props.columns > 0 ? props.columns : Math.max(1, Math.ceil(Math.sqrt(children.length))));
      const horizontalPadding = composePadding(props.padding ?? 0);
      const gapX = Number(props.columnGap ?? props.gap ?? 0);
      const gapY = Number(props.rowGap ?? props.gap ?? 0);
      const baseRows = Array.isArray(props.rows) ? props.rows : undefined;
      const estimatedRows = baseRows?.length ?? Math.max(1, Math.ceil(children.length / columns));
      const rowTracks = baseRows ?? (props.autoRows ? Array.from({ length: estimatedRows }, () => props.autoRows) : undefined);
      const widths = composeGridTrackSizes(columnTracks, columns, nodeFrame.width - horizontalPadding.left - horizontalPadding.right, gapX);
      const heights = composeGridTrackSizes(rowTracks, estimatedRows, nodeFrame.height - horizontalPadding.top - horizontalPadding.bottom, gapY);
      const placements = [];
      const occupied = [];
      const canPlace = (row, column, rowSpan, columnSpan) => {
        if (column + columnSpan > columns) return false;
        for (let y = row; y < row + rowSpan; y += 1) {
          for (let x = column; x < column + columnSpan; x += 1) if (occupied.some((cell) => cell.row === y && cell.column === x)) return false;
        }
        return true;
      };
      let cursor = 0;
      for (const child of children) {
        const rowSpan = child.props?.rowSpan ?? 1;
        const columnSpan = child.props?.columnSpan ?? 1;
        if (!Number.isInteger(rowSpan) || rowSpan < 1 || !Number.isInteger(columnSpan) || columnSpan < 1 || columnSpan > columns) {
          throw new ArtifactToolError("invalid_compose_grid", "grid rowSpan and columnSpan must be positive integers within the grid width");
        }
        let placement;
        while (!placement) {
          const row = Math.floor(cursor / columns);
          const column = cursor % columns;
          if (canPlace(row, column, rowSpan, columnSpan)) {
            placement = { row, column, rowSpan, columnSpan };
            for (let y = row; y < row + rowSpan; y += 1) for (let x = column; x < column + columnSpan; x += 1) occupied.push({ row: y, column: x });
          }
          cursor += 1;
          if (cursor > (children.length + rowSpan + columnSpan) * columns * 4) throw new ArtifactToolError("invalid_compose_grid", "grid items could not be placed in the requested tracks");
        }
        placements.push(placement);
      }
      const rowCount = Math.max(heights.length, ...placements.map((placement) => placement.row + placement.rowSpan));
      while (heights.length < rowCount) heights.push(heights.at(-1) ?? 0);
      for (const placement of placements) {
        const { row, column, rowSpan, columnSpan } = placement;
        const left = nodeFrame.left + horizontalPadding.left + widths.slice(0, column).reduce((sum, value) => sum + value + gapX, 0);
        const top = nodeFrame.top + horizontalPadding.top + heights.slice(0, row).reduce((sum, value) => sum + value + gapY, 0);
        const width = widths.slice(column, column + columnSpan).reduce((sum, value) => sum + value, 0) + gapX * (columnSpan - 1);
        const height = heights.slice(row, row + rowSpan).reduce((sum, value) => sum + value, 0) + gapY * (rowSpan - 1);
        const child = children[placements.indexOf(placement)];
        const cell = { left, top, width, height };
        const childFrame = composeAlignedItemFrame(child, cell, props.alignItems ?? "stretch", props.justifyItems ?? "stretch");
        handles.push(...materializeComposeNode(slide, child, childFrame, options, style));
      }
    } else if (type === "layers") {
      const children = composeNodeRecord(node.children);
      for (const child of children) {
        const childFrame = composeAlignedItemFrame(child, nodeFrame, props.alignItems ?? "stretch", props.justifyItems ?? "stretch");
        handles.push(...materializeComposeNode(slide, child, childFrame, options, style));
      }
    } else if (type === "box") {
      const box = slide.shapes.add({ geometry: "rect", name: props.name, position: nodeFrame, fill: style.fill ?? "none", line: style.line ?? { fill: "none", width: 0 }, borderRadius: style.borderRadius, shadow: style.shadow });
      handles.push(box);
      const padding = composePadding(props.padding ?? 0);
      const contentFrame = { left: nodeFrame.left + padding.left, top: nodeFrame.top + padding.top, width: nodeFrame.width - padding.left - padding.right, height: nodeFrame.height - padding.top - padding.bottom };
      handles.push(...materializeComposeNode(slide, node.children, contentFrame, options, style));
    } else if (type === "paragraph") {
      const text = composeTextContent(node.children, style);
      const shape = slide.shapes.add({ geometry: "textbox", name: props.name, position: nodeFrame, text, fill: style.fill ?? "none", line: style.line ?? { fill: "none", width: 0 }, textStyle: style });
      if (props.bulletCharacter !== undefined) shape.text.style = { ...shape.text.style, bulletCharacter: props.bulletCharacter, marginLeft: props.marginLeft, indent: props.indent, spaceBefore: props.spaceBefore, spaceAfter: props.spaceAfter };
      handles.push(shape);
    } else if (type === "shape" || type === "rule") {
      const geometry = type === "rule" ? "line" : props.geometry ?? "rect";
      const shape = slide.shapes.add({ geometry, name: props.name, position: nodeFrame, fill: type === "rule" ? "none" : style.fill ?? "none", line: props.line ?? (type === "rule" ? { fill: props.stroke ?? "#64748B", width: props.weight ?? 1 } : style.line ?? { fill: "none", width: 0 }), borderRadius: style.borderRadius, shadow: style.shadow });
      handles.push(shape);
    } else if (type === "image") {
      handles.push(slide.images.add({ ...props, src: props.src ?? props.path, position: nodeFrame }));
    } else if (type === "table") {
      handles.push(slide.tables.add({ ...props, position: nodeFrame }));
    } else if (type === "chart") {
      const chart = composeChartConfig(props, node.children);
      handles.push(slide.charts.add(chart.type, { ...chart.config, position: nodeFrame }));
    } else if (type === "fragment") {
      handles.push(...materializeComposeNode(slide, node.children, nodeFrame, options, style));
    } else {
      throw new ArtifactToolError("unsupported_compose_node", `unsupported presentation JSX node: ${String(type)}`);
    }
  }
  return handles;
}
