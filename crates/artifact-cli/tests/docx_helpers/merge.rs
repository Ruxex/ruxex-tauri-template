use super::*;

#[test]
fn merge_text_appends_simple_paragraphs_before_base_section_properties() {
    let dir = temp_dir("merge-text");
    let base_dir = dir.join("base");
    let append_dir = dir.join("append");
    fs::create_dir_all(&base_dir).unwrap();
    fs::create_dir_all(&append_dir).unwrap();
    let base = write_docx_with_parts(
        &base_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Base paragraph</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>"#,
        &[("custom/retained.bin", "opaque base part")],
    );
    let append = write_docx_with_document(
        &append_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Appended heading</w:t></w:r></w:p><w:p><w:r><w:t>Appended body</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("merged.docx");
    let output = run(&[
        "docx",
        "helper",
        "merge-text",
        "--base",
        base.to_str().unwrap(),
        "--append",
        append.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["appendedParagraphs"], 2);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.find("Appended body").unwrap() < document.find("<w:sectPr").unwrap());
    assert_eq!(document.matches("<w:p>").count(), 3);
    let mut retained = String::new();
    archive
        .by_name("custom/retained.bin")
        .unwrap()
        .read_to_string(&mut retained)
        .unwrap();
    assert_eq!(retained, "opaque base part");
}

#[test]
fn merge_text_rejects_unsupported_source_content_without_output() {
    let dir = temp_dir("merge-text-refusal");
    let base_dir = dir.join("base");
    let append_dir = dir.join("append");
    fs::create_dir_all(&base_dir).unwrap();
    fs::create_dir_all(&append_dir).unwrap();
    let base = write_docx_with_document(
        &base_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Base</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let append = write_docx_with_document(
        &append_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>table content</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let output_path = dir.join("merged.docx");
    let output = run(&[
        "docx",
        "helper",
        "merge-text",
        "--base",
        base.to_str().unwrap(),
        "--append",
        append.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["error"]["code"], "invalid_arguments");
    assert!(!output_path.exists());
}

#[test]
fn merge_append_inserts_body_ooxml_at_marker_and_keeps_section_properties_last() {
    let dir = temp_dir("merge-append");
    let base_dir = dir.join("base");
    let append_dir = dir.join("append");
    fs::create_dir_all(&base_dir).unwrap();
    fs::create_dir_all(&append_dir).unwrap();
    let base = write_docx_with_document(
        &base_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Before</w:t></w:r></w:p><w:p><w:r><w:t>insert here</w:t></w:r></w:p><w:p><w:r><w:t>After</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>"#,
    );
    let append = write_docx_with_document(
        &append_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Appended text</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Appended table</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>"#,
    );
    let output_path = dir.join("merged.docx");
    let output = run(&[
        "docx",
        "helper",
        "merge-append",
        "--base",
        base.to_str().unwrap(),
        "--append",
        append.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--after-marker",
        "insert here",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["bodyChildrenAppended"], 2);
    assert_eq!(response["afterMarker"], "insert here");
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.find("insert here").unwrap() < document.find("Appended text").unwrap());
    assert!(document.find("Appended table").unwrap() < document.find("After").unwrap());
    assert!(document.rfind("<w:sectPr").unwrap() > document.find("After").unwrap());
}

#[test]
fn merge_append_rejects_relationship_backed_content_before_writing() {
    let dir = temp_dir("merge-append-relationship");
    let base_dir = dir.join("base");
    let append_dir = dir.join("append");
    fs::create_dir_all(&base_dir).unwrap();
    fs::create_dir_all(&append_dir).unwrap();
    let base = write_docx_with_document(
        &base_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Base</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let append = write_docx_with_document(
        &append_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:hyperlink rel:id="rId3"><w:r><w:t>linked</w:t></w:r></w:hyperlink></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("merged.docx");
    let output = run(&[
        "docx",
        "helper",
        "merge-append",
        "--base",
        base.to_str().unwrap(),
        "--append",
        append.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["error"]["code"], "invalid_arguments");
    assert!(!output_path.exists());
}
