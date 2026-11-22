use super::*;

pub(super) fn rsid_strip_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let mut removed = 0usize;
    let mut parts_changed = Vec::new();
    let output = rewrite_docx_package(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "output")?,
        |name, bytes| {
            if is_rsid_story_part(name) {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (cleaned, count) = remove_rsid_attributes(&xml);
                if count > 0 {
                    *bytes = cleaned.into_bytes();
                    removed += count;
                    parts_changed.push(name.to_string());
                }
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "input": cli::required_flag(&flags, "input")?,
        "output": output,
        "rsidAttributesRemoved": removed,
        "partsChanged": parts_changed,
        "limitations": [
            "removes rsid attributes from document, header, footer, footnote, and endnote parts only",
            "does not redact in-document personal information or remove custom properties"
        ]
    }))
}

pub(super) fn is_rsid_story_part(name: &str) -> bool {
    let Some(stem) = name
        .strip_prefix("word/")
        .and_then(|name| name.strip_suffix(".xml"))
    else {
        return false;
    };
    matches!(stem, "document" | "footnotes" | "endnotes")
        || ["header", "footer"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| {
                !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit())
            })
        })
}

pub(super) fn remove_rsid_attributes(xml: &str) -> (String, usize) {
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    let mut removed = 0usize;
    while let Some(relative_start) = xml[cursor..].find('<') {
        let start = cursor + relative_start;
        output.push_str(&xml[cursor..start]);
        let suffix = &xml[start..];
        let (terminator, prefix_len) = if suffix.starts_with("<!--") {
            ("-->", 4)
        } else if suffix.starts_with("<![CDATA[") {
            ("]]>", 9)
        } else if suffix.starts_with("<?") {
            ("?>", 2)
        } else if suffix.starts_with("<!") {
            (">", 2)
        } else {
            (">", 1)
        };
        let Some(close_offset) = suffix[prefix_len..].find(terminator) else {
            output.push_str(suffix);
            return (output, removed);
        };
        let close_end = start + prefix_len + close_offset + terminator.len();
        let tag = &xml[start..close_end];
        if !tag.starts_with("</")
            && tag.starts_with('<')
            && !tag.starts_with("<!")
            && !tag.starts_with("<?")
        {
            let (cleaned, count) = strip_rsid_from_tag(tag);
            output.push_str(&cleaned);
            removed += count;
        } else {
            output.push_str(tag);
        }
        cursor = close_end;
    }
    output.push_str(&xml[cursor..]);
    (output, removed)
}

pub(super) fn strip_rsid_from_tag(tag: &str) -> (String, usize) {
    let Some(content) = tag.strip_prefix('<').and_then(|tag| tag.strip_suffix('>')) else {
        return (tag.to_string(), 0);
    };
    let name_end = content
        .find(char::is_whitespace)
        .unwrap_or_else(|| content.find('/').unwrap_or(content.len()));
    let element_name = &content[..name_end];
    let mut result = format!("<{element_name}");
    let mut cursor = name_end;
    let mut removed = 0usize;
    while cursor < content.len() {
        let segment_start = cursor;
        while cursor < content.len() && content.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= content.len() || content.as_bytes()[cursor] == b'/' {
            result.push_str(&content[segment_start..]);
            break;
        }
        let name_start = cursor;
        while cursor < content.len()
            && !content.as_bytes()[cursor].is_ascii_whitespace()
            && !matches!(content.as_bytes()[cursor], b'=' | b'/' | b'>')
        {
            cursor += 1;
        }
        if cursor == name_start {
            result.push_str(&content[segment_start..]);
            break;
        }
        let attribute = &content[name_start..cursor];
        while cursor < content.len() && content.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor < content.len() && content.as_bytes()[cursor] == b'=' {
            cursor += 1;
            while cursor < content.len() && content.as_bytes()[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            if cursor < content.len() && matches!(content.as_bytes()[cursor], b'\'' | b'"') {
                let quote = content.as_bytes()[cursor];
                cursor += 1;
                while cursor < content.len() && content.as_bytes()[cursor] != quote {
                    cursor += 1;
                }
                cursor = (cursor + 1).min(content.len());
            } else {
                while cursor < content.len()
                    && !content.as_bytes()[cursor].is_ascii_whitespace()
                    && content.as_bytes()[cursor] != b'/'
                {
                    cursor += 1;
                }
            }
        }
        if attribute.starts_with("w:rsid") {
            removed += 1;
        } else {
            result.push_str(&content[segment_start..cursor]);
        }
    }
    result.push('>');
    (result, removed)
}

pub(super) fn publishing_controls_remove_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "kind" | "text" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let kind = cli::required_flag(&flags, "kind")?;
    if !matches!(kind, "watermark" | "protection") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--kind must be watermark or protection",
        ));
    }
    let text = flags
        .iter()
        .find_map(|(flag, value)| (flag == "text").then_some(value.as_deref()).flatten());
    if kind == "protection" && text.is_some() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--text applies only when --kind=watermark",
        ));
    }
    let mut removed = 0usize;
    let mut modified_parts = Vec::new();
    let output = rewrite_docx_package(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "output")?,
        |name, bytes| {
            if kind == "protection" && name == "word/settings.xml" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (cleaned, changed) = remove_xml_element(&xml, "w:documentProtection")?;
                if changed {
                    *bytes = cleaned.into_bytes();
                    removed += 1;
                    modified_parts.push(name.to_string());
                }
            } else if kind == "watermark"
                && name.starts_with("word/")
                && name.ends_with(".xml")
                && !name.starts_with("word/theme/")
            {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (cleaned, count) = remove_matching_watermark_picts(&xml, text)?;
                if count > 0 {
                    *bytes = cleaned.into_bytes();
                    removed += count;
                    modified_parts.push(name.to_string());
                }
            }
            Ok(())
        },
    )?;
    if removed == 0 {
        let _ = fs::remove_file(&output);
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("no matching {kind} control was found"),
        ));
    }
    Ok(json!({
        "ok": true,
        "kind": kind,
        "input": cli::required_flag(&flags, "input")?,
        "output": output,
        "removed": removed,
        "modifiedParts": modified_parts,
    }))
}

pub(super) fn remove_matching_watermark_picts(
    xml: &str,
    requested_text: Option<&str>,
) -> Result<(String, usize), ArtifactError> {
    let mut matches = Vec::<(usize, usize, String)>::new();
    for (offset, pict) in ordered_docx_blocks(xml, "w:pict") {
        let matched = ooxml::elements(&pict, "v:textpath")
            .iter()
            .any(|attributes| {
                let label = attributes
                    .get("string")
                    .map(String::as_str)
                    .unwrap_or_default();
                !label.is_empty() && requested_text.is_none_or(|requested| requested == label)
            });
        if matched {
            matches.push((offset, offset + pict.len(), pict));
        }
    }
    if matches.is_empty() {
        return Ok((xml.to_string(), 0));
    }
    let mut result = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    for (start, end, _) in &matches {
        result.push_str(&xml[cursor..*start]);
        cursor = *end;
    }
    result.push_str(&xml[cursor..]);
    Ok((result, matches.len()))
}

pub(super) fn inspect_review_markup_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "kind" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let kind = cli::required_flag(&flags, "kind")?;
    if !matches!(kind, "comments" | "revisions") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--kind must be comments or revisions",
        ));
    }
    inspect_review_markup(cli::required_flag(&flags, "input")?, kind)
}

pub(super) fn inspect_review_markup(input_path: &str, kind: &str) -> Result<Value, ArtifactError> {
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
    let document = read_docx_part(&mut archive, "word/document.xml")?;
    let records = if kind == "comments" {
        let mut anchors = BTreeMap::<String, [usize; 3]>::new();
        for (tag, index) in [
            ("w:commentRangeStart", 0),
            ("w:commentRangeEnd", 1),
            ("w:commentReference", 2),
        ] {
            for attributes in ooxml::elements(&document, tag) {
                if let Some(id) = attributes.get("w:id") {
                    anchors.entry(id.clone()).or_default()[index] += 1;
                }
            }
        }
        let comments = match archive.by_name("word/comments.xml") {
            Ok(mut entry) => {
                let mut bytes = Vec::new();
                entry
                    .by_ref()
                    .take(MAX_DOCX_PART_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
                if bytes.len() as u64 > MAX_DOCX_PART_BYTES {
                    return Err(ArtifactError::new(
                        "ooxml_part_too_large",
                        "word/comments.xml exceeds the 2 MiB audit limit",
                    ));
                }
                let xml = String::from_utf8(bytes)
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                ooxml::blocks(&xml, "w:comment")
                    .into_iter()
                    .map(|comment| {
                        let attributes = ooxml::elements(&comment, "w:comment")
                            .into_iter()
                            .next()
                            .unwrap_or_default();
                        let id = attributes.get("w:id").cloned().unwrap_or_default();
                        let counts = anchors.get(&id).copied().unwrap_or_default();
                        json!({
                            "id": id,
                            "author": attributes.get("w:author").cloned().unwrap_or_default(),
                            "initials": attributes.get("w:initials").cloned().unwrap_or_default(),
                            "date": attributes.get("w:date").cloned().unwrap_or_default(),
                            "text": ooxml::text_values(&comment, "w:t").join(""),
                            "anchors": {
                                "rangeStarts": counts[0],
                                "rangeEnds": counts[1],
                                "references": counts[2],
                            }
                        })
                    })
                    .collect::<Vec<_>>()
            }
            Err(zip::result::ZipError::FileNotFound) => Vec::new(),
            Err(error) => {
                return Err(ArtifactError::new(
                    "invalid_ooxml_package",
                    error.to_string(),
                ));
            }
        };
        comments
    } else {
        let parts = archive
            .file_names()
            .filter(|name| name.starts_with("word/") && name.ends_with(".xml"))
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let mut revisions = Vec::new();
        for part in parts {
            let xml = match read_docx_part(&mut archive, &part) {
                Ok(xml) => xml,
                Err(error) if error.code == "invalid_ooxml_package" => continue,
                Err(error) => return Err(error),
            };
            for tag in ["ins", "del", "moveFrom", "moveTo"] {
                let tag_name = format!("w:{tag}");
                for revision in ooxml::blocks(&xml, &tag_name) {
                    let attributes = ooxml::elements(&revision, &tag_name)
                        .into_iter()
                        .next()
                        .unwrap_or_default();
                    let mut text = ooxml::text_values(&revision, "w:t");
                    text.extend(ooxml::text_values(&revision, "w:delText"));
                    revisions.push(json!({
                        "part": part,
                        "kind": tag,
                        "id": attributes.get("w:id").cloned().unwrap_or_default(),
                        "author": attributes.get("w:author").cloned().unwrap_or_default(),
                        "date": attributes.get("w:date").cloned().unwrap_or_default(),
                        "text": text.join(""),
                    }));
                }
            }
        }
        revisions
    };
    Ok(json!({
        "ok": true,
        "kind": kind,
        "input": source.to_string_lossy(),
        "records": records,
    }))
}
