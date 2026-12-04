use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Deserializer, Serialize};
use tauri::State;

use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

const SETTINGS_FILE: &str = "goblin-mode.json";
const SETTINGS_BACKUP_FILE: &str = ".goblin-mode.backup";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum GoblinDefaultSkillMode {
    ForceOn,
    ForceOff,
}

impl<'de> Deserialize<'de> for GoblinDefaultSkillMode {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        enum StoredGoblinDefaultSkillMode {
            ForceOn,
            Inherit,
            ForceOff,
        }

        Ok(match StoredGoblinDefaultSkillMode::deserialize(deserializer)? {
            StoredGoblinDefaultSkillMode::ForceOn => Self::ForceOn,
            StoredGoblinDefaultSkillMode::Inherit | StoredGoblinDefaultSkillMode::ForceOff => {
                Self::ForceOff
            }
        })
    }
}

fn default_skill_modes() -> BTreeMap<String, GoblinDefaultSkillMode> {
    [
        ("web-browsing", GoblinDefaultSkillMode::ForceOn),
        ("browser-control", GoblinDefaultSkillMode::ForceOff),
        ("office-documents", GoblinDefaultSkillMode::ForceOn),
        ("office-pdf", GoblinDefaultSkillMode::ForceOn),
        ("office-presentations", GoblinDefaultSkillMode::ForceOn),
        ("office-spreadsheets", GoblinDefaultSkillMode::ForceOn),
        ("requirements-planning", GoblinDefaultSkillMode::ForceOff),
        ("imagegen", GoblinDefaultSkillMode::ForceOn),
        ("review-agent", GoblinDefaultSkillMode::ForceOn),
        ("skill-creator", GoblinDefaultSkillMode::ForceOff),
        ("skill-installer", GoblinDefaultSkillMode::ForceOff),
        ("plugin-creator", GoblinDefaultSkillMode::ForceOff),
    ]
    .into_iter()
    .map(|(name, mode)| (name.to_string(), mode))
    .collect()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoblinSettings {
    pub enabled: bool,
    pub force_full_access: bool,
    pub dev_instructions: bool,
    pub high_reasoning_effort: bool,
    pub(crate) default_skill_modes: BTreeMap<String, GoblinDefaultSkillMode>,
    pub(crate) normal_skill_enabled: BTreeMap<String, bool>,
    pub(crate) goblin_threads: BTreeSet<String>,
}

impl<'de> Deserialize<'de> for GoblinSettings {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        #[derive(Default, Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct StoredGoblinSettings {
            enabled: Option<bool>,
            force_full_access: Option<bool>,
            dev_instructions: Option<bool>,
            additional_instructions: Option<bool>,
            review_on_completion: Option<bool>,
            high_reasoning_effort: Option<bool>,
            default_skill_modes: Option<BTreeMap<String, GoblinDefaultSkillMode>>,
            normal_skill_enabled: Option<BTreeMap<String, bool>>,
            goblin_threads: Option<BTreeSet<String>>,
        }

        let stored = StoredGoblinSettings::deserialize(deserializer)?;
        let dev_instructions = stored.dev_instructions.unwrap_or_else(|| {
            match (stored.additional_instructions, stored.review_on_completion) {
                // Preserve an explicit opt-out when migrating the two legacy toggles.
                (Some(additional), Some(review)) => additional && review,
                (Some(additional), None) => additional,
                (None, Some(review)) => review,
                (None, None) => true,
            }
        });

        let mut default_skill_modes = default_skill_modes();
        if let Some(stored_modes) = stored.default_skill_modes {
            default_skill_modes.extend(stored_modes);
        }
        let normal_skill_enabled = stored.normal_skill_enabled.unwrap_or_default();

        Ok(Self {
            enabled: stored.enabled.unwrap_or(false),
            force_full_access: stored.force_full_access.unwrap_or(true),
            dev_instructions,
            high_reasoning_effort: stored.high_reasoning_effort.unwrap_or(true),
            default_skill_modes,
            normal_skill_enabled,
            goblin_threads: stored.goblin_threads.unwrap_or_default(),
        })
    }
}

impl Default for GoblinSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            force_full_access: true,
            dev_instructions: true,
            high_reasoning_effort: true,
            default_skill_modes: default_skill_modes(),
            normal_skill_enabled: BTreeMap::new(),
            goblin_threads: BTreeSet::new(),
        }
    }
}

#[derive(Clone)]
pub(crate) struct GoblinSettingsState {
    home: PathBuf,
    settings: Arc<Mutex<GoblinSettings>>,
    pub(crate) update_lock: Arc<tauri::async_runtime::Mutex<()>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoblinSettingsResponse {
    enabled: bool,
    force_full_access: bool,
    dev_instructions: bool,
    high_reasoning_effort: bool,
    default_skill_modes: BTreeMap<String, GoblinDefaultSkillMode>,
}

impl From<&GoblinSettings> for GoblinSettingsResponse {
    fn from(settings: &GoblinSettings) -> Self {
        Self {
            enabled: settings.enabled,
            force_full_access: settings.force_full_access,
            dev_instructions: settings.dev_instructions,
            high_reasoning_effort: settings.high_reasoning_effort,
            default_skill_modes: settings.default_skill_modes.clone(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct GoblinSettingsPatch {
    enabled: Option<bool>,
    force_full_access: Option<bool>,
    dev_instructions: Option<bool>,
    high_reasoning_effort: Option<bool>,
    default_skill_modes: Option<BTreeMap<String, GoblinDefaultSkillMode>>,
}

impl GoblinSettingsState {
    pub(crate) fn new(home: PathBuf) -> Self {
        let settings = read_settings(&home);
        Self {
            home,
            settings: Arc::new(Mutex::new(settings)),
            update_lock: Arc::new(tauri::async_runtime::Mutex::new(())),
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

    pub(crate) fn snapshot(&self) -> CommandResult<GoblinSettings> {
        self.settings
            .lock()
            .map(|settings| settings.clone())
            .map_err(|_| {
                command_error(
                    DesktopAppServerErrorKind::Lifecycle,
                    "Goblin settings lock is unavailable",
                )
            })
    }

    pub(crate) fn replace(&self, settings: GoblinSettings) -> CommandResult<()> {
        let mut current = self.settings.lock().map_err(|_| {
            command_error(
                DesktopAppServerErrorKind::Lifecycle,
                "Goblin settings lock is unavailable",
            )
        })?;
        write_settings(&self.home, &settings)?;
        *current = settings;
        Ok(())
    }

    pub(crate) async fn replace_async(&self, settings: GoblinSettings) -> CommandResult<()> {
        let state = self.clone();
        tauri::async_runtime::spawn_blocking(move || state.replace(settings))
            .await
            .map_err(|error| {
                command_error(
                    DesktopAppServerErrorKind::Initialization,
                    format!("failed to save Goblin settings on a blocking worker: {error}"),
                )
            })?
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
    Ok(GoblinSettingsResponse::from(&*settings))
}

#[tauri::command]
pub(crate) async fn goblin_settings_update(
    patch: GoblinSettingsPatch,
    state: State<'_, GoblinSettingsState>,
    app_server: State<'_, crate::app_server::AppServerState>,
) -> CommandResult<GoblinSettingsResponse> {
    let state = state.inner().clone();
    let app_server = app_server.inner();
    let _update_guard = state.update_lock.lock().await;
    let previous = state.snapshot()?;
    let mut next = previous.clone();
    if let Some(enabled) = patch.enabled {
        next.enabled = enabled;
    }
    if let Some(force_full_access) = patch.force_full_access {
        next.force_full_access = force_full_access;
    }
    if let Some(dev_instructions) = patch.dev_instructions {
        next.dev_instructions = dev_instructions;
    }
    if let Some(high_reasoning_effort) = patch.high_reasoning_effort {
        next.high_reasoning_effort = high_reasoning_effort;
    }
    if let Some(default_skill_modes) = patch.default_skill_modes {
        next.default_skill_modes.extend(default_skill_modes);
    }

    let active_skill_policy_changed = previous.enabled
        && next.enabled
        && previous.default_skill_modes != next.default_skill_modes;
    let rollback =
        crate::app_server::reconcile_goblin_skill_settings_if_ready(&app_server, &mut next).await?;
    if active_skill_policy_changed && rollback.is_none() {
        return Err(command_error(
            DesktopAppServerErrorKind::Connection,
            "cannot update the active Goblin Skill policy while App Server is not configured",
        ));
    }
    if let Err(error) = state.replace_async(next.clone()).await {
        if let Some(rollback) = rollback {
            if let Err(rollback_error) = crate::app_server::rollback_goblin_skill_changes(
                &rollback.request_handle,
                &rollback.changes,
            )
            .await
            {
                return Err(command_error(
                    DesktopAppServerErrorKind::Server,
                    format!(
                        "{}; failed to restore Skills after saving Goblin settings failed: {}",
                        error.message, rollback_error.message
                    ),
                ));
            }
        }
        return Err(error);
    }

    Ok(GoblinSettingsResponse::from(&next))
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
    let update_lock = state.update_lock.clone();
    let _update_guard = update_lock.lock().await;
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
                eprintln!(
                    "Goblin settings could not be read; starting with Goblin Mode off: {primary_error}"
                );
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
        eprintln!(
            "failed to preserve corrupt Goblin settings at {}: {error}",
            path.display()
        );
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

#[cfg(test)]
mod tests {
    use super::{GoblinDefaultSkillMode, GoblinSettings};

    #[test]
    fn legacy_inherit_skill_modes_migrate_to_force_off() {
        let settings: GoblinSettings = serde_json::from_str(
            r#"{"defaultSkillModes":{"new-runtime-skill":"inherit"}}"#,
        )
        .expect("legacy Goblin settings should still load");

        assert_eq!(
            settings.default_skill_modes.get("new-runtime-skill"),
            Some(&GoblinDefaultSkillMode::ForceOff)
        );
    }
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
