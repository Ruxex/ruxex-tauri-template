use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::Serialize;

use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

const MAX_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceExplorerEntry {
    file_name: String,
    is_directory: bool,
    is_file: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceExplorerFile {
    data_base64: String,
    too_large: bool,
}

#[tauri::command]
pub(crate) async fn workspace_explorer_read_directory(
    workspace: String,
    path: String,
) -> CommandResult<Vec<WorkspaceExplorerEntry>> {
    tauri::async_runtime::spawn_blocking(move || read_directory_sync(&workspace, &path))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read workspace directory on a blocking worker: {error}"),
            )
        })?
}

#[tauri::command]
pub(crate) async fn workspace_explorer_read_file(
    workspace: String,
    path: String,
) -> CommandResult<WorkspaceExplorerFile> {
    tauri::async_runtime::spawn_blocking(move || read_file_sync(&workspace, &path))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read workspace file on a blocking worker: {error}"),
            )
        })?
}

fn read_directory_sync(workspace: &str, path: &str) -> CommandResult<Vec<WorkspaceExplorerEntry>> {
    let root = canonical_workspace(workspace)?;
    let directory = resolve_workspace_path(&root, path)?;
    if !directory.is_dir() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer path must be a directory",
        ));
    }

    let entries = fs::read_dir(directory).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to read workspace directory: {error}"),
        )
    })?;
    let mut result = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read workspace directory entry: {error}"),
            )
        })?;
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let (is_directory, is_file) = match entry.path().canonicalize() {
            Ok(canonical) if canonical.starts_with(&root) => match fs::metadata(canonical) {
                Ok(metadata) => (metadata.is_dir(), metadata.is_file()),
                Err(_) => (false, false),
            },
            _ => (false, false),
        };
        result.push(WorkspaceExplorerEntry {
            file_name,
            is_directory,
            is_file,
        });
    }
    Ok(result)
}

fn read_file_sync(workspace: &str, path: &str) -> CommandResult<WorkspaceExplorerFile> {
    let root = canonical_workspace(workspace)?;
    let canonical = resolve_workspace_path(&root, path)?;
    let file = fs::File::open(&canonical).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to open workspace file: {error}"),
        )
    })?;
    let metadata = file.metadata().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to inspect workspace file: {error}"),
        )
    })?;
    if !metadata.is_file() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer path must be a regular file",
        ));
    }
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Ok(WorkspaceExplorerFile {
            data_base64: String::new(),
            too_large: true,
        });
    }

    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_PREVIEW_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read workspace file: {error}"),
            )
        })?;
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Ok(WorkspaceExplorerFile {
            data_base64: String::new(),
            too_large: true,
        });
    }

    Ok(WorkspaceExplorerFile {
        data_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        too_large: false,
    })
}

fn canonical_workspace(workspace: &str) -> CommandResult<PathBuf> {
    let requested = Path::new(workspace);
    if !requested.is_absolute() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer root must be an absolute path",
        ));
    }
    let root = requested.canonicalize().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("workspace explorer root cannot be opened: {error}"),
        )
    })?;
    if !root.is_dir() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer root must be a directory",
        ));
    }
    Ok(root)
}

fn resolve_workspace_path(root: &Path, path: &str) -> CommandResult<PathBuf> {
    let requested = Path::new(path);
    if !requested.is_absolute() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer path must be absolute",
        ));
    }
    let canonical = requested.canonicalize().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("workspace explorer path cannot be opened: {error}"),
        )
    })?;
    if !canonical.starts_with(root) {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace explorer path must stay inside the selected workspace",
        ));
    }
    Ok(canonical)
}
