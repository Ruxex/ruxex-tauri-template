use std::path::PathBuf;

fn package_version(manifest: &PathBuf) -> String {
    let contents = std::fs::read_to_string(manifest)
        .unwrap_or_else(|error| panic!("failed to read {}: {error}", manifest.display()));
    let mut in_package = false;
    for line in contents.lines() {
        let line = line.trim();
        if line.starts_with('[') && line.ends_with(']') {
            in_package = line == "[package]";
            continue;
        }
        if in_package
            && let Some((key, value)) = line.split_once('=')
            && key.trim() == "version"
        {
            return value.trim().trim_matches('"').to_string();
        }
    }
    panic!("package version not found in {}", manifest.display());
}

fn main() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for (env_name, relative_manifest) in [
        (
            "RUXEX_OFFICE_FILES_VERSION",
            "../crates/artifact-cli/Cargo.toml",
        ),
        (
            "RUXEX_ARTIFACTS_ENGINE_VERSION",
            "../crates/artifact-engine/Cargo.toml",
        ),
    ] {
        let manifest = manifest_dir.join(relative_manifest);
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!(
            "cargo:rustc-env={env_name}={}",
            package_version(&manifest)
        );
    }
    tauri_build::build();
}
