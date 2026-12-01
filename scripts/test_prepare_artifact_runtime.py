import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("prepare_artifact_runtime.py")
SPEC = importlib.util.spec_from_file_location("prepare_artifact_runtime", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class PrepareArtifactRuntimeTest(unittest.TestCase):
    def test_command_version_reads_stderr(self):
        with patch.object(
            MODULE.subprocess,
            "run",
            return_value=SimpleNamespace(
                returncode=0, stdout="", stderr="pdfinfo version 25.01.0\n"
            ),
        ):
            self.assertEqual(MODULE.command_version(["pdfinfo", "-v"]), "25.01.0")


if __name__ == "__main__":
    unittest.main()
