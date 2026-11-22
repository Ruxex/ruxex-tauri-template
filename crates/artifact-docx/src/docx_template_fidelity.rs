use super::*;

pub(super) fn template_fidelity_command(args: &[String]) -> Result<Value, ArtifactError> {
    let Some(action) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "template-fidelity requires snapshot or verify",
        ));
    };
    let mut reference = None;
    let mut manifest = None;
    let mut input = None;
    let mut editable_parts = Vec::new();
    let mut index = 1usize;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => index += 1,
            "--reference" | "--manifest" | "--input" | "--editable-part" => {
                let flag = args[index].as_str();
                let value = args.get(index + 1).ok_or_else(|| {
                    ArtifactError::new("invalid_arguments", format!("{flag} requires a value"))
                })?;
                match flag {
                    "--reference" => reference = Some(value.clone()),
                    "--manifest" => manifest = Some(value.clone()),
                    "--input" => input = Some(value.clone()),
                    _ => editable_parts.push(value.clone()),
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
    let reference = reference
        .ok_or_else(|| ArtifactError::new("invalid_arguments", "--reference is required"))?;
    let manifest = manifest
        .ok_or_else(|| ArtifactError::new("invalid_arguments", "--manifest is required"))?;
    match action {
        "snapshot" => {
            if input.is_some() || !editable_parts.is_empty() {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "--input and --editable-part apply only to verify",
                ));
            }
            template_fidelity_snapshot(&reference, &manifest)
        }
        "verify" => {
            let input = input
                .ok_or_else(|| ArtifactError::new("invalid_arguments", "--input is required"))?;
            template_fidelity_verify(&reference, &input, &manifest, &editable_parts)
        }
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown template-fidelity action: {action}"),
        )),
    }
}

pub(super) fn template_fidelity_snapshot(
    reference: &str,
    manifest_path: &str,
) -> Result<Value, ArtifactError> {
    let inventory = docx_package_inventory(reference)?;
    let manifest = Path::new(manifest_path);
    if !manifest
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "manifest must be a separate JSON file",
        ));
    }
    let parent = manifest
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?;
    let path = parent
        .canonicalize()
        .map_err(|error| ArtifactError::new("output_error", error.to_string()))?
        .join(manifest.file_name().ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "manifest path must include a file name",
            )
        })?);
    let bytes = serde_json::to_vec_pretty(&inventory)
        .map_err(|error| ArtifactError::new("manifest_write_error", error.to_string()))?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                ArtifactError::new(
                    "output_exists",
                    format!("manifest already exists: {}", path.display()),
                )
            } else {
                ArtifactError::new("manifest_write_error", error.to_string())
            }
        })?;
    if let Err(error) = file.write_all(&[bytes, b"\n".to_vec()].concat()) {
        let _ = fs::remove_file(&path);
        return Err(ArtifactError::new(
            "manifest_write_error",
            error.to_string(),
        ));
    }
    Ok(inventory)
}

pub(super) fn template_fidelity_verify(
    reference: &str,
    final_path: &str,
    manifest_path: &str,
    editable_parts: &[String],
) -> Result<Value, ArtifactError> {
    let manifest_bytes = fs::read(manifest_path)
        .map_err(|error| ArtifactError::new("manifest_read_error", error.to_string()))?;
    let baseline: Value = serde_json::from_slice(&manifest_bytes)
        .map_err(|error| ArtifactError::new("invalid_manifest", error.to_string()))?;
    if baseline.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err(ArtifactError::new(
            "invalid_manifest",
            "unsupported template manifest version",
        ));
    }
    let source = docx_package_inventory(reference)?;
    if source.get("source") != baseline.get("source")
        || source.get("parts") != baseline.get("parts")
    {
        return Err(ArtifactError::new(
            "invalid_manifest",
            "retained reference has changed or does not match the manifest",
        ));
    }
    let parts = baseline
        .get("parts")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            ArtifactError::new("invalid_manifest", "manifest parts must be an object")
        })?;
    let editable = editable_parts
        .iter()
        .cloned()
        .collect::<std::collections::HashSet<_>>();
    if editable.iter().any(|part| !parts.contains_key(part)) {
        return Err(ArtifactError::new(
            "invalid_manifest",
            "each editable part must exist in the reference manifest",
        ));
    }
    let target = docx_package_inventory(final_path)?;
    let target_parts = target
        .get("parts")
        .and_then(Value::as_object)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_package", "target parts are missing"))?;
    let before_names = parts
        .keys()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    let after_names = target_parts
        .keys()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    let added = after_names
        .difference(&before_names)
        .cloned()
        .collect::<Vec<_>>();
    let removed = before_names
        .difference(&after_names)
        .cloned()
        .collect::<Vec<_>>();
    let changed = before_names
        .intersection(&after_names)
        .filter(|name| parts[*name].get("sha256") != target_parts[*name].get("sha256"))
        .cloned()
        .collect::<Vec<_>>();
    let changed_preserved = changed
        .iter()
        .filter(|name| !editable.contains(*name))
        .cloned()
        .collect::<Vec<_>>();
    let changed_editable = changed
        .iter()
        .filter(|name| editable.contains(*name))
        .cloned()
        .collect::<Vec<_>>();
    let mut feature_changes = serde_json::Map::new();
    for name in &changed {
        let before_features = parts[name]
            .get("features")
            .cloned()
            .unwrap_or_else(|| json!({}));
        let after_features = target_parts[name]
            .get("features")
            .cloned()
            .unwrap_or_else(|| json!({}));
        if before_features != after_features {
            feature_changes.insert(
                name.clone(),
                json!({"before": before_features, "after": after_features}),
            );
        }
    }
    let ok = added.is_empty() && removed.is_empty() && changed_preserved.is_empty();
    Ok(json!({
        "ok": ok,
        "_exitCode": if ok { 0 } else { 1 },
        "reference": source["source"],
        "output": target["source"],
        "addedParts": added,
        "removedParts": removed,
        "changedPreserveOnlyParts": changed_preserved,
        "changedEditableParts": changed_editable,
        "featureChanges": feature_changes,
        "limitations": [
            "Editable parts require slot-level structural review; their hash changes are allowed.",
            "This check does not verify layout or the meaning of edited text."
        ]
    }))
}

pub(super) fn docx_package_inventory(path: &str) -> Result<Value, ArtifactError> {
    let path = Path::new(path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if !path.is_file()
        || !path.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("docx") || extension.eq_ignore_ascii_case("dotx")
        })
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular DOCX or DOTX file",
        ));
    }
    let source_bytes = fs::read(&path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if source_bytes.len() as u64 > MAX_DOCX_PACKAGE_BYTES {
        return Err(ArtifactError::new(
            "package_too_large",
            "DOCX exceeds the 64 MiB operation limit",
        ));
    }
    let mut archive = ZipArchive::new(
        File::open(&path)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut names = std::collections::HashSet::with_capacity(archive.len());
    let mut entries = Vec::with_capacity(archive.len());
    let mut total_size = 0u64;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let name = entry.name().to_owned();
        if !names.insert(name.clone()) {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "duplicate package part names are ambiguous",
            ));
        }
        if entry.is_dir() || name.ends_with('/') {
            continue;
        }
        let mut data = Vec::new();
        entry
            .by_ref()
            .take(MAX_DOCX_PACKAGE_BYTES + 1)
            .read_to_end(&mut data)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
        total_size += data.len() as u64;
        if total_size > MAX_DOCX_PACKAGE_BYTES {
            return Err(ArtifactError::new(
                "package_too_large",
                "uncompressed DOCX content exceeds the 64 MiB operation limit",
            ));
        }
        entries.push((name, data));
    }
    if !names.contains("word/document.xml") {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "package is missing word/document.xml",
        ));
    }
    let mut parts = serde_json::Map::new();
    for (name, data) in entries {
        let mut record = json!({"size": data.len(), "sha256": sha256_hex(&data)});
        if name.ends_with(".xml") || name.ends_with(".rels") {
            let (features, relationships) = inspect_inventory_xml(&data)?;
            record["features"] = json!(features);
            if let Some(relationships) = relationships {
                record["relationships"] = json!(relationships);
            }
        }
        parts.insert(name, record);
    }
    Ok(json!({
        "schemaVersion": 1,
        "source": {"path": path, "sha256": sha256_hex(&source_bytes)},
        "parts": parts
    }))
}

pub(super) fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn inspect_inventory_xml(
    bytes: &[u8],
) -> Result<
    (
        std::collections::BTreeMap<String, usize>,
        Option<Vec<Value>>,
    ),
    ArtifactError,
> {
    const WORD_NS: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const REL_NS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
    const FEATURES: &[&str] = &[
        "sectPr",
        "tbl",
        "drawing",
        "pict",
        "sdt",
        "bookmarkStart",
        "bookmarkEnd",
        "commentRangeStart",
        "commentRangeEnd",
        "commentReference",
        "footnoteReference",
        "endnoteReference",
        "fldSimple",
        "fldChar",
        "instrText",
        "numPr",
        "ins",
        "del",
    ];
    let text = std::str::from_utf8(bytes)
        .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
    let mut reader = quick_xml::Reader::from_str(text);
    reader.config_mut().check_end_names = true;
    let mut namespaces = std::collections::HashMap::<String, String>::new();
    let mut stack = Vec::<String>::new();
    let mut feature_counts = std::collections::BTreeMap::<String, usize>::new();
    let mut relationships = Vec::new();
    let mut is_relationship_root = false;
    let mut root_seen = false;
    loop {
        let event = reader
            .read_event()
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        match event {
            quick_xml::events::Event::Start(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let depth = stack.len();
                let mut attributes = std::collections::BTreeMap::<String, String>::new();
                for attribute in event.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let key = std::str::from_utf8(attribute.key.as_ref())
                        .map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?
                        .to_owned();
                    let value = attribute
                        .decode_and_unescape_value(reader.decoder())
                        .map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?
                        .into_owned();
                    if key == "xmlns" {
                        namespaces.insert(String::new(), value.clone());
                    } else if let Some(prefix) = key.strip_prefix("xmlns:") {
                        namespaces.insert(prefix.to_owned(), value.clone());
                    }
                    attributes.insert(key, value);
                }
                if !root_seen {
                    root_seen = true;
                    is_relationship_root = xml_namespace(&name, &namespaces) == Some(REL_NS);
                } else if depth == 1
                    && is_relationship_root
                    && name.rsplit(':').next() == Some("Relationship")
                {
                    relationships.push(Value::Object(
                        attributes
                            .into_iter()
                            .map(|(key, value)| (key, Value::String(value)))
                            .collect(),
                    ));
                }
                if xml_namespace(&name, &namespaces) == Some(WORD_NS) {
                    let local = name.rsplit(':').next().unwrap_or(&name);
                    if FEATURES.contains(&local) {
                        *feature_counts.entry(local.to_owned()).or_default() += 1;
                    }
                }
                stack.push(name);
            }
            quick_xml::events::Event::Empty(event) => {
                let name = std::str::from_utf8(event.name().as_ref())
                    .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
                    .to_owned();
                let depth = stack.len();
                let mut attributes = std::collections::BTreeMap::<String, String>::new();
                for attribute in event.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let key = std::str::from_utf8(attribute.key.as_ref())
                        .map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?
                        .to_owned();
                    let value = attribute
                        .decode_and_unescape_value(reader.decoder())
                        .map_err(|error| {
                            ArtifactError::new("invalid_ooxml_xml", error.to_string())
                        })?
                        .into_owned();
                    if key == "xmlns" {
                        namespaces.insert(String::new(), value.clone());
                    } else if let Some(prefix) = key.strip_prefix("xmlns:") {
                        namespaces.insert(prefix.to_owned(), value.clone());
                    }
                    attributes.insert(key, value);
                }
                if !root_seen {
                    root_seen = true;
                    is_relationship_root = xml_namespace(&name, &namespaces) == Some(REL_NS);
                } else if depth == 1
                    && is_relationship_root
                    && name.rsplit(':').next() == Some("Relationship")
                {
                    relationships.push(Value::Object(
                        attributes
                            .into_iter()
                            .map(|(key, value)| (key, Value::String(value)))
                            .collect(),
                    ));
                }
                if xml_namespace(&name, &namespaces) == Some(WORD_NS) {
                    let local = name.rsplit(':').next().unwrap_or(&name);
                    if FEATURES.contains(&local) {
                        *feature_counts.entry(local.to_owned()).or_default() += 1;
                    }
                }
            }
            quick_xml::events::Event::End(_) => {
                stack.pop();
            }
            quick_xml::events::Event::Eof => break,
            _ => {}
        }
    }
    if !root_seen || !stack.is_empty() {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "XML part is incomplete",
        ));
    }
    Ok((
        feature_counts,
        is_relationship_root.then_some(relationships),
    ))
}

pub(super) fn xml_namespace<'a>(
    qualified_name: &str,
    namespaces: &'a std::collections::HashMap<String, String>,
) -> Option<&'a str> {
    if let Some((prefix, _)) = qualified_name.split_once(':') {
        namespaces.get(prefix).map(String::as_str)
    } else {
        namespaces.get("").map(String::as_str)
    }
}
