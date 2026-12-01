use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{Mutex, mpsc, oneshot},
};

use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

mod host_registration;

const EXTENSION_ID: &str = "hpjicbdehdlknccjhlcjjihaloaoejbh";
const MAX_MESSAGE_BYTES: usize = 64 * 1024 * 1024;
const MAX_NATIVE_HOST_OUTPUT_BYTES: usize = 1024 * 1024;
const MAX_TOOL_REQUEST_BYTES: usize = 900 * 1024;
const DESCRIPTOR: &str = "browser-use-bridge.json";

#[derive(Clone, Serialize, Deserialize)]
struct BridgeDescriptor {
    port: u16,
    token: String,
}

#[derive(Default, Clone)]
pub(crate) struct BrowserUseState {
    outgoing: Arc<Mutex<Option<mpsc::UnboundedSender<Value>>>>,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
    next_id: Arc<AtomicU64>,
}

impl BrowserUseState {
    async fn call(&self, tool: String, arguments: Value) -> CommandResult<Value> {
        let message = serde_json::json!({
            "kind": "call", "requestId": "", "tool": tool, "arguments": arguments
        });
        let encoded_size = serde_json::to_vec(&message)
            .map(|bytes| bytes.len())
            .unwrap_or(usize::MAX);
        if encoded_size > MAX_TOOL_REQUEST_BYTES {
            return Err(command_error(
                DesktopAppServerErrorKind::Transport,
                "BrowserUse request exceeds the Native Messaging size limit",
            ));
        }
        let sender = self.outgoing.lock().await.clone().ok_or_else(|| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                "Chrome BrowserUse extension is not connected",
            )
        })?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed).to_string();
        let (reply, receiver) = oneshot::channel();
        self.pending.lock().await.insert(id.clone(), reply);
        if sender
            .send(serde_json::json!({
                "kind": "call", "requestId": id, "tool": tool, "arguments": arguments
            }))
            .is_err()
        {
            self.pending.lock().await.remove(&id);
            return Err(command_error(
                DesktopAppServerErrorKind::Transport,
                "Chrome BrowserUse extension disconnected",
            ));
        }
        match tokio::time::timeout(Duration::from_secs(90), receiver).await {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(_)) => Err(command_error(
                DesktopAppServerErrorKind::Transport,
                "Chrome BrowserUse response channel closed",
            )),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(command_error(
                    DesktopAppServerErrorKind::Transport,
                    "Chrome BrowserUse operation timed out",
                ))
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn browser_use_call(
    state: State<'_, BrowserUseState>,
    tool: String,
    arguments: Value,
) -> CommandResult<Value> {
    state.call(tool, arguments).await
}

pub(crate) fn initialize(app: &AppHandle) -> io::Result<()> {
    host_registration::register(&std::env::current_exe()?, EXTENSION_ID)?;
    let directory = bridge_config_dir()?;
    fs::create_dir_all(&directory)?;
    restrict_directory(&directory)?;
    let path = directory.join(DESCRIPTOR);
    let state = app.state::<BrowserUseState>().inner().clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = run_bridge(state, path).await {
            eprintln!("BrowserUse bridge stopped: {error}");
        }
    });
    Ok(())
}

pub fn unregister_native_messaging_host() -> io::Result<()> {
    host_registration::unregister()
}

async fn run_bridge(state: BrowserUseState, path: PathBuf) -> io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let descriptor = BridgeDescriptor {
        port: listener.local_addr()?.port(),
        token: create_token(),
    };
    write_descriptor(&path, &descriptor)?;
    loop {
        let (stream, _) = listener.accept().await?;
        let state = state.clone();
        let token = descriptor.token.clone();
        tokio::spawn(async move {
            if let Err(error) = serve_host(stream, state, &token).await {
                eprintln!("BrowserUse native host disconnected: {error}");
            }
        });
    }
}

async fn serve_host(mut stream: TcpStream, state: BrowserUseState, token: &str) -> io::Result<()> {
    let hello = read_message(&mut stream).await?;
    if hello.get("kind").and_then(Value::as_str) != Some("hello")
        || hello.get("token").and_then(Value::as_str) != Some(token)
        || hello.get("extensionId").and_then(Value::as_str) != Some(EXTENSION_ID)
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "invalid BrowserUse host handshake",
        ));
    }
    write_message(&mut stream, &serde_json::json!({ "kind": "ready" })).await?;
    let (mut reader, mut writer) = stream.into_split();
    let (sender, mut receiver) = mpsc::unbounded_channel::<Value>();
    *state.outgoing.lock().await = Some(sender);
    let read_state = state.clone();
    let mut reader_task = tokio::spawn(async move {
        loop {
            let message = read_message(&mut reader).await?;
            if message.get("kind").and_then(Value::as_str) == Some("result") {
                if let (Some(id), Some(payload)) = (
                    message.get("requestId").and_then(Value::as_str),
                    message.get("payload"),
                ) {
                    if let Some(reply) = read_state.pending.lock().await.remove(id) {
                        let _ = reply.send(payload.clone());
                    }
                }
            }
        }
        #[allow(unreachable_code)]
        Ok::<(), io::Error>(())
    });
    loop {
        tokio::select! {
            message = receiver.recv() => match message {
                Some(message) => write_message(&mut writer, &message).await?,
                None => break,
            },
            _ = &mut reader_task => break,
        }
    }
    *state.outgoing.lock().await = None;
    Ok(())
}

pub fn run_native_messaging_host(origin: &str) -> Result<(), String> {
    let id = origin
        .strip_prefix("chrome-extension://")
        .map(|value| value.trim_end_matches('/'))
        .ok_or_else(|| "Native Messaging caller origin is invalid".to_owned())?;
    if id != EXTENSION_ID {
        return Err("Native Messaging caller extension is not allowed".to_owned());
    }
    let descriptor: BridgeDescriptor = serde_json::from_slice(
        &fs::read(
            bridge_config_dir()
                .map_err(|error| error.to_string())?
                .join(DESCRIPTOR),
        )
        .map_err(|error| format!("Ruxex Desktop bridge is unavailable: {error}"))?,
    )
    .map_err(|error| format!("Ruxex Desktop bridge descriptor is invalid: {error}"))?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(relay_native_messaging(id, descriptor))
}

async fn relay_native_messaging(id: &str, descriptor: BridgeDescriptor) -> Result<(), String> {
    let mut stream = TcpStream::connect(("127.0.0.1", descriptor.port))
        .await
        .map_err(|error| format!("Ruxex Desktop is not running: {error}"))?;
    write_message(
        &mut stream,
        &serde_json::json!({
            "kind": "hello", "token": descriptor.token, "extensionId": id
        }),
    )
    .await
    .map_err(|error| error.to_string())?;
    let ready = read_message(&mut stream)
        .await
        .map_err(|error| error.to_string())?;
    if ready.get("kind").and_then(Value::as_str) != Some("ready") {
        return Err("Ruxex Desktop rejected the BrowserUse host".to_owned());
    }
    let mut stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let (mut reader, mut writer) = stream.into_split();
    tokio::select! {
        result = tokio::io::copy(&mut stdin, &mut writer) =>
            result.map(|_| ()).map_err(|error| format!("Native Messaging input failed: {error}")),
        result = tokio::io::copy(&mut reader, &mut stdout) =>
            result.map(|_| ()).map_err(|error| format!("Native Messaging output failed: {error}")),
    }
}

async fn read_message<R: AsyncReadExt + Unpin>(reader: &mut R) -> io::Result<Value> {
    let length = reader.read_u32_le().await? as usize;
    if length == 0 || length > MAX_MESSAGE_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "BrowserUse message size is invalid",
        ));
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes).await?;
    serde_json::from_slice(&bytes).map_err(io::Error::other)
}

async fn write_message<W: AsyncWriteExt + Unpin>(
    writer: &mut W,
    message: &Value,
) -> io::Result<()> {
    let bytes = serde_json::to_vec(message).map_err(io::Error::other)?;
    if bytes.is_empty() || bytes.len() > MAX_NATIVE_HOST_OUTPUT_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "BrowserUse message exceeds the size limit",
        ));
    }
    writer.write_u32_le(bytes.len() as u32).await?;
    writer.write_all(&bytes).await?;
    writer.flush().await
}

fn bridge_config_dir() -> io::Result<PathBuf> {
    dirs::config_dir()
        .map(|path| path.join("com.ruxex.desktop").join("browser-use"))
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "user config directory is unavailable",
            )
        })
}

fn write_descriptor(path: &Path, descriptor: &BridgeDescriptor) -> io::Result<()> {
    fs::write(
        path,
        serde_json::to_vec(descriptor).map_err(io::Error::other)?,
    )?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn restrict_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn create_token() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[test]
    fn generated_tokens_have_the_expected_entropy_encoding() {
        let first = create_token();
        let second = create_token();
        assert_eq!(first.len(), 64);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
    }

    #[test]
    fn descriptor_round_trips_and_is_private_on_unix() {
        let path = std::env::temp_dir().join(format!("browser-use-{}.json", create_token()));
        let descriptor = BridgeDescriptor {
            port: 31_415,
            token: create_token(),
        };
        write_descriptor(&path, &descriptor).unwrap();
        let contents: BridgeDescriptor = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(contents.port, descriptor.port);
        assert_eq!(contents.token, descriptor.token);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let _ = fs::remove_file(path);
    }

    #[tokio::test]
    async fn call_rejects_disconnected_and_oversized_requests_before_dispatch() {
        let state = BrowserUseState::default();
        let error = state
            .call("tabs.list".to_owned(), serde_json::json!({}))
            .await
            .unwrap_err();
        assert!(error.message.contains("not connected"));

        let huge_arguments = serde_json::json!({"data":"x".repeat(MAX_TOOL_REQUEST_BYTES)});
        let error = state
            .call("tabs.list".to_owned(), huge_arguments)
            .await
            .unwrap_err();
        assert!(error.message.contains("size limit"));
    }

    #[tokio::test]
    async fn framing_rejects_empty_oversized_and_malformed_messages() {
        for (length, bytes, expected) in [
            (0_u32, Vec::new(), "size is invalid"),
            (
                (MAX_MESSAGE_BYTES + 1) as u32,
                Vec::new(),
                "size is invalid",
            ),
            (1_u32, vec![b'{'], "EOF while parsing"),
        ] {
            let (mut writer, mut reader) = tokio::io::duplex(64);
            writer.write_u32_le(length).await.unwrap();
            writer.write_all(&bytes).await.unwrap();
            drop(writer);
            let error = read_message(&mut reader).await.unwrap_err();
            assert!(error.to_string().contains(expected), "{error}");
        }
    }

    #[tokio::test]
    async fn native_host_output_enforces_its_limit_before_writing_a_frame() {
        let (mut writer, mut reader) = tokio::io::duplex(8);
        let error = write_message(
            &mut writer,
            &serde_json::json!({"payload":"x".repeat(MAX_NATIVE_HOST_OUTPUT_BYTES)}),
        )
        .await
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert!(error.to_string().contains("size limit"));

        drop(writer);
        use tokio::io::AsyncReadExt;
        let mut bytes = [0_u8; 1];
        assert_eq!(reader.read(&mut bytes).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn disconnected_extension_cleans_up_the_pending_request() {
        let state = BrowserUseState::default();
        let (sender, receiver) = mpsc::unbounded_channel();
        *state.outgoing.lock().await = Some(sender);
        drop(receiver);

        let error = state
            .call("tabs.get".to_owned(), serde_json::json!({"tabId":3}))
            .await
            .unwrap_err();
        assert!(error.message.contains("extension disconnected"));
        assert!(state.pending.lock().await.is_empty());
    }

    #[test]
    fn native_host_rejects_origins_outside_the_configured_extension() {
        assert!(
            run_native_messaging_host("https://example.com")
                .unwrap_err()
                .contains("origin is invalid")
        );
        assert!(
            run_native_messaging_host("chrome-extension://another-extension/")
                .unwrap_err()
                .contains("not allowed")
        );
    }

    #[tokio::test]
    async fn host_handshake_checks_extension_identity_and_shared_secret() {
        for hello in [
            serde_json::json!({"kind":"hello","token":"secret","extensionId":"wrong"}),
            serde_json::json!({"kind":"hello","token":"wrong","extensionId":EXTENSION_ID}),
            serde_json::json!({"kind":"call","token":"secret","extensionId":EXTENSION_ID}),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (stream, _) = listener.accept().await.unwrap();
                serve_host(stream, BrowserUseState::default(), "secret").await
            });
            let mut client = TcpStream::connect(address).await.unwrap();
            write_message(&mut client, &hello).await.unwrap();
            let error = server.await.unwrap().unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
        }
    }

    #[tokio::test]
    async fn connected_host_relays_calls_and_correlates_results_by_request_id() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = BrowserUseState::default();
        let server = {
            let state = state.clone();
            tokio::spawn(async move {
                let (stream, _) = listener.accept().await.unwrap();
                serve_host(stream, state, "private-token").await
            })
        };
        let mut host = TcpStream::connect(address).await.unwrap();
        write_message(
            &mut host,
            &serde_json::json!({
                "kind":"hello", "token":"private-token", "extensionId":EXTENSION_ID
            }),
        )
        .await
        .unwrap();
        assert_eq!(read_message(&mut host).await.unwrap()["kind"], "ready");

        let call_state = state.clone();
        let call = tokio::spawn(async move {
            call_state
                .call("tabs.get".to_owned(), serde_json::json!({"tabId":7}))
                .await
        });
        let request = read_message(&mut host).await.unwrap();
        assert_eq!(request["kind"], "call");
        assert_eq!(request["tool"], "tabs.get");
        assert_eq!(request["arguments"]["tabId"], 7);
        let request_id = request["requestId"].as_str().unwrap().to_owned();
        write_message(
            &mut host,
            &serde_json::json!({
                "kind":"result", "requestId":request_id, "payload":{"title":"Review"}
            }),
        )
        .await
        .unwrap();
        assert_eq!(
            call.await.unwrap().unwrap(),
            serde_json::json!({"title":"Review"})
        );

        drop(host);
        let _ = server.await;
        assert!(state.outgoing.lock().await.is_none());
    }
}
