use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Default)]
pub(super) struct ThreadedCommentPackage {
    pub(super) sheets: Vec<Vec<Value>>,
    pub(super) people: Vec<Value>,
    pub(super) parts: BTreeSet<String>,
}

fn workbook_sheet_paths(input_path: &str) -> Result<Vec<Option<String>>, ArtifactError> {
    let workbook =
        super::xlsx_reader::read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let relationships =
        super::xlsx_reader::read_xlsx_zip_text(input_path, "xl/_rels/workbook.xml.rels")?
            .unwrap_or_default();
    let relationships = ooxml::elements(&relationships, "Relationship")
        .into_iter()
        .filter_map(|relationship| {
            Some((
                relationship.get("Id")?.clone(),
                relationship.get("Target")?.clone(),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    Ok(ooxml::elements(&workbook, "sheet")
        .into_iter()
        .map(|sheet| {
            relationships
                .get(sheet.get("r:id")?)
                .map(|target| ooxml::normalize_target(target, "xl"))
        })
        .collect())
}

fn relationships_for(
    input_path: &str,
    part_path: &str,
) -> Result<(String, Vec<std::collections::HashMap<String, String>>), ArtifactError> {
    let parent = Path::new(part_path).parent().unwrap_or(Path::new("xl"));
    let filename = Path::new(part_path)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let rels_path = format!("{}/_rels/{filename}.rels", parent.display());
    let xml = super::xlsx_reader::read_xlsx_zip_text(input_path, &rels_path)?.unwrap_or_default();
    Ok((rels_path, ooxml::elements(&xml, "Relationship")))
}

fn parse_people(xml: &str) -> Option<Vec<Value>> {
    let allowed = ["personList", "person"];
    if !elements_are_supported(xml, &allowed) || !xml.contains("<personList") {
        return None;
    }
    let people = ooxml::elements(xml, "person")
        .into_iter()
        .map(|person| {
            if person.keys().any(|key| {
                !["id", "displayName", "userId", "providerId"].contains(&key.as_str())
            }) {
                return None;
            }
            Some(json!({
                "id": person.get("id")?,
                "displayName": person.get("displayName")?,
                "userId": person.get("userId").cloned().unwrap_or_default(),
                "providerId": person.get("providerId").cloned().unwrap_or_else(|| "None".to_owned()),
            }))
        })
        .collect::<Option<Vec<_>>>()?;
    let ids = people
        .iter()
        .filter_map(|person| person.get("id").and_then(Value::as_str))
        .collect::<BTreeSet<_>>();
    (ids.len() == people.len()).then_some(people)
}

fn parse_thread_part(xml: &str, people: &[Value]) -> Option<Vec<Value>> {
    if !elements_are_supported(xml, &["ThreadedComments", "threadedComment", "text"])
        || !xml.contains("<ThreadedComments")
    {
        return None;
    }
    let person_ids = people
        .iter()
        .filter_map(|person| person.get("id").and_then(Value::as_str))
        .collect::<BTreeSet<_>>();
    let mut roots = Vec::<Value>::new();
    let mut root_indexes = BTreeMap::<String, usize>::new();
    let mut replies = BTreeMap::<String, Vec<Value>>::new();
    let mut ids = BTreeSet::new();
    for comment in ooxml::blocks(xml, "threadedComment") {
        let opening = comment
            .strip_prefix("<threadedComment")
            .and_then(|value| value.split_once('>'))
            .map(|(attributes, _)| ooxml::parse_attributes(attributes))?;
        if opening
            .keys()
            .any(|key| !["ref", "dT", "personId", "id", "parentId", "done"].contains(&key.as_str()))
        {
            return None;
        }
        let id = opening.get("id")?.clone();
        let person_id = opening.get("personId")?.clone();
        let timestamp = opening.get("dT")?.clone();
        if !ids.insert(id.clone()) || !person_ids.contains(person_id.as_str()) {
            return None;
        }
        let text = ooxml::text_values(&comment, "text");
        if text.len() != 1 || ooxml::blocks(&comment, "text").len() != 1 {
            return None;
        }
        let text = text.into_iter().next()?;
        if let Some(parent_id) = opening.get("parentId") {
            if opening.contains_key("ref") || opening.contains_key("done") {
                return None;
            }
            replies.entry(parent_id.clone()).or_default().push(json!({
                "id": id,
                "parentId": parent_id,
                "personId": person_id,
                "text": text,
                "timestamp": timestamp,
            }));
        } else {
            let cell = opening.get("ref")?;
            let range = parse_a1_range(cell).ok()?;
            if range.first_row != range.last_row || range.first_col != range.last_col {
                return None;
            }
            let resolved = opening
                .get("done")
                .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
            root_indexes.insert(id.clone(), roots.len());
            roots.push(json!({
                "id": id,
                "personId": person_id,
                "cell": cell,
                "text": text,
                "timestamp": timestamp,
                "resolved": resolved,
                "replies": [],
            }));
        }
    }
    if replies
        .keys()
        .any(|parent_id| !root_indexes.contains_key(parent_id))
    {
        return None;
    }
    for (parent_id, items) in replies {
        if let Some(index) = root_indexes.get(&parent_id).copied() {
            roots[index]["replies"] = json!(items);
        }
    }
    Some(roots)
}

fn elements_are_supported(xml: &str, allowed_elements: &[&str]) -> bool {
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find('<') {
        let start = cursor + offset + 1;
        if xml[start..].starts_with('?') || xml[start..].starts_with('!') {
            cursor = xml[start..]
                .find('>')
                .map(|end| start + end + 1)
                .unwrap_or(xml.len());
            continue;
        }
        let name_start = start + usize::from(xml[start..].starts_with('/'));
        let name_end = xml[name_start..]
            .find(|character: char| {
                character.is_whitespace() || character == '/' || character == '>'
            })
            .map(|end| name_start + end)
            .unwrap_or(xml.len());
        if name_end > name_start && !allowed_elements.contains(&&xml[name_start..name_end]) {
            return false;
        }
        cursor = xml[start..]
            .find('>')
            .map(|end| start + end + 1)
            .unwrap_or(xml.len());
    }
    true
}

pub(super) fn read_threaded_comment_package(
    input_path: &str,
) -> Result<ThreadedCommentPackage, ArtifactError> {
    let sheet_paths = workbook_sheet_paths(input_path)?;
    let workbook_rels =
        super::xlsx_reader::read_xlsx_zip_text(input_path, "xl/_rels/workbook.xml.rels")?
            .unwrap_or_default();
    let people_target = ooxml::elements(&workbook_rels, "Relationship")
        .into_iter()
        .find(|relationship| {
            relationship
                .get("Type")
                .is_some_and(|kind| kind.ends_with("/person"))
        })
        .and_then(|relationship| relationship.get("Target").cloned())
        .map(|target| ooxml::normalize_target(&target, "xl"));
    let people = if let Some(path) = &people_target {
        let Some(xml) = super::xlsx_reader::read_xlsx_zip_text(input_path, path)? else {
            return Ok(ThreadedCommentPackage::default());
        };
        let Some(people) = parse_people(&xml) else {
            return Ok(ThreadedCommentPackage::default());
        };
        people
    } else {
        Vec::new()
    };
    let mut package = ThreadedCommentPackage {
        sheets: vec![Vec::new(); sheet_paths.len()],
        people,
        parts: BTreeSet::new(),
    };
    let mut found_threads = false;
    for (sheet_index, sheet_path) in sheet_paths.iter().enumerate() {
        let Some(sheet_path) = sheet_path else {
            continue;
        };
        let (rels_path, relationships) = relationships_for(input_path, sheet_path)?;
        let Some(target) = relationships.iter().find_map(|relationship| {
            relationship
                .get("Type")
                .map(String::as_str)
                .filter(|kind| kind.ends_with("/threadedComment"))
                .and_then(|_| relationship.get("Target").cloned())
        }) else {
            continue;
        };
        let parent = Path::new(sheet_path)
            .parent()
            .unwrap_or(Path::new("xl/worksheets"))
            .to_string_lossy();
        let comment_path = ooxml::normalize_target(&target, &parent);
        let Some(xml) = super::xlsx_reader::read_xlsx_zip_text(input_path, &comment_path)? else {
            return Ok(ThreadedCommentPackage::default());
        };
        let Some(comments) = parse_thread_part(&xml, &package.people) else {
            return Ok(ThreadedCommentPackage::default());
        };
        found_threads |= !comments.is_empty();
        package.sheets[sheet_index] = comments;
        package.parts.insert(comment_path);
        package.parts.insert(rels_path);
    }
    if found_threads {
        if let Some(people_path) = people_target {
            package.parts.insert(people_path);
        }
    } else {
        package.people.clear();
    }
    Ok(package)
}

pub(super) fn patch_threaded_comments(
    output_path: &str,
    sheets: &[SheetInput],
) -> Result<(), ArtifactError> {
    let active_sheets = sheets
        .iter()
        .enumerate()
        .filter(|(_, sheet)| !sheet.comments.is_empty())
        .collect::<Vec<_>>();
    if active_sheets.is_empty() {
        return Ok(());
    }
    let mut people = BTreeMap::<String, &CommentPersonInput>::new();
    for sheet in sheets {
        for person in &sheet.comment_people {
            people.insert(person.id.clone(), person);
        }
    }
    for (_, sheet) in &active_sheets {
        for comment in &sheet.comments {
            if !people.contains_key(&comment.person_id) {
                return Err(ArtifactError::new(
                    "invalid_comment_author",
                    format!("comment author is missing: {}", comment.person_id),
                ));
            }
            for reply in &comment.replies {
                if !people.contains_key(&reply.person_id) {
                    return Err(ArtifactError::new(
                        "invalid_comment_author",
                        format!("reply author is missing: {}", reply.person_id),
                    ));
                }
            }
        }
    }
    let namespace = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
    let mut person_xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><personList xmlns=\"{namespace}\">"
    );
    for person in people.values() {
        person_xml.push_str(&format!(
            "<person displayName=\"{}\" id=\"{}\" userId=\"{}\" providerId=\"{}\"/>",
            xml_escape(&person.display_name),
            xml_escape(&person.id),
            xml_escape(&person.user_id),
            xml_escape(&person.provider_id)
        ));
    }
    person_xml.push_str("</personList>");

    let source = fs::File::open(output_path)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let mut archive = zip::ZipArchive::new(source)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut parts = BTreeMap::<String, Vec<u8>>::new();
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
        parts.insert(entry.name().to_owned(), bytes);
    }
    for (sheet_index, sheet) in &active_sheets {
        let mut comments_xml = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><ThreadedComments xmlns=\"{namespace}\">"
        );
        for thread in &sheet.comments {
            let range = parse_a1_range(&thread.cell)?;
            if range.first_row != range.last_row || range.first_col != range.last_col {
                return Err(ArtifactError::new(
                    "invalid_comment",
                    "thread target must be a single cell",
                ));
            }
            let cell = cell_reference(range.first_row, range.first_col);
            comments_xml.push_str(&format!("<threadedComment ref=\"{cell}\" dT=\"{}\" personId=\"{}\" id=\"{}\"{}><text>{}</text></threadedComment>", xml_escape(&thread.timestamp), xml_escape(&thread.person_id), xml_escape(&thread.id), if thread.resolved { " done=\"1\"" } else { "" }, xml_escape(&thread.text)));
            for reply in &thread.replies {
                comments_xml.push_str(&format!("<threadedComment dT=\"{}\" personId=\"{}\" id=\"{}\" parentId=\"{}\"><text>{}</text></threadedComment>", xml_escape(&reply.timestamp), xml_escape(&reply.person_id), xml_escape(&reply.id), xml_escape(&thread.id), xml_escape(&reply.text)));
            }
        }
        comments_xml.push_str("</ThreadedComments>");
        let comment_part = format!("xl/threadedComments/threadedComment{}.xml", sheet_index + 1);
        parts.insert(comment_part, comments_xml.into_bytes());
        let rels_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
        let rels = parts.get(&rels_path).and_then(|bytes| String::from_utf8(bytes.clone()).ok()).unwrap_or_else(|| "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"></Relationships>".to_owned());
        let target = format!("../threadedComments/threadedComment{}.xml", sheet_index + 1);
        let relation = format!(
            "<Relationship Id=\"rIdRuxexThreadedComments\" Type=\"http://schemas.microsoft.com/office/2017/10/relationships/threadedComment\" Target=\"{target}\"/>"
        );
        parts.insert(rels_path, append_xml_child(&rels, &relation)?.into_bytes());
    }
    let workbook_rels_path = "xl/_rels/workbook.xml.rels";
    let workbook_rels =
        String::from_utf8(parts.get(workbook_rels_path).cloned().ok_or_else(|| {
            ArtifactError::new(
                "invalid_ooxml_package",
                "workbook relationships are missing",
            )
        })?)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let person_rel = "<Relationship Id=\"rIdRuxexPersons\" Type=\"http://schemas.microsoft.com/office/2017/10/relationships/person\" Target=\"persons/person.xml\"/>";
    parts.insert(
        workbook_rels_path.to_owned(),
        append_xml_child(&workbook_rels, person_rel)?.into_bytes(),
    );
    parts.insert("xl/persons/person.xml".to_owned(), person_xml.into_bytes());
    let types_path = "[Content_Types].xml";
    let types_xml =
        String::from_utf8(parts.get(types_path).cloned().ok_or_else(|| {
            ArtifactError::new("invalid_ooxml_package", "content types are missing")
        })?)
        .map_err(|error| ArtifactError::new("invalid_ooxml_package", error.to_string()))?;
    let mut overrides = String::from(
        "<Override PartName=\"/xl/persons/person.xml\" ContentType=\"application/vnd.ms-excel.person+xml\"/>",
    );
    for (sheet_index, _) in &active_sheets {
        overrides.push_str(&format!("<Override PartName=\"/xl/threadedComments/threadedComment{}.xml\" ContentType=\"application/vnd.ms-excel.threadedcomments+xml\"/>", sheet_index + 1));
    }
    parts.insert(
        types_path.to_owned(),
        append_xml_child(&types_xml, &overrides)?.into_bytes(),
    );

    let temp_path = format!("{output_path}.comments.tmp");
    let mut writer = zip::ZipWriter::new(
        fs::File::create(&temp_path)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?,
    );
    for (name, bytes) in parts {
        writer
            .start_file(name, zip::write::SimpleFileOptions::default())
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
        writer
            .write_all(&bytes)
            .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    }
    writer
        .finish()
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    fs::rename(&temp_path, output_path)
        .map_err(|error| ArtifactError::new("xlsx_write_error", error.to_string()))?;
    Ok(())
}
