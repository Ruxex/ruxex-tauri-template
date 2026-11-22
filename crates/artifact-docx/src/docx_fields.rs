use super::*;

pub(super) fn fields_process_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "operation" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let operation = cli::required_flag(&flags, "operation")?;
    if !matches!(operation, "inspect" | "update" | "flatten") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--operation must be inspect, update, or flatten",
        ));
    }
    let output = flags
        .iter()
        .find(|(flag, _)| flag == "output")
        .and_then(|(_, value)| value.as_deref());
    if operation != "inspect" && output.is_none() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--output is required for update and flatten",
        ));
    }
    if operation == "inspect" {
        return inspect_docx_fields(&input);
    }
    process_docx_fields(&input, output.unwrap(), operation)
}

pub(super) fn docx_story_part_names(names: &[String]) -> Vec<String> {
    let mut parts = Vec::new();
    if names.iter().any(|name| name == "word/document.xml") {
        parts.push("word/document.xml".to_owned());
    }
    let mut headers = names
        .iter()
        .filter(|name| name.starts_with("word/header") && is_docx_story_part(name))
        .cloned()
        .collect::<Vec<_>>();
    let mut footers = names
        .iter()
        .filter(|name| name.starts_with("word/footer") && is_docx_story_part(name))
        .cloned()
        .collect::<Vec<_>>();
    headers.sort();
    footers.sort();
    parts.extend(headers);
    parts.extend(footers);
    parts
}

pub(super) fn inspect_docx_fields(input: &str) -> Result<Value, ArtifactError> {
    let source = Path::new(input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive.file_names().map(str::to_owned).collect::<Vec<_>>();
    let parts = docx_story_part_names(&names);
    let mut fields = Vec::new();
    for part in parts {
        let xml = read_optional_docx_part(&mut archive, &part)?.ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", format!("missing {part}"))
        })?;
        for span in xml_element_spans(&xml, "w:fldSimple")? {
            let field = &xml[span.start..span.end];
            let instruction = xml_element_attribute(field, "w:fldSimple", "w:instr")?
                .unwrap_or_default()
                .trim()
                .to_owned();
            let result = xml_element_spans(field, "w:t")?
                .iter()
                .map(|text| ooxml::text_values(&field[text.start..text.end], "w:t").join(""))
                .collect::<String>();
            fields.push((
                span.start,
                json!({
                    "part": part,
                    "kind": "simple",
                    "instruction": instruction,
                    "result": result,
                }),
            ));
        }
        for span in xml_element_spans(&xml, "w:instrText")? {
            let instruction =
                ooxml::text_values(&xml[span.start..span.end], "w:instrText").join("");
            fields.push((
                span.start,
                json!({
                    "part": part,
                    "kind": "complex",
                    "instruction": instruction,
                    "result": Value::Null,
                }),
            ));
        }
    }
    let all_fields = fields
        .into_iter()
        .map(|(_, field)| field)
        .collect::<Vec<_>>();
    Ok(json!({
        "ok": true,
        "operation": "inspect",
        "input": source,
        "fields": all_fields,
    }))
}

pub(super) fn xml_element_attribute(
    xml: &str,
    tag: &str,
    attribute: &str,
) -> Result<Option<String>, ArtifactError> {
    let start = xml.find(&format!("<{tag}")).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("missing {tag} opening tag"))
    })?;
    let end = find_xml_tag_end(xml, start)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag}")))?;
    let parsed = crate::ooxml::parse_attributes(&xml[start + 1..end]);
    Ok(parsed.get(attribute).cloned())
}

pub(super) fn process_docx_fields(
    input: &str,
    output: &str,
    operation: &str,
) -> Result<Value, ArtifactError> {
    let mut aggregate = FieldCounts::default();
    let mut per_part = Vec::new();
    let mut modified_parts = Vec::new();
    let mut any_fields = false;
    let output_path = rewrite_docx_package(input, output, |name, bytes| {
        if !is_docx_story_part(name) {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let (updated, counts) = if operation == "update" {
            update_fields_in_story(&xml)?
        } else {
            flatten_fields_in_story(&xml)?
        };
        any_fields |= counts.any();
        aggregate.add(&counts);
        let mut count_json = counts.json(operation);
        count_json["part"] = json!(name);
        per_part.push(count_json);
        let changed = if operation == "update" {
            counts.updated_ref > 0 || counts.updated_seq > 0
        } else {
            counts.simple_fields_flattened > 0
                || counts.complex_field_markers_removed > 0
                || counts.instructions_removed > 0
        };
        if changed {
            *bytes = updated.into_bytes();
            modified_parts.push(name.to_owned());
        }
        Ok(())
    })?;
    if !any_fields {
        let _ = fs::remove_file(&output_path);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no supported fields were found",
        ));
    }
    let limitations = if operation == "update" && aggregate.unchanged_page_fields > 0 {
        vec!["PAGEREF page values require a pagination-aware Word-compatible renderer"]
    } else {
        Vec::new()
    };
    Ok(json!({
        "ok": true,
        "operation": operation,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "counts": aggregate.json(operation),
        "partCounts": per_part,
        "modifiedParts": modified_parts,
        "limitations": limitations,
    }))
}

pub(super) fn flatten_fields_in_story(xml: &str) -> Result<(String, FieldCounts), ArtifactError> {
    let mut updated = xml.to_owned();
    let mut counts = FieldCounts::default();
    let simple_count = xml_element_spans(&updated, "w:fldSimple")?.len();
    for _ in 0..simple_count {
        let (unwrapped, changed) = unwrap_first_xml_element(&updated, "w:fldSimple", false)?;
        if !changed {
            break;
        }
        updated = unwrapped;
        counts.simple_fields_flattened += 1;
    }
    for (tag, instructions) in [("w:fldChar", false), ("w:instrText", true)] {
        let count = xml_element_spans(&updated, tag)?.len();
        let (cleaned, _) = remove_xml_element(&updated, tag)?;
        updated = cleaned;
        if instructions {
            counts.instructions_removed += count;
        } else {
            counts.complex_field_markers_removed += count;
        }
    }
    Ok((updated, counts))
}

pub(super) fn update_fields_in_story(xml: &str) -> Result<(String, FieldCounts), ArtifactError> {
    let mut counts = FieldCounts::default();
    let (after_seq, seq_counts) = update_field_pass(xml, "SEQ", &BTreeMap::new())?;
    counts.add(&seq_counts);
    let bookmarks = docx_bookmark_text(&after_seq)?;
    let (after_ref, ref_counts) = update_field_pass(&after_seq, "REF", &bookmarks)?;
    counts.add(&ref_counts);
    Ok((after_ref, counts))
}

pub(super) fn update_field_pass(
    xml: &str,
    pass_kind: &str,
    bookmarks: &BTreeMap<String, String>,
) -> Result<(String, FieldCounts), ArtifactError> {
    let records = docx_field_records(xml)?;
    let mut counts = FieldCounts::default();
    let mut sequence_numbers = BTreeMap::<String, usize>::new();
    let mut edits = Vec::<(Vec<BodyChildSpan>, Option<BodyChildSpan>, String)>::new();
    let instruction_re =
        regex::Regex::new(r"(?i)^(REF|PAGEREF|SEQ)\s+([A-Za-z][A-Za-z0-9_]{0,39})\b")
            .expect("static field instruction pattern compiles");
    for record in records {
        let instruction = record
            .instruction
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let Some(captures) = instruction_re.captures(&instruction) else {
            if pass_kind == "REF" {
                counts.unchanged_other_fields += 1;
            }
            continue;
        };
        let kind = captures.get(1).unwrap().as_str().to_ascii_uppercase();
        let target = captures.get(2).unwrap().as_str();
        if kind == "SEQ" {
            if pass_kind != "SEQ" {
                continue;
            }
            let next = sequence_numbers.entry(target.to_owned()).or_default();
            *next += 1;
            if record.simple_span.is_some() || !record.result_spans.is_empty() {
                edits.push((record.result_spans, record.simple_span, next.to_string()));
                counts.updated_seq += 1;
            } else {
                counts.unchanged_other_fields += 1;
            }
        } else if kind == "REF" {
            if pass_kind != "REF" {
                continue;
            }
            if let Some(value) = bookmarks.get(target) {
                edits.push((record.result_spans, record.simple_span, value.clone()));
                counts.updated_ref += 1;
            } else {
                counts.unchanged_other_fields += 1;
            }
        } else if pass_kind == "REF" {
            counts.unchanged_page_fields += 1;
        }
    }
    edits.sort_by_key(|edit| {
        edit.0
            .first()
            .map(|span| span.start)
            .or_else(|| edit.1.as_ref().map(|span| span.start))
            .unwrap_or(0)
    });
    let mut updated = xml.to_owned();
    for (results, simple_span, value) in edits.into_iter().rev() {
        if results.is_empty() {
            if let Some(simple_span) = simple_span {
                let field = &updated[simple_span.start..simple_span.end];
                let insert_at = field.rfind("</w:fldSimple>").ok_or_else(|| {
                    ArtifactError::new("invalid_ooxml_xml", "w:fldSimple closing tag is missing")
                })? + simple_span.start;
                updated.insert_str(
                    insert_at,
                    &format!("<w:r><w:t>{}</w:t></w:r>", escape_xml_text(&value)),
                );
            }
            continue;
        }
        for (index, span) in results.iter().enumerate().rev() {
            let replacement_value = if index == 0 { value.as_str() } else { "" };
            let block = &updated[span.start..span.end];
            let replacement = set_xml_text_element(block, "w:t", replacement_value)?;
            updated.replace_range(span.start..span.end, &replacement);
        }
    }
    Ok((updated, counts))
}

pub(super) fn docx_field_records(xml: &str) -> Result<Vec<DocxFieldRecord>, ArtifactError> {
    let mut records = Vec::new();
    for span in xml_element_spans(xml, "w:fldSimple")? {
        let field = &xml[span.start..span.end];
        records.push(DocxFieldRecord {
            start: span.start,
            instruction: xml_element_attribute(field, "w:fldSimple", "w:instr")?
                .unwrap_or_default(),
            result_spans: xml_element_spans(field, "w:t")?
                .into_iter()
                .map(|mut result| {
                    result.start += span.start;
                    result.end += span.start;
                    result
                })
                .collect(),
            simple_span: Some(span),
        });
    }
    #[derive(Default)]
    struct ComplexFieldState {
        start: usize,
        instruction: String,
        results: Vec<BodyChildSpan>,
        in_result: bool,
    }
    enum FieldEvent {
        Marker(usize, String),
        Instruction(usize, String),
        Text(usize, BodyChildSpan),
    }
    let mut events = Vec::<FieldEvent>::new();
    for span in xml_element_spans(xml, "w:fldChar")? {
        let tag = &xml[span.start..span.end];
        if let Some(marker) = xml_element_attribute(tag, "w:fldChar", "w:fldCharType")? {
            events.push(FieldEvent::Marker(span.start, marker));
        }
    }
    for span in xml_element_spans(xml, "w:instrText")? {
        events.push(FieldEvent::Instruction(
            span.start,
            ooxml::text_values(&xml[span.start..span.end], "w:instrText").join(""),
        ));
    }
    for span in xml_element_spans(xml, "w:t")? {
        events.push(FieldEvent::Text(span.start, span));
    }
    events.sort_by_key(|event| match event {
        FieldEvent::Marker(start, _)
        | FieldEvent::Instruction(start, _)
        | FieldEvent::Text(start, _) => *start,
    });
    let mut stack = Vec::<ComplexFieldState>::new();
    for event in events {
        match event {
            FieldEvent::Marker(start, marker) if marker == "begin" => {
                stack.push(ComplexFieldState {
                    start,
                    ..Default::default()
                })
            }
            FieldEvent::Marker(_, marker) if marker == "separate" => {
                if let Some(field) = stack.last_mut() {
                    field.in_result = true;
                }
            }
            FieldEvent::Marker(_, marker) if marker == "end" => {
                if let Some(field) = stack.pop() {
                    records.push(DocxFieldRecord {
                        start: field.start,
                        instruction: field.instruction,
                        result_spans: field.results,
                        simple_span: None,
                    });
                }
            }
            FieldEvent::Instruction(_, instruction) => {
                if let Some(field) = stack.last_mut().filter(|field| !field.in_result) {
                    field.instruction.push_str(&instruction);
                }
            }
            FieldEvent::Text(_, span) => {
                for field in stack.iter_mut().filter(|field| field.in_result) {
                    field.results.push(span.clone());
                }
            }
            _ => {}
        }
    }
    records.sort_by_key(|record| record.start);
    Ok(records)
}

pub(super) fn docx_bookmark_text(xml: &str) -> Result<BTreeMap<String, String>, ArtifactError> {
    let mut active = Vec::<(String, String, String)>::new();
    let mut values = BTreeMap::<String, String>::new();
    for event in docx_bookmark_events(xml)? {
        match event {
            BookmarkEventOwned::Start(id, name) => active.push((id, name, String::new())),
            BookmarkEventOwned::End(id) => {
                if let Some(index) = active
                    .iter()
                    .rposition(|(active_id, _, _)| active_id == &id)
                {
                    let (_, name, text) = active.remove(index);
                    if !name.is_empty() {
                        values.insert(name, text);
                    }
                }
            }
            BookmarkEventOwned::Text(text) => {
                for (_, _, value) in &mut active {
                    value.push_str(&text);
                }
            }
        }
    }
    Ok(values)
}

pub(super) fn docx_bookmark_events(xml: &str) -> Result<Vec<BookmarkEventOwned>, ArtifactError> {
    let mut events = Vec::<(usize, BookmarkEventOwned)>::new();
    for span in xml_element_spans(xml, "w:bookmarkStart")? {
        let block = &xml[span.start..span.end];
        events.push((
            span.start,
            BookmarkEventOwned::Start(
                xml_element_attribute(block, "w:bookmarkStart", "w:id")?.unwrap_or_default(),
                xml_element_attribute(block, "w:bookmarkStart", "w:name")?.unwrap_or_default(),
            ),
        ));
    }
    for span in xml_element_spans(xml, "w:bookmarkEnd")? {
        let block = &xml[span.start..span.end];
        events.push((
            span.start,
            BookmarkEventOwned::End(
                xml_element_attribute(block, "w:bookmarkEnd", "w:id")?.unwrap_or_default(),
            ),
        ));
    }
    for span in xml_element_spans(xml, "w:t")? {
        events.push((
            span.start,
            BookmarkEventOwned::Text(
                ooxml::text_values(&xml[span.start..span.end], "w:t").join(""),
            ),
        ));
    }
    events.sort_by_key(|(start, _)| *start);
    Ok(events.into_iter().map(|(_, event)| event).collect())
}

pub(super) fn reference_fields_insert_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "pattern" | "prefix" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    let pattern = flags
        .iter()
        .find(|(flag, _)| flag == "pattern")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or(r"\[\[REF:(?P<bookmark>[^]s]+)\]]");
    let prefix = flags
        .iter()
        .find(|(flag, _)| flag == "prefix")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or("");
    insert_docx_reference_fields(&input, &output, pattern, prefix)
}

pub(super) fn insert_docx_reference_fields(
    input: &str,
    output: &str,
    pattern: &str,
    prefix: &str,
) -> Result<Value, ArtifactError> {
    let marker_regex = regex::Regex::new(pattern).map_err(|error| {
        ArtifactError::new(
            "invalid_arguments",
            format!("invalid marker pattern: {error}"),
        )
    })?;
    if !marker_regex
        .capture_names()
        .flatten()
        .any(|name| name == "bookmark")
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "marker pattern must define a named 'bookmark' group",
        ));
    }
    let mut markers_replaced = 0usize;
    let mut modified_parts = Vec::new();
    let mut skipped_markers = Vec::new();
    let output_path = rewrite_docx_package(input, output, |name, bytes| {
        if !is_docx_field_story_part(name) {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let (updated, count, skipped) = replace_reference_markers(&xml, &marker_regex, prefix)?;
        if count > 0 {
            *bytes = updated.into_bytes();
            markers_replaced += count;
            modified_parts.push(name.to_owned());
        }
        skipped_markers.extend(skipped);
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "markersReplaced": markers_replaced,
        "modifiedParts": modified_parts,
        "skippedMarkers": skipped_markers,
        "limitations": [
            "the complete marker must be inside one w:t text node",
            "fields are inserted in the main document, headers, and footers",
            "cached field result starts at 0; pagination-aware REF result updates may require Word-compatible rendering"
        ]
    }))
}

pub(super) fn is_docx_field_story_part(name: &str) -> bool {
    if name == "word/document.xml" {
        return true;
    }
    let Some(file_name) = name.strip_prefix("word/") else {
        return false;
    };
    (file_name.starts_with("header") || file_name.starts_with("footer"))
        && file_name.ends_with(".xml")
        && !file_name.contains('/')
}

pub(super) fn replace_reference_markers(
    xml: &str,
    marker_regex: &regex::Regex,
    prefix: &str,
) -> Result<(String, usize, Vec<String>), ArtifactError> {
    let mut replacements = Vec::<(BodyChildSpan, String)>::new();
    let mut replaced = 0usize;
    let mut invalid = Vec::new();
    let mut skipped = Vec::new();
    for run_span in xml_element_spans(xml, "w:r")? {
        let run = &xml[run_span.start..run_span.end];
        let children = direct_child_spans(run)?;
        let text_children = children
            .iter()
            .filter(|child| child.name == "w:t")
            .collect::<Vec<_>>();
        if text_children.len() != 1 {
            continue;
        }
        let text_span = text_children[0];
        let text_block = &run[text_span.start..text_span.end];
        let value = ooxml::text_values(text_block, "w:t").join("");
        let matches = marker_regex.captures_iter(&value).collect::<Vec<_>>();
        if matches.is_empty() {
            continue;
        }
        let simple_run = children
            .iter()
            .all(|child| child.name == "w:t" || child.name == "w:rPr");
        let run_parent_supported = run_span.name == "w:r";
        if !simple_run || !run_parent_supported {
            skipped.extend(
                matches
                    .iter()
                    .map(|matched| matched.get(0).unwrap().as_str().to_owned()),
            );
            continue;
        }
        let properties = children
            .iter()
            .find(|child| child.name == "w:rPr")
            .map(|child| run[child.start..child.end].to_owned())
            .unwrap_or_default();
        let mut fragment = String::new();
        let mut cursor = 0usize;
        for matched in &matches {
            let whole = matched.get(0).unwrap();
            let bookmark = matched
                .name("bookmark")
                .map(|value| value.as_str())
                .unwrap_or_default();
            if !valid_bookmark_name(bookmark) {
                invalid.push(bookmark.to_owned());
                continue;
            }
            let before = &value[cursor..whole.start()];
            if !before.is_empty() {
                fragment.push_str(&tracked_text_run(&properties, "t", before));
            }
            if !prefix.is_empty() {
                fragment.push_str(&tracked_text_run(&properties, "t", prefix));
            }
            fragment.push_str(&field_marker_run(
                &properties,
                "<w:fldChar w:fldCharType=\"begin\"/>",
            ));
            fragment.push_str(&field_marker_run(
                &properties,
                &format!(
                    "<w:instrText xml:space=\"preserve\"> REF {} \\h </w:instrText>",
                    escape_xml_text(bookmark)
                ),
            ));
            fragment.push_str(&field_marker_run(
                &properties,
                "<w:fldChar w:fldCharType=\"separate\"/>",
            ));
            fragment.push_str(&tracked_text_run(&properties, "t", "0"));
            fragment.push_str(&field_marker_run(
                &properties,
                "<w:fldChar w:fldCharType=\"end\"/>",
            ));
            cursor = whole.end();
            replaced += 1;
        }
        if invalid.is_empty() {
            let after = &value[cursor..];
            if !after.is_empty() {
                fragment.push_str(&tracked_text_run(&properties, "t", after));
            }
            replacements.push((run_span, fragment));
        }
    }
    if !invalid.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("invalid bookmark name(s): {}", invalid.join(", ")),
        ));
    }
    let mut updated = xml.to_owned();
    for (span, replacement) in replacements.into_iter().rev() {
        updated.replace_range(span.start..span.end, &replacement);
    }
    Ok((updated, replaced, skipped))
}

pub(super) fn valid_bookmark_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic())
        && name.len() <= 40
        && name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_')
}

pub(super) fn field_marker_run(properties: &str, child: &str) -> String {
    format!("<w:r>{properties}{child}</w:r>")
}
