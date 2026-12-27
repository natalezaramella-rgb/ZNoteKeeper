// Progetti: elenco o Kanban per stato, dettaglio con campi condivisi tra tutti i progetti, tag, note e idee.
// Ogni progetto (kind 'project') e ogni nota/idea (kind 'pnote', figlia del progetto) è un elemento cifrato come gli altri;
// l'elenco dei campi condivisi sta nelle impostazioni, anch'esse cifrate.
import { ic } from './icons.js';
import { $, $$, esc, debounce, sheet, closeOverlay, confirmDialog, choose, toast, autosize, fmtWhen, fmtDay, parseDay, dayDiff } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { Editor, toolbarHTML, hydrate } from './editor.js';
import { mdText, mdPreview, mdToHtml, mdInline, normTag } from './md.js';
import { uuid } from './crypto.js';
import { drawFor, openRef } from './notes.js';
import { attsHTML, attClick, bindDropZone } from './attach.js';
import { tc, pickTagColor, manageTagColors, PALETTE, colorCss } from './tagcolor.js';
import { allTagCounts, projTagsOf } from './tags.js';
import { AST, actState, setActState, projMeetings, projItemsOf, meetLabel, colorOf, ini, parseActionText, ME, editMeetAct, shortTitle } from './meet.js';
import { toggle as toggleTask, plainDue, spawnRepeat } from './tasks.js';
import { personInput, respChips } from './pick.js';
import { updateDevops, addDevops, devopsClick } from './devops.js';

// ---------- dati ----------
const TYPES = { testo: 'Testo', numero: 'Numero', data: 'Data', link: 'Link', scelta: 'Scelta', gruppo: 'Gruppo (solo titolo)' };
const DEF_FIELDS = [{ id: 'stato', name: 'Stato', type: 'scelta', opts: ['Idea', 'In corso', 'In pausa', 'Concluso'] }];
const KINDS = { idea: ['bulb', 'Idea'], nota: ['note', 'Nota'], todo: ['todo', 'Da fare'] };
// Area di Claude (3.13.0): l'equivalente dei file .md di contesto. Stesso kind 'pnote', distinto dal campo k.
// d.by = 'claude' lo imposta il connettore quando scrive; per le decisioni d.done = superata.
const CL_KINDS = { istr: ['book', 'Istruzioni'], ctx: ['md', 'Contesto'], doc: ['page', 'Documento'], dec: ['flag', 'Decisione'], log: ['history', 'Diario di lavoro'] };
const CL_ORDER = ['istr', 'ctx', 'doc', 'dec', 'log'];
const CL_HEAD = { istr: 'Istruzioni per Claude', ctx: 'Contesto', doc: 'Documenti', dec: 'Decisioni', log: 'Diario di lavoro' };
const isCl = n => !!CL_KINDS[n.d.k];
const kindOf = k => KINDS[k] || CL_KINDS[k] || KINDS.nota;
const byNewest = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
const COLORS = [['', 'Nessuno'], ['#E5534B', 'Rosso'], ['#E8912D', 'Arancione'], ['#D9B42A', 'Giallo'], ['#3FA46A', 'Verde'],
  ['#2AA198', 'Verde acqua'], ['#3B82F6', 'Blu'], ['#8B5CF6', 'Viola'], ['#E05BA6', 'Rosa'], ['#8A949E', 'Grigio']];
// Colori delle scelte: la prima viola, poi verde, arancione, grigio… (come gli stati Idea, In corso, In pausa, Concluso).
const AUTO_KEYS = ['s4', 's2', 's1', 'muted', 's3', 's5', 's6'];
const OPT_COLORS = AUTO_KEYS.map(k => `var(--${k})`);
// Colori scelti per gli stati: chiavi legate al tema, così restano leggibili sia in chiaro sia in scuro.
const ST_COLORS = PALETTE;
const stCss = colorCss;

const title = p => (p && p.d && p.d.title) || 'Senza titolo';
const projects = () => store.all('project').sort(store.bySort);
export const allProjects = projects;
const notesOf = id => store.children(id, 'pnote');
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const ro = () => !store.canWrite();

// ---------- azioni e decisioni del progetto (dalle riunioni collegate + aggiunte nel progetto, kind 'pact') ----------
const pacts = id => store.children(id, 'pact');
/** Tutte le azioni del progetto: { key, m (riunione) | n (azione del progetto), a (dati), st }. */
export function projActs(id) {
  const all = [
    ...projMeetings(id).flatMap(m => projItemsOf(m, 'act', id).map(a => ({ key: m.id + ':' + a.id, m, a, st: actState(a) }))),
    ...pacts(id).map(n => ({ key: n.id, n, a: n.d, st: AST.some(([k]) => k === n.d.st) ? n.d.st : 'todo' })),
  ];
  // Ordine scelto trascinando (priorità): d.aord del progetto; le azioni non ancora ordinate vanno in fondo.
  const p = store.get(id), ord = (p && p.d && p.d.aord) || [];
  if (!ord.length) return all;
  const pos = new Map(ord.map((k, i) => [k, i]));
  return all.map((x, i) => [x, pos.has(x.key) ? pos.get(x.key) : ord.length + i]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
}
export const openActs = id => projActs(id).filter(x => x.st !== 'done').length;

/* 3.23.0: responsabile del progetto (d.owner, una persona della rubrica). Riga riusata nel dettaglio e nel giro. */
export const ownerOf = p => (p && p.d && p.d.owner) || '';
export function setOwner(id, n) {
  if (!store.canWrite()) return;
  store.update(id, d => { if (n) d.owner = n; else delete d.owner; });
}
export function ownerHTML(p, { ro: off = false } = {}) {
  const n = ownerOf(p);
  const chip = n ? `<span class="mchip rp pown" title="${esc(n === ME ? 'Io' : n)}"><button type="button" class="pownb needs-net" data-own="edit" ${off ? 'disabled' : ''} title="Cambia responsabile"><span class="mav sm" style="background:${colorOf(n)}">${esc(ini(n))}</span>${esc(n)}</button>${off ? '' : `<button type="button" class="rx needs-net" data-own="rm" aria-label="Togli il responsabile">×</button>`}</span>`
    : (off ? '<span class="muted">nessuno</span>' : `<button type="button" class="linkbtn pownadd needs-net" data-own="edit">${ic('plus', 'sm')}Aggiungi</button>`);
  return `<span class="pownlab">${ic('users', 'sm')}Responsabile</span>${chip}<input class="pownin" data-own="in" placeholder="Nome, azienda o email" autocomplete="off" enterkeyhint="done" hidden aria-label="Responsabile del progetto">`;
}
/** Collega i clic della riga: id() dà il progetto, redraw() la ridisegna. */
export function bindOwner(box, id, redraw) {
  if (box._own) return;
  box._own = true;
  let inp = null;
  const openIn = () => {
    inp = $('[data-own="in"]', box);
    if (!inp) return;
    inp.hidden = false; inp.value = '';
    $$('.pown,.pownadd', box).forEach(x => { x.hidden = true; });
    if (!inp._pi) {
      inp._pi = true;
      personInput(inp, { onPick: n => { setOwner(id(), n); redraw(); } });
      inp.addEventListener('blur', () => setTimeout(() => { if (inp && inp.isConnected && document.activeElement !== inp && !document.querySelector('.pklayer')) redraw(); }, 250));
      inp.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); redraw(); } });
    }
    inp.focus();
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-own]');
    if (!b || b.dataset.own === 'in') return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.own === 'rm') { setOwner(id(), ''); redraw(); return; }
    openIn();
  });
}
const ownerMini = p => { const n = ownerOf(p); return n ? `<span class="mav sm pownmini" style="background:${colorOf(n)}" title="Responsabile: ${esc(n === ME ? 'Io' : n)}">${esc(ini(n))}</span>` : ''; };
const badgeHTML = id => { const n = openActs(id); return n ? `<span class="pbadge" title="${n} ${n === 1 ? 'azione aperta' : 'azioni aperte'}">${n}</span>` : ''; };

export function fields() {
  const f = store.settings().projFields;
  return Array.isArray(f) ? normFields(f.filter(x => x && x.id && x.name && TYPES[x.type])) : DEF_FIELDS;
}
// Raggruppamento a due livelli: un campo con «sub» appartiene al campo principale che lo precede.
// Il primo campo e i gruppi (solo titolo) restano sempre al primo livello.
function normFields(list) {
  return list.map((x, i) => (x.sub && (i === 0 || x.type === 'gruppo')) ? { ...x, sub: false } : x);
}
const valueFields = () => fields().filter(f => f.type !== 'gruppo');
/** Campi principali, ciascuno con i suoi campi figli. */
function fieldTree(fs = fields()) {
  const out = [];
  for (const f of fs) { if (f.sub && out.length) out[out.length - 1].kids.push(f); else out.push({ f, kids: [] }); }
  return out;
}
function saveFields(list) {
  if (!store.canWrite()) return false;
  store.update('settings', d => { d.projFields = list; });
  return true;
}
export const choiceFields = () => fields().filter(f => f.type === 'scelta');
export function laneField() {
  const ch = choiceFields();
  return ch.find(f => f.id === store.settings().projLaneBy) || ch[0] || null;
}
export function optColor(f, v) {
  const c = f && f.colors && stCss(f.colors[v]);
  if (c) return c;
  const i = f && f.opts ? f.opts.indexOf(v) : -1;
  return i < 0 ? 'var(--muted)' : OPT_COLORS[i % OPT_COLORS.length];
}
// Stati nascosti: per ogni campo scelta, le scelte i cui progetti non compaiono in elenco e Kanban (impostazione cifrata, vale su tutti i dispositivi).
export const hiddenOf = fid => { const h = (store.settings().projHide || {})[fid]; return Array.isArray(h) ? h : []; };
/** Scelte nascoste e ancora esistenti; un filtro esplicito su quel campo le rende di nuovo visibili. */
const hidSet = f => hiddenOf(f.id).filter(o => (f.opts || []).includes(o));
// «Mostra nascosti» (icona barrata accanto all'imbuto): scelta del dispositivo, non cambia gli stati nascosti.
let showHid = false;
try { showHid = localStorage.getItem('znk-pshowhid') === '1'; } catch (e) { /* */ }
const hidNow = f => showHid || F.ff[f.id] ? [] : hidSet(f);
const hidNames = () => [...new Set(choiceFields().flatMap(hidSet))];
function shown(p) {
  for (const f of choiceFields()) { const h = hidNow(f); if (h.length && h.includes((p.d.f || {})[f.id] || '')) return false; }
  return true;
}
const anyHidden = () => choiceFields().some(f => hidNow(f).length);
function setHidden(fid, opt, hide) {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  store.update('settings', d => {
    const m = { ...(d.projHide || {}) };
    const set = new Set(m[fid] || []);
    if (hide) set.add(opt); else set.delete(opt);
    m[fid] = [...set];
    d.projHide = m;
  });
}
const chipFor = (f, v) => v ? `<span class="pstat" style="--st:${optColor(f, v)}">${esc(v)}</span>` : '';
function fieldText(f, v) {
  if (!v) return '';
  if (f.type === 'data' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDay(v, true);
  return String(v);
}
const safeUrl = v => { const s = String(v || '').trim(); if (!s) return ''; const u = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s; return /^https?:\/\//i.test(u) ? u : ''; };

const allTags = allTagCounts;
export function tagCounts() {
  const m = new Map();
  for (const p of projects()) for (const t of projTagsOf(p)) m.set(t, (m.get(t) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// ---------- filtri ----------
const F = { q: '', tags: [], ff: {}, open: false };
const filtering = () => !!(F.q.trim() || F.tags.length || Object.values(F.ff).some(Boolean));
function hay(p) {
  const f = p.d.f || {};
  const ns = notesOf(p.id).map(n => (n.d.t || '') + ' ' + mdText(n.d.md || '')).join(' ');
  return norm([p.d.title, p.d.desc, ...projTagsOf(p).map(t => '#' + t), ...Object.values(f), ns].join(' '));
}
function match(p) {
  if (F.tags.length) { const pt = projTagsOf(p); if (!F.tags.every(t => pt.includes(t))) return false; }
  const fs = fields();
  for (const [k, v] of Object.entries(F.ff)) {
    if (!v) continue;
    const fd = fs.find(x => x.id === k);
    if (!fd) continue;
    const pv = String(((p.d.f || {})[k]) ?? '').trim();
    if (v === '__empty') { if (pv) return false; continue; }
    if (v === '__any') { if (!pv) return false; continue; }
    if (fd.type === 'scelta') { if (pv !== v) return false; } else if (!norm(pv).includes(norm(v))) return false;
  }
  const q = norm(F.q).trim();
  if (!q) return true;
  const h = hay(p);
  return q.split(/\s+/).every(t => t.startsWith('#') ? projTagsOf(p).some(x => norm(x).startsWith(t.slice(1))) : h.includes(t));
}
function setF(patch) { Object.assign(F, patch); app.render(); }

// ---------- vista (per dispositivo) ----------
// Dettaglio del progetto a finestra intera (PC), per lavorare sul Kanban delle azioni; scelta ricordata sul dispositivo.
let full = (() => { try { return localStorage.getItem('znk-pfull') === '1'; } catch (e) { return false; } })();
export const isFull = () => full;
function setFull(v) { full = v; try { localStorage.setItem('znk-pfull', v ? '1' : '0'); } catch (e) { /* */ } app.render(); }
let view = (() => { try { return localStorage.getItem('znk-pview') === 'board' ? 'board' : 'list'; } catch (e) { return 'list'; } })();
export const viewMode = () => view;
function setView(v) {
  view = v === 'board' ? 'board' : 'list';
  try { localStorage.setItem('znk-pview', view); } catch (e) { /* */ }
  // Passando al Kanban su PC il dettaglio diventa un pannello laterale: si chiude per non coprire le colonne.
  if (view === 'board' && app.R.proj && app.desk) app.go({ proj: null }); else app.render();
}

// ---------- colonna dell'elenco (PC) / schermata principale (telefono) ----------
function activeHTML() {
  const fs = fields();
  const out = F.tags.map(t => `<button class="chip tag on" data-a="untag" data-tag="${esc(t)}"${tc(t)}>#${esc(t)} ${ic('close')}</button><button class="linkbtn" data-tagall="${esc(t)}" title="Pagine, attività, progetti e riunioni con #${esc(t)}">Vedi ovunque</button>`);
  for (const [k, v] of Object.entries(F.ff)) {
    if (!v) continue;
    const n = (fs.find(f => f.id === k) || {}).name;
    if (!n) continue;
    out.push(`<button class="chip on" data-a="unff" data-k="${esc(k)}">${esc(n)}: ${v === '__empty' ? '(vuoto)' : v === '__any' ? '(compilato)' : esc(v)} ${ic('close')}</button>`);
  }
  return out.length ? out.join('') + '<button class="linkbtn" data-a="clear">Azzera</button>' : '';
}
function filtersHTML() {
  const fs = fields();
  const opt = (k, v, l) => `<option value="${esc(v)}" ${F.ff[k] === v ? 'selected' : ''}>${esc(l)}</option>`;
  const sel = (k, opts) => `<select data-ff="${esc(k)}">${opt(k, '', 'Qualsiasi')}${opts.map(o => opt(k, o, o)).join('')}${opt(k, '__any', '(compilato)')}${opt(k, '__empty', '(vuoto)')}</select>`;
  const show = f => { const h = hiddenOf(f.id); return `<div class="pshow ${f.sub ? 'fsub' : ''}"><span>Mostra</span><div>${(f.opts || []).map(o => `<button class="chip pst ${h.includes(o) ? 'off' : ''} needs-net" data-a="stshow" data-k="${esc(f.id)}" data-o="${esc(o)}" aria-pressed="${!h.includes(o)}" style="--st:${optColor(f, o)}" title="${h.includes(o) ? 'Mostra' : 'Nascondi'} i progetti «${esc(o)}»">${ic(h.includes(o) ? 'eyeoff' : 'eye', 'sm')}${esc(o)}</button>`).join('')}<button class="linkbtn needs-net" data-a="states" data-k="${esc(f.id)}">${ic('pen', 'sm')}Stati e colori</button></div></div>`; };
  return fs.filter(f => f.type !== 'gruppo').map(f => `<label class="${f.sub ? 'fsub' : ''}"><span>${esc(f.name)}</span>${f.type === 'scelta' ? sel(f.id, f.opts || [])
      : `<input data-ff="${esc(f.id)}" type="search" value="${esc(F.ff[f.id] && !F.ff[f.id].startsWith('__') ? F.ff[f.id] : '')}" placeholder="contiene…" autocomplete="off">`}</label>${f.type === 'scelta' ? show(f) : ''}`).join('')
    + '<button class="linkbtn" data-a="fields">' + ic('sliders', 'sm') + 'Gestisci campi</button>';
}
function rowHTML(p) {
  const lf = laneField();
  const st = lf ? (p.d.f || {})[lf.id] : '';
  const sel = app.R.proj === p.id ? 'sel' : '';
  return `<button class="prow ${sel}" data-a="open" data-id="${p.id}">
    <span class="pt"><span class="pdot" style="--pc:${p.d.color || 'var(--line)'}"></span><span class="nm">${esc(title(p))}</span>${chipFor(lf, st)}${ownerMini(p)}${badgeHTML(p.id)}</span>
    ${mdText(p.d.desc) ? `<span class="pd md">${mdPreview(p.d.desc, 2)}</span>` : ''}
  </button>`;
}

export function renderSide(el) {
  if (!migrated && store.canWrite()) { migrated = true; (async () => { for (const p of projects()) await migrateTodos(p.id); })(); }
  const phoneBoard = !app.desk && view === 'board';
  if (!el._shell) {
    el._shell = true;
    el.innerHTML = `
      <div class="topbar">
        <div class="grow" style="padding-left:10px"><div class="apptitle">Progetti</div></div>
        <span class="pvseg" role="group" aria-label="Vista"><button data-a="view" data-v="list" title="Elenco">${ic('list', 'sm')}<span class="lbl">Elenco</span></button><button data-a="view" data-v="board" title="Kanban">${ic('cols', 'sm')}<span class="lbl">Kanban</span></button></span>
        <button class="ib" data-a="giro" aria-label="Giro progetti" title="Giro progetti: fai il punto, uno alla volta, sui progetti che vedi">${ic('meet')}</button>
        <button class="ib needs-net" data-a="new" data-only="desk" aria-label="Nuovo progetto" title="Nuovo progetto">${ic('plus')}</button>
        <button class="ib" data-a="lock" data-only="phone" aria-label="Blocca">${ic('lock')}</button>
        <button class="ib" data-only="desk" data-fold="list" aria-label="Nascondi l'elenco" title="Nascondi l'elenco (Ctrl+\\)">${ic('panel')}</button>
      </div>
      <div class="ptop">
        <div class="pfindrow"><label class="tfind">${ic('search', 'sm')}<input id="pFind" type="search" placeholder="Cerca nei progetti o #tag" aria-label="Cerca nei progetti" autocomplete="off"></label>
          <button class="ib" data-a="ftoggle" aria-label="Filtri per campi" title="Filtri per campi">${ic('filter')}</button>
          <button class="ib phidbtn" data-a="hidtoggle" hidden></button></div>
        <div class="pfilters"></div>
        <div class="pactive"></div>
        <div class="pcount"></div>
      </div>
      <div class="pbody"></div>
      <button class="fab needs-net" data-a="new" data-only="phone">${ic('plus')}Progetto</button>`;
    bindSide(el);
  }
  const vis = projects().filter(p => match(p) && shown(p));
  const all = projects();
  $$('.pvseg button', el).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === view)));
  const fi = $('#pFind', el);
  if (document.activeElement !== fi && fi.value !== F.q) fi.value = F.q;
  const hn = hidNames(), hb = $('[data-a=hidtoggle]', el);
  hb.hidden = !hn.length;
  if (hn.length) {
    const lab = hn.map(o => '«' + o + '»').join(', ');
    const t = showHid ? `Progetti ${lab} visibili: tocca per nasconderli` : `Progetti ${lab} nascosti: tocca per vederli`;
    const k = (showHid ? 'on' : 'off') + t;
    if (hb._k !== k) { hb._k = k; hb.innerHTML = ic(showHid ? 'archive' : 'archiveoff'); hb.title = t; hb.setAttribute('aria-label', t); hb.setAttribute('aria-pressed', String(showHid)); hb.classList.toggle('on', showHid); }
  }
  const nf = Object.values(F.ff).filter(Boolean).length;
  const tb = $('[data-a=ftoggle]', el);
  tb.classList.toggle('on', F.open || nf > 0);
  tb.setAttribute('aria-expanded', String(F.open));
  const pf = $('.pfilters', el);
  pf.hidden = !F.open;
  const ae = document.activeElement;
  if (F.open && !(pf.contains(ae) && ae.matches('input,select'))) pf.innerHTML = filtersHTML();
  $('.pactive', el).innerHTML = activeHTML();
  $('.pcount', el).textContent = filtering() || anyHidden() ? `${vis.length} di ${all.length} progetti` : (all.length ? `${all.length} ${all.length === 1 ? 'progetto' : 'progetti'}` : '');
  el.classList.toggle('pboard-on', phoneBoard);
  const body = $('.pbody', el);
  if (phoneBoard) { boardInto(body, vis); return; }
  body._board = false;
  if (app.desk && view === 'board') {
    body.innerHTML = '<p class="muted phint">Le schede sono nel Kanban a destra. Ricerca, tag e filtri valgono anche lì.</p>';
    return;
  }
  const sc = body.scrollTop;
  body.innerHTML = !all.length ? `<div class="empty"><b>Nessun progetto</b>Crea il primo progetto con il pulsante +.<br><br><button class="btn primary needs-net" data-a="new">${ic('plus', 'sm')}Nuovo progetto</button></div>`
    : !vis.length ? (filtering() ? '<div class="empty"><b>Nessun progetto corrisponde</b>Prova un\'altra parola o togli qualche filtro.</div>'
      : '<div class="empty"><b>Tutti i progetti sono in stati nascosti</b>Tocca l\'icona barrata accanto all\'imbuto per vederli.</div>')
      : vis.map(rowHTML).join('');
  body.scrollTop = sc;
}

function bindSide(el) {
  el.addEventListener('click', e => {
    if (el._swallow) { el._swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (commonAction(b, el)) return;
  });
  const fi = $('#pFind', el);
  const apply = debounce(() => setF({ q: fi.value }), 150);
  fi.addEventListener('input', apply);
  fi.addEventListener('keydown', e => { if (e.key === 'Escape' && fi.value) { e.stopPropagation(); fi.value = ''; setF({ q: '' }); } });
  el.addEventListener('change', e => {
    const t = e.target.closest('[data-ff]');
    if (t) { F.ff = { ...F.ff, [t.dataset.ff]: t.value.trim() }; app.render(); return; }
    if (e.target.id === 'pLaneBy') setLaneBy(e.target.value);
  });
  el.addEventListener('keydown', e => { const t = e.target.closest('input[data-ff]'); if (t && e.key === 'Enter') t.blur(); });
  bindDrag(el);
}

/** Azioni comuni a elenco, colonne e telefono. */
function commonAction(b, el) {
  const id = b.dataset.id || (b.closest('[data-id]') || {}).dataset?.id;
  switch (b.dataset.a) {
    case 'open': app.go({ view: 'projects', proj: id }); return true;
    case 'giro': import('./giro.js').then(g => g.openSetup({ pids: projects().filter(p => match(p) && shown(p)).map(p => p.id), fromProjects: filtering() || anyHidden() })); return true;
    case 'new': {
      // Telefono, Kanban: il pulsante aggiunge nella colonna in vista.
      const cur = !app.desk && view === 'board' && $('.lanechips .tab[aria-selected="true"]', el);
      newProject(cur ? cur.dataset.lane : undefined); return true;
    }
    case 'new-in': newProject(b.dataset.lane); return true;
    case 'view': setView(b.dataset.v); return true;
    case 'lock': app.lock(); return true;
    case 'tag': setF({ tags: F.tags.includes(b.dataset.tag) ? F.tags.filter(x => x !== b.dataset.tag) : [...F.tags, b.dataset.tag] }); return true;
    case 'tagcolors': manageTagColors(allTags()); return true;
    case 'untag': setF({ tags: F.tags.filter(x => x !== b.dataset.tag) }); return true;
    case 'unff': { const ff = { ...F.ff }; delete ff[b.dataset.k]; setF({ ff }); return true; }
    case 'clear': { const fi = $('#pFind'); if (fi) fi.value = ''; setF({ q: '', tags: [], ff: {} }); return true; }
    case 'ftoggle': setF({ open: !F.open }); return true;
    case 'fields': manageFields(); return true;
    case 'stshow': setHidden(b.dataset.k, b.dataset.o, b.getAttribute('aria-pressed') === 'true'); return true;
    case 'unhide': setHidden(b.dataset.k, b.dataset.o, false); return true;
    case 'hidtoggle': showHid = !showHid; try { localStorage.setItem('znk-pshowhid', showHid ? '1' : '0'); } catch (e) { /* */ } app.render(); return true;
    case 'states': { const k = b.dataset.k || (laneField() || {}).id; if (k) manageStates(k); return true; }
    case 'lane-jump': { const ln = $(`.plane[data-lane="${CSS.escape(b.dataset.lane)}"]`, el); if (ln) ln.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' }); return true; }
  }
  return false;
}

// ---------- Kanban ----------
function setLaneBy(fid) { if (store.canWrite()) store.update('settings', d => { d.projLaneBy = fid; }); }
function cardHTML(p, lf) {
  const f = p.d.f || {};
  const n = notesOf(p.id);
  const extra = valueFields().filter(x => x !== lf && x.type !== 'scelta' && f[x.id]).slice(0, 2);
  const sel = app.R.proj === p.id ? 'sel' : '';
  return `<div class="pcard ${sel}" data-a="open" data-id="${p.id}" tabindex="0" role="button" aria-label="${esc(title(p))}">
    <span class="handle pgrab" data-a="drag" aria-label="Trascina per cambiare ${esc(lf.name.toLowerCase())}">${ic('drag')}</span>
    <span class="pt"><span class="pdot" style="--pc:${p.d.color || 'var(--line)'}"></span><span class="nm">${esc(title(p))}</span>${ownerMini(p)}${badgeHTML(p.id)}</span>
    ${mdText(p.d.desc) ? `<span class="pd md">${mdPreview(p.d.desc, 2)}</span>` : ''}
    <span class="pfoot">${n.length ? `<span title="Note e idee">${ic('bulb', 'sm')}${n.length}</span>` : ''}${extra.map(x => `<span title="${esc(x.name)}">${esc(fieldText(x, f[x.id]))}</span>`).join('')}</span>
  </div>`;
}
function boardHTML(vis) {
  const lf = laneField();
  if (!lf) return `<div class="empty" style="margin:auto"><b>Serve un campo «scelta»</b>Le colonne del Kanban seguono un campo di tipo scelta, come Stato.<br><br><button class="btn primary needs-net" data-a="fields">Gestisci campi</button></div>`;
  const lanes = [...(lf.opts || []).filter(o => !hidNow(lf).includes(o)), ''];
  const inLane = l => vis.filter(p => { const v = (p.d.f || {})[lf.id] || ''; return l ? v === l : !(lf.opts || []).includes(v); });
  return lanes.map(l => {
    const cs = inLane(l);
    if (!l && !cs.length && (filtering() || anyHidden())) return '';
    return `<section class="lane plane" data-lane="${esc(l)}" style="--st:${l ? optColor(lf, l) : 'var(--muted)'}">
      <header class="lane-h"><h3><span class="pstat" style="--st:${l ? optColor(lf, l) : 'var(--muted)'}">${esc(l || 'Senza ' + lf.name.toLowerCase())}</span></h3><span class="cnt">${cs.length || ''}</span></header>
      <div class="lane-body" data-lanebody="${esc(l)}">${cs.map(p => cardHTML(p, lf)).join('') || `<div class="lane-empty">${filtering() ? 'Nessun progetto corrisponde.' : 'Trascina qui un progetto.'}</div>`}</div>
      <div class="lane-add end needs-net"><button class="linkbtn" data-a="new-in" data-lane="${esc(l)}">${ic('plus', 'sm')}Aggiungi progetto</button></div>
    </section>`;
  }).join('');
}
function laneCtlHTML(vis) {
  const ch = choiceFields();
  const lf = laneField();
  const nh = lf ? hidNow(lf).length : 0;
  return `${ch.length > 1 ? `<label class="planeby">Colonne per <select id="pLaneBy" class="needs-net">${ch.map(f => `<option value="${esc(f.id)}" ${lf && f.id === lf.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
    ${lf ? `<button class="btn ghost small needs-net" data-a="states" data-k="${esc(lf.id)}">${ic('sliders', 'sm')}${esc(lf.name)}: colori e visibilità${nh ? ` · ${nh} ${nh === 1 ? 'nascosto' : 'nascosti'}` : ''}</button>` : ''}
    <span class="muted">${vis.length} ${vis.length === 1 ? 'progetto' : 'progetti'}${lf ? ` · trascina una scheda per cambiare ${esc(lf.name.toLowerCase())}` : ''}</span>`;
}
/** Disegna le colonne dentro «host» conservando gli scorrimenti. */
function boardInto(host, vis) {
  if (D && D.started) { pendingRender = true; return; }
  if (!host._board) {
    host._board = true;
    host.innerHTML = '<div class="planectl"></div><div class="lanechips" data-only="phone"></div><div class="board pboard"></div>';
    $('.board', host).addEventListener('scroll', debounce(() => markChip(host), 80), { passive: true });
  }
  const board = $('.board', host);
  const keepX = board.scrollLeft, keepY = {};
  $$('.lane-body', board).forEach(b => { keepY[b.dataset.lanebody] = b.scrollTop; });
  $('.planectl', host).innerHTML = laneCtlHTML(vis);
  const lf = laneField();
  $('.lanechips', host).innerHTML = lf ? [...(lf.opts || []).filter(o => !hidNow(lf).includes(o)), ''].map(l => `<button class="tab" data-a="lane-jump" data-lane="${esc(l)}">${esc(l || 'Senza ' + lf.name.toLowerCase())}</button>`).join('') : '';
  board.innerHTML = boardHTML(vis);
  board.scrollLeft = keepX;
  $$('.lane-body', board).forEach(b => { if (keepY[b.dataset.lanebody]) b.scrollTop = keepY[b.dataset.lanebody]; });
  markChip(host);
}
function markChip(host) {
  if (app.desk) return;
  const board = $('.board', host);
  const lanes = board ? $$('.lane', board) : [];
  if (!lanes.length) return;
  const x = board.getBoundingClientRect().left + 20;
  let best = lanes[0], bd = Infinity;
  for (const ln of lanes) { const dd = Math.abs(ln.getBoundingClientRect().left - x); if (dd < bd) { bd = dd; best = ln; } }
  $$('.lanechips .tab', host).forEach(b => b.setAttribute('aria-selected', String(b.dataset.lane === best.dataset.lane)));
}

/** PC: area di lavoro con le colonne. */
export function renderBoard(el) {
  if (!el._bound) {
    el._bound = true;
    el.addEventListener('click', e => {
      if (el._swallow) { el._swallow = false; e.preventDefault(); e.stopPropagation(); return; }
      const b = e.target.closest('[data-a]');
      if (b) commonAction(b, el);
    });
    el.addEventListener('change', e => { if (e.target.id === 'pLaneBy') setLaneBy(e.target.value); });
    el.addEventListener('keydown', e => { const c = e.target.closest('.pcard'); if (c && e.key === 'Enter') { e.preventDefault(); app.go({ proj: c.dataset.id }); } });
    el.addEventListener('wheel', e => {
      const b = $('.board', el);
      if (!b || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const body = e.target.closest('.lane-body');
      if (body && body.scrollHeight > body.clientHeight) return;
      if (b.scrollWidth > b.clientWidth) { b.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
    bindDrag(el);
  }
  boardInto(el, projects().filter(p => match(p) && shown(p)));
}

// Trascinamento delle schede tra le colonne (puntatore: mouse, dito sulla maniglia, penna).
let D = null;
let pendingRender = false;
function bindDrag(el) {
  const clear = () => $$('.drop-before,.drop-end,.drop-lane', el).forEach(x => x.classList.remove('drop-before', 'drop-end', 'drop-lane'));
  let raf = 0;
  const tick = () => {
    raf = 0;
    if (!D || !D.started) return;
    const b = $('.board', el); if (!b) return;
    const r = b.getBoundingClientRect();
    const edge = Math.min(70, r.width / 5);
    let moved = false;
    if (D.x < r.left + edge) { b.scrollLeft -= Math.ceil((r.left + edge - D.x) / 4); moved = true; }
    else if (D.x > r.right - edge) { b.scrollLeft += Math.ceil((D.x - r.right + edge) / 4); moved = true; }
    if (moved) { target(); raf = requestAnimationFrame(tick); }
  };
  const start = () => {
    D.started = true;
    const r = D.el.getBoundingClientRect();
    D.dx = D.x0 - r.left; D.dy = D.y0 - r.top;
    const g = D.el.cloneNode(true);
    g.classList.add('drag-ghost');
    g.style.width = r.width + 'px';
    document.body.appendChild(g);
    D.ghost = g;
    D.el.classList.add('drag-src');
    el.classList.add('dragging-on');
    try { el.setPointerCapture(D.pid); } catch (e) { /* */ }
  };
  const target = () => {
    clear();
    D.ghost.style.transform = `translate(${D.x - D.dx}px, ${D.y - D.dy}px)`;
    const under = document.elementFromPoint(D.x, D.y);
    let lane = under && under.closest('.plane');
    const lanes = $$('.plane', el);
    if (!lane) {
      let bd = Infinity;
      for (const ln of lanes) { const rc = ln.getBoundingClientRect(); const dd = D.x < rc.left ? rc.left - D.x : D.x > rc.right ? D.x - rc.right : 0; if (dd < bd) { bd = dd; lane = ln; } }
    }
    if (!lane) { D.target = null; return; }
    lane.classList.add('drop-lane');
    const rows = $$('.lane-body > .pcard', lane).filter(x => x !== D.el);
    const before = rows.find(x => { const rc = x.getBoundingClientRect(); return D.y < rc.top + rc.height / 2; });
    if (before) before.classList.add('drop-before'); else { const body = $('.lane-body', lane); if (body) body.classList.add('drop-end'); }
    D.target = { lane: lane.dataset.lane, before: before ? before.dataset.id : null };
  };
  el.addEventListener('pointerdown', e => {
    if (S.offline || D || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = e.target.closest('[data-a=drag]');
    let src = h ? h.closest('.pcard') : null;
    if (!src && e.pointerType === 'mouse' && !e.target.closest('button,input,a,select,textarea')) src = e.target.closest('.pcard');
    if (!src) return;
    if (h) e.preventDefault();
    D = { el: src, id: src.dataset.id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, started: false };
    if (h) { start(); target(); }
  });
  el.addEventListener('pointermove', e => {
    if (!D || e.pointerId !== D.pid) return;
    D.x = e.clientX; D.y = e.clientY;
    if (!D.started) { if (Math.hypot(D.x - D.x0, D.y - D.y0) < 6) return; start(); }
    e.preventDefault();
    target();
    if (!raf) raf = requestAnimationFrame(tick);
  });
  const end = async e => {
    if (!D || (e && e.pointerId !== D.pid)) return;
    const d = D;
    D = null;
    if (!d.started) return;
    if (e && e.type === 'pointerup') el._swallow = true;
    setTimeout(() => { el._swallow = false; }, 0);
    clear();
    d.ghost.remove();
    d.el.classList.remove('drag-src');
    el.classList.remove('dragging-on');
    if (e && e.type === 'pointerup' && d.target && store.canWrite()) await dropCard(d.id, d.target);
    if (pendingRender) { pendingRender = false; app.render(); }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
async function dropCard(id, { lane, before }) {
  const p = store.get(id);
  const lf = laneField();
  if (!p || !lf) return;
  const laneOf = x => { const v = (x.d.f || {})[lf.id] || ''; return (lf.opts || []).includes(v) ? v : ''; };
  const curLane = laneOf(p);
  const order = projects().filter(x => x.id !== id);
  let sort = p.sort;
  if (before) {
    const i = order.findIndex(x => x.id === before);
    if (i >= 0) sort = i > 0 ? (order[i - 1].sort + order[i].sort) / 2 : order[i].sort - 1000;
  } else {
    const same = order.filter(x => laneOf(x) === lane);
    if (same.length) { const last = same[same.length - 1]; const next = order[order.indexOf(last) + 1]; sort = next ? (last.sort + next.sort) / 2 : last.sort + 1000; }
  }
  if (lane !== curLane) {
    const old = structuredClone(p.d);
    const nd = structuredClone(p.d);
    nd.f = { ...(nd.f || {}), [lf.id]: lane };
    await store.save(id, { d: nd, sort });
    toast(`«${title(p)}» → ${lane || 'senza ' + lf.name.toLowerCase()}`, 'Annulla', () => store.save(id, { d: old, sort: p.sort }));
  } else if (sort !== p.sort) await store.batch([{ id, sort }]);
}

// ---------- creare, duplicare, eliminare ----------
export function newProject(lane) {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  const f = {};
  const lf = laneField();
  if (lane !== undefined && lf) f[lf.id] = lane;
  else if (lf && lf.opts && lf.opts.length && F.ff[lf.id] && !F.ff[lf.id].startsWith('__')) f[lf.id] = F.ff[lf.id];
  else if (lf && lf.opts && lf.opts.length) f[lf.id] = lf.opts[0];
  const first = projects()[0];
  const id = store.create('project', null, { title: '', desc: '', tags: [...F.tags], color: '', f }, { sort: first ? first.sort - 1000 : 1000 });
  focusTitle = id;
  app.go({ view: 'projects', proj: id });
}
async function duplicate(id) {
  const p = store.get(id);
  if (!p || !store.canWrite()) return;
  const nid = store.create('project', null, { ...structuredClone(p.d), title: title(p) + ' (copia)' }, { sort: p.sort + 1 });
  for (const n of notesOf(id)) store.create('pnote', nid, structuredClone(n.d), { sort: n.sort });
  app.go({ proj: nid });
  toast('Progetto duplicato');
}
async function removeProject(id) {
  const p = store.get(id);
  if (!p || !store.canWrite()) return;
  const n = notesOf(id).length;
  if (!await confirmDialog('Eliminare il progetto?', `«${esc(title(p))}»${n ? ` e le sue ${n} note e idee` : ''} finiscono nel cestino del Diario, da cui puoi ripristinarli.`, { ok: 'Elimina', danger: true })) return;
  await store.trash(id);
  app.go({ proj: null });
  toast('Progetto nel cestino', 'Annulla', () => store.restore(id));
}

// ---------- campi condivisi ----------
function fieldForm(f = {}) {
  return `<form class="pfform">
    <label class="flab">Nome</label><input class="field-in" name="name" value="${esc(f.name || '')}" placeholder="es. Cliente, Budget, Scadenza" autocomplete="off" maxlength="40">
    <label class="flab">Tipo</label><select class="field-in" name="type" ${f.id ? 'disabled' : ''}>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${(f.type || 'testo') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <div class="popts" ${(f.type || 'testo') === 'scelta' ? '' : 'hidden'}><label class="flab">Scelte possibili (una per riga)</label><textarea class="field-in" name="opts" rows="4" placeholder="Idea&#10;In corso&#10;Concluso">${esc((f.opts || []).join('\n'))}</textarea></div>
    ${f.id ? '' : (() => { const tops = fields().filter(x => !x.sub); return tops.length ? `<div class="pparent"><label class="flab">Dentro il gruppo</label><select class="field-in" name="parent"><option value="">Nessuno (campo principale)</option>${tops.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>` : ''; })()}
    <p class="muted" style="font-size:13px">${f.id ? 'Le modifiche valgono per tutti i progetti.' : 'Il campo compare vuoto in tutti i progetti ed entra subito in ricerca e filtri.'}</p>
    <div class="err"></div>
    <div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">${f.id ? 'Salva' : 'Aggiungi'}</button></div></form>`;
}
function readFieldForm(el, f) {
  const fd = new FormData($('form', el));
  const name = String(fd.get('name') || '').trim().slice(0, 40);
  const type = f && f.id ? f.type : String(fd.get('type') || 'testo');
  const opts = [...new Set(String(fd.get('opts') || '').split(/\n/).map(s => s.trim().slice(0, 40)).filter(Boolean))];
  if (!name) return { err: 'Scrivi il nome del campo.' };
  if (fields().some(x => x.id !== (f && f.id) && norm(x.name) === norm(name))) return { err: 'Esiste già un campo con questo nome.' };
  if (type === 'scelta' && !opts.length) return { err: 'Scrivi almeno una scelta.' };
  return { name, type, opts, parent: type === 'gruppo' ? '' : String(fd.get('parent') || '') };
}
export function newField() {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  const el = sheet(`<h3>Nuovo campo</h3>${fieldForm()}`, { label: 'Nuovo campo' });
  $('[name=type]', el).addEventListener('change', e => { $('.popts', el).hidden = e.target.value !== 'scelta'; const pp = $('.pparent', el); if (pp) pp.hidden = e.target.value === 'gruppo'; });
  $('form', el).addEventListener('submit', e => {
    e.preventDefault();
    const r = readFieldForm(el);
    if (r.err) { $('.err', el).textContent = r.err; return; }
    const f = { id: uuid().slice(0, 12), name: r.name, type: r.type };
    if (r.type === 'scelta') f.opts = r.opts;
    const list = [...fields()];
    const pi = r.parent ? list.findIndex(x => x.id === r.parent) : -1;
    if (pi >= 0) {
      // In fondo al gruppo scelto.
      let at = pi + 1;
      while (at < list.length && list[at].sub) at++;
      list.splice(at, 0, { ...f, sub: true });
    } else list.push(f);
    // Dalla 1.16.0 la tecnologia era un campo fisso: un nuovo campo di testo con lo stesso nome ne riprende i valori.
    if (norm(r.name) === 'tecnologia' && r.type === 'testo') for (const p of projects()) if (p.d.tech) store.update(p.id, d => { d.f = { ...(d.f || {}), [f.id]: d.tech }; delete d.tech; });
    if (saveFields(list)) { closeOverlay(); toast(r.type === 'gruppo' ? `Gruppo «${r.name}» creato: sposta i campi sotto e rientrali` : `Campo «${r.name}» aggiunto a tutti i progetti`); }
  });
}
function editField(fid) {
  const f = fields().find(x => x.id === fid);
  if (!f) return;
  const el = sheet(`<h3>Modifica campo</h3>${fieldForm(f)}`, { label: 'Modifica campo' });
  $('form', el).addEventListener('submit', async e => {
    e.preventDefault();
    const r = readFieldForm(el, f);
    if (r.err) { $('.err', el).textContent = r.err; return; }
    const nf = { ...f, name: r.name };
    // Scelte rinominate al loro posto (stesso numero di righe): i valori dei progetti seguono il nuovo nome.
    const ren = {};
    if (f.type === 'scelta') {
      nf.opts = r.opts;
      if ((f.opts || []).length === r.opts.length) f.opts.forEach((o, i) => { if (o !== r.opts[i]) ren[o] = r.opts[i]; });
    }
    if (Object.keys(ren).length) { renameKeys(nf, ren); renameHidden(fid, ren); }
    if (!saveFields(fields().map(x => x.id === fid ? nf : x))) return;
    if (Object.keys(ren).length) for (const p of projects()) { const v = (p.d.f || {})[fid]; if (v && ren[v] !== undefined) store.update(p.id, d => { d.f = { ...(d.f || {}), [fid]: ren[v] }; }); }
    closeOverlay();
    manageFields();
  });
}
async function deleteField(fid) {
  const f = fields().find(x => x.id === fid);
  if (!f) return;
  const used = projects().filter(p => (p.d.f || {})[fid]);
  if (!await confirmDialog(`Eliminare il campo «${esc(f.name)}»?`, `${f.type === 'gruppo' ? 'Il gruppo sparisce da tutti i progetti; i suoi campi restano, al primo livello' : 'Il campo sparisce da tutti i progetti'}${used.length ? `, insieme ai valori scritti in ${used.length} ${used.length === 1 ? 'progetto' : 'progetti'}` : ''}.`, { ok: 'Elimina', danger: true })) { manageFields(); return; }
  const all = fields(), at = all.findIndex(x => x.id === fid);
  const kidIds = new Set(); for (let k = at + 1; k < all.length && all[k].sub; k++) kidIds.add(all[k].id);
  if (!saveFields(all.filter(x => x.id !== fid).map(x => kidIds.has(x.id) ? { ...x, sub: false } : x))) return;
  for (const p of used) store.update(p.id, d => { const nf = { ...(d.f || {}) }; delete nf[fid]; d.f = nf; });
  if (F.ff[fid]) { const ff = { ...F.ff }; delete ff[fid]; F.ff = ff; }
  toast(`Campo «${f.name}» eliminato`);
  manageFields();
}
// Blocchi per lo spostamento: un campo principale si porta dietro i suoi figli.
function blockAt(list, i) { let e = i + 1; while (e < list.length && list[e].sub) e++; return [i, e]; }
function moveField(id, dir) {
  const list = [...fields()];
  const i = list.findIndex(x => x.id === id);
  if (i < 0) return false;
  const f = list[i];
  if (f.sub) {
    // Un figlio si sposta solo tra i figli dello stesso gruppo (per uscirne si toglie il rientro).
    const j = i + dir;
    if (j < 0 || j >= list.length || !list[j].sub) return false;
    [list[i], list[j]] = [list[j], list[i]];
    return saveFields(list);
  }
  const [s0, e0] = blockAt(list, i);
  const block = list.slice(s0, e0);
  const rest = [...list.slice(0, s0), ...list.slice(e0)];
  const tops = rest.map((x, k) => x.sub ? -1 : k).filter(k => k >= 0);
  let at;
  if (dir < 0) { const prev = tops.filter(k => k < s0); if (!prev.length) return false; at = prev[prev.length - 1]; }
  else { const next = tops.filter(k => k >= s0); if (!next.length) return false; at = blockAt(rest, next[0])[1]; }
  rest.splice(at, 0, ...block);
  return saveFields(rest);
}
function indentField(id, on) {
  const list = [...fields()];
  const i = list.findIndex(x => x.id === id);
  if (i < 0) return false;
  if (on) {
    if (i === 0 || list[i].type === 'gruppo' || (list[i + 1] && list[i + 1].sub)) return false;
    list[i] = { ...list[i], sub: true };
  } else {
    // Esce dal gruppo e va subito dopo l'ultimo campo del gruppo, così non si prende i fratelli come figli.
    const f = { ...list[i], sub: false };
    list.splice(i, 1);
    let at = i;
    while (at < list.length && list[at].sub) at++;
    list.splice(at, 0, f);
  }
  return saveFields(list);
}
export function manageFields() {
  const fs = fields();
  const ps = projects();
  const tops = fs.filter(x => !x.sub);
  const row = (f, i) => {
    const kids = !f.sub && fs[i + 1] && fs[i + 1].sub;
    const tIdx = tops.indexOf(f);
    const canUp = f.sub ? !!(fs[i - 1] && fs[i - 1].sub) : tIdx > 0;
    const canDown = f.sub ? !!(fs[i + 1] && fs[i + 1].sub) : tIdx < tops.length - 1;
    const canIn = !f.sub && i > 0 && f.type !== 'gruppo' && !kids;
    const info = f.type === 'gruppo' ? `Gruppo · ${fieldTree(fs).find(n => n.f === f).kids.length} campi`
      : `${TYPES[f.type]}${f.type === 'scelta' ? ' · ' + esc((f.opts || []).join(', ')) : ''} · compilato in ${ps.filter(p => (p.d.f || {})[f.id]).length} di ${ps.length}`;
    return `<div class="pfrow ${f.sub ? 'sub' : ''} ${f.type === 'gruppo' ? 'grp' : ''}">
      <div class="grow"><b>${esc(f.name)}</b><small>${info}</small></div>
      ${f.sub ? `<button class="ib needs-net" data-f="out" data-id="${f.id}" aria-label="Togli il rientro" title="Togli dal gruppo">${ic('back', 'sm')}</button>`
        : `<button class="ib needs-net" data-f="in" data-id="${f.id}" aria-label="Rientra nel gruppo sopra" title="Metti nel gruppo del campo sopra" ${canIn ? '' : 'disabled'}>${ic('fwd', 'sm')}</button>`}
      <button class="ib needs-net" data-f="up" data-id="${f.id}" aria-label="Sposta su" ${canUp ? '' : 'disabled'}>${ic('up', 'sm')}</button>
      <button class="ib needs-net" data-f="down" data-id="${f.id}" aria-label="Sposta giù" ${canDown ? '' : 'disabled'}>${ic('down', 'sm')}</button>
      ${f.type === 'scelta' ? `<button class="ib needs-net" data-f="states" data-id="${f.id}" aria-label="Scelte, colori e visibilità" title="Scelte, colori e visibilità">${ic('eye', 'sm')}</button>` : ''}
      <button class="ib needs-net" data-f="edit" data-id="${f.id}" aria-label="Modifica">${ic('pen', 'sm')}</button>
      <button class="ib needs-net" data-f="del" data-id="${f.id}" aria-label="Elimina">${ic('trash', 'sm')}</button></div>`;
  };
  const el = sheet(`<h3>Campi dei progetti</h3>
    <p class="muted" style="font-size:13px">Valgono per tutti i progetti, nello stesso ordine. Con il rientro (→) un campo entra nel gruppo del campo sopra e nel dettaglio compare nel suo riquadro. Titolo, descrizione, tag e note ci sono sempre.</p>
    <div class="pflist">${fs.length ? fs.map(row).join('') : '<p class="muted">Nessun campo.</p>'}</div>
    <div class="row-end"><button class="btn ghost" data-f="new">${ic('plus', 'sm')}Nuovo campo</button><button class="btn primary" data-close>Fatto</button></div>`, { label: 'Campi dei progetti', wide: true });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-f]');
    if (!b || b.disabled) return;
    const id = b.dataset.id;
    if (b.dataset.f === 'new') { closeOverlay(); newField(); return; }
    if (!store.canWrite()) return;
    if (b.dataset.f === 'edit') { editField(id); return; }
    if (b.dataset.f === 'states') { manageStates(id, manageFields); return; }
    if (b.dataset.f === 'del') { deleteField(id); return; }
    const ok = b.dataset.f === 'in' ? indentField(id, true) : b.dataset.f === 'out' ? indentField(id, false) : moveField(id, b.dataset.f === 'up' ? -1 : 1);
    if (ok) setTimeout(manageFields, 30);
  });
}

// ---------- scelte (stati): aggiungere, rinominare, colori, nascondere ----------
/** Rinomina le chiavi dei colori di un campo scelta. */
function renameKeys(f, ren) {
  if (!f.colors) return;
  const c = {};
  for (const [k, v] of Object.entries(f.colors)) c[ren[k] !== undefined ? ren[k] : k] = v;
  f.colors = c;
}
function renameHidden(fid, ren) {
  const h = hiddenOf(fid);
  if (!h.some(o => ren[o] !== undefined) || !store.canWrite()) return;
  store.update('settings', d => { d.projHide = { ...(d.projHide || {}), [fid]: h.map(o => ren[o] !== undefined ? ren[o] : o) }; });
}
function patchField(fid, fn) {
  const list = fields().map(x => x.id === fid ? structuredClone(x) : x);
  const f = list.find(x => x.id === fid);
  if (!f || fn(f) === false) return false;
  return saveFields(list);
}
export function manageStates(fid, back) {
  const f = fields().find(x => x.id === fid && x.type === 'scelta');
  if (!f) return;
  const opts = f.opts || [];
  const hid = hiddenOf(fid);
  const ps = projects();
  const cnt = o => ps.filter(p => (p.d.f || {})[fid] === o).length;
  const again = () => setTimeout(() => manageStates(fid, back), 30);
  const row = (o, i) => {
    const h = hid.includes(o);
    return `<div class="pfrow pstrow ${h ? 'hid' : ''}" data-o="${esc(o)}">
      <button class="pstsw needs-net" data-s="color" style="--st:${optColor(f, o)}" aria-label="Colore di ${esc(o)}" title="Cambia colore"></button>
      <input class="pstname needs-net" value="${esc(o)}" maxlength="40" aria-label="Nome" autocomplete="off" enterkeyhint="done">
      <small class="pstn" title="Progetti in questo stato">${cnt(o)}</small>
      <button class="ib needs-net ${h ? '' : 'on'}" data-s="vis" aria-pressed="${!h}" aria-label="${h ? 'Mostra' : 'Nascondi'} i progetti «${esc(o)}»" title="${h ? 'Nascosti: tocca per mostrarli' : 'Visibili: tocca per nasconderli'}">${ic(h ? 'eyeoff' : 'eye', 'sm')}</button>
      <button class="ib needs-net" data-s="up" aria-label="Sposta su" ${i ? '' : 'disabled'}>${ic('up', 'sm')}</button>
      <button class="ib needs-net" data-s="down" aria-label="Sposta giù" ${i < opts.length - 1 ? '' : 'disabled'}>${ic('down', 'sm')}</button>
      <button class="ib needs-net" data-s="del" aria-label="Elimina">${ic('trash', 'sm')}</button></div>`;
  };
  const el = sheet(`<h3>${esc(f.name)}</h3>
    <p class="muted" style="font-size:13px">Scelte possibili, nell'ordine delle colonne del Kanban. Il pallino cambia il colore dell'etichetta, l'occhio mostra o nasconde i progetti in quello stato (in elenco e nel Kanban). Per rinominare scrivi sul nome.</p>
    <div class="pflist">${opts.map(row).join('') || '<p class="muted">Nessuna scelta.</p>'}</div>
    <form class="pstadd needs-net"><input class="field-in" name="o" placeholder="Nuovo stato, poi Invio" maxlength="40" autocomplete="off" enterkeyhint="done" aria-label="Nuovo stato"><button class="btn ghost">${ic('plus', 'sm')}Aggiungi</button></form>
    <p class="err" role="alert"></p>
    <div class="row-end">${back ? `<button class="btn ghost" data-s="back">${ic('back', 'sm')}Campi</button>` : ''}<button class="btn primary" data-close>Fatto</button></div>`, { label: f.name, wide: true });
  const err = m => { $('.err', el).textContent = m; };
  $('.pstadd', el).addEventListener('submit', e => {
    e.preventDefault();
    const v = e.target.o.value.trim().slice(0, 40);
    if (!v) return;
    if (opts.some(o => norm(o) === norm(v))) { err(`«${v}» c'è già.`); return; }
    if (!store.canWrite()) { err('Offline: sola lettura.'); return; }
    // Un nuovo stato prende il primo colore non ancora usato.
    const used = new Set(opts.map((o, i) => (f.colors || {})[o] || AUTO_KEYS[i % AUTO_KEYS.length]));
    const col = (ST_COLORS.find(([k]) => !used.has(k)) || ST_COLORS[0])[0];
    if (patchField(fid, x => { x.opts = [...(x.opts || []), v]; x.colors = { ...(x.colors || {}), [v]: col }; })) again();
  });
  const rename = async inp => {
    const o = inp.closest('[data-o]').dataset.o;
    const v = inp.value.trim().slice(0, 40);
    if (v === o) return;
    if (!v || opts.some(x => x !== o && norm(x) === norm(v))) { inp.value = o; err(v ? `«${v}» c'è già.` : 'Il nome non può essere vuoto.'); return; }
    if (!store.canWrite()) { inp.value = o; err('Offline: sola lettura.'); return; }
    const ren = { [o]: v };
    if (!patchField(fid, x => { x.opts = x.opts.map(y => y === o ? v : y); renameKeys(x, ren); })) return;
    renameHidden(fid, ren);
    for (const p of ps) if ((p.d.f || {})[fid] === o) store.update(p.id, d => { d.f = { ...(d.f || {}), [fid]: v }; });
    if (F.ff[fid] === o) F.ff = { ...F.ff, [fid]: v };
    toast(`«${o}» rinominato in «${v}»`);
    again();
  };
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.pstname')) { e.preventDefault(); e.target.blur(); } });
  el.addEventListener('focusout', e => { if (e.target.matches('.pstname')) rename(e.target); });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-s]');
    if (!b || b.disabled) return;
    if (b.dataset.s === 'back') { closeOverlay(); back(); return; }
    if (!store.canWrite()) { err('Offline: sola lettura.'); return; }
    const o = b.closest('[data-o]').dataset.o;
    const i = opts.indexOf(o);
    switch (b.dataset.s) {
      case 'vis': setHidden(fid, o, !hid.includes(o)); again(); return;
      case 'up': case 'down': {
        const j = i + (b.dataset.s === 'up' ? -1 : 1);
        if (patchField(fid, x => { const a = [...x.opts]; [a[i], a[j]] = [a[j], a[i]]; x.opts = a; })) again();
        return;
      }
      case 'color': {
        const cur = (f.colors || {})[o] || '';
        const c = await choose(`Colore di «${o}»`, [{ value: '', label: 'Automatico', html: `<span class="pstsw" style="--st:${OPT_COLORS[i % OPT_COLORS.length]}"></span><span>Automatico</span>` },
          ...ST_COLORS.map(([k, l]) => ({ value: k, label: l, html: `<span class="pstsw" style="--st:${stCss(k)}"></span><span class="pstat" style="--st:${stCss(k)}">${esc(o)}</span><span>${esc(l)}</span>` }))], { current: cur });
        if (c !== null) patchField(fid, x => { const m = { ...(x.colors || {}) }; if (c) m[o] = c; else delete m[o]; x.colors = m; });
        again();
        return;
      }
      case 'del': {
        if (opts.length === 1) { err('Serve almeno una scelta: per togliere il campo usa Gestisci campi.'); return; }
        const n = cnt(o);
        if (!await confirmDialog(`Eliminare «${esc(o)}»?`, n ? `${n} ${n === 1 ? 'progetto resta' : 'progetti restano'} senza ${esc(f.name.toLowerCase())}: li trovi nella colonna «Senza ${esc(f.name.toLowerCase())}».` : 'Nessun progetto è in questo stato.', { ok: 'Elimina', danger: true })) { again(); return; }
        if (!patchField(fid, x => { x.opts = x.opts.filter(y => y !== o); const m = { ...(x.colors || {}) }; delete m[o]; x.colors = m; })) return;
        for (const p of ps) if ((p.d.f || {})[fid] === o) store.update(p.id, d => { d.f = { ...(d.f || {}), [fid]: '' }; });
        if (hid.includes(o)) setHidden(fid, o, false);
        if (F.ff[fid] === o) { const ff = { ...F.ff }; delete ff[fid]; F.ff = ff; }
        toast(`«${o}» eliminato`);
        again();
      }
    }
  });
}

// ---------- dettaglio ----------
let P = null;           // dettaglio aperto
let focusTitle = null;  // progetto appena creato: il cursore va nel titolo
let openNote = null;    // nota con il testo aperto
// Linguetta delle note aperta: 'idea', 'nota', 'todo' (note dell'utente) o 'claude' (area di Claude). Ricordata per dispositivo.
const TABS = ['nota', 'todo', 'claude'];
let noteTab = (() => { try { const t = localStorage.getItem('znk-pntab'); return TABS.includes(t) ? t : 'nota'; } catch (e) { return 'nota'; } })();
function setNoteTab(t) { noteTab = t; try { localStorage.setItem('znk-pntab', t); } catch (e) { /* */ } }
const TAB_LAB = { nota: 'Note', todo: 'Attività' };
const TAB_PH = { nota: 'Titolo della nuova nota', todo: 'Nuova attività del progetto', claude: 'Titolo della nuova voce per Claude' };
const tabOf = n => (CL_KINDS[n.d.k] ? 'claude' : (n.d.k === 'todo' ? 'todo' : 'nota'));

// ---------- attività collegate (3.13.1): la linguetta «Attività» mostra le attività vere con d.proj = id del progetto ----------
// Le attività nate dalle azioni del progetto (d.pact) stanno già nel Kanban «Azioni»: qui non si ripetono.
export const projTasks = pid => store.all('task').filter(t => t.d && t.d.proj === pid && !t.d.pact).sort(store.bySort);

// ---------- 3.18.1: ogni azione del progetto (pact) è anche un'attività nell'elenco «Progetti» ----------
const sameJ = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Crea o aggiorna l'attività collegata all'azione: titolo, note, data, responsabili, completata. */
export function syncPactTask(id) {
  const n = store.get(id);
  if (!n || !store.alive(n) || !store.canWrite()) return;
  const d = n.d, done = d.st === 'done';
  const due = d.due ? { date: d.due } : null;
  const t = d.task ? store.get(d.task) : null;
  if (!t) {
    if (d.task) return; // l'attività è stata eliminata apposta: non si ricrea
    const tid = store.create('task', projList(), { title: d.t || 'Azione', notes: d.det || '', star: false, due, repeat: { every: 'none' }, tags: [], proj: n.parent_id, pact: id, resp: d.resp || [], ...(d.by ? { by: d.by } : {}) },
      { first: true, plain: { ...plainDue(due), ...(done ? { completed: true } : {}) } });
    store.update(id, dd => { dd.task = tid; dd.tt = dd.t; dd.nt = dd.det || ''; });
    return;
  }
  if (!store.alive(t)) return;
  // Titolo e note cambiati a mano in Attività restano; data e responsabili seguono l'azione.
  const nd = { ...t.d };
  if (t.d.title === (d.tt ?? t.d.title) && t.d.title !== d.t) nd.title = d.t;
  if ((t.d.notes || '') === (d.nt ?? (t.d.notes || '')) && (t.d.notes || '') !== (d.det || '')) nd.notes = d.det || '';
  if (!sameJ(t.d.due, due)) nd.due = due;
  if (!sameJ(t.d.resp || [], d.resp || [])) nd.resp = d.resp || [];
  if (!sameJ(nd, t.d)) store.save(t.id, { d: nd, ...plainDue(due) });
  if (!!t.completed !== done) { if (done) spawnRepeat(store.get(t.id)); store.batch([{ id: t.id, completed: done }]); }
  if (d.tt !== d.t || d.nt !== (d.det || '')) store.update(id, dd => { dd.tt = dd.t; dd.nt = dd.det || ''; });
}
/** All'avvio: le azioni ancora aperte senza attività (anche quelle create da Claude) la ricevono. */
export function syncAllPactTasks() {
  if (!store.canWrite()) return 0;
  let n = 0;
  for (const a of store.all('pact')) if (!a.d.task && a.d.st !== 'done' && store.alive(store.get(a.parent_id))) { syncPactTask(a.id); n++; }
  return n;
}
// 3.16.1: anche nel progetto le attività create da Claude (d.by) restano nascoste finché non si accende l'interruttore.
const showClTasks = () => !!store.settings().showClaudeProjTasks;
const shownTasks = pid => projTasks(pid).filter(t => showClTasks() || t.d.by !== 'claude');
/** Elenco delle Attività dove nascono le attività create da un progetto. */
function projList() {
  const ls = store.all('list');
  const l = ls.find(x => x.d && x.d.projList) || ls.find(x => norm(x.d && x.d.title) === 'progetti');
  return l ? l.id : store.create('list', null, { title: 'Progetti', projList: true });
}
function newProjTask(pid, t, md, done = false) {
  return store.create('task', projList(), { title: t, notes: md || '', star: false, due: null, repeat: { every: 'none' }, tags: [], proj: pid }, { first: true, plain: done ? { completed: true } : undefined });
}
let migrated = false; // una volta per sessione: idee → note e «Da fare» → attività in tutti i progetti
/** Le vecchie note «Da fare» del progetto diventano attività collegate (una volta sola, poi la nota va nel cestino). */
async function migrateTodos(pid) {
  if (!store.canWrite()) return;
  for (const n of notesOf(pid)) if (n.d.k === 'idea') store.update(n.id, d => { d.k = 'nota'; });
  const old = notesOf(pid).filter(n => n.d.k === 'todo');
  for (const n of old) { newProjTask(pid, n.d.t || 'Senza titolo', n.d.md || '', !!n.d.done); await store.trash(n.id); }
  if (old.length) toast(old.length === 1 ? '1 «Da fare» del progetto è ora un\'attività collegata' : `${old.length} «Da fare» del progetto sono ora attività collegate`);
}
function ptaskHTML(t) {
  const l = store.get(t.parent_id);
  const lab = l && l.kind === 'list' ? (l.d.title || '') : '';
  const due = t.d.due && t.d.due.date ? `<span class="chip">${ic('cal', 'sm')}${esc(fmtDay(t.d.due.date))}</span>` : '';
  return `<div class="ptask ${t.completed ? 'done' : ''}" data-tid="${t.id}">
      <button class="check needs-net" data-a="tcheck" aria-label="${t.completed ? 'Segna da fare' : 'Completa'}"><span>${ic('check')}</span></button>
      <div class="body" data-a="topen" title="Apri in Attività"><div class="t">${t.d.title ? mdInline(t.d.title) : 'Senza titolo'}</div>${t.d.notes && mdText(t.d.notes) ? `<div class="n md">${mdPreview(t.d.notes, 2)}</div>` : ''}
        <div class="chips">${t.d.by === 'claude' ? `<span class="chip claude" title="Creata da Claude">${ic('sparkle', 'sm')}Claude</span>` : ''}${due}${lab ? `<span class="chip">${ic('list', 'sm')}${esc(lab)}</span>` : ''}</div></div>
      ${t.d.star ? `<span class="pstar">${ic('star', 'sm')}</span>` : ''}
    </div>`;
}
function ptasksHTML(pid) {
  const all = projTasks(pid);
  const nCl = all.filter(t => t.d.by === 'claude' && !t.completed).length;
  const sw = nCl || showClTasks() ? `<label class="ptclaude"><input type="checkbox" data-ptclaude ${showClTasks() ? 'checked' : ''} class="needs-net"> Mostra le attività di Claude${nCl ? ` (${nCl})` : ''}</label>` : '';
  const ts = shownTasks(pid);
  if (!ts.length) return sw + (all.length ? '<p class="muted pnempty">Le attività di questo progetto sono di Claude: spunta la casella per vederle.</p>' : '') + (all.length ? '' : '<p class="muted pnempty">Nessuna attività collegata. Scrivila qui sopra: la trovi anche in Attività, nell\'elenco «Progetti», con lo stesso stato. Dal dettaglio di un\'attività puoi collegarla a un progetto.</p>');
  return sw + [...ts.filter(t => !t.completed), ...ts.filter(t => t.completed)].map(ptaskHTML).join('');
}
const saveKey = (id, k, v) => { const it = store.get(id); if (it && it.d && it.d[k] !== v) store.update(id, d => { d[k] = v; }); };
// Un salvataggio ritardato per campo: titolo e descrizione scritti di seguito non si cancellano a vicenda.
const SAVERS = { title: debounce(saveKey, 600) };
export function flush() {
  if (!P) return;
  const t = $('#pTitle', P.el); if (t && P.dirty && P.dirty.title) SAVERS.title.flush(P.id, 'title', t.value);
  if (P.desc) P.desc.flush();
  if (P.editor) P.editor.flush();
  if (P.st && stChanged()) saveState(P.id, true); // uscendo dal progetto le modifiche allo stato non si perdono
}

// ---------- 3.18.0: ultimo stato del progetto, con versioni ----------
const ST_MAX = 300;
const stCur = id => { const p = store.get(id); return (p && p.d && p.d.state) || null; };
function stChanged() {
  if (!P || !P.st || P.st.ro) return false;
  const cur = (stCur(P.id) || {}).md || '';
  const md = P.st.getMd().trim();
  return md !== cur.trim() && !(P.st.norm !== null && P.st.getMd() === P.st.norm && P.st.md === cur);
}
function stDirty() { if (!P) return; const f = $('#pStF', P.el); if (f) f.hidden = !stChanged(); }
const stWhen = iso => { const d = new Date(iso); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** 3.20.0: salva una nuova versione dello «Ultimo stato progetto» da fuori (Giro progetti). true se è cambiato. */
export function saveProjState(id, md) {
  md = String(md || '').trim();
  const cur = stCur(id);
  if (!store.canWrite() || md === ((cur && cur.md) || '').trim()) return false;
  const now = new Date().toISOString();
  store.update(id, d => {
    const old = d.state;
    if (old && old.md) d.stateHist = [old, ...(d.stateHist || [])].slice(0, ST_MAX);
    d.state = { md, v: ((old && old.v) || 0) + 1, at: now };
  });
  if (P && P.id === id && P.st) { P.st.setMd(md); P.st.md = md; P.st.norm = null; }
  return true;
}
function saveState(id, quiet = false) {
  if (!P || P.id !== id || !store.canWrite()) return;
  const md = P.st.getMd().trim();
  const cur = stCur(id);
  if (md === ((cur && cur.md) || '').trim()) { stDirty(); return; }
  const now = new Date().toISOString();
  store.update(id, d => {
    const old = d.state;
    if (old && old.md) d.stateHist = [old, ...(d.stateHist || [])].slice(0, ST_MAX);
    d.state = { md, v: ((old && old.v) || 0) + 1, at: now };
  });
  P.st.md = md; P.st.norm = null;
  stDirty();
  if (!quiet) toast(`Stato salvato: versione ${(stCur(id) || {}).v}`);
}
function stMetaHTML(p) {
  const s = p.d.state;
  return s && s.v ? `v${s.v} · ${stWhen(s.at)}` : '';
}
function stateHistory(id) {
  const p = store.get(id); if (!p) return;
  const all = [p.d.state, ...(p.d.stateHist || [])].filter(x => x && x.md);
  const el = sheet(`<h3>${ic('clock')} Storico «Ultimo stato progetto»</h3>
    ${all.length ? `<div class="psthist">${all.map((x, i) => `<details class="psth" ${i === 0 ? 'open' : ''}><summary><b>v${x.v || '?'}</b><span>${esc(x.at ? stWhen(x.at) : '')}</span>${i === 0 ? '<span class="chip">attuale</span>' : ''}</summary>
      <div class="pnsnip md">${mdToHtml(x.md)}</div>${i && !ro() ? `<button type="button" class="linkbtn needs-net" data-restore="${i}">${ic('restore', 'sm')}Rimetti questo testo come nuova versione</button>` : ''}</details>`).join('')}</div>`
      : '<p class="muted">Nessun salvataggio ancora.</p>'}
    <div class="row-end"><button class="btn ghost" data-close>Chiudi</button></div>`, { wide: true, label: 'Storico stato progetto' });
  $$('.pnsnip', el).forEach(x => hydrate(x));
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-restore]'); if (!b || !P || P.id !== id) return;
    const x = all[+b.dataset.restore]; if (!x) return;
    closeOverlay();
    P.st.setMd(x.md);
    saveState(id);
  });
}

export function renderDetail(el, id) {
  if (!el) { if (P) { flush(); P = null; } return; }
  const p = store.get(id);
  if (!p || !p.d) return;
  if (P && P.id === id && P.el === el && el.isConnected) { updateDetail(p); return; }
  if (P) flush();
  openNote = null;
  const off = ro();
  el.innerHTML = `
    <div class="topbar">
      <button class="ib" data-a="back" data-only="phone" aria-label="Indietro">${ic('back')}</button>
      <div class="grow crumb" style="padding-left:8px">Progetti</div>
      <button class="ib" data-a="full" data-only="desk" aria-label="Finestra intera" title="Finestra intera"></button>
      <button class="ib needs-net" data-a="menu" aria-label="Altre azioni" title="Altre azioni">${ic('more')}</button>
      <button class="ib" data-a="close" data-only="desk" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button>
    </div>
    <div class="scroll"><div class="form pform">
      ${off ? '<div class="ro-note">Offline: sola lettura.</div>' : ''}
      <textarea id="pTitle" class="title-in" rows="1" placeholder="Titolo del progetto" aria-label="Titolo" ${off ? 'readonly' : ''}></textarea>
      <div class="tagedit ptagrow"><span id="pTagChips"></span>
        <input type="text" id="pTagIn" class="needs-net" data-tagfield data-tagopts="pTagList" placeholder="Nuovo tag" aria-label="Aggiungi tag" autocomplete="off" enterkeyhint="done" hidden><datalist id="pTagList"></datalist>
        ${off ? '' : `<button type="button" class="ib sm ptagadd needs-net" data-a="tag-add" aria-label="Aggiungi tag" title="Aggiungi tag">${ic('plus', 'sm')}</button>`}</div>
      <div class="pownrow" id="pOwner"></div>
      <div class="pdescw clamp">${off ? '' : `<div class="pdtools">${toolbarHTML(true, 'inline', ['image', 'drawing'])}</div>`}<div id="pDesc" class="pdesc" aria-label="Descrizione"></div>
        <button type="button" class="linkbtn pdmore" data-a="desc-more" hidden>${ic('chev', 'sm')}<span>Espandi</span></button></div>
      <div class="psec pstate"><h4>${ic('flag', 'sm')}Ultimo stato progetto <span class="cnt pstmeta" id="pStMeta"></span><button type="button" class="ib sm" data-a="st-hist" id="pStHist" aria-label="Storico dei salvataggi" title="Storico dei salvataggi">${ic('clock', 'sm')}</button></h4>
        <div class="pstbox"><div id="pState" class="pdesc" aria-label="Ultimo stato progetto"></div></div>
        <div class="pstf" id="pStF" hidden><span class="muted">Modifiche non salvate</span><span class="grow"></span><button type="button" class="btn ghost small" data-a="st-cancel">Annulla</button><button type="button" class="btn primary small needs-net" data-a="st-save">Salva</button></div></div>
      <div class="psec pstate pdevops" id="pDevops" hidden></div>
      <div class="psec"><h4>Dettagli</h4><div class="pprops" id="pProps"></div></div>
      <div class="psec pacts"><h4>${ic('arrow', 'sm')}Azioni <span class="cnt" id="pXCount"></span></h4>
        <div class="pxboard" id="pActs"></div></div>
      <div class="psec" id="pDecSec" hidden><h4>${ic('flag', 'sm')}Decisioni dalle riunioni <span class="cnt" id="pDCount"></span></h4><div class="pdecs" id="pDecs"></div></div>
      <div class="psec"><h4>${ic('link', 'sm')}Allegati <span class="cnt" id="pACount"></span></h4><div id="pAtts"></div></div>
      <div class="psec"><div class="pntabs" role="tablist">
          ${Object.entries(TAB_LAB).map(([k, l]) => `<button role="tab" data-a="ntab" data-tab="${k}">${ic(k === 'todo' ? 'tasks' : KINDS[k][0], 'sm')}${l} <span class="cnt" data-tcnt="${k}"></span></button>`).join('')}
          <button role="tab" data-a="ntab" data-tab="claude" title="Istruzioni, contesto, decisioni e diario che Claude legge e scrive tramite il connettore">${ic('md', 'sm')}Claude <span class="cnt" data-tcnt="claude"></span></button></div>
        ${off ? '' : `<div class="pnew pnewx needs-net">
          <div class="pnewh"><input id="pNewNote" autocomplete="off" enterkeyhint="next" aria-label="Titolo"><select id="pNewKind" aria-label="Tipo di voce per Claude" hidden>${Object.entries(CL_KINDS).map(([k, [, l]]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
          <div class="pnewb"><div class="pdtools">${toolbarHTML(true, 'inline', ['image', 'drawing'])}</div><div id="pNewBody"></div></div>
          <div class="pnewf"><span class="muted">Ctrl+Invio per aggiungere</span><button type="button" class="btn primary small" data-a="nadd">Aggiungi</button></div></div>`}
        <div class="pnhint muted" id="pNHint" hidden></div>
        <div class="pnotes" id="pNotes"></div></div>
      <div class="frow muted" style="font-size:12.5px;border:0" id="pMeta"></div>
    </div></div>`;
  P = { id, el, dirty: {}, editor: null, desc: null, sig: '', tab: '', newEd: null, descOpen: false, tagsAll: false };
  { const ob = $('#pOwner', el); const draw = () => { const q = store.get(id); if (q && ob.isConnected) ob.innerHTML = ownerHTML(q, { ro: ro() }); }; draw(); bindOwner(ob, () => id, draw); }
  const tIn = $('#pTitle', el);
  tIn.value = p.d.title || '';
  autosize(tIn);
  tIn.addEventListener('input', () => { autosize(tIn); P.dirty.title = true; if (store.canWrite()) SAVERS.title(id, 'title', tIn.value); });
  // Descrizione: editor visuale che salva in Markdown (come le note), così il testo scritto da Claude si vede formattato.
  P.desc = new Editor($('#pDesc', el), {
    md: p.d.desc || '', small: true, readonly: off, ownerId: id, placeholder: 'Descrizione',
    onChange: md => { if (store.canWrite()) store.update(id, d => { d.desc = md.trim() ? md : ''; }); },
    onOpenRef: openRef,
  });
  // 3.18.0: «Ultimo stato progetto»: si salva con Salva; ogni salvataggio è una versione (numero, data e ora) e la precedente va nello storico.
  P.st = new Editor($('#pState', el), {
    md: (p.d.state && p.d.state.md) || '', small: true, readonly: off, ownerId: id, placeholder: 'Scrivi a che punto è il progetto…',
    onChange: () => stDirty(),
    onOpenRef: openRef,
  });
  $('#pState', el).addEventListener('input', stDirty);
  $('#pState', el).addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); saveState(id); } }, true);
  const dt = $('.pdtools .etools', el);
  if (dt) {
    P.desc.bindToolbar(dt);
    // La barra di formattazione compare mentre scrivi nella descrizione.
    const w = $('.pdescw', el);
    w.addEventListener('focusin', () => w.classList.add('on'));
    w.addEventListener('focusout', () => setTimeout(() => { if (!w.contains(document.activeElement) && !document.querySelector('.cpop')) w.classList.remove('on'); }, 150));
  }
  tIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setDescOpen(true); P.desc.focusEnd(); } });
  $('.pdescw', el).addEventListener('focusin', () => setDescOpen(true));
  if (window.ResizeObserver) { const ro2 = new ResizeObserver(() => descFit()); ro2.observe($('#pDesc', el)); }
  const tagIn = $('#pTagIn', el);
  const addTag = () => {
    const v = tagIn.value.split(',').map(normTag).filter(Boolean);
    tagIn.value = '';
    if (!v.length || !store.canWrite()) return;
    store.update(id, d => { d.tags = [...new Set([...(d.tags || []), ...v])]; });
  };
  // Il campo del nuovo tag compare solo dopo il +, e sparisce quando lo lasci vuoto.
  tagIn.addEventListener('blur', () => setTimeout(() => { if (!tagIn.value && document.activeElement !== tagIn && !document.querySelector('.tsug')) { tagIn.hidden = true; const ab = $('[data-a=tag-add]', el); if (ab) ab.hidden = false; } }, 200));
  tagIn.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); tagIn.value = ''; tagIn.blur(); return; }
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !tagIn.value && store.canWrite()) { const tg = store.get(id).d.tags || []; if (tg.length) store.update(id, d => { d.tags = tg.slice(0, -1); }); }
  });
  tagIn.addEventListener('change', () => { if (tagIn.value && allTagCounts().some(([x]) => x === normTag(tagIn.value))) addTag(); });
  tagIn.addEventListener('blur', addTag);
  el.addEventListener('change', e => { if (e.target.closest('[data-ptclaude]') && store.canWrite()) store.update('settings', d => { d.showClaudeProjTasks = e.target.checked; }); });
  // Nuova voce: titolo + testo con editor visuale (salva in Markdown). Invio nel titolo passa al testo, Ctrl+Invio aggiunge.
  const nb = $('#pNewBody', el);
  if (nb) {
    P.newEd = new Editor(nb, { md: '', small: true, placeholder: 'Dettagli (facoltativi): elenchi, grassetto, link…', onOpenRef: openRef });
    const box = $('.pnewx', el);
    P.newEd.bindToolbar($('.pnewx .etools', el));
    box.addEventListener('focusin', () => box.classList.add('on'));
    box.addEventListener('focusout', () => setTimeout(() => { if (!box.contains(document.activeElement) && !document.querySelector('.cpop')) box.classList.remove('on'); }, 150));
    $('#pNewNote', el).addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) addNew(id); else P.newEd.focusEnd();
    });
    nb.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); addNew(id); } }, true);
  }
  bindActDrag(el);
  // Gli allegati di una nota aperta appartengono alla nota, gli altri al progetto.
  el.onclick = e => { const o = e.target.closest('[data-owner]'); if (attClick(e, o ? o.dataset.owner : id, openRef)) return; onDetailClick(e, id); };
  bindDropZone(el, () => id);
  el.onchange = e => onDetailChange(e, id);
  updateDetail(p);
  migrateTodos(id);
  if (focusTitle === id) { focusTitle = null; setTimeout(() => $('#pTitle', el).focus(), 30); }
}

function propsHTML(p) {
  const f = p.d.f || {};
  const off = ro() ? 'disabled' : '';
  const input = fd => {
    const v = f[fd.id] ?? '';
    const a = `data-fv="${esc(fd.id)}" aria-label="${esc(fd.name)}" ${off}`;
    if (fd.type === 'scelta') {
      const opts = [...(fd.opts || [])];
      if (v && !opts.includes(v)) opts.push(v);
      return `<span class="pstsel" style="--st:${v ? optColor(fd, v) : 'transparent'}"><select ${a}><option value="">—</option>${opts.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></span>`;
    }
    if (fd.type === 'data') return `<input type="date" ${a} value="${esc(v)}">`;
    if (fd.type === 'numero') return `<input type="number" step="any" inputmode="decimal" ${a} value="${esc(v)}" placeholder="—">`;
    if (fd.type === 'link') { const u = safeUrl(v); return `<input type="url" ${a} value="${esc(v)}" placeholder="https://…">${u ? `<a class="ib plink" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="Apri il link" title="Apri">${ic('fwd', 'sm')}</a>` : ''}`; }
    return `<input type="text" ${a} value="${esc(v)}" placeholder="—" autocomplete="off">`;
  };
  const rowOf = fd => `<div class="prw"><div class="k" title="Campo condiviso da tutti i progetti">${esc(fd.name)}</div><div class="v">${input(fd)}</div></div>`;
  if (!fields().length) return '<p class="muted pgempty">Nessun campo. Aggiungilo dal menu ⋮ con «Nuovo campo…».</p>';
  return fieldTree().map(({ f: fd, kids }) => {
      if (!kids.length && fd.type !== 'gruppo') return rowOf(fd);
      // Gruppo: riquadro con il titolo (e il valore, se il campo principale ne ha uno) e dentro i campi figli.
      return `<div class="pgrp"><div class="pghead">${fd.type === 'gruppo' ? `<span class="pgt">${esc(fd.name)}</span>`
        : `<span class="pgt">${esc(fd.name)}</span><div class="v">${input(fd)}</div>`}</div>
        <div class="pgbox">${kids.length ? kids.map(rowOf).join('') : '<p class="muted pgempty">Nessun campo nel gruppo: rientra un campo in «Gestisci campi».</p>'}</div></div>`;
    }).join('');
}
function noteHTML(n) {
  const [icn, lab] = kindOf(n.d.k);
  const tick = n.d.k === 'todo' || n.d.k === 'dec';
  const open = openNote === n.id;
  const body = mdText(n.d.md || '').trim();
  const tip = n.d.k === 'dec' ? (n.d.done ? 'Superata: tocca per riattivarla' : 'Attiva: tocca per segnarla superata') : (n.d.done ? 'Fatta' : 'Da fare');
  return `<div class="pnote k-${esc(n.d.k || 'nota')} ${tick && n.d.done ? 'done' : ''} ${open ? 'open' : ''}" data-nid="${n.id}">
      <div class="pnrow">
        <button class="pkind needs-net" data-a="${tick ? 'ndone' : 'nkind'}" aria-label="${tick ? tip : 'Tipo: ' + lab}" title="${tick ? tip : lab}">${ic(n.d.k === 'todo' && n.d.done ? 'check' : icn, 'sm')}</button>
        <input class="pnt" data-nt="${n.id}" value="${esc(n.d.t || '')}" aria-label="${lab}" placeholder="${lab}" ${ro() ? 'readonly' : ''}>
        ${n.d.by === 'claude' ? '<span class="pby" title="Scritta da Claude tramite il connettore">Claude</span>' : ''}
        ${!open && (n.d.atts || []).length ? `<span class="pnac" title="Allegati">${ic('link', 'sm')}${n.d.atts.length}</span>` : ''}
        <span class="pwhen">${n.created_at ? esc(fmtWhen(n.created_at)) : ''}</span>
        <button class="ib" data-a="nopen" aria-label="${open ? 'Chiudi i dettagli' : 'Dettagli'}" aria-expanded="${open}" title="Dettagli">${ic('chev', 'sm')}</button>
        <button class="ib needs-net" data-a="nmenu" aria-label="Azioni">${ic('more', 'sm')}</button>
      </div>
      ${!open && body ? `<div class="pnsnip editor small" data-a="nopen" title="Apri per modificare">${mdToHtml(n.d.md)}</div>` : ''}
      ${open ? `<div class="pned"><div class="pntools"></div><div class="pnmd"></div></div><div class="pnatts" data-owner="${n.id}"></div>` : ''}
    </div>`;
}
function notesHTML(ns) {
  if (noteTab === 'claude') {
    const cl = ns.filter(isCl);
    if (!cl.length) return '<p class="muted pnempty">Qui Claude tiene la sua memoria del progetto: istruzioni, contesto, decisioni e diario di lavoro. Si riempie quando gli chiedi di salvare sul progetto; puoi scrivere anche tu, a partire dalle Istruzioni.</p>';
    return CL_ORDER.map(k => {
      let g = cl.filter(n => n.d.k === k);
      if (!g.length) return '';
      if (k === 'dec' || k === 'log') g = g.sort(byNewest);
      if (k === 'dec') g = [...g.filter(n => !n.d.done), ...g.filter(n => n.d.done)];
      return `<div class="pclg"><h5>${ic(CL_KINDS[k][0], 'sm')}${CL_HEAD[k]} <span class="cnt">${g.length > 1 ? g.length : ''}</span></h5>${g.map(noteHTML).join('')}</div>`;
    }).join('');
  }
  if (noteTab === 'todo') return ptasksHTML(P.id);
  const mine = ns.filter(n => tabOf(n) === noteTab);
  if (!mine.length) return `<p class="muted pnempty">Ancora nessuna nota. Scrivi qui sopra la prima.</p>`;
  return mine.map(noteHTML).join('');
}
/** Barra «Le mie note / Claude»: conteggi, tab attiva, tipi e suggerimento del campo di inserimento. */
function updateTabs(el, ns) {
  for (const t of TABS) { const c = $(`[data-tcnt="${t}"]`, el); if (c) c.textContent = (t === 'todo' ? shownTasks(P.id).filter(x => !x.completed).length : ns.filter(n => tabOf(n) === t).length) || ''; }
  $$('[data-a=ntab]', el).forEach(b => { const on = b.dataset.tab === noteTab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  if (P.tab === noteTab) return;
  P.tab = noteTab;
  const inp = $('#pNewNote', el);
  if (inp) {
    inp.placeholder = TAB_PH[noteTab];
    const sel = $('#pNewKind', el);
    sel.hidden = noteTab !== 'claude';
    if (noteTab === 'claude' && !sel.dataset.set) { sel.value = 'dec'; sel.dataset.set = '1'; }
  }
  const h = $('#pNHint', el);
  h.hidden = noteTab !== 'claude';
  h.innerHTML = noteTab === 'claude' ? 'Claude legge tutto il progetto (anche le tue note) con <b>progetto_contesto</b> e scrive qui con <b>progetto_salva</b>. Le <b>Istruzioni</b> sono le regole che Claude deve seguire su questo progetto.' : '';
}

function updateDetail(p) {
  const el = P.el;
  const d = p.d;
  const t = $('#pTitle', el);
  if (document.activeElement !== t && t.value !== (d.title || '')) { t.value = d.title || ''; autosize(t); P.dirty.title = false; }
  // La descrizione cambiata altrove (altro dispositivo, Claude) si ricarica solo se non la stai scrivendo.
  const de = P.desc;
  if (de) {
    if (de.ro !== ro()) de.setReadonly(ro());
    if (!de.el.contains(document.activeElement) && (d.desc || '') !== de.md && (d.desc || '') !== de.norm) { de.flush(); if ((d.desc || '') !== de.md) de.setMd(d.desc || ''); }
  }
  const sm = $('#pStMeta', el); if (sm) sm.textContent = stMetaHTML(p);
  if (P.st) {
    if (P.st.ro !== ro()) P.st.setReadonly(ro());
    const cur = (d.state && d.state.md) || '';
    // Salvato altrove (altro dispositivo): si ricarica solo se qui non ci sono modifiche in corso.
    if (!P.st.el.contains(document.activeElement) && !stChanged() && cur !== P.st.md) P.st.setMd(cur);
    stDirty();
  }
  updateDevops($('#pDevops', el), p, ro());
  const pr = $('#pProps', el);
  if (!pr.contains(document.activeElement)) pr.innerHTML = propsHTML(p);
  $('#pTagChips', el).innerHTML = tagChipsHTML(p);
  { const ob = $('#pOwner', el); if (ob && !ob.contains(document.activeElement)) ob.innerHTML = ownerHTML(p, { ro: ro() }); }
  descFit();
  $('#pTagList', el).innerHTML = allTagCounts().filter(([x]) => !(d.tags || []).includes(x)).map(([x]) => `<option value="${esc(x)}">`).join('');
  const ns = notesOf(p.id);
  updateTabs(el, ns);
  // Le note si ridisegnano solo se cambia qualcosa di visibile e non stai scrivendo in una di loro.
  const box = $('#pNotes', el);
  const sig = ns.map(n => [n.id, n.d.k, n.d.t, n.d.done, n.d.by, (n.d.atts || []).length, openNote === n.id ? '1' : (n.d.md || '')].join('\u0001')).join('\u0002') + '|' + openNote + '|' + ro() + '|' + noteTab + '|' + (noteTab === 'todo' ? showClTasks() + projTasks(p.id).map(t => [t.id, t.completed, t.parent_id, t.d.title, t.d.notes, t.d.star, t.d.by, JSON.stringify(t.d.due || null)].join('\u0001')).join('\u0002') : '');
  const ae = document.activeElement;
  const typing = ae && box.contains(ae) && ae.type !== 'checkbox' && ae.closest('input,textarea,select,[contenteditable=true]');
  if (sig !== P.sig && !typing) {
    if (P.editor) { P.editor.flush(); P.editor = null; }
    P.sig = sig;
    box.innerHTML = notesHTML(ns);
    $$('.pnsnip', box).forEach(x => hydrate(x));
    const n = openNote && store.get(openNote);
    const host = n && $(`[data-nid="${openNote}"] .pnmd`, box);
    if (host) {
      const nid = n.id;
      P.editor = new Editor(host, {
        md: n.d.md || '', small: true, readonly: ro(), ownerId: nid, placeholder: 'Dettagli in Markdown: elenchi, link, immagini…',
        onChange: md => { if (store.canWrite()) store.update(nid, dd => { dd.md = md; }); },
        onDraw: drawId => drawFor(nid, drawId),
        onOpenRef: openRef,
      });
      const tools = $(`[data-nid="${openNote}"] .pntools`, box);
      if (!ro()) { tools.innerHTML = toolbarHTML(true, 'inline'); $$('.etools', tools).forEach(b => P.editor.bindToolbar(b)); }
    }
  }
  renderActs(p);
  const ah = attsHTML(p), pa = $('#pAtts', el);
  if (pa._h !== ah) { pa.innerHTML = ah; pa._h = ah; }
  $('#pACount', el).textContent = ((d.atts || []).length) || '';
  const on = openNote && store.get(openNote), na = on && $(`.pnatts[data-owner="${openNote}"]`, box);
  if (na) { const h = attsHTML(on); if (na._h !== h) { na.innerHTML = h; na._h = h; } }
  $('#pMeta', el).textContent = `Creato ${fmtWhen(p.created_at)} · modificato ${fmtWhen(p.updated_at)}`;
  const crumb = $('.crumb', el);
  if (crumb) crumb.textContent = full ? 'Progetti › ' + (d.title || 'Senza titolo') : 'Progetti';
  const fb = $('[data-a=full]', el);
  if (fb && fb._f !== full) { fb._f = full; fb.innerHTML = full ? ic('panel') : ic('zoomfit'); fb.title = full ? 'Riduci: torna all\'elenco dei progetti' : 'Finestra intera: solo questo progetto'; fb.setAttribute('aria-label', fb.title); fb.classList.toggle('on', full); }
}

// Tag del progetto: prima i 5 più usati nell'insieme dei progetti, gli altri dietro «…».
const TAGS_TOP = 5;
function tagChipsHTML(p) {
  const d = p.d, mine = d.tags || [];
  const use = new Map(tagCounts());
  const all = [...new Set([...mine, ...projTagsOf(p)])].sort((a, b) => (use.get(b) || 0) - (use.get(a) || 0) || a.localeCompare(b));
  const show = P.tagsAll ? all : all.slice(0, TAGS_TOP);
  const chip = x => mine.includes(x)
    ? `<span class="chip tag" data-a="tagcolor" data-tag="${esc(x)}" title="Tocca per il colore"${tc(x)}>#${esc(x)}${ro() ? '' : `<button class="needs-net" data-a="tag-rm" data-tag="${esc(x)}" aria-label="Togli il tag ${esc(x)}">${ic('close')}</button>`}</span>`
    : `<span class="chip tag" data-a="tagcolor" data-tag="${esc(x)}" title="Dal testo del progetto · tocca per il colore"${tc(x)}>#${esc(x)}</span>`;
  const more = all.length > TAGS_TOP
    ? (P.tagsAll ? `<button type="button" class="chip ptagmore" data-a="tags-all" title="Mostra solo i primi ${TAGS_TOP}" aria-label="Mostra meno tag">${ic('close', 'sm')}</button>`
      : `<button type="button" class="chip ptagmore" data-a="tags-all" title="Mostra tutti i ${all.length} tag" aria-label="Mostra tutti i tag">…</button>`) : '';
  return show.map(chip).join('') + more;
}
function setDescOpen(on) {
  if (!P || P.descOpen === on) return;
  P.descOpen = on;
  descFit();
}
// Descrizione richiusa alle prime righe; il pulsante «Espandi» compare solo se c'è altro da leggere.
function descFit() {
  if (!P) return;
  const w = $('.pdescw', P.el), b = $('[data-a=desc-more]', P.el), de = $('#pDesc', P.el);
  if (!w || !b || !de) return;
  w.classList.toggle('clamp', !P.descOpen);
  const long = P.descOpen ? de.scrollHeight > 140 : de.scrollHeight > de.clientHeight + 4;
  b.hidden = !long;
  w.classList.toggle('fade', !P.descOpen && long);
  const lab = P.descOpen ? 'Riduci' : 'Espandi';
  if (b.lastChild.textContent !== lab) b.lastChild.textContent = lab;
  b.classList.toggle('open', P.descOpen);
  b.setAttribute('aria-expanded', String(P.descOpen));
}

function onDetailChange(e, id) {
  const t = e.target;
  if (!store.canWrite()) return;
  if (t.dataset.fv) { const k = t.dataset.fv, v = t.value.trim(); store.update(id, d => { d.f = { ...(d.f || {}), [k]: v }; }); return; }
  if (t.dataset.pv) { const k = t.dataset.pv, v = t.value.trim(); store.update(id, d => { d[k] = v; }); return; }
  if (t.dataset.ast !== undefined) { moveAct(t.closest('[data-akey]').dataset.akey, t.value, id); return; }
  if (t.dataset.nt) { const v = t.value.trim(); const n = store.get(t.dataset.nt); if (n && v && v !== n.d.t) store.update(n.id, d => { d.t = v; }); }
}

async function onDetailClick(e, id) {
  const b = e.target.closest('[data-a]');
  if (!b || b.closest('.pnmd')) return;
  // Un link nell'anteprima di una nota si apre, non apre la nota.
  if (b.classList.contains('pnsnip') && e.target.closest('a[href]:not([data-znk])')) return;
  const nEl = b.closest('[data-nid]');
  const nid = nEl && nEl.dataset.nid;
  if (devopsClick(b, id)) return;
  switch (b.dataset.a) {
    case 'back': history.state && history.state.znk ? history.back() : app.go({ proj: null }); break;
    case 'close': if (full) setFull(false); app.go({ proj: null }); break;
    case 'full': setFull(!full); break;
    case 'menu': projectMenu(id); break;
    case 'tagcolor': pickTagColor(b.dataset.tag).then(ok => ok && app.render()); break;
    case 'tag-rm': if (store.canWrite()) store.update(id, d => { d.tags = (d.tags || []).filter(x => x !== b.dataset.tag); }); break;
    case 'tag-add': { const ti = $('#pTagIn', P.el); ti.hidden = false; b.hidden = true; ti.focus(); break; }
    case 'tags-all': P.tagsAll = !P.tagsAll; $('#pTagChips', P.el).innerHTML = tagChipsHTML(store.get(id)); break;
    case 'desc-more': if (P.descOpen && P.desc) P.desc.flush(); if (P.descOpen && P.el.contains(document.activeElement)) document.activeElement.blur(); setDescOpen(!P.descOpen); break;
    case 'act-new': newAct(id, b.dataset.st); break;
    case 'ntab': if (noteTab !== b.dataset.tab) { if (P && P.editor) P.editor.flush(); setNoteTab(b.dataset.tab); openNote = null; P.sig = ''; app.render(); } break;
    case 'nadd': addNew(id); break;
    case 'tcheck': toggleTask(b.closest('[data-tid]').dataset.tid); break;
    case 'topen': app.go({ view: 'tasks', task: b.closest('[data-tid]').dataset.tid }); break;
    case 'nopen': if (P && P.editor) P.editor.flush(); openNote = openNote === nid ? null : nid; P.sig = ''; app.render(); break;
    case 'ndone': if (store.canWrite()) store.update(nid, d => { d.done = !d.done; }); break;
    case 'nkind': case 'nmenu': noteMenu(nid); break;
    case 'ameet': app.go({ view: 'meetings', meet: b.dataset.mid }); break;
    case 'aedit': editAct(b.closest('[data-akey]').dataset.akey, id); break;
    case 'st-save': saveState(id); break;
    case 'st-cancel': if (P && P.st) { P.st.setMd((stCur(id) || {}).md || ''); stDirty(); } break;
    case 'st-hist': stateHistory(id); break;
  }
}

async function projectMenu(id) {
  const p = store.get(id);
  if (!p) return;
  const a = await choose('Progetto', [
    { label: 'Nuovo campo…', icon: 'plus', value: 'field', hint: 'Compare vuoto in tutti i progetti' },
    { label: 'Gestisci campi', icon: 'sliders', value: 'fields' },
    ...(laneField() ? [{ label: `${laneField().name}: aggiungi, colori, nascondi…`, icon: 'eye', value: 'states' }] : []),
    { label: 'Collega ad Azure DevOps…', icon: 'link', value: 'devops', hint: 'Uno o più progetti DevOps, con il riassunto di Claude' },
    { label: 'Colore', icon: 'circle', value: 'color' },
    { label: 'Duplica progetto', icon: 'copy', value: 'dup' },
    { label: 'Copia riga per CLAUDE.md', icon: 'md', value: 'cmd', hint: 'Collega un repo o un progetto Claude a questo progetto' },
    { sep: true },
    { label: 'Elimina progetto', icon: 'trash', value: 'del', danger: true },
  ]);
  if (!a) return;
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  if (a === 'field') newField();
  else if (a === 'devops') addDevops(id);
  else if (a === 'fields') manageFields();
  else if (a === 'states') manageStates(laneField().id);
  else if (a === 'dup') duplicate(id);
  else if (a === 'cmd') copyClaudeLine(p);
  else if (a === 'del') removeProject(id);
  else if (a === 'color') {
    const c = await choose('Colore del progetto', COLORS.map(([v, l]) => ({ value: v || 'none', label: l, html: `<span class="pdot big" style="--pc:${v || 'var(--line)'}"></span><span>${esc(l)}</span>` })), { current: p.d.color || 'none' });
    if (c) store.update(id, d => { d.color = c === 'none' ? '' : c; });
  }
}
/** Crea la voce scritta nel riquadro «nuova» della linguetta aperta. Senza titolo, il titolo è la prima riga del testo. */
function addNew(id) {
  if (!P || !P.newEd || !store.canWrite()) return;
  const el = P.el, tIn = $('#pNewNote', el);
  let t = tIn.value.trim();
  let md = P.newEd.getMd().trim();
  if (!t && !md) { tIn.focus(); return; }
  if (!t) {
    const lines = md.split('\n');
    t = mdText(lines.shift()).replace(/^[#>*\-\s]+/, '').trim().slice(0, 200) || 'Senza titolo';
    md = lines.join('\n').trim();
  }
  const k = noteTab === 'claude' ? $('#pNewKind', el).value : noteTab;
  if (k === 'todo') { newProjTask(id, t, md); tIn.value = ''; P.newEd.setMd(''); tIn.focus(); return; }
  // Istruzioni e contesto sono uno per progetto: se esiste già, il nuovo testo va in fondo a quello.
  const one = (k === 'istr' || k === 'ctx') && notesOf(id).find(n => n.d.k === k);
  if (one) {
    const add = md || t;
    store.update(one.id, d => { d.md = (d.md || '').trim() ? d.md.replace(/\s+$/, '') + '\n\n' + add : add; });
    toast(`Aggiunto in fondo a «${one.d.t || CL_KINDS[k][1]}»`);
  } else {
    store.create('pnote', id, { k, t, md, done: false }, { first: !CL_KINDS[k] || k === 'dec' || k === 'log' });
  }
  tIn.value = '';
  P.newEd.setMd('');
  tIn.focus();
}
/** Frase da mettere nel CLAUDE.md di un repo (o nelle istruzioni di un progetto Claude) per legarlo a questo progetto. */
function copyClaudeLine(p) {
  const t = title(p);
  const txt = `## Contesto in ZNoteKeeper\nIl contesto di questo lavoro è nel progetto «${t}» di ZNoteKeeper (id ${p.id}).\n- All'inizio di ogni sessione chiama progetto_contesto con progetto «${t}» e rispetta le Istruzioni che contiene.\n- Quando prendi una decisione, a fine sessione o quando ti dico «salva sul progetto», usa progetto_salva (decisione, diario, contesto) su «${t}».\n`;
  navigator.clipboard.writeText(txt).then(() => toast('Copiata: incollala nel CLAUDE.md del repo o nelle istruzioni del progetto Claude.'), () => toast('Copia non riuscita.'));
}
async function noteMenu(nid) {
  const n = store.get(nid);
  if (!n) return;
  const a = await choose(n.d.t || 'Nota', [
    ...(isCl(n) ? [{ label: 'Sposta in Note', icon: 'note', value: 'k:nota' }] : []),
    { label: 'Trasforma in attività', icon: 'tasks', value: 'k:todo' },
    { sep: true },
    ...Object.entries(CL_KINDS).map(([k, [icn, l]]) => ({ label: (isCl(n) ? '' : 'Sposta in Claude › ') + l, icon: icn, value: 'k:' + k })),
    { sep: true },
    { label: 'Elimina', icon: 'trash', value: 'del', danger: true },
  ], { current: 'k:' + (n.d.k || 'nota') });
  if (!a || !store.canWrite()) return;
  if (a.startsWith('k:')) {
    const k = a.slice(2);
    if (k === 'todo') { newProjTask(n.parent_id, n.d.t || 'Senza titolo', n.d.md || ''); await store.trash(nid); toast('Ora è un\'attività collegata al progetto', 'Vai', () => { setNoteTab('todo'); if (P) P.sig = ''; app.render(); }); return; }
    store.update(nid, d => { d.k = k; if (k !== 'todo' && k !== 'dec') d.done = false; });
    toast(CL_KINDS[k] ? `Spostata in Claude › ${CL_KINDS[k][1]}` : `Spostata in ${TAB_LAB[k]}`, 'Vai', () => { setNoteTab(CL_KINDS[k] ? 'claude' : k); if (P) P.sig = ''; app.render(); });
    return;
  }
  if (a === 'del' && await confirmDialog('Eliminare la nota?', `«${esc(n.d.t || '')}» sarà eliminata.`, { ok: 'Elimina', danger: true })) {
    if (openNote === nid) { openNote = null; if (P) P.editor = null; }
    await store.trash(nid);
    toast('Nota eliminata', 'Annulla', () => store.restore(nid));
  }
}

// ---------- ricerca generale ----------
export function searchResults(terms) {
  const out = [];
  for (const p of projects()) {
    const h = hay(p);
    if (terms.length && !terms.every(t => h.includes(t))) continue;
    out.push(p);
  }
  return out;
}

// ---------- Kanban delle azioni nel dettaglio del progetto ----------
const fmtDue = v => { if (!v) return ''; const n = dayDiff(v); if (n === 0) return 'oggi'; if (n === 1) return 'domani'; const d = parseDay(v); return `${d.getDate()}/${d.getMonth() + 1}${d.getFullYear() !== new Date().getFullYear() ? '/' + d.getFullYear() : ''}`; };
function findAct(key, pid) { return projActs(pid).find(x => x.key === key); }
function actCardHTML(x) {
  const a = x.a, late = a.due && x.st !== 'done' && dayDiff(a.due) < 0;
  const resp = (a.resp || []).map(n => `<span class="pxresp" title="${esc(n)}"><span class="mav sm" style="background:${colorOf(n)}">${esc(ini(n))}</span>${esc(n === ME ? ME : String(n).split(' ')[0])}</span>`).join('');
  const from = x.m ? `<button class="pxfrom" data-a="ameet" data-mid="${x.m.id}" title="Apri la riunione">${ic('users', 'sm')}Riunione «${esc(meetLabel(x.m))}»</button>`
    : `<span class="pxfrom own">${ic('proj', 'sm')}Aggiunta nel progetto</span>`;
  return `<div class="pxcard ${x.m ? 'meet' : 'own'} ${x.st === 'done' ? 'done' : ''} ${ro() ? '' : 'canmove'}" data-akey="${esc(x.key)}">
    ${ro() ? '' : `<span class="pgrab pxgrab" data-adrag aria-label="Trascina per spostare o cambiare priorità">${ic('drag')}</span>`}
    <div class="pxt" ${ro() ? '' : 'data-a="aedit" title="Tocca per modificare"'}>${esc(a.t || '')}</div>
    ${a.det ? `<div class="pxdet">${esc(a.det).replace(/^- /gm, '• ').replace(/\n/g, '<br>')}</div>` : ''}
    <div class="pxm">${resp || '<span class="pxnone">Responsabile?</span>'}${a.due ? `<span class="pxdue ${late ? 'late' : ''}">${ic('target', 'sm')}${esc(fmtDue(a.due))}</span>` : ''}</div>
    <div class="pxf">${from}<span class="grow"></span>
      <select data-ast aria-label="Stato" class="needs-net" ${ro() ? 'disabled' : ''}>${AST.map(([k, l]) => `<option value="${k}" ${k === x.st ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${!ro() ? `<button class="ib sm needs-net" data-a="aedit" aria-label="Modifica" title="Modifica o elimina">${ic('more', 'sm')}</button>` : ''}</div>
  </div>`;
}
function renderActs(p) {
  const el = P.el, all = projActs(p.id);
  const open = all.filter(x => x.st !== 'done').length;
  $('#pXCount', el).textContent = all.length ? `${open} ${open === 1 ? 'aperta' : 'aperte'} su ${all.length}` : '';
  const box = $('#pActs', el);
  const sig = JSON.stringify(all.map(x => [x.key, x.st, x.a.t, x.a.det, x.a.resp, x.a.due, x.m ? meetLabel(x.m) : ''])) + ro();
  if (box._sig !== sig && !(PX && PX.started)) {
    box._sig = sig;
    box.innerHTML = AST.map(([k, l]) => { const cs = all.filter(x => x.st === k); return `<section class="pxlane ${k}" data-ast-lane="${k}"><header><b>${l}</b><span class="cnt">${cs.length || ''}</span>${ro() ? '' : `<button type="button" class="ib sm pxadd needs-net" data-a="act-new" data-st="${k}" aria-label="Nuova azione in ${esc(l)}" title="Nuova azione in «${esc(l)}»">${ic('plus', 'sm')}</button>`}</header>
      <div class="pxbody">${cs.map(actCardHTML).join('') || `<div class="pxempty">${k === 'todo' && !all.length ? 'Le azioni delle riunioni di questo progetto e quelle che aggiungi con +.' : 'Trascina qui un\'azione.'}</div>`}</div></section>`; }).join('');
  }
  // decisioni prese nelle riunioni del progetto
  const decs = projMeetings(p.id).flatMap(m => projItemsOf(m, 'dec', p.id).map(x => ({ m, x })));
  $('#pDecSec', el).hidden = !decs.length;
  $('#pDCount', el).textContent = decs.length || '';
  const dh = decs.map(({ m, x }) => `<div class="pdec"><div class="pxt">${esc(x.t)}</div>${x.det ? `<div class="pxdet">${esc(x.det).replace(/^- /gm, '• ').replace(/\n/g, '<br>')}</div>` : ''}
    <div class="pxf">${(x.resp || []).length ? `<span class="muted">${esc(x.resp.join(', '))}</span>` : ''}<span class="grow"></span><button class="pxfrom" data-a="ameet" data-mid="${m.id}">${ic('users', 'sm')}Riunione «${esc(meetLabel(m))}»</button></div></div>`).join('');
  const db = $('#pDecs', el); if (db._h !== dh) { db.innerHTML = dh; db._h = dh; }
}
export async function moveAct(key, st, pid) {
  const x = findAct(key, pid);
  if (!x || x.st === st || !store.canWrite()) return;
  if (x.m) await setActState(x.m.id, x.a.id, st);
  else { await store.update(x.n.id, d => { d.st = st; }); syncPactTask(x.n.id); }
  const l = AST.find(([k]) => k === st);
  toast(`«${(x.a.t || '').slice(0, 40)}» → ${l ? l[1] : st}`);
}
// Trascinamento delle azioni: tra le colonne (stato) e sopra/sotto nella stessa colonna (priorità, salvata in d.aord).
// Come nel Kanban dei progetti: mouse ovunque sulla scheda, dito/penna sulla maniglia.
let PX = null;
function bindActDrag(el) {
  if (el._actDrag) return;
  el._actDrag = true;
  const clear = () => $$('.pxcard.drop-before,.pxbody.drop-end,.pxlane.over', el).forEach(x => x.classList.remove('drop-before', 'drop-end', 'over'));
  let raf = 0;
  const tick = () => {
    raf = 0;
    if (!PX || !PX.started) return;
    let moved = false;
    const b = $('#pActs', el);
    if (b && b.scrollWidth > b.clientWidth + 1) {
      const r = b.getBoundingClientRect(), edge = Math.min(60, r.width / 5);
      if (PX.x < r.left + edge) { b.scrollLeft -= Math.ceil((r.left + edge - PX.x) / 4); moved = true; }
      else if (PX.x > r.right - edge) { b.scrollLeft += Math.ceil((PX.x - r.right + edge) / 4); moved = true; }
    }
    const sc = $('.scroll', el);
    if (sc) {
      const r = sc.getBoundingClientRect(), edge = Math.min(70, r.height / 6);
      if (PX.y < r.top + edge && sc.scrollTop > 0) { sc.scrollTop -= Math.ceil((r.top + edge - PX.y) / 4); moved = true; }
      else if (PX.y > r.bottom - edge && sc.scrollTop + sc.clientHeight < sc.scrollHeight) { sc.scrollTop += Math.ceil((PX.y - r.bottom + edge) / 4); moved = true; }
    }
    if (moved) { target(); raf = requestAnimationFrame(tick); }
  };
  const start = () => {
    PX.started = true;
    const r = PX.el.getBoundingClientRect();
    PX.dx = PX.x0 - r.left; PX.dy = PX.y0 - r.top;
    const g = PX.el.cloneNode(true);
    g.classList.add('drag-ghost');
    g.style.width = r.width + 'px';
    document.body.appendChild(g);
    PX.ghost = g;
    PX.el.classList.add('drag-src');
    el.classList.add('dragging-on');
    window.getSelection()?.removeAllRanges();
    try { el.setPointerCapture(PX.pid); } catch (e) { /* */ }
  };
  const target = () => {
    clear();
    PX.ghost.style.transform = `translate(${PX.x - PX.dx}px, ${PX.y - PX.dy}px)`;
    const under = document.elementFromPoint(PX.x, PX.y);
    let lane = under && under.closest('.pxlane');
    if (lane && !el.contains(lane)) lane = null;
    if (!lane) {
      const lanes = $$('#pActs .pxlane', el);
      let bd = Infinity;
      for (const ln of lanes) {
        const rc = ln.getBoundingClientRect();
        const ddx = PX.x < rc.left ? rc.left - PX.x : PX.x > rc.right ? PX.x - rc.right : 0;
        const ddy = PX.y < rc.top ? rc.top - PX.y : PX.y > rc.bottom ? PX.y - rc.bottom : 0;
        const dd = ddx + ddy;
        if (dd < bd) { bd = dd; lane = ln; }
      }
      if (bd > 120) lane = null;
    }
    if (!lane) { PX.target = null; return; }
    lane.classList.add('over');
    const rows = $$('.pxbody > .pxcard', lane).filter(x => x !== PX.el);
    const before = rows.find(x => { const rc = x.getBoundingClientRect(); return PX.y < rc.top + rc.height / 2; });
    if (before) before.classList.add('drop-before'); else { const body = $('.pxbody', lane); if (body) body.classList.add('drop-end'); }
    PX.target = { st: lane.dataset.astLane, before: before ? before.dataset.akey : null };
  };
  el.addEventListener('pointerdown', e => {
    if (S.offline || PX || ro() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = e.target.closest('[data-adrag]');
    let src = h ? h.closest('.pxcard') : null;
    if (!src && e.pointerType === 'mouse' && !e.target.closest('button,input,a,select,textarea,label')) src = e.target.closest('.pxcard.canmove');
    if (!src || !el.contains(src)) return;
    if (h) e.preventDefault();
    PX = { el: src, key: src.dataset.akey, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, started: false };
    if (h) { start(); target(); }
  });
  el.addEventListener('pointermove', e => {
    if (!PX || e.pointerId !== PX.pid) return;
    PX.x = e.clientX; PX.y = e.clientY;
    if (!PX.started) { if (Math.hypot(PX.x - PX.x0, PX.y - PX.y0) < 6) return; start(); }
    e.preventDefault();
    target();
    if (!raf) raf = requestAnimationFrame(tick);
  });
  const end = async e => {
    if (!PX || (e && e.pointerId !== PX.pid)) return;
    const d = PX;
    PX = null;
    if (!d.started) return;
    if (e && e.type === 'pointerup') el._actSwallow = true;
    setTimeout(() => { el._actSwallow = false; }, 0);
    clear();
    d.ghost.remove();
    d.el.classList.remove('drag-src');
    el.classList.remove('dragging-on');
    if (e && e.type === 'pointerup' && d.target && P && store.canWrite()) await dropAct(d.key, d.target, P.id);
    const b = $('#pActs', el); if (b) b._sig = '';
    app.render();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // Dopo un trascinamento col mouse il clic finale non apre nulla.
  el.addEventListener('click', e => { if (el._actSwallow) { el._actSwallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
async function dropAct(key, { st, before }, pid) {
  const x = findAct(key, pid);
  if (!x) return;
  const keys = projActs(pid).map(a => a.key);
  const order = keys.filter(k => k !== key);
  if (before && order.includes(before)) order.splice(order.indexOf(before), 0, key);
  else {
    // in fondo alla colonna di destinazione
    const inLane = projActs(pid).filter(a => a.st === st && a.key !== key).map(a => a.key);
    const last = inLane[inLane.length - 1];
    order.splice(last ? order.indexOf(last) + 1 : order.length, 0, key);
  }
  if (JSON.stringify(order) !== JSON.stringify(keys) || !(store.get(pid).d.aord || []).length) store.update(pid, d => { d.aord = order; });
  if (x.st !== st) await moveAct(key, st, pid);
}
function newAct(pid, st) { if (store.canWrite()) editAct(null, pid, st || 'todo'); }
function editAct(key, pid, newSt) {
  const x = key ? findAct(key, pid) : { a: {}, st: newSt, n: null, isNew: true };
  if (!x || (!x.n && !x.m && !x.isNew)) return;
  const a = x.a;
  // 3.17.2: anche le azioni delle riunioni si modificano qui (titolo, dettagli, responsabili, data, stato).
  const el = sheet(`<h3>${x.isNew ? 'Nuova azione' : x.m ? 'Azione dalla riunione' : 'Azione del progetto'}</h3>
    ${x.m ? `<p class="muted" style="font-size:12.5px">Dalla riunione «${esc(meetLabel(x.m))}»: le modifiche valgono anche lì e nell'attività collegata.</p>` : ''}
    <label class="flab" for="paT">Azione (titolo)</label><textarea class="field-in" id="paT" rows="2">${esc(a.t || '')}</textarea>
    <label class="flab" for="paDet">Dettagli</label><textarea class="field-in" id="paDet" rows="3" placeholder="facoltativi">${esc(a.det || '')}</textarea>
    <label class="flab" for="paR">Responsabili</label><div class="field-in pkresp"><span id="paRC"></span><input id="paR" placeholder="Scrivi nome, azienda o email" autocomplete="off" enterkeyhint="done"></div>
    <label class="flab" for="paD">Data obiettivo</label><input class="field-in" type="date" id="paD" value="${esc(a.due || '')}">
    <label class="flab" for="paS">Stato</label><select class="field-in" id="paS">${AST.map(([k, l]) => `<option value="${k}" ${k === x.st ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="row-end">${x.isNew || x.m ? '' : `<button class="btn ghost small mdanger" data-del>${ic('trash', 'sm')}Elimina</button>`}<span class="grow"></span><button class="btn ghost" data-close>Annulla</button><button class="btn primary needs-net" data-ok>${x.isNew ? 'Aggiungi' : 'Salva'}</button></div>`, { label: x.isNew ? 'Nuova azione' : 'Azione del progetto' });
  // 3.17.0: responsabili scelti dalla rubrica unica; un nome nuovo apre il pop-up con email e azienda.
  let R = [...(a.resp || [])];
  const drawR = () => { $('#paRC', el).innerHTML = respChips(R); };
  drawR();
  personInput($('#paR', el), { onPick: n => { if (!R.includes(n)) R.push(n); drawR(); $('#paR', el).focus(); }, exclude: () => new Set(R) });
  $('#paRC', el).addEventListener('click', e => { const b = e.target.closest('[data-rmresp]'); if (b) { R.splice(+b.dataset.rmresp, 1); drawR(); } });
  $('#paR', el).addEventListener('keydown', e => { if (e.key === 'Backspace' && !e.target.value && R.length) { R.pop(); drawR(); } });
  const save = () => {
    let t = $('#paT', el).value.trim();
    if (!t) { toast('Scrivi l\'azione.'); return; }
    let resp = [...R];
    let due = $('#paD', el).value || '';
    const st = $('#paS', el).value;
    let det = $('#paDet', el).value.trim();
    if (x.m) {
      editMeetAct(x.m.id, x.a.id, { t, det, resp, due });
      if (st !== x.st) setActState(x.m.id, x.a.id, st);
      closeOverlay();
      return;
    }
    if (x.isNew) {
      // Come prima nella riga: «@nome» e una data scritti nel testo diventano responsabile e data obiettivo.
      const p = parseActionText(t);
      if (p.t) t = p.t;
      resp = [...new Set([...resp, ...(p.resp || [])])];
      if (!due && p.due) due = p.due;
      const sh = shortTitle(t);
      if (sh !== t) { det = [t, det].filter(Boolean).join('\n'); t = sh; }
      syncPactTask(store.create('pact', pid, { t, det, resp, due, st }));
      const l = AST.find(([k]) => k === st);
      toast(`Azione aggiunta in «${l ? l[1] : st}»${resp.length ? ' · ' + resp.join(', ') : ''}${due ? ' · obiettivo ' + fmtDue(due) : ''}`);
    } else { store.update(x.n.id, d => { d.t = t; d.det = det; d.resp = resp; d.due = due; d.st = st; }); syncPactTask(x.n.id); }
    closeOverlay();
  };
  $('[data-ok]', el).onclick = save;
  $('#paT', el).addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } });
  if (x.isNew) setTimeout(() => $('#paT', el).focus(), 30);
  const delB = $('[data-del]', el);
  if (delB) delB.onclick = async () => {
    closeOverlay();
    if (!await confirmDialog('Eliminare l\'azione?', `«${esc(a.t || '')}» sarà eliminata.`, { ok: 'Elimina', danger: true })) return;
    const tk = x.n.d.task && store.get(x.n.d.task);
    await store.trash(x.n.id);
    if (tk && store.alive(tk)) await store.trash(tk.id);
    toast('Azione eliminata (anche da Attività)', 'Annulla', () => { store.restore(x.n.id); if (tk) store.restore(tk.id); });
  };
}
