import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { tokenize } from "./formula-tokenizer.mjs";
import { parseLambdaFunction } from "./formula-lambda-functions.mjs";
import { evaluateBuiltinFunction } from "./formula-functions.mjs";
import {
  flatten,
  mapArrayBinary,
  numberValue,
  truthy,
  textValue,
  excelEquals,
  excelCompare,
} from "./formula-values.mjs";

import {
  columnIndex,
  columnName,
  formulaFromR1C1,
} from "./formula-references.mjs";

const FORMULA_LAMBDA = Symbol("formula lambda");

export { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
export {
  formulaFromR1C1,
  formulaToR1C1,
  shiftFormulaReferences,
  translateFormula,
} from "./formula-references.mjs";


function isCellReference(value) {
  return /^\$?[A-Za-z]{1,3}\$?[1-9][0-9]*$/.test(value);
}

function fullColumnIndex(value) {
  if (!/^\$?[A-Za-z]{1,3}$/.test(value)) return null;
  const index = columnIndex(value.replaceAll("$", ""));
  return index >= 0 && index < 16_384 ? index : null;
}

function fullRowNumber(value) {
  if (!/^\$?[1-9][0-9]*$/.test(value)) return null;
  const row = Number(value.replaceAll("$", ""));
  return Number.isInteger(row) && row <= 1_048_576 ? row : null;
}

function normalizeLetName(value) {
  const name = value.replace(/^_xlpm\./i, "");
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) || isCellReference(name) || /^(?:r|c)$/i.test(name)) {
    throw new FormulaEvaluationError("invalid_formula", "LET variable name is invalid");
  }
  return name.toLocaleLowerCase();
}

function normalizeLambdaParameterName(value) {
  const name = value.replace(/^_xlpm\./i, "");
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) || isCellReference(name)) {
    throw new FormulaEvaluationError("invalid_formula", "LAMBDA parameter name is invalid");
  }
  return name.toLocaleLowerCase();
}

function cellCoordinate(reference) {
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]*)$/.exec(reference);
  if (!match) throw new FormulaEvaluationError("unsupported_formula", "OFFSET requires a cell or range reference");
  return { row: Number(match[2]) - 1, column: columnIndex(match[1]) };
}


class FormulaParser {
  constructor(tokens, context, localNames = new Map()) {
    this.tokens = tokens;
    this.context = context;
    this.index = 0;
    this.localNames = localNames;
  }

  current() {
    return this.tokens[this.index];
  }

  consume(type, value = undefined) {
    const token = this.current();
    if (token.type !== type || (value !== undefined && token.value !== value)) {
      throw new FormulaEvaluationError("invalid_formula", "expected " + (value ?? type));
    }
    this.index += 1;
    return token;
  }

  parseReferenceArgument() {
    let identifier = this.consume("identifier").value;
    let sheetName;
    if (identifier.includes("!")) {
      const separator = identifier.lastIndexOf("!");
      sheetName = identifier.slice(0, separator).replace(/^'|'$/g, "").replaceAll("''", "'");
      identifier = identifier.slice(separator + 1);
    } else if (this.current().type === "operator" && this.current().value === "!") {
      sheetName = identifier;
      this.consume("operator", "!");
      identifier = this.consume("identifier").value;
    }
    if (!isCellReference(identifier)) {
      if (sheetName || typeof this.context.getNamedReference !== "function") {
        throw new FormulaEvaluationError("unsupported_formula", "OFFSET requires a cell, range, or defined-name reference");
      }
      return this.context.getNamedReference(identifier);
    }
    const start = identifier;
    let end = identifier;
    if (this.current().type === ":") {
      this.consume(":");
      end = this.consume("identifier").value;
      if (!isCellReference(end)) {
        throw new FormulaEvaluationError("unsupported_formula", "OFFSET range endpoints must be cell references");
      }
    }
    return { start, end, sheetName };
  }

  parseOffset() {
    const reference = this.parseReferenceArgument();
    this.consume(",");
    const rowOffset = Math.trunc(numberValue(this.parseComparison()));
    this.consume(",");
    const columnOffset = Math.trunc(numberValue(this.parseComparison()));
    const first = cellCoordinate(reference.start);
    const last = cellCoordinate(reference.end);
    const start = { row: Math.min(first.row, last.row), column: Math.min(first.column, last.column) };
    const end = { row: Math.max(first.row, last.row), column: Math.max(first.column, last.column) };
    if (end.row >= 1_048_576 || end.column >= 16_384) {
      throw new FormulaEvaluationError("unsupported_formula", "OFFSET source reference is outside worksheet limits");
    }
    let height = end.row - start.row + 1;
    let width = end.column - start.column + 1;
    if (this.current().type === ",") {
      this.consume(",");
      if (this.current().type === ",") {
        this.consume(",");
        if (this.current().type !== ")") width = Math.trunc(numberValue(this.parseComparison()));
      } else if (this.current().type !== ")") {
        height = Math.trunc(numberValue(this.parseComparison()));
        if (this.current().type === ",") {
          this.consume(",");
          if (this.current().type !== ")") width = Math.trunc(numberValue(this.parseComparison()));
        }
      }
    }
    this.consume(")");
    if (height < 1 || width < 1) {
      throw new FormulaEvaluationError("unsupported_formula", "OFFSET height and width must be positive");
    }
    const targetStart = { row: start.row + rowOffset, column: start.column + columnOffset };
    const targetEnd = { row: targetStart.row + height - 1, column: targetStart.column + width - 1 };
    if (targetStart.row < 0 || targetStart.column < 0 || targetEnd.row >= 1_048_576 || targetEnd.column >= 16_384) {
      throw new FormulaEvaluationError("unsupported_formula", "OFFSET target is outside worksheet limits");
    }
    const startAddress = `${columnName(targetStart.column)}${targetStart.row + 1}`;
    if (height === 1 && width === 1) {
      if (typeof this.context.getCell !== "function") {
        throw new FormulaEvaluationError("unsupported_formula", "OFFSET references are unavailable in this context");
      }
      return this.context.getCell(startAddress, reference.sheetName);
    }
    if (typeof this.context.getRange !== "function") {
      throw new FormulaEvaluationError("unsupported_formula", "OFFSET ranges are unavailable in this context");
    }
    const endAddress = `${columnName(targetEnd.column)}${targetEnd.row + 1}`;
    return this.context.getRange(startAddress, endAddress, reference.sheetName);
  }

  parse() {
    const result = this.parseComparison();
    if (this.current().type !== "eof") {
      throw new FormulaEvaluationError("invalid_formula", "unexpected token at end of formula");
    }
    return result;
  }

  parseComparison() {
    let left = this.parseConcatenation();
    while (this.current().type === "operator" && ["=", ">", "<", ">=", "<=", "<>"].includes(this.current().value)) {
      const operator = this.consume("operator").value;
      const right = this.parseConcatenation();
      left = mapArrayBinary(left, right, (leftValue, rightValue) => {
        const comparison = excelCompare(leftValue, rightValue);
        if (operator === "=") return excelEquals(leftValue, rightValue);
        if (operator === "<>") return !excelEquals(leftValue, rightValue);
        if (operator === ">") return comparison > 0;
        if (operator === "<") return comparison < 0;
        if (operator === ">=") return comparison >= 0;
        return comparison <= 0;
      });
    }
    return left;
  }

  parseConcatenation() {
    let left = this.parseAdditive();
    while (this.current().type === "operator" && this.current().value === "&") {
      this.consume("operator", "&");
      const right = this.parseAdditive();
      left = mapArrayBinary(left, right, (leftValue, rightValue) => textValue(leftValue) + textValue(rightValue));
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.current().type === "operator" && ["+", "-"].includes(this.current().value)) {
      const operator = this.consume("operator").value;
      const right = this.parseMultiplicative();
      left = mapArrayBinary(left, right, (leftValue, rightValue) => operator === "+"
        ? numberValue(leftValue) + numberValue(rightValue)
        : numberValue(leftValue) - numberValue(rightValue));
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.current().type === "operator" && ["*", "/"].includes(this.current().value)) {
      const operator = this.consume("operator").value;
      const right = this.parseUnary();
      left = mapArrayBinary(left, right, (leftValue, rightValue) => {
        if (operator === "/" && numberValue(rightValue) === 0) throw new FormulaEvaluationError("unsupported_formula", "formula divides by zero");
        return operator === "*" ? numberValue(leftValue) * numberValue(rightValue) : numberValue(leftValue) / numberValue(rightValue);
      });
    }
    return left;
  }

  parseUnary() {
    if (this.current().type === "operator" && ["+", "-"].includes(this.current().value)) {
      const operator = this.consume("operator").value;
      const value = this.parseUnary();
      return mapArrayBinary(value, 0, (item) => operator === "-" ? -numberValue(item) : numberValue(item));
    }
    return this.parseExponent();
  }

  parseExponent() {
    const left = this.parsePostfix();
    if (this.current().type === "operator" && this.current().value === "^") {
      this.consume("operator", "^");
      return mapArrayBinary(left, this.parseUnary(), (leftValue, rightValue) => {
        const result = numberValue(leftValue) ** numberValue(rightValue);
        if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "exponentiation returned a non-finite value");
        return result;
      });
    }
    return left;
  }

  parsePostfix() {
    let value = this.parsePrimary();
    while (this.current().type === "operator" && this.current().value === "%") {
      this.consume("operator", "%");
      value = mapArrayBinary(value, 100, (item, divisor) => numberValue(item) / divisor);
    }
    return value;
  }

  parsePrimary() {
    const token = this.current();
    if (token.type === "array_start") return this.parseArrayConstant();
    if (token.type === "structured_reference") {
      this.consume("structured_reference");
      if (typeof this.context.getTableReference !== "function") {
        throw new FormulaEvaluationError("unsupported_formula", "structured table references are unavailable in this context");
      }
      return this.context.getTableReference(token.value);
    }
    if (token.type === "number") {
      this.index += 1;
      if (this.current().type === ":") return this.parseFullRowRange(token.value);
      return token.value;
    }
    if (token.type === "string") {
      this.index += 1;
      return token.value;
    }
    if (token.type === "(") {
      this.consume("(");
      const value = this.parseComparison();
      this.consume(")");
      return value;
    }
    if (token.type !== "identifier") {
      throw new FormulaEvaluationError("invalid_formula", "expected a value");
    }
    let identifier = this.consume("identifier").value;
    if (this.current().type === "(") {
      return this.parseFunction(identifier);
    }
    if (identifier.toUpperCase() === "TRUE") return true;
    if (identifier.toUpperCase() === "FALSE") return false;
    if (!identifier.includes("!") && !isCellReference(identifier) && this.current().type !== ":") {
      const localName = identifier.replace(/^_xlpm\./i, "").toLocaleLowerCase();
      if (this.localNames.has(localName)) return this.localNames.get(localName);
    }
    let sheetName;
    if (identifier.includes("!")) {
      const separator = identifier.lastIndexOf("!");
      sheetName = identifier.slice(0, separator).replace(/^'|'$/g, "").replaceAll("''", "'");
      identifier = identifier.slice(separator + 1);
    } else if (this.current().type === "operator" && this.current().value === "!") {
      sheetName = identifier;
      this.consume("operator", "!");
      if (this.current().type === "number" && this.tokens[this.index + 1]?.type === ":") {
        identifier = String(this.consume("number").value);
      } else {
        identifier = this.consume("identifier").value;
      }
    }
    const firstColumn = fullColumnIndex(identifier);
    if (firstColumn !== null && this.current().type === ":") {
      this.consume(":");
      const end = this.consume("identifier").value;
      if (fullColumnIndex(end) === null) {
        throw new FormulaEvaluationError("invalid_formula", "full-column range endpoint must be a column reference");
      }
      if (typeof this.context.getFullColumnRange !== "function") {
        throw new FormulaEvaluationError("unsupported_formula", "full-column references are unavailable in this context");
      }
      return this.context.getFullColumnRange(identifier, end, sheetName);
    }
    if (fullRowNumber(identifier) !== null && this.current().type === ":") {
      return this.parseFullRowRange(fullRowNumber(identifier), sheetName);
    }
    if (!isCellReference(identifier)) {
      if (typeof this.context.getName === "function") return this.context.getName(identifier, sheetName);
      throw new FormulaEvaluationError("unsupported_formula", "unsupported identifier: " + identifier);
    }
    if (this.current().type === ":") {
      this.consume(":");
      const end = this.consume("identifier").value;
      if (!isCellReference(end)) throw new FormulaEvaluationError("invalid_formula", "range endpoint must be a cell");
      return this.context.getRange(identifier, end, sheetName);
    }
    if (this.current().type === "operator" && this.current().value === "#") {
      this.consume("operator", "#");
      if (typeof this.context.getSpill !== "function") {
        throw new FormulaEvaluationError("unsupported_formula", "dynamic array references are unavailable in this context");
      }
      return this.context.getSpill(identifier, sheetName);
    }
    return this.context.getCell(identifier, sheetName);
  }

  parseArrayConstant() {
    this.consume("array_start");
    const rows = [];
    let row = [];
    let cellCount = 0;
    while (this.current().type !== "array_end") {
      let sign = 1;
      if (this.current().type === "operator" && ["+", "-"].includes(this.current().value)) {
        if (this.consume("operator").value === "-") sign = -1;
      }
      const token = this.current();
      let value;
      if (token.type === "number") {
        value = sign * this.consume("number").value;
      } else if (token.type === "string" && sign === 1) {
        value = this.consume("string").value;
      } else if (token.type === "identifier" && sign === 1 && ["TRUE", "FALSE"].includes(token.value.toUpperCase())) {
        value = this.consume("identifier").value.toUpperCase() === "TRUE";
      } else {
        throw new FormulaEvaluationError("invalid_formula", "array constants accept only numbers, strings, and logical values");
      }
      row.push(value);
      cellCount += 1;
      if (cellCount > 100_000) {
        throw new FormulaEvaluationError("unsupported_formula", "array constants are limited to 100000 cells");
      }
      if (this.current().type === ",") {
        this.consume(",");
        if ([",", "array_row", "array_end"].includes(this.current().type)) {
          throw new FormulaEvaluationError("invalid_formula", "array constants cannot contain empty values");
        }
      } else if (this.current().type === "array_row") {
        this.consume("array_row");
        rows.push(row);
        row = [];
        if ([",", "array_row", "array_end"].includes(this.current().type)) {
          throw new FormulaEvaluationError("invalid_formula", "array constants cannot contain empty values");
        }
      } else if (this.current().type !== "array_end") {
        throw new FormulaEvaluationError("invalid_formula", "array constant values must be separated by commas or semicolons");
      }
    }
    this.consume("array_end");
    if (row.length === 0) throw new FormulaEvaluationError("invalid_formula", "array constants cannot be empty");
    rows.push(row);
    if (rows.some((currentRow) => currentRow.length !== row.length)) {
      throw new FormulaEvaluationError("invalid_formula", "array constants must have a rectangular shape");
    }
    return rows;
  }

  parseFullRowRange(firstRow, sheetName = undefined) {
    this.consume(":");
    const endpoint = this.current();
    const lastRow = endpoint.type === "number"
      ? String(this.consume("number").value)
      : this.consume("identifier").value;
    const first = fullRowNumber(String(firstRow));
    const last = fullRowNumber(lastRow);
    if (first === null || last === null) {
      throw new FormulaEvaluationError("invalid_formula", "full-row range endpoints must be valid row numbers");
    }
    if (typeof this.context.getFullRowRange !== "function") {
      throw new FormulaEvaluationError("unsupported_formula", "full-row references are unavailable in this context");
    }
    return this.context.getFullRowRange(first, last, sheetName);
  }

  parseFunction(name) {
    this.consume("(");
    if (name.toUpperCase() === "LET") return this.parseLet();
    if (name.toUpperCase() === "LAMBDA") return this.parseLambda();
    const lambdaFunctionName = name.toUpperCase();
    if (["BYROW", "BYCOL", "MAP", "REDUCE", "SCAN", "MAKEARRAY", "GROUPBY", "PIVOTBY"].includes(lambdaFunctionName)) {
      return parseLambdaFunction(this, lambdaFunctionName, { FormulaParser, FORMULA_LAMBDA });
    }
    if (name.toUpperCase() === "OFFSET") return this.parseOffset();
    if (["ROW", "COLUMN"].includes(name.toUpperCase())) return this.parseRowOrColumn(name.toUpperCase());
    if (["FORMULATEXT", "ISFORMULA"].includes(name.toUpperCase())) return this.parseFormulaInspection(name.toUpperCase());
    if (name.toUpperCase() === "SUBTOTAL") return this.parseSubtotal();
    if (name.toUpperCase() === "SORTBY") return this.parseSortBy();
    const args = [];
    const argumentErrors = [];
    if (this.current().type !== ")") {
      const parseArgument = () => {
        try {
          args.push(this.parseComparison());
          argumentErrors.push(null);
        } catch (error) {
          if (!['unsupported_formula', 'lookup_not_found'].includes(error?.code)) throw error;
          args.push(null);
          argumentErrors.push(error);
        }
      };
      while (this.current().type !== ")") {
        if (this.current().type === ",") {
          args.push(null);
          argumentErrors.push(null);
          this.consume(",");
          if (this.current().type === ")") {
            args.push(null);
            argumentErrors.push(null);
            break;
          }
          continue;
        }
        parseArgument();
        if (this.current().type !== ",") break;
        this.consume(",");
        if (this.current().type === ")") {
          args.push(null);
          argumentErrors.push(null);
          break;
        }
      }
    }
    this.consume(")");
    if (name.toUpperCase() === "IFS") {
      if (args.length < 2 || args.length % 2 !== 0) throw new FormulaEvaluationError("invalid_formula", "IFS requires condition/value pairs");
      for (let index = 0; index < args.length; index += 2) {
        if (argumentErrors[index]) throw argumentErrors[index];
        if (truthy(args[index])) {
          if (argumentErrors[index + 1]) throw argumentErrors[index + 1];
          return args[index + 1];
        }
      }
      throw new FormulaEvaluationError("lookup_not_found", "IFS found no true condition");
    }
    if (name.toUpperCase() === "SWITCH") {
      if (args.length < 3) throw new FormulaEvaluationError("invalid_formula", "SWITCH requires an expression and at least one value/result pair");
      if (argumentErrors[0]) throw argumentErrors[0];
      const expression = args[0];
      const hasDefault = args.length % 2 === 0;
      const pairEnd = hasDefault ? args.length - 1 : args.length;
      for (let index = 1; index < pairEnd; index += 2) {
        if (argumentErrors[index]) throw argumentErrors[index];
        if (excelEquals(expression, args[index])) {
          if (argumentErrors[index + 1]) throw argumentErrors[index + 1];
          return args[index + 1];
        }
      }
      if (hasDefault) {
        if (argumentErrors.at(-1)) throw argumentErrors.at(-1);
        return args.at(-1);
      }
      throw new FormulaEvaluationError("lookup_not_found", "SWITCH found no matching value");
    }
    if (name.toUpperCase() === "IF") {
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "IF requires three arguments");
      if (argumentErrors[0]) throw argumentErrors[0];
      const selectedIndex = truthy(args[0]) ? 1 : 2;
      if (argumentErrors[selectedIndex]) throw argumentErrors[selectedIndex];
      return args[selectedIndex];
    }
    if (name.toUpperCase() === "IFERROR" || name.toUpperCase() === "IFNA") {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires two arguments`);
      const firstError = argumentErrors[0];
      const catches = firstError && (name.toUpperCase() === "IFERROR" || firstError.code === "lookup_not_found");
      if (!catches) {
        if (firstError) throw firstError;
        return args[0];
      }
      if (argumentErrors[1]) throw argumentErrors[1];
      return args[1];
    }
    if (name.toUpperCase() === "INDIRECT") {
      if (args.length < 1 || args.length > 2) {
        throw new FormulaEvaluationError("invalid_formula", "INDIRECT requires reference text and an optional A1-style flag");
      }
      if (argumentErrors[0]) throw argumentErrors[0];
      if (argumentErrors[1]) throw argumentErrors[1];
      if (typeof args[0] !== "string") {
        throw new FormulaEvaluationError("unsupported_formula", "INDIRECT requires text containing a cell, range, or defined name");
      }
      const useA1 = args.length === 1 || truthy(args[1]);
      const validR1C1Reference = /^(?:(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?R(?:\[-?[0-9]+\]|[0-9]*)C(?:\[-?[0-9]+\]|[0-9]*)(?::R(?:\[-?[0-9]+\]|[0-9]*)C(?:\[-?[0-9]+\]|[0-9]*))?$/i;
      if (!useA1 && !validR1C1Reference.test(args[0])) {
        throw new FormulaEvaluationError("unsupported_formula", "INDIRECT R1C1 reference text is invalid or outside the supported forms");
      }
      const reference = useA1
        ? args[0]
        : formulaFromR1C1(args[0], this.context.baseRow, this.context.baseColumn);
      const sheetPrefix = "(?:(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?";
      const cellReference = "\\$?[A-Z]{1,3}\\$?[1-9][0-9]*";
      const fullColumnReference = "\\$?[A-Z]{1,3}:\\$?[A-Z]{1,3}";
      const fullRowReference = "\\$?[1-9][0-9]*:\\$?[1-9][0-9]*";
      const validCellReference = new RegExp(`^${sheetPrefix}(?:${cellReference}(?::${cellReference})?|${fullColumnReference}|${fullRowReference})$`, "i");
      const validDefinedName = /^[A-Za-z_][A-Za-z0-9_.]*$/;
      if (!validCellReference.test(reference) && !(useA1 && validDefinedName.test(reference))) {
        throw new FormulaEvaluationError("unsupported_formula", "INDIRECT reference text is outside the supported A1 or R1C1 reference forms");
      }
      if (validCellReference.test(reference)) {
        const address = reference.slice(reference.lastIndexOf("!") + 1);
        const endpoints = address.split(":");
        const outOfBounds = endpoints.some((endpoint) => {
          const column = /^\$?([A-Z]{1,3})/i.exec(endpoint)?.[1];
          const row = /\$?([1-9][0-9]*)$/i.exec(endpoint)?.[1];
          return (column !== undefined && columnIndex(column) >= 16_384)
            || (row !== undefined && Number(row) > 1_048_576);
        });
        if (outOfBounds) {
          throw new FormulaEvaluationError("unsupported_formula", "INDIRECT reference is outside worksheet limits");
        }
      }
      return new FormulaParser(tokenize(reference), this.context).parse();
    }
    if (["ISERROR", "ISERR", "ISNA"].includes(name.toUpperCase())) {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one argument`);
      const error = argumentErrors[0];
      if (!error) return false;
      if (name.toUpperCase() === "ISNA") return error.code === "lookup_not_found";
      if (name.toUpperCase() === "ISERR") return error.code !== "lookup_not_found";
      return true;
    }
    if (["ISBLANK", "ISNUMBER", "ISTEXT", "ISLOGICAL", "ISNONTEXT", "TYPE"].includes(name.toUpperCase())) {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires one argument`);
      const value = args[0];
      switch (name.toUpperCase()) {
        case "ISBLANK": return value === null || value === undefined;
        case "ISNUMBER": return typeof value === "number" && Number.isFinite(value);
        case "ISTEXT": return typeof value === "string";
        case "ISLOGICAL": return typeof value === "boolean";
        case "ISNONTEXT": return !argumentErrors[0] && typeof value !== "string";
        case "TYPE":
          if (argumentErrors[0]) return 16;
          if (Array.isArray(value)) return 64;
          if (typeof value === "string") return 2;
          if (typeof value === "boolean") return 4;
          return 1;
      }
    }
    const argumentError = argumentErrors.find(Boolean);
    if (argumentError) throw argumentError;
    const values = args.flatMap(flatten);
    return evaluateBuiltinFunction(name, args, values, this.context);
  }

  parseLet() {
    const parentNames = this.localNames;
    this.localNames = new Map(parentNames);
    try {
      while (true) {
        const variable = this.consume("identifier").value;
        const key = normalizeLetName(variable);
        this.consume(",");
        this.localNames.set(key, this.parseComparison());
        if (this.current().type !== ",") {
          throw new FormulaEvaluationError("invalid_formula", "LET requires a final calculation after its bindings");
        }
        this.consume(",");
        if (this.current().type === "identifier" && this.tokens[this.index + 1]?.type === ",") {
          continue;
        }
        if (this.current().type === ")") {
          throw new FormulaEvaluationError("invalid_formula", "LET requires a final calculation after its bindings");
        }
        const result = this.parseComparison();
        this.consume(")");
        return result;
      }
    } finally {
      this.localNames = parentNames;
    }
  }

  parseLambda() {
    const commas = [];
    let depth = 0;
    let closeIndex = -1;
    for (let index = this.index; index < this.tokens.length; index += 1) {
      const token = this.tokens[index];
      if (token.type === "(") depth += 1;
      else if (token.type === ")") {
        if (depth === 0) {
          closeIndex = index;
          break;
        }
        depth -= 1;
      } else if (token.type === "," && depth === 0) commas.push(index);
    }
    if (closeIndex < 0 || commas.length === 0) {
      throw new FormulaEvaluationError("invalid_formula", "LAMBDA requires parameter names and a calculation");
    }
    const parameters = [];
    const nameStarts = [this.index, ...commas.slice(0, -1).map((index) => index + 1)];
    const nameEnds = commas.slice(0, -1).concat(commas.at(-1));
    for (let index = 0; index < nameStarts.length; index += 1) {
      const start = nameStarts[index];
      const end = nameEnds[index];
      if (end !== start + 1 || this.tokens[start].type !== "identifier") {
        throw new FormulaEvaluationError("invalid_formula", "LAMBDA parameters must be valid names");
      }
      const key = normalizeLambdaParameterName(this.tokens[start].value);
      if (parameters.includes(key)) {
        throw new FormulaEvaluationError("invalid_formula", "LAMBDA parameter names must be unique");
      }
      parameters.push(key);
    }
    const bodyStart = commas.at(-1) + 1;
    if (bodyStart >= closeIndex) {
      throw new FormulaEvaluationError("invalid_formula", "LAMBDA requires a calculation");
    }
    const bodyTokens = this.tokens.slice(bodyStart, closeIndex);
    bodyTokens.push({ type: "eof", value: "" });
    this.index = closeIndex + 1;
    return {
      [FORMULA_LAMBDA]: true,
      parameters,
      bodyTokens,
      context: this.context,
      localNames: new Map(this.localNames),
    };
  }





  parseRowOrColumn(functionName) {
    let reference = null;
    if (this.current().type !== ")") reference = this.parseReferenceArgument();
    this.consume(")");
    if (!reference) {
      const coordinate = functionName === "ROW" ? this.context.baseRow : this.context.baseColumn;
      return Number.isInteger(coordinate) && coordinate >= 0 ? coordinate + 1 : 1;
    }
    if (!reference.start || !reference.end) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a direct cell or range reference`);
    }
    const coordinate = (address) => {
      const match = /^\$?([A-Z]{1,3})\$?([1-9][0-9]*)$/i.exec(address);
      if (!match) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a cell or range reference`);
      return { row: Number(match[2]) - 1, column: columnIndex(match[1]) };
    };
    const start = coordinate(reference.start);
    const end = coordinate(reference.end);
    if ([start.row, end.row].some((row) => row < 0 || row >= 1_048_576)
      || [start.column, end.column].some((column) => column < 0 || column >= 16_384)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} reference is outside worksheet limits`);
    }
    if (functionName === "ROW") {
      const firstRow = Math.min(start.row, end.row);
      const count = Math.abs(end.row - start.row) + 1;
      return count === 1 ? firstRow + 1 : Array.from({ length: count }, (_value, index) => [firstRow + index + 1]);
    }
    const firstColumn = Math.min(start.column, end.column);
    const count = Math.abs(end.column - start.column) + 1;
    return count === 1 ? firstColumn + 1 : [Array.from({ length: count }, (_value, index) => firstColumn + index + 1)];
  }

  parseFormulaInspection(functionName) {
    if (this.current().type === ")") {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one cell or range reference`);
    }
    const reference = this.parseReferenceArgument();
    this.consume(")");
    if (!reference?.start || !reference?.end || typeof this.context.getFormula !== "function") {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires an in-workbook cell or range reference`);
    }
    const coordinate = (address) => {
      const match = /^\$?([A-Z]{1,3})\$?([1-9][0-9]*)$/i.exec(address);
      if (!match) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a cell or range reference`);
      return { row: Number(match[2]) - 1, column: columnIndex(match[1]) };
    };
    const first = coordinate(reference.start);
    const last = coordinate(reference.end);
    const row = Math.min(first.row, last.row);
    const column = Math.min(first.column, last.column);
    if (row >= 1_048_576 || column >= 16_384) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} reference is outside worksheet limits`);
    }
    const address = `${columnName(column)}${row + 1}`;
    const formula = this.context.getFormula(address, reference.sheetName);
    if (functionName === "ISFORMULA") return typeof formula === "string" && formula.startsWith("=");
    if (typeof formula !== "string" || !formula.startsWith("=") || formula.length > 8_192) {
      throw new FormulaEvaluationError("lookup_not_found", "FORMULATEXT reference does not contain a displayable formula");
    }
    return formula;
  }

  parseSubtotal() {
    const functionNumber = this.parseComparison();
    if (this.current().type !== ",") {
      throw new FormulaEvaluationError("invalid_formula", "SUBTOTAL requires a function number and at least one reference");
    }
    this.consume(",");
    const references = [];
    while (true) {
      const reference = this.parseReferenceArgument();
      if (!reference?.start || !reference?.end) {
        throw new FormulaEvaluationError("unsupported_formula", "SUBTOTAL requires direct cell, range, or defined-name references");
      }
      references.push(reference);
      if (this.current().type !== ",") break;
      this.consume(",");
      if (this.current().type === ")") {
        throw new FormulaEvaluationError("invalid_formula", "SUBTOTAL cannot contain an empty reference argument");
      }
      if (references.length >= 254) {
        throw new FormulaEvaluationError("invalid_formula", "SUBTOTAL accepts at most 254 references");
      }
    }
    this.consume(")");
    if (typeof this.context.getSubtotal !== "function") {
      throw new FormulaEvaluationError("unsupported_formula", "SUBTOTAL references are unavailable in this context");
    }
    return this.context.getSubtotal(functionNumber, references);
  }

  parseSortBy() {
    const args = [];
    if (this.current().type === ")") throw new FormulaEvaluationError("invalid_formula", "SORTBY requires an array and at least one sort array");
    args.push(this.parseComparison());
    while (this.current().type === ",") {
      this.consume(",");
      if (this.current().type === "," || this.current().type === ")") args.push(undefined);
      else args.push(this.parseComparison());
    }
    this.consume(")");
    return evaluateBuiltinFunction("SORTBY", args, []);
  }
}

function stripFutureFunctionPrefixes(source) {
  let output = "";
  let quote = null;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      output += character;
      if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      output += character;
      continue;
    }
    if (source.slice(index, index + 12).toLocaleLowerCase() === "_xlfn._xlws.") {
      index += 11;
      continue;
    }
    if (source.slice(index, index + 6).toLocaleLowerCase() === "_xlfn.") {
      index += 5;
      continue;
    }
    output += character;
  }
  return output;
}

export function evaluateFormula(formula, context) {
  if (typeof formula !== "string" || !formula.trim().startsWith("=")) {
    throw new FormulaEvaluationError("invalid_formula", "formula must start with '='");
  }
  const source = stripFutureFunctionPrefixes(formula.trim().slice(1));
  const result = new FormulaParser(tokenize(source), context).parse();
  if (result?.[FORMULA_LAMBDA]) {
    throw new FormulaEvaluationError("unsupported_formula", "LAMBDA values must be used by a supported BYROW or BYCOL formula");
  }
  return result;
}
