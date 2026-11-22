import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { ArtifactToolError } from "../a1-range.mjs";
import { runEngine } from "../engine-client.mjs";
import { PresentationTheme } from "./colors.mjs";
import { CommentThreadHandle, PresentationComments } from "./comments.mjs";
import { supportedShapes } from "./constants.mjs";
import { ElementHandle, ShapeHandle, NotesHandle } from "./elements.mjs";
import { presentationTemplates, queryPresentationHelp } from "./help.mjs";
import { newPresentationId, registerElement } from "./identity.mjs";
import { slideLayoutRecord, queryInspection } from "./inspection.mjs";
import { exportPresentationPptxBytes } from "./pptx.mjs";
import { svgForSlide, renderBlob, resizeSvg } from "./rendering.mjs";
import { Slide, SlideCollection } from "./slides.mjs";
import { TableHandle } from "./tables.mjs";
import { mapPosition, normalizeCustomPaths } from "./values.mjs";
import { xmlEscape } from "./xml.mjs";

class LayoutPlaceholderCollection {
  constructor(layout) { this.layout = layout; }
  get items() { return this.layout._placeholders; }
  summary() {
    return this.items.map(({ type, index, geometry, position, text }) => ({
      type, index, geometry, position: { ...position }, hasText: Boolean(text),
    }));
  }
  add(config = {}) {
    const { type, index = 0, geometry = "textbox", position = {}, text = "", ...style } = config;
    if (typeof type !== "string" || type.trim() === "") throw new ArtifactToolError("invalid_placeholder", "layout placeholder requires a type");
    if (!Number.isInteger(index) || index < 0) throw new ArtifactToolError("invalid_placeholder", "layout placeholder index must be a non-negative integer");
    if (geometry !== "textbox" && !supportedShapes.has(geometry)) throw new ArtifactToolError("unsupported_shape", `unsupported placeholder geometry: ${geometry}`);
    if (geometry === "custom") style.customPaths = normalizeCustomPaths(style.customPaths);
    const placeholder = { type, index, geometry, position: mapPosition({ position }), text: String(text), style: structuredClone(style) };
    const previous = this.items.findIndex((item) => item.type === type && item.index === index);
    if (previous >= 0) this.items.splice(previous, 1, placeholder);
    else this.items.push(placeholder);
    return placeholder;
  }
}

class PresentationMasterHandle {
  constructor(presentation, model) {
    this.presentation = presentation;
    this.model = model;
    this.background = {};
    Object.defineProperty(this.background, "ref", {
      enumerable: true,
      get: () => model.background.ref,
      set: (value) => {
        if (typeof value !== "string" || !value.trim()) throw new ArtifactToolError("invalid_master_background", "master background ref must be a color or theme reference");
        model.background.ref = value;
      },
    });
  }
  get id() { return this.model.id; }
  get name() { return this.model.name; }
  get colorMap() { return structuredClone(this.model.colorMap); }
  setColorMap(config) {
    const keys = ["bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
    if (!config || typeof config !== "object" || Array.isArray(config) || Object.entries(config).some(([key, value]) => !keys.includes(key) || !keys.includes(value))) {
      throw new ArtifactToolError("invalid_master_color_map", "master color map must map supported theme color names to supported names");
    }
    this.model.colorMap = { ...this.model.colorMap, ...config };
    return this;
  }
}

class MasterCollection {
  constructor(presentation) { this.presentation = presentation; this._items = []; }
  add(name, options = {}) {
    if (typeof name !== "string" || !name.trim()) throw new ArtifactToolError("invalid_master", "master name must be a non-empty string");
    const existing = this._items.find((item) => item.id === options.id || item.name === name);
    if (existing) return new PresentationMasterHandle(this.presentation, existing);
    const model = {
      id: options.id ?? newPresentationId("ma"),
      name,
      colorMap: structuredClone(options.colorMap ?? {}),
      background: structuredClone(options.background ?? {}),
      objects: structuredClone(options.objects ?? []),
    };
    this._items.push(model);
    return new PresentationMasterHandle(this.presentation, model);
  }
  getById(id) {
    const model = this._items.find((item) => item.id === id);
    if (!model) throw new ArtifactToolError("invalid_master", `unknown presentation master: ${id}`);
    return new PresentationMasterHandle(this.presentation, model);
  }
  get items() { return this._items.map((item) => new PresentationMasterHandle(this.presentation, item)); }
}

class LayoutCollection {
  constructor(presentation) { this.presentation = presentation; this.items = []; }
  add(name, options = {}) {
    if (typeof name !== "string" || name.trim() === "") throw new ArtifactToolError("invalid_layout", "layout name must be a non-empty string");
    const existing = this.getItem(name, false);
    if (existing) {
      if (options.id) existing.id = options.id;
      if (options.parentMasterId) existing.parentMasterId = options.parentMasterId;
      return existing;
    }
    const layout = {
      id: options.id ?? newPresentationId("ly"),
      name,
      _placeholders: [],
      _masterObjects: structuredClone(options.masterObjects ?? []),
      _objects: structuredClone(options.layoutObjects ?? []),
      parentMasterId: options.parentMasterId,
    };
    layout.setParentLayoutId = (id) => {
      if (typeof id !== "string" || !this.presentation.masters._items.some((master) => master.id === id)) throw new ArtifactToolError("invalid_master", `unknown parent master: ${id}`);
      layout.parentMasterId = id;
      return layout;
    };
    layout.placeholders = new LayoutPlaceholderCollection(layout);
    layout.export = (exportOptions = {}) => renderLayoutPreview(this.presentation, layout, exportOptions);
    this.items.push(layout);
    for (const placeholder of options.placeholders ?? []) layout.placeholders.add(placeholder);
    return layout;
  }
  getItem(nameOrId, throwIfMissing = true) {
    const layout = this.items.find((item) => item.name === nameOrId || item.id === nameOrId);
    if (!layout && throwIfMissing) throw new ArtifactToolError("invalid_layout", `unknown presentation layout: ${nameOrId}`);
    return layout;
  }
  getById(id) { return this.getItem(id, false) ?? this.presentation.masters.getById(id); }
  getAll() { return [...this.items]; }
}

async function renderLayoutPreview(presentation, layout, options = {}) {
  const preview = Presentation.create({
    slideSize: { ...presentation.slideSize },
    theme: { defaultFont: presentation.theme.defaultFont, colorScheme: presentation.theme.colorScheme },
  });
  const previewLayout = preview.layouts.add(layout.name, { id: layout.id });
  for (const item of layout.placeholders.items) previewLayout.placeholders.add(structuredClone(item));
  previewLayout._masterObjects = structuredClone(layout._masterObjects);
  previewLayout._objects = structuredClone(layout._objects);
  const slide = preview.slides.add({ layout: layout.name });
  const placeholderObjects = slide.objects;
  slide.objects = [];
  for (const object of [...layout._masterObjects, ...layout._objects]) {
    if (object.kind === "text") slide.addText(object.textRuns?.length ? object.textRuns : object.text, object.options ?? {});
    else if (object.kind === "shape" && supportedShapes.has(object.shape)) {
      slide.shapes.add({ geometry: object.shape, ...(object.options ?? {}), ...(object.text ? { text: object.textRuns?.length ? object.textRuns : object.text } : {}) });
    }
  }
  slide.objects.push(...placeholderObjects);
  return preview.render({ slide: 0, format: options.format ?? "png", scale: options.scale ?? 1 });
}

function restoreLayoutPlaceholder(collection, placeholder) {
  const { style = {}, ...definition } = placeholder;
  return collection.add({ ...definition, ...style });
}

class PresentationView {
  constructor(proto = {}) {
    this.gridlinesVisible = proto.gridlinesVisible ?? false;
    this.guidesVisible = proto.guidesVisible ?? false;
    this.placeholdersVisible = proto.placeholdersVisible ?? true;
    this.gridSpacingCxEmu = proto.gridSpacingCxEmu ?? 76200;
    this.gridSpacingCyEmu = proto.gridSpacingCyEmu ?? 76200;
  }

  showGridlines() { this.gridlinesVisible = true; return this.gridlinesVisible; }
  hideGridlines() { this.gridlinesVisible = false; return this.gridlinesVisible; }
  toggleGridlines() { this.gridlinesVisible = !this.gridlinesVisible; return this.gridlinesVisible; }
  showGuides() { this.guidesVisible = true; return this.guidesVisible; }
  hideGuides() { this.guidesVisible = false; return this.guidesVisible; }
  toggleGuides() { this.guidesVisible = !this.guidesVisible; return this.guidesVisible; }
  showPlaceholders() { this.placeholdersVisible = true; return this.placeholdersVisible; }
  hidePlaceholders() { this.placeholdersVisible = false; return this.placeholdersVisible; }
  togglePlaceholders() { this.placeholdersVisible = !this.placeholdersVisible; return this.placeholdersVisible; }
}

export class Presentation {
  constructor(options = {}) {
    this.id = newPresentationId("pr");
    this.title = options.title ?? "";
    this.slideSize = options.slideSize ?? { width: 1280, height: 720 };
    if (
      !this.slideSize ||
      !Number.isFinite(this.slideSize.width) ||
      !Number.isFinite(this.slideSize.height) ||
      this.slideSize.width <= 0 ||
      this.slideSize.height <= 0
    ) {
      throw new ArtifactToolError("invalid_slide_size", "slide size must have positive pixel dimensions");
    }
    this.masters = new MasterCollection(this);
    this.layouts = new LayoutCollection(this);
    this.slides = new SlideCollection(this);
    this._commentThreads = [];
    this.comments = new PresentationComments(this);
    this.theme = new PresentationTheme(options.theme);
    this.view = new PresentationView(options.view);
    this.sourcePath = options.sourcePath;
    this.imageGenerator = typeof options.imageGenerator === "function" ? options.imageGenerator : undefined;
    this.shallowImport = options.shallowImport === true;
    this.lossDiagnostics = options.lossDiagnostics ? [...options.lossDiagnostics] : [];
  }

  static create(options = {}) {
    return new Presentation(options);
  }

  resolve(ids) {
    const multiple = Array.isArray(ids);
    const requested = multiple ? ids : [ids];
    if (requested.some((id) => typeof id !== "string" || id.length === 0)) {
      throw new ArtifactToolError("invalid_presentation_id", "resolve requires one or more presentation IDs");
    }
    const resolveOne = (id) => {
      if (id === this.id) return this;
      const master = this.masters._items.find((item) => item.id === id);
      if (master) return new PresentationMasterHandle(this, master);
      for (const slide of this.slides.items) {
        if (id === slide.id) return slide;
        if (id === slide.notesId) return new NotesHandle(slide);
        const thread = this._commentThreads.find((item) => item.id === id);
        if (thread) return new CommentThreadHandle(this, thread);
        const model = slide.objects.find((object) => object.id === id);
        if (model) {
          if (model.kind === "text" || model.kind === "shape") return new ShapeHandle(slide, model);
          if (model.kind === "table") return new TableHandle(slide, model);
          return new ElementHandle(slide, model);
        }
      }
      throw new ArtifactToolError("invalid_presentation_id", `unknown presentation ID: ${id}`);
    };
    const results = requested.map(resolveOne);
    return multiple ? results : results[0];
  }

  delete(ids) {
    const requested = Array.isArray(ids) ? ids : [ids];
    if (!requested.length || requested.some((id) => typeof id !== "string" || id === this.id)) {
      throw new ArtifactToolError("invalid_presentation_id", "delete requires one or more slide or element IDs");
    }
    const targets = requested.map((id) => {
      const slide = this.slides.items.find((item) => item.id === id);
      if (slide) return { type: "slide", slide };
      for (const item of this.slides.items) {
        const index = item.objects.findIndex((object) => object.id === id);
        if (index !== -1) return { type: "element", slide: item, index };
      }
      throw new ArtifactToolError("invalid_presentation_id", `unknown presentation ID: ${id}`);
    });
    const slideIds = new Set(targets.filter((item) => item.type === "slide").map((item) => item.slide.id));
    for (const item of this.slides.items) {
      if (slideIds.has(item.id)) continue;
      const indices = targets
        .filter((target) => target.type === "element" && target.slide === item)
        .map((target) => target.index);
      for (const index of [...new Set(indices)].sort((a, b) => b - a)) item.objects.splice(index, 1);
    }
    this.slides.items = this.slides.items.filter((slide) => !slideIds.has(slide.id));
  }

  static async load(inputPath) {
    if (inputPath && typeof inputPath === "object" && !Array.isArray(inputPath)) {
      return Presentation.fromProto(inputPath);
    }
    if (typeof inputPath !== "string") {
      throw new ArtifactToolError("invalid_input_path", "presentation input must be a path or Ruxex presentation proto");
    }
    const bytes = await readFile(inputPath);
    if (bytes.subarray(0, 2).toString() !== "PK") {
      throw new ArtifactToolError("invalid_ooxml_package", `not a PPTX package: ${inputPath}`);
    }
    const response = await runEngine({ version: 1, operation: "pptx_read", input_path: inputPath });
    const presentation = new Presentation({
      sourcePath: inputPath,
      slideSize: response.slideSize ?? { width: 1280, height: 720 },
      theme: response.theme,
      shallowImport: false,
      lossDiagnostics: response.diagnostics ?? [],
    });
    for (const layoutModel of response.layouts ?? []) {
      if (layoutModel.master?.id && !presentation.masters._items.some((master) => master.id === layoutModel.master.id)) {
        presentation.masters.add(layoutModel.master.name ?? "Imported Master", layoutModel.master);
      }
      const layout = presentation.layouts.add(layoutModel.name, {
        id: layoutModel.id,
        parentMasterId: layoutModel.parentMasterId ?? layoutModel.master?.id,
        masterObjects: layoutModel.masterObjects ?? [],
        layoutObjects: layoutModel.layoutObjects ?? [],
      });
      for (const placeholder of layoutModel.placeholders ?? []) restoreLayoutPlaceholder(layout.placeholders, placeholder);
    }
    for (const slideModel of response.slides ?? []) {
      const slide = new Slide(presentation, { layout: slideModel.layout ?? "wide" });
      presentation.slides.items.push(slide);
      slide.background.fill = slideModel.background?.fill ?? "none";
      const importedImageFillSources = new Map();
      if (typeof slideModel.notes === "string" && slideModel.notes.length > 0) {
        slide.addNotes(slideModel.notes);
      }
      for (const object of slideModel.objects ?? []) {
        if (object.kind === "text") slide.addText(object.textRuns?.length ? object.textRuns : object.text, object.options ?? {});
        if (object.kind === "table") {
          const rows = object.rows.map((row) => [...row]);
          const width = Math.max(0, ...rows.map((row) => row.length));
          if (rows.some((row) => row.length !== width)) {
            presentation.lossDiagnostics.push({
              code: "unsupported_table_merge_structure",
              message: `slide ${presentation.slides.length} contains a table with merged-cell structure that was normalized for editing`,
              slide: presentation.slides.length,
            });
          }
          const normalizedRows = rows.map((row) => [...row, ...Array(Math.max(0, width - row.length)).fill("")]);
          slide.addTable(normalizedRows, object.options ?? {});
          slide.objects.at(-1).cellOptions = normalizedRows.map((row, rowIndex) =>
            row.map((_, columnIndex) => object.cellOptions?.[rowIndex]?.[columnIndex] ?? {}),
          );
        }
        if (object.kind === "chart") {
          slide.charts.add({
            type: object.type,
            series: object.series,
            ...(object.series?.[0]?.labels ? { categories: object.series[0].labels } : {}),
            ...(object.options ?? {}),
          });
        }
        if (object.kind === "image") {
          slide.images.add({
            src: object.src,
            altText: object.altText ?? "",
            ...(object.prompt !== undefined ? { prompt: object.prompt } : {}),
            ...(object.hyperlink ? { hyperlink: object.hyperlink } : {}),
            ...(object.options ?? {}),
          });
        }
        if (object.kind === "shape" && supportedShapes.has(object.shape)) {
          const shape = {
            geometry: object.shape,
            ...(object.options ?? {}),
          };
          if (shape.fill?.type === "image" && typeof shape.fill.imageReference?.src === "string") {
            const sourceKey = shape.fill.imageReference.id;
            let source = importedImageFillSources.get(sourceKey);
            if (!source) {
              source = slide.images.add({
                src: shape.fill.imageReference.src,
                altText: "Imported shape fill image",
                position: { left: -5000, top: -5000, width: 1, height: 1 },
              });
              source.model.fillSourceOnly = true;
              importedImageFillSources.set(sourceKey, source.id);
            }
            shape.fill.imageReference.id = source.id;
            delete shape.fill.imageReference.src;
          }
          if (object.text !== undefined) {
            shape.text = {
              text: object.textRuns?.length ? object.textRuns : object.text,
              ...(object.options?.textStyle ? { style: object.options.textStyle } : {}),
            };
          }
          slide.shapes.add(shape);
        }
        if (object.kind === "shape" && !supportedShapes.has(object.shape)) {
          presentation.lossDiagnostics.push({
            code: "unsupported_shapes",
            message: `slide ${presentation.slides.length} contains an unsupported shape: ${object.shape}`,
            slide: presentation.slides.length,
          });
        }
      }
      const importedShapeIds = new Map(slide.objects
        .filter((object) => Number.isFinite(object.options?.pptxShapeId))
        .map((object) => [object.options.pptxShapeId, object.id]));
      for (const object of slide.objects) {
        const connector = object.options?.connector;
        if (connector?.fromPptxId != null || connector?.toPptxId != null) {
          if (connector.fromPptxId != null) connector.fromId = importedShapeIds.get(connector.fromPptxId);
          if (connector.toPptxId != null) connector.toId = importedShapeIds.get(connector.toPptxId);
          const unresolvedFrom = connector.fromPptxId != null && !connector.fromId;
          const unresolvedTo = connector.toPptxId != null && !connector.toId;
          delete connector.fromPptxId;
          delete connector.toPptxId;
          if (unresolvedFrom || unresolvedTo) {
            presentation.lossDiagnostics.push({
              code: "unsupported_connector_attachment",
              message: `slide ${presentation.slides.length} contains a connector whose endpoints could not be resolved`,
              slide: presentation.slides.length,
            });
            delete object.options.connector;
          }
        }
        delete object.options?.pptxShapeId;
      }
    }
    return presentation;
  }

  static fromProto(proto) {
    if (proto?.schema !== "ruxex.presentation.proto/v1" || !Array.isArray(proto.slides)) {
      throw new ArtifactToolError("invalid_presentation_proto", "unsupported presentation proto schema");
    }
    const presentation = new Presentation({ title: proto.title, slideSize: proto.slideSize, theme: proto.theme });
    presentation.view = new PresentationView(proto.view);
    if (typeof proto.id === "string") presentation.id = proto.id;
    presentation._commentThreads = Array.isArray(proto.comments) ? structuredClone(proto.comments) : [];
    presentation.comments.self = proto.commentSelf ? structuredClone(proto.commentSelf) : undefined;
    for (const master of proto.masters ?? []) presentation.masters.add(master.name, master);
    for (const layout of proto.layouts ?? []) {
      const added = presentation.layouts.add(layout.name, {
        id: layout.id,
        masterObjects: layout.masterObjects ?? [],
        layoutObjects: layout.layoutObjects ?? [],
        parentMasterId: layout.parentMasterId,
      });
      for (const placeholder of layout.placeholders ?? []) restoreLayoutPlaceholder(added.placeholders, placeholder);
    }
    for (const slideProto of proto.slides) {
      const slide = new Slide(presentation, {
        layout: slideProto.layout?.name ?? slideProto.layout,
        layoutId: slideProto.layout?.id ?? slideProto.layoutId,
        width: slideProto.size?.width,
        height: slideProto.size?.height,
      });
      if (typeof slideProto.id === "string") slide.id = slideProto.id;
      if (typeof slideProto.notesId === "string") slide.notesId = slideProto.notesId;
      slide.background.fill = slideProto.background?.fill ?? "none";
      slide.notes = typeof slideProto.notes === "string" ? slideProto.notes : "";
      for (const rawObject of slideProto.objects ?? []) {
        const object = structuredClone(rawObject);
        if (object.kind === "table") {
          object.cellOptions ??= object.rows.map((row) => row.map(() => ({})));
        }
        const id = object.id;
        delete object.id;
        const prefix = object.kind === "image" ? "im" : object.kind === "chart" ? "ch" : object.kind === "table" ? "tb" : "sh";
        registerElement(slide, object, prefix, id);
      }
      presentation.slides.items.push(slide);
    }
    return presentation;
  }

  toProto() {
    return {
      schema: "ruxex.presentation.proto/v1",
      id: this.id,
      title: this.title,
      slideSize: { ...this.slideSize },
      theme: { defaultFont: this.theme.defaultFont, colorScheme: this.theme.colorScheme },
      masters: this.masters._items.map((master) => structuredClone(master)),
      layouts: this.layouts.items.map((layout) => ({
        id: layout.id,
        name: layout.name,
        parentMasterId: layout.parentMasterId,
        placeholders: layout.placeholders.items.map((placeholder) => structuredClone(placeholder)),
        masterObjects: structuredClone(layout._masterObjects),
        layoutObjects: structuredClone(layout._objects),
      })),
      comments: structuredClone(this._commentThreads),
      ...(this.comments.self ? { commentSelf: structuredClone(this.comments.self) } : {}),
      view: {
        gridlinesVisible: this.view.gridlinesVisible,
        guidesVisible: this.view.guidesVisible,
        placeholdersVisible: this.view.placeholdersVisible,
        gridSpacingCxEmu: this.view.gridSpacingCxEmu,
        gridSpacingCyEmu: this.view.gridSpacingCyEmu,
      },
      slides: this.slides.items.map((slide) => ({
        id: slide.id,
        notesId: slide.notesId,
        layout: { id: slide.layoutId, name: slide.layout },
        size: { ...slide.size },
        background: { fill: slide.background.fill },
        notes: slide.notes,
        objects: slide.objects.map((object) => ({ ...structuredClone(object), id: object.id })),
      })),
    };
  }

  async inspect(options) {
    if (options !== undefined) return queryInspection(this, options);
    const inspection = {
      ok: true,
      valid: true,
      slides: this.slides.length,
      objects: this.slides.items.reduce((total, slide) => total + slide.objects.length, 0),
    };
    if (this.sourcePath) {
      return {
        ...inspection,
        diagnostics: this.lossDiagnostics,
        editable: this.lossDiagnostics.length === 0,
        sourcePath: this.sourcePath,
      };
    }
    return inspection;
  }

  help(query = "*", options = {}) {
    return queryPresentationHelp(query, options);
  }

  template(name) {
    const template = presentationTemplates.find((item) => item.name === name);
    if (!template) throw new ArtifactToolError("invalid_template", `unknown presentation template: ${name}`);
    return structuredClone(template);
  }

  apply(template) {
    const name = typeof template === "string" ? template : template?.name;
    const definition = presentationTemplates.find((item) => item.name === name);
    if (!definition || (typeof template !== "string" && (template?.kind !== "template" || !Array.isArray(template.elements)))) {
      throw new ArtifactToolError("invalid_template", "apply requires a template returned by presentation.template()");
    }
    const slide = this.slides.add();
    for (const element of typeof template === "string" ? definition.elements : template.elements) {
      slide.addText(element.text, {
        ...element.position,
        textStyle: structuredClone(element.style),
      });
    }
    return slide;
  }

  async render(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new ArtifactToolError("invalid_render_options", "render options must be an object");
    }
    const renderFormat = options.format ?? (options.montage && typeof options.montage === "object" ? options.montage.format : undefined) ?? "png";
    if (!["svg", "png", "jpeg", "jpg", "webp"].includes(renderFormat)) {
      throw new ArtifactToolError("unsupported_render_format", `unsupported presentation render format: ${renderFormat}`);
    }
    if (options.montage) {
      if (options.slide !== undefined) {
        throw new ArtifactToolError("invalid_render_options", "montage cannot be combined with slide selection");
      }
      const config = typeof options.montage === "object" ? options.montage : {};
      const columns = config.columns ?? Math.max(1, Math.ceil(Math.sqrt(this.slides.length)));
      const slideWidth = config.slideWidth ?? 320;
      const gap = config.gap ?? 16;
      const padding = config.padding ?? 16;
      if (!Number.isInteger(columns) || columns < 1 || !Number.isFinite(slideWidth) || slideWidth <= 0 ||
        ![gap, padding].every((value) => Number.isFinite(value) && value >= 0)) {
        throw new ArtifactToolError("invalid_render_options", "montage dimensions and columns are invalid");
      }
      const scale = slideWidth / this.slideSize.width;
      const slideHeight = this.slideSize.height * scale;
      const rows = Math.ceil(this.slides.length / columns);
      const width = padding * 2 + columns * slideWidth + Math.max(0, columns - 1) * gap;
      const height = padding * 2 + rows * slideHeight + Math.max(0, rows - 1) * gap;
      const items = await Promise.all(this.slides.items.map(async (slide, index) => {
        const svg = await svgForSlide(this, slide);
        const data = Buffer.from(svg).toString("base64");
        const left = padding + (index % columns) * (slideWidth + gap);
        const top = padding + Math.floor(index / columns) * (slideHeight + gap);
        return `<image x="${left}" y="${top}" width="${slideWidth}" height="${slideHeight}" href="data:image/svg+xml;base64,${data}"/>`;
      }));
      const montage = resizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${xmlEscape(config.background ?? "#E5E7EB")}"/>${items.join("")}</svg>`, {
        width: config.width,
        height: config.height,
        scale: options.scale ?? 1,
      });
      const blob = await renderBlob(montage, renderFormat);
      if (options.fileName !== undefined) {
        const path = resolve(options.fileName);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, Buffer.from(await blob.arrayBuffer()));
      }
      return blob;
    }
    const requested = options.slide;
    const single = requested instanceof Slide || Number.isInteger(requested);
    const selection = requested === undefined
      ? this.slides.items
      : (Array.isArray(requested) ? requested : [requested]).map((item) => {
        if (item instanceof Slide && item.presentation === this) return item;
        if (Number.isInteger(item) && item >= 0 && item < this.slides.length) return this.slides.items[item];
        throw new ArtifactToolError("invalid_slide_index", `render slide selection is invalid: ${item}`);
      });
    if (options.fileName !== undefined && !single) {
      throw new ArtifactToolError("invalid_render_options", "fileName requires one selected slide");
    }
    const renders = await Promise.all(selection.map(async (slide) => {
      const svg = resizeSvg(await svgForSlide(this, slide), options);
      const blob = await renderBlob(svg, renderFormat);
      const layout = slideLayoutRecord(this, slide);
      Object.defineProperty(blob, "layout", {
        value: new Blob([JSON.stringify(layout)], { type: "application/json" }),
        enumerable: true,
      });
      if (options.fileName !== undefined) {
        const path = resolve(options.fileName);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, Buffer.from(await blob.arrayBuffer()));
        await writeFile(path.replace(/\.(svg|png|jpe?g|webp)$/i, ".layout.json"), JSON.stringify(layout, null, 2), "utf8");
      }
      return blob;
    }));
    if (requested instanceof Slide || Number.isInteger(requested)) return renders[0];
    return renders;
  }

  async export(options = {}) {
    const format = options.format ?? "pptx";
    if (["svg", "png", "jpeg", "jpg", "webp"].includes(format)) return this.render({ ...options, format });
    if (format === "pdf") {
      const requested = options.slide;
      const selection = requested === undefined ? this.slides.items :
        (Array.isArray(requested) ? requested : [requested]).map((item) =>
          item instanceof Slide && item.presentation === this
            ? item
            : Number.isInteger(item) && item >= 0 && item < this.slides.length
              ? this.slides.items[item]
              : (() => { throw new ArtifactToolError("invalid_slide_index", `export slide selection is invalid: ${item}`); })(),
        );
      const pdf = await PDFDocument.create();
      for (const slide of selection) {
        const svg = await svgForSlide(this, slide);
        const png = await sharp(Buffer.from(svg)).png().toBuffer();
        const image = await pdf.embedPng(png);
        const page = pdf.addPage([slide.size.width * 0.75, slide.size.height * 0.75]);
        page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      }
      const bytes = await pdf.save();
      if (options.fileName !== undefined) {
        const path = resolve(options.fileName);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
      }
      return new Blob([bytes], { type: "application/pdf" });
    }
    if (format === "layout") {
      if (options.slide instanceof Slide && options.slide.presentation !== this) {
        throw new ArtifactToolError("invalid_slide_index", "slide does not belong to this presentation");
      }
      const selected = options.slide === undefined ? this.slides.items :
        [options.slide instanceof Slide ? options.slide : this.slides.getItem(options.slide)];
      const layouts = selected.map((slide) => slideLayoutRecord(this, slide, options.detail));
      const data = JSON.stringify(options.slide === undefined ? layouts : layouts[0], null, 2);
      if (options.fileName !== undefined) {
        const path = resolve(options.fileName);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, data, "utf8");
      }
      return new Blob([data], { type: "application/json" });
    }
    if (format !== "pptx") {
      throw new ArtifactToolError("unsupported_export_format", `local presentation export does not support ${format}`);
    }
    const bytes = await exportPresentationPptxBytes(this, options);
    if (options.fileName !== undefined) {
      const path = resolve(options.fileName);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    }
    return new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
  }

}
