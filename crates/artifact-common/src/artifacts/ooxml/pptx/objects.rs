use serde_json::{Value, json};
use std::collections::HashMap;

use super::geometry::{presentation_custom_paths, presentation_gradient_fill};
use super::text::presentation_text_runs;
use super::xml::ordered_ooxml_blocks;
use crate::ooxml;

pub(super) fn presentation_slide_objects(
    xml: &str,
    extra_objects: Vec<(usize, Value)>,
    relationships: &HashMap<String, (String, String)>,
    slide_order: &HashMap<String, u64>,
    image_fill_sources: &HashMap<String, String>,
) -> Vec<Value> {
    let normalized_xml = xml
        .replace("<p:cxnSp>", "<p:sp ruxexConnector=\"1\">")
        .replace("</p:cxnSp>", "</p:sp>")
        .replace("<p:nvCxnSpPr>", "<p:nvSpPr>")
        .replace("</p:nvCxnSpPr>", "</p:nvSpPr>")
        .replace("<p:cNvCxnSpPr>", "<p:cNvSpPr>")
        .replace("</p:cNvCxnSpPr>", "</p:cNvSpPr>");
    let xml = normalized_xml.as_str();
    let mut objects = ordered_ooxml_blocks(xml, "p:sp")
        .into_iter()
        .filter_map(|(offset, shape)| {
            let is_connector = shape.contains("ruxexConnector=\"1\"");
            let paragraphs = ooxml::blocks(&shape, "a:p")
                .into_iter()
                .map(|paragraph| ooxml::text_values(&paragraph, "a:t").join(""))
                .collect::<Vec<_>>();
            let text = if paragraphs.is_empty() {
                ooxml::text_values(&shape, "a:t").join("")
            } else {
                paragraphs.join("\n")
            };
            let text_runs = presentation_text_runs(&shape, relationships, slide_order);
            let shape_name = ooxml::elements(&shape, "p:cNvPr")
                .first()
                .and_then(|attributes| attributes.get("name"))
                .cloned();
            let transform = ooxml::elements(&shape, "a:off").into_iter().next();
            let extent = ooxml::elements(&shape, "a:ext").into_iter().next();
            let mut options = serde_json::Map::new();
            if let Some(id) = ooxml::elements(&shape, "p:cNvPr")
                .first()
                .and_then(|attributes| attributes.get("id"))
                .and_then(|value| value.parse::<u64>().ok())
            {
                options.insert("pptxShapeId".into(), json!(id));
            }
            if let Some(name) = &shape_name {
                options.insert("name".into(), json!(name));
            }
            if let Some(placeholder) = ooxml::elements(&shape, "p:ph").first() {
                let kind = placeholder.get("type").map(String::as_str).unwrap_or("obj");
                let kind = match kind {
                    "ctrTitle" | "title" => "title",
                    "subTitle" => "subtitle",
                    "body" | "obj" => "body",
                    "pic" => "picture",
                    "tbl" => "table",
                    "sldNum" => "slideNumber",
                    "dt" => "dateTime",
                    "ftr" => "footer",
                    "hdr" => "header",
                    other => other,
                };
                options.insert("placeholderType".into(), json!(kind));
                options.insert(
                    "placeholderIndex".into(),
                    json!(placeholder
                        .get("idx")
                        .and_then(|value| value.parse::<u64>().ok())
                        .unwrap_or(0)),
                );
            }
            if let Some(attributes) = transform {
                for (source, target) in [("x", "x"), ("y", "y")] {
                    if let Some(value) = attributes
                        .get(source)
                        .and_then(|value| value.parse::<f64>().ok())
                    {
                        options.insert(target.into(), json!(value / 9525.0));
                    }
                }
            }
            if let Some(attributes) = extent {
                for (source, target) in [("cx", "w"), ("cy", "h")] {
                    if let Some(value) = attributes
                        .get(source)
                        .and_then(|value| value.parse::<f64>().ok())
                    {
                        options.insert(target.into(), json!(value / 9525.0));
                    }
                }
            }
            if !text.is_empty() {
                let text_body = ooxml::blocks(&shape, "p:txBody")
                    .into_iter()
                    .next()
                    .unwrap_or_default();
                let mut text_style = serde_json::Map::new();
                if let Some(run) = ooxml::elements(&text_body, "a:rPr").first() {
                    if let Some(size) = run.get("sz").and_then(|value| value.parse::<f64>().ok()) {
                        text_style.insert("fontSize".into(), json!(size * 96.0 / 7200.0));
                    }
                    if run
                        .get("b")
                        .is_some_and(|value| value == "1" || value == "true")
                    {
                        text_style.insert("bold".into(), json!(true));
                    }
                    if run
                        .get("i")
                        .is_some_and(|value| value == "1" || value == "true")
                    {
                        text_style.insert("italic".into(), json!(true));
                    }
                }
                if let Some(color) = ooxml::elements(&text_body, "a:srgbClr")
                    .first()
                    .and_then(|attributes| attributes.get("val"))
                {
                    text_style.insert("color".into(), json!(format!("#{color}")));
                }
                if let Some(font) = ooxml::elements(&text_body, "a:latin")
                    .first()
                    .and_then(|attributes| attributes.get("typeface"))
                {
                    text_style.insert("fontFace".into(), json!(font));
                }
                if !text_style.is_empty() {
                    options.insert("textStyle".into(), json!(text_style));
                }
            }
            if options.contains_key("placeholderType") && !options.contains_key("textStyle") {
                let text_body = ooxml::blocks(&shape, "p:txBody")
                    .into_iter()
                    .next()
                    .unwrap_or_default();
                let run_properties = ooxml::elements(&text_body, "a:defRPr")
                    .into_iter()
                    .chain(ooxml::elements(&text_body, "a:endParaRPr"))
                    .next();
                if let Some(run) = run_properties {
                    let mut text_style = serde_json::Map::new();
                    if let Some(size) = run.get("sz").and_then(|value| value.parse::<f64>().ok()) {
                        text_style.insert("fontSize".into(), json!(size / 75.0));
                    }
                    if run
                        .get("b")
                        .is_some_and(|value| value == "1" || value == "true")
                    {
                        text_style.insert("bold".into(), json!(true));
                    }
                    if run
                        .get("i")
                        .is_some_and(|value| value == "1" || value == "true")
                    {
                        text_style.insert("italic".into(), json!(true));
                    }
                    if let Some(color) = ooxml::elements(&text_body, "a:srgbClr")
                        .first()
                        .and_then(|attributes| attributes.get("val"))
                    {
                        text_style.insert("color".into(), json!(format!("#{color}")));
                    }
                    if let Some(font) = ooxml::elements(&text_body, "a:latin")
                        .first()
                        .and_then(|attributes| attributes.get("typeface"))
                    {
                        text_style.insert("fontFace".into(), json!(font));
                    }
                    if !text_style.is_empty() {
                        options.insert("textStyle".into(), json!(text_style));
                    }
                }
            }
            let shape_properties = ooxml::blocks(&shape, "p:spPr")
                .into_iter()
                .next()
                .unwrap_or_default();
            if let Some(fill) = ooxml::blocks(&shape_properties, "a:solidFill")
                .first()
                .and_then(|fill| ooxml::elements(fill, "a:srgbClr").into_iter().next())
                .and_then(|attributes| attributes.get("val").cloned())
            {
                options.insert("fill".into(), json!(format!("#{fill}")));
            } else if shape_properties.contains("<a:noFill") {
                options.insert("fill".into(), json!("none"));
            }
            if let Some(pattern_fill) = ooxml::blocks(&shape_properties, "a:pattFill").first() {
                let pattern_type = ooxml::elements(pattern_fill, "a:pattFill")
                    .first()
                    .and_then(|attributes| attributes.get("prst"))
                    .cloned();
                if let Some(pattern_type) = pattern_type {
                    let pattern_type = match pattern_type.as_str() {
                        "diagCross" => "diagonalCross".to_owned(),
                        "pct5" => "percent5".to_owned(),
                        "pct10" => "percent10".to_owned(),
                        "pct20" => "percent20".to_owned(),
                        "pct25" => "percent25".to_owned(),
                        "pct30" => "percent30".to_owned(),
                        "pct40" => "percent40".to_owned(),
                        "pct50" => "percent50".to_owned(),
                        "pct60" => "percent60".to_owned(),
                        "pct70" => "percent70".to_owned(),
                        "pct75" => "percent75".to_owned(),
                        "pct80" => "percent80".to_owned(),
                        "pct90" => "percent90".to_owned(),
                        value => value.to_owned(),
                    };
                    let color_from = |tag: &str| {
                        ooxml::blocks(pattern_fill, tag)
                            .first()
                            .and_then(|fill| ooxml::elements(fill, "a:srgbClr").into_iter().next())
                            .and_then(|attributes| attributes.get("val").cloned())
                            .map(|color| format!("#{color}"))
                    };
                    options.insert(
                        "fill".into(),
                        json!({
                            "type":"solid",
                            "color":color_from("a:bgClr").unwrap_or_else(|| "#FFFFFF".into()),
                            "pattern":{"type":pattern_type,"color":color_from("a:fgClr").unwrap_or_else(|| "#000000".into())}
                        }),
                    );
                }
            }
            if let Some(fill) = presentation_gradient_fill(&shape_properties) {
                options.insert("fill".into(), fill);
            }
            if let Some(image_fill) = ooxml::blocks(&shape_properties, "a:blipFill").first() {
                let relationship_id = ooxml::elements(image_fill, "a:blip")
                    .first()
                    .and_then(|attributes| attributes.get("r:embed").cloned());
                let shape_id = ooxml::elements(&shape, "p:cNvPr")
                    .first()
                    .and_then(|attributes| attributes.get("id").cloned());
                if let (Some(relationship_id), Some(shape_id)) = (relationship_id, shape_id) {
                if let Some(src) = image_fill_sources.get(&relationship_id) {
                    let mut fill = serde_json::Map::new();
                    fill.insert("type".into(), json!("image"));
                    let mut image_reference = serde_json::Map::new();
                    image_reference.insert("id".into(), json!(format!("pptx-fill-source-{shape_id}")));
                    image_reference.insert("src".into(), json!(src));
                    fill.insert("imageReference".into(), Value::Object(image_reference));
                    for (element, key) in [("a:srcRect", "srcRect"), ("a:fillRect", "fillRect"), ("a:fillToRect", "fillRect"), ("a:fillRect", "stretchFillRect")] {
                        if let Some(attributes) = ooxml::elements(image_fill, element).first() {
                            let mut rect = serde_json::Map::new();
                            for (source, target) in [("l", "l"), ("t", "t"), ("r", "r"), ("b", "b")] {
                                if let Some(value) = attributes.get(source).and_then(|value| value.parse::<f64>().ok()) {
                                    rect.insert(target.into(), json!(value));
                                }
                            }
                            if !rect.is_empty() { fill.insert(key.into(), Value::Object(rect)); }
                        }
                    }
                    if let Some(alpha) = ooxml::elements(image_fill, "a:alphaModFix")
                        .first().and_then(|attributes| attributes.get("amt")).and_then(|value| value.parse::<f64>().ok()) {
                        fill.insert("alphaModFix".into(), json!(alpha));
                    }
                    options.insert("fill".into(), Value::Object(fill));
                }
                }
            }
            if let Some(line_block) = ooxml::blocks(&shape_properties, "a:ln").first() {
                let color = ooxml::blocks(line_block, "a:solidFill")
                    .first()
                    .and_then(|fill| ooxml::elements(fill, "a:srgbClr").into_iter().next())
                    .and_then(|attributes| attributes.get("val").cloned());
                let width = ooxml::elements(&shape_properties, "a:ln")
                    .first()
                    .and_then(|attributes| attributes.get("w"))
                    .and_then(|value| value.parse::<f64>().ok())
                    .map(|value| value / 9525.0);
                let mut line = serde_json::Map::new();
                if let Some(color) = color {
                    line.insert("fill".into(), json!(format!("#{color}")));
                } else if line_block.contains("<a:noFill") {
                    line.insert("fill".into(), json!("none"));
                }
                if let Some(fill) = presentation_gradient_fill(line_block) {
                    line.insert("fill".into(), fill);
                }
                if let Some(width) = width {
                    line.insert("width".into(), json!(width));
                }
                if !line.is_empty() {
                    options.insert("line".into(), json!(line));
                }
            }
            let custom_paths = presentation_custom_paths(&shape);
            if !custom_paths.is_empty() {
                options.insert("customPaths".into(), json!(custom_paths.clone()));
            }
            let geometry = ooxml::elements(&shape, "a:prstGeom")
                .first()
                .and_then(|attributes| attributes.get("prst"))
                .cloned()
                .or_else(|| (!custom_paths.is_empty()).then(|| "custom".to_owned()));
            if is_connector {
                let geometry_name = geometry.as_deref().unwrap_or("straightConnector1");
                let kind = if geometry_name.starts_with("bentConnector") {
                    if geometry_name == "bentConnector3" { "elbow".to_owned() }
                    else { geometry_name.strip_prefix("bentConnector").map(|value| format!("elbow{value}")).unwrap_or_else(|| "elbow".to_owned()) }
                } else if geometry_name.starts_with("curvedConnector") {
                    "curved".to_owned()
                } else {
                    "straight".to_owned()
                };
                let start_attributes = ooxml::elements(&shape, "a:stCxn");
                let end_attributes = ooxml::elements(&shape, "a:endCxn");
                let start = start_attributes.first();
                let end = end_attributes.first();
                let line = ooxml::elements(&shape, "a:ln").into_iter().next();
                let cap = line
                    .as_ref()
                    .and_then(|attributes| attributes.get("cap"))
                    .and_then(|cap| match cap.as_str() {
                        "rnd" => Some("round"),
                        "sq" => Some("square"),
                        "flat" => Some("flat"),
                        _ => None,
                    });
                let join = if ooxml::elements(&shape, "a:round").len() > 0 {
                    Some("round")
                } else if ooxml::elements(&shape, "a:bevel").len() > 0 {
                    Some("bevel")
                } else if ooxml::elements(&shape, "a:miter").len() > 0 {
                    Some("miter")
                } else {
                    None
                };
                options.insert("connector".into(), json!({
                    "kind":kind,
                    "cap":cap,
                    "join":join,
                    "fromPptxId":start.and_then(|attributes| attributes.get("id")).and_then(|value| value.parse::<u64>().ok()),
                    "fromIdx":start.and_then(|attributes| attributes.get("idx")).and_then(|value| value.parse::<u64>().ok()),
                    "toPptxId":end.and_then(|attributes| attributes.get("id")).and_then(|value| value.parse::<u64>().ok()),
                    "toIdx":end.and_then(|attributes| attributes.get("idx")).and_then(|value| value.parse::<u64>().ok()),
                }));
            }
            if geometry.as_deref() == Some("roundRect") {
                let adjustment = ooxml::elements(&shape_properties, "a:gd")
                    .first()
                    .and_then(|attributes| attributes.get("fmla"))
                    .and_then(|formula| formula.strip_prefix("val "))
                    .and_then(|value| value.parse::<f64>().ok());
                if let (Some(adjustment), Some(width), Some(height)) = (
                    adjustment,
                    options.get("w").and_then(Value::as_f64),
                    options.get("h").and_then(Value::as_f64),
                ) {
                    options.insert(
                        "borderRadius".into(),
                        json!(adjustment / 100_000.0 * width.min(height)),
                    );
                }
            }
            if let Some(shadow) = ooxml::blocks(&shape_properties, "a:outerShdw").first() {
                let attributes = ooxml::elements(shadow, "a:outerShdw").first().cloned();
                let color = ooxml::elements(shadow, "a:srgbClr")
                    .first()
                    .and_then(|value| value.get("val"))
                    .cloned();
                if let (Some(attributes), Some(color)) = (attributes, color) {
                    let distance = attributes
                        .get("dist")
                        .and_then(|value| value.parse::<f64>().ok())
                        .unwrap_or(0.0)
                        / 9525.0;
                    let angle = attributes
                        .get("dir")
                        .and_then(|value| value.parse::<f64>().ok())
                        .unwrap_or(0.0)
                        / 60_000.0;
                    let radians = angle.to_radians();
                    let dx = distance * radians.cos();
                    let dy = -distance * radians.sin();
                    let blur = attributes
                        .get("blurRad")
                        .and_then(|value| value.parse::<f64>().ok())
                        .unwrap_or(0.0)
                        / 9525.0;
                    let opacity = ooxml::elements(shadow, "a:alpha")
                        .first()
                        .and_then(|value| value.get("val"))
                        .and_then(|value| value.parse::<f64>().ok())
                        .map(|value| (value / 1000.0).round() as u32)
                        .unwrap_or(17);
                    options.insert(
                        "shadow".into(),
                        json!(format!(
                            "{:.0}px {:.0}px {:.0}px #{color}/{opacity}",
                            dx, dy, blur
                        )),
                    );
                }
            }
            let explicit_textbox =
                ooxml::elements(&shape, "p:cNvSpPr")
                    .first()
                    .is_some_and(|attributes| {
                        attributes.get("txBox").is_some_and(|value| value == "1")
                    })
                    || ooxml::elements(&shape, "p:cNvPr")
                        .first()
                        .and_then(|attributes| attributes.get("name"))
                        .is_some_and(|name| name.starts_with("Text "));
            if !text.is_empty() && (geometry.is_none() || explicit_textbox) {
                let mut object = json!({"kind": "text", "text": text, "options": options});
                if let Some(name) = &shape_name {
                    object["name"] = json!(name);
                }
                if !text_runs.is_empty() {
                    object["textRuns"] = json!(text_runs);
                }
                return Some((offset, object));
            }
            geometry.map(|geometry| {
                let mut object =
                    json!({"kind": "shape", "shape": if is_connector { "line" } else { &geometry }, "text": text, "options": options});
                if let Some(name) = &shape_name {
                    object["name"] = json!(name);
                }
                if !text_runs.is_empty() {
                    object["textRuns"] = json!(text_runs);
                }
                (offset, object)
            })
        })
        .collect::<Vec<_>>();
    for (frame_offset, frame) in ordered_ooxml_blocks(xml, "p:graphicFrame") {
        let Some(table_xml) = ooxml::blocks(&frame, "a:tbl").into_iter().next() else {
            continue;
        };
        let rows = ooxml::blocks(&table_xml, "a:tr")
            .into_iter()
            .map(|row| {
                ooxml::blocks(&row, "a:tc")
                    .into_iter()
                    .map(|cell| ooxml::text_values(&cell, "a:t").join(""))
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        if rows.is_empty() || rows.iter().any(Vec::is_empty) {
            continue;
        }
        let cell_options = ooxml::blocks(&table_xml, "a:tr")
            .into_iter()
            .map(|row| {
                ooxml::blocks(&row, "a:tc")
                    .into_iter()
                    .map(|cell| {
                        let mut options = serde_json::Map::new();
                        let properties = ooxml::blocks(&cell, "a:tcPr")
                            .into_iter()
                            .next()
                            .unwrap_or_default();
                        let fill_color = ooxml::blocks(&properties, "a:solidFill")
                            .into_iter()
                            .next()
                            .and_then(|fill| ooxml::elements(&fill, "a:srgbClr").into_iter().next())
                            .and_then(|attributes| attributes.get("val").cloned());
                        if let Some(color) = fill_color {
                            options.insert("fill".into(), json!(format!("#{color}")));
                        }
                        if let Some(attributes) = ooxml::elements(&properties, "a:tcPr").first() {
                            if let Some(anchor) = attributes.get("anchor") {
                                let value = match anchor.as_str() {
                                    "ctr" => "middle",
                                    "b" => "bottom",
                                    _ => "top",
                                };
                                options.insert("anchor".into(), json!(value));
                            }
                            let margins = [
                                ("marT", "top"),
                                ("marR", "right"),
                                ("marB", "bottom"),
                                ("marL", "left"),
                            ]
                            .into_iter()
                            .filter_map(|(source, target)| {
                                attributes
                                    .get(source)
                                    .and_then(|value| value.parse::<f64>().ok())
                                    .map(|value| (target.to_owned(), json!(value / 9525.0)))
                            })
                            .collect::<serde_json::Map<_, _>>();
                            if !margins.is_empty() {
                                options.insert("margins".into(), json!(margins));
                            }
                        }
                        let mut borders = serde_json::Map::new();
                        for (tag, side) in [
                            ("a:lnL", "left"),
                            ("a:lnT", "top"),
                            ("a:lnR", "right"),
                            ("a:lnB", "bottom"),
                        ] {
                            if let Some(line) = ooxml::blocks(&properties, tag).first() {
                                let mut border = serde_json::Map::new();
                                let line_color = ooxml::blocks(line, "a:solidFill")
                                    .into_iter()
                                    .next()
                                    .and_then(|fill| {
                                        ooxml::elements(&fill, "a:srgbClr").into_iter().next()
                                    })
                                    .and_then(|attributes| attributes.get("val").cloned());
                                if let Some(color) = line_color {
                                    border.insert("fill".into(), json!(format!("#{color}")));
                                }
                                if let Some(width) = ooxml::elements(line, tag)
                                    .first()
                                    .and_then(|attributes| attributes.get("w"))
                                    .and_then(|value| value.parse::<f64>().ok())
                                {
                                    border.insert("width".into(), json!(width / 9525.0));
                                }
                                if !border.is_empty() {
                                    borders.insert(side.into(), json!(border));
                                }
                            }
                        }
                        if !borders.is_empty() {
                            options.insert("borders".into(), json!(borders));
                        }
                        Value::Object(options)
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        let mut options = serde_json::Map::new();
        if let Some(style_id) = ooxml::elements(&table_xml, "a:tableStyleId")
            .first()
            .and_then(|attributes| attributes.get("val"))
        {
            options.insert("style".into(), json!(style_id));
        }
        let transform = ooxml::elements(&frame, "a:off").into_iter().next();
        let extent = ooxml::elements(&frame, "a:ext").into_iter().next();
        if let Some(attributes) = transform {
            for (source, target) in [("x", "x"), ("y", "y")] {
                if let Some(value) = attributes
                    .get(source)
                    .and_then(|value| value.parse::<f64>().ok())
                {
                    options.insert(target.into(), json!(value / 9525.0));
                }
            }
        }
        if let Some(attributes) = extent {
            for (source, target) in [("cx", "w"), ("cy", "h")] {
                if let Some(value) = attributes
                    .get(source)
                    .and_then(|value| value.parse::<f64>().ok())
                {
                    options.insert(target.into(), json!(value / 9525.0));
                }
            }
        }
        let row_heights = ooxml::elements(&table_xml, "a:tr")
            .into_iter()
            .filter_map(|attributes| {
                attributes
                    .get("h")?
                    .parse::<f64>()
                    .ok()
                    .map(|value| value / 9525.0)
            })
            .collect::<Vec<_>>();
        if !row_heights.is_empty() {
            options.insert("rowHeights".into(), json!(row_heights));
        }
        let column_widths = ooxml::elements(&table_xml, "a:gridCol")
            .into_iter()
            .filter_map(|attributes| {
                attributes
                    .get("w")?
                    .parse::<f64>()
                    .ok()
                    .map(|value| value / 9525.0)
            })
            .collect::<Vec<_>>();
        if !column_widths.is_empty() {
            options.insert("columnWidths".into(), json!(column_widths));
        }
        objects.push((
            frame_offset,
            json!({"kind":"table","rows":rows,"cellOptions":cell_options,"options":options}),
        ));
    }
    objects.extend(extra_objects);
    objects.sort_by_key(|(offset, _)| *offset);
    objects.into_iter().map(|(_, object)| object).collect()
}

#[cfg(test)]
mod tests {
    use super::presentation_slide_objects;
    use serde_json::json;
    use std::collections::HashMap;

    #[test]
    fn presentation_objects_keep_text_and_basic_geometry() {
        let xml = r#"<p:sld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text 0"/><p:cNvSpPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1371600"/><a:ext cx="10820400" cy="609600"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1800" b="1"><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:rPr><a:t>Source</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><a:xfrm><a:off x="9525" y="19050"/><a:ext cx="28575" cy="38100"/></a:xfrm><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:p><a:r><a:t>Header</a:t></a:r></a:p></a:tc><a:tc><a:p><a:r><a:t>Value</a:t></a:r></a:p></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame><p:sp><p:spPr><a:xfrm><a:off x="9525" y="19050"/><a:ext cx="28575" cy="38100"/></a:xfrm><a:prstGeom prst="ellipse"/></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="5" name="Rounded Rectangle 1"/><p:cNvSpPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="19050" y="28575"/><a:ext cx="57150" cy="38100"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="445566"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1800"><a:solidFill><a:srgbClr val="AABBCC"/></a:solidFill></a:rPr><a:t>Badge</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:sld>"#;
        assert_eq!(
            presentation_slide_objects(
                xml,
                vec![],
                &HashMap::new(),
                &HashMap::new(),
                &HashMap::new()
            ),
            vec![
                json!({"kind":"text","text":"Source","name":"Text 0","textRuns":[{"runs":[{"run":"Source","style":{"fontSize":"18pt","bold":true,"color":"#123456"}}]}],"options":{"pptxShapeId":2,"name":"Text 0","x":72.0,"y":144.0,"w":1136.0,"h":64.0,"textStyle":{"fontSize":24.0,"bold":true,"color":"#123456"}}}),
                json!({"kind":"table","rows":[["Header","Value"]],"cellOptions":[[{},{}]],"options":{"x":1.0,"y":2.0,"w":3.0,"h":4.0}}),
                json!({"kind":"shape","shape":"ellipse","text":"","options":{"x":1.0,"y":2.0,"w":3.0,"h":4.0}}),
                json!({"kind":"shape","shape":"roundRect","text":"Badge","name":"Rounded Rectangle 1","textRuns":[{"runs":[{"run":"Badge","style":{"fontSize":"18pt","color":"#AABBCC"}}]}],"options":{"pptxShapeId":5,"name":"Rounded Rectangle 1","x":2.0,"y":3.0,"w":6.0,"h":4.0,"textStyle":{"fontSize":24.0,"color":"#AABBCC"},"fill":"#445566"}}),
            ]
        );
    }

    #[test]
    fn presentation_import_retains_external_text_hyperlinks() {
        let xml = r#"<p:sld><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text 0"/><p:cNvSpPr txBox="1"/></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:rPr><a:hlinkClick r:id="rId9"/></a:rPr><a:t>Read more</a:t></a:r></a:p></p:txBody></p:sp></p:sld>"#;
        let relationships = HashMap::from([(
            "rId9".to_string(),
            ("https://example.com".to_string(), "External".to_string()),
        )]);
        let objects = presentation_slide_objects(
            xml,
            vec![],
            &relationships,
            &HashMap::new(),
            &HashMap::new(),
        );
        assert_eq!(
            objects[0]["textRuns"][0]["runs"][0]["link"],
            json!({"uri":"https://example.com","isExternal":true})
        );
    }

    #[test]
    fn presentation_objects_map_placeholder_patterns_connectors_shadows_and_table_styles() {
        let xml = r#"<p:sld><p:spTree>
            <p:sp><p:nvSpPr><p:cNvPr id="4" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="title" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="9525" y="19050"/><a:ext cx="95250" cy="47625"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd fmla="val 25000"/></a:avLst></a:prstGeom><a:pattFill prst="pct20"><a:fgClr><a:srgbClr val="112233"/></a:fgClr><a:bgClr><a:srgbClr val="AABBCC"/></a:bgClr></a:pattFill><a:ln w="19050"><a:solidFill><a:srgbClr val="445566"/></a:solidFill></a:ln><a:outerShdw blurRad="9525" dist="19050" dir="5400000"><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr></a:outerShdw></p:spPr><p:txBody><a:p><a:pPr><a:defRPr sz="1800" b="1"/></a:pPr><a:r><a:t>Overview</a:t></a:r></a:p></p:txBody></p:sp>
            <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="5" name="Connector"/><p:cNvCxnSpPr><a:stCxn id="4" idx="1"/><a:endCxn id="7" idx="2"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm><a:prstGeom prst="bentConnector3"/><a:ln cap="rnd"><a:round/></a:ln></p:spPr></p:cxnSp>
        <p:graphicFrame><a:xfrm><a:off x="9525" y="19050"/><a:ext cx="38100" cy="28575"/></a:xfrm><a:graphic><a:graphicData><a:tbl><a:tblPr><a:tableStyleId val="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/></a:tblPr><a:tblGrid><a:gridCol w="19050"/><a:gridCol w="19050"/></a:tblGrid><a:tr h="9525"><a:tc><a:txBody><a:p><a:r><a:t>Header</a:t></a:r></a:p></a:txBody><a:tcPr anchor="ctr" marL="9525"><a:solidFill><a:srgbClr val="ABCDEF"/></a:solidFill><a:lnL w="19050"><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:lnL></a:tcPr></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Value</a:t></a:r></a:p></a:txBody><a:tcPr anchor="b" marT="4762"><a:noFill/></a:tcPr></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:sld>"#;
        let objects = presentation_slide_objects(
            xml,
            vec![],
            &HashMap::new(),
            &HashMap::new(),
            &HashMap::new(),
        );

        let title = &objects[0];
        assert_eq!(title["kind"], "text");
        assert_eq!(title["options"]["placeholderType"], "title");
        assert_eq!(title["options"]["placeholderIndex"], 2);
        assert_eq!(title["options"]["textStyle"]["bold"], true);
        assert_eq!(title["options"]["fill"]["pattern"]["type"], "percent20");
        assert_eq!(title["options"]["line"]["fill"], "#445566");
        assert_eq!(title["options"]["line"]["width"], 2.0);
        assert!(
            title["options"]["shadow"]
                .as_str()
                .unwrap()
                .contains("#000000/50")
        );

        let connector = &objects[1];
        assert_eq!(connector["shape"], "line");
        assert_eq!(connector["options"]["connector"]["kind"], "elbow");
        assert_eq!(connector["options"]["connector"]["cap"], "round");
        assert_eq!(connector["options"]["connector"]["fromPptxId"], 4);
        assert_eq!(connector["options"]["connector"]["toIdx"], 2);

        let table = &objects[2];
        assert_eq!(table["kind"], "table");
        assert_eq!(
            table["options"]["style"],
            "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"
        );
        assert_eq!(table["options"]["columnWidths"], json!([2.0, 2.0]));
        assert_eq!(table["options"]["rowHeights"], json!([1.0]));
        assert_eq!(table["cellOptions"][0][0]["fill"], "#ABCDEF");
        assert_eq!(table["cellOptions"][0][0]["anchor"], "middle");
        assert_eq!(table["cellOptions"][0][0]["margins"]["left"], 1.0);
        assert_eq!(table["cellOptions"][0][0]["borders"]["left"]["width"], 2.0);
        assert_eq!(table["cellOptions"][0][1]["anchor"], "bottom");
    }
}
