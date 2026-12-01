use super::xlsx_drawings::escape_xml;
use super::*;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DrawingSeriesEdit {
    #[serde(default)]
    name: Option<String>,
    categories: String,
    values: String,
    #[serde(default)]
    bubble_sizes: Option<String>,
    category_values: Vec<Value>,
    value_values: Vec<Value>,
    #[serde(default)]
    bubble_size_values: Vec<Value>,
}

fn bubble_size_formula(sheet_name: &str, reference: &str) -> String {
    let quoted_sheet = if sheet_name
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        sheet_name.to_owned()
    } else {
        format!("'{}'", sheet_name.replace('\'', "''"))
    };
    let absolute_reference = reference
        .split(':')
        .map(|cell| {
            let cell = cell.replace('$', "");
            let split = cell
                .char_indices()
                .find(|(_, character)| character.is_ascii_digit())
                .map(|(index, _)| index)
                .unwrap_or(cell.len());
            format!("${}${}", &cell[..split], &cell[split..])
        })
        .collect::<Vec<_>>()
        .join(":");
    format!("{quoted_sheet}!{absolute_reference}")
}

pub(super) fn patch_native_bubble_charts(
    output_path: &str,
    charts: &[(usize, String, Vec<String>)],
) -> Result<(), ArtifactError> {
    let source = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(source)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut parts = BTreeMap::<String, Vec<u8>>::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        parts.insert(entry.name().to_owned(), bytes);
    }

    for (chart_index, sheet_name, bubble_sizes) in charts {
        let part_name = format!("xl/charts/chart{chart_index}.xml");
        let xml_bytes = parts.get_mut(&part_name).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("bubble chart part is missing: {part_name}"),
            )
        })?;
        let mut xml = String::from_utf8(std::mem::take(xml_bytes))
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        if !xml.contains("<c:scatterChart>") {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                format!("scatter chart structure is missing in {part_name}"),
            ));
        }
        xml = xml.replacen("<c:scatterChart>", "<c:bubbleChart>", 1);
        xml = xml.replacen("</c:scatterChart>", "</c:bubbleChart>", 1);
        while let Some(start) = xml.find("<c:scatterStyle") {
            let end = xml[start..]
                .find('>')
                .map(|offset| start + offset + 1)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_ooxml_package",
                        format!("scatter style is malformed in {part_name}"),
                    )
                })?;
            xml.replace_range(start..end, "");
        }

        let mut cursor = 0usize;
        for bubble_size in bubble_sizes {
            let start = xml[cursor..]
                .find("<c:ser>")
                .map(|offset| cursor + offset)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_ooxml_package",
                        format!("bubble chart series are missing in {part_name}"),
                    )
                })?;
            let end = xml[start..]
                .find("</c:ser>")
                .map(|offset| start + offset + "</c:ser>".len())
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_ooxml_package",
                        format!("bubble chart series are malformed in {part_name}"),
                    )
                })?;
            let series = &xml[start..end];
            let y_end = series
                .find("</c:yVal>")
                .map(|offset| start + offset + "</c:yVal>".len())
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_ooxml_package",
                        format!("bubble chart Y values are missing in {part_name}"),
                    )
                })?;
            let size_xml = format!(
                "<c:bubbleSize><c:numRef><c:f>{}</c:f></c:numRef></c:bubbleSize>",
                xml_escape(&bubble_size_formula(sheet_name, bubble_size)),
            );
            xml.insert_str(y_end, &size_xml);
            cursor = end + size_xml.len();
        }
        *xml_bytes = xml.into_bytes();
    }

    let temporary_path = format!("{output_path}.bubble.tmp");
    let mut writer = zip::ZipWriter::new(
        fs::File::create(&temporary_path)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?,
    );
    for (name, bytes) in parts {
        writer
            .start_file(name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;

    let backup_path = format!("{output_path}.bubble.original");
    fs::rename(output_path, &backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    if let Err(error) = fs::rename(&temporary_path, output_path) {
        let _ = fs::rename(&backup_path, output_path);
        let _ = fs::remove_file(&temporary_path);
        return Err(ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    fs::remove_file(backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    Ok(())
}

fn replace_title_runs(title_xml: &str, title: &str) -> Result<String, ArtifactError> {
    let mut output = title_xml.to_owned();
    let mut cursor = 0usize;
    let mut replaced = false;
    let escaped_title = escape_xml(title);
    loop {
        let Some(relative_start) = output[cursor..].find("<a:t") else {
            break;
        };
        let start = cursor + relative_start;
        let text_start = output[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart title text is malformed")
            })?;
        let text_end = output[text_start..]
            .find("</a:t>")
            .map(|offset| text_start + offset)
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart title text is malformed")
            })?;
        let replacement = if replaced { "" } else { escaped_title.as_str() };
        let next_cursor = text_start + replacement.len() + "</a:t>".len();
        output.replace_range(text_start..text_end, replacement);
        replaced = true;
        cursor = next_cursor;
        if cursor > output.len() {
            break;
        }
    }
    if !replaced && !title.is_empty() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "chart title has no editable rich-text run",
        ));
    }
    Ok(output)
}

pub(super) fn patch_chart_title(xml: &str, title: &str) -> Result<String, ArtifactError> {
    if let Some(start) = xml.find("<c:title") {
        let end = xml[start..]
            .find("</c:title>")
            .map(|offset| start + offset + "</c:title>".len())
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart title XML is malformed")
            })?;
        if title.is_empty() {
            let mut output = xml.to_owned();
            output.replace_range(start..end, "");
            return Ok(output);
        }
        let title_xml = replace_title_runs(&xml[start..end], title)?;
        let mut output = xml.to_owned();
        output.replace_range(start..end, &title_xml);
        return Ok(output);
    }
    if title.is_empty() {
        return Ok(xml.to_owned());
    }
    let insertion = xml
        .find("<c:plotArea")
        .ok_or_else(|| ArtifactError::new("lossy_export_refused", "chart plot area is missing"))?;
    let title_xml = format!(
        "<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:layout/></c:title>",
        escape_xml(title),
    );
    let mut output = xml.to_owned();
    output.insert_str(insertion, &title_xml);
    Ok(output)
}

fn absolute_cell_reference(row: u32, column: u16) -> String {
    format!(
        "${}${}",
        ooxml::column_label(u32::from(column) + 1),
        row + 1
    )
}

fn chart_formula(sheet_name: &str, reference: &str) -> Result<String, ArtifactError> {
    let (sheet, range_reference) = reference
        .rsplit_once('!')
        .unwrap_or((sheet_name, reference));
    let sheet = sheet
        .strip_prefix('\'')
        .and_then(|value| value.strip_suffix('\''))
        .map(|value| value.replace("''", "'"))
        .unwrap_or_else(|| sheet.to_owned());
    let range = parse_a1_range(range_reference)?;
    let quoted_sheet = if sheet
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        sheet
    } else {
        format!("'{}'", sheet.replace('\'', "''"))
    };
    Ok(format!(
        "{quoted_sheet}!{}:{}",
        absolute_cell_reference(range.first_row, range.first_col),
        absolute_cell_reference(range.last_row, range.last_col),
    ))
}

fn chart_cache_xml(tag: &str, values: &[Value], format_code: Option<&str>) -> String {
    let mut points = String::new();
    for (index, value) in values.iter().enumerate() {
        if value.is_null() {
            continue;
        }
        let Some(value) = value.as_str().map(str::to_owned).or_else(|| {
            value
                .as_number()
                .map(ToString::to_string)
                .or_else(|| value.as_bool().map(|value| value.to_string()))
        }) else {
            continue;
        };
        points.push_str(&format!(
            "<c:pt idx=\"{index}\"><c:v>{}</c:v></c:pt>",
            escape_xml(&value),
        ));
    }
    let format_code = format_code
        .map(|value| format!("<c:formatCode>{}</c:formatCode>", escape_xml(value)))
        .unwrap_or_default();
    format!(
        "<c:{tag}>{format_code}<c:ptCount val=\"{}\"/>{points}</c:{tag}>",
        values.len(),
    )
}

fn replace_tag_text(xml: &str, tag: &str, value: &str) -> Option<String> {
    let open_prefix = format!("<{tag}");
    let open_start = xml.find(&open_prefix)?;
    let text_start = xml[open_start..].find('>')? + open_start + 1;
    let close = format!("</{tag}>");
    let text_end = xml[text_start..].find(&close)? + text_start;
    let mut output = xml.to_owned();
    output.replace_range(text_start..text_end, &escape_xml(value));
    Some(output)
}

fn replace_xml_fragment(xml: &str, old: &str, new: &str) -> Result<String, ArtifactError> {
    let start = xml.find(old).ok_or_else(|| {
        ArtifactError::new(
            "lossy_export_refused",
            "chart XML element could not be located",
        )
    })?;
    let mut output = xml.to_owned();
    output.replace_range(start..start + old.len(), new);
    Ok(output)
}

fn patch_series_reference(
    series_xml: &str,
    child_name: &str,
    sheet_name: &str,
    formula: &str,
    values: &[Value],
) -> Result<String, ArtifactError> {
    let child = ooxml::blocks(series_xml, child_name)
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                format!("chart series is missing {child_name}"),
            )
        })?;
    let reference_tag = if child.contains("<c:strRef") {
        "c:strRef"
    } else if child.contains("<c:numRef") {
        "c:numRef"
    } else {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            format!("chart series {child_name} is not a direct range reference"),
        ));
    };
    let reference = ooxml::blocks(&child, reference_tag)
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new("lossy_export_refused", "chart reference XML is malformed")
        })?;
    let formula = chart_formula(sheet_name, formula)?;
    let mut updated_reference = replace_tag_text(&reference, "c:f", &formula).ok_or_else(|| {
        ArtifactError::new("lossy_export_refused", "chart reference formula is missing")
    })?;
    let cache_tag = if updated_reference.contains("<c:strCache") {
        "c:strCache"
    } else if updated_reference.contains("<c:numCache") {
        "c:numCache"
    } else if reference_tag == "c:strRef" {
        "c:strCache"
    } else {
        "c:numCache"
    };
    let old_cache = ooxml::blocks(&updated_reference, cache_tag)
        .into_iter()
        .next();
    let format_code = old_cache
        .as_deref()
        .and_then(|cache| ooxml::text_values(cache, "c:formatCode").first().cloned());
    let replacement_cache = chart_cache_xml(
        cache_tag.strip_prefix("c:").unwrap_or(cache_tag),
        values,
        format_code
            .as_deref()
            .or_else(|| (cache_tag == "c:numCache").then_some("General")),
    );
    if let Some(old_cache) = old_cache {
        updated_reference =
            replace_xml_fragment(&updated_reference, &old_cache, &replacement_cache)?;
    } else {
        let formula_end = updated_reference.find("</c:f>").ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                "chart reference formula is malformed",
            )
        })? + "</c:f>".len();
        updated_reference.insert_str(formula_end, &replacement_cache);
    }
    let updated_child = replace_xml_fragment(&child, &reference, &updated_reference)?;
    replace_xml_fragment(series_xml, &child, &updated_child)
}

fn patch_series_name(series_xml: &str, name: Option<&str>) -> Result<String, ArtifactError> {
    let Some(name) = name else {
        return ooxml::blocks(series_xml, "c:tx")
            .into_iter()
            .next()
            .map_or_else(
                || Ok(series_xml.to_owned()),
                |tx| replace_xml_fragment(series_xml, &tx, ""),
            );
    };
    if let Some(tx) = ooxml::blocks(series_xml, "c:tx").into_iter().next() {
        let updated_tx = replace_tag_text(&tx, "c:v", name).ok_or_else(|| {
            ArtifactError::new("lossy_export_refused", "chart series name is not editable")
        })?;
        return replace_xml_fragment(series_xml, &tx, &updated_tx);
    }
    let mut output = series_xml.to_owned();
    let insertion = output
        .find("</c:order>")
        .map(|position| position + "</c:order>".len())
        .ok_or_else(|| {
            ArtifactError::new("lossy_export_refused", "chart series order is missing")
        })?;
    output.insert_str(
        insertion,
        &format!("<c:tx><c:v>{}</c:v></c:tx>", escape_xml(name)),
    );
    Ok(output)
}

fn patch_series_index(series_xml: &str, index: usize) -> Result<String, ArtifactError> {
    let mut output = series_xml.to_owned();
    for tag in ["c:idx", "c:order"] {
        let open = format!("<{tag}");
        let start = output.find(&open).ok_or_else(|| {
            ArtifactError::new("lossy_export_refused", "chart series index is missing")
        })?;
        let value_start = output[start..]
            .find("val=\"")
            .map(|offset| start + offset + "val=\"".len())
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart series index is malformed")
            })?;
        let value_end = output[value_start..]
            .find('\"')
            .map(|offset| value_start + offset)
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart series index is malformed")
            })?;
        output.replace_range(value_start..value_end, &index.to_string());
    }
    Ok(output)
}

fn patch_one_series(
    template: &str,
    edit: &DrawingSeriesEdit,
    index: usize,
    sheet_name: &str,
) -> Result<String, ArtifactError> {
    let mut updated = patch_series_name(template, edit.name.as_deref())?;
    let category_tag = if updated.contains("<c:xVal") {
        "c:xVal"
    } else {
        "c:cat"
    };
    let value_tag = if updated.contains("<c:yVal") {
        "c:yVal"
    } else {
        "c:val"
    };
    updated = patch_series_reference(
        &updated,
        category_tag,
        sheet_name,
        &edit.categories,
        &edit.category_values,
    )?;
    updated = patch_series_reference(
        &updated,
        value_tag,
        sheet_name,
        &edit.values,
        &edit.value_values,
    )?;
    if let Some(bubble_sizes) = &edit.bubble_sizes {
        updated = patch_series_reference(
            &updated,
            "c:bubbleSize",
            sheet_name,
            bubble_sizes,
            &edit.bubble_size_values,
        )?;
    } else if updated.contains("<c:bubbleSize") {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "bubble chart series cannot remove their size range during a data rebind",
        ));
    }
    patch_series_index(&updated, index)
}

pub(super) fn patch_chart_series(
    xml: &str,
    sheet_name: &str,
    series_edits: &[DrawingSeriesEdit],
) -> Result<String, ArtifactError> {
    let original_series = ooxml::blocks(xml, "c:ser");
    if original_series.is_empty() || series_edits.is_empty() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported chart edits require at least one existing and one replacement series",
        ));
    }
    let mut output = xml.to_owned();
    let mut cursor = 0usize;
    for (original_index, original) in original_series.iter().enumerate() {
        let start = output[cursor..]
            .find(original)
            .map(|offset| cursor + offset)
            .ok_or_else(|| {
                ArtifactError::new("xlsx_write_error", "chart series could not be located")
            })?;
        if let Some(edit) = series_edits.get(original_index) {
            let updated = patch_one_series(original, edit, original_index, sheet_name)?;
            output.replace_range(start..start + original.len(), &updated);
            cursor = start + updated.len();
        } else {
            output.replace_range(start..start + original.len(), "");
            cursor = start;
        }
    }
    if series_edits.len() > original_series.len() {
        let template = original_series
            .last()
            .expect("non-empty series checked above");
        let mut additions = String::new();
        for (index, edit) in series_edits.iter().enumerate().skip(original_series.len()) {
            additions.push_str(&patch_one_series(template, edit, index, sheet_name)?);
        }
        output.insert_str(cursor, &additions);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn edit(name: &str, categories: &str, values: &str) -> DrawingSeriesEdit {
        serde_json::from_value(json!({
            "name": name,
            "categories": categories,
            "values": values,
            "categoryValues": ["Q1", "Q2"],
            "valueValues": [12, 18]
        }))
        .unwrap()
    }

    #[test]
    fn chart_title_edits_escape_text_replace_runs_and_remove_or_insert_titles() {
        let chart = "<c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Old</a:t></a:r><a:r><a:t>Title</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea/></c:chart>";
        let updated = patch_chart_title(chart, "Revenue < Q2 & Q3").unwrap();
        assert!(updated.contains("Revenue &lt; Q2 &amp; Q3"));
        assert!(updated.contains("<a:t></a:t>"));
        assert!(!updated.contains("<a:t>Old</a:t>"));
        let removed = patch_chart_title(&updated, "").unwrap();
        assert!(!removed.contains("<c:title"));
        let inserted = patch_chart_title("<c:chart><c:plotArea/></c:chart>", "Quarterly").unwrap();
        assert!(inserted.contains("<c:title>"));
        assert!(inserted.contains("<a:t>Quarterly</a:t>"));
        assert!(patch_chart_title("<c:chart/>", "Title").is_err());
        assert!(
            patch_chart_title("<c:chart><c:title><c:tx/></c:title><c:plotArea/>", "Title").is_err()
        );
    }

    #[test]
    fn chart_series_rebinding_updates_names_formulas_caches_and_series_count() {
        let series = "<c:ser><c:idx val=\"7\"/><c:order val=\"7\"/><c:tx><c:strRef><c:f>Sheet1!B1</c:f><c:strCache><c:ptCount val=\"1\"/><c:pt idx=\"0\"><c:v>Old name</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>Sheet1!A2:A3</c:f><c:strCache><c:ptCount val=\"2\"/><c:pt idx=\"0\"><c:v>Old 1</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!B2:B3</c:f><c:numCache><c:formatCode>0.0</c:formatCode><c:ptCount val=\"2\"/><c:pt idx=\"0\"><c:v>1</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>";
        let chart = format!("<c:chart><c:lineChart>{series}</c:lineChart></c:chart>");
        let updated = patch_chart_series(
            &chart,
            "Sales Data",
            &[
                edit("Current Revenue", "A2:A3", "B2:B3"),
                edit("Prior Revenue", "C2:C3", "D2:D3"),
            ],
        )
        .unwrap();
        assert_eq!(updated.matches("<c:ser>").count(), 2);
        assert!(updated.contains("<c:idx val=\"0\"/><c:order val=\"0\"/>"));
        assert!(updated.contains("<c:idx val=\"1\"/><c:order val=\"1\"/>"));
        assert!(updated.contains("<c:v>Current Revenue</c:v>"));
        assert!(updated.contains("<c:v>Prior Revenue</c:v>"));
        assert!(updated.contains("'Sales Data'!$A$2:$A$3"));
        assert!(updated.contains("<c:formatCode>0.0</c:formatCode>"));
        assert!(updated.contains("<c:v>18</c:v>"));
        let removed = patch_chart_series(&chart, "Sheet1", &[edit("", "A2:A3", "B2:B3")]).unwrap();
        assert!(!removed.contains("<c:v>Old name</c:v>"));
        assert!(patch_chart_series(&chart, "Sheet1", &[]).is_err());
        assert!(
            patch_chart_series("<c:lineChart/>", "Sheet1", &[edit("x", "A1:A2", "B1:B2")]).is_err()
        );
        assert!(chart_formula("Sheet1", "A0:A2").is_err());
    }
}
