// Rumbo · GPS para coche, bici y a pie, con modo espejo y avisos que no distraen.
import { haversine, bearing, snapToRoute, pointAtDistance, fmtDist, fmtDistText, fmtMin, fmtClock, spokenDist, matchLimits } from './geo.js';
import { searchPlaces, reverseGeocode, getRoute, getWeather, getIncidents, getSpeedLimits } from './api.js';
import { isSilent, maneuverText, arrowSvg, laneInfo, lanesHtml } from './guide.js';
import { initBusScreen, loadBusData, fmtClockMin, realtimeLink, copyStopId, REALTIME_URL } from './bus.js';
import { planTrip, buildTransitRoute, busManeuver, busSpeech, busInfo } from './transit.js';
import { initRadio, duck } from './radio.js';
import { junctionHtml } from './junction.js';
import * as map3d from './map3d.js';
import { AlertCenter, analyzeWeather, analyzeIncidents, samplePoints, routeBBox, kickText, hudText, COLORS, ICONS } from './alerts.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

/* ---------------- Ajustes ---------------- */

const DEFAULTS = { calma: true, voz: true, heladas: true, ttKey: '', mode: 'coche', bike: 'carril', flip: true, axis: 'v', stretch: 1, claro: false, temaAuto: true, norteArriba: false, brilloAviso: 0, radioPais: '', radioVol: 0.9, mapa3d: true, recents: [] };
const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('rumbo') || '{}'));
const save = () => localStorage.setItem('rumbo', JSON.stringify(settings));

// ¿Es de día? Hora de salida y puesta del sol (algoritmo de la NOAA) en tu posición.
function isDaylight(p, date = new Date()) {
  const [lat, lon] = p || [42.81, -1.64];
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const g = (2 * Math.PI / 365) * ((date - start) / 864e5 - 1);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosHa = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  if (cosHa > 1) return false;   // noche polar
  if (cosHa < -1) return true;   // día polar
  const ha = Math.acos(cosHa) / rad;
  const now = date.getUTCHours() * 60 + date.getUTCMinutes();
  const rise = 720 - 4 * (lon + ha) - eq, set = 720 - 4 * (lon - ha) - eq;
  const t = ((now - rise) % 1440 + 1440) % 1440;
  return t < ((set - rise) % 1440 + 1440) % 1440;
}

// Modo claro u oscuro de la app (el modo espejo siempre es negro). En automático,
// claro de día y oscuro desde la puesta de sol, para que la pantalla no deslumbre de noche.
const themeClaro = () => (settings.temaAuto ? isDaylight(state.gps && state.gps.p) : !!settings.claro);
function applyTheme(anim = false) {
  const claro = themeClaro();
  const theme = claro ? 'claro' : 'oscuro';
  if (document.documentElement.dataset.theme === theme) return;
  // Transición suave de colores al cambiar.
  if (anim) {
    document.documentElement.classList.add('theme-anim');
    setTimeout(() => document.documentElement.classList.remove('theme-anim'), 600);
  }
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = claro ? '#F5F3EE' : '#0A0A0A';
  const b = $('btnTheme');
  b.setAttribute('aria-pressed', String(claro));
  b.setAttribute('aria-label', claro ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro');
}
$('btnTheme').addEventListener('click', () => {
  // Elegirlo a mano quita el automático (se puede volver a activar en Ajustes).
  settings.claro = !themeClaro();
  settings.temaAuto = false;
  save();
  applyTheme(true);
  syncSwitches();
});
setInterval(() => applyTheme(true), 5 * 60 * 1000);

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
applyTheme();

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
  // La radio baja mientras habla la voz y vuelve a subir al terminar.
  const maxMs = 2500 + text.length * 110;
  duck(true, maxMs);
  u.onstart = () => duck(true, maxMs);
  u.onend = u.onerror = () => setTimeout(() => {
    if (!speechSynthesis.speaking && !speechSynthesis.pending) duck(false);
  }, 400);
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

let map, routeGlow, routeLine, meMarker, destMarker, alertLayer, transitLayer;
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
  transitLayer = L.layerGroup().addTo(map);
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
  el.addEventListener('pointerdown', cancelJamReturn);
  el.addEventListener('wheel', cancelJamReturn, { passive: true });
  // Con el mapa girado, el arrastre del dedo se gira igual para que el mapa siga al dedo.
  const drag = map.dragging && map.dragging._draggable;
  if (drag) drag.on('predrag', function () {
    if (!rot.on || !rot.deg) return;
    const a = rot.deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    const o = this._newPos.subtract(this._startPos);
    this._newPos = this._startPos.add(L.point(o.x * c - o.y * sn, o.x * sn + o.y * c));
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.setView([40.4168, -3.7038], 13);
}

function moveMapTo(slotId) {
  ensureMap();
  $(slotId).appendChild(map.getContainer());
  layoutMap();
  setTimeout(() => map.invalidateSize(), 50);
}

/* Mapa orientado según la marcha («rumbo arriba»): durante la navegación el mapa gira
   para que lo que tienes delante quede siempre hacia arriba, y tu posición se coloca
   en la parte baja de la pantalla para ver más camino por delante. Leaflet no gira
   mapas, así que giramos su contenedor: lo hacemos lo bastante grande para que al
   girar no queden esquinas vacías, con el centro (tu posición) como eje. */
const rot = { on: false, deg: 0 };
let use3d = false;        // la navegación va con el mapa 3D (MapLibre)
function layoutMap() {
  if (!map) return;
  const el = map.getContainer();
  const slot = $('slotNav');
  const on = !!state.nav && !settings.norteArriba && el.parentNode === slot && !use3d;
  const center = state.nav && map.getCenter();
  if (on) {
    const w = slot.clientWidth, h = slot.clientHeight;
    const py = Math.round(Math.min(h * 0.64, h - 250));
    const D = 2 * Math.ceil(Math.hypot(w / 2, Math.max(py, h - py))) + 8;
    Object.assign(el.style, { inset: 'auto', width: D + 'px', height: D + 'px', left: Math.round(w / 2 - D / 2) + 'px', top: Math.round(py - D / 2) + 'px' });
  } else {
    for (const k of ['inset', 'width', 'height', 'left', 'top', 'transform']) el.style[k] = '';
    rot.deg = 0;
  }
  el.classList.toggle('rotmap', on);
  $('app').classList.toggle('map-rot', on);
  if (on !== rot.on) {
    rot.on = on;
    map.invalidateSize({ pan: false });
    if (center) map.setView(center, map.getZoom(), { animate: false });
    if (on) applyBearing(rot.deg, true);
  }
  renderCompass();
}
// Gira el mapa hacia `b` (grados) por el camino más corto.
function applyBearing(b, now = false) {
  if (!rot.on || b == null || isNaN(b)) return;
  let d = ((b - rot.deg) % 360 + 540) % 360 - 180;
  if (!now && Math.abs(d) < 4) return;     // pequeñas oscilaciones del GPS: no se gira
  rot.deg += d;
  const el = map.getContainer();
  el.style.transition = now ? 'none' : '';
  el.style.transform = `rotate(${-rot.deg}deg)`;
  el.style.setProperty('--rot', rot.deg + 'deg');
  renderCompass();
}
function renderCompass() {
  const b = $('btnCompass');
  if (!b) return;
  b.querySelector('svg').style.transform = `rotate(${-(use3d ? rot.b3d || 0 : rot.deg)}deg)`;
  const t = $('btn3d');
  t.setAttribute('aria-pressed', String(!!settings.mapa3d));
  t.textContent = settings.mapa3d ? '3D' : '2D';
  t.setAttribute('aria-label', settings.mapa3d ? 'Mapa en 3D. Pulsa para verlo plano' : 'Mapa plano. Pulsa para verlo en 3D');
  b.setAttribute('aria-pressed', String(!settings.norteArriba));
  b.setAttribute('aria-label', settings.norteArriba ? 'Mapa con el norte arriba. Pulsa para orientarlo según la marcha' : 'Mapa orientado según la marcha. Pulsa para poner el norte arriba');
}
/* ---- Mapa 3D ---- */
function sync3d() {
  const r = state.route;
  if (!r) return;
  const jams = [], points = [];
  for (const a of alerts.all()) {
    if (isJam(a)) jams.push(jamSpan(r, a));
    else points.push({ p: pointAtDistance(r, a.atS).p, color: COLORS[a.kind] });
  }
  map3d.setData({ route: r, jams, points });
}
async function enable3d() {
  if (!state.nav || use3d) return;
  const nav = state.nav;
  const p = meMarker && map.hasLayer(meMarker) ? [meMarker.getLatLng().lat, meMarker.getLatLng().lng] : state.route.coords[0];
  sync3d();
  const ok = await map3d.start($('slotNav'), {
    theme: document.documentElement.dataset.theme === 'claro' ? 'claro' : 'oscuro',
    center: p, zoom: ZOOM[state.route.mode],
    onUserMove: () => { if (state.nav) { follow = false; $('btnRecenter').hidden = false; } }
  });
  if (state.nav !== nav || !settings.mapa3d) { map3d.hide(); return; }
  if (!ok) {
    toast('El mapa 3D no está disponible ahora; sigo con el plano', 3000);
    return;
  }
  use3d = true;
  $('app').classList.add('map3d');
  layoutMap();
  sync3d();
  if (state.nav.lastFix) onFix(state.nav.lastFix);
}
function disable3d() {
  if (!use3d) { map3d.hide(); return; }
  use3d = false;
  map3d.hide();
  $('app').classList.remove('map3d');
  layoutMap();
  if (state.nav && state.nav.lastFix) { map.invalidateSize(); onFix(state.nav.lastFix); }
}
$('btn3d').addEventListener('click', () => {
  settings.mapa3d = !settings.mapa3d;
  save();
  renderCompass();
  if (settings.mapa3d) enable3d(); else disable3d();
});

$('btnCompass').addEventListener('click', () => {
  settings.norteArriba = !settings.norteArriba;
  save();
  layoutMap();
  if (use3d && state.nav && state.nav.lastFix) onFix(state.nav.lastFix);
  toast(settings.norteArriba ? 'Mapa con el norte arriba' : 'Mapa orientado según la marcha', 1800);
});
window.addEventListener('resize', () => { if (rot.on) { rot.on = false; layoutMap(); } });

function drawRoute(route) {
  ensureMap();
  // En villavesa: tramos a pie punteados y cada autobús con el color de su línea.
  transitLayer.clearLayers();
  routeGlow.setLatLngs(route.segs ? [] : route.coords);
  routeLine.setLatLngs(route.segs ? [] : route.coords);
  if (route.segs) {
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--bone').trim() || '#EDEBE4';
    for (const sg of route.segs) {
      if (sg.type === 'walk') L.polyline(sg.coords, { color: ink, weight: 4, opacity: 0.9, dashArray: '1 9', lineCap: 'round' }).addTo(transitLayer);
      else {
        L.polyline(sg.coords, { color: sg.color, weight: 16, opacity: 0.25, lineCap: 'round', lineJoin: 'round' }).addTo(transitLayer);
        L.polyline(sg.coords, { color: sg.color, weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(transitLayer);
      }
    }
    for (const l of route.journey.legs) {
      if (l.type !== 'bus') continue;
      for (const pt of [l.board, l.alight]) L.circleMarker(pt.p, { radius: 6, color: '#0A0A0A', weight: 2, fillColor: l.route.color, fillOpacity: 1 }).addTo(transitLayer);
    }
  }
  destMarker.setLatLng(route.coords[route.coords.length - 1]).addTo(map);
  // Si el mapa estaba en plena animación, Leaflet puede dejar la línea sin pintar: la repintamos.
  map.once('moveend', () => { routeGlow.redraw(); routeLine.redraw(); });
  setTimeout(() => { routeGlow.redraw(); routeLine.redraw(); }, 400);
  if (use3d) sync3d();
}

// Tramo de la ruta entre s0 y s1 (metros desde el inicio).
function routeSlice(route, s0, s1) {
  const out = [pointAtDistance(route, s0).p];
  for (let i = 0; i < route.coords.length; i++) if (route.cum[i] > s0 && route.cum[i] < s1) out.push(route.coords[i]);
  out.push(pointAtDistance(route, s1).p);
  return out;
}
// Tramo de una retención o incidencia: al menos 160 m para que se vea.
function jamSpan(route, a) {
  const end = Math.max(a.endS || a.atS, a.atS + 160);
  const s0 = Math.max(0, a.atS - Math.max(0, 160 - (end - a.atS)) / 2);
  return routeSlice(route, s0, Math.min(route.distance, end));
}
const isJam = (a) => a.tt && (a.kind === 'traffic' || a.kind === 'accident') && a.sev >= 2;
// La retención que más importa: la más grave, la que más retrasa y, si no, la primera.
function mainJam() {
  return alerts.all().filter(isJam).sort((x, y) => y.sev - x.sev || (y.delay || 0) - (x.delay || 0) || x.atS - y.atS)[0] || null;
}

function drawAlertMarkers() {
  if (!map || !state.route) return;
  alertLayer.clearLayers();
  const main = mainJam();
  for (const a of alerts.all()) {
    if (isJam(a)) {
      // Retenciones y cortes: el tramo afectado pintado encima de la ruta, con rayas que avanzan.
      const span = jamSpan(state.route, a);
      L.polyline(span, { color: '#7A0A00', weight: 12, opacity: 0.95, lineCap: 'round', interactive: false }).addTo(alertLayer);
      L.polyline(span, { color: '#FFFFFF', weight: 3, opacity: 0.95, dashArray: '2 10', lineCap: 'round', className: 'jam-flow', interactive: false }).addTo(alertLayer);
      if (a === main) {
        L.marker(span[Math.floor(span.length / 2)], {
          icon: L.divIcon({ className: '', html: `<div class="jam-pill"><span class="jp-dot"></span>${a.short || 'Tráfico'}${a.delay ? ` · <b>+${a.delay} min</b>` : ''}</div>`, iconSize: [0, 0], iconAnchor: [0, 0] }),
          interactive: false, keyboard: false, zIndexOffset: 1000
        }).addTo(alertLayer);
      }
      continue;
    }
    const p = pointAtDistance(state.route, a.atS).p;
    L.marker(p, {
      icon: L.divIcon({ className: '', html: `<div class="al-marker" style="background:${COLORS[a.kind]}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }),
      interactive: false, keyboard: false
    }).addTo(alertLayer);
  }
  if (use3d) sync3d();
}

/* Al calcular la ruta, si hay una retención, el mapa se acerca a ella unos segundos
   para enseñarla y luego vuelve a la ruta entera (salvo que toques el mapa). */
let jamTimer = null, jamPrev = null;
function cancelJamReturn() { clearTimeout(jamTimer); jamTimer = null; jamPrev = null; }
function flyToAlert(a, { back = true } = {}) {
  const route = state.route;
  if (!map || !route || state.nav) return;
  cancelJamReturn();
  const pts = isJam(a) ? jamSpan(route, a) : [pointAtDistance(route, a.atS).p];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const b = L.latLngBounds(pts);
  // Se vuelve exactamente a la vista de antes (si se encadenan varios, a la primera).
  const prev = jamPrev || { c: map.getCenter(), z: map.getZoom() };
  jamPrev = prev;
  map.flyToBounds(b, { paddingTopLeft: [60, 80], paddingBottomRight: [60, 30], maxZoom: 16, duration: reduce ? 0 : 1.3, animate: !reduce });
  if (back) {
    jamTimer = setTimeout(() => {
      jamTimer = null;
      jamPrev = null;
      if (state.route === route && !state.nav) map.flyTo(prev.c, prev.z, { duration: reduce ? 0 : 1.3, animate: !reduce });
    }, 5500);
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

let sunByGps = false;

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
    if (!sunByGps) { sunByGps = true; applyTheme(true); }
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

/* ---------------- Villavesa de A a B ---------------- */

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };
const BUS_WHY = {
  origen: 'No hay paradas de villavesa a menos de 900 m del origen. La villavesa solo cubre la Comarca de Pamplona.',
  destino: 'No hay paradas de villavesa a menos de 900 m del destino. La villavesa solo cubre la Comarca de Pamplona.',
  sin: 'No hay villavesas que te lleven en las próximas 3 horas. Prueba a pie o en bici.'
};

async function planBus(a, b) {
  let data;
  try { data = await loadBusData(); } catch { throw Object.assign(new Error('Sin horarios'), { userMsg: 'No se pudieron cargar los horarios de las villavesas. Revisa la conexión.' }); }
  const plan = planTrip(data, a, b, new Date());
  if (!plan.options.length) throw Object.assign(new Error('Sin villavesa'), { userMsg: BUS_WHY[plan.reason] || BUS_WHY.sin });
  state.transit = { data, plan, sel: 0, at: Date.now() };
  return buildTransitRoute(data, plan.options[0]);
}

async function selectTransit(i) {
  const tr = state.transit;
  if (!tr || tr.sel === i || state.nav) return;
  tr.sel = i;
  const seq = ++state.routeSeq;
  renderRouteCard();
  const route = await buildTransitRoute(tr.data, tr.plan.options[i]);
  if (seq !== state.routeSeq || state.nav) return;
  route.mode = 'bus';
  applyRoute(route, false);
}

// En el plan, si ya se ha pasado la hora de salir de la opción elegida, se vuelve a buscar.
setInterval(() => {
  const tr = state.transit;
  if (!tr || state.nav || settings.mode !== 'bus' || $('app').dataset.screen !== 'plan' || !state.route || state.route.mode !== 'bus') return;
  if (nowMin() > tr.plan.options[tr.sel].dep + 0.5) computeRoute({ keepCard: true });
}, 30000);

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
    if (mode !== 'bus') state.transit = null;
    const route = mode === 'bus' ? await planBus(a, b) : await getRoute(mode, settings.bike, a, b);
    if (seq !== state.routeSeq) return null;
    route.mode = mode;
    applyRoute(route, silent);
    // Límites de velocidad (de OpenStreetMap, vía BRouter), en segundo plano.
    if (mode === 'coche') {
      getSpeedLimits(a, b)
        .then((br) => { if (state.route === route) route.limits = matchLimits(route, br); })
        .catch((e) => console.warn('Sin límites de velocidad', e));
    }
    return route;
  } catch (e) {
    if (seq !== state.routeSeq) return null;
    console.error(e);
    if (!silent) {
      $('routeCard').hidden = true;
      if (e.message === 'Sin ubicación') state.pendingMe = true;
      planMsg(e.userMsg || (e.message === 'Sin ubicación' ? 'No tengo tu ubicación. Activa el GPS o escribe el origen.' : 'No se pudo calcular la ruta. Revisa la conexión o prueba otro destino.'), true);
    }
    return null;
  }
}

// Pone una ruta ya calculada como la actual: tarjeta, mapa, tiempo y tráfico.
function applyRoute(route, silent) {
  {
    route.guide = route.steps.filter((s) => !isSilent(s));
    route.limits = null;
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
  }
}

function lineChip(route) {
  const c = document.createElement('span');
  c.className = 'line-chip';
  c.textContent = route.short;
  c.style.background = route.color;
  c.style.color = route.text;
  return c;
}

// Tarjeta de la ruta en villavesa: salida, llegada, opciones y etapas.
function renderBusCard(r) {
  const tr = state.transit;
  const opt = tr.plan.options[tr.sel];
  const t = fmtMin((opt.arr - opt.dep) * 60);
  $('rcMin').textContent = t.n;
  $('rcMinU').textContent = t.u;
  const leave = opt.dep - nowMin();
  $('rcMeta').innerHTML = '';
  $('rcMeta').append(leave < 1 ? 'sal ya' : `sal a las ${fmtClockMin(opt.dep)}`, document.createElement('br'), 'llegada ' + fmtClockMin(opt.arr));
  $('rcTag').textContent = opt.buses === 1 ? 'Directo' : `${opt.buses - 1} transbordo${opt.buses > 2 ? 's' : ''}`;
  const bar = $('rcBar');
  bar.innerHTML = '';
  let tt = opt.dep;
  for (const l of opt.legs) {
    const i = document.createElement('i');
    if (l.type === 'walk') { i.style.flex = Math.max(l.min, 0.5); i.style.background = 'var(--smoke)'; tt = l.arr; }
    else {
      if (l.board.t - tt > 0.5) { const w = document.createElement('i'); w.style.flex = l.board.t - tt; w.style.background = 'var(--line)'; bar.appendChild(w); }
      i.style.flex = l.alight.t - l.board.t; i.style.background = l.route.color; tt = l.alight.t;
    }
    bar.appendChild(i);
  }
  let note = `${Math.round(opt.walk / 10) * 10} m a pie · horarios programados`;
  if (tr.plan.walkOnly <= opt.arr - nowMin() + 2) note += ` · andando tardas ${Math.round(tr.plan.walkOnly)} min`;
  $('rcNote').textContent = note;
  // Opciones
  const box = $('rcOptions');
  box.innerHTML = '';
  box.hidden = tr.plan.options.length < 2;
  tr.plan.options.forEach((o, i) => {
    const b = document.createElement('button');
    b.className = 'opt';
    b.setAttribute('aria-pressed', String(i === tr.sel));
    const tm = document.createElement('span'); tm.className = 'o-time'; tm.textContent = `${fmtClockMin(o.dep)} → ${fmtClockMin(o.arr)}`;
    const ls = document.createElement('span'); ls.className = 'o-lines';
    o.legs.forEach((l, j) => {
      if (l.type === 'bus') ls.appendChild(lineChip(l.route));
      else if (j === 0 && l.min >= 1) { const w = document.createElement('span'); w.className = 'o-walk'; w.textContent = `${Math.round(l.min)}′ a pie`; ls.appendChild(w); }
    });
    const du = document.createElement('span'); du.className = 'o-dur'; du.textContent = Math.round(o.arr - o.dep) + '′';
    b.append(tm, ls, du);
    b.addEventListener('click', () => selectTransit(i));
    box.appendChild(b);
  });
  // Etapas
  const ul = $('rcLegs');
  ul.innerHTML = '';
  ul.hidden = false;
  const item = (color, kick, title, sub, extra) => {
    const li = document.createElement('li');
    li.innerHTML = `<div class="tl-rail"><span class="d"></span><span class="ln"></span></div>`;
    li.querySelector('.d').style.background = color;
    const body = document.createElement('div'); body.className = 'tl-body';
    const k = document.createElement('div'); k.className = 'tl-kick'; k.textContent = kick;
    const ti = document.createElement('div'); ti.className = 'tl-title';
    if (typeof title === 'string') ti.textContent = title; else ti.append(...title);
    const sb = document.createElement('div'); sb.className = 'tl-sub'; sb.textContent = sub || '';
    body.append(k, ti, sb);
    if (extra) body.append(extra);
    li.appendChild(body);
    ul.appendChild(li);
  };
  opt.legs.forEach((l, j) => {
    if (l.type === 'walk') {
      if (l.min < 0.5) return;
      const m = Math.max(1, Math.round(l.min));
      const last = j === opt.legs.length - 1;
      item('var(--smoke)', fmtClockMin(l.dep), last ? `Camina ${m} min hasta el destino` : `Camina ${m} min hasta la parada ${l.to.stop.id}`, last ? '' : l.to.name);
    } else {
      const wait = l.board.t - (j ? (opt.legs[j - 1].arr ?? opt.legs[j - 1].alight.t) : opt.dep);
      item(l.route.color, fmtClockMin(l.board.t) + (wait >= 1 ? ` · esperas ${Math.round(wait)} min` : ''),
        [lineChip(l.route), document.createTextNode('→ ' + l.headsign)],
        `Sube en ${l.board.name} (parada ${l.board.stop.id}) · ${l.stops} parada${l.stops > 1 ? 's' : ''} · bájate en ${l.alight.name} a las ${fmtClockMin(l.alight.t)}`,
        realtimeLink(l.board.stop.id, 'link-btn leg-rt'));
    }
  });
  item('var(--signal)', fmtClockMin(opt.arr), 'Llegada', state.to ? state.to.label : '');
}

function renderRouteCard() {
  const r = state.route;
  const mode = r.mode;
  $('routeCard').hidden = false;
  $('btnStartMirror').hidden = mode === 'bus';
  if (mode === 'bus' && state.transit) { renderBusCard(r); return; }
  $('rcOptions').hidden = true;
  $('rcLegs').hidden = true;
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
    if (pct != null) { seg(Math.max(pct, 1), 'var(--ice)'); seg(Math.max(100 - pct, 1), 'var(--smoke)'); } else seg(1, 'var(--ice)');
    note = settings.bike === 'carril' ? 'Prioriza vías ciclistas y calles con poco tráfico' : 'Más directa: puede usar calles con tráfico';
    if (r.ascend) note += ` · desnivel +${Math.round(r.ascend)} m`;
  } else if (mode === 'pie') {
    tag = 'A pie'; seg(1, 'var(--bone)'); note = 'Ruta peatonal';
  } else {
    tag = 'Más rápida'; seg(1, 'var(--bone)');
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
    const jam = mainJam();
    if (jam && !route.jamShown && !state.nav) {
      route.jamShown = true;
      setTimeout(() => { if (state.route === route && !state.nav) flyToAlert(jam); }, 900);
    }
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
    li.innerHTML = '<span class="d" style="background:var(--smoke)"></span>';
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
    // Tocar un aviso acerca el mapa a ese punto.
    if (!state.nav) {
      li.classList.add('tap');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.title = 'Ver en el mapa';
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); } });
      li.addEventListener('click', () => {
        flyToAlert(a);
        $('routeCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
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
  if (a) {
    const icon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[a.kind]}"/></svg>`;
    $('hudWarn').style.setProperty('--c', COLORS[a.kind]);
    $('hudWarnIcon').innerHTML = icon;
    $('hudWarnText').textContent = hudText(a, state.nav ? state.nav.s : 0, secPerM());
    $('hudWarnMini').style.setProperty('--c', COLORS[a.kind]);
    $('hudWarnMini').innerHTML = icon;
  }
  updateHudSide();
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
      col.innerHTML = `<div class="bar-box"><i style="height:${h}px;background:${wet ? 'var(--amber)' : 'var(--line)'}"></i></div>` +
        `<span class="t" style="color:${cold ? 'var(--ice)' : 'var(--bone)'}">${sl.temp != null ? Math.round(sl.temp) + '°' : '–'}</span><span class="h">${sl.at}</span>`;
      bars.appendChild(col);
    }
    $('wxHead').textContent = rainAt ? 'Lluvia ' + rainAt : 'Sin lluvia';
    $('wxHead').style.color = rainAt ? 'var(--amber)' : '';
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
    li.innerHTML = `<div class="tl-rail"><span class="d" style="background:${c};box-shadow:0 0 0 3px var(--void),0 0 10px ${c}"></span><span class="ln"></span></div>`;
    const body = document.createElement('div');
    body.className = 'tl-body';
    const k = document.createElement('div'); k.className = 'tl-kick'; k.style.color = c; k.textContent = kickText(a, s, secPerM());
    const t = document.createElement('div'); t.className = 'tl-title'; t.textContent = a.title;
    const sb = document.createElement('div'); sb.className = 'tl-sub'; sb.textContent = a.sub || '';
    body.append(k, t, sb);
    li.appendChild(body);
    ul.appendChild(li);
  }
  syncSwitches();
  $('ttKey').value = settings.ttKey;
  if (settings.ttKey && keyChecked !== settings.ttKey) checkTrafficKey();
}

function syncSwitches() {
  document.querySelectorAll('.switch').forEach((b) => b.setAttribute('aria-checked', String(!!settings[b.dataset.set])));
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
  if (k === 'temaAuto') applyTheme(true);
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

const HUD_NEAR = 300;     // metros: por debajo, el modo espejo enseña la distancia
const STREET_MS = 6000;   // lo que dura el nombre de la calle en grande en el modo espejo
const ZOOM = { coche: 17, bici: 17, pie: 18, bus: 17 };
const STRAIGHT = { type: 'continue', mod: 'straight' };
// Distancias a las que habla la voz. Solo la primera dice la calle (y el carril);
// la última es «Ahora…». En coche depende de la velocidad.
function voiceLevels(mode, speed) {
  if (mode === 'coche') return speed > 18 ? [1800, 600, 180] : [500, 70];
  if (mode === 'bici') return [150, 30];
  return [60, 15];
}
// Separación mínima entre dos frases sobre la misma maniobra.
const VOICE_GAP = { coche: 150, bici: 40, pie: 15, bus: 15 };
const isBus = (g) => g.type === 'board' || g.type === 'alight';
let wakeLock = null;
let timers = [];

async function keepAwake() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* sin permiso */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.nav) keepAwake();
});

const isRoundabout = (g) => ['roundabout', 'rotary', 'roundabout turn'].includes(g.type);

// Frase de una maniobra. La calle y el carril solo cuando `first` (la primera vez).
function phrase(g, first) {
  if (isBus(g)) return busSpeech(g, false, first);
  let t = maneuverText(g);
  if (first && g.name && g.type !== 'arrive' && g.type !== 'use lane') t += (isRoundabout(g) ? ', hacia ' : ' por ') + g.name;
  const li = first && g.type !== 'use lane' ? laneInfo(g.lanes) : null;
  if (li) t += '. Colócate ' + li.where;
  return t;
}

function startNav({ mirror = false } = {}) {
  const route = state.route;
  if (!route) return;
  const sim = $('simToggle').checked || !state.gps;
  if (!state.gps && !$('simToggle').checked) toast('Sin GPS: arranco en modo simulación');
  cancelJamReturn();
  state.nav = { s: 0, idx: 0, off: 0, lastReroute: 0, vs: {}, sim, simS: 0, arrived: false, speed: 0, over: false, hudNear: false };
  alerts.reset();
  hudSt.until = 0;
  follow = true;
  $('btnRecenter').hidden = true;
  $('simBadge').hidden = !sim;
  $('sheet').hidden = true;
  setScreen('nav');
  rot.deg = 0;
  rot.b3d = 0;
  moveMapTo('slotNav');
  if (settings.mapa3d) enable3d();
  map.setZoom(ZOOM[route.mode]);
  keepAwake();
  const g = nextGuide(0);
  if (g) {
    const d0 = route.cum[g.idx];
    speak(g.type === 'arrive' ? `Ruta iniciada. Destino a ${spokenDist(d0)}`
      : isBus(g) ? 'Ruta iniciada. ' + busSpeech(g, d0 < 20, true)
      : `Ruta iniciada. En ${spokenDist(d0)}, ${phrase(g, true).toLowerCase()}`, true);
    // No repetimos los avisos de voz que ya cubre esta primera frase.
    const covered = (g.levels || voiceLevels(route.mode, 0)).filter((lv) => lv >= d0 * 0.6);
    state.nav.vs[route.guide.indexOf(g)] = { last: covered.length ? Math.min(...covered) : Infinity, lastD: d0, named: true };
    if (g.type !== 'arrive' && !isBus(g)) showHudStreet(g);
  }
  $('btnMirror').hidden = $('btnArrows').hidden = route.mode === 'bus';
  timers.push(setInterval(() => refreshWeather(state.nav ? state.nav.s : 0), 10 * 60 * 1000));
  timers.push(setInterval(refreshTraffic, 3 * 60 * 1000));
  if (sim) startSim();
  else if (state.gps) onFix(state.gps);
  if (mirror) enterHud('espejo');
}

function stopNav() {
  stopSim();
  timers.forEach(clearInterval);
  timers = [];
  alerts.dismiss();
  state.nav = null;
  hudSt.until = 0;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  exitHud();
  disable3d();
  setScreen('plan');
  layoutMap();
  if (state.route) {
    moveMapTo('slotPlan');
    setTimeout(() => map.fitBounds(L.latLngBounds(state.route.coords), { padding: [24, 24] }), 80);
  }
  renderPlanAlerts();
}

function nextGuide(s) {
  const r = state.route;
  let i = r.guide.findIndex((g) => r.cum[g.idx] > s + 3);
  if (i < 0) i = r.guide.length - 1;
  // En villavesa, mientras esperas en la parada sigue el aviso de subir (hasta que sale el autobús).
  const prev = r.guide[i - 1];
  const leg = prev && (prev.type === 'board' ? prev.leg : prev.type === 'alight' ? prev.next : null);
  if (leg && nowMin() < leg.board.t + 0.5 && s < r.cum[prev.idx] + 60) return prev;
  return r.guide[i];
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
  } else if (route.mode !== 'bus' && ++nav.off >= 3 && Date.now() - nav.lastReroute > 15000) {
    reroute(fix.p);
  }
  nav.speed = fix.speed || 0;
  const heading = fix.heading != null && !isNaN(fix.heading) && nav.speed > 1
    ? fix.heading : bearing(route.coords[nav.idx], route.coords[Math.min(nav.idx + 1, route.coords.length - 1)]);
  nav.lastFix = fix;
  // Rumbo del mapa: hacia dónde va la ruta 30 m por delante (más estable que el del GPS).
  const ahead = sn.dist <= thr ? bearing(pointAtDistance(route, nav.s).p, pointAtDistance(route, Math.min(route.distance, nav.s + 30)).p) : heading;
  const z = (route.mode === 'coche' && nav.speed > 17) || (route.mode === 'bus' && nav.speed > 5) ? 16 : ZOOM[route.mode];
  if (use3d) {
    map3d.setMe(fix.p, heading);
    // Pequeñas oscilaciones del rumbo no giran la cámara.
    const prev = rot.b3d || 0;
    const d = ((ahead - prev) % 360 + 540) % 360 - 180;
    if (Math.abs(d) >= 4 || settings.norteArriba) rot.b3d = settings.norteArriba ? 0 : prev + d;
    if (follow) map3d.follow(fix.p, { bearing: rot.b3d, zoom: z + 0.3, pitch: settings.norteArriba ? 35 : 58 });
    renderCompass();
  } else {
    setMe(fix.p, heading);
    applyBearing(ahead);
    if (follow) map.setView(fix.p, z, { animate: true, duration: 0.8 });
  }
  const remaining = Math.max(0, route.distance - nav.s);
  if (remaining < 25 || haversine(fix.p, route.coords[route.coords.length - 1]) < 20) {
    arrive();
    return;
  }
  renderGuidance();
  alerts.tick({ s: nav.s, speed: nav.speed, mode: route.mode });
}

// Velocidad y límite. Si te pasas, el número se enmarca en rojo y parpadea
// suavemente hasta que bajes (con 2 km/h de margen para no parpadear por el ruido del GPS).
function renderSpeed(kmh) {
  const nav = state.nav, route = state.route;
  const lim = route.mode === 'coche' && route.limits ? route.limits[Math.min(nav.idx + 1, route.limits.length - 1)] : null;
  if (!lim) nav.over = false;
  else if (kmh >= lim + 3) nav.over = true;
  else if (kmh <= lim) nav.over = false;
  for (const id of ['speedLimit', 'hudLimit']) {
    $(id).hidden = !lim;
    if (lim) $(id).textContent = lim;
  }
  $('speedBox').classList.toggle('over', nav.over);
  $('hudSpeedBox').classList.toggle('over', nav.over);
  $('speed').textContent = kmh;
  $('hudSpeed').textContent = kmh;
}

function renderGuidance() {
  const nav = state.nav, route = state.route;
  const g = nextGuide(nav.s);
  const gi = route.guide.indexOf(g);
  const dist = Math.max(0, route.cum[g.idx] - nav.s);
  const d = fmtDist(dist);
  const levels = g.levels || voiceLevels(route.mode, nav.speed);
  const lanes = laneInfo(g.lanes);
  // Solo se redibuja al cambiar de maniobra (si no, la animación volvería a empezar).
  const mk = [state.routeSeq, gi, g.idx, g.type, g.mod, g.exit].join(':');
  if ($('manIcon').dataset.k !== mk) { $('manIcon').dataset.k = mk; $('manIcon').innerHTML = arrowSvg(g); }
  $('manDist').textContent = d.n;
  $('manDistU').textContent = d.u;
  $('manText').textContent = isBus(g) ? busManeuver(g) : maneuverText(g);
  $('manStreet').textContent = isBus(g) ? busInfo(g, nav.s, nowMin()) : g.name || '';
  // Carriles: desde que toca prepararse para la maniobra.
  const showLanes = !!lanes && dist <= Math.max(levels[0], 800);
  $('manLanes').hidden = !showLanes;
  if (showLanes) $('manLanes').innerHTML = lanesHtml(lanes.lanes);
  // Siguiente maniobra si está cerca de la actual.
  const g2 = route.guide[gi + 1];
  const chip = $('nextChip');
  if (g2 && route.cum[g2.idx] - route.cum[g.idx] < 1500) {
    chip.hidden = false;
    chip.innerHTML = 'Luego ' + arrowSvg(g2, '', { anim: false });
    const b = document.createElement('b');
    b.textContent = fmtDistText(route.cum[g2.idx] - route.cum[g.idx]);
    chip.appendChild(b);
  } else chip.hidden = true;
  // Villavesa: mientras vas a la parada o esperas, acceso al tiempo real oficial.
  const waitLeg = g.type === 'board' ? g.leg : g.type === 'alight' && g.next && dist < 300 ? g.next : null;
  const rt = $('rtChip');
  rt.hidden = !waitLeg;
  if (waitLeg && rt.dataset.stop !== String(waitLeg.board.stop.id)) {
    rt.dataset.stop = waitLeg.board.stop.id;
    rt.href = REALTIME_URL;
    rt.textContent = `Espera real · parada ${waitLeg.board.stop.id} ↗`;
  }
  // Llegada y velocidad
  const remaining = Math.max(0, route.distance - nav.s);
  // En villavesa manda el horario: la llegada es la del último autobús más lo que queda a pie.
  const remSec = route.journey ? Math.max(0, route.journey.arr - nowMin()) * 60 : remaining * secPerM();
  const eta = route.journey ? fmtClockMin(route.journey.arr) : fmtClock(new Date(Date.now() + remSec * 1000));
  const m = fmtMin(remSec);
  $('eta').textContent = eta;
  $('remain').innerHTML = '';
  $('remain').append(`${m.n} ${m.u}`, document.createElement('br'), fmtDistText(remaining));
  renderSpeed(Math.round(nav.speed * 3.6));
  // Modo espejo. Lejos de la maniobra: flecha recta, tenue. Al acercarse, la flecha
  // de la maniobra (y los carriles) va ganando intensidad; a menos de HUD_NEAR, la distancia.
  const prep = levels[0];
  const near = dist <= HUD_NEAR;
  const showMan = dist <= prep || near;
  const intensity = near ? 1 : showMan ? 0.6 + 0.4 * Math.min(1, Math.max(0, (prep - dist) / Math.max(1, prep - HUD_NEAR))) : 0.45;
  // Rotondas: al acercarte, la vista de cruce con el mapa real debajo.
  const jv = near && isRoundabout(g) && route.mode !== 'bus';
  setHudArrow(showMan ? g : STRAIGHT, showMan ? (jv ? 'jv' + gi : gi) : -1, jv);
  $('hudMain').style.setProperty('--int', intensity.toFixed(2));
  const hudLanes = !!lanes && showMan;
  $('hudLanes').hidden = !hudLanes;
  if (hudLanes) {
    $('hudLanes').innerHTML = lanesHtml(lanes.lanes);
    $('hudLanes').style.setProperty('--n', lanes.lanes.length);
  }
  $('hudDist').textContent = d.n;
  $('hudDistU').textContent = d.u;
  $('hudStreet').textContent = g.name || maneuverText(g);
  $('hudEta').textContent = eta;
  nav.hudNear = near;
  if (alerts.current) {
    $('bnKick').textContent = kickText(alerts.current, nav.s, secPerM());
    renderHudAlert();
  } else updateHudSide();
  // Voz: habla al cruzar cada distancia de `levels` (si ya pasó varias, solo la última).
  const vs = nav.vs[gi] || (nav.vs[gi] = { last: Infinity, lastD: Infinity, named: false });
  const crossed = levels.filter((lv) => dist <= lv);
  if (!crossed.length) return;
  const lv = Math.min(...crossed);
  if (lv >= vs.last || vs.lastD - dist < VOICE_GAP[route.mode]) return;
  const now = lv === levels[levels.length - 1];
  const first = !vs.named;
  vs.last = lv; vs.lastD = dist; vs.named = true;
  if (g.type === 'arrive') speak(now ? 'Estás llegando a tu destino' : `En ${spokenDist(dist)}, llegarás a tu destino`);
  else if (isBus(g)) speak(busSpeech(g, now, first));
  else {
    speak(now ? 'Ahora, ' + phrase(g, first).toLowerCase() : `En ${spokenDist(dist)}, ${phrase(g, first).toLowerCase()}`);
    if (first) showHudStreet(g);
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
    Object.assign(state.nav, { s: 0, idx: 0, vs: {}, simS: 0 });
    renderGuidance();
  }
}

function arrive() {
  const nav = state.nav;
  nav.arrived = true;
  stopSim();
  $('manIcon').innerHTML = arrowSvg({ type: 'arrive' });
  $('manIcon').dataset.k = 'fin';
  $('manDist').textContent = '';
  $('manDistU').textContent = '';
  $('manText').textContent = 'Has llegado';
  $('manStreet').textContent = state.to ? state.to.label : '';
  $('manLanes').hidden = true;
  setHudArrow({ type: 'arrive' }, 'fin');
  $('hudMain').style.setProperty('--int', '1');
  $('hudLanes').hidden = true;
  $('hudStreetInstr').textContent = 'Has llegado';
  $('hudStreetName').textContent = state.to ? state.to.label : '';
  hudSt.until = Infinity;
  updateHudSide();
  speak('Has llegado a tu destino', true);
  toast('Has llegado a tu destino');
  setTimeout(() => { if (state.nav === nav) stopNav(); }, 8000);
}

$('rtChip').addEventListener('click', () => copyStopId($('rtChip').dataset.stop));
$('btnStart').addEventListener('click', () => startNav());
$('btnStartMirror').addEventListener('click', () => startNav({ mirror: true }));
$('btnStop').addEventListener('click', stopNav);
$('btnRecenter').addEventListener('click', () => {
  follow = true;
  $('btnRecenter').hidden = true;
  if (use3d && state.nav && state.nav.lastFix) onFix(state.nav.lastFix);
  else if (state.gps || state.nav) map.setView(meMarker.getLatLng(), ZOOM[state.route.mode]);
});

/* ---------------- Simulación ---------------- */

const SIM_SPEED = { coche: 14, bici: 5, pie: 1.5 }; // m/s
let simTimer = null;
function startSim() {
  stopSim();
  const mult = Number(params.get('simx')) || 1;
  // ?simkmh=70 simula ir a esa velocidad (para probar el aviso de exceso).
  const shown = Number(params.get('simkmh')) / 3.6 || null;
  let last = Date.now();
  simTimer = setInterval(() => {
    const nav = state.nav, route = state.route;
    if (!nav || !route) return stopSim();
    const now = Date.now();
    const base = shown || (route.speedAt ? route.speedAt(nav.simS) : SIM_SPEED[route.mode]);
    nav.simS = Math.min(route.distance, nav.simS + base * mult * ((now - last) / 1000));
    last = now;
    const { p, idx } = pointAtDistance(route, nav.simS);
    const heading = bearing(route.coords[idx], route.coords[Math.min(idx + 1, route.coords.length - 1)]);
    onFix({ p, acc: 5, speed: base, heading, ts: now });
  }, 1000);
}
function stopSim() {
  clearInterval(simTimer);
  simTimer = null;
}

/* ---------------- Modo espejo ---------------- */

// Qué se ve junto a la flecha: 'street' (nombre de la calle, unos segundos),
// 'dist' (cuenta atrás a menos de 300 m), 'warn' (aviso) o 'none' (solo la flecha, centrada).
const hudSt = { until: 0, timer: 0, arrowKey: null };

function showHudStreet(g) {
  const instr = maneuverText(g);
  $('hudStreetInstr').textContent = g.name ? instr : '';
  $('hudStreetName').textContent = g.name || instr;
  hudSt.until = Date.now() + STREET_MS;
  clearTimeout(hudSt.timer);
  hudSt.timer = setTimeout(updateHudSide, STREET_MS + 50);
  updateHudSide();
}

function updateHudSide() {
  const nav = state.nav;
  let side = 'none';
  if (Date.now() < hudSt.until) side = 'street';
  else if (nav && nav.hudNear) side = 'dist';
  else if (alerts.current) side = 'warn';
  const main = $('hudMain');
  if (main.dataset.side !== side) main.dataset.side = side;
  // Si el aviso no cabe porque se está enseñando otra cosa, queda como icono pequeño abajo.
  $('hudWarnMini').hidden = !(alerts.current && side !== 'warn');
}

// Cambia la flecha con un fundido, solo cuando cambia de verdad.
function setHudArrow(g, key, jv = false) {
  if (hudSt.arrowKey === key) return;
  hudSt.arrowKey = key;
  const el = $('hudArrow');
  let html = null;
  if (jv) try { html = junctionHtml(state.route, g); } catch (e) { console.warn('Vista de cruce', e); }
  el.classList.toggle('is-jv', !!html);
  el.innerHTML = html || arrowSvg(g, '', { anim: key !== -1 });
  el.classList.remove('swap');
  void el.offsetWidth;
  el.classList.add('swap');
}

const STRETCH = [1, 1.25, 1.5];
// El modo espejo (reflejado, para el parabrisas) y el modo «solo flechas» (la misma
// pantalla sin reflejar, para llevar el móvil en el soporte, en vertical o en horizontal).
let hudMode = 'espejo';
function applyFlip() {
  const inner = $('hudInner');
  const mirror = hudMode === 'espejo';
  const flip = mirror && settings.flip;
  const k = mirror ? settings.stretch || 1 : 1;
  $('hud').dataset.mode = hudMode;
  $('hud').setAttribute('aria-label', mirror ? 'Modo espejo' : 'Solo flechas');
  $('hudExit').setAttribute('aria-label', mirror ? 'Salir del modo espejo' : 'Volver al mapa');
  inner.style.setProperty('--k', k);
  inner.style.setProperty('--sx', flip && settings.axis === 'h' ? -1 : 1);
  inner.style.setProperty('--sy', (flip && settings.axis === 'v' ? -1 : 1) * k);
  $('hudFlip').setAttribute('aria-pressed', String(settings.flip));
  $('hudFlipLabel').textContent = settings.flip ? 'Ver normal' : 'Volver a espejo';
  $('hudAxisLabel').textContent = settings.axis === 'v' ? 'Eje ↕' : 'Eje ↔';
  $('hudStretchLabel').textContent = 'Estirar ×' + String(k).replace('.', ',');
}

async function enterHud(mode = 'espejo') {
  hudMode = mode === 'flechas' ? 'flechas' : 'espejo';
  applyFlip();
  hudSt.arrowKey = null;
  $('hud').hidden = false;
  if (hudMode === 'espejo') brightnessHint();
  try {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    // En espejo, horizontal; «solo flechas» se adapta a como tengas el móvil.
    if (hudMode === 'espejo' && screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
  } catch { /* iOS no permite bloquear la orientación: se adapta solo */ }
  if (state.nav && !state.nav.arrived) renderGuidance();
  renderHudAlert();
}
// Un navegador no puede cambiar el brillo de la pantalla (solo una app nativa puede),
// así que al entrar en espejo lo recordamos las primeras veces.
let hintTimer;
function brightnessHint() {
  if ((settings.brilloAviso || 0) >= 4) return;
  settings.brilloAviso = (settings.brilloAviso || 0) + 1;
  save();
  const h = $('hudHint');
  h.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { h.hidden = true; }, 7000);
}
$('hudHint').addEventListener('click', () => { $('hudHint').hidden = true; });

function exitHud() {
  if ($('hud').hidden) return;
  $('hud').hidden = true;
  $('hudHint').hidden = true;
  try {
    if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
    if (document.fullscreenElement) document.exitFullscreen();
  } catch { /* nada */ }
  if (map) setTimeout(() => map.invalidateSize(), 100);
}
$('btnMirror').addEventListener('click', () => enterHud('espejo'));
$('btnArrows').addEventListener('click', () => enterHud('flechas'));
$('hudExit').addEventListener('click', exitHud);
$('hudFlip').addEventListener('click', () => { settings.flip = !settings.flip; save(); applyFlip(); });
$('hudAxis').addEventListener('click', () => { settings.axis = settings.axis === 'v' ? 'h' : 'v'; save(); applyFlip(); });
$('hudStretch').addEventListener('click', () => {
  settings.stretch = STRETCH[(STRETCH.indexOf(settings.stretch || 1) + 1) % STRETCH.length];
  save();
  applyFlip();
});

/* ---------------- Villavesas ---------------- */

initBusScreen({
  getMap: () => { ensureMap(); return map; },
  moveMapTo,
  setMe,
  setScreen,
  getGps: () => state.gps,
  hideRoute: () => {
    ensureMap();
    [routeGlow, routeLine, destMarker, alertLayer, transitLayer].forEach((l) => map.removeLayer(l));
  },
  showRoute: () => {
    [routeGlow, routeLine, alertLayer, transitLayer].forEach((l) => l.addTo(map));
    if (state.route) {
      destMarker.addTo(map);
      moveMapTo('slotPlan');
      setTimeout(() => map.fitBounds(L.latLngBounds(state.route.coords), { padding: [24, 24] }), 80);
    }
  },
  // "Ir andando" a una parada: ruta a pie desde donde estás.
  walkTo: (stop) => {
    [routeGlow, routeLine, alertLayer, transitLayer].forEach((l) => l.addTo(map));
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

/* ---------------- Radio ---------------- */

initRadio({ settings, save, toast });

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
