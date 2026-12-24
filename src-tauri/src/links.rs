//! What a Markdown document reaches outside itself: web addresses, opened in
//! the system's browser, and the images beside it.

use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
};

use base64::{Engine, engine::general_purpose::STANDARD};

use crate::error::{AppError, Result};

/// The largest image shown.
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// Only web and mail addresses: a document must not be able to start programs
/// or open local files with a click.
fn is_allowed(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    ["http://", "https://", "mailto:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme))
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub fn open(url: &str) -> Result<()> {
    if !is_allowed(url) {
        return Err(AppError::Unavailable(format!("cannot open {url}")));
    }
    // The address is one argument, never part of a shell command.
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new("xdg-open")
    };
    command
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(drop)
        .map_err(|err| AppError::Unavailable(format!("cannot open {url}: {err}")))
}

fn image_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "bmp" => Some("image/bmp"),
        _ => None,
    }
}

pub fn read_image(path: &Path) -> Result<String> {
    let unavailable = |why: &str| AppError::Unavailable(format!("{}: {why}", path.display()));
    let kind = image_type(path).ok_or_else(|| unavailable("not an image"))?;
    let size = fs::metadata(path)
        .map_err(|err| unavailable(&err.to_string()))?
        .len();
    if size > MAX_IMAGE_BYTES {
        return Err(unavailable("too large to show"));
    }
    let bytes = fs::read(path).map_err(|err| unavailable(&err.to_string()))?;
    Ok(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_web_and_mail_addresses() {
        assert!(is_allowed("https://example.com/a?b=1&c=2"));
        assert!(is_allowed("MAILTO:a@b.c"));
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "/usr/bin/true",
            "https://a b",
            "-a",
        ] {
            assert!(!is_allowed(url), "{url}");
        }
    }

    #[test]
    fn reads_images_only() {
        let dir = tempfile::tempdir().unwrap();
        let image = dir.path().join("a.PNG");
        fs::write(&image, [1, 2, 3]).unwrap();
        assert_eq!(read_image(&image).unwrap(), "data:image/png;base64,AQID");
        let text = dir.path().join("secret.txt");
        fs::write(&text, "x").unwrap();
        assert!(read_image(&text).is_err());
    }
}
