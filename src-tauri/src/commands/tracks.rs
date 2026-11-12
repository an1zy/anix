//! SoundCloud catalogue: search, charts, related tracks and stream resolution.
//!
//! All artwork/stream URLs handed to the UI point at the local media proxy so that
//! they load inside the WebView even when the CDN is blocked or CORS-restricted.

use crate::media;
use crate::net::{format_duration, net};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Track {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_fmt: String,
    pub duration_ms: i64,
    pub artwork: Option<String>,
    pub artwork_raw: Option<String>,
    pub playback_count: i64,
    pub likes_count: i64,
    pub genre: Option<String>,
    pub permalink_url: Option<String>,
    pub created_at: Option<String>,
    pub media: Option<serde_json::Value>,
    pub stream_url: Option<String>,
    pub waveform_url: Option<String>,
}

fn text_or(v: &serde_json::Value, path: &[&str]) -> Option<String> {
    let mut cur = v;
    for key in path {
        cur = cur.get(*key)?;
    }
    cur.as_str().map(|s| s.to_string())
}

fn num(v: &serde_json::Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}

pub fn map_track(item: &serde_json::Value) -> Option<Track> {
    if item.get("kind").and_then(|k| k.as_str()) == Some("playlist") {
        return None;
    }
    let id = item.get("id").and_then(|v| v.as_i64())?;
    let title = item
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Unknown track")
        .to_string();
    let artist = text_or(item, &["user", "username"]).unwrap_or_else(|| "Unknown artist".into());
    let duration_ms = num(item, "full_duration").max(num(item, "duration"));
    if duration_ms <= 0 {
        return None;
    }
    if item.get("streamable").and_then(|v| v.as_bool()) == Some(false) {
        return None;
    }

    let artwork_raw = item
        .get("artwork_url")
        .and_then(|v| v.as_str())
        .or_else(|| item.get("user").and_then(|u| u.get("avatar_url")).and_then(|v| v.as_str()))
        .unwrap_or("");
    let artwork_public = if artwork_raw.is_empty() {
        None
    } else {
        Some(artwork_raw.replace("-large.", "-t500x500."))
    };
    let artwork = artwork_public
        .as_ref()
        .map(|big| media::proxied("image", big));

    let album = text_or(item, &["publisher_metadata", "album_title"])
        .or_else(|| text_or(item, &["genre"]))
        .or_else(|| item.get("playlist").and_then(|p| p.get("title")).and_then(|t| t.as_str()).map(|s| s.to_string()));

    let media_json = item.get("media").cloned().unwrap_or(serde_json::json!({}));
    let media_obj = serde_json::json!({
        "id": id,
        "uri": text_or(item, &["uri"]).unwrap_or_default(),
        "transcodings": media_json.get("transcodings").cloned().unwrap_or(serde_json::json!([])),
    });

    Some(Track {
        id,
        title,
        artist,
        album,
        duration_fmt: format_duration(duration_ms),
        duration_ms,
        artwork,
        artwork_raw: artwork_public,
        playback_count: num(item, "playback_count"),
        likes_count: num(item, "likes_count"),
        genre: text_or(item, &["genre"]),
        permalink_url: text_or(item, &["permalink_url"]),
        created_at: text_or(item, &["created_at"]),
        media: Some(media_obj),
        stream_url: None,
        waveform_url: text_or(item, &["waveform_url"]),
    })
}

async fn api_get(path: &str) -> Result<serde_json::Value, String> {
    let n = net();
    for attempt in 0..2 {
        let cid = n.client_id(attempt > 0).await;
        let sep = if path.contains('?') { '&' } else { '?' };
        let url = format!("https://api-v2.soundcloud.com{path}{sep}client_id={cid}");
        let resp = n
            .client()
            .get(&url)
            .header("Accept", "application/json")
            .header("Referer", "https://soundcloud.com/")
            .send()
            .await
            .map_err(|e| format!("network: {e}"))?;
        let status = resp.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            continue; // refresh client id and retry once
        }
        if !status.is_success() {
            return Err(format!("soundcloud returned {status}"));
        }
        return resp.json().await.map_err(|e| format!("bad json: {e}"));
    }
    Err("soundcloud rejected the request (401) - client id or proxy problem".into())
}

const NOISE_WORDS: &[&str] = &[
    "prod", "slowed", "reverb", "nightcore", "sped", "remix", "edit", "official", "audio",
    "lyrics", "free", "dl", "download", "version", "cover", "out", "now", "extended",
];

/// Loose fingerprint used to spot the same upload reposted under different names.
fn dedupe_key(title: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    for ch in title.chars() {
        match ch {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            c if depth == 0 => {
                if c.is_alphanumeric() {
                    for lower in c.to_lowercase() {
                        out.push(lower);
                    }
                } else if c.is_whitespace() {
                    out.push(' ');
                }
            }
            _ => {}
        }
    }
    out.split_whitespace()
        .filter(|w| !NOISE_WORDS.contains(w))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Keeps the most played copy of every (title, ~duration) pair.
fn dedupe_tracks(tracks: Vec<Track>) -> Vec<Track> {
    let mut best: std::collections::HashMap<String, Track> = std::collections::HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for track in tracks {
        let key = format!("{}#{}", dedupe_key(&track.title), track.duration_ms / 5000);
        match best.get(&key) {
            Some(existing) if existing.playback_count >= track.playback_count => {}
            _ => {
                if !order.contains(&key) {
                    order.push(key.clone());
                }
                best.insert(key, track);
            }
        }
    }
    order.into_iter().filter_map(|k| best.remove(&k)).collect()
}

pub async fn search(query: &str, limit: usize) -> Result<Vec<Track>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let path = format!(
        "/search/tracks?q={}&limit={}&offset=0&linked_partitioning=1&app_locale=en",
        urlencode(q),
        limit
    );
    let data = api_get(&path).await?;
    let collection = data
        .get("collection")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(collection.iter().filter_map(map_track).collect())
}

pub async fn charts(kind: &str, limit: usize) -> Result<Vec<Track>, String> {
    let path = format!(
        "/charts?kind={}&genre=soundcloud:genres:all-music&limit={}&offset=0",
        kind, limit
    );
    let data = api_get(&path).await?;
    let collection = data
        .get("collection")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(collection
        .iter()
        .filter_map(|entry| entry.get("track").and_then(map_track))
        .collect())
}

pub async fn related(track_id: i64, limit: usize) -> Result<Vec<Track>, String> {
    let path = format!("/tracks/{track_id}/related?limit={limit}&offset=0");
    let data = api_get(&path).await?;
    let collection = data
        .get("collection")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(collection.iter().filter_map(map_track).collect())
}

fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Turns a SoundCloud `media.transcodings` list into a playable, proxied URL.
async fn resolve_transcoding(media_json: &serde_json::Value) -> Result<String, String> {
    let list = media_json
        .get("transcodings")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    if list.is_empty() {
        return Err("track has no transcodings".into());
    }

    // Preference order: best quality HLS first, progressive MP3 as fallback.
    // `abr_sq` is ranked last on purpose — SoundCloud frequently 404s that variant,
    // so we only try it after the fixed-bitrate ladders failed.
    let rank = |t: &serde_json::Value| -> i32 {
        let preset = t.get("preset").and_then(|p| p.as_str()).unwrap_or("");
        let progressive = t.get("is_progressive").and_then(|p| p.as_bool()).unwrap_or(false);
        let score = match preset {
            "aac_160k" => 100,
            "aac_96k" => 95,
            "mp3_160" => 90,
            "mp3_128" => 85,
            "abr_sq" => 20,
            _ => 50,
        };
        if progressive {
            score + 5
        } else {
            score
        }
    };
    let mut sorted = list;
    sorted.sort_by_key(|t| -rank(t));

    let n = net();
    let mut last_err = String::from("no playable transcoding");

    // Walk the ladder: a dead variant should never kill playback for the whole track.
    for candidate in sorted.iter() {
        let Some(transcoding_url) = candidate.get("url").and_then(|u| u.as_str()) else {
            continue;
        };
        let protocol = candidate
            .get("format")
            .and_then(|f| f.get("protocol"))
            .and_then(|p| p.as_str())
            .unwrap_or("hls");

        for attempt in 0..2 {
            let cid = n.client_id(attempt > 0).await;
            let sep = if transcoding_url.contains('?') { '&' } else { '?' };
            let url = format!("{transcoding_url}{sep}client_id={cid}");
            let resp = match n
                .client()
                .get(&url)
                .header("Referer", "https://soundcloud.com/")
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("resolve failed: {e}");
                    break;
                }
            };
            let status = resp.status();
            if status.as_u16() == 401 || status.as_u16() == 403 {
                continue; // refresh the client id and retry this variant
            }
            if !status.is_success() {
                last_err = format!("resolve returned {status}");
                break; // dead variant, try the next one
            }
            let Ok(data) = resp.json::<serde_json::Value>().await else {
                last_err = "unreadable resolve response".to_string();
                break;
            };
            let Some(stream) = data.get("url").and_then(|u| u.as_str()) else {
                last_err = "no url in resolve response".to_string();
                break;
            };
            let is_hls = protocol.contains("hls")
                || stream.contains(".m3u8")
                || data
                    .get("preset")
                    .and_then(|p| p.as_str())
                    .map(|p| p.contains("abr"))
                    .unwrap_or(false);
            return Ok(media::proxied(if is_hls { "hls" } else { "stream" }, stream));
        }
    }
    Err(last_err)
}

// ─────────────────────────── Tauri commands ───────────────────────────

#[tauri::command]
pub async fn search_tracks(query: String) -> Result<Vec<Track>, String> {
    eprintln!("[tracks] search '{query}'");
    match search(&query, 30).await {
        Ok(list) if !list.is_empty() => Ok(list),
        Ok(_) => Ok(vec![]),
        Err(e) => {
            eprintln!("[tracks] search failed: {e}");
            Err(e)
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_recommendations(seed_ids: Option<Vec<i64>>, limit: Option<i32>) -> Result<Vec<Track>, String> {
    let limit = limit.unwrap_or(30).clamp(1, 100) as usize;
    let _ = seed_ids;
    if let Ok(list) = charts("top", limit).await {
        if !list.is_empty() {
            return Ok(list);
        }
    }
    if let Ok(list) = charts("trending", limit).await {
        if !list.is_empty() {
            return Ok(list);
        }
    }
    search("electronic", limit).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_related_tracks(track_id: i64, limit: Option<i32>) -> Result<Vec<Track>, String> {
    let limit = limit.unwrap_or(20).clamp(1, 100) as usize;
    related(track_id, limit).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn resolve_stream(media: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let media = media.ok_or("no media provided")?;
    let url = resolve_transcoding(&media).await?;
    let is_hls = url.contains("/hls?");
    Ok(serde_json::json!({ "stream_url": url, "raw_url": url, "is_hls": is_hls }))
}

#[tauri::command]
pub async fn media_port() -> u16 {
    media::port()
}