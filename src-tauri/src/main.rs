#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    if args
        .iter()
        .any(|arg| arg == "--unregister-browser-native-host")
    {
        if let Err(error) = ruxex_desktop_lib::unregister_native_messaging_host() {
            eprintln!("failed to unregister Chrome BrowserUse host: {error}");
            std::process::exit(1);
        }
        return;
    }
    if let Some(origin) = args
        .iter()
        .filter_map(|arg| arg.to_str())
        .find(|arg| arg.starts_with("chrome-extension://"))
    {
        if let Err(error) = ruxex_desktop_lib::run_native_messaging_host(origin) {
            eprintln!("Chrome BrowserUse host failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args_os().any(|arg| arg == ruxex::desktop::daemon::HOST_APP_SERVER_DAEMON_MODE_ARG)
    {
        if let Err(error) = ruxex_desktop_lib::run_host_app_server_daemon_with_config(
            ruxex_desktop_lib::default_config(),
        ) {
            eprintln!("provider host failed: {error:#}");
            std::process::exit(1);
        }
        return;
    }

    ruxex_desktop_lib::run();
}
