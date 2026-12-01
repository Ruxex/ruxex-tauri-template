#!/usr/bin/env python3
"""Assemble the Node.js and SDK resources used by local artifact Skills."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
from pathlib import Path

RUNTIME_SCHEMA_VERSION = 3


def target_triple() -> str:
    machine = platform.machine()
    arch = {"AMD64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}.get(machine, machine)
    if sys.platform == "darwin":
        return f"{arch}-apple-darwin"
    if sys.platform == "linux":
        libc = platform.libc_ver()[0]
        suffix = "unknown-linux-musl" if libc == "musl" else "unknown-linux-gnu"
        return f"{arch}-{suffix}"
    raise SystemExit(f"unsupported artifact runtime platform: {sys.platform}/{machine}")


def hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def hash_tree(root: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(
        (item for item in root.rglob("*") if item.is_file() or item.is_symlink()),
        key=lambda item: item.relative_to(root).as_posix(),
    ):
        digest.update(path.relative_to(root).as_posix().encode("utf-8"))
        digest.update(b"\0")
        digest.update(stat.S_IMODE(path.lstat().st_mode).to_bytes(2, "big"))
        if path.is_symlink():
            digest.update(b"symlink\0")
            digest.update(os.readlink(path).encode("utf-8"))
            digest.update(b"\0")
        else:
            digest.update(bytes.fromhex(hash_file(path)))
            digest.update(b"\0")
    return digest.hexdigest()


def run(command: list[str]) -> str:
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(command)}\n{detail}")
    return result.stdout.strip()


def write_notices(node_root: Path, licenses: Path) -> None:
    licenses.mkdir(parents=True, exist_ok=True)
    for label in ("node", "node-modules"):
        destination = licenses / label
        source = node_root / ("licenses/node" if label == "node" else "node_modules")
        if label == "node":
            if source.is_dir():
                shutil.copytree(source, destination, symlinks=True, dirs_exist_ok=True)
            continue
        for item in source.rglob("*"):
            if item.is_file() and item.name.lower().startswith(("license", "copying", "notice", "patents")):
                target = destination / item.relative_to(source)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(item, target)

    notice_paths = sorted(
        item.relative_to(licenses).as_posix()
        for item in licenses.rglob("*")
        if item.is_file() and item.name != "THIRD_PARTY_NOTICES.md"
    )
    notice = "\n".join((
        "# Third-party notices",
        "",
        "This runtime bundles Node.js and the locked JavaScript artifact dependencies.",
        "Office and PDF previews use embedded Rust renderers.",
        "",
        "Bundled license files:",
        "",
        *["- " + path for path in notice_paths],
        "",
    ))
    (licenses / "THIRD_PARTY_NOTICES.md").write_text(notice, encoding="utf-8")


def assemble(args: argparse.Namespace) -> Path:
    target = args.target
    actual_target = target_triple()
    if target != actual_target:
        raise SystemExit(f"runtime assembly must run natively for {target}; this host is {actual_target}")
    node = args.node_runtime / "bin/node"
    if not node.is_file() or not os.access(node, os.X_OK):
        raise SystemExit(f"bundled Node.js executable is missing or not executable: {node}")
    node_version = run([str(node), "--version"])
    if not node_version.startswith("v"):
        raise SystemExit(f"unexpected Node.js version output: {node_version!r}")
    for required in ("node_modules/docx/package.json", "node_modules/pptxgenjs/package.json", "node_modules/pdf-lib/package.json"):
        if not (args.node_runtime / required).is_file():
            raise SystemExit(f"bundled artifact dependency is missing: {required}")
    for required in ("src/loader.mjs", "src/runner.mjs"):
        if not (args.artifact_sdk / required).is_file():
            raise SystemExit(f"artifact SDK is missing {required}")

    output = args.output.resolve()
    if output == Path(output.anchor):
        raise SystemExit("refusing to assemble into the filesystem root")
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)
    shutil.copytree(args.node_runtime, output / "node", symlinks=True)
    # The SDK's development checkout can contain its own pnpm node_modules
    # links. Production dependencies are staged once under node/node_modules.
    shutil.copytree(
        args.artifact_sdk,
        output / "ruxex-artifact-tool",
        symlinks=True,
        ignore=shutil.ignore_patterns("node_modules"),
    )
    write_notices(output / "node", output / "licenses")
    manifest = {
        "schemaVersion": RUNTIME_SCHEMA_VERSION,
        "target": target,
        "nodeVersion": node_version.removeprefix("v"),
        "licenseNotices": "licenses/THIRD_PARTY_NOTICES.md",
        "inputs": {
            "nodeRuntimeSha256": hash_tree(output / "node"),
            "artifactSdkSha256": hash_tree(output / "ruxex-artifact-tool"),
            "licenseRuntimeSha256": hash_tree(output / "licenses"),
        },
    }
    manifest_path = output / "runtime-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest_path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--node-runtime", type=Path, required=True)
    parser.add_argument("--artifact-sdk", type=Path, required=True)
    parser.add_argument("--target", default=target_triple())
    args = parser.parse_args()
    try:
        print(assemble(args))
    except (OSError, RuntimeError, json.JSONDecodeError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
