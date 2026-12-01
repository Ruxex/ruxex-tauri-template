use image::ImageEncoder;
use serde::Deserialize;
use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::Path;

use super::{ArtifactError, cli};
use crate::artifact_pdf::{PdfPageSpec, inspect_pdf_bytes};

const MAX_RENDERED_PAGE_BYTES: u64 = 24 * 1024 * 1024;
const MAX_RENDERED_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
const MAX_RENDERED_PAGE_PIXELS: u64 = MAX_RENDERED_PAGE_BYTES / 4;

#[derive(Debug, Deserialize)]
struct PdfInput {
    pages: Vec<PdfPageSpec>,
    #[serde(default)]
    allowed_roots: Vec<String>,
}

pub(super) fn run_pdf(args: &[String]) -> Result<Value, ArtifactError> {
    let Some(operation) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "a pdf operation is required",
        ));
    };
    let flags = cli::parse_flags(&args[1..])?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "output" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    match operation {
        "create" => create_pdf(
            cli::required_flag(&flags, "input")?,
            cli::required_flag(&flags, "output")?,
        ),
        "read" => read_pdf(cli::required_flag(&flags, "input")?),
        "validate" => validate_pdf(cli::required_flag(&flags, "input")?),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown pdf operation: {operation}"),
        )),
    }
}

pub(super) fn render_pdf(
    input_path: &str,
    output_dir: &str,
    dpi: u32,
) -> Result<Value, ArtifactError> {
    if !(36..=600).contains(&dpi) {
        return Err(ArtifactError::new(
            "invalid_render_options",
            "PDF render DPI must be an integer between 36 and 600",
        ));
    }
    let input = fs::read(input_path).map_err(|error| {
        ArtifactError::new(
            "pdf_read_error",
            format!("failed to read PDF {input_path}: {error}"),
        )
    })?;
    if input.len() > 16 * 1024 * 1024 {
        return Err(ArtifactError::new(
            "pdf_size_limit",
            "PDF exceeds the 16 MiB limit",
        ));
    }
    if !input.starts_with(b"%PDF-") {
        return Err(ArtifactError::new("invalid_pdf", "input is not a PDF file"));
    }
    let pdf = hayro::hayro_syntax::Pdf::new(input).map_err(|error| {
        ArtifactError::new(
            "pdf_render_error",
            format!("Hayro could not read the PDF: {error:?}"),
        )
    })?;
    let pages = pdf.pages().iter().collect::<Vec<_>>();
    if pages.is_empty() {
        return Err(ArtifactError::new(
            "invalid_pdf",
            "PDF must contain at least one page before rendering",
        ));
    }
    if pages.len() > 500 {
        return Err(ArtifactError::new(
            "render_output_limit",
            "PDF rendering is limited to 500 pages",
        ));
    }

    let destination = Path::new(output_dir);
    let entries = fs::read_dir(destination).map_err(|error| {
        ArtifactError::new(
            "invalid_render_options",
            format!("PDF render outputDir must be an existing directory: {error}"),
        )
    })?;
    if entries.into_iter().next().is_some() {
        return Err(ArtifactError::new(
            "output_exists",
            "PDF render outputDir must be empty",
        ));
    }

    let scale = dpi as f32 / 72.0;
    let mut total_pixels = 0_u64;
    for page in &pages {
        let (width, height) = page.render_dimensions();
        let pixels = (width as f64 * scale as f64).ceil() as u64
            * (height as f64 * scale as f64).ceil() as u64;
        if pixels == 0 || pixels > MAX_RENDERED_PAGE_PIXELS {
            return Err(ArtifactError::new(
                "render_output_limit",
                "rendered PDF page would exceed the 24 MiB image limit",
            ));
        }
        total_pixels = total_pixels.saturating_add(pixels);
    }
    if total_pixels.saturating_mul(4) > MAX_RENDERED_TOTAL_BYTES {
        return Err(ArtifactError::new(
            "render_output_limit",
            "rendered PDF pages would exceed the 128 MiB total image limit",
        ));
    }

    let cache = hayro::RenderCache::new();
    let interpreter_settings = hayro::hayro_interpret::InterpreterSettings::default();
    let render_settings = hayro::RenderSettings::default();
    let pixmap_settings = hayro::PixmapSettings {
        x_scale: scale,
        y_scale: scale,
        bg_color: hayro::vello_cpu::color::palette::css::WHITE,
    };
    let mut paths = Vec::with_capacity(pages.len());
    let mut total_bytes = 0_u64;
    let result = (|| {
        for (index, page) in pages.iter().enumerate() {
            let pixmap = hayro::render(
                page,
                &cache,
                &interpreter_settings,
                &render_settings,
                &pixmap_settings,
            );
            let path = destination.join(format!("page-{}.png", index + 1));
            paths.push(path.to_string_lossy().into_owned());
            let mut file = fs::File::create(&path).map_err(|error| {
                ArtifactError::new("pdf_write_error", format!("could not create PNG: {error}"))
            })?;
            image::codecs::png::PngEncoder::new(&mut file)
                .write_image(
                    pixmap.data_as_u8_slice(),
                    pixmap.width() as u32,
                    pixmap.height() as u32,
                    image::ExtendedColorType::Rgba8,
                )
                .map_err(|error| {
                    ArtifactError::new("pdf_write_error", format!("could not encode PNG: {error}"))
                })?;
            file.flush().map_err(|error| {
                ArtifactError::new("pdf_write_error", format!("could not write PNG: {error}"))
            })?;
            let bytes = fs::metadata(&path)
                .map_err(|error| ArtifactError::new("pdf_write_error", error.to_string()))?
                .len();
            if bytes == 0 || bytes > MAX_RENDERED_PAGE_BYTES {
                return Err(ArtifactError::new(
                    "render_output_limit",
                    "rendered PDF page image is empty or exceeds 24 MiB",
                ));
            }
            total_bytes += bytes;
            if total_bytes > MAX_RENDERED_TOTAL_BYTES {
                return Err(ArtifactError::new(
                    "render_output_limit",
                    "rendered PDF pages exceed the 128 MiB total image limit",
                ));
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        for path in &paths {
            let _ = fs::remove_file(path);
        }
        return Err(error);
    }
    Ok(
        json!({"ok": true, "pages": paths, "dpi": dpi, "outputDir": destination, "bytes": total_bytes}),
    )
}

pub(super) fn create_pdf(input_path: &str, output_path: &str) -> Result<Value, ArtifactError> {
    let input = fs::read_to_string(input_path).map_err(|error| {
        ArtifactError::new(
            "pdf_read_error",
            format!("failed to read PDF input JSON {input_path}: {error}"),
        )
    })?;
    let input: PdfInput = serde_json::from_str(&input)
        .map_err(|error| ArtifactError::new("invalid_json", error.to_string()))?;
    let allowed_roots = if input.allowed_roots.is_empty() {
        vec![
            Path::new(input_path)
                .parent()
                .unwrap_or_else(|| Path::new("."))
                .canonicalize()
                .map_err(|error| {
                    ArtifactError::new(
                        "pdf_create_error",
                        format!("failed to resolve PDF asset root: {error}"),
                    )
                })?,
        ]
    } else {
        input
            .allowed_roots
            .iter()
            .map(|root| {
                Path::new(root).canonicalize().map_err(|error| {
                    ArtifactError::new(
                        "pdf_create_error",
                        format!("failed to resolve PDF asset root {root}: {error}"),
                    )
                })
            })
            .collect::<Result<Vec<_>, _>>()?
    };
    let bytes = crate::artifact_pdf::create_pdf_bytes_with_roots(&input.pages, &allowed_roots)
        .map_err(|error| ArtifactError::new("pdf_create_error", error))?;
    fs::write(output_path, &bytes).map_err(|error| {
        ArtifactError::new(
            "pdf_write_error",
            format!("failed to write PDF {output_path}: {error}"),
        )
    })?;
    Ok(json!({
        "ok": true,
        "format": "pdf",
        "output": output_path,
        "pages": input.pages.len(),
        "bytes": bytes.len(),
    }))
}

pub(super) fn read_pdf(input_path: &str) -> Result<Value, ArtifactError> {
    let bytes = read_pdf_file(input_path)?;
    let inspection =
        inspect_pdf_bytes(&bytes).map_err(|error| ArtifactError::new("invalid_pdf", error))?;
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": "pdf",
        "pages": inspection.page_count,
        "text": inspection.text,
    }))
}

pub(super) fn validate_pdf(input_path: &str) -> Result<Value, ArtifactError> {
    let bytes = read_pdf_file(input_path)?;
    let inspection =
        inspect_pdf_bytes(&bytes).map_err(|error| ArtifactError::new("invalid_pdf", error))?;
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": "pdf",
        "pages": inspection.page_count,
        "bytes": bytes.len(),
    }))
}

fn read_pdf_file(input_path: &str) -> Result<Vec<u8>, ArtifactError> {
    fs::read(input_path).map_err(|error| {
        ArtifactError::new(
            "pdf_read_error",
            format!("failed to read PDF {input_path}: {error}"),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::{create_pdf, read_pdf, run_pdf, validate_pdf};
    use serde_json::json;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir() -> std::path::PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("ruxex-pdf-unit-{suffix}"));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn pdf_dispatch_rejects_missing_unknown_and_incomplete_arguments() {
        assert!(
            run_pdf(&[])
                .unwrap_err()
                .to_string()
                .contains("operation is required")
        );
        assert!(
            run_pdf(&["other".into()])
                .unwrap_err()
                .to_string()
                .contains("unknown pdf operation")
        );
        assert!(run_pdf(&["read".into()]).is_err());
        assert!(run_pdf(&["validate".into(), "--unsupported".into(), "x".into()]).is_err());
    }

    #[test]
    fn pdf_create_read_validate_and_invalid_inputs_are_reported() {
        let directory = temp_dir();
        let input = directory.join("input.json");
        let output = directory.join("report.pdf");
        fs::write(
            &input,
            serde_json::to_vec(&json!({
                "pages":[{"width":595,"height":842,"blocks":[{"text":"PDF coverage","x":48,"y":780,"size":18}] }]
            }))
            .unwrap(),
        )
        .unwrap();

        let created = create_pdf(input.to_str().unwrap(), output.to_str().unwrap()).unwrap();
        assert_eq!(created["pages"], 1);
        assert_eq!(
            read_pdf(output.to_str().unwrap()).unwrap()["text"][0],
            "PDF coverage"
        );
        assert_eq!(
            validate_pdf(output.to_str().unwrap()).unwrap()["valid"],
            true
        );

        fs::write(&input, b"not JSON").unwrap();
        assert!(
            create_pdf(input.to_str().unwrap(), output.to_str().unwrap())
                .unwrap_err()
                .to_string()
                .contains("invalid_json")
        );
        fs::write(
            &input,
            br#"{"pages":[],"allowed_roots":["/path/not/here"]}"#,
        )
        .unwrap();
        assert!(
            create_pdf(input.to_str().unwrap(), output.to_str().unwrap())
                .unwrap_err()
                .to_string()
                .contains("pdf_create_error")
        );

        fs::write(&output, b"not a PDF").unwrap();
        assert!(
            read_pdf(output.to_str().unwrap())
                .unwrap_err()
                .to_string()
                .contains("invalid_pdf")
        );
        assert!(
            validate_pdf(output.to_str().unwrap())
                .unwrap_err()
                .to_string()
                .contains("invalid_pdf")
        );
        assert!(read_pdf(directory.join("missing.pdf").to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(directory);
    }
}
