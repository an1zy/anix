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

#[tauri::command]
pub async fn discord_connect(state: State<'_, AppState>) -> Result<DiscordConnectResponse, String> {
    if DISCORD_CONNECTED.load(Ordering::SeqCst) {
        return Ok(DiscordConnectResponse {
            success: true,
            connected: true,
        });
    }

    let client_id = "1205629472381288498";

    // Try to connect to Discord named pipes (0-9)
    let mut pipe: Option<std::fs::File> = None;
    for i in 0..=9 {
        let pipe_path = format!("\\\\.\\pipe\\discord-ipc-{}", i);
        match std::fs::File::options()
            .read(true)
            .write(true)
            .open(&pipe_path)
        {
            Ok(f) => {
                pipe = Some(f);
                break;
            }
            Err(_) => continue,
        }
    }

    let mut pipe = match pipe {
        Some(p) => p,
        None => {
            return Err("Discord application not running or named pipes unavailable".to_string());
        }
    };

    // Set read/write timeouts (best-effort, skipped on this platform)
// let _ = pipe.set_read_timeout(Some(Duration::from_secs(5)));
// let _ = pipe.set_write_timeout(Some(Duration::from_secs(5)));

    // Send handshake (opcode 0)
    let handshake = serde_json::json!({
        "v": 1,
        "client_id": client_id
    });
    discord_ipc_send(&mut pipe, 0, &handshake.to_string())
        .map_err(|e| format!("Discord handshake send failed: {}", e))?;

    // Receive handshake response
    let (resp_opcode, resp_payload) = discord_ipc_recv(&mut pipe)
        .map_err(|e| format!("Discord handshake recv failed: {}", e))?;

    if resp_opcode != 1 {
        return Err(format!("Discord handshake failed: unexpected opcode {}", resp_opcode));
    }

    let resp: serde_json::Value = serde_json::from_slice(&resp_payload)
        .map_err(|e| format!("Discord handshake parse failed: {}", e))?;

    if resp.get("cmd").and_then(|v| v.as_str()) != Some("DISPATCH") {
        return Err("Discord handshake failed: bad response".to_string());
    }

    // Send SET_ACTIVITY (opcode 1) with initial presence
    let activity = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "activity": {
                "state": "ANIX Player",
                "details": "Idle",
                "assets": {
                    "large_image": "soundcloud_logo",
                    "large_text": "ANIX Player"
                }
            },
            "pid": std::process::id()
        },
        "nonce": format!("{}", std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0))
    });
    discord_ipc_send(&mut pipe, 1, &activity.to_string())
        .map_err(|e| format!("Discord set activity failed: {}", e))?;

    DISCORD_CONNECTED.store(true, Ordering::SeqCst);
    let mut discord = state.discord.lock().unwrap();
    *discord = Some(DiscordRPC {
        client_id: client_id.to_string(),
        connected: true,
        pipe: Some(Mutex::new(pipe)),
    });

    Ok(DiscordConnectResponse {
        success: true,
        connected: true,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn discord_update_presence(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    duration_sec: Option<i64>,
    artwork_url: Option<String>,
) -> Result<(), String> {
    let presence = DiscordPresence {
        title,
        artist,
        duration_sec: duration_sec.unwrap_or(0),
        artwork_url: artwork_url.unwrap_or_default(),
    };
    if !DISCORD_CONNECTED.load(Ordering::SeqCst) {
        return Err("Discord RPC not connected".to_string());
    }

    let discord = state.discord.lock().unwrap();
    let discord = discord.as_ref().ok_or("Discord RPC not initialized")?;

    if let Some(pipe_mutex) = &discord.pipe {
        let mut pipe = pipe_mutex.lock().unwrap();
        let activity = serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "activity": {
                    "state": format!("by {}", presence.artist),
                    "details": presence.title,
                    "timestamps": {
                        "start": std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0),
                    },
                    "assets": {
                        "large_image": if presence.artwork_url.is_empty() {
                            "soundcloud_logo"
                        } else {
                            "soundcloud_logo"
                        },
                        "large_text": "ANIX Player"
                    }
                },
                "pid": std::process::id()
            },
            "nonce": format!("{}", std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0))
        });
        discord_ipc_send(&mut pipe, 1, &activity.to_string())
            .map_err(|e| format!("Discord set activity failed: {}", e))?;
    }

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
