use std::{
    fs, io,
    path::{Path, PathBuf},
};

use serde::Serialize;

const HOST_NAME: &str = "com.ruxex.browser";

#[derive(Serialize)]
struct NativeHostManifest<'a> {
    name: &'static str,
    description: &'static str,
    path: &'a str,
    #[serde(rename = "type")]
    transport: &'static str,
    allowed_origins: [String; 1],
}

pub(super) fn register(executable: &Path, extension_id: &str) -> io::Result<()> {
    let manifest_path = manifest_path()?;
    register_at(&manifest_path, executable, extension_id)?;
    #[cfg(target_os = "windows")]
    register_windows(&manifest_path)?;
    Ok(())
}

fn register_at(manifest_path: &Path, executable: &Path, extension_id: &str) -> io::Result<()> {
    let parent = manifest_path
        .parent()
        .ok_or_else(|| io::Error::other("Native Host manifest path has no parent"))?;
    fs::create_dir_all(parent)?;
    let executable = executable
        .to_str()
        .ok_or_else(|| io::Error::other("Native Host executable path is not UTF-8"))?;
    let manifest = NativeHostManifest {
        name: HOST_NAME,
        description: "Ruxex BrowserUse Native Messaging Host",
        path: executable,
        transport: "stdio",
        allowed_origins: [format!("chrome-extension://{extension_id}/")],
    };
    fs::write(
        &manifest_path,
        serde_json::to_vec_pretty(&manifest).map_err(io::Error::other)?,
    )?;
    restrict_file(&manifest_path)?;
    Ok(())
}

pub(super) fn unregister() -> io::Result<()> {
    let manifest_path = manifest_path()?;
    #[cfg(target_os = "windows")]
    unregister_windows()?;
    unregister_at(&manifest_path)
}

fn unregister_at(manifest_path: &Path) -> io::Result<()> {
    match fs::remove_file(manifest_path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::{register_at, unregister_at};
    use std::fs;

    #[test]
    fn registration_writes_a_private_manifest_with_the_allowed_extension_origin() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-native-host-registration-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let manifest_path = root.join("Chrome/NativeMessagingHosts/com.ruxex.browser.json");
        let executable = root.join("Ruxex Desktop");
        register_at(&manifest_path, &executable, "extension-123").unwrap();

        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        assert_eq!(manifest["name"], "com.ruxex.browser");
        assert_eq!(
            manifest["description"],
            "Ruxex BrowserUse Native Messaging Host"
        );
        assert_eq!(manifest["path"], executable.to_string_lossy().as_ref());
        assert_eq!(manifest["type"], "stdio");
        assert_eq!(
            manifest["allowed_origins"],
            serde_json::json!(["chrome-extension://extension-123/"])
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&manifest_path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }

        unregister_at(&manifest_path).unwrap();
        unregister_at(&manifest_path).unwrap();
        assert!(!manifest_path.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn registration_rejects_non_utf8_executable_paths_without_creating_a_manifest() {
        use std::os::unix::ffi::OsStringExt;

        let root = std::env::temp_dir().join(format!(
            "ruxex-native-host-invalid-path-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        let manifest_path = root.join("host.json");
        let executable = std::path::PathBuf::from(std::ffi::OsString::from_vec(vec![0xff]));
        let error = register_at(&manifest_path, &executable, "extension-123").unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::Other);
        assert!(!manifest_path.exists());
        fs::remove_dir_all(root).unwrap();
    }
}

fn manifest_path() -> io::Result<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let home =
            dirs::home_dir().ok_or_else(|| io::Error::other("home directory is unavailable"))?;
        return Ok(home
            .join("Library/Application Support/Google/Chrome/NativeMessagingHosts")
            .join(format!("{HOST_NAME}.json")));
    }
    #[cfg(target_os = "linux")]
    {
        let config = dirs::config_dir()
            .ok_or_else(|| io::Error::other("config directory is unavailable"))?;
        return Ok(config
            .join("google-chrome/NativeMessagingHosts")
            .join(format!("{HOST_NAME}.json")));
    }
    #[cfg(target_os = "windows")]
    {
        let config = dirs::config_dir()
            .ok_or_else(|| io::Error::other("config directory is unavailable"))?;
        return Ok(config.join("Ruxex").join("browser-native-host.json"));
    }
    #[allow(unreachable_code)]
    Err(io::Error::other(
        "Chrome Native Messaging Host is unsupported on this platform",
    ))
}

fn restrict_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
fn register_windows(manifest_path: &Path) -> io::Result<()> {
    let manifest = manifest_path
        .to_str()
        .ok_or_else(|| io::Error::other("manifest path is not UTF-8"))?;
    let key = format!(r"HKCU\Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}");
    let output = Command::new("reg.exe")
        .args(["add", &key, "/ve", "/t", "REG_SZ", "/d", manifest, "/f"])
        .output()?;
    if output.status.success() {
        Ok(())
    } else {
        Err(io::Error::other(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ))
    }
}

#[cfg(target_os = "windows")]
fn unregister_windows() -> io::Result<()> {
    let key = format!(r"HKCU\Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}");
    let output = Command::new("reg.exe")
        .args(["delete", &key, "/f"])
        .output()?;
    if output.status.success() || String::from_utf8_lossy(&output.stderr).contains("unable to find")
    {
        Ok(())
    } else {
        Err(io::Error::other(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ))
    }
}
