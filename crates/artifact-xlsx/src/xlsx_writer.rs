use super::*;

#[path = "xlsx_conditional_formats.rs"]
mod xlsx_conditional_formats;
#[path = "xlsx_data_validations.rs"]
mod xlsx_data_validations;
pub(super) use xlsx_conditional_formats::*;
pub(super) use xlsx_data_validations::*;

pub(super) fn write_sparkline_group(
    worksheet: &mut Worksheet,
    sheet_name: &str,
    input: &SparklineInput,
) -> Result<(), ArtifactError> {
    let target = parse_a1_range(&input.target_range)?;
    let source = parse_a1_range(&input.source_data)?;
    let target_rows = target.last_row - target.first_row + 1;
    let target_columns = target.last_col - target.first_col + 1;
    let source_rows = source.last_row - source.first_row + 1;
    let source_columns = source.last_col - source.first_col + 1;
    let is_vertical = target_columns == 1 && target_rows > 1 && source_rows == target_rows;
    let is_horizontal = target_rows == 1 && target_columns > 1 && source_columns == target_columns;
    let is_single =
        target_rows == 1 && target_columns == 1 && (source_rows == 1 || source_columns == 1);
    if !(is_vertical || is_horizontal || is_single) {
        return Err(ArtifactError::new(
            "invalid_sparkline",
            "target and source ranges must be a single sparkline or matching one-dimensional group",
        ));
    }
    let sparkline_type = match input.sparkline_type.as_str() {
        "line" => SparklineType::Line,
        "column" => SparklineType::Column,
        "stacked" => SparklineType::WinLose,
        _ => {
            return Err(ArtifactError::new(
                "invalid_sparkline",
                "supported types are line, column, and stacked",
            ));
        }
    };
    if input
        .line_weight
        .is_some_and(|weight| !weight.is_finite() || !(0.25..=6.0).contains(&weight))
    {
        return Err(ArtifactError::new(
            "invalid_sparkline",
            "lineWeight must be from 0.25 through 6 points",
        ));
    }
    let count = if is_vertical {
        target_rows as usize
    } else if is_horizontal {
        target_columns as usize
    } else {
        1
    };
    for offset in 0..count {
        let row_offset = offset as u32;
        let column_offset = offset as u16;
        let (
            target_row,
            target_column,
            first_source_row,
            first_source_column,
            last_source_row,
            last_source_column,
        ) = if is_vertical {
            (
                target.first_row + row_offset,
                target.first_col,
                source.first_row + row_offset,
                source.first_col,
                source.first_row + row_offset,
                source.last_col,
            )
        } else if is_horizontal {
            (
                target.first_row,
                target.first_col + column_offset,
                source.first_row,
                source.first_col + column_offset,
                source.last_row,
                source.first_col + column_offset,
            )
        } else {
            (
                target.first_row,
                target.first_col,
                source.first_row,
                source.first_col,
                source.last_row,
                source.last_col,
            )
        };
        let mut sparkline = Sparkline::new()
            .set_range((
                sheet_name,
                first_source_row,
                first_source_column,
                last_source_row,
                last_source_column,
            ))
            .set_type(sparkline_type);
        if let Some(color) = &input.series_color {
            sparkline = sparkline.set_sparkline_color(parse_color(color)?);
        }
        if let Some(color) = &input.negative_color {
            sparkline = sparkline.set_negative_points_color(parse_color(color)?);
        }
        if let Some(color) = &input.markers_color {
            sparkline = sparkline.set_markers_color(parse_color(color)?);
        }
        if let Some(color) = &input.first_marker_color {
            sparkline = sparkline.set_first_point_color(parse_color(color)?);
        }
        if let Some(color) = &input.last_marker_color {
            sparkline = sparkline.set_last_point_color(parse_color(color)?);
        }
        if let Some(color) = &input.high_marker_color {
            sparkline = sparkline.set_high_point_color(parse_color(color)?);
        }
        if let Some(color) = &input.low_marker_color {
            sparkline = sparkline.set_low_point_color(parse_color(color)?);
        }
        if let Some(display_hidden) = input.display_hidden {
            sparkline = sparkline.show_hidden_data(display_hidden);
        }
        if let Some(weight) = input.line_weight {
            sparkline = sparkline.set_line_weight(weight);
        }
        let markers = input.markers.as_ref();
        sparkline = sparkline
            .show_markers(markers.and_then(|value| value.show).unwrap_or(false))
            .show_high_point(markers.and_then(|value| value.high).unwrap_or(false))
            .show_low_point(markers.and_then(|value| value.low).unwrap_or(false))
            .show_first_point(markers.and_then(|value| value.first).unwrap_or(false))
            .show_last_point(markers.and_then(|value| value.last).unwrap_or(false))
            .show_negative_points(markers.and_then(|value| value.negative).unwrap_or(false));
        if let Some(axis) = &input.axis {
            if let Some(show_axis) = axis.show_axis {
                sparkline = sparkline.show_axis(show_axis);
            }
            if let Some(right_to_left) = axis.right_to_left {
                sparkline = sparkline.set_right_to_left(right_to_left);
            }
        }
        worksheet
            .add_sparkline(target_row, target_column, &sparkline)
            .map_err(|error| ArtifactError::new("invalid_sparkline", error.to_string()))?;
    }
    Ok(())
}

pub(super) fn write_image(
    worksheet: &mut rust_xlsxwriter::Worksheet,
    input: &Value,
) -> Result<(), ArtifactError> {
    let data_url = input
        .get("dataUrl")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_image",
                "image data URL is required for XLSX export",
            )
        })?;
    let (header, encoded) = data_url
        .split_once(',')
        .ok_or_else(|| ArtifactError::new("invalid_image", "image data URL is malformed"))?;
    if !header.eq_ignore_ascii_case("data:image/png;base64")
        && !header.eq_ignore_ascii_case("data:image/jpeg;base64")
        && !header.eq_ignore_ascii_case("data:image/jpg;base64")
    {
        return Err(ArtifactError::new(
            "invalid_image",
            "only PNG and JPEG images are supported",
        ));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| ArtifactError::new("invalid_image", error.to_string()))?;
    let anchor = input
        .get("anchor")
        .and_then(Value::as_object)
        .ok_or_else(|| ArtifactError::new("invalid_image", "image anchor is required"))?;
    let from = anchor
        .get("from")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            ArtifactError::new("invalid_image", "image anchor from position is required")
        })?;
    let extent = anchor
        .get("extent")
        .and_then(Value::as_object)
        .ok_or_else(|| ArtifactError::new("invalid_image", "image anchor extent is required"))?;
    let row = from
        .get("row")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .ok_or_else(|| {
            ArtifactError::new("invalid_image", "image row must be a non-negative integer")
        })?;
    let column = from
        .get("col")
        .and_then(Value::as_u64)
        .and_then(|value| u16::try_from(value).ok())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_image",
                "image column must be a non-negative integer",
            )
        })?;
    let width = extent
        .get("widthPx")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| {
            ArtifactError::new("invalid_image", "image width must be a positive integer")
        })?;
    let height = extent
        .get("heightPx")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| {
            ArtifactError::new("invalid_image", "image height must be a positive integer")
        })?;
    let offset = |key: &str| -> Result<u32, ArtifactError> {
        match from.get(key) {
            None => Ok(0),
            Some(value) => value
                .as_u64()
                .and_then(|value| u32::try_from(value).ok())
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_image",
                        format!("image {key} must be a non-negative integer"),
                    )
                }),
        }
    };
    let row_offset = offset("rowOffsetPx")?;
    let column_offset = offset("colOffsetPx")?;
    let image = Image::new_from_buffer(&bytes)
        .map_err(|error| ArtifactError::new("invalid_image", error.to_string()))?
        .set_width(width)
        .set_height(height);
    worksheet
        .insert_image_with_offset(row, column, &image, column_offset, row_offset)
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
}

pub(super) fn write_note(
    worksheet: &mut rust_xlsxwriter::Worksheet,
    input: &Value,
) -> Result<(), ArtifactError> {
    let address = input
        .get("cell")
        .and_then(Value::as_str)
        .ok_or_else(|| ArtifactError::new("invalid_note", "note cell address is required"))?;
    let range = parse_a1_range(address)?;
    if range.first_row != range.last_row || range.first_col != range.last_col {
        return Err(ArtifactError::new(
            "invalid_note",
            "note target must be a single cell",
        ));
    }
    let text = input
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| ArtifactError::new("invalid_note", "note text is required"))?;
    let author = input
        .get("author")
        .and_then(Value::as_str)
        .unwrap_or("Author");
    let note = Note::new(text).set_author(author);
    worksheet
        .insert_note(range.first_row, range.first_col, &note)
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
}

pub fn create_xlsx(input_path: &str, output_path: &str) -> Result<Value, ArtifactError> {
    let input = fs::read_to_string(input_path).map_err(|error| {
        ArtifactError::new(
            "input_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let workbook_input: WorkbookInput = serde_json::from_str(&input)
        .map_err(|error| ArtifactError::new("invalid_json", error.to_string()))?;
    if let Some(calculation) = &workbook_input.calculation {
        let iteration = &calculation.iteration;
        if iteration.max_iterations == 0
            || iteration.max_iterations > 32_767
            || !iteration.max_change.is_finite()
            || iteration.max_change <= 0.0
        {
            return Err(ArtifactError::new(
                "invalid_calculation_settings",
                "iteration limits must use 1-32767 iterations and a finite positive maximum change",
            ));
        }
    }
    if workbook_input.sheets.is_empty() {
        return Err(ArtifactError::new(
            "invalid_workbook",
            "at least one sheet is required",
        ));
    }
    if !workbook_input
        .sheets
        .iter()
        .all(|sheet| ["visible", "hidden", "veryHidden"].contains(&sheet.visibility.as_str()))
    {
        return Err(ArtifactError::new(
            "invalid_sheet_visibility",
            "worksheet visibility must be visible, hidden, or veryHidden",
        ));
    }
    if !workbook_input
        .sheets
        .iter()
        .any(|sheet| sheet.visibility == "visible")
    {
        return Err(ArtifactError::new(
            "invalid_sheet_visibility",
            "at least one worksheet must remain visible",
        ));
    }

    let mut workbook = Workbook::new();
    let mut sheet_summaries = Vec::with_capacity(workbook_input.sheets.len());
    let mut sheet_names = std::collections::HashSet::new();
    let mut formula_total = 0usize;
    let mut formula_evaluated = 0usize;
    let mut formula_unsupported = 0usize;
    let mut merge_total = 0usize;
    let mut table_total = 0usize;
    let mut pivot_table_total = 0usize;
    let mut chart_total = 0usize;
    let mut bubble_chart_patches = Vec::<(usize, String, Vec<String>)>::new();
    let mut array_formula_patches = Vec::<xlsx_formula_arrays::FormulaArrayPatch>::new();
    let mut array_formula_group_patches = Vec::<xlsx_formula_arrays::ArrayFormulaGroupPatch>::new();
    let mut sparkline_axis_color_patches = Vec::<(usize, String, String)>::new();
    let mut shape_geometry_patches = Vec::<(usize, Vec<(String, u32, u32)>)>::new();
    let mut data_table_total = 0usize;
    let mut native_data_tables = Vec::new();
    for sheet_input in &workbook_input.sheets {
        if sheet_input.name.is_empty() || sheet_input.name.chars().count() > 31 {
            return Err(ArtifactError::new(
                "invalid_sheet_name",
                format!("sheet name must be 1-31 characters: {}", sheet_input.name),
            ));
        }
        if !sheet_names.insert(sheet_input.name.clone()) {
            return Err(ArtifactError::new(
                "duplicate_sheet_name",
                format!("duplicate sheet name: {}", sheet_input.name),
            ));
        }

        let worksheet = workbook.add_worksheet();
        worksheet
            .set_name(&sheet_input.name)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        match sheet_input.visibility.as_str() {
            "hidden" => {
                worksheet.set_hidden(true);
            }
            "veryHidden" => {
                worksheet.set_very_hidden(true);
            }
            _ => {}
        }
        for row in &sheet_input.hidden_rows {
            worksheet
                .set_row_hidden(*row)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        }
        for column in &sheet_input.hidden_columns {
            worksheet
                .set_column_hidden(*column)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        }
        if sheet_input.freeze_panes.rows > 0 || sheet_input.freeze_panes.columns > 0 {
            worksheet
                .set_freeze_panes(
                    sheet_input.freeze_panes.rows,
                    sheet_input.freeze_panes.columns,
                )
                .map_err(|error| ArtifactError::new("invalid_freeze_panes", error.to_string()))?;
        }
        if let Some(show_gridlines) = sheet_input.show_gridlines {
            worksheet.set_screen_gridlines(show_gridlines);
        }
        if let Some(tab_color) = &sheet_input.tab_color {
            worksheet.set_tab_color(parse_color(tab_color)?);
        }
        let formats = sheet_input
            .formats
            .iter()
            .map(|input| Ok((parse_a1_range(&input.range)?, build_format(input)?)))
            .collect::<Result<Vec<_>, ArtifactError>>()?;
        let formula_rows = sheet_input.formulas.len();
        if sheet_input
            .formulas
            .iter()
            .enumerate()
            .any(|(index, row)| row.len() > sheet_input.rows.get(index).map_or(0, Vec::len))
        {
            return Err(ArtifactError::new(
                "invalid_formula_matrix",
                format!(
                    "formula matrix exceeds value matrix on sheet {}",
                    sheet_input.name
                ),
            ));
        }
        for array_formula in &sheet_input.array_formulas {
            let cell = parse_a1_range(&array_formula.cell)?;
            let range = parse_a1_range(&array_formula.range)?;
            if cell.first_row != cell.last_row
                || cell.first_col != cell.last_col
                || cell.first_row != range.first_row
                || cell.first_col != range.first_col
                || formula_at(
                    sheet_input,
                    cell.first_row as usize,
                    cell.first_col as usize,
                )
                .is_none()
                || array_formula.attributes.get("t").map(String::as_str) != Some("array")
                || array_formula.attributes.get("ref") != Some(&array_formula.range)
            {
                return Err(ArtifactError::new(
                    "invalid_array_formula_metadata",
                    format!(
                        "invalid imported array formula metadata at {}",
                        array_formula.cell
                    ),
                ));
            }
            array_formula_group_patches.push((
                sheet_summaries.len(),
                array_formula.cell.clone(),
                array_formula.range.clone(),
                array_formula.attributes.clone(),
            ));
        }
        for row_index in 0..sheet_input.rows.len().max(formula_rows) {
            let value_row = sheet_input.rows.get(row_index);
            let formula_row = sheet_input.formulas.get(row_index);
            let column_count = value_row
                .map_or(0, Vec::len)
                .max(formula_row.map_or(0, Vec::len));
            for column_index in 0..column_count {
                let formula = formula_at(sheet_input, row_index, column_index);
                let format = format_at(&formats, row_index as u32, column_index as u16);
                if let Some(formula) = formula {
                    formula_total += 1;
                    let formula_value = if let Some(writer_safe_formula) =
                        xlsx_formula_arrays::writer_safe_formula(formula)
                    {
                        let expression = formula.strip_prefix('=').unwrap_or(formula).to_owned();
                        array_formula_patches.push((
                            sheet_summaries.len(),
                            super::cell_reference(row_index as u32, column_index as u16),
                            expression,
                        ));
                        Formula::new(writer_safe_formula)
                    } else {
                        Formula::new(formula)
                    };
                    let mut formula_value = formula_value;
                    if let Some(result) =
                        formula_result(value_at(sheet_input, row_index, column_index))
                    {
                        formula_value = formula_value.set_result(result);
                        formula_evaluated += 1;
                    } else {
                        formula_unsupported += 1;
                    }
                    let row = u32::try_from(row_index).map_err(|_| {
                        ArtifactError::new("invalid_cell", "row index is too large")
                    })?;
                    let column = u16::try_from(column_index).map_err(|_| {
                        ArtifactError::new("invalid_cell", "column index is too large")
                    })?;
                    if let Some(format) = format {
                        worksheet
                            .write_formula_with_format(row, column, formula_value, format)
                            .map_err(|error| {
                                ArtifactError::new("xlsx_write_error", error.to_string())
                            })?;
                    } else {
                        worksheet
                            .write_formula(row, column, formula_value)
                            .map_err(|error| {
                                ArtifactError::new("xlsx_write_error", error.to_string())
                            })?;
                    }
                } else if let Some(cell) = value_at(sheet_input, row_index, column_index) {
                    write_cell(worksheet, row_index, column_index, cell, format)?;
                }
            }
        }
        for table in &sheet_input.data_tables {
            let range = parse_a1_range(&table.range)?;
            let row_input = table
                .row_input
                .as_deref()
                .map(parse_cell_reference)
                .transpose()?;
            let column_input = table
                .column_input
                .as_deref()
                .map(parse_cell_reference)
                .transpose()?;
            if row_input.is_none() && column_input.is_none() {
                return Err(ArtifactError::new(
                    "invalid_data_table",
                    "data table requires at least one input cell",
                ));
            }
            let result_rows = range.last_row - range.first_row;
            let result_columns = u32::from(range.last_col - range.first_col);
            let two_dimensional = row_input.is_some() && column_input.is_some();
            if result_rows < if two_dimensional { 2 } else { 1 }
                || result_columns < if two_dimensional { 2 } else { 1 }
                || result_rows as usize * result_columns as usize > 10_000
            {
                return Err(ArtifactError::new(
                    "invalid_data_table",
                    "data table must have at least one result cell and no more than 10000 results",
                ));
            }
            let contains = |cell: (u32, u16)| {
                cell.0 >= range.first_row
                    && cell.0 <= range.last_row
                    && cell.1 >= range.first_col
                    && cell.1 <= range.last_col
            };
            if row_input.is_some_and(contains) || column_input.is_some_and(contains) {
                return Err(ArtifactError::new(
                    "invalid_data_table",
                    "data-table input cells must be outside the sensitivity range",
                ));
            }
            let formula_edge = match (row_input, column_input) {
                (Some(_), Some(_)) => vec![formula_at(
                    sheet_input,
                    range.first_row as usize,
                    range.first_col as usize,
                )],
                (Some(_), None) => (range.first_row + 1..=range.last_row)
                    .map(|row| formula_at(sheet_input, row as usize, range.first_col as usize))
                    .collect(),
                (None, Some(_)) => (range.first_col + 1..=range.last_col)
                    .map(|column| {
                        formula_at(sheet_input, range.first_row as usize, column as usize)
                    })
                    .collect(),
                (None, None) => Vec::new(),
            };
            if formula_edge.is_empty() || formula_edge.iter().any(Option::is_none) {
                return Err(ArtifactError::new(
                    "invalid_data_table",
                    "data-table formula edge must contain output formulas",
                ));
            }
            for row in range.first_row + 1..=range.last_row {
                for column in range.first_col + 1..=range.last_col {
                    if formula_at(sheet_input, row as usize, column as usize).is_some() {
                        return Err(ArtifactError::new(
                            "invalid_data_table",
                            "data-table result cells cannot contain formulas",
                        ));
                    }
                }
            }
            native_data_tables.push((
                sheet_summaries.len(),
                NativeDataTable {
                    result_range: CellRange {
                        first_row: range.first_row + 1,
                        first_col: range.first_col + 1,
                        last_row: range.last_row,
                        last_col: range.last_col,
                    },
                    row_input,
                    column_input,
                },
            ));
            data_table_total += 1;
        }
        for merge in &sheet_input.merges {
            let range = parse_a1_range(&merge.range)?;
            let text = value_at(
                sheet_input,
                range.first_row as usize,
                range.first_col as usize,
            )
            .and_then(|value| match value {
                Value::String(value) => Some(value.clone()),
                Value::Number(value) => Some(value.to_string()),
                Value::Bool(value) => Some(value.to_string()),
                Value::Null | Value::Array(_) | Value::Object(_) => None,
            })
            .unwrap_or_default();
            let default_format = Format::new();
            let format =
                format_at(&formats, range.first_row, range.first_col).unwrap_or(&default_format);
            worksheet
                .merge_range(
                    range.first_row,
                    range.first_col,
                    range.last_row,
                    range.last_col,
                    &text,
                    format,
                )
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
            merge_total += 1;
        }
        for width in &sheet_input.column_widths {
            if !width.width.is_finite() || width.width <= 0.0 {
                return Err(ArtifactError::new(
                    "invalid_column_width",
                    format!("column width must be positive: {}", width.column),
                ));
            }
            let columns = width.column.split(':').collect::<Vec<_>>();
            if columns.len() > 2 {
                return Err(ArtifactError::new(
                    "invalid_column_width",
                    format!("invalid column range: {}", width.column),
                ));
            }
            let first = parse_column_reference(columns[0])?;
            let last = parse_column_reference(columns.last().unwrap_or(&columns[0]))?;
            if first > last {
                return Err(ArtifactError::new(
                    "invalid_column_width",
                    format!("column bounds are reversed: {}", width.column),
                ));
            }
            for column in first..=last {
                worksheet
                    .set_column_width(column, width.width)
                    .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
            }
        }
        for height in &sheet_input.row_heights {
            if !height.height.is_finite() || height.height <= 0.0 || height.height > 409.0 {
                return Err(ArtifactError::new(
                    "invalid_row_height",
                    format!(
                        "row height must be positive and no greater than 409: {}",
                        height.height
                    ),
                ));
            }
            worksheet
                .set_row_height(height.row_index, height.height)
                .map_err(|error| ArtifactError::new("invalid_row_height", error.to_string()))?;
        }
        for validation in &sheet_input.data_validations {
            write_data_validation(worksheet, validation)?;
        }
        for conditional_format in &sheet_input.conditional_formats {
            write_conditional_format(worksheet, conditional_format)?;
        }
        for image in &sheet_input.images {
            write_image(worksheet, image)?;
        }
        let mut sheet_shape_geometries = Vec::new();
        for shape_input in &sheet_input.shapes {
            let (row, column) = if let Some(anchor) = &shape_input.anchor {
                (anchor.from.row, anchor.from.col)
            } else if let Some(cell) = &shape_input.cell {
                parse_cell_reference(cell)?
            } else {
                return Err(ArtifactError::new(
                    "invalid_shape",
                    "shape requires an anchor",
                ));
            };
            let width = shape_input
                .anchor
                .as_ref()
                .map_or(shape_input.width, |anchor| anchor.extent.width_px);
            let height = shape_input
                .anchor
                .as_ref()
                .map_or(shape_input.height, |anchor| anchor.extent.height_px);
            if width == 0 || height == 0 || width > 10_000 || height > 10_000 {
                return Err(ArtifactError::new(
                    "invalid_shape",
                    "shape dimensions must be from 1 through 10000 pixels",
                ));
            }
            if shape_input.text.chars().count() > 32_767
                || shape_input.alt_text.chars().count() > 4_096
            {
                return Err(ArtifactError::new(
                    "invalid_shape",
                    "textbox text exceeds the supported character limit",
                ));
            }
            let mut shape = Shape::textbox()
                .set_text(&shape_input.text)
                .set_width(width)
                .set_height(height)
                .set_alt_text(&shape_input.alt_text);
            if let Some(fill) = &shape_input.fill {
                let color = parse_shape_color(fill)?;
                shape = shape.set_format(
                    &ShapeFormat::new().set_solid_fill(&ShapeSolidFill::new().set_color(color)),
                );
            }
            if let Some(line) = &shape_input.line {
                let mut line_format = ShapeLine::new();
                if let Some(color) = &line.fill {
                    line_format = line_format.set_color(parse_shape_color(color)?);
                }
                if let Some(width) = line.width {
                    if !width.is_finite() || width <= 0.0 || width > 1584.0 {
                        return Err(ArtifactError::new(
                            "invalid_shape",
                            "shape line width must be greater than 0 and at most 1584 points",
                        ));
                    }
                    line_format = line_format.set_width(width);
                }
                if let Some(style) = &line.style {
                    let dash = match style.as_str() {
                        "solid" => ShapeLineDashType::Solid,
                        "dashed" => ShapeLineDashType::Dash,
                        "dotted" => ShapeLineDashType::RoundDot,
                        "dashDot" => ShapeLineDashType::DashDot,
                        "longDash" => ShapeLineDashType::LongDash,
                        _ => {
                            return Err(ArtifactError::new(
                                "invalid_shape",
                                format!("unsupported shape line style: {style}"),
                            ));
                        }
                    };
                    line_format = line_format.set_dash_type(dash);
                }
                let mut shape_format = ShapeFormat::new().set_line(&line_format);
                if let Some(fill) = &shape_input.fill {
                    shape_format = shape_format
                        .set_solid_fill(&ShapeSolidFill::new().set_color(parse_shape_color(fill)?));
                }
                shape = shape.set_format(&shape_format);
            }
            worksheet
                .insert_shape(row, column, &shape)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
            sheet_shape_geometries.push((
                shape_input
                    .geometry
                    .clone()
                    .unwrap_or_else(|| "rect".to_owned()),
                shape_input
                    .anchor
                    .as_ref()
                    .map_or(0, |anchor| anchor.from.row_offset_px),
                shape_input
                    .anchor
                    .as_ref()
                    .map_or(0, |anchor| anchor.from.col_offset_px),
            ));
        }
        if !sheet_shape_geometries.is_empty() {
            shape_geometry_patches.push((sheet_summaries.len(), sheet_shape_geometries));
        }
        for sparkline in &sheet_input.sparklines {
            write_sparkline_group(worksheet, &sheet_input.name, sparkline)?;
            if let Some(color) = &sparkline.axis_color {
                parse_color(color)?;
                sparkline_axis_color_patches.push((
                    sheet_summaries.len(),
                    sparkline.target_range.clone(),
                    color.clone(),
                ));
            }
        }
        for note in &sheet_input.notes {
            write_note(worksheet, note)?;
        }
        if sheet_input.autofit_columns {
            worksheet.autofit();
        }
        for reference in &sheet_input.autofit_column_ranges {
            let range = parse_a1_range(reference)?;
            let last_row = usize::try_from(range.last_row)
                .unwrap_or(usize::MAX)
                .min(sheet_input.rows.len().saturating_sub(1));
            if sheet_input.rows.is_empty() || range.first_row as usize > last_row {
                continue;
            }
            for column in range.first_col..=range.last_col {
                let mut max_width = 0;
                for row in range.first_row as usize..=last_row {
                    let Some(value) = value_at(sheet_input, row, column as usize) else {
                        continue;
                    };
                    let text = match value {
                        Value::String(value) if !value.is_empty() => value.clone(),
                        Value::Number(value) => value.to_string(),
                        Value::Bool(value) => value.to_string(),
                        Value::Null | Value::String(_) | Value::Array(_) | Value::Object(_) => {
                            continue;
                        }
                    };
                    max_width = max_width.max(cell_autofit_width(&text));
                }
                if max_width > 0 {
                    worksheet
                        .set_column_autofit_width(column, max_width)
                        .map_err(|error| {
                            ArtifactError::new("xlsx_write_error", error.to_string())
                        })?;
                }
            }
        }
        if let Some(auto_filter) = &sheet_input.auto_filter {
            let range = parse_a1_range(&auto_filter.range)?;
            if range.first_row >= range.last_row {
                return Err(ArtifactError::new(
                    "invalid_auto_filter",
                    "AutoFilter range must include a header and at least one filter column",
                ));
            }
            worksheet
                .autofilter(
                    range.first_row,
                    range.first_col,
                    range.last_row,
                    range.last_col,
                )
                .map_err(|error| ArtifactError::new("invalid_auto_filter", error.to_string()))?;
            let mut filtered_columns = std::collections::HashSet::new();
            for filter in &auto_filter.columns {
                if filter.index > range.last_col - range.first_col
                    || !filtered_columns.insert(filter.index)
                {
                    return Err(ArtifactError::new(
                        "invalid_auto_filter",
                        "filter column indexes must be unique and within the AutoFilter range",
                    ));
                }
                let condition = build_auto_filter_condition(filter)?;
                worksheet
                    .filter_column(range.first_col + filter.index, &condition)
                    .map_err(|error| {
                        ArtifactError::new("invalid_auto_filter", error.to_string())
                    })?;
            }
        }
        for table_input in &sheet_input.tables {
            let range = parse_a1_range(&table_input.range)?;
            let style = table_style_from_name(&table_input.style).ok_or_else(|| {
                ArtifactError::new(
                    "unsupported_table_style",
                    format!("unsupported table style: {}", table_input.style),
                )
            })?;
            let table = Table::new()
                .set_name(&table_input.name)
                .set_style(style)
                .set_header_row(table_input.has_headers)
                .set_total_row(table_input.show_totals)
                .set_banded_columns(table_input.show_banded_columns)
                .set_banded_rows(table_input.show_banded_rows)
                .set_autofilter(table_input.show_filter_button);
            worksheet
                .add_table(
                    range.first_row,
                    range.first_col,
                    range.last_row,
                    range.last_col,
                    &table,
                )
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
            table_total += 1;
        }
        for pivot_input in &sheet_input.pivot_tables {
            if pivot_input.value_fields.is_empty() {
                return Err(ArtifactError::new(
                    "invalid_pivot_table",
                    "valueFields must contain at least one value field",
                ));
            }
            let destination = parse_a1_range(&pivot_input.destination)?;
            if destination.first_row != destination.last_row
                || destination.first_col != destination.last_col
            {
                return Err(ArtifactError::new(
                    "invalid_pivot_table",
                    "destination must be a single cell",
                ));
            }
            let mut pivot_table =
                PivotTable::new().set_data_source(pivot_input.source_range.as_str());
            for field in &pivot_input.row_fields {
                pivot_table = pivot_table.add_row_field(field);
            }
            for field in &pivot_input.column_fields {
                pivot_table = pivot_table.add_column_field(field);
            }
            for field in &pivot_input.filter_fields {
                pivot_table = pivot_table.add_filter_field(field);
            }
            for value in &pivot_input.value_fields {
                let mut value_field = PivotTableValueField::new(&value.field)
                    .set_function(parse_pivot_function(&value.function)?);
                if let Some(name) = &value.name {
                    value_field = value_field.set_custom_name(name.as_str());
                }
                if let Some(number_format) = &value.number_format {
                    value_field = value_field.set_num_format(number_format.as_str());
                }
                pivot_table = pivot_table.add_value_field(&value_field);
            }
            pivot_table = match pivot_input.layout.as_deref().unwrap_or("compact") {
                "compact" => pivot_table.set_layout(PivotTableLayout::Compact),
                "outline" => pivot_table.set_layout(PivotTableLayout::Outline),
                "tabular" => pivot_table.set_layout(PivotTableLayout::Tabular),
                layout => {
                    return Err(ArtifactError::new(
                        "invalid_pivot_table",
                        format!("unsupported PivotTable layout: {layout}"),
                    ));
                }
            };
            worksheet
                .add_pivot_table(destination.first_row, destination.first_col, &pivot_table)
                .map_err(|error| ArtifactError::new("invalid_pivot_table", error.to_string()))?;
            pivot_table_total += 1;
        }
        let chart_output =
            super::xlsx_chart_authoring::write_sheet_charts(worksheet, sheet_input, chart_total)?;
        chart_total += chart_output.chart_count;
        bubble_chart_patches.extend(chart_output.bubble_patches);
        sheet_summaries.push(json!({
            "name": sheet_input.name,
            "rows": sheet_input.rows.len(),
            "formulas": sheet_input.formulas.iter().flatten().filter(|value| value.is_some()).count(),
            "merges": sheet_input.merges.len(),
            "tables": sheet_input.tables.len(),
            "pivotTables": sheet_input.pivot_tables.len(),
            "charts": sheet_input.charts.len(),
        }));
    }

    let mut defined_name_keys = std::collections::HashSet::new();
    for defined_name in &workbook_input.defined_names {
        let name_key = defined_name.name.to_ascii_lowercase();
        if defined_name.name.is_empty()
            || defined_name.name.len() > 255
            || !defined_name
                .name
                .chars()
                .next()
                .is_some_and(|character| character.is_ascii_alphabetic() || character == '_')
            || !defined_name.name.chars().all(|character| {
                character.is_ascii_alphanumeric() || character == '_' || character == '.'
            })
            || defined_name.refers_to.trim().is_empty()
            || defined_name.refers_to.len() > 8192
            || !defined_name.refers_to.trim().starts_with('=')
            || defined_name
                .scope
                .as_ref()
                .is_some_and(|scope| !sheet_names.contains(scope))
        {
            return Err(ArtifactError::new(
                "invalid_defined_name",
                format!(
                    "invalid defined name or refersTo formula: {}",
                    defined_name.name
                ),
            ));
        }
        let key = format!(
            "{}!{}",
            defined_name.scope.as_deref().unwrap_or(""),
            name_key
        );
        if !defined_name_keys.insert(key) {
            return Err(ArtifactError::new(
                "duplicate_defined_name",
                format!(
                    "defined name already exists in this scope: {}",
                    defined_name.name
                ),
            ));
        }
        let workbook_name = match &defined_name.scope {
            Some(scope) => format!("'{}'!{}", scope.replace('\'', "''"), defined_name.name),
            None => defined_name.name.clone(),
        };
        workbook
            .define_name(workbook_name, &defined_name.refers_to)
            .map_err(|error| ArtifactError::new("invalid_defined_name", error.to_string()))?;
    }

    if let Some(parent) = Path::new(output_path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|error| {
                ArtifactError::new(
                    "output_write_error",
                    format!("failed to create output directory: {error}"),
                )
            })?;
        }
    }
    workbook
        .save(output_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    xlsx_formula_arrays::patch_array_constant_formulas(output_path, &array_formula_patches)?;
    xlsx_formula_arrays::patch_array_formula_groups(output_path, &array_formula_group_patches)?;
    if !bubble_chart_patches.is_empty() {
        xlsx_chart_patch::patch_native_bubble_charts(output_path, &bubble_chart_patches)?;
    }
    super::xlsx_comments::patch_threaded_comments(output_path, &workbook_input.sheets)?;
    if !native_data_tables.is_empty() {
        super::xlsx_data_tables::patch_native_data_tables(output_path, &native_data_tables)?;
    }
    let default_iteration = IterationInput::default();
    let iteration = workbook_input
        .calculation
        .as_ref()
        .map(|calculation| &calculation.iteration)
        .unwrap_or(&default_iteration);
    super::xlsx_calculation::patch_workbook_iteration(
        output_path,
        iteration,
        workbook_input.date_system_1904,
    )?;
    if let Some(range) = &workbook_input.render_print_area {
        let sheet_name = workbook_input
            .sheets
            .first()
            .map(|sheet| sheet.name.as_str())
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_render_options",
                    "render print area requires a worksheet",
                )
            })?;
        super::xlsx_print_area::patch_render_print_area(output_path, sheet_name, range)?;
    }
    if let Some(source_path) = &workbook_input.source_xlsx_path {
        super::xlsx_drawings::preserve_imported_drawings(
            source_path,
            output_path,
            &workbook_input.imported_drawing_edits,
        )?;
        if workbook_input.preserve_imported_pivot_tables {
            pivot_table_total += super::xlsx_pivot_preservation::preserve_imported_pivot_tables(
                source_path,
                output_path,
                &workbook_input.imported_pivot_edits,
            )?;
        }
        if workbook_input.preserve_imported_hyperlinks {
            super::xlsx_hyperlinks::preserve_imported_hyperlinks(
                source_path,
                output_path,
                &workbook_input
                    .sheets
                    .iter()
                    .map(|sheet| sheet.name.clone())
                    .collect::<Vec<_>>(),
            )?;
        }
        if workbook_input.preserve_imported_external_links {
            super::xlsx_external_links::preserve_imported_external_links(
                source_path,
                output_path,
                &workbook_input
                    .sheets
                    .iter()
                    .map(|sheet| sheet.name.clone())
                    .collect::<Vec<_>>(),
            )?;
        }
    } else if workbook_input.preserve_imported_pivot_tables {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported PivotTables require their source workbook for export",
        ));
    }
    if workbook_input.preserve_imported_hyperlinks && workbook_input.source_xlsx_path.is_none() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported hyperlinks require their source workbook for export",
        ));
    }
    if workbook_input.preserve_imported_external_links && workbook_input.source_xlsx_path.is_none()
    {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported external workbook links require their source workbook for export",
        ));
    }
    if !sparkline_axis_color_patches.is_empty() {
        super::xlsx_sparklines::patch_axis_colors(output_path, &sparkline_axis_color_patches)?;
    }
    if !shape_geometry_patches.is_empty() {
        super::xlsx_shapes::patch_geometries(output_path, &shape_geometry_patches)?;
    }

    Ok(json!({
        "ok": true,
        "format": "xlsx",
        "output": output_path,
        "sheets": sheet_summaries,
        "formulas": {
            "total": formula_total,
            "evaluated": formula_evaluated,
            "unsupported": formula_unsupported,
        },
        "objects": {
            "merges": merge_total,
            "tables": table_total,
            "pivotTables": pivot_table_total,
            "charts": chart_total,
            "dataTables": data_table_total,
        },
    }))
}

pub(super) fn write_cell(
    worksheet: &mut rust_xlsxwriter::Worksheet,
    row: usize,
    column: usize,
    cell: &Value,
    format: Option<&Format>,
) -> Result<(), ArtifactError> {
    let row = u32::try_from(row)
        .map_err(|_| ArtifactError::new("invalid_cell", "row index is too large"))?;
    let column = u16::try_from(column)
        .map_err(|_| ArtifactError::new("invalid_cell", "column index is too large"))?;
    match cell {
        Value::Null => {
            if let Some(format) = format {
                worksheet
                    .write_blank(row, column, format)
                    .map(|_| ())
                    .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
            } else {
                Ok(())
            }
        }
        Value::String(value) => if let Some(format) = format {
            worksheet.write_string_with_format(row, column, value, format)
        } else {
            worksheet.write_string(row, column, value)
        }
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string())),
        Value::Bool(value) => if let Some(format) = format {
            worksheet.write_boolean_with_format(row, column, *value, format)
        } else {
            worksheet.write_boolean(row, column, *value)
        }
        .map(|_| ())
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string())),
        Value::Number(value) => {
            let number = value.as_f64().ok_or_else(|| {
                ArtifactError::new("unsupported_cell_value", "number is not representable")
            })?;
            if let Some(format) = format {
                worksheet.write_number_with_format(row, column, number, format)
            } else {
                worksheet.write_number(row, column, number)
            }
            .map(|_| ())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))
        }
        Value::Array(_) | Value::Object(_) => Err(ArtifactError::new(
            "unsupported_cell_value",
            "only strings, numbers, booleans, and null are supported",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sparkline_writer_rejects_range_shape_type_weight_and_color_errors() {
        let mut workbook = Workbook::new();
        let worksheet = workbook.add_worksheet();
        let cases = [
            (
                json!({"targetRange":"A1:B2","sourceData":"C1:D2","type":"line"}),
                "invalid_sparkline",
                "target and source ranges",
            ),
            (
                json!({"targetRange":"A1","sourceData":"B1:C1","type":"area"}),
                "invalid_sparkline",
                "supported types",
            ),
            (
                json!({"targetRange":"A1","sourceData":"B1:C1","type":"line","lineWeight":6.1}),
                "invalid_sparkline",
                "lineWeight",
            ),
            (
                json!({"targetRange":"A1","sourceData":"B1:C1","type":"line","seriesColor":"not-a-color"}),
                "invalid_format",
                "color",
            ),
        ];
        for (value, expected_code, expected_message) in cases {
            let input: SparklineInput = serde_json::from_value(value).unwrap();
            let error = write_sparkline_group(worksheet, "Sheet1", &input).unwrap_err();
            assert_eq!(error.code, expected_code);
            assert!(
                error.message.contains(expected_message),
                "{}",
                error.message
            );
        }
    }

    #[test]
    fn note_writer_requires_a_single_cell_and_nonempty_text_field() {
        let mut workbook = Workbook::new();
        let worksheet = workbook.add_worksheet();
        for (value, expected_message) in [
            (json!({"text":"review"}), "cell address is required"),
            (json!({"cell":"A1:B2","text":"review"}), "single cell"),
            (json!({"cell":"A1"}), "note text is required"),
        ] {
            let error = write_note(worksheet, &value).unwrap_err();
            assert_eq!(error.code, "invalid_note");
            assert!(
                error.message.contains(expected_message),
                "{}",
                error.message
            );
        }

        write_note(
            worksheet,
            &json!({"cell":"B3","text":"reviewed","author":"Reviewer"}),
        )
        .unwrap();
    }

    #[test]
    fn data_validation_writer_reports_invalid_rule_shapes_and_options() {
        let mut workbook = Workbook::new();
        let worksheet = workbook.add_worksheet();
        let mut cases = vec![
            (json!({"rule":{"type":"list"}}), "range is required"),
            (json!({"range":"A1"}), "rule is required"),
            (
                json!({"range":"A1","rule":{"type":"unknown"}}),
                "unsupported validation type",
            ),
            (
                json!({"range":"A1","rule":{"type":"list","values":[1]}}),
                "list values must be strings",
            ),
            (
                json!({"range":"A1","rule":{"type":"list"}}),
                "list source formula is required",
            ),
            (
                json!({"range":"A1","rule":{"type":"whole","formula1":"1"}}),
                "formula1 must be a number",
            ),
            (
                json!({"range":"A1","rule":{"type":"whole","operator":"equal","formula1":1.5}}),
                "signed 32-bit integers",
            ),
            (
                json!({"range":"A1","rule":{"type":"whole","operator":"between","formula1":1}}),
                "between validation requires formula2",
            ),
            (
                json!({"range":"A1","rule":{"type":"textLength","formula1":-1}}),
                "non-negative integer",
            ),
            (
                json!({"range":"A1","rule":{"type":"textLength","operator":"notBetween","formula1":1}}),
                "between textLength validation requires formula2",
            ),
            (
                json!({"range":"A1","rule":{"type":"date","operator":"between","formula1":1}}),
                "between date validation requires formula2",
            ),
            (
                json!({"range":"A1","rule":{"type":"date","operator":"unknown","formula1":"TODAY()"}}),
                "unsupported validation operator",
            ),
            (
                json!({"range":"A1","rule":{"type":"custom"}}),
                "custom validation formula1 is required",
            ),
            (
                json!({"range":"A1","rule":{"type":"custom","formula1":"SUM(A1)"}}),
                "must begin with =",
            ),
            (
                json!({"range":"A1","rule":{"type":"list","formula1":"A1"},"ignoreBlank":"yes"}),
                "ignoreBlank must be a boolean",
            ),
            (
                json!({"range":"A1","rule":{"type":"list","formula1":"A1"},"inputTitle":4}),
                "inputTitle must be a string",
            ),
            (
                json!({"range":"A1","rule":{"type":"list","formula1":"A1"},"errorStyle":4}),
                "errorStyle must be a string",
            ),
            (
                json!({"range":"A1","rule":{"type":"list","formula1":"A1"},"errorStyle":"critical"}),
                "unsupported errorStyle",
            ),
        ];
        cases.push((
            json!({"range":"A1","rule":{"type":"custom","formula1":format!("={}", "x".repeat(8192))}}),
            "8192 characters",
        ));
        cases.push((
            json!({"range":"A1","rule":{"type":"list","formula1":"A1"},"inputTitle":"x".repeat(33)}),
            "inputTitle exceeds 32 characters",
        ));

        for (input, expected) in cases {
            let error = write_data_validation(worksheet, &input).unwrap_err();
            assert_eq!(error.code, "invalid_data_validation", "{input}");
            assert!(
                error.message.contains(expected),
                "{input}: {}",
                error.message
            );
        }

        write_data_validation(
            worksheet,
            &json!({
                "range":"B2:B4",
                "rule":{"type":"date","operator":"between","formula1":"TODAY()","formula2":"TODAY()+7"},
                "ignoreBlank":false,
                "showDropdown":true,
                "showInputMessage":true,
                "showErrorAlert":true,
                "inputTitle":"Date range",
                "inputMessage":"Choose an in-range date.",
                "errorTitle":"Invalid date",
                "errorMessage":"Pick a date within this week.",
                "errorStyle":"information"
            }),
        )
        .unwrap();
    }
}
