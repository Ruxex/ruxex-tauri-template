use ruxex_artifact_common::ArtifactError;
use serde_json::Value;

use super::reject_unknown_fields;
use super::xml::{XmlContent, XmlElement, element_at_path, element_at_path_mut};

const RPR_ORDER: &[&str] = &[
    "rStyle",
    "rFonts",
    "b",
    "bCs",
    "i",
    "iCs",
    "caps",
    "smallCaps",
    "strike",
    "dstrike",
    "outline",
    "shadow",
    "emboss",
    "imprint",
    "noProof",
    "snapToGrid",
    "vanish",
    "webHidden",
    "color",
    "spacing",
    "w",
    "kern",
    "position",
    "sz",
    "szCs",
    "highlight",
    "u",
    "effect",
    "bdr",
    "shd",
    "fitText",
    "vertAlign",
    "rtl",
    "cs",
    "em",
    "lang",
    "eastAsianLayout",
    "specVanish",
    "oMath",
    "rPrChange",
];

pub(super) fn text_run(text: &str) -> XmlElement {
    let mut run = XmlElement {
        name: "w:r".to_owned(),
        attributes: Vec::new(),
        children: Vec::new(),
    };
    let mut text_element = XmlElement {
        name: "w:t".to_owned(),
        attributes: Vec::new(),
        children: vec![XmlContent::Text(text.to_owned())],
    };
    if text.starts_with(' ') || text.ends_with(' ') {
        text_element.set_attr("xml:space", "preserve");
    }
    run.children.push(XmlContent::Element(text_element));
    run
}

pub(super) fn format_run(
    root: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    const ALLOWED: &[&str] = &[
        "op",
        "part",
        "contains",
        "bold",
        "italic",
        "fontFace",
        "fontSizePt",
        "color",
    ];
    reject_unknown_fields(operation, ALLOWED, "format_run")?;
    let substring = operation
        .get("contains")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "format_run requires a nonempty contains substring",
            )
        })?;
    let formatting = operation
        .iter()
        .filter(|(key, _)| !matches!(key.as_str(), "op" | "part" | "contains"))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect::<serde_json::Map<_, _>>();
    if formatting.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_run must specify at least one formatting property",
        ));
    }
    let mut matches = Vec::<(Vec<usize>, String, usize)>::new();
    collect_run_matches(root, &mut Vec::new(), substring, &mut matches)?;
    if matches.len() != 1 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!(
                "format_run target must be fully contained in one unique run; found {}",
                matches.len()
            ),
        ));
    }
    let (path, text, match_at) = matches.pop().unwrap();
    let original = element_at_path(root, &path).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "format_run target path is invalid")
    })?;
    if !original.is_word("r") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_run target is not a run",
        ));
    }
    if original.children.iter().any(|child| matches!(child, XmlContent::Element(element) if !element.is_word("rPr") && !element.is_word("t"))) {
        return Err(ArtifactError::new("invalid_arguments", "format_run refuses runs with non-text content"));
    }
    if original.child_indices("rPr").len() > 1 || original.child_indices("t").is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_run requires a simple text run",
        ));
    }
    if path.is_empty() {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_run target is inside unsupported markup",
        ));
    }
    let parent = element_at_path(root, &path[..path.len() - 1]).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "format_run parent path is invalid")
    })?;
    if !parent.is_word("p") && !parent.is_word("hyperlink") {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_run target is inside unsupported markup",
        ));
    }
    let original = original.clone();
    let end = match_at + substring.len();
    let mut replacements = Vec::<XmlContent>::new();
    if match_at > 0 {
        replacements.push(XmlContent::Element(clone_run(
            &original,
            &text[..match_at],
            None,
        )?));
    }
    replacements.push(XmlContent::Element(clone_run(
        &original,
        &text[match_at..end],
        Some(&formatting),
    )?));
    if end < text.len() {
        replacements.push(XmlContent::Element(clone_run(
            &original,
            &text[end..],
            None,
        )?));
    }
    let parent = element_at_path_mut(root, &path[..path.len() - 1]).ok_or_else(|| {
        ArtifactError::new("invalid_ooxml_xml", "format_run parent path is invalid")
    })?;
    let run_index = *path.last().unwrap();
    parent.children.splice(run_index..=run_index, replacements);
    Ok(())
}

fn collect_run_matches(
    element: &XmlElement,
    path: &mut Vec<usize>,
    substring: &str,
    matches: &mut Vec<(Vec<usize>, String, usize)>,
) -> Result<(), ArtifactError> {
    for (index, child) in element.children.iter().enumerate() {
        let XmlContent::Element(child) = child else {
            continue;
        };
        path.push(index);
        if child.is_word("r") {
            let text = child
                .children
                .iter()
                .filter_map(|item| match item {
                    XmlContent::Element(text) if text.is_word("t") => Some(text.text_content()),
                    _ => None,
                })
                .collect::<String>();
            let positions = text
                .match_indices(substring)
                .map(|(at, _)| at)
                .collect::<Vec<_>>();
            if positions.len() > 1 {
                return Err(ArtifactError::new(
                    "invalid_arguments",
                    "format_run substring must occur exactly once within its run",
                ));
            }
            if let Some(at) = positions.first() {
                matches.push((path.clone(), text, *at));
            }
        }
        collect_run_matches(child, path, substring, matches)?;
        path.pop();
    }
    Ok(())
}

fn clone_run(
    original: &XmlElement,
    text: &str,
    formatting: Option<&serde_json::Map<String, Value>>,
) -> Result<XmlElement, ArtifactError> {
    let mut run = XmlElement {
        name: original.name.clone(),
        attributes: original.attributes.clone(),
        children: Vec::new(),
    };
    let mut properties = original.first_child("rPr").cloned();
    if let Some(formatting) = formatting {
        if properties.is_none() {
            properties = Some(XmlElement {
                name: "w:rPr".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            });
        }
        format_run_properties(properties.as_mut().unwrap(), formatting)?;
    }
    if let Some(properties) = properties {
        run.children.push(XmlContent::Element(properties));
    }
    let mut text_element = XmlElement {
        name: "w:t".to_owned(),
        attributes: Vec::new(),
        children: vec![XmlContent::Text(text.to_owned())],
    };
    if text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) {
        text_element.set_attr("xml:space", "preserve");
    }
    run.children.push(XmlContent::Element(text_element));
    Ok(run)
}

fn format_run_properties(
    properties: &mut XmlElement,
    formatting: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    for (key, local) in [("bold", "b"), ("italic", "i")] {
        if let Some(value) = formatting.get(key) {
            let value = value.as_bool().ok_or_else(|| {
                ArtifactError::new("invalid_arguments", format!("{key} must be a JSON boolean"))
            })?;
            properties
                .ensure_child_ordered(local, RPR_ORDER)
                .set_attr("w:val", if value { "1" } else { "0" });
        }
    }
    if let Some(value) = formatting.get("fontFace") {
        let face = value
            .as_str()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| {
                ArtifactError::new("invalid_arguments", "fontFace must be a nonempty string")
            })?;
        let fonts = properties.ensure_child_ordered("rFonts", RPR_ORDER);
        fonts.attributes.retain(|(name, _)| {
            !["asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"]
                .contains(&name.rsplit(':').next().unwrap_or(name))
        });
        for attribute in ["ascii", "hAnsi", "eastAsia", "cs"] {
            fonts.set_attr(&format!("w:{attribute}"), face.trim());
        }
    }
    if let Some(value) = formatting.get("fontSizePt") {
        let size = value
            .as_f64()
            .filter(|value| value.is_finite() && *value > 0.0)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "fontSizePt must be a positive finite number",
                )
            })?;
        let half_points = ((size * 2.0).round() as u64).max(1).to_string();
        for local in ["sz", "szCs"] {
            properties
                .ensure_child_ordered(local, RPR_ORDER)
                .set_attr("w:val", half_points.clone());
        }
    }
    if let Some(value) = formatting.get("color") {
        let color = value
            .as_str()
            .ok_or_else(|| {
                ArtifactError::new("invalid_arguments", "color must be a 6-digit RGB string")
            })?
            .trim_start_matches('#');
        if color.len() != 6 || !color.chars().all(|character| character.is_ascii_hexdigit()) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "color must be a 6-digit RGB string",
            ));
        }
        let color_element = properties.ensure_child_ordered("color", RPR_ORDER);
        color_element.attributes.retain(|(name, _)| {
            !["themeColor", "themeTint", "themeShade"]
                .contains(&name.rsplit(':').next().unwrap_or(name))
        });
        color_element.set_attr("w:val", color.to_ascii_uppercase());
    }
    Ok(())
}
