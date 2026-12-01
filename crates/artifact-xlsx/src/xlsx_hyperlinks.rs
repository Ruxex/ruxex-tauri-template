use super::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
struct SheetLinks {
    part: String,
    relationship_part: String,
    xml: String,
    relationships: Vec<(String, String)>,
}

fn read_part(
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
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))
}

fn decode_xml(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn element_spans(xml: &str, tag: &str) -> Vec<(usize, usize)> {
    let opening = format!("<{tag}");
    let mut spans = Vec::new();
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find(&opening) {
        let start = cursor + offset;
        let suffix = xml[start + opening.len()..].chars().next();
        if !matches!(suffix, Some('>') | Some('/'))
            && !suffix.is_some_and(|character| character.is_ascii_whitespace())
        {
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

fn extract_sheet_links(
    archive: &mut zip::ZipArchive<fs::File>,
) -> Result<Vec<SheetLinks>, ArtifactError> {
    let workbook_xml = read_part(archive, "xl/workbook.xml")?.unwrap_or_default();
    let sheet_count = ooxml::elements(&workbook_xml, "sheet").len();
    let mut result = Vec::new();
    for index in 0..sheet_count {
        let part = format!("xl/worksheets/sheet{}.xml", index + 1);
        let relationship_part = format!("xl/worksheets/_rels/sheet{}.xml.rels", index + 1);
        let Some(xml) = read_part(archive, &part)? else {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("cannot preserve hyperlinks because {part} is missing"),
            ));
        };
        let hyperlink_spans = element_spans(&xml, "hyperlinks");
        if hyperlink_spans.is_empty() {
            continue;
        }
        if hyperlink_spans.len() != 1 {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("cannot preserve multiple hyperlink containers in {part}"),
            ));
        }
        let relationships_xml = read_part(archive, &relationship_part)?.unwrap_or_default();
        let relation_tags = element_spans(&relationships_xml, "Relationship")
            .into_iter()
            .map(|(start, end)| relationships_xml[start..end].to_owned())
            .collect::<Vec<_>>();
        let relation_attributes = ooxml::elements(&relationships_xml, "Relationship");
        let mut relationships = Vec::new();
        for (tag_start, tag_end) in element_spans(&xml, "hyperlink") {
            let tag = &xml[tag_start..tag_end];
            let attributes = ooxml::elements(tag, "hyperlink")
                .into_iter()
                .next()
                .unwrap_or_default();
            if !attributes.contains_key("ref")
                || !(attributes.contains_key("location") || attributes.contains_key("r:id"))
            {
                return Err(ArtifactError::new(
                    "lossy_export_refused",
                    format!("cannot preserve malformed hyperlink in {part}"),
                ));
            }
            if let Some(relationship_id) = attributes.get("r:id") {
                let (index, relation) = relation_attributes.iter().enumerate()
                    .find(|(_, relation)| relation.get("Id") == Some(relationship_id))
                    .ok_or_else(|| ArtifactError::new("lossy_export_refused", format!("hyperlink relationship {relationship_id} is missing in {relationship_part}")))?;
                if !relation
                    .get("Type")
                    .is_some_and(|kind| kind.ends_with("/hyperlink"))
                {
                    return Err(ArtifactError::new(
                        "lossy_export_refused",
                        "hyperlink references a non-hyperlink relationship",
                    ));
                }
                relationships.push((relationship_id.clone(), relation_tags[index].clone()));
            }
        }
        relationships.sort_by(|left, right| left.0.cmp(&right.0));
        relationships.dedup_by(|left, right| left.0 == right.0);
        result.push(SheetLinks {
            part,
            relationship_part,
            xml,
            relationships,
        });
    }
    Ok(result)
}

pub(super) fn preservable_hyperlinks(input_path: &str) -> Result<bool, ArtifactError> {
    let file = fs::File::open(input_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    match extract_sheet_links(&mut archive) {
        Ok(links) => Ok(!links.is_empty()),
        Err(error) if error.code == "lossy_export_refused" => Ok(false),
        Err(error) => Err(error),
    }
}

fn next_relationship_id(xml: &str, index: usize) -> String {
    let used = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter_map(|relationship| relationship.get("Id").cloned())
        .collect::<BTreeSet<_>>();
    (index..)
        .map(|next| format!("rIdRuxexHyperlink{next}"))
        .find(|candidate| !used.contains(candidate))
        .unwrap_or_else(|| format!("rIdRuxexHyperlink{index}"))
}

fn replace_attribute(tag: &str, name: &str, old: &str, new: &str) -> String {
    tag.replace(&format!("{name}=\"{old}\""), &format!("{name}=\"{new}\""))
}

fn insert_hyperlinks(xml: &str, hyperlink_xml: &str) -> Result<String, ArtifactError> {
    if let Some((start, end)) = element_spans(xml, "hyperlinks").first().copied() {
        let mut updated = xml.to_owned();
        updated.replace_range(start..end, hyperlink_xml);
        return Ok(updated);
    }
    let insertion = [
        "printOptions",
        "pageMargins",
        "pageSetup",
        "headerFooter",
        "rowBreaks",
        "colBreaks",
        "drawing",
        "legacyDrawing",
        "legacyDrawingHF",
        "picture",
        "oleObjects",
        "controls",
        "webPublishItems",
        "extLst",
    ]
    .iter()
    .filter_map(|tag| xml.find(&format!("<{tag}")))
    .min()
    .or_else(|| xml.rfind("</worksheet>"))
    .ok_or_else(|| ArtifactError::new("xlsx_read_error", "worksheet XML is malformed"))?;
    let mut updated = xml.to_owned();
    updated.insert_str(insertion, hyperlink_xml);
    Ok(updated)
}

pub(super) fn preserve_imported_hyperlinks(
    source_path: &str,
    output_path: &str,
    sheet_names: &[String],
) -> Result<(), ArtifactError> {
    let source_file = fs::File::open(source_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut source = zip::ZipArchive::new(source_file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let workbook_xml = read_part(&mut source, "xl/workbook.xml")?.unwrap_or_default();
    let source_sheets = ooxml::elements(&workbook_xml, "sheet");
    let source_names = source_sheets
        .iter()
        .filter_map(|sheet| sheet.get("name").map(|name| decode_xml(name)))
        .collect::<Vec<_>>();
    if source_names != sheet_names {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "worksheet structure changed; imported hyperlinks cannot be preserved safely",
        ));
    }
    let mut links = extract_sheet_links(&mut source)?;
    if links.is_empty() {
        return Ok(());
    }
    let output_file = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut output = zip::ZipArchive::new(output_file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut patches = BTreeMap::<String, Vec<u8>>::new();
    for sheet in &mut links {
        let mut hyperlink_xml = sheet.xml[element_spans(&sheet.xml, "hyperlinks")[0].0
            ..element_spans(&sheet.xml, "hyperlinks")[0].1]
            .to_owned();
        let output_relationships = read_part(&mut output, &sheet.relationship_part)?.unwrap_or_else(|| "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"></Relationships>".to_owned());
        let mut relationship_patch = output_relationships.clone();
        let mut id_map = BTreeMap::new();
        for (old_id, raw_relation) in &sheet.relationships {
            let new_id = next_relationship_id(&relationship_patch, id_map.len() + 1);
            id_map.insert(old_id.clone(), new_id.clone());
            let updated_relation = replace_attribute(raw_relation, "Id", old_id, &new_id);
            let insertion = relationship_patch
                .rfind("</Relationships>")
                .ok_or_else(|| {
                    ArtifactError::new(
                        "xlsx_read_error",
                        "worksheet relationships XML is malformed",
                    )
                })?;
            relationship_patch.insert_str(insertion, &updated_relation);
        }
        for (old_id, new_id) in id_map {
            hyperlink_xml = replace_attribute(&hyperlink_xml, "r:id", &old_id, &new_id);
        }
        let output_sheet = read_part(&mut output, &sheet.part)?.ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                format!("worksheet {} is missing from export", sheet.part),
            )
        })?;
        let patched_sheet = insert_hyperlinks(&output_sheet, &hyperlink_xml)?;
        patches.insert(sheet.part.clone(), patched_sheet.into_bytes());
        patches.insert(
            sheet.relationship_part.clone(),
            relationship_patch.into_bytes(),
        );
    }
    let temp_path = Path::new(output_path).with_extension("xlsx-hyperlinks-preserved.tmp");
    let temp_file = fs::File::create(&temp_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    let mut writer = zip::ZipWriter::new(temp_file);
    let mut written = BTreeSet::new();
    for index in 0..output.len() {
        let mut entry = output
            .by_index(index)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let name = entry.name().to_owned();
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        if let Some(patch) = patches.remove(&name) {
            bytes = patch;
        }
        written.insert(name.clone());
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    for (name, bytes) in patches {
        if !written.insert(name.clone()) {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("cannot preserve hyperlinks because package part {name} collided"),
            ));
        }
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    fs::rename(temp_path, output_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    Ok(())
}
