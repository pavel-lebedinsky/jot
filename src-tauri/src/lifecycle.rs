//! Closing windows and quitting without losing work.
//!
//! Before a window goes away its frontend must save its session. The
//! backend asks (`close-requested` to one window, `quit-requested` to all),
//! each window flushes and calls the `window_flushed` command, and a timeout
//! guarantees progress if a window never answers.
//!
//! Closing the last window quits the app, keeping everything for the next
//! launch.

use std::{
    collections::HashSet,
    sync::{Mutex, MutexGuard},
    thread,
    time::Duration,
};

use tauri::{AppHandle, Emitter, EventTarget, Manager};

use crate::windows;

pub const QUIT_REQUESTED_EVENT: &str = "quit-requested";
pub const CLOSE_REQUESTED_EVENT: &str = "close-requested";

const FLUSH_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct Lifecycle {
    inner: Mutex<State>,
}

#[derive(Default)]
struct State {
    quitting: bool,
    /// Windows that still have to flush before the app exits.
    quit_pending: HashSet<String>,
    /// Windows that are flushing before they close.
    close_pending: HashSet<String>,
}

impl Lifecycle {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn take_pending_close(&self, label: &str) -> bool {
        self.lock().close_pending.remove(label)
    }
}

fn lifecycle(app: &AppHandle) -> tauri::State<'_, Lifecycle> {
    app.state::<Lifecycle>()
}

/// Quits the app once every window has saved its session.
pub fn request_quit(app: &AppHandle) {
    let labels: Vec<String> = app.webview_windows().into_keys().collect();
    {
        let life = lifecycle(app);
        let mut state = life.lock();
        if state.quitting {
            return;
        }
        state.quitting = true;
        state.quit_pending = labels.iter().cloned().collect();
    }
    windows::remember_open_windows(app);
    if labels.is_empty() {
        app.exit(0);
        return;
    }
    if let Err(err) = app.emit(QUIT_REQUESTED_EVENT, ()) {
        log::error!("cannot ask windows to save: {err}");
        app.exit(0);
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(FLUSH_TIMEOUT);
        log::warn!("not every window confirmed saving; exiting anyway");
        app.exit(0);
    });
}

/// Closes window `label` after it saved its session; closing the last
/// window quits instead.
pub fn request_close(app: &AppHandle, label: &str) {
    {
        let life = lifecycle(app);
        let mut state = life.lock();
        if state.quitting || state.close_pending.contains(label) {
            return;
        }
        let others = app
            .webview_windows()
            .into_keys()
            .filter(|other| other != label && !state.close_pending.contains(other))
            .count();
        if others == 0 {
            drop(state);
            request_quit(app);
            return;
        }
        state.close_pending.insert(label.to_owned());
    }
    let target = EventTarget::webview_window(label);
    if let Err(err) = app.emit_to(target, CLOSE_REQUESTED_EVENT, ()) {
        log::error!("cannot ask window {label} to save: {err}");
        finish_close(app, label);
        return;
    }
    let app = app.clone();
    let label = label.to_owned();
    thread::spawn(move || {
        thread::sleep(FLUSH_TIMEOUT);
        if lifecycle(&app).take_pending_close(&label) {
            log::warn!("window {label} did not confirm saving; closing anyway");
            close_now(&app, &label);
        }
    });
}

/// A window reports that its session is saved.
pub fn window_flushed(app: &AppHandle, label: &str) {
    let life = lifecycle(app);
    let mut state = life.lock();
    if state.quitting {
        state.quit_pending.remove(label);
        if state.quit_pending.is_empty() {
            drop(state);
            app.exit(0);
        }
    } else if state.close_pending.remove(label) {
        drop(state);
        close_now(app, label);
    }
}

fn finish_close(app: &AppHandle, label: &str) {
    if lifecycle(app).take_pending_close(label) {
        close_now(app, label);
    }
}

fn close_now(app: &AppHandle, label: &str) {
    windows::window_closed(app, label);
    if let Some(window) = app.get_webview_window(label)
        && let Err(err) = window.destroy()
    {
        log::error!("cannot close window {label}: {err}");
    }
}
