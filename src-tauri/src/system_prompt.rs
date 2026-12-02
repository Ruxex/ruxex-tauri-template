use std::fs;
use std::path::Path;

use crate::desktop::ruxex_home;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

const SYSTEM_PROMPT_FILE: &str = "system_prompt.md";
const MAX_SYSTEM_PROMPT_BYTES: usize = 128 * 1024;

#[tauri::command]
pub(crate) async fn system_prompt_read() -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(system_prompt_read_sync)
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read system prompt on a blocking worker: {error}"),
            )
        })?
}

fn system_prompt_read_sync() -> CommandResult<String> {
    let home = ruxex_home()
        .map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    read_system_prompt(&home)
}

pub(crate) async fn system_prompt_for_new_thread() -> CommandResult<Option<String>> {
    let prompt = tauri::async_runtime::spawn_blocking(system_prompt_read_sync)
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read system prompt on a blocking worker: {error}"),
            )
        })??;
    Ok((!prompt.trim().is_empty()).then_some(prompt))
}

#[tauri::command]
pub(crate) async fn system_prompt_update(prompt: String) -> CommandResult<()> {
    if prompt.len() > MAX_SYSTEM_PROMPT_BYTES {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "system prompt exceeds the 128 KiB limit",
        ));
    }

    tauri::async_runtime::spawn_blocking(move || {
        let home = ruxex_home()
            .map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
        write_system_prompt(&home, &prompt)
    })
    .await
    .map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to save system prompt on a blocking worker: {error}"),
        )
    })?
}

fn read_system_prompt(home: &Path) -> CommandResult<String> {
    match fs::read_to_string(home.join(SYSTEM_PROMPT_FILE)) {
        Ok(prompt) => Ok(prompt),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to read system prompt: {error}"),
        )),
    }
}

fn write_system_prompt(home: &Path, prompt: &str) -> CommandResult<()> {
    fs::create_dir_all(home).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to create Ruxex data directory: {error}"),
        )
    })?;

    let path = home.join(SYSTEM_PROMPT_FILE);
    fs::write(&path, prompt).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to save system prompt: {error}"),
        )
    })
}
