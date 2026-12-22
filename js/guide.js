// Textos e iconos de las maniobras, en español.

const SIDE = { left: 'a la izquierda', right: 'a la derecha' };

export function isSilent(step) {
  if (step.type === 'depart') return true;
  // La salida de la rotonda ya va dicha en «toma la 2.ª salida»: no se repite.
  if (step.type === 'exit roundabout' || step.type === 'exit rotary') return true;
  // «Usa el carril» solo cuenta si hay que cambiar de carril.
  if (step.type === 'use lane') return !laneInfo(step.lanes);
  if (['new name', 'continue', 'notification', 'use lane'].includes(step.type) && (!step.mod || step.mod === 'straight')) return true;
  return false;
}

function sideOf(mod) {
  return mod && mod.includes('left') ? 'left' : 'right';
}

export function maneuverText(step) {
  const { type, mod } = step;
  if (type === 'arrive') return 'Has llegado a tu destino';
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
    return step.exit ? `En la rotonda, toma la ${step.exit}.ª salida` : 'Entra en la rotonda';
  }
  if (type === 'exit roundabout' || type === 'exit rotary') return 'Sal de la rotonda';
  if (type === 'fork') return 'Mantente ' + SIDE[sideOf(mod)];
  if (type === 'off ramp') return 'Toma la salida ' + SIDE[sideOf(mod)];
  if (type === 'on ramp') return 'Toma la incorporación ' + (mod === 'straight' ? '' : SIDE[sideOf(mod)]);
  if (type === 'merge') return 'Incorpórate';
  if (type === 'use lane') {
    const li = laneInfo(step.lanes);
    return li ? 'Colócate ' + li.where : 'Sigue recto';
  }
  switch (mod) {
    case 'straight': return 'Sigue recto';
    case 'slight left': return 'Gira ligeramente a la izquierda';
    case 'slight right': return 'Gira ligeramente a la derecha';
    case 'left': return 'Gira a la izquierda';
    case 'right': return 'Gira a la derecha';
    case 'sharp left': return 'Gira bruscamente a la izquierda';
    case 'sharp right': return 'Gira bruscamente a la derecha';
    case 'uturn': return 'Cambia de sentido';
    default: return 'Continúa';
  }
}

export function spokenManeuver(step) {
  let t = maneuverText(step);
  if (step.name && step.type !== 'arrive') t += ' por ' + step.name;
  return t;
}

const PATHS = {
  straight: 'M12 21V4M6 10l6-6 6 6',
  right: 'M7 21V12a4 4 0 0 1 4-4h9M16 4l4 4-4 4',
  left: 'M17 21V12a4 4 0 0 0-4-4H4M8 4L4 8l4 4',
  'slight right': 'M8 21v-7l9-9M11 5h6v6',
  'slight left': 'M16 21v-7L7 5M13 5H7v6',
  'sharp right': 'M7 3v8l10 10M10 21h7v-7',
  'sharp left': 'M17 3v8L7 21M14 21H7v-7',
  uturn: 'M7 21V10a5 5 0 0 1 10 0v8M13 14l4 4 4-4',
  roundabout: 'M15 10a4 4 0 1 1-8 0a4 4 0 1 1 8 0M11 21v-7M13.8 7.2L19 2M19 7V2h-5',
  bus: 'M6 3h12a2 2 0 0 1 2 2v12H4V5a2 2 0 0 1 2-2zM4 11h16M7 17v3M17 17v3M8 14h.01M16 14h.01',
  busOff: 'M4 3h10a2 2 0 0 1 2 2v12H2V5a2 2 0 0 1 2-2zM2 11h14M5 17v3M13 17v3M19 8l3 3-3 3M22 11h-6',
  arrive: 'M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21zM12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'
};

export function maneuverPath(step) {
  if (!step) return PATHS.straight;
  if (step.type === 'arrive') return PATHS.arrive;
  if (step.type === 'board') return PATHS.bus;
  if (step.type === 'alight') return PATHS.busOff;
  if (step.type && step.type.includes('roundabout') || step.type === 'rotary') return PATHS.roundabout;
  if (step.type === 'fork' || step.type === 'off ramp') return PATHS[sideOf(step.mod) === 'left' ? 'slight left' : 'slight right'];
  return PATHS[step.mod] || PATHS.straight;
}

/* ---------------- Flechas de maniobra ----------------
   Dibujadas en una caja de 48×48: un trazo rojo grueso (el recorrido), una punta
   rellena y, dentro del trazo, una flechita blanca que lo recorre una y otra vez
   (es lo que mejor se ve reflejado en el parabrisas). Las rotondas se dibujan con
   su anillo, las salidas que dejas atrás y la tuya, con el número grande dentro. */

const MOD_ANGLE = { straight: 0, 'slight right': 45, right: 90, 'sharp right': 135, uturn: 180, 'slight left': -45, left: -90, 'sharp left': -135 };
const TURNS = {
  straight: { d: 'M24 45V13', end: [24, 13], dir: 0 },
  right: { d: 'M16 45V28a10 10 0 0 1 10-10h10', end: [36, 18], dir: 90 },
  left: { d: 'M32 45V28a10 10 0 0 0-10-10H12', end: [12, 18], dir: -90 },
  'slight right': { d: 'M18 45V33q0-4 3-7l11-11', end: [32, 15], dir: 45 },
  'slight left': { d: 'M30 45V33q0-4-3-7L16 15', end: [16, 15], dir: -45 },
  'sharp right': { d: 'M15 45V18q0-6 4-2l11 11', end: [30, 27], dir: 135 },
  'sharp left': { d: 'M33 45V18q0-6-4-2L18 27', end: [18, 27], dir: -135 },
  uturn: { d: 'M31 45V21a7 7 0 0 0-14 0v11', end: [17, 32], dir: 180 }
};
const r1 = (n) => Math.round(n * 10) / 10;
const polar = (deg, r, cx = 24, cy = 24) => [r1(cx + r * Math.sin(deg * Math.PI / 180)), r1(cy - r * Math.cos(deg * Math.PI / 180))];

// Punta de flecha rellena en (x,y) mirando hacia `deg` (0 = arriba, sentido horario).
export function head([x, y], deg, s = 7.5) {
  const a = deg * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), nx = Math.cos(a), ny = Math.sin(a);
  const bx = x - ux, by = y - uy;
  return `M${r1(bx + ux * s * 1.15)} ${r1(by + uy * s * 1.15)}L${r1(bx + nx * s)} ${r1(by + ny * s)}L${r1(bx - nx * s)} ${r1(by - ny * s)}Z`;
}

export const isRoundaboutStep = (s) => !!s && ['roundabout', 'rotary', 'roundabout turn'].includes(s.type);

// Rotonda: se entra por abajo y se gira en el sentido de la circulación
// (antihorario donde se conduce por la derecha). `a` es el ángulo de la salida.
// El anillo es grande para que el número de salida quepa holgado en el centro.
export const RB = { R: 12.5, cy: 25 };
export function roundaboutAngle(step) {
  let a = step.turn != null ? step.turn : MOD_ANGLE[step.mod] ?? 90;
  if (step.side === 'left') a = -a;      // se dibuja como por la derecha y se refleja
  return Math.max(-150, Math.min(155, a > 165 ? -150 : a));
}
function roundaboutShape(step) {
  const { R, cy } = RB;
  const P = (deg, r) => polar(deg, r, 24, cy);
  const a = roundaboutAngle(step);
  const travel = 180 - a;                // grados recorridos dentro del anillo
  const p0 = P(180, R), p1 = P(a, R), end = P(a, R + 7.5);
  const d = `M24 49V${p0[1]}A${R} ${R} 0 ${travel > 180 ? 1 : 0} 0 ${p1[0]} ${p1[1]}L${end[0]} ${end[1]}`;
  // Salidas que dejas atrás (repartidas entre la entrada y la tuya) y alguna más después.
  const n = Math.max(1, step.exit || 1);
  const stubs = [];
  for (let k = 1; k < n; k++) stubs.push(180 - (travel * k) / n);
  if (travel < 300) stubs.push(a - Math.min(60, (360 - travel) / 2));
  const stubD = stubs.map((g) => { const q0 = P(g, R), q1 = P(g, R + 8); return `M${q0[0]} ${q0[1]}L${q1[0]} ${q1[1]}`; }).join('');
  return { d, end, dir: a, ring: { R, cy, stubD }, left: step.side === 'left' };
}

let uid = 0;
export const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Flechitas blancas que recorren el trazo.
export function flow(id, len = 1, k = 1) {
  const dur = (1.3 + 0.5 * len).toFixed(1);
  const chev = (begin) => `<path class="flow" d="M${-2.6 * k} ${-3.4 * k} ${1.8 * k} 0 ${-2.6 * k} ${3.4 * k}" fill="none" stroke-width="${2.4 * k}" opacity="0">` +
    `<animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" rotate="auto" calcMode="linear" keyPoints="0;1" keyTimes="0;1"><mpath href="#${id}"/></animateMotion>` +
    `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.12;.82;1" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/></path>`;
  return chev(0) + chev((dur / 2).toFixed(2));
}

// `anim:false` para los iconos pequeños o la flecha tenue de «sigue recto».
export function arrowSvg(step, cls = '', { anim = true } = {}) {
  const t = step && step.type;
  if (!step || t === 'arrive' || t === 'board' || t === 'alight') {
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${maneuverPath(step)}"/></svg>`;
  }
  const id = 'mv' + (++uid);
  const rb = isRoundaboutStep(step);
  let sh;
  if (rb) sh = roundaboutShape(step);
  else {
    const mod = t === 'fork' || t === 'off ramp' ? (sideOf(step.mod) === 'left' ? 'slight left' : 'slight right') : step.mod;
    sh = TURNS[mod] || TURNS.straight;
  }
  const mirror = sh.left ? ' transform="matrix(-1 0 0 1 48 0)"' : '';
  let body = '';
  // En las rotondas el anillo y las salidas son «calzada» gris; encima, tu recorrido en rojo.
  if (rb) body += `<circle class="rb-ring" cx="24" cy="${sh.ring.cy}" r="${sh.ring.R}" stroke-width="5.5"/><path class="rb-ring" d="${sh.ring.stubD}" stroke-width="5.5"/>`;
  body += `<path id="${id}" d="${sh.d}" stroke="currentColor" stroke-width="${rb ? 4.6 : 6}"/>` +
    `<path d="${head(sh.end, sh.dir, rb ? 6.2 : 7.5)}" fill="currentColor" stroke="currentColor" stroke-width="1.5"/>`;
  if (anim && !reduceMotion()) body += flow(id, rb ? 1.4 : 1);
  const num = rb && step.exit ? `<text class="rb-num" x="24" y="${RB.cy}" dy=".35em" text-anchor="middle" font-size="14" font-weight="800" stroke="none">${step.exit}</text>` : '';
  return `<svg class="mv ${cls}" viewBox="0 0 48 48" overflow="visible" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g${mirror}>${body}</g>${num}</svg>`;
}

/* ---------------- Carriles ---------------- */

// Flechas de carril dibujadas desde la base (12,22), para poder superponer
// varias en el mismo carril (p. ej. recto y derecha).
const LANE_PATHS = {
  straight: 'M12 22V4M7.5 8.5 12 4l4.5 4.5',
  none: 'M12 22V4M7.5 8.5 12 4l4.5 4.5',
  'slight right': 'M12 22v-8l6-8M13.5 5.5H18V10',
  'slight left': 'M12 22v-8L6 6M10.5 5.5H6V10',
  right: 'M12 22v-9a4 4 0 0 1 4-4h5M18 6l3 3-3 3',
  left: 'M12 22v-9a4 4 0 0 0-4-4H3M6 6 3 9l3 3',
  'sharp right': 'M12 22V9l7 8M19 12v5h-5',
  'sharp left': 'M12 22V9l-7 8M5 12v5h5',
  uturn: 'M12 22V11a3.5 3.5 0 0 0-7 0v5M2.5 13.5 5 16l2.5-2.5',
  merge_to_left: 'M12 22v-8L6 6M10.5 5.5H6V10',
  merge_to_right: 'M12 22v-8l6-8M13.5 5.5H18V10'
};

// ¿Merece la pena enseñar los carriles? Solo si hay varios y no valen todos.
// Devuelve dónde colocarse: «en el carril derecho», «en los carriles de la izquierda»…
export function laneInfo(lanes) {
  if (!lanes || lanes.length < 2) return null;
  const ok = lanes.map((l, i) => (l.ok ? i : -1)).filter((i) => i >= 0);
  if (!ok.length || ok.length === lanes.length) return null;
  const n = lanes.length, k = ok.length;
  const hasL = ok[0] === 0, hasR = ok[k - 1] === n - 1;
  let where;
  if (hasL && !hasR) where = k === 1 ? 'en el carril izquierdo' : 'en los carriles de la izquierda';
  else if (hasR && !hasL) where = k === 1 ? 'en el carril derecho' : 'en los carriles de la derecha';
  else if (k === 1 && n % 2 === 1 && ok[0] === (n - 1) / 2) where = 'en el carril central';
  else if (k === 1) where = `en el ${['primer', 'segundo', 'tercer', 'cuarto', 'quinto', 'sexto'][ok[0]] || ok[0] + 1 + '.º'} carril por la izquierda`;
  else where = 'en los carriles centrales';
  return { lanes, where };
}

// Una fila de flechas, una por carril; las que valen, resaltadas.
export function lanesHtml(lanes) {
  return lanes.map((l) => {
    const paths = l.ind.map((ind) => {
      const on = l.ok && (!l.use || l.use === ind || l.ind.length === 1);
      return `<path class="${on ? 'on' : 'off'}" d="${LANE_PATHS[ind] || LANE_PATHS.straight}"/>`;
    });
    // Primero las apagadas, para que la resaltada quede encima.
    paths.sort((a, b) => (a.includes('"on"') ? 1 : 0) - (b.includes('"on"') ? 1 : 0));
    return `<span class="lane${l.ok ? ' ok' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.join('')}</svg></span>`;
  }).join('');
}
