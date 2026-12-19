//! Reading history: the log, what a commit changed, old versions of files,
//! and blame.

use std::{collections::HashMap, path::Path};

use serde::{Deserialize, Serialize};

use super::{
    locate,
    runner::{run, run_with_input},
};
use crate::error::{AppError, Result};

/// The empty tree: what the first commit is compared against.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const FIELD: char = '\x1f';
const RECORD: char = '\x1e';

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Unix seconds.
    pub date: i64,
    /// Branches, tags and `HEAD` pointing at this commit, as Git decorates them
    /// (`HEAD -> main`, `origin/main`, `tag: v1`).
    pub refs: Vec<String>,
    pub subject: String,
    pub body: String,
    /// Where the file being followed was called in this commit.
    pub path: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQuery {
    /// Only commits that touched this file, following renames.
    pub path: Option<String>,
    /// Commits whose message contains this, ignoring case.
    pub text: Option<String>,
    pub author: Option<String>,
    /// A branch, tag or commit to start from; `HEAD` by default.
    pub rev: Option<String>,
    /// Every branch and tag instead of one starting point.
    #[serde(default)]
    pub all: bool,
    pub skip: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    /// `A`, `M`, `D`, `R` or `C`, the first letter of Git's status.
    pub status: char,
    pub path: String,
    /// The old name of a renamed or copied file.
    pub old_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub hash: String,
    pub author: String,
    pub date: i64,
    pub summary: String,
    /// Not committed yet: the line is new in the text blamed.
    pub uncommitted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    pub commits: Vec<BlameCommit>,
    /// For each line, an index into `commits`.
    pub lines: Vec<usize>,
}

pub fn log(folder: &Path, query: &LogQuery) -> Result<Vec<Commit>> {
    let format = format!(
        "--format={RECORD}%H{FIELD}%P{FIELD}%an{FIELD}%ae{FIELD}%at{FIELD}%D{FIELD}%s{FIELD}%b{FIELD}"
    );
    let skip = format!("--skip={}", query.skip);
    let limit = format!("--max-count={}", query.limit.clamp(1, 1000));
    let mut args = vec![
        "log".to_owned(),
        format,
        skip,
        limit,
        "--no-color".to_owned(),
        // Children before their parents, even when made in the same second.
        "--topo-order".to_owned(),
    ];
    if let Some(text) = query.text.as_deref().filter(|text| !text.is_empty()) {
        args.push("--fixed-strings".into());
        args.push("--regexp-ignore-case".into());
        args.push(format!("--grep={text}"));
    }
    if let Some(author) = query.author.as_deref().filter(|author| !author.is_empty()) {
        args.push(format!("--author={author}"));
    }
    if query.all {
        args.push("--all".into());
    } else {
        args.push(query.rev.clone().unwrap_or_else(|| "HEAD".into()));
    }
    let mut top = folder.to_path_buf();
    if let Some(path) = &query.path {
        let (root, relative) = locate(Path::new(path))?;
        top = root;
        args.extend([
            "--follow".into(),
            "--name-only".into(),
            "--".into(),
            relative,
        ]);
    }
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match run(&top, &args) {
        Ok(output) => Ok(parse_log(&output)),
        // A repository without commits has an empty history.
        Err(AppError::Unavailable(message))
            if message.contains("does not have any commits")
                || message.contains("unknown revision") && query.rev.is_none() =>
        {
            Ok(Vec::new())
        }
        Err(error) => Err(error),
    }
}

fn parse_log(output: &str) -> Vec<Commit> {
    output
        .split(RECORD)
        .filter_map(|record| {
            let mut fields = record.splitn(9, FIELD);
            let hash = fields.next()?.trim();
            if hash.is_empty() {
                return None;
            }
            let parents = fields
                .next()?
                .split_whitespace()
                .map(str::to_owned)
                .collect();
            let author = fields.next()?.to_owned();
            let email = fields.next()?.to_owned();
            let date = fields.next()?.parse().ok()?;
            let refs = fields
                .next()?
                .split(", ")
                .filter(|label| !label.is_empty())
                .map(str::to_owned)
                .collect();
            let subject = fields.next()?.to_owned();
            let body = fields.next()?.trim_end().to_owned();
            let path = fields
                .next()
                .and_then(|rest| rest.lines().map(str::trim).find(|line| !line.is_empty()))
                .map(str::to_owned);
            Some(Commit {
                hash: hash.to_owned(),
                parents,
                author,
                email,
                date,
                refs,
                subject,
                body,
                path,
            })
        })
        .collect()
}

/// The files a commit changed, against its first parent.
pub fn commit_changes(folder: &Path, hash: &str) -> Result<Vec<FileChange>> {
    let parent = run(
        folder,
        &["rev-parse", "--verify", "-q", &format!("{hash}^1")],
    )
    .map_or_else(|_| EMPTY_TREE.to_owned(), |out| out.trim().to_owned());
    diff_names(folder, &parent, hash)
}

/// The files that differ between two revisions, renames detected.
pub fn diff_names(folder: &Path, from: &str, to: &str) -> Result<Vec<FileChange>> {
    let output = run(
        folder,
        &["diff", "--name-status", "-z", "-M", "--no-color", from, to],
    )?;
    Ok(parse_name_status(&output))
}

fn parse_name_status(output: &str) -> Vec<FileChange> {
    let mut parts = output.split('\0').filter(|part| !part.is_empty());
    let mut changes = Vec::new();
    while let Some(status) = parts.next() {
        let Some(letter) = status.chars().next() else {
            break;
        };
        if matches!(letter, 'R' | 'C') {
            let (Some(old), Some(new)) = (parts.next(), parts.next()) else {
                break;
            };
            changes.push(FileChange {
                status: letter,
                path: new.to_owned(),
                old_path: Some(old.to_owned()),
            });
        } else {
            let Some(path) = parts.next() else { break };
            changes.push(FileChange {
                status: letter,
                path: path.to_owned(),
                old_path: None,
            });
        }
    }
    changes
}

/// `path` (relative to the repository's top folder) as of `rev`; `None` if
/// the revision has no such file.
pub fn show_file(folder: &Path, rev: &str, path: &str) -> Result<Option<String>> {
    match run(folder, &["show", &format!("{rev}:{path}")]) {
        Ok(text) => Ok(Some(text)),
        Err(AppError::NotUtf8 { .. }) => Err(AppError::Unavailable(format!(
            "{path} is a binary file at {rev}"
        ))),
        Err(_) => Ok(None),
    }
}

/// The path of a file, relative to its repository's top folder.
pub fn relative_path(path: &Path) -> Result<String> {
    locate(path).map(|(_, relative)| relative)
}

/// Who last changed each line of `path`, as the file would be with `text`.
pub fn blame(path: &Path, text: &str) -> Result<Blame> {
    let (top, relative) = locate(path)?;
    let output = run_with_input(
        &top,
        &["blame", "--porcelain", "--contents", "-", "--", &relative],
        text.as_bytes(),
    )?;
    Ok(parse_blame(&String::from_utf8_lossy(&output)))
}

fn parse_blame(output: &str) -> Blame {
    let mut commits: Vec<BlameCommit> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut lines = Vec::new();
    let mut current: Option<usize> = None;
    for line in output.lines() {
        if line.starts_with('\t') {
            if let Some(commit) = current.take() {
                lines.push(commit);
            }
            continue;
        }
        let mut words = line.split(' ');
        let first = words.next().unwrap_or_default();
        let is_header = first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit());
        if is_header {
            let at = *index.entry(first.to_owned()).or_insert_with(|| {
                commits.push(BlameCommit {
                    hash: first.to_owned(),
                    author: String::new(),
                    date: 0,
                    summary: String::new(),
                    uncommitted: first.bytes().all(|b| b == b'0'),
                });
                commits.len() - 1
            });
            current = Some(at);
        } else if let (Some(at), Some((key, value))) = (current, line.split_once(' ')) {
            let Some(commit) = commits.get_mut(at) else {
                continue;
            };
            match key {
                "author" => value.clone_into(&mut commit.author),
                "author-time" => commit.date = value.parse().unwrap_or(0),
                "summary" => value.clone_into(&mut commit.summary),
                _ => {}
            }
        }
    }
    for commit in &mut commits {
        if commit.uncommitted {
            "Not Committed Yet".clone_into(&mut commit.author);
            commit.summary.clear();
        }
    }
    Blame { commits, lines }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::testing::{commit_all, repo};

    fn query(limit: usize) -> LogQuery {
        LogQuery {
            limit,
            ..LogQuery::default()
        }
    }

    fn subjects(commits: &[Commit]) -> Vec<&str> {
        commits.iter().map(|c| c.subject.as_str()).collect()
    }

    #[test]
    fn an_empty_repository_has_an_empty_log() {
        let dir = repo();
        assert!(log(dir.path(), &query(10)).unwrap().is_empty());
    }

    #[test]
    fn lists_commits_newest_first_and_pages_them() {
        let dir = repo();
        let root = dir.path();
        for n in 1..=5 {
            fs::write(root.join("a"), format!("{n}\n")).unwrap();
            commit_all(root, &format!("commit {n}"));
        }

        let first = log(root, &query(2)).unwrap();
        let next = log(
            root,
            &LogQuery {
                skip: 2,
                ..query(2)
            },
        )
        .unwrap();

        assert_eq!(subjects(&first), vec!["commit 5", "commit 4"]);
        assert_eq!(subjects(&next), vec!["commit 3", "commit 2"]);
        assert_eq!(first[0].parents, vec![first[1].hash.clone()]);
        assert_eq!(first[0].author, "Test");
        assert!(first[0].date > 0);
    }

    #[test]
    fn keeps_tricky_messages_intact() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "x").unwrap();
        run(root, &["add", "-A"]).unwrap();
        let message =
            "Fix \u{e9}\u{4e2d} bug\n\nBody line one\n\nBody line two\n\u{1f}odd\u{1e}chars";
        let file = root.join(".git/MSG_TEST");
        fs::write(&file, message).unwrap();
        run(root, &["commit", "-q", "-F", &file.to_string_lossy()]).unwrap();
        fs::remove_file(&file).unwrap();

        let commits = log(root, &query(10)).unwrap();

        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].subject, "Fix \u{e9}\u{4e2d} bug");
        assert!(
            commits[0].body.starts_with("Body line one"),
            "{:?}",
            commits[0].body
        );
        assert!(commits[0].body.contains("Body line two"));
    }

    #[test]
    fn decorates_commits_with_their_branches_and_tags() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "first");
        run(root, &["tag", "v1"]).unwrap();
        run(root, &["branch", "side"]).unwrap();
        fs::write(root.join("a"), "2").unwrap();
        commit_all(root, "second");

        let commits = log(root, &query(10)).unwrap();

        assert_eq!(commits[0].refs, vec!["HEAD -> main"]);
        assert!(
            commits[1].refs.contains(&"tag: v1".to_owned()),
            "{:?}",
            commits[1].refs
        );
        assert!(commits[1].refs.contains(&"side".to_owned()));
    }

    #[test]
    fn can_show_every_branch_and_start_from_a_revision() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "base");
        run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(root.join("b"), "2").unwrap();
        commit_all(root, "only on side");
        run(root, &["switch", "-q", "main"]).unwrap();

        assert_eq!(subjects(&log(root, &query(10)).unwrap()), vec!["base"]);
        let all = LogQuery {
            all: true,
            ..query(10)
        };
        assert_eq!(
            subjects(&log(root, &all).unwrap()),
            vec!["only on side", "base"]
        );
        let from = LogQuery {
            rev: Some("side".into()),
            ..query(10)
        };
        assert_eq!(
            subjects(&log(root, &from).unwrap()),
            vec!["only on side", "base"]
        );
    }

    #[test]
    fn the_history_of_a_folder_lists_commits_touching_anything_in_it() {
        let dir = repo();
        let root = dir.path();
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/a"), "1").unwrap();
        fs::write(root.join("top"), "1").unwrap();
        commit_all(root, "add both");
        fs::write(root.join("top"), "2").unwrap();
        commit_all(root, "top only");
        fs::write(root.join("sub/a"), "2").unwrap();
        commit_all(root, "sub only");

        let history = log(
            root,
            &LogQuery {
                path: Some(root.join("sub").to_string_lossy().into_owned()),
                ..query(10)
            },
        )
        .unwrap();

        assert_eq!(subjects(&history), vec!["sub only", "add both"]);
    }

    #[test]
    fn filters_by_text_and_author() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "Add Login page");
        fs::write(root.join("a"), "2").unwrap();
        commit_all(root, "Fix typo");

        let by_text = LogQuery {
            text: Some("login".into()),
            ..query(10)
        };
        assert_eq!(
            subjects(&log(root, &by_text).unwrap()),
            vec!["Add Login page"]
        );
        let nobody = LogQuery {
            author: Some("nobody-at-all".into()),
            ..query(10)
        };
        assert!(log(root, &nobody).unwrap().is_empty());
    }

    #[test]
    fn follows_a_file_across_a_rename() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("old.txt"), "line 1\nline 2\nline 3\nline 4\n").unwrap();
        commit_all(root, "create");
        run(root, &["mv", "old.txt", "new.txt"]).unwrap();
        commit_all(root, "rename");
        fs::write(
            root.join("new.txt"),
            "line 1\nline 2\nline 3\nline 4\nmore\n",
        )
        .unwrap();
        commit_all(root, "edit");
        fs::write(root.join("other.txt"), "x").unwrap();
        commit_all(root, "unrelated");

        let history = log(
            root,
            &LogQuery {
                path: Some(root.join("new.txt").to_string_lossy().into_owned()),
                ..query(10)
            },
        )
        .unwrap();

        assert_eq!(subjects(&history), vec!["edit", "rename", "create"]);
        // The name the file had at each point.
        assert_eq!(history[0].path.as_deref(), Some("new.txt"));
        assert_eq!(history[2].path.as_deref(), Some("old.txt"));
    }

    #[test]
    fn lists_what_a_commit_changed_including_the_first_commit() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("keep"), "keep keep keep\nmore\nlines\n").unwrap();
        fs::write(root.join("gone"), "x").unwrap();
        fs::write(root.join("old"), "same same same\nsame\nsame\n").unwrap();
        commit_all(root, "first");
        fs::remove_file(root.join("gone")).unwrap();
        fs::write(root.join("keep"), "changed\n").unwrap();
        fs::write(root.join("added"), "a").unwrap();
        run(root, &["mv", "old", "renamed"]).unwrap();
        commit_all(root, "second");

        let log = log(root, &query(10)).unwrap();
        let first = commit_changes(root, &log[1].hash).unwrap();
        let second = commit_changes(root, &log[0].hash).unwrap();

        assert_eq!(first.len(), 3);
        assert!(first.iter().all(|change| change.status == 'A'));
        let summary: Vec<_> = second
            .iter()
            .map(|c| (c.status, c.path.as_str(), c.old_path.as_deref()))
            .collect();
        assert!(summary.contains(&('D', "gone", None)), "{summary:?}");
        assert!(summary.contains(&('M', "keep", None)));
        assert!(summary.contains(&('A', "added", None)));
        assert!(summary.contains(&('R', "renamed", Some("old"))));
    }

    #[test]
    fn a_merge_commit_is_shown_against_its_first_parent() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "base");
        run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(root.join("side"), "s").unwrap();
        commit_all(root, "side work");
        run(root, &["switch", "-q", "main"]).unwrap();
        fs::write(root.join("main"), "m").unwrap();
        commit_all(root, "main work");
        run(root, &["merge", "--no-edit", "side"]).unwrap();

        let head = &log(root, &query(1)).unwrap()[0];
        assert_eq!(head.parents.len(), 2);
        let changes = commit_changes(root, &head.hash).unwrap();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].path, "side");
    }

    #[test]
    fn reads_files_at_a_revision() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "one\n").unwrap();
        commit_all(root, "first");
        fs::write(root.join("a"), "two\n").unwrap();
        commit_all(root, "second");
        fs::write(root.join("bin"), [0xff_u8, 0xfe, 0x00]).unwrap();
        commit_all(root, "binary");

        assert_eq!(
            show_file(root, "HEAD~2", "a").unwrap().as_deref(),
            Some("one\n")
        );
        assert_eq!(
            show_file(root, "HEAD", "a").unwrap().as_deref(),
            Some("two\n")
        );
        assert_eq!(show_file(root, "HEAD~2", "bin").unwrap(), None);
        assert!(
            show_file(root, "HEAD", "bin")
                .unwrap_err()
                .to_string()
                .contains("binary")
        );
    }

    #[test]
    fn diffs_the_names_between_branches() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "base");
        run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(root.join("b"), "2").unwrap();
        commit_all(root, "side");

        let changes = diff_names(root, "main", "side").unwrap();

        assert_eq!(
            changes,
            vec![FileChange {
                status: 'A',
                path: "b".into(),
                old_path: None
            }]
        );
    }

    #[test]
    fn blames_lines_including_unsaved_ones() {
        let dir = repo();
        let root = dir.path();
        let file = root.join("a.txt");
        fs::write(&file, "one\ntwo\n").unwrap();
        commit_all(root, "first");
        fs::write(&file, "one\ntwo\nthree\n").unwrap();
        commit_all(root, "second");

        // The editor has an extra line that is not saved anywhere.
        let result = blame(&file, "one\ntwo\nthree\nfour\n").unwrap();

        assert_eq!(result.lines.len(), 4);
        let at = |line: usize| &result.commits[result.lines[line]];
        assert_eq!(at(0).summary, "first");
        assert_eq!(at(1).summary, "first");
        assert_eq!(at(2).summary, "second");
        assert_eq!(at(0).author, "Test");
        assert!(at(3).uncommitted);
        assert_eq!(at(3).author, "Not Committed Yet");
    }

    #[test]
    fn parses_name_status_with_odd_names() {
        let parsed = parse_name_status("M\0a b.txt\0R090\0old name\0new name\0D\0x\0");
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[1].old_path.as_deref(), Some("old name"));
        assert_eq!(parsed[1].path, "new name");
    }
}
