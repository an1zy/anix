//! SoundCloud library import: resolves a profile and pulls the user's likes.

use crate::commands::tracks::{map_track, Track};
use crate::net::net;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct LikesImport {
    pub ok: bool,
    pub user: String,
    pub user_id: i64,
    pub tracks: Vec<Track>,
    pub total: usize,
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Accepts "soundcloud.com/user", "https://soundcloud.com/user/sets/x", "@/user" or "user".
fn profile_url(input: &str) -> String {
    let raw = input.trim().trim_start_matches('@');
    if raw.starts_with("http://") || raw.starts_with("https://") {
        return raw.to_string();
    }
    if raw.contains("soundcloud.com/") {
        return format!("https://{raw}");
    }
    format!("https://soundcloud.com/{raw}")
}

async fn get_json(path: &str) -> Result<serde_json::Value, String> {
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
            continue;
        }
        if !status.is_success() {
            return Err(format!("soundcloud returned {status}"));
        }
        return resp.json().await.map_err(|e| format!("bad json: {e}"));
    }
    Err("soundcloud rejected the request".into())
}

async fn get_json_abs(url: &str) -> Result<serde_json::Value, String> {
    let n = net();
    for attempt in 0..2 {
        let cid = n.client_id(attempt > 0).await;
        let sep = if url.contains('?') { '&' } else { '?' };
        let full = format!("{url}{sep}client_id={cid}");
        let resp = n
            .client()
            .get(&full)
            .header("Accept", "application/json")
            .header("Referer", "https://soundcloud.com/")
            .send()
            .await
            .map_err(|e| format!("network: {e}"))?;
        let status = resp.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            continue;
        }
        if !status.is_success() {
            return Err(format!("soundcloud returned {status}"));
        }
        return resp.json().await.map_err(|e| format!("bad json: {e}"));
    }
    Err("soundcloud rejected the request".into())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sc_import_likes(input: String, limit: Option<i32>) -> Result<LikesImport, String> {
    let input = input.trim().to_string();
    if input.is_empty() {
        return Err("enter a SoundCloud profile link or nickname".into());
    }
    let limit = limit.unwrap_or(300).clamp(1, 1000) as usize;

    let target = profile_url(&input);
    let resolved = get_json(&format!("/resolve?url={}", enc(&target))).await?;
    let user_id = resolved
        .get("id")
        .and_then(|v| v.as_i64())
        .ok_or("profile not found")?;
    let username = resolved
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("soundcloud")
        .to_string();

    let mut out: Vec<Track> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    // Likes are cursor-paginated: follow next_href, numeric offsets break after page 1.
    let mut next: Option<String> = Some(format!(
        "https://api-v2.soundcloud.com/users/{user_id}/likes?limit={}&linked_partitioning=1",
        limit.min(100)
    ));
    let mut guard = 0;
    while let Some(url) = next.take() {
        guard += 1;
        if guard > 20 || out.len() >= limit {
            break;
        }
        let data = match get_json_abs(&url).await {
            Ok(v) => v,
            Err(e) => {
                // Keep whatever we already collected instead of failing the import.
                if out.is_empty() {
                    return Err(e);
                }
                break;
            }
        };
        let collection = data
            .get("collection")
            .and_then(|c| c.as_array())
            .cloned()
            .unwrap_or_default();
        if collection.is_empty() {
            break;
        }
        for entry in collection.iter() {
            // Likes come wrapped as { created_at, track|playlist: {...} }.
            let item = entry.get("track").unwrap_or(entry);
            if let Some(track) = map_track(item) {
                if seen.insert(track.id) {
                    out.push(track);
                }
            }
        }
        next = data
            .get("next_href")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
    }

    let total = out.len();
    Ok(LikesImport {
        ok: true,
        user: username,
        user_id,
        tracks: out,
        total,
    })
}