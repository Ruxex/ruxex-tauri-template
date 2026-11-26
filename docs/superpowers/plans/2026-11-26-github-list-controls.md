# GitHub List Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the GitHub Issues and Pull Requests page use GitHub-familiar list control placement while retaining the Ruxex design system, and remove selectors when only one choice exists.

**Architecture:** Keep discovery and page structure in `ProjectGitHubPage`; hide workspace/repository controls for implicit single choices. Add one shared sort key (`created-desc`, `created-asc`, `updated-desc`) to the frontend GitHub API and pass it through the Rust GitHub command handlers so the server returns correctly ordered results.

**Tech Stack:** React, TypeScript, TanStack Query, i18next, Tauri commands in Rust, GitHub CLI/API, WebdriverIO UI fixtures.

**Spec:** `docs/superpowers/specs/2026-11-24-github-controls-design.md`

## Global Constraints

- Preserve the existing page design system and English/Japanese localization.
- Keep the current GitHub integration and DaisyUI controls.
- Render the workspace field only for projects with multiple roots; the single root remains the implicit workspace.
- Render the repository field only when discovery returns multiple repository targets; one target is selected implicitly and needs no field.
- Add a per-list sort field with “Recently updated”, “Newest”, and “Oldest”. Default to “Newest” to preserve the current list ordering as closely as possible.
- Send the sort choice to the GitHub API/CLI rather than reordering a truncated client-side list.
- Group the Issue search and sort controls in a toolbar directly above the Issue list; keep the selected Issue detail panel as the app-specific companion pane.
- Group the PR state filter and sort controls in a toolbar directly above the PR table.
- Use consistent label-to-control spacing and a responsive gap between neighboring controls. Preserve Ruxex typography, colors, and control styles.

## Review Focus

- A project with one root renders no workspace selector and continues querying that root.
- A project with multiple roots renders the workspace selector and changes discovery when the selection changes.
- A workspace with zero or one remote target renders no repository selector; multiple targets remain selectable.
- Issue sorting applies to both blank and text searches and is part of the query key so changes refetch the right result.
- PR sorting composes with open, closed, merged, and all states and leaves the existing state-specific empty messages correct.

---

### Task 1: Pass Issue and Pull Request Sort Order to GitHub

**Files:**
- Modify: `src/platform/github.ts`
- Modify: `src/platform/github.test.ts`
- Modify: `src-tauri/src/github.rs`
- Test: `src-tauri/src/github.rs` unit tests

**Interfaces:**
- Produces exported frontend type `GitHubListSort = "created-desc" | "created-asc" | "updated-desc"` in `src/platform/github.ts`.
- `githubApi.issues(workspace, remoteName, remoteTarget, query = "", sort = "created-desc")` passes sort to `github_issue_list`.
- `githubApi.pullRequests(workspace, remoteName, remoteTarget, state = "open", sort = "created-desc")` passes sort to `github_pull_request_list`.

- [x] **Step 1: Add the failing Rust unit test `list_sort_maps_to_github_sort_and_direction`.** Cover `created-desc -> created/desc`, `created-asc -> created/asc`, and `updated-desc -> updated/desc`; assert an unknown key returns an error.
- [x] **Step 2: Extend `src/platform/github.test.ts` with default and explicit sort payload assertions.** Verify Issue and PR command arguments include `created-desc` by default and preserve explicit `updated-desc` / `created-asc` values.
- [x] **Step 3: Run the focused Rust and TypeScript tests and confirm they fail before implementation.** Both failed for missing sort behavior.
- [x] **Step 4: Implement sort parsing and request mapping in `src-tauri/src/github.rs`.** Default a missing sort to `created-desc`; send GitHub REST `sort` and `direction` for repository issue lists, and `sort` and `order` for Issue search; append `sort:created-asc` or `sort:updated-desc` to `gh pr list --search` only when a non-default PR sort is selected.
- [x] **Step 5: Extend the TypeScript API wrappers with the shared sort key.** Include sort in invoke args while retaining the defaults in the interface block.
- [x] **Step 6: Run the focused Rust and TypeScript tests.** Rust sort and Issue request tests passed; `github.test.ts` passed.

### Task 2: Update GitHub Page Selectors, Toolbars, and Copy

**Files:**
- Modify: `src/pages/ProjectGitHubPage.tsx`
- Modify: `src/locales/en/github.json`
- Modify: `src/locales/ja/github.json`
- Test: `src/pages/ProjectGitHubPage.test.tsx`

**Interfaces:**
- Consumes the sort key and API signatures from Task 1.
- Adds independent Issue and PR sort state, each defaulting to `created-desc`.

- [x] **Step 1: Add the failing page test `hides_workspace_and_repository_selectors_for_single_choice`.** Verified one root and one discovered repository target should render no workspace or repository `<select>`.
- [x] **Step 2: Add the failing page test `shows_workspace_and_repository_selectors_for_multiple_choices`.** Verified two roots and two remote targets expose their matching selectors and selecting an alternate value updates the active workspace/remote.
- [x] **Step 3: Add the failing page tests `refetches_issues_with_selected_sort` and `loads_pull_requests_with_selected_sort_and_state`.** Verified sort options, Issue refetch, and PR sort/state query.
- [x] **Step 4: Run `pnpm exec vitest run src/pages/ProjectGitHubPage.test.tsx`.** New assertions failed before the page implementation as expected.
- [x] **Step 5: Render selectors only when there are multiple choices.** Keep the first root and sole repository target implicitly selected; preserve selection/reset behavior when a user changes a visible selector.
- [x] **Step 6: Build the GitHub-familiar toolbars with existing Ruxex components.** Issue search/sort and PR state/sort sit directly above their lists; the Issue detail pane remains, with consistent responsive gaps.
- [x] **Step 7: Wire independent Issue and PR sort state into query keys and API calls.** Added localized keys `sortBy`, `sort.updatedDesc`, `sort.createdDesc`, and `sort.createdAsc` in both catalogs.
- [x] **Step 8: Run `pnpm exec vitest run src/pages/ProjectGitHubPage.test.tsx`.** All 11 page tests passed.

### Task 3: Capture and Inspect GitHub Layout Fixtures

**Files:**
- Modify: `fixtures/dummy-home/github.spec.ts` only if new selectors need fixture assertions.

**Interfaces:**
- Consumes the final page behavior from Tasks 1 and 2.
- Produces ordinary Issue list, Issue detail, Issue search, and PR table screenshots for visual review.

- [x] **Step 1: Add fixture assertions for the single-choice selector omission and the three sort controls.** Kept the fixture's sample data small and deterministic; select options are checked for existence because WebDriver does not mark native options as displayed.
- [x] **Step 2: Run the targeted fixture with the project `gh` mock on PATH.** The focused GitHub fixture passed and produced four screenshots in `artifacts/e2e/20261126T035443Z-5ce45764`.
- [x] **Step 3: Inspect all four screenshots at the captured desktop viewport.** Controls sit directly above their lists, labels have clear separation, the table/list remains scannable, and Ruxex styling is intact.
- [x] **Step 4: Run `make fmt-check`, `pnpm typecheck`, `pnpm check:i18n`, and `git diff --check`.** All passed. `make check-tests` also passed (156 files, 1034 tests). Did not run `ui-fixtures-load`.

## Execution Notes

- The previous `make ui-fixtures` attempt timed out in its first persistent-home spec before reaching the GitHub fixture. Use the targeted GitHub fixture for this change and report the full-run timeout separately.
- Run the screenshot gallery after the successful targeted fixture so it selects the latest GitHub screenshot collection.
- The gallery's default batch picker selects the latest complete standard fixture sequence, which predates this focused GitHub-only run. The server now serves the current GitHub artifact directory directly at `0.0.0.0:8765` so the hosted page shows these four latest screenshots without loading large-data fixtures.
