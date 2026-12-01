from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("build_code_mode_host.py")
SPEC = importlib.util.spec_from_file_location("build_code_mode_host", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class BuildCodeModeHostTests(unittest.TestCase):
    def test_builds_from_locked_ruxex_checkout_and_copies_host(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            ruxex_root = root / "cargo-git" / "ruxex"
            (ruxex_root / "crates/code-mode-host").mkdir(parents=True)
            (ruxex_root / "Cargo.toml").write_text("[workspace]\n", encoding="utf-8")
            (ruxex_root / "justfile").write_text("build:\n", encoding="utf-8")
            host = ruxex_root / "target/release/ruxex-code-mode-host"
            host.parent.mkdir(parents=True)
            host.write_bytes(b"host binary")
            output = root / "package/bin/ruxex-code-mode-host"
            metadata = {
                "packages": [
                    {"name": "ruxex", "manifest_path": str(ruxex_root / "Cargo.toml")}
                ]
            }

            def run(command, **kwargs):
                if command[0] == "cargo":
                    return MODULE.subprocess.CompletedProcess(
                        command, 0, stdout=json.dumps(metadata), stderr=""
                    )
                return MODULE.subprocess.CompletedProcess(command, 0, stdout="", stderr="")

            with patch.object(MODULE.subprocess, "run", side_effect=run) as run_mock:
                MODULE.build_code_mode_host(output, repo_root=root)

            self.assertEqual(output.read_bytes(), b"host binary")
            build_command = run_mock.call_args_list[1].args[0]
            self.assertEqual(build_command[0], str(root / "scripts/run-with-rusty-v8.sh"))
            self.assertIn(str(ruxex_root / "justfile"), build_command)
            self.assertIn(str(ruxex_root / "Cargo.toml"), build_command)
            self.assertIn("ruxex-code-mode-host", build_command)


if __name__ == "__main__":
    unittest.main()
