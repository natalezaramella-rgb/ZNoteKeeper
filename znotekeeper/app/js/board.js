// Bacheche per monitor (3.29.0, più di una dalla 3.32.0): lato proprietario.
// - Crea le bacheche; per ognuna sceglie nome, PIN, scadenza, pagine, secondi e giorni (tutto nelle impostazioni cifrate).
// - Per ogni bacheca prepara la copia con i soli dati che mostra, la cifra con la sua chiave e la manda al sito.
// Per aggiungere una pagina: una voce in PAGES qui (con i dati che servono) e una in board/board-view.js (come si disegna).
import { ic } from './icons.js';
import { $, $$, esc, sheet, closeOverlay, confirmDialog, toast, fmtWhen, isoDay, today, pad } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { api } from './api.js';
import * as projects from './projects.js';
import { ME, AST, actState } from './meet.js';
import { projTagsOf } from './tags.js';
import { taskTagsOf } from './md.js';
import { newCode, newPin, newKey, okPin, weakPin, sha, fromPin, importK, sealK, sealData } from './boardkey.js';

const OFF_RX = /conclu|archiv|chius|annull|cancell|abbandon|termin/i;
const MARGIN = 14;      // giorni in più nella copia: la bacheca resta giusta anche se l'app non si apre per un po'
const MAX_STATE = 1500; // caratteri dello stato: in una scheda non ce ne stanno di più
const HEARTBEAT = 5 * 60 * 1000;

// Impostazioni: boards = [{ bid, name, k, pin, exp, cfg }]. Prima della 3.32.0 ce n'era una sola, in «board».
const boards = () => { const s = store.settings(); return s.boards || (s.board ? [{ name: 'Bacheca', ...s.board }] : []); };
const boardOf = bid => boards().find(b => b.bid === bid) || null;
/** Cambia l'elenco delle bacheche; la prima volta porta quella di prima nel formato nuovo. */
const patchAll = fn => store.update('settings', d => {
  const l = (d.boards || (d.board ? [{ name: 'Bacheca', ...d.board }] : [])).map(b => ({ ...b }));
  d.boards = fn(l) || l;
  delete d.board;
});
const patchBoard = (bid, fn) => patchAll(l => { const b = l.find(x => x.bid === bid); if (b) fn(b); });
const alive = id => { const x = id && store.get(id); return x && store.alive(x) ? x : null; };
const num = (v, def, min, max) => { const n = Math.round(+v); return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : def; };

// ---------- pagine ----------
export const PAGES = [
  { id: 'projects', label: 'Progetti', hint: 'Schede con responsabile, ultimo stato e attività in scadenza.', sec: 20, build: projectsData },
  { id: 'due', label: 'Attività in scadenza', hint: 'Scadute, di oggi e dei prossimi giorni, da tutti gli elenchi scelti.', sec: 20, build: dueData },
];
function config(b) {
  const c = (b && b.cfg) || {};
  const pages = {};
  for (const p of PAGES) { const x = (c.pages || {})[p.id] || {}; pages[p.id] = { on: x.on !== false, sec: num(x.sec, p.sec, 3, 3600) }; }
  const list = x => Array.isArray(x) ? x : [];
  return { days: num(c.days, 7, 0, 90), every: num(c.every, 30, 5, 3600), ptags: list(c.ptags), atags: list(c.atags), theme: ['dark', 'light'].includes(c.theme) ? c.theme : 'auto', states: Array.isArray(c.states) ? c.states : null, acts: Array.isArray(c.acts) ? c.acts : OPEN_ST.map(([k]) => k), skipLists: Array.isArray(c.skipLists) ? c.skipLists : [], pages };
}

// ---------- dati mostrati in bacheca ----------
const person = n => n === ME ? ((S.me && S.me.user && S.me.user.name) || ME) : n;
const stateOf = p => { const f = projects.laneField(); return f ? ((p.d.f || {})[f.id] || '') : ''; };
function stateOpts() { const f = projects.laneField(); return f ? [...(f.opts || []), ''] : ['']; }
function defaultStates() {
  const f = projects.laneField();
  const hid = f ? projects.hiddenOf(f.id) : [];
  return stateOpts().filter(o => !hid.includes(o) && !OFF_RX.test(o));
}
// Stato delle attività: è quello dell'azione di progetto o di riunione da cui nascono; le altre, finché aperte, sono «Da fare».
const OPEN_ST = AST.filter(([k]) => k !== 'done');
const meetAct = t => { const m = alive(t.d.meet); return (m && (m.d.act || []).find(a => a.task === t.id)) || null; };
function taskState(t) {
  const n = alive(t.d.pact), a = n ? n.d : meetAct(t), st = a && (n ? a.st : actState(a));
  return OPEN_ST.some(([k]) => k === st) ? st : 'todo';
}
// Filtro per tag: nessun tag scelto = tutto; con più tag ne basta uno. Le attività valgono anche con i tag del loro progetto.
const tagOk = (want, ...have) => !want.length || have.some(l => l.some(t => want.includes(t)));
const actTags = a => { const t = alive(a.task); return [...taskTagsOf({ title: a.t, notes: a.det }), ...(t ? taskTagsOf(t.d) : [])]; };
/** Tag in uso nei progetti e nelle attività aperte, più quelli già scelti: { p, a }. */
function tagOpts(c) {
  const ps = projects.allProjects(), p = new Set([...c.ptags, ...ps.flatMap(projTagsOf)]);
  const acts = ps.flatMap(x => projects.projActs(x.id)).filter(x => x.st !== 'done');
  const a = new Set([...c.atags, ...p, ...store.all('task').filter(t => !t.completed).flatMap(t => taskTagsOf(t.d)), ...acts.flatMap(x => actTags(x.a))]);
  const az = x => [...x].sort((m, n) => m.localeCompare(n, 'it'));
  return { p: az(p), a: az(a) };
}
const okDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
function lastDay(cfg) { const d = today(); d.setDate(d.getDate() + cfg.days + MARGIN); return isoDay(d); }

function projectsData(cfg) {
  const states = new Set(cfg.states || defaultStates());
  const max = lastDay(cfg), acts = new Set(cfg.acts), f = projects.laneField(), cl = !!store.settings().showClaudeProjTasks;
  return projects.allProjects().filter(p => states.has(stateOf(p)) && tagOk(cfg.ptags, projTagsOf(p))).map(p => {
    const due = [], pt = projTagsOf(p);
    for (const x of projects.projActs(p.id)) if (acts.has(x.st) && okDay(x.a.due) && x.a.due <= max && tagOk(cfg.atags, pt, actTags(x.a))) due.push({ t: x.a.t || 'Azione', d: x.a.due, r: (x.a.resp || []).map(person) });
    for (const t of projects.projTasks(p.id)) {
      const d = t.d.due && t.d.due.date;
      if (!t.completed && acts.has(taskState(t)) && okDay(d) && d <= max && (cl || t.d.by !== 'claude') && tagOk(cfg.atags, pt, taskTagsOf(t.d))) due.push({ t: t.d.title || 'Senza titolo', d, h: t.d.due.time || '', r: (t.d.resp || []).map(person) });
    }
    due.sort((a, b) => a.d.localeCompare(b.d) || (a.h || '').localeCompare(b.h || ''));
    const st = stateOf(p), s = p.d.state || {};
    // Immagini e disegni dello stato restano nell'app: qui solo il testo.
    let md = String(s.md || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim();
    if (md.length > MAX_STATE) md = md.slice(0, MAX_STATE).replace(/\s+\S*$/, '') + '…';
    return { t: p.d.title || 'Senza titolo', ow: person(projects.ownerOf(p)), st, stc: f && st ? projects.optColor(f, st) : '', md, at: s.at || '', due };
  });
}

function dueData(cfg) {
  const max = lastDay(cfg), skip = new Set(cfg.skipLists), acts = new Set(cfg.acts), cl = !!store.settings().showClaudeTasks;
  const out = [];
  for (const t of store.all('task')) {
    const d = t.d.due && t.d.due.date;
    if (t.completed || !okDay(d) || d > max || (!cl && t.d.by === 'claude')) continue;
    let l = alive(t.parent_id), up = null;
    if (l && l.kind === 'task') { up = l; if (up.completed || (!cl && up.d.by === 'claude')) continue; l = alive(l.parent_id); }
    if (!l || l.kind !== 'list' || skip.has(l.id)) continue;
    const st = taskState(up || t); // una sotto-attività segue lo stato della sua attività
    if (!acts.has(st)) continue;
    const m = alive(t.d.meet), act = meetAct(t);
    const p = alive(t.d.proj) || alive(act && act.proj) || alive(m && m.d.proj);
    if (!tagOk(cfg.atags, taskTagsOf(t.d), up ? taskTagsOf(up.d) : [], act ? actTags(act) : [], p ? projTagsOf(p) : [])) continue;
    out.push({ t: t.d.title || 'Senza titolo', d, h: t.d.due.time || '', l: l.d.title || '', p: p ? p.d.title || '' : '', up: up ? up.d.title || '' : '', r: (t.d.resp || []).map(person), s: t.d.star ? 1 : 0, st: st === 'todo' ? '' : AST.find(([k]) => k === st)[1] });
  }
  return out.sort((a, b) => a.d.localeCompare(b.d) || (a.h || '99').localeCompare(b.h || '99') || a.t.localeCompare(b.t, 'it'));
}

function snapshot(b) {
  const cfg = config(b);
  const pages = PAGES.filter(p => cfg.pages[p.id].on).map(p => ({ id: p.id, sec: cfg.pages[p.id].sec, data: p.build(cfg) }));
  return JSON.stringify({ v: 1, days: cfg.days, every: cfg.every, theme: cfg.theme, pages });
}

// ---------- invio della copia ----------
const last = new Map(); // bid → { k, h, at }
let running = false, again = false, changeT = null, inited = false;

async function publishOne(b, force) {
  const json = snapshot(b);
  const h = await sha(b.k + '|' + json); // l'impronta dipende dalla chiave: non dice nulla del contenuto
  const l = last.get(b.bid);
  if (!force && l && l.k === b.k && l.h === h && Date.now() - l.at < HEARTBEAT) return;
  try {
    await api('POST', 'board/data', { bid: b.bid, khash: await sha(b.k), h, data: await sealData(await importK(b.k), b.bid, json) });
    last.set(b.bid, { k: b.k, h, at: Date.now() });
  } catch (e) {
    // Spenta da un altro dispositivo: le impostazioni aggiornate arrivano con la prossima sincronizzazione.
    if (e && (e.code === 'znk_not_found' || e.code === 'znk_board_key')) last.set(b.bid, { k: b.k, h: '', at: 0 });
    throw e;
  }
}
/** Manda le copie cambiate. force: codice della bacheca da mandare comunque, con l'errore a chi chiama. */
export async function publish(force = '') {
  if (!S.space || S.offline) return;
  if (force) { const b = boardOf(force); if (b && b.k) await publishOne(b, true); return; }
  if (running) { again = true; return; }
  running = true;
  try {
    for (const b of boards()) if (b.k) try { await publishOne(b); } catch (e) { console.warn('bacheca', e); }
  } finally {
    running = false;
    if (again) { again = false; setTimeout(() => publish(), 500); }
  }
}
export function init() {
  if (inited) return;
  inited = true;
  store.onChange(() => {
    if (!boards().length) return;
    clearTimeout(changeT);
    changeT = setTimeout(() => { changeT = null; publish(); }, 2000);
  });
  // Chi chiude l'app subito dopo una modifica: la copia parte senza aspettare.
  document.addEventListener('visibilitychange', () => { if (document.hidden && changeT) { clearTimeout(changeT); changeT = null; publish(); } });
}

// ---------- Impostazioni ----------
const dmy = iso => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} alle ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const isExp = b => !!b.exp && new Date(b.exp) <= new Date();
export function settingsHTML() {
  const l = boards(), ex = l.filter(isExp).length;
  const hint = !l.length ? 'Spente. Pagine da tenere aperte su uno o più monitor: mostrano a rotazione progetti e attività in scadenza e si aprono con un PIN di 8 cifre, senza utente e password.'
    : `${l.length === 1 ? 'Una bacheca attiva' : `${l.length} bacheche attive`}: ${esc(l.map(b => b.name).join(', '))}.${ex ? ` <b>${ex === 1 ? 'Un PIN è scaduto' : `${ex} PIN sono scaduti`}</b>: finché non lo rinnovi la bacheca non si apre.` : ''}`;
  return `<div class="srow">${ic('board')}<div class="grow"><div class="lab">Bacheche per monitor</div><div class="hint">${hint}</div></div><button class="btn ${l.length ? 'ghost' : 'primary'} small needs-net" data-a="board">${l.length ? 'Gestisci' : 'Attiva'}</button></div>`;
}

let D = null; // { el, all: { bid: info }, generic, view: 'list' | 'new' | bid, from, show }

/** Crea una bacheca (bid vuoto) o cambia il PIN di una che c'è già. */
async function setPin(bid, pin, days, extra = {}) {
  for (let i = 0; ; i++) {
    const id = bid || newCode(), k = newKey();
    const { auth, wrap } = await fromPin(id, pin);
    try {
      const info = await api('POST', 'board', { bid: id, auth, days, khash: await sha(k), kwrap: await sealK(wrap, id, k), ...(bid ? {} : { name: extra.name }) });
      await patchAll(l => {
        const b = l.find(x => x.bid === id), v = { k, pin, exp: info.exp_at };
        if (b) Object.assign(b, v); else l.push({ bid: id, ...extra, ...v });
      });
      if (D) D.all[id] = info;
      await publish(id);
      return id;
    } catch (e) { if (bid || e.code !== 'znk_board_taken' || i > 3) throw e; }
  }
}
const patchCfg = fn => patchBoard(D.view, b => { b.cfg = { ...(b.cfg || {}) }; fn(b.cfg); });

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Indirizzo copiato.'); } catch (e) { toast('Copia non riuscita: seleziona l\'indirizzo a mano.'); }
}
const pinIn = v => `<input class="field-in bpin" id="bPin" type="text" inputmode="numeric" maxlength="8" autocomplete="off" value="${esc(v)}" placeholder="8 cifre" aria-label="PIN di 8 cifre">`;
const chk = (attr, on, label) => `<label class="bchk"><input type="checkbox" ${attr} ${on ? 'checked' : ''}> <span>${label}</span></label>`;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const full = u => new URL(u, location.href).href;
const urlRow = (u, label) => `<div class="nbs-row"><input class="field-in" readonly value="${esc(full(u))}" aria-label="${label}"><button class="btn ghost small" data-copy="${esc(full(u))}">${ic('copy', 'sm')}Copia</button><a class="btn ghost small" href="${esc(full(u))}" target="_blank" rel="noopener">Apri</a></div>`;

function paintList(box) {
  const l = boards();
  box.innerHTML = `
    <div class="nbs-lab"><b>Indirizzo per tutti i monitor</b><small>Aprilo su ogni monitor: mostra un QR code. Inquadralo con il telefono, scegli la bacheca e scrivi il PIN. Quando il PIN scade, il monitor torna al QR code.</small></div>
    ${urlRow(D.generic, 'Indirizzo per tutti i monitor')}
    <h4>Le tue bacheche</h4>
    ${l.map(b => { const i = D.all[b.bid]; return `<button type="button" class="bitem" data-open="${esc(b.bid)}"><span class="grow"><b>${esc(b.name)}</b><small>${!i ? '<span class="bad">Non è più sul sito: aprila per riattivarla</span>' : `${i.expired ? '<span class="bad">PIN scaduto</span>' : `PIN fino al ${esc(dmy(i.exp_at))}`} · ${i.monitors ? plural(i.monitors, 'monitor collegato', 'monitor collegati') : 'nessun monitor'}${i.name ? '' : ' · non in elenco'}`}</small></span>${ic('fwd', 'sm')}</button>`; }).join('')}
    <div class="err" role="alert"></div>
    <div class="row-end"><button class="btn ghost" data-a="new">${ic('plus', 'sm')}Nuova bacheca</button><button class="btn primary" data-close>Fatto</button></div>`;
}

function paintNew(box) {
  const from = D.from && boardOf(D.from), first = !boards().length;
  box.innerHTML = `
    <p class="muted">${from ? `Copia pagine, filtri e tempi di «${esc(from.name)}»: poi cambi solo le differenze.` : 'Una pagina per un monitor full HD, che mostra a rotazione progetti e attività in scadenza. Si apre con un PIN, senza utente e password.'}</p>
    <div class="bnote">${ic('shield')}<div><b>Cosa può vedere chi ha il PIN</b><span>Solo ciò che scegli di mostrare in questa bacheca: titoli, responsabili, stato e scadenze. Il resto delle note non passa dalla bacheca. Un PIN di 8 cifre è però più debole della tua password: non mettere in bacheca nulla che non possa stare su un monitor in vista.</span></div></div>
    <form id="bOn"><label class="flab" for="bName">Nome</label><input class="field-in" id="bName" maxlength="60" required value="${esc(from ? `${from.name} 2`.slice(0, 60) : first ? 'Bacheca' : '')}" placeholder="per esempio Sala riunioni">
      <p class="small muted">Si legge nell'elenco che compare sul telefono, prima del PIN: usa un nome che possano vedere tutti.</p>
      <div class="bgrid"><div><label class="flab" for="bPin">PIN</label><div class="nbs-row">${pinIn(newPin())}<button type="button" class="btn ghost small" data-a="gen">Altro</button></div></div>
      <div><label class="flab" for="bDays">Scade dopo (giorni)</label><input class="field-in" id="bDays" type="number" min="1" max="3650" value="${from && D.all[from.bid] ? D.all[from.bid].days : 30}"></div></div>
      <div class="err" role="alert"></div>
      <div class="row-end">${first ? '<button type="button" class="btn ghost" data-close>Annulla</button>' : '<button type="button" class="btn ghost" data-a="back">Annulla</button>'}<button class="btn primary">Crea la bacheca</button></div></form>`;
}

function paintOne(box) {
  const b = boardOf(D.view), i = D.all[b.bid], c = config(b);
  const states = new Set(c.states || defaultStates());
  const lists = store.all('list').sort(store.bySort), tags = tagOpts(c);
  const tagRow = (attr, all, on) => all.length ? `<div class="bchks btags">${all.map(t => chk(`${attr}="${esc(t)}"`, on.includes(t), '#' + esc(t))).join('')}</div>` : '<p class="small muted">Nessun tag in uso.</p>';
  box.innerHTML = `
    <button type="button" class="btn ghost small" data-a="back">${ic('back', 'sm')}Tutte le bacheche</button>
    <div class="bname"><label class="flab" for="bName">Nome</label><input class="field-in" id="bName" maxlength="60" value="${esc(b.name)}"></div>
    ${i ? chk('data-listed', !!i.name, `Mostra nell'elenco del telefono<small>Il nome si legge prima del PIN: chiunque apra l'indirizzo dei monitor lo vede.</small>`) : ''}
    <h4>PIN</h4>
    <form id="bNew" class="nbs-row">${pinIn(D.show ? b.pin || '' : '')}
      <button type="button" class="ib" data-a="show" aria-label="${D.show ? 'Nascondi il PIN' : 'Mostra il PIN'}">${ic(D.show ? 'eyeoff' : 'eye')}</button><button type="button" class="btn ghost small" data-a="gen">Genera</button><button class="btn ghost small">${i ? 'Cambia PIN' : 'Riattiva con questo PIN'}</button></form>
    <div class="bline"><span>${!i ? '<b class="bad">Non attiva sul sito</b>. Dura' : `${i.expired ? '<b class="bad">PIN scaduto</b>' : `Scade il <b>${esc(dmy(i.exp_at))}</b>`}. Rinnova per`}</span><input class="field-in bnum" id="bDays" type="number" min="1" max="3650" value="${i ? i.days : 30}" aria-label="Giorni di validità"><span>giorni da oggi</span>${i ? `<button class="btn small ${i.expired ? 'primary' : 'ghost'}" data-a="renew">Rinnova</button>` : ''}</div>
    <div class="err" role="alert"></div>
    ${i ? `<h4>Monitor collegati</h4>
    ${i.screens.length ? i.screens.map((x, n) => `<div class="bline bscr"><span class="grow"><b>${esc(x.name || `Monitor ${n + 1}`)}</b> <span class="muted">visto ${esc(fmtWhen(x.seen))}</span></span><button class="btn ghost small" data-kick="${esc(x.id)}">Scollega</button></div>`).join('') : '<p class="small muted">Nessuno. Sul monitor apri l\'indirizzo unico e inquadra il QR code.</p>'}
    ${i.screens.length > 1 ? '<div class="bline"><button class="btn ghost small" data-a="kick">Scollega tutti</button></div>' : ''}
    <details class="bdir"><summary>Indirizzo diretto di questa bacheca</summary><p class="small muted">Apre questa bacheca senza passare dal QR code: il PIN si scrive sul monitor.</p>${urlRow(i.url, 'Indirizzo diretto della bacheca')}</details>` : ''}
    <h4>Pagine e rotazione</h4>
    ${PAGES.map(p => `<div class="bpage">${chk(`data-page="${p.id}"`, c.pages[p.id].on, `<b>${esc(p.label)}</b><small>${esc(p.hint)}</small>`)}<div class="bsec"><input class="field-in bnum" type="number" min="3" max="3600" data-sec="${p.id}" value="${c.pages[p.id].sec}" aria-label="Secondi per ${esc(p.label)}"><span>secondi</span></div></div>`).join('')}
    <p class="small muted">I secondi valgono per una schermata. Se una pagina è più lunga scorre piano da sola e dura in proporzione: con 20 secondi, una pagina lunga due schermate e mezza resta 50 secondi.</p>
    <div class="bline"><span>Mostra le attività che scadono nei prossimi</span><input class="field-in bnum" type="number" min="0" max="90" data-c="days" value="${c.days}" aria-label="Giorni in anticipo"><span>giorni, oltre a quelle già scadute</span></div>
    <div class="bline"><span>Il monitor aggiorna i dati ogni</span><input class="field-in bnum" type="number" min="5" max="3600" data-c="every" value="${c.every}" aria-label="Secondi tra un aggiornamento e l'altro"><span>secondi</span></div>
    <h4>Stati dei progetti da mostrare</h4>
    <div class="bchks">${stateOpts().map(s => chk(`data-state="${esc(s)}"`, states.has(s), s ? esc(s) : 'Senza stato')).join('')}</div>
    <h4>Stati delle attività da mostrare</h4>
    <div class="bchks">${OPEN_ST.map(([k, l]) => chk(`data-act="${k}"`, c.acts.includes(k), l)).join('')}</div>
    <p class="small muted">Vale in entrambe le pagine. «In corso» e «In attesa» si impostano nelle azioni di progetti e riunioni; le altre attività aperte sono «Da fare». Quelle completate non compaiono.</p>
    <h4>Tag dei progetti</h4>
    ${tagRow('data-ptag', tags.p, c.ptags)}
    <h4>Tag delle attività</h4>
    ${tagRow('data-atag', tags.a, c.atags)}
    <p class="small muted">Senza tag spuntati si vede tutto. Con più tag ne basta uno. Un'attività vale anche con i tag del suo progetto.</p>
    <h4>Elenchi nella pagina «Attività in scadenza»</h4>
    <div class="bchks">${lists.map(l => chk(`data-list="${esc(l.id)}"`, !c.skipLists.includes(l.id), esc(l.d.title || 'Senza titolo'))).join('')}</div>
    <div class="bline"><b>Tema</b><select data-c="theme" aria-label="Tema della bacheca">${[['auto', 'Come il sito'], ['dark', 'Scuro'], ['light', 'Chiaro']].map(([v, l]) => `<option value="${v}" ${c.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="small muted">Sul monitor si cambia anche con il pulsante sole/luna o il tasto T, solo per quello schermo.</span></div>
    <p class="small muted">Il monitor riceve dati nuovi solo mentre ZNoteKeeper è aperto e sbloccato su un tuo dispositivo: il sito non può leggere le note da solo. Ad app chiusa restano gli ultimi dati, ma «oggi», «domani» e «scaduta» si ricalcolano ogni giorno.</p>
    <div class="row-end"><button class="btn danger small" data-a="off">Elimina</button><button class="btn ghost small" data-a="dup">${ic('copy', 'sm')}Duplica</button><button class="btn primary" data-a="back">Fatto</button></div>`;
}
function paint() {
  if (!D || !D.el.isConnected) return;
  const box = $('.bbody', D.el);
  if (!['list', 'new'].includes(D.view) && !boardOf(D.view)) D.view = 'list';
  if (D.view === 'list' && !boards().length) D.view = 'new';
  (D.view === 'list' ? paintList : D.view === 'new' ? paintNew : paintOne)(box);
}
function go(view, from = '') { D.view = view; D.from = from; D.show = false; paint(); const sc = D.el.closest('.sheet') || D.el; sc.scrollTop = 0; }
const cleanName = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60);
const fail = m => { const e = D && $('.err', D.el); if (e) e.textContent = m; else toast(m); };
function readPin() {
  const p = $('#bPin', D.el).value.replace(/\s/g, '');
  if (!okPin(p)) { fail('Il PIN deve avere 8 cifre.'); return null; }
  if (weakPin(p)) { fail('Questo PIN si indovina subito: scegline uno meno regolare.'); return null; }
  return p;
}
function readDays() {
  const d = +$('#bDays', D.el).value;
  if (!Number.isInteger(d) || d < 1 || d > 3650) { fail('La scadenza va da 1 a 3650 giorni.'); return null; }
  return d;
}

export async function openDialog(onDone, view = 'list') {
  if (!store.canWrite()) return;
  const el = sheet(`<h3>${ic('board')} Bacheche per monitor</h3><div class="bbody"><p class="muted">Un attimo…</p></div>`, { wide: true, label: 'Bacheche per monitor', onClose: () => { D = null; if (onDone) onDone(); } });
  el.classList.add('nbs', 'bdlg');
  D = { el, all: {}, generic: '', view, from: '', show: false };
  let r;
  try { r = await api('GET', 'board'); } catch (e) { toast(e.message); closeOverlay(); return; }
  if (!D || D.el !== el) return;
  D.generic = r.generic;
  for (const i of r.boards) D.all[i.bid] = i;
  if (boards().some(b => D.all[b.bid] && D.all[b.bid].exp_at !== b.exp)) await patchAll(l => { for (const b of l) if (D.all[b.bid]) b.exp = D.all[b.bid].exp_at; });
  if (!D || D.el !== el) return;
  paint();

  const busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { await fn(); } catch (e) { fail(e.message || String(e)); } finally { if (btn) btn.disabled = false; }
  };
  const bid = () => D.view;
  el.addEventListener('submit', e => {
    e.preventDefault();
    if (!store.canWrite()) return;
    const btn = $('button:not([type=button])', e.target);
    fail('');
    const isNew = e.target.id === 'bOn', name = cleanName($('#bName', el).value);
    if (!name) { fail('Dai un nome alla bacheca.'); return; }
    const pin = readPin();
    const days = pin && readDays();
    if (!pin || !days) return;
    busy(btn, async () => {
      if (isNew) {
        const from = D.from && boardOf(D.from);
        const id = await setPin('', pin, days, { name, ...(from && from.cfg ? { cfg: JSON.parse(JSON.stringify(from.cfg)) } : {}) });
        if (!D) return;
        go(id);
      } else {
        const lost = !D.all[bid()];
        await setPin(bid(), pin, days);
        if (lost) { const i = await api('POST', 'board/name', { bid: bid(), name }); if (D) D.all[i.bid] = i; }
        if (!D) return;
      }
      D.show = true;
      paint();
      toast(isNew ? 'Bacheca creata.' : 'PIN cambiato: sui monitor va scritto quello nuovo.');
    });
  });
  el.addEventListener('click', e => {
    const o = e.target.closest('[data-open]'), k = e.target.closest('[data-kick]'), cp = e.target.closest('[data-copy]');
    if (o) { go(o.dataset.open); return; }
    if (cp) { copy(cp.dataset.copy); return; }
    if (k) { busy(k, async () => { D.all[bid()] = await api('POST', 'board/kick', { bid: bid(), screen: k.dataset.kick }); paint(); toast('Monitor scollegato.'); }); return; }
    const t = e.target.closest('[data-a]');
    if (!t) return;
    const a = t.dataset.a;
    if (a === 'back') go('list');
    if (a === 'new') go('new');
    if (a === 'dup') go('new', bid());
    if (a === 'gen') { const i = $('#bPin', el); i.value = newPin(); i.focus(); }
    if (a === 'show') { D.show = !D.show; paint(); }
    if (a === 'renew') {
      const days = readDays(), id = bid();
      if (days) busy(t, async () => { const i = D.all[id] = await api('POST', 'board/days', { bid: id, days }); await patchBoard(id, b => { b.exp = i.exp_at; }); await publish(id); paint(); toast('Scadenza aggiornata.'); });
    }
    if (a === 'kick') busy(t, async () => { D.all[bid()] = await api('POST', 'board/kick', { bid: bid() }); paint(); toast('Monitor scollegati: per riaprire serve il PIN.'); });
    if (a === 'off') (async () => {
      const id = bid(), b = boardOf(id);
      if (!await confirmDialog(`Eliminare «${b.name}»?`, 'I suoi monitor si scollegano, e la copia dei dati e le impostazioni di questa bacheca vengono cancellate. Le tue note restano come sono.', { ok: 'Elimina', danger: true })) { openDialog(onDone, id); return; }
      try { await api('DELETE', 'board', { bid: id }); await patchAll(l => l.filter(x => x.bid !== id)); last.delete(id); toast('Bacheca eliminata.'); } catch (err) { toast(err.message); }
      if (boards().length) openDialog(onDone); else if (onDone) onDone();
    })();
  });
  el.addEventListener('change', e => {
    const t = e.target, ds = t.dataset;
    if (!D || !boardOf(bid()) || !store.canWrite()) return;
    const page = (id, v) => patchCfg(c => { c.pages = { ...(c.pages || {}) }; c.pages[id] = { ...(c.pages[id] || {}), ...v }; });
    const cfg = () => config(boardOf(bid()));
    if (t.id === 'bName' || ds.listed !== undefined) {
      const id = bid(), name = cleanName($('#bName', el).value) || boardOf(id).name, box = $('[data-listed]', el);
      $('#bName', el).value = name;
      busy(null, async () => {
        await patchBoard(id, b => { b.name = name; });
        if (box && D.all[id].name !== (box.checked ? name : '')) { const i = await api('POST', 'board/name', { bid: id, name: box.checked ? name : '' }); if (D) D.all[id] = i; }
      });
    } else if (ds.page) {
      if (!t.checked && !$$('[data-page]', el).some(x => x.checked)) { t.checked = true; toast('Serve almeno una pagina.'); return; }
      page(ds.page, { on: t.checked });
    } else if (ds.sec) { t.value = num(t.value, cfg().pages[ds.sec].sec, 3, 3600); page(ds.sec, { sec: +t.value }); }
    else if (ds.c === 'days') { t.value = num(t.value, cfg().days, 0, 90); patchCfg(c => { c.days = +t.value; }); }
    else if (ds.c === 'every') { t.value = num(t.value, cfg().every, 5, 3600); patchCfg(c => { c.every = +t.value; }); }
    else if (ds.ptag !== undefined) patchCfg(c => { c.ptags = $$('[data-ptag]', el).filter(x => x.checked).map(x => x.dataset.ptag); });
    else if (ds.atag !== undefined) patchCfg(c => { c.atags = $$('[data-atag]', el).filter(x => x.checked).map(x => x.dataset.atag); });
    else if (ds.c === 'theme') patchCfg(c => { c.theme = t.value; });
    else if (ds.state !== undefined) patchCfg(c => { c.states = $$('[data-state]', el).filter(x => x.checked).map(x => x.dataset.state); });
    else if (ds.act) {
      if (!$$('[data-act]', el).some(x => x.checked)) { t.checked = true; toast('Serve almeno uno stato delle attività.'); return; }
      patchCfg(c => { c.acts = $$('[data-act]', el).filter(x => x.checked).map(x => x.dataset.act); });
    }
    else if (ds.list) patchCfg(c => { c.skipLists = $$('[data-list]', el).filter(x => !x.checked).map(x => x.dataset.list); });
  });
}
