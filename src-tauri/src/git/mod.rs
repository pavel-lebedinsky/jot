//! Git support, through the local `git` command: running it (`runner`),
//! the status of a working tree (`status`), and reading old versions of files.

mod runner;
mod status;

use std::{
    fs,
    path::{Path, PathBuf},
};

pub use status::{RepoStatus, status};

use crate::error::{AppError, IoResultExt, Result};
use runner::run;

/// The contents of `path` as of the last commit (`HEAD`) of its repository.
pub fn head_version(path: &Path) -> Result<String> {
    let file = fs::canonicalize(path).at(path)?;
    let dir = file.parent().unwrap_or(Path::new("/"));
    let top = PathBuf::from(run(dir, &["rev-parse", "--show-toplevel"])?.trim_end());
    let top = fs::canonicalize(&top).unwrap_or(top);
    let relative = file.strip_prefix(&top).map_err(|_| {
        AppError::Unavailable(format!("{} is outside its repository", path.display()))
    })?;
    let spec: Vec<_> = relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    run(&top, &["show", &format!("HEAD:{}", spec.join("/"))])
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
            vec!["init", "-q"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
            vec!["config", "commit.gpgsign", "false"],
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
