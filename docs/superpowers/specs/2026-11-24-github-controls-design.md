# GitHub page controls design

## Intent

Make the Issues & Pull Requests page reflect the common one-workspace, one-repository case without redundant selectors, while retaining controls when a project has multiple choices. Add clear ordering controls to both lists and give filter labels more room from their fields.

The page should follow GitHub's familiar list-and-filter placement for Issues and pull requests, while retaining Ruxex's existing visual language. This is a layout reference only; do not copy GitHub's colors or component styling.

## Goals

- Show a workspace selector only when the project has more than one root.
- Omit the repository selector when the selected workspace has zero or one GitHub repository target; show it only when the user can choose between multiple targets.
- Add sorting for Issues and pull requests: recently updated, newest, and oldest.
- Put each search/filter toolbar immediately above its corresponding list, following GitHub's list-page hierarchy.
- Keep sort and state controls grouped with the search field, with enough spacing to scan labels and controls separately.
- Retain Ruxex's tabs, DaisyUI components, palette, and Issue detail affordances.

## Non-goals

- Change project root or remote discovery semantics.
- Add new filters, pagination, or persistent sort preferences.
- Change issue or pull request content and actions.

## Approaches

1. Sort only the items already loaded in the UI. This is simple, but the order can be wrong beyond the current 50 Issue / 100 PR limit.
2. Pass the selected sort order to GitHub when fetching. This keeps ordering correct across the fetched result set and pagination/search behavior. **Chosen:** use this approach.

## Design decisions

- Keep the current GitHub integration and DaisyUI controls.
- Render the workspace field only for projects with multiple roots; the single root remains the implicit workspace.
- Render the repository field only when discovery returns multiple repository targets; one target is selected implicitly and needs no field.
- Add a per-list sort field with “Recently updated”, “Newest”, and “Oldest”. Default to “Newest” to preserve the current list ordering as closely as possible.
- Send the sort choice to the GitHub API/CLI rather than reordering a truncated client-side list.
- Group the Issue search and sort controls in a toolbar directly above the Issue list; keep the selected Issue detail panel as the app-specific companion pane.
- Group the PR state filter and sort controls in a toolbar directly above the PR table.
- Use consistent label-to-control spacing and a responsive gap between neighboring controls. Preserve Ruxex typography, colors, and control styles.
- Use GitHub's Issues list/filter hierarchy as a layout reference: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests

## Constraints and verification

- Preserve the existing page design system and English/Japanese localization.
- Inspect the rendered GitHub fixture screenshots after the layout change. Run the targeted GitHub fixture and formatter/static checks; the full `make ui-fixtures` standard run may hit an unrelated existing first-suite timeout.
