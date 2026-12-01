use super::*;

#[path = "xlsx_reader_conditional_visuals.rs"]
mod visuals;

fn dxf_color(block: &str) -> Option<String> {
    let attributes = ooxml::parse_attributes(
        block
            .trim_start_matches('<')
            .trim_end_matches('/')
            .trim_end_matches('>'),
    );
    if let Some(rgb) = attributes.get("rgb") {
        if rgb.len() == 6 {
            return Some(format!("#{rgb}"));
        }
        if rgb.len() == 8
            && rgb
                .get(..2)
                .is_some_and(|alpha| alpha.eq_ignore_ascii_case("FF"))
        {
            return Some(format!("#{}", &rgb[2..]));
        }
        return None;
    }
    if attributes.contains_key("theme")
        && attributes
            .get("tint")
            .is_none_or(|value| value.parse::<f64>().ok() == Some(0.0))
    {
        return theme_rgb(attributes.get("theme")?.parse().ok()?).map(|rgb| format!("#{rgb}"));
    }
    None
}

pub(crate) fn conditional_dxf_format(dxf: &str) -> Option<Value> {
    let mut format = serde_json::Map::new();
    if !xml_blocks(dxf, "alignment").is_empty()
        || !xml_blocks(dxf, "protection").is_empty()
        || !xml_blocks(dxf, "extLst").is_empty()
    {
        return None;
    }
    if xml_blocks(dxf, "font").len() > 1
        || xml_blocks(dxf, "fill").len() > 1
        || xml_blocks(dxf, "border").len() > 1
        || xml_blocks(dxf, "numFmt").len() > 1
    {
        return None;
    }
    if let Some(font) = xml_blocks(dxf, "font").first() {
        let mut properties = serde_json::Map::new();
        for (tag, key) in [("b", "bold"), ("i", "italic")] {
            if let Some(attrs) = ooxml::elements(font, tag).first() {
                properties.insert(
                    key.to_owned(),
                    json!(
                        attrs.get("val").is_none_or(
                            |value| value != "0" && !value.eq_ignore_ascii_case("false")
                        )
                    ),
                );
            }
        }
        if let Some(size) = ooxml::elements(font, "sz")
            .first()
            .and_then(|attrs| attrs.get("val"))
            .and_then(|value| value.parse::<f64>().ok())
        {
            if !size.is_finite() || size <= 0.0 {
                return None;
            }
            properties.insert("size".to_owned(), json!(size));
        }
        if let Some(name) = ooxml::elements(font, "name")
            .first()
            .and_then(|attrs| attrs.get("val"))
        {
            if name.is_empty() {
                return None;
            }
            properties.insert("family".to_owned(), json!(decode_xml_attribute(name)));
        }
        if !ooxml::elements(font, "color").is_empty() {
            let color = style_color(font)?;
            properties.insert("color".to_owned(), json!(color));
        }
        if [
            "u",
            "strike",
            "outline",
            "shadow",
            "vertAlign",
            "condense",
            "extend",
        ]
        .iter()
        .any(|tag| !ooxml::elements(font, tag).is_empty())
            || xml_blocks(font, "scheme").len() > 0
        {
            return None;
        }
        if !properties.is_empty() {
            format.insert("font".to_owned(), Value::Object(properties));
        }
    }
    if let Some(fill) = xml_blocks(dxf, "fill").first() {
        let patterns = xml_blocks(fill, "patternFill");
        let Some(pattern) = patterns.first() else {
            return None;
        };
        let Some(pattern_open_end) = pattern.find('>') else {
            return None;
        };
        let pattern_attributes = ooxml::parse_attributes(
            pattern["<patternFill".len()..pattern_open_end].trim_end_matches('/'),
        );
        if pattern_attributes.keys().any(|key| key != "patternType") {
            return None;
        }
        if pattern_attributes
            .get("patternType")
            .is_some_and(|value| value != "solid")
        {
            return None;
        }
        let Some(open_end) = pattern.find('>').map(|index| index + 1) else {
            return None;
        };
        let Some(close_start) = pattern.rfind("</patternFill>") else {
            return None;
        };
        let mut residual_pattern = pattern[open_end..close_start].to_owned();
        for child in ["fgColor", "bgColor"] {
            for block in xml_blocks(pattern, child) {
                residual_pattern = residual_pattern.replacen(block, "", 1);
            }
        }
        if residual_pattern.contains('<') {
            return None;
        }
        let colors = ooxml::elements(pattern, "fgColor");
        let color = colors
            .first()
            .and_then(|_| {
                let offset = pattern.find("<fgColor")?;
                let close = pattern[offset..].find('>')? + offset + 1;
                dxf_color(&pattern[offset..close])
            })
            .or_else(|| {
                let offset = pattern.find("<bgColor")?;
                let close = pattern[offset..].find('>')? + offset + 1;
                dxf_color(&pattern[offset..close])
            })
            .or_else(|| {
                let offset = pattern.find("<fgColor")?;
                let close = pattern[offset..].find('>')? + offset + 1;
                dxf_color(&pattern[offset..close])
            });
        let Some(color) = color else { return None };
        format.insert("fill".to_owned(), json!(color));
    }
    if let Some(border) = xml_blocks(dxf, "border").first() {
        if ["diagonal", "start", "end", "vertical", "horizontal"]
            .iter()
            .any(|tag| {
                xml_blocks(border, tag).iter().any(|side| {
                    ooxml::parse_attributes(
                        side.trim_start_matches(&format!("<{tag}"))
                            .trim_end_matches('>')
                            .trim_end_matches('/'),
                    )
                    .contains_key("style")
                })
            })
        {
            return None;
        }
        let mut sides = serde_json::Map::new();
        for side_name in ["top", "bottom", "left", "right"] {
            let side_blocks = xml_blocks(border, side_name);
            let Some(side) = side_blocks.first() else {
                continue;
            };
            let attributes = ooxml::parse_attributes(
                side.trim_start_matches(&format!("<{side_name}"))
                    .trim_end_matches('>')
                    .trim_end_matches('/'),
            );
            if let Some(style) = attributes.get("style") {
                if ![
                    "none",
                    "thin",
                    "medium",
                    "dashed",
                    "dotted",
                    "thick",
                    "double",
                    "hair",
                    "mediumDashed",
                    "dashDot",
                    "mediumDashDot",
                    "dashDotDot",
                    "mediumDashDotDot",
                    "slantDashDot",
                ]
                .contains(&style.as_str())
                {
                    return None;
                }
                let mut side_value = serde_json::Map::new();
                side_value.insert("style".to_owned(), json!(style));
                if !ooxml::elements(side, "color").is_empty() {
                    let color = style_color(side)?;
                    side_value.insert("color".to_owned(), json!(color));
                }
                sides.insert(side_name.to_owned(), Value::Object(side_value));
            }
        }
        if !sides.is_empty() {
            format.insert("borders".to_owned(), Value::Object(sides));
        }
    }
    if let Some(number_format) = ooxml::elements(dxf, "numFmt")
        .first()
        .and_then(|attrs| attrs.get("formatCode"))
    {
        format.insert(
            "numberFormat".to_owned(),
            json!(decode_xml_attribute(number_format)),
        );
    }
    let mut residual = dxf.to_owned();
    for child in [
        "font",
        "fill",
        "border",
        "numFmt",
        "alignment",
        "protection",
        "extLst",
    ] {
        for block in xml_blocks(dxf, child) {
            residual = residual.replacen(block, "", 1);
        }
    }
    let residual = residual
        .trim_start_matches("<dxf>")
        .trim_end_matches("</dxf>");
    if residual.contains('<') {
        return None;
    }
    Some(Value::Object(format))
}

fn read_conditional_dxf_catalog(input_path: &str) -> Result<Vec<Option<Value>>, ArtifactError> {
    let Some(xml) = read_xlsx_zip_text(input_path, "xl/styles.xml")? else {
        return Ok(Vec::new());
    };
    Ok(xml_section(&xml, "dxfs")
        .map(|section| {
            xml_blocks(section, "dxf")
                .into_iter()
                .map(conditional_dxf_format)
                .collect()
        })
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn differential_formats_import_supported_font_fill_border_and_number_style() {
        let dxf = concat!(
            "<dxf><font><b/><i val=\"false\"/><sz val=\"11.5\"/><name val=\"A&amp;B\"/><color rgb=\"FF123456\"/></font>",
            "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFABCDEF\"/></patternFill></fill>",
            "<border><top style=\"thin\"><color rgb=\"FF112233\"/></top><bottom style=\"dashed\"/></border>",
            "<numFmt numFmtId=\"164\" formatCode=\"0.00&amp;\"/></dxf>"
        );

        assert_eq!(
            conditional_dxf_format(dxf),
            Some(json!({
                "font":{"bold":true,"italic":false,"size":11.5,"family":"A&B","color":"#123456"},
                "fill":"#ABCDEF",
                "borders":{"top":{"style":"thin","color":"#112233"},"bottom":{"style":"dashed"}},
                "numberFormat":"0.00&"
            }))
        );
        assert_eq!(
            dxf_color("<color theme=\"4\"/>"),
            Some("#4F81BD".to_owned())
        );
        assert_eq!(dxf_color("<color rgb=\"00123456\"/>"), None);
        assert_eq!(dxf_color("<color rgb=\"12345\"/>"), None);
    }

    #[test]
    fn differential_formats_refuse_styles_that_cannot_be_represented_losslessly() {
        for dxf in [
            "<dxf><alignment/></dxf>",
            "<dxf><protection/></dxf>",
            "<dxf><extLst/></dxf>",
            "<dxf><font><sz val=\"0\"/></font></dxf>",
            "<dxf><font><name val=\"\"/></font></dxf>",
            "<dxf><font><u/></font></dxf>",
            "<dxf><fill><patternFill patternType=\"darkGrid\"><fgColor rgb=\"FF123456\"/></patternFill></fill></dxf>",
            "<dxf><fill><patternFill patternType=\"solid\" foo=\"bar\"><fgColor rgb=\"FF123456\"/></patternFill></fill></dxf>",
            "<dxf><border><left style=\"impossible\"/></border></dxf>",
            "<dxf><border><diagonal style=\"thin\"/></border></dxf>",
            "<dxf><unknown/></dxf>",
        ] {
            assert_eq!(conditional_dxf_format(dxf), None, "{dxf}");
        }
    }
}

pub(super) fn parse_xlsx_conditional_formats(
    input_path: &str,
    sheet_xml: &str,
) -> Result<(Vec<Value>, bool), ArtifactError> {
    let dxfs = read_conditional_dxf_catalog(input_path)?;
    let mut output = Vec::<(u32, usize, Value)>::new();
    let mut unsupported = false;
    let mut order = 0;
    let normalized_extensions = sheet_xml.replace("x14:", "").replace("xm:", "");
    let x14_conditional_formats = xml_blocks(&normalized_extensions, "conditionalFormattings");
    let mut recognized_x14_data_bar = false;

    for group in xml_blocks(sheet_xml, "conditionalFormatting") {
        let group_end = group.find('>').unwrap_or(group.len());
        let group_attributes = ooxml::parse_attributes(
            group["<conditionalFormatting".len()..group_end].trim_end_matches('/'),
        );
        let Some(range) = group_attributes
            .get("sqref")
            .filter(|value| value.split_whitespace().count() == 1)
        else {
            unsupported = true;
            continue;
        };
        if parse_a1_range(range).is_err() {
            unsupported = true;
            continue;
        }
        for rule_block in xml_blocks(group, "cfRule") {
            let Some(open_end) = rule_block.find('>') else {
                unsupported = true;
                continue;
            };
            let attributes = ooxml::parse_attributes(
                rule_block["<cfRule".len()..open_end].trim_end_matches('/'),
            );
            if attributes
                .get("stopIfTrue")
                .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"))
            {
                unsupported = true;
                continue;
            }
            let source_kind = attributes
                .get("type")
                .map(String::as_str)
                .unwrap_or_default();
            let specific_attributes: &[&str] = match source_kind {
                "cellIs" => &["operator"],
                "containsText" | "notContainsText" | "beginsWith" | "endsWith" => {
                    &["operator", "text"]
                }
                "timePeriod" => &["timePeriod"],
                "top10" => &["rank", "percent", "bottom"],
                "aboveAverage" => &["aboveAverage", "equalAverage", "stdDev"],
                "colorScale" | "dataBar" | "iconSet" => &[],
                _ => &[],
            };
            if attributes.keys().any(|key| {
                !["type", "dxfId", "priority", "stopIfTrue"].contains(&key.as_str())
                    && !specific_attributes.contains(&key.as_str())
            }) {
                unsupported = true;
                continue;
            }
            let kind = match source_kind {
                "cellIs" => "cellIs",
                "expression" => "formula",
                "containsBlanks" | "notContainsBlanks" | "containsErrors" | "notContainsErrors"
                | "duplicateValues" | "uniqueValues" | "containsText" | "notContainsText"
                | "beginsWith" | "endsWith" | "timePeriod" | "top10" | "aboveAverage"
                | "colorScale" | "dataBar" | "iconSet" => source_kind,
                _ => {
                    unsupported = true;
                    continue;
                }
            };
            let formula_texts = ooxml::text_values(rule_block, "formula");
            let mut rule = serde_json::Map::new();
            rule.insert("range".to_owned(), json!(range));
            rule.insert("ruleType".to_owned(), json!(kind));
            let visual_rule = matches!(kind, "colorScale" | "dataBar" | "iconSet");
            if visual_rule {
                if attributes.contains_key("dxfId") {
                    unsupported = true;
                    continue;
                }
                let Some(properties) = visuals::conditional_visual_rule(kind, rule_block) else {
                    unsupported = true;
                    continue;
                };
                rule.extend(properties);
            } else if matches!(kind, "cellIs" | "formula") {
                let Some(formula1) = formula_texts.first() else {
                    unsupported = true;
                    continue;
                };
                if formula1.is_empty() || formula1.len() > 8192 {
                    unsupported = true;
                    continue;
                }
                if kind == "formula" {
                    if formula_texts.len() != 1 {
                        unsupported = true;
                        continue;
                    }
                    rule.insert(
                        "formula".to_owned(),
                        json!(if formula1.starts_with('=') {
                            formula1.clone()
                        } else {
                            format!("={formula1}")
                        }),
                    );
                } else {
                    let operator = attributes
                        .get("operator")
                        .map(String::as_str)
                        .unwrap_or_default();
                    if ![
                        "greaterThan",
                        "greaterThanOrEqual",
                        "lessThan",
                        "lessThanOrEqual",
                        "equal",
                        "notEqual",
                        "between",
                        "notBetween",
                    ]
                    .contains(&operator)
                    {
                        unsupported = true;
                        continue;
                    }
                    let Ok(value) = formula1.parse::<f64>() else {
                        unsupported = true;
                        continue;
                    };
                    if !value.is_finite()
                        || (matches!(operator, "between" | "notBetween") && formula_texts.len() < 2)
                    {
                        unsupported = true;
                        continue;
                    }
                    rule.insert("operator".to_owned(), json!(operator));
                    rule.insert("formula".to_owned(), json!(value));
                    if let Some(formula2) = formula_texts.get(1) {
                        let Ok(value) = formula2.parse::<f64>() else {
                            unsupported = true;
                            continue;
                        };
                        if !value.is_finite() {
                            unsupported = true;
                            continue;
                        }
                        rule.insert("formula2".to_owned(), json!(value));
                    }
                }
            } else if matches!(
                kind,
                "containsText" | "notContainsText" | "beginsWith" | "endsWith"
            ) {
                let Some(text) = attributes.get("text") else {
                    unsupported = true;
                    continue;
                };
                if text.chars().count() > 255 {
                    unsupported = true;
                    continue;
                }
                rule.insert("text".to_owned(), json!(decode_xml_attribute(text)));
            } else if kind == "timePeriod" {
                let Some(period) = attributes.get("timePeriod") else {
                    unsupported = true;
                    continue;
                };
                if ![
                    "yesterday",
                    "today",
                    "tomorrow",
                    "last7Days",
                    "lastWeek",
                    "thisWeek",
                    "nextWeek",
                    "lastMonth",
                    "thisMonth",
                    "nextMonth",
                ]
                .contains(&period.as_str())
                {
                    unsupported = true;
                    continue;
                }
                rule.insert("timePeriod".to_owned(), json!(period));
            } else if kind == "top10" {
                let Some(rank) = attributes
                    .get("rank")
                    .and_then(|value| value.parse::<u64>().ok())
                else {
                    unsupported = true;
                    continue;
                };
                let percent = attributes
                    .get("percent")
                    .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
                let bottom = attributes
                    .get("bottom")
                    .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
                if rank == 0 || rank > if percent { 100 } else { 1000 } {
                    unsupported = true;
                    continue;
                }
                rule.insert("rank".to_owned(), json!(rank));
                rule.insert("percent".to_owned(), json!(percent));
                rule.insert("bottom".to_owned(), json!(bottom));
            } else if kind == "aboveAverage" {
                let above = !attributes
                    .get("aboveAverage")
                    .is_some_and(|value| value == "0" || value.eq_ignore_ascii_case("false"));
                let equal = attributes
                    .get("equalAverage")
                    .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
                let std_dev = attributes
                    .get("stdDev")
                    .and_then(|value| value.parse::<u64>().ok())
                    .unwrap_or(0);
                if std_dev > 3 || (equal && std_dev > 0) {
                    unsupported = true;
                    continue;
                }
                rule.insert("aboveAverage".to_owned(), json!(above));
                rule.insert("equalAverage".to_owned(), json!(equal));
                rule.insert("stdDev".to_owned(), json!(std_dev));
            }
            let format = if visual_rule {
                None
            } else {
                Some(if let Some(dxf_id) = attributes.get("dxfId") {
                    let Some(format) = dxf_id
                        .parse::<usize>()
                        .ok()
                        .and_then(|index| dxfs.get(index))
                        .and_then(Option::as_ref)
                    else {
                        unsupported = true;
                        continue;
                    };
                    format.clone()
                } else {
                    json!({})
                })
            };
            if let Some(format) = format {
                rule.insert("format".to_owned(), format);
            }
            let Some(priority) = attributes
                .get("priority")
                .and_then(|value| value.parse::<u32>().ok())
            else {
                unsupported = true;
                continue;
            };
            output.push((priority, order, Value::Object(rule)));
            order += 1;
        }
    }
    for extension_group in &x14_conditional_formats {
        for extension_rule in xml_blocks(extension_group, "cfRule") {
            let Some(open_end) = extension_rule.find('>') else {
                unsupported = true;
                continue;
            };
            let attributes = ooxml::parse_attributes(
                &extension_rule["<cfRule".len()..open_end].trim_end_matches('/'),
            );
            if attributes.get("type").map(String::as_str) != Some("dataBar") {
                unsupported = true;
                continue;
            }
            let data_bars = xml_blocks(extension_rule, "dataBar");
            if data_bars.len() != 1 {
                unsupported = true;
                continue;
            }
            let bar = data_bars[0];
            let bar_open_end = bar.find('>').unwrap_or(bar.len());
            let bar_attributes =
                ooxml::parse_attributes(&bar["<dataBar".len()..bar_open_end].trim_end_matches('/'));
            let allowed = [
                "minLength",
                "maxLength",
                "border",
                "gradient",
                "negativeBarBorderColorSameAsPositive",
            ];
            if bar_attributes
                .keys()
                .any(|key| !allowed.contains(&key.as_str()))
                || bar_attributes
                    .get("minLength")
                    .is_some_and(|value| value != "0")
                || bar_attributes
                    .get("maxLength")
                    .is_some_and(|value| value != "100")
                || bar_attributes
                    .get("border")
                    .is_some_and(|value| value != "1")
                || bar_attributes
                    .get("negativeBarBorderColorSameAsPositive")
                    .is_some_and(|value| value != "0")
            {
                unsupported = true;
                continue;
            }
            let Some(sqref) = xml_blocks(extension_group, "sqref").first().copied() else {
                unsupported = true;
                continue;
            };
            let range = sqref
                .trim_start_matches("<sqref>")
                .trim_end_matches("</sqref>");
            if parse_a1_range(range).is_err() {
                unsupported = true;
                continue;
            }
            let mut thresholds = Vec::new();
            for cfvo in xml_blocks(bar, "cfvo") {
                let cfvo_open_end = cfvo.find('>').unwrap_or(cfvo.len());
                let mut cfvo_attributes = ooxml::parse_attributes(
                    &cfvo["<cfvo".len()..cfvo_open_end].trim_end_matches('/'),
                );
                if !cfvo_attributes.contains_key("val") {
                    if let Some(formula) = xml_blocks(cfvo, "f").first() {
                        let value = formula.trim_start_matches("<f>").trim_end_matches("</f>");
                        cfvo_attributes.insert("val".to_owned(), value.to_owned());
                    }
                }
                let synthesized = format!(
                    "<cfvo {} />",
                    cfvo_attributes
                        .iter()
                        .map(|(key, value)| format!("{key}=\"{value}\""))
                        .collect::<Vec<_>>()
                        .join(" ")
                );
                let Some(threshold) = visuals::conditional_threshold(&synthesized) else {
                    unsupported = true;
                    thresholds.clear();
                    break;
                };
                thresholds.push(threshold);
            }
            if thresholds.len() != 2 {
                unsupported = true;
                continue;
            }
            let colors = xml_blocks(bar, "fillColor");
            if colors.len() > 1 {
                unsupported = true;
                continue;
            }
            let extension_color = colors.first().and_then(|color| dxf_color(color));
            if !colors.is_empty() && extension_color.is_none() {
                unsupported = true;
                continue;
            }
            if let Some(rule) = output.iter_mut().find_map(|(_, _, rule)| {
                (rule["range"] == range && rule["ruleType"] == "dataBar").then_some(rule)
            }) {
                rule["gradient"] =
                    json!(visuals::xml_boolean(&bar_attributes, "gradient", true).unwrap_or(true));
                if let Some(color) = extension_color {
                    rule["color"] = json!(color);
                }
                rule["thresholds"] = json!(thresholds);
                recognized_x14_data_bar = true;
            } else {
                unsupported = true;
            }
        }
    }
    if !x14_conditional_formats.is_empty() && !recognized_x14_data_bar {
        unsupported = true;
    }
    output.sort_by_key(|(priority, order, _)| (*priority, *order));
    Ok((
        output.into_iter().map(|(_, _, rule)| rule).collect(),
        unsupported,
    ))
}

pub(super) fn conditional_format_extensions_supported(sheet_xml: &str) -> bool {
    let normalized = sheet_xml.replace("x14:", "").replace("xm:", "");
    let extensions = xml_blocks(&normalized, "extLst");
    if extensions.len() != 2 {
        return false;
    }
    let has_rule_link = extensions.iter().any(|extension| {
        let children = xml_blocks(extension, "ext");
        children.len() == 1
            && xml_blocks(children[0], "id").len() == 1
            && xml_blocks(children[0], "conditionalFormattings").is_empty()
    });
    let has_data_bar_rules = extensions.iter().any(|extension| {
        let children = xml_blocks(extension, "ext");
        children.len() == 1
            && xml_blocks(children[0], "conditionalFormattings").len() == 1
            && xml_blocks(children[0], "id").is_empty()
    });
    has_rule_link && has_data_bar_rules
}
