use base64::Engine;
use serde_json::{Value, json};
use std::collections::HashMap;

use super::super::{read_ooxml_binary_part, read_ooxml_part};
use super::xml::ordered_ooxml_blocks;
use crate::ooxml;

pub(super) fn presentation_slide_images<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    slide_part: &str,
    slide_xml: &str,
) -> Vec<(usize, Value)> {
    let Some(file_name) = std::path::Path::new(slide_part)
        .file_name()
        .and_then(|value| value.to_str())
    else {
        return Vec::new();
    };
    let parent = std::path::Path::new(slide_part)
        .parent()
        .and_then(|value| value.to_str())
        .unwrap_or("ppt/slides");
    let relationships_part = format!("{parent}/_rels/{file_name}.rels");
    let Ok(relationships_xml) = read_ooxml_part(archive, &relationships_part) else {
        return Vec::new();
    };
    let relationships = ooxml::elements(&relationships_xml, "Relationship")
        .into_iter()
        .filter_map(|attributes| {
            Some((
                attributes.get("Id")?.clone(),
                (
                    attributes.get("Target")?.clone(),
                    attributes.get("TargetMode").cloned().unwrap_or_default(),
                ),
            ))
        })
        .collect::<HashMap<_, _>>();
    ordered_ooxml_blocks(slide_xml, "p:pic")
        .into_iter()
        .filter_map(|(offset, picture)| {
            let blip_attributes = ooxml::elements(&picture, "a:blip");
            let relationship_id = blip_attributes
                .first()
                .and_then(|attributes| attributes.get("r:embed"))?
                .clone();
            let (target, _) = relationships.get(&relationship_id)?;
            let media_part = ooxml::normalize_target(target, parent);
            let extension = std::path::Path::new(&media_part)
                .extension()
                .and_then(|value| value.to_str())?
                .to_ascii_lowercase();
            let mime = match extension.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "gif" => "image/gif",
                "bmp" => "image/bmp",
                "svg" => "image/svg+xml",
                _ => return None,
            };
            let bytes = read_ooxml_binary_part(archive, &media_part).ok()?;
            let data = base64::engine::general_purpose::STANDARD.encode(bytes);
            let mut options = serde_json::Map::new();
            let transform = ooxml::elements(&picture, "a:off").into_iter().next();
            let extent = ooxml::elements(&picture, "a:ext")
                .into_iter()
                .find(|attributes| attributes.contains_key("cx") && attributes.contains_key("cy"));
            if let Some(attributes) = transform {
                for (source, target) in [("x", "x"), ("y", "y")] {
                    if let Some(value) = attributes.get(source).and_then(|value| value.parse::<f64>().ok()) {
                        options.insert(target.into(), json!(value / 9525.0));
                    }
                }
            }
            if let Some(attributes) = ooxml::elements(&picture, "a:xfrm").first() {
                if let Some(value) = attributes.get("rot").and_then(|value| value.parse::<f64>().ok()) {
                    options.insert("rotation".into(), json!(value / 60_000.0));
                }
                if attributes.get("flipH").is_some_and(|value| value == "1" || value == "true") {
                    options.insert("flipHorizontal".into(), json!(true));
                }
                if attributes.get("flipV").is_some_and(|value| value == "1" || value == "true") {
                    options.insert("flipVertical".into(), json!(true));
                }
            }
            if let Some(attributes) = ooxml::elements(&picture, "a:prstGeom").first() {
                if let Some(value) = attributes.get("prst") {
                    options.insert("geometry".into(), json!(value));
                }
            }
            if let Some(attributes) = extent {
                for (source, target) in [("cx", "w"), ("cy", "h")] {
                    if let Some(value) = attributes.get(source).and_then(|value| value.parse::<f64>().ok()) {
                        options.insert(target.into(), json!(value / 9525.0));
                    }
                }
            }
            if let Some(adjustment) = ooxml::elements(&picture, "a:gd")
                .first()
                .and_then(|attributes| attributes.get("fmla"))
                .and_then(|formula| formula.strip_prefix("val "))
                .and_then(|value| value.parse::<f64>().ok())
            {
                let min_dimension = options.get("w").and_then(Value::as_f64)
                    .zip(options.get("h").and_then(Value::as_f64))
                    .map(|(width, height)| width.min(height));
                if let Some(min_dimension) = min_dimension {
                    options.insert("borderRadius".into(), json!(adjustment / 100_000.0 * min_dimension));
                }
            }
            if let Some(crop) = ooxml::elements(&picture, "a:srcRect").first() {
                let mut edges = serde_json::Map::new();
                for (source, target) in [("l", "left"), ("t", "top"), ("r", "right"), ("b", "bottom")] {
                    if let Some(value) = crop.get(source).and_then(|value| value.parse::<f64>().ok()) {
                        edges.insert(target.into(), json!(value / 100_000.0));
                    }
                }
                if !edges.is_empty() {
                    options.insert("crop".into(), json!(edges));
                }
            }
            let alt_text = ooxml::elements(&picture, "p:cNvPr")
                .first()
                .and_then(|attributes| attributes.get("descr"))
                .cloned()
                .unwrap_or_default();
            let hyperlink = ooxml::elements(&picture, "a:hlinkClick")
                .first()
                .and_then(|attributes| attributes.get("r:id"))
                .and_then(|id| relationships.get(id))
                .filter(|(_, target_mode)| target_mode == "External")
                .map(|(uri, _)| json!({"uri":ooxml::decode_entities(uri),"isExternal":true}));
            Some((
                offset,
                json!({"kind":"image","src":format!("data:{mime};base64,{data}"),"altText":alt_text,"hyperlink":hyperlink,"options":options}),
            ))
        })
        .collect()
}

pub(super) fn presentation_fill_image_sources<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    slide_part: &str,
    slide_xml: &str,
    relationships: &HashMap<String, (String, String)>,
) -> HashMap<String, String> {
    let parent = std::path::Path::new(slide_part)
        .parent()
        .and_then(|value| value.to_str())
        .unwrap_or("ppt/slides");
    ordered_ooxml_blocks(slide_xml, "p:sp")
        .into_iter()
        .filter_map(|(_, shape)| {
            let relationship_id = ooxml::blocks(&shape, "a:blipFill")
                .first()
                .and_then(|fill| ooxml::elements(fill, "a:blip").into_iter().next())
                .and_then(|attributes| attributes.get("r:embed").cloned())?;
            let (target, target_mode) = relationships.get(&relationship_id)?;
            if target_mode == "External" {
                return None;
            }
            let media_part = ooxml::normalize_target(target, parent);
            let extension = std::path::Path::new(&media_part)
                .extension()?
                .to_str()?
                .to_ascii_lowercase();
            let mime = match extension.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "gif" => "image/gif",
                "bmp" => "image/bmp",
                "svg" => "image/svg+xml",
                _ => return None,
            };
            let bytes = read_ooxml_binary_part(archive, &media_part).ok()?;
            let src = format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            );
            Some((relationship_id, src))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn archive(entries: &[(&str, &[u8])]) -> zip::ZipArchive<Cursor<Vec<u8>>> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, contents) in entries {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut writer, contents).unwrap();
        }
        zip::ZipArchive::new(writer.finish().unwrap()).unwrap()
    }

    #[test]
    fn imported_picture_preserves_geometry_crop_alt_text_and_external_link() {
        let relationship = br#"<Relationships><Relationship Id="image" Type="image" Target="../media/photo.JPEG"/><Relationship Id="link" Type="hyperlink" Target="https://example.com/review?a=1&amp;b=2" TargetMode="External"/></Relationships>"#;
        let image_bytes = b"jpeg fixture bytes";
        let mut zip = archive(&[
            ("ppt/slides/_rels/slide1.xml.rels", relationship),
            ("ppt/media/photo.JPEG", image_bytes),
        ]);
        let slide = r#"<p:sld><p:pic><p:nvPicPr><p:cNvPr id="2" name="Photo" descr="Customer screenshot"><a:hlinkClick r:id="link"/></p:cNvPr></p:nvPicPr><p:blipFill><a:blip r:embed="image"/><a:srcRect l="10000" t="20000" r="30000" b="40000"/></p:blipFill><p:spPr><a:xfrm rot="90000" flipH="1" flipV="true"><a:off x="9525" y="19050"/><a:ext cx="95250" cy="47625"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd fmla="val 25000"/></a:avLst></a:prstGeom></p:spPr></p:pic></p:sld>"#;

        let images = presentation_slide_images(&mut zip, "ppt/slides/slide1.xml", slide);
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].1["kind"], "image");
        assert_eq!(images[0].1["altText"], "Customer screenshot");
        assert_eq!(
            images[0].1["hyperlink"]["uri"],
            "https://example.com/review?a=1&b=2"
        );
        assert_eq!(
            images[0].1["src"],
            format!(
                "data:image/jpeg;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(image_bytes)
            )
        );
        assert_eq!(images[0].1["options"]["x"], 1.0);
        assert_eq!(images[0].1["options"]["y"], 2.0);
        assert_eq!(images[0].1["options"]["w"], 10.0);
        assert_eq!(images[0].1["options"]["h"], 5.0);
        assert_eq!(images[0].1["options"]["rotation"], 1.5);
        assert_eq!(images[0].1["options"]["flipHorizontal"], true);
        assert_eq!(images[0].1["options"]["flipVertical"], true);
        assert_eq!(images[0].1["options"]["geometry"], "roundRect");
        assert_eq!(images[0].1["options"]["borderRadius"], 1.25);
        assert_eq!(
            images[0].1["options"]["crop"],
            json!({"left":0.1,"top":0.2,"right":0.3,"bottom":0.4})
        );
    }

    #[test]
    fn picture_import_skips_unreadable_relationships_and_fill_imports_only_embedded_images() {
        let relationships_xml = br#"<Relationships><Relationship Id="local" Target="../media/fill.png"/><Relationship Id="remote" Target="https://example.com/fill.png" TargetMode="External"/><Relationship Id="unknown" Target="../media/fill.webp"/></Relationships>"#;
        let image_bytes = b"png fixture bytes";
        let mut zip = archive(&[
            ("ppt/slides/_rels/slide2.xml.rels", relationships_xml),
            ("ppt/media/fill.png", image_bytes),
        ]);
        let slide = r#"<p:sld><p:pic><p:blipFill><a:blip r:embed="missing"/></p:blipFill></p:pic><p:pic><p:blipFill><a:blip r:embed="unknown"/></p:blipFill></p:pic><p:sp><p:spPr><a:blipFill><a:blip r:embed="local"/></a:blipFill></p:spPr></p:sp><p:sp><p:spPr><a:blipFill><a:blip r:embed="remote"/></a:blipFill></p:spPr></p:sp></p:sld>"#;
        let relationships = HashMap::from([
            (
                "local".to_owned(),
                ("../media/fill.png".to_owned(), String::new()),
            ),
            (
                "remote".to_owned(),
                (
                    "https://example.com/fill.png".to_owned(),
                    "External".to_owned(),
                ),
            ),
            (
                "unknown".to_owned(),
                ("../media/fill.webp".to_owned(), String::new()),
            ),
        ]);

        assert!(presentation_slide_images(&mut zip, "ppt/slides/slide2.xml", slide).is_empty());
        let fills = presentation_fill_image_sources(
            &mut zip,
            "ppt/slides/slide2.xml",
            slide,
            &relationships,
        );
        assert_eq!(fills.len(), 1);
        assert_eq!(
            fills["local"],
            format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(image_bytes)
            )
        );
        assert!(presentation_slide_images(&mut zip, "ppt/slides/missing.xml", slide).is_empty());
    }
}
