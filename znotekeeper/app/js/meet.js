// Riunioni: oggetto, data e ora automatiche, luogo, progetto, partecipanti, appunti in Markdown con disegni,
// Decisioni e Azioni (una o più persone responsabili, data obiettivo) copiate dalle righe degli appunti,
// azioni mie anche nelle Attività, report via email a tutti con le azioni di ciascuno.
// Ogni riunione è un elemento cifrato (kind 'meeting'); le email delle persone stanno nelle impostazioni, cifrate.
import { ic } from './icons.js';
import { $, $$, esc, debounce, sheet, closeOverlay, confirmDialog, choose, toast, autosize, isoDay, pad, parseDay, dayDiff } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { api } from './api.js';
import { Editor, toolbarHTML } from './editor.js';
import { mdText, mdToHtml, tagsIn, MAIL_HL, MAIL_TC } from './md.js';
import { meetTagsOf } from './tags.js';
import { tc } from './tagcolor.js';
import { drawFor, openRef } from './notes.js';
import { plainDue, toggle as toggleTask } from './tasks.js';
import * as people from './people.js';
import { attsHTML, attClick, bindDropZone } from './attach.js';
import { companyInput, personDialog } from './pick.js';

// ---------- dati ----------
export const ME = 'Io';
const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const MM = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MML = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const GGL = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const COLS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6'];
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const nid = () => Math.random().toString(36).slice(2, 10);
const title = m => (m && m.d && m.d.title) || 'Riunione senza oggetto';
const meetings = () => store.all('meeting').sort((a, b) => String(b.d.start || '').localeCompare(String(a.d.start || '')));
const colorOf = n => `var(${COLS[[...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLS.length]})`;
const ini = n => n === ME ? 'IO' : String(n).split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const short = (n, known) => n === ME ? ME : known ? String(n).split(' ')[0] : (n.length > 20 ? n.slice(0, 19) + '…' : n);
const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
const fday = d => `${GG[d.getDay()]} ${d.getDate()} ${MM[d.getMonth()]} ${d.getFullYear()}`;
const okMail = v => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(v || '').trim());
const ro = () => S.offline || app.readonly;

// La rubrica è unica (people.js): contatti e aziende cifrati, condivisi con il CRM.
const contacts = () => people.personMap();
const entry = n => { const v = contacts()[n]; return v ? { email: v.email || '', az: v.az || '' } : { email: '', az: '' }; };
export const mailOf = n => n === ME ? '' : entry(n).email;
const azOf = n => n === ME ? '' : entry(n).az;
const companies = () => people.companies().map(c => c.d.name).filter(Boolean);
const hidden = () => new Set(store.settings().contactsDel || []);
function setMail(n, v) { setPerson(n, n, v, azOf(n)); }
/** Salva una persona in rubrica (anche rinominandola: aggiorna partecipanti e responsabili in tutte le riunioni). */
function setPerson(old, n, email, az) {
  if (!store.canWrite()) return n;
  n = String(n || '').trim(); if (!n) return old;
  people.savePerson(old, n, email, az);
  // 3.25.0: stesse persone scritte in altro modo (maiuscole, accenti) → nome della rubrica.
  try { people.canonRefs(); } catch (e) { console.warn(e); }
  if ((store.settings().contactsDel || []).includes(n)) store.update('settings', d => { d.contactsDel = (d.contactsDel || []).filter(x => x !== n); });
  if (old && old !== n) renamePerson(old, n);
  return n;
}
/** Un nome cambiato in rubrica cambia anche in tutte le riunioni. */
export function renamePerson(old, n) {
  for (const m of meetings()) {
    const d = m.d;
    const hit = (d.people || []).some(p => p.n === old) || [...(d.dec || []), ...(d.act || [])].some(x => (x.resp || []).includes(old));
    if (hit) store.update(m.id, dd => {
      (dd.people || []).forEach(p => { if (p.n === old) p.n = n; });
      [...(dd.dec || []), ...(dd.act || [])].forEach(x => { x.resp = (x.resp || []).map(r => r === old ? n : r); });
    });
  }
  // 3.17.0: anche le attività e le azioni dei progetti assegnate a quella persona.
  for (const k of ['task', 'pact']) for (const t of store.all(k)) if ((t.d && t.d.resp || []).includes(old)) store.update(t.id, d => { d.resp = d.resp.map(r => r === old ? n : r); });
  // 3.23.0: responsabile dei progetti.
  for (const p of store.all('project')) if (p.d && p.d.owner === old) store.update(p.id, d => { d.owner = n; });
}
function delPerson(n) {
  if (!store.canWrite()) return;
  people.delPerson(n);
  store.update('settings', d => { d.contactsDel = [...new Set([...(d.contactsDel || []), n])]; });
}
const autoTask = () => store.settings().meetAutoTask !== false;
/** Tutte le persone conosciute: rubrica, partecipanti e responsabili di tutte le riunioni. */
function rubrica() {
  const s = new Set(Object.keys(contacts()));
  const del = hidden();
  for (const m of meetings()) {
    (m.d.people || []).forEach(p => { if (!del.has(p.n)) s.add(p.n); });
    for (const x of [...(m.d.dec || []), ...(m.d.act || [])]) (x.resp || []).forEach(r => { if (!del.has(r)) s.add(r); });
  }
  s.delete(ME);
  return [...s].sort((a, b) => a.localeCompare(b, 'it'));
}
const places = () => [...new Set(meetings().map(m => (m.d.place || '').trim()).filter(Boolean))].slice(0, 30);
const involved = m => [...new Set([...(m.d.people || []).map(p => p.n), ...(m.d.dec || []).flatMap(d => d.resp || []), ...(m.d.act || []).flatMap(a => a.resp || [])])];
const isLive = m => !m.d.end;
const startOf = m => new Date(m.d.start || m.created_at || Date.now());

function relDay(d) {
  const n = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5);
  return n === 0 ? 'oggi' : n === 1 ? 'ieri' : n > 1 && n < 7 ? `${GG[d.getDay()]} ${d.getDate()}` : `${d.getDate()} ${MM[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
function dueLabel(v) {
  if (!v) return 'Data obiettivo?';
  const d = parseDay(v), n = dayDiff(v);
  return n === 0 ? 'oggi' : n === 1 ? 'domani' : `${GG[d.getDay()]} ${d.getDate()} ${MM[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
const fdate = v => v ? `${GG[parseDay(v).getDay()]} ${parseDay(v).getDate()} ${MM[parseDay(v).getMonth()]}` : '—';

// ---------- interpretazione delle righe ----------
function findPerson(name, m) {
  const k = norm(name);
  const all = [...(m.d.people || []).map(p => p.n), ...rubrica()];
  return all.find(n => norm(n) === k) || all.find(n => norm(n).startsWith(k)) || all.find(n => norm(n).split(/\s+/).includes(k));
}
/** Responsabili dalla riga: @nome (anche più d'uno, anche esterni), «Io …» o il nome di un partecipante a inizio riga. */
function parseResp(t, m) {
  const r = [];
  for (const x of t.matchAll(/@([\p{L}][\p{L}\d.'-]*)/gu)) {
    const n = people.canon(findPerson(x[1], m) || (x[1].charAt(0).toUpperCase() + x[1].slice(1)));
    if (!r.includes(n)) r.push(n);
  }
  if (!r.length && /^(io|faccio io)\b/i.test(t)) r.push(ME);
  if (!r.length) { const p = (m.d.people || []).find(p => p.n !== ME && new RegExp('^' + p.n.split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(t)); if (p) r.push(p.n); }
  return r;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function stripResp(t) { return cap(t.replace(/(\s+e)?\s*@[\p{L}][\p{L}\d.'-]*/gu, '').replace(/^\s*[,e]\s+/, '').trim()); }
function parseDue(t) {
  const dm = t.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  if (dm) {
    let y = dm[3] ? +dm[3] : now.getFullYear(); if (y < 100) y += 2000;
    let d = new Date(y, +dm[2] - 1, +dm[1]);
    if (!dm[3] && d < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30)) d = new Date(y + 1, +dm[2] - 1, +dm[1]);
    return isNaN(d) ? '' : isoDay(d);
  }
  const i = GGL.findIndex(g => new RegExp('(^|\\s)' + g + '(\\s|$|[.,;])', 'i').test(t));
  if (i >= 0) { const d = new Date(now); d.setDate(d.getDate() + (((i - d.getDay() + 7) % 7) || 7)); return isoDay(d); }
  if (/\bdomani\b/i.test(t)) { const d = new Date(now); d.setDate(d.getDate() + 1); return isoDay(d); }
  return '';
}
function parseAction(t, m) {
  const resp = parseResp(t, m), due = parseDue(t);
  let tx = t.replace(/\s*(entro\s+(il\s+)?)?\b\d{1,2}[/.]\d{1,2}([/.]\d{2,4})?\b/i, '')
    .replace(/\s*(entro\s+)?(domani|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)\b/i, m0 => /entro/i.test(m0) ? '' : m0);
  tx = stripResp(tx);
  return { t: tx || t, resp, due };
}
/** Azione scritta fuori da una riunione (nel progetto): @nome e data come negli appunti. */
export const parseActionText = t => parseAction(t, { d: { people: [] } });
const parseDecision = (t, m) => ({ t: stripResp(t) || t, resp: parseResp(t, m) });

// ---------- Attività ----------
function meetList() {
  const ls = store.all('list');
  const l = ls.find(x => x.d.meet) || ls.find(x => norm(x.d.title) === 'riunioni');
  return l ? l.id : store.create('list', null, { title: 'Riunioni', meet: true });
}
const taskOf = a => { const t = a.task && store.get(a.task); return t && store.alive(t) ? t : null; };
const actDone = a => { const t = taskOf(a); return t ? !!t.completed : !!a.done; };
// 3.18.2: tutte le azioni vanno in Attività (con i responsabili); in Attività «Solo mie» nasconde quelle degli altri.
const mine = () => true;
/** Stati delle azioni (Kanban nel progetto): «Fatta» coincide con l'attività completata, se c'è. */
export const AST = [['todo', 'Da fare'], ['doing', 'In corso'], ['wait', 'In attesa'], ['done', 'Fatta']];
export const actState = a => actDone(a) ? 'done' : (a.st && a.st !== 'done' && AST.some(([k]) => k === a.st) ? a.st : 'todo');
export { taskOf, actDone };
/** Cambia lo stato di un'azione di una riunione (se è anche in Attività, completa o riapre l'attività). */
export async function setActState(mid, xid, st) {
  if (!store.canWrite()) return;
  const m = store.get(mid); const a = m && (m.d.act || []).find(y => y.id === xid);
  if (!a) return;
  const t = taskOf(a), was = actDone(a), will = st === 'done';
  store.update(mid, d => { const x = (d.act || []).find(y => y.id === xid); if (x) { x.st = st; if (!t) x.done = will; } });
  if (t && was !== will) await toggleTask(t.id);
}
/**
 * 3.17.2: modifica un'azione di una riunione da fuori (scheda del progetto): testo, dettagli, responsabili, data.
 * Aggiorna anche l'attività collegata (titolo, data e, se non toccate a mano, le note).
 */
export function editMeetAct(mid, xid, { t, det, resp, due }) {
  if (!store.canWrite()) return;
  const m = store.get(mid); if (!m) return;
  store.update(mid, d => {
    const a = (d.act || []).find(y => y.id === xid); if (!a) return;
    const tk = taskOf(a), oldNotes = tk ? taskNotes(m, a) : null;
    a.t = t; a.det = det; a.resp = resp; a.due = due;
    if (tk) {
      syncTask(m, a);
      const cur = store.get(tk.id);
      if (cur && cur.d.notes === oldNotes) store.update(tk.id, dd => { dd.notes = taskNotes(m, a); });
    } else if (autoTask() && (resp || []).includes(ME)) makeTask(m, a);
  });
}
/** 3.18.2, una volta: le azioni aperte delle riunioni ancora senza attività (quelle degli altri) la ricevono. */
export async function allActsToTasks() {
  const st = store.get('settings');
  if (!st || !st.d || st.d.meetAllTasks || !store.canWrite()) return 0;
  let n = 0;
  if (autoTask()) for (const m of meetings()) {
    if (!(m.d.act || []).some(a => !taskOf(a) && !actDone(a))) continue;
    store.update(m.id, d => { for (const a of d.act || []) if (!taskOf(a) && !actDone(a)) { makeTask(m, a); n++; } });
  }
  await store.update('settings', d => { d.meetAllTasks = true; });
  return n;
}
/** Titolo breve da un testo lungo: la prima frase, o le prime parole (circa 60 caratteri). */
export function shortTitle(s) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= 70) return s;
  const f = s.match(/^(.{12,90}?)[.!?;:](\s|$)/);
  if (f) return f[1].trim();
  const cut = s.slice(0, 60), i = cut.lastIndexOf(' ');
  return (i > 25 ? cut.slice(0, i) : cut).replace(/[,\s]+$/, '') + '…';
}
/** Azioni e decisioni delle riunioni collegate a un progetto. */
export function projMeetings(pid) { return meetings().filter(m => m.d.proj === pid || (m.d.giro && (m.d.giro.pids || []).includes(pid))); }
/** 3.20.0: nel «Giro progetti» ogni azione/decisione ha il suo progetto (x.proj); nelle altre riunioni vale il progetto della riunione. */
export const projItemsOf = (m, kind, pid) => (m.d[kind] || []).filter(x => x.proj ? x.proj === pid : m.d.proj === pid);
const projName = pid => { const p = pid && store.get(pid); return p && store.alive(p) ? (p.d.title || 'Senza titolo') : ''; };
/** 3.20.0: aggiunge un'azione alla riunione (dal Giro progetti) e, se previsto, la mette in Attività. */
export function addMeetAct(mid, { t, det = '', resp = [], due = '', proj = '' }) {
  if (!store.canWrite()) return null;
  const m = store.get(mid); if (!m) return null;
  const x = { id: nid(), t, det, resp: [...resp], due: due || '', src: null, ...(proj ? { proj } : {}) };
  store.update(mid, d => { d.act = d.act || []; d.act.push(x); if (autoTask()) makeTask(m, x); });
  return x.id;
}
/** 3.21.0: aggiunge una decisione alla riunione (dal Giro progetti), legata al progetto. */
export function addMeetDec(mid, { t, resp = [], proj = '' }) {
  if (!store.canWrite()) return null;
  const x = { id: nid(), t, det: '', resp: [...resp], src: null, ...(proj ? { proj } : {}) };
  store.update(mid, d => { d.dec = d.dec || []; d.dec.push(x); });
  return x.id;
}
export function newMeetingQuiet(extra = {}) {
  if (!store.canWrite()) return null;
  return store.create('meeting', null, { title: '', start: new Date().toISOString(), end: null, place: '', proj: '', people: [{ n: ME }], md: '', dec: [], act: [], ...extra });
}
export function personMeetings(name) { return meetings().filter(m => involved(m).includes(name)); }
export const meetLabel = m => { const s = startOf(m); return `${title(m)} · ${s.getDate()} ${MM[s.getMonth()]} ${s.getFullYear()}`; };
export { rubrica, colorOf, ini };
const detHTML = x => x.det ? `<div class="mdet">${esc(x.det).replace(/^- /gm, '• ').replace(/\n/g, '<br>')}</div>` : '';
function taskNotes(m, a) {
  const s = startOf(m);
  const others = (a.resp || []).filter(r => r !== ME);
  return (a.det ? a.det + '\n\n' : '') + `Dalla riunione «${title(m)}» del ${s.getDate()} ${MML[s.getMonth()]} ${s.getFullYear()}.` + (others.length ? `\nResponsabili: ${(a.resp || []).join(', ')}.` : '');
}
/** Crea l'attività collegata all'azione (dentro un update della riunione: modifica `a`). */
function makeTask(m, a) {
  if (taskOf(a)) return a.task;
  const due = a.due ? { date: a.due } : null;
  a.tt = a.t;
  a.task = store.create('task', meetList(), { title: a.t, notes: taskNotes(m, a), star: false, due, repeat: { every: 'none' }, tags: tagsIn(m.d.title), meet: m.id, resp: [...(a.resp || [])] }, { first: true, plain: plainDue(due) });
  return a.task;
}
function syncTask(m, a) {
  const t = taskOf(a);
  if (!t) return;
  const due = a.due ? { date: a.due } : null;
  // 3.17.2: se il titolo è stato cambiato in Attività, resta quello (a.tt = ultimo titolo scritto dalla riunione).
  const last = a.tt === undefined ? t.d.title : a.tt;
  const title = t.d.title === last ? a.t : t.d.title;
  a.tt = a.t;
  const d = { ...t.d, title, due, resp: [...(a.resp || [])] };
  if (d.title === t.d.title && JSON.stringify(t.d.due || null) === JSON.stringify(due) && JSON.stringify(t.d.resp || []) === JSON.stringify(d.resp)) return;
  store.save(t.id, { d, ...plainDue(due) });
}

// ---------- stato dell'interfaccia (per dispositivo) ----------
const UI = (() => { try { return { side: true, dec: true, act: true, ...JSON.parse(localStorage.getItem('znk-meet') || '{}') }; } catch (e) { return { side: true, dec: true, act: true }; } })();
const saveUI = () => { try { localStorage.setItem('znk-meet', JSON.stringify({ side: UI.side, dec: UI.dec, act: UI.act })); } catch (e) { /* */ } };
let Q = '';
let QT = null;         // tag scelto per filtrare l'elenco

// ---------- elenco ----------
function rowHTML(m) {
  const s = startOf(m);
  const live = isLive(m) && new Date().toDateString() === s.toDateString();
  const ppl = (m.d.people || []).slice(0, 5);
  const nd = (m.d.dec || []).length, na = (m.d.act || []).length;
  return `<button class="mrow ${app.R.meet === m.id ? 'sel' : ''}" data-a="open" data-id="${m.id}">
    <span class="mt">${live ? '<span class="mlive" title="In corso"></span>' : ''}<span class="nm">${esc(title(m))}</span></span>
    <span class="mw">${esc(relDay(s))} ${hm(s)}${m.d.place ? ' · ' + esc(m.d.place) : ''}</span>
    <span class="mm"><span class="mavs">${ppl.map(p => `<span class="mav" style="background:${colorOf(p.n)}" title="${esc(p.n)}">${esc(ini(p.n))}</span>`).join('')}</span><span class="grow"></span>
      ${nd ? `<span class="mcnt d">${nd} D</span>` : ''}${na ? `<span class="mcnt a">${na} A</span>` : ''}</span>
    ${meetTagsOf(m.d).length ? `<span class="mtg">${meetTagsOf(m.d).slice(0, 4).map(t => `<span class="chip tag"${tc(t)}>#${esc(t)}</span>`).join('')}</span>` : ''}
  </button>`;
}
export function renderSide(el) {
  if (!el._shell) {
    el._shell = true;
    el.innerHTML = `
      <div class="mtopw"><div class="topbar mtop">
        <div class="grow" style="padding-left:10px"><div class="apptitle">Riunioni</div></div>
        <button class="ib" data-a="book" aria-label="Persone in rubrica" title="Persone in rubrica (nome, email, azienda)">${ic('users')}</button>
        <button class="btn primary small" data-a="giro" data-only="desk" title="Giro progetti: fai il punto sui progetti uno alla volta">${ic('proj', 'sm')}<span class="lbl">Giro progetti</span></button>
        <button class="btn primary small needs-net" data-a="new" data-only="desk">${ic('plus', 'sm')}<span class="lbl">Nuova</span></button>
        <button class="ib" data-a="lock" data-only="phone" aria-label="Blocca">${ic('lock')}</button>
        <button class="ib" data-only="desk" data-fold="list" aria-label="Nascondi l'elenco" title="Nascondi l'elenco (Ctrl+\\)">${ic('panel')}</button>
      </div></div>
      <label class="searchbox mfind">${ic('search', 'sm')}<input id="mFind" type="search" placeholder="Cerca in oggetto, persone, appunti, #tag" aria-label="Cerca nelle riunioni" autocomplete="off"></label>
      <div class="mtagbar" hidden></div>
      <div class="scroll mlist"></div>
      <button class="fab gfab" data-a="giro" data-only="phone">${ic('proj')}Giro progetti</button>
      <button class="fab needs-net" data-a="new" data-only="phone">${ic('plus')}Nuova riunione</button>`;
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      if (b.dataset.a === 'open') app.go({ view: 'meetings', meet: b.dataset.id });
      else if (b.dataset.a === 'new') newMeeting();
      else if (b.dataset.a === 'lock') app.lock();
      else if (b.dataset.a === 'book') openBook();
      else if (b.dataset.a === 'giro') import('./giro.js').then(g => g.openSetup());
      else if (b.dataset.a === 'mtag') { QT = QT === b.dataset.tag ? null : b.dataset.tag; renderSide(el); }
    });
    const fi = $('#mFind', el);
    fi.addEventListener('input', debounce(() => { Q = fi.value; renderSide(el); }, 150));
  }
  const terms = norm(Q).split(/\s+/).filter(Boolean);
  const all = meetings();
  const tcount = new Map();
  for (const m of all) for (const t of meetTagsOf(m.d)) tcount.set(t, (tcount.get(t) || 0) + 1);
  if (QT && !tcount.has(QT)) QT = null;
  const tb = $('.mtagbar', el);
  tb.hidden = !tcount.size;
  tb.innerHTML = [...tcount].sort((a, b) => a[0].localeCompare(b[0], 'it')).map(([t, n]) => `<button class="chip tag ${t === QT ? 'on' : ''}" data-a="mtag" data-tag="${esc(t)}" aria-pressed="${t === QT}"${tc(t)}>#${esc(t)} <span class="n">${n}</span></button>`).join('')
    + (QT ? `<button class="linkbtn" data-tagall="${esc(QT)}" title="Pagine, attività, progetti e riunioni con #${esc(QT)}">#${esc(QT)} ovunque</button>` : '');
  const vis = all.filter(m => (!QT || meetTagsOf(m.d).includes(QT)) && (!terms.length || (() => { const h = hay(m); return terms.every(t => t.startsWith('#') && t.length > 1 ? meetTagsOf(m.d).some(x => norm(x).startsWith(t.slice(1))) : h.includes(t)); })()));
  const groupOf = m => { const n = Math.round((new Date(new Date().toDateString()) - new Date(startOf(m).toDateString())) / 864e5); return n <= 0 ? (n < 0 ? 'In programma' : 'Oggi') : n < 7 ? 'Ultimi 7 giorni' : 'Prima'; };
  let last = '', h = '';
  for (const m of vis) { const g = groupOf(m); if (g !== last) { h += `<div class="mgrp">${g}</div>`; last = g; } h += rowHTML(m); }
  const box = $('.mlist', el);
  const sc = box.scrollTop;
  box.innerHTML = !all.length ? `<div class="empty"><b>Nessuna riunione</b>Con «Nuova» si apre una riunione con data e ora di adesso: scrivi l'oggetto e prendi appunti.<br><br><button class="btn primary needs-net" data-a="new">${ic('plus', 'sm')}Nuova riunione</button></div>`
    : !vis.length ? '<div class="empty"><b>Nessuna riunione trovata</b>Prova con un\'altra parola o un altro tag.</div>' : h;
  box.scrollTop = sc;
}
function hay(m) {
  const d = m.d;
  return norm([d.title, d.place, ...meetTagsOf(d).map(t => '#' + t), ...(d.people || []).map(p => p.n), mdText(d.md || ''), ...(d.dec || []).map(x => x.t + ' ' + (x.det || '') + ' ' + (x.resp || []).join(' ')), ...(d.act || []).map(x => x.t + ' ' + (x.det || '') + ' ' + (x.resp || []).join(' '))].join(' '));
}
export function searchResults(terms) { return meetings().filter(m => { const h = hay(m); return terms.every(t => h.includes(t)); }); }

export function newMeeting(extra = {}) {
  if (!store.canWrite()) return null;
  const id = store.create('meeting', null, { title: '', start: new Date().toISOString(), end: null, place: '', proj: '', people: [{ n: ME }], md: '', dec: [], act: [], ...extra });
  focusTitle = id;
  app.go({ view: 'meetings', meet: id });
  return id;
}

// ---------- riunione aperta ----------
let M = null;          // { id, el, editor, sig… }
let focusTitle = null;
let undo = null;
const saveTitle = debounce((id, v) => { const it = store.get(id); if (it && it.d && it.d.title !== v) store.update(id, d => { d.title = v; }); }, 600);
const savePlace = debounce((id, v) => { const it = store.get(id); if (it && it.d && it.d.place !== v) store.update(id, d => { d.place = v; }); }, 600);
const saveText = debounce((id, kind, xid, v) => {
  const m = store.get(id); if (!m || !m.d) return;
  store.update(id, d => { const x = (d[kind] || []).find(y => y.id === xid); if (x) { x.t = v; if (kind === 'act') syncTask(m, x); } });
}, 600);
export function flush() {
  if (!M) return;
  const t = $('#mTitle', M.el); if (t && M.titleDirty) saveTitle.flush(M.id, t.value);
  const p = $('#mPlace', M.el); if (p && M.placeDirty) savePlace.flush(M.id, p.value);
  if (M.pt) { const a = M.pt; M.pt = null; saveText.flush(...a); }
  if (M.editor) M.editor.flush();
}

export function renderDetail(el, id) {
  if (!el) { if (M) { flush(); closeSheet(); M = null; } return; }
  const m = store.get(id);
  if (!m || !m.d) return;
  if (M && M.id === id && M.el === el && el.isConnected) { update(m); return; }
  if (M) flush();
  const off = ro();
  el.innerHTML = `
    <div class="topbar mtop">
      <button class="ib" data-a="back" data-only="phone" aria-label="Indietro">${ic('back')}</button>
      <div class="grow crumb mcrumb" data-only="desk" style="padding-left:12px"></div><div class="grow" data-only="phone"></div>
      <span class="mstate" id="mState"></span>
      <button class="btn primary small" data-a="giro" id="mGiro" hidden title="Riprendi il giro dei progetti da dove l'hai lasciato">${ic('proj', 'sm')}<span class="lbl">Riprendi il giro</span></button>
      <button class="btn ghost small needs-net" data-a="end" id="mEnd" hidden>${ic('stopsq', 'sm')}<span class="lbl">Termina</span></button>
      <button class="btn ghost small needs-net" data-a="report" title="Manda a tutti il riepilogo con le azioni di ciascuno">${ic('mail', 'sm')}<span class="lbl">Invia report</span></button>
      <button class="ib" data-a="focus" data-only="desk" title="Solo appunti: nasconde elenco e pannelli">${ic('zoomfit')}</button>
      <button class="ib" data-a="side" data-only="desk" title="Decisioni e azioni (Ctrl+.)">${ic('panelr')}</button>
      <button class="ib" data-a="menu" aria-label="Altre azioni" title="Altre azioni">${ic('more')}</button>
      <button class="ib" data-a="close" data-only="desk" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button>
    </div>
    <div class="mwork">
      <div class="mmain">
        <div class="scroll" id="mScroll"><div class="form mform">
          ${off ? '<div class="ro-note">Offline: sola lettura.</div>' : ''}
          <textarea id="mTitle" class="title-in" rows="1" placeholder="Oggetto della riunione" aria-label="Oggetto" ${off ? 'readonly' : ''}></textarea>
          <button class="msum" data-only="phone" data-a="metaopen" id="mSum"></button>
          <div class="mmeta" id="mMeta"></div>
          <div class="mbar" data-only="desk">${toolbarHTML(false, 'mtools needs-net', ['strike', 'code', 'link', 'quote', 'table', 'hr', 'totask', 'undo', 'redo'])}<span class="grow"></span>
            <button class="msend d needs-net" data-a="send" data-k="D" title="Copia la riga in Decisioni (Alt+D)">${ic('flag', 'sm')}Decisione</button>
            <button class="msend a needs-net" data-a="send" data-k="A" title="Copia la riga in Azioni (Alt+A)">${ic('arrow', 'sm')}Azione</button></div>
          <div class="medwrap"><div id="mEd"></div>
            <div class="mlact" id="mLact"><button class="d" data-a="send" data-k="D" title="Copia in Decisioni (Alt+D)">${ic('flag', 'sm')}<span class="n"></span></button><button class="a" data-a="send" data-k="A" title="Copia in Azioni (Alt+A)">${ic('arrow', 'sm')}<span class="n"></span></button></div></div>
          <div id="mAtts" class="page-atts"></div>
        </div></div>
        <div class="mpbar" data-only="phone"><button class="d" data-a="sheet" data-k="dec">${ic('flag', 'sm')}Decisioni <b id="mPD"></b></button><button class="a" data-a="sheet" data-k="act">${ic('arrow', 'sm')}Azioni <b id="mPA"></b></button></div>
        <div class="mptb needs-net" data-only="phone">${toolbarHTML(true, 'mptools', ['link', 'code', 'strike', 'italic', 'ol', 'image'])}
          <button class="msend d" data-a="send" data-k="D" aria-label="Copia in Decisioni">${ic('flag', 'sm')}</button><button class="msend a" data-a="send" data-k="A" aria-label="Copia in Azioni">${ic('arrow', 'sm')}</button></div>
      </div>
      <aside class="mside" data-only="desk" id="mSide"></aside>
      <div class="mstrip" data-only="desk" id="mStrip"></div>
    </div>`;
  M = { id, el, editor: null, titleDirty: false, placeDirty: false, sideSig: '', metaSig: '', sel: { blocks: [], text: '' }, metaOpen: !m.d.title };
  const ed = new Editor($('#mEd', el), {
    md: m.d.md || '', readonly: off, ownerId: id, placeholder: 'Appunti: # titoletto, - elenco, @nome e una data per le azioni. Cursore su una riga e «Decisione» o «Azione» per copiarla.',
    onChange: md => { if (store.canWrite()) store.update(id, d => { d.md = md; }); },
    onDraw: drawId => drawFor(id, drawId),
    onOpenRef: openRef,
  });
  M.editor = ed;
  $$('.etools', el).forEach(t => ed.bindToolbar(t));
  ed.el.addEventListener('input', debounce(applyMarks, 250));
  ed.el.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyD' || e.code === 'KeyA')) { e.preventDefault(); e.stopPropagation(); send(e.code === 'KeyD' ? 'D' : 'A'); }
  });
  ed.el.addEventListener('blur', () => setTimeout(() => { if (M && document.activeElement !== M.editor.el) { const l = $('#mLact', M.el); if (l) l.classList.remove('on'); } }, 200));
  const ti = $('#mTitle', el);
  ti.value = m.d.title || ''; autosize(ti);
  ti.addEventListener('input', () => { autosize(ti); M.titleDirty = true; if (store.canWrite()) saveTitle(id, ti.value); const c = $('.mcrumb', el); if (c) c.textContent = 'Riunioni › ' + (ti.value || 'Nuova riunione'); });
  ti.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ed.focusEnd(); } });
  el.onclick = e => { if (!e.target.closest('#mEd') && attClick(e, id, openRef)) return; onClick(e); };
  bindDropZone(el, () => id);
  el.onchange = e => onChange(e);
  el.oninput = e => onInput(e);
  el.onkeydown = e => onKeyDown(e);
  el.addEventListener('pointerdown', e => { if (e.target.closest('[data-a=send]')) e.preventDefault(); });
  update(m);
  applyMarks();
  if (focusTitle === id) { focusTitle = null; setTimeout(() => ti.focus(), 40); }
}

function layoutClasses() {
  if (!M) return;
  const w = $('.mwork', M.el);
  w.classList.toggle('noside', !UI.side);
  const sb = $('[data-a=side]', M.el); if (sb) sb.classList.toggle('on', UI.side);
  M.el.classList.toggle('metaopen', !!M.metaOpen);
}

function update(m) {
  const el = M.el, d = m.d;
  const ti = $('#mTitle', el);
  if (document.activeElement !== ti && ti.value !== (d.title || '')) { ti.value = d.title || ''; autosize(ti); M.titleDirty = false; }
  const c = $('.mcrumb', el); if (c) c.textContent = 'Riunioni › ' + (d.title || 'Nuova riunione');
  const live = isLive(m);
  const st = $('#mState', el);
  st.className = 'mstate ' + (live ? 'live' : '');
  st.textContent = live ? 'In corso' : 'Terminata';
  $('#mEnd', el).hidden = !live || ro();
  $('#mGiro', el).hidden = !(d.giro && d.giro.open);
  const ed = M.editor;
  if (ed && !el.contains(document.activeElement) && d.md !== ed.md) { ed.setMd(d.md || ''); applyMarks(); }
  if (ed) ed.setReadonly(ro());
  // Intestazione: si ridisegna solo se cambia e non ci stai scrivendo.
  const meta = $('#mMeta', el);
  const msig = JSON.stringify([d.start, d.end, d.place, d.proj, d.people, contacts(), meetTagsOf(d), store.settings().tagColors, ro(), Math.floor(Date.now() / 60000)]);
  const ae = document.activeElement, busy = ae && meta.contains(ae) && (ae.id === 'mPlace' || ae.id === 'mProj' || (ae.id === 'mAddP' && ae.value));
  if (msig !== M.metaSig && !busy) { const refocus = ae && ae.id === 'mAddP'; meta.innerHTML = metaHTML(m); M.metaSig = msig; if (refocus) { const i = $('#mAddP', meta); if (i) i.focus(); } }
  $('#mSum', el).innerHTML = `${ic('cal', 'sm')}<span>${esc(relDay(startOf(m)))} ${hm(startOf(m))} · ${esc(d.place || 'luogo?')} · ${(d.people || []).filter(p => !p.absent).length} presenti</span>${ic('chev', 'sm')}`;
  const ab = $('#mAtts', el), ah = attsHTML(m);
  if (ab._h !== ah) { ab.innerHTML = ah; ab._h = ah; }
  renderPanels(m);
  layoutClasses();
}

// ---------- intestazione ----------
function whenHTML(m) {
  const s = startOf(m), e = m.d.end ? new Date(m.d.end) : null;
  const mins = Math.max(0, Math.round(((e || new Date()) - s) / 6e4));
  const dur = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
  return `<button class="mf mwhen" data-a="when" title="Data e ora compilate in automatico: tocca per cambiarle"><span class="k">Quando</span>
    <span class="v">${ic('cal', 'sm')}<b>${fday(s)} · ${hm(s)}${e ? '–' + hm(e) : ''}</b>${!e ? '<span class="mauto">AUTO</span>' : ''}<span class="dd">${!e ? (s > new Date() ? 'in programma' : 'in corso da ' + dur) : 'durata ' + dur}</span></span></button>`;
}
function metaHTML(m) {
  const d = m.d, off = ro() ? 'disabled' : '';
  const projs = store.all('project').sort(store.bySort);
  const known = new Set(Object.keys(contacts()));
  return `${whenHTML(m)}
    <label class="mf"><span class="k">Dove</span><span class="v">${ic('pin', 'sm')}<input id="mPlace" list="mPlaces" value="${esc(d.place || '')}" placeholder="Luogo" autocomplete="off" ${off}></span></label>
    <label class="mf"><span class="k">Progetto</span><span class="v">${ic('proj', 'sm')}<select id="mProj" ${off}><option value="">Nessun progetto</option>${projs.map(p => `<option value="${p.id}" ${p.id === d.proj ? 'selected' : ''}>${esc(p.d.title || 'Senza titolo')}</option>`).join('')}</select></span></label>
    <datalist id="mPlaces">${places().map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <div class="mpeople"><span class="lab">${ic('users', 'sm')}Partecipanti</span>
      ${(d.people || []).map((p, i) => { const em = p.n === ME ? 'tu' : mailOf(p.n); return `<span class="mpc ${p.absent ? 'absent' : ''}"><button class="mpn needs-net" data-a="absent" data-i="${i}" title="${esc(p.n === ME ? 'Tu' : [azOf(p.n), em || 'senza email'].filter(Boolean).join(' · '))}${p.n === ME ? '' : ' · tocca per i dettagli'}"><span class="mav" style="background:${colorOf(p.n)}">${esc(ini(p.n))}</span><span class="nm">${esc(p.n)}</span>${p.absent ? '<small>assente</small>' : ''}${p.n !== ME ? `<span class="mdot ${em ? '' : 'no'}"></span>` : ''}</button>${p.n !== ME ? `<button class="rx needs-net" data-a="rmp" data-i="${i}" aria-label="Togli ${esc(p.n)}">×</button>` : ''}</span>`; }).join('')}
      <span class="maddp needs-net"><button class="plusb" data-a="pnew" title="Nuova persona: nome, email, azienda" aria-label="Nuova persona" ${off}>${ic('plus', 'sm')}</button><input id="mAddP" placeholder="Aggiungi…" autocomplete="off" enterkeyhint="done" aria-label="Aggiungi partecipante: scrivi nome, azienda o email" ${off}></span>
    </div>
    ${meetTagsOf(d).length ? `<div class="mtags"><span class="lab">${ic('tag', 'sm')}Tag</span>${meetTagsOf(d).map(t => `<button class="chip tag" data-tagall="${esc(t)}" title="Vedi tutto ciò che ha #${esc(t)}: pagine, attività, progetti e riunioni"${tc(t)}>#${esc(t)}</button>`).join('')}</div>` : ''}`;
}

// ---------- pannelli Decisioni e Azioni ----------
function respHTML(x, m) {
  const known = new Set((m.d.people || []).map(p => p.n));
  return (x.resp || []).map((n, i) => `<span class="mchip rp ${known.has(n) ? '' : 'ext'}" title="${esc(n)}${known.has(n) ? '' : ' · non era alla riunione'}"><span class="mav sm" style="background:${colorOf(n)}">${esc(ini(n))}</span>${esc(short(n, known.has(n)))}<button class="rx needs-net" data-a="rmresp" data-i="${i}" aria-label="Togli ${esc(n)}">×</button></span>`).join('')
    + (ro() ? '' : `<label class="mchip addr ${(x.resp || []).length ? '' : 'none'}">${ic('users', 'sm')}<input data-addresp list="mRub" placeholder="${(x.resp || []).length ? '+' : 'Responsabile?'}" aria-label="Aggiungi responsabile" autocomplete="off" enterkeyhint="done"></label>`);
}
function decBody(m) {
  const ds = m.d.dec || [];
  return (ds.length ? ds.map((x, i) => `<div class="mdi" data-xid="${x.id}" data-kind="dec"><span class="n">${i + 1}.</span>
      <div class="tx" ${ro() ? '' : 'contenteditable="true"'} data-edit="dec">${esc(x.t)}</div>
      <span class="ops">${x.src ? `<button class="ib sm" data-a="goto" title="Vai alla riga negli appunti">${ic('undo', 'sm')}</button>` : ''}<button class="ib sm needs-net" data-a="del" title="Elimina">${ic('trash', 'sm')}</button></span>
      ${detHTML(x)}<div class="am">${respHTML(x, m)}</div></div>`).join('')
    : '<p class="mempty">Nessuna decisione. Metti il cursore su una riga degli appunti e premi «Decisione».</p>')
    + (ro() ? '' : `<div class="madd">${ic('plus', 'sm')}<input data-add="dec" placeholder="Scrivi una decisione…" autocomplete="off" enterkeyhint="done"></div>`);
}
function actBody(m) {
  const as = m.d.act || [];
  return (as.length ? as.map(x => {
    const done = actDone(x), t = taskOf(x);
    const late = x.due && !done && dayDiff(x.due) < 0;
    return `<div class="mai ${done ? 'done' : ''}" data-xid="${x.id}" data-kind="act">
      <button class="mck needs-net" data-a="done" aria-label="${done ? 'Segna da fare' : 'Segna fatta'}">${done ? ic('check') : ''}</button>
      <div class="tx" ${ro() ? '' : 'contenteditable="true"'} data-edit="act">${esc(x.t)}</div>
      <span class="ops">${x.src ? `<button class="ib sm" data-a="goto" title="Vai alla riga negli appunti">${ic('undo', 'sm')}</button>` : ''}<button class="ib sm needs-net" data-a="del" title="Elimina">${ic('trash', 'sm')}</button></span>
      ${detHTML(x)}<div class="am">${x.proj && projName(x.proj) ? `<button class="mchip" data-a="gproj" data-pid="${esc(x.proj)}" title="Apri il progetto">${ic('proj', 'sm')}${esc(projName(x.proj))}</button>` : ''}${respHTML(x, m)}
        <label class="mchip mst ${actState(x)}" title="Stato dell'azione (lo stesso del Kanban del progetto)"><span>${esc(AST.find(([k]) => k === actState(x))[1])}</span>${ic('chev', 'sm')}<select data-mst aria-label="Stato dell'azione" ${ro() ? 'disabled' : ''}>${AST.map(([k, l]) => `<option value="${k}" ${k === actState(x) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="mchip ${x.due ? (late ? 'late' : '') : 'none'}" title="Data obiettivo">${ic('target', 'sm')}${esc(dueLabel(x.due))}<input type="date" data-due value="${esc(x.due || '')}" aria-label="Data obiettivo" ${ro() ? 'disabled' : ''}></label>
        ${t ? `<button class="mchip intask" data-a="opentask" title="Apri in Attività">${ic('tasks', 'sm')}In Attività</button>` : `<button class="mchip totask needs-net" data-a="totask" title="Crea l'attività nella lista Riunioni">${ic('tasks', 'sm')}→ Attività</button>`}
      </div></div>`;
  }).join('') : '<p class="mempty">Nessuna azione. Scrivi per esempio «@Luca e @Sara preparano il preventivo entro 12/12» e premi «Azione»: responsabili e data obiettivo si compilano da soli.</p>')
    + (ro() ? '' : `<div class="madd">${ic('plus', 'sm')}<input data-add="act" placeholder="Scrivi un'azione…" autocomplete="off" enterkeyhint="done"></div>`);
}
function panHTML(kind, m, inSheet = false) {
  const isD = kind === 'dec', n = (m.d[kind] || []).length;
  const open = inSheet || UI[kind];
  return `<section class="mpan ${kind} ${open ? 'open' : ''}">
    ${inSheet ? '' : `<button class="mph" data-a="toggle" data-k="${kind}" aria-expanded="${open}">${ic('chev', 'sm chev')}${isD ? 'Decisioni' : 'Azioni'}<span class="num">${n}</span></button>`}
    <div class="mpb">${isD ? decBody(m) : actBody(m)}</div>
    ${isD || ro() ? '' : `<label class="mpfoot"><input type="checkbox" data-auto ${autoTask() ? 'checked' : ''}>Metti le azioni in Attività › Riunioni (anche quelle degli altri)</label>`}
  </section>`;
}
const rubHTML = m => `<datalist id="mRub">${[...new Set([...(m.d.people || []).map(p => p.n), ME, ...rubrica()])].map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
function renderPanels(m, force = false) {
  const el = M.el;
  const sig = JSON.stringify([m.d.dec, m.d.act, m.d.people, (m.d.act || []).map(a => { const t = taskOf(a); return t ? [t.id, t.completed] : 0; }), UI, ro(), autoTask(), Math.floor(Date.now() / 3600000)]);
  const pd = $('#mPD', el), pa = $('#mPA', el);
  if (pd) { pd.textContent = (m.d.dec || []).length; pa.textContent = (m.d.act || []).length; }
  const strip = $('#mStrip', el);
  strip.innerHTML = `<button class="ib" data-a="side" title="Apri Decisioni e azioni (Ctrl+.)">${ic('panelr')}</button>
    <button class="d" data-a="openpan" data-k="dec"><b>${(m.d.dec || []).length}</b>Decisioni</button><button class="a" data-a="openpan" data-k="act"><b>${(m.d.act || []).length}</b>Azioni</button>`;
  const side = $('#mSide', el);
  const typing = side.contains(document.activeElement) && document.activeElement.matches('input,[contenteditable=true]');
  if ((sig !== M.sideSig && !typing) || force) {
    M.sideSig = sig;
    const sc = [...$$('.mpb', side)].map(b => b.scrollTop);
    side.innerHTML = `<div class="mshead"><span>Decisioni e azioni</span><button class="ib" data-a="side" aria-label="Chiudi il pannello" title="Chiudi il pannello (Ctrl+.)">${ic('close')}</button></div>${panHTML('dec', m)}${panHTML('act', m)}${rubHTML(m)}`;
    $$('.mpb', side).forEach((b, i) => { b.scrollTop = sc[i] || 0; });
  }
  if (SH && SH.el && SH.el.isConnected) {
    const t2 = SH.el.contains(document.activeElement) && document.activeElement.matches('input,[contenteditable=true]');
    if (!t2 || force) sheetFill(m);
  }
}

// ---------- foglio dal basso (telefono) ----------
let SH = null;
function openSheet(kind) {
  const m = store.get(M.id);
  const el = sheet(`<div class="msheet"></div>`, { wide: true, label: 'Decisioni e azioni', onClose: () => { SH = null; } });
  el.classList.add('msheetw');
  SH = { el, kind };
  sheetFill(m);
  bindPanelEvents(el);
}
function sheetFill(m) {
  const box = $('.msheet', SH.el);
  box.innerHTML = `<div class="mstabs"><button class="t d ${SH.kind === 'dec' ? 'on' : ''}" data-a="sheettab" data-k="dec">Decisioni ${(m.d.dec || []).length}</button><button class="t a ${SH.kind === 'act' ? 'on' : ''}" data-a="sheettab" data-k="act">Azioni ${(m.d.act || []).length}</button><button class="ib" data-close aria-label="Chiudi">${ic('close')}</button></div>${panHTML(SH.kind, m, true)}${rubHTML(m)}`;
}
function closeSheet() { if (SH) { SH = null; closeOverlay(); } }
function bindPanelEvents(root) {
  root.addEventListener('click', e => onClick(e, true));
  root.addEventListener('change', e => onChange(e));
  root.addEventListener('input', e => onInput(e));
  root.addEventListener('keydown', e => onKeyDown(e));
}

// ---------- righe degli appunti ----------
const BLK = 'p,h1,h2,h3,h4,li,pre';
function ownText(b) {
  const c = b.cloneNode(true);
  $$('ul,ol,a.znk-task,img', c).forEach(x => x.remove());
  return c.textContent.replace(/​/g, '').replace(/\s+/g, ' ').trim();
}
const keyOf = t => norm(t).replace(/\s+/g, ' ').trim();
function blocksIn(root) { return $$(BLK, root).filter(b => !(b.tagName === 'P' && b.parentElement && b.parentElement.closest('li'))); }
function blockOf(node, root) {
  let n = node && node.nodeType === 3 ? node.parentNode : node;
  while (n && n !== root) { if (n.nodeType === 1 && n.matches(BLK) && !(n.tagName === 'P' && n.parentElement.closest('li'))) return n; n = n.parentNode; }
  return null;
}
function readSel() {
  if (!M || !M.editor) return M ? M.sel : { blocks: [], text: '' };
  const root = M.editor.el, s = getSelection();
  if (!s.rangeCount) return M.sel;
  const r = s.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return M.sel;
  let blocks;
  if (s.isCollapsed) { const b = blockOf(r.startContainer, root); blocks = b ? [b] : []; }
  else {
    blocks = blocksIn(root).filter(b => r.intersectsNode(b));
    // un blocco che contiene altri blocchi selezionati (voce con sotto-elenco) conta solo se ha testo suo selezionato
    if (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const pre = document.createRange(); pre.setStart(last, 0); try { pre.setEnd(r.endContainer, r.endOffset); } catch (e) { /* */ }
      if (!pre.toString().trim()) blocks.pop();
    }
  }
  blocks = blocks.filter(b => ownText(b));
  const text = blocks.length === 1 && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : '';
  M.sel = { blocks, text };
  return M.sel;
}
document.addEventListener('selectionchange', () => {
  if (!M || !M.editor || !app.desk) return;
  const root = M.editor.el;
  if (document.activeElement !== root) return;
  const { blocks } = readSel();
  const la = $('#mLact', M.el);
  if (!la) return;
  $$('.mcur', root).forEach(b => b.classList.remove('mcur'));
  if (!blocks.length || ro()) { la.classList.remove('on'); return; }
  blocks.forEach(b => b.classList.add('mcur'));
  const last = blocks[blocks.length - 1];
  const wrap = root.parentElement.getBoundingClientRect();
  la.style.top = Math.max(0, last.getBoundingClientRect().top - wrap.top) + 'px';
  $$('.n', la).forEach(n => { n.textContent = blocks.length > 1 ? '×' + blocks.length : ''; });
  la.classList.add('on');
});
/** Etichette Decisione / Azione sulle righe già copiate (confronto sul testo). */
function applyMarks() {
  if (!M || !M.editor) return;
  const m = store.get(M.id); if (!m || !m.d) return;
  const keys = l => (l || []).flatMap(x => [x.src, ...(x.srcs || [])]).filter(Boolean);
  const D = new Set(keys(m.d.dec)), A = new Set(keys(m.d.act));
  for (const b of blocksIn(M.editor.el)) {
    const k = keyOf(ownText(b));
    const v = (k && D.has(k) ? 'D' : '') + (k && A.has(k) ? 'A' : '');
    if (v) { if (b.dataset.mk !== v) b.dataset.mk = v; } else if (b.dataset.mk) delete b.dataset.mk;
  }
}
function gotoLine(src) {
  if (!M || !M.editor) return;
  const b = blocksIn(M.editor.el).find(x => keyOf(ownText(x)) === src);
  if (!b) { toast('La riga non c\'è più negli appunti.'); return; }
  if (SH) closeSheet();
  b.scrollIntoView({ block: 'center', behavior: 'smooth' });
  b.classList.remove('mflash'); void b.offsetWidth; b.classList.add('mflash');
}

function send(k) {
  if (!M || ro() || !store.canWrite()) return;
  if (M.editor && document.activeElement === M.editor.el) readSel();
  const { blocks, text } = M.sel;
  const rows = blocks.filter(b => b.isConnected).map(b => ({ b, t: ownText(b) })).filter(x => x.t);
  if (!rows.length) { toast('Metti il cursore su una riga degli appunti con del testo.'); return; }
  M.editor.flush();
  const id = M.id, m = store.get(id);
  const kind = k === 'D' ? 'dec' : 'act';
  const added = [];
  let made = 0;
  // Più righe selezionate (es. una riga e il suo elenco puntato) = UNA sola voce:
  // la prima riga è il testo, le altre diventano i dettagli (elenco), responsabili e data si cercano in tutte.
  const clean = t => t.replace(/^\[[ x]\]\s*/i, '');
  const first = rows.length === 1 && text ? text : clean(rows[0].t);
  const rest = rows.slice(1).map(r => clean(r.t)).filter(Boolean);
  const all = [first, ...rest].join(' ');
  const src = keyOf(rows[0].t), srcs = rows.slice(1).map(r => keyOf(r.t));
  const head = first.replace(/\s*:\s*$/, '');
  const det = rest.map(r => '- ' + r).join('\n');
  store.update(id, d => {
    d[kind] = d[kind] || [];
    if (k === 'D') {
      const p = parseDecision(head, m), pa = parseResp(all, m);
      const x = { id: nid(), t: p.t, resp: p.resp.length ? p.resp : pa, src, srcs, det };
      d.dec.push(x); added.push(x);
    } else {
      const p = parseAction(head, m);
      // 3.17.2: testo lungo → titolo breve (modificabile) e testo intero nei dettagli, così in Attività non compaiono tutte le righe.
      const short = shortTitle(p.t);
      const x = { id: nid(), t: short, resp: p.resp.length ? p.resp : parseResp(all, m), due: p.due || parseDue(rest.join(' ')), done: false, task: null, src, srcs, det: short !== p.t ? [p.t, det].filter(Boolean).join('\n') : det, st: 'todo' };
      if (autoTask() && mine(x)) { makeTask(m, x); made++; }
      d.act.push(x); added.push(x);
    }
  });
  undo = { kind, ids: added.map(x => x.id), tasks: added.map(x => x.task).filter(Boolean) };
  setTimeout(applyMarks, 30);
  const x = added[0];
  const who = x.resp.length ? x.resp.map(r => r === ME ? ME : r.split(' ')[0]).join(', ') : '';
  const due = x.due ? 'obiettivo ' + fdate(x.due) : '';
  const extra = [who, due].filter(Boolean).join(', ');
  toast(`${rows.length > 1 ? rows.length + ' righe copiate come una sola voce' : 'Copiata'} in ${k === 'D' ? 'Decisioni' : 'Azioni'}${extra ? ' · ' + extra : ''}${made ? ' e in Attività' : ''}`, 'Annulla', doUndo);
  const st = $(`#mStrip [data-k="${kind}"]`, M.el); if (st) { st.classList.remove('bump'); void st.offsetWidth; st.classList.add('bump'); }
  if (app.desk && UI.side && UI[kind]) setTimeout(() => { const b = $(`#mSide .mpan.${kind} .mpb`, M.el); if (b) b.scrollTop = b.scrollHeight; }, 60);
}
function doUndo() {
  if (!undo || !M) return;
  const u = undo; undo = null;
  store.update(M.id, d => { d[u.kind] = (d[u.kind] || []).filter(x => !u.ids.includes(x.id)); });
  u.tasks.forEach(t => store.trash(t).catch(() => {}));
  setTimeout(applyMarks, 30);
}

// ---------- eventi ----------
const xOf = el => { const r = el.closest('[data-xid]'); return r ? { kind: r.dataset.kind, xid: r.dataset.xid } : null; };
function editX(kind, xid, fn) {
  if (!store.canWrite() || !M) return;
  const m = store.get(M.id);
  store.update(M.id, d => { const x = (d[kind] || []).find(y => y.id === xid); if (x) fn(x, d, m); });
}
function onClick(e, fromSheet = false) {
  if (!M) return;
  // 3.17.0: «Data obiettivo» apre sempre il calendario (su PC il clic sul campo nascosto non lo apriva).
  const dl = e.target.closest('label.mchip');
  const di = dl && dl.querySelector('input[type=date][data-due]');
  if (di && !di.disabled) { try { di.showPicker(); } catch (err) { di.focus(); } return; }
  const b = e.target.closest('[data-a]');
  if (!b || (!fromSheet && b.closest('#mEd'))) return;
  const id = M.id, a = b.dataset.a, x = xOf(b), el = M.el;
  switch (a) {
    case 'back': history.state && history.state.znk ? history.back() : app.go({ meet: null }); break;
    case 'close': app.go({ meet: null }); break;
    case 'menu': meetMenu(id); break;
    case 'report': openReport(id); break;
    case 'giro': import('./giro.js').then(g => g.openGiro(id)); break;
    case 'gproj': closeSheet(); app.go({ view: 'projects', proj: b.dataset.pid }); break;
    case 'end': if (store.canWrite()) { store.update(id, d => { d.end = new Date().toISOString(); }); toast('Riunione terminata alle ' + hm(new Date()), 'Invia report', () => openReport(id)); } break;
    case 'when': editWhen(id); break;
    case 'metaopen': M.metaOpen = !M.metaOpen; layoutClasses(); break;
    case 'side': UI.side = !UI.side; if (UI.side && !UI.dec && !UI.act) UI.act = true; saveUI(); layoutClasses(); break;
    case 'openpan': UI.side = true; UI[b.dataset.k] = true; saveUI(); layoutClasses(); renderPanels(store.get(id), true); break;
    case 'toggle': UI[b.dataset.k] = !UI[b.dataset.k]; if (!UI.dec && !UI.act) { UI.side = false; UI[b.dataset.k] = true; } saveUI(); layoutClasses(); renderPanels(store.get(id), true); break;
    case 'focus': focusMode(); break;
    case 'send': send(b.dataset.k); break;
    case 'sheet': openSheet(b.dataset.k); break;
    case 'sheettab': SH.kind = b.dataset.k; sheetFill(store.get(id)); break;
    case 'absent': { const p = (store.get(id).d.people || [])[+b.dataset.i]; if (!p) break; if (p.n === ME) { if (store.canWrite()) store.update(id, d => { d.people[+b.dataset.i].absent = !p.absent; }); } else openPerson({ name: p.n, idx: +b.dataset.i }); break; }
    case 'pnew': { const i = $('#mAddP', el); openPerson({ name: i ? i.value.trim() : '' }); break; }
    case 'rmp': if (store.canWrite()) store.update(id, d => { d.people.splice(+b.dataset.i, 1); }); break;
    case 'goto': if (x) { const it = (store.get(id).d[x.kind] || []).find(y => y.id === x.xid); if (it && it.src) gotoLine(it.src); } break;
    case 'del': if (x) removeX(x.kind, x.xid); break;
    case 'rmresp': if (x) editX(x.kind, x.xid, (it, d, m) => { it.resp.splice(+b.dataset.i, 1); if (x.kind === 'act') syncTask(m, it); }); break;
    case 'done': if (x) toggleDone(x.xid); break;
    case 'totask': if (x) { editX('act', x.xid, (it, d, m) => { makeTask(m, it); }); toast('Attività creata nella lista «Riunioni»'); } break;
    case 'opentask': if (x) { const it = (store.get(id).d.act || []).find(y => y.id === x.xid); const t = it && taskOf(it); if (t) { closeSheet(); app.go({ view: 'tasks', list: t.parent_id, task: t.id }); } } break;
  }
}
function onChange(e) {
  if (!M) return;
  const t = e.target, id = M.id;
  if (!store.canWrite()) return;
  if (t.id === 'mProj') { store.update(id, d => { d.proj = t.value; }); return; }
  if (t.id === 'mPlace') { M.placeDirty = false; store.update(id, d => { d.place = t.value.trim(); }); return; }
  if (t.dataset.auto !== undefined) { setAuto(t.checked); return; }
  if (t.dataset.addresp !== undefined) { addResp(t); return; }
  const x = xOf(t);
  if (x && t.dataset.mst !== undefined) { setActState(id, x.xid, t.value).then(() => { const mm = store.get(id); if (mm && M) renderPanels(mm, true); }); return; }
  // 3.17.1: dopo la scelta la data compare subito al posto di «Data obiettivo?» (il campo a fuoco bloccava il ridisegno).
  if (x && t.dataset.due !== undefined) { editX('act', x.xid, (it, d, m) => { it.due = t.value || ''; syncTask(m, it); }); t.blur(); setTimeout(() => { const mm = M && store.get(M.id); if (mm) renderPanels(mm, true); }, 0); }
}
function onInput(e) {
  if (!M) return;
  const t = e.target;
  if (t.id === 'mAddP') { showSug(t); return; }
  if (t.id === 'mPlace') { M.placeDirty = true; if (store.canWrite()) savePlace(M.id, t.value.trim()); return; }
  if (t.dataset && t.dataset.edit) { const x = xOf(t); if (x && store.canWrite()) { M.pt = [M.id, x.kind, x.xid, t.textContent.trim()]; saveText(...M.pt); } return; }
  if (t.dataset && t.dataset.addresp !== undefined && (!e.inputType || e.inputType === 'insertReplacementText')) addResp(t);
}
function onKeyDown(e) {
  if (!M) return;
  const t = e.target;
  if (t.id === 'mAddP') { sugKey(e, t); return; }
  if (t.dataset && t.dataset.addresp !== undefined) {
    if (e.key === 'Enter') { e.preventDefault(); addResp(t); return; }
    if (e.key === 'Backspace' && !t.value) { const x = xOf(t); if (x) { editX(x.kind, x.xid, it => { (it.resp || []).pop(); }); refocusResp(x.xid); } return; }
  }
  if (t.dataset && t.dataset.edit && e.key === 'Enter') { e.preventDefault(); t.blur(); return; }
  if (t.dataset && t.dataset.add !== undefined && e.key === 'Enter') {
    e.preventDefault();
    const v = t.value.trim(); if (!v || !store.canWrite()) return;
    const kind = t.dataset.add, m = store.get(M.id);
    store.update(M.id, d => {
      d[kind] = d[kind] || [];
      if (kind === 'dec') { const p = parseDecision(v, m); d.dec.push({ id: nid(), t: p.t, resp: p.resp, src: null }); }
      else { const p = parseAction(v, m); const x = { id: nid(), t: p.t, resp: p.resp, due: p.due, done: false, task: null, src: null }; if (autoTask() && mine(x)) makeTask(m, x); d.act.push(x); }
    });
    t.value = '';
    const host = t.closest('.mpan');
    setTimeout(() => { const n = $(`.mpan.${kind} [data-add]`, SH && SH.el && SH.el.isConnected ? SH.el : M.el); if (n) n.focus(); }, 60);
  }
}
document.addEventListener('keydown', e => {
  if (!M || !M.el.isConnected || !app.desk) return;
  if ((e.ctrlKey || e.metaKey) && e.key === '.') { e.preventDefault(); UI.side = !UI.side; saveUI(); layoutClasses(); }
});

function pickPerson(n) {
  if (!M || !store.canWrite()) return;
  n = people.canon(n);
  hideSug();
  const inp = $('#mAddP', M.el); if (inp) inp.value = '';
  const m = store.get(M.id);
  if (!(m.d.people || []).some(p => p.n === n)) store.update(M.id, d => { d.people = [...(d.people || []), { n }]; });
  setTimeout(() => { const i = $('#mAddP', M.el); if (i) { i.value = ''; i.focus(); } }, 40);
  toast(`${n} aggiunto alla riunione${n !== ME && !okMail(mailOf(n)) ? ' · senza email' : ''}`);
}

// ---------- suggerimenti dalla rubrica mentre scrivi ----------
const SG = { list: [], i: 0, q: '' };
const words = v => norm(v).split(/[\s@.,;()\-]+/).filter(Boolean);
function sugMatches(q) {
  const k = norm(q).trim(); if (!k) return [];
  const m = store.get(M.id);
  const inMeet = new Set((m.d.people || []).map(p => p.n));
  const hit = n => [n, azOf(n), mailOf(n)].some(v => v && (norm(v).startsWith(k) || words(v).some(w => w.startsWith(k))));
  return rubrica().filter(n => !inMeet.has(n) && hit(n)).sort((a, b) => Number(!norm(b).startsWith(k)) - Number(!norm(a).startsWith(k)) || a.localeCompare(b, 'it')).slice(0, 8);
}
function hlt(v, q) {
  const k = norm(q).trim(); v = String(v || '');
  if (!k || !v) return esc(v);
  const lv = norm(v); let i = lv.startsWith(k) ? 0 : -1;
  if (i < 0) { const mm = lv.match(new RegExp('[\\s@.]' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); i = mm ? mm.index + 1 : lv.indexOf(k); }
  return i < 0 ? esc(v) : esc(v.slice(0, i)) + '<mark>' + esc(v.slice(i, i + k.length)) + '</mark>' + esc(v.slice(i + k.length));
}
function showSug(inp) {
  SG.q = inp.value; SG.list = sugMatches(SG.q); SG.i = SG.list.length ? 0 : -1;
  let box = document.getElementById('mSug');
  if (!SG.q.trim()) { hideSug(); return; }
  if (!box) {
    box = document.createElement('div'); box.id = 'mSug'; box.className = 'msug'; box.setAttribute('role', 'listbox');
    document.body.appendChild(box);
    box.addEventListener('pointerdown', e => e.preventDefault());
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.pick !== undefined) pickPerson(b.dataset.pick);
      else if (b.dataset.pnew !== undefined) { hideSug(); openPerson({ name: b.dataset.pnew }); }
    });
  }
  const r = inp.closest('.maddp').getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 16);
  box.style.width = w + 'px';
  box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  const below = window.innerHeight - r.bottom;
  if (below < 260 && r.top > below) { box.style.top = ''; box.style.bottom = (window.innerHeight - r.top + 4) + 'px'; } else { box.style.bottom = ''; box.style.top = (r.bottom + 4) + 'px'; }
  const q = SG.q.trim();
  const exact = rubrica().some(n => norm(n) === norm(q));
  box.innerHTML = SG.list.map((n, i) => `<button type="button" class="${i === SG.i ? 'on' : ''}" data-pick="${esc(n)}" role="option"><span class="mav" style="background:${colorOf(n)}">${esc(ini(n))}</span><b>${hlt(n, q)}</b><small>${[azOf(n) ? hlt(azOf(n), q) : '', mailOf(n) ? hlt(mailOf(n), q) : '<i>senza email</i>'].filter(Boolean).join(' · ')}</small></button>`).join('')
    + (SG.list.length ? '' : '<div class="none">Nessun altro in rubrica con queste lettere.</div>')
    + (exact ? '' : `<button type="button" class="pnewb ${SG.list.length ? '' : 'on'}" data-pnew="${esc(q)}"><span class="ico">${ic('plus', 'sm')}</span><b>Nuova persona «${esc(q)}»</b><small>Aggiungi email e azienda: resta in rubrica</small></button>`);
}
function hideSug() { const b = document.getElementById('mSug'); if (b) b.remove(); }
function sugKey(e, t) {
  const box = document.getElementById('mSug');
  const btns = box ? [...box.querySelectorAll('button')] : [];
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && btns.length) {
    e.preventDefault();
    let i = btns.findIndex(b => b.classList.contains('on'));
    i = (i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
    btns.forEach((b, j) => b.classList.toggle('on', j === i));
    btns[i].scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Escape' && box) { e.preventDefault(); e.stopPropagation(); hideSug(); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    const v = t.value.trim(); if (!v) return;
    const on = box && box.querySelector('button.on');
    if (on && on.dataset.pick !== undefined) return pickPerson(on.dataset.pick);
    if (on && on.dataset.pnew !== undefined) { hideSug(); return openPerson({ name: on.dataset.pnew }); }
    const ex = rubrica().find(n => norm(n) === norm(v));
    if (ex) return pickPerson(ex);
    if (norm(v) === 'io') return pickPerson(ME);
    hideSug(); openPerson({ name: v });
  }
}
document.addEventListener('focusout', e => { if (e.target && e.target.id === 'mAddP') setTimeout(hideSug, 150); });
window.addEventListener('resize', hideSug);
document.addEventListener('scroll', e => { if (document.getElementById('mSug') && !(e.target.closest && e.target.closest('#mSug'))) hideSug(); }, true);

// ---------- form persona (nuova o modifica) ----------
/** o: { name, idx (posizione tra i partecipanti della riunione aperta), from: 'meet'|'book' } */
function openPerson(o = {}) {
  if (ro()) return;
  const name = String(o.name || '').trim();
  const known = !!name && rubrica().includes(name);
  const isNew = !known;
  const fromBook = o.from === 'book';
  const m = M && store.get(M.id);
  const p = !fromBook && m && o.idx != null ? (m.d.people || [])[o.idx] : null;
  const cnt = known ? meetings().filter(x => involved(x).includes(name)).length : 0;
  const el = sheet(`<form class="mpform" autocomplete="off">
    <h3 class="mph3">${isNew ? ic('plus') : `<span class="mav" style="background:${colorOf(name)}">${esc(ini(name))}</span>`}<span>${isNew ? 'Nuova persona' : esc(name)}</span></h3>
    <label class="flab" for="pfN">Nome e cognome *</label><input class="field-in" id="pfN" value="${esc(name)}" placeholder="es. Marta Bianchi" required>
    <label class="flab" for="pfE">Email</label><input class="field-in" id="pfE" type="email" inputmode="email" value="${esc(isNew ? '' : mailOf(name))}" placeholder="facoltativa, serve per il report">
    <div class="muted mfhint">Senza email la persona non riceve il report.</div>
    <label class="flab" for="pfA">Azienda</label><input class="field-in" id="pfA" value="${esc(isNew ? '' : azOf(name))}" placeholder="facoltativa: scrivi le prime lettere">
    ${p ? `<label class="check-line mfchk"><input type="checkbox" id="pfAbs" ${p.absent ? 'checked' : ''}> Assente a questa riunione</label>` : ''}
    <p class="muted mfhint">${isNew ? 'Resta salvata (cifrata) in rubrica: la prossima volta basta scrivere le prime lettere del nome, dell’azienda o dell’email.' : `In rubrica · compare in ${cnt} ${cnt === 1 ? 'riunione' : 'riunioni'}. Le modifiche valgono per tutte.`}</p>
    <div class="row-end mfrow">${p ? `<button type="button" class="btn ghost small mdanger" data-rm>${ic('trash', 'sm')}Togli dalla riunione</button>` : ''}${fromBook && !isNew ? `<button type="button" class="btn ghost small mdanger" data-del>${ic('trash', 'sm')}Elimina dalla rubrica</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn ghost" data-close>Annulla</button><button type="submit" class="btn primary needs-net">${isNew ? (fromBook || !M ? 'Salva in rubrica' : 'Aggiungi alla riunione') : 'Salva'}</button></div>
  </form>`, { label: isNew ? 'Nuova persona' : 'Persona', onClose: () => { if (fromBook) setTimeout(openBook, 0); } });
  const N = $('#pfN', el), E = $('#pfE', el), A = $('#pfA', el);
  companyInput(A);
  setTimeout(() => (name ? E : N).focus(), 60);
  const back = () => { if (fromBook) return; closeOverlay(); };
  $('form', el).addEventListener('submit', ev => {
    ev.preventDefault();
    const n = N.value.trim();
    if (!n) { N.classList.add('bad'); N.focus(); return; }
    const em = E.value.trim();
    if (em && !okMail(em)) { E.classList.add('bad'); E.focus(); toast('Indirizzo email non valido.'); return; }
    if (!store.canWrite()) return;
    const dup = rubrica().find(x => norm(x) === norm(n) && x !== (known ? name : null));
    let nn;
    if (dup && isNew) { nn = setPerson(dup, dup, em || mailOf(dup), A.value.trim() || azOf(dup)); }
    else nn = setPerson(known ? name : null, n, em, A.value.trim());
    const abs = $('#pfAbs', el);
    if (M && !fromBook) {
      store.update(M.id, d => {
        d.people = d.people || [];
        if (!d.people.some(x => x.n === nn)) d.people.push({ n: nn });
        if (abs) { const q = d.people.find(x => x.n === nn); if (q) q.absent = abs.checked; }
      });
    }
    closeOverlay();
    toast(dup && isNew ? `${dup} era già in rubrica: dati aggiornati` : isNew ? (fromBook || !M ? `${nn} salvato in rubrica` : `${nn} aggiunto alla riunione e alla rubrica`) : `${nn} aggiornato`);
    if (M && !fromBook) setTimeout(() => { const i = $('#mAddP', M.el); if (i) { i.value = ''; i.focus(); } }, 60);
  });
  el.addEventListener('click', ev => {
    if (ev.target.closest('[data-rm]') && p && store.canWrite()) {
      store.update(M.id, d => { d.people = (d.people || []).filter(x => x.n !== p.n); });
      closeOverlay(); toast(`${p.n} tolto dalla riunione (resta in rubrica)`);
    }
    if (ev.target.closest('[data-del]')) {
      delPerson(name); closeOverlay();
      toast(`${name} eliminato dalla rubrica (le riunioni passate restano com'erano)`);
    }
  });
  void back;
}

// ---------- rubrica completa ----------
let BQ = '';
function openBook() {
  const el = sheet(`<div class="mbook"><div class="mbhead"><h3>${ic('users')}<span>Persone in rubrica</span></h3>
      <label class="searchbox mbfind">${ic('search', 'sm')}<input id="mbQ" type="search" placeholder="Cerca per nome, azienda o email" value="${esc(BQ)}" autocomplete="off"></label>
      <button class="btn primary small needs-net" data-bnew>${ic('plus', 'sm')}Nuova persona</button></div>
    <div class="mbtab scroll"></div>
    <div class="row-end"><span class="muted mbnote">Le persone entrano in rubrica quando le aggiungi a una riunione o come responsabili. Tocca una riga per modificarla.</span><button class="btn ghost" data-close>Chiudi</button></div></div>`, { wide: true, label: 'Rubrica' });
  el.classList.add('mbookw');
  const fill = () => {
    const k = norm(BQ).trim();
    const all = rubrica();
    const rows = all.filter(n => !k || norm([n, azOf(n), mailOf(n)].join(' ')).includes(k));
    const cnt = n => meetings().filter(x => involved(x).includes(n)).length;
    $('h3 span', el).textContent = `Persone in rubrica · ${all.length}`;
    $('.mbtab', el).innerHTML = `<table><tr><th>Nome</th><th>Azienda</th><th class="mbe">Email</th><th class="mbe">Riunioni</th></tr>${rows.map(n => `<tr data-pe="${esc(n)}"><td class="nm"><div class="nmw"><span class="mav" style="background:${colorOf(n)}">${esc(ini(n))}</span><span>${hlt(n, BQ)}<small class="mbsm">${mailOf(n) ? hlt(mailOf(n), BQ) : 'senza email'}</small></span></div></td><td>${azOf(n) ? hlt(azOf(n), BQ) : '<span class="muted">—</span>'}</td><td class="mbe">${mailOf(n) ? hlt(mailOf(n), BQ) : '<span class="muted">senza email</span>'}</td><td class="mbe muted">${cnt(n)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nessuno trovato.</td></tr>'}</table>`;
  };
  fill();
  $('#mbQ', el).addEventListener('input', debounce(e => { BQ = e.target.value; fill(); }, 120));
  el.addEventListener('click', e => {
    const r = e.target.closest('[data-pe]');
    if (r) { openPerson({ name: r.dataset.pe, from: 'book' }); return; }
    if (e.target.closest('[data-bnew]')) openPerson({ name: '', from: 'book' });
  });
}
function addResp(t) {
  const v = t.value.trim();
  if (!v || !M) return;
  const x = xOf(t); if (!x) return;
  const m = store.get(M.id);
  const f = findPerson(v, m);
  const n = v.toLowerCase() === 'io' ? ME : people.canon(f && norm(f) === norm(v) ? f : v);
  t.value = '';
  // 3.17.0: un nome che non è in rubrica apre il pop-up (email, azienda), come per i partecipanti.
  if (n !== ME && !rubrica().includes(n) && !(m.d.people || []).some(p => p.n === n)) {
    personDialog({ name: n }).then(nn => { if (nn && M) addRespName(x, nn, store.get(M.id)); else refocusResp(x.xid); });
    return;
  }
  addRespName(x, n, m);
}
function addRespName(x, n, m) {
  let made = false;
  editX(x.kind, x.xid, (it, d, mm) => {
    it.resp = it.resp || [];
    if (!it.resp.includes(n)) it.resp.push(n);
    if (x.kind === 'act' && autoTask() && !taskOf(it)) { makeTask(mm, it); made = true; }
    else if (x.kind === 'act') syncTask(mm, it);
  });
  if (made) toast('Messa anche in Attività › Riunioni');
  else if (n !== ME && !(m.d.people || []).some(p => p.n === n)) toast(`${n} aggiunto come responsabile (non era alla riunione)`);
  refocusResp(x.xid);
}
/** Il pannello non si ridisegna mentre scrivi in un campo: dopo aver aggiunto o tolto un responsabile lo ridisegna subito e rimette il cursore nel campo. */
function refocusResp(xid) {
  setTimeout(() => {
    if (!M) return;
    const m = store.get(M.id); if (m) renderPanels(m, true);
    const root = SH && SH.el && SH.el.isConnected ? SH.el : M.el; const i = $(`[data-xid="${xid}"] [data-addresp]`, root); if (i) i.focus();
  }, 30);
}
function setAuto(on) {
  store.update('settings', d => { d.meetAutoTask = on; });
  if (!on || !M) return;
  let n = 0;
  store.update(M.id, d => { const m = store.get(M.id); for (const a of d.act || []) if (mine(a) && !taskOf(a) && !actDone(a)) { makeTask(m, a); n++; } });
  if (n) toast(`${n} ${n === 1 ? 'azione messa' : 'azioni messe'} in Attività`);
}
function toggleDone(xid) {
  const m = store.get(M.id);
  const a = (m.d.act || []).find(y => y.id === xid);
  if (!a || !store.canWrite()) return;
  const t = taskOf(a);
  if (t) { toggleTask(t.id).then(() => renderPanels(store.get(M.id), true)); return; }
  editX('act', xid, it => { it.done = !it.done; it.st = it.done ? 'done' : 'todo'; });
}
async function removeX(kind, xid) {
  const m = store.get(M.id);
  const it = (m.d[kind] || []).find(y => y.id === xid);
  if (!it || !store.canWrite()) return;
  const t = kind === 'act' ? taskOf(it) : null;
  if (t && !await confirmDialog('Eliminare l\'azione?', 'L\'azione è anche in Attività: l\'attività collegata resta, puoi eliminarla da lì.', { ok: 'Elimina l\'azione', danger: true })) return;
  const idx = (m.d[kind] || []).findIndex(y => y.id === xid);
  store.update(M.id, d => { d[kind] = (d[kind] || []).filter(y => y.id !== xid); });
  setTimeout(applyMarks, 30);
  toast(kind === 'dec' ? 'Decisione eliminata' : 'Azione eliminata', 'Annulla', () => store.update(M.id, d => { d[kind] = d[kind] || []; d[kind].splice(idx, 0, it); }));
}
function focusMode() {
  let f = {};
  try { f = JSON.parse(localStorage.getItem('znk-fold') || '{}') || {}; } catch (e) { /* */ }
  const on = !(f.list && !UI.side);
  f.list = on; UI.side = !on;
  try { localStorage.setItem('znk-fold', JSON.stringify(f)); } catch (e) { /* */ }
  saveUI();
  app.render();
  layoutClasses();
  if (on) toast('Solo appunti: elenco e pannelli nascosti. Ripremi il pulsante per riaprirli.');
}

function editWhen(id) {
  if (ro()) return;
  const m = store.get(id);
  const loc = iso => { if (!iso) return ''; const d = new Date(iso); return `${isoDay(d)}T${hm(d)}`; };
  const el = sheet(`<h3>Data e ora</h3>
    <label class="flab">Inizio</label><input class="field-in" type="datetime-local" id="wS" value="${loc(m.d.start)}">
    <label class="flab">Fine</label><input class="field-in" type="datetime-local" id="wE" value="${loc(m.d.end)}">
    <p class="muted" style="font-size:13px">Lascia vuota la fine se la riunione è ancora in corso.</p>
    <div class="row-end"><button class="btn ghost" data-close>Annulla</button><button class="btn primary" data-ok>Salva</button></div>`, { label: 'Data e ora' });
  $('[data-ok]', el).onclick = () => {
    const s = $('#wS', el).value, e = $('#wE', el).value;
    if (!s) { toast('Serve l\'ora di inizio.'); return; }
    const S0 = new Date(s), E0 = e ? new Date(e) : null;
    if (E0 && E0 < S0) { toast('La fine è prima dell\'inizio.'); return; }
    store.update(id, d => { d.start = S0.toISOString(); d.end = E0 ? E0.toISOString() : null; });
    closeOverlay();
  };
}

async function meetMenu(id) {
  const m = store.get(id);
  if (!m) return;
  const a = await choose(title(m), [
    { label: 'Invia report a tutti (email)', icon: 'mail', value: 'report' },
    { label: 'Copia il verbale in Markdown', icon: 'copy', value: 'md' },
    { label: 'Manda tutte le azioni in Attività', icon: 'tasks', value: 'alltask' },
    { label: 'Prossima riunione', icon: 'fwd', value: 'next', hint: 'Stessi partecipanti e azioni ancora aperte' },
    { sep: true },
    { label: 'Elimina riunione', icon: 'trash', value: 'del', danger: true },
  ]);
  if (!a) return;
  if (a === 'report') return openReport(id);
  if (a === 'md') { try { await navigator.clipboard.writeText(toMarkdown(m)); toast('Verbale copiato in Markdown'); } catch (e) { toast('Copia non riuscita.'); } return; }
  if (!store.canWrite()) return;
  if (a === 'alltask') {
    let n = 0;
    store.update(id, d => { for (const x of d.act || []) if (!taskOf(x) && !actDone(x)) { makeTask(m, x); n++; } });
    toast(n ? `${n} ${n === 1 ? 'azione messa' : 'azioni messe'} in Attività › Riunioni` : 'Sono già tutte in Attività');
  }
  if (a === 'next') {
    const open = (m.d.act || []).filter(x => !actDone(x));
    const md = open.length ? '## Azioni aperte dalla volta scorsa\n\n' + open.map(x => `- ${x.t}${(x.resp || []).length ? ' (' + x.resp.join(', ') + ')' : ''}`).join('\n') + '\n\n## Appunti\n\n' : '';
    newMeeting({ title: m.d.title || '', place: m.d.place || '', proj: m.d.proj || '', people: (m.d.people || []).map(p => ({ n: p.n })), md, act: open.map(x => ({ ...x, id: nid(), resp: [...(x.resp || [])], src: null })) });
    toast(`Nuova riunione con ${(m.d.people || []).length} partecipanti e ${open.length} azioni aperte`);
  }
  if (a === 'del') {
    if (!await confirmDialog('Eliminare la riunione?', `«${esc(title(m))}» va nel cestino del Diario per 30 giorni. Le attività già create restano.`, { ok: 'Elimina', danger: true })) return;
    await store.trash(id);
    app.go({ meet: null });
    toast('Riunione nel cestino', 'Annulla', () => store.restore(id));
  }
}

function toMarkdown(m) {
  const d = m.d, s = startOf(m), e = d.end ? new Date(d.end) : null;
  const proj = d.proj && store.get(d.proj);
  const L = [`# ${title(m)}`, '', `**Quando:** ${fday(s)}, ${hm(s)}${e ? '–' + hm(e) : ''}  `, `**Dove:** ${d.place || '—'}  `];
  if (proj && proj.d) L.push(`**Progetto:** ${proj.d.title}  `);
  L.push(`**Presenti:** ${(d.people || []).filter(p => !p.absent).map(p => p.n).join(', ')}  `);
  if ((d.people || []).some(p => p.absent)) L.push(`**Assenti:** ${d.people.filter(p => p.absent).map(p => p.n).join(', ')}  `);
  L.push('', '## Decisioni', '');
  (d.dec || []).forEach((x, i) => { L.push(`${i + 1}. ${x.t}${(x.resp || []).length ? ' — ' + x.resp.join(', ') : ''}`); if (x.det) L.push(x.det.split('\n').map(l => '   ' + l).join('\n')); });
  if (!(d.dec || []).length) L.push('—');
  L.push('', '## Azioni', '', '| Azione | Responsabili | Data obiettivo | Stato |', '|---|---|---|---|');
  (d.act || []).forEach(x => L.push(`| ${((x.proj && projName(x.proj) ? projName(x.proj) + ': ' : '') + x.t + (x.det ? ': ' + x.det.replace(/^- /gm, '').split('\n').join('; ') : '')).replace(/\|/g, '/')} | ${(x.resp || []).join(', ') || '—'} | ${x.due ? fdate(x.due) : '—'} | ${actDone(x) ? 'fatta' : 'aperta'} |`));
  L.push('', '## Appunti', '', d.md || '');
  return L.join('\n');
}

// ---------- report via email ----------
const RP = { to: null, notes: true, copy: true, off: new Set() };
function subjectOf(m) { const s = startOf(m); return `Riunione «${title(m)}» del ${s.getDate()} ${MML[s.getMonth()]}: riepilogo e azioni`; }
const st = (o) => Object.entries(o).map(([k, v]) => `${k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}:${v}`).join(';');
/** Appunti per l'email: Markdown → HTML con stili in linea (paragrafi, elenchi, titoli, tabelle), senza disegni né immagini. */
function notesMailHTML(md) {
  const src = String(md || '').replace(/!\[[^\]]*\]\(znk:drawing\/[^)]*\)/g, '_[disegno]_').replace(/!\[[^\]]*\]\([^)]*\)/g, '_[immagine]_');
  if (!src.trim()) return '';
  const tpl = document.createElement('template');
  tpl.innerHTML = mdToHtml(src);
  const root = tpl.content;
  root.querySelectorAll('img').forEach(x => x.replaceWith(document.createTextNode('[immagine]')));
  root.querySelectorAll('a').forEach(x => { const h = x.getAttribute('href') || ''; if (!/^(https?:|mailto:)/i.test(h)) x.replaceWith(document.createTextNode(x.textContent)); else x.setAttribute('style', 'color:#1A5FB4'); });
  root.querySelectorAll('li.task-item').forEach(li => li.insertBefore(document.createTextNode(li.classList.contains('done') ? '☑ ' : '☐ '), li.firstChild));
  const S2 = {
    P: 'margin:0 0 8px', UL: 'margin:0 0 8px;padding-left:22px', OL: 'margin:0 0 8px;padding-left:22px', LI: 'margin:2px 0',
    H1: 'font-size:17px;margin:14px 0 6px', H2: 'font-size:16px;margin:14px 0 6px', H3: 'font-size:15px;margin:12px 0 4px', H4: 'font-size:14px;margin:10px 0 4px',
    BLOCKQUOTE: 'margin:0 0 8px;padding:2px 0 2px 12px;border-left:3px solid #D5D5D8;color:#4A4B50', PRE: 'margin:0 0 8px;padding:8px 10px;background:#F4F4F5;border-radius:6px;white-space:pre-wrap;font-size:13px',
    CODE: 'font-family:Consolas,Menlo,monospace;font-size:13px;background:#F4F4F5;padding:0 3px;border-radius:3px', TABLE: 'border-collapse:collapse;margin:0 0 8px;font-size:13.5px',
    TH: 'border:1px solid #E2E2E4;padding:4px 8px;text-align:left;background:#F7F7F8', TD: 'border:1px solid #E2E2E4;padding:4px 8px;vertical-align:top', HR: 'border:0;border-top:1px solid #E2E2E4;margin:12px 0',
  };
  // Evidenziatore e colori del testo: nell'email diventano stili in linea (colori per sfondo bianco).
  root.querySelectorAll('mark').forEach(x => x.setAttribute('style', `background:${MAIL_HL[(x.className.match(/hl-([a-z])/) || [])[1]] || MAIL_HL.y};color:inherit;padding:0 2px`));
  root.querySelectorAll('span').forEach(x => { const c = MAIL_TC[(x.className.match(/tc-([a-z])/) || [])[1]]; if (c) x.setAttribute('style', `color:${c}`); });
  root.querySelectorAll('*').forEach(x => { x.removeAttribute('class'); x.removeAttribute('data-znk'); if (S2[x.tagName]) x.setAttribute('style', S2[x.tagName]); });
  root.querySelectorAll('li > p').forEach(x => x.setAttribute('style', 'margin:0'));
  const box = document.createElement('div'); box.appendChild(root);
  return box.innerHTML;
}
/** Email (HTML con stili in linea, letto da qualsiasi programma di posta).
 *  Le azioni e le decisioni del destinatario sono evidenziate nelle tabelle (niente elenco ripetuto in cima). */
function mailHTML(m, n) {
  const d = m.d, s = startOf(m), e = d.end ? new Date(d.end) : null;
  const myA = (d.act || []).filter(a => (a.resp || []).includes(n));
  const myD = (d.dec || []).filter(x => (x.resp || []).includes(n));
  const isP = (d.people || []).some(p => p.n === n);
  const first = n === ME ? '' : n.split(' ')[0];
  const proj = d.proj && store.get(d.proj);
  const T = { fontFamily: '-apple-system,Segoe UI,Roboto,Arial,sans-serif', fontSize: '14px', lineHeight: '1.5', color: '#1B1C1F' };
  const H = 'font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#6B6C71;margin:20px 0 6px;font-weight:700';
  const th = 'text-align:left;font-size:12px;color:#6B6C71;font-weight:600;padding:6px;border-bottom:1px solid #E2E2E4';
  const td = me => `padding:6px;border-bottom:1px solid #EDEDEF;vertical-align:top;${me ? 'background:#FFF1A8;font-weight:600' : ''}`;
  const td0 = me => `${td(me)};${me ? 'border-left:5px solid #F2B700' : 'border-left:5px solid transparent'}`;
  const tuo = me => me ? ` <span style="display:inline-block;font-size:11px;font-weight:700;color:#5C4A00;background:#FFD500;border-radius:8px;padding:0 6px;margin-left:4px">${n === ME ? 'MIA' : 'TUA'}</span>` : '';
  const det = x => x.det ? `<div style="font-weight:400;font-size:13px;color:#4A4B50;margin-top:2px">${esc(x.det).replace(/^- /gm, '• ').replace(/\n/g, '<br>')}</div>` : '';
  const kv = (k, v) => `<tr><td style="padding:3px 12px 3px 0;color:#6B6C71;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:3px 0">${v}</td></tr>`;
  const notes = RP.notes ? notesMailHTML(d.md) : '';
  const nA = myA.length, nD = myD.length, tot = nA + nD, my = n === ME;
  const what = [nA ? (nA === 1 ? (my ? 'la mia azione' : 'la tua azione') : `${my ? 'le mie' : 'le tue'} ${nA} azioni`) : '', nD ? (nD === 1 ? (nA ? 'la decisione' : (my ? 'la decisione di cui sono responsabile' : 'la decisione di cui sei responsabile')) : `${nA ? 'le' : (my ? 'le mie' : 'le tue')} ${nD} decisioni`) : ''].filter(Boolean).join(' e ');
  const hint = tot ? `<p style="margin:0 0 10px">${cap(what)} ${tot === 1 ? 'è evidenziata' : 'sono evidenziate'} <span style="background:#FFF1A8;border-left:4px solid #F2B700;padding:0 6px;font-weight:600">in giallo</span> nelle tabelle in fondo, dopo gli appunti.</p>` : '';
  return `<div style="${st(T)}">
  <p style="margin:0 0 10px">${n === ME ? 'Copia del report inviato ai partecipanti e ai responsabili.' : `Ciao ${esc(first)},`}</p>
  ${n === ME ? '' : `<p style="margin:0 0 10px">${isP ? 'grazie per la partecipazione. Ecco' : 'ti scrivo perché nella riunione qui sotto ti sono state assegnate delle attività. Ecco'} il riepilogo di «${esc(title(m))}».</p>`}
  ${hint}
  <div style="${H}">Dettagli</div>
  <table style="border-collapse:collapse;font-size:14px;color:#1B1C1F">${kv('Quando', `${esc(fday(s))}, ${hm(s)}${e ? '–' + hm(e) : ''}`)}${kv('Dove', esc(d.place || '—'))}${proj && proj.d ? kv('Progetto', esc(proj.d.title || '')) : ''}
    ${kv('Presenti', esc((d.people || []).filter(p => !p.absent).map(p => p.n === ME ? orgName() : p.n).join(', ')))}${(d.people || []).some(p => p.absent) ? kv('Assenti', esc(d.people.filter(p => p.absent).map(p => p.n).join(', '))) : ''}</table>
  ${notes ? `<div style="${H}">Appunti</div><div style="font-size:13.5px">${notes}</div>` : ''}
  <div style="${H}">Decisioni</div>
  ${(d.dec || []).length ? `<table style="border-collapse:collapse;width:100%;font-size:14px;color:#1B1C1F"><tr><th style="${th};border-left:5px solid transparent">#</th><th style="${th}">Decisione</th><th style="${th}">Responsabili</th></tr>${d.dec.map((x, i) => { const me = (x.resp || []).includes(n); return `<tr><td style="${td0(me)}">${i + 1}</td><td style="${td(me)}">${esc(x.t)}${tuo(me)}${det(x)}</td><td style="${td(me)}">${esc(names(x.resp))}</td></tr>`; }).join('')}</table>` : '<p style="margin:0;color:#7A7B80">Nessuna decisione.</p>'}
  <div style="${H}">Azioni</div>
  ${(d.act || []).length ? `<table style="border-collapse:collapse;width:100%;font-size:14px;color:#1B1C1F"><tr><th style="${th};border-left:5px solid transparent">Azione</th><th style="${th}">Responsabili</th><th style="${th}">Data obiettivo</th></tr>${d.act.map(a => { const me = (a.resp || []).includes(n); return `<tr><td style="${td0(me)}">${a.proj && projName(a.proj) ? `<b>${esc(projName(a.proj))}:</b> ` : ''}${esc(a.t)}${actDone(a) ? ' <i>(fatta)</i>' : ''}${tuo(me)}${det(a)}</td><td style="${td(me)}">${esc(names(a.resp))}</td><td style="${td(me)};white-space:nowrap">${esc(fdate(a.due))}</td></tr>`; }).join('')}</table>` : '<p style="margin:0;color:#7A7B80">Nessuna azione.</p>'}
  <p style="margin:24px 0 0;padding-top:10px;border-top:1px solid #EDEDEF;font-size:12px;color:#8A8B90">Per correzioni rispondi a questa email: arriva a chi ha organizzato la riunione.<br>Inviato con ZNoteKeeper.</p>
</div>`;
}
const orgName = () => (S.me && S.me.user && S.me.user.name) || ME;
const names = r => (r || []).map(x => x === ME ? orgName() : x).join(', ') || '—';

function openReport(id) {
  const m = store.get(id);
  if (!m) return;
  flush();
  RP.to = null; RP.off = new Set();
  const el = sheet('<div class="mrep"></div>', { wide: true, label: 'Invia report' });
  el.classList.add('mrepw');
  const draw = () => {
    const mm = store.get(id);
    const ppl = involved(mm).filter(n => n !== ME);
    if (!RP.to || !ppl.includes(RP.to)) RP.to = ppl[0] || ME;
    const sendable = ppl.filter(n => okMail(mailOf(n)) && !RP.off.has(n));
    const missing = ppl.filter(n => !okMail(mailOf(n)));
    const cnt = n => (mm.d.act || []).filter(a => (a.resp || []).includes(n)).length;
    const isP = n => (mm.d.people || []).some(p => p.n === n);
    const to = RP.to;
    $('.mrep', el).innerHTML = `<h3>Invia report della riunione</h3>
      <div class="mrgrid">
        <div class="mrlist">
          <div class="mrh">Destinatari · ${sendable.length} di ${ppl.length}</div>
          ${ppl.length ? ppl.map(n => { const em = mailOf(n), ok = okMail(em); return `<div class="mrp ${n === to ? 'on' : ''} ${ok ? '' : 'nom'}" data-rto="${esc(n)}">
            <input type="checkbox" data-roff="${esc(n)}" ${ok && !RP.off.has(n) ? 'checked' : ''} ${ok ? '' : 'disabled'} aria-label="Invia a ${esc(n)}">
            <span class="mav" style="background:${colorOf(n)}">${esc(ini(n))}</span>
            <span class="rn"><b>${esc(n)}</b><small>${isP(n) ? 'partecipante' : 'esterno'}${cnt(n) ? ` · ${cnt(n)} ${cnt(n) > 1 ? 'azioni' : 'azione'}` : ''}</small>
              <input class="rmail" type="email" data-email="${esc(n)}" value="${esc(em)}" placeholder="email (facoltativa)" autocomplete="off"></span></div>`; }).join('') : '<p class="muted">Aggiungi partecipanti o responsabili per mandare il report.</p>'}
          ${missing.length ? `<p class="mwarn">${ic('mail', 'sm')}<span>${missing.map(esc).join(', ')} ${missing.length > 1 ? 'non hanno' : 'non ha'} l'email: non ${missing.length > 1 ? 'riceveranno' : 'riceverà'} il report. Puoi scriverla qui: resta salvata (cifrata) nella rubrica.</span></p>` : ''}
          <label class="mropt"><input type="checkbox" data-ropt="notes" ${RP.notes ? 'checked' : ''}>Includi gli appunti</label>
          <label class="mropt"><input type="checkbox" data-ropt="copy" ${RP.copy ? 'checked' : ''}>Mandane una copia anche a me</label>
          <p class="muted mrnote">L'email esce in chiaro dal sito solo nel momento dell'invio; nel database tutto resta cifrato. Le risposte arrivano alla tua email.</p>
        </div>
        <div class="mrprev">
          <div class="mrph"><div><span>A</span>${okMail(mailOf(to)) ? `${esc(to)} &lt;${esc(mailOf(to))}&gt;` : `<em>${esc(to)}: email mancante</em>`}</div>
            <div><span>Oggetto</span><b>${esc(subjectOf(mm))}</b></div></div>
          <div class="mrbody">${mailHTML(mm, to)}</div>
        </div>
      </div>
      <div class="row-end"><button class="btn ghost" data-close>Annulla</button>
        <button class="btn primary needs-net" data-a="rsend" ${sendable.length ? '' : 'disabled'}>${ic('mail', 'sm')}Invia a ${sendable.length} ${sendable.length === 1 ? 'persona' : 'persone'}</button></div>`;
  };
  draw();
  el.addEventListener('click', async e => {
    const r = e.target.closest('[data-rto]');
    if (r && !e.target.closest('input')) { RP.to = r.dataset.rto; draw(); return; }
    const b = e.target.closest('[data-a=rsend]');
    if (!b || b.disabled) return;
    b.disabled = true;
    const mm = store.get(id);
    const ppl = involved(mm).filter(n => n !== ME && okMail(mailOf(n)) && !RP.off.has(n));
    try {
      const subject = subjectOf(mm);
      const r2 = await api('POST', 'meet/report', { subject, msgs: ppl.map(n => ({ to: mailOf(n), name: n, html: mailHTML(mm, n) })), copy: RP.copy ? mailHTML(mm, ME) : '' });
      store.update(id, d => { d.sent = new Date().toISOString(); });
      closeOverlay();
      toast(`Report inviato a ${r2.sent} ${r2.sent === 1 ? 'persona' : 'persone'}${r2.copy ? ' e una copia a te' : ''}`);
    } catch (err) { b.disabled = false; toast(err.message || 'Invio non riuscito.'); }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.email !== undefined) {
      const v = t.value.trim();
      if (v && !okMail(v)) { t.classList.add('bad'); toast('Indirizzo email non valido.'); return; }
      setMail(t.dataset.email, v); RP.to = t.dataset.email; setTimeout(draw, 50); return;
    }
    if (t.dataset.roff !== undefined) { if (t.checked) RP.off.delete(t.dataset.roff); else RP.off.add(t.dataset.roff); draw(); return; }
    if (t.dataset.ropt) { RP[t.dataset.ropt] = t.checked; draw(); }
  });
}
export { openReport };
