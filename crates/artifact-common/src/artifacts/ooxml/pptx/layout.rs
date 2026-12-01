use serde_json::{Value, json};
use std::collections::HashMap;

use super::super::read_ooxml_part;
use super::media::{presentation_fill_image_sources, presentation_slide_images};
use super::objects::presentation_slide_objects;
use super::presentation_slide_relationships;
use crate::ooxml;

pub(super) fn presentation_imported_layout<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    relationships: &HashMap<String, (String, String)>,
) -> Option<Value> {
    let target = relationships
        .iter()
        .find_map(|(_, (target, target_mode))| {
            if target_mode == "External" || !target.contains("slideLayout") {
                return None;
            }
            Some(if target.starts_with('/') {
                target.trim_start_matches('/').to_owned()
            } else {
                ooxml::normalize_target(target, "ppt/slides")
            })
        })?;
    let layout_xml = read_ooxml_part(archive, &target).ok()?;
    let raw_name = ooxml::elements(&layout_xml, "p:cSld")
        .first()
        .and_then(|attributes| attributes.get("name"))
        .cloned()
        .unwrap_or_default();
    let name = if raw_name == "DEFAULT" || raw_name.trim().is_empty() {
        let index = std::path::Path::new(&target)
            .file_stem()
            .and_then(|value| value.to_str())
            .and_then(|value| value.strip_prefix("slideLayout"))
            .unwrap_or("1");
        format!("Imported Layout {index}")
    } else {
        raw_name
            .strip_prefix("RUXEX_LAYOUT - ")
            .unwrap_or(&raw_name)
            .to_owned()
    };
    let mut master_objects = Vec::new();
    let layout_relationships = presentation_slide_relationships(archive, &target);
    let mut master_info = None;
    if let Some(master_target) = layout_relationships.iter().find_map(|(_, (target, _))| {
        target.contains("slideMaster").then(|| {
            if target.starts_with('/') {
                target.trim_start_matches('/').to_owned()
            } else {
                ooxml::normalize_target(target, "ppt/slideLayouts")
            }
        })
    }) {
        if let Ok(master_xml) = read_ooxml_part(archive, &master_target) {
            let master_relationships = presentation_slide_relationships(archive, &master_target);
            let master_images = presentation_slide_images(archive, &master_target, &master_xml);
            let master_image_count = master_images.len();
            let master_fill_sources = presentation_fill_image_sources(
                archive,
                &master_target,
                &master_xml,
                &master_relationships,
            );
            master_objects.extend(presentation_slide_objects(
                &master_xml,
                master_images,
                &master_relationships,
                &HashMap::new(),
                &master_fill_sources,
            ));
            let master_raw_name = ooxml::elements(&master_xml, "p:cSld")
                .first()
                .and_then(|attributes| attributes.get("name"))
                .cloned()
                .unwrap_or_default();
            let master_name = if master_raw_name.trim().is_empty() {
                std::path::Path::new(&master_target)
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("Imported Master")
                    .to_owned()
            } else {
                master_raw_name
            };
            let mut color_map = serde_json::Map::new();
            if let Some(attributes) = ooxml::elements(&master_xml, "p:clrMap").first() {
                for key in [
                    "bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4",
                    "accent5", "accent6", "hlink", "folHlink",
                ] {
                    if let Some(value) = attributes.get(key) {
                        color_map.insert(key.to_owned(), json!(value));
                    }
                }
            }
            let background = ooxml::blocks(&master_xml, "p:bg")
                .into_iter()
                .next()
                .and_then(|background| {
                    let scheme_color = ooxml::elements(&background, "a:schemeClr")
                        .into_iter()
                        .find_map(|attributes| attributes.get("val").cloned());
                    let rgb_color = ooxml::elements(&background, "a:srgbClr")
                        .into_iter()
                        .find_map(|attributes| attributes.get("val").cloned());
                    scheme_color
                        .map(|value| json!({"ref":value}))
                        .or_else(|| rgb_color.map(|value| json!({"ref":format!("#{value}")})))
                })
                .unwrap_or_else(|| json!({}));
            master_info = Some(json!({
                "id": format!("pptx-master/{master_target}"),
                "name": master_name,
                "colorMap": color_map,
                "background": background,
            }));
            if ooxml::blocks(&master_xml, "p:pic").len() > master_image_count
                || ooxml::blocks(&master_xml, "p:graphicFrame").len() > 0
                || ooxml::blocks(&master_xml, "p:grpSp").len() > 0
            {
                master_objects.push(json!({"kind":"unsupportedMasterContent"}));
            }
        }
    }
    let layout_images = presentation_slide_images(archive, &target, &layout_xml);
    let layout_image_count = layout_images.len();
    let layout_fill_sources =
        presentation_fill_image_sources(archive, &target, &layout_xml, &layout_relationships);
    let mut layout_objects = presentation_slide_objects(
        &layout_xml,
        layout_images,
        &layout_relationships,
        &HashMap::new(),
        &layout_fill_sources,
    );
    if ooxml::blocks(&layout_xml, "p:pic").len() > layout_image_count
        || ooxml::blocks(&layout_xml, "p:graphicFrame").len() > 0
        || ooxml::blocks(&layout_xml, "p:grpSp").len() > 0
    {
        layout_objects.push(json!({"kind":"unsupportedLayoutContent"}));
    }
    let is_supported_master_object = |object: &Value| {
        matches!(object.get("kind").and_then(Value::as_str), Some("text"))
            || object.get("kind").and_then(Value::as_str) == Some("image")
            || (object.get("kind").and_then(Value::as_str) == Some("shape")
                && matches!(
                    object.get("shape").and_then(Value::as_str),
                    Some("rect" | "line")
                ))
    };
    let has_unsupported_inherited_objects =
        master_objects.iter().chain(&layout_objects).any(|object| {
            object
                .get("options")
                .and_then(|options| options.get("placeholderType"))
                .is_none()
                && !is_supported_master_object(object)
        });
    let imported_master_objects = master_objects
        .iter()
        .filter(|object| {
            object
                .get("options")
                .and_then(|options| options.get("placeholderType"))
                .is_none()
                && is_supported_master_object(object)
        })
        .cloned()
        .collect::<Vec<_>>();
    let imported_layout_objects = layout_objects
        .iter()
        .filter(|object| {
            object
                .get("options")
                .and_then(|options| options.get("placeholderType"))
                .is_none()
                && is_supported_master_object(object)
        })
        .cloned()
        .collect::<Vec<_>>();
    let objects = master_objects
        .iter()
        .chain(&layout_objects)
        .cloned()
        .collect::<Vec<_>>();
    let mut placeholders: Vec<Value> = Vec::new();
    for object in &objects {
        let Some(options) = object.get("options") else {
            continue;
        };
        let Some(kind) = options.get("placeholderType").and_then(Value::as_str) else {
            continue;
        };
        let index = options
            .get("placeholderIndex")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let geometry = if object.get("kind").and_then(Value::as_str) == Some("shape") {
            object
                .get("shape")
                .and_then(Value::as_str)
                .unwrap_or("textbox")
        } else {
            "textbox"
        };
        let position = json!({
            "left": options.get("x").cloned().unwrap_or(json!(0)),
            "top": options.get("y").cloned().unwrap_or(json!(0)),
            "width": options.get("w").cloned().unwrap_or(json!(0)),
            "height": options.get("h").cloned().unwrap_or(json!(0)),
        });
        let mut style = serde_json::Map::new();
        if let Some(text_style) = options.get("textStyle").and_then(Value::as_object) {
            style.extend(
                text_style
                    .iter()
                    .map(|(key, value)| (key.clone(), value.clone())),
            );
        }
        for key in ["fill", "line", "shadow", "borderRadius"] {
            if let Some(value) = options.get(key) {
                style.insert(key.to_owned(), value.clone());
            }
        }
        let text = object.get("text").and_then(Value::as_str).unwrap_or("");
        let placeholder = json!({"type":kind,"index":index,"geometry":geometry,"position":position,"text":text,"style":style});
        if let Some(existing) = placeholders.iter_mut().find(|existing| {
            existing.get("type").and_then(Value::as_str) == Some(kind)
                && existing.get("index").and_then(Value::as_u64) == Some(index)
        }) {
            *existing = placeholder;
        } else {
            placeholders.push(placeholder);
        }
    }
    Some(
        json!({"id":format!("pptx-layout/{target}"),"name":name,"parentMasterId":master_info.as_ref().and_then(|master| master.get("id")).cloned(),"master":master_info,"placeholders":placeholders,"masterObjects":imported_master_objects,"layoutObjects":imported_layout_objects,"hasUnsupportedInheritedObjects":has_unsupported_inherited_objects}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn archive(entries: &[(&str, &str)]) -> zip::ZipArchive<Cursor<Vec<u8>>> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, contents) in entries {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut writer, contents.as_bytes()).unwrap();
        }
        zip::ZipArchive::new(writer.finish().unwrap()).unwrap()
    }

    fn placeholder(name: &str, text: &str) -> String {
        format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="2" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="title" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="9525" y="19050"/><a:ext cx="95250" cy="47625"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1800" b="1"/><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>"#
        )
    }

    #[test]
    fn imported_layout_resolves_master_placeholders_and_reports_unsupported_artwork() {
        let master_shape = placeholder("Master title", "Master default");
        let layout_shape = placeholder("Layout title", "Layout title");
        let layout_xml = format!(
            r#"<p:sldLayout xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld name="RUXEX_LAYOUT - Summary"><p:spTree>{layout_shape}<p:graphicFrame></p:graphicFrame></p:spTree></p:cSld></p:sldLayout>"#
        );
        let master_xml = format!(
            r#"<p:sldMaster xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld name="Corporate"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree>{master_shape}<p:graphicFrame></p:graphicFrame></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" accent1="accent1" hlink="hlink"/></p:sldMaster>"#
        );
        let mut zip = archive(&[
            ("ppt/slideLayouts/slideLayout2.xml", &layout_xml),
            (
                "ppt/slideLayouts/_rels/slideLayout2.xml.rels",
                r#"<Relationships><Relationship Id="rId1" Type="slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#,
            ),
            ("ppt/slideMasters/slideMaster1.xml", &master_xml),
        ]);
        let relationships = HashMap::from([(
            "rId2".to_owned(),
            ("../slideLayouts/slideLayout2.xml".to_owned(), String::new()),
        )]);

        let imported = presentation_imported_layout(&mut zip, &relationships).unwrap();
        assert_eq!(imported["name"], "Summary");
        assert_eq!(imported["master"]["name"], "Corporate");
        assert_eq!(imported["master"]["background"]["ref"], "bg1");
        assert_eq!(imported["master"]["colorMap"]["bg1"], "lt1");
        assert_eq!(imported["placeholders"].as_array().unwrap().len(), 1);
        assert_eq!(imported["placeholders"][0]["text"], "Layout title");
        assert_eq!(imported["placeholders"][0]["index"], 2);
        assert_eq!(imported["hasUnsupportedInheritedObjects"], true);
    }

    #[test]
    fn imported_layout_uses_fallback_names_and_ignores_external_or_missing_layouts() {
        let mut zip = archive(&[(
            "ppt/slideLayouts/slideLayout7.xml",
            r#"<p:sldLayout><p:cSld name="DEFAULT"><p:spTree/></p:cSld></p:sldLayout>"#,
        )]);
        let external = HashMap::from([(
            "rId1".to_owned(),
            ("slideLayout9.xml".to_owned(), "External".to_owned()),
        )]);
        assert!(presentation_imported_layout(&mut zip, &external).is_none());
        let missing = HashMap::from([(
            "rId2".to_owned(),
            ("slideLayout8.xml".to_owned(), String::new()),
        )]);
        assert!(presentation_imported_layout(&mut zip, &missing).is_none());
        let internal = HashMap::from([(
            "rId3".to_owned(),
            (
                "/ppt/slideLayouts/slideLayout7.xml".to_owned(),
                String::new(),
            ),
        )]);
        let imported = presentation_imported_layout(&mut zip, &internal).unwrap();
        assert_eq!(imported["name"], "Imported Layout 7");
        assert_eq!(imported["master"], Value::Null);
    }
}
