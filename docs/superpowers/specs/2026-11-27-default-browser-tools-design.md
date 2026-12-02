# Default AgentBrowser and Moli

> Superseded for browser routing and setup by [Browser Skills design](2026-12-02-browser-skills-design.md). The pinned binaries and package staging remain applicable; the Chrome extension is removed and Chrome is no longer installed during staging.

## Intent

Make AgentBrowser and Moli available by default in Ruxex Desktop so agents can use browser automation and page extraction without per-project setup.

## Goals

- Include default Skills for AgentBrowser and Moli in the existing app-managed vendored Skills root.
- Stage pinned official native binaries for supported desktop targets and verify their SHA-256 digests before packaging.
- Preserve user-managed Skills while renaming the app-managed AgentBrowser Skill to `browser-control`.
- Keep AgentBrowser setup separate from Chrome installation.

## Non-goals

- Add browser dependencies to the provider-neutral `ruxex` core or link either project's Rust crates.
- Bundle or install Chrome for Testing automatically.
- Add new UI for selecting a browser backend.

## Constraints

- Use the existing `scripts/stage-ruxex-package.py` and `vendored/skills` lifecycle in `ruxex-tauri-template`.
- Pin upstream release versions and expected SHA-256 digests in repository-owned staging code.
- Include the upstream license and third-party notice files with the staged binaries.
- Fail package staging for a target without matching verified upstream binaries rather than silently shipping a partial default.
- Keep unsupported target limitations explicit in docs.

## Approaches

- Bundle pinned official native binaries in the desktop runtime package and register Skills: selected because it gives the app a predictable, per-target default while keeping upstream binaries out of the Ruxex core.
- Add only Skills that ask users to install the tools on first use: rejected because the tools would not actually be available by default and setup would vary by machine.
- Add both tools to `ruxex` core or link their Rust crates: rejected because these are optional host-level executables and would expand provider-neutral runtime responsibilities.

## Design

The package stager downloads the official AgentBrowser and Moli release assets for the requested Rust target, verifies fixed SHA-256 digests, marks them executable, and places them under `ruxex-path`. The upstream license and notice files are included in the runtime package. The browser Skills are staged alongside the existing default Skills and synced by the Tauri host into `~/.ruxex_desktop/vendored/skills`. On App Server initialization, the Tauri host prepends the packaged `ruxex-path` directory to its process `PATH`; newly started App Server processes and their shell environments can then resolve the bundled CLIs by name. Browser Control connects to an already-running Chrome when needed; Moli handles ordinary browsing and interaction in its own browser session. Staging does not install Chrome for Testing.

The initial target matrix is x86_64 and ARM64 Linux GNU, x86_64 and ARM64 macOS, and x86_64 Windows. AgentBrowser does not currently publish Windows ARM64, so that target is unsupported. Adding support for a new target requires updating the versioned asset map, checksums, and package tests.

## Acceptance

- Package staging succeeds offline when valid browser-tool source files are supplied through test fixtures, and fails on digest mismatch or unsupported targets.
- Staged packages contain executable AgentBrowser and Moli binaries plus both Skills and their Ruxex metadata.
- Desktop startup copies both Skills into the app-managed vendored root and registers that root using the existing App Server path.
- README documents supported target constraints and states that Chrome is not installed automatically.
