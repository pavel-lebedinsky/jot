//! Listing the contents of the open folder: one directory at a time for the
//! sidebar, and every file at once for Quick Open.

use std::{
    fs,
    path::{Path, PathBuf},
};

use ignore::WalkBuilder;
use serde::Serialize;

use crate::error::{IoResultExt, Result};

/// Never shown in the sidebar: version-control internals and Finder litter.
const ALWAYS_HIDDEN: &[&str] = &[".git", ".DS_Store"];

/// Quick Open stops collecting files after this many.
pub const MAX_LISTED_FILES: usize = 50_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    /// Paths relative to the root, always with `/` separators.
    pub files: Vec<String>,
    pub truncated: bool,
}

/// The entries of one directory: folders first, then files, each sorted
/// case-insensitively. Symlinks to folders count as folders.
pub fn list_dir(path: &Path) -> Result<Vec<DirEntry>> {
    let mut entries: Vec<DirEntry> = fs::read_dir(path)
        .at(path)?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            if ALWAYS_HIDDEN.contains(&name.as_str()) {
                return None;
            }
            let path = entry.path();
            let is_dir = fs::metadata(&path).is_ok_and(|meta| meta.is_dir());
            Some(DirEntry { name, path, is_dir })
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

/// Every file under `root` that a developer would want to open: hidden files
/// and anything matched by `.gitignore`/`.ignore` are skipped.
pub fn list_files(root: &Path, limit: usize) -> FileList {
    let mut list = FileList::default();
    for entry in walker(root).build().flatten() {
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        if list.files.len() == limit {
            list.truncated = true;
            break;
        }
        if let Some(relative) = relative_path(root, entry.path()) {
            list.files.push(relative);
        }
    }
    list
}

/// The shared directory walker for listing and searching. Ignore files are
/// honoured even outside a Git repository.
pub(crate) fn walker(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(true)
        .require_git(false)
        .follow_links(false)
        .sort_by_file_name(|a, b| a.cmp(b));
    builder
}

/// `path` relative to `root`, with `/` separators on every platform.
pub(crate) fn relative_path(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    Some(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree(files: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for file in files {
            let path = dir.path().join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }
        dir
    }

    #[test]
    fn lists_folders_first_then_files_case_insensitively() {
        let dir = tree(&[
            "b.txt",
            "A.txt",
            "zeta/x",
            "Alpha/x",
            ".DS_Store",
            ".git/HEAD",
        ]);
        let names: Vec<_> = list_dir(dir.path())
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.is_dir))
            .collect();
        assert_eq!(
            names,
            vec![
                ("Alpha".into(), true),
                ("zeta".into(), true),
                ("A.txt".into(), false),
                ("b.txt".into(), false),
            ]
        );
    }

    #[test]
    fn listing_a_missing_folder_fails() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            list_dir(&dir.path().join("gone")).unwrap_err().kind(),
            "notFound"
        );
    }

    #[test]
    fn lists_files_respecting_gitignore_and_hidden_files() {
        let dir = tree(&[
            ".gitignore",
            "src/main.rs",
            "src/lib.rs",
            "target/debug/jot",
            ".env",
            "README.md",
        ]);
        fs::write(dir.path().join(".gitignore"), "target/\n").unwrap();

        let list = list_files(dir.path(), 100);

        assert_eq!(list.files, vec!["README.md", "src/lib.rs", "src/main.rs"]);
        assert!(!list.truncated);
    }

    #[test]
    fn stops_at_the_limit() {
        let dir = tree(&["a", "b", "c"]);
        let list = list_files(dir.path(), 2);
        assert_eq!(list.files.len(), 2);
        assert!(list.truncated);
    }
}
