# Chat File Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let both chat composers attach arbitrary files through the file picker or drag-and-drop, store non-images safely in the thread workspace, and reference them to the Agent.

**Architecture:** Keep images on the current image-input path. Use Tauri's native picker and webview file-drop event to obtain local source paths, a Rust command to copy non-images into a configured workspace metadata folder, and a shared React attachment hook to build previews and prompt references for new and existing chats.

**Tech Stack:** React, TypeScript, Vitest, Tauri 2 JavaScript API and dialog plugin, Rust, `std::fs`, Cargo tests.

**Spec:** `docs/superpowers/specs/2026-12-09-chat-file-attachments-design.md`

## Global Constraints

- The default workspace metadata directory name is `.ruxex`, configurable through `DesktopConfigBuilder`.
- Non-image files go under `<thread cwd>/<configured workspace directory>/attachments/`.
- Each non-image attachment adds `Attached File: <relative path>` at the beginning of the user text.
- Never fall back to the desktop process CWD when the thread CWD is missing.
- Image attachments continue to be sent as image inputs.
- Never overwrite an existing file; preserve existing `.gitignore` content and add the managed ignore rule once.
- Accept native file drops only when the drop point is inside the chat composer.
- Keep non-image file bytes out of frontend IPC and App Server input payloads.

## Review Focus

- Missing or relative thread CWD: attachment submission must fail visibly without using process CWD. Test in Task 3.
- Configured directory name containing separators or traversal components: storage must reject it. Test in Task 1.
- Existing target file or generated-name collision: storage must not overwrite bytes. Test in Task 1.
- Existing `.gitignore` with user rules: managed rule must be added once without replacing user rules. Test in Task 1.
- Drop event outside the composer or without file paths: do not attach files or leave the drop overlay active. Test in Task 3.

---

### Task 1: Configurable native attachment storage

**Files:**
- Modify: `src-tauri/src/desktop_config.rs`
- Create: `src-tauri/src/chat_attachments.rs`
- Modify: `src-tauri/src/lib.rs`
- Test: `src-tauri/src/chat_attachments.rs` unit tests and `src-tauri/src/desktop_config.rs` tests

**Interfaces:**
- Produces `DesktopConfig.workspace_metadata_dir_name: String`, default `.ruxex`, set with `DesktopConfigBuilder::workspace_metadata_dir_name(value)`.
- Produces `store_chat_attachment(workspace: String, source_path: String, state: State<'_, DesktopRuntimeState>) -> CommandResult<String>` as a Tauri command.
- The command returns a forward-slash relative path such as `.ruxex/attachments/<unique-id>-report.pdf`.
- Storage validates an absolute existing workspace directory and a single-segment configured directory name; creates directories without following an `attachments` symlink; copies regular source files without replacement; and writes a managed `/attachments/` rule while preserving unrelated `.gitignore` lines.

- [x] **Step 1: Write failing Rust tests** for default and externally configured directory names, invalid names, byte-preserving copy, unique names for same-name sources, no overwrite on collision, workspace path containment, and additive/idempotent `.gitignore` behavior.
- [x] **Step 2: Run the focused Rust tests** with `cargo test --manifest-path src-tauri/Cargo.toml chat_attachments`; confirm the new tests fail for missing storage/config behavior.
- [x] **Step 3: Implement the config field, builder setter, storage function, and registered Tauri command.** Use exclusive file creation and a generated identifier plus sanitized source basename.
- [x] **Step 4: Run focused Rust tests** with `cargo test --manifest-path src-tauri/Cargo.toml chat_attachments`; expect all attachment-storage tests to pass.
- [x] **Step 5: Run config tests** with `cargo test --manifest-path src-tauri/Cargo.toml desktop_config`; expect default and builder configuration tests to pass.

### Task 2: Shared attachment selection and preview

**Files:**
- Create: `src/platform/chat-attachments.ts`
- Create: `src/components/b-control/conversation/useChatAttachments.ts`
- Create: `src/components/b-control/conversation/useChatAttachments.test.tsx`
- Modify: `src/components/b-control/conversation/AttachmentPreview.tsx`
- Create: `src/components/b-control/conversation/AttachmentPreview.test.tsx`
- Modify: `src/components/c-pattern/conversation/ComposerTextInput.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.test.tsx`
- Modify: `src/components/c-pattern/chat/NewChatComposer.tsx`
- Modify: `src/components/c-pattern/chat/NewChatComposer.test.tsx`
- Modify: `src/components/d-screen/conversation/ConversationWorkspace.tsx`
- Delete: `src/components/b-control/conversation/useImageAttachment.ts` and `src/components/b-control/conversation/useImageAttachment.test.tsx`

- Modify: `src/locales/*/common.json` (all supported locales)
- Modify: `src/locales/*/conversation.json` (all supported locales)

**Interfaces:**
- Consumes Task 1's `store_chat_attachment` command.
- Produces a shared `useChatAttachments()` interface with selected source paths, per-file display names, `addFiles(paths)`, `removeFile(path)`, `prepareInputs(workspace)` for image `UserInput`s and non-image relative paths, and localized errors.
- The picker uses `@tauri-apps/plugin-dialog` with multiple file selection and no type filter. In tests, mock the platform wrapper.
- `AttachmentPreview` displays image previews when the existing image reader supports the image and a filename/type fallback for other files; each item has an accessible remove button.

- [x] **Step 1: Write failing hook, preview, and composer tests** for mixed image/non-image selections, repeated basenames, removing one item, native copy failures, files-only messages, correct thread CWD use, failed-send draft retention, and accessible file previews.
- [x] **Step 2: Run focused Vitest tests** for the shared hook, `AttachmentPreview`, `Composer`, and `NewChatComposer`; confirm the new cases fail before implementation.
- [x] **Step 3: Implement the platform wrapper and shared hook.** Images continue through `readImageFile` and yield image `UserInput`s; non-images call the native storage command and yield relative paths.
- [x] **Step 4: Update the attachment preview, composer text input, and both composer submit paths.** Pass the App Server CWD to existing `Composer`; use the selected/created workspace in `NewChatComposer`; prefix non-image paths in text while preserving image inputs.
- [x] **Step 5: Run focused Vitest tests**; expect both composer flows, mixed attachments, removal, errors, and draft retention to pass.

### Task 3: Prompt integration and composer drag-and-drop

**Files:**
- Create: `src/components/b-control/conversation/useComposerFileDrop.ts`
- Test: `src/components/b-control/conversation/useComposerFileDrop.test.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.test.tsx`
- Modify: `src/components/c-pattern/chat/NewChatComposer.tsx`
- Modify: `src/components/c-pattern/chat/NewChatComposer.test.tsx`
- Modify: `src/locales/*/common.json` (all supported locales)
- Modify: `src-tauri/tauri.conf.json` only if needed to support native file drops on the target webview.

**Interfaces:**
- Consumes Task 2's `useChatAttachments().addFiles(paths)` interface.
- `useComposerFileDrop` receives a composer element ref and file-path callback. It listens to `getCurrentWebview().onDragDropEvent`, converts physical positions to CSS coordinates using `window.devicePixelRatio`, marks drag state only inside the composer, and forwards dropped paths only when the drop point is inside.

- [x] **Step 1: Write failing drag/drop tests** for over, drop inside, drop outside, leave/cancel, no-file events, and routing dropped paths through the already-tested attachment flow.
- [x] **Step 2: Run focused file-drop and composer Vitest tests**; confirm the new drop cases fail before implementation.
- [x] **Step 3: Implement the Tauri file-drop hook and composer drop target.** Show a clear localized drop overlay on drag-over and clear it on leave, cancel, or drop.
- [x] **Step 4: Run focused drop and composer tests**; expect only file drops inside the composer to be accepted and the overlay to clear for all terminal events.

### Task 4: Full verification

**Files:**
- Review all files in Tasks 1–3 and the approved spec.

- [x] **Step 1: Run `make check-tests`**; expect typecheck, lint, and the complete Vitest suite to pass.
- [x] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml`**; expect the Rust test suite to pass.
- [x] **Step 3: Run `git diff --check`**; expect no whitespace errors.
- [x] **Step 4: Review the final diff against the spec**, focusing on the Review Focus inputs and exact CWD containment behavior.
