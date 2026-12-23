// Mobile UI controller: bottom sheets with three snap points, bottom navigation, quick filter chips,
// immersive mode. Active only while <html> has the "is-mobile" class (set in index.html), so the desktop
// layout and behaviour are untouched. It never talks to the 3D stage: the viewer logic stays in stage.js.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const root = document.documentElement;
const isMobile = () => root.classList.contains('is-mobile');
const isLandscape = () => root.classList.contains('is-landscape');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// screen -> sheet element and the element that scrolls inside it
const SHEETS = {
  appartamenti: { sel: '#apartments', scroll: '.apt-panel', snap: 'mid' },
  dettaglio: { sel: '#detail', scroll: '#d-body', snap: 'mid' },
  servizi: { sel: '#services', scroll: '#services-list', snap: 'mid' },
  posizione: { sel: '#location', scroll: '#places-list', snap: 'collapsed' },
};
const ORDER = ['collapsed', 'mid', 'full'];

export function initMobile({ stage, state, buildings, BLD, navLabels = {}, hasServices, hasPlaces, placesCount = 0 }) {
  const nav = $('#m-nav');
  if (!hasServices) $('[data-mnav=servizi]', nav)?.remove();
  if (!hasPlaces) $('[data-mnav=posizione]', nav)?.remove();
  if (navLabels.posizione) $('[data-mnav=posizione] span', nav).textContent = navLabels.posizione;
  if (navLabels.servizi) $('[data-mnav=servizi] span', nav).textContent = navLabels.servizi;

  // drag handle on top of every sheet (hidden on desktop by CSS)
  for (const cfg of Object.values(SHEETS)) {
    const el = $(cfg.sel);
    cfg.el = el;
    cfg.scrollEl = $(cfg.scroll, el);
    el.classList.add('m-sheet');
    el.insertAdjacentHTML('afterbegin', '<div class="sheet-grip m-only" role="button" tabindex="0" aria-label="Espandi o riduci il pannello"><span></span></div>');
    bindSheet(cfg);
  }

  // collapsed location sheet: say what is inside
  if (placesCount) $('#location .side-head').insertAdjacentHTML('beforeend', `<small class="m-only m-sub">${placesCount} luoghi nei dintorni · scorri per l'elenco</small>`);

  // quick chips (apartments): they drive the original filter controls, so state and desktop UI stay in step
  const quick = $('#m-quick');
  quick.innerHTML = `<button data-q="available">Disponibili</button>` +
    buildings.map((b) => `<button data-q="b:${b.id}">${BLD} ${b.id}</button>`).join('') +
    `<button data-q="favs">♡ Preferiti</button>`;
  quick.addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    const q = b.dataset.q;
    if (q === 'available') $('#f-available').click();
    else if (q === 'favs') $('#f-favs').click();
    else {
      const sel = $('#f-building'), id = q.slice(2);
      sel.value = state.building === id ? '' : id;
      sel.dispatchEvent(new Event('change'));
    }
  });

  let screen = null, cur = null;   // cur = active sheet config
  const remembered = {};

  // ---------------------------------------------------------------- geometry
  function metrics(cfg) {
    const H = window.innerHeight;
    const top = ($('#topbar').getBoundingClientRect().bottom || 60) + 10;
    const land = isLandscape();
    const bottom = land ? 8 : nav.offsetHeight;
    const avail = Math.max(160, H - top - bottom - (land ? 8 : 0));
    // collapsed: the sheet shows only its header (grip + title, or up to [data-peek-end])
    const el = cfg.el, r0 = el.getBoundingClientRect();
    const end = $('[data-peek-end]', el) || $('.m-sheet-title', el) || $('.side-head', el);
    const peek = Math.ceil(end.getBoundingClientRect().bottom - r0.top + (end.matches('.side-head') ? 4 : end.matches('.m-sheet-title') ? 6 : 12));
    const collapsed = Math.min(Math.max(peek, 64), avail * 0.5);
    // short content (e.g. two services) never leaves an empty sheet: mid/full stop where the content ends
    const sc = cfg.scrollEl;
    const need = sc ? Math.ceil(sc.getBoundingClientRect().top - r0.top + contentHeight(sc) + 2) : Infinity;
    // portrait targets, navigation bar included: mid about 40% of the screen, full about 80%
    const full = Math.round(Math.max(collapsed, Math.min(land ? avail : Math.min(avail, H * 0.8 - bottom), need)));
    const mid = Math.round(Math.min(Math.max(land ? avail * 0.5 : H * 0.4 - bottom, collapsed + 110), full));
    return { collapsed, mid, full };
  }

  // height of what is inside a scroll area (not its box, which follows the sheet)
  function contentHeight(sc) {
    const top = sc.getBoundingClientRect().top;
    let bottom = 0;
    for (const k of sc.children) { const r = k.getBoundingClientRect(); if (r.height) bottom = Math.max(bottom, r.bottom); }
    return bottom ? bottom - top + sc.scrollTop + parseFloat(getComputedStyle(sc).paddingBottom) : 0;
  }

  function apply(cfg, h, animate) {
    const el = cfg.el;
    el.classList.toggle('m-anim', !!animate && !reduceMotion.matches);
    el.style.setProperty('--sheet-h', h + 'px');
    if (cur !== cfg) return;
    const land = isLandscape();
    root.style.setProperty('--sheet-vis', (land ? 0 : h) + 'px');
    // keep the building centred in the part of the screen the sheet leaves free (CSS transform of #stage only;
    // the overlay moves with the video, picking uses the canvas rect, so the viewer is unaffected)
    let shift = 0;
    if (!land && cfg.m) {
      const top = $('#topbar').getBoundingClientRect().bottom || 56;
      shift = Math.max(0, Math.round((nav.offsetHeight + Math.min(h, cfg.m.mid) - top) / 2));
    }
    root.style.setProperty('--stage-shift', shift + 'px');
    view = { shift, top: $('#topbar').getBoundingClientRect().bottom || 56, bottom: nav.offsetHeight + Math.min(h, cfg.m ? cfg.m.mid : h) };
  }
  let view = { shift: 0, top: 56, bottom: 58 };   // free area left by the bars and the sheet (for the focus pan)

  function setSnap(cfg, name, animate = true) {
    const m = metrics(cfg);
    cfg.m = m; cfg.snapName = name;
    cfg.el.style.setProperty('--sheet-max', m.full + 'px');
    cfg.el.dataset.snap = name;
    root.dataset.sheet = name;
    remembered[screen] = name;
    apply(cfg, m[name], animate);
    if (name !== 'full' && cfg.scrollEl) cfg.scrollEl.scrollTop = 0;
  }
  const relayout = (animate = false) => { if (cur && isMobile() && cur.snapName) setSnap(cur, cur.snapName, animate); };

  // ---------------------------------------------------------------- gestures
  function nearest(cfg, h, v) {
    // v: px/ms, positive = growing. A flick goes to the next snap point past the release position
    const m = cfg.m;
    if (Math.abs(v) > 0.45) {
      return v > 0 ? (ORDER.find((s) => m[s] > h + 4) || 'full') : ([...ORDER].reverse().find((s) => m[s] < h - 4) || 'collapsed');
    }
    return ORDER.reduce((a, b) => (Math.abs(m[b] - h) < Math.abs(m[a] - h) ? b : a));
  }
  function clampH(cfg, h) {
    const { collapsed, full } = cfg.m;
    if (h > full) return full + (h - full) * 0.25;            // rubber band
    if (h < collapsed) return collapsed - (collapsed - h) * 0.35;
    return h;
  }

  function bindSheet(cfg) {
    const el = cfg.el;
    let drag = null, suppressClick = 0;
    const start = (y) => ({ y, h: cfg.m ? cfg.m[cfg.snapName] : 0, t: performance.now(), lastY: y, lastT: performance.now(), v: 0, moved: false });
    const move = (y) => {
      const now = performance.now();
      drag.v = (drag.lastY - y) / Math.max(1, now - drag.lastT) * 0.6 + drag.v * 0.4;
      drag.lastY = y; drag.lastT = now;
      if (!drag.moved && Math.abs(y - drag.y) > 6) drag.moved = true;
      if (drag.moved) { root.classList.add('m-dragging'); apply(cfg, clampH(cfg, drag.h - (y - drag.y)), false); }
    };
    const end = () => {
      const h = drag.h - (drag.lastY - drag.y);
      if (drag.moved) { suppressClick = performance.now(); setSnap(cfg, nearest(cfg, h, drag.v)); }
      root.classList.remove('m-dragging');
      drag = null;
    };

    // header zone (grip + title): pointer events, touch-action none in CSS
    const head = (e) => e.target.closest('.sheet-grip, .side-head');
    el.addEventListener('pointerdown', (e) => {
      if (!isMobile() || !head(e) || e.button > 0) return;
      if (e.target.closest('input, select, .m-quick')) return;
      drag = start(e.clientY); drag.pointer = e.pointerId;
    });
    window.addEventListener('pointermove', (e) => { if (drag && drag.pointer === e.pointerId) move(e.clientY); });
    window.addEventListener('pointerup', (e) => {
      if (!drag || drag.pointer !== e.pointerId) return;
      const tapGrip = !drag.moved && e.target.closest?.('.sheet-grip');
      end();
      if (tapGrip) setSnap(cfg, cfg.snapName === 'collapsed' ? 'mid' : 'collapsed');
    });
    window.addEventListener('pointercancel', () => { if (drag?.pointer != null) end(); });
    // a drag that ends on a button must not click it
    el.addEventListener('click', (e) => { if (performance.now() - suppressClick < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
    $('.sheet-grip', el).addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSnap(cfg, cfg.snapName === 'full' ? 'collapsed' : ORDER[ORDER.indexOf(cfg.snapName) + 1]); }
    });

    // content zone: touch events, so that the list scrolls natively when the sheet is fully open and
    // otherwise the swipe resizes the sheet (Apple Maps style). Never reaches the 3D canvas underneath.
    const sc = cfg.scrollEl;
    if (!sc) return;
    let t = null;
    sc.addEventListener('touchstart', (e) => {
      if (!isMobile() || e.touches.length !== 1 || drag) return;
      const p = e.touches[0];
      t = { x: p.clientX, y: p.clientY, mode: null };
    }, { passive: true });
    sc.addEventListener('touchmove', (e) => {
      if (!t) return;
      const p = e.touches[0], dx = p.clientX - t.x, dy = p.clientY - t.y;
      if (!t.mode) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        const horizontal = Math.abs(dx) > Math.abs(dy);
        const full = cfg.snapName === 'full';
        // landscape sheets are short: scroll inside them at every snap
        if (horizontal || isLandscape() && cfg.snapName !== 'collapsed') t.mode = 'scroll';
        else if (!full || (dy > 0 && sc.scrollTop <= 0)) { t.mode = 'sheet'; drag = start(t.y); }
        else t.mode = 'scroll';
      }
      if (t.mode === 'sheet') { e.preventDefault(); move(p.clientY); }
    }, { passive: false });
    const tend = () => { if (t?.mode === 'sheet' && drag) end(); t = null; };
    sc.addEventListener('touchend', tend);
    sc.addEventListener('touchcancel', tend);
  }

  // ---------------------------------------------------------------- screens
  function onScreen(name) {
    screen = name;
    $$('[data-mnav]').forEach((a) => a.classList.toggle('on', a.dataset.mnav === (name === 'dettaglio' ? 'appartamenti' : name)));
    if (!isMobile()) return;
    const next = SHEETS[name] || null;
    if (cur && cur !== next) { cur.el.classList.remove('m-anim'); delete cur.el.dataset.snap; }
    cur = next;
    if (!cur) {
      root.style.setProperty('--sheet-vis', '0px'); root.style.setProperty('--stage-shift', '0px'); delete root.dataset.sheet;
      view = { shift: 0, top: 56, bottom: nav.offsetHeight };
      return;
    }
    // entrance: slide up from below the navigation bar
    const cfg = cur;
    cfg.el.classList.remove('m-anim');
    cfg.el.style.setProperty('--sheet-h', '0px');
    requestAnimationFrame(() => {
      if (cur !== cfg) return;
      // landscape leaves little room around the building: lists open collapsed, the detail at mid
      const snap = name === 'dettaglio' ? 'mid' : (remembered[name] || (isLandscape() ? 'collapsed' : cfg.snap));
      if (name === 'dettaglio' && cfg.scrollEl) cfg.scrollEl.scrollTop = 0;
      setSnap(cfg, snap, true);
    });
  }

  function refresh(list) {
    const n = (sel, v) => { const el = $(sel); if (el) el.textContent = v; };
    n('#m-count', list.length);
    n('#m-avail', list.filter((a) => a.status === 'Available').length);
    n('#m-res', list.length);
    const fc = $('#filter-count').textContent, cc = $('#compare-count').textContent;
    const fb = $('#m-filter-count'), cb = $('#m-compare-count');
    fb.textContent = fc; fb.hidden = fc === '0';
    cb.textContent = cc; cb.hidden = cc === '0';
    $$('#m-quick [data-q]').forEach((b) => {
      const q = b.dataset.q;
      b.classList.toggle('on', q === 'available' ? state.onlyAvailable : q === 'favs' ? state.onlyFavs : state.building === q.slice(2));
    });
    // fewer results: the sheet may now be taller than its content
    if (cur === SHEETS.appartamenti && isMobile()) requestAnimationFrame(() => relayout(true));
  }

  // returns true when the action was handled here (mobile only)
  function action(a) {
    if (!isMobile()) return false;
    if (a === 'immersive') { document.body.classList.toggle('m-immersive'); return true; }
    if (a === 'm-filters') {
      const f = $('.filters'), open = !f.classList.contains('open');
      f.classList.toggle('open', open);
      $('[data-action=m-filters]').classList.toggle('on', open);
      if (cur) { setSnap(cur, open ? 'full' : 'mid'); cur.scrollEl.scrollTop = 0; }
      return true;
    }
    if (a === 'm-filters-done') {
      $('.filters').classList.remove('open');
      $('[data-action=m-filters]').classList.remove('on');
      if (cur) { cur.scrollEl.scrollTop = 0; setSnap(cur, 'mid'); }
      return true;
    }
    if (a === 'toggle-filters' || a === 'collapse') {   // desktop controls hidden on mobile; keep them sane anyway
      if (cur) setSnap(cur, 'collapsed');
      return true;
    }
    return false;
  }

  // the content of the active sheet changed (detail rendered): its header height may differ
  function contentChanged() { if (cur && isMobile() && cur.snapName) requestAnimationFrame(() => relayout(true)); }

  // tapping the active tab toggles its sheet instead of reloading the page
  nav.addEventListener('click', (e) => {
    const a = e.target.closest('[data-mnav]');
    if (!a || !cur || a.dataset.mnav !== screen) return;
    e.preventDefault();
    setSnap(cur, cur.snapName === 'collapsed' ? 'mid' : 'collapsed');
  });

  // tapping the building while a sheet covers most of the screen gives the view back
  $('#gl').addEventListener('click', () => {
    if (isMobile() && cur && cur.snapName === 'full') setSnap(cur, 'mid');
  });

  // ---------------------------------------------------------------- focus pan
  // In portrait the 16:9 video is cropped to about a quarter of its width and the sheet covers the lower part,
  // so the subject can fall outside the free area. The frame slides (CSS transform of #frame, never past the
  // video's own edges, any gap at the bottom stays under the sheet) to keep the subject centred in the free area:
  // the selected unit on the detail screen, the units in view on the apartments screen. Elsewhere it eases back.
  // Read-only use of the stage: camera, boxes and picking are unchanged (picking reads the canvas rect).
  const centres = new Map();
  function focusPoint() {
    if (screen === 'dettaglio') return stage.meshes.get(stage.selected)?.center || null;
    if (screen !== 'appartamenti' || !stage.VIEWS[stage.view]?.overlay) return null;
    const g = stage.VIEWS[stage.view].group || '*';   // building view: that building's units, otherwise all of them
    if (!centres.has(g)) {
      const ms = [...stage.meshes.values()].filter((m) => g === '*' || m.apt.building === g);
      if (!ms.length) return null;
      const c = ms[0].center.clone().multiplyScalar(0);
      ms.forEach((m) => c.add(m.center));
      centres.set(g, c.divideScalar(ms.length));
    }
    return centres.get(g);
  }
  let pan = 0, panSet = null, panY = 0, panYSet = null;
  stage.addEventListener('frame', () => {
    let target = 0, targetY = 0;
    const f = isMobile() && !isLandscape() ? focusPoint() : null;
    // immersive mode: no bars, no sheet, the whole screen is free
    const fv = document.body.classList.contains('m-immersive') ? { shift: 0, top: 0, bottom: 0 } : view;
    if (f) {
      target = pan; targetY = panY;   // hold while the camera flies (busy) or the subject is behind the camera
      if (!stage.busy && stage.size) {
        const p = f.clone().project(stage.camera);
        if (p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1) {
          const { w, h, x, y } = stage.size, W = window.innerWidth, H = window.innerHeight;
          // overview with all buildings: the original centred crop already frames the three labels best
          const panX = screen === 'dettaglio' || !!stage.VIEWS[stage.view]?.group;
          target = panX ? Math.min(-x, Math.max(W - w - x, W / 2 - (x + (p.x + 1) / 2 * w))) : 0;
          // vertical: total offset T = panY - shift; no gap may open at the top, the gap at the bottom stays under the sheet
          const vc = (fv.top + H - fv.bottom) / 2, uy = y + (1 - p.y) / 2 * h;
          const T = Math.min(-y, Math.max(H - h - y - fv.bottom, vc - uy));
          targetY = T + fv.shift;
        } else { target = 0; targetY = 0; }
      }
    }
    const k = reduceMotion.matches ? 1 : 0.1;
    pan += (target - pan) * k; if (Math.abs(target - pan) < 0.5) pan = target;
    panY += (targetY - panY) * k; if (Math.abs(targetY - panY) < 0.5) panY = targetY;
    const v = Math.round(pan), vy = Math.round(panY);
    if (v !== panSet) { panSet = v; root.style.setProperty('--stage-pan', v + 'px'); }
    if (vy !== panYSet) { panYSet = vy; root.style.setProperty('--stage-pan-y', vy + 'px'); }
  });

  let rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => {
    if (!isMobile()) {   // back to desktop (window resized): drop every mobile state
      document.body.classList.remove('m-immersive');
      root.classList.remove('m-dragging');
      root.style.removeProperty('--sheet-vis'); root.style.removeProperty('--stage-shift'); delete root.dataset.sheet;
      return;
    }
    if (!cur && SHEETS[screen]) onScreen(screen); else relayout();
  }, 120); };
  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  return { onScreen, refresh, action, contentChanged, isMobile };
}
