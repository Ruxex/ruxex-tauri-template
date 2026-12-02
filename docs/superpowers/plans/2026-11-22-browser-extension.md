# BrowserUse Chrome Extension Implementation Plan

> Superseded and removed by [Browser Skills design](../specs/2026-12-02-browser-skills-design.md). This file remains as a record of the retired implementation.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Ruxex BrowserUse tools inspect and operate a user-selected Chrome tab through a Manifest V3 extension and Native Messaging.

**Architecture:** The extension connects to a Native Messaging host mode in the Tauri executable. The host bridges Chrome messages to a token-protected loopback TCP service in the running desktop app. The desktop registers browser dynamic tools on new threads and dispatches App Server tool calls through the BrowserController to the extension.

**Tech Stack:** Rust/Tauri, Tokio, serde JSON, Chrome Manifest V3 JavaScript, HTML/CSS, existing React App Server integration.

**Spec:** `docs/superpowers/specs/2026-11-22-browser-extension-design.md`

## Global Constraints

- Do not start Chrome or any browser automation session during implementation or verification.
- Do not read cookies, passwords, or network request bodies; do not expose arbitrary JavaScript execution.
- Keep host permissions optional and user initiated; default page access is limited to the active tab.
- Bind the desktop bridge to loopback and authenticate the native host.
- Keep the existing App Server authoritative and Tauri capabilities unchanged.
- Preserve unrelated dirty changes in this checkout.
- Do not start or control Chrome or any browser during verification; pure unit tests, syntax checks, and builds are allowed.

## Review Focus

- Native host path and manifest registration diverge across Linux, macOS, and Windows — validate each OS-specific path through pure path/JSON construction checks.
- An extension ID mismatch breaks Native Messaging — derive it once from the manifest public key and reuse that constant in host registration.
- A malformed or oversized bridge message can leave a server request pending — validate envelopes and always resolve/reject tool requests on failure.
- Stale tab references can target the wrong element — bind references to tab/document identity and fail closed when stale.
- Service worker suspension drops transient state — reconnect and restore session state from `chrome.storage.session`.

---

### Task 1: Define BrowserUse tool contract and app dispatch

**Files:**
- Create: `src/browser-use/tool-contract.ts`
- Create: `src/browser-use/tool-dispatch.ts`
- Modify: `src/app-server/hooks/useThreadMutations.ts`
- Modify: app-server event bootstrap to dispatch only the `ruxex_browser` namespace

**Interfaces:**
- Produces a `browserUseDynamicTools` value compatible with generated `v2.DynamicToolSpec[]`.
- Consumes `DynamicToolCallParams` and returns generated `v2.DynamicToolCallResponse`.

- [x] Define namespaced JSON Schemas and inject them into `thread/start` without changing caller params.
- [x] Dispatch supported tool calls to Tauri commands, validate namespace/tool/arguments, and resolve the matching App Server server request.
- [x] Return a structured failure for unknown tools, disconnected hosts, invalid arguments, and timeout; do not leave calls pending.
- [x] Review that all thread creation entry points pass through `useCreateThread` and no generated protocol files are edited.

### Task 2: Add authenticated Native Messaging bridge to Tauri

**Files:**
- Create: `src-tauri/src/browser_use.rs`
- Create: `src-tauri/src/browser_use/host_registration.rs`
- Modify: `src-tauri/src/main.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/Cargo.toml`

**Interfaces:**
- `browser_use_call(tool_call) -> DynamicToolCallResponse` invokes an attached Chrome host through the bridge.
- The existing Tauri executable has a Native Messaging mode that reads Chrome's framed JSON stdio and forwards messages to Tauri over authenticated loopback TCP.
- Tauri setup registers the host for the current user and starts a loopback listener with an ephemeral port and random token.

- [x] Implement strict Native Messaging framing and host-origin validation without logging message bodies.
- [x] Implement the loopback handshake, bounded message framing, pending-call correlation, timeout, disconnect cleanup, and per-user descriptor permissions.
- [x] Register the host manifest in Chrome's user-specific locations; use HKCU registry on Windows and user configuration paths on macOS/Linux.
- [x] Add the command to Tauri's invoke handler and the host mode branch before normal Tauri initialization.
- [x] Verify source-level platform gates and Tauri command naming; do not start Chrome.

### Task 3: Implement the Chrome extension

**Files:**
- Create: `browser-extension/manifest.json`
- Create: `browser-extension/service-worker.js`
- Create: `browser-extension/content.js`
- Create: `browser-extension/popup.html`
- Create: `browser-extension/popup.css`
- Create: `browser-extension/popup.js`

**Interfaces:**
- Native messages are versioned JSON envelopes with request IDs and typed command/result payloads.
- The extension exposes the tool methods listed in the design spec for one user-selected tab.

- [x] Add Manifest V3 action UI, fixed development key, Native Messaging permission, `activeTab` and `scripting` permissions, and optional HTTP(S) origins.
- [x] Implement popup state, explicit origin-permission request/revoke, and connection instructions without broad permissions at install.
- [x] Implement reconnecting Native Messaging service worker and tab-scoped tool routing.
- [x] Implement visible-content snapshot, stable per-document element references, basic interactions, navigation, and active-tab screenshot.
- [x] Reject protected Chrome pages, unsupported origins, stale refs, invalid URLs, and arbitrary script content.

### Task 4: Document development and packaging lifecycle

**Files:**
- Create: `browser-extension/README.md`
- Modify: `README.md`
- Modify: `package.json`
- Create: `scripts/check-browser-extension.mjs`
- Modify: `docs/ruxex-product-direction-memo.md`

- [x] Add a deterministic extension ID consistency check using the extension public key and the Rust Host allowlist.
- [x] Document loading the unpacked extension, first-launch Host registration, and the executable's Host cleanup option.
- [x] Ensure the existing Tauri executable is used as the Host and no dev capabilities are added.
- [x] Remove or update the memo's prior assumption that the Chrome extension is a later optional phase.

### Task 5: Static verification and final review

- [x] Run frontend typecheck/lint and the repository build target that does not start a browser.
- [x] Review Rust code and platform guards without invoking browser tests or a live Tauri session.
- [x] Run `git diff --check` and inspect only task changes while preserving the pre-existing worktree changes.

Verification completed without starting or operating a browser: `make check`, `make build`, `pnpm check:browser-extension`, focused Vitest (32 tests), and `cargo check --locked --manifest-path src-tauri/Cargo.toml --bin ruxex-desktop` through a Makefile target. Cross-platform registration branches were source-reviewed; only the local Linux target was compiled.
