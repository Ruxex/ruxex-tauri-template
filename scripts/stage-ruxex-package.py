#!/usr/bin/env python3
"""Stage the complete local Ruxex runtime package consumed by the daemon."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath


AGENT_BROWSER_VERSION = "0.45.0"
MOLI_VERSION = "1.1.28"


def _browser_asset(
    project: str, version: str, asset: str, digest: str, **options: str
) -> dict[str, str]:
    return {
        "asset": asset,
        "url": f"https://github.com/{project}/releases/download/v{version}/{asset}",
        "sha256": digest,
        **options,
    }


BROWSER_TOOL_ASSETS = {
    "x86_64-unknown-linux-gnu": {
        "agent-browser": _browser_asset(
            "vercel-labs/agent-browser", AGENT_BROWSER_VERSION,
            "agent-browser-linux-x64", "5eff2baaabb337ec728e4571ccfb228ad1fb6babce529fcaf7a6062fcdec6087",
            binary="agent-browser",
        ),
        "moli": _browser_asset(
            "lexmount/moli", MOLI_VERSION, "moli-x86_64-unknown-linux-gnu.tar.gz",
            "a0d985a1066ec2fd4c456344b867675d9ed68acdf8ccab4001e0a4e9faf672c1",
            archive="tar.gz", binary="moli",
        ),
    },
    "aarch64-unknown-linux-gnu": {
        "agent-browser": _browser_asset(
            "vercel-labs/agent-browser", AGENT_BROWSER_VERSION,
            "agent-browser-linux-arm64", "dcdab91ae7ce8ee3bd6a189e3e5ce41b8f713e4b07c25cb18506b984960cd224",
            binary="agent-browser",
        ),
        "moli": _browser_asset(
            "lexmount/moli", MOLI_VERSION, "moli-aarch64-unknown-linux-gnu.tar.gz",
            "c2da93301e31851d11c7261e2aed722b63611ea7896ae6838121d112e4228e54",
            archive="tar.gz", binary="moli",
        ),
    },
    "x86_64-apple-darwin": {
        "agent-browser": _browser_asset(
            "vercel-labs/agent-browser", AGENT_BROWSER_VERSION,
            "agent-browser-darwin-x64", "4696167af4c90394c1cd1da78d461f39bd074d3e0d686ac57cf67b29e28b2171",
            binary="agent-browser",
        ),
        "moli": _browser_asset(
            "lexmount/moli", MOLI_VERSION, "moli-x86_64-apple-darwin.tar.gz",
            "3a9093ac8c565b65473a325c21a561ca695f2b18fa4cda280358faa486cb9a8b",
            archive="tar.gz", binary="moli",
        ),
    },
    "aarch64-apple-darwin": {
        "agent-browser": _browser_asset(
            "vercel-labs/agent-browser", AGENT_BROWSER_VERSION,
            "agent-browser-darwin-arm64", "bdd665cddefcc61488e0ffe383d7aee33d47b7a6b5b36dc75ae10d1e827826f7",
            binary="agent-browser",
        ),
        "moli": _browser_asset(
            "lexmount/moli", MOLI_VERSION, "moli-aarch64-apple-darwin.tar.gz",
            "0e01bc41b797316ba19c4f1b1cbb792f49e7ae03b2e58776f40edb0e62a65fdd",
            archive="tar.gz", binary="moli",
        ),
    },
    "x86_64-pc-windows-msvc": {
        "agent-browser": _browser_asset(
            "vercel-labs/agent-browser", AGENT_BROWSER_VERSION,
            "agent-browser-win32-x64.exe", "191a4a04bed6fbecc0260eb0fe73f1ab3779a9595bb74e414606b4f57a0ff120",
            binary="agent-browser.exe",
        ),
        "moli": _browser_asset(
            "lexmount/moli", MOLI_VERSION, "moli-x86_64-pc-windows-msvc.zip",
            "25d551c81edb9765035bb0db399eff3b6955ea2b05a845bba55599897db7e810",
            archive="zip", binary="moli.exe",
        ),
    },
}


def browser_tool_assets_for_target(target: str) -> dict[str, dict[str, str]]:
    try:
        return BROWSER_TOOL_ASSETS[target]
    except KeyError as error:
        raise SystemExit(f"unsupported browser tools target: {target}") from error


def _fetch_verified_asset(
    asset: dict[str, str], opener=urllib.request.urlopen
) -> bytes:
    try:
        with opener(asset["url"], timeout=60) as response:
            content = response.read()
    except (OSError, urllib.error.URLError) as error:
        raise SystemExit(f"failed to download {asset['asset']}: {error}") from error
    actual = hashlib.sha256(content).hexdigest()
    if actual != asset["sha256"]:
        raise SystemExit(f"{asset['asset']} SHA-256 mismatch: expected {asset['sha256']}, got {actual}")
    return content


def _extract_browser_binary(asset: dict[str, str], content: bytes) -> bytes:
    archive_kind = asset.get("archive")
    if archive_kind is None:
        return content
    try:
        if archive_kind == "tar.gz":
            with tarfile.open(fileobj=io.BytesIO(content), mode="r:gz") as archive:
                matches = [
                    member for member in archive.getmembers()
                    if member.isfile() and PurePosixPath(member.name).name == asset["binary"]
                ]
                if len(matches) != 1:
                    raise SystemExit(f"{asset['asset']} must contain one {asset['binary']} binary")
                binary = archive.extractfile(matches[0])
                if binary is None:
                    raise SystemExit(f"failed to read {asset['binary']} from {asset['asset']}")
                return binary.read()
        if archive_kind == "zip":
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                matches = [
                    name for name in archive.namelist()
                    if not name.endswith("/")
                    and PurePosixPath(name).name == asset["binary"]
                ]
                if len(matches) != 1:
                    raise SystemExit(f"{asset['asset']} must contain one {asset['binary']} binary")
                return archive.read(matches[0])
    except (tarfile.TarError, zipfile.BadZipFile, OSError) as error:
        raise SystemExit(f"failed to extract {asset['binary']} from {asset['asset']}: {error}") from error
    raise SystemExit(f"unsupported browser tool archive type: {archive_kind}")


def download_browser_tools(target: str, *, opener=urllib.request.urlopen) -> dict[str, bytes]:
    assets = browser_tool_assets_for_target(target)
    return {
        name: _extract_browser_binary(asset, _fetch_verified_asset(asset, opener))
        for name, asset in assets.items()
    }


def target_triple() -> str:
    machine = platform.machine()
    arch = {"AMD64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}.get(
        machine, machine
    )
    if sys.platform == "darwin":
        return f"{arch}-apple-darwin"
    if sys.platform == "linux":
        libc = platform.libc_ver()[0]
        suffix = "unknown-linux-musl" if libc == "musl" else "unknown-linux-gnu"
        return f"{arch}-{suffix}"
    if sys.platform == "win32" and arch == "x86_64":
        return "x86_64-pc-windows-msvc"
    raise SystemExit(f"unsupported desktop runtime platform: {sys.platform}/{machine}")


def require_file(path: Path, label: str) -> Path:
    if not path.is_file():
        raise SystemExit(f"missing {label}: {path}")
    return path


def copy_executable(source: Path, destination: Path) -> None:
    require_file(source, destination.as_posix())
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    destination.chmod(destination.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def copy_directory(
    source: Path, destination: Path, *, preserve_symlinks: bool = False
) -> None:
    if not source.is_dir():
        raise SystemExit(f"missing directory: {source}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(source, destination, symlinks=preserve_symlinks)


def directory_sha256(root: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(
        (item for item in root.rglob("*") if item.is_file() or item.is_symlink()),
        key=lambda item: item.relative_to(root).as_posix(),
    ):
        digest.update(path.relative_to(root).as_posix().encode("utf-8"))
        digest.update(b"\0")
        mode = path.lstat().st_mode
        digest.update(stat.S_IMODE(mode).to_bytes(2, "big"))
        if path.is_symlink():
            digest.update(b"symlink\0")
            digest.update(os.readlink(path).encode("utf-8"))
            digest.update(b"\0")
            continue
        file_digest = hashlib.sha256()
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                file_digest.update(chunk)
        digest.update(file_digest.digest())
        digest.update(b"\0")
    return digest.hexdigest()


def validate_tree_hash(root: Path, expected: object, label: str) -> None:
    if not isinstance(expected, str) or len(expected) != 64:
        raise SystemExit(f"artifact runtime manifest is missing {label} SHA-256")
    actual = directory_sha256(root)
    if actual != expected:
        raise SystemExit(f"artifact runtime {label} hash does not match its manifest")


def validate_artifact_runtime(
    root: Path, target: str, *, require_bundled_inputs: bool = False
) -> None:
    if (root / "python").exists():
        raise SystemExit("artifact runtime must not contain a Python runtime")
    required_files = (
        "bin/override/soffice",
        "bin/override/pdftoppm",
        "bin/override/pdfinfo",
        "licenses/THIRD_PARTY_NOTICES.md",
        "runtime-manifest.json",
    )
    for relative in required_files:
        path = root / relative
        if not path.is_file():
            raise SystemExit(f"artifact runtime is missing {relative}")
    try:
        manifest = json.loads((root / "runtime-manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SystemExit(f"invalid artifact runtime manifest: {error}") from error
    if not isinstance(manifest, dict) or manifest.get("schemaVersion") != 2:
        raise SystemExit("artifact runtime manifest has an unsupported schema")
    if any(key in manifest for key in ("pythonVersion", "pythonPackages", "uvVersion")):
        raise SystemExit("artifact runtime manifest must not describe Python")
    manifest_executables = manifest.get("executables")
    manifest_inputs = manifest.get("inputs")
    if (
        isinstance(manifest_executables, dict) and "python" in manifest_executables
    ) or (
        isinstance(manifest_inputs, dict)
        and any(key.startswith("python") for key in manifest_inputs)
    ):
        raise SystemExit("artifact runtime manifest must not describe Python")
    if manifest.get("target") != target:
        raise SystemExit(
            f"artifact runtime target {manifest.get('target')!r} does not match {target!r}"
        )
    for key in ("nodeVersion",):
        if not isinstance(manifest.get(key), str) or not manifest[key].strip():
            raise SystemExit(f"artifact runtime manifest is missing {key}")
    native = manifest.get("native")
    if not isinstance(native, dict) or any(
        not isinstance(native.get(key), str) or not native[key].strip()
        for key in ("libreofficeVersion", "popplerVersion")
    ):
        raise SystemExit("artifact runtime manifest is missing native tool versions")
    native_source = manifest.get("nativeSource")
    if not isinstance(native_source, dict) or any(
        native_source.get(key) != value
        for key, value in (
            ("target", target),
            ("libreofficeVersion", native["libreofficeVersion"]),
            ("popplerVersion", native["popplerVersion"]),
        )
    ):
        raise SystemExit("artifact runtime source manifest does not match the assembled runtime")
    executables = manifest.get("executables")
    expected_executables = {
        "soffice": None,
        "pdfinfo": None,
        "pdftoppm": None,
    }
    if not isinstance(executables, dict) or any(
        not isinstance(executables.get(name), str)
        or (relative is not None and executables[name] != relative)
        or (relative is None and not executables[name].startswith("native/"))
        for name, relative in expected_executables.items()
    ):
        raise SystemExit("artifact runtime manifest has unexpected executable paths")
    for name, relative in executables.items():
        if name not in expected_executables:
            continue
        executable_path = Path(relative)
        if executable_path.is_absolute() or ".." in executable_path.parts:
            raise SystemExit(f"artifact runtime executable path escapes the bundle: {relative}")
        executable = root / executable_path
        if not executable.is_file() or not executable.stat().st_mode & stat.S_IXUSR:
            raise SystemExit(f"artifact runtime executable is missing or not executable: {relative}")
    if manifest.get("licenseNotices") != "licenses/THIRD_PARTY_NOTICES.md":
        raise SystemExit("artifact runtime manifest is missing its third-party notice path")
    inputs = manifest.get("inputs")
    if not isinstance(inputs, dict):
        raise SystemExit("artifact runtime manifest is missing input hashes")
    for key, relative, label in (
        ("libreOfficeRuntimeSha256", "native/libreoffice", "LibreOffice runtime"),
        ("popplerRuntimeSha256", "native/poppler", "Poppler runtime"),
        ("overrideRuntimeSha256", "bin/override", "native tool wrappers"),
        ("licenseRuntimeSha256", "licenses", "runtime licenses"),
    ):
        validate_tree_hash(root / relative, inputs.get(key), label)
    if require_bundled_inputs:
        bundled_inputs = manifest.get("bundledInputs")
        if not isinstance(bundled_inputs, dict):
            raise SystemExit("artifact runtime manifest is missing bundled input hashes")
        for key, relative, label in (
            ("nodeRuntimeSha256", "node", "Node.js runtime"),
            ("artifactSdkSha256", "ruxex-artifact-tool", "artifact SDK"),
        ):
            validate_tree_hash(root / relative, bundled_inputs.get(key), label)


def validate_node_runtime(root: Path, expected_version: str) -> None:
    node = root / "bin/node"
    if not node.is_file() or not node.stat().st_mode & stat.S_IXUSR:
        raise SystemExit(f"bundled Node.js executable is missing or not executable: {node}")
    try:
        result = subprocess.run([str(node), "--version"], capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"bundled Node.js executable could not be verified: {error}") from error
    if result.stdout.strip().removeprefix("v") != expected_version:
        raise SystemExit(
            f"bundled Node.js version {result.stdout.strip()!r} does not match runtime manifest {expected_version!r}"
        )


def validate_package(
    root: Path, version: str, target: str, desktop_host: bool = False
) -> None:
    browser_tool_binaries = browser_tool_assets_for_target(target)
    required = [
        "ruxex-package.json",
        "bin/ruxex-code-mode-host",
        "ruxex-path/rg",
        "ruxex-path/ruxex-artifacts",
        "ruxex-path/ruxex-artifacts-engine",
        *[
            f"ruxex-path/{asset['binary']}"
            for asset in browser_tool_binaries.values()
        ],
        "ruxex-resources/node/bin/node",
        "ruxex-resources/bin/override/soffice",
        "ruxex-resources/bin/override/pdftoppm",
        "ruxex-resources/bin/override/pdfinfo",
        "ruxex-resources/node/node_modules/docx/package.json",
        "ruxex-resources/node/node_modules/pptxgenjs/package.json",
        "ruxex-resources/node/node_modules/jszip/package.json",
        "ruxex-resources/node/node_modules/sharp/package.json",
        "ruxex-resources/node/node_modules/pdf-lib/package.json",
        "ruxex-resources/node/node_modules/jsonpath-plus/package.json",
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
        "ruxex-resources/vendored/skills/RUNTIME.md",
        "ruxex-resources/vendored/skills/requirements-planning/SKILL.md",
        "ruxex-resources/vendored/skills/requirements-planning/agents/ruxex.yaml",
        *[
            f"ruxex-resources/vendored/skills/{name}/{relative}"
            for name in ("agent-browser", "web-browsing")
            for relative in ("SKILL.md", "agents/ruxex.yaml")
        ],
        "ruxex-resources/vendored/skills/web-browsing/observe.js",
        "ruxex-resources/ruxex-artifact-tool/src/loader.mjs",
        "ruxex-resources/ruxex-artifact-tool/src/runner.mjs",
        *[
            f"ruxex-resources/vendored/skills/{name}/{relative}"
            for name in ("documents", "presentations", "spreadsheets", "pdf")
            for relative in ("SKILL.md", "agents/ruxex.yaml", "ruxex-artifacts")
        ],
    ]
    if not desktop_host:
        required.append("bin/ruxex")
    if sys.platform == "linux":
        required.append("ruxex-resources/bwrap")
    executable_files = {
        "bin/ruxex",
        "bin/ruxex-code-mode-host",
        "ruxex-path/rg",
        "ruxex-path/ruxex-artifacts",
        "ruxex-path/ruxex-artifacts-engine",
        *[
            f"ruxex-path/{asset['binary']}"
            for asset in browser_tool_binaries.values()
        ],
        "ruxex-resources/node/bin/node",
        "ruxex-resources/bin/override/soffice",
        "ruxex-resources/bin/override/pdftoppm",
        "ruxex-resources/bin/override/pdfinfo",
        *[
            f"ruxex-resources/vendored/skills/{name}/ruxex-artifacts"
            for name in ("documents", "presentations", "spreadsheets", "pdf")
        ],
    }
    for relative in required:
        path = root / relative
        if not path.is_file():
            raise SystemExit(f"staged Ruxex package is missing {relative}")
        if relative in executable_files and not path.stat().st_mode & stat.S_IXUSR:
            raise SystemExit(f"staged Ruxex package file is not executable: {relative}")

    validate_artifact_runtime(
        root / "ruxex-resources", target, require_bundled_inputs=True
    )

    manifest = json.loads((root / "ruxex-package.json").read_text(encoding="utf-8"))
    entrypoint = "desktop-host" if desktop_host else "bin/ruxex"
    if manifest != {"version": version, "target": target, "entrypoint": entrypoint}:
        raise SystemExit(f"unexpected staged Ruxex package manifest: {manifest!r}")


def discover_tool(name: str) -> Path | None:
    path = shutil.which(name)
    return Path(path) if path is not None else None


def sign_release_browser_tools(output: Path, target: str) -> None:
    if not target.endswith("-apple-darwin"):
        return
    if sys.platform != "darwin":
        raise SystemExit("macOS browser tools must be signed on macOS")
    for name in ("agent-browser", "moli"):
        binary = browser_tool_assets_for_target(target)[name]["binary"]
        path = output / "ruxex-path" / binary
        try:
            subprocess.run(
                ["codesign", "--force", "--sign", "-", str(path)],
                check=True,
            )
        except subprocess.CalledProcessError as error:
            raise SystemExit(f"failed to sign bundled {name}: {error}") from error
        except OSError as error:
            raise SystemExit(f"failed to prepare bundled {name} signature: {error}") from error


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--download-browser-tools",
        action="store_true",
        help="download verified browser tool binaries without staging a runtime package",
    )
    parser.add_argument("--output", type=Path)
    parser.add_argument("--ruxex-bin", type=Path)
    parser.add_argument(
        "--desktop-host",
        action="store_true",
        help="stage resources for a desktop host that embeds the Ruxex runtime",
    )
    parser.add_argument("--code-mode-host", type=Path)
    parser.add_argument("--rg", type=Path, default=discover_tool("rg"))
    parser.add_argument("--artifact-tools", type=Path, default=discover_tool("ruxex-artifacts"))
    parser.add_argument("--node-runtime", type=Path)
    parser.add_argument("--artifact-sdk", type=Path)
    parser.add_argument("--artifact-runtime", type=Path)
    parser.add_argument("--artifact-engine", type=Path)
    parser.add_argument("--bwrap", type=Path, default=discover_tool("bwrap"))
    parser.add_argument("--version", default="0.1.0")
    parser.add_argument("--target", default=target_triple())
    args = parser.parse_args()

    if args.output is None:
        parser.error("--output is required")

    if args.download_browser_tools:
        output = args.output.resolve()
        if output == Path(output.anchor):
            raise SystemExit("refusing to download browser tools into the filesystem root")
        output.mkdir(parents=True, exist_ok=True)
        assets = browser_tool_assets_for_target(args.target)
        for name, content in download_browser_tools(args.target).items():
            destination = output / assets[name]["binary"]
            destination.write_bytes(content)
            destination.chmod(
                destination.stat().st_mode
                | stat.S_IXUSR
                | stat.S_IXGRP
                | stat.S_IXOTH
            )
        agent_browser = (output / assets["agent-browser"]["binary"]).resolve()
        if args.target == "aarch64-unknown-linux-gnu":
            print(
                "Skipping Chrome for Testing: agent-browser does not support "
                "Linux ARM64 Chrome downloads."
            )
        else:
            try:
                if sys.platform == "darwin" and args.target.endswith("-apple-darwin"):
                    subprocess.run(
                        ["codesign", "--force", "--sign", "-", str(agent_browser)],
                        check=True,
                    )
                subprocess.run(
                    [str(agent_browser), "install"],
                    check=True,
                )
            except subprocess.CalledProcessError as error:
                action = "sign or install Chrome for Testing"
                raise SystemExit(f"failed to {action}: {error}") from error
            except OSError as error:
                raise SystemExit(f"failed to prepare AgentBrowser: {error}") from error
        print(output)
        return

    for option in (
        "code-mode-host",
        "node-runtime",
        "artifact-sdk",
        "artifact-runtime",
        "artifact-engine",
    ):
        if getattr(args, option.replace("-", "_")) is None:
            parser.error(f"--{option} is required when staging a runtime package")

    if not args.desktop_host and args.ruxex_bin is None:
        raise SystemExit("missing --ruxex-bin (or use --desktop-host)")
    if args.desktop_host and args.ruxex_bin is not None:
        raise SystemExit("--ruxex-bin cannot be combined with --desktop-host")
    if args.rg is None:
        raise SystemExit("missing rg: install ripgrep or pass --rg")
    if args.artifact_tools is None:
        raise SystemExit("missing ruxex-artifacts: build it or pass --artifact-tools")
    if sys.platform == "linux" and args.bwrap is None:
        raise SystemExit("missing bwrap: install bubblewrap or pass --bwrap")
    browser_tool_binaries = download_browser_tools(args.target)
    output = args.output.resolve()
    if output == Path(output.anchor):
        raise SystemExit("refusing to stage into the filesystem root")
    ignore_contents = None
    ignore_file = output / ".gitignore"
    if ignore_file.is_file():
        ignore_contents = ignore_file.read_text(encoding="utf-8")
    if output.exists():
        shutil.rmtree(output)
    if ignore_contents is not None:
        output.mkdir(parents=True)
        ignore_file.write_text(ignore_contents, encoding="utf-8")
    (output / "ruxex-path").mkdir(parents=True)
    (output / "ruxex-resources").mkdir(parents=True)

    if args.ruxex_bin is not None:
        copy_executable(args.ruxex_bin, output / "bin/ruxex")
    copy_executable(args.code_mode_host, output / "bin/ruxex-code-mode-host")
    copy_executable(args.rg, output / "ruxex-path/rg")
    copy_executable(args.artifact_tools, output / "ruxex-path/ruxex-artifacts")
    copy_executable(args.artifact_engine, output / "ruxex-path/ruxex-artifacts-engine")
    browser_assets = browser_tool_assets_for_target(args.target)
    for name, content in browser_tool_binaries.items():
        destination = output / "ruxex-path" / browser_assets[name]["binary"]
        destination.write_bytes(content)
        destination.chmod(destination.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    sign_release_browser_tools(output, args.target)
    validate_artifact_runtime(args.artifact_runtime, args.target)
    runtime_manifest = json.loads(
        (args.artifact_runtime / "runtime-manifest.json").read_text(encoding="utf-8")
    )
    validate_node_runtime(args.node_runtime, runtime_manifest["nodeVersion"])
    copy_directory(
        args.node_runtime,
        output / "ruxex-resources/node",
        preserve_symlinks=True,
    )
    copy_directory(args.artifact_sdk, output / "ruxex-resources/ruxex-artifact-tool")
    for name in ("native", "bin", "licenses"):
        copy_directory(args.artifact_runtime / name, output / f"ruxex-resources/{name}")
    browser_tool_licenses = Path(__file__).resolve().parents[1] / "plugins/ruxex-browser/licenses"
    copy_directory(browser_tool_licenses, output / "ruxex-resources/browser-tools-licenses")
    shutil.copy2(
        args.artifact_runtime / "runtime-manifest.json",
        output / "ruxex-resources/runtime-manifest.json",
    )
    runtime_manifest_path = output / "ruxex-resources/runtime-manifest.json"
    runtime_manifest = json.loads(runtime_manifest_path.read_text(encoding="utf-8"))
    runtime_manifest["bundledInputs"] = {
        "nodeRuntimeSha256": directory_sha256(output / "ruxex-resources/node"),
        "artifactSdkSha256": directory_sha256(output / "ruxex-resources/ruxex-artifact-tool"),
    }
    runtime_manifest_path.write_text(
        json.dumps(runtime_manifest, indent=2) + "\n", encoding="utf-8"
    )
    source_skills = Path(__file__).resolve().parents[1] / "plugins/ruxex-artifacts/skills"
    copy_directory(source_skills, output / "ruxex-resources/vendored/skills")
    github_requirements_skill = (
        Path(__file__).resolve().parents[1]
        / "plugins/ruxex-github/skills/requirements-planning"
    )
    copy_directory(
        github_requirements_skill,
        output / "ruxex-resources/vendored/skills/requirements-planning",
    )
    browser_skills_source = Path(__file__).resolve().parents[1] / "plugins/ruxex-browser/skills"
    for name in ("agent-browser", "web-browsing"):
        copy_directory(
            browser_skills_source / name,
            output / f"ruxex-resources/vendored/skills/{name}",
        )
    for name in ("documents", "presentations", "spreadsheets", "pdf"):
        copy_executable(
            args.artifact_tools,
            output / f"ruxex-resources/vendored/skills/{name}/ruxex-artifacts",
        )
    if args.bwrap is not None:
        copy_executable(args.bwrap, output / "ruxex-resources/bwrap")

    (output / "ruxex-package.json").write_text(
        json.dumps(
            {
                "version": args.version,
                "target": args.target,
                "entrypoint": "desktop-host" if args.desktop_host else "bin/ruxex",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    validate_package(output, args.version, args.target, args.desktop_host)
    print(output)


if __name__ == "__main__":
    main()
