//! `git status`: which files differ from the last commit, and where the
//! current branch stands relative to its upstream.

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;

use super::runner::{self, DEFAULT_TIMEOUT};
use crate::error::Result;

/// Status lists stop here, to keep huge working trees responsive.
pub const MAX_FILES: usize = 20_000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// `None` when `HEAD` is detached.
    pub name: Option<String>,
    /// `None` before the first commit.
    pub oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// Relative to the repository root, with `/` separators. Folders (only
    /// ever untracked or ignored ones) end in `/`.
    pub path: String,
    /// Git's two-letter code: index state, then working-tree state, `.` for
    /// unchanged. `??` is untracked, `!!` ignored.
    pub xy: String,
    pub renamed_from: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    /// The repository's top folder, spelled like the folder that was asked about.
    pub root: PathBuf,
    pub branch: Branch,
    pub files: Vec<ChangedFile>,
    pub truncated: bool,
    /// A merge is waiting to be committed.
    pub merging: bool,
}

/// What looking for a repository in a folder found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Detection {
    Repository(RepoStatus),
    /// The folder is not in a repository.
    NotRepository,
    /// Git cannot be used: missing, too old, or refusing the folder (say, for its owner).
    Unavailable {
        reason: String,
    },
}

/// What is in the repository containing `folder`, if there is one.
pub fn status(folder: &Path) -> Result<Detection> {
    if let Err(reason) = runner::availability() {
        return Ok(Detection::Unavailable {
            reason: reason.clone(),
        });
    }
    let top = match runner::run(folder, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => top,
        Err(error) if !folder.is_dir() || error.to_string().contains("not a git repository") => {
            return Ok(Detection::NotRepository);
        }
        Err(error) => {
            return Ok(Detection::Unavailable {
                reason: error.to_string(),
            });
        }
    };
    let root = root_as_spelled(folder, Path::new(top.trim_end()));

    let output = runner::run_bytes(
        folder,
        &[
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--ignored=matching",
        ],
        DEFAULT_TIMEOUT,
    )?;
    let (branch, mut files) = parse(&String::from_utf8_lossy(&output));
    let truncated = files.len() > MAX_FILES;
    files.truncate(MAX_FILES);
    Ok(Detection::Repository(RepoStatus {
        merging: super::commit::is_merging(Path::new(top.trim_end())),
        root,
        branch,
        files,
        truncated,
    }))
}

/// Git reports the real path of the top folder; the file tree uses the
/// folder as it was opened (through symlinks, say). Climbs from `folder` as
/// many levels as it lies below the top.
fn root_as_spelled(folder: &Path, top: &Path) -> PathBuf {
    let depth = fs::canonicalize(folder)
        .ok()
        .zip(fs::canonicalize(top).ok())
        .and_then(|(folder, top)| {
            folder
                .strip_prefix(&top)
                .ok()
                .map(|below| below.components().count())
        });
    let Some(depth) = depth else {
        return top.to_path_buf();
    };
    let mut root = folder;
    for _ in 0..depth {
        match root.parent() {
            Some(parent) => root = parent,
            None => return top.to_path_buf(),
        }
    }
    root.to_path_buf()
}

/// Parses `status --porcelain=v2 -z --branch` output.
fn parse(text: &str) -> (Branch, Vec<ChangedFile>) {
    let mut branch = Branch::default();
    let mut files = Vec::new();
    let mut tokens = text.split('\0');
    while let Some(token) = tokens.next() {
        let Some(kind) = token.chars().next() else {
            continue;
        };
        match kind {
            '#' => header(&mut branch, token),
            // Ordinary change: `1 XY sub mH mI mW hH hI path`.
            '1' => {
                let fields: Vec<&str> = token.splitn(9, ' ').collect();
                if let [_, xy, .., path] = fields[..] {
                    files.push(entry(path, xy, None));
                }
            }
            // Rename or copy: `2 XY sub mH mI mW hH hI Xscore path`, then the
            // original path as its own token.
            '2' => {
                let fields: Vec<&str> = token.splitn(10, ' ').collect();
                let original = tokens.next().map(str::to_owned);
                if let [_, xy, .., path] = fields[..] {
                    files.push(entry(path, xy, original));
                }
            }
            // Unmerged: `u XY sub m1 m2 m3 mW h1 h2 h3 path`.
            'u' => {
                let fields: Vec<&str> = token.splitn(11, ' ').collect();
                if let [_, xy, .., path] = fields[..] {
                    files.push(entry(path, xy, None));
                }
            }
            '?' => files.push(entry(&token[2..], "??", None)),
            '!' => files.push(entry(&token[2..], "!!", None)),
            _ => {}
        }
    }
    (branch, files)
}

fn entry(path: &str, xy: &str, renamed_from: Option<String>) -> ChangedFile {
    ChangedFile {
        path: path.to_owned(),
        xy: xy.to_owned(),
        renamed_from,
    }
}

fn header(branch: &mut Branch, line: &str) {
    let Some((key, value)) = line
        .strip_prefix("# ")
        .and_then(|rest| rest.split_once(' '))
    else {
        return;
    };
    match key {
        "branch.oid" => branch.oid = (value != "(initial)").then(|| value.to_owned()),
        "branch.head" => branch.name = (value != "(detached)").then(|| value.to_owned()),
        "branch.upstream" => branch.upstream = Some(value.to_owned()),
        // `+3 -1`: commits ahead of and behind the upstream.
        "branch.ab" => {
            let mut counts = value
                .split(' ')
                .map(|count| count.trim_start_matches(['+', '-']).parse().unwrap_or(0));
            branch.ahead = counts.next().unwrap_or(0);
            branch.behind = counts.next().unwrap_or(0);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{commit_all, repo};

    fn repository(folder: &Path) -> RepoStatus {
        match status(folder).unwrap() {
            Detection::Repository(found) => found,
            other => panic!("expected a repository, got {other:?}"),
        }
    }

    fn paths(files: &[ChangedFile]) -> Vec<(&str, &str)> {
        files
            .iter()
            .map(|file| (file.path.as_str(), file.xy.as_str()))
            .collect()
    }

    #[test]
    fn parses_every_kind_of_line() {
        let sample = [
            "# branch.oid 1234abcd",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaaa bbbb src/a b.rs",
            "2 R. N... 100644 100644 100644 aaaa bbbb R100 new.rs",
            "old.rs",
            "u UU N... 100644 100644 100644 100644 aaaa bbbb cccc both.rs",
            "? notes.txt",
            "! target/",
            "",
        ]
        .join("\0");

        let (branch, files) = parse(&sample);

        assert_eq!(
            branch,
            Branch {
                name: Some("main".into()),
                oid: Some("1234abcd".into()),
                upstream: Some("origin/main".into()),
                ahead: 2,
                behind: 1,
            }
        );
        assert_eq!(
            paths(&files),
            vec![
                ("src/a b.rs", ".M"),
                ("new.rs", "R."),
                ("both.rs", "UU"),
                ("notes.txt", "??"),
                ("target/", "!!"),
            ]
        );
        assert_eq!(files[1].renamed_from.as_deref(), Some("old.rs"));
    }

    #[test]
    fn parses_detached_heads_and_new_repositories() {
        let (branch, files) = parse("# branch.oid (initial)\0# branch.head (detached)\0");
        assert_eq!(branch.name, None);
        assert_eq!(branch.oid, None);
        assert_eq!(branch.ahead, 0);
        assert!(files.is_empty());
    }

    #[test]
    fn reports_a_real_repository() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join(".gitignore"), "build/\n").unwrap();
        fs::write(root.join("kept.txt"), "1\n").unwrap();
        fs::write(root.join("changed.txt"), "1\n").unwrap();
        fs::write(root.join("old name.txt"), "same content\n").unwrap();
        commit_all(root, "first");

        fs::write(root.join("changed.txt"), "2\n").unwrap();
        fs::create_dir_all(root.join("build")).unwrap();
        fs::write(root.join("build/out.o"), "x").unwrap();
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/new.txt"), "n").unwrap();
        crate::git::run(root, &["mv", "old name.txt", "new name.txt"]).unwrap();

        let status = repository(root);

        assert_eq!(status.root, root);
        assert!(status.branch.name.is_some());
        assert!(status.branch.oid.is_some());
        assert_eq!(status.branch.upstream, None);
        assert!(!status.truncated);
        let mut found = paths(&status.files);
        found.sort_unstable();
        assert_eq!(
            found,
            vec![
                ("build/", "!!"),
                ("changed.txt", ".M"),
                ("new name.txt", "R."),
                ("sub/new.txt", "??"),
            ]
        );
        let renamed = status
            .files
            .iter()
            .find(|file| file.path == "new name.txt")
            .unwrap();
        assert_eq!(renamed.renamed_from.as_deref(), Some("old name.txt"));
    }

    #[test]
    fn a_subfolder_reports_the_repository_root_as_opened() {
        let dir = repo();
        let sub = dir.path().join("deep/er");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("f.txt"), "x").unwrap();

        let status = repository(&sub);

        assert_eq!(status.root, dir.path());
        assert_eq!(paths(&status.files), vec![("deep/er/f.txt", "??")]);
    }

    #[test]
    fn a_folder_outside_a_repository_has_no_status() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(status(dir.path()).unwrap(), Detection::NotRepository);
        assert_eq!(
            status(&dir.path().join("missing")).unwrap(),
            Detection::NotRepository
        );
    }

    #[test]
    fn conflicts_are_reported_as_unmerged() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("f.txt"), "base\n").unwrap();
        commit_all(root, "base");
        crate::git::run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(root.join("f.txt"), "side\n").unwrap();
        commit_all(root, "side");
        crate::git::run(root, &["switch", "-q", "-"]).unwrap();
        fs::write(root.join("f.txt"), "main\n").unwrap();
        commit_all(root, "main");
        assert!(crate::git::run(root, &["merge", "side"]).is_err());

        let status = repository(root);

        assert_eq!(paths(&status.files), vec![("f.txt", "UU")]);
    }
}
