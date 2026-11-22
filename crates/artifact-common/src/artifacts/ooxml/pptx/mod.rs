mod charts;
mod geometry;
mod layout;
mod media;
mod notes;
mod objects;
mod text;
mod xml;

use serde_json::{Value, json};
use std::collections::HashMap;

use super::read_ooxml_part;
use crate::ArtifactError;
use crate::ooxml;
use charts::presentation_slide_charts;
use geometry::{presentation_custom_paths, presentation_import_fill};
use layout::presentation_imported_layout;
use media::{presentation_fill_image_sources, presentation_slide_images};
use notes::presentation_slide_notes;
use objects::presentation_slide_objects;

pub(super) fn read_pptx<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    format: &str,
    validation: &Value,
) -> Result<Value, ArtifactError> {
    let mut slide_names = (0..archive.len())
        .filter_map(|index| {
            archive
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_string())
        })
        .filter(|name| ooxml::slide_number(name).is_some())
        .collect::<Vec<_>>();
    slide_names.sort_by_key(|name| ooxml::slide_number(name).unwrap_or(usize::MAX));
    let presentation_xml = read_ooxml_part(archive, "ppt/presentation.xml")?;
    let theme_xml = read_ooxml_part(archive, "ppt/theme/theme1.xml").ok();
    let relationships_xml = read_ooxml_part(archive, "ppt/_rels/presentation.xml.rels")?;
    let relationship_targets = ooxml::elements(&relationships_xml, "Relationship")
        .into_iter()
        .filter_map(|attributes| {
            Some((
                attributes.get("Id")?.clone(),
                attributes.get("Target")?.clone(),
            ))
        })
        .collect::<HashMap<_, _>>();
    let presentation_order = ooxml::attribute_values(&presentation_xml, "p:sldId", "r:id")
        .into_iter()
        .filter_map(|relationship_id| relationship_targets.get(&relationship_id))
        .map(|target| ooxml::normalize_target(target, "ppt"))
        .filter(|target| slide_names.contains(target))
        .collect::<Vec<_>>();
    if !presentation_order.is_empty() {
        slide_names = presentation_order;
    }
    let slide_size = ooxml::elements(&presentation_xml, "p:sldSz")
        .first()
        .and_then(|attributes| {
            Some(json!({
                "width": attributes.get("cx")?.parse::<f64>().ok()? / 9525.0,
                "height": attributes.get("cy")?.parse::<f64>().ok()? / 9525.0,
            }))
        });
    let theme = theme_xml.map(|xml| {
        let defaults = [
            ("accent1", "4472C4"),
            ("accent2", "ED7D31"),
            ("accent3", "A5A5A5"),
            ("accent4", "FFC000"),
            ("accent5", "5B9BD5"),
            ("accent6", "70AD47"),
            ("bg1", "FFFFFF"),
            ("bg2", "E7E6E6"),
            ("tx1", "000000"),
            ("tx2", "44546A"),
            ("dk1", "000000"),
            ("dk2", "44546A"),
            ("lt1", "FFFFFF"),
            ("lt2", "E7E6E6"),
            ("hlink", "0563C1"),
            ("folHlink", "954F72"),
        ];
        let mut colors = serde_json::Map::new();
        for (key, fallback) in defaults {
            let xml_key = match key {
                "tx1" => "dk1",
                "tx2" => "dk2",
                "bg1" => "lt1",
                "bg2" => "lt2",
                _ => key,
            };
            let color = if let Some(part) = ooxml::blocks(&xml, &format!("a:{xml_key}")).first() {
                let srgb = ooxml::elements(part, "a:srgbClr")
                    .first()
                    .and_then(|attributes| attributes.get("val"))
                    .cloned();
                srgb.or_else(|| {
                    ooxml::elements(part, "a:sysClr")
                        .first()
                        .and_then(|attributes| attributes.get("lastClr"))
                        .cloned()
                })
            } else {
                None
            }
            .unwrap_or_else(|| fallback.to_owned());
            colors.insert(key.to_owned(), json!(format!("#{color}")));
        }
        let name = ooxml::elements(&xml, "a:clrScheme")
            .first()
            .and_then(|attributes| attributes.get("name"))
            .cloned()
            .unwrap_or_else(|| "Imported Theme".to_owned());
        let default_font = ooxml::blocks(&xml, "a:minorFont")
            .first()
            .and_then(|font| {
                ooxml::elements(font, "a:latin")
                    .first()
                    .and_then(|attributes| attributes.get("typeface"))
                    .cloned()
            })
            .filter(|font| !font.is_empty())
            .unwrap_or_else(|| "Arial".to_owned());
        json!({"defaultFont":default_font,"colorScheme":{"name":name,"themeColors":colors}})
    });
    let mut slides = Vec::new();
    let mut diagnostics = Vec::new();
    let mut layouts = serde_json::Map::new();
    let slide_order = slide_names
        .iter()
        .enumerate()
        .filter_map(|(index, name)| {
            std::path::Path::new(name)
                .file_name()
                .and_then(|value| value.to_str())
                .map(|file_name| (file_name.to_owned(), index as u64 + 1))
        })
        .collect::<HashMap<_, _>>();
    for (index, name) in slide_names.iter().enumerate() {
        let xml = read_ooxml_part(archive, name)?;
        let slide_relationships = presentation_slide_relationships(archive, name);
        let layout = presentation_imported_layout(archive, &slide_relationships);
        if let Some(layout) = &layout {
            if let (Some(layout_name), Some(placeholders)) = (
                layout.get("name").and_then(Value::as_str),
                layout.get("placeholders"),
            ) {
                layouts.insert(
                    layout_name.to_owned(),
                    json!({"id":layout.get("id"),"name":layout_name,"parentMasterId":layout.get("parentMasterId"),"master":layout.get("master"),"placeholders":placeholders,"masterObjects":layout.get("masterObjects").cloned().unwrap_or_else(|| json!([])),"layoutObjects":layout.get("layoutObjects").cloned().unwrap_or_else(|| json!([]))}),
                );
            }
            if layout
                .get("hasUnsupportedInheritedObjects")
                .and_then(Value::as_bool)
                == Some(true)
            {
                diagnostics.push(json!({
                    "code": "unsupported_layout_content",
                    "message": format!("slide {} uses a PowerPoint layout with inherited artwork that is not editable in the local model", index + 1),
                    "slide": index + 1,
                }));
            }
        }
        let image_objects = presentation_slide_images(archive, name, &xml);
        let image_fill_sources =
            presentation_fill_image_sources(archive, name, &xml, &slide_relationships);
        let supported_image_count = image_objects.len();
        let chart_objects = presentation_slide_charts(archive, &xml, &slide_relationships);
        let supported_chart_count = chart_objects.len();
        let mut extra_objects = image_objects;
        extra_objects.extend(chart_objects);
        let image_count = ooxml::blocks(&xml, "p:pic").len();
        let custom_shape_count = ooxml::blocks(&xml, "p:sp")
            .into_iter()
            .filter(|shape| shape.contains("<a:custGeom"))
            .count();
        let supported_custom_shape_count = ooxml::blocks(&xml, "p:sp")
            .into_iter()
            .filter(|shape| !presentation_custom_paths(shape).is_empty())
            .count();
        let unsupported_custom_shape_count =
            custom_shape_count.saturating_sub(supported_custom_shape_count);
        if unsupported_custom_shape_count > 0 {
            diagnostics.push(json!({
                "code": "unsupported_custom_geometry",
                "message": format!("slide {} contains {} custom path shape(s) that are not editable after import", index + 1, unsupported_custom_shape_count),
                "slide": index + 1,
                "count": unsupported_custom_shape_count,
            }));
        }
        let objects = presentation_slide_objects(
            &xml,
            extra_objects,
            &slide_relationships,
            &slide_order,
            &image_fill_sources,
        );
        let notes = presentation_slide_notes(archive, name);
        let table_frame_count = ooxml::blocks(&xml, "p:graphicFrame")
            .iter()
            .filter(|frame| frame.contains("<a:tbl"))
            .count();
        let unsupported_chart_count = xml
            .matches("<p:graphicFrame")
            .count()
            .saturating_sub(table_frame_count + supported_chart_count);
        if unsupported_chart_count > 0 {
            diagnostics.push(json!({
                "code": "unsupported_slide_objects",
                "message": format!("slide {} contains {} chart(s) that are preview-only", index + 1, unsupported_chart_count),
                "slide": index + 1,
                "count": unsupported_chart_count,
            }));
        }
        if image_count > supported_image_count {
            diagnostics.push(json!({
                "code": "unsupported_images",
                "message": format!("slide {} contains {} image(s) that could not be imported", index + 1, image_count - supported_image_count),
                "slide": index + 1,
                "count": image_count - supported_image_count,
            }));
        }
        let background = ooxml::blocks(&xml, "p:bg")
            .first()
            .and_then(|background| presentation_import_fill(background));
        slides.push(json!({"objects": objects, "notes": notes, "layout":layout.and_then(|value| value.get("name").cloned()),"background":{"fill":background.unwrap_or_else(|| json!("none"))}}));
    }
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": format,
        "parts": validation["parts"].clone(),
        "slides": slides,
        "layouts": layouts.into_values().collect::<Vec<_>>(),
        "slideSize": slide_size.unwrap_or(json!({"width":1280,"height":720})),
        "theme": theme,
        "diagnostics": diagnostics,
    }))
}

fn presentation_slide_relationships<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    slide_part: &str,
) -> HashMap<String, (String, String)> {
    let Some(file_name) = std::path::Path::new(slide_part)
        .file_name()
        .and_then(|value| value.to_str())
    else {
        return HashMap::new();
    };
    let parent = std::path::Path::new(slide_part)
        .parent()
        .and_then(|value| value.to_str())
        .unwrap_or("ppt/slides");
    let relationships_part = format!("{parent}/_rels/{file_name}.rels");
    let Ok(relationships_xml) = read_ooxml_part(archive, &relationships_part) else {
        return HashMap::new();
    };
    ooxml::elements(&relationships_xml, "Relationship")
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
        .collect()
}
