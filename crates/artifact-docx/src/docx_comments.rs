use super::*;

pub(super) fn comments_extract_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output-json" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output-json")?;
    extract_docx_comments(input, output)
}

pub(super) fn comments_manage_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "operation" | "id" | "text" | "resolved" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let operation = cli::required_flag(&flags, "operation")?;
    if !matches!(operation, "update" | "resolve" | "strip") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--operation must be update, resolve, or strip",
        ));
    }
    let comment_id = flags
        .iter()
        .find(|(flag, _)| flag == "id")
        .and_then(|(_, value)| value.as_deref());
    let text = flags
        .iter()
        .find(|(flag, _)| flag == "text")
        .and_then(|(_, value)| value.as_deref());
    if operation != "strip" && comment_id.is_none() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--id is required for update and resolve",
        ));
    }
    if operation == "update" && text.is_none() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--text is required for update",
        ));
    }
    let resolved = flags
        .iter()
        .find(|(flag, _)| flag == "resolved")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or("true");
    if !matches!(resolved, "true" | "false") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--resolved must be true or false",
        ));
    }
    manage_docx_comments(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "output")?,
        operation,
        comment_id,
        text,
        resolved == "true",
    )
}

pub(super) fn manage_docx_comments(
    input_path: &str,
    output_path: &str,
    operation: &str,
    comment_id: Option<&str>,
    text: Option<&str>,
    resolved: bool,
) -> Result<Value, ArtifactError> {
    let mut changes = 0usize;
    let output = rewrite_docx_package(input_path, output_path, |name, bytes| {
        if !name.starts_with("word/") || !name.ends_with(".xml") || name.starts_with("word/theme/")
        {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let mut updated = xml.clone();
        if operation == "strip" {
            for tag in [
                "w:commentRangeStart",
                "w:commentRangeEnd",
                "w:commentReference",
            ] {
                let count = xml_element_spans(&updated, tag)?.len();
                let (without_markers, _) = remove_xml_element(&updated, tag)?;
                updated = without_markers;
                changes += count;
            }
            if name == "word/comments.xml" {
                let count = xml_element_spans(&updated, "w:comment")?.len();
                let (without_comments, _) = remove_xml_element(&updated, "w:comment")?;
                updated = without_comments;
                changes += count;
            }
        } else if name == "word/comments.xml" {
            let requested_id = comment_id.unwrap_or_default();
            let spans = xml_element_spans(&updated, "w:comment")?;
            for span in spans.into_iter().rev() {
                let current = &updated[span.start..span.end];
                let attributes = ooxml::elements(current, "w:comment")
                    .into_iter()
                    .next()
                    .unwrap_or_default();
                if attributes.get("w:id").map(String::as_str) != Some(requested_id) {
                    continue;
                }
                let replacement = if operation == "update" {
                    replace_comment_text(current, text.unwrap_or_default())?
                } else if resolved {
                    set_unqualified_attribute_on_tag(
                        current,
                        "w:comment",
                        "w:id",
                        requested_id,
                        "w:done",
                        "1",
                    )?
                } else {
                    remove_attribute_from_tag(current, "w:comment", "w:id", requested_id, "w:done")?
                };
                updated.replace_range(span.start..span.end, &replacement);
                changes += 1;
            }
        }
        if updated != xml {
            *bytes = updated.into_bytes();
        }
        Ok(())
    })?;
    if changes == 0 {
        let _ = fs::remove_file(&output);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no matching classic comment markup was found",
        ));
    }
    Ok(json!({
        "ok": true,
        "operation": operation,
        "input": input_path,
        "output": output,
        "changes": changes,
        "limitations": [
            "classic comments only; modern threaded comment parts and interoperability are not fully handled"
        ]
    }))
}

pub(super) fn replace_comment_text(comment: &str, value: &str) -> Result<String, ArtifactError> {
    let comment_open_end = find_xml_tag_end(comment, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "comment opening tag is malformed")
    })?;
    let paragraph = xml_element_spans(comment, "w:p")?
        .first()
        .map(|span| &comment[span.start..span.end]);
    let paragraph_opening = paragraph
        .and_then(|paragraph| {
            find_xml_tag_end(paragraph, 0).map(|end| paragraph[..=end].to_owned())
        })
        .unwrap_or_else(|| "<w:p>".to_owned());
    let text_opening =
        if value.starts_with(char::is_whitespace) || value.ends_with(char::is_whitespace) {
            "<w:t xml:space=\"preserve\">"
        } else {
            "<w:t>"
        };
    Ok(format!(
        "{}{}<w:r>{}{}{}{}",
        &comment[..=comment_open_end],
        paragraph_opening,
        text_opening,
        escape_xml_text(value),
        "</w:t></w:r></w:p>",
        "</w:comment>"
    ))
}

pub(super) fn remove_attribute_from_tag(
    xml: &str,
    tag: &str,
    match_attribute: &str,
    match_value: &str,
    attribute: &str,
) -> Result<String, ArtifactError> {
    let opening = format!("<{tag}");
    let mut search_from = 0usize;
    while let Some(relative_start) = xml[search_from..].find(&opening) {
        let start = search_from + relative_start;
        let end = find_xml_tag_end(xml, start).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag}"))
        })?;
        let attributes = crate::ooxml::parse_attributes(&xml[start + 1..end]);
        if attributes
            .get(match_attribute)
            .is_some_and(|value| value == match_value)
        {
            let Some(value) = attributes.get(attribute) else {
                return Ok(xml.to_owned());
            };
            let needle = format!("{attribute}=\"{value}\"");
            let attr_start = xml[start..=end].find(&needle).ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", format!("could not remove {attribute}"))
            })? + start;
            let begin = xml[start..attr_start]
                .rfind(char::is_whitespace)
                .map(|offset| start + offset)
                .unwrap_or(attr_start);
            let mut updated = xml.to_owned();
            updated.replace_range(begin..attr_start + needle.len(), "");
            return Ok(updated);
        }
        search_from = end + 1;
    }
    Err(ArtifactError::new(
        "invalid_ooxml_xml",
        format!("could not locate {tag} element"),
    ))
}

pub(super) fn comments_add_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None::<String>;
    let mut output = None::<String>;
    let mut paragraph_index = None::<usize>;
    let mut single_text = None::<String>;
    let mut author = "Ruxex".to_owned();
    let mut initials = None::<String>;
    let mut additions = Vec::<(String, String)>::new();
    let mut ignore_case = false;
    let mut require_all = false;
    let mut index = 0usize;
    while index < args.len() {
        let flag = args[index].as_str();
        if flag == "--json" {
            index += 1;
            continue;
        }
        if flag == "--ignore-case" {
            ignore_case = true;
            index += 1;
            continue;
        }
        if flag == "--require-all" {
            require_all = true;
            index += 1;
            continue;
        }
        let value = args.get(index + 1).ok_or_else(|| {
            ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
        })?;
        match flag {
            "--input" => input = Some(value.clone()),
            "--output" => output = Some(value.clone()),
            "--paragraph-index" => {
                paragraph_index = Some(value.parse::<usize>().map_err(|_| {
                    ArtifactError::new(
                        "invalid_arguments",
                        "paragraph index must be a non-negative integer",
                    )
                })?)
            }
            "--text" => single_text = Some(value.clone()),
            "--author" => author = value.clone(),
            "--initials" => initials = Some(value.clone()),
            "--add" => {
                let Some((needle, comment)) = value.split_once('=') else {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        "--add must be formatted as contains=comment text",
                    ));
                };
                additions.push((needle.to_owned(), comment.to_owned()));
            }
            other => {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("unknown flag: {other}"),
                ));
            }
        }
        index += 2;
    }
    let input =
        input.ok_or_else(|| ArtifactError::new("invalid_arguments", "--input is required"))?;
    let output =
        output.ok_or_else(|| ArtifactError::new("invalid_arguments", "--output is required"))?;
    let initials =
        initials.unwrap_or_else(|| author.chars().take(2).collect::<String>().to_uppercase());
    if author.trim().is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "author must not be empty",
        ));
    }
    let has_index = paragraph_index.is_some();
    let has_additions = !additions.is_empty();
    let pattern_mode = !has_index;
    if has_index == has_additions {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "provide either --paragraph-index with --text or one or more --add patterns",
        ));
    }
    let mut unmatched_patterns = Vec::new();
    let requests = if let Some(paragraph_index) = paragraph_index {
        let text = single_text.ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "--text is required with --paragraph-index",
            )
        })?;
        if text.trim().is_empty() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "comment text must be non-empty",
            ));
        }
        vec![(paragraph_index, text)]
    } else {
        if single_text.is_some() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "--text is only used with --paragraph-index",
            ));
        }
        let paragraphs = read_docx_body_paragraph_texts(&input)?;
        let mut requests = Vec::new();
        for (needle, comment) in additions {
            if needle.is_empty() {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "comment match patterns must not be empty",
                ));
            }
            if comment.trim().is_empty() {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "comment text must be non-empty",
                ));
            }
            let target = paragraphs.iter().position(|visible| {
                if ignore_case {
                    visible.to_lowercase().contains(&needle.to_lowercase())
                } else {
                    visible.contains(&needle)
                }
            });
            if let Some(target) = target {
                requests.push((target, comment));
            } else {
                unmatched_patterns.push(needle);
            }
        }
        if require_all && !unmatched_patterns.is_empty() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!(
                    "{} patterns were not matched: {:?}",
                    unmatched_patterns.len(),
                    unmatched_patterns
                ),
            ));
        }
        requests
    };
    if requests.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("no paragraphs matched the requested patterns: {unmatched_patterns:?}"),
        ));
    }
    let additions = write_docx_comments(&input, &output, &requests, &author, &initials)?;
    let mut result = additions;
    if pattern_mode {
        result["unmatchedPatterns"] = json!(unmatched_patterns);
    }
    Ok(result)
}

pub(super) fn comments_apply_patches_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "patch-json" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    apply_docx_comment_patches(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "patch-json")?,
        cli::required_flag(&flags, "output")?,
    )
}

pub(super) fn apply_docx_comment_patches(
    input_path: &str,
    patch_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
    let patch_source = Path::new(patch_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("patch_read_error", error.to_string()))?;
    if !patch_source.is_file() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "patch JSON must be a regular file",
        ));
    }
    let patch_text = fs::read_to_string(&patch_source)
        .map_err(|error| ArtifactError::new("patch_read_error", error.to_string()))?;
    let patch: Value = serde_json::from_str(&patch_text)
        .map_err(|error| ArtifactError::new("invalid_json", error.to_string()))?;
    let operations = patch.get("ops").and_then(Value::as_array).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            "patch JSON must contain an 'ops' array",
        )
    })?;
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    validate_docx_package(source.to_string_lossy().as_ref())?;
    let mut source_archive = ZipArchive::new(
        File::open(&source)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    if !source_archive
        .file_names()
        .any(|name| name == "word/comments.xml")
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "word/comments.xml not found",
        ));
    }
    let comments_xml = read_docx_part(&mut source_archive, "word/comments.xml")?;
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let mut updated_comments = comments_xml.clone();
    let mut applied = 0usize;
    let mut touched_ids = std::collections::BTreeSet::<String>::new();
    let mut warnings = Vec::new();
    for (index, operation) in operations.iter().enumerate() {
        let Some(operation) = operation.as_object() else {
            warnings.push(format!("operation {index}: missing comment id"));
            continue;
        };
        let Some(id_value) = operation.get("id").filter(|value| !value.is_null()) else {
            warnings.push(format!("operation {index}: missing comment id"));
            continue;
        };
        let id = json_value_to_python_string(id_value);
        let Some(span) = find_comment_span_by_id(&updated_comments, &id)? else {
            warnings.push(format!("comment id {id} not found"));
            continue;
        };
        let original = &updated_comments[span.start..span.end];
        let mut comment = original.to_owned();
        let mut changed = false;
        if let Some(value) = operation.get("replace").filter(|value| !value.is_null()) {
            comment = replace_comment_paragraphs(&comment, &json_value_to_python_string(value))?;
            changed = true;
        }
        if let Some(value) = operation.get("append").filter(|value| !value.is_null()) {
            for line in split_patch_lines(&json_value_to_python_string(value)) {
                comment = append_comment_paragraph(&comment, &line)?;
            }
            changed = true;
        }
        match operation.get("resolved").and_then(Value::as_bool) {
            Some(true) => {
                comment = set_unqualified_attribute_on_tag(
                    &comment,
                    "w:comment",
                    "w:id",
                    &id,
                    "w:done",
                    "1",
                )?;
                comment = set_unqualified_attribute_on_tag(
                    &comment,
                    "w:comment",
                    "w:id",
                    &id,
                    "w:date",
                    &now,
                )?;
                changed = true;
            }
            Some(false)
                if ooxml::elements(&comment, "w:comment")
                    .first()
                    .is_some_and(|attributes| attributes.contains_key("w:done")) =>
            {
                comment = remove_attribute_from_tag(&comment, "w:comment", "w:id", &id, "w:done")?;
                comment = set_unqualified_attribute_on_tag(
                    &comment,
                    "w:comment",
                    "w:id",
                    &id,
                    "w:date",
                    &now,
                )?;
                changed = true;
            }
            _ => {}
        }
        if changed {
            updated_comments.replace_range(span.start..span.end, &comment);
            applied += 1;
            touched_ids.insert(id);
        }
    }
    if touched_ids.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no matching comments were changed",
        ));
    }
    let output = rewrite_docx_package(input_path, output_path, |name, bytes| {
        if name == "word/comments.xml" {
            *bytes = updated_comments.as_bytes().to_vec();
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": source,
        "output": output,
        "comments_touched": touched_ids.len(),
        "ops_applied": applied,
        "warnings": warnings,
        "limitations": ["classic comments only; modern threaded comments are not handled"]
    }))
}

pub(super) fn json_value_to_python_string(value: &Value) -> String {
    match value {
        Value::String(value) => value.clone(),
        Value::Null => "None".to_owned(),
        Value::Bool(true) => "True".to_owned(),
        Value::Bool(false) => "False".to_owned(),
        Value::Number(value) => value.to_string(),
        _ => value.to_string(),
    }
}

pub(super) fn split_patch_lines(value: &str) -> Vec<String> {
    value
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect()
}

pub(super) fn find_comment_span_by_id(
    xml: &str,
    id: &str,
) -> Result<Option<BodyChildSpan>, ArtifactError> {
    for span in xml_element_spans(xml, "w:comment")?.into_iter().rev() {
        let comment = &xml[span.start..span.end];
        if ooxml::elements(comment, "w:comment")
            .first()
            .and_then(|attributes| attributes.get("w:id"))
            .is_some_and(|value| value == id)
        {
            return Ok(Some(span));
        }
    }
    Ok(None)
}

pub(super) fn replace_comment_paragraphs(
    comment: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(comment, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "comment opening tag is malformed")
    })?;
    let closing = "</w:comment>";
    if !comment.ends_with(closing) {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "comment element is missing its closing tag",
        ));
    }
    let mut preserved_children = String::new();
    for child in direct_child_spans(comment)? {
        if child.name != "w:p" {
            preserved_children.push_str(&comment[child.start..child.end]);
        }
    }
    let lines = split_patch_lines(value);
    let lines = if lines.is_empty() {
        vec![String::new()]
    } else {
        lines
    };
    let paragraphs = lines
        .iter()
        .map(|line| comment_paragraph(line))
        .collect::<String>();
    Ok(format!(
        "{}{}{}{}",
        &comment[..=open_end],
        preserved_children,
        paragraphs,
        closing
    ))
}

pub(super) fn append_comment_paragraph(
    comment: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    insert_before_root_close(comment, "w:comment", &comment_paragraph(value))
}

pub(super) fn comment_paragraph(value: &str) -> String {
    let space = if value.starts_with(char::is_whitespace) || value.ends_with(char::is_whitespace) {
        " xml:space=\"preserve\""
    } else {
        ""
    };
    format!(
        "<w:p><w:r><w:t{space}>{}</w:t></w:r></w:p>",
        escape_xml_text(value)
    )
}

pub(super) fn read_docx_body_paragraph_texts(
    input_path: &str,
) -> Result<Vec<String>, ArtifactError> {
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
    let document = read_docx_part(&mut archive, "word/document.xml")?;
    Ok(ordered_docx_blocks(&document, "w:p")
        .into_iter()
        .map(|(_, paragraph)| {
            ooxml::text_values(&paragraph, "w:t")
                .into_iter()
                .chain(ooxml::text_values(&paragraph, "w:delText"))
                .collect()
        })
        .collect())
}

pub(super) fn write_docx_comments(
    input_path: &str,
    output_path: &str,
    requests: &[(usize, String)],
    author: &str,
    initials: &str,
) -> Result<Value, ArtifactError> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !source.is_file() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx file",
        ));
    }
    let source_file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut source_archive = ZipArchive::new(source_file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let document = read_docx_part(&mut source_archive, "word/document.xml")?;
    let paragraph_spans = ordered_docx_blocks(&document, "w:p");
    for (index, _) in requests {
        if *index >= paragraph_spans.len() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("paragraph index {index} is outside the document body"),
            ));
        }
    }
    let existing_comment_xml = match read_docx_part(&mut source_archive, "word/comments.xml") {
        Ok(xml) => Some(xml),
        Err(error) if error.code == "invalid_ooxml_package" => None,
        Err(error) => return Err(error),
    };
    let next_comment_id = existing_comment_xml
        .as_deref()
        .map(|xml| {
            ooxml::elements(xml, "w:comment")
                .into_iter()
                .filter_map(|attributes| {
                    attributes.get("w:id").and_then(|id| id.parse::<u64>().ok())
                })
                .max()
        })
        .flatten()
        .map(|maximum| maximum.saturating_add(1))
        .unwrap_or(0);
    let mut next_id = next_comment_id;
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let mut ids = Vec::with_capacity(requests.len());
    let mut by_paragraph = BTreeMap::<usize, Vec<(u64, String)>>::new();
    let mut comment_fragments = String::new();
    for (paragraph_index, text) in requests {
        if text.trim().is_empty() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "comment text must be non-empty",
            ));
        }
        let id = next_id;
        next_id = next_id
            .checked_add(1)
            .ok_or_else(|| ArtifactError::new("invalid_arguments", "comment IDs are exhausted"))?;
        ids.push(id);
        by_paragraph
            .entry(*paragraph_index)
            .or_default()
            .push((id, text.clone()));
        comment_fragments.push_str(&format!(
            "<w:comment w:id=\"{id}\" w:author=\"{}\" w:initials=\"{}\" w:date=\"{}\"><w:p><w:pPr><w:pStyle w:val=\"CommentText\"/></w:pPr><w:r><w:t>{}</w:t></w:r></w:p></w:comment>",
            escape_xml_attribute(author),
            escape_xml_attribute(initials),
            escape_xml_attribute(&now),
            escape_xml_text(text),
        ));
    }
    let mut updated_document = document.clone();
    for (paragraph_index, (offset, paragraph)) in paragraph_spans.iter().enumerate().rev() {
        let Some(paragraph_comments) = by_paragraph.get(&paragraph_index) else {
            continue;
        };
        let replacement = insert_comment_markers(paragraph, paragraph_comments)?;
        updated_document.replace_range(*offset..*offset + paragraph.len(), &replacement);
    }
    let mut additional_parts = Vec::new();
    let names = source_archive
        .file_names()
        .map(str::to_owned)
        .collect::<std::collections::HashSet<_>>();
    let comments_xml = if let Some(xml) = existing_comment_xml.as_ref() {
        insert_before_root_close(xml, "w:comments", &comment_fragments)?
    } else {
        format!(
            "<w:comments xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">{comment_fragments}</w:comments>"
        )
    };
    if !names.contains("word/comments.xml") {
        additional_parts.push((
            "word/comments.xml".to_owned(),
            comments_xml.clone().into_bytes(),
        ));
    }
    let relationship_type =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
    let relationship_xml = if names.contains("word/_rels/document.xml.rels") {
        None
    } else {
        Some(format!(
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{relationship_type}\" Target=\"comments.xml\"/></Relationships>"
        ))
    };
    if let Some(xml) = relationship_xml {
        additional_parts.push(("word/_rels/document.xml.rels".to_owned(), xml.into_bytes()));
    }
    let output = rewrite_docx_package_with_additional_parts(
        input_path,
        output_path,
        additional_parts,
        |name, bytes| {
            if name == "word/document.xml" {
                *bytes = updated_document.as_bytes().to_vec();
            } else if name == "word/comments.xml" {
                *bytes = comments_xml.as_bytes().to_vec();
            } else if name == "word/_rels/document.xml.rels" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (updated, added) = ensure_comments_relationship(&xml)?;
                if added {
                    *bytes = updated.into_bytes();
                }
            } else if name == "[Content_Types].xml" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (updated, added) = ensure_comments_content_type(&xml)?;
                if added {
                    *bytes = updated.into_bytes();
                }
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "output": output,
        "commentIds": ids,
        "paragraphIndexes": requests.iter().map(|(index, _)| index).collect::<Vec<_>>(),
        "addedComments": requests.len(),
        "limitations": ["anchors to an entire body paragraph; classic comments only"]
    }))
}

pub(super) fn insert_comment_markers(
    paragraph: &str,
    comments: &[(u64, String)],
) -> Result<String, ArtifactError> {
    let children = direct_child_spans(paragraph)?;
    let insertion = children
        .iter()
        .find(|child| child.name == "w:pPr")
        .map(|child| child.end)
        .unwrap_or(0);
    let mut starts = String::new();
    for (id, _) in comments.iter().rev() {
        starts.push_str(&format!("<w:commentRangeStart w:id=\"{id}\"/>"));
    }
    let mut updated = paragraph.to_owned();
    updated.insert_str(insertion, &starts);
    let close = updated.rfind("</w:p>").ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            "target paragraph has no closing w:p tag",
        )
    })?;
    let mut endings = String::new();
    for (id, _) in comments {
        endings.push_str(&format!(
            "<w:commentRangeEnd w:id=\"{id}\"/><w:r><w:rPr><w:rStyle w:val=\"CommentReference\"/></w:rPr><w:commentReference w:id=\"{id}\"/></w:r>"
        ));
    }
    updated.insert_str(close, &endings);
    Ok(updated)
}

pub(super) fn ensure_comments_content_type(xml: &str) -> Result<(String, bool), ArtifactError> {
    const CONTENT_TYPE: &str =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml";
    let matches = ooxml::elements(xml, "Override")
        .into_iter()
        .filter(|attributes| {
            attributes
                .get("PartName")
                .is_some_and(|value| value == "/word/comments.xml")
        })
        .collect::<Vec<_>>();
    if matches.len() > 1 {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "[Content_Types].xml contains duplicate comments overrides",
        ));
    }
    if let Some(attributes) = matches.first() {
        if attributes
            .get("ContentType")
            .is_some_and(|value| value == CONTENT_TYPE)
        {
            return Ok((xml.to_owned(), false));
        }
        return set_unqualified_attribute_on_tag(
            xml,
            "Override",
            "PartName",
            "/word/comments.xml",
            "ContentType",
            CONTENT_TYPE,
        )
        .map(|updated| (updated, true));
    }
    let fragment =
        format!("<Override PartName=\"/word/comments.xml\" ContentType=\"{CONTENT_TYPE}\"/>");
    insert_before_root_close(xml, "Types", &fragment).map(|updated| (updated, true))
}

pub(super) fn ensure_comments_relationship(xml: &str) -> Result<(String, bool), ArtifactError> {
    const REL_TYPE: &str =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
    let matches = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter(|attributes| {
            attributes
                .get("Type")
                .is_some_and(|value| value == REL_TYPE)
        })
        .collect::<Vec<_>>();
    if matches.len() > 1 {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "document relationships contain duplicate comments relationships",
        ));
    }
    if let Some(attributes) = matches.first() {
        let target = attributes
            .get("Target")
            .map(String::as_str)
            .unwrap_or("")
            .replace('\\', "/");
        let resolved = if target.starts_with('/') {
            target.trim_start_matches('/').to_owned()
        } else {
            format!("word/{target}")
        };
        if resolved != "word/comments.xml" {
            return Err(ArtifactError::new(
                "invalid_ooxml_xml",
                "existing comments relationship does not target word/comments.xml",
            ));
        }
        return Ok((xml.to_owned(), false));
    }
    let used_ids = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter_map(|attributes| attributes.get("Id").cloned())
        .collect::<std::collections::HashSet<_>>();
    let mut number = 1usize;
    while used_ids.contains(&format!("rId{number}")) {
        number += 1;
    }
    let fragment =
        format!("<Relationship Id=\"rId{number}\" Type=\"{REL_TYPE}\" Target=\"comments.xml\"/>");
    insert_before_root_close(xml, "Relationships", &fragment).map(|updated| (updated, true))
}

pub(super) fn extract_docx_comments(
    input_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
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
    let mut comments = BTreeMap::<String, Value>::new();
    if archive.file_names().any(|name| name == "word/comments.xml") {
        let xml = read_docx_part(&mut archive, "word/comments.xml")?;
        for comment in ooxml::blocks(&xml, "w:comment") {
            let attributes = ooxml::elements(&comment, "w:comment")
                .into_iter()
                .next()
                .unwrap_or_default();
            let Some(id) = attributes.get("w:id").cloned() else {
                continue;
            };
            let paragraphs = ooxml::blocks(&comment, "w:p")
                .iter()
                .map(|paragraph| docx_paragraph_text(paragraph))
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>();
            let text = if paragraphs.is_empty() {
                ooxml::text_values(&comment, "w:t")
                    .join("")
                    .trim()
                    .to_owned()
            } else {
                paragraphs.join("\n")
            };
            comments.insert(
                id.clone(),
                json!({
                    "id": id,
                    "author": attributes.get("w:author"),
                    "date": attributes.get("w:date"),
                    "initials": attributes.get("w:initials"),
                    "resolved": attributes.get("w:done").is_some_and(|value| value == "1"),
                    "text": text,
                    "anchors": [],
                }),
            );
        }
    }

    let mut parts = archive
        .file_names()
        .filter(|name| is_docx_story_part(name))
        .map(str::to_owned)
        .collect::<Vec<_>>();
    parts.sort();
    parts.retain(|part| part != "word/document.xml");
    parts.insert(0, "word/document.xml".to_owned());
    for part in parts {
        if !archive.file_names().any(|name| name == part) {
            continue;
        }
        let xml = read_docx_part(&mut archive, &part)?;
        for paragraph in ooxml::blocks(&xml, "w:p") {
            let (text, markers) = docx_paragraph_text_and_comment_markers(&paragraph)?;
            if markers.is_empty() {
                continue;
            }
            let paragraph = text.chars().take(200).collect::<String>();
            let mut paragraph_markers = BTreeMap::<String, Vec<&str>>::new();
            for (id, marker) in markers {
                paragraph_markers.entry(id).or_default().push(marker);
            }
            for (id, markers) in paragraph_markers {
                if let Some(comment) = comments.get_mut(&id)
                    && let Some(anchors) = comment.get_mut("anchors").and_then(Value::as_array_mut)
                {
                    anchors.push(json!({
                        "part": part,
                        "markers": markers,
                        "paragraph": paragraph,
                    }));
                }
            }
        }
    }

    let mut ids = comments.keys().cloned().collect::<Vec<_>>();
    ids.sort_by(
        |left, right| match (left.parse::<u64>(), right.parse::<u64>()) {
            (Ok(left), Ok(right)) => left.cmp(&right),
            (Ok(_), Err(_)) => std::cmp::Ordering::Less,
            (Err(_), Ok(_)) => std::cmp::Ordering::Greater,
            (Err(_), Err(_)) => left.cmp(right),
        },
    );
    let comment_values = ids
        .into_iter()
        .filter_map(|id| comments.remove(&id))
        .collect::<Vec<_>>();
    let report = json!({
        "file": source.to_string_lossy(),
        "comment_count": comment_values.len(),
        "comments": comment_values,
        "limitations": [
            "classic comments only; modern threaded comment parts are not handled",
            "anchors report containing paragraphs, not exact character spans",
            "comments in shapes and textboxes are not handled",
        ],
    });
    let destination = Path::new(output_path);
    let parent = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
    let destination = parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?
        .join(destination.file_name().ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "output path must include a file name")
        })?);
    let bytes = serde_json::to_vec_pretty(&report)
        .map_err(|error| ArtifactError::new("json_write_error", error.to_string()))?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                ArtifactError::new(
                    "output_exists",
                    format!("output already exists: {}", destination.display()),
                )
            } else {
                ArtifactError::new("json_write_error", error.to_string())
            }
        })?;
    if let Err(error) = file.write_all(&[bytes, b"\n".to_vec()].concat()) {
        let _ = fs::remove_file(&destination);
        return Err(ArtifactError::new("json_write_error", error.to_string()));
    }
    Ok(json!({
        "ok": true,
        "output": destination.to_string_lossy(),
        "comment_count": report["comment_count"],
    }))
}

pub(super) fn is_docx_story_part(part: &str) -> bool {
    if part == "word/document.xml" {
        return true;
    }
    let Some(file_name) = part.strip_prefix("word/") else {
        return false;
    };
    ["header", "footer"].iter().any(|prefix| {
        file_name
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(".xml"))
            .is_some_and(|number| {
                !number.is_empty() && number.chars().all(|ch| ch.is_ascii_digit())
            })
    })
}

pub(super) fn docx_paragraph_text(paragraph: &str) -> Result<String, ArtifactError> {
    Ok(docx_paragraph_text_and_comment_markers(paragraph)?.0)
}

pub(super) fn docx_paragraph_text_and_comment_markers(
    paragraph: &str,
) -> Result<(String, Vec<(String, &'static str)>), ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(paragraph);
    reader.config_mut().check_end_names = true;
    let mut text = String::new();
    let mut in_text = false;
    let mut markers = Vec::new();
    loop {
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if name == "w:t" {
                    in_text = true;
                }
                if name == "w:tab" {
                    text.push('\t');
                } else if name == "w:br" || name == "w:cr" {
                    text.push('\n');
                } else if name == "w:commentRangeStart" || name == "w:commentRangeEnd" {
                    let id = event
                        .attributes()
                        .with_checks(true)
                        .find_map(|attribute| {
                            attribute
                                .ok()
                                .filter(|attribute| attribute.key.as_ref() == b"w:id")
                        })
                        .and_then(|attribute| {
                            attribute.decode_and_unescape_value(reader.decoder()).ok()
                        })
                        .map(|value| value.into_owned());
                    if let Some(id) = id {
                        markers.push((
                            id,
                            if name == "w:commentRangeStart" {
                                "start"
                            } else {
                                "end"
                            },
                        ));
                    }
                }
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if name == "w:tab" {
                    text.push('\t');
                } else if name == "w:br" || name == "w:cr" {
                    text.push('\n');
                } else if name == "w:commentRangeStart" || name == "w:commentRangeEnd" {
                    for attribute in event.attributes().with_checks(true) {
                        let attribute = attribute.map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?;
                        if attribute.key.as_ref() == b"w:id" {
                            let id = attribute
                                .decode_and_unescape_value(reader.decoder())
                                .map_err(|error| {
                                    ArtifactError::new("invalid_ooxml_xml", error.to_string())
                                })?
                                .into_owned();
                            markers.push((
                                id,
                                if name == "w:commentRangeStart" {
                                    "start"
                                } else {
                                    "end"
                                },
                            ));
                        }
                    }
                }
            }
            quick_xml::events::Event::Text(event) if in_text => {
                let decoded = event
                    .xml_content()
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                text.push_str(
                    &quick_xml::escape::unescape(&decoded).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?,
                );
            }
            quick_xml::events::Event::CData(event) if in_text => {
                text.push_str(
                    &event.xml_content().map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?,
                );
            }
            quick_xml::events::Event::End(event) => {
                if event.name().as_ref() == b"w:t" {
                    in_text = false;
                }
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    Ok((text.trim().to_owned(), markers))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comment_text_replacement_preserves_paragraph_properties_and_escapes_text() {
        let comment = r#"<w:comment w:id="4" w:author="Ada"><w:p w14:paraId="A1"><w:pPr><w:pStyle w:val="CommentText"/></w:pPr><w:r><w:t>old</w:t></w:r></w:p></w:comment>"#;

        let updated = replace_comment_text(comment, "  fix <this> & that  ").unwrap();

        assert!(updated.starts_with(
            r#"<w:comment w:id="4" w:author="Ada"><w:p w14:paraId="A1"><w:r><w:t xml:space="preserve">"#
        ));
        assert!(updated.contains("fix &lt;this&gt; &amp; that"));
        assert!(updated.ends_with("</w:t></w:r></w:p></w:comment>"));
    }

    #[test]
    fn comment_attribute_removal_only_changes_the_requested_element() {
        let xml = r#"<w:comments><w:comment w:id="1" w:done="1"/><w:comment w:id="2" w:done="0"/></w:comments>"#;

        let updated = remove_attribute_from_tag(xml, "w:comment", "w:id", "2", "w:done").unwrap();

        assert!(updated.contains(r#"<w:comment w:id="1" w:done="1"/>"#));
        assert!(updated.contains(r#"<w:comment w:id="2"/>"#));
        assert_eq!(
            remove_attribute_from_tag(&updated, "w:comment", "w:id", "2", "w:done").unwrap(),
            updated
        );
        assert!(remove_attribute_from_tag(xml, "w:comment", "w:id", "missing", "w:done").is_err());
        assert!(
            remove_attribute_from_tag("<w:comment", "w:comment", "w:id", "1", "w:done").is_err()
        );
    }

    #[test]
    fn comment_paragraph_reader_decodes_text_and_collects_range_markers() {
        let paragraph = r#"<w:p><w:commentRangeStart w:id="7"/><w:r><w:t>  A and B</w:t><w:tab/><w:t>C</w:t><w:br/><w:t>D  </w:t></w:r><w:commentRangeEnd w:id="7"/><w:commentReference w:id="7"/></w:p>"#;

        let (text, markers) = docx_paragraph_text_and_comment_markers(paragraph).unwrap();

        assert_eq!(text, "A and B\tC\nD");
        assert_eq!(
            markers,
            vec![("7".to_owned(), "start"), ("7".to_owned(), "end")]
        );
    }

    #[test]
    fn comment_paragraph_reader_handles_empty_breaks_and_cdata() {
        let paragraph = "<w:p><w:r><w:t><![CDATA[review]]></w:t><w:cr/></w:r></w:p>";

        assert_eq!(docx_paragraph_text(paragraph).unwrap(), "review");
        assert!(docx_paragraph_text("<w:p><w:r><w:t>broken</w:r></w:p>").is_err());
    }
}
