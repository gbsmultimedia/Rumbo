// Textos e iconos de las maniobras, en español.

const SIDE = { left: 'a la izquierda', right: 'a la derecha' };

export function isSilent(step) {
  if (step.type === 'depart') return true;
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
  arrive: 'M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21zM12 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'
};

export function maneuverPath(step) {
  if (!step) return PATHS.straight;
  if (step.type === 'arrive') return PATHS.arrive;
  if (step.type && step.type.includes('roundabout') || step.type === 'rotary') return PATHS.roundabout;
  if (step.type === 'fork' || step.type === 'off ramp') return PATHS[sideOf(step.mod) === 'left' ? 'slight left' : 'slight right'];
  return PATHS[step.mod] || PATHS.straight;
}

export function arrowSvg(step, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${maneuverPath(step)}"/></svg>`;
}
