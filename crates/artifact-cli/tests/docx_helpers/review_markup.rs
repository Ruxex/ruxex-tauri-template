use super::*;

#[test]
fn inspect_review_markup_extracts_comments_anchors_and_revisions() {
    let dir = temp_dir("review-markup");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="7"/><w:ins w:id="11" w:author="Editor" w:date="2026-11-20T00:00:00Z"><w:r><w:t>added</w:t></w:r></w:ins><w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r></w:p></w:body></w:document>"#,
        &[
            (
                "word/comments.xml",
                r#"<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="7" w:author="A. Writer" w:initials="AW" w:date="2026-11-19T00:00:00Z"><w:p><w:r><w:t>Please clarify.</w:t></w:r></w:p></w:comment></w:comments>"#,
            ),
            (
                "word/header1.xml",
                r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:del w:id="12" w:author="Editor"><w:r><w:delText>removed</w:delText></w:r></w:del></w:p></w:hdr>"#,
            ),
        ],
    );

    let comments = run(&[
        "docx",
        "helper",
        "inspect-review-markup",
        "--input",
        input.to_str().unwrap(),
        "--kind",
        "comments",
        "--json",
    ]);
    assert!(
        comments.status.success(),
        "{}",
        String::from_utf8_lossy(&comments.stderr)
    );
    let comments_json: serde_json::Value = serde_json::from_slice(&comments.stdout).unwrap();
    assert_eq!(comments_json["kind"], "comments");
    assert_eq!(comments_json["records"][0]["id"], "7");
    assert_eq!(comments_json["records"][0]["text"], "Please clarify.");
    assert_eq!(comments_json["records"][0]["anchors"]["rangeStarts"], 1);
    assert_eq!(comments_json["records"][0]["anchors"]["rangeEnds"], 1);
    assert_eq!(comments_json["records"][0]["anchors"]["references"], 1);

    let revisions = run(&[
        "docx",
        "helper",
        "inspect-review-markup",
        "--input",
        input.to_str().unwrap(),
        "--kind",
        "revisions",
        "--json",
    ]);
    assert!(
        revisions.status.success(),
        "{}",
        String::from_utf8_lossy(&revisions.stderr)
    );
    let revisions_json: serde_json::Value = serde_json::from_slice(&revisions.stdout).unwrap();
    assert_eq!(revisions_json["records"].as_array().unwrap().len(), 2);
    assert!(
        revisions_json["records"]
            .as_array()
            .unwrap()
            .iter()
            .any(|record| {
                record["part"] == "word/document.xml"
                    && record["kind"] == "ins"
                    && record["text"] == "added"
            })
    );
    assert!(
        revisions_json["records"]
            .as_array()
            .unwrap()
            .iter()
            .any(|record| {
                record["part"] == "word/header1.xml"
                    && record["kind"] == "del"
                    && record["text"] == "removed"
            })
    );
}
