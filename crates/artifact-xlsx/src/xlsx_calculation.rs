use super::*;

fn set_iteration_calc_pr(xml: &str, iteration: &IterationInput) -> Result<String, ArtifactError> {
    let mut attributes = ooxml::elements(xml, "calcPr")
        .into_iter()
        .next()
        .unwrap_or_default();
    attributes.insert(
        "iterate".to_owned(),
        if iteration.enabled { "1" } else { "0" }.to_owned(),
    );
    attributes.insert(
        "iterateCount".to_owned(),
        iteration.max_iterations.to_string(),
    );
    attributes.insert("iterateDelta".to_owned(), iteration.max_change.to_string());
    let mut tag = String::from("<calcPr");
    for (name, value) in attributes {
        tag.push_str(&format!(" {name}=\"{value}\""));
    }
    tag.push_str("/>");
    if let Some(start) = xml.find("<calcPr") {
        let end = xml[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_ooxml_package",
                    "workbook calculation settings are malformed",
                )
            })?;
        let mut patched = String::with_capacity(xml.len() + tag.len());
        patched.push_str(&xml[..start]);
        patched.push_str(&tag);
        patched.push_str(&xml[end..]);
        return Ok(patched);
    }
    let insertion = xml
        .find("<extLst")
        .or_else(|| xml.rfind("</workbook>"))
        .ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "workbook root element is missing")
        })?;
    let mut patched = String::with_capacity(xml.len() + tag.len());
    patched.push_str(&xml[..insertion]);
    patched.push_str(&tag);
    patched.push_str(&xml[insertion..]);
    Ok(patched)
}

fn set_workbook_date_system(xml: &str, uses_1904_epoch: bool) -> Result<String, ArtifactError> {
    let property_start = xml.find("<workbookPr");
    let mut attributes = ooxml::elements(xml, "workbookPr")
        .into_iter()
        .next()
        .unwrap_or_default();
    if uses_1904_epoch {
        attributes.insert("date1904".to_owned(), "1".to_owned());
    } else {
        attributes.remove("date1904");
    }
    if property_start.is_none() && attributes.is_empty() {
        return Ok(xml.to_owned());
    }

    let mut attributes = attributes.into_iter().collect::<Vec<_>>();
    attributes.sort_unstable_by(|left, right| left.0.cmp(&right.0));
    let mut property = String::from("<workbookPr");
    for (name, value) in attributes {
        property.push_str(&format!(" {name}=\"{value}\""));
    }
    property.push_str("/>");

    if let Some(start) = property_start {
        let end = xml[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_ooxml_package",
                    "workbook properties are malformed",
                )
            })?;
        let mut patched = String::with_capacity(xml.len() + property.len());
        patched.push_str(&xml[..start]);
        patched.push_str(&property);
        patched.push_str(&xml[end..]);
        return Ok(patched);
    }

    let insertion = xml
        .find("<bookViews")
        .or_else(|| xml.find("<sheets"))
        .or_else(|| xml.find("<definedNames"))
        .or_else(|| xml.find("<calcPr"))
        .or_else(|| xml.find("<extLst"))
        .or_else(|| xml.rfind("</workbook>"))
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "workbook root element is missing",
            )
        })?;
    let mut patched = String::with_capacity(xml.len() + property.len());
    patched.push_str(&xml[..insertion]);
    patched.push_str(&property);
    patched.push_str(&xml[insertion..]);
    Ok(patched)
}

pub(super) fn patch_workbook_iteration(
    output_path: &str,
    iteration: &IterationInput,
    uses_1904_epoch: bool,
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
    let workbook_xml =
        String::from_utf8(parts.get("xl/workbook.xml").cloned().ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "workbook XML is missing")
        })?)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let workbook_xml = set_workbook_date_system(&workbook_xml, uses_1904_epoch)?;
    parts.insert(
        "xl/workbook.xml".to_owned(),
        set_iteration_calc_pr(&workbook_xml, iteration)?.into_bytes(),
    );

    let temporary_path = format!("{output_path}.iteration.tmp");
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
    let backup_path = format!("{output_path}.iteration.original");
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
