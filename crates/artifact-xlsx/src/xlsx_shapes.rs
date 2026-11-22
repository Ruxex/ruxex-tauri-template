use super::*;

fn drawing_for_sheet(
    parts: &BTreeMap<String, Vec<u8>>,
    sheet_index: usize,
) -> Result<String, ArtifactError> {
    let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let sheet = String::from_utf8_lossy(parts.get(&sheet_path).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("worksheet part is missing: {sheet_path}"),
        )
    })?);
    let Some(drawing_tag_start) = sheet
        .find("<drawing ")
        .or_else(|| sheet.find("<x:drawing "))
    else {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            format!("worksheet has no drawing reference: {sheet_path}"),
        ));
    };
    let drawing_tag_end = sheet[drawing_tag_start..]
        .find('>')
        .map(|offset| drawing_tag_start + offset + 1)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "worksheet drawing reference is malformed",
            )
        })?;
    let tag = &sheet[drawing_tag_start..drawing_tag_end];
    let rel_id = tag
        .split("r:id=\"")
        .nth(1)
        .and_then(|tail| tail.split('"').next())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "worksheet drawing relationship id is missing",
            )
        })?;
    let rels_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
    let rels = String::from_utf8_lossy(parts.get(&rels_path).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("worksheet relationship part is missing: {rels_path}"),
        )
    })?);
    let relationship = rels
        .split("<Relationship ")
        .find(|entry| entry.contains(&format!("Id=\"{rel_id}\"")))
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "worksheet drawing relationship is missing",
            )
        })?;
    let target = relationship
        .split("Target=\"")
        .nth(1)
        .and_then(|tail| tail.split('"').next())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "worksheet drawing target is missing",
            )
        })?;
    Ok(format!("xl/{}", target.trim_start_matches("../")))
}

fn replace_number_tag(xml: &str, tag: &str, value: u32) -> Result<String, ArtifactError> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("shape anchor is missing {tag}"),
        )
    })? + open.len();
    let end = xml[start..]
        .find(&close)
        .map(|offset| start + offset)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("shape anchor has malformed {tag}"),
            )
        })?;
    Ok(format!("{}{}{}", &xml[..start], value, &xml[end..]))
}

fn patch_shape_block(
    block: &str,
    geometry: &str,
    row_offset: u32,
    col_offset: u32,
) -> Result<String, ArtifactError> {
    if geometry == "custom"
        || geometry.is_empty()
        || !geometry
            .chars()
            .all(|character| character.is_ascii_alphanumeric())
    {
        return Err(ArtifactError::new(
            "invalid_shape",
            format!("unsupported shape geometry: {geometry}"),
        ));
    }
    let mut patched = block.to_owned();
    let shape_start = patched
        .find("<xdr:sp")
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_package", "shape element is missing"))?;
    let shape_end = patched[shape_start..]
        .find("</xdr:sp>")
        .map(|offset| shape_start + offset + "</xdr:sp>".len())
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "shape element is not closed")
        })?;
    let mut shape = patched[shape_start..shape_end].to_owned();
    if let Some(start) = shape.find("<a:prstGeom ") {
        let end = shape[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_ooxml_package",
                    "shape preset geometry is malformed",
                )
            })?;
        shape.replace_range(start..end, &format!("<a:prstGeom prst=\"{geometry}\">"));
    } else {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "shape preset geometry is missing",
        ));
    }
    patched.replace_range(shape_start..shape_end, &shape);
    let (start, end) = (
        patched.find("<xdr:from>").ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "shape anchor start is missing")
        })?,
        patched.find("</xdr:from>").ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "shape anchor end is missing")
        })? + "</xdr:from>".len(),
    );
    let mut from = patched[start..end].to_owned();
    from = replace_number_tag(&from, "xdr:rowOff", row_offset.saturating_mul(9_525))?;
    from = replace_number_tag(&from, "xdr:colOff", col_offset.saturating_mul(9_525))?;
    patched.replace_range(start..end, &from);
    Ok(patched)
}

fn patch_drawing(xml: &str, shapes: &[(String, u32, u32)]) -> Result<String, ArtifactError> {
    let mut result = String::with_capacity(xml.len());
    let mut cursor = 0;
    let mut index = 0;
    while let Some(offset) = xml[cursor..]
        .find("<xdr:twoCellAnchor>")
        .or_else(|| xml[cursor..].find("<xdr:oneCellAnchor>"))
    {
        let start = cursor + offset;
        let two_cell = xml[start..].starts_with("<xdr:twoCellAnchor>");
        let closing = if two_cell {
            "</xdr:twoCellAnchor>"
        } else {
            "</xdr:oneCellAnchor>"
        };
        let end = xml[start..]
            .find(closing)
            .map(|offset| start + offset + closing.len())
            .ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_package", "drawing anchor is not closed")
            })?;
        if !xml[start..end].contains("<xdr:sp") {
            result.push_str(&xml[cursor..end]);
            cursor = end;
            continue;
        }
        result.push_str(&xml[cursor..start]);
        let shape = shapes.get(index).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "drawing contains more shapes than expected",
            )
        })?;
        result.push_str(&patch_shape_block(
            &xml[start..end],
            &shape.0,
            shape.1,
            shape.2,
        )?);
        cursor = end;
        index += 1;
    }
    if index != shapes.len() {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "not all authored shapes were found in the drawing",
        ));
    }
    result.push_str(&xml[cursor..]);
    Ok(result)
}

pub(super) fn patch_geometries(
    output_path: &str,
    edits: &[(usize, Vec<(String, u32, u32)>)],
) -> Result<(), ArtifactError> {
    let source = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(source)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut parts = BTreeMap::<String, Vec<u8>>::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        parts.insert(entry.name().to_owned(), bytes);
    }
    for (sheet_index, shapes) in edits {
        let drawing_path = drawing_for_sheet(&parts, *sheet_index)?;
        let drawing = parts.get_mut(&drawing_path).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("drawing part is missing: {drawing_path}"),
            )
        })?;
        let xml = String::from_utf8(std::mem::take(drawing))
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        *drawing = patch_drawing(&xml, shapes)?.into_bytes();
    }
    let temporary_path = format!("{output_path}.shapes.tmp");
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
    let backup_path = format!("{output_path}.shapes.original");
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
