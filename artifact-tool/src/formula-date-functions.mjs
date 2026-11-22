import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import {
  datePartsFromExcelSerial,
  excelSerialFromDateParts,
  flatten,
  fractionOfDay,
  numberValue,
} from "./formula-values.mjs";

const DAY_MS = 86_400_000;
const MAX_EXCEL_SERIAL = 2_958_465;
const MONTHS = new Map([
  ["jan", 1], ["feb", 2], ["mar", 3], ["apr", 4], ["may", 5], ["jun", 6],
  ["jul", 7], ["aug", 8], ["sep", 9], ["oct", 10], ["nov", 11], ["dec", 12],
]);

function dateSerial(value, functionName, { allowTime = true, uses1904DateSystem = false } = {}) {
  if (typeof value === "string") return parseTextDate(value, functionName);
  const serial = numberValue(value) + (uses1904DateSystem ? 1_462 : 0);
  const day = Math.trunc(serial);
  if (!Number.isFinite(serial) || day < 1 || day > MAX_EXCEL_SERIAL || (!allowTime && serial !== day)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires a valid Excel date serial`);
  }
  return day;
}

function dateTimestamp(serial) {
  const { year, month, day } = datePartsFromExcelSerial(serial);
  return Date.UTC(year, month - 1, day);
}

function isMonthEnd(parts) {
  return parts.day === new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate();
}

function days360(start, end, european) {
  let startParts = datePartsFromExcelSerial(start);
  let endParts = datePartsFromExcelSerial(end);
  if (!european) {
    if (isMonthEnd(startParts)) startParts = { ...startParts, day: 30 };
    if (isMonthEnd(endParts)) {
      if (startParts.day < 30) {
        endParts = endParts.month === 12
          ? { year: endParts.year + 1, month: 1, day: 1 }
          : { year: endParts.year, month: endParts.month + 1, day: 1 };
      } else endParts = { ...endParts, day: 30 };
    }
  } else {
    if (startParts.day === 31) startParts = { ...startParts, day: 30 };
    if (endParts.day === 31) endParts = { ...endParts, day: 30 };
  }
  return 360 * (endParts.year - startParts.year)
    + 30 * (endParts.month - startParts.month)
    + endParts.day - startParts.day;
}

function weekendMask(value, functionName, allowAllWeekend) {
  const argument = value ?? 1;
  let mask;
  if (typeof argument === "string") {
    if (!/^[01]{7}$/.test(argument)) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} weekend string must contain seven 0 or 1 characters`);
    }
    mask = [...argument].map((character) => character === "1");
  } else {
    const code = numberValue(argument);
    const weekendByCode = new Map([
      [1, [5, 6]], [2, [6, 0]], [3, [0, 1]], [4, [1, 2]], [5, [2, 3]],
      [6, [3, 4]], [7, [4, 5]], [11, [6]], [12, [0]], [13, [1]],
      [14, [2]], [15, [3]], [16, [4]], [17, [5]],
    ]);
    const weekend = weekendByCode.get(code);
    if (!Number.isInteger(code) || !weekend) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} weekend must be 1 through 7 or 11 through 17`);
    }
    mask = Array.from({ length: 7 }, (_item, day) => weekend.includes(day));
  }
  if (!allowAllWeekend && mask.every(Boolean)) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires at least one workday in the week`);
  }
  return mask;
}

function holidaySet(value, functionName, uses1904DateSystem) {
  return new Set(flatten(value ?? []).map((item) => dateSerial(item, functionName, { uses1904DateSystem })));
}

function isWorkday(serial, weekend) {
  const weekday = new Date(dateTimestamp(serial)).getUTCDay();
  const mondayFirst = (weekday + 6) % 7;
  return !weekend[mondayFirst];
}

function countWorkdays(start, end, weekend, holidays) {
  let count = 0;
  for (let serial = start; serial <= end; serial += 1) {
    if (isWorkday(serial, weekend) && !holidays.has(serial)) count += 1;
  }
  return count;
}

function parseTextDate(value, functionName) {
  if (typeof value !== "string") throw new FormulaEvaluationError("unsupported_formula", `${functionName} requires date text`);
  const rawText = value.trim();
  const text = rawText.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2})(?:[T\s].*)?$/)?.[1]
    ?? rawText.match(/^(\d{1,2}-[A-Za-z]{3,9}-\d{4})(?:\s+.*)?$/)?.[1]
    ?? rawText.match(/^([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})(?:\s+.*)?$/)?.[1]
    ?? rawText;
  const candidates = [
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text),
    /^(\d{1,2})-([A-Za-z]{3,9})-(\d{4})$/.exec(text),
    /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(text),
  ];
  let parts;
  if (candidates[0]) {
    parts = { year: Number(candidates[0][1]), month: Number(candidates[0][2]), day: Number(candidates[0][3]) };
  } else if (candidates[1]) {
    parts = { day: Number(candidates[1][1]), month: MONTHS.get(candidates[1][2].slice(0, 3).toLowerCase()), year: Number(candidates[1][3]) };
  } else if (candidates[2]) {
    parts = { month: MONTHS.get(candidates[2][1].slice(0, 3).toLowerCase()), day: Number(candidates[2][2]), year: Number(candidates[2][3]) };
  }
  if (!parts?.month || parts.year < 1900 || parts.year > 9999) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} could not parse the date text`);
  }
  const serial = excelSerialFromDateParts(parts.year, parts.month, parts.day);
  const normalized = datePartsFromExcelSerial(serial);
  if (normalized.year !== parts.year || normalized.month !== parts.month || normalized.day !== parts.day || serial < 1) {
    throw new FormulaEvaluationError("unsupported_formula", `${functionName} date text is outside the supported calendar`);
  }
  return serial;
}

function parseTextTime(value) {
  if (typeof value !== "string") throw new FormulaEvaluationError("unsupported_formula", "TIMEVALUE requires time text");
  const text = value.trim();
  const time = /(?:^|[T\s])(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*(AM|PM)?$/i.exec(text);
  if (!time) throw new FormulaEvaluationError("unsupported_formula", "TIMEVALUE could not parse the time text");
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  const second = Number(time[3] ?? 0);
  const meridiem = time[4]?.toUpperCase();
  if (minute > 59 || second >= 60 || (meridiem ? hour < 1 || hour > 12 : hour > 23)) {
    throw new FormulaEvaluationError("unsupported_formula", "TIMEVALUE time text is outside the valid clock range");
  }
  if (meridiem) hour = (hour % 12) + (meridiem === "PM" ? 12 : 0);
  return (hour * 3600 + minute * 60 + second) / 86_400;
}

function datedif(start, end, unitValue) {
  if (end < start) throw new FormulaEvaluationError("unsupported_formula", "DATEDIF end date must not be earlier than the start date");
  const unit = String(unitValue).toUpperCase();
  const a = datePartsFromExcelSerial(start);
  const b = datePartsFromExcelSerial(end);
  const dayDelta = end - start;
  const monthDelta = (b.year - a.year) * 12 + b.month - a.month;
  const completedMonths = monthDelta - (b.day < a.day ? 1 : 0);
  switch (unit) {
    case "D": return dayDelta;
    case "M": return completedMonths;
    case "Y": return Math.floor(completedMonths / 12);
    case "YM": return completedMonths % 12;
    case "MD": {
      if (b.day >= a.day) return b.day - a.day;
      const previousMonth = new Date(Date.UTC(b.year, b.month - 1, 0));
      return previousMonth.getUTCDate() + b.day - a.day;
    }
    case "YD": {
      const endInStartYear = excelSerialFromDateParts(a.year, b.month, b.day);
      return endInStartYear >= start
        ? endInStartYear - start
        : endInStartYear + (new Date(Date.UTC(a.year, 1, 29)).getUTCDate() === 29 ? 366 : 365) - start;
    }
    default: throw new FormulaEvaluationError("unsupported_formula", "DATEDIF unit must be Y, M, D, MD, YM, or YD");
  }
}

function yearFraction(start, end, basis) {
  if (!Number.isInteger(basis) || basis < 0 || basis > 4) {
    throw new FormulaEvaluationError("unsupported_formula", "YEARFRAC basis must be an integer from 0 through 4");
  }
  const sign = start <= end ? 1 : -1;
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  const days = last - first;
  if (basis === 0 || basis === 4) return sign * days360(first, last, basis === 4) / 360;
  if (basis === 2) return sign * days / 360;
  if (basis === 3) return sign * days / 365;
  let result = 0;
  let cursor = first;
  while (cursor < last) {
    const year = datePartsFromExcelSerial(cursor).year;
    const nextYear = year === 9999 ? last : excelSerialFromDateParts(year + 1, 1, 1);
    const segmentEnd = Math.min(last, nextYear);
    const denominator = new Date(Date.UTC(year, 2, 0)).getUTCDate() === 29 ? 366 : 365;
    result += (segmentEnd - cursor) / denominator;
    cursor = segmentEnd;
  }
  return sign * result;
}

export const DATE_FUNCTION_NAMES = new Set([
  "DATE", "DATEVALUE", "DAY", "DAYS", "DATEDIF", "DAYS360", "EDATE", "EOMONTH",
  "HOUR", "ISOWEEKNUM", "MINUTE", "MONTH", "NETWORKDAYS", "NETWORKDAYS.INTL",
  "NOW", "SECOND", "TIME", "TIMEVALUE", "TODAY", "WEEKDAY", "WEEKNUM", "WORKDAY",
  "WORKDAY.INTL", "YEAR", "YEARFRAC",
]);

export function evaluateDateFunction(name, args, uses1904DateSystem = false) {
  const functionName = name.toUpperCase();
  const epochOffset = uses1904DateSystem ? 1_462 : 0;
  switch (functionName) {
    case "DATE":
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "DATE requires three arguments");
      return excelSerialFromDateParts(args[0], args[1], args[2]) - epochOffset;
    case "DATEVALUE":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "DATEVALUE requires one argument");
      return parseTextDate(args[0], "DATEVALUE") - epochOffset;
    case "TODAY":
    case "NOW": {
      if (args.length !== 0) throw new FormulaEvaluationError("invalid_formula", `${functionName} does not accept arguments`);
      const date = new Date();
      const serial = excelSerialFromDateParts(date.getFullYear(), date.getMonth() + 1, date.getDate()) - epochOffset;
      if (functionName === "TODAY") return serial;
      const seconds = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
      return serial + fractionOfDay(seconds / 86_400);
    }
    case "TIME":
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "TIME requires three arguments");
      return ((numberValue(args[0]) * 3600 + numberValue(args[1]) * 60 + numberValue(args[2])) % 86400 + 86400) % 86400 / 86400;
    case "TIMEVALUE":
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", "TIMEVALUE requires one argument");
      return parseTextTime(args[0]);
    case "YEAR":
    case "MONTH":
    case "DAY": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one argument`);
      const parts = datePartsFromExcelSerial(numberValue(args[0]) + epochOffset);
      return functionName === "YEAR" ? parts.year : functionName === "MONTH" ? parts.month : parts.day;
    }
    case "HOUR":
    case "MINUTE":
    case "SECOND": {
      if (args.length !== 1) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires one argument`);
      const fraction = fractionOfDay(args[0]);
      return functionName === "HOUR" ? Math.floor(fraction * 24)
        : functionName === "MINUTE" ? Math.floor(fraction * 1440) % 60
          : Math.floor(fraction * 86400) % 60;
    }
    case "DAYS":
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", "DAYS requires two arguments");
      return Math.trunc(numberValue(args[0])) - Math.trunc(numberValue(args[1]));
    case "DATEDIF":
      if (args.length !== 3) throw new FormulaEvaluationError("invalid_formula", "DATEDIF requires three arguments");
      return datedif(dateSerial(args[0], "DATEDIF", { allowTime: false, uses1904DateSystem }), dateSerial(args[1], "DATEDIF", { allowTime: false, uses1904DateSystem }), args[2]);
    case "DAYS360":
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "DAYS360 requires two dates and an optional method");
      {
        const start = dateSerial(args[0], "DAYS360", { uses1904DateSystem });
        const end = dateSerial(args[1], "DAYS360", { uses1904DateSystem });
        const european = Boolean(args[2] ?? false);
        const sign = start <= end ? 1 : -1;
        return sign * days360(Math.min(start, end), Math.max(start, end), european);
      }
    case "YEARFRAC":
      if (args.length < 2 || args.length > 3) throw new FormulaEvaluationError("invalid_formula", "YEARFRAC requires two dates and an optional basis");
      return yearFraction(dateSerial(args[0], "YEARFRAC", { uses1904DateSystem }), dateSerial(args[1], "YEARFRAC", { uses1904DateSystem }), Math.trunc(numberValue(args[2] ?? 0)));
    case "EDATE":
    case "EOMONTH": {
      if (args.length !== 2) throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a date and month offset`);
      const serial = Math.trunc(numberValue(args[0])) + epochOffset;
      const offset = Math.trunc(numberValue(args[1]));
      if (serial < 61 || !Number.isSafeInteger(offset)) throw new FormulaEvaluationError("unsupported_formula", `${functionName} does not support dates before March 1, 1900 or invalid month offsets`);
      const { year, month, day } = datePartsFromExcelSerial(serial);
      const firstOfTargetMonth = new Date(Date.UTC(year, month - 1 + offset, 1));
      const targetYear = firstOfTargetMonth.getUTCFullYear();
      const targetMonth = firstOfTargetMonth.getUTCMonth() + 1;
      if (targetYear < 1900 || targetYear > 9999) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result year is outside 1900 through 9999`);
      const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      return functionName === "EOMONTH"
        ? excelSerialFromDateParts(targetYear, targetMonth, lastDay) - epochOffset
        : excelSerialFromDateParts(targetYear, targetMonth, Math.min(day, lastDay)) - epochOffset;
    }
    case "WEEKDAY": {
      if (args.length < 1 || args.length > 2) throw new FormulaEvaluationError("invalid_formula", "WEEKDAY requires one or two arguments");
      const serial = Math.trunc(numberValue(args[0])) + epochOffset;
      if (serial < 61) throw new FormulaEvaluationError("unsupported_formula", "WEEKDAY does not support dates before March 1, 1900");
      const returnType = numberValue(args[1] ?? 1);
      if (![1, 2, 3].includes(returnType)) throw new FormulaEvaluationError("unsupported_formula", "WEEKDAY return type must be 1, 2, or 3");
      const { year, month, day } = datePartsFromExcelSerial(serial);
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      return returnType === 1 ? weekday + 1 : returnType === 2 ? (weekday === 0 ? 7 : weekday) : (weekday + 6) % 7;
    }
    case "WEEKNUM":
    case "ISOWEEKNUM": {
      if (functionName === "WEEKNUM" && (args.length < 1 || args.length > 2)
        || functionName === "ISOWEEKNUM" && args.length !== 1) {
        throw new FormulaEvaluationError("invalid_formula", `${functionName} received an invalid number of arguments`);
      }
      const serial = Math.trunc(numberValue(args[0])) + epochOffset;
      if (serial < 61) throw new FormulaEvaluationError("unsupported_formula", `${functionName} does not support dates before March 1, 1900`);
      const returnType = functionName === "ISOWEEKNUM" ? 21 : Math.trunc(numberValue(args[1] ?? 1));
      const startDays = new Map([[1, 0], [2, 1], [11, 1], [12, 2], [13, 3], [14, 4], [15, 5], [16, 6], [17, 0]]);
      if (returnType === 21) {
        const { year, month, day } = datePartsFromExcelSerial(serial);
        const timestamp = Date.UTC(year, month - 1, day);
        const weekday = new Date(timestamp).getUTCDay();
        const weekStart = timestamp - ((weekday + 6) % 7) * DAY_MS;
        const thursday = new Date(weekStart + 3 * DAY_MS);
        const isoYear = thursday.getUTCFullYear();
        const jan4 = Date.UTC(isoYear, 0, 4);
        const jan4Weekday = new Date(jan4).getUTCDay();
        const firstWeekStart = jan4 - ((jan4Weekday + 6) % 7) * DAY_MS;
        return Math.floor((weekStart - firstWeekStart) / (7 * DAY_MS)) + 1;
      }
      const firstDay = startDays.get(returnType);
      if (firstDay === undefined) throw new FormulaEvaluationError("unsupported_formula", "WEEKNUM return_type must be one of 1, 2, 11 through 17, or 21");
      const { year, month, day } = datePartsFromExcelSerial(serial);
      const timestamp = Date.UTC(year, month - 1, day);
      const weekday = new Date(timestamp).getUTCDay();
      const weekStart = timestamp - ((weekday - firstDay + 7) % 7) * DAY_MS;
      const jan1 = Date.UTC(year, 0, 1);
      const jan1Weekday = new Date(jan1).getUTCDay();
      const firstWeekStart = jan1 - ((jan1Weekday - firstDay + 7) % 7) * DAY_MS;
      return Math.floor((weekStart - firstWeekStart) / (7 * DAY_MS)) + 1;
    }
    case "NETWORKDAYS":
    case "NETWORKDAYS.INTL": {
      const international = functionName.endsWith(".INTL");
      const maxArgs = international ? 4 : 3;
      if (args.length < 2 || args.length > maxArgs) throw new FormulaEvaluationError("invalid_formula", `${functionName} received an invalid number of arguments`);
      const start = dateSerial(args[0], functionName, { uses1904DateSystem });
      const end = dateSerial(args[1], functionName, { uses1904DateSystem });
      const weekend = international ? weekendMask(args[2], functionName, true) : weekendMask(1, functionName, true);
      const holidays = holidaySet(args[international ? 3 : 2], functionName, uses1904DateSystem);
      const sign = start <= end ? 1 : -1;
      return sign * countWorkdays(Math.min(start, end), Math.max(start, end), weekend, holidays);
    }
    case "WORKDAY":
    case "WORKDAY.INTL": {
      const international = functionName.endsWith(".INTL");
      const maxArgs = international ? 4 : 3;
      if (args.length < 2 || args.length > maxArgs) throw new FormulaEvaluationError("invalid_formula", `${functionName} received an invalid number of arguments`);
      let serial = dateSerial(args[0], functionName, { uses1904DateSystem });
      const offset = Math.trunc(numberValue(args[1]));
      if (!Number.isSafeInteger(offset) || Math.abs(offset) > MAX_EXCEL_SERIAL) throw new FormulaEvaluationError("unsupported_formula", `${functionName} day offset is outside the supported range`);
      const weekend = international ? weekendMask(args[2], functionName, false) : weekendMask(1, functionName, false);
      const holidays = holidaySet(args[international ? 3 : 2], functionName, uses1904DateSystem);
      const direction = Math.sign(offset);
      let remaining = Math.abs(offset);
      while (remaining > 0) {
        serial += direction;
        if (serial < 1 || serial > MAX_EXCEL_SERIAL) throw new FormulaEvaluationError("unsupported_formula", `${functionName} result is outside the supported date range`);
        if (isWorkday(serial, weekend) && !holidays.has(serial)) remaining -= 1;
      }
      return serial - epochOffset;
    }
    default: throw new FormulaEvaluationError("unsupported_formula", `unsupported date function: ${name}`);
  }
}
