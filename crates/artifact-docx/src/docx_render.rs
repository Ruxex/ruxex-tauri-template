use super::*;
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;

struct TemporaryDirectory(PathBuf);

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temporary_directory(label: &str) -> Result<TemporaryDirectory, ArtifactError> {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let path =
        std::env::temp_dir().join(format!("ruxex-docx-{label}-{}-{nonce}", std::process::id()));
    fs::create_dir(&path).map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    Ok(TemporaryDirectory(path))
}

pub(super) fn render_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output-dir" | "dpi" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output_dir = cli::required_flag(&flags, "output-dir")?;
    let dpi = flags
        .iter()
        .find(|(flag, _)| flag == "dpi")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or("150")
        .parse::<u32>()
        .ok()
        .filter(|dpi| (72..=600).contains(dpi))
        .ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "--dpi must be between 72 and 600")
        })?;
    let pages = render(input, output_dir, dpi)?;
    Ok(json!({ "ok": true, "pages": pages, "dpi": dpi, "renderer": "BetterOffice" }))
}

pub(super) fn compare_command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "before" | "after" | "output-dir" | "dpi" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let before = cli::required_flag(&flags, "before")?;
    let after = cli::required_flag(&flags, "after")?;
    let output_dir = cli::required_flag(&flags, "output-dir")?;
    let dpi = flags
        .iter()
        .find(|(flag, _)| flag == "dpi")
        .and_then(|(_, value)| value.as_deref())
        .unwrap_or("120")
        .parse::<u32>()
        .ok()
        .filter(|dpi| (72..=600).contains(dpi))
        .ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "--dpi must be between 72 and 600")
        })?;
    compare(&before, &after, &output_dir, dpi)
}

fn compare(
    before_path: &str,
    after_path: &str,
    output_dir: &str,
    dpi: u32,
) -> Result<Value, ArtifactError> {
    compare_with_betteroffice(before_path, after_path, output_dir, dpi)
}

fn compare_with_betteroffice(
    before_path: &str,
    after_path: &str,
    output_dir: &str,
    dpi: u32,
) -> Result<Value, ArtifactError> {
    let before = valid_docx_path(before_path)?;
    let after = valid_docx_path(after_path)?;
    let output = Path::new(output_dir)
        .canonicalize()
        .or_else(|_| {
            fs::create_dir_all(output_dir)?;
            Path::new(output_dir).canonicalize()
        })
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    if fs::read_dir(&output)
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?
        .next()
        .is_some()
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "output directory must be empty",
        ));
    }
    let temp = temporary_directory("compare")?;
    let staged = temp.0.join("results");
    fs::create_dir(&staged).map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    let before_pages = render(
        before.to_string_lossy().as_ref(),
        temp.0.join("before").to_string_lossy().as_ref(),
        dpi,
    )?;
    let after_pages = render(
        after.to_string_lossy().as_ref(),
        temp.0.join("after").to_string_lossy().as_ref(),
        dpi,
    )?;
    let old_lines = paragraph_text_lines(&before)?;
    let new_lines = paragraph_text_lines(&after)?;
    let text_diff = similar::TextDiff::from_lines(
        &old_lines
            .iter()
            .map(|line| format!("{line}\n"))
            .collect::<String>(),
        &new_lines
            .iter()
            .map(|line| format!("{line}\n"))
            .collect::<String>(),
    )
    .unified_diff()
    .header(
        before
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("before.docx"),
        after
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("after.docx"),
    )
    .to_string();
    let text_diff = if text_diff.is_empty() || text_diff.ends_with('\n') {
        text_diff
    } else {
        format!("{text_diff}\n")
    };
    fs::write(staged.join("text.diff"), text_diff)
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;

    let mut page_comparison = Vec::new();
    for index in 0..before_pages.len().max(after_pages.len()) {
        let has_before = index < before_pages.len();
        let has_after = index < after_pages.len();
        let mut entry = serde_json::Map::new();
        entry.insert("page".to_owned(), json!(index + 1));
        entry.insert("before".to_owned(), json!(has_before));
        entry.insert("after".to_owned(), json!(has_after));
        if has_before && has_after {
            let old = image::open(&before_pages[index])
                .map_err(|error| ArtifactError::new("image_read_error", error.to_string()))?
                .to_rgb8();
            let new = image::open(&after_pages[index])
                .map_err(|error| ArtifactError::new("image_read_error", error.to_string()))?
                .to_rgb8();
            let width = old.width().max(new.width());
            let height = old.height().max(new.height());
            let mut difference = image::RgbImage::new(width, height);
            let mut sum = 0u64;
            for y in 0..height {
                for x in 0..width {
                    let old_pixel = old
                        .get_pixel_checked(x, y)
                        .copied()
                        .unwrap_or(image::Rgb([255, 255, 255]));
                    let new_pixel = new
                        .get_pixel_checked(x, y)
                        .copied()
                        .unwrap_or(image::Rgb([255, 255, 255]));
                    let channels = [
                        old_pixel[0].abs_diff(new_pixel[0]),
                        old_pixel[1].abs_diff(new_pixel[1]),
                        old_pixel[2].abs_diff(new_pixel[2]),
                    ];
                    sum += u64::from(channels[0]) + u64::from(channels[1]) + u64::from(channels[2]);
                    difference.put_pixel(x, y, image::Rgb(channels));
                }
            }
            let mean = sum as f64 / (width as f64 * height as f64 * 3.0);
            let diff_name = format!("page-{:03}-diff.png", index + 1);
            difference
                .save(staged.join(&diff_name))
                .map_err(|error| ArtifactError::new("image_write_error", error.to_string()))?;
            entry.insert(
                "meanAbsoluteDifference".to_owned(),
                json!((mean * 1000.0).round() / 1000.0),
            );
            entry.insert("diffImage".to_owned(), json!(output.join(diff_name)));
        }
        page_comparison.push(Value::Object(entry));
    }
    for (label, pages) in [("before", &before_pages), ("after", &after_pages)] {
        for (index, page) in pages.iter().enumerate() {
            let name = format!("{label}-page-{:03}.png", index + 1);
            fs::copy(page, staged.join(name))
                .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
        }
    }
    let report = json!({
        "ok": true,
        "before": before,
        "after": after,
        "pageCounts": { "before": before_pages.len(), "after": after_pages.len() },
        "textChanged": old_lines != new_lines,
        "textDiff": output.join("text.diff"),
        "pageComparison": page_comparison,
        "imageDiffAvailable": true
    });
    let mut report_bytes = serde_json::to_vec_pretty(&report)
        .map_err(|error| ArtifactError::new("json_write_error", error.to_string()))?;
    report_bytes.push(b'\n');
    fs::write(staged.join("comparison.json"), report_bytes)
        .map_err(|error| ArtifactError::new("json_write_error", error.to_string()))?;
    let mut copied = Vec::new();
    let copy_result = (|| {
        for entry in fs::read_dir(&staged)
            .map_err(|error| ArtifactError::new("io_error", error.to_string()))?
        {
            let entry = entry.map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
            let target = output.join(entry.file_name());
            fs::copy(entry.path(), &target)
                .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
            copied.push(target);
        }
        Ok(())
    })();
    if copy_result.is_err() {
        for path in copied {
            let _ = fs::remove_file(path);
        }
    }
    copy_result?;
    Ok(report)
}

fn valid_docx_path(input: &str) -> Result<PathBuf, ArtifactError> {
    let path = Path::new(input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
    if !path.is_file()
        || !path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "both inputs must be regular .docx files",
        ));
    }
    Ok(path)
}

fn paragraph_text_lines(path: &Path) -> Result<Vec<String>, ArtifactError> {
    let file = File::open(path)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let document = super::read_docx_part(&mut archive, "word/document.xml")?;
    super::ordered_docx_blocks(&document, "w:p")
        .iter()
        .map(|(_, paragraph)| super::docx_paragraph_text(paragraph))
        .collect()
}

fn render(input_path: &str, output_dir: &str, dpi: u32) -> Result<Vec<PathBuf>, ArtifactError> {
    let source = Path::new(input_path)
        .canonicalize()
        .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
    if !source.is_file()
        || !source.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("docx") || extension.eq_ignore_ascii_case("docm")
        })
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "input must be a regular .docx or .docm file",
        ));
    }
    let destination = Path::new(output_dir)
        .canonicalize()
        .or_else(|_| {
            fs::create_dir_all(output_dir)?;
            Path::new(output_dir).canonicalize()
        })
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    let stem = source
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("document");
    let output_pages = (1..=10_000)
        .map(|number| destination.join(format!("{stem}-{number}.png")))
        .collect::<Vec<_>>();
    if output_pages.iter().any(|page| page.exists()) {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "one or more page images already exist in the output directory",
        ));
    }
    let temp = temporary_directory("render")?;
    let render_source = normalized_docx_copy(&source, &temp.0)?;
    let bytes = fs::read(&render_source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let document = betteroffice_docx::Document::open(&bytes).map_err(|error| {
        ArtifactError::new(
            "render_failed",
            format!("BetterOffice could not open the DOCX: {error}"),
        )
    })?;
    let options = betteroffice_docx::RenderOptions {
        scale: dpi as f32 / 96.0,
    };
    let mut staged = Vec::new();
    for page in 0..10_000 {
        match document.render_png(betteroffice_docx::PngTarget { page }, &options) {
            Ok(rendered) => {
                let path = temp.0.join(format!("{stem}-{}.png", page + 1));
                fs::write(&path, rendered.bytes)
                    .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
                staged.push(path);
            }
            Err(betteroffice_docx::Error::Render(message))
                if message == format!("page ordinal {page} is out of range") =>
            {
                break;
            }
            Err(error) => {
                return Err(ArtifactError::new(
                    "render_failed",
                    format!("BetterOffice could not render page {}: {error}", page + 1),
                ));
            }
        }
    }
    if staged.is_empty() {
        return Err(ArtifactError::new(
            "render_failed",
            "BetterOffice rendered no document pages",
        ));
    }
    if staged.len() == 10_000 {
        return Err(ArtifactError::new(
            "render_failed",
            "document exceeded the 10,000 page rendering limit",
        ));
    }
    let mut copied = Vec::new();
    for (source_page, target_page) in staged.iter().zip(&output_pages) {
        if let Err(error) = fs::copy(source_page, target_page) {
            for path in copied {
                let _ = fs::remove_file(path);
            }
            return Err(ArtifactError::new("io_error", error.to_string()));
        }
        copied.push(target_page.clone());
    }
    Ok(copied)
}

fn normalized_docx_copy(source: &Path, temporary: &Path) -> Result<PathBuf, ArtifactError> {
    let file = File::open(source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive.file_names().map(str::to_owned).collect::<Vec<_>>();
    let repaired = names
        .iter()
        .map(|name| name.replace('\\', "/"))
        .collect::<Vec<_>>();
    let unique = repaired.iter().collect::<BTreeSet<_>>();
    if unique.len() != repaired.len() {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "DOCX ZIP member names collide after path separator repair",
        ));
    }
    if repaired == names {
        return Ok(source.to_owned());
    }
    let repaired_path = temporary.join(source.file_name().unwrap_or_default());
    let output = File::create(&repaired_path)
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    let mut writer = ZipWriter::new(output);
    for (name, repaired_name) in names.iter().zip(&repaired) {
        let mut data = Vec::new();
        archive
            .by_name(name)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?
            .read_to_end(&mut data)
            .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
        writer
            .start_file(repaired_name, SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
        writer
            .write_all(&data)
            .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("io_error", error.to_string()))?;
    Ok(repaired_path)
}

#[cfg(test)]
mod tests {
    use super::{compare_with_betteroffice, normalized_docx_copy, render, temporary_directory};
    use std::fs::{self, File};
    use std::io::Write;
    use zip::ZipWriter;

    fn write_docx(path: &std::path::Path, text: &str) {
        let xml = format!(
            r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>"#
        );
        let mut archive = ZipWriter::new(File::create(path).unwrap());
        for (name, value) in [
            (
                "[Content_Types].xml",
                r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="document" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
            ),
            ("word/document.xml", &xml),
        ] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(value.as_bytes()).unwrap();
        }
        archive.finish().unwrap();
    }

    #[test]
    fn rendering_uses_betteroffice_and_writes_png_pages_without_native_office_tools() {
        let temporary = temporary_directory("betteroffice-render-test").unwrap();
        let source = temporary.0.join("report.docx");
        write_docx(&source, "日本の四季");
        let output = temporary.0.join("output");
        let pages = render(source.to_str().unwrap(), output.to_str().unwrap(), 120).unwrap();
        assert_eq!(pages.len(), 1);
        let bytes = fs::read(&pages[0]).unwrap();
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(
            render(source.to_str().unwrap(), output.to_str().unwrap(), 120)
                .unwrap_err()
                .code,
            "invalid_arguments"
        );
    }

    #[test]
    fn comparison_writes_text_diff_and_betteroffice_pixel_images() {
        let temporary = temporary_directory("betteroffice-compare-test").unwrap();
        let before = temporary.0.join("before.docx");
        let after = temporary.0.join("after.docx");
        write_docx(&before, "Old paragraph");
        write_docx(&after, "New paragraph");
        let output = temporary.0.join("comparison");
        let report = compare_with_betteroffice(
            before.to_str().unwrap(),
            after.to_str().unwrap(),
            output.to_str().unwrap(),
            120,
        )
        .unwrap();
        assert_eq!(report["textChanged"], true);
        assert_eq!(report["pageCounts"]["before"], 1);
        assert_eq!(report["pageCounts"]["after"], 1);
        assert_eq!(report["imageDiffAvailable"], true);
        assert!(output.join("text.diff").is_file());
        assert!(output.join("comparison.json").is_file());
        assert!(output.join("page-001-diff.png").is_file());
        assert!(output.join("before-page-001.png").is_file());
        assert!(output.join("after-page-001.png").is_file());
        let diff = fs::read_to_string(output.join("text.diff")).unwrap();
        assert!(diff.contains("-Old paragraph"));
        assert!(diff.contains("+New paragraph"));
    }

    #[test]
    fn docx_zip_member_separator_repair_is_temporary_and_rejects_collisions() {
        let temporary = temporary_directory("zip-repair-test").unwrap();
        let source = temporary.0.join("source.docx");
        let mut archive = ZipWriter::new(File::create(&source).unwrap());
        archive
            .start_file(
                "word\\document.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        archive.write_all(b"<document/>").unwrap();
        archive.finish().unwrap();
        let work = temporary.0.join("work");
        fs::create_dir(&work).unwrap();
        let repaired = normalized_docx_copy(&source, &work).unwrap();
        assert_ne!(repaired, source);
        let mut reopened = zip::ZipArchive::new(File::open(repaired).unwrap()).unwrap();
        assert!(reopened.by_name("word/document.xml").is_ok());

        let collision = temporary.0.join("collision.docx");
        let mut archive = ZipWriter::new(File::create(&collision).unwrap());
        for name in ["word/document.xml", "word\\document.xml"] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(b"<document/>").unwrap();
        }
        archive.finish().unwrap();
        assert!(normalized_docx_copy(&collision, &work).is_err());
    }
}
