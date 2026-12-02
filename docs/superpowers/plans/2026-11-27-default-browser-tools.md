# Default Browser Tools Implementation Plan

> Superseded for browser routing by [Browser Skills design](../specs/2026-12-02-browser-skills-design.md). Binary staging remains in use.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship AgentBrowser and Moli as default Ruxex Desktop browser tools.

**Architecture:** Pin official upstream release assets and checksums in the package stager, copy the binaries into the staged runtime path, and package app-managed Skills that the existing Tauri host syncs into its default vendored root.

**Tech Stack:** Python package staging and unittest, Rust/Tauri vendored Skill sync, Markdown Skills.

**Spec:** `docs/superpowers/specs/2026-11-27-default-browser-tools-design.md`

## Global Constraints

- Keep optional browser-tool distribution out of the provider-neutral `ruxex` repository.
- Keep agent-browser v0.45.0 and Moli v1.1.28 assets pinned with verified SHA-256 values.
- Preserve selected-tab BrowserUse and user-managed Skills.
- Target Linux GNU x86_64/ARM64, macOS x86_64/ARM64, and Windows x86_64; AgentBrowser does not publish a Windows ARM64 release asset.

## Review Focus

- Unsupported Rust target: staging must stop before replacing the output package.
- Corrupt or changed upstream asset: checksum mismatch must stop staging.
- Skill source missing metadata: package validation must identify the missing file.
- Windows asset name/extension: packaged binary must remain discoverable from the runtime path.
- User-owned Skills or extra roots: default registration must not overwrite or remove them.

---

### Task 1: Pin and stage upstream executables

**Files:**
- Modify: `scripts/stage-ruxex-package.py`
- Test: `scripts/test_stage_ruxex_package.py`

- [x] Add tests for supported target asset selection, checksum verification, executable staging, and unsupported target failure using mocked download responses.
- [x] Run the targeted package tests and confirm the new tests fail for the expected missing behavior.
- [x] Implement pinned asset metadata for AgentBrowser v0.45.0 and Moli v1.1.28; download and verify both before mutating the output tree.
- [x] Place the executables in `ruxex-path` with Windows-compatible names and add their paths to package validation.
- [x] Run the targeted tests and confirm they pass.

### Task 2: Add default browser Skills and desktop sync

**Files:**
- Create: `plugins/ruxex-browser/skills/agent-browser/SKILL.md`
- Create: `plugins/ruxex-browser/skills/agent-browser/agents/ruxex.yaml`
- Create: `plugins/ruxex-browser/skills/moli/SKILL.md`
- Create: `plugins/ruxex-browser/skills/moli/agents/ruxex.yaml`
- Create: `plugins/ruxex-browser/licenses/` with pinned upstream license/notice files
- Modify: `scripts/stage-ruxex-package.py`
- Modify: `src-tauri/src/app_server.rs`
- Test: `scripts/test_stage_ruxex_package.py`
- Test: `src-tauri/src/app_server.rs`

- [x] Add package tests asserting both Skill trees and metadata are staged.
- [x] Add a Rust sync test proving both app-managed Skills are copied into the vendored root without affecting user roots.
- [x] Ensure the Desktop App Server process prepends the packaged `ruxex-path` to `PATH` so Skill CLI invocations resolve in Tauri builds.
- [x] Run the targeted tests and confirm the new assertions fail before adding the Skills/sync calls.
- [x] Add Skills that use the package binaries; include AgentBrowser Chrome first-use setup and Moli's DOM-first fetch/automation examples. Include upstream licenses and notices with staged resources.
- [x] Stage the Skill source and sync both Skills at desktop initialization using the existing `sync_vendored_skill` mechanism.
- [x] Run the targeted tests and confirm they pass.

### Task 3: Document operation and verify package integration

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-11-27-default-browser-tools-design.md`

- [x] Document where binaries are staged, supported platforms, version bump/checksum maintenance, and the one-time Chrome installation.
- [x] Run `make package-test`, `make rust-test`, and `git diff --check` from the template repository.
- [x] Inspect the complete diff and report results and any target limitations.
