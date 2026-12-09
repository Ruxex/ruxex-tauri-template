# Schedule permission modes

## Intent

Let each scheduled run use an explicit permission mode chosen when the schedule is created or edited. This makes unattended runs predictable and keeps their permission level visible.

## Goals

- Reuse the chat composer's three modes: ask for approval, read-only, and full access.
- Default new schedules and legacy schedule files to ask for approval.
- Persist the selected mode with the schedule and apply it when starting a scheduled thread.
- Show the selected mode in the editor and schedule detail view; use the existing full-access warning treatment.

## Non-goals

- Add per-tool or per-path permission rules.
- Change approval handling or the app-wide Goblin Mode settings.
- Change how permissions behave for ordinary chat threads.

## Approaches

- **Schedule-level three-mode selection (chosen):** matches the chat composer, supports read-only automation, and keeps the permission choice stable for each schedule.
- **A full-access toggle:** smaller UI, but omits read-only and does not match the composer's established choices.
- **Inherit the current composer selection:** avoids a new choice, but the schedule's effective access could change when the user's composer preference changes.

The schedule-level selection is the chosen approach because the user wants to choose the mode before a scheduled run, and the existing three choices already have established semantics.

## Behavior and constraints

- Add a permission mode to the schedule input and persisted record. Missing values in existing schedule files deserialize as `ask`.
- Map `ask` to `approvalPolicy: on-request` and `sandbox: workspace-write`; `read-only` to `approvalPolicy: on-request` and `sandbox: read-only`; and `full-access` to `approvalPolicy: never` and `sandbox: danger-full-access` when starting a scheduled thread.
- Keep `ask` as the default even if the composer currently remembers another mode; schedules should not silently inherit a broad permission setting.
- An approval-required action may remain pending while the user is away; the existing approval flow remains responsible for surfacing and resolving it.
- Use the established permission menu labels and descriptions where they fit. Show the current mode in schedule details, and retain a clear warning when full access is selected.
- Keep changes within the schedule UI, schedule persistence, and Tauri scheduler dispatch path. Preserve unrelated workspace edits.

## Open implementation choices

- Reuse the existing `PermissionMenu` directly if it fits the modal layout and accessibility behavior; otherwise use the same modes and copy in a compact form control.
- Keep old JSON files readable without a schema migration by applying a serde default.
