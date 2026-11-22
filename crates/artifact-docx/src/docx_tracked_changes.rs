use super::*;

pub(super) fn tracked_process_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut operation = None;
    let mut keep_tracking_on = false;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--keep-tracking-on" => {
                keep_tracking_on = true;
                index += 1;
            }
            "--input" | "--output" | "--operation" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    _ => operation = Some(value.clone()),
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
    let input =
        input.ok_or_else(|| ArtifactError::new("invalid_arguments", "--input is required"))?;
    let output =
        output.ok_or_else(|| ArtifactError::new("invalid_arguments", "--output is required"))?;
    let operation = operation
        .ok_or_else(|| ArtifactError::new("invalid_arguments", "--operation is required"))?;
    if !matches!(operation.as_str(), "accept" | "reject") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--operation must be accept or reject",
        ));
    }
    let mut count = 0usize;
    let mut tracking_disabled = false;
    let mut modified_parts = Vec::new();
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if name.starts_with("word/") && name.ends_with(".xml") && !name.starts_with("word/theme/") {
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let (mut updated, part_count) = resolve_revision_markup(&xml, &operation)?;
            let mut changed = part_count > 0;
            if name == "word/settings.xml" && !keep_tracking_on {
                let (cleaned, disabled) = remove_xml_element(&updated, "w:trackRevisions")?;
                if disabled {
                    updated = cleaned;
                    tracking_disabled = true;
                    changed = true;
                }
            }
            if changed {
                *bytes = updated.into_bytes();
                count += part_count;
                modified_parts.push(name.to_string());
            }
        }
        Ok(())
    })?;
    if count == 0 {
        let _ = fs::remove_file(&output_path);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no supported tracked-change markup was found",
        ));
    }
    Ok(json!({
        "ok": true,
        "operation": operation,
        "input": input,
        "output": output_path,
        "processedMarkers": count,
        "modifiedParts": modified_parts,
        "trackingDisabled": tracking_disabled,
        "keepTrackingOn": keep_tracking_on,
        "limitations": ["handles ins, del, moveFrom, and moveTo wrappers; not every Word revision construct"],
    }))
}

pub(super) fn tracked_add_replacements_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut author = "Ruxex".to_owned();
    let mut replacements = Vec::<(String, String)>::new();
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--input" | "--output" | "--author" | "--replace" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    "--author" => author = value.clone(),
                    _ => replacements.push(parse_text_replacement(value)?),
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
    let input =
        input.ok_or_else(|| ArtifactError::new("invalid_arguments", "--input is required"))?;
    let output =
        output.ok_or_else(|| ArtifactError::new("invalid_arguments", "--output is required"))?;
    if author.trim().is_empty() || replacements.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "author and at least one non-empty OLD replacement are required",
        ));
    }
    tracked_add_replacements(&input, &output, &author, &replacements)
}

pub(super) fn tracked_add_replacements(
    input: &str,
    output: &str,
    author: &str,
    replacements: &[(String, String)],
) -> Result<Value, ArtifactError> {
    let mut applied = Vec::<Value>::new();
    let mut unmatched = Vec::<String>::new();
    let mut change_id = 1usize;
    let settings_name = "word/settings.xml";
    let empty_settings = r#"<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:trackRevisions/></w:settings>"#;
    let mut tracking_was_enabled = false;
    let output_path = rewrite_docx_package_with_additional_parts(
        input,
        output,
        vec![(settings_name.to_owned(), empty_settings.as_bytes().to_vec())],
        |name, bytes| {
            if name == "word/document.xml" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                change_id = next_docx_change_id(&xml)?;
                let mut updated = xml;
                for (old, new) in replacements {
                    if replace_first_simple_run(&mut updated, old, new, change_id, author)? {
                        applied.push(json!({"old": old, "new": new}));
                        change_id = change_id.saturating_add(2);
                    } else {
                        unmatched.push(old.clone());
                    }
                }
                *bytes = updated.into_bytes();
            } else if name == settings_name {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                tracking_was_enabled = xml_element_spans(&xml, "w:trackRevisions")?.len() > 0;
                if !tracking_was_enabled {
                    *bytes = insert_before_root_close(&xml, "w:settings", "<w:trackRevisions/>")?
                        .into_bytes();
                }
            }
            Ok(())
        },
    )?;
    if applied.is_empty() {
        let _ = fs::remove_file(output_path);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no simple tracked replacement matched a single w:t node",
        ));
    }
    Ok(json!({
        "ok": true,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "author": author,
        "replacements": applied.len(),
        "unmatched": unmatched,
        "trackingEnabled": true,
        "limitations": [
            "replacements are limited to one simple w:t text node",
            "matches spanning multiple runs or runs with additional inline content are not changed"
        ]
    }))
}

pub(super) fn next_docx_change_id(xml: &str) -> Result<usize, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut max_id = 0usize;
    loop {
        match reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
        {
            quick_xml::events::Event::Start(event) | quick_xml::events::Event::Empty(event) => {
                for attribute in event.attributes().with_checks(false) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    if attribute.key.as_ref() == b"w:id" {
                        let value = attribute
                            .decode_and_unescape_value(reader.decoder())
                            .map_err(|error| {
                                ArtifactError::new("invalid_ooxml_xml", error.to_string())
                            })?;
                        if let Ok(id) = value.parse::<usize>() {
                            max_id = max_id.max(id);
                        }
                    }
                }
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    Ok(max_id.saturating_add(1))
}

pub(super) fn replace_first_simple_run(
    xml: &mut String,
    old: &str,
    new: &str,
    change_id: usize,
    author: &str,
) -> Result<bool, ArtifactError> {
    for run_span in xml_element_spans(xml, "w:r")? {
        let run = &xml[run_span.start..run_span.end];
        let children = direct_child_spans(run)?;
        let text_children = children
            .iter()
            .filter(|child| child.name == "w:t")
            .collect::<Vec<_>>();
        if text_children.len() != 1
            || children
                .iter()
                .any(|child| child.name != "w:t" && child.name != "w:rPr")
        {
            continue;
        }
        let text_span = text_children[0];
        let text_block = &run[text_span.start..text_span.end];
        let value = ooxml::text_values(text_block, "w:t").join("");
        let Some(match_at) = value.find(old) else {
            continue;
        };
        let before = &value[..match_at];
        let after = &value[match_at + old.len()..];
        let properties = children
            .iter()
            .find(|child| child.name == "w:rPr")
            .map(|child| run[child.start..child.end].to_owned())
            .unwrap_or_default();
        let mut replacement = String::new();
        if !before.is_empty() {
            replacement.push_str(&tracked_text_run(&properties, "t", before));
        }
        let safe_author = escape_xml_text(author)
            .replace('"', "&quot;")
            .replace('\'', "&apos;");
        let timestamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        replacement.push_str(&format!(
            "<w:del w:id=\"{change_id}\" w:author=\"{safe_author}\" w:date=\"{timestamp}\"><w:r><w:delText{}>{}</w:delText></w:r></w:del>",
            xml_space_attribute(old), escape_xml_text(old)
        ));
        replacement.push_str(&format!(
            "<w:ins w:id=\"{}\" w:author=\"{safe_author}\" w:date=\"{timestamp}\"><w:r><w:t{}>{}</w:t></w:r></w:ins>",
            change_id.saturating_add(1), xml_space_attribute(new), escape_xml_text(new)
        ));
        if !after.is_empty() {
            replacement.push_str(&tracked_text_run(&properties, "t", after));
        }
        xml.replace_range(run_span.start..run_span.end, &replacement);
        return Ok(true);
    }
    Ok(false)
}

pub(super) fn tracked_text_run(properties: &str, tag: &str, value: &str) -> String {
    format!(
        "<w:r>{properties}<w:{tag}{}>{}</w:{tag}></w:r>",
        xml_space_attribute(value),
        escape_xml_text(value)
    )
}

pub(super) fn xml_space_attribute(value: &str) -> &'static str {
    if value.starts_with(char::is_whitespace) || value.ends_with(char::is_whitespace) {
        " xml:space=\"preserve\""
    } else {
        ""
    }
}
