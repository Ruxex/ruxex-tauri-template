use super::*;

pub(super) fn distill_template_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    distill_template(
        cli::required_flag(&flags, "input")?,
        cli::required_flag(&flags, "output")?,
    )
}

pub(super) fn distill_template(
    input_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !source.is_file()
        || !source.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("docx") || extension.eq_ignore_ascii_case("dotx")
        })
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx or .dotx file",
        ));
    }
    let output = Path::new(output_path);
    if !output
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .md file",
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
    let destination = parent.join(output.file_name().ok_or_else(|| {
        ArtifactError::new("invalid_arguments", "output path must include a file name")
    })?);
    if source == destination {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output must be a separate .md file",
        ));
    }
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let styles = read_docx_part(&mut archive, "word/styles.xml")?;
    let document = read_docx_part(&mut archive, "word/document.xml")?;
    let theme = read_optional_docx_part(&mut archive, "word/theme/theme1.xml")?;
    let numbering = read_optional_docx_part(&mut archive, "word/numbering.xml")?;

    let default_run = ooxml::blocks(&styles, "w:docDefaults")
        .first()
        .and_then(|defaults| ooxml::blocks(defaults, "w:rPrDefault").first().cloned())
        .and_then(|default| ooxml::blocks(&default, "w:rPr").first().cloned());
    let default_font = default_run
        .as_deref()
        .and_then(|run| ooxml::elements(run, "w:rFonts").first().cloned())
        .and_then(|attrs| attrs.get("w:ascii").cloned());
    let default_size = default_run
        .as_deref()
        .and_then(|run| ooxml::elements(run, "w:sz").first().cloned())
        .and_then(|attrs| attrs.get("w:val").cloned());

    let mut styles_rows = Vec::<[String; 5]>::new();
    for style in ooxml::blocks(&styles, "w:style") {
        let attributes = ooxml::elements(&style, "w:style")
            .first()
            .cloned()
            .unwrap_or_default();
        let style_id = attributes.get("w:styleId").cloned().unwrap_or_default();
        let name = ooxml::elements(&style, "w:name")
            .first()
            .and_then(|attrs| attrs.get("w:val"))
            .cloned()
            .unwrap_or_else(|| style_id.clone());
        if name.is_empty() {
            continue;
        }
        let style_type = attributes.get("w:type").cloned().unwrap_or_default();
        let based_on = ooxml::elements(&style, "w:basedOn")
            .first()
            .and_then(|attrs| attrs.get("w:val"))
            .cloned()
            .unwrap_or_default();
        let outline = ooxml::elements(&style, "w:outlineLvl")
            .first()
            .and_then(|attrs| attrs.get("w:val"))
            .cloned()
            .unwrap_or_default();
        styles_rows.push([style_type, name, style_id, based_on, outline]);
    }

    let sections = ooxml::blocks(&document, "w:sectPr");
    let last_section = sections.last();
    let page = last_section.and_then(|section| ooxml::elements(section, "w:pgSz").last().cloned());
    let margins =
        last_section.and_then(|section| ooxml::elements(section, "w:pgMar").last().cloned());
    let mut theme_colors = Vec::new();
    let mut theme_fonts = Vec::new();
    if let Some(theme) = theme.as_deref() {
        if let Some(scheme) = ooxml::blocks(theme, "a:clrScheme").first() {
            for color_tag in [
                "a:dk1",
                "a:lt1",
                "a:dk2",
                "a:lt2",
                "a:accent1",
                "a:accent2",
                "a:accent3",
                "a:accent4",
                "a:accent5",
                "a:accent6",
                "a:hlink",
                "a:folHlink",
            ] {
                let color_blocks = ooxml::blocks(scheme, color_tag);
                let Some(color) = color_blocks.first() else {
                    continue;
                };
                let color_attrs = ooxml::elements(
                    color,
                    if color.contains("<a:srgbClr") {
                        "a:srgbClr"
                    } else {
                        "a:sysClr"
                    },
                );
                let Some(attrs) = color_attrs.first() else {
                    continue;
                };
                let value = attrs
                    .get("lastClr")
                    .or_else(|| attrs.get("val"))
                    .cloned()
                    .unwrap_or_default();
                theme_colors.push((color_tag.trim_start_matches("a:"), value));
            }
        }
        if let Some(font_scheme) = ooxml::blocks(theme, "a:fontScheme").first() {
            for role in ["a:majorFont", "a:minorFont"] {
                if let Some(latin) = ooxml::blocks(font_scheme, role)
                    .first()
                    .and_then(|font| ooxml::elements(font, "a:latin").first().cloned())
                {
                    theme_fonts.push((
                        role.trim_start_matches("a:"),
                        latin.get("typeface").cloned().unwrap_or_default(),
                    ));
                }
            }
        }
    }
    let abstract_count = numbering
        .as_deref()
        .map_or(0, |xml| count_xml_start_tags(xml, "w:abstractNum"));
    let numbering_count = numbering
        .as_deref()
        .map_or(0, |xml| count_xml_start_tags(xml, "w:num"));

    let mut lines = vec![
        "# Distilled DOCX Template Style Guide".to_string(),
        String::new(),
        format!("Source: `{}`", source.file_name().and_then(|name| name.to_str()).unwrap_or("template.docx")),
        String::new(),
        "This inventory records reusable document conventions. It does not include personal document properties.".to_string(),
        String::new(),
        "## Page setup".to_string(),
        String::new(),
    ];
    if let Some(page) = page.as_ref() {
        lines.push(format!(
            "- Page size: {} × {} twips; orientation: {}.",
            page.get("w:w").map(String::as_str).unwrap_or("?"),
            page.get("w:h").map(String::as_str).unwrap_or("?"),
            page.get("w:orient")
                .map(String::as_str)
                .unwrap_or("portrait")
        ));
    }
    if let Some(margins) = margins.as_ref() {
        lines.push(format!(
            "- Margins (twips): top={}, right={}, bottom={}, left={}.",
            margins.get("w:top").map(String::as_str).unwrap_or("?"),
            margins.get("w:right").map(String::as_str).unwrap_or("?"),
            margins.get("w:bottom").map(String::as_str).unwrap_or("?"),
            margins.get("w:left").map(String::as_str).unwrap_or("?")
        ));
    }
    if default_font.is_some() || default_size.is_some() {
        lines.push(format!(
            "- Default run: font `{}`, size `{}` half-points.",
            default_font.as_deref().unwrap_or("inherited"),
            default_size.as_deref().unwrap_or("inherited")
        ));
    }
    if !lines.iter().any(|line| line.starts_with("- ")) {
        lines.push("- No page setup or default run values found.".into());
    }
    lines.extend([String::new(), "## Theme".into(), String::new()]);
    lines.extend(
        theme_colors
            .iter()
            .map(|(name, color)| format!("- Color `{name}`: `{color}`.")),
    );
    lines.extend(
        theme_fonts
            .iter()
            .map(|(role, font)| format!("- Font `{role}`: `{font}`.")),
    );
    if theme_colors.is_empty() && theme_fonts.is_empty() {
        lines.push("- No theme color or font scheme found.".into());
    }
    lines.extend([
        String::new(),
        "## Styles".into(),
        String::new(),
        "| Type | Name | Style ID | Based on | Outline level |".into(),
        "| --- | --- | --- | --- | --- |".into(),
    ]);
    for row in styles_rows {
        let escaped = row.map(|cell| cell.replace('|', "\\|"));
        lines.push(format!(
            "| {} | {} | {} | {} | {} |",
            escaped[0], escaped[1], escaped[2], escaped[3], escaped[4]
        ));
    }
    lines.extend([
        String::new(),
        "## Numbering inventory".into(),
        String::new(),
        format!("- Abstract numbering definitions: {abstract_count}."),
        format!("- Numbering instances: {numbering_count}."),
        String::new(),
    ]);
    let contents = lines.join("\n");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                ArtifactError::new(
                    "output_exists",
                    format!("output already exists: {}", destination.display()),
                )
            } else {
                ArtifactError::new("ooxml_write_error", error.to_string())
            }
        })?;
    if let Err(error) = file.write_all(contents.as_bytes()) {
        let _ = fs::remove_file(&destination);
        return Err(ArtifactError::new("ooxml_write_error", error.to_string()));
    }
    Ok(json!({"ok": true, "output": destination}))
}

pub(super) fn read_optional_docx_part<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    part: &str,
) -> Result<Option<String>, ArtifactError> {
    match archive.by_name(part) {
        Ok(mut entry) => {
            if entry.size() > MAX_DOCX_PART_BYTES {
                return Err(ArtifactError::new(
                    "ooxml_part_too_large",
                    format!("{part} exceeds the 2 MiB analysis limit"),
                ));
            }
            let mut bytes = Vec::new();
            entry
                .read_to_end(&mut bytes)
                .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))
        }
        Err(zip::result::ZipError::FileNotFound) => Ok(None),
        Err(error) => Err(ArtifactError::new(
            "invalid_ooxml_package",
            error.to_string(),
        )),
    }
}
