//! Branches, merging, stashes, and talking to remotes.

use std::path::Path;

use serde::Serialize;

use super::askpass::{self, Ask};
use super::runner::Progress;
use super::runner::{self, Git, Limit, run};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    /// `main`, or `origin/main` for a remote branch.
    pub name: String,
    pub remote: bool,
    pub current: bool,
    pub upstream: Option<String>,
    /// When the branch's last commit was made, in Unix seconds.
    pub date: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub index: usize,
    pub message: String,
}

const SEP: char = '\x1f';

/// Local branches, then remote ones, newest first within each.
pub fn list(folder: &Path) -> Result<Vec<BranchInfo>> {
    let format = format!(
        "%(refname){SEP}%(refname:short){SEP}%(HEAD){SEP}%(upstream:short){SEP}%(committerdate:unix)"
    );
    let output = run(
        folder,
        &[
            "for-each-ref",
            &format!("--format={format}"),
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let mut branches = parse_branches(&output);
    branches.sort_by(|a, b| {
        a.remote
            .cmp(&b.remote)
            .then(b.date.cmp(&a.date))
            .then(a.name.cmp(&b.name))
    });
    Ok(branches)
}

fn parse_branches(output: &str) -> Vec<BranchInfo> {
    output
        .lines()
        .filter_map(|line| {
            let mut fields = line.split(SEP);
            let full = fields.next()?;
            let name = fields.next()?;
            let head = fields.next()?;
            let upstream = fields.next()?;
            let date = fields.next()?.parse().unwrap_or(0);
            // `origin/HEAD` is a pointer, not a branch.
            if full.ends_with("/HEAD") {
                return None;
            }
            Some(BranchInfo {
                name: name.to_owned(),
                remote: full.starts_with("refs/remotes/"),
                current: head == "*",
                upstream: (!upstream.is_empty()).then(|| upstream.to_owned()),
                date,
            })
        })
        .collect()
}

/// Switches to a branch. A remote branch gets a local one tracking it.
/// Uncommitted changes come along, unless they would be overwritten, in
/// which case Git's refusal is the error.
pub fn checkout(folder: &Path, name: &str, remote: bool) -> Result<()> {
    let git = Git::new(folder).arg("switch");
    let git = if remote { git.arg("--track") } else { git };
    git.names([name]).limit(Limit::Long).bytes().map(drop)
}

/// Creates a branch at `start` (the current commit by default) and switches to it.
pub fn create(folder: &Path, name: &str, start: Option<&str>) -> Result<()> {
    // `-c` takes the name as its value, so it cannot be an option.
    Git::new(folder)
        .args(["switch", "-c", name])
        .names(start)
        .limit(Limit::Long)
        .bytes()
        .map(drop)
}

pub fn rename(folder: &Path, from: &str, to: &str) -> Result<()> {
    Git::new(folder)
        .args(["branch", "-m"])
        .names([from, to])
        .bytes()
        .map(drop)
}

/// Deletes a local branch; unless `force`, only if it is merged.
pub fn delete(folder: &Path, name: &str, force: bool) -> Result<()> {
    Git::new(folder)
        .args(["branch", if force { "-D" } else { "-d" }])
        .names([name])
        .bytes()
        .map(drop)
}

/// Merges `name` into the current branch. With conflicts, Git exits with an
/// error and the merge stays in progress for the commit panel to finish.
pub fn merge(folder: &Path, name: &str) -> Result<String> {
    Git::new(folder)
        .args(["merge", "--no-edit"])
        .names([name])
        .limit(Limit::Long)
        .lossy()
}

pub fn rebase(folder: &Path, onto: &str) -> Result<String> {
    Git::new(folder)
        .arg("rebase")
        .names([onto])
        .limit(Limit::Long)
        .lossy()
}

/// Which operation is in progress, as `merge`, `rebase` or `None`.
pub fn operation(folder: &Path) -> Result<Option<&'static str>> {
    let git_dir = run(folder, &["rev-parse", "--git-dir"])?;
    let git_dir = folder.join(git_dir.trim_end());
    Ok(
        if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
            Some("rebase")
        } else if git_dir.join("MERGE_HEAD").exists() {
            Some("merge")
        } else {
            None
        },
    )
}

/// Gives up the merge or rebase in progress.
pub fn abort(folder: &Path) -> Result<()> {
    let command = match operation(folder)? {
        Some("rebase") => "rebase",
        Some(_) => "merge",
        None => return Ok(()),
    };
    Git::new(folder)
        .args([command, "--abort"])
        .limit(Limit::Long)
        .bytes()
        .map(drop)
}

pub fn stash_push(folder: &Path, message: &str, include_untracked: bool) -> Result<String> {
    let git = Git::new(folder).args(["stash", "push", "-m", message]);
    let git = if include_untracked {
        git.arg("--include-untracked")
    } else {
        git
    };
    git.limit(Limit::Long).lossy()
}

pub fn stash_list(folder: &Path) -> Result<Vec<StashEntry>> {
    let output = run(folder, &["stash", "list", "--format=%gd%x1f%gs"])?;
    Ok(output
        .lines()
        .enumerate()
        .filter_map(|(index, line)| {
            let (_, message) = line.split_once(SEP)?;
            Some(StashEntry {
                index,
                message: message.to_owned(),
            })
        })
        .collect())
}

/// Applies a stash, and with `pop` drops it afterwards.
pub fn stash_apply(folder: &Path, index: usize, pop: bool) -> Result<String> {
    Git::new(folder)
        .args(["stash", if pop { "pop" } else { "apply" }])
        .arg(format!("stash@{{{index}}}"))
        .limit(Limit::Long)
        .lossy()
}

pub fn fetch(folder: &Path, watch: Watch) -> Result<String> {
    network(folder, &["fetch", "--progress", "--all", "--prune"], watch)
}

/// Pulls with the user's own `pull.rebase` setting; without one, Git's
/// default (a merge, or an error that asks to choose) applies.
pub fn pull(folder: &Path, watch: Watch) -> Result<String> {
    network(folder, &["pull", "--progress", "--no-edit"], watch)
}

/// Pushes the current branch, setting its upstream first if it has none.
pub fn push(folder: &Path, watch: Watch) -> Result<String> {
    if has_upstream(folder) {
        return network(folder, &["push", "--progress"], watch);
    }
    let remote = push_remote(folder)?;
    network(
        folder,
        &["push", "--progress", "--set-upstream", &remote, "HEAD"],
        watch,
    )
}

/// Where a branch without an upstream goes: `remote.pushDefault` if set,
/// otherwise `origin`, otherwise the only remote there is.
fn push_remote(folder: &Path) -> Result<String> {
    if let Ok(configured) = run(folder, &["config", "--get", "remote.pushDefault"]) {
        return Ok(configured.trim().to_owned());
    }
    let remotes = run(folder, &["remote"])?;
    choose_remote(&remotes.lines().collect::<Vec<_>>())
}

fn choose_remote(remotes: &[&str]) -> Result<String> {
    match remotes {
        [] => Err(AppError::Unavailable(
            "this repository has no remote to push to".into(),
        )),
        [only] => Ok((*only).to_owned()),
        _ if remotes.contains(&"origin") => Ok("origin".to_owned()),
        _ => Err(AppError::Unavailable(format!(
            "choose where to push: the repository has several remotes ({}) and none is \
             set as remote.pushDefault",
            remotes.join(", ")
        ))),
    }
}

fn has_upstream(folder: &Path) -> bool {
    run(folder, &["rev-parse", "--abbrev-ref", "@{u}"]).is_ok()
}

/// How the window follows a fetch, pull or push.
#[derive(Default)]
pub struct Watch {
    /// Told each progress line.
    pub progress: Option<Progress>,
    /// Asks for an HTTPS user name or password.
    pub ask: Option<Ask>,
}

fn network(folder: &Path, args: &[&str], watch: Watch) -> Result<String> {
    let mut git = Git::new(folder).args(args).limit(Limit::Network);
    if let Some(progress) = watch.progress {
        git = git.progress(progress);
    }
    // Someone who has set up their own way of asking keeps it.
    let server = match watch.ask {
        Some(ask) if !has_own_askpass(folder) => Some(
            askpass::Server::start(ask)
                .map_err(|err| AppError::Unavailable(format!("cannot ask for passwords: {err}")))?,
        ),
        _ => None,
    };
    if let Some(server) = &server {
        let helper = std::env::current_exe()
            .map_err(|err| AppError::Unavailable(format!("cannot ask for passwords: {err}")))?;
        git = git
            .env("GIT_ASKPASS", helper)
            .env(askpass::ENV, server.address());
    }
    git.lossy().map_err(|error| {
        if server.is_some_and(|server| server.declined()) {
            AppError::Unavailable("cancelled".into())
        } else {
            error
        }
    })
}

fn has_own_askpass(folder: &Path) -> bool {
    std::env::var_os("GIT_ASKPASS").is_some()
        || run(folder, &["config", "--get", "core.askPass"]).is_ok()
}

/// Subjects of the commits a push would send; all of them if the branch has
/// no upstream yet.
pub fn outgoing(folder: &Path) -> Result<Vec<String>> {
    let range = if has_upstream(folder) {
        "@{u}..HEAD"
    } else {
        "HEAD"
    };
    let output = Git::new(folder)
        .args(["log", "--format=%s", "-n", "200"])
        .revisions([range])
        .text()
        .unwrap_or_default();
    Ok(output.lines().map(str::to_owned).collect())
}

/// Stops the fetch, pull or push running in `folder`.
pub fn cancel(folder: &Path) {
    runner::cancel(folder);
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::testing::{commit_all, repo};

    fn names(branches: &[BranchInfo]) -> Vec<&str> {
        branches.iter().map(|b| b.name.as_str()).collect()
    }

    /// A repository with `origin` as a bare clone.
    fn with_remote() -> (tempfile::TempDir, tempfile::TempDir) {
        let dir = repo();
        fs::write(dir.path().join("a.txt"), "1\n").unwrap();
        commit_all(dir.path(), "first");
        let remote = tempfile::tempdir().unwrap();
        run(remote.path(), &["init", "-q", "-b", "main", "--bare"]).unwrap();
        let url = remote.path().to_string_lossy().into_owned();
        run(dir.path(), &["remote", "add", "origin", &url]).unwrap();
        (dir, remote)
    }

    #[test]
    fn lists_branches_with_the_current_one_marked() {
        let dir = repo();
        fs::write(dir.path().join("a"), "x").unwrap();
        commit_all(dir.path(), "first");
        run(dir.path(), &["branch", "feature/one"]).unwrap();

        let branches = list(dir.path()).unwrap();

        assert_eq!(branches.len(), 2);
        assert!(branches.iter().any(|b| b.name == "main" && b.current));
        assert!(
            branches
                .iter()
                .any(|b| b.name == "feature/one" && !b.current && !b.remote)
        );
    }

    #[test]
    fn checks_out_creates_renames_and_deletes() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "x").unwrap();
        commit_all(root, "first");

        create(root, "topic", None).unwrap();
        assert!(
            list(root)
                .unwrap()
                .iter()
                .any(|b| b.name == "topic" && b.current)
        );
        checkout(root, "main", false).unwrap();
        rename(root, "topic", "topic2").unwrap();
        delete(root, "topic2", false).unwrap();
        assert_eq!(names(&list(root).unwrap()), vec!["main"]);
    }

    #[test]
    fn refuses_to_delete_an_unmerged_branch_unless_forced() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "x").unwrap();
        commit_all(root, "first");
        create(root, "topic", None).unwrap();
        fs::write(root.join("b"), "y").unwrap();
        commit_all(root, "more");
        checkout(root, "main", false).unwrap();

        assert!(delete(root, "topic", false).is_err());
        delete(root, "topic", true).unwrap();
    }

    #[test]
    fn carries_uncommitted_changes_to_another_branch() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "x\n").unwrap();
        commit_all(root, "first");
        create(root, "topic", None).unwrap();
        checkout(root, "main", false).unwrap();
        fs::write(root.join("a"), "edited\n").unwrap();

        checkout(root, "topic", false).unwrap();

        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "edited\n");
    }

    #[test]
    fn explains_why_a_checkout_would_lose_changes() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "x\n").unwrap();
        commit_all(root, "first");
        create(root, "topic", None).unwrap();
        fs::write(root.join("a"), "topic\n").unwrap();
        commit_all(root, "topic edit");
        checkout(root, "main", false).unwrap();
        fs::write(root.join("a"), "local\n").unwrap();

        let error = checkout(root, "topic", false).unwrap_err();

        assert!(error.to_string().contains("overwritten"), "{error}");
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "local\n");
    }

    #[test]
    fn merges_and_leaves_conflicts_in_progress() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("f"), "base\n").unwrap();
        commit_all(root, "base");
        create(root, "side", None).unwrap();
        fs::write(root.join("f"), "side\n").unwrap();
        commit_all(root, "side");
        checkout(root, "main", false).unwrap();
        fs::write(root.join("f"), "main\n").unwrap();
        commit_all(root, "main");

        assert!(merge(root, "side").is_err());
        assert_eq!(operation(root).unwrap(), Some("merge"));
        abort(root).unwrap();
        assert_eq!(operation(root).unwrap(), None);
        assert_eq!(fs::read_to_string(root.join("f")).unwrap(), "main\n");
    }

    #[test]
    fn rebases_and_aborts_a_conflicting_rebase() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("f"), "base\n").unwrap();
        commit_all(root, "base");
        create(root, "side", None).unwrap();
        fs::write(root.join("f"), "side\n").unwrap();
        commit_all(root, "side");
        checkout(root, "main", false).unwrap();
        fs::write(root.join("f"), "main\n").unwrap();
        commit_all(root, "main");
        checkout(root, "side", false).unwrap();

        assert!(rebase(root, "main").is_err());
        assert_eq!(operation(root).unwrap(), Some("rebase"));
        abort(root).unwrap();
        assert_eq!(operation(root).unwrap(), None);
    }

    #[test]
    fn stashes_lists_and_applies() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a"), "1\n").unwrap();
        commit_all(root, "first");
        fs::write(root.join("a"), "2\n").unwrap();
        fs::write(root.join("new"), "n\n").unwrap();

        stash_push(root, "my work", true).unwrap();

        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "1\n");
        assert!(!root.join("new").exists());
        let stashes = stash_list(root).unwrap();
        assert_eq!(stashes.len(), 1);
        assert!(stashes[0].message.contains("my work"), "{:?}", stashes[0]);

        stash_apply(root, 0, true).unwrap();
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "2\n");
        assert!(root.join("new").exists());
        assert!(stash_list(root).unwrap().is_empty());
    }

    #[test]
    fn pushes_with_a_new_upstream_then_reports_outgoing_commits() {
        let (dir, _remote) = with_remote();
        let root = dir.path();
        assert_eq!(outgoing(root).unwrap(), vec!["first"]);

        push(root, Watch::default()).unwrap();

        let branches = list(root).unwrap();
        assert!(branches.iter().any(|b| b.name == "origin/main" && b.remote));
        assert!(
            branches
                .iter()
                .any(|b| b.name == "main" && b.upstream.as_deref() == Some("origin/main"))
        );
        assert!(outgoing(root).unwrap().is_empty());

        fs::write(root.join("b"), "y").unwrap();
        commit_all(root, "second");
        assert_eq!(outgoing(root).unwrap(), vec!["second"]);
    }

    #[test]
    fn fetches_pulls_and_rejects_a_non_fast_forward_push() {
        let (dir, remote) = with_remote();
        let root = dir.path();
        push(root, Watch::default()).unwrap();

        // Someone else pushes first.
        let other = tempfile::tempdir().unwrap();
        let url = remote.path().to_string_lossy().into_owned();
        run(other.path(), &["clone", "-q", &url, "."]).unwrap();
        run(other.path(), &["config", "user.email", "o@example.com"]).unwrap();
        run(other.path(), &["config", "user.name", "Other"]).unwrap();
        fs::write(other.path().join("theirs"), "t").unwrap();
        commit_all(other.path(), "theirs");
        run(other.path(), &["push", "-q"]).unwrap();

        fs::write(root.join("mine"), "m").unwrap();
        commit_all(root, "mine");
        let error = push(root, Watch::default()).unwrap_err().to_string();
        assert!(
            error.contains("rejected") || error.contains("non-fast-forward"),
            "{error}"
        );

        fetch(root, Watch::default()).unwrap();
        run(root, &["config", "pull.rebase", "true"]).unwrap();
        pull(root, Watch::default()).unwrap();
        push(root, Watch::default()).unwrap();
        assert!(root.join("theirs").exists());
        assert!(outgoing(root).unwrap().is_empty());
    }

    #[test]
    fn checks_out_a_remote_branch_as_a_tracking_one() {
        let (dir, _remote) = with_remote();
        let root = dir.path();
        create(root, "shared", None).unwrap();
        run(root, &["push", "-q", "origin", "shared"]).unwrap();
        checkout(root, "main", false).unwrap();
        delete(root, "shared", true).unwrap();
        fetch(root, Watch::default()).unwrap();

        checkout(root, "origin/shared", true).unwrap();

        assert!(
            list(root)
                .unwrap()
                .iter()
                .any(|b| b.name == "shared" && b.current)
        );
    }

    #[test]
    fn parses_branch_lines_and_skips_remote_head_pointers() {
        let output = format!(
            "refs/heads/main{SEP}main{SEP}*{SEP}origin/main{SEP}100\n\
             refs/remotes/origin/HEAD{SEP}origin{SEP} {SEP}{SEP}100\n\
             refs/remotes/origin/main{SEP}origin/main{SEP} {SEP}{SEP}90\n"
        );
        let branches = parse_branches(&output);
        assert_eq!(names(&branches), vec!["main", "origin/main"]);
        assert!(branches[0].current && !branches[0].remote);
        assert!(branches[1].remote);
    }

    #[test]
    fn pushes_a_new_branch_to_the_only_remote_whatever_its_name() {
        let (dir, _origin) = with_remote();
        let root = dir.path();
        run(root, &["remote", "rename", "origin", "upstream"]).unwrap();
        push(root, Watch::default()).unwrap();
        let branches = list(root).unwrap();
        assert!(
            branches
                .iter()
                .any(|b| b.name == "main" && b.upstream.as_deref() == Some("upstream/main"))
        );
    }

    #[test]
    fn chooses_where_a_new_branch_is_pushed() {
        assert_eq!(choose_remote(&["fork"]).unwrap(), "fork");
        assert_eq!(choose_remote(&["fork", "origin"]).unwrap(), "origin");
        let several = choose_remote(&["a", "b"]).unwrap_err().to_string();
        assert!(several.contains("a, b"), "{several}");
        assert!(choose_remote(&[]).is_err());
    }

    #[test]
    fn a_branch_name_that_looks_like_an_option_is_only_a_name() {
        let dir = repo();
        fs::write(dir.path().join("a.txt"), "1\n").unwrap();
        commit_all(dir.path(), "first");
        let error = checkout(dir.path(), "--orphan=x", false).unwrap_err();
        assert!(error.to_string().contains("--orphan=x"), "{error}");
        assert!(list(dir.path()).unwrap().iter().all(|b| b.name != "x"));
    }

    #[test]
    fn a_push_reports_its_progress() {
        let (dir, _remote) = with_remote();
        let (told, lines) = std::sync::mpsc::channel();
        let watch = Watch {
            progress: Some(Box::new(move |line| told.send(line.to_owned()).unwrap())),
            ask: None,
        };

        push(dir.path(), watch).unwrap();

        let lines: Vec<String> = lines.try_iter().collect();
        assert!(
            lines.iter().any(|line| line.starts_with("Writing objects")),
            "{lines:?}"
        );
    }
}
