#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    if args
        .iter()
        .any(|arg| arg == "--unregister-browser-native-host")
    {
        let config = ruxex_desktop_lib::default_config();
        if let Err(error) = ruxex_desktop_lib::initialize_desktop_logging(&config) {
            tracing::error!(%error, "failed to initialize desktop logging");
        }
        if let Err(error) = ruxex_desktop_lib::unregister_legacy_browser_extension_host() {
            tracing::error!(%error, "failed to unregister legacy Chrome BrowserUse host");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args_os().any(|arg| arg == ruxex::desktop::daemon::HOST_APP_SERVER_DAEMON_MODE_ARG)
    {
        let config = ruxex_desktop_lib::default_config();
        if let Err(error) = ruxex_desktop_lib::run_host_app_server_daemon_with_config(config) {
            tracing::error!(%error, "provider host failed");
            std::process::exit(1);
        }
        return;
    }

    ruxex_desktop_lib::run();
}
