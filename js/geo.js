// Utilidades geográficas y de formato.

const R = 6371000;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function haversine(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a, b) {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Distancias acumuladas a lo largo de una polilínea [[lat, lon], ...].
export function cumulative(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  return cum;
}

// Proyecta p sobre el segmento a-b (aproximación plana local, válida a escala urbana).
function projectOnSegment(p, a, b) {
  const kx = Math.cos(toRad(p[0])) * 111320;
  const ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky;
  const bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx, py = ay + t * dy;
  return { t, dist: Math.sqrt(px * px + py * py) };
}

// Punto de la ruta más cercano a p. Busca primero cerca del índice anterior.
export function snapToRoute(route, p, hintIdx = 0) {
  const { coords, cum } = route;
  const search = (from, to) => {
    let best = null;
    for (let i = Math.max(0, from); i < Math.min(coords.length - 1, to); i++) {
      const pr = projectOnSegment(p, coords[i], coords[i + 1]);
      if (!best || pr.dist < best.dist) {
        best = { idx: i, dist: pr.dist, s: cum[i] + pr.t * (cum[i + 1] - cum[i]) };
      }
    }
    return best;
  };
  let best = search(hintIdx - 5, hintIdx + 80);
  if (!best || best.dist > 60) {
    const all = search(0, coords.length);
    if (all && (!best || all.dist < best.dist)) best = all;
  }
  return best || { idx: 0, dist: Infinity, s: 0 };
}

// Posición [lat, lon] a una distancia s (m) del inicio de la ruta.
export function pointAtDistance(route, s) {
  const { coords, cum } = route;
  if (s <= 0) return { p: coords[0], idx: 0 };
  const total = cum[cum.length - 1];
  if (s >= total) return { p: coords[coords.length - 1], idx: coords.length - 2 };
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (s - cum[lo]) / seg;
  const a = coords[lo], b = coords[hi];
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], idx: lo };
}

export function fmtDist(m) {
  if (m == null || !isFinite(m)) return { n: '—', u: '' };
  if (m < 1000) {
    const r = m < 100 ? Math.max(0, Math.round(m / 5) * 5) : Math.round(m / 10) * 10;
    return { n: String(r), u: 'm' };
  }
  const km = m / 1000;
  return { n: (km < 10 ? km.toFixed(1) : String(Math.round(km))).replace('.', ','), u: 'km' };
}

export function fmtDistText(m) {
  const d = fmtDist(m);
  return d.n + ' ' + d.u;
}

export function spokenDist(m) {
  if (m < 1000) {
    const r = m < 200 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50;
    return r + ' metros';
  }
  const km = Math.round(m / 100) / 10;
  if (km === 1) return '1 kilómetro';
  return String(km).replace('.', ',') + ' kilómetros';
}

export function fmtMin(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return { n: String(m), u: 'min' };
  const h = Math.floor(m / 60);
  return { n: h + ' h ' + String(m % 60).padStart(2, '0'), u: '' };
}

export function fmtClock(date) {
  return date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}
