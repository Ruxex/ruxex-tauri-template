use super::*;

#[test]
fn text_replace_spans_runs_and_reports_structural_skips() {
    let dir = temp_dir("text-replace");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:xml="http://www.w3.org/XML/1998/namespace"><w:body><w:p><w:bookmarkStart w:id="1" w:name="mark"/><w:r><w:t>Hello World</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Hello </w:t></w:r><w:r><w:t>World</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("replaced.docx");
    let output = run(&[
        "docx",
        "helper",
        "text-replace",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--replace",
        "Hello World=Greetings",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["replacementsApplied"], 1);
    assert_eq!(response["skippedMatches"].as_array().unwrap().len(), 1);
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.contains("<w:b/>"));
    assert!(document.contains("<w:t>Greetings</w:t>"));
    assert!(document.contains("Hello World</w:t>"));
}
