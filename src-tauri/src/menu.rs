//! The native menu bar. Custom items are forwarded to the frontend as a
//! `menu-action` event carrying the item id, which is a command id in
//! `src/commands.ts`; Quit is handled here.

use std::{collections::HashMap, sync::Mutex};

use tauri::{
    AppHandle, Emitter, EventTarget, Manager,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
};

use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::{lifecycle, recent, recent::Recents, windows};

pub const MENU_ACTION_EVENT: &str = "menu-action";

const QUIT: &str = "quit";
const CLEAR_RECENT: &str = "clear_recent";
/// Open Recent entries carry their folder after this prefix: `open_recent:/path`.
const OPEN_RECENT: &str = "open_recent:";

pub fn build(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let shortcuts = app
        .try_state::<Shortcuts>()
        .map(|shortcuts| shortcuts.get())
        .unwrap_or_default();
    // A shortcut the system cannot take must not cost the whole menu.
    let item = |id: &str, text: &str| {
        let keys = shortcuts.get(id).map(String::as_str);
        MenuItem::with_id(app, id, text, true, keys)
            .or_else(|_| MenuItem::with_id(app, id, text, true, None::<&str>))
    };
    let separator = || PredefinedMenuItem::separator(app);
    let quit = MenuItem::with_id(app, QUIT, "Quit Jot", true, Some("CmdOrCtrl+Q"))?;
    let settings = item("open_settings", "Settings…")?;
    let choose_keymap = item("choose_keymap", "Keymap…")?;

    let compare = Submenu::with_items(
        app,
        "Compare",
        true,
        &[
            &item("compare_saved", "With Saved")?,
            &item("compare_head", "With Last Commit (Git)")?,
            &item("compare_clipboard", "With Clipboard")?,
            &item("compare_file", "With File…")?,
            &item("compare_branch", "With Branch…")?,
            &item("compare_revision", "With Revision…")?,
            &separator()?,
            &item("resolve_conflicts", "Resolve Git Conflicts…")?,
        ],
    )?;

    let git = Submenu::with_items(
        app,
        "Git",
        true,
        &[
            &item("show_commit", "Commit…")?,
            &item("show_branches", "Branches…")?,
            &separator()?,
            &item("git_fetch", "Fetch")?,
            &item("git_pull", "Pull")?,
            &item("git_push", "Push…")?,
            &item("git_cancel", "Cancel Fetch, Pull or Push")?,
            &separator()?,
            &item("git_stash", "Stash Changes…")?,
            &item("git_unstash", "Unstash Changes…")?,
            &item("git_abort", "Abort Merge or Rebase…")?,
            &separator()?,
            &item("git_log", "Show Log…")?,
            &item("file_history", "Show File History…")?,
            &item("toggle_blame", "Toggle Blame (Annotate)")?,
        ],
    )?;

    let recent = recent_menu(app)?;

    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("new_tab", "New Tab")?,
            &item("new_window", "New Window")?,
            &item("open", "Open…")?,
            &item("open_folder", "Open Folder…")?,
            &recent,
            &item("close_folder", "Close Folder")?,
            &separator()?,
            &item("save", "Save")?,
            &item("save_as", "Save As…")?,
            &item("save_all", "Save All")?,
            &separator()?,
            &item("reopen_with_encoding", "Reopen with Encoding…")?,
            &item("save_with_encoding", "Save with Encoding…")?,
            &item("toggle_hex", "Toggle Hex Editor")?,
            &separator()?,
            &compare,
            &separator()?,
            &item("reveal_file", "Reveal in Finder")?,
            &separator()?,
            &item("close_tab", "Close Tab")?,
            &item("close_window", "Close Window")?,
            &item("reopen_closed_window", "Reopen Closed Window")?,
        ],
    )?;
    // Elsewhere Settings and Quit live in the File menu; on macOS, in the app menu.
    #[cfg(not(target_os = "macos"))]
    {
        file.append(&separator()?)?;
        file.append(&settings)?;
        file.append(&choose_keymap)?;
        file.append(&quit)?;
    }

    // Undo/redo go to the editor's own history, not the webview's.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &item("undo", "Undo")?,
            &item("redo", "Redo")?,
            &separator()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &separator()?,
            &item("find", "Find…")?,
            &item("find_in_files", "Find in Files…")?,
            &item("replace_in_files", "Replace in Files…")?,
        ],
    )?;

    let go = Submenu::with_items(
        app,
        "Go",
        true,
        &[
            &item("quick_open", "Go to File…")?,
            &item("go_to_symbol", "Go to Symbol…")?,
            &item("go_to_line", "Go to Line…")?,
            &item("next_change", "Next Change")?,
            &item("prev_change", "Previous Change")?,
            &separator()?,
            &item("next_tab", "Next Tab")?,
            &item("prev_tab", "Previous Tab")?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("command_palette", "Command Palette…")?,
            &separator()?,
            &item("toggle_sidebar", "Toggle Sidebar")?,
            &item("show_files", "Show Files")?,
            &item("show_outline", "Show Outline")?,
            &item("toggle_word_wrap", "Toggle Word Wrap")?,
            &item("toggle_minimap", "Toggle Minimap")?,
            &separator()?,
            &item("split_right", "Split Right")?,
            &item("split_down", "Split Down")?,
            &item("focus_other_pane", "Focus Other Pane")?,
            &item("move_to_other_pane", "Move Tab to Other Pane")?,
            &item("open_in_both_panes", "Open Tab in Both Panes")?,
            &separator()?,
            &item("markdown_source", "Markdown Source")?,
            &item("markdown_live", "Markdown Live Editing")?,
            &item("markdown_preview", "Markdown Preview")?,
            &separator()?,
            &item("zoom_in", "Zoom In")?,
            &item("zoom_out", "Zoom Out")?,
            &item("zoom_reset", "Actual Size")?,
            &separator()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;
    // macOS lists the open windows at the end of this menu.
    #[cfg(target_os = "macos")]
    window.set_as_windows_menu_for_nsapp()?;

    #[cfg(target_os = "macos")]
    {
        let app_menu = Submenu::with_items(
            app,
            "Jot",
            true,
            &[
                &PredefinedMenuItem::about(app, None, None)?,
                &separator()?,
                &settings,
                &choose_keymap,
                &separator()?,
                &PredefinedMenuItem::services(app, None)?,
                &separator()?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &separator()?,
                &quit,
            ],
        )?;
        Menu::with_items(app, &[&app_menu, &file, &edit, &go, &git, &view, &window])
    }
    #[cfg(not(target_os = "macos"))]
    {
        Menu::with_items(app, &[&file, &edit, &go, &git, &view, &window])
    }
}

/// File → Open Recent: the folders opened lately, newest first, then
/// Clear Recent Folders. Without any, a single disabled line says so.
fn recent_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let folders = app
        .try_state::<Recents>()
        .map(|recents| recents.list())
        .unwrap_or_default();
    let menu = Submenu::new(app, "Open Recent", true)?;
    if folders.is_empty() {
        menu.append(&MenuItem::with_id(
            app,
            "no_recent",
            "No Recent Folders",
            false,
            None::<&str>,
        )?)?;
        return Ok(menu);
    }
    let home = app.path().home_dir().ok();
    for (folder, label) in folders
        .iter()
        .zip(recent::labels(&folders, home.as_deref()))
    {
        let id = format!("{OPEN_RECENT}{}", folder.display());
        menu.append(&MenuItem::with_id(
            app,
            id,
            recent::menu_text(&label),
            true,
            None::<&str>,
        )?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(
        app,
        CLEAR_RECENT,
        "Clear Recent Folders",
        true,
        None::<&str>,
    )?)?;
    Ok(menu)
}

/// The folder an Open Recent item opens, from its id.
fn recent_folder(id: &str) -> Option<std::path::PathBuf> {
    id.strip_prefix(OPEN_RECENT)
        .filter(|path| !path.is_empty())
        .map(std::path::PathBuf::from)
}

/// The menu's shortcuts by command id, as the frontend's keymap has them.
#[derive(Default)]
pub struct Shortcuts(Mutex<HashMap<String, String>>);

impl Shortcuts {
    fn get(&self) -> HashMap<String, String> {
        self.0.lock().map(|keys| keys.clone()).unwrap_or_default()
    }

    /// Whether this changed anything.
    pub fn set(&self, shortcuts: HashMap<String, String>) -> bool {
        let Ok(mut keys) = self.0.lock() else {
            return false;
        };
        let changed = *keys != shortcuts;
        *keys = shortcuts;
        changed
    }
}

/// Rebuilds the menu bar, after the recent folders or shortcuts changed. Menus belong to
/// the main thread, and this is called from wherever a folder was opened.
pub fn refresh(app: &AppHandle) {
    let handle = app.clone();
    let result = app.run_on_main_thread(move || match build(&handle) {
        Ok(menu) => {
            if let Err(err) = handle.set_menu(menu) {
                log::warn!("cannot update the menu: {err}");
            }
        }
        Err(err) => log::warn!("cannot rebuild the menu: {err}"),
    });
    if let Err(err) = result {
        log::warn!("cannot update the menu: {err}");
    }
}

/// Window-level items are handled here, since they must work even with no
/// window open; everything else goes to the frontmost window.
pub fn handle_event(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref();
    match id {
        QUIT => lifecycle::request_quit(app),
        "new_window" | "reopen_closed_window" => {
            let app = app.clone();
            let reopen = id == "reopen_closed_window";
            // Windows are created off the main thread (see commands.rs).
            tauri::async_runtime::spawn(async move {
                let result = if reopen {
                    windows::reopen_closed(&app)
                } else {
                    windows::new_window(&app)
                };
                if let Err(err) = result {
                    log::error!("cannot open a window: {err}");
                }
            });
        }
        CLEAR_RECENT => {
            if app.state::<Recents>().clear() {
                refresh(app);
            }
        }
        _ if let Some(folder) = recent_folder(id) => {
            let replace = windows::frontmost_window(app).map(|w| w.label().to_owned());
            let app = app.clone();
            // Windows are created off the main thread (see commands.rs).
            tauri::async_runtime::spawn(async move {
                if app.state::<Recents>().forget_if_gone(&folder) {
                    refresh(&app);
                    // Say why nothing opened, instead of just dropping the entry.
                    app.dialog()
                        .message(format!(
                            "\u{201c}{}\u{201d} no longer exists, so it was removed from \
                             Open Recent.",
                            folder.display()
                        ))
                        .title("Folder Not Found")
                        .kind(MessageDialogKind::Warning)
                        .show(|_| {});
                    return;
                }
                if let Err(err) = windows::open_folder(&app, &folder, replace.as_deref()) {
                    log::error!("cannot open {}: {err}", folder.display());
                }
            });
        }
        "close_window" => {
            if let Some(window) = windows::frontmost_window(app) {
                lifecycle::request_close(app, window.label());
            }
        }
        _ => {
            let Some(window) = windows::frontmost_window(app) else {
                return;
            };
            let target = EventTarget::webview_window(window.label());
            if let Err(err) = app.emit_to(target, MENU_ACTION_EVENT, id) {
                log::error!("cannot forward menu action {id}: {err}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_say_when_they_change() {
        let shortcuts = Shortcuts::default();
        let keys = HashMap::from([("save".to_owned(), "CmdOrCtrl+S".to_owned())]);
        assert!(shortcuts.set(keys.clone()));
        assert!(!shortcuts.set(keys.clone()));
        assert_eq!(shortcuts.get(), keys);
    }

    #[test]
    fn open_recent_ids_carry_the_folder() {
        let id = format!("{OPEN_RECENT}/Users/me/a b:c");
        assert_eq!(
            recent_folder(&id),
            Some(std::path::PathBuf::from("/Users/me/a b:c"))
        );
        assert_eq!(recent_folder(OPEN_RECENT), None);
        assert_eq!(recent_folder(CLEAR_RECENT), None);
        assert_eq!(recent_folder("open_folder"), None);
    }
}
