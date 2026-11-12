<div align="center">

# ✦ ANIX ✦
### *The Minimalist, High-Performance Desktop Player for SoundCloud*

[![Release](https://img.shields.io/badge/release-v2.1.0-blue.svg?style=for-the-badge&color=18181b)](https://github.com/an1zy/anix/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6.svg?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/an1zy/anix)
[![Rust](https://img.shields.io/badge/rust-backend-orange.svg?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-frameless-24C8D8.svg?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app)
[![Binary Size](https://img.shields.io/badge/binary-~7.4_MB-10b981.svg?style=for-the-badge)](https://github.com/an1zy/anix/releases)
[![License](https://img.shields.io/badge/license-MIT-6366f1.svg?style=for-the-badge)](LICENSE)

<br/>

**Tired of bloated 500 MB Electron players and slow browser tabs?**  
**ANIX** is an ultra-fast, standalone desktop audio player designed from scratch with a brutalist, Apple Music-grade dark aesthetic. Single **~7 MB** executable, **~80 MB** RAM consumption, and buttery smooth 144+ FPS responsiveness.

<br/>

---

### ✦ Visual Experience ✦

<p align="center">
  <img src="docs/lyrics.png" alt="ANIX Fullscreen Synced Lyrics" width="95%" style="border-radius: 12px; box-shadow: 0 20px 50px rgba(0,0,0,0.8);" />
  <br/>
  <em>🎤 Real-time synchronized lyrics mode with active line bloom highlight and bass-reactive ambient aura</em>
</p>

<p align="center">
  <img src="docs/ui.png" alt="ANIX Main Studio Interface" width="95%" style="border-radius: 12px; box-shadow: 0 20px 50px rgba(0,0,0,0.8);" />
  <br/>
  <em>🎧 Frameless dark studio desktop interface with instant SoundCloud search, curate charts, and persistent library</em>
</p>

</div>

---

## ⚡ Highlights

| Feature | Description |
| :--- | :--- |
| **🚀 Featherweight & Native** | Single standalone `~7 MB` binary. No bundled Chromium monster. Starts in < 0.2s and sips **~80 MB RAM**. |
| **🎤 Synced Karaoke Lyrics** | Live word/line synced lyrics powered by **LRCLIB**. Features active bloom glow, smooth auto-scroll, and manual ±0.5s sync nudge. |
| **🌌 Reactive Ambient Aura** | Matte artwork-tinted ambient background that dynamically pulses on detected bass transients. |
| **☁️ SoundCloud Streaming** | Direct HLS streaming with transcoding fallback, real search, charts, related tracks, and endless **My Wave** radio. |
| **🛡️ Anti-Censorship Proxy** | Built-in smart transport pool with automatic local proxy / direct failover so your music never drops during VPN toggles. |
| **🎮 Zero-Setup Discord RPC** | Ships with pre-configured Discord Rich Presence: shows current track, album artwork, timeline, and direct playback links. |
| **💾 Double-Safe Library** | Persistent dual-storage: WebView storage + atomic local JSON mirror. 1-click import of your SoundCloud likes by handle. |

---

## 🎹 Keyboard Shortcuts

ANIX is fully controllable without lifting your hands from the keyboard:

| Shortcut | Action |
| :--- | :--- |
| <kbd>Space</kbd> | Play / Pause playback |
| <kbd>→</kbd> / <kbd>←</kbd> | Seek forward / backward 5 seconds |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Volume up / down 5% |
| <kbd>M</kbd> | Toggle Mute |
| <kbd>L</kbd> | Toggle Fullscreen Lyrics Mode |
| <kbd>F</kbd> | Toggle Fullscreen Window |
| <kbd>S</kbd> | Toggle Shuffle mode |
| <kbd>R</kbd> | Cycle Repeat mode (Off ➔ All ➔ One) |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Focus Search bar instantly |
| <kbd>Esc</kbd> | Exit fullscreen / dismiss modal |

---

## 🚀 Quick Start

### Pre-built Binary (Recommended)
1. Head over to [**Releases**](https://github.com/an1zy/anix/releases) and download `anix.exe`.
2. Place it anywhere and run it:
   ```cmd
   anix.exe
   ```
   *(No installer required. Compatible with Windows 10 & 11 with built-in WebView2).*

---

## 🛠️ Building from Source

### Prerequisites
- [Rust](https://rustup.rs/) (stable toolchain, `x86_64-pc-windows-msvc` or `x86_64-pc-windows-gnu`)
- Windows 10/11 with WebView2 runtime

```powershell
# 1. Clone repository
git clone https://github.com/an1zy/anix.git
cd anix

# 2. Build release binary
cd src-tauri
cargo build --release

# 3. Executable will be generated at target\release\anix.exe
copy target\release\anix.exe ..\anix.exe
```

---

## 📁 Architecture & Layout

```
anix/
├── src/                    # Embedded frontend assets (zero CDN dependencies)
│   ├── index.html          # Core frameless shell, dock, and lyrics overlay
│   ├── style.css           # Design tokens, typography & animations
│   ├── studio.css          # Apple Music / Figma Dark visual pass
│   ├── app.js              # State management, HLS audio controller, LRCLIB sync
│   ├── hls.min.js          # Hardware-accelerated audio streaming
│   └── fonts/Inter.ttf     # Offline high-DPI variable typeface
├── src-tauri/              # High-performance Rust backend
│   ├── src/lib.rs          # Tauri command dispatcher & window management
│   ├── src/net.rs          # Multi-transport HTTP connection pool & proxy failover
│   ├── src/media.rs        # High-speed local loopback proxy (127.0.0.1:48291)
│   └── src/commands/       # Modular commands (tracks, lyrics, library, discord)
└── docs/                   # Visual screenshots & showcase assets
```

---

## 📄 License & Credits

Distributed under the **MIT License**. See [LICENSE](LICENSE) for more details.

- **Audio Engine**: Powered by [Tauri](https://tauri.app) & [hls.js](https://github.com/video-dev/hls.js).
- **Lyrics Engine**: Powered by [LRCLIB](https://lrclib.net).
- **Typography**: [Inter](https://rsms.me/inter/) font family by Rasmus Andersson.

<br/>

<div align="center">
  <sub>Crafted with passion for sound and minimalist design by <a href="https://github.com/an1zy">an1zy</a></sub>
</div>
