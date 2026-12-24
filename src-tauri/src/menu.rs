//! The native menu bar. Custom items are forwarded to the frontend as a
//! `menu-action` event carrying the item id, which is a command id in
//! `src/commands.ts`; Quit is handled here.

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
    let item = |id: &str, text: &str, accelerator: Option<&str>| {
        MenuItem::with_id(app, id, text, true, accelerator)
    };
    let separator = || PredefinedMenuItem::separator(app);
    let quit = item(QUIT, "Quit Jot", Some("CmdOrCtrl+Q"))?;
    let settings = item("open_settings", "Settings…", Some("CmdOrCtrl+Comma"))?;

    let compare = Submenu::with_items(
        app,
        "Compare",
        true,
        &[
            &item("compare_saved", "With Saved", None)?,
            &item("compare_head", "With Last Commit (Git)", None)?,
            &item("compare_clipboard", "With Clipboard", None)?,
            &item("compare_file", "With File…", None)?,
            &item("compare_branch", "With Branch…", None)?,
            &item("compare_revision", "With Revision…", None)?,
            &separator()?,
            &item("resolve_conflicts", "Resolve Git Conflicts…", None)?,
        ],
    )?;

    let git = Submenu::with_items(
        app,
        "Git",
        true,
        &[
            &item("show_commit", "Commit…", Some("CmdOrCtrl+K"))?,
            &item("show_branches", "Branches…", Some("CmdOrCtrl+Alt+B"))?,
            &separator()?,
            &item("git_fetch", "Fetch", None)?,
            &item("git_pull", "Pull", None)?,
            &item("git_push", "Push…", None)?,
            &item("git_cancel", "Cancel Fetch, Pull or Push", None)?,
            &separator()?,
            &item("git_stash", "Stash Changes…", None)?,
            &item("git_unstash", "Unstash Changes…", None)?,
            &item("git_abort", "Abort Merge or Rebase…", None)?,
            &separator()?,
            &item("git_log", "Show Log…", None)?,
            &item("file_history", "Show File History…", None)?,
            &item("toggle_blame", "Toggle Blame (Annotate)", None)?,
        ],
    )?;

    let recent = recent_menu(app)?;

    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("new_tab", "New Tab", Some("CmdOrCtrl+N"))?,
            &item("new_window", "New Window", Some("CmdOrCtrl+Shift+N"))?,
            &item("open", "Open…", Some("CmdOrCtrl+O"))?,
            &item("open_folder", "Open Folder…", Some("CmdOrCtrl+Shift+O"))?,
            &recent,
            &item("close_folder", "Close Folder", None)?,
            &separator()?,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &item("save_as", "Save As…", Some("CmdOrCtrl+Shift+S"))?,
            &item("save_all", "Save All", Some("CmdOrCtrl+Alt+S"))?,
            &separator()?,
            &item("reopen_with_encoding", "Reopen with Encoding…", None)?,
            &item("save_with_encoding", "Save with Encoding…", None)?,
            &item("toggle_hex", "Toggle Hex Editor", None)?,
            &separator()?,
            &compare,
            &separator()?,
            &item("reveal_file", "Reveal in Finder", None)?,
            &separator()?,
            &item("close_tab", "Close Tab", Some("CmdOrCtrl+W"))?,
            &item("close_window", "Close Window", Some("CmdOrCtrl+Shift+W"))?,
            &item(
                "reopen_closed_window",
                "Reopen Closed Window",
                Some("CmdOrCtrl+Shift+T"),
            )?,
        ],
    )?;
    // Elsewhere Settings and Quit live in the File menu; on macOS, in the app menu.
    #[cfg(not(target_os = "macos"))]
    {
        file.append(&separator()?)?;
        file.append(&settings)?;
        file.append(&quit)?;
    }

    // Undo/redo go to the editor's own history, not the webview's.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &item("undo", "Undo", Some("CmdOrCtrl+Z"))?,
            &item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?,
            &separator()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &separator()?,
            &item("find", "Find…", Some("CmdOrCtrl+F"))?,
            &item("find_in_files", "Find in Files…", Some("CmdOrCtrl+Shift+F"))?,
        ],
    )?;

    let go = Submenu::with_items(
        app,
        "Go",
        true,
        &[
            &item("quick_open", "Go to File…", Some("CmdOrCtrl+P"))?,
            &item("go_to_line", "Go to Line…", Some("CmdOrCtrl+L"))?,
            &item("next_change", "Next Change", Some("CmdOrCtrl+Alt+Down"))?,
            &item("prev_change", "Previous Change", Some("CmdOrCtrl+Alt+Up"))?,
            &separator()?,
            &item("next_tab", "Next Tab", Some("Ctrl+Tab"))?,
            &item("prev_tab", "Previous Tab", Some("Ctrl+Shift+Tab"))?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item(
                "command_palette",
                "Command Palette…",
                Some("CmdOrCtrl+Shift+P"),
            )?,
            &separator()?,
            &item(
                "toggle_sidebar",
                "Toggle Sidebar",
                Some("CmdOrCtrl+Backslash"),
            )?,
            &item("show_files", "Show Files", Some("CmdOrCtrl+Shift+E"))?,
            &item("toggle_word_wrap", "Toggle Word Wrap", Some("Alt+Z"))?,
            &item("toggle_minimap", "Toggle Minimap", None)?,
            &separator()?,
            &item("markdown_source", "Markdown Source", None)?,
            &item(
                "markdown_live",
                "Markdown Live Editing",
                Some("CmdOrCtrl+Alt+V"),
            )?,
            &item(
                "markdown_preview",
                "Markdown Preview",
                Some("CmdOrCtrl+Shift+V"),
            )?,
            &separator()?,
            &item("zoom_in", "Zoom In", Some("CmdOrCtrl+Equal"))?,
            &item("zoom_out", "Zoom Out", Some("CmdOrCtrl+Minus"))?,
            &item("zoom_reset", "Actual Size", Some("CmdOrCtrl+0"))?,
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

/// Rebuilds the menu bar, after the recent folders changed. Menus belong to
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
