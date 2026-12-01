use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use calamine::{Data, Reader, Xlsx, open_workbook};
use serde::Serialize;

use crate::desktop::ruxex_home;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::platform;
use ruxex_artifact_engine::artifact_model::{
    ArtifactDocument, ArtifactElement, ArtifactPreviewPage, ArtifactSection,
};
use ruxex_artifact_engine::artifact_pdf::preview_pdf_bytes;
use ruxex_artifact_engine::ooxml;

mod renderer;

#[cfg(test)]
use renderer::escape_xml;
use renderer::{render_svg, svg_data_url, svg_dimensions};

const PREVIEW_MAX_BYTES: u64 = 16 * 1024 * 1024;
const PREVIEW_MAX_XML_BYTES: u64 = 2 * 1024 * 1024;
const PREVIEW_MAX_SHEETS: usize = 4;
const PREVIEW_MAX_ROWS: usize = 60;
const PREVIEW_MAX_COLUMNS: usize = 16;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ArtifactPreview {
    mime_type: &'static str,
    data_url: String,
    format: String,
    sheets: usize,
    rows: usize,
    columns: usize,
    byte_size: u64,
    pages: Vec<ArtifactPreviewPage>,
    diagnostics: Vec<String>,
}

#[derive(Debug)]
pub(crate) struct PreviewSheet {
    name: String,
    cells: Vec<Vec<String>>,
    annotations: Vec<String>,
}

#[tauri::command]
pub(crate) async fn preview_artifact(path: String) -> CommandResult<ArtifactPreview> {
    tauri::async_runtime::spawn_blocking(move || preview_artifact_sync(path))
        .await
        .map_err(|error| artifact_worker_error("preview artifact", error))?
}

fn preview_artifact_sync(path: String) -> CommandResult<ArtifactPreview> {
    let requested = PathBuf::from(&path);
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let workspace = std::env::current_dir().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to resolve workspace root: {error}"),
        )
    })?;
    let canonical = validate_preview_path(&requested, &[home.as_path(), workspace.as_path()])
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    let format = preview_format(&canonical)
        .expect("preview path validation guarantees a supported extension")
        .to_string();
    let byte_size = fs::metadata(&canonical)
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("artifact preview file metadata cannot be read: {error}"),
            )
        })?
        .len();
    let sheets = read_preview_sections(&canonical)
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    let document = document_from_preview_sections(&format, byte_size, &sheets);
    let pages = sheets
        .iter()
        .map(|sheet| {
            let svg = render_svg(std::slice::from_ref(sheet));
            let (width, height) = svg_dimensions(std::slice::from_ref(sheet));
            ArtifactPreviewPage {
                label: sheet.name.clone(),
                data_url: svg_data_url(&svg),
                width,
                height,
                diagnostics: Vec::new(),
            }
        })
        .collect::<Vec<_>>();
    let first_page = pages.first().ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "artifact preview contains no pages",
        )
    })?;
    let rows = sheets.iter().map(|sheet| sheet.cells.len()).sum();
    let columns = sheets
        .iter()
        .map(|sheet| sheet.cells.iter().map(Vec::len).max().unwrap_or(0))
        .max()
        .unwrap_or(0);
    Ok(ArtifactPreview {
        mime_type: "image/svg+xml",
        data_url: first_page.data_url.clone(),
        format,
        sheets: sheets.len(),
        rows,
        columns,
        byte_size,
        pages,
        diagnostics: document
            .diagnostics
            .iter()
            .map(|diagnostic| format!("{}: {}", diagnostic.code, diagnostic.message))
            .collect(),
    })
}

#[tauri::command]
pub(crate) async fn open_artifact(path: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || open_artifact_sync(path))
        .await
        .map_err(|error| artifact_worker_error("open artifact", error))?
}

fn open_artifact_sync(path: String) -> CommandResult<()> {
    let canonical = validated_artifact_path(&path)?;
    tauri_plugin_opener::open_path(canonical, None::<&str>).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to open artifact: {error}"),
        )
    })
}

#[tauri::command]
pub(crate) async fn save_artifact(path: String, destination: String) -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(move || save_artifact_sync(path, destination))
        .await
        .map_err(|error| artifact_worker_error("save artifact", error))?
}

fn save_artifact_sync(path: String, destination: String) -> CommandResult<String> {
    let source = validated_artifact_path(&path)?;
    let destination = PathBuf::from(&destination);
    if !destination.is_absolute() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "artifact destination must be absolute",
        ));
    }
    if preview_format(&destination) != preview_format(&source) {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "artifact destination must keep the source file extension",
        ));
    }
    if destination == source {
        return Ok(destination.to_string_lossy().into_owned());
    }
    if let Ok(metadata) = fs::symlink_metadata(&destination) {
        if metadata.file_type().is_symlink() || !metadata.file_type().is_file() {
            return Err(command_error(
                DesktopAppServerErrorKind::Initialization,
                "artifact destination must be a regular file",
            ));
        }
    }
    let parent = destination.parent().ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "artifact destination has no parent directory",
        )
    })?;
    let parent_metadata = fs::metadata(parent).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("artifact destination directory cannot be opened: {error}"),
        )
    })?;
    if !parent_metadata.is_dir() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "artifact destination parent must be a directory",
        ));
    }
    fs::copy(&source, &destination).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to save artifact: {error}"),
        )
    })?;
    Ok(destination.to_string_lossy().into_owned())
}

fn artifact_worker_error(
    operation: &str,
    error: impl std::fmt::Display,
) -> crate::error::DesktopAppServerError {
    command_error(
        DesktopAppServerErrorKind::Initialization,
        format!("failed to {operation}: {error}"),
    )
}

fn validated_artifact_path(path: &str) -> CommandResult<PathBuf> {
    let requested = PathBuf::from(path);
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let workspace = std::env::current_dir().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to resolve workspace root: {error}"),
        )
    })?;
    validate_preview_path(&requested, &[home.as_path(), workspace.as_path()])
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))
}

fn document_from_preview_sections(
    format: &str,
    byte_size: u64,
    sheets: &[PreviewSheet],
) -> ArtifactDocument {
    let sections = sheets
        .iter()
        .map(|sheet| {
            ArtifactSection::new(
                sheet.name.clone(),
                vec![ArtifactElement::Table {
                    rows: sheet.cells.clone(),
                }],
            )
        })
        .collect();
    ArtifactDocument::new(format, byte_size, sections, Vec::new())
}

fn validate_preview_path(requested: &Path, roots: &[&Path]) -> Result<PathBuf, String> {
    if !requested.is_absolute() {
        return Err("artifact preview path must be absolute".to_string());
    }
    if preview_format(requested).is_none() {
        return Err("only xlsx, docx, pptx, and pdf artifacts can be previewed".to_string());
    }
    let metadata = fs::symlink_metadata(requested)
        .map_err(|error| format!("artifact preview file cannot be opened: {error}"))?;
    if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
        return Err("artifact preview path must be a regular file".to_string());
    }
    if metadata.len() > PREVIEW_MAX_BYTES {
        return Err("artifact preview file exceeds the 16 MiB limit".to_string());
    }
    let canonical = requested
        .canonicalize()
        .map_err(|error| format!("artifact preview path cannot be resolved: {error}"))?;
    let canonical_roots = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect::<Vec<_>>();
    let root_refs = canonical_roots
        .iter()
        .map(PathBuf::as_path)
        .collect::<Vec<_>>();
    if !platform::is_path_under_any_root(&canonical, &root_refs) {
        return Err("artifact preview path is outside the Ruxex or workspace roots".to_string());
    }
    Ok(canonical)
}

fn preview_format(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?;
    match extension.to_ascii_lowercase().as_str() {
        "xlsx" => Some("xlsx"),
        "docx" => Some("docx"),
        "pptx" => Some("pptx"),
        "pdf" => Some("pdf"),
        _ => None,
    }
}

fn read_preview_sections(path: &Path) -> Result<Vec<PreviewSheet>, String> {
    match preview_format(path) {
        Some("xlsx") => read_xlsx_sections(path),
        Some("docx") => read_ooxml_sections(path, "docx"),
        Some("pptx") => read_ooxml_sections(path, "pptx"),
        Some("pdf") => read_pdf_sections(path),
        _ => Err("unsupported artifact preview format".to_string()),
    }
}

fn read_pdf_sections(path: &Path) -> Result<Vec<PreviewSheet>, String> {
    let bytes = fs::read(path).map_err(|error| format!("failed to read pdf artifact: {error}"))?;
    let document = preview_pdf_bytes(&bytes)?;
    let sections = document
        .sections
        .into_iter()
        .map(|section| PreviewSheet {
            name: section.label,
            cells: section
                .elements
                .into_iter()
                .flat_map(|element| match element {
                    ArtifactElement::Text { value } => vec![vec![value]],
                    ArtifactElement::Table { rows } => rows,
                    ArtifactElement::Unsupported { message, .. } => vec![vec![message]],
                    ArtifactElement::Shape { kind }
                    | ArtifactElement::Chart { kind }
                    | ArtifactElement::Image { asset_id: kind } => {
                        vec![vec![format!("{kind} (preview unavailable)")]]
                    }
                })
                .collect(),
            annotations: Vec::new(),
        })
        .collect::<Vec<_>>();
    if sections.is_empty() {
        return Err("pdf artifact contains no previewable pages".to_string());
    }
    Ok(sections)
}

fn read_xlsx_sections(path: &Path) -> Result<Vec<PreviewSheet>, String> {
    let mut workbook: Xlsx<_> =
        open_workbook(path).map_err(|error| format!("failed to read xlsx artifact: {error:?}"))?;
    let mut sheets = Vec::new();
    for name in workbook.sheet_names().into_iter().take(PREVIEW_MAX_SHEETS) {
        let range = workbook
            .worksheet_range(&name)
            .map_err(|error| format!("failed to read worksheet {name}: {error:?}"))?;
        let cells = range
            .rows()
            .take(PREVIEW_MAX_ROWS)
            .map(|row| {
                row.iter()
                    .take(PREVIEW_MAX_COLUMNS)
                    .map(display_cell)
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        sheets.push(PreviewSheet {
            name,
            cells,
            annotations: xlsx_sheet_annotations(path, sheets.len())?,
        });
    }
    if sheets.is_empty() {
        return Err("xlsx artifact contains no worksheets".to_string());
    }
    Ok(sheets)
}

fn xlsx_sheet_annotations(path: &Path, sheet_index: usize) -> Result<Vec<String>, String> {
    let file =
        fs::File::open(path).map_err(|error| format!("failed to open xlsx artifact: {error}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| format!("failed to read xlsx package: {error}"))?;
    let sheet_name = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let mut xml = String::new();
    archive
        .by_name(&sheet_name)
        .map_err(|error| format!("failed to read {sheet_name}: {error}"))?
        .take(PREVIEW_MAX_XML_BYTES + 1)
        .read_to_string(&mut xml)
        .map_err(|error| format!("failed to decode {sheet_name}: {error}"))?;
    if xml.len() as u64 > PREVIEW_MAX_XML_BYTES {
        return Err(format!("{sheet_name} exceeds the preview XML limit"));
    }

    let mut annotations = Vec::new();
    for reference in ooxml::attribute_values(&xml, "mergeCell", "ref") {
        annotations.push(format!("Merged: {reference}"));
    }
    for attributes in ooxml::elements(&xml, "col") {
        if let (Some(min), Some(max), Some(width)) = (
            attributes.get("min"),
            attributes.get("max"),
            attributes.get("width"),
        ) {
            annotations.push(format!(
                "Column width: {}-{} = {}",
                ooxml::column_label(min.parse().unwrap_or(1)),
                ooxml::column_label(max.parse().unwrap_or(1)),
                width
            ));
        }
    }
    for attributes in ooxml::elements(&xml, "c ") {
        if let (Some(cell), Some(style)) = (attributes.get("r"), attributes.get("s")) {
            annotations.push(format!("Styled cell: {cell} (style {style})"));
        }
    }

    let relationship_name = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
    let relationship_xml = archive
        .by_name(&relationship_name)
        .ok()
        .and_then(|mut entry| {
            let mut contents = String::new();
            entry.read_to_string(&mut contents).ok()?;
            Some(contents)
        });
    let mut drawing_target = None;
    if let Some(relationships) = relationship_xml.as_deref() {
        for attributes in ooxml::elements(relationships, "Relationship") {
            let target = attributes.get("Target").cloned().unwrap_or_default();
            if target.contains("table") {
                let table_path = ooxml::normalize_target(&target, "xl/worksheets");
                if let Ok(table_xml) = read_zip_text(&mut archive, &table_path) {
                    let name = ooxml::elements(&table_xml, "table")
                        .first()
                        .and_then(|attributes| attributes.get("name"))
                        .cloned()
                        .unwrap_or_else(|| "unnamed".to_string());
                    let range = ooxml::elements(&table_xml, "table")
                        .first()
                        .and_then(|attributes| attributes.get("ref"))
                        .cloned()
                        .unwrap_or_default();
                    annotations.push(format!("Table: {name} ({range})"));
                }
            } else if target.contains("drawing") {
                drawing_target = Some(ooxml::normalize_target(&target, "xl/worksheets"));
            }
        }
    }
    if let Some(drawing_path) = drawing_target {
        if let Ok(drawing_xml) = read_zip_text(&mut archive, &drawing_path) {
            let drawing_parent = Path::new(&drawing_path).parent().unwrap_or(Path::new("xl"));
            let drawing_file = Path::new(&drawing_path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("drawing1.xml");
            let drawing_rels = format!("{}/_rels/{}.rels", drawing_parent.display(), drawing_file);
            let chart_ids = ooxml::attribute_values(&drawing_xml, "chart", "id");
            let mut chart_count = 0;
            for chart_id in chart_ids {
                if let Ok(rels_xml) = read_zip_text(&mut archive, &drawing_rels) {
                    if let Some(target) = ooxml::elements(&rels_xml, "Relationship")
                        .into_iter()
                        .find_map(|attributes| {
                            (attributes.get("Id") == Some(&chart_id))
                                .then(|| attributes.get("Target").cloned())
                                .flatten()
                        })
                    {
                        let chart_path = ooxml::normalize_target(
                            &target,
                            &Path::new(&drawing_path)
                                .parent()
                                .unwrap_or(Path::new("xl"))
                                .to_string_lossy(),
                        );
                        if let Ok(chart_xml) = read_zip_text(&mut archive, &chart_path) {
                            let chart_type = ["barChart", "lineChart", "pieChart", "doughnutChart"]
                                .into_iter()
                                .find(|kind| chart_xml.contains(kind))
                                .unwrap_or("chart");
                            annotations.push(format!("Chart: {chart_type}"));
                            chart_count += 1;
                        }
                    }
                }
            }
            if chart_count == 0 && drawing_xml.contains("graphicFrame") {
                annotations.push("Chart: chart".to_string());
            }
        }
    }
    let mut media_count = 0;
    for index in 0..archive.len() {
        if archive
            .by_index(index)
            .ok()
            .is_some_and(|entry| entry.name().starts_with("xl/media/"))
        {
            media_count += 1;
        }
    }
    if media_count > 0 {
        annotations.push(format!("Images: {media_count}"));
    }
    annotations.truncate(32);
    Ok(annotations)
}

fn read_zip_text<R: std::io::Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    path: &str,
) -> Result<String, String> {
    let entry = archive
        .by_name(path)
        .map_err(|error| format!("missing package part {path}: {error}"))?;
    let mut contents = String::new();
    entry
        .take(PREVIEW_MAX_XML_BYTES + 1)
        .read_to_string(&mut contents)
        .map_err(|error| format!("failed to decode package part {path}: {error}"))?;
    if contents.len() as u64 > PREVIEW_MAX_XML_BYTES {
        return Err(format!("package part {path} exceeds the preview XML limit"));
    }
    Ok(contents)
}

fn read_ooxml_sections(path: &Path, format: &str) -> Result<Vec<PreviewSheet>, String> {
    let file = fs::File::open(path)
        .map_err(|error| format!("failed to open {format} artifact: {error}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| format!("failed to read {format} package: {error}"))?;
    let entries = if format == "docx" {
        vec!["word/document.xml".to_string()]
    } else {
        let mut entries = (0..archive.len())
            .filter_map(|index| {
                archive
                    .by_index(index)
                    .ok()
                    .map(|entry| entry.name().to_string())
            })
            .filter(|name| ooxml::slide_number(name).is_some())
            .collect::<Vec<_>>();
        entries.sort_by_key(|name| ooxml::slide_number(name).unwrap_or(usize::MAX));
        entries.truncate(PREVIEW_MAX_SHEETS);
        entries
    };
    if entries.is_empty() {
        return Err(format!(
            "{format} artifact contains no previewable text parts"
        ));
    }
    let tag = if format == "docx" { "w:t" } else { "a:t" };
    let mut sections = Vec::new();
    for (index, entry_name) in entries.iter().enumerate() {
        let entry = archive
            .by_name(entry_name)
            .map_err(|error| format!("failed to read {entry_name}: {error}"))?;
        let mut xml = String::new();
        entry
            .take(PREVIEW_MAX_XML_BYTES + 1)
            .read_to_string(&mut xml)
            .map_err(|error| format!("failed to decode {entry_name}: {error}"))?;
        if xml.len() as u64 > PREVIEW_MAX_XML_BYTES {
            return Err(format!("{entry_name} exceeds the preview text limit"));
        }
        let cells = if format == "docx" {
            docx_preview_rows(&xml)
        } else {
            let lines = ooxml::text_values(&xml, tag)
                .into_iter()
                .map(|line| truncate_text(&line, 80))
                .collect::<Vec<_>>();
            if lines.is_empty() {
                vec![vec!["(no text found)".to_string()]]
            } else {
                lines.into_iter().map(|line| vec![line]).collect()
            }
        };
        let annotations = ooxml_preview_annotations(format, &xml);
        sections.push(PreviewSheet {
            name: if format == "docx" {
                "Document".to_string()
            } else {
                format!("Slide {}", index + 1)
            },
            cells,
            annotations,
        });
    }
    Ok(sections)
}

fn docx_preview_rows(xml: &str) -> Vec<Vec<String>> {
    let mut tables = ordered_docx_blocks(xml, "w:tbl");
    let table_ranges = tables
        .iter()
        .map(|(start, block)| *start..*start + block.len())
        .collect::<Vec<_>>();
    let mut table_range_index = 0;
    let mut content = ordered_docx_blocks(xml, "w:p")
        .into_iter()
        .filter_map(|(offset, paragraph)| {
            while table_range_index < table_ranges.len()
                && offset >= table_ranges[table_range_index].end
            {
                table_range_index += 1;
            }
            if table_ranges
                .get(table_range_index)
                .is_some_and(|range| range.contains(&offset))
            {
                return None;
            }
            let text = ooxml::text_values(&paragraph, "w:t").join("");
            Some((offset, vec![vec![truncate_text(&text, 80)]]))
        })
        .collect::<Vec<_>>();
    for (offset, table) in tables.drain(..) {
        let rows = ooxml::blocks(&table, "w:tr")
            .into_iter()
            .map(|row| {
                ooxml::blocks(&row, "w:tc")
                    .into_iter()
                    .map(|cell| truncate_text(&ooxml::text_values(&cell, "w:t").join(""), 80))
                    .collect::<Vec<_>>()
            })
            .filter(|row| !row.is_empty())
            .collect::<Vec<_>>();
        if !rows.is_empty() {
            content.push((offset, rows));
        }
    }
    content.sort_by_key(|(offset, _)| *offset);
    let rows = content
        .into_iter()
        .flat_map(|(_, rows)| rows)
        .collect::<Vec<_>>();
    if rows.is_empty() {
        vec![vec!["(no text found)".to_string()]]
    } else {
        rows
    }
}

fn ordered_docx_blocks(xml: &str, tag: &str) -> Vec<(usize, String)> {
    let mut cursor = 0;
    ooxml::blocks(xml, tag)
        .into_iter()
        .filter_map(|block| {
            let offset = xml[cursor..].find(&block)? + cursor;
            cursor = offset + block.len();
            Some((offset, block))
        })
        .collect()
}

fn ooxml_preview_annotations(format: &str, xml: &str) -> Vec<String> {
    let mut annotations = Vec::new();
    if format == "docx" {
        annotations
            .push("Content preview: pagination and Word layout are not rendered".to_string());
        let tables = xml.matches("<w:tbl>").count();
        if tables > 0 {
            annotations.push(format!("Tables: {tables}"));
        }
        let styled_paragraphs = xml.matches("<w:pStyle").count();
        if styled_paragraphs > 0 {
            annotations.push(format!("Styled paragraphs: {styled_paragraphs}"));
        }
        if xml.contains("w:drawing") || xml.contains("a:blip") {
            annotations.push("Images: preview-only".to_string());
        }
        if xml.contains("w:hyperlink") || xml.contains("w:fldSimple") {
            annotations.push("Fields or links: preview-only".to_string());
        }
    } else {
        if xml.contains("a:tbl") {
            annotations.push("Tables: preview-only".to_string());
        }
        if xml.contains("c:chart") || xml.contains("p:graphicFrame") {
            annotations.push("Charts or shapes: preview-only".to_string());
        }
        if xml.contains("a:blip") {
            annotations.push("Images: preview-only".to_string());
        }
    }
    annotations
}

fn display_cell(value: &Data) -> String {
    truncate_text(&value.to_string(), 80)
}

fn truncate_text(value: &str, limit: usize) -> String {
    let mut chars = value.chars();
    let result = chars.by_ref().take(limit).collect::<String>();
    if chars.next().is_some() {
        format!("{result}…")
    } else {
        result
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::Write;
    use std::path::Path;

    use super::{
        PreviewSheet, escape_xml, ooxml_preview_annotations, preview_artifact_sync, preview_format,
        read_ooxml_sections, read_preview_sections, read_zip_text, render_svg, save_artifact_sync,
        truncate_text, validate_preview_path,
    };
    use ruxex_artifact_engine::artifact_pdf::{PdfPageSpec, PdfTextBlock, create_pdf_bytes};

    #[test]
    fn svg_escapes_sheet_and_cell_text() {
        let svg = render_svg(&[PreviewSheet {
            name: "<sheet>".to_string(),
            cells: vec![vec!["<&\"'".to_string()]],
            annotations: Vec::new(),
        }]);

        assert!(svg.contains("&lt;sheet&gt;"));
        assert!(svg.contains("&lt;&amp;&quot;&apos;"));
        assert!(!svg.contains("<sheet>"));
    }

    #[test]
    fn svg_is_bounded_for_large_sheets() {
        let cells = (0..100)
            .map(|row| (0..100).map(|column| format!("{row}:{column}")).collect())
            .collect();
        let svg = render_svg(&[PreviewSheet {
            name: "Large".to_string(),
            cells,
            annotations: Vec::new(),
        }]);

        assert!(svg.contains("Preview truncated"));
        assert!(svg.contains("width=\"2592\""));
    }

    #[test]
    fn preview_path_accepts_supported_office_formats_under_an_allowed_root() {
        let root = std::env::temp_dir().join(format!("ruxex-preview-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let xlsx = root.join("report.xlsx");
        let docx = root.join("report.docx");
        let pptx = root.join("report.pptx");
        let pdf = root.join("report.pdf");
        fs::write(&xlsx, b"not a real workbook").unwrap();
        fs::write(&docx, b"document").unwrap();
        fs::write(&pptx, b"presentation").unwrap();
        fs::write(&pdf, b"pdf").unwrap();

        assert!(validate_preview_path(&xlsx, &[root.as_path()]).is_ok());
        assert!(validate_preview_path(&docx, &[root.as_path()]).is_ok());
        assert!(validate_preview_path(&pptx, &[root.as_path()]).is_ok());
        assert!(validate_preview_path(&pdf, &[root.as_path()]).is_ok());
        assert!(validate_preview_path(&xlsx, &[Path::new("/home")]).is_err());
        assert!(validate_preview_path(Path::new("report.xlsx"), &[root.as_path()]).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn preview_path_rejects_oversized_files_and_non_regular_paths() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-boundaries-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let oversized = root.join("large.pdf");
        fs::write(
            &oversized,
            vec![b'x'; super::PREVIEW_MAX_BYTES as usize + 1],
        )
        .unwrap();

        let error = validate_preview_path(&oversized, &[root.as_path()]).unwrap_err();
        assert!(error.contains("16 MiB limit"));

        let directory = root.join("folder.pdf");
        fs::create_dir(&directory).unwrap();
        let error = validate_preview_path(&directory, &[root.as_path()]).unwrap_err();
        assert!(error.contains("regular file"));
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn preview_path_rejects_symbolic_links() {
        use std::os::unix::fs::symlink;

        let root =
            std::env::temp_dir().join(format!("ruxex-preview-symlink-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let target = root.join("target.pdf");
        let link = root.join("linked.pdf");
        fs::write(&target, b"pdf").unwrap();
        symlink(&target, &link).unwrap();

        let error = validate_preview_path(&link, &[root.as_path()]).unwrap_err();
        assert!(error.contains("regular file"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn preview_command_renders_an_allowed_document_and_save_enforces_destination_contract() {
        let workspace = std::env::current_dir().unwrap();
        let root = workspace.join(format!(
            ".ruxex-preview-command-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let source = root.join("report.docx");
        write_zip(
            &source,
            &[("word/document.xml", br#"<w:document><w:body><w:p><w:r><w:t>Quarterly plan</w:t></w:r></w:p></w:body></w:document>"#)],
        );

        let preview = preview_artifact_sync(source.to_string_lossy().into_owned()).unwrap();
        assert_eq!(preview.format, "docx");
        assert_eq!(preview.sheets, 1);
        assert_eq!(preview.rows, 1);
        assert_eq!(preview.columns, 1);
        assert_eq!(preview.pages[0].label, "Document");
        assert!(
            preview.pages[0]
                .data_url
                .contains("data:image/svg+xml;base64,")
        );
        assert_eq!(preview.data_url, preview.pages[0].data_url);

        assert!(
            save_artifact_sync(
                source.to_string_lossy().into_owned(),
                "relative.docx".to_string()
            )
            .is_err()
        );
        assert!(
            save_artifact_sync(
                source.to_string_lossy().into_owned(),
                root.join("report.pdf").to_string_lossy().into_owned()
            )
            .is_err()
        );
        assert_eq!(
            save_artifact_sync(
                source.to_string_lossy().into_owned(),
                source.to_string_lossy().into_owned()
            )
            .unwrap(),
            source.to_string_lossy()
        );

        let destination = root.join("copy.docx");
        save_artifact_sync(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
        )
        .unwrap();
        assert_eq!(fs::read(&destination).unwrap(), fs::read(&source).unwrap());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ooxml_preview_rejects_expanded_xml_over_the_limit() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-large-xml-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("large.docx");
        let oversized_xml = vec![b'x'; super::PREVIEW_MAX_XML_BYTES as usize + 1];
        write_zip(&path, &[("word/document.xml", oversized_xml.as_slice())]);

        let error = read_preview_sections(&path).unwrap_err();
        assert!(error.contains("preview text limit"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn extracts_docx_text_runs_without_executing_markup() {
        let root = std::env::temp_dir().join(format!("ruxex-preview-docx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("report.docx");
        write_zip(
            &path,
            &[(
                "word/document.xml",
                br#"<w:document><w:body><w:p><w:r><w:t>Budget &amp; Q4</w:t></w:r></w:p><w:p><w:r><w:t>&lt;safe&gt;</w:t></w:r></w:p></w:body></w:document>"#,
            )],
        );

        let sections = read_preview_sections(&path).unwrap();
        assert_eq!(sections[0].name, "Document");
        assert_eq!(sections[0].cells[0][0], "Budget & Q4");
        assert_eq!(sections[0].cells[1][0], "<safe>");
        let svg = render_svg(&sections);
        assert!(svg.contains("Budget &amp; Q4"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn extracts_each_pptx_slide_as_a_preview_section() {
        let root = std::env::temp_dir().join(format!("ruxex-preview-pptx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("report.pptx");
        write_zip(
            &path,
            &[
                (
                    "ppt/slides/slide1.xml",
                    br#"<p:sld><p:cSld><a:t>Quarterly Review</a:t></p:cSld></p:sld>"#,
                ),
                (
                    "ppt/slides/slide2.xml",
                    br#"<p:sld><p:cSld><a:t>Next steps</a:t></p:cSld></p:sld>"#,
                ),
            ],
        );

        let sections = read_preview_sections(&path).unwrap();
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].name, "Slide 1");
        assert_eq!(sections[1].cells[0][0], "Next steps");
        let _ = fs::remove_dir_all(root);
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        for (name, contents) in entries {
            archive
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(contents).unwrap();
        }
        archive.finish().unwrap();
    }

    #[test]
    fn reads_scalar_xlsx_values_for_the_image_preview() {
        let root = std::env::temp_dir().join(format!("ruxex-preview-xlsx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("report.xlsx");
        let mut workbook = rust_xlsxwriter::Workbook::new();
        let worksheet = workbook.add_worksheet();
        worksheet.write_string(0, 0, "Name").unwrap();
        worksheet.write_string(1, 0, "Ada <3").unwrap();
        worksheet.write_number(1, 1, 3.0).unwrap();
        workbook.save(&path).unwrap();

        let sheets = read_preview_sections(&path).unwrap();
        let svg = render_svg(&sheets);
        assert_eq!(sheets[0].cells[1][0], "Ada <3");
        assert!(svg.contains("Ada &lt;3"));
        assert!(svg.contains("3"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn xlsx_preview_limits_sheets_rows_and_columns() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-bounded-xlsx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("large.xlsx");
        let mut workbook = rust_xlsxwriter::Workbook::new();
        for sheet_index in 0..5 {
            let worksheet = workbook.add_worksheet();
            worksheet.set_name(format!("Sheet {sheet_index}")).unwrap();
            for row in 0..65 {
                for column in 0..20 {
                    worksheet
                        .write_number(row, column, f64::from(row) + f64::from(column))
                        .unwrap();
                }
            }
        }
        workbook.save(&path).unwrap();

        let sheets = read_preview_sections(&path).unwrap();
        assert_eq!(sheets.len(), 4);
        assert_eq!(sheets[0].cells.len(), super::PREVIEW_MAX_ROWS);
        assert_eq!(sheets[0].cells[0].len(), super::PREVIEW_MAX_COLUMNS);
        assert_eq!(sheets[0].name, "Sheet 0");
        assert_eq!(sheets[3].name, "Sheet 3");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn includes_xlsx_merges_tables_and_charts_in_the_preview_annotations() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-rich-xlsx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("report.xlsx");
        let mut workbook = rust_xlsxwriter::Workbook::new();
        let worksheet = workbook.add_worksheet();
        worksheet.write_string(0, 0, "Name").unwrap();
        worksheet.write_string(0, 1, "Count").unwrap();
        worksheet.write_string(1, 0, "Ada").unwrap();
        worksheet.write_number(1, 1, 3.0).unwrap();
        worksheet
            .merge_range(0, 0, 0, 1, "Name", &rust_xlsxwriter::Format::new())
            .unwrap();
        worksheet
            .add_table(
                0,
                0,
                1,
                1,
                &rust_xlsxwriter::Table::new().set_name("SummaryTable"),
            )
            .unwrap();
        let mut chart = rust_xlsxwriter::Chart::new(rust_xlsxwriter::ChartType::Column);
        chart
            .add_series()
            .set_categories("Sheet1!$A$2:$A$2")
            .set_values("Sheet1!$B$2:$B$2");
        worksheet.insert_chart(3, 3, &chart).unwrap();
        workbook.save(&path).unwrap();

        let sheets = read_preview_sections(&path).unwrap();
        assert!(
            sheets[0]
                .annotations
                .iter()
                .any(|value| value.contains("Merged"))
        );
        assert!(
            sheets[0]
                .annotations
                .iter()
                .any(|value| value.contains("Table"))
        );
        assert!(
            sheets[0]
                .annotations
                .iter()
                .any(|value| value.contains("Chart"))
        );
        let svg = render_svg(&sheets);
        assert!(svg.contains("SummaryTable"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn extracts_pdf_pages_for_the_image_preview() {
        let root = std::env::temp_dir().join(format!("ruxex-preview-pdf-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("report.pdf");
        let bytes = create_pdf_bytes(&[
            PdfPageSpec {
                width: 595.0,
                height: 842.0,
                blocks: vec![PdfTextBlock {
                    text: "Quarterly Review".to_string(),
                    x: 48.0,
                    y: 780.0,
                    size: 18.0,
                }],
                ..Default::default()
            },
            PdfPageSpec {
                width: 595.0,
                height: 842.0,
                blocks: vec![PdfTextBlock {
                    text: "Next steps".to_string(),
                    x: 48.0,
                    y: 780.0,
                    size: 18.0,
                }],
                ..Default::default()
            },
        ])
        .unwrap();
        fs::write(&path, bytes).unwrap();

        let sections = read_preview_sections(&path).unwrap();
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].name, "Page 1");
        assert_eq!(sections[1].cells[0][0], "Next steps");
        assert!(render_svg(&sections).contains("Quarterly Review"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn escape_xml_escapes_all_markup_sensitive_characters() {
        assert_eq!(escape_xml("<&\"'>"), "&lt;&amp;&quot;&apos;&gt;");
    }

    #[test]
    fn preview_formats_and_unicode_truncation_handle_boundaries() {
        for (name, expected) in [
            ("book.xlsx", Some("xlsx")),
            ("report.DOCX", Some("docx")),
            ("slides.pptx", Some("pptx")),
            ("scan.pdf", Some("pdf")),
            ("notes.txt", None),
            ("extensionless", None),
        ] {
            assert_eq!(preview_format(Path::new(name)), expected);
        }
        assert_eq!(truncate_text("abc", 3), "abc");
        assert_eq!(truncate_text("東京🙂語", 2), "東京…");
        assert_eq!(truncate_text("東京🙂語", 0), "…");
    }

    #[test]
    fn document_and_presentation_xml_annotations_report_preview_only_content() {
        let docx = ooxml_preview_annotations(
            "docx",
            "<w:tbl></w:tbl><w:pStyle/><w:drawing/><w:hyperlink/>",
        );
        assert_eq!(
            docx,
            [
                "Content preview: pagination and Word layout are not rendered",
                "Tables: 1",
                "Styled paragraphs: 1",
                "Images: preview-only",
                "Fields or links: preview-only",
            ]
        );
        let pptx = ooxml_preview_annotations("pptx", "<a:tbl/><c:chart/><a:blip/>");
        assert_eq!(
            pptx,
            [
                "Tables: preview-only",
                "Charts or shapes: preview-only",
                "Images: preview-only",
            ]
        );
        assert_eq!(
            ooxml_preview_annotations("docx", "<w:p/>"),
            ["Content preview: pagination and Word layout are not rendered"]
        );
        assert!(ooxml_preview_annotations("pptx", "<p:sld/>").is_empty());
    }

    #[test]
    fn ooxml_preview_reports_empty_parts_and_empty_text() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-empty-ooxml-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let missing_slides = root.join("empty.pptx");
        write_zip(
            &missing_slides,
            &[("ppt/presentation.xml", b"<p:presentation />")],
        );
        assert!(
            read_ooxml_sections(&missing_slides, "pptx")
                .unwrap_err()
                .contains("no previewable text parts")
        );

        let empty_document = root.join("empty.docx");
        write_zip(&empty_document, &[("word/document.xml", b"<w:document />")]);
        let sections = read_ooxml_sections(&empty_document, "docx").unwrap();
        assert_eq!(sections[0].cells, [["(no text found)"]]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn zip_text_reader_reports_missing_and_oversized_parts() {
        let root =
            std::env::temp_dir().join(format!("ruxex-preview-zip-reader-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("parts.zip");
        write_zip(&path, &[("small.xml", b"<x />")]);
        let file = fs::File::open(&path).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert_eq!(read_zip_text(&mut archive, "small.xml").unwrap(), "<x />");
        assert!(
            read_zip_text(&mut archive, "missing.xml")
                .unwrap_err()
                .contains("missing package part")
        );

        let large_path = root.join("large.zip");
        write_zip(
            &large_path,
            &[(
                "large.xml",
                vec![b'x'; super::PREVIEW_MAX_XML_BYTES as usize + 1].as_slice(),
            )],
        );
        let file = fs::File::open(&large_path).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert!(
            read_zip_text(&mut archive, "large.xml")
                .unwrap_err()
                .contains("preview XML limit")
        );
        let _ = fs::remove_dir_all(root);
    }
}
