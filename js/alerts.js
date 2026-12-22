// Análisis del tiempo y del tráfico a lo largo de la ruta, y gestor de avisos
// pensado para no distraer: un aviso cada vez, por prioridad, con voz corta.
import { pointAtDistance, snapToRoute, fmtDistText, fmtClock } from './geo.js';

export const COLORS = { traffic: '#FF3B1F', accident: '#FF3B1F', rain: '#FFB000', weather: '#FFB000', wind: '#FFB000', ice: '#7AF0E6', fog: '#AEACA5' };

export const ICONS = {
  ice: 'M12 2v20M4.9 6l14.2 12M19.1 6L4.9 18M9 3.5l3 2 3-2M9 20.5l3-2 3 2',
  rain: 'M7 15a4.5 4.5 0 1 1 1-8.9A6 6 0 0 1 19 9a3.5 3.5 0 0 1-1 6.9zM9 18l-1 3M13 18l-1 3M17 18l-1 3',
  weather: 'M7 17a4.5 4.5 0 1 1 1-8.9A6 6 0 0 1 19 11a3.5 3.5 0 0 1-1 6.9z',
  wind: 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8',
  fog: 'M4 8h16M3 12h18M5 16h14M8 20h8',
  traffic: 'M4 16v-3l1.6-4A1.5 1.5 0 0 1 7 8h10a1.5 1.5 0 0 1 1.4 1L20 13v3zM4 13h16M7 16v2M17 16v2',
  accident: 'M12 3l9.5 17h-19zM12 10v4M12 17h.01'
};

// Distancia (m) con la que se anticipa un aviso, según el modo.
const LEAD = { coche: 4000, bici: 1500, pie: 600 };

/* ---------------- Tiempo ---------------- */

// Puntos de muestreo desde fromS hasta el final, con el tiempo estimado (s) para llegar a cada uno.
export function samplePoints(route, fromS = 0, max = 10) {
  const total = route.cum[route.cum.length - 1];
  const left = Math.max(0, total - fromS);
  const n = Math.max(2, Math.min(max, Math.ceil(left / 1500) + 1));
  const spm = route.duration / (total || 1);
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = fromS + (left * i) / (n - 1);
    out.push({ s, p: pointAtDistance(route, s).p, eta: (s - fromS) * spm });
  }
  return out;
}

function nearestIdx(times, t) {
  if (!times || !times.length) return -1;
  let best = 0, bd = Infinity;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i] - t);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function at(w, block, key, tSec) {
  const b = w[block];
  if (!b || !b[key]) return null;
  const i = nearestIdx(b.time, tSec);
  return i < 0 ? null : b[key][i];
}

function wxGroup(code) {
  if (code == null) return null;
  if (code <= 1) return 'despejado';
  if (code <= 3) return 'nubes';
  if (code === 45 || code === 48) return 'niebla';
  if ([56, 57, 66, 67].includes(code)) return 'engelante';
  if (code >= 51 && code <= 65) return 'lluvia';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'nieve';
  if (code >= 80 && code <= 82) return 'chubascos';
  if (code >= 95) return 'tormenta';
  return 'nubes';
}

const WORSE = { niebla: 'niebla', engelante: 'lluvia engelante', lluvia: 'lluvia', nieve: 'nieve', chubascos: 'chubascos', tormenta: 'tormenta' };

export function analyzeWeather(route, samples, wx, startMs, mode, settings) {
  const alerts = [];
  const t0 = startMs / 1000;
  const rows = samples.map((sm, k) => {
    const w = wx[k] || wx[wx.length - 1];
    const t = t0 + sm.eta;
    return {
      ...sm, t,
      temp: at(w, 'minutely_15', 'temperature_2m', t) ?? at(w, 'hourly', 'temperature_2m', t),
      prec: at(w, 'minutely_15', 'precipitation', t) ?? ((at(w, 'hourly', 'precipitation', t) || 0) / 4),
      prob: at(w, 'hourly', 'precipitation_probability', t),
      code: at(w, 'hourly', 'weather_code', t),
      gust: at(w, 'hourly', 'wind_gusts_10m', t),
      dew: at(w, 'hourly', 'dew_point_2m', t),
      w
    };
  });
  const tempNow = rows[0] && rows[0].temp;

  // Lluvia: primer punto de la ruta donde lloverá cuando pases por él.
  const rain = rows.find((r) => r.prec != null && r.prec >= 0.2);
  if (rain) {
    const heavy = rain.prec >= 1.5;
    const mins = Math.round(rain.eta / 60);
    let until = null;
    const m15 = rain.w.minutely_15;
    if (m15 && m15.precipitation) {
      let i = nearestIdx(m15.time, rain.t);
      while (i < m15.time.length && m15.precipitation[i] >= 0.1) i++;
      if (i < m15.time.length) until = new Date(m15.time[i] * 1000);
    }
    alerts.push({
      id: 'rain', kind: 'rain', sev: heavy ? 3 : 2, atS: rain.s,
      label: 'Lluvia', unit: 'time',
      title: mins <= 2 ? (heavy ? 'Llueve con fuerza' : 'Está lloviendo') : (heavy ? 'Lluvia fuerte en tu ruta' : 'Empieza a llover'),
      sub: [rain.prob != null ? `Probabilidad ${rain.prob} %` : null, until ? `hasta las ${fmtClock(until)}` : null].filter(Boolean).join(' · ') || 'Asfalto mojado: más distancia de frenado.',
      say: mins <= 2 ? 'Atención, lluvia en la zona' : `Lluvia en ${mins} minutos`,
      hud: 'LLUVIA'
    });
  }

  // Heladas: un aviso al entrar en zona fría (≤ 3 °C) y otro, más serio, donde haya peligro real.
  if (settings.heladas) {
    const isDanger = (r) => wxGroup(r.code) === 'engelante' || (r.temp != null && (r.temp <= 0.5 ||
      (r.temp <= 1.5 && (r.prec > 0 || (r.dew != null && r.temp - r.dew <= 2)))));
    const dangerRow = rows.find(isDanger);
    const riskRow = rows.find((r) => r.temp != null && r.temp <= 3);
    const picks = [];
    if (riskRow && (!dangerRow || riskRow.s < dangerRow.s - 300)) picks.push([riskRow, false]);
    if (dangerRow) picks.push([dangerRow, true]);
    for (const [cold, danger] of picks) {
      const engel = wxGroup(cold.code) === 'engelante';
      const drop = tempNow != null ? Math.round(tempNow - cold.temp) : 0;
      const advice = mode === 'coche' ? 'Suaviza frenadas y curvas.' : mode === 'bici' ? 'Evita frenar en curva y en puentes.' : 'Ojo con aceras y pasos de peatones.';
      const t = Math.round(cold.temp);
      alerts.push({
        id: danger ? 'ice' : 'ice-risk', kind: 'ice', sev: danger ? 3 : 2, atS: cold.s,
        label: 'Zona fría', unit: 'dist',
        title: engel ? 'Lluvia engelante: hielo' : danger ? `Peligro de heladas: ${t} °C` : `Riesgo de hielo: ${t} °C`,
        sub: (drop >= 2 ? `${drop} °C menos que aquí. ` : '') + advice,
        say: danger ? 'Peligro de heladas más adelante' : 'Posible hielo más adelante',
        hud: `HIELO ${t}°`
      });
    }
  }

  // Viento fuerte.
  const gustLimit = mode === 'coche' ? 70 : 45;
  const windy = rows.find((r) => r.gust != null && r.gust >= gustLimit);
  if (windy) {
    alerts.push({
      id: 'wind', kind: 'wind', sev: 2, atS: windy.s,
      label: 'Viento', unit: 'dist', title: `Rachas de ${Math.round(windy.gust)} km/h`,
      sub: mode === 'coche' ? 'Sujeta firme el volante en zonas abiertas.' : 'Cuidado con las rachas laterales.',
      say: 'Rachas fuertes de viento más adelante', hud: `VIENTO ${Math.round(windy.gust)}`
    });
  }

  // Niebla en la ruta.
  const fog = rows.find((r) => wxGroup(r.code) === 'niebla');
  if (fog) {
    alerts.push({
      id: 'fog', kind: 'fog', sev: 2, atS: fog.s, label: 'Visibilidad', unit: 'dist',
      title: 'Niebla en tu ruta', sub: 'Enciende las luces de cruce y aumenta la distancia.',
      say: 'Niebla más adelante', hud: 'NIEBLA'
    });
  }

  // Cambio de tiempo en el destino durante las 3 horas después de llegar.
  const dest = rows[rows.length - 1];
  if (dest && dest.w.hourly) {
    const h = dest.w.hourly;
    const nowG = wxGroup(rows[0].code);
    const i0 = nearestIdx(h.time, dest.t);
    for (let i = i0; i < Math.min(h.time.length, i0 + 4); i++) {
      const g = wxGroup(h.weather_code[i]);
      if (g && g !== nowG && WORSE[g] && !(g === 'lluvia' && rain)) {
        const when = new Date(h.time[i] * 1000);
        alerts.push({
          id: 'change', kind: 'weather', sev: ['tormenta', 'nieve', 'engelante'].includes(g) ? 2 : 1, atS: route.cum[route.cum.length - 1] * 0.6,
          label: `Cambio de tiempo · ${fmtClock(when)}`, unit: 'fixed', title: `Se espera ${WORSE[g]} en el destino`,
          sub: h.temperature_2m ? `Temperatura ${Math.round(h.temperature_2m[i])} °C a esa hora.` : '',
          say: `Cambio de tiempo: ${WORSE[g]} hacia las ${fmtClock(when)}`, hud: WORSE[g].toUpperCase()
        });
        break;
      }
    }
  }

  // Franjas de 30 min para el panel de avisos.
  const slots = [];
  for (let k = 0; k < 6; k++) {
    const t = t0 + k * 1800;
    const r = rows.reduce((best, x) => (Math.abs(x.t - t) < Math.abs(best.t - t) ? x : best), rows[0]);
    const w = r.w;
    slots.push({
      at: fmtClock(new Date(t * 1000)),
      temp: at(w, 'minutely_15', 'temperature_2m', t) ?? at(w, 'hourly', 'temperature_2m', t),
      prec: (at(w, 'minutely_15', 'precipitation', t) ?? 0) * 4
    });
  }
  return { alerts, slots, tempNow };
}

/* ---------------- Tráfico ---------------- */

const TT = {
  1: ['accident', 3, 'Accidente'], 2: ['fog', 2, 'Niebla'], 3: ['accident', 2, 'Peligro en la vía'],
  5: ['ice', 3, 'Hielo en la calzada'], 6: ['traffic', 2, 'Retención'], 7: ['traffic', 2, 'Carril cortado'],
  8: ['accident', 3, 'Vía cortada'], 9: ['traffic', 1, 'Obras'], 11: ['accident', 3, 'Inundación'],
  14: ['traffic', 2, 'Vehículo averiado']
};

export function routeBBox(route, pad = 0.01) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [lat, lon] of route.coords) {
    a = Math.min(a, lon); b = Math.min(b, lat); c = Math.max(c, lon); d = Math.max(d, lat);
  }
  return [a - pad, b - pad, c + pad, d + pad].map((x) => x.toFixed(5));
}

export function analyzeIncidents(route, incidents) {
  const out = [];
  for (const inc of incidents) {
    const pr = inc.properties || {};
    const map = TT[pr.iconCategory];
    if (!map) continue;
    const g = inc.geometry || {};
    const pts = g.type === 'Point' ? [g.coordinates] : g.coordinates || [];
    // Dónde empieza y dónde acaba la incidencia sobre tu ruta (para dibujar el tramo).
    let hit = null, endS = -Infinity;
    const step = Math.max(1, Math.ceil(pts.length / 60));
    for (let i = 0; i < pts.length; i += i + step >= pts.length && i !== pts.length - 1 ? pts.length - 1 - i : step) {
      const c = pts[i];
      const sn = snapToRoute(route, [c[1], c[0]], 0);
      if (sn.dist >= 40) continue;
      if (!hit || sn.s < hit.s) hit = sn;
      endS = Math.max(endS, sn.s);
    }
    if (!hit) continue;
    const [kind, sev, label] = map;
    const delay = pr.delay ? Math.round(pr.delay / 60) : 0;
    const desc = pr.events && pr.events[0] && pr.events[0].description;
    out.push({
      id: 'tt-' + (pr.id || out.length), kind, sev, atS: hit.s, endS: Math.max(endS, hit.s), delay, tt: true, short: label,
      label: kind === 'accident' ? 'Incidencia' : 'Tráfico', unit: 'dist',
      title: delay ? `${label}: +${delay} min` : label,
      sub: desc || [pr.from, pr.to].filter(Boolean).join(' → '),
      say: delay ? `${label} más adelante, ${delay} minutos de retraso` : `${label} más adelante`,
      hud: (delay ? `${label} +${delay} MIN` : label).toUpperCase()
    });
  }
  return out;
}

/* ---------------- Textos que dependen de dónde estás ---------------- */

// secPerM: segundos por metro estimados para el resto de la ruta.
function suffix(a, s, secPerM) {
  const d = a.atS - s;
  if (a.unit === 'time') {
    const m = Math.round((d * secPerM) / 60);
    return m <= 1 ? 'ahora' : `en ${m} min`;
  }
  return d < 250 ? 'aquí' : `en ${fmtDistText(d)}`;
}

export function kickText(a, s, secPerM) {
  return a.unit === 'fixed' ? a.label : `${a.label} · ${suffix(a, s, secPerM)}`;
}

export function hudText(a, s, secPerM) {
  return (a.unit === 'fixed' ? a.hud : `${a.hud} · ${suffix(a, s, secPerM)}`).toUpperCase();
}

/* ---------------- Gestor de avisos ---------------- */

export class AlertCenter {
  constructor({ onShow, onHide, speak, settings, holdMs }) {
    this.holdMs = holdMs || ((a) => (a.sev >= 3 ? 20000 : 12000));
    this.sources = {};
    this.shown = new Map();
    this.current = null;
    this.hideTimer = null;
    this.onShow = onShow;
    this.onHide = onHide;
    this.speak = speak;
    this.settings = settings;
    this.unseen = 0;
  }
  set(source, list) {
    const before = new Set(this.all().map((a) => a.id));
    this.sources[source] = list;
    this.unseen += this.all().filter((a) => !before.has(a.id)).length;
  }
  all() {
    return Object.values(this.sources).flat().sort((a, b) => a.atS - b.atS);
  }
  upcoming(s) {
    return this.all().filter((a) => a.atS > s - 150);
  }
  reset() {
    this.shown.clear();
    this.dismiss();
  }
  // Se llama en cada actualización de posición durante la navegación.
  tick({ s, speed, mode }) {
    const moving = (speed || 0) > 2;
    const lead = LEAD[mode] || 2000;
    const minSev = this.settings().calma && moving ? 2 : 1;
    const cands = this.upcoming(s).filter((a) => {
      if (a.sev < minSev) return false;
      if ((this.shown.get(a.id) || 0) >= a.sev) return false;
      return a.atS - s <= lead;
    });
    if (!cands.length) return;
    cands.sort((a, b) => b.sev - a.sev || a.atS - b.atS);
    const next = cands[0];
    if (this.current && this.current.sev >= next.sev) return;
    this.show(next);
  }
  show(a) {
    this.current = a;
    this.shown.set(a.id, a.sev);
    this.onShow(a);
    if (this.settings().voz && a.say) this.speak(a.say, a.sev >= 3);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.dismiss(), this.holdMs(a));
  }
  dismiss() {
    clearTimeout(this.hideTimer);
    if (this.current) {
      this.current = null;
      this.onHide();
    }
  }
}
