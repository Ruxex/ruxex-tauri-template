import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("prepare_artifact_runtime.py")
SPEC = importlib.util.spec_from_file_location("prepare_artifact_runtime", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class PrepareArtifactRuntimeTest(unittest.TestCase):
    def test_stages_runtime_without_looking_up_or_acquiring_native_renderers(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / "cache"
            node = cache / "node"
            (node / "bin").mkdir(parents=True)
            binary = node / "bin/node"
            binary.write_text("#!/bin/sh\necho v24.22.3\n", encoding="utf-8")
            binary.chmod(0o755)
            (node / "node_modules/docx").mkdir(parents=True)
            (node / "node_modules/docx/package.json").write_text("{}", encoding="utf-8")
            (node / "node_modules/pptxgenjs").mkdir(parents=True)
            (node / "node_modules/pptxgenjs/package.json").write_text("{}", encoding="utf-8")
            (node / "node_modules/pdf-lib").mkdir(parents=True)
            (node / "node_modules/pdf-lib/package.json").write_text("{}", encoding="utf-8")
            (node / "licenses/node").mkdir(parents=True)
            (node / "licenses/node/LICENSE").write_text("Node license", encoding="utf-8")
            output = root / "runtime"

            with (
                patch.object(MODULE.BUILDER, "target_triple", return_value="x86_64-unknown-linux-gnu"),
                patch.object(MODULE, "valid_node_cache", return_value=True),
                patch.object(MODULE, "download_node", side_effect=AssertionError("cache should be reused")) as download,
                patch.object(MODULE.shutil, "which", side_effect=AssertionError("must not inspect host renderer tools")),
                patch.object(MODULE.STAGER, "validate_artifact_runtime", return_value=None),
            ):
                result = MODULE.prepare(cache, output)

            self.assertEqual(result, output)
            download.assert_not_called()
            manifest = json.loads((output / "runtime-manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["schemaVersion"], 3)
            self.assertNotIn("native", manifest)
            self.assertNotIn("executables", manifest)
            self.assertFalse((output / "native").exists())
            self.assertFalse((output / "bin/override").exists())
            self.assertTrue((output / "node/bin/node").is_file())
            self.assertTrue((output / "ruxex-artifact-tool/src/runner.mjs").is_file())

    def test_reuses_an_intact_renderer_free_runtime(self):
        self.assertEqual(MODULE.BUILDER.RUNTIME_SCHEMA_VERSION, 3)


if __name__ == "__main__":
    unittest.main()
