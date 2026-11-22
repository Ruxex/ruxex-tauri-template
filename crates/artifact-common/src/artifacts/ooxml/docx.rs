use serde_json::{Value, json};

use super::read_ooxml_part;
use crate::{ArtifactError, ooxml};

pub(super) fn read_docx<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    format: &str,
    validation: &Value,
) -> Result<Value, ArtifactError> {
    let xml = read_ooxml_part(archive, "word/document.xml")?;
    let items = docx_items(&xml);
    let mut diagnostics = Vec::new();
    if xml.contains("w:drawing") || xml.contains("a:blip") {
        diagnostics.push(json!({
            "code": "unsupported_images",
            "message": "document images are preserved as diagnostics and are not editable yet",
        }));
    }
    if xml.contains("w:hyperlink") || xml.contains("w:fldSimple") {
        diagnostics.push(json!({
            "code": "unsupported_fields",
            "message": "hyperlinks and fields are not editable yet",
        }));
    }
    let mut header_footer_count = 0;
    for index in 0..archive.len() {
        if archive.by_index(index).ok().is_some_and(|entry| {
            entry.name().starts_with("word/header") || entry.name().starts_with("word/footer")
        }) {
            header_footer_count += 1;
        }
    }
    if header_footer_count > 0 {
        diagnostics.push(json!({
            "code": "unsupported_headers_footers",
            "message": "headers and footers are readable only as loss diagnostics",
            "count": header_footer_count,
        }));
    }
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": format,
        "parts": validation["parts"].clone(),
        "items": items,
        "diagnostics": diagnostics,
    }))
}

fn docx_items(xml: &str) -> Vec<Value> {
    let mut items = Vec::new();
    let tables = ooxml::blocks(xml, "w:tbl");
    for paragraph in ooxml::blocks(xml, "w:p") {
        if tables.iter().any(|table| table.contains(&paragraph)) {
            continue;
        }
        let text = ooxml::text_values(&paragraph, "w:t").join("");
        if text.trim().is_empty() {
            continue;
        }
        let style = ooxml::attribute_values(&paragraph, "w:pStyle", "w:val")
            .first()
            .cloned();
        let item = if let Some(style) = style
            .as_deref()
            .filter(|style| style.starts_with("Heading"))
        {
            let level = style
                .trim_start_matches("Heading")
                .parse::<u8>()
                .unwrap_or(1);
            json!({"kind": "heading", "text": text, "level": level})
        } else {
            json!({"kind": "paragraph", "text": text})
        };
        items.push(item);
    }
    for table in tables {
        let rows = ooxml::blocks(&table, "w:tr")
            .into_iter()
            .map(|row| {
                ooxml::blocks(&row, "w:tc")
                    .into_iter()
                    .map(|cell| ooxml::text_values(&cell, "w:t").join(""))
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        if !rows.is_empty() {
            items.push(json!({"kind": "table", "rows": rows}));
        }
    }
    items
}
