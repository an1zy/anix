# anix

A minimalist, monochrome desktop player for SoundCloud. Rust + WebView2 shell (Tauri v2),
hand-written HTML/CSS/JS front end, no Chromium bundle, ~7 MB single executable.

![anix](docs/ui.png)

## Features

**Playback**
- Real SoundCloud catalogue: search, charts ("For You"), related tracks, endless **My Wave**
  radio seeded from your likes.
- HLS streaming through a local media proxy with automatic transcoding fallback and
  DRM-protected track skipping.
- Native transport: play/pause, next/prev, shuffle, repeat (off/all/one), seek,
  volume in both the dock and the fullscreen player.

**Library**
- Favorites and playlists persisted twice: WebView2 localStorage plus an atomic JSON
  mirror (`%ANIX_DATA_DIR%` or `E:\anix_cache\library.json`).
- **Import your SoundCloud likes** by nickname or profile link — they land in Favorites
  and in a `SoundCloud Likes` playlist.

**Interface**
- Frameless window with a custom title bar, keyboard shortcuts, no browser chrome
  (no native scrollbars, no context menu, no page reload shortcuts).
- Deterministic generated cover art for tracks without artwork.
- Lyrics from LRCLIB (synced) with auto-sync for plain text, a manual ±0.5 s offset
  nudger per track, and the current line shown in the Now Playing panel.
- Matte, artwork-tinted ambient aura in the fullscreen player that pulses on detected
  bass transients.
- Optional cursor glow (Settings → Interface) with intensity control.

**Discord Rich Presence**
- Works out of the box: the app ships with its own Discord application id, so the card
  reads `Listening to anix` with cover art, progress bar and a "Listen on SoundCloud"
  button.
- Everything is configurable (enable, artwork, progress bar, second line), and a custom
  application id can be supplied in Settings for forks.

## Run

```
anix.exe          # or run.bat / anix.vbs (same thing, no console window)
```

Windows 10/11 with the WebView2 runtime (preinstalled everywhere modern).

## Build

Requires Rust (stable, `x86_64-pc-windows-gnu` works) and the WebView2 runtime.

```powershell
cd src-tauri
cargo build --release            # add --offline when crates.io is unreachable
copy target\release\anix.exe ..\anix.exe
```

`.cargo/config.toml` only pins `rust-lld` as the linker; everything else is standard.

## Network notes

SoundCloud is blocked in some regions. The app keeps a small transport pool and tries a
detected local proxy first, then a direct connection, per request — so it works with a VPN
running and keeps working when it dies. Set a custom proxy in **Settings → Network**.

## Project layout

```
src/                  front end (embedded into the exe at build time)
  index.html          shell: title bar, sidebar, hero, track table, Now Playing, dock
  style.css           design system
  studio.css          design pass: local Inter, frameless chrome, glow, lyrics status
  app.js              player state, catalogue, queue, lyrics, playlists, visualizer
  hls.min.js          HLS playback
  fonts/Inter.ttf     bundled font (no Google Fonts dependency)
src-tauri/            Rust backend
  src/lib.rs          Tauri setup, command registration, media server bootstrap
  src/net.rs          HTTP transport pool, proxy detection, SoundCloud client_id
  src/media.rs        local media proxy (127.0.0.1:48291 → /image, /stream, /hls)
  src/commands/       tracks, lyrics, library, soundcloud, discord, proxy
  capabilities/       window-control permissions for the frameless shell
assets/fonts/         source font
docs/ui.png           screenshot
```

## License

MIT — see [LICENSE](LICENSE).

Third-party: [Tauri](https://tauri.app), [hls.js](https://github.com/video-dev/hls.js),
[Inter](https://rsms.me/inter/). Lyrics data by [LRCLIB](https://lrclib.net).