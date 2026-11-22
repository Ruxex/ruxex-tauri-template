import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { flatten, numberValue } from "./formula-values.mjs";

export const FINANCIAL_FUNCTION_NAMES = new Set([
  "NPV", "IRR", "MIRR", "NPER", "IPMT", "PPMT", "RRI", "XNPV", "XIRR", "CUMIPMT", "CUMPRINC",
  "RATE", "PMT", "FV", "PV", "SLN", "SYD", "DB", "DDB", "VDB",
]);

function geometricSeriesSum(rate, startExponent, count) {
  const logGrowth = Math.log1p(rate);
  return Math.exp(startExponent * logGrowth) * Math.expm1(count * logGrowth) / rate;
}

function depreciationInputs(args, functionName) {
  const values = args.map(numberValue);
  const [cost, salvage, life] = values;
  if (![cost, salvage, life].every(Number.isFinite) || cost < 0 || salvage < 0 || salvage > cost || life <= 0) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires finite cost and salvage values with cost >= salvage >= 0 and positive life`);
  }
  return { values, cost, salvage, life };
}

function depreciationPeriod(value, life, functionName, { maximum = life } = {}) {
  const period = Math.trunc(numberValue(value));
  if (!Number.isSafeInteger(period) || period < 1 || period > maximum) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} period must truncate to an integer within the asset life`);
  }
  return period;
}

function decliningBalanceDepreciation(cost, salvage, life, period, factor) {
  let bookValue = cost;
  for (let current = 1; current <= period; current += 1) {
    const depreciation = Math.min(Math.max(0, bookValue - salvage), bookValue * factor / life);
    if (current === period) return depreciation;
    bookValue -= depreciation;
  }
  return 0;
}

function evaluateDepreciationFunction(functionName, args) {
  const arity = { SLN: [3, 3], SYD: [4, 4], DB: [4, 5], DDB: [4, 5], VDB: [5, 7] }[functionName];
  if (args.length < arity[0] || args.length > arity[1]) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires ${arity[0]} to ${arity[1]} arguments`);
  }
  const { values, cost, salvage, life } = depreciationInputs(args, functionName);
  const depreciableCost = cost - salvage;
  if (functionName === "SLN") return depreciableCost / life;
  if (functionName === "SYD") {
    const period = depreciationPeriod(values[3], life, functionName);
    return depreciableCost * (life - period + 1) / (life * (life + 1) / 2);
  }
  if (functionName === "DB") {
    const month = values[4] ?? 12;
    if (!Number.isFinite(month) || Math.trunc(month) !== month || month < 1 || month > 12) {
      throw new FormulaEvaluationError("unsupported_formula", "DB month must be an integer from 1 through 12");
    }
    const maximumPeriod = life + (month < 12 ? 1 : 0);
    const period = depreciationPeriod(values[3], life, functionName, { maximum: maximumPeriod });
    if (cost === 0) return 0;
    const rate = Math.round((1 - (salvage / cost) ** (1 / life)) * 1000) / 1000;
    if (period === 1) return cost * rate * month / 12;
    let accumulated = cost * rate * month / 12;
    for (let current = 2; current < period; current += 1) {
      accumulated += (cost - accumulated) * rate;
    }
    if (period > life) return Math.max(0, (cost - accumulated) * rate * (12 - month) / 12);
    return Math.max(0, (cost - accumulated) * rate);
  }
  if (functionName === "DDB") {
    const factor = values[4] ?? 2;
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new FormulaEvaluationError("unsupported_formula", "DDB factor must be positive");
    }
    const period = depreciationPeriod(values[3], life, functionName);
    return decliningBalanceDepreciation(cost, salvage, life, period, factor);
  }
  const start = values[3];
  const end = values[4];
  const factor = values[5] ?? 2;
  const noSwitch = args[6] ?? false;
  if (![start, end, factor].every(Number.isFinite) || start < 0 || end < start || end > life || factor <= 0
    || typeof noSwitch !== "boolean") {
    throw new FormulaEvaluationError("unsupported_formula", "VDB requires 0 <= start_period <= end_period <= life, a positive factor, and a Boolean no_switch");
  }
  let bookValue = cost;
  let switchedToStraightLine = false;
  let result = 0;
  for (let period = 0; period < Math.ceil(end); period += 1) {
    const remainingValue = Math.max(0, bookValue - salvage);
    const declining = Math.min(remainingValue, bookValue * factor / life);
    const straightLine = remainingValue / (life - period);
    if (!noSwitch && straightLine > declining) switchedToStraightLine = true;
    const depreciation = Math.min(remainingValue, switchedToStraightLine ? straightLine : declining);
    const overlap = Math.max(0, Math.min(end, period + 1) - Math.max(start, period));
    result += depreciation * overlap;
    bookValue -= depreciation;
  }
  return result;
}

export function evaluateFinancialFunction(name, args) {
  switch (name.toUpperCase()) {
    case "SLN":
    case "SYD":
    case "DB":
    case "DDB":
    case "VDB":
      return evaluateDepreciationFunction(name.toUpperCase(), args);
    case "NPV": {
      if (args.length < 2) throw new FormulaEvaluationError("invalid_formula", "NPV requires a rate and at least one value");
      const rate = numberValue(args[0]);
      if (rate <= -1) throw new FormulaEvaluationError("unsupported_formula", "NPV rate must be greater than -100%");
      return args.slice(1).flatMap(flatten).reduce((total, value, index) => total + numberValue(value) / (1 + rate) ** (index + 1), 0);
    }
    case "IRR": {
      if (args.length < 1 || args.length > 2) throw new FormulaEvaluationError("invalid_formula", "IRR requires values and an optional guess");
      const cashFlows = flatten(args[0]).filter((value) => typeof value === "number" && Number.isFinite(value));
      const guess = numberValue(args[1] ?? 0.1);
      if (cashFlows.length < 2 || !cashFlows.some((value) => value > 0) || !cashFlows.some((value) => value < 0)
        || !Number.isFinite(guess) || guess <= -1) {
        throw new FormulaEvaluationError("unsupported_formula", "IRR requires positive and negative cash flows and a finite guess greater than -100%");
      }
      let rate = guess;
      for (let iteration = 0; iteration < 20; iteration += 1) {
        if (rate <= -1 || !Number.isFinite(rate)) break;
        let value = 0;
        let derivative = 0;
        for (let period = 0; period < cashFlows.length; period += 1) {
          const discount = Math.exp(-period * Math.log1p(rate));
          value += cashFlows[period] * discount;
          if (period > 0) derivative -= period * cashFlows[period] * discount / (1 + rate);
        }
        if (!Number.isFinite(value) || !Number.isFinite(derivative) || derivative === 0) break;
        const nextRate = rate - value / derivative;
        if (!Number.isFinite(nextRate) || nextRate <= -1) break;
        if (Math.abs(nextRate - rate) < 1e-7) return nextRate;
        rate = nextRate;
      }
      throw new FormulaEvaluationError("unsupported_formula", "IRR did not converge within 20 iterations");
    }
    case "MIRR": {
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "MIRR requires values, a finance rate, and a reinvestment rate");
      const cashFlows = flatten(args[0]).filter((value) => typeof value === "number" && Number.isFinite(value));
      const financeRate = numberValue(args[1]);
      const reinvestRate = numberValue(args[2]);
      if (cashFlows.length < 2 || !cashFlows.some((value) => value > 0) || !cashFlows.some((value) => value < 0)
        || !Number.isFinite(financeRate) || !Number.isFinite(reinvestRate) || financeRate <= -1 || reinvestRate <= -1) {
        throw new FormulaEvaluationError("unsupported_formula", "MIRR requires positive and negative cash flows and rates greater than -100%");
      }
      const terminalInflows = cashFlows.reduce((total, value, period) =>
        total + Math.max(0, value) * (1 + reinvestRate) ** (cashFlows.length - period - 1), 0);
      const presentOutflows = cashFlows.reduce((total, value, period) =>
        total + Math.min(0, value) / (1 + financeRate) ** period, 0);
      const ratio = terminalInflows / -presentOutflows;
      const result = ratio ** (1 / (cashFlows.length - 1)) - 1;
      if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "MIRR result is outside the supported numeric range");
      return result;
    }
    case "NPER": {
      if (args.length < 3 || args.length > 5) throw new FormulaEvaluationError("invalid_formula", "NPER requires three to five arguments");
      const rate = numberValue(args[0]);
      const payment = numberValue(args[1]);
      const presentValue = numberValue(args[2]);
      const futureValue = numberValue(args[3] ?? 0);
      const type = numberValue(args[4] ?? 0);
      if (![rate, payment, presentValue, futureValue].every(Number.isFinite)
        || rate <= -1 || ![0, 1].includes(type)) {
        throw new FormulaEvaluationError("unsupported_formula", "NPER requires a finite rate greater than -100% and payment type 0 or 1");
      }
      if (rate === 0) {
        if (payment === 0) throw new FormulaEvaluationError("unsupported_formula", "NPER cannot solve a zero-rate annuity with no payments");
        return -(presentValue + futureValue) / payment;
      }
      const paymentValue = payment * (1 + rate * type);
      const numerator = paymentValue - futureValue * rate;
      const denominator = presentValue * rate + paymentValue;
      const ratio = numerator / denominator;
      if (!(ratio > 0) || !Number.isFinite(ratio)) throw new FormulaEvaluationError("unsupported_formula", "NPER inputs do not produce a positive logarithm argument");
      const result = Math.log(ratio) / Math.log1p(rate);
      if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "NPER result is outside the supported numeric range");
      return result;
    }
    case "CUMIPMT":
    case "CUMPRINC": {
      const functionName = name.toUpperCase();
      if (args.length !== 6) {
        throw new FormulaEvaluationError("invalid_formula", `${functionName} requires rate, nper, pv, start_period, end_period, and type`);
      }
      const rate = numberValue(args[0]);
      const periods = numberValue(args[1]);
      const presentValue = numberValue(args[2]);
      const startPeriod = numberValue(args[3]);
      const endPeriod = numberValue(args[4]);
      const type = numberValue(args[5]);
      const intervalLength = endPeriod - startPeriod + 1;
      if (![rate, periods, presentValue, startPeriod, endPeriod].every(Number.isFinite)
        || rate <= 0 || periods <= 0 || !Number.isSafeInteger(periods) || presentValue <= 0
        || !Number.isSafeInteger(startPeriod) || !Number.isSafeInteger(endPeriod)
        || startPeriod < 1 || endPeriod < startPeriod || endPeriod > periods
        || ![0, 1].includes(type)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a positive rate, positive nper and pv, valid periods within nper, and type 0 or 1`);
      }
      const logGrowth = Math.log1p(rate);
      const paymentDenominator = -Math.expm1(-periods * logGrowth);
      const payment = -presentValue * rate / ((1 + rate * type) * paymentDenominator);
      let cumulativeInterest = 0;
      if (type === 0) {
        const growthSum = geometricSeriesSum(rate, startPeriod - 1, intervalLength);
        cumulativeInterest = -rate * presentValue * growthSum - payment * (growthSum - intervalLength);
      } else {
        const firstInterestPeriod = Math.max(startPeriod, 2);
        const interestPeriods = Math.max(0, endPeriod - firstInterestPeriod + 1);
        if (interestPeriods > 0) {
          const firstExponent = firstInterestPeriod - 1;
          const growthSum = geometricSeriesSum(rate, firstExponent, interestPeriods);
          const priorGrowthSum = geometricSeriesSum(rate, firstExponent - 1, interestPeriods);
          cumulativeInterest = -rate * presentValue * priorGrowthSum - payment * (growthSum - interestPeriods);
        }
      }
      const total = functionName === "CUMIPMT"
        ? cumulativeInterest
        : payment * intervalLength - cumulativeInterest;
      if (!Number.isFinite(total)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
      }
      return total;
    }
    case "IPMT":
    case "PPMT": {
      const functionName = name.toUpperCase();
      if (args.length < 4 || args.length > 6) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires four to six arguments`);
      const rate = numberValue(args[0]);
      const period = numberValue(args[1]);
      const periods = numberValue(args[2]);
      const presentValue = numberValue(args[3]);
      const futureValue = numberValue(args[4] ?? 0);
      const type = numberValue(args[5] ?? 0);
      if (![rate, period, periods, presentValue, futureValue].every(Number.isFinite)
        || rate <= -1 || !Number.isInteger(period) || !Number.isInteger(periods) || periods <= 0
        || period < 1 || period > periods || ![0, 1].includes(type)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a valid period from 1 through nper, positive integer nper, rate greater than -100%, and payment type 0 or 1`);
      }
      const payment = rate === 0
        ? -(presentValue + futureValue) / periods
        : -((presentValue * (1 + rate) ** periods + futureValue) * rate)
          / ((1 + rate * type) * ((1 + rate) ** periods - 1));
      if (!Number.isFinite(payment)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} payment is outside the supported numeric range`);
      let interest = 0;
      if (rate !== 0 && !(type === 1 && period === 1)) {
        const completedPeriods = period - 1;
        const growth = Math.exp(completedPeriods * Math.log1p(rate));
        const accumulatedPayments = Math.expm1(completedPeriods * Math.log1p(rate)) / rate;
        const balanceBeforePayment = presentValue * growth + payment * (1 + rate * type) * accumulatedPayments;
        interest = -rate * balanceBeforePayment / (type === 1 ? 1 + rate : 1);
      }
      const result = functionName === "IPMT" ? interest : payment - interest;
      if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported numeric range`);
      return result;
    }
    case "RRI": {
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "RRI requires periods, present value, and future value");
      const periods = numberValue(args[0]);
      const presentValue = numberValue(args[1]);
      const futureValue = numberValue(args[2]);
      const ratio = futureValue / presentValue;
      if (!(periods > 0) || presentValue === 0 || !(ratio > 0) || !Number.isFinite(ratio)) {
        throw new FormulaEvaluationError("unsupported_formula", "RRI requires positive periods and present/future values with a finite positive ratio");
      }
      const result = ratio ** (1 / periods) - 1;
      if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "RRI result is outside the supported numeric range");
      return result;
    }
    case "XNPV":
    case "XIRR": {
      const functionName = name.toUpperCase();
      const isRate = functionName === "XIRR";
      if (isRate ? args.length < 2 || args.length > 3 : args.length !== 3) {
        throw new FormulaEvaluationError("invalid_formula", isRate
          ? "XIRR requires values, dates, and an optional guess"
          : "XNPV requires a rate, values, and dates");
      }
      const cashFlows = flatten(args[isRate ? 0 : 1]);
      const rawDates = flatten(args[isRate ? 1 : 2]);
      if (cashFlows.length < 2 || cashFlows.length !== rawDates.length
        || cashFlows.some((value) => typeof value !== "number" || !Number.isFinite(value))
        || rawDates.some((date) => typeof date !== "number" || !Number.isFinite(date) || date < 1 || date > 2_958_465)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires matching numeric cash flows and valid Excel dates`);
      }
      if (!cashFlows.some((value) => value > 0) || !cashFlows.some((value) => value < 0)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires at least one positive and one negative cash flow`);
      }
      const dates = rawDates.map(Math.trunc);
      const startDate = dates[0];
      if (dates.some((date) => date < startDate)) {
        throw new FormulaEvaluationError("unsupported_formula", `${functionName} dates cannot precede the first payment date`);
      }
      const yearFractions = dates.map((date) => (date - startDate) / 365);
      const npvAtRate = (rate, derivative = false) => cashFlows.reduce((total, cashFlow, index) => {
        const years = yearFractions[index];
        const discounted = cashFlow * Math.exp(-years * Math.log1p(rate));
        return total + (derivative ? -years * discounted / (1 + rate) : discounted);
      }, 0);
      if (!isRate) {
        const rate = numberValue(args[0]);
        if (rate <= -1) throw new FormulaEvaluationError("unsupported_formula", "XNPV rate must be greater than -100%");
        const result = npvAtRate(rate);
        if (!Number.isFinite(result)) throw new FormulaEvaluationError("unsupported_formula", "XNPV result is outside the supported numeric range");
        return result;
      }
      const guess = numberValue(args[2] ?? 0.1);
      if (!Number.isFinite(guess) || guess <= -1) throw new FormulaEvaluationError("unsupported_formula", "XIRR guess must be finite and greater than -100%");
      let rate = guess;
      for (let iteration = 0; iteration < 100; iteration += 1) {
        if (rate <= -1 || !Number.isFinite(rate)) break;
        const value = npvAtRate(rate);
        const derivative = npvAtRate(rate, true);
        if (!Number.isFinite(value) || !Number.isFinite(derivative) || derivative === 0) break;
        const nextRate = rate - value / derivative;
        if (!Number.isFinite(nextRate) || nextRate <= -1) break;
        if (Math.abs(nextRate - rate) < 1e-8) return nextRate;
        rate = nextRate;
      }
      throw new FormulaEvaluationError("unsupported_formula", "XIRR did not converge within 100 iterations");
    }
    case "RATE": {
      if (args.length < 3 || args.length > 6) throw new FormulaEvaluationError("invalid_formula", "RATE requires three to six arguments");
      const periods = numberValue(args[0]);
      const payment = numberValue(args[1]);
      const presentValue = numberValue(args[2]);
      const futureValue = numberValue(args[3] ?? 0);
      const type = numberValue(args[4] ?? 0);
      const guess = numberValue(args[5] ?? 0.1);
      if (periods <= 0 || ![0, 1].includes(type) || !Number.isFinite(guess) || guess <= -1) {
        throw new FormulaEvaluationError("unsupported_formula", "RATE requires positive periods, payment type 0 or 1, and a finite guess greater than -100%");
      }

      let rate = guess;
      for (let iteration = 0; iteration < 20; iteration += 1) {
        if (rate <= -1 || !Number.isFinite(rate)) break;
        const growth = Math.exp(periods * Math.log1p(rate));
        const growthDerivative = periods * Math.exp((periods - 1) * Math.log1p(rate));
        let annuityFactor;
        let annuityDerivative;
        if (Math.abs(rate) < 1e-6) {
          const second = periods * (periods - 1) / 2;
          const third = periods * (periods - 1) * (periods - 2) / 6;
          annuityFactor = periods + second * rate + third * rate ** 2;
          annuityDerivative = second + 2 * third * rate;
        } else {
          annuityFactor = (growth - 1) / rate;
          annuityDerivative = (growthDerivative * rate - (growth - 1)) / (rate ** 2);
        }
        const value = futureValue + presentValue * growth + payment * (1 + rate * type) * annuityFactor;
        const derivative = presentValue * growthDerivative
          + payment * (type * annuityFactor + (1 + rate * type) * annuityDerivative);
        if (!Number.isFinite(value) || !Number.isFinite(derivative) || derivative === 0) break;
        const nextRate = rate - value / derivative;
        if (!Number.isFinite(nextRate) || nextRate <= -1) break;
        if (Math.abs(nextRate - rate) < 1e-7) return nextRate;
        rate = nextRate;
      }
      throw new FormulaEvaluationError("unsupported_formula", "RATE did not converge within 20 iterations");
    }
    case "PMT": {
      if (args.length < 3 || args.length > 5) throw new FormulaEvaluationError("invalid_formula", "PMT requires three to five arguments");
      const rate = numberValue(args[0]);
      const periods = numberValue(args[1]);
      const presentValue = numberValue(args[2]);
      const futureValue = numberValue(args[3] ?? 0);
      const type = numberValue(args[4] ?? 0);
      if (periods <= 0 || ![0, 1].includes(type) || rate <= -1) throw new FormulaEvaluationError("unsupported_formula", "PMT requires positive periods, a rate greater than -100%, and payment type 0 or 1");
      const growth = (1 + rate) ** periods;
      return rate === 0
        ? -(presentValue + futureValue) / periods
        : -((presentValue * growth + futureValue) * rate) / ((1 + rate * type) * (growth - 1));
    }
    case "FV":
    case "PV": {
      if (args.length < 3 || args.length > 5) throw new FormulaEvaluationError("invalid_formula", `${name.toUpperCase()} requires three to five arguments`);
      const rate = numberValue(args[0]);
      const periods = numberValue(args[1]);
      const payment = numberValue(args[2]);
      const presentOrFutureValue = numberValue(args[3] ?? 0);
      const type = numberValue(args[4] ?? 0);
      if (periods < 0 || ![0, 1].includes(type) || rate <= -1) throw new FormulaEvaluationError("unsupported_formula", `${name.toUpperCase()} requires nonnegative periods, a rate greater than -100%, and payment type 0 or 1`);
      const growth = (1 + rate) ** periods;
      const annuity = rate === 0 ? periods : ((growth - 1) / rate) * (1 + rate * type);
      return name.toUpperCase() === "FV"
        ? -(presentOrFutureValue * growth + payment * annuity)
        : -(presentOrFutureValue + payment * annuity) / growth;
    }
    default:
      throw new FormulaEvaluationError("unsupported_formula", "unsupported function: " + name);
  }
}
