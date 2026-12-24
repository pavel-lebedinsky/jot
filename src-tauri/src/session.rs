//! Persistent editor session: which tabs are open and any unsaved text.
//!
//! On-disk layout under the session root:
//!
//! ```text
//! manifest.json        tab list, active tab, cursor positions
//! buffers/<id>.txt     unsaved contents of each dirty tab
//! ```
//!
//! The frontend writes buffers first and the manifest second. Saving the
//! manifest prunes buffers that no dirty tab references, so a crash between
//! the two writes leaves at worst an extra buffer, never a dangling reference.

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::encoding::UTF_8;
use crate::git;
use crate::{
    error::{AppError, IoResultExt, Result},
    files,
};

pub const MANIFEST_VERSION: u32 = 1;
const MANIFEST_FILE: &str = "manifest.json";
const BUFFERS_DIR: &str = "buffers";
const BUFFER_EXTENSION: &str = "txt";
const MAX_ID_LEN: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Selection {
    pub anchor: usize,
    pub head: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabRecord {
    pub id: String,
    pub path: Option<PathBuf>,
    /// Whether the tab has unsaved changes stored in `buffers/<id>.txt`.
    pub dirty: bool,
    #[serde(default)]
    pub selection: Option<Selection>,
    /// Text offset of the first visible line, so the view reopens where it was.
    #[serde(default)]
    pub scroll_anchor: Option<usize>,
    /// Modification time of the file when the tab last matched it; detects
    /// changes made by other programs, even while Jot was closed.
    #[serde(default)]
    pub disk_modified: Option<u64>,
    /// Set for a read-only tab; its text is read from Git again on restore.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<FileVersion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub markdown_mode: Option<MarkdownMode>,
    /// The file's encoding (or `binary`) when it is not plain UTF-8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bom: bool,
    /// 1 for a tab in the second pane of a split view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pane: Option<u8>,
    /// Set for a second view of the tab with this id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_to: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SidebarView {
    #[default]
    Files,
    Search,
    Commit,
}

/// How a tab shows Markdown, when not as its source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MarkdownMode {
    Live,
    Preview,
}

/// An old version of a file shown in a read-only tab: `path` (relative to the
/// repository `root`) as of the commit `rev`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileVersion {
    pub root: PathBuf,
    pub rev: String,
    pub path: String,
}

/// The open folder and how the sidebar looked.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkspaceState {
    pub folder: Option<PathBuf>,
    pub sidebar_visible: bool,
    pub sidebar_view: SidebarView,
    /// Width in CSS pixels; `None` uses the default.
    pub sidebar_width: Option<u32>,
    /// The panes of a split view are one above the other.
    pub split_down: bool,
    /// The sidebar shows the outline; `sidebar_view` then says `Files`.
    pub sidebar_outline: bool,
    /// The first pane's percentage of a split view.
    pub split_share: Option<u32>,
    /// This window's zoom of the editor's text, in font-size steps.
    pub zoom: i32,
    /// This window's zoom of formatted Markdown.
    pub markdown_zoom: i32,
    /// This window's width of the formatted page, in ems; `None` is normal.
    pub markdown_width: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    pub tabs: Vec<TabRecord>,
    pub active_tab_id: Option<String>,
    #[serde(default)]
    pub workspace: WorkspaceState,
    /// The tab shown by the pane without the focus.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other_active_tab_id: Option<String>,
}

impl Manifest {
    /// The session of a new window showing `folder` (or nothing).
    pub fn empty(folder: Option<PathBuf>) -> Self {
        let sidebar_visible = folder.is_some();
        Self {
            version: MANIFEST_VERSION,
            tabs: Vec::new(),
            active_tab_id: None,
            other_active_tab_id: None,
            workspace: WorkspaceState {
                folder,
                sidebar_visible,
                sidebar_view: SidebarView::Files,
                sidebar_width: None,
                split_down: false,
                sidebar_outline: false,
                split_share: None,
                zoom: 0,
                markdown_zoom: 0,
                markdown_width: None,
            },
        }
    }

    /// True when there is nothing worth keeping: no folder, no files and no
    /// unsaved text (an untitled tab without changes is empty).
    pub fn is_blank(&self) -> bool {
        self.workspace.folder.is_none()
            && self
                .tabs
                .iter()
                .all(|tab| tab.path.is_none() && !tab.dirty && tab.version.is_none())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredTab {
    pub id: String,
    pub path: Option<PathBuf>,
    pub content: String,
    pub dirty: bool,
    pub selection: Option<Selection>,
    pub scroll_anchor: Option<usize>,
    pub disk_modified: Option<u64>,
    pub version: Option<FileVersion>,
    pub markdown_mode: Option<MarkdownMode>,
    pub encoding: Option<String>,
    pub bom: bool,
    /// 1 for a tab in the second pane of a split view.
    pub pane: Option<u8>,
    /// Set for a second view of the tab with this id.
    pub linked_to: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredSession {
    pub tabs: Vec<RestoredTab>,
    pub active_tab_id: Option<String>,
    pub workspace: WorkspaceState,
    /// The tab shown by the pane without the focus.
    pub other_active_tab_id: Option<String>,
}

pub struct SessionStore {
    root: PathBuf,
    /// Serializes writes so manifest pruning never races a buffer write.
    lock: Mutex<()>,
}

impl SessionStore {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            lock: Mutex::new(()),
        }
    }

    pub fn save_buffer(&self, id: &str, contents: &str) -> Result<()> {
        let path = self.buffer_path(id)?;
        let _guard = self.lock();
        let dir = self.buffers_dir();
        fs::create_dir_all(&dir).at(&dir)?;
        files::write_text_atomic(&path, contents)
    }

    pub fn save_manifest(&self, manifest: &Manifest) -> Result<()> {
        for tab in &manifest.tabs {
            validate_id(&tab.id)?;
        }
        let json = serde_json::to_string_pretty(manifest)?;

        let _guard = self.lock();
        fs::create_dir_all(&self.root).at(&self.root)?;
        files::write_text_atomic(&self.manifest_path(), &json)?;

        let keep: HashSet<&str> = manifest
            .tabs
            .iter()
            .filter(|tab| tab.dirty)
            .map(|tab| tab.id.as_str())
            .collect();
        self.prune_buffers(&keep);
        Ok(())
    }

    /// The saved manifest, if there is a readable one.
    pub fn manifest(&self) -> Option<Manifest> {
        let _guard = self.lock();
        self.load_manifest()
    }

    /// Rebuilds the last session. Never fails: unreadable pieces are logged
    /// and skipped so the editor always starts.
    pub fn restore(&self) -> RestoredSession {
        let _guard = self.lock();
        let Some(manifest) = self.load_manifest() else {
            return self.recover_orphan_buffers();
        };
        let tabs: Vec<RestoredTab> = manifest
            .tabs
            .into_iter()
            .filter_map(|tab| self.restore_tab(tab))
            .collect();
        let active_tab_id = manifest
            .active_tab_id
            .filter(|id| tabs.iter().any(|tab| &tab.id == id));
        let other_active_tab_id = manifest
            .other_active_tab_id
            .filter(|id| tabs.iter().any(|tab| &tab.id == id));
        let mut workspace = manifest.workspace;
        if workspace
            .folder
            .as_deref()
            .is_some_and(|folder| !folder.is_dir())
        {
            log::warn!("the last open folder no longer exists");
            workspace.folder = None;
        }
        RestoredSession {
            tabs,
            active_tab_id,
            other_active_tab_id,
            workspace,
        }
    }

    fn restore_tab(&self, tab: TabRecord) -> Option<RestoredTab> {
        if let Err(err) = validate_id(&tab.id) {
            log::warn!("skipping tab: {err}");
            return None;
        }
        let buffered = if tab.dirty {
            self.read_buffer(&tab.id)
        } else {
            None
        };
        if let Some(version) = tab.version {
            let content = match git::history::show_file(&version.root, &version.rev, &version.path)
            {
                Ok(Some(content)) => content,
                Ok(None) => {
                    log::warn!("skipping tab: {} is not in {}", version.path, version.rev);
                    return None;
                }
                Err(err) => {
                    log::warn!("skipping tab: {err}");
                    return None;
                }
            };
            return Some(RestoredTab {
                id: tab.id,
                path: None,
                content,
                dirty: false,
                selection: tab.selection,
                scroll_anchor: tab.scroll_anchor,
                disk_modified: None,
                version: Some(version),
                markdown_mode: tab.markdown_mode,
                pane: tab.pane,
                linked_to: tab.linked_to,
                encoding: None,
                bom: false,
            });
        }
        // A dirty tab keeps the file time its edits started from, so a
        // change made while Jot was closed is still noticed.
        let mut format = (tab.encoding.clone(), tab.bom);
        let (content, dirty, disk_modified) = match (buffered, &tab.path) {
            (Some(content), _) => (content, true, tab.disk_modified),
            (None, Some(path)) => {
                // As it was read before, if the file still allows that.
                let read = files::read(path, Some(tab.encoding.as_deref().unwrap_or(UTF_8)))
                    .or_else(|_| files::read_text(path));
                match read {
                    Ok(file) => {
                        format = (Some(file.encoding).filter(|name| name != UTF_8), file.bom);
                        (file.content, false, file.modified)
                    }
                    Err(err) => {
                        log::warn!("skipping tab: {err}");
                        return None;
                    }
                }
            }
            (None, None) => (String::new(), false, None),
        };
        Some(RestoredTab {
            id: tab.id,
            path: tab.path,
            content,
            dirty,
            selection: tab.selection,
            scroll_anchor: tab.scroll_anchor,
            disk_modified,
            version: None,
            markdown_mode: tab.markdown_mode,
            pane: tab.pane,
            linked_to: tab.linked_to,
            encoding: format.0,
            bom: format.1,
        })
    }

    /// Without a usable manifest, any unsaved text still on disk comes back
    /// as untitled tabs rather than being lost.
    fn recover_orphan_buffers(&self) -> RestoredSession {
        let Ok(entries) = fs::read_dir(self.buffers_dir()) else {
            return RestoredSession::default();
        };
        let mut tabs: Vec<RestoredTab> = entries
            .flatten()
            .filter_map(|entry| {
                let id = buffer_id(&entry.path())?;
                let content = self.read_buffer(&id)?;
                Some(RestoredTab {
                    id,
                    path: None,
                    content,
                    dirty: true,
                    selection: None,
                    scroll_anchor: None,
                    disk_modified: None,
                    version: None,
                    markdown_mode: None,
                    encoding: None,
                    bom: false,
                    pane: None,
                    linked_to: None,
                })
            })
            .collect();
        tabs.sort_by(|a, b| a.id.cmp(&b.id));
        RestoredSession {
            active_tab_id: tabs.first().map(|tab| tab.id.clone()),
            other_active_tab_id: None,
            tabs,
            workspace: WorkspaceState::default(),
        }
    }

    fn load_manifest(&self) -> Option<Manifest> {
        let path = self.manifest_path();
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return None,
            Err(err) => {
                log::error!("cannot read {}: {err}", path.display());
                return None;
            }
        };
        match serde_json::from_str::<Manifest>(&text) {
            Ok(manifest) if manifest.version == MANIFEST_VERSION => Some(manifest),
            Ok(manifest) => {
                log::warn!("unsupported session version {}", manifest.version);
                quarantine(&path);
                None
            }
            Err(err) => {
                log::error!("corrupt session manifest: {err}");
                quarantine(&path);
                None
            }
        }
    }

    fn read_buffer(&self, id: &str) -> Option<String> {
        let path = self.buffer_path(id).ok()?;
        match fs::read_to_string(&path) {
            Ok(content) => Some(content),
            Err(err) => {
                if err.kind() != std::io::ErrorKind::NotFound {
                    log::warn!("cannot read {}: {err}", path.display());
                }
                None
            }
        }
    }

    /// Deletes everything in `buffers/` except the buffers of `keep`,
    /// including temp files left by an interrupted write.
    fn prune_buffers(&self, keep: &HashSet<&str>) {
        let Ok(entries) = fs::read_dir(self.buffers_dir()) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let kept = buffer_id(&path).is_some_and(|id| keep.contains(id.as_str()));
            if !kept && let Err(err) = fs::remove_file(&path) {
                log::warn!("cannot remove {}: {err}", path.display());
            }
        }
    }

    fn manifest_path(&self) -> PathBuf {
        self.root.join(MANIFEST_FILE)
    }

    fn buffers_dir(&self) -> PathBuf {
        self.root.join(BUFFERS_DIR)
    }

    fn buffer_path(&self, id: &str) -> Result<PathBuf> {
        validate_id(id)?;
        Ok(self.buffers_dir().join(format!("{id}.{BUFFER_EXTENSION}")))
    }

    fn lock(&self) -> MutexGuard<'_, ()> {
        self.lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Ids become file names, so only a safe character set is accepted.
fn validate_id(id: &str) -> Result<()> {
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if valid {
        Ok(())
    } else {
        Err(AppError::InvalidBufferId(id.to_owned()))
    }
}

fn buffer_id(path: &Path) -> Option<String> {
    if path.extension()? != BUFFER_EXTENSION {
        return None;
    }
    let id = path.file_stem()?.to_str()?;
    validate_id(id).ok()?;
    Some(id.to_owned())
}

/// Moves an unusable manifest aside instead of deleting it.
fn quarantine(path: &Path) {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let target = path.with_extension(format!("json.unreadable-{stamp}"));
    if let Err(err) = fs::rename(path, &target) {
        log::error!("cannot move aside {}: {err}", path.display());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(id: &str, path: Option<&Path>, dirty: bool) -> TabRecord {
        TabRecord {
            id: id.into(),
            path: path.map(Path::to_path_buf),
            dirty,
            selection: None,
            scroll_anchor: None,
            disk_modified: None,
            version: None,
            markdown_mode: None,
            encoding: None,
            bom: false,
            pane: None,
            linked_to: None,
        }
    }

    fn manifest(tabs: Vec<TabRecord>, active: Option<&str>) -> Manifest {
        Manifest {
            version: MANIFEST_VERSION,
            tabs,
            active_tab_id: active.map(String::from),
            other_active_tab_id: None,
            workspace: WorkspaceState::default(),
        }
    }

    fn store() -> (tempfile::TempDir, SessionStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::new(dir.path().join("session"));
        (dir, store)
    }

    #[test]
    fn keeps_which_pane_each_tab_is_in() {
        let (_dir, store) = store();
        let mut right = tab("b", None, true);
        right.pane = Some(1);
        right.linked_to = Some("a".into());
        store.save_buffer("a", "left").unwrap();
        store.save_buffer("b", "right").unwrap();
        let mut saved = manifest(vec![tab("a", None, true), right], Some("b"));
        saved.other_active_tab_id = Some("a".into());
        store.save_manifest(&saved).unwrap();

        let restored = store.restore();
        let panes: Vec<_> = restored.tabs.iter().map(|tab| tab.pane).collect();
        assert_eq!(panes, [None, Some(1)]);
        assert_eq!(restored.tabs[1].linked_to.as_deref(), Some("a"));
        assert_eq!(restored.other_active_tab_id.as_deref(), Some("a"));
    }

    #[test]
    fn empty_store_restores_nothing() {
        let (_dir, store) = store();
        assert_eq!(store.restore(), RestoredSession::default());
    }

    #[test]
    fn restores_clean_tabs_from_disk_and_dirty_tabs_from_buffers() {
        let (dir, store) = store();
        let file = dir.path().join("notes.txt");
        fs::write(&file, "on disk").unwrap();

        store.save_buffer("b", "unsaved edit").unwrap();
        store.save_buffer("c", "untitled text").unwrap();
        store
            .save_manifest(&manifest(
                vec![
                    tab("a", Some(&file), false),
                    tab("b", Some(&file), true),
                    tab("c", None, true),
                ],
                Some("b"),
            ))
            .unwrap();

        let restored = store.restore();
        let summary: Vec<_> = restored
            .tabs
            .iter()
            .map(|t| (t.id.as_str(), t.content.as_str(), t.dirty))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("a", "on disk", false),
                ("b", "unsaved edit", true),
                ("c", "untitled text", true),
            ]
        );
        assert_eq!(restored.active_tab_id.as_deref(), Some("b"));
    }

    #[test]
    fn keeps_selection_and_scroll_position() {
        let (_dir, store) = store();
        let mut record = tab("a", None, true);
        record.selection = Some(Selection { anchor: 2, head: 5 });
        record.scroll_anchor = Some(6);
        store.save_buffer("a", "hello\nworld").unwrap();
        store
            .save_manifest(&manifest(vec![record], Some("a")))
            .unwrap();
        let restored = &store.restore().tabs[0];
        assert_eq!(restored.selection, Some(Selection { anchor: 2, head: 5 }));
        assert_eq!(restored.scroll_anchor, Some(6));
    }

    #[test]
    fn reads_manifests_written_before_scroll_positions_were_saved() {
        let (_dir, store) = store();
        fs::create_dir_all(&store.root).unwrap();
        fs::write(
            store.manifest_path(),
            r#"{"version":1,"activeTabId":"a","tabs":[{"id":"a","path":null,"dirty":false}]}"#,
        )
        .unwrap();
        let restored = store.restore();
        assert_eq!(restored.tabs.len(), 1);
        assert_eq!(restored.tabs[0].scroll_anchor, None);
    }

    #[test]
    fn records_file_times_for_change_detection() {
        let (dir, store) = store();
        let file = dir.path().join("a.txt");
        fs::write(&file, "disk").unwrap();
        let mut dirty = tab("d", Some(&file), true);
        dirty.disk_modified = Some(42);
        store.save_buffer("d", "edited").unwrap();
        store
            .save_manifest(&manifest(vec![tab("c", Some(&file), false), dirty], None))
            .unwrap();

        let restored = store.restore();
        // Clean tabs get the file's current time; dirty tabs keep the time
        // their edits were based on.
        assert_eq!(restored.tabs[0].disk_modified, files::modified_time(&file));
        assert_eq!(restored.tabs[1].disk_modified, Some(42));
    }

    #[test]
    fn restores_the_workspace_unless_its_folder_is_gone() {
        let (dir, store) = store();
        let mut saved = manifest(vec![], None);
        saved.workspace = WorkspaceState {
            folder: Some(dir.path().to_path_buf()),
            sidebar_visible: true,
            sidebar_view: SidebarView::Search,
            sidebar_width: Some(320),
            split_down: false,
            sidebar_outline: false,
            split_share: None,
            zoom: 2,
            markdown_zoom: -1,
            markdown_width: Some(60),
        };
        store.save_manifest(&saved).unwrap();
        assert_eq!(store.restore().workspace, saved.workspace);

        saved.workspace.folder = Some(dir.path().join("deleted"));
        store.save_manifest(&saved).unwrap();
        let restored = store.restore().workspace;
        assert_eq!(restored.folder, None);
        assert!(restored.sidebar_visible);
    }

    #[test]
    fn blank_sessions_have_no_folder_files_or_unsaved_text() {
        assert!(Manifest::empty(None).is_blank());
        assert!(!Manifest::empty(Some("/p".into())).is_blank());

        let mut untitled = Manifest::empty(None);
        untitled.tabs.push(tab("a", None, false));
        assert!(untitled.is_blank());
        untitled.tabs.push(tab("b", None, true));
        assert!(!untitled.is_blank());

        let mut with_file = Manifest::empty(None);
        with_file
            .tabs
            .push(tab("c", Some(Path::new("/f.txt")), false));
        assert!(!with_file.is_blank());
    }

    #[test]
    fn reads_back_the_saved_manifest() {
        let (_dir, store) = store();
        assert_eq!(store.manifest(), None);
        let saved = Manifest::empty(Some("/project".into()));
        store.save_manifest(&saved).unwrap();
        assert_eq!(store.manifest(), Some(saved));
    }

    #[test]
    fn skips_clean_tabs_whose_file_is_gone() {
        let (dir, store) = store();
        let gone = dir.path().join("gone.txt");
        store
            .save_manifest(&manifest(vec![tab("a", Some(&gone), false)], Some("a")))
            .unwrap();
        let restored = store.restore();
        assert!(restored.tabs.is_empty());
        assert_eq!(restored.active_tab_id, None);
    }

    #[test]
    fn dirty_tab_with_missing_buffer_falls_back_to_disk() {
        let (dir, store) = store();
        let file = dir.path().join("a.txt");
        fs::write(&file, "disk").unwrap();
        store
            .save_manifest(&manifest(vec![tab("a", Some(&file), true)], None))
            .unwrap();
        let restored = store.restore();
        assert_eq!(restored.tabs[0].content, "disk");
        assert!(!restored.tabs[0].dirty);
    }

    #[test]
    fn saving_manifest_prunes_unreferenced_buffers() {
        let (_dir, store) = store();
        store.save_buffer("keep", "1").unwrap();
        store.save_buffer("saved", "2").unwrap();
        store.save_buffer("closed", "3").unwrap();
        fs::write(store.buffers_dir().join(".jot-stale.tmp"), "").unwrap();

        store
            .save_manifest(&manifest(
                vec![tab("keep", None, true), tab("saved", None, false)],
                None,
            ))
            .unwrap();

        let mut left: Vec<_> = fs::read_dir(store.buffers_dir())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, vec!["keep.txt"]);
    }

    #[test]
    fn rejects_ids_that_are_not_safe_file_names() {
        let (_dir, store) = store();
        for id in ["", "../escape", "a/b", "a.b", &"x".repeat(65)] {
            assert_eq!(
                store.save_buffer(id, "x").unwrap_err().kind(),
                "invalidBufferId",
                "id {id:?}"
            );
        }
        assert!(
            store
                .save_manifest(&manifest(vec![tab("../x", None, true)], None))
                .is_err()
        );
    }

    #[test]
    fn corrupt_manifest_is_moved_aside_and_buffers_are_recovered() {
        let (_dir, store) = store();
        store.save_buffer("b", "second").unwrap();
        store.save_buffer("a", "first").unwrap();
        fs::write(store.manifest_path(), "{ not json").unwrap();

        let restored = store.restore();

        let contents: Vec<_> = restored.tabs.iter().map(|t| t.content.as_str()).collect();
        assert_eq!(contents, vec!["first", "second"]);
        assert!(restored.tabs.iter().all(|t| t.dirty && t.path.is_none()));
        assert!(!store.manifest_path().exists());
        let moved_aside = fs::read_dir(&store.root)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains("unreadable"));
        assert!(moved_aside);
    }

    #[test]
    fn newer_manifest_version_is_not_overwritten_silently() {
        let (_dir, store) = store();
        let mut newer = manifest(vec![], None);
        newer.version = MANIFEST_VERSION + 1;
        fs::create_dir_all(&store.root).unwrap();
        fs::write(
            store.manifest_path(),
            serde_json::to_string(&newer).unwrap(),
        )
        .unwrap();

        assert!(store.restore().tabs.is_empty());
        assert!(!store.manifest_path().exists());
    }

    #[test]
    fn an_old_version_tab_is_read_from_git_again() {
        let repo = git::testing::repo();
        fs::write(repo.path().join("a.txt"), "old\n").unwrap();
        git::testing::commit_all(repo.path(), "one");
        fs::write(repo.path().join("a.txt"), "new\n").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::new(dir.path());
        let record = |id: &str, path: &str| TabRecord {
            id: id.into(),
            path: None,
            dirty: false,
            selection: None,
            scroll_anchor: None,
            disk_modified: None,
            markdown_mode: None,
            encoding: None,
            bom: false,
            pane: None,
            linked_to: None,
            version: Some(FileVersion {
                root: repo.path().to_path_buf(),
                rev: "HEAD".into(),
                path: path.into(),
            }),
        };
        let manifest = Manifest {
            tabs: vec![record("1", "a.txt"), record("2", "gone.txt")],
            ..Manifest::empty(None)
        };
        assert!(!manifest.is_blank());
        store.save_manifest(&manifest).unwrap();

        let restored = store.restore();
        assert_eq!(restored.tabs.len(), 1, "a version that is gone is dropped");
        assert_eq!(restored.tabs[0].content, "old\n");
        assert_eq!(restored.tabs[0].version, manifest.tabs[0].version);
    }

    #[test]
    fn restores_a_file_in_the_encoding_it_was_open_with() {
        let files = tempfile::tempdir().unwrap();
        let path = files.path().join("a.txt");
        fs::write(&path, [0xC0, 0xC1]).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::new(dir.path());
        let record = TabRecord {
            encoding: Some("windows-1251".into()),
            ..tab("t1", Some(&path), false)
        };
        store
            .save_manifest(&manifest(vec![record], Some("t1")))
            .unwrap();

        let restored = &store.restore().tabs[0];
        assert_eq!(restored.content, "АБ");
        assert_eq!(restored.encoding.as_deref(), Some("windows-1251"));
    }
}
