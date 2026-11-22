use super::*;

pub(super) fn write_docx_archive(
    file: File,
    entries: Vec<(String, bool, Vec<u8>)>,
) -> Result<(), ArtifactError> {
    let mut writer = ZipWriter::new(file);
    for (name, is_directory, bytes) in entries {
        if is_directory {
            writer
                .add_directory(name, SimpleFileOptions::default())
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
        } else {
            writer
                .start_file(name, SimpleFileOptions::default())
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
            writer
                .write_all(&bytes)
                .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
        }
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    Ok(())
}

pub(super) fn rewrite_docx_package<F>(
    input_path: &str,
    output_path: &str,
    transform: F,
) -> Result<PathBuf, ArtifactError>
where
    F: FnMut(&str, &mut Vec<u8>) -> Result<(), ArtifactError>,
{
    rewrite_docx_package_with_additional_parts(input_path, output_path, Vec::new(), transform)
}

pub(super) fn rewrite_docx_package_with_additional_parts<F>(
    input_path: &str,
    output_path: &str,
    additional_parts: Vec<(String, Vec<u8>)>,
    mut transform: F,
) -> Result<PathBuf, ArtifactError>
where
    F: FnMut(&str, &mut Vec<u8>) -> Result<(), ArtifactError>,
{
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
    let parent = output
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let parent = parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let output = parent.join(output.file_name().ok_or_else(|| {
        ArtifactError::new("invalid_arguments", "output path must include a file name")
    })?);
    if source == output {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input and output paths must be different",
        ));
    }
    let metadata = fs::metadata(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if metadata.len() > MAX_DOCX_PACKAGE_BYTES {
        return Err(ArtifactError::new(
            "package_too_large",
            "DOCX exceeds the 64 MiB operation limit",
        ));
    }
    validate_docx_package(source.to_string_lossy().as_ref())?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut entries = Vec::with_capacity(archive.len());
    let mut total_size = 0u64;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let name = entry.name().to_string();
        let is_directory = entry.is_dir();
        let mut contents = Vec::new();
        if !is_directory {
            entry
                .by_ref()
                .take(MAX_DOCX_PACKAGE_BYTES + 1)
                .read_to_end(&mut contents)
                .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
            total_size += contents.len() as u64;
            if total_size > MAX_DOCX_PACKAGE_BYTES {
                return Err(ArtifactError::new(
                    "package_too_large",
                    "uncompressed DOCX content exceeds the 64 MiB operation limit",
                ));
            }
            transform(&name, &mut contents)?;
        }
        entries.push((name, is_directory, contents));
    }
    let existing_parts = entries
        .iter()
        .map(|(name, _, _)| name.clone())
        .collect::<std::collections::HashSet<_>>();
    for (name, contents) in additional_parts {
        if !existing_parts.contains(&name) {
            entries.push((name, false, contents));
        }
    }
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
    if let Err(error) = write_docx_archive(output_file, entries) {
        let _ = fs::remove_file(&output);
        return Err(error);
    }
    if let Err(error) = validate_docx_package(output.to_string_lossy().as_ref()) {
        let _ = fs::remove_file(&output);
        return Err(error);
    }
    Ok(output)
}

pub(super) fn remove_xml_element(xml: &str, tag: &str) -> Result<(String, bool), ArtifactError> {
    let opening = format!("<{tag}");
    let closing = format!("</{tag}>");
    let mut output = String::with_capacity(xml.len());
    let mut copy_cursor = 0;
    let mut search_cursor = 0;
    let mut changed = false;
    while let Some(relative_start) = xml[search_cursor..].find('<') {
        let start = search_cursor + relative_start;
        let suffix = &xml[start..];
        let skipped = if suffix.starts_with("<!--") {
            suffix.find("-->").map(|end| end + 3)
        } else if suffix.starts_with("<![CDATA[") {
            suffix.find("]]>").map(|end| end + 3)
        } else if suffix.starts_with("<?") {
            suffix.find("?>").map(|end| end + 2)
        } else {
            None
        };
        if let Some(skipped) = skipped {
            search_cursor = start + skipped;
            continue;
        }
        if !suffix.starts_with(&opening) {
            search_cursor = start + 1;
            continue;
        }
        let after_name = start + opening.len();
        if xml[after_name..].chars().next().is_some_and(|character| {
            !character.is_ascii_whitespace() && character != '>' && character != '/'
        }) {
            search_cursor = after_name;
            continue;
        }
        let open_end = xml[after_name..]
            .find('>')
            .map(|offset| after_name + offset)
            .ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", format!("unterminated {tag} element"))
            })?;
        output.push_str(&xml[copy_cursor..start]);
        if xml[after_name..open_end].trim_end().ends_with('/') {
            copy_cursor = open_end + 1;
        } else {
            let close_start = xml[open_end + 1..]
                .find(&closing)
                .map(|offset| open_end + 1 + offset)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_ooxml_xml",
                        format!("missing closing {tag} element"),
                    )
                })?;
            copy_cursor = close_start + closing.len();
        }
        search_cursor = copy_cursor;
        changed = true;
    }
    output.push_str(&xml[copy_cursor..]);
    Ok((output, changed))
}

pub(super) fn namespace_prefixes(xml: &str, namespace_uri: &str) -> Vec<String> {
    let mut prefixes = Vec::new();
    let mut cursor = 0;
    while let Some(relative_start) = xml[cursor..].find('<') {
        let start = cursor + relative_start;
        let suffix = &xml[start..];
        let skipped = if suffix.starts_with("<?") {
            suffix.find("?>").map(|end| end + 2)
        } else if suffix.starts_with("<!--") {
            suffix.find("-->").map(|end| end + 3)
        } else if suffix.starts_with("<!") {
            suffix.find('>').map(|end| end + 1)
        } else {
            None
        };
        if let Some(skipped) = skipped {
            cursor = start + skipped;
            continue;
        }
        let Some(tag_end) = suffix.find('>') else {
            break;
        };
        let end = tag_end + start;
        let attributes = crate::ooxml::parse_attributes(&xml[start + 1..end]);
        for (name, value) in attributes {
            if (name == "xmlns" || name.starts_with("xmlns:")) && value == namespace_uri {
                let prefix = name
                    .strip_prefix("xmlns:")
                    .map(str::to_owned)
                    .unwrap_or_default();
                if !prefixes.contains(&prefix) {
                    prefixes.push(prefix);
                }
            }
        }
        cursor = end + 1;
    }
    prefixes
}

pub(super) fn read_docx_part<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    part: &str,
) -> Result<String, ArtifactError> {
    let mut entry = archive
        .by_name(part)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut bytes = Vec::new();
    entry
        .by_ref()
        .take(MAX_DOCX_PART_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if bytes.len() as u64 > MAX_DOCX_PART_BYTES {
        return Err(ArtifactError::new(
            "ooxml_part_too_large",
            format!("{part} exceeds the 2 MiB audit limit"),
        ));
    }
    String::from_utf8(bytes)
        .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))
}

pub(super) fn validate_docx_package(path: &str) -> Result<(), ArtifactError> {
    let metadata = fs::metadata(path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if metadata.len() > MAX_DOCX_PACKAGE_BYTES {
        return Err(ArtifactError::new(
            "package_too_large",
            "DOCX exceeds the 64 MiB operation limit",
        ));
    }
    let file = File::open(path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    if archive.len() > 8192 {
        return Err(ArtifactError::new(
            "package_too_large",
            "DOCX has more than 8192 package parts",
        ));
    }
    let parts = archive
        .file_names()
        .map(str::to_owned)
        .collect::<std::collections::HashSet<_>>();
    for required in [
        "[Content_Types].xml",
        "_rels/.rels",
        "word/document.xml",
        "word/_rels/document.xml.rels",
        "word/styles.xml",
    ] {
        if !parts.contains(required) {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                format!("DOCX package is missing required part: {required}"),
            ));
        }
    }
    let document = archive
        .by_name("word/document.xml")
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    if document.size() > MAX_DOCX_PART_BYTES {
        return Err(ArtifactError::new(
            "ooxml_part_too_large",
            "word/document.xml exceeds the 2 MiB operation limit",
        ));
    }
    Ok(())
}

pub(super) fn advanced_content_diagnostics(input_path: &str) -> Result<Vec<Value>, ArtifactError> {
    validate_docx_package(input_path)?;
    let file = File::open(input_path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let document_xml = read_docx_part(&mut archive, "word/document.xml")?;
    let parts = archive.file_names().map(str::to_owned).collect::<Vec<_>>();
    let mut diagnostics = Vec::new();
    if document_xml.contains("<w:ins") || document_xml.contains("<w:del") {
        diagnostics.push(json!({
            "code": "tracked_changes_not_editable",
            "part": "word/document.xml",
            "message": "tracked changes are present and are not editable in the current document model",
        }));
    }
    if document_xml.contains("<w:sectPr") {
        diagnostics.push(json!({
            "code": "page_layout_not_editable",
            "part": "word/document.xml",
            "message": "section page settings are not preserved by the current document model",
        }));
    }
    if document_xml.contains("<w:rPr") {
        diagnostics.push(json!({
            "code": "run_formatting_not_editable",
            "part": "word/document.xml",
            "message": "inline text formatting is not preserved by the current document model",
        }));
    }
    let paragraph_formatting = ooxml::blocks(&document_xml, "w:pPr")
        .iter()
        .any(|properties| {
            [
                "w:jc",
                "w:spacing",
                "w:ind",
                "w:keepNext",
                "w:keepLines",
                "w:pageBreakBefore",
                "w:widowControl",
                "w:tabs",
            ]
            .iter()
            .any(|tag| properties.contains(&format!("<{tag}")))
        });
    if paragraph_formatting {
        diagnostics.push(json!({
            "code": "paragraph_formatting_not_editable",
            "part": "word/document.xml",
            "message": "paragraph alignment, spacing, indentation, and pagination controls are not preserved by the current document model",
        }));
    }
    if document_xml.contains("<w:tbl") {
        diagnostics.push(json!({
            "code": "table_formatting_not_editable",
            "part": "word/document.xml",
            "message": "table dimensions, cell formatting, and header semantics are not preserved by the current document model",
        }));
    }
    if document_xml.contains("<w:numPr") || document_xml.contains("<w:sdt") {
        diagnostics.push(json!({
            "code": "structured_content_not_editable",
            "part": "word/document.xml",
            "message": "numbering or content controls are present and are not preserved by the current document model",
        }));
    }
    let custom_styles = ooxml::elements(&document_xml, "w:pStyle")
        .into_iter()
        .filter_map(|attributes| attributes.get("w:val").cloned())
        .filter(|style| {
            style != "Normal"
                && !style
                    .strip_prefix("Heading")
                    .is_some_and(|level| level.parse::<usize>().is_ok_and(|n| (1..=9).contains(&n)))
        })
        .collect::<std::collections::HashSet<_>>();
    if !custom_styles.is_empty() {
        diagnostics.push(json!({
            "code": "custom_styles_not_editable",
            "part": "word/document.xml",
            "message": "custom paragraph styles are not preserved by the current document model",
            "count": custom_styles.len(),
        }));
    }
    for (part, code, label) in [
        ("word/comments.xml", "comments_not_editable", "comments"),
        ("word/footnotes.xml", "footnotes_not_editable", "footnotes"),
        ("word/endnotes.xml", "endnotes_not_editable", "endnotes"),
    ] {
        if parts.iter().any(|name| name == part) {
            diagnostics.push(json!({
                "code": code,
                "part": part,
                "message": format!("{label} are not editable in the current document model"),
            }));
        }
    }
    Ok(diagnostics)
}
