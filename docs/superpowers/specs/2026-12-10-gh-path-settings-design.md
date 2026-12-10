# GitHub CLI PATH Settings

## Intent

Make GitHub CLI detection and commands work when `gh` is installed in a path
that a GUI-launched Tauri app does not inherit from the user's shell. Add a
PATH display and reload action to Behavior settings so users can inspect and
refresh the paths used by GitHub CLI commands.

## Goals

- At desktop startup, obtain PATH from the user's login interactive shell on
  Unix platforms and merge it with the PATH inherited by the app.
- Put shell PATH entries first, append inherited-only entries, and remove
  duplicates while preserving path-entry order.
- Show the effective GitHub CLI PATH in Behavior settings and provide a reload
  button that repeats shell discovery and refreshes the display.
- Apply that PATH to every `gh` subprocess, including discovery, pull request,
  and API operations.
- If shell discovery fails or exceeds a bounded timeout, retain the inherited
  PATH and report the failure in settings.

## Non-goals

- Editing shell startup files or persisting a separate PATH preference.
- Changing PATH for unrelated child processes.
- Importing user shell configuration on Windows; retain the app's inherited
  PATH there.

## Constraints

- The desktop terminal already starts the user's shell as a login shell.
- GitHub CLI commands run directly from Rust and currently resolve `gh` through
  the host process PATH.
- The reload action must not mutate process-global environment while other
  commands may be spawning. Store the effective GitHub PATH and pass it to
  `gh` commands explicitly.
- Launch the configured shell with login and interactive flags, capture its
  environment without a terminal, and enforce a short timeout so startup
  configuration cannot block the app indefinitely.

## Approaches

- **Login non-interactive shell:** safer and less likely to run interactive
  setup, but misses PATH entries configured only in files such as `.zshrc`.
- **Login interactive shell (chosen):** best matches the user's terminal and
  reads interactive startup configuration; use a timeout and fall back to the
  inherited PATH if startup fails.
- **Use only the inherited PATH:** simplest, but preserves the current problem.

Display the merged effective PATH only. Showing shell PATH separately would
make differences easier to inspect but would duplicate a long value in the
settings card.

## Builder decisions

- Keep this as a scoped card on Behavior settings, using existing settings
  panel patterns and localized strings.
- Treat the GitHub PATH as runtime state, not a persisted preference. Startup
  initializes it; the reload button replaces it with a newly merged value.
- Surface shell lookup/timeout errors in the card while keeping the inherited
  PATH active.
