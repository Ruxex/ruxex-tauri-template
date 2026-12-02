# Ruxex Tauri Template

This repository is a customizable Tauri and React starting point for building
a Ruxex application. It provides the App Server bridge, typed protocol
helpers, React hooks, and a working reference UI while leaving the Tauri
builder, windows, commands, routes, and visual design in your control.

## What you customize

- Implement your model provider in the Rust application.
- Provide your product identity and brand settings through `DesktopConfig`.
- Replace the files under `src/` with your own React, Vue, Svelte, or other
  web UI.
- Add your own Tauri commands, windows, menus, permissions, and packaging.

The code under `src/app-server/` is intentionally headless apart from the
Tauri transport. It includes typed requests and responses, event handling,
thread and turn hooks, project hooks, provider queries, and approval state.
Use it as-is or adapt it to your own frontend architecture.

The TypeScript App Server protocol is checked into `src/protocol/generated/`
as the snapshot matching the pinned Ruxex v0.4.10 revision, so a clone does not
need a sibling Ruxex checkout for frontend typechecking.

## Inject branding, provider, and home name

Replace the template's `src-tauri/src/main.rs` with a small composition root.
The library-facing Rust entrypoints accept one typed configuration. The home
value is a directory name resolved below the current user's `~/`; it is not an
absolute path.

```rust
use std::sync::Arc;
use ruxex_desktop_lib::{
    DesktopConfig, ProviderInstructionDelivery, StaticProviderPromptPolicy,
};

fn desktop_config() -> DesktopConfig {
    DesktopConfig::builder(
        my_provider::provider_factory(),
        Arc::new(StaticProviderPromptPolicy(
            ProviderInstructionDelivery::DeveloperMessage,
        )),
    )
        .app_name("Acme")
        .assistant_name("Acme Assistant")
        .window_title("Acme Desktop")
        .product_slug("acme-desktop")
        .home_dir_name(".acme_desktop")
        .home_marker_file("acme-home.json")
        .build()
}

fn main() {
    let config = desktop_config();
    let is_app_server_daemon = std::env::args_os().any(|arg| {
        arg == ruxex::desktop::daemon::HOST_APP_SERVER_DAEMON_MODE_ARG
    });

    if is_app_server_daemon {
        ruxex_desktop_lib::run_host_app_server_daemon_with_config(config)
            .expect("provider daemon failed");
    } else {
        ruxex_desktop_lib::run_with_config(config);
    }
}
```

`desktop_config()` is intentionally called in both modes. The hidden daemon
is a separate process, so it must receive the same provider factory, branding,
and Home directory name as the Tauri process.

If only the provider is customized, the branding defaults can be kept:

```rust
use std::sync::Arc;

fn desktop_config() -> ruxex_desktop_lib::DesktopConfig {
    ruxex_desktop_lib::DesktopConfig::builder(
        my_provider::provider_factory(),
        Arc::new(ruxex_desktop_lib::StaticProviderPromptPolicy(
            ruxex_desktop_lib::ProviderInstructionDelivery::BaseInstructions,
        )),
    )
    .build()
}
```

Choose `DeveloperMessage` only when the configured provider adapter supports a
separate developer message. Use `BaseInstructions` when the adapter accepts
instructions only as a combined prompt.

When no customization is needed, `run()` uses the template's default Ruxex
configuration. Updating the `ruxex` Cargo dependency then keeps the provider
and runtime integration in the library boundary while this small composition
root remains stable.

## Workbench data boundary

The reference UI is a two-region workbench: projects and threads on the left,
and the conversation and composer in the center. Its activity cards use typed
App Server thread-item and event data, including messages, plans, reasoning,
commands, file changes, MCP calls, and agent collaboration.

Thread history, projects, goals, attachments, queued turns, approvals, model
selection, and runtime state are never invented or persisted by the frontend.
They are read from and changed through the App Server protocol. The only
client-local persistence is versioned presentation state such as theme,
density, and panel visibility, stored in browser/Tauri local storage under
`ruxex.ui-preferences`. Unknown future protocol items are shown as collapsed
activity details so the UI remains inspectable without guessing their meaning.

## Prerequisites

- Rust and Cargo from the Ruxex toolchain
- Node.js and pnpm
- `uv` 0.13.5 for the locked artifact Python test dependencies
- Tauri's platform prerequisites
- Python 3 for runtime-package staging tests

For the Linux Tauri E2E loop, also install or make available:

- `tauri-driver`
- the WebKitGTK WebDriver executable (`WebKitWebDriver`)
- `xvfb-run` for headless runs

The runner performs preflight checks and fails with the missing executable's
name. On a Wayland desktop it sets `GDK_BACKEND=x11` and uses the existing
XWayland display. The headless target uses a private Xvfb display instead.

The example Rust dependencies use the sibling Ruxex checkout at `../ruxex`,
including its provider-host sample. For a distributable application, replace
the Ruxex path dependency with the published release you intend to ship and
replace the `publish = false` provider-host sample with your own provider-host
crate (published or kept in your application workspace).

## Runtime package

The Tauri application bundles a platform-specific `ruxex-package` containing
the Ruxex executable, the code-mode host, ripgrep, the bundled
`ruxex-artifacts` launcher and engine, the Node.js/JS artifact runtime, and
the platform sandbox helper where applicable.
This template repository does not include or publish platform-specific
runtime binaries or Rusty V8 artifacts; staging is an explicit local or CI
input.

Stage those files with `scripts/stage-ruxex-package.py`, passing the paths to
the built Ruxex executable and code-mode host plus `rg` and, on Linux,
`bwrap`. Pass `--artifact-tools` when the helper is not discoverable on
`PATH`, and pass `--artifact-runtime` and `--artifact-engine` for the artifact
resources. The stage script places a launcher beside each
artifact Skill. The desktop syncs the shared runtime resources beside the
vendored Skill directories, so Skills invoke their launcher by absolute path.
The bundled Node runtime must contain the `docx` and `pptxgenjs`
packages as well as the Ruxex SDK. The helper can generate and validate local
XLSX, DOCX, PPTX, and PDF artifacts. PDF and preview inspection is handled by
the bundled Rust engine, while the JavaScript facade remains the agent-facing
API. The staged directory is intentionally ignored by Git.

Runtime staging also downloads and SHA-256 verifies the pinned AgentBrowser
v0.45.0 and Moli v1.1.28 release binaries. Supported targets are Linux GNU
x86_64/ARM64, macOS x86_64/ARM64, and Windows x86_64. Linux musl and Windows
ARM64 do not have binaries for both tools and are rejected. Their default Skills
are copied into the app-managed vendored Skills root. `browser-control` uses
AgentBrowser when a task needs the user's existing Chrome tabs or login session;
Chrome must be running with remote debugging available and may ask the user to
approve the first connection. Runtime setup downloads the AgentBrowser CLI but
does not install Chrome for Testing. The `web-browsing` Skill uses Moli's
managed browser without a separate Chrome install.
Upstream licenses and notices are bundled at
`ruxex-resources/browser-tools-licenses`. When the Desktop App Server starts,
the app prepends the packaged `ruxex-path` directory to its process `PATH` for
AgentBrowser. The app also places the Moli executable beside the `web-browsing`
Skill so it can invoke it by an absolute path derived from `SKILL.md`.
When updating either tool, bump its version and every target SHA-256 together in
`scripts/stage-ruxex-package.py`, then update the license snapshots and notice.

## App Server runtime mode

The Tauri application selects its local App Server mode from the
`RUXEX_APP_SERVER_MODE` environment variable at launch:

```sh
RUXEX_APP_SERVER_MODE=daemon pnpm tauri dev
RUXEX_APP_SERVER_MODE=inprocess pnpm tauri dev
```

The default is `daemon`, which keeps the managed App Server lifecycle controls
in Settings. `inprocess` embeds the App Server in the Tauri process; Settings
shows `InProcess mode` and hides the daemon PID, socket, and Start/Restart/Stop
controls. The mode is selected at startup and cannot be changed while the app
is running.

## Local provider-host development

The template's example build uses the sibling checkout at `../ruxex` for
the Ruxex and provider-host dependencies. It selects the dummy provider by
default. Set `RUXEX_PROVIDER=cloudflare` to use the existing Cloudflare
provider implementation from that checkout; credentials are still required
before making a model request.

For a local in-process launch with that provider, run:

```sh
make local-cloudflare-inprocess
```

This target only changes the local process configuration. It does not select a
remote or paid model by itself. Set `CLOUDFLARE_MODEL` to restrict the model
catalog to one model and force chat requests to use that model.

## Capability boundary

The reference application currently provides server-backed thread history,
projects, queue and goal controls, approval requests, image input, Markdown
and code/diff rendering, inline review startup, MCP status/reload, Skills,
Plugins, collaboration-mode inventory, and a typed local/remote App Server
connection UI.

### Plugin compatibility philosophy

Ruxex is provider-neutral and does not depend on OpenAI's registered Connected
Apps or Connector IDs. Its plugin target is the open, community-oriented
surface: Skills, standard MCP servers, MCP OAuth, hooks, scripts, local tools,
and marketplace metadata. A community plugin should be usable in Ruxex when it
uses those portable surfaces; provider-specific hosted App registrations are
intentionally outside the compatibility promise.

Desktop features use dedicated protocol and platform boundaries:

- Browser control is provided by two default Skills. `Browser Control` uses
  AgentBrowser when a task needs the user's existing Chrome tabs or login
  session. `WebBrowsing` uses Moli for ordinary web research, extraction, and
  interactions such as clicks and text input. Their binaries are pinned and
  verified during runtime package staging. Previously loaded unpacked Chrome
  extensions must be removed manually from `chrome://extensions`; Ruxex removes
  its obsolete Native Messaging host registration at startup.
- Native notifications cover completed turns, pending server requests, and
  disconnects, with permission, duplicate, and focused-window suppression.
  `ruxex://thread/<id>` and `ruxex://project/<id>` deep links are normalized
  before navigation.
- Schedules are persisted under the Desktop Ruxex home, support one-shot,
  daily, and weekly cadence, retain failed runs, and can start or resume a
  thread through the active local or remote App Server connection.
- Native Git worktree commands list, create, open, and remove worktrees with
  repository-root, branch, and dirty-removal checks. Dirty removal requires
  an explicit force action.

The local artifact workflow supports bundled previews for XLSX, DOCX,
PPTX, and PDF output. The viewer is bounded, paged, loss-aware, and does not
require an installed Office application, Python, or a cloud service. It can open the source
file and save a copy through an explicit OS destination chooser. Signed
Linux/macOS release artifacts remain outside this template's scope.

## Development

```sh
make install
make check-tests
make package-test
make rust-test
make build
make run
```

`make install` installs the locked frontend and Python test dependencies,
fetches the locked Rust dependencies for the Tauri app, downloads and assembles
the architecture-matched Node runtime under `target/dependencies/artifact-runtime`
and `target/development-artifact-runtime`. Node comes from the official Node.js
distribution and is SHA-256 checked. Debug app startup syncs the complete runtime tree beside
the vendored Skills. The same download process is used by `make release`, so
runtime paths and versions do not need to be supplied as environment
variables. Linux installer bundles require their platform package tools; macOS
bundling uses the system packaging tools. The setup also downloads the
sandbox-enabled Rusty V8 archive and bindings used by the bundled code-mode
host, and the verified platform builds of `agent-browser` and Moli under
`target/dependencies/browser-tools`. This stages AgentBrowser without
installing Chrome for Testing. Connect to the user's running Chrome for an
existing profile, or use Moli for ordinary browsing. Rusty V8 is used by the
separate code-mode host, not by the Tauri app's own Cargo dependency graph.
Native OS packages required by Tauri (such as WebKit/GTK on Linux)
must be installed through the platform's package manager. AgentBrowser tasks
that need an existing Chrome profile require a compatible Chrome/Chromium
instance; Moli remains available for ordinary browsing. The Windows Tauri app
install skips Rusty V8 because the separate code-mode host's
sandboxed V8 build does not publish a Windows artifact. The artifact runtime
downloader currently supports Linux GNU x86_64/ARM64 and macOS Intel/Apple
Silicon.

ブラウザ上でモックApp Serverに接続したUI全体を確認する場合は、次を実行します。

```sh
make mock-app-server
```

このモードでは `VITE_MOCK_APP_SERVER=1` が有効になり、Tauriのinvoke/eventブリッジと
基本的なApp Server応答がインメモリで置き換えられます。

The `Makefile` is the supported local verification entrypoint. `make
check-tests` runs the frontend type and lint checks plus the Vitest suite;
`make package-test` validates runtime-package staging; `make rust-test` runs
the Tauri bridge tests; `make verify` runs all checks and the frontend build;
and `make run` starts the Tauri development application.

The existing Tauri configuration expects the staged package at
`src-tauri/resources/ruxex-package` before creating a distributable build.
Use `make release` to build the pinned Ruxex code-mode host, download the
target-native artifact runtime, build the artifact helper binaries, stage the
runtime package, and create the Tauri release bundle in that order. The host
is built from the Ruxex revision already pinned by `src-tauri/Cargo.lock`, using
Ruxex's `just build` recipe and its Rusty V8 setup. It runs
`pnpm install --frozen-lockfile` first;
the artifact runtime then deploys the artifact tool's production dependency
graph, including transitive and platform-specific optional packages, into its
own `node_modules`.
The App Server is embedded in the Tauri executable, so a separate
Ruxex CLI executable is not required:

```sh
make release
```

`rg` and `ruxex-artifacts` are discovered or built by the release target; the
artifact engine is built by the target as well. Run the command on the platform
and architecture you intend to package. For macOS, the staged AgentBrowser and
Moli executables and the Tauri app bundle receive ad-hoc signatures. This
addresses their missing code signatures for local use, but does not identify a
publisher or notarize the app. Gatekeeper may require users to approve opening
the downloaded app, and other Mach-O tools in the runtime package are not
individually signed; this is not a complete public distribution signing flow.

## Tauri agent E2E

The repository provides an external WebDriver loop for the real Tauri binary:

```sh
make e2e-build
make e2e
make e2e-headless
```

`make e2e` drives the WebView through accessible roles and names, using a
temporary HOME and the local dummy provider. It does not log in, call a model
provider, or use the developer's Ruxex home. Failed tests keep screenshots and
page source under `artifacts/e2e/`.

For diagnostics and log forwarding, use the separate debug-only path:

```sh
make e2e-diagnostics
make e2e-diagnostics-headless
```

This path enables `tauri-plugin-wdio`, `browser.tauri.execute()`, and frontend
and backend log forwarding only in the E2E debug binary. The normal smoke
binary intentionally omits the frontend invoke instrumentation because the
WebKitGTK implementation can otherwise affect the App Server invoke flow.
The normal capability remains `default`; the E2E capability and global Tauri
API are selected only by `src-tauri/tauri.e2e.conf.json`.

WebDriver observes and operates the Tauri WebView. It does not automate GNOME,
other applications, OS file choosers, title bars, notifications, or global
shortcuts. Screenshots saved by the E2E hook are WebView screenshots, not
desktop-wide captures.

### DummyProvider UI fixture home

For repeatable UI design checks, run the single fixture target. It builds the
debug app once, recreates the persistent DummyProvider catalog, captures the
stable pages, captures the volatile event states, and captures the real
Marketplace states:

```sh
make ui-fixtures
```

The generated home is `.d/` and is intentionally not committed. The ordinary
baseline contains 19 threads: 17 active and 2 archived, across three rootless
projects with 2, 1, and 0 project threads. Re-running the command resets the
home before rebuilding both ordinary and large data, so the screenshots remain
deterministic.

The stable page pass captures every routed page, ordinary page-level data, and
reachable dialogs and menus in their real page context. The ordinary home has
17 active chats (14 unassigned and 3 project-assigned), 2 archived chats, and 3
projects. The Chats index captures both tabs, tab-scoped search, the global
sidebar-search handoff, and `Product planning` has 2 chats. The Automation and
MCP settings pages each receive one configured record before their populated
screenshots are captured.

The Projects page loads all project-list cursor pages and can sort by manual
position or recent activity. Project detail loads all active chats, with API
title search and sort choices. The project-list API does not provide search.

The large-data pass extends the same home through the visible UI and captures
77 active chats (16 unassigned and 61 project-assigned), 60 archived chats, 120
projects, 60 chats in `Product planning`, 12 schedules, and 12 configured MCP
servers. It captures the first and second archive pages, the top and bottom of
both Chats tabs, Projects, and project chats, and recent-activity sort views.
The persistent pass also captures dedicated chat pages for the Example
provider's plan, reasoning, Markdown, single-subagent, and parallel-subagent
scenarios.
The
volatile pass also captures pending requests inside Approval center and the
Activity page's Needs action view, along with pending user input, permissions,
streaming, queued message, and disconnect recovery. The marketplace and Git
diff review fixtures remain part of the same target. Screenshots are written
to ignored `artifacts/e2e/` run directories; the prepared homes remain
ignored.

### Real plugin marketplace fixture home

For Marketplace and plugin UI screenshots, the complete `make ui-fixtures`
target uses the real sibling checkout at `../../openai-plugins` relative to
this repository root:

```sh
make ui-fixtures
```

The WDIO fixture stores only that relative path in tracked source, resolves it
to an absolute path at runtime, and adds it through the normal Marketplace
settings UI. The generated home is `.m/` and is intentionally ignored. The
Marketplace checkout is not copied into this repository; plugin installation
is still performed by the App Server into the generated home, matching the
real application flow.

The run covers the empty Marketplace state, the real `openai-curated` list,
an uninstalled Notion detail page, and an installed Build Web Apps state. Its
screenshots are saved under the ignored `artifacts/e2e/` run directory:
`marketplace-empty.png`, `marketplace-list.png`,
`marketplace-notion-detail.png`, `marketplace-installed-list.png`, and
`marketplace-build-web-apps-detail.png`.

For an exploratory smoke test against a real provider and LLM, see
[Real provider smoke test](docs/real-provider-smoke-test.md). It uses the
persistent WDIO session and covers authentication, model discovery, streaming,
tool approval, denial, multi-turn history, and session continuity.

## License and provenance

Ruxex is derived from Codex and retains the applicable copyright, license,
third-party, and upstream notices. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
