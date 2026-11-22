use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use ruxex_artifact_common::{ArtifactError, cli};
use serde_json::{Value, json};
use zip::ZipArchive;

use super::{MAX_DOCX_PART_BYTES, rewrite_docx_package};

#[path = "docx_content_edit/paragraphs.rs"]
mod paragraphs;
#[path = "docx_content_edit/runs.rs"]
mod runs;
#[path = "docx_content_edit/tables.rs"]
mod tables;
#[path = "docx_content_edit/xml.rs"]
mod xml;

use paragraphs::{format_paragraph, insert_paragraph_after, set_section_layout};
use runs::format_run;
use tables::{edit_table_rows, insert_table_after, replace_table_cell_text};
use xml::{XmlContent, XmlDocument, XmlElement};

pub(super) fn command(args: &[String]) -> Result<Value, ArtifactError> {
    let flags = cli::parse_flags(args)?;
    for (flag, _) in &flags {
        if !matches!(
            flag.as_str(),
            "input" | "output" | "operations-file" | "--json"
        ) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("unknown flag: --{flag}"),
            ));
        }
    }
    let input = cli::required_flag(&flags, "input")?;
    let output = cli::required_flag(&flags, "output")?;
    let operations_file = cli::required_flag(&flags, "operations-file")?;
    let operations_bytes = fs::read(operations_file)
        .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
    let operations: Value = serde_json::from_slice(&operations_bytes)
        .map_err(|error| ArtifactError::new("invalid_arguments", error.to_string()))?;
    let operations = operations
        .as_array()
        .filter(|operations| !operations.is_empty())
        .ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "operations must be a nonempty JSON array",
            )
        })?;
    let source = Path::new(input)
        .canonicalize()
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let file = File::open(&source)
        .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let names = archive
        .file_names()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    if !names.contains("word/document.xml") {
        return Err(ArtifactError::new(
            "invalid_ooxml_package",
            "DOCX is missing word/document.xml",
        ));
    }
    let mut parts = BTreeMap::<String, XmlDocument>::new();
    for (operation_index, operation) in operations.iter().enumerate() {
        let operation = operation.as_object().ok_or_else(|| {
            ArtifactError::new("invalid_arguments", "each operation must be a JSON object")
        })?;
        let kind = operation.get("op").and_then(Value::as_str).ok_or_else(|| {
            ArtifactError::new(
                "invalid_arguments",
                "each operation must include a string op",
            )
        })?;
        let part = operation
            .get("part")
            .and_then(Value::as_str)
            .unwrap_or("document");
        if !valid_part_name(part) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "part must be document, headerN or footerN (N starts at 1)",
            ));
        }
        if part != "document"
            && !matches!(
                kind,
                "format_paragraph" | "format_run" | "replace_table_cell_text"
            )
        {
            return Err(ArtifactError::new(
                "invalid_arguments",
                "header/footer parts support only paragraph/run formatting and cell replacement",
            ));
        }
        let part_name = format!("word/{part}.xml");
        if !names.contains(&part_name) {
            return Err(ArtifactError::new(
                "invalid_arguments",
                format!("DOCX is missing selected part: {part_name}"),
            ));
        }
        if !parts.contains_key(&part_name) {
            let mut bytes = Vec::new();
            archive
                .by_name(&part_name)
                .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?
                .take(MAX_DOCX_PART_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|error| ArtifactError::new("ooxml_read_error", error.to_string()))?;
            if bytes.len() as u64 > MAX_DOCX_PART_BYTES {
                return Err(ArtifactError::new(
                    "ooxml_part_too_large",
                    format!("{part_name} exceeds the 2 MiB operation limit"),
                ));
            }
            let xml = String::from_utf8(bytes)
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            let document = XmlDocument::parse(&xml)?;
            let expected_root = if part == "document" {
                "document"
            } else if part.starts_with("header") {
                "hdr"
            } else {
                "ftr"
            };
            if !document.root.is_word(expected_root) {
                return Err(ArtifactError::new(
                    "invalid_ooxml_xml",
                    format!("{part_name} has an unexpected root element"),
                ));
            }
            parts.insert(part_name.clone(), document);
        }
        let document = parts.get_mut(&part_name).expect("selected part was parsed");
        let body_index = if part == "document" {
            document
                .root
                .child_indices("body")
                .first()
                .copied()
                .ok_or_else(|| {
                    ArtifactError::new("invalid_ooxml_xml", "word/document.xml is missing w:body")
                })?
        } else {
            usize::MAX
        };
        if part == "document" {
            let XmlContent::Element(body) = &mut document.root.children[body_index] else {
                unreachable!()
            };
            apply_operation(body, operation, operation_index)?;
        } else {
            apply_operation(&mut document.root, operation, operation_index)?;
        }
    }
    drop(archive);
    let replacements = parts
        .into_iter()
        .map(|(name, document)| (name, document.to_xml().into_bytes()))
        .collect::<BTreeMap<_, _>>();
    let output_path = rewrite_docx_package(input, output, |name, bytes| {
        if let Some(replacement) = replacements.get(name) {
            *bytes = replacement.clone();
        }
        Ok(())
    })?;
    Ok(json!({
        "ok": true,
        "input": source,
        "output": output_path,
        "operationsApplied": operations.len(),
        "limitations": [
            "paragraph targets are top-level paragraphs in the selected document/headerN/footerN part and must match one substring uniquely",
            "structural table edits support simple body tables with a fixed explicit column grid; new rows clone the last row without its header flag",
            "paragraph style values are limited to the built-in styles listed by the helper",
            "table cell replacement collapses simple cell content to one paragraph",
            "table cell replacement refuses fields, comments, revisions, drawings, merges, hyperlinks, nested tables, and content controls",
            "run formatting matches a unique substring contained within one simple text run",
            "section layout edits only main document sectPr elements",
            "inserted tables use equal 9360-DXA widths when columnWidthsDxa is omitted"
        ]
    }))
}

fn valid_part_name(part: &str) -> bool {
    if part == "document" {
        return true;
    }
    ["header", "footer"].iter().any(|prefix| {
        part.strip_prefix(prefix).is_some_and(|number| {
            !number.is_empty()
                && !number.starts_with('0')
                && number.chars().all(|character| character.is_ascii_digit())
        })
    })
}

fn apply_operation(
    body: &mut XmlElement,
    operation: &serde_json::Map<String, Value>,
    _operation_index: usize,
) -> Result<(), ArtifactError> {
    let kind = operation
        .get("op")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if kind == "format_run" {
        return format_run(body, operation);
    }
    if kind == "set_section_layout" {
        return set_section_layout(body, operation);
    }
    if kind == "insert_paragraph_after" {
        return insert_paragraph_after(body, operation);
    }
    if kind == "replace_table_cell_text" {
        return replace_table_cell_text(body, operation);
    }
    if kind == "insert_table_after" {
        return insert_table_after(body, operation);
    }
    if kind == "replace_table_rows" || kind == "append_table_row" {
        return edit_table_rows(body, operation, kind);
    }
    if kind != "format_paragraph" {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("unsupported operation: {kind:?}"),
        ));
    }
    format_paragraph(body, operation)
}

fn reject_unknown_fields(
    object: &serde_json::Map<String, Value>,
    allowed: &[&str],
    operation: &str,
) -> Result<(), ArtifactError> {
    if let Some(field) = object
        .keys()
        .find(|field| !allowed.contains(&field.as_str()))
    {
        return Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown {operation} field: {field}"),
        ));
    }
    Ok(())
}
