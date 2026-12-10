# Named custom themes

## Intent

Let people keep more than one imported theme, select among them beside built-in themes, and remove a custom theme from Appearance settings. The existing option cards should share the open panel's `base-200` background.

## Goals

- Store custom themes in a record keyed by each theme JSON's `name`.
- Keep the selected custom theme name separately from the built-in preset id.
- Show custom and built-in options in separate labeled sections.
- Show the selected custom theme's name and a delete action above the current-theme JSON download row. The name is read-only and comes from the JSON.
- Import a new name as a new theme and activate it. If that name already exists, ask before replacing it.
- Ask before deleting. Deleting the active custom theme switches the selection to System; deleting another custom theme leaves the active selection unchanged.
- Migrate existing single-theme preferences (`preset: "custom"`, `custom`) to the named record without changing their active appearance.

## Non-goals

- Editing or renaming a custom theme.
- Changing the theme JSON format or built-in theme definitions.
- Adding a separate theme management page.

## Constraints

- Preferences are stored in `localStorage` under `ruxex.ui-preferences`; existing versions 1–14 must remain readable.
- Theme JSON already contains a validated, trimmed name with a 60-character limit.
- The current theme export must continue to export whichever theme is selected.
- Preserve the existing details/summary selector, preview cards, selection feedback, and confirmation dialog conventions.
- Do not run or add tests for this change; perform static checks and inspect the UI manually.

## Approaches

1. **Record keyed by name plus active name (recommended).** Store `customThemes: Record<string, UiCustomTheme>` and `customThemeName` in `UiTheme`. This matches the requested key directly, makes duplicate-name replacement explicit, and gives built-in presets their existing ids. Migrate the legacy `custom` object once when parsing old preferences.
2. **Array of custom themes, searched by name.** This is easy to display but does not make names the actual keys and requires extra duplicate-name handling at every update.
3. **Encode custom names into the preset id.** This avoids a separate selected-name field but couples arbitrary theme names to preset identity and makes parsing/validation less clear.

The record plus active name is selected because it represents the requested key directly and leaves built-in preset ids unchanged.

## Behavior

- The selector has a Custom section when custom themes exist, followed by a Built-in section. All option cards use the same `base-200` background; the active option retains its existing selected border/ring treatment.
- The management row appears only when a custom theme is active. It displays that theme's JSON name and a delete button above the current-theme JSON download.
- Importing a new name adds it and selects it. Importing a name already in the record opens a confirmation; confirming replaces that entry and selects it.
- Deletion opens a confirmation. Confirming removes the keyed entry. If it was selected, selection falls back to System.
- Legacy single-custom-theme data becomes a one-entry record keyed by its existing name and remains selected.

## Implementation scope

- Update `UiTheme`, theme resolution/export helpers, preference parsing and version migration.
- Update Appearance settings props/actions, custom theme controls and grouped selector UI.
- Add localized section labels and management/delete confirmation copy to every settings locale.
- Keep changes within the existing settings and theme preference architecture.
