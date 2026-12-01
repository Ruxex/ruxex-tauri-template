use super::*;

pub(super) fn a11y_fixes_command(args: &[String]) -> Result<Value, ArtifactError> {
    let input = args
        .first()
        .filter(|argument| !argument.starts_with('-'))
        .cloned()
        .ok_or_else(|| ArtifactError::new("invalid_arguments", "input DOCX path is required"))?;
    let mut image_alt = false;
    let mut table_headers = false;
    let mut output = None;
    let mut index = 1usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--fix_image_alt"
            | "--fix-table-headers"
            | "--fix_table_headers"
            | "--fix-image-alt"
            | "--out" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--fix_image_alt" | "--fix-image-alt"
                        if value == "from_filename" || value == "from-filename" =>
                    {
                        image_alt = true
                    }
                    "--fix_table_headers" | "--fix-table-headers"
                        if value == "first_row" || value == "first-row" =>
                    {
                        table_headers = true
                    }
                    "--out" => output = Some(value.clone()),
                    _ => {
                        return Err(ArtifactError::new(
                            "invalid_arguments",
                            format!("unsupported {flag} value: {value}"),
                        ));
                    }
                }
                index += 2;
            }
            other => {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("unknown flag: {other}"),
                ));
            }
        }
    }
    if !image_alt && !table_headers {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "select --fix_image_alt and/or --fix_table_headers",
        ));
    }
    let output = output.ok_or_else(|| {
        ArtifactError::new("invalid_arguments", "--out is required when applying fixes")
    })?;
    let input_path = Path::new(&input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !input_path.is_file()
        || !input_path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input and output must use .docx extension",
        ));
    }
    let mut relations_by_part =
        std::collections::HashMap::<String, BTreeMap<String, String>>::new();
    let mut archive = ZipArchive::new(
        File::open(&input_path)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = (0..archive.len())
        .filter_map(|part_index| {
            archive
                .by_index(part_index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .collect::<std::collections::HashSet<_>>();
    for part in a11y_story_parts(&names) {
        let filename = part.rsplit('/').next().unwrap_or(&part);
        let rels_name = format!("word/_rels/{filename}.rels");
        if !names.contains(&rels_name) {
            continue;
        }
        let rels_xml = read_docx_part(&mut archive, &rels_name)?;
        let relations = ooxml::elements(&rels_xml, "Relationship")
            .into_iter()
            .filter_map(|attributes| {
                let id = attributes.get("Id")?;
                let target = attributes.get("Target")?;
                if attributes
                    .get("TargetMode")
                    .is_some_and(|mode| mode == "External")
                {
                    None
                } else {
                    Some((id.clone(), target.clone()))
                }
            })
            .collect::<BTreeMap<_, _>>();
        relations_by_part.insert(part, relations);
    }
    drop(archive);
    let mut stats = json!({"image_alt_filled": 0usize, "table_headers_set": 0usize});
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if a11y_story_parts(&names).iter().any(|part| part == name) {
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let relations = relations_by_part.get(name).cloned().unwrap_or_default();
            let (fixed, image_count, header_count) =
                fix_a11y_story(&xml, name, &relations, image_alt, table_headers)?;
            if fixed != xml {
                *bytes = fixed.into_bytes();
            }
            stats["image_alt_filled"] =
                Value::from(stats["image_alt_filled"].as_u64().unwrap_or(0) + image_count as u64);
            stats["table_headers_set"] =
                Value::from(stats["table_headers_set"].as_u64().unwrap_or(0) + header_count as u64);
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "output": output_path,
        "image_alt_filled": stats["image_alt_filled"],
        "table_headers_set": stats["table_headers_set"]
    }))
}

pub(super) fn a11y_story_parts(names: &std::collections::HashSet<String>) -> Vec<String> {
    let mut parts = names
        .iter()
        .filter(|name| {
            *name == "word/document.xml"
                || (name.starts_with("word/")
                    && name.ends_with(".xml")
                    && !name["word/".len()..].contains('/')
                    && (name["word/".len()..].starts_with("header")
                        || name["word/".len()..].starts_with("footer")))
        })
        .cloned()
        .collect::<Vec<_>>();
    parts.sort();
    parts
}

pub(super) fn fix_a11y_story(
    original: &str,
    part: &str,
    relationships: &BTreeMap<String, String>,
    fill_image_alt: bool,
    set_table_headers: bool,
) -> Result<(String, usize, usize), ArtifactError> {
    let mut xml = original.to_owned();
    let mut image_count = 0usize;
    if fill_image_alt {
        let drawing_starts = ordered_docx_blocks(&xml, "w:drawing")
            .into_iter()
            .map(|(offset, _)| offset)
            .collect::<Vec<_>>();
        for start in drawing_starts.into_iter().rev() {
            let Some((_, drawing)) = ordered_docx_blocks(&xml, "w:drawing")
                .into_iter()
                .find(|(offset, _)| *offset == start)
            else {
                continue;
            };
            let Some(docpr) = ooxml::elements(&drawing, "wp:docPr").into_iter().next() else {
                continue;
            };
            if docpr
                .get("descr")
                .is_some_and(|value| !value.trim().is_empty())
                || docpr
                    .get("title")
                    .is_some_and(|value| !value.trim().is_empty())
            {
                continue;
            }
            let rid = ooxml::elements(&drawing, "a:blip")
                .into_iter()
                .find_map(|attributes| attributes.get("r:embed").cloned());
            let filename = rid
                .and_then(|rid| relationships.get(&rid))
                .and_then(|target| {
                    let normalized = if let Some(target) = target.strip_prefix('/') {
                        target.to_owned()
                    } else {
                        crate::ooxml::normalize_target(target, "word")
                    };
                    if normalized.starts_with("../")
                        || normalized.split('/').any(|part| part == "..")
                    {
                        None
                    } else {
                        normalized.rsplit('/').next().map(str::to_owned)
                    }
                })
                .filter(|filename| !filename.is_empty());
            let description = filename.map_or_else(
                || "Image".to_owned(),
                |filename| format!("Image: {filename}"),
            );
            let updated = if let Some(id) = docpr.get("id") {
                set_unqualified_attribute_on_tag(
                    &drawing,
                    "wp:docPr",
                    "id",
                    id,
                    "descr",
                    &description,
                )?
            } else {
                set_attribute_on_first_tag(&drawing, "wp:docPr", "descr", &description)?
            };
            if updated != drawing {
                xml.replace_range(start..start + drawing.len(), &updated);
                image_count += 1;
            }
        }
    }
    let mut table_headers_count = 0usize;
    if set_table_headers {
        for row_start in first_table_row_starts(&xml)?.into_iter().rev() {
            let Some((_, row)) = ordered_docx_blocks(&xml, "w:tr")
                .into_iter()
                .find(|(offset, _)| *offset == row_start)
            else {
                continue;
            };
            let Some(updated) = mark_row_table_header(&row)? else {
                continue;
            };
            if updated != row {
                xml.replace_range(row_start..row_start + row.len(), &updated);
                table_headers_count += 1;
            }
        }
    }
    let _ = part;
    Ok((xml, image_count, table_headers_count))
}

pub(super) fn set_attribute_on_first_tag(
    xml: &str,
    tag: &str,
    attribute: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    let start = xml.find(&format!("<{tag}")).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("could not locate {tag} element"),
        )
    })?;
    let end = find_xml_tag_end(xml, start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag} element"))
    })?;
    let attributes = crate::ooxml::parse_attributes(&xml[start + 1..end]);
    if let Some(old) = attributes.get(attribute) {
        let needle = format!("{attribute}=\"{old}\"");
        let offset = xml[start..=end].find(&needle).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", format!("could not update {attribute}"))
        })? + start;
        let mut updated = xml.to_owned();
        updated.replace_range(
            offset..offset + needle.len(),
            &format!("{attribute}=\"{}\"", escape_xml_attribute(value)),
        );
        return Ok(updated);
    }
    let insertion_at = if xml[start..=end].trim_end().ends_with("/>") {
        end.saturating_sub(1)
    } else {
        end
    };
    let mut updated = xml.to_owned();
    updated.insert_str(
        insertion_at,
        &format!(" {attribute}=\"{}\"", escape_xml_attribute(value)),
    );
    Ok(updated)
}

pub(super) fn first_table_row_starts(xml: &str) -> Result<Vec<usize>, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<(String, bool)>::new();
    let mut starts = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if name == "w:tr"
                    && stack
                        .last()
                        .is_some_and(|(parent, has_row)| parent == "w:tbl" && !has_row)
                {
                    if let Some((_, has_row)) = stack.last_mut() {
                        *has_row = true;
                    }
                    starts.push(start);
                }
                stack.push((name, false));
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if name == "w:tr"
                    && stack
                        .last()
                        .is_some_and(|(parent, has_row)| parent == "w:tbl" && !has_row)
                {
                    if let Some((_, has_row)) = stack.last_mut() {
                        *has_row = true;
                    }
                    starts.push(start);
                }
            }
            quick_xml::events::Event::End(_) => {
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    Ok(starts)
}

pub(super) fn mark_row_table_header(row: &str) -> Result<Option<String>, ArtifactError> {
    let trpr = ooxml::blocks(row, "w:trPr").into_iter().next();
    let Some(trpr) = trpr else {
        let start = row.find("<w:tr").ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "table row opening tag is missing")
        })?;
        let end = find_xml_tag_end(row, start).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "table row opening tag is incomplete")
        })?;
        let mut updated = String::with_capacity(row.len() + 33);
        updated.push_str(&row[..end + 1]);
        updated.push_str("<w:trPr><w:tblHeader/></w:trPr>");
        updated.push_str(&row[end + 1..]);
        return Ok(Some(updated));
    };
    let header = ooxml::elements(&trpr, "w:tblHeader").into_iter().next();
    if let Some(header) = header {
        if !header.get("w:val").is_some_and(|value| {
            matches!(
                value.to_ascii_lowercase().as_str(),
                "0" | "false" | "off" | "no"
            )
        }) {
            return Ok(None);
        }
        let span = xml_element_spans(row, "w:tblHeader")?
            .into_iter()
            .next()
            .ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "table header element range is missing")
            })?;
        let offset = span.start;
        let header_xml = &row[span.start..span.end];
        let opening_end = find_xml_tag_end(&header_xml, 0).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "table header element is incomplete")
        })?;
        let attributes = crate::ooxml::parse_attributes(&header_xml[1..opening_end]);
        let Some(value) = attributes.get("w:val") else {
            return Ok(None);
        };
        let needle = format!("w:val=\"{value}\"");
        let relative = header_xml[..=opening_end].find(&needle).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "table header value is missing")
        })?;
        let mut updated = row.to_owned();
        updated.replace_range(offset + relative..offset + relative + needle.len(), "");
        return Ok(Some(updated));
    }
    let (offset, _) = ordered_docx_blocks(row, "w:trPr")
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "table row properties range is missing")
        })?;
    let trpr_xml = ordered_docx_blocks(row, "w:trPr")
        .into_iter()
        .next()
        .unwrap()
        .1;
    let open_end = find_xml_tag_end(&trpr_xml, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "table row properties are incomplete")
    })?;
    let mut updated_trpr = String::new();
    if trpr_xml[..=open_end].trim_end().ends_with("/>") {
        updated_trpr.push_str(&trpr_xml[..open_end - 1]);
        updated_trpr.push('>');
        updated_trpr.push_str("<w:tblHeader/></w:trPr>");
    } else {
        updated_trpr.push_str(&trpr_xml[..=open_end]);
        updated_trpr.push_str("<w:tblHeader/>");
        updated_trpr.push_str(&trpr_xml[open_end + 1..]);
    }
    let mut updated = row.to_owned();
    updated.replace_range(offset..offset + trpr_xml.len(), &updated_trpr);
    Ok(Some(updated))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn accessibility_story_selection_includes_only_document_headers_and_footers() {
        let names = HashSet::from([
            "word/footer2.xml".to_owned(),
            "word/document.xml".to_owned(),
            "word/header1.xml".to_owned(),
            "word/comments.xml".to_owned(),
            "word/header1/_rels/nested.xml".to_owned(),
            "custom/header.xml".to_owned(),
        ]);
        assert_eq!(
            a11y_story_parts(&names),
            vec![
                "word/document.xml".to_owned(),
                "word/footer2.xml".to_owned(),
                "word/header1.xml".to_owned(),
            ]
        );
    }

    #[test]
    fn image_description_attribute_is_escaped_and_updated_without_touching_other_attributes() {
        let inserted = set_attribute_on_first_tag(
            r#"<wp:docPr id="3" name="Photo"/>"#,
            "wp:docPr",
            "descr",
            "Image: A & B",
        )
        .unwrap();
        assert!(inserted.contains("descr=\"Image: A &amp; B\""));
        assert!(inserted.contains("id=\"3\" name=\"Photo\""));

        let updated = set_attribute_on_first_tag(
            r#"<wp:docPr id="3" descr="old"/>"#,
            "wp:docPr",
            "descr",
            "new",
        )
        .unwrap();
        assert_eq!(updated, r#"<wp:docPr id="3" descr="new"/>"#);
        assert!(set_attribute_on_first_tag("<wp:pic/>", "wp:docPr", "descr", "x").is_err());
        assert!(set_attribute_on_first_tag("<wp:docPr", "wp:docPr", "descr", "x").is_err());
    }

    #[test]
    fn first_table_row_detection_ignores_later_rows_and_nested_table_rows() {
        let xml = "<w:tbl><w:tr><w:tc><w:tbl><w:tr/></w:tbl></w:tc></w:tr><w:tr/></w:tbl><w:tbl><w:tr/></w:tbl>";
        let starts = first_table_row_starts(xml).unwrap();
        assert_eq!(starts.len(), 3);
        assert!(
            starts
                .iter()
                .all(|start| xml[*start..].starts_with("<w:tr"))
        );
        assert!(starts[0] < starts[1] && starts[1] < starts[2]);
        assert!(first_table_row_starts("<w:tbl><w:tr></w:tbl>").is_err());
    }

    #[test]
    fn table_header_marking_is_idempotent_and_replaces_disabled_or_empty_properties() {
        let added = mark_row_table_header("<w:tr><w:tc/></w:tr>")
            .unwrap()
            .unwrap();
        assert!(added.contains("<w:trPr><w:tblHeader/></w:trPr>"));
        assert!(mark_row_table_header(&added).unwrap().is_none());

        let disabled = mark_row_table_header(
            r#"<w:tr><w:trPr><w:tblHeader w:val="false"/></w:trPr><w:tc/></w:tr>"#,
        )
        .unwrap()
        .unwrap();
        assert!(!disabled.contains("w:val=\"false\""));
        assert!(disabled.contains("<w:tblHeader"));

        let empty_properties = mark_row_table_header("<w:tr><w:trPr/><w:tc/></w:tr>")
            .unwrap()
            .unwrap();
        assert!(empty_properties.contains("<w:trPr><w:tblHeader/></w:trPr>"));
        assert!(mark_row_table_header("not a row").is_err());
    }
}
