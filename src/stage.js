// Stage: pre-rendered Unreal videos + an invisible Three.js scene that follows the same camera
// frame by frame (camera data exported from the Level Sequences, see scripts/build_data.py).
import * as THREE from 'three';

const STATUS_COLOR = { Available: 0x3fd08f, Reserved: 0xf3c04b, Sold: 0xe5484d };
const FADE_MS = 450;

// Views and transitions come from site.json "project" (generated from project.config.json).
// Loop videos are ping-pong encoded (0..n-1..1); every transition has a reversed copy for the way back.
// shortest chain of rendered transitions from one view to another (e.g. around the ring of location views); fade if none
function route(T, hub, from, to) {
  if (from === to) return [];
  const prev = { [from]: null }, q = [from];
  while (q.length) {
    const v = q.shift();
    if (v === to) break;
    for (const k of Object.keys(T)) {
      const [a, b] = k.split('>');
      if (a === v && !(b in prev)) { prev[b] = k; q.push(b); }
    }
  }
  if (!(to in prev)) return [`fade:${to}`];
  const steps = [];
  for (let v = to; prev[v]; v = prev[v].split('>')[0]) steps.unshift(prev[v]);
  return steps;
}

export class Stage extends EventTarget {
  constructor({ frame, videosEl, canvas, labelsEl, cameras, apartments, mobile, lightVideo, project }) {
    super();
    this.VIEWS = project.views; this.TRANSITIONS = project.transitions; this.hub = project.hub;
    // geographic north as a horizontal three.js direction [x, z] (build_data: config "north", from the CesiumGeoreference);
    // default -z = Unreal -Y, right only when the georeference is not rotated
    const n = project.north || [0, -1], nl = Math.hypot(n[0], n[1]) || 1;
    this.north = [n[0] / nl, n[1] / nl]; this.east = [-this.north[1], this.north[0]];
    this.frame = frame; this.canvas = canvas; this.labelsEl = labelsEl;
    this.cams = cameras; this.fps = cameras.fps;
    this.view = null; this.busy = false; this.queue = null;
    this.hovered = null; this.selected = null; this.visibleSet = null;
    this.labels = [];
    this.videos = {};
    // phones get the same 1920x1080 videos: in portrait the 16:9 frame is cropped and scaled up ~4x, so the 960x540
    // _m files looked blurry while weighing almost as much; _m only for size-limited builds (lightVideo)
    const suffix = lightVideo ? '_m' : '';
    this.mobile = mobile;
    const make = (key, src, loop) => {
      const v = document.createElement('video');
      v.muted = true; v.defaultMuted = true; v.playsInline = true; v.loop = loop;
      v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('muted', '');
      // phones: only the first view downloads up front, the rest on demand (see preloadFrom)
      v.preload = !mobile || key === 'loop:' + this.hub ? 'auto' : 'none';
      if (key === 'loop:' + this.hub) v.poster = `media/${src}_poster.jpg`;
      v.src = `media/${src}${suffix}.mp4`;
      videosEl.appendChild(v);
      this.videos[key] = v;
      return v;
    };
    for (const [k, d] of Object.entries(this.VIEWS)) make('loop:' + k, d.src, true);
    for (const [k, d] of Object.entries(this.TRANSITIONS)) make('tr:' + k, d.src, false);

    // three.js
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, cameras.aspect, 0.5, 20000);
    this.raycaster = new THREE.Raycaster();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.overlayAlpha = 0; this.overlayTarget = 0;
    this.buildApartments(apartments);

    this.active = null; // {video, map(frameIndex)->[clip, idx]}
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindPointer();
    this.tick = this.tick.bind(this);
    requestAnimationFrame(this.tick);
  }

  // ---------- geometry ----------
  buildApartments(apartments) {
    const tri = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
    const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
    this.meshes = new Map();
    // depth-only pass of every unit: hides edges/faces of units behind the visible facade
    const dpos = [], didx = [];
    for (const apt of apartments) for (const box of apt.boxes) {
      const base = dpos.length / 3;
      box.forEach((p) => dpos.push(...p));
      tri.forEach((i) => didx.push(i + base));
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3));
    dg.setIndex(didx);
    this.depthMesh = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4,
    }));
    this.depthMesh.renderOrder = -1;
    this.group.add(this.depthMesh);
    for (const apt of apartments) {
      if (!apt.boxes.length) continue;
      const pos = [], idx = [], lpos = [];
      apt.boxes.forEach((box, b) => {
        box.forEach((p) => pos.push(...p));
        tri.forEach((i) => idx.push(i + b * 8));
        edges.forEach((i) => lpos.push(...box[i]));
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const color = new THREE.Color(STATUS_COLOR[apt.status] || 0xffffff);
      const fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
      }));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(lpos, 3));
      const line = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0 }));
      fill.userData.code = apt.code;
      this.group.add(fill, line);
      g.computeBoundingBox();
      const center = g.boundingBox.getCenter(new THREE.Vector3());
      this.meshes.set(apt.code, { fill, line, color, apt, center });
    }
  }

  // buildings without apartments (context, mill, towers): depth only, they hide boxes behind them.
  // actors {path: [firstTriangle, triangleCount]}: a view's hideActors (context buildings hidden in that clip) are left out.
  setOccluders(positions, actors) {
    this.occluderActors = actors || {};
    this.occluderTris = positions.length / 9;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide }));
    m.renderOrder = -2;
    this.occluders = m;
    this.group.add(m);
    this.syncOccluders();
  }

  syncOccluders() {
    const m = this.occluders;
    if (!m) return;
    const hide = (this.view && this.VIEWS[this.view]?.hideActors || []).filter((p) => this.occluderActors[p]);
    if (!hide.length) { m.geometry.setIndex(null); this.requestDraw(); return; }
    this._occIdx ||= {};
    const key = hide.join('|');
    if (!this._occIdx[key]) {
      const skip = new Uint8Array(this.occluderTris);
      for (const p of hide) { const [a, n] = this.occluderActors[p]; skip.fill(1, a, a + n); }
      const idx = [];
      for (let t = 0; t < this.occluderTris; t++) if (!skip[t]) idx.push(t * 3, t * 3 + 1, t * 3 + 2);
      this._occIdx[key] = new THREE.Uint32BufferAttribute(idx, 1);
    }
    m.geometry.setIndex(this._occIdx[key]);
    this.requestDraw();
  }

  // status changed (live sheet): recolour the unit without rebuilding the scene
  setStatus(code, status) {
    const m = this.meshes.get(code);
    if (!m) return;
    m.color.set(STATUS_COLOR[status] || 0xffffff);
    m.fill.material.color.copy(m.color);
    this.requestDraw();
  }

  setVisibleSet(codes) { this.visibleSet = codes ? new Set(codes) : null; this.requestDraw(); }
  // units outside the set are drawn faint (still hoverable / clickable); null = none dimmed
  setDimSet(codes) { this.dimSet = codes ? new Set(codes) : null; this.requestDraw(); }
  setHovered(code) { if (this.hovered !== code) { this.hovered = code; this.requestDraw(); } }
  setSelected(code) { this.selected = code; this.requestDraw(); }

  styleMeshes() {
    const a = this.overlayAlpha;
    for (const [code, m] of this.meshes) {
      const inSet = !this.visibleSet || this.visibleSet.has(code);
      const hot = code === this.hovered || code === this.selected;
      const show = (inSet || hot) && a > 0.001;
      m.fill.visible = m.line.visible = show;
      if (!show) continue;
      const focus = (this.selected && !hot ? 0.35 : 1) * (this.dimSet && !this.dimSet.has(code) && !hot ? 0.3 : 1);
      m.fill.material.opacity = (hot ? 0.55 : 0.16) * a * focus;
      m.line.material.opacity = (hot ? 1 : 0.75) * a * focus;
      m.line.material.color.set(hot ? 0xffffff : m.color);
    }
  }

  // ---------- labels (HTML anchored to 3D points) ----------
  setLabels(items) {
    this.labelsEl.innerHTML = '';
    this.labels = items.map((it) => {
      const el = document.createElement('div');
      el.className = 'label ' + (it.className || '');
      el.innerHTML = it.html;
      if (it.onClick) el.addEventListener('click', it.onClick);
      this.labelsEl.appendChild(el);
      return { ...it, el, v: new THREE.Vector3(...it.anchor), g: it.ground ? new THREE.Vector3(...it.ground) : null };
    });
    this.requestDraw();
  }

  // ---------- camera sync ----------
  cameraAt(clipName, idx) {
    const clip = this.cams.clips[clipName];
    const f = clip.frames[Math.max(0, Math.min(clip.frames.length - 1, idx))];
    return { pos: f.slice(0, 3), target: f.slice(3, 6), focal: clip.focal };
  }
  applyCamera(c) {
    this.camera.position.set(...c.pos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(...c.target);
    const sensorH = this.cams.sensorWidth / this.cams.aspect;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(sensorH / 2 / c.focal));
    this.camera.updateProjectionMatrix();
    // heading: clockwise angle of the view direction from geographic north (the compass needle turns by -heading)
    const dx = c.target[0] - c.pos[0], dz = c.target[2] - c.pos[2];
    this.heading = Math.atan2(dx * this.east[0] + dz * this.east[1], dx * this.north[0] + dz * this.north[1]);
  }
  frameIndex(video) {
    const t = video._mediaTime ?? video.currentTime;
    return Math.round(t * this.fps);
  }
  currentCamera() {
    if (!this.active) return null;
    const { video, kind, key } = this.active;
    const f = this.frameIndex(video);
    if (kind === 'loop') {
      const clip = this.VIEWS[key].clip, n = this.cams.clips[clip].frames.length, m = 2 * n - 2;
      const k = ((f % m) + m) % m;
      return this.cameraAt(clip, k < n ? k : m - k);
    }
    const tr = this.TRANSITIONS[key], n = this.cams.clips[tr.clip].frames.length;
    return this.cameraAt(tr.clip, tr.reverse ? n - 1 - f : f);
  }

  // ---------- navigation ----------
  async start(view) {
    const v = this.videos['loop:' + view];
    await this.playFrom(v, 0);
    this.show(v, true);
    this.active = { video: v, kind: 'loop', key: view };
    this.view = view;
    this.overlayTarget = this.VIEWS[view].overlay ? 1 : 0;
    this.syncOccluders();
    this.dispatchEvent(new CustomEvent('view', { detail: view }));
    this.preloadFrom(view);
  }

  async goTo(view) {
    if (!this.view) return this.start(view);
    if (this.busy) { this.queue = view; return; }
    if (view === this.view) return;
    this.busy = true;
    this.overlayTarget = 0;
    this.dispatchEvent(new CustomEvent('transition', { detail: { from: this.view, to: view } }));
    try {
      for (const step of route(this.TRANSITIONS, this.hub, this.view, view)) {
        if (step.startsWith('fade:')) {
          const to = step.slice(5);
          const v = this.videos['loop:' + to];
          await this.playFrom(v, 0);
          await this.crossfade(v, { kind: 'loop', key: to });
          this.view = to;
        } else {
          const tr = this.videos['tr:' + step];
          const to = step.split('>')[1];
          await this.playFrom(tr, 0);
          await this.crossfade(tr, { kind: 'tr', key: step });
          if (!tr.error && !tr.paused) await new Promise((res) => tr.addEventListener('ended', res, { once: true }));
          // last transition frame == first loop frame: hard cut is invisible
          const loop = this.videos['loop:' + to];
          await this.playFrom(loop, 0);
          this.show(loop, true); this.hideAllBut(loop);
          this.active = { video: loop, kind: 'loop', key: to };
          this.view = to;
        }
      }
    } finally {
      this.busy = false;
      this.overlayTarget = this.VIEWS[this.view].overlay ? 1 : 0;
      this.syncOccluders();
      this.dispatchEvent(new CustomEvent('view', { detail: this.view }));
      this.preloadFrom(this.view);
      if (this.queue && this.queue !== this.view) { const q = this.queue; this.queue = null; this.goTo(q); } else this.queue = null;
    }
  }

  // Calls play() right away: mobile browsers do not download video data until playback is requested,
  // so waiting for 'loadeddata' before play() never resolves on phones.
  playFrom(v, t) {
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => { if (!finished) { finished = true; resolve(); } };
      const seek = () => { try { if (Math.abs(v.currentTime - t) > 0.01) v.currentTime = t; } catch { /* not seekable yet */ } };
      v._mediaTime = t;
      if (v.preload !== 'auto') v.preload = 'auto';
      if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
      v.addEventListener('playing', finish, { once: true });
      v.addEventListener('error', () => { console.warn('video non disponibile', v.src); finish(); }, { once: true });
      if (v.error) { finish(); return; }
      const p = v.play();
      if (p && p.then) {
        p.then(finish, (err) => {
          // autoplay refused (e.g. iPhone in Low Power Mode): show the poster and wait for a tap
          if (err && err.name === 'NotAllowedError') this.dispatchEvent(new CustomEvent('blocked', { detail: v }));
          finish();
        });
      }
      this.watch(v);
    });
  }

  // after a tap: restart the current video if the browser blocked autoplay
  resume() {
    const v = this.active && this.active.video;
    if (v && v.paused && !v.ended) v.play().catch(() => {});
  }

  // phones: warm up the transitions that can start from this view
  preloadFrom(view) {
    if (!this.mobile) return;
    for (const key of Object.keys(this.TRANSITIONS)) {
      if (key.startsWith(view + '>')) {
        const v = this.videos['tr:' + key];
        if (v.preload !== 'auto') { v.preload = 'auto'; v.load(); }
      }
    }
  }
  watch(v) {
    if (v._watched || !v.requestVideoFrameCallback) return;
    v._watched = true;
    const cb = (_now, meta) => {
      v._mediaTime = meta.mediaTime;
      if (this.active && this.active.video === v) this.draw();
      v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
  }
  show(v, on) { v.style.opacity = on ? 1 : 0; v.style.zIndex = on ? 2 : 1; }
  hideAllBut(keep) {
    for (const v of Object.values(this.videos)) if (v !== keep) { v.style.opacity = 0; v.style.zIndex = 1; v.pause(); }
  }
  crossfade(v, active) {
    return new Promise((resolve) => {
      const prev = this.active?.video;
      v.style.transition = 'none'; v.style.opacity = 0; v.style.zIndex = 3;
      requestAnimationFrame(() => {
        v.style.transition = `opacity ${FADE_MS}ms ease`; v.style.opacity = 1;
        this.active = { video: v, ...active };
        setTimeout(() => {
          v.style.transition = ''; v.style.zIndex = 2;
          this.hideAllBut(v);
          if (prev && prev !== v) prev.pause();
          resolve();
        }, FADE_MS);
      });
    });
  }

  // ---------- render ----------
  resize() {
    const W = window.innerWidth, H = window.innerHeight, a = this.cams.aspect;
    let w = W, h = W / a;
    if (h < H) { h = H; w = H * a; }
    Object.assign(this.frame.style, { width: w + 'px', height: h + 'px', left: (W - w) / 2 + 'px', top: (H - h) / 2 + 'px' });
    this.renderer.setSize(w, h, false);
    this.size = { w, h, x: (W - w) / 2, y: (H - h) / 2 };
    this.requestDraw();
  }
  requestDraw() { this._dirty = true; }
  tick(t) {
    const dt = Math.min(0.1, (t - (this._t || t)) / 1000); this._t = t;
    const target = this.overlayTarget;
    if (Math.abs(this.overlayAlpha - target) > 0.001) {
      this.overlayAlpha += Math.sign(target - this.overlayAlpha) * Math.min(Math.abs(target - this.overlayAlpha), dt * (target ? 2.5 : 6));
      this._dirty = true;
    }
    // fallback when requestVideoFrameCallback is missing
    if (this.active && (!this.active.video.requestVideoFrameCallback || this._dirty)) this.draw();
    requestAnimationFrame(this.tick);
  }
  draw() {
    this._dirty = false;
    const cam = this.currentCamera();
    if (!cam) return;
    this.applyCamera(cam);
    this.styleMeshes();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const { w, h } = this.size;
    // location views have no apartment overlay but still show their place labels
    const show = this.VIEWS[this.view]?.location ? 1 : this.overlayAlpha;
    for (const l of this.labels) {
      const onView = !l.views || l.views.includes(this.view);
      const p = l.v.clone().project(this.camera);
      const inside = p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05;
      const vis = onView && inside && !this.busy;
      l.el.style.opacity = vis ? show : 0;
      l.el.style.pointerEvents = vis && show > 0.5 ? 'auto' : 'none';
      if (vis) l.el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
      if (vis && l.g) {   // leader line from the label down to the ground point under it
        const g = l.g.clone().project(this.camera);
        const dx = (g.x - p.x) / 2 * w, dy = (p.y - g.y) / 2 * h;
        l.el.style.setProperty('--stem', Math.max(0, Math.hypot(dx, dy)) + 'px');
        l.el.style.setProperty('--stem-ang', Math.atan2(-dx, dy) + 'rad');
      }
    }
    this.dispatchEvent(new CustomEvent('frame', { detail: { heading: this.heading } }));
  }

  // projected screen rect of an apartment in a given view (frame 0), used to choose the best view
  visibility(code, view) {
    const m = this.meshes.get(code);
    if (!m) return 0;
    const cam = new THREE.PerspectiveCamera(40, this.cams.aspect, 0.5, 20000);
    const c = this.cameraAt(this.VIEWS[view].clip, 0);
    cam.position.set(...c.pos); cam.lookAt(...c.target);
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(this.cams.sensorWidth / this.cams.aspect / 2 / c.focal));
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const p = m.center.clone().project(cam);
    if (p.z > 1 || Math.abs(p.x) > 0.85 || Math.abs(p.y) > 0.85) return 0;
    const box = new THREE.Box3().setFromBufferAttribute(m.fill.geometry.attributes.position);
    const size = box.getSize(new THREE.Vector3()).length();
    return size / cam.position.distanceTo(m.center);
  }

  // ---------- pointer ----------
  bindPointer() {
    const ndc = new THREE.Vector2();
    const pick = (e) => {
      if (!this.view || this.busy || this.overlayAlpha < 0.5) return null;
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const fills = [...this.meshes.values()].filter((m) => m.fill.visible).map((m) => m.fill);
      const hit = this.raycaster.intersectObjects(fills, false)[0];
      return hit ? hit.object.userData.code : null;
    };
    window.addEventListener('pointermove', (e) => {
      if (e.target !== this.canvas && !e.target.closest?.('#frame')) return;
      const code = pick(e);
      this.dispatchEvent(new CustomEvent('hover', { detail: { code, x: e.clientX, y: e.clientY } }));
    });
    this.canvas.addEventListener('click', (e) => {
      const code = pick(e);
      if (code) this.dispatchEvent(new CustomEvent('select', { detail: { code } }));
    });
  }
}
