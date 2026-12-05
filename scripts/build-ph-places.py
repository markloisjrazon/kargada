#!/usr/bin/env python3
"""Build data/ph-places.json: every Philippine region, province, city/municipality
and barangay (PSA PSGC boundaries via faeldon/philippines-json-maps, MIT) with a
centre point, for KARGADA's offline address search.

usage: python3 scripts/build-ph-places.py <path-to>/philippines-json-maps/latest/topojson
"""
import glob, json, os, sys

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'geo', 'ph-places.json')

REGIONS = {
    1: 'Ilocos Region', 2: 'Cagayan Valley', 3: 'Central Luzon', 4: 'CALABARZON', 5: 'Bicol Region',
    6: 'Western Visayas', 7: 'Central Visayas', 8: 'Eastern Visayas', 9: 'Zamboanga Peninsula',
    10: 'Northern Mindanao', 11: 'Davao Region', 12: 'SOCCSKSARGEN', 13: 'Metro Manila', 14: 'Cordillera (CAR)',
    15: 'BARMM', 16: 'Caraga', 17: 'MIMAROPA', 18: 'Negros Island Region', 19: 'BARMM',
}

def decode_arcs(topo):
    sx, sy = topo['transform']['scale']; tx, ty = topo['transform']['translate']
    out = []
    for arc in topo['arcs']:
        x = y = 0; pts = []
        for dx, dy in arc:
            x += dx; y += dy
            pts.append((x * sx + tx, y * sy + ty))
        out.append(pts)
    return out

def ring(arcs, idxs):
    pts = []
    for i in idxs:
        seg = arcs[i] if i >= 0 else arcs[~i][::-1]
        pts.extend(seg if not pts else seg[1:])
    return pts

def centroid(pts):
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        c = x0 * y1 - x1 * y0
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a) < 1e-12:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), 0
    return cx / (3 * a), cy / (3 * a), abs(a) / 2

def geom_centre(g, arcs):
    polys = [g['arcs']] if g['type'] == 'Polygon' else g['arcs'] if g['type'] == 'MultiPolygon' else []
    best = None
    for poly in polys:
        if not poly: continue
        pts = ring(arcs, poly[0])
        if len(pts) < 3: continue
        x, y, area = centroid(pts)
        if best is None or area > best[2]: best = (x, y, area)
    return (round(best[1], 5), round(best[0], 5)) if best else None   # lat, lng

def objects(path):
    t = json.load(open(path)); arcs = decode_arcs(t)
    for obj in t['objects'].values():
        for g in obj['geometries']:
            yield g.get('properties') or {}, g, arcs

provinces, munis, bgys = {}, {}, []
for f in glob.glob(os.path.join(SRC, 'regions', 'lowres', '*.json')):
    for p, g, arcs in objects(f):
        if p.get('adm2_psgc'):
            provinces[p['adm2_psgc']] = {'name': p.get('adm2_en'), 'region': p['adm1_psgc'], 'c': geom_centre(g, arcs)}
for f in glob.glob(os.path.join(SRC, 'provdists', 'lowres', '*.json')):
    for p, g, arcs in objects(f):
        if p.get('adm3_psgc'):
            munis[p['adm3_psgc']] = {'name': p.get('adm3_en'), 'prov': p['adm2_psgc'], 'c': geom_centre(g, arcs)}
for f in glob.glob(os.path.join(SRC, 'municities', 'lowres', '*.json')):
    for p, g, arcs in objects(f):
        if p.get('adm4_psgc') and p.get('adm4_en'):
            c = geom_centre(g, arcs)
            if c: bgys.append((p['adm4_psgc'], p['adm4_en'], p['adm3_psgc'], c, 1 if p.get('geo_level') == 'SubMun' else 0))

prov_ids = sorted(provinces); prov_ix = {k: i for i, k in enumerate(prov_ids)}
muni_ids = sorted(k for k in munis if munis[k]['prov'] in prov_ix); muni_ix = {k: i for i, k in enumerate(muni_ids)}
region_of = lambda code: REGIONS.get(int(str(code).zfill(10)[:2]), '')

data = {
    'source': 'PSA PSGC boundaries via faeldon/philippines-json-maps (MIT)',
    'provinces': [[provinces[k]['name'], region_of(provinces[k]['region']), *(provinces[k]['c'] or (None, None))] for k in prov_ids],
    'munis': [[munis[k]['name'], prov_ix[munis[k]['prov']], *(munis[k]['c'] or (None, None))] for k in muni_ids],
    # [name, muni index, lat, lng, PSGC code, 1 = district (e.g. Manila's Ermita, Tondo)]
    'barangays': [[name, muni_ix[m], lat, lng, code, sub] for code, name, m, (lat, lng), sub in sorted(bgys) if m in muni_ix],
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(data, open(OUT, 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(data['provinces']), 'provinces/districts ·', len(data['munis']), 'cities/municipalities ·',
      len(data['barangays']), 'barangays ·', round(os.path.getsize(OUT) / 1e6, 2), 'MB')
