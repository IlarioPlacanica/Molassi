"""Floor plans -> public/plans/<CODE>-<n>.webp + raw/plans.json {code: [files]}.

Source: config plans.source (folder of PNG/JPG, one or more sheets per apartment). The apartment code is read from the
file name with plans.codePattern (default: the last "_<CODE>" before an optional "_3D"); several sheets of the same
code (B44 a/b/c) are kept in file-name order. Images are scaled to plans.maxSide (long side) for the web.
Run again after adding or changing plans; the Google Sheet "Pianta" column can then point any apartment to them.
"""
import json, os, re, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, 'project.config.json'), encoding='utf-8'))
PC = CFG.get('plans', {})
SRC = os.path.join(ROOT, PC.get('source', 'plans'))
OUT = os.path.join(ROOT, 'public', 'plans')
pat = re.compile(PC.get('codePattern', r'_(?P<code>[A-Z][T0-9]\d+)(?:_3D)?\.(?:png|jpe?g)$'), re.I)
side = int(PC.get('maxSide', 2400)); q = int(PC.get('quality', 82))

if not os.path.isdir(SRC): sys.exit(f'cartella piante non trovata: {SRC}')
os.makedirs(OUT, exist_ok=True)
groups = {}
for f in sorted(os.listdir(SRC)):
    m = pat.search(f)
    if m: groups.setdefault(m.group('code').upper(), []).append(f)
plans = {}
for code, files in sorted(groups.items()):
    plans[code] = []
    for i, f in enumerate(files, 1):
        name = f'{code}-{i}.webp'; dst = os.path.join(OUT, name); src = os.path.join(SRC, f)
        if not os.path.exists(dst) or os.path.getmtime(dst) < os.path.getmtime(src):
            im = Image.open(src).convert('RGB'); im.thumbnail((side, side), Image.LANCZOS)
            im.save(dst, 'WEBP', quality=q, method=6)
        plans[code].append('plans/' + name)
json.dump(plans, open(os.path.join(ROOT, 'raw', 'plans.json'), 'w'), indent=1)
tot = sum(os.path.getsize(os.path.join(OUT, n)) for n in os.listdir(OUT))
print(f'{len(plans)} appartamenti, {sum(map(len, plans.values()))} tavole, {tot / 2**20:.1f} MB -> {OUT}')
