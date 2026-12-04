use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};

use base64::Engine;
use ruxex::ProductIdentity;
use sha2::{Digest, Sha256};

use crate::desktop_config::DesktopConfig;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::platform;

#[cfg(test)]
pub(crate) static TEST_RUXEX_HOME_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
pub(crate) struct TestRuxexHomeOverride(Option<std::ffi::OsString>);

#[cfg(test)]
impl TestRuxexHomeOverride {
    pub(crate) fn set(home: &Path) -> Self {
        let previous = std::env::var_os("RUXEX_HOME");
        unsafe { std::env::set_var("RUXEX_HOME", home) };
        Self(previous)
    }
}

#[cfg(test)]
impl Drop for TestRuxexHomeOverride {
    fn drop(&mut self) {
        match self.0.take() {
            Some(previous) => unsafe { std::env::set_var("RUXEX_HOME", previous) },
            None => unsafe { std::env::remove_var("RUXEX_HOME") },
        }
    }
}

pub(crate) fn product_identity(config: &DesktopConfig) -> ProductIdentity {
    ProductIdentity::new(
        &config.branding.window_title,
        &config.branding.product_slug,
        &config.branding.home_dir_name,
        &config.branding.home_marker_file,
    )
    .expect("desktop product identity is static and valid")
}

fn ruxex_home_from_user_home(user_home: &Path, config: &DesktopConfig) -> PathBuf {
    product_identity(config)
        .resolve_home_from(user_home)
        .expect("desktop user home should be absolute")
        .into_path_buf()
}

pub(crate) fn ruxex_home() -> Result<PathBuf, String> {
    if let Some(home) = std::env::var_os("RUXEX_HOME") {
        let home = PathBuf::from(home);
        fs::create_dir_all(&home)
            .map_err(|error| format!("failed to create Desktop Ruxex home: {error}"))?;
        return Ok(home);
    }
    let user_home =
        dirs::home_dir().ok_or_else(|| "failed to resolve user home directory".to_string())?;
    let home = ruxex_home_from_user_home(&user_home, &crate::desktop_config::default_config());
    fs::create_dir_all(&home)
        .map_err(|error| format!("failed to create Desktop Ruxex home: {error}"))?;
    Ok(home)
}

pub(crate) fn initialize_provider_home(
    home: &Path,
    identity: &ProductIdentity,
    descriptor: &ruxex::provider::ProviderDescriptor,
) -> Result<(), String> {
    let marker_file = identity.home_marker_file();
    match ruxex::provider::mount_provider_home(home, marker_file, descriptor) {
        Ok(_) => Ok(()),
        Err(ruxex::provider::ProviderHomeError::DescriptorMismatch {
            expected, actual, ..
        }) if actual.provider_kind == "example" && expected.provider_kind == "dummy" => {
            let marker_path = home.join(marker_file);
            let contents = serde_json::to_string_pretty(&expected).map_err(|error| {
                format!("failed to serialize migrated provider marker: {error}")
            })?;
            fs::write(&marker_path, format!("{contents}\n")).map_err(|error| {
                format!(
                    "failed to migrate Desktop provider marker `{}`: {error}",
                    marker_path.display()
                )
            })?;
            Ok(())
        }
        Err(ruxex::provider::ProviderHomeError::MissingMarker { .. }) => {
            let marker_path = home.join(marker_file);
            let marker = ruxex::provider::ProviderHomeMarker::from(descriptor);
            let contents = serde_json::to_string_pretty(&marker)
                .map_err(|error| format!("failed to serialize Desktop provider marker: {error}"))?;
            let mut marker_handle = match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&marker_path)
            {
                Ok(handle) => handle,
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                    return ruxex::provider::mount_provider_home(home, marker_file, descriptor)
                        .map(|_| ())
                        .map_err(|error| {
                            format!("failed to initialize Desktop provider home: {error}")
                        });
                }
                Err(error) => {
                    return Err(format!(
                        "failed to create Desktop provider marker `{}`: {error}",
                        marker_path.display()
                    ));
                }
            };
            if let Err(error) = marker_handle
                .write_all(format!("{contents}\n").as_bytes())
                .and_then(|_| marker_handle.flush())
            {
                let _ = fs::remove_file(&marker_path);
                return Err(format!(
                    "failed to write Desktop provider marker `{}`: {error}",
                    marker_path.display()
                ));
            }
            Ok(())
        }
        Err(error) => Err(format!(
            "failed to initialize Desktop provider home: {error}"
        )),
    }
}

#[tauri::command]
pub(crate) async fn read_image_file(path: String) -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(move || read_image_file_sync(path))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read image on a blocking worker: {error}"),
            )
        })?
}

fn read_image_file_sync(path: String) -> CommandResult<String> {
    let requested = PathBuf::from(&path);
    if !requested.is_absolute() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "image path must be absolute",
        ));
    }
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let user_home = dirs::home_dir().ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            "failed to resolve user home directory",
        )
    })?;
    let workspace = std::env::current_dir().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to resolve workspace root: {error}"),
        )
    })?;
    read_image_file_from_roots(&requested, &[&home, &user_home, &workspace])
}

fn read_image_file_from_roots(requested: &Path, roots: &[&Path]) -> CommandResult<String> {
    if !requested.is_absolute() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "image path must be absolute",
        ));
    }
    let canonical = requested.canonicalize().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("image path cannot be opened: {error}"),
        )
    })?;
    let canonical_roots = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect::<Vec<_>>();
    let root_refs = canonical_roots
        .iter()
        .map(PathBuf::as_path)
        .collect::<Vec<_>>();
    if !platform::is_path_under_any_root(&canonical, &root_refs) {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "image path is outside the Ruxex or workspace roots",
        ));
    }
    let mime = platform::image_mime_type(&canonical).ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "only png, jpeg, gif, and webp images are supported",
        )
    })?;
    let bytes = fs::read(&canonical).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to read image: {error}"),
        )
    })?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "image exceeds the 16 MiB presentation limit",
        ));
    }
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[tauri::command]
pub(crate) async fn open_browser_window(url: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || open_browser_window_sync(url))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to open browser window: {error}"),
            )
        })?
}

fn open_browser_window_sync(url: String) -> CommandResult<()> {
    let url = platform::validate_browser_url(&url).ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "browser URL must use http:// or https://",
        )
    })?;
    #[cfg(feature = "e2e")]
    if std::env::var_os("RUXEX_E2E_AUTO_OAUTH").as_deref() == Some(std::ffi::OsStr::new("1")) {
        let result = std::process::Command::new("curl")
            .args([
                "--fail",
                "--silent",
                "--show-error",
                "--location",
                "--max-time",
                "20",
            ])
            .arg(url.as_str())
            .output()
            .map_err(|error| {
                command_error(
                    DesktopAppServerErrorKind::Initialization,
                    format!("failed to run OAuth browser fixture: {error}"),
                )
            })?;
        if !result.status.success() {
            return Err(command_error(
                DesktopAppServerErrorKind::Initialization,
                format!(
                    "OAuth browser fixture failed: {}",
                    String::from_utf8_lossy(&result.stderr).trim()
                ),
            ));
        }
        return Ok(());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to open browser URL: {error}"),
        )
    })
}

const VENDORED_SKILL_NAMES: [&str; 4] = ["documents", "presentations", "spreadsheets", "pdf"];

fn validate_vendored_skills(source_root: &Path) -> Result<(), String> {
    for name in VENDORED_SKILL_NAMES {
        let source = source_root.join(name);
        for relative in ["SKILL.md", "agents/openai.yaml"] {
            if !source.join(relative).is_file() {
                return Err(format!(
                    "bundled Skill asset is missing: {}",
                    source.join(relative).display()
                ));
            }
        }
    }
    if !source_root.join("RUNTIME.md").is_file() {
        return Err(format!(
            "bundled artifact runtime contract is missing: {}",
            source_root.join("RUNTIME.md").display()
        ));
    }
    Ok(())
}

pub(crate) fn select_vendored_skills_source(
    packaged_sources: &[PathBuf],
    development_source: &Path,
    prefer_development: bool,
) -> Result<PathBuf, String> {
    let mut failures = Vec::new();
    if prefer_development {
        match validate_vendored_skills(development_source) {
            Ok(()) => return Ok(development_source.to_path_buf()),
            Err(error) => failures.push(error),
        }
    }
    for source in packaged_sources {
        match validate_vendored_skills(source) {
            Ok(()) => return Ok(source.to_path_buf()),
            Err(error) => failures.push(error),
        }
    }
    Err(format!(
        "bundled Skill assets not found; {}",
        failures.join("; ")
    ))
}

pub(crate) fn sync_vendored_skills(source_root: &Path, home: &Path) -> Result<PathBuf, String> {
    validate_vendored_skills(source_root)?;

    let vendored_dir = home.join("vendored");
    reject_symlink(&vendored_dir)?;
    fs::create_dir_all(&vendored_dir)
        .map_err(|error| format!("failed to create vendored Skills directory: {error}"))?;
    let skills_dir = vendored_dir.join("skills");
    reject_symlink(&skills_dir)?;
    fs::create_dir_all(&skills_dir)
        .map_err(|error| format!("failed to create vendored Skills directory: {error}"))?;

    for name in VENDORED_SKILL_NAMES {
        let source = source_root.join(name);
        let destination = skills_dir.join(name);
        remove_path_if_exists(&destination)?;
        copy_directory_tree(&source, &destination).map_err(|error| {
            format!(
                "failed to sync bundled Skill `{name}` to {}: {error}",
                destination.display()
            )
        })?;
    }
    let runtime_contract = source_root.join("RUNTIME.md");
    let runtime_contract_destination = skills_dir.join("RUNTIME.md");
    reject_symlink(&runtime_contract_destination)?;
    fs::copy(&runtime_contract, &runtime_contract_destination).map_err(|error| {
        format!(
            "failed to sync artifact runtime contract to {}: {error}",
            runtime_contract_destination.display()
        )
    })?;

    Ok(skills_dir)
}

pub(crate) fn install_vendored_artifact_runtime(
    source_root: &Path,
    skills_dir: &Path,
) -> Result<(), String> {
    install_or_update_vendored_artifact_runtime(source_root, skills_dir)
}

pub(crate) fn sync_vendored_skill(
    source: &Path,
    skill_name: &str,
    home: &Path,
) -> Result<PathBuf, String> {
    if skill_name.is_empty()
        || !skill_name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err("bundled Skill name contains unsupported characters".to_string());
    }
    for relative in ["SKILL.md", "agents/ruxex.yaml"] {
        if !source.join(relative).is_file() {
            return Err(format!(
                "bundled Skill asset is missing: {}",
                source.join(relative).display()
            ));
        }
    }
    let vendored = home.join("vendored");
    reject_symlink(&vendored)?;
    fs::create_dir_all(&vendored)
        .map_err(|error| format!("failed to create vendored Skills directory: {error}"))?;
    let skills = vendored.join("skills");
    reject_symlink(&skills)?;
    fs::create_dir_all(&skills)
        .map_err(|error| format!("failed to create vendored Skills directory: {error}"))?;
    let destination = skills.join(skill_name);
    remove_path_if_exists(&destination)?;
    copy_directory_tree(source, &destination).map_err(|error| {
        format!(
            "failed to sync bundled Skill `{skill_name}` to {}: {error}",
            destination.display()
        )
    })?;
    Ok(destination)
}

pub(crate) fn remove_vendored_skill(home: &Path, skill_name: &str) -> Result<(), String> {
    if skill_name.is_empty()
        || !skill_name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err("bundled Skill name contains unsupported characters".to_string());
    }
    let vendored = home.join("vendored");
    reject_symlink(&vendored)?;
    let skills = vendored.join("skills");
    reject_symlink(&skills)?;
    remove_path_if_exists(&skills.join(skill_name))
}

fn install_or_update_vendored_artifact_runtime(
    source_root: &Path,
    skills_dir: &Path,
) -> Result<(), String> {
    let Some(package_root) = source_root
        .ancestors()
        .find(|candidate| candidate.join("ruxex-package.json").is_file())
    else {
        #[cfg(debug_assertions)]
        install_or_update_development_artifact_tools(skills_dir)?;
        return Ok(());
    };

    let resources_source = package_root.join("ruxex-resources");
    let path_source = package_root.join("ruxex-path");
    let resources_destination = skills_dir.join("ruxex-resources");
    if artifact_runtime_version_matches(&resources_source, &resources_destination)? {
        return Ok(());
    }
    for path in [
        resources_source.join("node"),
        resources_source.join("licenses"),
        resources_source.join("ruxex-artifact-tool"),
    ] {
        if !path.is_dir() {
            return Err(format!(
                "bundled artifact runtime asset is missing: {}",
                path.display()
            ));
        }
    }
    if !resources_source.join("runtime-manifest.json").is_file() {
        return Err(format!(
            "bundled artifact runtime asset is missing: {}",
            resources_source.join("runtime-manifest.json").display()
        ));
    }
    let engine_source = path_source.join("ruxex-artifacts-engine");
    if !engine_source.is_file() {
        return Err(format!(
            "bundled artifact runtime asset is missing: {}",
            engine_source.display()
        ));
    }

    remove_path_if_exists(&resources_destination)?;
    fs::create_dir_all(&resources_destination)
        .map_err(|error| format!("failed to create artifact runtime resources: {error}"))?;
    for name in ["node", "licenses", "ruxex-artifact-tool"] {
        copy_directory_tree(
            &resources_source.join(name),
            &resources_destination.join(name),
        )
        .map_err(|error| format!("failed to sync artifact runtime resource `{name}`: {error}"))?;
    }
    fs::copy(
        resources_source.join("runtime-manifest.json"),
        resources_destination.join("runtime-manifest.json"),
    )
    .map_err(|error| format!("failed to sync artifact runtime manifest: {error}"))?;
    if !artifact_runtime_matches(&resources_source, &resources_destination)? {
        return Err("installed artifact runtime failed integrity verification".to_string());
    }

    let path_destination = skills_dir.join("ruxex-path");
    reject_symlink(&path_destination)?;
    fs::create_dir_all(&path_destination)
        .map_err(|error| format!("failed to create artifact runtime command directory: {error}"))?;
    let engine_destination = path_destination.join("ruxex-artifacts-engine");
    reject_symlink(&engine_destination)?;
    fs::copy(engine_source, &engine_destination)
        .map_err(|error| format!("failed to sync artifact runtime engine: {error}"))?;
    Ok(())
}

#[cfg(debug_assertions)]
fn install_or_update_development_artifact_tools(skills_dir: &Path) -> Result<(), String> {
    let development_resources = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../target/development-artifact-runtime/ruxex-resources");
    let target_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/debug");
    install_or_update_development_artifact_tools_at(skills_dir, &development_resources, &target_dir)
}

#[cfg(debug_assertions)]
fn install_or_update_development_artifact_tools_at(
    skills_dir: &Path,
    development_resources: &Path,
    target_dir: &Path,
) -> Result<(), String> {
    let executable_suffix = if cfg!(windows) { ".exe" } else { "" };
    let vendored_dir = skills_dir
        .parent()
        .ok_or_else(|| "vendored Skills directory has no parent".to_string())?;
    let development_tools_dir = vendored_dir.join(".development-tools");
    reject_symlink(&development_tools_dir)?;
    fs::create_dir_all(&development_tools_dir).map_err(|error| {
        format!(
            "failed to create development artifact cache {}: {error}",
            development_tools_dir.display()
        )
    })?;

    let cli_source = target_dir.join(format!("office-files{executable_suffix}"));
    let cli_cache = development_tools_dir.join(format!("office-files{executable_suffix}"));
    if cli_source.is_file() {
        copy_versioned_development_binary(
            &cli_source,
            &cli_cache,
            env!("RUXEX_OFFICE_FILES_VERSION"),
        )?;
        for name in VENDORED_SKILL_NAMES {
            let destination = skills_dir
                .join(name)
                .join(format!("office-files{executable_suffix}"));
            link_development_binary(&cli_cache, &destination)?;
        }
    }

    let engine_source = target_dir.join(format!("ruxex-artifacts-engine{executable_suffix}"));
    let engine_cache = development_tools_dir.join(format!("ruxex-artifacts-engine{executable_suffix}"));
    if engine_source.is_file() {
        let path_dir = skills_dir.join("ruxex-path");
        reject_symlink(&path_dir)?;
        fs::create_dir_all(&path_dir).map_err(|error| {
            format!("failed to create development artifact command directory: {error}")
        })?;
        let engine_destination =
            path_dir.join(format!("ruxex-artifacts-engine{executable_suffix}"));
        copy_versioned_development_binary(
            &engine_source,
            &engine_cache,
            env!("RUXEX_ARTIFACTS_ENGINE_VERSION"),
        )?;
        link_development_binary(&engine_cache, &engine_destination)?;
    }

    let resources_destination = skills_dir.join("ruxex-resources");
    if development_resources
        .join("runtime-manifest.json")
        .is_file()
        && artifact_runtime_version_matches(&development_resources, &resources_destination)?
    {
        return Ok(());
    }

    if development_resources
        .join("runtime-manifest.json")
        .is_file()
    {
        for name in ["node", "licenses", "ruxex-artifact-tool"] {
            if !development_resources.join(name).is_dir() {
                return Err(format!(
                    "development artifact runtime asset is missing: {}",
                    development_resources.join(name).display()
                ));
            }
        }
        remove_path_if_exists(&resources_destination)?;
        fs::create_dir_all(&resources_destination).map_err(|error| {
            format!("failed to create development artifact runtime resources: {error}")
        })?;
        for name in ["node", "licenses", "ruxex-artifact-tool"] {
            copy_directory_tree(
                &development_resources.join(name),
                &resources_destination.join(name),
            )
            .map_err(|error| {
                format!("failed to sync development artifact runtime resource `{name}`: {error}")
            })?;
        }
        fs::copy(
            development_resources.join("runtime-manifest.json"),
            resources_destination.join("runtime-manifest.json"),
        )
        .map_err(|error| {
            format!("failed to sync development artifact runtime manifest: {error}")
        })?;
        if !artifact_runtime_matches(&development_resources, &resources_destination)? {
            return Err(
                "installed development artifact runtime failed integrity verification".to_string(),
            );
        }
    }
    Ok(())
}

#[cfg(debug_assertions)]
fn copy_versioned_development_binary(
    source: &Path,
    destination: &Path,
    version: &str,
) -> Result<(), String> {
    reject_symlink(destination)?;
    let version_path = destination.with_extension("version");
    reject_symlink(&version_path)?;
    if destination.is_file()
        && fs::read_to_string(&version_path)
            .is_ok_and(|cached_version| cached_version.trim() == version)
    {
        return Ok(());
    }

    let temporary = destination.with_extension("next");
    reject_symlink(&temporary)?;
    remove_path_if_exists(&temporary)?;
    fs::copy(source, &temporary).map_err(|error| {
        format!(
            "failed to cache development artifact {}: {error}",
            source.display()
        )
    })?;
    remove_path_if_exists(destination)?;
    fs::rename(&temporary, destination).map_err(|error| {
        format!(
            "failed to install development artifact {}: {error}",
            destination.display()
        )
    })?;
    fs::write(&version_path, format!("{version}\n")).map_err(|error| {
        format!(
            "failed to record development artifact version {}: {error}",
            version_path.display()
        )
    })?;
    Ok(())
}

#[cfg(debug_assertions)]
fn link_development_binary(source: &Path, destination: &Path) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "failed to create development artifact directory {}: {error}",
                parent.display()
            )
        })?;
    }
    reject_symlink(destination)?;
    remove_path_if_exists(destination)?;
    fs::hard_link(source, destination)
        .or_else(|_| fs::copy(source, destination).map(|_| ()))
        .map_err(|error| {
            format!(
                "failed to install development artifact {}: {error}",
                destination.display()
            )
        })
}

fn artifact_runtime_version_matches(source: &Path, destination: &Path) -> Result<bool, String> {
    let source_manifest_path = source.join("runtime-manifest.json");
    let source_manifest = fs::read(&source_manifest_path).map_err(|error| {
        format!(
            "failed to read artifact runtime manifest {}: {error}",
            source_manifest_path.display()
        )
    })?;
    let destination_manifest = match fs::read(destination.join("runtime-manifest.json")) {
        Ok(manifest) => manifest,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => {
            return Err(format!(
                "failed to read installed artifact runtime manifest: {error}"
            ));
        }
    };
    Ok(Sha256::digest(source_manifest) == Sha256::digest(destination_manifest))
}

fn artifact_runtime_matches(source: &Path, destination: &Path) -> Result<bool, String> {
    if !artifact_runtime_version_matches(source, destination)?
        || destination.join("python").exists()
    {
        return Ok(false);
    }
    let source_manifest = fs::read(source.join("runtime-manifest.json"))
        .map_err(|error| format!("failed to read artifact runtime manifest: {error}"))?;
    let manifest: serde_json::Value = serde_json::from_slice(&source_manifest)
        .map_err(|error| format!("failed to parse artifact runtime manifest: {error}"))?;
    if manifest
        .get("schemaVersion")
        .and_then(serde_json::Value::as_u64)
        != Some(3)
    {
        return Ok(false);
    }
    for (manifest_path, relative) in [
        ("inputs/nodeRuntimeSha256", "node"),
        ("inputs/artifactSdkSha256", "ruxex-artifact-tool"),
        ("inputs/licenseRuntimeSha256", "licenses"),
    ] {
        let Some(expected) = manifest
            .pointer(&format!("/{manifest_path}"))
            .and_then(serde_json::Value::as_str)
        else {
            return Ok(false);
        };
        let tree = destination.join(relative);
        if !tree.is_dir() || hash_artifact_runtime_tree(&tree)? != expected {
            return Ok(false);
        }
    }
    for relative in [
        "node/bin/node",
        "licenses/THIRD_PARTY_NOTICES.md",
        "ruxex-artifact-tool/src/loader.mjs",
        "ruxex-artifact-tool/src/runner.mjs",
        "node/node_modules/pptxgenjs/package.json",
        "node/node_modules/docx/package.json",
    ] {
        if !destination.join(relative).is_file() {
            return Ok(false);
        }
    }
    if destination.join("native").exists() || destination.join("bin/override").exists() {
        return Ok(false);
    }
    Ok(true)
}

fn hash_artifact_runtime_tree(root: &Path) -> Result<String, String> {
    fn collect_files(root: &Path, current: &Path, files: &mut Vec<PathBuf>) -> std::io::Result<()> {
        for entry in fs::read_dir(current)? {
            let entry = entry?;
            let path = entry.path();
            let file_type = entry.file_type()?;
            if file_type.is_dir() {
                collect_files(root, &path, files)?;
            } else if file_type.is_file() || file_type.is_symlink() {
                files.push(path.strip_prefix(root).unwrap_or(&path).to_path_buf());
            }
        }
        Ok(())
    }

    let mut files = Vec::new();
    collect_files(root, root, &mut files).map_err(|error| {
        format!(
            "failed to enumerate runtime tree {}: {error}",
            root.display()
        )
    })?;
    files.sort_by_key(|path| path.to_string_lossy().replace('\\', "/"));

    let mut digest = Sha256::new();
    for relative in files {
        let path = root.join(&relative);
        let relative = relative
            .to_str()
            .ok_or_else(|| format!("runtime path is not valid UTF-8: {}", path.display()))?
            .replace('\\', "/");
        let metadata = fs::symlink_metadata(&path).map_err(|error| {
            format!("failed to inspect runtime file {}: {error}", path.display())
        })?;
        digest.update(relative.as_bytes());
        digest.update([0]);
        digest.update(runtime_file_mode(&metadata).to_be_bytes());

        if metadata.file_type().is_symlink() {
            digest.update(b"symlink\0");
            let target = fs::read_link(&path).map_err(|error| {
                format!("failed to read runtime symlink {}: {error}", path.display())
            })?;
            digest.update(target.as_os_str().to_string_lossy().as_bytes());
            digest.update([0]);
            continue;
        }
        let mut file = fs::File::open(&path)
            .map_err(|error| format!("failed to read runtime file {}: {error}", path.display()))?;
        let mut buffer = [0; 64 * 1024];
        let mut file_digest = Sha256::new();
        loop {
            let read = file.read(&mut buffer).map_err(|error| {
                format!("failed to read runtime file {}: {error}", path.display())
            })?;
            if read == 0 {
                break;
            }
            file_digest.update(&buffer[..read]);
        }
        digest.update(file_digest.finalize());
        digest.update([0]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

#[cfg(unix)]
fn runtime_file_mode(metadata: &fs::Metadata) -> u16 {
    use std::os::unix::fs::PermissionsExt;
    (metadata.permissions().mode() & 0o7777) as u16
}

#[cfg(not(unix))]
fn runtime_file_mode(metadata: &fs::Metadata) -> u16 {
    u16::from(metadata.permissions().readonly())
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(format!(
            "vendored Skills path must not be a symlink: {}",
            path.display()
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "failed to inspect vendored Skills path {}: {error}",
            path.display()
        )),
    }
}

fn remove_path_if_exists(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() || metadata.is_file() => {
            fs::remove_file(path)
        }
        Ok(_) => fs::remove_dir_all(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "failed to inspect bundled Skill path {}: {error}",
                path.display()
            ));
        }
    }
    .map_err(|error| {
        format!(
            "failed to replace bundled Skill path {}: {error}",
            path.display()
        )
    })
}

fn copy_directory_tree(source: &Path, destination: &Path) -> std::io::Result<()> {
    fs::create_dir_all(destination)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let source_path = entry.path();
        let destination_path = destination.join(entry.file_name());
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_directory_tree(&source_path, &destination_path)?;
        } else if file_type.is_file() {
            fs::copy(source_path, destination_path)?;
        } else if file_type.is_symlink() {
            let target = fs::read_link(&source_path)?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(target, destination_path)?;
            #[cfg(windows)]
            {
                let resolved_target = if target.is_absolute() {
                    target.clone()
                } else {
                    source_path.parent().unwrap_or(source).join(&target)
                };
                if fs::metadata(resolved_target).is_ok_and(|metadata| metadata.is_dir()) {
                    std::os::windows::fs::symlink_dir(target, destination_path)?;
                } else {
                    std::os::windows::fs::symlink_file(target, destination_path)?;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::{
        TEST_RUXEX_HOME_LOCK, TestRuxexHomeOverride, hash_artifact_runtime_tree,
        install_or_update_development_artifact_tools_at, install_vendored_artifact_runtime,
        product_identity, read_image_file_from_roots, read_image_file_sync,
        ruxex_home_from_user_home, select_vendored_skills_source, sync_vendored_skills,
    };
    use crate::desktop_config::DesktopConfig;
    use crate::marketplace_assets::{
        detect_marketplace_image_mime, read_marketplace_asset_file_from_roots,
        validate_marketplace_asset_url, validate_marketplace_svg,
    };

    #[cfg(not(feature = "example"))]
    use crate::desktop_config::default_config;

    #[cfg(feature = "example")]
    use super::initialize_provider_home;

    fn test_default_config() -> DesktopConfig {
        #[cfg(feature = "example")]
        {
            return crate::desktop_config::example_provider_config(None);
        }

        #[cfg(not(feature = "example"))]
        {
            default_config()
        }
    }

    fn write_vendored_skill_fixture(root: &Path, file_content: &str) {
        fs::create_dir_all(root).unwrap();
        fs::write(root.join("RUNTIME.md"), "shared runtime contract\n").unwrap();
        for name in ["documents", "presentations", "spreadsheets", "pdf"] {
            let skill = root.join(name);
            fs::create_dir_all(skill.join("agents")).unwrap();
            fs::write(skill.join("SKILL.md"), file_content).unwrap();
            fs::write(skill.join("agents/openai.yaml"), "interface: {}\n").unwrap();
        }
    }

    fn write_artifact_runtime_fixture(resources: &Path) {
        for relative in [
            "node/bin/node",
            "node/node_modules/pptxgenjs/package.json",
            "node/node_modules/docx/package.json",
            "ruxex-artifact-tool/src/loader.mjs",
            "ruxex-artifact-tool/src/runner.mjs",
            "licenses/THIRD_PARTY_NOTICES.md",
        ] {
            let path = resources.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "runtime fixture").unwrap();
        }
        let manifest = serde_json::json!({
            "schemaVersion": 3,
            "target": "x86_64-unknown-linux-gnu",
            "nodeVersion": "24.22.1",
            "inputs": {
                "nodeRuntimeSha256": hash_artifact_runtime_tree(&resources.join("node")).unwrap(),
                "artifactSdkSha256": hash_artifact_runtime_tree(&resources.join("ruxex-artifact-tool")).unwrap(),
                "licenseRuntimeSha256": hash_artifact_runtime_tree(&resources.join("licenses")).unwrap()
            }
        });
        fs::write(
            resources.join("runtime-manifest.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn image_file_reader_enforces_allowed_roots_types_and_size() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-image-reader-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let outside = root.with_extension("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();

        let png = root.join("logo.png");
        fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
        assert_eq!(
            read_image_file_from_roots(&png, &[&root]).unwrap(),
            "data:image/png;base64,iVBORw0KGgo="
        );

        let unsupported = root.join("unsupported.svg");
        fs::write(&unsupported, b"<svg/>").unwrap();
        assert!(read_image_file_from_roots(&unsupported, &[&root]).is_err());
        assert!(read_image_file_from_roots(Path::new("relative.png"), &[&root]).is_err());

        let outside_png = outside.join("outside.png");
        fs::write(&outside_png, b"\x89PNG\r\n\x1a\n").unwrap();
        assert!(read_image_file_from_roots(&outside_png, &[&root]).is_err());

        let oversized = root.join("large.png");
        fs::write(&oversized, vec![b'x'; 16 * 1024 * 1024 + 1]).unwrap();
        assert!(
            read_image_file_from_roots(&oversized, &[&root])
                .unwrap_err()
                .message
                .contains("16 MiB")
        );
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn image_file_command_reads_from_the_configured_desktop_home() {
        let _env_lock = TEST_RUXEX_HOME_LOCK.lock().unwrap();
        let home = std::env::temp_dir().join(format!(
            "ruxex-image-command-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&home).unwrap();
        let _home_override = TestRuxexHomeOverride::set(&home);
        let image = home.join("command.png");
        fs::write(&image, b"\x89PNG\r\n\x1a\n").unwrap();

        assert_eq!(
            read_image_file_sync(image.display().to_string()).unwrap(),
            "data:image/png;base64,iVBORw0KGgo="
        );

        drop(_home_override);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn sync_vendored_skills_updates_only_bundled_skill_directories() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-skills-sync-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let source = root.join("package/ruxex-resources/vendored/skills");
        let home = root.join("home");
        write_vendored_skill_fixture(&source, "new bundled skill\n");
        fs::create_dir_all(home.join("skills/user-skill")).unwrap();
        fs::write(home.join("skills/user-skill/SKILL.md"), "user\n").unwrap();
        fs::create_dir_all(home.join("vendored/skills/presentations")).unwrap();
        fs::write(
            home.join("vendored/skills/presentations/obsolete.txt"),
            "stale bundled file\n",
        )
        .unwrap();
        fs::create_dir_all(home.join("vendored/skills/custom")).unwrap();
        fs::write(home.join("vendored/skills/custom/SKILL.md"), "custom\n").unwrap();

        let result = sync_vendored_skills(&source, &home);

        assert_eq!(result.unwrap(), home.join("vendored/skills"));
        assert_eq!(
            fs::read_to_string(home.join("vendored/skills/RUNTIME.md")).unwrap(),
            "shared runtime contract\n"
        );
        for name in ["documents", "presentations", "spreadsheets", "pdf"] {
            assert_eq!(
                fs::read_to_string(home.join(format!("vendored/skills/{name}/SKILL.md"))).unwrap(),
                "new bundled skill\n"
            );
            assert!(
                home.join(format!("vendored/skills/{name}/agents/openai.yaml"))
                    .is_file()
            );
        }
        assert!(
            !home
                .join("vendored/skills/presentations/obsolete.txt")
                .exists()
        );
        assert_eq!(
            fs::read_to_string(home.join("vendored/skills/custom/SKILL.md")).unwrap(),
            "custom\n"
        );
        assert_eq!(
            fs::read_to_string(home.join("skills/user-skill/SKILL.md")).unwrap(),
            "user\n"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn sync_vendored_skills_rejects_missing_bundled_assets() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-skills-missing-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let source = root.join("package/ruxex-resources/vendored/skills");
        let home = root.join("home");
        write_vendored_skill_fixture(&source, "bundled skill\n");
        fs::remove_dir_all(source.join("pdf")).unwrap();

        let error = sync_vendored_skills(&source, &home).unwrap_err();

        assert!(error.contains("pdf"));
        assert!(!home.join("vendored/skills").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn artifact_runtime_assets_are_staged_when_the_skill_source_is_packaged() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-runtime-sync-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let package = root.join("ruxex-package");
        let source = package.join("ruxex-resources/vendored/skills");
        let resources = package.join("ruxex-resources");
        let engine = package.join("ruxex-path/ruxex-artifacts-engine");
        let home = root.join("home");
        write_vendored_skill_fixture(&source, "bundled");
        fs::write(package.join("ruxex-package.json"), "{}").unwrap();
        fs::create_dir_all(resources.join("node/bin")).unwrap();
        fs::write(resources.join("node/bin/node"), "runtime").unwrap();
        for package in ["pptxgenjs", "docx"] {
            let package_manifest =
                resources.join(format!("node/node_modules/{package}/package.json"));
            fs::create_dir_all(package_manifest.parent().unwrap()).unwrap();
            fs::write(package_manifest, "{}\n").unwrap();
        }
        fs::create_dir_all(resources.join("ruxex-artifact-tool/src")).unwrap();
        fs::write(
            resources.join("ruxex-artifact-tool/src/loader.mjs"),
            "loader",
        )
        .unwrap();
        fs::write(
            resources.join("ruxex-artifact-tool/src/runner.mjs"),
            "runner",
        )
        .unwrap();
        fs::write(resources.join("ruxex-artifact-tool/index.mjs"), "tool").unwrap();
        write_artifact_runtime_fixture(&resources);
        fs::create_dir_all(engine.parent().unwrap()).unwrap();
        fs::write(&engine, "engine").unwrap();

        let staged = sync_vendored_skills(&source, &home).unwrap();
        install_vendored_artifact_runtime(&source, &staged).unwrap();

        assert_eq!(
            fs::read_to_string(staged.join("ruxex-resources/node/bin/node")).unwrap(),
            "runtime fixture"
        );
        assert!(!staged.join("ruxex-resources/python").exists());
        assert_eq!(
            fs::read_to_string(staged.join("RUNTIME.md")).unwrap(),
            "shared runtime contract\n"
        );
        assert_eq!(
            fs::read_to_string(staged.join("ruxex-resources/ruxex-artifact-tool/index.mjs"))
                .unwrap(),
            "tool"
        );
        assert_eq!(
            fs::read_to_string(staged.join("ruxex-path/ruxex-artifacts-engine")).unwrap(),
            "engine"
        );
        let runtime_marker = staged.join("ruxex-resources/install-sentinel");
        fs::write(&runtime_marker, "preserved").unwrap();
        let staged = sync_vendored_skills(&source, &home).unwrap();
        install_vendored_artifact_runtime(&source, &staged).unwrap();
        assert_eq!(fs::read_to_string(&runtime_marker).unwrap(), "preserved");
        let stale_python = staged.join("ruxex-resources/python/bin/python3");
        fs::create_dir_all(stale_python.parent().unwrap()).unwrap();
        fs::write(&stale_python, "old runtime").unwrap();
        let staged = sync_vendored_skills(&source, &home).unwrap();
        install_vendored_artifact_runtime(&source, &staged).unwrap();
        assert!(stale_python.exists());
        assert_eq!(fs::read_to_string(&runtime_marker).unwrap(), "preserved");
        fs::write(
            staged.join("ruxex-resources/node/bin/node"),
            "corrupted runtime",
        )
        .unwrap();
        let staged = sync_vendored_skills(&source, &home).unwrap();
        install_vendored_artifact_runtime(&source, &staged).unwrap();
        assert_eq!(fs::read_to_string(&runtime_marker).unwrap(), "preserved");
        assert_eq!(
            fs::read_to_string(staged.join("ruxex-resources/node/bin/node")).unwrap(),
            "corrupted runtime"
        );
        let manifest_path = resources.join("runtime-manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["buildId"] = serde_json::json!("next");
        fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(&runtime_marker, "preserved").unwrap();
        let staged = sync_vendored_skills(&source, &home).unwrap();
        install_vendored_artifact_runtime(&source, &staged).unwrap();
        assert!(!runtime_marker.exists());
        assert!(!stale_python.exists());
        assert_eq!(
            fs::read_to_string(staged.join("ruxex-resources/node/bin/node")).unwrap(),
            "runtime fixture"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn artifact_runtime_install_reports_missing_manifest() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-runtime-errors-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let package = root.join("ruxex-package");
        let source = package.join("ruxex-resources/vendored/skills");
        let home = root.join("home");
        write_vendored_skill_fixture(&source, "bundled");
        fs::write(package.join("ruxex-package.json"), "{}").unwrap();

        let staged = sync_vendored_skills(&source, &home).unwrap();
        let error = install_vendored_artifact_runtime(&source, &staged).unwrap_err();
        assert!(error.contains("runtime-manifest.json"));
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(debug_assertions)]
    #[test]
    fn development_binaries_are_restored_when_runtime_manifest_matches() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-development-artifacts-install-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let development_resources = root.join("development/ruxex-resources");
        let skills = root.join("home/vendored/skills");
        let target = root.join("target/debug");
        for name in ["documents", "presentations", "spreadsheets", "pdf"] {
            fs::create_dir_all(skills.join(name)).unwrap();
        }
        fs::create_dir_all(development_resources.join("node/bin")).unwrap();
        fs::write(development_resources.join("node/bin/node"), "node").unwrap();
        for package in ["pptxgenjs", "docx"] {
            let manifest =
                development_resources.join(format!("node/node_modules/{package}/package.json"));
            fs::create_dir_all(manifest.parent().unwrap()).unwrap();
            fs::write(manifest, "{}\n").unwrap();
        }
        for relative in [
            "ruxex-artifact-tool/src/loader.mjs",
            "ruxex-artifact-tool/src/runner.mjs",
        ] {
            let path = development_resources.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "tool").unwrap();
        }
        write_artifact_runtime_fixture(&development_resources);
        for name in ["node", "licenses", "ruxex-artifact-tool"] {
            super::copy_directory_tree(
                &development_resources.join(name),
                &skills.join(format!("ruxex-resources/{name}")),
            )
            .unwrap();
        }
        fs::create_dir_all(skills.join("ruxex-resources")).unwrap();
        fs::copy(
            development_resources.join("runtime-manifest.json"),
            skills.join("ruxex-resources/runtime-manifest.json"),
        )
        .unwrap();
        let runtime_marker = skills.join("ruxex-resources/install-sentinel");
        fs::write(&runtime_marker, "preserved").unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("office-files"), "launcher").unwrap();
        fs::write(target.join("ruxex-artifacts-engine"), "engine").unwrap();

        install_or_update_development_artifact_tools_at(&skills, &development_resources, &target)
            .unwrap();

        assert_eq!(
            fs::read_to_string(skills.join("presentations/office-files")).unwrap(),
            "launcher"
        );
        assert_eq!(
            fs::read_to_string(skills.join("ruxex-path/ruxex-artifacts-engine")).unwrap(),
            "engine"
        );
        assert_eq!(fs::read_to_string(&runtime_marker).unwrap(), "preserved");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn skills_source_selection_prefers_development_for_debug_and_package_for_release() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-selection-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let first = root.join("first");
        let second = root.join("second");
        let development = root.join("development");
        write_vendored_skill_fixture(&second, "packaged");
        write_vendored_skill_fixture(&development, "development");

        assert_eq!(
            select_vendored_skills_source(&[first.clone(), second.clone()], &development, true)
                .unwrap(),
            development
        );
        assert_eq!(
            select_vendored_skills_source(&[first, second.clone()], &development, false).unwrap(),
            second
        );
        assert!(select_vendored_skills_source(&[], &root.join("missing"), false).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn desktop_home_is_isolated_under_user_home() {
        assert_eq!(
            ruxex_home_from_user_home(Path::new("/home/user"), &test_default_config()),
            Path::new("/home/user/.ruxex_desktop"),
        );
    }

    #[test]
    fn desktop_product_identity_is_separate_from_tui_branding() {
        let config = test_default_config();
        let identity = product_identity(&config);

        assert_eq!(identity.product_name(), "Ruxex Desktop");
        assert_eq!(identity.product_slug(), "ruxex-desktop");
        assert_eq!(identity.home_dir_name(), ".ruxex_desktop");
    }

    #[test]
    fn marketplace_asset_urls_are_limited_to_allowed_https_hosts() {
        assert!(
            validate_marketplace_asset_url(
                "https://raw.githubusercontent.com/acme/plugin/main/logo.svg"
            )
            .is_some()
        );
        for value in [
            "http://raw.githubusercontent.com/acme/plugin/main/logo.svg",
            "https://raw.githubusercontent.com.evil/acme/plugin/main/logo.svg",
            "https://user@raw.githubusercontent.com/acme/plugin/main/logo.svg",
            "https://raw.githubusercontent.com:444/acme/plugin/main/logo.svg",
            "https://raw.githubusercontent.com/acme/plugin/main/logo.svg?x=1",
            "https://raw.githubusercontent.com/acme/plugin/main/logo.svg#x",
            "https://raw.githubusercontent.com/acme/plugin/main/%2e%2e/logo.svg",
            "https://example.com/acme/plugin/main/logo.svg",
        ] {
            assert!(
                validate_marketplace_asset_url(value).is_none(),
                "URL should be rejected: {value}"
            );
        }
    }

    #[test]
    fn marketplace_image_validation_checks_content_and_svg_safety() {
        assert_eq!(
            detect_marketplace_image_mime(b"\x89PNG\r\n\x1a\n"),
            Some("image/png")
        );
        assert_eq!(
            detect_marketplace_image_mime(b"<svg xmlns=\"http://www.w3.org/2000/svg\" />"),
            Some("image/svg+xml")
        );
        assert!(validate_marketplace_svg(b"<svg><path /></svg>").is_ok());
        for value in [
            b"<svg><script>alert(1)</script></svg>".as_slice(),
            b"<svg onload=\"alert(1)\"></svg>".as_slice(),
            b"<svg><use href=\"https://example.com/icon.svg\" /></svg>".as_slice(),
        ] {
            assert!(validate_marketplace_svg(value).is_err());
        }
    }

    #[test]
    fn local_marketplace_asset_reader_revalidates_path_and_bytes() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-marketplace-asset-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("logo.png");
        fs::write(&path, b"\x89PNG\r\n\x1a\n").unwrap();

        let data_url = read_marketplace_asset_file_from_roots(&path, &[root.as_path()]).unwrap();
        assert_eq!(data_url, "data:image/png;base64,iVBORw0KGgo=");
        assert!(
            read_marketplace_asset_file_from_roots(&root.join("missing.png"), &[root.as_path()])
                .is_err()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(feature = "example")]
    #[test]
    fn dummy_provider_home_initialization_writes_and_validates_marker() {
        let home = std::env::temp_dir().join(format!(
            "ruxex-desktop-provider-home-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&home);

        let config = test_default_config();
        initialize_provider_home(
            &home,
            &product_identity(&config),
            &config.provider_factory.1,
        )
        .unwrap();
        let marker_path = home.join(product_identity(&config).home_marker_file());
        let marker = fs::read_to_string(&marker_path).unwrap();
        let marker: serde_json::Value = serde_json::from_str(&marker).unwrap();
        assert_eq!(marker["providerKind"], "dummy");

        initialize_provider_home(
            &home,
            &product_identity(&config),
            &config.provider_factory.1,
        )
        .unwrap();

        let _ = fs::remove_dir_all(home);
    }

    #[cfg(feature = "example")]
    #[test]
    fn legacy_example_provider_home_is_migrated_to_dummy() {
        let home = std::env::temp_dir().join(format!(
            "ruxex-desktop-legacy-example-home-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        fs::write(
            home.join(product_identity(&test_default_config()).home_marker_file()),
            serde_json::json!({
                "formatVersion": 2,
                "providerKind": "example",
                "providerProtocolVersion": ruxex::provider::contract::CURRENT_PROVIDER_PROTOCOL_VERSION,
                "serverSignature": "legacy-example-signature"
            })
            .to_string(),
        )
        .unwrap();

        let config = test_default_config();
        initialize_provider_home(
            &home,
            &product_identity(&config),
            &config.provider_factory.1,
        )
        .unwrap();

        let marker: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(home.join(product_identity(&config).home_marker_file())).unwrap(),
        )
        .unwrap();
        assert_eq!(marker["providerKind"], "dummy");
        assert_eq!(marker["serverSignature"], "legacy-example-signature");

        let _ = fs::remove_dir_all(home);
    }

    #[cfg(feature = "example")]
    #[test]
    fn legacy_nonempty_home_is_initialized_without_deleting_data() {
        let home =
            std::env::temp_dir().join(format!("ruxex-desktop-legacy-home-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(home.join("app-server-daemon")).unwrap();
        fs::write(home.join("schedules.json"), "[]\n").unwrap();

        let config = test_default_config();
        initialize_provider_home(
            &home,
            &product_identity(&config),
            &config.provider_factory.1,
        )
        .unwrap();

        assert!(home.join("schedules.json").is_file());
        assert!(
            home.join(product_identity(&config).home_marker_file())
                .is_file()
        );

        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn vendored_skills_source_uses_the_plugin_tree_when_dev_package_is_unstaged() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-vendored-skills-source-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let staged = root.join("staged/ruxex-resources/vendored/skills");
        let development = root.join("plugins/ruxex-artifacts/skills");
        write_vendored_skill_fixture(&development, "development skill\n");

        assert_eq!(
            super::select_vendored_skills_source(
                std::slice::from_ref(&staged),
                &development,
                true,
            )
            .unwrap(),
            development
        );
        assert!(
            super::select_vendored_skills_source(
                std::slice::from_ref(&staged),
                &development,
                false,
            )
            .is_err()
        );
        let _ = fs::remove_dir_all(root);
    }
}
