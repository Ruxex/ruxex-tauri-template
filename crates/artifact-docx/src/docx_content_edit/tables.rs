use ruxex_artifact_common::ArtifactError;
use serde_json::Value;

use super::paragraphs::{PPR_ORDER, validate_alignment};
use super::reject_unknown_fields;
use super::runs::text_run;
use super::xml::{XmlContent, XmlElement};

const UNSAFE_CELL_TAGS: &[&str] = &[
    "tbl",
    "fldSimple",
    "fldChar",
    "instrText",
    "commentRangeStart",
    "commentRangeEnd",
    "commentReference",
    "ins",
    "del",
    "moveFrom",
    "moveTo",
    "moveFromRangeStart",
    "moveFromRangeEnd",
    "moveToRangeStart",
    "moveToRangeEnd",
    "drawing",
    "pict",
    "object",
    "hyperlink",
    "sdt",
    "bookmarkStart",
    "bookmarkEnd",
    "gridSpan",
    "hMerge",
    "vMerge",
    "footnoteReference",
    "endnoteReference",
    "permStart",
    "permEnd",
    "customXml",
    "smartTag",
];

pub(super) fn replace_table_cell_text(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    const ALLOWED: &[&str] = &[
        "op",
        "part",
        "tableIndex",
        "row",
        "column",
        "text",
        "alignment",
    ];
    reject_unknown_fields(operation, ALLOWED, "replace_table_cell_text")?;
    let table_index = operation_index(operation, "tableIndex")?;
    let row_index = operation_index(operation, "row")?;
    let column_index = operation_index(operation, "column")?;
    let text = operation
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "replace_table_cell_text requires text as a string",
            )
        })?;
    let alignment = operation
        .get("alignment")
        .map(validate_alignment)
        .transpose()?;
    let tables = body.child_indices("tbl");
    let table_position = *tables.get(table_index).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!("tableIndex {table_index} is out of range"),
        )
    })?;
    let XmlContent::Element(table) = &mut body.children[table_position] else {
        unreachable!()
    };
    let rows = table.child_indices("tr");
    let row_position = *rows.get(row_index).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!("row {row_index} is out of range for table {table_index}"),
        )
    })?;
    let XmlContent::Element(row) = &mut table.children[row_position] else {
        unreachable!()
    };
    let row_properties = row.first_child("trPr");
    if row_properties.is_some_and(|properties| {
        properties.first_child("gridBefore").is_some()
            || properties.first_child("gridAfter").is_some()
    }) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "table row has gridBefore/gridAfter, so its cell indexes are ambiguous",
        ));
    }
    if contains_word_element(row, &["gridSpan", "hMerge", "vMerge"]) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "table row has merged cells, so its cell indexes are ambiguous",
        ));
    }
    let cells = row.child_indices("tc");
    let cell_position = *cells.get(column_index).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!(
                "column {column_index} is out of range for table {table_index}, row {row_index}"
            ),
        )
    })?;
    let XmlContent::Element(cell) = &mut row.children[cell_position] else {
        unreachable!()
    };
    replace_cell(cell, text, alignment.as_deref())
}

fn operation_index(
    operation: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<usize, ArtifactError> {
    operation
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|value| usize::try_from(value).ok())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                format!("{key} must be a nonnegative integer"),
            )
        })
}

fn contains_word_element(root: &XmlElement, names: &[&str]) -> bool {
    names.iter().any(|name| root.first_child(name).is_some())
        || root.children.iter().any(|child| match child {
            XmlContent::Element(element) => contains_word_element(element, names),
            _ => false,
        })
}

fn replace_cell(
    cell: &mut XmlElement,
    text: &str,
    alignment: Option<&str>,
) -> Result<(), ArtifactError> {
    if let Some(reason) = unsafe_cell_descendant(cell) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("table cell contains unsupported {reason} content"),
        ));
    }
    if cell.children.iter().any(|child| {
        matches!(child, XmlContent::Element(element) if !element.is_word("tcPr") && !element.is_word("p"))
    }) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "table cell contains unsupported non-paragraph content",
        ));
    }
    let properties = cell.first_child("tcPr").cloned();
    let first_paragraph = cell
        .children
        .iter()
        .find_map(|child| match child {
            XmlContent::Element(element) if element.is_word("p") => Some(element.clone()),
            _ => None,
        })
        .unwrap_or(XmlElement {
            name: "w:p".to_owned(),
            attributes: Vec::new(),
            children: Vec::new(),
        });
    let paragraph_properties = first_paragraph.first_child("pPr").cloned();
    let run_properties = first_paragraph
        .children
        .iter()
        .find_map(|child| match child {
            XmlContent::Element(run) if run.is_word("r") => run.first_child("rPr").cloned(),
            _ => None,
        });
    let mut paragraph = XmlElement {
        name: first_paragraph.name,
        attributes: first_paragraph.attributes,
        children: Vec::new(),
    };
    if let Some(properties) = paragraph_properties {
        paragraph.children.push(XmlContent::Element(properties));
    }
    let mut run = XmlElement {
        name: "w:r".to_owned(),
        attributes: Vec::new(),
        children: Vec::new(),
    };
    if let Some(properties) = run_properties {
        run.children.push(XmlContent::Element(properties));
    }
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
    if let Some(alignment) = alignment {
        paragraph
            .ensure_child_ordered("pPr", PPR_ORDER)
            .ensure_child_ordered("jc", PPR_ORDER)
            .set_attr("w:val", alignment);
    }
    cell.children.clear();
    if let Some(properties) = properties {
        cell.children.push(XmlContent::Element(properties));
    }
    cell.children.push(XmlContent::Element(paragraph));
    Ok(())
}

fn unsafe_cell_descendant(cell: &XmlElement) -> Option<String> {
    for child in &cell.children {
        let XmlContent::Element(child) = child else {
            continue;
        };
        let local = child.local_name();
        if child.name.contains(':') && !child.name.starts_with("w:") {
            return Some("foreign XML".to_owned());
        }
        for (name, _) in &child.attributes {
            if name.starts_with("xmlns") || name.starts_with("xml:") || name.starts_with("w:") {
                continue;
            }
            if name.contains(':') || name.starts_with('{') {
                return Some("relationship or extension attributes".to_owned());
            }
        }
        if child.name.contains(':') && !child.name.starts_with("w:") {
            return Some("foreign XML".to_owned());
        }
        if UNSAFE_CELL_TAGS.contains(&local) || local.ends_with("Change") || local == "delText" {
            return Some(local.to_owned());
        }
        if let Some(reason) = unsafe_cell_descendant(child) {
            return Some(reason);
        }
    }
    None
}

const TBLPR_ORDER: &[&str] = &[
    "tblStyle",
    "tblpPr",
    "tblOverlap",
    "bidiVisual",
    "tblStyleRowBandSize",
    "tblStyleColBandSize",
    "tblW",
    "jc",
    "tblCellSpacing",
    "tblInd",
    "tblBorders",
    "shd",
    "tblLayout",
    "tblCellMar",
    "tblLook",
    "tblCaption",
    "tblDescription",
];

pub(super) fn insert_table_after(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
) -> Result<(), ArtifactError> {
    const ALLOWED: &[&str] = &[
        "op",
        "part",
        "contains",
        "rows",
        "headerRow",
        "columnWidthsDxa",
        "style",
    ];
    reject_unknown_fields(operation, ALLOWED, "insert_table_after")?;
    let substring = operation
        .get("contains")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "insert_table_after requires a nonempty contains substring",
            )
        })?;
    let targets = body
        .child_indices("p")
        .into_iter()
        .filter(|index| matches!(&body.children[*index], XmlContent::Element(paragraph) if paragraph.text_content().contains(substring)))
        .collect::<Vec<_>>();
    if targets.len() != 1 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!(
                "insert_table_after target must match exactly one top-level paragraph; found {}",
                targets.len()
            ),
        ));
    }
    let rows = operation
        .get("rows")
        .and_then(Value::as_array)
        .filter(|rows| !rows.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "rows must be a nonempty rectangular array of nonempty row arrays",
            )
        })?;
    let first_row = rows[0]
        .as_array()
        .filter(|row| !row.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "rows must be a nonempty rectangular array of nonempty row arrays",
            )
        })?;
    let column_count = first_row.len();
    let rows = rows
        .iter()
        .map(|row| {
            let cells = row
                .as_array()
                .filter(|cells| cells.len() == column_count)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_arguments",
                        "rows must be rectangular and contain only string cell values",
                    )
                })?;
            cells
                .iter()
                .map(|cell| {
                    cell.as_str().map(str::to_owned).ok_or_else(|| {
                        ArtifactError::new(
                            "invalid_arguments",
                            "rows must be rectangular and contain only string cell values",
                        )
                    })
                })
                .collect::<Result<Vec<_>, _>>()
        })
        .collect::<Result<Vec<_>, _>>()?;
    let header_row = operation
        .get("headerRow")
        .map(|value| {
            value.as_bool().ok_or_else(|| {
                ArtifactError::new("invalid_arguments", "headerRow must be a JSON boolean")
            })
        })
        .transpose()?
        .unwrap_or(false);
    let style = operation
        .get("style")
        .map(|value| {
            let style = value
                .as_str()
                .map(str::trim)
                .filter(|style| !style.is_empty() && style.len() <= 40)
                .ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_arguments",
                        "style must be a nonempty table style ID of at most 40 characters",
                    )
                })?;
            Ok::<String, ArtifactError>(style.to_owned())
        })
        .transpose()?;
    let widths = if let Some(widths) = operation.get("columnWidthsDxa") {
        let widths = widths
            .as_array()
            .filter(|widths| widths.len() == column_count)
            .ok_or_else(|| {
                ArtifactError::new(
                    "invalid_arguments",
                    "columnWidthsDxa must contain one positive integer DXA value per column",
                )
            })?;
        widths
            .iter()
            .map(|value| {
                value.as_u64().filter(|width| *width > 0).ok_or_else(|| {
                    ArtifactError::new(
                        "invalid_arguments",
                        "columnWidthsDxa must contain one positive integer DXA value per column",
                    )
                })
            })
            .collect::<Result<Vec<_>, _>>()?
    } else {
        if column_count > 9360 {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "too many columns for the default 9360-DXA table width; provide columnWidthsDxa",
            ));
        }
        let base = 9360 / column_count as u64;
        let mut widths = vec![base; column_count];
        widths[column_count - 1] += 9360 - base * column_count as u64;
        widths
    };
    let total_width = widths
        .iter()
        .try_fold(0u64, |total, width| total.checked_add(*width))
        .filter(|total| *total > 0)
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "table width must be positive and fit in a DXA integer",
            )
        })?;

    let mut table = XmlElement {
        name: "w:tbl".to_owned(),
        attributes: Vec::new(),
        children: Vec::new(),
    };
    let properties = table.ensure_child_ordered("tblPr", &[]);
    if let Some(style) = style {
        properties
            .ensure_child_ordered("tblStyle", TBLPR_ORDER)
            .set_attr("w:val", style);
    }
    let table_width = properties.ensure_child_ordered("tblW", TBLPR_ORDER);
    table_width.set_attr("w:w", total_width.to_string());
    table_width.set_attr("w:type", "dxa");
    properties
        .ensure_child_ordered("tblLayout", TBLPR_ORDER)
        .set_attr("w:type", "fixed");
    let mut grid = XmlElement {
        name: "w:tblGrid".to_owned(),
        attributes: Vec::new(),
        children: Vec::new(),
    };
    for width in &widths {
        let mut column = XmlElement {
            name: "w:gridCol".to_owned(),
            attributes: Vec::new(),
            children: Vec::new(),
        };
        column.set_attr("w:w", width.to_string());
        grid.children.push(XmlContent::Element(column));
    }
    table.children.push(XmlContent::Element(grid));
    for (row_index, values) in rows.iter().enumerate() {
        let mut row = XmlElement {
            name: "w:tr".to_owned(),
            attributes: Vec::new(),
            children: Vec::new(),
        };
        if header_row && row_index == 0 {
            let mut row_properties = XmlElement {
                name: "w:trPr".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            };
            row_properties
                .children
                .push(XmlContent::Element(XmlElement {
                    name: "w:tblHeader".to_owned(),
                    attributes: vec![("w:val".to_owned(), "1".to_owned())],
                    children: Vec::new(),
                }));
            row.children.push(XmlContent::Element(row_properties));
        }
        for (value, width) in values.iter().zip(&widths) {
            let mut cell = XmlElement {
                name: "w:tc".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            };
            let mut cell_properties = XmlElement {
                name: "w:tcPr".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            };
            let mut cell_width = XmlElement {
                name: "w:tcW".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            };
            cell_width.set_attr("w:w", width.to_string());
            cell_width.set_attr("w:type", "dxa");
            cell_properties
                .children
                .push(XmlContent::Element(cell_width));
            cell.children.push(XmlContent::Element(cell_properties));
            let mut paragraph = XmlElement {
                name: "w:p".to_owned(),
                attributes: Vec::new(),
                children: Vec::new(),
            };
            paragraph
                .children
                .push(XmlContent::Element(text_run(value)));
            cell.children.push(XmlContent::Element(paragraph));
            row.children.push(XmlContent::Element(cell));
        }
        table.children.push(XmlContent::Element(row));
    }
    body.children
        .insert(targets[0] + 1, XmlContent::Element(table));
    Ok(())
}

pub(super) fn edit_table_rows(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
    kind: &str,
) -> Result<(), ArtifactError> {
    let values_key = if kind == "append_table_row" {
        "values"
    } else {
        "rows"
    };
    let allowed = ["op", "part", "tableIndex", values_key];
    reject_unknown_fields(operation, &allowed, kind)?;
    let table_index = operation_index(operation, "tableIndex")?;
    let (table_position, row_positions, columns) = simple_table(body, table_index)?;
    let values = operation
        .get(values_key)
        .and_then(Value::as_array)
        .filter(|values| !values.is_empty())
        .ok_or_else(|| ArtifactError::new("invalid_arguments", format!("{values_key} must contain string cells matching the existing {columns}-column grid")))?;
    let replacement = if kind == "append_table_row" {
        vec![values]
    } else {
        values.iter().map(|row| row.as_array()).collect::<Option<Vec<_>>>().ok_or_else(|| {
            ArtifactError::new("invalid_arguments", format!("{values_key} must contain string cells matching the existing {columns}-column grid"))
        })?
    };
    let rows = replacement
        .iter()
        .map(|row| {
            if row.len() != columns {
                return Err(ArtifactError::new("invalid_arguments", format!("{values_key} must contain string cells matching the existing {columns}-column grid")));
            }
            row.iter().map(|value| value.as_str().map(str::to_owned).ok_or_else(|| {
                ArtifactError::new("invalid_arguments", format!("{values_key} must contain string cells matching the existing {columns}-column grid"))
            })).collect::<Result<Vec<_>, _>>()
        })
        .collect::<Result<Vec<_>, _>>()?;
    let XmlContent::Element(table) = &mut body.children[table_position] else {
        unreachable!()
    };
    let mut new_rows = Vec::with_capacity(rows.len());
    for (index, values) in rows.iter().enumerate() {
        let template_index = if kind == "append_table_row" {
            row_positions.len() - 1
        } else {
            index.min(row_positions.len() - 1)
        };
        let XmlContent::Element(existing) = &table.children[row_positions[template_index]] else {
            unreachable!()
        };
        let mut new_row = existing.clone();
        if kind == "append_table_row" || index >= row_positions.len() {
            clear_table_header_flag(&mut new_row);
        }
        let cell_positions = new_row.child_indices("tc");
        for (cell_position, value) in cell_positions.into_iter().zip(values) {
            let XmlContent::Element(cell) = &mut new_row.children[cell_position] else {
                unreachable!()
            };
            replace_cell(cell, value, None)?;
        }
        new_rows.push(XmlContent::Element(new_row));
    }
    if kind == "replace_table_rows" {
        table.children.retain(
            |child| !matches!(child, XmlContent::Element(element) if element.is_word("tr")),
        );
    }
    table.children.extend(new_rows);
    Ok(())
}

fn clear_table_header_flag(row: &mut XmlElement) {
    if let Some(properties) = row.first_child_mut("trPr") {
        properties.children.retain(
            |child| !matches!(child, XmlContent::Element(element) if element.is_word("tblHeader")),
        );
    }
}

fn simple_table(
    body: &XmlElement,
    table_index: usize,
) -> Result<(usize, Vec<usize>, usize), ArtifactError> {
    let tables = body.child_indices("tbl");
    let table_position = *tables.get(table_index).ok_or_else(|| {
        ArtifactError::new(
            "invalid_arguments",
            format!("tableIndex {table_index} is out of range"),
        )
    })?;
    let XmlContent::Element(table) = &body.children[table_position] else {
        unreachable!()
    };
    validate_structural_table_node(table, true)?;
    if table.children.iter().any(|child| {
        matches!(child, XmlContent::Element(element) if !["tblPr", "tblGrid", "tr"].iter().any(|name| element.is_word(name)))
    }) {
        return Err(ArtifactError::new("invalid_arguments", "structural table edits require direct table rows"));
    }
    let rows = table.child_indices("tr");
    let columns = table
        .first_child("tblGrid")
        .map(|grid| grid.child_indices("gridCol").len())
        .unwrap_or(0);
    if rows.is_empty() || columns == 0 {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "structural table edits require existing rows and an explicit column grid",
        ));
    }
    for row_position in &rows {
        let XmlContent::Element(row) = &table.children[*row_position] else {
            unreachable!()
        };
        if row.children.iter().any(|child| {
            matches!(child, XmlContent::Element(element) if !element.is_word("trPr") && !element.is_word("tc"))
        }) {
            return Err(ArtifactError::new("invalid_arguments", "structural table edits require direct row cells"));
        }
        let cells = row.child_indices("tc");
        if cells.len() != columns {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "structural table edits require rectangular rows matching the column grid",
            ));
        }
        for cell_position in cells {
            let XmlContent::Element(cell) = &row.children[cell_position] else {
                unreachable!()
            };
            if cell.children.iter().any(|child| {
                matches!(child, XmlContent::Element(element) if !element.is_word("tcPr") && !element.is_word("p"))
            }) {
                return Err(ArtifactError::new("invalid_arguments", "structural table edits require plain paragraph cells"));
            }
            for paragraph_position in cell.child_indices("p") {
                let XmlContent::Element(paragraph) = &cell.children[paragraph_position] else {
                    unreachable!()
                };
                if paragraph.children.iter().any(|child| {
                    matches!(child, XmlContent::Element(element) if !element.is_word("pPr") && !element.is_word("r"))
                }) {
                    return Err(ArtifactError::new("invalid_arguments", "structural table edits require plain text paragraphs"));
                }
                for run_position in paragraph.child_indices("r") {
                    let XmlContent::Element(run) = &paragraph.children[run_position] else {
                        unreachable!()
                    };
                    if run.children.iter().any(|child| {
                        matches!(child, XmlContent::Element(element) if !element.is_word("rPr") && !element.is_word("t"))
                    }) {
                        return Err(ArtifactError::new("invalid_arguments", "structural table edits refuse non-text run content"));
                    }
                }
            }
        }
    }
    Ok((table_position, rows, columns))
}

fn validate_structural_table_node(element: &XmlElement, root: bool) -> Result<(), ArtifactError> {
    let local = element.local_name();
    let is_word = !element.name.contains(':') || element.name.starts_with("w:");
    if !is_word {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "structural table edits require WordprocessingML-only content",
        ));
    }
    if element.attributes.iter().any(|(name, _)| {
        !name.starts_with("xmlns")
            && !name.starts_with("w:")
            && !name.starts_with("xml:")
            && name.contains(':')
    }) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "structural table edits refuse relationship or extension attributes",
        ));
    }
    if !root
        && (UNSAFE_CELL_TAGS.contains(&local)
            || local.ends_with("Change")
            || [
                "delText",
                "gridBefore",
                "gridAfter",
                "tblPrEx",
                "tblpPr",
                "sectPr",
                "numPr",
            ]
            .contains(&local))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("structural table edits refuse unsupported {local} content"),
        ));
    }
    for child in &element.children {
        if let XmlContent::Element(child) = child {
            validate_structural_table_node(child, false)?;
        }
    }
    Ok(())
}
