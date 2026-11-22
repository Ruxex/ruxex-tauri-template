import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { flatten, numberValue } from "./formula-values.mjs";
import { evaluateStatisticalDistributionFunction, STATISTICAL_DISTRIBUTION_FUNCTION_NAMES } from "./formula-statistical-distributions.mjs";

function numericValues(values, functionName) {
  const numeric = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (!numeric.length) throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires numeric values`);
  return numeric;
}

function inclusiveNumericValues(args, functionName) {
  const values = [];
  for (const argument of args) {
    const isArray = Array.isArray(argument);
    const items = isArray ? flatten(argument) : [argument];
    for (const value of items) {
      if (value === null || value === undefined) continue;
      if (typeof value === "number" && Number.isFinite(value)) values.push(value);
      else if (typeof value === "boolean") values.push(value ? 1 : 0);
      else if (typeof value === "string") {
        if (isArray || value === "") values.push(0);
        else {
          const numeric = Number(value);
          if (!Number.isFinite(numeric)) {
            throw new FormulaEvaluationError("unsupported_formula", `${functionName} argument text cannot be converted to a number`);
          }
          values.push(numeric);
        }
      } else {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires supported numeric values`);
      }
    }
  }
  return values;
}

function momentInputValues(args, functionName) {
  const values = [];
  for (const argument of args) {
    const isArray = Array.isArray(argument);
    const items = isArray ? flatten(argument) : [argument];
    for (const value of items) {
      if (value === null || value === undefined) continue;
      if (typeof value === "number" && Number.isFinite(value)) values.push(value);
      else if (!isArray && typeof value === "boolean") values.push(value ? 1 : 0);
      else if (!isArray && typeof value === "string") {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} argument text cannot be converted to a number`);
        values.push(numeric);
      } else if (!isArray && typeof value !== "string") {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires supported numeric values`);
      }
    }
  }
  return values;
}

function evaluateMomentStatistic(functionName, args) {
  const maxArguments = functionName === "SKEW.P" ? 254 : 255;
  if (!args.length || args.length > maxArguments) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one to ${maxArguments} arguments`);
  }
  const values = momentInputValues(args, functionName);
  const minimum = functionName === "KURT" ? 4 : 3;
  if (values.length < minimum) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires at least ${minimum} numeric values`);
  }

  const count = values.length;
  const origin = values[0];
  const mean = origin + values.reduce((sum, value) => sum + (value - origin), 0) / count;
  let sumSquares = 0;
  let sumCubes = 0;
  let sumFourthPowers = 0;
  for (const value of values) {
    const difference = value - mean;
    const square = difference ** 2;
    sumSquares += square;
    sumCubes += square * difference;
    sumFourthPowers += square ** 2;
  }
  if (!(sumSquares > 0) || !Number.isFinite(sumSquares)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a nonzero standard deviation`);
  }

  let result;
  if (functionName === "SKEW") {
    const sampleDeviation = Math.sqrt(sumSquares / (count - 1));
    result = count * sumCubes / ((count - 1) * (count - 2) * sampleDeviation ** 3);
  } else if (functionName === "SKEW.P") {
    const populationDeviation = Math.sqrt(sumSquares / count);
    result = sumCubes / (count * populationDeviation ** 3);
  } else {
    const sampleDeviationFourth = (sumSquares / (count - 1)) ** 2;
    result = count * (count + 1) * sumFourthPowers / ((count - 1) * (count - 2) * (count - 3) * sampleDeviationFourth)
      - (3 * (count - 1) ** 2) / ((count - 2) * (count - 3));
  }
  if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
  return result;
}

function inclusiveVariance(values, sample, functionName) {
  const minimum = sample ? 2 : 1;
  if (values.length < minimum) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} has too few numeric values`);
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sumSquares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return sumSquares / (values.length - (sample ? 1 : 0));
}

function pairedValues(args, functionName) {
  if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires two arrays`);
  const knownY = flatten(args[0]);
  const knownX = flatten(args[1]);
  if (knownY.length !== knownX.length) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} arrays must contain the same number of values`);
  }
  const pairs = knownX.flatMap((x, index) =>
    typeof x === "number" && Number.isFinite(x)
      && typeof knownY[index] === "number" && Number.isFinite(knownY[index])
      ? [[x, knownY[index]]]
      : []);
  return pairs;
}

function moments(pairs) {
  const count = pairs.length;
  const meanX = pairs.reduce((sum, [x]) => sum + x, 0) / count;
  const meanY = pairs.reduce((sum, [, y]) => sum + y, 0) / count;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  for (const [x, y] of pairs) {
    const dx = x - meanX;
    const dy = y - meanY;
    sumXX += dx * dx;
    sumYY += dy * dy;
    sumXY += dx * dy;
  }
  return { count, meanX, meanY, sumXX, sumYY, sumXY };
}

function requireCount(moment, minimum, functionName) {
  if (moment.count < minimum) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} has too few paired numeric values`);
  }
}

function requireVariation(value, functionName, axis) {
  if (value === 0) throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires nonzero variance in ${axis}`);
}

export const STATISTICAL_FUNCTION_NAMES = new Set([
  "AVERAGEA", "AVEDEV", "CORREL", "COVARIANCE.P", "COVARIANCE.S", "DEVSQ", "GEOMEAN", "HARMEAN", "MAXA", "MINA",
  "INTERCEPT", "KURT", "MODE", "MODE.MULT", "MODE.SNGL", "PEARSON", "RANK.AVG", "RSQ", "SKEW", "SKEW.P", "SLOPE", "STEYX",
  "STDEVA", "STDEVPA", "VARA", "VARPA", ...STATISTICAL_DISTRIBUTION_FUNCTION_NAMES,
]);

export function evaluateStatisticalFunction(name, args, values) {
  const functionName = name.toUpperCase();
  if (STATISTICAL_DISTRIBUTION_FUNCTION_NAMES.has(functionName)) return evaluateStatisticalDistributionFunction(functionName, args);
  if (["KURT", "SKEW", "SKEW.P"].includes(functionName)) return evaluateMomentStatistic(functionName, args);
  if (["AVERAGEA", "MAXA", "MINA", "STDEVA", "STDEVPA", "VARA", "VARPA"].includes(functionName)) {
    if (!args.length || args.length > 255) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one to 255 arguments`);
    }
    const numeric = inclusiveNumericValues(args, functionName);
    if (functionName === "MAXA") return numeric.reduce((maximum, value) => Math.max(maximum, value), numeric.length ? -Infinity : 0);
    if (functionName === "MINA") return numeric.reduce((minimum, value) => Math.min(minimum, value), numeric.length ? Infinity : 0);
    if (functionName === "AVERAGEA") {
      if (!numeric.length) throw new FormulaEvaluationError("unsupported_formula", "AVERAGEA has no values to average");
      return numeric.reduce((sum, value) => sum + value, 0) / numeric.length;
    }
    const sample = functionName.endsWith("A") && !functionName.endsWith("PA");
    const variance = inclusiveVariance(numeric, sample, functionName);
    return functionName.startsWith("STDEV") ? Math.sqrt(variance) : variance;
  }
  if (["MODE", "MODE.MULT", "MODE.SNGL"].includes(functionName)) {
    if (!args.length || args.length > 255) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one to 255 arguments`);
    }
    const numeric = values.filter((value) => typeof value === "number" && Number.isFinite(value));
    const frequencies = new Map();
    for (const value of numeric) frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
    let maximum = 0;
    for (const count of frequencies.values()) maximum = Math.max(maximum, count);
    if (maximum < 2) throw new FormulaEvaluationError("lookup_not_found", `${functionName} found no repeated numeric values`);
    const modes = [...frequencies].filter(([, count]) => count === maximum).map(([value]) => value);
    return functionName === "MODE.MULT" ? modes.map((value) => [value]) : modes[0];
  }
  if (functionName === "RANK.AVG") {
    if (args.length < 2 || args.length > 3) {
      throw new FormulaEvaluationError("invalid_formula", "RANK.AVG requires a number, reference, and optional order");
    }
    const number = numberValue(args[0]);
    const reference = flatten(args[1]).filter((value) => typeof value === "number" && Number.isFinite(value));
    if (!reference.length) throw new FormulaEvaluationError("lookup_not_found", "RANK.AVG reference contains no numeric values");
    const ascending = numberValue(args[2] ?? 0) !== 0;
    const preceding = reference.filter((value) => ascending ? value < number : value > number).length;
    const tied = reference.filter((value) => value === number).length;
    return preceding + (tied + 1) / 2;
  }
  if (["AVEDEV", "DEVSQ", "GEOMEAN", "HARMEAN"].includes(functionName)) {
    if (!args.length || args.length > 255) {
      throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one to 255 arguments`);
    }
    const numeric = numericValues(values, functionName);
    if (functionName === "GEOMEAN" || functionName === "HARMEAN") {
      if (numeric.some((value) => value <= 0)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires positive values`);
      }
      if (functionName === "GEOMEAN") {
        const result = Math.exp(numeric.reduce((sum, value) => sum + Math.log(value), 0) / numeric.length);
        if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "GEOMEAN result exceeds the supported numeric range");
        return result;
      }
      const minimum = Math.min(...numeric);
      const scaledReciprocalSum = numeric.reduce((sum, value) => sum + minimum / value, 0);
      return minimum / (scaledReciprocalSum / numeric.length);
    }
    const mean = numeric.reduce((sum, value) => sum + value, 0) / numeric.length;
    if (functionName === "AVEDEV") {
      return numeric.reduce((sum, value) => sum + Math.abs(value - mean), 0) / numeric.length;
    }
    return numeric.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  }

  const pairs = pairedValues(args, functionName);
  const moment = moments(pairs);
  if (["COVARIANCE.P", "COVARIANCE.S"].includes(functionName)) {
    const sample = functionName.endsWith(".S");
    requireCount(moment, sample ? 2 : 1, functionName);
    return moment.sumXY / (moment.count - (sample ? 1 : 0));
  }
  if (functionName === "CORREL" || functionName === "PEARSON" || functionName === "RSQ") {
    requireCount(moment, 2, functionName);
    requireVariation(moment.sumXX, functionName, "x values");
    requireVariation(moment.sumYY, functionName, "y values");
    const correlation = moment.sumXY / Math.sqrt(moment.sumXX * moment.sumYY);
    return functionName === "RSQ" ? correlation ** 2 : correlation;
  }

  requireCount(moment, functionName === "STEYX" ? 3 : 2, functionName);
  requireVariation(moment.sumXX, functionName, "x values");
  const slope = moment.sumXY / moment.sumXX;
  if (functionName === "SLOPE") return slope;
  const intercept = moment.meanY - slope * moment.meanX;
  if (functionName === "INTERCEPT") return intercept;
  const sumSquaredResiduals = pairs.reduce((sum, [x, y]) => sum + (y - (slope * x + intercept)) ** 2, 0);
  return Math.sqrt(sumSquaredResiduals / (moment.count - 2));
}
