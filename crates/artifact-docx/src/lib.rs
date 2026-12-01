use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use zip::write::FullFileOptions;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use ruxex_artifact_common::artifacts::ooxml as shared_ooxml;
use ruxex_artifact_common::{ArtifactError, cli, ooxml};

const MAX_DOCX_PACKAGE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_DOCX_PART_BYTES: u64 = 2 * 1024 * 1024;

#[path = "docx_content_edit.rs"]
mod content_edit;
#[path = "docx_render.rs"]
mod render;

mod docx_accessibility;
mod docx_comments;
mod docx_content_controls;
mod docx_fields;
mod docx_inspection;
mod docx_merge;
mod docx_navigation;
mod docx_package;
mod docx_privacy;
mod docx_protection;
mod docx_redaction;
mod docx_review;
mod docx_styles;
mod docx_tables;
mod docx_template;
mod docx_template_fidelity;
mod docx_text_replace;
mod docx_tracked_changes;
mod docx_watermark;
mod docx_xml_helpers;
use docx_accessibility::*;
use docx_comments::*;
use docx_content_controls::*;
use docx_fields::*;
pub use docx_inspection::read_docx;
use docx_inspection::{audit_command, ordered_docx_blocks, read_command};
#[cfg(test)]
use docx_inspection::{first_row_has_table_header, weak_link_text};
use docx_merge::*;
use docx_navigation::*;
use docx_package::*;
use docx_privacy::*;
use docx_protection::*;
use docx_redaction::*;
use docx_review::*;
use docx_styles::*;
use docx_tables::*;
use docx_template::*;
use docx_template_fidelity::*;
use docx_text_replace::*;
use docx_tracked_changes::*;
use docx_watermark::*;
use docx_xml_helpers::*;

pub fn run_docx(args: &[String]) -> Result<Value, ArtifactError> {
    let Some(operation) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "a docx operation is required",
        ));
    };
    match operation {
        "helper" => helper_command(&args[1..]),
        "audit" => audit_command(&args[1..]),
        "privacy-scrub" => privacy_scrub_command(&args[1..]),
        "read" => read_command(&args[1..]),
        _ => shared_ooxml::run_ooxml("docx", args),
    }
}

fn helper_command(args: &[String]) -> Result<Value, ArtifactError> {
    let Some(helper) = args.first().map(String::as_str) else {
        return Err(ArtifactError::new(
            "invalid_arguments",
            "a DOCX helper operation is required",
        ));
    };
    match helper {
        "audit-features" => audit_command(&args[1..]),
        "distill-template" => distill_template_command(&args[1..]),
        "comments-extract" => comments_extract_command(&args[1..]),
        "comments-manage" => comments_manage_command(&args[1..]),
        "comments-add" => comments_add_command(&args[1..]),
        "comments-apply-patches" => comments_apply_patches_command(&args[1..]),
        "content-controls" => content_controls_command(&args[1..]),
        "inspect-review-markup" => inspect_review_markup_command(&args[1..]),
        "publishing-controls-remove" => publishing_controls_remove_command(&args[1..]),
        "protection-set" => protection_set_command(&args[1..]),
        "rsid-strip" => rsid_strip_command(&args[1..]),
        "style-lint" => style_lint_command(&args[1..]),
        "style-normalize" => style_normalize_command(&args[1..]),
        "tables-to-csv" => tables_to_csv_command(&args[1..]),
        "text-replace" => text_replace_command(&args[1..]),
        "tracked-process" => tracked_process_command(&args[1..]),
        "tracked-add-replacements" => tracked_add_replacements_command(&args[1..]),
        "table-geometry-set" => table_geometry_set_command(&args[1..]),
        "fields-process" => fields_process_command(&args[1..]),
        "reference-fields-insert" => reference_fields_insert_command(&args[1..]),
        "captions-insert" => captions_insert_command(&args[1..]),
        "toc-insert" => toc_insert_command(&args[1..]),
        "internal-nav" => internal_nav_command(&args[1..]),
        "note-insert" => note_insert_command(&args[1..]),
        "template-styles-apply" => template_styles_apply_command(&args[1..]),
        "content-edit" => content_edit::command(&args[1..]),
        "render" => render::render_command(&args[1..]),
        "compare" => render::compare_command(&args[1..]),
        "watermark-add" => watermark_add_command(&args[1..]),
        "merge-text" => merge_text_command(&args[1..]),
        "redact-text" => redact_text_command(&args[1..]),
        "merge-append" => merge_append_command(&args[1..]),
        "template-fidelity" => template_fidelity_command(&args[1..]),
        "a11y-fixes" => a11y_fixes_command(&args[1..]),
        _ => Err(ArtifactError::new(
            "invalid_arguments",
            format!("unknown DOCX helper: {helper}"),
        )),
    }
}

#[derive(Clone)]
struct BodyChildSpan {
    name: String,
    start: usize,
    end: usize,
}

struct BodyLayout {
    close_start: usize,
    section_start: Option<usize>,
}

struct DocxRedactionRule {
    pattern: regex::Regex,
    replacement: Option<String>,
}

#[derive(Clone)]
struct DocxFieldRecord {
    start: usize,
    instruction: String,
    result_spans: Vec<BodyChildSpan>,
    simple_span: Option<BodyChildSpan>,
}

#[derive(Default)]
struct FieldCounts {
    updated_ref: usize,
    updated_seq: usize,
    unchanged_page_fields: usize,
    unchanged_other_fields: usize,
    simple_fields_flattened: usize,
    complex_field_markers_removed: usize,
    instructions_removed: usize,
}

impl FieldCounts {
    fn json(&self, operation: &str) -> Value {
        if operation == "update" {
            json!({
                "updatedRef": self.updated_ref,
                "updatedSeq": self.updated_seq,
                "unchangedPageFields": self.unchanged_page_fields,
                "unchangedOtherFields": self.unchanged_other_fields,
            })
        } else {
            json!({
                "simpleFieldsFlattened": self.simple_fields_flattened,
                "complexFieldMarkersRemoved": self.complex_field_markers_removed,
                "instructionsRemoved": self.instructions_removed,
            })
        }
    }

    fn any(&self) -> bool {
        self.updated_ref > 0
            || self.updated_seq > 0
            || self.unchanged_page_fields > 0
            || self.unchanged_other_fields > 0
            || self.simple_fields_flattened > 0
            || self.complex_field_markers_removed > 0
            || self.instructions_removed > 0
    }
}

impl FieldCounts {
    fn add(&mut self, other: &FieldCounts) {
        self.updated_ref += other.updated_ref;
        self.updated_seq += other.updated_seq;
        self.unchanged_page_fields += other.unchanged_page_fields;
        self.unchanged_other_fields += other.unchanged_other_fields;
        self.simple_fields_flattened += other.simple_fields_flattened;
        self.complex_field_markers_removed += other.complex_field_markers_removed;
        self.instructions_removed += other.instructions_removed;
    }
}

enum BookmarkEventOwned {
    Start(String, String),
    End(String),
    Text(String),
}

#[derive(Clone)]
struct NavHeading {
    child_index: usize,
    level: u8,
    title: String,
    bookmark: String,
    bookmark_id: usize,
}

#[cfg(test)]
mod tests {
    use super::{
        canonical_protection_mode, ensure_settings_content_type, ensure_settings_relationship,
        first_row_has_table_header, namespace_prefixes, protection_xml, remove_xml_element,
        set_protection_xml, weak_link_text,
    };

    #[test]
    fn scrub_removal_preserves_comments_and_near_prefix_names() {
        let xml = concat!(
            "<root><!-- keep <dc:creator>comment text</dc:creator> -->",
            "<dc:creatorExtra>keep</dc:creatorExtra>",
            "<dc:creator>remove me</dc:creator><tail>keep</tail></root>"
        );
        let (cleaned, changed) = remove_xml_element(xml, "dc:creator").unwrap();

        assert!(changed);
        assert!(cleaned.contains("<!-- keep <dc:creator>comment text</dc:creator> -->"));
        assert!(cleaned.contains("<dc:creatorExtra>keep</dc:creatorExtra>"));
        assert!(!cleaned.contains("<dc:creator>remove me</dc:creator>"));
        assert!(cleaned.contains("<tail>keep</tail>"));
    }

    #[test]
    fn link_audit_flags_generic_link_text_case_insensitively() {
        assert!(weak_link_text("Click here"));
        assert!(weak_link_text(" read more "));
        assert!(!weak_link_text("Project delivery checklist"));
    }

    #[test]
    fn scrub_discovers_namespace_aliases_on_nested_elements() {
        let xml = concat!(
            "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\">",
            "<meta:lastModifiedBy xmlns:meta=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\">A</meta:lastModifiedBy>",
            "</cp:coreProperties>"
        );

        assert_eq!(
            namespace_prefixes(
                xml,
                "http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
            ),
            vec!["cp".to_string(), "meta".to_string()]
        );
    }

    #[test]
    fn disabled_table_header_markers_do_not_count_as_headers() {
        for value in ["0", "false", "off", "FALSE"] {
            let table = format!(
                "<w:tbl><w:tr><w:trPr><w:tblHeader w:val=\"{value}\"/></w:trPr></w:tr><w:tr/></w:tbl>"
            );
            assert!(!first_row_has_table_header(&table), "value: {value}");
        }
        assert!(first_row_has_table_header(
            "<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr></w:tr></w:tbl>"
        ));
        assert!(first_row_has_table_header(
            "<w:tbl><w:tr><w:trPr><w:tblHeader w:val=\"1\"/></w:trPr></w:tr></w:tbl>"
        ));
    }

    #[test]
    fn document_protection_modes_replace_remove_and_expand_settings_markup() {
        for (input, expected) in [
            ("READ ONLY", "readOnly"),
            ("tracked-changes", "trackedChanges"),
            ("comments", "comments"),
            ("forms", "forms"),
            ("off", "off"),
        ] {
            assert_eq!(canonical_protection_mode(input).unwrap(), expected);
        }
        assert!(canonical_protection_mode("password").is_err());
        assert_eq!(protection_xml("off"), "");

        let settings =
            "<w:settings><w:documentProtection w:edit=\"forms\"/><w:compat/></w:settings>";
        let updated = set_protection_xml(settings, "comments").unwrap();
        assert!(updated.contains("w:edit=\"comments\""));
        assert!(!updated.contains("w:edit=\"forms\""));
        assert!(updated.contains("<w:compat/>"));
        let unlocked = set_protection_xml(&updated, "off").unwrap();
        assert!(!unlocked.contains("documentProtection"));
        assert!(unlocked.contains("<w:compat/>"));

        let expanded = set_protection_xml("<w:settings/>", "readOnly").unwrap();
        assert!(expanded.starts_with("<w:settings>"));
        assert!(expanded.ends_with("</w:settings>"));
        assert!(set_protection_xml("<settings/>", "forms").is_err());
        assert!(set_protection_xml("<w:settings", "forms").is_err());
    }

    #[test]
    fn settings_package_declarations_are_added_idempotently_and_reject_conflicts() {
        let types =
            "<Types><Override PartName=\"/word/document.xml\" ContentType=\"document\"/></Types>";
        let (with_settings_type, added) = ensure_settings_content_type(types).unwrap();
        assert!(added);
        assert!(with_settings_type.contains("/word/settings.xml"));
        assert!(!ensure_settings_content_type(&with_settings_type).unwrap().1);
        let (repaired_type, added) = ensure_settings_content_type(
            "<Types><Override PartName=\"/word/settings.xml\" ContentType=\"wrong\"/></Types>",
        )
        .unwrap();
        assert!(added);
        assert!(repaired_type.contains("wordprocessingml.settings+xml"));
        assert!(ensure_settings_content_type(
            "<Types><Override PartName=\"/word/settings.xml\"/><Override PartName=\"/word/settings.xml\"/></Types>"
        ).is_err());
        assert!(
            ensure_settings_content_type("<Types/>")
                .unwrap()
                .0
                .contains("<Types>")
        );

        let relationships = "<Relationships><Relationship Id=\"rId1\" Type=\"other\" Target=\"other.xml\"/></Relationships>";
        let (with_settings_rel, added) = ensure_settings_relationship(relationships).unwrap();
        assert!(added);
        assert!(with_settings_rel.contains("Id=\"rId2\""));
        assert!(with_settings_rel.contains("Target=\"settings.xml\""));
        assert!(!ensure_settings_relationship(&with_settings_rel).unwrap().1);
        assert!(!ensure_settings_relationship(
            "<Relationships><Relationship Id=\"rId9\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"/word/settings.xml\"/></Relationships>"
        ).unwrap().1);
        assert!(ensure_settings_relationship(
            "<Relationships><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"other.xml\"/></Relationships>"
        ).is_err());
        assert!(ensure_settings_relationship(
            "<Relationships><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\"/><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\"/></Relationships>"
        ).is_err());
    }
}
