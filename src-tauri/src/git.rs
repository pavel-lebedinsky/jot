//! Reading files from Git with the local `git` command.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use crate::error::{AppError, IoResultExt, Result};

/// The contents of `path` as of the last commit (`HEAD`) of its repository.
pub fn head_version(path: &Path) -> Result<String> {
    let file = fs::canonicalize(path).at(path)?;
    let dir = file.parent().unwrap_or(Path::new("/"));
    let top = PathBuf::from(git(dir, &["rev-parse", "--show-toplevel"])?.trim_end());
    let top = fs::canonicalize(&top).unwrap_or(top);
    let relative = file.strip_prefix(&top).map_err(|_| {
        AppError::Unavailable(format!("{} is outside its repository", path.display()))
    })?;
    let spec: Vec<_> = relative
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    git(&top, &["show", &format!("HEAD:{}", spec.join("/"))])
}

fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .map_err(|err| AppError::Unavailable(format!("cannot run git: {err}")))?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(AppError::Unavailable(if message.is_empty() {
            format!("git {} failed", args.join(" "))
        } else {
            message
        }));
    }
    String::from_utf8(output.stdout).map_err(|_| AppError::NotUtf8 {
        path: dir.to_path_buf(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for args in [
            vec!["init", "-q"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
            vec!["config", "commit.gpgsign", "false"],
        ] {
            git(dir.path(), &args).unwrap();
        }
        dir
    }

    #[test]
    fn reads_the_committed_version_of_a_changed_file() {
        let dir = repo();
        let file = dir.path().join("sub/notes.txt");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "committed\n").unwrap();
        git(dir.path(), &["add", "."]).unwrap();
        git(dir.path(), &["commit", "-qm", "first"]).unwrap();
        fs::write(&file, "edited\n").unwrap();

        assert_eq!(head_version(&file).unwrap(), "committed\n");
    }

    #[test]
    fn untracked_files_have_no_committed_version() {
        let dir = repo();
        fs::write(dir.path().join("tracked.txt"), "x").unwrap();
        git(dir.path(), &["add", "."]).unwrap();
        git(dir.path(), &["commit", "-qm", "first"]).unwrap();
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
