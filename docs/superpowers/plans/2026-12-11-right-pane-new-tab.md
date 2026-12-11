# Right Pane New Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users open the right pane's existing view picker from the tab strip while keeping their open tabs.

**Architecture:** Model each picker as a regular `RightPaneTab` in the current chat scope. A quiet plus control adds one and activates it; closing the final tab collapses the pane.

**Tech Stack:** React 19, TypeScript, Tailwind CSS 4, react-i18next.

**Spec:** `docs/superpowers/specs/2026-12-11-right-pane-new-tab-design.md`

## Global Constraints

- Preserve the existing design system and tab keyboard behavior.
- Avoid changing unrelated files or the user's existing workspace edits.
- The plus control is unboxed at rest and reuses the localized `newTab` accessible name and title.
- Keep existing tabs and content intact while a picker tab is active.
- Closing the last tab closes the right pane.
- Opening the right pane with no visible tabs creates one selected picker tab.
- The picker contains Terminal, Explorer, Diff, and Open folder actions.
- Explorer and Open folder are disabled outside chat routes or when no active workspace is available.

## Review Focus

- Clicking an existing tab after the picker is active returns to that tab; preserve this through existing tab selection handlers.
- Opening a view from the picker activates the new tab; preserve the existing creation callbacks.
- The plus control must not become a tab or disrupt tablist keyboard navigation; keep it outside the `role="tablist"` element.
- The control's accessible name must update with the current locale by reusing the existing `newTab` key.
- Every picker tab receives the same close affordance as other tabs.
- Closing a picker tab among several tabs preserves the other tabs.
- Closing the final picker or content tab closes the pane.

---

### Task 1: Add the right pane tab-strip picker control

**Files:**
- Modify: `src/components/d-screen/layout/AppLayout.tsx`

**Interfaces:**
- Consumes: Existing `rightPaneTabs`, `activeRightPaneTabId`, `openThreadTerminal`, and `openThreadDiff` state and handlers.
- Produces: `RightPaneTab` with `kind: "new-tab"`, stored with scoped chat tabs, and rendered through the same tab/panel loop as other kinds.

- [ ] Add `new-tab` to `RightPaneTab` with `ownerThreadId`; create it in `chatTabsByThread[chatScopeId]`, set it active, clear terminal selection, and open the pane.
- [ ] Place an icon-only plus `<button>` after the tablist in the same tab-strip row; keep the button unboxed at rest, give it visible hover and focus-visible feedback, and use `t("navigation:newTab")` for its accessible name and title.
- [ ] Render `new-tab` entries inside the same role=tab wrapper and close-button flow as other tabs, and render the existing terminal/diff picker inside that tab's associated panel.
- [ ] Closing any tab removes it from its owner collection. When it is the last visible tab, set the right pane closed so the existing collapse effect closes the panel.
- [ ] Add Explorer and Open folder picker actions; disable both when the route is not a chat or no active workspace is available.
- [ ] Route Explorer through `openThreadExplorer` and Open folder through `openWorkspaceFolder`, handling folder-open errors like the existing conversation action.
- [ ] Make the global right-pane toggle create and select one picker tab when opening with no visible tabs.
- [ ] Inspect the component diff for the expected state transitions, accessibility attributes, formatting, and absence of unrelated changes. Do not add or run tests unless requested.
