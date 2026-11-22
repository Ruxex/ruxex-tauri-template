import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { evaluateLookupFunction, LOOKUP_FUNCTION_NAMES } from "./formula-lookup-functions.mjs";
import { evaluateTextFunction, TEXT_FUNCTION_NAMES } from "./formula-text-functions.mjs";
import { evaluateFinancialFunction, FINANCIAL_FUNCTION_NAMES } from "./formula-financial-functions.mjs";
import { evaluateDatabaseFunction, DATABASE_FUNCTION_NAMES } from "./formula-database-functions.mjs";
import { evaluateEngineeringFunction, ENGINEERING_FUNCTION_NAMES } from "./formula-engineering-functions.mjs";
import { evaluateDateFunction, DATE_FUNCTION_NAMES } from "./formula-date-functions.mjs";
import { evaluateCombinatoricsFunction, COMBINATORICS_FUNCTION_NAMES } from "./formula-combinatorics-functions.mjs";
import { evaluateStatisticalFunction, STATISTICAL_FUNCTION_NAMES } from "./formula-statistical-functions.mjs";
import { evaluateRandomFunction, RANDOM_FUNCTION_NAMES } from "./formula-random-functions.mjs";
import { evaluateTrigonometricFunction, TRIGONOMETRIC_FUNCTION_NAMES } from "./formula-trigonometric-functions.mjs";
import {
  flatten,
  toMatrix,
  arrayKey,
  compareArrays,
  numberValue,
  truthy,
  excelEquals,
  wildcardMatches,
  excelCompare,
  criterionMatches,
  criteriaPairMatches,
  validateCriteriaRanges,
  roundExcel,
} from "./formula-values.mjs";

function stableMultipleQuotient(number, multiple) {
  const quotient = number / multiple;
  const nearestInteger = Math.round(quotient);
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(quotient)) * 4;
  return Math.abs(quotient - nearestInteger) <= tolerance ? nearestInteger : quotient;
}

function percentileValue(array, percentile, inclusive, functionName) {
  const values = flatten(array).filter((value) => typeof value === "number" && Number.isFinite(value)).sort((left, right) => left - right);
  if (!values.length) throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires at least one numeric value`);
  if (inclusive ? percentile < 0 || percentile > 1 : percentile <= 0 || percentile >= 1) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} percentile is outside its supported interval`);
  }
  const position = inclusive ? percentile * (values.length - 1) : percentile * (values.length + 1) - 1;
  if (position < 0 || position > values.length - 1) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} cannot interpolate outside the numeric values`);
  }
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return values[lower];
  return values[lower] + (values[upper] - values[lower]) * (position - lower);
}

export function evaluateBuiltinFunction(name, args, values, context = {}) {
  const normalizedName = name.toUpperCase();
  if (LOOKUP_FUNCTION_NAMES.has(normalizedName)) return evaluateLookupFunction(normalizedName, args, values);
  if (TEXT_FUNCTION_NAMES.has(normalizedName)) return evaluateTextFunction(normalizedName, args, values, context);
  if (FINANCIAL_FUNCTION_NAMES.has(normalizedName)) return evaluateFinancialFunction(normalizedName, args);
  if (DATABASE_FUNCTION_NAMES.has(normalizedName)) return evaluateDatabaseFunction(normalizedName, args);
  if (ENGINEERING_FUNCTION_NAMES.has(normalizedName)) return evaluateEngineeringFunction(normalizedName, args);
  if (DATE_FUNCTION_NAMES.has(normalizedName)) return evaluateDateFunction(normalizedName, args, context.uses1904DateSystem === true);
  if (COMBINATORICS_FUNCTION_NAMES.has(normalizedName)) return evaluateCombinatoricsFunction(normalizedName, args, values);
  if (STATISTICAL_FUNCTION_NAMES.has(normalizedName)) return evaluateStatisticalFunction(normalizedName, args, values);
  if (RANDOM_FUNCTION_NAMES.has(normalizedName)) return evaluateRandomFunction(normalizedName, args);
  if (TRIGONOMETRIC_FUNCTION_NAMES.has(normalizedName)) return evaluateTrigonometricFunction(normalizedName, args);
  switch (normalizedName) {
    case "CHOOSE": {
      if (args.length < 3 || args.length > 255) {
        throw new FormulaEvaluationError("invalid_formula", "CHOOSE requires an index and one to 254 values");
      }
      const index = Math.trunc(numberValue(args[0]));
      if (index < 1 || index >= args.length) {
        throw new FormulaEvaluationError("unsupported_formula", "CHOOSE index must select one of its values");
      }
      return args[index];
    }
    case "CHOOSECOLS":
    case "CHOOSEROWS": {
      const functionName = name.toUpperCase();
      if (args.length < 2) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires an array and at least one index`);
      const matrix = toMatrix(args[0], functionName);
      const chooseColumns = functionName === "CHOOSECOLS";
      const dimension = chooseColumns ? matrix[0].length : matrix.length;
      const indexes = args.slice(1).flatMap(flatten).map((value) => {
        const index = numberValue(value);
        if (!Number.isInteger(index) || index === 0 || Math.abs(index) > dimension) {
          throw new FormulaEvaluationError("unsupported_formula", `${functionName} index must be a nonzero integer within the array dimensions`);
        }
        return index < 0 ? dimension + index : index - 1;
      });
      if (chooseColumns) return matrix.map((row) => indexes.map((index) => row[index]));
      return indexes.map((index) => matrix[index].slice());
    }
    case "TRANSPOSE": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "TRANSPOSE requires one array");
      const matrix = toMatrix(args[0], "TRANSPOSE");
      if (matrix.length * matrix[0].length > 100_000) throw new FormulaEvaluationError("unsupported_formula", "TRANSPOSE arrays are limited to 100000 cells");
      return Array.from({ length: matrix[0].length }, (_value, column) => matrix.map((row) => row[column]));
    }
    case "TAKE":
    case "DROP": {
      const functionName = name.toUpperCase();
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires an array, rows, and optional columns`);
      const matrix = toMatrix(args[0], functionName);
      const parseCount = (value, label, defaultValue) => {
        if (value === null || value === undefined) return defaultValue;
        const count = numberValue(value);
        if (!Number.isInteger(count)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} ${label} must be an integer`);
        return count;
      };
      const rows = parseCount(args[1], "rows", functionName === "TAKE" ? matrix.length : 0);
      const columns = parseCount(args[2], "columns", functionName === "TAKE" ? matrix[0].length : 0);
      if (functionName === "TAKE" && (rows === 0 || columns === 0)) throw new FormulaEvaluationError("unsupported_formula", "TAKE cannot return an empty array");
      if (functionName === "DROP" && (rows === 0 && columns === 0)) throw new FormulaEvaluationError("unsupported_formula", "DROP cannot return an empty array when no rows or columns are selected");
      const rowStart = functionName === "TAKE"
        ? rows < 0 ? Math.max(0, matrix.length + rows) : 0
        : rows < 0 ? 0 : Math.min(matrix.length, rows);
      const rowEnd = functionName === "TAKE"
        ? rows < 0 ? matrix.length : Math.min(matrix.length, rows)
        : rows < 0 ? Math.max(0, matrix.length + rows) : matrix.length;
      const columnStart = functionName === "TAKE"
        ? columns < 0 ? Math.max(0, matrix[0].length + columns) : 0
        : columns < 0 ? 0 : Math.min(matrix[0].length, columns);
      const columnEnd = functionName === "TAKE"
        ? columns < 0 ? matrix[0].length : Math.min(matrix[0].length, columns)
        : columns < 0 ? Math.max(0, matrix[0].length + columns) : matrix[0].length;
      if (rowStart >= rowEnd || columnStart >= columnEnd) throw new FormulaEvaluationError("unsupported_formula", `${functionName} returned an empty array`);
      return matrix.slice(rowStart, rowEnd).map((row) => row.slice(columnStart, columnEnd));
    }
    case "SEQUENCE": {
      if (args.length < 1 || args.length > 4) throw new FormulaEvaluationError("invalid_formula", "SEQUENCE requires one to four arguments");
      const rows = numberValue(args[0]);
      const columns = numberValue(args[1] ?? 1);
      const start = numberValue(args[2] ?? 1);
      const step = numberValue(args[3] ?? 1);
      if (!Number.isInteger(rows) || rows < 1 || !Number.isInteger(columns) || columns < 1
        || rows > 1_048_576 || columns > 16_384 || rows * columns > 100_000) {
        throw new FormulaEvaluationError("unsupported_formula", "SEQUENCE dimensions must fit the worksheet and stay within 100000 cells");
      }
      return Array.from({ length: rows }, (_value, row) => Array.from({ length: columns }, (_item, column) => start + (row * columns + column) * step));
    }
    case "UNIQUE": {
      if (args.length < 1 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "UNIQUE requires one to three arguments");
      const matrix = toMatrix(args[0], "UNIQUE");
      const byColumn = truthy(args[1] ?? false);
      const exactlyOnce = truthy(args[2] ?? false);
      const vectors = byColumn
        ? Array.from({ length: matrix[0].length }, (_value, column) => matrix.map((row) => row[column]))
        : matrix;
      const keys = vectors.map((vector) => JSON.stringify(vector.map(arrayKey)));
      const counts = new Map();
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
      const unique = vectors.filter((_vector, index) => exactlyOnce
        ? counts.get(keys[index]) === 1
        : keys.indexOf(keys[index]) === index);
      return byColumn
        ? Array.from({ length: matrix.length }, (_value, row) => unique.map((vector) => vector[row]))
        : unique;
    }
    case "FILTER": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "FILTER requires an array, an include array, and an optional empty result");
      const matrix = toMatrix(args[0], "FILTER");
      const include = toMatrix(args[1], "FILTER include");
      let result;
      if (include[0].length === 1 && include.length === matrix.length) {
        const rows = matrix.filter((_row, index) => truthy(include[index][0]));
        result = rows.length ? rows : null;
      } else if (include.length === 1 && include[0].length === matrix[0].length) {
        const columns = include[0].map((value, index) => truthy(value) ? index : -1).filter((index) => index >= 0);
        result = columns.length ? matrix.map((row) => columns.map((column) => row[column])) : null;
      } else {
        throw new FormulaEvaluationError("unsupported_formula", "FILTER include dimensions must match the array rows or columns");
      }
      if (result) return result;
      if (args.length === 3) return toMatrix(args[2], "FILTER if_empty");
      throw new FormulaEvaluationError("unsupported_formula", "FILTER has no matching values");
    }
    case "SORT": {
      if (args.length < 1 || args.length > 4) throw new FormulaEvaluationError("invalid_formula", "SORT requires one to four arguments");
      const matrix = toMatrix(args[0], "SORT");
      const sortIndex = Math.trunc(numberValue(args[1] ?? 1)) - 1;
      const sortOrder = numberValue(args[2] ?? 1);
      const byColumn = truthy(args[3] ?? false);
      if (![1, -1].includes(sortOrder)) throw new FormulaEvaluationError("unsupported_formula", "SORT order must be 1 or -1");
      const vectors = byColumn
        ? Array.from({ length: matrix[0].length }, (_value, column) => matrix.map((row) => row[column]))
        : matrix;
      if (sortIndex < 0 || sortIndex >= (byColumn ? matrix.length : matrix[0].length)) throw new FormulaEvaluationError("unsupported_formula", "SORT index is outside the array");
      const sorted = vectors.map((vector, index) => ({ vector, index })).sort((left, right) =>
        sortOrder * compareArrays(left.vector[sortIndex], right.vector[sortIndex]) || left.index - right.index).map(({ vector }) => vector);
      return byColumn
        ? Array.from({ length: matrix.length }, (_value, row) => sorted.map((vector) => vector[row]))
        : sorted;
    }
    case "SORTBY": {
      if (args.length < 2) throw new FormulaEvaluationError("invalid_formula", "SORTBY requires an array and at least one sort array");
      const matrix = toMatrix(args[0], "SORTBY");
      let orientation = null;
      const sortKeys = [];
      for (let argumentIndex = 1; argumentIndex < args.length; argumentIndex += 2) {
        const key = toMatrix(args[argumentIndex], "SORTBY sort array");
        const rowKey = key.length === matrix.length && key[0].length === 1;
        const columnKey = key.length === 1 && key[0].length === matrix[0].length;
        if (!rowKey && !columnKey) {
          throw new FormulaEvaluationError("unsupported_formula", "SORTBY sort arrays must be a single row or column matching the array");
        }
        const keyOrientation = rowKey ? "rows" : "columns";
        if (orientation && orientation !== keyOrientation) {
          throw new FormulaEvaluationError("unsupported_formula", "SORTBY sort arrays must use the same orientation");
        }
        orientation = keyOrientation;
        const order = args[argumentIndex + 1] === undefined ? 1 : numberValue(args[argumentIndex + 1]);
        if (order !== 1 && order !== -1) {
          throw new FormulaEvaluationError("unsupported_formula", "SORTBY order must be 1 or -1");
        }
        sortKeys.push({ key, order });
      }

      const itemCount = orientation === "rows" ? matrix.length : matrix[0].length;
      const sortedIndexes = Array.from({ length: itemCount }, (_value, index) => index)
        .sort((left, right) => {
          for (const { key, order } of sortKeys) {
            const leftValue = orientation === "rows" ? key[left][0] : key[0][left];
            const rightValue = orientation === "rows" ? key[right][0] : key[0][right];
            const comparison = compareArrays(leftValue, rightValue);
            if (comparison) return comparison * order;
          }
          return left - right;
        });
      return orientation === "rows"
        ? sortedIndexes.map((index) => matrix[index].slice())
        : matrix.map((row) => sortedIndexes.map((index) => row[index]));
    }
    case "VSTACK":
    case "HSTACK": {
      if (args.length < 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires at least one array`);
      const matrices = args.map((argument) => toMatrix(argument, name.toUpperCase()));
      if (name.toUpperCase() === "VSTACK") {
        if (matrices.some((matrix) => matrix[0].length !== matrices[0][0].length)) throw new FormulaEvaluationError("unsupported_formula", "VSTACK arrays must have matching column counts");
        return matrices.flatMap((matrix) => matrix);
      }
      if (matrices.some((matrix) => matrix.length !== matrices[0].length)) throw new FormulaEvaluationError("unsupported_formula", "HSTACK arrays must have matching row counts");
      return Array.from({ length: matrices[0].length }, (_value, row) => matrices.flatMap((matrix) => matrix[row]));
    }
    case "SUM":
      return values.reduce((total, value) => total + numberValue(value), 0);
    case "AVERAGE": {
      const numeric = values.filter((value) => typeof value === "number");
      if (!numeric.length) throw new FormulaEvaluationError("unsupported_formula", "AVERAGE has no numeric values");
      return numeric.reduce((total, value) => total + value, 0) / numeric.length;
    }
    case "MIN":
      return Math.min(...values.map(numberValue));
    case "MAX":
      return Math.max(...values.map(numberValue));
    case "MEDIAN": {
      const numeric = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((left, right) => left - right);
      if (!numeric.length) throw new FormulaEvaluationError("unsupported_formula", "MEDIAN has no numeric values");
      const middle = Math.floor(numeric.length / 2);
      return numeric.length % 2 ? numeric[middle] : (numeric[middle - 1] + numeric[middle]) / 2;
    }
    case "LARGE":
    case "SMALL": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires an array and k`);
      const numeric = flatten(args[0]).filter((value) => typeof value === "number" && Number.isFinite(value)).sort((left, right) => left - right);
      const rank = numberValue(args[1]);
      if (!Number.isInteger(rank) || rank < 1 || rank > numeric.length) throw new FormulaEvaluationError("unsupported_formula", `${name.toUpperCase()} k is outside the numeric array`);
      return name.toUpperCase() === "LARGE" ? numeric[numeric.length - rank] : numeric[rank - 1];
    }
    case "STDEV":
    case "STDEV.S":
    case "STDEVP":
    case "STDEV.P":
    case "VAR":
    case "VAR.S":
    case "VARP":
    case "VAR.P": {
      const numeric = values.filter((value) => typeof value === "number" && Number.isFinite(value));
      const functionName = name.toUpperCase();
      const sample = ["STDEV", "STDEV.S", "VAR", "VAR.S"].includes(functionName);
      if (numeric.length < (sample ? 2 : 1)) throw new FormulaEvaluationError("unsupported_formula", `${name.toUpperCase()} has too few numeric values`);
      const mean = numeric.reduce((total, value) => total + value, 0) / numeric.length;
      const divisor = numeric.length - (sample ? 1 : 0);
      const variance = numeric.reduce((total, value) => total + (value - mean) ** 2, 0) / divisor;
      return functionName.startsWith("STDEV") ? Math.sqrt(variance) : variance;
    }
    case "PERCENTILE.INC":
    case "PERCENTILE.EXC": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires an array and k`);
      const functionName = name.toUpperCase();
      return percentileValue(args[0], numberValue(args[1]), functionName.endsWith(".INC"), functionName);
    }
    case "QUARTILE.INC":
    case "QUARTILE.EXC": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires an array and quart`);
      const functionName = name.toUpperCase();
      const quart = Math.trunc(numberValue(args[1]));
      const inclusive = functionName.endsWith(".INC");
      if (inclusive ? quart < 0 || quart > 4 : quart < 1 || quart > 3) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} quart is outside its supported range`);
      }
      return percentileValue(args[0], quart / 4, inclusive, functionName);
    }
    case "PRODUCT":
      return values.reduce((total, value) => total * numberValue(value), 1);
    case "SUMPRODUCT": {
      if (!args.length) throw new FormulaEvaluationError("invalid_formula", "SUMPRODUCT requires at least one array");
      const arrays = args.map(flatten);
      if (arrays.some((array) => array.length !== arrays[0].length)) throw new FormulaEvaluationError("unsupported_formula", "SUMPRODUCT arrays must have matching sizes");
      return arrays[0].reduce((total, _value, index) => {
        const product = arrays.reduce((rowProduct, array) => {
          const value = array[index];
          return rowProduct * (typeof value === "number" ? value : typeof value === "boolean" ? Number(value) : 0);
        }, 1);
        return total + product;
      }, 0);
    }
    case "COUNT":
      return values.filter((value) => typeof value === "number" && Number.isFinite(value)).length;
    case "COUNTA":
      return values.filter((value) => value !== null && value !== undefined && value !== "").length;
    case "COUNTBLANK":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "COUNTBLANK requires one argument");
      return flatten(args[0]).filter((value) => value === null || value === undefined || value === "").length;
    case "ROWS":
    case "COLUMNS": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one argument`);
      if (!Array.isArray(args[0])) return 1;
      const matrix = toMatrix(args[0], name.toUpperCase());
      return name.toUpperCase() === "ROWS" ? matrix.length : matrix[0].length;
    }
    case "AND": return values.every(truthy);
    case "OR": return values.some(truthy);
    case "XOR":
      if (!args.length) throw new FormulaEvaluationError("invalid_formula", "XOR requires at least one argument");
      return values.filter(truthy).length % 2 === 1;
    case "N": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "N requires one argument");
      const value = args[0];
      if (typeof value === "number") return value;
      if (typeof value === "boolean") return Number(value);
      return 0;
    }
    case "NA":
      if (args.length !== 0) throw new FormulaEvaluationError("invalid_formula", "NA does not accept arguments");
      throw new FormulaEvaluationError("lookup_not_found", "NA returned #N/A");
    case "TRUE":
      if (args.length) throw new FormulaEvaluationError("invalid_formula", "TRUE does not accept arguments");
      return true;
    case "FALSE":
      if (args.length) throw new FormulaEvaluationError("invalid_formula", "FALSE does not accept arguments");
      return false;
    case "NOT":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "NOT requires one argument");
      return !truthy(args[0]);
    case "ABS": return Math.abs(numberValue(args[0]));
    case "INT": return Math.floor(numberValue(args[0]));
    case "TRUNC": return Math.trunc(numberValue(args[0]));
    case "QUOTIENT": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "QUOTIENT requires a numerator and denominator");
      const numerator = numberValue(args[0]);
      const denominator = numberValue(args[1]);
      if (denominator === 0) throw new FormulaEvaluationError("unsupported_formula", "QUOTIENT denominator must not be zero");
      return Math.trunc(numerator / denominator);
    }
    case "CEILING.MATH":
    case "FLOOR.MATH": {
      if (args.length < 1 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one to three arguments`);
      const number = numberValue(args[0]);
      const significance = Math.abs(numberValue(args[1] ?? 1));
      const mode = numberValue(args[2] ?? 0);
      if (significance === 0) return 0;
      const quotient = stableMultipleQuotient(number, significance);
      const roundUp = name.toUpperCase() === "CEILING.MATH";
      const rounded = number >= 0
        ? (roundUp ? Math.ceil(quotient) : Math.floor(quotient))
        : roundUp
          ? (mode === 0 ? Math.ceil(quotient) : Math.floor(quotient))
          : (mode === 0 ? Math.floor(quotient) : Math.ceil(quotient));
      return Number((rounded * significance).toPrecision(15));
    }
    case "CEILING":
    case "FLOOR": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires number and significance`);
      const number = numberValue(args[0]);
      const significance = numberValue(args[1]);
      if (number === 0 || significance === 0) return 0;
      if (name.toUpperCase() === "FLOOR" && number > 0 && significance < 0) {
        throw new FormulaEvaluationError("unsupported_formula", "FLOOR number and significance must not have opposite signs");
      }
      const quotient = stableMultipleQuotient(number, significance);
      const rounded = name.toUpperCase() === "CEILING" ? Math.ceil(quotient) : Math.floor(quotient);
      return Number((rounded * significance).toPrecision(15));
    }
    case "CEILING.PRECISE":
    case "ISO.CEILING":
    case "FLOOR.PRECISE": {
      if (args.length < 1 || args.length > 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one or two arguments`);
      const number = numberValue(args[0]);
      const significance = Math.abs(numberValue(args[1] ?? 1));
      if (number === 0 || significance === 0) return 0;
      const quotient = stableMultipleQuotient(number, significance);
      const rounded = ["CEILING.PRECISE", "ISO.CEILING"].includes(name.toUpperCase()) ? Math.ceil(quotient) : Math.floor(quotient);
      return Number((rounded * significance).toPrecision(15));
    }
    case "EVEN":
    case "ODD": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one argument`);
      const number = numberValue(args[0]);
      if (number === 0 && name.toUpperCase() === "EVEN") return 0;
      let rounded = Math.ceil(Math.abs(number));
      const wantsOdd = name.toUpperCase() === "ODD";
      if ((rounded % 2 === 1) !== wantsOdd) rounded += 1;
      return (number < 0 ? -1 : 1) * rounded;
    }
    case "MROUND": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "MROUND requires a number and multiple");
      const number = numberValue(args[0]);
      const multiple = numberValue(args[1]);
      if (number !== 0 && multiple !== 0 && Math.sign(number) !== Math.sign(multiple)) {
        throw new FormulaEvaluationError("unsupported_formula", "MROUND number and multiple must have the same sign");
      }
      if (multiple === 0 || number === 0) return 0;
      const quotient = stableMultipleQuotient(Math.abs(number), Math.abs(multiple));
      const result = Math.sign(number) * Math.floor(quotient + 0.5) * Math.abs(multiple);
      return Number(result.toPrecision(15));
    }
    case "ROUND": return roundExcel(args[0], args[1] ?? 0);
    case "ROUNDUP": return roundExcel(args[0], args[1] ?? 0, "up");
    case "ROUNDDOWN": return roundExcel(args[0], args[1] ?? 0, "down");
    case "PI":
      if (args.length !== 0) throw new FormulaEvaluationError("invalid_formula", "PI requires no arguments");
      return Math.PI;
    case "SIGN": return Math.sign(numberValue(args[0]));
    case "EXP": return Math.exp(numberValue(args[0]));
    case "LN":
      if (numberValue(args[0]) <= 0) throw new FormulaEvaluationError("unsupported_formula", "LN requires a positive value");
      return Math.log(numberValue(args[0]));
    case "LOG": {
      const value = numberValue(args[0]);
      const base = numberValue(args[1] ?? 10);
      if (value <= 0 || base <= 0 || base === 1) throw new FormulaEvaluationError("unsupported_formula", "LOG requires a positive value and a positive base other than 1");
      return Math.log(value) / Math.log(base);
    }
    case "LOG10":
      if (numberValue(args[0]) <= 0) throw new FormulaEvaluationError("unsupported_formula", "LOG10 requires a positive value");
      return Math.log10(numberValue(args[0]));
    case "SIN": return Math.sin(numberValue(args[0]));
    case "COS": return Math.cos(numberValue(args[0]));
    case "TAN": return Math.tan(numberValue(args[0]));
    case "ASIN": return Math.asin(numberValue(args[0]));
    case "ACOS": return Math.acos(numberValue(args[0]));
    case "ATAN": return Math.atan(numberValue(args[0]));
    case "ATAN2":
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "ATAN2 requires two arguments");
      return Math.atan2(numberValue(args[1]), numberValue(args[0]));
    case "DEGREES": return numberValue(args[0]) * 180 / Math.PI;
    case "RADIANS": return numberValue(args[0]) * Math.PI / 180;
    case "MOD": return numberValue(args[0]) - numberValue(args[1]) * Math.floor(numberValue(args[0]) / numberValue(args[1]));
    case "POWER": {
      const result = numberValue(args[0]) ** numberValue(args[1]);
      if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "POWER returned a non-finite value");
      return result;
    }
    case "SQRT": return Math.sqrt(numberValue(args[0]));
    case "COUNTIF": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "COUNTIF requires two arguments");
      return flatten(args[0]).filter((value) => criterionMatches(value, args[1])).length;
    }
    case "SUMIF": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "SUMIF requires two or three arguments");
      const criteria = flatten(args[0]);
      const sumRange = flatten(args[2] ?? args[0]);
      if (criteria.length !== sumRange.length) throw new FormulaEvaluationError("unsupported_formula", "SUMIF ranges must have matching sizes");
      return criteria.reduce((total, value, index) => criterionMatches(value, args[1]) && typeof sumRange[index] === "number" ? total + sumRange[index] : total, 0);
    }
    case "AVERAGEIF": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "AVERAGEIF requires two or three arguments");
      const criteria = flatten(args[0]);
      const averageRange = flatten(args[2] ?? args[0]);
      if (criteria.length !== averageRange.length) throw new FormulaEvaluationError("unsupported_formula", "AVERAGEIF ranges must have matching sizes");
      const matched = averageRange.filter((value, index) => criterionMatches(criteria[index], args[1]) && typeof value === "number" && Number.isFinite(value));
      if (!matched.length) throw new FormulaEvaluationError("unsupported_formula", "AVERAGEIF has no matching numeric values");
      return matched.reduce((total, value) => total + value, 0) / matched.length;
    }
    case "COUNTIFS": {
      if (args.length < 2 || args.length % 2 !== 0) throw new FormulaEvaluationError("invalid_formula", "COUNTIFS requires criteria range and criterion pairs");
      const ranges = validateCriteriaRanges(args, 0, "COUNTIFS");
      return ranges[0].values.reduce((count, _value, index) => count + (ranges.every((range) => criteriaPairMatches(range.values[index], range.criterion)) ? 1 : 0), 0);
    }
    case "SUMIFS": {
      if (args.length < 3 || args.length % 2 !== 1) throw new FormulaEvaluationError("invalid_formula", "SUMIFS requires a sum range and criteria range and criterion pairs");
      const sumRange = flatten(args[0]);
      const ranges = validateCriteriaRanges(args, 1, "SUMIFS");
      if (ranges.some((range) => range.values.length !== sumRange.length)) throw new FormulaEvaluationError("unsupported_formula", "SUMIFS ranges must have matching sizes");
      return sumRange.reduce((total, value, index) => total + (ranges.every((range) => criteriaPairMatches(range.values[index], range.criterion)) && typeof value === "number" ? value : 0), 0);
    }
    case "AVERAGEIFS": {
      if (args.length < 3 || args.length % 2 !== 1) throw new FormulaEvaluationError("invalid_formula", "AVERAGEIFS requires an average range and criteria range and criterion pairs");
      const averageRange = flatten(args[0]);
      const ranges = validateCriteriaRanges(args, 1, "AVERAGEIFS");
      if (ranges.some((range) => range.values.length !== averageRange.length)) throw new FormulaEvaluationError("unsupported_formula", "AVERAGEIFS ranges must have matching sizes");
      const matched = averageRange.filter((value, index) => ranges.every((range) => criteriaPairMatches(range.values[index], range.criterion)) && typeof value === "number" && Number.isFinite(value));
      if (!matched.length) throw new FormulaEvaluationError("unsupported_formula", "AVERAGEIFS has no matching values");
      return matched.reduce((total, value) => total + value, 0) / matched.length;
    }
    case "MINIFS":
    case "MAXIFS": {
      if (args.length < 3 || args.length % 2 !== 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires a result range and criteria range and criterion pairs`);
      const resultRange = flatten(args[0]);
      const criteriaRanges = validateCriteriaRanges(args, 1, name.toUpperCase());
      if (criteriaRanges.some((range) => range.values.length !== resultRange.length)) {
        throw new FormulaEvaluationError("unsupported_formula", `${name.toUpperCase()} ranges must have matching sizes`);
      }
      const matched = resultRange.filter((value, index) =>
        criteriaRanges.every((range) => criteriaPairMatches(range.values[index], range.criterion))
        && typeof value === "number" && Number.isFinite(value));
      if (!matched.length) return 0;
      return name.toUpperCase() === "MINIFS" ? Math.min(...matched) : Math.max(...matched);
    }
    case "RANK.EQ": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "RANK.EQ requires a number, reference, and optional order");
      const number = numberValue(args[0]);
      const reference = flatten(args[1]).filter((value) => typeof value === "number" && Number.isFinite(value));
      if (!reference.length) throw new FormulaEvaluationError("unsupported_formula", "RANK.EQ reference contains no numeric values");
      const ascending = numberValue(args[2] ?? 0) !== 0;
      return 1 + reference.filter((value) => ascending ? value < number : value > number).length;
    }
    default:
      throw new FormulaEvaluationError("unsupported_formula", "unsupported function: " + name);
  }
}
