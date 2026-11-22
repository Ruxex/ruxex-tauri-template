import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { numberValue } from "./formula-values.mjs";

const MAX_EXACT_INTEGER = 2 ** 53;

function integerArgument(value, functionName, { allowZero = true } = {}) {
  const number = Math.trunc(numberValue(value));
  if (!Number.isFinite(number) || number < 0 || (!allowZero && number === 0) || number >= MAX_EXACT_INTEGER) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a nonnegative integer below 2^53`);
  }
  return number;
}

function factorial(value, step, functionName) {
  let result = 1;
  for (let factor = value; factor > 1; factor -= step) {
    result *= factor;
    if (!Number.isFinite(result)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} result exceeds the supported numeric range`);
    }
  }
  return result;
}

function choose(n, k, functionName) {
  const count = Math.min(k, n - k);
  let result = 1;
  for (let index = 1; index <= count; index += 1) {
    result *= (n - count + index) / index;
    if (!Number.isFinite(result)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} result exceeds the supported numeric range`);
    }
  }
  return result;
}

function gcd(left, right) {
  while (right !== 0) [left, right] = [right, left % right];
  return left;
}

export const COMBINATORICS_FUNCTION_NAMES = new Set([
  "COMBIN", "COMBINA", "FACT", "FACTDOUBLE", "GCD", "LCM", "PERMUT", "PERMUTATIONA",
]);

export function evaluateCombinatoricsFunction(name, args, values) {
  const functionName = name.toUpperCase();
  if (["GCD", "LCM"].includes(functionName)) {
    if (!values.length || values.length > 255) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one to 255 numeric values`);
    }
    const numbers = values.map((value) => integerArgument(value, functionName));
    if (functionName === "GCD") return numbers.reduce(gcd, 0);
    const result = numbers.reduce((current, value) => {
      if (current === 0 || value === 0) return 0;
      const next = current / gcd(current, value) * value;
      if (!Number.isFinite(next) || next >= MAX_EXACT_INTEGER) {
        throw new FormulaEvaluationError("unsupported_formula", "LCM result must be less than 2^53");
      }
      return next;
    }, 1);
    return result;
  }

  if (["FACT", "FACTDOUBLE"].includes(functionName)) {
    if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one argument`);
    const value = integerArgument(args[0], functionName);
    return factorial(value, functionName === "FACT" ? 1 : 2, functionName);
  }

  if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires two arguments`);
  const n = integerArgument(args[0], functionName, { allowZero: functionName !== "PERMUT" });
  const k = integerArgument(args[1], functionName);
  if (k > n) throw new FormulaEvaluationError("unsupported_formula", `${functionName} number_chosen must not exceed number`);
  if (functionName === "PERMUTATIONA") {
    if (n === 0 && k > 0) throw new FormulaEvaluationError("unsupported_formula", "PERMUTATIONA cannot choose from zero objects");
    const result = n ** k;
    if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "PERMUTATIONA result exceeds the supported numeric range");
    return result;
  }
  if (functionName === "COMBIN") return choose(n, k, functionName);
  if (functionName === "COMBINA") {
    if (n === 0 && k > 0) throw new FormulaEvaluationError("unsupported_formula", "COMBINA cannot choose from zero objects");
    return choose(n + k - 1, k, functionName);
  }
  let result = 1;
  for (let factor = n - k + 1; factor <= n; factor += 1) {
    result *= factor;
    if (!Number.isFinite(result)) {
      throw new FormulaEvaluationError("unsupported_formula", "PERMUT result exceeds the supported numeric range");
    }
  }
  return result;
}
