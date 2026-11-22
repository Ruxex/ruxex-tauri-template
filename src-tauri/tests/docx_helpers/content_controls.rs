use super::*;

#[test]
fn content_controls_lists_plain_text_and_other_controls_across_word_parts() {
    let dir = temp_dir("content-controls-list");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:sdt><w:sdtPr><w:tag w:val="NAME"/><w:alias w:val="Name"/><w:text/></w:sdtPr><w:sdtContent><w:r><w:t>Ada</w:t></w:r></w:sdtContent></w:sdt></w:body></w:document>"#,
        &[(
            "word/header1.xml",
            r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:sdt><w:sdtPr><w:tag w:val="LOCKED"/></w:sdtPr><w:sdtContent><w:r><w:t>Header</w:t></w:r></w:sdtContent></w:sdt></w:hdr>"#,
        )],
    );
    let output = run(&[
        "docx",
        "helper",
        "content-controls",
        "--action",
        "list",
        "--input",
        input.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["controls"].as_array().unwrap().len(), 2);
    assert_eq!(
        report["controls"][0],
        serde_json::json!({
            "part": "word/document.xml",
            "tag": "NAME",
            "alias": "Name",
            "type": "plainText",
            "text": "Ada"
        })
    );
    assert_eq!(report["controls"][1]["part"], "word/header1.xml");
    assert_eq!(report["controls"][1]["type"], "other");
}

#[test]
fn content_controls_wraps_placeholders_in_direct_body_runs_and_preserves_other_parts() {
    let dir = temp_dir("content-controls-wrap");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Before {{NAME}} and {{EMAIL}} after</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>{{TABLE}}</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>"#,
        &[(
            "word/header1.xml",
            r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:sdt><w:sdtPr><w:tag w:val="OLD"/><w:id w:val="+01"/></w:sdtPr><w:sdtContent><w:r><w:t>unchanged</w:t></w:r></w:sdtContent></w:sdt></w:hdr>"#,
        )],
    );
    let output_path = dir.join("wrapped.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-controls",
        "--action",
        "wrap-placeholders",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["matches"], 2);
    assert_eq!(report["tags"], serde_json::json!(["NAME", "EMAIL"]));
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.contains("<w:pPr><w:jc w:val=\"right\"/></w:pPr>"));
    assert_eq!(
        document.matches("<w:sdt>").count(),
        2,
        "only direct main-body placeholder runs become controls"
    );
    assert!(document.contains("<w:id w:val=\"2\"/>"));
    assert!(document.contains("<w:id w:val=\"3\"/>"));
    assert!(document.contains("{{TABLE}}"));
    let mut header = String::new();
    archive
        .by_name("word/header1.xml")
        .unwrap()
        .read_to_string(&mut header)
        .unwrap();
    assert_eq!(
        header,
        "<w:hdr xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:sdt><w:sdtPr><w:tag w:val=\"OLD\"/><w:id w:val=\"+01\"/></w:sdtPr><w:sdtContent><w:r><w:t>unchanged</w:t></w:r></w:sdtContent></w:sdt></w:hdr>"
    );
}

#[test]
fn content_controls_fills_tagged_plain_text_controls_and_rejects_existing_output() {
    let dir = temp_dir("content-controls-fill");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:sdt><w:sdtPr><w:tag w:val="NAME"/><w:text/></w:sdtPr><w:sdtContent><w:r><w:t>old</w:t><w:t> second</w:t></w:r></w:sdtContent></w:sdt></w:body></w:document>"#,
        &[(
            "word/header1.xml",
            r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>unchanged</w:t></w:r></w:p></w:hdr>"#,
        )],
    );
    let output_path = dir.join("filled.docx");
    let output = run(&[
        "docx",
        "helper",
        "content-controls",
        "--action",
        "fill",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--tag",
        "NAME",
        "--value",
        " Ada ",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["matches"], 1);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.contains("<w:t xml:space=\"preserve\"> Ada </w:t>"));
    assert!(document.contains("<w:t></w:t>"));
}

#[test]
fn content_controls_wrap_rejects_duplicate_malformed_split_and_non_run_markers() {
    let cases = [
        r#"<w:p><w:r><w:t>{{NAME}} {{NAME}}</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>{{bad tag}}</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>{{NA</w:t></w:r><w:r><w:t>ME}}</w:t></w:r></w:p>"#,
        r#"<w:p><w:hyperlink><w:r><w:t>{{NAME}}</w:t></w:r></w:hyperlink></w:p>"#,
        r#"<w:p><w:r><w:t>{{NAME}}</w:t><w:tab/></w:r></w:p>"#,
    ];
    for (index, paragraph) in cases.iter().enumerate() {
        let dir = temp_dir(&format!("content-controls-invalid-{index}"));
        let input = write_docx_with_document(
            &dir,
            &format!(
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{paragraph}</w:body></w:document>"#
            ),
        );
        let original = fs::read(&input).unwrap();
        let output_path = dir.join("wrapped.docx");
        let output = run(&[
            "docx",
            "helper",
            "content-controls",
            "--action",
            "wrap-placeholders",
            "--input",
            input.to_str().unwrap(),
            "--output",
            output_path.to_str().unwrap(),
            "--json",
        ]);
        assert!(
            !output.status.success(),
            "case {index} unexpectedly succeeded"
        );
        assert!(!output_path.exists(), "case {index} left a partial output");
        assert_eq!(
            fs::read(input).unwrap(),
            original,
            "case {index} changed source"
        );
    }
}
