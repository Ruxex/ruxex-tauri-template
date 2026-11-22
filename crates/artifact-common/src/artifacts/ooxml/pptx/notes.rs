use super::super::read_ooxml_part;
use crate::ooxml;

pub(super) fn presentation_slide_notes<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    slide_part: &str,
) -> String {
    let Some(file_name) = std::path::Path::new(slide_part)
        .file_name()
        .and_then(|value| value.to_str())
    else {
        return String::new();
    };
    let relationships_part = format!("ppt/slides/_rels/{file_name}.rels");
    let Ok(relationships_xml) = read_ooxml_part(archive, &relationships_part) else {
        return String::new();
    };
    let notes_target = ooxml::elements(&relationships_xml, "Relationship")
        .into_iter()
        .find(|attributes| {
            attributes
                .get("Type")
                .is_some_and(|value| value.ends_with("/notesSlide"))
        })
        .and_then(|attributes| attributes.get("Target").cloned())
        .map(|target| ooxml::normalize_target(&target, "ppt/slides"));
    let Some(notes_target) = notes_target else {
        return String::new();
    };
    let Ok(notes_xml) = read_ooxml_part(archive, &notes_target) else {
        return String::new();
    };
    presentation_notes_text(&notes_xml)
}

fn presentation_notes_text(xml: &str) -> String {
    ooxml::blocks(xml, "p:sp")
        .into_iter()
        .filter(|shape| {
            ooxml::elements(shape, "p:ph")
                .iter()
                .any(|attributes| attributes.get("type").is_some_and(|value| value == "body"))
        })
        .flat_map(|shape| {
            ooxml::blocks(&shape, "a:p")
                .into_iter()
                .map(|paragraph| ooxml::text_values(&paragraph, "a:t").join(""))
                .collect::<Vec<_>>()
        })
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::presentation_notes_text;

    #[test]
    fn presentation_notes_read_only_body_placeholder_text() {
        let xml = r#"<p:notes><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>7</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Source: report.</a:t></a:r></a:p><a:p><a:r><a:t>Check the period.</a:t></a:r></a:p></p:txBody></p:sp></p:notes>"#;
        assert_eq!(
            presentation_notes_text(xml),
            "Source: report.\nCheck the period."
        );
    }
}
