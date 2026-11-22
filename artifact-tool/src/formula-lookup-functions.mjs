import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import {
  compareArrays,
  excelCompare,
  excelEquals,
  flatten,
  numberValue,
  wildcardMatches,
} from "./formula-values.mjs";
import { columnName } from "./formula-references.mjs";

export const LOOKUP_FUNCTION_NAMES = new Set([
  "ADDRESS",
  "MATCH",
  "XMATCH",
  "INDEX",
  "VLOOKUP",
  "HLOOKUP",
  "LOOKUP",
  "XLOOKUP",
]);

export function evaluateLookupFunction(name, args, values) {
  switch (name.toUpperCase()) {
    case "ADDRESS": {
      if (args.length < 2 || args.length > 5) {
        throw new FormulaEvaluationError("invalid_formula", "ADDRESS requires two to five arguments");
      }
      const row = Math.trunc(numberValue(args[0]));
      const column = Math.trunc(numberValue(args[1]));
      const absoluteMode = Math.trunc(numberValue(args[2] ?? 1));
      if (!Number.isFinite(row) || !Number.isFinite(column) || row < 1 || row > 1_048_576
        || column < 1 || column > 16_384 || absoluteMode < 1 || absoluteMode > 4) {
        throw new FormulaEvaluationError("unsupported_formula", "ADDRESS row, column, or absolute mode is outside its supported range");
      }
      const a1 = args[3] === undefined || Boolean(args[3]);
      let reference;
      if (!a1) {
        reference = `R${absoluteMode === 3 || absoluteMode === 4 ? `[${row}]` : row}C${absoluteMode === 2 || absoluteMode === 4 ? `[${column}]` : column}`;
      } else {
        const columnNameValue = columnName(column - 1);
        const absoluteColumn = absoluteMode === 1 || absoluteMode === 3;
        const absoluteRow = absoluteMode === 1 || absoluteMode === 2;
        reference = `${absoluteColumn ? "$" : ""}${columnNameValue}${absoluteRow ? "$" : ""}${row}`;
      }
      const sheet = args[4] === undefined ? "" : String(args[4]);
      if (!sheet) return reference;
      const sheetPrefix = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`;
      return `${sheetPrefix}!${reference}`;
    }
    case "MATCH": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "MATCH requires a lookup value, lookup array, and optional match type");
      const list = flatten(args[1] ?? []);
      const matchType = numberValue(args[2] ?? 1);
      if (![1, 0, -1].includes(matchType)) throw new FormulaEvaluationError("unsupported_formula", "MATCH match type must be -1, 0, or 1");
      const exact = list.findIndex((value) => typeof args[0] === "string" && /[*?~]/.test(args[0])
        ? wildcardMatches(String(value ?? ""), args[0])
        : excelEquals(value, args[0]));
      if (exact >= 0) return exact + 1;
      if (matchType === 0) throw new FormulaEvaluationError("lookup_not_found", "MATCH value not found");
      const direction = matchType === 1 ? 1 : -1;
      const sorted = list.every((value, index) => index === 0 || direction * excelCompare(value, list[index - 1]) >= 0);
      if (!sorted) throw new FormulaEvaluationError("unsupported_formula", "MATCH approximate mode requires lookup values sorted in the selected direction");
      const candidates = list.map((value, index) => ({ value, index })).filter(({ value }) => matchType === 1
        ? excelCompare(value, args[0]) <= 0
        : excelCompare(value, args[0]) >= 0);
      const found = candidates.at(-1);
      if (!found) throw new FormulaEvaluationError("lookup_not_found", "MATCH value not found");
      return found.index + 1;
    }
    case "XMATCH": {
      if (args.length < 2 || args.length > 4) throw new FormulaEvaluationError("invalid_formula", "XMATCH requires a lookup value, lookup array, and optional match and search modes");
      const list = flatten(args[1] ?? []);
      if (!list.length) throw new FormulaEvaluationError("lookup_not_found", "XMATCH lookup array is empty");
      const matchMode = numberValue(args[2] ?? 0);
      const searchMode = numberValue(args[3] ?? 1);
      if (![0, -1, 1, 2].includes(matchMode)) throw new FormulaEvaluationError("unsupported_formula", "XMATCH match mode is unsupported");
      if (![1, -1, 2, -2].includes(searchMode)) throw new FormulaEvaluationError("unsupported_formula", "XMATCH search mode is unsupported");
      const wildcard = matchMode === 2;
      if (Math.abs(searchMode) === 2 && wildcard) throw new FormulaEvaluationError("unsupported_formula", "XMATCH wildcard matching is not supported with binary search");
      let foundIndex;
      if (Math.abs(searchMode) === 2) {
        const direction = searchMode === 2 ? 1 : -1;
        const sorted = list.every((value, index) => index === 0 || direction * excelCompare(value, list[index - 1]) >= 0);
        if (!sorted) throw new FormulaEvaluationError("unsupported_formula", "XMATCH binary search requires lookup values sorted in the selected direction");
        let low = 0;
        let high = list.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (direction * excelCompare(list[middle], args[0]) < 0) low = middle + 1;
          else high = middle;
        }
        if (low < list.length && excelEquals(list[low], args[0])) foundIndex = low;
      } else {
        const indexes = Array.from({ length: list.length }, (_value, index) => index);
        if (searchMode === -1) indexes.reverse();
        foundIndex = indexes.find((index) => wildcard
          ? wildcardMatches(String(list[index] ?? ""), String(args[0] ?? ""))
          : excelEquals(list[index], args[0]));
      }
      if (foundIndex !== undefined) return foundIndex + 1;
      if (matchMode === 0 || matchMode === 2) throw new FormulaEvaluationError("lookup_not_found", "XMATCH value not found");
      const candidates = list.map((value, index) => ({ value, index })).filter(({ value }) => matchMode === -1
        ? excelCompare(value, args[0]) <= 0
        : excelCompare(value, args[0]) >= 0);
      if (!candidates.length) throw new FormulaEvaluationError("lookup_not_found", "XMATCH value not found");
      candidates.sort((left, right) => matchMode === -1
        ? excelCompare(right.value, left.value) || left.index - right.index
        : excelCompare(left.value, right.value) || left.index - right.index);
      return candidates[0].index + 1;
    }
    case "INDEX": {
      const matrix = args[0];
      if (!Array.isArray(matrix)) throw new FormulaEvaluationError("invalid_formula", "INDEX requires a range");
      const row = Math.trunc(numberValue(args[1] ?? 1)) - 1;
      const column = Math.trunc(numberValue(args[2] ?? 1)) - 1;
      const result = Array.isArray(matrix[row]) ? matrix[row][column] : flatten(matrix)[row];
      if (result === undefined) throw new FormulaEvaluationError("unsupported_formula", "INDEX is outside the supplied range");
      return result;
    }
    case "VLOOKUP": {
      const matrix = args[1];
      if (!Array.isArray(matrix) || !matrix.every(Array.isArray)) throw new FormulaEvaluationError("invalid_formula", "VLOOKUP requires a rectangular range");
      const exact = args[3] === false || args[3] === 0;
      let found = matrix.find((row) => excelEquals(row[0], args[0]));
      if (!found && !exact) found = matrix.filter((row) => row[0] <= args[0]).at(-1);
      const column = Math.trunc(numberValue(args[2] ?? 1)) - 1;
      if (!found) throw new FormulaEvaluationError("lookup_not_found", "VLOOKUP value not found");
      if (column < 0 || column >= found.length) throw new FormulaEvaluationError("invalid_formula", "VLOOKUP column is outside the lookup range");
      return found[column];
    }
    case "HLOOKUP": {
      const matrix = args[1];
      if (args.length < 3 || args.length > 4 || !Array.isArray(matrix) || !matrix.length
        || !matrix.every((row) => Array.isArray(row) && row.length === matrix[0].length)) {
        throw new FormulaEvaluationError("invalid_formula", "HLOOKUP requires a lookup value, rectangular table, row index, and optional range lookup flag");
      }
      const row = Math.trunc(numberValue(args[2])) - 1;
      if (row < 0 || row >= matrix.length) throw new FormulaEvaluationError("invalid_formula", "HLOOKUP row index is outside the lookup range");
      const exact = args[3] === false || args[3] === 0;
      const headers = matrix[0];
      let foundColumn = -1;
      if (exact) {
        const lookup = args[0];
        foundColumn = headers.findIndex((value) => typeof lookup === "string" && /[*?~]/.test(lookup)
          ? wildcardMatches(String(value ?? ""), lookup)
          : excelEquals(value, lookup));
      } else {
        const sortedAscending = headers.every((value, index) => index === 0 || compareArrays(value, headers[index - 1]) >= 0);
        if (!sortedAscending) throw new FormulaEvaluationError("unsupported_formula", "HLOOKUP approximate matching requires the first row sorted in ascending order");
        for (let column = 0; column < headers.length; column += 1) {
          if (compareArrays(headers[column], args[0]) > 0) break;
          foundColumn = column;
        }
      }
      if (foundColumn < 0) throw new FormulaEvaluationError("lookup_not_found", "HLOOKUP value not found");
      return matrix[row][foundColumn];
    }
    case "LOOKUP": {
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "LOOKUP requires a lookup value, vector or array, and optional result vector");
      const matrix = args[1];
      if (!Array.isArray(matrix) || !matrix.length || !Array.isArray(matrix[0])
        || !matrix.every((row) => Array.isArray(row) && row.length === matrix[0].length)) {
        throw new FormulaEvaluationError("invalid_formula", "LOOKUP requires a non-empty rectangular range");
      }
      let lookupValues;
      let resultValues;
      if (args.length === 3) {
        if (matrix.length !== 1 && matrix[0].length !== 1) {
          throw new FormulaEvaluationError("invalid_formula", "LOOKUP lookup_vector must have one row or one column");
        }
        const resultMatrix = args[2];
        if (!Array.isArray(resultMatrix) || !resultMatrix.length || !Array.isArray(resultMatrix[0])
          || !resultMatrix.every((row) => Array.isArray(row) && row.length === resultMatrix[0].length)
          || resultMatrix.length !== 1 && resultMatrix[0].length !== 1) {
          throw new FormulaEvaluationError("invalid_formula", "LOOKUP result_vector must have one row or one column");
        }
        lookupValues = flatten(matrix);
        resultValues = flatten(resultMatrix);
        if (lookupValues.length !== resultValues.length) {
          throw new FormulaEvaluationError("invalid_formula", "LOOKUP vectors must have the same number of cells");
        }
      } else if (matrix[0].length > matrix.length) {
        lookupValues = matrix[0];
        resultValues = matrix.at(-1);
      } else {
        lookupValues = matrix.map((row) => row[0]);
        resultValues = matrix.map((row) => row.at(-1));
      }
      const sortedAscending = lookupValues.every((value, index) => index === 0 || compareArrays(value, lookupValues[index - 1]) >= 0);
      if (!sortedAscending) throw new FormulaEvaluationError("unsupported_formula", "LOOKUP requires lookup values sorted in ascending order");
      let foundIndex = -1;
      for (let index = 0; index < lookupValues.length; index += 1) {
        if (compareArrays(lookupValues[index], args[0]) > 0) break;
        foundIndex = index;
      }
      if (foundIndex < 0) throw new FormulaEvaluationError("lookup_not_found", "LOOKUP value is below the smallest lookup value");
      return resultValues[foundIndex];
    }
    case "XLOOKUP": {
      if (args.length < 3 || args.length > 6) throw new FormulaEvaluationError("invalid_formula", "XLOOKUP requires three to six arguments");
      const lookupValues = flatten(args[1]);
      const returnValues = flatten(args[2]);
      if (!lookupValues.length || lookupValues.length !== returnValues.length) throw new FormulaEvaluationError("unsupported_formula", "XLOOKUP lookup and return arrays must have the same nonzero size");
      const matchMode = numberValue(args[4] ?? 0);
      const searchMode = numberValue(args[5] ?? 1);
      if (![0, -1, 1, 2].includes(matchMode)) throw new FormulaEvaluationError("unsupported_formula", "XLOOKUP match mode is unsupported");
      if (![1, -1, 2, -2].includes(searchMode)) throw new FormulaEvaluationError("unsupported_formula", "XLOOKUP search mode is unsupported");
      let foundIndex;
      if (searchMode === 2 || searchMode === -2) {
        if (matchMode === 2) throw new FormulaEvaluationError("unsupported_formula", "XLOOKUP wildcard matching is not supported with binary search");
        const direction = searchMode === 2 ? 1 : -1;
        const sorted = lookupValues.every((value, index) => index === 0
          || direction * compareArrays(value, lookupValues[index - 1]) >= 0);
        if (!sorted) throw new FormulaEvaluationError("unsupported_formula", "XLOOKUP binary search requires lookup values sorted in the selected direction");
        let low = 0;
        let high = lookupValues.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (direction * compareArrays(lookupValues[middle], args[0]) < 0) low = middle + 1;
          else high = middle;
        }
        if (low < lookupValues.length && compareArrays(lookupValues[low], args[0]) === 0) {
          foundIndex = low;
        } else if (matchMode === -1) {
          foundIndex = searchMode === 2 ? low - 1 : low;
        } else if (matchMode === 1) {
          foundIndex = searchMode === 2 ? low : low - 1;
        }
        if (foundIndex < 0 || foundIndex >= lookupValues.length) foundIndex = undefined;
      } else {
        const indexes = Array.from({ length: lookupValues.length }, (_value, index) => index);
        if (searchMode === -1) indexes.reverse();
        foundIndex = indexes.find((index) => matchMode === 2
          ? wildcardMatches(String(lookupValues[index] ?? ""), String(args[0] ?? ""))
          : excelEquals(lookupValues[index], args[0]));
      }
      if (foundIndex === undefined && matchMode !== 0) {
        if (matchMode === 2) {
          if (args.length >= 4) return args[3];
          throw new FormulaEvaluationError("lookup_not_found", "XLOOKUP value not found");
        }
        const candidates = lookupValues.map((value, index) => ({ value, index })).filter(({ value }) => {
          if (matchMode === -1) return value < args[0];
          return value > args[0];
        });
        candidates.sort((left, right) => matchMode === -1 ? (right.value > left.value ? 1 : right.value < left.value ? -1 : 0) : (left.value > right.value ? 1 : left.value < right.value ? -1 : 0));
        foundIndex = candidates[0]?.index;
      }
      if (foundIndex === undefined) {
        if (args.length >= 4) return args[3];
        throw new FormulaEvaluationError("lookup_not_found", "XLOOKUP value not found");
      }
      return returnValues[foundIndex];
    }
    default:
      throw new FormulaEvaluationError("unsupported_formula", "unsupported lookup function: " + name);
  }
}
