import importlib.util
import hashlib
import io
import json
import os
import shutil
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("stage-ruxex-package.py")
SPEC = importlib.util.spec_from_file_location("stage_ruxex_package", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class StageRuxexPackageTest(unittest.TestCase):
    def test_windows_x64_uses_a_supported_target_triple(self) -> None:
        with (
            patch.object(MODULE.sys, "platform", "win32"),
            patch.object(MODULE.platform, "machine", return_value="AMD64"),
        ):
            self.assertEqual(MODULE.target_triple(), "x86_64-pc-windows-msvc")

    def test_browser_tool_assets_are_pinned_for_supported_targets(self) -> None:
        linux_assets = MODULE.browser_tool_assets_for_target("x86_64-unknown-linux-gnu")

        self.assertEqual(linux_assets["agent-browser"]["asset"], "agent-browser-linux-x64")
        self.assertEqual(
            linux_assets["moli"]["asset"], "moli-x86_64-unknown-linux-gnu.tar.gz"
        )
        self.assertEqual(
            set(MODULE.BROWSER_TOOL_ASSETS),
            {
                "x86_64-unknown-linux-gnu",
                "aarch64-unknown-linux-gnu",
                "x86_64-apple-darwin",
                "aarch64-apple-darwin",
                "x86_64-pc-windows-msvc",
            },
        )
        for tools in MODULE.BROWSER_TOOL_ASSETS.values():
            self.assertEqual(set(tools), {"agent-browser", "moli"})
            for asset in tools.values():
                self.assertEqual(len(asset["sha256"]), 64)
        with self.assertRaisesRegex(SystemExit, "unsupported browser tools target"):
            MODULE.browser_tool_assets_for_target("aarch64-pc-windows-msvc")

    def test_extracts_windows_moli_executable_from_pinned_archive(self) -> None:
        content = b"moli windows fixture"
        archive_content = io.BytesIO()
        with zipfile.ZipFile(archive_content, "w") as archive:
            archive.writestr("moli-x86_64-pc-windows-msvc/moli.exe", content)
        asset = {
            "asset": "moli-x86_64-pc-windows-msvc.zip",
            "binary": "moli.exe",
            "archive": "zip",
        }

        self.assertEqual(
            MODULE._extract_browser_binary(asset, archive_content.getvalue()), content
        )

    def test_stages_verified_agent_browser_and_moli_binaries(self) -> None:
        agent_bytes = b"agent browser fixture"
        moli_bytes = b"moli fixture"
        moli_tar = io.BytesIO()
        with tarfile.open(fileobj=moli_tar, mode="w:gz") as archive:
            info = tarfile.TarInfo("moli")
            info.size = len(moli_bytes)
            archive.addfile(info, io.BytesIO(moli_bytes))
        archive_bytes = moli_tar.getvalue()
        test_assets = {
            "x86_64-unknown-linux-gnu": {
                "agent-browser": {
                    "asset": "agent-browser-linux-x64",
                    "url": "https://example.invalid/agent-browser",
                    "sha256": hashlib.sha256(agent_bytes).hexdigest(),
                    "archive": None,
                    "binary": "agent-browser",
                },
                "moli": {
                    "asset": "moli-x86_64-unknown-linux-gnu.tar.gz",
                    "url": "https://example.invalid/moli",
                    "sha256": hashlib.sha256(archive_bytes).hexdigest(),
                    "archive": "tar.gz",
                    "binary": "moli",
                },
            }
        }

        class FakeResponse(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                self.close()

        def open_url(url, timeout=0):
            self.assertEqual(timeout, 60)
            return FakeResponse(agent_bytes if url.endswith("agent-browser") else archive_bytes)

        with patch.dict(MODULE.BROWSER_TOOL_ASSETS, test_assets, clear=True):
            binaries = MODULE.download_browser_tools(
                "x86_64-unknown-linux-gnu", opener=open_url
            )

        self.assertEqual(binaries, {"agent-browser": agent_bytes, "moli": moli_bytes})

    def test_rejects_browser_tool_checksum_mismatch(self) -> None:
        test_assets = {
            "x86_64-unknown-linux-gnu": {
                "agent-browser": {
                    "asset": "agent-browser-linux-x64",
                    "url": "https://example.invalid/agent-browser",
                    "sha256": "0" * 64,
                    "archive": None,
                    "binary": "agent-browser",
                },
                "moli": {
                    "asset": "moli-x86_64-unknown-linux-gnu.tar.gz",
                    "url": "https://example.invalid/moli",
                    "sha256": "0" * 64,
                    "archive": None,
                    "binary": "moli",
                },
            }
        }

        class FakeResponse(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                self.close()

        with patch.dict(MODULE.BROWSER_TOOL_ASSETS, test_assets, clear=True):
            with self.assertRaisesRegex(SystemExit, "SHA-256 mismatch"):
                MODULE.download_browser_tools(
                    "x86_64-unknown-linux-gnu",
                    opener=lambda *_args, **_kwargs: FakeResponse(b"untrusted"),
                )

    def test_unsupported_browser_target_does_not_replace_existing_package(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            paths = self._runtime_inputs(root)
            output = root / "package"
            output.mkdir()
            marker = output / "keep-me.txt"
            marker.write_text("existing package", encoding="utf-8")
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(output),
                    "--ruxex-bin",
                    str(paths["ruxex"]),
                    "--code-mode-host",
                    str(paths["ruxex-code-mode-host"]),
                    "--rg",
                    str(paths["rg"]),
                    "--artifact-tools",
                    str(paths["ruxex-artifacts"]),
                    "--node-runtime",
                    str(paths["node-runtime"]),
                    "--artifact-sdk",
                    str(paths["artifact-sdk"]),
                    "--artifact-runtime",
                    str(paths["artifact-runtime"]),
                    "--artifact-engine",
                    str(paths["artifact-engine"]),
                    "--bwrap",
                    str(paths["bwrap"]),
                    "--target",
                    "aarch64-pc-windows-msvc",
                ]
                with self.assertRaisesRegex(SystemExit, "unsupported browser tools target"):
                    MODULE.main()
            finally:
                MODULE.sys.argv = old_argv
            self.assertEqual(marker.read_text(encoding="utf-8"), "existing package")

    def setUp(self) -> None:
        direct_browser_tool_tests = {
            "test_browser_tool_assets_are_pinned_for_supported_targets",
            "test_stages_verified_agent_browser_and_moli_binaries",
            "test_rejects_browser_tool_checksum_mismatch",
            "test_unsupported_browser_target_does_not_replace_existing_package",
        }
        if self._testMethodName not in direct_browser_tool_tests:
            self.browser_tools_patcher = patch.object(
                MODULE, "download_browser_tools", self._download_test_browser_tools, create=True
            )
            self.browser_tools_patcher.start()
            self.addCleanup(self.browser_tools_patcher.stop)

    @staticmethod
    def _download_test_browser_tools(target: str) -> dict[str, bytes]:
        return {name: f"{name} fixture".encode() for name in ("agent-browser", "moli")}

    def test_artifact_runtime_rejects_a_bundled_python_tree(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            runtime = self._artifact_resources(Path(temporary))["artifact-runtime"]
            python = runtime / "python/bin/python3"
            python.parent.mkdir(parents=True, exist_ok=True)
            python.write_text("python runtime must not be bundled", encoding="utf-8")

            with self.assertRaisesRegex(SystemExit, "must not contain a Python runtime"):
                MODULE.validate_artifact_runtime(runtime, "x86_64-unknown-linux-gnu")

    def test_rejects_a_node_runtime_that_does_not_match_the_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            node = root / "bin/node"
            node.parent.mkdir(parents=True)
            node.write_text("#!/bin/sh\nprintf '%s\\n' 'v23.0.0'\n", encoding="utf-8")
            node.chmod(0o755)
            with self.assertRaisesRegex(SystemExit, "does not match runtime manifest"):
                MODULE.validate_node_runtime(root, "24.22.1")

    def _artifact_resources(self, root: Path) -> dict[str, Path]:
        resources = root / "artifact-resources"
        node = resources / "node"
        node_bin = node / "bin/node"
        node_bin.parent.mkdir(parents=True)
        node_bin.write_text("#!/bin/sh\nprintf '%s\\n' 'v24.22.1'\n", encoding="utf-8")
        node_bin.chmod(0o755)
        for package_name in ("docx", "pptxgenjs", "jszip", "sharp", "pdf-lib", "jsonpath-plus"):
            package_json = node / "node_modules" / package_name / "package.json"
            package_json.parent.mkdir(parents=True)
            package_json.write_text(
                '{"name": "' + package_name + '", "version": "test"}\n',
                encoding="utf-8",
            )

        sdk = resources / "sdk"
        (sdk / "src").mkdir(parents=True)
        (sdk / "src/loader.mjs").write_text("loader", encoding="utf-8")
        (sdk / "src/runner.mjs").write_text("runner", encoding="utf-8")

        engine = resources / "ruxex-artifacts-engine"
        engine.write_text("engine", encoding="utf-8")
        engine.chmod(0o755)

        artifact_runtime = resources / "artifact-runtime"
        for relative in (
            "native/libreoffice/program/soffice",
            "native/poppler/bin/pdftoppm",
            "native/poppler/bin/pdfinfo",
            "bin/override/soffice",
            "bin/override/pdftoppm",
            "bin/override/pdfinfo",
        ):
            path = artifact_runtime / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("runtime fixture", encoding="utf-8")
            path.chmod(0o755)
        licenses = artifact_runtime / "licenses/THIRD_PARTY_NOTICES.md"
        licenses.parent.mkdir(parents=True, exist_ok=True)
        licenses.write_text("test license notices\n", encoding="utf-8")
        (artifact_runtime / "runtime-manifest.json").write_text(
            json.dumps(
                {
                    "schemaVersion": 2,
                    "target": "x86_64-unknown-linux-gnu",
                    "nodeVersion": "24.22.1",
                    "native": {"libreofficeVersion": "test", "popplerVersion": "test"},
                    "nativeSource": {
                        "target": "x86_64-unknown-linux-gnu",
                        "libreofficeVersion": "test",
                        "popplerVersion": "test",
                    },
                    "inputs": {
                        "libreOfficeRuntimeSha256": MODULE.directory_sha256(artifact_runtime / "native/libreoffice"),
                        "popplerRuntimeSha256": MODULE.directory_sha256(artifact_runtime / "native/poppler"),
                        "overrideRuntimeSha256": MODULE.directory_sha256(artifact_runtime / "bin/override"),
                        "licenseRuntimeSha256": MODULE.directory_sha256(artifact_runtime / "licenses"),
                    },
                    "executables": {
                        "soffice": "native/libreoffice/program/soffice",
                        "pdfinfo": "native/poppler/bin/pdfinfo",
                        "pdftoppm": "native/poppler/bin/pdftoppm",
                    },
                    "licenseNotices": "licenses/THIRD_PARTY_NOTICES.md",
                },
                separators=(",", ":"),
            )
            + "\n",
            encoding="utf-8",
        )
        return {
            "node-runtime": node,
            "artifact-sdk": sdk,
            "artifact-engine": engine,
            "artifact-runtime": artifact_runtime,
        }

    def _runtime_inputs(self, root: Path) -> dict[str, Path]:
        inputs = root / "inputs"
        inputs.mkdir()
        paths = {}
        for name in ("ruxex", "ruxex-code-mode-host", "rg", "bwrap", "ruxex-artifacts"):
            path = inputs / name
            path.write_text(name, encoding="utf-8")
            path.chmod(0o755)
            paths[name] = path
        paths.update(self._artifact_resources(root))
        return paths

    def test_preserves_repository_ignore_file(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            inputs = root / "inputs"
            inputs.mkdir()
            for name in ("ruxex", "ruxex-code-mode-host", "rg", "bwrap", "ruxex-artifacts"):
                path = inputs / name
                path.write_text(name, encoding="utf-8")
                path.chmod(0o755)
            resources = self._artifact_resources(root)

            output = root / "package"
            output.mkdir()
            ignore_file = output / ".gitignore"
            ignore_file.write_text("*\n!.gitignore\n", encoding="utf-8")
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(output),
                    "--ruxex-bin",
                    str(inputs / "ruxex"),
                    "--code-mode-host",
                    str(inputs / "ruxex-code-mode-host"),
                    "--rg",
                    str(inputs / "rg"),
                    "--artifact-tools",
                    str(inputs / "ruxex-artifacts"),
                    "--node-runtime",
                    str(resources["node-runtime"]),
                    "--artifact-sdk",
                    str(resources["artifact-sdk"]),
                    "--artifact-runtime",
                    str(resources["artifact-runtime"]),
                    "--artifact-engine",
                    str(resources["artifact-engine"]),
                    "--bwrap",
                    str(inputs / "bwrap"),
                    "--version",
                    "0.1.0",
                    "--target",
                    "x86_64-unknown-linux-gnu",
                ]
                MODULE.main()
            finally:
                MODULE.sys.argv = old_argv

            self.assertEqual(ignore_file.read_text(encoding="utf-8"), "*\n!.gitignore\n")

    def test_discovers_runtime_tools_from_path(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            inputs = root / "inputs"
            inputs.mkdir()
            for name in ("ruxex", "ruxex-code-mode-host"):
                path = inputs / name
                path.write_text(name, encoding="utf-8")
                path.chmod(0o755)
            resources = self._artifact_resources(root)

            tools = root / "tools"
            tools.mkdir()
            for name in ("rg", "bwrap", "ruxex-artifacts"):
                path = tools / name
                path.write_text(name, encoding="utf-8")
                path.chmod(0o755)

            output = root / "package"
            old_argv = MODULE.sys.argv
            old_path = os.environ.get("PATH")
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(output),
                    "--ruxex-bin",
                    str(inputs / "ruxex"),
                    "--code-mode-host",
                    str(inputs / "ruxex-code-mode-host"),
                    "--node-runtime",
                    str(resources["node-runtime"]),
                    "--artifact-sdk",
                    str(resources["artifact-sdk"]),
                    "--artifact-runtime",
                    str(resources["artifact-runtime"]),
                    "--artifact-engine",
                    str(resources["artifact-engine"]),
                    "--version",
                    "0.1.0",
                    "--target",
                    "x86_64-unknown-linux-gnu",
                ]
                os.environ["PATH"] = str(tools)
                MODULE.main()
            finally:
                MODULE.sys.argv = old_argv
                if old_path is None:
                    os.environ.pop("PATH", None)
                else:
                    os.environ["PATH"] = old_path

            self.assertTrue((output / "ruxex-path/rg").is_file())
            self.assertTrue((output / "ruxex-path/ruxex-artifacts").is_file())
            self.assertTrue((output / "ruxex-resources/bwrap").is_file())

    def test_stages_layout_consumed_by_install_context(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            inputs = root / "inputs"
            inputs.mkdir()
            for name in ("ruxex", "ruxex-code-mode-host", "rg", "bwrap", "ruxex-artifacts"):
                path = inputs / name
                path.write_text(name, encoding="utf-8")
                path.chmod(0o755)
            resources = self._artifact_resources(root)

            output = root / "package"
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(output),
                    "--ruxex-bin",
                    str(inputs / "ruxex"),
                    "--code-mode-host",
                    str(inputs / "ruxex-code-mode-host"),
                    "--rg",
                    str(inputs / "rg"),
                    "--artifact-tools",
                    str(inputs / "ruxex-artifacts"),
                    "--node-runtime",
                    str(resources["node-runtime"]),
                    "--artifact-sdk",
                    str(resources["artifact-sdk"]),
                    "--artifact-runtime",
                    str(resources["artifact-runtime"]),
                    "--artifact-engine",
                    str(resources["artifact-engine"]),
                    "--bwrap",
                    str(inputs / "bwrap"),
                    "--version",
                    "0.1.0",
                    "--target",
                    "x86_64-unknown-linux-gnu",
                ]
                MODULE.main()
            finally:
                MODULE.sys.argv = old_argv

            staged_paths = {
                path.relative_to(output).as_posix() for path in output.rglob("*")
            }
            self.assertTrue(
                {
                    "bin",
                    "bin/ruxex",
                    "bin/ruxex-code-mode-host",
                    "ruxex-package.json",
                    "ruxex-path",
                    "ruxex-path/rg",
                    "ruxex-path/ruxex-artifacts",
                    "ruxex-path/ruxex-artifacts-engine",
                    "ruxex-path/agent-browser",
                    "ruxex-path/moli",
                    "ruxex-resources",
                    "ruxex-resources/bwrap",
                    "ruxex-resources/node",
                    "ruxex-resources/node/bin",
                    "ruxex-resources/node/bin/node",
                    "ruxex-resources/node/node_modules",
                    "ruxex-resources/node/node_modules/docx",
                    "ruxex-resources/node/node_modules/docx/package.json",
                    "ruxex-resources/node/node_modules/jsonpath-plus",
                    "ruxex-resources/node/node_modules/jsonpath-plus/package.json",
                    "ruxex-resources/node/node_modules/jszip",
                    "ruxex-resources/node/node_modules/jszip/package.json",
                    "ruxex-resources/node/node_modules/pdf-lib",
                    "ruxex-resources/node/node_modules/pdf-lib/package.json",
                    "ruxex-resources/node/node_modules/pptxgenjs",
                    "ruxex-resources/node/node_modules/pptxgenjs/package.json",
                    "ruxex-resources/node/node_modules/sharp",
                    "ruxex-resources/node/node_modules/sharp/package.json",
                    "ruxex-resources/native/libreoffice/program/soffice",
                    "ruxex-resources/native/poppler/bin/pdftoppm",
                    "ruxex-resources/native/poppler/bin/pdfinfo",
                    "ruxex-resources/bin/override/soffice",
                    "ruxex-resources/bin/override/pdftoppm",
                    "ruxex-resources/bin/override/pdfinfo",
                    "ruxex-resources/licenses/THIRD_PARTY_NOTICES.md",
                    "ruxex-resources/browser-tools-licenses/NOTICE.md",
                    "ruxex-resources/browser-tools-licenses/agent-browser/LICENSE",
                    "ruxex-resources/browser-tools-licenses/moli/LICENSE-APACHE",
                    "ruxex-resources/browser-tools-licenses/moli/LICENSE-MIT",
                    "ruxex-resources/browser-tools-licenses/moli/Chromium-BSD-3-Clause.txt",
                    "ruxex-resources/browser-tools-licenses/moli/Selenium-NOTICE.txt",
                    "ruxex-resources/runtime-manifest.json",
                    "ruxex-resources/ruxex-artifact-tool",
                    "ruxex-resources/ruxex-artifact-tool/src",
                    "ruxex-resources/ruxex-artifact-tool/src/loader.mjs",
                    "ruxex-resources/ruxex-artifact-tool/src/runner.mjs",
                    "ruxex-resources/vendored",
                    "ruxex-resources/vendored/skills",
                    "ruxex-resources/vendored/skills/RUNTIME.md",
                    "ruxex-resources/vendored/skills/agent-browser",
                    "ruxex-resources/vendored/skills/agent-browser/SKILL.md",
                    "ruxex-resources/vendored/skills/agent-browser/agents",
                    "ruxex-resources/vendored/skills/agent-browser/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/web-browsing",
                    "ruxex-resources/vendored/skills/web-browsing/SKILL.md",
                    "ruxex-resources/vendored/skills/web-browsing/agents",
                    "ruxex-resources/vendored/skills/web-browsing/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/web-browsing/observe.js",
                    "ruxex-resources/vendored/skills/documents",
                    "ruxex-resources/vendored/skills/documents/SKILL.md",
                    "ruxex-resources/vendored/skills/documents/agents",
                    "ruxex-resources/vendored/skills/documents/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/documents/assets/word-skill.svg",
                    "ruxex-resources/vendored/skills/documents/ruxex-artifacts",
                    "ruxex-resources/vendored/skills/documents/tasks",
                    "ruxex-resources/vendored/skills/documents/tasks/accessibility-audit.md",
                    "ruxex-resources/vendored/skills/documents/tasks/advanced-ooxml.md",
                    "ruxex-resources/vendored/skills/documents/tasks/create-edit.md",
                    "ruxex-resources/vendored/skills/documents/tasks/privacy.md",
                    "ruxex-resources/vendored/skills/documents/tasks/read-review.md",
                    "ruxex-resources/vendored/skills/pdf",
                    "ruxex-resources/vendored/skills/pdf/SKILL.md",
                    "ruxex-resources/vendored/skills/pdf/agents",
                    "ruxex-resources/vendored/skills/pdf/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/pdf/assets/pdf-skill.svg",
                    "ruxex-resources/vendored/skills/pdf/ruxex-artifacts",
                    "ruxex-resources/vendored/skills/presentations",
                    "ruxex-resources/vendored/skills/presentations/SKILL.md",
                    "ruxex-resources/vendored/skills/presentations/agents",
                    "ruxex-resources/vendored/skills/presentations/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/presentations/assets/presentation-skill.svg",
                    "ruxex-resources/vendored/skills/presentations/domain-guidance",
                    "ruxex-resources/vendored/skills/presentations/domain-guidance/finance.md",
                    "ruxex-resources/vendored/skills/presentations/references",
                    "ruxex-resources/vendored/skills/presentations/references/api-compatibility.md",
                    "ruxex-resources/vendored/skills/presentations/references/design-guidance.md",
                    "ruxex-resources/vendored/skills/presentations/references/finalization.md",
                    "ruxex-resources/vendored/skills/presentations/references/template-workflow.md",
                    "ruxex-resources/vendored/skills/presentations/ruxex-artifacts",
                    "ruxex-resources/vendored/skills/spreadsheets",
                    "ruxex-resources/vendored/skills/spreadsheets/SKILL.md",
                    "ruxex-resources/vendored/skills/spreadsheets/agents",
                    "ruxex-resources/vendored/skills/spreadsheets/agents/ruxex.yaml",
                    "ruxex-resources/vendored/skills/spreadsheets/assets/excel-skill.svg",
                    "ruxex-resources/vendored/skills/spreadsheets/domain_guidance",
                    "ruxex-resources/vendored/skills/spreadsheets/domain_guidance/financial_models.md",
                    "ruxex-resources/vendored/skills/spreadsheets/domain_guidance/healthcare.md",
                    "ruxex-resources/vendored/skills/spreadsheets/domain_guidance/marketing_advertising.md",
                    "ruxex-resources/vendored/skills/spreadsheets/domain_guidance/scientific_research.md",
                    "ruxex-resources/vendored/skills/spreadsheets/features",
                    "ruxex-resources/vendored/skills/spreadsheets/features/charts.md",
                    "ruxex-resources/vendored/skills/spreadsheets/references",
                    "ruxex-resources/vendored/skills/spreadsheets/references/read_only_qna.md",
                    "ruxex-resources/vendored/skills/spreadsheets/references/workbook_design.md",
                    "ruxex-resources/vendored/skills/spreadsheets/ruxex-artifacts",
                    "ruxex-resources/vendored/skills/spreadsheets/style_guidelines.md",
                    "ruxex-resources/vendored/skills/spreadsheets/workflows",
                    "ruxex-resources/vendored/skills/spreadsheets/workflows/create_workflows.md",
                    "ruxex-resources/vendored/skills/spreadsheets/workflows/edit_workflows.md",
                }.issubset(staged_paths),
            )
            staged_presentations = "ruxex-resources/vendored/skills/presentations"
            for relative in (
                "references/api-reference-map.md",
                "references/native-evidence.md",
                "references/rendering-review.md",
            ):
                self.assertIn(f"{staged_presentations}/{relative}", staged_paths)
            self.assertFalse(
                any(
                    path.startswith(f"{staged_presentations}/scripts/")
                    or (path.startswith(f"{staged_presentations}/") and path.endswith(".py"))
                    for path in staged_paths
                ),
                "the staged Presentations Skill must not contain Python helpers",
            )
            self.assertTrue(os.access(output / "bin/ruxex", os.X_OK))
            self.assertTrue(os.access(output / "ruxex-path/agent-browser", os.X_OK))
            self.assertTrue(os.access(output / "ruxex-path/moli", os.X_OK))
            self.assertFalse((output / "ruxex-resources/python").exists())
            MODULE.validate_package(output, "0.1.0", "x86_64-unknown-linux-gnu")
            runtime_manifest = json.loads(
                (output / "ruxex-resources/runtime-manifest.json").read_text(encoding="utf-8")
            )
            self.assertEqual(
                runtime_manifest["bundledInputs"]["nodeRuntimeSha256"],
                MODULE.directory_sha256(output / "ruxex-resources/node"),
            )
            self.assertEqual(
                runtime_manifest["bundledInputs"]["artifactSdkSha256"],
                MODULE.directory_sha256(output / "ruxex-resources/ruxex-artifact-tool"),
            )

    def test_rejects_a_node_runtime_without_document_dependencies(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            paths = self._runtime_inputs(root)
            (paths["node-runtime"] / "node_modules/docx/package.json").unlink()
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(root / "package"),
                    "--ruxex-bin",
                    str(paths["ruxex"]),
                    "--code-mode-host",
                    str(paths["ruxex-code-mode-host"]),
                    "--rg",
                    str(paths["rg"]),
                    "--artifact-tools",
                    str(paths["ruxex-artifacts"]),
                    "--node-runtime",
                    str(paths["node-runtime"]),
                    "--artifact-sdk",
                    str(paths["artifact-sdk"]),
                    "--artifact-runtime",
                    str(paths["artifact-runtime"]),
                    "--artifact-engine",
                    str(paths["artifact-engine"]),
                    "--bwrap",
                    str(paths["bwrap"]),
                ]
                with self.assertRaisesRegex(SystemExit, "missing .*docx"):
                    MODULE.main()
            finally:
                MODULE.sys.argv = old_argv

    def test_rejects_an_artifact_runtime_for_a_different_target(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            runtime = self._artifact_resources(Path(temporary))["artifact-runtime"]
            with self.assertRaisesRegex(SystemExit, "does not match"):
                MODULE.validate_artifact_runtime(runtime, "aarch64-apple-darwin")

    def test_rejects_legacy_python_runtime_manifest_fields(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            runtime = self._artifact_resources(Path(temporary))["artifact-runtime"]
            manifest_path = runtime / "runtime-manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["pythonVersion"] = "3.12.14"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            with self.assertRaisesRegex(SystemExit, "must not describe Python"):
                MODULE.validate_artifact_runtime(runtime, "x86_64-unknown-linux-gnu")

    def test_rejects_python_paths_in_runtime_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            runtime = self._artifact_resources(Path(temporary))["artifact-runtime"]
            manifest_path = runtime / "runtime-manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["executables"]["python"] = "python/bin/python3"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

            with self.assertRaisesRegex(SystemExit, "must not describe Python"):
                MODULE.validate_artifact_runtime(runtime, "x86_64-unknown-linux-gnu")

    def test_rejects_a_missing_runtime_binary(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            paths = self._runtime_inputs(root)
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    str(root / "package"),
                    "--ruxex-bin",
                    str(root / "inputs" / "missing-ruxex"),
                    "--code-mode-host",
                    str(paths["ruxex-code-mode-host"]),
                    "--rg",
                    str(paths["rg"]),
                    "--artifact-tools",
                    str(paths["ruxex-artifacts"]),
                    "--node-runtime",
                    str(paths["node-runtime"]),
                    "--artifact-sdk",
                    str(paths["artifact-sdk"]),
                    "--artifact-runtime",
                    str(paths["artifact-runtime"]),
                    "--artifact-engine",
                    str(paths["artifact-engine"]),
                    "--bwrap",
                    str(paths["bwrap"]),
                ]
                with self.assertRaisesRegex(SystemExit, "missing .*ruxex"):
                    MODULE.main()
            finally:
                MODULE.sys.argv = old_argv

    def test_rejects_a_manifest_that_does_not_match_the_staged_target(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for relative in (
                "bin/ruxex",
                "bin/ruxex-code-mode-host",
                "ruxex-path/rg",
                "ruxex-path/ruxex-artifacts",
                "ruxex-path/ruxex-artifacts-engine",
                "ruxex-path/agent-browser",
                "ruxex-path/moli",
                "ruxex-resources/bwrap",
                "ruxex-resources/node/bin/node",
                "ruxex-resources/node/node_modules/docx/package.json",
                "ruxex-resources/node/node_modules/pptxgenjs/package.json",
                "ruxex-resources/node/node_modules/jszip/package.json",
                "ruxex-resources/node/node_modules/sharp/package.json",
                "ruxex-resources/node/node_modules/pdf-lib/package.json",
                "ruxex-resources/node/node_modules/jsonpath-plus/package.json",
                "ruxex-resources/ruxex-artifact-tool/src/loader.mjs",
                "ruxex-resources/ruxex-artifact-tool/src/runner.mjs",
                *[
                    f"ruxex-resources/vendored/skills/{name}/{relative}"
                    for name in ("documents", "presentations", "spreadsheets", "pdf")
                    for relative in ("SKILL.md", "agents/ruxex.yaml", "ruxex-artifacts")
                ],
                *[
                    f"ruxex-resources/vendored/skills/{name}/{relative}"
                    for name in ("agent-browser", "web-browsing")
                    for relative in ("SKILL.md", "agents/ruxex.yaml")
                ],
                "ruxex-resources/vendored/skills/web-browsing/observe.js",
            ):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("tool", encoding="utf-8")
                path.chmod(0o755)
            runtime_skills = root / "ruxex-resources/vendored/skills/RUNTIME.md"
            runtime_skills.write_text("contract", encoding="utf-8")
            browser_licenses = root / "ruxex-resources/browser-tools-licenses"
            for relative in (
                "NOTICE.md",
                "agent-browser/LICENSE",
                "moli/LICENSE-APACHE",
                "moli/LICENSE-MIT",
                "moli/Chromium-BSD-3-Clause.txt",
                "moli/Selenium-NOTICE.txt",
            ):
                path = browser_licenses / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("license notice", encoding="utf-8")
            requirements_skill = root / "ruxex-resources/vendored/skills/requirements-planning"
            (requirements_skill / "agents").mkdir(parents=True)
            (requirements_skill / "SKILL.md").write_text("requirements", encoding="utf-8")
            (requirements_skill / "agents/ruxex.yaml").write_text("interface: {}\n", encoding="utf-8")
            runtime_assets = self._artifact_resources(root)
            runtime_fixture = runtime_assets["artifact-runtime"]
            for name in ("native", "bin", "licenses"):
                shutil.copytree(runtime_fixture / name, root / f"ruxex-resources/{name}", dirs_exist_ok=True)
            for name, source_key in (
                ("node", "node-runtime"),
                ("ruxex-artifact-tool", "artifact-sdk"),
            ):
                shutil.copytree(
                    runtime_assets[source_key],
                    root / f"ruxex-resources/{name}",
                    dirs_exist_ok=True,
                )
            staged_manifest = json.loads(
                (runtime_fixture / "runtime-manifest.json").read_text(encoding="utf-8")
            )
            staged_manifest["bundledInputs"] = {
                "nodeRuntimeSha256": MODULE.directory_sha256(root / "ruxex-resources/node"),
                "artifactSdkSha256": MODULE.directory_sha256(
                    root / "ruxex-resources/ruxex-artifact-tool"
                ),
            }
            shutil.copy2(
                runtime_fixture / "runtime-manifest.json",
                root / "ruxex-resources/runtime-manifest.json",
            )
            (root / "ruxex-resources/runtime-manifest.json").write_text(
                json.dumps(staged_manifest, separators=(",", ":")) + "\n",
                encoding="utf-8",
            )
            (root / "ruxex-package.json").write_text(
                '{"version":"wrong","target":"wrong","entrypoint":"bin/ruxex"}',
                encoding="utf-8",
            )

            with self.assertRaisesRegex(SystemExit, "unexpected staged Ruxex package manifest"):
                MODULE.validate_package(root, "0.1.0", "x86_64-unknown-linux-gnu")

    def test_rejects_a_package_without_the_artifact_helper(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for relative in (
                "bin/ruxex",
                "bin/ruxex-code-mode-host",
                "ruxex-path/rg",
                "ruxex-resources/bwrap",
            ):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("tool", encoding="utf-8")
                path.chmod(0o755)
            (root / "ruxex-package.json").write_text(
                '{"version":"0.1.0","target":"x86_64-unknown-linux-gnu","entrypoint":"bin/ruxex"}',
                encoding="utf-8",
            )

            with self.assertRaisesRegex(SystemExit, "missing ruxex-path/ruxex-artifacts"):
                MODULE.validate_package(root, "0.1.0", "x86_64-unknown-linux-gnu")

    def test_refuses_to_stage_into_the_filesystem_root(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            paths = self._runtime_inputs(root)
            old_argv = MODULE.sys.argv
            try:
                MODULE.sys.argv = [
                    str(SCRIPT),
                    "--output",
                    "/",
                    "--ruxex-bin",
                    str(paths["ruxex"]),
                    "--code-mode-host",
                    str(paths["ruxex-code-mode-host"]),
                    "--rg",
                    str(paths["rg"]),
                    "--artifact-tools",
                    str(paths["ruxex-artifacts"]),
                    "--node-runtime",
                    str(paths["node-runtime"]),
                    "--artifact-sdk",
                    str(paths["artifact-sdk"]),
                    "--artifact-runtime",
                    str(paths["artifact-runtime"]),
                    "--artifact-engine",
                    str(paths["artifact-engine"]),
                    "--bwrap",
                    str(paths["bwrap"]),
                ]
                with self.assertRaisesRegex(SystemExit, "filesystem root"):
                    MODULE.main()
            finally:
                MODULE.sys.argv = old_argv


if __name__ == "__main__":
    unittest.main()
