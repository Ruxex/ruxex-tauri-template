# PivotTables

Create a native Excel PivotTable from a worksheet source range:

```js
const summary = workbook.worksheets.add("Summary");
summary.pivotTables.add({
  sourceRange: "Sales!A1:D25",
  destination: "A1",
  rowFields: ["Region"],
  columnFields: ["Quarter"],
  filterFields: ["Status"],
  valueFields: [{ field: "Revenue", function: "sum", name: "Total Revenue" }],
  layout: "tabular",
});
```

The source range must include one header row and at least one data row. Every field name must match a source header. A field can appear in only one row, column, or filter area. Value fields support `sum`, `count`, `average`, `max`, `min`, `product`, `countNumbers`, `stdDev`, `stdDevP`, `var`, and `varP`.

The XLSX writer saves the native PivotTable definition and source, but does not store cached pivot results. Excel refreshes the PivotTable from the source when the workbook opens. Other spreadsheet applications that do not refresh it may display an empty table, and Excel may prompt the user to save after refresh. Verify the result in Excel when the PivotTable's displayed values matter.

Use `workbook.inspect({ kind: "pivotTable", sheetName: "Summary" })` to inspect imported PivotTable names, display ranges, source information, field assignments, aggregations, and refresh state. Imported definitions, cache records, and relationships are preserved when you edit worksheet values or field assignments and export. Use `sheet.pivotTables.getItem(name).setFields({ rowFields, columnFields, filterFields, valueFields })` to change assignments; each axis accepts source field names, and each value item accepts `{ field, function, name? }`. Ruxex sets the cache to refresh when the file opens so the PivotTable can recalculate from changed source data. Keep imported source metadata and worksheet names/order unchanged for export.
