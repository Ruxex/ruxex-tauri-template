mod docx;
mod pptx;

use serde_json::{Value, json};
use std::fs;
use std::io::Read;

pub use crate::ooxml::{blocks, elements, text_values};
use crate::{ArtifactError, cli};

pub fn run_ooxml(format: &str, args: &[String]) -> Result<Value, ArtifactError> {
    let Some(operation) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("a {format} operation is required"),
        ));
    };
    let flags = cli::parse_flags(&args[1..])?;
    for (flag, _) in &flags {
        if !matches!(flag.as_str(), "input" | "--json") {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    match operation {
        "read" => read_ooxml(format, cli::required_flag(&flags, "input")?),
        "validate" => inspect_ooxml(format, cli::required_flag(&flags, "input")?),
        "create" => Err(ArtifactError::new(
            "unsupported_operation",
            format!("{format} creation is available through `ruxex-artifacts run`"),
        )),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown {format} operation: {operation}"),
        )),
    }
}

pub fn inspect_ooxml(format: &str, input_path: &str) -> Result<Value, ArtifactError> {
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file).map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to open {input_path} as a ZIP package: {error}"),
        )
    })?;
    let parts = (0..archive.len())
        .filter_map(|index| {
            archive
                .by_index(index)
                .ok()
                .map(|entry| entry.name().to_owned())
        })
        .collect::<Vec<_>>();
    let required = match format {
        "docx" => vec![
            "[Content_Types].xml",
            "_rels/.rels",
            "word/document.xml",
            "word/_rels/document.xml.rels",
            "word/styles.xml",
        ],
        "pptx" => vec![
            "[Content_Types].xml",
            "_rels/.rels",
            "ppt/presentation.xml",
            "ppt/_rels/presentation.xml.rels",
            "ppt/slides/slide1.xml",
        ],
        _ => {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unsupported OOXML format: {format}"),
            ));
        }
    };
    let missing = required
        .into_iter()
        .filter(|required_part| !parts.iter().any(|part| part == required_part))
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            format!(
                "{format} package is missing required parts: {}",
                missing.join(", ")
            ),
        ));
    }
    Ok(json!({
        "ok": true,
        "valid": true,
        "format": format,
        "parts": parts,
    }))
}

pub fn read_ooxml(format: &str, input_path: &str) -> Result<Value, ArtifactError> {
    let validation = inspect_ooxml(format, input_path)?;
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file).map_err(|error| {
        ArtifactError::new(
            "ooxml_read_error",
            format!("failed to open {input_path} as a ZIP package: {error}"),
        )
    })?;
    match format {
        "docx" => docx::read_docx(&mut archive, format, &validation),
        _ => pptx::read_pptx(&mut archive, format, &validation),
    }
}

fn read_ooxml_part<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    name: &str,
) -> Result<String, ArtifactError> {
    let entry = archive
        .by_name(name)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut xml = String::new();
    entry
        .take(2 * 1024 * 1024 + 1)
        .read_to_string(&mut xml)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if xml.len() > 2 * 1024 * 1024 {
        return Err(ArtifactError::new(
            "ooxml_read_error",
            format!("{name} exceeds the 2 MiB XML limit"),
        ));
    }
    Ok(xml)
}

fn read_ooxml_binary_part<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    name: &str,
) -> Result<Vec<u8>, ArtifactError> {
    const MAX_MEDIA_BYTES: u64 = 16 * 1024 * 1024;
    let entry = archive
        .by_name(name)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if entry.size() > MAX_MEDIA_BYTES {
        return Err(ArtifactError::new(
            "ooxml_read_error",
            format!("{name} exceeds the 16 MiB media limit"),
        ));
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .take(MAX_MEDIA_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    if bytes.len() as u64 > MAX_MEDIA_BYTES {
        return Err(ArtifactError::new(
            "ooxml_read_error",
            format!("{name} exceeds the 16 MiB media limit"),
        ));
    }
    Ok(bytes)
}
