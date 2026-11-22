import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { evaluateBuiltinFunction } from "./formula-functions.mjs";
import { evaluateGroupBy, GROUPBY_AGGREGATION_NAMES } from "./formula-grouping-functions.mjs";
import { evaluatePivotBy, PIVOTBY_AGGREGATION_NAMES } from "./formula-pivotby-functions.mjs";
import { flatten, numberValue, toMatrix } from "./formula-values.mjs";

export function parseLambdaFunction(parser, functionName, dependencies) {
  if (["BYROW", "BYCOL"].includes(functionName)) return parseByRowOrColumn(parser, functionName, dependencies);
  if (["MAP", "REDUCE", "SCAN", "MAKEARRAY"].includes(functionName)) return parseLambdaArrayFunction(parser, functionName, dependencies);
  if (functionName === "GROUPBY") return parseGroupBy(parser, dependencies);
  if (functionName === "PIVOTBY") return parsePivotBy(parser, dependencies);
  throw new FormulaEvaluationError("unsupported_formula", `unsupported LAMBDA function: ${functionName}`);
}

export function parseByRowOrColumn(parser, functionName, { FormulaParser, FORMULA_LAMBDA }) {
  const input = parser.parseComparison();
  parser.consume(",");
  const lambda = parser.parseComparison();
  parser.consume(")");
  if (!lambda?.[FORMULA_LAMBDA] || lambda.parameters.length !== 1) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a one-parameter LAMBDA`);
  }
  const matrix = toMatrix(input, functionName);
  if (matrix.length * matrix[0].length > 100_000) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} arrays are limited to 100000 cells`);
  }
  const evaluate = (argument) => {
    const localNames = new Map(lambda.localNames);
    localNames.set(lambda.parameters[0], argument);
    const result = new FormulaParser(lambda.bodyTokens, lambda.context, localNames).parse();
    if (Array.isArray(result)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} LAMBDA must return a single value`);
    }
    return result;
  };
  if (functionName === "BYROW") return matrix.map((row) => [evaluate(row.slice())]);
  return [matrix[0].map((_value, column) => evaluate(matrix.map((row) => [row[column]])))];
}

export function parseLambdaArrayFunction(parser, functionName, { FormulaParser, FORMULA_LAMBDA }) {
  const args = [];
  const initialArgumentOmitted = parser.current().type === ",";
  if (initialArgumentOmitted) {
    args.push(null);
    parser.consume(",");
  }
  if (parser.current().type !== ")") {
    args.push(parser.parseComparison());
    while (parser.current().type === ",") {
      parser.consume(",");
      args.push(parser.parseComparison());
    }
  }
  parser.consume(")");

  const evaluate = (lambda, values) => {
    if (!lambda?.[FORMULA_LAMBDA] || lambda.parameters.length !== values.length) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a LAMBDA with ${values.length} parameter${values.length === 1 ? "" : "s"}`);
    }
    const localNames = new Map(lambda.localNames);
    lambda.parameters.forEach((parameter, index) => localNames.set(parameter, values[index]));
    const result = new FormulaParser(lambda.bodyTokens, lambda.context, localNames).parse();
    if (Array.isArray(result)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} LAMBDA must return a single value`);
    }
    return result;
  };

  if (functionName === "MAP") {
    if (args.length < 2) throw new FormulaEvaluationError("invalid_formula", "MAP requires at least one array and a LAMBDA");
    const lambda = args.at(-1);
    const matrices = args.slice(0, -1).map((value) => toMatrix(value, functionName));
    const rows = matrices[0].length;
    const columns = matrices[0][0].length;
    if (rows * columns > 100_000) throw new FormulaEvaluationError("unsupported_formula", "MAP arrays are limited to 100000 cells");
    if (matrices.some((matrix) => matrix.length !== rows || matrix[0].length !== columns)) {
      throw new FormulaEvaluationError("unsupported_formula", "MAP arrays must have matching dimensions");
    }
    if (!lambda?.[FORMULA_LAMBDA] || lambda.parameters.length !== matrices.length) {
      throw new FormulaEvaluationError("invalid_formula", `MAP requires a LAMBDA with ${matrices.length} parameter${matrices.length === 1 ? "" : "s"}`);
    }
    return Array.from({ length: rows }, (_value, row) => Array.from({ length: columns }, (_item, column) =>
      evaluate(lambda, matrices.map((matrix) => matrix[row][column]))));
  }

  if (functionName === "MAKEARRAY") {
    if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "MAKEARRAY requires row count, column count, and a LAMBDA");
    const rows = numberValue(args[0]);
    const columns = numberValue(args[1]);
    if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1) {
      throw new FormulaEvaluationError("unsupported_formula", "MAKEARRAY dimensions must be positive integers");
    }
    if (rows * columns > 100_000) throw new FormulaEvaluationError("unsupported_formula", "MAKEARRAY is limited to 100000 cells");
    const lambda = args[2];
    if (!lambda?.[FORMULA_LAMBDA] || lambda.parameters.length !== 2) {
      throw new FormulaEvaluationError("invalid_formula", "MAKEARRAY requires a two-parameter LAMBDA");
    }
    return Array.from({ length: rows }, (_value, row) => Array.from({ length: columns }, (_item, column) =>
      evaluate(lambda, [row + 1, column + 1])));
  }

  if (args.length !== 3) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires an array, an optional initial value, and a LAMBDA`);
  }
  const hasInitialValue = !initialArgumentOmitted;
  const initial = hasInitialValue ? args[0] : undefined;
  const input = args[1];
  const lambda = args[2];
  if (hasInitialValue && Array.isArray(initial)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a scalar initial value`);
  }
  if (!lambda?.[FORMULA_LAMBDA] || lambda.parameters.length !== 2) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a two-parameter LAMBDA`);
  }
  const matrix = toMatrix(input, functionName);
  const items = matrix.flat();
  if (items.length > 100_000) throw new FormulaEvaluationError("unsupported_formula", `${functionName} arrays are limited to 100000 cells`);
  let accumulator = hasInitialValue ? initial : items[0];
  const results = functionName === "SCAN" && !hasInitialValue ? [accumulator] : [];
  const startIndex = hasInitialValue ? 0 : 1;
  for (const item of items.slice(startIndex)) {
    accumulator = evaluate(lambda, [accumulator, item]);
    if (functionName === "SCAN") results.push(accumulator);
  }
  if (functionName === "REDUCE") return accumulator;
  let resultIndex = 0;
  return matrix.map((row) => row.map(() => results[resultIndex++]));
}

export function parseGroupBy(parser, { FormulaParser, FORMULA_LAMBDA }) {
  const rowFields = parser.parseComparison();
  parser.consume(",");
  const values = parser.parseComparison();
  parser.consume(",");
  const selector = parser.current();
  const following = parser.tokens[parser.index + 1];
  let aggregation;
  if (selector.type === "identifier" && GROUPBY_AGGREGATION_NAMES.has(selector.value.toUpperCase())
    && [",", ")"].includes(following?.type)) {
    aggregation = { name: selector.value.toUpperCase() };
    parser.index += 1;
  } else {
    aggregation = parser.parseComparison();
  }
  const optionalArguments = [];
  while (parser.current().type === ",") {
    parser.consume(",");
    if ([",", ")"].includes(parser.current().type)) optionalArguments.push(null);
    else optionalArguments.push(parser.parseComparison());
  }
  parser.consume(")");
  if (optionalArguments.length > 5) {
    throw new FormulaEvaluationError("invalid_formula", "GROUPBY accepts at most eight arguments");
  }
  const aggregate = aggregation?.[FORMULA_LAMBDA]
    ? (groupValues) => {
      const localNames = new Map(aggregation.localNames);
      if (aggregation.parameters.length !== 1) {
        throw new FormulaEvaluationError("invalid_formula", "GROUPBY aggregation LAMBDA must accept one parameter");
      }
      localNames.set(aggregation.parameters[0], groupValues);
      const result = new FormulaParser(aggregation.bodyTokens, aggregation.context, localNames).parse();
      if (Array.isArray(result)) throw new FormulaEvaluationError("unsupported_formula", "GROUPBY aggregation LAMBDA must return a single value");
      return result;
    }
    : aggregation?.name && GROUPBY_AGGREGATION_NAMES.has(aggregation.name)
      ? (groupValues) => evaluateBuiltinFunction(aggregation.name, [groupValues], flatten(groupValues))
      : null;
  if (!aggregate) throw new FormulaEvaluationError("unsupported_formula", "GROUPBY requires a supported aggregation function or one-parameter LAMBDA");
  return evaluateGroupBy({
    rowFields,
    values,
    fieldHeaders: optionalArguments[0] ?? null,
    totalDepth: optionalArguments[1] ?? null,
    sortOrder: optionalArguments[2] ?? null,
    filterArray: optionalArguments[3] ?? null,
    fieldRelationship: optionalArguments[4] ?? 0,
  }, aggregate);
}

export function parsePivotBy(parser, { FormulaParser, FORMULA_LAMBDA }) {
  const rowFields = parser.parseComparison();
  parser.consume(",");
  const columnFields = parser.parseComparison();
  parser.consume(",");
  const values = parser.parseComparison();
  parser.consume(",");
  const selector = parser.current();
  const following = parser.tokens[parser.index + 1];
  let aggregation;
  if (selector.type === "identifier" && PIVOTBY_AGGREGATION_NAMES.has(selector.value.toUpperCase())
    && [",", ")"].includes(following?.type)) {
    aggregation = { name: selector.value.toUpperCase() };
    parser.index += 1;
  } else {
    aggregation = parser.parseComparison();
  }
  const optionalArguments = [];
  while (parser.current().type === ",") {
    parser.consume(",");
    if ([",", ")"].includes(parser.current().type)) optionalArguments.push(null);
    else optionalArguments.push(parser.parseComparison());
  }
  parser.consume(")");
  if (optionalArguments.length > 7) throw new FormulaEvaluationError("invalid_formula", "PIVOTBY accepts at most eleven arguments");
  if (optionalArguments[6] !== null && optionalArguments[6] !== undefined) {
    throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY relative_to is unsupported");
  }
  const aggregate = aggregation?.[FORMULA_LAMBDA]
    ? (groupValues) => {
      if (aggregation.parameters.length !== 1) throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY aggregation LAMBDA must accept one parameter");
      const localNames = new Map(aggregation.localNames);
      localNames.set(aggregation.parameters[0], groupValues);
      const result = new FormulaParser(aggregation.bodyTokens, aggregation.context, localNames).parse();
      if (Array.isArray(result)) throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY aggregation LAMBDA must return a single value");
      return result;
    }
    : aggregation?.name && PIVOTBY_AGGREGATION_NAMES.has(aggregation.name)
      ? (groupValues) => evaluateBuiltinFunction(aggregation.name, [groupValues], flatten(groupValues))
      : null;
  if (!aggregate) throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY requires a supported aggregation function or one-parameter LAMBDA");
  return evaluatePivotBy({
    rowFields,
    columnFields,
    values,
    fieldHeaders: optionalArguments[0] ?? null,
    rowTotalDepth: optionalArguments[1] ?? null,
    rowSortOrder: optionalArguments[2] ?? null,
    columnTotalDepth: optionalArguments[3] ?? null,
    columnSortOrder: optionalArguments[4] ?? null,
    filterArray: optionalArguments[5] ?? null,
  }, aggregate);
}
