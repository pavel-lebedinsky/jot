//! The folders opened recently, for File → Open Recent. Newest first, kept
//! across launches, with each folder listed once.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use crate::files;

/// How many folders the menu remembers and shows.
pub const MAX: usize = 10;
const FILE: &str = "recent-folders.json";

pub struct Recents {
    file: PathBuf,
    folders: Mutex<Vec<PathBuf>>,
}

impl Recents {
    /// Reads the list kept in `data_dir`; a missing or damaged file is an empty list.
    pub fn load(data_dir: &Path) -> Self {
        let file = data_dir.join(FILE);
        let folders = std::fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<PathBuf>>(&text).ok())
            .unwrap_or_default();
        Self {
            file,
            folders: Mutex::new(folders),
        }
    }

    /// Puts `folder` at the top. Returns whether the list changed.
    pub fn add(&self, folder: &Path) -> bool {
        self.update(|list| push_front(list, folder, MAX))
    }

    /// Forgets `folder`, for one that no longer exists.
    pub fn remove(&self, folder: &Path) -> bool {
        self.update(|list| {
            let before = list.len();
            list.retain(|known| known != folder);
            list.len() != before
        })
    }

    /// Forgets `folder` if it no longer exists (moved, renamed, deleted, or
    /// on a drive that is not attached). Returns whether it was gone.
    pub fn forget_if_gone(&self, folder: &Path) -> bool {
        if folder.is_dir() {
            return false;
        }
        self.remove(folder);
        true
    }

    pub fn clear(&self) -> bool {
        self.update(|list| {
            let had = !list.is_empty();
            list.clear();
            had
        })
    }

    /// The folders to show: only those that still exist.
    pub fn list(&self) -> Vec<PathBuf> {
        let folders = self.folders.lock().unwrap_or_else(|e| e.into_inner());
        folders
            .iter()
            .filter(|path| path.is_dir())
            .cloned()
            .collect()
    }

    fn update(&self, change: impl FnOnce(&mut Vec<PathBuf>) -> bool) -> bool {
        let mut folders = self.folders.lock().unwrap_or_else(|e| e.into_inner());
        if !change(&mut folders) {
            return false;
        }
        match serde_json::to_string(&*folders) {
            Ok(json) => {
                if let Err(err) = files::write_text_atomic(&self.file, &json) {
                    log::warn!("cannot save the recent folders: {err}");
                }
            }
            Err(err) => log::warn!("cannot save the recent folders: {err}"),
        }
        true
    }
}

/// Moves `folder` to the front (adding it if new) and keeps `max` entries.
/// Returns whether anything changed.
fn push_front(list: &mut Vec<PathBuf>, folder: &Path, max: usize) -> bool {
    if list.first().is_some_and(|first| first == folder) {
        return false;
    }
    list.retain(|known| known != folder);
    list.insert(0, folder.to_path_buf());
    list.truncate(max);
    true
}

/// Menu labels for `folders`: the folder's name, and where it is only when
/// another listed folder has the same name.
pub fn labels(folders: &[PathBuf], home: Option<&Path>) -> Vec<String> {
    let name = |path: &Path| {
        path.file_name().map_or_else(
            || path.display().to_string(),
            |n| n.to_string_lossy().into_owned(),
        )
    };
    folders
        .iter()
        .map(|folder| {
            let own = name(folder);
            let shared = folders.iter().filter(|other| name(other) == own).count() > 1;
            if !shared {
                return own;
            }
            let parent = folder.parent().unwrap_or(folder);
            format!("{own} — {}", tilde(parent, home))
        })
        .collect()
}

/// A label as menus need it: `&` marks a keyboard shortcut on Windows and
/// Linux (and is dropped on macOS), so a real one is written twice.
pub fn menu_text(label: &str) -> String {
    label.replace('&', "&&")
}

/// `path` with the home folder written as `~`.
fn tilde(path: &Path, home: Option<&Path>) -> String {
    match home.and_then(|home| path.strip_prefix(home).ok()) {
        Some(rest) if rest.as_os_str().is_empty() => "~".to_owned(),
        Some(rest) => format!("~/{}", rest.display()),
        None => path.display().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(list: &[&str]) -> Vec<PathBuf> {
        list.iter().map(PathBuf::from).collect()
    }

    #[test]
    fn newest_first_without_duplicates() {
        let mut list = paths(&["/a", "/b", "/c"]);
        assert!(push_front(&mut list, Path::new("/c"), 10));
        assert_eq!(list, paths(&["/c", "/a", "/b"]));
        assert!(push_front(&mut list, Path::new("/d"), 10));
        assert_eq!(list, paths(&["/d", "/c", "/a", "/b"]));
    }

    #[test]
    fn reopening_the_newest_changes_nothing() {
        let mut list = paths(&["/a", "/b"]);
        assert!(!push_front(&mut list, Path::new("/a"), 10));
    }

    #[test]
    fn forgets_the_oldest_past_the_limit() {
        let mut list = paths(&["/a", "/b", "/c"]);
        push_front(&mut list, Path::new("/d"), 3);
        assert_eq!(list, paths(&["/d", "/a", "/b"]));
    }

    #[test]
    fn names_folders_and_tells_same_named_ones_apart() {
        let home = PathBuf::from("/Users/me");
        let folders = paths(&[
            "/Users/me/work/app",
            "/Users/me/old/app",
            "/srv/site",
            "/Users/me",
        ]);
        assert_eq!(
            labels(&folders, Some(&home)),
            vec!["app — ~/work", "app — ~/old", "site", "me"]
        );
    }

    #[test]
    fn ampersands_in_names_stay_visible_in_menus() {
        assert_eq!(menu_text("R&D — ~/a&b"), "R&&D — ~/a&&b");
        assert_eq!(menu_text("plain"), "plain");
    }

    #[test]
    fn writes_paths_outside_home_in_full() {
        let folders = paths(&["/srv/a/app", "/mnt/b/app"]);
        assert_eq!(
            labels(&folders, Some(Path::new("/Users/me"))),
            vec!["app — /srv/a", "app — /mnt/b"]
        );
    }

    #[test]
    fn keeps_the_list_between_launches_and_skips_missing_folders() {
        let data = tempfile::tempdir().unwrap();
        let kept = tempfile::tempdir().unwrap();
        let gone = tempfile::tempdir().unwrap();
        let recents = Recents::load(data.path());
        assert!(recents.add(gone.path()));
        assert!(recents.add(kept.path()));
        let gone_path = gone.path().to_path_buf();
        drop(gone);

        let reloaded = Recents::load(data.path());
        assert_eq!(reloaded.list(), vec![kept.path().to_path_buf()]);
        // Still remembered until it is opened and found missing.
        assert!(reloaded.remove(&gone_path));
        assert!(!reloaded.remove(&gone_path));
    }

    #[test]
    fn forgets_a_picked_folder_only_if_it_is_gone() {
        let data = tempfile::tempdir().unwrap();
        let kept = tempfile::tempdir().unwrap();
        let gone = tempfile::tempdir().unwrap();
        let gone_path = gone.path().to_path_buf();
        let recents = Recents::load(data.path());
        recents.add(&gone_path);
        recents.add(kept.path());

        assert!(!recents.forget_if_gone(kept.path()));
        drop(gone);
        assert!(recents.forget_if_gone(&gone_path));
        // Gone for good, also after a relaunch, and the other one is kept.
        let reloaded = Recents::load(data.path());
        assert!(!reloaded.remove(&gone_path));
        assert_eq!(reloaded.list(), vec![kept.path().to_path_buf()]);
    }

    #[test]
    fn clearing_empties_the_list_for_good() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let recents = Recents::load(data.path());
        recents.add(folder.path());
        assert!(recents.clear());
        assert!(!recents.clear());
        assert!(Recents::load(data.path()).list().is_empty());
    }

    #[test]
    fn a_damaged_file_is_an_empty_list() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join(FILE), "not json").unwrap();
        assert!(Recents::load(data.path()).list().is_empty());
    }
}
