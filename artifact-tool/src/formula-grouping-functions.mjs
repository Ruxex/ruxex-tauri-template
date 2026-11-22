import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { arrayKey, compareArrays, flatten, numberValue, toMatrix } from "./formula-values.mjs";

export const GROUPBY_AGGREGATION_NAMES = new Set([
  "SUM", "AVERAGE", "COUNT", "COUNTA", "MAX", "MIN", "PRODUCT", "MEDIAN",
  "STDEV", "STDEV.S", "STDEV.P", "STDEVP", "VAR", "VAR.S", "VAR.P", "VARP",
]);

function autoDetectHeaders(rowFields, values) {
  return rowFields.length > 1 && typeof values[0][0] === "string"
    && typeof values[1]?.[0] === "number";
}

function normalizeHeaderMode(fieldHeaders, rowFields, values) {
  if (fieldHeaders === null || fieldHeaders === undefined) {
    const detected = autoDetectHeaders(rowFields, values);
    return { hasHeaders: detected, showHeaders: detected && (rowFields[0].length > 1 || values[0].length > 1), generateHeaders: false };
  }
  const mode = numberValue(fieldHeaders);
  if (!Number.isInteger(mode) || ![0, 1, 2, 3].includes(mode)) {
    throw new FormulaEvaluationError("unsupported_formula", "GROUPBY field_headers must be 0, 1, 2, or 3");
  }
  return {
    hasHeaders: mode === 1 || mode === 3,
    showHeaders: mode === 2 || mode === 3,
    generateHeaders: mode === 2,
  };
}

function normalizeSortOrder(sortOrder, groupColumnCount, valueColumnCount) {
  if (sortOrder === null || sortOrder === undefined) return [{ index: 0, field: "group", direction: 1 }];
  const orders = flatten(sortOrder);
  if (!orders.length) throw new FormulaEvaluationError("unsupported_formula", "GROUPBY sort_order cannot be empty");
  const normalized = orders.map((order) => {
    const integer = numberValue(order);
    if (!Number.isInteger(integer) || integer === 0 || Math.abs(integer) > groupColumnCount + valueColumnCount) {
      throw new FormulaEvaluationError("unsupported_formula", "GROUPBY sort_order must select an existing field or value column");
    }
    const absolute = Math.abs(integer) - 1;
    return {
      index: absolute < groupColumnCount ? absolute : absolute - groupColumnCount,
      field: absolute < groupColumnCount ? "group" : "value",
      direction: Math.sign(integer),
    };
  });
  if (orders.length > 1 && normalized.some((order) => order.field !== "group")) {
    throw new FormulaEvaluationError("unsupported_formula", "GROUPBY sort_order vectors may select only row_fields columns");
  }
  return normalized;
}

function groupKey(values) {
  return arrayKey(values.map((value) => typeof value === "string" ? value.toLocaleLowerCase("en-US") : value));
}

export function evaluateGroupBy({ rowFields: rowFieldInput, values: valueInput, fieldHeaders = null, totalDepth = null, sortOrder = null, filterArray = null, fieldRelationship = 0 }, aggregate) {
  const rowFields = toMatrix(rowFieldInput, "GROUPBY row_fields");
  const values = toMatrix(valueInput, "GROUPBY values");
  if (rowFields.length !== values.length) {
    throw new FormulaEvaluationError("unsupported_formula", "GROUPBY row_fields and values must have the same number of rows");
  }
  const headers = normalizeHeaderMode(fieldHeaders, rowFields, values);
  const firstDataRow = headers.hasHeaders ? 1 : 0;
  if (rowFields.length <= firstDataRow) {
    throw new FormulaEvaluationError("unsupported_formula", "GROUPBY requires at least one data row");
  }
  if (fieldRelationship !== null && fieldRelationship !== undefined) {
    const relationship = numberValue(fieldRelationship);
    if (!Number.isInteger(relationship) || ![0, 1].includes(relationship)) {
      throw new FormulaEvaluationError("unsupported_formula", "GROUPBY field_relationship must be 0 or 1");
    }
    if (relationship === 1 && rowFields[0].length > 1) {
      throw new FormulaEvaluationError("unsupported_formula", "GROUPBY table field_relationship with multiple grouping columns is unsupported");
    }
  }
  const rawRows = rowFields.length - firstDataRow;
  let filter = null;
  if (filterArray !== null && filterArray !== undefined) {
    const filterValues = flatten(filterArray);
    if (headers.hasHeaders && filterValues.length === rowFields.length) filterValues.shift();
    if (filterValues.length !== rawRows || filterValues.some((value) => typeof value !== "boolean")) {
      throw new FormulaEvaluationError("unsupported_formula", "GROUPBY filter_array must contain one Boolean per data row");
    }
    filter = filterValues;
  }

  const groups = new Map();
  const includedRows = [];
  for (let row = firstDataRow; row < rowFields.length; row += 1) {
    if (filter && !filter[row - firstDataRow]) continue;
    const key = rowFields[row].slice();
    const keyValue = groupKey(key);
    let group = groups.get(keyValue);
    if (!group) {
      group = { key, valueColumns: Array.from({ length: values[0].length }, () => []) };
      groups.set(keyValue, group);
    }
    const valueRow = values[row].slice();
    valueRow.forEach((value, column) => group.valueColumns[column].push(value));
    includedRows.push(valueRow);
  }
  if (!groups.size) throw new FormulaEvaluationError("unsupported_formula", "GROUPBY filter_array selected no data rows");

  const totalMode = totalDepth === null || totalDepth === undefined ? 1 : numberValue(totalDepth);
  if (!Number.isInteger(totalMode) || ![0, 1, -1].includes(totalMode)) {
    throw new FormulaEvaluationError("unsupported_formula", "GROUPBY currently supports no totals or grand totals; hierarchical subtotals are unsupported");
  }
  const sortOrders = normalizeSortOrder(sortOrder, rowFields[0].length, values[0].length);
  const results = [...groups.values()].map((group) => ({
    ...group,
    aggregates: group.valueColumns.map((columnValues) => aggregate(columnValues)),
  }));
  results.sort((left, right) => {
    for (const order of sortOrders) {
      const leftValue = order.field === "group" ? left.key[order.index] : left.aggregates[order.index];
      const rightValue = order.field === "group" ? right.key[order.index] : right.aggregates[order.index];
      const comparison = compareArrays(leftValue, rightValue);
      if (comparison !== 0) return comparison * order.direction;
    }
    return 0;
  });

  const output = [];
  if (headers.showHeaders) {
    const groupLabels = headers.generateHeaders
      ? rowFields[0].map((_value, index) => index === 0 ? "Row Labels" : `Row Labels ${index + 1}`)
      : rowFields[0].slice();
    const valueLabels = headers.generateHeaders
      ? values[0].map((_value, index) => index === 0 ? "Values" : `Values ${index + 1}`)
      : values[0].slice();
    output.push([...groupLabels, ...valueLabels]);
  }
  const dataRows = results.map((group) => [...group.key, ...group.aggregates]);
  const includeTotal = totalMode !== 0;
  if (includeTotal) {
    const totals = values[0].map((_value, column) => aggregate(includedRows.map((row) => row[column])));
    const totalRow = ["Grand Total", ...Array.from({ length: rowFields[0].length - 1 }, () => null), ...totals];
    if (totalMode === -1) dataRows.unshift(totalRow);
    else dataRows.push(totalRow);
  }
  output.push(...dataRows);
  return output;
}
