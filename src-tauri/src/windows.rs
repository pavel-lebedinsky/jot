//! Multiple windows, each with its own session (tabs and unsaved text).
//!
//! Every window has a stable id; its session lives in
//! `session/windows/<id>/`. `session/windows.json` records which windows are
//! open (restored at launch), recently closed windows (for Reopen Closed
//! Window) and folder workspaces: closing a window that shows a folder keeps
//! its session, and opening that folder again brings its tabs back.
//!
//! Rules:
//! - Closing the last window quits; everything open at quit comes back.
//! - Closing one of several windows keeps its session: as the folder's
//!   workspace if it has a folder, and in the closed-windows list either way.
//! - A folder is shown in at most one window.

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{
    error::{AppError, IoResultExt, Result},
    files,
    ipc::ExternalRequests,
    menu,
    recent::Recents,
    session::{Manifest, SessionStore},
};

const STATE_FILE: &str = "windows.json";
const WINDOWS_DIR: &str = "windows";
const LABEL_PREFIX: &str = "w-";
/// How many closed windows Reopen Closed Window remembers.
pub const MAX_CLOSED: usize = 20;
/// Offset of a new window from the current one, so both stay visible.
const CASCADE: f64 = 28.0;

/// Which windows exist, persisted in `windows.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowsState {
    /// Windows to show at launch, the most recently used last.
    pub open: Vec<String>,
    /// Recently closed windows, most recent first.
    pub closed: Vec<String>,
    /// For each folder, the window session holding its tabs.
    pub workspaces: BTreeMap<PathBuf, String>,
}

impl WindowsState {
    pub fn opened(&mut self, id: &str) {
        self.closed.retain(|other| other != id);
        if !self.open.iter().any(|other| other == id) {
            self.open.push(id.to_owned());
        }
    }

    /// Records that window `id` closed while others stayed open. Returns the
    /// sessions nothing refers to any more, which can be deleted.
    pub fn closed(&mut self, id: &str, folder: Option<PathBuf>, blank: bool) -> Vec<String> {
        self.open.retain(|other| other != id);
        self.closed.retain(|other| other != id);
        if blank {
            return vec![id.to_owned()];
        }
        let mut forgotten = Vec::new();
        if let Some(folder) = folder
            && let Some(previous) = self.workspaces.insert(folder, id.to_owned())
            && previous != id
        {
            forgotten.push(previous);
        }
        self.closed.insert(0, id.to_owned());
        while self.closed.len() > MAX_CLOSED {
            if let Some(evicted) = self.closed.pop()
                && !self.is_workspace(&evicted)
            {
                forgotten.push(evicted);
            }
        }
        for gone in &forgotten {
            self.forget(gone);
        }
        forgotten
    }

    /// The most recently closed window, removed from the list.
    pub fn take_closed(&mut self) -> Option<String> {
        if self.closed.is_empty() {
            None
        } else {
            Some(self.closed.remove(0))
        }
    }

    pub fn workspace(&self, folder: &Path) -> Option<&str> {
        self.workspaces.get(folder).map(String::as_str)
    }

    /// Removes every reference to window `id`.
    pub fn forget(&mut self, id: &str) {
        self.open.retain(|other| other != id);
        self.closed.retain(|other| other != id);
        self.workspaces.retain(|_, other| other != id);
    }

    fn is_workspace(&self, id: &str) -> bool {
        self.workspaces.values().any(|other| other == id)
    }
}

pub fn label_for(id: &str) -> String {
    format!("{LABEL_PREFIX}{id}")
}

pub fn id_for(label: &str) -> Option<&str> {
    label.strip_prefix(LABEL_PREFIX)
}

pub struct WindowRegistry {
    root: PathBuf,
    inner: Mutex<Inner>,
    counter: AtomicU64,
}

#[derive(Default)]
struct Inner {
    state: WindowsState,
    sessions: HashMap<String, Arc<SessionStore>>,
    /// Window labels in the order they were focused, most recent last.
    focus: Vec<String>,
}

impl WindowRegistry {
    /// Loads the window list from the session directory, converting a
    /// single-window session from earlier versions.
    pub fn load(root: impl Into<PathBuf>) -> Self {
        let root = root.into();
        let registry = Self {
            inner: Mutex::new(Inner::default()),
            counter: AtomicU64::new(0),
            root,
        };
        let mut state = registry.read_state().unwrap_or_default();
        if let Some(id) = registry.migrate_single_window_session() {
            state.opened(&id);
        }
        let windows_dir = registry.root.join(WINDOWS_DIR);
        let exists = |id: &String| windows_dir.join(id).is_dir();
        state.open.retain(exists);
        state.closed.retain(exists);
        state.workspaces.retain(|_, id| exists(id));
        registry.lock().state = state;
        registry.save();
        registry
    }

    pub fn new_id(&self) -> String {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or_default();
        let count = self.counter.fetch_add(1, Ordering::Relaxed);
        format!("{millis:x}{count:04x}")
    }

    pub fn session(&self, id: &str) -> Arc<SessionStore> {
        let mut inner = self.lock();
        Arc::clone(
            inner.sessions.entry(id.to_owned()).or_insert_with(|| {
                Arc::new(SessionStore::new(self.root.join(WINDOWS_DIR).join(id)))
            }),
        )
    }

    /// Changes the window list and saves it.
    pub fn update<T>(&self, change: impl FnOnce(&mut WindowsState) -> T) -> T {
        let result = change(&mut self.lock().state);
        self.save();
        result
    }

    pub fn state(&self) -> WindowsState {
        self.lock().state.clone()
    }

    pub fn delete_session(&self, id: &str) {
        self.lock().sessions.remove(id);
        let dir = self.root.join(WINDOWS_DIR).join(id);
        if let Err(err) = fs::remove_dir_all(&dir)
            && err.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!("cannot delete {}: {err}", dir.display());
        }
    }

    pub fn focused(&self, label: &str) {
        let mut inner = self.lock();
        inner.focus.retain(|other| other != label);
        inner.focus.push(label.to_owned());
    }

    pub fn destroyed(&self, label: &str) {
        self.lock().focus.retain(|other| other != label);
    }

    /// `labels` ordered from least to most recently focused.
    pub fn by_focus(&self, mut labels: Vec<String>) -> Vec<String> {
        let focus = self.lock().focus.clone();
        labels.sort_by_key(|label| focus.iter().position(|other| other == label));
        labels
    }

    fn read_state(&self) -> Option<WindowsState> {
        let path = self.root.join(STATE_FILE);
        let text = fs::read_to_string(&path).ok()?;
        serde_json::from_str(&text)
            .inspect_err(|err| log::error!("ignoring corrupt {}: {err}", path.display()))
            .ok()
    }

    fn save(&self) {
        let state = self.lock().state.clone();
        let result = serde_json::to_string_pretty(&state)
            .map_err(AppError::from)
            .and_then(|json| {
                fs::create_dir_all(&self.root).at(&self.root)?;
                files::write_text_atomic(&self.root.join(STATE_FILE), &json)
            });
        if let Err(err) = result {
            log::error!("cannot save the window list: {err}");
        }
    }

    /// Moves a session from before multiple windows existed (a manifest at
    /// the session root) into a window of its own.
    fn migrate_single_window_session(&self) -> Option<String> {
        let manifest = self.root.join("manifest.json");
        if !manifest.is_file() {
            return None;
        }
        let id = self.new_id();
        let dir = self.root.join(WINDOWS_DIR).join(&id);
        let moved = fs::create_dir_all(&dir)
            .and_then(|()| fs::rename(&manifest, dir.join("manifest.json")))
            .and_then(|()| {
                let buffers = self.root.join("buffers");
                if buffers.is_dir() {
                    fs::rename(buffers, dir.join("buffers"))
                } else {
                    Ok(())
                }
            });
        match moved {
            Ok(()) => {
                log::info!("moved the previous session into window {id}");
                Some(id)
            }
            Err(err) => {
                log::error!("cannot convert the previous session: {err}");
                None
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

// ---------------------------------------------------------------- windows --

fn registry(app: &AppHandle) -> tauri::State<'_, WindowRegistry> {
    app.state::<WindowRegistry>()
}

/// Opens the windows that were open at the last quit; if there were none,
/// the most recently closed one; otherwise a new empty window.
pub fn restore_windows(app: &AppHandle) -> Result<()> {
    let registry = registry(app);
    let mut ids = registry.state().open;
    if ids.is_empty()
        && let Some(id) = registry.update(WindowsState::take_closed)
    {
        ids.push(id);
    }
    if ids.is_empty() {
        ids.push(registry.new_id());
    }
    for id in ids {
        open_window(app, &id)?;
    }
    Ok(())
}

/// Shows the window with session `id`, creating it if needed.
pub fn open_window(app: &AppHandle, id: &str) -> Result<WebviewWindow> {
    let label = label_for(id);
    if let Some(window) = app.get_webview_window(&label) {
        window.unminimize()?;
        window.set_focus()?;
        return Ok(window);
    }
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Jot")
        .inner_size(1000.0, 700.0)
        .min_inner_size(400.0, 240.0);
    if let Some(current) = frontmost_window(app)
        && let (Ok(position), Ok(scale)) = (current.outer_position(), current.scale_factor())
    {
        let position = position.to_logical::<f64>(scale);
        builder = builder.position(position.x + CASCADE, position.y + CASCADE);
    }
    let window = builder.build()?;
    registry(app).update(|state| state.opened(id));
    Ok(window)
}

pub fn new_window(app: &AppHandle) -> Result<()> {
    let id = registry(app).new_id();
    open_window(app, &id).map(drop)
}

/// Reopens the most recently closed window, if any.
pub fn reopen_closed(app: &AppHandle) -> Result<()> {
    match registry(app).update(WindowsState::take_closed) {
        Some(id) => open_window(app, &id).map(drop),
        None => Ok(()),
    }
}

/// Shows `folder`: focuses the window that already has it, or opens its
/// workspace (its remembered tabs) in a window. `replace` is a blank window
/// to swap out instead of leaving it behind.
pub fn open_folder(app: &AppHandle, folder: &Path, replace: Option<&str>) -> Result<()> {
    let folder = fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let registry = registry(app);
    if app.state::<Recents>().add(&folder) {
        menu::refresh(app);
    }

    let open_ids: Vec<String> = app
        .webview_windows()
        .keys()
        .filter_map(|label| id_for(label).map(String::from))
        .collect();
    if let Some(id) = open_ids
        .iter()
        .find(|id| folder_of(&registry, id).as_deref() == Some(&*folder))
    {
        open_window(app, id)?;
        return Ok(());
    }

    let id = match registry.state().workspace(&folder) {
        Some(id) => id.to_owned(),
        None => {
            let id = registry.new_id();
            registry
                .session(&id)
                .save_manifest(&Manifest::empty(Some(folder.clone())))?;
            id
        }
    };
    open_window(app, &id)?;

    if let Some(label) = replace
        && let (Some(old), Some(window)) = (id_for(label), app.get_webview_window(label))
        && registry
            .session(old)
            .manifest()
            .is_none_or(|m| m.is_blank())
    {
        window.destroy()?;
        registry.update(|state| state.forget(old));
        registry.delete_session(old);
    }
    Ok(())
}

/// Bookkeeping after window `label` closed (its session already flushed).
pub fn window_closed(app: &AppHandle, label: &str) {
    let Some(id) = id_for(label) else { return };
    let registry = registry(app);
    let manifest = registry.session(id).manifest();
    let blank = manifest.as_ref().is_none_or(Manifest::is_blank);
    let folder = manifest.and_then(|m| m.workspace.folder);
    for gone in registry.update(|state| state.closed(id, folder, blank)) {
        registry.delete_session(&gone);
    }
}

/// Records the windows open now, so the next launch restores them.
///
/// Windows opened for a `jot diff` / `jot merge` request exist only for that
/// request: they are left out, and their sessions deleted.
pub fn remember_open_windows(app: &AppHandle) {
    let registry = registry(app);
    let requests = app.state::<ExternalRequests>();
    let labels = registry.by_focus(app.webview_windows().into_keys().collect());
    let mut ids = Vec::new();
    for label in &labels {
        let Some(id) = id_for(label) else { continue };
        if requests.is_pending(label) {
            registry.delete_session(id);
        } else {
            ids.push(id.to_owned());
        }
    }
    registry.update(|state| {
        state.open = ids;
    });
}

/// Forgets the windows opened for `jot diff` / `jot merge` requests, so
/// they are not restored at the next launch. Runs at exit however the app
/// quits (the Dock's Quit and logging out skip the quit handshake).
pub fn forget_request_windows(app: &AppHandle) {
    let registry = registry(app);
    for label in app.state::<ExternalRequests>().pending_labels() {
        if let Some(id) = id_for(&label) {
            registry.update(|state| state.forget(id));
            registry.delete_session(id);
        }
    }
}

/// The window the user is working in: focused, else most recently focused.
pub fn frontmost_window(app: &AppHandle) -> Option<WebviewWindow> {
    let windows = app.webview_windows();
    if let Some(window) = windows.values().find(|w| w.is_focused().unwrap_or(false)) {
        return Some(window.clone());
    }
    let labels = registry(app).by_focus(windows.keys().cloned().collect());
    labels.last().and_then(|label| windows.get(label).cloned())
}

fn folder_of(registry: &WindowRegistry, id: &str) -> Option<PathBuf> {
    let folder = registry.session(id).manifest()?.workspace.folder?;
    Some(fs::canonicalize(&folder).unwrap_or(folder))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(open: &[&str]) -> WindowsState {
        let mut state = WindowsState::default();
        for id in open {
            state.opened(id);
        }
        state
    }

    #[test]
    fn closing_a_plain_window_keeps_it_for_reopening() {
        let mut state = state(&["a", "b"]);
        assert!(state.closed("a", None, false).is_empty());
        assert_eq!(state.open, vec!["b"]);
        assert_eq!(state.take_closed().as_deref(), Some("a"));
        assert_eq!(state.take_closed(), None);
    }

    #[test]
    fn closing_a_blank_window_discards_it() {
        let mut state = state(&["a", "b"]);
        assert_eq!(state.closed("a", None, true), vec!["a"]);
        assert!(state.closed.is_empty());
    }

    #[test]
    fn closing_a_folder_window_makes_it_the_folders_workspace() {
        let mut state = state(&["a", "b"]);
        state.closed("a", Some("/project".into()), false);
        assert_eq!(state.workspace(Path::new("/project")), Some("a"));
        assert_eq!(state.closed, vec!["a"]);

        // Reopening the folder later reuses the same session.
        state.opened("a");
        assert!(state.closed.is_empty());
        assert_eq!(state.workspace(Path::new("/project")), Some("a"));
    }

    #[test]
    fn a_newer_workspace_for_the_same_folder_replaces_the_old_one() {
        let mut state = state(&["a", "b", "c"]);
        state.closed("a", Some("/project".into()), false);
        assert_eq!(state.closed("b", Some("/project".into()), false), vec!["a"]);
        assert_eq!(state.workspace(Path::new("/project")), Some("b"));
        assert_eq!(state.closed, vec!["b"]);
    }

    #[test]
    fn remembers_a_limited_number_of_closed_windows_but_every_workspace() {
        let mut state = WindowsState::default();
        let mut forgotten = Vec::new();
        state.opened("folder");
        state.closed("folder", Some("/project".into()), false);
        for i in 0..MAX_CLOSED + 2 {
            let id = format!("w{i}");
            state.opened(&id);
            forgotten.extend(state.closed(&id, None, false));
        }
        assert_eq!(state.closed.len(), MAX_CLOSED);
        assert_eq!(forgotten, vec!["w0", "w1"]);
        assert_eq!(state.workspace(Path::new("/project")), Some("folder"));
        assert_eq!(state.closed.first().map(String::as_str), Some("w21"));
    }

    #[test]
    fn labels_round_trip() {
        assert_eq!(id_for(&label_for("abc")), Some("abc"));
        assert_eq!(id_for("main"), None);
    }

    #[test]
    fn registry_converts_a_single_window_session() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("session");
        fs::create_dir_all(root.join("buffers")).unwrap();
        fs::write(root.join("manifest.json"), "{}").unwrap();
        fs::write(root.join("buffers/t1.txt"), "unsaved").unwrap();

        let registry = WindowRegistry::load(&root);

        let open = registry.state().open;
        assert_eq!(open.len(), 1);
        let window_dir = root.join(WINDOWS_DIR).join(&open[0]);
        assert!(window_dir.join("manifest.json").is_file());
        assert_eq!(
            fs::read_to_string(window_dir.join("buffers/t1.txt")).unwrap(),
            "unsaved"
        );
        assert!(!root.join("manifest.json").exists());

        // The list survives a reload, and nothing is migrated twice.
        let reloaded = WindowRegistry::load(&root);
        assert_eq!(reloaded.state().open, open);
    }

    #[test]
    fn registry_drops_windows_whose_session_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("session");
        fs::create_dir_all(root.join(WINDOWS_DIR).join("kept")).unwrap();
        fs::write(
            root.join(STATE_FILE),
            r#"{"open":["kept","gone"],"closed":["gone"],"workspaces":{"/p":"gone"}}"#,
        )
        .unwrap();

        let state = WindowRegistry::load(&root).state();
        assert_eq!(state.open, vec!["kept"]);
        assert!(state.closed.is_empty());
        assert!(state.workspaces.is_empty());
    }

    #[test]
    fn ids_are_unique() {
        let dir = tempfile::tempdir().unwrap();
        let registry = WindowRegistry::load(dir.path());
        let a = registry.new_id();
        let b = registry.new_id();
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric()));
    }
}
