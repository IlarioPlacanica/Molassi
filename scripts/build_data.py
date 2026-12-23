"""Builds public/data/*.json from project.config.json, the Unreal exports in raw/ and the apartments CSV.

Inputs (raw/):
  paths.json      camera per frame for every sequence: {seq: [[x,y,z, tx,ty,tz, focal], ...]}   (camera_paths.py)
  units.json      apartment boxes: [{code, center:[x,y,z], extent:[hx,hy,hz], yaw}]              (ue/export_scene.py)
  places.json     points of interest: [{name, category, info, pos, anchor}]                       (ue/export_scene.py, optional)
  occluders.json  {tris:[x,y,z,...]} buildings without apartments                                 (ue/export_occluders.py, optional)
  <csv>           apartments list (columns mapped in config.apartments.columns)

Coordinates: Unreal (cm, Z-up, left-handed) -> Three.js (m, Y-up): (x, z, y) / 100
Run: python -I scripts/build_data.py
"""
import csv, json, math, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'raw')
OUT = os.path.join(ROOT, 'public', 'data')
os.makedirs(OUT, exist_ok=True)
CFG = json.load(open(os.path.join(ROOT, 'project.config.json'), encoding='utf-8'))


def ue2three(p):
    return [round(p[0] / 100, 3), round(p[2] / 100, 3), round(p[1] / 100, 3)]


def load(name, default=None):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        if default is None:
            sys.exit(f'manca raw/{name}')
        print(f'(raw/{name} assente: salto)')
        return default
    return json.load(open(p, encoding='utf-8'))


views = CFG['views']
# views not rendered yet (no loop video) stay out of the site, with their transitions, so no button leads to a black clip
MEDIA = os.path.join(ROOT, 'public', 'media')
if os.path.isdir(MEDIA) and any(f.endswith('.mp4') for f in os.listdir(MEDIA)):
    missing = [v['id'] for v in views if not os.path.exists(os.path.join(MEDIA, f"loop_{v['id']}.mp4"))]
    if missing:
        print('viste senza video, escluse dal sito:', ', '.join(missing))
        views = [v for v in views if v['id'] not in missing]
VIEW_IDS = {v['id'] for v in views}
hub = next((v['id'] for v in views if v.get('hub')), views[0]['id'])

# ---------- cameras ----------
paths = load('paths.json')
focal_of = {v['sequence']: v.get('focal', 20) for v in views}
cams = {'fps': CFG.get('fps', 24), 'sensorWidth': CFG['unreal'].get('sensorWidth', 23.76), 'aspect': 16 / 9, 'clips': {}}
for name, frames in paths.items():
    cams['clips'][name] = {
        'focal': focal_of.get(name, frames[0][6] if len(frames[0]) > 6 else 20),
        'frames': [ue2three(f[0:3]) + ue2three(f[3:6]) for f in frames],
    }
for v in views:
    if v['sequence'] not in cams['clips']:
        sys.exit(f"paths.json non contiene la sequence {v['sequence']} (vista {v['id']})")
json.dump(cams, open(os.path.join(OUT, 'cameras.json'), 'w'), separators=(',', ':'))

# ---------- apartments ----------
A = CFG['apartments']
col = A['columns']
pat = re.compile(A['codePattern'])
status_map = A.get('statusMap', {})


def num(v):
    try:
        return float(str(v).replace('€', '').replace('.', '').replace(',', '.').strip()) if ',' in str(v) else float(str(v).replace('€', '').strip())
    except ValueError:
        return None


apts = {}
with open(os.path.join(ROOT, A['csv']), encoding='utf-8-sig') as fh:
    rows = list(csv.reader(fh))[A.get('skipRows', 1):]
for row in rows:
    if len(row) <= col['code']:
        continue
    code = row[col['code']].strip()
    m = pat.match(code)
    if not m:
        if code:
            print('codice non riconosciuto (salto):', code)
        continue
    g = m.groupdict()
    fl = g.get('floor') or '0'
    get = lambda k: row[col[k]] if k in col and col[k] < len(row) else ''
    price = num(get('price'))
    raw_status = get('status').strip()
    apts[code] = {
        'code': code,
        'building': g.get('building') or '',
        'floor': 0 if fl == A.get('groundFloor', 'T') else int(fl),
        'number': int(g.get('number') or 0),
        'surface': num(get('surface')),
        'price': price * A.get('priceMultiplier', 1) if price else None,
        'bedrooms': int(num(get('bedrooms')) or 0),
        'bathrooms': int(num(get('bathrooms')) or 0),
        'status': status_map.get(raw_status, raw_status or 'Available'),
        'boxes': [],
    }

for u in load('units.json'):
    code = u['code'].strip()
    if code not in apts:
        print('box senza riga nel CSV:', code)
        continue
    cx, cy, cz = u['center']
    hx, hy, hz = u['extent']
    yaw = math.radians(u.get('yaw', 0))
    corners = []
    for x in (-hx, hx):
        for y in (-hy, hy):
            for z in (-hz, hz):
                corners.append(ue2three([cx + x * math.cos(yaw) - y * math.sin(yaw),
                                         cy + x * math.sin(yaw) + y * math.cos(yaw), cz + z]))
    apts[code]['boxes'].append(corners)

missing = [c for c, a in apts.items() if not a['boxes']]
print('appartamenti:', len(apts), '| senza box 3D:', missing or 'nessuno')

order = {b: i for i, b in enumerate(A.get('buildingOrder', []))}
apt_list = sorted(apts.values(), key=lambda a: (order.get(a['building'], 99), a['building'], a['floor'], a['number']))

# building labels: above the highest box of each building
buildings = {}
for a in apt_list:
    for box in a['boxes']:
        buildings.setdefault(a['building'], []).extend(box)
blist = []
for k, pts in buildings.items():
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; zs = [p[2] for p in pts]
    blist.append({'id': k, 'name': f"{A.get('buildingLabel', 'Edificio')} {k}",
                  'anchor': [round((min(xs) + max(xs)) / 2, 2), round(max(ys) + 4, 2), round((min(zs) + max(zs)) / 2, 2)]})
blist.sort(key=lambda b: (order.get(b['id'], 99), b['id']))

# ---------- places ----------
cats = CFG.get('placeCategories', {})
cx, cy = CFG.get('center', [0, 0])
places = []
# placeOverrides: {name: [x, y]} real positions (e.g. from OpenStreetMap through the CesiumGeoreference) replacing the POI's
PO = {k: v for k, v in CFG.get('placeOverrides', {}).items() if not k.startswith('_')}
for p in load('places.json', []):
    if p['name'] in PO:
        p = dict(p, pos=[*PO[p['name']], p['pos'][2]], anchor=[*PO[p['name']], (p.get('anchor') or p['pos'])[2]])
    places.append({'name': p['name'], 'category': cats.get(p.get('category'), p.get('category') or 'Luoghi'),
                   'info': p.get('info', ''), 'distance': round(math.hypot(p['pos'][0] - cx, p['pos'][1] - cy) / 100),
                   'anchor': ue2three(p.get('anchor') or p['pos']),
                   # ground point under the label: the app draws a line from the label down to it (groundZ, cm)
                   'ground': ue2three([*(p.get('anchor') or p['pos'])[:2], CFG.get('groundZ', 0)])})
places.sort(key=lambda x: (x['category'], x['distance']))
center_anchor = ue2three(CFG.get('centerLabel') or [cx, cy, 3000])   # 'project' label on the location framings

# ---------- occluders ----------
occ = load('occluders.json', {})
if occ.get('tris'):
    t = occ['tris']
    flat = []
    for i in range(0, len(t), 3):
        flat += ue2three(t[i:i + 3])
    out = {'positions': [round(v, 2) for v in flat]}
    if occ.get('actors'):   # [path, firstTriangle, count]: lets a view leave out the context buildings its clip hides
        out['actors'] = {p: [a, n] for p, a, n in occ['actors']}
    json.dump(out, open(os.path.join(OUT, 'occluders.json'), 'w'), separators=(',', ':'))
    print('occlusori:', len(t) // 9, 'triangoli')

# ---------- runtime project settings (read by the app) ----------
trans = {}
for t in CFG.get('transitions', []):
    if t['from'] not in VIEW_IDS or t['to'] not in VIEW_IDS: continue
    trans[f"{t['from']}>{t['to']}"] = {'clip': t['sequence'], 'src': f"tr_{t['from']}_{t['to']}", 'reverse': False}
    trans[f"{t['to']}>{t['from']}"] = {'clip': t['sequence'], 'src': f"tr_{t['to']}_{t['from']}", 'reverse': True}
project = {k: CFG.get(k) for k in ('name', 'title', 'description', 'eyebrow', 'tagline', 'logoLetter', 'storageKey', 'accent', 'pages')}
project.update({
    'hub': hub,
    'views': {v['id']: {'label': v['label'], 'clip': v['sequence'], 'src': f"loop_{v['id']}",
                        'overlay': v.get('overlay', True), 'interior': v.get('interior', False),
                        'group': v.get('group'), 'units': v.get('units'),
                        'hideActors': v.get('hideActors') or None,
                        'menu': v.get('menu', True), 'location': v.get('location', False),
                        'places': v.get('places')} for v in views},
    'transitions': trans,
    'detailViews': [d for d in A.get('detailViews', [v['id'] for v in views if v.get('overlay', True)]) if d in VIEW_IDS],
    'buildingLabel': A.get('buildingLabel', 'Edificio'),
    'centerAnchor': center_anchor,
})
# north: [x, y] Unreal world direction of geographic north (CesiumGeoreference rotated -> not -Y); three.js [x, z]
if CFG.get('north'):
    project['north'] = [CFG['north'][0], CFG['north'][1]]
# floor plans (scripts/build_plans.py): {code: [image urls]}; the sheet column plans.sheetColumn can override them live
project['plans'] = load('plans.json', {})
project['planColumn'] = CFG.get('plans', {}).get('sheetColumn', 'Pianta')
# live Google Sheet: the app re-reads it in the browser (prices/availability update without rebuilding)
ls = A.get('liveSheet')
if ls and ls.get('id'):
    project['live'] = {
        'url': f"https://docs.google.com/spreadsheets/d/{ls['id']}/gviz/tq?tqx=out:csv"
               + (f"&gid={ls['gid']}" if ls.get('gid') not in (None, '') else '')
               + (f"&sheet={ls['sheet']}" if ls.get('sheet') else ''),
        'intervalSec': ls.get('intervalSec', 20),
        'skipRows': A.get('skipRows', 1), 'columns': col, 'priceMultiplier': A.get('priceMultiplier', 1),
        'statusMap': status_map, 'codePattern': A['codePattern'], 'groundFloor': A.get('groundFloor', 'T'),
    }
    print('foglio live:', project['live']['url'], 'ogni', project['live']['intervalSec'], 's')
json.dump({'project': project, 'apartments': apt_list, 'buildings': blist, 'places': places},
          open(os.path.join(OUT, 'site.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('ok ->', OUT)
