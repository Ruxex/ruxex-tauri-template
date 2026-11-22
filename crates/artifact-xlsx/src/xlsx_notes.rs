use super::*;
use crate::xlsx_reader::read_xlsx_zip_text;
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Default)]
struct SheetNotes {
    notes: Vec<Value>,
    supported_parts: Vec<String>,
}

fn worksheet_part_path(
    input_path: &str,
    sheet_index: usize,
) -> Result<Option<String>, ArtifactError> {
    let workbook = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let Some(sheet) = ooxml::elements(&workbook, "sheet")
        .get(sheet_index)
        .cloned()
    else {
        return Ok(None);
    };
    let Some(relationship_id) = sheet.get("r:id") else {
        return Ok(None);
    };
    let relationships =
        read_xlsx_zip_text(input_path, "xl/_rels/workbook.xml.rels")?.unwrap_or_default();
    let target = ooxml::elements(&relationships, "Relationship")
        .into_iter()
        .find(|relationship| relationship.get("Id") == Some(relationship_id))
        .and_then(|relationship| relationship.get("Target").cloned());
    Ok(target.map(|target| ooxml::normalize_target(&target, "xl")))
}

fn relationship_paths(
    input_path: &str,
    sheet_index: usize,
) -> Result<Vec<(String, String)>, ArtifactError> {
    let Some(sheet_path) = worksheet_part_path(input_path, sheet_index)? else {
        return Ok(Vec::new());
    };
    let Some(parent) = Path::new(&sheet_path).parent() else {
        return Ok(Vec::new());
    };
    let filename = Path::new(&sheet_path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let relationship_path = format!("{}/_rels/{filename}.rels", parent.display());
    let relationships = read_xlsx_zip_text(input_path, &relationship_path)?.unwrap_or_default();
    Ok(ooxml::elements(&relationships, "Relationship")
        .into_iter()
        .filter_map(|relationship| {
            let kind = relationship.get("Type")?;
            let target = relationship.get("Target")?;
            let part = ooxml::normalize_target(target, "xl/worksheets");
            Some((kind.clone(), part))
        })
        .collect())
}

fn plain_comment_text(comment: &str, author: &str) -> String {
    let text = ooxml::text_values(comment, "t").concat();
    let prefix = format!("{author}:\n");
    let crlf_prefix = format!("{author}:\r\n");
    text.strip_prefix(&crlf_prefix)
        .or_else(|| text.strip_prefix(&prefix))
        .unwrap_or(&text)
        .to_owned()
}

fn elements_are_supported(xml: &str, allowed_elements: &[&str]) -> bool {
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find('<') {
        let start = cursor + offset + 1;
        let name_start = start + usize::from(xml[start..].starts_with('/'));
        let name_end = xml[name_start..]
            .find(|character: char| {
                character.is_whitespace() || character == '/' || character == '>'
            })
            .map(|offset| name_start + offset)
            .unwrap_or(xml.len());
        if name_end > name_start && !allowed_elements.contains(&&xml[name_start..name_end]) {
            return false;
        }
        cursor = xml[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .unwrap_or(xml.len());
    }
    true
}

fn comments_use_supported_markup(xml: &str) -> bool {
    let allowed_elements = [
        "?xml",
        "comments",
        "authors",
        "author",
        "commentList",
        "comment",
        "text",
        "r",
        "rPr",
        "t",
        "b",
        "sz",
        "color",
        "rFont",
        "family",
    ];
    if !elements_are_supported(xml, &allowed_elements) {
        return false;
    }
    let allowed_run_styles = [
        "<rPr><b/><szval=\"8\"/><colorindexed=\"81\"/><rFontval=\"Tahoma\"/><familyval=\"2\"/></rPr>",
        "<rPr><szval=\"8\"/><colorindexed=\"81\"/><rFontval=\"Tahoma\"/><familyval=\"2\"/></rPr>",
    ];
    ooxml::blocks(xml, "comment").into_iter().all(|comment| {
        let opening = comment
            .strip_prefix("<comment")
            .and_then(|value| value.split_once('>'))
            .map(|(attributes, _)| ooxml::parse_attributes(attributes))
            .unwrap_or_default();
        if opening
            .keys()
            .any(|key| !["ref", "authorId"].contains(&key.as_str()))
            || ooxml::blocks(&comment, "text").len() != 1
        {
            return false;
        }
        ooxml::blocks(&comment, "rPr").into_iter().all(|style| {
            let compact = style
                .chars()
                .filter(|character| !character.is_whitespace())
                .collect::<String>();
            allowed_run_styles.contains(&compact.as_str())
        })
    })
}

fn comment_notes(
    input_path: &str,
    comments_path: &str,
) -> Result<(Vec<Value>, BTreeMap<String, String>), ArtifactError> {
    let Some(xml) = read_xlsx_zip_text(input_path, comments_path)? else {
        return Ok((Vec::new(), BTreeMap::new()));
    };
    if !comments_use_supported_markup(&xml) {
        return Ok((Vec::new(), BTreeMap::new()));
    }
    let authors = ooxml::text_values(&xml, "author");
    let mut notes = Vec::new();
    let mut locations = BTreeMap::new();
    for comment in ooxml::blocks(&xml, "comment") {
        let opening = comment
            .strip_prefix("<comment")
            .and_then(|value| value.split_once('>'))
            .map(|(attributes, _)| ooxml::parse_attributes(attributes))
            .unwrap_or_default();
        let Some(cell) = opening.get("ref").filter(|value| !value.is_empty()) else {
            return Ok((Vec::new(), BTreeMap::new()));
        };
        let Some(author_index) = opening
            .get("authorId")
            .and_then(|value| value.parse::<usize>().ok())
        else {
            return Ok((Vec::new(), BTreeMap::new()));
        };
        let Some(author) = authors.get(author_index) else {
            return Ok((Vec::new(), BTreeMap::new()));
        };
        let Ok(range) = parse_a1_range(cell) else {
            return Ok((Vec::new(), BTreeMap::new()));
        };
        if range.first_row != range.last_row || range.first_col != range.last_col {
            return Ok((Vec::new(), BTreeMap::new()));
        }
        let text = plain_comment_text(&comment, author);
        notes.push(json!({ "cell": cell, "text": text, "author": author }));
        locations.insert(
            cell.to_ascii_uppercase(),
            format!("{},{}", range.first_row, range.first_col),
        );
    }
    Ok((notes, locations))
}

fn vml_note_shapes_match(
    input_path: &str,
    vml_path: &str,
    locations: &BTreeMap<String, String>,
) -> Result<bool, ArtifactError> {
    let Some(xml) = read_xlsx_zip_text(input_path, vml_path)? else {
        return Ok(false);
    };
    let allowed_elements = [
        "xml",
        "o:shapelayout",
        "o:idmap",
        "v:shapetype",
        "v:stroke",
        "v:path",
        "v:shape",
        "v:fill",
        "v:shadow",
        "v:textbox",
        "div",
        "x:ClientData",
        "x:MoveWithCells",
        "x:SizeWithCells",
        "x:Anchor",
        "x:AutoFill",
        "x:Row",
        "x:Column",
    ];
    if !elements_are_supported(&xml, &allowed_elements) {
        return Ok(false);
    }
    let shapes = ooxml::blocks(&xml, "v:shape");
    let clients = ooxml::blocks(&xml, "x:ClientData");
    if shapes.len() != clients.len() || clients.len() != locations.len() {
        return Ok(false);
    }
    let mut found = BTreeMap::new();
    for (shape, client) in shapes.iter().zip(clients) {
        let shape_attributes = shape
            .strip_prefix("<v:shape")
            .and_then(|value| value.split_once('>'))
            .map(|(attributes, _)| ooxml::parse_attributes(attributes))
            .unwrap_or_default();
        let Some(style) = shape_attributes.get("style") else {
            return Ok(false);
        };
        let style = style
            .split(';')
            .filter_map(|item| item.split_once(':'))
            .map(|(name, value)| (name.trim(), value.trim()))
            .collect::<BTreeMap<_, _>>();
        if style.get("width") != Some(&"96pt")
            || style.get("height") != Some(&"55.5pt")
            || style.get("visibility") != Some(&"hidden")
        {
            return Ok(false);
        }
        let client_attributes = client
            .strip_prefix("<x:ClientData")
            .and_then(|value| value.split_once('>'))
            .map(|(attributes, _)| ooxml::parse_attributes(attributes))
            .unwrap_or_default();
        if client_attributes.get("ObjectType").map(String::as_str) != Some("Note") {
            return Ok(false);
        }
        let row = ooxml::text_values(&client, "x:Row")
            .first()
            .and_then(|value| value.parse::<u32>().ok());
        let column = ooxml::text_values(&client, "x:Column")
            .first()
            .and_then(|value| value.parse::<u16>().ok());
        let (Some(row), Some(column)) = (row, column) else {
            return Ok(false);
        };
        found.insert(format!("{},{}", row, column), true);
    }
    Ok(found.len() == locations.len()
        && locations
            .values()
            .all(|location| found.contains_key(location)))
}

fn read_sheet_notes(input_path: &str, sheet_index: usize) -> Result<SheetNotes, ArtifactError> {
    let relationships = relationship_paths(input_path, sheet_index)?;
    let comments_path = relationships
        .iter()
        .find(|(kind, _)| kind.ends_with("/comments"))
        .map(|(_, path)| path.clone());
    let vml_path = relationships
        .iter()
        .find(|(kind, _)| kind.ends_with("/vmlDrawing"))
        .map(|(_, path)| path.clone());
    let Some(comments_path) = comments_path else {
        return Ok(SheetNotes::default());
    };
    let (notes, locations) = comment_notes(input_path, &comments_path)?;
    if locations.is_empty() {
        return Ok(SheetNotes::default());
    }
    let Some(vml_path) = vml_path else {
        return Ok(SheetNotes::default());
    };
    if !vml_note_shapes_match(input_path, &vml_path, &locations)? {
        return Ok(SheetNotes::default());
    }
    Ok(SheetNotes {
        notes,
        supported_parts: vec![comments_path, vml_path],
    })
}

pub(super) fn read_xlsx_notes(
    input_path: &str,
    sheet_index: usize,
) -> Result<Vec<Value>, ArtifactError> {
    Ok(read_sheet_notes(input_path, sheet_index)?.notes)
}

pub(super) fn supported_note_package_parts(
    input_path: &str,
) -> Result<BTreeSet<String>, ArtifactError> {
    let workbook = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let sheet_count = ooxml::elements(&workbook, "sheet").len();
    let mut parts = BTreeSet::new();
    for sheet_index in 0..sheet_count {
        parts.extend(read_sheet_notes(input_path, sheet_index)?.supported_parts);
    }
    Ok(parts)
}
