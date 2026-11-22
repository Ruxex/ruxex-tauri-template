import { ArtifactToolError } from "../a1-range.mjs";

export function normalizeTextInput(value) {
  if (typeof value === "string") return { text: value };
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return { text: value.join("\n") };
  }
  if (value && typeof value === "object" && value.text !== undefined) {
    const normalized = normalizeTextInput(value.text);
    const style = value.style ?? value.textStyle;
    return { ...normalized, ...(style !== undefined ? { style } : {}) };
  }
  const paragraphs = Array.isArray(value) && value.every((item) =>
    typeof item === "number" || (item && typeof item === "object" && typeof item.run === "string"),
  ) ? [value] : Array.isArray(value) ? value :
    value && typeof value === "object" && Array.isArray(value.runs) ? [value] : null;
  if (paragraphs) {
    const runs = [];
    const lines = [];
    const metadata = [];
    for (const [paragraphIndex, paragraph] of paragraphs.entries()) {
      const values = Array.isArray(paragraph) ? paragraph :
        paragraph && typeof paragraph === "object" && Array.isArray(paragraph.runs) ? paragraph.runs : null;
      if (!values) throw new ArtifactToolError("invalid_text", "structured text paragraphs require runs arrays");
      const paragraphMetadata = !Array.isArray(paragraph) ? Object.fromEntries(
        ["bulletCharacter", "marginLeft", "indent", "spaceBefore", "spaceAfter", "styleId", "paragraphStyle"]
          .filter((key) => paragraph[key] !== undefined).map((key) => [key, structuredClone(paragraph[key])]),
      ) : {};
      const paragraphRuns = values.map((run) => {
        if (typeof run === "string" || typeof run === "number") return { text: String(run), paragraphIndex };
        if (!run || typeof run !== "object" || typeof run.run !== "string") {
          throw new ArtifactToolError("invalid_text", "structured text runs require a string or { run } value");
        }
        const style = run.style ?? run.textStyle;
        if (style !== undefined && (!style || typeof style !== "object" || Array.isArray(style))) {
          throw new ArtifactToolError("invalid_text_style", "structured text run style must be an object");
        }
        if (run.link !== undefined && (!run.link || typeof run.link.uri !== "string")) {
          throw new ArtifactToolError("invalid_text_link", "structured text links require a uri");
        }
        return { text: run.run, paragraphIndex, ...(style ? { style: { ...style } } : {}), ...(run.link ? { link: { ...run.link } } : {}) };
      });
      lines.push(paragraphRuns.map((run) => run.text).join(""));
      if (runs.length > 0) runs.push({ text: "\n", paragraphIndex: paragraphIndex - 1 });
      runs.push(...paragraphRuns);
      metadata.push(paragraphMetadata);
    }
    return { text: lines.join("\n"), runs, paragraphs: metadata };
  }
  throw new ArtifactToolError("invalid_text", "text must be a string, string array, or text config");
}

export function pptxTextStyleOptions(style = {}) {
  const options = { ...style };
  if (options.typeface !== undefined || options.fontFace !== undefined) {
    options.fontFace = options.typeface ?? options.fontFace;
    delete options.typeface;
  }
  if (options.leading !== undefined) {
    options.lineSpacingMultiple ??= options.leading;
    delete options.leading;
  }
  if (options.wrap === "square") options.wrap = true;
  else if (options.wrap === "none") options.wrap = false;
  if (typeof options.autoFit === "string") {
    const fitModes = { none: "none", shrinkText: "shrink", resizeShapeToFitText: "resize" };
    if (fitModes[options.autoFit] !== undefined) options.fit = fitModes[options.autoFit];
    delete options.autoFit;
  }
  if (options.insets !== undefined) {
    const toPoints = (value) => Number(value) * 0.75;
    if (Number.isFinite(options.insets)) options.margin = toPoints(options.insets);
    else if (options.insets && typeof options.insets === "object") {
      const { top = 0, right = 0, bottom = 0, left = 0 } = options.insets;
      options.margin = [top, right, bottom, left].map(toPoints);
    }
    delete options.insets;
  }
  if (typeof options.underline === "string") {
    options.underline = options.underline === "none" ? false : { style: options.underline };
  }
  return options;
}

function setTextRangeStyle(model, start, end, patch) {
  const source = model.textRuns ?? [{ text: model.text ?? "" }];
  const next = [];
  let cursor = 0;
  for (const run of source) {
    const text = String(run.text ?? "");
    const runStart = cursor;
    const runEnd = cursor + text.length;
    cursor = runEnd;
    if (runEnd <= start || runStart >= end) {
      next.push(structuredClone(run));
      continue;
    }
    const from = Math.max(0, start - runStart);
    const to = Math.min(text.length, end - runStart);
    if (from > 0) next.push({ ...structuredClone(run), text: text.slice(0, from) });
    const styled = { ...structuredClone(run), text: text.slice(from, to), style: { ...(run.style ?? {}), ...patch } };
    if (patch.link === undefined && Object.hasOwn(patch, "link")) delete styled.link;
    else if (patch.link !== undefined) styled.link = structuredClone(patch.link);
    delete styled.style.link;
    if (Object.keys(styled.style).length === 0) delete styled.style;
    next.push(styled);
    if (to < text.length) next.push({ ...structuredClone(run), text: text.slice(to) });
  }
  model.textRuns = next;
}

function replaceTextRange(model, start, end, replacement) {
  const source = model.textRuns ?? [{ text: model.text ?? "" }];
  const before = [];
  const after = [];
  let cursor = 0;
  let inherited;
  for (const run of source) {
    const text = String(run.text ?? "");
    const runStart = cursor;
    const runEnd = cursor + text.length;
    cursor = runEnd;
    if (runStart < end && runEnd > start) inherited ??= structuredClone(run);
    if (runEnd <= start) before.push(structuredClone(run));
    else if (runStart >= end) after.push(structuredClone(run));
    else {
      if (runStart < start) before.push({ ...structuredClone(run), text: text.slice(0, start - runStart) });
      if (runEnd > end) after.unshift({ ...structuredClone(run), text: text.slice(end - runStart) });
    }
  }
  const inserted = { ...(inherited ?? {}), text: replacement };
  const next = [...before, ...(replacement ? [inserted] : []), ...after];
  model.textRuns = next;
  model.text = next.map((run) => run.text).join("");
}

export function textOptions(options = {}) {
  const { role, textStyle = {}, ...rest } = options;
  const defaults = role === "title"
    ? { x: 72, y: 48, w: 1136, h: 80, fontSize: 56, bold: true }
    : { x: 72, y: 144, w: 1136, h: 64, fontSize: 24 };
  return pptxTextStyleOptions({ ...defaults, ...rest, ...textStyle });
}

export class ShapeText {
  constructor(model) {
    this.model = model;
  }

  get style() {
    return { ...(this.model.options.textStyle ?? Object.fromEntries(
      ["fontSize", "fontFace", "bold", "italic", "color", "align", "valign"]
        .filter((key) => this.model.options[key] !== undefined)
        .map((key) => [key, this.model.options[key]]),
    )) };
  }

  set style(style) {
    if (!style || typeof style !== "object" || Array.isArray(style)) {
      throw new ArtifactToolError("invalid_text_style", "text style must be an object");
    }
    this.model.options.textStyle = { ...style };
  }

  get fontSize() { return this.style.fontSize; }
  set fontSize(value) { this.style = { ...this.style, fontSize: value }; }
  get color() { return this.style.color; }
  set color(value) { this.style = { ...this.style, color: value }; }
  get alignment() { return this.style.align; }
  set alignment(value) { this.style = { ...this.style, align: value }; }
  get verticalAlignment() { return this.style.valign; }
  set verticalAlignment(value) { this.style = { ...this.style, valign: value }; }
  get wrap() { return this.style.wrap; }
  set wrap(value) { this.style = { ...this.style, wrap: value }; }
  get autoFit() { return this.style.autoFit; }
  set autoFit(value) { this.style = { ...this.style, autoFit: value }; }
  get insets() { return this.style.insets; }
  set insets(value) { this.style = { ...this.style, insets: value }; }

  set(value) {
    const normalized = normalizeTextInput(value);
    this.model.text = normalized.text;
    if (normalized.runs) this.model.textRuns = normalized.runs;
    else delete this.model.textRuns;
    if (normalized.paragraphs) this.model.textParagraphs = normalized.paragraphs;
    else delete this.model.textParagraphs;
    if (normalized.style) this.model.options.textStyle = typeof normalized.style === "string"
      ? { ...(this.model.options.textStyle ?? {}), styleName: normalized.style }
      : { ...(this.model.options.textStyle ?? {}), ...normalized.style };
    return this;
  }

  get(search) {
    if (typeof search !== "string" || search.length === 0) {
      throw new ArtifactToolError("invalid_text_range", "text range search requires a non-empty string");
    }
    const start = this.toString().indexOf(search);
    return start < 0 ? undefined : new TextRange(this.model, start, start + search.length);
  }

  getRange(start, length) {
    if (!Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 0 || start + length > this.toString().length) {
      throw new ArtifactToolError("invalid_text_range", "text range start and length are outside the text");
    }
    return new TextRange(this.model, start, start + length);
  }

  replace(search, replacement) {
    if (typeof search !== "string" || typeof replacement !== "string" || search.length === 0) {
      throw new ArtifactToolError("invalid_text_range", "text replace requires non-empty search and string replacement");
    }
    const index = this.toString().indexOf(search);
    if (index >= 0) {
      replaceTextRange(this.model, index, index + search.length, replacement);
    }
    return this;
  }

  toString() {
    return this.model.text ?? "";
  }

  valueOf() {
    return this.toString();
  }
}

class TextRange {
  constructor(model, start, end) {
    this.model = model;
    this.start = start;
    this.end = end;
  }

  get text() { return this.model.text.slice(this.start, this.end); }
  set text(value) {
    if (typeof value !== "string") throw new ArtifactToolError("invalid_text", "text range value must be a string");
    replaceTextRange(this.model, this.start, this.end, value);
    this.end = this.start + value.length;
  }
  replace(search, replacement) {
    if (typeof search !== "string" || typeof replacement !== "string" || search.length === 0) {
      throw new ArtifactToolError("invalid_text_range", "text replace requires non-empty search and string replacement");
    }
    const index = this.text.indexOf(search);
    if (index >= 0) {
      const from = this.start + index;
      replaceTextRange(this.model, from, from + search.length, replacement);
      this.end += replacement.length - search.length;
    }
    return this;
  }
  get style() {
    const run = this.model.textRuns?.find((_run, index) => {
      const before = this.model.textRuns.slice(0, index).reduce((sum, item) => sum + item.text.length, 0);
      return before < this.end && before + _run.text.length > this.start;
    });
    return { ...(run?.style ?? {}) };
  }
  set style(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ArtifactToolError("invalid_text_style", "text range style must be an object");
    setTextRangeStyle(this.model, this.start, this.end, value);
  }
  get bold() { return this.style.bold; }
  set bold(value) { this.style = { bold: Boolean(value) }; }
  get italic() { return this.style.italic; }
  set italic(value) { this.style = { italic: Boolean(value) }; }
  get color() { return this.style.color; }
  set color(value) { this.style = { color: value }; }
  get fill() { return this.style.fill; }
  set fill(value) { this.style = { fill: value }; }
  get link() { return this.model.textRuns?.find((run) => run.link)?.link; }
  set link(value) {
    if (value !== undefined && (!value || typeof value.uri !== "string")) throw new ArtifactToolError("invalid_text_link", "text range link requires a uri");
    setTextRangeStyle(this.model, this.start, this.end, { link: value });
  }
  toString() { return this.text; }
}
