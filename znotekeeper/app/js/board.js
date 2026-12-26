// Bacheche per monitor (3.29.0, più di una dalla 3.32.0): lato proprietario.
// - Crea le bacheche; per ognuna sceglie nome, PIN, scadenza, pagine, secondi e giorni (tutto nelle impostazioni cifrate).
//   Dalla 3.35.0 si gestiscono nella sezione «Bacheche» del menu, non più in Impostazioni.
// - Per ogni bacheca prepara la copia con i soli dati che mostra, la cifra con la sua chiave e la manda al sito.
// - Pagine «Calendario» e «Attività» (3.34.0): se ne aggiungono quante servono, ognuna con nome e filtri propri (cfg.extra).
// Per aggiungere una pagina fissa: una voce in PAGES qui (con i dati che servono) e una in board/board-view.js (come si disegna).
import { ic } from './icons.js';
import { app } from './ctx.js';
import { $, $$, esc, confirmDialog, toast, fmtWhen, isoDay, today, pad } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { api } from './api.js';
import * as projects from './projects.js';
import { ME, AST, actState } from './meet.js';
import { projTagsOf } from './tags.js';
import { taskTagsOf } from './md.js';
import { uuid } from './crypto.js';
import { laneColor } from './tasks.js';
import * as cals from './calfeeds.js';
import { newCode, newPin, newKey, okPin, weakPin, sha, fromPin, importK, sealK, sealData } from './boardkey.js';

const OFF_RX = /conclu|archiv|chius|annull|cancell|abbandon|termin/i;
const MARGIN = 14;      // giorni in più nella copia: la bacheca resta giusta anche se l'app non si apre per un po'
const MAX_STATE = 1500; // caratteri dello stato: in una scheda non ce ne stanno di più
const HEARTBEAT = 5 * 60 * 1000;
const MAX_ITEMS = 500; // righe in una pagina aggiunta: di più su un monitor non si leggono
const MAX_EXTRA = 20;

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
/** Pagine che si aggiungono a scelta. type: cal = calendario, list = attività con filtri. */
const TYPES = {
  cal: { label: 'Calendario', hint: 'Attività e appuntamenti giorno per giorno, in un intervallo di date.', sec: 30 },
  list: { label: 'Attività', hint: 'Elenco di attività scelte per titolo, tag, scadenza, assegnatario e altro.', sec: 20 },
};
const list = x => Array.isArray(x) ? x : [];
const pick = (v, opts) => opts.includes(v) ? v : opts[0];
/** Una pagina aggiunta con tutti i valori. lists, tags, who vuoti = nessun filtro; in who '' = senza assegnatario. */
function extraOf(x) {
  const type = x.type === 'cal' ? 'cal' : 'list';
  return {
    id: String(x.id), type, on: x.on !== false, name: x.name || TYPES[type].label, sec: num(x.sec, TYPES[type].sec, 3, 3600),
    view: pick(x.view, ['grid', 'days']), group: pick(x.group, ['due', 'list', 'who']), color: pick(x.color, ['list', 'due']),
    due: type === 'cal' ? 'range' : pick(x.due, ['any', 'range', 'late', 'none']), back: num(x.back, 5, 0, 90), ahead: num(x.ahead, 15, 0, 180),
    text: String(x.text || ''), lists: list(x.lists), tags: list(x.tags), who: list(x.who), proj: x.proj || '', star: !!x.star,
    acts: Array.isArray(x.acts) ? x.acts : OPEN_ST.map(([k]) => k), done: !!x.done, appts: x.appts === undefined ? type === 'cal' : !!x.appts,
  };
}
function config(b) {
  const c = (b && b.cfg) || {};
  const pages = {};
  for (const p of PAGES) { const x = (c.pages || {})[p.id] || {}; pages[p.id] = { on: x.on !== false, sec: num(x.sec, p.sec, 3, 3600) }; }
  return { days: num(c.days, 7, 0, 90), every: num(c.every, 30, 5, 3600), ptags: list(c.ptags), atags: list(c.atags), theme: ['dark', 'light'].includes(c.theme) ? c.theme : 'auto', states: Array.isArray(c.states) ? c.states : null, acts: Array.isArray(c.acts) ? c.acts : OPEN_ST.map(([k]) => k), skipLists: list(c.skipLists), pages, extra: list(c.extra).map(extraOf) };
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
const plusDays = n => { const d = today(); d.setDate(d.getDate() + n); return d; };
const lastDay = cfg => isoDay(plusDays(cfg.days + MARGIN));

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

/** Le attività degli elenchi, con ciò che serve ai filtri. done: anche le completate. */
function* rows(done = false) {
  const cl = !!store.settings().showClaudeTasks;
  for (const t of store.all('task')) {
    if ((t.completed && !done) || (!cl && t.d.by === 'claude')) continue;
    let l = alive(t.parent_id), up = null;
    if (l && l.kind === 'task') { up = l; if ((up.completed && !t.completed) || (!cl && up.d.by === 'claude')) continue; l = alive(l.parent_id); }
    if (!l || l.kind !== 'list') continue;
    const m = alive(t.d.meet), act = meetAct(t);
    const p = alive(t.d.proj) || alive(act && act.proj) || alive(m && m.d.proj) || (up && alive(up.d.proj)) || null;
    const own = t.d.due && okDay(t.d.due.date);
    yield { t, up, l, p, st: taskState(up || t), d: own ? t.d.due.date : '', h: (own && t.d.due.time) || '', resp: (t.d.resp || []).length ? t.d.resp : (up && up.d.resp) || [], tags: [taskTagsOf(t.d), up ? taskTagsOf(up.d) : [], act ? actTags(act) : [], p ? projTagsOf(p) : []] };
  }
}
/** Colore dato all'elenco nelle Attività. */
const tint = l => { const k = laneColor(l); return k ? { k } : {}; };
const item = x => ({ t: x.t.d.title || 'Senza titolo', d: x.d, h: x.h, l: x.l.d.title || '', p: x.p ? x.p.d.title || '' : '', up: x.up ? x.up.d.title || '' : '', r: x.resp.map(person), s: x.t.d.star ? 1 : 0, st: x.t.completed || x.st === 'todo' ? '' : AST.find(([k]) => k === x.st)[1], ...(x.t.completed ? { c: 1 } : {}), ...tint(x.l) });
const byDue = (a, b) => (a.d || '9').localeCompare(b.d || '9') || (a.h || '99').localeCompare(b.h || '99') || a.t.localeCompare(b.t, 'it');

function dueData(cfg) {
  const max = lastDay(cfg), skip = new Set(cfg.skipLists), acts = new Set(cfg.acts), out = [];
  // Una sotto-attività segue lo stato della sua attività.
  for (const x of rows()) if (x.d && x.d <= max && !skip.has(x.l.id) && acts.has(x.st) && tagOk(cfg.atags, ...x.tags)) out.push(item(x));
  return out.sort(byDue);
}

const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Gli appuntamenti non hanno tag, assegnatario, progetto né stella: con uno di questi filtri non c'entrano. */
const wantsAppts = c => c.appts && c.due === 'range' && !c.tags.length && !c.who.length && !c.proj && !c.star;
/** Dati di una pagina aggiunta. I giorni si contano sul monitor: qui ce ne sono alcuni in più in avanti. */
function extraData(c) {
  const from = isoDay(plusDays(-c.back)), to = isoDay(plusDays(c.ahead + MARGIN)), words = fold(c.text).split(/\s+/).filter(Boolean);
  const hit = s => { const f = fold(s); return words.every(w => f.includes(w)); };
  const inDue = { any: () => true, none: d => !d, late: d => d && d <= isoDay(plusDays(MARGIN)), range: d => d >= from && d <= to }[c.due];
  const out = [];
  for (const x of rows(c.done && c.due === 'range')) {
    if (!inDue(x.d) || (c.lists.length && !c.lists.includes(x.l.id)) || (!x.t.completed && !c.acts.includes(x.st))) continue;
    if (c.star && !x.t.d.star) continue;
    if (c.proj && !(x.p && x.p.id === c.proj)) continue;
    if (c.who.length && !(x.resp.length ? x.resp.some(n => c.who.includes(n)) : c.who.includes(''))) continue;
    if (!hit(x.t.d.title) || !tagOk(c.tags, ...x.tags)) continue;
    out.push(item(x));
  }
  if (wantsAppts(c)) for (const o of cals.between(plusDays(-c.back), plusDays(c.ahead + MARGIN + 1))) {
    const l = cals.listOfAppt(o);
    if ((c.lists.length && !c.lists.includes(l)) || !hit(o.title)) continue;
    // Uno per ogni giorno che tocca; e = quando sparisce, 4 ore dopo la fine.
    cals.daysOf(o).forEach((d, i) => { if (d >= from && d <= to) out.push({ t: o.title, d, h: i ? '' : cals.timeOf(o), l: (store.get(l).d.title) || '', a: 1, e: +o.end + cals.KEEP, ...tint(store.get(l)) }); });
  }
  out.sort(byDue);
  return { view: c.type === 'cal' ? c.view : '', group: c.group, color: c.color, due: c.due, back: c.back, ahead: c.ahead, items: out.slice(0, MAX_ITEMS), more: Math.max(0, out.length - MAX_ITEMS) };
}

function snapshot(b) {
  const cfg = config(b);
  const pages = PAGES.filter(p => cfg.pages[p.id].on).map(p => ({ id: p.id, sec: cfg.pages[p.id].sec, data: p.build(cfg) }));
  for (const x of cfg.extra) if (x.on) pages.push({ id: x.type, key: x.id, title: x.name, sec: x.sec, data: extraData(x) });
  return JSON.stringify({ v: 1, days: cfg.days, every: cfg.every, theme: cfg.theme, pages });
}

// ---------- invio della copia ----------
const last = new Map(); // bid → { k, h, at }
let running = false, again = false, changeT = null, inited = false;

async function publishOne(b, force) {
  // Appena aperta l'app i calendari collegati non sono ancora letti: la copia di prima è più completa.
  if (!force && !cals.ready() && config(b).extra.some(x => x.on && wantsAppts(x))) return;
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

// ---------- sezione «Bacheche» ----------
const dmy = iso => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} alle ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const isExp = b => !!b.exp && new Date(b.exp) <= new Date();

// Dove si è lo dice app.R: bd = 'new' o codice della bacheca (niente = elenco), bdp = pagina aggiunta aperta. Così vale il tasto indietro.
let D = null; // { el, all: { bid: info }, generic, ok: dati arrivati, view: 'list' | 'new' | bid, page, from, show }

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

/** Elenco delle bacheche: colonna a sinistra su PC, prima schermata su telefono. */
function listHTML() {
  return `<h4>Le tue bacheche</h4>
    ${boards().map(b => { const i = D.all[b.bid]; return `<button type="button" class="bitem" data-open="${esc(b.bid)}" aria-current="${D.view === b.bid}"><span class="grow"><b>${esc(b.name)}</b><small>${!i ? '<span class="bad">Non è più sul sito: aprila per riattivarla</span>' : `${i.expired ? '<span class="bad">PIN scaduto</span>' : `PIN fino al ${esc(dmy(i.exp_at))}`} · ${i.monitors ? plural(i.monitors, 'monitor collegato', 'monitor collegati') : 'nessun monitor'}${i.name ? '' : ' · non in elenco'}`}</small></span>${ic('fwd', 'sm')}</button>`; }).join('')}
    <button type="button" class="btn ghost" data-a="new">${ic('plus', 'sm')}Nuova bacheca</button>`;
}
function paintList(box) {
  box.innerHTML = `
    <h4>Indirizzo per tutti i monitor</h4>
    <p class="small muted">Aprilo su ogni monitor: mostra un QR code. Inquadralo con il telefono, scegli la bacheca e scrivi il PIN. Quando il PIN scade, il monitor torna al QR code.</p>
    ${urlRow(D.generic, 'Indirizzo per tutti i monitor')}
    <div class="err" role="alert"></div>
    ${app.desk ? '<p class="small muted">Scegli una bacheca a sinistra per cambiare PIN, pagine e filtri.</p>' : listHTML()}`;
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
      <div class="row-end">${first ? '' : '<button type="button" class="btn ghost" data-a="back">Annulla</button>'}<button class="btn primary">Crea la bacheca</button></div></form>`;
}

const tagRow = (attr, all, on) => all.length ? `<div class="bchks btags">${all.map(t => chk(`${attr}="${esc(t)}"`, on.includes(t), '#' + esc(t))).join('')}</div>` : '<p class="small muted">Nessun tag in uso.</p>';

// ---------- pagine aggiunte ----------
const DUES = [['any', 'Tutte, anche senza scadenza'], ['range', 'In un intervallo di giorni'], ['late', 'Solo quelle già scadute'], ['none', 'Solo quelle senza scadenza']];
const rangeText = x => `da ${x.back ? plural(x.back, 'giorno', 'giorni') + ' fa' : 'oggi'} a ${x.ahead ? plural(x.ahead, 'giorno', 'giorni') + ' avanti' : 'oggi'}`;
/** Riassunto dei filtri, sotto il nome della pagina. */
function about(x) {
  const names = x.lists.map(id => { const l = alive(id); return l ? l.d.title || 'Senza titolo' : 'elenco eliminato'; });
  const p = x.proj && alive(x.proj);
  return [TYPES[x.type].label, x.due === 'range' ? rangeText(x) : x.due === 'late' ? 'scadute' : x.due === 'none' ? 'senza scadenza' : '', names.join(', '), x.text && `titolo con «${x.text}»`, x.tags.map(t => '#' + t).join(' '), x.who.map(n => n ? person(n) : 'senza assegnatario').join(', '), x.proj && (p ? p.d.title : 'progetto eliminato'), x.star && 'con stella'].filter(Boolean).join(' · ');
}
const extraNow = () => { const b = boardOf(D.view); return (b && D.page && config(b).extra.find(x => x.id === D.page)) || null; };
/** Quante voci vede adesso il monitor in questa pagina. */
function countText(x) {
  const d = extraData(x), now = Date.now(), max = isoDay(plusDays(x.ahead)), day = isoDay(today());
  const l = d.items.filter(i => x.due === 'range' ? i.d <= max && (!i.a || i.e > now) : x.due === 'late' ? i.d < day : true);
  const n = l.filter(i => !i.a).length, a = new Set(l.filter(i => i.a).map(i => i.t + i.e)).size;
  return `Ora mostra ${plural(n, 'attività', 'attività')}${wantsAppts(x) ? ` e ${plural(a, 'appuntamento', 'appuntamenti')}` : ''}${d.more ? `. Sono troppe: restano fuori le ultime ${d.more}` : ''}.`;
}
function paintPage(box, x) {
  const c = config(boardOf(D.view)), cal = x.type === 'cal';
  const sel = (k, opts, label) => `<select data-x="${k}" aria-label="${label}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${x[k] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const lists = store.all('list').sort(store.bySort).map(l => [l.id, l.d.title || 'Senza titolo']);
  for (const id of x.lists) if (!lists.some(l => l[0] === id)) lists.push([id, 'Elenco eliminato']);
  const people = [...new Set([ME, ...x.who.filter(Boolean), ...store.all('task').filter(t => !t.completed).flatMap(t => t.d.resp || [])])].sort((a, b) => (b === ME) - (a === ME) || a.localeCompare(b, 'it'));
  const projs = projects.allProjects().map(p => [p.id, p.d.title || 'Senza titolo']).sort((a, b) => a[1].localeCompare(b[1], 'it'));
  if (x.proj && !projs.some(p => p[0] === x.proj)) projs.push([x.proj, 'Progetto eliminato']);
  box.innerHTML = `
    <button type="button" class="btn ghost small" data-a="pback">${ic('back', 'sm')}${esc(boardOf(D.view).name)}</button>
    <div class="bname"><label class="flab" for="xName">Titolo della pagina ${esc(TYPES[x.type].label)}</label><input class="field-in" id="xName" data-x="name" maxlength="40" value="${esc(x.name)}"></div>
    <p class="bcount" role="status">${esc(countText(x))}</p>
    ${cal ? `<div class="bline"><b>Vista</b>${sel('view', [['grid', 'Calendario a settimane'], ['days', 'Elenco giorno per giorno']], 'Vista')}</div>`
      : `<div class="bline"><b>Scadenza</b>${sel('due', DUES, 'Scadenza')}</div>`}
    ${x.due === 'range' ? `<div class="bline"><span>Da</span><input class="field-in bnum" type="number" min="0" max="90" data-x="back" value="${x.back}" aria-label="Giorni indietro"><span>giorni fa a</span><input class="field-in bnum" type="number" min="0" max="180" data-x="ahead" value="${x.ahead}" aria-label="Giorni in avanti"><span>giorni nel futuro</span></div>
      ${chk('data-x="done"', x.done, 'Mostra anche le attività completate')}
      ${chk('data-x="appts"', x.appts, `Mostra anche gli appuntamenti dei calendari collegati<small>Titolo e ora si leggono sul monitor. Spariscono 4 ore dopo la fine. Con un filtro per tag, assegnatario, progetto o stella non compaiono, perché non ne hanno.</small>`)}` : ''}
    ${cal ? '' : `<div class="bline"><b>Raggruppa per</b>${sel('group', [['due', 'Scadenza'], ['list', 'Elenco'], ['who', 'Assegnatario']], 'Raggruppa per')}</div>`}
    <div class="bline"><b>Colori</b>${sel('color', [['list', 'Quelli degli elenchi di attività'], ['due', 'Secondo la scadenza']], 'Colori')}</div>
    ${x.color === 'list' ? '<p class="small muted">Il colore di un elenco si sceglie in Attività, dal menu ⋮ dell\'elenco. Quelli senza colore seguono la scadenza.</p>' : ''}
    <h4>Titolo</h4>
    <input class="field-in" data-x="text" maxlength="100" value="${esc(x.text)}" placeholder="Parole che il titolo deve contenere" aria-label="Il titolo contiene">
    <h4>Elenchi</h4>
    <div class="bchks btags">${lists.map(([id, t]) => chk(`data-xl="lists" value="${esc(id)}"`, x.lists.includes(id), esc(t))).join('')}</div>
    <h4>Tag</h4>
    ${tagRow('data-xl="tags" value', tagOpts({ ptags: [], atags: [...c.atags, ...x.tags] }).a, x.tags)}
    <h4>Assegnatario</h4>
    <div class="bchks btags">${['', ...people].map(n => chk(`data-xl="who" value="${esc(n)}"`, x.who.includes(n), n ? esc(person(n)) : 'Senza assegnatario')).join('')}</div>
    <p class="small muted">In elenchi, tag e assegnatari: senza spunte si vede tutto, con più spunte ne basta una. Filtri diversi valgono insieme.</p>
    <h4>Altro</h4>
    <div class="bline"><b>Progetto</b>${sel('proj', [['', 'Tutti'], ...projs], 'Progetto')}</div>
    <div class="bchks">${OPEN_ST.map(([k, l]) => chk(`data-xl="acts" value="${k}"`, x.acts.includes(k), l)).join('')}</div>
    <div class="bline">${chk('data-x="star"', x.star, 'Solo quelle con la stella')}</div>
    <div class="row-end"><button class="btn danger small" data-a="pdel">Togli la pagina</button><button class="btn ghost small" data-a="pdup">${ic('copy', 'sm')}Duplica</button><button class="btn primary" data-a="pback">Fatto</button></div>`;
}

function paintOne(box) {
  const b = boardOf(D.view), i = D.all[b.bid], c = config(b);
  const states = new Set(c.states || defaultStates());
  const lists = store.all('list').sort(store.bySort), tags = tagOpts(c);
  box.innerHTML = `
    ${app.desk ? '' : `<button type="button" class="btn ghost small" data-a="back">${ic('back', 'sm')}Tutte le bacheche</button>`}
    <div class="bcols"><div>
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
    <div class="bline"><b>Tema</b><select data-c="theme" aria-label="Tema della bacheca">${[['auto', 'Come il sito'], ['dark', 'Scuro'], ['light', 'Chiaro']].map(([v, l]) => `<option value="${v}" ${c.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="small muted">Sul monitor si cambia anche con il pulsante sole/luna o il tasto T, solo per quello schermo.</span></div>
    </div><div>
    <h4>Pagine e rotazione</h4>
    ${PAGES.map(p => `<div class="bpage">${chk(`data-page="${p.id}"`, c.pages[p.id].on, `<b>${esc(p.label)}</b><small>${esc(p.hint)}</small>`)}<div class="bsec"><input class="field-in bnum" type="number" min="3" max="3600" data-sec="${p.id}" value="${c.pages[p.id].sec}" aria-label="Secondi per ${esc(p.label)}"><span>secondi</span></div></div>`).join('')}
    ${c.extra.map(x => `<div class="bpage">${chk(`data-xon="${esc(x.id)}"`, x.on, `<b>${esc(x.name)}</b><small>${esc(about(x))}</small>`)}<div class="bsec"><button type="button" class="btn ghost small" data-xopen="${esc(x.id)}" aria-label="Modifica la pagina ${esc(x.name)}">Modifica</button><input class="field-in bnum" type="number" min="3" max="3600" data-xsec="${esc(x.id)}" value="${x.sec}" aria-label="Secondi per ${esc(x.name)}"><span>secondi</span></div></div>`).join('')}
    <div class="bline">${Object.entries(TYPES).map(([k, t]) => `<button type="button" class="btn ghost small" data-xnew="${k}">${ic('plus', 'sm')}Pagina ${esc(t.label)}</button>`).join('')}</div>
    <p class="small muted">Di queste due puoi aggiungerne quante ne vuoi, ognuna con il suo nome e i suoi filtri. ${Object.values(TYPES).map(t => `<b>${esc(t.label)}</b>: ${esc(t.hint)}`).join(' ')}</p>
    <p class="small muted">I secondi valgono per una schermata. Se una pagina è più lunga scorre piano da sola e dura in proporzione: con 20 secondi, una pagina lunga due schermate e mezza resta 50 secondi.</p>
    <div class="bline"><span>Il monitor aggiorna i dati ogni</span><input class="field-in bnum" type="number" min="5" max="3600" data-c="every" value="${c.every}" aria-label="Secondi tra un aggiornamento e l'altro"><span>secondi</span></div>
    <h4>Filtri di «Progetti» e «Attività in scadenza»</h4>
    <p class="small muted">Le pagine aggiunte hanno filtri propri: si cambiano con Modifica.</p>
    <div class="bline"><span>Mostra le attività che scadono nei prossimi</span><input class="field-in bnum" type="number" min="0" max="90" data-c="days" value="${c.days}" aria-label="Giorni in anticipo"><span>giorni, oltre a quelle già scadute</span></div>
    <h4>Stati dei progetti da mostrare</h4>
    <div class="bchks">${stateOpts().map(s => chk(`data-state="${esc(s)}"`, states.has(s), s ? esc(s) : 'Senza stato')).join('')}</div>
    <h4>Stati delle attività da mostrare</h4>
    <div class="bchks">${OPEN_ST.map(([k, l]) => chk(`data-act="${k}"`, c.acts.includes(k), l)).join('')}</div>
    <p class="small muted">«In corso» e «In attesa» si impostano nelle azioni di progetti e riunioni; le altre attività aperte sono «Da fare». Quelle completate non compaiono.</p>
    <h4>Tag dei progetti</h4>
    ${tagRow('data-ptag', tags.p, c.ptags)}
    <h4>Tag delle attività</h4>
    ${tagRow('data-atag', tags.a, c.atags)}
    <p class="small muted">Senza tag spuntati si vede tutto. Con più tag ne basta uno. Un'attività vale anche con i tag del suo progetto.</p>
    <h4>Elenchi nella pagina «Attività in scadenza»</h4>
    <div class="bchks">${lists.map(l => chk(`data-list="${esc(l.id)}"`, !c.skipLists.includes(l.id), esc(l.d.title || 'Senza titolo'))).join('')}</div>
    <p class="small muted">Il monitor riceve dati nuovi solo mentre ZNoteKeeper è aperto e sbloccato su un tuo dispositivo: il sito non può leggere le note da solo. Ad app chiusa restano gli ultimi dati, ma «oggi», «domani» e «scaduta» si ricalcolano ogni giorno.</p>
    </div></div>
    <div class="row-end"><button class="btn danger small" data-a="off">Elimina</button><button class="btn ghost small" data-a="dup">${ic('copy', 'sm')}Duplica</button></div>`;
}
function paint() {
  if (!D || !D.ok || !D.el.isConnected) return;
  const box = $('.bbody', D.el);
  if (!['list', 'new'].includes(D.view) && !boardOf(D.view)) D.view = 'list';
  if (D.view === 'list' && !boards().length) D.view = 'new';
  const x = extraNow();
  if (x) paintPage(box, x); else (D.view === 'list' ? paintList : D.view === 'new' ? paintNew : paintOne)(box);
  paintSide();
}
/** La colonna dell'elenco non ha campi da scrivere: si ridisegna a ogni modifica. */
function paintSide() {
  const side = $('.bside', D.el), on = app.desk && boards().length > 0;
  side.hidden = !on;
  const h = on ? listHTML() : '';
  if (D.side !== h) { side.innerHTML = h; D.side = h; }
}
function go(view, from = '', page = '') {
  if (!D) return;
  const back = app.R.bd === 'new';
  D.from = from; D.show = false; D.key = '';
  app.go({ view: 'boards', bd: view === 'list' ? null : view, bdp: page || null }, { replace: back });
}
/** Uscendo dalla sezione, o bloccando l'app: PIN e indirizzi non restano nella pagina. */
export function leave() { if (D) { D.el.remove(); D = null; } }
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

/** Disegna la sezione. A ogni modifica dei dati l'app la richiama: chi sta scrivendo in un campo non viene interrotto. */
export function render(pane) {
  if (!D || !D.el.isConnected || !pane.contains(D.el)) {
    pane.innerHTML = `<div class="topbar"><div class="grow" style="padding-left:10px"><div class="apptitle">Bacheche</div></div></div><div class="scroll"></div>`;
    const el = document.createElement('div');
    el.className = 'bdlg nbs bsection';
    el.innerHTML = '<aside class="bside" hidden></aside><div class="bbody"></div>';
    $('.scroll', pane).append(el);
    D = { el, all: {}, generic: '', ok: false, view: 'list', page: '', from: '', show: false, key: '', side: null, desk: app.desk };
    listen(el);
    load();
  }
  const view = app.R.bd || 'list', page = app.R.bdp || '', key = view + '|' + page + '|' + app.desk;
  if (D.key === key) { if (D.ok) paintSide(); return; }
  D.key = key; D.view = view; D.page = page;
  paint();
  $('.scroll', pane).scrollTop = 0;
}
async function load() {
  const d = D, box = $('.bbody', d.el);
  const say = (t, btn = true) => { box.innerHTML = `<p class="muted">${esc(t)}</p>${btn ? '<button type="button" class="btn ghost" data-a="retry">Riprova</button>' : ''}`; };
  if (S.offline || app.readonly) { say('Le bacheche si gestiscono solo con la connessione al sito.'); return; }
  say('Un attimo…', false);
  let r;
  try { r = await api('GET', 'board'); } catch (e) { if (D === d) say(e.message); return; }
  if (D !== d) return;
  d.generic = r.generic;
  for (const i of r.boards) d.all[i.bid] = i;
  if (boards().some(b => d.all[b.bid] && d.all[b.bid].exp_at !== b.exp)) await patchAll(l => { for (const b of l) if (d.all[b.bid]) b.exp = d.all[b.bid].exp_at; });
  if (D !== d) return;
  d.ok = true;
  paint();
}

function listen(el) {
  const busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { await fn(); } catch (e) { fail(e.message || String(e)); } finally { if (btn) btn.disabled = false; }
  };
  const bid = () => D.view;
  const patchExtra = (id, v) => patchCfg(c => { c.extra = list(c.extra).map(x => x.id === id ? { ...x, ...v } : x); });
  const addExtra = async v => {
    const l = config(boardOf(bid())).extra;
    if (l.length >= MAX_EXTRA) { toast(`Al massimo ${MAX_EXTRA} pagine aggiunte per bacheca.`); return; }
    const names = l.map(x => x.name), id = uuid();
    let name = v.name || TYPES[v.type].label;
    for (let i = 2; names.includes(name); i++) name = `${(v.name || TYPES[v.type].label).slice(0, 36)} ${i}`;
    await patchCfg(c => { c.extra = [...list(c.extra), { ...v, id, name }]; });
    if (D) go(bid(), '', id);
  };
  /** Pagine accese, senza contare quella indicata. */
  const others = id => { const c = config(boardOf(bid())); return PAGES.filter(p => c.pages[p.id].on).length + c.extra.filter(x => x.on && x.id !== id).length; };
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
    const xo = e.target.closest('[data-xopen]'), xn = e.target.closest('[data-xnew]');
    if (o) { go(o.dataset.open); return; }
    if (xo) { go(bid(), '', xo.dataset.xopen); return; }
    if (xn) { if (store.canWrite()) addExtra({ type: xn.dataset.xnew }); return; }
    if (cp) { copy(cp.dataset.copy); return; }
    if (k) { busy(k, async () => { D.all[bid()] = await api('POST', 'board/kick', { bid: bid(), screen: k.dataset.kick }); paint(); toast('Monitor scollegato.'); }); return; }
    const t = e.target.closest('[data-a]');
    if (!t) return;
    const a = t.dataset.a;
    if (a === 'retry') load();
    if (a === 'back') go('list');
    if (a === 'pback') go(bid());
    if (a === 'pdup' && store.canWrite()) { const x = list(boardOf(bid()).cfg.extra).find(y => y.id === D.page); if (x) addExtra(JSON.parse(JSON.stringify(x))); }
    if (a === 'pdel' && store.canWrite()) {
      const id = D.page;
      if (!others(id)) { toast('Serve almeno una pagina.'); return; }
      patchCfg(c => { c.extra = list(c.extra).filter(x => x.id !== id); }).then(() => { if (D) go(bid()); toast('Pagina tolta.'); });
    }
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
      if (!await confirmDialog(`Eliminare «${b.name}»?`, 'I suoi monitor si scollegano, e la copia dei dati e le impostazioni di questa bacheca vengono cancellate. Le tue note restano come sono.', { ok: 'Elimina', danger: true })) return;
      try { await api('DELETE', 'board', { bid: id }); await patchAll(l => l.filter(x => x.bid !== id)); last.delete(id); toast('Bacheca eliminata.'); } catch (err) { toast(err.message); return; }
      if (D && bid() === id) go('list');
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
      if (!t.checked && !$$('[data-page],[data-xon]', el).some(x => x.checked)) { t.checked = true; toast('Serve almeno una pagina.'); return; }
      page(ds.page, { on: t.checked });
    } else if (ds.xon) {
      if (!t.checked && !$$('[data-page],[data-xon]', el).some(x => x.checked)) { t.checked = true; toast('Serve almeno una pagina.'); return; }
      patchExtra(ds.xon, { on: t.checked });
    } else if (ds.xsec) { t.value = num(t.value, cfg().extra.find(x => x.id === ds.xsec).sec, 3, 3600); patchExtra(ds.xsec, { sec: +t.value }); }
    else if (ds.x || ds.xl) {
      const x = extraNow(), k = ds.x || ds.xl;
      if (!x) return;
      let v;
      if (ds.xl) {
        v = $$(`[data-xl="${k}"]`, el).filter(i => i.checked).map(i => i.value);
        if (k === 'acts' && !v.length) { t.checked = true; toast('Serve almeno uno stato delle attività.'); return; }
      } else if (t.type === 'checkbox') v = t.checked;
      else if (t.type === 'number') { v = num(t.value, x[k], 0, +t.max); t.value = v; }
      else { v = t.value.replace(/\s+/g, ' ').trim(); if (k === 'name') { v = v || x.name; t.value = v; } }
      patchExtra(x.id, { [k]: v }).then(() => {
        const n = D && extraNow();
        if (!n) return;
        if (k === 'due' || k === 'color') paint(); else { const o = $('.bcount', el); if (o) o.textContent = countText(n); }
      });
    }
    else if (ds.sec) { t.value = num(t.value, cfg().pages[ds.sec].sec, 3, 3600); page(ds.sec, { sec: +t.value }); }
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
