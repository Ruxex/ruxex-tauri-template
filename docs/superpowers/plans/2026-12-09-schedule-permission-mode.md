# Schedule permission modes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each Tauri schedule save and use one of the chat composer's three permission modes.

**Architecture:** Store the mode in the Rust schedule record and TypeScript schedule input, default missing and new values to `ask`, and map it to App Server thread-start parameters. Add the matching selector to the schedule editor and expose the current mode in schedule details.

**Tech Stack:** Rust/Serde scheduler model, Tauri App Server bridge, React/TypeScript, existing i18n and permission menu.

**Spec:** `docs/superpowers/specs/2026-12-09-schedule-permission-mode-design.md`

## Global Constraints

- Reuse the chat composer's three modes and their existing semantics.
- Default new schedules and legacy schedule files to ask for approval.
- Do not change ordinary chat permission behavior or Goblin Mode settings.
- Preserve unrelated workspace edits.

## Review Focus

- Legacy schedule JSON without `permissionMode` must load as `ask`.
- New schedules must default to `ask` regardless of the locally remembered composer mode.
- `ask`, `read-only`, and `full-access` must map to the exact approval and sandbox values in the spec.
- Editing a schedule must retain its selected mode unless changed by the user.
- Full access must remain visibly identifiable in the editor and schedule details.

---

### Task 1: Persist schedule permission mode and apply it at dispatch

**Files:**
- Modify: `crates/ruxex-scheduler/src/lib.rs`
- Modify: `src/platform/schedules.ts`
- Modify: `src-tauri/src/scheduler_app_server.rs`

**Interfaces:**
- Add a serialized `permissionMode` field with values `ask`, `read-only`, or `full-access` to Rust `ScheduleInput` and `ScheduleRecord`.
- Missing persisted values deserialize to `ask`.
- Add matching `PermissionMode` typed data to frontend `ScheduleInput` and `ScheduleRecord`.
- The dispatcher maps the mode to `approvalPolicy` and `sandbox` in `thread/start` parameters.

- [ ] Add the typed Rust mode enum with `ask` as its serde default, then carry it through record creation and updates.
- [ ] Extend the frontend schedule types to include the three serialized values.
- [ ] Build scheduled `thread/start` parameters from `ScheduleRecord.permission_mode`, with the exact mapping from the spec.
- [ ] Inspect the resulting interfaces and request payloads for naming and serialization consistency.

### Task 2: Select and show the schedule permission mode

**Files:**
- Modify: `src/pages/schedules/schedule-form.ts`
- Modify: `src/pages/schedules/ScheduleEditorDialog.tsx`
- Modify: `src/pages/ScheduleDetailPage.tsx`

**Interfaces:**
- `ScheduleFormState` carries the typed permission mode and initializes it to `ask` for new or legacy schedules.
- `scheduleInputFromForm` serializes the selected mode into `ScheduleInput`.
- The editor presents the three existing permission modes and an explicit full-access warning.
- The detail page displays the selected mode.
- Reuse the existing translated permission labels and descriptions from the `conversation` namespace.

- [ ] Load the current mode when editing and default it to `ask` when absent.
- [ ] Add the three-mode control and full-access warning to the schedule editor, following existing project UI patterns.
- [ ] Include the mode in form submission and show its label in schedule details.
- [ ] Inspect all UI states, including new schedule, legacy schedule, and full-access selection.

## Completion checks

- Inspect the final diff and run `git diff --check`.
- Do not modify the pre-existing changes in `src/components/d-screen/layout/AppLayout.tsx` or `src/styles/index.css`.
