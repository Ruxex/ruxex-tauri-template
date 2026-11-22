import { ArtifactToolError, parseRange } from "./a1-range.mjs";
import { validateColor } from "./workbook-validation.mjs";
import { rangeAddress } from "./workbook-address.mjs";

function chartSeriesFromRanges(worksheet, input, chartType = undefined) {
  const ranges = Array.isArray(input) ? input : [input];
  if (ranges.length < 1 || ranges.some((range) => !range || range.worksheet !== worksheet || !range.bounds)) {
    throw new ArtifactToolError("invalid_chart", "chart source must be one or more ranges from the same worksheet");
  }
  const hasHeaders = ranges.every((range) => range.bounds.rows > 1 && typeof range.values[0][0] === "string");
  const headerOffset = hasHeaders ? 1 : 0;
  if (chartType === "bubble") {
    if (Array.isArray(input)) {
      if (ranges.length < 3 || ranges.length % 3 !== 0
        || ranges.some((range) => range.bounds.columns !== 1 || range.bounds.rows !== ranges[0].bounds.rows)) {
        throw new ArtifactToolError("invalid_chart", "bubble chart sources require matching single-column X, Y, and size ranges in groups of three");
      }
      return Array.from({ length: ranges.length / 3 }, (_value, index) => {
        const x = ranges[index * 3];
        const y = ranges[index * 3 + 1];
        const size = ranges[index * 3 + 2];
        const startRow = x.bounds.start.row + headerOffset;
        const endRow = x.bounds.end.row;
        return {
          name: hasHeaders ? y.values[0][0] : null,
          categories: rangeAddress(startRow, x.bounds.start.column, endRow, x.bounds.start.column),
          values: rangeAddress(startRow, y.bounds.start.column, endRow, y.bounds.start.column),
          bubbleSizes: rangeAddress(startRow, size.bounds.start.column, endRow, size.bounds.start.column),
        };
      });
    }
    const source = ranges[0];
    if (source.bounds.columns < 3 || source.bounds.columns % 3 !== 0) {
      throw new ArtifactToolError("invalid_chart", "contiguous bubble chart sources require X, Y, and size columns for each series");
    }
    const startRow = source.bounds.start.row + headerOffset;
    const endRow = source.bounds.end.row;
    return Array.from({ length: source.bounds.columns / 3 }, (_value, index) => {
      const xColumn = source.bounds.start.column + index * 3;
      const yColumn = xColumn + 1;
      const sizeColumn = xColumn + 2;
      return {
        name: hasHeaders ? source.values[0][index * 3 + 1] : null,
        categories: rangeAddress(startRow, xColumn, endRow, xColumn),
        values: rangeAddress(startRow, yColumn, endRow, yColumn),
        bubbleSizes: rangeAddress(startRow, sizeColumn, endRow, sizeColumn),
      };
    });
  }
  const startRow = ranges[0].bounds.start.row + headerOffset;
  const endRow = ranges[0].bounds.end.row;
  if (endRow < startRow) throw new ArtifactToolError("invalid_chart", "chart source must include a header and at least one data row or contain data rows");

  let categoryRange;
  let valueRanges;
  if (Array.isArray(input)) {
    const expectedRows = ranges[0].bounds.rows;
    if (ranges.some((range) => range.bounds.columns !== 1 || range.bounds.rows !== expectedRows)) {
      throw new ArtifactToolError("invalid_chart", "nonadjacent chart ranges must be single columns with matching row counts");
    }
    categoryRange = ranges[0];
    valueRanges = ranges.slice(1);
    if (!valueRanges.length) throw new ArtifactToolError("invalid_chart", "nonadjacent chart sources require categories and at least one value range");
    const dataStartRow = categoryRange.bounds.start.row + headerOffset;
    const dataEndRow = categoryRange.bounds.end.row;
    return valueRanges.map((range) => ({
      name: hasHeaders ? range.values[0][0] : null,
      categories: rangeAddress(dataStartRow, categoryRange.bounds.start.column, dataEndRow, categoryRange.bounds.start.column),
      values: rangeAddress(dataStartRow, range.bounds.start.column, dataEndRow, range.bounds.start.column),
    }));
  }

  const source = ranges[0];
  if (source.bounds.columns < 2) throw new ArtifactToolError("invalid_chart", "contiguous chart sources require a category column and at least one value column");
  const dataStartRow = source.bounds.start.row + headerOffset;
  const dataEndRow = source.bounds.end.row;
  categoryRange = rangeAddress(dataStartRow, source.bounds.start.column, dataEndRow, source.bounds.start.column);
  valueRanges = Array.from({ length: source.bounds.columns - 1 }, (_value, index) => {
    const column = source.bounds.start.column + index + 1;
    return {
      name: hasHeaders ? source.values[0][index + 1] : null,
      categories: categoryRange,
      values: rangeAddress(dataStartRow, column, dataEndRow, column),
    };
  });
  return valueRanges;
}

class WorksheetChartSeries {
  constructor(data) { this.data = data; }
  get name() { return this.data.name; }
  get formula() { return this.data.values; }
  get categoryFormula() { return this.data.categories; }
  get bubbleSizes() { return this.data.bubbleSizes ?? null; }
  set bubbleSizes(value) {
    if (value === null) {
      delete this.data.bubbleSizes;
      return;
    }
    const sizeRange = parseRange(value);
    const categoryRange = parseRange(this.data.categories);
    const valueRange = parseRange(this.data.values);
    const points = categoryRange.rows * categoryRange.columns;
    if (valueRange.rows * valueRange.columns !== points || sizeRange.rows * sizeRange.columns !== points) {
      throw new ArtifactToolError("invalid_chart", "bubble X, Y, and size ranges must have matching point counts");
    }
    this.data.bubbleSizes = value;
  }
  get fill() { return this.data.fill ?? null; }
  set fill(value) {
    validateColor(value);
    this.data.fill = value;
  }
  get line() { return this.data.line ? structuredClone(this.data.line) : null; }
  set line(value) {
    if (value === null) {
      delete this.data.line;
      return;
    }
    this.data.line = validateChartSeriesLine(value);
  }
}

function validateChartSeriesLine(value) {
  const supported = new Set(["fill", "style", "color", "width", "dashType"]);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !supported.has(key))) {
    throw new ArtifactToolError("invalid_chart", "series line supports fill, style, color, width, and dashType");
  }
  const line = {};
  for (const key of ["fill", "color"]) {
    if (value[key] !== undefined) {
      validateColor(value[key]);
      line[key] = value[key];
    }
  }
  if (value.width !== undefined) {
    const quarterPoints = value.width * 4;
    if (!Number.isFinite(value.width) || value.width < 0.25 || value.width > 1584 || Math.abs(quarterPoints - Math.round(quarterPoints)) > 1e-8) {
      throw new ArtifactToolError("invalid_chart", "series line width must use 0.25 point increments from 0.25 through 1584");
    }
    line.width = value.width;
  }
  if (value.dashType !== undefined) {
    if (!new Set(["solid", "roundDot", "squareDot", "dash", "dashDot", "longDash", "longDashDot", "longDashDotDot"]).has(value.dashType)) {
      throw new ArtifactToolError("invalid_chart", "series line dashType is unsupported");
    }
    line.dashType = value.dashType;
  }
  if (value.style !== undefined) {
    if (!new Set(["solid", "dashed"]).has(value.style)) {
      throw new ArtifactToolError("invalid_chart", "series line style must be solid or dashed");
    }
    line.style = value.style;
  }
  if (line.fill !== undefined && line.color !== undefined && line.fill !== line.color) {
    throw new ArtifactToolError("invalid_chart", "series line fill and color must match when both are supplied");
  }
  if (line.style !== undefined && line.dashType !== undefined
    && (line.style === "solid") !== (line.dashType === "solid")) {
    throw new ArtifactToolError("invalid_chart", "series line style and dashType conflict");
  }
  if (!Object.keys(line).length) throw new ArtifactToolError("invalid_chart", "series line requires at least one option");
  return line;
}

class WorksheetChartTitle {
  constructor(data, key) { this.data = data; this.key = key; }
  get text() { return this.data[this.key] ?? ""; }
  set text(value) {
    if (typeof value !== "string" || value.length > 255) throw new ArtifactToolError("invalid_chart", "chart title text must be a string of at most 255 characters");
    this.data[this.key] = value;
  }
}

function validateChartTextStyle(value) {
  const supported = new Set(["fontSize", "typeface", "color", "bold", "italic"]);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !supported.has(key))) {
    throw new ArtifactToolError("invalid_chart", "chart textStyle supports fontSize, typeface, color, bold, and italic");
  }
  const style = {};
  if (value.fontSize !== undefined) {
    if (!Number.isFinite(value.fontSize) || value.fontSize <= 0 || value.fontSize > 512) throw new ArtifactToolError("invalid_chart", "chart fontSize must be greater than 0 and at most 512 pixels");
    style.fontSize = value.fontSize;
  }
  if (value.typeface !== undefined) {
    if (typeof value.typeface !== "string" || !value.typeface.trim() || value.typeface.length > 255) throw new ArtifactToolError("invalid_chart", "chart typeface must be a non-empty string of at most 255 characters");
    style.typeface = value.typeface.trim();
  }
  if (value.color !== undefined) {
    validateColor(value.color);
    style.color = value.color;
  }
  for (const key of ["bold", "italic"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") throw new ArtifactToolError("invalid_chart", `chart ${key} must be boolean`);
    if (value[key] !== undefined) style[key] = value[key];
  }
  return style;
}

function validateChartDataLabels(value, chartType) {
  const supported = new Set(["showValue", "showCategoryName", "showSeriesName", "showPercentage", "position", "separator", "numberFormatCode"]);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !supported.has(key))) {
    throw new ArtifactToolError("invalid_chart", "dataLabels supports value/category/series/percentage display, position, separator, and numberFormatCode");
  }
  const labels = {};
  for (const key of ["showValue", "showCategoryName", "showSeriesName", "showPercentage"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") {
      throw new ArtifactToolError("invalid_chart", `dataLabels ${key} must be boolean`);
    }
    if (value[key] !== undefined) labels[key] = value[key];
  }
  if (!Object.values(labels).some(Boolean)) {
    throw new ArtifactToolError("invalid_chart", "dataLabels must enable at least one label value");
  }
  if (labels.showPercentage && !["pie", "doughnut"].includes(chartType)) {
    throw new ArtifactToolError("invalid_chart", "percentage labels are supported only for pie and doughnut charts");
  }
  if (value.position !== undefined) {
    if (!new Set(["default", "center", "right", "left", "above", "below", "insideBase", "insideEnd", "outsideEnd", "bestFit"]).has(value.position)) {
      throw new ArtifactToolError("invalid_chart", "data label position is unsupported");
    }
    labels.position = value.position;
  }
  if (value.separator !== undefined) {
    if (typeof value.separator !== "string" || !new Set([",", ";", ".", " ", "\n"]).has(value.separator)) {
      throw new ArtifactToolError("invalid_chart", "data label separator must be a comma, semicolon, period, space, or newline");
    }
    labels.separator = value.separator;
  }
  if (value.numberFormatCode !== undefined) {
    if (typeof value.numberFormatCode !== "string" || !value.numberFormatCode || value.numberFormatCode.length > 255) {
      throw new ArtifactToolError("invalid_chart", "data label numberFormatCode must be a non-empty string of at most 255 characters");
    }
    labels.numberFormatCode = value.numberFormatCode;
  }
  return labels;
}

class WorksheetChartTextStyle {
  constructor(data, key, canSet = () => true) {
    this.data = data;
    this.key = key;
    this.canSet = canSet;
  }

  get settings() { return this.data[this.key] ?? {}; }
  setProperty(key, value) {
    if (!this.canSet()) throw new ArtifactToolError("invalid_chart", "set the chart title before applying titleTextStyle");
    const style = validateChartTextStyle({ ...this.settings, [key]: value });
    this.data[this.key] = style;
  }

  get fontSize() { return this.settings.fontSize; }
  set fontSize(value) { this.setProperty("fontSize", value); }
  get typeface() { return this.settings.typeface; }
  set typeface(value) { this.setProperty("typeface", value); }
  get color() { return this.settings.color; }
  set color(value) { this.setProperty("color", value); }
  get bold() { return this.settings.bold; }
  set bold(value) { this.setProperty("bold", value); }
  get italic() { return this.settings.italic; }
  set italic(value) { this.setProperty("italic", value); }
}

class WorksheetChartAxis {
  constructor(data, key, titleKey) {
    this.data = data;
    this.key = key;
    this.title = new WorksheetChartTitle(data, titleKey);
  }

  get settings() {
    this.data[this.key] ??= {};
    return this.data[this.key];
  }

  get numberFormatCode() { return this.settings.numberFormatCode ?? ""; }
  set numberFormatCode(value) {
    if (typeof value !== "string" || !value || value.length > 255) throw new ArtifactToolError("invalid_chart", "axis numberFormatCode must be a non-empty string of at most 255 characters");
    this.settings.numberFormatCode = value;
    this.settings.numberFormatSourceLinked = false;
  }

  get numberFormatSourceLinked() { return this.settings.numberFormatSourceLinked ?? !this.settings.numberFormatCode; }
  set numberFormatSourceLinked(value) {
    if (typeof value !== "boolean") throw new ArtifactToolError("invalid_chart", "axis numberFormatSourceLinked must be boolean");
    if (value && this.settings.numberFormatCode) throw new ArtifactToolError("unsupported_chart_option", "custom axis number formats cannot be linked to the source in the local XLSX writer");
    this.settings.numberFormatSourceLinked = value;
  }

  get minimumScale() { return this.settings.minimumScale ?? null; }
  set minimumScale(value) {
    if (this.key !== "yAxis") throw new ArtifactToolError("unsupported_chart_option", "scale bounds are supported only for value axes");
    if (!Number.isFinite(value)) throw new ArtifactToolError("invalid_chart", "axis minimumScale must be a finite number");
    if (this.maximumScale !== null && value >= this.maximumScale) throw new ArtifactToolError("invalid_chart", "axis minimumScale must be less than maximumScale");
    this.settings.minimumScale = value;
  }

  get maximumScale() { return this.settings.maximumScale ?? null; }
  set maximumScale(value) {
    if (this.key !== "yAxis") throw new ArtifactToolError("unsupported_chart_option", "scale bounds are supported only for value axes");
    if (!Number.isFinite(value)) throw new ArtifactToolError("invalid_chart", "axis maximumScale must be a finite number");
    if (this.minimumScale !== null && value <= this.minimumScale) throw new ArtifactToolError("invalid_chart", "axis maximumScale must be greater than minimumScale");
    this.settings.maximumScale = value;
  }

  get majorUnit() { return this.settings.majorUnit ?? null; }
  set majorUnit(value) {
    if (this.key !== "yAxis") throw new ArtifactToolError("unsupported_chart_option", "majorUnit is supported only for value axes");
    if (!Number.isFinite(value) || value <= 0) throw new ArtifactToolError("invalid_chart", "axis majorUnit must be a finite positive number");
    this.settings.majorUnit = value;
  }

  get tickLabelInterval() { return this.settings.tickLabelInterval ?? null; }
  set tickLabelInterval(value) {
    if (this.key !== "xAxis") throw new ArtifactToolError("unsupported_chart_option", "tickLabelInterval is supported only for category axes");
    if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new ArtifactToolError("invalid_chart", "axis tickLabelInterval must be an integer from 1 through 65535");
    this.settings.tickLabelInterval = value;
  }

  get textStyle() { return structuredClone(this.settings.textStyle ?? {}); }
  set textStyle(value) { this.settings.textStyle = validateChartTextStyle(value); }
  configure(options) {
    const supported = new Set(["axisType", "numberFormatCode", "numberFormatSourceLinked", "tickLabelInterval", "textStyle", "minimumScale", "maximumScale", "majorUnit"]);
    if (!options || typeof options !== "object" || Array.isArray(options) || Object.keys(options).some((key) => !supported.has(key))) {
      throw new ArtifactToolError("invalid_chart", "axis options contain an unsupported setting");
    }
    const expectedAxis = this.key === "xAxis" ? "textAxis" : "valueAxis";
    if (options.axisType !== undefined && options.axisType !== expectedAxis) throw new ArtifactToolError("unsupported_chart_option", `only ${expectedAxis} is supported for ${this.key}`);
    const hasBounds = options.minimumScale !== undefined || options.maximumScale !== undefined;
    if (hasBounds || options.majorUnit !== undefined) {
      if (this.key !== "yAxis") throw new ArtifactToolError("unsupported_chart_option", "scale bounds and majorUnit are supported only for value axes");
    }
    if (options.majorUnit !== undefined && (!Number.isFinite(options.majorUnit) || options.majorUnit <= 0)) {
      throw new ArtifactToolError("invalid_chart", "axis majorUnit must be a finite positive number");
    }
    const minimumScale = options.minimumScale ?? this.minimumScale;
    const maximumScale = options.maximumScale ?? this.maximumScale;
    if (minimumScale !== null && !Number.isFinite(minimumScale)) throw new ArtifactToolError("invalid_chart", "axis minimumScale must be a finite number");
    if (maximumScale !== null && !Number.isFinite(maximumScale)) throw new ArtifactToolError("invalid_chart", "axis maximumScale must be a finite number");
    if (minimumScale !== null && maximumScale !== null && minimumScale >= maximumScale) throw new ArtifactToolError("invalid_chart", "axis minimumScale must be less than maximumScale");
    if (options.minimumScale !== undefined) this.settings.minimumScale = options.minimumScale;
    if (options.maximumScale !== undefined) this.settings.maximumScale = options.maximumScale;
    if (options.numberFormatCode !== undefined) this.numberFormatCode = options.numberFormatCode;
    if (options.numberFormatSourceLinked !== undefined) this.numberFormatSourceLinked = options.numberFormatSourceLinked;
    if (options.tickLabelInterval !== undefined) this.tickLabelInterval = options.tickLabelInterval;
    if (options.textStyle !== undefined) this.textStyle = options.textStyle;
    if (options.majorUnit !== undefined) this.majorUnit = options.majorUnit;
  }
}

class WorksheetChart {
  constructor(data, worksheet) {
    this.data = data;
    this.worksheet = worksheet;
    this.series = { get items() { return data.series.map((item) => new WorksheetChartSeries(item)); } };
  }

  get isNullObject() { return false; }
  get name() { return `Chart ${this.worksheet._chartData.indexOf(this.data) + 1}`; }
  get type() { return this.data.type; }
  get categories() {
    const reference = this.data.series[0]?.categories;
    return reference ? this.worksheet.getRange(reference).values.flat() : [];
  }
  get position() { return this.data.position; }
  get title() { return new WorksheetChartTitle(this.data, "title"); }
  get titleTextStyle() { return new WorksheetChartTextStyle(this.data, "titleTextStyle", () => Boolean(this.data.title)); }
  set title(value) {
    if (typeof value !== "string" || value.length > 255) throw new ArtifactToolError("invalid_chart", "chart title must be a string of at most 255 characters");
    this.data.title = value;
  }

  get legend() { return this.data.legend ?? { visible: true, position: "bottom" }; }
  get hasLegend() { return this.legend.visible; }
  set hasLegend(value) {
    if (typeof value !== "boolean") throw new ArtifactToolError("invalid_chart", "chart hasLegend must be boolean");
    this.legend = { ...this.legend, visible: value };
  }
  set legend(value) {
    const supported = new Set(["visible", "position", "textStyle"]);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !supported.has(key))) {
      throw new ArtifactToolError("invalid_chart", "legend supports only visible and position options");
    }
    const visible = value.visible ?? this.data.legend?.visible ?? true;
    const position = value.position ?? this.data.legend?.position ?? "bottom";
    if (typeof visible !== "boolean" || !["top", "bottom", "left", "right", "topRight"].includes(position)) {
      throw new ArtifactToolError("invalid_chart", "legend visible must be boolean and position must be top, bottom, left, right, or topRight");
    }
    this.data.legend = {
      visible,
      position,
      ...(value.textStyle !== undefined ? { textStyle: validateChartTextStyle(value.textStyle) } : this.data.legend?.textStyle ? { textStyle: this.data.legend.textStyle } : {}),
    };
  }

  get xAxis() { return new WorksheetChartAxis(this.data, "xAxis", "xAxisTitle"); }
  set xAxis(value) { this.xAxis.configure(value); }
  get yAxis() { return new WorksheetChartAxis(this.data, "yAxis", "yAxisTitle"); }
  set yAxis(value) { this.yAxis.configure(value); }
  get dataLabels() { return this.data.dataLabels ? structuredClone(this.data.dataLabels) : null; }
  set dataLabels(value) { this.data.dataLabels = validateChartDataLabels(value, this.data.type); }

  setPosition(startCell, endCell) {
    const start = parseRange(startCell);
    const end = parseRange(endCell);
    if (start.rows !== 1 || start.columns !== 1 || end.rows !== 1 || end.columns !== 1
      || end.start.row < start.start.row || end.start.column < start.start.column) {
      throw new ArtifactToolError("invalid_chart", "chart position requires top-left and bottom-right cell addresses");
    }
    this.data.position = rangeAddress(start.start.row, start.start.column, end.start.row, end.start.column);
    return this;
  }

  setData(source) {
    this.data.series = chartSeriesFromRanges(this.worksheet, source, this.data.type);
    return this;
  }
}

export class ChartCollection {
  constructor(worksheet) {
    this.worksheet = worksheet;
  }

  add(options, source = undefined) {
    if (typeof options === "string") {
      options = {
        type: options,
        position: "A1",
        series: chartSeriesFromRanges(this.worksheet, source, options),
      };
    }
    if (!options || typeof options !== "object") {
      throw new ArtifactToolError("invalid_chart", "chart options must be an object");
    }
    const allowed = [
      "area", "areaStacked", "areaPercentStacked", "bar", "barStacked", "barPercentStacked",
      "column", "columnStacked", "columnPercentStacked", "line", "lineStacked", "linePercentStacked",
      "pie", "doughnut", "radar", "radarWithMarkers", "radarFilled", "scatter", "scatterStraight",
      "scatterStraightWithMarkers", "scatterSmooth", "scatterSmoothWithMarkers", "stock", "bubble",
    ];
    if (!allowed.includes(options.type)) {
      throw new ArtifactToolError("invalid_chart", `unsupported chart type: ${options.type}`);
    }
    const position = parseRange(options.position);
    if (!Array.isArray(options.series) || options.series.length === 0) {
      throw new ArtifactToolError("invalid_chart", "chart requires at least one series");
    }
    const series = options.series.map((item) => {
      if (!item || typeof item !== "object") throw new ArtifactToolError("invalid_chart", "chart series must be objects");
      parseRange(item.categories);
      parseRange(item.values);
      if (options.type === "bubble") {
        if (typeof item.bubbleSizes !== "string") throw new ArtifactToolError("invalid_chart", "bubble chart series require a bubbleSizes range");
        const categoriesRange = parseRange(item.categories);
        const valuesRange = parseRange(item.values);
        const sizesRange = parseRange(item.bubbleSizes);
        const points = categoriesRange.rows * categoriesRange.columns;
        if (valuesRange.rows * valuesRange.columns !== points || sizesRange.rows * sizesRange.columns !== points) {
          throw new ArtifactToolError("invalid_chart", "bubble X, Y, and size ranges must have matching point counts");
        }
      } else if (item.bubbleSizes !== undefined) {
        throw new ArtifactToolError("invalid_chart", "bubbleSizes is only valid for bubble charts");
      }
      if (item.fill !== undefined) validateColor(item.fill);
      return {
        name: item.name ?? null,
        categories: item.categories,
        values: item.values,
        ...(item.bubbleSizes !== undefined ? { bubbleSizes: item.bubbleSizes } : {}),
        ...(item.fill !== undefined ? { fill: item.fill } : {}),
        ...(item.line !== undefined ? { line: validateChartSeriesLine(item.line) } : {}),
      };
    });
    if (options.type === "stock" && ![3, 4].includes(series.length)) {
      throw new ArtifactToolError("invalid_chart", "stock charts require three or four series in high-low-close or open-high-low-close order");
    }
    if (options.type === "stock") {
      const categories = series.map((item) => parseRange(item.categories));
      const first = categories[0];
      const sameCategoryRange = (range) => range.start.row === first.start.row
        && range.start.column === first.start.column
        && range.end.row === first.end.row
        && range.end.column === first.end.column;
      if (categories.some((range) => !sameCategoryRange(range))) {
        throw new ArtifactToolError("invalid_chart", "stock chart series must use the same category range");
      }
      if (first.rows > 1 && first.columns > 1) {
        throw new ArtifactToolError("invalid_chart", "stock chart categories must be a single row or column");
      }
      const categoryPoints = first.rows * first.columns;
      if (series.some((item) => {
        const range = parseRange(item.values);
        return range.rows * range.columns !== categoryPoints;
      })) {
        throw new ArtifactToolError("invalid_chart", "stock chart value ranges must match the category point count");
      }
    }
    for (const key of ["title", "xAxisTitle", "yAxisTitle"]) {
      if (options[key] !== undefined && (typeof options[key] !== "string" || options[key].length > 255)) {
        throw new ArtifactToolError("invalid_chart", `${key} must be a string of at most 255 characters`);
      }
    }
    let legend;
    if (options.legend !== undefined) {
      if (!options.legend || typeof options.legend !== "object" || Array.isArray(options.legend)) {
        throw new ArtifactToolError("invalid_chart", "legend must be an options object");
      }
      const visible = options.legend.visible ?? true;
      const position = options.legend.position ?? "right";
      if (typeof visible !== "boolean" || !["top", "bottom", "left", "right", "topRight"].includes(position)) {
        throw new ArtifactToolError("invalid_chart", "legend visible must be boolean and position must be top, bottom, left, right, or topRight");
      }
      legend = { visible, position };
    }
    const chart = {
      type: options.type,
      position: position.reference,
      series,
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(options.xAxisTitle !== undefined ? { xAxisTitle: options.xAxisTitle } : {}),
      ...(options.yAxisTitle !== undefined ? { yAxisTitle: options.yAxisTitle } : {}),
      ...(legend ? { legend } : {}),
      ...(options.dataLabels !== undefined ? { dataLabels: validateChartDataLabels(options.dataLabels, options.type) } : {}),
    };
    this.worksheet._chartData.push(chart);
    return new WorksheetChart(chart, this.worksheet);
  }

  getItemOrNullObject(name) {
    const chart = this.worksheet._chartData.find((item, index) =>
      item.name === name || `Chart ${index + 1}` === name);
    return chart ? new WorksheetChart(chart, this.worksheet) : { isNullObject: true };
  }

  deleteAll() { this.worksheet._chartData = []; }

  get items() {
    return [...this.worksheet._chartData];
  }
}
