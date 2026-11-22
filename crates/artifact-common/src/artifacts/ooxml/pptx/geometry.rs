use serde_json::{Value, json};

use super::xml::ordered_ooxml_blocks;
use crate::ooxml;

pub(super) fn presentation_custom_paths(shape: &str) -> Vec<Value> {
    let Some(custom_geometry) = ooxml::blocks(shape, "a:custGeom").first().cloned() else {
        return Vec::new();
    };
    ooxml::blocks(&custom_geometry, "a:path")
        .into_iter()
        .filter_map(|path| {
            let attributes = ooxml::elements(&path, "a:path").first().cloned()?;
            let width = attributes.get("w")?.parse::<f64>().ok()? / 9525.0;
            let height = attributes.get("h")?.parse::<f64>().ok()? / 9525.0;
            let mut commands = Vec::new();
            let mut ordered = Vec::new();
            for tag in [
                "a:moveTo",
                "a:lnTo",
                "a:quadBezTo",
                "a:cubicBezTo",
                "a:close",
            ] {
                ordered.extend(ordered_ooxml_blocks(&path, tag));
            }
            ordered.sort_by_key(|(offset, _)| *offset);
            for (_, command_xml) in ordered {
                if command_xml.starts_with("<a:close") {
                    commands.push(json!({"close":{}}));
                    continue;
                }
                let points = ooxml::elements(&command_xml, "a:pt")
                    .into_iter()
                    .filter_map(|point| {
                        Some((
                            point.get("x")?.parse::<f64>().ok()? / 9525.0,
                            point.get("y")?.parse::<f64>().ok()? / 9525.0,
                        ))
                    })
                    .collect::<Vec<_>>();
                match points.as_slice() {
                    [(x, y)] if command_xml.starts_with("<a:moveTo") => {
                        commands.push(json!({"moveTo":{"x":x,"y":y}}))
                    }
                    [(x, y)] if command_xml.starts_with("<a:lnTo") => {
                        commands.push(json!({"lineTo":{"x":x,"y":y}}))
                    }
                    [(x1, y1), (x, y)] if command_xml.starts_with("<a:quadBezTo") => {
                        commands.push(json!({"quadBezTo":{"x1":x1,"y1":y1,"x":x,"y":y}}))
                    }
                    [(x1, y1), (x2, y2), (x, y)] if command_xml.starts_with("<a:cubicBezTo") => {
                        commands.push(
                            json!({"cubicBezTo":{"x1":x1,"y1":y1,"x2":x2,"y2":y2,"x":x,"y":y}}),
                        )
                    }
                    _ => {}
                }
            }
            (!commands.is_empty())
                .then_some(json!({"width":width,"height":height,"commands":commands}))
        })
        .collect()
}

pub(super) fn presentation_gradient_fill(shape_properties: &str) -> Option<Value> {
    let gradient = ooxml::blocks(shape_properties, "a:gradFill")
        .into_iter()
        .next()?;
    let mut stops = Vec::new();
    for stop in ooxml::blocks(&gradient, "a:gs") {
        let stop_attributes = ooxml::elements(&stop, "a:gs");
        let attributes = stop_attributes.first()?;
        let offset = attributes.get("pos")?.parse::<f64>().ok()?;
        let color_attributes = ooxml::elements(&stop, "a:srgbClr");
        let color = color_attributes.first()?.get("val")?;
        let opacity = ooxml::elements(&stop, "a:alpha")
            .first()
            .and_then(|attributes| attributes.get("val"))
            .and_then(|value| value.parse::<f64>().ok())
            .map(|value| value / 100_000.0)
            .unwrap_or(1.0);
        let color = if opacity < 1.0 {
            format!("#{color}/{opacity}")
        } else {
            format!("#{color}")
        };
        stops.push(json!({"offset":offset,"color":color}));
    }
    if stops.len() < 2 {
        return None;
    }
    let path_attributes = ooxml::elements(&gradient, "a:path");
    let path = path_attributes.first();
    let angle = ooxml::elements(&gradient, "a:lin")
        .first()
        .and_then(|attributes| attributes.get("ang"))
        .and_then(|value| value.parse::<f64>().ok())
        .map(|value| value / 60_000.0);
    Some(json!({
        "type":"gradient",
        "gradientKind":if path.is_some() { "path" } else { "linear" },
        "angleDeg":angle.unwrap_or(0.0),
        "stops":stops,
    }))
}

pub(super) fn presentation_import_fill(properties: &str) -> Option<Value> {
    if let Some(gradient) = presentation_gradient_fill(properties) {
        return Some(gradient);
    }
    if let Some(pattern) = ooxml::blocks(properties, "a:pattFill").first() {
        let pattern_type = ooxml::elements(pattern, "a:pattFill")
            .first()
            .and_then(|attributes| attributes.get("prst"))?
            .clone();
        let pattern_type = match pattern_type.as_str() {
            "diagCross" => "diagonalCross".to_owned(),
            value if value.starts_with("pct") => format!("percent{}", &value[3..]),
            value => value.to_owned(),
        };
        let color_from = |tag: &str, fallback: &str| {
            ooxml::blocks(pattern, tag)
                .first()
                .and_then(|fill| ooxml::elements(fill, "a:srgbClr").into_iter().next())
                .and_then(|attributes| attributes.get("val").cloned())
                .map(|color| format!("#{color}"))
                .unwrap_or_else(|| fallback.to_owned())
        };
        return Some(
            json!({"type":"solid","color":color_from("a:bgClr", "#FFFFFF"),"pattern":{"type":pattern_type,"color":color_from("a:fgClr", "#000000")}}),
        );
    }
    let solid_fill = ooxml::blocks(properties, "a:solidFill")
        .into_iter()
        .next()?;
    if let Some(color) = ooxml::elements(&solid_fill, "a:srgbClr")
        .first()
        .and_then(|attributes| attributes.get("val"))
    {
        return Some(json!(format!("#{color}")));
    }
    if let Some(color) = ooxml::elements(&solid_fill, "a:schemeClr")
        .first()
        .and_then(|attributes| attributes.get("val"))
    {
        return Some(json!(color));
    }
    if properties.contains("<a:noFill") {
        return Some(json!("none"));
    }
    None
}
