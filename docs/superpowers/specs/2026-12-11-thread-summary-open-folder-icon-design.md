# Thread summary open-folder icon

## Intent

Make the thread summary actions easier to distinguish: use a document-and-magnifier icon for the in-app workspace explorer, while opening the workspace in the operating system's file manager keeps the open-folder icon.

## Scope and constraints

- Change only the in-app explorer action icon in `ThreadSummaryPanel`.
- Keep both actions, accessible labels, tooltips, and the 16px Heroicons style.
- Use the existing Heroicons package; do not add dependencies or explanatory UI text.

## Approaches

- Keep both folder icons: preserves familiar folder semantics, but the two actions remain visually similar at 16px.
- Use `DocumentMagnifyingGlassIcon` for the in-app explorer and keep `FolderOpenIcon` for the OS file manager (recommended): clearly separates the actions while retaining the external folder cue; the explorer icon can suggest inspecting or finding files.
- Overlay an external-opening arrow on `FolderOpenIcon`: preserves the folder meaning and signals an external action, but the badge was too subtle at 16px in the rendered catalog view.

## Decision

Use `DocumentMagnifyingGlassIcon` for the app's own explorer and keep `FolderOpenIcon` for the OS file-manager action. Preserve both actions and their labels.
