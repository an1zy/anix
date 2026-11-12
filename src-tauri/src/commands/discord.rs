use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::State;

use crate::AppState;

static DISCORD_CONNECTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize, Deserialize)]
pub struct DiscordPresence {
    pub title: String,
    pub artist: String,
    pub duration_sec: i64,
    pub artwork_url: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DiscordConnectResponse {
    pub success: bool,
    pub connected: bool,
}

pub struct DiscordRPC {
    pub client_id: String,
    pub connected: bool,
    pub pipe: Option<Mutex<std::fs::File>>,
}

impl DiscordRPC {
    pub fn new(client_id: &str) -> Self {
        Self {
            client_id: client_id.to_string(),
            connected: false,
            pipe: None,
        }
    }
}

/// Send a framed Discord IPC message over a pipe
fn discord_ipc_send(pipe: &mut std::fs::File, opcode: u32, payload: &str) -> std::io::Result<()> {
    let payload_bytes = payload.as_bytes();
    let mut frame = Vec::new();
    frame.extend_from_slice(&opcode.to_le_bytes()); // opcode (4 bytes LE)
    frame.extend_from_slice(&(payload_bytes.len() as u32).to_le_bytes()); // length (4 bytes LE)
    frame.extend_from_slice(payload_bytes);
    pipe.write_all(&frame)?;
    pipe.flush()?;
    Ok(())
}

/// Read a framed Discord IPC response
fn discord_ipc_recv(pipe: &mut std::fs::File) -> std::io::Result<(u32, Vec<u8>)> {
    let mut header = [0u8; 8];
    pipe.read_exact(&mut header)?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
    let mut payload = vec![0u8; length as usize];
    pipe.read_exact(&mut payload)?;
    Ok((opcode, payload))
}

/// Public Discord applications that accept Rich Presence from third-party clients.
/// The first one is the widely used discord-rpc test app; a custom id from
/// Settings wins over this list.
const DEFAULT_CLIENT_IDS: &[&str] = &["367827983903490050", "1205629472381288498"];

fn open_pipe() -> Option<std::fs::File> {
    for i in 0..=9 {
        let pipe_path = format!("\\\\.\\pipe\\discord-ipc-{}", i);
        if let Ok(f) = std::fs::File::options().read(true).write(true).open(&pipe_path) {
            return Some(f);
        }
    }
    None
}

fn client_ids(override_id: Option<String>) -> Vec<String> {
    match override_id {
        Some(id) if !id.trim().is_empty() => vec![id.trim().to_string()],
        _ => DEFAULT_CLIENT_IDS.iter().map(|s| s.to_string()).collect(),
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn discord_connect(
    state: State<'_, AppState>,
    client_id: Option<String>,
) -> Result<DiscordConnectResponse, String> {
    if DISCORD_CONNECTED.load(Ordering::SeqCst) {
        return Ok(DiscordConnectResponse {
            success: true,
            connected: true,
        });
    }

    let mut last_error = String::from("Discord is not running");
    for id in client_ids(client_id) {
        let mut pipe = match open_pipe() {
            Some(p) => p,
            None => return Err("Discord is not running (no IPC pipe found)".to_string()),
        };

        let handshake = serde_json::json!({ "v": 1, "client_id": id });
        if let Err(e) = discord_ipc_send(&mut pipe, 0, &handshake.to_string()) {
            last_error = format!("handshake send failed: {e}");
            continue;
        }

        let (opcode, payload) = match discord_ipc_recv(&mut pipe) {
            Ok(v) => v,
            Err(e) => {
                last_error = format!("handshake read failed: {e}");
                continue;
            }
        };
        if opcode == 2 {
            let text = String::from_utf8_lossy(&payload).to_string();
            last_error = if text.contains("4000") {
                format!("Discord rejected app id {id} (invalid client id)")
            } else {
                format!("Discord closed the connection: {text}")
            };
            continue;
        }
        if opcode != 1 {
            last_error = format!("unexpected handshake opcode {opcode}");
            continue;
        }
        let parsed: serde_json::Value = match serde_json::from_slice(&payload) {
            Ok(v) => v,
            Err(e) => {
                last_error = format!("handshake parse failed: {e}");
                continue;
            }
        };
        if parsed.get("cmd").and_then(|v| v.as_str()) != Some("DISPATCH") {
            last_error = "Discord handshake returned an error".to_string();
            continue;
        }

        // Idle placeholder until the first track is reported.
        let idle = serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "activity": {
                    "details": "Browsing the library",
                    "state": "anix",
                    "type": 2,
                    "assets": { "large_text": "anix" }
                },
                "pid": std::process::id()
            },
            "nonce": format!("{}", std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0))
        });
        let _ = discord_ipc_send(&mut pipe, 1, &idle.to_string());

        DISCORD_CONNECTED.store(true, Ordering::SeqCst);
        let mut discord = state.discord.lock().unwrap();
        *discord = Some(DiscordRPC {
            client_id: id,
            connected: true,
            pipe: Some(Mutex::new(pipe)),
        });

        return Ok(DiscordConnectResponse {
            success: true,
            connected: true,
        });
    }

    Err(last_error)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn discord_update_presence(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    duration_sec: Option<i64>,
    artwork_url: Option<String>,
    permalink: Option<String>,
    position_sec: Option<i64>,
    status_line: Option<String>,
    show_progress: Option<bool>,
) -> Result<(), String> {
    if !DISCORD_CONNECTED.load(Ordering::SeqCst) {
        return Err("Discord RPC not connected".to_string());
    }

    let discord = state.discord.lock().unwrap();
    let discord = discord.as_ref().ok_or("Discord RPC not initialized")?;
    let pipe_mutex = match &discord.pipe {
        Some(p) => p,
        None => return Err("Discord pipe unavailable".to_string()),
    };

    // Discord caps these fields at 128 characters.
    let clip = |text: &str| -> String {
        let mut out = String::new();
        for ch in text.chars() {
            if out.chars().count() >= 126 {
                out.push_str("..");
                break;
            }
            out.push(ch);
        }
        out
    };

    let artist = artist.trim();
    let template = status_line
        .as_deref()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .unwrap_or("by {artist}");
    let state_line = clip(&template.replace("{artist}", artist));

    let mut activity = serde_json::json!({
        "details": clip(title.trim()),
        "state": state_line,
        // type 2 renders as "Listening to anix" in the Discord card.
        "type": 2,
        "assets": {
            "large_text": clip(&format!("{} - {}", artist, title.trim()))
        }
    });

    if let Some(url) = artwork_url.as_deref().filter(|u| u.starts_with("https://")) {
        activity["assets"]["large_image"] = serde_json::Value::String(url.to_string());
    }
    if let Some(link) = permalink.as_deref().filter(|u| u.starts_with("https://")) {
        activity["buttons"] = serde_json::json!([{ "label": "Listen on SoundCloud", "url": link }]);
    }

    let duration = duration_sec.unwrap_or(0);
    if show_progress.unwrap_or(true) && duration > 0 {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let position = position_sec.unwrap_or(0).clamp(0, duration);
        let start = now - position;
        activity["timestamps"] = serde_json::json!({
            "start": start,
            "end": start + duration
        });
    } else {
        activity["timestamps"] = serde_json::json!({
            "start": std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0)
        });
    }

    let payload = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "activity": activity,
            "pid": std::process::id()
        },
        "nonce": format!("{}", std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0))
    });

    let mut pipe = pipe_mutex.lock().unwrap();
    discord_ipc_send(&mut pipe, 1, &payload.to_string())
        .map_err(|e| format!("Discord set activity failed: {e}"))?;

    Ok(())
}

#[tauri::command]
pub async fn discord_clear(state: State<'_, AppState>) -> Result<(), String> {
    DISCORD_CONNECTED.store(false, Ordering::SeqCst);
    let mut discord = state.discord.lock().unwrap();

    if let Some(discord) = discord.as_mut() {
        if let Some(pipe_mutex) = &discord.pipe {
            if let Ok(mut pipe) = pipe_mutex.lock() {
                let close = serde_json::json!({
                    "cmd": "SET_ACTIVITY",
                    "args": {
                        "activity": null,
                        "pid": std::process::id()
                    },
                    "nonce": format!("{}", std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0))
                });
                let _ = discord_ipc_send(&mut pipe, 1, &close.to_string());
            }
        }
    }

    *discord = None;
    Ok(())
}
