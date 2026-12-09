use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use tauri::State;

use crate::desktop_config::DesktopRuntimeState;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};

static GITIGNORE_LOCK: Mutex<()> = Mutex::new(());
const GITIGNORE_START: &str = "# BEGIN Ruxex managed attachment rules";
const GITIGNORE_END: &str = "# END Ruxex managed attachment rules";

#[tauri::command]
pub(crate) async fn store_chat_attachment(
    workspace: String,
    source_path: String,
    state: State<'_, DesktopRuntimeState>,
) -> CommandResult<String> {
    let metadata_dir_name = state.config().workspace_metadata_dir_name.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store_attachment(
            Path::new(&workspace),
            &metadata_dir_name,
            Path::new(&source_path),
        )
    })
    .await
    .map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to store chat attachment: {error}"),
        )
    })?
    .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))
}

fn store_attachment(
    workspace: &Path,
    metadata_dir_name: &str,
    source: &Path,
) -> Result<String, String> {
    validate_workspace_metadata_dir_name(metadata_dir_name)?;
    if !workspace.is_absolute() {
        return Err("chat attachment workspace path must be absolute".to_string());
    }
    let workspace = workspace
        .canonicalize()
        .map_err(|error| format!("chat attachment workspace cannot be opened: {error}"))?;
    if !workspace.is_dir() {
        return Err("chat attachment workspace must be a directory".to_string());
    }
    if !source.is_absolute() {
        return Err("chat attachment source path must be absolute".to_string());
    }
    let source = source
        .canonicalize()
        .map_err(|error| format!("chat attachment source cannot be opened: {error}"))?;
    if !source.is_file() {
        return Err("chat attachment source must be a regular file".to_string());
    }

    let metadata_dir = workspace.join(metadata_dir_name);
    ensure_owned_directory(&workspace, &metadata_dir)?;
    ensure_attachments_gitignore(&metadata_dir)?;

    let attachments_dir = metadata_dir.join("attachments");
    ensure_owned_directory(&workspace, &attachments_dir)?;
    let basename = source
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("attachment");
    let safe_basename = sanitize_file_name(basename);

    for _ in 0..10 {
        let filename = format!("{:032x}-{safe_basename}", rand::random::<u128>());
        let target = attachments_dir.join(&filename);
        match copy_without_overwrite(&source, &target) {
            Ok(()) => {
                let relative = PathBuf::from(metadata_dir_name)
                    .join("attachments")
                    .join(filename);
                return Ok(relative.to_string_lossy().replace('\\', "/"));
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(format!("failed to copy chat attachment: {error}"));
            }
        }
    }

    Err("failed to allocate a unique chat attachment filename".to_string())
}

fn validate_workspace_metadata_dir_name(name: &str) -> Result<(), String> {
    let mut components = Path::new(name).components();
    if name.is_empty()
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || !matches!(components.next(), Some(Component::Normal(_)))
        || components.next().is_some()
    {
        return Err("workspace metadata directory name must be a single path segment".to_string());
    }
    Ok(())
}

fn ensure_owned_directory(workspace: &Path, directory: &Path) -> Result<(), String> {
    match fs::symlink_metadata(directory) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err("workspace attachment directories cannot be symbolic links".to_string());
        }
        Ok(metadata) if !metadata.is_dir() => {
            return Err("workspace attachment path must be a directory".to_string());
        }
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => {
            fs::create_dir(directory).map_err(|error| {
                format!("failed to create workspace attachment directory: {error}")
            })?;
        }
        Err(error) => {
            return Err(format!(
                "failed to inspect workspace attachment directory: {error}"
            ));
        }
    }
    let canonical = directory
        .canonicalize()
        .map_err(|error| format!("workspace attachment directory cannot be opened: {error}"))?;
    if !canonical.starts_with(workspace) {
        return Err(
            "workspace attachment directory must stay inside the thread workspace".to_string(),
        );
    }
    Ok(())
}

fn sanitize_file_name(name: &str) -> String {
    let sanitized = name
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || matches!(character, '.' | '_' | '-') {
                character
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('.')
        .to_string();
    if sanitized.is_empty() {
        "attachment".to_string()
    } else {
        sanitized
    }
}

fn copy_without_overwrite(source: &Path, target: &Path) -> std::io::Result<()> {
    let mut source_file = fs::File::open(source)?;
    let mut target_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)?;
    let result = std::io::copy(&mut source_file, &mut target_file).map(|_| ());
    if result.is_err() {
        let _ = fs::remove_file(target);
    }
    result
}

fn ensure_attachments_gitignore(metadata_dir: &Path) -> Result<(), String> {
    let _lock = GITIGNORE_LOCK
        .lock()
        .map_err(|_| "workspace attachment ignore-file lock is unavailable".to_string())?;
    let gitignore = metadata_dir.join(".gitignore");
    if let Ok(metadata) = fs::symlink_metadata(&gitignore) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("workspace attachment .gitignore must be a regular file".to_string());
        }
    }
    let mut contents = String::new();
    match fs::File::open(&gitignore) {
        Ok(mut file) => {
            file.read_to_string(&mut contents)
                .map_err(|error| format!("failed to read workspace .gitignore: {error}"))?;
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(format!("failed to open workspace .gitignore: {error}")),
    }
    if contents.contains(GITIGNORE_START) && contents.contains(GITIGNORE_END) {
        return Ok(());
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&gitignore)
        .map_err(|error| format!("failed to update workspace .gitignore: {error}"))?;
    if !contents.is_empty() && !contents.ends_with('\n') {
        file.write_all(b"\n")
            .map_err(|error| format!("failed to update workspace .gitignore: {error}"))?;
    }
    file.write_all(format!("{GITIGNORE_START}\n/attachments/\n{GITIGNORE_END}\n").as_bytes())
        .map_err(|error| format!("failed to update workspace .gitignore: {error}"))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use rand::random;

    use super::{
        copy_without_overwrite, ensure_attachments_gitignore, store_attachment,
        validate_workspace_metadata_dir_name,
    };

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("ruxex-chat-attachments-{}", random::<u64>()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn rejects_workspace_metadata_names_that_are_not_single_path_segments() {
        for name in ["", ".", "..", "../outside", "nested/name", "/tmp/other"] {
            assert!(
                validate_workspace_metadata_dir_name(name).is_err(),
                "accepted {name:?}"
            );
        }
        assert!(validate_workspace_metadata_dir_name(".ruxex").is_ok());
    }

    #[test]
    fn copies_non_image_bytes_to_a_unique_relative_path() {
        let workspace = TestDirectory::new();
        let source_dir = TestDirectory::new();
        let first_source = source_dir.path().join("first").join("report.pdf");
        let second_source = source_dir.path().join("second").join("report.pdf");
        fs::create_dir_all(first_source.parent().unwrap()).unwrap();
        fs::create_dir_all(second_source.parent().unwrap()).unwrap();
        fs::write(&first_source, b"first binary\0payload").unwrap();
        fs::write(&second_source, b"second payload").unwrap();

        let first = store_attachment(workspace.path(), ".ruxex", &first_source).unwrap();
        let second = store_attachment(workspace.path(), ".ruxex", &second_source).unwrap();

        assert!(first.starts_with(".ruxex/attachments/"));
        assert!(first.ends_with("-report.pdf"));
        assert_ne!(first, second);
        assert_eq!(
            fs::read(workspace.path().join(&first)).unwrap(),
            b"first binary\0payload"
        );
        assert_eq!(
            fs::read(workspace.path().join(&second)).unwrap(),
            b"second payload"
        );
    }

    #[test]
    fn does_not_overwrite_an_existing_attachment_file() {
        let root = TestDirectory::new();
        let source = root.path().join("source.txt");
        let target = root.path().join("existing.txt");
        fs::write(&source, b"new contents").unwrap();
        fs::write(&target, b"keep these contents").unwrap();

        assert!(copy_without_overwrite(&source, &target).is_err());
        assert_eq!(fs::read(target).unwrap(), b"keep these contents");
    }

    #[test]
    fn adds_the_attachment_ignore_rule_without_replacing_or_duplicating_user_rules() {
        let workspace = TestDirectory::new();
        let metadata_dir = workspace.path().join(".ruxex");
        fs::create_dir_all(&metadata_dir).unwrap();
        fs::write(metadata_dir.join(".gitignore"), "cache/\n# user rule\n").unwrap();

        ensure_attachments_gitignore(&metadata_dir).unwrap();
        ensure_attachments_gitignore(&metadata_dir).unwrap();

        let contents = fs::read_to_string(metadata_dir.join(".gitignore")).unwrap();
        assert!(contents.contains("cache/\n# user rule\n"));
        assert_eq!(contents.matches("/attachments/").count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_to_follow_an_attachments_symlink_outside_the_workspace() {
        use std::os::unix::fs::symlink;

        let workspace = TestDirectory::new();
        let outside = TestDirectory::new();
        let source = outside.path().join("input.txt");
        fs::write(&source, b"secret").unwrap();
        let metadata_dir = workspace.path().join(".ruxex");
        fs::create_dir_all(&metadata_dir).unwrap();
        symlink(outside.path(), metadata_dir.join("attachments")).unwrap();

        assert!(store_attachment(workspace.path(), ".ruxex", &source).is_err());
        assert_eq!(
            fs::read(outside.path().join("input.txt")).unwrap(),
            b"secret"
        );
    }
}
