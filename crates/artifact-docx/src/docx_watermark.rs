use super::*;

pub(super) fn watermark_add_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "text" | "header-part" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    let text = cli::required_flag(&flags, "text")?;
    let header_part = flags
        .iter()
        .find(|(flag, _)| flag == "header-part")
        .and_then(|(_, value)| value.as_deref());
    add_docx_watermark(input, output, text, header_part)
}

pub(super) fn add_docx_watermark(
    input_path: &str,
    output_path: &str,
    text: &str,
    requested_header: Option<&str>,
) -> Result<Value, ArtifactError> {
    if text.trim().is_empty() || !text.chars().all(is_valid_xml_character) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "watermark text must be non-empty valid XML text",
        ));
    }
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
    let output = Path::new(output_path);
    if !output
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a different .docx file",
        ));
    }
    let output_parent = output
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(output_parent)
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let output = output_parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?
        .join(output.file_name().ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "output path must include a file name")
        })?);
    if output == source {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input and output paths must be different",
        ));
    }
    if fs::metadata(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?
        .len()
        > MAX_DOCX_PACKAGE_BYTES
    {
        return Err(ArtifactError::new(
            "package_too_large",
            "DOCX exceeds the 64 MiB operation limit",
        ));
    }

    let mut archive = ZipArchive::new(
        File::open(&source)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let archive_comment = archive.comment().to_vec();
    let mut names = std::collections::HashSet::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        if !names.insert(entry.name().to_owned()) {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "duplicate ZIP part names make the header target ambiguous",
            ));
        }
    }
    let document_xml = read_docx_part(&mut archive, "word/document.xml").map_err(|_| {
        ArtifactError::new(
            "invalid_ooxml_package",
            "no usable referenced header: document part is missing",
        )
    })?;
    let relationships_xml =
        read_docx_part(&mut archive, "word/_rels/document.xml.rels").map_err(|_| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "no usable referenced header: relationships part is missing",
            )
        })?;
    let relationships = ooxml::elements(&relationships_xml, "Relationship");
    let mut by_id = BTreeMap::<String, (String, String, String)>::new();
    for relationship in relationships {
        let Some(id) = relationship.get("Id") else {
            continue;
        };
        let record = (
            relationship.get("Type").cloned().unwrap_or_default(),
            relationship.get("TargetMode").cloned().unwrap_or_default(),
            relationship.get("Target").cloned().unwrap_or_default(),
        );
        if by_id.insert(id.clone(), record).is_some() {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "duplicate relationship IDs make the header target ambiguous",
            ));
        }
    }
    let mut referenced_headers = std::collections::BTreeSet::new();
    for reference in ooxml::elements(&document_xml, "w:headerReference") {
        let relationship_id = reference.get("r:id").ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "header reference has no relationship ID",
            )
        })?;
        let (kind, mode, target) = by_id.get(relationship_id).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "header reference has no matching relationship",
            )
        })?;
        if kind != "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header"
            || (!mode.is_empty() && mode != "Internal")
        {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "header reference must point to an internal header relationship",
            ));
        }
        let part = if let Some(target) = target.strip_prefix('/') {
            target.to_string()
        } else {
            crate::ooxml::normalize_target(target, "word")
        };
        if !part.starts_with("word/")
            || !part.ends_with(".xml")
            || !names.contains(&part)
            || part.split('/').any(|component| component == "..")
        {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "referenced header part is missing or outside word/*.xml",
            ));
        }
        referenced_headers.insert(part);
    }
    let selected_header = if let Some(requested) = requested_header {
        if !referenced_headers.contains(requested) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "--header-part must name an existing referenced header part",
            ));
        }
        requested.to_owned()
    } else {
        match referenced_headers.len() {
            0 => {
                return Err(ArtifactError::new(
                    "invalid_ooxml_package",
                    "no usable referenced header; this helper does not create headers",
                ));
            }
            1 => referenced_headers.into_iter().next().unwrap_or_default(),
            _ => {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "multiple referenced headers; select one with --header-part",
                ));
            }
        }
    };
    let header_xml = read_docx_part(&mut archive, &selected_header)?;
    let xml = header_xml.as_str();
    let root_name = validate_header_root(xml)?;
    let namespace_prefix = choose_vml_prefix(xml, &root_name)?;
    let ids = ooxml::elements(xml, "v:shape")
        .into_iter()
        .filter_map(|attributes| attributes.get("id").cloned())
        .chain(
            ooxml::elements(xml, "v:shapetype")
                .into_iter()
                .filter_map(|attributes| attributes.get("id").cloned()),
        )
        .collect::<std::collections::HashSet<_>>();
    let mut number = 1usize;
    while ids.contains(&format!("RuxexWatermark{number}"))
        || ids.contains(&format!("RuxexWatermarkType{number}"))
    {
        number += 1;
    }
    let snippet = watermark_vml(&namespace_prefix, number, text);
    let patched = insert_header_watermark(xml, &root_name, &namespace_prefix, &snippet)?;
    let header_xml = patched.into_bytes();
    drop(archive);

    let output_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&output)
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                ArtifactError::new(
                    "output_exists",
                    format!("output already exists: {}", output.display()),
                )
            } else {
                ArtifactError::new("ooxml_write_error", error.to_string())
            }
        })?;
    let write_result = rewrite_docx_preserving_zip(
        &source,
        output_file,
        &selected_header,
        &header_xml,
        &archive_comment,
    );
    if let Err(error) = write_result {
        let _ = fs::remove_file(&output);
        return Err(error);
    }
    Ok(json!({
        "ok": true,
        "input": source,
        "output": output,
        "modifiedParts": [selected_header],
        "limitations": [
            "adds to one existing referenced header only; other section/first-page/even-page headers are unchanged",
            "classic VML text only; renderer appearance varies; render and inspect every page"
        ]
    }))
}

pub(super) fn rewrite_docx_preserving_zip(
    source: &Path,
    output: File,
    target_part: &str,
    target_xml: &[u8],
    archive_comment: &[u8],
) -> Result<(), ArtifactError> {
    let mut input = ZipArchive::new(
        File::open(source)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut writer = ZipWriter::new(output);
    writer.set_raw_comment(archive_comment.to_vec().into_boxed_slice());
    let mut total = 0u64;
    for index in 0..input.len() {
        let entry = input
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let name = entry.name().to_owned();
        let is_directory = entry.is_dir();
        let comment = entry.comment().to_owned();
        let compression = entry.compression();
        let modified = entry.last_modified().unwrap_or_default();
        let mode = entry
            .unix_mode()
            .unwrap_or(if is_directory { 0o755 } else { 0o644 });
        let extra = entry.extra_data().unwrap_or_default().to_vec();
        let mut bytes = Vec::new();
        if !is_directory {
            entry
                .take(MAX_DOCX_PACKAGE_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
            total += bytes.len() as u64;
            if total > MAX_DOCX_PACKAGE_BYTES {
                return Err(ArtifactError::new(
                    "package_too_large",
                    "uncompressed DOCX content exceeds the 64 MiB operation limit",
                ));
            }
        }
        let contents = if name == target_part {
            target_xml
        } else {
            &bytes
        };
        let mut options = FullFileOptions::default()
            .compression_method(compression)
            .last_modified_time(modified)
            .unix_permissions(mode & 0o777)
            .with_file_comment(comment);
        append_zip_extra_fields(&mut options, &extra)?;
        if is_directory {
            writer
                .add_directory(name, options)
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
        } else {
            writer
                .start_file(name, options)
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
            writer
                .write_all(contents)
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
        }
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    Ok(())
}

pub(super) fn append_zip_extra_fields(
    options: &mut FullFileOptions<'static>,
    extra: &[u8],
) -> Result<(), ArtifactError> {
    let mut cursor = 0usize;
    while cursor + 4 <= extra.len() {
        let id = u16::from_le_bytes([extra[cursor], extra[cursor + 1]]);
        let length = u16::from_le_bytes([extra[cursor + 2], extra[cursor + 3]]) as usize;
        cursor += 4;
        let end = cursor
            .checked_add(length)
            .filter(|end| *end <= extra.len())
            .ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_package", "malformed ZIP extra field")
            })?;
        if id != 0x0001 {
            options
                .add_extra_data(id, &extra[cursor..end], false)
                .map_err(|error| ArtifactError::new("archive_metadata_error", error.to_string()))?;
        }
        cursor = end;
    }
    if cursor != extra.len() {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "malformed ZIP extra field",
        ));
    }
    Ok(())
}

pub(super) fn validate_header_root(xml: &str) -> Result<String, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut root = None;
    let mut depth = 0usize;
    loop {
        match reader.read_event() {
            Ok(quick_xml::events::Event::Start(event)) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if root.is_none() {
                    root = Some(name.clone());
                }
                depth += 1;
            }
            Ok(quick_xml::events::Event::Empty(event)) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if root.is_none() {
                    root = Some(name);
                }
            }
            Ok(quick_xml::events::Event::End(_)) => depth = depth.saturating_sub(1),
            Ok(quick_xml::events::Event::Eof) => break,
            Ok(_) => {}
            Err(error) => return Err(ArtifactError::new("invalid_ooxml_xml", error.to_string())),
        }
    }
    let root =
        root.ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "header XML is empty"))?;
    if depth != 0 {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "header XML is incomplete",
        ));
    }
    let expected_namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    let prefix = root.split_once(':').map(|(prefix, _)| prefix);
    let expected_qname = if prefix.is_some() {
        format!("{}:hdr", prefix.unwrap_or_default())
    } else {
        "hdr".to_owned()
    };
    if root != expected_qname {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "selected header must have a w:hdr root",
        ));
    }
    let start = xml
        .find(&format!("<{root}"))
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "header root element is missing"))?;
    let end = xml[start..]
        .find('>')
        .map(|offset| start + offset)
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "header root start tag is incomplete")
        })?;
    let attributes = crate::ooxml::parse_attributes(&xml[start + root.len() + 1..end]);
    let namespace_name = prefix.map_or("xmlns".to_owned(), |prefix| format!("xmlns:{prefix}"));
    if attributes.get(&namespace_name).map(String::as_str) != Some(expected_namespace) {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "selected header must have a w:hdr root",
        ));
    }
    Ok(root)
}

pub(super) fn choose_vml_prefix(xml: &str, root: &str) -> Result<String, ArtifactError> {
    let start = xml
        .find(&format!("<{root}"))
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "header root element is missing"))?;
    let end = xml[start..]
        .find('>')
        .map(|offset| start + offset)
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "header root start tag is incomplete")
        })?;
    let attributes = crate::ooxml::parse_attributes(&xml[start + root.len() + 1..end]);
    if attributes.get("xmlns:v").map(String::as_str) == Some("urn:schemas-microsoft-com:vml") {
        return Ok("v".to_owned());
    }
    let mut index = 1usize;
    loop {
        let prefix = if index == 1 {
            "ruxexv".to_owned()
        } else {
            format!("ruxexv{index}")
        };
        if !attributes.contains_key(&format!("xmlns:{prefix}")) {
            return Ok(prefix);
        }
        index += 1;
    }
}

pub(super) fn insert_header_watermark(
    xml: &str,
    root: &str,
    prefix: &str,
    snippet: &str,
) -> Result<String, ArtifactError> {
    let root_start = xml
        .find(&format!("<{root}"))
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "header root element is missing"))?;
    let root_end = xml[root_start..]
        .find('>')
        .map(|offset| root_start + offset)
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "header root start tag is incomplete")
        })?;
    let root_tag = &xml[root_start..=root_end];
    let namespace_attr = if prefix == "v" {
        String::new()
    } else {
        format!(" xmlns:{prefix}=\"urn:schemas-microsoft-com:vml\"")
    };
    let mut result = String::with_capacity(xml.len() + snippet.len() + namespace_attr.len());
    if root_tag.trim_end().ends_with("/>") {
        let open_end = root_end - 1;
        result.push_str(&xml[..open_end]);
        result.push_str(&namespace_attr);
        result.push('>');
        result.push_str(snippet);
        result.push_str(&format!("</{root}>"));
        result.push_str(&xml[root_end + 1..]);
        return Ok(result);
    }
    let closing = format!("</{root}>");
    let close_start = xml
        .rfind(&closing)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "header closing tag is missing"))?;
    result.push_str(&xml[..root_end]);
    result.push_str(&namespace_attr);
    result.push('>');
    result.push_str(&xml[root_end + 1..close_start]);
    result.push_str(snippet);
    result.push_str(&xml[close_start..]);
    Ok(result)
}

pub(super) fn watermark_vml(prefix: &str, number: usize, text: &str) -> String {
    let id = format!("RuxexWatermark{number}");
    let type_id = format!("RuxexWatermarkType{number}");
    let text = escape_xml_attribute(text);
    format!(
        "<w:p><w:r><w:pict><{prefix}:shapetype id=\"{type_id}\" coordsize=\"21600,21600\" path=\"m0,0l21600,0m0,21600l21600,21600e\"><{prefix}:path textpathok=\"t\"/><{prefix}:textpath on=\"t\" fitshape=\"t\"/></{prefix}:shapetype><{prefix}:shape id=\"{id}\" type=\"#{type_id}\" style=\"position:absolute;margin-left:0;margin-top:0;width:468pt;height:117pt;rotation:315;z-index:-251654144;mso-position-horizontal:center;mso-position-horizontal-relative:page;mso-position-vertical:center;mso-position-vertical-relative:page\" fillcolor=\"#C0C0C0\" stroked=\"f\"><{prefix}:fill opacity=\"0.15\"/><{prefix}:textpath on=\"t\" style=\"font-family:&quot;Calibri&quot;;font-size:1pt\" string=\"{text}\"/></{prefix}:shape></w:pict></w:r></w:p>"
    )
}

pub(super) fn is_valid_xml_character(character: char) -> bool {
    matches!(character, '\t' | '\n' | '\r')
        || ('\u{20}'..='\u{d7ff}').contains(&character)
        || ('\u{e000}'..='\u{fffd}').contains(&character)
        || ('\u{10000}'..='\u{10ffff}').contains(&character)
}

pub(super) fn escape_xml_attribute(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watermark_header_root_requires_the_word_namespace_and_valid_xml() {
        assert_eq!(
            validate_header_root(
                r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p/></w:hdr>"#
            )
            .unwrap(),
            "w:hdr"
        );
        assert_eq!(
            validate_header_root(
                r#"<hdr xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"#
            )
            .unwrap(),
            "hdr"
        );
        for invalid in [
            "",
            "<w:hdr",
            r#"<w:hdr xmlns:w="urn:other"/>"#,
            r#"<w:header xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"#,
            "<w:hdr><w:p></w:hdr>",
        ] {
            assert!(validate_header_root(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn vml_prefix_selection_reuses_standard_prefix_or_avoids_existing_bindings() {
        assert_eq!(
            choose_vml_prefix(
                r#"<w:hdr xmlns:w="word" xmlns:v="urn:schemas-microsoft-com:vml"/>"#,
                "w:hdr"
            )
            .unwrap(),
            "v"
        );
        assert_eq!(
            choose_vml_prefix(
                r#"<w:hdr xmlns:w="word" xmlns:ruxexv="other" xmlns:ruxexv2="other"/>"#,
                "w:hdr"
            )
            .unwrap(),
            "ruxexv3"
        );
        assert!(choose_vml_prefix("<w:body/>", "w:hdr").is_err());
    }

    #[test]
    fn watermark_insertion_handles_self_closing_roots_and_existing_vml_namespace() {
        let empty = r#"<w:hdr xmlns:w="word"/>"#;
        let inserted =
            insert_header_watermark(empty, "w:hdr", "ruxexv", "<ruxexv:shape/>").unwrap();
        assert!(inserted.contains("xmlns:ruxexv=\"urn:schemas-microsoft-com:vml\""));
        assert!(inserted.contains("<ruxexv:shape/></w:hdr>"));

        let existing =
            r#"<w:hdr xmlns:w="word" xmlns:v="urn:schemas-microsoft-com:vml"><w:p/></w:hdr>"#;
        let inserted = insert_header_watermark(existing, "w:hdr", "v", "<v:shape/>").unwrap();
        assert_eq!(inserted.matches("xmlns:v=").count(), 1);
        assert!(inserted.contains("<w:p/><v:shape/></w:hdr>"));
        assert!(insert_header_watermark("<w:hdr", "w:hdr", "v", "<v:shape/>").is_err());
    }

    #[test]
    fn watermark_text_is_xml_safe_and_rejects_disallowed_control_characters() {
        assert!("Title & <draft>".chars().all(is_valid_xml_character));
        assert!(!is_valid_xml_character('\u{1f}'));
        assert_eq!(
            escape_xml_attribute("A&B <C> \"quoted\" 'single'"),
            "A&amp;B &lt;C&gt; &quot;quoted&quot; &apos;single&apos;"
        );
        let vml = watermark_vml("v", 2, "A & B");
        assert!(vml.contains("string=\"A &amp; B\""));
        assert!(vml.contains("id=\"RuxexWatermark2\""));
    }
}
