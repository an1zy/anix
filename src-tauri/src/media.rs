//! Local media proxy (127.0.0.1:48291).
//!
//! Why this exists: SoundCloud artwork/CDN hosts are unreachable directly from
//! Russian ISPs, and the CDN does not send CORS headers. WebView2 therefore talks
//! to this local server instead, which fetches upstream through the detected proxy
//! and re-serves bytes with permissive CORS. HLS playlists are rewritten so every
//! segment also flows through here.

use crate::net::{Net, UA};
use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

static PORT: AtomicU16 = AtomicU16::new(0);

pub fn port() -> u16 {
    PORT.load(Ordering::Relaxed)
}

/// Builds a URL pointing back at this proxy. No-op for non-http(s) inputs.
pub fn proxied(kind: &str, target: &str) -> String {
    let p = port();
    if p == 0 {
        return target.to_string();
    }
    format!(
        "http://127.0.0.1:{p}/{kind}?url={}",
        percent_encode(target)
    )
}

struct ImageCache {
    mem: Mutex<HashMap<String, Arc<(String, Vec<u8>)>>>,
    dir: PathBuf,
}

impl ImageCache {
    fn new() -> Self {
        let dir = std::env::var("ANIX_CACHE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                let base = PathBuf::from(r"E:\anix_cache");
                if base.parent().map(|p| p.exists()).unwrap_or(false) {
                    base
                } else {
                    std::env::temp_dir().join("anix_cache")
                }
            })
            .join("artwork");
        let _ = std::fs::create_dir_all(&dir);
        Self {
            mem: Mutex::new(HashMap::new()),
            dir,
        }
    }

    fn slug(url: &str) -> String {
        let mut h = DefaultHasher::new();
        url.hash(&mut h);
        format!("{:016x}", h.finish())
    }

    fn get(&self, url: &str) -> Option<Arc<(String, Vec<u8>)>> {
        if let Some(hit) = self.mem.lock().unwrap().get(url) {
            return Some(hit.clone());
        }
        let path = self.dir.join(Self::slug(url));
        let bytes = std::fs::read(&path).ok()?;
        let ctype = std::fs::read(path.with_extension("type"))
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .unwrap_or_else(|| "image/jpeg".to_string());
        let entry = Arc::new((ctype, bytes));
        self.mem
            .lock()
            .unwrap()
            .insert(url.to_string(), entry.clone());
        Some(entry)
    }

    fn put(&self, url: &str, ctype: &str, bytes: Vec<u8>) -> Arc<(String, Vec<u8>)> {
        let path = self.dir.join(Self::slug(url));
        let _ = std::fs::write(&path, &bytes);
        let _ = std::fs::write(path.with_extension("type"), ctype.as_bytes());
        let entry = Arc::new((ctype.to_string(), bytes));
        let mut mem = self.mem.lock().unwrap();
        if mem.len() > 400 {
            mem.clear();
        }
        mem.insert(url.to_string(), entry.clone());
        entry
    }
}

/// Binds the media proxy and returns the chosen port. Runs its own accept loop.
pub async fn start(net: &'static Net) -> u16 {
    let mut listener = None;
    let mut chosen = 0u16;
    for p in 48291..48311u16 {
        match TcpListener::bind(("127.0.0.1", p)).await {
            Ok(l) => {
                listener = Some(l);
                chosen = p;
                break;
            }
            Err(_) => continue,
        }
    }
    let Some(listener) = listener else {
        eprintln!("[media] could not bind a local port");
        return 0;
    };
    PORT.store(chosen, Ordering::Relaxed);
    eprintln!("[media] listening on 127.0.0.1:{chosen}");
    let cache = Arc::new(ImageCache::new());

    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let cache = cache.clone();
                    tokio::spawn(async move {
                        if let Err(e) = handle(stream, net, cache).await {
                            let _ = e;
                        }
                    });
                }
                Err(e) => {
                    eprintln!("[media] accept error: {e}");
                }
            }
        }
    });

    chosen
}

fn find_headers_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

async fn handle(
    mut stream: TcpStream,
    net: &'static Net,
    cache: Arc<ImageCache>,
) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let head_end;
    loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_headers_end(&buf) {
            head_end = pos;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Ok(());
        }
    }

    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let target = parts.next().unwrap_or("/").to_string();

    let mut range: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
        }
    }

    if method == "OPTIONS" {
        return write_empty(&mut stream, 204, true).await;
    }

    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target.clone(), String::new()),
    };
    let params = parse_query(&query);
    let upstream = match params.get("url") {
        Some(u) if u.starts_with("http") => u.clone(),
        _ => {
            if path == "/ping" {
                return write_body(&mut stream, 200, "text/plain", b"anix-ok", false).await;
            }
            return write_empty(&mut stream, 400, true).await;
        }
    };

    match path.as_str() {
        "/image" => {
            if let Some(hit) = cache.get(&upstream) {
                let (ctype, bytes) = hit.as_ref();
                return write_body(&mut stream, 200, ctype, bytes, false).await;
            }
            match net
                .send(
                    &upstream,
                    &[
                        ("Referer", "https://soundcloud.com/"),
                        ("Accept", "image/avif,image/webp,image/*,*/*;q=0.8"),
                    ],
                    12,
                )
                .await
            {
                Ok(resp) => {
                    let status = resp.status();
                    let ctype = resp
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("image/jpeg")
                        .to_string();
                    match resp.bytes().await {
                        Ok(b) if status.is_success() => {
                            let entry = cache.put(&upstream, &ctype, b.to_vec());
                            let (ctype, bytes) = entry.as_ref();
                            write_body(&mut stream, 200, ctype, bytes, false).await
                        }
                        _ => write_empty(&mut stream, 502, true).await,
                    }
                }
                Err(_) => write_empty(&mut stream, 502, true).await,
            }
        }
        "/hls" => match net
            .send(&upstream, &[("Referer", "https://soundcloud.com/")], 15)
            .await
        {
            Ok(resp) => {
                let status = resp.status().as_u16();
                let body = resp.text().await.unwrap_or_default();
                if !(200..300).contains(&status) {
                    return write_empty(&mut stream, status, true).await;
                }
                let rewritten = rewrite_m3u8(&body, &upstream);
                write_body(
                    &mut stream,
                    200,
                    "application/vnd.apple.mpegurl",
                    rewritten.as_bytes(),
                    true,
                )
                .await
            }
            Err(_) => write_empty(&mut stream, 502, true).await,
        },
        "/stream" => {
            let mut headers: Vec<(&str, String)> = vec![
                ("Referer", "https://soundcloud.com/".to_string()),
                ("Accept", "*/*".to_string()),
            ];
            if let Some(r) = range.clone() {
                headers.push(("Range", r));
            }
            let header_refs: Vec<(&str, &str)> =
                headers.iter().map(|(k, v)| (*k, v.as_str())).collect();
            match net.send(&upstream, &header_refs, 30).await {
                Ok(mut resp) => {
                    let status = resp.status();
                    let ctype = resp
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("audio/mpeg")
                        .to_string();
                    let content_len = resp
                        .headers()
                        .get("content-length")
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.to_string());
                    let content_range = resp
                        .headers()
                        .get("content-range")
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.to_string());

                    let mut head = format!(
                        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\nConnection: close\r\n",
                        status.as_u16(),
                        status.canonical_reason().unwrap_or("OK"),
                        ctype
                    );
                    if let Some(cl) = content_len {
                        head.push_str(&format!("Content-Length: {cl}\r\n"));
                    }
                    if let Some(cr) = content_range {
                        head.push_str(&format!("Content-Range: {cr}\r\n"));
                    }
                    head.push_str("\r\n");
                    if stream.write_all(head.as_bytes()).await.is_err() {
                        return Ok(());
                    }
                    if method == "HEAD" {
                        return Ok(());
                    }
                    loop {
                        match resp.chunk().await {
                            Ok(Some(chunk)) => {
                                if stream.write_all(&chunk).await.is_err() {
                                    return Ok(());
                                }
                            }
                            Ok(None) => break,
                            Err(_) => break,
                        }
                    }
                    Ok(())
                }
                Err(_) => write_empty(&mut stream, 502, true).await,
            }
        }
        _ => write_empty(&mut stream, 404, true).await,
    }
}

fn rewrite_m3u8(body: &str, base_url: &str) -> String {
    let mut out = String::with_capacity(body.len() * 2);
    for raw in body.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            if line.contains("URI=\"") {
                let mut rebuilt = String::with_capacity(line.len() + 128);
                let mut rest = line;
                while let Some(pos) = rest.find("URI=\"") {
                    rebuilt.push_str(&rest[..pos + 5]);
                    let after = &rest[pos + 5..];
                    if let Some(end) = after.find('"') {
                        let target = &after[..end];
                        let abs = urljoin(base_url, target);
                        rebuilt.push_str(&proxied("stream", &abs));
                        rebuilt.push('"');
                        rest = &after[end + 1..];
                    } else {
                        rest = after;
                        break;
                    }
                }
                rebuilt.push_str(rest);
                out.push_str(&rebuilt);
            } else {
                out.push_str(line);
            }
        } else {
            let abs = urljoin(base_url, line);
            out.push_str(&proxied("stream", &abs));
        }
        out.push('\n');
    }
    out
}

fn urljoin(base: &str, rel: &str) -> String {
    if rel.starts_with("http://") || rel.starts_with("https://") {
        return rel.to_string();
    }
    let (scheme, rest) = base.split_once("://").unwrap_or(("https", base));
    let host_end = rest.find('/').unwrap_or(rest.len());
    let host = &rest[..host_end];
    if rel.starts_with('/') {
        return format!("{scheme}://{host}{rel}");
    }
    let path = &rest[host_end..];
    let dir = match path.rfind('/') {
        Some(i) => &path[..=i],
        None => "/",
    };
    format!("{scheme}://{host}{dir}{rel}")
}

async fn write_empty(stream: &mut TcpStream, code: u16, cors: bool) -> std::io::Result<()> {
    let body: &[u8] = b"";
    write_body_ext(stream, code, "text/plain", body, cors, true).await
}

async fn write_body(
    stream: &mut TcpStream,
    code: u16,
    ctype: &str,
    body: &[u8],
    no_cache: bool,
) -> std::io::Result<()> {
    write_body_ext(stream, code, ctype, body, true, no_cache).await
}

async fn write_body_ext(
    stream: &mut TcpStream,
    code: u16,
    ctype: &str,
    body: &[u8],
    cors: bool,
    no_cache: bool,
) -> std::io::Result<()> {
    let reason = match code {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        404 => "Not Found",
        502 => "Bad Gateway",
        _ => "OK",
    };
    let mut head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if cors {
        head.push_str("Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
    }
    if no_cache {
        head.push_str("Cache-Control: no-cache\r\n");
    } else {
        head.push_str("Cache-Control: public, max-age=31536000, immutable\r\n");
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await?;
    if code != 204 {
        stream.write_all(body).await?;
    }
    stream.flush().await?;
    Ok(())
}

fn parse_query(q: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = match pair.split_once('=') {
            Some((k, v)) => (k, v),
            None => (pair, ""),
        };
        map.insert(percent_decode(k), percent_decode(v));
    }
    map
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn user_agent() -> &'static str {
    UA
}