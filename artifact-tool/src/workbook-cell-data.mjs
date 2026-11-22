export function cloneValue(value) {
  if (value && typeof value === "object") return structuredClone(value);
  return value;
}

export function valueAt(sheet, row, column) {
  return sheet.rows[row]?.[column] ?? null;
}

export function formulaAt(sheet, row, column) {
  return sheet.formulaRows[row]?.[column] ?? null;
}
