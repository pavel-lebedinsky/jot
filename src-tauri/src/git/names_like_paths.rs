//! Branch names that are also file or folder names. Git reads an argument
//! that could be either as "ambiguous" and fails, unless revisions end with
//! `--`. Every command that takes a revision or a branch name is run here
//! against a repository where `prod` is both a branch and a folder, and `HEAD`
//! is also a file.

use std::{fs, path::Path};

use super::{
    base_text, branches, head_version,
    history::{self, LogQuery},
    runner::run,
    testing::{commit_all, repo},
};

/// `main` with a `prod/` folder and a file named `HEAD`; a `prod` branch one
/// commit ahead, changing `prod/app.txt`.
fn tangled() -> tempfile::TempDir {
    let dir = repo();
    let root = dir.path();
    run(root, &["switch", "-qc", "main"]).unwrap();
    fs::create_dir_all(root.join("prod")).unwrap();
    fs::write(root.join("prod/app.txt"), "main\n").unwrap();
    fs::write(root.join("HEAD"), "a file called HEAD\n").unwrap();
    commit_all(root, "base");
    run(root, &["switch", "-qc", "prod"]).unwrap();
    fs::write(root.join("prod/app.txt"), "prod\n").unwrap();
    commit_all(root, "on prod");
    run(root, &["switch", "-q", "main"]).unwrap();
    dir
}

fn query(rev: Option<&str>) -> LogQuery {
    LogQuery {
        rev: rev.map(str::to_owned),
        limit: 10,
        ..LogQuery::default()
    }
}

fn subjects(root: &Path, query: &LogQuery) -> Vec<String> {
    history::log(root, query)
        .unwrap()
        .into_iter()
        .map(|commit| commit.subject)
        .collect()
}

#[test]
fn the_log_of_a_branch_named_like_a_folder() {
    let dir = tangled();
    assert_eq!(
        subjects(dir.path(), &query(Some("prod"))),
        ["on prod", "base"]
    );
}

#[test]
fn the_log_of_the_current_branch_with_a_file_named_head() {
    let dir = tangled();
    assert_eq!(subjects(dir.path(), &query(None)), ["base"]);
}

#[test]
fn the_history_of_a_folder_named_like_a_branch() {
    let dir = tangled();
    let root = dir.path();
    let folder = LogQuery {
        path: Some(root.join("prod").to_string_lossy().into_owned()),
        ..query(Some("prod"))
    };
    assert_eq!(subjects(root, &folder), ["on prod", "base"]);
    let all = LogQuery {
        all: true,
        ..folder
    };
    assert_eq!(subjects(root, &all), ["on prod", "base"]);
}

#[test]
fn comparing_with_a_branch_named_like_a_folder() {
    let dir = tangled();
    let root = dir.path();
    let changed = history::diff_names(root, "prod", "HEAD").unwrap();
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].path, "prod/app.txt");
    assert_eq!(
        history::show_file(root, "prod", "prod/app.txt")
            .unwrap()
            .as_deref(),
        Some("prod\n")
    );
    let tip = run(root, &["rev-parse", "prod"]).unwrap();
    assert_eq!(history::commit_changes(root, tip.trim()).unwrap().len(), 1);
}

#[test]
fn the_committed_version_with_a_file_named_head() {
    let dir = tangled();
    let file = dir.path().join("prod/app.txt");
    fs::write(&file, "edited\n").unwrap();
    assert_eq!(head_version(&file).unwrap(), "main\n");
    assert_eq!(base_text(&file).unwrap().as_deref(), Some("main\n"));
}

#[test]
fn branch_commands_on_a_branch_named_like_a_folder() {
    let dir = tangled();
    let root = dir.path();
    branches::checkout(root, "prod", false).unwrap();
    branches::checkout(root, "main", false).unwrap();
    branches::create(root, "from-prod", Some("prod")).unwrap();
    branches::checkout(root, "main", false).unwrap();
    branches::merge(root, "prod").unwrap();
    branches::create(root, "side", Some("HEAD")).unwrap();
    branches::rebase(root, "prod").unwrap();
    branches::rename(root, "from-prod", "prod2").unwrap();
    branches::delete(root, "prod2", true).unwrap();
    assert!(
        branches::outgoing(root)
            .unwrap()
            .contains(&"on prod".to_owned())
    );
}

#[test]
#[should_panic(expected = "takes paths")]
#[cfg(debug_assertions)]
fn passing_a_revision_as_a_plain_name_to_log_is_caught() {
    let dir = repo();
    let _ = super::runner::Git::new(dir.path())
        .arg("log")
        .names(["prod"]);
}
