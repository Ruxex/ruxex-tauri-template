use super::*;
use crate::xlsx_reader::read_xlsx_zip_text;
use std::collections::BTreeSet;
use std::io::Read;
use std::path::Path;

const EMUS_PER_PIXEL: u32 = 9_525;
const MAX_IMAGE_BYTES: u64 = 9 * 1024 * 1024;

#[derive(Default)]
struct DrawingImages {
    images: Vec<Value>,
    supported_parts: BTreeSet<String>,
}

fn allowed_drawing_elements(xml: &str) -> bool {
    let allowed = [
        "?xml",
        "wsDr",
        "twoCellAnchor",
        "oneCellAnchor",
        "from",
        "col",
        "colOff",
        "row",
        "rowOff",
        "to",
        "pic",
        "nvPicPr",
        "cNvPr",
        "cNvPicPr",
        "picLocks",
        "blipFill",
        "blip",
        "stretch",
        "fillRect",
        "spPr",
        "xfrm",
        "off",
        "ext",
        "prstGeom",
        "avLst",
        "clientData",
    ];
    let mut cursor = 0;
    while let Some(offset) = xml[cursor..].find('<') {
        let start = cursor + offset + 1;
        let name_start = start + usize::from(xml[start..].starts_with('/'));
        let name_end = xml[name_start..]
            .find(|character: char| {
                character.is_whitespace() || character == '/' || character == '>'
            })
            .map(|offset| name_start + offset)
            .unwrap_or(xml.len());
        if name_end > name_start {
            let qualified = &xml[name_start..name_end];
            let local_name = qualified.rsplit(':').next().unwrap_or(qualified);
            if !allowed.contains(&local_name) {
                return false;
            }
        }
        cursor = xml[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .unwrap_or(xml.len());
    }
    true
}

fn is_default_picture(picture: &str) -> bool {
    let non_visual_attributes = ooxml::elements(picture, "xdr:cNvPr");
    let Some(attributes) = non_visual_attributes.first() else {
        return false;
    };
    if attributes.contains_key("descr") || attributes.contains_key("title") {
        return false;
    }
    if let Some(name) = attributes.get("name")
        && !name
            .strip_prefix("Picture ")
            .is_some_and(|index| index.parse::<u32>().is_ok())
    {
        return false;
    }
    let locks = ooxml::elements(picture, "a:picLocks");
    let Some(lock) = locks.first() else {
        return false;
    };
    lock.get("noChangeAspect").is_some_and(|value| value == "1")
        && lock.keys().all(|key| key == "noChangeAspect")
        && ooxml::elements(picture, "a:xfrm")
            .first()
            .is_some_and(|attrs| {
                attrs
                    .keys()
                    .all(|key| key == "rot" || key == "flipH" || key == "flipV")
                    && attrs.is_empty()
            })
        && ooxml::elements(picture, "a:prstGeom")
            .first()
            .and_then(|attrs| attrs.get("prst"))
            .is_some_and(|geometry| geometry == "rect")
}

fn integer_text(block: &str, element: &str) -> Option<u32> {
    ooxml::text_values(block, element)
        .first()
        .and_then(|value| value.parse().ok())
}

fn pixel_offset(block: &str, element: &str) -> Option<u32> {
    let value = integer_text(block, element)?;
    (value % EMUS_PER_PIXEL == 0).then_some(value / EMUS_PER_PIXEL)
}

fn image_dimensions(picture: &str, anchor: &str) -> Option<(u32, u32)> {
    let anchor_extents = ooxml::elements(anchor, "xdr:ext");
    let picture_extents = ooxml::elements(picture, "a:ext");
    let extent = anchor_extents
        .iter()
        .chain(picture_extents.iter())
        .find(|attributes| attributes.contains_key("cx") && attributes.contains_key("cy"))?;
    let width = extent.get("cx")?.parse::<u32>().ok()?;
    let height = extent.get("cy")?.parse::<u32>().ok()?;
    if width == 0 || height == 0 || width % EMUS_PER_PIXEL != 0 || height % EMUS_PER_PIXEL != 0 {
        return None;
    }
    let width = width / EMUS_PER_PIXEL;
    let height = height / EMUS_PER_PIXEL;
    (width > 0 && height > 0 && width <= 10_000 && height <= 10_000).then_some((width, height))
}

fn image_from_anchor(
    input_path: &str,
    anchor: &str,
    image_relationships: &BTreeMap<String, (String, String)>,
) -> Result<Option<(Value, String)>, ArtifactError> {
    let pictures = ooxml::blocks(anchor, "xdr:pic");
    if pictures.len() != 1 || !is_default_picture(&pictures[0]) {
        return Ok(None);
    }
    let picture = &pictures[0];
    let starts = ooxml::blocks(anchor, "xdr:from");
    let Some(start) = starts.first() else {
        return Ok(None);
    };
    let (Some(row), Some(column)) = (
        integer_text(start, "xdr:row"),
        integer_text(start, "xdr:col"),
    ) else {
        return Ok(None);
    };
    let (Some(row_offset), Some(column_offset)) = (
        pixel_offset(start, "xdr:rowOff"),
        pixel_offset(start, "xdr:colOff"),
    ) else {
        return Ok(None);
    };
    let Some((width, height)) = image_dimensions(picture, anchor) else {
        return Ok(None);
    };
    let blip_attributes = ooxml::elements(picture, "a:blip");
    let Some(relationship_id) = blip_attributes
        .first()
        .and_then(|attributes| attributes.get("r:embed"))
    else {
        return Ok(None);
    };
    let Some((media_path, mime_type)) = image_relationships.get(relationship_id) else {
        return Ok(None);
    };
    let file = fs::File::open(input_path).map_err(|error| {
        ArtifactError::new(
            "xlsx_read_error",
            format!("failed to read {input_path}: {error}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let Ok(mut entry) = archive.by_name(media_path) else {
        return Ok(None);
    };
    if entry.size() > MAX_IMAGE_BYTES {
        return Ok(None);
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .read_to_end(&mut bytes)
        .map_err(|error| ArtifactError::new("xlsx_read_error", error.to_string()))?;
    let signature_matches = if mime_type == "image/png" {
        bytes.starts_with(b"\x89PNG\r\n\x1a\n")
    } else {
        bytes.starts_with(b"\xff\xd8\xff")
    };
    if !signature_matches {
        return Ok(None);
    }
    let data_url = format!(
        "{mime_type};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    );
    let mut from = json!({ "row": row, "col": column });
    if row_offset > 0 {
        from["rowOffsetPx"] = json!(row_offset);
    }
    if column_offset > 0 {
        from["colOffsetPx"] = json!(column_offset);
    }
    Ok(Some((
        json!({
            "dataUrl": format!("data:{data_url}"),
            "anchor": {
                "from": from,
                "extent": { "widthPx": width, "heightPx": height },
            },
        }),
        media_path.clone(),
    )))
}

fn read_drawing_images(
    input_path: &str,
    drawing_path: &str,
) -> Result<DrawingImages, ArtifactError> {
    let drawing_xml = read_xlsx_zip_text(input_path, drawing_path)?.unwrap_or_default();
    let Some(parent) = Path::new(drawing_path).parent() else {
        return Ok(DrawingImages::default());
    };
    let Some(filename) = Path::new(drawing_path)
        .file_name()
        .and_then(|name| name.to_str())
    else {
        return Ok(DrawingImages::default());
    };
    let relationships_path = format!("{}/_rels/{filename}.rels", parent.display());
    let relationships = read_xlsx_zip_text(input_path, &relationships_path)?.unwrap_or_default();
    let mut image_relationships = BTreeMap::new();
    let mut all_relationships_supported = true;
    for relation in ooxml::elements(&relationships, "Relationship") {
        let (Some(id), Some(kind), Some(target)) = (
            relation.get("Id"),
            relation.get("Type"),
            relation.get("Target"),
        ) else {
            all_relationships_supported = false;
            continue;
        };
        if !kind.ends_with("/image")
            || relation
                .get("TargetMode")
                .is_some_and(|mode| !mode.eq_ignore_ascii_case("internal"))
        {
            all_relationships_supported = false;
            continue;
        }
        let media_path = ooxml::normalize_target(target, &parent.to_string_lossy());
        let mime_type = match Path::new(&media_path)
            .extension()
            .and_then(|extension| extension.to_str())
        {
            Some("png") => "image/png",
            Some("jpg") | Some("jpeg") => "image/jpeg",
            _ => {
                all_relationships_supported = false;
                continue;
            }
        };
        if image_relationships
            .insert(id.clone(), (media_path, mime_type.to_owned()))
            .is_some()
        {
            all_relationships_supported = false;
        }
    }
    let mut anchors = ooxml::blocks(&drawing_xml, "xdr:twoCellAnchor");
    anchors.extend(ooxml::blocks(&drawing_xml, "xdr:oneCellAnchor"));
    anchors.sort_by_key(|anchor| drawing_xml.find(anchor).unwrap_or(usize::MAX));
    let mut result = DrawingImages::default();
    let mut all_anchors_supported = !anchors.is_empty()
        && all_relationships_supported
        && !image_relationships.is_empty()
        && allowed_drawing_elements(&drawing_xml);
    for anchor in &anchors {
        match image_from_anchor(input_path, anchor, &image_relationships)? {
            Some((image, path)) => {
                result.images.push(image);
                result.supported_parts.insert(path);
            }
            None => all_anchors_supported = false,
        }
    }
    if all_anchors_supported {
        result.supported_parts.insert(drawing_path.to_owned());
        result.supported_parts.insert(relationships_path);
    } else {
        result.supported_parts.clear();
    }
    Ok(result)
}

pub(super) fn read_drawing_images_for_sheet(
    input_path: &str,
    drawing_path: &str,
) -> Result<Vec<Value>, ArtifactError> {
    Ok(read_drawing_images(input_path, drawing_path)?.images)
}

pub(super) fn supported_image_package_parts(
    input_path: &str,
) -> Result<BTreeSet<String>, ArtifactError> {
    let workbook = read_xlsx_zip_text(input_path, "xl/workbook.xml")?.unwrap_or_default();
    let sheet_count = ooxml::elements(&workbook, "sheet").len();
    let mut parts = BTreeSet::new();
    for sheet_index in 0..sheet_count {
        let relationship_path = format!("xl/worksheets/_rels/sheet{}.xml.rels", sheet_index + 1);
        let relationships = read_xlsx_zip_text(input_path, &relationship_path)?.unwrap_or_default();
        for relation in ooxml::elements(&relationships, "Relationship") {
            if !relation
                .get("Type")
                .is_some_and(|kind| kind.ends_with("/drawing"))
            {
                continue;
            }
            let Some(target) = relation.get("Target") else {
                continue;
            };
            let drawing_path = ooxml::normalize_target(target, "xl/worksheets");
            parts.extend(read_drawing_images(input_path, &drawing_path)?.supported_parts);
        }
    }
    Ok(parts)
}
