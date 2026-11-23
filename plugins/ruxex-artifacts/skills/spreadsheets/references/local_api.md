# Local spreadsheet API

Ruxex exposes one local workbook API. Its support list is available at runtime with `Workbook.capabilities()` and searchable with `workbook.help(query)`. Use the list before selecting a feature; unsupported features are not silently approximated.

## Import source data

```js
import { SpreadsheetFile } from "@ruxex/artifact-tool";

const workbook = await SpreadsheetFile.import("/absolute/path/source.csv");
const sheet = workbook.worksheets.getActiveWorksheet();
const used = sheet.getUsedRange();
```

`SpreadsheetFile.importXlsx(input)` accepts an `.xlsx` path, `FileBlob`, `ArrayBuffer`, or typed byte-array view. Numeric and supported ISO date/time cells use Excel serial values based on the source workbook's 1900 or 1904 date system, which is retained on export. Standard shared-formula groups with valid master formulas are expanded into per-cell A1 formulas, including relative and absolute cell, full-row, and full-column references; malformed shared-formula groups and malformed array-formula metadata remain lossy and block export. Valid legacy array formulas with result ranges up to 100,000 cells retain formula text and cached values across unrelated edits and appear in `formulaInfos`; local recalculation reports them unsupported and preserves cached results without recalculating them, so caches can be stale when precedent cells change. Editing cells in the array range or changing worksheet structure blocks export. Timezone-qualified ISO values and ISO durations are reported as lossy. Byte-based imports retain the source package in memory so supported imported drawings, PivotTables, standard hyperlinks, and standard external workbook link parts can be preserved through export when worksheet names/order remain unchanged. External sources are not resolved, refreshed, or recalculated; external data connections and query tables remain unsupported and block export. `SpreadsheetFile.importCSV(path, { delimiter, sheetName })` accepts CSV/TSV text files. CSV fields remain strings by default, matching the Codex-local workflow; explicitly convert intended numeric/date columns before calculations because number formatting does not convert text. `inferTypes: true` opts into Ruxex numeric/boolean inference while preserving identifier strings with leading zeroes. `SpreadsheetFile.import(path)` also reads `.xlsx` and `.xls`. Legacy `.xls` exposes cell values and dimensions as source data; its formula text, formatting, and embedded objects are not imported. Ruxex exports `.xlsx` only.

For CSV text already in memory, use `Workbook.fromCSV(text, options)` to create a workbook, or `workbook.fromCSV(text, options)` to populate an empty workbook. The instance method returns the same workbook and rejects a workbook that already has worksheets; it does not append data to an existing sheet.

## Range operations

Ranges support `values`, `formulas`, `formulasR1C1`, `displayFormulas`, `formulaInfos`, `write`, `writeValues`, `format`, `setNumberFormat(formatString)`, `dataValidation`, `conditionalFormats.add("cellIs" | "dataBar" | "colorScale" | "iconSet", config)`, `offset`, `resize`, `getCell`, `getRow`, `getColumn`, `getCurrentRegion`, `copyFrom`, `copyTo`, `fillDown`, `fillRight`, `sort({key, ascending, hasHeaders, matchCase, orientation})`, and `clear({applyTo: "contents" | "formats" | "all"})`. Assigning a 1×1 matrix through `range.values` repeats that value across the selected range; `range.formulas` does not broadcast a single formula. For a single merged range, assign a 1×1 matrix to the merged range; only the top-left cell stores the value. Assigning a JavaScript `Date` through `range.values` converts its UTC date/time to an Excel serial using the workbook's 1900 or 1904 date system; date strings are not parsed. Date formulas interpret and return numeric serials using the workbook's 1900 or 1904 date system. Clearing formats from part of a formatted range removes the style only from selected cells and preserves styles outside the selection. `setNumberFormat` applies one format string to the whole range and preserves its other formats. For different formats per cell, set `range.format.numberFormat` to a rectangular matrix of strings matching the range dimensions, for example `[["0"], ["0.00"], ["@"]]`; matrix formats round-trip through XLSX. `getRangeByIndexes(row, column, rowCount, columnCount)` uses zero-based indexes. `range.sort()` stably sorts rows or columns by one zero-based key; `orientation` defaults to `rows`, and `key` selects a column for row sorting or a row for column sorting. `ascending` defaults to true, and `hasHeaders` keeps the first row or column fixed. Text comparison ignores case unless `matchCase: true`. Values, formulas, and direct cell formats move along the sorted axis; relative formula references are translated in both directions. Data validation, conditional formats, and other cell metadata stay at their destination addresses. Ranges containing dynamic-array spills, merged cells, sensitivity tables, or PivotTables are rejected.

`sheet.getUsedRange(valuesOnly)` returns the smallest worksheet range containing used cells. By default it includes cell values, formulas, and direct cell formats. With `valuesOnly: true`, formatting and formula-only cells are ignored; an empty worksheet returns `A1`.
`copyFrom` and `copyTo` with mode `"all"` copy effective cell formatting, including styles inherited from overlapping ranges and per-cell overrides; destination styles are cleared where the source cell has no effective formatting. The `"values"` and `"formulas"` modes leave destination formatting unchanged.

`sheet.autoFilter.apply(range, filters)` applies an Excel worksheet AutoFilter to a range that includes its header row; `sheet.autoFilter.clear()` removes an authored filter. Filter entries use zero-based range-relative column indexes. List filters use `{column, values, includeBlanks}`; custom filters use `{column, operator, value, operator2, value2, logic}` with `equalTo`, `notEqualTo`, `greaterThan`, `greaterThanOrEqualTo`, `lessThan`, `lessThanOrEqualTo`, `beginsWith`, `doesNotBeginWith`, `endsWith`, `doesNotEndWith`, `contains`, or `doesNotContain`; values are strings or numbers. Two conditions can be joined with `and` or `or`. Supported imported worksheet AutoFilters with list and one/two string or numeric custom conditions round-trip with filtered row visibility. Date/group/color/icon filters, sort states, and hidden filter buttons are not exposed; those imports are reported as lossy and block export.

Set `sheet.visibility` to `visible`, `hidden`, or `veryHidden` to control worksheet visibility. All three states import and round-trip through XLSX. An exported workbook must retain at least one visible worksheet.

`sheet.insertRows(index, count)` / `deleteRows(index, count)` and `insertColumns(index, count)` / `deleteColumns(index, count)` use zero-based indexes and a positive count (default 1). They move cell values and formulas, update A1 references in workbook formulas and defined names, and shift basic formats, merges, sizes, freeze panes, tables, AutoFilter ranges, and autofit ranges. Formula references are adjusted structurally even when absolute; ranges expand or shrink across the edit, and references deleted entirely become `#REF!`. These operations are refused on sheets with dynamic arrays, sensitivity tables, PivotTables, charts, images, shapes, sparklines, notes, threaded comments, data validation, or conditional formatting. Column edits on AutoFilter sheets and workbook-scoped defined names with unqualified cell references are also refused. An insertion that would push populated cells beyond the worksheet row or column limit is rejected before changing the workbook.

`range.merge()` merges a range into one cell; `range.merge(true)` merges each row separately. `range.unmerge()` removes merged cells intersecting the range. `sheet.mergeCells(range)` and `sheet.unmergeCells(range)` are worksheet-level aliases. Merge ranges cannot overlap; invalid overlapping merges are rejected without partially applying a row-wise merge.

`displayFormulas` returns a formula matrix; dynamic spill children display an anchor reference such as `=A1#`, and sensitivity-table result cells display `=TABLE(rowInput,columnInput)`. `formulaInfos` returns the same matrix shape with `null` for ordinary value cells and metadata objects for formula, dynamic-array anchor, spill child, and sensitivity-table result cells. Objects include their formula text, anchor cell and range; sensitivity output metadata also includes the output formula and input cells.

`sheet.sparklines` is an alias for `sheet.sparklineGroups`. `sheet.conditionalFormattings` exposes all worksheet rules through `items` and supports `deleteAll()`/`clear()`; add rules to a specific range with `range.conditionalFormats.add(...)`.

Create workbook-scoped or worksheet-scoped defined names with `workbook.names.add(name, refersTo, {scope})`; omit `scope` for a workbook name. `refersTo` is an Excel formula such as `=0.08` or `=Data!$A$1:$A$10`. Read them with `workbook.names.items` / `getItem()` or `workbook.inspect({kind: "definedName"})`. Defined names round-trip through XLSX and resolve in formulas, with worksheet scope taking precedence over workbook scope. Relative-reference names are not supported. Built-in Excel names and names carrying hidden/comment metadata are reported as lossy and block export.

Use `writeValues(matrix)` or `write(matrix)` to write a rectangular matrix from the range's top-left cell; the destination grows to fit the matrix. `write({values: matrix})` is equivalent. Write a formula matrix with `write({formulas: matrix})`; formula strings use A1 notation. The methods return the expanded destination range:

```js
const cells = sheet.getRange("B2").writeValues([["Name", "Count"], ["Ada", 3]]);
sheet.getRange("D2").write({ formulas: [["=C2+1"]] });
```

Formatting supports font name (`font.name`) or the equivalent Ruxex `font.family`, bold/italic, font size and color, fill, horizontal/vertical alignment, wrapping, number format, and borders. Both font keys read and write the same family and survive XLSX round trips. Borders accept per-edge `top`, `bottom`, `left`, `right`, `insideHorizontal`, and `insideVertical` settings with `none`, `thin`, `medium`, `dashed`, `dotted`, `thick`, `double`, `hair`, and the documented dash variants. Standard numeric Excel border weights are accepted per edge: `1` hairline, `2` thin, `-4138` medium, and `4` thick. Medium dashed, dash-dot, and dash-dot-dot combinations map to their OOXML styles; unsupported style/weight combinations are rejected. A range can also use `preset: "none" | "outside" | "inside" | "all" | "doubleBottom"` with an optional shared `style` and color; the default style is `thin`. Colors use `#RRGGBB`:

```js
sheet.getRange("A1:B2").format = {
  borders: { top: { style: "thin", color: "#123456" }, bottom: { style: "double" } },
};
sheet.getRange("A1:B10").format.borders = { preset: "all", style: "thin", color: "#D9D9D9" };
```

Set row heights in points (maximum 409) or pixels, and column widths in Excel width units or pixels. Pixel conversion uses an approximate default-font mapping; Excel may round the saved width. Request approximate column sizing from cell contents with `sheet.autofitColumns()`:

```js
sheet.getRange("A1:H1").format = { rowHeight: 30 };
sheet.getRange("A1:H1").format.rowHeightPx = 40;
sheet.getRange("A:A").format.columnWidthPx = 140;
sheet.autofitColumns();
sheet.getRange("B2:D20").format.autofitColumns();
```

Autofit is calculated during export and stores the resulting widths in the workbook; it does not recalculate in Excel after cell edits.
`range.format.autofitRows()` stores approximate heights for the selected rows based on explicit line breaks, column widths, and wrapping. It does not perform Excel's full font-metric layout calculation.
`range.format.autofitColumns()` fits the selected columns using values in that range; `sheet.autofitColumns()` fits columns across the used sheet. Both use approximate font metrics.

## Worksheet view

Freeze rows or columns with zero-based counts. The settings are saved in XLSX and restored when the file is imported:

```js
sheet.freezePanes.freezeRows(1);
sheet.freezePanes.freezeColumns(1); // keeps the first row frozen too
sheet.showGridLines = false;
```

Use `sheet.freezePanes.freezeAt(rows, columns)` to set both counts at once, `sheet.freezePanes.position` to inspect them, and `sheet.freezePanes.unfreeze()` to clear them. `showGridLines` (Codex spelling) and the existing `showGridlines` alias must be booleans; both read and write the same setting. Set `sheet.tabColor` to an RGB color such as `"#1A2B3C"`, or to `null` to clear it; the getter returns a color object with an `rgb` property. Set `range.rowHidden` or `range.columnHidden` to a boolean to hide or show every intersecting row or column; mixed states read as `null`. These states round-trip through XLSX. Theme-based tab colors and print-gridline controls are not exposed.

## Charts

Charts accept either an explicit Ruxex configuration or Codex-style range bindings: `sheet.charts.add("line", sheet.getRange("A1:C12"))`. The first column supplies categories and the remaining columns supply series; matching single-column ranges from the same worksheet can also be passed as an array. `chart.categories` reads the category values from its first series; use `chart.series.items` to inspect each series' source formulas. Bubble bindings use X/Y/size columns in triplets or three matching single-column ranges per series. Use `chart.setData(rangeOrRanges)`, `chart.setPosition("J4", "Q20")`, `chart.title = "Sales"` or `chart.title.text = "Sales"`, `chart.xAxis.title.text = "Month"`, `chart.yAxis.title.text = "Revenue"`, `chart.titleTextStyle.typeface = "Arial"`, `chart.hasLegend = false` or `chart.legend = {position: "top", textStyle: {typeface: "Arial", fontSize: 10}}`, and `sheet.charts.deleteAll()` to rebind, place, style, or remove authored charts. Retrieve a chart by default name with `sheet.charts.getItemOrNullObject("Chart 1")`; check its `isNullObject` flag before use. Bubble series require matching X, Y, and size ranges. Supported types include `stock`, which requires three series in high/low/close order or four in open/high/low/close order, sharing one category range; volume variants are unavailable. Each series can set `fill` and `line`; Codex-compatible line options are `chart.series.items[0].line = {fill: "#123456", width: 2, style: "dashed"}`. Line width ranges from 0.25 to 1584 points in 0.25-point steps. `style` accepts `solid` or `dashed`; `color` is an alias for `fill`, and `dashType` supports `solid`, `roundDot`, `squareDot`, `dash`, `dashDot`, `longDash`, `longDashDot`, and `longDashDotDot`. Title, axis, and legend text styles support typeface, font size in pixels, RGB color, bold, and italic. Axis number formats use `numberFormatCode` with `numberFormatSourceLinked = false`; `xAxis.tickLabelInterval` sets category label spacing. Set value-axis bounds and interval with `chart.yAxis = {minimumScale: 0, maximumScale: 150, majorUnit: 25}`; bounds must be finite and minimum must be less than maximum, while the major unit must be positive. These settings are not available on the category axis. Configure labels with `chart.dataLabels = {showValue: true, position: "outsideEnd", numberFormatCode: "$#,##0"}`; category and series names are also available, percentages are limited to pie/doughnut charts, and separators support comma, semicolon, period, space, or newline. Imported charts expose detected type, cell-anchor position, title, and series names/source formulas for inspection. Unchanged drawings pass through unrelated edits. Imported two-cell chart titles and positions can be edited while preserving native styles; editing chart series, source formulas, referenced values/formulas, or other chart settings remains unsupported and blocks export to avoid stale chart caches.

## Images

Add PNG or JPEG content with a zero-based cell anchor, pixel offsets, and pixel dimensions:

```js
sheet.images.add({
  dataUrl: "data:image/png;base64,...",
  anchor: {
    from: { row: 1, col: 2, rowOffsetPx: 5, colOffsetPx: 7 },
    extent: { widthPx: 160, heightPx: 120 },
  },
});
```

Offsets default to zero and must be non-negative integer pixels. Standard one- or two-cell-anchor PNG/JPEG images with integer-pixel geometry can be imported, edited alongside cells, and exported with their content, position, and dimensions preserved. Unsupported image formats, non-pixel-aligned geometry, crop or other drawing geometry, and extra drawing objects are reported as lossy and block export.

## Shapes

Create native preset shapes with pixel-sized anchors, solid fill and line formatting:

```js
sheet.shapes.add({
  geometry: "rect",
  anchor: { from: { row: 2, col: 3 }, extent: { widthPx: 260, heightPx: 140 } },
  fill: "#156082",
  line: { style: "dashed", fill: "#0F9ED5", width: 1 },
  text: "Quarterly summary", altText: "Summary shape",
});
```

`geometry` accepts supported DrawingML preset geometry names (for example `rect`, `ellipse`, `roundRect`, `triangle`, and `star5`); custom paths are not supported. `anchor.from` uses zero-based row/column and optional pixel offsets; `anchor.extent` uses pixels. Hex and Office theme colors are supported for fills and lines. Line styles include `solid`, `dashed`, `dotted`, `dashDot`, and `longDash`. The older textbox form with a cell address and width/height remains supported. Standard anchored PNG/JPEG images can be imported with their content, cell position, and dimensions and remain safe through edits and XLSX export. Imported two-cell charts allow title and anchor-position changes while retaining their original native styling. `chart.setData()` can add, remove, or rebind series that use direct range references, and source-value edits refresh chart caches. Series formatting/settings edits, unsupported reference shapes, and other drawing changes remain guarded. Added series inherit the last existing series' chart XML formatting. Unchanged drawings pass through unrelated cell edits. Unsupported image geometry, formats, relationships, or other drawing objects are reported as lossy.

Call `sheet.deleteAllDrawings()` to remove every chart, textbox, and embedded image on that worksheet. It leaves cell values, formats, and sparkline groups intact.

## Sparklines

Create a sparkline group when each target cell maps to one row or column of source values:

```js
sheet.sparklineGroups.add({
  type: "line", targetRange: "D2:D4", sourceData: "A2:C4",
  seriesColor: "#2563EB", markers: { high: true, low: true },
  axis: { showAxis: true },
});
```

Supported types are `line`, `column`, and `stacked` (Win/Loss). Target and source dimensions must match by row or column. The group returned by `add()` remains live: changes to `seriesColor`, `axisColor`, the marker flags, or axis settings are retained by the worksheet and used on export. Series, negative, axis, marker, first, last, high, and low colors, marker display options, hidden-data display, line weight, and axis visibility/direction are supported. Imported sparkline editing is not available. Native one-variable row/column and two-variable sensitivity tables are available through `sheet.dataTables.add()`; one-variable tables can include multiple output formulas. See [data table guidance](../features/data_tables.md).

## Data validation

List rules accept inline strings or an Excel source formula. Numeric rules accept `whole`, `decimal`, `date`, `time`, or `textLength` values with a comparison operator. A `custom` rule accepts an Excel formula.

```js
sheet.dataValidations.add({
  range: "B2:B100",
  rule: { type: "list", values: ["Not Started", "In Progress", "Done"] },
});

sheet.getRange("C2:C100").dataValidation = {
  rule: { type: "whole", operator: "between", formula1: 1, formula2: 10 },
};

sheet.dataValidations.add({
  range: "D2:D100",
  rule: { type: "date", operator: "between", formula1: "=DATE(2026,1,1)", formula2: "=DATE(2026,12,31)" },
});

sheet.dataValidations.add({
  range: "E2:E100",
  rule: { type: "custom", formula1: "=COUNTIF($E$2:$E$100,E2)=1" },
});
```

Validation authoring also supports time and text-length rules. Whole-number bounds are signed 32-bit integers; text-length bounds are 0 through 32767.

Add optional input and error dialogs on the validation object. Titles are limited to 32 characters; messages are limited to 255 characters:

```js
sheet.dataValidations.add({
  range: "C2:C100",
  rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 },
  inputTitle: "Enter a score",
  inputMessage: "Choose a whole number from 1 through 5.",
  errorTitle: "Invalid score",
  errorMessage: "The score must be from 1 through 5.",
  errorStyle: "warning", // stop | warning | information
  showInputMessage: true,
  showErrorAlert: true,
  ignoreBlank: false,
  showDropdown: false,
});
```

Supported validation rules round-trip through XLSX import and export, including inline and formula-backed lists, numeric/date/time/text-length/custom rules, dialog text, alert flags, and list dropdown visibility. `showDropdown: false` hides the in-cell arrow while keeping list validation active. Multi-area rules and unsupported types are reported in `workbook.lossyFeatures` and block export.

## Threaded comments

New workbooks can create threaded comments. Standard imported threads retain their original author and replies. Set the current author before creating a new thread or reply; `setSelf` returns the author id. The target must be a single cell range:

```js
const authorId = workbook.comments.setSelf({ displayName: "Ada" });
const thread = workbook.comments.addThread({ cell: sheet.getRange("E2") }, "Check this assumption.");
thread.addReply("Verified.");
thread.resolve(); // thread.reopen() marks it open again
```

`workbook.comments.items` returns cloned thread data with sheet names. Standard imported threads retain their authors, replies, timestamps, and resolved state; use `getThread(id)` to add a reply or resolve/reopen, then export normally. Imported people are exposed through `workbook.comments.people`. Threads using unsupported markup, attributes, or relationship shapes remain lossy and block export. Excel Notes remain a separate feature: `workbook.notes.items` returns cloned plain-text note data with `cell`, `text`, `author`, and `sheetName`; standard VML note shapes round-trip through import, cell edits, and export. Notes with unsupported VML geometry or metadata are reported as lossy and block export.

## Conditional formatting

Cell-value, custom-formula, text, duplicate/unique, blank/error, top/bottom, average, time-period, data-bar, color-scale, and icon-set rules can be imported, inspected through `conditionalFormats.items`, edited, and re-exported for the supported option subset. Differential fill, font, per-side borders, and number formats are supported on rule families that expose `format`. Unsupported visual-rule extensions, differential styles, and `stopIfTrue` rules are reported as lossy and block export. The same `format` object applies to the supported authored rule families:

```js
sheet.getRange("C2:C100").conditionalFormats.add("cellIs", {
  operator: "greaterThanOrEqual",
  formula: 0,
  format: { fill: "#D9EAD3", font: { bold: true, color: "#38761D" } },
});
```

Text-matching rules support `containsText`, `notContainsText`, `beginsWith`, and `endsWith`:

```js
sheet.getRange("A2:A100").conditionalFormats.add("containsText", {
  text: "late",
  format: { fill: "#FCE4D6", font: { color: "#9C0006" } },
});
```

Duplicate/unique, blank/error, top/bottom, and average rules are available with optional fill/font formatting:

```js
sheet.getRange("B2:B100").conditionalFormats.add("duplicateValues", {
  format: { fill: "#FCE4D6" },
});
sheet.getRange("C2:C100").conditionalFormats.add("top10", {
  rank: 5, percent: false, bottom: false,
  format: { font: { bold: true, color: "#38761D" } },
});
sheet.getRange("D2:D100").conditionalFormats.add("aboveAverage", {
  aboveAverage: true, stdDev: 1,
  format: { fill: "#D9EAD3" },
});
```

Top/bottom ranks support 1–1000 items or 1–100 percent. Average rules support above/below and up to three standard deviations, plus inclusive average rules.

Relative date rules support `yesterday`, `today`, `tomorrow`, `last7Days`, `lastWeek`, `thisWeek`, `nextWeek`, `lastMonth`, `thisMonth`, and `nextMonth`:

```js
sheet.getRange("G2:G100").conditionalFormats.add("timePeriod", {
  timePeriod: "thisWeek",
  format: { fill: "#D9EAD3" },
});
```

Colored data bars accept two thresholds and a gradient option; `showValue: false` hides the cell value:

```js
sheet.getRange("D2:D20").conditionalFormats.add("dataBar", {
  color: "#638EC6",
  showValue: false,
  gradient: true,
  thresholds: ["min", { type: "percentile", value: 90 }],
});
```

Imported rules from supported families appear in `conditionalFormats.items` and can be edited. Imported rules from unsupported families or with unsupported styles are reported through `workbook.lossyFeatures` and block export to avoid dropping them.

Formula rules take an Excel expression beginning with `=` and support the same differential format properties:

```js
sheet.getRange("A2:B20").conditionalFormats.addCustom("=$B2>=20", {
  fill: "#D9EAD3",
  font: { bold: true },
});
```

Two- and three-color scales accept explicit colors and matching thresholds. Thresholds can be `"min"`, `"max"`, a number, a percent string, or an object with type `num`, `percent`, or `percentile`:

```js
sheet.getRange("E2:E20").conditionalFormats.add("colorScale", {
  colors: ["#F8696B", "#FFEB84", "#63BE7B"],
  thresholds: ["min", { type: "percentile", value: 50 }, "max"],
});
```

When omitted, thresholds default to the minimum/maximum and midpoint percentile 50 for three-color scales.

Icon sets support Codex's stable named three-, four-, and five-icon families. `showValue: false` hides the value; `reverse: true` reverses icon order. A threshold array can set the boundary rules:

```js
sheet.getRange("F2:F20").conditionalFormats.add("iconSet", {
  iconSet: "3TrafficLights1",
  showValue: false,
  reverse: true,
  thresholds: ["min", { type: "percent", value: 50 }, "max"],
});
```

Some nonstandard icon names, including `3Stars`, `3Triangles`, and `5Boxes`, are not supported because their XLSX serialization is unreliable.

## Tables

`sheet.tables.add(range, hasHeaders, name)` creates a table. The returned table supports `getHeaderRowRange()`, `getDataRows()`, `rows.add(null, values)` to append rows, `style`, `showHeaders`, `showTotals`, `showBandedRows`, `showBandedColumns`, `showFilterButton`, and `delete()`. Choose any built-in `TableStyleLight1`–`TableStyleLight21`, `TableStyleMedium1`–`TableStyleMedium28`, or `TableStyleDark1`–`TableStyleDark11`; the default is `TableStyleMedium2`. Custom table styles are detected on import and block export because their definitions cannot be reconstructed. Table ranges cannot overlap.

`workbook.inspect({kind: "drawing", sheetName})` lists authored charts, images, textboxes, and sparklines with their positions and supported properties. Imported charts include detected type, cell-anchor position, title, and series source formulas; supported imported PNG/JPEG images include their cell anchor and image content in sheet metadata, while inspection omits image payloads. Use `maxResults` to bound the list; `truncated` indicates whether more objects remain. Imported two-cell chart title and position edits preserve the original package; chart source, series, and style edits remain lossy and block export. Unsupported drawing parts are reported as lossy rather than reconstructed for editing or inspection.

`workbook.inspect({kind: "computedStyle", sheetName, range})` returns one entry per cell with direct range formats merged in application order, plus any row height and column width. `maxResults` bounds the result list. Theme and workbook base-style inheritance are not computed.

Use `workbook.inspect({kind: "workbook,sheet,table", tableMaxRows: 6, tableMaxCols: 6, tableMaxCellChars: 80})` for an initial workbook summary. `sheetId` and `sheetName` are accepted as worksheet selectors. Table samples report their full range and dimensions while limiting sample rows, columns, and cell text; `kind: "table"` returns the same table details on its own. Use `include: "id,name"` to project only selected fields from returned records. `maxChars` bounds the serialized JSON response to 128–100,000 characters; when content is trimmed, `truncated: true` is returned.

`workbook.inspect({kind: "region", sheetId, range})` finds populated blocks in the requested range, splitting at rows or columns that are entirely blank. Each result includes its A1 range, dimensions, bounded values/formulas, and a `sampleTruncated` flag. Use `maxRows`, `maxCols`, `maxCellChars`, and `maxResults` to control output; scanning ranges larger than 100,000 cells is rejected.

`workbook.inspect({kind: "thread", sheetId})` lists threaded comments on a worksheet, including their cell, author, text, replies, and resolution state. Inspection IDs use `ws/<encoded sheet name>` and `th/<comment id>`; `workbook.resolve(id)` returns the matching worksheet or comment-thread object, or `null` if it is not found.

## Formula recalculation and inspection

`workbook.help("range.setNumberFormat", {include: "index,examples,notes"})` looks up an indexed local API member. Use `workbook.help("*", {search: "fill|borders|autofit", include: "index,examples,notes", maxChars: 6000})` or a namespace such as `range.*` to search indexed API entries. `workbook.help("fx.PMT", {include: "index,examples,notes"})` returns syntax, examples, and evaluator notes for a locally supported formula as bounded NDJSON. Browse functions by category with `workbook.help("fx.*", {search: "financial", include: "index,examples", maxChars: 4000})`; the category search is a regular expression and supports `financial`, `math-trig`, `statistical`, `lookup-reference`, `logical`, `text`, `date-time`, and `information`. An intent query with a narrow regex also works, such as `workbook.help("cash flow return rate", {search: "IRR|XIRR|NPV|XNPV", include: "index,examples,notes"})`. `maxResults` limits the number of entries and `maxChars` bounds NDJSON. A help entry documents the local surface and does not imply broader Excel calculation or export support; check its status and notes.

Circular cell-reference formulas can be evaluated with opt-in iteration. It is disabled by default. Configure the workbook before recalculating:

```js
workbook.calculation.iteration = {
  enabled: true,
  maxIterations: 100,
  maxChange: 0.001,
};
const result = workbook.recalculate();
// result.iterativeCalculation: { enabled, iterations, maxIterations, maxChange, converged, circularReferences }
```

`maxIterations` must be an integer from 1 through 32767; `maxChange` must be finite and positive. Iteration repeats supported formula evaluation until the largest cell change is at or below `maxChange`, or the iteration limit is reached. Uninitialized cyclic formula cells start at zero; existing cached values seed iteration. Check both `result.iterativeCalculation.converged` and `result.unsupported`; an iteration limit or unsupported formula means the workbook calculation needs review. The setting is written to and restored from the XLSX workbook `calcPr` properties.

An explicit user/template case-capture workflow can use a self-retaining `IF` formula in each output cell, such as `=IF($B$1=C$1,$B$2,C2)`, where `B1` selects a case, `B2` is the active build result, and `C1` labels the case captured in `C2`. This stores a selected result as a snapshot while the active build calculates one case. Show the captured case and a stale-state warning, define initialization and refresh steps, and verify that prior snapshots stay unchanged after switching cases and after XLSX save/reopen. Captured outputs must not feed assumptions or business calculations, and this pattern must not be used as an ordinary live case comparison.

Information functions currently include `ISBLANK`, `ISNUMBER`, `ISTEXT`, `ISLOGICAL`, `ISERROR`, `ISERR`, `ISNA`, and `TYPE`. The error checks inspect errors raised while evaluating their argument; `TYPE` returns Excel type codes for supported scalar values and evaluation errors.

`LOOKUP` supports vector and array forms. Its lookup data must be sorted ascending; it returns the last value less than or equal to the lookup value, or `#N/A` if the lookup value precedes the smallest entry. An unsorted vector is reported as unsupported rather than producing a potentially incorrect match.

`CHOOSE(index, value1, ...)` returns one of up to 254 values or ranges using a 1-based index. Fractional indexes are truncated; an index that does not select a supplied value is reported as unsupported during recalculation.

`ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text])` returns an A1 or R1C1 cell reference string. It supports absolute-reference modes 1 through 4, worksheet row/column limits, and quoted sheet names; in R1C1 mode relative row/column components are bracketed.

`INDIRECT(refText, a1)` resolves in-workbook cell/range text or a defined name. The optional `a1` flag defaults to `true`; when false, relative or absolute R1C1 references resolve from the formula cell. `OFFSET(reference, rows, cols, height, width)` resolves a direct cell, range, or defined-name reference after applying row/column offsets; omitted height/width preserve the source dimensions, and fractional arguments are truncated. Both functions are volatile. `INDIRECT` supports whole-row/whole-column references in A1 text, bounded to the target worksheet's used extent and capped at 100,000 cells per formula; R1C1 whole-axis references remain unsupported. `OFFSET` does not support whole-row/whole-column references. Both functions reject external-workbook and out-of-bounds references; `OFFSET` also rejects invalid dimensions.

`N(value)` returns numbers unchanged, converts TRUE/FALSE to 1/0, returns zero for nonnumeric values, and propagates formula errors. `NA()` produces #N/A. `ISNONTEXT(value)` returns true for blanks, numbers, and logical values, false for text, and false when the argument evaluates to an error.

`FORMULATEXT(reference)` returns formula text from the upper-left cell in an in-workbook cell/range reference; cells without formulas return #N/A. `ISFORMULA(reference)` checks whether that referenced cell contains a formula, including formulas that evaluate to errors. Direct references and defined names that resolve to cell/range references are supported; external references are not.

`SUBTOTAL(function_num, ref1, [ref2], ...)` supports function numbers 1–11 and 101–111 for AVERAGE, COUNT, COUNTA, MAX, MIN, PRODUCT, STDEV.S, STDEV.P, SUM, VAR.S, and VAR.P. Codes 1–11 include manually hidden rows; 101–111 exclude them. Rows removed by an AutoFilter and nested SUBTOTAL formulas are always excluded. Direct cell/range references and defined names are supported; external references are not.

The local evaluator supports the database functions `DAVERAGE`, `DCOUNT`, `DCOUNTA`, `DGET`, `DMAX`, `DMIN`, `DPRODUCT`, `DSTDEV`, `DSTDEVP`, `DSUM`, `DVAR`, and `DVARP`; criteria headers must match database headers, same-row criteria combine with AND, separate rows combine with OR, text criteria without an operator or wildcard match prefixes, formula-based criteria are unsupported, and `DGET` requires exactly one matching record. Engineering functions include `BITAND`, `BITOR`, `BITXOR`, `BITLSHIFT`, `BITRSHIFT`, all binary/octal/hexadecimal conversion pairs with decimal, `DELTA`, and `GESTEP`. Bitwise operands must be integers from 0 through 2^48−1; signed shifts are limited to −53 through 53; base conversions use Excel fixed signed widths and optional padding. Complex-number, Bessel, and unit-conversion functions are unsupported. Statistical analysis includes `BETA.DIST`, `BETA.INV`, `BETADIST`, `BETAINV`, `AVERAGEA`, `MAXA`, `MINA`, `STDEVA`, `STDEVPA`, `VARA`, `VARPA`, `AVEDEV`, `CORREL`/`PEARSON`, `COVARIANCE.P`/`COVARIANCE.S`, `DEVSQ`, `GEOMEAN`, `HARMEAN`, `MODE`/`MODE.SNGL`, `MODE.MULT`, `NORM.DIST`, `NORM.S.DIST`, `NORM.INV`, `NORM.S.INV`, `LOGNORM.DIST`, `LOGNORM.INV` and compatibility aliases `LOGNORMDIST`, `LOGINV` and compatibility aliases `NORMDIST`, `NORMINV`, `NORMSDIST`, `NORMSINV`, `RANK.AVG`, `SLOPE`, `INTERCEPT`, `RSQ`, and `STEYX`. Student t formulas include `T.DIST`, `T.DIST.2T`, `T.DIST.RT`, `T.INV`, `T.INV.2T`, and `T.TEST`, with compatibility aliases `TDIST` and `TINV`; `T.TEST` supports paired, equal-variance, and unequal-variance modes. Beta distribution formulas require positive alpha and beta parameters, support optional lower/upper bounds (default 0 and 1), and use probability range (0, 1] for inverse; `BETA.INV(1,...)` returns the upper bound. Binomial formulas include `BINOM.DIST`, `BINOM.DIST.RANGE`, and `BINOM.INV`, with aliases `BINOMDIST` and `CRITBINOM`; counts and trials truncate to integers, range probabilities are inclusive, and inverse probabilities must be strictly between zero and one. Poisson formulas include `POISSON.DIST` and `POISSON`; x is truncated to a nonnegative integer and mean must be nonnegative. Negative binomial formulas include `NEGBINOM.DIST` and `NEGBINOMDIST`; failures are truncated to nonnegative integers and successes to positive integers. F formulas include `F.DIST`, `F.DIST.RT`, `F.INV`, `F.INV.RT`, and `F.TEST`, with compatibility aliases `FDIST`, `FINV`, and `FTEST`. Chi-square formulas include `CHISQ.DIST`, `CHISQ.DIST.RT`, `CHISQ.INV`, `CHISQ.INV.RT`, and `CHISQ.TEST`, with compatibility aliases `CHIDIST`, `CHIINV`, and `CHITEST`; gamma functions include `GAMMA`, `GAMMA.DIST`, `GAMMA.INV`, `GAMMALN`, `GAMMALN.PRECISE`, `GAMMADIST`, and `GAMMAINV`; exponential functions include `EXPON.DIST` and `EXPONDIST`. Gamma distributions require nonnegative x and positive shape/scale; inverse probability is in [0, 1] with 1 outside the finite supported result; log-gamma requires positive x. Exponential distribution requires nonnegative x and positive lambda. Chi-square degrees of freedom truncate to positive integers up to 10^10, inverse probabilities use [0, 1) on the left tail and (0, 1] on the right tail, and CHISQ.TEST requires matching dimensions, at least two cells, and positive expected values. Both distribution families truncate degrees of freedom to positive safe integers; `F.DIST` requires a Boolean cumulative flag, F-distribution x values must be nonnegative, and inverse functions use finite probability intervals. `F.TEST` ignores nonnumeric array values and requires two numeric values with nonzero sample variance in each sample. Paired arrays must have the same length; nonnumeric pairs are ignored, and regression needs enough numeric pairs with nonconstant x values. `MODE`/`MODE.SNGL` return the first mode, `MODE.MULT` spills tied modes vertically (or #N/A when no value repeats), and `RANK.AVG` averages tied ranks. A-family aggregate functions count logical values as 1/0 and text in arrays/ranges as zero, ignore blanks, and require at least two values for sample variance/deviation. Math and combinatorics include `GCD`, `LCM`, `FACT`, `FACTDOUBLE`, `COMBIN`, `COMBINA`, `PERMUT`, and `PERMUTATIONA`; numeric arguments are truncated to integers, GCD inputs and LCM results are bounded below 2^53, and overflow results are reported unsupported. Date/time formulas include `DATEDIF`, `DAYS360`, `YEARFRAC`, `NETWORKDAYS`/`NETWORKDAYS.INTL`, and `WORKDAY`/`WORKDAY.INTL`; the international business-day functions accept Excel weekend codes or seven-character masks and holiday ranges. `DATEVALUE` parses ISO, year-first numeric, and English month-name text; locale-specific date ordering is not inferred. `TIMEVALUE` accepts 24-hour and AM/PM clock text. Excel documents known limitations for `DATEDIF` unit `MD` and possible US 30/360 `YEARFRAC` results when the start date is the last day of February. It supports `LAMBDA` through `BYROW`, `BYCOL`, `MAP`, `REDUCE`, `SCAN`, `MAKEARRAY`, `GROUPBY`, and `PIVOTBY`; `MAP` requires matching array dimensions, `REDUCE` returns a scalar accumulator and can use the first array value when the initial value is omitted, `SCAN` spills row-major accumulator values, and `MAKEARRAY` passes one-based row and column indexes. These functions return scalar lambda results and handle arrays of up to 100,000 cells; `_xlfn.`/`_xlfn._xlws.` function prefixes and `_xlpm.` parameter prefixes are accepted. `GROUPBY` supports rectangular group/value matrices, scalar aggregation names or one-parameter LAMBDAs, optional header modes, Boolean row filtering, sorting, and grand totals; multi-aggregation vectors, hierarchical subtotals, table field relationships are unsupported. `PIVOTBY` supports two-axis grouping with scalar aggregators or one-parameter LAMBDAs, Boolean filters, sorting, and grand totals. Hierarchical subtotals, aggregation vectors, `relative_to`, and value-based multi-key sorts remain unsupported. Spilled dynamic arrays include `SEQUENCE`, `UNIQUE`, `FILTER`, `SORT`, `TRANSPOSE`, `TAKE`, `DROP`, `CHOOSECOLS`, `CHOOSEROWS`, `VSTACK`, `HSTACK`, and `TEXTSPLIT`; `TRANSPOSE` swaps orientation, `TAKE`/`DROP` select or remove rows and columns from either end, and `CHOOSECOLS`/`CHOOSEROWS` select indexes in the requested order (including negative indexes from the end). Empty-array `TAKE`/`DROP` outcomes and out-of-range selection indexes are reported unsupported. `TEXTSPLIT` also accepts ranges or inline array constants as delimiter arrays and explicit padding; inline constants support numeric, text, and logical values in rectangular arrays up to 100,000 cells; empty entries, error constants, and ragged shapes are unsupported. Its default #N/A padding for jagged rows is unsupported. It also covers common arithmetic, percentages, logarithmic/exponential and trigonometric math, aggregates including `COUNTBLANK`, `LARGE`, `SMALL`, `PERCENTILE.INC`, `PERCENTILE.EXC`, `QUARTILE.INC`, `QUARTILE.EXC`, `STDEV`, `STDEV.S`, `STDEV.P`, `STDEVP`, `VAR`, `VAR.S`, `VAR.P`, and `VARP`, logical, text, date/time (`TODAY`, `NOW`, `EDATE`, `EOMONTH`, `WEEKDAY`, `DATEDIF`, `DAYS360`, `YEARFRAC`, `NETWORKDAYS`/`NETWORKDAYS.INTL`, `WORKDAY`/`WORKDAY.INTL`, `DATEVALUE`, `TIMEVALUE`), financial (`NPV`, `XNPV`, `IRR`, `XIRR`, `MIRR`, `NPER`, `RRI`, `IPMT`, `PPMT`, `PMT`, `RATE`, `FV`, `PV`), conditional aggregate (`COUNTIF`, `SUMIF`, `AVERAGEIF`, `SUMIFS`, `COUNTIFS`, `AVERAGEIFS`, `MINIFS`, `MAXIFS`, `IFS`, `RANK.EQ`), logical `LET` bindings, lookup (`INDEX`, `MATCH`, `XMATCH`, `HLOOKUP`, `LOOKUP`, `VLOOKUP`, `XLOOKUP`, `SUMPRODUCT`, `IFERROR`, `IFNA`, `CONCATENATE`, `TEXT`, `TEXTJOIN`, `FIND`, `SEARCH`, `SUBSTITUTE`, and cross-sheet reference formulas. `TODAY()` and `NOW()` use the host's local date/time and are recalculated when the workbook recalculates. `TEXT(value, format_text)` supports common numeric, currency, percentage, and date/time patterns; unsupported format codes are reported as unsupported formulas. Common table structured references include `Sales[Revenue]`, header/data/totals/all selectors, and current-row `[@Qty]`; escaped `[` and `]`, `#`, `@`, apostrophe, and comma column names are supported; broader structured-reference forms remain unsupported. Formula matrices are also available in R1C1 notation through `range.formulasR1C1`; relative references are interpreted from each cell in the range. The `&` operator concatenates text. Text comparisons are case-insensitive. Conditional functions and `XLOOKUP` support `*` and `?` wildcards; `IFERROR` handles evaluator errors and `IFNA` handles lookup-not-found results. `XMATCH` and `XLOOKUP` binary search modes `2` and `-2` require ascending/descending sorted lookup arrays; XMATCH also supports exact, next-smaller, next-larger, wildcard, and reverse linear search modes; unsorted arrays and wildcard matching in binary mode are rejected. Ordinary value, formula, clear, and copy edits recalculate dependent formulas before returning. Check the `evaluated` and `unsupported` counts from `workbook.recalculate()` before final verification. Sensitivity data tables are not recalculated by ordinary edits; call `workbook.recalculate()` after creating or changing one. Unsupported formulas stay in the workbook and their imported cached values are retained. One-variable row-oriented, one-variable column-oriented, and two-variable sensitivity tables are created with `sheet.dataTables.add()`; for example, `{rowInput: "B1"}` or `{columnInput: "B1"}` creates a one-variable table, while `{rowInput: "B2", columnInput: "B3"}` creates a two-variable table. One-variable tables can include multiple formulas along the formula edge. Ordinary edits do not recalculate data tables, so call `workbook.recalculate()` after creating or changing one. Tables are serialized as native Excel data tables. Standard imported one- and two-variable tables expose their range, orientation, and input addresses through `sheet.dataTables.items` and can be recalculated and exported again. Malformed data-table metadata remains lossy and blocks export. Tables are limited to 10,000 result cells. `sheet.pivotTables.add({sourceRange: "Sales!A1:D25", destination: "A1", rowFields: ["Region"], valueFields: [{field: "Revenue", function: "sum"}]})` creates a native PivotTable with row, column, filter, and value fields. Supported aggregations are `sum`, `count`, `average`, `max`, `min`, `product`, `countNumbers`, `stdDev`, `stdDevP`, `var`, and `varP`. The underlying writer omits cached pivot data and sets the table to refresh on open; Excel rebuilds it from the source data, but apps that do not refresh it may show an empty table. Imported PivotTables can be inspected with `workbook.inspect({kind: "pivotTable"})`. Their definitions, cache records, and relationships are preserved through field assignments and worksheet value edits, with refresh requested on open. Use `sheet.pivotTables.getItem(name).setFields({rowFields, columnFields, filterFields, valueFields})` for imported field assignments; imported source metadata and worksheet names/order must remain unchanged. `workbook.inspect({kind: "range", sheetName, range})` returns bounded cell values and formula text. `kind: "computedStyle"` combines supported imported base styles with direct cell formats, row heights, and column widths; conditional formatting and table styles are not evaluated. Use `kind: "formula"` to locate formulas and `kind: "match"` with `searchTerm` and optional `options.useRegex` to scan cell values/formulas. Cell scans are limited to 100,000 cells per sheet and 1,000 results. `workbook.trace("Sheet1!C4")` recursively lists bounded cell dependencies, including defined-name references and supported table structured references; external links and broader table-reference forms are not resolved.

`SLN`, `SYD`, `DB`, `DDB`, and `VDB` calculate straight-line, sum-of-years digits, fixed declining-balance, double declining-balance, and variable declining-balance depreciation. VDB supports fractional periods and optional switching to straight line; DB month values are integers from 1 through 12. Cost and salvage must be nonnegative with cost at least salvage, and useful life must be positive. `CUMIPMT(rate, nper, pv, start_period, end_period, type)` and `CUMPRINC(...)` sum interest or principal for an inclusive interval using closed-form calculations; `nper` and period endpoints must be safe integers. Rate, nper, and pv must be positive, the interval must stay within nper, and type must be 0 or 1. `IRR(values, [guess])` supports the Excel 10% default guess and 20-iteration limit. `MIRR(values, finance_rate, reinvest_rate)` uses separate rates greater than -100%. `NPER(rate, pmt, pv, [fv], [type])` defaults the optional arguments to zero and accepts payment timing 0 or 1; `RRI(nper, pv, fv)` requires positive periods and a positive future-to-present ratio. `IPMT(rate, per, nper, pv, [fv], [type])` and `PPMT(rate, per, nper, pv, [fv], [type])` split a periodic payment into interest and principal for an integer period in `1..nper`; omitted `fv` and `type` default to zero. `XIRR(values, dates, [guess])` and `XNPV(rate, values, dates)` use actual date serials and a 365-day basis; XIRR uses a 10% default guess and at most 100 iterations. IRR, XIRR, MIRR, and XNPV require positive and negative cash flows; the dated functions require equal-length numeric arrays with valid dates no earlier than the first date. Non-convergent IRR/XIRR calculations are reported as unsupported.

## Render previews

```js
const preview = await workbook.render({ sheetName: "Summary", autoCrop: "all", scale: 1, format: "png" });
```

This uses the shared bundled LibreOffice and Poppler tools and returns a PNG `Blob`. `format` may be omitted or set to `"png"`; other formats are rejected. Pass `range: "B2:E12"` to render up to 100,000 selected cells with direct formatting; the temporary preview copy does not modify the workbook and omits formula text, tables, conditional formatting, charts, images, shapes, and sparklines. `autoCrop: "all"` fits the full selected worksheet onto one custom-sized page; without either option, only the first printed page is returned. General print-area and pagination settings are not exposed.

## Fidelity

Ruxex imports cell values, formula text, supported cell styles, worksheet metadata, and supported data validations through its local engine. The supported style subset includes font family/style/color/size, solid RGB fills, horizontal/vertical alignment, wrapping, number formats, and four-side borders; computed-style inspection combines supported base-style inheritance with direct overrides, but does not evaluate conditional formatting or table styles. Standard external and location-based worksheet hyperlinks and standard external workbook link package parts are preserved through unrelated cell edits when worksheet names/order stay fixed; row/column structure edits make links lossy when they can leave references stale. External workbook source files are not resolved, refreshed, or recalculated. External data connections and query tables remain unsupported. Imported workbooks expose `workbook.lossyFeatures`, a cloned list of detected OOXML features that the model cannot reconstruct or safely preserve after the current edits. `SpreadsheetFile.exportXlsx(workbook)` throws `lossy_export_refused` before creating an output when that list is non-empty; the error details include the feature ids and package part names. This protects unsupported styles, validations, conditional formatting, drawings, PivotTables, comments, hyperlinks affected by structural changes, unsupported worksheet visibility states, print settings, macros and other detected unsupported parts from silent loss. Read-only inspection remains available. New workbooks and imported files with no detected fidelity gaps can still be exported. The detector covers known parts and patterns and cannot guarantee compatibility with every vendor extension.
