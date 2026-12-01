use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use base64::Engine;
use calamine::{Data, Reader, Xls, Xlsx, open_workbook};
use rust_xlsxwriter::{
    Chart, ChartDataLabel, ChartDataLabelPosition, ChartFont, ChartFormat, ChartLegendPosition,
    ChartLine, ChartLineDashType, ChartSolidFill, ChartType, Color, ConditionalFormat2ColorScale,
    ConditionalFormat3ColorScale, ConditionalFormatAverage, ConditionalFormatAverageRule,
    ConditionalFormatBlank, ConditionalFormatCell, ConditionalFormatCellRule,
    ConditionalFormatCustomIcon, ConditionalFormatDataBar, ConditionalFormatDate,
    ConditionalFormatDateRule, ConditionalFormatDuplicate, ConditionalFormatError,
    ConditionalFormatFormula, ConditionalFormatIconSet, ConditionalFormatIconType,
    ConditionalFormatText, ConditionalFormatTextRule, ConditionalFormatTop,
    ConditionalFormatTopRule, ConditionalFormatType, DataValidation, DataValidationErrorStyle,
    DataValidationRule, FilterCondition, FilterCriteria, Format, FormatAlign, FormatBorder,
    Formula, Image, IntoDataValidationValue, Note, PivotTable, PivotTableFunction,
    PivotTableLayout, PivotTableValueField, Shape, ShapeFormat, ShapeLine, ShapeLineDashType,
    ShapeSolidFill, Sparkline, SparklineType, Table, TableStyle, Workbook, Worksheet,
    cell_autofit_width,
};
use ruxex_artifact_common::{ArtifactError, cli, ooxml};
use serde::Deserialize;
use serde_json::{Value, json};

mod xlsx_calculation;
mod xlsx_chart_authoring;
mod xlsx_chart_patch;
mod xlsx_charts;
mod xlsx_comments;
mod xlsx_data_tables;
mod xlsx_drawings;
mod xlsx_external_links;
mod xlsx_formula_arrays;
mod xlsx_hyperlinks;
mod xlsx_images;
mod xlsx_notes;
mod xlsx_pivot_preservation;
mod xlsx_pivot_tables;
mod xlsx_print_area;
mod xlsx_reader;
mod xlsx_shapes;
mod xlsx_sparklines;
mod xlsx_writer;

#[cfg(test)]
pub(crate) use xlsx_chart_authoring::{chart_range, chart_type};
#[cfg(test)]
pub(crate) use xlsx_pivot_tables::read_xlsx_pivot_tables;
#[cfg(test)]
pub(crate) use xlsx_reader::{
    conditional_dxf_format, data_to_json, parse_xlsx_auto_filter, parse_xlsx_data_validations,
    read_lossy_features, read_xlsx_zip_text,
};
pub use xlsx_reader::{read_xlsx, validate_xlsx};
pub use xlsx_writer::create_xlsx;
#[cfg(test)]
pub(crate) use xlsx_writer::*;

pub fn render_xlsx(
    input_path: &str,
    output_path: &str,
    scale: f32,
) -> Result<Value, ArtifactError> {
    if !scale.is_finite() || !(0.5..=2.0).contains(&scale) {
        return Err(ArtifactError::new(
            "invalid_render_options",
            "render scale must be between 0.5 and 2",
        ));
    }
    let bytes =
        fs::read(input_path).map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    let workbook = betteroffice_xlsx::Workbook::open_recalculated(
        &bytes,
        betteroffice_xlsx::CalculationOptions::default(),
    )
    .map_err(|error| {
        ArtifactError::new(
            "render_error",
            format!("BetterOffice could not open the XLSX: {error}"),
        )
    })?;
    let png = workbook
        .render_sheet(
            betteroffice_xlsx::SheetId(0),
            &betteroffice_xlsx::RenderOptions {
                scale,
                ..Default::default()
            },
        )
        .map_err(|error| {
            ArtifactError::new(
                "render_error",
                format!("BetterOffice could not render the worksheet: {error}"),
            )
        })?;
    fs::write(output_path, &png.bytes)
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    Ok(json!({"ok": true, "outputPath": output_path, "width": png.width, "height": png.height}))
}

#[derive(Debug, Deserialize)]
struct WorkbookInput {
    sheets: Vec<SheetInput>,
    #[serde(default, rename = "dateSystem1904")]
    date_system_1904: bool,
    #[serde(default, rename = "sourceXlsxPath")]
    source_xlsx_path: Option<String>,
    #[serde(default, rename = "importedDrawingEdits")]
    imported_drawing_edits: Vec<xlsx_drawings::DrawingEditInput>,
    #[serde(default, rename = "preserveImportedPivotTables")]
    preserve_imported_pivot_tables: bool,
    #[serde(default, rename = "preserveImportedHyperlinks")]
    preserve_imported_hyperlinks: bool,
    #[serde(default, rename = "preserveImportedExternalLinks")]
    preserve_imported_external_links: bool,
    #[serde(default, rename = "renderPrintArea")]
    render_print_area: Option<String>,
    #[serde(default, rename = "importedPivotEdits")]
    imported_pivot_edits: Vec<ImportedPivotEditInput>,
    #[serde(default, rename = "definedNames")]
    defined_names: Vec<DefinedNameInput>,
    #[serde(default)]
    calculation: Option<CalculationInput>,
}

#[derive(Debug, Default, Deserialize)]
struct CalculationInput {
    #[serde(default)]
    iteration: IterationInput,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IterationInput {
    enabled: bool,
    max_iterations: u32,
    max_change: f64,
}

impl Default for IterationInput {
    fn default() -> Self {
        Self {
            enabled: false,
            max_iterations: 100,
            max_change: 0.001,
        }
    }
}

#[derive(Debug, Deserialize)]
struct DefinedNameInput {
    name: String,
    #[serde(rename = "refersTo")]
    refers_to: String,
    #[serde(default)]
    scope: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SheetInput {
    name: String,
    #[serde(default = "default_sheet_visibility")]
    visibility: String,
    rows: Vec<Vec<Value>>,
    #[serde(default)]
    formulas: Vec<Vec<Option<String>>>,
    #[serde(default, rename = "array_formulas")]
    array_formulas: Vec<ArrayFormulaInput>,
    #[serde(default)]
    formats: Vec<FormatInput>,
    #[serde(default)]
    merges: Vec<MergeInput>,
    #[serde(default)]
    column_widths: Vec<ColumnWidthInput>,
    #[serde(default)]
    row_heights: Vec<RowHeightInput>,
    #[serde(default, rename = "hidden_rows")]
    hidden_rows: Vec<u32>,
    #[serde(default, rename = "hidden_columns")]
    hidden_columns: Vec<u16>,
    #[serde(default)]
    autofit_columns: bool,
    #[serde(default)]
    autofit_column_ranges: Vec<String>,
    #[serde(default)]
    tables: Vec<TableInput>,
    #[serde(default)]
    auto_filter: Option<AutoFilterInput>,
    #[serde(default)]
    pivot_tables: Vec<PivotTableInput>,
    #[serde(default)]
    charts: Vec<ChartInput>,
    #[serde(default)]
    data_validations: Vec<Value>,
    #[serde(default)]
    conditional_formats: Vec<Value>,
    #[serde(default)]
    images: Vec<Value>,
    #[serde(default)]
    shapes: Vec<ShapeInput>,
    #[serde(default)]
    sparklines: Vec<SparklineInput>,
    #[serde(default)]
    notes: Vec<Value>,
    #[serde(default)]
    comments: Vec<CommentInput>,
    #[serde(default)]
    comment_people: Vec<CommentPersonInput>,
    #[serde(default)]
    data_tables: Vec<DataTableInput>,
    #[serde(default)]
    freeze_panes: FreezePanesInput,
    #[serde(default)]
    show_gridlines: Option<bool>,
    #[serde(default)]
    tab_color: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ArrayFormulaInput {
    cell: String,
    range: String,
    #[serde(default)]
    attributes: std::collections::BTreeMap<String, String>,
}

fn default_sheet_visibility() -> String {
    "visible".to_owned()
}

#[derive(Debug, Deserialize)]
struct CommentPersonInput {
    id: String,
    #[serde(rename = "displayName")]
    display_name: String,
    #[serde(default, rename = "userId")]
    user_id: String,
    #[serde(default, rename = "providerId")]
    provider_id: String,
}

#[derive(Debug, Deserialize)]
struct CommentInput {
    id: String,
    #[serde(rename = "personId")]
    person_id: String,
    cell: String,
    text: String,
    timestamp: String,
    #[serde(default)]
    resolved: bool,
    #[serde(default)]
    replies: Vec<CommentReplyInput>,
}

#[derive(Debug, Deserialize)]
struct CommentReplyInput {
    id: String,
    #[serde(rename = "personId")]
    person_id: String,
    text: String,
    timestamp: String,
}

#[derive(Debug, Default, Deserialize)]
struct FreezePanesInput {
    #[serde(default)]
    rows: u32,
    #[serde(default)]
    columns: u16,
}

#[derive(Debug, Deserialize)]
struct FormatInput {
    range: String,
    #[serde(default)]
    font: Option<FontInput>,
    #[serde(default)]
    fill: Option<String>,
    #[serde(default)]
    horizontal_alignment: Option<String>,
    #[serde(default)]
    vertical_alignment: Option<String>,
    #[serde(default)]
    wrap_text: Option<bool>,
    #[serde(default)]
    number_format: Option<String>,
    #[serde(default)]
    borders: Option<BordersInput>,
}

#[derive(Debug, Deserialize)]
struct BordersInput {
    #[serde(default)]
    top: Option<BorderSideInput>,
    #[serde(default)]
    bottom: Option<BorderSideInput>,
    #[serde(default)]
    left: Option<BorderSideInput>,
    #[serde(default)]
    right: Option<BorderSideInput>,
}

#[derive(Debug, Deserialize)]
struct BorderSideInput {
    style: String,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FontInput {
    #[serde(default)]
    family: Option<String>,
    #[serde(default)]
    bold: Option<bool>,
    #[serde(default)]
    italic: Option<bool>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    size: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct MergeInput {
    range: String,
}

#[derive(Debug, Deserialize)]
struct ColumnWidthInput {
    column: String,
    width: f64,
}

#[derive(Debug, Deserialize)]
struct RowHeightInput {
    row_index: u32,
    height: f64,
}

#[derive(Debug, Deserialize)]
struct DataTableInput {
    range: String,
    #[serde(rename = "rowInput", default)]
    row_input: Option<String>,
    #[serde(rename = "columnInput", default)]
    column_input: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShapeAnchorFromInput {
    row: u32,
    col: u16,
    #[serde(default)]
    row_offset_px: u32,
    #[serde(default)]
    col_offset_px: u32,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShapeAnchorExtentInput {
    width_px: u32,
    height_px: u32,
}

#[derive(Debug, Default, Deserialize)]
struct ShapeAnchorInput {
    #[serde(default)]
    from: ShapeAnchorFromInput,
    #[serde(default)]
    extent: ShapeAnchorExtentInput,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShapeLineInput {
    style: Option<String>,
    fill: Option<String>,
    width: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShapeInput {
    #[serde(default)]
    cell: Option<String>,
    #[serde(default)]
    geometry: Option<String>,
    #[serde(default)]
    anchor: Option<ShapeAnchorInput>,
    #[serde(default)]
    fill: Option<String>,
    #[serde(default)]
    line: Option<ShapeLineInput>,
    #[serde(default)]
    text: String,
    #[serde(default = "default_shape_width")]
    width: u32,
    #[serde(default = "default_shape_height")]
    height: u32,
    #[serde(default)]
    alt_text: String,
}

fn default_shape_width() -> u32 {
    192
}
fn default_shape_height() -> u32 {
    120
}

#[derive(Debug, Deserialize)]
struct SparklineInput {
    #[serde(rename = "targetRange")]
    target_range: String,
    #[serde(rename = "sourceData")]
    source_data: String,
    #[serde(rename = "type")]
    sparkline_type: String,
    #[serde(rename = "seriesColor")]
    series_color: Option<String>,
    #[serde(rename = "negativeColor")]
    negative_color: Option<String>,
    #[serde(rename = "axisColor")]
    axis_color: Option<String>,
    #[serde(rename = "markersColor")]
    markers_color: Option<String>,
    #[serde(rename = "firstMarkerColor")]
    first_marker_color: Option<String>,
    #[serde(rename = "lastMarkerColor")]
    last_marker_color: Option<String>,
    #[serde(rename = "highMarkerColor")]
    high_marker_color: Option<String>,
    #[serde(rename = "lowMarkerColor")]
    low_marker_color: Option<String>,
    #[serde(rename = "displayHidden")]
    display_hidden: Option<bool>,
    #[serde(rename = "lineWeight")]
    line_weight: Option<f64>,
    markers: Option<SparklineMarkersInput>,
    axis: Option<SparklineAxisInput>,
}

#[derive(Debug, Default, Deserialize)]
struct SparklineMarkersInput {
    show: Option<bool>,
    high: Option<bool>,
    low: Option<bool>,
    first: Option<bool>,
    last: Option<bool>,
    negative: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
struct SparklineAxisInput {
    #[serde(rename = "showAxis")]
    show_axis: Option<bool>,
    #[serde(rename = "rightToLeft")]
    right_to_left: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct TableInput {
    name: String,
    range: String,
    #[serde(default = "default_true")]
    has_headers: bool,
    #[serde(default = "default_table_style")]
    style: String,
    #[serde(default)]
    show_totals: bool,
    #[serde(default)]
    show_banded_columns: bool,
    #[serde(default = "default_true")]
    show_banded_rows: bool,
    #[serde(default = "default_true")]
    show_filter_button: bool,
}

#[derive(Debug, Deserialize)]
struct AutoFilterInput {
    range: String,
    #[serde(default)]
    columns: Vec<AutoFilterColumnInput>,
}

#[derive(Debug, Deserialize)]
struct AutoFilterColumnInput {
    index: u16,
    #[serde(default)]
    values: Vec<Value>,
    #[serde(default, rename = "includeBlanks")]
    include_blanks: bool,
    #[serde(default)]
    operator: Option<String>,
    #[serde(default)]
    value: Option<Value>,
    #[serde(default)]
    operator2: Option<String>,
    #[serde(default)]
    value2: Option<Value>,
    #[serde(default)]
    logic: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PivotTableInput {
    #[serde(rename = "sourceRange")]
    source_range: String,
    destination: String,
    #[serde(default, rename = "rowFields")]
    row_fields: Vec<String>,
    #[serde(default, rename = "columnFields")]
    column_fields: Vec<String>,
    #[serde(default, rename = "filterFields")]
    filter_fields: Vec<String>,
    #[serde(default, rename = "valueFields")]
    value_fields: Vec<PivotValueFieldInput>,
    #[serde(default)]
    layout: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PivotValueFieldInput {
    field: String,
    #[serde(default = "default_pivot_function", rename = "function")]
    function: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default, rename = "numberFormat")]
    number_format: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportedPivotEditInput {
    sheet_index: usize,
    name: String,
    fields: ImportedPivotFieldsInput,
}

#[derive(Debug, Deserialize)]
struct ImportedPivotFieldsInput {
    #[serde(default)]
    rows: Vec<ImportedPivotFieldInput>,
    #[serde(default)]
    columns: Vec<ImportedPivotFieldInput>,
    #[serde(default)]
    filters: Vec<ImportedPivotFieldInput>,
    #[serde(default)]
    values: Vec<ImportedPivotValueFieldInput>,
}

#[derive(Debug, Deserialize)]
struct ImportedPivotFieldInput {
    index: usize,
    name: String,
}

#[derive(Debug, Deserialize)]
struct ImportedPivotValueFieldInput {
    index: usize,
    name: String,
    aggregation: String,
}

fn default_pivot_function() -> String {
    "sum".to_owned()
}

fn filter_criteria(operator: &str) -> Result<FilterCriteria, ArtifactError> {
    match operator {
        "equalTo" => Ok(FilterCriteria::EqualTo),
        "notEqualTo" => Ok(FilterCriteria::NotEqualTo),
        "greaterThan" => Ok(FilterCriteria::GreaterThan),
        "greaterThanOrEqualTo" => Ok(FilterCriteria::GreaterThanOrEqualTo),
        "lessThan" => Ok(FilterCriteria::LessThan),
        "lessThanOrEqualTo" => Ok(FilterCriteria::LessThanOrEqualTo),
        "beginsWith" => Ok(FilterCriteria::BeginsWith),
        "doesNotBeginWith" => Ok(FilterCriteria::DoesNotBeginWith),
        "endsWith" => Ok(FilterCriteria::EndsWith),
        "doesNotEndWith" => Ok(FilterCriteria::DoesNotEndWith),
        "contains" => Ok(FilterCriteria::Contains),
        "doesNotContain" => Ok(FilterCriteria::DoesNotContain),
        _ => Err(ArtifactError::new(
            "invalid_auto_filter",
            format!("unsupported filter operator: {operator}"),
        )),
    }
}

fn add_filter_list_value(
    condition: FilterCondition,
    value: &Value,
) -> Result<FilterCondition, ArtifactError> {
    match value {
        Value::String(value) => Ok(condition.add_list_filter(value.as_str())),
        Value::Number(value) => value
            .as_f64()
            .map(|value| condition.add_list_filter(value))
            .ok_or_else(|| {
                ArtifactError::new("invalid_auto_filter", "filter numbers must be finite")
            }),
        _ => Err(ArtifactError::new(
            "invalid_auto_filter",
            "list filter values must be strings or numbers",
        )),
    }
}

fn add_filter_custom_value(
    condition: FilterCondition,
    operator: &str,
    value: &Value,
) -> Result<FilterCondition, ArtifactError> {
    let criteria = filter_criteria(operator)?;
    match value {
        Value::String(value) => Ok(condition.add_custom_filter(criteria, value.as_str())),
        Value::Number(value) => value
            .as_f64()
            .map(|value| condition.add_custom_filter(criteria, value))
            .ok_or_else(|| {
                ArtifactError::new("invalid_auto_filter", "filter numbers must be finite")
            }),
        _ => Err(ArtifactError::new(
            "invalid_auto_filter",
            "custom filter values must be strings or numbers",
        )),
    }
}

fn build_auto_filter_condition(
    input: &AutoFilterColumnInput,
) -> Result<FilterCondition, ArtifactError> {
    if input.operator.is_none() {
        if input.values.is_empty() && !input.include_blanks {
            return Err(ArtifactError::new(
                "invalid_auto_filter",
                "list filter requires values or includeBlanks",
            ));
        }
        if input.operator2.is_some()
            || input.value.is_some()
            || input.value2.is_some()
            || input.logic.is_some()
        {
            return Err(ArtifactError::new(
                "invalid_auto_filter",
                "list and custom filter conditions cannot be combined",
            ));
        }
        let mut condition = FilterCondition::new();
        for value in &input.values {
            condition = add_filter_list_value(condition, value)?;
        }
        if input.include_blanks {
            condition = condition.add_list_blanks_filter();
        }
        return Ok(condition);
    }

    if !input.values.is_empty() || input.include_blanks {
        return Err(ArtifactError::new(
            "invalid_auto_filter",
            "list and custom filter conditions cannot be combined",
        ));
    }
    let operator = input.operator.as_deref().unwrap_or_default();
    let value = input.value.as_ref().ok_or_else(|| {
        ArtifactError::new("invalid_auto_filter", "custom filter value is required")
    })?;
    let mut condition = add_filter_custom_value(FilterCondition::new(), operator, value)?;
    match (&input.operator2, &input.value2) {
        (Some(operator2), Some(value2)) => {
            condition = add_filter_custom_value(condition, operator2, value2)?;
            match input.logic.as_deref().unwrap_or("and") {
                "and" => {}
                "or" => condition = condition.add_custom_boolean_or(),
                _ => {
                    return Err(ArtifactError::new(
                        "invalid_auto_filter",
                        "custom filter logic must be and or or",
                    ));
                }
            }
        }
        (None, None) if input.logic.is_none() => {}
        _ => {
            return Err(ArtifactError::new(
                "invalid_auto_filter",
                "second custom filter operator and value must be supplied together",
            ));
        }
    }
    Ok(condition)
}

#[derive(Debug, Deserialize)]
struct ChartInput {
    #[serde(rename = "type")]
    chart_type: String,
    position: String,
    series: Vec<ChartSeriesInput>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default, rename = "titleTextStyle")]
    title_text_style: Option<ChartTextStyleInput>,
    #[serde(default, rename = "xAxisTitle")]
    x_axis_title: Option<String>,
    #[serde(default, rename = "yAxisTitle")]
    y_axis_title: Option<String>,
    #[serde(default)]
    legend: Option<ChartLegendInput>,
    #[serde(default, rename = "xAxis")]
    x_axis: Option<ChartAxisInput>,
    #[serde(default, rename = "yAxis")]
    y_axis: Option<ChartAxisInput>,
    #[serde(default, rename = "dataLabels")]
    data_labels: Option<ChartDataLabelsInput>,
}

#[derive(Debug, Deserialize)]
struct ChartLegendInput {
    #[serde(default = "default_true")]
    visible: bool,
    #[serde(default)]
    position: Option<String>,
    #[serde(default, rename = "textStyle")]
    text_style: Option<ChartTextStyleInput>,
}

#[derive(Debug, Deserialize)]
struct ChartTextStyleInput {
    #[serde(default, rename = "fontSize")]
    font_size: Option<f64>,
    #[serde(default)]
    typeface: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    bold: Option<bool>,
    #[serde(default)]
    italic: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct ChartAxisInput {
    #[serde(default, rename = "numberFormatCode")]
    number_format_code: Option<String>,
    #[serde(default, rename = "numberFormatSourceLinked")]
    number_format_source_linked: Option<bool>,
    #[serde(default, rename = "tickLabelInterval")]
    tick_label_interval: Option<u16>,
    #[serde(default, rename = "minimumScale")]
    minimum_scale: Option<f64>,
    #[serde(default, rename = "maximumScale")]
    maximum_scale: Option<f64>,
    #[serde(default, rename = "majorUnit")]
    major_unit: Option<f64>,
    #[serde(default, rename = "textStyle")]
    text_style: Option<ChartTextStyleInput>,
}

#[derive(Debug, Deserialize)]
struct ChartDataLabelsInput {
    #[serde(default, rename = "showValue")]
    show_value: bool,
    #[serde(default, rename = "showCategoryName")]
    show_category_name: bool,
    #[serde(default, rename = "showSeriesName")]
    show_series_name: bool,
    #[serde(default, rename = "showPercentage")]
    show_percentage: bool,
    #[serde(default)]
    position: Option<String>,
    #[serde(default)]
    separator: Option<String>,
    #[serde(default, rename = "numberFormatCode")]
    number_format_code: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChartSeriesInput {
    #[serde(default)]
    name: Option<String>,
    categories: String,
    values: String,
    #[serde(default, rename = "bubbleSizes")]
    bubble_sizes: Option<String>,
    #[serde(default)]
    fill: Option<String>,
    #[serde(default)]
    line: Option<ChartSeriesLineInput>,
}

#[derive(Debug, Deserialize)]
struct ChartSeriesLineInput {
    #[serde(default)]
    fill: Option<String>,
    #[serde(default)]
    style: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    width: Option<f64>,
    #[serde(default, rename = "dashType")]
    dash_type: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_table_style() -> String {
    "TableStyleMedium2".to_owned()
}

fn table_style_from_name(name: &str) -> Option<TableStyle> {
    Some(match name {
        "TableStyleLight1" => TableStyle::Light1,
        "TableStyleLight2" => TableStyle::Light2,
        "TableStyleLight3" => TableStyle::Light3,
        "TableStyleLight4" => TableStyle::Light4,
        "TableStyleLight5" => TableStyle::Light5,
        "TableStyleLight6" => TableStyle::Light6,
        "TableStyleLight7" => TableStyle::Light7,
        "TableStyleLight8" => TableStyle::Light8,
        "TableStyleLight9" => TableStyle::Light9,
        "TableStyleLight10" => TableStyle::Light10,
        "TableStyleLight11" => TableStyle::Light11,
        "TableStyleLight12" => TableStyle::Light12,
        "TableStyleLight13" => TableStyle::Light13,
        "TableStyleLight14" => TableStyle::Light14,
        "TableStyleLight15" => TableStyle::Light15,
        "TableStyleLight16" => TableStyle::Light16,
        "TableStyleLight17" => TableStyle::Light17,
        "TableStyleLight18" => TableStyle::Light18,
        "TableStyleLight19" => TableStyle::Light19,
        "TableStyleLight20" => TableStyle::Light20,
        "TableStyleLight21" => TableStyle::Light21,
        "TableStyleMedium1" => TableStyle::Medium1,
        "TableStyleMedium2" => TableStyle::Medium2,
        "TableStyleMedium3" => TableStyle::Medium3,
        "TableStyleMedium4" => TableStyle::Medium4,
        "TableStyleMedium5" => TableStyle::Medium5,
        "TableStyleMedium6" => TableStyle::Medium6,
        "TableStyleMedium7" => TableStyle::Medium7,
        "TableStyleMedium8" => TableStyle::Medium8,
        "TableStyleMedium9" => TableStyle::Medium9,
        "TableStyleMedium10" => TableStyle::Medium10,
        "TableStyleMedium11" => TableStyle::Medium11,
        "TableStyleMedium12" => TableStyle::Medium12,
        "TableStyleMedium13" => TableStyle::Medium13,
        "TableStyleMedium14" => TableStyle::Medium14,
        "TableStyleMedium15" => TableStyle::Medium15,
        "TableStyleMedium16" => TableStyle::Medium16,
        "TableStyleMedium17" => TableStyle::Medium17,
        "TableStyleMedium18" => TableStyle::Medium18,
        "TableStyleMedium19" => TableStyle::Medium19,
        "TableStyleMedium20" => TableStyle::Medium20,
        "TableStyleMedium21" => TableStyle::Medium21,
        "TableStyleMedium22" => TableStyle::Medium22,
        "TableStyleMedium23" => TableStyle::Medium23,
        "TableStyleMedium24" => TableStyle::Medium24,
        "TableStyleMedium25" => TableStyle::Medium25,
        "TableStyleMedium26" => TableStyle::Medium26,
        "TableStyleMedium27" => TableStyle::Medium27,
        "TableStyleMedium28" => TableStyle::Medium28,
        "TableStyleDark1" => TableStyle::Dark1,
        "TableStyleDark2" => TableStyle::Dark2,
        "TableStyleDark3" => TableStyle::Dark3,
        "TableStyleDark4" => TableStyle::Dark4,
        "TableStyleDark5" => TableStyle::Dark5,
        "TableStyleDark6" => TableStyle::Dark6,
        "TableStyleDark7" => TableStyle::Dark7,
        "TableStyleDark8" => TableStyle::Dark8,
        "TableStyleDark9" => TableStyle::Dark9,
        "TableStyleDark10" => TableStyle::Dark10,
        "TableStyleDark11" => TableStyle::Dark11,
        _ => return None,
    })
}

pub fn run_xlsx(args: &[String]) -> Result<Value, ArtifactError> {
    let Some(operation) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "an xlsx operation is required",
        ));
    };
    let flags = cli::parse_flags(&args[1..])?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }

    match operation {
        "create" => create_xlsx(
            cli::required_flag(&flags, "input")?,
            cli::required_flag(&flags, "output")?,
        ),
        "read" => read_xlsx(cli::required_flag(&flags, "input")?),
        "validate" => validate_xlsx(cli::required_flag(&flags, "input")?),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown xlsx operation: {operation}"),
        )),
    }
}

#[derive(Clone, Copy)]
struct CellRange {
    first_row: u32,
    first_col: u16,
    last_row: u32,
    last_col: u16,
}

#[derive(Clone, Copy)]
struct NativeDataTable {
    result_range: CellRange,
    row_input: Option<(u32, u16)>,
    column_input: Option<(u32, u16)>,
}

fn parse_a1_range(reference: &str) -> Result<CellRange, ArtifactError> {
    let mut parts = reference.split(':');
    let first = parts.next().unwrap_or_default();
    let last = parts.next().unwrap_or(first);
    if parts.next().is_some() {
        return Err(ArtifactError::new(
            "invalid_range",
            format!("invalid A1 range: {reference}"),
        ));
    }
    let (first_row, first_col) = parse_cell_reference(first)?;
    let (last_row, last_col) = parse_cell_reference(last)?;
    if first_row > last_row || first_col > last_col {
        return Err(ArtifactError::new(
            "invalid_range",
            format!("range bounds are reversed: {reference}"),
        ));
    }
    Ok(CellRange {
        first_row,
        first_col,
        last_row,
        last_col,
    })
}

fn parse_cell_reference(reference: &str) -> Result<(u32, u16), ArtifactError> {
    let split = reference
        .char_indices()
        .find(|(_, character)| character.is_ascii_digit())
        .map(|(index, _)| index)
        .ok_or_else(|| ArtifactError::new("invalid_range", format!("invalid cell: {reference}")))?;
    let (column, row) = reference.split_at(split);
    let row = row
        .parse::<u32>()
        .map_err(|_| ArtifactError::new("invalid_range", format!("invalid row: {reference}")))?;
    if row == 0 {
        return Err(ArtifactError::new(
            "invalid_range",
            format!("row must be greater than zero: {reference}"),
        ));
    }
    Ok((row - 1, parse_column_reference(column)?))
}

fn cell_reference(row: u32, column: u16) -> String {
    format!("{}{}", ooxml::column_label(u32::from(column) + 1), row + 1)
}

fn range_reference(range: CellRange) -> String {
    format!(
        "{}:{}",
        cell_reference(range.first_row, range.first_col),
        cell_reference(range.last_row, range.last_col)
    )
}

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn append_xml_child(xml: &str, child: &str) -> Result<String, ArtifactError> {
    let close = xml.rfind("</").ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            "XML root closing element is missing",
        )
    })?;
    let mut output = String::with_capacity(xml.len() + child.len());
    output.push_str(&xml[..close]);
    output.push_str(child);
    output.push_str(&xml[close..]);
    Ok(output)
}

fn parse_column_reference(reference: &str) -> Result<u16, ArtifactError> {
    if reference.is_empty()
        || !reference
            .chars()
            .all(|character| character.is_ascii_alphabetic())
    {
        return Err(ArtifactError::new(
            "invalid_range",
            format!("invalid column: {reference}"),
        ));
    }
    let mut value = 0u32;
    for character in reference.chars() {
        value = value
            .checked_mul(26)
            .and_then(|value| {
                value.checked_add(character.to_ascii_uppercase() as u32 - 'A' as u32 + 1)
            })
            .ok_or_else(|| {
                ArtifactError::new("invalid_range", format!("column is too large: {reference}"))
            })?;
    }
    u16::try_from(value - 1).map_err(|_| {
        ArtifactError::new("invalid_range", format!("column is too large: {reference}"))
    })
}

fn parse_color(value: &str) -> Result<Color, ArtifactError> {
    let hex = value.strip_prefix('#').unwrap_or(value);
    if hex.len() != 6 || !hex.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err(ArtifactError::new(
            "invalid_format",
            format!("color must be a six-digit hex value: {value}"),
        ));
    }
    let value = u32::from_str_radix(hex, 16)
        .map_err(|_| ArtifactError::new("invalid_format", format!("invalid color: {value}")))?;
    Ok(Color::RGB(value))
}

fn parse_shape_color(value: &str) -> Result<Color, ArtifactError> {
    let name = value.trim();
    let theme_index = match name {
        "dk1" | "tx1" => Some(1),
        "lt1" | "bg1" => Some(0),
        "dk2" | "tx2" => Some(3),
        "lt2" | "bg2" => Some(2),
        "accent1" => Some(4),
        "accent2" => Some(5),
        "accent3" => Some(6),
        "accent4" => Some(7),
        "accent5" => Some(8),
        "accent6" => Some(9),
        _ => None,
    };
    if let Some(index) = theme_index {
        return Ok(Color::Theme(index, 0));
    }
    parse_color(name)
}

fn build_chart_font(input: &ChartTextStyleInput) -> Result<ChartFont, ArtifactError> {
    let mut font = ChartFont::new();
    if let Some(size) = input.font_size {
        if !size.is_finite() || size <= 0.0 || size > 512.0 {
            return Err(ArtifactError::new(
                "invalid_chart",
                "chart fontSize must be greater than 0 and at most 512 pixels",
            ));
        }
        font.set_size(size * 0.75);
    }
    if let Some(typeface) = &input.typeface {
        if typeface.trim().is_empty() || typeface.len() > 255 {
            return Err(ArtifactError::new(
                "invalid_chart",
                "chart typeface must be a non-empty string of at most 255 characters",
            ));
        }
        font.set_name(typeface);
    }
    if let Some(color) = &input.color {
        font.set_color(parse_color(color)?);
    }
    if input.bold == Some(true) {
        font.set_bold();
    }
    if input.italic == Some(true) {
        font.set_italic();
    }
    Ok(font)
}

fn parse_horizontal_alignment(value: &str) -> Result<FormatAlign, ArtifactError> {
    match value {
        "left" => Ok(FormatAlign::Left),
        "center" => Ok(FormatAlign::Center),
        "right" => Ok(FormatAlign::Right),
        _ => Err(ArtifactError::new(
            "invalid_format",
            format!("unsupported horizontal alignment: {value}"),
        )),
    }
}

fn parse_vertical_alignment(value: &str) -> Result<FormatAlign, ArtifactError> {
    match value {
        "top" => Ok(FormatAlign::Top),
        "center" => Ok(FormatAlign::VerticalCenter),
        "bottom" => Ok(FormatAlign::Bottom),
        _ => Err(ArtifactError::new(
            "invalid_format",
            format!("unsupported vertical alignment: {value}"),
        )),
    }
}

fn parse_border(value: &str) -> Result<FormatBorder, ArtifactError> {
    match value {
        "none" => Ok(FormatBorder::None),
        "thin" => Ok(FormatBorder::Thin),
        "medium" => Ok(FormatBorder::Medium),
        "dashed" => Ok(FormatBorder::Dashed),
        "dotted" => Ok(FormatBorder::Dotted),
        "thick" => Ok(FormatBorder::Thick),
        "double" => Ok(FormatBorder::Double),
        "hair" => Ok(FormatBorder::Hair),
        "mediumDashed" => Ok(FormatBorder::MediumDashed),
        "dashDot" => Ok(FormatBorder::DashDot),
        "mediumDashDot" => Ok(FormatBorder::MediumDashDot),
        "dashDotDot" => Ok(FormatBorder::DashDotDot),
        "mediumDashDotDot" => Ok(FormatBorder::MediumDashDotDot),
        "slantDashDot" => Ok(FormatBorder::SlantDashDot),
        _ => Err(ArtifactError::new(
            "invalid_format",
            format!("unsupported border style: {value}"),
        )),
    }
}

fn apply_border_side(
    format: Format,
    side: &BorderSideInput,
    apply_style: impl FnOnce(Format, FormatBorder) -> Format,
    apply_color: impl FnOnce(Format, Color) -> Format,
) -> Result<Format, ArtifactError> {
    let format = apply_style(format, parse_border(&side.style)?);
    match &side.color {
        Some(color) => Ok(apply_color(format, parse_color(color)?)),
        None => Ok(format),
    }
}

fn parse_pivot_function(value: &str) -> Result<PivotTableFunction, ArtifactError> {
    match value {
        "sum" => Ok(PivotTableFunction::Sum),
        "count" => Ok(PivotTableFunction::Count),
        "average" => Ok(PivotTableFunction::Average),
        "max" => Ok(PivotTableFunction::Max),
        "min" => Ok(PivotTableFunction::Min),
        "product" => Ok(PivotTableFunction::Product),
        "countNumbers" => Ok(PivotTableFunction::CountNumbers),
        "stdDev" => Ok(PivotTableFunction::StdDev),
        "stdDevP" => Ok(PivotTableFunction::StdDevP),
        "var" => Ok(PivotTableFunction::Var),
        "varP" => Ok(PivotTableFunction::VarP),
        _ => Err(ArtifactError::new(
            "invalid_pivot_table",
            format!("unsupported PivotTable aggregation: {value}"),
        )),
    }
}

fn build_format(input: &FormatInput) -> Result<Format, ArtifactError> {
    let mut format = Format::new();
    if let Some(font) = &input.font {
        if let Some(family) = &font.family {
            if family.is_empty() {
                return Err(ArtifactError::new(
                    "invalid_format",
                    "font family cannot be empty",
                ));
            }
            format = format.set_font_name(family);
        }
        if font.bold == Some(true) {
            format = format.set_bold();
        }
        if font.italic == Some(true) {
            format = format.set_italic();
        }
        if let Some(color) = &font.color {
            format = format.set_font_color(parse_color(color)?);
        }
        if let Some(size) = font.size {
            if !size.is_finite() || size <= 0.0 {
                return Err(ArtifactError::new(
                    "invalid_format",
                    "font size must be a positive finite number",
                ));
            }
            format = format.set_font_size(size);
        }
    }
    if let Some(fill) = &input.fill {
        format = format.set_background_color(parse_color(fill)?);
    }
    if let Some(alignment) = &input.horizontal_alignment {
        format = format.set_align(parse_horizontal_alignment(alignment)?);
    }
    if let Some(alignment) = &input.vertical_alignment {
        format = format.set_align(parse_vertical_alignment(alignment)?);
    }
    if input.wrap_text == Some(true) {
        format = format.set_text_wrap();
    }
    if let Some(number_format) = &input.number_format {
        if number_format.is_empty() {
            return Err(ArtifactError::new(
                "invalid_format",
                "number format cannot be empty",
            ));
        }
        format = format.set_num_format(number_format);
    }
    if let Some(borders) = &input.borders {
        if let Some(side) = &borders.top {
            format = apply_border_side(
                format,
                side,
                Format::set_border_top,
                Format::set_border_top_color,
            )?;
        }
        if let Some(side) = &borders.bottom {
            format = apply_border_side(
                format,
                side,
                Format::set_border_bottom,
                Format::set_border_bottom_color,
            )?;
        }
        if let Some(side) = &borders.left {
            format = apply_border_side(
                format,
                side,
                Format::set_border_left,
                Format::set_border_left_color,
            )?;
        }
        if let Some(side) = &borders.right {
            format = apply_border_side(
                format,
                side,
                Format::set_border_right,
                Format::set_border_right_color,
            )?;
        }
    }
    Ok(format)
}

fn formula_at(sheet: &SheetInput, row: usize, column: usize) -> Option<&str> {
    sheet
        .formulas
        .get(row)
        .and_then(|values| values.get(column))
        .and_then(Option::as_deref)
}

fn value_at(sheet: &SheetInput, row: usize, column: usize) -> Option<&Value> {
    sheet.rows.get(row).and_then(|values| values.get(column))
}

fn format_at<'a>(formats: &'a [(CellRange, Format)], row: u32, column: u16) -> Option<&'a Format> {
    formats.iter().rev().find_map(|(range, format)| {
        (range.first_row <= row
            && row <= range.last_row
            && range.first_col <= column
            && column <= range.last_col)
            .then_some(format)
    })
}

fn formula_result(value: Option<&Value>) -> Option<String> {
    match value {
        Some(Value::Null) | None => None,
        Some(Value::String(value)) => Some(value.clone()),
        Some(Value::Bool(value)) => Some(value.to_string()),
        Some(Value::Number(value)) => Some(value.to_string()),
        Some(Value::Array(_)) | Some(Value::Object(_)) => None,
    }
}

#[cfg(test)]
mod tests;
