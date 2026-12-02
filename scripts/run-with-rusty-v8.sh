#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ruxex_manifest="$(
  cargo metadata --locked --format-version 1 --manifest-path "${repo_root}/src-tauri/Cargo.toml" |
    uv run --directory "${repo_root}" --managed-python --python 3.12 python -c 'import json, sys; print(next(package["manifest_path"] for package in json.load(sys.stdin)["packages"] if package["name"] == "ruxex"))'
)"
ruxex_root="$(dirname "${ruxex_manifest}")"
v8_setup="${ruxex_root}/scripts/download-rusty-v8.sh"
target="$(rustc -vV | sed -n 's/^host: //p')"

cargo fetch --locked --manifest-path "${ruxex_root}/crates/code-mode-host/Cargo.toml"

case "${target}" in
  aarch64-apple-darwin | aarch64-unknown-linux-gnu | aarch64-unknown-linux-musl | \
    x86_64-apple-darwin | x86_64-unknown-linux-gnu | x86_64-unknown-linux-musl)
    ;;
  *)
    if [[ "${1:-}" == "--download-only" ]]; then
      echo "Skipping Rusty V8 download: no sandboxed artifact is published for ${target}." >&2
      exit 0
    fi
    echo "No sandboxed Rusty V8 artifact is published for ${target}." >&2
    exit 1
    ;;
esac

if [[ ! -x "${v8_setup}" ]]; then
  echo "Pinned Ruxex dependency does not provide its Rusty V8 setup script: ${v8_setup}" >&2
  exit 1
fi

if [[ "${1:-}" == "--download-only" ]]; then
  if [[ "$#" -ne 1 ]]; then
    echo "--download-only cannot be combined with a command." >&2
    exit 2
  fi
  exec "${v8_setup}"
fi

if [[ "$#" -eq 0 ]]; then
  echo "Expected a command to run after preparing Rusty V8." >&2
  exit 2
fi

exec "${v8_setup}" -- "$@"
