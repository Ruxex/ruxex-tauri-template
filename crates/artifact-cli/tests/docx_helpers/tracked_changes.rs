use super::*;

#[test]
fn tracked_process_accepts_insertions_rejects_deletions_and_disables_tracking() {
    let dir = temp_dir("tracked-process");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:ins w:id="1"><w:r><w:t>New</w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText>Old</w:delText></w:r></w:del></w:p></w:body></w:document>"#,
        &[(
            "word/settings.xml",
            r#"<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:trackRevisions/></w:settings>"#,
        )],
    );
    let output_path = dir.join("accepted.docx");
    let output = run(&[
        "docx",
        "helper",
        "tracked-process",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--operation",
        "accept",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["processedMarkers"], 2);
    assert_eq!(response["trackingDisabled"], true);
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(document.contains("<w:t>New</w:t>"));
    assert!(!document.contains("<w:ins"));
    assert!(!document.contains("Old"));
    let mut settings = String::new();
    archive
        .by_name("word/settings.xml")
        .unwrap()
        .read_to_string(&mut settings)
        .unwrap();
    assert!(!settings.contains("trackRevisions"));
}

#[test]
fn tracked_add_replacements_creates_revision_wrappers_and_reports_skips() {
    let dir = temp_dir("tracked-add-replacements");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>draft needs review</w:t></w:r></w:p><w:p><w:r><w:t>split </w:t></w:r><w:r><w:t>match</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("tracked.docx");
    let output = run(&[
        "docx",
        "helper",
        "tracked-add-replacements",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--author",
        "Reviewer",
        "--replace",
        "draft=final",
        "--replace",
        "split match=combined",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["replacements"], 1);
    assert_eq!(report["unmatched"], serde_json::json!(["split match"]));
    assert_eq!(report["trackingEnabled"], true);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let settings = read_zip_part(&mut archive, "word/settings.xml");
    assert!(document.contains("<w:del w:id=\"1\" w:author=\"Reviewer\""));
    assert!(document.contains("<w:ins w:id=\"2\" w:author=\"Reviewer\""));
    assert!(document.contains("<w:delText>draft</w:delText>"));
    assert!(document.contains("<w:t>final</w:t>"));
    assert!(document.contains("<w:t xml:space=\"preserve\"> needs review</w:t>"));
    assert!(document.contains("<w:rPr><w:b/></w:rPr>"));
    assert!(settings.contains("<w:trackRevisions"));
}
