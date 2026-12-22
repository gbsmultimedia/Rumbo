// Radio por internet con una rueda de estilos (noticias, pop, rock…).
// Las emisoras salen de Radio Browser (radio-browser.info), una base de datos abierta y
// comunitaria con decenas de miles de emisoras de todo el mundo. Mientras habla el
// navegador, la radio baja de volumen y luego vuelve a subir.

const SERVERS = ['de1', 'fi1', 'de2', 'nl1', 'at1'].map((s) => `https://${s}.api.radio-browser.info`);
let server = SERVERS[Math.floor(Math.random() * 2)];

const I = {
  news: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 13h7M7 16h4',
  sport: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5l3.8 2.8-1.5 4.5H9.7l-1.5-4.5zM12 3v4.5M21 10.3l-5.2 0M3 10.3h5.2M17.5 19.5l-3.2-4.7M6.5 19.5l3.2-4.7',
  pop: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  rock: 'M13 2 5 13h6l-1 9 8-11h-6z',
  retro: 'M3 6h18v12H3zM7 18l2-4h6l2 4M8 10.5h.01M16 10.5h.01M10.5 10.5h3',
  elec: 'M2 12h3l2-6 3 12 3-9 2 3h7',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  note: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  keys: 'M3 5h18v14H3zM7.5 5v9M12 5v9M16.5 5v9M7.5 14v5M12 14v5M16.5 14v5',
  wave: 'M2 15c3 0 3-3 6-3s3 3 6 3 3-3 6-3M2 19c3 0 3-3 6-3s3 3 6 3 3-3 6-3M15 4a4 4 0 1 0 4 4',
  flame: 'M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-3 3-5 5-5 8a7 7 0 0 0 7 7z'
};

export const GENRES = [
  { id: 'noticias', name: 'Noticias', tags: ['news', 'noticias'], icon: I.news },
  { id: 'deportes', name: 'Deportes', tags: ['sports', 'deportes'], icon: I.sport },
  { id: 'pop', name: 'Pop', tags: ['pop', 'top 40'], icon: I.pop },
  { id: 'rock', name: 'Rock', tags: ['rock', 'classic rock'], icon: I.rock },
  { id: 'clasicos', name: 'Clásicos', tags: ['80s', '90s', 'oldies'], icon: I.retro },
  { id: 'electronica', name: 'Electrónica', tags: ['electronic', 'dance', 'house'], icon: I.elec },
  { id: 'hiphop', name: 'Hip-hop', tags: ['hip hop', 'hiphop', 'rap'], icon: I.mic },
  { id: 'latina', name: 'Latina', tags: ['latin', 'reggaeton', 'salsa'], icon: I.sun },
  { id: 'jazz', name: 'Jazz y soul', tags: ['jazz', 'soul', 'blues'], icon: I.note },
  { id: 'clasica', name: 'Clásica', tags: ['classical', 'clasica'], icon: I.keys },
  { id: 'chill', name: 'Chill', tags: ['chillout', 'lounge', 'ambient'], icon: I.wave },
  { id: 'metal', name: 'Metal', tags: ['metal', 'hard rock'], icon: I.flame }
];

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

async function api(path) {
  let lastErr;
  for (let i = 0; i < SERVERS.length; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(server + path, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      lastErr = e;
      server = SERVERS[(SERVERS.indexOf(server) + 1) % SERVERS.length];
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr;
}

// Las emisoras HLS (.m3u8) solo si el navegador las sabe reproducir; y solo https
// (la app va por https y el navegador bloquearía el audio sin cifrar).
const audio = new Audio();
audio.preload = 'none';
const canHls = !!audio.canPlayType('application/vnd.apple.mpegurl');

function usable(s) {
  return s.url_resolved && s.url_resolved.startsWith('https://') && (canHls || !s.hls) && s.lastcheckok !== 0;
}

const cache = new Map();
async function stationsFor(genre, cc) {
  const key = genre.id + '|' + cc;
  if (cache.has(key)) return cache.get(key);
  const q = (tag, country) => api(`/json/stations/search?tag=${encodeURIComponent(tag)}${country ? '&countrycode=' + country : ''}` +
    '&is_https=true&hidebroken=true&order=votes&reverse=true&limit=40').catch(() => []);
  const merge = (lists, list = [], seen = new Set()) => {
    for (const s of lists.flat()) {
      const k = s.name.trim().toLowerCase();
      if (!usable(s) || seen.has(s.stationuuid) || seen.has(k)) continue;
      seen.add(s.stationuuid); seen.add(k);
      list.push(s);
    }
    return list;
  };
  let list = merge(await Promise.all(genre.tags.map((t) => q(t, cc === 'ALL' ? '' : cc))));
  list.sort((a, b) => b.votes - a.votes);
  // Si en tu país hay pocas, se completa con las más votadas del mundo.
  if (cc !== 'ALL' && list.length < 10) {
    const world = merge(await Promise.all(genre.tags.map((t) => q(t, ''))), [], new Set(list.flatMap((s) => [s.stationuuid, s.name.trim().toLowerCase()])));
    world.sort((a, b) => b.votes - a.votes);
    list = list.concat(world.slice(0, 25 - list.length));
  }
  list = list.slice(0, 30);
  if (list.length) cache.set(key, list);
  return list;
}

/* ---------------- Reproductor ---------------- */

const player = { station: null, genre: null, list: [], playing: false, loading: false, ducked: false, fixedVolume: null };
let opts = null;
let fadeTimer = null;
let duckSafety = null;
let stallTimer = null;
let listeners = [];

const vol = () => opts.settings.radioVol || 0.9;
function emit() { listeners.forEach((f) => f(player)); }
export function onRadioChange(f) { listeners.push(f); }

// iOS no deja cambiar el volumen desde la web: allí, mientras habla la voz, la radio se pausa.
function volumeIsFixed() {
  if (player.fixedVolume == null) {
    const v = audio.volume;
    audio.volume = v === 1 ? 0.5 : 1;
    player.fixedVolume = audio.volume === v;
    audio.volume = v;
  }
  return player.fixedVolume;
}

function fadeTo(target, ms = 300) {
  clearInterval(fadeTimer);
  const from = audio.volume, t0 = performance.now();
  fadeTimer = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    audio.volume = Math.max(0, Math.min(1, from + (target - from) * k));
    if (k >= 1) clearInterval(fadeTimer);
  }, 30);
}

// Baja (o recupera) la radio mientras habla la voz de las indicaciones.
export function duck(on, maxMs = 8000) {
  if (!player.station) return;
  clearTimeout(duckSafety);
  if (on) {
    // Por si el navegador nunca avisa de que la voz terminó.
    duckSafety = setTimeout(() => duck(false), maxMs);
    if (player.ducked) return;
    player.ducked = true;
    if (!player.playing) return;
    if (volumeIsFixed()) audio.pause();
    else fadeTo(vol() * 0.15, 250);
  } else {
    if (!player.ducked) return;
    player.ducked = false;
    if (!player.playing) return;
    if (volumeIsFixed()) audio.play().catch(() => {});
    else fadeTo(vol(), 700);
  }
}

export function playStation(s, genre = player.genre, list = player.list) {
  player.station = s;
  player.genre = genre;
  player.list = list;
  player.playing = true;
  player.loading = true;
  clearTimeout(stallTimer);
  audio.src = s.url_resolved;
  audio.volume = player.ducked ? vol() * 0.15 : vol();
  audio.play().catch(() => {});
  // Si en 10 s no suena, se pasa a la siguiente emisora del mismo estilo.
  stallTimer = setTimeout(() => { if (player.loading && player.station === s) failed(); }, 10000);
  api('/json/url/' + s.stationuuid).catch(() => {}); // cuenta la escucha, como pide Radio Browser
  mediaSession();
  emit();
}

function failed() {
  const s = player.station;
  if (!s) return;
  const i = player.list.indexOf(s);
  opts.toast(`${s.name.trim()} no responde. Pasando a la siguiente…`, 2500);
  const next = player.list.find((x, j) => j > i && !x.failed);
  s.failed = true;
  if (next) playStation(next);
  else stop();
}
audio.addEventListener('playing', () => { player.loading = false; clearTimeout(stallTimer); emit(); });
audio.addEventListener('error', () => { if (player.playing && audio.src) failed(); });

export function stop() {
  clearTimeout(stallTimer);
  player.playing = false;
  player.loading = false;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  emit();
}
export function toggle() {
  if (player.playing) stop();
  else if (player.station) playStation(player.station);
}
export function next(step = 1) {
  if (!player.list.length) return;
  const i = player.list.indexOf(player.station);
  playStation(player.list[(i + step + player.list.length) % player.list.length]);
}
export const radioState = () => player;
window.rumboRadio = { audio, player }; // para depurar desde la consola

// Controles del coche o de los auriculares (Bluetooth) y de la pantalla de bloqueo.
function mediaSession() {
  if (!('mediaSession' in navigator)) return;
  const s = player.station;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.name.trim(),
      artist: (player.genre ? player.genre.name + ' · ' : '') + 'Rumbo radio',
      artwork: s.favicon && s.favicon.startsWith('https://') ? [{ src: s.favicon }] : []
    });
    navigator.mediaSession.playbackState = 'playing';
    navigator.mediaSession.setActionHandler('play', () => playStation(player.station));
    navigator.mediaSession.setActionHandler('pause', stop);
    navigator.mediaSession.setActionHandler('stop', stop);
    navigator.mediaSession.setActionHandler('nexttrack', () => next(1));
    navigator.mediaSession.setActionHandler('previoustrack', () => next(-1));
  } catch { /* navegador sin soporte completo */ }
}

/* ---------------- Pantalla ---------------- */

const $ = (id) => document.getElementById(id);
const regionName = (() => {
  try { const dn = new Intl.DisplayNames(['es'], { type: 'region' }); return (cc) => dn.of(cc) || cc; } catch { return (cc) => cc; }
})();
function defaultCountry() {
  const m = (navigator.language || '').match(/-([A-Z]{2})$/i);
  return m ? m[1].toUpperCase() : 'ES';
}
const country = () => opts.settings.radioPais || defaultCountry();

function buildWheel() {
  const wheel = $('radioWheel');
  const n = GENRES.length;
  GENRES.forEach((g, i) => {
    const b = document.createElement('button');
    b.className = 'rw-seg';
    b.dataset.genre = g.id;
    b.style.setProperty('--a', (i * 360 / n) + 'deg');
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<span class="rw-in">${svg(g.icon)}<span class="rw-name"></span></span>`;
    b.querySelector('.rw-name').textContent = g.name;
    b.addEventListener('click', () => pickGenre(g));
    wheel.appendChild(b);
  });
}

let pickSeq = 0;
async function pickGenre(g) {
  // Volver a pulsar el estilo que suena pasa a la siguiente emisora (como en el coche).
  if (player.genre === g && player.playing && player.list.length) { next(1); return; }
  const seq = ++pickSeq;
  selectGenre(g);
  $('radioList').innerHTML = '<li class="rl-msg">Buscando emisoras…</li>';
  let list = [];
  try { list = await stationsFor(g, country()); } catch { /* sin conexión */ }
  if (seq !== pickSeq) return;
  if (!list.length) {
    $('radioList').innerHTML = '<li class="rl-msg">No se han encontrado emisoras (¿sin conexión?). Prueba otro estilo.</li>';
    return;
  }
  playStation(list[0], g, list);
}

function selectGenre(g) {
  document.querySelectorAll('.rw-seg').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.genre === g.id)));
}

function renderList() {
  const ul = $('radioList');
  if (!player.list.length || ul.dataset.for === player.genre.id + country() && ul.children.length === player.list.length) {
    ul.querySelectorAll('.rl-item').forEach((li, i) => li.classList.toggle('on', player.list[i] === player.station));
    return;
  }
  ul.dataset.for = player.genre.id + country();
  ul.innerHTML = '';
  const cc = country();
  player.list.forEach((s) => {
    const li = document.createElement('li');
    li.className = 'rl-item' + (s === player.station ? ' on' : '');
    const btn = document.createElement('button');
    btn.className = 'rl-btn';
    const logo = document.createElement('span');
    logo.className = 'rl-logo';
    if (s.favicon && s.favicon.startsWith('https://')) {
      const img = document.createElement('img');
      img.loading = 'lazy'; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = s.favicon;
      img.onerror = () => img.remove();
      logo.appendChild(img);
    }
    const txt = document.createElement('span');
    txt.className = 'rl-txt';
    const b = document.createElement('b'); b.textContent = s.name.trim();
    const sm = document.createElement('small');
    const where = s.countrycode && s.countrycode !== cc ? regionName(s.countrycode) : s.state || '';
    sm.textContent = [where, s.bitrate ? s.bitrate + ' kbps' : '', s.tags.split(',').slice(0, 3).join(', ')].filter(Boolean).join(' · ');
    txt.append(b, sm);
    const eq = document.createElement('span'); eq.className = 'eq'; eq.innerHTML = '<i></i><i></i><i></i>';
    btn.append(logo, txt, eq);
    btn.addEventListener('click', () => playStation(s));
    li.appendChild(btn);
    ul.appendChild(li);
  });
}

function render() {
  const s = player.station;
  $('rcName').textContent = s ? s.name.trim() : 'Elige un estilo';
  $('rcGenre').textContent = player.loading ? 'Conectando…' : s ? (player.genre ? player.genre.name : 'Radio') : 'Toca la rueda';
  $('rcPlay').hidden = !s;
  $('rcNext').hidden = !s;
  $('rcPlay').setAttribute('aria-label', player.playing ? 'Parar la radio' : 'Volver a poner la radio');
  $('rcPlay').classList.toggle('on', player.playing);
  $('radioCenter').classList.toggle('playing', player.playing && !player.loading);
  document.querySelectorAll('.radio-btn').forEach((b) => b.classList.toggle('playing', player.playing));
  if (player.genre) selectGenre(player.genre);
  renderList();
}

async function fillCountries() {
  const sel = $('radioCountry');
  const cc = country();
  const add = (code, label) => { const o = document.createElement('option'); o.value = code; o.textContent = label; sel.appendChild(o); };
  sel.innerHTML = '';
  add(cc, regionName(cc));
  add('ALL', 'Todo el mundo');
  try {
    const list = await api('/json/countries?order=stationcount&reverse=true&hidebroken=true');
    const seen = new Set([cc, 'ALL']);
    list.filter((c) => c.stationcount >= 20 && c.iso_3166_1 && !seen.has(c.iso_3166_1))
      .map((c) => ({ code: c.iso_3166_1, label: regionName(c.iso_3166_1) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es'))
      .forEach((c) => add(c.code, c.label));
  } catch { /* se queda con tu país y el mundo */ }
  sel.value = cc;
}

export function openRadio() {
  $('radio').hidden = false;
  if (!$('radioCountry').options.length) fillCountries();
  render();
}
export function closeRadio() { $('radio').hidden = true; }

export function initRadio(o) {
  opts = o;
  buildWheel();
  onRadioChange(render);
  $('radioClose').addEventListener('click', closeRadio);
  $('radio').addEventListener('click', (e) => { if (e.target === $('radio')) closeRadio(); });
  $('rcPlay').addEventListener('click', toggle);
  $('rcNext').addEventListener('click', () => next(1));
  $('radioCountry').addEventListener('change', () => {
    opts.settings.radioPais = $('radioCountry').value;
    opts.save();
    $('radioList').innerHTML = '';
    $('radioList').dataset.for = '';
    if (player.genre) { const g = player.genre; player.genre = null; pickGenre(g); }
  });
  document.querySelectorAll('.radio-btn').forEach((b) => b.addEventListener('click', openRadio));
  render();
}
