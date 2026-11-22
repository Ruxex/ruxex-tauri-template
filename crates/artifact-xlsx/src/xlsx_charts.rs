use super::*;
use crate::xlsx_reader::read_xlsx_zip_text;
use std::path::Path;

fn relationship_part_path(drawing_path: &str) -> Option<String> {
    let parent = Path::new(drawing_path).parent()?;
    let filename = Path::new(drawing_path).file_name()?.to_str()?;
    Some(format!("{}/_rels/{filename}.rels", parent.display()))
}

fn chart_type(xml: &str) -> String {
    let grouping = ooxml::elements(xml, "c:grouping")
        .first()
        .and_then(|attributes| attributes.get("val").cloned())
        .unwrap_or_else(|| "clustered".to_owned());
    let group_suffix = match grouping.as_str() {
        "stacked" => "Stacked",
        "percentStacked" => "PercentStacked",
        _ => "",
    };
    if xml.contains("<c:stockChart") {
        "stock".to_owned()
    } else if xml.contains("<c:bubbleChart") {
        "bubble".to_owned()
    } else if xml.contains("<c:scatterChart") {
        let style = ooxml::elements(xml, "c:scatterStyle")
            .first()
            .and_then(|attributes| attributes.get("val").cloned())
            .unwrap_or_else(|| "lineMarker".to_owned());
        match style.as_str() {
            "line" => "scatterStraight".to_owned(),
            "lineMarker" => "scatterStraightWithMarkers".to_owned(),
            "smooth" => "scatterSmooth".to_owned(),
            "smoothMarker" => "scatterSmoothWithMarkers".to_owned(),
            _ => "scatter".to_owned(),
        }
    } else if xml.contains("<c:radarChart") {
        match ooxml::elements(xml, "c:radarStyle")
            .first()
            .and_then(|attributes| attributes.get("val"))
            .map(String::as_str)
            .unwrap_or("standard")
        {
            "marker" => "radarWithMarkers".to_owned(),
            "filled" => "radarFilled".to_owned(),
            _ => "radar".to_owned(),
        }
    } else if xml.contains("<c:doughnutChart") {
        "doughnut".to_owned()
    } else if xml.contains("<c:pieChart") {
        "pie".to_owned()
    } else if xml.contains("<c:areaChart") {
        format!("area{group_suffix}")
    } else if xml.contains("<c:lineChart") {
        format!("line{group_suffix}")
    } else if xml.contains("<c:barChart") {
        let direction = ooxml::elements(xml, "c:barDir")
            .first()
            .and_then(|attributes| attributes.get("val").cloned())
            .unwrap_or_else(|| "col".to_owned());
        let family = if direction == "bar" { "bar" } else { "column" };
        format!("{family}{group_suffix}")
    } else {
        "chart".to_owned()
    }
}

fn chart_reference(formula: &str, sheet_name: &str) -> String {
    let Some((sheet, reference)) = formula.rsplit_once('!') else {
        return formula.replace('$', "");
    };
    let sheet = sheet
        .strip_prefix('\'')
        .and_then(|value| value.strip_suffix('\''))
        .map(|value| value.replace("''", "'"))
        .unwrap_or_else(|| sheet.to_owned());
    if sheet.eq_ignore_ascii_case(sheet_name) {
        reference.replace('$', "")
    } else {
        formula.to_owned()
    }
}

fn child_formula(series: &str, child_names: &[&str], sheet_name: &str) -> Option<String> {
    child_names.iter().find_map(|name| {
        ooxml::blocks(series, name)
            .first()
            .and_then(|block| ooxml::text_values(block, "c:f").first().cloned())
            .map(|formula| chart_reference(&formula, sheet_name))
    })
}

fn read_series(xml: &str, sheet_name: &str) -> Vec<Value> {
    ooxml::blocks(xml, "c:ser")
        .into_iter()
        .filter_map(|series| {
            let categories = child_formula(&series, &["c:cat", "c:xVal"], sheet_name);
            let values = child_formula(&series, &["c:val", "c:yVal"], sheet_name);
            if categories.is_none() && values.is_none() {
                return None;
            }
            let name = ooxml::blocks(&series, "c:tx")
                .first()
                .and_then(|block| ooxml::text_values(block, "c:v").first().cloned());
            let bubble_sizes = child_formula(&series, &["c:bubbleSize"], sheet_name);
            let mut item = json!({
                "name": name,
                "categories": categories,
                "values": values,
            });
            if let Some(bubble_sizes) = bubble_sizes {
                item["bubbleSizes"] = json!(bubble_sizes);
            }
            Some(item)
        })
        .collect()
}

fn anchor_position(anchor: &str) -> String {
    let from = ooxml::blocks(anchor, "xdr:from");
    let to = ooxml::blocks(anchor, "xdr:to");
    let (Some(from), Some(to)) = (from.first(), to.first()) else {
        return String::new();
    };
    let coordinate = |block: &str, tag: &str| {
        ooxml::text_values(block, tag)
            .first()
            .and_then(|value| value.parse::<u32>().ok())
    };
    let (Some(start_column), Some(start_row), Some(end_column), Some(end_row)) = (
        coordinate(from, "xdr:col"),
        coordinate(from, "xdr:row"),
        coordinate(to, "xdr:col").and_then(|value| value.checked_sub(1)),
        coordinate(to, "xdr:row").and_then(|value| value.checked_sub(1)),
    ) else {
        return String::new();
    };
    if start_column > end_column
        || start_row > end_row
        || end_column >= 16_384
        || end_row >= 1_048_576
    {
        return String::new();
    }
    format!(
        "{}{}:{}{}",
        ooxml::column_label(start_column + 1),
        start_row + 1,
        ooxml::column_label(end_column + 1),
        end_row + 1,
    )
}

pub(super) fn read_drawing_charts(
    input_path: &str,
    drawing_path: &str,
    sheet_name: &str,
) -> Result<Vec<Value>, ArtifactError> {
    let drawing_xml = read_xlsx_zip_text(input_path, drawing_path)?.unwrap_or_default();
    let Some(relationship_path) = relationship_part_path(drawing_path) else {
        return Ok(Vec::new());
    };
    let relationships = read_xlsx_zip_text(input_path, &relationship_path)?.unwrap_or_default();
    let chart_paths = ooxml::elements(&relationships, "Relationship")
        .into_iter()
        .filter_map(|relationship| {
            let kind = relationship.get("Type")?;
            if !kind.ends_with("/chart") {
                return None;
            }
            let id = relationship.get("Id")?.clone();
            let target = relationship.get("Target")?;
            let parent = Path::new(drawing_path).parent()?.to_string_lossy();
            Some((id, ooxml::normalize_target(target, &parent)))
        })
        .collect::<Vec<_>>();
    let anchors = ooxml::blocks(&drawing_xml, "xdr:twoCellAnchor");
    let mut ordered_charts = Vec::new();
    for anchor in &anchors {
        if let Some(relationship_id) = ooxml::elements(anchor, "c:chart")
            .first()
            .and_then(|attributes| attributes.get("r:id"))
            && let Some((_, chart_path)) = chart_paths.iter().find(|(id, _)| id == relationship_id)
        {
            ordered_charts.push((
                relationship_id.clone(),
                chart_path.clone(),
                anchor_position(anchor),
            ));
        }
    }
    let referenced = ordered_charts
        .iter()
        .map(|(relationship_id, _, _)| relationship_id.clone())
        .collect::<Vec<_>>();
    ordered_charts.extend(
        chart_paths
            .into_iter()
            .filter(|(relationship_id, _)| !referenced.contains(relationship_id))
            .map(|(relationship_id, path)| (relationship_id, path, String::new())),
    );

    let mut charts = Vec::new();
    for (_, chart_path, position) in ordered_charts {
        let chart_xml = read_xlsx_zip_text(input_path, &chart_path)?.unwrap_or_default();
        let mut chart = json!({
            "type": chart_type(&chart_xml),
            "position": position,
            "series": read_series(&chart_xml, sheet_name),
        });
        if let Some(title) = ooxml::blocks(&chart_xml, "c:title").first() {
            let text = ooxml::text_values(title, "a:t").join("");
            if !text.is_empty() {
                chart["title"] = json!(text);
            }
        }
        charts.push(chart);
    }
    Ok(charts)
}
