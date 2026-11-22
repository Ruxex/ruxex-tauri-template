use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::Path;

fn pivot_part_names(input_path: &str) -> Result<BTreeSet<String>, ArtifactError> {
    let file = fs::File::open(input_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut names = BTreeSet::new();
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let name = entry.name();
        if !name.ends_with('/')
            && (name.starts_with("xl/pivotTables/") || name.starts_with("xl/pivotCache/"))
        {
            names.insert(name.to_owned());
        }
    }
    Ok(names)
}

pub(super) fn has_preservable_pivot_tables(input_path: &str) -> Result<bool, ArtifactError> {
    let parts = pivot_part_names(input_path)?;
    let pivot_definitions = parts
        .iter()
        .filter(|part| part.starts_with("xl/pivotTables/") && part.ends_with(".xml"))
        .filter(|part| !part.contains("/_rels/"))
        .collect::<Vec<_>>();
    if pivot_definitions.is_empty() {
        return Ok(false);
    }

    let workbook_xml =
        super::xlsx_reader::read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let workbook_rels =
        super::xlsx_reader::read_xlsx_zip_text(input_path, "xl/_rels/workbook.xml.rels")?
            .unwrap_or_default();
    let workbook_sheets = ooxml::elements(&workbook_xml, "sheet");
    let workbook_relationships = ooxml::elements(&workbook_rels, "Relationship");
    let mut referenced_pivots = BTreeSet::new();
    for (sheet_index, workbook_sheet) in workbook_sheets.iter().enumerate() {
        let Some(sheet_relationship) = workbook_relationships.iter().find(|relation| {
            relation.get("Id") == workbook_sheet.get("r:id")
                && relation
                    .get("Type")
                    .is_some_and(|kind| kind.ends_with("/worksheet"))
        }) else {
            return Ok(false);
        };
        let expected_sheet = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
        if sheet_relationship
            .get("Target")
            .is_none_or(|target| ooxml::normalize_target(target, "xl") != expected_sheet)
        {
            return Ok(false);
        }
        let relationships_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
        let relationships =
            super::xlsx_reader::read_xlsx_zip_text(input_path, &relationships_path)?
                .unwrap_or_default();
        for relationship in ooxml::elements(&relationships, "Relationship") {
            if !relationship
                .get("Type")
                .is_some_and(|kind| kind.ends_with("/pivotTable"))
            {
                continue;
            }
            if relationship
                .get("TargetMode")
                .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
            {
                return Ok(false);
            }
            let Some(target) = relationship.get("Target") else {
                return Ok(false);
            };
            let path = ooxml::normalize_target(target, "xl/worksheets");
            if !parts.contains(&path) {
                return Ok(false);
            }
            referenced_pivots.insert(path);
        }
    }
    if referenced_pivots.len() != pivot_definitions.len() {
        return Ok(false);
    }

    for part in pivot_definitions {
        let relationships_path = format!(
            "{}/_rels/{}.rels",
            Path::new(part)
                .parent()
                .unwrap_or(Path::new("xl"))
                .display(),
            Path::new(part)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("pivotTable.xml")
        );
        let relationships =
            super::xlsx_reader::read_xlsx_zip_text(input_path, &relationships_path)?
                .unwrap_or_default();
        let cache_target = ooxml::elements(&relationships, "Relationship")
            .into_iter()
            .find_map(|relation| {
                if relation
                    .get("TargetMode")
                    .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
                    || !relation
                        .get("Type")
                        .is_some_and(|kind| kind.ends_with("/pivotCacheDefinition"))
                {
                    return None;
                }
                relation.get("Target").cloned()
            });
        let Some(cache_target) = cache_target else {
            return Ok(false);
        };
        let cache_path = ooxml::normalize_target(
            &cache_target,
            Path::new(part)
                .parent()
                .unwrap_or(Path::new("xl"))
                .to_string_lossy()
                .as_ref(),
        );
        if !parts.contains(&cache_path) {
            return Ok(false);
        }
    }

    let cache_relationships = ooxml::elements(&workbook_rels, "Relationship")
        .into_iter()
        .filter(|relation| {
            relation
                .get("Type")
                .is_some_and(|kind| kind.ends_with("/pivotCacheDefinition"))
        })
        .collect::<Vec<_>>();
    let cache_ids = ooxml::elements(&workbook_xml, "pivotCache")
        .into_iter()
        .filter_map(|cache| Some((cache.get("cacheId")?.clone(), cache.get("r:id")?.clone())))
        .collect::<Vec<_>>();
    if cache_ids.is_empty() {
        return Ok(false);
    }
    for (_, relationship_id) in cache_ids {
        let Some(relation) = cache_relationships
            .iter()
            .find(|relation| relation.get("Id") == Some(&relationship_id))
        else {
            return Ok(false);
        };
        if relation
            .get("TargetMode")
            .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
        {
            return Ok(false);
        }
        let Some(target) = relation.get("Target") else {
            return Ok(false);
        };
        if !parts.contains(&ooxml::normalize_target(target, "xl")) {
            return Ok(false);
        }
    }
    for relationship_path in parts.iter().filter(|part| part.ends_with(".rels")) {
        let relationships = super::xlsx_reader::read_xlsx_zip_text(input_path, relationship_path)?
            .unwrap_or_default();
        let base = Path::new(relationship_path)
            .parent()
            .and_then(Path::parent)
            .unwrap_or(Path::new("xl"))
            .to_string_lossy();
        for relation in ooxml::elements(&relationships, "Relationship") {
            if relation
                .get("TargetMode")
                .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
            {
                return Ok(false);
            }
            let Some(target) = relation.get("Target") else {
                return Ok(false);
            };
            if !parts.contains(&ooxml::normalize_target(target, &base)) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

fn unique_relationship_id(xml: &str) -> String {
    let used = ooxml::elements(xml, "Relationship")
        .into_iter()
        .filter_map(|relation| relation.get("Id").cloned())
        .collect::<BTreeSet<_>>();
    (1..)
        .map(|index| format!("rIdRuxexPivot{index}"))
        .find(|candidate| !used.contains(candidate))
        .unwrap_or_else(|| "rIdRuxexPivot".to_owned())
}

fn add_relationship(
    xml: &str,
    relation_type: &str,
    target: &str,
) -> Result<(String, String), ArtifactError> {
    let id = unique_relationship_id(xml);
    let relation = format!(
        "<Relationship Id=\"{id}\" Type=\"{}\" Target=\"{}\"/>",
        xlsx_drawings::escape_xml(relation_type),
        xlsx_drawings::escape_xml(target)
    );
    if xml.trim().is_empty() {
        return Ok((
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{relation}</Relationships>"
            ),
            id,
        ));
    }
    let Some(position) = xml.rfind("</Relationships>") else {
        return Err(ArtifactError::new(
            "xlsx_write_error",
            "relationship XML is malformed",
        ));
    };
    let mut updated = xml.to_owned();
    updated.insert_str(position, &relation);
    Ok((updated, id))
}

fn append_workbook_cache(
    xml: &str,
    cache_id: &str,
    relationship_id: &str,
) -> Result<String, ArtifactError> {
    let cache = format!(
        "<pivotCache cacheId=\"{}\" r:id=\"{}\"/>",
        xlsx_drawings::escape_xml(cache_id),
        xlsx_drawings::escape_xml(relationship_id)
    );
    if let Some(position) = xml.rfind("</pivotCaches>") {
        let mut updated = xml.to_owned();
        updated.insert_str(position, &cache);
        return Ok(updated);
    }
    if let Some(position) = xml
        .find("<definedNames")
        .or_else(|| xml.find("<calcPr"))
        .or_else(|| xml.find("<extLst"))
        .or_else(|| xml.rfind("</workbook>"))
    {
        let mut updated = xml.to_owned();
        updated.insert_str(position, &format!("<pivotCaches>{cache}</pivotCaches>"));
        return Ok(updated);
    }
    Err(ArtifactError::new(
        "xlsx_write_error",
        "workbook XML is malformed",
    ))
}

fn enable_cache_refresh(xml: &str) -> Result<String, ArtifactError> {
    let start = xml.find("<pivotCacheDefinition").ok_or_else(|| {
        ArtifactError::new(
            "xlsx_read_error",
            "PivotTable cache definition is malformed",
        )
    })?;
    let end = xml[start..]
        .find('>')
        .map(|offset| start + offset)
        .ok_or_else(|| {
            ArtifactError::new(
                "xlsx_read_error",
                "PivotTable cache definition is malformed",
            )
        })?;
    let mut tag = xml[start..=end].to_owned();
    if let Some(attribute) = tag.find("refreshOnLoad=") {
        let value_start = tag[attribute..]
            .find(['\"', '\''])
            .map(|offset| attribute + offset)
            .ok_or_else(|| {
                ArtifactError::new("xlsx_read_error", "refreshOnLoad attribute is malformed")
            })?;
        let quote = tag.as_bytes()[value_start] as char;
        let value_end = tag[value_start + 1..]
            .find(quote)
            .map(|offset| value_start + 1 + offset)
            .ok_or_else(|| {
                ArtifactError::new("xlsx_read_error", "refreshOnLoad attribute is malformed")
            })?;
        tag.replace_range(value_start + 1..value_end, "1");
    } else {
        let insert_at = tag.len().saturating_sub(1);
        tag.insert_str(insert_at, " refreshOnLoad=\"1\"");
    }
    let mut updated = xml.to_owned();
    updated.replace_range(start..=end, &tag);
    Ok(updated)
}

fn element_spans(xml: &str, tag: &str) -> Vec<(usize, usize)> {
    let opening = format!("<{tag}");
    let closing = format!("</{tag}>");
    let mut cursor = 0;
    let mut spans = Vec::new();
    while let Some(offset) = xml[cursor..].find(&opening) {
        let start = cursor + offset;
        let after_name = xml[start + opening.len()..].chars().next();
        if after_name.is_some_and(|character| {
            !character.is_ascii_whitespace() && character != '/' && character != '>'
        }) {
            cursor = start + opening.len();
            continue;
        }
        let Some(open_end) = xml[start..].find('>').map(|offset| start + offset) else {
            break;
        };
        if xml[start..open_end].trim_end().ends_with('/') {
            spans.push((start, open_end + 1));
            cursor = open_end + 1;
            continue;
        }
        let Some(close_offset) = xml[open_end + 1..].find(&closing) else {
            break;
        };
        let end = open_end + 1 + close_offset + closing.len();
        spans.push((start, end));
        cursor = end;
    }
    spans
}

fn set_xml_attribute(
    element: &str,
    attribute: &str,
    value: Option<&str>,
) -> Result<String, ArtifactError> {
    let Some(open_end) = element.find('>') else {
        return Err(ArtifactError::new(
            "xlsx_read_error",
            "PivotTable XML element is malformed",
        ));
    };
    let tag_end = element[..open_end]
        .find(|character: char| {
            character.is_ascii_whitespace() || character == '/' || character == '>'
        })
        .unwrap_or(open_end);
    let mut attributes = Vec::new();
    let mut cursor = tag_end;
    while cursor < open_end {
        while cursor < open_end && element.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= open_end || element.as_bytes()[cursor] == b'/' {
            break;
        }
        let start = cursor;
        while cursor < open_end
            && !element.as_bytes()[cursor].is_ascii_whitespace()
            && element.as_bytes()[cursor] != b'='
            && element.as_bytes()[cursor] != b'/'
        {
            cursor += 1;
        }
        let name = &element[start..cursor];
        while cursor < open_end && element.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= open_end || element.as_bytes()[cursor] != b'=' {
            return Err(ArtifactError::new(
                "xlsx_read_error",
                "PivotTable XML attribute is malformed",
            ));
        }
        cursor += 1;
        while cursor < open_end && element.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= open_end || !matches!(element.as_bytes()[cursor], b'\'' | b'"') {
            return Err(ArtifactError::new(
                "xlsx_read_error",
                "PivotTable XML attribute is malformed",
            ));
        }
        let quote = element.as_bytes()[cursor];
        cursor += 1;
        let value_start = cursor;
        while cursor < open_end && element.as_bytes()[cursor] != quote {
            cursor += 1;
        }
        if cursor >= open_end {
            return Err(ArtifactError::new(
                "xlsx_read_error",
                "PivotTable XML attribute is malformed",
            ));
        }
        cursor += 1;
        if name != attribute {
            attributes.push(element[start..cursor].to_owned());
        }
        let _ = value_start;
    }
    let tag_name = &element[..tag_end];
    let self_closing = element[..open_end].trim_end().ends_with('/');
    let mut updated = tag_name.to_owned();
    for item in attributes {
        updated.push(' ');
        updated.push_str(&item);
    }
    if let Some(value) = value {
        updated.push(' ');
        updated.push_str(attribute);
        updated.push_str("=\"");
        updated.push_str(&xlsx_drawings::escape_xml(value));
        updated.push('"');
    }
    updated.push_str(if self_closing { "/>" } else { ">" });
    updated.push_str(&element[open_end + 1..]);
    Ok(updated)
}

fn replace_or_insert_element(
    xml: &str,
    tag: &str,
    replacement: &str,
    insert_before: &[&str],
) -> Result<String, ArtifactError> {
    if let Some((start, end)) = element_spans(xml, tag).first().copied() {
        let mut updated = xml.to_owned();
        updated.replace_range(start..end, replacement);
        return Ok(updated);
    }
    let insertion = insert_before
        .iter()
        .filter_map(|candidate| xml.find(&format!("<{candidate}")))
        .min()
        .or_else(|| xml.rfind("</pivotTableDefinition>"))
        .ok_or_else(|| {
            ArtifactError::new("xlsx_read_error", "PivotTable definition is malformed")
        })?;
    let mut updated = xml.to_owned();
    updated.insert_str(insertion, replacement);
    Ok(updated)
}

fn remove_element(xml: &str, tag: &str) -> String {
    let mut updated = xml.to_owned();
    for (start, end) in element_spans(xml, tag).into_iter().rev() {
        updated.replace_range(start..end, "");
    }
    updated
}

fn field_nodes_from_existing(xml: &str, container: &str, item_tag: &str) -> Vec<(usize, String)> {
    let Some((start, end)) = element_spans(xml, container).first().copied() else {
        return Vec::new();
    };
    let block = &xml[start..end];
    element_spans(block, item_tag)
        .into_iter()
        .filter_map(|(item_start, item_end)| {
            let item = block[item_start..item_end].to_owned();
            let attributes = ooxml::elements(&item, item_tag).into_iter().next()?;
            let index = attributes
                .get("x")
                .or_else(|| attributes.get("fld"))?
                .parse::<usize>()
                .ok()?;
            Some((index, item))
        })
        .collect()
}

fn container_xml(tag: &str, items: &[String]) -> String {
    if items.is_empty() {
        return format!("<{tag} count=\"0\"/>");
    }
    format!(
        "<{tag} count=\"{}\">{}</{tag}>",
        items.len(),
        items.join("")
    )
}

fn pivot_aggregation_to_ooxml(value: &str) -> Result<&'static str, ArtifactError> {
    match value {
        "sum" => Ok("sum"),
        "count" => Ok("count"),
        "average" => Ok("average"),
        "max" => Ok("max"),
        "min" => Ok("min"),
        "product" => Ok("product"),
        "countNumbers" => Ok("countNums"),
        "stdDev" => Ok("stdDev"),
        "stdDevP" => Ok("stdDevp"),
        "var" => Ok("var"),
        "varP" => Ok("varp"),
        _ => Err(ArtifactError::new(
            "invalid_pivot_table",
            format!("unsupported PivotTable aggregation: {value}"),
        )),
    }
}

fn pivot_field_names(
    archive: &mut zip::ZipArchive<fs::File>,
    pivot_path: &str,
) -> Result<Vec<String>, ArtifactError> {
    let rels_path = format!(
        "{}/_rels/{}.rels",
        Path::new(pivot_path)
            .parent()
            .unwrap_or(Path::new("xl"))
            .display(),
        Path::new(pivot_path)
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("pivotTable.xml")
    );
    let rels =
        String::from_utf8(xlsx_drawings::read_zip_part(archive, &rels_path)?.unwrap_or_default())
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let cache_target = ooxml::elements(&rels, "Relationship")
        .into_iter()
        .find_map(|relation| {
            relation
                .get("Type")?
                .ends_with("/pivotCacheDefinition")
                .then(|| relation.get("Target").cloned())
                .flatten()
        })
        .ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                "PivotTable cache relationship is missing",
            )
        })?;
    let cache_path = ooxml::normalize_target(
        &cache_target,
        Path::new(pivot_path)
            .parent()
            .unwrap_or(Path::new("xl"))
            .to_string_lossy()
            .as_ref(),
    );
    let cache_xml = String::from_utf8(
        xlsx_drawings::read_zip_part(archive, &cache_path)?.ok_or_else(|| {
            ArtifactError::new("xlsx_read_error", "PivotTable cache definition is missing")
        })?,
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    Ok(ooxml::elements(&cache_xml, "cacheField")
        .into_iter()
        .map(|field| field.get("name").cloned().unwrap_or_default())
        .collect())
}

fn pivot_part_path_for_edit(
    archive: &mut zip::ZipArchive<fs::File>,
    edit: &ImportedPivotEditInput,
) -> Result<String, ArtifactError> {
    let relationships_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", edit.sheet_index + 1);
    let relationships = String::from_utf8(
        xlsx_drawings::read_zip_part(archive, &relationships_path)?.unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut matched = None;
    for relation in ooxml::elements(&relationships, "Relationship") {
        if !relation
            .get("Type")
            .is_some_and(|kind| kind.ends_with("/pivotTable"))
        {
            continue;
        }
        let target = relation.get("Target").ok_or_else(|| {
            ArtifactError::new(
                "lossy_export_refused",
                "PivotTable relationship target is missing",
            )
        })?;
        let path = ooxml::normalize_target(target, "xl/worksheets");
        let xml = String::from_utf8(xlsx_drawings::read_zip_part(archive, &path)?.ok_or_else(
            || ArtifactError::new("xlsx_read_error", "PivotTable definition is missing"),
        )?)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        if ooxml::elements(&xml, "pivotTableDefinition")
            .first()
            .and_then(|root| root.get("name"))
            .is_some_and(|name| name == &edit.name)
        {
            if matched.replace(path).is_some() {
                return Err(ArtifactError::new(
                    "lossy_export_refused",
                    format!(
                        "PivotTable name is ambiguous on worksheet {}",
                        edit.sheet_index
                    ),
                ));
            }
        }
    }
    matched.ok_or_else(|| {
        ArtifactError::new(
            "lossy_export_refused",
            format!("imported PivotTable was not found: {}", edit.name),
        )
    })
}

fn edit_pivot_definition(
    xml: &str,
    field_names: &[String],
    fields: &ImportedPivotFieldsInput,
) -> Result<String, ArtifactError> {
    let mut axis_assignments = BTreeMap::<usize, &'static str>::new();
    for (items, axis) in [
        (&fields.rows, "axisRow"),
        (&fields.columns, "axisCol"),
        (&fields.filters, "axisPage"),
    ] {
        for field in items {
            if field.index >= field_names.len() || field.name != field_names[field.index] {
                return Err(ArtifactError::new(
                    "invalid_pivot_table",
                    "PivotTable field index and name do not match the source",
                ));
            }
            if axis_assignments.insert(field.index, axis).is_some() {
                return Err(ArtifactError::new(
                    "invalid_pivot_table",
                    "a PivotTable source field can only be assigned to one axis",
                ));
            }
        }
    }
    let mut value_indexes = BTreeSet::new();
    for value in &fields.values {
        if value.index >= field_names.len() || value.name.trim().is_empty() {
            return Err(ArtifactError::new(
                "invalid_pivot_table",
                "PivotTable value field is outside the source or has an empty label",
            ));
        }
        pivot_aggregation_to_ooxml(&value.aggregation)?;
        value_indexes.insert(value.index);
    }
    if axis_assignments.is_empty() && fields.values.is_empty() {
        return Err(ArtifactError::new(
            "invalid_pivot_table",
            "a PivotTable needs at least one assigned field",
        ));
    }

    let Some((start, end)) = element_spans(xml, "pivotFields").first().copied() else {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "PivotTable field metadata is missing",
        ));
    };
    let mut pivot_fields = xml[start..end].to_owned();
    let spans = element_spans(&pivot_fields, "pivotField");
    if spans.len() != field_names.len() {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "PivotTable field metadata does not match its cache fields",
        ));
    }
    for (index, (field_start, field_end)) in spans.into_iter().enumerate().rev() {
        let original = &pivot_fields[field_start..field_end];
        let open_end = original.find('>').ok_or_else(|| {
            ArtifactError::new("xlsx_read_error", "PivotTable field markup is malformed")
        })? + 1;
        let mut updated = set_xml_attribute(
            &original[..open_end],
            "axis",
            axis_assignments.get(&index).copied(),
        )?;
        updated = set_xml_attribute(
            &updated,
            "dataField",
            value_indexes.contains(&index).then_some("1"),
        )?;
        updated.push_str(&original[open_end..]);
        pivot_fields.replace_range(field_start..field_end, &updated);
    }
    let mut updated = xml.to_owned();
    updated.replace_range(start..end, &pivot_fields);

    let row_items = field_nodes_from_existing(&updated, "rowFields", "field");
    let col_items = field_nodes_from_existing(&updated, "colFields", "field");
    let page_items = field_nodes_from_existing(&updated, "pageFields", "pageField");
    let data_items = field_nodes_from_existing(&updated, "dataFields", "dataField");
    let mut row_fields = Vec::new();
    for field in &fields.rows {
        let prior = row_items
            .iter()
            .chain(col_items.iter())
            .find(|(index, _)| *index == field.index);
        let node = match prior {
            Some((_, node)) => set_xml_attribute(node, "x", Some(&field.index.to_string()))?,
            None => format!("<field x=\"{}\"/>", field.index),
        };
        row_fields.push(node);
    }
    let mut column_fields = Vec::new();
    for field in &fields.columns {
        let prior = row_items
            .iter()
            .chain(col_items.iter())
            .find(|(index, _)| *index == field.index);
        let node = match prior {
            Some((_, node)) => set_xml_attribute(node, "x", Some(&field.index.to_string()))?,
            None => format!("<field x=\"{}\"/>", field.index),
        };
        column_fields.push(node);
    }
    let mut filter_fields = Vec::new();
    for field in &fields.filters {
        let prior = page_items.iter().find(|(index, _)| *index == field.index);
        let node = match prior {
            Some((_, node)) => set_xml_attribute(node, "fld", Some(&field.index.to_string()))?,
            None => format!("<pageField fld=\"{}\"/>", field.index),
        };
        filter_fields.push(node);
    }
    let mut value_fields = Vec::new();
    for field in &fields.values {
        let subtotal = pivot_aggregation_to_ooxml(&field.aggregation)?;
        let node = if let Some((_, existing)) =
            data_items.iter().find(|(index, _)| *index == field.index)
        {
            let node = set_xml_attribute(existing, "name", Some(&field.name))?;
            let node = set_xml_attribute(&node, "fld", Some(&field.index.to_string()))?;
            set_xml_attribute(&node, "subtotal", Some(subtotal))?
        } else {
            format!(
                "<dataField name=\"{}\" fld=\"{}\" subtotal=\"{}\"/>",
                xlsx_drawings::escape_xml(&field.name),
                field.index,
                subtotal
            )
        };
        value_fields.push(node);
    }
    updated = replace_or_insert_element(
        &updated,
        "rowFields",
        &container_xml("rowFields", &row_fields),
        &[
            "rowItems",
            "colFields",
            "colItems",
            "pageFields",
            "dataFields",
            "pivotTableStyleInfo",
            "extLst",
        ],
    )?;
    updated = remove_element(&updated, "rowItems");
    updated = replace_or_insert_element(
        &updated,
        "colFields",
        &container_xml("colFields", &column_fields),
        &[
            "colItems",
            "pageFields",
            "dataFields",
            "pivotTableStyleInfo",
            "extLst",
        ],
    )?;
    updated = remove_element(&updated, "colItems");
    updated = replace_or_insert_element(
        &updated,
        "pageFields",
        &container_xml("pageFields", &filter_fields),
        &["dataFields", "pivotTableStyleInfo", "extLst"],
    )?;
    updated = replace_or_insert_element(
        &updated,
        "dataFields",
        &container_xml("dataFields", &value_fields),
        &["pivotTableStyleInfo", "extLst"],
    )?;
    Ok(updated)
}

pub(super) fn preserve_imported_pivot_tables(
    source_path: &str,
    output_path: &str,
    edits: &[ImportedPivotEditInput],
) -> Result<usize, ArtifactError> {
    let parts = pivot_part_names(source_path)?;
    if parts.is_empty() {
        return Ok(0);
    }
    if !has_preservable_pivot_tables(source_path)? {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported PivotTable relationships cannot be preserved",
        ));
    }
    let pivot_count = ooxml::elements(
        &super::xlsx_reader::read_xlsx_zip_text(source_path, "xl/workbook.xml")?
            .unwrap_or_default(),
        "sheet",
    )
    .iter()
    .enumerate()
    .map(|(sheet_index, _)| {
        super::xlsx_pivot_tables::read_xlsx_pivot_tables(source_path, sheet_index)
            .map(|pivots| pivots.len())
    })
    .collect::<Result<Vec<_>, _>>()?
    .into_iter()
    .sum();
    let mut source = zip::ZipArchive::new(
        fs::File::open(source_path)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut output = zip::ZipArchive::new(
        fs::File::open(output_path)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?,
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut pivot_overrides = BTreeMap::<String, Vec<u8>>::new();
    for edit in edits {
        let pivot_path = pivot_part_path_for_edit(&mut source, edit)?;
        let field_names = pivot_field_names(&mut source, &pivot_path)?;
        let original = String::from_utf8(
            xlsx_drawings::read_zip_part(&mut source, &pivot_path)?.ok_or_else(|| {
                ArtifactError::new("xlsx_read_error", "PivotTable definition is missing")
            })?,
        )
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let updated = edit_pivot_definition(&original, &field_names, &edit.fields)?;
        if pivot_overrides
            .insert(pivot_path.clone(), updated.into_bytes())
            .is_some()
        {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                format!("imported PivotTable was edited more than once: {pivot_path}"),
            ));
        }
    }
    let output_names = (0..output.len())
        .filter_map(|index| {
            output
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .collect::<BTreeSet<_>>();
    if let Some(collision) = parts.iter().find(|part| output_names.contains(*part)) {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            format!(
                "cannot preserve imported PivotTable part because output already contains {collision}"
            ),
        ));
    }

    let source_workbook = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut source, "xl/workbook.xml")?.unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let source_workbook_rels = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut source, "xl/_rels/workbook.xml.rels")?
            .unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let output_workbook = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut output, "xl/workbook.xml")?.unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    let output_workbook_rels = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut output, "xl/_rels/workbook.xml.rels")?
            .unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    let source_sheet_names = ooxml::elements(&source_workbook, "sheet")
        .into_iter()
        .filter_map(|sheet| sheet.get("name").cloned())
        .collect::<Vec<_>>();
    let output_sheet_names = ooxml::elements(&output_workbook, "sheet")
        .into_iter()
        .filter_map(|sheet| sheet.get("name").cloned())
        .collect::<Vec<_>>();
    if source_sheet_names != output_sheet_names {
        return Err(ArtifactError::new(
            "lossy_export_refused",
            "imported PivotTables require worksheet names and order to remain unchanged",
        ));
    }
    let source_cache_rels = ooxml::elements(&source_workbook_rels, "Relationship")
        .into_iter()
        .filter(|relation| {
            relation
                .get("Type")
                .is_some_and(|kind| kind.ends_with("/pivotCacheDefinition"))
        })
        .collect::<Vec<_>>();
    let source_cache_ids = ooxml::elements(&source_workbook, "pivotCache")
        .into_iter()
        .filter_map(|cache| Some((cache.get("cacheId")?.clone(), cache.get("r:id")?.clone())))
        .collect::<Vec<_>>();
    let mut workbook_xml = output_workbook;
    let mut workbook_rels = output_workbook_rels;
    for (cache_id, source_id) in source_cache_ids {
        let Some(relation) = source_cache_rels
            .iter()
            .find(|relation| relation.get("Id") == Some(&source_id))
        else {
            return Err(ArtifactError::new(
                "lossy_export_refused",
                "PivotTable cache relationship is missing",
            ));
        };
        let relation_type = relation.get("Type").map(String::as_str).unwrap_or_default();
        let target = relation
            .get("Target")
            .map(String::as_str)
            .unwrap_or_default();
        let (updated, relationship_id) = add_relationship(&workbook_rels, relation_type, target)?;
        workbook_rels = updated;
        workbook_xml = append_workbook_cache(&workbook_xml, &cache_id, &relationship_id)?;
    }

    let sheet_count = ooxml::elements(&source_workbook, "sheet").len();
    let mut patches = BTreeMap::<String, Vec<u8>>::new();
    patches.insert("xl/workbook.xml".to_owned(), workbook_xml.into_bytes());
    patches.insert(
        "xl/_rels/workbook.xml.rels".to_owned(),
        workbook_rels.into_bytes(),
    );
    for sheet_index in 0..sheet_count {
        let relationship_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
        let source_rels = String::from_utf8(
            xlsx_drawings::read_zip_part(&mut source, &relationship_path)?.unwrap_or_default(),
        )
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let pivot_rels = ooxml::elements(&source_rels, "Relationship")
            .into_iter()
            .filter(|relation| {
                relation
                    .get("Type")
                    .is_some_and(|kind| kind.ends_with("/pivotTable"))
            })
            .collect::<Vec<_>>();
        if pivot_rels.is_empty() {
            continue;
        }
        let output_rels = String::from_utf8(
            xlsx_drawings::read_zip_part(&mut output, &relationship_path)?.unwrap_or_default(),
        )
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        let mut updated = output_rels;
        for relation in pivot_rels {
            let relation_type = relation.get("Type").map(String::as_str).unwrap_or_default();
            let target = relation
                .get("Target")
                .map(String::as_str)
                .unwrap_or_default();
            updated = add_relationship(&updated, relation_type, target)?.0;
        }
        patches.insert(relationship_path, updated.into_bytes());
    }

    let source_content_types = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut source, "[Content_Types].xml")?.unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let output_content_types = String::from_utf8(
        xlsx_drawings::read_zip_part(&mut output, "[Content_Types].xml")?.unwrap_or_default(),
    )
    .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    let content_type_entries =
        xlsx_drawings::content_type_entries(&source_content_types, &output_content_types, &parts)?;
    patches.insert(
        "[Content_Types].xml".to_owned(),
        xlsx_drawings::add_content_types(&output_content_types, &content_type_entries)?
            .into_bytes(),
    );

    let temp_path = Path::new(output_path).with_extension("xlsx-pivot-preserved.tmp");
    let temp_file = fs::File::create(&temp_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    let mut writer = zip::ZipWriter::new(temp_file);
    for index in 0..output.len() {
        let mut entry = output
            .by_index(index)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        let name = entry.name().to_owned();
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        if let Some(patch) = patches.remove(&name) {
            bytes = patch;
        }
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    for (name, bytes) in patches {
        writer
            .start_file(&name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    for part in &parts {
        let mut bytes = xlsx_drawings::read_zip_part(&mut source, part)?.ok_or_else(|| {
            ArtifactError::new("xlsx_read_error", format!("missing PivotTable part {part}"))
        })?;
        if let Some(updated) = pivot_overrides.remove(part) {
            bytes = updated;
        } else if part.starts_with("xl/pivotCache/")
            && part.contains("pivotCacheDefinition")
            && part.ends_with(".xml")
        {
            let xml = String::from_utf8(bytes)
                .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
            bytes = enable_cache_refresh(&xml)?.into_bytes();
        }
        writer
            .start_file(part, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    drop(output);
    drop(source);
    fs::copy(&temp_path, output_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    fs::remove_file(&temp_path)
        .map_err(|error| ArtifactError::new("output_write_error", error.to_string()))?;
    Ok(pivot_count)
}
