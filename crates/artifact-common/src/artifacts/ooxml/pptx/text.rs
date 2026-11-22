use serde_json::{Value, json};
use std::collections::HashMap;

use crate::ooxml;

pub(super) fn presentation_text_runs(
    shape: &str,
    relationships: &HashMap<String, (String, String)>,
    slide_order: &HashMap<String, u64>,
) -> Vec<Value> {
    ooxml::blocks(shape, "a:p")
        .into_iter()
        .filter_map(|paragraph| {
            let runs = ooxml::blocks(&paragraph, "a:r")
                .into_iter()
                .filter_map(|run| {
                    let text = ooxml::text_values(&run, "a:t").join("");
                    if text.is_empty() {
                        return None;
                    }
                    let mut style = serde_json::Map::new();
                    if let Some(properties) = ooxml::blocks(&run, "a:rPr").first() {
                        if let Some(attributes) = ooxml::elements(properties, "a:rPr").first() {
                            if let Some(size) = attributes
                                .get("sz")
                                .and_then(|value| value.parse::<f64>().ok())
                            {
                                style.insert(
                                    "fontSize".into(),
                                    json!(format!("{}pt", size / 100.0)),
                                );
                            }
                            if attributes
                                .get("b")
                                .is_some_and(|value| value == "1" || value == "true")
                            {
                                style.insert("bold".into(), json!(true));
                            }
                            if attributes
                                .get("i")
                                .is_some_and(|value| value == "1" || value == "true")
                            {
                                style.insert("italic".into(), json!(true));
                            }
                            if let Some(underline) = attributes.get("u").filter(|value| value.as_str() != "none") {
                                style.insert("underline".into(), json!(underline));
                            }
                        }
                        if let Some(color) = ooxml::elements(properties, "a:srgbClr")
                            .first()
                            .and_then(|attributes| attributes.get("val"))
                        {
                            style.insert("color".into(), json!(format!("#{color}")));
                        }
                        if let Some(font) = ooxml::elements(properties, "a:latin")
                            .first()
                            .and_then(|attributes| attributes.get("typeface"))
                        {
                            style.insert("typeface".into(), json!(font));
                        }
                    }
                    let link_attributes = ooxml::elements(&run, "a:hlinkClick");
                    let link = link_attributes.first().and_then(|attributes| {
                        let action = attributes.get("action").filter(|value| !value.is_empty());
                        let relationship = attributes
                            .get("r:id")
                            .and_then(|id| relationships.get(id));
                        if let Some((uri, _mode)) = relationship.filter(|(_, mode)| mode == "External") {
                            let mut link = json!({"uri":uri,"isExternal":true});
                            if let Some(action) = action { link["action"] = json!(action); }
                            return Some(link);
                        }
                        let target = relationship.map(|(target, _)| target);
                        let target_slide = target
                            .and_then(|target| std::path::Path::new(target).file_name())
                            .and_then(|value| value.to_str())
                            .and_then(|name| slide_order.get(name));
                        if let (Some(slide), Some(action)) = (target_slide, action) {
                            return Some(json!({"uri":format!("slide:{slide}"),"isExternal":false,"action":action}));
                        }
                        action.map(|action| json!({"uri":action,"isExternal":false,"action":action}))
                    });
                    let mut result = json!({"run": text});
                    if !style.is_empty() {
                        result["style"] = json!(style);
                    }
                    if let Some(link) = link {
                        result["link"] = link;
                    }
                    Some(result)
                })
                .collect::<Vec<_>>();
            if runs.is_empty() {
                return None;
            }
            let mut result = json!({"runs": runs});
            if let Some(attributes) = ooxml::elements(&paragraph, "a:pPr").first() {
                for (source, target) in [("marL", "marginLeft"), ("indent", "indent")] {
                    if let Some(value) = attributes
                        .get(source)
                        .and_then(|value| value.parse::<f64>().ok())
                    {
                        result[target] = json!(value / 9525.0);
                    }
                }
            }
            if let Some(character) = ooxml::elements(&paragraph, "a:buChar")
                .first()
                .and_then(|attributes| attributes.get("char"))
            {
                if let Some(character) = decode_xml_character(character) {
                    result["bulletCharacter"] = json!(character.to_string());
                }
            }
            for (tag, target) in [("a:spcBef", "spaceBefore"), ("a:spcAft", "spaceAfter")] {
                if let Some(spacing) = ooxml::blocks(&paragraph, tag).first() {
                    if let Some(value) = ooxml::elements(spacing, "a:spcPts")
                        .first()
                        .and_then(|spacing| spacing.get("val"))
                        .and_then(|value| value.parse::<f64>().ok())
                    {
                        result[target] = json!(value / 100.0 * (4.0 / 3.0));
                    }
                }
            }
            Some(result)
        })
        .collect()
}

fn decode_xml_character(value: &str) -> Option<char> {
    if let Some(hex) = value
        .strip_prefix("&#x")
        .and_then(|value| value.strip_suffix(';'))
    {
        return u32::from_str_radix(hex, 16).ok().and_then(char::from_u32);
    }
    if let Some(decimal) = value
        .strip_prefix("&#")
        .and_then(|value| value.strip_suffix(';'))
    {
        return decimal.parse::<u32>().ok().and_then(char::from_u32);
    }
    match value {
        "&amp;" => Some('&'),
        "&lt;" => Some('<'),
        "&gt;" => Some('>'),
        "&quot;" => Some('"'),
        "&apos;" => Some('\''),
        value => value.chars().next(),
    }
}
