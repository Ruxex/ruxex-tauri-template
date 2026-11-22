use super::*;

pub(super) fn text_replace_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut replacements = Vec::new();
    let mut replace_all = false;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--all" => {
                replace_all = true;
                index += 1;
            }
            "--input" | "--output" | "--replace" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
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
    if replacements.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "provide at least one --replace OLD=NEW",
        ));
    }
    let mut first_done = vec![false; replacements.len()];
    let mut replacements_applied = 0usize;
    let mut modified_parts = Vec::new();
    let mut skipped_matches = Vec::new();
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if is_text_replacement_story_part(name) {
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let (replaced, count, skipped) =
                replace_docx_text_in_story(&xml, name, &replacements, replace_all, &mut first_done);
            if count > 0 {
                *bytes = replaced.into_bytes();
                replacements_applied += count;
                modified_parts.push(name.to_string());
            }
            skipped_matches.extend(skipped);
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": input,
        "output": output_path,
        "replacementsApplied": replacements_applied,
        "modifiedParts": modified_parts,
        "mode": if replace_all { "all" } else { "first per requested value" },
        "skippedMatches": skipped_matches,
        "limitations": [
            "text matches cannot cross paragraph boundaries",
            "paragraphs with structural OOXML boundaries are skipped when they contain a requested match"
        ]
    }))
}

pub(super) fn parse_text_replacement(value: &str) -> Result<(String, String), ArtifactError> {
    let Some((old, new)) = value.split_once('=') else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--replace must be formatted as OLD=NEW",
        ));
    };
    if old.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "OLD text must not be empty",
        ));
    }
    Ok((old.to_string(), new.to_string()))
}

pub(super) fn is_text_replacement_story_part(name: &str) -> bool {
    name == "word/document.xml"
        || (name.starts_with("word/header") || name.starts_with("word/footer"))
            && name.ends_with(".xml")
            && !name["word/".len()..].contains('/')
}

pub(super) fn replace_docx_text_in_story(
    xml: &str,
    part: &str,
    replacements: &[(String, String)],
    replace_all: bool,
    first_done: &mut [bool],
) -> (String, usize, Vec<Value>) {
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    let mut total = 0usize;
    let mut skipped = Vec::new();
    for (paragraph_index, (offset, original_paragraph)) in
        ordered_docx_blocks(xml, "w:p").into_iter().enumerate()
    {
        output.push_str(&xml[cursor..offset]);
        cursor = offset + original_paragraph.len();
        let mut paragraph = original_paragraph;
        let text_blocks = ordered_docx_blocks(&paragraph, "w:t");
        let mut values = text_blocks
            .iter()
            .map(|(_, block)| ooxml::text_values(block, "w:t").join(""))
            .collect::<Vec<_>>();
        let mut paragraph_changed = false;
        for (replacement_index, (old, new)) in replacements.iter().enumerate() {
            if !replace_all && first_done[replacement_index] {
                continue;
            }
            let mut replaced_this_value = false;
            let mut search_from = 0usize;
            loop {
                let combined = values.join("");
                let Some(start) = combined[search_from..]
                    .find(old)
                    .map(|offset| offset + search_from)
                else {
                    break;
                };
                let boundaries = replacement_boundaries(&paragraph);
                if !boundaries.is_empty() {
                    skipped.push(json!({
                        "part": part,
                        "paragraphIndex": paragraph_index,
                        "old": old,
                        "reason": format!("paragraph contains structural boundary: {}", boundaries.join(", ")),
                    }));
                    break;
                }
                replace_text_span(&mut values, start, start + old.len(), new);
                total += 1;
                paragraph_changed = true;
                replaced_this_value = true;
                first_done[replacement_index] = true;
                if !replace_all {
                    break;
                }
                search_from = start + new.len();
                if search_from > values.iter().map(String::len).sum::<usize>() {
                    break;
                }
            }
            if replaced_this_value && !replace_all {
                continue;
            }
        }
        if paragraph_changed {
            let mut updated = String::with_capacity(paragraph.len());
            let mut block_cursor = 0usize;
            for (index, (block_offset, block)) in text_blocks.iter().enumerate() {
                updated.push_str(&paragraph[block_cursor..*block_offset]);
                updated.push_str(&replace_text_block(block, &values[index]));
                block_cursor = *block_offset + block.len();
            }
            updated.push_str(&paragraph[block_cursor..]);
            paragraph = updated;
        }
        output.push_str(&paragraph);
    }
    output.push_str(&xml[cursor..]);
    (output, total, skipped)
}

pub(super) fn replacement_boundaries(paragraph: &str) -> Vec<String> {
    const BOUNDARIES: &[&str] = &[
        "fldChar",
        "fldSimple",
        "instrText",
        "delInstrText",
        "commentRangeStart",
        "commentRangeEnd",
        "commentReference",
        "ins",
        "del",
        "moveFrom",
        "moveTo",
        "moveFromRangeStart",
        "moveFromRangeEnd",
        "moveToRangeStart",
        "moveToRangeEnd",
        "customXmlDelRangeStart",
        "customXmlDelRangeEnd",
        "customXmlInsRangeStart",
        "customXmlInsRangeEnd",
        "bookmarkStart",
        "bookmarkEnd",
        "drawing",
        "pict",
        "object",
        "tab",
        "ptab",
        "br",
        "cr",
        "lastRenderedPageBreak",
        "footnoteReference",
        "endnoteReference",
        "hyperlink",
        "sdt",
        "sdtContent",
        "proofErr",
        "permStart",
        "permEnd",
        "altChunk",
        "sym",
    ];
    BOUNDARIES
        .iter()
        .filter(|name| xml_contains_tag(paragraph, &format!("w:{name}")))
        .map(|name| format!("w:{name}"))
        .collect()
}

pub(super) fn xml_contains_tag(xml: &str, tag: &str) -> bool {
    let opening = format!("<{tag}");
    let mut cursor = 0usize;
    while let Some(offset) = xml[cursor..].find(&opening) {
        let start = cursor + offset + opening.len();
        if xml[start..].chars().next().is_none_or(|character| {
            character.is_ascii_whitespace() || matches!(character, '/' | '>')
        }) {
            return true;
        }
        cursor = start;
    }
    false
}

pub(super) fn replace_text_span(
    values: &mut [String],
    start: usize,
    end: usize,
    replacement: &str,
) {
    let mut offset = 0usize;
    for value in values {
        let original = value.clone();
        let node_start = offset;
        let node_end = node_start + original.len();
        offset = node_end;
        if node_end <= start || node_start >= end {
            continue;
        }
        let local_start = start.saturating_sub(node_start).min(original.len());
        let local_end = end.saturating_sub(node_start).min(original.len());
        let inserted = if node_start <= start && start < node_end {
            replacement
        } else {
            ""
        };
        *value = format!(
            "{}{}{}",
            &original[..local_start],
            inserted,
            &original[local_end..]
        );
    }
}

pub(super) fn replace_text_block(block: &str, text: &str) -> String {
    let Some(open_end) = block.find('>') else {
        return block.to_string();
    };
    let Some(close_start) = block.rfind("</w:t>") else {
        return block.to_string();
    };
    let mut opening = block[..=open_end].to_string();
    if text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) {
        if !opening.contains("xml:space=") {
            opening.insert_str(opening.len() - 1, " xml:space=\"preserve\"");
        }
    }
    format!(
        "{}{}{}",
        opening,
        escape_xml_text(text),
        &block[close_start..]
    )
}

pub(super) fn escape_xml_text(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
