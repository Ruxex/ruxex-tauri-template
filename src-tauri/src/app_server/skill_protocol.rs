use std::path::{Path, PathBuf};

use ruxex::desktop::protocol::ClientRequest;
use serde_json::Value;

pub(super) fn desktop_skill_policy_request(
    name: &str,
    index: usize,
) -> Result<ClientRequest, serde_json::Error> {
    serde_json::from_value(serde_json::json!({
        "method": "skills/config/write",
        "id": format!("desktop-skill-policy-{index}"),
        "params": {"name": name, "enabled": false}
    }))
}

pub(super) fn desktop_default_skill_config_request(
    path: &Path,
    enabled: bool,
    index: usize,
) -> Result<ClientRequest, serde_json::Error> {
    serde_json::from_value(serde_json::json!({
        "method": "skills/config/write",
        "id": format!("desktop-goblin-skill-policy-{index}"),
        "params": {"path": path.to_string_lossy(), "enabled": enabled}
    }))
}

pub(super) fn desktop_skills_list_request() -> Result<ClientRequest, serde_json::Error> {
    serde_json::from_value(serde_json::json!({
        "method": "skills/list",
        "id": "desktop-goblin-skill-list",
        "params": {}
    }))
}

pub(super) fn effective_desktop_skill_policy_state(response: &Value) -> Option<bool> {
    response.get("effectiveEnabled").and_then(Value::as_bool)
}

pub(super) fn desktop_vendored_skills_request(
    root: &Path,
    user_roots: &[PathBuf],
) -> Result<ClientRequest, serde_json::Error> {
    let mut roots = vec![root.to_string_lossy().into_owned()];
    for user_root in user_roots {
        let path = user_root.to_string_lossy().into_owned();
        if !roots.contains(&path) {
            roots.push(path);
        }
    }
    serde_json::from_value(serde_json::json!({
        "method": "skills/extraRoots/set",
        "id": "desktop-vendored-skills",
        "params": { "extraRoots": roots }
    }))
}

pub(super) fn desktop_user_skill_roots_from_request(
    request: &ClientRequest,
    vendored_root: &Path,
) -> Result<Option<Vec<PathBuf>>, serde_json::Error> {
    if request.method_name() != "skills/extraRoots/set" {
        return Ok(None);
    }
    let value = serde_json::to_value(request)?;
    let roots = value
        .get("params")
        .and_then(|params| params.get("extraRoots"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(PathBuf::from)
        .filter(|path| path != vendored_root)
        .fold(Vec::new(), |mut unique, path| {
            if !unique.contains(&path) {
                unique.push(path);
            }
            unique
        });
    Ok(Some(roots))
}
