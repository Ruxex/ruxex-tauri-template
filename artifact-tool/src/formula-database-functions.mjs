import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { criterionMatches, toMatrix } from "./formula-values.mjs";

export const DATABASE_FUNCTION_NAMES = new Set([
  "DAVERAGE", "DCOUNT", "DCOUNTA", "DGET", "DMAX", "DMIN", "DPRODUCT", "DSTDEV", "DSTDEVP", "DSUM", "DVAR", "DVARP",
]);

function normalizedHeader(value) {
  return typeof value === "string" ? value.toLocaleLowerCase("en-US") : null;
}

function databaseFieldIndex(database, field, functionName) {
  const headers = database[0];
  if (typeof field === "number" && Number.isInteger(field)) {
    if (field >= 1 && field <= headers.length) return field - 1;
    throw new FormulaEvaluationError("invalid_formula", `${functionName} field number must select a database column`);
  }
  if (typeof field === "string") {
    const normalized = normalizedHeader(field);
    const index = headers.findIndex((header) => normalizedHeader(header) === normalized);
    if (index >= 0) return index;
  }
  throw new FormulaEvaluationError("invalid_formula", `${functionName} field must be a database column label or 1-based column number`);
}

function databaseCriterionMatches(value, criterion) {
  if (typeof criterion === "string"
    && !/^(?:<=|>=|<>|=|<|>)/.test(criterion)
    && !/[*?~]/.test(criterion)
    && !Number.isFinite(Number(criterion))) {
    return typeof value === "string"
      && value.toLocaleLowerCase("en-US").startsWith(criterion.toLocaleLowerCase("en-US"));
  }
  return criterionMatches(value, criterion);
}

function matchingDatabaseRecords(functionName, args) {
  if (args.length !== 3) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires a database, field, and criteria range`);
  }
  const database = toMatrix(args[0], functionName);
  const criteria = toMatrix(args[2], functionName);
  if (database.length < 2 || !database[0].length || criteria.length < 2) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} requires database headers, at least one record, and a criteria header and row`);
  }
  const fieldIndex = databaseFieldIndex(database, args[1], functionName);
  const criteriaFields = criteria[0].map((header, criteriaColumn) => {
    if (header === null || header === undefined || header === "") return null;
    const headerName = normalizedHeader(header);
    const databaseColumn = database[0].findIndex((databaseHeader) => normalizedHeader(databaseHeader) === headerName);
    if (databaseColumn < 0) {
      throw new FormulaEvaluationError("unsupported_formula", `${functionName} formula-based or unmatched criteria headers are unsupported`);
    }
    return { criteriaColumn, databaseColumn };
  });
  if (!criteriaFields.some(Boolean)) {
    throw new FormulaEvaluationError("invalid_formula", `${functionName} criteria must include a database column header`);
  }
  const criteriaRows = criteria.slice(1);
  const records = database.slice(1).filter((record) => criteriaRows.some((criteriaRow) =>
    criteriaFields.every((field) => {
      if (!field) return true;
      const criterion = criteriaRow[field.criteriaColumn];
      if (criterion === null || criterion === undefined || criterion === "") return true;
      return databaseCriterionMatches(record[field.databaseColumn] ?? null, criterion);
    })));
  return { records, fieldIndex };
}

export function evaluateDatabaseFunction(functionName, args) {
  const normalizedName = functionName.toUpperCase();
  const { records, fieldIndex } = matchingDatabaseRecords(normalizedName, args);
  const selected = records.map((record) => record[fieldIndex] ?? null);
  const numbers = selected.filter((value) => typeof value === "number" && Number.isFinite(value));
  switch (normalizedName) {
    case "DCOUNT": return numbers.length;
    case "DCOUNTA": return selected.filter((value) => value !== null && value !== undefined && value !== "").length;
    case "DSUM": return numbers.reduce((sum, value) => sum + value, 0);
    case "DAVERAGE":
      if (!numbers.length) throw new FormulaEvaluationError("unsupported_formula", "DAVERAGE requires at least one numeric match");
      return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    case "DMAX": return numbers.reduce((maximum, value) => Math.max(maximum, value), numbers[0] ?? 0);
    case "DMIN": return numbers.reduce((minimum, value) => Math.min(minimum, value), numbers[0] ?? 0);
    case "DPRODUCT": return numbers.length ? numbers.reduce((product, value) => product * value, 1) : 0;
    case "DGET":
      if (records.length !== 1) {
        throw new FormulaEvaluationError("unsupported_formula", records.length ? "DGET criteria match more than one record" : "DGET criteria do not match a record");
      }
      return records[0][fieldIndex] ?? 0;
    case "DSTDEV":
    case "DVAR":
    case "DSTDEVP":
    case "DVARP": {
      const sample = normalizedName === "DSTDEV" || normalizedName === "DVAR";
      const divisor = sample ? numbers.length - 1 : numbers.length;
      if (divisor <= 0) {
        throw new FormulaEvaluationError("unsupported_formula", `${normalizedName} requires at least ${sample ? "two" : "one"} numeric match${sample ? "es" : ""}`);
      }
      const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const variance = numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / divisor;
      return normalizedName.startsWith("DSTDEV") ? Math.sqrt(variance) : variance;
    }
    default: throw new FormulaEvaluationError("unsupported_formula", `unsupported database function: ${functionName}`);
  }
}
