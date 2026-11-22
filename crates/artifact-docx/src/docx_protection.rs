use super::*;

pub(super) fn protection_set_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "mode" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    let mode = canonical_protection_mode(cli::required_flag(&flags, "mode")?)?;
    let source = Path::new(input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive
        .file_names()
        .map(str::to_owned)
        .collect::<std::collections::HashSet<_>>();
    let settings_part_created = !names.contains("word/settings.xml");
    let relationship_part_created = !names.contains("word/_rels/document.xml.rels");
    let mut additional_parts = Vec::new();
    if settings_part_created {
        let settings = format!(
            "<w:settings xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">{}</w:settings>",
            protection_xml(&mode)
        );
        additional_parts.push(("word/settings.xml".to_string(), settings.into_bytes()));
    }
    let mut relationship_added = relationship_part_created;
    if relationship_part_created {
        let relationships = format!(
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"settings.xml\"/></Relationships>"
        );
        additional_parts.push((
            "word/_rels/document.xml.rels".to_string(),
            relationships.into_bytes(),
        ));
    }
    let mut content_type_added = false;
    let output_path = rewrite_docx_package_with_additional_parts(
        input,
        output,
        additional_parts,
        |name, bytes| {
            if name == "word/settings.xml" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let updated = set_protection_xml(&xml, &mode)?;
                *bytes = updated.into_bytes();
            } else if name == "[Content_Types].xml" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (updated, added) = ensure_settings_content_type(&xml)?;
                if added {
                    content_type_added = true;
                    *bytes = updated.into_bytes();
                }
            } else if name == "word/_rels/document.xml.rels" {
                let xml = String::from_utf8(bytes.clone())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let (updated, added) = ensure_settings_relationship(&xml)?;
                if added {
                    relationship_added = true;
                    *bytes = updated.into_bytes();
                }
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "input": source,
        "output": output_path,
        "mode": mode,
        "passwordProtected": false,
        "settingsPartCreated": settings_part_created,
        "settingsRelationshipAdded": relationship_added,
        "contentTypeOverrideAdded": content_type_added,
    }))
}

pub(super) fn canonical_protection_mode(mode: &str) -> Result<String, ArtifactError> {
    let normalized = mode
        .trim()
        .replace('-', "_")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("_")
        .to_ascii_lowercase();
    match normalized.as_str() {
        "off" => Ok("off".into()),
        "readonly" | "read_only" => Ok("readOnly".into()),
        "comments" => Ok("comments".into()),
        "trackedchanges" | "tracked_changes" => Ok("trackedChanges".into()),
        "forms" => Ok("forms".into()),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            "mode must be off, readOnly, comments, trackedChanges, or forms",
        )),
    }
}

pub(super) fn protection_xml(mode: &str) -> String {
    if mode == "off" {
        String::new()
    } else {
        format!("<w:documentProtection w:edit=\"{mode}\" w:enforcement=\"1\" w:formatting=\"0\"/>")
    }
}

pub(super) fn set_protection_xml(xml: &str, mode: &str) -> Result<String, ArtifactError> {
    let (mut updated, _) = remove_xml_element(xml, "w:documentProtection")?;
    if mode == "off" {
        return Ok(updated);
    }
    let root = "w:settings";
    let opening = format!("<{root}");
    let Some(start) = updated.find(&opening) else {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "settings XML is missing its w:settings root",
        ));
    };
    let end = find_xml_tag_end(&updated, start)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "settings root is unterminated"))?;
    if updated[start..end].trim_end().ends_with('/') {
        let open_tag = updated[start..end]
            .trim_end()
            .strip_suffix('/')
            .unwrap_or(&updated[start..end]);
        updated.replace_range(
            start..=end,
            &format!("{open_tag}>{}</{root}>", protection_xml(mode)),
        );
    } else {
        updated.insert_str(end + 1, &protection_xml(mode));
    }
    Ok(updated)
}

pub(super) fn ensure_settings_content_type(xml: &str) -> Result<(String, bool), ArtifactError> {
    const CONTENT_TYPE: &str =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml";
    let mut matches = ooxml::elements(xml, "Override")
        .into_iter()
        .filter(|attributes| {
            attributes
                .get("PartName")
                .is_some_and(|value| value == "/word/settings.xml")
        })
        .collect::<Vec<_>>();
    if matches.len() > 1 {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "[Content_Types].xml contains duplicate settings overrides",
        ));
    }
    if let Some(attributes) = matches.pop() {
        if attributes
            .get("ContentType")
            .is_some_and(|value| value == CONTENT_TYPE)
        {
            return Ok((xml.to_string(), false));
        }
        return set_unqualified_attribute_on_tag(
            xml,
            "Override",
            "PartName",
            "/word/settings.xml",
            "ContentType",
            CONTENT_TYPE,
        )
        .map(|updated| (updated, true));
    }
    let fragment =
        format!("<Override PartName=\"/word/settings.xml\" ContentType=\"{CONTENT_TYPE}\"/>");
    insert_before_root_close(xml, "Types", &fragment).map(|updated| (updated, true))
}

pub(super) fn ensure_settings_relationship(xml: &str) -> Result<(String, bool), ArtifactError> {
    const REL_TYPE: &str =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings";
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
            "document relationships contain duplicate settings relationships",
        ));
    }
    if let Some(attributes) = matches.first() {
        let target = attributes
            .get("Target")
            .map(String::as_str)
            .unwrap_or("")
            .replace('\\', "/");
        let resolved = if target.starts_with('/') {
            target.trim_start_matches('/').to_string()
        } else {
            format!("word/{target}")
        };
        if resolved != "word/settings.xml" {
            return Err(ArtifactError::new(
                "invalid_ooxml_xml",
                "existing settings relationship does not target word/settings.xml",
            ));
        }
        return Ok((xml.to_string(), false));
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
        format!("<Relationship Id=\"rId{number}\" Type=\"{REL_TYPE}\" Target=\"settings.xml\"/>");
    insert_before_root_close(xml, "Relationships", &fragment).map(|updated| (updated, true))
}

pub(super) fn insert_before_root_close(
    xml: &str,
    root: &str,
    fragment: &str,
) -> Result<String, ArtifactError> {
    let opening = format!("<{root}");
    let Some(start) = xml.find(&opening) else {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            format!("XML is missing its {root} root"),
        ));
    };
    let open_end = find_xml_tag_end(xml, start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("{root} root is unterminated"))
    })?;
    if xml[start..open_end].trim_end().ends_with('/') {
        let open_tag = xml[start..open_end]
            .trim_end()
            .strip_suffix('/')
            .unwrap_or(&xml[start..open_end]);
        let mut updated = String::with_capacity(xml.len() + fragment.len());
        updated.push_str(&xml[..start]);
        updated.push_str(&format!("{open_tag}>{fragment}</{root}>"));
        updated.push_str(&xml[open_end + 1..]);
        return Ok(updated);
    }
    let closing = format!("</{root}>");
    let close_start = xml.rfind(&closing).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("{root} root has no closing tag"),
        )
    })?;
    let mut updated = String::with_capacity(xml.len() + fragment.len());
    updated.push_str(&xml[..close_start]);
    updated.push_str(fragment);
    updated.push_str(&xml[close_start..]);
    Ok(updated)
}

pub(super) fn set_unqualified_attribute_on_tag(
    xml: &str,
    tag: &str,
    match_attribute: &str,
    match_value: &str,
    attribute: &str,
    value: &str,
) -> Result<String, ArtifactError> {
    let opening = format!("<{tag}");
    let mut search_from = 0usize;
    while let Some(relative_start) = xml[search_from..].find(&opening) {
        let start = search_from + relative_start;
        let after_name = start + opening.len();
        if xml[after_name..].chars().next().is_some_and(|character| {
            !character.is_ascii_whitespace() && !matches!(character, '/' | '>')
        }) {
            search_from = after_name;
            continue;
        }
        let end = find_xml_tag_end(xml, start).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag} element"))
        })?;
        let attributes = crate::ooxml::parse_attributes(&xml[start + 1..end]);
        if attributes
            .get(match_attribute)
            .is_some_and(|found| found == match_value)
        {
            if let Some(old) = attributes.get(attribute) {
                let needle = format!("{attribute}=\"{old}\"");
                let needle_start = xml[start..=end].find(&needle).ok_or_else(|| {
                    ArtifactError::new("invalid_ooxml_xml", format!("could not update {attribute}"))
                })? + start;
                let mut updated = xml.to_string();
                updated.replace_range(
                    needle_start..needle_start + needle.len(),
                    &format!("{attribute}=\"{}\"", escape_xml_attribute(value)),
                );
                return Ok(updated);
            }
            let insertion_at = if xml[start..=end].trim_end().ends_with("/>") {
                end.saturating_sub(1)
            } else {
                end
            };
            let mut updated = xml.to_string();
            updated.insert_str(
                insertion_at,
                &format!(" {attribute}=\"{}\"", escape_xml_attribute(value)),
            );
            return Ok(updated);
        }
        search_from = end + 1;
    }
    Err(ArtifactError::new(
        "invalid_ooxml_xml",
        format!("could not locate {tag} element"),
    ))
}
