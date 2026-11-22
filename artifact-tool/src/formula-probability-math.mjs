import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";

const LANCZOS_COEFFICIENTS = [
  676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406,
  12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
];

export function logGamma(value) {
  if (value < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value);
  const shifted = value - 1;
  let sum = 0.9999999999998099;
  for (let index = 0; index < LANCZOS_COEFFICIENTS.length; index += 1) {
    sum += LANCZOS_COEFFICIENTS[index] / (shifted + index + 1);
  }
  const t = shifted + LANCZOS_COEFFICIENTS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

export function regularizedGammaP(shape, value) {
  if (value <= 0) return 0;
  if (value === Infinity) return 1;
  const factor = Math.exp(-value + shape * Math.log(value) - logGamma(shape));
  if (value < shape + 1) {
    let denominator = shape;
    let term = 1 / shape;
    let sum = term;
    for (let index = 0; index < 10000; index += 1) {
      denominator += 1;
      term *= value / denominator;
      sum += term;
      if (Math.abs(term) <= Math.abs(sum) * Number.EPSILON) return Math.min(1, Math.max(0, sum * factor));
    }
    throw new FormulaEvaluationError("unsupported_formula", "incomplete gamma probability did not converge");
  }
  return Math.min(1, Math.max(0, 1 - regularizedGammaQFraction(shape, value, factor)));
}

function regularizedGammaQFraction(shape, value, factor = Math.exp(-value + shape * Math.log(value) - logGamma(shape))) {
  const tiny = 1e-300;
  let b = value + 1 - shape;
  let c = 1 / tiny;
  let d = 1 / b;
  let fraction = d;
  for (let index = 1; index <= 10000; index += 1) {
    const coefficient = -index * (index - shape);
    b += 2;
    d = coefficient * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + coefficient / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const change = d * c;
    fraction *= change;
    if (Math.abs(change - 1) <= 8 * Number.EPSILON) return Math.max(0, factor * fraction);
  }
  throw new FormulaEvaluationError("unsupported_formula", "incomplete gamma probability did not converge");
}

export function regularizedGammaQ(shape, value) {
  if (value <= 0) return 1;
  if (value === Infinity) return 0;
  if (value < shape + 1) return 1 - regularizedGammaP(shape, value);
  return regularizedGammaQFraction(shape, value);
}

function betaContinuedFraction(a, b, x) {
  const tiny = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let fraction = d;
  for (let iteration = 1; iteration <= 10000; iteration += 1) {
    const twice = 2 * iteration;
    let coefficient = iteration * (b - iteration) * x / ((qam + twice) * (a + twice));
    d = 1 + coefficient * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + coefficient / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    fraction *= d * c;
    coefficient = -(a + iteration) * (qab + iteration) * x / ((a + twice) * (qap + twice));
    d = 1 + coefficient * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + coefficient / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const change = d * c;
    fraction *= change;
    if (Math.abs(change - 1) <= 8 * Number.EPSILON) return fraction;
  }
  throw new FormulaEvaluationError("unsupported_formula", "incomplete beta probability did not converge");
}

export function regularizedIncompleteBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const factor = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  if (x < (a + 1) / (a + b + 2)) return factor * betaContinuedFraction(a, b, x) / a;
  return 1 - factor * betaContinuedFraction(b, a, 1 - x) / b;
}
