use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Output};
use std::time::{SystemTime, UNIX_EPOCH};

fn binary() -> &'static str {
    env!("CARGO_BIN_EXE_ruxex-artifacts")
}

fn temp_dir(label: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock is after unix epoch")
        .as_nanos();
    let path = std::env::temp_dir().join(format!("ruxex-docx-{label}-{suffix}"));
    fs::create_dir_all(&path).expect("temporary directory is writable");
    path
}

fn run(args: &[&str]) -> Output {
    Command::new(binary())
        .args(args)
        .output()
        .expect("artifact CLI starts")
}

fn read_zip_part(archive: &mut zip::ZipArchive<File>, name: &str) -> String {
    let mut contents = String::new();
    archive
        .by_name(name)
        .unwrap()
        .read_to_string(&mut contents)
        .unwrap();
    contents
}

fn write_docx(dir: &std::path::Path) -> PathBuf {
    write_docx_with_document(
        dir,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading2"/><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Aptos"/><w:b/></w:rPr><w:t>Heading text</w:t></w:r></w:p></w:body></w:document>"#,
    )
}

fn write_docx_with_document(dir: &std::path::Path, document_xml: &str) -> PathBuf {
    write_docx_with_parts(dir, document_xml, &[])
}

fn write_docx_with_parts(
    dir: &std::path::Path,
    document_xml: &str,
    extra_parts: &[(&str, &str)],
) -> PathBuf {
    let path = dir.join("style-lint.docx");
    let file = File::create(&path).expect("DOCX package is writable");
    let mut archive = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();
    for (name, contents) in [
        ("[Content_Types].xml", "<Types />"),
        ("_rels/.rels", "<Relationships />"),
        ("word/document.xml", document_xml),
        ("word/_rels/document.xml.rels", "<Relationships />"),
        (
            "word/styles.xml",
            "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Aptos\"/><w:sz w:val=\"22\"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style></w:styles>",
        ),
    ] {
        archive.start_file(name, options).expect("DOCX part starts");
        archive
            .write_all(contents.as_bytes())
            .expect("DOCX part is writable");
    }
    for (name, contents) in extra_parts {
        archive
            .start_file(*name, options)
            .expect("extra part starts");
        archive
            .write_all(contents.as_bytes())
            .expect("extra part is writable");
    }
    archive.finish().expect("DOCX package finishes");
    path
}

fn write_docx_with_headers(dir: &std::path::Path, headers: &[&str]) -> PathBuf {
    let path = dir.join("watermark.docx");
    let file = File::create(&path).expect("DOCX package is writable");
    let mut archive = zip::ZipWriter::new(file);
    archive.set_comment("Preserve archive comment");
    let options = zip::write::SimpleFileOptions::default();
    for (name, contents) in [
        (
            "word/document.xml",
            format!(
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:sectPr>{}</w:sectPr></w:body></w:document>"#,
                headers
                    .iter()
                    .enumerate()
                    .map(|(index, _)| format!(r#"<w:headerReference w:type="default" r:id="rId{index}"/>"#))
                    .collect::<String>()
            ),
        ),
        (
            "word/_rels/document.xml.rels",
            format!(
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{}</Relationships>"#,
                headers
                    .iter()
                    .enumerate()
                    .map(|(index, name)| format!(r#"<Relationship Id="rId{index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="{name}"/>"#))
                    .collect::<String>()
            ),
        ),
        (
            "[Content_Types].xml",
            "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\" />".to_string(),
        ),
        ("_rels/.rels", "<Relationships />".to_string()),
    ] {
        archive.start_file(name, options).unwrap();
        archive.write_all(contents.as_bytes()).unwrap();
    }
    for name in headers {
        archive.start_file(format!("word/{name}"), options).unwrap();
        archive
            .write_all(
                br#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"><!--keep--><w:p><w:r><w:t>Existing header</w:t></w:r></w:p></w:hdr>"#,
            )
            .unwrap();
    }
    archive.start_file("custom/opaque.bin", options).unwrap();
    archive.write_all(b"\0opaque\xff").unwrap();
    archive.finish().unwrap();
    path
}

fn write_docx_with_document_rels(
    dir: &std::path::Path,
    document_xml: &str,
    relationships_xml: &str,
) -> PathBuf {
    let path = dir.join("document-rels.docx");
    let file = File::create(&path).expect("DOCX package is writable");
    let mut archive = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();
    for (name, contents) in [
        (
            "[Content_Types].xml",
            "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\" />",
        ),
        ("_rels/.rels", "<Relationships />"),
        ("word/document.xml", document_xml),
        ("word/_rels/document.xml.rels", relationships_xml),
        (
            "word/styles.xml",
            "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" />",
        ),
    ] {
        archive.start_file(name, options).unwrap();
        archive.write_all(contents.as_bytes()).unwrap();
    }
    archive.finish().unwrap();
    path
}

#[path = "docx_helpers/cli_contract.rs"]
mod cli_contract;
#[path = "docx_helpers/comments.rs"]
mod comments;
#[path = "docx_helpers/content_controls.rs"]
mod content_controls;
#[path = "docx_helpers/content_edit.rs"]
mod content_edit;
#[path = "docx_helpers/fields.rs"]
mod fields;
#[path = "docx_helpers/merge.rs"]
mod merge;
#[path = "docx_helpers/navigation.rs"]
mod navigation;
#[path = "docx_helpers/privacy_and_protection.rs"]
mod privacy_and_protection;
#[path = "docx_helpers/redaction.rs"]
mod redaction;
#[path = "docx_helpers/review_markup.rs"]
mod review_markup;
#[path = "docx_helpers/styles_and_accessibility.rs"]
mod styles_and_accessibility;
#[path = "docx_helpers/tables.rs"]
mod tables;
#[path = "docx_helpers/templates.rs"]
mod templates;
#[path = "docx_helpers/text_replace.rs"]
mod text_replace;
#[path = "docx_helpers/tracked_changes.rs"]
mod tracked_changes;
#[path = "docx_helpers/watermark.rs"]
mod watermark;
