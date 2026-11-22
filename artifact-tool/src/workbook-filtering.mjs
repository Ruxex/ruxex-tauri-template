import { parseRange } from "./a1-range.mjs";
import { excelCompare, excelEquals, textValue } from "./formula-values.mjs";

function customFilterMatches(value, operator, expected) {
  switch (operator) {
    case "equalTo": return excelEquals(value, expected);
    case "notEqualTo": return !excelEquals(value, expected);
    case "greaterThan": return excelCompare(value, expected) > 0;
    case "greaterThanOrEqualTo": return excelCompare(value, expected) >= 0;
    case "lessThan": return excelCompare(value, expected) < 0;
    case "lessThanOrEqualTo": return excelCompare(value, expected) <= 0;
    case "beginsWith": return textValue(value).toLocaleLowerCase("en-US").startsWith(textValue(expected).toLocaleLowerCase("en-US"));
    case "doesNotBeginWith": return !textValue(value).toLocaleLowerCase("en-US").startsWith(textValue(expected).toLocaleLowerCase("en-US"));
    case "endsWith": return textValue(value).toLocaleLowerCase("en-US").endsWith(textValue(expected).toLocaleLowerCase("en-US"));
    case "doesNotEndWith": return !textValue(value).toLocaleLowerCase("en-US").endsWith(textValue(expected).toLocaleLowerCase("en-US"));
    case "contains": return textValue(value).toLocaleLowerCase("en-US").includes(textValue(expected).toLocaleLowerCase("en-US"));
    case "doesNotContain": return !textValue(value).toLocaleLowerCase("en-US").includes(textValue(expected).toLocaleLowerCase("en-US"));
    default: return false;
  }
}

export function autoFilterIncludesRow(sheet, row, evaluateCell) {
  const filter = sheet._autoFilterData;
  if (!filter) return true;
  const bounds = parseRange(filter.range);
  if (row <= bounds.start.row || row > bounds.end.row) return true;
  return filter.columns.every((columnFilter) => {
    const column = bounds.start.column + columnFilter.column;
    const value = evaluateCell(sheet, row, column);
    if (Object.hasOwn(columnFilter, "values")) {
      const blank = value === null || value === undefined || value === "";
      return blank
        ? columnFilter.includeBlanks === true
        : columnFilter.values.some((allowed) => excelEquals(value, allowed));
    }
    const firstMatches = customFilterMatches(value, columnFilter.operator, columnFilter.value);
    if (columnFilter.operator2 === undefined) return firstMatches;
    const secondMatches = customFilterMatches(value, columnFilter.operator2, columnFilter.value2);
    return columnFilter.logic === "or" ? firstMatches || secondMatches : firstMatches && secondMatches;
  });
}
