// Rumbo · GPS para coche, bici y a pie, con modo espejo y avisos que no distraen.
import { haversine, bearing, snapToRoute, pointAtDistance, fmtDist, fmtDistText, fmtMin, fmtClock, spokenDist } from './geo.js';
import { searchPlaces, reverseGeocode, getRoute, getWeather, getIncidents } from './api.js';
import { isSilent, maneuverText, spokenManeuver, arrowSvg } from './guide.js';
import { initBusScreen } from './bus.js';
import { AlertCenter, analyzeWeather, analyzeIncidents, samplePoints, routeBBox, kickText, hudText, COLORS, ICONS } from './alerts.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

/* ---------------- Ajustes ---------------- */

const DEFAULTS = { calma: true, voz: true, heladas: true, ttKey: '', mode: 'coche', bike: 'carril', flip: true, axis: 'v', recents: [] };
const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('rumbo') || '{}'));
const save = () => localStorage.setItem('rumbo', JSON.stringify(settings));

/* ---------------- Estado ---------------- */

const state = {
  gps: null,            // { p, acc, speed, heading, ts }
  from: { me: true, label: 'Mi ubicación' },
  to: null,
  route: null,
  nav: null,            // navegación activa
  routeSeq: 0,
  weatherOk: null
};

/* ---------------- Voz ---------------- */

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === 'es-ES') || vs.find((v) => v.lang && v.lang.startsWith('es')) || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}
function speak(text, urgent = false) {
  if (!settings.voz || !('speechSynthesis' in window) || !text) return;
  if (urgent) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'es-ES';
  if (voice) u.voice = voice;
  u.rate = 1.05;
  speechSynthesis.speak(u);
}

/* ---------------- Utilidades de interfaz ---------------- */

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

function setScreen(name) {
  $('app').dataset.screen = name;
}

/* ---------------- Mapa ---------------- */

let map, routeGlow, routeLine, meMarker, destMarker, alertLayer;
let follow = true;

function ensureMap() {
  if (map) return;
  const el = document.createElement('div');
  el.id = 'map';
  $('slotPlan').appendChild(el);
  map = L.map(el, { zoomControl: false, attributionControl: true });
  // Mapa de OpenStreetMap; el estilo oscuro se consigue con un filtro CSS (ver styles.css).
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  routeGlow = L.polyline([], { color: '#FF3B1F', weight: 16, opacity: 0.25, lineCap: 'round', lineJoin: 'round' }).addTo(map);
  routeLine = L.polyline([], { color: '#FF3B1F', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(map);
  alertLayer = L.layerGroup().addTo(map);
  meMarker = L.marker([0, 0], {
    icon: L.divIcon({ className: '', html: '<div class="me-marker"><svg viewBox="0 0 24 24"><path d="M12 2l8 20-8-5-8 5z"/></svg></div>', iconSize: [30, 30], iconAnchor: [15, 15] }),
    interactive: false, keyboard: false
  });
  destMarker = L.marker([0, 0], {
    icon: L.divIcon({ className: '', html: '<div class="dest-marker">B</div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
    interactive: false, keyboard: false
  });
  map.on('dragstart', () => {
    if (state.nav) { follow = false; $('btnRecenter').hidden = false; }
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.setView([40.4168, -3.7038], 13);
}

function moveMapTo(slotId) {
  ensureMap();
  $(slotId).appendChild(map.getContainer());
  setTimeout(() => map.invalidateSize(), 50);
}

function drawRoute(route) {
  ensureMap();
  routeGlow.setLatLngs(route.coords);
  routeLine.setLatLngs(route.coords);
  destMarker.setLatLng(route.coords[route.coords.length - 1]).addTo(map);
  // Si el mapa estaba en plena animación, Leaflet puede dejar la línea sin pintar: la repintamos.
  map.once('moveend', () => { routeGlow.redraw(); routeLine.redraw(); });
  setTimeout(() => { routeGlow.redraw(); routeLine.redraw(); }, 400);
}

function drawAlertMarkers() {
  if (!map || !state.route) return;
  alertLayer.clearLayers();
  for (const a of alerts.all()) {
    const p = pointAtDistance(state.route, a.atS).p;
    L.marker(p, {
      icon: L.divIcon({ className: '', html: `<div class="al-marker" style="background:${COLORS[a.kind]}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }),
      interactive: false, keyboard: false
    }).addTo(alertLayer);
  }
}

function setMe(p, heading) {
  ensureMap();
  meMarker.setLatLng(p);
  if (!map.hasLayer(meMarker)) meMarker.addTo(map);
  const svg = meMarker.getElement() && meMarker.getElement().querySelector('svg');
  if (svg && heading != null) svg.style.transform = `rotate(${heading}deg)`;
}

/* ---------------- GPS ---------------- */

function setGpsStatus(ok, text) {
  $('gpsLed').classList.toggle('off', !ok);
  $('gpsText').textContent = text;
}

function startGps() {
  if (!('geolocation' in navigator)) {
    setGpsStatus(false, 'Sin GPS');
    return;
  }
  navigator.geolocation.watchPosition((pos) => {
    const c = pos.coords;
    const p = [c.latitude, c.longitude];
    const prev = state.gps;
    let speed = c.speed;
    if ((speed == null || isNaN(speed)) && prev) {
      const dt = (pos.timestamp - prev.ts) / 1000;
      speed = dt > 0 ? haversine(prev.p, p) / dt : 0;
    }
    state.gps = { p, acc: c.accuracy, speed: speed || 0, heading: c.heading, ts: pos.timestamp };
    setGpsStatus(c.accuracy < 100, c.accuracy < 100 ? 'GPS en línea' : 'GPS impreciso');
    if (state.nav && !state.nav.sim) onFix(state.gps);
    if (state.pendingMe) { state.pendingMe = false; computeRoute(); }
  }, (err) => {
    setGpsStatus(false, err.code === 1 ? 'Ubicación denegada' : 'Sin señal GPS');
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function waitForFix(ms = 12000) {
  if (state.gps) return Promise.resolve(state.gps);
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (state.gps) { clearInterval(iv); resolve(state.gps); }
      else if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error('Sin ubicación')); }
    }, 300);
  });
}

/* ---------------- Búsqueda A / B ---------------- */

let activeField = null;
let searchCtrl = null;
let searchTimer = null;
let lastResults = [];

function renderSuggest(items) {
  const ul = $('suggest');
  ul.innerHTML = '';
  lastResults = items;
  if (!items.length) { ul.hidden = true; return; }
  for (const it of items) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'option');
    const m = document.createElement('span');
    m.className = 's-main' + (it.me ? ' s-me' : '');
    m.textContent = it.label;
    b.appendChild(m);
    if (it.sub) {
      const s = document.createElement('span');
      s.className = 's-sub';
      s.textContent = it.sub;
      b.appendChild(s);
    }
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', () => choose(it));
    li.appendChild(b);
    ul.appendChild(li);
  }
  ul.hidden = false;
}

function baseOptions(field) {
  const out = [];
  if (field === 'from' && !state.from.me) out.push({ me: true, label: 'Mi ubicación', sub: 'Usar el GPS del teléfono' });
  if (field === 'to') for (const r of settings.recents) out.push({ ...r, sub: r.sub || 'Reciente' });
  return out;
}

function onFieldInput(field) {
  activeField = field;
  const q = $(field).value.trim();
  clearTimeout(searchTimer);
  if (q.length < 3) { renderSuggest(baseOptions(field)); return; }
  searchTimer = setTimeout(async () => {
    if (searchCtrl) searchCtrl.abort();
    searchCtrl = new AbortController();
    try {
      const near = state.gps ? state.gps.p : null;
      const res = await searchPlaces(q, near, searchCtrl.signal);
      if (activeField === field) renderSuggest([...baseOptions(field).filter((x) => x.me), ...res]);
    } catch (e) {
      if (e.name !== 'AbortError') renderSuggest([{ label: 'No se pudo buscar', sub: 'Revisa la conexión' }]);
    }
  }, 350);
}

function choose(it) {
  if (it.lat == null && !it.me) return;
  const field = activeField;
  const val = it.me ? { me: true, label: 'Mi ubicación' } : { lat: it.lat, lon: it.lon, label: it.label, sub: it.sub };
  state[field] = val;
  $(field).value = val.label;
  $('suggest').hidden = true;
  $(field).blur();
  if (field === 'to' && !it.me) {
    settings.recents = [val, ...settings.recents.filter((r) => r.label !== val.label)].slice(0, 5);
    save();
  }
  if (state.to) computeRoute();
  else $('to').focus();
}

for (const field of ['from', 'to']) {
  const el = $(field);
  el.addEventListener('focus', () => {
    activeField = field;
    if (field === 'from' && state.from.me) el.select();
    if (el.value.trim().length < 3 || (field === 'from' && state.from.me)) renderSuggest(baseOptions(field));
  });
  el.addEventListener('input', () => onFieldInput(field));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && lastResults.length) {
      e.preventDefault();
      choose(lastResults.find((r) => r.lat != null || r.me) || lastResults[0]);
    }
  });
  el.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== $('from') && document.activeElement !== $('to')) $('suggest').hidden = true;
    const cur = state[field];
    if (cur) el.value = cur.label; // descarta texto a medio escribir
  }, 150));
}

$('btnSwap').addEventListener('click', () => {
  const a = state.from, b = state.to;
  if (!b) return;
  state.from = b; state.to = a;
  $('from').value = state.from.label;
  $('to').value = state.to.label;
  computeRoute();
});

/* ---------------- Modo de transporte ---------------- */

function renderModes() {
  document.querySelectorAll('.mode').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === settings.mode)));
  document.querySelectorAll('[data-bike]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bike === settings.bike)));
  $('bikePrefs').hidden = settings.mode !== 'bici';
}
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => {
  settings.mode = b.dataset.mode; save(); renderModes();
  if (state.to) computeRoute();
}));
document.querySelectorAll('[data-bike]').forEach((b) => b.addEventListener('click', () => {
  settings.bike = b.dataset.bike; save(); renderModes();
  if (state.to) computeRoute();
}));

/* ---------------- Ruta ---------------- */

async function resolvePoint(pt) {
  if (pt.me) {
    const f = await waitForFix();
    return f.p;
  }
  return [pt.lat, pt.lon];
}

function planMsg(text, err = false) {
  const m = $('planMsg');
  m.hidden = !text;
  m.textContent = text || '';
  m.classList.toggle('err', err);
}

async function computeRoute({ silent = false } = {}) {
  if (!state.to) return;
  const seq = ++state.routeSeq;
  if (!silent) {
    planMsg('Calculando ruta…');
    $('btnStart').disabled = true;
    $('btnStartMirror').disabled = true;
  }
  try {
    const a = await resolvePoint(state.from);
    const b = await resolvePoint(state.to);
    const mode = settings.mode;
    const route = await getRoute(mode, settings.bike, a, b);
    if (seq !== state.routeSeq) return null;
    route.mode = mode;
    route.guide = route.steps.filter((s) => !isSilent(s));
    state.route = route;
    alerts.set('wx', []);
    alerts.set('traffic', []);
    if (!silent) {
      planMsg('');
      renderRouteCard();
      $('btnStart').disabled = false;
      $('btnStartMirror').disabled = false;
    }
    drawRoute(route);
    if (!state.nav) {
      moveMapTo('slotPlan');
      setTimeout(() => map.fitBounds(L.latLngBounds(route.coords), { padding: [24, 24] }), 80);
      if (state.gps) setMe(state.gps.p, null);
    }
    refreshWeather(0);
    refreshTraffic();
    return route;
  } catch (e) {
    if (seq !== state.routeSeq) return null;
    console.error(e);
    if (!silent) {
      $('routeCard').hidden = true;
      if (e.message === 'Sin ubicación') state.pendingMe = true;
      planMsg(e.message === 'Sin ubicación' ? 'No tengo tu ubicación. Activa el GPS o escribe el origen.' : 'No se pudo calcular la ruta. Revisa la conexión o prueba otro destino.', true);
    }
    return null;
  }
}

function renderRouteCard() {
  const r = state.route;
  const mode = r.mode;
  $('routeCard').hidden = false;
  const t = fmtMin(r.duration);
  $('rcMin').textContent = t.n;
  $('rcMinU').textContent = t.u;
  $('rcMeta').innerHTML = '';
  $('rcMeta').append(fmtDistText(r.distance), document.createElement('br'), 'llegada ' + fmtClock(new Date(Date.now() + r.duration * 1000)));
  const bar = $('rcBar');
  bar.innerHTML = '';
  const seg = (w, c) => { const i = document.createElement('i'); i.style.flex = w; i.style.background = c; bar.appendChild(i); };
  let tag = '', note = '';
  if (mode === 'bici') {
    const pct = r.cyclePct;
    tag = pct != null ? `${pct} % carril bici` : 'Ruta en bici';
    if (pct != null) { seg(Math.max(pct, 1), '#7AF0E6'); seg(Math.max(100 - pct, 1), '#5A5955'); } else seg(1, '#7AF0E6');
    note = settings.bike === 'carril' ? 'Prioriza vías ciclistas y calles con poco tráfico' : 'Más directa: puede usar calles con tráfico';
    if (r.ascend) note += ` · desnivel +${Math.round(r.ascend)} m`;
  } else if (mode === 'pie') {
    tag = 'A pie'; seg(1, '#EDEBE4'); note = 'Ruta peatonal';
  } else {
    tag = 'Más rápida'; seg(1, '#EDEBE4');
    note = !settings.ttKey ? 'Sin tráfico en tiempo real (añade tu clave en ajustes)'
      : state.ttOk === false ? 'La clave de TomTom no funciona: revísala en ajustes'
      : 'Con avisos de tráfico en tiempo real';
  }
  $('rcTag').textContent = tag;
  $('rcNote').textContent = note;
}

/* ---------------- Tiempo y tráfico ---------------- */

const secPerM = () => (state.route ? state.route.duration / (state.route.distance || 1) : 0.1);
let lastSlots = null;
let lastTemp = null;

async function refreshWeather(fromS) {
  const route = state.route;
  if (!route) return;
  try {
    const samples = samplePoints(route, fromS);
    const wx = await getWeather(samples.map((x) => x.p));
    if (route !== state.route) return;
    const res = analyzeWeather(route, samples, wx, Date.now(), route.mode, settings);
    alerts.set('wx', res.alerts);
    lastSlots = res.slots;
    lastTemp = res.tempNow;
    state.weatherOk = true;
  } catch (e) {
    console.warn('Tiempo no disponible', e);
    state.weatherOk = false;
  }
  afterAlertsChanged();
}

async function refreshTraffic() {
  const route = state.route;
  if (!route || route.mode !== 'coche' || !settings.ttKey) return;
  try {
    const inc = await getIncidents(settings.ttKey, routeBBox(route));
    if (route !== state.route) return;
    alerts.set('traffic', analyzeIncidents(route, inc));
    state.ttOk = true;
  } catch (e) {
    console.warn('Tráfico no disponible', e);
    if (/HTTP (400|401|403)/.test(e.message)) state.ttOk = false;
  }
  if (!state.nav && state.route === route) renderRouteCard();
  afterAlertsChanged();
}

function afterAlertsChanged() {
  renderPlanAlerts();
  drawAlertMarkers();
  if (!$('sheet').hidden) renderSheet();
  $('alertDot').hidden = !alerts.unseen;
  $('temp').textContent = lastTemp != null ? Math.round(lastTemp) + '°' : '—';
  $('temp').style.color = lastTemp != null && lastTemp <= 3 ? 'var(--ice)' : '';
}

function renderPlanAlerts() {
  const ul = $('planAlerts');
  ul.innerHTML = '';
  if (!state.route) { $('planAlertsBlock').hidden = true; return; }
  const s = state.nav ? state.nav.s : 0;
  const list = alerts.upcoming(s).slice(0, 3);
  $('planAlertsBlock').hidden = false;
  if (!list.length) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="d" style="background:#5A5955"></span>';
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = state.weatherOk === false ? 'Previsión del tiempo no disponible ahora' : state.weatherOk ? 'Sin avisos: buen viaje' : 'Consultando tiempo y tráfico…';
    li.appendChild(t);
    ul.appendChild(li);
    return;
  }
  for (const a of list) {
    const li = document.createElement('li');
    const d = document.createElement('span');
    d.className = 'd';
    d.style.background = COLORS[a.kind];
    d.style.boxShadow = '0 0 8px ' + COLORS[a.kind];
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = a.title;
    const w = document.createElement('span');
    w.className = 'w';
    w.textContent = kickText(a, s, secPerM()).split(' · ').pop();
    li.append(d, t, w);
    ul.appendChild(li);
  }
}

/* ---------------- Avisos ---------------- */

const alerts = new AlertCenter({
  settings: () => settings,
  // En el modo espejo el aviso se queda más tiempo, porque no hay que tocar la pantalla para verlo.
  holdMs: (a) => ($('hud').hidden ? (a.sev >= 3 ? 20000 : 12000) : (a.sev >= 3 ? 45000 : 25000)),
  speak: (t, urgent) => speak(t, urgent),
  onShow: (a) => {
    const c = COLORS[a.kind];
    const bn = $('banner');
    bn.style.setProperty('--c', c);
    $('bnIcon').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[a.kind]}"/></svg>`;
    $('bnKick').textContent = kickText(a, state.nav ? state.nav.s : 0, secPerM());
    $('bnTitle').textContent = a.title;
    $('bnSub').textContent = a.sub || '';
    bn.hidden = false;
    renderHudAlert();
  },
  onHide: () => {
    $('banner').hidden = true;
    renderHudAlert();
  }
});
$('bnClose').addEventListener('click', () => alerts.dismiss());

// En el modo espejo los avisos se ven como un gran símbolo de peligro (nube con lluvia, hielo…).
function renderHudAlert() {
  const a = alerts.current;
  const el = $('hudWarn');
  if (!a) { el.hidden = true; return; }
  el.hidden = false;
  el.style.setProperty('--c', COLORS[a.kind]);
  $('hudWarnIcon').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[a.kind]}"/></svg>`;
  $('hudWarnText').textContent = hudText(a, state.nav ? state.nav.s : 0, secPerM());
}

/* ---------------- Panel de avisos y ajustes ---------------- */

function renderSheet() {
  const s = state.nav ? state.nav.s : 0;
  // Barras del tiempo
  const bars = $('wxBars');
  bars.innerHTML = '';
  if (lastSlots) {
    let rainAt = null;
    for (const sl of lastSlots) {
      const col = document.createElement('div');
      col.className = 'wx-col';
      const h = Math.max(4, Math.min(40, Math.round((sl.prec || 0) * 12)));
      const wet = (sl.prec || 0) >= 0.2;
      if (wet && !rainAt) rainAt = sl.at;
      const cold = sl.temp != null && sl.temp <= 3;
      col.innerHTML = `<div class="bar-box"><i style="height:${h}px;background:${wet ? '#FFB000' : '#2A2A28'}"></i></div>` +
        `<span class="t" style="color:${cold ? '#7AF0E6' : '#EDEBE4'}">${sl.temp != null ? Math.round(sl.temp) + '°' : '–'}</span><span class="h">${sl.at}</span>`;
      bars.appendChild(col);
    }
    $('wxHead').textContent = rainAt ? 'Lluvia ' + rainAt : 'Sin lluvia';
    $('wxHead').style.color = rainAt ? '#FFB000' : '';
  } else {
    bars.innerHTML = `<div class="wx-empty">${state.weatherOk === false ? 'La previsión no está disponible ahora mismo.' : 'Calcula una ruta para ver la previsión.'}</div>`;
    $('wxHead').textContent = '';
  }
  // Línea de avisos
  const ul = $('alertList');
  ul.innerHTML = '';
  const list = alerts.upcoming(s);
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = state.route ? 'No hay avisos en tu ruta.' : 'Todavía no hay ruta.';
    ul.appendChild(li);
  }
  for (const a of list) {
    const c = COLORS[a.kind];
    const li = document.createElement('li');
    li.innerHTML = `<div class="tl-rail"><span class="d" style="background:${c};box-shadow:0 0 0 3px #0A0A0A,0 0 10px ${c}"></span><span class="ln"></span></div>`;
    const body = document.createElement('div');
    body.className = 'tl-body';
    const k = document.createElement('div'); k.className = 'tl-kick'; k.style.color = c; k.textContent = kickText(a, s, secPerM());
    const t = document.createElement('div'); t.className = 'tl-title'; t.textContent = a.title;
    const sb = document.createElement('div'); sb.className = 'tl-sub'; sb.textContent = a.sub || '';
    body.append(k, t, sb);
    li.appendChild(body);
    ul.appendChild(li);
  }
  document.querySelectorAll('.switch').forEach((b) => b.setAttribute('aria-checked', String(!!settings[b.dataset.set])));
  $('ttKey').value = settings.ttKey;
  if (settings.ttKey && keyChecked !== settings.ttKey) checkTrafficKey();
}

function openSheet() {
  alerts.unseen = 0;
  $('alertDot').hidden = true;
  renderSheet();
  $('sheet').hidden = false;
}
$('btnSettings').addEventListener('click', openSheet);
$('btnSeeAlerts').addEventListener('click', openSheet);
$('btnAlerts').addEventListener('click', openSheet);
$('btnSheetBack').addEventListener('click', () => { $('sheet').hidden = true; });
document.querySelectorAll('.switch').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.set;
  settings[k] = !settings[k];
  save();
  b.setAttribute('aria-checked', String(settings[k]));
  if (k === 'heladas' && state.route) refreshWeather(state.nav ? state.nav.s : 0);
}));
// Comprueba la clave de TomTom pidiendo las incidencias de ahora alrededor de ti.
let keyChecked = '';
async function checkTrafficKey() {
  const el = $('ttStatus');
  const key = settings.ttKey;
  if (!key) { el.hidden = true; return; }
  keyChecked = key;
  el.hidden = false;
  el.className = 'tt-status';
  el.textContent = 'Comprobando la clave…';
  const c = state.gps ? state.gps.p : [40.4168, -3.7038];
  const bbox = [c[1] - 0.08, c[0] - 0.06, c[1] + 0.08, c[0] + 0.06].map((x) => x.toFixed(5));
  try {
    const inc = await getIncidents(key, bbox);
    if (settings.ttKey !== key) return;
    state.ttOk = true;
    el.className = 'tt-status ok';
    el.textContent = `✓ Clave válida · ${inc.length} incidencias ahora mismo en ${state.gps ? 'tu zona' : 'Madrid'}`;
  } catch (e) {
    if (settings.ttKey !== key) return;
    const bad = /HTTP (400|401|403)/.test(e.message);
    state.ttOk = bad ? false : null;
    el.className = 'tt-status err';
    el.textContent = bad
      ? '✗ TomTom rechaza la clave. Revisa que esté completa y que tenga activado Traffic API.'
      : 'No se pudo comprobar ahora (¿sin conexión?). Se volverá a intentar al calcular una ruta.';
  }
  if (state.route && !state.nav) renderRouteCard();
}
$('ttKey').addEventListener('change', () => {
  settings.ttKey = $('ttKey').value.trim();
  save();
  checkTrafficKey();
  if (state.route) { refreshTraffic(); if (!state.nav) renderRouteCard(); }
});

/* ---------------- Navegación ---------------- */

const HUD_NEAR = 300; // metros
const SPEAK_AT = { coche: [800, 250, 60], bici: [200, 50], pie: [80, 20] };
const ZOOM = { coche: 17, bici: 17, pie: 18 };
let wakeLock = null;
let timers = [];

async function keepAwake() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin permiso */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.nav) keepAwake();
});

function startNav({ mirror = false } = {}) {
  const route = state.route;
  if (!route) return;
  const sim = $('simToggle').checked || !state.gps;
  if (!state.gps && !$('simToggle').checked) toast('Sin GPS: arranco en modo simulación');
  state.nav = { s: 0, idx: 0, off: 0, lastReroute: 0, said: {}, sim, simS: 0, arrived: false, speed: 0 };
  alerts.reset();
  follow = true;
  $('btnRecenter').hidden = true;
  $('simBadge').hidden = !sim;
  $('sheet').hidden = true;
  setScreen('nav');
  moveMapTo('slotNav');
  map.setZoom(ZOOM[route.mode]);
  keepAwake();
  const g = nextGuide(0);
  if (g) {
    const d0 = route.cum[g.idx];
    speak(g.type === 'arrive' ? `Ruta iniciada. Destino a ${spokenDist(d0)}` : `Ruta iniciada. En ${spokenDist(d0)}, ${spokenManeuver(g).toLowerCase()}`, true);
    // No repetimos los avisos de voz que ya cubre esta primera frase.
    state.nav.said[route.guide.indexOf(g)] = new Set(SPEAK_AT[route.mode].filter((lv) => lv >= d0 * 0.6));
  }
  timers.push(setInterval(() => refreshWeather(state.nav ? state.nav.s : 0), 10 * 60 * 1000));
  timers.push(setInterval(refreshTraffic, 3 * 60 * 1000));
  if (sim) startSim();
  else if (state.gps) onFix(state.gps);
  if (mirror) enterHud();
}

function stopNav() {
  stopSim();
  timers.forEach(clearInterval);
  timers = [];
  alerts.dismiss();
  state.nav = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  exitHud();
  setScreen('plan');
  if (state.route) {
    moveMapTo('slotPlan');
    setTimeout(() => map.fitBounds(L.latLngBounds(state.route.coords), { padding: [24, 24] }), 80);
  }
  renderPlanAlerts();
}

function nextGuide(s) {
  const r = state.route;
  return r.guide.find((g) => r.cum[g.idx] > s + 3) || r.guide[r.guide.length - 1];
}

function onFix(fix) {
  const nav = state.nav;
  const route = state.route;
  if (!nav || !route || nav.arrived) return;
  const sn = snapToRoute(route, fix.p, nav.idx);
  const thr = nav.sim ? 1000 : Math.max(35, Math.min(fix.acc || 20, 60) + 15);
  if (sn.dist <= thr) {
    nav.off = 0;
    nav.idx = sn.idx;
    nav.s = Math.max(sn.s, nav.s - 30);
  } else if (++nav.off >= 3 && Date.now() - nav.lastReroute > 15000) {
    reroute(fix.p);
  }
  nav.speed = fix.speed || 0;
  const heading = fix.heading != null && !isNaN(fix.heading) && nav.speed > 1
    ? fix.heading : bearing(route.coords[nav.idx], route.coords[Math.min(nav.idx + 1, route.coords.length - 1)]);
  setMe(fix.p, heading);
  if (follow) {
    const z = route.mode === 'coche' && nav.speed > 17 ? 16 : ZOOM[route.mode];
    map.setView(fix.p, z, { animate: true, duration: 0.8 });
  }
  const remaining = Math.max(0, route.distance - nav.s);
  if (remaining < 25 || haversine(fix.p, route.coords[route.coords.length - 1]) < 20) {
    arrive();
    return;
  }
  renderGuidance();
  alerts.tick({ s: nav.s, speed: nav.speed, mode: route.mode });
}

function renderGuidance() {
  const nav = state.nav, route = state.route;
  const g = nextGuide(nav.s);
  const gi = route.guide.indexOf(g);
  const dist = route.cum[g.idx] - nav.s;
  const d = fmtDist(dist);
  $('manIcon').innerHTML = arrowSvg(g);
  $('manDist').textContent = d.n;
  $('manDistU').textContent = d.u;
  $('manText').textContent = maneuverText(g);
  $('manStreet').textContent = g.name || '';
  // Siguiente maniobra si está cerca de la actual.
  const g2 = route.guide[gi + 1];
  const chip = $('nextChip');
  if (g2 && route.cum[g2.idx] - route.cum[g.idx] < 1500) {
    chip.hidden = false;
    chip.innerHTML = 'Luego ' + arrowSvg(g2);
    const b = document.createElement('b');
    b.textContent = fmtDistText(route.cum[g2.idx] - route.cum[g.idx]);
    chip.appendChild(b);
  } else chip.hidden = true;
  // Llegada y velocidad
  const remaining = Math.max(0, route.distance - nav.s);
  const remSec = remaining * secPerM();
  const eta = fmtClock(new Date(Date.now() + remSec * 1000));
  const m = fmtMin(remSec);
  $('eta').textContent = eta;
  $('remain').innerHTML = '';
  $('remain').append(`${m.n} ${m.u}`, document.createElement('br'), fmtDistText(remaining));
  const kmh = Math.round(nav.speed * 3.6);
  $('speed').textContent = kmh;
  // HUD
  // Modo espejo: mientras sigues el rumbo, solo una flecha recta enorme;
  // a menos de HUD_NEAR metros de la maniobra, su flecha con la cuenta atrás y la calle.
  const near = dist <= HUD_NEAR;
  $('hudArrow').innerHTML = arrowSvg(near ? g : { type: 'continue', mod: 'straight' });
  $('hudNear').hidden = !near;
  $('hudDist').textContent = d.n;
  $('hudDistU').textContent = d.u;
  $('hudStreet').textContent = g.name || maneuverText(g);
  $('hudSpeed').textContent = kmh;
  $('hudEta').textContent = eta;
  if (alerts.current) {
    $('bnKick').textContent = kickText(alerts.current, nav.s, secPerM());
    renderHudAlert();
  }
  // Voz
  const levels = SPEAK_AT[route.mode];
  const said = nav.said[gi] || (nav.said[gi] = new Set());
  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i];
    const last = i === levels.length - 1;
    if (said.has(lv) || dist > lv) continue;
    // Si ya estamos por debajo del siguiente umbral, nos saltamos este.
    if (!last && dist <= levels[i + 1]) { said.add(lv); continue; }
    said.add(lv);
    if (g.type === 'arrive') speak(last ? 'Estás llegando a tu destino' : `En ${spokenDist(dist)}, llegarás a tu destino`);
    else speak(last ? 'Ahora, ' + spokenManeuver(g).toLowerCase() : `En ${spokenDist(dist)}, ${spokenManeuver(g).toLowerCase()}`);
    break;
  }
}

async function reroute(p) {
  const nav = state.nav;
  nav.lastReroute = Date.now();
  nav.off = 0;
  toast('Recalculando ruta…', 2000);
  speak('Recalculando');
  const from = state.from;
  state.from = { me: true, label: 'Mi ubicación' };
  state.gps = state.gps || { p, acc: 20, speed: 0, ts: Date.now() };
  const r = await computeRoute({ silent: true });
  state.from = from;
  if (r && state.nav) {
    Object.assign(state.nav, { s: 0, idx: 0, said: {}, simS: 0 });
    renderGuidance();
  }
}

function arrive() {
  const nav = state.nav;
  nav.arrived = true;
  stopSim();
  $('manIcon').innerHTML = arrowSvg({ type: 'arrive' });
  $('manDist').textContent = '';
  $('manDistU').textContent = '';
  $('manText').textContent = 'Has llegado';
  $('manStreet').textContent = state.to ? state.to.label : '';
  $('hudArrow').innerHTML = arrowSvg({ type: 'arrive' });
  $('hudNear').hidden = false;
  $('hudDist').textContent = 'FIN';
  $('hudDistU').textContent = '';
  $('hudStreet').textContent = state.to ? state.to.label : '';
  speak('Has llegado a tu destino', true);
  toast('Has llegado a tu destino');
  setTimeout(() => { if (state.nav === nav) stopNav(); }, 8000);
}

$('btnStart').addEventListener('click', () => startNav());
$('btnStartMirror').addEventListener('click', () => startNav({ mirror: true }));
$('btnStop').addEventListener('click', stopNav);
$('btnRecenter').addEventListener('click', () => {
  follow = true;
  $('btnRecenter').hidden = true;
  if (state.gps || state.nav) map.setView(meMarker.getLatLng(), ZOOM[state.route.mode]);
});

/* ---------------- Simulación ---------------- */

const SIM_SPEED = { coche: 14, bici: 5, pie: 1.5 }; // m/s
let simTimer = null;
function startSim() {
  stopSim();
  const mult = Number(params.get('simx')) || 1;
  let last = Date.now();
  simTimer = setInterval(() => {
    const nav = state.nav, route = state.route;
    if (!nav || !route) return stopSim();
    const now = Date.now();
    const v = SIM_SPEED[route.mode] * mult;
    nav.simS = Math.min(route.distance, nav.simS + v * ((now - last) / 1000));
    last = now;
    const { p, idx } = pointAtDistance(route, nav.simS);
    const heading = bearing(route.coords[idx], route.coords[Math.min(idx + 1, route.coords.length - 1)]);
    onFix({ p, acc: 5, speed: SIM_SPEED[route.mode], heading, ts: now });
  }, 1000);
}
function stopSim() {
  clearInterval(simTimer);
  simTimer = null;
}

/* ---------------- Modo espejo ---------------- */

function applyFlip() {
  const inner = $('hudInner');
  inner.classList.toggle('flip-v', settings.flip && settings.axis === 'v');
  inner.classList.toggle('flip-h', settings.flip && settings.axis === 'h');
  $('hudFlip').setAttribute('aria-pressed', String(settings.flip));
  $('hudFlipLabel').textContent = settings.flip ? 'Ver normal' : 'Volver a espejo';
  $('hudAxisLabel').textContent = settings.axis === 'v' ? 'Eje ↕' : 'Eje ↔';
}

async function enterHud() {
  applyFlip();
  $('hud').hidden = false;
  try {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
  } catch { /* iOS no permite bloquear la orientación: se adapta solo */ }
  renderHudAlert();
}
function exitHud() {
  if ($('hud').hidden) return;
  $('hud').hidden = true;
  try {
    if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
    if (document.fullscreenElement) document.exitFullscreen();
  } catch { /* nada */ }
  if (map) setTimeout(() => map.invalidateSize(), 100);
}
$('btnMirror').addEventListener('click', enterHud);
$('hudExit').addEventListener('click', exitHud);
$('hudFlip').addEventListener('click', () => { settings.flip = !settings.flip; save(); applyFlip(); });
$('hudAxis').addEventListener('click', () => { settings.axis = settings.axis === 'v' ? 'h' : 'v'; save(); applyFlip(); });

/* ---------------- Villavesas ---------------- */

initBusScreen({
  getMap: () => { ensureMap(); return map; },
  moveMapTo,
  setMe,
  setScreen,
  getGps: () => state.gps,
  hideRoute: () => {
    ensureMap();
    [routeGlow, routeLine, destMarker, alertLayer].forEach((l) => map.removeLayer(l));
  },
  showRoute: () => {
    [routeGlow, routeLine, alertLayer].forEach((l) => l.addTo(map));
    if (state.route) {
      destMarker.addTo(map);
      moveMapTo('slotPlan');
      setTimeout(() => map.fitBounds(L.latLngBounds(state.route.coords), { padding: [24, 24] }), 80);
    }
  },
  // "Ir andando" a una parada: ruta a pie desde donde estás.
  walkTo: (stop) => {
    [routeGlow, routeLine, alertLayer].forEach((l) => l.addTo(map));
    setScreen('plan');
    settings.mode = 'pie';
    save();
    renderModes();
    state.from = { me: true, label: 'Mi ubicación' };
    $('from').value = state.from.label;
    state.to = { lat: stop.p[0], lon: stop.p[1], label: `Parada ${stop.id} · ${stop.name}` };
    $('to').value = state.to.label;
    computeRoute();
  }
});

/* ---------------- Arranque ---------------- */

window.rumbo = state; // para depurar desde la consola del navegador
window.rumboMap = () => map;

renderModes();
$('from').value = state.from.label;
startGps();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// Al tener posición, pone nombre a "Mi ubicación" en segundo plano (solo informativo).
waitForFix(20000).then(async (f) => {
  const name = await reverseGeocode(f.p);
  if (name && state.from.me) $('from').placeholder = name;
}).catch(() => {});

// Para pruebas: ?to=lat,lon abre directamente una ruta.
if (params.get('to')) {
  const [lat, lon] = params.get('to').split(',').map(Number);
  if (isFinite(lat) && isFinite(lon)) {
    state.to = { lat, lon, label: params.get('toname') || 'Destino' };
    $('to').value = state.to.label;
    if (params.get('from')) {
      const [a, b] = params.get('from').split(',').map(Number);
      state.from = { lat: a, lon: b, label: params.get('fromname') || 'Origen' };
      $('from').value = state.from.label;
    }
    computeRoute();
  }
}
