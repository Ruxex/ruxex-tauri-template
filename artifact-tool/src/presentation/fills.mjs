import { ArtifactToolError } from "../a1-range.mjs";
import { normalizeColorConfig } from "./colors.mjs";

export function normalizeShapeFill(value) {
  if (typeof value === "string") return parseGradientFillString(value) ?? value;
  if (value === undefined) return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ArtifactToolError("invalid_fill", "shape fill must be a color, a supported fill object, or none");
  }
  if (value.type === "none") return "none";
  if (value.type === "solid") {
    const color = normalizeColorConfig(value.color);
    let pattern;
    if (value.pattern !== undefined) {
      const patternType = typeof value.pattern === "string" ? value.pattern : value.pattern?.type;
      if (typeof patternType !== "string" || !patternType.trim()) throw new ArtifactToolError("invalid_fill", "pattern fill requires a pattern type");
      pattern = { type: patternType, ...(value.pattern.color !== undefined ? { color: normalizeColorConfig(value.pattern.color) } : {}) };
    }
    return { type: "solid", color, ...(pattern ? { pattern } : {}) };
  }
  if (value.type === "image") {
    if (typeof value.imageReference?.id !== "string" || !value.imageReference.id) throw new ArtifactToolError("invalid_fill", "image fill requires imageReference.id");
    for (const rectName of ["srcRect", "fillRect", "stretchFillRect"]) {
      if (value[rectName] !== undefined && (!value[rectName] || typeof value[rectName] !== "object" || Array.isArray(value[rectName]) || Object.values(value[rectName]).some((entry) => !Number.isFinite(entry)))) {
        throw new ArtifactToolError("invalid_fill", `${rectName} must contain finite numeric edge offsets`);
      }
    }
    if (value.alphaModFix !== undefined && (!Number.isFinite(value.alphaModFix) || value.alphaModFix < 0 || value.alphaModFix > 100000)) throw new ArtifactToolError("invalid_fill", "image fill alphaModFix must be from 0 to 100000");
    return structuredClone(value);
  }
  if (value.type !== "gradient" || !Array.isArray(value.stops) || value.stops.length < 2) {
    throw new ArtifactToolError("invalid_fill", "gradient fill requires at least two stops");
  }
  const gradientKind = value.gradientKind ?? "linear";
  if (gradientKind !== "linear" && gradientKind !== "path") throw new ArtifactToolError("invalid_fill", "gradientKind must be linear or path");
  if (value.angleDeg !== undefined && !Number.isFinite(value.angleDeg)) throw new ArtifactToolError("invalid_fill", "gradient angleDeg must be finite");
  if (value.pathType !== undefined && !["circle", "rect", "shape"].includes(value.pathType)) throw new ArtifactToolError("invalid_fill", "pathType must be circle, rect, or shape");
  if (value.fillRect !== undefined && (!value.fillRect || typeof value.fillRect !== "object" || Array.isArray(value.fillRect) || Object.values(value.fillRect).some((entry) => !Number.isFinite(entry)))) throw new ArtifactToolError("invalid_fill", "gradient fillRect must contain finite edge offsets");
  const stops = value.stops.map((stop) => {
    if (!Number.isFinite(stop?.offset) || stop.offset < 0 || stop.offset > (value.offsetScale === 1 ? 1 : 100000)) throw new ArtifactToolError("invalid_fill", "gradient stops require an offset and color");
    return { offset: value.offsetScale === 1 ? stop.offset * 100000 : stop.offset, color: normalizeColorConfig(stop.color) };
  });
  return { type: "gradient", gradientKind, ...(value.angleDeg !== undefined ? { angleDeg: value.angleDeg } : {}), ...(value.pathType ? { pathType: value.pathType } : {}), ...(value.fillRect ? { fillRect: structuredClone(value.fillRect) } : {}), stops };
}

function parseGradientFillString(value) {
  const match = /^(linear|radial)\((.*)\)$/i.exec(value.trim());
  if (!match) return undefined;
  const parts = splitTopLevelCommaList(match[2]);
  let angleDeg;
  if (match[1].toLowerCase() === "linear" && /^-?\d+(?:\.\d+)?deg$/i.test(parts[0] ?? "")) angleDeg = Number.parseFloat(parts.shift());
  const stops = parts.map((part) => {
    const stop = /^(.*)\s+([+-]?\d+(?:\.\d+)?)%$/.exec(part);
    const color = (stop ? stop[1] : part).trim();
    const offset = stop ? Number(stop[2]) * 1000 : undefined;
    if (!color || (offset !== undefined && (offset < 0 || offset > 100000))) throw new ArtifactToolError("invalid_fill", `invalid gradient stop: ${part}`);
    return { color, offset };
  });
  if (stops.length < 2) throw new ArtifactToolError("invalid_fill", "gradient strings require at least two color stops");
  if (stops[0].offset === undefined) stops[0].offset = 0;
  if (stops.at(-1).offset === undefined) stops.at(-1).offset = 100000;
  for (let index = 0; index < stops.length;) {
    if (stops[index].offset !== undefined) { index += 1; continue; }
    const first = index - 1;
    let last = index;
    while (last < stops.length && stops[last].offset === undefined) last += 1;
    const from = stops[first].offset;
    const to = stops[last].offset;
    const steps = last - first;
    for (let offsetIndex = index; offsetIndex < last; offsetIndex += 1) {
      stops[offsetIndex].offset = from + (to - from) * (offsetIndex - first) / steps;
    }
    index = last + 1;
  }
  return normalizeShapeFill({ type: "gradient", gradientKind: match[1].toLowerCase() === "radial" ? "path" : "linear", ...(angleDeg !== undefined ? { angleDeg } : {}), stops });
}

function splitTopLevelCommaList(value) {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === "," && depth === 0) {
      const item = value.slice(start, index).trim();
      if (!item) throw new ArtifactToolError("invalid_fill", "gradient strings cannot contain an empty stop");
      items.push(item);
      start = index + 1;
    }
    if (depth < 0) throw new ArtifactToolError("invalid_fill", "gradient string contains an unmatched parenthesis");
  }
  if (depth !== 0) throw new ArtifactToolError("invalid_fill", "gradient string contains an unmatched parenthesis");
  const tail = value.slice(start).trim();
  if (!tail) throw new ArtifactToolError("invalid_fill", "gradient strings cannot contain an empty stop");
  items.push(tail);
  return items;
}
