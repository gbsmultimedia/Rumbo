// Servicios externos: búsqueda (Photon), rutas (OSRM y BRouter),
// tiempo (Open-Meteo) e incidencias de tráfico (TomTom, opcional con clave).
import { cumulative, haversine } from './geo.js';

const OSRM = 'https://routing.openstreetmap.de';
const BROUTER = 'https://brouter.de/brouter';
const PHOTON = 'https://photon.komoot.io';
const METEO = 'https://api.open-meteo.com/v1/forecast';
const TOMTOM = 'https://api.tomtom.com/traffic/services/5/incidentDetails';

async function getJSON(url, { timeout = 15000, signal } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  if (signal) signal.addEventListener('abort', () => ctrl.abort());
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- Búsqueda de lugares ---------------- */

function photonLabel(p) {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const main = p.name || street || p.city || '';
  const rest = [p.name && street ? street : null, p.district || p.locality, p.city, p.name ? null : p.state]
    .filter((x, i, arr) => x && x !== main && arr.indexOf(x) === i);
  return { main, sub: rest.slice(0, 2).join(' · ') };
}

export async function searchPlaces(q, near, signal) {
  let url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=6`;
  if (near) url += `&lat=${near[0].toFixed(4)}&lon=${near[1].toFixed(4)}`;
  const data = await getJSON(url, { signal, timeout: 8000 });
  return (data.features || []).map((f) => {
    const l = photonLabel(f.properties);
    return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: l.main, sub: l.sub };
  }).filter((x) => x.label);
}

export async function reverseGeocode(p) {
  try {
    const data = await getJSON(`${PHOTON}/reverse?lat=${p[0]}&lon=${p[1]}&limit=1`, { timeout: 6000 });
    const f = data.features && data.features[0];
    if (!f) return null;
    const l = photonLabel(f.properties);
    return l.main;
  } catch {
    return null;
  }
}

/* ---------------- Rutas ---------------- */

// Formato común de ruta:
// { coords:[[lat,lon]], cum:[m], distance, duration, steps:[{idx, type, mod, exit, name}],
//   cyclePct, ascend, source }

function nearestIndex(coords, p, from) {
  let best = from, bestD = Infinity;
  for (let i = from; i < coords.length; i++) {
    const d = haversine(coords[i], p);
    if (d < bestD) { bestD = d; best = i; }
    if (bestD < 1 && i > from + 3) break;
  }
  return best;
}

async function osrmRoute(profile, a, b) {
  const url = `${OSRM}/routed-${profile}/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}` +
    '?overview=full&geometries=geojson&steps=true&alternatives=false';
  const data = await getJSON(url);
  if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error('Sin ruta');
  const r = data.routes[0];
  const coords = r.geometry.coordinates.map((c) => [c[1], c[0]]);
  const steps = [];
  let last = 0;
  for (const leg of r.legs) {
    for (const st of leg.steps) {
      const m = st.maneuver;
      const idx = nearestIndex(coords, [m.location[1], m.location[0]], last);
      last = idx;
      // Carriles (si OpenStreetMap los tiene): los de la intersección de la maniobra.
      const it = st.intersections && st.intersections[0];
      const lanes = it && it.lanes && it.lanes.length > 1
        ? it.lanes.map((l) => ({ ind: l.indications || ['none'], ok: !!l.valid, use: l.valid_indication || null }))
        : null;
      steps.push({ idx, type: m.type, mod: m.modifier || 'straight', exit: m.exit || null, name: st.name || st.ref || '', lanes,
        bIn: m.bearing_before, bOut: m.bearing_after, side: st.driving_side || 'right' });
    }
  }
  // Rotondas: ángulo real entre la entrada y la salida (para dibujarla), con el rumbo de
  // salida del paso «exit roundabout» que OSRM pone justo detrás.
  steps.forEach((st, i) => {
    const nx = steps[i + 1];
    if (/roundabout|rotary/.test(st.type) && !/^exit/.test(st.type) && nx && /^exit (roundabout|rotary)/.test(nx.type)) {
      st.turn = ((nx.bOut - st.bIn) % 360 + 540) % 360 - 180;
    }
  });
  return { coords, cum: cumulative(coords), distance: r.distance, duration: r.duration, steps, cyclePct: null, ascend: null, source: 'osrm-' + profile };
}

// Códigos de indicaciones de BRouter.
const BR_CMD = {
  1: ['continue', 'straight'], 2: ['turn', 'left'], 3: ['turn', 'slight left'], 4: ['turn', 'sharp left'],
  5: ['turn', 'right'], 6: ['turn', 'slight right'], 7: ['turn', 'sharp right'], 8: ['fork', 'left'],
  9: ['fork', 'right'], 10: ['turn', 'uturn'], 11: ['turn', 'uturn'], 12: ['turn', 'uturn'],
  13: ['continue', 'straight'], 14: ['roundabout', 'right'], 15: ['roundabout', 'left'],
  16: ['continue', 'straight'], 17: ['off ramp', 'left'], 18: ['off ramp', 'right']
};

const CYCLE_RE = /highway=cycleway|cycleway(:\w+)?=(lane|track|exclusive|separate|shared_lane)|bicycle=designated|highway=path.*bicycle=yes/;

async function brouterRoute(profile, a, b) {
  const url = `${BROUTER}?lonlats=${a[1]},${a[0]}|${b[1]},${b[0]}&profile=${profile}&alternativeidx=0&format=geojson&timode=3`;
  const data = await getJSON(url, { timeout: 20000 });
  const f = data.features && data.features[0];
  if (!f) throw new Error('Sin ruta');
  const coords = f.geometry.coordinates.map((c) => [c[1], c[0]]);
  const p = f.properties;
  const steps = [{ idx: 0, type: 'depart', mod: 'straight', exit: null, name: '' }];
  for (const h of p.voicehints || []) {
    const [idx, cmd, exit] = h;
    const [type, mod] = BR_CMD[cmd] || ['continue', 'straight'];
    steps.push({ idx: Math.min(idx, coords.length - 1), type, mod, exit: exit || null, name: '' });
  }
  steps.push({ idx: coords.length - 1, type: 'arrive', mod: 'straight', exit: null, name: '' });
  // Porcentaje del recorrido por vías ciclistas, a partir de las etiquetas OSM.
  let cyc = 0, tot = 0;
  const msgs = p.messages || [];
  for (let i = 1; i < msgs.length; i++) {
    const dist = Number(msgs[i][3]) || 0;
    tot += dist;
    if (CYCLE_RE.test(msgs[i][9] || '')) cyc += dist;
  }
  const distance = Number(p['track-length']) || 0;
  // BRouter estima el tiempo para una bici rápida; lo ajustamos a ~16 km/h de media urbana.
  const duration = Math.max(Number(p['total-time']) || 0, distance / 4.4);
  return {
    coords, cum: cumulative(coords), distance, duration, steps,
    cyclePct: tot ? Math.round((cyc / tot) * 100) : null,
    ascend: Number(p['filtered ascend']) || 0, source: 'brouter-' + profile
  };
}

export async function getRoute(mode, bikePref, a, b) {
  if (mode === 'coche') return osrmRoute('car', a, b);
  if (mode === 'pie') return osrmRoute('foot', a, b);
  const profile = bikePref === 'rapida' ? 'fastbike' : 'safety';
  try {
    return await brouterRoute(profile, a, b);
  } catch (e) {
    console.warn('BRouter falló, uso OSRM bici', e);
    return osrmRoute('bike', a, b);
  }
}

/* ---------------- Límites de velocidad ---------------- */

// OSRM no da los límites de velocidad; BRouter sí trae la etiqueta maxspeed de
// OpenStreetMap en cada tramo. Pedimos la misma ruta en coche a BRouter y
// devolvemos su geometría con el límite de cada tramo (null si no está etiquetado).
const ES_LIMITS = { 'ES:urban': 50, 'ES:rural': 90, 'ES:trunk': 100, 'ES:motorway': 120, 'ES:living_street': 20, 'ES:zone20': 20, 'ES:zone30': 30, 'ES:zone:30': 30 };

function parseMaxspeed(tags) {
  const m = /(?:^|\s)maxspeed=(\S+)/.exec(tags || '');
  if (!m) return null;
  const v = m[1];
  if (ES_LIMITS[v]) return ES_LIMITS[v];
  const n = parseInt(v, 10);
  if (!n || n < 5 || n > 150) return null;
  return /mph/.test(v) ? Math.round(n * 1.609) : n;
}

export async function getSpeedLimits(a, b) {
  const url = `${BROUTER}?lonlats=${a[1]},${a[0]}|${b[1]},${b[0]}&profile=car-fast&alternativeidx=0&format=geojson`;
  const data = await getJSON(url, { timeout: 25000 });
  const f = data.features && data.features[0];
  if (!f) throw new Error('Sin ruta');
  const coords = f.geometry.coordinates.map((c) => [c[1], c[0]]);
  // lim[k] = límite del tramo que termina en el punto k.
  const lim = new Array(coords.length).fill(null);
  const msgs = f.properties.messages || [];
  let ci = 0;
  for (let i = 1; i < msgs.length; i++) {
    const lon = Number(msgs[i][0]) / 1e6, lat = Number(msgs[i][1]) / 1e6;
    let j = ci;
    while (j < coords.length - 1 && (Math.abs(coords[j][0] - lat) > 3e-6 || Math.abs(coords[j][1] - lon) > 3e-6)) j++;
    const v = parseMaxspeed(msgs[i][9]);
    for (let k = ci + 1; k <= j; k++) lim[k] = v;
    ci = j;
  }
  return { coords, lim };
}

/* ---------------- Tiempo ---------------- */

export async function getWeather(points) {
  const lat = points.map((p) => p[0].toFixed(3)).join(',');
  const lon = points.map((p) => p[1].toFixed(3)).join(',');
  const url = `${METEO}?latitude=${lat}&longitude=${lon}` +
    '&minutely_15=precipitation,temperature_2m' +
    '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,wind_gusts_10m,dew_point_2m' +
    '&current=temperature_2m,weather_code&forecast_days=2&timezone=auto&timeformat=unixtime';
  const data = await getJSON(url, { timeout: 12000 });
  if (data.error) throw new Error(data.reason || 'Open-Meteo');
  return Array.isArray(data) ? data : [data];
}

/* ---------------- Tráfico (opcional) ---------------- */

export async function getIncidents(key, bbox) {
  const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay,length,roadNumbers}}}';
  const url = `${TOMTOM}?key=${encodeURIComponent(key)}&bbox=${bbox.join(',')}` +
    `&fields=${encodeURIComponent(fields)}&language=es-ES&timeValidityFilter=present`;
  const data = await getJSON(url, { timeout: 10000 });
  return data.incidents || [];
}
