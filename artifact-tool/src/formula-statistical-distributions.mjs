import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { flatten, numberValue } from "./formula-values.mjs";
import { evaluateDiscreteDistributionFunction, DISCRETE_DISTRIBUTION_FUNCTION_NAMES } from "./formula-statistical-discrete.mjs";
import { logGamma, regularizedGammaP, regularizedGammaQ, regularizedIncompleteBeta } from "./formula-probability-math.mjs";

const SQRT_TWO_PI = Math.sqrt(2 * Math.PI);

function normalDensity(value) {
  return Math.exp(-0.5 * value * value) / SQRT_TWO_PI;
}

function regularizedGammaHalf(value) {
  if (value <= 0) return 0;
  if (value === Infinity) return 1;
  return regularizedGammaP(0.5, value);
}

function normalCumulative(value) {
  const probability = 0.5 * regularizedGammaHalf(0.5 * value * value);
  return value < 0 ? 0.5 - probability : 0.5 + probability;
}

function inverseNormalCumulative(probability) {
  if (!(probability > 0 && probability < 1)) {
    throw new FormulaEvaluationError("unsupported_formula", "normal inverse probability must be between 0 and 1");
  }
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lowerTail = 0.02425;
  let value;
  if (probability < lowerTail) {
    const q = Math.sqrt(-2 * Math.log(probability));
    value = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (probability > 1 - lowerTail) {
    const q = Math.sqrt(-2 * Math.log1p(-probability));
    value = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = probability - 0.5;
    const r = q * q;
    value = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
      / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const error = normalCumulative(value) - probability;
  const density = normalDensity(value);
  if (density > 0 && Number.isFinite(density)) {
    const correction = error / density;
    value -= correction / (1 + value * correction / 2);
  }
  return value;
}

const NORMAL_DISTRIBUTION_FUNCTION_NAMES = new Set([
  "NORM.DIST", "NORM.S.DIST", "NORM.INV", "NORM.S.INV", "NORMDIST", "NORMINV", "NORMSDIST", "NORMSINV",
]);

const LOGNORMAL_DISTRIBUTION_FUNCTION_NAMES = new Set(["LOGNORM.DIST", "LOGNORM.INV", "LOGNORMDIST", "LOGINV"]);

const STUDENT_T_FUNCTION_NAMES = new Set(["T.DIST", "T.DIST.2T", "T.DIST.RT", "T.INV", "T.INV.2T", "T.TEST", "TDIST", "TINV"]);
const F_DISTRIBUTION_FUNCTION_NAMES = new Set(["F.DIST", "F.DIST.RT", "F.INV", "F.INV.RT", "F.TEST", "FDIST", "FINV", "FTEST"]);
const CHI_SQUARE_FUNCTION_NAMES = new Set(["CHISQ.DIST", "CHISQ.DIST.RT", "CHISQ.INV", "CHISQ.INV.RT", "CHISQ.TEST", "CHIDIST", "CHIINV", "CHITEST"]);
const GAMMA_FUNCTION_NAMES = new Set(["GAMMA", "GAMMA.DIST", "GAMMA.INV", "GAMMADIST", "GAMMAINV", "GAMMALN", "GAMMALN.PRECISE", "EXPON.DIST", "EXPONDIST"]);
const BETA_FUNCTION_NAMES = new Set(["BETA.DIST", "BETA.INV", "BETADIST", "BETAINV"]);
function inverseRegularizedGammaP(probability, shape) {
  if (probability === 0) return 0;
  if (probability === 1) {
    throw new FormulaEvaluationError("unsupported_formula", "GAMMA.INV probability 1 has no finite result");
  }
  let lower = 0;
  let upper = Math.max(1, shape);
  for (let iteration = 0; iteration < 1024 && regularizedGammaP(shape, upper) < probability; iteration += 1) {
    lower = upper;
    upper *= 2;
    if (!Number.isFinite(upper)) {
      throw new FormulaEvaluationError("unsupported_formula", "GAMMA.INV result is outside the supported numeric range");
    }
  }
  if (regularizedGammaP(shape, upper) < probability) {
    throw new FormulaEvaluationError("unsupported_formula", "GAMMA.INV did not converge");
  }
  for (let iteration = 0; iteration < 180; iteration += 1) {
    const midpoint = lower + (upper - lower) / 2;
    if (midpoint === lower || midpoint === upper) break;
    if (regularizedGammaP(shape, midpoint) < probability) lower = midpoint;
    else upper = midpoint;
    if (upper - lower <= 2e-14 * Math.max(1, midpoint)) break;
  }
  return lower + (upper - lower) / 2;
}

function gammaFunctionValue(value, functionName) {
  if (value === 0 || (value < 0 && Number.isInteger(value))) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} is undefined for zero and negative integers`);
  }
  const sign = value < 0 ? Math.sign(Math.sin(Math.PI * value)) : 1;
  const result = sign * Math.exp(logGamma(value));
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
  return result;
}

function gammaDistribution(functionName, args) {
  if (["GAMMA", "GAMMALN", "GAMMALN.PRECISE"].includes(functionName)) {
    if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one argument`);
    const value = numberValue(args[0]);
    if (functionName === "GAMMA") return gammaFunctionValue(value, functionName);
    if (!(value > 0)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be positive`);
    return logGamma(value);
  }
  if (["GAMMA.INV", "GAMMAINV"].includes(functionName)) {
    if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires three arguments`);
    const probability = numberValue(args[0]);
    const alpha = numberValue(args[1]);
    const beta = numberValue(args[2]);
    if (!(probability >= 0 && probability <= 1) || !(alpha > 0) || !(beta > 0)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires probability in [0, 1] and positive alpha and beta`);
    }
    if (probability === 0) return 0;
    const result = inverseRegularizedGammaP(probability, alpha) * beta;
    if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
    return result;
  }
  if (["EXPON.DIST", "EXPONDIST"].includes(functionName)) {
    if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires three arguments`);
    const value = numberValue(args[0]);
    const lambda = numberValue(args[1]);
    if (value < 0 || !(lambda > 0)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires nonnegative x and positive lambda`);
    if (typeof args[2] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
    return args[2] ? -Math.expm1(-lambda * value) : lambda * Math.exp(-lambda * value);
  }
  if (args.length !== 4) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires four arguments`);
  const value = numberValue(args[0]);
  const alpha = numberValue(args[1]);
  const beta = numberValue(args[2]);
  if (value < 0 || !(alpha > 0) || !(beta > 0)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires nonnegative x and positive alpha and beta`);
  }
  if (typeof args[3] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  const scaled = value / beta;
  if (!Number.isFinite(scaled)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} scaled x is outside the supported numeric range`);
  if (args[3]) return regularizedGammaP(alpha, scaled);
  if (value === 0) {
    if (alpha < 1) throw new FormulaEvaluationError("unsupported_formula", `${functionName} density is unbounded at zero for alpha below 1`);
    return alpha === 1 ? 1 / beta : 0;
  }
  const logDensity = (alpha - 1) * Math.log(scaled) - scaled - logGamma(alpha) - Math.log(beta);
  const density = Math.exp(logDensity);
  if (!Number.isFinite(density)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} density is outside the supported numeric range`);
  return density;
}

function inverseRegularizedIncompleteBeta(probability, alpha, beta) {
  if (probability === 0) return 0;
  if (probability === 1) return 1;
  let lower = 0;
  let upper = 1;
  for (let iteration = 0; iteration < 180; iteration += 1) {
    const midpoint = lower + (upper - lower) / 2;
    if (midpoint === lower || midpoint === upper) break;
    if (regularizedIncompleteBeta(alpha, beta, midpoint) < probability) lower = midpoint;
    else upper = midpoint;
    if (upper - lower <= 4 * Number.EPSILON * Math.max(1, midpoint)) break;
  }
  return lower + (upper - lower) / 2;
}

function betaDistribution(functionName, args) {
  const inverse = ["BETA.INV", "BETAINV"].includes(functionName);
  const legacy = ["BETADIST", "BETAINV"].includes(functionName);
  const minimumArguments = inverse ? 3 : legacy ? 3 : 4;
  const maximumArguments = inverse ? 5 : legacy ? 5 : 6;
  if (args.length < minimumArguments || args.length > maximumArguments) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${minimumArguments} to ${maximumArguments} arguments`);
  }
  const valueOrProbability = numberValue(args[0]);
  const alpha = numberValue(args[1]);
  const beta = numberValue(args[2]);
  const optionalIndex = inverse ? 3 : legacy ? 3 : 4;
  const lowerBound = args[optionalIndex] === undefined || args[optionalIndex] === null ? 0 : numberValue(args[optionalIndex]);
  const upperIndex = optionalIndex + 1;
  const upperBound = args[upperIndex] === undefined || args[upperIndex] === null ? 1 : numberValue(args[upperIndex]);
  if (!(alpha > 0) || !(beta > 0) || !(upperBound > lowerBound)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires positive alpha and beta and an upper bound greater than the lower bound`);
  }

  if (inverse) {
    if (!(valueOrProbability > 0 && valueOrProbability <= 1)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} probability must be in (0, 1]`);
    }
    if (valueOrProbability === 1) return upperBound;
    return lowerBound + (upperBound - lowerBound) * inverseRegularizedIncompleteBeta(valueOrProbability, alpha, beta);
  }

  const cumulative = legacy ? true : args[3];
  if (typeof cumulative !== "boolean") {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  }
  if (valueOrProbability < lowerBound || valueOrProbability > upperBound) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be between the lower and upper bounds`);
  }
  const span = upperBound - lowerBound;
  const normalized = (valueOrProbability - lowerBound) / span;
  if (cumulative) return regularizedIncompleteBeta(alpha, beta, normalized);
  if (normalized === 0) {
    if (alpha < 1) throw new FormulaEvaluationError("unsupported_formula", `${functionName} density is unbounded at the lower bound`);
    if (alpha > 1) return 0;
    return beta / span;
  }
  if (normalized === 1) {
    if (beta < 1) throw new FormulaEvaluationError("unsupported_formula", `${functionName} density is unbounded at the upper bound`);
    if (beta > 1) return 0;
    return alpha / span;
  }
  const logBeta = logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta);
  const density = Math.exp((alpha - 1) * Math.log(normalized) + (beta - 1) * Math.log1p(-normalized) - logBeta - Math.log(span));
  if (!Number.isFinite(density)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} density is outside the supported numeric range`);
  return density;
}

function studentTRightTail(value, degreesFreedom) {
  if (value === Infinity) return 0;
  if (value === -Infinity) return 1;
  if (value < 0) return 1 - studentTRightTail(-value, degreesFreedom);
  const squared = value * value;
  const betaArgument = degreesFreedom / (degreesFreedom + squared);
  return 0.5 * regularizedIncompleteBeta(degreesFreedom / 2, 0.5, betaArgument);
}

function studentTCumulative(value, degreesFreedom) {
  if (value < 0) return studentTRightTail(-value, degreesFreedom);
  return 1 - studentTRightTail(value, degreesFreedom);
}

function studentTDensity(value, degreesFreedom) {
  if (!Number.isFinite(value)) return 0;
  return Math.exp(
    logGamma((degreesFreedom + 1) / 2) - logGamma(degreesFreedom / 2)
    - 0.5 * Math.log(degreesFreedom * Math.PI)
    - ((degreesFreedom + 1) / 2) * Math.log1p((value * value) / degreesFreedom),
  );
}

function inverseStudentT(probability, degreesFreedom) {
  if (!(probability > 0 && probability < 1)) {
    throw new FormulaEvaluationError("unsupported_formula", "T.INV probability must be strictly between 0 and 1");
  }
  if (probability === 0.5) return 0;
  if (probability < 0.5) return -inverseStudentT(1 - probability, degreesFreedom);

  let lower = 0;
  let upper = 1;
  while (studentTCumulative(upper, degreesFreedom) < probability && upper < Number.MAX_VALUE / 2) upper *= 2;
  for (let iteration = 0; iteration < 120; iteration += 1) {
    const middle = lower + (upper - lower) / 2;
    if (middle === lower || middle === upper) return middle;
    if (studentTCumulative(middle, degreesFreedom) < probability) lower = middle;
    else upper = middle;
    if (upper - lower <= 4 * Number.EPSILON * Math.max(1, middle)) break;
  }
  const result = lower + (upper - lower) / 2;
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "T.INV result is outside the supported numeric range");
  return result;
}

function studentTDegreesFreedom(value, functionName) {
  const degreesFreedom = Math.trunc(numberValue(value));
  if (!Number.isSafeInteger(degreesFreedom) || degreesFreedom < 1) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} degrees of freedom must truncate to a positive safe integer`);
  }
  return degreesFreedom;
}

function fDegreesFreedom(value, functionName) {
  return studentTDegreesFreedom(value, functionName);
}

function fDistributionRightTail(value, numeratorDegrees, denominatorDegrees) {
  if (value === Infinity) return 0;
  const betaArgument = denominatorDegrees / (denominatorDegrees + numeratorDegrees * value);
  return regularizedIncompleteBeta(denominatorDegrees / 2, numeratorDegrees / 2, betaArgument);
}

function fDistributionDensity(value, numeratorDegrees, denominatorDegrees) {
  const shapeNumerator = numeratorDegrees / 2;
  const shapeDenominator = denominatorDegrees / 2;
  if (value === 0) {
    if (shapeNumerator > 1) return 0;
    if (shapeNumerator < 1) {
      throw new FormulaEvaluationError("unsupported_formula", "F.DIST density is unbounded at zero for this numerator degree of freedom");
    }
    const logBetaAtZero = logGamma(shapeNumerator) + logGamma(shapeDenominator) - logGamma(shapeNumerator + shapeDenominator);
    return Math.exp(shapeNumerator * Math.log(numeratorDegrees / denominatorDegrees) - logBetaAtZero);
  }
  const logBeta = logGamma(shapeNumerator) + logGamma(shapeDenominator) - logGamma(shapeNumerator + shapeDenominator);
  const scaledValue = (numeratorDegrees * value) / denominatorDegrees;
  const result = Math.exp(
    shapeNumerator * Math.log(numeratorDegrees / denominatorDegrees)
      + (shapeNumerator - 1) * Math.log(value)
      - (shapeNumerator + shapeDenominator) * Math.log1p(scaledValue)
      - logBeta,
  );
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "F.DIST density is outside the supported numeric range");
  return result;
}

function inverseFDistribution(probability, numeratorDegrees, denominatorDegrees, rightTail) {
  if (rightTail) {
    if (!(probability > 0 && probability <= 1)) {
      throw new FormulaEvaluationError("unsupported_formula", "F.INV.RT probability must be greater than 0 and at most 1");
    }
    if (probability === 1) return 0;
  } else {
    if (!(probability >= 0 && probability < 1)) {
      throw new FormulaEvaluationError("unsupported_formula", "F.INV probability must be at least 0 and less than 1");
    }
    if (probability === 0) return 0;
  }

  const greaterThanTarget = (value) => rightTail
    ? fDistributionRightTail(value, numeratorDegrees, denominatorDegrees) > probability
    : 1 - fDistributionRightTail(value, numeratorDegrees, denominatorDegrees) < probability;
  let lower = 0;
  let upper = 1;
  while (greaterThanTarget(upper) && upper < Number.MAX_VALUE / 2) upper *= 2;
  for (let iteration = 0; iteration < 160; iteration += 1) {
    const middle = lower + (upper - lower) / 2;
    if (middle === lower || middle === upper) break;
    if (greaterThanTarget(middle)) lower = middle;
    else upper = middle;
    if (upper - lower <= 4 * Number.EPSILON * Math.max(1, middle)) break;
  }
  const result = lower + (upper - lower) / 2;
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "F inverse result is outside the supported numeric range");
  return result;
}

function fTestNumericValues(argument) {
  return flatten(argument).filter((value) => typeof value === "number" && Number.isFinite(value));
}

function evaluateFTest(args) {
  if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "F.TEST requires two arrays");
  const first = meanAndSampleVariance(fTestNumericValues(args[0]), "F.TEST");
  const second = meanAndSampleVariance(fTestNumericValues(args[1]), "F.TEST");
  const statistic = first.variance / second.variance;
  if (!(statistic > 0) || !Number.isFinite(statistic)) {
    throw new FormulaEvaluationError("unsupported_formula", "F.TEST requires a finite, nonzero variance ratio");
  }
  const rightTail = fDistributionRightTail(statistic, first.count - 1, second.count - 1);
  return Math.min(1, 2 * Math.min(rightTail, 1 - rightTail));
}

function evaluateFDistribution(functionName, args) {
  const argumentCount = { "F.DIST": 4, "F.DIST.RT": 3, "F.INV": 3, "F.INV.RT": 3, "F.TEST": 2, FDIST: 3, FINV: 3, FTEST: 2 }[functionName];
  if (args.length !== argumentCount) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${argumentCount} arguments`);
  if (["F.TEST", "FTEST"].includes(functionName)) return evaluateFTest(args);

  if (["F.INV", "F.INV.RT", "FINV"].includes(functionName)) {
    const probability = numberValue(args[0]);
    const numeratorDegrees = fDegreesFreedom(args[1], functionName);
    const denominatorDegrees = fDegreesFreedom(args[2], functionName);
    return inverseFDistribution(probability, numeratorDegrees, denominatorDegrees, functionName !== "F.INV");
  }

  const value = numberValue(args[0]);
  if (value < 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be nonnegative`);
  const numeratorDegrees = fDegreesFreedom(args[1], functionName);
  const denominatorDegrees = fDegreesFreedom(args[2], functionName);
  if (functionName === "F.DIST") {
    if (typeof args[3] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", "F.DIST cumulative must be TRUE or FALSE");
    return args[3]
      ? 1 - fDistributionRightTail(value, numeratorDegrees, denominatorDegrees)
      : fDistributionDensity(value, numeratorDegrees, denominatorDegrees);
  }
  return fDistributionRightTail(value, numeratorDegrees, denominatorDegrees);
}

function chiSquareDegreesFreedom(value, functionName) {
  const degreesFreedom = Math.trunc(numberValue(value));
  if (!Number.isSafeInteger(degreesFreedom) || degreesFreedom < 1 || degreesFreedom > 1e10) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} degrees of freedom must truncate to an integer from 1 through 10^10`);
  }
  return degreesFreedom;
}

function chiSquareDensity(value, degreesFreedom) {
  const shape = degreesFreedom / 2;
  if (value === 0) {
    if (shape > 1) return 0;
    if (shape === 1) return 0.5;
    throw new FormulaEvaluationError("unsupported_formula", "CHISQ.DIST density is unbounded at zero for this degree of freedom");
  }
  const result = Math.exp((shape - 1) * Math.log(value / 2) - value / 2 - logGamma(shape) - Math.log(2));
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "CHISQ.DIST density is outside the supported numeric range");
  return result;
}

function inverseChiSquare(probability, degreesFreedom, rightTail) {
  if (rightTail) {
    if (!(probability > 0 && probability <= 1)) {
      throw new FormulaEvaluationError("unsupported_formula", "right-tailed chi-square inverse probability must be in (0, 1]");
    }
    if (probability === 1) return 0;
  } else {
    if (!(probability >= 0 && probability < 1)) {
      throw new FormulaEvaluationError("unsupported_formula", "left-tailed chi-square inverse probability must be in [0, 1)");
    }
    if (probability === 0) return 0;
  }

  const shape = degreesFreedom / 2;
  const belowTarget = (value) => {
    if (rightTail) return regularizedGammaQ(shape, value / 2) > probability;
    if (probability <= 0.5) return regularizedGammaP(shape, value / 2) < probability;
    return regularizedGammaQ(shape, value / 2) > 1 - probability;
  };
  let lower = 0;
  let upper = Math.max(1, degreesFreedom);
  while (belowTarget(upper) && upper < Number.MAX_VALUE / 2) upper *= 2;
  for (let iteration = 0; iteration < 160; iteration += 1) {
    const middle = lower + (upper - lower) / 2;
    if (middle === lower || middle === upper) break;
    if (belowTarget(middle)) lower = middle;
    else upper = middle;
    if (upper - lower <= 4 * Number.EPSILON * Math.max(1, middle)) break;
  }
  const result = lower + (upper - lower) / 2;
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "chi-square inverse result is outside the supported numeric range");
  return result;
}

function chiSquareMatrixShape(value) {
  if (!Array.isArray(value)) return { rows: 1, columns: 1 };
  const rows = value.length;
  const columns = rows && Array.isArray(value[0]) ? value[0].length : rows ? 1 : 0;
  return { rows, columns };
}

function evaluateChiSquareTest(args, functionName) {
  if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires actual and expected arrays`);
  const actual = flatten(args[0]);
  const expected = flatten(args[1]);
  if (actual.length !== expected.length) {
    throw new FormulaEvaluationError("lookup_not_found", `${functionName} actual and expected arrays must contain the same number of values`);
  }
  const { rows, columns } = chiSquareMatrixShape(args[0]);
  let degreesFreedom;
  if (rows > 1 && columns > 1) degreesFreedom = (rows - 1) * (columns - 1);
  else if (rows > 1) degreesFreedom = rows - 1;
  else if (columns > 1) degreesFreedom = columns - 1;
  else throw new FormulaEvaluationError("lookup_not_found", `${functionName} requires more than one data point`);

  let statistic = 0;
  let numericPairs = 0;
  for (let index = 0; index < actual.length; index += 1) {
    const observed = actual[index];
    const expectedValue = expected[index];
    if (typeof observed !== "number" || !Number.isFinite(observed)
      || typeof expectedValue !== "number" || !Number.isFinite(expectedValue)) continue;
    if (expectedValue <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} expected values must be positive`);
    statistic += ((observed - expectedValue) ** 2) / expectedValue;
    numericPairs += 1;
  }
  if (!numericPairs || !Number.isFinite(statistic)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires finite numeric observations and expected values`);
  }
  return regularizedGammaQ(degreesFreedom / 2, statistic / 2);
}

function evaluateChiSquareDistribution(functionName, args) {
  const argumentCount = {
    "CHISQ.DIST": 3, "CHISQ.DIST.RT": 2, "CHISQ.INV": 2, "CHISQ.INV.RT": 2,
    "CHISQ.TEST": 2, CHIDIST: 2, CHIINV: 2, CHITEST: 2,
  }[functionName];
  if (args.length !== argumentCount) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${argumentCount} arguments`);
  if (["CHISQ.TEST", "CHITEST"].includes(functionName)) return evaluateChiSquareTest(args, functionName);

  if (["CHISQ.INV", "CHISQ.INV.RT", "CHIINV"].includes(functionName)) {
    const probability = numberValue(args[0]);
    const degreesFreedom = chiSquareDegreesFreedom(args[1], functionName);
    return inverseChiSquare(probability, degreesFreedom, functionName !== "CHISQ.INV");
  }

  const value = numberValue(args[0]);
  if (value < 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be nonnegative`);
  const degreesFreedom = chiSquareDegreesFreedom(args[1], functionName);
  const shape = degreesFreedom / 2;
  if (functionName === "CHISQ.DIST") {
    if (typeof args[2] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", "CHISQ.DIST cumulative must be TRUE or FALSE");
    return args[2] ? regularizedGammaP(shape, value / 2) : chiSquareDensity(value, degreesFreedom);
  }
  return regularizedGammaQ(shape, value / 2);
}

function tTestNumericValues(argument) {
  return flatten(argument).filter((value) => typeof value === "number" && Number.isFinite(value));
}

function meanAndSampleVariance(values, functionName) {
  if (values.length < 2) throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires at least two numeric values in each sample`);
  const origin = values[0];
  const mean = origin + values.reduce((sum, value) => sum + (value - origin), 0) / values.length;
  const sumSquares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  if (!(sumSquares > 0) || !Number.isFinite(sumSquares)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires nonzero sample variance`);
  }
  return { mean, variance: sumSquares / (values.length - 1), count: values.length };
}

function evaluateStudentTTest(args) {
  if (args.length !== 4) throw new FormulaEvaluationError("invalid_formula", "T.TEST requires two arrays, tails, and type");
  const tails = Math.trunc(numberValue(args[2]));
  const type = Math.trunc(numberValue(args[3]));
  if (tails !== 1 && tails !== 2) throw new FormulaEvaluationError("unsupported_formula", "T.TEST tails must truncate to 1 or 2");
  if (![1, 2, 3].includes(type)) throw new FormulaEvaluationError("unsupported_formula", "T.TEST type must truncate to 1, 2, or 3");

  let tStatistic;
  let degreesFreedom;
  if (type === 1) {
    const first = flatten(args[0]);
    const second = flatten(args[1]);
    if (first.length !== second.length) throw new FormulaEvaluationError("lookup_not_found", "paired T.TEST arrays must have matching lengths");
    const differences = first.flatMap((value, index) =>
      typeof value === "number" && Number.isFinite(value)
        && typeof second[index] === "number" && Number.isFinite(second[index])
        ? [value - second[index]]
        : []);
    const sample = meanAndSampleVariance(differences, "T.TEST");
    tStatistic = Math.abs(sample.mean) / Math.sqrt(sample.variance / sample.count);
    degreesFreedom = sample.count - 1;
  } else {
    const first = meanAndSampleVariance(tTestNumericValues(args[0]), "T.TEST");
    const second = meanAndSampleVariance(tTestNumericValues(args[1]), "T.TEST");
    const varianceFirst = first.variance / first.count;
    const varianceSecond = second.variance / second.count;
    const standardErrorSquared = type === 2
      ? ((first.count - 1) * first.variance + (second.count - 1) * second.variance)
        / (first.count + second.count - 2) * (1 / first.count + 1 / second.count)
      : varianceFirst + varianceSecond;
    if (!(standardErrorSquared > 0) || !Number.isFinite(standardErrorSquared)) {
      throw new FormulaEvaluationError("unsupported_formula", "T.TEST requires a finite, nonzero standard error");
    }
    tStatistic = Math.abs(first.mean - second.mean) / Math.sqrt(standardErrorSquared);
    if (type === 2) {
      degreesFreedom = first.count + second.count - 2;
    } else {
      const denominator = varianceFirst ** 2 / (first.count - 1) + varianceSecond ** 2 / (second.count - 1);
      degreesFreedom = standardErrorSquared ** 2 / denominator;
    }
  }
  const rightTail = studentTRightTail(tStatistic, degreesFreedom);
  return tails === 1 ? rightTail : 2 * rightTail;
}

function evaluateStudentT(functionName, args) {
  const argumentCount = { "T.DIST": 3, "T.DIST.2T": 2, "T.DIST.RT": 2, "T.INV": 2, "T.INV.2T": 2, "T.TEST": 4, TDIST: 3, TINV: 2 }[functionName];
  if (args.length !== argumentCount) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${argumentCount} arguments`);

  if (functionName === "T.TEST") return evaluateStudentTTest(args);

  if (["T.INV", "T.INV.2T", "TINV"].includes(functionName)) {
    const probability = numberValue(args[0]);
    const degreesFreedom = studentTDegreesFreedom(args[1], functionName);
    if (functionName === "T.INV.2T" || functionName === "TINV") {
      if (!(probability > 0 && probability <= 1)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} probability must be greater than 0 and at most 1`);
      return inverseStudentT(1 - probability / 2, degreesFreedom);
    }
    return inverseStudentT(probability, degreesFreedom);
  }

  const value = numberValue(args[0]);
  const degreesFreedom = studentTDegreesFreedom(args[1], functionName);
  if (functionName === "T.DIST") {
    if (typeof args[2] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", "T.DIST cumulative must be TRUE or FALSE");
    return args[2] ? studentTCumulative(value, degreesFreedom) : studentTDensity(value, degreesFreedom);
  }
  if (["T.DIST.2T", "TDIST"].includes(functionName) && value < 0) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be nonnegative`);
  }
  if (functionName === "T.DIST.2T") return 2 * studentTRightTail(value, degreesFreedom);
  if (functionName === "T.DIST.RT") return studentTRightTail(value, degreesFreedom);
  if (functionName === "TDIST") {
    const tails = Math.trunc(numberValue(args[2]));
    if (tails !== 1 && tails !== 2) throw new FormulaEvaluationError("unsupported_formula", "TDIST tails must truncate to 1 or 2");
    const tail = studentTRightTail(value, degreesFreedom);
    return tails === 1 ? tail : 2 * tail;
  }
  throw new FormulaEvaluationError("unsupported_formula", "unsupported Student t function: " + functionName);
}

function evaluateNormalDistribution(functionName, args) {
  const arity = {
    "NORM.DIST": 4, "NORMDIST": 4, "NORM.S.DIST": 2, "NORMSDIST": 1,
    "NORM.INV": 3, "NORMINV": 3, "NORM.S.INV": 1, "NORMSINV": 1,
  }[functionName];
  if (args.length !== arity) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${arity} arguments`);
  if (["NORM.INV", "NORMINV", "NORM.S.INV", "NORMSINV"].includes(functionName)) {
    const probability = numberValue(args[0]);
    const standard = inverseNormalCumulative(probability);
    if (["NORM.INV", "NORMINV"].includes(functionName)) {
      const mean = numberValue(args[1]);
      const deviation = numberValue(args[2]);
      if (deviation <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} standard deviation must be positive`);
      return mean + deviation * standard;
    }
    return standard;
  }
  let value;
  let mean = 0;
  let deviation = 1;
  let cumulative = true;
  if (["NORM.DIST", "NORMDIST"].includes(functionName)) {
    value = numberValue(args[0]);
    mean = numberValue(args[1]);
    deviation = numberValue(args[2]);
    if (deviation <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} standard deviation must be positive`);
    if (typeof args[3] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
    cumulative = args[3];
  } else {
    value = numberValue(args[0]);
    if (functionName === "NORM.S.DIST") {
      if (typeof args[1] !== "boolean") throw new FormulaEvaluationError("unsupported_formula", "NORM.S.DIST cumulative must be TRUE or FALSE");
      cumulative = args[1];
    }
  }
  const standardized = (value - mean) / deviation;
  return cumulative ? normalCumulative(standardized) : normalDensity(standardized) / deviation;
}

function evaluateLognormalDistribution(functionName, args) {
  const inverse = ["LOGNORM.INV", "LOGINV"].includes(functionName);
  const legacy = functionName === "LOGNORMDIST";
  const expectedArguments = inverse ? 3 : legacy ? 3 : 4;
  if (args.length !== expectedArguments) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${expectedArguments} arguments`);
  }
  if (inverse) {
    const probability = numberValue(args[0]);
    const mean = numberValue(args[1]);
    const deviation = numberValue(args[2]);
    if (deviation <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} standard deviation must be positive`);
    const result = Math.exp(mean + deviation * inverseNormalCumulative(probability));
    if (!(result > 0) || !Number.isFinite(result)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
    }
    return result;
  }
  const value = numberValue(args[0]);
  const mean = numberValue(args[1]);
  const deviation = numberValue(args[2]);
  if (value <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} x must be positive`);
  if (deviation <= 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} standard deviation must be positive`);
  const cumulative = legacy ? true : args[3];
  if (typeof cumulative !== "boolean") {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} cumulative must be TRUE or FALSE`);
  }
  const standardized = (Math.log(value) - mean) / deviation;
  return cumulative ? normalCumulative(standardized) : normalDensity(standardized) / (value * deviation);
}


export const STATISTICAL_DISTRIBUTION_FUNCTION_NAMES = new Set([
  ...NORMAL_DISTRIBUTION_FUNCTION_NAMES, ...LOGNORMAL_DISTRIBUTION_FUNCTION_NAMES, ...STUDENT_T_FUNCTION_NAMES,
  ...F_DISTRIBUTION_FUNCTION_NAMES, ...CHI_SQUARE_FUNCTION_NAMES, ...GAMMA_FUNCTION_NAMES, ...BETA_FUNCTION_NAMES,
  ...DISCRETE_DISTRIBUTION_FUNCTION_NAMES,
]);

export function evaluateStatisticalDistributionFunction(name, args) {
  const functionName = name.toUpperCase();
  if (NORMAL_DISTRIBUTION_FUNCTION_NAMES.has(functionName)) return evaluateNormalDistribution(functionName, args);
  if (LOGNORMAL_DISTRIBUTION_FUNCTION_NAMES.has(functionName)) return evaluateLognormalDistribution(functionName, args);
  if (STUDENT_T_FUNCTION_NAMES.has(functionName)) return evaluateStudentT(functionName, args);
  if (F_DISTRIBUTION_FUNCTION_NAMES.has(functionName)) return evaluateFDistribution(functionName, args);
  if (CHI_SQUARE_FUNCTION_NAMES.has(functionName)) return evaluateChiSquareDistribution(functionName, args);
  if (GAMMA_FUNCTION_NAMES.has(functionName)) return gammaDistribution(functionName, args);
  if (BETA_FUNCTION_NAMES.has(functionName)) return betaDistribution(functionName, args);
  if (DISCRETE_DISTRIBUTION_FUNCTION_NAMES.has(functionName)) return evaluateDiscreteDistributionFunction(functionName, args);
  throw new FormulaEvaluationError("unsupported_formula", `unsupported statistical distribution: ${functionName}`);
}
