//! Reading history: the log, what a commit changed, old versions of files,
//! and blame.

use std::{collections::HashMap, path::Path};

use serde::{Deserialize, Serialize};

use super::{
    locate,
    runner::{Git, run},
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
    let mut git = Git::new(folder).args([
        "log".to_owned(),
        format,
        format!("--skip={}", query.skip),
        format!("--max-count={}", query.limit.clamp(1, 1000)),
        "--no-color".to_owned(),
        // Children before their parents, even when made in the same second.
        "--topo-order".to_owned(),
    ]);
    if let Some(text) = query.text.as_deref().filter(|text| !text.is_empty()) {
        git = git
            .args(["--fixed-strings", "--regexp-ignore-case"])
            .arg(format!("--grep={text}"));
    }
    if let Some(author) = query.author.as_deref().filter(|author| !author.is_empty()) {
        git = git.arg(format!("--author={author}"));
    }
    let mut top = folder.to_path_buf();
    let mut pathspec = None;
    if let Some(path) = &query.path {
        let (root, relative) = locate(Path::new(path))?;
        top = root;
        // The top folder itself: Git takes `.`, not an empty path.
        pathspec = Some(if relative.is_empty() {
            ".".to_owned()
        } else {
            relative
        });
        git = if Path::new(path).is_dir() {
            // Parents rewritten to the commits listed, so the branch tracks
            // join up. (`--follow` is for single files only.)
            git.arg("--parents")
        } else {
            // A file is followed across renames: a single line of commits.
            git.args(["--follow", "--name-only"])
        };
    }
    // Options end here: the revision may be anything the user typed.
    if query.all {
        git = git.arg("--all");
    } else {
        git = git.revisions([query.rev.as_deref().unwrap_or("HEAD")]);
    }
    if let Some(pathspec) = pathspec {
        git = git.paths([pathspec]);
    }
    // The folder the history is read in: the repository's top for a path.
    let git = git.in_dir(&top);
    // A repository without commits has an empty history (not an error).
    if !query.all && query.rev.is_none() && !exists(&top, "HEAD^{commit}") {
        return Ok(Vec::new());
    }
    git.text().map(|output| parse_log(&output))
}

/// Whether `object` (`main`, `HEAD^{commit}`, `HEAD~2:src/a.ts`) names
/// something in the repository. Asked of Git directly, not read from the
/// wording of an error.
fn exists(folder: &Path, object: &str) -> bool {
    Git::new(folder)
        .args(["cat-file", "-e"])
        .names([object])
        .succeeds()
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
    .map_or_else(|_| empty_tree(folder), |out| out.trim().to_owned());
    diff_names(folder, &parent, hash)
}

/// The files that differ between two revisions, renames detected.
pub fn diff_names(folder: &Path, from: &str, to: &str) -> Result<Vec<FileChange>> {
    let output = Git::new(folder)
        .args(["diff", "--name-status", "-z", "-M", "--no-color"])
        .revisions([from, to])
        .text()?;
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
    // A revision that does not exist is an error to show; a file that is not
    // in an existing revision is simply absent there.
    if !exists(folder, &format!("{rev}^{{commit}}")) {
        return Err(AppError::Unavailable(format!("unknown revision: {rev}")));
    }
    let object = format!("{rev}:{path}");
    if !exists(folder, &object) {
        return Ok(None);
    }
    match Git::new(folder).arg("show").revisions([object]).text() {
        Ok(text) => Ok(Some(text)),
        Err(AppError::NotUtf8 { .. }) => Err(AppError::Unavailable(format!(
            "{path} is a binary file at {rev}"
        ))),
        Err(error) => Err(error),
    }
}

/// The empty tree's id, in the repository's own hash (SHA-1 or SHA-256).
fn empty_tree(folder: &Path) -> String {
    Git::new(folder)
        .args(["hash-object", "-t", "tree", "--stdin"])
        .input(b"")
        .text()
        .map_or_else(|_| EMPTY_TREE.to_owned(), |id| id.trim().to_owned())
}

/// The path of a file, relative to its repository's top folder.
pub fn relative_path(path: &Path) -> Result<String> {
    locate(path).map(|(_, relative)| relative)
}

/// Who last changed each line of `path`, as the file would be with `text`.
pub fn blame(path: &Path, text: &str) -> Result<Blame> {
    let (top, relative) = locate(path)?;
    let output = Git::new(&top)
        // Blame takes a file name, not a pathspec: no `:(literal)`.
        .args(["blame", "--porcelain", "--contents", "-", "--", &relative])
        .input(text.as_bytes())
        .lossy()?;
    Ok(parse_blame(&output))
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
        // A commit id: 40 hex digits with SHA-1, 64 with SHA-256.
        let is_header =
            matches!(first.len(), 40 | 64) && first.bytes().all(|b| b.is_ascii_hexdigit());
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
        // Parents point at the commits listed, skipping "top only".
        assert_eq!(history[0].parents, vec![history[1].hash.clone()]);
    }

    #[test]
    fn the_history_of_the_top_folder_is_the_whole_log() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "one");
        fs::write(root.join("a"), "2").unwrap();
        commit_all(root, "two");

        let history = log(
            root,
            &LogQuery {
                path: Some(root.to_string_lossy().into_owned()),
                ..query(10)
            },
        )
        .unwrap();

        assert_eq!(subjects(&history), vec!["two", "one"]);
    }

    #[test]
    fn a_typed_revision_is_never_an_option() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1").unwrap();
        commit_all(root, "one");
        let written = root.join("leak");
        let result = log(
            root,
            &LogQuery {
                rev: Some(format!("--output={}", written.display())),
                ..query(10)
            },
        );
        assert!(result.is_err());
        assert!(!written.exists());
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
        // A revision that does not exist is an error, not a missing file.
        assert!(show_file(root, "no-such-branch", "a").is_err());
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
    fn parses_blame_with_sha256_ids() {
        let id = "a".repeat(64);
        let output =
            format!("{id} 1 1 1\nauthor Ann\nauthor-time 5\nsummary s\n\tline\n{id} 2 2\n\tnext\n");
        let blame = parse_blame(&output);
        assert_eq!(blame.lines, vec![0, 0]);
        assert_eq!(blame.commits[0].author, "Ann");
    }

    #[test]
    fn parses_name_status_with_odd_names() {
        let parsed = parse_name_status("M\0a b.txt\0R090\0old name\0new name\0D\0x\0");
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[1].old_path.as_deref(), Some("old name"));
        assert_eq!(parsed[1].path, "new name");
    }
}
