use super::*;

pub(super) type FormulaArrayPatch = (usize, String, String);
pub(super) type ArrayFormulaGroupPatch = (
    usize,
    String,
    String,
    std::collections::BTreeMap<String, String>,
);

pub(super) fn writer_safe_formula(formula: &str) -> Option<String> {
    let expression = formula.strip_prefix('=')?;
    if !expression.ends_with('}') || !expression.contains('{') {
        return None;
    }
    Some(format!("=({expression})"))
}

fn patch_formula(
    xml: &str,
    cell_reference: &str,
    expression: &str,
) -> Result<String, ArtifactError> {
    let cell_start_tag = format!("<c r=\"{cell_reference}\"");
    let cell_start = xml.find(&cell_start_tag).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("array-constant formula cell is missing: {cell_reference}"),
        )
    })?;
    let cell_end = xml[cell_start..]
        .find("</c>")
        .map(|offset| cell_start + offset + "</c>".len())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("array-constant formula cell is malformed: {cell_reference}"),
            )
        })?;
    let cell = &xml[cell_start..cell_end];
    let formula_start = cell.find("<f").ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("array-constant formula is missing: {cell_reference}"),
        )
    })?;
    let formula_content_start = cell[formula_start..]
        .find('>')
        .map(|offset| formula_start + offset + 1)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("array-constant formula is malformed: {cell_reference}"),
            )
        })?;
    let formula_content_end = cell[formula_content_start..]
        .find("</f>")
        .map(|offset| formula_content_start + offset)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("array-constant formula is not closed: {cell_reference}"),
            )
        })?;
    let escaped_expression = super::xlsx_drawings::escape_xml(expression);
    let mut patched_cell = String::with_capacity(cell.len() + escaped_expression.len());
    patched_cell.push_str(&cell[..formula_content_start]);
    patched_cell.push_str(&escaped_expression);
    patched_cell.push_str(&cell[formula_content_end..]);
    let mut patched_xml =
        String::with_capacity(xml.len() + patched_cell.len().saturating_sub(cell.len()));
    patched_xml.push_str(&xml[..cell_start]);
    patched_xml.push_str(&patched_cell);
    patched_xml.push_str(&xml[cell_end..]);
    Ok(patched_xml)
}

pub(super) fn patch_array_constant_formulas(
    output_path: &str,
    formulas: &[FormulaArrayPatch],
) -> Result<(), ArtifactError> {
    if formulas.is_empty() {
        return Ok(());
    }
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
    for (sheet_index, cell_reference, expression) in formulas {
        let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
        let worksheet = parts.get_mut(&sheet_path).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("worksheet part is missing: {sheet_path}"),
            )
        })?;
        let xml = String::from_utf8(std::mem::take(worksheet))
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        *worksheet = patch_formula(&xml, cell_reference, expression)?.into_bytes();
    }
    let temporary_path = format!("{output_path}.array-formulas.tmp");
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
    let backup_path = format!("{output_path}.array-formulas.original");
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

fn patch_array_formula_group(
    xml: &str,
    cell_reference: &str,
    range: &str,
    attributes: &std::collections::BTreeMap<String, String>,
) -> Result<String, ArtifactError> {
    if attributes.get("t").map(String::as_str) != Some("array")
        || attributes.get("ref").map(String::as_str) != Some(range)
    {
        return Err(ArtifactError::new(
            "invalid_array_formula_metadata",
            format!("invalid array formula attributes at {cell_reference}"),
        ));
    }
    let cell_start_tag = format!("<c r=\"{cell_reference}\"");
    let cell_start = xml.find(&cell_start_tag).ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("array formula cell is missing: {cell_reference}"),
        )
    })?;
    let cell_end = xml[cell_start..]
        .find("</c>")
        .map(|offset| cell_start + offset + "</c>".len())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("array formula cell is malformed: {cell_reference}"),
            )
        })?;
    let cell = &xml[cell_start..cell_end];
    let formula_start = cell.find("<f").ok_or_else(|| {
        ArtifactError::new(
            "invalid_ooxml_package",
            format!("array formula is missing: {cell_reference}"),
        )
    })?;
    let formula_tag_end = cell[formula_start..]
        .find('>')
        .map(|offset| formula_start + offset)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("array formula tag is malformed: {cell_reference}"),
            )
        })?;
    let mut opening_tag = String::from("<f t=\"array\" ref=\"");
    opening_tag.push_str(&super::xlsx_drawings::escape_xml(range).replace('"', "&quot;"));
    opening_tag.push('"');
    for (name, value) in attributes {
        if name == "t" || name == "ref" {
            continue;
        }
        if !name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_')
        {
            return Err(ArtifactError::new(
                "invalid_array_formula_metadata",
                format!("invalid array formula attribute name: {name}"),
            ));
        }
        opening_tag.push(' ');
        opening_tag.push_str(name);
        opening_tag.push_str("=\"");
        opening_tag.push_str(&super::xlsx_drawings::escape_xml(value).replace('"', "&quot;"));
        opening_tag.push('"');
    }
    opening_tag.push('>');
    let mut patched_cell = String::with_capacity(cell.len() + opening_tag.len());
    patched_cell.push_str(&cell[..formula_start]);
    patched_cell.push_str(&opening_tag);
    patched_cell.push_str(&cell[formula_tag_end + 1..]);
    let mut patched_xml =
        String::with_capacity(xml.len() + patched_cell.len().saturating_sub(cell.len()));
    patched_xml.push_str(&xml[..cell_start]);
    patched_xml.push_str(&patched_cell);
    patched_xml.push_str(&xml[cell_end..]);
    Ok(patched_xml)
}

pub(super) fn patch_array_formula_groups(
    output_path: &str,
    formulas: &[ArrayFormulaGroupPatch],
) -> Result<(), ArtifactError> {
    if formulas.is_empty() {
        return Ok(());
    }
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
    for (sheet_index, cell_reference, range, attributes) in formulas {
        let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
        let worksheet = parts.get_mut(&sheet_path).ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                format!("worksheet part is missing: {sheet_path}"),
            )
        })?;
        let xml = String::from_utf8(std::mem::take(worksheet))
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        *worksheet =
            patch_array_formula_group(&xml, cell_reference, range, attributes)?.into_bytes();
    }
    let temporary_path = format!("{output_path}.array-formula-groups.tmp");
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
    let backup_path = format!("{output_path}.array-formula-groups.original");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn array_formula_helpers_preserve_formula_metadata_and_escape_xml() {
        assert_eq!(
            writer_safe_formula("={1,2,3}"),
            Some("=({1,2,3})".to_owned())
        );
        for formula in ["SUM(A1:A2)", "=SUM(A1:A2)", "={1,2,3"] {
            assert_eq!(writer_safe_formula(formula), None, "{formula}");
        }

        let xml = r#"<worksheet><c r="A1"><f>SUM(A1:A2)</f><v>3</v></c></worksheet>"#;
        let patched = patch_formula(xml, "A1", "SUM({1,2})&3").unwrap();
        assert!(patched.contains("<f>SUM({1,2})&amp;3</f>"));
        assert!(patched.contains("<v>3</v>"));
        assert!(
            patch_formula(xml, "B1", "1")
                .unwrap_err()
                .message
                .contains("cell is missing")
        );
        assert!(
            patch_formula("<c r=\"A1\"><v>1</v></c>", "A1", "1")
                .unwrap_err()
                .message
                .contains("formula is missing")
        );
        assert!(
            patch_formula("<c r=\"A1\"><f>1", "A1", "2")
                .unwrap_err()
                .message
                .contains("cell is malformed")
        );
        assert!(
            patch_formula("<c r=\"A1\"><f>1</c>", "A1", "2")
                .unwrap_err()
                .message
                .contains("not closed")
        );

        let attributes = std::collections::BTreeMap::from([
            ("t".to_owned(), "array".to_owned()),
            ("ref".to_owned(), "A1:A2".to_owned()),
            ("ca".to_owned(), "1".to_owned()),
            ("custom".to_owned(), "A&B".to_owned()),
        ]);
        let group = patch_array_formula_group(xml, "A1", "A1:A2", &attributes).unwrap();
        assert!(group.contains("<f t=\"array\" ref=\"A1:A2\" ca=\"1\" custom=\"A&amp;B\">"));
        let wrong_type = std::collections::BTreeMap::from([
            ("t".to_owned(), "shared".to_owned()),
            ("ref".to_owned(), "A1:A2".to_owned()),
        ]);
        assert!(patch_array_formula_group(xml, "A1", "A1:A2", &wrong_type).is_err());
        assert!(patch_array_formula_group(xml, "A1", "B1:B2", &attributes).is_err());
        let invalid_name = std::collections::BTreeMap::from([
            ("t".to_owned(), "array".to_owned()),
            ("ref".to_owned(), "A1:A2".to_owned()),
            ("custom name".to_owned(), "value".to_owned()),
        ]);
        assert!(
            patch_array_formula_group(xml, "A1", "A1:A2", &invalid_name)
                .unwrap_err()
                .message
                .contains("attribute name")
        );
        assert!(
            patch_array_formula_group(xml, "B1", "A1:A2", &attributes)
                .unwrap_err()
                .message
                .contains("cell is missing")
        );
        assert!(
            patch_array_formula_group("<c r=\"A1\"><v>1</v></c>", "A1", "A1:A2", &attributes)
                .unwrap_err()
                .message
                .contains("formula is missing")
        );
    }
}
