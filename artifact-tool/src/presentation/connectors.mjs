import { ArtifactToolError } from "../a1-range.mjs";

export function connectorPosition(slide, model) {
  const connector = model.options.connector;
  if (!connector) return {};
  const from = slide.objects.find((item) => item.id === connector.fromId);
  const to = slide.objects.find((item) => item.id === connector.toId);
  const position = { x: model.options.x ?? 0, y: model.options.y ?? 0, w: model.options.w ?? 0, h: model.options.h ?? 0 };
  if (!from && !to) return position;
  const anchor = (shape, side, index) => {
    const { x = 0, y = 0, w = 0, h = 0 } = shape.options;
    side ??= ["top", "right", "bottom", "left"][index];
    if (side === "top") return { x: x + w / 2, y };
    if (side === "bottom") return { x: x + w / 2, y: y + h };
    if (side === "left") return { x, y: y + h / 2 };
    return { x: x + w, y: y + h / 2 };
  };
  const start = from ? anchor(from, connector.fromIdx === undefined ? connector.fromSide ?? "right" : undefined, connector.fromIdx)
    : { x: position.x, y: position.y };
  const end = to ? anchor(to, connector.toIdx === undefined ? connector.toSide ?? "left" : undefined, connector.toIdx)
    : { x: position.x + position.w, y: position.y + position.h };
  return { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
}

export function normalizeConnectorOptions(options = {}, defaultKind = "straight") {
  const supportedKinds = new Set(["straight", "elbow", "elbow2", "elbow3", "elbow4", "elbow5", "curved"]);
  const kind = options.kind ?? defaultKind;
  if (!supportedKinds.has(kind)) throw new ArtifactToolError("invalid_connector", `unsupported connector kind: ${kind}`);
  for (const key of ["fromIdx", "toIdx"]) {
    if (options[key] !== undefined && (!Number.isInteger(options[key]) || options[key] < 0)) throw new ArtifactToolError("invalid_connector", `${key} must be a non-negative connection-site index`);
  }
  if (options.cap !== undefined && !["flat", "round", "square"].includes(options.cap)) throw new ArtifactToolError("invalid_connector", "connector cap must be flat, round, or square");
  if (options.join !== undefined && !["round", "bevel", "miter"].includes(options.join)) throw new ArtifactToolError("invalid_connector", "connector join must be round, bevel, or miter");
  return {
    kind,
    ...(options.fromIdx !== undefined ? { fromIdx: options.fromIdx } : {}),
    ...(options.toIdx !== undefined ? { toIdx: options.toIdx } : {}),
    ...(options.head ? { head: structuredClone(options.head) } : {}),
    ...(options.tail ? { tail: structuredClone(options.tail) } : {}),
    ...(options.cap ? { cap: options.cap } : {}),
    ...(options.join ? { join: options.join } : {}),
  };
}

export function connectorRoute(slide, model) {
  const options = model.options.connector;
  const bounds = connectorPosition(slide, model);
  if (bounds.x === undefined) return [];
  const start = { x: bounds.x, y: bounds.y };
  const end = { x: bounds.x + bounds.w, y: bounds.y + bounds.h };
  const kind = options.kind ?? "straight";
  if (kind === "straight") return [start, end];
  if (kind === "curved") {
    const curve = Math.max(36, Math.abs(end.x - start.x) / 3, Math.abs(end.y - start.y) / 3);
    const horizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
    return [start, {
      x: start.x + (horizontal ? Math.sign(end.x - start.x) * curve : 0),
      y: start.y + (horizontal ? 0 : Math.sign(end.y - start.y) * curve),
    }, {
      x: end.x - (horizontal ? Math.sign(end.x - start.x) * curve : 0),
      y: end.y - (horizontal ? 0 : Math.sign(end.y - start.y) * curve),
    }, end];
  }
  const horizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  return horizontal
    ? [start, { x: (start.x + end.x) / 2, y: start.y }, { x: (start.x + end.x) / 2, y: end.y }, end]
    : [start, { x: start.x, y: (start.y + end.y) / 2 }, { x: end.x, y: (start.y + end.y) / 2 }, end];
}

export function resolveConnectorTarget(slide, target) {
  const model = typeof target === "string" ? slide.objects.find((item) => item.id === target) : target?.model;
  if (!model || !slide.objects.includes(model) || !["shape", "text"].includes(model.kind)) {
    throw new ArtifactToolError("invalid_connector_endpoint", "connector endpoint must be a shape on the same slide");
  }
  return model;
}
