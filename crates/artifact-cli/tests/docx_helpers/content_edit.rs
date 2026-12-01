use super::*;

#[test]
fn content_edit_formats_a_unique_body_paragraph_with_json_operations() {
    let dir = temp_dir("content-edit");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Executive summary</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#,
        &[("custom/opaque.bin", "preserve")],
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"format_paragraph","contains":"Executive summary","style":"Heading 1","alignment":"center","spacingAfter":160,"keepWithNext":true}]"#,
    )
    .unwrap();
    let output_path = dir.join("formatted.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["operationsApplied"], 1);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.contains("w:pStyle w:val=\"Heading1\""));
    assert!(document.contains("w:jc w:val=\"center\""));
    assert!(document.contains("w:after=\"160\""));
    assert!(document.contains("w:keepNext w:val=\"1\""));
}

#[test]
fn content_edit_formats_a_unique_simple_run_without_changing_other_parts() {
    let dir = temp_dir("content-edit-run");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Important decision</w:t></w:r></w:p></w:body></w:document>"#,
        &[("custom/opaque.bin", "preserve")],
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r##"[{"op":"format_run","contains":"decision","fontFace":"Arial","fontSizePt":12,"color":"#1a2b3c","italic":true}]"##,
    )
    .unwrap();
    let output_path = dir.join("formatted.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.contains("Important "));
    assert!(document.contains("decision"));
    assert!(document.contains("w:rFonts w:ascii=\"Arial\""));
    assert!(document.contains("w:sz w:val=\"24\""));
    assert!(document.contains("w:color w:val=\"1A2B3C\""));
    assert!(document.contains("w:i w:val=\"1\""));
}

#[test]
fn content_edit_sets_section_page_size_orientation_and_margins() {
    let dir = temp_dir("content-edit-section");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440"/></w:sectPr></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"set_section_layout","sectionIndex":0,"orientation":"landscape","pageWidthDxa":15840,"pageHeightDxa":12240,"marginsDxa":{"top":720,"left":900}}]"#,
    )
    .unwrap();
    let output_path = dir.join("layout.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.contains("w:orient=\"landscape\""));
    assert!(document.contains("w:w=\"15840\""));
    assert!(document.contains("w:h=\"12240\""));
    assert!(document.contains("w:top=\"720\""));
    assert!(document.contains("w:left=\"900\""));
}

#[test]
fn content_edit_inserts_a_styled_paragraph_after_unique_target_before_section_properties() {
    let dir = temp_dir("content-edit-insert-paragraph");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Summary</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"insert_paragraph_after","contains":"Summary","text":"Next steps","style":"Heading 2"}]"#,
    )
    .unwrap();
    let output_path = dir.join("inserted.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let target = document.find("Summary").unwrap();
    let inserted = document.find("Next steps").unwrap();
    let section = document.find("<w:sectPr").unwrap();
    assert!(target < inserted && inserted < section);
    assert!(document.contains("w:pStyle w:val=\"Heading2\""));
}

#[test]
fn content_edit_replaces_plain_table_cell_text_and_sets_alignment() {
    let dir = temp_dir("content-edit-cell");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:tcPr/><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Old value</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"replace_table_cell_text","tableIndex":0,"row":0,"column":0,"text":"New value","alignment":"center"}]"#,
    )
    .unwrap();
    let output_path = dir.join("cell.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.contains("New value"));
    assert!(!document.contains("Old value"));
    assert!(document.contains("w:b"));
    assert!(document.contains("w:jc w:val=\"center\""));
}

#[test]
fn content_edit_inserts_rectangular_table_after_unique_paragraph() {
    let dir = temp_dir("content-edit-insert-table");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Results</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"insert_table_after","contains":"Results","rows":[["Item","Status"],["Docs","Ready"]],"headerRow":true,"columnWidthsDxa":[2500,3500],"style":"TableGrid"}]"#,
    )
    .unwrap();
    let output_path = dir.join("table.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let target = document.find("Results").unwrap();
    let table = document.find("<w:tbl").unwrap();
    let section = document.find("<w:sectPr").unwrap();
    assert!(target < table && table < section);
    assert!(document.contains("w:tblStyle w:val=\"TableGrid\""));
    assert!(document.contains("w:w=\"6000\""));
    assert!(document.contains("w:tblHeader w:val=\"1\""));
    assert!(document.contains("Docs"));
}

#[test]
fn content_edit_appends_table_row_using_last_row_format_without_header_flag() {
    let dir = temp_dir("content-edit-append-row");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr/><w:p><w:r><w:t>Heading</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr/><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Old</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"append_table_row","tableIndex":0,"values":["Added"]}]"#,
    )
    .unwrap();
    let output_path = dir.join("rows.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert_eq!(document.matches("<w:tr>").count(), 3);
    assert_eq!(document.matches("<w:tblHeader").count(), 1);
    assert!(document.contains("Heading"));
    assert!(document.contains("Added"));
    assert!(document.contains("w:b"));
}

#[test]
fn content_edit_replaces_table_rows_with_template_formatting_and_preserves_header() {
    let dir = temp_dir("content-edit-replace-rows");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr/><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Old header</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr/><w:p><w:r><w:rPr><w:i/></w:rPr><w:t>Old body</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let operations_path = dir.join("operations.json");
    fs::write(
        &operations_path,
        r#"[{"op":"replace_table_rows","tableIndex":0,"rows":[["Column"],["First"],["Second"]]}]"#,
    )
    .unwrap();
    let output_path = dir.join("rows.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-edit",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operations-file",
        operations_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert_eq!(document.matches("<w:tr>").count(), 3);
    assert_eq!(document.matches("<w:tblHeader").count(), 1);
    assert!(!document.contains("Old header"));
    assert!(!document.contains("Old body"));
    assert!(document.contains("Second"));
    assert!(document.contains("w:b"));
}
