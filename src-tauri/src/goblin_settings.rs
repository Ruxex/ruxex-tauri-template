use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

const SETTINGS_FILE: &str = "goblin-mode.json";
const SETTINGS_BACKUP_FILE: &str = ".goblin-mode.backup";

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct GoblinSettings {
    pub enabled: bool,
    goblin_threads: BTreeSet<String>,
}

#[derive(Clone)]
pub(crate) struct GoblinSettingsState {
    home: PathBuf,
    settings: Arc<Mutex<GoblinSettings>>,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoblinSettingsResponse {
    enabled: bool,
}

impl GoblinSettingsState {
    pub(crate) fn new(home: PathBuf) -> Self {
        let settings = read_settings(&home);
        Self {
            home,
            settings: Arc::new(Mutex::new(settings)),
        }
    }

    fn update<T>(&self, update: impl FnOnce(&mut GoblinSettings) -> T) -> CommandResult<T> {
        let mut settings = self.settings.lock().map_err(|_| {
            command_error(
                DesktopAppServerErrorKind::Lifecycle,
                "Goblin settings lock is unavailable",
            )
        })?;
        let mut next_settings = settings.clone();
        let result = update(&mut next_settings);
        write_settings(&self.home, &next_settings)?;
        *settings = next_settings;
        Ok(result)
    }
}

#[tauri::command]
pub(crate) fn goblin_settings_read(
    state: State<'_, GoblinSettingsState>,
) -> CommandResult<GoblinSettingsResponse> {
    let settings = state.settings.lock().map_err(|_| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            "Goblin settings lock is unavailable",
        )
    })?;
    Ok(GoblinSettingsResponse {
        enabled: settings.enabled,
    })
}

#[tauri::command]
pub(crate) async fn goblin_settings_update(
    enabled: bool,
    state: State<'_, GoblinSettingsState>,
) -> CommandResult<GoblinSettingsResponse> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.update(|settings| settings.enabled = enabled))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to save Goblin settings on a blocking worker: {error}"),
            )
        })??;
    Ok(GoblinSettingsResponse { enabled })
}

#[tauri::command]
pub(crate) fn goblin_thread_is_marked(
    thread_id: String,
    state: State<'_, GoblinSettingsState>,
) -> CommandResult<bool> {
    let settings = state.settings.lock().map_err(|_| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            "Goblin settings lock is unavailable",
        )
    })?;
    Ok(settings.goblin_threads.contains(&thread_id))
}

#[tauri::command]
pub(crate) async fn goblin_thread_mark(
    thread_id: String,
    state: State<'_, GoblinSettingsState>,
) -> CommandResult<()> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.update(|settings| {
            settings.goblin_threads.insert(thread_id);
        })
    })
    .await
    .map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to save Goblin thread state on a blocking worker: {error}"),
        )
    })?
}

fn read_settings(home: &Path) -> GoblinSettings {
    let settings_path = home.join(SETTINGS_FILE);
    let backup_path = home.join(SETTINGS_BACKUP_FILE);
    match read_settings_file(&settings_path) {
        Ok(Some(settings)) => settings,
        Ok(None) => match read_settings_file(&backup_path) {
            Ok(Some(settings)) => settings,
            Ok(None) => GoblinSettings::default(),
            Err(error) => {
                eprintln!("failed to read Goblin settings backup: {error}");
                GoblinSettings::default()
            }
        },
        Err(primary_error) => match read_settings_file(&backup_path) {
            Ok(Some(settings)) => {
                preserve_corrupt_settings(&settings_path);
                eprintln!("Goblin settings were recovered from a backup: {primary_error}");
                settings
            }
            Ok(None) | Err(_) => {
                preserve_corrupt_settings(&settings_path);
                eprintln!("Goblin settings could not be read; starting with Goblin Mode off: {primary_error}");
                GoblinSettings::default()
            }
        },
    }
}

fn read_settings_file(path: &Path) -> Result<Option<GoblinSettings>, String> {
    match fs::read_to_string(path) {
        Ok(value) => serde_json::from_str(&value)
            .map(Some)
            .map_err(|error| format!("failed to parse {}: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("failed to read {}: {error}", path.display())),
    }
}

fn preserve_corrupt_settings(path: &Path) {
    if !path.exists() {
        return;
    }
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let corrupt_path = path.with_extension(format!("json.corrupt-{timestamp}"));
    if let Err(error) = fs::rename(path, &corrupt_path) {
        eprintln!("failed to preserve corrupt Goblin settings at {}: {error}", path.display());
    }
}

fn write_settings(home: &Path, settings: &GoblinSettings) -> CommandResult<()> {
    fs::create_dir_all(home).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to create Ruxex data directory: {error}"),
        )
    })?;
    let serialized = serde_json::to_vec_pretty(settings).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to serialize Goblin settings: {error}"),
        )
    })?;
    let path = home.join(SETTINGS_FILE);
    let temporary_path = home.join(format!(".goblin-mode.{}.tmp", std::process::id()));
    let mut temporary_file = fs::File::create(&temporary_path).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to create Goblin settings temporary file: {error}"),
        )
    })?;
    temporary_file.write_all(&serialized).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to write Goblin settings temporary file: {error}"),
        )
    })?;
    temporary_file.sync_all().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to sync Goblin settings temporary file: {error}"),
        )
    })?;
    drop(temporary_file);

    replace_settings_file(&temporary_path, &path, &home.join(SETTINGS_BACKUP_FILE))?;
    #[cfg(unix)]
    if let Ok(directory) = fs::File::open(home) {
        let _ = directory.sync_all();
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace_settings_file(temporary: &Path, target: &Path, _backup: &Path) -> CommandResult<()> {
    fs::rename(temporary, target).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to replace Goblin settings: {error}"),
        )
    })
}

#[cfg(windows)]
fn replace_settings_file(temporary: &Path, target: &Path, backup: &Path) -> CommandResult<()> {
    if target.exists() {
        if backup.exists() {
            fs::remove_file(backup).map_err(|error| {
                command_error(
                    DesktopAppServerErrorKind::Initialization,
                    format!("failed to clear old Goblin settings backup: {error}"),
                )
            })?;
        }
        fs::rename(target, backup).map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to preserve previous Goblin settings: {error}"),
            )
        })?;
        if let Err(error) = fs::rename(temporary, target) {
            let _ = fs::rename(backup, target);
            return Err(command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to replace Goblin settings: {error}"),
            ));
        }
        let _ = fs::remove_file(backup);
        Ok(())
    } else {
        fs::rename(temporary, target).map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to replace Goblin settings: {error}"),
            )
        })
    }
}
