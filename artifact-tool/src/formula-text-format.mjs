import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { datePartsFromExcelSerial, fractionOfDay, numberValue, roundExcel } from "./formula-values.mjs";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function pad(value, width) {
  return String(value).padStart(width, "0");
}

function formatDate(value, format, uses1904DateSystem = false) {
  if (value < 0 || value > 2_958_465) {
    throw new FormulaEvaluationError("unsupported_formula", "TEXT date value is outside the supported Excel date range");
  }
  const { year, month, day } = datePartsFromExcelSerial(value + (uses1904DateSystem ? 1_462 : 0));
  const dayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const totalSeconds = Math.floor(fractionOfDay(value) * 86_400 + 1e-8);
  const hour24 = Math.floor(totalSeconds / 3600) % 24;
  const minute = Math.floor(totalSeconds / 60) % 60;
  const second = totalSeconds % 60;
  const hasMeridiem = /AM\/PM|A\/P/i.test(format);
  const tokens = [...format.matchAll(/AM\/PM|A\/P|yyyy|mmmm|dddd|mmm|ddd|yy|mm|dd|hh|ss|m|d|h|s/gi)];
  if (!tokens.some(([token]) => /y|m|d|h|s/i.test(token))) return null;

  let result = "";
  let cursor = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const match = tokens[index];
    result += format.slice(cursor, match.index);
    const token = match[0];
    const lower = token.toLowerCase();
    const previous = tokens[index - 1]?.[0].toLowerCase();
    const next = tokens[index + 1]?.[0].toLowerCase();
    const minuteToken = /^m+$/i.test(token) && (previous === "h" || previous === "hh" || next === "s" || next === "ss");
    let replacement;
    if (/^am\/pm$/i.test(token)) replacement = hour24 < 12 ? "AM" : "PM";
    else if (/^a\/p$/i.test(token)) replacement = hour24 < 12 ? "A" : "P";
    else if (/^y+$/i.test(token)) replacement = lower.length === 2 ? pad(year % 100, 2) : pad(year, 4);
    else if (/^m+$/i.test(token) && !minuteToken) {
      replacement = lower.length >= 4 ? MONTH_NAMES[month - 1]
        : lower.length === 3 ? MONTH_NAMES[month - 1].slice(0, 3)
          : lower.length === 2 ? pad(month, 2) : String(month);
    } else if (/^d+$/i.test(token)) {
      replacement = lower.length >= 4 ? DAY_NAMES[dayIndex]
        : lower.length === 3 ? DAY_NAMES[dayIndex].slice(0, 3)
          : lower.length === 2 ? pad(day, 2) : String(day);
    } else if (/^h+$/i.test(token)) {
      const hour = hasMeridiem ? (hour24 % 12 || 12) : hour24;
      replacement = lower.length === 2 ? pad(hour, 2) : String(hour);
    } else if (minuteToken) replacement = lower.length === 2 ? pad(minute, 2) : String(minute);
    else if (/^s+$/i.test(token)) replacement = lower.length === 2 ? pad(second, 2) : String(second);
    else replacement = token;
    result += replacement;
    cursor = match.index + token.length;
  }
  return result + format.slice(cursor);
}

function formatNumber(value, format) {
  if (/^General$/i.test(format)) return String(value);
  const percent = format.includes("%");
  const currency = format.match(/[$€£¥]/)?.[0] ?? "";
  const pattern = format.replace(/[$€£¥]/g, "").replace(/%/g, "");
  const match = pattern.match(/^(\(?)(#,##0|0)(?:\.([0#]+))?(\)?)$/);
  if (!match || Boolean(match[1]) !== Boolean(match[4])) return null;

  const [, openParen, integerPattern, decimalPattern = ""] = match;
  const decimalPlaces = decimalPattern.length;
  if (decimalPlaces > 20 || Math.abs(value) > 1e21) return null;
  const minimumDecimals = (decimalPattern.match(/0+$/)?.[0] ?? "").length;
  const scaled = value * (percent ? 100 : 1);
  const rounded = roundExcel(scaled, decimalPlaces);
  if (!Number.isFinite(rounded)) throw new FormulaEvaluationError("unsupported_formula", "TEXT number is outside the supported numeric range");
  const negative = rounded < 0;
  let [integer, decimals = ""] = Math.abs(rounded).toFixed(decimalPlaces).split(".");
  if (!integerPattern.includes(",")) integer = integer.replace(/^0+(?=\d)/, "");
  else integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  while (decimals.length > minimumDecimals && decimals.endsWith("0")) decimals = decimals.slice(0, -1);
  const decimalText = decimals ? `.${decimals}` : "";
  const suffix = `${percent ? "%" : ""}`;
  const body = `${integer || "0"}${decimalText}${suffix}`;
  if (openParen) return negative ? `(${currency}${body})` : `${currency}${body}`;
  return `${negative ? "-" : ""}${currency}${body}`;
}

export function formatExcelText(value, formatText, uses1904DateSystem = false) {
  if (typeof formatText !== "string" || !formatText || formatText.length > 255) {
    throw new FormulaEvaluationError("invalid_formula", "TEXT format_text must be a non-empty string of at most 255 characters");
  }
  if (formatText === "@") return value === null || value === undefined ? "" : String(value);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new FormulaEvaluationError("unsupported_formula", "TEXT value must be a finite number or use the @ text placeholder");
  }
  const date = formatDate(value, formatText, uses1904DateSystem);
  if (date !== null) return date;
  const formatted = formatNumber(value, formatText);
  if (formatted !== null) return formatted;
  throw new FormulaEvaluationError("unsupported_formula", `TEXT format is not supported: ${formatText}`);
}
