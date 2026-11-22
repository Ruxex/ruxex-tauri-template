# Native What-If Data Tables

Use a native one-variable data table when a sensitivity varies one model input
and a two-variable table when it varies two inputs. Create the table on the same
worksheet as its input cells. Result cells are calculated only when you call
`workbook.recalculate()`; ordinary edits leave their cached results unchanged.

## One variable: row-oriented

Put each output formula down the first column below the input-value row. Put the
scenario values across that row. Every output formula must refer to the selected
input cell.

```js
sheet.getRange("A4:A5").formulas = [["=B1*2"], ["=B1+10"]];
sheet.getRange("B3:D3").values = [[1, 2, 3]];
sheet.dataTables.add("A3:D5", { rowInput: "B1" });
const calculation = workbook.recalculate();
```

`rowInput` is substituted with each value across the top row. Multiple output
formulas can share the same input and produce separate result rows.

## One variable: column-oriented

Put each output formula across the top row to the right of the input column. Put
the scenario values down that first column. Every output formula must refer to
the selected input cell.

```js
sheet.getRange("G3:H3").formulas = [["=B1*3", "=B1+5"]];
sheet.getRange("F4:F6").values = [[1], [2], [3]];
sheet.dataTables.add("F3:H6", { columnInput: "B1" });
```

`columnInput` is substituted with each value down the first column. Multiple
output formulas can share the same input and produce separate result columns.

## Two variables

Put one output formula in the upper-left corner, row scenarios across the top,
and column scenarios down the left.

```js
sheet.getRange("E4").formulas = [["=B5"]];
sheet.getRange("F4:H4").values = [[0.05, 0.1, 0.15]];
sheet.getRange("E5:E7").values = [[0.2], [0.25], [0.3]];
sheet.dataTables.add("E4:H7", { rowInput: "B2", columnInput: "B3" });
```

The top-row values are substituted into `rowInput`; the first-column values
are substituted into `columnInput`. Both inputs must be different single cells
on the worksheet and outside the table range.

## Limits and verification

The selected range includes the formula/input headers. Formula cells must stay
on the formula edge for one-variable tables or in the upper-left cell for a
two-variable table; result cells in the interior cannot contain formulas. The
result grid is limited to 10,000 cells. `recalculate()` returns a `dataTables`
summary with evaluated and unsupported result counts; unsupported results are
cleared rather than displayed as zeros. Scenario inputs are evaluated as
substitutions and do not change the model's input values.

XLSX export writes native OOXML data-table formulas and cached scenario values.
Standard imported one- and two-variable tables appear in
`sheet.dataTables.items`; their input addresses, orientation, range, and cached
results are reconstructed so you can change model inputs, call
`workbook.recalculate()`, and export them again. Malformed or unsupported
native table metadata remains lossy and blocks export.
