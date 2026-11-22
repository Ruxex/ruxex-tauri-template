use super::*;

pub(super) fn read_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    read_docx(cli::required_flag(&flags, "input")?)
}

pub fn read_docx(input_path: &str) -> Result<Value, ArtifactError> {
    validate_docx_package(input_path)?;
    let file = File::open(input_path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;
    let mut result = shared_ooxml::read_ooxml("docx", input_path)?;
    let diagnostics = advanced_content_diagnostics(input_path)?;
    if let Some(object) = result.as_object_mut() {
        object.insert(
            "items".to_string(),
            Value::Array(docx_items_in_order(&document_xml)),
        );
        if let Some(existing) = object.get_mut("diagnostics").and_then(Value::as_array_mut) {
            existing.extend(diagnostics);
        }
        let editable = object
            .get("diagnostics")
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty);
        object.insert("editable".to_string(), Value::Bool(editable));
    }
    Ok(result)
}

pub(super) fn audit_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    audit_docx(cli::required_flag(&flags, "input")?)
}

pub(super) fn audit_docx(input_path: &str) -> Result<Value, ArtifactError> {
    validate_docx_package(input_path)?;

    let file = File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;
    let mut findings = Vec::new();
    let mut diagnostics = Vec::new();
    if let Some(unsupported) = read_docx(input_path)?
        .get("diagnostics")
        .and_then(Value::as_array)
    {
        diagnostics.extend(unsupported.iter().cloned());
    }

    let mut previous_heading = 0;
    for (index, paragraph) in ooxml::blocks(&document_xml, "w:p").iter().enumerate() {
        let level = heading_level(paragraph);
        if let Some(level) = level {
            if level > previous_heading + 1 {
                findings.push(json!({
                    "code": "heading_level_skip",
                    "severity": "warning",
                    "part": "word/document.xml",
                    "index": index,
                    "message": format!("heading level {level} follows level {previous_heading}; use consecutive heading levels"),
                }));
            }
            previous_heading = level;
        }
    }

    for (index, attributes) in ooxml::elements(&document_xml, "wp:docPr")
        .into_iter()
        .enumerate()
    {
        if attributes
            .get("descr")
            .is_none_or(|description| description.trim().is_empty())
        {
            findings.push(json!({
                "code": "image_missing_alt_text",
                "severity": "warning",
                "part": "word/document.xml",
                "index": index,
                "message": "image is missing alternative text",
            }));
        }
    }

    for (index, hyperlink) in ooxml::blocks(&document_xml, "w:hyperlink")
        .iter()
        .enumerate()
    {
        let link_text = ooxml::text_values(hyperlink, "w:t").join("");
        if weak_link_text(&link_text) {
            findings.push(json!({
                "code": "weak_link_text",
                "severity": "warning",
                "part": "word/document.xml",
                "index": index,
                "message": "link text does not describe its destination",
            }));
        }
    }

    for (index, table) in ooxml::blocks(&document_xml, "w:tbl").iter().enumerate() {
        let has_header = first_row_has_table_header(table);
        if !has_header {
            findings.push(json!({
                "code": "table_missing_header_row",
                "severity": "warning",
                "part": "word/document.xml",
                "index": index,
                "message": "table does not mark its first row as a repeating header",
            }));
        }
    }

    let finding_count = findings.len();
    let warning_count = findings
        .iter()
        .filter(|finding| finding["severity"] == "warning")
        .count();
    let diagnostic_count = diagnostics.len();
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": "docx",
        "findings": findings,
        "diagnostics": diagnostics,
        "summary": {
            "findings": finding_count,
            "warnings": warning_count,
            "diagnostics": diagnostic_count,
        },
    }))
}

pub(super) fn first_row_has_table_header(table: &str) -> bool {
    ooxml::blocks(table, "w:tr").first().is_some_and(|row| {
        ooxml::elements(row, "w:tblHeader")
            .iter()
            .any(|attributes| {
                attributes.get("w:val").is_none_or(|value| {
                    !matches!(value.to_ascii_lowercase().as_str(), "0" | "false" | "off")
                })
            })
    })
}

pub(super) fn heading_level(paragraph: &str) -> Option<usize> {
    let outline_level = ooxml::blocks(paragraph, "w:pPr")
        .first()
        .and_then(|properties| ooxml::elements(properties, "w:outlineLvl").first().cloned())
        .and_then(|attributes| attributes.get("w:val").cloned())
        .and_then(|value| value.parse::<usize>().ok())
        .filter(|level| *level <= 8);
    if let Some(level) = outline_level {
        return Some(level + 1);
    }
    ooxml::elements(paragraph, "w:pStyle")
        .first()
        .and_then(|attributes| attributes.get("w:val"))
        .and_then(|style| style.strip_prefix("Heading"))
        .and_then(|level| level.parse::<usize>().ok())
        .filter(|level| (1..=9).contains(level))
}

pub(super) fn weak_link_text(text: &str) -> bool {
    matches!(
        text.trim().to_ascii_lowercase().as_str(),
        "click here" | "here" | "link" | "read more" | "learn more" | "this link" | "more"
    )
}

pub(super) fn docx_items_in_order(xml: &str) -> Vec<Value> {
    let tables = ordered_docx_blocks(xml, "w:tbl");
    let table_ranges = tables
        .iter()
        .map(|(start, block)| *start..*start + block.len())
        .collect::<Vec<_>>();
    let mut table_range_index = 0;
    let mut items = ordered_docx_blocks(xml, "w:p")
        .into_iter()
        .filter_map(|(offset, paragraph)| {
            while table_range_index < table_ranges.len()
                && offset >= table_ranges[table_range_index].end
            {
                table_range_index += 1;
            }
            let inside_table = table_ranges
                .get(table_range_index)
                .is_some_and(|range| range.contains(&offset));
            if inside_table {
                return None;
            }
            let text = ooxml::text_values(&paragraph, "w:t").join("");
            if text.trim().is_empty() {
                return None;
            }
            let item = if let Some(level) = heading_level(&paragraph) {
                json!({"kind": "heading", "text": text, "level": level})
            } else {
                json!({"kind": "paragraph", "text": text})
            };
            Some((offset, item))
        })
        .collect::<Vec<_>>();
    for (offset, table) in tables {
        let rows = ooxml::blocks(&table, "w:tr")
            .into_iter()
            .map(|row| {
                ooxml::blocks(&row, "w:tc")
                    .into_iter()
                    .map(|cell| ooxml::text_values(&cell, "w:t").join(""))
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        if !rows.is_empty() {
            items.push((offset, json!({"kind": "table", "rows": rows})));
        }
    }
    items.sort_by_key(|(offset, _)| *offset);
    items.into_iter().map(|(_, item)| item).collect()
}

pub(super) fn ordered_docx_blocks(xml: &str, tag: &str) -> Vec<(usize, String)> {
    let mut cursor = 0;
    ooxml::blocks(xml, tag)
        .into_iter()
        .filter_map(|block| {
            let offset = xml[cursor..].find(&block)? + cursor;
            cursor = offset + block.len();
            Some((offset, block))
        })
        .collect()
}
