//! Changing the repository: staging files, rolling changes back, committing.
//!
//! Paths come from `status` (relative to the repository's top folder), are
//! always passed as literal pathspecs, and commands run from the top folder.

use std::{io::Write, path::Path, time::Duration};

use serde::Deserialize;

use super::runner::{self, DEFAULT_TIMEOUT, run};
use crate::error::{AppError, Result};

/// Commit hooks may run linters and tests, so they get longer than status reads.
const COMMIT_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRequest {
    pub message: String,
    /// The files to commit; the rest of the working tree and index is left alone.
    pub paths: Vec<String>,
    /// Replace the last commit instead of adding a new one.
    pub amend: bool,
}

/// Commits `request.paths` and returns Git's summary. A failing hook's
/// output is the error.
pub fn commit(folder: &Path, request: &CommitRequest) -> Result<String> {
    if request.message.trim().is_empty() {
        return Err(AppError::Unavailable("the commit message is empty".into()));
    }
    let top = toplevel(folder)?;
    let merging = is_merging(&top);
    if request.paths.is_empty() && !request.amend && !merging {
        return Err(AppError::Unavailable("no files are selected".into()));
    }

    // Stage what the selection has changed in the working tree: new files,
    // edits and deletions. A path nothing knows about (the old name of a
    // staged rename) needs no staging.
    let known: Vec<String> = request
        .paths
        .iter()
        .filter(|path| top.join(path).exists() || in_index(&top, path))
        .cloned()
        .collect();
    if !known.is_empty() {
        let mut args = vec!["add".to_owned(), "-A".to_owned(), "--".to_owned()];
        args.extend(literal(&known));
        run_owned(&top, &args, DEFAULT_TIMEOUT)?;
    }

    let mut message = tempfile::NamedTempFile::new()
        .map_err(|err| AppError::Unavailable(format!("cannot write the message: {err}")))?;
    message
        .write_all(request.message.as_bytes())
        .and_then(|()| message.flush())
        .map_err(|err| AppError::Unavailable(format!("cannot write the message: {err}")))?;

    let mut args = vec![
        "commit".to_owned(),
        "-F".to_owned(),
        message.path().to_string_lossy().into_owned(),
    ];
    if request.amend {
        args.push("--amend".into());
    }
    // A merge commit must take the whole index; `--only` is refused then.
    if !merging && !request.paths.is_empty() {
        args.push("--only".into());
        args.push("--".into());
        args.extend(literal(&request.paths));
    }
    let output = run_owned(&top, &args, COMMIT_TIMEOUT)?;
    Ok(output.lines().next().unwrap_or_default().to_owned())
}

/// Stages `paths` as they are in the working tree (for example to mark a
/// conflict as resolved).
pub fn stage(folder: &Path, paths: &[String]) -> Result<()> {
    let top = toplevel(folder)?;
    let mut args = vec!["add".to_owned(), "-A".to_owned(), "--".to_owned()];
    args.extend(literal(paths));
    run_owned(&top, &args, DEFAULT_TIMEOUT).map(drop)
}

/// Throws away the changes to `paths`: files in the last commit go back to
/// it; a file that is new in the index is only taken out of it, and stays
/// on disk.
pub fn rollback(folder: &Path, paths: &[String]) -> Result<()> {
    let top = toplevel(folder)?;
    let (committed, new): (Vec<String>, Vec<String>) = paths
        .iter()
        .cloned()
        .partition(|path| run(&top, &["cat-file", "-e", &format!("HEAD:{path}")]).is_ok());

    if !committed.is_empty() {
        let mut args = vec![
            "restore".to_owned(),
            "--source=HEAD".to_owned(),
            "--staged".to_owned(),
            "--worktree".to_owned(),
            "--".to_owned(),
        ];
        args.extend(literal(&committed));
        run_owned(&top, &args, DEFAULT_TIMEOUT)?;
    }
    let staged: Vec<String> = new
        .into_iter()
        .filter(|path| in_index(&top, path))
        .collect();
    if !staged.is_empty() {
        let mut args = vec![
            "rm".to_owned(),
            "--cached".to_owned(),
            "-q".to_owned(),
            "--".to_owned(),
        ];
        args.extend(literal(&staged));
        run_owned(&top, &args, DEFAULT_TIMEOUT)?;
    }
    Ok(())
}

/// The last commit's message, for amending; `None` before the first commit.
pub fn head_message(folder: &Path) -> Result<Option<String>> {
    let top = toplevel(folder)?;
    Ok(run(&top, &["log", "-1", "--format=%B"])
        .ok()
        .map(|message| message.trim_end().to_owned()))
}

/// Whether a merge is waiting to be committed.
pub fn is_merging(top: &Path) -> bool {
    run(top, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok()
}

fn toplevel(folder: &Path) -> Result<std::path::PathBuf> {
    Ok(run(folder, &["rev-parse", "--show-toplevel"])?
        .trim_end()
        .into())
}

fn in_index(top: &Path, path: &str) -> bool {
    run(
        top,
        &[
            "ls-files",
            "--error-unmatch",
            "--",
            &format!(":(literal){path}"),
        ],
    )
    .is_ok()
}

fn literal(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .map(|path| format!(":(literal){path}"))
        .collect()
}

fn run_owned(top: &Path, args: &[String], timeout: Duration) -> Result<String> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let bytes = runner::run_bytes(top, &args, timeout)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::{
        status::{Detection, status},
        testing::{commit_all, repo},
    };

    fn request(message: &str, paths: &[&str], amend: bool) -> CommitRequest {
        CommitRequest {
            message: message.into(),
            paths: paths.iter().map(|path| (*path).to_owned()).collect(),
            amend,
        }
    }

    /// `XY path` for everything `git status` reports, sorted.
    fn state(dir: &Path) -> Vec<String> {
        let Detection::Repository(found) = status(dir).unwrap() else {
            panic!("not a repository");
        };
        let mut lines: Vec<String> = found
            .files
            .iter()
            .filter(|file| file.xy != "!!")
            .map(|file| format!("{} {}", file.xy, file.path))
            .collect();
        lines.sort();
        lines
    }

    fn log(dir: &Path) -> Vec<String> {
        run(dir, &["log", "--format=%s"])
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn commits_only_the_selected_files() {
        let dir = repo();
        let root = dir.path();
        for name in ["keep", "ren", "del", "mod"] {
            fs::write(root.join(name), "1\n").unwrap();
        }
        commit_all(root, "base");
        run(root, &["mv", "ren", "renamed"]).unwrap();
        fs::remove_file(root.join("del")).unwrap();
        fs::write(root.join("mod"), "2\n").unwrap();
        fs::write(root.join("new"), "n\n").unwrap();
        fs::write(root.join("untracked"), "u\n").unwrap();
        fs::write(root.join("keep"), "staged\n").unwrap();
        run(root, &["add", "keep"]).unwrap();

        // The old name of a rename is selected too, as the panel does.
        let summary = commit(
            root,
            &request("Work", &["renamed", "ren", "del", "mod", "new"], false),
        )
        .unwrap();

        assert!(summary.contains("Work"), "{summary}");
        assert_eq!(log(root), vec!["Work", "base"]);
        // What was not selected is exactly as it was.
        assert_eq!(state(root), vec!["?? untracked", "M. keep"]);
    }

    #[test]
    fn refuses_an_empty_message_and_an_empty_selection() {
        let dir = repo();
        fs::write(dir.path().join("a"), "x").unwrap();
        let empty_message = commit(dir.path(), &request("  \n", &["a"], false)).unwrap_err();
        assert!(empty_message.to_string().contains("message is empty"));
        let nothing = commit(dir.path(), &request("m", &[], false)).unwrap_err();
        assert!(nothing.to_string().contains("no files"));
    }

    #[test]
    fn amends_the_last_commit_with_a_new_message() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1\n").unwrap();
        commit_all(root, "first");
        fs::write(root.join("a"), "2\n").unwrap();

        assert_eq!(head_message(root).unwrap().as_deref(), Some("first"));
        commit(root, &request("better", &["a"], true)).unwrap();

        assert_eq!(log(root), vec!["better"]);
        assert_eq!(run(root, &["show", "HEAD:a"]).unwrap(), "2\n");
    }

    #[test]
    fn a_new_repository_has_no_message_to_amend() {
        let dir = repo();
        assert_eq!(head_message(dir.path()).unwrap(), None);
    }

    #[test]
    fn rolls_back_edits_and_deletions_and_unstages_new_files() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("mod"), "1\n").unwrap();
        fs::write(root.join("del"), "1\n").unwrap();
        commit_all(root, "base");
        fs::write(root.join("mod"), "2\n").unwrap();
        run(root, &["add", "mod"]).unwrap();
        fs::write(root.join("mod"), "3\n").unwrap();
        fs::remove_file(root.join("del")).unwrap();
        fs::write(root.join("new"), "n\n").unwrap();
        run(root, &["add", "new"]).unwrap();

        let paths: Vec<String> = ["mod", "del", "new"].map(String::from).to_vec();
        rollback(root, &paths).unwrap();

        assert_eq!(fs::read_to_string(root.join("mod")).unwrap(), "1\n");
        assert_eq!(fs::read_to_string(root.join("del")).unwrap(), "1\n");
        // The new file is out of the index but still on disk.
        assert_eq!(fs::read_to_string(root.join("new")).unwrap(), "n\n");
        assert_eq!(state(root), vec!["?? new"]);
    }

    #[test]
    fn stages_files() {
        let dir = repo();
        fs::write(dir.path().join("a [1]"), "x").unwrap();
        stage(dir.path(), &["a [1]".to_owned()]).unwrap();
        assert_eq!(state(dir.path()), vec!["A. a [1]"]);
    }

    #[test]
    fn finishes_a_merge_with_a_merge_commit() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("f"), "base\n").unwrap();
        commit_all(root, "base");
        run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(root.join("f"), "side\n").unwrap();
        commit_all(root, "side");
        run(root, &["switch", "-q", "-"]).unwrap();
        fs::write(root.join("f"), "main\n").unwrap();
        commit_all(root, "main");
        assert!(run(root, &["merge", "side"]).is_err());
        assert!(is_merging(root));

        fs::write(root.join("f"), "resolved\n").unwrap();
        stage(root, &["f".to_owned()]).unwrap();
        commit(root, &request("Merge side", &["f"], false)).unwrap();

        assert!(!is_merging(root));
        assert_eq!(
            run(root, &["rev-list", "--parents", "-1", "HEAD"])
                .unwrap()
                .split_whitespace()
                .count(),
            3,
            "a merge commit has two parents"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_failing_hook_explains_itself() {
        use std::os::unix::fs::PermissionsExt;

        let dir = repo();
        let root = dir.path();
        let hook = root.join(".git/hooks/pre-commit");
        fs::write(
            &hook,
            "#!/bin/sh\necho 'lint failed: no tabs please' >&2\nexit 1\n",
        )
        .unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(root.join("a"), "x").unwrap();

        let error = commit(root, &request("m", &["a"], false)).unwrap_err();

        assert!(
            error.to_string().contains("lint failed: no tabs please"),
            "{error}"
        );
        // Nothing was committed.
        assert!(run(root, &["rev-parse", "-q", "--verify", "HEAD"]).is_err());
    }
}
