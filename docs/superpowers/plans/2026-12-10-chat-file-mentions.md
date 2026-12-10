# Chat File Mentions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `@` file search and text mentions to existing-chat and new-chat composers.

**Architecture:** Parse `@` at the active editor cursor, query the existing App Server `fuzzyFileSearch` request with a debounced cancellable request, and show a dedicated file palette above the composer. Selecting a result inserts `@<root-relative-path> ` into the ordinary message text. Existing chats search `cwd`; new chats search the selected project’s first root.

**Tech Stack:** React 19, TypeScript, Milkdown/ProseMirror, TanStack Query test wrappers, App Server protocol, Tauri desktop runtime.

**Spec:** `docs/superpowers/specs/2026-12-10-chat-file-mentions-design.md`

## Global Constraints

- Existing chats use the thread `cwd`; new chats use the selected project’s first root.
- GitIgnore behavior follows Git semantics: `.gitignore` rules apply inside Git repositories.
- Selected files are inserted as `@relative/path` text references; file contents are not copied or attached.
- Search results are limited to 50 files by the existing App Server implementation.
- The first version does not invoke or bundle `fd` and does not search an unselected new-chat workspace.

## Review Focus

- Typing `@` in an email address or inside a word must not open the palette. Test in Task 1.
- Moving the cursor outside the `@` token or into another editor block must close the palette. Test in Task 1 and Task 4.
- A slow result for an older query or root must not replace the current result list. Test in Task 2.
- A project switch in NewChatComposer must cancel the old search and use only the new project root. Test in Task 5.
- Search failure must leave normal message entry and submission usable. Test in Task 4 and Task 5.

---

### Task 1: File mention token model

**Files:**
- Create: `src/components/b-control/conversation/file-mention.ts`
- Create: `src/components/b-control/conversation/file-mention.test.ts`
- Reference: `src/components/b-control/conversation/slash-command.ts`

**Interfaces:**
- Produces: `FileMentionToken = { query: string; from: number; to: number }` and `getFileMentionInputAtCursor(text: string, cursor: number): FileMentionToken | null`.
- The parser recognizes `@` only at the start of a text block or after whitespace, and only when the collapsed cursor is at or after `@` through the token end. A token ends at whitespace.

- [x] **Step 1: Write failing parser tests** for a token at the start of text, after whitespace, an empty query, cursor outside the token, an email address, and an `@` embedded in a word. Selection-collapsed and active-block checks belong to the editor integration tests in Task 4.
- [x] **Step 2: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/b-control/conversation/file-mention.test.ts`
Expected: FAIL because `file-mention.ts` does not exist.

- [x] **Step 3: Implement `getFileMentionInputAtCursor`** in `file-mention.ts`, keeping token boundaries and offsets compatible with the existing slash parser.
- [x] **Step 4: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/b-control/conversation/file-mention.test.ts`
Expected: PASS for all parser cases.

- [x] **Step 5: Commit** `feat: add file mention token parsing`.

### Task 2: Debounced App Server file search hook

**Files:**
- Create: `src/components/c-pattern/conversation/useFileMentionSearch.ts`
- Create: `src/components/c-pattern/conversation/useFileMentionSearch.test.tsx`
- Modify: `src/app-server/mock-runtime.ts`
- Reference: `src/app-server/api.ts`, `src/protocol/generated/FuzzyFileSearchParams.ts`, `src/protocol/generated/FuzzyFileSearchResponse.ts`

**Interfaces:**
- Consumes: App Server `fuzzyFileSearch` params and response types from the generated protocol.
- Produces: `useFileMentionSearch(root: string | null, query: string | null): { files: FuzzyFileSearchResult[]; isLoading: boolean; error: Error | null }`.
- Sends `fuzzyFileSearch` with `roots: [root]` and one stable per-hook `cancellationToken`. Query debounce is 120 ms. Empty query/root sends no search and clears results.

- [x] **Step 1: Add a mock App Server response and write hook tests** for requested root/query, debounce, empty query, root changes, rejected request, and out-of-order completion.
- [x] **Step 2: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/conversation/useFileMentionSearch.test.tsx`
Expected: FAIL because the hook does not exist.

- [x] **Step 3: Implement `useFileMentionSearch`** using `requestAppServerMethod("fuzzyFileSearch", params)`. On query/root cleanup, send an empty query with the same token to cancel the prior native request; ignore results if their query/root generation is stale.
- [x] **Step 4: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/conversation/useFileMentionSearch.test.tsx`
Expected: PASS, including stale-result suppression.

- [x] **Step 5: Commit** `feat: connect composer to native file search`.

### Task 3: File mention palette

**Files:**
- Create: `src/components/c-pattern/conversation/FileMentionPalette.tsx`
- Create: `src/components/c-pattern/conversation/FileMentionPalette.test.tsx`
- Create: `src/components/c-pattern/conversation/FileMentionPalette.stories.tsx`
- Modify: `src/locales/*/conversation.json` (all 15 supported locales)
- Reference: `src/components/c-pattern/conversation/SlashCommandPalette.tsx`

**Interfaces:**
- Consumes: `FuzzyFileSearchResult[]`, loading/error state, `onSelect(file: FuzzyFileSearchResult)`, `onDismiss()`, and `onActiveOptionChange(id: string | null)`.
- Accepts `disabled: boolean`; disabled palettes ignore pointer and keyboard selection.
- Produces: a listbox palette with file path labels, active option id, and an imperative `handleKeyDown` supporting ArrowUp, ArrowDown, Enter, and Escape.
- Display at most 50 results in App Server score order. Show distinct loading, no-match, and error states.

- [x] **Step 1: Add palette tests** for path rendering, loading/empty/error states, active option movement, Enter selection, Escape dismissal, and disabled selection.
- [x] **Step 2: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/conversation/FileMentionPalette.test.tsx`
Expected: FAIL because the palette does not exist.

- [x] **Step 3: Implement the dedicated palette** using existing DaisyUI and Heroicons patterns; add concise localized labels for palette name, loading, no matches, and failure state to all locale catalogs.
- [x] **Step 4: Run the focused test and localization catalog check**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/conversation/FileMentionPalette.test.tsx && pnpm check:i18n`
Expected: PASS; locale key sets remain aligned.

- [x] **Step 5: Commit** `feat: add file mention suggestion palette`.

### Task 4: Existing chat composer integration

**Files:**
- Modify: `src/components/b-control/conversation/ComposerMessageInput.tsx`
- Modify: `src/components/c-pattern/conversation/ComposerTextInput.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.tsx`
- Modify: `src/components/c-pattern/conversation/Composer.test.tsx`
- Modify: `src/components/b-control/conversation/ComposerMessageInput.test.tsx`
- Reference: `src/components/c-pattern/conversation/useFileMentionSearch.ts` and `FileMentionPalette.tsx`

**Interfaces:**
- Generalize the editor callback from slash-only context to a discriminated input context: `{ kind: "slash"; token: SlashCommandToken; removeToken(): void } | { kind: "file"; token: FileMentionToken; insertMention(path: string): void }`.
- Composer derives the file search query from the active file context and current `cwd`; selecting inserts `@${path} ` into the current token range and restores editor focus.

- [x] **Step 1: Add editor-context and Composer tests** for opening on `@`, not opening on an email address, ignoring non-collapsed selections, ignoring tokens in a non-active editor block, keyboard selection inserting the relative path and trailing space, Escape, cursor leaving the token, null `cwd`, and search error not blocking submit.
- [x] **Step 2: Run the focused tests**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/b-control/conversation/ComposerMessageInput.test.tsx src/components/c-pattern/conversation/Composer.test.tsx`
Expected: FAIL because the input context and file palette integration are not implemented.

- [x] **Step 3: Implement editor context detection** in `ComposerMessageInput` using the active ProseMirror text block and Task 1 parser; expose `insertMention(path)` to replace the token range while preserving cursor focus.
- [x] **Step 4: Integrate search and palette in `Composer`**; route keyboard events to the visible file palette before slash commands, cancel on dismissal/context close, and keep selected mention as normal message text.
- [x] **Step 5: Run focused tests**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/b-control/conversation/ComposerMessageInput.test.tsx src/components/c-pattern/conversation/Composer.test.tsx`
Expected: PASS with existing slash command and submit tests unchanged.

- [x] **Step 6: Commit** `feat: add file mentions to existing chats`.

### Task 5: New chat composer integration

**Files:**
- Modify: `src/components/c-pattern/chat/NewChatComposer.tsx`
- Modify: `src/components/c-pattern/chat/NewChatComposer.test.tsx`
- Reference: `src/components/c-pattern/conversation/ComposerMessageInput.tsx`, `FileMentionPalette.tsx`, `useFileMentionSearch.ts`

**Interfaces:**
- Consumes: the editor input context and search hook from Task 4.
- Uses `project.data?.project.roots[0]?.path` as the search root. While project data is loading or no project is selected, no file search is started.
- On project change, cancel the previous root query and use results only for the current root.

- [x] **Step 1: Add NewChatComposer tests** for search under the selected project root, root change cancellation/stale results, selection inserting `@relative/path `, no search while no project is selected, and search failure not blocking submission.
- [x] **Step 2: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/chat/NewChatComposer.test.tsx`
Expected: FAIL because new-chat file mention integration is not implemented.

- [x] **Step 3: Integrate file context, search, and palette** in `NewChatComposer`; keep existing slash and skill behavior intact.
- [x] **Step 4: Run the focused test**

Run: `cd ruxex-tauri-template && pnpm exec vitest run src/components/c-pattern/chat/NewChatComposer.test.tsx`
Expected: PASS for new-chat search and selection while existing slash and skill behavior remains intact.

- [x] **Step 5: Commit** `feat: add file mentions to new chats`.

### Task 6: Final verification and diff review

**Files:**
- Review all files changed by Tasks 1–5.

- [x] **Step 1: Run the supported frontend checks**

Run: `cd ruxex-tauri-template && make check-tests`
Expected: PASS.

- [x] **Step 2: Review final diff**

Run: `cd ruxex-tauri-template && git diff --check && git status --short && git diff --stat`
Expected: no whitespace errors; only the planned source, test, locale, story, and documentation files are present.

- [x] **Step 3: Commit** `feat: support file mentions in chat composers`.
