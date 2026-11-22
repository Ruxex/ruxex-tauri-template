import { parseRange } from "./a1-range.mjs";

export function columnLabel(index) {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

export function rangeAddress(startRow, startColumn, endRow, endColumn) {
  const start = `${columnLabel(startColumn)}${startRow + 1}`;
  const end = `${columnLabel(endColumn)}${endRow + 1}`;
  return start === end ? start : `${start}:${end}`;
}

export function shiftRangeAddress(reference, axis, index, count, operation) {
  const bounds = parseRange(reference);
  const start = axis === "row" ? bounds.start.row : bounds.start.column;
  const end = axis === "row" ? bounds.end.row : bounds.end.column;
  let nextStart = start;
  let nextEnd = end;
  if (operation === "insert") {
    if (index <= start) {
      nextStart += count;
      nextEnd += count;
    } else if (index <= end) nextEnd += count;
  } else {
    const deletedEnd = index + count - 1;
    if (deletedEnd < start) {
      nextStart -= count;
      nextEnd -= count;
    } else if (index <= end) {
      nextStart = start < index ? start : index;
      nextEnd = end > deletedEnd ? end - count : index - 1;
      if (nextEnd < nextStart) return null;
    }
  }
  const limit = axis === "row" ? 1_048_576 : 16_384;
  if (nextStart < 0 || nextEnd >= limit) return null;
  return axis === "row"
    ? rangeAddress(nextStart, bounds.start.column, nextEnd, bounds.end.column)
    : rangeAddress(bounds.start.row, nextStart, bounds.end.row, nextEnd);
}
