use super::*;

pub(super) fn redact_text_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut emails = false;
    let mut phones = false;
    let mut patterns = Vec::new();
    let mut replacements = Vec::new();
    let mut preserve_length = true;
    let mut include_comments = false;
    let mut mask_char = "█".to_owned();
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--emails" => {
                emails = true;
                index += 1;
            }
            "--phones" => {
                phones = true;
                index += 1;
            }
            "--no-preserve-length" | "--no_preserve_length" => {
                preserve_length = false;
                index += 1;
            }
            "--include-comments" | "--include_comments" => {
                include_comments = true;
                index += 1;
            }
            "--input" | "--output" | "--pattern" | "--replacement" | "--mask-char"
            | "--mask_char" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    "--pattern" => patterns.push(value.clone()),
                    "--replacement" => replacements.push(value.clone()),
                    _ => mask_char = value.clone(),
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
    if mask_char.chars().count() != 1 || !mask_char.chars().all(is_valid_xml_character) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "mask character must be exactly one valid XML character",
        ));
    }
    let mut specifications = Vec::<String>::new();
    if emails {
        specifications.push(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b".to_owned());
    }
    if phones {
        specifications
            .push(r"(?:(?:\+?\d{1,3}[\s-]?)?(?:\(\d{3}\)|\d{3})[\s-]?)\d{3}[\s-]?\d{4}".to_owned());
    }
    for pattern in &patterns {
        if pattern.is_empty() || pattern.chars().count() > 500 {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "each --pattern must contain 1 to 500 characters",
            ));
        }
        specifications.push(pattern.clone());
    }
    if specifications.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "provide --emails, --phones, or at least one --pattern",
        ));
    }
    if !replacements.is_empty()
        && replacements.len() != 1
        && replacements.len() != specifications.len()
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "provide one --replacement for all rules or one for each rule",
        ));
    }
    if preserve_length && replacements.iter().any(String::is_empty) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "length-preserving replacements must not be empty",
        ));
    }
    if replacements.len() == 1 {
        replacements.resize(specifications.len(), replacements[0].clone());
    }
    let mut rules = Vec::with_capacity(specifications.len());
    for (rule_index, pattern) in specifications.iter().enumerate() {
        let regex = regex::RegexBuilder::new(pattern)
            .case_insensitive(emails && rule_index == 0)
            .build()
            .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
        rules.push(DocxRedactionRule {
            pattern: regex,
            replacement: replacements.get(rule_index).cloned(),
        });
    }

    let mut total_matches = 0usize;
    let mut paragraphs_touched = 0usize;
    let mut modified_parts = Vec::new();
    let mut processed_parts = Vec::new();
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if is_redaction_story_part(name) || (include_comments && name == "word/comments.xml") {
            processed_parts.push(name.to_owned());
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let (redacted, matches, paragraphs) =
                redact_docx_story(&xml, &rules, &mask_char, preserve_length)?;
            if matches > 0 {
                *bytes = redacted.into_bytes();
                total_matches += matches;
                paragraphs_touched += paragraphs;
                modified_parts.push(name.to_owned());
            }
        }
        Ok(())
    })?;
    if total_matches == 0 {
        let _ = fs::remove_file(&output_path);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no redaction patterns matched the selected DOCX text",
        ));
    }
    Ok(json!({
        "ok": true,
        "input": input,
        "output": output_path,
        "matches": total_matches,
        "paragraphsTouched": paragraphs_touched,
        "partsProcessed": processed_parts,
        "modifiedParts": modified_parts,
        "preserveLength": preserve_length,
        "includeComments": include_comments,
        "limitations": ["images, charts, embedded files, and other non-text content are not inspected"]
    }))
}

pub(super) fn is_redaction_story_part(name: &str) -> bool {
    if matches!(
        name,
        "word/document.xml" | "word/footnotes.xml" | "word/endnotes.xml"
    ) {
        return true;
    }
    let Some(stem) = name
        .strip_prefix("word/")
        .and_then(|name| name.strip_suffix(".xml"))
    else {
        return false;
    };
    ["header", "footer"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|number| {
            !number.is_empty() && number.chars().all(|digit| digit.is_ascii_digit())
        })
    })
}

pub(super) fn redact_docx_story(
    xml: &str,
    rules: &[DocxRedactionRule],
    mask_char: &str,
    preserve_length: bool,
) -> Result<(String, usize, usize), ArtifactError> {
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    let mut matches_total = 0usize;
    let mut paragraphs_touched = 0usize;
    for (offset, original_paragraph) in ordered_docx_blocks(xml, "w:p") {
        output.push_str(&xml[cursor..offset]);
        cursor = offset + original_paragraph.len();
        let text_blocks = ordered_docx_blocks(&original_paragraph, "w:t");
        let mut segments = text_blocks
            .iter()
            .map(|(_, block)| ooxml::text_values(block, "w:t").join(""))
            .collect::<Vec<_>>();
        let full_text = segments.join("");
        if full_text.is_empty() {
            output.push_str(&original_paragraph);
            continue;
        }
        let mut spans = Vec::<(usize, usize, usize)>::new();
        for (rule_index, rule) in rules.iter().enumerate() {
            for found in rule.pattern.find_iter(&full_text) {
                if found.start() != found.end() {
                    let start = full_text[..found.start()].chars().count();
                    let end = start + full_text[found.start()..found.end()].chars().count();
                    spans.push((start, end, rule_index));
                }
            }
        }
        spans.sort_by_key(|(start, end, _)| (*start, std::cmp::Reverse(end - start)));
        let mut chosen = Vec::<(usize, usize, usize)>::new();
        let mut last_end = 0usize;
        for span in spans {
            if span.0 < last_end {
                continue;
            }
            last_end = span.1;
            chosen.push(span);
        }
        if chosen.is_empty() {
            output.push_str(&original_paragraph);
            continue;
        }
        let mut rewritten = full_text.chars().collect::<Vec<_>>();
        for (start, end, rule_index) in chosen.iter().rev() {
            let length = end - start;
            let replacement = if let Some(replacement) = &rules[*rule_index].replacement {
                if preserve_length {
                    let replacement_chars = replacement.chars().collect::<Vec<_>>();
                    let mut expanded = Vec::with_capacity(length);
                    while expanded.len() < length {
                        expanded.extend(replacement_chars.iter().copied());
                    }
                    expanded.truncate(length);
                    expanded
                } else {
                    replacement.chars().collect()
                }
            } else {
                mask_char.chars().cycle().take(length).collect()
            };
            rewritten.splice(*start..*end, replacement);
        }
        if preserve_length && rewritten.len() != full_text.chars().count() {
            return Err(ArtifactError::new(
                "ooxml_edit_error",
                "expected length-preserving redaction",
            ));
        }
        let new_text = rewritten.into_iter().collect::<String>();
        let new_chars = new_text.chars().collect::<Vec<_>>();
        let mut offset = 0usize;
        let segment_count = segments.len();
        for (segment_index, segment) in segments.iter_mut().enumerate() {
            let take = if segment_index + 1 < segment_count {
                segment.chars().count()
            } else {
                new_chars.len().saturating_sub(offset)
            };
            let start = offset.min(new_chars.len());
            let end = offset.saturating_add(take).min(new_chars.len());
            *segment = new_chars[start..end].iter().collect();
            offset += take;
        }
        let mut updated = String::with_capacity(original_paragraph.len());
        let mut paragraph_cursor = 0usize;
        for (index, (block_offset, block)) in text_blocks.iter().enumerate() {
            updated.push_str(&original_paragraph[paragraph_cursor..*block_offset]);
            updated.push_str(&replace_text_block(block, &segments[index]));
            paragraph_cursor = block_offset + block.len();
        }
        updated.push_str(&original_paragraph[paragraph_cursor..]);
        output.push_str(&updated);
        matches_total += chosen.len();
        paragraphs_touched += 1;
    }
    output.push_str(&xml[cursor..]);
    Ok((output, matches_total, paragraphs_touched))
}
