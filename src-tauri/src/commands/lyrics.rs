//! Synced and plain lyrics via LRCLIB (https://lrclib.net) — free, no key required.

use crate::net::net;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct LyricsResponse {
    pub found: bool,
    pub lrc: Option<String>,
    pub plain: Option<String>,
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
    for marker in [" (prod.", " (Prod.", " [Free", " (Free", " [prod.", " (Official"] {
        if let Some(pos) = t.find(marker) {
            t.truncate(pos);
        }
    }
    t.trim().to_string()
}

/// Uploaders decorate titles heavily — try the shapes LRCLIB is likely to know.
fn title_variants(title: &str) -> Vec<String> {
    let base = clean_title(title);
    let mut out = vec![base.clone()];

    for sep in [" - ", " – ", " — "] {
        if let Some((_, right)) = base.split_once(sep) {
            let right = right.trim();
            if !right.is_empty() && !out.iter().any(|v| v == right) {
                out.push(right.to_string());
            }
        }
    }

    let mut stripped = String::with_capacity(base.len());
    let mut depth = 0i32;
    for ch in base.chars() {
        match ch {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            c if depth == 0 => stripped.push(c),
            _ => {}
        }
    }
    let stripped = stripped.trim().to_string();
    if !stripped.is_empty() && !out.iter().any(|v| *v == stripped) {
        out.push(stripped);
    }
    out.retain(|v| !v.trim().is_empty());
    out.truncate(3);
    out
}

fn artist_variants(artist: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in artist.split([',', '&', '×', '/', '|']) {
        let piece = part.trim();
        if piece.is_empty() {
            continue;
        }
        let lower = piece.to_lowercase();
        if lower.starts_with("feat") || lower.starts_with("ft.") || lower.starts_with("prod") {
            continue;
        }
        if !out.iter().any(|v: &String| v.eq_ignore_ascii_case(piece)) {
            out.push(piece.to_string());
        }
    }
    if out.is_empty() {
        out.push(artist.trim().to_string());
    }
    out.truncate(2);
    out
}

fn non_empty(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

async fn lrclib_get(title: &str, artist: &str) -> Option<(Option<String>, Option<String>)> {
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
    let synced = non_empty(&data, "syncedLyrics");
    let plain = non_empty(&data, "plainLyrics");
    if synced.is_none() && plain.is_none() {
        return None;
    }
    Some((synced, plain))
}

async fn lrclib_search(title: &str, artist: &str) -> Option<(Option<String>, Option<String>)> {
    let url = format!("https://lrclib.net/api/search?q={}%20{}", enc(title), enc(artist));
    let resp = net().client().get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    let items = data.as_array()?.clone();
    let mut plain_hit: Option<String> = None;
    for item in items.iter() {
        if let Some(synced) = non_empty(item, "syncedLyrics") {
            return Some((Some(synced), non_empty(item, "plainLyrics")));
        }
        if plain_hit.is_none() {
            plain_hit = non_empty(item, "plainLyrics");
        }
    }
    plain_hit.map(|p| (None, Some(p)))
}

fn pack(
    hit: (Option<String>, Option<String>),
    source: &str,
) -> LyricsResponse {
    let (synced, plain) = hit;
    LyricsResponse {
        found: true,
        lrc: synced,
        plain,
        source: Some(source.to_string()),
        error: None,
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_track_lyrics(
    title: String,
    artist: String,
    file_path: Option<String>,
) -> Result<LyricsResponse, String> {
    if let Some(path) = file_path {
        let p = std::path::PathBuf::from(path);
        if let Ok(text) = std::fs::read_to_string(p.with_extension("lrc")) {
            return Ok(LyricsResponse {
                found: true,
                lrc: Some(text),
                plain: None,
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

    let titles = title_variants(&title);
    let artists = artist_variants(&artist);

    for t in &titles {
        for a in &artists {
            if let Some(hit) = lrclib_get(t, a).await {
                return Ok(pack(hit, "lrclib"));
            }
        }
    }
    for t in &titles {
        for a in &artists {
            if let Some(hit) = lrclib_search(t, a).await {
                return Ok(pack(hit, "lrclib-search"));
            }
        }
    }
    if let Some(first) = titles.first() {
        if let Some(hit) = lrclib_search(first, "").await {
            return Ok(pack(hit, "lrclib-title"));
        }
    }

    Ok(LyricsResponse {
        found: false,
        lrc: None,
        plain: None,
        source: None,
        error: Some("lyrics not found".into()),
    })
}