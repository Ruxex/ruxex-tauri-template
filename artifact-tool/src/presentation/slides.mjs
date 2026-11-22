import { ArtifactToolError } from "../a1-range.mjs";
import { materializeComposeNode } from "./composition.mjs";
import { normalizeConnectorOptions } from "./connectors.mjs";
import { supportedShapes, supportedChartTypes } from "./constants.mjs";
import { ShapeHandle, ImageHandle, ElementHandle } from "./elements.mjs";
import { normalizeShapeFill } from "./fills.mjs";
import { newPresentationId, registerElement } from "./identity.mjs";
import { slideLayoutRecord } from "./inspection.mjs";
import { TableCollection } from "./tables.mjs";
import { normalizeTextInput } from "./text.mjs";
import { validateRows, displayCell, mapPosition, normalizeCustomPaths, normalizeChartSeries } from "./values.mjs";

class SlidePlaceholderCollection {
  constructor(slide) { this.slide = slide; }
  get items() { return this.slide.objects.filter((object) => object.options?.placeholderType).map((object) => new ShapeHandle(this.slide, object)); }
  get editable() { return this.items; }
  get unfilled() { return this.items.filter((item) => !item.text.toString()); }
  get availableFromLayout() {
    const layout = this.slide.presentation.layouts.getItem(this.slide.layout, false);
    return (layout?.placeholders.items ?? []).filter((definition) => !this.slide.objects.some((object) => object.options?.placeholderType === definition.type && object.options?.placeholderIndex === definition.index));
  }
  getItem(typeOrName) {
    const object = this.slide.objects.find((item) => item.options?.placeholderType === typeOrName || item.options?.name === typeOrName);
    if (!object) throw new ArtifactToolError("invalid_placeholder", `slide placeholder not found: ${typeOrName}`);
    return new ShapeHandle(this.slide, object);
  }
  addFromLayout() {
    const layout = this.slide.presentation.layouts.getItem(this.slide.layout, false);
    for (const item of this.availableFromLayout) {
      const options = {
        ...item.style,
        position: item.position,
        name: item.name ?? item.type,
        placeholderType: item.type,
        placeholderIndex: item.index,
      };
      this.slide.shapes.add({ geometry: item.geometry, text: item.text, ...options });
    }
    return this.items;
  }
}

export class Slide {
  constructor(presentation, options = {}) {
    this.presentation = presentation;
    this.id = newPresentationId("sl");
    this.notesId = newPresentationId("nt");
    this.layout = options.layout ?? "wide";
    this.layoutId = options.layoutId ?? newPresentationId("ly");
    this.size = {
      width: options.width ?? presentation.slideSize.width,
      height: options.height ?? presentation.slideSize.height,
    };
    if (!Number.isFinite(this.size.width) || this.size.width <= 0 ||
      !Number.isFinite(this.size.height) || this.size.height <= 0) {
      throw new ArtifactToolError("invalid_slide_size", "slide width and height must be positive pixel dimensions");
    }
    this.objects = [];
    this.background = new SlideBackground();
    this.notes = "";
    this.shapes = new ShapeCollection(this);
    this.tables = new TableCollection(this);
    this.images = new ImageCollection(this);
    this.charts = new ChartCollection(this);
    this.placeholders = new SlidePlaceholderCollection(this);
    const layout = presentation.layouts.getItem(this.layout, false);
    if (layout) this.layoutId = layout.id;
  }

  setLayout(layout) {
    const name = typeof layout === "string" ? layout : layout?.name;
    if (typeof name !== "string" || name.trim() === "") throw new ArtifactToolError("invalid_layout", "slide layout must be a name or layout object");
    const definition = this.presentation.layouts.getItem(name, false);
    this.objects = this.objects.filter((object) => !object.options?.placeholderType);
    this.layout = name;
    if (definition) this.layoutId = definition.id;
    this.placeholders.addFromLayout();
    return this;
  }

  compose(tree, options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) throw new ArtifactToolError("invalid_compose_options", "compose options must be an object");
    const frame = options.frame ?? { left: 0, top: 0, width: this.size.width, height: this.size.height };
    if (![frame.left, frame.top, frame.width, frame.height].every(Number.isFinite) || frame.width < 0 || frame.height < 0) {
      throw new ArtifactToolError("invalid_compose_frame", "compose frame must have finite non-negative bounds");
    }
    return materializeComposeNode(this, tree, frame, options);
  }

  autoLayout(shapes, options = {}) {
    if (!Array.isArray(shapes) || shapes.length === 0) {
      throw new ArtifactToolError("invalid_auto_layout", "autoLayout requires a non-empty array of shapes");
    }
    const models = shapes.map((shape) => {
      const model = typeof shape === "string" ? this.objects.find((item) => item.id === shape) : shape?.model;
      if (!model || !this.objects.includes(model) || !["shape", "text"].includes(model.kind)) {
        throw new ArtifactToolError("invalid_auto_layout_shape", "autoLayout shapes must belong to this slide");
      }
      return model;
    });
    const direction = options.direction ?? "horizontal";
    if (!["horizontal", "vertical"].includes(direction)) {
      throw new ArtifactToolError("invalid_auto_layout", "autoLayout direction must be horizontal or vertical");
    }
    const frameOption = options.frame ?? "slide";
    let frame;
    if (frameOption === "slide") {
      frame = { left: 0, top: 0, width: this.size.width, height: this.size.height };
    } else if (frameOption && typeof frameOption === "object" && !Array.isArray(frameOption)) {
      const frameModel = frameOption.model;
      frame = frameModel
        ? { left: frameModel.options.x, top: frameModel.options.y, width: frameModel.options.w, height: frameModel.options.h }
        : { left: frameOption.left, top: frameOption.top, width: frameOption.width, height: frameOption.height };
    }
    if (!frame || ![frame.left, frame.top, frame.width, frame.height].every(Number.isFinite) || frame.width < 0 || frame.height < 0) {
      throw new ArtifactToolError("invalid_auto_layout_frame", "autoLayout frame must have finite bounds");
    }
    const horizontalPadding = options.horizontalPadding ?? 0;
    const verticalPadding = options.verticalPadding ?? 0;
    if (![horizontalPadding, verticalPadding].every((value) => Number.isFinite(value) && value >= 0)) {
      throw new ArtifactToolError("invalid_auto_layout_padding", "autoLayout padding must be finite non-negative pixels");
    }
    const horizontal = direction === "horizontal";
    const mainStart = horizontal ? frame.left + horizontalPadding : frame.top + verticalPadding;
    const mainSize = (horizontal ? frame.width - 2 * horizontalPadding : frame.height - 2 * verticalPadding);
    const crossStart = horizontal ? frame.top + verticalPadding : frame.left + horizontalPadding;
    const crossSize = horizontal ? frame.height - 2 * verticalPadding : frame.width - 2 * horizontalPadding;
    if (mainSize < 0 || crossSize < 0) throw new ArtifactToolError("invalid_auto_layout_padding", "autoLayout padding exceeds the frame");
    const sizes = models.map((model) => ({ width: Number(model.options.w ?? 0), height: Number(model.options.h ?? 0) }));
    const mainValues = sizes.map((size) => horizontal ? size.width : size.height);
    const gapOption = options[horizontal ? "horizontalGap" : "verticalGap"] ?? 0;
    const gap = gapOption === "auto"
      ? (models.length > 1 ? Math.max(0, (mainSize - mainValues.reduce((sum, value) => sum + value, 0)) / (models.length - 1)) : 0)
      : gapOption;
    if (!Number.isFinite(gap) || gap < 0) throw new ArtifactToolError("invalid_auto_layout_gap", "autoLayout gap must be non-negative pixels or auto");
    const align = options.align ?? "center";
    const alignment = {
      topLeft: ["start", "start"], topCenter: ["center", "start"], topRight: ["end", "start"],
      left: ["start", "center"], center: ["center", "center"], right: ["end", "center"],
      bottomLeft: ["start", "end"], bottomCenter: ["center", "end"], bottomRight: ["end", "end"],
    }[align];
    if (!alignment) throw new ArtifactToolError("invalid_auto_layout_alignment", `unsupported autoLayout alignment: ${align}`);
    const [mainAlign, crossAlign] = alignment;
    const groupSize = mainValues.reduce((sum, value) => sum + value, 0) + gap * (models.length - 1);
    let cursor = mainStart + (mainAlign === "center" ? (mainSize - groupSize) / 2 : mainAlign === "end" ? mainSize - groupSize : 0);
    const result = models.map((model, index) => {
      const size = sizes[index];
      const crossItemSize = horizontal ? size.height : size.width;
      const crossPosition = crossStart + (crossAlign === "center" ? (crossSize - crossItemSize) / 2 : crossAlign === "end" ? crossSize - crossItemSize : 0);
      const position = horizontal
        ? { left: cursor, top: crossPosition, width: size.width, height: size.height }
        : { left: crossPosition, top: cursor, width: size.width, height: size.height };
      Object.assign(model.options, mapPosition({ position }));
      cursor += mainValues[index] + gap;
      return position;
    });
    return result;
  }

  addText(text, options = {}) {
    const normalized = normalizeTextInput(text);
    const merged = { ...options };
    if (normalized.style) {
      merged.textStyle = typeof normalized.style === "string"
        ? { ...(merged.textStyle ?? {}), styleName: normalized.style }
        : { ...(merged.textStyle ?? {}), ...normalized.style };
    }
    registerElement(this, {
      kind: "text",
      text: normalized.text,
      ...(normalized.runs ? { textRuns: normalized.runs } : {}),
      ...(normalized.paragraphs ? { textParagraphs: normalized.paragraphs } : {}),
      options: merged,
    }, "sh");
    return this;
  }

  addTable(rows, options = {}) {
    validateRows(rows);
    registerElement(
      this,
      {
        kind: "table",
        rows: rows.map((row) => row.map(displayCell)),
        cellOptions: rows.map((row) => row.map(() => ({}))),
        options: { ...options },
      },
      "tb",
    );
    return this;
  }

  addShape(shape, options = {}) {
    if (!supportedShapes.has(shape)) {
      throw new ArtifactToolError("unsupported_shape", `unsupported presentation shape: ${shape}`);
    }
    options = {
      ...options,
      ...(options.fill !== undefined ? { fill: normalizeShapeFill(options.fill) } : {}),
      ...(options.line?.fill !== undefined ? { line: { ...options.line, fill: normalizeShapeFill(options.line.fill) } } : {}),
    };
    if (shape === "custom") options = { ...options, customPaths: normalizeCustomPaths(options.customPaths) };
    registerElement(this, { kind: "shape", shape, options: { ...options } }, "sh");
    return this;
  }

  addNotes(notes) {
    if (typeof notes !== "string") {
      throw new ArtifactToolError("invalid_notes", "slide notes must be a string");
    }
    this.notes = notes;
    return this;
  }

  async export(options = {}) {
    if (options.format !== "layout") {
      throw new ArtifactToolError("unsupported_export_format", "slide export currently supports only layout JSON");
    }
    const layout = slideLayoutRecord(this.presentation, this, options.detail);
    return new Blob([JSON.stringify(layout, null, 2)], { type: "application/json" });
  }
}

class SlideBackground {
  constructor(fill = "none") { this.fill = fill; }
  get fill() { return this._fill; }
  set fill(value) { this._fill = normalizeShapeFill(value) ?? "none"; }
}

class ShapeCollection {
  constructor(slide) {
    this.slide = slide;
  }

  getConnectionSiteIndex(shape, side) {
    const model = typeof shape === "string" ? this.slide.objects.find((item) => item.id === shape) : shape?.model;
    if (!model || !this.slide.objects.includes(model) || !["shape", "text"].includes(model.kind)) {
      throw new ArtifactToolError("invalid_connector_endpoint", "connection site lookup requires a shape on the same slide");
    }
    const index = { top: 0, right: 1, bottom: 2, left: 3 }[side];
    if (index === undefined) throw new ArtifactToolError("invalid_connector", "connection side must be top, right, bottom, or left");
    return index;
  }

  add(config = {}) {
    const { geometry, text, ...options } = config;
    if (geometry === "connector") {
      const { from, to, ...connectorOptions } = options;
      if (from !== undefined || to !== undefined) return this.connect(from, to, { ...connectorOptions, kind: connectorOptions.kind ?? "straight" });
      this.slide.addShape("line", { ...mapPosition(connectorOptions), line: connectorOptions.line ?? { fill: "#64748B", width: 2 }, connector: normalizeConnectorOptions(connectorOptions, "straight") });
      const model = this.slide.objects.pop();
      this.slide.objects.unshift(model);
      return new ShapeHandle(this.slide, model);
    }
    const mappedOptions = mapPosition(options);
    if (geometry === "textbox") {
      this.slide.addText(text ?? "", mappedOptions);
      return new ShapeHandle(this.slide, this.slide.objects.at(-1));
    }
    if (supportedShapes.has(geometry)) {
      this.slide.addShape(geometry, mappedOptions);
      const model = this.slide.objects.at(-1);
      if (text !== undefined) {
        const normalized = normalizeTextInput(text);
        model.text = normalized.text;
        if (normalized.runs) model.textRuns = normalized.runs;
        else delete model.textRuns;
        if (normalized.paragraphs) model.textParagraphs = normalized.paragraphs;
        else delete model.textParagraphs;
        if (normalized.style) model.options.textStyle = typeof normalized.style === "string"
          ? { styleName: normalized.style }
          : { ...normalized.style };
      }
      return new ShapeHandle(this.slide, model);
    }
    throw new ArtifactToolError(
      "unsupported_shape",
      `unsupported presentation shape: ${geometry}`,
    );
  }

  connect(from, to, options = {}) {
    const resolve = (target) => {
      const model = typeof target === "string"
        ? this.slide.objects.find((item) => item.id === target)
        : target?.model;
      if (!model || !this.slide.objects.includes(model) || model.kind !== "shape" && model.kind !== "text") {
        throw new ArtifactToolError("invalid_connector_endpoint", "connector endpoints must be shapes on the same slide");
      }
      return model;
    };
    const fromModel = from === undefined || from === null ? undefined : resolve(from);
    const toModel = to === undefined || to === null ? undefined : resolve(to);
    if (!fromModel && !toModel) throw new ArtifactToolError("invalid_connector_endpoint", "connect requires at least one attached shape");
    if (fromModel && toModel && fromModel === toModel) throw new ArtifactToolError("invalid_connector_endpoint", "a connector must connect two different shapes");
    const supportedKinds = new Set(["straight", "elbow", "elbow2", "elbow3", "elbow4", "elbow5", "curved"]);
    const kind = options.kind ?? "elbow";
    if (!supportedKinds.has(kind)) throw new ArtifactToolError("invalid_connector", `unsupported connector kind: ${kind}`);
    for (const [key, value] of [["fromIdx", options.fromIdx], ["toIdx", options.toIdx]]) {
      if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 3)) {
        throw new ArtifactToolError("invalid_connector", `${key} must be a non-negative connection-site index`);
      }
    }
    const center = (shape) => shape ? ({
      x: (shape.options.x ?? 0) + (shape.options.w ?? 0) / 2,
      y: (shape.options.y ?? 0) + (shape.options.h ?? 0) / 2,
    }) : undefined;
    const a = center(fromModel);
    const b = center(toModel);
    const fallback = { x: options.position?.left ?? 0, y: options.position?.top ?? 0, w: options.position?.width ?? 0, h: options.position?.height ?? 0 };
    const other = fromModel ? { x: fallback.x + fallback.w, y: fallback.y + fallback.h } : { x: fallback.x, y: fallback.y };
    const startCenter = a ?? other;
    const endCenter = b ?? other;
    const horizontal = Math.abs(endCenter.x - startCenter.x) >= Math.abs(endCenter.y - startCenter.y);
    const fromSide = options.fromSide ?? (fromModel && options.fromIdx === undefined ? (horizontal ? (endCenter.x >= startCenter.x ? "right" : "left") : (endCenter.y >= startCenter.y ? "bottom" : "top")) : undefined);
    const toSide = options.toSide ?? (toModel && options.toIdx === undefined ? (horizontal ? (endCenter.x >= startCenter.x ? "left" : "right") : (endCenter.y >= startCenter.y ? "top" : "bottom")) : undefined);
    if ((fromSide !== undefined && !["top", "right", "bottom", "left"].includes(fromSide)) ||
      (toSide !== undefined && !["top", "right", "bottom", "left"].includes(toSide))) {
      throw new ArtifactToolError("invalid_connector", "connector sides must be top, right, bottom, or left");
    }
    const connector = normalizeConnectorOptions(options, kind);
    if (fromModel) connector.fromId = fromModel.id;
    if (toModel) connector.toId = toModel.id;
    if (fromSide) connector.fromSide = fromSide;
    if (toSide) connector.toSide = toSide;
    const { line = { fill: "#64748B", width: 2 }, ...otherOptions } = options;
    this.slide.addShape("line", { ...mapPosition(otherOptions), line: structuredClone(line), connector });
    const model = this.slide.objects.pop();
    this.slide.objects.unshift(model);
    return new ShapeHandle(this.slide, model);
  }
}

class ImageCollection {
  constructor(slide) {
    this.slide = slide;
  }

  add(config = {}) {
    const { src: directSrc, path, dataUrl, svg, blob, contentType, altText, alt, prompt, hyperlink, ...options } = config;
    let src = directSrc ?? path ?? dataUrl;
    if (typeof svg === "string") src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    if (blob !== undefined) {
      const bytes = blob instanceof ArrayBuffer ? Buffer.from(blob) :
        ArrayBuffer.isView(blob) ? Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength) : null;
      if (!bytes || typeof contentType !== "string" || !contentType.startsWith("image/")) {
        throw new ArtifactToolError("invalid_image", "image blob requires bytes and an image contentType");
      }
      src = `data:${contentType};base64,${bytes.toString("base64")}`;
    }
    if (prompt !== undefined && typeof prompt !== "string") {
      throw new ArtifactToolError("invalid_image", "image prompt must be a string");
    }
    if ((typeof src !== "string" || src.trim() === "") && !(typeof prompt === "string" && prompt.trim() !== "")) {
      throw new ArtifactToolError("invalid_image", "presentation image requires a source or a non-empty prompt");
    }
    if (typeof src === "string" && /^https?:/i.test(src)) {
      throw new ArtifactToolError("invalid_image", "remote image URLs are not fetched; provide local bytes or a local path");
    }
    if (hyperlink !== undefined && (!hyperlink || typeof hyperlink.uri !== "string")) {
      throw new ArtifactToolError("invalid_image_link", "image hyperlink requires a uri");
    }
    const image = {
      kind: "image",
      ...(typeof src === "string" && src.trim() !== "" ? { src } : {}),
      altText: typeof altText === "string" ? altText : typeof alt === "string" ? alt : "",
      ...(typeof prompt === "string" ? { prompt } : {}),
      ...(hyperlink ? { hyperlink: { ...hyperlink } } : {}),
      options: mapPosition(options),
    };
    registerElement(this.slide, image, "im");
    return new ImageHandle(this.slide, image);
  }
}

class ChartCollection {
  constructor(slide) {
    this.slide = slide;
  }

  add(typeOrConfig = {}, configOptions = {}) {
    const config = typeof typeOrConfig === "string" ? { ...configOptions, type: typeOrConfig } : typeOrConfig;
    const { type, series, categories, ...chartOptions } = config;
    if (!supportedChartTypes.has(type)) {
      throw new ArtifactToolError("unsupported_chart", `unsupported presentation chart type: ${type}`);
    }
    const chart = {
      kind: "chart",
      type,
      series: normalizeChartSeries(series, categories ?? []),
      options: mapPosition({ ...chartOptions, ...(categories ? { categories: [...categories] } : {}) }),
    };
    registerElement(this.slide, chart, "ch");
    return new ElementHandle(this.slide, chart);
  }
}

function createSlide(presentation, options = {}) {
  if (presentation.shallowImport) {
    throw new ArtifactToolError(
      "unsupported_operation",
      "shallow PPTX imports cannot be edited until slide content is parsed",
    );
  }
  const slide = new Slide(presentation, options);
  presentation.slides.items.push(slide);
  return slide;
}

export class SlideCollection {
  constructor(presentation) {
    this.presentation = presentation;
    this.items = [];
  }

  add(options = {}) {
    const slide = createSlide(this.presentation, options);
    slide.placeholders.addFromLayout();
    if (options.background?.fill !== undefined) slide.background.fill = options.background.fill;
    return slide;
  }

  getItem(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.items.length) {
      throw new ArtifactToolError("invalid_slide_index", `slide index is out of range: ${index}`);
    }
    return this.items[index];
  }

  insert(options = {}) {
    const { after, ...slideOptions } = options;
    const slide = new Slide(this.presentation, slideOptions);
    slide.placeholders.addFromLayout();
    if (slideOptions.background?.fill !== undefined) slide.background.fill = slideOptions.background.fill;
    let index = this.items.length;
    if (after !== undefined && after !== null) {
      const afterIndex = Number.isInteger(after)
        ? after
        : this.items.findIndex((item) => item === after || item.id === after);
      if (afterIndex < 0 || afterIndex >= this.items.length) {
        throw new ArtifactToolError("invalid_slide_index", `unknown slide position: ${after}`);
      }
      index = afterIndex + 1;
    }
    this.items.splice(index, 0, slide);
    return { slide, index };
  }

  delete(selection) {
    const ids = Array.isArray(selection) ? selection : [selection];
    if (!ids.length || ids.some((id) => typeof id !== "string")) {
      throw new ArtifactToolError("invalid_presentation_id", "slide deletion requires one or more slide IDs");
    }
    const indices = ids.map((id) => this.items.findIndex((slide) => slide.id === id));
    if (indices.some((index) => index < 0)) {
      throw new ArtifactToolError("invalid_presentation_id", "one or more slide IDs are unknown");
    }
    for (const index of [...new Set(indices)].sort((a, b) => b - a)) this.items.splice(index, 1);
  }

  keep(selection) {
    const ids = Array.isArray(selection) ? selection : [selection];
    if (ids.some((id) => !(Number.isInteger(id) && id >= 0 && id < this.items.length) &&
      !(typeof id === "string" && this.items.some((slide) => slide.id === id)))) {
      throw new ArtifactToolError("invalid_presentation_id", "slide keep requires valid slide indexes or IDs");
    }
    const wanted = new Set(ids.map((id) => Number.isInteger(id) ? this.items[id]?.id : id));
    this.items = this.items.filter((slide) => wanted.has(slide.id));
  }

  addCopy(copy) {
    if (!(copy instanceof Slide) || copy.presentation !== this.presentation) {
      throw new ArtifactToolError("invalid_slide_copy", "addCopy requires a Slide from this presentation");
    }
    const slide = new Slide(this.presentation, {
      layout: copy.layout,
      layoutId: copy.layoutId,
      width: copy.size.width,
      height: copy.size.height,
    });
    slide.background.fill = copy.background.fill;
    slide.notes = copy.notes;
    for (const object of copy.objects) {
      const clone = structuredClone(object);
      delete clone.id;
      registerElement(slide, clone, object.id.split("/")[0]);
    }
    this.items.push(slide);
    return slide;
  }

  reorder(ids) {
    if (!Array.isArray(ids) || ids.length !== this.items.length || new Set(ids).size !== ids.length) {
      throw new ArtifactToolError("invalid_slide_order", "reorder requires each slide ID exactly once");
    }
    const byId = new Map(this.items.map((slide) => [slide.id, slide]));
    if (ids.some((id) => !byId.has(id))) {
      throw new ArtifactToolError("invalid_slide_order", "reorder contains an unknown slide ID");
    }
    this.items = ids.map((id) => byId.get(id));
  }

  get length() {
    return this.items.length;
  }

  [Symbol.iterator]() {
    return this.items[Symbol.iterator]();
  }
}
