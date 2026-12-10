use std::path::Path;
use std::sync::{Mutex, Once};

use rolling_file::{BasicRollingFileAppender, RollingConditionBasic};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::filter::{LevelFilter, Targets};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

const LOG_DIRECTORY: &str = "logs";
const MAX_LOG_SIZE_BYTES: u64 = 10 * 1024 * 1024;
const RETAINED_LOG_FILES: usize = 7;

static LOG_GUARD: Mutex<Option<WorkerGuard>> = Mutex::new(None);
static PANIC_HOOK: Once = Once::new();

pub(crate) fn desktop_filter() -> Targets {
    Targets::new().with_default(LevelFilter::INFO)
}

pub(crate) fn app_server_filter() -> Targets {
    Targets::new()
        .with_default(LevelFilter::INFO)
        .with_target("ruxex_app_server::message_processor", LevelFilter::WARN)
        .with_target("ruxex_app_server::outgoing_message", LevelFilter::WARN)
}

pub(crate) fn initialize(home: &Path, name: &str, filter: Targets) -> Result<(), String> {
    let mut log_guard = LOG_GUARD
        .lock()
        .map_err(|_| "logging guard lock is poisoned".to_string())?;
    if log_guard.is_some() {
        return Ok(());
    }

    let log_dir = home.join(LOG_DIRECTORY);
    if let Err(error) = std::fs::create_dir_all(&log_dir) {
        let message = format!(
            "failed to create log directory {}: {error}",
            log_dir.display()
        );
        initialize_stderr_fallback(filter.clone());
        return Err(message);
    }
    let log_path = log_dir.join(format!("{name}.log"));
    let appender = match BasicRollingFileAppender::new(
        &log_path,
        RollingConditionBasic::new()
            .daily()
            .max_size(MAX_LOG_SIZE_BYTES),
        RETAINED_LOG_FILES,
    ) {
        Ok(appender) => appender,
        Err(error) => {
            let message = format!("failed to open log file {}: {error}", log_path.display());
            initialize_stderr_fallback(filter.clone());
            return Err(message);
        }
    };
    let (writer, guard) = tracing_appender::non_blocking(appender);

    tracing_subscriber::registry()
        .with(
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_file(true)
                .with_line_number(true)
                .with_writer(writer),
        )
        .with(filter)
        .try_init()
        .map_err(|error| format!("failed to initialize tracing subscriber: {error}"))?;

    *log_guard = Some(guard);
    install_panic_hook();
    tracing::info!(log_file = %log_path.display(), "file logging initialized");
    Ok(())
}

pub(crate) fn initialize_stderr_fallback(filter: Targets) {
    let _ = tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer().with_ansi(false))
        .with(filter)
        .try_init();
    install_panic_hook();
}

fn install_panic_hook() {
    PANIC_HOOK.call_once(|| {
        let default_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |panic_info| {
            let message = panic_info
                .payload()
                .downcast_ref::<&str>()
                .copied()
                .or_else(|| {
                    panic_info
                        .payload()
                        .downcast_ref::<String>()
                        .map(String::as_str)
                })
                .unwrap_or("non-string panic payload");
            let location = panic_info
                .location()
                .map(|location| {
                    format!(
                        "{}:{}:{}",
                        location.file(),
                        location.line(),
                        location.column()
                    )
                })
                .unwrap_or_else(|| "unknown location".to_string());
            let thread = std::thread::current();
            let thread_name = thread.name().unwrap_or("unnamed");

            tracing::error!(
                panic_message = message,
                panic_location = %location,
                thread = thread_name,
                "process panicked"
            );
            flush_log_on_panic();
            default_hook(panic_info);
        }));
    });
}

fn flush_log_on_panic() {
    let guard = LOG_GUARD.lock().ok().and_then(|mut guard| guard.take());
    drop(guard);
}
