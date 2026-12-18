#!/usr/bin/env python3
"""Descarga los horarios oficiales de las villavesas (GTFS del Transporte Urbano
Comarcal de Pamplona) y los convierte en data/villavesas.json, un archivo ligero
que la app lee en el móvil.

Uso:  python3 scripts/build_villavesas.py [ruta/a/gtfs.zip]
Sin argumento descarga la última versión publicada en Mobility Database.
Solo usa la biblioteca estándar de Python.
"""
import csv, io, json, math, sys, urllib.request, zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

SOURCE = 'https://files.mobilitydatabase.org/mdb-2719/latest.zip'
OUT = Path(__file__).resolve().parent.parent / 'data' / 'villavesas.json'


def read(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))


def mins(t):
    h, m, s = (int(x) for x in t.split(':'))
    return h * 60 + m + round(s / 60)


def simplify(pts, tol=0.00004):
    """Douglas-Peucker (tolerancia en grados, ~4 m)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (y1, x1), (y2, x2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        n = math.hypot(dx, dy) or 1e-12
        best, idx = 0, None
        for i in range(a + 1, b):
            y, x = pts[i]
            d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / n
            if d > best:
                best, idx = d, i
        if idx is not None and best > tol:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def encode(pts):
    """Polilínea codificada de Google (precisión 1e-5)."""
    out, py, px = [], 0, 0
    for lat, lon in pts:
        y, x = round(lat * 1e5), round(lon * 1e5)
        for v in (y - py, x - px):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        py, px = y, x
    return ''.join(out)


def main():
    if len(sys.argv) > 1:
        data = Path(sys.argv[1]).read_bytes()
    else:
        req = urllib.request.Request(SOURCE, headers={'User-Agent': 'rumbo-gps-build'})
        data = urllib.request.urlopen(req, timeout=120).read()
    z = zipfile.ZipFile(io.BytesIO(data))

    stops, stop_idx = [], {}
    for s in read(z, 'stops.txt'):
        stop_idx[s['stop_id']] = len(stops)
        stops.append([s['stop_id'], ' '.join(s['stop_name'].split()), round(float(s['stop_lat']), 6), round(float(s['stop_lon']), 6)])

    routes, route_idx = [], {}
    for r in read(z, 'routes.txt'):
        route_idx[r['route_id']] = len(routes)
        routes.append([r['route_short_name'], r['route_long_name'], '#' + (r.get('route_color') or '555555'), '#' + (r.get('route_text_color') or 'FFFFFF')])

    dates = defaultdict(list)
    for c in read(z, 'calendar_dates.txt'):
        if c['exception_type'] == '1':
            dates[c['service_id']].append(c['date'])
    if 'calendar.txt' in z.namelist():
        print('Aviso: calendar.txt no se usa; este feed publica un servicio por fecha.', file=sys.stderr)

    trips = {t['trip_id']: t for t in read(z, 'trips.txt')}
    times = defaultdict(list)
    for r in read(z, 'stop_times.txt'):
        times[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], r['departure_time'] or r['arrival_time']))

    # Variante = línea + sentido + destino + paradas + tiempos entre paradas.
    variants, var_idx = [], {}
    by_service = defaultdict(list)
    used_shapes = set()
    for tid, st in times.items():
        t = trips.get(tid)
        if not t:
            continue
        st.sort()
        start = mins(st[0][2])
        offs = [mins(x[2]) - start for x in st]
        key = (t['route_id'], t['direction_id'], t['trip_headsign'], t['shape_id'], tuple(x[1] for x in st), tuple(offs))
        if key not in var_idx:
            var_idx[key] = len(variants)
            variants.append([route_idx[t['route_id']], int(t['direction_id'] or 0), t['trip_headsign'].strip(), t['shape_id'],
                             [stop_idx[x[1]] for x in st], offs])
            used_shapes.add(t['shape_id'])
        by_service[t['service_id']].append((start, var_idx[key]))

    # Horarios por día; los días con exactamente los mismos viajes comparten horario.
    schedules, sched_idx, days = [], {}, {}
    for sid, lst in by_service.items():
        lst.sort()
        flat = tuple(v for pair in lst for v in (pair[1], pair[0]))
        if flat not in sched_idx:
            sched_idx[flat] = len(schedules)
            schedules.append(list(flat))
        for d in dates.get(sid, []):
            days[d] = sched_idx[flat]

    pts = defaultdict(list)
    for s in read(z, 'shapes.txt'):
        if s['shape_id'] in used_shapes:
            pts[s['shape_id']].append((int(s['shape_pt_sequence']), float(s['shape_pt_lat']), float(s['shape_pt_lon'])))
    shapes = {}
    for sid, p in pts.items():
        p.sort()
        shapes[sid] = encode(simplify([(a, b) for _, a, b in p]))

    out = {
        'generated': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'source': 'Transporte Urbano Comarcal de Pamplona (TCC / Mancomunidad de la Comarca de Pamplona), vía Mobility Database',
        'from': min(days), 'to': max(days),
        'stops': stops, 'routes': routes, 'variants': variants,
        'days': days, 'schedules': schedules, 'shapes': shapes,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{OUT.name}: {len(stops)} paradas, {len(routes)} líneas, {len(variants)} variantes, '
          f'{len(schedules)} horarios distintos para {len(days)} días ({out["from"]}–{out["to"]}), '
          f'{OUT.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
