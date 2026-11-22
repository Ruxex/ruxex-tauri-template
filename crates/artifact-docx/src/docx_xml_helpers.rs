use super::*;

pub(super) fn resolve_revision_markup(
    xml: &str,
    operation: &str,
) -> Result<(String, usize), ArtifactError> {
    let mut updated = xml.to_string();
    let mut count = 0usize;
    for kind in ["ins", "del", "moveFrom", "moveTo"] {
        let keep = match operation {
            "accept" => matches!(kind, "ins" | "moveTo"),
            _ => matches!(kind, "del" | "moveFrom"),
        };
        let tag = format!("w:{kind}");
        let found = count_xml_start_tags(&updated, &tag);
        if found == 0 {
            continue;
        }
        if keep {
            for _ in 0..found {
                let (unwrapped, changed) = unwrap_first_xml_element(
                    &updated,
                    &tag,
                    operation == "reject" && matches!(kind, "del" | "moveFrom"),
                )?;
                if !changed {
                    break;
                }
                updated = unwrapped;
            }
        } else {
            let (cleaned, _) = remove_xml_element(&updated, &tag)?;
            updated = cleaned;
        }
        count += found;
    }
    for tag in [
        "w:moveFromRangeStart",
        "w:moveFromRangeEnd",
        "w:moveToRangeStart",
        "w:moveToRangeEnd",
    ] {
        let found = count_xml_start_tags(&updated, tag);
        if found > 0 {
            let (cleaned, _) = remove_xml_element(&updated, tag)?;
            updated = cleaned;
            count += found;
        }
    }
    Ok((updated, count))
}

pub(super) fn count_xml_start_tags(xml: &str, tag: &str) -> usize {
    let opening = format!("<{tag}");
    let mut cursor = 0usize;
    let mut count = 0usize;
    while let Some(offset) = xml[cursor..].find(&opening) {
        let start = cursor + offset;
        let after_name = start + opening.len();
        if xml[after_name..].chars().next().is_none_or(|character| {
            character.is_ascii_whitespace() || matches!(character, '/' | '>')
        }) {
            count += 1;
        }
        cursor = after_name;
    }
    count
}

pub(super) fn unwrap_first_xml_element(
    xml: &str,
    tag: &str,
    convert_deleted_text: bool,
) -> Result<(String, bool), ArtifactError> {
    let opening = format!("<{tag}");
    let closing = format!("</{tag}>");
    let mut search_from = 0usize;
    loop {
        let Some(relative_start) = xml[search_from..].find(&opening) else {
            return Ok((xml.to_string(), false));
        };
        let start = search_from + relative_start;
        let after_name = start + opening.len();
        if xml[after_name..].chars().next().is_some_and(|character| {
            !character.is_ascii_whitespace() && !matches!(character, '/' | '>')
        }) {
            search_from = after_name;
            continue;
        }
        let open_end = find_xml_tag_end(xml, start).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag} element"))
        })?;
        if xml[start..open_end].trim_end().ends_with('/') {
            let mut result = String::with_capacity(xml.len());
            result.push_str(&xml[..start]);
            result.push_str(&xml[open_end + 1..]);
            return Ok((result, true));
        }
        let mut cursor = open_end + 1;
        let mut depth = 1usize;
        let mut close_start = None;
        while let Some(relative_tag) = xml[cursor..].find('<') {
            let tag_start = cursor + relative_tag;
            if xml[tag_start..].starts_with(&closing) {
                depth -= 1;
                if depth == 0 {
                    close_start = Some(tag_start);
                    break;
                }
                cursor = tag_start + closing.len();
                continue;
            }
            if xml[tag_start..].starts_with(&opening) {
                let next = tag_start + opening.len();
                if xml[next..].chars().next().is_none_or(|character| {
                    character.is_ascii_whitespace() || matches!(character, '/' | '>')
                }) {
                    let nested_end = find_xml_tag_end(xml, tag_start).ok_or_else(|| {
                        ArtifactError::new(
                            "invalid_ooxml_xml",
                            format!("unterminated {tag} element"),
                        )
                    })?;
                    if !xml[tag_start..nested_end].trim_end().ends_with('/') {
                        depth += 1;
                    }
                    cursor = nested_end + 1;
                    continue;
                }
            }
            cursor = tag_start + 1;
        }
        let close_start = close_start.ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_xml",
                format!("missing closing {tag} element"),
            )
        })?;
        let end = close_start + closing.len();
        let mut inner = xml[open_end + 1..close_start].to_string();
        if convert_deleted_text {
            inner = inner
                .replace("<w:delText", "<w:t")
                .replace("</w:delText>", "</w:t>");
        }
        let mut result = String::with_capacity(xml.len());
        result.push_str(&xml[..start]);
        result.push_str(&inner);
        result.push_str(&xml[end..]);
        return Ok((result, true));
    }
}

pub(super) fn find_xml_tag_end(xml: &str, start: usize) -> Option<usize> {
    let mut quote = None;
    for (offset, character) in xml[start..].char_indices() {
        if let Some(active_quote) = quote {
            if character == active_quote {
                quote = None;
            }
        } else if matches!(character, '\'' | '"') {
            quote = Some(character);
        } else if character == '>' {
            return Some(start + offset);
        }
    }
    None
}
