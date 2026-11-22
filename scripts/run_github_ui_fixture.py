#!/usr/bin/env python3
"""Run GitHub UI screenshots against the replaceable local `gh` fixture mock."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

from prepare_github_workspace import prepare


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="ruxex-github-workspace-") as temp:
        workspace = Path(temp)
        prepare(workspace)
        environment = os.environ.copy()
        environment["RUXEX_E2E_GITHUB_WORKSPACE"] = str(workspace)
        command = [
            sys.executable,
            str(REPOSITORY_ROOT / "scripts" / "tauri_e2e_runner.py"),
            "--dummy-events",
            "--spec",
            "fixtures/dummy-home/github.spec.ts",
        ]
        return subprocess.run(
            command,
            cwd=REPOSITORY_ROOT,
            env=environment,
            check=False,
        ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
