# anix — desktop music player

Minimalist monochrome studio player for SoundCloud, built as a **Tauri v2 (Rust + WebView2)**
app with a hand-written HTML/CSS/JS front end.

```
E:\anix
├─ anix.exe                 ← the player (release build, ~7 MB)
├─ run.bat                  ← launcher
├─ src\                     ← front end (embedded into the exe at build time)
│  ├─ index.html            ← shell: title bar, sidebar, hero, track table, NOW PLAYING, dock
│  ├─ style.css             ← base design system (tokens, layout, modals)
│  ├─ studio.css            ← design pass: local Inter, popularity column, frameless chrome
│  ├─ tokens.css            ← design tokens
│  ├─ app.js                ← player state, catalogue, queue, lyrics, playlists, visualizer
│  ├─ hls.min.js            ← HLS playback for SoundCloud streams
│  └─ fonts\Inter.ttf       ← bundled font (no Google Fonts dependency)
├─ src-tauri\               ← Rust backend
│  ├─ src\lib.rs            ← Tauri setup, command registration, media server bootstrap
│  ├─ src\net.rs            ← HTTP client, local-proxy detection, SoundCloud client_id scraping
│  ├─ src\media.rs          ← local media proxy on 127.0.0.1:48291 (/image, /stream, /hls)
│  ├─ src\commands\         ← tracks, lyrics, proxy, discord RPC
│  ├─ capabilities\         ← window-control permissions for the frameless shell
│  └─ Cargo.toml, tauri.conf.json
└─ assets\fonts\Inter.ttf
```

## Run

```
run.bat          (or double-click anix.exe)
```

## Build

```powershell
cd E:\anix\src-tauri
cargo build --release            # add --offline if crates.io is unreachable
copy E:\anix_target\release\anix.exe E:\anix\anix.exe
```

Build artefacts are redirected to `E:\anix_target` (see `.cargo\config.toml`) so nothing
large is written to `C:`.

## How the streaming pipeline works

1. `net.rs` finds a local proxy (system settings, `HTTPS_PROXY`, or the usual
   `10809 / 7890 / 2081 / 8080 …` ports) and scrapes a fresh SoundCloud `client_id`
   from the web bundle, caching it for 6 hours.
2. `commands\tracks.rs` searches `api-v2.soundcloud.com`, charts, related tracks and
   resolves a `media.transcodings` ladder to a playable URL — walking every variant so a
   dead `abr_sq` entry cannot kill playback.
3. `media.rs` re-serves artwork, HLS playlists and audio segments through
   `http://127.0.0.1:48291` with permissive CORS. HLS playlists are rewritten so every
   segment also flows through the proxy. Artwork is cached in memory and on disk.
4. The front end plays HLS through `hls.js`, keeps a queue, favourites, playlists,
   synced lyrics (LRCLIB) and Discord Rich Presence in sync.

If no proxy is available the player still starts, but the catalogue will be empty —
use **Settings → Custom proxy** to set one (e.g. `http://127.0.0.1:10809`).

## Library, My Wave and recommendations

- **Likes / playlists survive restarts twice**: in WebView2 localStorage *and* in a plain
  JSON mirror at `E:\anix_cache\library.json` (written atomically by `library_save`,
  restored on boot by `library_load`).
- **SoundCloud likes import** (Settings → SoundCloud library): give a profile link or
  nickname; the backend resolves the user and walks the cursor-paginated
  `/users/:id/likes` feed. Imported tracks land in **Favorites** and in a
  **SoundCloud Likes** playlist.
- **My Wave** (sidebar → Discover): endless personal radio seeded from liked tracks —
  related-track lookups, auto-extended while it plays.
- **For You** is seeded from the liked library when one exists, charts otherwise.
- **Lyrics** come from LRCLIB with looser title/artist variants; when nothing matches the
  UI says so instead of inventing text.
- **Ambient aura** in the fullscreen player takes its palette from the artwork
  (hue-bucket averaging, dimmed) and pulses on detected bass transients, not a fixed timer.

## Discord Rich Presence

Discord prints the **application name of the client id** on the activity card, so the
player cannot borrow one (a public test id would show someone else app, e.g. osu!).
Set your own in **Settings -> Discord card -> Application ID**:

1. Open https://discord.com/developers/applications (button in Settings copies the link).
2. New Application -> name it nix.
3. Copy the Application ID (19 digits) and paste it into Settings.

The app resolves the id against Discord public API and shows what the card will read
(Listening to anix), then connects automatically. Cover art, progress bar and the
second line are editable in the same section.

## Known constraints

- Windows only (WebView2 runtime required, preinstalled on Windows 10/11).
- The GNU Rust toolchain in this project uses `rust-lld` plus a small `rustc_wrapper.exe`
  (`src-tauri\rustc_wrapper.exe`) — keep them when rebuilding on this machine.
- `decorations: false`: the title bar, minimise/maximise/close and window dragging are
  implemented in `app.js` + `capabilities\default.json`.