#!/usr/bin/env python3
"""Create a local Git workspace with a deterministic GitHub remote for UI fixtures."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


REMOTE_URL = "https://github.com/ruxex/ui-fixture.git"


def run_git(repository: Path, *arguments: str) -> None:
    subprocess.run(
        ["git", *arguments],
        cwd=repository,
        check=True,
        stdout=subprocess.DEVNULL,
    )


def prepare(repository: Path) -> None:
    repository.mkdir(parents=True, exist_ok=True)
    run_git(repository, "init", "--quiet")
    run_git(repository, "config", "user.name", "Ruxex UI Fixtures")
    run_git(repository, "config", "user.email", "ui-fixtures@example.invalid")
    (repository / "README.md").write_text(
        "# GitHub UI fixture\nThis local repository is paired with the gh fixture mock.\n",
        encoding="utf-8",
    )
    run_git(repository, "add", "README.md")
    run_git(repository, "commit", "--quiet", "-m", "Create GitHub UI fixture workspace")
    run_git(repository, "remote", "add", "origin", REMOTE_URL)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: prepare_github_workspace.py WORKSPACE")
    prepare(Path(sys.argv[1]).expanduser().resolve())
