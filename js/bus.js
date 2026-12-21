// Villavesas (autobús urbano de la Comarca de Pamplona): paradas cercanas,
// próximas salidas por línea y hacia dónde te lleva cada autobús.
// Horarios programados del GTFS oficial, preparados por scripts/build_villavesas.py.
import { haversine, fmtDistText } from './geo.js';

const PAMPLONA = [42.8177, -1.6440]; // Plaza del Castillo
const RADIUS = 600;                   // m para "paradas cercanas"
const MAX_STOPS = 8;
const HORIZON = 120;                  // min de salidas a mostrar

let data = null;
let loading = null;

/* ---------------- Datos ---------------- */

function decode(str) {
  const pts = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    pts.push([lat / 1e5, lon / 1e5]);
  }
  return pts;
}

export function loadBusData() {
  if (data) return Promise.resolve(data);
  if (!loading) {
    loading = fetch('data/villavesas.json').then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then((raw) => {
      const stops = raw.stops.map(([id, name, lat, lon], i) => ({ i, id, name, p: [lat, lon] }));
      const routes = raw.routes.map(([short, long, color, text]) => ({ short, long, color, text }));
      const variants = raw.variants.map(([r, dir, headsign, shape, st, offs]) => ({ route: routes[r], dir, headsign, shape, stops: st, offs }));
      // Para cada parada: en qué variantes aparece y en qué posición.
      const atStop = stops.map(() => []);
      variants.forEach((v, vi) => v.stops.forEach((s, k) => atStop[s].push([vi, k])));
      data = { ...raw, stops, routes, variants, atStop, shapeCache: {} };
      return data;
    }).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

export function shapeOf(v) {
  const c = data.shapeCache;
  if (!c[v.shape]) c[v.shape] = data.shapes[v.shape] ? decode(data.shapes[v.shape]) : v.stops.map((s) => data.stops[s].p);
  return c[v.shape];
}

export function nearbyStops(p, radius = RADIUS, max = MAX_STOPS) {
  return data.stops
    .map((s) => ({ s, d: haversine(p, s.p) }))
    .filter((x) => x.d <= radius)
    .sort((a, b) => a.d - b.d)
    .slice(0, max);
}

export function nearestStopDist(p) {
  let best = Infinity;
  for (const s of data.stops) best = Math.min(best, haversine(p, s.p));
  return best;
}

// Salidas desde una parada en las próximas HORIZON min, agrupadas por línea y destino.
export function departures(stopIdx, now = new Date()) {
  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const pos = new Map();
  for (const [vi, k] of data.atStop[stopIdx]) {
    if (k < data.variants[vi].stops.length - 1) {
      if (!pos.has(vi)) pos.set(vi, []);
      pos.get(vi).push(k);
    }
  }
  const out = new Map();
  const yesterday = new Date(now.getTime() - 86400000);
  // Los viajes que pasan de medianoche están en el horario del día anterior (horas > 24).
  for (const [date, shift] of [[now, 0], [yesterday, -1440]]) {
    const si = data.days[ymd(date)];
    if (si == null) continue;
    const sch = data.schedules[si];
    for (let i = 0; i < sch.length; i += 2) {
      const vi = sch[i], start = sch[i + 1];
      const ks = pos.get(vi);
      if (!ks) continue;
      const v = data.variants[vi];
      for (const k of ks) {
        const t = start + v.offs[k] + shift;
        if (t < nowMin - 0.5 || t > nowMin + HORIZON) continue;
        const key = v.route.short + '|' + v.headsign;
        if (!out.has(key)) out.set(key, { route: v.route, headsign: v.headsign, trips: [] });
        out.get(key).trips.push({ vi, k, start: start + shift, t, wait: t - nowMin });
      }
    }
  }
  const groups = [...out.values()];
  groups.forEach((g) => g.trips.sort((a, b) => a.t - b.t));
  groups.sort((a, b) => a.trips[0].t - b.trips[0].t);
  return groups;
}

// Paradas que quedan desde la posición k de un viaje, con su hora de paso.
export function tripAhead(trip) {
  const v = data.variants[trip.vi];
  return v.stops.slice(trip.k).map((s, j) => ({ stop: data.stops[s], t: trip.start + v.offs[trip.k + j] }));
}

export function validity() {
  if (!data) return null;
  const f = (s) => `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;
  return { from: f(data.from), to: f(data.to), hasToday: data.days[ymd(new Date())] != null };
}

// Espera hasta una salida: "ahora", "N min" o, si falta más de una hora, la hora.
export function fmtWait(trip) {
  if (trip.wait < 1) return 'ahora';
  if (trip.wait < 60) return Math.round(trip.wait) + ' min';
  return fmtClockMin(trip.t);
}

export function fmtClockMin(m) {
  const mm = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
}

/* ---------------- Tiempo real oficial ---------------- */

// La web oficial no tiene una dirección por parada: abrimos su página de «Tiempo real»
// y copiamos el número de parada para pegarlo en su buscador.
export const REALTIME_URL = 'https://tuvillavesa.es/es/real-time';

export function copyStopId(id) {
  try {
    if (navigator.clipboard) navigator.clipboard.writeText(String(id)).catch(() => {});
  } catch { /* sin portapapeles */ }
}

export function realtimeLink(stopId, cls = 'link-btn') {
  const a = document.createElement('a');
  a.className = cls;
  a.textContent = `Espera real · ${stopId} ↗`;
  a.title = `Abre el tiempo real oficial; el número de parada ${stopId} queda copiado para pegarlo`;
  a.href = REALTIME_URL;
  a.target = '_blank';
  a.rel = 'noopener';
  a.addEventListener('click', () => copyStopId(stopId));
  return a;
}

/* ---------------- Pantalla ---------------- */

const $ = (id) => document.getElementById(id);

export function initBusScreen(ctx) {
  // ctx: { ensureMap, moveMapTo, getMap, getGps, setMe, setScreen, hideRoute, showRoute, walkTo, toast }
  let layer = null;
  let origin = null;     // punto desde el que se buscan paradas
  let usingCenter = false;
  let openTrip = null;   // { group, trip, stop }
  let timer = null;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const chip = (route) => {
    const c = el('span', 'line-chip', route.short);
    c.style.background = route.color;
    c.style.color = route.text;
    return c;
  };

  function drawStops(list) {
    const map = ctx.getMap();
    map.invalidateSize(); // el mapa acaba de cambiar de sitio y de tamaño
    if (layer) layer.clearLayers(); else layer = L.layerGroup().addTo(map);
    list.forEach(({ s }, n) => {
      L.marker(s.p, {
        icon: L.divIcon({ className: '', html: `<div class="stop-marker">${n + 1}</div>`, iconSize: [24, 24], iconAnchor: [12, 12] }),
        keyboard: false
      }).on('click', () => {
        const card = document.querySelector(`[data-stop="${s.i}"]`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).addTo(layer);
    });
    const pts = list.map((x) => x.s.p).concat([origin]);
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 17 });
    else map.setView(origin, 16);
  }

  function drawTrip(trip) {
    const map = ctx.getMap();
    map.invalidateSize(); // el mapa acaba de cambiar de sitio y de tamaño
    if (layer) layer.clearLayers(); else layer = L.layerGroup().addTo(map);
    const v = data.variants[trip.vi];
    const shape = shapeOf(v);
    L.polyline(shape, { color: v.route.color, weight: 12, opacity: 0.3 }).addTo(layer);
    L.polyline(shape, { color: v.route.color, weight: 5, opacity: 1 }).addTo(layer);
    const ahead = tripAhead(trip);
    ahead.forEach((a, j) => {
      const last = j === ahead.length - 1;
      L.circleMarker(a.stop.p, { radius: j === 0 || last ? 7 : 4, color: '#0A0A0A', weight: 2, fillColor: j === 0 ? '#EDEBE4' : last ? '#FF3B1F' : v.route.color, fillOpacity: 1 }).addTo(layer);
    });
    map.fitBounds(L.latLngBounds(ahead.map((a) => a.stop.p)), { padding: [28, 28] });
  }

  function renderList() {
    openTrip = null;
    const list = $('busList');
    list.innerHTML = '';
    $('busTrip').hidden = true;
    list.hidden = false;
    const near = nearbyStops(origin);
    drawStops(near);
    const val = validity();
    $('busInfo').textContent = val
      ? (val.hasToday ? `Horarios programados · datos hasta el ${val.to}` : `No hay horarios cargados para hoy (datos del ${val.from} al ${val.to})`)
      : '';
    if (!near.length) {
      const box = el('div', 'bus-empty');
      const d = nearestStopDist(origin);
      box.append(el('p', null, d > 20000
        ? 'No estás en la Comarca de Pamplona: aquí no hay paradas de villavesa.'
        : `No hay paradas a menos de ${RADIUS} m. La más cercana está a ${fmtDistText(d)}.`));
      const b = el('button', 'btn-ghost', 'Ver paradas del centro de Pamplona');
      b.addEventListener('click', () => { origin = PAMPLONA; usingCenter = true; renderList(); });
      box.append(b);
      list.append(box);
      return;
    }
    if (usingCenter) list.append(el('p', 'bus-note', 'Mostrando el centro de Pamplona (Plaza del Castillo).'));
    near.forEach(({ s, d }, n) => {
      const card = el('section', 'tile stop-card');
      card.dataset.stop = s.i;
      const head = el('div', 'stop-head');
      const num = el('span', 'stop-num', String(n + 1));
      const tt = el('div', 'stop-title');
      tt.append(el('b', null, s.name), el('small', null, `Parada ${s.id} · ${fmtDistText(d)}${usingCenter ? '' : ` · ${Math.max(1, Math.round(d / 75))} min andando`}`));
      head.append(num, tt);
      card.append(head);
      const groups = departures(s.i);
      if (!groups.length) card.append(el('p', 'bus-note', 'Sin salidas en las próximas 2 horas.'));
      for (const g of groups.slice(0, 6)) {
        const row = el('button', 'dep-row');
        row.type = 'button';
        const dest = el('span', 'dep-dest');
        dest.append(el('span', 'arrow', '→ '), g.headsign);
        const times = el('span', 'dep-times');
        g.trips.slice(0, 3).forEach((t, j) => times.append(el(j === 0 ? 'b' : 'span', null, j === 0 ? fmtWait(t) : fmtClockMin(t.t))));
        row.append(chip(g.route), dest, times);
        row.addEventListener('click', () => renderTrip(g, g.trips[0], s));
        card.append(row);
      }
      const acts = el('div', 'stop-acts');
      const walk = el('button', 'link-btn', 'Ir andando →');
      walk.addEventListener('click', () => {
        clearInterval(timer);
        if (layer) layer.clearLayers();
        ctx.walkTo(s);
      });
      acts.append(walk, realtimeLink(s.id));
      card.append(acts);
      list.append(card);
    });
  }

  function renderTrip(group, trip, stop) {
    openTrip = { group, trip, stop };
    $('busList').hidden = true;
    const box = $('busTrip');
    box.hidden = false;
    box.innerHTML = '';
    const back = el('button', 'link-btn', '← Paradas cercanas');
    back.addEventListener('click', renderList);
    const head = el('div', 'trip-head');
    head.append(chip(group.route));
    const ht = el('div', 'stop-title');
    ht.append(el('b', null, `Hacia ${group.headsign}`), el('small', null, group.route.long));
    head.append(ht);
    // Elegir otra salida de la misma línea
    const pick = el('div', 'trip-pick');
    group.trips.slice(0, 5).forEach((t) => {
      const b = el('button', 'pill', t.wait < 60 ? `${fmtClockMin(t.t)} · ${fmtWait(t)}` : fmtClockMin(t.t));
      b.setAttribute('aria-pressed', String(t === trip));
      b.addEventListener('click', () => renderTrip(group, t, stop));
      pick.append(b);
    });
    const ul = el('ul', 'timeline');
    const ahead = tripAhead(trip);
    ahead.forEach((a, j) => {
      const li = el('li');
      const rail = el('div', 'tl-rail');
      const dot = el('span', 'd');
      dot.style.background = j === 0 ? 'var(--bone)' : j === ahead.length - 1 ? '#FF3B1F' : group.route.color;
      rail.append(dot);
      if (j < ahead.length - 1) rail.append(el('span', 'ln'));
      const body = el('div', 'tl-body');
      const row = el('div', 'row');
      row.append(el('span', 'tl-title', a.stop.name), el('span', 'tl-time', fmtClockMin(a.t)));
      body.append(row);
      if (j === 0) body.append(el('span', 'tl-sub', 'Subes aquí'));
      else if (j === ahead.length - 1) body.append(el('span', 'tl-sub', `Final · ${Math.round(a.t - ahead[0].t)} min de viaje`));
      li.append(rail, body);
      ul.append(li);
    });
    box.append(back, head, pick, ul);
    drawTrip(trip);
    $('bus').scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function open() {
    ctx.setScreen('bus');
    ctx.hideRoute();
    ctx.moveMapTo('slotBus');
    $('busList').innerHTML = '<p class="bus-note">Cargando horarios…</p>';
    $('busTrip').hidden = true;
    try {
      await loadBusData();
    } catch {
      $('busList').innerHTML = '<p class="bus-note err">No se pudieron cargar los horarios. Revisa la conexión.</p>';
      return;
    }
    const g = ctx.getGps();
    usingCenter = !g;
    origin = g ? g.p : PAMPLONA;
    if (g) ctx.setMe(g.p, null);
    renderList();
    clearInterval(timer);
    // Cada 30 s se actualizan las esperas (y las paradas, si te has movido).
    timer = setInterval(() => {
      if (openTrip) return;
      const g2 = ctx.getGps();
      if (g2 && !usingCenter) origin = g2.p;
      const y = $('bus').scrollTop;
      renderList();
      $('bus').scrollTop = y;
    }, 30000);
  }

  function close() {
    clearInterval(timer);
    if (layer) layer.clearLayers();
    ctx.showRoute();
    ctx.setScreen('plan');
  }

  $('btnBus').addEventListener('click', open);
  $('btnBusBack').addEventListener('click', close);
  return { close };
}
