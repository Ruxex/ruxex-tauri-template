use super::*;

#[path = "xlsx_reader_array_formulas.rs"]
mod array_formulas;
#[path = "xlsx_reader_conditional_formats.rs"]
mod conditional_formats;
#[path = "xlsx_reader_dates.rs"]
mod dates;
#[path = "xlsx_reader_lossiness.rs"]
mod lossiness;
#[path = "xlsx_reader_shared_formulas.rs"]
mod shared_formulas;
#[path = "xlsx_styles.rs"]
mod xlsx_styles;
use self::dates::excel_serial_to_json;
#[cfg(test)]
pub(super) use self::xlsx_styles::read_default_format;
use self::xlsx_styles::{
    StyleCatalog, is_default_writer_theme, read_style_catalog, style_color, theme_rgb,
};
pub(super) use array_formulas::read_xlsx_array_formulas;
#[cfg(test)]
pub(super) use conditional_formats::conditional_dxf_format;
pub(super) use dates::iso_datetime_to_excel_serial;
#[cfg(test)]
pub(super) use lossiness::read_lossy_features;
pub(super) use shared_formulas::expand_shared_formula_groups;

fn open_xlsx(path: &str) -> Result<Xlsx<std::io::BufReader<fs::File>>, ArtifactError> {
    open_workbook(path).map_err(|error| {
        ArtifactError::new("xlsx_read_error", format!("failed to read {path}: {error}"))
    })
}

fn read_xlsx_sheet_visibilities(input_path: &str) -> Result<Vec<String>, ArtifactError> {
    let xml = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    Ok(ooxml::elements(&xml, "sheet")
        .into_iter()
        .map(|sheet| match sheet.get("state").map(String::as_str) {
            Some("hidden") => "hidden".to_owned(),
            Some("veryHidden") => "veryHidden".to_owned(),
            _ => "visible".to_owned(),
        })
        .collect())
}

pub(super) fn read_xlsx_uses_1904_epoch(input_path: &str) -> Result<bool, ArtifactError> {
    let xml = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let attributes = ooxml::elements(&xml, "workbookPr")
        .into_iter()
        .next()
        .unwrap_or_default();
    Ok(attributes
        .get("date1904")
        .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true")))
}

fn read_xlsx_calculation(input_path: &str) -> Result<Value, ArtifactError> {
    let xml = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let attributes = ooxml::elements(&xml, "calcPr")
        .into_iter()
        .next()
        .unwrap_or_default();
    let enabled = attributes
        .get("iterate")
        .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
    let max_iterations = attributes
        .get("iterateCount")
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(100);
    let max_change = attributes
        .get("iterateDelta")
        .and_then(|value| value.parse::<f64>().ok())
        .unwrap_or(0.001);
    if max_iterations == 0
        || max_iterations > 32_767
        || !max_change.is_finite()
        || max_change <= 0.0
    {
        return Err(ArtifactError::new(
            "invalid_calculation_settings",
            "workbook iteration settings are outside supported limits",
        ));
    }
    Ok(
        json!({ "iteration": { "enabled": enabled, "maxIterations": max_iterations, "maxChange": max_change } }),
    )
}

pub fn read_xlsx(input_path: &str) -> Result<Value, ArtifactError> {
    if Path::new(input_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("xls"))
    {
        let mut workbook: Xls<std::io::BufReader<fs::File>> =
            open_workbook(input_path).map_err(|error| {
                ArtifactError::new(
                    "xls_read_error",
                    format!("failed to read {input_path}: {error}"),
                )
            })?;
        let sheets = read_legacy_xls_sheets(&mut workbook)?;
        return Ok(json!({ "ok": true, "format": "xls", "sheets": sheets }));
    }
    let mut workbook = open_xlsx(input_path)?;
    let uses_1904_epoch = read_xlsx_uses_1904_epoch(input_path)?;
    let threaded_comments = super::xlsx_comments::read_threaded_comment_package(input_path)?;
    let mut sheets = read_sheets(&mut workbook, input_path, uses_1904_epoch)?;
    for (index, sheet) in sheets.iter_mut().enumerate() {
        sheet["comments"] = json!(
            threaded_comments
                .sheets
                .get(index)
                .cloned()
                .unwrap_or_default()
        );
    }
    let defined_names = read_xlsx_defined_names(input_path, &workbook.sheet_names())?;
    let calculation = read_xlsx_calculation(input_path)?;
    let preservable_drawing_parts = super::xlsx_drawings::preservable_drawing_parts(input_path)?;
    let preservable_pivot_tables =
        super::xlsx_pivot_preservation::has_preservable_pivot_tables(input_path)?;
    let preservable_hyperlinks = super::xlsx_hyperlinks::preservable_hyperlinks(input_path)?;
    let preservable_external_links =
        super::xlsx_external_links::preservable_external_links(input_path)?;
    let lossy_features = lossiness::read_lossy_features(input_path)?;
    Ok(json!({
        "ok": true,
        "format": "xlsx",
        "sheets": sheets,
        "dateSystem1904": uses_1904_epoch,
        "commentPeople": threaded_comments.people,
        "definedNames": defined_names,
        "calculation": calculation,
        "lossyFeatures": lossy_features,
        "preservableDrawingParts": preservable_drawing_parts,
        "preservablePivotTables": preservable_pivot_tables,
        "preservableHyperlinks": preservable_hyperlinks,
        "preservableExternalLinks": preservable_external_links,
    }))
}

fn xml_section<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    let start = xml.find(&format!("<{name}"))?;
    let open_end = xml[start..].find('>')? + start + 1;
    let close = xml[open_end..].find(&format!("</{name}>"))? + open_end;
    Some(&xml[open_end..close])
}

fn xml_blocks<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let marker = format!("<{name}");
    let close_marker = format!("</{name}>");
    let mut cursor = 0;
    let mut blocks = Vec::new();
    while let Some(offset) = xml[cursor..].find(&marker) {
        let start = cursor + offset;
        let after_name = start + marker.len();
        if xml[after_name..]
            .chars()
            .next()
            .is_some_and(|ch| ch.is_ascii_alphanumeric() || ch == ':' || ch == '_')
        {
            cursor = after_name;
            continue;
        }
        let Some(open_end) = xml[start..].find('>').map(|offset| start + offset + 1) else {
            break;
        };
        if xml[start..open_end].ends_with("/>") {
            blocks.push(&xml[start..open_end]);
            cursor = open_end;
            continue;
        }
        let Some(close_start) = xml[open_end..]
            .find(&close_marker)
            .map(|offset| open_end + offset)
        else {
            break;
        };
        let close_end = close_start + close_marker.len();
        blocks.push(&xml[start..close_end]);
        cursor = close_end;
    }
    blocks
}

fn decode_xml_attribute(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

pub fn validate_xlsx(input_path: &str) -> Result<Value, ArtifactError> {
    if Path::new(input_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("xls"))
    {
        let mut workbook: Xls<std::io::BufReader<fs::File>> =
            open_workbook(input_path).map_err(|error| {
                ArtifactError::new(
                    "xls_read_error",
                    format!("failed to read {input_path}: {error}"),
                )
            })?;
        let sheets = workbook
            .sheet_names()
            .iter()
            .map(|name| {
                let range = workbook.worksheet_range(name).map_err(|error| {
                    ArtifactError::new("xls_read_error", format!("failed to read {name}: {error}"))
                })?;
                let (rows, columns) = range.get_size();
                Ok(json!({ "name": name, "rows": rows, "columns": columns }))
            })
            .collect::<Result<Vec<_>, ArtifactError>>()?;
        return Ok(json!({ "ok": true, "valid": true, "format": "xls", "sheets": sheets }));
    }
    let mut workbook = open_xlsx(input_path)?;
    let sheets = workbook
        .sheet_names()
        .iter()
        .map(|name| {
            let range = workbook.worksheet_range(name).map_err(|error| {
                ArtifactError::new("xlsx_read_error", format!("failed to read {name}: {error}"))
            })?;
            let (rows, columns) = range.get_size();
            Ok(json!({
                "name": name,
                "rows": rows,
                "columns": columns,
            }))
        })
        .collect::<Result<Vec<_>, ArtifactError>>()?;
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": "xlsx",
        "sheets": sheets,
    }))
}

fn read_legacy_xls_sheets(
    workbook: &mut Xls<std::io::BufReader<fs::File>>,
) -> Result<Vec<Value>, ArtifactError> {
    workbook
        .sheet_names()
        .iter()
        .map(|name| {
            let range = workbook.worksheet_range(name).map_err(|error| {
                ArtifactError::new("xls_read_error", format!("failed to read {name}: {error}"))
            })?;
            let (row_count, column_count) = range.get_size();
            let (start_row, start_column) = range.start().unwrap_or_default();
            let total_rows = start_row as usize + row_count;
            let total_columns = start_column as usize + column_count;
            let rows = (0..total_rows)
                .map(|row_index| {
                    Value::Array(
                        (0..total_columns)
                            .map(|column_index| {
                                let relative_row = row_index.checked_sub(start_row as usize);
                                let relative_column =
                                    column_index.checked_sub(start_column as usize);
                                match (relative_row, relative_column) {
                                    (Some(row), Some(column)) => {
                                        data_to_json(range.get((row, column)), false)
                                    }
                                    _ => Value::Null,
                                }
                            })
                            .collect(),
                    )
                })
                .collect::<Vec<_>>();
            Ok(json!({
                "name": name,
                "rows": rows,
                "formulas": [],
                "formats": [],
                "merges": [],
                "tables": [],
                "charts": [],
                "images": [],
                "columnWidths": [],
            }))
        })
        .collect()
}

fn read_sheets<R: std::io::Read + std::io::Seek>(
    workbook: &mut Xlsx<R>,
    input_path: &str,
    uses_1904_epoch: bool,
) -> Result<Vec<Value>, ArtifactError> {
    let style_catalog = read_style_catalog(input_path)?;
    let visibilities = read_xlsx_sheet_visibilities(input_path)?;
    workbook
        .sheet_names()
        .iter()
        .enumerate()
        .map(|(sheet_index, name)| {
            let sheet_xml = read_xlsx_zip_text(
                input_path,
                &format!("xl/worksheets/sheet{}.xml", sheet_index + 1),
            )?
            .unwrap_or_default();
            let array_formula_metadata = array_formulas::read_xlsx_array_formulas(&sheet_xml);
            let range = workbook.worksheet_range(name).map_err(|error| {
                ArtifactError::new("xlsx_read_error", format!("failed to read {name}: {error}"))
            })?;
            let (row_count, column_count) = range.get_size();
            let (start_row, start_column) = range.start().unwrap_or_default();
            let (array_rows, array_columns) = array_formula_metadata
                .as_deref()
                .and_then(array_formulas::array_formula_extent)
                .unwrap_or_default();
            let total_rows = (start_row as usize + row_count).max(array_rows);
            let total_columns = (start_column as usize + column_count).max(array_columns);
            let mut rows = Vec::with_capacity(total_rows);
            for row_index in 0..total_rows {
                let mut row = Vec::with_capacity(total_columns);
                for column_index in 0..total_columns {
                    let relative_row = row_index.checked_sub(start_row as usize);
                    let relative_column = column_index.checked_sub(start_column as usize);
                    let value = match (relative_row, relative_column) {
                        (Some(row), Some(column)) => range.get((row, column)),
                        _ => None,
                    };
                    row.push(data_to_json(value, uses_1904_epoch));
                }
                rows.push(Value::Array(row));
            }
            let metadata = read_xlsx_sheet_metadata(input_path, sheet_index, name, &style_catalog)?;
            let visibility = visibilities
                .get(sheet_index)
                .map(String::as_str)
                .unwrap_or("visible");
            let pivot_tables = read_xlsx_pivot_tables(input_path, sheet_index)?;
            let data_tables = super::xlsx_data_tables::read_xlsx_data_tables_from_xml(&sheet_xml).0;
            let formulas = read_xlsx_formulas(input_path, sheet_index, total_rows, total_columns)?;
            Ok(json!({
                "name": name,
                "visibility": visibility,
                "rows": rows,
                "formulas": formulas,
                "arrayFormulas": array_formula_metadata.unwrap_or_default(),
                "formats": metadata.formats,
                "defaultFormat": style_catalog.default_format.clone(),
                "merges": metadata.merges,
                "tables": metadata.tables,
                "charts": metadata.charts,
                "images": metadata.images,
                "columnWidths": metadata.column_widths,
                "freezePanes": metadata.freeze_panes,
                "showGridlines": metadata.show_gridlines,
                "tabColor": metadata.tab_color,
                "rowHeights": metadata.row_heights,
                "dataValidations": metadata.data_validations,
                "conditionalFormats": metadata.conditional_formats,
                "autoFilter": metadata.auto_filter,
                "hiddenRows": metadata.hidden_rows,
                "hiddenColumns": metadata.hidden_columns,
                "pivotTables": pivot_tables,
                "dataTables": data_tables,
                "notes": metadata.notes,
            }))
        })
        .collect()
}

#[derive(Default)]
struct XlsxSheetMetadata {
    formats: Vec<Value>,
    merges: Vec<Value>,
    tables: Vec<Value>,
    charts: Vec<Value>,
    images: Vec<Value>,
    column_widths: Vec<Value>,
    freeze_panes: Value,
    show_gridlines: bool,
    tab_color: Option<String>,
    row_heights: Vec<Value>,
    data_validations: Vec<Value>,
    conditional_formats: Vec<Value>,
    auto_filter: Option<Value>,
    hidden_rows: Vec<u32>,
    hidden_columns: Vec<u16>,
    notes: Vec<Value>,
}

fn validation_boolean(
    attributes: &std::collections::HashMap<String, String>,
    key: &str,
    default: bool,
) -> bool {
    attributes
        .get(key)
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(default)
}

fn column_is_hidden(attributes: &std::collections::HashMap<String, String>) -> bool {
    validation_boolean(attributes, "hidden", false)
        || attributes
            .get("width")
            .and_then(|value| value.parse::<f64>().ok())
            .is_some_and(|width| width == 0.0)
}

fn parse_inline_validation_list(value: &str) -> Option<Vec<String>> {
    let inner = value.strip_prefix('"')?.strip_suffix('"')?;
    let mut values = Vec::new();
    let mut current = String::new();
    let mut chars = inner.chars().peekable();
    while let Some(character) = chars.next() {
        match character {
            '"' if chars.peek() == Some(&'"') => {
                chars.next();
                current.push('"');
            }
            '"' => return None,
            ',' => values.push(std::mem::take(&mut current)),
            _ => current.push(character),
        }
    }
    values.push(current);
    if values.iter().any(|value| value.len() > 255) {
        return None;
    }
    Some(values)
}

fn xlsx_validation_blocks(sheet_xml: &str) -> Vec<String> {
    xlsx_element_blocks(sheet_xml, "dataValidation")
}

fn xlsx_element_blocks(sheet_xml: &str, tag: &str) -> Vec<String> {
    let opening = format!("<{tag}");
    let closing = format!("</{tag}>");
    let mut cursor = 0;
    let mut blocks = Vec::new();
    while let Some(offset) = sheet_xml[cursor..].find(&opening) {
        let start = cursor + offset;
        let suffix = sheet_xml[start + opening.len()..].chars().next();
        let valid_suffix = match suffix {
            Some('>') | Some('/') => true,
            Some(character) => character.is_ascii_whitespace(),
            None => false,
        };
        if !valid_suffix {
            cursor = start + opening.len();
            continue;
        }
        let Some(open_end_offset) = sheet_xml[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_offset;
        if sheet_xml[start..open_end].trim_end().ends_with('/') {
            blocks.push(sheet_xml[start..=open_end].to_owned());
            cursor = open_end + 1;
            continue;
        }
        let content_start = open_end + 1;
        let Some(close_offset) = sheet_xml[content_start..].find(&closing) else {
            break;
        };
        let end = content_start + close_offset + closing.len();
        blocks.push(sheet_xml[start..end].to_owned());
        cursor = end;
    }
    blocks
}

pub(super) fn parse_xlsx_auto_filter(sheet_xml: &str) -> (Option<Value>, bool) {
    let Some(attributes) = ooxml::elements(sheet_xml, "autoFilter").into_iter().next() else {
        return (None, false);
    };
    let Some(range) = attributes.get("ref") else {
        return (None, true);
    };
    let Ok(range_bounds) = parse_a1_range(range) else {
        return (None, true);
    };
    let Some(block) = ooxml::blocks(sheet_xml, "autoFilter").into_iter().next() else {
        return (Some(json!({ "range": range, "columns": [] })), false);
    };
    if !xlsx_element_blocks(&block, "sortState").is_empty()
        || !xlsx_element_blocks(&block, "extLst").is_empty()
    {
        return (Some(json!({ "range": range, "columns": [] })), true);
    }
    let mut columns = Vec::new();
    let mut unsupported = false;
    for filter_column in ooxml::elements(&block, "filterColumn") {
        let Some(index) = filter_column
            .get("colId")
            .and_then(|value| value.parse::<u16>().ok())
        else {
            unsupported = true;
            continue;
        };
        if index > range_bounds.last_col - range_bounds.first_col
            || validation_boolean(&filter_column, "hiddenButton", false)
            || filter_column
                .get("showButton")
                .is_some_and(|value| value == "0" || value.eq_ignore_ascii_case("false"))
        {
            unsupported = true;
            continue;
        }
        // Select the filter payload that belongs to this column by scanning its own block.
        let column_block = xlsx_element_blocks(&block, "filterColumn")
            .into_iter()
            .find(|candidate| {
                ooxml::elements(candidate, "filterColumn")
                    .first()
                    .and_then(|attrs| attrs.get("colId"))
                    .and_then(|value| value.parse::<u16>().ok())
                    == Some(index)
            });
        let Some(column_block) = column_block else {
            unsupported = true;
            continue;
        };
        let list_block = xlsx_element_blocks(&column_block, "filters")
            .into_iter()
            .next();
        let custom_block = xlsx_element_blocks(&column_block, "customFilters")
            .into_iter()
            .next();
        if list_block.is_some() && custom_block.is_some() {
            unsupported = true;
            continue;
        }
        if let Some(list_block) = list_block {
            if !xlsx_element_blocks(&list_block, "dateGroupItem").is_empty() {
                unsupported = true;
                continue;
            }
            let values = ooxml::elements(&list_block, "filter")
                .into_iter()
                .filter_map(|filter| {
                    filter
                        .get("val")
                        .map(|value| json!(decode_xml_attribute(value)))
                })
                .collect::<Vec<_>>();
            let include_blanks = ooxml::elements(&list_block, "filters")
                .first()
                .is_some_and(|attrs| validation_boolean(attrs, "blank", false));
            if values.is_empty() && !include_blanks {
                unsupported = true;
                continue;
            }
            columns.push(
                json!({ "column": index, "values": values, "includeBlanks": include_blanks }),
            );
        } else if let Some(custom_block) = custom_block {
            let custom_attributes = ooxml::elements(&custom_block, "customFilters")
                .into_iter()
                .next()
                .unwrap_or_default();
            let filters = ooxml::elements(&custom_block, "customFilter");
            if filters.is_empty() || filters.len() > 2 {
                unsupported = true;
                continue;
            }
            let mut parsed = Vec::new();
            for filter in filters {
                let operator = match filter
                    .get("operator")
                    .map(String::as_str)
                    .unwrap_or("equal")
                {
                    "equal" => "equalTo",
                    "notEqual" => "notEqualTo",
                    "greaterThan" => "greaterThan",
                    "greaterThanOrEqual" | "greaterThanOrEqualTo" => "greaterThanOrEqualTo",
                    "lessThan" => "lessThan",
                    "lessThanOrEqual" | "lessThanOrEqualTo" => "lessThanOrEqualTo",
                    _ => {
                        unsupported = true;
                        break;
                    }
                };
                let Some(value) = filter.get("val") else {
                    unsupported = true;
                    break;
                };
                let value = decode_xml_attribute(value);
                let value = value
                    .parse::<f64>()
                    .ok()
                    .filter(|number| number.is_finite())
                    .map_or_else(|| json!(value), |number| json!(number));
                parsed.push((operator, value));
            }
            if unsupported || parsed.is_empty() {
                continue;
            }
            let mut column = serde_json::Map::new();
            column.insert("column".to_owned(), json!(index));
            column.insert("operator".to_owned(), json!(parsed[0].0));
            column.insert("value".to_owned(), parsed[0].1.clone());
            if let Some((operator, value)) = parsed.get(1) {
                column.insert("operator2".to_owned(), json!(operator));
                column.insert("value2".to_owned(), value.clone());
                column.insert(
                    "logic".to_owned(),
                    json!(if validation_boolean(&custom_attributes, "and", false) {
                        "and"
                    } else {
                        "or"
                    }),
                );
            }
            columns.push(Value::Object(column));
        } else {
            unsupported = true;
        }
    }
    (
        Some(json!({ "range": range, "columns": columns })),
        unsupported,
    )
}

fn supported_filter_database(
    input_path: &str,
    workbook_xml: &str,
    block: &str,
) -> Result<bool, ArtifactError> {
    let attributes = ooxml::parse_attributes(block);
    let Some(sheet_index) = attributes
        .get("localSheetId")
        .and_then(|value| value.parse::<usize>().ok())
    else {
        return Ok(false);
    };
    let Some(sheet_name) = ooxml::elements(workbook_xml, "sheet")
        .get(sheet_index)
        .and_then(|sheet| sheet.get("name"))
        .map(|name| decode_xml_attribute(name))
    else {
        return Ok(false);
    };
    let Some(open_end) = block.find('>') else {
        return Ok(false);
    };
    let Some(close_start) = block.rfind("</definedName>") else {
        return Ok(false);
    };
    let formula = decode_xml_attribute(&block[open_end + 1..close_start]);
    let Some((formula_sheet, formula_range)) = formula.rsplit_once('!') else {
        return Ok(false);
    };
    let formula_sheet = formula_sheet.trim_matches('\'').replace("''", "'");
    if !formula_sheet.eq_ignore_ascii_case(&sheet_name) {
        return Ok(false);
    }
    let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let sheet_xml = read_xlsx_zip_text(input_path, &sheet_path)?.unwrap_or_default();
    let (auto_filter, unsupported) = parse_xlsx_auto_filter(&sheet_xml);
    if unsupported {
        return Ok(false);
    }
    let Some(auto_filter) = auto_filter else {
        return Ok(false);
    };
    let Some(range) = auto_filter.get("range").and_then(Value::as_str) else {
        return Ok(false);
    };
    Ok(formula_range
        .replace('$', "")
        .eq_ignore_ascii_case(&range.replace('$', "")))
}

pub(super) fn parse_xlsx_data_validations(sheet_xml: &str) -> (Vec<Value>, bool) {
    let mut validations = Vec::new();
    let mut unsupported = false;
    for block in xlsx_validation_blocks(sheet_xml) {
        let Some(open_end) = block.find('>') else {
            unsupported = true;
            continue;
        };
        let attributes =
            ooxml::parse_attributes(block["<dataValidation".len()..open_end].trim_end_matches('/'));
        let Some(range) = attributes
            .get("sqref")
            .filter(|range| range.split_whitespace().count() == 1)
        else {
            unsupported = true;
            continue;
        };
        if parse_a1_range(range).is_err() {
            unsupported = true;
            continue;
        }
        let kind = match attributes
            .get("type")
            .map(String::as_str)
            .unwrap_or_default()
        {
            "list" => "list",
            "whole" => "whole",
            "decimal" => "decimal",
            "date" => "date",
            "time" => "time",
            "textLength" => "textLength",
            "custom" => "custom",
            _ => {
                unsupported = true;
                continue;
            }
        };
        let formulas =
            ["formula1", "formula2"].map(|tag| ooxml::text_values(&block, tag).into_iter().next());
        let mut rule = serde_json::Map::new();
        rule.insert("type".to_owned(), json!(kind));
        if kind == "list" {
            let Some(formula) = formulas[0].as_deref() else {
                unsupported = true;
                continue;
            };
            if formula.len() > 8192 {
                unsupported = true;
                continue;
            }
            if formula.starts_with('"') {
                if let Some(values) = parse_inline_validation_list(formula) {
                    rule.insert("values".to_owned(), json!(values));
                } else {
                    unsupported = true;
                    continue;
                }
            } else {
                rule.insert(
                    "formula1".to_owned(),
                    json!(if formula.starts_with('=') {
                        formula.to_owned()
                    } else {
                        format!("={formula}")
                    }),
                );
            }
        } else {
            let Some(formula1) = formulas[0].as_deref() else {
                unsupported = true;
                continue;
            };
            if kind == "custom" || kind == "date" || kind == "time" {
                if formula1.len() > 8192 {
                    unsupported = true;
                    continue;
                }
                rule.insert(
                    "formula1".to_owned(),
                    json!(if formula1.starts_with('=') {
                        formula1.to_owned()
                    } else {
                        format!("={formula1}")
                    }),
                );
                if let Some(formula2) = formulas[1].as_deref() {
                    if formula2.len() > 8192 {
                        unsupported = true;
                        continue;
                    }
                    rule.insert(
                        "formula2".to_owned(),
                        json!(if formula2.starts_with('=') {
                            formula2.to_owned()
                        } else {
                            format!("={formula2}")
                        }),
                    );
                }
            } else {
                let Ok(first) = formula1.parse::<f64>() else {
                    unsupported = true;
                    continue;
                };
                if !first.is_finite()
                    || (kind == "whole"
                        && (first.fract() != 0.0
                            || first < i32::MIN as f64
                            || first > i32::MAX as f64))
                    || (kind == "textLength"
                        && (first.fract() != 0.0 || first < 0.0 || first > u32::MAX as f64))
                {
                    unsupported = true;
                    continue;
                }
                rule.insert("formula1".to_owned(), json!(first));
                if let Some(formula2) = formulas[1].as_deref() {
                    let Ok(second) = formula2.parse::<f64>() else {
                        unsupported = true;
                        continue;
                    };
                    if !second.is_finite()
                        || (kind == "whole"
                            && (second.fract() != 0.0
                                || second < i32::MIN as f64
                                || second > i32::MAX as f64))
                        || (kind == "textLength"
                            && (second.fract() != 0.0 || second < 0.0 || second > u32::MAX as f64))
                    {
                        unsupported = true;
                        continue;
                    }
                    rule.insert("formula2".to_owned(), json!(second));
                }
            }
            if kind != "custom" {
                let operator = attributes
                    .get("operator")
                    .map(String::as_str)
                    .unwrap_or("between");
                if !matches!(
                    operator,
                    "between"
                        | "notBetween"
                        | "equal"
                        | "notEqual"
                        | "greaterThan"
                        | "greaterThanOrEqual"
                        | "lessThan"
                        | "lessThanOrEqual"
                ) || (matches!(operator, "between" | "notBetween") && formulas[1].is_none())
                {
                    unsupported = true;
                    continue;
                }
                rule.insert("operator".to_owned(), json!(operator));
            }
        }
        let mut validation = serde_json::Map::new();
        validation.insert("range".to_owned(), json!(range));
        validation.insert("rule".to_owned(), Value::Object(rule));
        if let Some(value) = attributes.get("promptTitle") {
            validation.insert("inputTitle".to_owned(), json!(decode_xml_attribute(value)));
        }
        if let Some(value) = attributes.get("prompt") {
            validation.insert(
                "inputMessage".to_owned(),
                json!(decode_xml_attribute(value)),
            );
        }
        if let Some(value) = attributes.get("errorTitle") {
            validation.insert("errorTitle".to_owned(), json!(decode_xml_attribute(value)));
        }
        if let Some(value) = attributes.get("error") {
            validation.insert(
                "errorMessage".to_owned(),
                json!(decode_xml_attribute(value)),
            );
        }
        if let Some(value) = attributes.get("errorStyle") {
            validation.insert("errorStyle".to_owned(), json!(value));
        }
        if attributes
            .get("errorStyle")
            .is_some_and(|value| !matches!(value.as_str(), "stop" | "warning" | "information"))
            || attributes
                .get("promptTitle")
                .is_some_and(|value| value.chars().count() > 32)
            || attributes
                .get("errorTitle")
                .is_some_and(|value| value.chars().count() > 32)
            || attributes
                .get("prompt")
                .is_some_and(|value| value.chars().count() > 255)
            || attributes
                .get("error")
                .is_some_and(|value| value.chars().count() > 255)
        {
            unsupported = true;
            continue;
        }
        validation.insert(
            "showInputMessage".to_owned(),
            json!(validation_boolean(&attributes, "showInputMessage", false)),
        );
        validation.insert(
            "showErrorAlert".to_owned(),
            json!(validation_boolean(&attributes, "showErrorMessage", false)),
        );
        validation.insert(
            "ignoreBlank".to_owned(),
            json!(validation_boolean(&attributes, "allowBlank", false)),
        );
        if validation_boolean(&attributes, "showDropDown", false) {
            validation.insert("showDropdown".to_owned(), json!(false));
        }
        validations.push(Value::Object(validation));
    }
    (validations, unsupported)
}

fn read_xlsx_sheet_metadata(
    input_path: &str,
    sheet_index: usize,
    sheet_name: &str,
    style_catalog: &StyleCatalog,
) -> Result<XlsxSheetMetadata, ArtifactError> {
    let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let sheet_xml = read_xlsx_zip_text(input_path, &sheet_path)?.unwrap_or_default();
    let mut metadata = XlsxSheetMetadata {
        show_gridlines: true,
        notes: super::xlsx_notes::read_xlsx_notes(input_path, sheet_index)?,
        ..XlsxSheetMetadata::default()
    };
    metadata.data_validations = parse_xlsx_data_validations(&sheet_xml).0;
    metadata.conditional_formats =
        conditional_formats::parse_xlsx_conditional_formats(input_path, &sheet_xml)?.0;
    metadata.auto_filter = parse_xlsx_auto_filter(&sheet_xml).0;
    metadata.hidden_rows = ooxml::elements(&sheet_xml, "row")
        .into_iter()
        .filter_map(|row| {
            let index = row.get("r")?.parse::<u32>().ok()?.checked_sub(1)?;
            validation_boolean(&row, "hidden", false).then_some(index)
        })
        .collect();
    if let Some(attributes) = ooxml::elements(&sheet_xml, "sheetView").first()
        && attributes
            .get("showGridLines")
            .is_some_and(|value| value == "0" || value.eq_ignore_ascii_case("false"))
    {
        metadata.show_gridlines = false;
    }
    if let Some(pane) = ooxml::elements(&sheet_xml, "pane").first() {
        metadata.freeze_panes = json!({
            "rows": pane.get("ySplit").and_then(|value| value.parse::<u32>().ok()).unwrap_or(0),
            "columns": pane.get("xSplit").and_then(|value| value.parse::<u16>().ok()).unwrap_or(0),
        });
    } else {
        metadata.freeze_panes = json!({ "rows": 0, "columns": 0 });
    }
    for attributes in ooxml::elements(&sheet_xml, "row") {
        if let (Some(row), Some(height)) = (attributes.get("r"), attributes.get("ht"))
            && let (Ok(row), Ok(height)) = (row.parse::<u32>(), height.parse::<f64>())
            && row > 0
            && height.is_finite()
        {
            metadata
                .row_heights
                .push(json!({ "rowIndex": row - 1, "height": height }));
        }
    }
    for reference in ooxml::attribute_values(&sheet_xml, "mergeCell", "ref") {
        metadata.merges.push(json!({"range": reference}));
    }
    if let Some(tab_color) = ooxml::elements(&sheet_xml, "tabColor").first()
        && let Some(color) = tab_color.get("rgb")
        && color.len() == 8
    {
        metadata.tab_color = Some(format!("#{}", &color[2..]));
    }
    for attributes in ooxml::elements(&sheet_xml, "col") {
        if column_is_hidden(&attributes)
            && let (Some(min), Some(max)) = (
                attributes
                    .get("min")
                    .and_then(|value| value.parse::<u32>().ok()),
                attributes
                    .get("max")
                    .and_then(|value| value.parse::<u32>().ok()),
            )
            && min > 0
            && max >= min
            && max <= 16_384
        {
            metadata
                .hidden_columns
                .extend((min - 1..max).map(|column| column as u16));
        }
        if let (Some(min), Some(max), Some(width)) = (
            attributes
                .get("min")
                .and_then(|value| value.parse::<u32>().ok()),
            attributes
                .get("max")
                .and_then(|value| value.parse::<u32>().ok()),
            attributes
                .get("width")
                .and_then(|value| value.parse::<f64>().ok()),
        ) && width.is_finite()
            && width > 0.0
        {
            metadata.column_widths.push(json!({
                "column": format!("{}:{}", ooxml::column_label(min), ooxml::column_label(max)),
                "width": width,
            }));
        }
    }
    metadata.hidden_columns.sort_unstable();
    metadata.hidden_columns.dedup();
    for attributes in ooxml::elements(&sheet_xml, "c ") {
        if let (Some(cell), Some(style_index)) = (
            attributes.get("r"),
            attributes
                .get("s")
                .and_then(|value| value.parse::<usize>().ok()),
        ) {
            if let Some(style) = style_catalog.get(style_index) {
                let mut format = style.clone();
                if let Some(object) = format.as_object_mut() {
                    object.insert("range".to_owned(), json!(cell));
                }
                metadata.formats.push(format);
            } else {
                metadata
                    .formats
                    .push(json!({"range": cell, "styleIndex": style_index}));
            }
        }
    }

    let relationships_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
    let relationships = read_xlsx_zip_text(input_path, &relationships_path)?.unwrap_or_default();
    for relation in ooxml::elements(&relationships, "Relationship") {
        let target = relation.get("Target").cloned().unwrap_or_default();
        if target.contains("table") {
            let table_path = ooxml::normalize_target(&target, "xl/worksheets");
            if let Some(table_xml) = read_xlsx_zip_text(input_path, &table_path)? {
                if let Some(table) = ooxml::elements(&table_xml, "table").first() {
                    let table_style = ooxml::elements(&table_xml, "tableStyleInfo")
                        .first()
                        .cloned()
                        .unwrap_or_default();
                    metadata.tables.push(json!({
                        "name": table.get("name").cloned().unwrap_or_else(|| "Table".to_string()),
                        "range": table.get("ref").cloned().unwrap_or_default(),
                        "hasHeaders": table.get("headerRowCount").map_or(true, |value| value != "0"),
                        "style": table_style.get("name").cloned().unwrap_or_else(default_table_style),
                        "showTotals": table.get("totalsRowCount").is_some_and(|value| value == "1"),
                        "showBandedColumns": table_style.get("showColumnStripes").is_some_and(|value| value == "1"),
                        "showBandedRows": table_style.get("showRowStripes").is_none_or(|value| value != "0"),
                        "showFilterButton": table_xml.contains("<autoFilter"),
                    }));
                }
            }
        } else if target.contains("drawing") {
            let drawing_path = ooxml::normalize_target(&target, "xl/worksheets");
            metadata
                .charts
                .extend(super::xlsx_charts::read_drawing_charts(
                    input_path,
                    &drawing_path,
                    sheet_name,
                )?);
            metadata
                .images
                .extend(super::xlsx_images::read_drawing_images_for_sheet(
                    input_path,
                    &drawing_path,
                )?);
        }
    }
    Ok(metadata)
}

pub(super) use super::xlsx_pivot_tables::read_xlsx_pivot_tables;

fn read_xlsx_formulas(
    input_path: &str,
    sheet_index: usize,
    rows: usize,
    columns: usize,
) -> Result<Vec<Vec<Value>>, ArtifactError> {
    let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let xml = read_xlsx_zip_text(input_path, &sheet_path)?.unwrap_or_default();
    let mut formulas = vec![vec![Value::Null; columns]; rows];
    let shared_formulas = expand_shared_formula_groups(&xml);
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find("<c ") {
        let start = cursor + offset;
        let Some(tag_end_offset) = xml[start..].find('>') else {
            break;
        };
        let tag_end = start + tag_end_offset;
        let attributes = ooxml::parse_attributes(&xml[start + 3..tag_end]);
        let Some(cell) = attributes.get("r") else {
            cursor = tag_end + 1;
            continue;
        };
        let Some(close_offset) = xml[tag_end + 1..].find("</c>") else {
            break;
        };
        let body_end = tag_end + 1 + close_offset;
        let body = &xml[tag_end + 1..body_end];
        if let Some(formula_start) = body.find("<f") {
            if let Some(formula_open_end_offset) = body[formula_start..].find('>') {
                let formula_open_end = formula_start + formula_open_end_offset;
                let formula = body[formula_open_end + 1..].find("</f>").map(|end| {
                    decode_xml_attribute(&body[formula_open_end + 1..formula_open_end + 1 + end])
                });
                let formula_attributes =
                    ooxml::elements(&body[formula_start..formula_open_end + 1], "f")
                        .into_iter()
                        .next()
                        .unwrap_or_default();
                if formula_attributes.get("t").map(String::as_str) != Some("shared")
                    && let Some(formula) = formula
                {
                    if let Ok(range) = parse_a1_range(cell) {
                        if (range.first_row as usize) < rows && (range.first_col as usize) < columns
                        {
                            formulas[range.first_row as usize][range.first_col as usize] =
                                json!(format!("={formula}"));
                        }
                    }
                }
            }
        }
        cursor = body_end + 4;
    }
    if let Some(shared_formulas) = shared_formulas {
        for (cell, formula) in shared_formulas {
            if let Ok(range) = parse_a1_range(&cell)
                && (range.first_row as usize) < rows
                && (range.first_col as usize) < columns
            {
                formulas[range.first_row as usize][range.first_col as usize] =
                    json!(format!("={formula}"));
            }
        }
    }
    Ok(formulas)
}

fn read_xlsx_defined_names(
    input_path: &str,
    sheet_names: &[String],
) -> Result<Vec<Value>, ArtifactError> {
    let Some(xml) = read_xlsx_zip_text(input_path, "xl/workbook.xml")? else {
        return Ok(Vec::new());
    };
    let mut defined_names = Vec::new();
    for block in xml_blocks(&xml, "definedName") {
        let Some(open_end) = block.find('>').map(|index| index + 1) else {
            continue;
        };
        let attributes = ooxml::parse_attributes(&block[..open_end]);
        let Some(name) = attributes
            .get("name")
            .map(|value| decode_xml_attribute(value))
        else {
            continue;
        };
        if name.starts_with("_xlnm.") {
            continue;
        }
        let scope = attributes
            .get("localSheetId")
            .and_then(|value| value.parse::<usize>().ok())
            .and_then(|index| sheet_names.get(index))
            .cloned();
        let Some(close_start) = block.rfind("</definedName>") else {
            continue;
        };
        let formula = decode_xml_attribute(&block[open_end..close_start]);
        if formula.trim().is_empty() {
            continue;
        }
        defined_names.push(json!({
            "name": name,
            "refersTo": if formula.starts_with('=') { formula } else { format!("={formula}") },
            "scope": scope,
        }));
    }
    Ok(defined_names)
}

pub(super) fn read_xlsx_zip_text(
    input_path: &str,
    part_path: &str,
) -> Result<Option<String>, ArtifactError> {
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "xlsx_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let Ok(entry) = archive.by_name(part_path) else {
        return Ok(None);
    };
    let mut contents = Vec::new();
    entry
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut contents)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    if contents.len() > 2 * 1024 * 1024 {
        return Err(ArtifactError::new(
            "xlsx_read_error",
            format!("{part_path} exceeds the 2 MiB XML limit"),
        ));
    }
    Ok(Some(String::from_utf8_lossy(&contents).into_owned()))
}

pub(super) fn data_to_json(cell: Option<&Data>, uses_1904_epoch: bool) -> Value {
    match cell {
        None | Some(Data::Empty) => Value::Null,
        Some(Data::String(value)) => json!(value),
        Some(Data::Float(value))
            if value.fract() == 0.0 && *value >= i64::MIN as f64 && *value <= i64::MAX as f64 =>
        {
            json!(*value as i64)
        }
        Some(Data::Float(value)) => json!(value),
        Some(Data::Int(value)) => json!(value),
        Some(Data::Bool(value)) => json!(value),
        Some(Data::DateTime(value)) => json!(value.as_f64()),
        Some(Data::DateTimeIso(value)) => iso_datetime_to_excel_serial(value, uses_1904_epoch)
            .map_or_else(|| json!(value), excel_serial_to_json),
        Some(Data::DurationIso(value)) => json!(value),
        Some(Data::Error(value)) => json!(format!("{value:?}")),
    }
}
