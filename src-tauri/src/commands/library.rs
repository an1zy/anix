//! Persistent user library (favorites, playlists, play stats) on disk.
//!
//! WebView2's localStorage lives inside the browser profile and is easy to lose,
//! so the library is mirrored to a plain JSON file next to the app cache.

use std::path::PathBuf;

fn library_path() -> PathBuf {
    let base = std::env::var("ANIX_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            let e = PathBuf::from(r"E:\anix_cache");
            if e.parent().map(|p| p.exists()).unwrap_or(false) {
                e
            } else {
                std::env::temp_dir().join("anix_cache")
            }
        });
    let _ = std::fs::create_dir_all(&base);
    base.join("library.json")
}

#[tauri::command]
pub async fn library_load() -> Result<Option<String>, String> {
    let path = library_path();
    match std::fs::read_to_string(&path) {
        Ok(text) if !text.trim().is_empty() => Ok(Some(text)),
        Ok(_) => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("cannot read library: {e}")),
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn library_save(json: String) -> Result<(), String> {
    let path = library_path();
    if json.len() > 32 * 1024 * 1024 {
        return Err("library payload too large".into());
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| format!("write failed: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("commit failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn library_path_hint() -> Result<String, String> {
    Ok(library_path().to_string_lossy().to_string())
}