use ruxex_artifact_common::ArtifactError;
use serde_json::Value;

use super::reject_unknown_fields;
use super::xml::{XmlContent, XmlElement, collect_element_paths, element_at_path_mut};

pub(super) const PPR_ORDER: &[&str] = &[
    "pStyle",
    "keepNext",
    "keepLines",
    "pageBreakBefore",
    "framePr",
    "widowControl",
    "numPr",
    "suppressLineNumbers",
    "pBdr",
    "shd",
    "tabs",
    "suppressAutoHyphens",
    "kinsoku",
    "wordWrap",
    "overflowPunct",
    "topLinePunct",
    "autoSpaceDE",
    "autoSpaceDN",
    "bidi",
    "adjustRightInd",
    "snapToGrid",
    "spacing",
    "ind",
    "contextualSpacing",
    "mirrorIndents",
    "jc",
    "textDirection",
    "textAlignment",
    "textboxTightWrap",
    "outlineLvl",
    "divId",
    "cnfStyle",
    "rPr",
    "sectPr",
    "pPrChange",
];

const BUILTIN_STYLES: &[(&str, &str)] = &[
    ("normal", "Normal"),
    ("title", "Title"),
    ("subtitle", "Subtitle"),
    ("heading 1", "Heading1"),
    ("heading1", "Heading1"),
    ("heading 2", "Heading2"),
    ("heading2", "Heading2"),
    ("heading 3", "Heading3"),
    ("heading3", "Heading3"),
    ("heading 4", "Heading4"),
    ("heading4", "Heading4"),
    ("heading 5", "Heading5"),
    ("heading5", "Heading5"),
    ("heading 6", "Heading6"),
    ("heading6", "Heading6"),
    ("heading 7", "Heading7"),
    ("heading7", "Heading7"),
    ("heading 8", "Heading8"),
    ("heading8", "Heading8"),
    ("heading 9", "Heading9"),
    ("heading9", "Heading9"),
    ("caption", "Caption"),
    ("quote", "Quote"),
    ("intense quote", "IntenseQuote"),
    ("list paragraph", "ListParagraph"),
    ("no spacing", "NoSpacing"),
    ("body text", "BodyText"),
    ("header", "Header"),
    ("footer", "Footer"),
    ("footnote text", "FootnoteText"),
    ("endnote text", "EndnoteText"),
];

pub(super) fn format_paragraph(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    let allowed = [
        "op",
        "part",
        "contains",
        "style",
        "alignment",
        "spacingBefore",
        "spacingAfter",
        "keepWithNext",
        "pageBreakBefore",
    ];
    reject_unknown_fields(operation, &allowed, "format_paragraph")?;
    let substring = operation
        .get("contains")
        .and_then(Value::as_str)
        .filter(|substring| !substring.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "format_paragraph requires a nonempty contains substring",
            )
        })?;
    let matches = body
        .child_indices("p")
        .into_iter()
        .filter(|index| {
            matches!(&body.children[*index], XmlContent::Element(paragraph) if paragraph.text_content().contains(substring))
        })
        .collect::<Vec<_>>();
    if matches.len() != 1 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!(
                "format_paragraph target must match exactly one top-level paragraph; found {}",
                matches.len()
            ),
        ));
    }
    let XmlContent::Element(paragraph) = &mut body.children[matches[0]] else {
        unreachable!()
    };
    if ![
        "style",
        "alignment",
        "spacingBefore",
        "spacingAfter",
        "keepWithNext",
        "pageBreakBefore",
    ]
    .iter()
    .any(|key| operation.contains_key(*key))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "format_paragraph must specify at least one formatting property",
        ));
    }
    let properties = paragraph.ensure_child_ordered("pPr", &[]);
    if let Some(style) = operation.get("style") {
        let style = style_id(style)?;
        properties
            .ensure_child_ordered("pStyle", PPR_ORDER)
            .set_attr("w:val", style);
    }
    if let Some(alignment) = operation.get("alignment") {
        let alignment = validate_alignment(alignment)?;
        properties
            .ensure_child_ordered("jc", PPR_ORDER)
            .set_attr("w:val", alignment);
    }
    if operation.contains_key("spacingBefore") || operation.contains_key("spacingAfter") {
        let spacing = properties.ensure_child_ordered("spacing", PPR_ORDER);
        for (key, attribute) in [("spacingBefore", "w:before"), ("spacingAfter", "w:after")] {
            if let Some(value) = operation.get(key) {
                let value = nonnegative_integer(value, key)?;
                spacing.set_attr(attribute, value.to_string());
            }
        }
    }
    for (key, local) in [
        ("keepWithNext", "keepNext"),
        ("pageBreakBefore", "pageBreakBefore"),
    ] {
        if let Some(value) = operation.get(key) {
            let value = value.as_bool().ok_or_else(|| {
                ArtifactError::new("invalid_arguments", format!("{key} must be a JSON boolean"))
            })?;
            properties
                .ensure_child_ordered(local, PPR_ORDER)
                .set_attr("w:val", if value { "1" } else { "0" });
        }
    }
    Ok(())
}

const SECTPR_ORDER: &[&str] = &[
    "headerReference",
    "footerReference",
    "footnotePr",
    "endnotePr",
    "type",
    "pgSz",
    "pgMar",
    "paperSrc",
    "pgBorders",
    "lnNumType",
    "pgNumType",
    "cols",
    "formProt",
    "vAlign",
    "noEndnote",
    "titlePg",
    "textDirection",
    "bidi",
    "rtlGutter",
    "docGrid",
];

pub(super) fn set_section_layout(
    root: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    const ALLOWED: &[&str] = &[
        "op",
        "part",
        "sectionIndex",
        "orientation",
        "pageWidthDxa",
        "pageHeightDxa",
        "marginsDxa",
    ];
    reject_unknown_fields(operation, ALLOWED, "set_section_layout")?;
    let section_index = operation
        .get("sectionIndex")
        .and_then(Value::as_u64)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "sectionIndex must be a nonnegative integer",
            )
        })? as usize;
    if !["orientation", "pageWidthDxa", "pageHeightDxa", "marginsDxa"]
        .iter()
        .any(|key| operation.contains_key(*key))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "set_section_layout must specify at least one layout property",
        ));
    }
    let mut section_paths = Vec::new();
    collect_element_paths(root, "sectPr", &mut Vec::new(), &mut section_paths);
    let path = section_paths.get(section_index).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!("sectionIndex {section_index} is out of range"),
        )
    })?;
    let section = element_at_path_mut(root, path)
        .ok_or_else(|| ArtifactError::new("invalid_ooxml_xml", "section path is invalid"))?;
    if let Some(value) = operation.get("orientation") {
        let orientation = value.as_str().map(str::to_lowercase).ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "orientation must be portrait or landscape",
            )
        })?;
        if !["portrait", "landscape"].contains(&orientation.as_str()) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "orientation must be portrait or landscape",
            ));
        }
        section
            .ensure_child_ordered("pgSz", SECTPR_ORDER)
            .set_attr("w:orient", orientation);
    }
    if operation.contains_key("pageWidthDxa") || operation.contains_key("pageHeightDxa") {
        let page_size = section.ensure_child_ordered("pgSz", SECTPR_ORDER);
        for (key, attribute) in [("pageWidthDxa", "w:w"), ("pageHeightDxa", "w:h")] {
            if let Some(value) = operation.get(key) {
                let value = value.as_u64().filter(|value| *value > 0).ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_arguments",
                        format!("{key} must be a positive integer in DXA"),
                    )
                })?;
                page_size.set_attr(attribute, value.to_string());
            }
        }
    }
    if let Some(margins) = operation.get("marginsDxa") {
        let margins = margins
            .as_object()
            .filter(|margins| !margins.is_empty())
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "marginsDxa must be a nonempty object of supported DXA margins",
                )
            })?;
        const MARGIN_NAMES: &[&str] = &[
            "top", "bottom", "left", "right", "header", "footer", "gutter",
        ];
        if let Some(name) = margins
            .keys()
            .find(|name| !MARGIN_NAMES.contains(&name.as_str()))
        {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unsupported margin name: {name}"),
            ));
        }
        let page_margins = section.ensure_child_ordered("pgMar", SECTPR_ORDER);
        for (name, value) in margins {
            let value = value.as_u64().ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    format!("margin {name} must be a nonnegative integer in DXA"),
                )
            })?;
            page_margins.set_attr(&format!("w:{name}"), value.to_string());
        }
    }
    Ok(())
}

pub(super) fn insert_paragraph_after(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    const ALLOWED: &[&str] = &["op", "part", "contains", "text", "style"];
    reject_unknown_fields(operation, ALLOWED, "insert_paragraph_after")?;
    let substring = operation
        .get("contains")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "insert_paragraph_after requires a nonempty contains substring",
            )
        })?;
    let matches = body
        .child_indices("p")
        .into_iter()
        .filter(|index| matches!(&body.children[*index], XmlContent::Element(paragraph) if paragraph.text_content().contains(substring)))
        .collect::<Vec<_>>();
    if matches.len() != 1 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!(
                "insert_paragraph_after target must match exactly one top-level paragraph; found {}",
                matches.len()
            ),
        ));
    }
    let text = operation
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "insert_paragraph_after requires text as a string",
            )
        })?;
    let mut paragraph = XmlElement {
        name: "w:p".to_owned(),
        attributes: Vec::new(),
        children: Vec::new(),
    };
    if let Some(style) = operation.get("style") {
        let style = style_id(style)?;
        paragraph
            .ensure_child_ordered("pPr", &[])
            .ensure_child_ordered("pStyle", PPR_ORDER)
            .set_attr("w:val", style);
    }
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
    paragraph.children.push(XmlContent::Element(run));
    body.children
        .insert(matches[0] + 1, XmlContent::Element(paragraph));
    Ok(())
}

fn nonnegative_integer(value: &Value, name: &str) -> Result<u64, ArtifactError> {
    value.as_u64().ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!("{name} must be a nonnegative integer in DXA"),
        )
    })
}

fn style_id(value: &Value) -> Result<String, ArtifactError> {
    let style = value.as_str().ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            "style must be a built-in paragraph style name",
        )
    })?;
    let key = style.trim().to_lowercase();
    BUILTIN_STYLES
        .iter()
        .find_map(|(name, id)| (*name == key).then_some((*id).to_owned()))
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                format!("unsupported built-in paragraph style: {style:?}"),
            )
        })
}

pub(super) fn validate_alignment(value: &Value) -> Result<String, ArtifactError> {
    let alignment = value
        .as_str()
        .ok_or_else(|| ArtifactError::new("invalid_arguments", "alignment must be a string"))?;
    let alignment = alignment.trim().to_lowercase();
    if [
        "left",
        "center",
        "right",
        "both",
        "distribute",
        "start",
        "end",
    ]
    .contains(&alignment.as_str())
    {
        Ok(alignment)
    } else {
        Err(ArtifactError::new(
            "invalid_arguments",
            format!("unsupported paragraph alignment: {alignment:?}"),
        ))
    }
}
