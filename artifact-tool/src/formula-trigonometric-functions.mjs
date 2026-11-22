import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { numberValue } from "./formula-values.mjs";

export const TRIGONOMETRIC_FUNCTION_NAMES = new Set([
  "ACOT", "ACOTH", "ACOSH", "ASINH", "ATANH", "COT", "COTH", "COS", "COSH", "CSC", "CSCH", "SEC", "SECH", "SIN", "SINH", "TAN", "TANH",
]);

export function evaluateTrigonometricFunction(name, args) {
  const functionName = name.toUpperCase();
  if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one number`);

  const number = numberValue(args[0]);
  if (functionName === "ACOSH" && number < 1) {
    throw new FormulaEvaluationError("unsupported_formula", "ACOSH requires a number greater than or equal to 1");
  }
  if (functionName === "ATANH" && !(number > -1 && number < 1)) {
    throw new FormulaEvaluationError("unsupported_formula", "ATANH requires a number strictly between -1 and 1");
  }
  if (functionName === "ACOTH" && Math.abs(number) <= 1) {
    throw new FormulaEvaluationError("unsupported_formula", "ACOTH requires the absolute value of its number to be greater than 1");
  }
  if (["COT", "COTH", "CSC", "CSCH", "SEC", "SECH"].includes(functionName) && Math.abs(number) >= 2 ** 27) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires the absolute value of its number to be less than 2^27`);
  }

  let result;
  switch (functionName) {
    case "ACOT": result = Math.atan2(1, number); break;
    case "ACOTH": result = Math.atanh(1 / number); break;
    case "COT": result = 1 / Math.tan(number); break;
    case "COTH": result = 1 / Math.tanh(number); break;
    case "CSC": result = 1 / Math.sin(number); break;
    case "CSCH": result = 1 / Math.sinh(number); break;
    case "SEC": result = 1 / Math.cos(number); break;
    case "SECH": result = 1 / Math.cosh(number); break;
    default: result = Math[functionName.toLowerCase()](number);
  }
  if (["COT", "COTH", "CSC", "CSCH"].includes(functionName) && number === 0) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} is undefined at zero`);
  }
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
  return result;
}
