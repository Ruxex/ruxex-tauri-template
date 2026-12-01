use super::*;

#[test]
fn tables_to_csv_writes_utf8_bom_and_escapes_csv_cells() {
    let dir = temp_dir("tables-to-csv");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>North, West</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Quote "City"</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let output_dir = dir.join("csv");
    let output = run(&[
        "docx",
        "helper",
        "tables-to-csv",
        "--input",
        input.to_str().unwrap(),
        "--output-dir",
        output_dir.to_str().unwrap(),
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["ok"], true);
    assert_eq!(response["count"], 1);
    let csv = fs::read(output_dir.join("table-1.csv")).unwrap();
    assert!(csv.starts_with(&[0xef, 0xbb, 0xbf]));
    assert_eq!(
        String::from_utf8(csv[3..].to_vec()).unwrap(),
        "\"North, West\",\"Quote \"\"City\"\"\"\r\n"
    );
}

#[test]
fn tables_to_csv_refuses_existing_outputs_without_overwriting_them() {
    let dir = temp_dir("tables-collision");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>value</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let output_dir = dir.join("csv");
    fs::create_dir_all(&output_dir).unwrap();
    let existing = output_dir.join("table-1.csv");
    fs::write(&existing, "keep me").unwrap();
    let output = run(&[
        "docx",
        "helper",
        "tables-to-csv",
        "--input",
        input.to_str().unwrap(),
        "--output-dir",
        output_dir.to_str().unwrap(),
        "--json",
    ]);

    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["error"]["code"], "output_exists");
    assert_eq!(fs::read_to_string(existing).unwrap(), "keep me");
}

#[test]
fn table_geometry_set_updates_selected_top_level_tables_and_rejects_merges() {
    let dir = temp_dir("table-geometry-set");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl><w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let output_path = dir.join("sized.docx");
    let output = run(&[
        "docx",
        "helper",
        "table-geometry-set",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--column-widths-dxa",
        "1800",
        "4200",
        "--table-index",
        "1",
        "--indent-dxa",
        "240",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["tableIndices"], serde_json::json!([1]));
    assert_eq!(report["columnWidthsDxa"], serde_json::json!([1800, 4200]));
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let mut table_chunks = document.split("<w:tbl>").skip(1);
    let first = table_chunks
        .next()
        .unwrap()
        .split("</w:tbl>")
        .next()
        .unwrap();
    let second = table_chunks
        .next()
        .unwrap()
        .split("</w:tbl>")
        .next()
        .unwrap();
    assert!(!first.contains("w:tblW"));
    assert!(second.contains("<w:tblW w:w=\"6000\" w:type=\"dxa\"/>"));
    assert!(second.contains("<w:tblInd w:w=\"240\" w:type=\"dxa\"/>"));
    assert!(second.contains("<w:tblLayout w:type=\"fixed\"/>"));
    assert!(second.contains("<w:gridCol w:w=\"1800\"/><w:gridCol w:w=\"4200\"/>"));
    assert!(second.contains("<w:tcW w:w=\"1800\" w:type=\"dxa\"/>"));
    assert!(second.contains("<w:start w:w=\"120\" w:type=\"dxa\"/>"));

    let merged_dir = temp_dir("table-geometry-merged");
    let merged_input = write_docx_with_document(
        &merged_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let rejected_path = merged_dir.join("rejected.docx");
    let rejected = run(&[
        "docx",
        "helper",
        "table-geometry-set",
        "--input",
        merged_input.to_str().unwrap(),
        "--output",
        rejected_path.to_str().unwrap(),
        "--column-widths-dxa",
        "6000",
        "--json",
    ]);
    assert!(!rejected.status.success());
    assert!(!rejected_path.exists());
    let error: serde_json::Value = serde_json::from_slice(&rejected.stderr).unwrap();
    assert_eq!(error["error"]["code"], "invalid_arguments");
}
