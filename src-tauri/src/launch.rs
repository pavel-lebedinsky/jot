//! Files handed to Jot from outside: Finder's "Open With", dropping files on
//! the Dock icon (macOS sends these as "open" events), and command-line
//! arguments.
//!
//! Such requests can arrive before the frontend is listening, especially at
//! launch, so they wait in a queue until the frontend asks for them.

use std::{
    mem,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Emitter, EventTarget};

use crate::windows;

/// Event carrying a list of paths to open, once the frontend is ready.
pub const OPEN_PATHS_EVENT: &str = "open-paths";

#[derive(Default)]
pub struct LaunchQueue {
    inner: Mutex<QueueState>,
}

#[derive(Default)]
struct QueueState {
    frontend_ready: bool,
    pending: Vec<PathBuf>,
}

impl LaunchQueue {
    /// Opens `paths` in the frontmost window if one is ready, otherwise
    /// queues them for the next window to start (opening one if needed).
    pub fn open(&self, app: &AppHandle, paths: Vec<PathBuf>) {
        if paths.is_empty() {
            return;
        }
        let target = windows::frontmost_window(app);
        if target.is_none() {
            self.lock().frontend_ready = false;
        }
        let Some(paths) = self.enqueue(paths) else {
            if target.is_none()
                && let Err(err) = windows::new_window(app)
            {
                log::error!("cannot open a window for files: {err}");
            }
            return;
        };
        if let Some(window) = target {
            let target = EventTarget::webview_window(window.label());
            if let Err(err) = app.emit_to(target, OPEN_PATHS_EVENT, &paths) {
                log::error!("cannot ask the window to open files: {err}");
            }
        }
    }

    /// Hands the queued paths to the frontend and delivers later ones
    /// directly as events.
    pub fn take(&self) -> Vec<PathBuf> {
        let mut state = self.lock();
        state.frontend_ready = true;
        mem::take(&mut state.pending)
    }

    /// Queues `paths`, or returns them if they should be delivered now.
    fn enqueue(&self, paths: Vec<PathBuf>) -> Option<Vec<PathBuf>> {
        if paths.is_empty() {
            return None;
        }
        let mut state = self.lock();
        if state.frontend_ready {
            Some(paths)
        } else {
            state.pending.extend(paths);
            None
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, QueueState> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// File paths among command-line arguments (flags are ignored), made
/// absolute against `cwd`.
pub fn paths_from_args(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        .filter(|arg| !arg.is_empty() && !arg.starts_with('-'))
        .map(|arg| cwd.join(arg))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queues_until_the_frontend_takes_the_paths() {
        let queue = LaunchQueue::default();
        assert_eq!(queue.enqueue(vec!["/a".into()]), None);
        assert_eq!(queue.enqueue(vec!["/b".into()]), None);

        assert_eq!(queue.take(), vec![PathBuf::from("/a"), PathBuf::from("/b")]);
        assert_eq!(queue.enqueue(vec!["/c".into()]), Some(vec!["/c".into()]));
        assert!(queue.take().is_empty());
    }

    #[test]
    fn ignores_empty_requests() {
        let queue = LaunchQueue::default();
        queue.take();
        assert_eq!(queue.enqueue(vec![]), None);
    }

    #[test]
    fn reads_paths_from_arguments() {
        let args = ["jot", "notes.txt", "--flag", "/abs/file.md", "-psn_0_123"].map(String::from);
        assert_eq!(
            paths_from_args(args, Path::new("/home/me")),
            vec![
                PathBuf::from("/home/me/notes.txt"),
                PathBuf::from("/abs/file.md")
            ]
        );
    }
}
