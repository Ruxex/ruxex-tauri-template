use super::*;

pub(super) fn content_controls_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "action" | "input" | "output" | "tag" | "value" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let action = cli::required_flag(&flags, "action")?;
    let input = cli::required_flag(&flags, "input")?;
    match action {
        "list" => list_docx_content_controls(input),
        "wrap-placeholders" => {
            wrap_docx_content_control_placeholders(input, cli::required_flag(&flags, "output")?)
        }
        "fill" => fill_docx_content_control(
            input,
            cli::required_flag(&flags, "output")?,
            cli::required_flag(&flags, "tag")?,
            cli::required_flag(&flags, "value")?,
        ),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            "--action must be list, wrap-placeholders, or fill",
        )),
    }
}

pub(super) fn list_docx_content_controls(input_path: &str) -> Result<Value, ArtifactError> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !source.is_file()
        || !source
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx file",
        ));
    }
    validate_docx_package(source.to_string_lossy().as_ref())?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let parts = archive
        .file_names()
        .filter(|name| {
            name.starts_with("word/") && name.ends_with(".xml") && !name.starts_with("word/theme/")
        })
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let mut controls = Vec::new();
    for part in parts {
        let xml = read_docx_part(&mut archive, &part)?;
        for control in ooxml::blocks(&xml, "w:sdt") {
            let properties = ooxml::blocks(&control, "w:sdtPr")
                .into_iter()
                .next()
                .unwrap_or_default();
            let tag = ooxml::elements(&properties, "w:tag")
                .first()
                .and_then(|attributes| attributes.get("w:val"))
                .cloned()
                .unwrap_or_default();
            let alias = ooxml::elements(&properties, "w:alias")
                .first()
                .and_then(|attributes| attributes.get("w:val"))
                .cloned()
                .unwrap_or_default();
            let content = ooxml::blocks(&control, "w:sdtContent")
                .into_iter()
                .next()
                .unwrap_or_default();
            controls.push(json!({
                "part": part,
                "tag": tag,
                "alias": alias,
                "type": if ooxml::elements(&properties, "w:text").is_empty() { "other" } else { "plainText" },
                "text": ooxml::text_values(&content, "w:t").join(""),
            }));
        }
    }
    Ok(json!({"ok": true, "controls": controls}))
}

pub(super) fn wrap_docx_content_control_placeholders(
    input_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
    let (mut tags, mut ids) = read_content_control_metadata(input_path)?;
    let mut created_tags = Vec::new();
    let output = rewrite_docx_package(input_path, output_path, |name, bytes| {
        if name == "word/document.xml" {
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let (updated, tags_created) = wrap_docx_placeholder_xml(&xml, &mut tags, &mut ids)?;
            *bytes = updated.into_bytes();
            created_tags = tags_created;
        }
        Ok(())
    })?;
    if created_tags.is_empty() {
        let _ = fs::remove_file(&output);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no {{TAG}} placeholders found in supported main-body paragraphs",
        ));
    }
    Ok(json!({
        "ok": true,
        "output": output,
        "matches": created_tags.len(),
        "tags": created_tags,
        "parts": ["word/document.xml"],
    }))
}

pub(super) fn read_content_control_metadata(
    input_path: &str,
) -> Result<
    (
        std::collections::HashSet<String>,
        std::collections::HashSet<i64>,
    ),
    ArtifactError,
> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !source.is_file()
        || !source
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx file",
        ));
    }
    validate_docx_package(source.to_string_lossy().as_ref())?;
    let file = File::open(source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive.file_names().map(str::to_owned).collect::<Vec<_>>();
    let mut tags = std::collections::HashSet::new();
    let mut ids = std::collections::HashSet::new();
    for name in names.into_iter().filter(|name| {
        name.starts_with("word/") && name.ends_with(".xml") && !name.starts_with("word/theme/")
    }) {
        let xml = read_docx_part(&mut archive, &name)?;
        for control in ooxml::blocks(&xml, "w:sdt") {
            let properties = ooxml::blocks(&control, "w:sdtPr")
                .into_iter()
                .next()
                .unwrap_or_default();
            if let Some(tag) = ooxml::elements(&properties, "w:tag")
                .first()
                .and_then(|attributes| attributes.get("w:val"))
            {
                tags.insert(tag.clone());
            }
            if let Some(id) = ooxml::elements(&properties, "w:id")
                .first()
                .and_then(|attributes| attributes.get("w:val"))
            {
                ids.insert(id.parse::<i64>().map_err(|_| {
                    ArtifactError::new(
                        "invalid_ooxml_xml",
                        "existing content-control ID must be an integer",
                    )
                })?);
            }
        }
    }
    Ok((tags, ids))
}

pub(super) fn wrap_docx_placeholder_xml(
    xml: &str,
    tags: &mut std::collections::HashSet<String>,
    ids: &mut std::collections::HashSet<i64>,
) -> Result<(String, Vec<String>), ArtifactError> {
    let paragraphs = direct_body_children(xml)?
        .into_iter()
        .filter(|child| child.name == "w:p")
        .collect::<Vec<_>>();
    let mut paragraph_edits = Vec::new();
    let mut created = Vec::new();
    let mut next_id = 1i64;
    for paragraph_span in paragraphs {
        let paragraph = &xml[paragraph_span.start..paragraph_span.end];
        let children = direct_child_spans(paragraph)?;
        let full_text = children
            .iter()
            .filter(|child| child.name != "w:sdt")
            .map(|child| ooxml::text_values(&paragraph[child.start..child.end], "w:t").join(""))
            .collect::<String>();
        let matches = placeholder_matches(&full_text)?;
        if matches.is_empty() {
            continue;
        }
        let mut found = 0usize;
        let mut edits = Vec::<(usize, usize, String)>::new();
        for child in children.iter().filter(|child| child.name != "w:sdt") {
            let child_xml = &paragraph[child.start..child.end];
            let child_text = ooxml::text_values(child_xml, "w:t").join("");
            let tokens = placeholder_matches(&child_text)?;
            if tokens.is_empty() {
                continue;
            }
            if child.name != "w:r" {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "markers must be in a direct paragraph run containing only text and run properties",
                ));
            }
            if direct_child_spans(child_xml)?
                .iter()
                .any(|node| node.name != "w:rPr" && node.name != "w:t")
            {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "markers require a direct paragraph run containing only text and run properties",
                ));
            }
            let mut token_ids = Vec::with_capacity(tokens.len());
            for (_, _, tag) in &tokens {
                if !tags.insert(tag.clone()) {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        format!("duplicate or existing content-control tag: {tag:?}"),
                    ));
                }
                while ids.contains(&next_id) {
                    next_id = next_id.checked_add(1).ok_or_else(|| {
                        ArtifactError::new("invalid_arguments", "content-control IDs are exhausted")
                    })?;
                }
                ids.insert(next_id);
                token_ids.push(next_id);
                next_id = next_id.checked_add(1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", "content-control IDs are exhausted")
                })?;
                created.push(tag.clone());
            }
            found += tokens.len();
            edits.push((
                child.start,
                child.end,
                wrap_placeholder_run(child_xml, &child_text, &tokens, &token_ids)?,
            ));
        }
        if found != matches.len() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "markers split across runs or unsupported containers must be retyped in a single text run",
            ));
        }
        let mut updated = paragraph.to_owned();
        for (start, end, replacement) in edits.into_iter().rev() {
            updated.replace_range(start..end, &replacement);
        }
        paragraph_edits.push((paragraph_span.start, paragraph_span.end, updated));
    }
    if created.is_empty() {
        return Ok((xml.to_owned(), created));
    }
    let mut updated = xml.to_owned();
    for (start, end, paragraph) in paragraph_edits.into_iter().rev() {
        updated.replace_range(start..end, &paragraph);
    }
    Ok((updated, created))
}

pub(super) fn placeholder_matches(
    text: &str,
) -> Result<Vec<(usize, usize, String)>, ArtifactError> {
    let expression = regex::Regex::new(r"\{\{([A-Za-z0-9_-]+)\}\}")
        .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
    let mut tokens = Vec::new();
    let mut remainder = String::new();
    let mut cursor = 0usize;
    for captures in expression.captures_iter(text) {
        let whole = captures
            .get(0)
            .expect("placeholder match has a full capture");
        if text[..whole.start()].ends_with('{') || text[whole.end()..].starts_with('}') {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "malformed or unsupported {{TAG}} marker in main-body paragraph",
            ));
        }
        remainder.push_str(&text[cursor..whole.start()]);
        cursor = whole.end();
        tokens.push((whole.start(), whole.end(), captures[1].to_owned()));
    }
    remainder.push_str(&text[cursor..]);
    if remainder.contains("{{") || remainder.contains("}}") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "malformed or unsupported {{TAG}} marker in main-body paragraph",
        ));
    }
    Ok(tokens)
}

pub(super) fn wrap_placeholder_run(
    run: &str,
    text: &str,
    tokens: &[(usize, usize, String)],
    token_ids: &[i64],
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(run, 0).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            "content-control run opening tag is malformed",
        )
    })?;
    let opening = &run[..=open_end];
    let properties = direct_child_spans(run)?
        .into_iter()
        .find(|child| child.name == "w:rPr")
        .map(|child| run[child.start..child.end].to_owned())
        .unwrap_or_default();
    let mut output = String::new();
    let mut cursor = 0usize;
    for (index, (start, end, tag)) in tokens.iter().enumerate() {
        if *start > cursor {
            output.push_str(&content_control_text_run(
                opening,
                &properties,
                &text[cursor..*start],
            ));
        }
        let id = token_ids[index];
        output.push_str(&format!(
            "<w:sdt><w:sdtPr><w:tag w:val=\"{}\"/><w:alias w:val=\"{}\"/><w:id w:val=\"{id}\"/><w:text/></w:sdtPr><w:sdtContent>{}</w:sdtContent></w:sdt>",
            escape_xml_attribute(tag),
            escape_xml_attribute(tag),
            content_control_text_run(opening, &properties, &text[*start..*end])
        ));
        cursor = *end;
    }
    if cursor < text.len() {
        output.push_str(&content_control_text_run(
            opening,
            &properties,
            &text[cursor..],
        ));
    }
    Ok(output)
}

pub(super) fn content_control_text_run(opening: &str, properties: &str, text: &str) -> String {
    let text_opening =
        if text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) {
            "<w:t xml:space=\"preserve\">"
        } else {
            "<w:t>"
        };
    format!(
        "{}{}{}{}{}",
        opening,
        properties,
        text_opening,
        escape_xml_text(text),
        "</w:t></w:r>"
    )
}

pub(super) fn direct_child_spans(xml: &str) -> Result<Vec<BodyChildSpan>, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<String>::new();
    let mut direct_child = None::<(String, usize, usize)>;
    let mut children = Vec::new();
    loop {
        let event_start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let event_end = reader.buffer_position() as usize;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if stack.len() == 1 {
                    direct_child = Some((name.clone(), event_start, stack.len() + 1));
                }
                stack.push(name);
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if stack.len() == 1 {
                    children.push(BodyChildSpan {
                        name,
                        start: event_start,
                        end: event_end,
                    });
                }
            }
            quick_xml::events::Event::End(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if let Some((child_name, start, depth)) = direct_child.as_ref()
                    && *child_name == name
                    && stack.len() == *depth
                {
                    children.push(BodyChildSpan {
                        name: child_name.clone(),
                        start: *start,
                        end: event_end,
                    });
                    direct_child = None;
                }
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    Ok(children)
}

pub(super) fn fill_docx_content_control(
    input_path: &str,
    output_path: &str,
    requested_tag: &str,
    value: &str,
) -> Result<Value, ArtifactError> {
    if requested_tag.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "tag must be non-empty",
        ));
    }
    let mut modified_parts = Vec::new();
    let output = rewrite_docx_package(input_path, output_path, |name, bytes| {
        if !name.starts_with("word/") || !name.ends_with(".xml") || name.starts_with("word/theme/")
        {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let mut updated = xml.clone();
        let mut control_starts = xml_element_spans(&xml, "w:sdt")?
            .into_iter()
            .map(|span| span.start)
            .collect::<Vec<_>>();
        control_starts.reverse();
        let mut part_matches = 0usize;
        for start in control_starts {
            let Some(control_span) = xml_element_spans(&updated, "w:sdt")?
                .into_iter()
                .find(|span| span.start == start)
            else {
                continue;
            };
            let control = &updated[control_span.start..control_span.end];
            let properties = xml_element_spans(control, "w:sdtPr")?
                .into_iter()
                .next()
                .map(|span| control[span.start..span.end].to_owned())
                .unwrap_or_default();
            let tag_attributes = ooxml::elements(&properties, "w:tag");
            let tag = tag_attributes
                .first()
                .and_then(|attributes| attributes.get("w:val"));
            if tag.map(String::as_str) != Some(requested_tag) {
                continue;
            }
            if ooxml::elements(&properties, "w:text").is_empty() {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("tag {requested_tag:?} is not a plain-text content control"),
                ));
            }
            let replaced = replace_content_control_text(control, value)?;
            updated.replace_range(control_span.start..control_span.end, &replaced);
            part_matches += 1;
        }
        if part_matches > 0 {
            *bytes = updated.into_bytes();
            modified_parts.extend(std::iter::repeat_n(name.to_owned(), part_matches));
        }
        Ok(())
    })?;
    let matches = modified_parts.len();
    if matches == 0 {
        let _ = fs::remove_file(&output);
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("no plain-text content control found with tag {requested_tag:?}"),
        ));
    }
    Ok(json!({
        "ok": true,
        "output": output,
        "tag": requested_tag,
        "value": value,
        "matches": matches,
        "parts": modified_parts,
    }))
}

pub(super) fn replace_content_control_text(
    control: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    let content_span = xml_element_spans(control, "w:sdtContent")?
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "content control has no sdtContent")
        })?;
    let content = &control[content_span.start..content_span.end];
    let text_spans = xml_element_spans(content, "w:t")?;
    let mut updated_content = content.to_owned();
    if let Some(first) = text_spans.first() {
        for (index, span) in text_spans.iter().enumerate().rev() {
            let replacement = if index == 0 {
                set_xml_text_element(&content[span.start..span.end], "w:t", value)?
            } else {
                set_xml_text_element(&content[span.start..span.end], "w:t", "")?
            };
            updated_content.replace_range(span.start..span.end, &replacement);
        }
        let _ = first;
    } else {
        let run = format!(
            "<w:r>{}</w:r>",
            set_xml_text_element("<w:t></w:t>", "w:t", value)?
        );
        let paragraphs = xml_element_spans(content, "w:p")?;
        if let Some(paragraph) = paragraphs.first() {
            let closing = content[..paragraph.end].rfind("</w:p>").ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "paragraph is unterminated")
            })?;
            updated_content.insert_str(closing, &run);
        } else if let Some(existing_run) = xml_element_spans(content, "w:r")?.first() {
            let closing = content[..existing_run.end]
                .rfind("</w:r>")
                .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "run is unterminated"))?;
            updated_content
                .insert_str(closing, &set_xml_text_element("<w:t></w:t>", "w:t", value)?);
        } else {
            let content_close = content.rfind("</w:sdtContent>").ok_or_else(|| {
                ArtifactError::new(
                    "invalid_ooxml_xml",
                    "content control content is unterminated",
                )
            })?;
            updated_content.insert_str(content_close, &format!("<w:p>{run}</w:p>"));
        }
    }
    let mut updated = control.to_owned();
    updated.replace_range(content_span.start..content_span.end, &updated_content);
    Ok(updated)
}

pub(super) fn set_xml_text_element(
    block: &str,
    tag: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(block, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "text node opening tag is malformed")
    })?;
    let mut opening = block[..=open_end].to_owned();
    opening = set_xml_space_attribute(
        &opening,
        value.starts_with(char::is_whitespace) || value.ends_with(char::is_whitespace),
    );
    if opening.trim_end().ends_with("/>") {
        let slash = opening.rfind('/').ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_xml",
                "empty text node opening tag is malformed",
            )
        })?;
        opening.replace_range(slash..slash + 1, "");
        return Ok(format!("{}{}</{}>", opening, escape_xml_text(value), tag));
    }
    let closing = format!("</{tag}>");
    let close_start = block.rfind(&closing).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "text node closing tag is missing")
    })?;
    Ok(format!(
        "{}{}{}",
        opening,
        escape_xml_text(value),
        &block[close_start..]
    ))
}

pub(super) fn set_xml_space_attribute(opening: &str, preserve: bool) -> String {
    let Some(start) = opening.find("xml:space") else {
        if !preserve {
            return opening.to_owned();
        }
        let insertion = if opening.trim_end().ends_with("/>") {
            opening.rfind('/').unwrap_or(opening.len() - 1)
        } else {
            opening.rfind('>').unwrap_or(opening.len())
        };
        let mut updated = opening.to_owned();
        updated.insert_str(insertion, " xml:space=\"preserve\"");
        return updated;
    };
    let Some(equal) = opening[start..].find('=') else {
        return opening.to_owned();
    };
    let value_start = start + equal + 1;
    let quote_start = opening[value_start..]
        .find(['"', '\''])
        .map(|offset| value_start + offset);
    let Some(quote_start) = quote_start else {
        return opening.to_owned();
    };
    let quote = opening.as_bytes()[quote_start] as char;
    let Some(value_end_offset) = opening[quote_start + 1..].find(quote) else {
        return opening.to_owned();
    };
    let value_end = quote_start + 1 + value_end_offset;
    if preserve {
        let mut updated = opening.to_owned();
        updated.replace_range(quote_start + 1..value_end, "preserve");
        updated
    } else {
        let attribute_start = opening[..start].rfind(char::is_whitespace).unwrap_or(start);
        let mut updated = opening.to_owned();
        updated.replace_range(attribute_start..value_end + 1, "");
        updated
    }
}

pub(super) fn xml_element_spans(
    xml: &str,
    target: &str,
) -> Result<Vec<BodyChildSpan>, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<(String, usize)>::new();
    let mut spans = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let end = reader.buffer_position() as usize;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                stack.push((name, start));
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if name == target {
                    spans.push(BodyChildSpan {
                        name: name.to_owned(),
                        start,
                        end,
                    });
                }
            }
            quick_xml::events::Event::End(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if let Some((opened, opened_at)) = stack.pop()
                    && opened == name
                    && name == target
                {
                    spans.push(BodyChildSpan {
                        name: opened,
                        start: opened_at,
                        end,
                    });
                }
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    spans.sort_by_key(|span| span.start);
    Ok(spans)
}
