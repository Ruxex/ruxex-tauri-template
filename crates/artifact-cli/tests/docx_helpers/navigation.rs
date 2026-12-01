use super::*;

#[test]
fn internal_nav_inserts_static_toc_bookmarks_and_back_links() {
    let dir = temp_dir("internal-nav");
    let input = write_docx_with_document(
        &dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:bookmarkStart w:id="7" w:name="sec001"/><w:bookmarkStart w:id="8" w:name="Top"/><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Overview</w:t></w:r></w:p><w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>Details</w:t></w:r></w:p><w:p><w:r><w:t>Body</w:t></w:r></w:p><w:bookmarkEnd w:id="8"/><w:bookmarkEnd w:id="7"/></w:body></w:document>"#,
    );
    let output_path = dir.join("navigation.docx");
    let output = run(&[
        "docx",
        "helper",
        "internal-nav",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--levels",
        "1",
        "2",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["counts"]["headingsBookmarked"], 2);
    assert_eq!(report["counts"]["tocEntries"], 2);
    assert_eq!(report["counts"]["topBottomBookmarks"], 2);
    assert_eq!(report["counts"]["backToTocLinks"], 2);
    assert_eq!(report["bookmarks"]["toc"], "TOC");
    assert_eq!(report["bookmarks"]["top"], "Top_2");
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.starts_with("<w:document"));
    assert!(document.contains("Table of Contents"));
    assert!(document.contains("w:anchor=\"sec001_2\""));
    assert!(document.contains("w:anchor=\"sec002\""));
    assert!(document.contains("Back to TOC"));
    assert!(document.contains("w:name=\"Top_2\""));
    assert!(document.contains("w:name=\"Bottom\""));
}

#[test]
fn note_insert_creates_footnote_relationship_content_type_and_marker_reference() {
    let dir = temp_dir("note-insert");
    let input = dir.join("input.docx");
    let file = File::create(&input).unwrap();
    let mut source = zip::ZipWriter::new(file);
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
            r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Text [[NOTE]] tail</w:t><w:tab/></w:r></w:p></w:body></w:document>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"#,
        ),
        (
            "word/styles.xml",
            r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"#,
        ),
    ] {
        source.start_file(name, options).unwrap();
        source.write_all(contents.as_bytes()).unwrap();
    }
    source.finish().unwrap();
    let output_path = dir.join("footnote.docx");
    let output = run(&[
        "docx",
        "helper",
        "note-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--kind",
        "footnote",
        "--marker",
        "[[NOTE]]",
        "--text",
        "Citation detail",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["kind"], "footnote");
    assert_eq!(report["noteId"], 1);
    assert_eq!(report["markerFound"], true);
    assert_eq!(report["separatorsEnsured"], true);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    let notes = read_zip_part(&mut archive, "word/footnotes.xml");
    let rels = read_zip_part(&mut archive, "word/_rels/document.xml.rels");
    let content_types = read_zip_part(&mut archive, "[Content_Types].xml");
    assert!(document.contains("<w:footnoteReference w:id=\"1\"/>"));
    assert!(document.contains("Text "));
    assert!(document.contains(" tail"));
    assert!(document.contains("<w:tab/>"));
    assert!(!document.contains("[[NOTE]]"));
    assert!(notes.contains("w:type=\"separator\""));
    assert!(notes.contains("w:type=\"continuationSeparator\""));
    assert!(notes.contains("Citation detail"));
    assert!(rels.contains("relationships/footnotes"));
    assert!(content_types.contains("/word/footnotes.xml"));
}

#[test]
fn note_insert_appends_endnote_before_section_properties_when_marker_is_absent() {
    let dir = temp_dir("endnote-insert");
    let input = dir.join("input.docx");
    let file = File::create(&input).unwrap();
    let mut source = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();
    for (name, contents) in [
        (
            "[Content_Types].xml",
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/></Types>"#,
        ),
        (
            "_rels/.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"#,
        ),
        (
            "word/document.xml",
            r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes" Target="endnotes.xml"/></Relationships>"#,
        ),
        (
            "word/styles.xml",
            r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"#,
        ),
        (
            "word/endnotes.xml",
            r#"<w:endnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:endnote w:id="-1" w:type="separator"><w:p><w:r><w:separator/></w:r></w:p></w:endnote><w:endnote w:id="0" w:type="continuationSeparator"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:endnote><w:endnote w:id="4"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t>Existing</w:t></w:r></w:p></w:endnote></w:endnotes>"#,
        ),
    ] {
        source.start_file(name, options).unwrap();
        source.write_all(contents.as_bytes()).unwrap();
    }
    source.finish().unwrap();
    let output_path = dir.join("endnote.docx");
    let output = run(&[
        "docx",
        "helper",
        "note-insert",
        "--input",
        input.to_str().unwrap(),
        "--output",
        output_path.to_str().unwrap(),
        "--kind",
        "endnote",
        "--text",
        "Appended note",
        "--json",
    ]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["noteId"], 5);
    assert_eq!(report["markerFound"], false);
    assert_eq!(report["separatorsEnsured"], false);
    let mut archive = zip::ZipArchive::new(File::open(output_path).unwrap()).unwrap();
    let document = read_zip_part(&mut archive, "word/document.xml");
    assert!(document.contains("<w:endnoteReference w:id=\"5\"/>"));
    assert!(document.find("<w:endnoteReference").unwrap() < document.find("<w:sectPr").unwrap());
    let notes = read_zip_part(&mut archive, "word/endnotes.xml");
    assert!(notes.contains("w:id=\"5\""));
    assert!(notes.contains("Appended note"));
}
