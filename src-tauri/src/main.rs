// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `jot diff …`, `jot merge …` and `jot FILE` with Jot already running are
    // handled without starting a window.
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = jot_lib::run_askpass(&args).or_else(|| jot_lib::run_command_line(&args)) {
        std::process::exit(code);
    }
    jot_lib::run()
}
