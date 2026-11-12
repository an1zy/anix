mod commands;
mod media;
mod net;

use commands::{discord::*, library::*, lyrics::*, proxy::*, soundcloud::*, tracks::*};
use tauri::Manager;

pub struct AppState {
    pub discord: std::sync::Mutex<Option<DiscordRPC>>,
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let context = tauri::generate_context!();

    let app = tauri::Builder::default()
        .manage(AppState {
            discord: std::sync::Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            // catalogue
            search_tracks,
            resolve_stream,
            get_recommendations,
            get_related_tracks,
            media_port,
            // network
            detect_local_proxy,
            set_custom_proxy,
            // library persistence + SoundCloud import
            library_load,
            library_save,
            library_path_hint,
            sc_import_likes,
            // lyrics
            get_track_lyrics,
            // discord rich presence
            discord_connect,
            discord_update_presence,
            discord_clear,
            discord_app_info,
            discord_bundled_app,
        ])
        .setup(|app| {
            let _ = app.get_webview_window("main");
            tauri::async_runtime::spawn(async move {
                // Detect the local proxy and warm up the SoundCloud client id while
                // the window is still painting its first frame.
                net::net();
                let port = media::start(net::net()).await;
                eprintln!("[anix] media proxy ready on {port}");
                let _ = net::net().client_id(false).await;
            });
            Ok(())
        })
        .build(context)?;

    app.run(|_app, _event| {});

    Ok(())
}