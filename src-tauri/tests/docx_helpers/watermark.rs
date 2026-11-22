use super::*;

#[test]
fn watermark_add_targets_one_referenced_header_and_preserves_other_parts() {
    let dir = temp_dir("watermark-add");
    let input = write_docx_with_headers(&dir, &["header1.xml", "header2.xml"]);
    let output_path = dir.join("watermarked.docx");
    let output = run(&[
        "docx",
        "helper",
        "watermark-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--text",
        "DRAFT & <private>",
        "--header-part",
        "word/header2.xml",
        "--json",
    ]);

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["modifiedParts"][0], "word/header2.xml");
    let original = File::open(input).unwrap();
    let mut before = zip::ZipArchive::new(original).unwrap();
    let result = File::open(output_path).unwrap();
    let mut after = zip::ZipArchive::new(result).unwrap();
    assert_eq!(after.comment(), b"Preserve archive comment");
    assert_eq!(before.len(), after.len());
    let mut header = String::new();
    after
        .by_name("word/header2.xml")
        .unwrap()
        .read_to_string(&mut header)
        .unwrap();
    assert!(header.contains("RuxexWatermark1"));
    assert!(header.contains("DRAFT &amp; &lt;private&gt;"));
    assert!(header.contains("<!--keep-->"));
    assert!(header.contains("mc:Ignorable=\"w14\""));
    let mut untouched_before = Vec::new();
    before
        .by_name("word/header1.xml")
        .unwrap()
        .read_to_end(&mut untouched_before)
        .unwrap();
    let mut untouched_after = Vec::new();
    after
        .by_name("word/header1.xml")
        .unwrap()
        .read_to_end(&mut untouched_after)
        .unwrap();
    assert_eq!(untouched_before, untouched_after);
    let mut opaque = Vec::new();
    after
        .by_name("custom/opaque.bin")
        .unwrap()
        .read_to_end(&mut opaque)
        .unwrap();
    assert_eq!(opaque, b"\0opaque\xff");
}

#[test]
fn watermark_add_rejects_ambiguous_headers_and_invalid_text_without_output() {
    let dir = temp_dir("watermark-validation");
    let input = write_docx_with_headers(&dir, &["header1.xml", "header2.xml"]);
    let output_path = dir.join("watermarked.docx");
    let ambiguous = run(&[
        "docx",
        "helper",
        "watermark-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--text",
        "DRAFT",
        "--json",
    ]);
    assert!(!ambiguous.status.success());
    assert!(!output_path.exists());

    let invalid = run(&[
        "docx",
        "helper",
        "watermark-add",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--text",
        "\u{1}",
        "--header-part",
        "word/header1.xml",
        "--json",
    ]);
    assert!(!invalid.status.success());
    let response: serde_json::Value = serde_json::from_slice(&invalid.stderr).unwrap();
    assert_eq!(response["error"]["code"], "invalid_arguments");
    assert!(!output_path.exists());
}
