import { FormulaEvaluationError } from "./formula-evaluation-error.mjs";
import { arrayKey, compareArrays, flatten, numberValue, toMatrix } from "./formula-values.mjs";

export const PIVOTBY_AGGREGATION_NAMES = new Set([
  "SUM", "AVERAGE", "COUNT", "COUNTA", "MAX", "MIN", "PRODUCT", "MEDIAN",
  "STDEV", "STDEV.S", "STDEV.P", "STDEVP", "VAR", "VAR.S", "VAR.P", "VARP",
]);

function keyFor(values) {
  return arrayKey(values.map((value) => typeof value === "string" ? value.toLocaleLowerCase("en-US") : value));
}

function hasHeaders(fieldHeaders, rowFields, columnFields, values) {
  if (fieldHeaders === null || fieldHeaders === undefined) {
    const detected = rowFields.length > 1 && typeof values[0][0] === "string" && typeof values[1]?.[0] === "number";
    return { hasHeaders: detected, showHeaders: detected && (rowFields[0].length > 1 || columnFields[0].length > 1 || values[0].length > 1), generateHeaders: false };
  }
  const mode = numberValue(fieldHeaders);
  if (!Number.isInteger(mode) || ![0, 1, 2, 3].includes(mode)) {
    throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY field_headers must be 0, 1, 2, or 3");
  }
  return { hasHeaders: mode === 1 || mode === 3, showHeaders: mode === 2 || mode === 3, generateHeaders: mode === 2 };
}

function parseTotalDepth(value, label) {
  const depth = value === null || value === undefined ? 1 : numberValue(value);
  if (!Number.isInteger(depth) || ![0, 1, -1].includes(depth)) {
    throw new FormulaEvaluationError("unsupported_formula", `PIVOTBY ${label} supports no totals or grand totals; hierarchical subtotals are unsupported`);
  }
  return depth;
}

function parseSortOrders(value, groupWidth, valueWidth, label) {
  if (value === null || value === undefined) return [{ field: "group", index: 0, direction: 1 }];
  const input = flatten(value);
  if (!input.length) throw new FormulaEvaluationError("unsupported_formula", `PIVOTBY ${label} cannot be empty`);
  const orders = input.map((item) => {
    const order = numberValue(item);
    if (!Number.isInteger(order) || order === 0 || Math.abs(order) > groupWidth + valueWidth) {
      throw new FormulaEvaluationError("unsupported_formula", `PIVOTBY ${label} must select an existing field or value column`);
    }
    const selected = Math.abs(order) - 1;
    return {
      field: selected < groupWidth ? "group" : "value",
      index: selected < groupWidth ? selected : selected - groupWidth,
      direction: Math.sign(order),
    };
  });
  if (orders.length > 1 && orders.some((order) => order.field !== "group")) {
    throw new FormulaEvaluationError("unsupported_formula", `PIVOTBY ${label} vectors may select only grouping fields`);
  }
  return orders;
}

function ordered(groups, orders, valueValues, aggregate) {
  const result = [...groups.values()];
  result.sort((left, right) => {
    for (const order of orders) {
      const leftValue = order.field === "group" ? left.key[order.index] : aggregate(valueValues(left, order.index));
      const rightValue = order.field === "group" ? right.key[order.index] : aggregate(valueValues(right, order.index));
      const comparison = compareArrays(leftValue, rightValue);
      if (comparison) return comparison * order.direction;
    }
    return 0;
  });
  return result;
}

export function evaluatePivotBy({ rowFields: rowInput, columnFields: columnInput, values: valueInput, fieldHeaders = null, rowTotalDepth = null, rowSortOrder = null, columnTotalDepth = null, columnSortOrder = null, filterArray = null }, aggregate) {
  const rowFields = toMatrix(rowInput, "PIVOTBY row_fields");
  const columnFields = toMatrix(columnInput, "PIVOTBY col_fields");
  const values = toMatrix(valueInput, "PIVOTBY values");
  if (rowFields.length !== columnFields.length || rowFields.length !== values.length) {
    throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY row_fields, col_fields, and values must have the same number of rows");
  }
  if (!rowFields.length || !rowFields[0].length || !columnFields[0].length || !values[0].length) {
    throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY requires non-empty row, column, and value fields");
  }
  const headers = hasHeaders(fieldHeaders, rowFields, columnFields, values);
  const firstDataRow = headers.hasHeaders ? 1 : 0;
  if (rowFields.length <= firstDataRow) throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY requires at least one data row");
  const dataLength = rowFields.length - firstDataRow;
  let filter = null;
  if (filterArray !== null && filterArray !== undefined) {
    const filterValues = flatten(filterArray);
    if (headers.hasHeaders && filterValues.length === rowFields.length) filterValues.shift();
    if (filterValues.length !== dataLength || filterValues.some((item) => typeof item !== "boolean")) {
      throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY filter_array must contain one Boolean per data row");
    }
    filter = filterValues;
  }
  const rowTotal = parseTotalDepth(rowTotalDepth, "row_total_depth");
  const columnTotal = parseTotalDepth(columnTotalDepth, "col_total_depth");
  const rowOrders = parseSortOrders(rowSortOrder, rowFields[0].length, values[0].length, "row_sort_order");
  const columnOrders = parseSortOrders(columnSortOrder, columnFields[0].length, values[0].length, "col_sort_order");
  const rows = new Map();
  const columns = new Map();
  const cells = new Map();
  const allValues = Array.from({ length: values[0].length }, () => []);
  for (let row = firstDataRow; row < rowFields.length; row += 1) {
    if (filter && !filter[row - firstDataRow]) continue;
    const rowKey = rowFields[row].slice();
    const columnKey = columnFields[row].slice();
    const rowId = keyFor(rowKey);
    const columnId = keyFor(columnKey);
    if (!rows.has(rowId)) rows.set(rowId, { key: rowKey, valueColumns: Array.from({ length: values[0].length }, () => []) });
    if (!columns.has(columnId)) columns.set(columnId, { key: columnKey, valueColumns: Array.from({ length: values[0].length }, () => []) });
    const cellId = `${rowId}\u0000${columnId}`;
    if (!cells.has(cellId)) cells.set(cellId, Array.from({ length: values[0].length }, () => []));
    values[row].forEach((value, index) => {
      rows.get(rowId).valueColumns[index].push(value);
      columns.get(columnId).valueColumns[index].push(value);
      cells.get(cellId)[index].push(value);
      allValues[index].push(value);
    });
  }
  if (!rows.size || !columns.size) throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY filter_array selected no data rows");
  if (rows.size * columns.size * values[0].length > 100_000) {
    throw new FormulaEvaluationError("unsupported_formula", "PIVOTBY output is limited to 100000 aggregate cells");
  }
  const rowGroups = ordered(rows, rowOrders,
    (group, index) => group.valueColumns[index], aggregate);
  const columnGroups = ordered(columns, columnOrders,
    (group, index) => group.valueColumns[index], aggregate);
  const valueWidth = values[0].length;
  const outputColumnCount = columnGroups.length * valueWidth + (columnTotal ? valueWidth : 0);
  const headerDepth = headers.showHeaders ? Math.max(1, columnFields[0].length + (valueWidth > 1 ? 1 : 0)) : 1;
  const output = Array.from({ length: headerDepth }, () => Array(rowFields[0].length + outputColumnCount).fill(null));
  if (headers.showHeaders) {
    rowFields[0].forEach((label, index) => { output[0][index] = headers.generateHeaders ? (index === 0 ? "Row Labels" : `Row Labels ${index + 1}`) : label; });
    for (let columnIndex = 0; columnIndex < columnGroups.length; columnIndex += 1) {
      for (let valueIndex = 0; valueIndex < valueWidth; valueIndex += 1) {
        const outputIndex = rowFields[0].length + (columnTotal === -1 ? valueWidth : 0) + columnIndex * valueWidth + valueIndex;
        columnGroups[columnIndex].key.forEach((label, level) => { output[level][outputIndex] = label; });
        if (valueWidth > 1) output[headerDepth - 1][outputIndex] = headers.generateHeaders ? `Values ${valueIndex + 1}` : values[0][valueIndex];
      }
    }
    if (columnTotal) {
      for (let valueIndex = 0; valueIndex < valueWidth; valueIndex += 1) {
        const outputIndex = rowFields[0].length + (columnTotal === -1 ? 0 : columnGroups.length * valueWidth) + valueIndex;
        output[0][outputIndex] = "Grand Total";
        if (valueWidth > 1) output[headerDepth - 1][outputIndex] = headers.generateHeaders ? `Values ${valueIndex + 1}` : values[0][valueIndex];
      }
    }
    if (headers.generateHeaders && columnFields[0].length === 1 && valueWidth === 1 && output[0][rowFields[0].length] === null) output[0][rowFields[0].length] = "Column Labels";
  } else {
    output[0][0] = "";
    columnGroups.forEach((group, index) => { output[0][rowFields[0].length + (columnTotal === -1 ? valueWidth : 0) + index * valueWidth] = group.key[0]; });
    if (columnTotal) output[0][rowFields[0].length + (columnTotal === -1 ? 0 : columnGroups.length * valueWidth)] = "Grand Total";
  }
  const makeDataRow = (group) => {
    const cellsRow = [...group.key];
    const valuesByColumn = [];
    for (const columnGroup of columnGroups) {
      const groupedValues = cells.get(`${keyFor(group.key)}\u0000${keyFor(columnGroup.key)}`)
        ?? Array.from({ length: valueWidth }, () => []);
      valuesByColumn.push(...groupedValues.map((items) => aggregate(items)));
    }
    if (columnTotal === -1) cellsRow.push(...group.valueColumns.map((items) => aggregate(items)));
    cellsRow.push(...valuesByColumn);
    if (columnTotal === 1) cellsRow.push(...group.valueColumns.map((items) => aggregate(items)));
    return cellsRow;
  };
  const dataRows = rowGroups.map((group) => makeDataRow(group));
  const columnTotals = columnGroups.flatMap((columnGroup) => columnGroup.valueColumns.map((items) => aggregate(items)));
  const grandTotals = columnTotal ? allValues.map((items) => aggregate(items)) : [];
  const totalRow = ["Grand Total", ...Array(rowFields[0].length - 1).fill(null),
    ...(columnTotal === -1 ? grandTotals : []), ...columnTotals, ...(columnTotal === 1 ? grandTotals : [])];
  if (rowTotal === -1) dataRows.unshift(totalRow);
  else if (rowTotal === 1) dataRows.push(totalRow);
  return [...output, ...dataRows];
}
