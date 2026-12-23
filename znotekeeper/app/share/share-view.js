// Pagina del diario condiviso con un link (3.24.0): chi ha il link legge (e, con il link di modifica, scrive)
// senza account. Tutto si decifra qui con la chiave nel frammento "#", che non arriva mai al sito.
import { installSprite, ic } from '../js/icons.js';
import { $, $$, esc, debounce, autosize, choose, confirmDialog, promptDialog, toast, download } from '../js/ui.js';
import { Editor, toolbarHTML } from '../js/editor.js';
import { H } from '../js/store.js';
import { openShareKey, encObj, decObj, encFile, decFile, treeTag, tagOf } from '../js/sharekey.js';

const CFG = JSON.parse(document.getElementById('znk-config').textContent);
const G = { key: null, w: null, write: false, seq: 0, items: new Map(), open: new Set(), page: null, editor: null, dirty: new Set(), saving: 0, gone: false };
const files = new Map(); // id → { url, meta } (immagini e allegati già aperti)

(function theme() {
  let t = 'auto';
  try { t = localStorage.getItem('znk-theme') || 'auto'; } catch (e) { /* */ }
  if (t !== 'auto') document.documentElement.setAttribute('data-theme', t);
})();

function url(path) {
  const base = CFG.rest;
  return base.includes('?') ? base + path : base + path;
}
async function call(path, body) {
  const headers = { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-ZNK-Share': `${G.key.sid}.${G.key.read}` };
  if (G.w) headers['X-ZNK-Share-W'] = G.w;
  let res;
  try { res = await fetch(url('shared/' + path), { method: 'POST', headers, body: JSON.stringify(body || {}), credentials: 'omit', cache: 'no-store' }); } catch (e) { const er = new Error('Nessuna connessione con il sito.'); er.offline = true; throw er; }
  let j = null;
  try { j = await res.json(); } catch (e) { /* */ }
  if (!res.ok) { const er = new Error((j && j.message) || `Errore del sito (${res.status}).`); er.status = res.status; er.code = j && j.code; throw er; }
  return j;
}

// ---------- dati ----------
const alive = it => it && !it.del && it.v;
const kids = pid => [...G.items.values()].filter(x => alive(x) && x.v.p === pid && ['section', 'group', 'page'].includes(x.v.k)).sort((a, b) => a.v.s - b.v.s);
const root = () => [...G.items.values()].find(x => alive(x) && x.v.k === 'notebook');
const titleOf = it => (it && it.v && it.v.t) || 'Senza titolo';
function levelOf(it) {
  if (it.v.k !== 'page') return it.v.k;
  const p = G.items.get(it.v.p);
  return p && p.v && p.v.k === 'page' ? 'note' : 'page';
}
function pathOf(it) {
  const out = [];
  let x = G.items.get(it.v.p), n = 0;
  while (x && x.v && x.v.k !== 'notebook' && n++ < 20) { out.unshift(titleOf(x)); x = G.items.get(x.v.p); }
  return out.join(' › ');
}
function colorOf(it) {
  let x = it, n = 0;
  while (x && x.v && x.v.k !== 'section' && n++ < 20) x = G.items.get(x.v.p);
  return x && x.v && x.v.k === 'section' ? `var(--s${Math.min(6, Math.max(1, x.v.c || 3))})` : 'var(--muted)';
}
function descendantsOf(id) {
  const out = [];
  const walk = pid => { for (const x of G.items.values()) if (alive(x) && x.v.p === pid) { out.push(x); walk(x.id); } };
  walk(id);
  return out;
}

async function pull() {
  const r = await call('sync', { since: G.seq });
  G.write = !!r.write;
  if (r.full) G.items.clear();
  let changed = false;
  for (const row of r.items) {
    if (G.dirty.has(row.id)) continue;
    const cur = G.items.get(row.id);
    if (cur && cur.seq >= row.seq) continue;
    const it = { id: row.id, seq: row.seq, h: row.h, lazy: !!row.lazy, del: !!row.del, v: null };
    if (!row.del && !row.lazy) { try { it.v = await decObj(G.key, row.id, row.data); } catch (e) { continue; } }
    if (row.lazy) it.v = cur && cur.v ? cur.v : { k: 'file' };
    if (row.lazy) files.delete(row.id);
    G.items.set(row.id, it);
    changed = true;
  }
  G.seq = r.seq;
  return changed;
}

// ---------- scrittura ----------
async function put(ops) {
  G.saving++; state();
  try {
    const r = await call('put', { ops });
    for (const d of r.done || []) { const it = G.items.get(d.id); if (it) it.seq = d.seq; }
    if (r.skipped && r.skipped.length) toast('Una modifica non è stata salvata.');
  } catch (e) {
    toast(e.status === 403 ? 'Questo link permette solo di leggere.' : e.message);
    throw e;
  } finally { G.saving--; state(); }
}
async function saveItem(it) {
  G.dirty.add(it.id);
  try {
    const h = await treeTag(G.key, it.v);
    await put([{ id: it.id, h, data: await encObj(G.key, it.id, it.v), lazy: 0 }]);
    it.h = h;
  } finally { G.dirty.delete(it.id); }
}
function newItem(k, p, t = '') {
  const sibs = kids(p);
  const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2);
  const it = { id, seq: 0, v: { k, p, s: sibs.length ? sibs[sibs.length - 1].v.s + 1000 : 1000, t, m: '', c: k === 'section' ? 3 : 0, a: [] } };
  G.items.set(id, it);
  return it;
}

// ---------- immagini e allegati (per l'editor) ----------
async function fileOf(id) {
  if (files.has(id)) return files.get(id);
  const r = await call('item', { id });
  const f = await decFile(G.key, id, r.data);
  files.set(id, f);
  return f;
}
H.get = () => undefined;
H.canWrite = () => { if (!G.write) toast('Questo link permette solo di leggere.'); return G.write; };
H.blobURL = async id => {
  const f = await fileOf(id);
  if (!f.url) f.url = URL.createObjectURL(new Blob([f.bytes], { type: f.meta.type || 'application/octet-stream' }));
  return { url: f.url, meta: f.meta };
};
H.getDrawing = async id => JSON.parse(new TextDecoder().decode((await fileOf(id)).bytes));
H.putBlob = async (meta, bytes, parentId) => {
  const id = crypto.randomUUID();
  const m = { k: 'blob', p: parentId, name: meta.name || 'immagine', type: meta.type || 'image/jpeg' };
  await put([{ id, h: await tagOf(G.key, ['blob', id, parentId]), data: await encFile(G.key, id, m, bytes), lazy: 1 }]);
  files.set(id, { meta: m, bytes, url: URL.createObjectURL(new Blob([bytes], { type: m.type })) });
  return id;
};

// ---------- disegno ----------
const desk = () => matchMedia('(min-width:900px)').matches;

function shell() {
  const nb = root();
  const app = $('#app');
  app.classList.toggle('desk', desk());
  app.innerHTML = `
    <header class="sv-top"><div class="logo">ZN</div>
      <div class="nm"><b id="svName">${esc(titleOf(nb))}</b><small>Diario condiviso · ${esc(CFG.site || '')}</small></div>
      <span class="sv-state" id="svState"></span>
      <span class="sv-badge ${G.write ? 'rw' : ''}">${G.write ? 'Puoi modificare' : 'Sola lettura'}</span>
    </header>
    <div class="sv-main" id="svMain">
      <nav class="sv-tree" aria-label="Indice del diario">
        <div class="sv-list scroll" id="svList" role="tree"></div>
        ${G.write ? `<button class="sv-fab" data-a="new-top">${ic('plus', 'sm')}Nuova pagina</button>` : ''}
      </nav>
      <section class="sv-page" id="svPage" aria-live="polite"></section>
    </div>
    <div id="overlay"></div><div id="toastRoot"></div>`;
  bind(app);
}

function state() {
  const el = $('#svState');
  if (el) el.textContent = G.saving ? 'Salvo…' : '';
}

function renderTree() {
  const list = $('#svList');
  if (!list) return;
  const nb = root();
  $('#svName').textContent = titleOf(nb);
  document.title = titleOf(nb) + ' · Diario condiviso';
  const rows = [];
  const walk = (it, d) => {
    rows.push([it, d]);
    if (G.open.has(it.id)) for (const k of kids(it.id)) walk(k, d + 1);
  };
  for (const s of kids(nb.id)) walk(s, 0);
  if (!rows.length) { list.innerHTML = `<div class="sv-empty">Il diario è vuoto.${G.write ? ' Crea la prima pagina con «Nuova pagina».' : ''}</div>`; return; }
  const ICN = { section: 'section', group: 'folder', page: 'page', note: 'note' };
  list.innerHTML = rows.map(([it, d]) => {
    const lv = levelOf(it), n = kids(it.id).length;
    return `<div class="sv-row lv-${lv}" role="treeitem" tabindex="0" data-id="${it.id}" aria-level="${d + 1}" ${n ? `aria-expanded="${G.open.has(it.id)}"` : ''} aria-current="${G.page === it.id}" style="--d:${d};--sc:${colorOf(it)}">
      <span class="tw ${n ? '' : 'none'} ${G.open.has(it.id) ? 'open' : ''}" data-a="tw">${ic('chev', 'sm')}</span>
      <span class="nic">${ic(ICN[lv], 'sm')}</span><span class="nm">${esc(titleOf(it))}</span>
      ${G.write ? `<button class="ra" data-a="more" aria-label="Azioni su ${esc(titleOf(it))}">${ic('more', 'sm')}</button>` : ''}
    </div>`;
  }).join('');
}

function renderPage() {
  const el = $('#svPage');
  const it = G.items.get(G.page);
  $('#svMain').classList.toggle('on-page', !!(it && alive(it)));
  if (!it || !alive(it)) {
    G.editor = null; G.page = null;
    el.innerHTML = desk() ? `<div class="sv-empty">Scegli una pagina dall'indice.</div>` : '';
    return;
  }
  const ro = !G.write;
  el.innerHTML = `
    <div class="sv-ptop"><button class="ib back" data-a="back" aria-label="Indice">${ic('back')}</button><span class="crumb">${esc(pathOf(it))}</span>
      ${ro ? '' : `<button class="ib" data-a="pmore" aria-label="Azioni sulla pagina">${ic('more')}</button>`}</div>
    ${ro ? '' : toolbarHTML(!desk(), 'top', ['drawing', 'totask'])}
    <div class="scroll"><div class="sv-form">
      ${ro ? `<h1 class="sv-ro-title">${esc(it.v.t || 'Senza titolo')}</h1>` : `<textarea id="svTitle" class="title-in" rows="1" placeholder="Titolo pagina" aria-label="Titolo pagina">${esc(it.v.t || '')}</textarea>`}
      <div id="svEditor"></div>
      ${(it.v.a || []).length ? `<div class="sv-atts">${it.v.a.map(a => /^https?:\/\//i.test(a.url || '') ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer" download>${ic('download', 'sm')}${esc(a.name || 'allegato')}</a>` : `<button data-a="att" data-id="${esc(a.id)}">${ic('upload', 'sm')}${esc(a.name || 'allegato')}</button>`).join('')}</div>` : ''}
    </div></div>`;
  const ed = new Editor($('#svEditor', el), {
    md: it.v.m || '', readonly: ro, ownerId: it.id, placeholder: 'Scrivi qui… (# titolo, - elenco, [] casella)',
    onChange: md => { const x = G.items.get(it.id); if (!x) return; x.v.m = md; saveItem(x).catch(() => {}); },
  });
  G.editor = { id: it.id, ed };
  $$('.etools', el).forEach(t => ed.bindToolbar(t));
  const ti = $('#svTitle', el);
  if (ti) {
    autosize(ti);
    const saveT = debounce(() => { const x = G.items.get(it.id); if (!x || x.v.t === ti.value) return; x.v.t = ti.value; saveItem(x).then(renderTree).catch(() => {}); }, 600);
    ti.addEventListener('input', () => { autosize(ti); saveT(); });
    ti.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ed.focusEnd(); } });
  }
}

function openPage(id) {
  if (G.editor) G.editor.ed.flush();
  G.page = id;
  let x = G.items.get(id), n = 0;
  while (x && x.v && n++ < 20) { G.open.add(x.v.p); x = G.items.get(x.v.p); }
  renderTree(); renderPage();
  const ed = $('#svPage .scroll'); if (ed) ed.scrollTop = 0;
}

async function createPage(parentId) {
  if (!G.write) return;
  let p = parentId && G.items.get(parentId);
  if (!p) {
    const nb = root();
    p = kids(nb.id)[0];
    if (!p) { const s = newItem('section', nb.id, 'Pagine'); await saveItem(s); p = s; }
  }
  const it = newItem('page', p.id, '');
  G.open.add(p.id);
  await saveItem(it);
  openPage(it.id);
  setTimeout(() => { const t = $('#svTitle'); if (t) t.focus(); }, 50);
}

async function removeItem(id) {
  const it = G.items.get(id);
  if (!it) return;
  const sub = descendantsOf(id);
  const what = { section: 'la sezione', group: 'il gruppo', page: 'la pagina', note: 'la nota' }[levelOf(it)];
  if (!await confirmDialog(`Eliminare ${what}?`, `«${esc(titleOf(it))}»${sub.length ? ` e ${sub.length} elementi al suo interno` : ''} spariranno dal diario condiviso. Il proprietario potrà recuperarli dal suo Cestino.`, { ok: 'Elimina', danger: true })) return;
  const ops = [it, ...sub].map(x => ({ id: x.id, del: 1 }));
  [it, ...sub].forEach(x => { x.del = true; });
  if (sub.some(x => x.id === G.page) || G.page === id) G.page = null;
  renderTree(); renderPage();
  await put(ops).catch(() => {});
}

async function itemMenu(id) {
  const it = G.items.get(id);
  if (!it) return;
  const lv = levelOf(it);
  const opts = [];
  if (lv === 'section') opts.push({ label: 'Nuova pagina', value: 'page', icon: 'page' }, { label: 'Nuovo gruppo', value: 'group', icon: 'folder' });
  if (lv === 'group') opts.push({ label: 'Nuova pagina', value: 'page', icon: 'page' });
  if (lv === 'page') opts.push({ label: 'Nuova nota nella pagina', value: 'page', icon: 'note' });
  opts.push({ label: 'Rinomina', value: 'ren', icon: 'pen' });
  opts.push({ sep: true }, { label: 'Elimina', value: 'del', icon: 'trash', danger: true });
  const a = await choose(titleOf(it), opts);
  if (!a) return;
  if (a === 'page') return createPage(id);
  if (a === 'group') {
    const r = await promptDialog('Nuovo gruppo', { label: 'Nome', ok: 'Crea' });
    if (r && r.value) { const g = newItem('group', id, r.value); G.open.add(id); await saveItem(g); renderTree(); }
    return;
  }
  if (a === 'ren') {
    const r = await promptDialog('Rinomina', { label: 'Nome', value: titleOf(it) });
    if (r && r.value) { it.v.t = r.value; await saveItem(it); renderTree(); if (G.page === id) renderPage(); }
    return;
  }
  if (a === 'del') return removeItem(id);
}

async function topMenu() {
  const nb = root();
  const a = await choose('Nuovo', [{ label: 'Nuova pagina', value: 'page', icon: 'page' }, { label: 'Nuova sezione', value: 'section', icon: 'section' }]);
  if (a === 'page') return createPage(G.page ? (G.items.get(G.page) || {}).v.p : null);
  if (a === 'section') {
    const r = await promptDialog('Nuova sezione', { label: 'Nome', ok: 'Crea' });
    if (r && r.value) { const s = newItem('section', nb.id, r.value); await saveItem(s); G.open.add(s.id); renderTree(); }
  }
}

function bind(app) {
  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]');
    const row = e.target.closest('.sv-row');
    const a = b ? b.dataset.a : null;
    try {
      if (a === 'more' && row) { e.stopPropagation(); return itemMenu(row.dataset.id); }
      if (a === 'tw' && row) { const id = row.dataset.id; if (G.open.has(id)) G.open.delete(id); else G.open.add(id); return renderTree(); }
      if (a === 'new-top') return topMenu();
      if (a === 'back') { if (G.editor) G.editor.ed.flush(); G.page = null; renderTree(); return renderPage(); }
      if (a === 'pmore') return itemMenu(G.page);
      if (a === 'att') {
        const f = await fileOf(b.dataset.id);
        return download(f.meta.name || 'allegato', f.bytes, f.meta.type || 'application/octet-stream');
      }
      if (row) {
        const it = G.items.get(row.dataset.id);
        if (!it) return;
        if (it.v.k === 'page') return openPage(it.id);
        if (G.open.has(it.id)) G.open.delete(it.id); else G.open.add(it.id);
        renderTree();
      }
    } catch (err) { toast(err.message || String(err)); }
  });
  app.addEventListener('keydown', e => {
    const row = e.target.closest && e.target.closest('.sv-row');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
  });
}

function message(t, text) {
  $('#app').innerHTML = `<div class="sv-msg"><div class="logo" style="margin:0 auto 14px">ZN</div><h2>${esc(t)}</h2><p class="muted">${text}</p></div><div id="overlay"></div><div id="toastRoot"></div>`;
}

async function refresh() {
  if (G.gone || document.hidden) return;
  try {
    const changed = await pull();
    if (!changed) return;
    if (!root()) return message('Diario non disponibile', 'Il diario non è più condiviso.');
    renderTree();
    const it = G.items.get(G.page);
    if (!it || !alive(it)) { renderPage(); return; }
    // ricarica la pagina aperta solo se non ci stai scrivendo
    const page = $('#svPage');
    if (G.editor && G.editor.id === it.id && !page.contains(document.activeElement) && G.editor.ed.md !== it.v.m) G.editor.ed.setMd(it.v.m || '');
    const ti = $('#svTitle');
    if (ti && document.activeElement !== ti && ti.value !== it.v.t) { ti.value = it.v.t || ''; autosize(ti); }
    const h = $('.sv-ro-title'); if (h) h.textContent = it.v.t || 'Senza titolo';
  } catch (e) {
    if (e.status === 404) { G.gone = true; message('Link non più attivo', esc(e.message)); }
  }
}

async function start() {
  installSprite();
  const parts = decodeURIComponent(location.hash.replace(/^#/, '')).split('.');
  if (parts.length < 2 || !/^[A-Za-z0-9_-]{16,32}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) {
    return message('Link incompleto', 'Il link del diario condiviso non è completo: copialo di nuovo per intero, compresa la parte dopo il simbolo #.');
  }
  try {
    G.key = await openShareKey(parts[0], parts[1]);
    G.w = parts[2] && /^[A-Za-z0-9_-]{43}$/.test(parts[2]) ? parts[2] : null;
    await pull();
  } catch (e) {
    return message(e.status === 404 ? 'Link non più attivo' : 'Diario non disponibile', esc(e.message || 'Errore.'));
  }
  const nb = root();
  if (!nb) return message('Diario in preparazione', 'Il proprietario sta ancora preparando il diario condiviso. Riprova tra un minuto.');
  if (G.w && !G.write) toast('Il link di modifica non è più attivo: puoi solo leggere.');
  for (const s of kids(nb.id)) G.open.add(s.id);
  shell();
  renderTree();
  renderPage();
  if (desk()) { const first = [...G.items.values()].filter(x => alive(x) && x.v.k === 'page').sort((a, b) => a.v.s - b.v.s)[0]; if (first) openPage(first.id); }
  setInterval(refresh, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  addEventListener('resize', debounce(() => { const d = desk(); if ($('#app').classList.contains('desk') !== d) { $('#app').classList.toggle('desk', d); renderPage(); } }, 200));
  addEventListener('beforeunload', e => { if (G.editor) G.editor.ed.flush(); if (G.saving) { e.preventDefault(); e.returnValue = ''; } });
}

start();
