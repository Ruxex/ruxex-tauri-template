# Embedded Document Renderers Implementation Plan

> **For agentic workers:** Execute this plan inline in the current session. Keep existing unrelated workspace changes intact.

**Goal:** Remove LibreOffice and Poppler acquisition, packaging, validation, and documentation after Office and PDF previews moved to BetterOffice and Hayro.

**Architecture:** Artifact rendering remains inside `ruxex-artifacts-engine`. The shared ArtifactRuntime contains only Node.js, the JavaScript SDK, licenses, and Skill resources. Runtime schema 3 hashes those inputs without native renderer fields or executable wrappers.

**Tech Stack:** Rust, Python, JavaScript, Tauri, Make.

**Spec:** User request on 2026-12-01 to complete the BetterOffice and Hayro migration by removing LibreOffice and Poppler dependencies and acquisition paths.

## Global Constraints

- Preserve existing unrelated changes in Makefile, runtime scripts, host build, and documentation.
- Keep renderer dependencies pinned through Cargo.lock and avoid host PATH fallbacks.
- Keep Node.js and Artifact SDK cache verification and symlink-preserving copies.

## Review Focus

- Old runtime manifests must not be accepted as intact schema 3 runtimes; verify schema mismatch triggers replacement.
- Development installation must not inspect renderer executables from host PATH; verify no LibreOffice/Poppler lookup.
- Release assembly must succeed without native renderer input directories or version arguments.
- Tauri runtime sync must accept a renderer-free runtime and detect missing/tampered Node or SDK trees.
- Bundled-renderer integration must render DOCX, PPTX, XLSX, and PDF without native tools.

### Task 1: Runtime contract

**Files:** `scripts/stage-ruxex-package.py`, `scripts/test_stage_ruxex_package.py`, `src-tauri/src/desktop.rs`.

- [ ] Add failing schema 3 validation tests with only Node, SDK, and license inputs; assert renderer paths and native hashes are absent.
- [ ] Update package and desktop runtime validation to verify only schema 3 runtime inputs and remove renderer wrappers/native hashes.
- [ ] Run package validator and Tauri runtime-sync tests.

### Task 2: Runtime acquisition and assembly

**Files:** `scripts/prepare_artifact_runtime.py`, `scripts/build_artifact_runtime.py`, their tests, `Makefile`.

- [ ] Add failing tests proving development and release preparation do not call APT, Homebrew, `soffice`, `pdfinfo`, or `pdftoppm`.
- [ ] Remove native-renderer discovery/download/extraction, wrapper generation, version arguments, and cache fields; stage only Node, SDK, and licenses.
- [ ] Run runtime builder/preparer unit tests and verify cache reuse.

### Task 3: CI, docs, and end-to-end checks

**Files:** `scripts/ci_test_bundled_artifact_runtime.py`, obsolete native-runtime CI/tests, README and Skill runtime docs.

- [ ] Update packaged-runtime checks to validate embedded renderers with no native tools available.
- [ ] Remove obsolete LibreOffice/Poppler acquisition and test contracts.
- [ ] Update install/release instructions and shared runtime contract.
- [ ] Run `make install`, runtime/package tests, renderer tests, `make release`, `make check`, `make fmt-check`, and `git diff --check`.
