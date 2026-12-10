# GitHub CLI PATH Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Tauri app discover `gh` through the user's interactive login-shell PATH, display the effective GitHub CLI PATH in Behavior settings, and reload it on demand.

**Architecture:** Resolve shell PATH at desktop startup and when the user reloads it. Merge shell entries before inherited app entries, store the resulting runtime value, and resolve/invoke all `gh` commands using that value without mutating process-global PATH. Expose read/reload Tauri commands and render the result in a localized settings card.

**Tech Stack:** Rust/Tauri commands and subprocesses, React, TypeScript, i18next, existing settings panels.

**Spec:** `docs/superpowers/specs/2026-12-10-gh-path-settings-design.md`

## Global Constraints

- Launch the configured shell with login and interactive flags, capture its environment without a terminal, and enforce a short timeout so startup configuration cannot block the app indefinitely.
- If shell discovery fails or exceeds a bounded timeout, retain the inherited PATH and report the failure in settings.
- Put shell PATH entries first, append inherited-only entries, and remove duplicates while preserving path-entry order.
- Do not persist PATH or change PATH for unrelated child processes.
- Do not import shell configuration on Windows; retain the app's inherited PATH there.
- Preserve existing user changes in `src-tauri/src/lib.rs` and all other dirty files.

## Review Focus

- Shell startup emits other text: select the PATH entry from captured environment output without treating unrelated output as PATH.
- Shell startup hangs or exits unsuccessfully: terminate after the timeout and keep inherited PATH active.
- Shell is unset or produces a non-UTF-8 PATH: use the existing account-shell fallback where available and preserve paths as `OsString` values.
- Paths contain duplicates or spaces: merge using platform path APIs and preserve ordering.
- Reload fails while a previous value exists: retain the previous effective PATH and show the failure instead of blanking the display.

---

### Task 1: Discover and apply the GitHub CLI PATH

**Files:**
- Modify: `src-tauri/src/github.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/terminal.rs`

**Interfaces:**
- Produce `GitHubCliPathInfo { path: String, error: Option<String> }` as the serialized read/reload response.
- Produce Tauri commands `github_cli_path_read()` and `github_cli_path_reload()`.
- Produce a shared `gh_command(current_dir: &Path) -> CommandResult<Command>` helper used by every production `gh` invocation; resolve relative PATH entries against that command directory and launch the resolved executable by absolute path.

- [x] **Step 1: Add shell PATH discovery and ordered merging** in `github.rs`. On Unix, run the user's login interactive shell with no terminal, capture its environment, and enforce a five-second timeout. Merge shell entries before inherited entries with duplicates removed. On Windows, use inherited PATH only.
- [x] **Step 1a: Reuse the terminal's shell selection** by exposing its existing Unix `resolve_default_shell()` helper within the crate; do not duplicate account-shell lookup.
- [x] **Step 2: Store a runtime GitHub PATH value** initialized from `run_with_config` before Tauri setup. Keep reload state separate from process-global environment and retain the current value if refresh fails.
- [x] **Step 3: Route every production GitHub CLI call through `gh_command()`** so executable lookup and the child PATH both use the stored effective value. Preserve repository working directories and existing command arguments.
- [x] **Step 4: Expose read and reload commands** returning the current PATH and any shell-discovery error, and register both in `lib.rs` without disturbing existing logging changes.
- [x] **Step 5: Review all `Command::new("gh")` sites and fixture helpers** to confirm production calls share the resolver and test fixtures can still shadow `gh` through their temporary PATH.

### Task 2: Add the PATH card to Behavior settings

**Files:**
- Create: `src/components/c-pattern/settings/GitHubCliPathCard.tsx`
- Modify: `src/components/c-pattern/settings/SettingsCards.tsx`
- Modify: `src/pages/BehaviorSettingsPage.tsx`
- Modify: `src/platform/github.ts`
- Modify: `src/locales/*/settings.json`

**Interfaces:**
- Add `GitHubCliPathInfo` to `src/platform/github.ts` with `path` and nullable `error` fields.
- Add `githubApi.cliPath()` and `githubApi.reloadCliPath()` wrappers.
- Add `GitHubCliPathCard` and render it as a level-three settings panel under Behavior.

- [x] **Step 1: Add typed Tauri bridge wrappers** for `github_cli_path_read` and `github_cli_path_reload`.
- [x] **Step 2: Build the settings card** with a labeled, selectable read-only PATH display, a reload action, loading/disabled state, and a concise error state; reuse existing `SettingsPanel` conventions.
- [x] **Step 3: Add the card to the Behavior page** and export it through `SettingsCards.tsx`.
- [x] **Step 4: Add localized card labels and statuses** to every supported settings catalog, keeping existing fallback behavior intact.

### Task 3: Verify the integrated change

**Files:**
- Inspect: `src-tauri/src/github.rs`, `src-tauri/src/lib.rs`, `src/platform/github.ts`, `src/components/c-pattern/settings/GitHubCliPathCard.tsx`, `src/pages/BehaviorSettingsPage.tsx`, and `src/locales/*/settings.json`

- [x] **Step 1: Run the supported frontend build** with `make build` from the Tauri template root. Also verified using `make check`; no E2E command was completed, per user direction.
- [x] **Step 2: Inspect the Tauri command wiring and `gh` call sites** to confirm startup/reload state reaches all GitHub commands and no process-global PATH mutation was added. Final review caught and prompted fixes for the shell PATH capture command and relative PATH resolution.
- [x] **Step 3: Run `git diff --check` and inspect the final diff**, preserving unrelated pre-existing changes.
