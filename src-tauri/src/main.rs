#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use anix::run;
use std::path::{Path, PathBuf};

fn main() {
    if std::env::var("WEBVIEW2_USER_DATA_FOLDER").is_err() {
        let e_dir = PathBuf::from(r"E:\anix_webview");
        let target_dir = if Path::new(r"E:\").exists() {
            let _ = std::fs::create_dir_all(&e_dir);
            e_dir
        } else {
            let local_dir = PathBuf::from(r"C:\Users\572D2~1\AppData\Local\anix_webview");
            let _ = std::fs::create_dir_all(&local_dir);
            local_dir
        };
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &target_dir);
    }

    if let Ok(path) = std::env::var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER") {
        if path.is_empty() {
            std::env::remove_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
        }
    }

    if let Err(e) = run() {
        eprintln!("Fatal error: {}", e);
        std::process::exit(1);
    }
}
