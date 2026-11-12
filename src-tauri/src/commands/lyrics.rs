//! Lyrics: synced text from LRCLIB, plus a SoundCloud-native fallback.
//!
//! Niche SoundCloud uploads are usually absent from lyrics databases, but
//! uploaders often paste the full text into the track description — that is the
//! most reliable source for exactly this catalogue.

use crate::net::net;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LyricsResponse {
    pub found: bool,
    pub lrc: Option<String>,
    pub plain: Option<String>,
    pub source: Option<String>,
    pub error: Option<String>,
}

static LYRICS_CACHE: Mutex<Option<HashMap<String, (LyricsResponse, Instant)>>> = Mutex::new(None);

fn cache_key(title: &str, artist: &str, track_id: Option<i64>) -> String {
    format!(
        "{}|{}|{}",
        title.trim().to_lowercase(),
        artist.trim().to_lowercase(),
        track_id.unwrap_or(0)
    )
}

fn cache_get(key: &str) -> Option<LyricsResponse> {
    let mut guard = LYRICS_CACHE.lock().ok()?;
    let map = guard.get_or_insert_with(HashMap::new);
    let (value, at) = map.get(key)?;
    if at.elapsed() < Duration::from_secs(6 * 3600) {
        Some(value.clone())
    } else {
        map.remove(key);
        None
    }
}

fn cache_put(key: String, value: &LyricsResponse) {
    if let Ok(mut guard) = LYRICS_CACHE.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        if map.len() > 300 {
            map.clear();
        }
        map.insert(key, (value.clone(), Instant::now()));
    }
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

fn title_variants(title: &str) -> Vec<String> {
    let base = clean_title(title);
    let mut out = vec![base.clone()];

    // "Artist - Title" uploads: the right-hand side is the real song name.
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
        out.push(stripped.clone());
    }

    const NOISE: &[&str] = &[
        "prod", "by", "slowed", "reverb", "nightcore", "sped", "extended", "official", "audio",
        "lyrics", "lyric", "visualizer", "explicit", "mashup", "bootleg", "free", "dl",
        "download", "out", "now", "remix", "edit", "version", "cover",
    ];
    let mut cleaned: Vec<String> = Vec::new();
    for word in stripped
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
    {
        let lower = word.to_lowercase();
        if NOISE.contains(&lower.as_str()) {
            continue;
        }
        if lower.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        cleaned.push(word.to_string());
    }
    let cleaned = cleaned.join(" ").trim().to_string();
    if !cleaned.is_empty() && !out.iter().any(|v| *v == cleaned) {
        out.push(cleaned);
    }

    out.retain(|v| !v.trim().is_empty());
    out.truncate(4);
    out
}

fn artist_variants(artist: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in artist.split([',', '&', '×', '/', '|', ';']) {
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
    let resp = net()
        .client()
        .get(&url)
        .timeout(Duration::from_secs(7))
        .send()
        .await
        .ok()?;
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
    let resp = net()
        .client()
        .get(&url)
        .timeout(Duration::from_secs(7))
        .send()
        .await
        .ok()?;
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

/// Many SoundCloud uploads paste the whole text into the description.
/// Accept it only when it really looks like lyrics, not a promo blurb.
fn lyrics_from_description(description: &str) -> Option<String> {
    let text = description.trim();
    if text.len() < 80 {
        return None;
    }
    let lines: Vec<&str> = text
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.len() < 6 {
        return None;
    }
    let linkish = lines
        .iter()
        .filter(|l| l.contains("http://") || l.contains("https://") || l.starts_with('@'))
        .count();
    if linkish > 1 {
        return None;
    }
    let textish = lines
        .iter()
        .filter(|l| l.chars().filter(|c| c.is_alphabetic()).count() >= 3)
        .count();
    if textish * 2 < lines.len() {
        return None;
    }
    Some(text.to_string())
}

async fn soundcloud_description(track_id: i64) -> Option<String> {
    let n = net();
    for attempt in 0..2 {
        let cid = n.client_id(attempt > 0).await;
        let url = format!("https://api-v2.soundcloud.com/tracks/{track_id}?client_id={cid}");
        let resp = n
            .client()
            .get(&url)
            .header("Referer", "https://soundcloud.com/")
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;
        if resp.status().as_u16() == 401 || resp.status().as_u16() == 403 {
            continue;
        }
        if !resp.status().is_success() {
            return None;
        }
        let data: serde_json::Value = resp.json().await.ok()?;
        if let Some(desc) = non_empty(&data, "description") {
            return lyrics_from_description(&desc);
        }
        return None;
    }
    None
}

fn pack(hit: (Option<String>, Option<String>), source: &str) -> LyricsResponse {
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
    track_id: Option<i64>,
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

    let key = cache_key(&title, &artist, track_id);
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }

    let titles = title_variants(&title);
    let artists = artist_variants(&artist);
    let finish = |resp: LyricsResponse| {
        cache_put(key.clone(), &resp);
        Ok(resp)
    };

    // Uploads are often named "Artist - Title" by a random account, so the real
    // performer is inside the title, not in the artist field.
    let mut pairs: Vec<(String, String)> = Vec::new();
    for candidate in titles.iter() {
        for sep in [" - ", " – ", " — "] {
            if let Some((left, right)) = candidate.split_once(sep) {
                let left = left.trim();
                let right = right.trim();
                if left.is_empty() || right.is_empty() {
                    continue;
                }
                // Both orders occur in the wild: "Artist - Title" and "Title - Artist".
                if !pairs.iter().any(|(pt, pa)| pt == right && pa == left) {
                    pairs.push((right.to_string(), left.to_string()));
                }
                if !pairs.iter().any(|(pt, pa)| pt == left && pa == right) {
                    pairs.push((left.to_string(), right.to_string()));
                }
            }
        }
    }
    for t in titles.iter() {
        for a in artists.iter() {
            if !pairs.iter().any(|(pt, pa)| pt == t && pa == a) {
                pairs.push((t.clone(), a.clone()));
            }
        }
    }
    pairs.truncate(6);

    // 1. Exact metadata on LRCLIB (fast, synced when available).
    for (t, a) in pairs.iter() {
        if let Some(hit) = lrclib_get(t, a).await {
            return finish(pack(hit, "lrclib"));
        }
    }
    // 2. Fuzzy LRCLIB search on the two most likely candidates.
    for (t, a) in pairs.iter().take(2) {
        if let Some(hit) = lrclib_search(t, a).await {
            return finish(pack(hit, "lrclib-search"));
        }
    }
    // 3. The upload's own description (best bet for niche SoundCloud tracks).
    if let Some(id) = track_id {
        if let Some(text) = soundcloud_description(id).await {
            return finish(LyricsResponse {
                found: true,
                lrc: None,
                plain: Some(text),
                source: Some("soundcloud-description".into()),
                error: None,
            });
        }
    }

    finish(LyricsResponse {
        found: false,
        lrc: None,
        plain: None,
        source: None,
        error: Some("lyrics not found".into()),
    })
}