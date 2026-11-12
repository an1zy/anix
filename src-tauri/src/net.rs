//! Shared networking layer: HTTP client, local proxy detection, SoundCloud client_id.
//!
//! The app must survive in RU networks where direct TLS to SoundCloud is blocked,
//! so every outbound request goes through a locally detected proxy when one exists.

use std::net::{SocketAddr, TcpStream};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};

pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Known public client ids used as a last resort when scraping fails.
const FALLBACK_CLIENT_IDS: &[&str] = &[
    "qLcgHhXgeEFFaSolTB9I71LBsqncsD93",
    "iY79ptbNYCxyADuFiWT6rwKgJ9ed932X",
];

const PROXY_CANDIDATES: &[u16] = &[10809, 7890, 2081, 8080, 1080, 3128, 8888];

pub struct Net {
    /// Ordered transports: a detected proxy first, then a direct client.
    clients: RwLock<Vec<reqwest::Client>>,
    proxy: RwLock<Option<String>>,
    cid: Mutex<CidState>,
}

struct CidState {
    id: Option<String>,
    fetched: Option<Instant>,
}

static NET: OnceLock<Net> = OnceLock::new();

/// Global net instance (proxy detection happens on first use).
pub fn net() -> &'static Net {
    NET.get_or_init(|| {
        let n = Net::new();
        match n.proxy() {
            Some(p) => eprintln!("[net] using proxy {p}"),
            None => eprintln!("[net] no local proxy detected, using direct connection"),
        }
        n
    })
}

/// Rebuilds the HTTP client against a new proxy (user setting / late detection).
pub fn set_proxy(proxy: Option<String>) {
    net().set_proxy(proxy);
}

fn build_client(proxy: Option<&str>) -> reqwest::Client {
    let mut builder = reqwest::Client::builder()
        .user_agent(UA)
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(12));
    if let Some(p) = proxy {
        if let Ok(px) = reqwest::Proxy::all(p) {
            builder = builder.proxy(px);
        } else {
            eprintln!("[net] invalid proxy {p}");
        }
    }
    builder.build().unwrap_or_else(|e| {
        eprintln!("[net] client build failed: {e}");
        reqwest::Client::new()
    })
}

fn build_pool(proxy: Option<&str>) -> Vec<reqwest::Client> {
    let mut pool = Vec::new();
    if let Some(p) = proxy {
        pool.push(build_client(Some(p)));
    }
    // Direct client always last: if the proxy dies the app keeps working.
    pool.push(build_client(None));
    pool
}

impl Net {
    fn new() -> Self {
        let proxy = detect_proxy();
        Net {
            clients: RwLock::new(build_pool(proxy.as_deref())),
            proxy: RwLock::new(proxy),
            cid: Mutex::new(CidState {
                id: None,
                fetched: None,
            }),
        }
    }

    /// Primary transport (proxied when one was detected).
    pub fn client(&self) -> reqwest::Client {
        self.clients
            .read()
            .unwrap()
            .first()
            .cloned()
            .unwrap_or_else(|| build_client(None))
    }

    pub fn pool(&self) -> Vec<reqwest::Client> {
        self.clients.read().unwrap().clone()
    }

    /// GET with transport fallback: tries the proxy first, then a direct
    /// connection. Returns the first response that is not a 5xx/transport error,
    /// so a dead proxy never takes the whole catalogue down.
    pub async fn send(
        &self,
        url: &str,
        headers: &[(&str, &str)],
        timeout_secs: u64,
    ) -> Result<reqwest::Response, String> {
        let mut last = String::from("no transport configured");
        for client in self.pool() {
            let mut req = client.get(url).timeout(Duration::from_secs(timeout_secs));
            for (k, v) in headers {
                req = req.header(*k, *v);
            }
            match req.send().await {
                Ok(resp) => {
                    let code = resp.status().as_u16();
                    if code < 500 {
                        return Ok(resp);
                    }
                    last = format!("upstream {code}");
                }
                Err(e) => last = format!("transport: {e}"),
            }
        }
        Err(last)
    }

    pub fn proxy(&self) -> Option<String> {
        self.proxy.read().unwrap().clone()
    }

    pub fn set_proxy(&self, proxy: Option<String>) {
        *self.clients.write().unwrap() = build_pool(proxy.as_deref());
        *self.proxy.write().unwrap() = proxy.clone();
        {
            let mut st = self.cid.lock().unwrap();
            st.id = None;
            st.fetched = None;
        }
        match proxy {
            Some(p) => eprintln!("[net] proxy switched to {p}"),
            None => eprintln!("[net] proxy disabled"),
        }
    }

    /// Scraped SoundCloud api client id, cached for 6 hours.
    pub async fn client_id(&self, force: bool) -> String {
        {
            let st = self.cid.lock().unwrap();
            if !force {
                if let (Some(id), Some(at)) = (&st.id, st.fetched) {
                    if at.elapsed() < Duration::from_secs(6 * 3600) {
                        return id.clone();
                    }
                }
            }
        }

        if let Some(id) = self.scrape_client_id().await {
            eprintln!("[net] fresh client_id {id}");
            let mut st = self.cid.lock().unwrap();
            st.id = Some(id.clone());
            st.fetched = Some(Instant::now());
            return id;
        }

        let mut st = self.cid.lock().unwrap();
        if let Some(id) = st.id.clone() {
            return id;
        }
        let id = FALLBACK_CLIENT_IDS[0].to_string();
        st.id = Some(id.clone());
        st.fetched = Some(Instant::now());
        id
    }

    async fn scrape_client_id(&self) -> Option<String> {
        let html = self
            .client()
            .get("https://soundcloud.com/")
            .header("Accept-Language", "en-US,en;q=0.9")
            .send()
            .await
            .ok()?
            .text()
            .await
            .ok()?;

        let mut assets: Vec<String> = Vec::new();
        let mut rest = html.as_str();
        const NEEDLE: &str = "https://a-v2.sndcdn.com/assets/";
        while let Some(pos) = rest.find(NEEDLE) {
            rest = &rest[pos..];
            let end = rest
                .find(|c: char| c == '"' || c == '\'' || c == ' ' || c == '>')
                .unwrap_or(rest.len());
            let url = &rest[..end];
            if url.ends_with(".js") && !assets.iter().any(|a| a == url) {
                assets.push(url.to_string());
            }
            if end == 0 {
                break;
            }
            rest = &rest[end..];
        }
        assets.reverse();
        assets.truncate(12);

        for asset in assets {
            let Ok(resp) = self.client().get(&asset).send().await else {
                continue;
            };
            let Ok(js) = resp.text().await else { continue };
            if let Some(id) = extract_client_id(&js) {
                return Some(id);
            }
        }
        None
    }
}

fn extract_client_id(js: &str) -> Option<String> {
    for key in ["client_id:\"", "client_id: \"", "client_id=\"", "client_id='"] {
        let mut idx = 0;
        while let Some(p) = js[idx..].find(key) {
            let start = idx + p + key.len();
            let candidate: String = js[start..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric())
                .take(32)
                .collect();
            if candidate.len() == 32 {
                return Some(candidate);
            }
            idx = start;
            if idx >= js.len() {
                break;
            }
        }
    }
    None
}

/// Detects a local proxy: env vars, Windows system settings, then well-known local ports.
pub fn detect_proxy() -> Option<String> {
    if let Ok(v) = std::env::var("ANIX_PROXY") {
        if !v.trim().is_empty() {
            return Some(normalize_proxy(&v));
        }
    }
    for key in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"] {
        if let Ok(v) = std::env::var(key) {
            let v = v.trim().to_string();
            if !v.is_empty() {
                return Some(normalize_proxy(&v));
            }
        }
    }

    if let Some(server) = windows_system_proxy() {
        let candidate = server
            .split(';')
            .find_map(|part| part.split('=').nth(1).map(|s| s.to_string()))
            .unwrap_or(server.clone());
        let candidate = candidate.trim().to_string();
        if !candidate.is_empty() && port_open(&candidate) {
            return Some(normalize_proxy(&candidate));
        }
    }

    for port in PROXY_CANDIDATES {
        let addr = format!("127.0.0.1:{port}");
        if port_open(&addr) {
            return Some(format!("http://{addr}"));
        }
    }
    None
}

fn normalize_proxy(raw: &str) -> String {
    let raw = raw.trim();
    if raw.contains("://") {
        raw.to_string()
    } else {
        format!("http://{raw}")
    }
}

fn windows_system_proxy() -> Option<String> {
    let out = std::process::Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let enabled = text
        .lines()
        .find(|l| l.contains("ProxyEnable"))
        .map(|l| l.trim_end().ends_with("0x1"))
        .unwrap_or(false);
    if !enabled {
        return None;
    }
    for line in text.lines() {
        if line.contains("ProxyServer") {
            let value = line.split("REG_SZ").nth(1).unwrap_or("").trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

pub fn port_open(addr: &str) -> bool {
    let Ok(sa) = addr.parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&sa, Duration::from_millis(250)).is_ok()
}

pub fn format_duration(ms: i64) -> String {
    let total = (ms.max(0)) / 1000;
    format!("{}:{:02}", total / 60, total % 60)
}