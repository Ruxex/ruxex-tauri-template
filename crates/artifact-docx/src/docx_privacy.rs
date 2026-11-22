use super::*;

pub(super) fn privacy_scrub_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input_path = cli::required_flag(&flags, "input")?;
    let output_path = cli::required_flag(&flags, "output")?;
    scrub_core_properties(input_path, output_path)
}

pub(super) fn scrub_core_properties(
    input_path: &str,
    output_path: &str,
) -> Result<Value, ArtifactError> {
    let input = Path::new(input_path);
    let output = Path::new(output_path);
    if !output.is_absolute() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "--output must be an absolute path",
        ));
    }
    if output.exists() {
        return Err(ArtifactError::new(
            "output_exists",
            "output already exists; choose a separate path",
        ));
    }
    let input_canonical = input.canonicalize().map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to resolve input: {error}"),
        )
    })?;
    let output_parent = output.parent().ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            "output path must have a parent directory",
        )
    })?;
    let output_parent = output_parent.canonicalize().map_err(|error| {
        ArtifactError::new(
            "ooxml_write_error",
            format!("failed to resolve output directory: {error}"),
        )
    })?;
    let output_canonical = output_parent.join(output.file_name().ok_or_else(|| {
        ArtifactError::new("invalid_arguments", "output path must include a file name")
    })?);
    if input_canonical == output_canonical {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input and output paths must be different",
        ));
    }

    let input_metadata = fs::metadata(&input_canonical)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if input_metadata.len() > MAX_DOCX_PACKAGE_BYTES {
        return Err(ArtifactError::new(
            "package_too_large",
            format!(
                "DOCX exceeds the {} MiB operation limit",
                MAX_DOCX_PACKAGE_BYTES / 1024 / 1024
            ),
        ));
    }
    validate_docx_package(input_canonical.to_string_lossy().as_ref())?;

    let file = File::open(&input_canonical)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut entries = Vec::with_capacity(archive.len());
    let mut total_size = 0_u64;
    let mut removed_fields = Vec::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
        let name = entry.name().to_string();
        let is_directory = entry.is_dir();
        let mut bytes = Vec::new();
        if !is_directory {
            entry
                .by_ref()
                .take(MAX_DOCX_PACKAGE_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
            total_size += bytes.len() as u64;
            if total_size > MAX_DOCX_PACKAGE_BYTES {
                return Err(ArtifactError::new(
                    "package_too_large",
                    "uncompressed DOCX content exceeds the 64 MiB operation limit",
                ));
            }
        }
        if name == "docProps/core.xml" {
            let mut xml = String::from_utf8(bytes)
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            for (namespace, local_name, conventional_prefix, field) in [
                (
                    "http://purl.org/dc/elements/1.1/",
                    "creator",
                    "dc",
                    "creator",
                ),
                (
                    "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
                    "lastModifiedBy",
                    "cp",
                    "lastModifiedBy",
                ),
                ("http://purl.org/dc/terms/", "created", "dcterms", "created"),
                (
                    "http://purl.org/dc/terms/",
                    "modified",
                    "dcterms",
                    "modified",
                ),
                (
                    "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
                    "lastPrinted",
                    "cp",
                    "lastPrinted",
                ),
            ] {
                let mut prefixes = namespace_prefixes(&xml, namespace);
                if prefixes.is_empty() {
                    prefixes.push(conventional_prefix.to_string());
                }
                let mut changed = false;
                for prefix in prefixes {
                    let tag = if prefix.is_empty() {
                        local_name.to_string()
                    } else {
                        format!("{prefix}:{local_name}")
                    };
                    let (cleaned, tag_changed) = remove_xml_element(&xml, &tag)?;
                    xml = cleaned;
                    changed |= tag_changed;
                }
                if changed {
                    removed_fields.push(field);
                }
            }
            bytes = xml.into_bytes();
        }
        entries.push((name, is_directory, bytes));
    }

    let output_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&output_canonical)
        .map_err(|error| ArtifactError::new("ooxml_write_error", error.to_string()))?;
    let write_result = write_docx_archive(output_file, entries);
    if let Err(error) = write_result {
        let _ = fs::remove_file(&output_canonical);
        return Err(error);
    }
    if let Err(error) = validate_docx_package(output_canonical.to_string_lossy().as_ref()) {
        let _ = fs::remove_file(&output_canonical);
        return Err(error);
    }
    let diagnostics = if removed_fields.is_empty() {
        vec![json!({
            "code": "no_core_properties_removed",
            "message": "no listed personal core properties were present",
        })]
    } else {
        Vec::<Value>::new()
    };
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": "docx",
        "output": output_canonical,
        "removedFields": removed_fields,
        "diagnostics": diagnostics,
    }))
}
