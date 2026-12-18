//! Jot: a small text editor that restores every open window and tab,
//! including unsaved text, however the app was closed.

mod commands;
#[cfg(target_os = "macos")]
mod dock;
mod error;
mod files;
mod launch;
mod lifecycle;
mod menu;
mod search;
mod session;
mod windows;
mod workspace;

use tauri::{Manager, RunEvent, WindowEvent};

use crate::{launch::LaunchQueue, lifecycle::Lifecycle, windows::WindowRegistry};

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
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .manage(Lifecycle::default())
        .manage(LaunchQueue::default())
        .setup(|app| {
            let session_dir = app.path().app_data_dir()?.join(SESSION_DIR);
            log::info!("session directory: {}", session_dir.display());
            app.manage(WindowRegistry::load(session_dir));
            windows::restore_windows(app.handle())?;

            #[cfg(target_os = "macos")]
            dock::install(app.handle());

            // Files passed on the command line (`jot notes.txt`).
            let cwd = std::env::current_dir().unwrap_or_default();
            let paths = launch::paths_from_args(std::env::args(), &cwd);
            app.state::<LaunchQueue>().open(app.handle(), paths);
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
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::read_file,
            commands::write_file,
            commands::stat_files,
            commands::is_directory,
            commands::list_dir,
            commands::list_files,
            commands::search_files,
            commands::restore_session,
            commands::save_manifest,
            commands::save_buffer,
            commands::settings_path,
            commands::take_launch_paths,
            commands::reveal_in_file_manager,
            commands::new_window,
            commands::reopen_closed_window,
            commands::close_window,
            commands::open_folder,
            commands::close_folder,
            commands::window_flushed,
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
