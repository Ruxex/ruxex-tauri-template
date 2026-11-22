use super::*;

pub(super) fn read_xlsx_data_tables_from_xml(xml: &str) -> (Vec<Value>, bool) {
    let mut tables = Vec::new();
    let mut unsupported = false;
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find("<c ") {
        let cell_start = cursor + offset;
        let Some(open_end) = xml[cell_start..]
            .find('>')
            .map(|offset| cell_start + offset)
        else {
            unsupported = true;
            break;
        };
        let Some(close_offset) = xml[open_end + 1..].find("</c>") else {
            unsupported = true;
            break;
        };
        let cell_end = open_end + 1 + close_offset;
        let cell_attributes = ooxml::parse_attributes(&xml[cell_start + 3..open_end]);
        let cell_body = &xml[open_end + 1..cell_end];
        let formula = cell_body.find("<f").and_then(|formula_start| {
            let formula_open_end = cell_body[formula_start..].find('>')? + formula_start;
            let tag = &cell_body[formula_start..=formula_open_end];
            let attributes = ooxml::parse_attributes(
                tag.trim_start_matches("<f")
                    .trim_end_matches('>')
                    .trim_end_matches('/'),
            );
            attributes
                .get("t")
                .is_some_and(|kind| kind == "dataTable")
                .then_some(attributes)
        });
        if let Some(attributes) = formula {
            let supported_attributes = ["t", "ref", "dt2D", "dtr", "r1", "r2", "ca"];
            let two_dimensional = attributes
                .get("dt2D")
                .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
            let row_oriented = attributes
                .get("dtr")
                .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
            let valid_boolean_attributes = attributes.get("dt2D").is_none_or(|value| {
                ["0", "1", "true", "false"]
                    .iter()
                    .any(|valid| value.eq_ignore_ascii_case(valid))
            }) && attributes.get("dtr").is_none_or(|value| {
                ["0", "1", "true", "false"]
                    .iter()
                    .any(|valid| value.eq_ignore_ascii_case(valid))
            });
            let valid_shape = valid_boolean_attributes
                && attributes
                    .keys()
                    .all(|key| supported_attributes.contains(&key.as_str()))
                && attributes.contains_key("r1")
                && (two_dimensional == attributes.contains_key("r2"))
                && (!two_dimensional || !row_oriented);
            let parsed = (|| {
                if !valid_shape {
                    return None;
                }
                let cell = cell_attributes.get("r")?;
                let anchor = super::parse_cell_reference(&cell.replace('$', "")).ok()?;
                let result_range =
                    super::parse_a1_range(&attributes.get("ref")?.replace('$', "")).ok()?;
                let input_one =
                    super::parse_cell_reference(&attributes.get("r1")?.replace('$', "")).ok()?;
                let input_two = if two_dimensional {
                    Some(
                        super::parse_cell_reference(&attributes.get("r2")?.replace('$', ""))
                            .ok()?,
                    )
                } else {
                    None
                };
                if anchor != (result_range.first_row, result_range.first_col)
                    || result_range.first_row == 0
                    || result_range.first_col == 0
                    || (two_dimensional && result_range.last_row - result_range.first_row < 1)
                    || (two_dimensional && result_range.last_col - result_range.first_col < 1)
                    || (result_range.last_row - result_range.first_row + 1) as usize
                        * usize::from(result_range.last_col - result_range.first_col + 1)
                        > 10_000
                {
                    return None;
                }
                let full_range = super::CellRange {
                    first_row: result_range.first_row - 1,
                    first_col: result_range.first_col - 1,
                    last_row: result_range.last_row,
                    last_col: result_range.last_col,
                };
                let input_inside = |input: (u32, u16)| {
                    input.0 >= full_range.first_row
                        && input.0 <= full_range.last_row
                        && input.1 >= full_range.first_col
                        && input.1 <= full_range.last_col
                };
                if input_inside(input_one) || input_two.is_some_and(input_inside) {
                    return None;
                }
                let mut table = json!({ "range": super::range_reference(full_range) });
                if two_dimensional {
                    table["rowInput"] = json!(super::cell_reference(input_one.0, input_one.1));
                    let input_two = input_two?;
                    table["columnInput"] = json!(super::cell_reference(input_two.0, input_two.1));
                } else if row_oriented {
                    table["rowInput"] = json!(super::cell_reference(input_one.0, input_one.1));
                } else {
                    table["columnInput"] = json!(super::cell_reference(input_one.0, input_one.1));
                }
                Some(table)
            })();
            if let Some(table) = parsed {
                let overlaps_existing = tables.iter().any(|existing: &Value| {
                    let Some(existing_range) = existing.get("range").and_then(Value::as_str) else {
                        return true;
                    };
                    let (Ok(left), Ok(right)) = (
                        super::parse_a1_range(existing_range),
                        super::parse_a1_range(table["range"].as_str().unwrap_or_default()),
                    ) else {
                        return true;
                    };
                    left.first_row <= right.last_row
                        && left.last_row >= right.first_row
                        && left.first_col <= right.last_col
                        && left.last_col >= right.first_col
                });
                if overlaps_existing {
                    unsupported = true;
                } else {
                    tables.push(table);
                }
            } else {
                unsupported = true;
            }
        }
        cursor = cell_end + 4;
    }
    (tables, unsupported)
}

fn add_data_table_formula(xml: &str, table: NativeDataTable) -> Result<String, ArtifactError> {
    let anchor = cell_reference(table.result_range.first_row, table.result_range.first_col);
    let result_range = range_reference(table.result_range);
    let formula = match (table.row_input, table.column_input) {
        (Some(row_input), Some(column_input)) => format!(
            "<f t=\"dataTable\" ref=\"{result_range}\" dt2D=\"1\" r1=\"{}\" r2=\"{}\" ca=\"1\"/>",
            cell_reference(row_input.0, row_input.1),
            cell_reference(column_input.0, column_input.1),
        ),
        (Some(input), None) => format!(
            "<f t=\"dataTable\" ref=\"{result_range}\" dt2D=\"0\" dtr=\"1\" r1=\"{}\" ca=\"1\"/>",
            cell_reference(input.0, input.1),
        ),
        (None, Some(input)) => format!(
            "<f t=\"dataTable\" ref=\"{result_range}\" dt2D=\"0\" dtr=\"0\" r1=\"{}\" ca=\"1\"/>",
            cell_reference(input.0, input.1),
        ),
        (None, None) => {
            return Err(ArtifactError::new(
                "invalid_data_table",
                "data table requires at least one input cell",
            ));
        }
    };
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find("<c ") {
        let start = cursor + offset;
        let Some(tag_end_offset) = xml[start..].find('>') else {
            break;
        };
        let tag_end = start + tag_end_offset;
        let attrs = ooxml::parse_attributes(&xml[start + 3..tag_end]);
        if attrs
            .get("r")
            .is_some_and(|cell| cell.eq_ignore_ascii_case(&anchor))
        {
            let close = xml[tag_end + 1..]
                .find("</c>")
                .map(|offset| tag_end + 1 + offset)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_data_table",
                        format!("data-table result cell {anchor} is not serialized as a cell"),
                    )
                })?;
            let body = &xml[tag_end + 1..close];
            if body.contains("<f") {
                return Err(ArtifactError::new(
                    "invalid_data_table",
                    format!("data-table result cell {anchor} already contains a formula"),
                ));
            }
            let insertion = body.find("<v").unwrap_or(body.len());
            let mut patched = String::with_capacity(xml.len() + formula.len());
            patched.push_str(&xml[..tag_end + 1]);
            patched.push_str(&body[..insertion]);
            patched.push_str(&formula);
            patched.push_str(&body[insertion..]);
            patched.push_str(&xml[close..]);
            return Ok(patched);
        }
        cursor = tag_end + 1;
    }
    Err(ArtifactError::new(
        "invalid_data_table",
        format!("data-table result cell {anchor} was not written to the worksheet"),
    ))
}

pub(super) fn patch_native_data_tables(
    output_path: &str,
    tables: &[(usize, NativeDataTable)],
) -> Result<(), ArtifactError> {
    let source = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(source)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let temporary_path = format!("{output_path}.datatable.tmp");
    let mut writer = zip::ZipWriter::new(
        fs::File::create(&temporary_path)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?,
    );
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let name = entry.name().to_owned();
        let directory = entry.is_dir();
        let compression = entry.compression();
        let modified = entry.last_modified().unwrap_or_default();
        let mode = entry.unix_mode();
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        drop(entry);

        if name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml") {
            let sheet_index = name
                .strip_prefix("xl/worksheets/sheet")
                .and_then(|tail| tail.strip_suffix(".xml"))
                .and_then(|value| value.parse::<usize>().ok())
                .and_then(|value| value.checked_sub(1));
            if let Some(sheet_index) = sheet_index {
                for (table_sheet, table) in tables
                    .iter()
                    .filter(|(table_sheet, _)| *table_sheet == sheet_index)
                {
                    let xml = String::from_utf8(bytes).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_package", error.to_string())
                    })?;
                    bytes = add_data_table_formula(&xml, *table)?.into_bytes();
                    let _ = table_sheet;
                }
            }
        }

        let mut options = zip::write::SimpleFileOptions::default()
            .compression_method(compression)
            .last_modified_time(modified);
        if let Some(mode) = mode {
            options = options.unix_permissions(mode & 0o777);
        }
        if directory {
            writer
                .add_directory(name, options)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        } else {
            writer
                .start_file(name, options)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
            writer
                .write_all(&bytes)
                .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        }
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    let backup_path = format!("{output_path}.datatable.original");
    fs::rename(output_path, &backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    if let Err(error) = fs::rename(&temporary_path, output_path) {
        let _ = fs::rename(&backup_path, output_path);
        let _ = fs::remove_file(&temporary_path);
        return Err(ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    fs::remove_file(&backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    Ok(())
}
