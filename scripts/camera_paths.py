"""Generates the camera of every clip, frame by frame, from project.config.json -> raw/paths.json.

The same file is used twice: ue/write_camera_keys.py writes it into the Level Sequences (one key per frame),
and build_data.py turns it into public/data/cameras.json for the Three.js overlay. Because both sides come
from this one file, the 3D overlay matches the rendered video exactly.

Units: Unreal cm. Each frame = [x, y, z, target_x, target_y, target_z, focal_mm].

Camera types (views[].camera):
  orbit  {target, azimuth:[a0,a1], elevation, distance, frames}   slow arc around a target (aerial views)
  move   {from, to, target, targetTo?, frames}                    truck / crane / dolly, camera always aimed at target
A transition starts at frame 0 of its "from" loop and lands on frame 0 of its "to" loop, so the cut into the loop
is invisible. It flies over the buildings: horizontal distance shrinks early, altitude drops late.
Optional transitions[].lift (cm) raises the middle of the path, e.g. to go over a building from one facade to the other.

Run: python -I scripts/camera_paths.py [--preview]   (--preview prints frame 0 / last frame of every clip)
"""
import json, math, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, 'project.config.json'), encoding='utf-8'))


def ss(t):  # smootherstep: starts and stops gently, so loops played back and forth never jerk
    t = max(0.0, min(1.0, t)); return t * t * t * (t * (t * 6 - 15) + 10)
def lerp(a, b, t): return a + (b - a) * t
def lerp3(a, b, t): return [lerp(a[i], b[i], t) for i in range(3)]
def sph(target, az, el, d):
    a, e = math.radians(az), math.radians(el)
    return [target[0] + d * math.cos(e) * math.cos(a), target[1] + d * math.cos(e) * math.sin(a), target[2] + d * math.sin(e)]
def azimuth(cam, target): return math.degrees(math.atan2(cam[1] - target[1], cam[0] - target[0]))


def view_clip(v):
    c, f = v['camera'], v.get('focal', 20)
    n = c.get('frames', 144)
    out = []
    for i in range(n):
        s = ss(i / (n - 1))
        if c['type'] == 'orbit':
            a0, a1 = c['azimuth']
            tg = lerp3(c['target'], c.get('targetTo', c['target']), s)
            out.append((sph(tg, lerp(a0, a1, s), c['elevation'], c['distance']), tg, f))
        elif c['type'] == 'move':
            out.append((lerp3(c['from'], c['to'], s), lerp3(c['target'], c.get('targetTo', c['target']), s), f))
        else:
            sys.exit(f"tipo camera sconosciuto: {c['type']} (vista {v['id']})")
    return out


def transition(start, end, n, lift=0.0):
    (c0, t0, f0), (c1, t1, f1) = start, end
    a0, a1 = azimuth(c0, t0), azimuth(c1, t1)
    h0 = max(1.0, math.hypot(c0[0] - t0[0], c0[1] - t0[1])); h1 = max(1.0, math.hypot(c1[0] - t1[0], c1[1] - t1[1]))
    da = (a1 - a0 + 180) % 360 - 180
    out = []
    for i in range(n):
        s = ss(i / (n - 1))
        sh = 1 - (1 - s) ** 2.2          # horizontal distance: early
        sz = s ** 2.0                    # altitude: late -> stays high over the roofs as long as possible
        tg = lerp3(t0, t1, s)
        a = math.radians(a0 + da * s)
        h = math.exp(lerp(math.log(h0), math.log(h1), sh))
        z = lerp(c0[2], c1[2], sz) + lift * math.sin(math.pi * s)   # lift: arc over the roofs (side-to-side moves)
        out.append(([tg[0] + h * math.cos(a), tg[1] + h * math.sin(a), z], tg, lerp(f0, f1, s)))
    return out


def build():
    seqs, first = {}, {}
    for v in CFG['views']:
        seqs[v['sequence']] = view_clip(v)
        first[v['id']] = seqs[v['sequence']][0]
    for sh in CFG.get('shots', []):   # extra shots, not views: e.g. interiors cut into the montage of an interior view
        seqs[sh['sequence']] = view_clip(sh)
    for t in CFG.get('transitions', []):
        seqs[t['sequence']] = transition(first[t['from']], first[t['to']], t.get('frames', 120), t.get('lift', 0))
    return seqs


if __name__ == '__main__':
    seqs = build()
    out = os.path.join(ROOT, 'raw', 'paths.json')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump({k: [[round(x, 2) for x in (*c, *t, f)] for c, t, f in v] for k, v in seqs.items()}, open(out, 'w'))
    for k, v in seqs.items():
        line = f'{k}: {len(v)} frame'
        if '--preview' in sys.argv:
            line += f' | inizio cam {[round(x) for x in v[0][0]]} -> {[round(x) for x in v[0][1]]} | fine cam {[round(x) for x in v[-1][0]]}'
        print(line)
    print('ok ->', out)
