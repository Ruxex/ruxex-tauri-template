import { ArtifactToolError, parseRange } from "./a1-range.mjs";

const PRESET_GEOMETRIES = new Set([
  "line", "lineInv", "triangle", "rtTriangle", "rect", "diamond", "parallelogram", "trapezoid",
  "hexagon", "octagon", "plus", "star5", "star6", "star7", "star8", "star10", "star12", "star16",
  "star24", "star32", "roundRect", "round1Rect", "round2SameRect", "round2DiagRect", "snipRoundRect",
  "snip1Rect", "snip2SameRect", "snip2DiagRect", "plaque", "ellipse", "teardrop", "homePlate", "pieWedge",
  "pie", "blockArc", "donut", "noSmoking", "moon", "heart", "lightningBolt", "sun", "smileyFace",
  "irregularSeal1", "irregularSeal2", "foldedCorner", "bevel", "frame", "halfFrame", "corner", "diagStripe",
  "chord", "arc", "leftBracket", "rightBracket", "leftBrace", "rightBrace", "bracketPair", "bracePair",
  "straightConnector1", "bentConnector2", "bentConnector3", "bentConnector4", "bentConnector5", "curvedConnector2",
  "curvedConnector3", "curvedConnector4", "curvedConnector5", "callout1", "callout2", "callout3", "accentCallout1",
  "accentCallout2", "accentCallout3", "borderCallout1", "borderCallout2", "borderCallout3", "wedgeRectCallout",
  "wedgeRoundRectCallout", "wedgeEllipseCallout", "cloudCallout", "cloud", "wedgeRoundRectCallout", "leftRightArrow",
  "upDownArrow", "leftUpArrow", "leftRightUpArrow", "quadArrow", "leftArrow", "downArrow", "upArrow", "rightArrow",
  "notchedRightArrow", "bentUpArrow", "leftRightArrow", "uturnArrow", "leftUpArrow", "bentArrow", "curvedRightArrow",
  "curvedLeftArrow", "curvedUpArrow", "curvedDownArrow", "stripedRightArrow", "notchedRightArrow", "pentagon",
  "chevron", "rightArrow", "leftRightArrow", "circularArrow", "leftCircularArrow", "leftRightCircularArrow", "swooshArrow",
  "leftRightRibbon", "ribbon", "ribbon2", "ellipseRibbon", "ellipseRibbon2", "flowChartProcess", "flowChartDecision",
  "flowChartInputOutput", "flowChartPredefinedProcess", "flowChartInternalStorage", "flowChartDocument", "flowChartMultidocument",
  "flowChartTerminator", "flowChartPreparation", "flowChartManualInput", "flowChartManualOperation", "flowChartConnector",
  "flowChartPunchedCard", "flowChartPunchedTape", "flowChartSummingJunction", "flowChartOr", "flowChartCollate", "flowChartSort",
  "flowChartExtract", "flowChartMerge", "flowChartOfflineStorage", "flowChartOnlineStorage", "flowChartMagneticTape",
  "flowChartMagneticDisk", "flowChartMagneticDrum", "flowChartDisplay", "flowChartDelay", "flowChartAlternateProcess",
  "flowChartOffpageConnector", "actionButtonBlank", "actionButtonHome", "actionButtonHelp", "actionButtonInformation",
  "actionButtonForwardNext", "actionButtonBackPrevious", "actionButtonEnd", "actionButtonBeginning", "actionButtonReturn",
  "actionButtonDocument", "actionButtonSound", "actionButtonMovie", "gear6", "gear9", "funnel", "mathPlus", "mathMinus",
  "mathMultiply", "mathDivide", "mathEqual", "mathNotEqual", "bracketPair", "bracePair", "rect", "textbox",
]);

export class ShapeCollection {
  constructor(worksheet) { this.worksheet = worksheet; }

  add(options) {
    const geometry = options?.geometry ?? options?.type ?? "textbox";
    const legacy = !options?.anchor;
    const cell = options?.cell;
    const { row, col, rowOffsetPx = 0, colOffsetPx = 0 } = options?.anchor?.from ?? {};
    const { widthPx, heightPx } = options?.anchor?.extent ?? {};
    const width = legacy ? (options?.width ?? 192) : widthPx;
    const height = legacy ? (options?.height ?? 120) : heightPx;
    if (!PRESET_GEOMETRIES.has(geometry) || geometry === "custom") {
      throw new ArtifactToolError("unsupported_shape", `unsupported worksheet shape geometry: ${geometry}`);
    }
    let anchor;
    if (legacy) {
      if (typeof cell !== "string" || cell.includes(":")) throw new ArtifactToolError("invalid_shape", "textbox requires a single-cell A1 anchor");
      const parsed = parseRange(cell);
      anchor = { from: { row: parsed.start.row, col: parsed.start.column, rowOffsetPx: 0, colOffsetPx: 0 }, extent: { widthPx: width, heightPx: height } };
    } else {
      if (![row, col].every((value) => Number.isInteger(value) && value >= 0)
        || ![rowOffsetPx, colOffsetPx].every((value) => Number.isInteger(value) && value >= 0)
        || ![width, height].every((value) => Number.isFinite(value) && value > 0)) {
        throw new ArtifactToolError("invalid_shape", "shape anchor requires non-negative row/column and pixel offsets, and positive pixel dimensions");
      }
      anchor = { from: { row, col, rowOffsetPx, colOffsetPx }, extent: { widthPx: width, heightPx: height } };
    }
    const text = options?.text ?? "";
    const altText = options?.altText ?? "";
    if (typeof text !== "string" || text.length > 32_767) throw new ArtifactToolError("invalid_shape", "shape text must be a string of at most 32767 characters");
    if (!Number.isInteger(width) || width < 1 || width > 10_000 || !Number.isInteger(height) || height < 1 || height > 10_000) {
      throw new ArtifactToolError("invalid_shape", "shape width and height must be integers from 1 through 10000 pixels");
    }
    if (typeof altText !== "string" || altText.length > 4096) throw new ArtifactToolError("invalid_shape", "shape altText must be a string of at most 4096 characters");
    const shape = legacy
      ? { type: geometry, cell: parseRange(cell).reference, text, width, height, altText }
      : { type: geometry, text, width, height, altText, geometry, anchor, fill: options.fill, line: options.line };
    this.worksheet._shapeData.push(shape);
    return structuredClone(shape);
  }

  get items() { return this.worksheet._shapeData.map((shape) => structuredClone(shape)); }
  get length() { return this.worksheet._shapeData.length; }
}
