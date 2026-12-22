// Vista de cruce para el modo espejo y «solo flechas»: al acercarte a una rotonda,
// en lugar de la flecha dibujada aparece el mapa real de la rotonda (girado para que
// llegues por abajo y fundido a negro por los bordes) con tu recorrido en rojo, que
// se va dibujando una y otra vez, y el número de salida en grande.
import { pointAtDistance, bearing } from './geo.js';
import { head, reduceMotion } from './guide.js';

const Z = 18;          // zoom de las teselas (≈ 0,45 m por píxel en Pamplona)
const W = 230;         // lado de la vista, en píxeles del mapa a ese zoom (≈ 100 m)
const TILE = 256;
const TILE_URL = (x, y) => `https://tile.openstreetmap.org/${Z}/${x}/${y}.png`;

// Coordenadas «mundo» de Web Mercator (píxeles) a zoom Z.
function world([lat, lon]) {
  const n = TILE * 2 ** Z;
  const s = Math.sin(lat * Math.PI / 180);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

let uid = 0;
const r1 = (n) => Math.round(n * 10) / 10;

// Dónde sales de la rotonda: el paso siguiente de la ruta (OSRM pone «exit roundabout»).
function exitS(route, g) {
  const i = route.steps ? route.steps.indexOf(g) : -1;
  const nx = i >= 0 && route.steps.slice(i + 1).find((st) => st.idx > g.idx);
  const s0 = route.cum[g.idx];
  const s1 = nx ? route.cum[nx.idx] : s0 + 40;
  return Math.min(s1, s0 + 160);
}

// Flechita blanca que va en la punta del trazo mientras se dibuja, y luego lo recorre.
function chevron(id, kp, kt, op, okt) {
  return `<path class="flow" d="M-8 -11 6 0 -8 11" stroke-width="7" opacity="0">` +
    `<animateMotion dur="3.2s" repeatCount="indefinite" rotate="auto" calcMode="linear" keyPoints="${kp}" keyTimes="${kt}"><mpath href="#${id}"/></animateMotion>` +
    `<animate attributeName="opacity" values="${op}" keyTimes="${okt}" dur="3.2s" repeatCount="indefinite"/></path>`;
}

export function junctionHtml(route, g) {
  const sIn = route.cum[g.idx];
  const sOut = exitS(route, g);
  // Rumbo con el que llegas: el mapa se gira para que entres por abajo.
  const b = bearing(pointAtDistance(route, Math.max(0, sIn - 30)).p, pointAtDistance(route, sIn).p);
  // Centro: el medio del tramo dentro de la rotonda (si no, el punto de entrada).
  const mids = [];
  for (let s = sIn; s <= sOut; s += 4) mids.push(world(pointAtDistance(route, s).p));
  const c = mids.reduce((a, p) => [a[0] + p[0] / mids.length, a[1] + p[1] / mids.length], [0, 0]);
  const rad = -b * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const local = (p) => { const w = world(p), dx = w[0] - c[0], dy = w[1] - c[1]; return [r1(dx * cos - dy * sin), r1(dx * sin + dy * cos)]; };

  // Recorrido: desde 70 m antes de entrar hasta 60 m después de salir.
  const pts = [];
  const a0 = Math.max(0, sIn - 70), a1 = Math.min(route.distance, sOut + 60);
  for (let s = a0; s < a1; s += 3) pts.push(local(pointAtDistance(route, s).p));
  pts.push(local(pointAtDistance(route, a1).p));
  // Recortamos lo que se sale de la vista para que la punta de la flecha se vea.
  const inside = (p) => Math.abs(p[0]) < W * 0.44 && Math.abs(p[1]) < W * 0.44;
  let k0 = 0, k1 = pts.length - 1;
  while (k0 < k1 && !inside(pts[k0 + 1])) k0++;
  while (k1 > k0 + 1 && !inside(pts[k1 - 1])) k1--;
  const path = pts.slice(k0, k1 + 1);
  const end = path[path.length - 1], prev = path[Math.max(0, path.length - 4)];
  const dir = Math.atan2(end[0] - prev[0], -(end[1] - prev[1])) * 180 / Math.PI;
  const d = 'M' + path.map((p) => p.join(' ')).join('L');

  // Teselas que cubren la vista girada.
  const half = W * 0.75;
  const tx0 = Math.floor((c[0] - half) / TILE), tx1 = Math.floor((c[0] + half) / TILE);
  const ty0 = Math.floor((c[1] - half) / TILE), ty1 = Math.floor((c[1] + half) / TILE);
  let tiles = '';
  for (let x = tx0; x <= tx1; x++) {
    for (let y = ty0; y <= ty1; y++) {
      const left = ((x * TILE - c[0]) / W) * 100, top = ((y * TILE - c[1]) / W) * 100;
      tiles += `<img alt="" draggable="false" src="${TILE_URL(x, y)}" style="left:${(50 + left).toFixed(2)}%;top:${(50 + top).toFixed(2)}%;width:${(TILE / W * 100).toFixed(2)}%">`;
    }
  }
  const id = 'jv' + (++uid);
  const anim = !reduceMotion();
  // El trazo se dibuja (de la entrada a la salida), se queda y vuelve a empezar.
  const draw = anim ? `<animate attributeName="stroke-dashoffset" values="100;0;0" keyTimes="0;.45;1" dur="3.2s" repeatCount="indefinite"/>` : '';
  const svg = `<svg class="jv-route" viewBox="${-W / 2} ${-W / 2} ${W} ${W}" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `<path d="${d}" stroke="#000" stroke-opacity=".55" stroke-width="30"/>` +
    `<path id="${id}" d="${d}" pathLength="100" stroke-dasharray="100" stroke="currentColor" stroke-width="19">${draw}</path>` +
    `<path d="${head(end, dir, 21)}" fill="currentColor" stroke="currentColor" stroke-width="4">` +
    (anim ? `<animate attributeName="opacity" values="0;0;1;1" keyTimes="0;.4;.47;1" dur="3.2s" repeatCount="indefinite"/>` : '') + `</path>` +
    (anim ? chevron(id, '0;1;1', '0;.45;1', '1;1;0;0', '0;.44;.46;1') + chevron(id, '0;0;1', '0;.5;1', '0;0;1;1;0', '0;.5;.55;.95;1') : '') + `</svg>`;
  const badge = g.exit ? `<div class="jv-badge"><b>${g.exit}</b><span>salida</span></div>` : '';
  return `<div class="jv"><div class="jv-map"><div class="jv-tiles" style="transform:rotate(${r1(-b)}deg)">${tiles}</div></div>${svg}${badge}</div>`;
}
