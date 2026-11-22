import { ArtifactToolError } from "./a1-range.mjs";
import { normalizeConditionalThreshold, validateConditionalColors, validateConditionalFormat } from "./workbook-validation.mjs";

export class ConditionalFormatCollection {
  constructor(worksheet, range = null) {
    this.worksheet = worksheet;
    this.range = range;
  }

  add(ruleType, options) {
    if (ruleType === "timePeriod") {
      const periods = ["yesterday", "today", "tomorrow", "last7Days", "lastWeek", "thisWeek", "nextWeek", "lastMonth", "thisMonth", "nextMonth"];
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["timePeriod", "format"].includes(key)) || !periods.includes(options.timePeriod)) {
        throw new ArtifactToolError("invalid_conditional_format", "timePeriod requires a supported relative date period");
      }
      const format = options.format ?? {};
      validateConditionalFormat(format, this.range);
      const rule = { range: this.range, ruleType, timePeriod: options.timePeriod, format: structuredClone(format) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    const simpleRules = new Set(["duplicateValues", "uniqueValues", "containsBlanks", "notContainsBlanks", "containsErrors", "notContainsErrors"]);
    if (simpleRules.has(ruleType)) {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => key !== "format")) {
        throw new ArtifactToolError("invalid_conditional_format", `${ruleType} accepts only an optional format`);
      }
      const format = options.format ?? {};
      validateConditionalFormat(format, this.range);
      const rule = { range: this.range, ruleType, format: structuredClone(format) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType === "top10") {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["rank", "percent", "bottom", "format"].includes(key))) throw new ArtifactToolError("invalid_conditional_format", "unsupported top10 option");
      const rank = options.rank ?? 10;
      const percent = options.percent ?? false;
      const bottom = options.bottom ?? false;
      if (!Number.isInteger(rank) || rank < 1 || rank > (percent ? 100 : 1000) || typeof percent !== "boolean" || typeof bottom !== "boolean") {
        throw new ArtifactToolError("invalid_conditional_format", "top10 rank must be from 1 to 1000, or 1 to 100 when percent is true; percent and bottom must be booleans");
      }
      const format = options.format ?? {};
      validateConditionalFormat(format, this.range);
      const rule = { range: this.range, ruleType, rank, percent, bottom, format: structuredClone(format) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType === "aboveAverage") {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["aboveAverage", "equalAverage", "stdDev", "format"].includes(key))) throw new ArtifactToolError("invalid_conditional_format", "unsupported aboveAverage option");
      const aboveAverage = options.aboveAverage ?? true;
      const equalAverage = options.equalAverage ?? false;
      const stdDev = options.stdDev ?? 0;
      if (typeof aboveAverage !== "boolean" || typeof equalAverage !== "boolean" || !Number.isInteger(stdDev) || stdDev < 0 || stdDev > 3 || (stdDev > 0 && equalAverage)) {
        throw new ArtifactToolError("invalid_conditional_format", "aboveAverage and equalAverage must be booleans; stdDev must be 0 to 3 and cannot combine with equalAverage");
      }
      const format = options.format ?? {};
      validateConditionalFormat(format, this.range);
      const rule = { range: this.range, ruleType, aboveAverage, equalAverage, stdDev, format: structuredClone(format) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    const textRules = new Set(["containsText", "notContainsText", "beginsWith", "endsWith"]);
    if (textRules.has(ruleType)) {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["text", "format"].includes(key)) ||
          typeof options.text !== "string" || options.text.length > 255) {
        throw new ArtifactToolError("invalid_conditional_format", "text rules require a text string of at most 255 characters");
      }
      const format = options.format ?? {};
      validateConditionalFormat(format, this.range);
      const rule = { range: this.range, ruleType, text: options.text, format: structuredClone(format) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType === "iconSet") {
      const legacyTypes = ["threeArrows", "threeArrowsGray", "threeFlags", "threeTrafficLights", "threeTrafficLightsWithRim", "threeSigns", "threeSymbolsCircled", "threeSymbols", "threeStars", "threeTriangles", "fourArrows", "fourArrowsGray", "fourRedToBlack", "fourHistograms", "fourTrafficLights", "fiveArrows", "fiveArrowsGray", "fiveHistograms", "fiveQuadrants", "fiveBoxes"];
      const codexTypes = ["3Arrows", "4Arrows", "5Arrows", "3ArrowsGray", "4ArrowsGray", "5ArrowsGray", "3TrafficLights1", "3Signs", "4RedToBlack", "3TrafficLights2", "4TrafficLights", "3Symbols", "3Flags", "3Symbols2", "5Quarters", "4Rating", "5Rating"];
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["iconType", "iconOnly", "iconSet", "showValue", "reverse", "thresholds"].includes(key))) {
        throw new ArtifactToolError("invalid_conditional_format", "unsupported iconSet option");
      }
      if (options.iconSet !== undefined) {
        if (options.iconType !== undefined || options.iconOnly !== undefined || !codexTypes.includes(options.iconSet) || (options.showValue !== undefined && typeof options.showValue !== "boolean") || (options.reverse !== undefined && typeof options.reverse !== "boolean")) {
          throw new ArtifactToolError("invalid_conditional_format", "iconSet requires a supported iconSet name and optional boolean showValue/reverse");
        }
        const iconCount = Number(options.iconSet[0]);
        let thresholds;
        if (options.thresholds !== undefined) {
          if (!Array.isArray(options.thresholds) || options.thresholds.length !== iconCount) throw new ArtifactToolError("invalid_conditional_format", `iconSet thresholds must contain ${iconCount} values`);
          thresholds = options.thresholds.map(normalizeConditionalThreshold);
        }
        const rule = { range: this.range, ruleType, iconSet: options.iconSet, showValue: options.showValue ?? true, reverse: options.reverse ?? false };
        if (thresholds) rule.thresholds = thresholds;
        this.worksheet._conditionalFormatData.push(rule);
        return structuredClone(rule);
      }
      if (Object.keys(options).some((key) => !["iconType", "iconOnly"].includes(key)) || !legacyTypes.includes(options.iconType) || (options.iconOnly !== undefined && typeof options.iconOnly !== "boolean")) {
        throw new ArtifactToolError("invalid_conditional_format", "iconSet requires a supported iconType and optional boolean iconOnly");
      }
      const rule = { range: this.range, ruleType, iconType: options.iconType, iconOnly: options.iconOnly ?? false };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType === "colorScale") {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      if (!options || Object.keys(options).some((key) => !["minColor", "midColor", "maxColor", "colors", "thresholds"].includes(key))) {
        throw new ArtifactToolError("invalid_conditional_format", "unsupported colorScale option");
      }
      let colors;
      let thresholds;
      if (options.colors !== undefined) {
        colors = validateConditionalColors(options.colors, [2, 3]);
        thresholds = options.thresholds === undefined
          ? (colors.length === 2 ? [{ type: "min" }, { type: "max" }] : [{ type: "min" }, { type: "percentile", value: 50 }, { type: "max" }])
          : options.thresholds;
      } else {
        const legacy = [options.minColor, options.midColor, options.maxColor];
        if (legacy.some((color) => typeof color !== "string" || !/^#?[0-9A-Fa-f]{6}$/.test(color))) {
          throw new ArtifactToolError("invalid_conditional_format", "colorScale requires colors or six-digit RGB minColor, midColor, and maxColor values");
        }
        colors = legacy.map((color) => color.startsWith("#") ? color : `#${color}`);
        thresholds = options.thresholds ?? [{ type: "min" }, { type: "percentile", value: 50 }, { type: "max" }];
      }
      if (!Array.isArray(thresholds) || thresholds.length !== colors.length) throw new ArtifactToolError("invalid_conditional_format", "colorScale thresholds must match the number of colors");
      thresholds = thresholds.map(normalizeConditionalThreshold);
      const rule = options.colors !== undefined
        ? { range: this.range, ruleType, colors, thresholds }
        : { range: this.range, ruleType, minColor: colors[0], midColor: colors[1], maxColor: colors[2], ...(options.thresholds === undefined ? {} : { thresholds }) };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType === "dataBar") {
      if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
      const allowed = ["color", "showValue", "gradient", "thresholds"];
      if (!options || Object.keys(options).some((key) => !allowed.includes(key)) ||
          (options.color !== undefined && (typeof options.color !== "string" || !/^#?[0-9A-Fa-f]{6}$/.test(options.color))) ||
          (options.showValue !== undefined && typeof options.showValue !== "boolean") ||
          (options.gradient !== undefined && typeof options.gradient !== "boolean")) {
        throw new ArtifactToolError("invalid_conditional_format", "dataBar accepts an RGB color, optional boolean showValue/gradient, and two thresholds");
      }
      const thresholds = options.thresholds === undefined ? [{ type: "min" }, { type: "max" }] : options.thresholds;
      if (!Array.isArray(thresholds) || thresholds.length !== 2) throw new ArtifactToolError("invalid_conditional_format", "dataBar thresholds must contain two values");
      const normalizedThresholds = thresholds.map(normalizeConditionalThreshold);
      const color = options.color === undefined ? "#638EC6" : (options.color.startsWith("#") ? options.color : `#${options.color}`);
      const rule = { range: this.range, ruleType, color, showValue: options.showValue ?? true, gradient: options.gradient ?? true, thresholds: normalizedThresholds };
      this.worksheet._conditionalFormatData.push(rule);
      return structuredClone(rule);
    }
    if (ruleType !== "cellIs" && ruleType !== "CellValue") {
      throw new ArtifactToolError("unsupported_conditional_format", `unsupported conditional format type: ${ruleType}`);
    }
    if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
    const allowedOperators = ["greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "equal", "notEqual", "between", "notBetween"];
    if (!options || !allowedOperators.includes(options.operator) || !Number.isFinite(Number(options.formula))) {
      throw new ArtifactToolError("invalid_conditional_format", "cell value rule requires a supported operator and numeric formula");
    }
    if (["between", "notBetween"].includes(options.operator) && !Number.isFinite(Number(options.formula2))) {
      throw new ArtifactToolError("invalid_conditional_format", "between rules require a second numeric formula");
    }
    const format = options.format ?? {};
    validateConditionalFormat(format, this.range);
    const rule = { range: this.range, ruleType: "cellIs", operator: options.operator, formula: Number(options.formula), format: structuredClone(format) };
    if (options.formula2 !== undefined) rule.formula2 = Number(options.formula2);
    this.worksheet._conditionalFormatData.push(rule);
    return structuredClone(rule);
  }

  addCustom(expression, format) {
    if (!this.range) throw new ArtifactToolError("invalid_conditional_format", "conditional format range is required");
    if (typeof expression !== "string" || expression.length > 8192 || !expression.trim().startsWith("=")) {
      throw new ArtifactToolError("invalid_conditional_format", "conditional format expression must be an Excel formula beginning with =");
    }
    const value = format ?? {};
    validateConditionalFormat(value, this.range);
    const rule = { range: this.range, ruleType: "formula", formula: expression.trim(), format: structuredClone(value) };
    this.worksheet._conditionalFormatData.push(rule);
    return structuredClone(rule);
  }

  deleteAll() {
    this.worksheet._conditionalFormatData = this.worksheet._conditionalFormatData.filter((item) =>
      this.range !== null && item.range !== this.range);
  }

  clear() { this.deleteAll(); }

  get items() {
    return this.worksheet._conditionalFormatData.filter((item) => !this.range || item.range === this.range).map((item) => structuredClone(item));
  }
}
