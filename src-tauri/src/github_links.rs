use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::desktop::ruxex_home;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::github::RemoteTarget;

const LINKS_FILE: &str = "github-links.json";
const CURRENT_SCHEMA_VERSION: u8 = 1;

#[derive(Default)]
pub(crate) struct GitHubLinkState {
    operations: Mutex<()>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitHubRepository {
    pub(crate) host: String,
    pub(crate) owner: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) repository_id: Option<String>,
}

impl From<RemoteTarget> for GitHubRepository {
    fn from(target: RemoteTarget) -> Self {
        Self {
            host: target.host,
            owner: target.owner,
            name: target.repository,
            repository_id: None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceRepositoryBinding {
    pub(crate) workspace_root: String,
    pub(crate) repository_root: String,
    pub(crate) remote_name: String,
    pub(crate) repository: GitHubRepository,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum GitHubObjectKind {
    Issue,
    PullRequest,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitHubObject {
    pub(crate) repository: GitHubRepository,
    pub(crate) kind: GitHubObjectKind,
    pub(crate) number: u64,
    #[serde(default)]
    pub(crate) node_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentThreadReference {
    pub(crate) app_server_connection_id: String,
    pub(crate) thread_id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitHubObjectThreadLink {
    pub(crate) object: GitHubObject,
    pub(crate) thread: AgentThreadReference,
    pub(crate) workspace_root: String,
    #[serde(default)]
    pub(crate) checkout_path: Option<String>,
    #[serde(default)]
    pub(crate) branch: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestIssueLink {
    pub(crate) pull_request: GitHubObject,
    pub(crate) issue: GitHubObject,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct GitHubLinksFile {
    schema_version: u8,
    #[serde(default)]
    repository_bindings: Vec<WorkspaceRepositoryBinding>,
    #[serde(default)]
    object_thread_links: Vec<GitHubObjectThreadLink>,
    #[serde(default)]
    pull_request_issue_links: Vec<PullRequestIssueLink>,
}

impl Default for GitHubLinksFile {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            repository_bindings: Vec::new(),
            object_thread_links: Vec::new(),
            pull_request_issue_links: Vec::new(),
        }
    }
}

#[tauri::command(async)]
pub(crate) fn github_repository_bindings_list(
    state: State<'_, GitHubLinkState>,
    workspace_root: Option<String>,
) -> CommandResult<Vec<WorkspaceRepositoryBinding>> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let file = load(&home)?;
    Ok(file
        .repository_bindings
        .into_iter()
        .filter(|binding| {
            workspace_root
                .as_deref()
                .is_none_or(|root| binding.workspace_root == root)
        })
        .collect())
}

#[tauri::command(async)]
pub(crate) fn github_repository_binding_save(
    state: State<'_, GitHubLinkState>,
    binding: WorkspaceRepositoryBinding,
) -> CommandResult<WorkspaceRepositoryBinding> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let binding = normalize_binding(binding)?;
    let mut file = load(&home)?;
    file.repository_bindings.retain(|existing| {
        !(existing.workspace_root == binding.workspace_root
            && existing.repository_root == binding.repository_root
            && existing.remote_name == binding.remote_name
            && !same_repository(&existing.repository, &binding.repository))
    });
    if let Some(existing) = file.repository_bindings.iter_mut().find(|existing| {
        existing.workspace_root == binding.workspace_root
            && existing.repository_root == binding.repository_root
            && existing.remote_name == binding.remote_name
            && same_repository(&existing.repository, &binding.repository)
    }) {
        *existing = binding.clone();
    } else {
        file.repository_bindings.push(binding.clone());
    }
    save(&home, &file)?;
    Ok(binding)
}

#[tauri::command(async)]
pub(crate) fn github_object_thread_links_list(
    state: State<'_, GitHubLinkState>,
    object: GitHubObject,
) -> CommandResult<Vec<GitHubObjectThreadLink>> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let object = normalize_object(object)?;
    Ok(load(&home)?
        .object_thread_links
        .into_iter()
        .filter(|link| same_object(&link.object, &object))
        .collect())
}

#[tauri::command(async)]
pub(crate) fn github_thread_links_list(
    state: State<'_, GitHubLinkState>,
    thread: AgentThreadReference,
) -> CommandResult<Vec<GitHubObjectThreadLink>> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let thread = normalize_thread(thread)?;
    Ok(load(&home)?
        .object_thread_links
        .into_iter()
        .filter(|link| link.thread == thread)
        .collect())
}

#[tauri::command(async)]
pub(crate) fn github_object_thread_link_add(
    state: State<'_, GitHubLinkState>,
    link: GitHubObjectThreadLink,
) -> CommandResult<GitHubObjectThreadLink> {
    add_object_thread_link(&state, link)
}

pub(crate) fn add_object_thread_link(
    state: &GitHubLinkState,
    link: GitHubObjectThreadLink,
) -> CommandResult<GitHubObjectThreadLink> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let link = normalize_object_thread_link(link)?;
    let mut file = load(&home)?;
    if !file.object_thread_links.iter().any(|existing| {
        same_object(&existing.object, &link.object) && existing.thread == link.thread
    }) {
        file.object_thread_links.push(link.clone());
        save(&home, &file)?;
    }
    Ok(link)
}

#[tauri::command(async)]
pub(crate) fn github_object_thread_link_remove(
    state: State<'_, GitHubLinkState>,
    object: GitHubObject,
    thread: AgentThreadReference,
) -> CommandResult<()> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let object = normalize_object(object)?;
    let thread = normalize_thread(thread)?;
    let mut file = load(&home)?;
    let before = file.object_thread_links.len();
    file.object_thread_links
        .retain(|link| !(same_object(&link.object, &object) && link.thread == thread));
    if before != file.object_thread_links.len() {
        save(&home, &file)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub(crate) fn github_pull_request_issue_links_list(
    state: State<'_, GitHubLinkState>,
    pull_request: GitHubObject,
) -> CommandResult<Vec<PullRequestIssueLink>> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let pull_request = normalize_object(pull_request)?;
    if pull_request.kind != GitHubObjectKind::PullRequest {
        return Err(invalid_data("object must be a pull request"));
    }
    Ok(load(&home)?
        .pull_request_issue_links
        .into_iter()
        .filter(|link| same_object(&link.pull_request, &pull_request))
        .collect())
}

#[tauri::command(async)]
pub(crate) fn github_issue_pull_request_links_list(
    state: State<'_, GitHubLinkState>,
    issue: GitHubObject,
) -> CommandResult<Vec<PullRequestIssueLink>> {
    let _guard = lock(&state)?;
    let home = links_home()?;
    let issue = normalize_object(issue)?;
    if issue.kind != GitHubObjectKind::Issue {
        return Err(invalid_data("object must be an Issue"));
    }
    Ok(load(&home)?
        .pull_request_issue_links
        .into_iter()
        .filter(|link| same_object(&link.issue, &issue))
        .collect())
}

#[tauri::command(async)]
pub(crate) fn github_pull_request_issue_link_add(
    state: State<'_, GitHubLinkState>,
    pull_request: GitHubObject,
    issue: GitHubObject,
) -> CommandResult<PullRequestIssueLink> {
    add_pull_request_issue_link_record(&state, pull_request, issue)
}

pub(crate) fn add_pull_request_issue_link_record(
    state: &GitHubLinkState,
    pull_request: GitHubObject,
    issue: GitHubObject,
) -> CommandResult<PullRequestIssueLink> {
    let _guard = lock(state)?;
    let home = links_home()?;
    let pull_request = normalize_object(pull_request)?;
    let issue = normalize_object(issue)?;
    if pull_request.kind != GitHubObjectKind::PullRequest || issue.kind != GitHubObjectKind::Issue {
        return Err(invalid_data("expected a pull request and an Issue"));
    }
    let link = PullRequestIssueLink {
        pull_request,
        issue,
    };
    let mut file = load(&home)?;
    if !file.pull_request_issue_links.iter().any(|existing| {
        same_object(&existing.pull_request, &link.pull_request)
            && same_object(&existing.issue, &link.issue)
    }) {
        file.pull_request_issue_links.push(link.clone());
        save(&home, &file)?;
    }
    Ok(link)
}

fn normalize_binding(
    mut binding: WorkspaceRepositoryBinding,
) -> CommandResult<WorkspaceRepositoryBinding> {
    binding.workspace_root = normalize_absolute_path(&binding.workspace_root, "workspace root")?;
    binding.repository_root = normalize_absolute_path(&binding.repository_root, "repository root")?;
    binding.remote_name = required_text(&binding.remote_name, "remote name")?;
    binding.repository = normalize_repository(binding.repository)?;
    Ok(binding)
}

fn normalize_object_thread_link(
    mut link: GitHubObjectThreadLink,
) -> CommandResult<GitHubObjectThreadLink> {
    link.object = normalize_object(link.object)?;
    link.workspace_root = normalize_absolute_path(&link.workspace_root, "workspace root")?;
    link.checkout_path = link
        .checkout_path
        .map(|path| normalize_absolute_path(&path, "checkout path"))
        .transpose()?;
    link.branch = link
        .branch
        .map(|branch| required_text(&branch, "branch"))
        .transpose()?;
    link.thread = normalize_thread(link.thread)?;
    Ok(link)
}

fn normalize_object(mut object: GitHubObject) -> CommandResult<GitHubObject> {
    object.repository = normalize_repository(object.repository)?;
    if object.number == 0 {
        return Err(invalid_data("GitHub Issue/PR number must be positive"));
    }
    object.node_id = object
        .node_id
        .map(|node_id| required_text(&node_id, "GitHub node ID"))
        .transpose()?;
    Ok(object)
}

fn normalize_repository(mut repository: GitHubRepository) -> CommandResult<GitHubRepository> {
    repository.host = required_text(&repository.host, "repository host")?.to_ascii_lowercase();
    repository.owner = required_text(&repository.owner, "repository owner")?;
    repository.name = required_text(&repository.name, "repository name")?;
    repository.repository_id = repository
        .repository_id
        .map(|id| required_text(&id, "repository ID"))
        .transpose()?;
    Ok(repository)
}

fn normalize_thread(mut thread: AgentThreadReference) -> CommandResult<AgentThreadReference> {
    thread.app_server_connection_id =
        required_text(&thread.app_server_connection_id, "App Server connection ID")?;
    thread.thread_id = required_text(&thread.thread_id, "thread ID")?;
    Ok(thread)
}

fn normalize_absolute_path(value: &str, label: &str) -> CommandResult<String> {
    let path = Path::new(value);
    if !path.is_absolute() {
        return Err(invalid_data(format!("{label} must be an absolute path")));
    }
    Ok(path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .display()
        .to_string())
}

fn required_text(value: &str, label: &str) -> CommandResult<String> {
    let value = value.trim();
    if value.is_empty() {
        return Err(invalid_data(format!("{label} must not be empty")));
    }
    Ok(value.to_string())
}

fn same_repository(left: &GitHubRepository, right: &GitHubRepository) -> bool {
    if !left.host.eq_ignore_ascii_case(&right.host) {
        return false;
    }
    match (&left.repository_id, &right.repository_id) {
        (Some(left_id), Some(right_id)) => left_id == right_id,
        _ => {
            left.owner.eq_ignore_ascii_case(&right.owner)
                && left.name.eq_ignore_ascii_case(&right.name)
        }
    }
}

fn same_object(left: &GitHubObject, right: &GitHubObject) -> bool {
    same_repository(&left.repository, &right.repository)
        && left.kind == right.kind
        && match (&left.node_id, &right.node_id) {
            (Some(left), Some(right)) => left == right,
            _ => left.number == right.number,
        }
}

fn lock(state: &GitHubLinkState) -> CommandResult<std::sync::MutexGuard<'_, ()>> {
    state.operations.lock().map_err(|_| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "GitHub association store is unavailable",
        )
    })
}

fn links_home() -> CommandResult<PathBuf> {
    ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))
}

fn links_path(home: &Path) -> PathBuf {
    home.join(LINKS_FILE)
}

fn load(home: &Path) -> CommandResult<GitHubLinksFile> {
    let path = links_path(home);
    if !path.exists() {
        return Ok(GitHubLinksFile::default());
    }
    let contents = fs::read_to_string(&path).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to read GitHub associations: {error}"),
        )
    })?;
    let mut file: GitHubLinksFile = serde_json::from_str(&contents).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Decode,
            format!("failed to decode GitHub associations: {error}"),
        )
    })?;
    if file.schema_version > CURRENT_SCHEMA_VERSION {
        return Err(command_error(
            DesktopAppServerErrorKind::Decode,
            "GitHub association data was created by a newer Ruxex version",
        ));
    }
    if file.schema_version == 0 {
        file.schema_version = CURRENT_SCHEMA_VERSION;
    }
    Ok(file)
}

fn save(home: &Path, file: &GitHubLinksFile) -> CommandResult<()> {
    fs::create_dir_all(home).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to create GitHub association home: {error}"),
        )
    })?;
    let path = links_path(home);
    let temporary = path.with_extension("json.tmp");
    let contents = serde_json::to_string_pretty(file).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Decode,
            format!("failed to encode GitHub associations: {error}"),
        )
    })?;
    fs::write(&temporary, format!("{contents}\n")).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to write GitHub associations: {error}"),
        )
    })?;
    fs::rename(&temporary, &path).map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to replace GitHub associations: {error}"),
        )
    })
}

fn invalid_data(message: impl Into<String>) -> crate::error::DesktopAppServerError {
    command_error(DesktopAppServerErrorKind::Initialization, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestHome(PathBuf);

    impl TestHome {
        fn new() -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            Self(std::env::temp_dir().join(format!("ruxex-github-links-{unique}")))
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn repository() -> GitHubRepository {
        GitHubRepository {
            host: " GITHUB.COM ".to_owned(),
            owner: "Ruxex".to_owned(),
            name: "Template".to_owned(),
            repository_id: Some(" 123 ".to_owned()),
        }
    }

    fn object(kind: GitHubObjectKind, number: u64) -> GitHubObject {
        GitHubObject {
            repository: repository(),
            kind,
            number,
            node_id: None,
        }
    }

    #[test]
    fn normalization_canonicalizes_hosts_and_absolute_paths_and_rejects_missing_identity() {
        let cwd = std::env::current_dir().unwrap();
        let binding = normalize_binding(WorkspaceRepositoryBinding {
            workspace_root: cwd.join(".").display().to_string(),
            repository_root: cwd.display().to_string(),
            remote_name: " origin ".to_owned(),
            repository: repository(),
        })
        .unwrap();
        assert_eq!(binding.workspace_root, cwd.display().to_string());
        assert_eq!(binding.repository.host, "github.com");
        assert_eq!(binding.repository.repository_id.as_deref(), Some("123"));
        assert_eq!(binding.remote_name, "origin");

        let invalid = normalize_object(object(GitHubObjectKind::Issue, 0)).unwrap_err();
        assert!(invalid.message.contains("must be positive"));
        let mut missing_host = repository();
        missing_host.host = "  ".to_owned();
        assert!(normalize_repository(missing_host).is_err());
        assert!(normalize_absolute_path("relative/path", "workspace root").is_err());
    }

    #[test]
    fn object_thread_links_validate_thread_and_optional_checkout_metadata() {
        let cwd = std::env::current_dir().unwrap();
        let link = normalize_object_thread_link(GitHubObjectThreadLink {
            object: object(GitHubObjectKind::PullRequest, 27),
            thread: AgentThreadReference {
                app_server_connection_id: " connection ".to_owned(),
                thread_id: " thread ".to_owned(),
            },
            workspace_root: cwd.display().to_string(),
            checkout_path: Some(cwd.join(".").display().to_string()),
            branch: Some(" feature/update ".to_owned()),
        })
        .unwrap();
        assert_eq!(link.thread.thread_id, "thread");
        assert_eq!(link.branch.as_deref(), Some("feature/update"));
        assert_eq!(
            link.checkout_path.as_deref(),
            Some(cwd.display().to_string().as_str())
        );

        let mut invalid = link;
        invalid.thread.thread_id.clear();
        assert!(normalize_object_thread_link(invalid).is_err());
    }

    #[test]
    fn repository_and_object_identity_use_stable_ids_when_present() {
        let by_id = GitHubRepository {
            host: "github.com".to_owned(),
            owner: "old-name".to_owned(),
            name: "old-repo".to_owned(),
            repository_id: Some("123".to_owned()),
        };
        let renamed = GitHubRepository {
            host: "GITHUB.COM".to_owned(),
            owner: "new-name".to_owned(),
            name: "new-repo".to_owned(),
            repository_id: Some("123".to_owned()),
        };
        assert!(same_repository(&by_id, &renamed));
        assert!(!same_repository(
            &by_id,
            &GitHubRepository {
                repository_id: Some("456".to_owned()),
                ..renamed.clone()
            }
        ));

        let mut issue_a = object(GitHubObjectKind::Issue, 12);
        issue_a.node_id = Some("NODE-1".to_owned());
        let mut issue_b = object(GitHubObjectKind::Issue, 99);
        issue_b.node_id = Some("NODE-1".to_owned());
        assert!(same_object(&issue_a, &issue_b));
        issue_b.kind = GitHubObjectKind::PullRequest;
        assert!(!same_object(&issue_a, &issue_b));
    }

    #[test]
    fn association_store_defaults_migrates_schema_and_rejects_unknown_versions() {
        let home = TestHome::new();
        assert_eq!(load(home.path()).unwrap(), GitHubLinksFile::default());

        fs::create_dir_all(home.path()).unwrap();
        fs::write(links_path(home.path()), r#"{"schemaVersion":0}"#).unwrap();
        assert_eq!(
            load(home.path()).unwrap().schema_version,
            CURRENT_SCHEMA_VERSION
        );

        fs::write(links_path(home.path()), r#"{"schemaVersion":2}"#).unwrap();
        assert!(
            load(home.path())
                .unwrap_err()
                .message
                .contains("newer Ruxex version")
        );
        fs::write(links_path(home.path()), "not json").unwrap();
        assert!(load(home.path()).is_err());
    }

    #[test]
    fn association_store_saves_a_complete_reopenable_document() {
        let home = TestHome::new();
        let file = GitHubLinksFile {
            repository_bindings: vec![WorkspaceRepositoryBinding {
                workspace_root: "/workspace".to_owned(),
                repository_root: "/workspace".to_owned(),
                remote_name: "origin".to_owned(),
                repository: GitHubRepository {
                    host: "github.com".to_owned(),
                    owner: "ruxex".to_owned(),
                    name: "template".to_owned(),
                    repository_id: None,
                },
            }],
            ..GitHubLinksFile::default()
        };
        save(home.path(), &file).unwrap();
        assert_eq!(load(home.path()).unwrap(), file);
        assert!(!home.path().join("github-links.json.tmp").exists());
    }

    #[test]
    fn object_thread_and_pr_issue_associations_are_idempotent_and_persisted() {
        let _env_lock = crate::desktop::TEST_RUXEX_HOME_LOCK.lock().unwrap();
        let home = TestHome::new();
        let _home_override = crate::desktop::TestRuxexHomeOverride::set(home.path());
        let state = GitHubLinkState::default();
        let cwd = std::env::current_dir().unwrap();
        let link = GitHubObjectThreadLink {
            object: object(GitHubObjectKind::Issue, 51),
            thread: AgentThreadReference {
                app_server_connection_id: " connection ".to_owned(),
                thread_id: " review-thread ".to_owned(),
            },
            workspace_root: cwd.display().to_string(),
            checkout_path: None,
            branch: Some(" feature ".to_owned()),
        };
        let saved = add_object_thread_link(&state, link.clone()).unwrap();
        assert_eq!(saved.thread.thread_id, "review-thread");
        assert_eq!(add_object_thread_link(&state, link).unwrap(), saved);
        assert_eq!(load(home.path()).unwrap().object_thread_links, vec![saved]);

        let pull_request = object(GitHubObjectKind::PullRequest, 84);
        let issue = object(GitHubObjectKind::Issue, 51);
        let relation =
            add_pull_request_issue_link_record(&state, pull_request.clone(), issue.clone())
                .unwrap();
        assert_eq!(
            add_pull_request_issue_link_record(&state, pull_request.clone(), issue.clone())
                .unwrap(),
            relation
        );
        let saved = load(home.path()).unwrap();
        assert_eq!(saved.pull_request_issue_links, vec![relation]);
        assert!(add_pull_request_issue_link_record(&state, issue, pull_request).is_err());

        drop(_home_override);
    }

    #[test]
    fn tauri_commands_filter_replace_query_and_remove_repository_links() {
        use tauri::Manager;

        let _env_lock = crate::desktop::TEST_RUXEX_HOME_LOCK.lock().unwrap();
        let home = TestHome::new();
        let _home_override = crate::desktop::TestRuxexHomeOverride::set(home.path());
        let app = tauri::test::mock_builder()
            .manage(GitHubLinkState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let cwd = std::env::current_dir().unwrap();
        let root = cwd.display().to_string();
        github_repository_binding_save(
            app.state(),
            WorkspaceRepositoryBinding {
                workspace_root: root.clone(),
                repository_root: root.clone(),
                remote_name: "origin".to_string(),
                repository: repository(),
            },
        )
        .unwrap();
        let mut replacement_repo = repository();
        replacement_repo.owner = "renamed-owner".to_string();
        let replacement = normalize_binding(WorkspaceRepositoryBinding {
            workspace_root: root.clone(),
            repository_root: root.clone(),
            remote_name: "origin".to_string(),
            repository: replacement_repo,
        })
        .unwrap();
        github_repository_binding_save(app.state(), replacement.clone()).unwrap();
        assert_eq!(
            github_repository_bindings_list(app.state(), Some(root.clone())).unwrap(),
            [replacement]
        );
        assert!(
            github_repository_bindings_list(app.state(), Some("/elsewhere".to_string()))
                .unwrap()
                .is_empty()
        );

        let issue = object(GitHubObjectKind::Issue, 51);
        let thread = AgentThreadReference {
            app_server_connection_id: "desktop".to_string(),
            thread_id: "review-thread".to_string(),
        };
        let link = normalize_object_thread_link(GitHubObjectThreadLink {
            object: issue.clone(),
            thread: thread.clone(),
            workspace_root: root,
            checkout_path: None,
            branch: Some("feature/review".to_string()),
        })
        .unwrap();
        github_object_thread_link_add(app.state(), link.clone()).unwrap();
        assert_eq!(
            github_object_thread_links_list(app.state(), issue.clone()).unwrap(),
            [link.clone()]
        );
        assert_eq!(
            github_thread_links_list(app.state(), thread.clone()).unwrap(),
            [link]
        );
        github_object_thread_link_remove(app.state(), issue.clone(), thread).unwrap();
        assert!(
            github_object_thread_links_list(app.state(), issue.clone())
                .unwrap()
                .is_empty()
        );

        let pull_request = object(GitHubObjectKind::PullRequest, 84);
        github_pull_request_issue_link_add(app.state(), pull_request.clone(), issue.clone())
            .unwrap();
        assert_eq!(
            github_pull_request_issue_links_list(app.state(), pull_request.clone())
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            github_issue_pull_request_links_list(app.state(), issue.clone())
                .unwrap()
                .len(),
            1
        );
        assert!(
            github_pull_request_issue_links_list(app.state(), issue)
                .unwrap_err()
                .message
                .contains("must be a pull request")
        );
        assert!(
            github_issue_pull_request_links_list(app.state(), pull_request)
                .unwrap_err()
                .message
                .contains("must be an Issue")
        );
    }
}
