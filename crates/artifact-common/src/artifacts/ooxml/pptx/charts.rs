use serde_json::{Value, json};
use std::collections::HashMap;

use super::super::read_ooxml_part;
use super::xml::ordered_ooxml_blocks;
use crate::ooxml;

fn presentation_chart_cache(xml: &str, container: &str) -> Vec<String> {
    let Some(block) = ooxml::blocks(xml, container).first().cloned() else {
        return Vec::new();
    };
    let mut points = ooxml::blocks(&block, "c:pt")
        .into_iter()
        .map(|point| {
            let index = ooxml::elements(&point, "c:pt")
                .first()
                .and_then(|attributes| attributes.get("idx"))
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(usize::MAX);
            let value = ooxml::text_values(&point, "c:v").join("");
            (index, value)
        })
        .collect::<Vec<_>>();
    points.sort_by_key(|(index, _)| *index);
    points.into_iter().map(|(_, value)| value).collect()
}

fn presentation_chart_object(frame: &str, chart: &str) -> Option<Value> {
    let chart_type = if chart.contains("<c:lineChart") {
        "line"
    } else if chart.contains("<c:pieChart") {
        "pie"
    } else if chart.contains("<c:doughnutChart") {
        "doughnut"
    } else if chart.contains("<c:areaChart") {
        "area"
    } else if chart.contains("<c:barChart") {
        "bar"
    } else {
        return None;
    };
    let mut series = Vec::new();
    for (series_index, item) in ooxml::blocks(chart, "c:ser").into_iter().enumerate() {
        let name = presentation_chart_cache(&item, "c:tx")
            .first()
            .cloned()
            .or_else(|| {
                ooxml::blocks(&item, "c:tx")
                    .first()
                    .map(|name| ooxml::text_values(name, "c:v").join(""))
            })
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| format!("Series {}", series_index + 1));
        let labels = presentation_chart_cache(&item, "c:cat");
        let values = presentation_chart_cache(&item, "c:val")
            .into_iter()
            .filter_map(|value| value.parse::<f64>().ok())
            .collect::<Vec<_>>();
        if labels.is_empty() || values.is_empty() || labels.len() != values.len() {
            continue;
        }
        series.push(json!({"name":name,"labels":labels,"values":values}));
    }
    if series.is_empty() {
        return None;
    }
    let mut options = serde_json::Map::new();
    if let Some(attributes) = ooxml::elements(frame, "a:off").first() {
        for (source, target) in [("x", "x"), ("y", "y")] {
            if let Some(value) = attributes
                .get(source)
                .and_then(|value| value.parse::<f64>().ok())
            {
                options.insert(target.into(), json!(value / 9525.0));
            }
        }
    }
    if let Some(attributes) = ooxml::elements(frame, "a:ext")
        .into_iter()
        .find(|attributes| attributes.contains_key("cx") && attributes.contains_key("cy"))
    {
        for (source, target) in [("cx", "w"), ("cy", "h")] {
            if let Some(value) = attributes
                .get(source)
                .and_then(|value| value.parse::<f64>().ok())
            {
                options.insert(target.into(), json!(value / 9525.0));
            }
        }
    }
    let title_xml = ooxml::blocks(chart, "c:chart")
        .into_iter()
        .next()
        .and_then(|chart_body| {
            let chart_body_end = chart_body.find("<c:plotArea").unwrap_or(chart_body.len());
            ooxml::blocks(&chart_body[..chart_body_end], "c:title")
                .into_iter()
                .next()
        })
        .unwrap_or_default();
    let title = ooxml::text_values(&title_xml, "a:t")
        .into_iter()
        .chain(ooxml::text_values(&title_xml, "c:v"))
        .collect::<String>();
    if !title.is_empty() {
        options.insert("title".into(), json!(title));
    }
    options.insert(
        "legend".into(),
        json!({"showLegend": chart.contains("<c:legend>")}),
    );
    Some(json!({"kind":"chart","type":chart_type,"series":series,"options":options}))
}

pub(super) fn presentation_slide_charts<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    slide_xml: &str,
    relationships: &HashMap<String, (String, String)>,
) -> Vec<(usize, Value)> {
    ordered_ooxml_blocks(slide_xml, "p:graphicFrame")
        .into_iter()
        .filter_map(|(offset, frame)| {
            if frame.contains("<a:tbl") {
                return None;
            }
            let relationship_id = ooxml::elements(&frame, "c:chart")
                .first()
                .and_then(|attributes| attributes.get("r:id"))
                .cloned()?;
            let (target, _) = relationships.get(&relationship_id)?;
            let part = if target.starts_with('/') {
                target.trim_start_matches('/').to_owned()
            } else {
                ooxml::normalize_target(target, "ppt/slides")
            };
            let chart_xml = read_ooxml_part(archive, &part).ok()?;
            presentation_chart_object(&frame, &chart_xml).map(|object| (offset, object))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn presentation_import_reconstructs_cached_line_chart_series() {
        let frame = r#"<p:graphicFrame><p:xfrm><a:off x="9525" y="19050"/><a:ext cx="381000" cy="190500"/></p:xfrm><c:chart r:id="rId1"/></p:graphicFrame>"#;
        let chart = r#"<c:chartSpace><c:chart><c:plotArea><c:lineChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Revenue</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>12</c:v></c:pt><c:pt idx="1"><c:v>18</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>"#;
        let object = super::presentation_chart_object(frame, chart).unwrap();
        assert_eq!(object["kind"], "chart");
        assert_eq!(object["type"], "line");
        assert_eq!(object["series"][0]["name"], "Revenue");
        assert_eq!(object["series"][0]["labels"], json!(["Q1", "Q2"]));
        assert_eq!(object["series"][0]["values"], json!([12.0, 18.0]));
        assert_eq!(object["options"]["x"], json!(1.0));
    }
}
