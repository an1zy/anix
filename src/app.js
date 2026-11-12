// ===========================================================
// ANIX - Studio Edition Audio Controller & Interactivity (Tauri port)
// ===========================================================

const state = {
    queue: [],
    currentIndex: -1,
    isPlaying: false,
    isLooping: false,
    isShuffled: false,
    isMuted: false,
    likedTrackIds: new Set(),
    currentTrack: null,
    repeatMode: 0,        // 0 = off, 1 = all, 2 = one
    favorites: [],
    userPlaylists: [],
    currentPlaylistId: null,
    sleepEndTrack: false,
    lyrics: [],
};

// Fallback Brutalist Monolith Disc SVG Data URI
function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

const generatedCoverCache = new Map();

/// Tracks without cover art get a deterministic geometric sleeve derived from
/// their title/artist, so the whole UI and the Discord card always have an image.
function generatedCover(track) {
    const title = String((track && track.title) || '');
    const artist = String((track && track.artist) || '');
    const key = title + '|' + artist + '|' + ((track && track.id) || '');
    if (generatedCoverCache.has(key)) return generatedCoverCache.get(key);

    const h = hashString(key);
    const hue = h % 360;
    const hue2 = (hue + 25 + ((h >> 9) % 90)) % 360;
    const firstChar = Array.from(title.trim())[0];
    const letter = firstChar && /[\p{L}\p{N}]/u.test(firstChar) ? firstChar.toUpperCase() : '';
    const variant = h % 3;

    const shapes = [
        '<circle cx="150" cy="52" r="62" fill="hsla(' + hue2 + ',45%,60%,0.20)"/>' +
            '<circle cx="46" cy="168" r="86" fill="hsla(' + hue + ',40%,55%,0.14)"/>',
        '<rect x="104" y="-30" width="96" height="260" rx="10" fill="hsla(' + hue2 + ',42%,58%,0.16)" transform="rotate(18 152 100)"/>' +
            '<circle cx="52" cy="60" r="46" fill="hsla(' + hue + ',40%,58%,0.13)"/>',
        '<circle cx="100" cy="100" r="76" fill="none" stroke="hsla(' + hue2 + ',38%,60%,0.28)" stroke-width="1.5"/>' +
            '<circle cx="100" cy="100" r="52" fill="none" stroke="hsla(' + hue + ',36%,60%,0.20)" stroke-width="1.5"/>' +
            '<circle cx="100" cy="100" r="28" fill="hsla(' + hue + ',42%,58%,0.18)"/>',
    ][variant];

    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="hsl(' + hue + ',32%,17%)"/>' +
        '<stop offset="1" stop-color="hsl(' + hue2 + ',28%,9%)"/>' +
        '</linearGradient></defs>' +
        '<rect width="200" height="200" fill="url(#g)"/>' +
        shapes +
        (letter
            ? '<text x="100" y="126" text-anchor="middle" font-family="Inter, Segoe UI, sans-serif" font-size="76" font-weight="700" fill="rgba(255,255,255,0.26)">' +
              letter.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
              '</text>'
            : '') +
        '</svg>';

    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    if (generatedCoverCache.size > 400) generatedCoverCache.clear();
    generatedCoverCache.set(key, url);
    return url;
}

/// Sets the track cover and swaps in the generated sleeve if the remote image
/// fails (dead CDN link, proxy hiccup, 403 from the artwork host).
function bindArtwork(img, track) {
    if (!img) return;
    img.src = coverUrl(track);
    img.dataset.coverKey = String((track && (track.id || track.title)) || '');
    img.onerror = () => {
        img.onerror = null;
        img.src = generatedCover(track || {});
    };
}

function coverUrl(track) {
    if (track && track.artwork) return track.artwork;
    return generatedCover(track || {});
}

const FALLBACK_ART = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'%3E%3Crect width='200' height='200' fill='%23121212'/%3E%3Ccircle cx='100' cy='100' r='82' fill='%231a1a1a' stroke='%232a2a2a' stroke-width='2'/%3E%3Ccircle cx='100' cy='100' r='64' fill='none' stroke='%23222222' stroke-width='1.5' stroke-dasharray='4 3'/%3E%3Ccircle cx='100' cy='100' r='46' fill='none' stroke='%23222222' stroke-width='1.5'/%3E%3Ccircle cx='100' cy='100' r='28' fill='%232a2a2a' stroke='%23363636' stroke-width='1.5'/%3E%3Ccircle cx='100' cy='100' r='8' fill='%23121212'/%3E/svg%3E";

// Tauri v2 invoke wrapper.
// In Tauri v2 the backend command bus lives at window.__TAURI__.core.invoke.
// Falls back to the __TAXI__ shim from index.html if the core namespace is
// not yet available at call time.
async function invoke(cmd, args = {}) {
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
        return window.__TAURI__.core.invoke(cmd, args);
    }
    if (window.__TAXI__ && window.__TAXI__.invoke) {
        return window.__TAXI__.invoke(cmd, args);
    }
    throw new Error('Tauri v2 API (window.__TAURI__.core) is not available');
}

// DOM Elements
const audio = document.getElementById('audio-engine');
const contentStage = document.getElementById('content-stage');

// Header
const searchInput = document.getElementById('search-input');
const searchClear = document.getElementById('search-clear');

// Hero Banner
const heroArt = document.getElementById('hero-art');
const heroKicker = document.getElementById('hero-kicker');
const heroTitle = document.getElementById('hero-title');
const heroArtist = document.getElementById('hero-artist');
const heroTrackCount = document.getElementById('hero-track-count');
const heroDuration = document.getElementById('hero-duration');
const btnHeroPlay = document.getElementById('btn-hero-play');
const btnHeroShuffle = document.getElementById('btn-hero-shuffle');
const btnHeroBookmark = document.getElementById('btn-hero-bookmark');

// Tracks Table & Filter Bar
const tracksTable = document.getElementById('tracks-table');
const tracksCounter = document.getElementById('tracks-counter');
const filterPills = document.querySelectorAll('.filter-pills .pill');

// Right "Now Playing" Panel
const npArtwork = document.getElementById('np-artwork');
const npArtworkTrigger = document.getElementById('np-artwork-trigger');
const npTitle = document.getElementById('np-title');
const npArtist = document.getElementById('np-artist');
const queueItems = document.getElementById('queue-items');
const btnQueueShuffle = document.getElementById('btn-queue-shuffle');

// Bottom Player Dock
const dockArt = document.getElementById('dock-art');
const dockTitle = document.getElementById('dock-title');
const dockArtist = document.getElementById('dock-artist');
const dockLeftTrigger = document.getElementById('dock-left-trigger');
const btnLike = document.getElementById('btn-like');
const btnPlay = document.getElementById('btn-play');
const iconPlay = btnPlay ? btnPlay.querySelector('.icon-play') : null;
const iconPause = btnPlay ? btnPlay.querySelector('.icon-pause') : null;
const modalBtnPlay = document.getElementById('modal-btn-play');
const modalIconPlay = modalBtnPlay ? modalBtnPlay.querySelector('.icon-play') : null;
const modalIconPause = modalBtnPlay ? modalBtnPlay.querySelector('.icon-pause') : null;
const btnNext = document.getElementById('btn-next');
const btnPrev = document.getElementById('btn-prev');
const btnShuffle = document.getElementById('btn-shuffle');
const btnLoop = document.getElementById('btn-loop');
const btnMute = document.getElementById('btn-mute');
const btnDevices = document.getElementById('btn-devices');

const seekBar = document.getElementById('seek-bar');
const seekFill = document.getElementById('seek-fill');
const timeCurrent = document.getElementById('time-current');
const timeRemaining = document.getElementById('time-remaining');

const volumeBar = document.getElementById('volume-bar');
const volFill = document.getElementById('vol-fill');

const canvas = document.getElementById('visualizer-canvas');
const ctx = canvas.getContext('2d');
const toast = document.getElementById('toast');

// --- Toast System ---
let toastTimer = null;
function showToast(msg) {
    clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.classList.add('show');
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

// --- Time & String Formatting & Fuzzy Search ---
function fmt(sec) {
    if (isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fuzzyMatch(pattern, text) {
    const rawText = String(text || '');
    if (!pattern) return { match: true, score: 0, html: escapeHtml(rawText) };
    const p = pattern.toLowerCase();
    const t = rawText.toLowerCase();
    let pIdx = 0;
    let tIdx = 0;
    const matchIndices = [];

    while (pIdx < p.length && tIdx < t.length) {
        if (p[pIdx] === t[tIdx]) {
            matchIndices.push(tIdx);
            pIdx++;
        }
        tIdx++;
    }

    if (pIdx !== p.length) {
        return { match: false, score: 0, html: escapeHtml(rawText) };
    }

    let result = '';
    let lastIdx = 0;
    for (const idx of matchIndices) {
        result += escapeHtml(rawText.slice(lastIdx, idx));
        result += `<mark class="search-match">${escapeHtml(rawText[idx])}</mark>`;
        lastIdx = idx + 1;
    }
    result += escapeHtml(rawText.slice(lastIdx));

    return { match: true, score: matchIndices.length, html: result };
}

// --- Search & Navigation ---
let searchTimer = null;
searchInput.addEventListener('input', (e) => {
    const val = e.target.value.trim();
    searchClear.hidden = !val;
    clearTimeout(searchTimer);

    if (!val) {
        renderTrackTable(state.queue);
        tracksCounter.textContent = pluralTracks(state.queue.length);
        return;
    }

    const matched = state.queue.filter(t => {
        return fuzzyMatch(val, t.title).match ||
               fuzzyMatch(val, t.artist).match ||
               fuzzyMatch(val, t.album || '').match;
    });

    if (matched.length > 0) {
        renderTrackTable(matched, val);
        tracksCounter.textContent = `${matched.length} of ${pluralTracks(state.queue.length)}`;
    }

    searchTimer = setTimeout(() => {
        executeSearch(val, val, 'SoundCloud Search');
    }, 450);
});

searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        searchInput.value = '';
        searchClear.hidden = true;
        searchInput.blur();
        renderTrackTable(state.queue);
        tracksCounter.textContent = pluralTracks(state.queue.length);
    } else if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        const val = searchInput.value.trim();
        if (val) executeSearch(val, val, 'SoundCloud Search');
    }
});

searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.hidden = true;
    searchInput.focus();
    executeSearch('trending electronic', 'Echoes of Steel', 'Kaelen Voss');
});

// --- Play Stats & Smart History Tracking ---
let playStats = {};
function loadPlayStats() {
    try {
        const stored = localStorage.getItem('anix_play_stats');
        playStats = stored ? JSON.parse(stored) : {};
    } catch {
        playStats = {};
    }
}
function savePlayStats() {
    try {
        localStorage.setItem('anix_play_stats', JSON.stringify(playStats));
    } catch {}
}
function recordTrackPlay(track) {
    if (!track || !track.id) return;
    loadPlayStats();
    const tid = String(track.id);
    if (!playStats[tid]) {
        playStats[tid] = { count: 0, lastPlayed: 0, title: track.title, artist: track.artist };
    }
    playStats[tid].count += 1;
    playStats[tid].lastPlayed = Date.now();
    savePlayStats();
}
function getTrackPlayCount(track) {
    if (!track || !track.id) return 0;
    const tid = String(track.id);
    return playStats[tid]?.count || 0;
}
function getTrackLastPlayed(track) {
    if (!track || !track.id) return 0;
    const tid = String(track.id);
    return playStats[tid]?.lastPlayed || 0;
}
loadPlayStats();

function renderRecentTab() {
    loadPlayStats();
    const recentTracks = [...(state.queue || [])].sort((a, b) => getTrackLastPlayed(b) - getTrackLastPlayed(a));
    updateHeroBanner('Recently Added', 'Listening history', recentTracks);
    renderTrackTable(recentTracks);
    renderQueuePanel();
}

function triggerPageTransition() {
    const stage = document.getElementById('content-stage') || document.querySelector('.content-scroll');
    if (!stage) return;
    stage.classList.remove('page-enter-active');
    void stage.offsetWidth;
    stage.classList.add('page-enter-active');
}

// Sidebar navigation items
document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.sidebar-nav .nav-item').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        waveMode = false;
        triggerPageTransition();
        if (btn.dataset.tab === 'for-you') {
            loadForYouRecommendations();
            return;
        }
        if (btn.dataset.tab === 'favorites') {
            renderFavoritesTab();
            return;
        }
        if (btn.dataset.tab === 'recent') {
            renderRecentTab();
            return;
        }
        if (btn.dataset.tab === 'wave') {
            loadMyWave();
            return;
        }
        const q = btn.dataset.query;
        if (!q) return;
        const name = btn.querySelector('span') ? btn.querySelector('span').textContent : 'Collection';
        executeSearch(q, name, 'Playlist collection');
    });
});

// Filter Pills
filterPills.forEach(pill => {
    pill.addEventListener('click', () => {
        filterPills.forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        const filter = pill.dataset.filter;
        applyFilter(filter);
    });
});

function applyFilter(filter) {
    if (!state.queue || state.queue.length === 0) return;
    let list = [...state.queue];
    if (filter === 'lossless') {
        list.sort((a, b) => (b.duration_ms || 0) - (a.duration_ms || 0));
    } else if (filter === 'recent') {
        list.sort((a, b) => getTrackLastPlayed(b) - getTrackLastPlayed(a));
    } else if (filter === 'popular') {
        list.sort((a, b) => {
            const scoreA = (getTrackPlayCount(a) * 100000) + (a.playback_count || 0);
            const scoreB = (getTrackPlayCount(b) * 100000) + (b.playback_count || 0);
            return scoreB - scoreA;
        });
    }
    renderTrackTable(list);
}

// --- Search Execution (Tauri-backed) ---
async function executeSearch(query, titleOverride, artistOverride) {
    tracksTable.innerHTML = `
        <div style="padding: 48px 0; text-align: center; color: var(--color-muted); font-size: 13px;">
            Loading SoundCloud tracks...
        </div>
    `;

    try {
        let results = [];
        try {
            results = await invoke('search_tracks', { query });
        } catch (e) {
            console.warn('Tauri search failed, using offline fallback:', e);
        }

        if (!results || results.length === 0) {
            results = [
                { id: 1, title: 'Silent Horizon', artist: 'Kaelen Voss', album: 'Echoes of Steel', duration_fmt: '3:42', duration_ms: 222000, artwork: FALLBACK_ART, playback_count: 98000, media: {} },
                { id: 2, title: 'Monolith', artist: 'Aethelgard', album: 'Monolith', duration_fmt: '4:18', duration_ms: 258000, artwork: FALLBACK_ART, playback_count: 82000, media: {} },
                { id: 3, title: 'Aura Noir', artist: 'Sylvan & Ghost', album: 'Aura Noir', duration_fmt: '2:54', duration_ms: 174000, artwork: FALLBACK_ART, playback_count: 74000, media: {} },
                { id: 4, title: 'Carbon Veil', artist: 'Hiroshi T.', album: 'Substratum', duration_fmt: '5:12', duration_ms: 312000, artwork: FALLBACK_ART, playback_count: 61000, media: {} },
                { id: 5, title: 'Zero Kelvin', artist: 'Vesper', album: 'Absolute Zero', duration_fmt: '3:15', duration_ms: 195000, artwork: FALLBACK_ART, playback_count: 53000, media: {} },
                { id: 6, title: 'Equinox', artist: 'Marcella Ray', album: 'Equinox', duration_fmt: '3:58', duration_ms: 238000, artwork: FALLBACK_ART, playback_count: 45000, media: {} },
            ];
        }

        if (results && results.length > 0 && !results[0].error) {
            state.queue = results;
            if (!state.currentTrack) {
                state.currentTrack = results[0];
            }
            updateHeroBanner(titleOverride || results[0].title, artistOverride || results[0].artist, results);
            renderTrackTable(results);
            renderQueuePanel();
        } else {
            tracksTable.innerHTML = `<div style="padding: 48px 0; text-align: center; color: var(--color-muted);">Nothing found.</div>`;
            tracksCounter.textContent = '0 tracks';
        }
    } catch (err) {
        tracksTable.innerHTML = `<div style="padding: 40px; color: #8E8E8E;">Request failed: ${err}</div>`;
    }
}

function pluralTracks(n) {
    return n === 1 ? '1 track' : `${n} tracks`;
}

function updateHeroBanner(title, artist, tracks, kickerText, customArt = null) {
    const first = tracks && tracks.length ? tracks[0] : null;
    // SoundCloud titles/albums can be waveform glyph runs or 200-char dumps; only
    // short, mostly-alphanumeric strings are allowed to become the hero headline.
    const clean = (value) => {
        const text = String(value || '').trim();
        if (!text || text.length > 64) return '';
        const letters = (text.match(/[\p{L}\p{N}]/gu) || []).length;
        return letters / text.length >= 0.55 ? text : '';
    };

    const albumVotes = new Map();
    tracks.forEach(t => {
        const album = clean(t.album);
        if (album) albumVotes.set(album, (albumVotes.get(album) || 0) + 1);
    });
    let albumName = '';
    let votes = 0;
    albumVotes.forEach((count, name) => {
        if (count > votes) { votes = count; albumName = name; }
    });
    // Only call the collection an "album" when most tracks actually share one.
    const albumThreshold = Math.max(3, Math.ceil(tracks.length * 0.6));
    if (votes < albumThreshold) {
        albumName = '';
    }

    const headline = albumName || clean(title) || 'SoundCloud';
    const artists = new Set(tracks.map(t => clean(t.artist)).filter(Boolean));
    const artistName = albumName
        ? (clean(first && first.artist) || artist || 'Various artists')
        : (artists.size === 1 ? [...artists][0] : 'Various artists');
    const year = (first && first.created_at ? String(first.created_at).slice(0, 4) : new Date().getFullYear());

    if (heroKicker) heroKicker.textContent = albumName ? 'Album' : (kickerText && kickerText !== headline ? kickerText : 'SoundCloud');
    heroTitle.textContent = headline;
    heroArtist.textContent = artistName;
    heroTrackCount.textContent = pluralTracks(tracks.length);
    const yearEl = document.getElementById('hero-year');
    if (yearEl) yearEl.textContent = year;

    // Keep the right panel / dock honest before the first track is played.
    if (tracks.length && state.currentIndex < 0) {
        const preview = tracks[0];
        if (npTitle) npTitle.textContent = preview.title || 'Unknown track';
        if (npArtist) npArtist.textContent = `${preview.artist || 'Unknown artist'}, ${preview.album || 'SoundCloud'}`;
        if (npArtwork) bindArtwork(npArtwork, preview);
        if (dockTitle) dockTitle.textContent = preview.title || 'Unknown track';
        if (dockArtist) dockArtist.textContent = preview.artist || 'Unknown artist';
        if (dockArt) bindArtwork(dockArt, preview);
        if (timeRemaining) timeRemaining.textContent = `-${preview.duration_fmt || '0:00'}`;
    }

    const totalSec = tracks.reduce((acc, t) => acc + Math.floor((t.duration_ms || 0) / 1000), 0);
    heroDuration.textContent = `${Math.max(1, Math.round(totalSec / 60))} min`;

    const firstArt = coverUrl(tracks.find(t => t.artwork) || tracks[0] || {});
    if (customArt) {
        heroArt.src = customArt;
    } else {
        bindArtwork(heroArt, tracks.find((t) => t.artwork) || tracks[0] || {});
    }
    tracksCounter.textContent = pluralTracks(tracks.length);

    if (contentStage) {
        contentStage.scrollTop = 0;
    }
}

// --- High-Performance Virtualized Track Table ---
let contextTrackIndex = -1;
let virtualListState = {
    tracks: [],
    queryHighlight: '',
    rowHeight: 64,
    overscan: 6,
    isVirtualized: false
};

function createTrackRow(t, idx, queryHighlight = '') {
    const row = document.createElement('div');
    row.className = 'table-row';
    row.dataset.index = idx;
    if (state.currentIndex === idx) row.classList.add('playing');

    const isPlayingThis = (state.currentIndex === idx && state.isPlaying);
    const numDisplay = isPlayingThis
        ? `<div class="sound-wave-eq" aria-label="Playing"><span></span><span></span><span></span><span></span></div>`
        : `<span class="row-num">${idx + 1}</span>`;

    const titleHtml = queryHighlight ? fuzzyMatch(queryHighlight, t.title).html : escapeHtml(t.title);
    const artistHtml = queryHighlight ? fuzzyMatch(queryHighlight, t.artist).html : escapeHtml(t.artist);

    row.innerHTML = `
        ${numDisplay}
        <div class="row-title-wrap">
            <img src="${coverUrl(t)}" class="row-thumb" alt="" loading="lazy" width="48" height="48" decoding="async">
            <div class="row-text">
                <span class="row-title" title="${escapeHtml(t.title)}">${titleHtml}</span>
                <span class="row-artist" title="${escapeHtml(t.artist)}">${artistHtml}</span>
            </div>
        </div>
        <span class="row-time">${t.duration_fmt || '0:00'}</span>
        <button class="row-more" aria-label="More options" title="More options">&#8942;</button>
    `;

    const rowImg = row.querySelector('.row-thumb');
    if (rowImg) bindArtwork(rowImg, t);

    row.addEventListener('click', () => {
        playTrack(idx);
    });

    const moreBtn = row.querySelector('.row-more');
    if (moreBtn) {
        moreBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openContextMenu(e, t, idx);
        });
    }

    row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openContextMenu(e, t, idx);
    });

    return row;
}

let isVirtualScrollScheduled = false;

function updateVirtualTrackList() {
    if (!virtualListState.isVirtualized || !tracksTable || !contentStage) return;

    const tracks = virtualListState.tracks;
    const totalCount = tracks.length;
    const rowHeight = virtualListState.rowHeight;
    const overscan = virtualListState.overscan;

    const stageRect = contentStage.getBoundingClientRect();
    const tableRect = tracksTable.getBoundingClientRect();
    const relativeTop = Math.max(0, stageRect.top - tableRect.top);
    const viewportH = stageRect.height || 600;

    const startIndex = Math.max(0, Math.floor(relativeTop / rowHeight) - overscan);
    const endIndex = Math.min(totalCount, Math.ceil((relativeTop + viewportH) / rowHeight) + overscan);

    const topPad = startIndex * rowHeight;
    const bottomPad = Math.max(0, (totalCount - endIndex) * rowHeight);

    const fragment = document.createDocumentFragment();

    const topSpacer = document.createElement('div');
    topSpacer.style.height = `${topPad}px`;
    topSpacer.className = 'virtual-spacer';
    fragment.appendChild(topSpacer);

    for (let i = startIndex; i < endIndex; i++) {
        fragment.appendChild(createTrackRow(tracks[i], i, virtualListState.queryHighlight));
    }

    const bottomSpacer = document.createElement('div');
    bottomSpacer.style.height = `${bottomPad}px`;
    bottomSpacer.className = 'virtual-spacer';
    fragment.appendChild(bottomSpacer);

    tracksTable.innerHTML = '';
    tracksTable.appendChild(fragment);
}

if (contentStage) {
    contentStage.addEventListener('scroll', () => {
        if (!virtualListState.isVirtualized) return;
        if (!isVirtualScrollScheduled) {
            isVirtualScrollScheduled = true;
            requestAnimationFrame(() => {
                updateVirtualTrackList();
                isVirtualScrollScheduled = false;
            });
        }
    }, { passive: true });
}

function renderTrackTable(tracks, queryHighlight = '') {
    virtualListState.tracks = tracks || [];
    virtualListState.queryHighlight = queryHighlight;

    if (virtualListState.tracks.length <= 40) {
        virtualListState.isVirtualized = false;
        tracksTable.innerHTML = '';
        virtualListState.tracks.forEach((t, idx) => {
            tracksTable.appendChild(createTrackRow(t, idx, queryHighlight));
        });
        return;
    }

    virtualListState.isVirtualized = true;
    updateVirtualTrackList();
}

function openContextMenu(e, track, idx) {
    const trackContextMenu = document.getElementById('track-context-menu');
    if (!trackContextMenu) return;
    contextTrackIndex = idx;
    trackContextMenu.hidden = false;
    const x = Math.min(window.innerWidth - 180, e.clientX);
    const y = Math.min(window.innerHeight - 200, e.clientY);
    trackContextMenu.style.left = `${x}px`;
    trackContextMenu.style.top = `${y}px`;
}

// --- Render Right Panel (Now Playing & Queue with Drag & Drop) ---
let draggedQueueIndex = null;

function renderQueuePanel() {
    queueItems.innerHTML = '';
    if (!state.queue || state.queue.length === 0) return;

    state.queue.slice(0, 15).forEach((t, idx) => {
        const card = document.createElement('div');
        card.className = 'queue-card';
        card.draggable = true;
        card.dataset.index = idx;
        if (state.currentIndex === idx) card.classList.add('active');

        card.innerHTML = `
            <span class="queue-drag-handle" title="Drag to reorder" aria-hidden="true">&#8942;</span>
            <img src="${coverUrl(t)}" class="queue-thumb" alt="Cover" loading="lazy">
            <div class="queue-details">
                <span class="queue-name" title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</span>
                <span class="queue-sub" title="${escapeHtml(t.artist)}">${escapeHtml(t.artist)}</span>
            </div>
            <span class="queue-dur">${t.duration_fmt || '0:00'}</span>
        `;

        card.addEventListener('dragstart', (e) => {
            draggedQueueIndex = idx;
            card.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
        });

        card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            document.querySelectorAll('.queue-card').forEach(c => c.classList.remove('drag-over'));
        });

        card.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            card.classList.add('drag-over');
        });

        card.addEventListener('dragleave', () => {
            card.classList.remove('drag-over');
        });

        card.addEventListener('drop', (e) => {
            e.preventDefault();
            card.classList.remove('drag-over');
            if (draggedQueueIndex === null || draggedQueueIndex === idx) return;

            const currentTrackPlaying = state.queue[state.currentIndex];
            const moved = state.queue.splice(draggedQueueIndex, 1)[0];
            state.queue.splice(idx, 0, moved);

            if (currentTrackPlaying) {
                state.currentIndex = state.queue.findIndex(x => x.id === currentTrackPlaying.id);
            }

            renderQueuePanel();
            renderTrackTable(state.queue);
            showToast('Queue reordered');
        });

        card.addEventListener('click', (e) => {
            if (e.target.classList.contains('queue-drag-handle')) return;
            playTrack(idx);
        });

        const queueImg = card.querySelector('.queue-thumb');
        if (queueImg) bindArtwork(queueImg, t);

        queueItems.appendChild(card);
    });
}

// --- Audio Engine & Playback ---
let hls = null;
let visualizerRAF = null;
let drmSkipStreak = 0;

async function playTrack(index) {
    if (index < 0 || index >= state.queue.length) return;
    state.currentIndex = index;
    const track = state.queue[index];
    state.currentTrack = track;
    recordTrackPlay(track);

    // Update Dock
    dockTitle.textContent = track.title;
    dockArtist.textContent = track.artist;
    bindArtwork(dockArt, track);
    updateMediaSession(track);
    if (typeof loadLyricsForCurrentTrack === 'function') {
        const lyricsView = document.getElementById('lyrics-view');
        if (lyricsView && !lyricsView.hidden) {
            loadLyricsForCurrentTrack();
        }
    }

    // Update Right Panel
    npTitle.textContent = track.title;
    npArtist.textContent = `${track.artist}, ${track.album || 'SoundCloud'}`;
    bindArtwork(npArtwork, track);

    // Update Fullscreen Modal
    const modalTitle = document.getElementById('modal-title');
    const modalArtist = document.getElementById('modal-artist');
    const modalArt = document.getElementById('modal-art');
    const modalBackdropArt = document.getElementById('modal-backdrop-art');
    const modalBtnLike = document.getElementById('modal-btn-like');
    const modalTimeCurrent = document.getElementById('modal-time-current');
    const modalTimeRemaining = document.getElementById('modal-time-remaining');
    const modalSeekFill = document.getElementById('modal-seek-fill');
    const modalSeekBar = document.getElementById('modal-seek-bar');

    if (modalTitle) modalTitle.textContent = track.title;
    if (modalArtist) modalArtist.textContent = track.artist;
    if (modalArt) bindArtwork(modalArt, track);
    if (modalBackdropArt) modalBackdropArt.style.backgroundImage = `url("${coverUrl(track)}")`;
    if (modalBtnLike) modalBtnLike.classList.toggle('active', state.likedTrackIds.has(track.id));
    if (modalTimeCurrent) modalTimeCurrent.textContent = '0:00';
    if (modalTimeRemaining) modalTimeRemaining.textContent = `-${track.duration_fmt || '0:00'}`;
    if (modalSeekFill) modalSeekFill.style.width = '0%';
    if (modalSeekBar) modalSeekBar.value = 0;

    // Update heart state
    btnLike.classList.toggle('active', state.likedTrackIds.has(track.id));

    // Reset timeline
    seekFill.style.width = '0%';
    seekBar.value = 0;
    timeCurrent.textContent = '0:00';
    timeRemaining.textContent = `-${track.duration_fmt || '0:00'}`;

    showToast(`Playing: ${track.title}`);

    // Lyrics for the side panel / Discord-less UI, fetched in the background.
    prefetchLyrics(track);

    // The fullscreen player may be open with the lyrics pane active: reload it for
    // the new track instead of leaving the previous song's text on screen.
    if (typeof isModalLyricsActive !== 'undefined' && isModalLyricsActive) {
        modalLyricsList = [];
        modalActiveLyricIdx = -1;
        if (modalLyricsContainer) {
            modalLyricsContainer.innerHTML = '<div class="modal-lyrics-empty">Loading lyrics...</div>';
        }
        renderLyricsStatus('loading');
        loadModalLyricsForTrack(track);
    }

    // Update table highlights
    renderTrackTable(state.queue);
    renderQueuePanel();

    // Immediately reflect active play state for instant tactile response
    setPlayState(true);
    setupWebAudio();

    try {
        // Resolve stream via Tauri backend
        let streamUrl = null;
        let streamIsHls = false;
        try {
            if (!track.media || !track.media.transcodings || track.media.transcodings.length === 0) {
                const searchRes = await invoke('search_tracks', { query: `${track.title} ${track.artist}` });
                if (searchRes && searchRes.length > 0 && searchRes[0].media) {
                    track.media = searchRes[0].media;
                    if (!track.artwork || track.artwork === FALLBACK_ART) {
                        track.artwork = searchRes[0].artwork;
                    }
                }
            }

            const res = await invoke('resolve_stream', { media: track.media || {} });
            if (res && res.stream_url) {
                streamUrl = res.stream_url;
                streamIsHls = Boolean(res.is_hls);
            }
        } catch (e) {
            console.warn('Stream resolve failed:', e);
        }

        if (streamUrl) {
            const onPlaySuccess = () => {
                setPlayState(true);
                setupWebAudio();
                updateDiscordPresence(track);
            };
            const onPlayFail = (e) => {
                console.warn('Audio play auto error:', e);
                setPlayState(false);
                showToast('Press Play to start playback');
            };

            const isHlsStream = streamIsHls || streamUrl.includes('.m3u8') || streamUrl.includes('/hls?');
            if (window.Hls && Hls.isSupported() && isHlsStream) {
                if (hls) { hls.destroy(); hls = null; }
                hls = new Hls({
                    enableWorker: true,
                    lowLatencyMode: false,
                    backBufferLength: 90
                });
                audio.muted = false;
                if (audio.volume < 0.1) audio.volume = 0.8;
                hls.loadSource(streamUrl);
                hls.attachMedia(audio);
                hls.on(Hls.Events.MANIFEST_PARSED, () => {
                    drmSkipStreak = 0;
                    audio.muted = false;
                    if (audio.volume < 0.1) audio.volume = 0.8;
                    audio.play().then(onPlaySuccess).catch(onPlayFail);
                });
                hls.on(Hls.Events.ERROR, (event, data) => {
                    console.error('HLS error:', data);
                    // Some SoundCloud uploads are FairPlay/SAMPLE-AES protected: the
                    // manifest parses but the key request 403s. hls.js cannot decode
                    // those, so skip instead of hanging on a silent player.
                    if (data && (data.details === 'keyLoadError' || data.details === 'manifestLoadError')) {
                        drmSkipStreak += 1;
                        if (drmSkipStreak > 4) {
                            drmSkipStreak = 0;
                            showToast('Too many protected tracks in a row');
                            setPlayState(false);
                            return;
                        }
                        showToast('DRM-protected track - skipping');
                        try { hls.destroy(); } catch {}
                        hls = null;
                        audio.pause();
                        if (state.queue && state.queue.length > 1) {
                            setTimeout(() => { btnNext.click(); }, 700);
                        }
                        return;
                    }
                    if (data.fatal) {
                        switch (data.type) {
                            case Hls.ErrorTypes.NETWORK_ERROR:
                                hls.startLoad();
                                break;
                            case Hls.ErrorTypes.MEDIA_ERROR:
                                hls.recoverMediaError();
                                break;
                            default:
                                hls.destroy();
                                hls = null;
                                audio.src = streamUrl;
                                audio.play().then(onPlaySuccess).catch(onPlayFail);
                                break;
                        }
                    }
                });
            } else {
                if (hls) { hls.destroy(); hls = null; }
                audio.src = streamUrl;
                audio.play().then(onPlaySuccess).catch(onPlayFail);
            }
        } else {
            showToast('Stream not found');
            setPlayState(false);
        }
    } catch (err) {
        showToast(`Playback error: ${err}`);
        setPlayState(false);
    }
}

function setPlayState(playing) {
    state.isPlaying = Boolean(playing);

    if (btnPlay) {
        btnPlay.classList.toggle('is-playing', state.isPlaying);
    }
    const modalBtnPlayEl = document.getElementById('modal-btn-play');
    if (modalBtnPlayEl) {
        modalBtnPlayEl.classList.toggle('is-playing', state.isPlaying);
    }

    if (btnHeroPlay) {
        const heroLabel = btnHeroPlay.querySelector('span');
        if (heroLabel) heroLabel.textContent = playing ? 'Pause' : 'Play Album';
    }

    const activeRow = tracksTable.children[state.currentIndex];
    if (activeRow) {
        const numElem = activeRow.querySelector('.row-num, .sound-wave-eq');
        if (numElem) {
            if (playing) {
                numElem.outerHTML = `<div class="sound-wave-eq" aria-label="Playing"><span></span><span></span><span></span><span></span></div>`;
            } else {
                numElem.outerHTML = `<span class="row-num">${state.currentIndex + 1}</span>`;
            }
        }
    }
}

// --- Native Audio Event Listeners for Guaranteed UI Sync ---
audio.addEventListener('play', () => {
    setupWebAudio();
    setPlayState(true);
});
audio.addEventListener('playing', () => {
    setPlayState(true);
});
audio.addEventListener('pause', () => {
    setPlayState(false);
});

// --- Controls Listeners ---
btnPlay.addEventListener('click', () => {
    setupWebAudio();

    if (state.isPlaying) {
        audio.pause();
        setPlayState(false);
        try { invoke('discord_clear').catch(() => {}); } catch {}
    } else {
        if (!audio.src) {
            const idx = state.currentIndex >= 0 ? state.currentIndex : 0;
            if (state.queue && state.queue.length > 0) {
                playTrack(idx);
            } else {
                showToast('Loading tracks...');
            }
            return;
        }
        audio.play().then(() => {
            setPlayState(true);
        }).catch((err) => {
            console.warn('Audio play error, retrying track resolve:', err);
            if (state.currentIndex >= 0) playTrack(state.currentIndex);
        });
    }
});

btnHeroPlay.addEventListener('click', () => {
    if (state.isPlaying) {
        audio.pause();
        setPlayState(false);
    } else {
        if (audio.src) {
            audio.play().then(() => setPlayState(true)).catch(() => {});
        } else if (state.queue && state.queue.length > 0) {
            const idx = state.currentIndex >= 0 ? state.currentIndex : 0;
            playTrack(idx);
        }
    }
});

btnNext.addEventListener('click', () => {
    if (state.isShuffled) {
        const rand = Math.floor(Math.random() * state.queue.length);
        playTrack(rand);
    } else if (state.currentIndex + 1 < state.queue.length) {
        playTrack(state.currentIndex + 1);
    } else if (state.queue.length > 0) {
        playTrack(0);
    }
});

btnPrev.addEventListener('click', () => {
    if (audio.currentTime > 3) {
        audio.currentTime = 0;
        return;
    }
    if (state.currentIndex - 1 >= 0) {
        playTrack(state.currentIndex - 1);
    }
});

// --- Shuffle & Repeat Modes ---
const loopBadge = document.getElementById('loop-badge');

function updateRepeatUI() {
    if (state.repeatMode === 0) {
        btnLoop.classList.remove('active');
        if (loopBadge) loopBadge.hidden = true;
        const mBtnLoop = document.getElementById('modal-btn-loop');
        if (mBtnLoop) mBtnLoop.classList.remove('active');
        audio.loop = false;
        showToast('Repeat off');
    } else if (state.repeatMode === 1) {
        btnLoop.classList.add('active');
        if (loopBadge) loopBadge.hidden = true;
        const mBtnLoop = document.getElementById('modal-btn-loop');
        if (mBtnLoop) mBtnLoop.classList.add('active');
        audio.loop = false;
        showToast('Repeat all');
    } else if (state.repeatMode === 2) {
        btnLoop.classList.add('active');
        if (loopBadge) loopBadge.hidden = false;
        const mBtnLoop = document.getElementById('modal-btn-loop');
        if (mBtnLoop) mBtnLoop.classList.add('active');
        audio.loop = true;
        showToast('Repeat one');
    }
}

btnLoop.addEventListener('click', () => {
    state.repeatMode = (state.repeatMode + 1) % 3;
    updateRepeatUI();
});

btnShuffle.addEventListener('click', () => {
    state.isShuffled = !state.isShuffled;
    btnShuffle.classList.toggle('active', state.isShuffled);
    const mBtnShuffle = document.getElementById('modal-btn-shuffle');
    if (mBtnShuffle) mBtnShuffle.classList.toggle('active', state.isShuffled);
    showToast(state.isShuffled ? 'Shuffle on' : 'Shuffle off');
});

btnHeroShuffle.addEventListener('click', () => {
    state.isShuffled = true;
    btnShuffle.classList.add('active');
    const mBtnShuffle = document.getElementById('modal-btn-shuffle');
    if (mBtnShuffle) mBtnShuffle.classList.add('active');
    if (state.queue.length > 0) {
        const rand = Math.floor(Math.random() * state.queue.length);
        playTrack(rand);
    }
});
btnQueueShuffle.addEventListener('click', () => btnShuffle.click());

// --- Persistent Favorites System ---
function loadFavorites() {
    try {
        const stored = localStorage.getItem('anix_favorites');
        if (stored) {
            const list = JSON.parse(stored);
            state.favorites = Array.isArray(list) ? list : [];
            state.likedTrackIds = new Set(state.favorites.map(t => t.id));
        } else {
            state.favorites = [];
            state.likedTrackIds = new Set();
        }
    } catch {
        state.favorites = [];
        state.likedTrackIds = new Set();
    }
}

function saveFavorites() {
    try {
        localStorage.setItem('anix_favorites', JSON.stringify(state.favorites || []));
    } catch {}
    persistLibrary();
}

function toggleFavorite(track) {
    if (!track) return;
    const tid = track.id;
    if (state.likedTrackIds.has(tid)) {
        state.likedTrackIds.delete(tid);
        state.favorites = (state.favorites || []).filter(t => t.id !== tid);
        showToast(`"${track.title}" removed from favorites`);
    } else {
        state.likedTrackIds.add(tid);
        if (!state.favorites) state.favorites = [];
        state.favorites.unshift(track);
        showToast(`"${track.title}" added to favorites`);
    }
    saveFavorites();

    const isActive = state.likedTrackIds.has(tid);
    if (state.currentTrack && state.currentTrack.id === tid) {
        btnLike.classList.toggle('active', isActive);
        const mBtnLike = document.getElementById('modal-btn-like');
        if (mBtnLike) mBtnLike.classList.toggle('active', isActive);
        if (btnHeroBookmark) btnHeroBookmark.classList.toggle('active', isActive);
    }

    const activeTab = document.querySelector('.sidebar-nav .nav-item.active');
    if (activeTab && activeTab.dataset.tab === 'favorites') {
        renderFavoritesTab();
    }
}

function renderFavoritesTab() {
    loadFavorites();
    state.queue = [...state.favorites];
    updateHeroBanner('Favorites', 'Your library', state.queue);
    if (state.queue.length > 0) {
        renderTrackTable(state.queue);
        renderQueuePanel();
    } else {
        tracksTable.innerHTML = `
            <div style="padding: 48px 16px; text-align: center; color: var(--color-muted);">
                <p style="font-size: 14px; margin-bottom: 8px;">No favorites yet</p>
                <p style="font-size: 12px; color: var(--color-subtle);">Tap the heart on any track to save it here</p>
            </div>
        `;
        tracksCounter.textContent = '0 tracks';
    }
}

// --- Playlists System ---
const btnCreatePlaylist = document.getElementById('btn-create-playlist');
const playlistsNav = document.getElementById('playlists-nav');

function loadPlaylists() {
    try {
        const stored = localStorage.getItem('anix_playlists');
        if (stored) {
            state.userPlaylists = JSON.parse(stored);
        } else {
            state.userPlaylists = [];
        }
    } catch {
        state.userPlaylists = [];
    }
    renderUserPlaylistsNav();
}

function savePlaylists() {
    try {
        localStorage.setItem('anix_playlists', JSON.stringify(state.userPlaylists || []));
    } catch {}
    persistLibrary();
}

function createPlaylist(name, artwork = '', description = '') {
    const cleanName = (name || '').trim();
    if (!cleanName) return null;
    const newPl = {
        id: 'pl_' + Date.now(),
        name: cleanName,
        description: (description || '').trim(),
        artwork: (artwork || '').trim(),
        tracks: [],
        createdAt: Date.now()
    };
    if (!state.userPlaylists) state.userPlaylists = [];
    state.userPlaylists.push(newPl);
    savePlaylists();
    renderUserPlaylistsNav();
    showToast(`Playlist "${cleanName}" created`);
    openUserPlaylist(newPl.id);
    return newPl;
}

function renderUserPlaylistsNav() {
    if (!playlistsNav) return;
    playlistsNav.querySelectorAll('.custom-playlist-item').forEach(el => el.remove());

    const emptyHint = document.getElementById('playlists-empty-hint');
    if (emptyHint) {
        emptyHint.style.display = (state.userPlaylists && state.userPlaylists.length > 0) ? 'none' : 'block';
    }

    (state.userPlaylists || []).forEach(pl => {
        const btn = document.createElement('button');
        btn.className = 'nav-item custom-playlist-item';
        btn.dataset.playlistId = pl.id;
        const artThumb = pl.artwork
            ? `<div class="playlist-nav-thumb" style="background-image: url('${escapeHtml(pl.artwork)}');"></div>`
            : `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`;
        btn.innerHTML = `
            ${artThumb}
            <span>${escapeHtml(pl.name)}</span>
        `;
        btn.addEventListener('click', () => {
            document.querySelectorAll('.sidebar-nav .nav-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            openUserPlaylist(pl.id);
        });
        btn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const action = confirm(`Delete playlist "${pl.name}"?`);
            if (action) {
                state.userPlaylists = state.userPlaylists.filter(x => x.id !== pl.id);
                savePlaylists();
                renderUserPlaylistsNav();
                showToast(`Playlist "${pl.name}" deleted`);
            }
        });
        playlistsNav.appendChild(btn);
    });
}

function openUserPlaylist(plId) {
    const pl = (state.userPlaylists || []).find(x => x.id === plId);
    if (!pl) return;
    state.currentPlaylistId = pl.id;
    state.queue = [...(pl.tracks || [])];
    updateHeroBanner(pl.name, pl.description || 'Custom playlist', state.queue, 'Playlist', pl.artwork);
    if (typeof triggerPageTransition === 'function') triggerPageTransition();
    if (state.queue.length > 0) {
        renderTrackTable(state.queue);
        renderQueuePanel();
    } else {
        tracksTable.innerHTML = `
            <div style="padding: 48px 16px; text-align: center; color: var(--color-muted);">
                <p style="font-size: 14px; margin-bottom: 8px;">Playlist "${escapeHtml(pl.name)}" is empty.</p>
                <p style="font-size: 12px; color: var(--color-subtle);">Use the ... menu on a track and pick "Add to playlist..."</p>
            </div>
        `;
        tracksCounter.textContent = '0 tracks';
    }
}

function addTrackToPlaylist(plId, track) {
    const pl = (state.userPlaylists || []).find(x => x.id === plId);
    if (!pl || !track) return;
    if (!pl.tracks) pl.tracks = [];
    if (!pl.tracks.some(t => t.id === track.id)) {
        pl.tracks.push(track);
        savePlaylists();
        showToast(`Added to "${pl.name}"`);
        if (state.currentPlaylistId === pl.id) {
            openUserPlaylist(pl.id);
        }
    } else {
        showToast(`Track already in "${pl.name}"`);
    }
}

// --- Modal: Create Playlist & Custom Cover Picker ---
let pendingPlaylistTrack = null;
let currentPlaylistCoverData = '';

function openCreatePlaylistModal(pendingTrack = null) {
    pendingPlaylistTrack = pendingTrack;
    currentPlaylistCoverData = '';
    const modal = document.getElementById('modal-create-playlist');
    const titleInput = document.getElementById('new-playlist-title');
    const descInput = document.getElementById('new-playlist-desc');
    const urlInput = document.getElementById('playlist-cover-url-input');
    const previewImg = document.getElementById('playlist-preview-img');
    const previewPlaceholder = document.getElementById('playlist-preview-placeholder');

    if (titleInput) titleInput.value = '';
    if (descInput) descInput.value = '';
    if (urlInput) urlInput.value = '';
    if (previewImg) {
        previewImg.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
        previewImg.hidden = true;
        previewImg.style.display = 'none';
    }
    if (previewPlaceholder) {
        previewPlaceholder.hidden = false;
        previewPlaceholder.style.display = 'flex';
        previewPlaceholder.style.background = '';
    }

    if (modal) {
        modal.classList.add('open');
        modal.hidden = false;
        modal.style.display = 'flex';
        setTimeout(() => {
            if (titleInput) titleInput.focus();
        }, 60);
    }
}

function closeCreatePlaylistModal() {
    const modal = document.getElementById('modal-create-playlist');
    if (modal) {
        modal.classList.remove('open');
        modal.hidden = true;
        modal.style.display = 'none';
    }
    pendingPlaylistTrack = null;
    currentPlaylistCoverData = '';
}

function setPlaylistCoverPreview(imageSrcOrGradient, isGradient = false) {
    const previewImg = document.getElementById('playlist-preview-img');
    const previewPlaceholder = document.getElementById('playlist-preview-placeholder');
    if (!previewImg || !previewPlaceholder) return;

    if (isGradient) {
        currentPlaylistCoverData = imageSrcOrGradient;
        previewImg.hidden = true;
        previewImg.style.display = 'none';
        previewPlaceholder.hidden = false;
        previewPlaceholder.style.display = 'flex';
        previewPlaceholder.style.background = imageSrcOrGradient;
    } else {
        currentPlaylistCoverData = imageSrcOrGradient;
        previewImg.src = imageSrcOrGradient;
        previewImg.hidden = false;
        previewImg.style.display = 'block';
        previewPlaceholder.hidden = true;
        previewPlaceholder.style.display = 'none';
    }
}

// --- Modal: Add Track to Playlist ---
let pendingAddToPlaylistTrack = null;

function openAddToPlaylistModal(track) {
    if (!track) return;
    pendingAddToPlaylistTrack = track;
    const modal = document.getElementById('modal-add-to-playlist');
    const subtext = document.getElementById('add-playlist-track-name');
    const listContainer = document.getElementById('dialog-playlists-list');

    if (subtext) {
        subtext.textContent = `Add "${track.title}" to playlist:`;
    }

    if (listContainer) {
        listContainer.innerHTML = '';
        if (!state.userPlaylists || state.userPlaylists.length === 0) {
            listContainer.innerHTML = '<div style="padding: 24px; text-align: center; color: var(--color-muted);">No playlists yet. Create one below!</div>';
        } else {
            state.userPlaylists.forEach(pl => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'dialog-playlist-row';
                const artHtml = pl.artwork
                    ? (pl.artwork.startsWith('linear-gradient')
                        ? `<div class="dialog-playlist-thumb" style="background: ${pl.artwork};"></div>`
                        : `<img src="${escapeHtml(pl.artwork)}" alt="" class="dialog-playlist-thumb">`)
                    : `<div class="dialog-playlist-thumb dialog-thumb-placeholder"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>`;

                item.innerHTML = `
                    ${artHtml}
                    <div class="dialog-playlist-info">
                        <span class="dialog-playlist-name">${escapeHtml(pl.name)}</span>
                        <span class="dialog-playlist-count">${pluralTracks((pl.tracks || []).length)}</span>
                    </div>
                `;
                item.addEventListener('click', () => {
                    addTrackToPlaylist(pl.id, track);
                    closeAddToPlaylistModal();
                });
                listContainer.appendChild(item);
            });
        }
    }

    if (modal) {
        modal.hidden = false;
        modal.style.display = 'flex';
    }
}

function closeAddToPlaylistModal() {
    const modal = document.getElementById('modal-add-to-playlist');
    if (modal) {
        modal.hidden = true;
        modal.style.display = 'none';
    }
    pendingAddToPlaylistTrack = null;
}

if (btnCreatePlaylist) {
    btnCreatePlaylist.addEventListener('click', () => {
        openCreatePlaylistModal();
    });
}

// Create playlist modal events
const btnCreatePlaylistClose = document.getElementById('btn-create-playlist-close');
const btnCreatePlaylistCancel = document.getElementById('btn-create-playlist-cancel');
const btnCreatePlaylistConfirm = document.getElementById('btn-create-playlist-confirm');
const modalCreatePlaylistEl = document.getElementById('modal-create-playlist');
const btnUploadPlaylistCover = document.getElementById('btn-upload-playlist-cover');
const playlistCoverFile = document.getElementById('playlist-cover-file');
const playlistCoverUrlInput = document.getElementById('playlist-cover-url-input');

if (btnCreatePlaylistClose) btnCreatePlaylistClose.addEventListener('click', closeCreatePlaylistModal);
if (btnCreatePlaylistCancel) btnCreatePlaylistCancel.addEventListener('click', closeCreatePlaylistModal);
if (modalCreatePlaylistEl) {
    modalCreatePlaylistEl.addEventListener('click', (e) => {
        if (e.target === modalCreatePlaylistEl) closeCreatePlaylistModal();
    });
}

if (btnUploadPlaylistCover && playlistCoverFile) {
    btnUploadPlaylistCover.addEventListener('click', () => {
        playlistCoverFile.click();
    });
    playlistCoverFile.addEventListener('change', () => {
        const file = playlistCoverFile.files && playlistCoverFile.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (e) => {
            const result = e.target?.result;
            if (result) setPlaylistCoverPreview(result, false);
        };
        reader.readAsDataURL(file);
    });
}

if (playlistCoverUrlInput) {
    playlistCoverUrlInput.addEventListener('input', () => {
        const url = playlistCoverUrlInput.value.trim();
        if (url) setPlaylistCoverPreview(url, false);
    });
}

document.querySelectorAll('.preset-cover').forEach(btn => {
    btn.addEventListener('click', () => {
        const bg = btn.dataset.bg;
        if (bg) setPlaylistCoverPreview(bg, true);
    });
});

if (btnCreatePlaylistConfirm) {
    btnCreatePlaylistConfirm.addEventListener('click', () => {
        const titleInput = document.getElementById('new-playlist-title');
        const descInput = document.getElementById('new-playlist-desc');
        const name = (titleInput?.value || '').trim();
        if (!name) {
            showToast('Enter a playlist name');
            if (titleInput) titleInput.focus();
            return;
        }
        const desc = (descInput?.value || '').trim();
        const pl = createPlaylist(name, currentPlaylistCoverData, desc);
        if (pl && pendingPlaylistTrack) {
            addTrackToPlaylist(pl.id, pendingPlaylistTrack);
        }
        closeCreatePlaylistModal();
    });
}

// Add to playlist modal events
const btnAddPlaylistClose = document.getElementById('btn-add-playlist-close');
const btnAddPlaylistCancel = document.getElementById('btn-add-playlist-cancel');
const btnAddPlaylistCreateNew = document.getElementById('btn-add-playlist-create-new');
const modalAddToPlaylistEl = document.getElementById('modal-add-to-playlist');

if (btnAddPlaylistClose) btnAddPlaylistClose.addEventListener('click', closeAddToPlaylistModal);
if (btnAddPlaylistCancel) btnAddPlaylistCancel.addEventListener('click', closeAddToPlaylistModal);
if (modalAddToPlaylistEl) {
    modalAddToPlaylistEl.addEventListener('click', (e) => {
        if (e.target === modalAddToPlaylistEl) closeAddToPlaylistModal();
    });
}
if (btnAddPlaylistCreateNew) {
    btnAddPlaylistCreateNew.addEventListener('click', () => {
        const track = pendingAddToPlaylistTrack;
        closeAddToPlaylistModal();
        openCreatePlaylistModal(track);
    });
}

loadPlaylists();

btnLike.addEventListener('click', () => {
    if (state.currentTrack) toggleFavorite(state.currentTrack);
});

// FIX: btn-hero-bookmark now toggles favorite for current track
btnHeroBookmark.addEventListener('click', () => {
    const track = state.currentTrack || (state.queue && state.queue.length > 0 ? state.queue[0] : null);
    if (track) {
        toggleFavorite(track);
    } else {
        showToast('No active track');
    }
});

btnMute.addEventListener('click', () => {
    state.isMuted = !state.isMuted;
    audio.muted = state.isMuted;
    btnMute.classList.toggle('active', state.isMuted);
    volFill.style.width = state.isMuted ? '0%' : `${volumeBar.value}%`;
});

// FIX: btn-devices - was missing entirely, now toggles Discord RPC
btnDevices.addEventListener('click', () => { connectDiscord(true); });

// FIX: np-artwork-trigger - was missing entirely, now opens fullscreen modal
npArtworkTrigger.addEventListener('click', () => {
    openNowPlayingModal();
});

// Audio progress events
audio.addEventListener('timeupdate', () => {
    updateNowPlayingLyric();
    if (!isNaN(audio.duration) && audio.duration > 0) {
        const pct = (audio.currentTime / audio.duration) * 100;
        seekFill.style.width = `${pct}%`;
        seekBar.value = Math.floor((audio.currentTime / audio.duration) * 1000);
        timeCurrent.textContent = fmt(audio.currentTime);
        const rem = Math.max(0, audio.duration - audio.currentTime);
        timeRemaining.textContent = `-${fmt(rem)}`;

        const modalSeekFill = document.getElementById('modal-seek-fill');
        const modalSeekBar = document.getElementById('modal-seek-bar');
        const modalTimeCurrent = document.getElementById('modal-time-current');
        const modalTimeRemaining = document.getElementById('modal-time-remaining');

        if (modalSeekFill) modalSeekFill.style.width = `${pct}%`;
        if (modalSeekBar) modalSeekBar.value = Math.floor((audio.currentTime / audio.duration) * 1000);
        if (modalTimeCurrent) modalTimeCurrent.textContent = fmt(audio.currentTime);
        if (modalTimeRemaining) modalTimeRemaining.textContent = `-${fmt(rem)}`;

        syncLyricsToTime(audio.currentTime);
        if (typeof syncModalLyricsToTime === 'function') {
            syncModalLyricsToTime(audio.currentTime);
        }
    }
});

audio.addEventListener('ended', () => {
    if (state.currentTrack) recordTrackPlay(state.currentTrack);
    if (state.sleepEndTrack) {
        cancelSleepTimer();
        audio.pause();
        setPlayState(false);
        showToast('Sleep timer: track finished, playback stopped');
        return;
    }
    if (state.repeatMode === 2) {
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return;
    }
    if (state.isShuffled) {
        const rand = Math.floor(Math.random() * state.queue.length);
        playTrack(rand);
        return;
    }
    if (state.currentIndex + 1 < state.queue.length) {
        playTrack(state.currentIndex + 1);
    } else if (state.repeatMode === 1 && state.queue.length > 0) {
        playTrack(0);
    } else {
        setPlayState(false);
    }
});

// ─── Volume: dock + fullscreen player stay in sync ───
const modalVolumeBar = document.getElementById('modal-volume-bar');
const modalVolFill = document.getElementById('modal-vol-fill');
const modalBtnMute = document.getElementById('modal-btn-mute');

function applyVolume(val) {
    const value = Math.max(0, Math.min(100, Number(val) || 0));
    audio.volume = value / 100;
    audio.muted = value === 0;
    volFill.style.width = value + '%';
    if (modalVolFill) modalVolFill.style.width = value + '%';
    // Setting .value programmatically does not fire 'input', so mirroring is safe.
    if (volumeBar) volumeBar.value = value;
    if (modalVolumeBar) modalVolumeBar.value = value;
    if (btnMute) btnMute.classList.toggle('active', value === 0);
    if (modalBtnMute) modalBtnMute.classList.toggle('active', value === 0);
}

if (modalVolumeBar) {
    modalVolumeBar.addEventListener('input', (e) => applyVolume(e.target.value));
    const initial = Number(volumeBar.value) || 80;
    modalVolumeBar.value = initial;
    if (modalVolFill) modalVolFill.style.width = initial + '%';
}
if (modalBtnMute) {
    modalBtnMute.addEventListener('click', () => {
        const next = audio.volume > 0 ? 0 : (Number(volumeBar.value) || 80);
        applyVolume(next);
        if (volumeBar) volumeBar.value = next;
    });
}

seekBar.addEventListener('input', (e) => {
    if (!isNaN(audio.duration) && audio.duration > 0) {
        const targetSec = (Number(e.target.value) / 1000) * audio.duration;
        audio.currentTime = targetSec;
        seekFill.style.width = `${(Number(e.target.value) / 1000) * 100}%`;
    }
});

volumeBar.addEventListener('input', (e) => {
    applyVolume(e.target.value);
});

// --- Global Keyboard Shortcuts & Media Session ---
function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
        navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title || 'Unknown Title',
            artist: track.artist || 'Unknown Artist',
            album: track.album || 'SoundCloud Release',
            artwork: [
                { src: coverUrl(track), sizes: '512x512', type: 'image/jpeg' }
            ]
        });
    } catch {}
}

function initMediaSessionHandlers() {
    if (!('mediaSession' in navigator)) return;
    try {
        navigator.mediaSession.setActionHandler('play', () => {
            audio.play().then(() => setPlayState(true)).catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
            audio.pause();
            setPlayState(false);
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
            btnPrev.click();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
            btnNext.click();
        });
        navigator.mediaSession.setActionHandler('seekforward', (details) => {
            const skipTime = (details && details.seekOffset) || 5;
            if (!isNaN(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + skipTime);
        });
        navigator.mediaSession.setActionHandler('seekbackward', (details) => {
            const skipTime = (details && details.seekOffset) || 5;
            audio.currentTime = Math.max(0, audio.currentTime - skipTime);
        });
        navigator.mediaSession.setActionHandler('seekto', (details) => {
            if (details && details.seekTime !== undefined && !isNaN(details.seekTime)) {
                audio.currentTime = details.seekTime;
            }
        });
    } catch {}
}
initMediaSessionHandlers();

window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault();
        searchInput.focus();
        return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if (e.code === 'Space') {
        e.preventDefault();
        btnPlay.click();
    } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey || e.ctrlKey) {
            btnNext.click();
        } else {
            if (!isNaN(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
            showToast('+5 s');
        }
    } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey || e.ctrlKey) {
            btnPrev.click();
        } else {
            audio.currentTime = Math.max(0, audio.currentTime - 5);
            showToast('-5 s');
        }
    } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        const cur = Number(volumeBar.value);
        const nextVal = Math.min(100, cur + 5);
        volumeBar.value = nextVal;
        audio.volume = nextVal / 100;
        volFill.style.width = `${nextVal}%`;
        showToast(`Volume ${nextVal}%`);
    } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        const cur = Number(volumeBar.value);
        const nextVal = Math.max(0, cur - 5);
        volumeBar.value = nextVal;
        audio.volume = nextVal / 100;
        volFill.style.width = `${nextVal}%`;
        showToast(`Volume ${nextVal}%`);
    } else if (e.code === 'KeyN') {
        btnNext.click();
    } else if (e.code === 'KeyP') {
        btnPrev.click();
    } else if (e.code === 'KeyM') {
        btnMute.click();
    } else if (e.code === 'KeyR') {
        btnLoop.click();
    } else if (e.code === 'KeyS') {
        btnShuffle.click();
    } else if (e.code === 'KeyL' || e.code === 'KeyF') {
        if (state.currentTrack) toggleFavorite(state.currentTrack);
    } else if (e.code === 'Escape') {
        const nowPlayingModal = document.getElementById('now-playing-modal');
        if (nowPlayingModal && nowPlayingModal.classList.contains('open')) {
            const btnModalClose = document.getElementById('btn-modal-close');
            if (btnModalClose) btnModalClose.click();
        }
        const trackContextMenu = document.getElementById('track-context-menu');
        if (trackContextMenu) {
            trackContextMenu.hidden = true;
            trackContextMenu.classList.add('is-hidden');
            trackContextMenu.style.display = 'none';
        }
        if (typeof closeSleepMenu === 'function') closeSleepMenu();
        if (typeof closeLyrics === 'function') closeLyrics();
        if (typeof closeSettings === 'function') closeSettings();
    }
});

// --- Real Audio Spectrum & Track Waveform ---
let audioCtx = null;
let beatEnergy = 0;
let avgBass = 0.15;
let beatHold = 0;
let lastBeatAt = 0;
let bassHistory = [];
let prevPlaying = false;
let waveMode = false;
let analyserNode = null;
let freqDataArray = null;
const visualizerBarsCount = 24;
const visualizerSmoothingBars = new Float32Array(visualizerBarsCount);
const trackWaveformCache = new Map();

async function loadTrackWaveform(track) {
    if (!track) return;
    const cacheKey = track.id || track.title;
    if (trackWaveformCache.has(cacheKey)) return;

    // Dynamic acoustic profile synthesized from track metadata fingerprint
    let hash = 0;
    const str = `${track.title || ''}:${track.artist || ''}:${track.id || 0}`;
    for (let i = 0; i < str.length; i++) hash = ((hash << 5) - hash) + str.charCodeAt(i) | 0;
    const bpm = 95 + Math.abs(hash % 60);
    const samplesCount = 1200;
    const procedural = new Float32Array(samplesCount);
    for (let s = 0; s < samplesCount; s++) {
        const t = s / samplesCount;
        const envelope = 0.35 + 0.40 * Math.sin(t * Math.PI * 3.2) + 0.20 * Math.cos(t * Math.PI * 8.5);
        procedural[s] = Math.min(1, Math.max(0.15, envelope + 0.12 * Math.sin(s * 0.25)));
    }
    trackWaveformCache.set(cacheKey, { bpm, samples: procedural, isReal: false });
}

let audioGraphReady = false;

function setupWebAudio() {
    if (audio) {
        audio.muted = false;
        if (audio.volume < 0.1) audio.volume = 0.8;
    }
    if (audioGraphReady) {
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        return;
    }
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
        const source = audioCtx.createMediaElementSource(audio);
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 1024;
        analyserNode.smoothingTimeConstant = 0.72;
        freqDataArray = new Uint8Array(analyserNode.frequencyBinCount);
        source.connect(analyserNode);
        analyserNode.connect(audioCtx.destination);
        audioGraphReady = true;
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (err) {
        // If the graph cannot be built the element still plays by itself.
        console.warn('Web Audio graph unavailable:', err);
        audioCtx = null;
        analyserNode = null;
        audioGraphReady = false;
    }
}

// User interaction unlocks AudioContext
window.addEventListener('click', () => {
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
}, { once: false });

function drawVisualizer() {
    if (!canvas || !ctx) return;
    const modalEl = document.getElementById('now-playing-modal');
    const modalOpen = !!(modalEl && modalEl.classList.contains('open'));
    if (!state.isPlaying && !modalOpen) {
        // Idle: repaint occasionally instead of 60 times per second.
        visualizerRAF = setTimeout(drawVisualizer, 500);
        return;
    }
    visualizerRAF = requestAnimationFrame(drawVisualizer);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const bars = visualizerBarsCount;
    const barWidth = 3;
    const gap = (canvas.width - bars * barWidth) / (bars - 1);

    let hasRealAudioData = false;
    if (analyserNode && state.isPlaying) {
        try {
            analyserNode.getByteFrequencyData(freqDataArray);
            let sum = 0;
            for (let j = 0; j < freqDataArray.length; j++) sum += freqDataArray[j];
            if (sum > 0) hasRealAudioData = true;
        } catch {}
    }

    let trackData = null;
    if (state.currentTrack) {
        const cacheKey = state.currentTrack.id || state.currentTrack.title;
        trackData = trackWaveformCache.get(cacheKey);
        if (!trackData) loadTrackWaveform(state.currentTrack);
    }

    const curTime = audio.currentTime || 0;
    const duration = (audio.duration && !isNaN(audio.duration) && audio.duration > 0) ? audio.duration : 180;
    const progress = Math.min(1, Math.max(0, curTime / duration));
    const bpm = trackData ? trackData.bpm : 124;
    const beatSec = 60 / bpm;
    const beatFraction = (curTime % beatSec) / beatSec;
    const beatPulse = Math.pow(Math.sin(beatFraction * Math.PI), 2.2);

    let bassEnergy = 0;
    if (state.isPlaying) {
        if (hasRealAudioData) {
            let bSum = 0;
            const bCount = Math.min(6, freqDataArray.length);
            for (let b = 0; b < bCount; b++) bSum += freqDataArray[b] || 0;
            bassEnergy = bSum / (bCount * 255);
        } else {
            bassEnergy = 0.25 + beatPulse * 0.55;
        }
    }

    const nowPlayingModal = document.getElementById('now-playing-modal');
    if (nowPlayingModal && nowPlayingModal.classList.contains('open')) {
        if (state.isPlaying) {
            let beat = 0;
            if (hasRealAudioData) {
                // Transient detection over a rolling window: a kick is a low-end
                // spike well above the recent mean, not a fixed timer.
                if (!prevPlaying) bassHistory = [];
                bassHistory.push(bassEnergy);
                if (bassHistory.length > 70) bassHistory.shift();
                const sum = bassHistory.reduce((a, b) => a + b, 0);
                const mean = sum / Math.max(1, bassHistory.length);
                let variance = 0;
                for (const v of bassHistory) variance += (v - mean) * (v - mean);
                const std = Math.sqrt(variance / Math.max(1, bassHistory.length));
                const nowMs = performance.now();
                if (bassEnergy > mean + Math.max(0.015, std * 1.1) && nowMs - lastBeatAt > 200) {
                    beatEnergy = 1;
                    lastBeatAt = nowMs;
                }
                beatEnergy *= 0.92;
                beat = beatEnergy;
            } else {
                beat = Math.pow(Math.sin(beatFraction * Math.PI), 2);
            }
            prevPlaying = state.isPlaying;
            const beatScale = 1 + beat * 0.06;
            const blobOpacity = 0.17 + beat * 0.10;
            document.documentElement.style.setProperty('--ambient-beat-scale', beatScale.toFixed(3));
            document.documentElement.style.setProperty('--ambient-blob-opacity', blobOpacity.toFixed(3));
        } else {
            document.documentElement.style.setProperty('--ambient-beat-scale', '1');
            document.documentElement.style.setProperty('--ambient-blob-opacity', '0.17');
        }
    }

    for (let i = 0; i < bars; i++) {
        let targetHeight = 2;

        if (state.isPlaying) {
            if (hasRealAudioData) {
                const binIndex = Math.min(Math.floor(Math.pow(i / (bars - 1), 1.25) * 44), freqDataArray.length - 1);
                const rawVal = freqDataArray[binIndex] || 0;
                const norm = Math.min(1, Math.max(0, rawVal / 235));
                targetHeight = Math.max(3, norm * (canvas.height - 4));
            } else if (trackData && trackData.samples) {
                const sLen = trackData.samples.length;
                const baseIdx = Math.floor(progress * (sLen - 30));
                const sampleVal = trackData.samples[Math.min(sLen - 1, baseIdx + i)] || 0.4;
                let bandEnergy = 0;
                if (i <= 6) {
                    bandEnergy = sampleVal * (0.45 + beatPulse * 0.85);
                } else if (i <= 15) {
                    const midWave = Math.sin(curTime * 5.2 + i * 0.6) * 0.3 + 0.7;
                    bandEnergy = sampleVal * midWave * (0.6 + beatPulse * 0.4);
                } else {
                    const trebleWave = Math.cos(curTime * 11.0 + i * 1.2) * 0.35 + 0.65;
                    bandEnergy = sampleVal * trebleWave * 0.75;
                }
                const norm = Math.min(1, Math.max(0.06, bandEnergy));
                targetHeight = Math.max(3, norm * (canvas.height - 4));
            } else {
                const timeFactor = curTime * 4.2;
                const wave = (Math.sin(timeFactor + i * 0.44) + Math.cos(timeFactor * 0.72 + i * 0.31) + 2) / 4;
                targetHeight = Math.max(3, wave * (canvas.height - 4));
            }
        }

        const current = visualizerSmoothingBars[i] || 2;
        if (targetHeight > current) {
            visualizerSmoothingBars[i] = current + (targetHeight - current) * 0.48;
        } else {
            visualizerSmoothingBars[i] = current - (current - targetHeight) * 0.18;
        }

        const height = Math.max(2, visualizerSmoothingBars[i]);
        const x = i * (barWidth + gap);
        const y = canvas.height - height;

        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, height, [1.5, 1.5, 0, 0]);
        ctx.fill();
    }
}

visualizerRAF = requestAnimationFrame(drawVisualizer);

// Cleanup visualizer on page unload
window.addEventListener('beforeunload', () => {
    if (visualizerRAF) cancelAnimationFrame(visualizerRAF);
});

// --- Modal, Lyrics & Auxiliary Wiring ---
const nowPlayingModal = document.getElementById('now-playing-modal');
const modalBackdropArt = document.getElementById('modal-backdrop-art');
const modalArt = document.getElementById('modal-art');
const modalTitle = document.getElementById('modal-title');
const modalArtist = document.getElementById('modal-artist');
const modalSeekBar = document.getElementById('modal-seek-bar');
const modalSeekFill = document.getElementById('modal-seek-fill');
const modalTimeCurrent = document.getElementById('modal-time-current');
const modalTimeRemaining = document.getElementById('modal-time-remaining');
const modalBtnNext = document.getElementById('modal-btn-next');
const modalBtnPrev = document.getElementById('modal-btn-prev');
const modalBtnShuffle = document.getElementById('modal-btn-shuffle');
const modalBtnLoop = document.getElementById('modal-btn-loop');
const modalBtnLike = document.getElementById('modal-btn-like');
const btnModalClose = document.getElementById('btn-modal-close');
const btnModalLyricsToggle = document.getElementById('btn-modal-lyrics-toggle');
const modalLyricsPane = document.getElementById('modal-lyrics-pane');
const modalLyricsContainer = document.getElementById('modal-lyrics-container');
const btnExpandNowPlaying = document.getElementById('btn-expand-now-playing');

// Dynamic artwork color extraction for matte ambient orbs
function extractArtworkColors(artworkUrl) {
    const neutral = ['#3b3b45', '#2f3038', '#44434f'];
    if (!artworkUrl || artworkUrl.startsWith('data:image/svg')) {
        setAmbientColors(neutral[0], neutral[1], neutral[2]);
        return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let src = artworkUrl;
    if (!src.startsWith('http://127.0.0.1:48291/image') && (src.startsWith('http://') || src.startsWith('https://'))) {
        src = 'http://127.0.0.1:48291/image?url=' + encodeURIComponent(artworkUrl);
    }
    img.onload = () => {
        try {
            const sample = document.createElement('canvas');
            sample.width = 16;
            sample.height = 16;
            const sCtx = sample.getContext('2d');
            sCtx.drawImage(img, 0, 0, 16, 16);
            const data = sCtx.getImageData(0, 0, 16, 16).data;

            // Average by hue bucket so the aura follows the sleeve instead of the
            // single most saturated pixel (which produced random neon colours).
            const buckets = new Map();
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                if (a < 160) continue;
                const max = Math.max(r, g, b), min = Math.min(r, g, b);
                const sat = max === 0 ? 0 : (max - min) / max;
                const lum = (r * 299 + g * 587 + b * 114) / 1000;
                if (lum < 24 || lum > 236 || sat < 0.1) continue;
                let hue = 0;
                if (max !== min) {
                    if (max === r) hue = ((g - b) / (max - min) + 6) % 6;
                    else if (max === g) hue = (b - r) / (max - min) + 2;
                    else hue = (r - g) / (max - min) + 4;
                }
                const key = Math.round(hue);
                const cur = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
                cur.r += r; cur.g += g; cur.b += b; cur.n += 1;
                buckets.set(key, cur);
            }

            const ranked = [...buckets.values()].sort((x, y) => y.n - x.n).slice(0, 3);
            if (!ranked.length) {
                setAmbientColors(neutral[0], neutral[1], neutral[2]);
                return;
            }
            // Normalise each colour to a target brightness so dark sleeves still
            // produce a visible (but matte) tint instead of near-black.
            const toCss = (c, target) => {
                const r = c.r / c.n;
                const g = c.g / c.n;
                const b = c.b / c.n;
                const max = Math.max(r, g, b, 1);
                const k = target / max;
                return 'rgb(' + Math.min(255, Math.round(r * k)) + ',' + Math.min(255, Math.round(g * k)) + ',' + Math.min(255, Math.round(b * k)) + ')';
            };
            const c1 = toCss(ranked[0], 168);
            const c2 = ranked[1] ? toCss(ranked[1], 132) : c1;
            const c3 = ranked[2] ? toCss(ranked[2], 104) : c2;
            setAmbientColors(c1, c2, c3);
        } catch {
            setAmbientColors(neutral[0], neutral[1], neutral[2]);
        }
    };
    img.onerror = () => setAmbientColors(neutral[0], neutral[1], neutral[2]);
    img.src = src;
}

function setAmbientColors(c1, c2, c3) {
    document.documentElement.style.setProperty('--ambient-glow-1', c1);
    document.documentElement.style.setProperty('--ambient-glow-2', c2);
    document.documentElement.style.setProperty('--ambient-glow-3', c3);
}

// Modal lyrics split mode
let isModalLyricsActive = false;
let modalLyricsList = [];
let modalActiveLyricIdx = -1;

function toggleModalLyrics(forceState) {
    if (typeof forceState === 'boolean') {
        isModalLyricsActive = forceState;
    } else {
        isModalLyricsActive = !isModalLyricsActive;
    }

    if (nowPlayingModal) {
        nowPlayingModal.classList.toggle('lyrics-active', isModalLyricsActive);
    }
    if (btnModalLyricsToggle) {
        btnModalLyricsToggle.classList.toggle('active', isModalLyricsActive);
    }
    if (modalLyricsPane) {
        modalLyricsPane.hidden = !isModalLyricsActive;
        modalLyricsPane.style.display = isModalLyricsActive ? 'flex' : 'none';
    }

    if (isModalLyricsActive) {
        loadModalLyricsForTrack(state.currentTrack);
    }
}

if (btnModalLyricsToggle) {
    btnModalLyricsToggle.addEventListener('click', () => {
        toggleModalLyrics();
    });
}

async function loadModalLyricsForTrack(track) {
    if (!track) track = state.currentTrack;
    if (!track) {
        if (modalLyricsContainer) {
            modalLyricsContainer.innerHTML = '<div class="modal-lyrics-empty">No active track</div>';
        }
        return;
    }

    if (modalLyricsContainer) {
        modalLyricsContainer.innerHTML = '<div class="modal-lyrics-empty">Loading lyrics...</div>';
    }
    renderLyricsStatus('loading');
    modalLyricsList = [];
    modalActiveLyricIdx = -1;

    let cached = lyricCache.get(track.id);
    if (!cached) {
        await prefetchLyrics(track);
        cached = lyricCache.get(track.id) || { items: [], kind: 'missing' };
    }

    const duration = (track.duration_ms || 0) / 1000 || 180;
    modalLyricsList = cached.items && cached.items.length ? cached.items : [];
    if (!modalLyricsList.length && cached.plain) {
        modalLyricsList = autosyncLyrics(parsePlainLyrics(cached.plain), duration);
    }
    renderModalLyrics();
    renderLyricsStatus(modalLyricsList.length ? (cached.kind || 'estimated') : 'missing');
}

function renderModalLyrics() {
    if (!modalLyricsContainer) return;
    modalLyricsContainer.innerHTML = '';
    if (!modalLyricsList || modalLyricsList.length === 0) {
        modalLyricsContainer.innerHTML = '<div class="modal-lyrics-empty">Lyrics not found</div>';
        return;
    }

    const plainMode = modalLyricsList.length > 0 && modalLyricsList[0].time == null;
    modalLyricsList.forEach((item, idx) => {
        const line = document.createElement('div');
        line.className = 'modal-lyrics-line' + (plainMode ? ' plain' : '');
        line.dataset.index = idx;
        line.textContent = item.text;
        if (item.time != null) line.addEventListener('click', () => {
            audio.currentTime = item.time;
            if (!state.isPlaying) {
                audio.play().then(() => setPlayState(true)).catch(() => {});
            }
        });
        item.modalEl = line;
        modalLyricsContainer.appendChild(line);
    });

    syncModalLyricsToTime(audio.currentTime || 0);
}

function syncModalLyricsToTime(curTime) {
    if (!isModalLyricsActive || !modalLyricsList || modalLyricsList.length === 0) return;
    let nextActive = -1;
    for (let i = 0; i < modalLyricsList.length; i++) {
        if (modalLyricsList[i].time == null) continue;
        if (modalLyricsList[i].time + lyricOffsetForCurrent() <= curTime) {
            nextActive = i;
        } else {
            break;
        }
    }

    if (nextActive !== modalActiveLyricIdx && nextActive >= 0) {
        if (modalActiveLyricIdx >= 0 && modalLyricsList[modalActiveLyricIdx]?.modalEl) {
            modalLyricsList[modalActiveLyricIdx].modalEl.classList.remove('active');
        }
        modalActiveLyricIdx = nextActive;
        const targetEl = modalLyricsList[modalActiveLyricIdx]?.modalEl;
        if (targetEl) {
            targetEl.classList.add('active');
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }
}

function openNowPlayingModal() {
    if (!nowPlayingModal) return;
    nowPlayingModal.hidden = false;
    nowPlayingModal.style.display = 'flex';
    void nowPlayingModal.offsetWidth;
    nowPlayingModal.classList.add('open');
    nowPlayingModal.setAttribute('aria-hidden', 'false');
    if (state.currentTrack) {
        extractArtworkColors(state.currentTrack.artwork);
        if (isModalLyricsActive) loadModalLyricsForTrack(state.currentTrack);
    }
}

function closeNowPlayingModal() {
    if (!nowPlayingModal) return;
    nowPlayingModal.classList.remove('open');
    nowPlayingModal.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
        if (!nowPlayingModal.classList.contains('open')) {
            nowPlayingModal.hidden = true;
            nowPlayingModal.style.display = 'none';
        }
    }, 260);
}

if (dockLeftTrigger) {
    dockLeftTrigger.addEventListener('click', (e) => {
        if (e.target.closest('#btn-like')) return;
        openNowPlayingModal();
    });
}
if (btnExpandNowPlaying) {
    btnExpandNowPlaying.addEventListener('click', () => {
        openNowPlayingModal();
    });
}
if (btnModalClose) {
    btnModalClose.addEventListener('click', () => {
        closeNowPlayingModal();
    });
}
if (nowPlayingModal) {
    nowPlayingModal.addEventListener('click', (e) => {
        if (e.target === nowPlayingModal || e.target.id === 'ambient-backdrop-stage' || e.target.classList.contains('ambient-blur-overlay')) {
            closeNowPlayingModal();
        }
    });
}

if (modalBtnPlay) modalBtnPlay.addEventListener('click', () => btnPlay.click());
if (modalBtnNext) modalBtnNext.addEventListener('click', () => btnNext.click());
if (modalBtnPrev) modalBtnPrev.addEventListener('click', () => btnPrev.click());
if (modalBtnShuffle) modalBtnShuffle.addEventListener('click', () => btnShuffle.click());
if (modalBtnLoop) modalBtnLoop.addEventListener('click', () => btnLoop.click());
if (modalBtnLike) modalBtnLike.addEventListener('click', () => btnLike.click());

if (modalSeekBar) {
    modalSeekBar.addEventListener('input', (e) => {
        seekBar.value = e.target.value;
        seekBar.dispatchEvent(new Event('input'));
    });
}

// --- Synchronized LRC Lyrics Engine ---
const btnLyricsToggle = document.getElementById('btn-lyrics-toggle');
const lyricsView = document.getElementById('lyrics-view');
const btnLyricsClose = document.getElementById('btn-lyrics-close');
const lyricsContainer = document.getElementById('lyrics-container');

state.lyrics = [];
let activeLyricIdx = -1;

/// Plain text has no timings. Spread the lines over the track length
/// proportionally to their length so the highlight actually moves.
function autosyncLyrics(items, durationSec) {
    if (!items || !items.length) return [];
    if (items[0].time != null) return items;
    const duration = Math.max(20, Number(durationSec) || 180);
    const weights = items.map((item) => Math.max(6, (item.text || '').length));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const usable = Math.max(6, duration - 3);
    let cursor = 0.7;
    return items.map((item, idx) => {
        const at = cursor;
        cursor += (weights[idx] / total) * usable;
        return { time: at, text: item.text, estimated: true };
    });
}

function parsePlainLyrics(rawText) {
    if (!rawText) return [];
    return rawText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((text) => ({ time: null, text }));
}

function parseLRC(lrcText) {
    if (!lrcText) return [];
    const lines = lrcText.split('\n');
    const parsed = [];
    const timeRegex = /\[(\d{2}):(\d{2})(?:\.(\d{2,3}))?\]/g;

    lines.forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) return;
        let match;
        const times = [];
        timeRegex.lastIndex = 0;
        while ((match = timeRegex.exec(line)) !== null) {
            const min = parseInt(match[1], 10);
            const sec = parseInt(match[2], 10);
            const ms = match[3] ? (match[3].length === 2 ? parseInt(match[3], 10) * 10 : parseInt(match[3], 10)) : 0;
            times.push(min * 60 + sec + ms / 1000);
        }
        const text = line.replace(/\[\d{2}:\d{2}(?:\.\d{2,3})?\]/g, '').trim();
        if (text) {
            times.forEach(t => parsed.push({ time: t, text }));
        }
    });

    parsed.sort((a, b) => a.time - b.time);
    return parsed;
}

async function loadLyricsForCurrentTrack() {
    const track = state.currentTrack || (state.queue && state.queue.length > 0 ? state.queue[0] : null);
    const lyricsArt = document.getElementById('lyrics-art');
    const lyricsTrackTitle = document.getElementById('lyrics-track-title');
    const lyricsTrackArtist = document.getElementById('lyrics-track-artist');

    if (!track) {
        if (lyricsContainer) {
            lyricsContainer.innerHTML = `
                <div class="lyrics-empty-state">
                    <div class="lyrics-empty-icon">
                        <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                    </div>
                    <h3 class="lyrics-empty-title">No active track</h3>
                    <p class="lyrics-empty-desc">Start playing any track to see synced lyrics.</p>
                </div>
            `;
        }
        return;
    }

    if (lyricsTrackTitle) lyricsTrackTitle.textContent = track.title || 'Track';
    if (lyricsTrackArtist) lyricsTrackArtist.textContent = track.artist || 'Unknown artist';
    if (lyricsArt && track.artwork) lyricsArt.src = track.artwork;

    activeLyricIdx = -1;
    if (lyricsContainer) {
        lyricsContainer.innerHTML = `
            <div style="padding: 48px 0; text-align: center; color: var(--color-muted); font-size: 13px;">
                Loading lyrics...
            </div>
        `;
    }

    let cached = lyricCache.get(track.id);
    if (!cached) {
        await prefetchLyrics(track);
        cached = lyricCache.get(track.id) || { items: [], kind: 'missing' };
    }
    const duration = (track.duration_ms || 0) / 1000 || 180;
    state.lyrics = cached.items && cached.items.length
        ? cached.items
        : autosyncLyrics(parsePlainLyrics(cached.plain), duration);
    renderLyricsList();
}

function renderLyricsList() {
    if (!lyricsContainer) return;
    lyricsContainer.innerHTML = '';
    if (!state.lyrics || state.lyrics.length === 0) {
        lyricsContainer.innerHTML = `
            <div class="lyrics-empty-state">
                <div class="lyrics-empty-icon">
                    <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                </div>
                <h3 class="lyrics-empty-title">Lyrics not found</h3>
                <p class="lyrics-empty-desc">No synced .lrc lyrics found for this track.</p>
            </div>
        `;
        return;
    }

    const plainMode = state.lyrics.length > 0 && state.lyrics[0].time == null;
    state.lyrics.forEach((item, idx) => {
        const div = document.createElement('div');
        div.className = 'lyrics-line' + (plainMode ? ' plain' : '');
        div.dataset.index = idx;
        div.dataset.time = item.time == null ? '' : item.time;
        div.textContent = item.text;
        if (item.time != null) div.addEventListener('click', () => {
            audio.currentTime = item.time;
            if (!state.isPlaying) {
                audio.play().then(() => setPlayState(true)).catch(() => {});
            }
        });
        item.el = div;
        lyricsContainer.appendChild(div);
    });
}

function syncLyricsToTime(curTime) {
    if (!lyricsView || lyricsView.hidden || !state.lyrics || state.lyrics.length === 0) return;
    let nextActive = -1;
    for (let i = 0; i < state.lyrics.length; i++) {
        if (state.lyrics[i].time == null) continue;
        if (state.lyrics[i].time + lyricOffsetForCurrent() <= curTime) {
            nextActive = i;
        } else {
            break;
        }
    }
    if (nextActive !== activeLyricIdx && nextActive >= 0) {
        if (activeLyricIdx >= 0 && state.lyrics[activeLyricIdx]?.el) {
            state.lyrics[activeLyricIdx].el.classList.remove('active');
        }
        activeLyricIdx = nextActive;
        const targetEl = state.lyrics[activeLyricIdx]?.el;
        if (targetEl) {
            targetEl.classList.add('active');
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }
}

function closeLyrics() {
    if (lyricsView) {
        lyricsView.hidden = true;
        lyricsView.classList.add('is-hidden');
        lyricsView.style.display = 'none';
    }
    if (btnLyricsToggle) btnLyricsToggle.classList.remove('active');
    toggleModalLyrics(false);
}

function openLyrics() {
    closeSleepMenu();
    const trackContextMenu = document.getElementById('track-context-menu');
    if (trackContextMenu) {
        trackContextMenu.hidden = true;
        trackContextMenu.classList.add('is-hidden');
        trackContextMenu.style.display = 'none';
    }
    if (nowPlayingModal) {
        nowPlayingModal.classList.add('open');
        nowPlayingModal.setAttribute('aria-hidden', 'false');
        if (state.currentTrack) {
            extractArtworkColors(state.currentTrack.artwork);
        }
        toggleModalLyrics(true);
    }
    if (btnLyricsToggle) btnLyricsToggle.classList.add('active');
}

if (btnLyricsToggle && lyricsView) {
    btnLyricsToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        if (lyricsView.hidden || lyricsView.style.display === 'none') {
            openLyrics();
        } else {
            closeLyrics();
        }
    });
}

if (btnLyricsClose) {
    btnLyricsClose.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeLyrics();
    });
}

if (lyricsView) {
    lyricsView.addEventListener('click', (e) => {
        if (e.target === lyricsView || !e.target.closest('.lyrics-card')) {
            closeLyrics();
        }
    });
}

// Sleep Timer System
const btnSleepTimer = document.getElementById('btn-sleep-timer');
const sleepMenu = document.getElementById('sleep-menu');
const sleepBadge = document.getElementById('sleep-badge');
let sleepTimerHandle = null;
let sleepIntervalHandle = null;
let sleepTargetTime = null;

function closeSleepMenu() {
    if (sleepMenu) {
        sleepMenu.hidden = true;
        sleepMenu.classList.add('is-hidden');
        sleepMenu.style.display = 'none';
    }
    if (btnSleepTimer) btnSleepTimer.classList.remove('active');
}

function openSleepMenu() {
    if (!sleepMenu) return;
    closeLyrics();
    const trackContextMenu = document.getElementById('track-context-menu');
    if (trackContextMenu) {
        trackContextMenu.hidden = true;
        trackContextMenu.classList.add('is-hidden');
        trackContextMenu.style.display = 'none';
    }
    sleepMenu.hidden = false;
    sleepMenu.classList.remove('is-hidden');
    sleepMenu.style.display = 'flex';
    if (btnSleepTimer) btnSleepTimer.classList.add('active');
}

function cancelSleepTimer() {
    if (sleepTimerHandle) clearTimeout(sleepTimerHandle);
    if (sleepIntervalHandle) clearInterval(sleepIntervalHandle);
    sleepTimerHandle = null;
    sleepIntervalHandle = null;
    sleepTargetTime = null;
    state.sleepEndTrack = false;
    if (sleepBadge) sleepBadge.hidden = true;
    closeSleepMenu();
}

if (btnSleepTimer && sleepMenu) {
    btnSleepTimer.addEventListener('click', (e) => {
        e.stopPropagation();
        if (sleepMenu.hidden || sleepMenu.style.display === 'none') {
            openSleepMenu();
        } else {
            closeSleepMenu();
        }
    });

    sleepMenu.querySelectorAll('.sleep-option').forEach(btn => {
        btn.addEventListener('click', () => {
            const mins = btn.dataset.mins;
            cancelSleepTimer();

            if (mins === '0') {
                showToast('Sleep timer off');
            } else if (mins === 'end-track') {
                state.sleepEndTrack = true;
                sleepBadge.hidden = false;
                sleepBadge.textContent = '1T';
                btnSleepTimer.classList.add('active');
                showToast('Stop after this track');
            } else {
                const m = parseInt(mins, 10);
                sleepBadge.hidden = false;
                sleepBadge.textContent = `${m}m`;
                btnSleepTimer.classList.add('active');
                showToast(`Sleep timer set for ${m} min`);
                sleepTargetTime = Date.now() + m * 60 * 1000;

                sleepIntervalHandle = setInterval(() => {
                    if (!sleepTargetTime) return;
                    const remainingMs = sleepTargetTime - Date.now();
                    if (remainingMs <= 0) {
                        clearInterval(sleepIntervalHandle);
                        return;
                    }
                    const remainingMins = Math.ceil(remainingMs / 60000);
                    sleepBadge.textContent = `${remainingMins}m`;
                }, 30000);

                sleepTimerHandle = setTimeout(() => {
                    const origVol = audio.volume;
                    const steps = 10;
                    let s = 0;
                    const fader = setInterval(() => {
                        s++;
                        audio.volume = Math.max(0, origVol * (1 - s / steps));
                        if (s >= steps) {
                            clearInterval(fader);
                            audio.pause();
                            audio.volume = origVol;
                            setPlayState(false);
                            cancelSleepTimer();
                            showToast('Sleep timer: playback stopped');
                        }
                    }, 150);
                }, m * 60 * 1000);
            }
            closeSleepMenu();
        });
    });
}

// Track Context Menu
const trackContextMenu = document.getElementById('track-context-menu');
let contextTrack = null;

document.addEventListener('click', (e) => {
    if (sleepMenu && !sleepMenu.contains(e.target) && e.target !== btnSleepTimer) {
        closeSleepMenu();
    }
    if (trackContextMenu && !trackContextMenu.contains(e.target)) {
        trackContextMenu.hidden = true;
        trackContextMenu.classList.add('is-hidden');
        trackContextMenu.style.display = 'none';
    }
});

if (trackContextMenu) {
    trackContextMenu.querySelectorAll('.context-item').forEach(item => {
        item.addEventListener('click', () => {
            const action = item.dataset.action;
            trackContextMenu.hidden = true;
            if (!contextTrack) return;

            if (action === 'play-next') {
                if (state.currentIndex >= 0 && state.currentIndex < state.queue.length - 1) {
                    state.queue.splice(state.currentIndex + 1, 0, contextTrack);
                } else {
                    state.queue.push(contextTrack);
                }
                renderQueuePanel();
                showToast(`"${contextTrack.title}" will play next`);
            } else if (action === 'add-queue') {
                state.queue.push(contextTrack);
                renderQueuePanel();
                showToast(`"${contextTrack.title}" added to queue`);
            } else if (action === 'favorite') {
                toggleFavorite(contextTrack);
            } else if (action === 'add-playlist') {
                openAddToPlaylistModal(contextTrack);
            } else if (action === 'find-similar') {
                loadSimilarTracks(contextTrack);
            } else if (action === 'copy-link') {
                navigator.clipboard?.writeText(contextTrack.title + ' - ' + contextTrack.artist);
                showToast('Copied to clipboard');
            }
        });
    });
}

// --- Theme Management System ---
const THEMES = {
    monolith: {
        accent: '#ffffff',
        accentDim: 'rgba(255, 255, 255, 0.08)',
        bg: '#0a0a0a',
        bgSurface: '#121214',
        blur: '32px'
    },
    midnight: {
        accent: '#6366f1',
        accentDim: 'rgba(99, 102, 241, 0.15)',
        bg: '#080a14',
        bgSurface: '#0e1124',
        blur: '32px'
    },
    cyberpunk: {
        accent: '#00ffcc',
        accentDim: 'rgba(0, 255, 204, 0.15)',
        bg: '#05070a',
        bgSurface: '#0c1018',
        blur: '32px'
    },
    emerald: {
        accent: '#10b981',
        accentDim: 'rgba(16, 185, 129, 0.15)',
        bg: '#060d09',
        bgSurface: '#0b1912',
        blur: '36px'
    },
    amethyst: {
        accent: '#c084fc',
        accentDim: 'rgba(192, 132, 252, 0.15)',
        bg: '#0d0814',
        bgSurface: '#181024',
        blur: '36px'
    }
};

function hexToRgba(hex, alpha = 0.15) {
    let c = (hex || '#ffffff').replace('#', '');
    if (c.length === 3) c = c.split('').map(x => x + x).join('');
    const num = parseInt(c, 16) || 0;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyTheme(themeKey, customData = null) {
    const root = document.documentElement;
    let theme = THEMES[themeKey];
    if (themeKey === 'custom' && customData) {
        theme = customData;
    } else if (!theme) {
        theme = THEMES.monolith;
        themeKey = 'monolith';
    }

    if (theme.accent) {
        root.style.setProperty('--color-accent', theme.accent);
        root.style.setProperty('--color-accent-ink', theme.accent);
        root.style.setProperty('--color-ring', theme.accent);
        root.style.setProperty('--color-accent-dim', theme.accentDim || hexToRgba(theme.accent, 0.15));
    }
    if (theme.bg) {
        root.style.setProperty('--color-paper', theme.bg);
        root.style.setProperty('--bg-app', theme.bg);
    }
    if (theme.bgSurface) {
        root.style.setProperty('--color-paper-elevated', theme.bgSurface);
    }
    if (theme.blur) {
        root.style.setProperty('--blur-glass', theme.blur);
    }

    try {
        localStorage.setItem('anix_theme_key', themeKey);
        if (customData) {
            localStorage.setItem('anix_custom_theme', JSON.stringify(customData));
        }
    } catch {}
}

// --- Settings Modal Logic ---
const settingsModal = document.getElementById('settings-modal');
const btnOpenSettings = document.getElementById('btn-open-settings');
const btnCloseSettings = document.getElementById('btn-settings-close');
const settingsProxyInput = document.getElementById('settings-proxy-input');
const btnSaveProxy = document.getElementById('btn-save-proxy');
const settingsAudioQuality = document.getElementById('settings-audio-quality');
const settingsThemeSelect = document.getElementById('settings-theme-select');
const customThemeBox = document.getElementById('custom-theme-box');
const themeCustomAccent = document.getElementById('theme-custom-accent');
const themeCustomAccentVal = document.getElementById('theme-custom-accent-val');
const themeCustomBg = document.getElementById('theme-custom-bg');
const themeCustomBgVal = document.getElementById('theme-custom-bg-val');
const themeCustomBlur = document.getElementById('theme-custom-blur');
const themeCustomBlurVal = document.getElementById('theme-custom-blur-val');
const settingsRpcToggle = document.getElementById('settings-rpc-toggle');

const btnImportSc = document.getElementById('btn-import-sc');
const inputSc = document.getElementById('settings-sc-input');
const statusSc = document.getElementById('sc-import-status');

function rpcConfig() {
    return {
        enabled: localStorage.getItem('anix_discord_rpc') !== 'false',
        artwork: localStorage.getItem('anix_rpc_artwork') !== 'false',
        progress: localStorage.getItem('anix_rpc_progress') !== 'false',
        line: localStorage.getItem('anix_rpc_line') || 'by {artist}',
    };
}

function setRpcStatus(text) {
    const el = document.getElementById('rpc-status');
    if (el) el.textContent = text;
}

let rpcConnected = false;

let bundledAppId = '';
let bundledAppName = '';
let bundledAppFetched = false;

async function ensureBundledApp() {
    if (bundledAppFetched) return bundledAppId;
    bundledAppFetched = true;
    try {
        const id = await invoke('discord_bundled_app');
        bundledAppId = id || '';
        if (bundledAppId) {
            try { bundledAppName = await invoke('discord_app_info', { app_id: bundledAppId }); } catch {}
        }
    } catch {
        bundledAppId = '';
    }
    return bundledAppId;
}

async function connectDiscord(manual) {
    const cfg = rpcConfig();
    if (!cfg.enabled && !manual) return;
    const appId = (localStorage.getItem('anix_rpc_appid') || '').trim() || (await ensureBundledApp());
    if (!appId) {
        setRpcStatus('No app ID - add yours above');
        if (manual) showToast('Add your Discord Application ID first');
        return;
    }
    setRpcStatus('Connecting...');
    try {
        const res = await invoke('discord_connect', { client_id: appId });
        rpcConnected = !!(res && res.connected);
        setRpcStatus(rpcConnected ? 'Connected to Discord' : 'Discord not available');
        if (rpcConnected) {
            updateDiscordPresence(state.currentTrack);
            showToast('Discord Rich Presence connected');
        } else if (manual) {
            showToast('Discord not running');
        }
    } catch (err) {
        rpcConnected = false;
        setRpcStatus(String(err).includes('app ID') ? String(err) : 'Discord not running');
        if (manual) showToast(String(err).slice(0, 70));
    }
}

async function updateDiscordPresence(track) {
    const cfg = rpcConfig();
    if (!cfg.enabled || !rpcConnected || !track) return;
    try {
        await invoke('discord_update_presence', {
            title: track.title || 'Unknown track',
            artist: track.artist || 'Unknown artist',
            duration_sec: Math.floor((track.duration_ms || 0) / 1000),
            artwork_url: cfg.artwork ? (track.artwork_raw || '') : '',
            permalink: track.permalink_url || '',
            position_sec: Math.floor(audio.currentTime || 0),
            status_line: cfg.line,
            show_progress: cfg.progress,
        });
    } catch (err) {
        console.warn('[discord] presence update failed:', err);
    }
}

function openSettings() {
    if (!settingsModal) return;
    settingsModal.hidden = false;
    settingsModal.style.display = 'flex';
    settingsModal.classList.remove('is-hidden');
    settingsModal.classList.add('open');
    loadSettingsState();
}

function closeSettings() {
    if (!settingsModal) return;
    settingsModal.classList.remove('open');
    settingsModal.classList.add('is-hidden');
    settingsModal.hidden = true;
    settingsModal.style.display = 'none';
}

function loadSettingsState() {
    const savedProxy = localStorage.getItem('anix_custom_proxy') || '';
    if (settingsProxyInput) settingsProxyInput.value = savedProxy;

    const savedQuality = localStorage.getItem('anix_audio_quality') || 'lossless';
    if (settingsAudioQuality) settingsAudioQuality.value = savedQuality;

    const savedTheme = localStorage.getItem('anix_theme_key') || 'monolith';
    if (settingsThemeSelect) settingsThemeSelect.value = savedTheme;

    let customData = null;
    try {
        const stored = localStorage.getItem('anix_custom_theme');
        if (stored) customData = JSON.parse(stored);
    } catch {}

    if (customData) {
        if (themeCustomAccent) themeCustomAccent.value = customData.accent || '#6366f1';
        if (themeCustomAccentVal) themeCustomAccentVal.textContent = customData.accent || '#6366f1';
        if (themeCustomBg) themeCustomBg.value = customData.bg || '#0a0a0a';
        if (themeCustomBgVal) themeCustomBgVal.textContent = customData.bg || '#0a0a0a';
        if (themeCustomBlur) themeCustomBlur.value = parseInt(customData.blur || '32', 10);
        if (themeCustomBlurVal) themeCustomBlurVal.textContent = (customData.blur || '32px');
    }

    if (customThemeBox) {
        const isCustom = savedTheme === 'custom';
        customThemeBox.hidden = !isCustom;
        customThemeBox.style.display = isCustom ? 'block' : 'none';
    }

    applyTheme(savedTheme, customData);

    const savedRpc = localStorage.getItem('anix_discord_rpc');
    const isRpc = savedRpc === null ? true : savedRpc === 'true';
    if (settingsRpcToggle) settingsRpcToggle.checked = isRpc;
}

function initSettings() {
    if (btnOpenSettings) {
        btnOpenSettings.addEventListener('click', openSettings);
    }
    if (btnCloseSettings) {
        btnCloseSettings.addEventListener('click', closeSettings);
    }
    if (settingsModal) {
        settingsModal.addEventListener('click', (e) => {
            if (e.target === settingsModal) closeSettings();
        });
    }

    if (settingsThemeSelect) {
        settingsThemeSelect.addEventListener('change', () => {
            const val = settingsThemeSelect.value;
            const isCustom = val === 'custom';
            if (customThemeBox) {
                customThemeBox.hidden = !isCustom;
                customThemeBox.style.display = isCustom ? 'block' : 'none';
            }
            if (isCustom) {
                const customData = {
                    accent: themeCustomAccent?.value || '#6366f1',
                    bg: themeCustomBg?.value || '#0a0a0a',
                    blur: (themeCustomBlur?.value || '32') + 'px'
                };
                applyTheme('custom', customData);
            } else {
                applyTheme(val);
            }
            showToast(`Theme: ${settingsThemeSelect.options[settingsThemeSelect.selectedIndex].text}`);
        });
    }

    function updateCustomThemeFromInputs() {
        const accent = themeCustomAccent?.value || '#6366f1';
        const bg = themeCustomBg?.value || '#0a0a0a';
        const blur = (themeCustomBlur?.value || '32') + 'px';
        if (themeCustomAccentVal) themeCustomAccentVal.textContent = accent;
        if (themeCustomBgVal) themeCustomBgVal.textContent = bg;
        if (themeCustomBlurVal) themeCustomBlurVal.textContent = blur;
        applyTheme('custom', { accent, bg, blur });
    }

    if (themeCustomAccent) {
        themeCustomAccent.addEventListener('input', updateCustomThemeFromInputs);
    }
    if (themeCustomBg) {
        themeCustomBg.addEventListener('input', updateCustomThemeFromInputs);
    }
    if (themeCustomBlur) {
        themeCustomBlur.addEventListener('input', updateCustomThemeFromInputs);
    }

    if (settingsRpcToggle) {
        settingsRpcToggle.checked = rpcConfig().enabled;
        settingsRpcToggle.addEventListener('change', () => {
            localStorage.setItem('anix_discord_rpc', settingsRpcToggle.checked ? 'true' : 'false');
            showToast(settingsRpcToggle.checked ? 'Discord Rich Presence on' : 'Discord Rich Presence off');
            if (!settingsRpcToggle.checked) {
                try { invoke('discord_clear').catch(() => {}); } catch {}
                setRpcStatus('Disabled');
            } else {
                connectDiscord();
            }
        });
    }

    const rpcArtworkToggle = document.getElementById('settings-rpc-artwork');
    const rpcProgressToggle = document.getElementById('settings-rpc-progress');
    const rpcLineInput = document.getElementById('settings-rpc-line');
    const btnRpcConnect = document.getElementById('btn-rpc-connect');

    if (rpcArtworkToggle) {
        rpcArtworkToggle.checked = rpcConfig().artwork;
        rpcArtworkToggle.addEventListener('change', () => {
            localStorage.setItem('anix_rpc_artwork', rpcArtworkToggle.checked ? 'true' : 'false');
            updateDiscordPresence(state.currentTrack);
        });
    }
    if (rpcProgressToggle) {
        rpcProgressToggle.checked = rpcConfig().progress;
        rpcProgressToggle.addEventListener('change', () => {
            localStorage.setItem('anix_rpc_progress', rpcProgressToggle.checked ? 'true' : 'false');
            updateDiscordPresence(state.currentTrack);
        });
    }
    if (rpcLineInput) {
        rpcLineInput.value = rpcConfig().line;
        rpcLineInput.addEventListener('change', () => {
            localStorage.setItem('anix_rpc_line', rpcLineInput.value.trim() || 'by {artist}');
            updateDiscordPresence(state.currentTrack);
        });
    }
    if (btnRpcConnect) {
        btnRpcConnect.addEventListener('click', () => connectDiscord(true));
    }

    const rpcAppIdInput = document.getElementById('settings-rpc-appid');
    const rpcAppNameEl = document.getElementById('rpc-appname');
    const rpcCopyLink = document.getElementById('btn-rpc-copy-link');

    async function resolveAppName(id) {
        if (!rpcAppNameEl) return;
        if (!id) {
            const bundled = await ensureBundledApp();
            if (bundled) {
                rpcAppNameEl.textContent = 'Built-in app works out of the box' + (bundledAppName ? ' (Listening to ' + bundledAppName + ')' : '');
            } else {
                rpcAppNameEl.textContent = 'No app ID yet - the Discord card stays off.';
            }
            return;
        }
        rpcAppNameEl.textContent = 'Checking application...';
        try {
            const name = await invoke('discord_app_info', { app_id: id });
            rpcAppNameEl.textContent = 'Card will show: Listening to ' + name;
        } catch (err) {
            rpcAppNameEl.textContent = 'App ID not found in Discord (' + String(err).slice(0, 60) + ')';
        }
    }

    if (rpcCopyLink) {
        rpcCopyLink.addEventListener('click', () => {
            navigator.clipboard?.writeText('https://discord.com/developers/applications').catch(() => {});
            showToast('Portal link copied - create an app named anix');
        });
    }

    if (rpcAppIdInput) {
        const savedAppId = localStorage.getItem('anix_rpc_appid') || '';
        rpcAppIdInput.value = savedAppId;
        resolveAppName(savedAppId);

        let lookupTimer = null;
        rpcAppIdInput.addEventListener('input', () => {
            clearTimeout(lookupTimer);
            const value = rpcAppIdInput.value.trim();
            lookupTimer = setTimeout(() => resolveAppName(value), 600);
        });

        rpcAppIdInput.addEventListener('change', async () => {
            const value = rpcAppIdInput.value.trim();
            if (value) localStorage.setItem('anix_rpc_appid', value);
            else localStorage.removeItem('anix_rpc_appid');
            resolveAppName(value);
            try { await invoke('discord_clear'); } catch {}
            rpcConnected = false;
            if (value) {
                setRpcStatus('Reconnecting...');
                connectDiscord(true);
            } else {
                setRpcStatus('No app ID');
            }
        });
    }

    if (settingsAudioQuality) {
        const savedQuality = localStorage.getItem('anix_audio_quality') || 'lossless';
        settingsAudioQuality.value = savedQuality;
        settingsAudioQuality.addEventListener('change', () => {
            localStorage.setItem('anix_audio_quality', settingsAudioQuality.value);
            showToast(`Profile: ${settingsAudioQuality.options[settingsAudioQuality.selectedIndex].text}`);
        });
    }

    if (btnSaveProxy && settingsProxyInput) {
        btnSaveProxy.addEventListener('click', async () => {
            const val = settingsProxyInput.value.trim();
            localStorage.setItem('anix_custom_proxy', val);
            try {
                await invoke('set_custom_proxy', { val });
                showToast(val ? 'Proxy applied' : 'Direct connection active');
            } catch (err) {
                showToast(`Proxy error: ${err}`);
            }
        });
    }

    if (btnImportSc && inputSc && statusSc) {
        btnImportSc.addEventListener('click', async () => {
            const query = inputSc.value.trim();

            if (!query) {
                statusSc.hidden = false;
                statusSc.style.display = 'block';
                statusSc.className = 'settings-import-status is-error';
                statusSc.textContent = 'Enter a SoundCloud nickname or profile link';
                return;
            }

            statusSc.hidden = false;
            statusSc.style.display = 'block';
            statusSc.className = 'settings-import-status is-loading';
            statusSc.textContent = 'Importing SoundCloud library...';
            btnImportSc.disabled = true;

            try {
                const res = await importSoundCloudLikes(query, (msg) => {
                    statusSc.textContent = msg;
                });
                statusSc.className = 'settings-import-status is-success';
                statusSc.textContent = 'Imported ' + res.total + ' likes from @' + res.user + ' (' + res.added + ' new)';
                showToast('Imported ' + res.total + ' SoundCloud likes');
            } catch (err) {
                statusSc.className = 'settings-import-status is-error';
                statusSc.textContent = 'Import failed: ' + (err && err.message ? err.message : err);
            } finally {
                btnImportSc.disabled = false;
            }
        });
    }

    loadSettingsState();
}

// --- Smart Recommendations System ---
async function loadForYouRecommendations() {
    loadFavorites();
    // With a liked library, build the feed from related tracks of recent likes.
    const liked = (state.favorites || []).slice(0, 12).sort(() => Math.random() - 0.5).slice(0, 3);
    if (liked.length >= 2) {
        const collected = [];
        const seen = new Set();
        for (const seed of liked) {
            if (seen.has(seed.id)) continue;
            seen.add(seed.id);
            collected.push(seed);
            try {
                const rel = await invoke('get_related_tracks', { track_id: seed.id, limit: 12 });
                (rel || []).forEach((t) => {
                    if (t && !seen.has(t.id)) {
                        seen.add(t.id);
                        collected.push(t);
                    }
                });
            } catch {}
        }
        if (collected.length >= 8) {
            state.queue = collected;
            state.currentIndex = -1;
            updateHeroBanner('For You', 'Based on your listening', collected);
            renderTrackTable(collected);
            renderQueuePanel();
            tracksCounter.textContent = pluralTracks(collected.length);
            return;
        }
    }
    try {
        const recs = await invoke('get_recommendations', { seed_ids: [], limit: 30 });
        if (recs && recs.length > 0 && !recs[0].error) {
            state.queue = recs;
            state.currentIndex = -1;
            updateHeroBanner('For You', 'Based on your listening', recs);
            renderTrackTable(recs);
            renderQueuePanel();
            tracksCounter.textContent = pluralTracks(recs.length);
            return;
        }
    } catch (e) {
        console.warn('Failed to load recommendations:', e);
    }
    executeSearch('trending electronic', 'For You', 'Popular releases');
}

async function loadSimilarTracks(track) {
    if (!track || !track.id) return;
    showToast(`Finding tracks similar to "${track.title}"...`);
    tracksTable.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-muted);">Finding similar tracks...</div>`;

    try {
        const related = await invoke('get_related_tracks', { track_id: track.id, limit: 30 });
        if (related && related.length > 0 && !related[0].error) {
            state.queue = related;
            state.currentIndex = -1;
            updateHeroBanner(`Similar tracks`, `Based on "${track.title}" (${track.artist})`, related);
            renderTrackTable(related);
            renderQueuePanel();
            tracksCounter.textContent = pluralTracks(related.length);
            showToast(`Found ${related.length} similar tracks`);
            return;
        }
    } catch (err) {
        console.warn('Error loading related tracks:', err);
    }
    executeSearch(track.artist || track.title, `Similar to ${track.title}`, track.artist);
}

// Initial Setup
volFill.style.width = '80%';
audio.volume = 0.8;
closeNowPlayingModal();
closeCreatePlaylistModal();
closeLyrics();
closeSleepMenu();
closeSettings();
initSettings();

// Native audio element error handler
audio.addEventListener('error', (e) => {
    console.error('Audio engine event error:', audio.error, e);
});

// Robust Auto-Load for Tauri & Browser
(function initAppStartup() {
    let hasLoaded = false;
    function triggerInitialLoad() {
        if (hasLoaded) return;
        hasLoaded = true;
        loadForYouRecommendations();
    }

    // Inside Tauri, the backend is ready immediately
    triggerInitialLoad();
})();


// --- Frameless window controls (custom title bar) ---
(function initWindowChrome() {
    const currentWindow = () => {
        try {
            return (window.__TAURI__ && window.__TAURI__.window && window.__TAURI__.window.getCurrentWindow)
                ? window.__TAURI__.window.getCurrentWindow()
                : null;
        } catch (e) {
            return null;
        }
    };
    const minBtn = document.getElementById('win-min');
    const maxBtn = document.getElementById('win-max');
    const closeBtn = document.getElementById('win-close');

    if (minBtn) minBtn.addEventListener('click', () => { const w = currentWindow(); if (w) w.minimize(); });
    if (maxBtn) maxBtn.addEventListener('click', () => { const w = currentWindow(); if (w) w.toggleMaximize(); });
    if (closeBtn) closeBtn.addEventListener('click', () => { const w = currentWindow(); if (w) w.close(); });

    const bar = document.getElementById('app-titlebar');
    if (bar) {
        bar.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            if (e.target.closest('button, input, .window-controls, .header-search')) return;
            const w = currentWindow();
            if (w) w.startDragging();
        });
        bar.addEventListener('dblclick', (e) => {
            if (e.target.closest('button, input, .window-controls, .header-search')) return;
            const w = currentWindow();
            if (w) w.toggleMaximize();
        });
    }
})();

// IPC failures (Discord offline, proxy down) are expected; never let them surface
// as "Uncaught (in promise)" noise in the console.
window.addEventListener('unhandledrejection', (event) => {
    console.warn('[anix] unhandled rejection:', event.reason);
    event.preventDefault();
});


// ─── Persistent library (disk mirror of favourites/playlists) ───
let librarySaveTimer = null;
let libraryLoaded = false;

function librarySnapshot() {
    let stats = {};
    try { stats = JSON.parse(localStorage.getItem('anix_play_stats') || '{}'); } catch {}
    return JSON.stringify({
        version: 2,
        savedAt: new Date().toISOString(),
        favorites: state.favorites || [],
        playlists: state.userPlaylists || [],
        stats,
    });
}

function persistLibrary() {
    if (!libraryLoaded) return;
    clearTimeout(librarySaveTimer);
    librarySaveTimer = setTimeout(() => {
        try {
            invoke('library_save', { json: librarySnapshot() }).catch(() => {});
        } catch {}
    }, 800);
}

function refreshLikeUI() {
    if (!btnLike) return;
    const liked = !!(state.currentTrack && state.likedTrackIds.has(state.currentTrack.id));
    btnLike.classList.toggle('active', liked);
}

async function loadLibraryFromDisk() {
    try {
        const raw = await invoke('library_load');
        if (raw) {
            const data = JSON.parse(raw);
            const localFavs = (() => {
                try { return JSON.parse(localStorage.getItem('anix_favorites') || '[]'); } catch { return []; }
            })();
            if (Array.isArray(data.favorites) && data.favorites.length >= (localFavs.length || 0)) {
                state.favorites = data.favorites;
                state.likedTrackIds = new Set(data.favorites.map((t) => t.id));
                localStorage.setItem('anix_favorites', JSON.stringify(state.favorites));
            }
            const localPls = (() => {
                try { return JSON.parse(localStorage.getItem('anix_playlists') || '[]'); } catch { return []; }
            })();
            if (Array.isArray(data.playlists) && data.playlists.length >= (localPls.length || 0)) {
                state.userPlaylists = data.playlists;
                localStorage.setItem('anix_playlists', JSON.stringify(state.userPlaylists));
            }
            if (data.stats) {
                try { localStorage.setItem('anix_play_stats', JSON.stringify(data.stats)); } catch {}
            }
            if (typeof renderUserPlaylistsNav === 'function') renderUserPlaylistsNav();
            refreshLikeUI();
        }
    } catch (err) {
        console.warn('[library] load failed:', err);
    } finally {
        libraryLoaded = true;
    }
}

// ─── SoundCloud likes import ───
async function importSoundCloudLikes(input, onProgress) {
    if (onProgress) onProgress('Fetching likes from SoundCloud...');
    const res = await invoke('sc_import_likes', { input, limit: 300 });
    if (!res || !res.ok) throw new Error('import failed');
    const tracks = res.tracks || [];
    if (!tracks.length) throw new Error('this profile has no public likes');

    const known = new Set((state.favorites || []).map((t) => t.id));
    let added = 0;
    tracks.forEach((t) => {
        if (!known.has(t.id)) {
            state.favorites.push(t);
            known.add(t.id);
            added += 1;
        }
    });
    state.likedTrackIds = new Set(state.favorites.map((t) => t.id));
    saveFavorites();

    let pl = (state.userPlaylists || []).find((p) => p.name === 'SoundCloud Likes');
    if (!pl) {
        pl = {
            id: 'pl_sc_' + Date.now(),
            name: 'SoundCloud Likes',
            description: 'Imported from @' + res.user,
            artwork: tracks[0].artwork || '',
            tracks: [],
            createdAt: Date.now(),
        };
        if (!state.userPlaylists) state.userPlaylists = [];
        state.userPlaylists.push(pl);
    }
    const have = new Set((pl.tracks || []).map((t) => t.id));
    tracks.forEach((t) => {
        if (!have.has(t.id)) {
            pl.tracks.push(t);
            have.add(t.id);
        }
    });
    savePlaylists();
    if (typeof renderUserPlaylistsNav === 'function') renderUserPlaylistsNav();
    refreshLikeUI();
    return { total: tracks.length, added, user: res.user };
}

// ─── My Wave: endless mix seeded from the liked library ───
let waveAppending = false;

async function loadMyWave() {
    waveMode = true;
    const liked = (state.favorites || []).slice();
    const seeds = liked.sort(() => Math.random() - 0.5).slice(0, 4);

    const collected = [];
    const seen = new Set();
    const push = (t) => {
        if (t && t.id && !seen.has(t.id)) {
            seen.add(t.id);
            collected.push(t);
        }
    };

    for (const seed of seeds) {
        push(seed);
        try {
            const rel = await invoke('get_related_tracks', { track_id: seed.id, limit: 10 });
            (rel || []).forEach(push);
        } catch {}
    }
    if (collected.length < 12) {
        try {
            const recs = await invoke('get_recommendations', { seed_ids: [], limit: 30 });
            (recs || []).forEach(push);
        } catch {}
    }
    if (!collected.length) {
        waveMode = false;
        showToast('Like a few tracks first - My Wave needs a seed');
        return;
    }
    state.queue = collected;
    state.currentIndex = -1;
    updateHeroBanner('My Wave', seeds.length ? 'Endless mix from your liked tracks' : 'Endless mix', collected, 'Personal radio');
    renderTrackTable(collected);
    renderQueuePanel();
    tracksCounter.textContent = pluralTracks(collected.length);
    playTrack(0);
}

async function extendWave() {
    if (waveAppending || !waveMode || !state.queue || state.queue.length < 3) return;
    waveAppending = true;
    try {
        const seen = new Set(state.queue.map((t) => t.id));
        const added = [];
        for (const seed of state.queue.slice(-3)) {
            try {
                const rel = await invoke('get_related_tracks', { track_id: seed.id, limit: 8 });
                (rel || []).forEach((r) => {
                    if (r && !seen.has(r.id)) {
                        seen.add(r.id);
                        added.push(r);
                    }
                });
            } catch {}
        }
        if (added.length) {
            state.queue.push(...added);
            renderQueuePanel();
            tracksCounter.textContent = pluralTracks(state.queue.length);
        }
    } finally {
        waveAppending = false;
    }
}

setInterval(() => {
    if (!waveMode) return;
    if (state.currentIndex < 0) return;
    if (state.queue.length - state.currentIndex <= 4) extendWave();
}, 5000);

// ─── Boot: restore the on-disk library after the first paint ───
setTimeout(() => { loadLibraryFromDisk(); }, 600);


// ─── Native app feel: strip browser behaviour ───
(function makeItFeelNative() {
    // Chromium's own context menu (Reload / Save as / Inspect) has no place here.
    document.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        return false;
    }, true);

    // No text drag ghosts, no accidental selections outside inputs.
    document.addEventListener('dragstart', (event) => {
        if (event.target && event.target.tagName === 'IMG') event.preventDefault();
    }, true);

    // Block page-level browser shortcuts that would reload or print the webview.
    window.addEventListener('keydown', (event) => {
        const key = (event.key || '').toLowerCase();
        const mod = event.ctrlKey || event.metaKey;
        if (event.key === 'F5' || event.key === 'F3' || event.key === 'F7') {
            event.preventDefault();
            return;
        }
        if (mod && ['r', 'p', 'f', 's', 'u', 'g', 'j', 'o'].includes(key)) {
            event.preventDefault();
        }
    }, true);

    // Middle-click autoscroll / new-tab gesture does nothing useful in a player.
    document.addEventListener('auxclick', (event) => {
        if (event.button === 1) event.preventDefault();
    }, true);
})();


// ─── Cursor glow (restored) with user settings ───
const glowPrefs = { enabled: true, strength: 100 };

function applyGlowPrefs() {
    const root = document.documentElement;
    const k = glowPrefs.strength / 100;
    // 100% reproduces the original glow exactly (420px, alpha .085).
    const size = Math.round(420 * (0.5 + k * 0.5));
    const alpha = Math.min(0.2, Math.max(0.02, 0.085 * k));
    root.style.setProperty('--glow-size', size + 'px');
    root.style.setProperty('--glow-alpha', alpha.toFixed(3));

    const glow = document.getElementById('cursor-glow');
    if (glow) {
        glow.style.display = glowPrefs.enabled ? 'block' : 'none';
        if (!glowPrefs.enabled) glow.style.opacity = '0';
    }
    const toggle = document.getElementById('settings-glow-toggle');
    const range = document.getElementById('settings-glow-strength');
    const label = document.getElementById('settings-glow-strength-val');
    if (toggle) toggle.checked = glowPrefs.enabled;
    if (range) range.value = String(glowPrefs.strength);
    if (label) label.textContent = glowPrefs.strength + '%';
}

function saveGlowPrefs() {
    try {
        localStorage.setItem('anix_glow_enabled', glowPrefs.enabled ? '1' : '0');
        localStorage.setItem('anix_glow_strength', String(glowPrefs.strength));
    } catch {}
}

function loadGlowPrefs() {
    try {
        const on = localStorage.getItem('anix_glow_enabled');
        glowPrefs.enabled = on === null ? true : on === '1';
        const st = parseInt(localStorage.getItem('anix_glow_strength') || '100', 10);
        glowPrefs.strength = Number.isFinite(st) ? Math.min(200, Math.max(40, st)) : 100;
    } catch {}
    applyGlowPrefs();
}

(function initCursorGlow() {
    const glow = document.getElementById('cursor-glow');
    if (!glow) return;
    let tx = window.innerWidth / 2;
    let ty = window.innerHeight / 2;
    let cx = tx;
    let cy = ty;

    window.addEventListener('mousemove', (e) => {
        tx = e.clientX;
        ty = e.clientY;
        if (!glowPrefs.enabled) return;
        // Keep the title bar / search field readable: dim the light up there.
        glow.style.opacity = e.clientY <= 52 ? '0.25' : '1';
    });
    document.addEventListener('mouseleave', () => {
        glow.style.opacity = '0';
    });

    (function tick() {
        cx += (tx - cx) * 0.14;
        cy += (ty - cy) * 0.14;
        glow.style.transform = 'translate3d(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) + 'px,0)';
        requestAnimationFrame(tick);
    })();
})();

loadGlowPrefs();

(function initGlowSettings() {
    const toggle = document.getElementById('settings-glow-toggle');
    const range = document.getElementById('settings-glow-strength');
    if (toggle) {
        toggle.addEventListener('change', () => {
            glowPrefs.enabled = toggle.checked;
            applyGlowPrefs();
            saveGlowPrefs();
        });
    }
    if (range) {
        range.addEventListener('input', () => {
            glowPrefs.strength = Number(range.value) || 100;
            applyGlowPrefs();
            saveGlowPrefs();
        });
    }
})();

// ─── Lyrics: sync state chip + manual offset (wrong-version fixes) ───
let lyricOffsets = {};
try {
    lyricOffsets = JSON.parse(localStorage.getItem('anix_lyric_offsets') || '{}') || {};
} catch {
    lyricOffsets = {};
}

const lyricCache = new Map();

async function prefetchLyrics(track) {
    if (!track || !track.id || lyricCache.has(track.id)) return;
    lyricCache.set(track.id, { items: [], kind: 'loading' });
    try {
        const res = await invoke('get_track_lyrics', {
            title: track.title,
            artist: track.artist,
            file_path: null,
            track_id: track.id || null,
        });
        if (!res || !res.found) {
            lyricCache.set(track.id, { items: [], kind: 'missing' });
            return;
        }
        const duration = (track.duration_ms || 0) / 1000 || 180;
        const items = res.lrc ? parseLRC(res.lrc) : autosyncLyrics(parsePlainLyrics(res.plain), duration);
        lyricCache.set(track.id, {
            items,
            kind: res.lrc ? 'synced' : 'estimated',
            plain: res.plain || null,
            lrc: res.lrc || null,
        });
        updateNowPlayingLyric();
    } catch {
        lyricCache.set(track.id, { items: [], kind: 'missing' });
    }
}

function updateNowPlayingLyric() {
    const el = document.getElementById('np-lyric');
    if (!el) return;
    const track = state.currentTrack;
    const cached = track && lyricCache.get(track.id);
    if (!cached || !cached.items || !cached.items.length) {
        el.textContent = '';
        el.classList.remove('visible');
        return;
    }
    const now = (audio.currentTime || 0) + lyricOffsetForCurrent();
    let idx = -1;
    for (let i = 0; i < cached.items.length; i++) {
        const item = cached.items[i];
        if (item.time == null) continue;
        if (item.time <= now) idx = i;
        else break;
    }
    if (idx < 0) {
        el.textContent = '';
        el.classList.remove('visible');
        return;
    }
    el.textContent = cached.items[idx].text;
    el.classList.add('visible');
}

function lyricOffsetForCurrent() {
    const id = state.currentTrack && state.currentTrack.id;
    if (!id) return 0;
    return Number(lyricOffsets[id]) || 0;
}

function saveLyricOffsets() {
    try {
        localStorage.setItem('anix_lyric_offsets', JSON.stringify(lyricOffsets));
    } catch {}
}

function renderLyricsStatus(kind) {
    const chip = document.getElementById('modal-lyrics-chip');
    const offsetBox = document.getElementById('modal-lyrics-offset');
    const valueEl = document.getElementById('lyric-offset-value');
    if (chip) {
        chip.classList.remove('synced', 'plain', 'missing');
        if (kind === 'synced') {
            chip.textContent = 'Synced';
            chip.classList.add('synced');
        } else if (kind === 'estimated') {
            chip.textContent = 'Auto-synced (estimated)';
            chip.classList.add('plain');
        } else if (kind === 'plain') {
            chip.textContent = 'Plain text · not synced';
            chip.classList.add('plain');
        } else if (kind === 'loading') {
            chip.textContent = 'Loading…';
        } else {
            chip.textContent = 'Not found';
            chip.classList.add('missing');
        }
    }
    if (offsetBox) {
        const show = kind === 'synced' || kind === 'estimated';
        offsetBox.hidden = !show;
        offsetBox.style.display = show ? 'flex' : 'none';
    }
    if (valueEl) {
        const off = lyricOffsetForCurrent();
        valueEl.textContent = (off > 0 ? '+' : '') + off.toFixed(1) + 's';
    }
}

function shiftLyricOffset(delta) {
    const id = state.currentTrack && state.currentTrack.id;
    if (!id) return;
    const next = Math.max(-30, Math.min(30, (Number(lyricOffsets[id]) || 0) + delta));
    lyricOffsets[id] = next;
    saveLyricOffsets();
    renderLyricsStatus(modalLyricsList && modalLyricsList.length ? 'synced' : 'plain');
    if (typeof syncModalLyricsToTime === 'function') syncModalLyricsToTime(audio.currentTime || 0);
}

(function initLyricOffsetButtons() {
    const minus = document.getElementById('lyric-offset-minus');
    const plus = document.getElementById('lyric-offset-plus');
    if (minus) minus.addEventListener('click', () => shiftLyricOffset(-0.5));
    if (plus) plus.addEventListener('click', () => shiftLyricOffset(0.5));
})();


// ─── Discord Rich Presence boot ───
setTimeout(async () => {
    await ensureBundledApp();
    if (rpcConfig().enabled) connectDiscord(false);
}, 2500);

// Keep Discord's progress bar honest after seeks / pauses.
setInterval(() => {
    if (rpcConnected && state.isPlaying && state.currentTrack) {
        updateDiscordPresence(state.currentTrack);
    }
}, 20000);
