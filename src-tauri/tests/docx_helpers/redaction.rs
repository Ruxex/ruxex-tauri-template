use super::*;

#[test]
fn redact_text_matches_across_runs_and_preserves_text_node_lengths() {
    let dir = temp_dir("redact-text");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Contact Alice at alice@exa</w:t></w:r><w:r><w:t>mple.test today</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("redacted.docx");
    let output = run(&[
        "docx",
        "helper",
        "redact-text",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--pattern",
        "alice@example\\.test",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["matches"], 1);
    assert_eq!(response["paragraphsTouched"], 1);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(!document.contains("alice@example.test"));
    assert_eq!(
        document.matches('█').count(),
        "alice@example.test".chars().count()
    );
    assert_eq!(document.matches("<w:t").count(), 2);
}

#[test]
fn redact_text_rejects_no_matches_without_creating_output() {
    let dir = temp_dir("redact-text-no-match");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>No secrets here</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("redacted.docx");
    let output = run(&[
        "docx",
        "helper",
        "redact-text",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--emails",
        "--json",
    ]);
    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["error"]["code"], "invalid_arguments");
    assert!(!output_path.exists());
}
