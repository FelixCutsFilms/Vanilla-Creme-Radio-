/* ============================================================
   Vanilla Creme Radio — Mobile PWA
   Port der Desktop-App (Tauri) auf reines Web.
   - Radio-Browser-API: direkter fetch (CORS erlaubt), Mirror-Fallback
   - hearthis.at (DJ Sets): direkter fetch, mit Fallback-Hinweis
   - Wiedergabe: direkt übers <audio>-Element (keine Web-Audio-Kette,
     da Cross-Origin-Streams im Browser sonst stumm blieben)
   - Lockscreen-Steuerung: Media Session API
   ============================================================ */
'use strict';

/* ── Radio-Browser Mirrors ── */
const MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
];

// In der Android-/Desktop-App (Tauri) laufen Netzwerkanfragen über Rust —
// ohne CORS-, Mixed-Content- und Referer-Beschränkungen des Browsers.
const TAURI = window.__TAURI__ && window.__TAURI__.core;
// In der Android-App spielt ein nativer Player (Media3/ExoPlayer) statt des Webplayers.
const NATIVE = !!TAURI && /Android/i.test(navigator.userAgent);

async function radioApi(path) {
  if (TAURI) return JSON.parse(await TAURI.invoke('fetch_radio', { path }));
  let lastErr = 'keine Mirrors erreichbar';
  for (const base of MIRRORS) {
    try {
      const res = await fetch(`${base}/json/${path}`, { headers: { Accept: 'application/json' } });
      if (res.ok) return await res.json();
      lastErr = 'HTTP ' + res.status;
    } catch (e) { lastErr = String(e); }
  }
  throw new Error(lastErr);
}

async function hearthisApi(path) {
  if (TAURI) return JSON.parse(await TAURI.invoke('fetch_hearthis', { path }));
  // hearthis.at liefert gelegentlich leere 200er — mehrfach versuchen.
  let lastErr = 'leere Antwort';
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(`https://api-v2.hearthis.at/${path}`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const body = await res.text();
        if (body && body.trim().length > 2) return JSON.parse(body);
        lastErr = 'leere Antwort';
      } else { lastErr = 'HTTP ' + res.status; }
    } catch (e) { lastErr = String(e); }
    if (i < 3) await new Promise(r => setTimeout(r, 400));
  }
  throw new Error(lastErr);
}

/* ── DOM ── */
const $ = (id) => document.getElementById(id);
const audio   = $('audio');
const audioDj = $('audio-dj');
const volumeEl = $('volume');

/* ── State ── */
const DEFAULT_STATIONS = [
  { name: 'SomaFM Groove Salad', url: 'https://ice.somafm.com/groovesalad-128-mp3', genre: 'Ambient' },
  { name: 'SomaFM Beat Blender', url: 'https://ice.somafm.com/beatblender-128-mp3', genre: 'Electronic' },
  { name: 'DLF Nova',            url: 'https://st03.sslstream.dlf.de/dlf/03/128/mp3/stream.mp3', genre: 'News' },
];
// MABU Beatz Radio (mabu-beatz-radio.com/streams). Die Pfade weichen teils vom
// Kanalnamen ab (reggea, indie, hardtech) — so heißen sie auf dem Server.
const MABU_BASE = 'https://audio.mabu-beatz-radio.com:8003/';
const MABU_STATIONS = [
  { name: 'MABU Beatz Techno',      url: MABU_BASE + 'techno',    genre: 'Techno' },
  { name: 'MABU Beatz Deep Mix',    url: MABU_BASE + 'deepmix',   genre: 'Deep Mix' },
  { name: 'MABU Beatz Tech House',  url: MABU_BASE + 'techhouse', genre: 'Tech House' },
  { name: 'MABU Beatz House',       url: MABU_BASE + 'house',     genre: 'House' },
  { name: 'MABU Beatz Deep House',  url: MABU_BASE + 'deephouse', genre: 'Deep House' },
  { name: 'MABU Beatz Reggae',      url: MABU_BASE + 'reggea',    genre: 'Reggae' },
  { name: 'MABU Beatz Dub Techno',  url: MABU_BASE + 'dub',       genre: 'Dub Techno' },
  { name: 'MABU Beatz Hard Techno', url: MABU_BASE + 'hardtech',  genre: 'Hard Techno' },
  { name: 'MABU Beatz Whoomp',      url: MABU_BASE + 'indie',     genre: 'Funk / Indie' },
  { name: 'MABU Beatz Minimal',     url: MABU_BASE + 'minimal',   genre: 'Minimal' },
  { name: 'MABU Beatz Tropical',    url: MABU_BASE + 'tropical',  genre: 'Tropical House' },
];
// Ausgewählte Sender, Adressen aus radio-browser.info (Stand 12/2026).
const PICKED_STATIONS = [
  { name: 'Sunshine Live Techno', url: 'https://stream.sunshine-live.de/techno/mp3-192/stream.sunshine-live.de/', genre: 'Techno' },
  { name: 'RauteMusik Techno', url: 'https://streams.rautemusik.fm/techno/mp3-192/', genre: 'Techno' },
  { name: 'Technolovers Minimal', url: 'https://stream.technolovers.fm/minimal', genre: 'Minimal' },
  { name: 'ROminimal Radio', url: 'https://r4.rominimal.club/listen/rominimal.club/radio2.m4a', genre: 'Minimal' },
  { name: 'Anima Amoris Dub Techno', url: 'https://amoris.sknt.ru/dubtechno.mp3', genre: 'Dub Techno' },
  { name: 'Technolovers Melodic House & Techno', url: 'https://stream.technolovers.fm/melodic-house-techno', genre: 'Melodic House' },
  { name: 'Deep Mix Radio', url: 'https://stream-new.deepmix.net/deep-mix-radio-320.mp3', genre: 'Deep House' },
  { name: 'HouseTime.FM', url: 'https://listen.housetime.fm/tunein-aac-hd-pls', genre: 'House' },
  { name: 'Ibiza Global Radio', url: 'https://listenssl.ibizaglobalradio.com:8024/ibizaglobalradio.mp3', genre: 'House' },
  { name: 'NTS 4 To The Floor', url: 'https://stream-mixtape-geo.ntslive.net/mixtape5', genre: 'House' },
  { name: 'RaveTrax Drum & Bass', url: 'https://stream.ravetrax.com/dnb', genre: 'Drum & Bass' },
  { name: 'SomaFM Dub Step Beyond', url: 'https://ice6.somafm.com/dubstep-256-mp3', genre: 'Dubstep' },
  { name: 'SomaFM Drone Zone', url: 'https://ice6.somafm.com/dronezone-256-mp3', genre: 'Ambient' },
  { name: 'SomaFM Deep Space One', url: 'https://ice6.somafm.com/deepspaceone-128-mp3', genre: 'Ambient' },
  { name: 'SomaFM Space Station Soma', url: 'https://ice2.somafm.com/spacestation-320-mp3', genre: 'Ambient' },
  { name: 'NTS Slow Focus', url: 'https://stream-mixtape-geo.ntslive.net/mixtape', genre: 'Ambient' },
  { name: 'FluxFM Electronic Chillout', url: 'https://fluxmusic.api.radiosphere.io/channels/electronic-chillout/stream.mp3?quality=10', genre: 'Chillout' },
  { name: 'FluxFM Chillhop', url: 'https://streams.fluxfm.de/Chillhop/mp3-320/streams.fluxfm.de/', genre: 'Chillout' },
  { name: 'SomaFM Heavyweight Reggae', url: 'https://ice6.somafm.com/reggae-256-mp3', genre: 'Reggae' },
  { name: 'NTS Radio 1', url: 'https://stream-relay-geo.ntslive.net/stream', genre: 'Mix' },
  { name: 'ByteFM', url: 'https://bytefm.cast.addradio.de/bytefm/main/high/stream', genre: 'Mix' },
  { name: 'FIP', url: 'https://icecast.radiofrance.fr/fip-hifi.aac', genre: 'Mix' },
  { name: 'Radio Paradise', url: 'https://stream.radioparadise.com/aac-320', genre: 'Mix' },
  { name: 'KEXP', url: 'https://kexp.streamguys1.com/kexp160.aac', genre: 'Mix' },
];
// Senderpakete: Schlüssel im localStorage merkt, dass das Paket schon eingefügt wurde.
const STATION_PACKS = [
  ['radio_mabu_added', MABU_STATIONS],
  ['radio_picks1_added', PICKED_STATIONS],
  ['radio_minimalmix_added', [{ name: 'Minimal Mix Radio', url: 'http://orion.shoutca.st:8750/', genre: 'Minimal' }]],
];
const DEFAULT_GENRES = ['Electronic','Techno','Jazz','Klassik','News','Pop','Rock','Ambient','Sonstige'];

let stations = [];
let genres = [];
let currentIdx = -1;
let playing = false;
let activeGenre = 'all';
let currentStreamUrl = '';
let currentUrl = '';
let isDjMode = false;
let currentDjIsLive = false;
let editingIdx = -1;

const isIOS = /iP(hone|od|ad)/.test(navigator.platform) ||
  (navigator.userAgent.includes('Mac') && 'ontouchend' in document);

/* ── Persistence ── */
function loadData() {
  try {
    const s = localStorage.getItem('radio_stations');
    const g = localStorage.getItem('radio_genres');
    stations = s ? JSON.parse(s) : [...DEFAULT_STATIONS];
    genres   = g ? JSON.parse(g) : [...DEFAULT_GENRES];
  } catch (e) {
    stations = [...DEFAULT_STATIONS];
    genres = [...DEFAULT_GENRES];
  }
  const added = addStationPacks();
  stations.forEach(st => { if (st.genre && !genres.includes(st.genre)) genres.push(st.genre); });

  // Alte, nicht funktionierende SomaFM-Adressen früherer Versionen korrigieren.
  const FIXES = {
    'https://ice2.somafm.com/groovesalad-128-mp3': 'https://ice.somafm.com/groovesalad-128-mp3',
    'https://ice2.somafm.com/beatblender-128-mp3': 'https://ice.somafm.com/beatblender-128-mp3',
    'https://ice.somafm.com/groovesalad':          'https://ice.somafm.com/groovesalad-128-mp3',
    'https://ice.somafm.com/beatblender':          'https://ice.somafm.com/beatblender-128-mp3',
  };
  let changed = added;
  stations.forEach(st => { if (FIXES[st.url]) { st.url = FIXES[st.url]; changed = true; } });
  if (changed) saveData();
}
// Hängt jedes Senderpaket genau einmal an, damit gelöschte Sender gelöscht bleiben.
function addStationPacks() {
  let added = false;
  STATION_PACKS.forEach(([key, pack]) => {
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch (e) { return; }
    pack.filter(p => !stations.some(st => st.url === p.url)).forEach(p => {
      stations.push({ ...p });
      added = true;
    });
  });
  return added;
}
function saveData() {
  try {
    localStorage.setItem('radio_stations', JSON.stringify(stations));
    localStorage.setItem('radio_genres', JSON.stringify(genres));
  } catch (e) {}
}
function saveLastPlayed(idx) {
  try { if (idx >= 0) localStorage.setItem('radio_last', String(idx)); } catch (e) {}
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ── Status + Now Playing UI ── */
const npName       = $('np-name');
const npStatus     = $('np-status');
const npSheetTitle = $('np-sheet-title');
const npSheetGenre = $('np-sheet-genre');
const npSheetTrack = $('np-sheet-track');
const npSheetStatus= $('np-sheet-status');
const nowBar       = $('now-bar');

function setStatus(cls, text) {
  zappOnStatus(cls);
  npStatus.className = 'np-status ' + cls;
  npStatus.textContent = text;
  npSheetStatus.className = 'np-sheet-status ' + cls;
  npSheetStatus.textContent = text;
}

function setNowPlaying(name, genre) {
  npName.textContent = name || 'Kein Sender';
  npSheetTitle.textContent = name || 'Kein Sender';
  npSheetGenre.textContent = genre || '';
  nowBar.classList.toggle('on', !!name);
  updateMediaMetadata(name, genre);
  onStationChanged();
}

const PLAY_SVG  = '<polygon points="4,2 14,8 4,14"/>';
const PAUSE_SVG = '<rect x="3" y="2" width="4" height="12"/><rect x="9" y="2" width="4" height="12"/>';
function updatePlayBtn() {
  const svg = playing ? PAUSE_SVG : PLAY_SVG;
  $('mini-icon').innerHTML = svg;
  $('np-play-icon').innerHTML = svg;
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
}

/* ── Media Session (Lockscreen) ── */
function updateMediaMetadata(title, genre) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || 'Vanilla Creme Radio',
      artist: genre || 'Vanilla Creme Radio',
      album: 'Vanilla Creme Radio',
      artwork: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
  } catch (e) {}
}
function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const h = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {} };
  h('play',  () => startPlayback());
  h('pause', () => stopPlayback());
  h('nexttrack',     () => nextStation());
  h('previoustrack', () => prevStation());
}

/* ── Playback ── */
function applyVolume() {
  const v = parseFloat(volumeEl.value);
  audio.volume = v;
  audioDj.volume = v;
}

const PAGE_IS_HTTPS = location.protocol === 'https:';

// Playlist-Dateien (.pls/.m3u) kann ein Audio-Element nicht abspielen.
const isPlaylist = (u) => /\.(pls|m3u)(\?|$)/i.test(u);

// Liste der Adressen, die nacheinander versucht werden. Bei http-Adressen auf
// einer HTTPS-Seite zuerst die https-Variante, dann das Original (Chrome kann
// Audio-Streams teils selbst sicher umleiten).
function streamCandidates(urls) {
  const out = [];
  const add = (u) => { if (u && !out.includes(u)) out.push(u); };
  urls.filter(Boolean).filter(u => !isPlaylist(u)).forEach(u => {
    if (PAGE_IS_HTTPS && /^http:\/\//i.test(u)) add(u.replace(/^http:/i, 'https:'));
    add(u);
  });
  if (!out.length) urls.filter(Boolean).forEach(add);
  return out;
}

/* ── Laufender Titel (ICY-Metadaten, nur in der App über Rust) ── */
let metaTimer = null, metaUrl = '', currentTrack = '';
function showTrack(t) {
  currentTrack = t || '';
  npSheetTrack.textContent = currentTrack;
  if (playing && npStatus.className.includes('playing')) {
    setStatus('playing', currentTrack ? '● ' + currentTrack : '● Live');
  }
}
async function fetchTrack(url) {
  try {
    const t = await TAURI.invoke('fetch_icy_metadata', { url });
    if (url === metaUrl) showTrack(t);
  } catch (e) {
    if (url === metaUrl) showTrack('');
  }
}
// Vorerst aus: Die Titelabfrage öffnet eine zweite Verbindung zum selben Stream.
// Verdacht: Manche Server kappen dabei die Wiedergabe-Verbindung (Abbruch nach ~5 s).
const ICY_ENABLED = false;

function startMetaPoll(url) {
  if (!TAURI || !ICY_ENABLED || url === metaUrl) return;
  stopMetaPoll();
  metaUrl = url;
  fetchTrack(url);
  metaTimer = setInterval(() => fetchTrack(url), 30000);
}
function stopMetaPoll() {
  clearInterval(metaTimer);
  metaTimer = null; metaUrl = '';
  showTrack('');
}

/* ── Nativer Android-Player ── */
let nativeCands = [], nativeIdx = 0, nativePollTimer = null, nativeWantPlay = false, nativeStartedAt = 0, nativeHelped = false;
// Direkt nach play/resume meldet der Player kurz noch den alten Zustand.
const NATIVE_GRACE_MS = 2500;

function nativeCall(action, payload) {
  return TAURI.invoke('native_player', { action, payload: payload || {} });
}
function nativePlay(cands) {
  nativeCands = cands;
  nativeIdx = 0;
  nativeHelped = false;
  nativeWantPlay = true;
  nativeStart();
  startNativePoll();
}
function nativeStart() {
  nativeStartedAt = Date.now();
  const url = nativeCands[nativeIdx];
  const urlEl = $('np-url');
  urlEl.textContent = url + (nativeCands.length > 1 ? `  (Versuch ${nativeIdx + 1}/${nativeCands.length})` : '');
  urlEl.href = url;
  setStatus('loading', 'Verbinde…');
  nativeCall('play', { url, title: npName.textContent, artist: npSheetGenre.textContent || 'Vanilla Creme Radio' })
    .catch(e => setStatus('error', 'Player-Fehler: ' + e));
}
function startNativePoll() {
  if (!nativePollTimer) nativePollTimer = setInterval(pollNative, 1000);
}
async function pollNative() {
  let s;
  try { s = await nativeCall('status'); } catch (e) { return; }
  if (!s) return;
  $('last-event').textContent = s.lastEvent ? 'Zuletzt: ' + s.lastEvent : '';
  if (s.state === 'playing') {
    playing = true;
    currentTrack = s.title || '';
    npSheetTrack.textContent = currentTrack;
    setStatus('playing', currentTrack ? '● ' + currentTrack : '● Live');
  } else if (s.state === 'buffering') {
    playing = true;
    setStatus('loading', 'Puffert…');
  } else if (Date.now() - nativeStartedAt < NATIVE_GRACE_MS) {
    // Schonfrist: Zustand ist noch nicht aktuell.
  } else if (s.state === 'finished') {
    nativeWantPlay = false;
    playing = false;
    setStatus('', 'Zu Ende');
  } else if (s.state === 'error' && nativeWantPlay) {
    if (nativeIdx < nativeCands.length - 1) { nativeIdx++; nativeStart(); return; }
    if (!nativeHelped) {
      // Letzter Versuch über den Stream-Helfer in Rust (alte Server, Playlists).
      nativeHelped = true;
      const cands = nativeCands;
      nativeStartedAt = Date.now();
      try {
        const local = await TAURI.invoke('stream_proxy_url', { url: cands[0] });
        if (cands !== nativeCands || !nativeWantPlay) return;
        cands.push(local);
        nativeIdx = cands.length - 1;
        nativeStart();
        return;
      } catch (e) {}
    }
    nativeWantPlay = false;
    playing = false;
    setStatus('error', `Fehler beim Laden (${s.error || 'unbekannt'})`);
  } else if (s.state === 'paused') {
    // Auch über Benachrichtigung/Sperrbildschirm pausiert.
    nativeWantPlay = false;
    playing = false;
    if (!npStatus.className.includes('error')) setStatus('', 'Pausiert');
  }
  updatePlayBtn();
}

function playUrl(el, urls) {
  if (NATIVE) {
    stopMetaPoll();
    nativePlay(streamCandidates(Array.isArray(urls) ? urls : [urls]));
    return;
  }
  stopMetaPoll();
  el._cands = streamCandidates(Array.isArray(urls) ? urls : [urls]);
  el._candIdx = 0;
  setStatus('loading', 'Verbinde…');
  tryCandidate(el);
}

function tryCandidate(el) {
  const url = el._cands[el._candIdx];
  const urlEl = $('np-url');
  urlEl.textContent = url + (el._cands.length > 1 ? `  (Versuch ${el._candIdx + 1}/${el._cands.length})` : '');
  urlEl.href = url;
  el.src = url;
  applyVolume();
  const p = el.play();
  if (p && p.catch) p.catch(() => {});
}

function stopOther(keep) {
  if (keep !== audio)   { try { audio.pause(); } catch (e) {} }
  if (keep !== audioDj) { try { audioDj.pause(); audioDj.src = ''; } catch (e) {} }
}

function selectStation(i) {
  if (i < 0 || i >= stations.length) return;
  cancelZapp();
  currentMeta = null;
  isDjMode = false; currentDjIsLive = false;
  stopOther(audio);
  currentIdx = i;
  const s = stations[i];
  currentStreamUrl = s.url;
  currentUrl = s.url;
  setNowPlaying(s.name, s.genre);
  playUrl(audio, s.url);
  playing = true;
  updatePlayBtn();
  saveLastPlayed(i);
  renderMyList();
}

function playExternal(name, url, tag, allUrls, meta) {
  cancelZapp();
  currentMeta = meta || null;
  isDjMode = false; currentDjIsLive = false;
  stopOther(audio);
  currentIdx = -1;
  currentStreamUrl = url;
  currentUrl = url;
  setNowPlaying(name, tag);
  playUrl(audio, allUrls || [url]);
  playing = true;
  updatePlayBtn();
  renderMyList();
}

function playDj(name, url, genre, isLive) {
  cancelZapp();
  currentMeta = null;
  isDjMode = true; currentDjIsLive = isLive;
  stopOther(audioDj);
  currentIdx = -1;
  currentStreamUrl = url;
  currentUrl = url;
  setNowPlaying(name, genre);
  playUrl(audioDj, url);
  playing = true;
  updatePlayBtn();
  renderMyList();
}

function stopPlayback() {
  zappPending = false;
  clearTimeout(zappTimer);
  stopMetaPoll();
  if (NATIVE) {
    nativeWantPlay = false;
    nativeCall('pause').catch(() => {});
    playing = false;
    updatePlayBtn();
    setStatus('', 'Pausiert');
    return;
  }
  (isDjMode ? audioDj : audio).pause();
  playing = false;
  updatePlayBtn();
  setStatus('', 'Pausiert');
}
function startPlayback() {
  if (!currentUrl) {
    if (stations.length) selectStation(currentIdx >= 0 ? currentIdx : 0);
    return;
  }
  if (NATIVE) {
    if (nativeCands.length) {
      nativeWantPlay = true;
      nativeStartedAt = Date.now();
      setStatus('loading', 'Verbinde…');
      nativeCall('resume').catch(() => {});
      startNativePoll();
    } else {
      nativePlay(streamCandidates([currentUrl]));
    }
    playing = true;
    updatePlayBtn();
    return;
  }
  const el = isDjMode ? audioDj : audio;
  if (!el.src) el.src = currentUrl;
  applyVolume();
  const p = el.play();
  if (p && p.catch) p.catch(() => {});
  playing = true;
  updatePlayBtn();
  setStatus('loading', 'Verbinde…');
}
function togglePlay() {
  if (currentIdx === -1 && !playing && !currentUrl && stations.length > 0) { selectStation(0); return; }
  if (playing) stopPlayback(); else startPlayback();
}
function nextStation() { if (zappMode) zappNext(); else if (stations.length) selectStation((Math.max(currentIdx, 0) + 1) % stations.length); }
function prevStation() { if (zappMode) zappPrev(); else if (stations.length) selectStation((currentIdx - 1 + stations.length) % stations.length); }

/* Audio-Element Events */
function wireAudioEvents(el, isDj) {
  el.addEventListener('playing', () => {
    if (isDj !== isDjMode) return;
    playing = true; updatePlayBtn();
    if (isDj) {
      setStatus('playing', currentDjIsLive ? '● Live' : '▶ Läuft');
    } else {
      setStatus('playing', currentTrack ? '● ' + currentTrack : '● Live');
      startMetaPoll(el.src);
    }
  });
  el.addEventListener('waiting', () => { if (isDj === isDjMode) setStatus('loading', 'Puffert…'); });
  el.addEventListener('pause',   () => { if (isDj === isDjMode) { playing = false; updatePlayBtn(); if (npStatus.textContent !== 'Pausiert' && !npStatus.className.includes('error')) setStatus('', 'Pausiert'); } });
  el.addEventListener('error',   () => {
    if (isDj !== isDjMode) return;
    // Nächste Adresse probieren, falls vorhanden.
    if (el._cands && el._candIdx < el._cands.length - 1) {
      el._candIdx++;
      tryCandidate(el);
      return;
    }
    playing = false; updatePlayBtn();
    // Fehlercode des Browsers mit anzeigen, damit sich die Ursache eingrenzen lässt:
    // 2 = Netzwerk/Server, 3 = Dekodierung, 4 = Format/Adresse nicht unterstützt oder blockiert
    const code = el.error ? el.error.code : '?';
    if (PAGE_IS_HTTPS && el._cands && el._cands.every(u => /^http:/i.test(u) || el._cands.includes(u.replace(/^https:/i, 'http:')))) {
      setStatus('error', `Sender nur über HTTP — im Browser nicht abspielbar (Code ${code})`);
    } else {
      setStatus('error', `Fehler beim Laden (Code ${code})`);
    }
  });
}
wireAudioEvents(audio, false);
wireAudioEvents(audioDj, true);

$('mini-play').addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
$('np-play').addEventListener('click', togglePlay);
$('np-prev').addEventListener('click', prevStation);
$('np-next').addEventListener('click', nextStation);
volumeEl.addEventListener('input', () => {
  try { localStorage.setItem('volume', volumeEl.value); } catch (e) {}
  if (NATIVE) nativeCall('setVolume', { volume: parseFloat(volumeEl.value) }).catch(() => {});
  else applyVolume();
});

/* ── Tabs ── */
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    $('tab-' + btn.dataset.tab).classList.add('active');
  });
});

/* ── Genre Filter (Meine Sender) ── */
function renderGenreBar() {
  const sel = $('genre-filter');
  const prev = sel.value || activeGenre || 'all';
  sel.innerHTML = '';
  const used = ['all', ...genres.filter(g => stations.some(s => s.genre === g))];
  used.forEach(g => {
    const o = document.createElement('option');
    o.value = g; o.textContent = g === 'all' ? 'Alle Genres' : g;
    sel.appendChild(o);
  });
  sel.value = used.includes(prev) ? prev : 'all';
  activeGenre = sel.value;
}
$('genre-filter').addEventListener('change', e => { activeGenre = e.target.value; renderMyList(); });

/* ── My Stations List ── */
function renderMyList() {
  updateHeart();
  const list = $('station-list');
  const filtered = stations.map((s, i) => ({ ...s, idx: i }))
    .filter(s => activeGenre === 'all' || s.genre === activeGenre);
  list.innerHTML = '';
  if (!filtered.length) {
    list.innerHTML = '<div class="empty-msg">Keine Sender in diesem Genre.<br>Tippe oben rechts auf „+", um einen hinzuzufügen.</div>';
    return;
  }
  filtered.forEach(s => {
    const row = document.createElement('div');
    row.className = 'station' + (s.idx === currentIdx ? ' active' : '');
    row.dataset.idx = s.idx;
    row.innerHTML = `
      <div class="drag-handle" title="Zum Sortieren ziehen">
        <svg viewBox="0 0 10 14" fill="currentColor"><circle cx="3" cy="2.5" r="1.3"/><circle cx="7" cy="2.5" r="1.3"/><circle cx="3" cy="7" r="1.3"/><circle cx="7" cy="7" r="1.3"/><circle cx="3" cy="11.5" r="1.3"/><circle cx="7" cy="11.5" r="1.3"/></svg>
      </div>
      <div class="station-dot"></div>
      <div class="station-info">
        <div class="station-name">${esc(s.name)}</div>
        <div class="station-sub">${esc(s.genre || '')}</div>
      </div>
      <button class="row-action edit" title="Bearbeiten" aria-label="Bearbeiten">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
      </button>`;

    row.addEventListener('click', e => {
      if (e.target.closest('.row-action') || e.target.closest('.drag-handle')) return;
      selectStation(s.idx);
    });
    row.querySelector('.edit').addEventListener('click', e => { e.stopPropagation(); openEditSheet(s.idx); });

    attachDrag(row.querySelector('.drag-handle'), row, s.idx);
    list.appendChild(row);
  });
}

/* ── Drag-to-Reorder (Pointer Events, touch-tauglich) ── */
function attachDrag(handle, row, fromIdx) {
  handle.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    const list = $('station-list');
    let targetIdx = null, insertBefore = true;
    row.classList.add('dragging');
    row.style.pointerEvents = 'none';
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}

    const clearMarks = () => list.querySelectorAll('.station').forEach(el => el.classList.remove('drag-over-before', 'drag-over-after'));

    const onMove = ev => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.station');
      clearMarks();
      if (el && el !== row) {
        const rect = el.getBoundingClientRect();
        insertBefore = ev.clientY < rect.top + rect.height / 2;
        el.classList.add(insertBefore ? 'drag-over-before' : 'drag-over-after');
        targetIdx = parseInt(el.dataset.idx);
      } else {
        targetIdx = null;
      }
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      row.classList.remove('dragging');
      row.style.pointerEvents = '';
      clearMarks();
      if (targetIdx === null || isNaN(targetIdx) || targetIdx === fromIdx) return;
      let insertIdx = insertBefore ? targetIdx : targetIdx + 1;
      const moved = stations.splice(fromIdx, 1)[0];
      const adj = insertIdx > fromIdx ? insertIdx - 1 : insertIdx;
      stations.splice(adj, 0, moved);
      if (currentIdx === fromIdx) currentIdx = adj;
      else if (currentIdx > fromIdx && currentIdx <= adj) currentIdx--;
      else if (currentIdx < fromIdx && currentIdx >= adj) currentIdx++;
      saveData(); renderMyList();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
}

/* ── Add / Edit Sheet ── */
const backdrop = $('backdrop');
const addSheet = $('add-sheet');
const nowSheet = $('now-sheet');

function openSheet(sheet) {
  if (!sheet.classList.contains('on')) {
    // Eigener Verlaufseintrag: So schließt die Zurück-Taste das Fenster statt die App.
    if (!(history.state && history.state.sheet)) history.pushState({ sheet: true }, '');
    sheet.scrollTop = 0;
  }
  backdrop.classList.add('on');
  sheet.classList.add('on');
}
function closeSheets(fromBack) {
  if (fromBack !== true && history.state && history.state.sheet) history.back();
  backdrop.classList.remove('on');
  addSheet.classList.remove('on');
  nowSheet.classList.remove('on');
}
backdrop.addEventListener('click', closeSheets);
window.addEventListener('popstate', () => closeSheets(true));
document.querySelectorAll('.sheet-close').forEach(b => b.addEventListener('click', closeSheets));

// Nach unten wischen minimiert, sofern das Fenster ganz nach oben gescrollt ist.
[addSheet, nowSheet].forEach(sheet => {
  let startY = null, startX = 0, dy = 0;
  sheet.addEventListener('touchstart', e => {
    const free = sheet.scrollTop <= 0 || e.target.closest('.sheet-head');
    startY = free && e.touches.length === 1 && !e.target.closest('input, select') ? e.touches[0].clientY : null;
    startX = e.touches[0].clientX;
    dy = 0;
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (startY === null) return;
    dy = e.touches[0].clientY - startY;
    if (!sheet.classList.contains('dragging')) {
      if (dy < -6 || Math.abs(e.touches[0].clientX - startX) > Math.abs(dy) + 6) { startY = null; return; }
      if (dy < 8) return;
      sheet.classList.add('dragging');
    }
    e.preventDefault();
    sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  const end = () => {
    if (!sheet.classList.contains('dragging')) return;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    startY = null;
    if (dy > 90) closeSheets();
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', () => { dy = 0; end(); });
});

function fillGenreSelect(sel, selected) {
  sel.innerHTML = '';
  genres.forEach(g => {
    const o = document.createElement('option');
    o.value = g; o.textContent = g;
    if (g === selected) o.selected = true;
    sel.appendChild(o);
  });
}

function openAddSheet() {
  editingIdx = -1;
  $('add-title').textContent = 'Sender hinzufügen';
  $('add-submit').textContent = 'Hinzufügen';
  $('edit-delete-row').style.display = 'none';
  const f = $('add-form');
  f.reset();
  fillGenreSelect($('add-genre'), '');
  openSheet(addSheet);
}
function openEditSheet(idx) {
  editingIdx = idx;
  const s = stations[idx];
  $('add-title').textContent = 'Sender bearbeiten';
  $('add-submit').textContent = 'Speichern';
  $('edit-delete-row').style.display = 'flex';
  const f = $('add-form');
  f.elements.name.value = s.name || '';
  f.elements.url.value = s.url || '';
  f.elements.newgenre.value = '';
  fillGenreSelect($('add-genre'), s.genre);
  openSheet(addSheet);
}

$('add-open').addEventListener('click', openAddSheet);
$('add-cancel').addEventListener('click', closeSheets);

$('add-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  const name = f.elements.name.value.trim();
  const url  = f.elements.url.value.trim();
  const newg = f.elements.newgenre.value.trim();
  let genre  = f.elements.genre.value;
  if (!name || !url) return;
  if (newg) { genre = newg; if (!genres.includes(genre)) genres.push(genre); }

  if (editingIdx >= 0) {
    stations[editingIdx].name = name;
    stations[editingIdx].url = url;
    stations[editingIdx].genre = genre;
    toast('Gespeichert');
  } else {
    stations.push({ name, url, genre });
    toast('Sender hinzugefügt');
  }
  saveData(); renderGenreBar(); renderMyList();
  const addedIdx = editingIdx >= 0 ? editingIdx : stations.length - 1;
  closeSheets();
  if (editingIdx < 0) selectStation(addedIdx);
  editingIdx = -1;
});

$('edit-delete').addEventListener('click', () => {
  if (editingIdx < 0) return;
  const idx = editingIdx;
  if (idx === currentIdx) {
    audio.pause(); audio.src = ''; playing = false; currentIdx = -1; currentUrl = '';
    setNowPlaying('', ''); setStatus('', '–'); updatePlayBtn();
  } else if (idx < currentIdx) currentIdx--;
  stations.splice(idx, 1);
  saveData(); renderGenreBar(); renderMyList();
  closeSheets();
  editingIdx = -1;
  toast('Sender gelöscht');
});

/* ── Now Playing Sheet öffnen ── */
nowBar.addEventListener('click', openNowSheet);

/* ============================================================
   ENTDECKEN
   ============================================================ */
const GENRES = [
  { label: 'Alle',        tag: ''           },
  { label: 'Top',         tag: '__top__'    },
  { label: 'DJ Sets',     tag: '__djsets__' },
  { label: 'Electronic',  tag: 'electronic' },
  { label: 'Techno',      tag: 'techno'     },
  { label: 'House',       tag: 'house'      },
  { label: 'Ambient',     tag: 'ambient'    },
  { label: 'Jazz',        tag: 'jazz'       },
  { label: 'Blues',       tag: 'blues'      },
  { label: 'Soul / Funk', tag: 'soul'       },
  { label: 'Klassik',     tag: 'classical'  },
  { label: 'Pop',         tag: 'pop'        },
  { label: 'Rock',        tag: 'rock'       },
  { label: 'Metal',       tag: 'metal'      },
  { label: 'Hip-Hop',     tag: 'hip-hop'    },
  { label: 'Reggae',      tag: 'reggae'     },
  { label: 'Dance',       tag: 'dance'      },
  { label: 'Folk',        tag: 'folk'       },
  { label: 'Country',     tag: 'country'    },
  { label: 'News',        tag: 'news'       },
  { label: 'Sport',       tag: 'sports'     },
];

const DJ_GENRES = [
  { id: '',                 label: 'Beliebt' },
  { id: 'livestreams',      label: '🔴 Live jetzt' },
  { id: 'house',            label: 'House' },
  { id: 'techhouse',        label: 'Tech House' },
  { id: 'deephouse',        label: 'Deep House' },
  { id: 'progressivehouse', label: 'Progressive House' },
  { id: 'organichouse',     label: 'Organic House' },
  { id: 'techno',           label: 'Techno' },
  { id: 'dubtechno',        label: 'Dub Techno' },
  { id: 'trance',           label: 'Trance' },
  { id: 'psytrance',        label: 'Psytrance' },
  { id: 'drumandbass',      label: 'Drum & Bass' },
  { id: 'dubstep',          label: 'Dubstep' },
  { id: 'electro',          label: 'Electro' },
  { id: 'edm',              label: 'EDM' },
  { id: 'ambient',          label: 'Ambient' },
  { id: 'downtempo',        label: 'Downtempo' },
  { id: 'lofi',             label: 'Lo-Fi' },
  { id: 'disco',            label: 'Disco' },
  { id: 'funk',             label: 'Funk' },
  { id: 'soul',             label: 'Soul' },
  { id: 'hiphop',           label: 'Hip Hop' },
  { id: 'trap',             label: 'Trap' },
  { id: 'raggae',           label: 'Reggae' },
  { id: 'dub',              label: 'Dub' },
  { id: 'jazz',             label: 'Jazz' },
  { id: 'classical',        label: 'Klassik' },
];

let activeDiscoverTag = '';
let discoverMode = 'pop';   // pop = beliebt, trend = im Aufwind, gem = Geheimtipps

function populateDjGenres() {
  const sel = $('f-djgenre');
  if (sel.options.length) return;
  DJ_GENRES.forEach(g => { const o = document.createElement('option'); o.value = g.id; o.textContent = g.label; sel.appendChild(o); });
}

function renderGenreChips() {
  const wrap = $('genre-chips');
  wrap.innerHTML = '';
  GENRES.forEach(g => {
    const btn = document.createElement('button');
    btn.className = 'chip' + (g.tag === activeDiscoverTag ? ' active' : '');
    btn.textContent = g.label;
    btn.addEventListener('click', () => {
      activeDiscoverTag = g.tag;
      renderGenreChips();
      const isDj = activeDiscoverTag === '__djsets__';
      $('f-country').style.display = isDj ? 'none' : '';
      $('f-djgenre').style.display = isDj ? '' : 'none';
      $('dj-hint').style.display = isDj ? 'block' : 'none';
      $('discover-mode').style.display = isDj ? 'none' : '';
      $('f-network').placeholder = isDj ? 'DJ suchen…' : 'Sender / Netzwerk suchen…';
      if (isDj) populateDjGenres(); else updateCountryList();
      searchStations();
    });
    wrap.appendChild(btn);
  });
}

// Eigene Variable statt select.value: Die Liste wird beim Genre-Wechsel neu aufgebaut.
let activeCountry = '', countryRun = 0;
async function updateCountryList() {
  const cSel = $('f-country');
  const run = ++countryRun;
  const options = [];
  try {
    if (!activeDiscoverTag || activeDiscoverTag === '__top__') {
      const countries = await radioApi('countries?hidebroken=true&order=name&limit=300');
      countries.filter(c => c.stationcount > 0).forEach(c => {
        const o = document.createElement('option');
        o.value = c.iso_3166_1;
        o.textContent = `${c.name} (${c.stationcount})`;
        options.push(o);
      });
    } else {
      const sts = await radioApi(`stations/search?tag=${encodeURIComponent(activeDiscoverTag)}&hidebroken=true&limit=3000`);
      const counts = {}, names = {};
      sts.forEach(s => {
        if (!s.countrycode) return;
        counts[s.countrycode] = (counts[s.countrycode] || 0) + 1;
        if (s.country) names[s.countrycode] = s.country;
      });
      Object.entries(counts)
        .sort((a, b) => (names[a[0]] || '').localeCompare(names[b[0]] || ''))
        .forEach(([code, count]) => {
          const o = document.createElement('option');
          o.value = code;
          o.textContent = `${names[code] || code} (${count})`;
          options.push(o);
        });
    }
  } catch (e) { return; }
  if (run !== countryRun) return;   // inzwischen anderes Genre gewählt
  // Gewähltes Land auch dann behalten, wenn es im neuen Genre keine Sender hat.
  if (activeCountry && !options.some(o => o.value === activeCountry)) {
    const o = document.createElement('option');
    o.value = activeCountry;
    o.textContent = `${countryName({ countrycode: activeCountry }) || activeCountry} (0)`;
    options.unshift(o);
  }
  const all = document.createElement('option');
  all.value = ''; all.textContent = '🌍 Alle Länder';
  cSel.replaceChildren(all, ...options);
  cSel.value = activeCountry;
}

let discoverRun = 0;
async function searchStations() {
  const run = ++discoverRun;
  const btn = $('search-btn');
  const network = $('f-network').value.trim();
  const statusD = $('discover-status');
  const list = $('discover-list');

  btn.disabled = true; btn.textContent = '…';
  statusD.textContent = '';
  list.innerHTML = '<div class="empty-msg">Lade…</div>';

  if (activeDiscoverTag === '__djsets__') {
    await searchDjSets(network);
    btn.disabled = false; btn.textContent = 'Suchen';
    return;
  }

  const country = activeCountry;
  const isTop = activeDiscoverTag === '__top__';
  // Bei der Suche nach einem Namen alle Treffer zeigen, nicht nur aufstrebende o. Ä.
  const mode = network ? 'pop' : discoverMode;
  const params = new URLSearchParams({ hidebroken: 'true', order: 'votes', reverse: 'true', limit: '120' });
  if (mode === 'trend') { params.set('order', 'clicktrend'); params.set('limit', '300'); }
  if (mode === 'gem')   { params.set('bitrateMin', '128');   params.set('limit', '500'); }
  // Nur Sender, die über HTTPS senden — alles andere blockiert der Browser.
  if (PAGE_IS_HTTPS) params.set('is_https', 'true');
  if (country) params.set('countrycode', country);
  if (activeDiscoverTag && !isTop) params.set('tag', activeDiscoverTag);
  if (network) params.set('name', network);

  try {
    const found = await radioApi(`stations/search?${params}`);
    if (run !== discoverRun) return;   // inzwischen anders gefiltert
    const results = network ? found : rankStations(found, mode);
    btn.disabled = false; btn.textContent = 'Suchen';
    renderDiscoverList(results, mode);
    statusD.textContent = results.length ? `${results.length} Sender` : 'Keine Sender gefunden';
  } catch (e) {
    if (run !== discoverRun) return;
    btn.disabled = false; btn.textContent = 'Suchen';
    list.innerHTML = '<div class="empty-msg">Verbindungsfehler.<br>Bitte Internetverbindung prüfen und erneut versuchen.</div>';
  }
}

function renderDiscoverList(results, mode) {
  const list = $('discover-list');
  list.innerHTML = '';
  if (!results.length) { list.innerHTML = '<div class="empty-msg">Keine Sender gefunden</div>'; return; }
  // Bei „Alle"/„Top" das passendste Genre des Senders statt des Chip-Namens zeigen.
  const chipLabel = activeDiscoverTag && activeDiscoverTag !== '__top__'
    ? GENRES.find(g => g.tag === activeDiscoverTag)?.label : '';
  results.forEach(r => {
    if (!stationUrls(r).url) return;
    const extra = mode === 'trend' ? '↑ ' + r.clicktrend : mode === 'gem' ? '★ ' + r.votes : '';
    list.appendChild(stationRow(r, list, chipLabel || bestGenre(r), extra));
  });
}

function formatDuration(secs) {
  if (!secs) return '';
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

async function searchDjSets(query) {
  const statusD = $('discover-status');
  const list = $('discover-list');
  const genre = $('f-djgenre').value;
  try {
    let path;
    if (query) {
      path = `search/?t=${encodeURIComponent(query)}${genre && genre !== 'livestreams' ? `&category=${genre}` : ''}&page=1&count=40`;
    } else if (genre === 'livestreams') {
      path = `categories/livestreams/?page=1&count=40`;
    } else if (genre) {
      path = `feed/?type=popular&category=${genre}&page=1&count=40`;
    } else {
      path = `feed/?type=popular&page=1&count=40`;
    }
    const results = await hearthisApi(path);
    if (!Array.isArray(results) || !results.length) {
      list.innerHTML = '<div class="empty-msg">Keine DJ Sets gefunden</div>';
      statusD.textContent = '';
      return;
    }
    const isLive = genre === 'livestreams';
    list.innerHTML = '';
    results.forEach(r => {
      if (!r.stream_url) return;
      const isActive = currentStreamUrl === r.stream_url;
      const duration = isLive ? '🔴 LIVE' : (r.duration ? formatDuration(parseInt(r.duration)) : '');
      const g = r.genre || r.tag_list || '';
      const div = document.createElement('div');
      div.className = 'station' + (isActive ? ' active' : '');
      div.innerHTML = `
        <div class="station-dot"></div>
        <div class="station-info">
          <div class="station-name">${esc(r.title || r.user?.username || '–')}</div>
          <div class="station-sub">${esc(r.user?.username || '')}${r.user?.username && (duration || g) ? ' · ' : ''}${esc(duration)}${duration && g ? ' · ' : ''}${esc(g)}</div>
        </div>
        <button class="row-action add" title="Zu meinen Sendern" aria-label="Hinzufügen">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        </button>`;
      div.addEventListener('click', e => {
        if (e.target.closest('.row-action')) return;
        document.querySelectorAll('#discover-list .station').forEach(el => el.classList.remove('active'));
        div.classList.add('active');
        playDj(r.title || r.user?.username || '–', r.stream_url, g, isLive);
      });
      div.querySelector('.add').addEventListener('click', e => {
        e.stopPropagation();
        const name = r.title || r.user?.username || 'DJ Set';
        if (!stations.some(s => s.url === r.stream_url)) {
          stations.push({ name, url: r.stream_url, genre: g || 'DJ Set' });
          saveData(); renderGenreBar(); renderMyList();
          toast('Zu „Meine Sender" hinzugefügt');
        } else { toast('Schon in deiner Liste'); }
        const b = div.querySelector('.add');
        b.classList.add('added');
        b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
      });
      list.appendChild(div);
    });
    statusD.textContent = `${results.length} DJ Sets`;
  } catch (e) {
    list.innerHTML = '<div class="empty-msg">hearthis.at ist im Browser leider nicht direkt erreichbar (CORS).<br>DJ Sets funktionieren derzeit nur in der Desktop-App.</div>';
    statusD.textContent = '';
  }
}

$('search-btn').addEventListener('click', searchStations);
document.querySelectorAll('#discover-mode button').forEach(b => b.addEventListener('click', () => {
  discoverMode = b.dataset.mode;
  document.querySelectorAll('#discover-mode button').forEach(x => x.classList.toggle('active', x === b));
  $('f-network').value = '';
  searchStations();
}));
$('f-network').addEventListener('keydown', e => { if (e.key === 'Enter') { e.target.blur(); searchStations(); } });
$('f-country').addEventListener('change', e => { activeCountry = e.target.value; searchStations(); });
$('f-djgenre').addEventListener('change', searchStations);

/* ============================================================
   NEUE SENDER FINDEN: Aufräumen, Zapp, Ähnliche Sender, Herz
   ============================================================ */
// Werbekopien im Verzeichnis: derselbe Stream unter reißerischen Namen.
const SPAM_NAME = /^\s*[#*_>+=~\-–•|]|^\s*0\s?R\s|\|\||\btop\s?\d{2,}|charts.*charts/i;
// Reine KI-Musik und Sender, die sich fast jedes Genre eintragen, nicht vorschlagen.
const AI_NAME = /\bAI\b|\bKI\b|suno/;
const MAX_TAGS = 12;
const isSuggestable = (r) => !AI_NAME.test(r.name || '') && tagList(r).length <= MAX_TAGS;
const VAGUE_TAGS = /^(music|musik|radio|online|live|internet|web ?radio|fm|am|mp3|aac|hits?|various|variety|24\/7|free|non-?stop|stream(ing)?|public radio|community( radio)?|entertainment|entretenimiento|estación|local.*|.*español.*|\d.*)$/i;
// Allgemeine Genres erst nehmen, wenn nichts Genaueres passt.
const BROAD_TAGS = ['electronic', 'dance', 'pop'];

const baseUrl = (u) => String(u || '').split('?')[0].replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
const tagList = (r) => String(r.tags || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);

let regionNames = null;
try { regionNames = new Intl.DisplayNames(['de'], { type: 'region' }); } catch (e) {}
function countryName(r) {
  try { return (r.countrycode && regionNames && regionNames.of(r.countrycode.toUpperCase())) || r.country || ''; }
  catch (e) { return r.country || ''; }
}

function stationUrls(r) {
  // url_resolved ist die echte Stream-Adresse; url ist oft nur eine Playlist (.pls/.m3u).
  const all = [r.url_resolved, r.url].filter(Boolean);
  return { all, url: all.find(u => !isPlaylist(u)) || all[0] || '' };
}
function bestGenre(r) {
  const tags = tagList(r);
  const known = GENRES.filter(g => tags.includes(g.tag));
  const hit = known.find(g => !BROAD_TAGS.includes(g.tag)) || known[0];
  return hit ? hit.label : (tags.find(t => !VAGUE_TAGS.test(t)) || '');
}
// Entfernt Spam und mehrfach eingetragene Streams.
function cleanStations(results) {
  const seen = new Set();
  return results.filter(r => {
    const key = baseUrl(stationUrls(r).url);
    if (!key || seen.has(key) || SPAM_NAME.test(r.name || '')) return false;
    seen.add(key);
    return true;
  });
}
function rankStations(results, mode) {
  const clean = cleanStations(results);
  if (mode === 'trend') {
    // Zuwachs im Verhältnis zur Größe, sonst gewinnen immer die großen Sender.
    const score = r => r.clicktrend / Math.sqrt(r.clickcount + 10);
    return clean.filter(r => isSuggestable(r) && r.clicktrend >= 2 && (!r.bitrate || r.bitrate >= 64)).sort((a, b) => score(b) - score(a)).slice(0, 60);
  }
  if (mode === 'gem') {
    // Gute Bewertungen bei wenig Hörern.
    const score = r => r.votes / (r.clickcount + 8);
    return clean.filter(r => isSuggestable(r) && r.votes >= 2 && r.clickcount >= 1 && r.clickcount <= 60)
      .sort((a, b) => score(b) - score(a)).slice(0, 60);
  }
  return clean.slice(0, 80);
}

const PLUS_SVG  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

const isSaved = (url) => stations.some(s => s.url === url);
function saveStation(name, url, genre) {
  if (isSaved(url)) return false;
  if (genre && !genres.includes(genre)) genres.push(genre);
  stations.push({ name, url, genre });
  saveData(); renderGenreBar(); renderMyList(); updateHeart();
  return true;
}

// Eine Senderzeile für „Entdecken" und „Ähnliche Sender".
function stationRow(r, list, genreLabel, extra) {
  const { all, url } = stationUrls(r);
  const div = document.createElement('div');
  div.className = 'station' + (currentStreamUrl === url ? ' active' : '');
  div.innerHTML = `
    <div class="station-dot"></div>
    <div class="station-info">
      <div class="station-name">${esc(r.name)}</div>
      <div class="station-sub">${esc([extra, countryName(r), genreLabel, r.bitrate ? r.bitrate + ' kbps' : ''].filter(Boolean).join(' · '))}</div>
    </div>
    <button class="row-action add" title="Zu meinen Sendern" aria-label="Hinzufügen">${isSaved(url) ? CHECK_SVG : PLUS_SVG}</button>`;
  const add = div.querySelector('.add');
  add.classList.toggle('added', isSaved(url));
  div.addEventListener('click', e => {
    if (e.target.closest('.row-action')) return;
    list.querySelectorAll('.station').forEach(el => el.classList.remove('active'));
    div.classList.add('active');
    playExternal(r.name, url, genreLabel, all, r);
  });
  add.addEventListener('click', e => {
    e.stopPropagation();
    toast(saveStation(r.name, url, genreLabel) ? 'Zu „Meine Sender" hinzugefügt' : 'Schon in deiner Liste');
    add.classList.add('added');
    add.innerHTML = CHECK_SVG;
  });
  return div;
}

/* ── Herz: laufenden Sender merken ── */
let heartedUrl = '';   // zuletzt per Herz gemerkt → nochmal tippen macht es rückgängig
function updateHeart() {
  const b = $('np-heart');
  b.style.display = currentStreamUrl ? '' : 'none';
  const saved = isSaved(currentStreamUrl);
  b.classList.toggle('on', saved);
  b.setAttribute('aria-pressed', String(saved));
}
$('np-heart').addEventListener('click', () => {
  const url = currentStreamUrl;
  if (!url) return;
  if (saveStation(npName.textContent, url, npSheetGenre.textContent)) {
    heartedUrl = url;
    toast('Zu „Meine Sender" hinzugefügt');
  } else if (heartedUrl === url) {
    const i = stations.findIndex(s => s.url === url);
    stations.splice(i, 1);
    if (i === currentIdx) currentIdx = -1; else if (i < currentIdx) currentIdx--;
    heartedUrl = '';
    saveData(); renderGenreBar(); renderMyList(); updateHeart();
    toast('Wieder entfernt');
  } else {
    toast('Schon in deiner Liste');
  }
});

/* ── Zapp: zufällige Sender ── */
const MOODS = [
  { id: 'club',  label: 'Techno & House',    tags: ['techno', 'house', 'deep house', 'minimal', 'tech house'] },
  { id: 'chill', label: 'Chill & Ambient',   tags: ['chillout', 'ambient', 'downtempo', 'lounge', 'lofi'] },
  { id: 'dub',   label: 'Dub & Reggae',      tags: ['dub', 'reggae', 'dub techno', 'dancehall'] },
  { id: 'bass',  label: 'Drum & Bass',       tags: ['drum and bass', 'dnb', 'jungle', 'dubstep'] },
  { id: 'soul',  label: 'Jazz, Soul & Funk', tags: ['jazz', 'soul', 'funk', 'blues'] },
  { id: 'indie', label: 'Indie & Rock',      tags: ['indie', 'alternative', 'rock', 'indie rock'] },
  { id: 'all',   label: 'Alles',             tags: [''] },
];
const ZAPP_TIMEOUT_MS = 10000, ZAPP_MAX_FAILS = 6;
let zappMood = 'club', zappPool = [], zappLoading = null, zappSeen = new Set();
let zappHistory = [], zappPos = -1;
let zappRun = 0;
let zappMode = false, zappPending = false, zappFails = 0, zappTimer = null;

function loadZappPool() {
  if (zappLoading) return zappLoading;
  const mood = zappMood;
  const tags = MOODS.find(m => m.id === mood).tags;
  const job = Promise.allSettled(tags.map(tag => {
    const p = new URLSearchParams({ hidebroken: 'true', order: 'random', limit: tag ? '30' : '100' });
    if (PAGE_IS_HTTPS) p.set('is_https', 'true');
    if (tag) { p.set('tag', tag); p.set('tagExact', 'true'); }
    return radioApi(`stations/search?${p}`);
  })).then(res => {
    if (mood !== zappMood) return;   // Stimmung wurde inzwischen gewechselt
    const fresh = cleanStations(res.flatMap(x => x.status === 'fulfilled' ? x.value : []))
      .filter(r => isSuggestable(r) && !zappSeen.has(baseUrl(stationUrls(r).url)) && !isSaved(stationUrls(r).url) && (!r.bitrate || r.bitrate >= 96));
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    zappPool = zappPool.concat(fresh);
  }).finally(() => { if (zappLoading === job) zappLoading = null; });
  zappLoading = job;
  return job;
}
function zappPlay(r) {
  const { all, url } = stationUrls(r);
  playExternal(r.name, url, bestGenre(r), all, r);
  zappMode = true;
  zappPending = true;
  clearTimeout(zappTimer);
  zappTimer = setTimeout(zappFailed, ZAPP_TIMEOUT_MS);
}
async function zapp() {
  const run = ++zappRun;
  if (!zappPool.length) {
    setStatus('loading', 'Suche Sender…');
    await loadZappPool();
    if (run !== zappRun) return;   // inzwischen etwas anderes gewählt
  }
  const r = zappPool.shift();
  if (!r) {
    zappSeen.clear();
    cancelZapp();
    setStatus('error', 'Keine Sender gefunden');
    return;
  }
  zappSeen.add(baseUrl(stationUrls(r).url));
  if (zappPool.length < 8) loadZappPool();
  zappHistory.push(r);
  zappPos = zappHistory.length - 1;
  zappPlay(r);
}
// Sender liefert nichts → automatisch weiter, aber nicht endlos.
function zappFailed() {
  if (!zappPending) return;
  zappPending = false;
  clearTimeout(zappTimer);
  zappHistory.splice(zappPos, 1);
  if (++zappFails >= ZAPP_MAX_FAILS) {
    zappFails = 0;
    stopPlayback();
    setStatus('error', 'Gerade kein Sender erreichbar');
    return;
  }
  zapp();
}
function cancelZapp() {
  zappRun++;
  zappMode = false;
  zappPending = false;
  clearTimeout(zappTimer);
}
// Wird von setStatus aufgerufen: Ton da → fertig, Fehler → nächster Sender.
function zappOnStatus(cls) {
  if (!zappPending) return;
  if (cls === 'playing') { zappPending = false; zappFails = 0; clearTimeout(zappTimer); }
  else if (cls === 'error') setTimeout(zappFailed, 0);
}
function zappNext() {
  if (zappPos < zappHistory.length - 1) zappPlay(zappHistory[++zappPos]);
  else { zappFails = 0; zapp(); }
}
function zappPrev() {
  if (zappPos > 0) zappPlay(zappHistory[--zappPos]);
  else toast('Das war der erste Zapp');
}
function startZapp() { zappFails = 0; openNowSheet(); zapp(); }

MOODS.forEach(m => {
  const o = document.createElement('option');
  o.value = m.id; o.textContent = m.label;
  $('zapp-mood').appendChild(o);
});
try {
  const saved = localStorage.getItem('zapp_mood');
  if (MOODS.some(m => m.id === saved)) zappMood = saved;
} catch (e) {}
$('zapp-mood').value = zappMood;
$('zapp-mood').addEventListener('change', e => {
  zappMood = e.target.value;
  zappPool = [];
  zappLoading = null;
  try { localStorage.setItem('zapp_mood', zappMood); } catch (err) {}
  loadZappPool();
});
$('zapp-open').addEventListener('click', startZapp);
$('zapp-btn').addEventListener('click', () => { zappFails = 0; zapp(); });

/* ── Ähnliche Sender ── */
let currentMeta = null;      // Verzeichniseintrag des laufenden Senders, falls bekannt
let similarFor = '', similarRun = 0;
// Genre-Namen aus „Meine Sender", die im Verzeichnis anders heißen.
const GENRE_TO_TAG = {
  'klassik': 'classical', 'drum & bass': 'drum and bass', 'funk / indie': 'funk', 'soul / funk': 'soul',
  'melodic house': 'melodic techno', 'deep mix': 'deep house', 'sport': 'sports', 'mix': 'eclectic', 'sonstige': '', 'dj set': 'dj sets',
};

function openNowSheet() { openSheet(nowSheet); loadSimilar(); }
function onStationChanged() {
  updateHeart();
  if (nowSheet.classList.contains('on')) loadSimilar();
}
async function lookupMeta(url) {
  try {
    const hits = await radioApi(`stations/byurl?${new URLSearchParams({ url })}`);
    return hits.sort((a, b) => b.clickcount - a.clickcount)[0] || null;
  } catch (e) { return null; }
}
async function loadSimilar() {
  const url = currentStreamUrl;
  if (!url || url === similarFor) return;
  similarFor = url;
  const run = ++similarRun;
  const box = $('similar'), list = $('similar-list');
  box.style.display = '';
  list.innerHTML = '<div class="empty-msg">Suche…</div>';
  const genre = npSheetGenre.textContent.toLowerCase();

  const meta = currentMeta || await lookupMeta(url);
  if (run !== similarRun) return;
  let tags = meta ? tagList(meta).filter(t => !VAGUE_TAGS.test(t)) : [];
  const own = genre in GENRE_TO_TAG ? GENRE_TO_TAG[genre] : genre;
  // Das angezeigte Genre führt, danach bekannte Genres, dann der Rest.
  const known = t => GENRES.some(g => g.tag === t);
  tags = tags.filter(t => t !== own).sort((a, b) => known(b) - known(a));
  if (tags.length > MAX_TAGS) tags = [];
  if (own) tags.unshift(own);
  // Genaue Genres zuerst; allgemeine nur, wenn sonst nichts da ist.
  const precise = tags.filter(t => !BROAD_TAGS.includes(t));
  tags = (precise.length ? precise : tags).slice(0, 4);

  const res = await Promise.allSettled(tags.map(tag => {
    const p = new URLSearchParams({ hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '60', tag, tagExact: 'true' });
    // Wortsender nur aus demselben Land (unbekannt → Deutschland), sonst versteht man sie nicht.
    if (/^(news|sports|talk)$/.test(own)) p.set('countrycode', (meta && meta.countrycode) || 'DE');
    if (PAGE_IS_HTTPS) p.set('is_https', 'true');
    return radioApi(`stations/search?${p}`);
  }));
  if (run !== similarRun) return;
  if (tags.length && res.every(x => x.status === 'rejected')) {
    similarFor = '';   // beim nächsten Öffnen erneut versuchen
    list.innerHTML = '<div class="empty-msg">Keine Verbindung zum Verzeichnis</div>';
    return;
  }
  const score = r => {
    const t = tagList(r);
    // Durch die Tag-Anzahl teilen: Wer alles angibt, passt nicht zu allem.
    const hits = tags.reduce((sum, x) => sum + (t.includes(x) ? (x === own ? 2 : 1) : 0), 0);
    return hits / Math.sqrt(Math.max(t.length, 2))
      + (meta && meta.countrycode && r.countrycode === meta.countrycode ? 0.15 : 0)
      + Math.log10(r.clickcount + 1) * 0.12;
  };
  const perHost = {};
  const picks = cleanStations(res.flatMap(x => x.status === 'fulfilled' ? x.value : []))
    .filter(r => isSuggestable(r) && baseUrl(stationUrls(r).url) !== baseUrl(url) && !isSaved(stationUrls(r).url)
      && (!r.bitrate || r.bitrate >= 64) && r.name.trim() !== npName.textContent.trim()
      && (!meta || r.name.trim() !== meta.name.trim()))
    .sort((a, b) => score(b) - score(a))
    .filter(r => {   // höchstens zwei Sender vom selben Anbieter
      const host = baseUrl(stationUrls(r).url).split(/[/:]/)[0].split('.').slice(-2).join('.');
      perHost[host] = (perHost[host] || 0) + 1;
      return perHost[host] <= 2;
    })
    .slice(0, 8);
  list.innerHTML = picks.length ? '' : '<div class="empty-msg">Nichts Ähnliches gefunden</div>';
  picks.forEach(r => list.appendChild(stationRow(r, list, bestGenre(r))));
}
$('similar-list').addEventListener('click', e => {
  if (e.target.closest('.station') && !e.target.closest('.row-action')) nowSheet.scrollTo({ top: 0, behavior: 'smooth' });
});

/* ── Keyboard (optional, für BT-Tastaturen) ── */
document.addEventListener('keydown', e => {
  const t = e.target.tagName;
  if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowRight' || e.code === 'ArrowDown') { e.preventDefault(); nextStation(); }
  else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') { e.preventDefault(); prevStation(); }
});

/* ── Toast ── */
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1900);
}

/* ── Install Hint (iOS) ── */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredPrompt = e;
});
function maybeShowIosInstallHint() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isIOS && !standalone) {
    let dismissed = false;
    try { dismissed = localStorage.getItem('ios_install_dismissed') === '1'; } catch (e) {}
    if (!dismissed) setTimeout(() => $('install-hint').classList.add('on'), 2500);
  }
}
$('ih-close').addEventListener('click', () => {
  $('install-hint').classList.remove('on');
  try { localStorage.setItem('ios_install_dismissed', '1'); } catch (e) {}
});

/* ── Volume-Hinweis iOS ── */
if (isIOS) {
  $('vol-note').textContent = 'Auf dem iPhone wird die Lautstärke über die Hardware-Tasten geregelt.';
}

/* ── Service Worker ── */
// Service Worker nur im Browser (PWA) — in der App wird nichts offline gecacht.
if ('serviceWorker' in navigator && !TAURI) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

/* ── Init ── */
const APP_VERSION = '21';
$('app-version').textContent = 'Version ' + APP_VERSION;
loadData();
renderGenreBar();
renderMyList();
if (!NATIVE) setupMediaSession();
// Läuft der native Player noch aus einer früheren Sitzung, Zustand übernehmen.
if (NATIVE) startNativePoll();

/* ── Sender aus der Mac-App ──
   scripts/sender-vom-mac.py legt sie vor dem Android-Build als my-stations.json ab. */
async function importMacStations() {
  if (!TAURI) return;
  let list;
  try { list = await (await fetch('my-stations.json')).json(); } catch (e) { return; }   // keine Datei mitgebaut
  if (!Array.isArray(list)) return;
  let done = [];
  try { done = JSON.parse(localStorage.getItem('radio_imported') || '[]'); } catch (e) {}
  // Schon einmal übernommene nicht erneut einfügen, damit Gelöschtes gelöscht bleibt.
  const fresh = list.filter(s => s.name && s.url && !done.includes(s.url) && !isSaved(s.url));
  try { localStorage.setItem('radio_imported', JSON.stringify([...new Set([...done, ...list.map(s => s.url)])])); } catch (e) { return; }
  if (!fresh.length) return;
  stations.unshift(...fresh.map(s => ({ name: s.name, url: s.url, genre: s.genre || '' })));
  fresh.forEach(s => { if (s.genre && !genres.includes(s.genre)) genres.push(s.genre); });
  if (currentIdx >= 0) { currentIdx += fresh.length; saveLastPlayed(currentIdx); }
  saveData(); renderGenreBar(); renderMyList();
  toast(`${fresh.length} Sender vom Mac übernommen`);
}
importMacStations();

/* ── Klangverbesserung (nur nativer Android-Player) ── */
function loadSoundLevel() {
  try { const v = parseInt(localStorage.getItem('sound_level')); return isNaN(v) ? 2 : v; } catch (e) { return 2; }
}
function setSoundLevel(level) {
  try { localStorage.setItem('sound_level', String(level)); } catch (e) {}
  document.querySelectorAll('#sound-seg button').forEach(b => b.classList.toggle('active', parseInt(b.dataset.level) === level));
  if (NATIVE) nativeCall('setSound', { level }).catch(() => {});
}
if (NATIVE) {
  $('sound-row').style.display = '';
  document.querySelectorAll('#sound-seg button').forEach(b =>
    b.addEventListener('click', () => setSoundLevel(parseInt(b.dataset.level))));
  setSoundLevel(loadSoundLevel());
  // Regler und Player gleichziehen; ohne gespeicherten Wert volle Lautstärke.
  let volume = null;
  try { volume = localStorage.getItem('volume'); } catch (e) {}
  volumeEl.value = volume ?? 1;
  nativeCall('setVolume', { volume: parseFloat(volumeEl.value) }).catch(() => {});
}
renderGenreChips();
updateCountryList().then(searchStations);
loadZappPool();
applyVolume();
maybeShowIosInstallHint();

// Zuletzt gespielten Sender wiederherstellen (nur anzeigen, nicht autoplay —
// Browser blockieren Autoplay ohne Nutzerinteraktion).
try {
  const lastIdx = parseInt(localStorage.getItem('radio_last') ?? '-1');
  if (lastIdx >= 0 && lastIdx < stations.length) {
    currentIdx = lastIdx;
    const s = stations[lastIdx];
    currentUrl = s.url;
    currentStreamUrl = s.url;
    setNowPlaying(s.name, s.genre);
    setStatus('', 'Bereit — tippe ▶');
    updatePlayBtn();
    renderMyList();
  }
} catch (e) {}
