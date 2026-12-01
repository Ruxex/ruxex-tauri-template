use super::*;

#[test]
fn comments_extract_writes_comment_text_and_body_header_anchors_as_json() {
    let dir = temp_dir("comments-extract");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="10"/><w:r><w:t>Review this</w:t><w:tab/><w:t>paragraph</w:t></w:r><w:commentRangeEnd w:id="10"/></w:p></w:body></w:document>"#,
        &[
            (
                "word/comments.xml",
                r#"<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="10" w:author="Reviewer" w:initials="RV" w:date="2026-11-20T00:00:00Z" w:done="1"><w:p><w:r><w:t>First note</w:t></w:r></w:p><w:p><w:r><w:t>Second note</w:t></w:r></w:p></w:comment></w:comments>"#,
            ),
            (
                "word/header1.xml",
                r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:commentRangeEnd w:id="10"/><w:r><w:t>Header anchor</w:t></w:r></w:p></w:hdr>"#,
            ),
        ],
    );
    let output_path = dir.join("comments.json");
    let output = run(&[
        "docx",
        "helper",
        "comments-extract",
        "--input",
        input.to_str().unwrap(),
        "--output-json",
        output_path.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["comment_count"], 1);
    let report: serde_json::Value =
        serde_json::from_slice(&fs::read(output_path).unwrap()).unwrap();
    assert_eq!(report["comments"][0]["text"], "First note\nSecond note");
    assert_eq!(report["comments"][0]["resolved"], true);
    assert_eq!(
        report["comments"][0]["anchors"][0]["part"],
        "word/document.xml"
    );
    assert_eq!(report["comments"][0]["anchors"][0]["markers"][0], "start");
    assert_eq!(
        report["comments"][0]["anchors"][0]["paragraph"],
        "Review this\tparagraph"
    );
    assert_eq!(
        report["comments"][0]["anchors"][1]["part"],
        "word/header1.xml"
    );
}

#[test]
fn comments_manage_updates_resolves_and_strips_classic_comment_markup() {
    let dir = temp_dir("comments-manage");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="1"/><w:r><w:t>Text</w:t><w:commentReference w:id="1"/></w:r><w:commentRangeEnd w:id="1"/></w:p></w:body></w:document>"#,
        &[(
            "word/comments.xml",
            r#"<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="Reviewer"><w:p><w:r><w:t>Old note</w:t></w:r></w:p></w:comment></w:comments>"#,
        )],
    );
    let updated = dir.join("updated.docx");
    let update = run(&[
        "docx",
        "helper",
        "comments-manage",
        "--operation",
        "update",
        "--input",
        input.to_str().unwrap(),
        "--output",
        updated.to_str().unwrap(),
        "--id",
        "1",
        "--text",
        "New & revised",
        "--json",
    ]);
    assert!(
        update.status.success(),
        "{}",
        String::from_utf8_lossy(&update.stderr)
    );
    let update_report: serde_json::Value = serde_json::from_slice(&update.stdout).unwrap();
    assert_eq!(update_report["changes"], 1);
    let mut archive = zip::ZipArchive::new(File::open(&updated).unwrap()).unwrap();
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(comments.contains("New &amp; revised"));
    assert!(comments.contains("w:author=\"Reviewer\""));

    let resolved = dir.join("resolved.docx");
    let resolve = run(&[
        "docx",
        "helper",
        "comments-manage",
        "--operation",
        "resolve",
        "--input",
        updated.to_str().unwrap(),
        "--output",
        resolved.to_str().unwrap(),
        "--id",
        "1",
        "--json",
    ]);
    assert!(
        resolve.status.success(),
        "{}",
        String::from_utf8_lossy(&resolve.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(&resolved).unwrap()).unwrap();
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(comments.contains("w:done=\"1\""));

    let unresolved = dir.join("unresolved.docx");
    let unresolve = run(&[
        "docx",
        "helper",
        "comments-manage",
        "--operation",
        "resolve",
        "--input",
        resolved.to_str().unwrap(),
        "--output",
        unresolved.to_str().unwrap(),
        "--id",
        "1",
        "--resolved",
        "false",
        "--json",
    ]);
    assert!(
        unresolve.status.success(),
        "{}",
        String::from_utf8_lossy(&unresolve.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(&unresolved).unwrap()).unwrap();
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(!comments.contains("w:done="));

    let stripped = dir.join("stripped.docx");
    let strip = run(&[
        "docx",
        "helper",
        "comments-manage",
        "--operation",
        "strip",
        "--input",
        unresolved.to_str().unwrap(),
        "--output",
        stripped.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        strip.status.success(),
        "{}",
        String::from_utf8_lossy(&strip.stderr)
    );
    let mut archive = zip::ZipArchive::new(File::open(stripped).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(!document.contains("commentRange"));
    assert!(!document.contains("commentReference"));
    assert!(!comments.contains("<w:comment "));
}

#[test]
fn comments_add_inserts_range_references_and_package_relationships() {
    let dir = temp_dir("comments-add");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>First paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("commented.docx");
    let output = run(&[
        "docx",
        "helper",
        "comments-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--paragraph-index",
        "1",
        "--text",
        "Please review this section",
        "--author",
        "Reviewer",
        "--initials",
        "RV",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["addedComments"], 1);
    assert_eq!(report["commentIds"], serde_json::json!([0]));
    assert_eq!(report["paragraphIndexes"], serde_json::json!([1]));
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let second = document.split("Second paragraph").next().unwrap();
    assert!(second.rfind("<w:commentRangeStart w:id=\"0\"/>").is_some());
    assert!(document.contains("<w:commentRangeEnd w:id=\"0\"/>"));
    assert!(document.contains("<w:commentReference w:id=\"0\"/>"));
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(comments.contains("w:author=\"Reviewer\""));
    assert!(comments.contains("w:initials=\"RV\""));
    assert!(comments.contains("Please review this section"));
    let rels = read_zip_part(&mut archive, "word/_rels/document.xml.rels");
    assert!(rels.contains("relationships/comments"));
    assert!(rels.contains("Target=\"comments.xml\""));
    let types = read_zip_part(&mut archive, "[Content_Types].xml");
    assert!(types.contains("/word/comments.xml"));
}

#[test]
fn comments_add_matches_paragraph_patterns_and_reports_unmatched_targets() {
    let dir = temp_dir("comments-add-patterns");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Needle in first paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Another paragraph</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("commented.docx");
    let output = run(&[
        "docx",
        "helper",
        "comments-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--add",
        "needle=Pattern comment",
        "--add",
        "missing=Unmatched comment",
        "--ignore-case",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["addedComments"], 1);
    assert_eq!(report["unmatchedPatterns"], serde_json::json!(["missing"]));
    assert_eq!(report["paragraphIndexes"], serde_json::json!([0]));
}

#[test]
fn comments_add_rejects_conflicting_empty_unmatched_and_out_of_range_requests() {
    let dir = temp_dir("comments-add-invalid-requests");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Reviewable paragraph</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let output_path = dir.join("must-not-exist.docx");
    let base = [
        "docx",
        "helper",
        "comments-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
    ];
    let invalid_requests = [
        vec!["--paragraph-index", "0", "--add", "Review=note"],
        vec!["--paragraph-index", "0"],
        vec!["--paragraph-index", "0", "--text", "   "],
        vec!["--add", "=empty pattern"],
        vec!["--add", "Review=note", "--text", "unused"],
        vec!["--add", "missing=note", "--require-all"],
        vec!["--add", "missing=note"],
        vec!["--paragraph-index", "4", "--text", "outside the document"],
    ];
    for request in invalid_requests {
        let mut args = base.to_vec();
        args.extend(request);
        args.push("--json");
        let result = run(&args);
        assert!(!result.status.success(), "{args:?}");
        assert!(!output_path.exists(), "{args:?}");
    }
}

#[test]
fn comments_apply_patches_replaces_appends_resolves_and_reports_missing_ids() {
    let dir = temp_dir("comments-apply-patches");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="1"/><w:r><w:t>Text</w:t></w:r><w:commentRangeEnd w:id="1"/></w:p></w:body></w:document>"#,
        &[(
            "word/comments.xml",
            r#"<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1"><w:p><w:r><w:t>Old</w:t></w:r></w:p></w:comment></w:comments>"#,
        )],
    );
    let patch_path = dir.join("patch.json");
    fs::write(
        &patch_path,
        r#"{"ops":[{"id":1,"replace":"Updated\nparagraph"},{"id":1,"append":"Follow-up"},{"id":1,"resolved":true},{"id":99,"append":"Missing"},{}]}"#,
    )
    .unwrap();
    let output_path = dir.join("patched.docx");
    let output = run(&[
        "docx",
        "helper",
        "comments-apply-patches",
        "--input",
        input.to_str().unwrap(),
        "--patch-json",
        patch_path.to_str().unwrap(),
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
    assert_eq!(report["comments_touched"], 1);
    assert_eq!(report["ops_applied"], 3);
    assert_eq!(report["warnings"].as_array().unwrap().len(), 2);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let comments = read_zip_part(&mut archive, "word/comments.xml");
    assert!(comments.contains("Updated"));
    assert!(comments.contains("paragraph"));
    assert!(comments.contains("Follow-up"));
    assert!(!comments.contains("Old"));
    assert!(comments.contains("w:done=\"1\""));
}
