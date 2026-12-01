# Development Native Tools Design

## Intent

Make `make install` stage the development ArtifactRuntime without downloading and unpacking hundreds of Debian packages. Development keeps the bundled Node.js and pnpm dependency tree, while renderer wrappers resolve LibreOffice and Poppler from the developer's host when invoked. Release preparation continues to build and validate its immutable native runtime separately.

## Goals and constraints

- Preserve pnpm symlink targets in the staged development runtime.
- Keep the development runtime manifest and tree hashes so Tauri can install and update it normally.
- Keep release runtime inputs and validation unchanged.
- Allow `make install` to complete when host renderers are absent; renderer use must report a clear missing-tool error.
- Reuse the existing Node cache and avoid APT work in development mode.

## Approaches

- Bundle Debian packages for development: rejected because the extracted LibreOffice package assumes FHS installation paths and requires hundreds of packages.
- Use host-provided native renderers for development and keep a separate release runtime: selected because it fits the existing development/release split and keeps `make install` lightweight.
- Use a containerized LibreOffice runtime: rejected for this change because it adds a container-runtime dependency to local development.

## Implementation

Add a development mode to runtime preparation. It stages Node.js, the deployed pnpm modules, the artifact SDK, empty native asset directories, and executable wrappers that invoke host tools from `PATH` or explicit `RUXEX_HOST_*` overrides. Its manifest identifies this as a development host-tools runtime and hashes all staged files. The Makefile's `install` target selects this mode; release targets retain the default bundled-runtime path.

## Verification

Unit-test wrapper dispatch and missing-tool errors, development manifest integrity, and pnpm symlink preservation. Run `make install`, `make run` with temporary user state, `make package-test`, and `git diff --check`.
