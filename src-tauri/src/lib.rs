#[cfg(feature = "runtime")]
use tauri::Manager;

#[cfg(feature = "runtime")]
mod app_server;
#[cfg(feature = "runtime")]
pub use app_server::run_host_app_server_daemon_with_config;
#[cfg(feature = "runtime")]
mod artifact_preview;
mod branding;
#[cfg(feature = "runtime")]
mod branding_commands;
#[cfg(feature = "runtime")]
mod chat_attachments;
mod chat_workspace;
#[cfg(feature = "runtime")]
mod desktop;
#[cfg(feature = "runtime")]
mod desktop_config;
#[cfg(all(feature = "runtime", feature = "e2e", target_os = "linux"))]
mod e2e_screenshot;
mod editor;
mod error;
mod git_context;
mod git_diff;
mod git_diff_commands;
#[cfg(feature = "runtime")]
mod github;
#[cfg(feature = "runtime")]
mod github_issue_drafts;
#[cfg(feature = "runtime")]
mod github_links;
#[cfg(feature = "runtime")]
mod goblin_settings;
mod legacy_browser_extension_cleanup;
#[cfg(feature = "runtime")]
mod logging;
#[cfg(feature = "runtime")]
mod marketplace_assets;
mod platform;
#[cfg(feature = "runtime")]
mod provider_prompt_policy;
mod quick_panel;
#[cfg(feature = "runtime")]
mod schedule_commands;
#[cfg(feature = "runtime")]
mod scheduler_app_server;
mod skill_policy;
#[cfg(feature = "runtime")]
mod system_prompt;
mod terminal;
#[cfg(feature = "runtime")]
mod visualization;
#[cfg(feature = "runtime")]
mod workspace_explorer;
mod worktree;
mod worktree_commands;

pub use crate::branding::Branding;
#[cfg(feature = "runtime")]
pub use crate::desktop_config::{DesktopConfig, DesktopConfigBuilder, default_config};
#[cfg(feature = "runtime")]
pub use crate::provider_prompt_policy::{
    ProviderInstructionDelivery, ProviderPromptPolicy, StaticProviderPromptPolicy,
};
pub use crate::skill_policy::{DesktopUiPolicy, SkillPolicy};
pub use legacy_browser_extension_cleanup::unregister as unregister_legacy_browser_extension_host;

#[cfg(feature = "runtime")]
const SCHEDULE_POLL_INTERVAL_SECS: u64 = 60;

#[cfg(feature = "runtime")]
pub fn run() {
    run_with_config(default_config());
}

#[cfg(feature = "runtime")]
pub fn run_with_config(config: DesktopConfig) {
    if let Err(error) = initialize_desktop_logging(&config) {
        tracing::error!(%error, "failed to initialize desktop logging");
    }
    let runtime = desktop_config::DesktopRuntimeState::new(config.clone())
        .expect("desktop runtime configuration is valid");
    let goblin_settings = goblin_settings::GoblinSettingsState::new(runtime.home().to_path_buf());
    desktop::initialize_provider_home(
        runtime.home(),
        &config.product_identity(),
        &config.provider_factory.1,
    )
    .expect("desktop provider home is writable and compatible");
    unsafe {
        std::env::set_var("RUXEX_HOME", runtime.home());
        std::env::set_var("RUXEX_SQLITE_HOME", runtime.home());
    }
    github::initialize_github_cli_path();

    let arg0_path_guard = ruxex::arg0::arg0_dispatch();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    use tauri_plugin_global_shortcut::ShortcutState;

                    if event.state() == ShortcutState::Pressed {
                        if let Err(error) = quick_panel::show(app) {
                            tracing::error!(%error, "failed to show quick panel");
                        }
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init());

    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio::init());

    builder
        .manage(app_server::AppServerState::new(arg0_path_guard, config))
        .manage(runtime)
        .manage(goblin_settings)
        .manage(schedule_commands::ScheduleState::default())
        .manage(github_links::GitHubLinkState::default())
        .manage(terminal::TerminalState::default())
        .setup(|app| {
            if let Err(error) = legacy_browser_extension_cleanup::unregister() {
                tracing::warn!(%error, "failed to remove legacy Chrome BrowserUse host registration");
            }
            if let Some(window) = app.get_webview_window("main") {
                window
                    .set_title(
                        &app.state::<desktop_config::DesktopRuntimeState>()
                            .config()
                            .branding
                            .window_title,
                    )
                    .map_err(std::io::Error::other)?;
            }
            #[cfg(desktop)]
            {
                if let Err(error) = quick_panel::register_startup(app.handle()) {
                    tracing::warn!(%error, "failed to register quick panel shortcut");
                }
            }
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let _ = schedule_commands::run_due_schedules(&app_handle).await;
                    tokio::time::sleep(std::time::Duration::from_secs(SCHEDULE_POLL_INTERVAL_SECS))
                        .await;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            branding_commands::get_branding,
            desktop_config::get_desktop_ui_policy,
            desktop_config::provider_instruction_delivery,
            goblin_settings::goblin_settings_read,
            goblin_settings::goblin_settings_update,
            goblin_settings::goblin_thread_is_marked,
            goblin_settings::goblin_thread_mark,
            system_prompt::system_prompt_read,
            system_prompt::system_prompt_update,
            app_server::prepare_app_server,
            app_server::ensure_app_server,
            app_server::configure_app_server,
            app_server::create_chat_workspace,
            chat_attachments::store_chat_attachment,
            app_server::app_server_daemon_control,
            artifact_preview::preview_artifact,
            artifact_preview::open_artifact,
            editor::detect_editor_command,
            editor::open_workspace_folder,
            editor::open_workspace_in_editor,
            artifact_preview::save_artifact,
            desktop::read_image_file,
            visualization::read_visualization_file,
            workspace_explorer::workspace_explorer_read_directory,
            workspace_explorer::workspace_explorer_read_file,
            marketplace_assets::read_local_marketplace_asset,
            marketplace_assets::read_marketplace_asset,
            desktop::open_browser_window,
            quick_panel::close_quick_panel,
            quick_panel::quick_panel_shortcut_read,
            quick_panel::quick_panel_shortcut_update,
            schedule_commands::schedule_list,
            schedule_commands::schedule_create,
            schedule_commands::schedule_update,
            schedule_commands::schedule_set_enabled,
            schedule_commands::schedule_delete,
            schedule_commands::schedule_run_now,
            terminal::terminal_start,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            terminal::terminal_session_timeout_read,
            terminal::terminal_session_timeout_update,
            worktree_commands::worktree_list,
            worktree_commands::worktree_create,
            worktree_commands::worktree_remove,
            worktree_commands::worktree_open,
            git_diff_commands::git_diff_summary,
            git_diff_commands::git_diff_details,
            git_diff_commands::git_diff_file_patch,
            git_context::git_workspace_context,
            github::github_cli_path_read,
            github::github_cli_path_reload,
            github::github_workspace_discover,
            github::github_issue_list,
            github::github_issue_read,
            github::github_issue_thread_start,
            github::github_pull_request_list,
            github::github_pull_request_read,
            github::github_pull_request_prepare,
            github::github_pull_request_create,
            github_issue_drafts::github_issue_drafts_validate,
            github_issue_drafts::github_issue_drafts_create,
            github_links::github_repository_bindings_list,
            github_links::github_repository_binding_save,
            github_links::github_object_thread_links_list,
            github_links::github_thread_links_list,
            github_links::github_object_thread_link_add,
            github_links::github_object_thread_link_remove,
            github_links::github_pull_request_issue_links_list,
            github_links::github_issue_pull_request_links_list,
            github_links::github_pull_request_issue_link_add,
            app_server::app_server_request,
            app_server::app_server_resolve_server_request,
            app_server::app_server_reject_server_request,
            #[cfg(all(feature = "e2e", target_os = "linux"))]
            e2e_screenshot::capture_ui_fixture_screenshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running the desktop application");
}

#[cfg(feature = "runtime")]
pub fn initialize_desktop_logging(config: &DesktopConfig) -> Result<(), String> {
    let home = config.resolve_home().map_err(|error| {
        logging::initialize_stderr_fallback(logging::desktop_filter());
        error
    })?;
    logging::initialize(&home, "desktop", logging::desktop_filter())
}

#[cfg(feature = "runtime")]
pub fn initialize_app_server_logging(config: &DesktopConfig) -> Result<(), String> {
    let home = config.resolve_home().map_err(|error| {
        logging::initialize_stderr_fallback(logging::app_server_filter());
        error
    })?;
    logging::initialize(&home, "app-server", logging::app_server_filter())
}
