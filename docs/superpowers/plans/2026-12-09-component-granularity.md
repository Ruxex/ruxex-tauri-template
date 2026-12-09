# Component Granularity Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganize Tauri components so the catalog and source tree show increasing responsibility clearly, while preserving the running app's behavior.

**Architecture:** Use the approved boundaries in `src/components/AGENTS.md`: `a-element`, `b-control`, `c-pattern`, and `d-screen`, with product domains as the second folder level. Move each component with its story, tests, and owned helpers; split or merge only when a distinct contract or responsibility warrants it. Update the catalog guard so folder order and story titles remain aligned.

**Tech Stack:** React, TypeScript, Vite, Vitest, Tauri, pnpm.

**Spec:** `src/components/AGENTS.md`

## Global Constraints

- Components are classified by responsibility, not line count, JSX depth, or visual size.
- Dependencies flow from larger layers to smaller layers; lower layers must not import higher layers.
- Catalog titles use `<granularity> / <domain> / <component>`; the first two segments are the two category levels.
- Preserve existing browser and Tauri behavior, including routing, App Server actions, native integrations, keyboard behavior, and dialog triggers.
- Keep models and hooks next to their owning component or domain; move colocated stories and focused tests with their component.
- Do not create new components in the legacy `base`, `composite`, or `feature` directories.

## Review Focus

- An import or alias still points at an old location — run TypeScript checks after every migration batch.
- A moved story is undiscoverable or appears under the wrong catalog layer — exercise the catalog path/title guard and preserve one story per catalogued component.
- A split changes interaction state or event ordering — keep the existing focused tests and add regression assertions to the owning test before extracting behavior.
- A lower layer gains an import from a higher layer — add a checker test for forbidden upward imports and inspect component-to-component imports during classification.
- App Server or native behavior changes while extracting a screen — retain screen integration tests and run the full supported frontend test target.

---

### Task 1: Enforce the granularity and catalog-title contract

**Files:**
- Modify: `scripts/check-catalog-component-stories.mjs`
- Test: `scripts/check-catalog-component-stories.test.mjs`
- Reference: `src/components/AGENTS.md`

**Interfaces:**
- Preserve `findMissingStories(root)` and `findUngroupedStories(root)`.
- Add `findInvalidGranularityPaths(root)` and `findLayerDependencyViolations(root)` so supported first-level folders, exact `<granularity>/<domain>/<component>` depth, and dependency direction can be unit-tested without running the CLI entry point.

- [x] **Step 1: Add failing checker tests** for valid `a-element/common/Widget` and `d-screen/conversation/Workspace` paths, nested or invalid granularity folders, mismatched story titles, allowed `d-screen -> b-control` imports, and a forbidden `a-element -> c-pattern` import.
- [x] **Step 2: Run the focused checker tests** with `pnpm exec vitest run scripts/check-catalog-component-stories.test.mjs` and confirm the new cases fail.
- [x] **Step 3: Implement the supported-layer, title, and import-direction validation** in `scripts/check-catalog-component-stories.mjs`, preserving the existing wrapper-view and barrel exclusions.
- [x] **Step 4: Rerun the focused tests.** Run the full `pnpm check:catalog` after Tasks 2–4 have migrated all legacy folders.

### Task 2: Reclassify elements and controls

**Files:**
- Move to `a-element`: `base/common/{AsyncState,CapabilityStatus,FormFieldRow,PasswordInput,PercentageBar,StateBadge}.tsx`, `base/ui/resizable.tsx`, `composite/chats/{ChatStatusIcon,ChatTitle}.tsx` and `chat-status.ts`, `composite/projects/{ProjectIcon,project-metadata.ts}`, `feature/conversation/{ExecutionStatusIcon,ExecutionStatusSummary}.tsx`, `feature/layout/PageContainer.tsx`, and `feature/settings/SettingsPanel.tsx`.
- Move to `b-control`: `base/common/{AttachmentPreview,DialogParts,DialogShell}.tsx` and `useNativeModalDialog.ts`, `composite/chats/{ChatListItem,ProjectSelector}.tsx`, and `feature/conversation/{ComposerMessageInput,ComposerOptions,ComposerSettings}.tsx`, `composer-model.ts`, `slash-command.ts`, `useCloseDropdown.ts`, and `useImageAttachment.ts`.
- Move each listed component's colocated story, focused tests, and companion view files with it.
- Modify: all imports of moved components in `src/`, `.catalog/`, tests, stories, and scripts.

**Interfaces:**
- Do not change the public props or behavior of components in this task.
- Keep stories and focused tests colocated; use the new layer and domain in each story title.

- [x] **Step 1: Classify each candidate** against `src/components/AGENTS.md`; keep domain-specific interactive units in `b-control` even if their JSX is small.
- [x] **Step 2: Move one domain batch at a time** and update imports plus story titles in the same batch.
- [x] **Step 3: Run focused tests for each changed component group.** Defer the repository-wide catalog check until all component layers are migrated.
- [x] **Step 4: Remove empty legacy leaf folders** once all their components have moved.

### Task 3: Reclassify domain patterns

**Files:**
- Move: remaining domain sections and workflows from `src/components/composite/` and `src/components/feature/` into `src/components/c-pattern/<domain>/`.
- Modify: corresponding `*.stories.tsx`, `*.test.tsx`, `*View.tsx`, owned hooks/models, and every import site.

**Interfaces:**
- Keep each pattern's existing public props and externally observable behavior unless a tested split or merge in Task 5 requires a deliberate interface change.
- Keep view files private to their owning pattern unless they independently satisfy the element, control, or pattern boundary and have a meaningful standalone story.

- [x] **Step 1: Classify each remaining component** by the coherent product task or domain section it owns.
- [x] **Step 2: Move files by domain**, updating all imports and catalog titles in the same change.
- [x] **Step 3: Run that domain's tests** before moving to another domain. Defer the repository-wide catalog check until all component layers are migrated.
- [x] **Step 4: Remove empty legacy `composite` and `feature` domain folders** after their contents are migrated.

### Task 4: Classify and place screens

**Files:**
- Move: route- or window-level compositions, including `AppLayout`, `ConversationWorkspace`, and any other component that connects application, App Server, or native runtime state, into `src/components/d-screen/<domain>/`.
- Modify: screen stories, tests, imports, and `scripts/check-catalog-component-stories.mjs` expectations as required.

**Interfaces:**
- Screen components retain their current route, provider, App Server, and native integration contracts.
- Pure layout or view components that do not connect screen-level state remain in `c-pattern` or a smaller tier according to the approved boundary.

- [x] **Step 1: Identify screen-level state/integration ownership** for every remaining route or window composition; do not classify by filename alone.
- [x] **Step 2: Move each screen with its story and tests** and update call sites.
- [x] **Step 3: Run the relevant routing and screen tests** and then `pnpm check:catalog` across the complete new tree.

### Task 5: Split or merge only clear responsibility boundaries

**Files to review:**
- `src/components/d-screen/layout/AppLayout.tsx` and `AppLayout.test.tsx`
- `src/components/c-pattern/conversation/Composer.tsx` and `Composer.test.tsx`
- `src/components/c-pattern/chat/NewChatComposer.tsx` and `NewChatComposer.test.tsx`
- `src/components/c-pattern/approvals/ServerRequestCard.tsx` and `ServerRequestCard.test.tsx`
- `src/components/c-pattern/settings/AppServerCard.tsx`
- `src/components/d-screen/conversation/ConversationWorkspace.tsx`, `src/components/b-control/conversation/ComposerOptions.tsx`, `src/components/c-pattern/conversation/ConversationMinimap.tsx`, `src/components/c-pattern/conversation/SlashCommandPalette.tsx`, and `src/components/b-control/conversation/ComposerMessageInput.tsx`
- `src/components/c-pattern/thread-summary/ThreadSummaryPanel.tsx` and `ThreadPullRequestActionView.tsx`
- `src/components/c-pattern/sidebar/ProjectSidebar.tsx`
- `src/components/b-control/chats/ProjectSelector.tsx` and `src/components/c-pattern/chats/ChatActivityTimeline.tsx`
- `src/components/c-pattern/layout/BrowserNavigationBar.tsx`
- `src/components/c-pattern/settings/GoblinModeCardView.tsx`
- `src/components/c-pattern/projects/ProjectMetadataFields.tsx`
- `src/components/d-screen/quick-panel/QuickPanelPage.tsx`

**Interfaces:**
- Keep each extracted child private or public according to whether it has an independent responsibility and stable contract.
- Preserve parent props and interaction semantics where the extraction is internal.

- [x] **Step 1: Review each large component's state, event handlers, child components, and existing tests.** Record whether it is a clear orchestrator, has independent responsibilities, or contains only private markup helpers.
- [x] **Step 2: Add a focused regression assertion** before extracting any independently observable behavior.
- [x] **Step 3: Extract, merge, or leave the component intact** based on the boundary criteria; do not split only to lower LOC.
- [x] **Step 4: Run the component's focused tests** after each structural change.

### Task 6: Verify catalog and app behavior

**Files:**
- Verify: all tracked files under `src/components/`, `scripts/check-catalog-component-stories.mjs`, and its tests.

- [x] **Step 1: Run `pnpm check:catalog`** and confirm all catalogue components have a colocated story with the expected granularity/domain title.
- [x] **Step 2: Run `make check-tests`** and confirm typecheck, lint, and frontend tests pass.
- [x] **Step 3: Run `make build`** and confirm the Tauri frontend builds.
- [x] **Step 4: Start the catalog with `make catalog`** and inspect the small-to-large layer order and representative stories at element, control, pattern, and screen levels.
- [x] **Step 5: Run `git diff --check`** and review the complete move/behavior diff for accidental unrelated changes.
