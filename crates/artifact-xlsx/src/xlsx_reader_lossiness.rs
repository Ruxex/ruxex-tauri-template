use super::*;

fn add_lossy_feature(
    features: &mut BTreeMap<String, (String, Vec<String>)>,
    id: &str,
    part: &str,
    message: &str,
) {
    let entry = features
        .entry(id.to_owned())
        .or_insert_with(|| (message.to_owned(), Vec::new()));
    if !entry.1.iter().any(|existing| existing == part) {
        entry.1.push(part.to_owned());
    }
}

fn supported_package_part(name: &str) -> bool {
    name == "[Content_Types].xml"
        || name == "_rels/.rels"
        || name == "docProps/app.xml"
        || name == "docProps/core.xml"
        || name == "xl/workbook.xml"
        || name == "xl/_rels/workbook.xml.rels"
        || name == "xl/styles.xml"
        || name == "xl/sharedStrings.xml"
        || name == "xl/theme/theme1.xml"
        || name
            .strip_prefix("xl/worksheets/sheet")
            .is_some_and(|tail| {
                tail.strip_suffix(".xml")
                    .is_some_and(|index| index.parse::<usize>().is_ok())
            })
        || name
            .strip_prefix("xl/worksheets/_rels/sheet")
            .is_some_and(|tail| {
                tail.strip_suffix(".xml.rels")
                    .is_some_and(|index| index.parse::<usize>().is_ok())
            })
        || name.strip_prefix("xl/tables/table").is_some_and(|tail| {
            tail.strip_suffix(".xml")
                .is_some_and(|index| index.parse::<usize>().is_ok())
        })
}

pub(crate) fn read_lossy_features(input_path: &str) -> Result<Vec<Value>, ArtifactError> {
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "xlsx_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut features = BTreeMap::new();
    let uses_1904_epoch = super::read_xlsx_uses_1904_epoch(input_path)?;
    let style_catalog = read_style_catalog(input_path)?;
    let supported_note_parts = super::xlsx_notes::supported_note_package_parts(input_path)?;
    let supported_threaded_comment_parts =
        super::xlsx_comments::read_threaded_comment_package(input_path)?.parts;
    let supported_image_parts = super::xlsx_images::supported_image_package_parts(input_path)?;
    if !style_catalog.default_supported {
        add_lossy_feature(
            &mut features,
            "cell-styles",
            "xl/styles.xml",
            "The workbook default cell style is outside the supported Ruxex format subset.",
        );
    }
    let names = (0..archive.len())
        .filter_map(|index| {
            archive
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .collect::<Vec<_>>();

    for name in &names {
        if name.ends_with('/') {
            continue;
        }
        if supported_note_parts.contains(name)
            || supported_image_parts.contains(name)
            || supported_threaded_comment_parts.contains(name)
        {
            continue;
        }
        if name.starts_with("xl/media/") {
            add_lossy_feature(
                &mut features,
                "images",
                name,
                "Image content is not reconstructed by the Ruxex importer.",
            );
        } else if name.starts_with("xl/charts/") {
            add_lossy_feature(
                &mut features,
                "charts",
                name,
                "Imported chart series, styles, and relationships are not fully reconstructed.",
            );
        } else if name.starts_with("xl/drawings/") {
            add_lossy_feature(
                &mut features,
                "drawings",
                name,
                "Drawing anchors and non-chart drawing objects are not fully reconstructed.",
            );
        } else if name.starts_with("xl/threadedComments/") {
            add_lossy_feature(
                &mut features,
                "threaded-comments",
                name,
                "Threaded comments are not reconstructed.",
            );
        } else if name.starts_with("xl/comments") || name.starts_with("xl/notes") {
            add_lossy_feature(
                &mut features,
                "cell-notes",
                name,
                "Imported cell note content is not reconstructed.",
            );
        } else if name.starts_with("xl/theme/") {
            let is_default = read_xlsx_zip_text(input_path, name)?
                .is_some_and(|xml| is_default_writer_theme(&xml));
            if !is_default {
                add_lossy_feature(
                    &mut features,
                    "themes",
                    name,
                    "Custom workbook theme definitions are not reconstructed.",
                );
            }
        } else if name.starts_with("xl/pivotTables/") || name.starts_with("xl/pivotCache/") {
            add_lossy_feature(
                &mut features,
                "pivot-tables",
                name,
                "PivotTable parts require their source package and unchanged worksheet structure for round-trip export.",
            );
        } else if name.starts_with("xl/externalLinks/") {
            add_lossy_feature(
                &mut features,
                "external-links",
                name,
                "External workbook links are not reconstructed.",
            );
        } else if name == "xl/connections.xml" || name.starts_with("xl/queryTables/") {
            add_lossy_feature(
                &mut features,
                "external-data",
                name,
                "External data connections and query tables are not reconstructed.",
            );
        } else if name == "xl/vbaProject.bin" {
            add_lossy_feature(
                &mut features,
                "macros",
                name,
                "VBA projects are not reconstructed.",
            );
        } else if name.starts_with("xl/") && !supported_package_part(name) {
            add_lossy_feature(
                &mut features,
                "unsupported-package-parts",
                name,
                "This OOXML package part is not handled by the Ruxex workbook model.",
            );
        } else if !supported_package_part(name) {
            add_lossy_feature(
                &mut features,
                "unsupported-package-parts",
                name,
                "This OOXML package part is not handled by the Ruxex workbook model.",
            );
        }

        if name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml") {
            if let Some(xml) = read_xlsx_zip_text(input_path, name)? {
                if parse_xlsx_auto_filter(&xml).1 {
                    add_lossy_feature(
                        &mut features,
                        "worksheet-auto-filters",
                        name,
                        "Worksheet AutoFilter ranges and active criteria are not reconstructed.",
                    );
                }
                let formula_elements = ooxml::elements(&xml, "f");
                if formula_elements
                    .iter()
                    .any(|formula| formula.get("t").is_some_and(|kind| kind == "shared"))
                    && super::expand_shared_formula_groups(&xml).is_none()
                {
                    add_lossy_feature(
                        &mut features,
                        "shared-formulas",
                        name,
                        "Shared formula groups are not expanded or reconstructed.",
                    );
                }
                if formula_elements
                    .iter()
                    .any(|formula| formula.get("t").is_some_and(|kind| kind == "array"))
                    && super::read_xlsx_array_formulas(&xml).is_none()
                {
                    add_lossy_feature(
                        &mut features,
                        "array-formulas",
                        name,
                        "Array formula metadata is malformed or outside the supported preservation boundary.",
                    );
                }
                let has_unsupported_iso_date = ooxml::blocks(&xml, "c").iter().any(|cell_xml| {
                    let is_date_cell = ooxml::elements(cell_xml, "c")
                        .first()
                        .and_then(|attributes| attributes.get("t"))
                        .is_some_and(|kind| kind == "d");
                    if !is_date_cell {
                        return false;
                    }
                    ooxml::text_values(cell_xml, "v")
                        .first()
                        .is_none_or(|value| {
                            super::iso_datetime_to_excel_serial(value, uses_1904_epoch).is_none()
                        })
                });
                if has_unsupported_iso_date {
                    add_lossy_feature(
                        &mut features,
                        "iso-date-cells",
                        name,
                        "ISO-formatted date or time cells with unsupported timezone or value syntax cannot be converted to Excel serial values.",
                    );
                }
                if super::xlsx_data_tables::read_xlsx_data_tables_from_xml(&xml).1 {
                    add_lossy_feature(
                        &mut features,
                        "data-tables",
                        name,
                        "Native What-If Data Tables use a shape outside the supported one-variable or two-variable import/edit subset.",
                    );
                }
                if parse_xlsx_data_validations(&xml).1 {
                    add_lossy_feature(
                        &mut features,
                        "data-validation",
                        name,
                        "One or more validation rules use a structure outside the supported import/edit subset.",
                    );
                }
                if conditional_formats::parse_xlsx_conditional_formats(input_path, &xml)?.1 {
                    add_lossy_feature(
                        &mut features,
                        "conditional-formatting",
                        name,
                        "One or more conditional formatting rules or styles use a structure outside the supported import/edit subset.",
                    );
                }
                if xml.contains("<hyperlinks") {
                    add_lossy_feature(
                        &mut features,
                        "hyperlinks",
                        name,
                        "Standard worksheet hyperlinks can be preserved only while worksheet names/order and cell address ordering remain unchanged.",
                    );
                }
                if xml.contains("<sheetProtection") {
                    add_lossy_feature(
                        &mut features,
                        "sheet-protection",
                        name,
                        "Worksheet protection settings are not reconstructed.",
                    );
                }
                if xml.contains("<pageSetup")
                    || xml.contains("<headerFooter")
                    || xml.contains("<printOptions")
                {
                    add_lossy_feature(
                        &mut features,
                        "print-layout",
                        name,
                        "Print layout and header/footer settings are not reconstructed.",
                    );
                }
                if xml.contains("<extLst")
                    && !conditional_formats::conditional_format_extensions_supported(&xml)
                {
                    add_lossy_feature(
                        &mut features,
                        "extension-parts",
                        name,
                        "Excel extension parts are not reconstructed.",
                    );
                }
                if ooxml::elements(&xml, "c ").iter().any(|cell| {
                    cell.get("s")
                        .and_then(|value| value.parse::<usize>().ok())
                        .is_some_and(|style| style > 0 && style_catalog.get(style).is_none())
                }) {
                    add_lossy_feature(
                        &mut features,
                        "cell-styles",
                        name,
                        "Some imported cell styles use features that are not reconstructed.",
                    );
                }
                if ooxml::elements(&xml, "row").iter().any(|row| {
                    validation_boolean(row, "hidden", false)
                        && row.keys().any(|key| {
                            !["r", "hidden", "spans", "ht", "customHeight"].contains(&key.as_str())
                        })
                }) || ooxml::elements(&xml, "col").iter().any(|col| {
                    column_is_hidden(col)
                        && col.keys().any(|key| {
                            !["min", "max", "width", "hidden", "customWidth", "bestFit"]
                                .contains(&key.as_str())
                        })
                }) {
                    add_lossy_feature(
                        &mut features,
                        "hidden-rows-columns",
                        name,
                        "Hidden row or column metadata contains unsupported grouping, style, or other attributes.",
                    );
                }
                if let Some(tab_color) = ooxml::elements(&xml, "tabColor").first()
                    && (tab_color.get("rgb").is_none()
                        || tab_color
                            .get("rgb")
                            .is_some_and(|color| color.len() != 8 || !color.starts_with("FF")))
                {
                    add_lossy_feature(
                        &mut features,
                        "sheet-tab-color",
                        name,
                        "Theme-based and transparent worksheet tab colors are not reconstructed.",
                    );
                }
            }
        } else if name == "xl/workbook.xml" {
            if let Some(xml) = read_xlsx_zip_text(input_path, name)? {
                for block in xml_blocks(&xml, "definedName") {
                    let attributes = ooxml::parse_attributes(block);
                    let name_value = attributes
                        .get("name")
                        .map(|value| decode_xml_attribute(value))
                        .unwrap_or_default();
                    let filter_database = name_value == "_xlnm._FilterDatabase";
                    let unsupported_attributes = attributes.keys().any(|key| {
                        if filter_database {
                            !["name", "localSheetId", "hidden"].contains(&key.as_str())
                        } else {
                            !["name", "localSheetId"].contains(&key.as_str())
                        }
                    });
                    let builtin_name = name_value.starts_with("_xlnm.")
                        && !(filter_database
                            && supported_filter_database(input_path, &xml, block)?);
                    let sheet_count = ooxml::elements(&xml, "sheet").len();
                    let invalid_scope = attributes.get("localSheetId").is_some_and(|value| {
                        value
                            .parse::<usize>()
                            .map_or(true, |index| index >= sheet_count)
                    });
                    if unsupported_attributes || builtin_name || invalid_scope {
                        add_lossy_feature(
                            &mut features,
                            "defined-names",
                            name,
                            "One or more defined names use built-in or metadata features outside the supported round-trip subset.",
                        );
                        break;
                    }
                }
                if xml.contains("<externalReferences") {
                    add_lossy_feature(
                        &mut features,
                        "external-links",
                        name,
                        "External workbook references are not reconstructed.",
                    );
                }
                if ooxml::elements(&xml, "sheet").iter().any(|sheet| {
                    sheet.get("state").is_some_and(|value| {
                        !["visible", "hidden", "veryHidden"].contains(&value.as_str())
                    })
                }) {
                    add_lossy_feature(
                        &mut features,
                        "hidden-sheets",
                        name,
                        "A worksheet uses an unsupported visibility state.",
                    );
                }
            }
        } else if name.starts_with("xl/tables/table") && name.ends_with(".xml") {
            if let Some(xml) = read_xlsx_zip_text(input_path, name)?
                && ooxml::elements(&xml, "tableStyleInfo")
                    .first()
                    .and_then(|style| style.get("name"))
                    .is_some_and(|style| table_style_from_name(style).is_none())
            {
                add_lossy_feature(
                    &mut features,
                    "table-style",
                    name,
                    "Custom or unsupported table styles cannot be reconstructed.",
                );
            }
        }
    }

    Ok(features
        .into_iter()
        .map(|(id, (message, parts))| json!({"id": id, "message": message, "parts": parts}))
        .collect())
}
