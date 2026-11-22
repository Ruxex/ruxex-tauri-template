use ruxex_artifact_common::ArtifactError;

use super::super::{escape_xml_attribute, escape_xml_text};

#[derive(Clone, Debug)]
pub(super) struct XmlElement {
    pub(super) name: String,
    pub(super) attributes: Vec<(String, String)>,
    pub(super) children: Vec<XmlContent>,
}

#[derive(Clone, Debug)]
pub(super) enum XmlContent {
    Element(XmlElement),
    Text(String),
    Raw(String),
}

#[derive(Clone, Debug)]
pub(super) struct XmlDocument {
    before_root: Vec<String>,
    pub(super) root: XmlElement,
    after_root: Vec<String>,
}

impl XmlElement {
    pub(super) fn local_name(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }

    pub(super) fn is_word(&self, local: &str) -> bool {
        self.name == format!("w:{local}") || self.name == local
    }

    pub(super) fn set_attr(&mut self, name: &str, value: impl Into<String>) {
        let value = value.into();
        if let Some((_, current)) = self.attributes.iter_mut().find(|(key, _)| key == name) {
            *current = value;
        } else {
            self.attributes.push((name.to_owned(), value));
        }
    }

    pub(super) fn child_indices(&self, local: &str) -> Vec<usize> {
        self.children
            .iter()
            .enumerate()
            .filter_map(|(index, child)| match child {
                XmlContent::Element(element) if element.is_word(local) => Some(index),
                _ => None,
            })
            .collect()
    }

    pub(super) fn first_child(&self, local: &str) -> Option<&XmlElement> {
        self.children.iter().find_map(|child| match child {
            XmlContent::Element(element) if element.is_word(local) => Some(element),
            _ => None,
        })
    }

    pub(super) fn first_child_mut(&mut self, local: &str) -> Option<&mut XmlElement> {
        self.children.iter_mut().find_map(|child| match child {
            XmlContent::Element(element) if element.is_word(local) => Some(element),
            _ => None,
        })
    }

    pub(super) fn text_content(&self) -> String {
        let mut text = String::new();
        self.append_text(&mut text);
        text
    }

    fn append_text(&self, text: &mut String) {
        if self.is_word("t") {
            for child in &self.children {
                if let XmlContent::Text(value) = child {
                    text.push_str(value);
                }
            }
            return;
        }
        for child in &self.children {
            match child {
                XmlContent::Element(element) => element.append_text(text),
                _ => {}
            }
        }
    }

    pub(super) fn ensure_child_ordered(&mut self, local: &str, order: &[&str]) -> &mut XmlElement {
        let existing = self.children.iter().position(
            |child| matches!(child, XmlContent::Element(element) if element.is_word(local)),
        );
        if let Some(index) = existing {
            return match &mut self.children[index] {
                XmlContent::Element(element) => element,
                _ => unreachable!(),
            };
        }
        let target_position = order.iter().position(|name| *name == local);
        let insertion_index = if local == "pPr" {
            0
        } else {
            self.children.iter().position(|child| {
            let XmlContent::Element(element) = child else {
                return false;
            };
            let current_position = order.iter().position(|name| *name == element.local_name());
            matches!((target_position, current_position), (Some(target), Some(current)) if current > target)
            }).unwrap_or(self.children.len())
        };
        self.children.insert(
            insertion_index,
            XmlContent::Element(XmlElement {
                name: format!("w:{local}"),
                attributes: Vec::new(),
                children: Vec::new(),
            }),
        );
        match &mut self.children[insertion_index] {
            XmlContent::Element(element) => element,
            _ => unreachable!(),
        }
    }
}

impl XmlDocument {
    pub(super) fn parse(xml: &str) -> Result<Self, ArtifactError> {
        use quick_xml::events::Event;
        let mut reader = quick_xml::Reader::from_str(xml);
        reader.config_mut().trim_text(false);
        reader.config_mut().check_end_names = true;
        let mut stack = Vec::<XmlElement>::new();
        let mut root = None::<XmlElement>;
        let mut before_root = Vec::new();
        let mut after_root = Vec::new();
        loop {
            let event = reader
                .read_event()
                .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
            match event {
                Event::Start(start) => stack.push(parse_element_start(&start, reader.decoder())?),
                Event::Empty(start) => {
                    let element = parse_element_start(&start, reader.decoder())?;
                    attach_element(element, &mut stack, &mut root)?;
                }
                Event::End(_) => {
                    let element = stack.pop().ok_or_else(|| {
                        ArtifactError::new("invalid_ooxml_xml", "unexpected XML closing tag")
                    })?;
                    attach_element(element, &mut stack, &mut root)?;
                }
                Event::Text(text) => {
                    let decoded = text.decode().map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let decoded = quick_xml::escape::unescape(&decoded).map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(XmlContent::Text(decoded.into_owned()));
                    } else if root.is_none() {
                        before_root.push(escape_xml_text(&decoded));
                    } else {
                        after_root.push(escape_xml_text(&decoded));
                    }
                }
                Event::CData(data) => {
                    let decoded = data.decode().map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    attach_raw(
                        format!("<![CDATA[{decoded}]]>"),
                        &mut stack,
                        root.is_some(),
                        &mut before_root,
                        &mut after_root,
                    );
                }
                Event::Comment(comment) => {
                    let value = comment.decode().map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    attach_raw(
                        format!("<!--{value}-->"),
                        &mut stack,
                        root.is_some(),
                        &mut before_root,
                        &mut after_root,
                    );
                }
                Event::Decl(declaration) => attach_raw(
                    format!("<?{}?>", String::from_utf8_lossy(declaration.as_ref())),
                    &mut stack,
                    root.is_some(),
                    &mut before_root,
                    &mut after_root,
                ),
                Event::PI(instruction) => attach_raw(
                    format!("<?{}?>", String::from_utf8_lossy(instruction.as_ref())),
                    &mut stack,
                    root.is_some(),
                    &mut before_root,
                    &mut after_root,
                ),
                Event::DocType(declaration) => attach_raw(
                    format!(
                        "<!DOCTYPE{}>",
                        String::from_utf8_lossy(declaration.as_ref())
                    ),
                    &mut stack,
                    root.is_some(),
                    &mut before_root,
                    &mut after_root,
                ),
                Event::GeneralRef(reference) => {
                    let name = reference.decode().map_err(|error| {
                        ArtifactError::new("invalid_ooxml_xml", error.to_string())
                    })?;
                    let decoded = match name.as_ref() {
                        "amp" => "&".to_owned(),
                        "lt" => "<".to_owned(),
                        "gt" => ">".to_owned(),
                        "apos" => "'".to_owned(),
                        "quot" => "\"".to_owned(),
                        _ => format!("&{name};"),
                    };
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(XmlContent::Text(decoded));
                    }
                }
                Event::Eof => break,
            }
        }
        if !stack.is_empty() {
            return Err(ArtifactError::new(
                "invalid_ooxml_xml",
                "XML contains unclosed elements",
            ));
        }
        Ok(Self {
            before_root,
            root: root.ok_or_else(|| {
                ArtifactError::new("invalid_ooxml_xml", "XML document has no root element")
            })?,
            after_root,
        })
    }

    pub(super) fn to_xml(&self) -> String {
        let mut xml = self.before_root.join("");
        write_element(&self.root, &mut xml);
        xml.push_str(&self.after_root.join(""));
        xml
    }
}

fn parse_element_start(
    start: &quick_xml::events::BytesStart<'_>,
    decoder: quick_xml::encoding::Decoder,
) -> Result<XmlElement, ArtifactError> {
    let name = std::str::from_utf8(start.name().as_ref())
        .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
        .to_owned();
    let mut attributes = Vec::new();
    for attribute in start.attributes().with_checks(true) {
        let attribute = attribute
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?;
        let key = std::str::from_utf8(attribute.key.as_ref())
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
            .to_owned();
        let value = attribute
            .decode_and_unescape_value(decoder)
            .map_err(|error| ArtifactError::new("invalid_ooxml_xml", error.to_string()))?
            .into_owned();
        attributes.push((key, value));
    }
    Ok(XmlElement {
        name,
        attributes,
        children: Vec::new(),
    })
}

fn attach_element(
    element: XmlElement,
    stack: &mut [XmlElement],
    root: &mut Option<XmlElement>,
) -> Result<(), ArtifactError> {
    if let Some(parent) = stack.last_mut() {
        parent.children.push(XmlContent::Element(element));
    } else if root.replace(element).is_some() {
        return Err(ArtifactError::new(
            "invalid_ooxml_xml",
            "XML document contains multiple root elements",
        ));
    }
    Ok(())
}

fn attach_raw(
    value: String,
    stack: &mut [XmlElement],
    has_root: bool,
    before_root: &mut Vec<String>,
    after_root: &mut Vec<String>,
) {
    if let Some(parent) = stack.last_mut() {
        parent.children.push(XmlContent::Raw(value));
    } else if has_root {
        after_root.push(value);
    } else {
        before_root.push(value);
    }
}

fn write_element(element: &XmlElement, xml: &mut String) {
    xml.push('<');
    xml.push_str(&element.name);
    for (name, value) in &element.attributes {
        xml.push(' ');
        xml.push_str(name);
        xml.push_str("=\"");
        xml.push_str(&escape_xml_attribute(value));
        xml.push('"');
    }
    if element.children.is_empty() {
        xml.push_str("/>");
        return;
    }
    xml.push('>');
    for child in &element.children {
        match child {
            XmlContent::Element(child) => write_element(child, xml),
            XmlContent::Text(text) => xml.push_str(&escape_xml_text(text)),
            XmlContent::Raw(raw) => xml.push_str(raw),
        }
    }
    xml.push_str("</");
    xml.push_str(&element.name);
    xml.push('>');
}

pub(super) fn collect_element_paths(
    element: &XmlElement,
    local: &str,
    path: &mut Vec<usize>,
    found: &mut Vec<Vec<usize>>,
) {
    if element.is_word(local) {
        found.push(path.clone());
    }
    for (index, child) in element.children.iter().enumerate() {
        if let XmlContent::Element(child) = child {
            path.push(index);
            collect_element_paths(child, local, path, found);
            path.pop();
        }
    }
}

pub(super) fn element_at_path<'a>(root: &'a XmlElement, path: &[usize]) -> Option<&'a XmlElement> {
    let mut current = root;
    for index in path {
        let XmlContent::Element(element) = current.children.get(*index)? else {
            return None;
        };
        current = element;
    }
    Some(current)
}

pub(super) fn element_at_path_mut<'a>(
    root: &'a mut XmlElement,
    path: &[usize],
) -> Option<&'a mut XmlElement> {
    let mut current = root;
    for index in path {
        let XmlContent::Element(element) = current.children.get_mut(*index)? else {
            return None;
        };
        current = element;
    }
    Some(current)
}
