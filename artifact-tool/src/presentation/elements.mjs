import { ArtifactToolError } from "../a1-range.mjs";
import { resolveConnectorTarget } from "./connectors.mjs";
import { supportedChartTypes, supportedShapes } from "./constants.mjs";
import { normalizeShapeFill } from "./fills.mjs";
import { normalizeImageCrop } from "./images.mjs";
import { normalizeTextInput, ShapeText } from "./text.mjs";
import { validateRows, normalizeChartSeries, mergeConfig, displayCell, mapPosition, normalizeCustomPaths } from "./values.mjs";

export class ElementHandle {
  constructor(slide, model) {
    this.slide = slide;
    this.model = model;
  }

  get id() {
    return this.model.id;
  }

  get name() {
    return this.model.options.name;
  }

  set name(value) {
    if (typeof value !== "string" || value.trim() === "") {
      throw new ArtifactToolError("invalid_element_name", "element name must be a non-empty string");
    }
    this.model.options.name = value;
  }

  get kind() {
    return this.model.kind === "text" ? "textbox" : this.model.kind;
  }

  get position() {
    const { x, y, w, h } = this.model.options;
    return {
      ...(x !== undefined ? { left: x } : {}),
      ...(y !== undefined ? { top: y } : {}),
      ...(w !== undefined ? { width: w } : {}),
      ...(h !== undefined ? { height: h } : {}),
    };
  }

  set position(position) {
    if (!position || typeof position !== "object" || Array.isArray(position)) {
      throw new ArtifactToolError("invalid_position", "element position must be an object");
    }
    Object.assign(this.model.options, mapPosition({ position }));
  }

  bringToFront() {
    const index = this.slide.objects.indexOf(this.model);
    if (index >= 0 && index !== this.slide.objects.length - 1) {
      this.slide.objects.splice(index, 1);
      this.slide.objects.push(this.model);
    }
    return this;
  }

  get rows() {
    return this.model.rows;
  }

  set rows(rows) {
    validateRows(rows);
    const previousOptions = this.model.cellOptions ?? [];
    this.model.rows = rows.map((row) => row.map(displayCell));
    this.model.cellOptions = rows.map((row, rowIndex) => row.map((_, columnIndex) =>
      previousOptions[rowIndex]?.[columnIndex] ?? {},
    ));
  }

  get series() {
    if (!this.model.series) return undefined;
    const values = this.model.series;
    if (!Object.hasOwn(values, "getItemAt")) {
      Object.defineProperty(values, "getItemAt", {
        enumerable: false,
        value: (index) => {
          if (!Number.isInteger(index) || index < 0 || index >= values.length) {
            throw new ArtifactToolError("invalid_chart_series", `chart series index is out of range: ${index}`);
          }
          const chart = this.model;
          const item = values[index];
          const seriesHandle = {
            get name() { return item.name; },
            set name(value) { item.name = String(value); },
            get labels() { return item.labels; },
            set labels(value) {
              if (!Array.isArray(value) || value.some((label) => typeof label !== "string")) throw new ArtifactToolError("invalid_chart_series", "chart series labels must be strings");
              item.labels = [...value];
            },
            get values() { return item.values; },
            set values(next) {
              if (!Array.isArray(next) || next.some((value) => value !== null && !Number.isFinite(value)) || next.length !== item.labels.length) throw new ArtifactToolError("invalid_chart_series", "chart series values must be finite or null and match the labels");
              item.values = [...next];
            },
            get categories() { return item.labels; },
            set categories(value) { seriesHandle.labels = value; },
            get xValues() { return item.xValues ? [...item.xValues] : undefined; },
            set xValues(value) { if (!Array.isArray(value) || value.length !== item.values.length || value.some((entry) => entry !== null && !Number.isFinite(entry))) throw new ArtifactToolError("invalid_chart_series", "xValues must match the series point count"); item.xValues = [...value]; },
            get categoryPaths() { return item.categoryPaths ? structuredClone(item.categoryPaths) : undefined; },
            set categoryPaths(value) { if (!Array.isArray(value) || value.length !== item.values.length || value.some((path) => !Array.isArray(path) || path.some((part) => typeof part !== "string"))) throw new ArtifactToolError("invalid_chart_series", "categoryPaths must match the series point count"); item.categoryPaths = structuredClone(value); },
            get bubbleSizes() { return item.bubbleSizes ? [...item.bubbleSizes] : undefined; },
            set bubbleSizes(value) { if (!Array.isArray(value) || value.length !== item.values.length || value.some((entry) => entry !== null && !Number.isFinite(entry))) throw new ArtifactToolError("invalid_chart_series", "bubbleSizes must match the series point count"); item.bubbleSizes = [...value]; },
            get bubbleSizeFormula() { return item.bubbleSizeFormula; },
            set bubbleSizeFormula(value) { if (typeof value !== "string") throw new ArtifactToolError("invalid_chart_series", "bubbleSizeFormula must be a string"); item.bubbleSizeFormula = value; },
            get bubbleSizesFormatCode() { return item.bubbleSizesFormatCode; },
            set bubbleSizesFormatCode(value) { if (typeof value !== "string") throw new ArtifactToolError("invalid_chart_series", "bubbleSizesFormatCode must be a string"); item.bubbleSizesFormatCode = value; },
            get explosion() { return item.explosion; },
            set explosion(value) { if (!Number.isFinite(value) || value < 0) throw new ArtifactToolError("invalid_chart_series", "explosion must be a non-negative number"); item.explosion = value; },
            get smooth() { return item.smooth; },
            set smooth(value) { if (typeof value !== "boolean") throw new ArtifactToolError("invalid_chart_series", "smooth must be a boolean"); item.smooth = value; },
            get fill() { return item.fill; },
            set fill(value) { item.fill = value; },
            get line() { return item.line; },
            set line(value) { item.line = value; },
            get stroke() { return item.stroke; },
            set stroke(value) { item.stroke = value; },
            get marker() { return item.marker; },
            set marker(value) {
              if (!value || typeof value !== "object" || Array.isArray(value) || (value.symbol !== undefined && !["circle", "diamond", "dot", "none", "plus", "square", "star", "triangle", "x"].includes(value.symbol)) || (value.size !== undefined && (!Number.isFinite(value.size) || value.size < 0))) throw new ArtifactToolError("invalid_chart_series", "marker requires a supported symbol and a non-negative size");
              item.marker = structuredClone(value);
            },
            get points() { return structuredClone(item.points ?? []); },
            set points(value) {
              if (!Array.isArray(value) || value.some((point) => !Number.isInteger(point?.idx) || point.idx < 0 || point.idx >= item.values.length)) throw new ArtifactToolError("invalid_chart_point", "series points require valid zero-based data indexes");
              item.points = structuredClone(value);
            },
            get trendlines() { return structuredClone(item.trendlines ?? []); },
            set trendlines(value) { if (!Array.isArray(value)) throw new ArtifactToolError("invalid_chart_series", "trendlines must be an array"); item.trendlines = structuredClone(value); },
            get errorBars() { return item.errorBars ? structuredClone(item.errorBars) : undefined; },
            set errorBars(value) { item.errorBars = value === undefined ? undefined : structuredClone(value); },
            get dataLabels() { return item.dataLabels; },
            set dataLabels(value) { item.dataLabels = { ...(item.dataLabels ?? {}), ...value }; },
            get dataLabelOverrides() {
              item.dataLabelOverrides ??= [];
              if (!Object.hasOwn(item.dataLabelOverrides, "add")) Object.defineProperty(item.dataLabelOverrides, "add", {
                enumerable: false,
                value: (dataPointIdx) => {
                  if (!Number.isInteger(dataPointIdx) || dataPointIdx < 0 || dataPointIdx >= item.values.length) throw new ArtifactToolError("invalid_chart_point", "data label override index is outside the series");
                  let override = item.dataLabelOverrides.find((entry) => entry.idx === dataPointIdx);
                  if (!override) { override = { idx: dataPointIdx }; item.dataLabelOverrides.push(override); }
                  return new Proxy({}, {
                    get: (_target, key) => override[key],
                    set: (_target, key, value) => { override[key] = value; return true; },
                  });
                },
              });
              return item.dataLabelOverrides;
            },
            get chartOptions() { return chart.options; },
            apply(config = {}) {
              if (!config || typeof config !== "object" || Array.isArray(config)) throw new ArtifactToolError("invalid_chart_series", "series apply expects an object");
              for (const key of ["name", "fill", "line", "stroke", "marker", "dataLabels", "trendlines", "errorBars", "xValues", "categoryPaths", "bubbleSizes", "bubbleSizeFormula", "bubbleSizesFormatCode", "explosion", "smooth"]) {
                if (config[key] !== undefined) {
                  if (key === "name") item.name = String(config.name);
                  else if (key === "dataLabels") item.dataLabels = { ...(item.dataLabels ?? {}), ...structuredClone(config.dataLabels) };
                  else seriesHandle[key] = structuredClone(config[key]);
                }
              }
              if (config.categories !== undefined) seriesHandle.categories = config.categories;
              if (config.dataLabelOverrides !== undefined) {
                if (!Array.isArray(config.dataLabelOverrides)) throw new ArtifactToolError("invalid_chart_series", "dataLabelOverrides must be an array");
                item.dataLabelOverrides ??= [];
                for (const override of config.dataLabelOverrides) {
                  if (!Number.isInteger(override?.idx) || override.idx < 0 || override.idx >= item.values.length) throw new ArtifactToolError("invalid_chart_point", "data label override index is outside the series");
                  const prior = item.dataLabelOverrides.find((entry) => entry.idx === override.idx);
                  if (prior) Object.assign(prior, structuredClone(override));
                  else item.dataLabelOverrides.push(structuredClone(override));
                }
              }
              if (config.points !== undefined) {
                if (!Array.isArray(config.points) || config.points.some((point) => !Number.isInteger(point?.idx) || point.idx < 0 || point.idx >= item.values.length)) throw new ArtifactToolError("invalid_chart_point", "series points require valid zero-based data indexes");
                item.points ??= [];
                for (const point of config.points) {
                  const prior = item.points.find((entry) => entry.idx === point.idx);
                  if (prior) Object.assign(prior, structuredClone(point));
                  else item.points.push(structuredClone(point));
                }
              }
              return seriesHandle;
            },
          };
          return seriesHandle;
        },
      });
    }
    return values;
  }

  set series(series) {
    this.model.series = normalizeChartSeries(series, this.model.options.categories ?? []);
  }

  get categories() { return this.model.options.categories; }
  set categories(value) {
    if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== "string")) {
      throw new ArtifactToolError("invalid_chart_categories", "chart categories must be a non-empty array of strings");
    }
    this.model.options.categories = [...value];
    this.model.series = normalizeChartSeries(this.model.series, value);
  }

  get title() { return this.model.options.title; }
  set title(value) { this.model.options.title = value === undefined ? undefined : String(value); }

  get xAxis() { return this.model.options.xAxis; }
  set xAxis(value) { this.model.options.xAxis = mergeConfig(this.model.options.xAxis, value, "chart axis"); }
  get yAxis() { return this.model.options.yAxis; }
  set yAxis(value) { this.model.options.yAxis = mergeConfig(this.model.options.yAxis, value, "chart axis"); }
  get legend() { return this.model.options.legend; }
  set legend(value) { this.model.options.legend = mergeConfig(this.model.options.legend, value, "chart legend"); }
  get dataLabels() { return this.model.options.dataLabels; }
  set dataLabels(value) { this.model.options.dataLabels = mergeConfig(this.model.options.dataLabels, value, "chart data labels"); }

  get src() {
    return this.model.src;
  }

  set src(value) {
    if (typeof value !== "string" || value.trim() === "") {
      throw new ArtifactToolError("invalid_image", "presentation image src must be a non-empty path");
    }
    this.model.src = value;
  }

  get altText() {
    return this.model.altText;
  }

  set altText(value) {
    if (typeof value !== "string") {
      throw new ArtifactToolError("invalid_image", "image altText must be a string");
    }
    this.model.altText = value;
  }

  get chartType() {
    return this.model.type;
  }

  set chartType(value) {
    if (!supportedChartTypes.has(value)) {
      throw new ArtifactToolError("unsupported_chart", `unsupported presentation chart type: ${value}`);
    }
    this.model.type = value;
  }

  delete() {
    this.slide.presentation.delete(this.model.id);
  }
}

export class ShapeHandle extends ElementHandle {
  constructor(slide, model) {
    super(slide, model);
    this.textContent = new ShapeText(model);
  }

  get text() {
    return this.textContent;
  }

  set text(text) {
    const normalized = normalizeTextInput(text);
    this.model.text = normalized.text;
    if (normalized.runs) this.model.textRuns = normalized.runs;
    else delete this.model.textRuns;
    if (normalized.paragraphs) this.model.textParagraphs = normalized.paragraphs;
    else delete this.model.textParagraphs;
    if (normalized.style) {
      this.model.options.textStyle = typeof normalized.style === "string"
        ? { ...(this.model.options.textStyle ?? {}), styleName: normalized.style }
        : { ...(this.model.options.textStyle ?? {}), ...normalized.style };
    }
  }

  get connector() { return this.model.options.connector ? structuredClone(this.model.options.connector) : undefined; }
  get connectorLineStyle() { return this.model.options.connector ? structuredClone(this.model.options.line) : undefined; }
  get connectorHead() { return this.model.options.connector?.head ? structuredClone(this.model.options.connector.head) : undefined; }
  get connectorTail() { return this.model.options.connector?.tail ? structuredClone(this.model.options.connector.tail) : undefined; }
  setConnectorFrom(target, index) {
    if (!this.model.options.connector) throw new ArtifactToolError("invalid_connector", "shape is not a connector");
    const model = resolveConnectorTarget(this.slide, target);
    if (index !== undefined && (!Number.isInteger(index) || index < 0)) throw new ArtifactToolError("invalid_connector", "connection site index must be a non-negative integer");
    this.model.options.connector.fromId = model.id;
    if (index !== undefined) this.model.options.connector.fromIdx = index;
    else delete this.model.options.connector.fromIdx;
    return this;
  }
  setConnectorTo(target, index) {
    if (!this.model.options.connector) throw new ArtifactToolError("invalid_connector", "shape is not a connector");
    const model = resolveConnectorTarget(this.slide, target);
    if (index !== undefined && (!Number.isInteger(index) || index < 0)) throw new ArtifactToolError("invalid_connector", "connection site index must be a non-negative integer");
    this.model.options.connector.toId = model.id;
    if (index !== undefined) this.model.options.connector.toIdx = index;
    else delete this.model.options.connector.toIdx;
    return this;
  }

  get fill() {
    return this.model.options.fill;
  }

  set fill(fill) {
    this.model.options.fill = normalizeShapeFill(fill);
  }

  get line() {
    return this.model.options.line;
  }

  set line(line) {
    if (!line || typeof line !== "object" || Array.isArray(line)) throw new ArtifactToolError("invalid_line", "shape line must be a line configuration");
    this.model.options.line = { ...line, ...(line.fill !== undefined ? { fill: normalizeShapeFill(line.fill) } : {}) };
  }

  get borderRadius() { return this.model.options.borderRadius; }
  set borderRadius(value) {
    if (value !== undefined && typeof value !== "number" && typeof value !== "string") throw new ArtifactToolError("invalid_shape_border_radius", "shape borderRadius must be a pixel number or rounded token");
    if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) throw new ArtifactToolError("invalid_shape_border_radius", "shape borderRadius must be a non-negative pixel number");
    this.model.options.borderRadius = value;
  }

  get shadow() { return this.model.options.shadow; }
  set shadow(value) {
    if (value !== undefined && typeof value !== "string" && (!value || typeof value !== "object" || Array.isArray(value))) throw new ArtifactToolError("invalid_shape_shadow", "shape shadow must be a token or shadow configuration");
    this.model.options.shadow = value;
  }

  get customPaths() { return this.model.options.customPaths; }
  set customPaths(value) {
    if (this.model.shape !== "custom") throw new ArtifactToolError("invalid_custom_path", "customPaths can only be set on custom geometry");
    this.model.options.customPaths = normalizeCustomPaths(value);
  }

  get connector() { return this.model.options.connector ? structuredClone(this.model.options.connector) : undefined; }
  setConnectorFrom(target, sideOrIndex = this.model.options.connector?.fromSide) {
    this.model.options.connector ??= {};
    this.model.options.connector.fromId = typeof target === "string" ? target : target?.id;
    if (Number.isInteger(sideOrIndex)) {
      this.model.options.connector.fromIdx = sideOrIndex;
      delete this.model.options.connector.fromSide;
    } else if (sideOrIndex) {
      this.model.options.connector.fromSide = sideOrIndex;
      delete this.model.options.connector.fromIdx;
    }
  }
  setConnectorTo(target, sideOrIndex = this.model.options.connector?.toSide) {
    this.model.options.connector ??= {};
    this.model.options.connector.toId = typeof target === "string" ? target : target?.id;
    if (Number.isInteger(sideOrIndex)) {
      this.model.options.connector.toIdx = sideOrIndex;
      delete this.model.options.connector.toSide;
    } else if (sideOrIndex) {
      this.model.options.connector.toSide = sideOrIndex;
      delete this.model.options.connector.toIdx;
    }
  }

  get geometry() {
    return this.model.kind === "text" ? "textbox" : this.model.shape;
  }

  set geometry(geometry) {
    if (geometry === "textbox") {
      this.model.kind = "text";
      delete this.model.shape;
    } else if (supportedShapes.has(geometry)) {
      this.model.kind = "shape";
      this.model.shape = geometry;
    } else {
      throw new ArtifactToolError("unsupported_shape", `unsupported presentation shape: ${geometry}`);
    }
  }
}

export class NotesHandle {
  constructor(slide) {
    this.slide = slide;
  }

  get id() { return this.slide.notesId; }
  get kind() { return "notes"; }
  get text() { return this.slide.notes; }
  set text(value) { this.slide.addNotes(value); }
}

export class ImageHandle extends ElementHandle {
  get fit() { return this.model.options.fit ?? "fill"; }
  set fit(value) {
    if (!["fill", "contain", "cover"].includes(value)) {
      throw new ArtifactToolError("unsupported_image_fit", `unsupported image fit mode: ${value}`);
    }
    this.model.options.fit = value;
  }

  get crop() { return this.model.options.crop ? { ...this.model.options.crop } : undefined; }
  set crop(value) {
    this.model.options.crop = value === undefined ? undefined : normalizeImageCrop(value);
  }

  get geometry() { return this.model.options.geometry ?? "rect"; }
  set geometry(value) {
    if (typeof value !== "string" || !supportedShapes.has(value)) throw new ArtifactToolError("invalid_image_geometry", `unsupported image mask geometry: ${value}`);
    this.model.options.geometry = value;
  }

  get borderRadius() { return this.model.options.borderRadius; }
  set borderRadius(value) {
    if (value !== undefined && typeof value !== "number" && typeof value !== "string") throw new ArtifactToolError("invalid_image_border_radius", "image borderRadius must be a pixel number or token");
    if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) throw new ArtifactToolError("invalid_image_border_radius", "image borderRadius must be a non-negative pixel number");
    this.model.options.borderRadius = value;
  }

  get alt() { return this.model.altText; }
  set alt(value) { this.altText = value; }

  get prompt() { return this.model.prompt; }
  set prompt(value) {
    if (value !== undefined && typeof value !== "string") throw new ArtifactToolError("invalid_image", "image prompt must be a string");
    this.model.prompt = value;
  }

  get hyperlink() { return this.model.hyperlink ? { ...this.model.hyperlink } : undefined; }
  set hyperlink(value) {
    if (value !== undefined && (!value || typeof value.uri !== "string")) {
      throw new ArtifactToolError("invalid_image_link", "image hyperlink requires a uri");
    }
    this.model.hyperlink = value === undefined ? undefined : { ...value };
  }

  get rotation() { return this.model.options.rotation ?? 0; }
  set rotation(value) {
    if (!Number.isFinite(value)) throw new ArtifactToolError("invalid_image_rotation", "image rotation must be finite");
    this.model.options.rotation = value;
  }

  get flipHorizontal() { return this.model.options.flipHorizontal ?? false; }
  set flipHorizontal(value) { this.model.options.flipHorizontal = Boolean(value); }
  get flipVertical() { return this.model.options.flipVertical ?? false; }
  set flipVertical(value) { this.model.options.flipVertical = Boolean(value); }

  async regenerate(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) throw new ArtifactToolError("invalid_image", "regenerate options must be an object");
    if (typeof this.model.prompt !== "string" || this.model.prompt.trim() === "") throw new ArtifactToolError("invalid_image", "regenerate requires an image prompt");
    const generate = this.slide.presentation.imageGenerator;
    if (typeof generate !== "function") throw new ArtifactToolError("image_generation_unavailable", "configure an imageGenerator callback to regenerate prompt-based images");
    const generated = await generate(this.model.prompt, { ...options, position: this.position });
    const src = typeof generated === "string" ? generated : generated?.src ?? generated?.dataUrl;
    if (typeof src !== "string" || src.trim() === "" || /^https?:/i.test(src)) throw new ArtifactToolError("invalid_generated_image", "imageGenerator must return local image bytes or a data URL");
    this.model.src = src;
    return this;
  }
}
