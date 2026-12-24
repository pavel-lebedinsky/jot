//! Running the `git` command: finding it, keeping it from waiting on input
//! nobody can give, limiting how long it may take, and letting the user stop
//! the slow ones.
//!
//! Every call goes through [`Git`], which decides three things in one place:
//! how long the command may run ([`Limit`]); that values typed by the user
//! are never read as options, and revisions never as paths ([`Git::names`],
//! [`Git::revisions`], [`Git::paths`]); and that on Windows no console window
//! flashes up.

use std::{
    ffi::{OsStr, OsString},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use crate::error::{AppError, Result};

/// The oldest Git whose `status --porcelain=v2` output and `--end-of-options`
/// Jot relies on.
const MIN_VERSION: (u32, u32) = (2, 25);

/// How long a command may run before it is stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limit {
    /// Reads that should be instant: status, log, show.
    Quick,
    /// Commands that change the repository and may run hooks or filters
    /// (Git LFS): commit, checkout, merge, rebase, stash. Stopping one halfway
    /// would leave the repository half changed, so the limit is generous.
    Long,
    /// Fetch, pull, push: as long as they take, but the user can cancel.
    Network,
}

impl Limit {
    fn duration(self) -> Duration {
        match self {
            Self::Quick => Duration::from_secs(30),
            Self::Long => Duration::from_secs(15 * 60),
            Self::Network => Duration::from_secs(24 * 60 * 60),
        }
    }
}

/// One `git -C dir …` command, built up and then run.
#[must_use]
pub struct Git<'a> {
    dir: &'a Path,
    args: Vec<OsString>,
    input: Option<&'a [u8]>,
    limit: Limit,
    env: Vec<(&'static str, OsString)>,
    progress: Option<Progress>,
    /** Whether `--` has been added: revisions end there, paths start there. */
    separated: bool,
}

/// Commands whose arguments may be revisions or paths. A revision passed to
/// one of these needs `--` after it, or a branch named like a file (`prod`
/// next to a `prod/` folder) is "ambiguous" and the command fails.
const TAKES_PATHS: &[&str] = &[
    "log",
    "diff",
    "show",
    "blame",
    "rev-list",
    "grep",
    "checkout",
    "restore",
    "reset",
    "shortlog",
    "whatchanged",
];

impl<'a> Git<'a> {
    pub fn new(dir: &'a Path) -> Self {
        Self {
            dir,
            args: Vec::new(),
            input: None,
            limit: Limit::Quick,
            env: Vec::new(),
            progress: None,
            separated: false,
        }
    }

    pub fn arg(mut self, arg: impl AsRef<OsStr>) -> Self {
        self.args.push(arg.as_ref().to_owned());
        self
    }

    pub fn args<S: AsRef<OsStr>>(mut self, args: impl IntoIterator<Item = S>) -> Self {
        self.args
            .extend(args.into_iter().map(|arg| arg.as_ref().to_owned()));
        self
    }

    /// Branch names and other values that may come from the user, for
    /// commands that never take paths (`switch`, `branch`, `merge`, `rebase`):
    /// after `--end-of-options`, so `--output=…` is a name, not an option.
    /// Commands that do take paths need [`Git::revisions`].
    pub fn names<S: AsRef<OsStr>>(self, values: impl IntoIterator<Item = S>) -> Self {
        debug_assert!(
            !self.takes_paths(),
            "git {:?} takes paths: pass revisions with `revisions`",
            self.args.first()
        );
        self.arg("--end-of-options").args(values)
    }

    /// Revisions (branches, tags, hashes, `rev:path`) for commands that also
    /// take paths: between `--end-of-options` and `--`, so they are neither
    /// options nor file names. Any [`Git::paths`] go after them.
    pub fn revisions<S: AsRef<OsStr>>(self, values: impl IntoIterator<Item = S>) -> Self {
        let mut git = self.arg("--end-of-options").args(values).arg("--");
        git.separated = true;
        git
    }

    /// Paths relative to the repository's top folder, matched literally
    /// (no globs), after `--`.
    pub fn paths<S: AsRef<str>>(mut self, paths: impl IntoIterator<Item = S>) -> Self {
        if !self.separated {
            self = self.arg("--");
            self.separated = true;
        }
        self.args(
            paths
                .into_iter()
                .map(|path| format!(":(literal){}", path.as_ref())),
        )
    }

    fn takes_paths(&self) -> bool {
        self.args
            .first()
            .and_then(|command| command.to_str())
            .is_some_and(|command| TAKES_PATHS.contains(&command))
    }

    /// Runs it in another folder.
    pub fn in_dir(mut self, dir: &'a Path) -> Self {
        self.dir = dir;
        self
    }

    pub fn input(mut self, input: &'a [u8]) -> Self {
        self.input = Some(input);
        self
    }

    pub fn limit(mut self, limit: Limit) -> Self {
        self.limit = limit;
        self
    }

    /// Sets an environment variable for this command only.
    pub fn env(mut self, key: &'static str, value: impl AsRef<OsStr>) -> Self {
        self.env.push((key, value.as_ref().to_owned()));
        self
    }

    /// Calls `listener` with each progress line as Git reports it (the
    /// command needs `--progress`). Those lines are left out of errors.
    pub fn progress(mut self, listener: Progress) -> Self {
        self.progress = Some(listener);
        self
    }

    /// Runs it; the output must be UTF-8.
    pub fn text(self) -> Result<String> {
        let dir = self.dir.to_path_buf();
        String::from_utf8(self.bytes()?).map_err(|_| AppError::NotUtf8 { path: dir })
    }

    /// Runs it; output that is not UTF-8 is repaired.
    pub fn lossy(self) -> Result<String> {
        Ok(String::from_utf8_lossy(&self.bytes()?).into_owned())
    }

    /// Runs it and only reports whether it worked.
    pub fn succeeds(self) -> bool {
        self.bytes().is_ok()
    }

    /// Runs it and returns its raw output. Fails with Git's own message if
    /// the command fails, takes longer than its limit, or is cancelled.
    pub fn bytes(self) -> Result<Vec<u8>> {
        let cancel = (self.limit == Limit::Network).then(|| Running::register(self.dir));
        execute(
            self.dir,
            &self.args,
            self.input,
            self.limit.duration(),
            cancel.as_ref().map(|running| &*running.flag),
            &self.env,
            self.progress,
        )
    }
}

/// Runs a quick `git -C dir args…` and returns its output as UTF-8 text.
pub fn run(dir: &Path, args: &[&str]) -> Result<String> {
    Git::new(dir).args(args).text()
}

/// The network commands running now, by repository, so each window's Cancel
/// stops its own and nothing else.
static RUNNING: Mutex<Vec<(PathBuf, Arc<AtomicBool>)>> = Mutex::new(Vec::new());

/// A network command's entry in [`RUNNING`], removed when it ends.
struct Running {
    flag: Arc<AtomicBool>,
}

impl Running {
    fn register(dir: &Path) -> Self {
        let flag = Arc::new(AtomicBool::new(false));
        lock_running().push((dir.to_path_buf(), Arc::clone(&flag)));
        Self { flag }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        lock_running().retain(|(_, flag)| !Arc::ptr_eq(flag, &self.flag));
    }
}

fn lock_running() -> std::sync::MutexGuard<'static, Vec<(PathBuf, Arc<AtomicBool>)>> {
    RUNNING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Stops the fetch, pull or push running in `dir`. Returns whether one was.
pub fn cancel(dir: &Path) -> bool {
    let running = lock_running();
    let mut found = false;
    for (_, flag) in running.iter().filter(|(running_in, _)| running_in == dir) {
        flag.store(true, Ordering::SeqCst);
        found = true;
    }
    found
}

/// A `git` command that never opens a console window (Windows starts one for
/// every console program a windowed app runs, unless told not to).
fn command(executable: &Path) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(executable);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn execute(
    dir: &Path,
    args: &[OsString],
    input: Option<&[u8]>,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
    env: &[(&'static str, OsString)],
    progress: Option<Progress>,
) -> Result<Vec<u8>> {
    let executable =
        executable().ok_or_else(|| AppError::Unavailable("git is not installed".into()))?;
    let mut child = command(executable)
        .arg("-C")
        .arg(dir)
        .args(args)
        // Fail instead of waiting for a password prompt nobody can see.
        .env("GIT_TERMINAL_PROMPT", "0")
        // Background refreshes must not fight the user's own git commands
        // for the index lock.
        .env("GIT_OPTIONAL_LOCKS", "0")
        // Stable messages.
        .env("LC_ALL", "C")
        .envs(env.iter().map(|(key, value)| (key, value)))
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| AppError::Unavailable(format!("cannot run git: {err}")))?;

    // Feed the input from a thread too: Git may write before it has read it all.
    let feeder = input.and_then(|input| {
        let mut stdin = child.stdin.take()?;
        let input = input.to_vec();
        Some(thread::spawn(move || {
            let _ = stdin.write_all(&input);
        }))
    });

    // Drain both pipes while waiting, or a chatty command would block on a
    // full pipe.
    let stdout = drain(child.stdout.take());
    let reports_progress = progress.is_some();
    let stderr = match progress {
        Some(listener) => follow(child.stderr.take(), listener),
        None => drain(child.stderr.take()),
    };

    let started = Instant::now();
    // Quick commands are noticed at once; long ones are checked less often.
    let mut pause = Duration::from_millis(1);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::Unavailable(format!(
                    "git {} took longer than {} seconds",
                    args.first()
                        .map(|arg| arg.to_string_lossy())
                        .unwrap_or_default(),
                    timeout.as_secs()
                )));
            }
            Ok(None) if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::Unavailable("cancelled".into()));
            }
            Ok(None) => {
                thread::sleep(pause);
                pause = (pause * 2).min(Duration::from_millis(50));
            }
            Err(err) => return Err(AppError::Unavailable(format!("cannot run git: {err}"))),
        }
    };

    if let Some(feeder) = feeder {
        let _ = feeder.join();
    }
    let output = stdout.join().unwrap_or_default();
    if status.success() {
        return Ok(output);
    }
    let stderr = stderr.join().unwrap_or_default();
    let mut message = String::from_utf8_lossy(&stderr).into_owned();
    if reports_progress {
        message = without_progress(&message);
    }
    let message = message.trim().to_owned();
    Err(AppError::Unavailable(if message.is_empty() {
        let args: Vec<_> = args.iter().map(|arg| arg.to_string_lossy()).collect();
        format!("git {} failed", args.join(" "))
    } else {
        message
    }))
}

/// Receives Git's progress lines as they are written.
pub type Progress = Box<dyn Fn(&str) + Send>;

/// Like [`drain`], also handing `listener` each progress line. Git rewrites a
/// progress line in place, so `\r` ends one as `\n` does.
fn follow(
    pipe: Option<impl Read + Send + 'static>,
    listener: Progress,
) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let Some(mut pipe) = pipe else {
            return bytes;
        };
        let mut start = 0;
        let mut chunk = [0; 4096];
        while let Ok(read @ 1..) = pipe.read(&mut chunk) {
            bytes.extend_from_slice(&chunk[..read]);
            while let Some(end) = bytes[start..]
                .iter()
                .position(|byte| matches!(byte, b'\r' | b'\n'))
            {
                let line = String::from_utf8_lossy(&bytes[start..start + end]);
                if is_progress(&line) {
                    listener(line.trim());
                }
                start += end + 1;
            }
        }
        bytes
    })
}

/// Whether a line of Git's stderr reports progress rather than a result.
fn is_progress(line: &str) -> bool {
    const STAGES: &[&str] = &[
        "Enumerating objects",
        "Counting objects",
        "Compressing objects",
        "Writing objects",
        "Receiving objects",
        "Resolving deltas",
        "Unpacking objects",
        "Updating files",
        "Delta compression",
        "Total ",
    ];
    let line = line.trim();
    let line = line.strip_prefix("remote: ").unwrap_or(line);
    STAGES.iter().any(|stage| line.starts_with(stage))
}

fn without_progress(message: &str) -> String {
    message
        .split(['\r', '\n'])
        .filter(|line| !line.trim().is_empty() && !is_progress(line))
        .collect::<Vec<_>>()
        .join("\n")
}

fn drain(pipe: Option<impl Read + Send + 'static>) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        bytes
    })
}

/// Whether Git is installed and new enough for Jot's Git features; if not, why.
pub fn availability() -> &'static std::result::Result<(), String> {
    static AVAILABILITY: OnceLock<std::result::Result<(), String>> = OnceLock::new();
    AVAILABILITY.get_or_init(|| {
        let path = executable().ok_or("git is not installed")?;
        let output = command(path)
            .arg("--version")
            .output()
            .map_err(|err| format!("cannot run git: {err}"))?;
        let text = String::from_utf8_lossy(&output.stdout);
        let (major, minor) = parse_version(&text)
            .ok_or_else(|| format!("unexpected git version: {}", text.trim()))?;
        if (major, minor) < MIN_VERSION {
            return Err(format!(
                "git {major}.{minor} is too old (Jot needs {}.{} or newer)",
                MIN_VERSION.0, MIN_VERSION.1
            ));
        }
        Ok(())
    })
}

pub fn available() -> bool {
    availability().is_ok()
}

/// `(major, minor)` from the output of `git --version`.
fn parse_version(text: &str) -> Option<(u32, u32)> {
    let version = text.trim().strip_prefix("git version ")?;
    let mut parts = version.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    Some((major, minor))
}

/// The `git` to run. An app started from Finder has a minimal `PATH` that
/// leaves out Homebrew, so the usual places are searched as well.
fn executable() -> Option<&'static Path> {
    static EXECUTABLE: OnceLock<Option<PathBuf>> = OnceLock::new();
    EXECUTABLE.get_or_init(find_executable).as_deref()
}

fn find_executable() -> Option<PathBuf> {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    let from_path = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|paths| std::env::split_paths(&paths).collect::<Vec<_>>());
    let usual: &[&str] = if cfg!(windows) {
        &[
            r"C:\Program Files\Git\cmd",
            r"C:\Program Files (x86)\Git\cmd",
        ]
    } else {
        &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
    };
    from_path
        .chain(usual.iter().map(PathBuf::from))
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file() && is_real_git(candidate))
}

/// On a Mac without the Command Line Tools, `/usr/bin/git` is a stub that
/// pops up an install dialog instead of running.
#[cfg(target_os = "macos")]
fn is_real_git(path: &Path) -> bool {
    path != Path::new("/usr/bin/git")
        || Command::new("xcode-select")
            .arg("-p")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|status| status.success())
}

#[cfg(not(target_os = "macos"))]
fn is_real_git(_path: &Path) -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_versions() {
        assert_eq!(
            parse_version("git version 2.39.3 (Apple Git-146)\n"),
            Some((2, 39))
        );
        assert_eq!(parse_version("git version 2.45.0.windows.1"), Some((2, 45)));
        assert_eq!(parse_version("git version 3.0"), Some((3, 0)));
        assert_eq!(parse_version("something else"), None);
    }

    #[test]
    fn runs_git_and_reports_its_errors() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            run(dir.path(), &["--version"])
                .unwrap()
                .starts_with("git version")
        );
        let error = run(dir.path(), &["rev-parse", "--show-toplevel"]).unwrap_err();
        assert_eq!(error.kind(), "unavailable");
        assert!(
            error.to_string().contains("not a git repository"),
            "{error}"
        );
    }

    #[test]
    fn stops_commands_that_take_too_long() {
        let dir = tempfile::tempdir().unwrap();
        // An alias that sleeps stands in for a command that hangs.
        let error = execute(
            dir.path(),
            &["-c".into(), "alias.nap=!sleep 5".into(), "nap".into()],
            None,
            Duration::from_millis(100),
            None,
            &[],
            None,
        );
        if cfg!(unix) {
            assert!(error.unwrap_err().to_string().contains("took longer"));
        }
    }

    #[test]
    fn revisions_are_never_read_as_options() {
        let dir = super::super::testing::repo();
        let out = dir.path().join("written");
        let rev = format!("--output={}", out.display());
        let error = Git::new(dir.path())
            .arg("log")
            .revisions([&rev])
            .text()
            .unwrap_err();
        assert!(!out.exists(), "the value was taken as an option");
        assert!(error.to_string().contains("--output"), "{error}");
    }

    #[test]
    fn paths_are_literal() {
        let dir = super::super::testing::repo();
        // As a glob `[a].txt` would match `a.txt`; both names work on Windows.
        std::fs::write(dir.path().join("[a].txt"), "x").unwrap();
        std::fs::write(dir.path().join("a.txt"), "x").unwrap();
        let listed = Git::new(dir.path())
            .args(["ls-files", "--others"])
            .paths(["[a].txt"])
            .text()
            .unwrap();
        assert_eq!(listed.trim(), "[a].txt");
    }

    #[cfg(unix)]
    #[test]
    fn cancelling_stops_only_that_folders_network_command() {
        let busy = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let dir = busy.path().to_path_buf();
        let worker = thread::spawn(move || {
            Git::new(&dir)
                .args(["-c", "alias.nap=!sleep 5", "nap"])
                .limit(Limit::Network)
                .bytes()
        });
        let started = Instant::now();
        while !cancel(busy.path()) {
            assert!(started.elapsed() < Duration::from_secs(5), "never started");
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!cancel(other.path()));
        let error = worker.join().unwrap().unwrap_err();
        assert_eq!(error.to_string(), "cancelled");
        assert!(started.elapsed() < Duration::from_secs(4));
        // Finished commands are forgotten.
        assert!(!cancel(busy.path()));
    }

    #[test]
    fn this_machine_has_a_usable_git() {
        assert!(available());
    }

    #[test]
    fn progress_lines_are_told_apart_from_results() {
        let stderr = "remote: Counting objects: 3, done.\n\
                      Writing objects:  50% (1/2)\rWriting objects: 100% (2/2), done.\n\
                      remote: you shall not pass\nerror: failed to push some refs\n";
        assert_eq!(
            without_progress(stderr),
            "remote: you shall not pass\nerror: failed to push some refs"
        );
    }
}
