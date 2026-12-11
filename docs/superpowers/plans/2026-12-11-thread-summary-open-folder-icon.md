# Thread summary open-folder icon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the in-app workspace explorer visually distinct from opening the workspace in the OS file manager.

**Architecture:** Change only the icon rendered for the in-app explorer action in `ThreadSummaryPanel` to `DocumentMagnifyingGlassIcon`. Keep `FolderOpenIcon` for the OS file-manager action.

**Tech Stack:** React, TypeScript, Tailwind CSS, `@heroicons/react/16/solid`.

**Spec:** `docs/superpowers/specs/2026-12-11-thread-summary-open-folder-icon-design.md`

## Global Constraints

- Change only the in-app explorer action icon in `ThreadSummaryPanel`.
- Keep both actions, accessible labels, tooltips, and the 16px Heroicons style.
- Use the existing Heroicons package; do not add dependencies or explanatory UI text.

## Review Focus

- Verify the explorer action uses `DocumentMagnifyingGlassIcon` and retains its behavior and label.
- Verify the OS file-manager action still calls the existing handler and retains its accessible name and tooltip.
- Verify both icons remain legible at the existing 16px button size and do not change button dimensions.

---

### Task 1: Differentiate the explorer icon

**Files:**
- Modify: `src/components/c-pattern/thread-summary/ThreadSummaryPanel.tsx`

**Interfaces:**
- Consumes: existing `FolderOpenIcon`, `DocumentMagnifyingGlassIcon`, and the `ThreadSummaryActionButton` helper.
- Produces: an icon-only visual distinction for the in-app explorer; no API or behavior changes.

- [x] **Step 1: Compose the icon**

Use `DocumentMagnifyingGlassIcon` for the in-app explorer button. Keep the OS file-manager action as a plain `FolderOpenIcon`, and preserve both buttons' labels and handlers.

- [x] **Step 2: Review the diff**

Confirm only the in-app explorer icon changed, and action labels and handlers are untouched.

**Verification:** Opened the Thread Summary Panel catalog story and visually checked the revised action row. `impeccable detect --json` returned `[]`; `git diff --check` passed. Automated tests were not run.
