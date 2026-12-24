//! Tauri commands: the IPC surface the frontend calls.
//!
//! Commands are thin: they move blocking file I/O off the async runtime and
//! delegate to the modules that do the work.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::links;
use crate::prompts::{self, Prompts};
use crate::{
    dircompare,
    error::{AppError, IoResultExt, Result},
    files::{self, FileContents},
    git,
    ipc::{ExternalRequest, ExternalRequests},
    launch::LaunchQueue,
    lifecycle,
    search::{self, SearchQuery, SearchResults},
    session::{Manifest, RestoredSession, SessionStore},
    windows::{self, WindowRegistry},
    workspace::{self, DirEntry, FileList},
};

const SETTINGS_FILE: &str = "settings.json";

/// The session store of the window that called the command.
fn session_of(window: &WebviewWindow, registry: &WindowRegistry) -> Result<Arc<SessionStore>> {
    let id = windows::id_for(window.label())
        .ok_or_else(|| AppError::Unavailable(format!("unknown window {}", window.label())))?;
    Ok(registry.session(id))
}

async fn blocking<T, F>(task: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|err| AppError::Task(err.to_string()))?
}

#[tauri::command]
pub async fn read_file(path: PathBuf, encoding: Option<String>) -> Result<FileContents> {
    blocking(move || files::read(&path, encoding.as_deref())).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub modified: Option<u64>,
}

#[tauri::command]
pub async fn write_file(
    path: PathBuf,
    contents: String,
    encoding: Option<String>,
    bom: Option<bool>,
) -> Result<WriteResult> {
    blocking(move || {
        files::write_encoded(
            &path,
            &contents,
            encoding.as_deref().unwrap_or(crate::encoding::UTF_8),
            bom.unwrap_or(false),
        )?;
        Ok(WriteResult {
            modified: files::modified_time(&path),
        })
    })
    .await
}

/// Creates an empty file; fails if something with that name already exists.
#[tauri::command]
pub async fn create_dir(path: PathBuf) -> Result<()> {
    blocking(move || files::create_dir(&path)).await
}

#[tauri::command]
pub async fn create_file(path: PathBuf) -> Result<()> {
    blocking(move || files::create_new(&path)).await
}

/// Modification times of `paths`, `None` for files that no longer exist.
#[tauri::command]
pub async fn stat_files(paths: Vec<PathBuf>) -> Result<Vec<Option<u64>>> {
    blocking(move || {
        Ok(paths
            .iter()
            .map(|path| files::modified_time(path))
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn is_directory(path: PathBuf) -> Result<bool> {
    blocking(move || Ok(path.is_dir())).await
}

#[tauri::command]
pub async fn list_dir(path: PathBuf) -> Result<Vec<DirEntry>> {
    blocking(move || workspace::list_dir(&path)).await
}

#[tauri::command]
pub async fn list_files(root: PathBuf) -> Result<FileList> {
    blocking(move || Ok(workspace::list_files(&root, workspace::MAX_LISTED_FILES))).await
}

#[tauri::command]
pub async fn search_files(root: PathBuf, query: SearchQuery) -> Result<SearchResults> {
    blocking(move || search::search(&root, &query, search::Limits::default())).await
}

#[tauri::command]
pub async fn restore_session(
    window: WebviewWindow,
    registry: State<'_, WindowRegistry>,
) -> Result<RestoredSession> {
    let session = session_of(&window, &registry)?;
    blocking(move || Ok(session.restore())).await
}

#[tauri::command]
pub async fn save_manifest(
    window: WebviewWindow,
    registry: State<'_, WindowRegistry>,
    manifest: Manifest,
) -> Result<()> {
    let session = session_of(&window, &registry)?;
    blocking(move || session.save_manifest(&manifest)).await
}

#[tauri::command]
pub async fn save_buffer(
    window: WebviewWindow,
    registry: State<'_, WindowRegistry>,
    id: String,
    contents: String,
) -> Result<()> {
    let session = session_of(&window, &registry)?;
    blocking(move || session.save_buffer(&id, &contents)).await
}

// Window commands are async so windows are created off the main thread,
// which Tauri requires on some platforms.

#[tauri::command]
pub async fn new_window(app: AppHandle) -> Result<()> {
    windows::new_window(&app)
}

#[tauri::command]
pub async fn reopen_closed_window(app: AppHandle) -> Result<()> {
    windows::reopen_closed(&app)
}

/// Closes the calling window (its session is kept, see `windows`).
#[tauri::command]
pub async fn close_window(app: AppHandle, window: WebviewWindow) -> Result<()> {
    lifecycle::request_close(&app, window.label());
    Ok(())
}

/// Shows `folder` in its own window. A blank calling window is replaced.
#[tauri::command]
pub async fn open_folder(
    app: AppHandle,
    window: WebviewWindow,
    folder: PathBuf,
    replace_blank: bool,
) -> Result<()> {
    let replace = replace_blank.then(|| window.label().to_owned());
    windows::open_folder(&app, &folder, replace.as_deref())
}

/// Puts the calling window's folder away: an empty window takes its place
/// and the folder's tabs are kept for the next time it is opened.
#[tauri::command]
pub async fn close_folder(app: AppHandle, window: WebviewWindow) -> Result<()> {
    windows::new_window(&app)?;
    lifecycle::request_close(&app, window.label());
    Ok(())
}

/// Path of the user's settings file; its folder is created if needed.
#[tauri::command]
pub fn settings_path(app: AppHandle) -> Result<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| AppError::Unavailable(format!("no settings folder: {err}")))?;
    fs::create_dir_all(&dir).at(&dir)?;
    Ok(dir.join(SETTINGS_FILE))
}

/// Files that were asked to be opened before the frontend was ready.
#[tauri::command]
pub fn take_launch_paths(queue: State<'_, LaunchQueue>) -> Vec<PathBuf> {
    queue.take()
}

/// Opens a web or mail address in the system's browser.
#[tauri::command]
pub async fn open_url(url: String) -> Result<()> {
    blocking(move || links::open(&url)).await
}

/// An image file as a `data:` address, for Markdown.
#[tauri::command]
pub async fn read_image(path: PathBuf) -> Result<String> {
    blocking(move || links::read_image(&path)).await
}

/// Called by a window once it has saved its session after being asked to
/// close or quit.
#[tauri::command]
pub fn window_flushed(app: AppHandle, window: WebviewWindow) {
    lifecycle::window_flushed(&app, window.label());
}

/// Shows `path` in Finder (or the platform's file manager). The exit status
/// is ignored: Explorer reports failure even when it succeeds.
#[tauri::command]
pub async fn reveal_in_file_manager(path: PathBuf) -> Result<()> {
    blocking(move || reveal(&path)).await
}

#[cfg(target_os = "macos")]
fn reveal(path: &Path) -> Result<()> {
    std::process::Command::new("open")
        .arg("-R")
        .arg(path)
        .status()
        .at(path)
        .map(drop)
}

#[cfg(target_os = "windows")]
fn reveal(path: &Path) -> Result<()> {
    let mut arg = std::ffi::OsString::from("/select,");
    arg.push(path);
    std::process::Command::new("explorer")
        .arg(arg)
        .status()
        .at(path)
        .map(drop)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn reveal(path: &Path) -> Result<()> {
    let folder = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };
    std::process::Command::new("xdg-open")
        .arg(folder)
        .status()
        .at(path)
        .map(drop)
}

/// Which files differ between two or three folders.
#[tauri::command]
pub async fn compare_folders(roots: Vec<PathBuf>) -> Result<dircompare::FolderComparison> {
    blocking(move || dircompare::compare(&roots, dircompare::MAX_COMPARED_FILES)).await
}

/// Whether `folder` is in a Git repository and, if so, its status.
#[tauri::command]
pub async fn git_status(folder: PathBuf) -> Result<git::Detection> {
    blocking(move || git::status(&folder)).await
}

/// Commits the selected files of the repository containing `folder`.
#[tauri::command]
pub async fn git_commit(folder: PathBuf, request: git::CommitRequest) -> Result<String> {
    blocking(move || git::commit(&folder, &request)).await
}

/// Throws away the changes to `paths` (relative to the repository's top folder).
#[tauri::command]
pub async fn git_rollback(folder: PathBuf, paths: Vec<String>) -> Result<()> {
    blocking(move || git::rollback(&folder, &paths)).await
}

/// Stages `paths` (relative to the repository's top folder).
#[tauri::command]
pub async fn git_stage(folder: PathBuf, paths: Vec<String>) -> Result<()> {
    blocking(move || git::stage(&folder, &paths)).await
}

/// The last commit's message; `None` before the first commit.
#[tauri::command]
pub async fn git_head_message(folder: PathBuf) -> Result<Option<String>> {
    blocking(move || git::head_message(&folder)).await
}

// Branches, remotes, stashes and history. Each is a thin wrapper over `git::branches` or `git::history`.

#[tauri::command]
pub async fn git_branches(folder: PathBuf) -> Result<Vec<git::branches::BranchInfo>> {
    blocking(move || git::branches::list(&folder)).await
}

#[tauri::command]
pub async fn git_checkout(folder: PathBuf, name: String, remote: bool) -> Result<()> {
    blocking(move || git::branches::checkout(&folder, &name, remote)).await
}

#[tauri::command]
pub async fn git_create_branch(folder: PathBuf, name: String, start: Option<String>) -> Result<()> {
    blocking(move || git::branches::create(&folder, &name, start.as_deref())).await
}

#[tauri::command]
pub async fn git_rename_branch(folder: PathBuf, from: String, to: String) -> Result<()> {
    blocking(move || git::branches::rename(&folder, &from, &to)).await
}

#[tauri::command]
pub async fn git_delete_branch(folder: PathBuf, name: String, force: bool) -> Result<()> {
    blocking(move || git::branches::delete(&folder, &name, force)).await
}

#[tauri::command]
pub async fn git_merge(folder: PathBuf, name: String) -> Result<String> {
    blocking(move || git::branches::merge(&folder, &name)).await
}

#[tauri::command]
pub async fn git_rebase(folder: PathBuf, onto: String) -> Result<String> {
    blocking(move || git::branches::rebase(&folder, &onto)).await
}

#[tauri::command]
pub async fn git_operation(folder: PathBuf) -> Result<Option<&'static str>> {
    blocking(move || git::branches::operation(&folder)).await
}

#[tauri::command]
pub async fn git_abort(folder: PathBuf) -> Result<()> {
    blocking(move || git::branches::abort(&folder)).await
}

#[tauri::command]
pub async fn git_stash_push(
    folder: PathBuf,
    message: String,
    include_untracked: bool,
) -> Result<String> {
    blocking(move || git::branches::stash_push(&folder, &message, include_untracked)).await
}

#[tauri::command]
pub async fn git_stash_list(folder: PathBuf) -> Result<Vec<git::branches::StashEntry>> {
    blocking(move || git::branches::stash_list(&folder)).await
}

#[tauri::command]
pub async fn git_stash_apply(folder: PathBuf, index: usize, pop: bool) -> Result<String> {
    blocking(move || git::branches::stash_apply(&folder, index, pop)).await
}

#[tauri::command]
pub async fn git_fetch(window: WebviewWindow, folder: PathBuf) -> Result<String> {
    let watch = prompts::watch(&window);
    blocking(move || git::branches::fetch(&folder, watch)).await
}

#[tauri::command]
pub async fn git_pull(window: WebviewWindow, folder: PathBuf) -> Result<String> {
    let watch = prompts::watch(&window);
    blocking(move || git::branches::pull(&folder, watch)).await
}

#[tauri::command]
pub async fn git_push(window: WebviewWindow, folder: PathBuf) -> Result<String> {
    let watch = prompts::watch(&window);
    blocking(move || git::branches::push(&folder, watch)).await
}

/// The user's answer to a password question; `None` declines.
#[tauri::command]
pub fn git_askpass_reply(prompts: State<'_, Prompts>, id: u64, answer: Option<String>) {
    prompts.reply(id, answer);
}

#[tauri::command]
pub async fn git_outgoing(folder: PathBuf) -> Result<Vec<String>> {
    blocking(move || git::branches::outgoing(&folder)).await
}

#[tauri::command]
pub async fn git_log(
    folder: PathBuf,
    query: git::history::LogQuery,
) -> Result<Vec<git::history::Commit>> {
    blocking(move || git::history::log(&folder, &query)).await
}

#[tauri::command]
pub async fn git_commit_changes(
    folder: PathBuf,
    hash: String,
) -> Result<Vec<git::history::FileChange>> {
    blocking(move || git::history::commit_changes(&folder, &hash)).await
}

#[tauri::command]
pub async fn git_diff_names(
    folder: PathBuf,
    from: String,
    to: String,
) -> Result<Vec<git::history::FileChange>> {
    blocking(move || git::history::diff_names(&folder, &from, &to)).await
}

#[tauri::command]
pub async fn git_show_file(folder: PathBuf, rev: String, path: String) -> Result<Option<String>> {
    blocking(move || git::history::show_file(&folder, &rev, &path)).await
}

#[tauri::command]
pub async fn git_relative_path(path: PathBuf) -> Result<String> {
    blocking(move || git::history::relative_path(&path)).await
}

#[tauri::command]
pub async fn git_blame(path: PathBuf, text: String) -> Result<git::history::Blame> {
    blocking(move || git::history::blame(&path, &text)).await
}

/// Stops the fetch, pull or push that is running.
#[tauri::command]
pub fn git_cancel(folder: PathBuf) {
    git::branches::cancel(&folder);
}

/// The text change markers compare `path` against; `None` if there should be none.
#[tauri::command]
pub async fn git_base_text(path: PathBuf) -> Result<Option<String>> {
    blocking(move || git::base_text(&path)).await
}

/// `path` as of the last Git commit.
#[tauri::command]
pub async fn git_head_version(path: PathBuf) -> Result<String> {
    blocking(move || git::head_version(&path)).await
}

/// The diff or merge this window was opened for, if any.
#[tauri::command]
pub fn take_external_request(
    window: WebviewWindow,
    requests: State<'_, ExternalRequests>,
) -> Option<ExternalRequest> {
    requests.take(window.label())
}

/// The window finished the diff or merge `id`; `ok` means a merge was saved.
#[tauri::command]
pub fn finish_external_request(
    window: WebviewWindow,
    requests: State<'_, ExternalRequests>,
    id: u64,
    ok: bool,
) {
    requests.finish(window.label(), id, ok);
}

/// Gives the menu bar the shortcuts of the keymap in use.
#[tauri::command]
pub fn set_shortcuts(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::menu::Shortcuts>,
    shortcuts: std::collections::HashMap<String, String>,
) {
    if state.set(shortcuts) {
        crate::menu::refresh(&app);
    }
}

/// Replaces on the chosen lines of a text the window has open.
#[tauri::command]
pub async fn replace_text(
    text: String,
    query: SearchQuery,
    replacement: String,
    lines: Vec<search::ChosenLine>,
) -> Result<search::Replaced> {
    blocking(move || search::replace_text(&text, &query, &replacement, &lines)).await
}

/// Replaces on the chosen lines of files that are not open.
#[tauri::command]
pub async fn replace_files(
    query: SearchQuery,
    replacement: String,
    files: Vec<search::ChosenFile>,
) -> Result<search::ReplaceReport> {
    blocking(move || search::replace_files(&query, &replacement, &files, search::Limits::default()))
        .await
}
