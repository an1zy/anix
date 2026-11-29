<div align="center">

# ● anix
### *Standalone Rust + Tauri v2 Desktop SoundCloud Player with Synced Lyrics*

[![Release](https://img.shields.io/badge/release-v2.1.0-18181b.svg?style=for-the-badge)](https://github.com/an1zy/anix/releases)
[![Platform](https://img.shields.io/badge/platform-Windows_10_%7C_11-18181b.svg?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/an1zy/anix)
[![Rust](https://img.shields.io/badge/rust-backend-18181b.svg?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-frameless-18181b.svg?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app)
[![Binary Size](https://img.shields.io/badge/binary-~7.4_MB-18181b.svg?style=for-the-badge)](https://github.com/an1zy/anix/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-18181b.svg?style=for-the-badge)](LICENSE)

**English** · [Русский](README.ru.md)

<br/>

<img src="docs/ui.png" alt="anix desktop interface" width="880" />

</div>

---

Standalone desktop audio player built with Tauri v2 and Rust (~7.4 MB executable, WebView2 frontend without bundled Chromium or Node build steps). Streams SoundCloud via HLS, syncs lyrics from LRCLIB, and integrates directly with Discord Rich Presence.

<div align="center">
<img src="docs/lyrics.png" alt="anix synced lyrics view" width="840" />
</div>

## Features

- **Native Tauri v2 Shell**: Single ~7.4 MB executable using system WebView2 and embedded frontend assets.
- **Synced Lyrics (`LRCLIB`)**: Live line-synced lyrics mode with auto-scroll and manual ±0.5s offset adjustment.
- **SoundCloud Streaming**: Direct HLS playback via `hls.js` and local loopback proxy (`src-tauri/src/media.rs`), plus search, charts, related tracks, and My Wave radio.
- **Transport Failover (`net.rs`)**: Multi-transport HTTP pool with automatic proxy/direct fallback.
- **Discord Rich Presence (`discord.rs`)**: Built-in IPC client displaying the active track, artwork, and playback timeline.
- **Dual-Mirror Library**: Persists likes and playlists in WebView storage and a local JSON mirror, with SoundCloud handle import.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Left` / `Right` | Seek 5s backward / forward |
| `Up` / `Down` | Volume ±5% |
| `M` | Toggle mute |
| `L` | Toggle fullscreen lyrics |
| `F` | Toggle fullscreen window |
| `S` | Toggle shuffle |
| `R` | Cycle repeat mode |
| `Ctrl+K` | Focus search |
| `Esc` | Exit fullscreen / close modal |

## Quick Start

Download `anix.exe` from [Releases](https://github.com/an1zy/anix/releases) and launch it directly on Windows 10/11 (WebView2 runtime required).

## Build from Source

Requires Rust (`stable`) and Windows 10/11 with WebView2.

```bash
git clone https://github.com/an1zy/anix.git
cd anix/src-tauri
cargo build --release
```
