import { ArtifactToolError } from "../a1-range.mjs";

const presentationHelpIndex = [
  {
    name: "Presentation.create",
    category: "presentation",
    summary: "Create an editable local PowerPoint presentation model.",
    examples: [{ summary: "Create a deck", code: 'const presentation = Presentation.create({ title: "Review" });' }],
    notes: "The local exporter writes PPTX files through PptxGenJS.",
  },
  {
    name: "presentation.inspect",
    category: "presentation",
    summary: "Inspect source-model content and geometry with selectors or kind/search filters.",
    examples: [{ summary: "Select slide elements", code: 'await presentation.inspect({ select: "$.slides[*].elements[*]", include: ["id", "kind", "text"] });' }],
    notes: "Inspection does not measure rendered text overflow.",
  },
  {
    name: "presentation.resolve",
    category: "presentation",
    summary: "Resolve stable presentation, slide, or element IDs to editable facades.",
    examples: [{ summary: "Resolve an element", code: "const shape = presentation.resolve(elementId);" }],
    notes: "IDs remain stable for the lifetime of the in-memory model.",
  },
  {
    name: "presentation.render",
    category: "presentation",
    summary: "Render supported local slide elements to PNG, SVG, JPEG, or WebP with layout JSON metadata.",
    examples: [{ summary: "Preview one slide", code: "const preview = await presentation.render({ slide: 0 });" }],
    notes: "Unsupported imported PowerPoint objects are not reproduced in this preview.",
  },
  {
    name: "presentation.export",
    category: "presentation",
    summary: "Export an editable PPTX, raster or vector preview, PDF, or local layout JSON.",
    examples: [{ summary: "Export PPTX", code: 'const file = await presentation.export({ format: "pptx" });' }],
    notes: "PDF pages contain rasterized slide previews; use PPTX for editable presentation content.",
  },
  {
    name: "presentation.theme",
    category: "theme",
    summary: "Set the deck font and named theme colors.",
    examples: [{ summary: "Use a theme token", code: 'presentation.theme.colorScheme = { name: "Review", themeColors }; shape.fill = "accent1";' }],
    notes: "Named colors resolve in PPTX output and local preview; imported theme inheritance is not reconstructed.",
  },
  {
    name: "presentation.template",
    category: "templates",
    summary: "Get a cloned named template patch from the local presentation catalog.",
    examples: [{ summary: "Select a template", code: 'const template = presentation.template("agenda");' }],
    notes: "The local catalog contains title-slide, two-up, and agenda starter slides.",
  },
  {
    name: "presentation.apply",
    category: "templates",
    summary: "Apply a local template patch and append its editable slide content.",
    examples: [{ summary: "Apply a template", code: 'presentation.apply(presentation.template("agenda"));' }],
    notes: "The local patch format creates one editable slide from its text elements.",
  },
  {
    name: "presentation.layouts.add",
    category: "layouts",
    summary: "Create a named local layout with editable placeholders.",
    examples: [{ summary: "Define a title placeholder", code: 'presentation.layouts.add("Title Body").placeholders.add({ type: "title", index: 0, geometry: "textbox", position });' }],
    notes: "Placeholders are slide-owned content in exported PPTX, not master-inherited elements.",
  },
  {
    name: "slides.add",
    category: "slides",
    summary: "Append a slide to the presentation.",
    examples: [{ summary: "Add a slide", code: "const slide = presentation.slides.add({ layout: \"wide\" });" }],
    notes: "Custom placeholders and imported supported inherited artwork are written through the local layout/master hierarchy.",
  },
  {
    name: "slides.insert",
    category: "slides",
    summary: "Insert a slide after an index or slide facade.",
    examples: [{ summary: "Insert after the first slide", code: "const { slide, index } = presentation.slides.insert({ after: 0 });" }],
    notes: "Returns the new slide and its zero-based index.",
  },
  {
    name: "slide.shapes.add",
    category: "shapes",
    summary: "Add an editable textbox or preset shape with pixel geometry and optional text.",
    examples: [{ summary: "Add a labeled shape", code: 'slide.shapes.add({ geometry: "roundRect", text: "Status", position: { left: 24, top: 24, width: 180, height: 64 } });' }],
    notes: "Shape text is embedded in its PPTX shape. Only the local preset geometry set is supported.",
  },
  {
    name: "slide.shapes.getConnectionSiteIndex",
    category: "shapes",
    summary: "Get one of four cardinal connector sites for a shape.",
    examples: [{ summary: "Find the right-side connection site", code: 'const fromIdx = slide.shapes.getConnectionSiteIndex(source, "right");' }],
    notes: "The local model uses top, right, bottom, and left sites for every geometry.",
  },
  {
    name: "slide.tables.add",
    category: "tables",
    summary: "Add an editable rectangular table.",
    examples: [{ summary: "Add a table", code: 'slide.tables.add({ rows: [["Area", "Status"], ["Schedule", "On track"]], position });' }],
    notes: "Cells support fill/text style, range block assignment, per-edge borders, merge/unmerge, and row or column insertion/deletion.",
  },
  {
    name: "table.getCell",
    category: "tables",
    summary: "Read or update a table cell value, fill, and basic text style.",
    examples: [{ summary: "Update a cell", code: 'table.getCell(1, 1).value = "At risk"; table.getCell(0, 1).fill = "#DCEAFE";' }],
    notes: "Row and column indexes are zero-based. Use table.cells.block() for range styling and table.merge() for rectangular merges.",
  },
  {
    name: "slide.images.add",
    category: "images",
    summary: "Add a local image file to a slide.",
    examples: [{ summary: "Add an image", code: 'slide.images.add({ src: "/absolute/path/logo.png", position, altText: "Logo" });' }],
    notes: "Choose a box matching the image aspect ratio to avoid distortion.",
  },
  {
    name: "slide.charts.add",
    category: "charts",
    summary: "Add an editable native PowerPoint chart from series data.",
    examples: [{ summary: "Add a chart", code: 'slide.charts.add({ type: "bar", series: [{ name: "Revenue", labels: ["Q1", "Q2"], values: [12, 18] }], position });' }],
    notes: "The SVG preview simplifies native chart styling.",
  },
];

export const presentationTemplates = [
  {
    name: "title-slide",
    summary: "Title and subtitle slide with centered text boxes.",
    elements: [
      { kind: "text", text: "Presentation title", position: { left: 120, top: 250, width: 1040, height: 100 }, style: { fontSize: 56, bold: true, align: "center" } },
      { kind: "text", text: "Subtitle", position: { left: 160, top: 370, width: 960, height: 56 }, style: { fontSize: 28, align: "center" } },
    ],
  },
  {
    name: "two-up",
    summary: "Two-column slide with left and right content areas.",
    elements: [
      { kind: "text", text: "Slide title", position: { left: 72, top: 48, width: 1136, height: 72 }, style: { fontSize: 42, bold: true } },
      { kind: "text", text: "Left column", position: { left: 72, top: 160, width: 520, height: 440 }, style: { fontSize: 24 } },
      { kind: "text", text: "Right column", position: { left: 688, top: 160, width: 520, height: 440 }, style: { fontSize: 24 } },
    ],
  },
  {
    name: "agenda",
    summary: "Agenda slide with a title and list body.",
    elements: [
      { kind: "text", text: "Agenda", position: { left: 72, top: 48, width: 1136, height: 72 }, style: { fontSize: 42, bold: true } },
      { kind: "text", text: "Topic one\nTopic two\nTopic three", position: { left: 96, top: 170, width: 1088, height: 430 }, style: { fontSize: 30 } },
    ],
  },
].map((template) => ({ kind: "template", ...template }));

const presentationTemplateHelpIndex = presentationTemplates.map(({ name, summary }) => ({
  kind: "template",
  name,
  summary,
  examples: [{ summary: `Apply the ${name} template`, code: `presentation.apply(presentation.template("${name}"));` }],
}));

export function queryPresentationHelp(query = "*", options = {}) {
  if (typeof query !== "string" || !options || typeof options !== "object" || Array.isArray(options)) {
    throw new ArtifactToolError("invalid_help_query", "presentation help expects a query string and options object");
  }
  const include = options.include ?? ["category", "summary", "examples", "notes"];
  if (!Array.isArray(include) || include.some((field) => typeof field !== "string")) {
    throw new ArtifactToolError("invalid_help_query", "presentation help include must be an array of field names");
  }
  if (options.maxChars !== undefined && (!Number.isSafeInteger(options.maxChars) || options.maxChars < 1)) {
    throw new ArtifactToolError("invalid_help_query", "presentation help maxChars must be a positive integer");
  }
  if (options.search !== undefined && (typeof options.search !== "string" || options.search.length === 0)) {
    throw new ArtifactToolError("invalid_help_query", "presentation help search must be a non-empty string");
  }
  const patternSource = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("\\*", ".*").replaceAll("\\?", ".");
  const pattern = new RegExp(`^${patternSource}$`, "i");
  const templateListingQuery = query.toLowerCase() === "template*";
  const records = [...presentationHelpIndex.map((entry) => ({ kind: "api", ...entry })), ...presentationTemplateHelpIndex]
    .filter((entry) => templateListingQuery ? entry.kind === "template" : pattern.test(entry.name))
    .filter((entry) => options.search === undefined || JSON.stringify(entry).toLowerCase().includes(options.search.toLowerCase()))
    .map((entry) => {
      const enriched = { ...entry, index: { kind: entry.kind, name: entry.name, category: entry.category, summary: entry.summary } };
      return {
        name: entry.name,
        kind: entry.kind,
        ...Object.fromEntries(include.filter((field) => field in enriched).map((field) => [field, enriched[field]])),
      };
    });
  let ndjson = records.map((record) => JSON.stringify(record)).join("\n");
  const truncated = options.maxChars !== undefined && ndjson.length > options.maxChars;
  if (truncated) ndjson = `${ndjson.slice(0, Math.max(0, options.maxChars - 1))}…`;
  return { records, recordCount: records.length, ndjson, ...(truncated ? { truncated: true } : {}) };
}
