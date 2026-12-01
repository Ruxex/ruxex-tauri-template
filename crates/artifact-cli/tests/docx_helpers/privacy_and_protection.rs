use super::*;

#[test]
fn rsid_strip_removes_only_word_revision_session_attributes() {
    let dir = temp_dir("rsid-strip");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p w:rsidR="00AB12CD"><w:r><w:t>Keep text</w:t></w:r></w:p></w:body></w:document>"#,
        &[("custom/retained.bin", "keep bytes")],
    );
    let output_path = dir.join("clean.docx");
    let output = run(&[
        "docx",
        "helper",
        "rsid-strip",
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
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["rsidAttributesRemoved"], 1);
    assert_eq!(response["partsChanged"][0], "word/document.xml");
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut document = String::new();
    archive
        .by_name("word/document.xml")
        .unwrap()
        .read_to_string(&mut document)
        .unwrap();
    assert!(!document.contains("w:rsidR"));
    let mut retained = String::new();
    archive
        .by_name("custom/retained.bin")
        .unwrap()
        .read_to_string(&mut retained)
        .unwrap();
    assert_eq!(retained, "keep bytes");
}

#[test]
fn publishing_controls_remove_protection_without_changing_other_parts() {
    let dir = temp_dir("remove-protection");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Retained</w:t></w:r></w:p></w:body></w:document>"#,
        &[
            (
                "word/settings.xml",
                r#"<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:documentProtection w:edit="readOnly"/></w:settings>"#,
            ),
            ("custom/retained.bin", "keep bytes"),
        ],
    );
    let output_path = dir.join("unprotected.docx");
    let output = run(&[
        "docx",
        "helper",
        "publishing-controls-remove",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--kind",
        "protection",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["removed"], 1);
    assert_eq!(response["modifiedParts"][0], "word/settings.xml");
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut settings = String::new();
    archive
        .by_name("word/settings.xml")
        .unwrap()
        .read_to_string(&mut settings)
        .unwrap();
    assert!(!settings.contains("documentProtection"));
    let mut retained = String::new();
    archive
        .by_name("custom/retained.bin")
        .unwrap()
        .read_to_string(&mut retained)
        .unwrap();
    assert_eq!(retained, "keep bytes");
}

#[test]
fn protection_set_creates_settings_relationship_and_content_type_override() {
    let dir = temp_dir("protection-set");
    let input = write_docx(&dir);
    let output_path = dir.join("protected.docx");
    let output = run(&[
        "docx",
        "helper",
        "protection-set",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--mode",
        "forms",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["mode"], "forms");
    assert_eq!(response["passwordProtected"], false);
    assert_eq!(response["settingsPartCreated"], true);
    assert_eq!(response["settingsRelationshipAdded"], true);
    let file = File::open(output_path).unwrap();
    let mut archive = zip::ZipArchive::new(file).unwrap();
    let mut settings = String::new();
    archive
        .by_name("word/settings.xml")
        .unwrap()
        .read_to_string(&mut settings)
        .unwrap();
    assert!(settings.contains("w:edit=\"forms\""));
    assert!(settings.contains("w:enforcement=\"1\""));
    let mut rels = String::new();
    archive
        .by_name("word/_rels/document.xml.rels")
        .unwrap()
        .read_to_string(&mut rels)
        .unwrap();
    assert!(rels.contains("relationships/settings"));
    assert!(rels.contains("Target=\"settings.xml\""));
    let mut content_types = String::new();
    archive
        .by_name("[Content_Types].xml")
        .unwrap()
        .read_to_string(&mut content_types)
        .unwrap();
    assert!(content_types.contains("/word/settings.xml"));
}
