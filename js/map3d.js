// Mapa 3D de la navegación: MapLibre GL con los mapas vectoriales libres de OpenFreeMap
// (datos de OpenStreetMap). Inclinado, girado según la marcha y con los edificios en
// volumen. Se carga solo al empezar a navegar; si el móvil no puede (sin WebGL o sin
// conexión), la app sigue con el mapa plano de siempre.

const STYLE = { oscuro: 'https://tiles.openfreemap.org/styles/dark', claro: 'https://tiles.openfreemap.org/styles/positron' };
const BUILD = {
  oscuro: { color: '#26262A', top: '#34343A', opacity: 0.92 },
  claro: { color: '#D7D3CB', top: '#E6E2DA', opacity: 0.9 }
};
const RED = '#FF3B1F';

let lib = null;        // promesa de carga de la librería
let map = null, el = null, theme = null, ready = false;
let meMk = null, destMk = null;
let data = { route: null, jams: [], points: [] };
let onUser = null;

export function supported() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}

function loadLib() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (lib) return lib;
  lib = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'vendor/maplibre/maplibre-gl.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = 'vendor/maplibre/maplibre-gl.js';
    s.onload = () => (window.maplibregl ? resolve(window.maplibregl) : reject(new Error('MapLibre')));
    s.onerror = () => { lib = null; reject(new Error('No se pudo cargar MapLibre')); };
    document.head.appendChild(s);
  });
  return lib;
}

const ll = (p) => [p[1], p[0]];
const line = (coords, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords.map(ll) } });
const fc = (features) => ({ type: 'FeatureCollection', features });

// Capas propias encima del estilo: edificios en 3D, la ruta, retenciones y avisos.
function addLayers() {
  const style = map.getStyle();
  const firstLabel = (style.layers.find((l) => l.type === 'symbol') || {}).id;
  const b = BUILD[theme];
  if (style.layers.some((l) => l.id === 'building')) map.setLayoutProperty('building', 'visibility', 'none');
  map.addLayer({
    id: 'r-buildings', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], 0, b.color, 40, b.top],
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, ['coalesce', ['get', 'render_height'], 8]],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': b.opacity
    }
  }, firstLabel);
  map.addSource('r-route', { type: 'geojson', data: fc([]) });
  map.addSource('r-jams', { type: 'geojson', data: fc([]) });
  map.addSource('r-points', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'r-glow', type: 'line', source: 'r-route', filter: ['!=', ['get', 'k'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], RED], 'line-width': 22, 'line-opacity': 0.28, 'line-blur': 4 } });
  map.addLayer({ id: 'r-line', type: 'line', source: 'r-route', filter: ['!=', ['get', 'k'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], RED], 'line-width': 9 } });
  map.addLayer({ id: 'r-walk', type: 'line', source: 'r-route', filter: ['==', ['get', 'k'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'oscuro' ? '#EDEBE4' : '#121211', 'line-width': 5, 'line-dasharray': [0.2, 2] } });
  map.addLayer({ id: 'r-jam', type: 'line', source: 'r-jams', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#7A0A00', 'line-width': 13 } });
  map.addLayer({ id: 'r-jam-dash', type: 'line', source: 'r-jams', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 3, 'line-dasharray': [0.5, 3] } });
  map.addLayer({ id: 'r-points', type: 'circle', source: 'r-points', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-width': 3, 'circle-stroke-color': theme === 'oscuro' ? '#0A0A0A' : '#FFFFFF', 'circle-pitch-alignment': 'map' } });
  ready = true;
  render();
}

function render() {
  if (!map || !ready) return;
  const r = data.route;
  const feats = !r ? [] : r.segs ? r.segs.map((sg) => line(sg.coords, { k: sg.type, color: sg.type === 'walk' ? null : sg.color })) : [line(r.coords)];
  map.getSource('r-route').setData(fc(feats));
  map.getSource('r-jams').setData(fc(data.jams.map((j) => line(j))));
  map.getSource('r-points').setData(fc(data.points.map((pt) => ({ type: 'Feature', properties: { color: pt.color }, geometry: { type: 'Point', coordinates: ll(pt.p) } }))));
  if (r) destMk.setLngLat(ll(r.coords[r.coords.length - 1])).addTo(map);
}

// Crea (o reutiliza) el mapa dentro de `slot`. Devuelve false si no se puede.
export async function start(slot, { theme: th, center, zoom, onUserMove }) {
  if (!supported()) return false;
  onUser = onUserMove;
  let ml;
  try { ml = await Promise.race([loadLib(), new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo')), 12000))]); } catch { return false; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'map3d';
  }
  slot.appendChild(el);
  el.hidden = false;
  if (map && theme !== th) {
    theme = th; ready = false;
    map.setStyle(STYLE[th]);
    map.once('style.load', addLayers);
  }
  if (!map) {
    theme = th;
    try {
      map = new ml.Map({
        container: el, style: STYLE[th], center: ll(center), zoom, pitch: 55, bearing: 0,
        attributionControl: { compact: true }, maxPitch: 70, fadeDuration: 0
      });
    } catch { el.hidden = true; return false; }
    const me = document.createElement('div');
    me.className = 'me-marker me3d';
    me.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 2l8 20-8-5-8 5z"/></svg>';
    meMk = new ml.Marker({ element: me, rotationAlignment: 'map', pitchAlignment: 'map' });
    const dest = document.createElement('div');
    dest.className = 'dest-marker';
    dest.textContent = 'B';
    destMk = new ml.Marker({ element: dest });
    // Si mueves el mapa con el dedo, deja de seguirte (hasta «Centrar»).
    for (const ev of ['dragstart', 'rotatestart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent && onUser) onUser(); });
    const ok = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), 15000);
      map.once('style.load', () => { clearTimeout(t); addLayers(); resolve(true); });
      map.once('error', (e) => { if (!ready && e && e.error && /style/i.test(String(e.error.message))) { clearTimeout(t); resolve(false); } });
    });
    if (!ok) { destroy(); return false; }
  }
  map.resize();
  map.jumpTo({ center: ll(center), zoom });
  return true;
}

function destroy() {
  try { if (map) map.remove(); } catch { /* nada */ }
  map = null; ready = false;
  if (el) el.remove();
  el = null;
}

export function hide() { if (el) el.hidden = true; }
export const active = () => !!(map && el && !el.hidden);

export function setData(d) {
  data = Object.assign(data, d);
  render();
}

export function setMe(p, heading) {
  if (!map) return;
  meMk.setLngLat(ll(p)).addTo(map);
  if (heading != null && !isNaN(heading)) meMk.setRotation(heading);
}

// Cámara detrás de ti: inclinada, mirando hacia `bearing`, con tu posición en la parte baja.
export function follow(p, { bearing = 0, zoom = 17, pitch = 58, instant = false } = {}) {
  if (!map) return;
  const h = el.clientHeight;
  const opts = { center: ll(p), bearing, zoom, pitch, padding: { top: Math.round(h * 0.42), bottom: Math.round(h * 0.08), left: 0, right: 0 } };
  if (instant) map.jumpTo(opts);
  else map.easeTo(Object.assign(opts, { duration: 950, easing: (t) => t }));
}

export const getBearing = () => (map ? map.getBearing() : 0);
export function resize() { if (map) map.resize(); }
