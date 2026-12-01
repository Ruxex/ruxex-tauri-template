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
    if properties.contains("<a:noFill") {
        return Some(json!("none"));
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
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_paths_preserve_order_and_supported_bezier_commands() {
        let shape = r#"<p:sp><a:custGeom><a:pathLst><a:path w="9525" h="19050"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="9525" y="0"/></a:lnTo><a:quadBezTo><a:pt x="14287" y="9525"/><a:pt x="9525" y="19050"/></a:quadBezTo><a:cubicBezTo><a:pt x="7620" y="19050"/><a:pt x="1905" y="19050"/><a:pt x="0" y="19050"/></a:cubicBezTo><a:close></a:close></a:path></a:pathLst></a:custGeom></p:sp>"#;
        let paths = presentation_custom_paths(shape);
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0]["width"], json!(1.0));
        assert_eq!(paths[0]["height"], json!(2.0));
        assert_eq!(paths[0]["commands"][0], json!({"moveTo":{"x":0.0,"y":0.0}}));
        assert_eq!(paths[0]["commands"][1], json!({"lineTo":{"x":1.0,"y":0.0}}));
        assert!((paths[0]["commands"][2]["quadBezTo"]["x1"].as_f64().unwrap() - 1.5).abs() < 0.001);
        assert_eq!(paths[0]["commands"][3]["cubicBezTo"]["y"], json!(2.0));
        assert_eq!(paths[0]["commands"][4], json!({"close":{}}));
        assert!(presentation_custom_paths("<p:sp><a:prstGeom prst=\"rect\"/></p:sp>").is_empty());
    }

    #[test]
    fn gradient_fills_map_stops_opacity_and_path_or_linear_direction() {
        let linear = r#"<p:spPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill></p:spPr>"#;
        let parsed = presentation_gradient_fill(linear).unwrap();
        assert_eq!(parsed["type"], json!("gradient"));
        assert_eq!(parsed["gradientKind"], json!("linear"));
        assert_eq!(parsed["angleDeg"], json!(90.0));
        assert_eq!(
            parsed["stops"],
            json!([
                {"offset":0.0,"color":"#FF0000/0.5"}, {"offset":100000.0,"color":"#0000FF"}
            ])
        );

        let path = r#"<p:spPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="000000"/></a:gs><a:gs pos="1"><a:srgbClr val="FFFFFF"/></a:gs></a:gsLst><a:path/></a:gradFill></p:spPr>"#;
        assert_eq!(
            presentation_gradient_fill(path).unwrap()["gradientKind"],
            json!("path")
        );
        assert!(presentation_gradient_fill("<p:spPr/>").is_none());
    }

    #[test]
    fn fill_import_supports_solid_scheme_pattern_and_no_fill_variants() {
        assert_eq!(
            presentation_import_fill("<a:solidFill><a:srgbClr val=\"1A2B3C\"/></a:solidFill>"),
            Some(json!("#1A2B3C"))
        );
        assert_eq!(
            presentation_import_fill("<a:solidFill><a:schemeClr val=\"accent2\"/></a:solidFill>"),
            Some(json!("accent2"))
        );
        assert_eq!(presentation_import_fill("<a:noFill/>"), Some(json!("none")));
        assert_eq!(
            presentation_import_fill(
                "<a:pattFill prst=\"diagCross\"><a:fgClr><a:srgbClr val=\"123456\"/></a:fgClr></a:pattFill>"
            ),
            Some(json!({
                "type":"solid","color":"#FFFFFF","pattern":{"type":"diagonalCross","color":"#123456"}
            }))
        );
        assert_eq!(
            presentation_import_fill(
                "<a:pattFill prst=\"pct20\"><a:bgClr><a:srgbClr val=\"ABCDEF\"/></a:bgClr></a:pattFill>"
            ),
            Some(json!({
                "type":"solid","color":"#ABCDEF","pattern":{"type":"percent20","color":"#000000"}
            }))
        );
        assert!(presentation_import_fill("<a:unsupportedFill/>").is_none());
    }
}
