//! Proxy detection exposed to the UI settings screen.

use crate::net;

#[derive(Debug, serde::Serialize)]
pub struct ProxyInfo {
    pub url: Option<String>,
    pub detected: bool,
}

#[tauri::command]
pub async fn detect_local_proxy() -> Result<ProxyInfo, String> {
    let detected = net::detect_proxy();
    let active = net::net().proxy();
    Ok(ProxyInfo {
        url: active.or(detected),
        detected: true,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn set_custom_proxy(val: String) -> Result<(), String> {
    let trimmed = val.trim().to_string();
    if trimmed.is_empty() {
        net::set_proxy(None);
        return Ok(());
    }
    if !trimmed.contains("://") {
        net::set_proxy(Some(format!("http://{trimmed}")));
    } else {
        net::set_proxy(Some(trimmed));
    }
    Ok(())
}