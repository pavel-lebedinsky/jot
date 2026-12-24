//! Git support, through the local `git` command: running it (`runner`),
//! the status of a working tree (`status`), and reading old versions of files.

pub mod askpass;
pub mod branches;
mod commit;
pub mod history;
#[cfg(test)]
mod names_like_paths;
mod runner;
mod status;

use std::{
    fs,
    path::{Path, PathBuf},
};

pub use commit::{CommitRequest, commit, head_message, rollback, stage};
pub use status::{Detection, status};

use crate::error::{AppError, IoResultExt, Result};
use runner::{Git, run};

/// The repository's top folder and `path` inside it, as Git spells paths.
fn locate(path: &Path) -> Result<(PathBuf, String)> {
    let file = fs::canonicalize(path).at(path)?;
    // A folder is asked about itself: its parent may be outside the repository.
    let dir = if file.is_dir() {
        file.as_path()
    } else {
        file.parent().unwrap_or(Path::new("/"))
    };
    let top = PathBuf::from(run(dir, &["rev-parse", "--show-toplevel"])?.trim_end());
    let top = fs::canonicalize(&top).unwrap_or(top);
    let relative = file.strip_prefix(&top).map_err(|_| {
        AppError::Unavailable(format!("{} is outside its repository", path.display()))
    })?;
    let spec: Vec<_> = relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    Ok((top, spec.join("/")))
}

/// The contents of `path` as of the last commit (`HEAD`) of its repository.
pub fn head_version(path: &Path) -> Result<String> {
    let (top, spec) = locate(path)?;
    Git::new(&top)
        .arg("show")
        .revisions([format!("HEAD:{spec}")])
        .text()
}

/// What change markers compare `path` against: its last committed text, or
/// an empty text for a file that is staged but not committed yet. `None` for
/// files markers would not make sense for: not in a repository, untracked,
/// conflicted, or not text.
pub fn base_text(path: &Path) -> Result<Option<String>> {
    if !runner::available() {
        return Ok(None);
    }
    let Ok((top, spec)) = locate(path) else {
        return Ok(None);
    };
    let literal = format!(":(literal){spec}");
    // A conflicted file has the markers Git wrote in it; the merge view is for that.
    if run(&top, &["ls-files", "-u", "--", &literal]).is_ok_and(|unmerged| !unmerged.is_empty()) {
        return Ok(None);
    }
    match Git::new(&top)
        .arg("show")
        .revisions([format!("HEAD:{spec}")])
        .text()
    {
        Ok(text) => Ok(Some(text)),
        Err(AppError::NotUtf8 { .. }) => Ok(None),
        // Not in `HEAD`: new if it is in the index, otherwise untracked.
        Err(_) => Ok(run(&top, &["ls-files", "--error-unmatch", "--", &literal])
            .is_ok()
            .then(String::new)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use testing::{commit_all, repo};

    #[test]
    fn reads_the_committed_version_of_a_changed_file() {
        let dir = repo();
        let file = dir.path().join("sub/notes.txt");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "committed\n").unwrap();
        commit_all(dir.path(), "first");
        fs::write(&file, "edited\n").unwrap();

        assert_eq!(head_version(&file).unwrap(), "committed\n");
    }

    #[test]
    fn markers_compare_against_the_last_commit() {
        let dir = repo();
        let file = dir.path().join("a.txt");
        fs::write(&file, "committed\n").unwrap();
        commit_all(dir.path(), "first");
        fs::write(&file, "edited\n").unwrap();
        run(dir.path(), &["add", "a.txt"]).unwrap();

        // Staging does not hide the change: the base is still the commit.
        assert_eq!(base_text(&file).unwrap().as_deref(), Some("committed\n"));
    }

    #[test]
    fn markers_treat_staged_new_files_as_all_added_and_skip_untracked_ones() {
        let dir = repo();
        fs::write(dir.path().join("kept.txt"), "x").unwrap();
        commit_all(dir.path(), "first");
        let staged = dir.path().join("staged [1].txt");
        fs::write(&staged, "new\n").unwrap();
        run(dir.path(), &["add", "--", "staged [1].txt"]).unwrap();
        let untracked = dir.path().join("untracked.txt");
        fs::write(&untracked, "new\n").unwrap();

        assert_eq!(base_text(&staged).unwrap().as_deref(), Some(""));
        assert_eq!(base_text(&untracked).unwrap(), None);
    }

    #[test]
    fn markers_skip_conflicted_files_missing_files_and_files_outside_repositories() {
        let dir = repo();
        let root = dir.path();
        let file = root.join("f.txt");
        fs::write(&file, "base\n").unwrap();
        commit_all(root, "base");
        run(root, &["switch", "-qc", "side"]).unwrap();
        fs::write(&file, "side\n").unwrap();
        commit_all(root, "side");
        run(root, &["switch", "-q", "-"]).unwrap();
        fs::write(&file, "main\n").unwrap();
        commit_all(root, "main");
        assert!(run(root, &["merge", "side"]).is_err());
        assert_eq!(base_text(&file).unwrap(), None);

        assert_eq!(base_text(&root.join("missing.txt")).unwrap(), None);
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("a.txt"), "x").unwrap();
        assert_eq!(base_text(&outside.path().join("a.txt")).unwrap(), None);
    }

    #[test]
    fn untracked_files_have_no_committed_version() {
        let dir = repo();
        fs::write(dir.path().join("tracked.txt"), "x").unwrap();
        commit_all(dir.path(), "first");
        let new = dir.path().join("new.txt");
        fs::write(&new, "y").unwrap();

        assert_eq!(head_version(&new).unwrap_err().kind(), "unavailable");
    }

    #[test]
    fn files_outside_a_repository_are_reported() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        fs::write(&file, "x").unwrap();
        assert_eq!(head_version(&file).unwrap_err().kind(), "unavailable");
    }
}

/// Real repositories in temporary folders, for tests.
#[cfg(test)]
pub(crate) mod testing {
    use std::path::Path;

    use super::run;

    pub fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
            vec!["config", "commit.gpgsign", "false"],
            // Git for Windows turns on CRLF line endings for checkouts;
            // tests compare file contents with "\n".
            vec!["config", "core.autocrlf", "false"],
        ] {
            run(dir.path(), &args).unwrap();
        }
        dir
    }

    pub fn commit_all(dir: &Path, message: &str) {
        run(dir, &["add", "-A"]).unwrap();
        run(dir, &["commit", "-qm", message]).unwrap();
    }
}
