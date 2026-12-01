#!/usr/bin/env python3
"""Download and assemble the local Ruxex artifact runtime for this host."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import shutil
import stat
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


def run(command: list[str], cwd: Path | None = None, env=None) -> str:
    result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True)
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
        (
            p for p in root.rglob("*")
            if (p.is_file() or p.is_symlink())
            and not (exclude_node_modules and "node_modules" in p.relative_to(root).parts)
        ),
        key=lambda p: p.relative_to(root).as_posix(),
    ):
        digest.update(path.relative_to(root).as_posix().encode())
        digest.update(b"\0")
        mode = path.lstat().st_mode
        digest.update(stat.S_IMODE(mode).to_bytes(2, "big"))
        if path.is_symlink():
            digest.update(b"symlink\0")
            digest.update(os.readlink(path).encode())
            digest.update(b"\0")
            continue
        digest.update(bytes.fromhex(file_hash(path)))
        digest.update(b"\0")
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
    for relative in (
        "package.json",
        "artifact-tool/package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
    ):
        path = ROOT / relative
        digest.update(relative.encode())
        digest.update(b"\0")
        digest.update(bytes.fromhex(file_hash(path)))
    return digest.hexdigest()


def valid_node_cache(cache: Path, target: str) -> bool:
    node_root = cache / "node"
    marker = read_json(cache / "node-cache.json")
    if not marker or marker.get("target") != target or marker.get("version") != VERSION:
        return False
    if marker.get("inputsSha256") != node_inputs_hash():
        return False
    if (
        not (node_root / "bin/node").is_file()
        or not (node_root / "node_modules").is_dir()
    ):
        return False
    try:
        return (
            marker.get("treeSha256") == tree_hash(node_root)
            and run([str(node_root / "bin/node"), "--version"]) == "v" + VERSION
        )
    except (OSError, RuntimeError, subprocess.CalledProcessError):
        return False


def sync_node_licenses(node_root: Path, native: Path) -> None:
    for label in ("node", "node-modules"):
        destination = native / "licenses" / label
        if destination.exists():
            shutil.rmtree(destination)
    licenses = node_root / "licenses/node"
    if licenses.is_dir():
        shutil.copytree(licenses, native / "licenses/node")
    license_root = native / "licenses/node-modules"
    for item in (node_root / "node_modules").rglob("*"):
        if item.is_file() and re.fullmatch(
            r"(?i)(license|copying|notice|patents)(\..*)?", item.name
        ):
            target_path = license_root / item.relative_to(node_root / "node_modules")
            target_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target_path)


def native_cache_hash(native: Path) -> str:
    digest = hashlib.sha256()
    for name in (
        "libreoffice",
        "poppler",
        "licenses/native-packages",
        "licenses/libreoffice",
        "licenses/poppler",
        "licenses/poppler-dependencies",
    ):
        path = native / name
        digest.update(name.encode())
        digest.update(b"\0")
        if path.is_dir():
            digest.update(bytes.fromhex(tree_hash(path)))
        else:
            digest.update(b"missing")
        digest.update(b"\0")
    return digest.hexdigest()


def valid_native_cache(native: Path, marker_path: Path, target: str) -> tuple[str, str] | None:
    marker = read_json(marker_path)
    manifest = read_json(native / "runtime-manifest.json")
    if not marker or not manifest or marker.get("target") != target:
        return None
    versions = (manifest.get("libreofficeVersion"), manifest.get("popplerVersion"))
    if not all(isinstance(version, str) and version for version in versions):
        return None
    try:
        BUILDER.validate_native_manifest(native, target, versions[0], versions[1])
        BUILDER.discover_native_tools(native)
    except (OSError, ValueError, RuntimeError):
        return None
    if marker.get("treeSha256") != native_cache_hash(native):
        return None
    return versions


def valid_assembled_cache(
    assembled: Path, target: str, native: Path, versions: tuple[str, str]
) -> bool:
    try:
        STAGER.validate_artifact_runtime(assembled, target)
    except SystemExit:
        return False
    manifest = read_json(assembled / "runtime-manifest.json")
    native_manifest = read_json(native / "runtime-manifest.json")
    if not manifest or not native_manifest:
        return False
    return (
        manifest.get("nodeVersion") == VERSION
        and manifest.get("native")
        == {"libreofficeVersion": versions[0], "popplerVersion": versions[1]}
        and manifest.get("nativeSource") == native_manifest
    )


def valid_output_cache(output: Path, target: str, node_root: Path, assembled: Path) -> bool:
    try:
        STAGER.validate_artifact_runtime(output, target, require_bundled_inputs=True)
    except SystemExit:
        return False
    manifest = read_json(output / "runtime-manifest.json")
    assembled_manifest = read_json(assembled / "runtime-manifest.json")
    if not manifest or not assembled_manifest:
        return False
    bundled = manifest.get("bundledInputs")
    compared_fields = (
        "schemaVersion",
        "target",
        "nodeVersion",
        "native",
        "executables",
        "licenseNotices",
        "inputs",
        "nativeSource",
    )
    return (
        {key: manifest.get(key) for key in compared_fields}
        == {key: assembled_manifest.get(key) for key in compared_fields}
        and isinstance(bundled, dict)
        and bundled.get("nodeRuntimeSha256") == tree_hash(node_root)
        and bundled.get("artifactSdkSha256") == tree_hash(ROOT / "artifact-tool", exclude_node_modules=True)
    )


def command_version(command: list[str]) -> str:
    result = subprocess.run(command, capture_output=True, text=True, check=True)
    output = f"{result.stdout}\n{result.stderr}"
    match = re.search(r"\b(\d+\.\d+(?:\.\d+){0,2})\b", output)
    if not match:
        raise RuntimeError("could not read version from " + " ".join(command))
    return match.group(1)


def report_progress(step: int, total: int, description: str) -> None:
    print(f"[{step}/{total}] {description}", flush=True)


def deploy_artifact_node_modules(cache: Path, destination: Path) -> None:
    deployment = cache / "artifact-tool-deploy"
    if deployment.exists():
        shutil.rmtree(deployment)
    try:
        run(
            [
                "pnpm",
                "--filter",
                "@ruxex/artifact-tool",
                "--prod",
                "deploy",
                "--offline",
                "--frozen-lockfile",
                str(deployment),
            ],
            cwd=ROOT,
        )
        deployed_modules = deployment / "node_modules"
        if not deployed_modules.is_dir():
            raise RuntimeError("pnpm deploy did not create artifact-tool/node_modules")
        shutil.copytree(
            deployed_modules,
            destination,
            symlinks=True,
            dirs_exist_ok=True,
        )
    finally:
        if deployment.exists():
            shutil.rmtree(deployment)


def copy_linux_dependencies(binaries: tuple[Path, ...], destination: Path) -> None:
    system_libraries = (
        "libc.so", "libm.so", "libpthread.so", "libdl.so", "librt.so",
        "libresolv.so", "libutil.so", "libnss_", "ld-linux", "linux-vdso",
    )
    library_dir = destination / "lib"
    for binary in binaries:
        result = subprocess.run(["ldd", str(binary)], capture_output=True, text=True, check=True)
        for line in result.stdout.splitlines():
            if "not found" in line:
                raise RuntimeError("unresolved native dependency for " + str(binary) + ": " + line.strip())
            match = re.search(r"(?:=>\s+|^\s*)(/[^\s(]+)\s*(?:\(|$)", line)
            if not match:
                continue
            source = Path(match.group(1)).resolve(strict=True)
            if any(token in source.name for token in system_libraries):
                continue
            library_dir.mkdir(parents=True, exist_ok=True)
            destination_file = library_dir / source.name
            if destination_file.exists():
                if file_hash(destination_file) != file_hash(source):
                    raise RuntimeError("conflicting native library: " + source.name)
                continue
            shutil.copy2(source, destination_file)


def homebrew_dependency_closure(brew: str, root_formula: str) -> list[str]:
    pending = [root_formula]
    visited = {root_formula}
    dependencies: set[str] = set()
    while pending:
        formula = pending.pop(0)
        direct_dependencies = run([brew, "deps", "--installed", formula]).splitlines()
        for dependency in direct_dependencies:
            if dependency not in visited:
                visited.add(dependency)
                dependencies.add(dependency)
                pending.append(dependency)
    return sorted(dependencies)


def copy_homebrew_poppler_dependencies(brew: str, destination: Path) -> None:
    formulas = homebrew_dependency_closure(brew, "poppler")
    library_dir = destination / "lib"
    for formula in ("poppler", *formulas):
        prefix = Path(run([brew, "--prefix", formula]))
        source_dir = prefix / "lib"
        if not source_dir.is_dir():
            continue
        for source in source_dir.iterdir():
            if source.is_file() and (".dylib" in source.name or source.suffix == ".so"):
                library_dir.mkdir(parents=True, exist_ok=True)
                target = library_dir / source.name
                resolved = source.resolve(strict=True)
                if target.exists():
                    if file_hash(target) != file_hash(resolved):
                        raise RuntimeError("conflicting native library: " + source.name)
                    continue
                shutil.copy2(resolved, target)


def fetch(url: str, path: Path, expected: str | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and (expected is None or file_hash(path) == expected):
        return path
    path.unlink(missing_ok=True)
    temp = path.with_suffix(path.suffix + ".download")
    try:
        with urllib.request.urlopen(url, timeout=90) as response, temp.open("wb") as output:
            shutil.copyfileobj(response, output)
    except (OSError, urllib.error.URLError) as error:
        temp.unlink(missing_ok=True)
        raise RuntimeError("download failed for " + url + ": " + str(error)) from error
    if expected and file_hash(temp) != expected:
        temp.unlink(missing_ok=True)
        raise RuntimeError("SHA-256 mismatch for " + url)
    temp.replace(path)
    return path


def download_node(cache: Path, target: str) -> Path:
    try:
        archive_name, digest = NODE[target]
    except KeyError as error:
        raise RuntimeError("unsupported Node.js target: " + target) from error
    archive = fetch(
        "https://nodejs.org/dist/v" + VERSION + "/node-v" + VERSION + "-" + archive_name,
        cache / "downloads" / ("node-v" + VERSION + "-" + archive_name),
        digest,
    )
    node_root = cache / "node"
    if node_root.exists():
        shutil.rmtree(node_root)
    node_root.mkdir(parents=True)
    with tarfile.open(archive, "r:*") as bundle:
        matches = [item for item in bundle.getmembers() if item.isfile() and re.fullmatch(r"node-v[^/]+/bin/node", item.name)]
        if len(matches) != 1:
            raise RuntimeError("Node archive has no unique bin/node")
        source = bundle.extractfile(matches[0])
        if source is None:
            raise RuntimeError("cannot read node binary")
        binary = node_root / "bin/node"
        binary.parent.mkdir(parents=True)
        with binary.open("wb") as output:
            shutil.copyfileobj(source, output)
        license_members = [item for item in bundle.getmembers() if item.isfile() and re.fullmatch(r"node-v[^/]+/LICENSE", item.name)]
        if license_members:
            license_source = bundle.extractfile(license_members[0])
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


def apt_packages(packages: list[str]) -> list[str]:
    output = run(["apt-cache", "depends", "--recurse", "--important", *packages])
    found = set(packages)
    for line in output.splitlines():
        match = re.match(r"\s+(?:PreDepends|Depends):\s+<?([^\s>|]+)", line)
        if match:
            found.add(match.group(1).split(":", 1)[0])
    return sorted(found)


def linux_native(root: Path, native: Path) -> tuple[str, str]:
    for tool in ("apt-cache", "apt-get", "dpkg-deb", "ldd"):
        if not shutil.which(tool):
            raise RuntimeError("Linux runtime download requires " + tool)
    downloads = root / "apt-packages"
    if downloads.exists():
        shutil.rmtree(downloads)
    downloads.mkdir(parents=True, exist_ok=True)
    run(["apt-get", "download", *apt_packages([
        "libreoffice-writer",
        "libreoffice-style-colibre",
        "fonts-opensymbol",
        "fonts-liberation",
        "poppler-utils",
        "poppler-data",
    ])], cwd=downloads)
    extracted = root / "apt-extracted"
    if extracted.exists():
        shutil.rmtree(extracted)
    extracted.mkdir()
    debs = sorted(downloads.glob("*.deb"))
    if not debs:
        raise RuntimeError("apt downloaded no native runtime packages")
    for deb in debs:
        run(["dpkg-deb", "-x", str(deb), str(extracted)])
    office = extracted / "usr/lib/libreoffice"
    if not office.is_dir():
        raise RuntimeError("downloaded LibreOffice packages did not contain usr/lib/libreoffice")
    shutil.copytree(office, native / "libreoffice")
    tools = []
    for name in ("pdfinfo", "pdftoppm"):
        matches = list((extracted / "usr/bin").glob(name))
        if len(matches) != 1:
            raise RuntimeError("downloaded Poppler packages did not contain " + name)
        destination = native / "poppler/bin" / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(matches[0], destination)
        destination.chmod(destination.stat().st_mode | 0o111)
        tools.append(destination)
    lib_dirs = sorted({
        str(path.parent)
        for path in extracted.rglob("*")
        if path.is_file() and ".so" in path.name
    })
    env = os.environ.copy()
    env["LD_LIBRARY_PATH"] = ":".join(lib_dirs)
    old = os.environ.get("LD_LIBRARY_PATH")
    os.environ["LD_LIBRARY_PATH"] = env["LD_LIBRARY_PATH"]
    try:
        offices = list((native / "libreoffice").rglob("soffice.bin"))
        if len(offices) != 1:
            raise RuntimeError("downloaded LibreOffice does not contain one soffice.bin")
        office_launchers = [
            path
            for path in (native / "libreoffice").rglob("soffice")
            if path.is_file() and os.access(path, os.X_OK)
        ]
        if len(office_launchers) != 1:
            raise RuntimeError("downloaded LibreOffice does not contain one soffice launcher")
        copy_linux_dependencies((offices[0],), native / "libreoffice")
        copy_linux_dependencies(tuple(tools), native / "poppler")
        versions = (
            command_version([str(office_launchers[0]), "--version"]),
            command_version([str(tools[0]), "-v"]),
        )
    finally:
        if old is None:
            os.environ.pop("LD_LIBRARY_PATH", None)
        else:
            os.environ["LD_LIBRARY_PATH"] = old
    docs = extracted / "usr/share/doc"
    for copyright_file in docs.glob("*/copyright"):
        destination = native / "licenses/native-packages" / (copyright_file.parent.name + ".copyright")
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(copyright_file, destination)
    return versions


def mac_native(root: Path, native: Path) -> tuple[str, str]:
    brew = shutil.which("brew")
    if not brew:
        raise RuntimeError("macOS runtime download requires Homebrew")
    apps = root / "apps"
    apps.mkdir(parents=True, exist_ok=True)
    run([brew, "install", "--formula", "poppler"])
    installed_app = Path("/Applications/LibreOffice.app")
    try:
        run([brew, "install", "--cask", "--appdir", str(apps), "libreoffice"])
    except RuntimeError:
        if not installed_app.is_dir():
            raise
    candidates = list(apps.glob("LibreOffice*.app"))
    if not candidates:
        if installed_app.is_dir():
            local_app = apps / installed_app.name
            shutil.copytree(installed_app, local_app)
            candidates = [local_app]
    if len(candidates) != 1:
        raise RuntimeError("Homebrew did not place one LibreOffice app in " + str(apps))
    shutil.copytree(candidates[0], native / "libreoffice/LibreOffice.app")
    office = native / "libreoffice/LibreOffice.app/Contents/MacOS/soffice"
    prefix = Path(run([brew, "--prefix", "poppler"]))
    poppler_bin = native / "poppler/bin"
    poppler_bin.mkdir(parents=True)
    for name in ("pdfinfo", "pdftoppm"):
        shutil.copy2(prefix / "bin" / name, poppler_bin / name)
    copy_homebrew_poppler_dependencies(brew, native / "poppler")
    office_version = command_version([str(office), "--version"])
    poppler_version = command_version([str(poppler_bin / "pdfinfo"), "-v"])
    formulae = homebrew_dependency_closure(brew, "poppler")
    for formula in ("poppler", *formulae):
        formula_prefix = Path(run([brew, "--prefix", formula]))
        for source in formula_prefix.rglob("*"):
            if source.is_file() and re.fullmatch(r"(?i)(license|copying|notice|patents)(\..*)?", source.name):
                destination = native / "licenses/poppler-dependencies" / formula / source.relative_to(formula_prefix)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    shutil.copy2(source, destination)
    for source_root, label in ((candidates[0], "libreoffice"), (prefix, "poppler")):
        for source in source_root.rglob("*"):
            if source.is_file() and re.fullmatch(r"(?i)(license|copying|notice|patents)(\..*)?", source.name):
                destination = native / "licenses" / label / source.relative_to(source_root)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    shutil.copy2(source, destination)
    return office_version, poppler_version


def make_native_notices(native: Path, target: str, versions: tuple[str, str]) -> None:
    licenses = native / "licenses"
    licenses.mkdir(parents=True, exist_ok=True)
    notice_paths = sorted(p for p in licenses.rglob("*") if p.is_file() and p.name != "THIRD_PARTY_NOTICES.md")
    lines = [
        "# Third-party notices",
        "",
        "This runtime includes the following target-native components and their adjacent license files:",
        "",
        "- Node.js " + VERSION + " (nodejs.org; official archive SHA-256 verified).",
        "- LibreOffice " + versions[0] + " (host OS package source).",
        "- Poppler " + versions[1] + " (host OS package source).",
    ]
    lines.extend("- " + str(p.relative_to(licenses).as_posix()) for p in notice_paths)
    notices_path = licenses / "THIRD_PARTY_NOTICES.md"
    notices = "\n".join(lines) + "\n"
    if not notices_path.is_file() or notices_path.read_text(encoding="utf-8") != notices:
        notices_path.write_text(notices, encoding="utf-8")
    write_json_if_changed(native / "runtime-manifest.json", {
        "schemaVersion": 1,
        "target": target,
        "libreofficeVersion": versions[0],
        "popplerVersion": versions[1],
    })


def prepare(cache: Path, output: Path) -> Path:
    target = BUILDER.target_triple()
    report_progress(1, 6, f"Checking host target and runtime cache ({target})")
    if target not in NODE:
        raise RuntimeError("artifact runtime downloads do not support " + target)
    if output == Path(output.anchor) or cache.is_relative_to(output):
        raise RuntimeError("refusing an output path that would replace the runtime download cache")
    cache.mkdir(parents=True, exist_ok=True)
    native = cache / "native-input"
    report_progress(2, 6, "Checking Node.js and JavaScript dependency cache")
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

    report_progress(3, 6, "Checking LibreOffice and Poppler runtime cache")
    native_marker = cache / "native-input-cache.json"
    versions = valid_native_cache(native, native_marker, target)
    if versions:
        print("  Reusing verified LibreOffice and Poppler runtime", flush=True)
    else:
        print("  Downloading and extracting LibreOffice and Poppler runtime", flush=True)
        if native.exists():
            shutil.rmtree(native)
        native.mkdir(parents=True)
        versions = (
            linux_native(cache, native)
            if target.endswith("linux-gnu")
            else mac_native(cache, native)
        )
        write_json_if_changed(native_marker, {
            "schemaVersion": 1,
            "target": target,
            "treeSha256": native_cache_hash(native),
        })

    report_progress(4, 6, "Refreshing license notices and native runtime manifest")
    sync_node_licenses(node_root, native)
    make_native_notices(native, target, versions)
    assembled = cache / "assembled"
    report_progress(5, 6, "Checking assembled artifact runtime cache")
    if valid_assembled_cache(assembled, target, native, versions):
        manifest_path = assembled / "runtime-manifest.json"
        print("  Reusing verified artifact runtime assembly", flush=True)
    else:
        print("  Assembling artifact runtime", flush=True)
        manifest_path = BUILDER.assemble(
            argparse.Namespace(
                output=assembled,
                node_runtime=node_root,
                native_runtime=native,
                target=target,
                libreoffice_version=versions[0],
                poppler_version=versions[1],
            )
        )
    staged = output.parent / "resources.new"
    report_progress(6, 6, "Checking output runtime; staging only when inputs changed")
    if valid_output_cache(output, target, node_root, assembled):
        print("  Reusing verified runtime output", flush=True)
        return output
    if staged.exists():
        shutil.rmtree(staged)
    staged.mkdir(parents=True)
    shutil.copytree(node_root, staged / "node", symlinks=True)
    shutil.copytree(
        ROOT / "artifact-tool",
        staged / "ruxex-artifact-tool",
        ignore=shutil.ignore_patterns("node_modules"),
    )
    for name in ("native", "bin", "licenses"):
        shutil.copytree(assembled / name, staged / name)
    shutil.copy2(manifest_path, staged / "runtime-manifest.json")
    manifest_file = staged / "runtime-manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    manifest["bundledInputs"] = {
        "nodeRuntimeSha256": tree_hash(staged / "node"),
        "artifactSdkSha256": tree_hash(staged / "ruxex-artifact-tool", exclude_node_modules=True),
    }
    write_json_if_changed(manifest_file, manifest)
    if output.exists():
        shutil.rmtree(output)
    staged.replace(output)
    shutil.rmtree(assembled)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--output", type=Path, default=ROOT / "target/artifact-runtime")
    args = parser.parse_args()
    try:
        print(prepare(args.cache.resolve(), args.output.resolve()))
    except (
        OSError,
        ValueError,
        RuntimeError,
        json.JSONDecodeError,
        subprocess.CalledProcessError,
        tarfile.TarError,
    ) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
