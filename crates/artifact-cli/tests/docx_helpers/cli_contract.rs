use super::*;

#[test]
fn docx_render_uses_betteroffice_without_the_managed_runtime() {
    let dir = temp_dir("docx-render-runtime");
    let input = write_docx(&dir);
    let output_dir = dir.join("pages");
    let output = Command::new(binary())
        .args([
            "docx",
            "helper",
            "render",
            "--input",
            input.to_str().unwrap(),
            "--output-dir",
            output_dir.to_str().unwrap(),
            "--dpi",
            "120",
        ])
        .env("RUXEX_RUNTIME_ROOT", "")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(String::from_utf8_lossy(&output.stdout).contains("BetterOffice"));
    assert!(output_dir.join("style-lint-1.png").is_file());
}

#[test]
fn docx_compare_uses_betteroffice_without_the_managed_runtime() {
    let dir = temp_dir("docx-compare-runtime");
    let before = write_docx(&dir);
    let after = dir.join("after.docx");
    fs::copy(&before, &after).unwrap();
    let output_dir = dir.join("comparison");
    let output = Command::new(binary())
        .args([
            "docx",
            "helper",
            "compare",
            "--before",
            before.to_str().unwrap(),
            "--after",
            after.to_str().unwrap(),
            "--output-dir",
            output_dir.to_str().unwrap(),
        ])
        .env("RUXEX_RUNTIME_ROOT", "")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["imageDiffAvailable"], true);
    assert!(output_dir.join("page-001-diff.png").is_file());
}

#[test]
fn unknown_docx_helper_is_a_structured_invalid_argument() {
    let output = run(&["docx", "helper", "not-registered", "--json"]);

    assert!(!output.status.success());
    let response: serde_json::Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"]["code"], "invalid_arguments");
}
