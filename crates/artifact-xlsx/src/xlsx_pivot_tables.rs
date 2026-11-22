use super::*;
use std::path::Path;

pub(super) fn read_xlsx_pivot_tables(
    input_path: &str,
    sheet_index: usize,
) -> Result<Vec<Value>, ArtifactError> {
    let relationships_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
    let relationships = super::xlsx_reader::read_xlsx_zip_text(input_path, &relationships_path)?
        .unwrap_or_default();
    let mut pivots = Vec::new();
    for relationship in ooxml::elements(&relationships, "Relationship") {
        let relation_type = relationship
            .get("Type")
            .map(String::as_str)
            .unwrap_or_default();
        if !relation_type.ends_with("/pivotTable") {
            continue;
        }
        let target = relationship.get("Target").cloned().unwrap_or_default();
        let pivot_path = ooxml::normalize_target(&target, "xl/worksheets");
        let pivot_xml =
            super::xlsx_reader::read_xlsx_zip_text(input_path, &pivot_path)?.unwrap_or_default();
        let Some(root) = ooxml::elements(&pivot_xml, "pivotTableDefinition")
            .first()
            .cloned()
        else {
            continue;
        };
        let location = ooxml::elements(&pivot_xml, "location")
            .first()
            .cloned()
            .unwrap_or_default();
        let cache_id = root
            .get("cacheId")
            .and_then(|value| value.parse::<u32>().ok());
        let pivot_rels_path = format!(
            "{}/_rels/{}.rels",
            Path::new(&pivot_path)
                .parent()
                .unwrap_or(Path::new("xl"))
                .display(),
            Path::new(&pivot_path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("pivotTable.xml")
        );
        let pivot_rels = super::xlsx_reader::read_xlsx_zip_text(input_path, &pivot_rels_path)?
            .unwrap_or_default();
        let cache_target = ooxml::elements(&pivot_rels, "Relationship")
            .into_iter()
            .find_map(|relation| {
                relation
                    .get("Type")
                    .is_some_and(|value| value.ends_with("/pivotCacheDefinition"))
                    .then(|| relation.get("Target").cloned())
                    .flatten()
            });
        let cache_path = cache_target.map(|target| {
            ooxml::normalize_target(
                &target,
                Path::new(&pivot_path)
                    .parent()
                    .unwrap_or(Path::new("xl"))
                    .to_string_lossy()
                    .as_ref(),
            )
        });
        let cache_xml = if let Some(path) = &cache_path {
            super::xlsx_reader::read_xlsx_zip_text(input_path, path)?.unwrap_or_default()
        } else {
            String::new()
        };
        let field_names = ooxml::elements(&cache_xml, "cacheField")
            .iter()
            .map(|field| field.get("name").cloned().unwrap_or_default())
            .collect::<Vec<_>>();
        let source = ooxml::elements(&cache_xml, "worksheetSource")
            .first()
            .cloned()
            .unwrap_or_default();
        let fields_for = |element: &str,
                          child_element: &str,
                          index_attribute: &str|
         -> Vec<Value> {
            let Some(block) = ooxml::blocks(&pivot_xml, element).first().cloned() else {
                return Vec::new();
            };
            ooxml::elements(&block, child_element).into_iter().filter_map(|field| {
                let index = field.get(index_attribute)?.parse::<usize>().ok()?;
                Some(json!({"index": index, "name": field_names.get(index).cloned().unwrap_or_default()}))
            }).collect()
        };
        let values = ooxml::elements(&pivot_xml, "dataField").into_iter().filter_map(|field| {
            let index = field.get("fld")?.parse::<usize>().ok()?;
            let aggregation = field.get("subtotal").map(String::as_str).unwrap_or("sum");
            Some(json!({
                "index": index,
                "name": field.get("name").cloned().unwrap_or_else(|| field_names.get(index).cloned().unwrap_or_default()),
                "aggregation": match aggregation {
                    "countNums" => "countNumbers",
                    "stdDevp" => "stdDevP",
                    "varp" => "varP",
                    value => value,
                },
            }))
        }).collect::<Vec<_>>();
        pivots.push(json!({
            "name": root.get("name").cloned().unwrap_or_default(),
            "range": location.get("ref").cloned().unwrap_or_default(),
            "cacheId": cache_id,
            "source": {"sheet": source.get("sheet").cloned().unwrap_or_default(), "range": source.get("ref").cloned().unwrap_or_default(), "table": source.get("name").cloned().unwrap_or_default()},
            "fields": {"rows": fields_for("rowFields", "field", "x"), "columns": fields_for("colFields", "field", "x"), "filters": fields_for("pageFields", "pageField", "fld"), "values": values},
            "fieldNames": field_names,
            "refreshOnLoad": ooxml::elements(&cache_xml, "pivotCacheDefinition").first().and_then(|attrs| attrs.get("refreshOnLoad")).is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true")),
        }));
    }
    Ok(pivots)
}
