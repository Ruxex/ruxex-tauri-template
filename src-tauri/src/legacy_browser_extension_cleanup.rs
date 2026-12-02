use std::{fs, io, path::PathBuf};

const HOST_NAME: &str = "com.ruxex.browser";

pub fn unregister() -> io::Result<()> {
    #[cfg(target_os = "windows")]
    unregister_windows()?;
    unregister_at(&manifest_path()?)
}

fn unregister_at(path: &std::path::Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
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
            .ok_or_else(|| io::Error::other("configuration directory is unavailable"))?;
        return Ok(config
            .join("google-chrome/NativeMessagingHosts")
            .join(format!("{HOST_NAME}.json")));
    }
    #[cfg(target_os = "windows")]
    {
        let config = dirs::config_dir()
            .ok_or_else(|| io::Error::other("configuration directory is unavailable"))?;
        return Ok(config.join("Ruxex").join("browser-native-host.json"));
    }
    #[allow(unreachable_code)]
    Err(io::Error::other(
        "Chrome Native Messaging Host is unsupported on this platform",
    ))
}

#[cfg(target_os = "windows")]
fn unregister_windows() -> io::Result<()> {
    use std::process::Command;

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

#[cfg(test)]
mod tests {
    use super::unregister_at;
    use std::fs;

    #[test]
    fn removes_an_existing_legacy_host_manifest_and_is_idempotent() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-legacy-browser-host-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let manifest = root.join("com.ruxex.browser.json");
        fs::write(&manifest, "legacy manifest").unwrap();

        unregister_at(&manifest).unwrap();
        unregister_at(&manifest).unwrap();

        assert!(!manifest.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
