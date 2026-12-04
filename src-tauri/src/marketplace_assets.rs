use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use ruxex::provider::transport::{ClientRouteClass, HttpClientFactory, OutboundProxyPolicy};
use url::Url;

use crate::desktop::ruxex_home;
use crate::error::{CommandResult, DesktopAppServerErrorKind, command_error};
use crate::platform;

const MARKETPLACE_ASSET_MAX_BYTES: usize = 8 * 1024 * 1024;
const MARKETPLACE_ASSET_TIMEOUT: Duration = Duration::from_secs(10);

#[tauri::command]
pub(crate) async fn read_local_marketplace_asset(path: String) -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(move || read_local_marketplace_asset_sync(path))
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to read local marketplace asset on a blocking worker: {error}"),
            )
        })?
}

fn read_local_marketplace_asset_sync(path: String) -> CommandResult<String> {
    let requested = PathBuf::from(path);
    let home =
        ruxex_home().map_err(|error| command_error(DesktopAppServerErrorKind::Lifecycle, error))?;
    let user_home = dirs::home_dir().ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            "failed to resolve user home directory",
        )
    })?;
    let workspace = std::env::current_dir().map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Lifecycle,
            format!("failed to resolve workspace root: {error}"),
        )
    })?;
    read_marketplace_asset_file_from_roots(
        &requested,
        &[home.as_path(), user_home.as_path(), workspace.as_path()],
    )
    .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))
}

pub(super) fn read_marketplace_asset_file_from_roots(
    requested: &Path,
    roots: &[&Path],
) -> Result<String, String> {
    if !requested.is_absolute() {
        return Err("marketplace image path must be absolute".to_string());
    }
    let metadata = fs::symlink_metadata(requested)
        .map_err(|error| format!("marketplace image path cannot be opened: {error}"))?;
    if metadata.file_type().is_symlink() || !metadata.file_type().is_file() {
        return Err("marketplace image path must be a regular file".to_string());
    }
    if metadata.len() > MARKETPLACE_ASSET_MAX_BYTES as u64 {
        return Err("marketplace image exceeds the size limit".to_string());
    }
    let canonical = requested
        .canonicalize()
        .map_err(|error| format!("marketplace image path cannot be resolved: {error}"))?;
    let canonical_roots = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect::<Vec<_>>();
    let root_refs = canonical_roots
        .iter()
        .map(PathBuf::as_path)
        .collect::<Vec<_>>();
    if !platform::is_path_under_any_root(&canonical, &root_refs) {
        return Err("marketplace image path is outside an allowed root".to_string());
    }
    let bytes = fs::read(&canonical)
        .map_err(|error| format!("failed to read marketplace image: {error}"))?;
    if bytes.len() > MARKETPLACE_ASSET_MAX_BYTES {
        return Err("marketplace image exceeds the size limit".to_string());
    }
    let mime = detect_marketplace_image_mime(&bytes)
        .ok_or_else(|| "marketplace image type is not supported".to_string())?;
    if mime == "image/svg+xml" {
        validate_marketplace_svg(&bytes)?;
    }
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[tauri::command]
pub(crate) async fn read_marketplace_asset(url: String) -> CommandResult<String> {
    let requested_url = validate_marketplace_asset_url(&url).ok_or_else(|| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            "marketplace image URL is not allowed",
        )
    })?;
    let client_factory = HttpClientFactory::new(OutboundProxyPolicy::ReqwestDefault);
    let client = client_factory
        .build_client_without_request_logging(requested_url.as_str(), ClientRouteClass::Other)
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to initialize marketplace image client: {error}"),
            )
        })?;
    let response = client
        .get(requested_url.as_str())
        .timeout(MARKETPLACE_ASSET_TIMEOUT)
        .send()
        .await
        .map_err(|error| {
            command_error(
                DesktopAppServerErrorKind::Initialization,
                format!("failed to fetch marketplace image: {error}"),
            )
        })?;
    if !response.status().is_success()
        || validate_marketplace_asset_url(response.url().as_str()).is_none()
    {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "marketplace image response is not allowed",
        ));
    }
    let content_length = response.content_length();
    if content_length.is_some_and(|length| length > MARKETPLACE_ASSET_MAX_BYTES as u64) {
        return Err(command_error(
            DesktopAppServerErrorKind::Initialization,
            "marketplace image exceeds the size limit",
        ));
    }

    let declared_content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let response_url = response.url().as_str().to_string();
    let status_success = response.status().is_success();
    let mut bytes = Vec::new();
    let mut response = response;
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        command_error(
            DesktopAppServerErrorKind::Initialization,
            format!("failed to read marketplace image: {error}"),
        )
    })? {
        append_marketplace_asset_chunk(&mut bytes, &chunk)
            .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))?;
    }
    validate_marketplace_asset_response(
        status_success,
        &response_url,
        content_length,
        declared_content_type.as_deref(),
        &bytes,
    )
    .map_err(|error| command_error(DesktopAppServerErrorKind::Initialization, error))
}

fn validate_marketplace_asset_response(
    status_success: bool,
    response_url: &str,
    content_length: Option<u64>,
    declared_content_type: Option<&str>,
    bytes: &[u8],
) -> Result<String, String> {
    if !status_success || validate_marketplace_asset_url(response_url).is_none() {
        return Err("marketplace image response is not allowed".to_string());
    }
    if content_length.is_some_and(|length| length > MARKETPLACE_ASSET_MAX_BYTES as u64)
        || bytes.len() > MARKETPLACE_ASSET_MAX_BYTES
    {
        return Err("marketplace image exceeds the size limit".to_string());
    }

    let declared_mime = declared_content_type
        .and_then(|value| value.split(';').next())
        .map(str::trim)
        .map(str::to_ascii_lowercase);
    let detected_mime = detect_marketplace_image_mime(bytes);
    let mime = detected_mime.or_else(|| {
        declared_mime
            .as_deref()
            .filter(|mime| is_allowed_marketplace_image_mime(mime))
    });
    let Some(mime) = mime else {
        return Err("marketplace image type is not supported".to_string());
    };
    if let Some(declared_mime) = declared_mime.as_deref()
        && is_allowed_marketplace_image_mime(declared_mime)
        && declared_mime != mime
    {
        return Err("marketplace image content type is inconsistent".to_string());
    }
    if mime == "image/svg+xml" {
        validate_marketplace_svg(bytes)?;
    }

    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

fn append_marketplace_asset_chunk(contents: &mut Vec<u8>, chunk: &[u8]) -> Result<(), String> {
    if contents.len().saturating_add(chunk.len()) > MARKETPLACE_ASSET_MAX_BYTES {
        return Err("marketplace image exceeds the size limit".to_string());
    }
    contents.extend_from_slice(chunk);
    Ok(())
}

pub(super) fn validate_marketplace_asset_url(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some("github.com") | Some("raw.githubusercontent.com")
        )
        || url.username() != ""
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path().contains('%')
        || url.path().contains('\\')
    {
        return None;
    }
    let segments = url.path_segments()?.collect::<Vec<_>>();
    if segments.len() < 4
        || segments.iter().any(|segment| {
            segment.is_empty()
                || *segment == "."
                || *segment == ".."
                || segment.chars().any(|character| character.is_control())
        })
    {
        return None;
    }
    Some(url)
}

pub(super) fn is_allowed_marketplace_image_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/avif" | "image/gif" | "image/jpeg" | "image/png" | "image/svg+xml" | "image/webp"
    )
}

pub(super) fn detect_marketplace_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && [b"avif".as_slice(), b"avis", b"mif1", b"msf1"]
            .iter()
            .any(|brand| &bytes[8..12] == *brand)
    {
        return Some("image/avif");
    }
    let text = std::str::from_utf8(bytes)
        .ok()?
        .trim_start_matches('\u{feff}')
        .trim_start();
    if text.starts_with("<svg") || (text.starts_with("<?xml") && text.contains("<svg")) {
        return Some("image/svg+xml");
    }
    None
}

pub(super) fn validate_marketplace_svg(bytes: &[u8]) -> Result<(), String> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| "marketplace SVG is not valid UTF-8".to_string())?;
    let lower = text.to_ascii_lowercase();
    if !lower.contains("<svg")
        || [
            "<!doctype",
            "<!entity",
            "<script",
            "<foreignobject",
            "<iframe",
            "<object",
            "<embed",
            "<audio",
            "<video",
            "javascript:",
            "data:",
            "href=",
            "onload=",
            "onerror=",
            "onclick=",
        ]
        .iter()
        .any(|marker| lower.contains(marker))
        || contains_unsafe_marketplace_svg_url_reference(&lower)
    {
        return Err("marketplace SVG contains unsafe content".to_string());
    }
    Ok(())
}

fn contains_unsafe_marketplace_svg_url_reference(text: &str) -> bool {
    let mut remaining = text;
    while let Some((_, after_url)) = remaining.split_once("url(") {
        let Some((reference, after_reference)) = after_url.split_once(')') else {
            return true;
        };
        let Some(fragment) = reference.trim().strip_prefix('#') else {
            return true;
        };
        if fragment.is_empty()
            || !fragment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
        {
            return true;
        }
        remaining = after_reference;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::{
        append_marketplace_asset_chunk, detect_marketplace_image_mime,
        read_local_marketplace_asset_sync, read_marketplace_asset_file_from_roots,
        validate_marketplace_asset_response, validate_marketplace_asset_url,
        validate_marketplace_svg,
    };
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("ruxex-marketplace-{label}-{suffix}"));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn remote_asset_response_requires_success_and_an_allowed_final_url() {
        let error = validate_marketplace_asset_response(
            false,
            "https://raw.githubusercontent.com/acme/plugin/main/logo.png",
            Some(8),
            Some("image/png"),
            b"\x89PNG\r\n\x1a\n",
        )
        .unwrap_err();
        assert!(error.contains("response is not allowed"));

        let error = validate_marketplace_asset_response(
            true,
            "https://example.com/logo.png",
            Some(8),
            Some("image/png"),
            b"\x89PNG\r\n\x1a\n",
        )
        .unwrap_err();
        assert!(error.contains("response is not allowed"));
    }

    #[test]
    fn remote_asset_response_rejects_size_and_content_type_mismatches() {
        let final_url = "https://raw.githubusercontent.com/acme/plugin/main/logo.png";
        let too_large = vec![b'x'; 8 * 1024 * 1024 + 1];
        let error = validate_marketplace_asset_response(
            true,
            final_url,
            None,
            Some("image/png"),
            &too_large,
        )
        .unwrap_err();
        assert!(error.contains("size limit"));

        let error = validate_marketplace_asset_response(
            true,
            final_url,
            Some(8 * 1024 * 1024 + 1),
            Some("image/png"),
            b"",
        )
        .unwrap_err();
        assert!(error.contains("size limit"));

        let error = validate_marketplace_asset_response(
            true,
            final_url,
            Some(8),
            Some("image/jpeg"),
            b"\x89PNG\r\n\x1a\n",
        )
        .unwrap_err();
        assert!(error.contains("content type is inconsistent"));
    }

    #[test]
    fn remote_asset_response_accepts_a_supported_image() {
        let data_url = validate_marketplace_asset_response(
            true,
            "https://raw.githubusercontent.com/acme/plugin/main/logo.png",
            Some(8),
            Some("image/png; charset=binary"),
            b"\x89PNG\r\n\x1a\n",
        )
        .unwrap();

        assert_eq!(data_url, "data:image/png;base64,iVBORw0KGgo=");
    }

    #[test]
    fn remote_asset_body_stops_at_the_size_limit() {
        let mut contents = vec![b'x'; 8 * 1024 * 1024];

        let error = append_marketplace_asset_chunk(&mut contents, b"x").unwrap_err();

        assert!(error.contains("size limit"));
        assert_eq!(contents.len(), 8 * 1024 * 1024);
    }

    #[test]
    fn local_asset_reader_checks_roots_types_and_svg_safety() {
        let root = temp_dir("local");
        let png = root.join("logo.png");
        fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
        let data_url = read_marketplace_asset_file_from_roots(&png, &[&root]).unwrap();
        assert_eq!(data_url, "data:image/png;base64,iVBORw0KGgo=");

        let unsafe_svg = root.join("unsafe.svg");
        fs::write(&unsafe_svg, b"<svg><script>alert(1)</script></svg>").unwrap();
        assert!(read_marketplace_asset_file_from_roots(&unsafe_svg, &[&root]).is_err());

        let safe_svg = root.join("safe.svg");
        fs::write(
            &safe_svg,
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect /></svg>",
        )
        .unwrap();
        assert!(read_marketplace_asset_file_from_roots(&safe_svg, &[&root]).is_ok());

        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        let outside_file = outside.join("logo.png");
        fs::write(&outside_file, b"\x89PNG\r\n\x1a\n").unwrap();
        assert!(
            read_marketplace_asset_file_from_roots(&outside_file, &[&root.join("missing")])
                .is_err()
        );
        assert!(
            read_marketplace_asset_file_from_roots(std::path::Path::new("relative.png"), &[&root])
                .is_err()
        );

        let unsupported = root.join("notes.txt");
        fs::write(&unsupported, b"hello").unwrap();
        assert!(read_marketplace_asset_file_from_roots(&unsupported, &[&root]).is_err());
        #[cfg(unix)]
        {
            let symlink = root.join("linked.png");
            std::os::unix::fs::symlink(&png, &symlink).unwrap();
            assert!(read_marketplace_asset_file_from_roots(&symlink, &[&root]).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn local_asset_command_reads_from_the_desktop_home_and_rejects_outside_files() {
        let _home_lock = crate::desktop::TEST_RUXEX_HOME_LOCK.lock().unwrap();
        let home = temp_dir("command-home");
        let _home_override = crate::desktop::TestRuxexHomeOverride::set(&home);
        let png = home.join("assets/logo.png");
        fs::create_dir_all(png.parent().unwrap()).unwrap();
        fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
        assert_eq!(
            read_local_marketplace_asset_sync(png.display().to_string()).unwrap(),
            "data:image/png;base64,iVBORw0KGgo="
        );

        let outside = temp_dir("command-outside");
        let outside_png = outside.join("logo.png");
        fs::write(&outside_png, b"\x89PNG\r\n\x1a\n").unwrap();
        let error =
            read_local_marketplace_asset_sync(outside_png.display().to_string()).unwrap_err();
        assert!(error.message.contains("outside an allowed root"));

        drop(_home_override);
        fs::remove_dir_all(outside).unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn marketplace_urls_and_image_signatures_reject_ambiguous_inputs() {
        for allowed in [
            "https://github.com/acme/plugin/assets/logo.png",
            "https://raw.githubusercontent.com/acme/plugin/main/logo.png",
        ] {
            assert!(validate_marketplace_asset_url(allowed).is_some());
        }
        for rejected in [
            "http://github.com/acme/plugin/logo.png",
            "https://example.com/acme/plugin/logo.png",
            "https://user@github.com/acme/plugin/logo.png",
            "https://github.com/acme/plugin/logo.png?raw=1",
            "https://github.com/acme/plugin/%2e%2e/logo.png",
            "https://github.com/acme/plugin",
        ] {
            assert!(
                validate_marketplace_asset_url(rejected).is_none(),
                "{rejected}"
            );
        }
        assert_eq!(detect_marketplace_image_mime(b"GIF89a"), Some("image/gif"));
        assert_eq!(detect_marketplace_image_mime(b"GIF87a"), Some("image/gif"));
        assert_eq!(
            detect_marketplace_image_mime(b"\xff\xd8\xff"),
            Some("image/jpeg")
        );
        assert_eq!(
            detect_marketplace_image_mime(b"RIFF0000WEBP"),
            Some("image/webp")
        );
        assert_eq!(
            detect_marketplace_image_mime(b"0000ftypavif"),
            Some("image/avif")
        );
        assert_eq!(
            detect_marketplace_image_mime(b"\xef\xbb\xbf  <svg />"),
            Some("image/svg+xml")
        );
        assert_eq!(detect_marketplace_image_mime(&[0xff]), None);
        assert!(validate_marketplace_svg(b"<svg></svg>").is_ok());
        assert!(validate_marketplace_svg(b"<svg><rect fill=\"url(#gradient)\" /></svg>").is_ok());
        for unsafe_svg in [
            b"plain text".as_slice(),
            b"<svg onload=\"x\" />",
            b"<svg href=\"x\" />",
            b"<svg>url(https://example.com/image.svg)</svg>",
        ] {
            assert!(validate_marketplace_svg(unsafe_svg).is_err());
        }
    }
}
