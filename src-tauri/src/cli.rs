//! The `jot` command line, run before any window exists:
//!
//! ```text
//! jot [FILE...]                       open files in the running Jot (or start it)
//! jot diff LEFT RIGHT                 compare two files; waits until closed
//! jot merge LOCAL BASE REMOTE MERGED  three-way merge for `git mergetool`;
//!                                     exits 0 once the result is saved
//! ```

use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::time::Duration;

use crate::ipc::Request;

const USAGE: &str = "usage: jot [FILE...]
       jot diff LEFT RIGHT
       jot merge LOCAL BASE REMOTE MERGED";

/// What the command line asked for.
#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    /// Plain files (possibly none): handled by a running Jot if there is
    /// one, otherwise by starting the app normally.
    Open(Vec<PathBuf>),
    /// Needs the app, and waits for its answer.
    Wait(Request),
    Help,
    Invalid(String),
}

pub fn parse(args: &[String], cwd: &Path) -> Command {
    let absolute = |arg: &String| cwd.join(arg);
    match args.get(1).map(String::as_str) {
        Some("-h" | "--help" | "help") => Command::Help,
        Some("diff") => match &args[2..] {
            [left, right] => Command::Wait(Request::Diff {
                left: absolute(left),
                right: absolute(right),
            }),
            _ => Command::Invalid("diff needs two files".into()),
        },
        Some("merge") => match &args[2..] {
            [local, base, remote, merged] => Command::Wait(Request::Merge {
                local: absolute(local),
                base: absolute(base),
                remote: absolute(remote),
                merged: absolute(merged),
            }),
            _ => Command::Invalid("merge needs LOCAL BASE REMOTE MERGED".into()),
        },
        _ => Command::Open(
            args.iter()
                .skip(1)
                // macOS passes `-psn_...` when launching from Finder.
                .filter(|arg| !arg.is_empty() && !arg.starts_with('-'))
                .map(absolute)
                .collect(),
        ),
    }
}

/// Handles the command line. Returns an exit code when the process is done,
/// or `None` to start the app's windows normally.
pub fn run(args: &[String]) -> Option<i32> {
    let cwd = std::env::current_dir().unwrap_or_default();
    match parse(args, &cwd) {
        Command::Help => {
            println!("{USAGE}");
            Some(0)
        }
        Command::Invalid(message) => {
            eprintln!("jot: {message}\n{USAGE}");
            Some(2)
        }
        Command::Open(paths) => forward_open(paths),
        Command::Wait(request) => Some(wait_for(&request)),
    }
}

#[cfg(unix)]
fn forward_open(paths: Vec<PathBuf>) -> Option<i32> {
    let socket = crate::ipc::socket_path(&crate::ipc::data_dir()?);
    // Another Jot is running: let it open the files.
    crate::ipc::send(&socket, &Request::Open { paths })
        .ok()
        .map(|_| 0)
}

#[cfg(not(unix))]
fn forward_open(_paths: Vec<PathBuf>) -> Option<i32> {
    None
}

#[cfg(unix)]
fn wait_for(request: &Request) -> i32 {
    let Some(data_dir) = crate::ipc::data_dir() else {
        eprintln!("jot: cannot find the app's data folder");
        return 2;
    };
    let socket = crate::ipc::socket_path(&data_dir);
    if crate::ipc::send(&socket, &Request::Open { paths: vec![] }).is_err() {
        if let Err(err) = start_app() {
            eprintln!("jot: cannot start Jot: {err}");
            return 2;
        }
        if !wait_for_app(&socket, Duration::from_secs(30)) {
            eprintln!("jot: Jot did not start in time");
            return 2;
        }
    }
    match crate::ipc::send(&socket, request) {
        Ok(reply) => {
            if let Some(message) = reply.message {
                eprintln!("jot: {message}");
            }
            i32::from(!reply.ok)
        }
        Err(err) => {
            eprintln!("jot: lost contact with Jot: {err}");
            2
        }
    }
}

#[cfg(not(unix))]
fn wait_for(_request: &Request) -> i32 {
    eprintln!("jot: diff and merge from the command line are not supported on this platform yet");
    2
}

/// Starts the app the way the OS would: through the bundle on macOS, so it
/// gets its Dock icon and menu bar.
#[cfg(unix)]
fn start_app() -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    let bundle = exe
        .ancestors()
        .find(|dir| dir.extension().is_some_and(|ext| ext == "app"));
    let mut command = match bundle {
        Some(bundle) if cfg!(target_os = "macos") => {
            let mut open = std::process::Command::new("open");
            open.arg(bundle);
            open
        }
        _ => std::process::Command::new(exe),
    };
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(drop)
}

#[cfg(unix)]
fn wait_for_app(socket: &Path, timeout: Duration) -> bool {
    let start = std::time::Instant::now();
    while start.elapsed() < timeout {
        if crate::ipc::send(socket, &Request::Open { paths: vec![] }).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("jot")
            .chain(list.iter().copied())
            .map(String::from)
            .collect()
    }

    #[test]
    fn parses_files_relative_to_the_working_folder() {
        assert_eq!(
            parse(
                &args(&["a.txt", "/abs/b.md", "-psn_0_1"]),
                Path::new("/work")
            ),
            Command::Open(vec!["/work/a.txt".into(), "/abs/b.md".into()])
        );
        assert_eq!(parse(&args(&[]), Path::new("/w")), Command::Open(vec![]));
    }

    #[test]
    fn parses_diff_and_merge() {
        assert_eq!(
            parse(&args(&["diff", "l", "/r"]), Path::new("/w")),
            Command::Wait(Request::Diff {
                left: "/w/l".into(),
                right: "/r".into()
            })
        );
        assert_eq!(
            parse(&args(&["merge", "l", "b", "r", "m"]), Path::new("/w")),
            Command::Wait(Request::Merge {
                local: "/w/l".into(),
                base: "/w/b".into(),
                remote: "/w/r".into(),
                merged: "/w/m".into(),
            })
        );
    }

    #[test]
    fn rejects_wrong_argument_counts() {
        assert!(matches!(
            parse(&args(&["diff", "one"]), Path::new("/")),
            Command::Invalid(_)
        ));
        assert!(matches!(
            parse(&args(&["merge", "a", "b"]), Path::new("/")),
            Command::Invalid(_)
        ));
        assert_eq!(parse(&args(&["--help"]), Path::new("/")), Command::Help);
    }
}
