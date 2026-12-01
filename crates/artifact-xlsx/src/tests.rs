use super::*;
use std::path::PathBuf;

#[test]
fn parses_supported_worksheet_auto_filter_lists_and_custom_conditions() {
    let xml = r#"<worksheet><autoFilter ref="A1:B5"><filterColumn colId="0"><filters><filter val="East"/><filter val="West"/></filters></filterColumn><filterColumn colId="1"><customFilters><customFilter operator="greaterThan" val="200"/><customFilter operator="lessThan" val="150"/></customFilters></filterColumn></autoFilter></worksheet>"#;
    let (filter, unsupported) = parse_xlsx_auto_filter(xml);
    assert!(!unsupported);
    assert_eq!(
        filter.unwrap(),
        json!({
            "range": "A1:B5",
            "columns": [
                {"column": 0, "values": ["East", "West"], "includeBlanks": false},
                {"column": 1, "operator": "greaterThan", "value": 200.0, "operator2": "lessThan", "value2": 150.0, "logic": "or"}
            ]
        })
    );

    let unsupported_xml = r#"<worksheet><autoFilter ref="A1:B5"><filterColumn colId="0"><filters><dateGroupItem dateTimeGrouping="month" month="1"/></filters></filterColumn></autoFilter></worksheet>"#;
    assert!(parse_xlsx_auto_filter(unsupported_xml).1);
}

#[test]
fn renders_workbooks_with_betteroffice_to_png_without_office_runtime() {
    let input = temp_path("betteroffice-render.json");
    let workbook = temp_path("betteroffice-render.xlsx");
    let png = temp_path("betteroffice-render.png");
    write_json(
        &input,
        &json!({"sheets":[{"name":"Preview","rows":[["Season","Value"],["春",12],["夏",18]]}]}),
    );
    create_xlsx(input.to_str().unwrap(), workbook.to_str().unwrap()).unwrap();

    let result = render_xlsx(workbook.to_str().unwrap(), png.to_str().unwrap(), 1.0).unwrap();

    let rendered = fs::read(&png).unwrap();
    assert!(rendered.starts_with(b"\x89PNG\r\n\x1a\n"));
    assert!(result["width"].as_u64().unwrap() > 0);
    assert!(result["height"].as_u64().unwrap() > 0);
    assert_eq!(
        render_xlsx(workbook.to_str().unwrap(), png.to_str().unwrap(), 3.0)
            .unwrap_err()
            .code,
        "invalid_render_options"
    );
}

#[test]
fn writes_worksheet_autofilter_ranges_list_and_custom_conditions() {
    let input = temp_path("worksheet-autofilter.json");
    let output = temp_path("worksheet-autofilter.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Data",
                "rows": [["Region", "Sales"], ["East", 100], ["West", 200], ["East", 300], ["North", 400]],
                "auto_filter": {
                    "range": "A1:B5",
                    "columns": [
                        {"index": 0, "values": ["East", "West"], "includeBlanks": false},
                        {"index": 1, "operator": "greaterThan", "value": 200, "operator2": "lessThan", "value2": 150, "logic": "or"}
                    ]
                }
            }]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("<autoFilter ref=\"A1:B5\">"));
    assert!(xml.contains("<filterColumn colId=\"0\"><filters"));
    assert!(xml.contains("<filter val=\"East\""));
    assert!(xml.contains("<filter val=\"West\""));
    assert!(xml.contains("<filterColumn colId=\"1\"><customFilters"));
    assert!(!xml.contains("and=\"1\""));
    assert!(xml.contains("operator=\"greaterThan\" val=\"200\""));
    assert!(xml.contains("operator=\"lessThan\" val=\"150\""));
    assert!(xml.contains("hidden=\"1\""));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_a_temporary_render_print_area_for_the_selected_sheet() {
    let input = temp_path("render-print-area.json");
    let output = temp_path("render-print-area.xlsx");
    write_json(
        &input,
        &json!({
            "renderPrintArea": "$C$20:$D$22",
            "sheets": [{"name": "Range & Review", "rows": [["value"]]}]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/workbook.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("name=\"_xlnm.Print_Area\" localSheetId=\"0\">'Range &amp; Review'!$C$20:$D$22</definedName>"));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn defined_names_round_trip_with_scope_and_reject_invalid_or_duplicate_definitions() {
    let input = temp_path("defined-names.json");
    let output = temp_path("defined-names.xlsx");
    write_json(
        &input,
        &json!({
            "definedNames": [
                {"name":"SalesTotal", "refersTo":"=Data!$B$2:$B$3"},
                {"name":"Threshold", "refersTo":"=10", "scope":"Detail"}
            ],
            "sheets": [
                {"name":"Data", "rows":[["Region", "Sales"], ["East", 10], ["West", 20]]},
                {"name":"Detail", "rows":[]}
            ]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let names = read_xlsx(output.to_str().unwrap()).unwrap()["definedNames"].clone();
    assert_eq!(
        names,
        json!([
            {"name":"SalesTotal", "refersTo":"=Data!$B$2:$B$3", "scope":null},
            {"name":"Threshold", "refersTo":"=10", "scope":"Detail"}
        ])
    );

    let invalid_definitions = [
        (
            json!([{"name":"1bad", "refersTo":"=1"}]),
            "invalid_defined_name",
        ),
        (
            json!([{"name":"Bad Name", "refersTo":"=1"}]),
            "invalid_defined_name",
        ),
        (
            json!([{"name":"Bad", "refersTo":"1"}]),
            "invalid_defined_name",
        ),
        (
            json!([{"name":"Bad", "refersTo":"=1", "scope":"Missing"}]),
            "invalid_defined_name",
        ),
        (
            json!([
                {"name":"Same", "refersTo":"=1"},
                {"name":"same", "refersTo":"=2"}
            ]),
            "duplicate_defined_name",
        ),
    ];
    for (index, (definitions, expected_code)) in invalid_definitions.into_iter().enumerate() {
        let mut workbook = json!({"sheets":[{"name":"Data", "rows":[]}]});
        workbook["definedNames"] = definitions;
        let case_input = temp_path(&format!("defined-name-invalid-{index}.json"));
        let case_output = temp_path(&format!("defined-name-invalid-{index}.xlsx"));
        write_json(&case_input, &workbook);
        let error =
            create_xlsx(case_input.to_str().unwrap(), case_output.to_str().unwrap()).unwrap_err();
        assert!(
            error.code == expected_code,
            "{}: {}",
            error.code,
            error.message
        );
        assert!(!case_output.exists());
        let _ = fs::remove_file(case_input);
    }

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn reads_supported_default_cell_style_inheritance() {
    let styles = r#"<styleSheet><numFmts><numFmt numFmtId="164" formatCode="$#,##0.00"/></numFmts><cellStyleXfs><xf fontId="1" fillId="1" borderId="1" numFmtId="164"><alignment horizontal="left" vertical="center" wrapText="1"/></xf></cellStyleXfs></styleSheet>"#;
    let fonts = [
        r#"<font><name val="Calibri"/><sz val="11"/></font>"#,
        r#"<font><name val="Aptos"/><sz val="12"/><b/><color theme="4"/></font>"#,
    ];

    assert_eq!(
        xlsx_reader::read_default_format(
            styles,
            &fonts,
            &[
                "<fill><patternFill patternType=\"none\"/></fill>",
                "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFFFCC00\"/></patternFill></fill>"
            ],
            &[
                "<border><left/><right/><top/><bottom/></border>",
                "<border><top style=\"thin\"><color rgb=\"FF123456\"/></top></border>"
            ],
        ),
        json!({
            "font": {"family":"Aptos", "size":12.0, "bold":true, "color":"#4F81BD"},
            "fill":"#FFCC00", "borders":{"top":{"style":"thin", "color":"#123456"}},
            "numberFormat":"$#,##0.00", "horizontalAlignment":"left", "verticalAlignment":"center", "wrapText":true
        })
    );
}

#[test]
fn maps_every_builtin_table_style() {
    for (family, last) in [("Light", 21), ("Medium", 28), ("Dark", 11)] {
        for index in 1..=last {
            let name = format!("TableStyle{family}{index}");
            assert!(table_style_from_name(&name).is_some(), "{name}");
        }
    }
    assert!(table_style_from_name("CustomBrandTableStyle").is_none());
}
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_path(label: &str) -> std::path::PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("ruxex-xlsx-{label}-{suffix}"))
}

fn write_json(path: &Path, value: &Value) {
    fs::write(path, serde_json::to_vec(value).unwrap()).unwrap();
}

fn add_external_workbook_link(path: &Path, link_count: usize) -> std::path::PathBuf {
    let updated = path.with_extension("external-links.xlsx");
    let mut source = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    let mut output = zip::ZipWriter::new(fs::File::create(&updated).unwrap());
    for index in 0..source.len() {
        let mut entry = source.by_index(index).unwrap();
        let name = entry.name().to_owned();
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).unwrap();
        if name == "xl/workbook.xml" {
            let xml = String::from_utf8(contents).unwrap();
            let insert_at = xml
                .find("<calcPr")
                .unwrap_or_else(|| xml.rfind("</workbook>").unwrap());
            let references = format!(
                "<externalReferences>{}</externalReferences>",
                (1..=link_count)
                    .map(|index| format!("<externalReference r:id=\"rIdExternal{index}\"/>"))
                    .collect::<String>()
            );
            contents =
                format!("{}{}{}", &xml[..insert_at], references, &xml[insert_at..]).into_bytes();
        } else if name == "xl/_rels/workbook.xml.rels" {
            let xml = String::from_utf8(contents).unwrap();
            let relations = (1..=link_count).map(|index| format!("<Relationship Id=\"rIdExternal{index}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink\" Target=\"externalLinks/externalLink{index}.xml\"/>" )).collect::<String>();
            contents = xml
                .replace("</Relationships>", &format!("{relations}</Relationships>"))
                .into_bytes();
        } else if name == "[Content_Types].xml" {
            let xml = String::from_utf8(contents).unwrap();
            let overrides = (1..=link_count).map(|index| format!("<Override PartName=\"/xl/externalLinks/externalLink{index}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml\"/>" )).collect::<String>();
            contents = xml
                .replace("</Types>", &format!("{overrides}</Types>"))
                .into_bytes();
        } else if name == "xl/worksheets/sheet1.xml" {
            let xml = String::from_utf8(contents).unwrap();
            contents = xml
                .replace(
                    "<c r=\"A1\"><v>42</v></c>",
                    "<c r=\"A1\"><f>[Source.xlsx]Sheet1!A1</f><v>42</v></c>",
                )
                .into_bytes();
        }
        output
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output.write_all(&contents).unwrap();
    }
    for index in 1..=link_count {
        for (name, xml) in [
            (
                format!("xl/externalLinks/externalLink{index}.xml"),
                "<externalLink xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><externalBook r:id=\"rId1\"><sheetNames><sheetName val=\"Sheet1\"/></sheetNames><sheetDataSet><sheetData sheetId=\"0\"><row r=\"1\"><cell r=\"A1\" t=\"n\"><v>42</v></cell></row></sheetData></externalBook></externalLink>".to_owned(),
            ),
            (
                format!("xl/externalLinks/_rels/externalLink{index}.xml.rels"),
                format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLinkPath\" Target=\"../Source{index}.xlsx\" TargetMode=\"External\"/></Relationships>"),
            ),
        ] {
            output.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            output.write_all(xml.as_bytes()).unwrap();
        }
    }
    output.finish().unwrap();
    updated
}

#[test]
fn external_workbook_links_round_trip_after_unrelated_edits() {
    let input = temp_path("external-link-source.json");
    let source = temp_path("external-link-source.xlsx");
    let output = temp_path("external-link-roundtrip.xlsx");
    write_json(&input, &json!({"sheets":[{"name":"Data","rows":[[42]]}]}));
    create_xlsx(input.to_str().unwrap(), source.to_str().unwrap()).unwrap();
    let linked_source = add_external_workbook_link(&source, 2);

    let imported = read_xlsx(linked_source.to_str().unwrap()).unwrap();
    assert_eq!(imported["preservableExternalLinks"], json!(true));
    assert_eq!(
        imported["sheets"][0]["formulas"][0][0],
        json!("=[Source.xlsx]Sheet1!A1")
    );

    let roundtrip_input = temp_path("external-link-roundtrip.json");
    write_json(
        &roundtrip_input,
        &json!({
            "sourceXlsxPath": linked_source,
            "preserveImportedExternalLinks": true,
            "sheets": imported["sheets"].clone(),
        }),
    );
    create_xlsx(roundtrip_input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let roundtrip = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(roundtrip["preservableExternalLinks"], json!(true));
    assert_eq!(
        roundtrip["sheets"][0]["formulas"][0][0],
        json!("=[Source.xlsx]Sheet1!A1")
    );
    assert_eq!(
        read_xlsx_zip_text(
            output.to_str().unwrap(),
            "xl/externalLinks/externalLink1.xml"
        )
        .unwrap()
        .unwrap(),
        read_xlsx_zip_text(
            linked_source.to_str().unwrap(),
            "xl/externalLinks/externalLink1.xml"
        )
        .unwrap()
        .unwrap(),
    );
    assert_eq!(
        read_xlsx_zip_text(
            output.to_str().unwrap(),
            "xl/externalLinks/externalLink2.xml"
        )
        .unwrap()
        .unwrap(),
        read_xlsx_zip_text(
            linked_source.to_str().unwrap(),
            "xl/externalLinks/externalLink2.xml"
        )
        .unwrap()
        .unwrap(),
    );
    let workbook_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/workbook.xml")
        .unwrap()
        .unwrap();
    assert!(
        workbook_xml
            .contains("<externalReferences><externalReference r:id=\"rIdRuxexExternalLink1\"/>")
    );
    assert!(workbook_xml.contains("<externalReference r:id=\"rIdRuxexExternalLink2\"/>"));
    assert!(
        read_xlsx_zip_text(
            output.to_str().unwrap(),
            "xl/externalLinks/_rels/externalLink1.xml.rels"
        )
        .unwrap()
        .is_some()
    );
    assert!(
        read_xlsx_zip_text(output.to_str().unwrap(), "xl/_rels/workbook.xml.rels")
            .unwrap()
            .unwrap()
            .contains("Id=\"rIdRuxexExternalLink1\"")
    );
    assert!(
        read_xlsx_zip_text(output.to_str().unwrap(), "xl/_rels/workbook.xml.rels")
            .unwrap()
            .unwrap()
            .contains("Id=\"rIdRuxexExternalLink2\"")
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(source);
    let _ = fs::remove_file(linked_source);
    let _ = fs::remove_file(output);
    let _ = fs::remove_file(roundtrip_input);
}

#[test]
fn reads_native_pivot_table_layout_and_cache_source() {
    let path = temp_path("pivot-inspection.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    let parts = [
        (
            "xl/worksheets/_rels/sheet1.xml.rels",
            r#"<Relationships><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>"#,
        ),
        (
            "xl/pivotTables/pivotTable1.xml",
            r#"<pivotTableDefinition name="SalesByRegion" cacheId="1"><location ref="A1:B3"/><rowFields><field x="0"/></rowFields><colFields><field x="1"/></colFields><pageFields><pageField fld="2"/></pageFields><dataFields><dataField name="Total Sales" fld="3" subtotal="sum"/></dataFields></pivotTableDefinition>"#,
        ),
        (
            "xl/pivotTables/_rels/pivotTable1.xml.rels",
            r#"<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>"#,
        ),
        (
            "xl/pivotCache/pivotCacheDefinition1.xml",
            r#"<pivotCacheDefinition refreshOnLoad="1"><cacheSource type="worksheet"><worksheetSource ref="A1:D25" sheet="Sales"/></cacheSource><cacheFields count="4"><cacheField name="Region"/><cacheField name="Quarter"/><cacheField name="Status"/><cacheField name="Revenue"/></cacheFields></pivotCacheDefinition>"#,
        ),
    ];
    for (name, xml) in parts {
        package
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        package.write_all(xml.as_bytes()).unwrap();
    }
    package.finish().unwrap();

    let pivots = read_xlsx_pivot_tables(path.to_str().unwrap(), 0).unwrap();
    assert_eq!(
        json!(pivots),
        json!([{
            "name":"SalesByRegion", "range":"A1:B3", "cacheId":1,
            "source":{"sheet":"Sales", "range":"A1:D25", "table":""},
            "fields":{"rows":[{"index":0,"name":"Region"}], "columns":[{"index":1,"name":"Quarter"}], "filters":[{"index":2,"name":"Status"}], "values":[{"index":3,"name":"Total Sales","aggregation":"sum"}]},
            "fieldNames":["Region", "Quarter", "Status", "Revenue"],
            "refreshOnLoad":true
        }])
    );
    let _ = fs::remove_file(path);
}

#[test]
fn creates_and_inspects_native_pivot_tables_with_refresh_on_open() {
    let input = temp_path("pivot-create.json");
    let output = temp_path("pivot-create.xlsx");
    let roundtrip_input = temp_path("pivot-preserve.json");
    let roundtrip_output = temp_path("pivot-preserve.xlsx");
    write_json(
        &input,
        &json!({"sheets":[
            {"name":"Sales","rows":[["Region","Quarter","Revenue"],["West","Q1",100],["East","Q1",200],["West","Q2",150]]},
            {"name":"Summary","rows":[],"pivot_tables":[{"sourceRange":"Sales!A1:C4","destination":"A1","rowFields":["Region"],"columnFields":["Quarter"],"filterFields":[],"valueFields":[{"field":"Revenue","function":"sum","name":"Total Revenue"}],"layout":"compact"}]}
        ]}),
    );

    let created = create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    assert_eq!(created["objects"]["pivotTables"], 1);
    let pivot_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/pivotTables/pivotTable1.xml")
        .unwrap()
        .unwrap();
    assert!(pivot_xml.contains("pivotTableDefinition"));
    assert!(pivot_xml.contains("<rowFields"));
    assert!(pivot_xml.contains("<colFields"));
    assert!(pivot_xml.contains("Total Revenue"));
    let cache_xml = read_xlsx_zip_text(
        output.to_str().unwrap(),
        "xl/pivotCache/pivotCacheDefinition1.xml",
    )
    .unwrap()
    .unwrap();
    assert!(
        cache_xml.contains("refreshOnLoad=\"1\"") || cache_xml.contains("refreshOnLoad=\"true\"")
    );
    assert!(
        read_xlsx_zip_text(
            output.to_str().unwrap(),
            "xl/pivotCache/pivotCacheRecords1.xml"
        )
        .unwrap()
        .is_none()
    );

    let reopened = read_xlsx(output.to_str().unwrap()).unwrap();
    let pivot = &reopened["sheets"][1]["pivotTables"][0];
    assert_eq!(pivot["range"], "A1");
    assert_eq!(pivot["source"]["sheet"], "Sales");
    assert_eq!(pivot["fields"]["rows"][0]["name"], "Region");
    assert_eq!(pivot["fields"]["columns"][0]["name"], "Quarter");
    assert_eq!(pivot["fields"]["values"][0]["aggregation"], "sum");
    let pivot_name = pivot["name"].as_str().unwrap();
    assert_eq!(reopened["preservablePivotTables"], true);
    assert!(
        reopened["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|feature| feature["id"] == "pivot-tables")
    );
    write_json(
        &roundtrip_input,
        &json!({
            "sourceXlsxPath": output,
            "preserveImportedPivotTables": true,
            "importedPivotEdits": [{
                "sheetIndex": 1,
                "name": pivot_name,
                "fields": {
                    "rows": [{"index": 1, "name": "Quarter"}],
                    "columns": [{"index": 0, "name": "Region"}],
                    "values": [{"index": 2, "name": "Revenue", "aggregation": "average"}]
                }
            }],
            "sheets": reopened["sheets"].clone()
        }),
    );
    create_xlsx(
        roundtrip_input.to_str().unwrap(),
        roundtrip_output.to_str().unwrap(),
    )
    .unwrap();
    let preserved = read_xlsx(roundtrip_output.to_str().unwrap()).unwrap();
    assert_eq!(preserved["preservablePivotTables"], json!(true));
    assert_eq!(
        preserved["sheets"][1]["pivotTables"][0]["source"]["sheet"],
        json!("Sales")
    );
    let edited_pivot_xml = read_xlsx_zip_text(
        roundtrip_output.to_str().unwrap(),
        "xl/pivotTables/pivotTable1.xml",
    )
    .unwrap()
    .unwrap();
    assert!(edited_pivot_xml.contains("axis=\"axisRow\""));
    assert!(edited_pivot_xml.contains("axis=\"axisCol\""));
    assert!(edited_pivot_xml.contains("subtotal=\"average\""));
    assert!(edited_pivot_xml.contains("<rowFields count=\"1\"><field x=\"1\"/></rowFields>"));
    assert_eq!(
        read_xlsx_zip_text(output.to_str().unwrap(), "xl/pivotTables/pivotTable1.xml")
            .unwrap()
            .unwrap()
            .contains("<colFields count=\"1\""),
        true,
    );
    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
    let _ = fs::remove_file(roundtrip_input);
    let _ = fs::remove_file(roundtrip_output);
}

#[test]
fn parses_a1_ranges_case_insensitively_and_rejects_invalid_bounds() {
    let range = parse_a1_range("b2:AA9").unwrap();
    assert_eq!((range.first_row, range.first_col), (1, 1));
    assert_eq!((range.last_row, range.last_col), (8, 26));
    assert!(parse_a1_range("C3").is_ok());
    assert!(parse_a1_range("XFD1").is_ok());
    for invalid in [
        "", "A0", "1A", "A1:B2:C3", "B2:A1", "A1:Z0", "A1:!2", "ZZZZ1",
    ] {
        assert!(parse_a1_range(invalid).is_err(), "{invalid}");
    }
}

#[test]
fn reads_supported_data_validations_and_flags_unhandled_shapes() {
    let xml = "<worksheet><dataValidations><dataValidation type=\"list\" allowBlank=\"1\" sqref=\"A1:A5\"><formula1>\"Ready,Blocked\"</formula1></dataValidation><dataValidation type=\"whole\" sqref=\"B1:B5\"><formula1>1</formula1><formula2>10</formula2></dataValidation></dataValidations></worksheet>";
    let (validations, unsupported) = parse_xlsx_data_validations(xml);
    assert!(!unsupported);
    assert_eq!(validations.len(), 2);
    assert_eq!(
        validations[0]["rule"]["values"],
        json!(["Ready", "Blocked"])
    );
    assert_eq!(validations[1]["rule"]["operator"], "between");

    let multi_area = "<worksheet><dataValidations><dataValidation type=\"whole\" sqref=\"A1:A2 C1:C2\"><formula1>1</formula1></dataValidation></dataValidations></worksheet>";
    assert!(parse_xlsx_data_validations(multi_area).1);
    let unknown_type = "<worksheet><dataValidations><dataValidation type=\"any\" sqref=\"A1\"/></dataValidations></worksheet>";
    assert!(parse_xlsx_data_validations(unknown_type).1);
}

#[test]
fn reports_lossiness_for_unsupported_workbook_parts_and_worksheet_features() {
    let path = temp_path("lossy-feature-matrix.xlsx");
    let file = std::fs::File::create(&path).unwrap();
    let mut archive = zip::ZipWriter::new(file);
    let entries: [(&str, &[u8]); 25] = [
        ("xl/workbook.xml", br#"<workbook><sheets><sheet name="Data" state="custom"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="9" custom="x">Data!A1:B2</definedName></definedNames><externalReferences/></workbook>"#),
        ("xl/styles.xml", br#"<styleSheet><fonts><font><name val="Aptos"/></font></fonts><cellXfs><xf/></cellXfs></styleSheet>"#),
        ("xl/worksheets/sheet1.xml", br#"<worksheet><sheetData><row r="1" hidden="1" outlineLevel="1"><c r="A1" s="9" t="d"><f t="shared" si="0" ref="A1:A2"/><v>2026-01-01T12:00:00Z</v></c><c r="B1"><f t="shared" si="0"/><v>1</v></c></row></sheetData><cols><col min="1" max="1" hidden="1" outlineLevel="1" style="1"/></cols><autoFilter ref="A1:B2"><filterColumn colId="0"><filters><dateGroupItem dateTimeGrouping="month" month="1"/></filters></filterColumn></autoFilter><dataValidations><dataValidation type="any" sqref="A1"/></dataValidations><conditionalFormatting sqref="A1"><cfRule type="future"/></conditionalFormatting><hyperlinks/><sheetProtection/><pageSetup/><extLst/><tabColor theme="1"/></worksheet>"#),
        ("xl/charts/chart1.xml", b"<chart/>"),
        ("xl/drawings/drawing1.xml", b"<drawing/>"),
        ("xl/comments1.xml", b"<comments/>"),
        ("xl/threadedComments/threadedComment1.xml", b"<ThreadedComments/>"),
        ("xl/theme/theme1.xml", b"<theme name=\"Custom Theme\"/>"),
        ("xl/pivotTables/pivotTable1.xml", b"<pivotTableDefinition/>"),
        ("xl/pivotCache/pivotCacheDefinition1.xml", b"<pivotCacheDefinition/>"),
        ("xl/externalLinks/externalLink1.xml", b"<externalLink/>"),
        ("xl/connections.xml", b"<connections/>"),
        ("xl/queryTables/queryTable1.xml", b"<queryTable/>"),
        ("xl/vbaProject.bin", b"macro"),
        ("xl/customParts/custom.xml", b"<custom/>"),
        ("xl/media/image1.bin", b"image"),
        ("xl/worksheets/sheet2.xml.bak", b"ignored suffix"),
        ("xl/tables/table1.xml", b"<table><tableStyleInfo name=\"CustomStyle\"/></table>"),
        ("custom/item.xml", b"<custom/>"),
        ("docProps/custom.xml", b"<Properties/>"),
        ("xl/worksheets/", b""),
        ("xl/worksheets/_rels/sheet1.xml.rels", b"<Relationships/>"),
        ("xl/_rels/workbook.xml.rels", b"<Relationships/>"),
        ("[Content_Types].xml", b"<Types/>"),
        ("_rels/.rels", b"<Relationships/>"),
    ];
    for (name, contents) in entries {
        archive
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut archive, contents).unwrap();
    }
    archive.finish().unwrap();

    let features = read_lossy_features(path.to_str().unwrap()).unwrap();
    let ids = features
        .iter()
        .filter_map(|feature| feature["id"].as_str())
        .collect::<std::collections::BTreeSet<_>>();
    for expected in [
        "cell-styles",
        "worksheet-auto-filters",
        "shared-formulas",
        "iso-date-cells",
        "data-validation",
        "conditional-formatting",
        "hyperlinks",
        "sheet-protection",
        "print-layout",
        "extension-parts",
        "hidden-rows-columns",
        "sheet-tab-color",
        "defined-names",
        "hidden-sheets",
        "table-style",
        "charts",
        "drawings",
        "cell-notes",
        "threaded-comments",
        "themes",
        "pivot-tables",
        "external-links",
        "external-data",
        "macros",
        "unsupported-package-parts",
        "images",
    ] {
        assert!(ids.contains(expected), "missing {expected}; got {ids:?}");
    }
    let sheet_features = features
        .iter()
        .find(|feature| feature["id"] == "unsupported-package-parts")
        .unwrap();
    assert!(
        sheet_features["parts"]
            .as_array()
            .unwrap()
            .contains(&json!("xl/customParts/custom.xml"))
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn reads_supported_conditional_differential_formats() {
    assert!(conditional_dxf_format("<dxf></dxf>").is_some(), "empty dxf");
    assert!(
        conditional_dxf_format("<dxf><font><b/><color rgb=\"FF38761D\"/></font></dxf>").is_some(),
        "font dxf"
    );
    assert!(
        conditional_dxf_format(
            "<dxf><fill><patternFill><bgColor rgb=\"FFD9EAD3\"/></patternFill></fill></dxf>"
        )
        .is_some(),
        "fill dxf"
    );
    assert!(conditional_dxf_format("<dxf><border><left/><right/><top/><bottom style=\"thin\"><color rgb=\"FF123456\"/></bottom><vertical/><horizontal/></border></dxf>").is_some(), "border dxf");
    let dxf = "<dxf><font><b/><color rgb=\"FF38761D\"/></font><numFmt numFmtId=\"164\" formatCode=\"0.00\"/><fill><patternFill><bgColor rgb=\"FFD9EAD3\"/></patternFill></fill><border><left/><right/><top/><bottom style=\"thin\"><color rgb=\"FF123456\"/></bottom><vertical/><horizontal/></border></dxf>";
    let format = conditional_dxf_format(dxf).unwrap();
    assert_eq!(format["fill"], "#D9EAD3");
    assert_eq!(format["font"]["color"], "#38761D");
    assert_eq!(format["numberFormat"], "0.00");
    assert_eq!(format["borders"]["bottom"]["style"], "thin");
}

#[test]
fn validates_colors_alignments_and_format_values() {
    assert!(parse_color("#A0b1C2").is_ok());
    assert!(parse_color("bad").is_err());
    assert_eq!(
        parse_horizontal_alignment("right").unwrap(),
        FormatAlign::Right
    );
    assert!(parse_horizontal_alignment("justify").is_err());
    assert_eq!(validation_integer(7.0).unwrap(), 7);
    assert!(validation_integer(1.5).is_err());
    assert!(validation_integer(i32::MAX as f64 + 1.0).is_err());
    assert_eq!(
        parse_vertical_alignment("bottom").unwrap(),
        FormatAlign::Bottom
    );
    assert!(parse_vertical_alignment("middle").is_err());

    let valid: FormatInput = serde_json::from_value(json!({
        "range":"A1:B2", "font":{"bold":true,"italic":true,"color":"#112233","size":12.5},
        "fill":"FFFFFF", "horizontal_alignment":"center", "vertical_alignment":"top",
        "wrap_text":true, "number_format":"0.00",
        "borders":{"top":{"style":"thin","color":"#123456"},"bottom":{"style":"double"}}
    }))
    .unwrap();
    assert!(build_format(&valid).is_ok());
    for invalid in [
        json!({"range":"A1","font":{"size":0}}),
        json!({"range":"A1","font":{"size":-1}}),
        json!({"range":"A1","fill":"red"}),
        json!({"range":"A1","number_format":""}),
        json!({"range":"A1","borders":{"top":{"style":"hairline"}}}),
    ] {
        let format: FormatInput = serde_json::from_value(invalid).unwrap();
        assert!(build_format(&format).is_err());
    }
    let infinite_size = FormatInput {
        range: "A1".into(),
        font: Some(FontInput {
            family: None,
            bold: None,
            italic: None,
            color: None,
            size: Some(f64::INFINITY),
        }),
        fill: None,
        horizontal_alignment: None,
        vertical_alignment: None,
        wrap_text: None,
        number_format: None,
        borders: None,
    };
    assert!(build_format(&infinite_size).is_err());
}

#[test]
fn formula_values_and_chart_ranges_cover_supported_shapes() {
    assert_eq!(
        formula_result(Some(&json!("text"))).as_deref(),
        Some("text")
    );
    assert_eq!(formula_result(Some(&json!(true))).as_deref(), Some("true"));
    assert_eq!(formula_result(Some(&json!(42))).as_deref(), Some("42"));
    assert_eq!(formula_result(Some(&Value::Null)), None);
    assert_eq!(formula_result(None), None);
    assert_eq!(formula_result(Some(&json!([]))), None);
    assert_eq!(formula_result(Some(&json!({}))), None);
    assert_eq!(chart_range("Revenue", "A1:B4"), "Revenue!A1:B4");
    assert_eq!(chart_range("Revenue", "Other!A1:B4"), "Other!A1:B4");
    for chart in [
        "column",
        "bar",
        "line",
        "pie",
        "doughnut",
        "area",
        "areaStacked",
        "areaPercentStacked",
        "columnStacked",
        "columnPercentStacked",
        "barStacked",
        "barPercentStacked",
        "lineStacked",
        "linePercentStacked",
        "radar",
        "radarWithMarkers",
        "radarFilled",
        "scatter",
        "scatterStraight",
        "scatterStraightWithMarkers",
        "scatterSmooth",
        "scatterSmoothWithMarkers",
        "bubble",
        "stock",
    ] {
        assert!(chart_type(chart).is_ok());
    }
}

#[test]
fn writes_chart_data_labels_for_each_series() {
    let input = temp_path("chart-data-labels.json");
    let output = temp_path("chart-data-labels.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Charts",
            "rows":[["Month","Revenue","Cost"],["Jan",100,60],["Feb",120,70]],
            "charts":[{"type":"column","position":"D1","series":[
                {"name":"Revenue","categories":"A2:A3","values":"B2:B3"},
                {"name":"Cost","categories":"A2:A3","values":"C2:C3"}
            ],"yAxis":{"minimumScale":0,"maximumScale":150,"majorUnit":25},"dataLabels":{"showValue":true,"showCategoryName":true,"showSeriesName":true,"position":"center","separator":";","numberFormatCode":"$#,##0"}},
            {"type":"pie","position":"D18","series":[{"name":"Revenue","categories":"A2:A3","values":"B2:B3"}],"dataLabels":{"showPercentage":true}},
            {"type":"line","position":"D35","series":[{"name":"Trend","categories":"A2:A3","values":"B2:B3","fill":"#F472B6","line":{"fill":"#123456","width":2.5,"style":"dashed"}}]}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart1.xml")
        .unwrap()
        .unwrap();
    assert_eq!(xml.matches("<c:dLbls>").count(), 2);
    assert!(xml.contains("<c:showVal val=\"1\"/>"));
    assert!(xml.contains("<c:showCatName val=\"1\"/>"));
    assert!(xml.contains("<c:showSerName val=\"1\"/>"));
    assert!(xml.contains("<c:separator>; </c:separator>"));
    assert!(xml.contains("<c:dLblPos val=\"ctr\"/>"));
    assert!(xml.contains("<c:numFmt formatCode=\"$#,##0\""));
    assert!(xml.contains("<c:min val=\"0\"/>"));
    assert!(xml.contains("<c:max val=\"150\"/>"));
    assert!(xml.contains("<c:majorUnit val=\"25\"/>"));
    let pie_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart2.xml")
        .unwrap()
        .unwrap();
    assert!(pie_xml.contains("<c:showPercent val=\"1\"/>"));
    let line_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart3.xml")
        .unwrap()
        .unwrap();
    assert!(line_xml.contains("<a:prstDash val=\"dash\"/>"));
    assert!(line_xml.contains("<a:srgbClr val=\"123456\"/>"));
    assert!(line_xml.contains("<a:srgbClr val=\"F472B6\"/>"));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_stock_chart_from_ohlc_series() {
    let input = temp_path("stock-chart.json");
    let output = temp_path("stock-chart.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Prices",
            "rows":[["Date","Open","High","Low","Close"],[1,10,12,9,11],[2,11,14,10,13]],
            "charts":[{"type":"stock","position":"G1","series":[
                {"name":"Open","categories":"A2:A3","values":"B2:B3"},
                {"name":"High","categories":"A2:A3","values":"C2:C3"},
                {"name":"Low","categories":"A2:A3","values":"D2:D3"},
                {"name":"Close","categories":"A2:A3","values":"E2:E3"}
            ]}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("<c:stockChart>"));
    assert_eq!(xml.matches("<c:ser>").count(), 4);

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_bubble_chart_with_size_ranges() {
    let input = temp_path("bubble-chart.json");
    let output = temp_path("bubble-chart.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Bubble Data",
            "rows":[["X","Y","Size"],[5,5500,3],[14,12200,12],[20,60000,33]],
            "charts":[{"type":"bubble","position":"E1","series":[
                {"name":"Market share","categories":"A2:A4","values":"B2:B4","bubbleSizes":"C2:C4"}
            ]}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("<c:bubbleChart>"));
    assert!(!xml.contains("<c:scatterStyle"));
    assert!(xml.contains("<c:bubbleSize><c:numRef><c:f>&apos;Bubble Data&apos;!$C$2:$C$4</c:f>"));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn xlsx_dispatch_rejects_missing_unknown_and_incomplete_arguments() {
    assert!(
        run_xlsx(&[])
            .unwrap_err()
            .to_string()
            .contains("operation is required")
    );
    assert!(
        run_xlsx(&["other".into()])
            .unwrap_err()
            .to_string()
            .contains("unknown xlsx operation")
    );
    assert!(run_xlsx(&["read".into()]).is_err());
    assert!(run_xlsx(&["read".into(), "--unknown".into(), "x".into()]).is_err());
}

#[test]
fn creates_a_rich_workbook_and_reads_its_formula_and_objects() {
    let input = temp_path("rich.json");
    let output = temp_path("nested/rich.xlsx");
    let payload = json!({"sheets":[{
        "name":"Revenue", "rows":[["Month","Value"],["Jan",10],["Feb",20],["Total",30]],
        "formulas":[[null,null],[null,null],[null,null],[null,"=SUM(B2:B3)"]],
        "formats":[{"range":"A1:B1","font":{"bold":true},"fill":"DDEEFF","wrap_text":true,"borders":{"top":{"style":"thin","color":"#123456"},"bottom":{"style":"double"}}}],
        "merges":[{"range":"A5:B5"}],
        "column_widths":[{"column":"A:B","width":18}],
        "tables":[{"name":"RevenueTable","range":"A1:B3"}],
        "charts":[{"type":"column","position":"D1:H12","title":"Sales","titleTextStyle":{"fontSize":12,"typeface":"Arial"},"legend":{"position":"top","textStyle":{"typeface":"Arial","fontSize":10}},"xAxis":{"tickLabelInterval":2,"textStyle":{"typeface":"Arial","fontSize":10}},"yAxis":{"numberFormatCode":"$#,##0","numberFormatSourceLinked":false,"textStyle":{"typeface":"Arial"}},"series":[{"name":"Monthly","categories":"A2:A3","values":"B2:B3","fill":"#F472B6"}]}]
    }]});
    write_json(&input, &payload);

    let created = create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let styles_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/styles.xml")
        .unwrap()
        .unwrap();
    let chart_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/charts/chart1.xml")
        .unwrap()
        .unwrap();
    assert!(styles_xml.contains("<top style=\"thin\">"));
    assert!(styles_xml.contains("<bottom style=\"double\">"));
    assert!(chart_xml.contains("val=\"F472B6\""));
    assert!(chart_xml.contains("tickLblSkip val=\"2\""));
    assert!(chart_xml.contains("formatCode=\"$#,##0\""));
    assert!(chart_xml.contains("typeface=\"Arial\""));
    assert!(chart_xml.contains("sz=\"900\""));
    assert_eq!(
        created["formulas"],
        json!({"total":1,"evaluated":1,"unsupported":0})
    );
    assert_eq!(
        created["objects"],
        json!({"merges":1,"tables":1,"pivotTables":0,"charts":1,"dataTables":0})
    );
    assert_eq!(
        validate_xlsx(output.to_str().unwrap()).unwrap()["valid"],
        true
    );
    let read = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(read["sheets"][0]["rows"][1][1], 10);
    assert_eq!(read["sheets"][0]["formulas"][3][1], "=SUM(B2:B3)");
    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn reads_automatic_border_colors_without_marking_cell_styles_unsupported() {
    let input = temp_path("automatic-border.json");
    let output = temp_path("automatic-border.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Styled",
            "rows":[[1]],
            "formats":[{"range":"A1","borders":{"bottom":{"style":"thin"}}}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let read = read_xlsx(output.to_str().unwrap()).unwrap();
    let formats = read["sheets"][0]["formats"].as_array().unwrap();
    assert!(formats.iter().any(|format| {
        format["borders"]["bottom"]["style"] == "thin" && format.get("styleIndex").is_none()
    }));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_data_bar_conditional_formatting() {
    let input = temp_path("data-bar.json");
    let output = temp_path("data-bar.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2],[3]],
            "conditional_formats":[{"range":"A1:A3","ruleType":"dataBar","color":"#638EC6","showValue":false}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let worksheet_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(worksheet_xml.contains("<conditionalFormatting sqref=\"A1:A3\">"));
    assert!(worksheet_xml.contains("<dataBar"));
    assert!(worksheet_xml.contains("showValue=\"0\""));
    assert!(worksheet_xml.contains("rgb=\"FF638EC6\""));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "dataBar"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["color"],
        "#638EC6"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["showValue"],
        false
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_three_color_scale_conditional_formatting() {
    let input = temp_path("color-scale.json");
    let output = temp_path("color-scale.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2],[3]],
            "conditional_formats":[{"range":"A1:A3","ruleType":"colorScale","minColor":"#F8696B","midColor":"#FFEB84","maxColor":"#63BE7B"}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let worksheet_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(worksheet_xml.contains("<colorScale>"));
    assert!(worksheet_xml.contains("rgb=\"FFF8696B\""));
    assert!(worksheet_xml.contains("rgb=\"FFFFEB84\""));
    assert!(worksheet_xml.contains("rgb=\"FF63BE7B\""));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "colorScale"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["colors"],
        json!(["#F8696B", "#FFEB84", "#63BE7B"])
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_conditional_format_icon_set() {
    let input = temp_path("icon-set.json");
    let output = temp_path("icon-set.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2],[3]],
            "conditional_formats":[{"range":"A1:A3","ruleType":"iconSet","iconType":"threeTrafficLights","iconOnly":true}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let worksheet_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(worksheet_xml.contains("<iconSet showValue=\"0\">"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "iconSet"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["showValue"],
        false
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_formula_conditional_formatting() {
    let input = temp_path("conditional-formula.json");
    let output = temp_path("conditional-formula.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[["Name","Amount"],["A",10],["B",20]],
            "conditional_formats":[{"range":"A2:B3","ruleType":"formula","formula":"=$B2>=20","format":{"fill":"#D9EAD3","font":{"bold":true}}}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let worksheet_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(worksheet_xml.contains("<formula>$B2&gt;=20</formula>"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "formula"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["formula"],
        "=$B2>=20"
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_conditional_differential_borders_and_number_formats() {
    let input = temp_path("conditional-differential-format.json");
    let output = temp_path("conditional-differential-format.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2]],
            "conditional_formats":[{"range":"A1:A2","ruleType":"cellIs","operator":"greaterThanOrEqual","formula":2,"format":{"fill":"#D9EAD3","font":{"bold":true},"numberFormat":"0.00","borders":{"bottom":{"style":"thin","color":"#123456"}}}}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let styles = read_xlsx_zip_text(output.to_str().unwrap(), "xl/styles.xml")
        .unwrap()
        .unwrap();
    assert!(styles.contains("formatCode=\"0.00\""));
    assert!(styles.contains("<bottom style=\"thin\"><color rgb=\"FF123456\"/></bottom>"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    let rule = &imported["sheets"][0]["conditionalFormats"][0];
    assert_eq!(rule["ruleType"], "cellIs");
    assert_eq!(rule["operator"], "greaterThanOrEqual");
    assert_eq!(rule["format"]["numberFormat"], "0.00");
    assert_eq!(rule["format"]["borders"]["bottom"]["color"], "#123456");

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_text_conditional_formatting() {
    let input = temp_path("conditional-text.json");
    let output = temp_path("conditional-text.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[["North"],["South"]],
            "conditional_formats":[{"range":"A1:A2","ruleType":"containsText","text":"north","format":{"fill":"#D9EAD3"}}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("type=\"containsText\""));
    assert!(xml.contains("text=\"north\""));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "containsText"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["text"],
        "north"
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_duplicate_blank_error_top_ten_and_average_rules() {
    let input = temp_path("conditional-rule-families.json");
    let output = temp_path("conditional-rule-families.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2],[3]],
            "conditional_formats":[
                {"range":"A1:A3","ruleType":"duplicateValues"},
                {"range":"A1:A3","ruleType":"uniqueValues"},
                {"range":"A1:A3","ruleType":"containsBlanks"},
                {"range":"A1:A3","ruleType":"notContainsBlanks"},
                {"range":"A1:A3","ruleType":"containsErrors"},
                {"range":"A1:A3","ruleType":"notContainsErrors"},
                {"range":"A1:A3","ruleType":"top10","rank":5,"percent":true,"bottom":true},
                {"range":"A1:A3","ruleType":"aboveAverage","aboveAverage":false,"equalAverage":true}
            ]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    for rule in [
        "duplicateValues",
        "containsBlanks",
        "containsErrors",
        "top10",
        "aboveAverage",
    ] {
        assert!(
            xml.contains(&format!("type=\"{rule}\"")),
            "missing {rule}: {xml}"
        );
    }
    assert!(xml.contains("bottom=\"1\""));
    assert!(xml.contains("rank=\"5\""));
    assert!(xml.contains("equalAverage=\"1\""));

    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    let imported_rules = imported["sheets"][0]["conditionalFormats"]
        .as_array()
        .expect("conditional formatting rules should be editable after import");
    assert_eq!(imported_rules.len(), 8);
    for kind in [
        "duplicateValues",
        "uniqueValues",
        "containsBlanks",
        "notContainsBlanks",
        "containsErrors",
        "notContainsErrors",
        "top10",
        "aboveAverage",
    ] {
        assert!(
            imported_rules.iter().any(|rule| rule["ruleType"] == kind),
            "import should retain the {kind} rule"
        );
    }
    assert_eq!(imported_rules[6]["rank"], 5);
    assert_eq!(imported_rules[6]["percent"], true);
    assert_eq!(imported_rules[6]["bottom"], true);
    assert_eq!(imported_rules[7]["aboveAverage"], false);
    assert_eq!(imported_rules[7]["equalAverage"], true);

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_native_time_period_conditional_formatting() {
    let input = temp_path("conditional-period.json");
    let output = temp_path("conditional-period.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[46000],[46001],[46002]],
            "conditional_formats":[{"range":"A1:A3","ruleType":"timePeriod","timePeriod":"thisWeek","format":{"fill":"#D9EAD3"}}]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("type=\"timePeriod\""));
    assert!(xml.contains("timePeriod=\"thisWeek\""));
    assert!(xml.contains("TODAY()"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["ruleType"],
        "timePeriod"
    );
    assert_eq!(
        imported["sheets"][0]["conditionalFormats"][0]["timePeriod"],
        "thisWeek"
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_codex_shaped_conditional_scale_bar_and_icon_options() {
    let input = temp_path("conditional-configs.json");
    let output = temp_path("conditional-configs.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Summary",
            "rows":[[1],[2],[3]],
            "conditional_formats":[
                {"range":"A1:A3","ruleType":"colorScale","colors":["#F8696B","#63BE7B"],"thresholds":["min",{"type":"percentile","value":90}]},
                {"range":"A1:A3","ruleType":"dataBar","color":"#638EC6","showValue":true,"gradient":false,"thresholds":["min",{"type":"num","value":25}]},
                {"range":"A1:A3","ruleType":"iconSet","iconSet":"3TrafficLights1","showValue":false,"reverse":true,"thresholds":["min",{"type":"percent","value":50},"max"]}
            ]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("<colorScale>"));
    assert!(xml.contains("type=\"percentile\" val=\"90\""));
    assert!(xml.contains("gradient=\"0\""));
    assert!(xml.contains("type=\"num\" val=\"25\""));
    assert!(xml.contains("<iconSet showValue=\"0\" reverse=\"1\">"));
    assert!(xml.contains("<cfvo type=\"percent\" val=\"50\""));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn creates_and_imports_native_two_variable_data_tables_without_import_loss() {
    let input = temp_path("data-table.json");
    let output = temp_path("data-table.xlsx");
    let payload = json!({"sheets":[{
        "name":"Model",
        "rows":[[],[null,10],[null,2],[null,null,null,null,20,10,20,30],[null,20,null,null,1,10,20,30],[null,null,null,null,2,20,40,60],[null,null,null,null,3,30,60,90]],
        "formulas":[[],[null,null],[null,null],[null,null,null,null,"=B5",null,null,null],[null,"=B2*B3",null,null,null],[null,null,null,null,null],[null,null,null,null,null]],
        "data_tables":[{"range":"E4:H7","rowInput":"B2","columnInput":"B3"}]
    }]});
    write_json(&input, &payload);

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let worksheet_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(
        worksheet_xml
            .contains("<f t=\"dataTable\" ref=\"F5:H7\" dt2D=\"1\" r1=\"B2\" r2=\"B3\" ca=\"1\"/>")
    );
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["dataTables"],
        json!([{"range":"E4:H7", "rowInput":"B2", "columnInput":"B3"}])
    );
    assert!(
        imported["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .all(|feature| feature["id"] != "data-tables")
    );
    assert_eq!(
        validate_xlsx(output.to_str().unwrap()).unwrap()["valid"],
        true
    );

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn flags_oversized_tables_and_imports_one_variable_orientations() {
    let oversized = r#"<worksheet><c r="F5"><f t="dataTable" ref="F5:O1005" dt2D="1" r1="A1" r2="B1"/></c></worksheet>"#;
    let (tables, unsupported) = super::xlsx_data_tables::read_xlsx_data_tables_from_xml(oversized);
    assert!(tables.is_empty());
    assert!(unsupported);

    let row_oriented = r#"<worksheet><c r="F5"><f t="dataTable" ref="F5:H6" dt2D="0" dtr="1" r1="B2"/></c></worksheet>"#;
    let (tables, unsupported) =
        super::xlsx_data_tables::read_xlsx_data_tables_from_xml(row_oriented);
    assert!(!unsupported);
    assert_eq!(tables, vec![json!({"range":"E4:H6", "rowInput":"B2"})]);

    let column_oriented = r#"<worksheet><c r="F5"><f t="dataTable" ref="F5:G8" dt2D="0" dtr="0" r1="B3"/></c></worksheet>"#;
    let (tables, unsupported) =
        super::xlsx_data_tables::read_xlsx_data_tables_from_xml(column_oriented);
    assert!(!unsupported);
    assert_eq!(tables, vec![json!({"range":"E4:G8", "columnInput":"B3"})]);
}

#[test]
fn writes_threaded_comments_persons_replies_and_resolved_state() {
    let input = temp_path("comments.json");
    let output = temp_path("comments.xlsx");
    let payload = json!({"sheets":[{"name":"Model","rows":[["Value"]],"comment_people":[
            {"id":"{11111111-1111-4111-8111-111111111111}","displayName":"Ada","userId":"","providerId":"None"},
            {"id":"{22222222-2222-4222-8222-222222222222}","displayName":"Lin","userId":"","providerId":"None"}
        ],"comments":[{"id":"{33333333-3333-4333-8333-333333333333}","personId":"{11111111-1111-4111-8111-111111111111}","cell":"A1","text":"Review & approve","timestamp":"2026-11-21T01:02:03.000Z","resolved":true,"replies":[{"id":"{44444444-4444-4444-8444-444444444444}","personId":"{22222222-2222-4222-8222-222222222222}","text":"Looks good","timestamp":"2026-11-21T01:03:03.000Z"}]}]}]});
    write_json(&input, &payload);
    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let comments = read_xlsx_zip_text(
        output.to_str().unwrap(),
        "xl/threadedComments/threadedComment1.xml",
    )
    .unwrap()
    .unwrap();
    let persons = read_xlsx_zip_text(output.to_str().unwrap(), "xl/persons/person.xml")
        .unwrap()
        .unwrap();
    let rels = read_xlsx_zip_text(
        output.to_str().unwrap(),
        "xl/worksheets/_rels/sheet1.xml.rels",
    )
    .unwrap()
    .unwrap();
    let types = read_xlsx_zip_text(output.to_str().unwrap(), "[Content_Types].xml")
        .unwrap()
        .unwrap();
    assert!(comments.contains("ref=\"A1\""));
    assert!(comments.contains("done=\"1\""));
    assert!(comments.contains("parentId=\"{33333333-3333-4333-8333-333333333333}\""));
    assert!(comments.contains("Review &amp; approve"));
    assert!(persons.contains("displayName=\"Ada\""));
    assert!(rels.contains("relationships/threadedComment"));
    assert!(types.contains("application/vnd.ms-excel.threadedcomments+xml"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(imported["commentPeople"].as_array().unwrap().len(), 2);
    assert_eq!(
        imported["sheets"][0]["comments"][0]["id"],
        "{33333333-3333-4333-8333-333333333333}"
    );
    assert_eq!(
        imported["sheets"][0]["comments"][0]["text"],
        "Review & approve"
    );
    assert_eq!(
        imported["sheets"][0]["comments"][0]["replies"][0]["personId"],
        "{22222222-2222-4222-8222-222222222222}"
    );
    assert_eq!(imported["sheets"][0]["comments"][0]["resolved"], true);
    assert!(
        !imported["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|feature| feature["id"] == "threaded-comments")
    );
    assert_eq!(
        validate_xlsx(output.to_str().unwrap()).unwrap()["valid"],
        true
    );
    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn create_reports_invalid_json_sheets_cells_formulas_and_charts() {
    let directory = temp_path("invalid");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("input.json");
    let output = directory.join("output.xlsx");
    fs::write(&input, b"not json").unwrap();
    assert!(
        create_xlsx(input.to_str().unwrap(), output.to_str().unwrap())
            .unwrap_err()
            .to_string()
            .contains("invalid_json")
    );

    let invalid_payloads = [
        json!({"sheets": []}),
        json!({"sheets":[{"name":"","rows":[]}]}),
        json!({"sheets":[{"name":"A","rows":[]},{"name":"A","rows":[]}]}),
        json!({"sheets":[{"name":"A","rows":[[1]],"formulas":[["=1","=2"]]}]}),
        json!({"sheets":[{"name":"A","rows":[[[]]]}]}),
        json!({"sheets":[{"name":"A","rows":[],"charts":[{"type":"line","position":"A1","series":[]}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"charts":[{"type":"stock","position":"A1","series":[{"categories":"A1","values":"B1"},{"categories":"A1","values":"C1"}]}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"charts":[{"type":"stock","position":"A1","series":[{"categories":"A1","values":"B1"},{"categories":"A1","values":"C1"},{"categories":"D1","values":"E1"}]}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"charts":[{"type":"bubble","position":"A1","series":[{"categories":"A1","values":"B1"}]}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"charts":[{"type":"line","position":"A1","series":[{"categories":"A1","values":"B1","fill":"pink"}]}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"column_widths":[{"column":"A","width":0}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"column_widths":[{"column":"A:C:D","width":10}]}]}),
        json!({"sheets":[{"name":"A","rows":[],"column_widths":[{"column":"C:A","width":10}]}]}),
    ];
    for (index, payload) in invalid_payloads.iter().enumerate() {
        write_json(&input, payload);
        let error = create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap_err();
        assert!(!error.to_string().is_empty(), "case {index}");
    }
    let _ = fs::remove_dir_all(directory);
}

#[test]
fn writes_scalar_and_formatted_cells_and_rejects_complex_values() {
    let mut workbook = Workbook::new();
    let worksheet = workbook.add_worksheet();
    let format = Format::new().set_bold();
    assert!(write_cell(worksheet, 0, 0, &json!(null), None).is_ok());
    assert!(write_cell(worksheet, 0, 1, &json!(null), Some(&format)).is_ok());
    assert!(write_cell(worksheet, 1, 0, &json!("text"), None).is_ok());
    assert!(write_cell(worksheet, 1, 1, &json!(true), Some(&format)).is_ok());
    assert!(write_cell(worksheet, 1, 2, &json!(3.5), None).is_ok());
    assert!(write_cell(worksheet, 1, 3, &json!([]), None).is_err());
    assert!(write_cell(worksheet, 1, 4, &json!({}), None).is_err());
}

#[test]
fn writes_list_and_numeric_data_validation_parts() {
    let directory = temp_path("validations");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("workbook.json");
    let output = directory.join("validations.xlsx");
    fs::write(
            &input,
            serde_json::to_vec(&json!({
                "sheets": [{
                    "name": "Inputs",
                    "rows": [["Status"]],
                    "data_validations": [
                        {"range":"A2:A20","rule":{"type":"list","values":["Ready","Blocked"]}},
                        {"range":"B2:B10","rule":{"type":"whole","operator":"between","formula1":1,"formula2":5},"inputTitle":"Enter a score","inputMessage":"Whole numbers only.","errorTitle":"Invalid score","errorMessage":"Choose 1 through 5.","errorStyle":"warning","showInputMessage":true,"showErrorAlert":true,"ignoreBlank":false}
                    ]
                }]
            }))
            .unwrap(),
        )
        .unwrap();

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(xml.contains("<dataValidations count=\"2\">"));
    assert!(xml.contains("sqref=\"A2:A20\""));
    assert!(xml.contains("<formula1>\"Ready,Blocked\"</formula1>"));
    assert!(xml.contains("sqref=\"B2:B10\""));
    assert!(xml.contains("<formula2>5</formula2>"));
    assert!(xml.contains("promptTitle=\"Enter a score\""));
    assert!(xml.contains("prompt=\"Whole numbers only.\""));
    assert!(xml.contains("errorTitle=\"Invalid score\""));
    assert!(xml.contains("error=\"Choose 1 through 5.\""));
    assert!(xml.contains("errorStyle=\"warning\""));
    assert!(xml.contains("showInputMessage=\"1\""));
    assert!(xml.contains("showErrorMessage=\"1\""));
    let whole_validation = xml
        .split("<dataValidation type=\"whole\"")
        .nth(1)
        .unwrap()
        .split('>')
        .next()
        .unwrap();
    assert!(!whole_validation.contains("allowBlank"));
    let read = read_xlsx(output.to_str().unwrap()).unwrap();
    assert!(
        !read["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|feature| feature["id"] == "data-validation")
    );
    assert_eq!(
        read["sheets"][0]["dataValidations"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        read["sheets"][0]["dataValidations"][1]["rule"]["operator"],
        "between"
    );
    let _ = fs::remove_dir_all(directory);
}

#[test]
fn writes_sparkline_axis_color_to_xlsx() {
    let input = temp_path("sparkline-axis-color.json");
    let output = temp_path("sparkline-axis-color.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Summary",
                "rows": [[1, 3], [5, 2]],
                "sparklines": [{
                    "type": "line",
                    "targetRange": "D1:D2",
                    "sourceData": "A1:B2",
                    "seriesColor": "#336699",
                    "negativeColor": "#CC0000",
                    "axisColor": "#FF0000",
                    "markersColor": "#00AA00",
                    "firstMarkerColor": "#111111",
                    "lastMarkerColor": "#222222",
                    "highMarkerColor": "#333333",
                    "lowMarkerColor": "#444444",
                    "displayHidden": true,
                    "lineWeight": 2.5,
                    "markers": {"show":true,"high":true,"low":true,"first":true,"last":true,"negative":true},
                    "axis": {"showAxis":true,"rightToLeft":true}
                }, {
                    "type": "column",
                    "targetRange": "F1:G1",
                    "sourceData": "A1:B2",
                    "markers": {"show":true}
                }, {
                    "type": "stacked",
                    "targetRange": "I1",
                    "sourceData": "A1:A2"
                }]
            }]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert_eq!(xml.matches("<x14:colorAxis rgb=\"FFFF0000\"/>").count(), 2);
    assert!(xml.contains("<x14:colorSeries rgb=\"FF336699\"/>"));
    assert!(xml.contains("<x14:colorNegative rgb=\"FFCC0000\"/>"));
    assert!(xml.contains("<x14:colorMarkers rgb=\"FF00AA00\"/>"));
    assert!(xml.contains("<x14:colorFirst rgb=\"FF111111\"/>"));
    assert!(xml.contains("<x14:colorLast rgb=\"FF222222\"/>"));
    assert!(xml.contains("<x14:colorHigh rgb=\"FF333333\"/>"));
    assert!(xml.contains("<x14:colorLow rgb=\"FF444444\"/>"));
    assert!(xml.contains("displayHidden=\"1\""));
    assert!(xml.contains("markers=\"1\""));
    assert!(xml.contains("high=\"1\""));
    assert!(xml.contains("low=\"1\""));
    assert!(xml.contains("first=\"1\""));
    assert!(xml.contains("last=\"1\""));
    assert!(xml.contains("negative=\"1\""));
    assert!(xml.contains("displayXAxis=\"1\""));
    assert!(xml.contains("rightToLeft=\"1\""));
    assert!(xml.contains("lineWeight=\"2.5\""));
    assert!(xml.contains("type=\"column\""));
    assert!(xml.contains("type=\"stacked\""));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn writes_date_time_text_length_and_custom_validation_parts() {
    let input = temp_path("validation-families.json");
    let output = temp_path("validation-families.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{
            "name":"Inputs",
            "rows":[["Date","Time","Code","Unique"]],
            "data_validations":[
                {"range":"A2:A20","rule":{"type":"date","operator":"between","formula1":"=DATE(2026,1,1)","formula2":"=DATE(2026,12,31)"}},
                {"range":"B2:B20","rule":{"type":"time","operator":"lessThanOrEqual","formula1":"=TIME(17,0,0)"}},
                {"range":"C2:C20","rule":{"type":"textLength","operator":"between","formula1":2,"formula2":24}},
                {"range":"D2:D20","rule":{"type":"custom","formula1":"=COUNTIF($D$2:$D$20,D2)=1"}}
            ]
        }]}),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    for kind in ["date", "time", "textLength", "custom"] {
        assert!(
            xml.contains(&format!("type=\"{kind}\"")),
            "missing {kind}: {xml}"
        );
    }
    assert!(xml.contains("DATE(2026,1,1)"));
    assert!(xml.contains("TIME(17,0,0)"));
    assert!(xml.contains("COUNTIF($D$2:$D$20,D2)=1"));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
}

#[test]
fn data_conversion_preserves_types_and_rounds_only_integral_floats() {
    assert_eq!(data_to_json(None, false), Value::Null);
    assert_eq!(data_to_json(Some(&Data::Empty), false), Value::Null);
    assert_eq!(
        data_to_json(Some(&Data::String("x".into())), false),
        json!("x")
    );
    assert_eq!(data_to_json(Some(&Data::Float(4.0)), false), json!(4));
    assert_eq!(data_to_json(Some(&Data::Float(4.5)), false), json!(4.5));
    assert_eq!(data_to_json(Some(&Data::Int(5)), false), json!(5));
    assert_eq!(data_to_json(Some(&Data::Bool(true)), false), json!(true));
    assert_eq!(
        data_to_json(
            Some(&Data::DateTime(calamine::ExcelDateTime::new(
                46_000.25,
                calamine::ExcelDateTimeType::DateTime,
                false,
            ))),
            false
        ),
        json!(46_000.25)
    );
    assert_eq!(
        data_to_json(Some(&Data::DateTimeIso("2026-01-01".into())), false),
        json!(46_023)
    );
    assert_eq!(
        data_to_json(Some(&Data::DurationIso("PT1H".into())), false),
        json!("PT1H")
    );
}

#[test]
fn converts_supported_iso_dates_and_times_to_excel_serials() {
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("2026-01-01", false),
        Some(46_023.0)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("1900-02-28", false),
        Some(59.0)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("1900-03-01", false),
        Some(61.0)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("1904-01-01", true),
        Some(0.0)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("2026-01-01T12:00:00", false),
        Some(46_023.5)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("06:00:00", false),
        Some(0.25)
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("2026-01-01T12:00:00Z", false),
        None
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("1900-02-29", false),
        None
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("+123-01-01", false),
        None
    );
    assert_eq!(
        super::xlsx_reader::iso_datetime_to_excel_serial("+6:00:00", false),
        None
    );
}

#[test]
fn reads_the_workbook_1904_date_system_setting() {
    let path = temp_path("date-system-1904.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    package
        .start_file("xl/workbook.xml", zip::write::SimpleFileOptions::default())
        .unwrap();
    package
        .write_all(b"<workbook><workbookPr date1904=\"true\"/></workbook>")
        .unwrap();
    package.finish().unwrap();

    assert!(super::xlsx_reader::read_xlsx_uses_1904_epoch(path.to_str().unwrap()).unwrap());
    let _ = fs::remove_file(path);
}

#[test]
fn workbook_calculation_iteration_and_date_epoch_round_trip_with_limit_validation() {
    let input = temp_path("calculation-options.json");
    let output = temp_path("calculation-options.xlsx");
    write_json(
        &input,
        &json!({
            "dateSystem1904": true,
            "calculation": {"iteration":{"enabled":true,"maxIterations":250,"maxChange":0.0005}},
            "sheets": [{"name":"Model","rows":[[1]]}]
        }),
    );
    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let workbook_xml = read_xlsx_zip_text(output.to_str().unwrap(), "xl/workbook.xml")
        .unwrap()
        .unwrap();
    assert!(workbook_xml.contains("date1904=\"1\""));
    assert!(workbook_xml.contains("iterate=\"1\""));
    assert!(workbook_xml.contains("iterateCount=\"250\""));
    assert!(workbook_xml.contains("iterateDelta=\"0.0005\""));
    assert_eq!(
        read_xlsx(output.to_str().unwrap()).unwrap()["calculation"]["iteration"],
        json!({
            "enabled":true,"maxIterations":250,"maxChange":0.0005
        })
    );
    fs::remove_file(&output).unwrap();

    for iteration in [
        json!({"enabled":true,"maxIterations":0,"maxChange":0.001}),
        json!({"enabled":true,"maxIterations":32768,"maxChange":0.001}),
        json!({"enabled":true,"maxIterations":10,"maxChange":0}),
        json!({"enabled":true,"maxIterations":10,"maxChange":-0.1}),
    ] {
        write_json(
            &input,
            &json!({"calculation":{"iteration":iteration},"sheets":[{"name":"Model","rows":[]}]}),
        );
        let result = create_xlsx(input.to_str().unwrap(), output.to_str().unwrap());
        assert_eq!(result.unwrap_err().code, "invalid_calculation_settings");
        assert!(!output.exists());
    }
    let _ = fs::remove_file(input);
}

#[test]
fn imports_iso_date_cells_as_excel_serials_without_lossiness() {
    let input = temp_path("iso-date-source.json");
    let source = temp_path("iso-date-source.xlsx");
    let output = temp_path("iso-date-import.xlsx");
    write_json(
        &input,
        &json!({"sheets":[{"name":"Dates","rows":[["date-placeholder"]]}]}),
    );
    create_xlsx(input.to_str().unwrap(), source.to_str().unwrap()).unwrap();

    let mut source_package = zip::ZipArchive::new(fs::File::open(&source).unwrap()).unwrap();
    let mut output_package = zip::ZipWriter::new(fs::File::create(&output).unwrap());
    for index in 0..source_package.len() {
        let mut entry = source_package.by_index(index).unwrap();
        let name = entry.name().to_owned();
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).unwrap();
        if name == "xl/worksheets/sheet1.xml" {
            let xml = String::from_utf8(contents).unwrap();
            let xml = xml.replace(
                "<c r=\"A1\" t=\"s\"><v>0</v></c>",
                "<c r=\"A1\" t=\"d\"><v>2026-01-01</v></c>",
            );
            assert!(xml.contains("<c r=\"A1\" t=\"d\"><v>2026-01-01</v></c>"));
            contents = xml.into_bytes();
        } else if name == "xl/workbook.xml" {
            let xml = String::from_utf8(contents).unwrap();
            contents = xml
                .replace(
                    "<workbookPr defaultThemeVersion=\"124226\"/>",
                    "<workbookPr defaultThemeVersion=\"124226\" date1904=\"1\"/>",
                )
                .into_bytes();
        }
        output_package
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output_package.write_all(&contents).unwrap();
    }
    output_package.finish().unwrap();

    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(imported["sheets"][0]["rows"][0][0], json!(44_561));
    assert_eq!(imported["dateSystem1904"], json!(true));
    assert!(
        !imported["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|feature| feature["id"] == "iso-date-cells")
    );

    let roundtrip_input = temp_path("iso-date-roundtrip.json");
    let roundtrip_output = temp_path("iso-date-roundtrip.xlsx");
    write_json(
        &roundtrip_input,
        &json!({
            "dateSystem1904": imported["dateSystem1904"],
            "sheets": imported["sheets"].clone(),
        }),
    );
    create_xlsx(
        roundtrip_input.to_str().unwrap(),
        roundtrip_output.to_str().unwrap(),
    )
    .unwrap();
    let roundtrip = read_xlsx(roundtrip_output.to_str().unwrap()).unwrap();
    assert_eq!(roundtrip["dateSystem1904"], json!(true));
    assert_eq!(roundtrip["sheets"][0]["rows"][0][0], json!(44_561));

    let _ = fs::remove_file(input);
    let _ = fs::remove_file(source);
    let _ = fs::remove_file(output);
    let _ = fs::remove_file(roundtrip_input);
    let _ = fs::remove_file(roundtrip_output);
}

#[test]
fn shared_formula_groups_expand_relative_references_and_preserve_string_literals() {
    let xml = r#"<worksheet><sheetData><row r="1"><c r="A1"><f t="shared" si="0" ref="A1:A2">IF(B1=1,"A1",'Sales Data'!$C1+B$2+'Q4 Data'!D1+SUM($1:2))</f><v>0</v></c><c r="C1"><f t="shared" si="1" ref="C1:D1">SUM(A:A)</f><v>0</v></c><c r="D1"><f t="shared" si="1"/><v>0</v></c></row><row r="2"><c r="A2"><f t="shared" si="0"/><v>0</v></c></row></sheetData></worksheet>"#;
    let expanded = super::xlsx_reader::expand_shared_formula_groups(xml).unwrap();
    assert_eq!(
        expanded.get("A1").unwrap(),
        "IF(B1=1,\"A1\",'Sales Data'!$C1+B$2+'Q4 Data'!D1+SUM($1:2))"
    );
    assert_eq!(
        expanded.get("A2").unwrap(),
        "IF(B2=1,\"A1\",'Sales Data'!$C2+B$2+'Q4 Data'!D2+SUM($1:3))"
    );
    assert_eq!(expanded.get("C1").unwrap(), "SUM(A:A)");
    assert_eq!(expanded.get("D1").unwrap(), "SUM(B:B)");
}

#[test]
fn shared_formula_xlsx_import_is_editable_and_round_trips_as_cell_formulas() {
    let input = temp_path("shared-formula-source.json");
    let source = temp_path("shared-formula-source.xlsx");
    let imported_path = temp_path("shared-formula-import.xlsx");
    let roundtrip_input = temp_path("shared-formula-roundtrip.json");
    let roundtrip = temp_path("shared-formula-roundtrip.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Data",
                "rows": [[1, 2], [2, 4]],
                "formulas": [[null, "=A1*2"], [null, "=A2*2"]]
            }]
        }),
    );
    create_xlsx(input.to_str().unwrap(), source.to_str().unwrap()).unwrap();

    let mut source_package = zip::ZipArchive::new(fs::File::open(&source).unwrap()).unwrap();
    let mut output_package = zip::ZipWriter::new(fs::File::create(&imported_path).unwrap());
    for index in 0..source_package.len() {
        let mut entry = source_package.by_index(index).unwrap();
        let name = entry.name().to_owned();
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).unwrap();
        if name == "xl/worksheets/sheet1.xml" {
            let xml = String::from_utf8(contents).unwrap();
            let xml = xml
                .replace(
                    "<f>A1*2</f>",
                    "<f t=\"shared\" si=\"0\" ref=\"B1:B2\">A1*2</f>",
                )
                .replace("<f>A2*2</f>", "<f t=\"shared\" si=\"0\"/>");
            contents = xml.into_bytes();
        }
        output_package
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output_package.write_all(&contents).unwrap();
    }
    output_package.finish().unwrap();

    let imported = read_xlsx(imported_path.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["formulas"],
        json!([[null, "=A1*2"], [null, "=A2*2"]])
    );
    assert!(
        !imported["lossyFeatures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|feature| feature["id"] == "shared-formulas")
    );

    write_json(
        &roundtrip_input,
        &json!({"sheets": imported["sheets"].clone()}),
    );
    create_xlsx(
        roundtrip_input.to_str().unwrap(),
        roundtrip.to_str().unwrap(),
    )
    .unwrap();
    let reopened = read_xlsx(roundtrip.to_str().unwrap()).unwrap();
    assert_eq!(
        reopened["sheets"][0]["formulas"],
        imported["sheets"][0]["formulas"]
    );

    for path in [input, source, imported_path, roundtrip_input, roundtrip] {
        let _ = fs::remove_file(path);
    }
}

#[test]
fn reports_malformed_shared_and_array_formula_metadata_as_lossy() {
    let path = temp_path("formula-metadata-loss.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    package
        .start_file(
            "xl/worksheets/sheet1.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    package
            .write_all(b"<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><f t=\"shared\" si=\"0\" ref=\"A1:A2\"/><v>2</v></c><c r=\"A2\"><f t=\"shared\" si=\"0\"/><v>3</v></c><c r=\"B1\"><f t=\"array\" ref=\"C1:C2\">A1:A2*2</f><v>4</v></c></row></sheetData></worksheet>")
            .unwrap();
    package.finish().unwrap();

    let features = read_lossy_features(path.to_str().unwrap()).unwrap();
    assert!(
        features
            .iter()
            .any(|feature| feature["id"] == "shared-formulas")
    );
    assert!(
        features
            .iter()
            .any(|feature| feature["id"] == "array-formulas")
    );
    let _ = fs::remove_file(path);
}

#[test]
fn supported_iso_date_cells_are_not_reported_as_lossy() {
    let path = temp_path("iso-date-loss.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    package
        .start_file(
            "xl/worksheets/sheet1.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    package
            .write_all(b"<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"d\"><v>2026-01-01</v></c></row></sheetData></worksheet>")
            .unwrap();
    package.finish().unwrap();

    let features = read_lossy_features(path.to_str().unwrap()).unwrap();
    assert!(
        !features
            .iter()
            .any(|feature| feature["id"] == "iso-date-cells")
    );
    let _ = fs::remove_file(path);
}

#[test]
fn reports_iso_date_cells_with_timezone_as_lossy() {
    let path = temp_path("iso-date-timezone-loss.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    package
        .start_file(
            "xl/worksheets/sheet1.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    package
        .write_all(b"<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"d\"><v>2026-01-01T12:00:00Z</v></c></row></sheetData></worksheet>")
        .unwrap();
    package.finish().unwrap();

    let features = read_lossy_features(path.to_str().unwrap()).unwrap();
    assert!(
        features
            .iter()
            .any(|feature| feature["id"] == "iso-date-cells")
    );
    let _ = fs::remove_file(path);
}

#[test]
fn imports_one_cell_anchor_png_images_with_pixel_offsets_and_extent() {
    let path = temp_path("one-cell-image.xlsx");
    let mut package = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    let parts = [
        (
            "xl/drawings/drawing1.xml",
            r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>66675</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>47625</xdr:rowOff></xdr:from><xdr:ext cx="304800" cy="228600"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Picture 1"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm/><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>"#,
        ),
        (
            "xl/drawings/_rels/drawing1.xml.rels",
            r#"<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>"#,
        ),
    ];
    for (name, xml) in parts {
        package
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        package.write_all(xml.as_bytes()).unwrap();
    }
    package
        .start_file(
            "xl/media/image1.png",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    package.write_all(b"\x89PNG\r\n\x1a\n").unwrap();
    package.finish().unwrap();

    let images = xlsx_images::read_drawing_images_for_sheet(
        path.to_str().unwrap(),
        "xl/drawings/drawing1.xml",
    )
    .unwrap();
    assert_eq!(
        images,
        vec![json!({
            "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
            "anchor": {
                "from": { "row": 2, "col": 1, "rowOffsetPx": 5, "colOffsetPx": 7 },
                "extent": { "widthPx": 32, "heightPx": 24 }
            }
        })]
    );
    let _ = fs::remove_file(path);
}

#[test]
fn authored_images_round_trip_offsets_and_reject_invalid_data_or_anchors() {
    let input = temp_path("authored-image.json");
    let output = temp_path("authored-image.xlsx");
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/e8sAAAAASUVORK5CYII=";
    write_json(
        &input,
        &json!({"sheets":[{"name":"Images","rows":[["evidence"]],"images":[{
            "dataUrl":format!("data:image/png;base64,{png}"),
            "anchor":{"from":{"row":2,"col":1,"rowOffsetPx":5,"colOffsetPx":7},"extent":{"widthPx":32,"heightPx":24}}
        }]}]}),
    );
    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(imported["sheets"][0]["images"].as_array().unwrap().len(), 1);
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["from"]["row"],
        2
    );
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["from"]["col"],
        1
    );
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["from"]["rowOffsetPx"],
        5
    );
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["from"]["colOffsetPx"],
        7
    );
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["extent"]["widthPx"],
        32
    );
    assert_eq!(
        imported["sheets"][0]["images"][0]["anchor"]["extent"]["heightPx"],
        24
    );
    fs::remove_file(&output).unwrap();

    let valid_anchor = json!({"from":{"row":0,"col":0},"extent":{"widthPx":10,"heightPx":10}});
    for (data_url, anchor) in [
        ("not-a-data-url".to_owned(), valid_anchor.clone()),
        (
            "data:image/gif;base64,AAAA".to_owned(),
            valid_anchor.clone(),
        ),
        ("data:image/png;base64,%%%".to_owned(), valid_anchor.clone()),
        ("data:image/png;base64,".to_owned(), valid_anchor.clone()),
        (
            format!("data:image/png;base64,{png}"),
            json!({"from":{"row":4294967296_u64,"col":0},"extent":{"widthPx":10,"heightPx":10}}),
        ),
        (
            format!("data:image/png;base64,{png}"),
            json!({"from":{"row":0,"col":65536},"extent":{"widthPx":10,"heightPx":10}}),
        ),
        (
            format!("data:image/png;base64,{png}"),
            json!({"from":{"row":0,"col":0},"extent":{"widthPx":0,"heightPx":10}}),
        ),
    ] {
        write_json(
            &input,
            &json!({"sheets":[{"name":"Images","rows":[],"images":[{"dataUrl":data_url,"anchor":anchor}]}]}),
        );
        assert_eq!(
            create_xlsx(input.to_str().unwrap(), output.to_str().unwrap())
                .unwrap_err()
                .code,
            "invalid_image"
        );
        assert!(!output.exists());
    }
    let _ = fs::remove_file(input);
}

#[test]
fn imported_chart_title_series_and_position_edits_preserve_the_drawing_package() {
    let directory = temp_path("imported-chart-edits");
    fs::create_dir_all(&directory).unwrap();
    let source_input = directory.join("source.json");
    let source_xlsx = directory.join("source.xlsx");
    let edit_input = directory.join("edit.json");
    let edited_xlsx = directory.join("edited.xlsx");
    write_json(
        &source_input,
        &json!({"sheets":[{
            "name":"Sales",
            "rows":[["Month","Revenue","Forecast"],["Jan",10,11],["Feb",20,22]],
            "charts":[{"type":"line","position":"D1:F8","title":"Revenue","series":[{
                "name":"Actual",
                "categories":"A2:A3",
                "values":"B2:B3"
            }]}]
        }]}),
    );
    create_xlsx(
        source_input.to_str().unwrap(),
        source_xlsx.to_str().unwrap(),
    )
    .unwrap();
    let imported = read_xlsx(source_xlsx.to_str().unwrap()).unwrap();
    let mut sheets = imported["sheets"].clone();
    sheets[0].as_object_mut().unwrap().remove("charts");
    write_json(
        &edit_input,
        &json!({
            "sourceXlsxPath": source_xlsx,
            "preserveImportedDrawings": true,
            "importedDrawingEdits": [{
                "sheetIndex":0,
                "sheetName":"Sales",
                "chartIndex":0,
                "title":"Forecast & Actual",
                "position":"G2:J10",
                "series":[{
                    "name":"Forecast",
                    "categories":"A2:A3",
                    "values":"C2:C3",
                    "categoryValues":["Jan","Feb"],
                    "valueValues":[11,22]
                }]
            }],
            "sheets":sheets
        }),
    );

    create_xlsx(edit_input.to_str().unwrap(), edited_xlsx.to_str().unwrap()).unwrap();

    let chart = read_xlsx_zip_text(edited_xlsx.to_str().unwrap(), "xl/charts/chart1.xml")
        .unwrap()
        .unwrap();
    assert!(chart.contains("Forecast &amp; Actual"));
    assert!(chart.contains("<c:f>Sales!$C$2:$C$3</c:f>"));
    assert!(chart.contains("<c:v>11</c:v>"));
    assert!(chart.contains("<c:v>22</c:v>"));
    let drawing = read_xlsx_zip_text(edited_xlsx.to_str().unwrap(), "xl/drawings/drawing1.xml")
        .unwrap()
        .unwrap();
    assert!(drawing.contains("<xdr:col>6</xdr:col>"));
    assert!(drawing.contains("<xdr:row>1</xdr:row>"));
    assert!(drawing.contains("<xdr:col>10</xdr:col>"));
    let _ = fs::remove_dir_all(directory);
}

#[test]
fn authored_shapes_keep_preset_geometry_pixel_anchors_and_text_in_the_package() {
    let directory = temp_path("authored-shapes");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("workbook.json");
    let output = directory.join("shapes.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Review",
                "rows": [["Task"], ["Check" ]],
                "shapes": [{
                    "geometry": "roundRect",
                    "anchor": {
                        "from": {"row": 1, "col": 2, "rowOffsetPx": 4, "colOffsetPx": 7},
                        "extent": {"widthPx": 144, "heightPx": 48}
                    },
                    "text": "Ready for review",
                    "altText": "Review status",
                    "fill": "#D9EAD3",
                    "line": {"style": "dashed", "fill": "#38761D", "width": 1.5}
                }]
            }]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let drawing = read_xlsx_zip_text(output.to_str().unwrap(), "xl/drawings/drawing1.xml")
        .unwrap()
        .unwrap();
    assert!(drawing.contains("<a:prstGeom prst=\"roundRect\">"));
    assert!(drawing.contains("<xdr:rowOff>38100</xdr:rowOff>"));
    assert!(drawing.contains("<xdr:colOff>66675</xdr:colOff>"));
    assert!(drawing.contains("Ready for review"));
    assert!(drawing.contains("descr=\"Review status\""));
    assert!(drawing.contains("<a:prstDash val=\"dash\""));
    assert!(drawing.contains("D9EAD3"));
    assert!(drawing.contains("38761D"));

    let _ = fs::remove_dir_all(directory);
}

#[test]
fn rejects_unsupported_authored_shape_geometry_without_leaving_a_workbook() {
    let directory = temp_path("unsupported-shape");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("workbook.json");
    let output = directory.join("unsupported.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{"name": "Review", "rows": [], "shapes": [{"geometry": "custom"}]}]
        }),
    );

    let error = create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap_err();
    assert_eq!(error.code, "invalid_shape");
    assert!(!error.message.is_empty());
    assert!(!output.exists());

    let _ = fs::remove_dir_all(directory);
}

fn add_imported_hyperlink(source: &Path) -> PathBuf {
    let linked = source.with_file_name("workbook-with-hyperlink.xlsx");
    let mut input = zip::ZipArchive::new(fs::File::open(source).unwrap()).unwrap();
    let mut output = zip::ZipWriter::new(fs::File::create(&linked).unwrap());
    for index in 0..input.len() {
        let mut entry = input.by_index(index).unwrap();
        let name = entry.name().to_owned();
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).unwrap();
        if name == "xl/worksheets/sheet1.xml" {
            let xml = String::from_utf8(contents).unwrap();
            contents = xml
                .replace(
                    "</worksheet>",
                    "<hyperlinks><hyperlink ref=\"A1\" r:id=\"rId9\" tooltip=\"Open source\"/></hyperlinks></worksheet>",
                )
                .into_bytes();
        }
        output
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output.write_all(&contents).unwrap();
    }
    output
        .start_file(
            "xl/worksheets/_rels/sheet1.xml.rels",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    output
        .write_all(b"<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId9\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"https://example.com/docs\" TargetMode=\"External\"/></Relationships>")
        .unwrap();
    output.finish().unwrap();
    linked
}

#[test]
fn imported_hyperlinks_survive_edits_and_relationship_id_collisions() {
    let directory = temp_path("hyperlink-roundtrip");
    fs::create_dir_all(&directory).unwrap();
    let source_input = directory.join("source.json");
    let source = directory.join("source.xlsx");
    let export_input = directory.join("export.json");
    let output = directory.join("output.xlsx");
    write_json(
        &source_input,
        &json!({"sheets": [{"name": "Data", "rows": [["source", "unchanged"]]}]}),
    );
    create_xlsx(source_input.to_str().unwrap(), source.to_str().unwrap()).unwrap();
    let linked = add_imported_hyperlink(&source);
    let imported = read_xlsx(linked.to_str().unwrap()).unwrap();
    assert_eq!(imported["preservableHyperlinks"], json!(true));

    write_json(
        &export_input,
        &json!({
            "sourceXlsxPath": linked,
            "preserveImportedHyperlinks": true,
            "sheets": [{"name": "Data", "rows": [["edited", "unchanged"]]}]
        }),
    );
    create_xlsx(export_input.to_str().unwrap(), output.to_str().unwrap()).unwrap();

    let sheet = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    let relationships = read_xlsx_zip_text(
        output.to_str().unwrap(),
        "xl/worksheets/_rels/sheet1.xml.rels",
    )
    .unwrap()
    .unwrap();
    assert!(
        sheet.contains("<hyperlink ref=\"A1\" r:id=\"rIdRuxexHyperlink1\" tooltip=\"Open source\"")
    );
    assert!(relationships.contains("Id=\"rIdRuxexHyperlink1\""));
    assert!(relationships.contains("Target=\"https://example.com/docs\""));
    assert_eq!(
        read_xlsx(output.to_str().unwrap()).unwrap()["preservableHyperlinks"],
        json!(true)
    );

    let _ = fs::remove_dir_all(directory);
}

#[test]
fn array_constant_formulas_are_written_with_excel_array_syntax() {
    let directory = temp_path("array-constant-formula");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("input.json");
    let output = directory.join("output.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{"name": "Arrays", "rows": [[6]], "formulas": [["=SUM({1,2,3})"]]}]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let sheet = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(sheet.contains("<f>SUM({1,2,3})</f>"));
    assert!(!sheet.contains("<f>(SUM({1,2,3}))</f>"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["formulas"][0][0],
        json!("=SUM({1,2,3})")
    );

    let _ = fs::remove_dir_all(directory);
}

#[test]
fn imported_array_formula_groups_keep_their_range_and_metadata_on_export() {
    let directory = temp_path("array-formula-group");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("input.json");
    let output = directory.join("output.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Arrays",
                "rows": [[10], [20]],
                "formulas": [["=A1*2"], [null]],
                "array_formulas": [{
                    "cell": "A1",
                    "range": "A1:A2",
                    "attributes": {"t": "array", "ref": "A1:A2", "ca": "1"}
                }]
            }]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let sheet = read_xlsx_zip_text(output.to_str().unwrap(), "xl/worksheets/sheet1.xml")
        .unwrap()
        .unwrap();
    assert!(sheet.contains("<f t=\"array\" ref=\"A1:A2\" ca=\"1\">A1*2</f>"));
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["arrayFormulas"][0]["cell"],
        json!("A1")
    );
    assert_eq!(
        imported["sheets"][0]["arrayFormulas"][0]["range"],
        json!("A1:A2")
    );
    assert_eq!(imported["sheets"][0]["formulas"][0][0], json!("=A1*2"));

    let _ = fs::remove_dir_all(directory);
}

#[test]
fn authored_cell_notes_round_trip_with_author_and_plain_text() {
    let directory = temp_path("cell-notes");
    fs::create_dir_all(&directory).unwrap();
    let input = directory.join("input.json");
    let output = directory.join("output.xlsx");
    write_json(
        &input,
        &json!({
            "sheets": [{
                "name": "Review",
                "rows": [["Action required"]],
                "notes": [{"cell":"A1", "text":"Confirm the supplier date.", "author":"Review team"}]
            }]
        }),
    );

    create_xlsx(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
    let imported = read_xlsx(output.to_str().unwrap()).unwrap();
    assert_eq!(
        imported["sheets"][0]["notes"],
        json!([{"cell":"A1", "text":"Confirm the supplier date.", "author":"Review team"}])
    );
    assert!(
        super::xlsx_notes::supported_note_package_parts(output.to_str().unwrap())
            .unwrap()
            .iter()
            .any(|part| part.contains("comments"))
    );

    let _ = fs::remove_dir_all(directory);
}
