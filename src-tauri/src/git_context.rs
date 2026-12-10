use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde::Serialize;

use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::git_diff::{self, GitDiffSummary};

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitWorkspaceContext {
    pub(crate) workspace_root: String,
    pub(crate) repository_root: Option<String>,
    pub(crate) branch: Option<String>,
    pub(crate) head_commit: Option<String>,
    pub(crate) is_linked_worktree: bool,
    pub(crate) has_uncommitted_changes: bool,
    pub(crate) diff: Option<GitDiffSummary>,
}

pub(crate) fn workspace_context(workspace: &Path) -> CommandResult<GitWorkspaceContext> {
    if !workspace.is_absolute() || !workspace.is_dir() {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "workspace must be an existing absolute directory",
        ));
    }
    let workspace_root = workspace.canonicalize().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to resolve workspace: {error}"),
        )
    })?;
    let output = git(&workspace_root, ["rev-parse", "--show-toplevel"].as_slice())?;
    if !output.status.success() {
        return Ok(GitWorkspaceContext {
            workspace_root: workspace_root.display().to_string(),
            repository_root: None,
            branch: None,
            head_commit: None,
            is_linked_worktree: false,
            has_uncommitted_changes: false,
            diff: None,
        });
    }

    let repository_root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let repository_root = PathBuf::from(repository_root)
        .canonicalize()
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to resolve Git repository root: {error}"),
            )
        })?;
    let branch_output = git(
        &repository_root,
        ["symbolic-ref", "--quiet", "--short", "HEAD"].as_slice(),
    )?;
    let branch = branch_output.status.success().then(|| {
        String::from_utf8_lossy(&branch_output.stdout)
            .trim()
            .to_string()
    });

    let head_output = git(
        &repository_root,
        ["rev-parse", "--verify", "HEAD"].as_slice(),
    )?;
    let head_commit = head_output.status.success().then(|| {
        String::from_utf8_lossy(&head_output.stdout)
            .trim()
            .to_string()
    });
    let status_output = git(
        &repository_root,
        ["status", "--porcelain=v1", "-z"].as_slice(),
    )?;
    ensure_success(&status_output)?;

    let common_git_dir = resolve_git_path(&repository_root, &["rev-parse", "--git-common-dir"])?;
    let worktree_git_dir =
        resolve_git_path(&repository_root, &["rev-parse", "--absolute-git-dir"])?;
    let diff = head_commit
        .as_ref()
        .map(|_| git_diff::summary(&repository_root))
        .transpose()
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to inspect Git diff: {error}"),
            )
        })?;

    Ok(GitWorkspaceContext {
        workspace_root: workspace_root.display().to_string(),
        repository_root: Some(repository_root.display().to_string()),
        branch,
        head_commit,
        is_linked_worktree: common_git_dir != worktree_git_dir,
        has_uncommitted_changes: !status_output.stdout.is_empty(),
        diff,
    })
}

fn resolve_git_path(root: &Path, args: &[&str]) -> CommandResult<PathBuf> {
    let output = git(root, args)?;
    ensure_success(&output)?;
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let path = PathBuf::from(value);
    let absolute = if path.is_absolute() {
        path
    } else {
        root.join(path)
    };
    absolute.canonicalize().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to resolve Git metadata directory: {error}"),
        )
    })
}

fn git<I, S>(root: &Path, args: I) -> CommandResult<Output>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    Command::new("git")
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to execute git: {error}"),
            )
        })
}

fn ensure_success(output: &Output) -> CommandResult<()> {
    if output.status.success() {
        Ok(())
    } else {
        Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ))
    }
}

#[tauri::command(async)]
pub(crate) fn git_workspace_context(workspace: String) -> CommandResult<GitWorkspaceContext> {
    workspace_context(Path::new(&workspace))
}

#[cfg(test)]
mod tests {
    use super::workspace_context;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestRepo(PathBuf);
    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!("ruxex-git-context-dir-{unique}"));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    impl TestRepo {
        fn new() -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!("ruxex-git-context-{unique}"));
            fs::create_dir_all(&path).unwrap();
            git(&path, &["init", "--quiet"]);
            git(&path, &["config", "user.name", "Ruxex Test"]);
            git(
                &path,
                &["config", "user.email", "ruxex-test@example.invalid"],
            );
            fs::write(path.join("README.md"), "initial line\nsecond line\n").unwrap();
            git(&path, &["add", "README.md"]);
            git(
                &path,
                &["commit", "--no-gpg-sign", "--quiet", "-m", "initial"],
            );
            Self(path)
        }
    }

    impl Drop for TestRepo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn git(root: &std::path::Path, args: &[&str]) {
        let output = Command::new("git")
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?} failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn reports_branch_commit_and_tracked_workspace_changes() {
        let repository = TestRepo::new();
        fs::write(repository.0.join("README.md"), "updated line\n").unwrap();

        let context = workspace_context(&repository.0).unwrap();

        assert_eq!(
            context.workspace_root,
            repository.0.canonicalize().unwrap().display().to_string()
        );
        assert_eq!(
            context.repository_root.as_deref(),
            Some(context.workspace_root.as_str())
        );
        assert!(context.branch.is_some());
        assert!(
            context
                .head_commit
                .as_ref()
                .is_some_and(|sha| sha.len() >= 40)
        );
        assert!(!context.is_linked_worktree);
        assert!(context.has_uncommitted_changes);
        assert_eq!(context.diff.as_ref().map(|diff| diff.files), Some(1));
    }

    #[test]
    fn reports_detached_head_without_losing_repository_context() {
        let repository = TestRepo::new();
        git(&repository.0, &["checkout", "--quiet", "--detach", "HEAD"]);

        let context = workspace_context(&repository.0).unwrap();

        assert_eq!(context.branch, None);
        assert!(context.head_commit.is_some());
        assert!(!context.is_linked_worktree);
        assert!(!context.has_uncommitted_changes);
    }

    #[test]
    fn distinguishes_git_managed_and_non_repository_workspaces() {
        let directory = TestDir::new();

        let context = workspace_context(&directory.0).unwrap();

        assert_eq!(context.repository_root, None);
        assert_eq!(context.branch, None);
        assert_eq!(context.head_commit, None);
        assert_eq!(context.diff, None);
        assert!(!context.is_linked_worktree);
        assert!(!context.has_uncommitted_changes);
        assert!(workspace_context(std::path::Path::new("relative")).is_err());
    }
}
