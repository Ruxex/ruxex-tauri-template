# Shared local artifact runtime

This document defines the runtime layout and invocation contract for local
Ruxex artifact Skills. Skills use one versioned resource tree and do not install
dependencies while a task runs.

## Resource locations

The release package owns one `ruxex-resources/` directory:

| Path | Contents |
| --- | --- |
| `node/` | Bundled Node.js executable and locked `node_modules` for JavaScript artifact workflows. |
| `ruxex-artifact-tool/` | Shared Ruxex JavaScript API and module loader. |
| `licenses/` | Third-party notices and license texts for bundled runtime assets. |
| `runtime-manifest.json` | Runtime schema, target, Node version, and input hashes. |

The installed desktop package does not bundle CPython or Python packages. The
Python scripts under `scripts/` are development and test utilities, not part of
the installed artifact runtime.

During release staging, these resources live under the package's
`ruxex-resources/`. At installation, the desktop copies them once to
`vendored/skills/ruxex-resources/`, next to the installed Skill directories.
The shared contract is installed as `vendored/skills/RUNTIME.md`; a Skill
resolves it relative to its own directory as `../RUNTIME.md`.

## Invoking the runtime

- Run JavaScript builders with the Skill's sibling `ruxex-artifacts run`
  command. It uses the packaged Node.js executable, module tree, Ruxex API, and
  artifact engine.
- Use the bundled Rust artifact engine for Office and PDF rendering. Do not
  require system Office applications or host rendering commands.
- Local artifact Skills must use the JavaScript or Rust helper interfaces and
  must not require a Python interpreter or Python packages from the installed
  application.

## Release and installation rules

- Build each runtime tree for the same target as the release package. Staging
  rejects target mismatches and incomplete runtime manifests.
- Stage complete runtime directories as-is. Do not download or install
  dependencies from a Skill invocation, and do not use developer-machine
  package directories as release inputs.
- `scripts/prepare_artifact_runtime.py` downloads the pinned Node.js archive
  and verifies its SHA-256, deploys the locked npm packages, copies the local
  Ruxex SDK, gathers package notices, and assembles the runtime. Run it through
  `make install` for development or `make release` for a release package.
- The schema-versioned `runtime-manifest.json` records the target, Node
  version, and content hashes for Node, the shared artifact SDK, and licenses.
  Package staging validates these hashes, the target, and required files before
  creating a release package.
- Desktop sync compares the manifest and verifies the installed Node, SDK, and
  license tree hashes. An unchanged, intact runtime is not recopied on every
  app-server reconnect; a changed manifest or damaged/missing resource replaces
  the installed shared tree.
- Desktop installation copies the shared resources once beside all artifact
  Skills. It does not copy runtimes into each individual Skill directory.
- `make install` assembles the development runtime under
  `target/development-artifact-runtime/ruxex-resources`. A debug app started
  afterward syncs this tree beside its vendored Skills. Starting a debug app
  without a prepared runtime exposes Skill instructions only.
- Skills must declare their JavaScript and Rust runtime needs here and must not
  assume that an unlisted library exists.

This runtime contract is local and package-backed. It does not cover Google
Slides or a hosted artifact session.
