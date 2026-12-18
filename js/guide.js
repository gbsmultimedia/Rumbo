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

export function arrowSvg(step, cls = '') {
  // En las rotondas, el número de salida dentro del círculo.
  const ex = step && step.exit && (step.type === 'roundabout' || step.type === 'rotary' || step.type === 'roundabout turn')
    ? `<text x="11" y="12.1" text-anchor="middle" font-size="6" font-weight="800" fill="currentColor" stroke="none" font-family="Hanken Grotesk, system-ui, sans-serif">${step.exit}</text>` : '';
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${maneuverPath(step)}"/>${ex}</svg>`;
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
