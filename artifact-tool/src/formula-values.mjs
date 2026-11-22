import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";

export function flatten(value) {
  return Array.isArray(value) ? value.flatMap(flatten) : [value];
}

export function toMatrix(value, functionName) {
  if (!Array.isArray(value)) return [[value]];
  const matrix = value.length && Array.isArray(value[0]) ? value : value.map((item) => [item]);
  if (!matrix.length || !matrix[0].length || matrix.some((row) => !Array.isArray(row) || row.length !== matrix[0].length)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a non-empty rectangular array`);
  }
  return matrix;
}

export function mapArrayBinary(left, right, operation) {
  if (!Array.isArray(left) && !Array.isArray(right)) return operation(left, right);
  const leftMatrix = toMatrix(left, "array operation");
  const rightMatrix = toMatrix(right, "array operation");
  const rows = Math.max(leftMatrix.length, rightMatrix.length);
  const columns = Math.max(leftMatrix[0].length, rightMatrix[0].length);
  if (![leftMatrix.length, rightMatrix.length].every((count) => count === 1 || count === rows)
    || ![leftMatrix[0].length, rightMatrix[0].length].every((count) => count === 1 || count === columns)) {
    throw new FormulaEvaluationError("unsupported_formula", "array operation dimensions do not match");
  }
  return Array.from({ length: rows }, (_value, row) => Array.from({ length: columns }, (_item, column) =>
    operation(leftMatrix[leftMatrix.length === 1 ? 0 : row][leftMatrix[0].length === 1 ? 0 : column],
      rightMatrix[rightMatrix.length === 1 ? 0 : row][rightMatrix[0].length === 1 ? 0 : column])));
}

export function arrayKey(value) {
  return JSON.stringify(typeof value === "string" ? value.toLocaleLowerCase("en-US") : value);
}

export function compareArrays(left, right) {
  if (left === right) return 0;
  if (left === null || left === undefined || left === "") return -1;
  if (right === null || right === undefined || right === "") return 1;
  if (typeof left === "string" && typeof right === "string") return excelCompare(left, right);
  if (typeof left === "number" && typeof right === "number") return left < right ? -1 : left > right ? 1 : 0;
  return excelCompare(textValue(left), textValue(right));
}

export function numberValue(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  const parsed = Number(value);
  if (Number.isFinite(parsed)) return parsed;
  throw new FormulaEvaluationError("unsupported_formula", "value is not numeric: " + value);
}

export function truthy(value) {
  return Boolean(value) && value !== 0 && value !== "";
}

export function textValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

export function excelEquals(left, right) {
  if (typeof left === "string" && typeof right === "string") return left.toLocaleLowerCase() === right.toLocaleLowerCase();
  return left === right;
}

export function wildcardRegex(pattern) {
  let expression = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "~" && index + 1 < pattern.length) {
      expression += pattern[++index].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (character === "*") expression += ".*";
    else if (character === "?") expression += ".";
    else expression += character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${expression}$`, "i");
}

export function wildcardMatches(value, pattern) {
  return typeof value === "string" && wildcardRegex(pattern).test(value);
}

export function excelCompare(left, right) {
  if (typeof left === "string" && typeof right === "string") {
    const normalizedLeft = left.toLocaleLowerCase();
    const normalizedRight = right.toLocaleLowerCase();
    return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

export function criterionMatches(value, criterion) {
  if (typeof criterion !== "string") return value === criterion;
  const operator = /^(<=|>=|<>|=|<|>)(.*)$/.exec(criterion);
  const compare = operator?.[2] ?? criterion;
  const expected = compare !== "" && Number.isFinite(Number(compare)) ? Number(compare) : compare;
  const wildcard = typeof expected === "string" && /[*?~]/.test(expected);
  const equal = wildcard ? wildcardMatches(value, expected) : excelEquals(value, expected);
  if (!operator || operator[1] === "=") return equal;
  switch (operator[1]) {
    case "<>": return !equal;
    case "<": return excelCompare(value, expected) < 0;
    case "<=": return excelCompare(value, expected) <= 0;
    case ">": return excelCompare(value, expected) > 0;
    case ">=": return excelCompare(value, expected) >= 0;
    default: return false;
  }
}

export function criteriaPairMatches(value, criterion) {
  return criterionMatches(value, criterion);
}

export function validateCriteriaRanges(args, startIndex, functionName) {
  const ranges = [];
  for (let index = startIndex; index < args.length; index += 2) {
    if (index + 1 >= args.length) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires criteria range and criterion pairs`);
    }
    ranges.push({ values: flatten(args[index]), criterion: args[index + 1] });
  }
  if (ranges.length && ranges.some((range) => range.values.length !== ranges[0].values.length)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} criteria ranges must have matching sizes`);
  }
  return ranges;
}

export function roundExcel(value, digits = 0, mode = "nearest") {
  const number = numberValue(value);
  const precision = Math.trunc(numberValue(digits));
  const factor = 10 ** Math.min(308, Math.abs(precision));
  const scaled = precision >= 0 ? number * factor : number / factor;
  const rounded = mode === "up"
    ? Math.ceil(Math.abs(scaled)) * Math.sign(scaled)
    : mode === "down"
      ? Math.trunc(scaled)
      : Math.sign(scaled) * Math.floor(Math.abs(scaled) + 0.5 + 1e-10 * Math.max(1, Math.abs(scaled)));
  return precision >= 0 ? rounded / factor : rounded * factor;
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

export function excelSerialFromDateParts(yearValue, monthValue, dayValue) {
  let year = Math.trunc(numberValue(yearValue));
  const month = Math.trunc(numberValue(monthValue));
  const day = Math.trunc(numberValue(dayValue));
  if (year < 1900) year += 1900;
  if (year > 9999 || year < 1900) throw new FormulaEvaluationError("unsupported_formula", "DATE supports years from 1900 through 9999");
  if (year === 1900 && month === 2 && day === 29) return 60;
  const timestamp = Date.UTC(year, month - 1, day);
  const serial = (timestamp - EXCEL_EPOCH_UTC) / MS_PER_DAY;
  return timestamp < Date.UTC(1900, 2, 1) ? serial - 1 : serial;
}

export function datePartsFromExcelSerial(value) {
  const serial = numberValue(value);
  const wholeDays = Math.floor(serial);
  const adjustedDays = wholeDays < 60 ? wholeDays + 1 : wholeDays;
  const date = new Date(EXCEL_EPOCH_UTC + adjustedDays * MS_PER_DAY);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: wholeDays === 60 ? 29 : date.getUTCDate(),
  };
}

export function fractionOfDay(value) {
  const fraction = numberValue(value) - Math.floor(numberValue(value));
  return fraction < 0 ? fraction + 1 : fraction;
}
