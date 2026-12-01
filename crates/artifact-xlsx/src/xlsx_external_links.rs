use super::*;
use std::collections::BTreeSet;
use std::io::Read;

#[derive(Default)]
struct ExternalLinkPackage {
    parts: BTreeMap<String, Vec<u8>>,
    relationships: Vec<(String, String, String)>,
    references: Vec<String>,
    content_types: Vec<String>,
}

fn read_text(
    archive: &mut zip::ZipArchive<fs::File>,
    name: &str,
) -> Result<Option<String>, ArtifactError> {
    let Ok(mut entry) = archive.by_name(name) else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    entry
        .read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))
}

fn read_bytes(
    archive: &mut zip::ZipArchive<fs::File>,
    name: &str,
) -> Result<Option<Vec<u8>>, ArtifactError> {
    let Ok(mut entry) = archive.by_name(name) else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    entry
        .read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    Ok(Some(bytes))
}

fn element_spans(xml: &str, tag: &str) -> Vec<(usize, usize)> {
    let opening = format!("<{tag}");
    let mut spans = Vec::new();
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find(&opening) {
        let start = cursor + offset;
        let suffix = xml[start + opening.len()..].chars().next();
        if !matches!(suffix, Some('>') | Some('/')) && !suffix.is_some_and(char::is_whitespace) {
            cursor = start + opening.len();
            continue;
        }
        let Some(open_end) = xml[start..].find('>') else {
            break;
        };
        let after_open = start + open_end + 1;
        let self_closing = xml[start..after_open].trim_end().ends_with("/>");
        let end = if self_closing {
            after_open
        } else {
            let closing = format!("</{tag}>");
            let Some(close_offset) = xml[after_open..].find(&closing) else {
                break;
            };
            after_open + close_offset + closing.len()
        };
        spans.push((start, end));
        cursor = end;
    }
    spans
}

fn replace_attribute(tag: &str, name: &str, old: &str, new: &str) -> String {
    tag.replace(&format!("{name}=\"{old}\""), &format!("{name}=\"{new}\""))
}

fn next_relationship_id(xml: &str, index: usize) -> String {
    let used = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter_map(|relationship| relationship.get("Id").cloned())
        .collect::<BTreeSet<_>>();
    (index..)
        .map(|next| format!("rIdRuxexExternalLink{next}"))
        .find(|candidate| !used.contains(candidate))
        .unwrap_or_else(|| format!("rIdRuxexExternalLink{index}"))
}

fn external_relationships(xml: &str) -> Result<Vec<(String, String, String)>, ArtifactError> {
    let attributes = ooxml::elements(xml, "Relationship");
    let tags = element_spans(xml, "Relationship")
        .into_iter()
        .map(|(start, end)| xml[start..end].to_owned())
        .collect::<Vec<_>>();
    let mut result = Vec::new();
    for (index, relation) in attributes.iter().enumerate() {
        if !relation
            .get("Type")
            .is_some_and(|kind| kind.ends_with("/externalLink"))
        {
            continue;
        }
        let Some(id) = relation.get("Id") else {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link relationship has no id",
            ));
        };
        let Some(target) = relation.get("Target") else {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link relationship has no target",
            ));
        };
        if relation
            .get("TargetMode")
            .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
        {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link package relationship must be internal",
            ));
        }
        result.push((
            id.clone(),
            ooxml::normalize_target(target, "xl"),
            tags[index].clone(),
        ));
    }
    Ok(result)
}

fn read_external_link_package(
    archive: &mut zip::ZipArchive<fs::File>,
) -> Result<ExternalLinkPackage, ArtifactError> {
    let workbook_xml = read_text(archive, "xl/workbook.xml")?.unwrap_or_default();
    let workbook_rels = read_text(archive, "xl/_rels/workbook.xml.rels")?.unwrap_or_default();
    let content_types = read_text(archive, "[Content_Types].xml")?.unwrap_or_default();
    let reference_container = element_spans(&workbook_xml, "externalReferences");
    let references = if reference_container.len() == 1 {
        let (start, end) = reference_container[0];
        let block = &workbook_xml[start..end];
        element_spans(block, "externalReference")
            .into_iter()
            .map(|(start, end)| block[start..end].to_owned())
            .collect::<Vec<_>>()
    } else if reference_container.is_empty() {
        Vec::new()
    } else {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "workbook has multiple external-reference containers",
        ));
    };
    let links = external_relationships(&workbook_rels)?;
    let names = (0..archive.len())
        .filter_map(|index| {
            archive
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .filter(|name| name.starts_with("xl/externalLinks/") && !name.ends_with('/'))
        .collect::<Vec<_>>();
    if links.is_empty() && references.is_empty() && names.is_empty() {
        return Ok(ExternalLinkPackage::default());
    }
    if links.len() != references.len() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "external-link relationships and workbook references do not match",
        ));
    }
    let reference_ids = references
        .iter()
        .map(|tag| {
            ooxml::elements(tag, "externalReference")
                .into_iter()
                .next()
                .and_then(|attributes| attributes.get("r:id").cloned())
                .ok_or_else(|| {
                    ArtifactError::new(
                        "lossy_export_refused",
                        "external reference has no relationship id",
                    )
                })
        })
        .collect::<Result<BTreeSet<_>, _>>()?;
    let relation_ids = links
        .iter()
        .map(|(id, _, _)| id.clone())
        .collect::<BTreeSet<_>>();
    if reference_ids != relation_ids || links.len() != relation_ids.len() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "external workbook references contain duplicate or unbound relationships",
        ));
    }

    let overrides = ooxml::elements(&content_types, "Override");
    let override_tags = element_spans(&content_types, "Override")
        .into_iter()
        .map(|(start, end)| content_types[start..end].to_owned())
        .collect::<Vec<_>>();
    let mut package = ExternalLinkPackage {
        references,
        ..ExternalLinkPackage::default()
    };
    for (id, target, relation_tag) in links {
        if !target.starts_with("xl/externalLinks/") || !names.contains(&target) {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link relationship points outside the externalLinks package",
            ));
        }
        let filename = target.rsplit('/').next().unwrap_or_default();
        let relationships_path = format!("xl/externalLinks/_rels/{filename}.rels");
        let link_xml = read_text(archive, &target)?.unwrap_or_default();
        let link_rels = read_text(archive, &relationships_path)?.unwrap_or_default();
        let path_relationships = ooxml::elements(&link_rels, "Relationship");
        if path_relationships.is_empty()
            || path_relationships.iter().any(|relation| {
                !relation
                    .get("Type")
                    .is_some_and(|kind| kind.ends_with("/externalLinkPath"))
                    || !relation
                        .get("TargetMode")
                        .is_some_and(|mode| mode.eq_ignore_ascii_case("external"))
                    || relation.get("Target").is_none_or(String::is_empty)
            })
            || !link_xml.contains("externalBook")
        {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link source metadata is malformed or unsupported",
            ));
        }
        let part_name = format!("/{target}");
        let content_type_index = overrides
            .iter()
            .position(|item| item.get("PartName") == Some(&part_name));
        if content_type_index.is_none_or(|index| {
            !overrides[index]
                .get("ContentType")
                .is_some_and(|value| value.ends_with("externalLink+xml"))
        }) {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "external-link content type is missing or unsupported",
            ));
        }
        package
            .parts
            .insert(target.clone(), read_bytes(archive, &target)?.unwrap());
        package.parts.insert(
            relationships_path.clone(),
            read_bytes(archive, &relationships_path)?.unwrap(),
        );
        package
            .content_types
            .push(override_tags[content_type_index.unwrap()].clone());
        package.relationships.push((id, target, relation_tag));
    }
    if names.iter().any(|name| !package.parts.contains_key(name)) {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "externalLinks contains unreferenced package parts",
        ));
    }
    Ok(package)
}

pub(super) fn preservable_external_links(input_path: &str) -> Result<bool, ArtifactError> {
    let file = fs::File::open(input_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    match read_external_link_package(&mut archive) {
        Ok(package) => Ok(!package.relationships.is_empty()),
        Err(error) if error.code == "lossy_export_refused" => Ok(false),
        Err(error) => Err(error),
    }
}

fn add_relationships(xml: &str, relations: &[String]) -> Result<String, ArtifactError> {
    let insertion = xml.rfind("</Relationships>").ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            "workbook relationships XML is malformed",
        )
    })?;
    let mut patched = xml.to_owned();
    patched.insert_str(insertion, &relations.join(""));
    Ok(patched)
}

fn add_external_references(xml: &str, references: &[String]) -> Result<String, ArtifactError> {
    if xml.contains("<externalReferences") {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "export already contains external workbook references",
        ));
    }
    let container = format!(
        "<externalReferences>{}</externalReferences>",
        references.join("")
    );
    let insertion = xml
        .find("<calcPr")
        .or_else(|| xml.find("<extLst"))
        .or_else(|| xml.rfind("</workbook>"))
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_package", "workbook XML is malformed"))?;
    let mut patched = xml.to_owned();
    patched.insert_str(insertion, &container);
    Ok(patched)
}

fn add_content_types(xml: &str, content_types: &[String]) -> Result<String, ArtifactError> {
    let insertion = xml.rfind("</Types>").ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_package", "content types XML is malformed")
    })?;
    let mut patched = xml.to_owned();
    patched.insert_str(insertion, &content_types.join(""));
    Ok(patched)
}

pub(super) fn preserve_imported_external_links(
    source_path: &str,
    output_path: &str,
    sheet_names: &[String],
) -> Result<(), ArtifactError> {
    let source_file = fs::File::open(source_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut source = zip::ZipArchive::new(source_file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let workbook_xml = read_text(&mut source, "xl/workbook.xml")?.unwrap_or_default();
    let source_names = ooxml::elements(&workbook_xml, "sheet")
        .iter()
        .filter_map(|sheet| {
            sheet.get("name").map(|name| {
                name.replace("&amp;", "&")
                    .replace("&apos;", "'")
                    .replace("&quot;", "\"")
            })
        })
        .collect::<Vec<_>>();
    if source_names != sheet_names {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "worksheet structure changed; imported external workbook links cannot be preserved safely",
        ));
    }
    let mut package = read_external_link_package(&mut source)?;
    if package.relationships.is_empty() {
        return Ok(());
    }

    let output_file = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut output = zip::ZipArchive::new(output_file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut parts = BTreeMap::<String, Vec<u8>>::new();
    for index in 0..output.len() {
        let mut entry = output
            .by_index(index)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let name = entry.name().to_owned();
        if package.parts.contains_key(&name) || name.starts_with("xl/externalLinks/") {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("export package collides with preserved external-link part {name}"),
            ));
        }
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        parts.insert(name, bytes);
    }
    let mut workbook_xml = String::from_utf8(parts.remove("xl/workbook.xml").ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_package", "export workbook XML is missing")
    })?)
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut rels_xml =
        String::from_utf8(parts.remove("xl/_rels/workbook.xml.rels").ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "export workbook relationships are missing",
            )
        })?)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut content_types_xml =
        String::from_utf8(parts.remove("[Content_Types].xml").ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "export content types are missing")
        })?)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut relationship_tags = Vec::new();
    let mut reference_tags = Vec::new();
    for (index, (old_id, target, relation)) in package.relationships.iter().enumerate() {
        let new_id = next_relationship_id(&rels_xml, index + 1);
        relationship_tags.push(replace_attribute(relation, "Id", old_id, &new_id));
        if let Some(reference) = package.references.iter().find(|tag| {
            ooxml::elements(tag, "externalReference")
                .first()
                .and_then(|attributes| attributes.get("r:id"))
                == Some(old_id)
        }) {
            reference_tags.push(replace_attribute(reference, "r:id", old_id, &new_id));
        } else {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("workbook reference for external-link relationship {old_id} is missing"),
            ));
        }
        if !package.parts.contains_key(target) {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("external-link part {target} is missing"),
            ));
        }
    }
    workbook_xml = add_external_references(&workbook_xml, &reference_tags)?;
    rels_xml = add_relationships(&rels_xml, &relationship_tags)?;
    content_types_xml = add_content_types(&content_types_xml, &package.content_types)?;
    parts.insert("xl/workbook.xml".to_owned(), workbook_xml.into_bytes());
    parts.insert(
        "xl/_rels/workbook.xml.rels".to_owned(),
        rels_xml.into_bytes(),
    );
    parts.insert(
        "[Content_Types].xml".to_owned(),
        content_types_xml.into_bytes(),
    );
    parts.append(&mut package.parts);

    let temporary_path = format!("{output_path}.external-links.tmp");
    let mut writer = zip::ZipWriter::new(
        fs::File::create(&temporary_path)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?,
    );
    for (name, bytes) in parts {
        writer
            .start_file(name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    let backup_path = format!("{output_path}.external-links.original");
    fs::rename(output_path, &backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    if let Err(error) = fs::rename(&temporary_path, output_path) {
        let _ = fs::rename(&backup_path, output_path);
        let _ = fs::remove_file(&temporary_path);
        return Err(ArtifactError::new("xlsx_write_error", error.to_string()));
    }
    fs::remove_file(backup_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    Ok(())
}
