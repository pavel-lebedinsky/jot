//! Running the `git` command: finding it, keeping it from waiting on input
//! nobody can give, and limiting how long it may take.

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use crate::error::{AppError, Result};

/// The oldest Git whose `status --porcelain=v2` output Jot relies on.
const MIN_VERSION: (u32, u32) = (2, 25);

/// Longest a quick, read-only command may take.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);

/// Runs `git -C dir args…` and returns its output as UTF-8 text.
pub fn run(dir: &Path, args: &[&str]) -> Result<String> {
    let bytes = run_bytes(dir, args, DEFAULT_TIMEOUT)?;
    String::from_utf8(bytes).map_err(|_| AppError::NotUtf8 {
        path: dir.to_path_buf(),
    })
}

/// Runs `git -C dir args…` and returns its raw output. Fails with Git's own
/// message if the command fails, and if it takes longer than `timeout`.
pub fn run_bytes(dir: &Path, args: &[&str], timeout: Duration) -> Result<Vec<u8>> {
    execute(dir, args, timeout, &Options::default())
}

/// Runs `git` with `input` on its standard input.
pub fn run_with_input(dir: &Path, args: &[&str], input: &[u8]) -> Result<Vec<u8>> {
    let options = Options {
        input: Some(input),
        cancel: None,
    };
    execute(dir, args, DEFAULT_TIMEOUT, &options)
}

/// Set by [`cancel_network`]; ends the running fetch, pull or push.
static CANCEL_NETWORK: AtomicBool = AtomicBool::new(false);

/// Runs a command that talks to a remote. It has no time limit, since a big
/// push can take as long as it takes, but it can be cancelled.
pub fn run_network(dir: &Path, args: &[&str]) -> Result<String> {
    CANCEL_NETWORK.store(false, Ordering::SeqCst);
    let options = Options {
        input: None,
        cancel: Some(&CANCEL_NETWORK),
    };
    let bytes = execute(dir, args, Duration::from_secs(24 * 60 * 60), &options)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Stops the running fetch, pull or push, if any.
pub fn cancel_network() {
    CANCEL_NETWORK.store(true, Ordering::SeqCst);
}

#[derive(Default)]
struct Options<'a> {
    input: Option<&'a [u8]>,
    cancel: Option<&'a AtomicBool>,
}

fn execute(dir: &Path, args: &[&str], timeout: Duration, options: &Options) -> Result<Vec<u8>> {
    let executable =
        executable().ok_or_else(|| AppError::Unavailable("git is not installed".into()))?;
    let mut child = Command::new(executable)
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
        .stdin(if options.input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| AppError::Unavailable(format!("cannot run git: {err}")))?;

    // Feed the input from a thread too: Git may write before it has read it all.
    let feeder = options.input.and_then(|input| {
        let mut stdin = child.stdin.take()?;
        let input = input.to_vec();
        Some(thread::spawn(move || {
            let _ = stdin.write_all(&input);
        }))
    });

    // Drain both pipes while waiting, or a chatty command would block on a
    // full pipe.
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::Unavailable(format!(
                    "git {} took longer than {} seconds",
                    args.first().copied().unwrap_or(""),
                    timeout.as_secs()
                )));
            }
            Ok(None)
                if options
                    .cancel
                    .is_some_and(|flag| flag.load(Ordering::SeqCst)) =>
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::Unavailable("cancelled".into()));
            }
            Ok(None) => thread::sleep(Duration::from_millis(2)),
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
    let message = String::from_utf8_lossy(&stderr.join().unwrap_or_default())
        .trim()
        .to_owned();
    Err(AppError::Unavailable(if message.is_empty() {
        format!("git {} failed", args.join(" "))
    } else {
        message
    }))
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
        let output = Command::new(path)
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
        // `git credential-cache--daemon`-style waiting is not portable, so use an
        // alias that sleeps.
        let error = run_bytes(
            dir.path(),
            &["-c", "alias.nap=!sleep 5", "nap"],
            Duration::from_millis(100),
        );
        if cfg!(unix) {
            assert!(error.unwrap_err().to_string().contains("took longer"));
        }
    }

    #[test]
    fn this_machine_has_a_usable_git() {
        assert!(available());
    }
}
