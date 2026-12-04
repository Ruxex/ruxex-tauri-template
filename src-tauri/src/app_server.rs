use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use ruxex::arg0::Arg0PathEntryGuard;
use ruxex::desktop::utils::absolute_path::AbsolutePathBuf;
use ruxex::desktop::{
    app_server_control_socket_path,
    client::{
        AppServerClient, AppServerEvent, AppServerRequestHandle, RemoteAppServerClient,
        RemoteAppServerConnectArgs, RemoteAppServerEndpoint,
    },
    daemon::{HOST_APP_SERVER_DAEMON_MODE_ARG, LifecycleCommand, LifecycleOutput, LifecycleStatus},
    protocol::{ClientRequest, JSONRPCErrorError, RequestId, Result as JsonRpcResult},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::scheduler_app_server::{AppServerLogDirection, log_app_server_io};

mod connection;
mod daemon;
mod daemon_host;
mod skill_protocol;
mod tool_output;
use self::connection::{clear_connection_state, connect_local_endpoint, install_connection};
use self::daemon::*;
use self::skill_protocol::{
    desktop_default_skill_config_request, desktop_skill_policy_request,
    desktop_skills_list_request, desktop_user_skill_roots_from_request,
    desktop_vendored_skills_request, effective_desktop_skill_policy_state,
};
pub use daemon_host::run_host_app_server_daemon_with_config;

use crate::desktop::{
    install_vendored_artifact_runtime, remove_vendored_skill, ruxex_home,
    select_vendored_skills_source, sync_vendored_skill, sync_vendored_skills,
};
use crate::desktop_config::DesktopConfig;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::goblin_settings::{GoblinDefaultSkillMode, GoblinSettings, GoblinSettingsState};

const DESKTOP_EXPERIMENTAL_API: bool = true;
const APP_SERVER_MODE_ENV_VAR: &str = "RUXEX_APP_SERVER_MODE";
const DEFAULT_BROWSER_SKILL_NAMES: [&str; 2] = ["browser-control", "web-browsing"];

fn browser_tool_path(resource_dir: &Path) -> Option<PathBuf> {
    let executable_suffix = if cfg!(windows) { ".exe" } else { "" };
    let mut candidates = vec![
        resource_dir.join("ruxex-package/ruxex-path"),
        resource_dir.join("resources/ruxex-package/ruxex-path"),
    ];
    #[cfg(debug_assertions)]
    candidates
        .push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/dependencies/browser-tools"));
    candidates.into_iter().find(|path| {
        path.join(format!("agent-browser{executable_suffix}"))
            .is_file()
            && path.join(format!("moli{executable_suffix}")).is_file()
    })
}

fn prepend_browser_tool_path(
    existing: &std::ffi::OsStr,
    path: &Path,
) -> Option<std::ffi::OsString> {
    let mut entries = std::env::split_paths(existing).collect::<Vec<_>>();
    let original = entries.clone();
    entries.retain(|entry| entry != path);
    entries.insert(0, path.to_path_buf());
    if entries == original {
        return None;
    }
    std::env::join_paths(entries).ok()
}

fn configure_browser_tool_path(resource_dir: &Path) {
    let Some(path) = browser_tool_path(resource_dir) else {
        return;
    };
    let current = std::env::var_os("PATH").unwrap_or_default();
    if let Some(updated) = prepend_browser_tool_path(&current, &path) {
        unsafe { std::env::set_var("PATH", updated) };
    }
}

fn sync_default_browser_skills(
    packaged_skill_roots: &[PathBuf],
    development_skill_root: &Path,
    home: &Path,
    allow_development_fallback: bool,
) -> Result<(), String> {
    for name in DEFAULT_BROWSER_SKILL_NAMES {
        let packaged_source = packaged_skill_roots
            .iter()
            .map(|root| root.join(name))
            .find(|source| {
                source.join("SKILL.md").is_file() && source.join("agents/ruxex.yaml").is_file()
            });
        let development_source = development_skill_root.join(name);
        let source = packaged_source
            .clone()
            .or_else(|| {
                (allow_development_fallback
                    && development_source.join("SKILL.md").is_file()
                    && development_source.join("agents/ruxex.yaml").is_file())
                .then_some(development_source)
            })
            .ok_or_else(|| format!("bundled `{name}` browser Skill was not found"))?;
        let destination = sync_vendored_skill(&source, name, home)?;
        let executable_suffix = if cfg!(windows) { ".exe" } else { "" };
        let binary_name = if name == "web-browsing" {
            "moli"
        } else {
            "agent-browser"
        };
        let packaged_binary = packaged_source.as_deref().and_then(|skill| {
            skill
                .ancestors()
                .find(|candidate| candidate.join("ruxex-package.json").is_file())
                .map(|root| {
                    root.join("ruxex-path")
                        .join(format!("{binary_name}{executable_suffix}"))
                })
        });
        #[cfg(debug_assertions)]
        let development_binary = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../target/dependencies/browser-tools")
            .join(format!("{binary_name}{executable_suffix}"));
        let binary = packaged_binary.filter(|path| path.is_file()).or_else(|| {
            #[cfg(debug_assertions)]
            {
                development_binary.is_file().then_some(development_binary)
            }
            #[cfg(not(debug_assertions))]
            {
                None
            }
        });
        if let Some(binary) = binary {
            let destination = destination.join(format!("{binary_name}{executable_suffix}"));
            std::fs::copy(&binary, &destination).map_err(|error| {
                format!(
                    "failed to sync `{name}` executable to {}: {error}",
                    destination.display()
                )
            })?;
        }
    }
    remove_vendored_skill(home, "moli")?;
    remove_vendored_skill(home, "agent-browser")?;
    Ok(())
}

pub(crate) struct AppServerState {
    initialization: tauri::async_runtime::Mutex<()>,
    configuration_complete: tauri::async_runtime::Mutex<bool>,
    request_handle: tauri::async_runtime::Mutex<Option<AppServerRequestHandle>>,
    status: tauri::async_runtime::Mutex<Option<AppServerStatus>>,
    shutdown: tauri::async_runtime::Mutex<Option<tauri::async_runtime::Sender<()>>>,
    _arg0_path_guard: Option<Arg0PathEntryGuard>,
    config: DesktopConfig,
    vendored_skill_root: tauri::async_runtime::Mutex<Option<PathBuf>>,
    user_skill_roots: tauri::async_runtime::Mutex<Vec<PathBuf>>,
}

impl AppServerState {
    pub(crate) fn new(arg0_path_guard: Option<Arg0PathEntryGuard>, config: DesktopConfig) -> Self {
        Self {
            initialization: tauri::async_runtime::Mutex::new(()),
            configuration_complete: tauri::async_runtime::Mutex::new(false),
            request_handle: tauri::async_runtime::Mutex::new(None),
            status: tauri::async_runtime::Mutex::new(None),
            shutdown: tauri::async_runtime::Mutex::new(None),
            _arg0_path_guard: arg0_path_guard,
            config,
            vendored_skill_root: tauri::async_runtime::Mutex::new(None),
            user_skill_roots: tauri::async_runtime::Mutex::new(Vec::new()),
        }
    }
}

impl Default for AppServerState {
    fn default() -> Self {
        Self::new(None, crate::desktop_config::default_config())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppServerStatus {
    socket_path: String,
    home_data_dir: String,
    app_server_version: String,
}

fn validate_app_server_mode(value: Option<&str>) -> Result<(), String> {
    match value {
        None | Some("daemon") => Ok(()),
        Some("inprocess") => Err(format!(
            "{APP_SERVER_MODE_ENV_VAR}=inprocess is no longer supported; the desktop always uses daemon mode"
        )),
        Some(value) => Err(format!(
            "unsupported {APP_SERVER_MODE_ENV_VAR} value `{value}`; expected `daemon`"
        )),
    }
}

fn ensure_app_server_mode() -> CommandResult<()> {
    validate_app_server_mode(std::env::var(APP_SERVER_MODE_ENV_VAR).ok().as_deref())
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum AppServerDaemonAction {
    Start,
    Restart,
    Stop,
    ForceStop,
    Version,
}

#[derive(Deserialize)]
struct AppServerPidRecord {
    pid: u32,
}

impl AppServerDaemonAction {
    fn to_lifecycle_command(self) -> LifecycleCommand {
        match self {
            Self::Start => LifecycleCommand::Start,
            Self::Restart => LifecycleCommand::Restart,
            Self::Stop => LifecycleCommand::Stop,
            Self::Version => LifecycleCommand::Version,
            Self::ForceStop => unreachable!("force stop is not a daemon lifecycle command"),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
enum DesktopAppServerEvent {
    Lagged {
        skipped: usize,
    },
    ServerNotification(Value),
    ToolOutputDelta {
        #[serde(rename = "threadId")]
        thread_id: String,
        #[serde(rename = "turnId")]
        turn_id: String,
        #[serde(rename = "itemId")]
        item_id: String,
        #[serde(rename = "itemType")]
        item_type: String,
        delta: String,
    },
    ToolOutputSnapshot {
        #[serde(rename = "threadId")]
        thread_id: String,
        #[serde(rename = "turnId")]
        turn_id: String,
        #[serde(rename = "itemId")]
        item_id: String,
        #[serde(rename = "itemType")]
        item_type: String,
        head: String,
        tail: String,
        truncated: bool,
    },
    ServerRequest(Value),
    Disconnected {
        message: String,
    },
}

#[tauri::command]
pub(crate) async fn app_server_daemon_control(
    state: State<'_, AppServerState>,
    action: AppServerDaemonAction,
) -> CommandResult<LifecycleOutput> {
    let _initialization = state.initialization.lock().await;
    if action != AppServerDaemonAction::Version {
        clear_connection_state(&state).await;
    }

    if action == AppServerDaemonAction::ForceStop {
        return force_stop_app_server_daemon().await;
    }

    #[cfg(unix)]
    if matches!(
        action,
        AppServerDaemonAction::Start | AppServerDaemonAction::Stop | AppServerDaemonAction::Restart
    ) {
        if let Some(probe) = probe_physical_residual_daemon(&state.config).await? {
            match action {
                AppServerDaemonAction::Start => {
                    return Ok(recovered_daemon_output(
                        LifecycleStatus::AlreadyRunning,
                        &probe,
                    ));
                }
                AppServerDaemonAction::Stop => {
                    stop_recovered_daemon(&probe).await?;
                    return Ok(recovered_daemon_output(LifecycleStatus::Stopped, &probe));
                }
                AppServerDaemonAction::Restart => {
                    stop_recovered_daemon(&probe).await?;
                    let output = run_desktop_app_server_lifecycle(LifecycleCommand::Start)
                        .await
                        .map_err(|error| {
                            command_error(
                                DesktopAppServerErrorKind::Lifecycle,
                                format!("AppServer daemon restart failed: {error:#}"),
                            )
                        })?;
                    return Ok(output);
                }
                _ => unreachable!("physical residual probe is limited to lifecycle actions"),
            }
        }
    }

    if action == AppServerDaemonAction::Version {
        return match run_desktop_app_server_lifecycle(LifecycleCommand::Version).await {
            Ok(output) => Ok(output),
            Err(error) => version_from_client(&state.config, error).await,
        };
    }

    let command = action.to_lifecycle_command();
    let output = run_desktop_app_server_lifecycle(command).await;

    output.map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("AppServer daemon {action:?} failed: {error:#}"),
        )
    })
}

#[tauri::command]
pub(crate) async fn prepare_app_server(
    app: AppHandle,
    state: State<'_, AppServerState>,
) -> CommandResult<()> {
    let _initialization = state.initialization.lock().await;
    ensure_app_server_mode()?;
    if state.vendored_skill_root.lock().await.is_some() {
        return Ok(());
    }
    let resource_dir = app.path().resource_dir().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to resolve Desktop resources: {error}"),
        )
    })?;
    configure_browser_tool_path(&resource_dir);
    let packaged_skill_sources = [
        resource_dir.join("ruxex-package/ruxex-resources/vendored/skills"),
        resource_dir.join("resources/ruxex-package/ruxex-resources/vendored/skills"),
    ];
    let development_skill_source =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins/ruxex-artifacts/skills");
    let skill_source = select_vendored_skills_source(
        &packaged_skill_sources,
        &development_skill_source,
        cfg!(debug_assertions),
    )
    .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let vendored_skills_root = sync_vendored_skills(&skill_source, &home)
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    install_vendored_artifact_runtime(&skill_source, &vendored_skills_root)
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    let github_skill_candidates = packaged_skill_sources
        .iter()
        .map(|root| root.join("requirements-planning"))
        .collect::<Vec<_>>();
    let development_github_skill = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../plugins/ruxex-github/skills/requirements-planning");
    let github_skill_source = github_skill_candidates
        .iter()
        .find(|source| source.is_dir())
        .cloned()
        .or_else(|| {
            (cfg!(debug_assertions) && development_github_skill.is_dir())
                .then_some(development_github_skill)
        })
        .ok_or_else(|| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                "bundled requirements-planning Skill was not found",
            )
        })?;
    sync_vendored_skill(&github_skill_source, "requirements-planning", &home)
        .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    let development_browser_skills =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins/ruxex-browser/skills");
    sync_default_browser_skills(
        &packaged_skill_sources,
        &development_browser_skills,
        &home,
        cfg!(debug_assertions),
    )
    .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    run_desktop_app_server_lifecycle(LifecycleCommand::Start)
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Lifecycle,
                format!("failed to start the AppServer daemon: {error:#}"),
            )
        })?;
    *state.vendored_skill_root.lock().await = Some(vendored_skills_root);
    Ok(())
}

#[tauri::command]
pub(crate) async fn ensure_app_server(
    app: AppHandle,
    state: State<'_, AppServerState>,
) -> CommandResult<AppServerStatus> {
    let _initialization = state.initialization.lock().await;
    if let Some(status) = state.status.lock().await.clone() {
        return Ok(status);
    }
    if state.vendored_skill_root.lock().await.is_none() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "AppServer resources have not been prepared",
        ));
    };
    let (client, status) = connect_local_endpoint(&state.config).await?;
    install_connection(&app, &state, client, status).await
}

#[tauri::command]
pub(crate) async fn configure_app_server(
    state: State<'_, AppServerState>,
    goblin_settings: State<'_, GoblinSettingsState>,
) -> CommandResult<()> {
    let _initialization = state.initialization.lock().await;
    if *state.configuration_complete.lock().await {
        return Ok(());
    }
    let request_handle = request_handle(&state).await?;
    for (index, name) in state
        .config
        .skill_policy
        .ui_policy()
        .hidden_skills
        .iter()
        .enumerate()
    {
        let request = desktop_skill_policy_request(name, index).map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to build desktop Skill policy request: {error}"),
            )
        })?;
        let response = request_handle.request(request).await.map_err(|error| {
            command_error(DesktopAppServerErrorKind::Transport, error.to_string())
        })?;
        let response = response.map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Server,
                format!("failed to apply desktop Skill policy: {}", error.message),
            )
        })?;
        if effective_desktop_skill_policy_state(&response) != Some(false) {
            return Err(command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("App Server did not apply Skill `{name}` as disabled"),
            ));
        }
    }

    let vendored_root = state
        .vendored_skill_root
        .lock()
        .await
        .clone()
        .ok_or_else(|| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                "AppServer resources have not been prepared",
            )
        })?;
    let user_roots = state.user_skill_roots.lock().await.clone();
    let request =
        desktop_vendored_skills_request(&vendored_root, &user_roots).map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to build vendored Skills request: {error}"),
            )
        })?;
    request_handle
        .request(request)
        .await
        .map_err(|error| command_error(DesktopAppServerErrorKind::Transport, error.to_string()))?
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Server,
                format!("failed to register bundled Skills root: {}", error.message),
            )
        })?;

    let _goblin_settings_update = goblin_settings.update_lock.lock().await;
    let mut goblin_settings_next = goblin_settings.snapshot()?;
    if goblin_settings_next.enabled || !goblin_settings_next.normal_skill_enabled.is_empty() {
        let home = ruxex_home()
            .map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
        let changes = reconcile_goblin_skill_settings(
            &request_handle,
            &vendored_root,
            &home.join("skills/.system"),
            &mut goblin_settings_next,
        )
        .await?;
        if let Err(error) = goblin_settings.replace_async(goblin_settings_next).await {
            if let Err(rollback_error) =
                rollback_goblin_skill_changes(&request_handle, &changes).await
            {
                return Err(command_error(
                    DesktopAppServerErrorKind::Server,
                    format!(
                        "{}; failed to restore Skills after Goblin settings could not be saved: {}",
                        error.message, rollback_error.message
                    ),
                ));
            }
            return Err(error);
        }
    }
    *state.configuration_complete.lock().await = true;
    Ok(())
}

#[derive(Clone)]
pub(crate) struct GoblinSkillStateChange {
    path: PathBuf,
    previous_enabled: bool,
}

fn app_owned_default_skill_states(
    response: &Value,
    vendored_root: &Path,
    system_root: &Path,
) -> Vec<(String, PathBuf, bool)> {
    response
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.get("skills").and_then(Value::as_array))
        .flatten()
        .filter_map(|skill| {
            let name = skill.get("name")?.as_str()?.to_string();
            let path = PathBuf::from(skill.get("path")?.as_str()?);
            let enabled = skill.get("enabled")?.as_bool()?;
            (path.starts_with(vendored_root) || path.starts_with(system_root))
                .then_some((name, path, enabled))
        })
        .collect()
}

fn plan_goblin_skill_changes(
    response: &Value,
    vendored_root: &Path,
    system_root: &Path,
    settings: &GoblinSettings,
) -> (BTreeMap<String, bool>, Vec<(PathBuf, bool, bool)>) {
    let mut normal_skill_enabled = settings.normal_skill_enabled.clone();
    let mut requested_changes = Vec::new();
    for (skill_name, path, current_enabled) in
        app_owned_default_skill_states(response, vendored_root, system_root)
    {
        let path_key = path.to_string_lossy().into_owned();

        let configured_mode = settings
            .default_skill_modes
            .get(&skill_name)
            .copied()
            .unwrap_or(GoblinDefaultSkillMode::Inherit);
        let desired_enabled = if settings.enabled {
            match configured_mode {
                GoblinDefaultSkillMode::ForceOn => {
                    let normal_enabled = normal_skill_enabled
                        .remove(&skill_name)
                        .or_else(|| normal_skill_enabled.get(&path_key).copied())
                        .unwrap_or(current_enabled);
                    normal_skill_enabled
                        .entry(path_key.clone())
                        .or_insert(normal_enabled);
                    Some(true)
                }
                GoblinDefaultSkillMode::ForceOff => {
                    let normal_enabled = normal_skill_enabled
                        .remove(&skill_name)
                        .or_else(|| normal_skill_enabled.get(&path_key).copied())
                        .unwrap_or(current_enabled);
                    normal_skill_enabled
                        .entry(path_key.clone())
                        .or_insert(normal_enabled);
                    Some(false)
                }
                GoblinDefaultSkillMode::Inherit => normal_skill_enabled
                    .remove(&path_key)
                    .or_else(|| normal_skill_enabled.remove(&skill_name)),
            }
        } else {
            normal_skill_enabled
                .remove(&path_key)
                .or_else(|| normal_skill_enabled.remove(&skill_name))
        };

        if let Some(desired_enabled) = desired_enabled
            && desired_enabled != current_enabled
        {
            requested_changes.push((path, current_enabled, desired_enabled));
        }
    }

    (normal_skill_enabled, requested_changes)
}

async fn write_goblin_skill_enabled(
    request_handle: &AppServerRequestHandle,
    path: &Path,
    enabled: bool,
    index: usize,
) -> CommandResult<()> {
    let request = desktop_default_skill_config_request(path, enabled, index).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Decode,
            format!("failed to build Goblin Skill policy request: {error}"),
        )
    })?;
    let response = request_handle
        .request(request)
        .await
        .map_err(|error| command_error(DesktopAppServerErrorKind::Transport, error.to_string()))?
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Server,
                format!("failed to apply Goblin Skill policy: {}", error.message),
            )
        })?;
    if effective_desktop_skill_policy_state(&response) != Some(enabled) {
        return Err(command_error(
            DesktopAppServerErrorKind::Server,
            format!(
                "App Server did not apply Goblin Skill `{}` as {}",
                path.display(),
                if enabled { "enabled" } else { "disabled" }
            ),
        ));
    }
    Ok(())
}

pub(crate) async fn rollback_goblin_skill_changes(
    request_handle: &AppServerRequestHandle,
    changes: &[GoblinSkillStateChange],
) -> CommandResult<()> {
    for (index, change) in changes.iter().rev().enumerate() {
        write_goblin_skill_enabled(request_handle, &change.path, change.previous_enabled, index)
            .await?;
    }
    Ok(())
}

pub(crate) async fn reconcile_goblin_skill_settings(
    request_handle: &AppServerRequestHandle,
    vendored_root: &Path,
    system_root: &Path,
    settings: &mut GoblinSettings,
) -> CommandResult<Vec<GoblinSkillStateChange>> {
    let request = desktop_skills_list_request().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Decode,
            format!("failed to build Goblin Skill discovery request: {error}"),
        )
    })?;
    let response = request_handle
        .request(request)
        .await
        .map_err(|error| command_error(DesktopAppServerErrorKind::Transport, error.to_string()))?
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Server,
                format!(
                    "failed to discover Skills for Goblin Mode: {}",
                    error.message
                ),
            )
        })?;

    let (normal_skill_enabled, requested_changes) =
        plan_goblin_skill_changes(&response, vendored_root, system_root, settings);

    let mut applied_changes = Vec::new();
    for (index, (path, previous_enabled, enabled)) in requested_changes.into_iter().enumerate() {
        if let Err(error) = write_goblin_skill_enabled(request_handle, &path, enabled, index).await
        {
            if let Err(rollback_error) =
                rollback_goblin_skill_changes(request_handle, &applied_changes).await
            {
                return Err(command_error(
                    DesktopAppServerErrorKind::Server,
                    format!(
                        "{}; failed to roll back partial Goblin Skill updates: {}",
                        error.message, rollback_error.message
                    ),
                ));
            }
            return Err(error);
        }
        applied_changes.push(GoblinSkillStateChange {
            path,
            previous_enabled,
        });
    }

    settings.normal_skill_enabled = normal_skill_enabled;
    Ok(applied_changes)
}

pub(crate) struct GoblinSkillPolicyRollback {
    pub request_handle: AppServerRequestHandle,
    pub changes: Vec<GoblinSkillStateChange>,
}

pub(crate) async fn reconcile_goblin_skill_settings_if_ready(
    state: &AppServerState,
    settings: &mut GoblinSettings,
) -> CommandResult<Option<GoblinSkillPolicyRollback>> {
    if !*state.configuration_complete.lock().await
        || (!settings.enabled && settings.normal_skill_enabled.is_empty())
    {
        return Ok(None);
    }
    let Some(request_handle) = state.request_handle.lock().await.clone() else {
        return Ok(None);
    };
    let vendored_root = state
        .vendored_skill_root
        .lock()
        .await
        .clone()
        .ok_or_else(|| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                "AppServer resources have not been prepared",
            )
        })?;
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let changes = reconcile_goblin_skill_settings(
        &request_handle,
        &vendored_root,
        &home.join("skills/.system"),
        settings,
    )
    .await?;
    Ok(Some(GoblinSkillPolicyRollback {
        request_handle,
        changes,
    }))
}

#[tauri::command]
pub(crate) async fn create_chat_workspace() -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(create_chat_workspace_sync)
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Lifecycle,
                format!("failed to create chat workspace: {error}"),
            )
        })?
}

fn create_chat_workspace_sync() -> CommandResult<String> {
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let workspace = crate::chat_workspace::create_chat_workspace_in(&home).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to create chat workspace: {error}"),
        )
    })?;
    Ok(workspace.display().to_string())
}

#[tauri::command]
pub(crate) async fn app_server_request(
    state: State<'_, AppServerState>,
    request: ClientRequest,
) -> CommandResult<Value> {
    let request_handle = request_handle(&state).await?;
    let method = request.method_name();
    let request_id = request.id().clone();
    let user_skill_roots_update = if method == "skills/extraRoots/set" {
        let vendored_root = state
            .vendored_skill_root
            .lock()
            .await
            .clone()
            .ok_or_else(|| {
                command_error(
                    DesktopAppServerErrorKind::Initialization,
                    "bundled Skills root is not initialized",
                )
            })?;
        desktop_user_skill_roots_from_request(&request, &vendored_root).map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Decode,
                format!("failed to read Skill roots from request: {error}"),
            )
        })?
    } else {
        None
    };
    log_app_server_io(AppServerLogDirection::ToAppServer, &request);
    let result = match request_handle.request(request).await {
        Ok(Ok(result)) => result,
        Ok(Err(error)) => {
            let message = format!("{method} failed: {} (code {})", error.message, error.code);
            log_app_server_io(
                AppServerLogDirection::FromAppServer,
                &serde_json::json!({
                    "method": method,
                    "id": request_id,
                    "error": { "message": error.message, "code": error.code },
                }),
            );
            return Err(command_error(DesktopAppServerErrorKind::Server, message));
        }
        Err(error) => {
            let message = format!("{method} transport error: {error}");
            log_app_server_io(
                AppServerLogDirection::FromAppServer,
                &serde_json::json!({
                    "method": method,
                    "id": request_id,
                    "error": { "kind": "transport", "message": message },
                }),
            );
            return Err(command_error(DesktopAppServerErrorKind::Transport, message));
        }
    };
    if let Some(user_roots) = user_skill_roots_update {
        *state.user_skill_roots.lock().await = user_roots;
    }

    let mut response = serde_json::json!({
        "method": method,
        "id": request_id,
        "response": result,
    });
    log_app_server_io(AppServerLogDirection::FromAppServer, &response);
    if let Some(response_value) = response.get_mut("response") {
        tool_output::project_tool_outputs(response_value);
    }
    Ok(response)
}

#[tauri::command]
pub(crate) async fn app_server_resolve_server_request(
    state: State<'_, AppServerState>,
    request_id: RequestId,
    result: JsonRpcResult,
) -> CommandResult<()> {
    let request_handle = request_handle(&state).await?;
    log_app_server_io(
        AppServerLogDirection::ToAppServer,
        &serde_json::json!({ "id": &request_id, "result": &result }),
    );
    request_handle
        .resolve_server_request(request_id, result)
        .await
        .map_err(|error| command_error(DesktopAppServerErrorKind::Transport, error.to_string()))?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn app_server_reject_server_request(
    state: State<'_, AppServerState>,
    request_id: RequestId,
    error: JSONRPCErrorError,
) -> CommandResult<()> {
    let request_handle = request_handle(&state).await?;
    log_app_server_io(
        AppServerLogDirection::ToAppServer,
        &serde_json::json!({ "id": &request_id, "error": &error }),
    );
    request_handle
        .reject_server_request(request_id, error)
        .await
        .map_err(|error| command_error(DesktopAppServerErrorKind::Transport, error.to_string()))?;
    Ok(())
}

pub(crate) async fn request_handle(
    state: &State<'_, AppServerState>,
) -> CommandResult<AppServerRequestHandle> {
    state.request_handle.lock().await.clone().ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Connection,
            "app-server is not connected",
        )
    })
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    use serde_json::json;

    use super::{
        AppServerDaemonAction, AppServerState, AppServerStatus, DESKTOP_EXPERIMENTAL_API,
        DesktopAppServerEvent, GoblinDefaultSkillMode, GoblinSettings,
        HOST_APP_SERVER_DAEMON_MODE_ARG, app_server_reject_server_request, app_server_request,
        app_server_resolve_server_request, clear_connection_state, desktop_app_server_daemon_args,
        plan_goblin_skill_changes, sync_default_browser_skills,
    };
    use tauri::Manager;

    #[test]
    fn goblin_policy_discovers_app_owned_skills_dynamically_and_excludes_user_roots() {
        let vendored_root = PathBuf::from("/app/vendored/skills");
        let system_root = PathBuf::from("/ruxex/skills/.system");
        let mut settings = GoblinSettings::default();
        settings.enabled = true;
        settings.default_skill_modes.insert(
            "new-bundled-skill".to_string(),
            GoblinDefaultSkillMode::ForceOff,
        );
        let response = json!({
            "data": [{"skills": [
                {"name": "office-documents", "path": "/app/vendored/skills/documents/SKILL.md", "enabled": false},
                {"name": "new-bundled-skill", "path": "/ruxex/skills/.system/new-bundled-skill/SKILL.md", "enabled": true},
                {"name": "browser-control", "path": "/home/user/.agents/skills/browser-control/SKILL.md", "enabled": true}
            ]}]
        });

        let (normal_states, changes) =
            plan_goblin_skill_changes(&response, &vendored_root, &system_root, &settings);

        assert_eq!(
            changes,
            vec![
                (
                    PathBuf::from("/app/vendored/skills/documents/SKILL.md"),
                    false,
                    true,
                ),
                (
                    PathBuf::from("/ruxex/skills/.system/new-bundled-skill/SKILL.md"),
                    true,
                    false,
                ),
            ]
        );
        assert_eq!(
            normal_states,
            [
                ("/app/vendored/skills/documents/SKILL.md".to_string(), false),
                (
                    "/ruxex/skills/.system/new-bundled-skill/SKILL.md".to_string(),
                    true,
                ),
            ]
            .into_iter()
            .collect()
        );
    }

    #[test]
    fn goblin_policy_restores_normal_state_when_a_skill_returns_to_inherit() {
        let vendored_root = PathBuf::from("/app/vendored/skills");
        let system_root = PathBuf::from("/ruxex/skills/.system");
        let mut settings = GoblinSettings::default();
        settings.enabled = true;
        settings
            .default_skill_modes
            .insert("follow-normal".to_string(), GoblinDefaultSkillMode::Inherit);
        settings.normal_skill_enabled.insert(
            "/ruxex/skills/.system/follow-normal/SKILL.md".to_string(),
            true,
        );
        let response = json!({
            "data": [{"skills": [
                {"name": "follow-normal", "path": "/ruxex/skills/.system/follow-normal/SKILL.md", "enabled": false}
            ]}]
        });

        let (normal_states, changes) =
            plan_goblin_skill_changes(&response, &vendored_root, &system_root, &settings);

        assert!(normal_states.is_empty());
        assert_eq!(
            changes,
            vec![(
                PathBuf::from("/ruxex/skills/.system/follow-normal/SKILL.md"),
                false,
                true,
            ),]
        );
    }

    #[test]
    fn goblin_policy_restores_saved_states_when_disabled() {
        let vendored_root = PathBuf::from("/app/vendored/skills");
        let system_root = PathBuf::from("/ruxex/skills/.system");
        let mut settings = GoblinSettings::default();
        settings
            .default_skill_modes
            .insert("custom".to_string(), GoblinDefaultSkillMode::ForceOn);
        settings
            .normal_skill_enabled
            .insert("/app/vendored/skills/custom/SKILL.md".to_string(), false);
        let response = json!({
            "data": [{"skills": [
                {"name": "custom", "path": "/app/vendored/skills/custom/SKILL.md", "enabled": true}
            ]}]
        });

        let (normal_states, changes) =
            plan_goblin_skill_changes(&response, &vendored_root, &system_root, &settings);

        assert!(normal_states.is_empty());
        assert_eq!(
            changes,
            vec![(
                PathBuf::from("/app/vendored/skills/custom/SKILL.md"),
                true,
                false,
            )]
        );
    }

    #[test]
    fn goblin_policy_migrates_legacy_skill_name_snapshots_to_paths() {
        let vendored_root = PathBuf::from("/app/vendored/skills");
        let system_root = PathBuf::from("/ruxex/skills/.system");
        let mut settings = GoblinSettings::default();
        settings.enabled = true;
        settings
            .normal_skill_enabled
            .insert("office-documents".to_string(), false);
        let response = json!({
            "data": [{"skills": [
                {"name": "office-documents", "path": "/app/vendored/skills/documents/SKILL.md", "enabled": false}
            ]}]
        });

        let (normal_states, changes) =
            plan_goblin_skill_changes(&response, &vendored_root, &system_root, &settings);

        assert_eq!(
            changes,
            vec![(
                PathBuf::from("/app/vendored/skills/documents/SKILL.md"),
                false,
                true,
            )]
        );
        assert_eq!(
            normal_states,
            [("/app/vendored/skills/documents/SKILL.md".to_string(), false)]
                .into_iter()
                .collect()
        );
    }

    #[test]
    fn default_browser_skills_sync_from_the_vendored_package_root() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-default-browser-skills-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("test clock should be after the Unix epoch")
                .as_nanos()
        ));
        let packaged = root.join("package/vendored/skills");
        let development = root.join("missing-development-skills");
        let home = root.join("home");
        for name in ["browser-control", "web-browsing"] {
            let skill = packaged.join(name);
            std::fs::create_dir_all(skill.join("agents")).unwrap();
            std::fs::write(skill.join("SKILL.md"), format!("{name} skill\n")).unwrap();
            std::fs::write(
                skill.join("agents/ruxex.yaml"),
                "interface:\n  display_name: Test\n",
            )
            .unwrap();
        }
        std::fs::create_dir_all(home.join("skills/user-skill")).unwrap();
        std::fs::write(home.join("skills/user-skill/SKILL.md"), "user skill\n").unwrap();
        std::fs::create_dir_all(home.join("vendored/skills/agent-browser")).unwrap();
        std::fs::write(
            home.join("vendored/skills/agent-browser/SKILL.md"),
            "retired AgentBrowser skill\n",
        )
        .unwrap();

        sync_default_browser_skills(&[packaged], &development, &home, false)
            .expect("both browser Skills should sync from the packaged default root");

        for name in ["browser-control", "web-browsing"] {
            assert_eq!(
                std::fs::read_to_string(home.join(format!("vendored/skills/{name}/SKILL.md")))
                    .unwrap(),
                format!("{name} skill\n")
            );
        }
        assert_eq!(
            std::fs::read_to_string(home.join("skills/user-skill/SKILL.md")).unwrap(),
            "user skill\n"
        );
        assert!(!home.join("vendored/skills/agent-browser").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn browser_tool_path_is_prepended_once_without_dropping_existing_entries() {
        let browser_tools = PathBuf::from("/app/resources/ruxex-package/ruxex-path");
        let existing = std::env::join_paths([
            PathBuf::from("/usr/local/bin"),
            browser_tools.clone(),
            PathBuf::from("/usr/bin"),
        ])
        .unwrap();

        let updated = super::prepend_browser_tool_path(&existing, &browser_tools)
            .expect("browser tool path should be prepended");
        let entries = std::env::split_paths(&updated).collect::<Vec<_>>();

        assert_eq!(entries.first(), Some(&browser_tools));
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[1], PathBuf::from("/usr/local/bin"));
        assert_eq!(entries[2], PathBuf::from("/usr/bin"));
        assert!(super::prepend_browser_tool_path(&updated, &browser_tools).is_none());
    }

    #[test]
    fn browser_tool_path_checks_the_development_fallback_after_incomplete_package_tools() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-browser-tool-path-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("test clock should be after the Unix epoch")
                .as_nanos()
        ));
        let tools = root.join("ruxex-package/ruxex-path");
        std::fs::create_dir_all(&tools).unwrap();
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        for name in ["agent-browser", "moli"] {
            std::fs::write(tools.join(format!("{name}{suffix}")), "binary").unwrap();
        }

        assert_eq!(super::browser_tool_path(&root), Some(tools.clone()));
        std::fs::remove_file(tools.join(format!("moli{suffix}"))).unwrap();
        let development_tools =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/dependencies/browser-tools");
        let fallback_is_available = cfg!(debug_assertions)
            && ["agent-browser", "moli"]
                .into_iter()
                .all(|name| development_tools.join(format!("{name}{suffix}")).is_file());
        let expected = fallback_is_available.then_some(development_tools);
        assert_eq!(super::browser_tool_path(&root), expected);

        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn client_physical_socket_path_survives_data_home_removal() {
        let home = std::env::temp_dir().join(format!(
            "ruxex-client-socket-path-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("test clock should be after the Unix epoch")
                .as_nanos()
        ));
        std::fs::create_dir_all(home.join("app-server-control"))
            .expect("data home should be created");
        let before = super::client_physical_socket_path(&home).expect("physical socket path");
        std::fs::remove_dir_all(&home).expect("data home should be removed");
        let after = super::client_physical_socket_path(&home).expect("physical socket path");

        assert_eq!(before, after);
        assert!(!after.starts_with(&home));
        assert_eq!(
            after
                .file_name()
                .and_then(|name| name.to_str())
                .map(str::len),
            Some(64)
        );
    }

    #[cfg(unix)]
    #[test]
    fn client_socket_candidates_keep_logical_socket_before_physical_socket() {
        let home = std::env::temp_dir().join(format!(
            "ruxex-client-socket-candidates-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("test clock should be after the Unix epoch")
                .as_nanos()
        ));
        std::fs::create_dir_all(&home).expect("data home should be created");

        let candidates = super::client_socket_candidates(&home).expect("socket candidates");
        let logical =
            ruxex::desktop::app_server_control_socket_path(&home).expect("logical socket path");

        assert_eq!(candidates.first(), Some(&logical));
        assert_eq!(candidates.len(), 2);
        assert_ne!(candidates[0], candidates[1]);

        std::fs::remove_dir_all(&home).expect("test home should be removed");
    }

    #[test]
    fn desktop_app_server_daemon_args_use_the_desktop_host_mode() {
        let args = desktop_app_server_daemon_args();
        assert_eq!(
            args.as_slice(),
            [
                OsString::from(HOST_APP_SERVER_DAEMON_MODE_ARG),
                OsString::from("--managed-daemon"),
            ]
            .as_slice()
        );
    }

    #[test]
    fn desktop_connects_with_experimental_protocol_capability() {
        assert!(DESKTOP_EXPERIMENTAL_API);
    }

    #[test]
    fn desktop_skill_policy_request_disables_by_name_without_replacing_other_rules() {
        let request = super::desktop_skill_policy_request("imagegen", 0)
            .expect("desktop skill policy request should serialize");
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            serde_json::json!({
                "method": "skills/config/write",
                "id": "desktop-skill-policy-0",
                "params": {"path": null, "name": "imagegen", "enabled": false}
            })
        );
    }

    #[test]
    fn desktop_vendored_skills_request_registers_the_global_root() {
        let vendored_root = std::path::Path::new("/home/test-user/.ruxex_desktop/vendored/skills");
        let request = super::desktop_vendored_skills_request(
            vendored_root,
            &[
                std::path::PathBuf::from("/workspace/team-skills"),
                vendored_root.to_path_buf(),
            ],
        )
        .expect("vendored Skills request should serialize");

        assert_eq!(
            serde_json::to_value(request).unwrap(),
            serde_json::json!({
                "method": "skills/extraRoots/set",
                "id": "desktop-vendored-skills",
                "params": {
                    "extraRoots": [
                        "/home/test-user/.ruxex_desktop/vendored/skills",
                        "/workspace/team-skills"
                    ]
                }
            })
        );
    }

    #[test]
    fn desktop_user_skill_roots_survive_connection_registration_round_trip() {
        let vendored_root = std::path::Path::new("/home/test-user/.ruxex_desktop/vendored/skills");
        let original_request = super::desktop_vendored_skills_request(
            vendored_root,
            &[
                std::path::PathBuf::from("/workspace/team-skills"),
                vendored_root.to_path_buf(),
                std::path::PathBuf::from("/workspace/team-skills"),
            ],
        )
        .expect("vendored Skills request should serialize");
        let remembered =
            super::desktop_user_skill_roots_from_request(&original_request, vendored_root)
                .unwrap()
                .unwrap();
        let reconnect_request =
            super::desktop_vendored_skills_request(vendored_root, &remembered).unwrap();

        assert_eq!(
            serde_json::to_value(reconnect_request)
                .unwrap()
                .pointer("/params/extraRoots")
                .unwrap()
                .clone(),
            serde_json::json!([
                "/home/test-user/.ruxex_desktop/vendored/skills",
                "/workspace/team-skills"
            ])
        );
        assert_eq!(
            remembered,
            vec![std::path::PathBuf::from("/workspace/team-skills")]
        );
    }

    #[test]
    fn desktop_skill_root_tracking_ignores_other_methods_and_deduplicates_roots() {
        let vendored_root = std::path::Path::new("/app/vendored/skills");
        let unrelated = super::desktop_skill_policy_request("imagegen", 2).unwrap();
        assert_eq!(
            super::desktop_user_skill_roots_from_request(&unrelated, vendored_root).unwrap(),
            None
        );

        let request = serde_json::from_value(json!({
            "method":"skills/extraRoots/set",
            "id":"roots",
            "params":{"extraRoots":["/team/skills","/app/vendored/skills","/team/skills"]}
        }))
        .unwrap();
        assert_eq!(
            super::desktop_user_skill_roots_from_request(&request, vendored_root).unwrap(),
            Some(vec![PathBuf::from("/team/skills")])
        );
    }

    #[test]
    fn desktop_skill_policy_requires_an_effective_disabled_response() {
        let response = serde_json::json!({"effectiveEnabled": false});
        assert_eq!(
            super::effective_desktop_skill_policy_state(&response),
            Some(false)
        );

        let response = serde_json::json!({"effectiveEnabled": true});
        assert_eq!(
            super::effective_desktop_skill_policy_state(&response),
            Some(true)
        );
        assert_eq!(
            super::effective_desktop_skill_policy_state(&serde_json::json!({})),
            None
        );
    }

    #[test]
    fn daemon_actions_map_to_lifecycle_commands() {
        assert_eq!(
            AppServerDaemonAction::Start.to_lifecycle_command(),
            ruxex::desktop::daemon::LifecycleCommand::Start
        );
        assert_eq!(
            AppServerDaemonAction::Restart.to_lifecycle_command(),
            ruxex::desktop::daemon::LifecycleCommand::Restart
        );
        assert_eq!(
            AppServerDaemonAction::Stop.to_lifecycle_command(),
            ruxex::desktop::daemon::LifecycleCommand::Stop
        );
        assert_eq!(
            AppServerDaemonAction::Version.to_lifecycle_command(),
            ruxex::desktop::daemon::LifecycleCommand::Version
        );
    }

    #[test]
    fn daemon_actions_use_camel_case_wire_names() {
        for (wire_name, expected) in [
            ("start", AppServerDaemonAction::Start),
            ("restart", AppServerDaemonAction::Restart),
            ("stop", AppServerDaemonAction::Stop),
            ("forceStop", AppServerDaemonAction::ForceStop),
            ("version", AppServerDaemonAction::Version),
        ] {
            let decoded: AppServerDaemonAction = serde_json::from_value(json!(wire_name)).unwrap();
            assert_eq!(decoded, expected);
        }
    }

    #[test]
    fn app_server_events_keep_the_tauri_payload_contract() {
        let lagged = DesktopAppServerEvent::Lagged { skipped: 4 };
        let notification = DesktopAppServerEvent::ServerNotification(json!({
            "method": "thread/status/changed",
            "params": { "threadId": "thread-1" },
        }));

        assert_eq!(
            serde_json::to_value(lagged).unwrap(),
            json!({ "type": "lagged", "data": { "skipped": 4 } })
        );
        assert_eq!(
            serde_json::to_value(notification).unwrap(),
            json!({
                "type": "serverNotification",
                "data": {
                    "method": "thread/status/changed",
                    "params": { "threadId": "thread-1" },
                },
            })
        );
    }

    #[test]
    fn app_server_status_keeps_the_local_bridge_contract() {
        let status = AppServerStatus {
            socket_path: "/tmp/app-server.sock".to_string(),
            home_data_dir: "/home/test-user/.ruxex_desktop".to_string(),
            app_server_version: "local".to_string(),
        };
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            json!({
                "socketPath": "/tmp/app-server.sock",
                "homeDataDir": "/home/test-user/.ruxex_desktop",
                "appServerVersion": "local",
            })
        );
    }

    #[tokio::test]
    async fn clearing_connection_state_keeps_user_skill_roots_for_reconnect() {
        let state = AppServerState::default();
        let roots = vec![PathBuf::from("/workspace/team-skills")];
        *state.user_skill_roots.lock().await = roots.clone();
        let (shutdown, mut shutdown_rx) = tauri::async_runtime::channel(1);
        *state.shutdown.lock().await = Some(shutdown);

        clear_connection_state(&state).await;

        assert!(shutdown_rx.recv().await.is_some());
        assert_eq!(*state.user_skill_roots.lock().await, roots);
    }

    #[tokio::test]
    async fn app_server_commands_report_disconnected_state_before_sending_requests() {
        let app = tauri::test::mock_app();
        app.manage(AppServerState::default());
        let state = app.state::<AppServerState>();

        let request = serde_json::from_value(json!({
            "method": "initialize",
            "id": 1,
            "params": {"clientInfo": {"name": "coverage", "version": "1"}}
        }))
        .unwrap();
        assert!(app_server_request(state.clone(), request).await.is_err());
        assert!(
            app_server_resolve_server_request(
                state.clone(),
                serde_json::from_value(json!(2)).unwrap(),
                json!({"accepted": true})
            )
            .await
            .is_err()
        );
        assert!(
            app_server_reject_server_request(
                state,
                serde_json::from_value(json!(3)).unwrap(),
                serde_json::from_value(json!({"code": -1, "message": "rejected"})).unwrap()
            )
            .await
            .is_err()
        );
    }
}
