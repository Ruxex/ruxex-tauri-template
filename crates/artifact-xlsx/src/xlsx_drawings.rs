use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::Path;

#[derive(Clone)]
struct DrawingRelationship {
    sheet_index: usize,
    relation_type: String,
    target: String,
    part_path: String,
    charts: Vec<DrawingChart>,
}

#[derive(Clone)]
struct DrawingChart {
    relationship_id: String,
    part_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DrawingEditInput {
    sheet_index: usize,
    sheet_name: String,
    chart_index: usize,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    position: Option<String>,
    #[serde(default)]
    series: Option<Vec<xlsx_chart_patch::DrawingSeriesEdit>>,
}

#[derive(Default)]
struct DrawingPackage {
    relationships: Vec<DrawingRelationship>,
    parts: BTreeSet<String>,
}

pub(super) fn read_zip_part(
    archive: &mut zip::ZipArchive<fs::File>,
    path: &str,
) -> Result<Option<Vec<u8>>, ArtifactError> {
    let Ok(mut part) = archive.by_name(path) else {
        return Ok(None);
    };
    let mut bytes = Vec::with_capacity(part.size() as usize);
    part.read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    Ok(Some(bytes))
}

fn relationship_part_path(part_path: &str) -> Option<String> {
    let parent = Path::new(part_path).parent()?;
    let filename = Path::new(part_path).file_name()?.to_str()?;
    Some(format!("{}/_rels/{filename}.rels", parent.display()))
}

fn collect_related_parts(
    archive: &mut zip::ZipArchive<fs::File>,
    part_path: &str,
    parts: &mut BTreeSet<String>,
) -> Result<(), ArtifactError> {
    if !parts.insert(part_path.to_owned()) {
        return Ok(());
    }
    let Some(relationships_path) = relationship_part_path(part_path) else {
        return Ok(());
    };
    let Some(relationships) = read_zip_part(archive, &relationships_path)? else {
        return Ok(());
    };
    parts.insert(relationships_path);
    let xml = String::from_utf8(relationships)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let Some(parent) = Path::new(part_path).parent() else {
        return Ok(());
    };
    let parent = parent.to_string_lossy();
    let targets = ooxml::elements(&xml, "Relationship")
        .into_iter()
        .filter_map(|relationship| {
            if relationship
                .get("TargetMode")
                .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
            {
                return None;
            }
            relationship
                .get("Target")
                .map(|target| ooxml::normalize_target(target, &parent))
        })
        .collect::<Vec<_>>();
    for target in targets {
        collect_related_parts(archive, &target, parts)?;
    }
    Ok(())
}

fn drawing_charts(
    archive: &mut zip::ZipArchive<fs::File>,
    drawing_path: &str,
) -> Result<Vec<DrawingChart>, ArtifactError> {
    let drawing_xml = read_zip_part(archive, drawing_path)?.unwrap_or_default();
    let drawing_xml = String::from_utf8(drawing_xml)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let Some(relationship_path) = relationship_part_path(drawing_path) else {
        return Ok(Vec::new());
    };
    let relationships = read_zip_part(archive, &relationship_path)?.unwrap_or_default();
    let relationships = String::from_utf8(relationships)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let parent = Path::new(drawing_path)
        .parent()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default();
    let chart_relationships = ooxml::elements(&relationships, "Relationship")
        .into_iter()
        .filter_map(|relationship| {
            let kind = relationship.get("Type")?;
            if !kind.ends_with("/chart")
                || relationship
                    .get("TargetMode")
                    .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
            {
                return None;
            }
            Some((
                relationship.get("Id")?.clone(),
                ooxml::normalize_target(relationship.get("Target")?, &parent),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let mut charts = Vec::new();
    for anchor in ooxml::blocks(&drawing_xml, "xdr:twoCellAnchor") {
        if let Some(relationship_id) = ooxml::elements(&anchor, "c:chart")
            .first()
            .and_then(|attributes| attributes.get("r:id"))
            && let Some(part_path) = chart_relationships.get(relationship_id)
        {
            charts.push(DrawingChart {
                relationship_id: relationship_id.clone(),
                part_path: part_path.clone(),
            });
        }
    }
    for (relationship_id, part_path) in chart_relationships {
        if !charts
            .iter()
            .any(|chart| chart.relationship_id == relationship_id)
        {
            charts.push(DrawingChart {
                relationship_id,
                part_path,
            });
        }
    }
    Ok(charts)
}

fn drawing_package(input_path: &str) -> Result<DrawingPackage, ArtifactError> {
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "xlsx_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let workbook_xml = read_zip_part(&mut archive, "xl/workbook.xml")?.unwrap_or_default();
    let workbook_xml = String::from_utf8(workbook_xml)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let sheet_count = ooxml::elements(&workbook_xml, "sheet").len();
    let mut package = DrawingPackage::default();
    for sheet_index in 0..sheet_count {
        let relationships_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
        let Some(relationships) = read_zip_part(&mut archive, &relationships_path)? else {
            continue;
        };
        let relationships = String::from_utf8(relationships)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let mut drawing_relationships = ooxml::elements(&relationships, "Relationship")
            .into_iter()
            .filter_map(|relationship| {
                let relation_type = relationship.get("Type")?;
                if !relation_type.ends_with("/drawing")
                    || relationship
                        .get("TargetMode")
                        .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
                {
                    return None;
                }
                let target = relationship.get("Target")?.clone();
                let part_path = ooxml::normalize_target(&target, "xl/worksheets");
                Some(DrawingRelationship {
                    sheet_index,
                    relation_type: relation_type.clone(),
                    target,
                    part_path,
                    charts: Vec::new(),
                })
            })
            .collect::<Vec<_>>();
        if drawing_relationships.len() > 1 {
            return Ok(DrawingPackage::default());
        }
        for relationship in &mut drawing_relationships {
            relationship.charts = drawing_charts(&mut archive, &relationship.part_path)?;
            collect_related_parts(&mut archive, &relationship.part_path, &mut package.parts)?;
        }
        package.relationships.extend(drawing_relationships);
    }
    Ok(package)
}

pub(super) fn preservable_drawing_parts(
    input_path: &str,
) -> Result<BTreeSet<String>, ArtifactError> {
    Ok(drawing_package(input_path)?.parts)
}

pub(super) fn escape_xml(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn unique_relationship_id(xml: &str) -> String {
    let used = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter_map(|relationship| relationship.get("Id").cloned())
        .collect::<BTreeSet<_>>();
    (1..)
        .map(|index| format!("rIdRuxexDrawing{index}"))
        .find(|candidate| !used.contains(candidate))
        .unwrap_or_else(|| "rIdRuxexDrawing".to_owned())
}

fn add_drawing_relationship(
    xml: &str,
    relationship: &DrawingRelationship,
) -> Result<(String, String), ArtifactError> {
    let id = unique_relationship_id(xml);
    let relationship_xml = format!(
        "<Relationship Id=\"{}\" Type=\"{}\" Target=\"{}\"/>",
        escape_xml(&id),
        escape_xml(&relationship.relation_type),
        escape_xml(&relationship.target),
    );
    if xml.contains("</Relationships>") {
        Ok((
            xml.replacen(
                "</Relationships>",
                &format!("{relationship_xml}</Relationships>"),
                1,
            ),
            id,
        ))
    } else if xml.trim().is_empty() {
        Ok((
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{relationship_xml}</Relationships>"
            ),
            id,
        ))
    } else {
        Err(ArtifactError::new(
            "xlsx_write_error",
            "worksheet relationship part is malformed",
        ))
    }
}

fn add_sheet_drawing(xml: &str, relationship_id: &str) -> Result<String, ArtifactError> {
    if xml.contains("<drawing") {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "new worksheet drawings cannot be combined with preserved imported drawings",
        ));
    }
    let drawing = format!("<drawing r:id=\"{}\"/>", escape_xml(relationship_id));
    if let Some(position) = xml.find("<extLst") {
        let mut output = xml.to_owned();
        output.insert_str(position, &drawing);
        return Ok(output);
    }
    let Some(position) = xml.rfind("</worksheet>") else {
        return Err(ArtifactError::new(
            "xlsx_write_error",
            "worksheet XML is malformed",
        ));
    };
    let mut output = xml.to_owned();
    output.insert_str(position, &drawing);
    Ok(output)
}

pub(super) fn content_type_entries(
    source_xml: &str,
    output_xml: &str,
    parts: &BTreeSet<String>,
) -> Result<Vec<String>, ArtifactError> {
    let source_overrides = ooxml::elements(source_xml, "Override")
        .into_iter()
        .filter_map(|attributes| {
            Some((
                attributes.get("PartName")?.clone(),
                attributes.get("ContentType")?.clone(),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let source_defaults = ooxml::elements(source_xml, "Default")
        .into_iter()
        .filter_map(|attributes| {
            Some((
                attributes.get("Extension")?.to_ascii_lowercase(),
                attributes.get("ContentType")?.clone(),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let output_overrides = ooxml::elements(output_xml, "Override")
        .into_iter()
        .filter_map(|attributes| attributes.get("PartName").cloned())
        .collect::<BTreeSet<_>>();
    let output_defaults = ooxml::elements(output_xml, "Default")
        .into_iter()
        .filter_map(|attributes| {
            Some((
                attributes.get("Extension")?.to_ascii_lowercase(),
                attributes.get("ContentType")?.clone(),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let mut entries = BTreeSet::new();
    for part in parts {
        let part_name = format!("/{part}");
        if output_overrides.contains(&part_name) {
            continue;
        }
        if let Some(content_type) = source_overrides.get(&part_name) {
            entries.insert(format!(
                "<Override PartName=\"{}\" ContentType=\"{}\"/>",
                escape_xml(&part_name),
                escape_xml(content_type),
            ));
            continue;
        }
        let extension = Path::new(part)
            .extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase)
            .ok_or_else(|| {
                ArtifactError::new(
                    "xlsx_write_error",
                    format!("no content type is declared for preserved part {part}"),
                )
            })?;
        let content_type = source_defaults.get(&extension).ok_or_else(|| {
            ArtifactError::new(
                "xlsx_write_error",
                format!("no content type is declared for preserved part {part}"),
            )
        })?;
        if let Some(existing) = output_defaults.get(&extension) {
            if existing != content_type {
                return Err(ArtifactError::new(
                    "lossy_export_refused",
                    format!(
                        "content type for preserved .{extension} parts conflicts with the output workbook"
                    ),
                ));
            }
        } else {
            entries.insert(format!(
                "<Default Extension=\"{}\" ContentType=\"{}\"/>",
                escape_xml(&extension),
                escape_xml(content_type),
            ));
        }
    }
    Ok(entries.into_iter().collect())
}

pub(super) fn add_content_types(xml: &str, entries: &[String]) -> Result<String, ArtifactError> {
    if entries.is_empty() {
        return Ok(xml.to_owned());
    }
    let Some(position) = xml.rfind("</Types>") else {
        return Err(ArtifactError::new(
            "xlsx_write_error",
            "content types XML is malformed",
        ));
    };
    let mut output = xml.to_owned();
    output.insert_str(position, &entries.join(""));
    Ok(output)
}

fn replace_marker_value(marker: &mut String, tag: &str, value: u32) -> Result<(), ArtifactError> {
    let open = format!("<xdr:{tag}>");
    let close = format!("</xdr:{tag}>");
    let start = marker.find(&open).ok_or_else(|| {
        ArtifactError::new(
            "lossy_export_refused",
            format!("drawing anchor is missing {tag}"),
        )
    })? + open.len();
    let end = marker[start..]
        .find(&close)
        .map(|offset| start + offset)
        .ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                format!("drawing anchor has malformed {tag}"),
            )
        })?;
    marker.replace_range(start..end, &value.to_string());
    Ok(())
}

fn patch_anchor_marker(
    anchor: &mut String,
    marker_name: &str,
    row: u32,
    column: u32,
) -> Result<(), ArtifactError> {
    let open = format!("<xdr:{marker_name}>");
    let close = format!("</xdr:{marker_name}>");
    let start = anchor.find(&open).ok_or_else(|| {
        ArtifactError::new(
            "lossy_export_refused",
            format!("chart anchor is missing {marker_name}"),
        )
    })?;
    let end = anchor[start..]
        .find(&close)
        .map(|offset| start + offset + close.len())
        .ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                format!("chart anchor has malformed {marker_name}"),
            )
        })?;
    let mut marker = anchor[start..end].to_owned();
    replace_marker_value(&mut marker, "row", row)?;
    replace_marker_value(&mut marker, "col", column)?;
    replace_marker_value(&mut marker, "rowOff", 0)?;
    replace_marker_value(&mut marker, "colOff", 0)?;
    anchor.replace_range(start..end, &marker);
    Ok(())
}

fn patch_drawing_position(
    xml: &str,
    chart_relationship_id: &str,
    position: &str,
) -> Result<String, ArtifactError> {
    let range = parse_a1_range(position)?;
    let anchors = ooxml::blocks(xml, "xdr:twoCellAnchor");
    for mut anchor in anchors {
        let matches_chart = ooxml::elements(&anchor, "c:chart")
            .first()
            .and_then(|attributes| attributes.get("r:id"))
            .is_some_and(|relationship_id| relationship_id == chart_relationship_id);
        if !matches_chart {
            continue;
        }
        patch_anchor_marker(&mut anchor, "from", range.first_row, range.first_col as u32)?;
        patch_anchor_marker(
            &mut anchor,
            "to",
            range.last_row + 1,
            range.last_col as u32 + 1,
        )?;
        let original = ooxml::blocks(xml, "xdr:twoCellAnchor")
            .into_iter()
            .find(|candidate| {
                ooxml::elements(candidate, "c:chart")
                    .first()
                    .and_then(|attributes| attributes.get("r:id"))
                    .map(String::as_str)
                    == Some(chart_relationship_id)
            })
            .ok_or_else(|| {
                ArtifactError::new("lossy_export_refused", "chart drawing anchor disappeared")
            })?;
        let start = xml.find(&original).ok_or_else(|| {
            ArtifactError::new(
                "xlsx_write_error",
                "chart drawing anchor could not be located",
            )
        })?;
        let mut updated = xml.to_owned();
        updated.replace_range(start..start + original.len(), &anchor);
        return Ok(updated);
    }
    Err(ArtifactError::new(
        "lossy_export_refused",
        "chart position can be edited only for imported two-cell anchors",
    ))
}

pub(super) fn preserve_imported_drawings(
    source_path: &str,
    output_path: &str,
    edits: &[DrawingEditInput],
) -> Result<BTreeSet<String>, ArtifactError> {
    let package = drawing_package(source_path)?;
    if package.relationships.is_empty() {
        return Ok(package.parts);
    }
    let mut source = zip::ZipArchive::new(
        fs::File::open(source_path)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut output = zip::ZipArchive::new(
        fs::File::open(output_path)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;

    let mut part_overrides = BTreeMap::<String, Vec<u8>>::new();
    for edit in edits {
        let relationship = package
            .relationships
            .iter()
            .find(|relationship| relationship.sheet_index == edit.sheet_index)
            .ok_or_else(|| {
                ArtifactError::new(
                    "lossy_export_refused",
                    "edited chart worksheet drawing is missing",
                )
            })?;
        let chart = relationship.charts.get(edit.chart_index).ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                "edited chart is missing from its drawing",
            )
        })?;
        if let Some(title) = &edit.title {
            let xml = match part_overrides.get(&chart.part_path) {
                Some(bytes) => bytes.clone(),
                None => read_zip_part(&mut source, &chart.part_path)?.ok_or_else(|| {
                    ArtifactError::new("xlsx_read_error", "edited chart part is missing")
                })?,
            };
            let xml = String::from_utf8(xml)
                .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
            part_overrides.insert(
                chart.part_path.clone(),
                xlsx_chart_patch::patch_chart_title(&xml, title)?.into_bytes(),
            );
        }
        if let Some(series) = &edit.series {
            let xml = match part_overrides.get(&chart.part_path) {
                Some(bytes) => bytes.clone(),
                None => read_zip_part(&mut source, &chart.part_path)?.ok_or_else(|| {
                    ArtifactError::new("xlsx_read_error", "edited chart part is missing")
                })?,
            };
            let xml = String::from_utf8(xml)
                .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
            part_overrides.insert(
                chart.part_path.clone(),
                xlsx_chart_patch::patch_chart_series(&xml, &edit.sheet_name, series)?.into_bytes(),
            );
        }
        if let Some(position) = &edit.position {
            let drawing_xml = match part_overrides.get(&relationship.part_path) {
                Some(bytes) => bytes.clone(),
                None => read_zip_part(&mut source, &relationship.part_path)?.ok_or_else(|| {
                    ArtifactError::new("xlsx_read_error", "edited drawing part is missing")
                })?,
            };
            let drawing_xml = String::from_utf8(drawing_xml)
                .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
            part_overrides.insert(
                relationship.part_path.clone(),
                patch_drawing_position(&drawing_xml, &chart.relationship_id, position)?
                    .into_bytes(),
            );
        }
    }

    let source_content_types =
        read_zip_part(&mut source, "[Content_Types].xml")?.unwrap_or_default();
    let output_content_types =
        read_zip_part(&mut output, "[Content_Types].xml")?.unwrap_or_default();
    let source_content_types = String::from_utf8(source_content_types)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let output_content_types = String::from_utf8(output_content_types)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let content_type_additions =
        content_type_entries(&source_content_types, &output_content_types, &package.parts)?;

    let mut patches = BTreeMap::<String, Vec<u8>>::new();
    for relationship in &package.relationships {
        let sheet_path = format!("xl/worksheets/sheet{}.xml", relationship.sheet_index + 1);
        let sheet_xml = read_zip_part(&mut output, &sheet_path)?.ok_or_else(|| {
            ArtifactError::new(
                "xlsx_write_error",
                format!("missing generated worksheet {sheet_path}"),
            )
        })?;
        let sheet_xml = String::from_utf8(sheet_xml)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        let relationship_path = format!(
            "xl/worksheets/_rels/sheet{}.xml.rels",
            relationship.sheet_index + 1
        );
        let existing_relationships =
            read_zip_part(&mut output, &relationship_path)?.unwrap_or_default();
        let existing_relationships = String::from_utf8(existing_relationships)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        let (updated_relationships, relationship_id) =
            add_drawing_relationship(&existing_relationships, relationship)?;
        let updated_sheet = add_sheet_drawing(&sheet_xml, &relationship_id)?;
        patches.insert(sheet_path, updated_sheet.into_bytes());
        patches.insert(relationship_path, updated_relationships.into_bytes());
    }
    let updated_content_types = add_content_types(&output_content_types, &content_type_additions)?;
    patches.insert(
        "[Content_Types].xml".to_owned(),
        updated_content_types.into_bytes(),
    );

    let output_names = (0..output.len())
        .filter_map(|index| {
            output
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .collect::<BTreeSet<_>>();
    if let Some(collision) = package
        .parts
        .iter()
        .find(|part| output_names.contains(*part))
    {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            format!(
                "cannot preserve imported drawing part because output already contains {collision}"
            ),
        ));
    }

    let temp_path = Path::new(output_path).with_extension("xlsx-preserved.tmp");
    let temp_file = fs::File::create(&temp_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    let mut writer = zip::ZipWriter::new(temp_file);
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
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    for (name, bytes) in patches {
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    for part_path in &package.parts {
        let Some(bytes) = part_overrides
            .get(part_path)
            .cloned()
            .or(read_zip_part(&mut source, part_path)?)
        else {
            return Err(ArtifactError::new(
                "xlsx_read_error",
                format!("missing imported drawing part {part_path}"),
            ));
        };
        writer
            .start_file(part_path, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    #[cfg(windows)]
    {
        fs::copy(&temp_path, output_path)
            .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
        fs::remove_file(&temp_path)
            .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    }
    #[cfg(not(windows))]
    fs::rename(&temp_path, output_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    Ok(package.parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn relationship() -> DrawingRelationship {
        DrawingRelationship {
            sheet_index: 0,
            relation_type:
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing".into(),
            target: "../drawings/drawing1.xml".into(),
            part_path: "xl/drawings/drawing1.xml".into(),
            charts: Vec::new(),
        }
    }

    #[test]
    fn drawing_relationship_and_worksheet_marker_additions_preserve_package_order() {
        let (relationships, id) = add_drawing_relationship("", &relationship()).unwrap();
        assert_eq!(id, "rIdRuxexDrawing1");
        assert!(relationships.contains("Target=\"../drawings/drawing1.xml\""));
        let (updated, next_id) = add_drawing_relationship(
            "<Relationships><Relationship Id=\"rIdRuxexDrawing1\"/></Relationships>",
            &relationship(),
        )
        .unwrap();
        assert_eq!(next_id, "rIdRuxexDrawing2");
        assert!(updated.contains("Id=\"rIdRuxexDrawing2\""));
        assert!(add_drawing_relationship("<Relationships>", &relationship()).is_err());

        let worksheet = "<worksheet><sheetData/><extLst/></worksheet>";
        let updated = add_sheet_drawing(worksheet, "rId9").unwrap();
        assert!(updated.find("<drawing").unwrap() < updated.find("<extLst").unwrap());
        assert!(
            add_sheet_drawing("<worksheet><drawing r:id=\"old\"/></worksheet>", "rId2").is_err()
        );
        assert!(add_sheet_drawing("<worksheet/>", "rId2").is_err());
    }

    #[test]
    fn preserved_drawing_content_types_copy_overrides_and_compatible_defaults_only() {
        let parts = [
            "xl/drawings/drawing1.xml",
            "xl/charts/chart1.xml",
            "xl/media/image1.png",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
        let source = "<Types><Override PartName=\"/xl/drawings/drawing1.xml\" ContentType=\"drawing\"/><Override PartName=\"/xl/charts/chart1.xml\" ContentType=\"chart\"/><Default Extension=\"PNG\" ContentType=\"image/png\"/></Types>";
        let output = "<Types><Override PartName=\"/xl/drawings/drawing1.xml\" ContentType=\"drawing\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/></Types>";
        let entries = content_type_entries(source, output, &parts).unwrap();
        assert_eq!(entries.len(), 2);
        assert!(
            entries
                .iter()
                .any(|entry| entry.contains("/xl/charts/chart1.xml"))
        );
        assert!(
            entries
                .iter()
                .any(|entry| entry.contains("Extension=\"png\""))
        );
        let updated = add_content_types(output, &entries).unwrap();
        assert!(
            updated
                .find("<Override PartName=\"/xl/charts/chart1.xml\"")
                .unwrap()
                < updated.find("</Types>").unwrap()
        );
        assert_eq!(add_content_types(output, &[]).unwrap(), output);
        assert!(add_content_types("<Types/>", &["<Default/>".into()]).is_err());
        assert!(
            content_type_entries(
                source,
                "<Types><Default Extension=\"png\" ContentType=\"wrong\"/></Types>",
                &parts
            )
            .is_err()
        );
        assert!(
            content_type_entries("<Types/>", output, &["xl/media/no-extension".into()].into())
                .is_err()
        );
        assert!(
            content_type_entries("<Types/>", output, &["xl/media/unknown.bin".into()].into())
                .is_err()
        );
    }

    #[test]
    fn imported_chart_positions_rewrite_cell_markers_and_reject_non_matching_anchors() {
        let chart_anchor = concat!(
            "<xdr:twoCellAnchor>",
            "<xdr:from><xdr:col>0</xdr:col><xdr:colOff>9525</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from>",
            "<xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>",
            "<xdr:graphicFrame><c:chart r:id=\"chartRel\"/></xdr:graphicFrame></xdr:twoCellAnchor>"
        );
        let other_anchor = "<xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><c:chart r:id=\"otherRel\"/></xdr:graphicFrame></xdr:twoCellAnchor>";
        let xml = format!("<xdr:wsDr>{chart_anchor}{other_anchor}</xdr:wsDr>");
        let updated = patch_drawing_position(&xml, "chartRel", "C4:F10").unwrap();
        assert!(updated.contains("<xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>3</xdr:row><xdr:rowOff>0</xdr:rowOff>"));
        assert!(updated.contains("<xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>10</xdr:row><xdr:rowOff>0</xdr:rowOff>"));
        assert!(updated.contains("<xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff>"));
        assert!(patch_drawing_position(&xml, "missing", "A1").is_err());
        assert!(patch_drawing_position(&xml, "chartRel", "A0").is_err());
        let missing_marker = "<xdr:twoCellAnchor><xdr:from/><xdr:to/><c:chart r:id=\"chartRel\"/></xdr:twoCellAnchor>";
        assert!(patch_drawing_position(missing_marker, "chartRel", "A1").is_err());
    }
}
