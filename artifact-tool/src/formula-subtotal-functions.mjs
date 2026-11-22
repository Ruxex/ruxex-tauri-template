import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";

const SUBTOTAL_FUNCTIONS = new Map([
  [1, "AVERAGE"], [2, "COUNT"], [3, "COUNTA"], [4, "MAX"], [5, "MIN"], [6, "PRODUCT"],
  [7, "STDEV.S"], [8, "STDEV.P"], [9, "SUM"], [10, "VAR.S"], [11, "VAR.P"],
]);

export function subtotalFunction(functionNumber) {
  if (!Number.isInteger(functionNumber)) {
    throw new FormulaEvaluationError("invalid_formula", "SUBTOTAL function number must be an integer from 1 through 11 or 101 through 111");
  }
  const includeHiddenRows = functionNumber <= 11;
  const functionName = SUBTOTAL_FUNCTIONS.get(includeHiddenRows ? functionNumber : functionNumber - 100);
  if (!functionName) {
    throw new FormulaEvaluationError("invalid_formula", "SUBTOTAL function number must be from 1 through 11 or 101 through 111");
  }
  return { functionName, includeHiddenRows };
}

export function evaluateSubtotal(functionNumber, values) {
  const { functionName } = subtotalFunction(functionNumber);
  const numbers = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  switch (functionName) {
    case "AVERAGE":
      if (!numbers.length) throw new FormulaEvaluationError("unsupported_formula", "SUBTOTAL AVERAGE requires at least one numeric value");
      return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    case "COUNT": return numbers.length;
    case "COUNTA": return values.filter((value) => value !== null && value !== undefined && value !== "").length;
    case "MAX": return numbers.reduce((maximum, value) => Math.max(maximum, value), numbers[0] ?? 0);
    case "MIN": return numbers.reduce((minimum, value) => Math.min(minimum, value), numbers[0] ?? 0);
    case "PRODUCT": return numbers.reduce((product, value) => product * value, 1);
    case "SUM": return numbers.reduce((sum, value) => sum + value, 0);
    case "STDEV.S":
    case "VAR.S":
    case "STDEV.P":
    case "VAR.P": {
      const sample = functionName.endsWith(".S");
      const divisor = sample ? numbers.length - 1 : numbers.length;
      if (divisor <= 0) {
        throw new FormulaEvaluationError("unsupported_formula", `SUBTOTAL ${functionName} requires at least ${sample ? "two" : "one"} numeric value${sample ? "s" : ""}`);
      }
      const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const variance = numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / divisor;
      return functionName.startsWith("STDEV") ? Math.sqrt(variance) : variance;
    }
    default: throw new FormulaEvaluationError("unsupported_formula", `unsupported SUBTOTAL function: ${functionName}`);
  }
}
