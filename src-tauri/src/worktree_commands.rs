use std::path::Path;

use crate::error::{
    CommandResult, DesktopAppServerError, DesktopAppServerErrorKind, command_error,
};
use crate::worktree;

fn worktree_error(message: impl Into<String>) -> DesktopAppServerError {
    command_error(DesktopAppServerErrorKind::Initialization, message)
}

#[tauri::command]
pub(crate) async fn worktree_list(root: String) -> CommandResult<Vec<worktree::WorktreeRecord>> {
    tauri::async_runtime::spawn_blocking(move || worktree_list_sync(root))
        .await
        .map_err(|error| worktree_error(format!("failed to run worktree listing: {error}")))?
}

#[tauri::command]
pub(crate) async fn worktree_create(
    request: worktree::WorktreeCreateRequest,
) -> CommandResult<worktree::WorktreeRecord> {
    tauri::async_runtime::spawn_blocking(move || worktree_create_sync(request))
        .await
        .map_err(|error| worktree_error(format!("failed to create worktree: {error}")))?
}

#[tauri::command]
pub(crate) async fn worktree_remove(request: worktree::WorktreeRemoveRequest) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || worktree_remove_sync(request))
        .await
        .map_err(|error| worktree_error(format!("failed to remove worktree: {error}")))?
}

#[tauri::command]
pub(crate) async fn worktree_open(root: String, path: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || worktree_open_sync(root, path))
        .await
        .map_err(|error| worktree_error(format!("failed to open worktree: {error}")))?
}

fn worktree_list_sync(root: String) -> CommandResult<Vec<worktree::WorktreeRecord>> {
    worktree::list(Path::new(&root)).map_err(worktree_error)
}

fn worktree_create_sync(
    request: worktree::WorktreeCreateRequest,
) -> CommandResult<worktree::WorktreeRecord> {
    worktree::create(&request).map_err(worktree_error)
}

fn worktree_remove_sync(request: worktree::WorktreeRemoveRequest) -> CommandResult<()> {
    worktree::remove(&request).map_err(worktree_error)
}

fn worktree_open_sync(root: String, path: String) -> CommandResult<()> {
    let exists = worktree::list(Path::new(&root))
        .map_err(worktree_error)?
        .into_iter()
        .any(|worktree| worktree.path == path);
    if !exists {
        return Err(worktree_error(
            "worktree path is not registered in the repository",
        ));
    }
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to open worktree: {error}"),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::{
        worktree_create_sync, worktree_list_sync, worktree_open_sync, worktree_remove_sync,
    };
    use crate::worktree::{WorktreeCreateRequest, WorktreeRemoveRequest};
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    fn git(root: &PathBuf, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success(), "{:?}", output);
    }

    fn repository() -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("ruxex-worktree-command-test-{unique}"));
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q"]);
        git(&root, &["config", "user.email", "test@example.com"]);
        git(&root, &["config", "user.name", "Ruxex Tests"]);
        fs::write(root.join("README.md"), "test\n").unwrap();
        git(&root, &["add", "README.md"]);
        git(&root, &["commit", "--no-gpg-sign", "-qm", "initial"]);
        fs::canonicalize(root).unwrap()
    }

    #[test]
    fn commands_return_repository_errors_as_command_errors() {
        let root = std::env::temp_dir().join(format!(
            "ruxex-worktree-command-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root = root.display().to_string();
        assert!(worktree_list_sync(root.clone()).is_err());
        assert!(worktree_open_sync(root.clone(), "/tmp/unknown-worktree".into()).is_err());
        assert!(
            worktree_create_sync(WorktreeCreateRequest {
                root: root.clone(),
                destination: "/tmp/new-worktree".into(),
                branch: "test-branch".into(),
            })
            .is_err()
        );
        assert!(
            worktree_remove_sync(WorktreeRemoveRequest {
                root: root.clone(),
                path: "/tmp/old-worktree".into(),
                force: false,
            })
            .is_err()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn commands_create_list_and_remove_a_worktree_through_the_command_contract() {
        let root = repository();
        let destination = root.join(".worktrees/feature");
        let root_text = root.display().to_string();
        let destination_text = destination.display().to_string();

        let created = worktree_create_sync(WorktreeCreateRequest {
            root: root_text.clone(),
            destination: destination_text.clone(),
            branch: "feature".into(),
        })
        .unwrap();
        assert_eq!(created.path, destination_text);
        assert_eq!(created.branch.as_deref(), Some("feature"));

        let listed = worktree_list_sync(root_text.clone()).unwrap();
        assert_eq!(listed.len(), 2);
        assert!(listed.iter().any(|record| record.path == created.path));
        assert!(!created.commit.is_empty());
        assert!(created.clean);

        worktree_remove_sync(WorktreeRemoveRequest {
            root: root_text.clone(),
            path: created.path,
            force: false,
        })
        .unwrap();
        assert_eq!(worktree_list_sync(root_text).unwrap().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
