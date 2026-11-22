import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { numberValue } from "./formula-values.mjs";
import { logGamma, regularizedGammaQ, regularizedIncompleteBeta } from "./formula-probability-math.mjs";

const BINOMIAL_FUNCTION_NAMES = new Set(["BINOM.DIST", "BINOM.DIST.RANGE", "BINOM.INV", "BINOMDIST", "CRITBINOM"]);
const POISSON_FUNCTION_NAMES = new Set(["POISSON.DIST", "POISSON"]);
const NEGATIVE_BINOMIAL_FUNCTION_NAMES = new Set(["NEGBINOM.DIST", "NEGBINOMDIST"]);

function binomialTrialCount(value, functionName) {
  const count = Math.trunc(numberValue(value));
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} trials must truncate to a nonnegative safe integer`);
  }
  return count;
}

function binomialSuccessCount(value, trials, functionName) {
  const count = Math.trunc(numberValue(value));
  if (!Number.isSafeInteger(count) || count < 0 || count > trials) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} successes must truncate to an integer from 0 through trials`);
  }
  return count;
}

function binomialProbability(value, functionName, strict = false) {
  const probability = numberValue(value);
  if (strict ? !(probability > 0 && probability < 1) : !(probability >= 0 && probability <= 1)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} probability must be ${strict ? "strictly between 0 and 1" : "between 0 and 1 inclusive"}`);
  }
  return probability;
}

function binomialMass(successes, trials, probability) {
  if (probability === 0) return successes === 0 ? 1 : 0;
  if (probability === 1) return successes === trials ? 1 : 0;
  const logProbability = logGamma(trials + 1) - logGamma(successes + 1) - logGamma(trials - successes + 1)
    + successes * Math.log(probability) + (trials - successes) * Math.log1p(-probability);
  const result = Math.exp(logProbability);
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "binomial probability is outside the supported numeric range");
  return result;
}

function binomialCumulative(successes, trials, probability) {
  if (successes < 0) return 0;
  if (successes >= trials || probability === 0) return 1;
  if (probability === 1) return 0;
  return regularizedIncompleteBeta(trials - successes, successes + 1, 1 - probability);
}

function binomialSurvivalAtLeast(successes, trials, probability) {
  if (successes <= 0) return 1;
  if (successes > trials || probability === 0) return 0;
  if (probability === 1) return 1;
  return regularizedIncompleteBeta(successes, trials - successes + 1, probability);
}

function binomialDistribution(functionName, args) {
  if (["BINOM.INV", "CRITBINOM"].includes(functionName)) {
    if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires three arguments`);
    const trials = binomialTrialCount(args[0], functionName);
    const probability = binomialProbability(args[1], functionName, true);
    const alpha = binomialProbability(args[2], functionName, true);
    let lower = 0;
    let upper = trials;
    while (lower < upper) {
      const midpoint = lower + Math.floor((upper - lower) / 2);
      if (binomialCumulative(midpoint, trials, probability) >= alpha) upper = midpoint;
      else lower = midpoint + 1;
    }
    return lower;
  }
  if (functionName === "BINOM.DIST.RANGE") {
    if (args.length !== 3 && args.length !== 4) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires three or four arguments`);
    const trials = binomialTrialCount(args[0], functionName);
    const probability = binomialProbability(args[1], functionName);
    const lower = binomialSuccessCount(args[2], trials, functionName);
    const upper = args.length === 4 && args[3] !== undefined && args[3] !== null
      ? binomialSuccessCount(args[3], trials, functionName)
      : lower;
    if (upper < lower) throw new FormulaEvaluationError("unsupported_formula", `${functionName} upper successes must be at least the lower count`);
    if (lower > trials * probability) {
      return Math.max(0, binomialSurvivalAtLeast(lower, trials, probability) - binomialSurvivalAtLeast(upper + 1, trials, probability));
    }
    return Math.max(0, binomialCumulative(upper, trials, probability) - binomialCumulative(lower - 1, trials, probability));
  }
  if (args.length !== 4) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires four arguments`);
  const successes = Math.trunc(numberValue(args[0]));
  const trials = binomialTrialCount(args[1], functionName);
  const probability = binomialProbability(args[2], functionName);
  if (!Number.isSafeInteger(successes) || successes < 0 || successes > trials) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} number_s must truncate to an integer from 0 through trials`);
  }
  if (typeof args[3] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  return args[3] ? binomialCumulative(successes, trials, probability) : binomialMass(successes, trials, probability);
}

function poissonCount(value, functionName) {
  const numeric = numberValue(value);
  if (numeric < 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be nonnegative`);
  const count = Math.trunc(numeric);
  if (!Number.isSafeInteger(count)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must truncate to a safe integer`);
  return count;
}

function poissonDistribution(functionName, args) {
  if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires three arguments`);
  const count = poissonCount(args[0], functionName);
  const mean = numberValue(args[1]);
  if (mean < 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} mean must be nonnegative`);
  const cumulative = args[2];
  if (typeof cumulative !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  if (cumulative) return regularizedGammaQ(count + 1, mean);
  if (mean === 0) return count === 0 ? 1 : 0;
  const result = Math.exp(-mean + count * Math.log(mean) - logGamma(count + 1));
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} probability is outside the supported numeric range`);
  return result;
}

function negativeBinomialDistribution(functionName, args) {
  const legacy = functionName === "NEGBINOMDIST";
  if (legacy ? args.length !== 3 : args.length !== 4) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${legacy ? "three" : "four"} arguments`);
  }
  const failures = poissonCount(args[0], functionName);
  const successes = Math.trunc(numberValue(args[1]));
  if (!Number.isSafeInteger(successes) || successes < 1) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} number_s must truncate to a positive safe integer`);
  }
  const probability = binomialProbability(args[2], functionName);
  const cumulative = legacy ? false : args[3];
  if (typeof cumulative !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  if (cumulative) return regularizedIncompleteBeta(successes, failures + 1, probability);
  if (probability === 0) return 0;
  if (probability === 1) return failures === 0 ? 1 : 0;
  const logProbability = logGamma(failures + successes) - logGamma(failures + 1) - logGamma(successes)
    + successes * Math.log(probability) + failures * Math.log1p(-probability);
  const result = Math.exp(logProbability);
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} probability is outside the supported numeric range`);
  return result;
}
export const DISCRETE_DISTRIBUTION_FUNCTION_NAMES = new Set([
  ...BINOMIAL_FUNCTION_NAMES, ...POISSON_FUNCTION_NAMES, ...NEGATIVE_BINOMIAL_FUNCTION_NAMES,
]);

export function evaluateDiscreteDistributionFunction(name, args) {
  const functionName = name.toUpperCase();
  if (BINOMIAL_FUNCTION_NAMES.has(functionName)) return binomialDistribution(functionName, args);
  if (POISSON_FUNCTION_NAMES.has(functionName)) return poissonDistribution(functionName, args);
  if (NEGATIVE_BINOMIAL_FUNCTION_NAMES.has(functionName)) return negativeBinomialDistribution(functionName, args);
  throw new FormulaEvaluationError("unsupported_formula", `unsupported discrete distribution: ${functionName}`);
}
