#!/usr/bin/env python3
"""Download Node.js and stage the renderer-free local ArtifactRuntime."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = "24.22.3"
NODE = {
    "x86_64-unknown-linux-gnu": ("linux-x64.tar.xz", "4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb"),
    "aarch64-unknown-linux-gnu": ("linux-arm64.tar.xz", "6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c"),
    "x86_64-apple-darwin": ("darwin-x64.tar.gz", "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7"),
    "aarch64-apple-darwin": ("darwin-arm64.tar.gz", "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd"),
}
CACHE = ROOT / "target/dependencies/artifact-runtime"


def load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    if not spec or not spec.loader:
        raise RuntimeError("could not load helper " + str(path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


BUILDER = load_module(ROOT / "scripts/build_artifact_runtime.py", "artifact_builder")
STAGER = load_module(ROOT / "scripts/stage-ruxex-package.py", "artifact_stager")


def run(command: list[str], cwd: Path | None = None) -> str:
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError("command failed: " + " ".join(command) + "\n" + (result.stderr or result.stdout).strip())
    return result.stdout.strip()


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def tree_hash(root: Path, *, exclude_node_modules: bool = False) -> str:
    digest = hashlib.sha256()
    for path in sorted(
        (item for item in root.rglob("*")
         if (item.is_file() or item.is_symlink())
         and not (exclude_node_modules and "node_modules" in item.relative_to(root).parts)),
        key=lambda item: item.relative_to(root).as_posix(),
    ):
        digest.update(path.relative_to(root).as_posix().encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.lstat().st_mode.to_bytes(4, "big"))
        if path.is_symlink():
            digest.update(b"symlink\0" + os.readlink(path).encode("utf-8") + b"\0")
        else:
            digest.update(bytes.fromhex(file_hash(path)) + b"\0")
    return digest.hexdigest()


def write_json_if_changed(path: Path, value: object) -> None:
    content = json.dumps(value, indent=2) + "\n"
    if not path.is_file() or path.read_text(encoding="utf-8") != content:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")


def read_json(path: Path) -> dict | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


def node_inputs_hash() -> str:
    digest = hashlib.sha256()
    for relative in ("package.json", "artifact-tool/package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"):
        path = ROOT / relative
        digest.update(relative.encode() + b"\0" + bytes.fromhex(file_hash(path)))
    return digest.hexdigest()


def valid_node_cache(cache: Path, target: str) -> bool:
    node_root = cache / "node"
    marker = read_json(cache / "node-cache.json")
    if not marker or marker.get("target") != target or marker.get("version") != VERSION:
        return False
    if marker.get("inputsSha256") != node_inputs_hash():
        return False
    if not (node_root / "bin/node").is_file() or not (node_root / "node_modules").is_dir():
        return False
    try:
        return marker.get("treeSha256") == tree_hash(node_root) and run([str(node_root / "bin/node"), "--version"]) == "v" + VERSION
    except (OSError, RuntimeError):
        return False


def deploy_artifact_node_modules(cache: Path, destination: Path) -> None:
    deployment = cache / "artifact-tool-deploy"
    if deployment.exists():
        shutil.rmtree(deployment)
    try:
        # Keep the bundled Tauri resource tree self-contained instead of relying
        # on pnpm's internal .pnpm symlinks surviving the app bundle step.
        run([
            "pnpm", "--filter", "@ruxex/artifact-tool", "--prod", "deploy",
            "--offline", "--frozen-lockfile", "--node-linker=hoisted", str(deployment),
        ], cwd=ROOT)
        modules = deployment / "node_modules"
        if not modules.is_dir():
            raise RuntimeError("pnpm deploy did not create artifact-tool/node_modules")
        shutil.copytree(modules, destination, symlinks=True, dirs_exist_ok=True)
    finally:
        if deployment.exists():
            shutil.rmtree(deployment)


def fetch(url: str, path: Path, expected: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and file_hash(path) == expected:
        return path
    path.unlink(missing_ok=True)
    temporary = path.with_suffix(path.suffix + ".download")
    try:
        with urllib.request.urlopen(url, timeout=90) as response, temporary.open("wb") as output:
            shutil.copyfileobj(response, output)
    except (OSError, urllib.error.URLError) as error:
        temporary.unlink(missing_ok=True)
        raise RuntimeError("download failed for " + url + ": " + str(error)) from error
    if file_hash(temporary) != expected:
        temporary.unlink(missing_ok=True)
        raise RuntimeError("SHA-256 mismatch for " + url)
    temporary.replace(path)
    return path


def download_node(cache: Path, target: str) -> Path:
    try:
        archive_name, digest = NODE[target]
    except KeyError as error:
        raise RuntimeError("unsupported Node.js target: " + target) from error
    archive = fetch(
        "https://nodejs.org/dist/v" + VERSION + "/node-v" + VERSION + "-" + archive_name,
        cache / "downloads" / ("node-v" + VERSION + "-" + archive_name), digest,
    )
    node_root = cache / "node"
    if node_root.exists():
        shutil.rmtree(node_root)
    node_root.mkdir(parents=True)
    with tarfile.open(archive, "r:*") as bundle:
        binaries = [entry for entry in bundle.getmembers() if entry.isfile() and re.fullmatch(r"node-v[^/]+/bin/node", entry.name)]
        if len(binaries) != 1:
            raise RuntimeError("Node archive has no unique bin/node")
        source = bundle.extractfile(binaries[0])
        if source is None:
            raise RuntimeError("cannot read Node binary")
        binary = node_root / "bin/node"
        binary.parent.mkdir(parents=True)
        with binary.open("wb") as output:
            shutil.copyfileobj(source, output)
        licenses = [entry for entry in bundle.getmembers() if entry.isfile() and re.fullmatch(r"node-v[^/]+/LICENSE", entry.name)]
        if licenses:
            license_source = bundle.extractfile(licenses[0])
            license_path = node_root / "licenses/node/LICENSE"
            license_path.parent.mkdir(parents=True, exist_ok=True)
            if license_source:
                with license_path.open("wb") as output:
                    shutil.copyfileobj(license_source, output)
    binary.chmod(binary.stat().st_mode | 0o111)
    node_modules = node_root / "node_modules"
    node_modules.mkdir()
    deploy_artifact_node_modules(cache, node_modules)
    return node_root


def valid_output_cache(output: Path, target: str, node_root: Path) -> bool:
    try:
        STAGER.validate_artifact_runtime(output, target, require_bundled_inputs=True)
    except SystemExit:
        return False
    manifest = read_json(output / "runtime-manifest.json")
    if not manifest:
        return False
    inputs = manifest.get("inputs", {})
    return (
        manifest.get("nodeVersion") == VERSION
        and inputs.get("nodeRuntimeSha256") == tree_hash(node_root)
        and inputs.get("artifactSdkSha256") == tree_hash(ROOT / "artifact-tool", exclude_node_modules=True)
    )


def prepare(cache: Path, output: Path) -> Path:
    target = BUILDER.target_triple()
    if target not in NODE:
        raise RuntimeError("artifact runtime downloads do not support " + target)
    if output == Path(output.anchor) or cache.is_relative_to(output):
        raise RuntimeError("refusing an output path that would replace the runtime download cache")
    cache.mkdir(parents=True, exist_ok=True)
    if valid_node_cache(cache, target):
        node_root = cache / "node"
        print("  Reusing verified Node.js runtime and deployed packages", flush=True)
    else:
        print("  Preparing Node.js runtime and deployed packages", flush=True)
        if (cache / "node").exists():
            shutil.rmtree(cache / "node")
        node_root = download_node(cache, target)
        write_json_if_changed(cache / "node-cache.json", {
            "schemaVersion": 1,
            "target": target,
            "version": VERSION,
            "inputsSha256": node_inputs_hash(),
            "treeSha256": tree_hash(node_root),
        })
    if valid_output_cache(output, target, node_root):
        print("  Reusing verified renderer-free ArtifactRuntime", flush=True)
        return output
    staged = output.parent / (output.name + ".new")
    if staged.exists():
        shutil.rmtree(staged)
    BUILDER.assemble(argparse.Namespace(
        output=staged,
        node_runtime=node_root,
        artifact_sdk=ROOT / "artifact-tool",
        target=target,
    ))
    STAGER.validate_artifact_runtime(staged, target, require_bundled_inputs=True)
    if output.exists():
        shutil.rmtree(output)
    staged.replace(output)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--output", type=Path, default=ROOT / "target/artifact-runtime")
    args = parser.parse_args()
    try:
        print(prepare(args.cache, args.output))
    except (OSError, RuntimeError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
