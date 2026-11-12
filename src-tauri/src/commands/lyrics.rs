//! Synced lyrics via LRCLIB (https://lrclib.net) — free, no key required.

use crate::net::net;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct LyricsResponse {
    pub found: bool,
    pub lrc: Option<String>,
    pub source: Option<String>,
    pub error: Option<String>,
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*b as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn clean_title(title: &str) -> String {
    let mut t = title.to_string();
    // Drop common SoundCloud decorations: "Song (Prod. X) [Free DL]"
    for marker in [" (prod.", " (Prod.", " [Free", " (Free", " [prod.", " (Official"] {
        if let Some(pos) = t.find(marker) {
            t.truncate(pos);
        }
    }
    t.trim().to_string()
}

async fn lrclib_get(title: &str, artist: &str) -> Option<String> {
    let url = format!(
        "https://lrclib.net/api/get?track_name={}&artist_name={}",
        enc(title),
        enc(artist)
    );
    let resp = net().client().get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    data.get("syncedLyrics")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty())
}

async fn lrclib_search(title: &str, artist: &str) -> Option<String> {
    let url = format!("https://lrclib.net/api/search?q={}%20{}", enc(title), enc(artist));
    let resp = net().client().get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    let items = data.as_array()?.clone();
    for item in items {
        if let Some(lrc) = item.get("syncedLyrics").and_then(|v| v.as_str()) {
            if !lrc.trim().is_empty() {
                return Some(lrc.to_string());
            }
        }
    }
    None
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_track_lyrics(
    title: String,
    artist: String,
    file_path: Option<String>,
) -> Result<LyricsResponse, String> {
    // 1. Local .lrc next to an audio file, when one is provided.
    if let Some(path) = file_path {
        let p = std::path::PathBuf::from(path);
        let lrc_path = p.with_extension("lrc");
        if let Ok(text) = std::fs::read_to_string(&lrc_path) {
            return Ok(LyricsResponse {
                found: true,
                lrc: Some(text),
                source: Some("local".into()),
                error: None,
            });
        }
    }

    let title = clean_title(&title);
    let artist = if artist.contains(',') {
        artist.split(',').next().unwrap_or(&artist).trim().to_string()
    } else {
        artist.trim().to_string()
    };

    if let Some(lrc) = lrclib_get(&title, &artist).await {
        return Ok(LyricsResponse {
            found: true,
            lrc: Some(lrc),
            source: Some("lrclib".into()),
            error: None,
        });
    }
    if let Some(lrc) = lrclib_search(&title, &artist).await {
        return Ok(LyricsResponse {
            found: true,
            lrc: Some(lrc),
            source: Some("lrclib-search".into()),
            error: None,
        });
    }

    Ok(LyricsResponse {
        found: false,
        lrc: None,
        source: None,
        error: Some("lyrics not found".into()),
    })
}