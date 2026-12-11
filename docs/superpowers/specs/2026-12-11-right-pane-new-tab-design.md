# Right pane new tab design

## Intent

Add a quiet plus affordance to the right pane tab strip so users can open another pane view after they already have tabs. Clicking it keeps existing tabs and switches the pane body to the existing view picker; choosing a view creates or activates its tab.

## Scope

- Add an accessible, visually unboxed plus control at the end of the tab strip.
- Keep the current tab list and existing tab content intact while the picker is active.
- Selecting an existing tab returns to that tab. Opening a view through the picker creates or activates its tab.
- Treat each picker as a regular, closeable right-pane tab with its own tab panel.
- Add workspace explorer and open-folder actions to the picker; disable both outside chat routes or when there is no active workspace.
- Opening the right pane with no tabs creates and selects one picker tab.
- Close the right pane when its last tab closes.
- Reuse the existing localized “New tab” text for the new control's accessible name and title.

## Non-goals and constraints

- No new pane view types or tab persistence.
- Preserve the existing design system and tab keyboard behavior.
- Avoid changing unrelated files or the user's existing workspace edits.

## Approaches

- **Recommended and approved:** The plus switches the pane body to the existing picker while retaining the tab strip. This reuses the current creation flow and keeps the UI compact.
- A menu attached to the plus lists view types. This duplicates the existing picker and adds another interaction surface, so it is not selected.

## Implementation calls

- The plus is an icon-only button with no visible button container at rest. Activating it creates a regular “New tab” entry with the same close affordance as other tabs.
- It is a control beside the tablist, not a tab, so the tablist keeps valid tab semantics.
- Reuse the existing localized `newTab` message for its name and title; do not add new catalog keys.
- Every tab, including “New tab”, can be closed. Closing the last tab closes and collapses the pane.
- When a view is selected from a picker tab, follow the existing tab creation and activation behavior; the picker remains an ordinary inactive tab until closed.
- “Open folder” opens the current workspace in the OS file manager, matching the conversation workspace action.
