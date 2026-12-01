use super::*;

pub(super) fn captions_insert_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut caption_text = String::new();
    let mut tables = false;
    let mut figures = false;
    let mut bookmarks = false;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--tables" => {
                tables = true;
                index += 1;
            }
            "--figures" => {
                figures = true;
                index += 1;
            }
            "--bookmarks" => {
                bookmarks = true;
                index += 1;
            }
            "--input" | "--output" | "--caption-text" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    _ => caption_text = value.clone(),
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
    if !(tables || figures) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "select at least one of --tables or --figures",
        ));
    }
    insert_docx_captions(&input, &output, tables, figures, &caption_text, bookmarks)
}

pub(super) fn insert_docx_captions(
    input: &str,
    output: &str,
    include_tables: bool,
    include_figures: bool,
    caption_text: &str,
    add_bookmarks: bool,
) -> Result<Value, ArtifactError> {
    let mut counts = BTreeMap::from([
        ("tables".to_owned(), 0usize),
        ("figures".to_owned(), 0usize),
        ("bookmarks".to_owned(), 0usize),
    ]);
    let output_path = rewrite_docx_package(input, output, |name, bytes| {
        if name != "word/document.xml" {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let body_span = xml_element_spans(&xml, "w:body")?
            .into_iter()
            .next()
            .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "DOCX document has no body"))?;
        let body_xml = &xml[body_span.start..body_span.end];
        let children = direct_child_spans(body_xml)?;
        let mut names = BTreeSet::<String>::new();
        let mut max_bookmark_id = 0usize;
        for tag in ["w:bookmarkStart", "w:bookmarkEnd"] {
            for span in xml_element_spans(&xml, tag)? {
                let element = &xml[span.start..span.end];
                if tag == "w:bookmarkStart" {
                    if let Some(name) = xml_element_attribute(element, tag, "w:name")? {
                        names.insert(name);
                    }
                }
                if let Some(id) = xml_element_attribute(element, tag, "w:id")?
                    .and_then(|value| value.parse::<usize>().ok())
                {
                    max_bookmark_id = max_bookmark_id.max(id);
                }
            }
        }
        let mut next_id = max_bookmark_id.saturating_add(1);
        let mut next_number =
            BTreeMap::from([("Table".to_owned(), 1usize), ("Figure".to_owned(), 1usize)]);
        for (label, prefix) in [("Table", "tbl"), ("Figure", "fig")] {
            while names.contains(&format!("{prefix}{}", next_number[label])) {
                *next_number.get_mut(label).unwrap() += 1;
            }
        }
        let mut insertions = Vec::<(BodyChildSpan, String)>::new();
        for (child_index, child) in children.iter().enumerate() {
            let child_xml = &body_xml[child.start..child.end];
            let label = if include_tables && child.name == "w:tbl" {
                Some("Table")
            } else if include_figures
                && child.name == "w:p"
                && (!xml_element_spans(child_xml, "w:drawing")?.is_empty()
                    || !xml_element_spans(child_xml, "w:pict")?.is_empty())
            {
                Some("Figure")
            } else {
                None
            };
            let Some(label) = label else {
                continue;
            };
            if children.get(child_index + 1).is_some_and(|next| {
                next.name == "w:p"
                    && docx_caption_starts_with(&body_xml[next.start..next.end], label)
            }) {
                continue;
            }
            let mut number_bookmark = None;
            if add_bookmarks {
                let prefix = if label == "Table" { "tbl" } else { "fig" };
                let number = next_number[label];
                let bookmark = format!("{prefix}{number}");
                *next_number.get_mut(label).unwrap() += 1;
                names.insert(bookmark.clone());
                number_bookmark = Some((bookmark, next_id));
                next_id = next_id.saturating_add(1);
                *counts.get_mut("bookmarks").unwrap() += 1;
            }
            insertions.push((
                child.clone(),
                docx_caption_xml(label, caption_text, number_bookmark.as_ref()),
            ));
            *counts
                .get_mut(if label == "Table" {
                    "tables"
                } else {
                    "figures"
                })
                .unwrap() += 1;
        }
        if insertions.is_empty() {
            return Ok(());
        }
        let mut updated_body = body_xml.to_owned();
        for (span, caption) in insertions.into_iter().rev() {
            updated_body.insert_str(span.end, &caption);
        }
        let mut updated_xml = xml;
        updated_xml.replace_range(body_span.start..body_span.end, &updated_body);
        *bytes = updated_xml.into_bytes();
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "counts": counts,
        "limitations": [
            "only top-level body tables and paragraphs with DrawingML/VML images are targeted",
            "no REF fields are inserted; bookmarks can be referenced by a separate field workflow",
            "SEQ fields are initially cached as 0; run fields-process --operation update to materialize numbering"
        ]
    }))
}

pub(super) fn docx_caption_starts_with(paragraph: &str, label: &str) -> bool {
    let Some(properties) = direct_child_spans(paragraph)
        .ok()
        .and_then(|children| children.into_iter().find(|child| child.name == "w:pPr"))
    else {
        return false;
    };
    let properties_xml = &paragraph[properties.start..properties.end];
    let caption_style = direct_child_spans(properties_xml)
        .ok()
        .and_then(|children| children.into_iter().find(|child| child.name == "w:pStyle"))
        .and_then(|style| {
            xml_element_attribute(&properties_xml[style.start..style.end], "w:pStyle", "w:val")
                .ok()
                .flatten()
        });
    if caption_style.as_deref() != Some("Caption") {
        return false;
    }
    let text = ooxml::text_values(paragraph, "w:t").join("");
    text.trim().starts_with(&format!("{label} "))
}

pub(super) fn docx_caption_xml(
    label: &str,
    text: &str,
    bookmark: Option<&(String, usize)>,
) -> String {
    let mut sequence = String::from(
        "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> SEQ ",
    );
    sequence.push_str(label);
    sequence.push_str(
        " \\* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>",
    );
    if let Some((name, id)) = bookmark {
        sequence.push_str(&format!(
            "<w:bookmarkStart w:id=\"{id}\" w:name=\"{}\"/>",
            escape_xml_attribute(name)
        ));
    }
    sequence.push_str("<w:r><w:t>0</w:t></w:r>");
    if let Some((_, id)) = bookmark {
        sequence.push_str(&format!("<w:bookmarkEnd w:id=\"{id}\"/>"));
    }
    sequence.push_str("<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>");
    let text_run = if text.is_empty() {
        String::new()
    } else {
        format!(
            "<w:r><w:t xml:space=\"preserve\">: {}</w:t></w:r>",
            escape_xml_text(text)
        )
    };
    format!(
        "<w:p><w:pPr><w:pStyle w:val=\"Caption\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{} </w:t></w:r>{sequence}{text_run}</w:p>",
        escape_xml_text(label)
    )
}

pub(super) fn toc_insert_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut placeholder = "[[TOC]]".to_owned();
    let mut levels = "1-3".to_owned();
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--input" | "--output" | "--placeholder" | "--levels" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    "--placeholder" => placeholder = value.clone(),
                    _ => levels = value.clone(),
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
    if placeholder.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "placeholder must not be empty",
        ));
    }
    let levels = validate_toc_levels(&levels)?;
    insert_docx_toc(&input, &output, &placeholder, &levels)
}

pub(super) fn validate_toc_levels(levels: &str) -> Result<String, ArtifactError> {
    let pattern = regex::Regex::new(r"^\s*([1-9])\s*-\s*([1-9])\s*$").unwrap();
    let Some(captures) = pattern.captures(levels) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "levels must use the form N-M, for example 1-3",
        ));
    };
    let first = captures[1].parse::<u8>().unwrap();
    let last = captures[2].parse::<u8>().unwrap();
    if first > last {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "levels range start must not exceed its end",
        ));
    }
    Ok(format!("{first}-{last}"))
}

pub(super) fn insert_docx_toc(
    input: &str,
    output: &str,
    placeholder: &str,
    levels: &str,
) -> Result<Value, ArtifactError> {
    const SETTINGS_REL_TYPE: &str =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings";
    const SETTINGS_CONTENT_TYPE: &str =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml";
    let settings_default = b"<w:settings xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:updateFields w:val=\"true\"/></w:settings>".to_vec();
    let rels_default = format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{SETTINGS_REL_TYPE}\" Target=\"settings.xml\"/></Relationships>").into_bytes();
    let output_path = rewrite_docx_package_with_additional_parts(
        input,
        output,
        vec![
            ("word/settings.xml".to_owned(), settings_default),
            ("word/_rels/document.xml.rels".to_owned(), rels_default),
        ],
        |name, bytes| {
            match name {
                "word/document.xml" => {
                    let xml = String::from_utf8(bytes.clone()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let body_children = direct_body_children(&xml)?;
                    let matches = body_children
                        .iter()
                        .filter(|child| {
                            child.name == "w:p"
                                && docx_paragraph_text(&xml[child.start..child.end])
                                    .ok()
                                    .as_deref()
                                    == Some(placeholder)
                        })
                        .collect::<Vec<_>>();
                    if matches.len() != 1 {
                        return Err(ArtifactError::new(
                            "invalid_arguments",
                            format!(
                                "expected exactly one paragraph containing {placeholder:?}; found {}",
                                matches.len()
                            ),
                        ));
                    }
                    let paragraph = matches[0];
                    let old = &xml[paragraph.start..paragraph.end];
                    let updated = replace_toc_placeholder_paragraph(old, levels)?;
                    let mut new_xml = xml;
                    new_xml.replace_range(paragraph.start..paragraph.end, &updated);
                    *bytes = new_xml.into_bytes();
                }
                "word/settings.xml" => {
                    let xml = String::from_utf8(bytes.clone()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let updated = enable_docx_update_fields(&xml)?;
                    *bytes = updated.into_bytes();
                }
                "word/_rels/document.xml.rels" => {
                    let xml = String::from_utf8(bytes.clone()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let rels = ooxml::elements(&xml, "Relationship")
                        .into_iter()
                        .filter(|attrs| {
                            attrs
                                .get("Type")
                                .is_some_and(|value| value == SETTINGS_REL_TYPE)
                        })
                        .collect::<Vec<_>>();
                    if rels.iter().any(|attrs| {
                        attrs
                            .get("TargetMode")
                            .is_some_and(|mode| mode == "External")
                    }) {
                        return Err(ArtifactError::new(
                            "invalid_ooxml_xml",
                            "existing settings relationship is external",
                        ));
                    }
                    let (updated, _) = ensure_settings_relationship(&xml)?;
                    *bytes = updated.into_bytes();
                }
                "[Content_Types].xml" => {
                    let xml = String::from_utf8(bytes.clone()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let overrides = ooxml::elements(&xml, "Override")
                        .into_iter()
                        .filter(|attrs| {
                            attrs
                                .get("PartName")
                                .is_some_and(|value| value == "/word/settings.xml")
                        })
                        .collect::<Vec<_>>();
                    if overrides.len() > 1 {
                        return Err(ArtifactError::new(
                            "invalid_ooxml_xml",
                            "[Content_Types].xml contains duplicate settings overrides",
                        ));
                    }
                    if overrides.first().is_some_and(|attrs| {
                        attrs
                            .get("ContentType")
                            .is_some_and(|value| value != SETTINGS_CONTENT_TYPE)
                    }) {
                        return Err(ArtifactError::new(
                            "invalid_ooxml_xml",
                            "settings content type override has an unexpected value",
                        ));
                    }
                    let (updated, _) = ensure_settings_content_type(&xml)?;
                    *bytes = updated.into_bytes();
                }
                _ => {}
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "placeholder": placeholder,
        "levels": levels,
        "settingsUpdated": true,
        "limitations": [
            "Word or a Word-compatible editor must update fields to populate the TOC and calculate page numbers",
            "the cached text is a preview placeholder, not generated TOC content"
        ]
    }))
}

pub(super) fn enable_docx_update_fields(xml: &str) -> Result<String, ArtifactError> {
    let settings = xml_element_spans(xml, "w:settings")?
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_xml",
                "word/settings.xml has an unexpected root element",
            )
        })?;
    let before_root = xml[..settings.start].trim();
    let after_root = xml[settings.end..].trim();
    if (!before_root.is_empty() && !before_root.starts_with("<?xml")) || !after_root.is_empty() {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "word/settings.xml has an unexpected root element",
        ));
    }
    let existing = xml_element_spans(xml, "w:updateFields")?;
    if existing.len() > 1 {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "word/settings.xml contains duplicate w:updateFields elements",
        ));
    }
    if let Some(span) = existing.first() {
        let value = xml_element_attribute(&xml[span.start..span.end], "w:updateFields", "w:val")?
            .unwrap_or_default();
        if matches!(value.as_str(), "true" | "1" | "on") {
            return Ok(xml.to_owned());
        }
        set_attribute_on_first_tag(xml, "w:updateFields", "w:val", "true")
    } else {
        insert_after_opening_tag(xml, "w:updateFields", "<w:updateFields w:val=\"true\"/>")
    }
}

pub(super) fn replace_toc_placeholder_paragraph(
    paragraph: &str,
    levels: &str,
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(paragraph, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "paragraph opening tag is malformed")
    })?;
    let closing = paragraph.rfind("</w:p>").ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "paragraph closing tag is missing")
    })?;
    let p_properties = direct_child_spans(paragraph)?
        .into_iter()
        .find(|child| child.name == "w:pPr")
        .map(|span| paragraph[span.start..span.end].to_owned())
        .unwrap_or_default();
    let instruction = format!(" TOC \\o \"{levels}\" \\h \\z \\u ");
    let field = format!(
        "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\">{}</w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>(TOC will populate after updating fields)</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r>",
        escape_xml_text(&instruction),
    );
    Ok(format!(
        "{}{}{}{}",
        &paragraph[..=open_end],
        p_properties,
        field,
        &paragraph[closing..]
    ))
}

pub(super) fn internal_nav_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut toc_title = "Table of Contents".to_owned();
    let mut levels = Vec::<u8>::new();
    let mut levels_given = false;
    let mut back_to_toc = true;
    let mut top_bottom = true;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--no-back-to-toc" => {
                back_to_toc = false;
                index += 1;
            }
            "--no-top-bottom" => {
                top_bottom = false;
                index += 1;
            }
            "--input" | "--output" | "--toc-title" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--input" => input = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    _ => toc_title = value.clone(),
                }
                index += 2;
            }
            "--levels" => {
                levels_given = true;
                index += 1;
                while let Some(value) = args.get(index).filter(|value| !value.starts_with("--")) {
                    levels.push(value.parse::<u8>().map_err(|_| {
                        ArtifactError::new(
                            "invalid_arguments",
                            "heading levels must be between 1 and 9",
                        )
                    })?);
                    index += 1;
                }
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
    if !levels_given {
        levels = vec![1, 2, 3];
    }
    if levels.is_empty() || levels.iter().any(|level| !(1..=9).contains(level)) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "heading levels must be a nonempty list of values from 1 through 9",
        ));
    }
    if toc_title.trim().is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "TOC title must not be empty",
        ));
    }
    add_docx_internal_navigation(
        &input,
        &output,
        &levels,
        &toc_title,
        back_to_toc,
        top_bottom,
    )
}

pub(super) fn add_docx_internal_navigation(
    input: &str,
    output: &str,
    levels: &[u8],
    toc_title: &str,
    back_to_toc: bool,
    top_bottom: bool,
) -> Result<Value, ArtifactError> {
    let mut headings = Vec::<NavHeading>::new();
    let mut top_name = None::<String>;
    let mut bottom_name = None::<String>;
    let output_path = rewrite_docx_package(input, output, |name, bytes| {
        if name != "word/document.xml" {
            return Ok(());
        }
        let xml = String::from_utf8(bytes.clone())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let body_span = xml_element_spans(&xml, "w:body")?
            .into_iter()
            .next()
            .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "DOCX document has no body"))?;
        let body_xml = &xml[body_span.start..body_span.end];
        let children = direct_child_spans(body_xml)?;
        let paragraphs = children
            .iter()
            .enumerate()
            .filter_map(|(child_index, child)| (child.name == "w:p").then_some(child_index))
            .collect::<Vec<_>>();
        if paragraphs.is_empty() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "document body has no top-level paragraph for navigation anchors",
            ));
        }
        let mut names = BTreeSet::<String>::new();
        let mut next_id = 1usize;
        for span in xml_element_spans(&xml, "w:bookmarkStart")? {
            let bookmark = &xml[span.start..span.end];
            if let Some(bookmark_name) =
                xml_element_attribute(bookmark, "w:bookmarkStart", "w:name")?
            {
                names.insert(bookmark_name.to_lowercase());
            }
        }
        for tag in ["w:bookmarkStart", "w:bookmarkEnd"] {
            for span in xml_element_spans(&xml, tag)? {
                if let Some(id) = xml_element_attribute(&xml[span.start..span.end], tag, "w:id")?
                    .and_then(|value| value.parse::<usize>().ok())
                {
                    next_id = next_id.max(id.saturating_add(1));
                }
            }
        }
        let title_folded = toc_title.trim().to_lowercase();
        if names.contains("toc")
            || paragraphs.iter().any(|child_index| {
                docx_paragraph_text(
                    &body_xml[children[*child_index].start..children[*child_index].end],
                )
                .is_ok_and(|text| text.to_lowercase() == title_folded)
            })
        {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "an existing TOC bookmark or same-titled paragraph was found; refusing to add a duplicate static TOC",
            ));
        }
        if top_bottom {
            top_name = Some(unique_docx_bookmark_name("Top", &names));
            names.insert(top_name.as_ref().unwrap().to_lowercase());
            bottom_name = Some(unique_docx_bookmark_name("Bottom", &names));
            names.insert(bottom_name.as_ref().unwrap().to_lowercase());
        }
        for child_index in &paragraphs {
            let paragraph = &body_xml[children[*child_index].start..children[*child_index].end];
            let title = docx_paragraph_text(paragraph)?;
            let Some(level) = docx_heading_level(paragraph)? else {
                continue;
            };
            if !levels.contains(&level) || title.is_empty() {
                continue;
            }
            let bookmark =
                unique_docx_bookmark_name(&format!("sec{:03}", headings.len() + 1), &names);
            names.insert(bookmark.to_lowercase());
            headings.push(NavHeading {
                child_index: *child_index,
                level,
                title,
                bookmark,
                bookmark_id: next_id,
            });
            next_id = next_id.saturating_add(1);
        }
        let mut starts = BTreeMap::<usize, Vec<(String, usize)>>::new();
        let mut ends = BTreeMap::<usize, Vec<(String, usize)>>::new();
        for heading in &headings {
            starts
                .entry(heading.child_index)
                .or_default()
                .push((heading.bookmark.clone(), heading.bookmark_id));
            ends.entry(heading.child_index)
                .or_default()
                .push((heading.bookmark.clone(), heading.bookmark_id));
        }
        let first = *paragraphs.first().unwrap();
        let last = *paragraphs.last().unwrap();
        if let (Some(top), Some(bottom)) = (top_name.as_ref(), bottom_name.as_ref()) {
            if first == last {
                starts
                    .entry(first)
                    .or_default()
                    .extend([(top.clone(), next_id), (bottom.clone(), next_id + 1)]);
                let end_markers = ends.entry(last).or_default();
                end_markers.extend([(bottom.clone(), next_id + 1), (top.clone(), next_id)]);
                next_id += 2;
            } else {
                starts
                    .entry(first)
                    .or_default()
                    .push((top.clone(), next_id));
                ends.entry(first).or_default().push((top.clone(), next_id));
                next_id += 1;
                starts
                    .entry(last)
                    .or_default()
                    .push((bottom.clone(), next_id));
                ends.entry(last)
                    .or_default()
                    .push((bottom.clone(), next_id));
                next_id += 1;
            }
        }
        let mut updated_body = body_xml.to_owned();
        for child_index in paragraphs.iter().rev() {
            let child = &children[*child_index];
            let original_paragraph = &updated_body[child.start..child.end];
            let changed_paragraph = update_nav_paragraph(
                original_paragraph,
                starts
                    .get(child_index)
                    .map(Vec::as_slice)
                    .unwrap_or_default(),
                ends.get(child_index).map(Vec::as_slice).unwrap_or_default(),
                back_to_toc
                    && headings
                        .iter()
                        .any(|heading| heading.child_index == *child_index),
            )?;
            updated_body.replace_range(child.start..child.end, &changed_paragraph);
        }
        let toc_bookmark_id = next_id;
        let mut toc_section = update_nav_paragraph(
            &docx_text_paragraph(toc_title, Some("Heading1")),
            &[("TOC".to_owned(), toc_bookmark_id)],
            &[("TOC".to_owned(), toc_bookmark_id)],
            false,
        )?;
        for heading in &headings {
            let indent = "  ".repeat(usize::from(heading.level.saturating_sub(1)));
            let mut entry = String::from("<w:p>");
            if !indent.is_empty() {
                entry.push_str(&format!(
                    "<w:r><w:t xml:space=\"preserve\">{}</w:t></w:r>",
                    escape_xml_text(&indent)
                ));
            }
            entry.push_str(&docx_hyperlink(&heading.bookmark, &heading.title));
            entry.push_str("</w:p>");
            toc_section.push_str(&entry);
        }
        toc_section.push_str("<w:p><w:r><w:t/></w:r></w:p>");
        let toc_body_open = find_xml_tag_end(&updated_body, 0).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "w:body opening tag is malformed")
        })?;
        updated_body.insert_str(toc_body_open + 1, &toc_section);
        let mut updated_xml = xml;
        updated_xml.replace_range(body_span.start..body_span.end, &updated_body);
        *bytes = updated_xml.into_bytes();
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": Path::new(input).canonicalize().unwrap_or_else(|_| PathBuf::from(input)),
        "output": output_path,
        "counts": {
            "headingsBookmarked": headings.len(),
            "tocEntries": headings.len(),
            "topBottomBookmarks": if top_bottom { 2 } else { 0 },
            "backToTocLinks": if back_to_toc { headings.len() } else { 0 }
        },
        "bookmarks": { "top": top_name, "bottom": bottom_name, "toc": "TOC" },
        "limitations": [
            "patches only word/document.xml and top-level body paragraphs",
            "static TOC links do not include page numbers and are not a Word TOC field",
            "quick-links bars for existing figure/table caption bookmarks are not generated",
            "existing same-titled TOC or TOC bookmark is rejected to avoid duplicate navigation sections"
        ]
    }))
}

pub(super) fn unique_docx_bookmark_name(base: &str, names: &BTreeSet<String>) -> String {
    if !names.contains(&base.to_lowercase()) {
        return base.to_owned();
    }
    let mut suffix = 2usize;
    loop {
        let candidate = format!("{base}_{suffix}");
        if !names.contains(&candidate.to_lowercase()) {
            return candidate;
        }
        suffix += 1;
    }
}

pub(super) fn docx_heading_level(paragraph: &str) -> Result<Option<u8>, ArtifactError> {
    let Some(properties) = direct_child_spans(paragraph)?
        .into_iter()
        .find(|child| child.name == "w:pPr")
    else {
        return Ok(None);
    };
    let properties_xml = &paragraph[properties.start..properties.end];
    let children = direct_child_spans(properties_xml)?;
    if let Some(outline) = children.iter().find(|child| child.name == "w:outlineLvl") {
        if let Some(value) = xml_element_attribute(
            &properties_xml[outline.start..outline.end],
            "w:outlineLvl",
            "w:val",
        )? {
            if let Ok(level) = value.parse::<u8>() {
                return Ok(Some(level.saturating_add(1)));
            }
        }
    }
    let Some(style) = children.iter().find(|child| child.name == "w:pStyle") else {
        return Ok(None);
    };
    let Some(value) =
        xml_element_attribute(&properties_xml[style.start..style.end], "w:pStyle", "w:val")?
    else {
        return Ok(None);
    };
    let pattern = regex::Regex::new(r"^(?:Heading\s*(\d+)|Heading(\d+))$").unwrap();
    Ok(pattern
        .captures(&value)
        .and_then(|captures| captures.get(1).or_else(|| captures.get(2)))
        .and_then(|level| level.as_str().parse::<u8>().ok()))
}

pub(super) fn update_nav_paragraph(
    paragraph: &str,
    starts: &[(String, usize)],
    ends: &[(String, usize)],
    add_back_link: bool,
) -> Result<String, ArtifactError> {
    let open_end = find_xml_tag_end(paragraph, 0).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "paragraph opening tag is malformed")
    })?;
    let close_start = paragraph.rfind("</w:p>").ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "paragraph closing tag is missing")
    })?;
    let properties = direct_child_spans(paragraph)?
        .into_iter()
        .find(|child| child.name == "w:pPr");
    let insertion_at = properties
        .map(|property| property.end)
        .unwrap_or(open_end + 1);
    let starts_xml = starts
        .iter()
        .map(|(name, id)| {
            format!(
                "<w:bookmarkStart w:id=\"{id}\" w:name=\"{}\"/>",
                escape_xml_attribute(name)
            )
        })
        .collect::<String>();
    let ends_xml = ends
        .iter()
        .map(|(_, id)| format!("<w:bookmarkEnd w:id=\"{id}\"/>"))
        .collect::<String>();
    let back_link = if add_back_link {
        "<w:r><w:t xml:space=\"preserve\"> </w:t></w:r><w:hyperlink w:anchor=\"TOC\"><w:r><w:rPr><w:rStyle w:val=\"Hyperlink\"/></w:rPr><w:t>Back to TOC</w:t></w:r></w:hyperlink>"
    } else {
        ""
    };
    let mut updated = paragraph.to_owned();
    updated.insert_str(close_start, &format!("{ends_xml}{back_link}"));
    updated.insert_str(insertion_at, &starts_xml);
    Ok(updated)
}

pub(super) fn docx_text_paragraph(text: &str, style: Option<&str>) -> String {
    let style_xml = style
        .map(|style| {
            format!(
                "<w:pPr><w:pStyle w:val=\"{}\"/></w:pPr>",
                escape_xml_attribute(style)
            )
        })
        .unwrap_or_default();
    format!(
        "<w:p>{style_xml}<w:r><w:t{}>{}</w:t></w:r></w:p>",
        xml_space_attribute(text),
        escape_xml_text(text)
    )
}

pub(super) fn docx_hyperlink(anchor: &str, text: &str) -> String {
    format!(
        "<w:hyperlink w:anchor=\"{}\"><w:r><w:rPr><w:rStyle w:val=\"Hyperlink\"/></w:rPr><w:t{}>{}</w:t></w:r></w:hyperlink>",
        escape_xml_attribute(anchor),
        xml_space_attribute(text),
        escape_xml_text(text)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn toc_level_range_is_normalized_and_rejects_invalid_order_or_shape() {
        assert_eq!(validate_toc_levels(" 2 - 4 ").unwrap(), "2-4");
        assert_eq!(validate_toc_levels("9-9").unwrap(), "9-9");
        for invalid in ["0-2", "1-10", "3-2", "1", "1 - x", "1-2-3"] {
            assert!(validate_toc_levels(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn update_fields_is_idempotent_and_repairs_disabled_values() {
        let missing = r#"<w:settings xmlns:w="urn:word"/>"#;
        let inserted = enable_docx_update_fields(missing).unwrap();
        assert!(inserted.contains("<w:updateFields w:val=\"true\"/>"));
        assert_eq!(enable_docx_update_fields(&inserted).unwrap(), inserted);

        let disabled =
            r#"<w:settings xmlns:w="urn:word"><w:updateFields w:val="false"/></w:settings>"#;
        assert!(
            enable_docx_update_fields(disabled)
                .unwrap()
                .contains("w:val=\"true\"")
        );
        for malformed in [
            "<settings/>",
            r#"<w:settings><w:updateFields/><w:updateFields/></w:settings>"#,
            r#"<w:settings></w:settings><w:settings/>"#,
        ] {
            assert!(enable_docx_update_fields(malformed).is_err(), "{malformed}");
        }
    }

    #[test]
    fn heading_level_prefers_outline_and_recognizes_word_heading_style_names() {
        assert_eq!(docx_heading_level("<w:p><w:r/></w:p>").unwrap(), None);
        assert_eq!(
            docx_heading_level(r#"<w:p><w:pPr><w:pStyle w:val="Heading 3"/></w:pPr></w:p>"#)
                .unwrap(),
            Some(3)
        );
        assert_eq!(
            docx_heading_level(
                r#"<w:p><w:pPr><w:pStyle w:val="Heading2"/><w:outlineLvl w:val="0"/></w:pPr></w:p>"#
            )
            .unwrap(),
            Some(1)
        );
        assert_eq!(
            docx_heading_level(r#"<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr></w:p>"#)
                .unwrap(),
            None
        );
    }

    #[test]
    fn bookmark_names_are_case_insensitively_unique_and_navigation_marks_keep_order() {
        let names = BTreeSet::from(["section".to_owned(), "section_2".to_owned()]);
        assert_eq!(unique_docx_bookmark_name("section", &names), "section_3");
        assert_eq!(unique_docx_bookmark_name("Other", &names), "Other");

        let paragraph =
            r#"<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>"#;
        let updated = update_nav_paragraph(
            paragraph,
            &[("sec&amp;1".to_owned(), 4)],
            &[("sec&amp;1".to_owned(), 4)],
            true,
        )
        .unwrap();
        let style_end = updated.find("</w:pPr>").unwrap() + "</w:pPr>".len();
        let bookmark_start = updated.find("<w:bookmarkStart").unwrap();
        let bookmark_end = updated.find("<w:bookmarkEnd").unwrap();
        let back_link = updated.find("Back to TOC").unwrap();
        assert!(style_end <= bookmark_start && bookmark_start < bookmark_end);
        assert!(bookmark_end < back_link);
        assert!(updated.contains("w:name=\"sec&amp;amp;1\""));
    }

    #[test]
    fn internal_navigation_handles_a_single_heading_paragraph_and_rejects_duplicate_tocs() {
        use std::io::{Read, Write};

        let root = std::env::temp_dir().join(format!(
            "ruxex-docx-navigation-boundary-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let input = root.join("input.docx");
        let output = root.join("output.docx");
        let file = std::fs::File::create(&input).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        for (name, xml) in [
            ("[Content_Types].xml", "<Types/>"),
            ("_rels/.rels", "<Relationships/>"),
            ("word/_rels/document.xml.rels", "<Relationships/>"),
            ("word/styles.xml", "<w:styles/>"),
            (
                "word/document.xml",
                "<w:document><w:body><w:p><w:pPr><w:pStyle w:val=\"Heading2\"/></w:pPr><w:r><w:t>Only section</w:t></w:r></w:p><w:sectPr/></w:body></w:document>",
            ),
        ] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(xml.as_bytes()).unwrap();
        }
        archive.finish().unwrap();

        let result = add_docx_internal_navigation(
            input.to_str().unwrap(),
            output.to_str().unwrap(),
            &[2],
            "Contents",
            false,
            true,
        )
        .unwrap();
        assert_eq!(result["counts"]["headingsBookmarked"], 1);
        assert_eq!(result["counts"]["topBottomBookmarks"], 2);
        assert_eq!(result["counts"]["backToTocLinks"], 0);
        let file = std::fs::File::open(&output).unwrap();
        let mut package = zip::ZipArchive::new(file).unwrap();
        let mut document = String::new();
        package
            .by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut document)
            .unwrap();
        let updated = document;
        assert!(updated.contains("w:name=\"TOC\""));
        assert!(updated.contains("w:name=\"Top\""));
        assert!(updated.contains("w:name=\"Bottom\""));
        assert!(updated.contains("Only section"));
        assert!(!updated.contains("Back to TOC"));

        let duplicate = add_docx_internal_navigation(
            output.to_str().unwrap(),
            root.join("duplicate.docx").to_str().unwrap(),
            &[1, 2],
            "Contents",
            true,
            true,
        )
        .unwrap_err();
        assert!(duplicate.message.contains("refusing to add a duplicate"));
        std::fs::remove_dir_all(root).unwrap();
    }
}

pub(super) fn note_insert_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "kind" | "text" | "marker" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    let kind = cli::required_flag(&flags, "kind")?;
    if !matches!(kind, "footnote" | "endnote") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--kind must be footnote or endnote",
        ));
    }
    let text = cli::required_flag(&flags, "text")?;
    let marker = flags
        .iter()
        .find(|(flag, _)| flag == "marker")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or("[[NOTE]]");
    if marker.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--marker must not be empty",
        ));
    }
    insert_docx_note(&input, &output, &kind, marker, &text)
}

pub(super) fn insert_docx_note(
    input: &str,
    output: &str,
    kind: &str,
    marker: &str,
    text: &str,
) -> Result<Value, ArtifactError> {
    let (
        root,
        note_tag,
        reference_tag,
        note_ref_tag,
        separator_tag,
        continuation_tag,
        rel_type,
        content_type,
    ) = match kind {
        "footnote" => (
            "footnotes",
            "footnote",
            "footnoteReference",
            "footnoteRef",
            "separator",
            "continuationSeparator",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
        ),
        "endnote" => (
            "endnotes",
            "endnote",
            "endnoteReference",
            "endnoteRef",
            "separator",
            "continuationSeparator",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml",
        ),
        _ => unreachable!("kind validated by the command parser"),
    };
    let note_part = format!("word/{root}.xml");
    let relationships_part = "word/_rels/document.xml.rels";
    let content_types_part = "[Content_Types].xml";
    let source = Path::new(input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let archive_file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(archive_file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive
        .file_names()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;
    let mut notes_xml = read_optional_docx_part(&mut archive, &note_part)?.unwrap_or_else(|| {
        format!("<w:{root} xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"></w:{root}>")
    });
    if xml_element_spans(&notes_xml, &format!("w:{root}"))?.is_empty() {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            format!("{note_part} has an unexpected root element"),
        ));
    }
    let mut relationships_xml = read_optional_docx_part(&mut archive, relationships_part)?
        .unwrap_or_else(|| "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"/>".to_owned());
    let mut content_types_xml = read_docx_part(&mut archive, content_types_part)?;
    drop(archive);

    let body_span = xml_element_spans(&document_xml, "w:body")?
        .into_iter()
        .next()
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "word/document.xml has no w:body")
        })?;
    let mut body_xml = document_xml[body_span.start..body_span.end].to_owned();
    let note_id = next_docx_note_id(&notes_xml, &document_xml, note_tag, reference_tag)?;
    let (updated_body, marker_found) =
        replace_docx_note_marker(&body_xml, marker, reference_tag, note_id)?;
    body_xml = updated_body;
    if !marker_found {
        let children = direct_child_spans(&body_xml)?;
        let section = children.iter().find(|child| child.name == "w:sectPr");
        let paragraph = format!("<w:p><w:r><w:{reference_tag} w:id=\"{note_id}\"/></w:r></w:p>");
        if let Some(section) = section {
            body_xml.insert_str(section.start, &paragraph);
        } else {
            let close_start = body_xml.rfind("</w:body>").ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "w:body closing tag is missing")
            })?;
            body_xml.insert_str(close_start, &paragraph);
        }
    }
    let mut updated_document = document_xml;
    updated_document.replace_range(body_span.start..body_span.end, &body_xml);

    let separators_ensured = ensure_docx_note_separators(
        &mut notes_xml,
        root,
        note_tag,
        separator_tag,
        continuation_tag,
    )?;
    let note_fragment = format!(
        "<w:{note_tag} w:id=\"{note_id}\"><w:p><w:r><w:{note_ref_tag}/></w:r><w:r><w:t xml:space=\"preserve\"> {}</w:t></w:r></w:p></w:{note_tag}>",
        escape_xml_text(text)
    );
    notes_xml = insert_before_root_close(&notes_xml, &format!("w:{root}"), &note_fragment)?;
    let relationship_added = ensure_docx_note_relationship(&mut relationships_xml, rel_type, root)?;
    let content_type_changed =
        ensure_docx_note_content_type(&mut content_types_xml, root, content_type)?;

    let mut modified_parts = vec!["word/document.xml".to_owned(), note_part.clone()];
    if relationship_added || !names.contains(relationships_part) {
        modified_parts.push(relationships_part.to_owned());
    }
    if content_type_changed {
        modified_parts.push(content_types_part.to_owned());
    }
    let mut additional_parts = Vec::new();
    if !names.contains(&note_part) {
        additional_parts.push((note_part.clone(), notes_xml.as_bytes().to_vec()));
    }
    if !names.contains(relationships_part) {
        additional_parts.push((
            relationships_part.to_owned(),
            relationships_xml.as_bytes().to_vec(),
        ));
    }
    let output_path = rewrite_docx_package_with_additional_parts(
        input,
        output,
        additional_parts,
        |name, bytes| {
            let replacement = match name {
                "word/document.xml" => Some(updated_document.as_str()),
                part if part == note_part => Some(notes_xml.as_str()),
                "word/_rels/document.xml.rels" if names.contains(relationships_part) => {
                    Some(relationships_xml.as_str())
                }
                "[Content_Types].xml" => Some(content_types_xml.as_str()),
                _ => None,
            };
            if let Some(replacement) = replacement {
                *bytes = replacement.as_bytes().to_vec();
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "input": source,
        "output": output_path,
        "kind": kind,
        "noteId": note_id,
        "anchor": if marker_found { "marker" } else { "appended at end of body because marker was not found" },
        "markerFound": marker_found,
        "separatorsEnsured": separators_ensured,
        "modifiedParts": modified_parts,
        "limitations": ["classic footnotes/endnotes only; marker search is limited to word/document.xml body"],
    }))
}

pub(super) fn next_docx_note_id(
    notes: &str,
    document: &str,
    note_tag: &str,
    reference_tag: &str,
) -> Result<usize, ArtifactError> {
    let mut maximum = 0usize;
    for block in xml_element_spans(notes, &format!("w:{note_tag}"))? {
        if let Some(id) = xml_element_attribute(
            &notes[block.start..block.end],
            &format!("w:{note_tag}"),
            "w:id",
        )?
        .and_then(|value| value.parse::<usize>().ok())
        {
            maximum = maximum.max(id);
        }
    }
    for block in xml_element_spans(document, &format!("w:{reference_tag}"))? {
        if let Some(id) = xml_element_attribute(
            &document[block.start..block.end],
            &format!("w:{reference_tag}"),
            "w:id",
        )?
        .and_then(|value| value.parse::<usize>().ok())
        {
            maximum = maximum.max(id);
        }
    }
    Ok(maximum.saturating_add(1))
}

pub(super) fn ensure_docx_note_separators(
    notes: &mut String,
    root: &str,
    note_tag_name: &str,
    separator_tag: &str,
    continuation_tag: &str,
) -> Result<bool, ArtifactError> {
    let note_tag = format!("w:{note_tag_name}");
    let mut existing = BTreeSet::<String>::new();
    for span in xml_element_spans(notes, &note_tag)? {
        let block = &notes[span.start..span.end];
        let id = xml_element_attribute(block, &note_tag, "w:id")?.unwrap_or_default();
        let kind = xml_element_attribute(block, &note_tag, "w:type")?.unwrap_or_default();
        existing.insert(format!("{id}:{kind}"));
    }
    let mut changed = false;
    if !existing.contains("-1:separator") {
        let fragment = format!(
            "<w:{note_tag_name} w:type=\"separator\" w:id=\"-1\"><w:p><w:r><w:{separator_tag}/></w:r></w:p></w:{note_tag_name}>"
        );
        *notes = insert_after_xml_root_open(notes, &format!("w:{root}"), &fragment)?;
        changed = true;
    }
    if !existing.contains("0:continuationSeparator") {
        let fragment = format!(
            "<w:{note_tag_name} w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:r><w:{continuation_tag}/></w:r></w:p></w:{note_tag_name}>"
        );
        let separator_spans = xml_element_spans(notes, &note_tag)?;
        let separator = separator_spans.iter().find(|span| {
            let block = &notes[span.start..span.end];
            xml_element_attribute(block, &note_tag, "w:id")
                .ok()
                .flatten()
                .as_deref()
                == Some("-1")
        });
        if let Some(separator) = separator {
            notes.insert_str(separator.end, &fragment);
        } else {
            *notes = insert_after_xml_root_open(notes, &format!("w:{root}"), &fragment)?;
        }
        changed = true;
    }
    Ok(changed)
}

pub(super) fn insert_after_xml_root_open(
    xml: &str,
    root: &str,
    fragment: &str,
) -> Result<String, ArtifactError> {
    let start = xml.find(&format!("<{root}")).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("XML is missing its {root} root"),
        )
    })?;
    let end = find_xml_tag_end(xml, start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("{root} root is unterminated"))
    })?;
    if xml[start..end].trim_end().ends_with('/') {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            format!("{root} root must have an explicit closing tag"),
        ));
    }
    let mut updated = xml.to_owned();
    updated.insert_str(end + 1, fragment);
    Ok(updated)
}

pub(super) fn replace_docx_note_marker(
    body: &str,
    marker: &str,
    reference_tag: &str,
    note_id: usize,
) -> Result<(String, bool), ArtifactError> {
    let text_spans = xml_element_spans(body, "w:t")?;
    for text_span in text_spans {
        let text_xml = &body[text_span.start..text_span.end];
        let open_end = find_xml_tag_end(text_xml, 0).ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_xml", "w:t opening tag is malformed")
        })?;
        let close = text_xml
            .rfind("</w:t>")
            .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "w:t closing tag is missing"))?;
        let raw_text = &text_xml[open_end + 1..close];
        let Some(marker_at) = raw_text.find(marker) else {
            continue;
        };
        let run_span = xml_element_spans(body, "w:r")?
            .into_iter()
            .find(|span| span.start <= text_span.start && span.end >= text_span.end)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "note marker was found outside a run that can hold a reference",
                )
            })?;
        let run_xml = &body[run_span.start..run_span.end];
        let children = direct_child_spans(run_xml)?;
        let properties = children
            .iter()
            .find(|child| child.name == "w:rPr")
            .map(|child| run_xml[child.start..child.end].to_owned())
            .unwrap_or_default();
        let before = &raw_text[..marker_at];
        let after = &raw_text[marker_at + marker.len()..];
        let text_start = text_span.start - run_span.start;
        let text_end = text_span.end - run_span.start;
        let mut before_children = String::new();
        let mut after_children = String::new();
        for child in children.iter().filter(|child| child.name != "w:rPr") {
            let child_xml = &run_xml[child.start..child.end];
            if child.start == text_start && child.end == text_end {
                if !before.is_empty() {
                    before_children.push_str(&format!(
                        "<w:t{}>{}</w:t>",
                        xml_space_attribute(before),
                        escape_xml_text(before)
                    ));
                }
                if !after.is_empty() {
                    after_children.push_str(&format!(
                        "<w:t{}>{}</w:t>",
                        xml_space_attribute(after),
                        escape_xml_text(after)
                    ));
                }
            } else if child.end <= text_start {
                before_children.push_str(child_xml);
            } else if child.start >= text_end {
                after_children.push_str(child_xml);
            } else {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "note marker text overlaps unsupported inline structure",
                ));
            }
        }
        let mut replacement = String::new();
        if !before_children.is_empty() {
            replacement.push_str(&format!("<w:r>{properties}{before_children}</w:r>"));
        }
        replacement.push_str(&format!(
            "<w:r><w:{reference_tag} w:id=\"{note_id}\"/></w:r>"
        ));
        if !after_children.is_empty() {
            replacement.push_str(&format!("<w:r>{properties}{after_children}</w:r>"));
        }
        let mut updated = body.to_owned();
        updated.replace_range(run_span.start..run_span.end, &replacement);
        return Ok((updated, true));
    }
    Ok((body.to_owned(), false))
}

pub(super) fn ensure_docx_note_relationship(
    xml: &mut String,
    relationship_type: &str,
    target: &str,
) -> Result<bool, ArtifactError> {
    for span in xml_element_spans(xml, "Relationship")? {
        let block = &xml[span.start..span.end];
        if xml_element_attribute(block, "Relationship", "Type")?.as_deref()
            == Some(relationship_type)
        {
            return Ok(false);
        }
    }
    let mut maximum = 0usize;
    for span in xml_element_spans(xml, "Relationship")? {
        let block = &xml[span.start..span.end];
        if let Some(id) = xml_element_attribute(block, "Relationship", "Id")? {
            if let Some(number) = id
                .strip_prefix("rId")
                .and_then(|suffix| suffix.parse::<usize>().ok())
            {
                maximum = maximum.max(number);
            }
        }
    }
    let fragment = format!(
        "<Relationship Id=\"rId{}\" Type=\"{}\" Target=\"{}.xml\"/>",
        maximum + 1,
        escape_xml_attribute(relationship_type),
        target
    );
    *xml = insert_before_root_close(xml, "Relationships", &fragment)?;
    Ok(true)
}

pub(super) fn ensure_docx_note_content_type(
    xml: &mut String,
    root: &str,
    content_type: &str,
) -> Result<bool, ArtifactError> {
    let part_name = format!("/word/{root}.xml");
    for span in xml_element_spans(xml, "Override")? {
        let block = &xml[span.start..span.end];
        if xml_element_attribute(block, "Override", "PartName")?.as_deref()
            == Some(part_name.as_str())
        {
            if xml_element_attribute(block, "Override", "ContentType")?.as_deref()
                == Some(content_type)
            {
                return Ok(false);
            }
            let start = span.start;
            let _end = find_xml_tag_end(xml, start).ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "Override element is malformed")
            })?;
            let updated = format!(
                "<Override PartName=\"{}\" ContentType=\"{}\"/>",
                escape_xml_attribute(&part_name),
                escape_xml_attribute(content_type)
            );
            xml.replace_range(span.start..span.end, &updated);
            return Ok(true);
        }
    }
    let fragment = format!(
        "<Override PartName=\"{}\" ContentType=\"{}\"/>",
        escape_xml_attribute(&part_name),
        escape_xml_attribute(content_type)
    );
    *xml = insert_before_root_close(xml, "Types", &fragment)?;
    Ok(true)
}
