from contextlib import redirect_stdout
import importlib.util
import io
from pathlib import Path
import tempfile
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

    def test_prepare_reports_each_overall_step(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / "cache"
            node = cache / "node"
            (node / "node_modules").mkdir(parents=True)
            (node / "node_modules/.keep").write_text("test", encoding="utf-8")
            output = root / "resources/ruxex-resources"

            def assemble(args):
                for directory in ("native", "bin", "licenses"):
                    target = args.output / directory
                    target.mkdir(parents=True)
                    (target / ".keep").write_text("test", encoding="utf-8")
                manifest = args.output / "runtime-manifest.json"
                manifest.write_text("{}", encoding="utf-8")
                return manifest

            with (
                patch.object(
                    MODULE.BUILDER,
                    "target_triple",
                    return_value="x86_64-unknown-linux-gnu",
                ),
                patch.object(MODULE, "download_node", return_value=node),
                patch.object(MODULE, "linux_native", return_value=("office", "poppler")),
                patch.object(MODULE, "make_native_notices"),
                patch.object(MODULE.BUILDER, "assemble", side_effect=assemble),
                patch.object(MODULE, "tree_hash", return_value="test-hash"),
            ):
                output_log = io.StringIO()
                with redirect_stdout(output_log):
                    MODULE.prepare(cache, output)

        steps = [line for line in output_log.getvalue().splitlines() if line.startswith("[")]
        self.assertEqual(
            [line.split("]", 1)[0] for line in steps],
            [f"[{step}/6" for step in range(1, 7)],
        )


if __name__ == "__main__":
    unittest.main()
