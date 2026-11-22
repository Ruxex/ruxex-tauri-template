use super::*;

pub(super) fn xml_boolean(
    attributes: &std::collections::HashMap<String, String>,
    key: &str,
    default: bool,
) -> Option<bool> {
    match attributes.get(key).map(String::as_str) {
        None => Some(default),
        Some("1") | Some("true") => Some(true),
        Some("0") | Some("false") => Some(false),
        Some(_) => None,
    }
}

pub(super) fn conditional_threshold(block: &str) -> Option<Value> {
    let open_end = block.find('>')?;
    let attributes = ooxml::parse_attributes(block["<cfvo".len()..open_end].trim_end_matches('/'));
    if attributes
        .keys()
        .any(|key| !["type", "val", "gte"].contains(&key.as_str()))
        || !xml_boolean(&attributes, "gte", true)?
    {
        return None;
    }
    let kind = attributes.get("type")?;
    if !["min", "max", "num", "percent", "percentile"].contains(&kind.as_str()) {
        return None;
    }
    if matches!(kind.as_str(), "min" | "max") {
        if attributes
            .get("val")
            .is_some_and(|value| value.parse::<f64>().ok() != Some(0.0))
        {
            return None;
        }
        return Some(json!({"type": kind}));
    }
    let value = attributes.get("val")?.parse::<f64>().ok()?;
    if !value.is_finite()
        || (matches!(kind.as_str(), "percent" | "percentile") && !(0.0..=100.0).contains(&value))
    {
        return None;
    }
    Some(json!({"type": kind, "value": value}))
}

pub(super) fn conditional_visual_rule(
    source_kind: &str,
    rule_block: &str,
) -> Option<serde_json::Map<String, Value>> {
    let mut output = serde_json::Map::new();
    match source_kind {
        "colorScale" => {
            let blocks = xml_blocks(rule_block, "colorScale");
            if blocks.len() != 1 {
                return None;
            }
            let thresholds = xml_blocks(blocks[0], "cfvo")
                .iter()
                .map(|block| conditional_threshold(block))
                .collect::<Option<Vec<_>>>()?;
            let colors = xml_blocks(blocks[0], "color")
                .iter()
                .map(|block| dxf_color(block))
                .collect::<Option<Vec<_>>>()?;
            if !matches!(colors.len(), 2 | 3) || thresholds.len() != colors.len() {
                return None;
            }
            output.insert("colors".to_owned(), json!(colors));
            output.insert("thresholds".to_owned(), json!(thresholds));
        }
        "dataBar" => {
            let blocks = xml_blocks(rule_block, "dataBar");
            if blocks.len() != 1 {
                return None;
            }
            let open_end = blocks[0].find('>')?;
            let attributes = ooxml::parse_attributes(
                &blocks[0]["<dataBar".len()..open_end].trim_end_matches('/'),
            );
            if attributes.keys().any(|key| {
                !["minLength", "maxLength", "showValue", "gradient"].contains(&key.as_str())
            }) || attributes
                .get("minLength")
                .is_some_and(|value| value != "0")
                || attributes
                    .get("maxLength")
                    .is_some_and(|value| value != "100")
            {
                return None;
            }
            let show_value = xml_boolean(&attributes, "showValue", true)?;
            let gradient = xml_boolean(&attributes, "gradient", true)?;
            let thresholds = xml_blocks(blocks[0], "cfvo")
                .iter()
                .map(|block| conditional_threshold(block))
                .collect::<Option<Vec<_>>>()?;
            let colors = xml_blocks(blocks[0], "color");
            if thresholds.len() != 2 || colors.len() != 1 {
                return None;
            }
            output.insert("color".to_owned(), json!(dxf_color(colors[0])?));
            output.insert("showValue".to_owned(), json!(show_value));
            output.insert("gradient".to_owned(), json!(gradient));
            output.insert("thresholds".to_owned(), json!(thresholds));
            let mut residual = blocks[0].to_owned();
            for child in ["cfvo", "color", "extLst"] {
                for block in xml_blocks(blocks[0], child) {
                    residual = residual.replacen(block, "", 1);
                }
            }
            let residual = residual[open_end + 1..].trim_end_matches("</dataBar>");
            if residual.contains('<') {
                return None;
            }
        }
        "iconSet" => {
            let blocks = xml_blocks(rule_block, "iconSet");
            if blocks.len() != 1 {
                return None;
            }
            let open_end = blocks[0].find('>')?;
            let attributes = ooxml::parse_attributes(
                &blocks[0]["<iconSet".len()..open_end].trim_end_matches('/'),
            );
            if attributes
                .keys()
                .any(|key| !["iconSet", "showValue", "reverse"].contains(&key.as_str()))
            {
                return None;
            }
            // OOXML omits the attribute when the default three traffic lights are used.
            let source_name = attributes
                .get("iconSet")
                .map(String::as_str)
                .unwrap_or("3TrafficLights1");
            let (icon_name, icon_count, legacy) = match source_name {
                "3Arrows" => ("3Arrows", 3, false),
                "4Arrows" => ("4Arrows", 4, false),
                "5Arrows" => ("5Arrows", 5, false),
                "3ArrowsGray" => ("3ArrowsGray", 3, false),
                "4ArrowsGray" => ("4ArrowsGray", 4, false),
                "5ArrowsGray" => ("5ArrowsGray", 5, false),
                "3TrafficLights" | "3TrafficLights1" => ("3TrafficLights1", 3, false),
                "3Signs" => ("3Signs", 3, false),
                "4RedToBlack" => ("4RedToBlack", 4, false),
                "3TrafficLights2" => ("3TrafficLights2", 3, false),
                "4TrafficLights" => ("4TrafficLights", 4, false),
                "3Symbols" => ("3Symbols", 3, false),
                "3Flags" => ("3Flags", 3, false),
                "3Symbols2" => ("3Symbols2", 3, false),
                "5Quarters" => ("5Quarters", 5, false),
                "4Rating" => ("4Rating", 4, false),
                "5Rating" => ("5Rating", 5, false),
                "3Stars" => ("threeStars", 3, true),
                "3Triangles" => ("threeTriangles", 3, true),
                "5Boxes" => ("fiveBoxes", 5, true),
                "4Histograms" => ("fourHistograms", 4, true),
                "5Histograms" => ("fiveHistograms", 5, true),
                "5QuartersLegacy" => ("fiveQuadrants", 5, true),
                _ => return None,
            };
            let show_value = xml_boolean(&attributes, "showValue", true)?;
            let reverse = xml_boolean(&attributes, "reverse", false)?;
            let raw_thresholds = xml_blocks(blocks[0], "cfvo");
            let thresholds = raw_thresholds
                .iter()
                .map(|block| conditional_threshold(block))
                .collect::<Option<Vec<_>>>()?;
            if !thresholds.is_empty() && thresholds.len() != icon_count {
                return None;
            }
            output.insert(
                if legacy { "iconType" } else { "iconSet" }.to_owned(),
                json!(icon_name),
            );
            output.insert(
                if legacy { "iconOnly" } else { "showValue" }.to_owned(),
                json!(!show_value),
            );
            if !legacy {
                output.insert("showValue".to_owned(), json!(show_value));
            }
            output.insert("reverse".to_owned(), json!(reverse));
            if !thresholds.is_empty() {
                output.insert("thresholds".to_owned(), json!(thresholds));
            }
            let mut residual = blocks[0].to_owned();
            for block in raw_thresholds {
                residual = residual.replacen(block, "", 1);
            }
            let residual = residual[open_end + 1..].trim_end_matches("</iconSet>");
            if residual.contains('<') {
                return None;
            }
        }
        _ => return None,
    }
    Some(output)
}
