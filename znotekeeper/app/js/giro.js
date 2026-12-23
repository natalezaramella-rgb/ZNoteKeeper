// 3.20.0 — «Giro progetti»: in riunione si fa il punto sui progetti uno alla volta, come in un carosello.
// Si scelgono i progetti (tag, stato, solo con azioni aperte) e chi c'è; per ogni progetto si aggiorna
// l'«Ultimo stato progetto» (nuova versione), si prendono appunti e si assegnano azioni; «Fatto» lo toglie dalla fila.
// Tutto finisce in una Riunione (kind 'meeting', cifrata) con d.giro: un capitolo di appunti per progetto e le azioni
// con x.proj, che compaiono nel Kanban del progetto e in Attività; dalla riunione si manda il report a tutti.
import { ic } from './icons.js';
import { $, $$, esc, debounce, toast, fmtDay, pad, dayDiff, sheet, closeOverlay, promptDialog } from './ui.js';
import * as store from './store.js';
import { app } from './ctx.js';
import { projTagsOf } from './tags.js';
import { tc } from './tagcolor.js';
import { personInput } from './pick.js';
import * as meet from './meet.js';
import * as projects from './projects.js';

const ME = meet.ME;
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const OFF_RX = /conclu|archiv|chius|annull|cancell|abbandon|termin/i;
const NOSTATE = '';
const ptitle = p => (p && p.d && p.d.title) || 'Senza titolo';
const stOf = p => { const f = projects.laneField(); return f ? ((p.d.f || {})[f.id] || '') : ''; };
const dm = iso => { const d = new Date(iso); return `${d.getDate()}/${d.getMonth() + 1}`; };
const dmy = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const presets = () => (Array.isArray(store.settings().giroPresets) ? store.settings().giroPresets : []);
const openCount = pid => projects.projActs(pid).filter(x => x.st !== 'done').length;

// ---------- livello a tutto schermo ----------
let L = null;           // { el, mode: 'setup'|'giro'|'fine', mid, ... }
let listening = false;
function layer() {
  if (L && L.el.isConnected) return L.el;
  const el = document.createElement('div');
  el.className = 'glayer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Giro progetti');
  const ov = document.getElementById('overlay');
  ((ov && ov.parentElement) || document.body).appendChild(el);
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChangeEv);
  el.addEventListener('keydown', onKey);
  bindSwipe(el);
  L = { el };
  if (!listening) { listening = true; store.onChange(debounce(() => { if (L && L.el.isConnected && L.mode === 'giro') refreshLive(); }, 200)); }
  return el;
}
function close() {
  if (!L) return;
  if (L.mode === 'giro' || L.mode === 'fine') saveCur();
  L.el.remove();
  L = null;
}

// ---------- 1. scelta dei progetti ----------
function stateOpts() {
  const f = projects.laneField();
  return f ? [...(f.opts || []), NOSTATE] : [NOSTATE];
}
function defaultStates() {
  const f = projects.laneField();
  const hid = f ? projects.hiddenOf(f.id) : [];
  return stateOpts().filter(o => !hid.includes(o) && !OFF_RX.test(o));
}
/** Apre la scelta. pids (da Progetti con filtri attivi): quei progetti già scelti. */
export function openSetup({ pids = null, fromProjects = false } = {}) {
  if (!store.canWrite()) return;
  const last = presets()[0];
  layer();
  Object.assign(L, {
    mode: 'setup',
    preset: '',
    tags: new Set(),
    states: new Set(defaultStates()),
    onlyOpen: false,
    skip: new Set(),
    only: fromProjects && pids ? new Set(pids) : null,
    people: last && Array.isArray(last.people) && last.people.length ? [...new Set([ME, ...last.people])] : [ME],
    name: '',
  });
  renderSetup();
}
function candidates() {
  return projects.allProjects().filter(p => {
    if (L.only && !L.only.has(p.id)) return false;
    if (!L.states.has(stOf(p))) return false;
    if (L.tags.size && !projTagsOf(p).some(t => L.tags.has(t))) return false;
    if (L.onlyOpen && !openCount(p.id)) return false;
    return true;
  });
}
function chip(on, label, attrs, extra = '') {
  return `<button type="button" class="gchip ${on ? 'on' : ''}" aria-pressed="${on}" ${attrs}>${label}${extra}</button>`;
}
function renderSetup() {
  const el = L.el;
  const all = projects.allProjects();
  const base = all.filter(p => (!L.only || L.only.has(p.id)) && L.states.has(stOf(p)));
  const tcount = new Map();
  for (const p of base) for (const t of projTagsOf(p)) tcount.set(t, (tcount.get(t) || 0) + 1);
  for (const t of L.tags) if (!tcount.has(t)) tcount.set(t, 0);
  const scount = new Map();
  for (const p of all) if (!L.only || L.only.has(p.id)) { const s = stOf(p); scount.set(s, (scount.get(s) || 0) + 1); }
  const list = candidates();
  const inc = list.filter(p => !L.skip.has(p.id));
  const ps = presets();
  const keep = $('#gFindTag', el) && document.activeElement === $('#gFindTag', el);
  const ft = (L.tagq || '').trim();
  const sc0 = $('.gscroll', el), top = sc0 ? sc0.scrollTop : 0; // 3.20.4: la pagina resta dov'era
  el.innerHTML = `
    <div class="gtop">
      <div class="gtitle">${ic('meet')}<div><h2>Giro progetti</h2><p>Scegli i progetti di cui parlare: poi li vedi uno alla volta.</p></div></div>
      <span class="grow"></span>
      <button class="ib" data-g="close" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button>
    </div>
    <div class="gscroll"><div class="gsetup">
      <section class="gbox">
        ${ps.length ? `<h3>Giri salvati</h3><div class="gchips">${ps.map((p, i) => chip(L.preset === p.name, esc(p.name), `data-g="preset" data-i="${i}"`)).join('')}</div>` : ''}
        ${L.only ? `<div class="gnote">${ic('filter', 'sm')}<span>Partito da Progetti: ci sono solo i ${L.only.size} progetti che vedevi.</span><button type="button" class="linkbtn" data-g="unonly">Usa tutti i progetti</button></div>` : ''}
        <h3>Tag</h3>
        <div class="gchips">${[...tcount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'it')).filter(([t]) => !ft || norm(t).includes(norm(ft)) || L.tags.has(t)).slice(0, ft ? 60 : 24)
          .map(([t, n]) => chip(L.tags.has(t), '#' + esc(t), `data-g="tag" data-t="${esc(t)}"${tc(t)}`, ` <span class="n">${n}</span>`)).join('') || '<span class="muted">Nessun tag nei progetti.</span>'}</div>
        <label class="gfindtag">${ic('search', 'sm')}<input id="gFindTag" type="search" placeholder="Cerca un tag" value="${esc(ft)}" autocomplete="off" aria-label="Cerca un tag"></label>
        <p class="ghint">Con più tag basta che il progetto ne abbia uno.</p>
        <h3>Stato del progetto</h3>
        <div class="gchips">${stateOpts().map(o => chip(L.states.has(o), esc(o || 'Senza stato'), `data-g="st" data-s="${esc(o)}"`, ` <span class="n">${scount.get(o) || 0}</span>`)).join('')}</div>
        <p class="ghint">Conclusi e archiviati (e gli stati che tieni nascosti) partono spenti.</p>
        <label class="gcheck"><input type="checkbox" data-g="open" ${L.onlyOpen ? 'checked' : ''}> Solo progetti con azioni aperte</label>
        <h3>Chi c'è</h3>
        <div class="gchips">${L.people.map((n, i) => `<span class="gchip on">${esc(n)}${n === ME ? '' : `<button type="button" class="gx" data-g="rmp" data-i="${i}" aria-label="Togli ${esc(n)}">×</button>`}</span>`).join('')}</div>
        <label class="gfindtag">${ic('plus', 'sm')}<input id="gAddP" placeholder="Aggiungi una persona (nome, azienda o email)" autocomplete="off" aria-label="Aggiungi una persona"></label>
      </section>
      <section class="gbox gwide">
        <div class="ghead"><h3>Progetti del giro</h3><span class="muted">${inc.length} di ${list.length} · togli quelli da saltare</span></div>
        <div class="glist">${list.map(p => {
          const on = !L.skip.has(p.id), n = openCount(p.id), s = stOf(p);
          return `<label class="grow2 ${on ? '' : 'off'}"><input type="checkbox" data-g="skip" data-id="${p.id}" ${on ? 'checked' : ''}>
            <span class="gt"><b>${esc(ptitle(p))}</b><small>${[s, projTagsOf(p).slice(0, 4).map(t => '#' + t).join(' ')].filter(Boolean).map(esc).join(' · ')}</small></span>
            <span class="gbadge ${n ? '' : 'z'}">${n ? n + (n === 1 ? ' aperta' : ' aperte') : 'nessuna azione'}</span></label>`;
        }).join('') || '<p class="muted gempty">Nessun progetto con questi filtri.</p>'}</div>
        <div class="gstart">
          <label class="gname">Oggetto <input id="gObj" value="${esc(L.obj || '')}" placeholder="${esc('Giro progetti' + (L.name ? ' · ' + L.name : ''))}" autocomplete="off"></label>
          <label class="gname">Salva il giro come <input id="gName" value="${esc(L.name)}" placeholder="es. Team lunedì (facoltativo)" autocomplete="off"></label>
          <button type="button" class="btn primary gbig needs-net" data-g="start" ${inc.length ? '' : 'disabled'}>${ic('meet', 'sm')}Inizia il giro (${inc.length})</button>
        </div>
      </section>
    </div></div>`;
  const sc1 = $('.gscroll', el); if (sc1 && top) sc1.scrollTop = top;
  const ai = $('#gAddP', el);
  personInput(ai, { onPick: n => { if (!L.people.includes(n)) L.people.push(n); renderSetup(); setTimeout(() => { const x = $('#gAddP', L.el); if (x) x.focus(); }, 0); }, exclude: () => new Set(L.people) });
  if (keep) { const i = $('#gFindTag', el); i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); }
}
function startGiro() {
  const pids = candidates().filter(p => !L.skip.has(p.id)).map(p => p.id);
  if (!pids.length || !store.canWrite()) return;
  const name = ($('#gName', L.el) || {}).value?.trim() || L.name.trim();
  if (name) {
    const pr = { name, tags: [...L.tags], states: [...L.states], onlyOpen: L.onlyOpen, people: L.people.filter(n => n !== ME) };
    store.update('settings', d => { d.giroPresets = [pr, ...(Array.isArray(d.giroPresets) ? d.giroPresets : []).filter(x => x.name !== name)].slice(0, 12); });
  }
  const mid = meet.newMeetingQuiet({
    title: (($('#gObj', L.el) || {}).value || L.obj || '').trim() || ('Giro progetti' + (name ? ' · ' + name : '')),
    people: L.people.map(n => ({ n })),
    giro: { pids, done: [], later: [], cur: pids[0], notes: {}, upd: {}, open: true },
  });
  if (mid) openGiro(mid);
}

// ---------- 2. il giro ----------
export function openGiro(mid) {
  const m = store.get(mid);
  if (!m || !m.d || !m.d.giro) return;
  layer();
  Object.assign(L, { mode: 'giro', mid, closed: new Set(), resp: new Set(), stDraft: null, kind: 'act' });
  if (!G().cur || !G().pids.includes(G().cur)) setG(g => { g.cur = g.pids.find(p => !g.done.includes(p)) || g.pids[0]; });
  renderGiro();
}
const M = () => store.get(L.mid);
const G = () => (M() && M().d.giro) || { pids: [], done: [], later: [], notes: {}, upd: {} };
function setG(fn) { return store.update(L.mid, d => { d.giro = d.giro || {}; fn(d.giro, d); }); }
const alivePids = () => G().pids.filter(id => { const p = store.get(id); return p && store.alive(p); });

/** Appunti della riunione: un capitolo per progetto con lo stato aggiornato e gli appunti. */
function composeMd(g, d) {
  const out = [];
  for (const pid of g.pids) {
    const p = store.get(pid); if (!p || !p.d) continue;
    const notes = String((g.notes || {})[pid] || '').trim();
    const st = (g.upd || {})[pid] ? ((p.d.state && p.d.state.md) || '').trim() : '';
    if (!notes && !st) continue;
    out.push(`## ${ptitle(p)}`, '');
    if (st) out.push(`**Stato:** ${st.replace(/\n+/g, ' ')}`, '');
    if (notes) out.push(notes, '');
  }
  d.md = out.join('\n').trim();
}
/** Salva lo stato del progetto corrente se è cambiato (nuova versione). */
function saveCur() {
  if (!L || !L.mid) return;
  const pid = G().cur;
  const ta = $('#gSt', L.el);
  if (ta && pid && ta.dataset.pid === pid) {
    if (projects.saveProjState(pid, ta.value)) setG((g, d) => { g.upd = { ...(g.upd || {}), [pid]: true }; composeMd(g, d); });
  }
  const nt = $('#gNt', L.el);
  if (nt && nt.dataset.pid === pid) saveNotes.flush(L.mid, pid, nt.value);
  // 3.20.2: un'azione scritta ma non ancora aggiunta non si perde andando avanti o uscendo.
  const at = $('#gAt', L.el);
  if (at && at.value.trim() && at.dataset.pid === pid) { const t = at.value.trim(); addAct(true); toast('Azione aggiunta: «' + t.slice(0, 40) + '»'); }
}
const saveNotes = debounce((mid, pid, v) => {
  const m = store.get(mid); if (!m || !m.d || !m.d.giro) return;
  if (((m.d.giro.notes || {})[pid] || '') === v) return;
  store.update(mid, d => { d.giro.notes = { ...(d.giro.notes || {}), [pid]: v }; composeMd(d.giro, d); });
}, 500);

/** La riunione precedente (giro o riunione del progetto) in cui si è parlato del progetto. */
function prevMeeting(pid) {
  const m = M(), here = new Date(m.d.start || Date.now());
  return meet.projMeetings(pid).filter(x => x.id !== m.id && new Date(x.d.start || 0) < here).sort((a, b) => String(b.d.start).localeCompare(String(a.d.start)))[0] || null;
}
const prevKeys = pid => { const pm = prevMeeting(pid); return new Set(pm ? meet.projItemsOf(pm, 'act', pid).map(a => pm.id + ':' + a.id) : []); };
function actRow(x, mid) {
  const done = x.st === 'done', a = x.a;
  const late = a.due && !done && dayDiff(a.due) < 0;
  const isNew = x.m && x.m.id === mid;
  const meta = [(a.resp || []).join(', ') || 'nessuno', a.due ? (late ? 'scaduta ' : 'entro ') + fmtDay(a.due) : ''].filter(Boolean).join(' · ');
  return `<div class="gact ${done ? 'done' : ''}">
      <button type="button" class="gck ${late ? 'late' : ''} needs-net" data-g="ack" data-k="${esc(x.key)}" aria-label="${done ? 'Riapri' : 'Segna fatta'}: ${esc(a.t || '')}">${done ? ic('check', 'sm') : ''}</button>
      <div class="gat"><div class="t">${esc(a.t || 'Azione')}</div><div class="m ${late ? 'late' : ''}">${esc(meta)}</div></div>
      ${isNew ? '<span class="gnew">nuova</span>' : ''}</div>`;
}
/** 3.21.0: le azioni decise l'ultima volta, fatte e non fatte, in cima alla scheda. */
function prevHTML(pid) {
  const pm = prevMeeting(pid); if (!pm) return '';
  const keys = prevKeys(pid); if (!keys.size) return '';
  const xs = projects.projActs(pid).filter(x => keys.has(x.key));
  if (!xs.length) return '';
  const nd = xs.filter(x => x.st === 'done').length;
  const sorted = [...xs.filter(x => x.st !== 'done'), ...xs.filter(x => x.st === 'done')];
  return `<div class="gprev"><div class="glab"><span>Azioni dal punto del ${dm(pm.d.start)}</span><span class="gpc ${nd === xs.length ? 'ok' : ''}">${nd} di ${xs.length} fatte</span></div>
    <div class="gacts">${sorted.map(x => actRow(x, L.mid)).join('')}</div></div>`;
}
function decsHTML(pid) {
  const ds = meet.projItemsOf(M(), 'dec', pid);
  if (!ds.length) return '';
  return `<div class="glab"><span>Decisioni</span><span class="muted">${ds.length}</span></div>` + ds.map(x => `<div class="gact gdec"><span class="gdi">${ic('flag', 'sm')}</span><div class="gat"><div class="t">${esc(x.t)}</div>${(x.resp || []).length ? `<div class="m">${esc(x.resp.join(', '))}</div>` : ''}</div><span class="gnew">nuova</span></div>`).join('');
}
function sinceInfo(p) {
  const m = M();
  const prev = prevMeeting(p.id);
  const since = prev ? prev.d.start : null;
  const parts = [];
  const nn = store.children(p.id, 'pnote').filter(n => store.alive(n) && (!since || n.created_at > since));
  const ncl = nn.filter(n => n.d.by === 'claude').length;
  if (since) {
    if (nn.length - ncl) parts.push(`${nn.length - ncl} ${nn.length - ncl === 1 ? 'nota nuova' : 'note nuove'}`);
    if (ncl) parts.push(`Claude ha scritto ${ncl} ${ncl === 1 ? 'volta' : 'volte'}`);
  }
  const s = p.d.state;
  if (s && s.at) parts.push(`stato v${s.v || 1} del ${dm(s.at)}`);
  const acts = projects.projActs(p.id).filter(x => x.st !== 'done');
  const late = acts.filter(x => x.a.due && dayDiff(x.a.due) < 0).length;
  parts.push(acts.length ? `${acts.length} ${acts.length === 1 ? 'azione aperta' : 'azioni aperte'}${late ? `, ${late} in ritardo` : ''}` : 'nessuna azione aperta');
  return { head: prev ? `Dall'ultimo punto (${dm(prev.d.start)})` : 'Situazione', text: parts.join(' · ') };
}
function stripHTML() {
  const g = G(), ids = alivePids();
  return ids.map(id => {
    const p = store.get(id), cur = id === g.cur, done = g.done.includes(id), later = (g.later || []).includes(id);
    return `<button type="button" class="gcard ${cur ? 'cur' : ''} ${done ? 'done' : ''}" data-g="jump" data-id="${id}" aria-current="${cur}">
      <small>${done ? ic('check', 'sm') + 'fatto' : cur ? 'ora' : later ? 'rimandato' : 'da fare'}</small><b>${esc(ptitle(p))}</b></button>`;
  }).join('') + `<button type="button" class="gcard gadd needs-net" data-g="addp" title="Aggiungi al giro un progetto dimenticato">${ic('plus', 'sm')}<b>Progetto</b></button>`;
}
function actsHTML(pid) {
  const pk = prevKeys(pid);
  const rows = projects.projActs(pid).filter(x => !pk.has(x.key) && (x.st !== 'done' || L.closed.has(x.key)));
  if (rows.length) return rows.map(x => actRow(x, L.mid)).join('');
  return `<p class="muted gempty">${pk.size ? 'Nessun\'altra azione aperta.' : 'Nessuna azione aperta.'}</p>`;
}
/** 3.21.0: lo stato del progetto (campo delle colonne del Kanban) si cambia dalla scheda. */
function stSelHTML(p) {
  const f = projects.laneField(); if (!f) return '';
  const v = stOf(p);
  return `<label class="gstsel" title="Stato del progetto">${ic('flag', 'sm')}<select data-g="pst" data-id="${p.id}" class="needs-net" aria-label="Stato del progetto">${[...(f.opts || []), ''].map(o => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(o || 'Senza stato')}</option>`).join('')}</select>${ic('chev', 'sm')}</label>`;
}
function respHTML() {
  const ppl = [...new Set([...(M().d.people || []).map(p => p.n), ...L.resp])];
  return ppl.map(n => chip(L.resp.has(n), esc(n), `data-g="resp" data-n="${esc(n)}"`)).join('');
}
function renderGiro() {
  const el = L.el, g = G(), ids = alivePids();
  if (!ids.length) { close(); toast('Nel giro non ci sono più progetti.'); return; }
  const pid = ids.includes(g.cur) ? g.cur : ids[0];
  const p = store.get(pid);
  const ndone = g.done.filter(id => ids.includes(id)).length;
  const si = sinceInfo(p);
  const st = stOf(p), tags = projTagsOf(p);
  const stMd = (p.d.state && p.d.state.md) || '';
  el.innerHTML = `
    <div class="gtop">
      <div class="gtitle">${ic('meet')}<div><button type="button" class="gtbtn" data-g="rename" title="Cambia l'oggetto della riunione"><h2>${esc(M().d.title || 'Giro progetti')}</h2>${ic('pen', 'sm')}</button><p>${ndone} di ${ids.length} progetti fatti</p></div></div>
      <span class="grow"></span>
      <button type="button" class="btn ghost small" data-g="fine">${ic('list', 'sm')}<span class="lbl">Riepilogo</span></button>
      <button class="ib" data-g="close" aria-label="Esci: il giro resta da riprendere" title="Esci (Esc): riprendi dalla riunione">${ic('close')}</button>
    </div>
    <div class="gprog" aria-hidden="true"><i style="width:${Math.round(100 * ndone / ids.length)}%"></i></div>
    <div class="gstrip" id="gStrip">${stripHTML()}</div>
    <div class="gscroll" id="gScroll"><article class="gmain" id="gMain" data-pid="${pid}">
      <header class="ghero">
        <div class="gwho">
          <div class="gpos">Progetto ${ids.indexOf(pid) + 1} di ${ids.length}</div>
          <h1>${esc(ptitle(p))}</h1>
          <div class="gchips">${tags.slice(0, 6).map(t => `<span class="chip tag"${tc(t)}>#${esc(t)}</span>`).join('')}${stSelHTML(p)}
            <span class="pownrow gown" id="gOwn">${projects.ownerHTML(p)}</span>
            <button type="button" class="linkbtn" data-g="openp" data-id="${pid}">${ic('proj', 'sm')}Apri il progetto</button></div>
        </div>
        <div class="gsince"><b>${esc(si.head)}</b><span>${esc(si.text)}</span></div>
      </header>
      <div class="gcols">
        <div class="gcol">
          <div class="glab"><label for="gSt">Ultimo stato progetto</label><span id="gStF" class="gflag"></span></div>
          <textarea id="gSt" data-pid="${pid}" rows="3" placeholder="Com'è messo il progetto, in due righe">${esc(stMd)}</textarea>
          <div class="glab"><label for="gNt">Appunti del punto</label></div>
          <textarea id="gNt" data-pid="${pid}" rows="6" placeholder="Scrivi mentre parlate: finiscono nella riunione, sotto il nome del progetto, e nelle note del progetto quando chiudi il giro.">${esc((g.notes || {})[pid] || '')}</textarea>
        </div>
        <div class="gcol">
          <div id="gPrev">${prevHTML(pid)}</div>
          <div class="glab"><span>Azioni aperte</span><span class="muted" id="gActN"></span></div>
          <div id="gActs" class="gacts">${actsHTML(pid)}</div>
          <div id="gDecs" class="gacts">${decsHTML(pid)}</div>
          <div class="gnewact ${L.kind === 'dec' ? 'isdec' : ''}">
            <div class="gseg" role="group" aria-label="Cosa aggiungi"><button type="button" data-g="kind" data-k="act" aria-pressed="${L.kind !== 'dec'}">${ic('arrow', 'sm')}Azione</button><button type="button" data-g="kind" data-k="dec" aria-pressed="${L.kind === 'dec'}">${ic('flag', 'sm')}Decisione</button></div>
            <input id="gAt" data-pid="${pid}" placeholder="${L.kind === 'dec' ? 'Cosa avete deciso' : 'Cosa va fatto (anche «@Marco entro 12/1»)'}" aria-label="${L.kind === 'dec' ? 'Nuova decisione' : 'Nuova azione'}" autocomplete="off" enterkeyhint="done">
            <div class="gchips gresp"><span class="muted">${L.kind === 'dec' ? 'Responsabili' : 'Assegna a'}</span><span id="gResp">${respHTML()}</span></div>
            <label class="gfindtag">${ic('plus', 'sm')}<input id="gRespIn" placeholder="Altra persona" autocomplete="off" aria-label="Assegna a un'altra persona"></label>
            <div class="gdue"><label for="gAd">Data obiettivo</label><input id="gAd" type="date"><button type="button" class="btn primary needs-net" data-g="addact">${ic('plus', 'sm')}Aggiungi</button></div>
          </div>
        </div>
      </div>
    </article></div>
    <div class="gbar">
      <button type="button" class="btn ghost" data-g="prev" aria-label="Indietro" ${ids.indexOf(pid) ? '' : 'disabled'}>${ic('back', 'sm')}<span class="gl">Indietro</span></button>
      <span class="grow"></span>
      <button type="button" class="btn ghost" data-g="later" title="Lo rimetti in fondo alla fila">Rimanda in fondo</button>
      <button type="button" class="btn primary gbig" data-g="next" title="Fatto: passa al prossimo (Ctrl+Invio)">${g.done.includes(pid) ? 'Avanti' : 'Fatto, avanti'}${ic('back', 'sm flip')}</button>
    </div>`;
  personInput($('#gRespIn', el), { onPick: n => { L.resp.add(n); $('#gResp', L.el).innerHTML = respHTML(); } });
  stFlag();
  const cur = $('.gcard.cur', el); if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  { const ob = $('#gOwn', el); if (ob) projects.bindOwner(ob, () => pid, () => { const q = store.get(pid); if (q && ob.isConnected) ob.innerHTML = projects.ownerHTML(q); }); }
}
function stFlag() {
  const ta = $('#gSt', L.el), f = $('#gStF', L.el); if (!ta || !f) return;
  const p = store.get(ta.dataset.pid), cur = ((p && p.d.state && p.d.state.md) || '').trim();
  const ch = ta.value.trim() !== cur;
  f.textContent = ch ? 'Nuova versione: si salva quando vai avanti' : ((G().upd || {})[ta.dataset.pid] ? 'Aggiornato in questo giro' : 'Invariato');
  f.classList.toggle('on', ch || !!(G().upd || {})[ta.dataset.pid]);
}
/** Dopo un cambiamento dei dati: ridisegna fila e azioni, mai i campi in cui si scrive. */
function refreshLive() {
  const s = $('#gStrip', L.el); if (s) s.innerHTML = stripHTML();
  const main = $('#gMain', L.el); if (!main) return;
  const a = $('#gActs', L.el); if (a) a.innerHTML = actsHTML(main.dataset.pid);
  const pv = $('#gPrev', L.el); if (pv) pv.innerHTML = prevHTML(main.dataset.pid);
  const dc = $('#gDecs', L.el); if (dc) dc.innerHTML = decsHTML(main.dataset.pid);
  stFlag();
}
function go(pid) {
  saveCur();
  setG(g => { g.cur = pid; });
  L.resp = new Set();
  renderGiro();
  const sc = $('#gScroll', L.el); if (sc) sc.scrollTop = 0;
}
function next() {
  const g = G(), ids = alivePids(), pid = g.cur;
  saveCur();
  const done = [...new Set([...g.done, pid])];
  setG(gg => { gg.done = done; gg.later = (gg.later || []).filter(x => x !== pid); });
  const i = ids.indexOf(pid);
  const nx = [...ids.slice(i + 1), ...ids.slice(0, i)].find(x => !done.includes(x));
  if (nx) go(nx); else showFine();
}
function later() {
  const g = G(), pid = g.cur;
  saveCur();
  setG(gg => { gg.pids = [...gg.pids.filter(x => x !== pid), pid]; gg.later = [...new Set([...(gg.later || []), pid])]; gg.done = gg.done.filter(x => x !== pid); });
  const ids = alivePids();
  const nx = ids.find(x => !G().done.includes(x) && x !== pid) || pid;
  go(nx);
}
function addAct(quiet = false) {
  const inp = $('#gAt', L.el), dd = $('#gAd', L.el);
  const raw = inp.value.trim(); if (!raw) { if (!quiet) inp.focus(); return; }
  const pa = meet.parseActionText(raw);
  const resp = [...new Set([...L.resp, ...(pa.resp || [])])];
  const pid = G().cur;
  if (L.kind === 'dec') {
    if (!meet.addMeetDec(L.mid, { t: pa.t || raw, resp, proj: pid })) return;
  } else if (!meet.addMeetAct(L.mid, { t: pa.t, resp, due: dd.value || pa.due || '', proj: pid })) return;
  inp.value = ''; dd.value = '';
  L.resp = new Set(); $('#gResp', L.el).innerHTML = respHTML();
  $('#gActs', L.el).innerHTML = actsHTML(pid);
  $('#gDecs', L.el).innerHTML = decsHTML(pid);
  if (!quiet) inp.focus();
}

/** 3.20.5: aggiunge al giro un progetto dimenticato (con ricerca per nome o #tag e filtro per stato), subito dopo quello corrente. */
function addProject() {
  saveCur();
  const inG = new Set(G().pids);
  const all = projects.allProjects().filter(p => !inG.has(p.id));
  if (!all.length) { toast('Tutti i progetti sono già nel giro.'); return; }
  const F = { q: '', states: new Set(defaultStates()) };
  const el = sheet(`<h3>Aggiungi un progetto al giro</h3>
    <label class="gfindtag">${ic('search', 'sm')}<input id="gApQ" type="search" placeholder="Cerca per nome o #tag" autocomplete="off" aria-label="Cerca un progetto"></label>
    <div class="gchips gapst"></div>
    <div class="gaplist"></div>`, { label: 'Aggiungi un progetto al giro' });
  el.classList.add('gapsheet');
  const draw = () => {
    const terms = norm(F.q).split(/\s+/).filter(Boolean);
    const vis = all.filter(p => F.states.has(stOf(p)) && terms.every(t => t.startsWith('#') ? projTagsOf(p).some(x => norm(x).startsWith(t.slice(1))) : norm(ptitle(p) + ' ' + projTagsOf(p).join(' ')).includes(t)));
    $('.gapst', el).innerHTML = stateOpts().map(o => chip(F.states.has(o), esc(o || 'Senza stato'), `data-aps="${esc(o)}"`, ` <span class="n">${all.filter(p => stOf(p) === o).length}</span>`)).join('');
    $('.gaplist', el).innerHTML = vis.slice(0, 80).map(p => `<button type="button" class="opt" data-apid="${p.id}">${ic('proj')}<span>${esc(ptitle(p))}<small>${esc([stOf(p), projTagsOf(p).slice(0, 3).map(t => '#' + t).join(' ')].filter(Boolean).join(' · '))}</small></span></button>`).join('')
      || '<p class="muted gempty">Nessun progetto con questi filtri.</p>';
  };
  draw();
  const q = $('#gApQ', el);
  q.addEventListener('input', () => { F.q = q.value; draw(); });
  el.addEventListener('click', async e => {
    const c = e.target.closest('[data-aps]');
    if (c) { const o = c.dataset.aps; F.states.has(o) ? F.states.delete(o) : F.states.add(o); draw(); return; }
    const b = e.target.closest('[data-apid]'); if (!b) return;
    const pid = b.dataset.apid;
    closeOverlay();
    if (!L || L.mode !== 'giro') return;
    await setG(g => { if (g.pids.includes(pid)) return; const i = g.pids.indexOf(g.cur); g.pids.splice(i + 1, 0, pid); });
    go(pid);
    toast('«' + ptitle(store.get(pid)) + '» aggiunto al giro');
  });
}

async function rename() {
  const m = M(); if (!m || !store.canWrite()) return;
  const v = await promptDialog('Oggetto della riunione', { label: 'Oggetto', value: m.d.title || '', ok: 'Salva' });
  if (!v) return;
  const t = String(v.value || '').trim(); if (!t || t === m.d.title) return;
  await store.update(L.mid, d => { d.title = t; });
  const h = $('.gtbtn h2', L.el); if (h) h.textContent = t;
}

// ---------- 3. riepilogo ----------
function showFine() {
  saveCur();
  L.mode = 'fine';
  const el = L.el, m = M(), g = G(), ids = alivePids();
  const acts = (m.d.act || []).filter(a => a.proj);
  const ndone = g.done.filter(id => ids.includes(id)).length;
  const nupd = ids.filter(id => (g.upd || {})[id]).length;
  const byP = new Map();
  for (const a of acts) for (const r of (a.resp || []).length ? a.resp : ['Nessuno']) { if (!byP.has(r)) byP.set(r, []); byP.get(r).push(a); }
  el.innerHTML = `
    <div class="gtop">
      <div class="gtitle">${ic('meet')}<div><h2>Riepilogo del giro</h2><p>${esc(m.d.title || '')}</p></div></div>
      <span class="grow"></span>
      <button class="ib" data-g="close" aria-label="Esci: il giro resta da riprendere" title="Esci (Esc)">${ic('close')}</button>
    </div>
    <div class="gscroll"><div class="gfine">
      <div class="gkpi">
        <div><b>${ndone}/${ids.length}</b><span>progetti fatti</span></div>
        <div><b>${nupd}</b><span>stati aggiornati</span></div>
        <div><b>${acts.length}</b><span>azioni nuove</span></div>
        <div><b>${ids.filter(id => String((g.notes || {})[id] || '').trim()).length}</b><span>progetti con appunti</span></div>
      </div>
      <div class="gcols">
        <section class="gbox gwide"><h3>Progetto per progetto</h3>
          ${ids.map(id => {
            const p = store.get(id), nt = String((g.notes || {})[id] || '').trim(), na = acts.filter(a => a.proj === id);
            return `<div class="gsum"><div class="gsh"><button type="button" class="linkbtn" data-g="jump" data-id="${id}"><b>${esc(ptitle(p))}</b></button><span class="gst ${g.done.includes(id) ? 'ok' : ''}">${g.done.includes(id) ? 'fatto' : 'non discusso'}</span></div>
              <p>${(g.upd || {})[id] ? `<b>Stato:</b> ${esc(((p.d.state && p.d.state.md) || '').replace(/\n+/g, ' '))}` : '<span class="muted">Stato invariato</span>'}</p>
              ${nt ? `<p class="gsn">${esc(nt.split('\n').slice(0, 3).join(' · '))}${nt.split('\n').length > 3 ? ' …' : ''}</p>` : ''}
              ${na.map(a => `<p class="gsa">+ ${esc(a.t)} <span class="muted">(${esc((a.resp || []).join(', ') || 'nessuno')}${a.due ? ', ' + esc(fmtDay(a.due)) : ''})</span></p>`).join('')}</div>`;
          }).join('')}
        </section>
        <section class="gbox"><h3>Azioni per persona</h3>
          ${[...byP].map(([n, as]) => `<div class="gpp"><b>${esc(n)}</b>${as.map(a => `<span>${esc(a.t)} · ${esc(ptitle(store.get(a.proj)))}${a.due ? ' · ' + esc(fmtDay(a.due)) : ''}</span>`).join('')}</div>`).join('') || '<p class="muted">Nessuna azione nuova.</p>'}
          <div class="gend">
            <button type="button" class="btn primary gbig needs-net" data-g="finish">${ic('check', 'sm')}Chiudi il giro</button>
            <button type="button" class="btn ghost" data-g="back">Torna al giro</button>
            <p class="ghint">Chiudendo: la riunione termina, gli appunti di ogni progetto vanno anche nelle sue note e dalla riunione puoi mandare il report a tutti.</p>
          </div>
        </section>
      </div>
    </div></div>`;
}
async function finish() {
  if (!store.canWrite()) return;
  const mid = L.mid, m = M(), g = G(), when = dmy(new Date(m.d.start || Date.now()));
  for (const id of alivePids()) {
    const nt = String((g.notes || {})[id] || '').trim();
    if (nt) store.create('pnote', id, { k: 'nota', t: `Giro progetti del ${when}`, md: nt, done: false, meet: mid }, { first: true });
  }
  await setG((gg, d) => { gg.open = false; composeMd(gg, d); if (!d.end) d.end = new Date().toISOString(); });
  close();
  app.go({ view: 'meetings', meet: mid });
  toast('Giro chiuso: appunti e azioni sono nella riunione.', 'Invia report', () => meet.openReport(mid), 8000);
}

// ---------- eventi ----------
function onClick(e) {
  const b = e.target.closest('[data-g]');
  if (!b || !L) return;
  const a = b.dataset.g;
  if (L.mode === 'setup') {
    switch (a) {
      case 'close': close(); return;
      case 'preset': {
        const p = presets()[+b.dataset.i]; if (!p) return;
        L.preset = p.name; L.name = p.name; L.tags = new Set(p.tags || []); L.states = new Set(Array.isArray(p.states) ? p.states : defaultStates());
        L.onlyOpen = !!p.onlyOpen; L.people = [...new Set([ME, ...(p.people || [])])]; L.skip = new Set(); L.only = null;
        renderSetup(); return;
      }
      case 'unonly': L.only = null; renderSetup(); return;
      case 'tag': { const t = b.dataset.t; L.tags.has(t) ? L.tags.delete(t) : L.tags.add(t); L.skip = new Set(); L.preset = ''; renderSetup(); return; }
      case 'st': { const s = b.dataset.s; L.states.has(s) ? L.states.delete(s) : L.states.add(s); L.skip = new Set(); L.preset = ''; renderSetup(); return; }
      case 'rmp': L.people.splice(+b.dataset.i, 1); renderSetup(); return;
      case 'start': startGiro(); return;
    }
    return;
  }
  switch (a) {
    case 'close': close(); toast('Il giro resta aperto: lo riprendi dalla riunione.'); return;
    case 'jump': if (L.mode === 'fine') L.mode = 'giro'; go(b.dataset.id); return;
    case 'next': next(); return;
    case 'later': later(); return;
    case 'prev': { const ids = alivePids(), i = ids.indexOf(G().cur); if (i > 0) go(ids[i - 1]); return; }
    case 'fine': showFine(); return;
    case 'back': L.mode = 'giro'; renderGiro(); return;
    case 'finish': finish(); return;
    case 'openp': { const id = b.dataset.id; close(); app.go({ view: 'projects', proj: id }); toast('Il giro resta aperto: lo riprendi dalla riunione.'); return; }
    case 'resp': { const n = b.dataset.n; L.resp.has(n) ? L.resp.delete(n) : L.resp.add(n); $('#gResp', L.el).innerHTML = respHTML(); return; }
    case 'addact': addAct(); return;
    case 'addp': addProject(); return;
    case 'rename': rename(); return;
    case 'kind': {
      L.kind = b.dataset.k;
      const box = $('.gnewact', L.el), inp = $('#gAt', L.el);
      box.classList.toggle('isdec', L.kind === 'dec');
      $$('.gseg button', L.el).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.k === L.kind)));
      inp.placeholder = L.kind === 'dec' ? 'Cosa avete deciso' : 'Cosa va fatto (anche «@Marco entro 12/1»)';
      inp.setAttribute('aria-label', L.kind === 'dec' ? 'Nuova decisione' : 'Nuova azione');
      $('.gresp > .muted', L.el).textContent = L.kind === 'dec' ? 'Responsabili' : 'Assegna a';
      inp.focus(); return;
    }
    case 'ack': {
      const key = b.dataset.k, pid = G().cur;
      const x = projects.projActs(pid).find(y => y.key === key); if (!x) return;
      const st = x.st === 'done' ? 'todo' : 'done';
      if (st === 'done') L.closed.add(key);
      projects.moveAct(key, st, pid).then(() => { const g = $('#gActs', L && L.el); if (g) g.innerHTML = actsHTML(pid); });
      return;
    }
  }
}
function onInput(e) {
  if (!L) return;
  const t = e.target;
  if (t.id === 'gFindTag') { L.tagq = t.value; renderSetup(); return; }
  if (t.id === 'gName') { L.name = t.value; const o = $('#gObj', L.el); if (o) o.placeholder = 'Giro progetti' + (t.value.trim() ? ' · ' + t.value.trim() : ''); return; }
  if (t.id === 'gObj') { L.obj = t.value; return; }
  if (t.id === 'gSt') { stFlag(); return; }
  if (t.id === 'gNt' && store.canWrite()) saveNotes(L.mid, t.dataset.pid, t.value);
}
function onChangeEv(e) {
  if (!L) return;
  const t = e.target;
  if (t.dataset.g === 'pst' && L.mode === 'giro') {
    const f = projects.laneField(); if (!f || !store.canWrite()) return;
    const v = t.value, id = t.dataset.id;
    store.update(id, d => { d.f = { ...(d.f || {}), [f.id]: v }; });
    toast(`Stato: ${v || 'Senza stato'}`);
    return;
  }
  if (L.mode !== 'setup') return;
  if (t.dataset.g === 'open') { L.onlyOpen = t.checked; L.preset = ''; renderSetup(); }
  if (t.dataset.g === 'skip') { t.checked ? L.skip.delete(t.dataset.id) : L.skip.add(t.dataset.id); renderSetup(); }
}
function onKey(e) {
  if (!L) return;
  if (e.key === 'Escape' && !document.querySelector('.pklayer,.pksug:not([hidden]),.backdrop')) { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (L.mode !== 'giro') return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); next(); return; }
  if (e.key === 'Enter' && e.target.id === 'gAt') { e.preventDefault(); addAct(); }
}

// Telefono: scorrere la scheda a sinistra = fatto, a destra = rimanda (non sui campi e sui pulsanti).
function bindSwipe(el) {
  let s = null;
  el.addEventListener('pointerdown', e => {
    if (!L || L.mode !== 'giro' || e.pointerType === 'mouse') return;
    const main = e.target.closest('#gMain');
    if (!main || e.target.closest('textarea,input,button,select,a,label,.gacts')) return;
    s = { x: e.clientX, y: e.clientY, main, on: false };
  });
  el.addEventListener('pointermove', e => {
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.on) { if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { s = null; return; } if (Math.abs(dx) > 14) s.on = true; else return; }
    s.dx = dx;
    s.main.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`;
    s.main.classList.toggle('swl', dx < -80); s.main.classList.toggle('swr', dx > 80);
  });
  const end = () => {
    if (!s) return;
    const { main, dx = 0, on } = s; s = null;
    main.style.transition = 'transform .18s ease-out';
    if (on && Math.abs(dx) > 100) {
      main.style.transform = `translateX(${dx < 0 ? -120 : 120}%)`;
      setTimeout(() => (dx < 0 ? next() : later()), 160);
    } else { main.style.transform = ''; main.classList.remove('swl', 'swr'); setTimeout(() => { main.style.transition = ''; }, 200); }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
