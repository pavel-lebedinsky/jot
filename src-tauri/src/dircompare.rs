//! Comparing two or three folders: which files exist where, and which of
//! them have the same contents.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::{
    error::{AppError, Result},
    workspace::{relative_path, walker},
};

/// Stops listing after this many distinct files.
pub const MAX_COMPARED_FILES: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparedFile {
    /// Relative to each root, with `/` separators.
    pub path: String,
    /// One entry per root: `None` where the file is missing; otherwise a
    /// group number, equal numbers meaning identical contents.
    pub groups: Vec<Option<u32>>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderComparison {
    /// Sorted by path.
    pub files: Vec<ComparedFile>,
    pub truncated: bool,
}

/// Compares the files under each of `roots` (two or three of them), skipping
/// hidden files and anything ignored by `.gitignore`, as the sidebar does.
pub fn compare(roots: &[PathBuf], limit: usize) -> Result<FolderComparison> {
    if !(2..=3).contains(&roots.len()) {
        return Err(AppError::Unavailable(
            "only two or three folders can be compared".into(),
        ));
    }
    let mut present: BTreeMap<String, Vec<bool>> = BTreeMap::new();
    let mut truncated = false;
    for (index, root) in roots.iter().enumerate() {
        if !root.is_dir() {
            return Err(AppError::Unavailable(format!(
                "{} is not a folder",
                root.display()
            )));
        }
        for entry in walker(root).build().flatten() {
            if !entry.file_type().is_some_and(|kind| kind.is_file()) {
                continue;
            }
            let Some(relative) = relative_path(root, entry.path()) else {
                continue;
            };
            if !present.contains_key(&relative) && present.len() == limit {
                truncated = true;
                continue;
            }
            present
                .entry(relative)
                .or_insert_with(|| vec![false; roots.len()])[index] = true;
        }
    }

    let files = present
        .into_iter()
        .map(|(path, present)| {
            let paths: Vec<Option<PathBuf>> = present
                .iter()
                .zip(roots)
                .map(|(here, root)| here.then(|| root.join(&path)))
                .collect();
            ComparedFile {
                groups: group_by_contents(&paths),
                path,
            }
        })
        .collect();
    Ok(FolderComparison { files, truncated })
}

/// Numbers the files so that identical ones share a number. A file that
/// cannot be read is treated as different from everything else.
fn group_by_contents(paths: &[Option<PathBuf>]) -> Vec<Option<u32>> {
    let mut groups: Vec<Option<u32>> = Vec::with_capacity(paths.len());
    let mut representatives: Vec<&Path> = Vec::new();
    for path in paths {
        let Some(path) = path else {
            groups.push(None);
            continue;
        };
        let found = representatives
            .iter()
            .position(|other| same_contents(other, path).unwrap_or(false));
        let group = found.unwrap_or_else(|| {
            representatives.push(path);
            representatives.len() - 1
        });
        groups.push(Some(u32::try_from(group).unwrap_or(u32::MAX)));
    }
    groups
}

fn same_contents(a: &Path, b: &Path) -> std::io::Result<bool> {
    if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
        return Ok(false);
    }
    let mut a = BufReader::new(File::open(a)?);
    let mut b = BufReader::new(File::open(b)?);
    let mut buffer_a = [0u8; 64 * 1024];
    let mut buffer_b = [0u8; 64 * 1024];
    loop {
        let read = a.read(&mut buffer_a)?;
        if read == 0 {
            // Same length, so `b` is at its end too.
            return Ok(true);
        }
        b.read_exact(&mut buffer_b[..read])?;
        if buffer_a[..read] != buffer_b[..read] {
            return Ok(false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, contents) in files {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }
        dir
    }

    fn summary(comparison: &FolderComparison) -> Vec<(&str, Vec<Option<u32>>)> {
        comparison
            .files
            .iter()
            .map(|file| (file.path.as_str(), file.groups.clone()))
            .collect()
    }

    #[test]
    fn compares_two_folders() {
        let left = folder(&[
            ("same.txt", "x"),
            ("changed.txt", "old"),
            ("sub/only-left.txt", "l"),
        ]);
        let right = folder(&[
            ("same.txt", "x"),
            ("changed.txt", "new"),
            ("only-right.txt", "r"),
        ]);

        let result = compare(&[left.path().into(), right.path().into()], 100).unwrap();

        assert_eq!(
            summary(&result),
            vec![
                ("changed.txt", vec![Some(0), Some(1)]),
                ("only-right.txt", vec![None, Some(0)]),
                ("same.txt", vec![Some(0), Some(0)]),
                ("sub/only-left.txt", vec![Some(0), None]),
            ]
        );
        assert!(!result.truncated);
    }

    #[test]
    fn groups_identical_files_among_three_folders() {
        let a = folder(&[("f", "one"), ("g", "same")]);
        let b = folder(&[("f", "two"), ("g", "same")]);
        let c = folder(&[("f", "one"), ("g", "same")]);

        let result = compare(&[a.path().into(), b.path().into(), c.path().into()], 100).unwrap();

        assert_eq!(
            summary(&result),
            vec![
                ("f", vec![Some(0), Some(1), Some(0)]),
                ("g", vec![Some(0), Some(0), Some(0)]),
            ]
        );
    }

    #[test]
    fn files_of_equal_size_are_compared_byte_by_byte() {
        let a = folder(&[("f", "abcd")]);
        let b = folder(&[("f", "abce")]);
        let result = compare(&[a.path().into(), b.path().into()], 100).unwrap();
        assert_eq!(result.files[0].groups, vec![Some(0), Some(1)]);
    }

    #[test]
    fn skips_ignored_and_hidden_files() {
        let a = folder(&[(".gitignore", "build/\n"), ("build/out", "1"), ("src", "s")]);
        let b = folder(&[("build/out", "2"), ("src", "s")]);
        let result = compare(&[a.path().into(), b.path().into()], 100).unwrap();
        let paths: Vec<_> = result.files.iter().map(|f| f.path.as_str()).collect();
        // `b` has no ignore file, so its build output is listed.
        assert_eq!(paths, vec!["build/out", "src"]);
        assert_eq!(result.files[0].groups, vec![None, Some(0)]);
    }

    #[test]
    fn stops_at_the_limit() {
        let a = folder(&[("a", "1"), ("b", "1"), ("c", "1")]);
        let b = folder(&[("a", "1")]);
        let result = compare(&[a.path().into(), b.path().into()], 2).unwrap();
        assert_eq!(result.files.len(), 2);
        assert!(result.truncated);
    }

    #[test]
    fn rejects_files_and_wrong_counts() {
        let a = folder(&[("f", "1")]);
        let file = a.path().join("f");
        assert!(compare(&[a.path().into()], 10).is_err());
        assert!(compare(&[a.path().into(), file], 10).is_err());
    }
}
