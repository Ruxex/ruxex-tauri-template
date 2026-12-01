use super::*;

#[test]
fn template_styles_apply_replaces_matching_styles_and_document_defaults() {
    let dir = temp_dir("template-styles-apply");
    let write_package = |path: &std::path::Path, styles: &str| {
        let file = File::create(path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        for (name, contents) in [
            (
                "[Content_Types].xml",
                r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#,
            ),
            (
                "word/document.xml",
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>"#,
            ),
            (
                "word/_rels/document.xml.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#,
            ),
            ("word/styles.xml", styles),
        ] {
            archive.start_file(name, options).unwrap();
            archive.write_all(contents.as_bytes()).unwrap();
        }
        archive.finish().unwrap();
    };
    let template_path = dir.join("reference.dotx");
    let input_path = dir.join("draft.docx");
    write_package(
        &template_path,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Aptos"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style></w:styles>"#,
    );
    write_package(
        &input_path,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="KeepMe"><w:name w:val="Keep Me"/></w:style></w:styles>"#,
    );
    let output_path = dir.join("styled.docx");
    let output = run(&[
        "docx",
        "helper",
        "template-styles-apply",
        "--template",
        template_path.to_str().unwrap(),
        "--input",
        input_path.to_str().unwrap(),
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
    assert_eq!(
        report["stylesCopied"],
        serde_json::json!(["Normal", "Heading1"])
    );
    assert_eq!(report["themePartsCopied"], serde_json::json!([]));
    assert_eq!(report["numberingPartCopied"], false);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let styles = read_zip_part(&mut archive, "word/styles.xml");
    assert!(styles.contains("w:ascii=\"Aptos\""));
    assert!(styles.contains("w:styleId=\"Normal\""));
    assert!(styles.contains("w:styleId=\"Heading1\""));
    assert!(styles.contains("w:styleId=\"KeepMe\""));
    assert!(!styles.contains("w:ascii=\"Calibri\""));
}

#[test]
fn template_styles_apply_remaps_numbering_and_registers_theme_assets() {
    let dir = temp_dir("template-styles-assets");
    let write_package = |path: &std::path::Path, styles: &str, extras: &[(&str, &str)]| {
        let file = File::create(path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        for (name, contents) in [
            (
                "[Content_Types].xml",
                r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#,
            ),
            (
                "word/document.xml",
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>"#,
            ),
            (
                "word/_rels/document.xml.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#,
            ),
            ("word/styles.xml", styles),
        ] {
            archive.start_file(name, options).unwrap();
            archive.write_all(contents.as_bytes()).unwrap();
        }
        for (name, contents) in extras {
            archive.start_file(*name, options).unwrap();
            archive.write_all(contents.as_bytes()).unwrap();
        }
        archive.finish().unwrap();
    };
    let template_path = dir.join("reference.dotx");
    let input_path = dir.join("draft.docx");
    write_package(
        &template_path,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="BulletList"><w:pPr><w:numPr><w:numId w:val="7"/></w:numPr></w:pPr></w:style></w:styles>"#,
        &[
            (
                "word/numbering.xml",
                r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"/><w:num w:numId="7"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#,
            ),
            (
                "word/theme/theme1.xml",
                r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>"#,
            ),
            (
                "word/fontTable.xml",
                r#"<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"#,
            ),
        ],
    );
    write_package(
        &input_path,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"/></w:styles>"#,
        &[(
            "word/numbering.xml",
            r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"/><w:num w:numId="3"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#,
        )],
    );
    let output_path = dir.join("styled.docx");
    let output = run(&[
        "docx",
        "helper",
        "template-styles-apply",
        "--template",
        template_path.to_str().unwrap(),
        "--input",
        input_path.to_str().unwrap(),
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
    assert_eq!(report["themePartsCopied"].as_array().unwrap().len(), 2);
    assert_eq!(report["numberingPartCopied"], true);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let styles = read_zip_part(&mut archive, "word/styles.xml");
    let numbering = read_zip_part(&mut archive, "word/numbering.xml");
    let rels = read_zip_part(&mut archive, "word/_rels/document.xml.rels");
    let content_types = read_zip_part(&mut archive, "[Content_Types].xml");
    assert!(styles.contains("w:styleId=\"BulletList\""));
    assert!(styles.contains("w:numId w:val=\"4\""));
    assert!(numbering.contains("w:abstractNumId=\"1\""));
    assert!(numbering.contains("w:numId=\"4\""));
    assert!(numbering.contains("w:abstractNumId w:val=\"1\""));
    assert!(rels.contains("relationships/numbering"));
    assert!(rels.contains("relationships/theme"));
    assert!(rels.contains("relationships/fontTable"));
    assert!(content_types.contains("/word/numbering.xml"));
    assert!(content_types.contains("/word/theme/theme1.xml"));
    assert!(content_types.contains("/word/fontTable.xml"));
}

#[test]
fn distill_template_reports_page_defaults_styles_and_numbering_inventory() {
    let dir = temp_dir("distill-template");
    let input = write_docx_with_parts(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>"#,
        &[
            (
                "word/theme/theme1.xml",
                r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fontScheme><a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>"#,
            ),
            (
                "word/numbering.xml",
                r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"/><w:num w:numId="1"/></w:numbering>"#,
            ),
        ],
    );
    let output_path = dir.join("template.md");
    let output = run(&[
        "docx",
        "helper",
        "distill-template",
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
    let markdown = fs::read_to_string(output_path).unwrap();
    assert!(markdown.contains("Page size: 12240 × 15840 twips"));
    assert!(markdown.contains("Default run: font `Aptos`, size `22` half-points"));
    assert!(markdown.contains("Color `accent1`: `4472C4`"));
    assert!(markdown.contains("Font `majorFont`: `Aptos Display`"));
    assert!(markdown.contains("| paragraph | Normal | Normal |"));
    assert!(markdown.contains("Abstract numbering definitions: 1."));
    assert!(markdown.contains("Numbering instances: 1."));
}

#[test]
fn template_fidelity_snapshots_and_allows_only_declared_editable_part_changes() {
    let dir = temp_dir("template-fidelity");
    let reference_dir = dir.join("reference");
    let changed_dir = dir.join("changed");
    fs::create_dir_all(&reference_dir).unwrap();
    fs::create_dir_all(&changed_dir).unwrap();
    let reference = write_docx_with_document(
        &reference_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Reference</w:t></w:r></w:p></w:body></w:document>"#,
    );
    let changed = write_docx_with_document(
        &changed_dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Edited content</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>New table</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#,
    );
    let manifest = dir.join("template.json");
    let snapshot = run(&[
        "docx",
        "helper",
        "template-fidelity",
        "snapshot",
        "--reference",
        reference.to_str().unwrap(),
        "--manifest",
        manifest.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        snapshot.status.success(),
        "{}",
        String::from_utf8_lossy(&snapshot.stderr)
    );
    let snapshot_json: serde_json::Value = serde_json::from_slice(&snapshot.stdout).unwrap();
    assert_eq!(snapshot_json["schemaVersion"], 1);
    assert!(snapshot_json["parts"]["word/document.xml"]["features"]["sectPr"].is_null());

    let strict = run(&[
        "docx",
        "helper",
        "template-fidelity",
        "verify",
        "--reference",
        reference.to_str().unwrap(),
        "--input",
        changed.to_str().unwrap(),
        "--manifest",
        manifest.to_str().unwrap(),
        "--json",
    ]);
    assert_eq!(strict.status.code(), Some(1));
    let strict_json: serde_json::Value = serde_json::from_slice(&strict.stdout).unwrap();
    assert_eq!(strict_json["ok"], false);
    assert_eq!(
        strict_json["changedPreserveOnlyParts"][0],
        "word/document.xml"
    );

    let editable = run(&[
        "docx",
        "helper",
        "template-fidelity",
        "verify",
        "--reference",
        reference.to_str().unwrap(),
        "--input",
        changed.to_str().unwrap(),
        "--manifest",
        manifest.to_str().unwrap(),
        "--editable-part",
        "word/document.xml",
        "--json",
    ]);
    assert!(
        editable.status.success(),
        "{}",
        String::from_utf8_lossy(&editable.stderr)
    );
    let editable_json: serde_json::Value = serde_json::from_slice(&editable.stdout).unwrap();
    assert_eq!(editable_json["ok"], true);
    assert_eq!(
        editable_json["changedEditableParts"][0],
        "word/document.xml"
    );
    assert_eq!(
        editable_json["featureChanges"]["word/document.xml"]["after"]["tbl"],
        1
    );
}

#[test]
fn template_fidelity_refuses_overwriting_the_manifest() {
    let dir = temp_dir("template-fidelity-collision");
    let reference = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>"#,
    );
    let manifest = dir.join("template.json");
    fs::write(&manifest, "keep existing").unwrap();
    let output = run(&[
        "docx",
        "helper",
        "template-fidelity",
        "snapshot",
        "--reference",
        reference.to_str().unwrap(),
        "--manifest",
        manifest.to_str().unwrap(),
        "--json",
    ]);
    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["error"]["code"], "output_exists");
    assert_eq!(fs::read_to_string(manifest).unwrap(), "keep existing");
}
