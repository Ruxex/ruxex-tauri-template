use super::*;

#[test]
fn fields_process_inspects_updates_and_flattens_common_fields() {
    let dir = temp_dir("fields-process");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:bookmarkStart w:id="1" w:name="figureOne"/><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> SEQ Figure </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>0</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:bookmarkEnd w:id="1"/></w:p><w:p><w:fldSimple w:instr=" REF figureOne \h "><w:r><w:t>0</w:t></w:r></w:fldSimple></w:p><w:p><w:fldSimple w:instr=" PAGEREF figureOne \h "><w:r><w:t>4</w:t></w:r></w:fldSimple></w:p></w:body></w:document>"#,
        &[(
            "word/header1.xml",
            r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:fldSimple w:instr=" SEQ Table "><w:r><w:t>0</w:t></w:r></w:fldSimple></w:p></w:hdr>"#,
        )],
    );
    let inspected = run(&[
        "docx",
        "helper",
        "fields-process",
        "--input",
        input.to_str().unwrap(),
        "--operation",
        "inspect",
        "--json",
    ]);
    assert!(
        inspected.status.success(),
        "{}",
        String::from_utf8_lossy(&inspected.stderr)
    );
    let inspected: serde_json::Value = serde_json::from_slice(&inspected.stdout).unwrap();
    assert_eq!(inspected["fields"].as_array().unwrap().len(), 4);
    assert_eq!(inspected["fields"][0]["kind"], "simple");
    assert_eq!(inspected["fields"][0]["instruction"], "REF figureOne \\h");

    let updated_path = dir.join("updated.docx");
    let updated = run(&[
        "docx",
        "helper",
        "fields-process",
        "--input",
        input.to_str().unwrap(),
        "--output",
        updated_path.to_str().unwrap(),
        "--operation",
        "update",
        "--json",
    ]);
    assert!(
        updated.status.success(),
        "{}",
        String::from_utf8_lossy(&updated.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&updated.stdout).unwrap();
    assert_eq!(report["counts"]["updatedSeq"], 2);
    assert_eq!(report["counts"]["updatedRef"], 1);
    assert_eq!(report["counts"]["unchangedPageFields"], 1);
    let mut archive = zip::ZipArchive::new(File::open(&updated_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let header = read_zip_part(&mut archive, "word/header1.xml");
    assert!(document.contains("<w:t>1</w:t>"));
    assert!(header.contains("<w:t>1</w:t>"));

    let flattened_path = dir.join("flattened.docx");
    let flattened = run(&[
        "docx",
        "helper",
        "fields-process",
        "--input",
        updated_path.to_str().unwrap(),
        "--output",
        flattened_path.to_str().unwrap(),
        "--operation",
        "flatten",
        "--json",
    ]);
    assert!(
        flattened.status.success(),
        "{}",
        String::from_utf8_lossy(&flattened.stderr)
    );
    let flattened: serde_json::Value = serde_json::from_slice(&flattened.stdout).unwrap();
    assert_eq!(flattened["counts"]["simpleFieldsFlattened"], 3);
    let mut archive = zip::ZipArchive::new(File::open(flattened_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(!document.contains("w:fldSimple"));
    assert!(!document.contains("w:fldChar"));
    assert!(!document.contains("w:instrText"));
}

#[test]
fn reference_fields_insert_replaces_simple_markers_and_reports_complex_runs() {
    let dir = temp_dir("reference-fields");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>See [[REF:figureOne]] now: [[REF:table_2]]</w:t></w:r></w:p><w:p><w:r><w:t>[[REF:split</w:t></w:r><w:r><w:t>Marker]]</w:t></w:r><w:r><w:t>[[REF:complexRun]]</w:t><w:tab/></w:r></w:p></w:body></w:document>"#,
        &[(
            "word/header1.xml",
            r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>[[REF:figureOne]]</w:t></w:r></w:p></w:hdr>"#,
        )],
    );
    let output_path = dir.join("refs.docx");
    let output = run(&[
        "docx",
        "helper",
        "reference-fields-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--prefix",
        "Figure ",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["markersReplaced"], 3);
    assert_eq!(
        report["modifiedParts"],
        serde_json::json!(["word/document.xml", "word/header1.xml"])
    );
    assert_eq!(
        report["skippedMarkers"],
        serde_json::json!(["[[REF:complexRun]]"])
    );
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let header = read_zip_part(&mut archive, "word/header1.xml");
    assert!(document.contains("<w:rPr><w:b/></w:rPr><w:t xml:space=\"preserve\">See </w:t>"));
    assert!(
        document.contains("<w:instrText xml:space=\"preserve\"> REF figureOne \\h </w:instrText>")
    );
    assert!(
        document.contains("<w:instrText xml:space=\"preserve\"> REF table_2 \\h </w:instrText>")
    );
    assert!(
        header.contains("<w:instrText xml:space=\"preserve\"> REF figureOne \\h </w:instrText>")
    );

    let invalid_dir = temp_dir("reference-fields-invalid");
    let invalid_input = write_docx_with_document(
        &invalid_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>[[REF:1bad]]</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let invalid_path = invalid_dir.join("invalid.docx");
    let invalid = run(&[
        "docx",
        "helper",
        "reference-fields-insert",
        "--input",
        invalid_input.to_str().unwrap(),
        "--output",
        invalid_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(!invalid.status.success());
    assert!(!invalid_path.exists());
}

#[test]
fn captions_insert_adds_table_and_figure_seq_fields_and_skips_existing_captions() {
    let dir = temp_dir("captions-insert");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:bookmarkStart w:id="4" w:name="tbl1"/><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl><w:p><w:r><w:drawing/></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t>Table Already captioned</w:t></w:r></w:p><w:bookmarkEnd w:id="4"/></w:body></w:document>"#,
    );
    let output_path = dir.join("captioned.docx");
    let output = run(&[
        "docx",
        "helper",
        "captions-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--tables",
        "--figures",
        "--caption-text",
        "Summary",
        "--bookmarks",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["counts"]["tables"], 1);
    assert_eq!(report["counts"]["figures"], 1);
    assert_eq!(report["counts"]["bookmarks"], 2);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert_eq!(document.matches("<w:instrText").count(), 2);
    assert!(document.contains("SEQ Table \\* ARABIC"));
    assert!(document.contains("SEQ Figure \\* ARABIC"));
    assert!(document.contains(": Summary"));
    assert!(document.contains("w:name=\"tbl2\""));
    assert!(document.contains("w:name=\"fig1\""));
    assert!(document.contains("Table Already captioned"));
    assert!(document.contains("w:id=\"5\""));
    assert!(document.contains("w:id=\"6\""));
}

#[test]
fn toc_insert_replaces_one_placeholder_and_adds_settings_metadata() {
    let dir = temp_dir("toc-insert");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:keepNext/></w:pPr><w:r><w:t>[[TOC]]</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("toc.docx");
    let output = run(&[
        "docx",
        "helper",
        "toc-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--placeholder",
        "[[TOC]]",
        "--levels",
        "2-4",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["placeholder"], "[[TOC]]");
    assert_eq!(report["levels"], "2-4");
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let settings = read_zip_part(&mut archive, "word/settings.xml");
    let rels = read_zip_part(&mut archive, "word/_rels/document.xml.rels");
    let content_types = read_zip_part(&mut archive, "[Content_Types].xml");
    assert!(document.contains("<w:keepNext/>"));
    assert!(document.contains(" TOC \\o \"2-4\" \\h \\z \\u "));
    assert!(document.contains("(TOC will populate after updating fields)"));
    assert!(settings.contains("<w:updateFields w:val=\"true\"/>"));
    assert!(rels.contains("relationships/settings"));
    assert!(content_types.contains("/word/settings.xml"));

    let invalid_path = dir.join("invalid-toc.docx");
    let invalid = run(&[
        "docx",
        "helper",
        "toc-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        invalid_path.to_str().unwrap(),
        "--levels",
        "3-1",
        "--json",
    ]);
    assert!(!invalid.status.success());
    assert!(!invalid_path.exists());
}
