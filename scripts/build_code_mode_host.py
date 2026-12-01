#!/usr/bin/env python3
"""Build the pinned Ruxex code-mode host and stage the executable."""

from __future__ import annotations

import argparse
import json
import shutil
import stat
import subprocess
import sys
from pathlib import Path


PACKAGE_NAME = "ruxex-code-mode-host"


def discover_ruxex_root(repo_root: Path) -> Path:
    result = subprocess.run(
        [
            "cargo",
            "metadata",
            "--locked",
            "--format-version",
            "1",
            "--manifest-path",
            str(repo_root / "src-tauri/Cargo.toml"),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    metadata = json.loads(result.stdout)
    package = next(
        (package for package in metadata["packages"] if package["name"] == "ruxex"),
        None,
    )
    if package is None:
        raise SystemExit("the locked Tauri dependencies do not include the Ruxex package")
    return Path(package["manifest_path"]).resolve().parent


def build_code_mode_host(output: Path, *, repo_root: Path) -> Path:
    ruxex_root = discover_ruxex_root(repo_root)
    manifest = ruxex_root / "Cargo.toml"
    justfile = ruxex_root / "justfile"
    if not manifest.is_file() or not justfile.is_file():
        raise SystemExit(f"the pinned Ruxex checkout is missing its workspace files: {ruxex_root}")

    subprocess.run(
        [
            str(repo_root / "scripts/run-with-rusty-v8.sh"),
            "just",
            "--justfile",
            str(justfile),
            "build",
            "--locked",
            "--release",
            "--manifest-path",
            str(manifest),
            "--package",
            PACKAGE_NAME,
        ],
        check=True,
    )

    executable_name = f"{PACKAGE_NAME}.exe" if sys.platform == "win32" else PACKAGE_NAME
    built_executable = ruxex_root / "target/release" / executable_name
    if not built_executable.is_file():
        raise SystemExit(f"Ruxex build did not produce the expected host: {built_executable}")
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(built_executable, output)
    output.chmod(output.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return output


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    repo_root = Path(__file__).resolve().parent.parent
    output = args.output if args.output.is_absolute() else repo_root / args.output
    print(build_code_mode_host(output, repo_root=repo_root))


if __name__ == "__main__":
    main()
