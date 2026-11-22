import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { formatExcelText } from "./formula-text-format.mjs";
import { flatten, numberValue, textValue, truthy, wildcardRegex } from "./formula-values.mjs";

export const TEXT_FUNCTION_NAMES = new Set([
  "LEFT", "RIGHT", "MID", "LEN", "LOWER", "UPPER", "TRIM", "CONCAT", "CONCATENATE",
  "TEXT", "TEXTJOIN", "FIND", "SEARCH", "TEXTBEFORE", "TEXTAFTER", "SUBSTITUTE",
  "TEXTSPLIT", "CLEAN", "EXACT", "PROPER", "REPT", "REPLACE", "T",
]);

function splitTextOnDelimiters(text, delimiters, matchMode, ignoreEmpty) {
  if (!delimiters.length) return [text];
  const normalizedText = matchMode === 1 ? text.toLocaleLowerCase("en-US") : text;
  const normalizedDelimiters = delimiters
    .map((delimiter, index) => ({ delimiter, normalized: matchMode === 1 ? delimiter.toLocaleLowerCase("en-US") : delimiter, index }))
    .sort((left, right) => right.normalized.length - left.normalized.length || left.index - right.index);
  const parts = [];
  let start = 0;
  let cursor = 0;
  while (cursor < normalizedText.length) {
    const match = normalizedDelimiters.find(({ normalized }) => normalizedText.startsWith(normalized, cursor));
    if (!match) {
      cursor += 1;
      continue;
    }
    const part = text.slice(start, cursor);
    if (!ignoreEmpty || part.length) parts.push(part);
    cursor += match.normalized.length;
    start = cursor;
  }
  const tail = text.slice(start);
  if (!ignoreEmpty || tail.length) parts.push(tail);
  return parts;
}

function evaluateTextSplit(args) {
  if (args.length < 2 || args.length > 6) {
    throw new FormulaEvaluationError("invalid_formula", "TEXTSPLIT requires two to six arguments");
  }
  const text = textValue(args[0]);
  const toDelimiters = (value) => flatten(value)
    .filter((item) => item !== null && item !== undefined && item !== "")
    .map(textValue);
  const columnDelimiters = toDelimiters(args[1]);
  const rowDelimiters = toDelimiters(args[2]);
  if (!columnDelimiters.length && !rowDelimiters.length) {
    throw new FormulaEvaluationError("invalid_formula", "TEXTSPLIT requires at least one non-empty column or row delimiter");
  }
  const ignoreEmpty = truthy(args[3] ?? false);
  const matchMode = numberValue(args[4] ?? 0);
  if (matchMode !== 0 && matchMode !== 1) {
    throw new FormulaEvaluationError("invalid_formula", "TEXTSPLIT match_mode must be 0 or 1");
  }
  const rowParts = rowDelimiters.length
    ? splitTextOnDelimiters(text, rowDelimiters, matchMode, ignoreEmpty)
    : [text];
  const matrix = rowParts.map((row) => splitTextOnDelimiters(row, columnDelimiters, matchMode, ignoreEmpty));
  if (!matrix.length || matrix.some((row) => !row.length)) {
    throw new FormulaEvaluationError("unsupported_formula", "TEXTSPLIT produced no fields after ignoring empty values");
  }
  const width = matrix.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  if (matrix.length * width > 100_000) {
    throw new FormulaEvaluationError("unsupported_formula", "TEXTSPLIT result is limited to 100000 cells");
  }
  if (matrix.some((row) => row.length !== width)) {
    if (args.length < 6) {
      throw new FormulaEvaluationError("unsupported_formula", "TEXTSPLIT jagged rows require an explicit pad_with value; default #N/A padding is unsupported");
    }
    for (const row of matrix) while (row.length < width) row.push(args[5]);
  }
  return matrix;
}

export function evaluateTextFunction(name, args, values, context = {}) {
  switch (name) {
    case "TEXTSPLIT":
      return evaluateTextSplit(args);
    case "EXACT":
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "EXACT requires two arguments");
      return textValue(args[0]) === textValue(args[1]);
    case "PROPER": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "PROPER requires one argument");
      return textValue(args[0]).toLocaleLowerCase().replace(/[\p{L}\p{N}]+/gu, (word) => {
        const characters = [...word];
        return characters[0].toLocaleUpperCase() + characters.slice(1).join("");
      });
    }
    case "REPT": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "REPT requires two arguments");
      const text = textValue(args[0]);
      const count = Math.trunc(numberValue(args[1]));
      if (count < 0 || text.length * count > 32_767) {
        throw new FormulaEvaluationError("invalid_formula", "REPT count must be nonnegative and the result cannot exceed 32767 characters");
      }
      return text.repeat(count);
    }
    case "REPLACE": {
      if (args.length !== 4) throw new FormulaEvaluationError("invalid_formula", "REPLACE requires four arguments");
      const source = textValue(args[0]);
      const start = Math.trunc(numberValue(args[1]));
      const count = Math.trunc(numberValue(args[2]));
      if (start < 1 || count < 0) throw new FormulaEvaluationError("invalid_formula", "REPLACE start_num must be positive and num_chars nonnegative");
      const startIndex = start - 1;
      return source.slice(0, startIndex) + textValue(args[3]) + source.slice(startIndex + count);
    }
    case "T":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "T requires one argument");
      return typeof args[0] === "string" ? args[0] : "";
    case "CLEAN":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "CLEAN requires one argument");
      return textValue(args[0]).replace(/[\u0000-\u001f]/g, "");
    case "LEFT": return String(args[0] ?? "").slice(0, Math.max(0, Math.trunc(numberValue(args[1] ?? 1))));
    case "RIGHT": {
      const text = String(args[0] ?? "");
      const count = Math.max(0, Math.trunc(numberValue(args[1] ?? 1)));
      return text.slice(Math.max(0, text.length - count));
    }
    case "MID": {
      const text = String(args[0] ?? "");
      const start = Math.max(0, Math.trunc(numberValue(args[1])) - 1);
      const count = Math.max(0, Math.trunc(numberValue(args[2])));
      return text.slice(start, start + count);
    }
    case "LEN": return String(args[0] ?? "").length;
    case "LOWER": return String(args[0] ?? "").toLowerCase();
    case "UPPER": return String(args[0] ?? "").toUpperCase();
    case "TRIM": return String(args[0] ?? "").trim().replace(/\s+/g, " ");
    case "CONCAT": return values.map(textValue).join("");
    case "CONCATENATE": return values.map(textValue).join("");
    case "TEXT": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "TEXT requires a value and a format string");
      return formatExcelText(args[0], args[1], context.uses1904DateSystem === true);
    }
    case "TEXTJOIN": {
      if (args.length < 3) throw new FormulaEvaluationError("invalid_formula", "TEXTJOIN requires a delimiter, empty-cell option, and values");
      const delimiter = textValue(args[0]);
      const ignoreEmpty = truthy(args[1]);
      const parts = args.slice(2).flatMap(flatten);
      return parts.filter((value) => !ignoreEmpty || value !== null && value !== undefined && value !== "").map(textValue).join(delimiter);
    }
    case "FIND":
    case "SEARCH": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires two or three arguments`);
      const findText = textValue(args[0]);
      const withinText = textValue(args[1]);
      const start = Math.trunc(numberValue(args[2] ?? 1));
      if (start < 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} start position must be at least 1`);
      const startIndex = start - 1;
      if (name.toUpperCase() === "FIND") {
        const found = withinText.indexOf(findText, startIndex);
        if (found < 0) throw new FormulaEvaluationError("unsupported_formula", "FIND text not found");
        return found + 1;
      }
      const anchored = wildcardRegex(findText);
      const matcher = new RegExp(anchored.source.slice(1, -1), "i");
      const found = matcher.exec(withinText.slice(startIndex));
      if (!found) throw new FormulaEvaluationError("unsupported_formula", "SEARCH text not found");
      return startIndex + found.index + 1;
    }
    case "TEXTBEFORE":
    case "TEXTAFTER": {
      const functionName = name.toUpperCase();
      if (args.length < 2 || args.length > 6) {
        throw new FormulaEvaluationError("invalid_formula", `${functionName} requires two to six arguments`);
      }
      const source = textValue(args[0]);
      const delimiter = textValue(args[1]);
      const instance = Math.trunc(numberValue(args[2] ?? 1));
      const matchMode = numberValue(args[3] ?? 0);
      const matchEnd = truthy(args[4] ?? false);
      if (instance === 0 || ![0, 1].includes(matchMode)) {
        throw new FormulaEvaluationError("invalid_formula", `${functionName} instance_num must be nonzero and match_mode must be 0 or 1`);
      }
      if (!delimiter) {
        if (instance > 0) return functionName === "TEXTBEFORE" ? "" : source;
        return functionName === "TEXTBEFORE" ? source : "";
      }
      const haystack = matchMode === 1 ? source.toLocaleLowerCase() : source;
      const needle = matchMode === 1 ? delimiter.toLocaleLowerCase() : delimiter;
      const matches = [];
      let cursor = 0;
      while (cursor <= haystack.length - needle.length) {
        const found = haystack.indexOf(needle, cursor);
        if (found < 0) break;
        matches.push(found);
        cursor = found + needle.length;
      }
      if (matchEnd) matches.push(source.length);
      const selected = instance > 0 ? matches[instance - 1] : matches[matches.length + instance];
      if (selected === undefined) {
        if (args.length >= 6) return args[5];
        throw new FormulaEvaluationError("lookup_not_found", `${functionName} delimiter was not found`);
      }
      return functionName === "TEXTBEFORE"
        ? source.slice(0, selected)
        : source.slice(selected + delimiter.length);
    }
    case "SUBSTITUTE": {
      if (args.length < 3 || args.length > 4) throw new FormulaEvaluationError("invalid_formula", "SUBSTITUTE requires three or four arguments");
      const source = textValue(args[0]);
      const oldText = textValue(args[1]);
      const newText = textValue(args[2]);
      if (!oldText) return source;
      if (args.length === 3) return source.split(oldText).join(newText);
      const instance = Math.trunc(numberValue(args[3]));
      if (instance < 1) throw new FormulaEvaluationError("invalid_formula", "SUBSTITUTE instance number must be positive");
      let startIndex = 0;
      for (let count = 1; count <= instance; count += 1) {
        const found = source.indexOf(oldText, startIndex);
        if (found < 0) return source;
        if (count === instance) return source.slice(0, found) + newText + source.slice(found + oldText.length);
        startIndex = found + oldText.length;
      }
      return source;
    }
    default:
      throw new FormulaEvaluationError("unsupported_formula", `unsupported text function: ${name}`);
  }
}
