// Diario condiviso con un link (3.24.0): lato proprietario.
// - Crea il link (chiave K casuale, più un gettone W se si permettono modifiche) e li tiene nelle impostazioni cifrate.
// - Tiene allineata la copia condivisa (cifrata con K) con il diario: invia ciò che cambia, toglie ciò che esce.
// - Riporta nel diario le modifiche degli ospiti (pagine, sezioni, gruppi, immagini); ciò che eliminano va nel Cestino.
import { ic } from './icons.js';
import { $, esc, sheet, closeOverlay, confirmDialog, toast, fmtWhen } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { api } from './api.js';
import { title } from './struct.js';
import { openShareKey, newSecret, sha256hex, encObj, decObj, encFile, decFile, treeVal, treeTag, tagOf, TREE } from './sharekey.js';

const KINDS = new Set([...TREE, 'blob', 'drawing']);
const MAX_BATCH = 6 * 1024 * 1024;
const MAX_MD = 2 * 1024 * 1024;

const map = () => (store.settings().nbShares) || {};
export const isShared = nbId => !!map()[nbId];

const keys = new Map(); // sid → chiavi aperte
async function keyFor(sh) {
  if (!keys.has(sh.sid)) keys.set(sh.sid, await openShareKey(sh.sid, sh.k));
  return keys.get(sh.sid);
}
async function setShare(nbId, val) {
  await store.update('settings', d => {
    d.nbShares = { ...(d.nbShares || {}) };
    if (val) d.nbShares[nbId] = val; else delete d.nbShares[nbId];
  });
}

let pageUrl = null;
async function baseUrl() {
  if (!pageUrl) { const r = await api('GET', 'share'); pageUrl = r.url; }
  return pageUrl;
}
const linkOf = (sh, write) => `${pageUrl}#${sh.sid}.${sh.k}${write && sh.w ? '.' + sh.w : ''}`;

// ---------- allineamento ----------
const tagCache = new Map(); // id → { at, h, v }
let running = false;
let again = false;
const prog = { nb: null, done: 0, total: 0 };

function subtree(nb) {
  const root = store.get(nb);
  if (!root || !store.alive(root)) return null;
  return [root, ...store.descendants(nb).filter(x => !x.deleted_at && !x.purged && KINDS.has(x.kind) && (x.d || x.lazy))];
}

async function localTag(key, it) {
  const at = `${key.sid}|${it.rev}|${it.updated_at}|${it.parent_id}|${it.sort}`;
  const c = tagCache.get(it.id);
  if (c && c.at === at) return c;
  let out;
  if (TREE.has(it.kind)) {
    const v = treeVal(it.kind, it.kind === 'notebook' ? null : it.parent_id, it.sort, it.d);
    out = { at, v, h: await treeTag(key, v) };
  } else if (it.kind === 'blob') out = { at, h: await tagOf(key, ['blob', it.id, it.parent_id]) };
  else out = { at, h: await tagOf(key, ['drawing', it.id, it.parent_id, it.rev]) };
  tagCache.set(it.id, out);
  return out;
}

async function payload(key, it, t) {
  if (TREE.has(it.kind)) return { data: await encObj(key, it.id, t.v), lazy: 0 };
  if (it.kind === 'drawing') {
    const dr = await store.getDrawing(it.id);
    return { data: await encFile(key, it.id, { k: 'drawing', p: it.parent_id, type: 'application/json' }, new TextEncoder().encode(JSON.stringify(dr))), lazy: 1 };
  }
  const { meta, bytes } = await store.blobBytes(it.id);
  if (bytes.length > 10 * 1024 * 1024) return null;
  return { data: await encFile(key, it.id, { k: 'blob', p: it.parent_id, name: meta.name || '', type: meta.type || '' }, bytes), lazy: 1 };
}

/** Porta nel diario le modifiche degli ospiti. */
async function absorb(nb, key, sh, rows) {
  const have = new Set((subtree(nb) || []).map(x => x.id));
  const acks = [];
  const okParent = (k, p) => {
    const par = store.get(p);
    if (!par || !have.has(p)) return false;
    if (k === 'section') return par.kind === 'notebook';
    if (k === 'group') return par.kind === 'section';
    if (k === 'page') return ['section', 'group'].includes(par.kind) || (par.kind === 'page' && !['page'].includes((store.get(par.parent_id) || {}).kind));
    return false;
  };
  // eliminazioni
  for (const r of rows.filter(x => x.del)) {
    const it = store.get(r.id);
    if (it && have.has(r.id) && TREE.has(it.kind) && it.kind !== 'notebook' && !it.deleted_at) await store.trash(r.id);
    acks.push({ id: r.id, seq: r.seq });
  }
  // pagine, sezioni e gruppi: più passate, così un ramo nuovo arriva prima delle sue pagine
  let todo = [];
  for (const r of rows.filter(x => !x.del && !x.lazy)) {
    try { todo.push({ r, v: await decObj(key, r.id, r.data) }); } catch (e) { acks.push({ id: r.id, seq: r.seq }); }
  }
  for (let pass = 0; pass < 12 && todo.length; pass++) {
    const next = [];
    for (const { r, v } of todo) {
      const cur = store.get(r.id);
      if (!['section', 'group', 'page'].includes(v.k) || (cur && (cur.kind !== v.k || !have.has(r.id)))) { acks.push({ id: r.id, seq: r.seq }); continue; }
      if (!okParent(v.k, v.p)) { next.push({ r, v }); continue; }
      const d = { ...((cur && cur.d) || {}), title: String(v.t || '').slice(0, 500), md: String(v.m || '').slice(0, MAX_MD) };
      if (v.k === 'section') d.color = Math.min(6, Math.max(1, +v.c || 3));
      store.save(r.id, { kind: v.k, parent_id: v.p, sort: +v.s || 0, d });
      have.add(r.id);
      acks.push({ id: r.id, seq: r.seq });
    }
    if (next.length === todo.length) { next.forEach(x => acks.push({ id: x.r.id, seq: x.r.seq })); break; }
    todo = next;
  }
  // immagini incollate dagli ospiti
  for (const r of rows.filter(x => !x.del && x.lazy)) {
    try {
      if (!store.get(r.id)) {
        const g = await api('POST', `share/${sh.sid}/item`, { id: r.id });
        const { meta, bytes } = await decFile(key, r.id, g.data);
        const par = store.get(meta.p);
        if (meta.k === 'blob' && /^image\//.test(meta.type || '') && par && have.has(meta.p) && par.kind === 'page') await store.putBlobAs(r.id, { name: meta.name || 'immagine', type: meta.type }, bytes, meta.p);
      }
    } catch (e) { console.warn('immagine condivisa', e); }
    acks.push({ id: r.id, seq: r.seq });
  }
  if (acks.length) await api('POST', `share/${sh.sid}/ack`, { ids: acks });
  return acks.length;
}

async function syncOne(nb, sh) {
  const key = await keyFor(sh);
  let st = await api('GET', `share/${sh.sid}/state`);
  const guest = st.items.filter(r => r.g);
  if (guest.length && await absorb(nb, key, sh, guest)) st = await api('GET', `share/${sh.sid}/state`);
  const list = subtree(nb);
  if (!list) { await api('DELETE', `share/${sh.sid}`).catch(() => {}); await setShare(nb, null); return; }
  const rows = new Map(st.items.map(r => [r.id, r]));
  const ids = new Set(list.map(x => x.id));
  const need = [];
  for (const it of list) {
    const t = await localTag(key, it);
    const r = rows.get(it.id);
    if (!r || r.del || r.h !== t.h) need.push([it, t, r]);
  }
  const ops = [];
  for (const r of st.items) if (!r.del && !ids.has(r.id)) ops.push({ id: r.id, del: 1, if_seq: r.seq });
  prog.nb = nb; prog.done = 0; prog.total = need.length;
  let size = 0;
  const flush = async () => {
    if (!ops.length) return;
    const out = ops.splice(0);
    size = 0;
    await api('POST', `share/${sh.sid}/put`, { ops: out });
  };
  for (const [it, t, r] of need) {
    let p;
    try { p = await payload(key, it, t); } catch (e) { console.warn('condivisione', it.id, e); }
    prog.done++;
    if (!p) continue;
    ops.push({ id: it.id, h: t.h, data: p.data, lazy: p.lazy, if_seq: r ? r.seq : 0 });
    size += p.data.length;
    if (size > MAX_BATCH || ops.length >= 200) { await flush(); paintProgress(); }
  }
  await flush();
  prog.nb = null;
}

export async function syncAll() {
  if (!S.space || S.offline) return;
  const m = map();
  if (!Object.keys(m).length) return;
  if (running) { again = true; return; }
  running = true;
  try {
    for (const [nb, sh] of Object.entries(m)) {
      try { await syncOne(nb, sh); } catch (e) {
        if (e && e.status === 404 && e.code === 'znk_not_found') await setShare(nb, null);
        else console.warn('diario condiviso', e);
      }
    }
  } finally {
    running = false; prog.nb = null;
    paintProgress();
    if (again) { again = false; setTimeout(syncAll, 1500); }
  }
}

let changeT = null, inited = false;
export function init() {
  if (inited) return;
  inited = true;
  store.onChange(() => {
    if (!Object.keys(map()).length) return;
    clearTimeout(changeT);
    changeT = setTimeout(syncAll, 4000);
  });
}

// ---------- finestra «Condividi con un link» ----------
let D = null; // { nb, el }

function paintProgress() {
  if (!D || !D.el || !D.el.isConnected) return;
  const p = $('.nbs-prog', D.el);
  if (!p) return;
  p.textContent = prog.nb === D.nb && prog.total ? `Preparo la copia cifrata: ${prog.done} di ${prog.total}…` : '';
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copiato.'); return; } catch (e) { /* */ }
  const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Link copiato.'); } catch (e) { toast('Copia non riuscita: seleziona il link a mano.'); }
  ta.remove();
}

function linkRow(label, hint, url, a) {
  return `<div class="nbs-link"><div class="nbs-lab"><b>${label}</b><small>${hint}</small></div>
    <div class="nbs-row"><input class="field-in" readonly value="${esc(url)}" aria-label="${esc(label)}"><button class="btn small" data-a="${a}">${ic('copy', 'sm')}Copia</button></div></div>`;
}

async function render() {
  const { nb, el } = D;
  const it = store.get(nb);
  const sh = map()[nb];
  const box = $('.nbs-body', el);
  if (!sh) {
    box.innerHTML = `<p class="muted">Chi ha il link apre questo diario senza account, dal telefono o dal PC. Il contenuto viene ricopiato cifrato con una chiave che sta solo nel link: il sito non può leggerlo.</p>
      <div class="nbs-pick" role="radiogroup" aria-label="Permessi">
        <label><input type="radio" name="nbsMode" value="ro" checked> <span><b>Solo lettura</b><small>Chi ha il link legge le pagine ma non le cambia.</small></span></label>
        <label><input type="radio" name="nbsMode" value="rw"> <span><b>Lettura e scrittura</b><small>Chi ha il link può anche scrivere, creare ed eliminare pagine. Quello che elimina finisce nel tuo Cestino.</small></span></label>
      </div>
      <div class="row-end"><button class="btn ghost" data-close>Annulla</button><button class="btn primary" data-a="create">${ic('link', 'sm')}Crea il link</button></div>`;
    return;
  }
  await baseUrl();
  let info = null;
  try { info = (await api('GET', 'share')).shares.find(s => s.sid === sh.sid); } catch (e) { /* */ }
  if (!D || D.el !== el) return;
  box.innerHTML = `
    <p class="muted">Chi ha uno di questi link apre «${esc(title(it))}» senza account. Mandalo solo a chi deve vederlo.</p>
    ${linkRow('Sola lettura', 'Legge ma non modifica.', linkOf(sh, false), 'copy-ro')}
    <label class="nbs-sw"><input type="checkbox" data-a="write" ${sh.w ? 'checked' : ''}> <span><b>Permetti modifiche con un secondo link</b><small>Spegnendolo, il link di modifica smette subito di funzionare.</small></span></label>
    ${sh.w ? linkRow('Lettura e scrittura', 'Legge, scrive, crea ed elimina pagine.', linkOf(sh, true), 'copy-rw') : ''}
    <p class="nbs-stat small muted">${info ? `${info.items} elementi nella copia condivisa${info.last_guest_at ? ` · ultima modifica di un ospite ${esc(fmtWhen(info.last_guest_at))}` : ''}` : ''}</p>
    <p class="nbs-prog small"></p>
    <div class="row-end nbs-acts">
      <button class="btn ghost small" data-a="rotate" title="I link di prima smettono di funzionare">${ic('link', 'sm')}Cambia link</button>
      <button class="btn danger small" data-a="stop">Smetti di condividere</button>
    </div>`;
  paintProgress();
}

async function create(nb, write) {
  const sh = { k: newSecret(), w: write ? newSecret() : null };
  const tmp = await openShareKey('x', sh.k);
  const r = await api('POST', 'share', { nb_id: nb, rhash: await sha256hex(tmp.read), whash: sh.w ? await sha256hex(sh.w) : null });
  sh.sid = r.sid;
  pageUrl = r.url;
  await setShare(nb, { sid: sh.sid, k: sh.k, w: sh.w });
  return sh;
}

export async function openDialog(nb) {
  const it = store.get(nb);
  if (!it) return;
  if (S.offline) { toast('Serve la connessione per condividere.'); return; }
  const el = sheet(`<h3>${ic('link')} Condividi con un link</h3><div class="nbs-body"><p class="muted">Un attimo…</p></div>`, { label: 'Condividi il diario', onClose: () => { D = null; } });
  el.classList.add('nbs');
  D = { nb, el };
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const sh = map()[nb];
    try {
      switch (b.dataset.a) {
        case 'create': {
          const write = ($('input[name=nbsMode]:checked', el) || {}).value === 'rw';
          b.disabled = true;
          await create(nb, write);
          await render();
          await syncAll();
          await render();
          copy(linkOf(map()[nb], write));
          break;
        }
        case 'copy-ro': copy(linkOf(sh, false)); break;
        case 'copy-rw': copy(linkOf(sh, true)); break;
        case 'write': {
          const on = b.checked;
          const w = on ? newSecret() : null;
          await api('POST', `share/${sh.sid}/write`, { whash: w ? await sha256hex(w) : null });
          await setShare(nb, { ...sh, w });
          await render();
          toast(on ? 'Link di modifica attivo.' : 'Il link di modifica non funziona più.');
          break;
        }
        case 'rotate': {
          if (!await confirmDialog('Cambiare i link?', 'I link mandati finora smettono di funzionare. Le modifiche degli ospiti già arrivate restano nel tuo diario.', { ok: 'Cambia link' })) { openDialog(nb); return; }
          await syncAll();
          await create(nb, !!sh.w);
          openDialog(nb);
          await syncAll();
          if (D) render();
          break;
        }
        case 'stop': {
          if (!await confirmDialog('Smettere di condividere?', 'I link smettono subito di funzionare e la copia condivisa viene cancellata dal sito. Il tuo diario resta com\'è.', { ok: 'Smetti', danger: true })) { openDialog(nb); return; }
          await syncAll();
          await api('DELETE', `share/${sh.sid}`).catch(() => {});
          await setShare(nb, null);
          toast('Il diario non è più condiviso.');
          closeOverlay();
          break;
        }
      }
    } catch (err) { toast(err.message || String(err)); b.disabled = false; }
  });
  await render();
}
