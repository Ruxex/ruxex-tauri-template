use super::*;

#[test]
fn style_lint_reports_direct_formatting_fonts_and_heading_paragraphs() {
    let dir = temp_dir("style-lint");
    let input = write_docx(&dir);
    let output = run(&[
        "docx",
        "helper",
        "style-lint",
        "--input",
        input.to_str().unwrap(),
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["ok"], true);
    assert_eq!(response["format"], "docx");
    assert_eq!(response["summary"]["paragraphs"], 1);
    assert_eq!(response["summary"]["paragraphsWithDirectFormatting"], 1);
    assert_eq!(response["summary"]["paragraphsWithRunOverrides"], 1);
    assert_eq!(response["summary"]["headingParagraphs"], 1);
    assert_eq!(response["fonts"]["Aptos"], 1);
    assert_eq!(response["headingParagraphs"][0]["text"], "Heading text");
}

#[test]
fn audit_features_reports_heading_level_skips() {
    let dir = temp_dir("audit-features");
    let input = write_docx(&dir);
    let output = run(&[
        "docx",
        "helper",
        "audit-features",
        "--input",
        input.to_str().unwrap(),
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["ok"], true);
    assert_eq!(response["findings"][0]["code"], "heading_level_skip");
    assert_eq!(response["findings"][0]["part"], "word/document.xml");
}

#[test]
fn style_normalize_clears_selected_run_and_paragraph_overrides() {
    let dir = temp_dir("style-normalize");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>Text</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("normalized.docx");
    let output = run(&[
        "docx",
        "helper",
        "style-normalize",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--clear-paragraph-formatting",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["counts"]["runFormattingProperties"], 2);
    assert_eq!(response["counts"]["paragraphFormattingProperties"], 2);
    assert_eq!(response["modifiedParts"][0], "word/document.xml");
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(!document.contains("<w:b/>") && !document.contains("<w:b "));
    assert!(!document.contains("w:color"));
    assert!(!document.contains("w:spacing"));
    assert!(!document.contains("w:jc"));
    assert!(!document.contains("<w:rPr></w:rPr>"));
}

#[test]
fn a11y_fixes_adds_image_alt_fallbacks_and_repeating_table_headers() {
    let dir = temp_dir("a11y-fixes");
    let input = write_docx_with_document_rels(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData><a:blip r:embed="rId1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Header</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/draft.png"/></Relationships>"#,
    );
    let output_path = dir.join("accessible.docx");
    let output = run(&[
        "docx",
        "helper",
        "a11y-fixes",
        input.to_str().unwrap(),
        "--fix_image_alt",
        "from_filename",
        "--fix_table_headers",
        "first_row",
        "--out",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["image_alt_filled"], 1);
    assert_eq!(response["table_headers_set"], 1);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.contains("descr=\"Image: draft.png\""));
    assert!(document.contains("<w:tblHeader/>"));
}
