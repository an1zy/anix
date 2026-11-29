<div align="center">

# ● anix
### *Автономный десктопный SoundCloud-плеер на Rust + Tauri v2 с синхронными текстами*

[![Release](https://img.shields.io/badge/release-v2.1.0-18181b.svg?style=for-the-badge)](https://github.com/an1zy/anix/releases)
[![Platform](https://img.shields.io/badge/platform-Windows_10_%7C_11-18181b.svg?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/an1zy/anix)
[![Rust](https://img.shields.io/badge/rust-backend-18181b.svg?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-frameless-18181b.svg?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app)
[![Binary Size](https://img.shields.io/badge/binary-~7.4_MB-18181b.svg?style=for-the-badge)](https://github.com/an1zy/anix/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-18181b.svg?style=for-the-badge)](LICENSE)

[English](README.md) · **Русский**

<br/>

<img src="docs/ui.png" alt="Интерфейс anix" width="880" />

</div>

---

Автономный десктопный аудиоплеер на Tauri v2 и Rust (~7.4 МБ бинарник на базе системного WebView2 без Electron и Node-сборки). Стримит SoundCloud через HLS, подгружает синхронные тексты из LRCLIB и транслирует статус в Discord Rich Presence.

<div align="center">
<img src="docs/lyrics.png" alt="Режим синхронных текстов anix" width="840" />
</div>

## Возможности

- **Нативный Tauri v2**: один файл ~7.4 МБ с системным WebView2 и встроенными ресурсами интерфейса.
- **Синхронные тексты (`LRCLIB`)**: построчная подсветка, автопрокрутка и ручной сдвиг тайминга ±0.5 с.
- **Стриминг SoundCloud**: воспроизведение HLS через `hls.js` и локальный loopback-прокси (`src-tauri/src/media.rs`), поиск, чарты, похожие треки и бесконечная волна My Wave.
- **Отказоустойчивый транспорт (`net.rs`)**: пул соединений с автоматическим переключением между прокси и прямым каналом.
- **Discord Rich Presence (`discord.rs`)**: встроенный IPC-клиент с отображением трека, обложки и прогресса.
- **Двойное сохранение библиотеки**: хранение лайков и плейлистов в WebView и локальном JSON-файле, плюс импорт лайков по username SoundCloud.

## Горячие клавиши

| Сочетание | Действие |
| :--- | :--- |
| `Space` | Пауза / воспроизведение |
| `Left` / `Right` | Перемотка на 5 секунд |
| `Up` / `Down` | Громкость ±5% |
| `M` | Выключить / включить звук |
| `L` | Полноэкранный режим текста |
| `F` | Полноэкранный режим окна |
| `S` | Перемешать очередь |
| `R` | Режим повтора |
| `Ctrl+K` | Фокус на поиске |
| `Esc` | Выход из полноэкранного режима / закрыть окно |

## Быстрый старт

Скачайте `anix.exe` со страницы [Releases](https://github.com/an1zy/anix/releases) и запустите на Windows 10/11 (требуется WebView2).

## Сборка из исходников

Требуется Rust (`stable`) и Windows 10/11 с WebView2.

```bash
git clone https://github.com/an1zy/anix.git
cd anix/src-tauri
cargo build --release
```
