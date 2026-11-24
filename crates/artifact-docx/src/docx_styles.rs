use super::*;

pub(super) fn style_normalize_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut input = None;
    let mut output = None;
    let mut clear_paragraph_formatting = false;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--clear-paragraph-formatting" => {
                clear_paragraph_formatting = true;
                index += 1;
            }
            "--input" | "--output" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                if flag == "--input" {
                    input = Some(value.clone());
                } else {
                    output = Some(value.clone());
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
    const RUN_FORMATS: &[&str] = &[
        "rFonts",
        "b",
        "bCs",
        "i",
        "iCs",
        "caps",
        "smallCaps",
        "strike",
        "dstrike",
        "outline",
        "shadow",
        "emboss",
        "imprint",
        "color",
        "spacing",
        "w",
        "kern",
        "sz",
        "szCs",
        "highlight",
        "u",
        "effect",
        "bdr",
        "shd",
        "fitText",
        "em",
    ];
    const PARAGRAPH_FORMATS: &[&str] = &[
        "keepNext",
        "keepLines",
        "pageBreakBefore",
        "framePr",
        "widowControl",
        "numFmt",
        "suppressLineNumbers",
        "pBdr",
        "shd",
        "tabs",
        "suppressAutoHyphens",
        "kinsoku",
        "wordWrap",
        "overflowPunct",
        "topLinePunct",
        "autoSpaceDE",
        "autoSpaceDN",
        "adjustRightInd",
        "snapToGrid",
        "spacing",
        "ind",
        "contextualSpacing",
        "mirrorIndents",
        "jc",
        "textAlignment",
        "textboxTightWrap",
    ];
    let mut counts = serde_json::Map::new();
    counts.insert("runFormattingProperties".into(), Value::from(0));
    counts.insert("paragraphFormattingProperties".into(), Value::from(0));
    let mut modified_parts = Vec::<String>::new();
    let output_path = rewrite_docx_package(&input, &output, |name, bytes| {
        if name == "word/document.xml" {
            let xml = String::from_utf8(bytes.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let (without_run_overrides, run_count) =
                remove_direct_children_from_all(&xml, "w:rPr", RUN_FORMATS)?;
            let without_empty_run_properties =
                remove_empty_xml_wrappers(&without_run_overrides, "w:rPr");
            let (cleaned, paragraph_count) = if clear_paragraph_formatting {
                remove_direct_children_from_all(
                    &without_empty_run_properties,
                    "w:pPr",
                    PARAGRAPH_FORMATS,
                )?
            } else {
                (without_empty_run_properties, 0)
            };
            if run_count > 0 || paragraph_count > 0 {
                *bytes = cleaned.into_bytes();
                counts.insert("runFormattingProperties".into(), Value::from(run_count));
                counts.insert(
                    "paragraphFormattingProperties".into(),
                    Value::from(paragraph_count),
                );
                modified_parts.push(name.to_string());
            }
        }
        Ok(())
    })?;
    let run_count = counts["runFormattingProperties"].as_u64().unwrap_or(0);
    let paragraph_count = counts["paragraphFormattingProperties"]
        .as_u64()
        .unwrap_or(0);
    if run_count == 0 && paragraph_count == 0 {
        let _ = fs::remove_file(&output_path);
        return Err(ArtifactError::new(
            "invalid_arguments",
            "no selected direct formatting was found",
        ));
    }
    Ok(json!({
        "ok": true,
        "input": input,
        "output": output_path,
        "counts": counts,
        "modifiedParts": modified_parts,
        "limitations": ["does not copy styles from a template or normalize inherited style definitions"],
    }))
}

pub(super) fn remove_empty_xml_wrappers(xml: &str, tag: &str) -> String {
    let closing = format!("</{tag}>");
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    for (offset, block) in ordered_docx_blocks(xml, tag) {
        let Some(open_end) = block.find('>') else {
            continue;
        };
        let Some(close_start) = block.rfind(&closing) else {
            continue;
        };
        if !block[open_end + 1..close_start].trim().is_empty() {
            continue;
        }
        output.push_str(&xml[cursor..offset]);
        cursor = offset + block.len();
    }
    if cursor == 0 {
        return xml.to_string();
    }
    output.push_str(&xml[cursor..]);
    output
}

pub(super) fn remove_direct_children_from_all(
    xml: &str,
    parent_tag: &str,
    selected_children: &[&str],
) -> Result<(String, usize), ArtifactError> {
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0usize;
    let mut removed = 0usize;
    for (offset, block) in ordered_docx_blocks(xml, parent_tag) {
        output.push_str(&xml[cursor..offset]);
        let (cleaned, count) =
            remove_direct_children_from_block(&block, parent_tag, selected_children)?;
        output.push_str(&cleaned);
        removed += count;
        cursor = offset + block.len();
    }
    output.push_str(&xml[cursor..]);
    Ok((output, removed))
}

pub(super) fn remove_direct_children_from_block(
    block: &str,
    parent_tag: &str,
    selected_children: &[&str],
) -> Result<(String, usize), ArtifactError> {
    let parent_open = format!("<{parent_tag}");
    let parent_close = format!("</{parent_tag}>");
    let start = block
        .find(&parent_open)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", format!("missing {parent_tag}")))?;
    let open_end = find_xml_tag_end(block, start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("unterminated {parent_tag}"))
    })?;
    let content_start = open_end + 1;
    let close_start = block.rfind(&parent_close).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("missing {parent_close}"))
    })?;
    let ranges = direct_child_ranges(block, content_start, close_start, selected_children)?;
    if ranges.is_empty() {
        return Ok((block.to_string(), 0));
    }
    let mut result = String::with_capacity(block.len());
    let mut cursor = 0usize;
    for (child_start, child_end) in &ranges {
        result.push_str(&block[cursor..*child_start]);
        cursor = *child_end;
    }
    result.push_str(&block[cursor..]);
    Ok((result, ranges.len()))
}

pub(super) fn direct_child_ranges(
    xml: &str,
    start: usize,
    end: usize,
    selected: &[&str],
) -> Result<Vec<(usize, usize)>, ArtifactError> {
    let mut ranges = Vec::new();
    let mut depth = 0usize;
    let mut cursor = start;
    while cursor < end {
        let Some(offset) = xml[cursor..end].find('<') else {
            break;
        };
        let tag_start = cursor + offset;
        if xml[tag_start..].starts_with("<!--") {
            let Some(close) = xml[tag_start..].find("-->") else {
                break;
            };
            cursor = tag_start + close + 3;
            continue;
        }
        let tag_end = find_xml_tag_end(xml, tag_start)
            .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "unterminated child element"))?;
        if xml[tag_start..].starts_with("</") {
            depth = depth.saturating_sub(1);
            cursor = tag_end + 1;
            continue;
        }
        if xml[tag_start..].starts_with("<!") || xml[tag_start..].starts_with("<?") {
            cursor = tag_end + 1;
            continue;
        }
        let tag_name = xml[tag_start + 1..tag_end]
            .split(|character: char| character.is_ascii_whitespace() || character == '/')
            .next()
            .unwrap_or_default();
        let local_name = tag_name.rsplit(':').next().unwrap_or(tag_name);
        let self_closing = xml[tag_start..tag_end].trim_end().ends_with('/');
        if depth == 0 && selected.contains(&local_name) {
            let child_end = if self_closing {
                tag_end + 1
            } else {
                find_xml_element_end(xml, tag_start, tag_name)?
            };
            ranges.push((tag_start, child_end));
            cursor = child_end;
            continue;
        }
        if !self_closing {
            depth += 1;
        }
        cursor = tag_end + 1;
    }
    Ok(ranges)
}

pub(super) fn find_xml_element_end(
    xml: &str,
    start: usize,
    tag: &str,
) -> Result<usize, ArtifactError> {
    let opening = format!("<{tag}");
    let closing = format!("</{tag}>");
    let open_end = find_xml_tag_end(xml, start)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag}")))?;
    if xml[start..open_end].trim_end().ends_with('/') {
        return Ok(open_end + 1);
    }
    let mut cursor = open_end + 1;
    let mut depth = 1usize;
    while let Some(offset) = xml[cursor..].find('<') {
        let tag_start = cursor + offset;
        if xml[tag_start..].starts_with(&closing) {
            depth -= 1;
            if depth == 0 {
                return Ok(tag_start + closing.len());
            }
            cursor = tag_start + closing.len();
            continue;
        }
        if xml[tag_start..].starts_with(&opening) {
            let after_name = tag_start + opening.len();
            if xml[after_name..].chars().next().is_none_or(|character| {
                character.is_ascii_whitespace() || matches!(character, '/' | '>')
            }) {
                let nested_end = find_xml_tag_end(xml, tag_start).ok_or_else(|| {
                    ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag}"))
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
    Err(ArtifactError::new(
        "invalid_ooxml_xml",
        format!("missing closing {tag}"),
    ))
}

pub(super) fn template_styles_apply_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "template" | "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let template = cli::required_flag(&flags, "template")?;
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    apply_docx_template_styles(template, input, output)
}

pub(super) fn apply_docx_template_styles(
    template_path: &str,
    input_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
    const STYLE_PART: &str = "word/styles.xml";
    const NUMBERING_PART: &str = "word/numbering.xml";
    const RELS_PART: &str = "word/_rels/document.xml.rels";
    const TYPES_PART: &str = "[Content_Types].xml";
    const NUMBERING_REL: &str =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";
    const NUMBERING_TYPE: &str =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml";
    const OPTIONAL_ASSETS: [(&str, &str, &str, &str); 2] = [
        (
            "word/theme/theme1.xml",
            "application/vnd.openxmlformats-officedocument.theme+xml",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme",
            "theme/theme1.xml",
        ),
        (
            "word/fontTable.xml",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable",
            "fontTable.xml",
        ),
    ];

    let template = Path::new(template_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !template.is_file()
        || !template.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("docx") || extension.eq_ignore_ascii_case("dotx")
        })
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "template must be a regular .docx or .dotx file",
        ));
    }
    let template_file = File::open(&template)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut template_archive = ZipArchive::new(template_file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let template_names = template_archive
        .file_names()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    if !template_names.contains(STYLE_PART) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "both files must contain word/styles.xml",
        ));
    }
    let template_styles = read_docx_part(&mut template_archive, STYLE_PART)?;
    let template_numbering = read_optional_docx_part(&mut template_archive, NUMBERING_PART)?;
    let copied_theme_parts = OPTIONAL_ASSETS
        .iter()
        .filter(|(part, _, _, _)| template_names.contains(*part))
        .map(|(part, _, _, _)| (*part, read_docx_part(&mut template_archive, part)))
        .map(|(part, data)| data.map(|data| (part, data)))
        .collect::<Result<Vec<_>, _>>()?;
    drop(template_archive);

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
    let output_candidate = Path::new(output_path);
    if !output_candidate
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
        ));
    }
    let output_parent = output_candidate
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(output_parent)
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let output_parent = output_parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let output = output_parent.join(output_candidate.file_name().ok_or_else(|| {
        ArtifactError::new("invalid_arguments", "output path must include a file name")
    })?);
    if output == source || output == template {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
        ));
    }
    if output.exists() {
        return Err(ArtifactError::new(
            "output_exists",
            format!("output already exists: {}", output.display()),
        ));
    }

    let source_file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut source_archive = ZipArchive::new(source_file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let source_names = source_archive
        .file_names()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    if !source_names.contains(STYLE_PART) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "both files must contain word/styles.xml",
        ));
    }
    let target_styles = read_docx_part(&mut source_archive, STYLE_PART)?;
    let mut replacements = BTreeMap::<String, Vec<u8>>::new();
    let mut numbering_copied = false;
    let mut numbering_map = BTreeMap::<String, String>::new();
    if let Some(template_numbering) = template_numbering {
        let target_numbering = read_optional_docx_part(&mut source_archive, NUMBERING_PART)?;
        let (numbering, id_map) = if let Some(target_numbering) = target_numbering {
            merge_docx_numbering(&template_numbering, &target_numbering)?
        } else {
            for number in xml_element_spans(&template_numbering, "w:num")? {
                if let Some(id) = xml_element_attribute(
                    &template_numbering[number.start..number.end],
                    "w:num",
                    "w:numId",
                )? {
                    numbering_map.insert(id.clone(), id);
                }
            }
            (template_numbering, numbering_map.clone())
        };
        numbering_map = id_map;
        replacements.insert(NUMBERING_PART.to_owned(), numbering.into_bytes());
        numbering_copied = true;
    }
    let (styles, copied_styles) =
        merge_docx_styles(&template_styles, &target_styles, &numbering_map)?;
    replacements.insert(STYLE_PART.to_owned(), styles.as_bytes().to_vec());

    let copied_theme_names = copied_theme_parts
        .iter()
        .map(|(part, _)| *part)
        .collect::<Vec<_>>();
    let added_theme_parts = copied_theme_names
        .iter()
        .copied()
        .filter(|part| !source_names.contains(*part))
        .collect::<Vec<_>>();
    let mut modified_parts = vec![STYLE_PART.to_owned()];
    if numbering_copied {
        modified_parts.push(NUMBERING_PART.to_owned());
        let mut rels =
            read_optional_docx_part(&mut source_archive, RELS_PART)?.ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "target has no document relationships part; cannot safely add numbering",
                )
            })?;
        let mut content_types = read_docx_part(&mut source_archive, TYPES_PART)?;
        let rel_changed = ensure_numbering_relationship(&mut rels, NUMBERING_REL)?;
        let types_changed = ensure_numbering_content_type(&mut content_types, NUMBERING_TYPE)?;
        if rel_changed {
            replacements.insert(RELS_PART.to_owned(), rels.into_bytes());
            modified_parts.push(RELS_PART.to_owned());
        }
        if types_changed {
            replacements.insert(TYPES_PART.to_owned(), content_types.into_bytes());
            modified_parts.push(TYPES_PART.to_owned());
        }
    }
    if !added_theme_parts.is_empty() {
        let mut rels = if let Some(existing) = replacements.get(RELS_PART) {
            String::from_utf8(existing.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
        } else {
            read_optional_docx_part(&mut source_archive, RELS_PART)?.ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "target has no document relationships part; cannot safely add template assets",
                )
            })?
        };
        let mut content_types = if let Some(existing) = replacements.get(TYPES_PART) {
            String::from_utf8(existing.clone())
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
        } else {
            read_docx_part(&mut source_archive, TYPES_PART)?
        };
        let mut rels_changed = false;
        let mut types_changed = false;
        for part in &added_theme_parts {
            let (_, content_type, relationship_type, target) = OPTIONAL_ASSETS
                .iter()
                .find(|(candidate, _, _, _)| candidate == part)
                .expect("theme parts come from the fixed metadata list");
            rels_changed |=
                ensure_optional_asset_relationship(&mut rels, relationship_type, target, part)?;
            types_changed |=
                ensure_optional_asset_content_type(&mut content_types, part, content_type)?;
        }
        if rels_changed {
            replacements.insert(RELS_PART.to_owned(), rels.into_bytes());
            if !modified_parts.iter().any(|part| part == RELS_PART) {
                modified_parts.push(RELS_PART.to_owned());
            }
        }
        if types_changed {
            replacements.insert(TYPES_PART.to_owned(), content_types.into_bytes());
            if !modified_parts.iter().any(|part| part == TYPES_PART) {
                modified_parts.push(TYPES_PART.to_owned());
            }
        }
    }
    drop(source_archive);

    for (part, data) in &copied_theme_parts {
        replacements.insert((*part).to_owned(), data.as_bytes().to_vec());
        if !modified_parts.iter().any(|modified| modified == part) {
            modified_parts.push((*part).to_owned());
        }
    }
    let additional_parts = replacements
        .iter()
        .filter(|(name, _)| !source_names.contains(*name))
        .map(|(name, bytes)| (name.clone(), bytes.clone()))
        .collect::<Vec<_>>();
    let output = output.to_string_lossy().into_owned();
    let output_path = rewrite_docx_package_with_additional_parts(
        input_path,
        &output,
        additional_parts,
        |name, bytes| {
            if let Some(replacement) = replacements.get(name) {
                *bytes = replacement.clone();
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "ok": true,
        "template": template,
        "input": source,
        "output": output_path,
        "stylesCopied": copied_styles,
        "themePartsCopied": copied_theme_names,
        "numberingPartCopied": numbering_copied,
        "modifiedParts": modified_parts,
        "limitations": [
            "merges common numbering definitions with remapped IDs; templates using picture bullets are refused because related media is not imported",
            "does not rewrite content-specific paragraph or character style references",
            "replaces matching style IDs and docDefaults; review the rendered output"
        ]
    }))
}

pub(super) fn merge_docx_styles(
    template: &str,
    target: &str,
    numbering_map: &BTreeMap<String, String>,
) -> Result<(String, Vec<String>), ArtifactError> {
    let template_children = direct_child_spans(template)?;
    let target_children = direct_child_spans(target)?;
    let template_defaults = template_children
        .iter()
        .find(|child| child.name == "w:docDefaults")
        .map(|child| template[child.start..child.end].to_owned());
    let mut copied_styles = Vec::<(String, String)>::new();
    let mut style_ids = Vec::<String>::new();
    for child in &template_children {
        if child.name != "w:style" {
            continue;
        }
        let block = &template[child.start..child.end];
        let Some(style_id) = xml_element_attribute(block, "w:style", "w:styleId")? else {
            continue;
        };
        let remapped = remap_style_numbering_ids(block, numbering_map)?;
        style_ids.push(style_id);
        copied_styles.push((style_ids.last().cloned().unwrap(), remapped));
    }
    let mut updated = target.to_owned();
    let mut removals = Vec::<(usize, usize)>::new();
    let target_style_ids = copied_styles
        .iter()
        .map(|(id, _)| id.to_lowercase())
        .collect::<BTreeSet<_>>();
    for child in &target_children {
        let block = &target[child.start..child.end];
        if child.name == "w:docDefaults" && template_defaults.is_some() {
            removals.push((child.start, child.end));
        } else if child.name == "w:style" {
            if let Some(style_id) = xml_element_attribute(block, "w:style", "w:styleId")? {
                if target_style_ids.contains(&style_id.to_lowercase()) {
                    removals.push((child.start, child.end));
                }
            }
        }
    }
    for (start, end) in removals.into_iter().rev() {
        updated.replace_range(start..end, "");
    }
    updated = merge_xml_root_namespaces(template, &updated, "w:styles")?;
    if let Some(defaults) = template_defaults {
        updated = insert_after_xml_root_open(&updated, "w:styles", &defaults)?;
    }
    let imported = copied_styles
        .into_iter()
        .map(|(_, block)| block)
        .collect::<String>();
    updated = insert_before_root_close(&updated, "w:styles", &imported)?;
    Ok((updated, style_ids))
}

pub(super) fn merge_xml_root_namespaces(
    source: &str,
    target: &str,
    root: &str,
) -> Result<String, ArtifactError> {
    let source_start = source.find(&format!("<{root}")).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("XML is missing its {root} root"),
        )
    })?;
    let source_end = find_xml_tag_end(source, source_start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("{root} root is unterminated"))
    })?;
    let target_start = target.find(&format!("<{root}")).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_xml",
            format!("XML is missing its {root} root"),
        )
    })?;
    let target_end = find_xml_tag_end(target, target_start).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", format!("{root} root is unterminated"))
    })?;
    let source_attrs = crate::ooxml::parse_attributes(&source[source_start + 1..source_end]);
    let target_attrs = crate::ooxml::parse_attributes(&target[target_start + 1..target_end]);
    let mut additions = String::new();
    for (name, value) in source_attrs
        .iter()
        .filter(|(name, _)| name.starts_with("xmlns:"))
    {
        if let Some(existing) = target_attrs.get(name) {
            if existing != value {
                return Err(ArtifactError::new(
                    "invalid_ooxml_xml",
                    format!("conflicting namespace binding for {name}"),
                ));
            }
        } else {
            additions.push_str(&format!(" {name}=\"{}\"", escape_xml_attribute(value)));
        }
    }
    let mut updated = target.to_owned();
    updated.insert_str(target_end, &additions);
    Ok(updated)
}

pub(super) fn remap_style_numbering_ids(
    style: &str,
    numbering_map: &BTreeMap<String, String>,
) -> Result<String, ArtifactError> {
    let spans = xml_element_spans(style, "w:numId")?;
    let mut updated = style.to_owned();
    for span in spans.into_iter().rev() {
        let block = &updated[span.start..span.end];
        let Some(old_id) = xml_element_attribute(block, "w:numId", "w:val")? else {
            continue;
        };
        if let Some(new_id) = numbering_map.get(&old_id) {
            let changed = set_attribute_on_first_tag(block, "w:numId", "w:val", new_id)?;
            updated.replace_range(span.start..span.end, &changed);
        }
    }
    Ok(updated)
}

pub(super) fn merge_docx_numbering(
    template: &str,
    target: &str,
) -> Result<(String, BTreeMap<String, String>), ArtifactError> {
    if !xml_element_spans(template, "w:numPicBullet")?.is_empty()
        || !xml_element_spans(target, "w:numPicBullet")?.is_empty()
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "numbering uses picture bullets, which require related media parts",
        ));
    }
    let template_children = direct_child_spans(template)?;
    let target_children = direct_child_spans(target)?;
    let next_id = |tag: &str, attr: &str| -> Result<usize, ArtifactError> {
        let mut maximum = None::<usize>;
        for child in &target_children {
            if child.name != tag {
                continue;
            }
            if let Some(value) = xml_element_attribute(&target[child.start..child.end], tag, attr)?
                .and_then(|value| value.parse::<usize>().ok())
            {
                maximum = Some(maximum.map_or(value, |current| current.max(value)));
            }
        }
        Ok(maximum.map_or(0, |maximum| maximum + 1))
    };
    let mut abstract_map = BTreeMap::<String, String>::new();
    let mut abstract_next = next_id("w:abstractNum", "w:abstractNumId")?;
    let mut abstract_blocks = BTreeMap::<usize, String>::new();
    for child in &template_children {
        if child.name != "w:abstractNum" {
            continue;
        }
        let block = &template[child.start..child.end];
        if let Some(old_id) = xml_element_attribute(block, "w:abstractNum", "w:abstractNumId")? {
            let new_id = abstract_next.to_string();
            abstract_map.insert(old_id, new_id.clone());
            let changed =
                set_attribute_on_first_tag(block, "w:abstractNum", "w:abstractNumId", &new_id)?;
            abstract_blocks.insert(child.start, changed);
            abstract_next += 1;
        }
    }
    let mut num_next = next_id("w:num", "w:numId")?;
    let mut num_map = BTreeMap::<String, String>::new();
    let mut num_blocks = BTreeMap::<usize, String>::new();
    for child in &template_children {
        if child.name != "w:num" {
            continue;
        }
        let block = &template[child.start..child.end];
        let Some(old_id) = xml_element_attribute(block, "w:num", "w:numId")? else {
            continue;
        };
        let new_id = num_next.to_string();
        num_map.insert(old_id, new_id.clone());
        let changed = set_attribute_on_first_tag(block, "w:num", "w:numId", &new_id)?;
        let mut changed = changed;
        for abstract_ref in xml_element_spans(&changed, "w:abstractNumId")?
            .into_iter()
            .rev()
        {
            let ref_xml = &changed[abstract_ref.start..abstract_ref.end];
            if let Some(old_abstract) = xml_element_attribute(ref_xml, "w:abstractNumId", "w:val")?
            {
                if let Some(new_abstract) = abstract_map.get(&old_abstract) {
                    let rewritten = set_attribute_on_first_tag(
                        ref_xml,
                        "w:abstractNumId",
                        "w:val",
                        new_abstract,
                    )?;
                    changed.replace_range(abstract_ref.start..abstract_ref.end, &rewritten);
                }
            }
        }
        num_blocks.insert(child.start, changed);
        num_next += 1;
    }
    let mut imported = String::new();
    for child in template_children {
        match child.name.as_str() {
            "w:abstractNum" => {
                if let Some(block) = abstract_blocks.get(&child.start) {
                    imported.push_str(block);
                }
            }
            "w:num" => {
                if let Some(block) = num_blocks.get(&child.start) {
                    imported.push_str(block);
                }
            }
            _ => {}
        }
    }
    let mut merged = merge_xml_root_namespaces(template, target, "w:numbering")?;
    merged = insert_before_root_close(&merged, "w:numbering", &imported)?;
    Ok((merged, num_map))
}

pub(super) fn ensure_numbering_relationship(
    xml: &mut String,
    relationship_type: &str,
) -> Result<bool, ArtifactError> {
    if !xml_element_spans(xml, "Relationship")?.iter().any(|span| {
        xml_element_attribute(&xml[span.start..span.end], "Relationship", "Type")
            .ok()
            .flatten()
            .as_deref()
            == Some(relationship_type)
    }) {
        let used = relationship_ids(xml)?;
        let mut id = 1usize;
        while used.contains(&format!("rId{id}")) {
            id += 1;
        }
        let fragment = format!(
            "<Relationship Id=\"rId{id}\" Type=\"{relationship_type}\" Target=\"numbering.xml\"/>"
        );
        *xml = insert_before_root_close(xml, "Relationships", &fragment)?;
        return Ok(true);
    }
    Ok(false)
}

pub(super) fn relationship_ids(xml: &str) -> Result<BTreeSet<String>, ArtifactError> {
    let mut used = BTreeSet::new();
    for span in xml_element_spans(xml, "Relationship")? {
        if let Some(id) = xml_element_attribute(&xml[span.start..span.end], "Relationship", "Id")? {
            used.insert(id);
        }
    }
    Ok(used)
}

pub(super) fn ensure_numbering_content_type(
    xml: &mut String,
    content_type: &str,
) -> Result<bool, ArtifactError> {
    for span in xml_element_spans(xml, "Override")? {
        if xml_element_attribute(&xml[span.start..span.end], "Override", "PartName")?.as_deref()
            == Some("/word/numbering.xml")
        {
            if xml_element_attribute(&xml[span.start..span.end], "Override", "ContentType")?
                .as_deref()
                == Some(content_type)
            {
                return Ok(false);
            }
            let changed = set_attribute_on_first_tag(
                &xml[span.start..span.end],
                "Override",
                "ContentType",
                content_type,
            )?;
            xml.replace_range(span.start..span.end, &changed);
            return Ok(true);
        }
    }
    let fragment =
        format!("<Override PartName=\"/word/numbering.xml\" ContentType=\"{content_type}\"/>");
    *xml = insert_before_root_close(xml, "Types", &fragment)?;
    Ok(true)
}

pub(super) fn ensure_optional_asset_relationship(
    xml: &mut String,
    relationship_type: &str,
    target: &str,
    part: &str,
) -> Result<bool, ArtifactError> {
    let mut matches = Vec::<(String, String)>::new();
    for span in xml_element_spans(xml, "Relationship")? {
        let block = &xml[span.start..span.end];
        if xml_element_attribute(block, "Relationship", "Type")?.as_deref()
            == Some(relationship_type)
        {
            matches.push((
                xml_element_attribute(block, "Relationship", "Target")?.unwrap_or_default(),
                xml_element_attribute(block, "Relationship", "TargetMode")?.unwrap_or_default(),
            ));
        }
    }
    if matches.len() > 1 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("target has duplicate relationships for {part}"),
        ));
    }
    if let Some((existing_target, target_mode)) = matches.first() {
        if target_mode == "External" || existing_target.replace('\\', "/") != target {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("target has a conflicting relationship for {part}"),
            ));
        }
        return Ok(false);
    }
    let used = relationship_ids(xml)?;
    let mut id = 1usize;
    while used.contains(&format!("rId{id}")) {
        id += 1;
    }
    let fragment = format!(
        "<Relationship Id=\"rId{id}\" Type=\"{}\" Target=\"{}\"/>",
        escape_xml_attribute(relationship_type),
        escape_xml_attribute(target)
    );
    *xml = insert_before_root_close(xml, "Relationships", &fragment)?;
    Ok(true)
}

pub(super) fn ensure_optional_asset_content_type(
    xml: &mut String,
    part: &str,
    content_type: &str,
) -> Result<bool, ArtifactError> {
    let part_name = format!("/{part}");
    let mut found = None;
    for span in xml_element_spans(xml, "Override")? {
        if xml_element_attribute(&xml[span.start..span.end], "Override", "PartName")?.as_deref()
            == Some(part_name.as_str())
        {
            if found.is_some() {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!("target has duplicate content type overrides for {part}"),
                ));
            }
            found = Some(span);
        }
    }
    if let Some(span) = found {
        if xml_element_attribute(&xml[span.start..span.end], "Override", "ContentType")?.as_deref()
            == Some(content_type)
        {
            return Ok(false);
        }
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("target has a conflicting content type override for {part}"),
        ));
    }
    let fragment = format!(
        "<Override PartName=\"{}\" ContentType=\"{}\"/>",
        escape_xml_attribute(&part_name),
        escape_xml_attribute(content_type)
    );
    *xml = insert_before_root_close(xml, "Types", &fragment)?;
    Ok(true)
}

pub(super) fn style_lint_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    style_lint_docx(cli::required_flag(&flags, "input")?)
}

pub(super) fn style_lint_docx(input_path: &str) -> Result<Value, ArtifactError> {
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
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;

    let paragraphs = ooxml::blocks(&document_xml, "w:p");
    let mut direct_formatting = 0;
    let mut formatted_runs = 0;
    let mut heading_paragraphs = Vec::new();
    let mut fonts = BTreeMap::<String, usize>::new();
    for (index, paragraph) in paragraphs.iter().enumerate() {
        let ppr = ooxml::blocks(paragraph, "w:pPr");
        let paragraph_direct = ppr
            .first()
            .is_some_and(|properties| has_non_style_direct_child(properties, "w:pPr"));
        let runs = ooxml::blocks(paragraph, "w:r");
        let mut run_direct = false;
        for run in runs {
            let rpr = ooxml::blocks(&run, "w:rPr");
            let Some(properties) = rpr.first() else {
                continue;
            };
            run_direct |= has_non_style_direct_child(properties, "w:rPr");
            for attributes in ooxml::elements(properties, "w:rFonts") {
                for attribute in ["w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"] {
                    if let Some(font) = attributes.get(attribute) {
                        *fonts.entry(font.clone()).or_default() += 1;
                    }
                }
            }
        }
        if paragraph_direct || run_direct {
            direct_formatting += 1;
        }
        if run_direct {
            formatted_runs += 1;
        }

        let text = ooxml::text_values(paragraph, "w:t").join("");
        let style_name = ooxml::elements(paragraph, "w:pStyle")
            .first()
            .and_then(|attributes| attributes.get("w:val"))
            .cloned()
            .unwrap_or_default();
        if !text.trim().is_empty() && style_name.to_ascii_lowercase().starts_with("heading") {
            heading_paragraphs.push(json!({
                "index": index,
                "style": style_name,
                "text": text.chars().take(160).collect::<String>(),
            }));
        }
    }

    Ok(json!({
        "ok": true,
        "format": "docx",
        "input": source.to_string_lossy(),
        "summary": {
            "paragraphs": paragraphs.len(),
            "paragraphsWithDirectFormatting": direct_formatting,
            "paragraphsWithRunOverrides": formatted_runs,
            "headingParagraphs": heading_paragraphs.len(),
        },
        "fonts": fonts,
        "headingParagraphs": heading_paragraphs,
    }))
}

pub(super) fn has_non_style_direct_child(xml: &str, parent: &str) -> bool {
    let open = format!("<{parent}");
    let Some(open_start) = xml.find(&open) else {
        return false;
    };
    let Some(open_end_offset) = xml[open_start..].find('>') else {
        return false;
    };
    let content_start = open_start + open_end_offset + 1;
    let closing = format!("</{parent}>");
    let Some(close_offset) = xml[content_start..].find(&closing) else {
        return false;
    };
    let content = &xml[content_start..content_start + close_offset];
    let mut depth = 0usize;
    let mut cursor = 0usize;
    while let Some(offset) = content[cursor..].find('<') {
        let start = cursor + offset;
        if content[start..].starts_with("<!--") {
            let Some(end) = content[start..].find("-->") else {
                break;
            };
            cursor = start + end + 3;
            continue;
        }
        let Some(end_offset) = content[start..].find('>') else {
            break;
        };
        let end = start + end_offset;
        let tag_contents = &content[start + 1..end];
        if let Some(name) = tag_contents.strip_prefix('/') {
            if depth > 0 {
                depth -= 1;
            }
            cursor = end + 1;
            let _ = name;
            continue;
        }
        if tag_contents.starts_with('!') || tag_contents.starts_with('?') {
            cursor = end + 1;
            continue;
        }
        let name = tag_contents
            .split(|character: char| character.is_ascii_whitespace() || character == '/')
            .next()
            .unwrap_or_default();
        let self_closing = tag_contents.trim_end().ends_with('/');
        if depth == 0 && name != "w:pStyle" && name != "w:rStyle" {
            return true;
        }
        if !self_closing {
            depth += 1;
        }
        cursor = end + 1;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn style_normalization_removes_only_empty_wrappers_and_selected_direct_children() {
        let empty_wrapper_xml = "<w:pPr><w:spacing></w:spacing><w:keepNext/><w:ind w:left=\"20\"/></w:pPr>";
        assert_eq!(remove_empty_xml_wrappers(empty_wrapper_xml, "w:spacing"),
            "<w:pPr><w:keepNext/><w:ind w:left=\"20\"/></w:pPr>");

        let xml = "<w:pPr><w:spacing/><w:keepNext/><w:ind w:left=\"20\"/></w:pPr>";
        let (updated, count) = remove_direct_children_from_block(
            xml,
            "w:pPr",
            &["spacing", "keepNext"],
        )
        .unwrap();
        assert_eq!(count, 2);
        assert_eq!(updated, "<w:pPr><w:ind w:left=\"20\"/></w:pPr>");

        let nested = "<w:root><w:pPr><w:spacing/></w:pPr><w:other><w:pPr><w:spacing/></w:pPr></w:other></w:root>";
        let (updated, count) =
            remove_direct_children_from_all(nested, "w:root", &["pPr"]).unwrap();
        assert_eq!(count, 1);
        assert!(updated.contains("<w:other><w:pPr>"));
    }

    #[test]
    fn direct_child_range_parser_ignores_comments_and_nested_matches() {
        let xml = "<!-- <w:spacing/> --><w:spacing/><w:wrapper><w:spacing/></w:wrapper><w:spacing w:after=\"1\"/>";
        let ranges = direct_child_ranges(xml, 0, xml.len(), &["spacing"]).unwrap();
        assert_eq!(ranges.len(), 2);
        let selected = ranges
            .iter()
            .map(|(start, end)| &xml[*start..*end])
            .collect::<Vec<_>>();
        assert_eq!(selected, vec!["<w:spacing/>", "<w:spacing w:after=\"1\"/>"]);
        assert!(direct_child_ranges("<w:spacing", 0, 10, &["spacing"]).is_err());
    }

    #[test]
    fn style_merge_adds_compatible_namespaces_and_refuses_conflicting_bindings() {
        let source = r#"<w:styles xmlns:w="urn:word" xmlns:w14="urn:w14"><w:style w:styleId="Body"/></w:styles>"#;
        let target = r#"<w:styles xmlns:w="urn:word"><w:style w:styleId="body"/><w:style w:styleId="Other"/></w:styles>"#;
        let (merged, ids) = merge_docx_styles(source, target, &BTreeMap::new()).unwrap();
        assert_eq!(ids, vec!["Body"]);
        assert!(merged.contains("xmlns:w14=\"urn:w14\""));
        assert!(merged.contains("w:styleId=\"Body\""));
        assert!(merged.contains("w:styleId=\"Other\""));
        assert!(!merged.contains("w:styleId=\"body\""));

        let conflict = target.replace("urn:word", "urn:other");
        assert!(merge_docx_styles(source, &conflict, &BTreeMap::new()).is_err());
    }

    #[test]
    fn imported_style_numbering_ids_are_remapped_only_when_a_mapping_exists() {
        let style = r#"<w:style w:styleId="List"><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr><w:numPr><w:numId w:val="8"/></w:numPr></w:pPr></w:style>"#;
        let map = BTreeMap::from([("3".to_owned(), "12".to_owned())]);

        let updated = remap_style_numbering_ids(style, &map).unwrap();

        assert!(updated.contains("w:val=\"12\""));
        assert!(updated.contains("w:val=\"8\""));
    }
}
