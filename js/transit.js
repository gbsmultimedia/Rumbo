// Planificador de villavesas de A a B, con transbordos (algoritmo RAPTOR).
// Trabaja sobre los horarios programados que carga bus.js (data/villavesas.json).
// Los tiempos van en minutos desde la medianoche de hoy (pueden pasar de 1440).
import { haversine, cumulative } from './geo.js';
import { getRoute } from './api.js';
import { shapeOf, fmtClockMin } from './bus.js';

const WALK = 75;          // m/min (4,5 km/h)
const DETOUR = 1.3;       // las calles no van en línea recta
const ACCESS = 900;       // m máximos andando hasta la primera parada o desde la última
const TRANSFER = 300;     // m máximos andando en un transbordo
const SLACK = 1;          // min de margen para coger un autobús
const ROUNDS = 3;         // hasta 3 autobuses (2 transbordos)
const MAX_TRIP = 180;     // min: no buscamos viajes más largos

const walkMin = (d) => (d * DETOUR) / WALK;
const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// Paradas a menos de TRANSFER m de cada parada (se calcula una vez).
function transfers(data) {
  if (data.transfers) return data.transfers;
  const S = data.stops;
  const out = S.map(() => []);
  const k = Math.cos((42.8 * Math.PI) / 180);
  for (let i = 0; i < S.length; i++) {
    for (let j = i + 1; j < S.length; j++) {
      const dy = (S[i].p[0] - S[j].p[0]) * 110540, dx = (S[i].p[1] - S[j].p[1]) * 111320 * k;
      const d = Math.hypot(dx, dy);
      if (d <= TRANSFER) {
        out[i].push([j, walkMin(d), d]);
        out[j].push([i, walkMin(d), d]);
      }
    }
  }
  data.transfers = out;
  return out;
}

// Para un día de servicio: por variante, las horas de salida ordenadas.
function startsOf(data, si) {
  data.startsCache = data.startsCache || {};
  if (data.startsCache[si]) return data.startsCache[si];
  const by = new Map();
  const sch = data.schedules[si];
  for (let i = 0; i < sch.length; i += 2) {
    if (!by.has(sch[i])) by.set(sch[i], []);
    by.get(sch[i]).push(sch[i + 1]);
  }
  by.forEach((a) => a.sort((x, y) => x - y));
  data.startsCache[si] = by;
  return by;
}

// Salidas de cada variante alrededor de `now`: ayer (viajes de madrugada), hoy y mañana.
function tripsAround(data, now) {
  const trips = new Map();
  for (const [off, shift] of [[-1, -1440], [0, 0], [1, 1440]]) {
    const si = data.days[ymd(new Date(now.getTime() + off * 86400000))];
    if (si == null) continue;
    startsOf(data, si).forEach((arr, vi) => {
      if (!trips.has(vi)) trips.set(vi, []);
      const t = trips.get(vi);
      for (const s of arr) t.push(s + shift);
    });
  }
  trips.forEach((a) => a.sort((x, y) => x - y));
  return trips;
}

// Primer viaje de la variante que pasa por la posición k a partir de t.
function firstTrip(starts, offK, t) {
  let lo = 0, hi = starts.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (starts[m] + offK < t) lo = m + 1; else hi = m;
  }
  return lo < starts.length ? starts[lo] : null;
}

function nearStops(data, p, max) {
  const out = [];
  data.stops.forEach((s) => {
    const d = haversine(p, s.p);
    if (d <= max) out.push([s.i, walkMin(d), d]);
  });
  return out;
}

// Una búsqueda RAPTOR saliendo a la hora t0. Devuelve los mejores viajes para
// 1, 2 y 3 autobuses (solo los que llegan antes que con menos autobuses).
function raptor(data, trips, from, to, t0) {
  const N = data.stops.length;
  const xfer = transfers(data);
  const access = nearStops(data, from, ACCESS);
  const egress = new Map(nearStops(data, to, ACCESS).map(([s, w, d]) => [s, [w, d]]));
  if (!access.length || !egress.size) return [];
  const best = new Float64Array(N).fill(Infinity);
  const arr = [], par = [];
  arr[0] = new Float64Array(N).fill(Infinity);
  par[0] = new Array(N).fill(null);
  let marked = new Set();
  for (const [s, w, d] of access) {
    arr[0][s] = t0 + w;
    best[s] = t0 + w;
    par[0][s] = { type: 'access', w, d };
    marked.add(s);
  }
  let bestTarget = t0 + MAX_TRIP;
  const results = [];
  for (let r = 1; r <= ROUNDS && marked.size; r++) {
    arr[r] = Float64Array.from(arr[r - 1]);
    par[r] = new Array(N).fill(null);
    // Variantes que pasan por paradas marcadas, desde la primera posición marcada.
    const queue = new Map();
    for (const s of marked) {
      for (const [vi, k] of data.atStop[s]) {
        if (!trips.has(vi)) continue;
        if (!queue.has(vi) || queue.get(vi) > k) queue.set(vi, k);
      }
    }
    const newly = new Set();
    for (const [vi, k0] of queue) {
      const v = data.variants[vi];
      const starts = trips.get(vi);
      let trip = null, boardK = -1;
      for (let k = k0; k < v.stops.length; k++) {
        const s = v.stops[k];
        const t = trip != null ? trip + v.offs[k] : Infinity;
        if (trip != null && t < Math.min(best[s], bestTarget)) {
          arr[r][s] = t;
          best[s] = t;
          par[r][s] = { type: 'bus', vi, start: trip, boardK, alightK: k, from: v.stops[boardK] };
          newly.add(s);
        }
        // ¿Se puede coger aquí un autobús anterior (llegando en la ronda anterior)?
        const ready = arr[r - 1][s];
        if (ready < Infinity && (trip == null || ready + SLACK <= trip + v.offs[k])) {
          const nt = firstTrip(starts, v.offs[k], ready + SLACK);
          if (nt != null && (trip == null || nt < trip)) { trip = nt; boardK = k; }
        }
      }
    }
    // Transbordos andando a paradas cercanas.
    for (const s of [...newly]) {
      for (const [s2, w, d] of xfer[s]) {
        const t = arr[r][s] + w;
        if (t < best[s2] && t < bestTarget) {
          arr[r][s2] = t;
          best[s2] = t;
          par[r][s2] = { type: 'walk', from: s, w, d };
          newly.add(s2);
        }
      }
    }
    marked = newly;
    // Mejor llegada al destino con r autobuses.
    let bt = Infinity, bs = -1;
    egress.forEach(([w], s) => {
      const t = arr[r][s] + w;
      if (par[r][s] && t < bt) { bt = t; bs = s; }
    });
    if (bs >= 0 && bt < bestTarget - 0.5) {
      bestTarget = bt;
      results.push(rebuild(data, par, r, bs, egress.get(bs), from, to));
    }
  }
  return results;
}

// Reconstruye los tramos (andar, autobús, andar…) siguiendo los padres hacia atrás.
function rebuild(data, par, r, s, [ew, ed], from, to) {
  const legs = [];
  const stopPt = (i) => ({ p: data.stops[i].p, name: data.stops[i].name, stop: data.stops[i] });
  let cur = s;
  let round = r;
  while (true) {
    // Si la parada no mejoró en esta ronda, su llegada viene de una anterior.
    while (round > 0 && !par[round][cur]) round--;
    const pa = par[round][cur];
    if (pa.type === 'access') { legs.unshift({ type: 'walk', from: { p: from, name: 'Origen' }, to: stopPt(cur), min: pa.w, dist: pa.d }); break; }
    if (pa.type === 'walk') {
      legs.unshift({ type: 'walk', from: stopPt(pa.from), to: stopPt(cur), min: pa.w, dist: pa.d, transfer: true });
      cur = pa.from;
      continue;
    }
    const v = data.variants[pa.vi];
    legs.unshift({
      type: 'bus', vi: pa.vi, route: v.route, headsign: v.headsign,
      board: { ...stopPt(pa.from), k: pa.boardK, t: pa.start + v.offs[pa.boardK] },
      alight: { ...stopPt(cur), k: pa.alightK, t: pa.start + v.offs[pa.alightK] },
      stops: pa.alightK - pa.boardK
    });
    cur = pa.from;
    round -= 1;
  }
  legs.push({ type: 'walk', from: stopPt(s), to: { p: to, name: 'Destino' }, min: ew, dist: ed });
  // Horas de los tramos a pie: salir justo a tiempo para el primer autobús.
  const buses = legs.filter((l) => l.type === 'bus');
  let t = buses[0].board.t - legs[0].min - SLACK;
  for (const l of legs) {
    if (l.type === 'bus') { t = l.alight.t; continue; }
    l.dep = t;
    l.arr = t + l.min;
    t = l.arr;
  }
  const dep = legs[0].dep;
  const arr = legs[legs.length - 1].arr;
  const walkTotal = legs.filter((l) => l.type === 'walk').reduce((a, l) => a + l.dist, 0);
  return { legs, dep, arr, buses: buses.length, walk: walkTotal, key: buses.map((b) => b.route.short + '@' + b.board.t).join('|') };
}

/**
 * Viajes en villavesa de `from` a `to` saliendo ahora (o en `when`).
 * Devuelve { options: [...], walkOnly: min andando todo, reason } con hasta 4 opciones:
 * la más rápida, las de menos transbordos que merezcan la pena y las siguientes salidas.
 */
export function planTrip(data, from, to, when = new Date()) {
  const walkOnly = walkMin(haversine(from, to));
  if (!nearStops(data, from, ACCESS).length) return { options: [], walkOnly, reason: 'origen' };
  if (!nearStops(data, to, ACCESS).length) return { options: [], walkOnly, reason: 'destino' };
  const trips = tripsAround(data, when);
  const t0 = when.getHours() * 60 + when.getMinutes() + when.getSeconds() / 60;
  const seen = new Map();
  let t = t0;
  for (let i = 0; i < 4 && seen.size < 6; i++) {
    const res = raptor(data, trips, from, to, t);
    if (!res.length) break;
    for (const o of res) if (!seen.has(o.key)) seen.set(o.key, o);
    // Siguiente búsqueda: justo después de la primera salida encontrada.
    t = Math.min(...res.map((o) => o.legs.find((l) => l.type === 'bus').board.t)) - res[0].legs[0].min + 0.5;
  }
  let options = [...seen.values()];
  // Fuera las dominadas: salen antes, llegan después y con más transbordos que otra.
  options = options.filter((o) => !options.some((p) => p !== o && p.dep >= o.dep && p.arr <= o.arr && p.buses <= o.buses && (p.arr < o.arr || p.buses < o.buses || p.dep > o.dep)));
  options.sort((a, b) => a.arr - b.arr || a.buses - b.buses);
  return { options: options.slice(0, 4), walkOnly, reason: options.length ? null : 'sin' };
}

export { walkMin };

/* ---------------- Ruta para el mapa y la navegación ---------------- */

const BUS_SPEED = 7;    // m/s, solo para la simulación
const FOOT_SPEED = 1.4;

// «L02» → «línea 2»; «N1» → «línea N1».
export function lineSpoken(short) {
  const m = /^L0*(\d+)$/i.exec(short);
  return 'línea ' + (m ? m[1] : short);
}

function nearestIdx(coords, p, from = 0) {
  let best = from, bd = Infinity;
  for (let i = from; i < coords.length; i++) {
    const d = haversine(coords[i], p);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// Trozo del recorrido del autobús entre la parada de subida y la de bajada,
// con la posición (índice) de cada parada intermedia.
function busPath(data, leg) {
  const v = data.variants[leg.vi];
  const shape = shapeOf(v);
  const stops = v.stops.slice(leg.board.k, leg.alight.k + 1).map((i) => data.stops[i].p);
  let i0 = nearestIdx(shape, stops[0]);
  const idx = [i0];
  for (let j = 1; j < stops.length; j++) {
    i0 = nearestIdx(shape.slice(0, shape.length), stops[j], i0);
    idx.push(i0);
  }
  const a = idx[0], b = idx[idx.length - 1];
  if (b <= a) return { coords: stops, stopIdx: stops.map((_, j) => j) };
  const coords = shape.slice(a, b + 1);
  coords[0] = stops[0];
  coords[coords.length - 1] = stops[stops.length - 1];
  return { coords, stopIdx: idx.map((i) => i - a) };
}

async function walkPath(a, b) {
  if (haversine(a, b) < 40) return { coords: [a, b], steps: [] };
  try {
    const r = await getRoute('pie', null, a, b);
    return { coords: r.coords, steps: r.steps };
  } catch {
    return { coords: [a, b], steps: [] };
  }
}

/**
 * Convierte una opción de planTrip en una ruta como las demás (coords, cum, steps…)
 * para dibujarla y seguirla con la navegación: los tramos a pie con sus giros,
 * y en cada autobús un paso «sube» y otro «bájate».
 */
export async function buildTransitRoute(data, opt) {
  const walks = await Promise.all(opt.legs.map((l) => (l.type === 'walk' ? walkPath(l.from.p, l.to.p) : null)));
  const coords = [];
  const steps = [];
  const segs = [];
  const spans = [];
  opt.legs.forEach((leg, li) => {
    const base = coords.length ? coords.length - 1 : 0;
    let part, legSteps = [];
    if (leg.type === 'walk') {
      part = walks[li].coords;
      legSteps = walks[li].steps.filter((st) => st.type !== 'arrive' && (li === 0 || st.type !== 'depart'));
    } else {
      const bp = busPath(data, leg);
      part = bp.coords;
      leg.stopIdx = bp.stopIdx.map((i) => base + i);
    }
    if (coords.length) coords.push(...part.slice(1)); else coords.push(...part);
    const end = coords.length - 1;
    segs.push({ type: leg.type, color: leg.type === 'bus' ? leg.route.color : null, coords: coords.slice(base, end + 1) });
    spans.push({ leg, from: base, to: end });
    for (const st of legSteps) steps.push({ ...st, idx: base + st.idx });
    if (leg.type === 'bus') {
      steps.push({ idx: base, type: 'board', mod: 'straight', name: leg.board.name, leg });
      steps.push({ idx: end, type: 'alight', mod: 'straight', name: leg.alight.name, leg });
    }
  });
  steps.push({ idx: coords.length - 1, type: 'arrive', mod: 'straight', name: '' });
  steps.sort((a, b) => a.idx - b.idx);
  // Transbordo en la misma parada: un solo paso «bájate y coge allí la…».
  for (let i = steps.length - 1; i > 0; i--) {
    if (steps[i].type === 'board' && steps[i - 1].type === 'alight' && steps[i].idx === steps[i - 1].idx) {
      steps[i - 1].next = steps[i].leg;
      steps.splice(i, 1);
    }
  }
  const cum = cumulative(coords);
  for (const sp of spans) {
    sp.s0 = cum[sp.from];
    sp.s1 = cum[sp.to];
    if (sp.leg.type === 'bus') sp.leg.stopS = sp.leg.stopIdx.map((i) => cum[i]);
  }
  // Fuera los giros pegados al principio o al final de un tramo a pie (p. ej. «en 0 metros, gira…»).
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (['board', 'alight', 'arrive', 'depart'].includes(st.type)) continue;
    const sp = spans.find((x) => st.idx >= x.from && st.idx <= x.to && x.leg.type === 'walk');
    if (sp && (cum[st.idx] - sp.s0 < 15 || sp.s1 - cum[st.idx] < 15)) steps.splice(i, 1);
  }
  // Al bajar: aviso al salir de la penúltima parada («próxima parada: …») y al llegar.
  for (const st of steps) {
    if (st.type === 'alight') {
      const ss = st.leg.stopS;
      const prev = ss.length > 1 ? ss[ss.length - 1] - ss[ss.length - 2] : 300;
      st.levels = [Math.max(100, prev - 15), 60];
    } else if (st.type === 'board') st.levels = [60, 15];
  }
  return {
    coords, cum, distance: cum[cum.length - 1], duration: (opt.arr - opt.dep) * 60, steps,
    cyclePct: null, ascend: null, source: 'villavesa', segs, spans, journey: opt,
    speedAt: (s) => {
      const sp = spans.find((x) => s >= x.s0 && s < x.s1);
      return sp && sp.leg.type === 'bus' ? BUS_SPEED : FOOT_SPEED;
    }
  };
}

// Textos de las maniobras de autobús (para la tarjeta y la voz).
export function busManeuver(g) {
  const l = g.leg;
  if (g.type === 'board') return `Sube a la ${l.route.short} → ${l.headsign}`;
  if (g.next) return `Bájate y coge la ${g.next.route.short} → ${g.next.headsign}`;
  return `Bájate en ${l.alight.name}`;
}

// Segunda línea de la tarjeta: hora de salida o paradas que quedan.
export function busInfo(g, s, nowMin) {
  const l = g.leg;
  if (g.type === 'board') {
    const w = l.board.t - nowMin;
    return `Parada ${l.board.stop.id} · sale ${fmtClockMin(l.board.t)}` + (w >= 0.5 && w < 60 ? ` (en ${Math.round(w)} min)` : '');
  }
  const left = l.stopS.filter((x) => x > s + 25).length;
  return (left <= 1 ? 'Es la próxima parada' : `Quedan ${left} paradas`) + ` · ${fmtClockMin(l.alight.t)}`;
}

export function busSpeech(g, now, first) {
  const l = g.leg;
  const line = lineSpoken(l.route.short);
  if (g.type === 'board') {
    return now
      ? `Estás en la parada. Sube a la ${line}, dirección ${l.headsign}, a las ${fmtClockMin(l.board.t)}`
      : `Ve a la parada ${l.board.name}. Allí coges la ${line}, dirección ${l.headsign}, a las ${fmtClockMin(l.board.t)}`;
  }
  const then = g.next ? ` y coge allí la ${lineSpoken(g.next.route.short)}, dirección ${g.next.headsign}, a las ${fmtClockMin(g.next.board.t)}` : '';
  if (now) return `Bájate en esta parada, ${l.alight.name}${then}`;
  return first ? `Próxima parada: ${l.alight.name}. Bájate ahí${then}` : `Bájate en ${l.alight.name}`;
}
