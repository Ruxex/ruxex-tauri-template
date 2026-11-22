use super::*;

fn group_contains_target(group: &str, target: CellRange) -> bool {
    let Some(start) = group.find("<xm:sqref>") else {
        return false;
    };
    let start = start + "<xm:sqref>".len();
    let Some(relative_end) = group[start..].find("</xm:sqref>") else {
        return false;
    };
    let sqref = &group[start..start + relative_end];
    let Ok(address) = super::parse_a1_range(sqref) else {
        return false;
    };
    address.first_row >= target.first_row
        && address.last_row <= target.last_row
        && address.first_col >= target.first_col
        && address.last_col <= target.last_col
}

fn replace_sparkline_axis_color(
    xml: &str,
    target: CellRange,
    color: &str,
) -> Result<(String, usize), ArtifactError> {
    let mut output = String::with_capacity(xml.len());
    let mut cursor = 0;
    let mut replacements = 0;
    while let Some(offset) = xml[cursor..].find("<x14:sparklineGroup") {
        let start = cursor + offset;
        let Some(open_end) = xml[start..].find('>').map(|offset| start + offset + 1) else {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "sparkline group is malformed",
            ));
        };
        let Some(close_offset) = xml[open_end..]
            .find("</x14:sparklineGroup>")
            .map(|offset| open_end + offset)
        else {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                "sparkline group has no closing tag",
            ));
        };
        let close_end = close_offset + "</x14:sparklineGroup>".len();
        if group_contains_target(&xml[start..close_end], target) {
            let group = &xml[start..close_end];
            let Some(color_start) = group.find("<x14:colorAxis") else {
                return Err(ArtifactError::new(
                    "invalid_ooxml_package",
                    "sparkline axis color element is missing",
                ));
            };
            let Some(color_end) = group[color_start..]
                .find("/>")
                .map(|offset| color_start + offset + 2)
            else {
                return Err(ArtifactError::new(
                    "invalid_ooxml_package",
                    "sparkline axis color element is malformed",
                ));
            };
            output.push_str(&xml[cursor..start + color_start]);
            output.push_str(&format!("<x14:colorAxis rgb=\"{color}\"/>"));
            output.push_str(&xml[start + color_end..close_end]);
            replacements += 1;
        } else {
            output.push_str(&xml[cursor..close_end]);
        }
        cursor = close_end;
    }
    output.push_str(&xml[cursor..]);
    Ok((output, replacements))
}

pub(super) fn patch_axis_colors(
    output_path: &str,
    edits: &[(usize, String, String)],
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

    for (sheet_index, target_range, color) in edits {
        let target = super::parse_a1_range(target_range)?;
        let color = color
            .strip_prefix('#')
            .unwrap_or(color)
            .to_ascii_uppercase();
        let color = format!("FF{color}");
        let part_name = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
        let part = parts.get_mut(&part_name).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("worksheet part is missing: {part_name}"),
            )
        })?;
        let xml = String::from_utf8(std::mem::take(part))
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let (xml, replacements) = replace_sparkline_axis_color(&xml, target, &color)?;
        if replacements == 0 {
            return Err(ArtifactError::new(
                "invalid_ooxml_package",
                format!("no sparkline matched target range {target_range}"),
            ));
        }
        *part = xml.into_bytes();
    }

    let temporary_path = format!("{output_path}.sparklines.tmp");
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
    let backup_path = format!("{output_path}.sparklines.original");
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
