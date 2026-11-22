import { parseRange } from "./a1-range.mjs";
import { formulaAt, valueAt } from "./workbook-cell-data.mjs";

function chartRangeDetails(workbook, ownerSheet, source) {
  if (typeof source !== "string") return null;
  const qualified = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(source);
  const sourceSheetName = qualified
    ? (qualified[1]?.replaceAll("''", "'") ?? qualified[2])
    : ownerSheet.name;
  const sourceSheet = workbook.sheets.get(sourceSheetName);
  if (!sourceSheet) return null;
  try {
    const bounds = parseRange((qualified?.[3] ?? source).replaceAll("$", ""));
    const values = [];
    for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
      for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
        values.push(valueAt(sourceSheet, row, column));
      }
    }
    return { sheet: sourceSheet, bounds, values };
  } catch {
    return null;
  }
}

function chartSourceReferences(workbook) {
  const references = new Map();
  for (const sheet of workbook.worksheets.items) {
    for (const chart of sheet._chartData) {
      for (const series of chart.series ?? []) {
        for (const source of [series.categories, series.values, series.bubbleSizes]) {
          const details = chartRangeDetails(workbook, sheet, source);
          if (!details) continue;
          const { sheet: sourceSheet, bounds } = details;
          for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
            for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
              const key = `${sourceSheet.name}!${row}:${column}`;
              if (!references.has(key)) {
                references.set(key, {
                  sheet: sourceSheet,
                  row,
                  column,
                  value: valueAt(sourceSheet, row, column),
                  formula: formulaAt(sourceSheet, row, column),
                });
              }
            }
          }
        }
      }
    }
  }
  return references;
}

function importedSeriesCache(workbook, sheet, series) {
  return series.map((item) => {
    const categories = chartRangeDetails(workbook, sheet, item.categories);
    const values = chartRangeDetails(workbook, sheet, item.values);
    if (!categories || !values) return null;
    const bubbleSizes = item.bubbleSizes === undefined
      ? undefined
      : chartRangeDetails(workbook, sheet, item.bubbleSizes);
    if (bubbleSizes === null) return null;
    return {
      name: item.name ?? null,
      categories: item.categories,
      values: item.values,
      categoryValues: categories.values,
      valueValues: values.values,
      ...(bubbleSizes ? { bubbleSizes: item.bubbleSizes, bubbleSizeValues: bubbleSizes.values } : {}),
    };
  });
}

function chartReferencesEqual(left, right) {
  if (left.size !== right.size) return false;
  for (const [key, reference] of left) {
    const current = right.get(key);
    if (!current || reference.value !== current.value || reference.formula !== current.formula) return false;
  }
  return true;
}

function importedDrawingModel(sheet) {
  return {
    images: sheet._imageData,
    shapes: sheet._shapeData,
    sparklines: sheet._sparklineData,
    merges: sheet.merges,
    columnWidths: [...sheet.columnWidths],
    rowHeights: [...sheet.rowHeights],
    hiddenRows: [...sheet._hiddenRows],
    hiddenColumns: [...sheet._hiddenColumns],
  };
}

function importedChartEdits(workbook, sheet, originalCharts, currentCharts, sheetIndex, refreshCaches) {
  if (originalCharts.length !== currentCharts.length) return null;
  const edits = [];
  for (let chartIndex = 0; chartIndex < originalCharts.length; chartIndex += 1) {
    const original = originalCharts[chartIndex];
    const current = currentCharts[chartIndex];
    const originalContent = { ...original };
    const currentContent = { ...current };
    delete originalContent.title;
    delete originalContent.position;
    delete originalContent.series;
    delete currentContent.title;
    delete currentContent.position;
    delete currentContent.series;
    if (JSON.stringify(originalContent) !== JSON.stringify(currentContent)) return null;
    const edit = { sheetIndex, sheetName: sheet.name, chartIndex };
    const originalSeries = original.series ?? [];
    const currentSeries = current.series ?? [];
    const seriesChanged = JSON.stringify(originalSeries) !== JSON.stringify(currentSeries);
    if (seriesChanged) {
      if (!currentSeries.length || currentSeries.some((series) =>
        Object.keys(series).some((key) => !["name", "categories", "values", "bubbleSizes"].includes(key)))) return null;
      if (currentSeries.some((series) => typeof series.categories !== "string" || typeof series.values !== "string")) return null;
    }
    if (original.title !== current.title) {
      if (typeof current.title !== "string") return null;
      edit.title = current.title;
    }
    if (original.position !== current.position) {
      if (!original.position) return null;
      try {
        edit.position = parseRange(current.position).reference;
      } catch {
        return null;
      }
    }
    if (seriesChanged || refreshCaches) {
      const series = importedSeriesCache(workbook, sheet, currentSeries);
      if (series.some((item) => item === null)) return null;
      edit.series = series;
    }
    if (edit.title !== undefined || edit.position !== undefined || edit.series !== undefined) edits.push(edit);
  }
  return edits;
}

export { chartReferencesEqual, chartSourceReferences, importedChartEdits, importedDrawingModel };
