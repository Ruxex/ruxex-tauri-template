import PptxGenJS from "pptxgenjs";

const pptxShapeTypes = new Set(Object.keys(new PptxGenJS().ShapeType));

export const supportedShapes = new Set([...pptxShapeTypes, "rect", "roundRect", "ellipse", "line", "custom"]);

export const supportedChartTypes = new Set(Object.keys(new PptxGenJS().ChartType));

export const pixelsPerInch = 96;

export const defaultThemeColors = {
  accent1: "#4472C4", accent2: "#ED7D31", accent3: "#A5A5A5", accent4: "#FFC000", accent5: "#5B9BD5", accent6: "#70AD47",
  bg1: "#FFFFFF", bg2: "#E7E6E6", tx1: "#000000", tx2: "#44546A", dk1: "#000000", dk2: "#44546A",
  lt1: "#FFFFFF", lt2: "#E7E6E6", hlink: "#0563C1", folHlink: "#954F72",
};
