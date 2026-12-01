use super::*;

pub(super) fn theme_rgb(index: u32) -> Option<&'static str> {
    [
        "FFFFFF", "000000", "EEECE1", "1F497D", "4F81BD", "C0504D", "9BBB59", "8064A2", "4BACC6",
        "F79646", "0000FF", "800080",
    ]
    .get(index as usize)
    .copied()
}

pub(super) fn style_color(block: &str) -> Option<String> {
    let color = ooxml::elements(block, "color")
        .first()
        .cloned()
        .or_else(|| ooxml::elements(block, "fgColor").first().cloned())?;
    if let Some(rgb) = color.get("rgb") {
        if rgb.len() == 6 {
            return Some(format!("#{rgb}"));
        }
        if rgb.len() == 8
            && rgb
                .get(..2)
                .is_some_and(|alpha| alpha.eq_ignore_ascii_case("FF"))
            && let Some(value) = rgb.get(2..)
        {
            return Some(format!("#{value}"));
        }
        return None;
    }
    if color.contains_key("theme")
        && color
            .get("tint")
            .is_none_or(|value| value.parse::<f64>().ok() == Some(0.0))
    {
        return theme_rgb(color.get("theme")?.parse().ok()?).map(|value| format!("#{value}"));
    }
    None
}

#[derive(Default)]
pub(super) struct StyleCatalog {
    pub(super) formats: Vec<Option<Value>>,
    pub(super) default_format: Value,
    pub(super) default_supported: bool,
}

impl StyleCatalog {
    pub(super) fn get(&self, style_index: usize) -> Option<&Value> {
        self.formats.get(style_index).and_then(Option::as_ref)
    }
}

pub(super) fn read_style_catalog(input_path: &str) -> Result<StyleCatalog, ArtifactError> {
    let Some(xml) = read_xlsx_zip_text(input_path, "xl/styles.xml")? else {
        return Ok(StyleCatalog {
            formats: vec![Some(json!({}))],
            default_format: json!({"font":{"family":"Calibri","size":11,"color":"#000000"}}),
            default_supported: true,
        });
    };
    let fonts = xml_section(&xml, "fonts")
        .map(|section| xml_blocks(section, "font"))
        .unwrap_or_default();
    let fills = xml_section(&xml, "fills")
        .map(|section| xml_blocks(section, "fill"))
        .unwrap_or_default();
    let borders = xml_section(&xml, "borders")
        .map(|section| xml_blocks(section, "border"))
        .unwrap_or_default();
    let number_formats = xml_section(&xml, "numFmts")
        .map(|section| {
            ooxml::elements(section, "numFmt")
                .into_iter()
                .filter_map(|item| {
                    Some((
                        item.get("numFmtId")?.parse::<u32>().ok()?,
                        item.get("formatCode")?.clone(),
                    ))
                })
                .collect::<BTreeMap<_, _>>()
        })
        .unwrap_or_default();
    let built_in_formats = BTreeMap::from([
        (1, "0"),
        (2, "0.00"),
        (3, "#,##0"),
        (4, "#,##0.00"),
        (9, "0%"),
        (10, "0.00%"),
        (11, "0.00E+00"),
        (12, "# ?/?"),
        (13, "# ??/??"),
        (14, "m/d/yy"),
        (15, "d-mmm-yy"),
        (16, "d-mmm"),
        (17, "mmm-yy"),
        (18, "h:mm AM/PM"),
        (19, "h:mm:ss AM/PM"),
        (20, "h:mm"),
        (21, "h:mm:ss"),
        (22, "m/d/yy h:mm"),
        (37, "#,##0 ;(#,##0)"),
        (38, "#,##0 ;[Red](#,##0)"),
        (39, "#,##0.00;(#,##0.00)"),
        (40, "#,##0.00;[Red](#,##0.00)"),
        (49, "@"),
    ]);
    let default_font_supported = fonts.first().is_some_and(|font| {
        let font_names = ooxml::elements(font, "name");
        let name = font_names.first().and_then(|attrs| attrs.get("val"));
        let size = ooxml::elements(font, "sz")
            .first()
            .and_then(|attrs| attrs.get("val"))
            .and_then(|value| value.parse::<f64>().ok());
        let color_block = xml_blocks(font, "font").first().copied().unwrap_or(font);
        name.is_some_and(|name| name == "Calibri")
            && size.is_none_or(|size| size == 11.0)
            && !["b", "i", "u", "strike", "outline", "shadow", "vertAlign"]
                .iter()
                .any(|tag| !ooxml::elements(font, tag).is_empty())
            && ooxml::elements(color_block, "color")
                .first()
                .is_none_or(|_| style_color(color_block).as_deref() == Some("#000000"))
    });
    let default_fill_supported = fills.first().is_some_and(|fill| {
        ooxml::elements(fill, "patternFill")
            .first()
            .is_none_or(|attrs| attrs.get("patternType").is_none_or(|value| value == "none"))
    });
    let default_border_supported = borders.first().is_some_and(|border| {
        ["left", "right", "top", "bottom", "diagonal", "start", "end"]
            .iter()
            .all(|tag| {
                xml_blocks(border, tag).iter().all(|side| {
                    !ooxml::parse_attributes(
                        side.trim_start_matches(&format!("<{tag}"))
                            .trim_end_matches('>')
                            .trim_end_matches('/'),
                    )
                    .contains_key("style")
                })
            })
    });
    let base_style_supported = xml_section(&xml, "cellStyleXfs")
        .and_then(|section| xml_blocks(section, "xf").first().copied())
        .is_none_or(|xf| {
            let attrs = ooxml::parse_attributes(xf.trim_start_matches("<xf").trim_end_matches('>'));
            ["fontId", "fillId", "borderId", "numFmtId"]
                .iter()
                .all(|key| attrs.get(*key).is_none_or(|value| value == "0"))
                && xml_blocks(xf, "alignment").is_empty()
                && xml_blocks(xf, "protection").is_empty()
        });
    let default_supported = default_font_supported
        && default_fill_supported
        && default_border_supported
        && base_style_supported;
    let default_format = read_default_format(&xml, &fonts, &fills, &borders);
    let Some(cell_xfs) = xml_section(&xml, "cellXfs") else {
        return Ok(StyleCatalog {
            formats: vec![Some(json!({}))],
            default_format,
            default_supported,
        });
    };
    let mut formats = Vec::new();
    for xf in xml_blocks(cell_xfs, "xf") {
        let attributes =
            ooxml::parse_attributes(xf.trim_start_matches("<xf").trim_end_matches('>'));
        if attributes
            .get("pivotButton")
            .is_some_and(|value| value == "1")
            || attributes
                .get("quotePrefix")
                .is_some_and(|value| value == "1")
        {
            formats.push(None);
            continue;
        }
        let mut format = serde_json::Map::new();
        let font_index = attributes
            .get("fontId")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        if font_index > 0 {
            let Some(font) = fonts.get(font_index) else {
                formats.push(None);
                continue;
            };
            let mut properties = serde_json::Map::new();
            for (tag, key) in [("b", "bold"), ("i", "italic")] {
                if let Some(attrs) = ooxml::elements(font, tag).first()
                    && attrs
                        .get("val")
                        .is_none_or(|value| value != "0" && !value.eq_ignore_ascii_case("false"))
                {
                    properties.insert(key.into(), json!(true));
                }
            }
            if let Some(attrs) = ooxml::elements(font, "sz").first() {
                let Some(size) = attrs.get("val").and_then(|value| value.parse::<f64>().ok())
                else {
                    formats.push(None);
                    continue;
                };
                if size != 11.0 {
                    properties.insert("size".into(), json!(size));
                }
            }
            if let Some(attrs) = ooxml::elements(font, "name").first()
                && let Some(family) = attrs.get("val")
            {
                if family.is_empty() {
                    formats.push(None);
                    continue;
                }
                properties.insert("family".into(), json!(family));
            }
            let font_block = xml_blocks(font, "font").first().copied().unwrap_or(font);
            if !ooxml::elements(font_block, "color").is_empty() {
                if let Some(color) = style_color(font_block) {
                    properties.insert("color".into(), json!(color));
                } else {
                    formats.push(None);
                    continue;
                }
            }
            let unsupported = ["u", "strike", "outline", "shadow", "vertAlign"]
                .iter()
                .any(|tag| !ooxml::elements(font, tag).is_empty());
            if unsupported {
                formats.push(None);
                continue;
            }
            if !properties.is_empty() {
                format.insert("font".into(), Value::Object(properties));
            }
        }
        let fill_index = attributes
            .get("fillId")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        if fill_index > 0 {
            let Some(fill) = fills.get(fill_index) else {
                formats.push(None);
                continue;
            };
            let pattern_elements = ooxml::elements(fill, "patternFill");
            let Some(pattern) = pattern_elements.first() else {
                formats.push(None);
                continue;
            };
            if pattern
                .get("patternType")
                .is_none_or(|value| value == "none")
            {
                // No fill uses the workbook default.
            } else if pattern
                .get("patternType")
                .is_some_and(|value| value == "solid")
            {
                if let Some(color) = style_color(fill) {
                    format.insert("fill".into(), json!(color));
                } else {
                    formats.push(None);
                    continue;
                }
            } else {
                formats.push(None);
                continue;
            }
        }
        let border_index = attributes
            .get("borderId")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        if border_index > 0 {
            let Some(border) = borders.get(border_index) else {
                formats.push(None);
                continue;
            };
            let border_attributes =
                ooxml::parse_attributes(border.trim_start_matches("<border").trim_end_matches('>'));
            if ["diagonalUp", "diagonalDown", "outline"].iter().any(|key| {
                border_attributes
                    .get(*key)
                    .is_some_and(|value| value == "1")
            }) || xml_blocks(border, "diagonal").iter().any(|side| {
                ooxml::parse_attributes(
                    side.trim_start_matches("<diagonal")
                        .trim_end_matches('>')
                        .trim_end_matches('/'),
                )
                .contains_key("style")
            }) || ["start", "end"].iter().any(|tag| {
                xml_blocks(border, tag).iter().any(|side| {
                    ooxml::parse_attributes(
                        side.trim_start_matches(&format!("<{tag}"))
                            .trim_end_matches('>')
                            .trim_end_matches('/'),
                    )
                    .contains_key("style")
                })
            }) {
                formats.push(None);
                continue;
            }
            let mut sides = serde_json::Map::new();
            let mut supported = true;
            for (tag, key) in [
                ("top", "top"),
                ("bottom", "bottom"),
                ("left", "left"),
                ("right", "right"),
            ] {
                let Some(side) = xml_blocks(border, tag).first().copied() else {
                    continue;
                };
                let side_attrs = ooxml::parse_attributes(
                    side.trim_start_matches(&format!("<{tag}"))
                        .trim_end_matches('>')
                        .trim_end_matches('/'),
                );
                let Some(style) = side_attrs.get("style") else {
                    continue;
                };
                let supported_style = matches!(
                    style.as_str(),
                    "none"
                        | "thin"
                        | "medium"
                        | "dashed"
                        | "dotted"
                        | "thick"
                        | "double"
                        | "hair"
                        | "mediumDashed"
                        | "dashDot"
                        | "mediumDashDot"
                        | "dashDotDot"
                        | "mediumDashDotDot"
                        | "slantDashDot"
                );
                if !supported_style {
                    supported = false;
                    break;
                }
                let mut side_value = serde_json::Map::new();
                side_value.insert("style".into(), json!(style));
                if !ooxml::elements(side, "color").is_empty() {
                    if let Some(color) = style_color(side) {
                        side_value.insert("color".into(), json!(color));
                    } else if !ooxml::elements(side, "color")
                        .iter()
                        .any(|color| color.get("auto").is_some_and(|value| value == "1"))
                    {
                        supported = false;
                        break;
                    }
                }
                sides.insert(key.into(), Value::Object(side_value));
            }
            if !supported {
                formats.push(None);
                continue;
            }
            if !sides.is_empty() {
                format.insert("borders".into(), Value::Object(sides));
            }
        }
        let number_format_id = attributes
            .get("numFmtId")
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(0);
        if number_format_id > 0 {
            let number_format = number_formats
                .get(&number_format_id)
                .map(String::as_str)
                .or_else(|| built_in_formats.get(&number_format_id).copied());
            if let Some(number_format) = number_format {
                format.insert("numberFormat".into(), json!(number_format));
            } else {
                formats.push(None);
                continue;
            }
        }
        let alignments = xml_blocks(xf, "alignment");
        if let Some(alignment) = alignments.first() {
            let attrs = ooxml::parse_attributes(
                alignment
                    .trim_start_matches("<alignment")
                    .trim_end_matches('>')
                    .trim_end_matches('/'),
            );
            let mut has_unsupported = attrs
                .keys()
                .any(|key| !["horizontal", "vertical", "wrapText"].contains(&key.as_str()));
            let mut horizontal = attrs.get("horizontal").cloned();
            if horizontal.as_deref() == Some("general") {
                horizontal = None;
            }
            if horizontal.as_deref().is_some_and(|value| {
                !["left", "center", "right"]
                    .iter()
                    .any(|candidate| *candidate == value)
            }) {
                has_unsupported = true;
            }
            let vertical = attrs.get("vertical").cloned();
            if vertical.as_deref().is_some_and(|value| {
                !["top", "center", "bottom"]
                    .iter()
                    .any(|candidate| *candidate == value)
            }) {
                has_unsupported = true;
            }
            if has_unsupported {
                formats.push(None);
                continue;
            }
            if let Some(value) = horizontal {
                format.insert("horizontalAlignment".into(), json!(value));
            }
            if let Some(value) = vertical {
                format.insert("verticalAlignment".into(), json!(value));
            }
            if let Some(value) = attrs.get("wrapText") {
                format.insert(
                    "wrapText".into(),
                    json!(value == "1" || value.eq_ignore_ascii_case("true")),
                );
            }
        }
        if !xml_blocks(xf, "protection").is_empty() {
            let protections = xml_blocks(xf, "protection");
            let attrs = ooxml::parse_attributes(
                protections[0]
                    .trim_start_matches("<protection")
                    .trim_end_matches('>')
                    .trim_end_matches('/'),
            );
            if attrs.get("locked").is_some_and(|value| value == "0")
                || attrs.get("hidden").is_some_and(|value| value == "1")
            {
                formats.push(None);
                continue;
            }
        }
        formats.push(Some(Value::Object(format)));
    }
    if formats.is_empty() {
        formats.push(Some(json!({})));
    }
    Ok(StyleCatalog {
        formats,
        default_format,
        default_supported,
    })
}

pub fn read_default_format(xml: &str, fonts: &[&str], fills: &[&str], borders: &[&str]) -> Value {
    let base_xf = xml_section(xml, "cellStyleXfs")
        .map(|section| xml_blocks(section, "xf"))
        .and_then(|styles| styles.first().copied())
        .unwrap_or("<xf/>");
    let attributes =
        ooxml::parse_attributes(base_xf.trim_start_matches("<xf").trim_end_matches('>'));
    let font_index = attributes
        .get("fontId")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    let mut font = serde_json::Map::new();
    if let Some(font_xml) = fonts.get(font_index) {
        let name_attributes = ooxml::elements(font_xml, "name");
        let name = name_attributes.first().and_then(|attrs| attrs.get("val"));
        font.insert(
            "family".into(),
            json!(name.map_or("Calibri", String::as_str)),
        );
        let size = ooxml::elements(font_xml, "sz")
            .first()
            .and_then(|attrs| attrs.get("val"))
            .and_then(|value| value.parse::<f64>().ok())
            .unwrap_or(11.0);
        font.insert("size".into(), json!(size));
        for (tag, key) in [("b", "bold"), ("i", "italic")] {
            if let Some(attrs) = ooxml::elements(font_xml, tag).first()
                && attrs
                    .get("val")
                    .is_none_or(|value| value != "0" && !value.eq_ignore_ascii_case("false"))
            {
                font.insert(key.into(), json!(true));
            }
        }
        if let Some(color) = style_color(font_xml) {
            font.insert("color".into(), json!(color));
        } else {
            font.insert("color".into(), json!("#000000"));
        }
    } else {
        font.insert("family".into(), json!("Calibri"));
        font.insert("size".into(), json!(11));
        font.insert("color".into(), json!("#000000"));
    }
    let mut format = serde_json::Map::new();
    format.insert("font".into(), Value::Object(font));
    let fill_index = attributes
        .get("fillId")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    if let Some(fill) = fills.get(fill_index) {
        let pattern = ooxml::elements(fill, "patternFill")
            .first()
            .cloned()
            .unwrap_or_default();
        if pattern
            .get("patternType")
            .is_some_and(|value| value == "solid")
            && let Some(color) = style_color(fill)
        {
            format.insert("fill".into(), json!(color));
        }
    }
    let border_index = attributes
        .get("borderId")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    if let Some(border) = borders.get(border_index) {
        let mut sides = serde_json::Map::new();
        for (tag, key) in [
            ("top", "top"),
            ("bottom", "bottom"),
            ("left", "left"),
            ("right", "right"),
        ] {
            let Some(side) = xml_blocks(border, tag).first().copied() else {
                continue;
            };
            let attrs = ooxml::parse_attributes(
                side.trim_start_matches(&format!("<{tag}"))
                    .trim_end_matches('>')
                    .trim_end_matches('/'),
            );
            let Some(style) = attrs.get("style") else {
                continue;
            };
            let mut value = serde_json::Map::new();
            value.insert("style".into(), json!(style));
            if let Some(color) = style_color(side) {
                value.insert("color".into(), json!(color));
            }
            sides.insert(key.into(), Value::Object(value));
        }
        if !sides.is_empty() {
            format.insert("borders".into(), Value::Object(sides));
        }
    }
    let number_format_id = attributes
        .get("numFmtId")
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);
    if number_format_id > 0 {
        let custom = xml_section(xml, "numFmts")
            .and_then(|section| {
                ooxml::elements(section, "numFmt").into_iter().find(|item| {
                    item.get("numFmtId")
                        .and_then(|value| value.parse::<u32>().ok())
                        == Some(number_format_id)
                })
            })
            .and_then(|item| item.get("formatCode").cloned());
        let built_in = match number_format_id {
            1 => Some("0"),
            2 => Some("0.00"),
            3 => Some("#,##0"),
            4 => Some("#,##0.00"),
            5 => Some("$#,##0_);($#,##0)"),
            6 => Some("$#,##0_);[Red]($#,##0)"),
            7 => Some("$#,##0.00_);($#,##0.00)"),
            8 => Some("$#,##0.00_);[Red]($#,##0.00)"),
            9 => Some("0%"),
            10 => Some("0.00%"),
            11 => Some("0.00E+00"),
            12 => Some("# ?/?"),
            13 => Some("# ??/??"),
            14 => Some("m/d/yy"),
            15 => Some("d-mmm-yy"),
            16 => Some("d-mmm"),
            17 => Some("mmm-yy"),
            18 => Some("h:mm AM/PM"),
            19 => Some("h:mm:ss AM/PM"),
            20 => Some("h:mm"),
            21 => Some("h:mm:ss"),
            22 => Some("m/d/yy h:mm"),
            37 => Some("#,##0 ;(#,##0)"),
            38 => Some("#,##0 ;[Red](#,##0)"),
            39 => Some("#,##0.00;(#,##0.00)"),
            40 => Some("#,##0.00;[Red](#,##0.00)"),
            49 => Some("@"),
            _ => None,
        };
        if let Some(number_format) = custom.or_else(|| built_in.map(str::to_owned)) {
            format.insert("numberFormat".into(), json!(number_format));
        }
    }
    if let Some(alignment) = xml_blocks(&base_xf, "alignment").first() {
        let attrs = ooxml::parse_attributes(
            alignment
                .trim_start_matches("<alignment")
                .trim_end_matches('>')
                .trim_end_matches('/'),
        );
        if let Some(horizontal) = attrs
            .get("horizontal")
            .filter(|value| value.as_str() != "general")
        {
            format.insert("horizontalAlignment".into(), json!(horizontal));
        }
        if let Some(vertical) = attrs.get("vertical") {
            format.insert("verticalAlignment".into(), json!(vertical));
        }
        if let Some(wrap) = attrs.get("wrapText") {
            format.insert(
                "wrapText".into(),
                json!(wrap == "1" || wrap.eq_ignore_ascii_case("true")),
            );
        }
    }
    Value::Object(format)
}

pub(super) fn is_default_writer_theme(xml: &str) -> bool {
    // rust_xlsxwriter emits the legacy Office theme below in every new file.
    // It has no custom workbook styling to preserve, so treating it as a
    // lossy feature would make Ruxex reject its own files on round-trip.
    let office_colors = [
        "<a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\"/></a:dk1>",
        "<a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\"/></a:lt1>",
        "<a:dk2><a:srgbClr val=\"1F497D\"/></a:dk2>",
        "<a:lt2><a:srgbClr val=\"EEECE1\"/></a:lt2>",
        "<a:accent1><a:srgbClr val=\"4F81BD\"/></a:accent1>",
        "<a:accent2><a:srgbClr val=\"C0504D\"/></a:accent2>",
        "<a:accent3><a:srgbClr val=\"9BBB59\"/></a:accent3>",
        "<a:accent4><a:srgbClr val=\"8064A2\"/></a:accent4>",
        "<a:accent5><a:srgbClr val=\"4BACC6\"/></a:accent5>",
        "<a:accent6><a:srgbClr val=\"F79646\"/></a:accent6>",
        "<a:hlink><a:srgbClr val=\"0000FF\"/></a:hlink>",
        "<a:folHlink><a:srgbClr val=\"800080\"/></a:folHlink>",
    ];
    xml.contains("<a:theme ")
        && xml.contains("name=\"Office Theme\"")
        && xml.contains("<a:clrScheme name=\"Office\">")
        && office_colors.iter().all(|color| xml.contains(color))
        && xml.contains("<a:fontScheme name=\"Office\">")
        && xml.contains("<a:latin typeface=\"Cambria\"/>")
        && xml.contains("<a:latin typeface=\"Calibri\"/>")
}
