//! Reading and safely writing user text files.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::Serialize;

use crate::{
    encoding::{self, BINARY},
    error::{AppError, IoResultExt, Result},
};

/// Files above this size are refused rather than loaded into the editor.
pub const MAX_TEXT_FILE_BYTES: u64 = 64 * 1024 * 1024;
/// The same for files edited as bytes, which the hex editor draws by row.
pub const MAX_BINARY_FILE_BYTES: u64 = 16 * 1024 * 1024;

/// A file's contents and its modification time, which later tells us whether
/// something else changed the file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContents {
    /// The text; for a binary file, one character per byte.
    pub content: String,
    /// Milliseconds since the Unix epoch, if the platform reports it.
    pub modified: Option<u64>,
    /// The encoding the text was read with, or `binary`.
    pub encoding: String,
    pub bom: bool,
}

/// Reads `path` as text in the likeliest encoding, or as bytes.
pub fn read_text(path: &Path) -> Result<FileContents> {
    read(path, None)
}

/// Reads `path` as `wanted` (an encoding's name or `binary`); `None` detects.
pub fn read(path: &Path, wanted: Option<&str>) -> Result<FileContents> {
    let meta = fs::metadata(path).at(path)?;
    check_size(path, meta.len(), MAX_TEXT_FILE_BYTES)?;
    let bytes = fs::read(path).at(path)?;
    let decoded = match wanted {
        None => encoding::detect(&bytes),
        Some(name) => encoding::decode_as(&bytes, name).ok_or_else(|| {
            AppError::Encoding(format!(
                "{} cannot be read as {name} without losing data",
                path.display()
            ))
        })?,
    };
    if decoded.encoding == BINARY {
        check_size(path, meta.len(), MAX_BINARY_FILE_BYTES)?;
    }
    Ok(FileContents {
        content: decoded.content,
        modified: modified_ms(&meta),
        encoding: decoded.encoding,
        bom: decoded.bom,
    })
}

fn check_size(path: &Path, size: u64, limit: u64) -> Result<()> {
    if size > limit {
        return Err(AppError::TooLarge {
            path: path.to_path_buf(),
            size,
            limit,
        });
    }
    Ok(())
}

/// Writes `content` in the encoding the file was read with.
pub fn write_encoded(path: &Path, content: &str, name: &str, bom: bool) -> Result<()> {
    let bytes = encoding::encode(content, name, bom).map_err(|error| {
        AppError::Encoding(match error {
            encoding::EncodeError::Missing(char) => format!(
                "{} was not saved: {name} has no character \u{201c}{char}\u{201d} (U+{:04X}). Save it with another encoding, such as UTF-8.",
                path.display(),
                u32::from(char)
            ),
            encoding::EncodeError::Unknown => format!("unknown encoding: {name}"),
        })
    })?;
    write_atomic(path, &bytes)
}

/// The modification time of `path`, or `None` if it does not exist (or the
/// time is unavailable).
pub fn modified_time(path: &Path) -> Option<u64> {
    fs::metadata(path).ok().as_ref().and_then(modified_ms)
}

fn modified_ms(meta: &fs::Metadata) -> Option<u64> {
    let since_epoch = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    u64::try_from(since_epoch.as_millis()).ok()
}

/// Writes `contents` so that `path` always holds either the old or the new
/// contents, never a partial write: data goes to a temporary file in the same
/// directory, is flushed to disk, then renamed over the target.
///
/// Existing permissions are kept, and writing through a symlink updates the
/// file it points to instead of replacing the link.
/// Creates the folder `path`, whose parent must exist.
pub fn create_dir(path: &Path) -> Result<()> {
    fs::create_dir(path).at(path)?;
    Ok(())
}

/// Creates an empty file at `path`, never replacing an existing one.
pub fn create_new(path: &Path) -> Result<()> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .at(path)?;
    Ok(())
}

pub fn write_text_atomic(path: &Path, contents: &str) -> Result<()> {
    write_atomic(path, contents.as_bytes())
}

pub fn write_atomic(path: &Path, contents: &[u8]) -> Result<()> {
    let target = resolve_write_target(path)?;
    let dir = match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };

    let mut tmp = tempfile::Builder::new()
        .prefix(".jot-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .at(dir)?;
    tmp.write_all(contents).at(&target)?;
    tmp.as_file().sync_all().at(&target)?;
    if let Ok(meta) = fs::metadata(&target) {
        tmp.as_file()
            .set_permissions(meta.permissions())
            .at(&target)?;
    }
    tmp.persist(&target).map_err(|err| AppError::Io {
        path: target.clone(),
        source: err.error,
    })?;
    Ok(())
}

fn resolve_write_target(path: &Path) -> Result<PathBuf> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(path).at(path),
        _ => Ok(path.to_path_buf()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_a_folder_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new");
        create_dir(&path).unwrap();
        assert!(path.is_dir());
        assert!(create_dir(&path).is_err());
    }

    #[test]
    fn reads_utf8_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "héllo\r\nworld").unwrap();
        let file = read_text(&path).unwrap();
        assert_eq!(file.content, "héllo\r\nworld");
        assert_eq!(file.modified, modified_time(&path));
        assert!(file.modified.is_some());
    }

    #[test]
    fn modified_time_is_none_for_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(modified_time(&dir.path().join("nope")), None);
    }

    #[test]
    fn reads_and_writes_other_encodings_and_binaries() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, [0xFF, 0xFE, b'h', 0, b'i', 0]).unwrap();
        let file = read_text(&path).unwrap();
        assert_eq!(
            (file.content.as_str(), file.encoding.as_str(), file.bom),
            ("hi", "UTF-16LE", true)
        );
        write_encoded(&path, "ho", &file.encoding, file.bom).unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0xFF, 0xFE, b'h', 0, b'o', 0]);

        fs::write(&path, [0, 1, 0xFF]).unwrap();
        let file = read_text(&path).unwrap();
        assert_eq!(file.encoding, BINARY);
        write_encoded(&path, &file.content, BINARY, false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0, 1, 0xFF]);
    }

    #[test]
    fn leaves_the_file_alone_when_a_character_does_not_fit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "old").unwrap();
        let err = write_encoded(&path, "Ω", "windows-1251", false).unwrap_err();
        assert_eq!(err.kind(), "encoding");
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");
    }

    #[test]
    fn rejects_files_over_the_limit() {
        assert_eq!(
            check_size(Path::new("big"), 10, 5).unwrap_err().kind(),
            "tooLarge"
        );
        assert!(check_size(Path::new("big"), 10, 10).is_ok());
    }

    #[test]
    fn reports_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let err = read_text(&dir.path().join("nope.txt")).unwrap_err();
        assert_eq!(err.kind(), "notFound");
    }

    #[test]
    fn writes_new_and_overwrites_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        write_text_atomic(&path, "first").unwrap();
        write_text_atomic(&path, "second").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");
    }

    #[test]
    fn creates_an_empty_file_but_never_replaces_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new.txt");
        create_new(&path).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "");
        fs::write(&path, "kept").unwrap();
        assert!(create_new(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "kept");
    }

    #[test]
    fn leaves_no_temporary_files_behind() {
        let dir = tempfile::tempdir().unwrap();
        write_text_atomic(&dir.path().join("a.txt"), "x").unwrap();
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, vec!["a.txt"]);
    }

    #[cfg(unix)]
    #[test]
    fn preserves_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script.sh");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();

        write_text_atomic(&path, "new").unwrap();

        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o750);
    }

    #[cfg(unix)]
    #[test]
    fn writes_through_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.txt");
        let link = dir.path().join("link.txt");
        fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        write_text_atomic(&link, "new").unwrap();

        assert!(
            fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert_eq!(fs::read_to_string(&real).unwrap(), "new");
    }
}
