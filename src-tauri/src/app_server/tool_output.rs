use std::collections::VecDeque;

use serde_json::{Map, Value};

const MAX_PREVIEW_CHARS: usize = 300;
const HEAD_CHARS: usize = 150;
const TAIL_CHARS: usize = 149;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct OutputPreview {
    pub text: String,
    pub truncated: bool,
    pub head: String,
    pub tail: String,
}

#[derive(Default)]
pub(super) struct BoundedOutput {
    head: String,
    head_len: usize,
    tail: VecDeque<char>,
    char_count: usize,
}

impl BoundedOutput {
    pub(super) fn push(&mut self, text: &str) {
        for character in text.chars() {
            self.char_count = self.char_count.saturating_add(1);
            if self.head_len < HEAD_CHARS {
                self.head.push(character);
                self.head_len += 1;
            } else {
                self.tail.push_back(character);
                if self.tail.len() > HEAD_CHARS {
                    self.tail.pop_front();
                }
            }
        }
    }

    pub(super) fn preview(&self) -> OutputPreview {
        let truncated = self.char_count > MAX_PREVIEW_CHARS;
        let tail = if truncated {
            self.tail
                .iter()
                .rev()
                .take(TAIL_CHARS)
                .copied()
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<String>()
        } else {
            self.tail.iter().copied().collect::<String>()
        };
        OutputPreview {
            text: if truncated {
                format!("{}…{}", self.head, tail)
            } else {
                format!("{}{}", self.head, tail)
            },
            truncated,
            head: self.head.clone(),
            tail,
        }
    }
}

pub(super) fn bounded_preview(text: &str) -> OutputPreview {
    let mut output = BoundedOutput::default();
    output.push(text);
    output.preview()
}

pub(super) fn project_tool_outputs(value: &mut Value) {
    match value {
        Value::Array(values) => {
            for value in values {
                project_tool_outputs(value);
            }
        }
        Value::Object(object) => {
            if is_thread_item(object) {
                project_thread_item(object);
                return;
            }
            for key in [
                "response",
                "thread",
                "turns",
                "data",
                "items",
                "item",
                "entries",
                "initialTurnsPage",
                "turn",
                "params",
            ] {
                if let Some(value) = object.get_mut(key) {
                    project_tool_outputs(value);
                }
            }
        }
        _ => {}
    }
}

fn is_thread_item(object: &Map<String, Value>) -> bool {
    let Some(item_type) = object.get("type").and_then(Value::as_str) else {
        return false;
    };
    object.get("id").and_then(Value::as_str).is_some()
        && matches!(
            item_type,
            "userMessage"
                | "hookPrompt"
                | "agentMessage"
                | "functionCallOutput"
                | "plan"
                | "reasoning"
                | "commandExecution"
                | "fileChange"
                | "mcpToolCall"
                | "dynamicToolCall"
                | "collabAgentToolCall"
                | "subAgentActivity"
                | "webSearch"
                | "imageView"
                | "sleep"
                | "imageGeneration"
                | "enteredReviewMode"
                | "exitedReviewMode"
                | "contextCompaction"
        )
}

fn project_thread_item(object: &mut Map<String, Value>) {
    let item_type = object
        .get("type")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let artifact = (item_type.as_deref() == Some("commandExecution"))
        .then(|| object.get("aggregatedOutput").and_then(Value::as_str))
        .flatten()
        .and_then(find_artifact_metadata);
    let (preview, output_file_count) = match item_type.as_deref() {
        Some("commandExecution") => (
            object
                .get("aggregatedOutput")
                .and_then(Value::as_str)
                .map(str::to_owned),
            None,
        ),
        Some("fileChange") => {
            let changes = object.get("changes").and_then(Value::as_array);
            let preview = changes.map(|changes| {
                changes
                    .iter()
                    .filter_map(|change| serde_json::to_string(change).ok())
                    .collect::<Vec<_>>()
                    .join("\n")
            });
            (preview, changes.map(Vec::len))
        }
        Some("mcpToolCall") => (
            object
                .get("result")
                .filter(|value| !value.is_null())
                .or_else(|| object.get("error").filter(|value| !value.is_null()))
                .and_then(|value| serde_json::to_string(value).ok()),
            None,
        ),
        Some("dynamicToolCall") => (
            object
                .get("contentItems")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter(|item| {
                            item.get("type").and_then(Value::as_str) == Some("inputText")
                        })
                        .filter_map(|item| item.get("text").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("\n")
                }),
            None,
        ),
        Some("functionCallOutput") => (
            object
                .get("output")
                .filter(|value| !value.is_null())
                .and_then(|value| match value {
                    Value::String(text) => Some(text.clone()),
                    _ => serde_json::to_string(value).ok(),
                }),
            None,
        ),
        Some("webSearch") => (
            object
                .get("results")
                .filter(|value| !value.is_null())
                .and_then(|value| serde_json::to_string(value).ok()),
            None,
        ),
        Some("imageGeneration") => (
            object
                .get("result")
                .and_then(Value::as_str)
                .map(str::to_owned),
            None,
        ),
        _ => return,
    };

    let Some(preview) = preview.filter(|preview| !preview.is_empty()) else {
        return;
    };
    let preview = bounded_preview(&preview);
    object.insert("toolOutputPreview".to_owned(), preview_value(preview));
    if let Some(artifact) = artifact {
        object.insert("toolOutputArtifact".to_owned(), artifact);
    }

    match item_type.as_deref() {
        Some("commandExecution") => {
            object.insert("aggregatedOutput".to_owned(), Value::Null);
        }
        Some("fileChange") => {
            object.insert("changes".to_owned(), Value::Array(Vec::new()));
            if let Some(count) = output_file_count {
                object.insert("toolOutputFileCount".to_owned(), Value::from(count));
            }
        }
        Some("mcpToolCall") => {
            object.insert("result".to_owned(), Value::Null);
            object.insert("error".to_owned(), Value::Null);
        }
        Some("dynamicToolCall") => {
            let content_items_empty = if let Some(items) =
                object.get_mut("contentItems").and_then(Value::as_array_mut)
            {
                items.retain(|item| item.get("type").and_then(Value::as_str) != Some("inputText"));
                items.is_empty()
            } else {
                false
            };
            if content_items_empty {
                object.insert("contentItems".to_owned(), Value::Null);
            }
        }
        Some("functionCallOutput") => {
            object.insert("output".to_owned(), Value::Null);
        }
        Some("webSearch") => {
            object.insert("results".to_owned(), Value::Null);
        }
        Some("imageGeneration") => {
            object.insert("result".to_owned(), Value::String(String::new()));
        }
        _ => {}
    }
}

fn find_artifact_metadata(output: &str) -> Option<Value> {
    for line in output.lines().rev() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let artifact_path = value
            .get("artifactPath")
            .and_then(Value::as_str)
            .or_else(|| value.get("output").and_then(Value::as_str));
        let artifact_format = value.get("format").and_then(Value::as_str);
        if let (Some(path), Some(format)) = (artifact_path, artifact_format) {
            return Some(serde_json::json!({
                "artifactPath": path,
                "artifactFormat": format,
            }));
        }
    }
    None
}

fn preview_value(preview: OutputPreview) -> Value {
    serde_json::json!({
        "text": preview.text,
        "truncated": preview.truncated,
    })
}
