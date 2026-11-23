use super::*;
use std::io::Read;

fn escape_xml_text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn defined_name_tag(sheet_name: &str, range: &str) -> String {
    let quoted_sheet = format!("'{}'", sheet_name.replace('\'', "''"));
    format!(
        "<definedName name=\"_xlnm.Print_Area\" localSheetId=\"0\">{}!{}</definedName>",
        escape_xml_text(&quoted_sheet),
        range
    )
}

fn add_print_area(xml: &str, sheet_name: &str, range: &str) -> Result<String, ArtifactError> {
    let plain_range = range.replace('$', "");
    if !range
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '$' | ':'))
    {
        return Err(ArtifactError::new(
            "invalid_render_options",
            "render print area contains invalid characters",
        ));
    }
    parse_a1_range(&plain_range).map_err(|error| {
        ArtifactError::new("invalid_render_options", error.message)
    })?;
    let tag = defined_name_tag(sheet_name, range);
    if xml.contains("name=\"_xlnm.Print_Area\"") {
        return Err(ArtifactError::new(
            "invalid_render_options",
            "temporary render workbook already contains a print area",
        ));
    }

    if let Some(end) = xml.find("</definedNames>") {
        let mut patched = xml.to_owned();
        patched.insert_str(end, &tag);
        return Ok(patched);
    }
    let insertion = xml
        .find("<calcPr")
        .or_else(|| xml.find("<extLst"))
        .or_else(|| xml.rfind("</workbook>"))
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "workbook root element is missing",
            )
        })?;
    let block = format!("<definedNames>{tag}</definedNames>");
    let mut patched = xml.to_owned();
    patched.insert_str(insertion, &block);
    Ok(patched)
}

pub(super) fn patch_render_print_area(
    output_path: &str,
    sheet_name: &str,
    range: &str,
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
    let workbook_xml = String::from_utf8(
        parts
            .get("xl/workbook.xml")
            .cloned()
            .ok_or_else(|| ArtifactError::new("invalid_ooxml_package", "workbook XML is missing"))?,
    )
    .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    parts.insert(
        "xl/workbook.xml".to_owned(),
        add_print_area(&workbook_xml, sheet_name, range)?.into_bytes(),
    );

    let temporary_path = format!("{output_path}.render.tmp");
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
    let backup_path = format!("{output_path}.render.original");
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
