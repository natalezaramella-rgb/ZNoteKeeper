// Bacheca per monitor (3.29.0): lato proprietario.
// - Accende la bacheca, sceglie PIN, scadenza, pagine, secondi e giorni (tutto nelle impostazioni cifrate).
// - Prepara la copia con i soli dati mostrati in bacheca, la cifra con la chiave della bacheca e la manda al sito.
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

const conf = () => store.settings().board || null;
const alive = id => { const x = id && store.get(id); return x && store.alive(x) ? x : null; };
const num = (v, def, min, max) => { const n = Math.round(+v); return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : def; };

// ---------- pagine ----------
export const PAGES = [
  { id: 'projects', label: 'Progetti', hint: 'Schede con responsabile, ultimo stato e attività in scadenza.', sec: 20, build: projectsData },
  { id: 'due', label: 'Attività in scadenza', hint: 'Scadute, di oggi e dei prossimi giorni, da tutti gli elenchi scelti.', sec: 20, build: dueData },
];
function config() {
  const c = (conf() || {}).cfg || {};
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

function snapshot() {
  const cfg = config();
  const pages = PAGES.filter(p => cfg.pages[p.id].on).map(p => ({ id: p.id, sec: cfg.pages[p.id].sec, data: p.build(cfg) }));
  return JSON.stringify({ v: 1, days: cfg.days, every: cfg.every, theme: cfg.theme, pages });
}

// ---------- invio della copia ----------
let last = { k: '', h: '', at: 0 };
let running = false, again = false, changeT = null, inited = false;

export async function publish(force = false) {
  const b = conf();
  if (!b || !b.k || !S.space || S.offline) return;
  if (running) { again = true; return; }
  running = true;
  try {
    const json = snapshot();
    const h = await sha(b.k + '|' + json); // l'impronta dipende dalla chiave: non dice nulla del contenuto
    if (!force && last.k === b.k && last.h === h && Date.now() - last.at < HEARTBEAT) return;
    const r = await api('POST', 'board/data', { khash: await sha(b.k), h, data: await sealData(await importK(b.k), b.bid, json) });
    last = { k: b.k, h, at: Date.now() };
    return r;
  } catch (e) {
    // Spenta da un altro dispositivo: le impostazioni aggiornate arrivano con la prossima sincronizzazione.
    if (e && (e.code === 'znk_not_found' || e.code === 'znk_board_key')) last = { k: b.k, h: '', at: 0 };
    if (force) throw e;
    console.warn('bacheca', e);
  } finally {
    running = false;
    if (again) { again = false; setTimeout(() => publish(), 500); }
  }
}
export function init() {
  if (inited) return;
  inited = true;
  store.onChange(() => {
    if (!conf()) return;
    clearTimeout(changeT);
    changeT = setTimeout(() => { changeT = null; publish(); }, 2000);
  });
  // Chi chiude l'app subito dopo una modifica: la copia parte senza aspettare.
  document.addEventListener('visibilitychange', () => { if (document.hidden && changeT) { clearTimeout(changeT); changeT = null; publish(); } });
}

// ---------- Impostazioni ----------
const dmy = iso => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} alle ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function settingsHTML() {
  const b = conf();
  const exp = b && b.exp && new Date(b.exp) <= new Date();
  const hint = !b ? 'Spenta. Una pagina da tenere aperta su un monitor: mostra a rotazione progetti e attività in scadenza e si apre con un PIN di 8 cifre, senza utente e password.'
    : exp ? '<b>Il PIN è scaduto</b>: la bacheca non si apre finché non lo rinnovi.' : `Attiva. Il PIN scade il ${esc(dmy(b.exp))}.`;
  return `<div class="srow">${ic('board')}<div class="grow"><div class="lab">Bacheca per monitor</div><div class="hint">${hint}</div></div><button class="btn ${b ? 'ghost' : 'primary'} small needs-net" data-a="board">${b ? 'Gestisci' : 'Attiva'}</button></div>`;
}

let D = null; // { el, info, show }

async function setPin(pin, days) {
  const cur = conf();
  for (let i = 0; ; i++) {
    const info0 = await api('GET', 'board');
    const bid = info0.on ? info0.bid : (cur && !i ? cur.bid : newCode());
    const k = newKey();
    const { auth, wrap } = await fromPin(bid, pin);
    try {
      const info = await api('POST', 'board', { bid, auth, days, khash: await sha(k), kwrap: await sealK(wrap, bid, k) });
      await store.update('settings', d => { d.board = { ...(d.board || {}), bid, k, pin, exp: info.exp_at }; });
      if (D) D.info = info;
      await publish(true);
      return;
    } catch (e) { if (e.code !== 'znk_board_taken' || i > 3) throw e; }
  }
}
const patchCfg = fn => store.update('settings', d => { if (!d.board) return; d.board = { ...d.board, cfg: { ...(d.board.cfg || {}) } }; fn(d.board.cfg); });

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Indirizzo copiato.'); } catch (e) { toast('Copia non riuscita: seleziona l\'indirizzo a mano.'); }
}
const pinIn = v => `<input class="field-in bpin" id="bPin" type="text" inputmode="numeric" maxlength="8" autocomplete="off" value="${esc(v)}" placeholder="8 cifre" aria-label="PIN di 8 cifre">`;
const chk = (attr, on, label) => `<label class="bchk"><input type="checkbox" ${attr} ${on ? 'checked' : ''}> <span>${label}</span></label>`;

function paintOff(box) {
  box.innerHTML = `
    <p class="muted">Una pagina per un monitor full HD, che mostra a rotazione progetti e attività in scadenza. Si apre con un PIN, senza utente e password.</p>
    <div class="bnote">${ic('shield')}<div><b>Cosa può vedere chi ha indirizzo e PIN</b><span>Solo ciò che scegli di mostrare: titoli, responsabili, stato e scadenze. Il resto delle note non passa dalla bacheca. Un PIN di 8 cifre è però più debole della tua password: non mettere in bacheca nulla che non possa stare su un monitor in vista.</span></div></div>
    <form id="bOn"><div class="bgrid"><div><label class="flab" for="bPin">PIN</label><div class="nbs-row">${pinIn(newPin())}<button type="button" class="btn ghost small" data-a="gen">Altro</button></div></div>
      <div><label class="flab" for="bDays">Scade dopo (giorni)</label><input class="field-in" id="bDays" type="number" min="1" max="3650" value="30"></div></div>
      <div class="err" role="alert"></div>
      <div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Attiva la bacheca</button></div></form>`;
}

function paintOn(box) {
  const b = conf(), i = D.info, c = config();
  const states = new Set(c.states || defaultStates());
  const lists = store.all('list').sort(store.bySort), tags = tagOpts(c);
  const tagRow = (attr, all, on) => all.length ? `<div class="bchks btags">${all.map(t => chk(`${attr}="${esc(t)}"`, on.includes(t), '#' + esc(t))).join('')}</div>` : '<p class="small muted">Nessun tag in uso.</p>';
  const url = new URL(i.url, location.href).href;
  box.innerHTML = `
    <div class="nbs-lab"><b>Indirizzo</b><small>Aprilo sul monitor e scrivi il PIN: resta collegato fino alla scadenza.</small></div>
    <div class="nbs-row"><input class="field-in" readonly value="${esc(url)}" aria-label="Indirizzo della bacheca"><button class="btn ghost small" data-a="copy">${ic('copy', 'sm')}Copia</button><a class="btn ghost small" href="${esc(url)}" target="_blank" rel="noopener">Apri</a></div>
    <form id="bSlug" class="nbs-row bslug"><label for="bName">Indirizzo breve</label><span class="muted">${esc(String(i.home || '').replace(/^https?:\/\//, ''))}</span><input class="field-in" id="bName" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(i.slug || '')}" placeholder="bacheca"><button class="btn ghost small">Salva</button></form>
    <p class="small muted">Un nome facile da scrivere sul monitor. Chi lo indovina vede solo la richiesta del PIN, ma sbagliandolo apposta può far scattare l'attesa per i nuovi collegamenti. Lascialo vuoto per usare solo l'indirizzo con il codice, che vale comunque.</p>
    <h4>PIN</h4>
    <form id="bNew" class="nbs-row">${pinIn(D.show ? b.pin || '' : '')}
      <button type="button" class="ib" data-a="show" aria-label="${D.show ? 'Nascondi il PIN' : 'Mostra il PIN'}">${ic(D.show ? 'eyeoff' : 'eye')}</button><button type="button" class="btn ghost small" data-a="gen">Genera</button><button class="btn ghost small">Cambia PIN</button></form>
    <div class="bline"><span>${i.expired ? '<b class="bad">PIN scaduto</b>' : `Scade il <b>${esc(dmy(i.exp_at))}</b>`}. Rinnova per</span><input class="field-in bnum" id="bDays" type="number" min="1" max="3650" value="${i.days}" aria-label="Giorni di validità"><span>giorni da oggi</span><button class="btn small ${i.expired ? 'primary' : 'ghost'}" data-a="renew">Rinnova</button></div>
    <div class="bline"><span>${i.monitors ? `${i.monitors} ${i.monitors === 1 ? 'monitor collegato' : 'monitor collegati'}, visto ${esc(fmtWhen(i.last_seen))}` : 'Nessun monitor collegato'}</span>${i.monitors ? '<button class="btn ghost small" data-a="kick">Scollega tutti</button>' : ''}</div>
    <div class="err" role="alert"></div>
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
    <div class="row-end"><button class="btn danger small" data-a="off">Spegni la bacheca</button><button class="btn primary" data-close>Fatto</button></div>`;
}
function paint() {
  if (!D || !D.el.isConnected) return;
  const box = $('.bbody', D.el);
  if (D.info.on && conf()) paintOn(box); else paintOff(box);
}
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

export async function openDialog(onDone) {
  if (!store.canWrite()) return;
  const el = sheet(`<h3>${ic('board')} Bacheca per monitor</h3><div class="bbody"><p class="muted">Un attimo…</p></div>`, { wide: true, label: 'Bacheca per monitor', onClose: () => { D = null; if (onDone) onDone(); } });
  el.classList.add('nbs', 'bdlg');
  D = { el, info: null, show: false };
  try { D.info = await api('GET', 'board'); } catch (e) { toast(e.message); closeOverlay(); return; }
  if (!D || D.el !== el) return;
  const b = conf();
  if (D.info.on && b && b.exp !== D.info.exp_at) await store.update('settings', d => { d.board.exp = D.info.exp_at; });
  paint();

  const busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { await fn(); } catch (e) { fail(e.message || String(e)); } finally { if (btn) btn.disabled = false; }
  };
  el.addEventListener('submit', e => {
    e.preventDefault();
    if (!store.canWrite()) return;
    const btn = $('button:not([type=button])', e.target);
    fail('');
    if (e.target.id === 'bSlug') {
      const inp = $('#bName', el);
      const slug = inp.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      inp.value = slug;
      busy(btn, async () => { const info = await api('POST', 'board/slug', { slug }); if (!D) return; D.info = info; paint(); toast(slug ? 'Indirizzo breve salvato.' : 'Indirizzo breve tolto.'); });
      return;
    }
    const pin = readPin();
    const days = pin && readDays();
    if (!pin || !days) return;
    const first = e.target.id === 'bOn';
    busy(btn, async () => {
      await setPin(pin, days);
      if (!D) return;
      D.show = true;
      paint();
      toast(first ? 'Bacheca attiva.' : 'PIN cambiato: sul monitor va scritto quello nuovo.');
    });
  });
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-a]');
    if (!t) return;
    const a = t.dataset.a;
    if (a === 'copy') copy(new URL(D.info.url, location.href).href);
    if (a === 'gen') { const i = $('#bPin', el); i.value = newPin(); i.focus(); }
    if (a === 'show') { D.show = !D.show; paint(); }
    if (a === 'renew') {
      const days = readDays();
      if (days) busy(t, async () => { D.info = await api('POST', 'board/days', { days }); await store.update('settings', d => { d.board.exp = D.info.exp_at; }); await publish(true); paint(); toast('Scadenza aggiornata.'); });
    }
    if (a === 'kick') busy(t, async () => { D.info = await api('POST', 'board/kick', {}); paint(); toast('Monitor scollegati: per riaprire serve il PIN.'); });
    if (a === 'off') (async () => {
      if (!await confirmDialog('Spegnere la bacheca?', 'I monitor si scollegano e la copia dei dati viene cancellata dal sito. Le tue note restano come sono.', { ok: 'Spegni', danger: true })) { openDialog(onDone); return; }
      try { await api('DELETE', 'board'); await store.update('settings', d => { delete d.board; }); toast('Bacheca spenta.'); } catch (err) { toast(err.message); }
      if (onDone) onDone();
    })();
  });
  el.addEventListener('change', e => {
    const t = e.target, ds = t.dataset;
    if (!conf() || !store.canWrite()) return;
    const page = (id, v) => patchCfg(c => { c.pages = { ...(c.pages || {}) }; c.pages[id] = { ...(c.pages[id] || {}), ...v }; });
    if (ds.page) {
      if (!t.checked && !$$('[data-page]', el).some(x => x.checked)) { t.checked = true; toast('Serve almeno una pagina.'); return; }
      page(ds.page, { on: t.checked });
    } else if (ds.sec) { t.value = num(t.value, config().pages[ds.sec].sec, 3, 3600); page(ds.sec, { sec: +t.value }); }
    else if (ds.c === 'days') { t.value = num(t.value, config().days, 0, 90); patchCfg(c => { c.days = +t.value; }); }
    else if (ds.c === 'every') { t.value = num(t.value, config().every, 5, 3600); patchCfg(c => { c.every = +t.value; }); }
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
