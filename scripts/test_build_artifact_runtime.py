import argparse
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("build_artifact_runtime.py")
SPEC = importlib.util.spec_from_file_location("build_artifact_runtime", SCRIPT)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class BuildArtifactRuntimeTest(unittest.TestCase):
    def test_assembles_node_sdk_and_licenses_without_native_renderer_inputs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            node = root / "node-input"
            (node / "bin").mkdir(parents=True)
            (node / "bin/node").write_text("#!/bin/sh\necho v24.22.3\n", encoding="utf-8")
            (node / "bin/node").chmod(0o755)
            for package in ("docx", "pptxgenjs", "pdf-lib"):
                package_root = node / "node_modules" / package
                package_root.mkdir(parents=True)
                (package_root / "package.json").write_text("{}", encoding="utf-8")
            (node / "licenses/node").mkdir(parents=True)
            (node / "licenses/node/LICENSE").write_text("Node license", encoding="utf-8")
            sdk = root / "sdk"
            (sdk / "src").mkdir(parents=True)
            (sdk / "src/loader.mjs").write_text("loader", encoding="utf-8")
            (sdk / "src/runner.mjs").write_text("runner", encoding="utf-8")
            (sdk / "node_modules/pkg").mkdir(parents=True)
            (sdk / "node_modules/pkg/package.json").write_text("{}", encoding="utf-8")
            output = root / "runtime"

            manifest_path = MODULE.assemble(argparse.Namespace(
                output=output,
                node_runtime=node,
                artifact_sdk=sdk,
                target=MODULE.target_triple(),
            ))

            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["schemaVersion"], 3)
            self.assertNotIn("native", manifest)
            self.assertNotIn("executables", manifest)
            self.assertFalse((output / "native").exists())
            self.assertFalse((output / "bin/override").exists())
            self.assertTrue((output / "node/node_modules/docx/package.json").is_file())
            self.assertTrue((output / "ruxex-artifact-tool/src/runner.mjs").is_file())
            self.assertFalse((output / "ruxex-artifact-tool/node_modules").exists())
            self.assertTrue((output / "licenses/THIRD_PARTY_NOTICES.md").is_file())
            self.assertEqual(manifest["inputs"]["nodeRuntimeSha256"], MODULE.hash_tree(output / "node"))
            self.assertEqual(manifest["inputs"]["artifactSdkSha256"], MODULE.hash_tree(output / "ruxex-artifact-tool"))

    def test_schema_three_rejects_runtime_target_mismatch(self):
        self.assertEqual(MODULE.RUNTIME_SCHEMA_VERSION, 3)


if __name__ == "__main__":
    unittest.main()
