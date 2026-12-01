use super::*;

pub(super) fn merge_text_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "base" | "append" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let base_path = cli::required_flag(&flags, "base")?;
    let append_path = cli::required_flag(&flags, "append")?;
    let output_path = cli::required_flag(&flags, "output")?;
    let base = Path::new(base_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let append = Path::new(append_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    for path in [&base, &append] {
        if !path.is_file()
            || !path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
        {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "both inputs must be regular .docx files",
            ));
        }
    }
    let output = Path::new(output_path);
    if !output
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
        ));
    }
    let parent = output
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let output = parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?
        .join(output.file_name().ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "output path must include a file name")
        })?);
    if output == base || output == append {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
        ));
    }
    let mut base_archive = ZipArchive::new(
        File::open(&base)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut append_archive = ZipArchive::new(
        File::open(&append)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let base_xml = read_docx_part(&mut base_archive, "word/document.xml")?;
    let append_xml = read_docx_part(&mut append_archive, "word/document.xml")?;
    let base_body = direct_body_layout(&base_xml)?;
    let paragraphs = appendable_text_paragraphs(&append_xml)?;
    ensure_append_namespaces(&base_xml, &append_xml, &paragraphs)?;
    let insert_at = base_body.section_start.unwrap_or(base_body.close_start);
    let mut merged =
        String::with_capacity(base_xml.len() + paragraphs.iter().map(String::len).sum::<usize>());
    merged.push_str(&base_xml[..insert_at]);
    for paragraph in &paragraphs {
        merged.push_str(paragraph);
    }
    merged.push_str(&base_xml[insert_at..]);
    drop(base_archive);
    drop(append_archive);
    let output_string = output.to_string_lossy().to_string();
    let base_string = base.to_string_lossy().to_string();
    let appended_count = paragraphs.len();
    rewrite_docx_package(&base_string, &output_string, |name, bytes| {
        if name == "word/document.xml" {
            *bytes = merged.as_bytes().to_vec();
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "output": output,
        "appendedParagraphs": appended_count,
        "limitations": ["appends plain paragraphs only; retains base section properties and package parts"]
    }))
}

pub(super) fn merge_append_command(args: &[String]) -> Result<Value, ArtifactError> {
    let mut base = None;
    let mut append = None;
    let mut output = None;
    let mut after_marker = None;
    let mut allow_drawings = false;
    let mut index = 0usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--allow-drawings" => {
                allow_drawings = true;
                index += 1;
            }
            "--base" | "--append" | "--output" | "--after-marker" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--base" => base = Some(value.clone()),
                    "--append" => append = Some(value.clone()),
                    "--output" => output = Some(value.clone()),
                    _ => after_marker = Some(value.clone()),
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
    let base_path =
        base.ok_or_else(|| ArtifactError::new("invalid_arguments", "--base is required"))?;
    let append_path =
        append.ok_or_else(|| ArtifactError::new("invalid_arguments", "--append is required"))?;
    let output_path =
        output.ok_or_else(|| ArtifactError::new("invalid_arguments", "--output is required"))?;
    if after_marker.as_deref() == Some("") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--after-marker must not be empty",
        ));
    }
    let base_path = Path::new(&base_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let append_path = Path::new(&append_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    for path in [&base_path, &append_path] {
        if !path.is_file()
            || !path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
        {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "both inputs must be regular .docx files",
            ));
        }
    }
    let output = Path::new(&output_path);
    if !output
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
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
    if output == base_path || output == append_path {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .docx file",
        ));
    }

    let mut base_archive = ZipArchive::new(
        File::open(&base_path)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut append_archive = ZipArchive::new(
        File::open(&append_path)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let base_xml = read_docx_part(&mut base_archive, "word/document.xml")?;
    let append_xml = read_docx_part(&mut append_archive, "word/document.xml")?;
    let _ = direct_body_children(&base_xml)?;
    let mut append_body = direct_body_children(&append_xml)?;
    if let Some(section_index) = append_body
        .iter()
        .position(|child| child.name == "w:sectPr")
    {
        if section_index + 1 != append_body.len() {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "w:sectPr must be the final direct child of w:body",
            ));
        }
        append_body.pop();
    }
    let mut drawings_present = false;
    let relationship_prefixes = root_namespace_bindings(&append_xml)?
        .into_iter()
        .filter_map(|(prefix, uri)| {
            (uri == "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
                .then_some(prefix)
        })
        .collect::<std::collections::HashSet<_>>();
    for child in &append_body {
        let child_xml = &append_xml[child.start..child.end];
        let (has_drawing, has_relationship) =
            inspect_merge_child(child_xml, &relationship_prefixes)?;
        drawings_present |= has_drawing;
        if has_relationship {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "append DOCX body uses relationship-backed content; its relationships and package dependencies are not imported",
            ));
        }
    }
    if drawings_present && !allow_drawings {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "append DOCX contains drawings; pass --allow-drawings to allow only self-contained drawings",
        ));
    }
    let base_xml = merge_namespace_declarations(&base_xml, &append_xml)?;
    let base_body = direct_body_children(&base_xml)?;
    let base_section_index = base_body.iter().position(|child| child.name == "w:sectPr");
    let insertion_at = if let Some(marker) = after_marker.as_deref() {
        let matched = base_body.iter().find(|child| {
            child.name == "w:p"
                && ooxml::text_values(&base_xml[child.start..child.end], "w:t")
                    .join("")
                    .contains(marker)
        });
        let child = matched.ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                format!("marker was not found in a top-level base paragraph: {marker:?}"),
            )
        })?;
        child.end
    } else if let Some(section_index) = base_section_index {
        base_body[section_index].start
    } else {
        base_body
            .last()
            .map_or_else(|| body_close_start(&base_xml), |child| child.end)
    };
    let append_count = append_body.len();
    let mut merged = String::with_capacity(
        base_xml.len()
            + append_body
                .iter()
                .map(|child| child.end - child.start)
                .sum::<usize>(),
    );
    merged.push_str(&base_xml[..insertion_at]);
    for child in &append_body {
        merged.push_str(&append_xml[child.start..child.end]);
    }
    merged.push_str(&base_xml[insertion_at..]);
    drop(base_archive);
    drop(append_archive);
    let base_string = base_path.to_string_lossy().to_string();
    let output_string = output.to_string_lossy().to_string();
    rewrite_docx_package(&base_string, &output_string, |name, bytes| {
        if name == "word/document.xml" {
            *bytes = merged.as_bytes().to_vec();
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "output": output,
        "bodyChildrenAppended": append_count,
        "drawingsAllowed": allow_drawings && drawings_present,
        "afterMarker": after_marker,
        "limitations": [
            "copies body OOXML only; styles, numbering, bookmarks, and other cross-document references are not reconciled",
            "relationship-backed content is rejected because append relationships and package dependencies are not imported"
        ]
    }))
}

pub(super) fn direct_body_children(xml: &str) -> Result<Vec<BodyChildSpan>, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<String>::new();
    let mut body_depth = None;
    let mut body_found = false;
    let mut direct_child = None::<(String, usize, usize)>;
    let mut children = Vec::new();
    loop {
        let event_start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let event_end = reader.buffer_position() as usize;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if body_depth.is_none() && name == "w:body" {
                    body_depth = Some(stack.len() + 1);
                    body_found = true;
                } else if body_depth == Some(stack.len()) {
                    direct_child = Some((name.clone(), event_start, stack.len() + 1));
                }
                stack.push(name);
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if body_depth.is_none() && name == "w:body" {
                    body_depth = Some(stack.len() + 1);
                    body_found = true;
                } else if body_depth == Some(stack.len()) {
                    children.push(BodyChildSpan {
                        name,
                        start: event_start,
                        end: event_end,
                    });
                }
            }
            quick_xml::events::Event::End(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                if let Some((child_name, start, depth)) = direct_child.as_ref()
                    && *child_name == name
                    && stack.len() == *depth
                {
                    children.push(BodyChildSpan {
                        name: child_name.clone(),
                        start: *start,
                        end: event_end,
                    });
                    direct_child = None;
                }
                if name == "w:body" && body_depth.is_some() {
                    body_found = true;
                }
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    if !body_found {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "DOCX is missing w:body",
        ));
    }
    Ok(children)
}

pub(super) fn inspect_merge_child(
    xml: &str,
    relationship_prefixes: &std::collections::HashSet<String>,
) -> Result<(bool, bool), ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut drawings = false;
    let mut relationships = false;
    loop {
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        match event {
            quick_xml::events::Event::Start(event) | quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                drawings |= matches!(
                    name.rsplit(':').next().unwrap_or(&name),
                    "drawing" | "pict" | "object"
                );
                for attribute in event.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let name = std::str::from_utf8(attribute.key.as_ref()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    relationships |= name
                        .split_once(':')
                        .is_some_and(|(prefix, _)| relationship_prefixes.contains(prefix));
                }
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    Ok((drawings, relationships))
}

pub(super) fn root_namespace_bindings(
    xml: &str,
) -> Result<std::collections::HashMap<String, String>, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    loop {
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        if let quick_xml::events::Event::Start(event) = event {
            let mut bindings = std::collections::HashMap::new();
            for attribute in event.attributes().with_checks(true) {
                let attribute = attribute
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let name = std::str::from_utf8(attribute.key.as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
                let prefix = if name == "xmlns" {
                    Some(String::new())
                } else {
                    name.strip_prefix("xmlns:").map(str::to_owned)
                };
                if let Some(prefix) = prefix {
                    let value = attribute
                        .decode_and_unescape_value(reader.decoder())
                        .map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?
                        .into_owned();
                    bindings.insert(prefix, value);
                }
            }
            return Ok(bindings);
        }
        if matches!(event, quick_xml::events::Event::Eof) {
            break;
        }
    }
    Err(ArtifactError::new(
        "invalid_ooxml_xml",
        "document root is missing",
    ))
}

pub(super) fn merge_namespace_declarations(
    base_xml: &str,
    append_xml: &str,
) -> Result<String, ArtifactError> {
    let read_root = |xml: &str| -> Result<
        (String, usize, std::collections::HashMap<String, String>),
        ArtifactError,
    > {
        let mut reader = quick_xml::Reader::from_str(xml);
        loop {
            let event = reader
                .read_event()
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            if let quick_xml::events::Event::Start(event) = event {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let end = reader.buffer_position() as usize;
                let mut bindings = std::collections::HashMap::new();
                for attribute in event.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let key = std::str::from_utf8(attribute.key.as_ref()).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    if key == "xmlns" {
                        bindings.insert(
                            String::new(),
                            attribute
                                .decode_and_unescape_value(reader.decoder())
                                .map_err(|error| {
                                    ArtifactError::new("invalid_ooxml_xml", error.to_string())
                                })?
                                .into_owned(),
                        );
                    } else if let Some(prefix) = key.strip_prefix("xmlns:") {
                        bindings.insert(
                            prefix.to_owned(),
                            attribute
                                .decode_and_unescape_value(reader.decoder())
                                .map_err(|error| {
                                    ArtifactError::new("invalid_ooxml_xml", error.to_string())
                                })?
                                .into_owned(),
                        );
                    }
                }
                return Ok((name, end, bindings));
            }
            if matches!(event, quick_xml::events::Event::Eof) {
                break;
            }
        }
        Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "document root is missing",
        ))
    };
    let (base_root, base_end, base_bindings) = read_root(base_xml)?;
    let (_, _, append_bindings) = read_root(append_xml)?;
    let mut additions = Vec::new();
    for (prefix, namespace) in append_bindings {
        if let Some(existing) = base_bindings.get(&prefix) {
            if existing != &namespace {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    format!(
                        "append document namespace prefix conflicts with base document: {prefix}"
                    ),
                ));
            }
        } else {
            let attribute = if prefix.is_empty() {
                "xmlns".to_owned()
            } else {
                format!("xmlns:{prefix}")
            };
            additions.push(format!(
                " {attribute}=\"{}\"",
                escape_xml_attribute(&namespace)
            ));
        }
    }
    if additions.is_empty() {
        return Ok(base_xml.to_owned());
    }
    let _ = base_root;
    let mut result =
        String::with_capacity(base_xml.len() + additions.iter().map(String::len).sum::<usize>());
    result.push_str(&base_xml[..base_end - 1]);
    result.push_str(&additions.join(""));
    result.push('>');
    result.push_str(&base_xml[base_end..]);
    Ok(result)
}

pub(super) fn body_close_start(xml: &str) -> usize {
    xml.rfind("</w:body>").unwrap_or(xml.len())
}

pub(super) fn direct_body_layout(xml: &str) -> Result<BodyLayout, ArtifactError> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<String>::new();
    let mut body_depth = None;
    let mut body_close = None;
    let mut section_start = None;
    loop {
        let event_start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let start = event_start;
                if body_depth.is_none() && name == "w:body" {
                    body_depth = Some(stack.len() + 1);
                } else if body_depth == Some(stack.len()) && name == "w:sectPr" {
                    section_start.get_or_insert(start);
                }
                stack.push(name);
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let start = event_start;
                if body_depth.is_none() && name == "w:body" {
                    body_depth = Some(stack.len() + 1);
                    body_close = Some(start);
                } else if body_depth == Some(stack.len()) && name == "w:sectPr" {
                    section_start.get_or_insert(start);
                }
            }
            quick_xml::events::Event::End(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let start = event_start;
                if name == "w:body" && body_depth.is_some() {
                    body_close = Some(start);
                }
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    let close_start = body_close.ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "DOCX body is missing or malformed")
    })?;
    Ok(BodyLayout {
        close_start,
        section_start,
    })
}

pub(super) fn appendable_text_paragraphs(xml: &str) -> Result<Vec<String>, ArtifactError> {
    const BUILTIN_STYLES: &[&str] = &[
        "Normal",
        "Title",
        "Subtitle",
        "Caption",
        "Quote",
        "IntenseQuote",
        "Heading1",
        "Heading2",
        "Heading3",
        "Heading4",
        "Heading5",
        "Heading6",
        "Heading7",
        "Heading8",
        "Heading9",
    ];
    const UNSUPPORTED: &[&str] = &[
        "tbl",
        "sdt",
        "drawing",
        "pict",
        "object",
        "fldChar",
        "instrText",
        "ins",
        "del",
        "commentRangeStart",
        "commentRangeEnd",
        "commentReference",
        "footnoteReference",
        "endnoteReference",
        "bookmarkStart",
        "bookmarkEnd",
        "hyperlink",
    ];
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    let mut stack = Vec::<String>::new();
    let mut body_depth = None;
    let mut paragraphs = Vec::new();
    let mut current_paragraph = None::<(usize, usize)>;
    loop {
        let event_start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let position = reader.buffer_position() as usize;
        match event {
            event @ (quick_xml::events::Event::Start(_) | quick_xml::events::Event::Empty(_)) => {
                let (event, is_empty) = match event {
                    quick_xml::events::Event::Start(event) => (event, false),
                    quick_xml::events::Event::Empty(event) => (event, true),
                    _ => unreachable!(),
                };
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let local = name.rsplit(':').next().unwrap_or(&name);
                if UNSUPPORTED.contains(&local) {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        format!("source contains unsupported merge content: {local}"),
                    ));
                }
                let start = event_start;
                for attribute in event.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let attr_name =
                        std::str::from_utf8(attribute.key.as_ref()).map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?;
                    if attr_name.starts_with("r:") {
                        return Err(ArtifactError::new(
                            "invalid_arguments",
                            "source contains relationship-backed content such as links or images",
                        ));
                    }
                    if local == "pStyle" && attr_name.ends_with(":val") {
                        let style = attribute
                            .decode_and_unescape_value(reader.decoder())
                            .map_err(|error| {
                                ArtifactError::new("invalid_ooxml_xml", error.to_string())
                            })?;
                        if !style.is_empty() && !BUILTIN_STYLES.contains(&style.as_ref()) {
                            return Err(ArtifactError::new(
                                "invalid_arguments",
                                format!("source uses a custom paragraph style: {style}"),
                            ));
                        }
                    }
                }
                if local == "numPr" {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        "source contains numbering whose definitions may not match",
                    ));
                }
                if body_depth.is_none() && name == "w:body" {
                    body_depth = Some(stack.len() + 1);
                } else if body_depth == Some(stack.len())
                    && !matches!(name.as_str(), "w:p" | "w:sectPr")
                {
                    return Err(ArtifactError::new(
                        "invalid_arguments",
                        "source body contains non-paragraph content",
                    ));
                } else if body_depth == Some(stack.len()) && name == "w:p" && is_empty {
                    paragraphs.push(xml[event_start..position].to_owned());
                } else if body_depth == Some(stack.len()) && name == "w:p" {
                    current_paragraph = Some((start, stack.len() + 1));
                    stack.push(name);
                    continue;
                }
                if !is_empty {
                    stack.push(name);
                }
            }
            quick_xml::events::Event::End(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let end = position;
                if name == "w:p" && current_paragraph.is_some_and(|(_, depth)| stack.len() == depth)
                {
                    if let Some((start, _)) = current_paragraph.take() {
                        paragraphs.push(xml[start..end].to_owned());
                    }
                }
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    if body_depth.is_none() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "DOCX body is missing",
        ));
    }
    Ok(paragraphs)
}

pub(super) fn ensure_append_namespaces(
    base_xml: &str,
    append_xml: &str,
    _paragraphs: &[String],
) -> Result<(), ArtifactError> {
    let namespaces =
        |xml: &str| -> Result<std::collections::HashMap<String, String>, ArtifactError> {
            let start = xml
                .find('<')
                .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "document XML is empty"))?;
            let end = xml[start..]
                .find('>')
                .map(|offset| start + offset)
                .ok_or_else(|| {
                    ArtifactError::new("invalid_ooxml_xml", "document root start tag is incomplete")
                })?;
            let map = crate::ooxml::parse_attributes(&xml[start + 1..end]);
            Ok(map
                .into_iter()
                .filter_map(|(name, value)| {
                    name.strip_prefix("xmlns:")
                        .map(|prefix| (prefix.to_owned(), value))
                })
                .collect())
        };
    let base = namespaces(base_xml)?;
    let append = namespaces(append_xml)?;
    for (prefix, namespace) in append {
        if base.get(&prefix) != Some(&namespace) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!(
                    "source paragraph uses a namespace that is not available in the base DOCX: {prefix}"
                ),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_inspection_returns_only_direct_children_and_section_properties() {
        let xml = r#"<w:document><w:body><w:p><w:r><w:t>body</w:t></w:r></w:p><w:tbl><w:tr/></w:tbl><w:sectPr/></w:body></w:document>"#;
        let children = direct_body_children(xml).unwrap();
        assert_eq!(
            children
                .iter()
                .map(|child| child.name.as_str())
                .collect::<Vec<_>>(),
            vec!["w:p", "w:tbl", "w:sectPr"]
        );
        assert_eq!(
            &xml[children[0].start..children[0].end],
            "<w:p><w:r><w:t>body</w:t></w:r></w:p>"
        );

        let layout = direct_body_layout(xml).unwrap();
        assert_eq!(&xml[layout.close_start..], "</w:body></w:document>");
        assert_eq!(
            &xml[layout.section_start.unwrap()..layout.close_start],
            "<w:sectPr/>"
        );
        assert!(direct_body_children("<w:document/>").is_err());
        assert!(direct_body_layout("<w:document><w:body>").is_err());
    }

    #[test]
    fn merge_child_inspection_tracks_drawings_and_declared_relationship_prefixes() {
        let prefixes = std::collections::HashSet::from(["r".to_owned()]);
        assert_eq!(
            inspect_merge_child(
                r#"<w:p><w:r><w:drawing><a:blip r:embed="rId7"/></w:drawing></w:r></w:p>"#,
                &prefixes,
            )
            .unwrap(),
            (true, true)
        );
        assert_eq!(
            inspect_merge_child("<w:p><w:r><w:t>plain</w:t></w:r></w:p>", &prefixes).unwrap(),
            (false, false)
        );
        assert!(inspect_merge_child("<w:p><w:r></w:p>", &prefixes).is_err());
    }

    #[test]
    fn namespace_merge_adds_missing_bindings_and_rejects_conflicts() {
        let base = r#"<w:document xmlns:w="urn:word"><w:body/></w:document>"#;
        let append =
            r#"<w:document xmlns:w="urn:word" xmlns:r="urn:relationships"><w:body/></w:document>"#;
        let merged = merge_namespace_declarations(base, append).unwrap();
        assert!(merged.contains("xmlns:r=\"urn:relationships\""));
        assert!(merged.contains("<w:body/>"));
        assert_eq!(
            merge_namespace_declarations(&merged, append).unwrap(),
            merged
        );
        assert!(
            merge_namespace_declarations(
                base,
                r#"<w:document xmlns:w="urn:other"><w:body/></w:document>"#
            )
            .is_err()
        );
        assert!(root_namespace_bindings("not xml").is_err());
        assert_eq!(
            root_namespace_bindings(append).unwrap().get("r"),
            Some(&"urn:relationships".to_owned())
        );
    }

    #[test]
    fn text_merge_allows_builtin_paragraphs_and_refuses_unportable_content() {
        let source = r#"<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Heading</w:t></w:r></w:p><w:p/></w:body></w:document>"#;
        let paragraphs = appendable_text_paragraphs(source).unwrap();
        assert_eq!(paragraphs.len(), 2);
        assert!(paragraphs[0].contains("Heading1"));
        assert_eq!(paragraphs[1], "<w:p/>");

        for unsupported in [
            "<w:tbl/>",
            "<w:p><w:hyperlink r:id=\"r1\"/></w:p>",
            "<w:p><w:pPr><w:numPr/></w:pPr></w:p>",
            "<w:p><w:pPr><w:pStyle w:val=\"CustomStyle\"/></w:pPr></w:p>",
        ] {
            let xml = format!("<w:document><w:body>{unsupported}</w:body></w:document>");
            assert!(appendable_text_paragraphs(&xml).is_err(), "{unsupported}");
        }
        assert!(appendable_text_paragraphs("<w:document/>").is_err());
    }
}
