//! The single error type returned by backend operations and Tauri commands.

use std::path::{Path, PathBuf};

use serde::{Serialize, Serializer, ser::SerializeStruct};

pub type Result<T, E = AppError> = std::result::Result<T, E>;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{}: {source}", path.display())]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("{} is not UTF-8 text", path.display())]
    NotUtf8 { path: PathBuf },

    #[error("{} is too large to open ({size} bytes; the limit is {limit} bytes)", path.display())]
    TooLarge {
        path: PathBuf,
        size: u64,
        limit: u64,
    },

    #[error("invalid buffer id {0:?}")]
    InvalidBufferId(String),

    #[error("could not encode session data: {0}")]
    Json(#[from] serde_json::Error),

    #[error("background task failed: {0}")]
    Task(String),

    #[error("invalid search pattern: {0}")]
    InvalidPattern(String),

    #[error("{0}")]
    Unavailable(String),

    #[error("{0}")]
    Encoding(String),

    #[error("window error: {0}")]
    Window(#[from] tauri::Error),
}

impl AppError {
    /// A stable, machine-readable error code for the frontend.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Io { source, .. } if source.kind() == std::io::ErrorKind::NotFound => "notFound",
            Self::Io { .. } => "io",
            Self::NotUtf8 { .. } => "notUtf8",
            Self::TooLarge { .. } => "tooLarge",
            Self::InvalidBufferId(_) => "invalidBufferId",
            Self::Json(_) => "json",
            Self::Task(_) => "task",
            Self::InvalidPattern(_) => "invalidPattern",
            Self::Unavailable(_) => "unavailable",
            Self::Encoding(_) => "encoding",
            Self::Window(_) => "window",
        }
    }
}

/// Errors cross the IPC boundary as `{ kind, message }`.
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut out = serializer.serialize_struct("AppError", 2)?;
        out.serialize_field("kind", self.kind())?;
        out.serialize_field("message", &self.to_string())?;
        out.end()
    }
}

/// Attaches the offending path to `std::io` errors.
pub(crate) trait IoResultExt<T> {
    fn at(self, path: &Path) -> Result<T>;
}

impl<T> IoResultExt<T> for std::io::Result<T> {
    fn at(self, path: &Path) -> Result<T> {
        self.map_err(|source| AppError::Io {
            path: path.to_path_buf(),
            source,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_kind_and_message() {
        let err = AppError::NotUtf8 {
            path: PathBuf::from("/tmp/a.bin"),
        };
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["kind"], "notUtf8");
        assert_eq!(json["message"], "/tmp/a.bin is not UTF-8 text");
    }

    #[test]
    fn not_found_has_its_own_kind() {
        let err = std::fs::read("/definitely/not/here")
            .at(Path::new("/definitely/not/here"))
            .unwrap_err();
        assert_eq!(err.kind(), "notFound");
    }
}
