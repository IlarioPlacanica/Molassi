import { Stage } from './stage.js';
import { initMobile } from './mobile.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const eur = (v) => (v == null ? 'Prezzo su richiesta' : '€ ' + Math.round(v).toLocaleString('it-IT'));
const STATUS = { Available: 'Disponibile', Reserved: 'Riservato', Sold: 'Venduto' };
const floorName = (f) => (f === 0 ? 'Piano terra' : `Piano ${f}`);
const [cameras, site] = await Promise.all([
  fetch('data/cameras.json').then((r) => r.json()),
  fetch('data/site.json').then((r) => r.json()),
]);
const APTS = site.apartments;
const P = site.project;
const VIEWS = P.views;
const HUB = P.hub;
// thumbnails: the normal views, or on the location page the location framings (views[].location)
const LOC_VIEWS = Object.keys(VIEWS).filter((k) => VIEWS[k].location);
const LOC_START = VIEWS[P.pages?.location?.view] ? P.pages.location.view : (LOC_VIEWS[0] || HUB);
function renderStrip() {
  const loc = state.screen === 'posizione' && LOC_VIEWS.length;
  const keys = loc ? LOC_VIEWS : Object.keys(VIEWS).filter((k) => !VIEWS[k].group && VIEWS[k].menu !== false && !VIEWS[k].location);
  $('#views-strip').innerHTML = keys.map((k) =>
    `<button class="view-btn" data-go="${k}"><img src="media/${VIEWS[k].src}_thumb.jpg" alt=""><span>${VIEWS[k].label}</span></button>`).join('');
  $('.views-title').textContent = loc ? 'Zone' : 'Viste';
}
const INTERIOR = Object.keys(VIEWS).find((k) => VIEWS[k].interior);
const SERVICES = P.pages?.services?.items || [];
const SERVICES_VIEW = P.pages?.services?.view || HUB;
const BLD = P.buildingLabel || 'Edificio';
// views framed on one building (config views[].group): reached by clicking the building label, not listed in the carousel
const GROUP_VIEWS = {};
for (const [k, v] of Object.entries(VIEWS)) if (v.group) (GROUP_VIEWS[v.group] ||= []).push(k);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(P.storageKey + ':' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(P.storageKey + ':' + k, JSON.stringify(v)),
};

// project texts (index.html only holds neutral placeholders)
const setText = (sel, t) => { const el = $(sel); if (el && t) el.textContent = t; };
document.title = P.title || P.name;
document.querySelector('meta[name=description]')?.setAttribute('content', P.description || '');
setText('.logo-mark', P.logoLetter || P.name[0]); setText('.logo-text', P.name.toUpperCase());
$('.logo').setAttribute('aria-label', P.name + ' home');
setText('#hero .eyebrow', P.eyebrow); setText('#hero h1', P.name); setText('#hero .lead', P.tagline);
setText('[data-nav=appartamenti]', P.pages?.apartments?.label); setText('#apartments h2', P.pages?.apartments?.title);
setText('[data-nav=servizi]', P.pages?.services?.label); setText('#services h2', P.pages?.services?.label);
setText('[data-nav=posizione]', P.pages?.location?.label); setText('#location h2', P.pages?.location?.label);
if (!SERVICES.length) $('[data-nav=servizi]').remove();
if (!site.places.length) $('[data-nav=posizione]').remove();
if (P.accent) document.documentElement.style.setProperty('--accent', P.accent);
const byCode = new Map(APTS.map((a) => [a.code, a]));
let mobile = null;   // mobile UI controller (src/mobile.js), created once the page is built

const stage = new Stage({
  frame: $('#frame'), videosEl: $('#videos'), canvas: $('#gl'), labelsEl: $('#labels'),
  cameras, apartments: APTS, project: P, // VITE_VIDEO=mobile: every device gets the light 960x540 videos (e.g. a size-limited preview build)
  mobile: import.meta.env.VITE_VIDEO === 'mobile' || window.matchMedia('(max-width: 760px)').matches,
});

if (import.meta.env.DEV) window.__stage = stage;   // debugging from the browser console
fetch('data/occluders.json').then((r) => (r.ok ? r.json() : null)).then((o) => o && stage.setOccluders(o.positions, o.actors)).catch(() => {});

// ------------------------------------------------------------------ state
const state = {
  screen: 'home', q: '', building: '', floor: '', bedrooms: new Set(), onlyAvailable: false, onlyFavs: false,
  price: null, surface: null, favs: new Set(store.get('favs', [])), compare: new Set(store.get('compare', [])),
};
const prices = APTS.map((a) => a.price).filter(Boolean);
const surfaces = APTS.map((a) => a.surface).filter(Boolean);
const PRICE = [Math.floor(Math.min(...prices) / 1000) * 1000, Math.ceil(Math.max(...prices) / 1000) * 1000];
const SURF = [Math.floor(Math.min(...surfaces)), Math.ceil(Math.max(...surfaces))];
state.price = [...PRICE]; state.surface = [...SURF];

function filtered() {
  const q = state.q.trim().toUpperCase();
  return APTS.filter((a) =>
    (!q || a.code.includes(q)) &&
    (!state.building || a.building === state.building) &&
    (state.floor === '' || a.floor === +state.floor) &&
    (!state.bedrooms.size || state.bedrooms.has(Math.min(a.bedrooms, 3))) &&
    (!state.onlyAvailable || a.status === 'Available') &&
    (!state.onlyFavs || state.favs.has(a.code)) &&
    // a slider left at its full range filters nothing (prices from the live sheet may fall outside the initial range)
    (fullRange(state.price, PRICE) || (a.price != null && a.price >= state.price[0] && a.price <= state.price[1])) &&
    (fullRange(state.surface, SURF) || (a.surface >= state.surface[0] && a.surface <= state.surface[1])));
}
function fullRange(v, r) { return v[0] === r[0] && v[1] === r[1]; }
function activeFilters() {
  return [state.q, state.building, state.floor !== '' ? 1 : '', state.bedrooms.size, state.onlyAvailable, state.onlyFavs,
    state.price[0] !== PRICE[0] || state.price[1] !== PRICE[1], state.surface[0] !== SURF[0] || state.surface[1] !== SURF[1]].filter(Boolean).length;
}

// ------------------------------------------------------------------ filters UI
for (const b of [...new Set(APTS.map((a) => a.building))]) $('#f-building').insertAdjacentHTML('beforeend', `<option value="${b}">${BLD} ${b}</option>`);
for (const f of [...new Set(APTS.map((a) => a.floor))].sort()) $('#f-floor').insertAdjacentHTML('beforeend', `<option value="${f}">${floorName(f)}</option>`);

function rangeInput(el, [min, max], step, fmt, onChange) {
  el.innerHTML = `<div class="rtrack"><input type="range" min="${min}" max="${max}" step="${step}" value="${min}"><input type="range" min="${min}" max="${max}" step="${step}" value="${max}"></div><div class="rvals"><span></span><span></span></div>`;
  const [a, b] = $$('input', el), [la, lb] = $$('.rvals span', el);
  const upd = (src) => {
    let x = +a.value, y = +b.value;
    if (x > y) { if (src === a) a.value = x = y; else b.value = y = x; }
    la.textContent = fmt(x); lb.textContent = fmt(y);
    onChange([x, y]);
  };
  a.oninput = () => upd(a); b.oninput = () => upd(b);
  el.reset = () => { a.value = min; b.value = max; upd(); };
  upd();
}
rangeInput($('#f-price'), PRICE, 1000, (v) => eur(v), (v) => { state.price = v; refresh(); });
rangeInput($('#f-surface'), SURF, 1, (v) => v + ' m²', (v) => { state.surface = v; refresh(); });

$('#f-search').oninput = (e) => { state.q = e.target.value; refresh(); };
$('#f-building').onchange = (e) => { state.building = e.target.value; refresh(); };
$('#f-floor').onchange = (e) => { state.floor = e.target.value; refresh(); };
$$('#f-bedrooms button').forEach((b) => b.onclick = () => {
  const v = +b.dataset.v; state.bedrooms.has(v) ? state.bedrooms.delete(v) : state.bedrooms.add(v);
  b.classList.toggle('on'); refresh();
});
$('#f-available').onclick = (e) => { state.onlyAvailable = !state.onlyAvailable; e.currentTarget.classList.toggle('on'); refresh(); };
$('#f-favs').onclick = (e) => { state.onlyFavs = !state.onlyFavs; e.currentTarget.classList.toggle('on'); refresh(); };

function clearFilters() {
  Object.assign(state, { q: '', building: '', floor: '', onlyAvailable: false, onlyFavs: false });
  state.bedrooms.clear();
  $('#f-search').value = ''; $('#f-building').value = ''; $('#f-floor').value = '';
  $$('.filters-body .on').forEach((x) => x.classList.remove('on'));
  $('#f-price').reset(); $('#f-surface').reset();
  refresh();
}

// ------------------------------------------------------------------ list
function card(a) {
  const fav = state.favs.has(a.code), cmp = state.compare.has(a.code);
  return `<article class="apt ${a.status}" data-code="${a.code}">
    <div class="apt-top"><span class="status s-${a.status}">${STATUS[a.status]}</span>
      <span class="apt-actions"><button class="icon-btn ${fav ? 'on' : ''}" data-fav="${a.code}" title="Preferito">${fav ? '♥' : '♡'}</button>
      <button class="icon-btn ${cmp ? 'on' : ''}" data-cmp="${a.code}" title="Confronta">⇄</button></span></div>
    <h3>Appartamento ${a.code}</h3>
    <dl><div><dt>Superficie</dt><dd>${a.surface ?? '–'} m²</dd></div><div><dt>Piano</dt><dd>${a.floor === 0 ? 'T' : a.floor}</dd></div>
    <div><dt>Camere</dt><dd>${a.bedrooms}</dd></div><div><dt>Bagni</dt><dd>${a.bathrooms}</dd></div></dl>
    <div class="apt-price"><span>${BLD} ${a.building}</span><strong>${a.status === 'Sold' ? '—' : eur(a.price)}</strong></div>
    <p class="m-only m-facts">${mFacts(a)}</p>
  </article>`;
}
// one-line summary used by the mobile cards (hidden on desktop)
function plural(n, one, many) { return `${n ?? '–'} ${n === 1 ? one : many}`; }   // hoisted: refresh() runs during setup
function mFacts(a) {
  return [`${a.surface ?? '–'} m²`, a.floor === 0 ? 'Piano terra' : `Piano ${a.floor}`, plural(a.bedrooms, 'camera', 'camere')].join(' · ');
}
function refresh() {
  const list = filtered();
  $('#count').textContent = list.length;
  $('#fab-count').textContent = list.length;
  $('#filter-count').textContent = activeFilters();
  $('#list').innerHTML = list.map(card).join('') || '<p class="empty">Nessun appartamento corrisponde ai filtri.</p>';
  $('#compare-count').textContent = state.compare.size;
  // every box stays active on the apartments screen; filters only dim the units that do not match
  if (state.screen === 'appartamenti') { stage.setVisibleSet(null); stage.setDimSet(activeFilters() ? list.map((a) => a.code) : null); }
  updateBuildingLabels();
  mobile?.refresh(list);
}
$('#list').addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]'), cmp = e.target.closest('[data-cmp]');
  if (fav) return toggleFav(fav.dataset.fav);
  if (cmp) return toggleCompare(cmp.dataset.cmp);
  const c = e.target.closest('.apt'); if (c) location.hash = '#/appartamenti/' + c.dataset.code;
});
$('#list').addEventListener('pointerover', (e) => { const c = e.target.closest('.apt'); stage.setHovered(c ? c.dataset.code : null); });
$('#list').addEventListener('pointerleave', () => stage.setHovered(null));

function toggleFav(code) {
  state.favs.has(code) ? state.favs.delete(code) : state.favs.add(code);
  store.set('favs', [...state.favs]); refresh(); if (state.screen === 'dettaglio') renderDetail(code);
}
function toggleCompare(code) {
  if (state.compare.has(code)) state.compare.delete(code);
  else if (state.compare.size >= 3) return toast('Puoi confrontare al massimo 3 appartamenti');
  else state.compare.add(code);
  store.set('compare', [...state.compare]); refresh(); if (state.screen === 'dettaglio') renderDetail(code);
}

// ------------------------------------------------------------------ detail
function bestView(code) {
  // already visible where the user is (e.g. they clicked its box): keep that view instead of flying elsewhere
  const cur = stage.view, cv = VIEWS[cur];
  if (cv && !cv.interior && P.detailViews.includes(cur) && (!cv.units || cv.units.includes(code)) && stage.visibility(code, cur) > 0.05) return cur;
  let best = HUB, score = 0;
  for (const v of P.detailViews) {
    if (VIEWS[v]?.units && !VIEWS[v].units.includes(code)) continue;   // that camera cannot see this unit
    const s = stage.visibility(code, v) * (v === HUB ? 0.6 : 1) * (VIEWS[v]?.group ? 1.3 : 1);
    if (s > score) { score = s; best = v; }
  }
  return best;
}
// ------------------------------------------------------------------ floor plans
// Default: images from scripts/build_plans.py (P.plans[code]). The Google Sheet column P.planColumn overrides them live:
// a code (B44 -> that apartment's plans), a file in public/plans, an image URL (Google Drive share links work),
// several separated by ";" , or "-" for no plan.
const PLANS = P.plans || {};
const planOverride = new Map();
const driveImg = (u) => { const m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/); return m ? `https://lh3.googleusercontent.com/d/${m[1]}=w2400` : u; };
function plansOf(code) {
  const raw = planOverride.get(code);
  if (raw == null) return PLANS[code] || [];
  if (raw === '-') return [];
  return raw.split(/[;\n|]+/).map((t) => t.trim()).filter(Boolean)
    .flatMap((t) => /^https?:/i.test(t) ? [driveImg(t)] : PLANS[t.toUpperCase()] || ['plans/' + t]);
}
function openPlans(code) {
  const list = plansOf(code);
  if (!list.length) return;
  let i = 0;
  const show = () => {
    $('#modal-body').innerHTML = `<h3>Pianta ${code}</h3>
      <div class="plan-view"><div class="plan-scroll"><img src="${list[i]}" alt="Pianta appartamento ${code}${list.length > 1 ? ' ' + (i + 1) : ''}" data-plan-zoom></div>
        ${list.length > 1 ? `<button class="icon-btn plan-prev" data-plan-step="-1" aria-label="Precedente">‹</button>
        <button class="icon-btn plan-next" data-plan-step="1" aria-label="Successiva">›</button>` : ''}</div>
      <div class="plan-foot"><span class="muted">${list.length > 1 ? `Tavola ${i + 1} di ${list.length}` : ''}</span>
        <a class="btn btn-ghost" href="${list[i]}" target="_blank" rel="noopener">Apri a schermo intero</a></div>`;
    $$('[data-plan-step]').forEach((b) => b.onclick = () => { i = (i + +b.dataset.planStep + list.length) % list.length; show(); });
    $('[data-plan-zoom]').onclick = (e) => e.currentTarget.closest('.plan-view').classList.toggle('zoom');
  };
  $('#modal').classList.add('modal-plan');
  show(); $('#modal').hidden = false;
}

function renderDetail(code) {
  const a = byCode.get(code);
  if (!a) { location.hash = '#/appartamenti'; return; }
  $('#d-title').textContent = 'Appartamento ' + a.code;
  const ppm = a.price && a.surface ? Math.round(a.price / a.surface) : null;
  const hasPlan = plansOf(a.code).length > 0;
  $('#d-body').innerHTML = `
    <div class="d-head"><span class="status s-${a.status}">${STATUS[a.status]}</span>
      <span class="apt-actions"><button class="icon-btn ${state.favs.has(code) ? 'on' : ''}" data-dfav>${state.favs.has(code) ? '♥' : '♡'}</button>
      <button class="icon-btn ${state.compare.has(code) ? 'on' : ''}" data-dcmp>⇄</button></span></div>
    <div class="m-only d-summary">
      <div class="ds-price" data-peek-end><strong>${a.status === 'Sold' ? 'Venduto' : eur(a.price)}</strong>${ppm && a.status !== 'Sold' ? `<small>${eur(ppm)}/m²</small>` : ''}</div>
      <div class="ds-facts"><span><b>${a.surface ?? '–'}</b> m²</span><span>${plural(a.bedrooms, 'camera', 'camere')}</span><span>${plural(a.bathrooms, 'bagno', 'bagni')}</span><span>${floorName(a.floor)}</span><span>${BLD} ${a.building}</span></div>
      <div class="ds-actions">
        <button class="btn btn-light" data-action="contact" data-apt="${a.code}">Richiedi informazioni</button>
        ${hasPlan ? `<button class="btn btn-ghost" data-action="plans" data-apt="${a.code}">Pianta</button>` : ''}
        ${INTERIOR ? `<button class="btn btn-ghost ds-wide" data-go="${INTERIOR}">Interni</button>` : ''}
      </div>
    </div>
    <table class="d-table">
      <tr><th>${BLD}</th><td>${a.building}</td></tr>
      <tr><th>Piano</th><td>${floorName(a.floor)}</td></tr>
      <tr><th>Superficie</th><td>${a.surface ?? '–'} m²</td></tr>
      <tr><th>Camere</th><td>${a.bedrooms}</td></tr>
      <tr><th>Bagni</th><td>${a.bathrooms}</td></tr>
      ${ppm && a.status !== 'Sold' ? `<tr><th>Prezzo al m²</th><td>${eur(ppm)}</td></tr>` : ''}
    </table>
    <div class="d-price"><span>Prezzo</span><strong>${a.status === 'Sold' ? 'Venduto' : eur(a.price)}</strong></div>
    ${a.boxes.length ? '' : '<p class="note">Questo appartamento non è ancora evidenziato nel modello 3D.</p>'}
    <div class="d-actions">
      ${INTERIOR ? `<button class="btn btn-ghost" data-go="${INTERIOR}">Vedi gli interni</button>` : ''}
      <button class="btn btn-light" data-action="contact" data-apt="${a.code}">Richiedi informazioni</button>
      ${hasPlan ? `<button class="btn btn-ghost" data-action="plans" data-apt="${a.code}">Vedi piante</button>` : ''}
    </div>`;
  $('[data-dfav]').onclick = () => toggleFav(code);
  $('[data-dcmp]').onclick = () => toggleCompare(code);
  mobile?.contentChanged();
}

// ------------------------------------------------------------------ services & places
$('#services-list').innerHTML = SERVICES.map((s) => `<button class="service" data-go="${s.view}">
  <img src="media/${VIEWS[s.view].src}_thumb.jpg" alt=""><span><strong>${s.title}</strong><small>${s.text}</small></span></button>`).join('');
const cats = [...new Set(site.places.map((p) => p.category))];
$('#places-list').innerHTML = cats.map((c) => `<h4>${c}</h4>` + site.places.filter((p) => p.category === c).map((p) =>
  `<div class="place"><span>${p.name}${p.info ? `<small>${p.info}</small>` : ''}</span><em>${p.distance < 1000 ? p.distance + ' m' : (p.distance / 1000).toFixed(1).replace('.', ',') + ' km'}</em></div>`).join('')).join('');

// ------------------------------------------------------------------ 3D labels
function updateBuildingLabels() {
  if (state.screen === 'home' || state.screen === 'dettaglio') { stage.setLabels([]); return; }
  if (state.screen === 'posizione') {
    // each location framing labels its own places (views[].places); without framings everything goes on the hub
    const where = (p) => LOC_VIEWS.length ? LOC_VIEWS.filter((k) => (VIEWS[k].places || []).includes(p.name)) : [HUB];
    stage.setLabels(site.places.map((p) => ({ anchor: p.anchor, ground: p.ground, views: where(p), className: 'place-label',
      html: `<span>${p.name}<small>${p.category}</small></span>` })).filter((l) => l.views.length)
      .concat(LOC_VIEWS.length && P.centerAnchor ? [{ anchor: P.centerAnchor, views: LOC_VIEWS, className: 'place-label project-label', html: `<span>${P.name}</span>` }] : []));
    return;
  }
  // per-building counts ignore the building filter itself (clicking a label sets it), but follow the other filters
  const keep = state.building; state.building = '';
  const list = filtered(); state.building = keep;
  stage.setLabels(site.buildings.map((b) => {
    const n = list.filter((a) => a.building === b.id && a.status === 'Available').length;
    return {
      anchor: b.anchor, views: [HUB], className: 'building-label',
      html: `<strong>${b.name}</strong><span><i class="dot"></i>${n} disponibili</span>`,
      onClick: () => {
        state.building = b.id; $('#f-building').value = b.id; location.hash = '#/appartamenti'; refresh();
        if (GROUP_VIEWS[b.id]) stage.goTo(GROUP_VIEWS[b.id][0]);
      },
    };
  }));
}

// ------------------------------------------------------------------ views carousel + compass + tooltip
renderStrip();
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) stage.goTo(go.dataset.go);
  const act = e.target.closest('[data-action]');
  if (!act) return;
  const a = act.dataset.action;
  if (a === 'contact') openContact(act.dataset.apt);
  if (a === 'plans') openPlans(act.dataset.apt);
  if (a === 'close-modal') closeModal();
  if (mobile?.action(a, act)) return;   // mobile-only actions (sheet, immersive mode); false on desktop
  if (a === 'toggle-filters') $('.filters').classList.toggle('open');
  if (a === 'clear-filters') clearFilters();
  if (a === 'compare') openCompare();
  if (a === 'collapse') act.closest('.side').classList.toggle('collapsed');
});
stage.addEventListener('view', (e) => {
  $$('.view-btn').forEach((b) => b.classList.toggle('on', b.dataset.go === e.detail));
  document.body.dataset.view = e.detail;
  updateGroupBar(e.detail);
});
stage.addEventListener('transition', () => document.body.classList.add('moving'));

// bar shown in a building view: other facades of the same building + back to the overview
function updateGroupBar(view) {
  const bar = $('#group-bar'), g = VIEWS[view]?.group;
  if (!g) { bar.hidden = true; return; }
  const sides = GROUP_VIEWS[g];
  bar.innerHTML = `<strong>${BLD} ${g}</strong>` +
    (sides.length > 1 ? sides.map((k) => `<button class="chip ${k === view ? 'on' : ''}" data-go="${k}">${VIEWS[k].label.split(' · ').pop()}</button>`).join('') : '') +
    `<button class="chip" data-go="${HUB}">${VIEWS[HUB].label}</button>`;
  bar.hidden = false;
}
stage.addEventListener('view', () => document.body.classList.remove('moving'));
stage.addEventListener('frame', (e) => { $('.needle').style.transform = `rotate(${-e.detail.heading}rad)`; });

const tip = $('#tooltip');
stage.addEventListener('hover', (e) => {
  const { code, x, y } = e.detail;
  stage.setHovered(code);
  $('#gl').style.cursor = code ? 'pointer' : '';
  $$('.apt.hot').forEach((el) => el.classList.remove('hot'));
  if (!code) { tip.classList.remove('show'); return; }
  const a = byCode.get(code);
  document.querySelector(`.apt[data-code="${code}"]`)?.classList.add('hot');
  tip.innerHTML = `<strong>Appartamento ${a.code}</strong><span class="status s-${a.status}">${STATUS[a.status]}</span>
    <dl><div><dt>Superficie</dt><dd>${a.surface} m²</dd></div><div><dt>Camere</dt><dd>${a.bedrooms}</dd></div><div><dt>Piano</dt><dd>${a.floor === 0 ? 'T' : a.floor}</dd></div></dl>
    <div class="apt-price"><span>Prezzo</span><strong>${a.status === 'Sold' ? '—' : eur(a.price)}</strong></div>`;
  tip.style.transform = `translate(${Math.min(x + 18, innerWidth - 260)}px, ${Math.min(y + 18, innerHeight - 160)}px)`;
  tip.classList.add('show');
});
stage.addEventListener('select', (e) => { location.hash = '#/appartamenti/' + e.detail.code; });

// ------------------------------------------------------------------ modals
function openModal(html) { $('#modal').classList.remove('modal-plan'); $('#modal-body').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modal').classList.remove('modal-plan'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
function openContact(code) {
  openModal(`<h3>Richiedi informazioni</h3>
    <p class="muted">${code ? 'Appartamento ' + code + ' · ' : ''}Ti ricontatteremo al più presto.</p>
    <form id="contact-form">
      <label>Nome e cognome<input name="nome" required></label>
      <label>Email<input name="email" type="email" required></label>
      <label>Telefono<input name="telefono" type="tel"></label>
      <label>Messaggio<textarea name="messaggio" rows="3">${code ? 'Vorrei ricevere informazioni sull\'appartamento ' + code + '.' : ''}</textarea></label>
      <label class="check"><input type="checkbox" required> Accetto il trattamento dei dati personali</label>
      <button class="btn btn-light" type="submit">Invia richiesta</button>
    </form>`);
  $('#contact-form').onsubmit = (e) => {
    e.preventDefault();
    // TODO: collegare a un endpoint reale (CRM / email). Per ora la richiesta resta nel browser.
    $('#modal-body').innerHTML = '<h3>Grazie!</h3><p class="muted">Modulo di prova: collega un endpoint per ricevere le richieste.</p>';
  };
}
function openCompare() {
  const items = [...state.compare].map((c) => byCode.get(c)).filter(Boolean);
  if (!items.length) return toast('Aggiungi appartamenti al confronto con ⇄');
  const row = (label, f) => `<tr><th>${label}</th>${items.map((a) => `<td>${f(a)}</td>`).join('')}</tr>`;
  openModal(`<h3>Confronto</h3><table class="cmp"><tr><th></th>${items.map((a) => `<td><strong>${a.code}</strong></td>`).join('')}</tr>
    ${row('Stato', (a) => STATUS[a.status])}${row(BLD, (a) => a.building)}${row('Piano', (a) => floorName(a.floor))}
    ${row('Superficie', (a) => a.surface + ' m²')}${row('Camere', (a) => a.bedrooms)}${row('Bagni', (a) => a.bathrooms)}
    ${row('Prezzo', (a) => a.status === 'Sold' ? '—' : eur(a.price))}</table>`);
}
let toastT;
function toast(msg) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'glass'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2500);
}

// ------------------------------------------------------------------ router
function setScreen(name) {
  state.screen = name;
  document.body.dataset.screen = name;
  if (typeof renderStrip === 'function') renderStrip();
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === (name === 'dettaglio' ? 'appartamenti' : name)));
  mobile?.onScreen(name);
}
function onRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [page, code] = parts;
  stage.setSelected(null);
  if (!page) {
    setScreen('home'); stage.setVisibleSet([]); stage.setDimSet(null); updateBuildingLabels();
    stage.goTo(HUB);
  } else if (page === 'appartamenti' && code) {
    setScreen('dettaglio'); renderDetail(code); stage.setSelected(code); stage.setVisibleSet([code]); stage.setDimSet(null);
    stage.setLabels([]);
    if (byCode.get(code)?.boxes.length) stage.goTo(bestView(code)); else if (VIEWS[stage.view]?.interior) stage.goTo(HUB);
  } else if (page === 'appartamenti') {
    setScreen('appartamenti'); refresh();
    if (!stage.view || VIEWS[stage.view].interior || VIEWS[stage.view].location) stage.goTo(HUB);
  } else if (page === 'vista') {   // "Appartamenti" switched off: same view and video, without boxes and panels
    setScreen('vista'); stage.setVisibleSet([]); stage.setDimSet(null); updateBuildingLabels();
  } else if (page === 'servizi') {
    setScreen('servizi'); stage.setVisibleSet([]); stage.setDimSet(null); stage.setLabels([]); stage.goTo(SERVICES_VIEW);
  } else if (page === 'posizione') {
    setScreen('posizione'); stage.setVisibleSet([]); stage.setDimSet(null); updateBuildingLabels();
    if (!VIEWS[stage.view]?.location) stage.goTo(LOC_START);
  } else location.hash = '#/';
}
window.addEventListener('hashchange', onRoute);
$('[data-nav=appartamenti]').addEventListener('click', (e) => {
  if (state.screen !== 'appartamenti' && state.screen !== 'dettaglio') return;
  e.preventDefault(); location.hash = '#/vista';
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// ------------------------------------------------------------------ live sheet
// Prices / availability are re-read from the Google Sheet every few seconds: no rebuild or deploy needed.
// The sheet must be shared "anyone with the link can view"; the gviz CSV endpoint allows browser requests (CORS).
const LIVE = P.live;
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const liveNum = (v) => {
  let s = String(v ?? '').replace(/[€\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s); return Number.isFinite(n) ? n : null;
};
const codeRe = LIVE ? new RegExp(LIVE.codePattern.replace(/\(\?P</g, '(?<')) : null;
async function syncSheet() {
  if (!LIVE || document.hidden) return;
  let text;
  try {
    const r = await fetch(LIVE.url + (LIVE.url.includes('?') ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    text = await r.text();
  } catch (e) { console.warn('foglio non raggiungibile, restano i dati precedenti', e); return; }
  const c = LIVE.columns, changed = new Set(), rows = parseCSV(text);
  const want = (P.planColumn || 'Pianta').toLowerCase();
  const pc = (rows[0] || []).findIndex((h) => h.trim().toLowerCase() === want);
  for (const row of rows.slice(LIVE.skipRows)) {
    const code = (row[c.code] || '').trim();
    const m = codeRe.exec(code);
    if (!m) continue;
    let a = byCode.get(code);
    if (!a) {   // new row in the sheet: listed (no 3D box until it is drawn in Unreal)
      const g = m.groups || {}, fl = g.floor ?? '0';
      a = { code, building: g.building || '', floor: fl === LIVE.groundFloor ? 0 : +fl, number: +(g.number || 0), boxes: [] };
      APTS.push(a); byCode.set(code, a); changed.add(code);
    }
    const price = liveNum(row[c.price]);
    const raw = (row[c.status] || '').trim();
    const next = {
      surface: liveNum(row[c.surface]),
      price: price ? price * (LIVE.priceMultiplier || 1) : null,
      bedrooms: Math.trunc(liveNum(row[c.bedrooms]) || 0),
      bathrooms: Math.trunc(liveNum(row[c.bathrooms]) || 0),
      status: LIVE.statusMap[raw] || raw || 'Available',
    };
    if (pc >= 0) {   // plan column: empty cell = default plans
      const v = (row[pc] || '').trim(), old = planOverride.get(code) ?? '';
      if (v !== old) { if (v) planOverride.set(code, v); else planOverride.delete(code); changed.add(code); }
    }
    for (const [k, v] of Object.entries(next)) {
      if (a[k] !== v) { a[k] = v; changed.add(code); if (k === 'status') stage.setStatus(code, v); }
    }
  }
  if (!changed.size) return;
  refresh();
  const open = location.hash.match(/^#\/appartamenti\/(.+)$/);
  if (open && changed.has(decodeURIComponent(open[1]))) renderDetail(decodeURIComponent(open[1]));
}
if (LIVE) {
  setInterval(syncSheet, (LIVE.intervalSec || 20) * 1000);
  document.addEventListener('visibilitychange', syncSheet);
  syncSheet();
}

mobile = initMobile({ stage, state, buildings: site.buildings, BLD, navLabels: { servizi: P.pages?.services?.shortLabel, posizione: P.pages?.location?.label },
  hasServices: SERVICES.length > 0, hasPlaces: site.places.length > 0, placesCount: site.places.length });
refresh();
onRoute();
const first = stage.videos['loop:' + HUB];
const hideLoader = () => document.body.classList.add('ready');
if (first.readyState >= 2) hideLoader();
for (const ev of ['loadeddata', 'playing', 'error']) first.addEventListener(ev, hideLoader, { once: true });
setTimeout(hideLoader, 12000); // never keep the page locked behind the loader
stage.addEventListener('blocked', hideLoader);
// autoplay blocked (iPhone Low Power Mode): first touch starts the video
for (const ev of ['pointerdown', 'touchend']) document.addEventListener(ev, () => stage.resume(), { passive: true });
