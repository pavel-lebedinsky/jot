//! Jot: a small text editor that restores every open window and tab,
//! including unsaved text, however the app was closed.

mod cli;
mod commands;
mod dircompare;
#[cfg(target_os = "macos")]
mod dock;
mod encoding;
mod error;
mod files;
mod git;
mod ipc;
mod launch;
mod lifecycle;
mod links;
mod menu;
mod prompts;
mod recent;
mod search;
mod session;
mod windows;
mod workspace;

use tauri::{Manager, RunEvent, WindowEvent};

// Command-line requests arrive over a Unix socket (see `ipc`).
#[cfg(unix)]
use crate::ipc::{Reply, Request};
use crate::{
    ipc::ExternalRequests, launch::LaunchQueue, lifecycle::Lifecycle, windows::WindowRegistry,
};
#[cfg(unix)]
use tauri::AppHandle;

/// Answers Git's password question if Git started this process to ask it;
/// returns the exit code. See `git::askpass`.
pub fn run_askpass(args: &[String]) -> Option<i32> {
    let address = std::env::var(git::askpass::ENV).ok();
    git::askpass::is_question(args, address.as_deref())
        .then(|| git::askpass::run_helper(&address.unwrap_or_default(), &args[1]))
}

/// Handles `jot …` command lines before the app starts; see `cli`. Returns
/// an exit code if the process should end instead of opening windows.
pub fn run_command_line(args: &[String]) -> Option<i32> {
    cli::run(args)
}

const SESSION_DIR: &str = "session";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .manage(Lifecycle::default())
        .manage(menu::Shortcuts::default())
        .manage(LaunchQueue::default())
        .manage(ExternalRequests::default())
        .manage(prompts::Prompts::default())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let session_dir = data_dir.join(SESSION_DIR);
            log::info!("session directory: {}", session_dir.display());
            app.manage(WindowRegistry::load(session_dir));
            app.manage(recent::Recents::load(&data_dir));
            menu::refresh(app.handle());
            windows::restore_windows(app.handle())?;

            #[cfg(target_os = "macos")]
            dock::install(app.handle());

            // Files passed on the command line (`jot notes.txt`).
            let cwd = std::env::current_dir().unwrap_or_default();
            let paths = launch::paths_from_args(std::env::args(), &cwd);
            app.state::<LaunchQueue>().open(app.handle(), paths);

            // Requests from the `jot` command line (see `ipc` and `cli`).
            #[cfg(unix)]
            {
                let handle = app.handle().clone();
                let socket = ipc::socket_path(&data_dir);
                if let Err(err) =
                    ipc::serve(&socket, move |request| handle_request(&handle, request))
                {
                    log::warn!("command-line requests are unavailable: {err}");
                }
            }
            Ok(())
        })
        .menu(menu::build)
        .on_menu_event(menu::handle_event)
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                // Closing a window keeps its session; closing the last one quits.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    lifecycle::request_close(app, window.label());
                }
                WindowEvent::Focused(true) => {
                    app.state::<WindowRegistry>().focused(window.label());
                }
                WindowEvent::Destroyed => {
                    app.state::<WindowRegistry>().destroyed(window.label());
                    app.state::<ExternalRequests>()
                        .window_closed(window.label());
                    app.state::<prompts::Prompts>()
                        .window_closed(window.label());
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::read_file,
            commands::write_file,
            commands::create_file,
            commands::create_dir,
            commands::stat_files,
            commands::is_directory,
            commands::list_dir,
            commands::list_files,
            commands::search_files,
            commands::replace_text,
            commands::replace_files,
            commands::restore_session,
            commands::save_manifest,
            commands::save_buffer,
            commands::settings_path,
            commands::set_shortcuts,
            commands::take_launch_paths,
            commands::reveal_in_file_manager,
            commands::new_window,
            commands::reopen_closed_window,
            commands::close_window,
            commands::open_folder,
            commands::close_folder,
            commands::window_flushed,
            commands::git_head_version,
            commands::git_status,
            commands::git_base_text,
            commands::git_commit,
            commands::git_rollback,
            commands::git_stage,
            commands::git_head_message,
            commands::git_branches,
            commands::git_checkout,
            commands::git_create_branch,
            commands::git_rename_branch,
            commands::git_delete_branch,
            commands::git_merge,
            commands::git_rebase,
            commands::git_operation,
            commands::git_abort,
            commands::git_stash_push,
            commands::git_stash_list,
            commands::git_stash_apply,
            commands::git_fetch,
            commands::git_pull,
            commands::git_push,
            commands::git_outgoing,
            commands::git_log,
            commands::git_commit_changes,
            commands::git_diff_names,
            commands::git_show_file,
            commands::git_relative_path,
            commands::git_blame,
            commands::git_cancel,
            commands::git_askpass_reply,
            commands::open_url,
            commands::read_image,
            commands::compare_folders,
            commands::take_external_request,
            commands::finish_external_request,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the Jot application");

    app.run(|app, event| match event {
        // `code` is `None` when the user or OS asks to exit; `Some` when we
        // call `exit` ourselves after every window saved its session.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            api.prevent_exit();
            lifecycle::request_quit(app);
        }
        RunEvent::Exit => windows::forget_request_windows(app),
        // Finder "Open With", files dropped on the Dock icon, `open -a Jot`.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let paths = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect();
            app.state::<LaunchQueue>().open(app, paths);
        }
        _ => {}
    });
}

/// Answers a request from the `jot` command line. Diffs and merges get a
/// window of their own, and the reply waits until the user finishes there.
#[cfg(unix)]
fn handle_request(app: &AppHandle, request: Request) -> Reply {
    let done = Reply {
        ok: true,
        message: None,
    };
    if let Request::Open { paths } = request {
        if paths.is_empty() {
            match windows::frontmost_window(app) {
                Some(window) => {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
                None => {
                    if let Err(err) = windows::new_window(app) {
                        log::error!("cannot open a window: {err}");
                    }
                }
            }
        } else {
            app.state::<LaunchQueue>().open(app, paths);
            if let Some(window) = windows::frontmost_window(app) {
                let _ = window.set_focus();
            }
        }
        return done;
    }

    let id = app.state::<WindowRegistry>().new_id();
    let label = windows::label_for(&id);
    let requests = app.state::<ExternalRequests>();
    let Some(replies) = requests.assign(&label, request) else {
        return done;
    };
    if let Err(err) = windows::open_window(app, &id) {
        requests.window_closed(&label);
        return Reply {
            ok: false,
            message: Some(format!("cannot open a window: {err}")),
        };
    }
    replies.recv().unwrap_or(Reply {
        ok: false,
        message: Some("Jot quit before finishing".into()),
    })
}
