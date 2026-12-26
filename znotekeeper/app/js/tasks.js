// Attività: elenchi a colonne, tag, speciali, scadenze, ripetizioni, sotto-attività, trascinamento, dettaglio.
import { ic } from './icons.js';
import { $, $$, esc, debounce, sheet, closeOverlay, isOverlayOpen, confirmDialog, promptDialog, choose, toast, autosize, fmtDay, fmtWhen, dayDiff, parseDay, isoDay, pad } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { Editor, toolbarHTML } from './editor.js';
import { mdText, mdInline, mdPreview, taskTagsOf, normTag } from './md.js';
import { pickDate } from './datepicker.js';
import { drawFor, mailCard, openRef } from './notes.js';
import { drawingToBlobURL } from './draw.js';
import { uuid } from './crypto.js';
import { attsHTML, attClick, bindDropZone } from './attach.js';
import { tc, pickTagColor, manageTagColors } from './tagcolor.js';
import { allTagCounts } from './tags.js';
import * as cals from './calfeeds.js';
import { personInput, respChips, colorOf as pColor, ini as pIni } from './pick.js';

const title = it => (it && it.d && it.d.title) || 'Senza titolo';
const REPEAT = { none: 'Non si ripete', day: 'Ogni giorno', week: 'Ogni settimana', month: 'Ogni mese', year: 'Ogni anno' };
const lists = () => store.all('list').sort(store.bySort);
const listOf = t => { let p = store.get(t.parent_id); if (p && p.kind === 'task') p = store.get(p.parent_id); return p; };
const isSub = t => { const p = store.get(t.parent_id); return p && p.kind === 'task'; };
const subs = id => store.children(id, 'task');
// 3.16.0: le attività create da Claude (d.by = 'claude') stanno fuori dalla schermata finché non si accende «Attività di Claude».
const byClaude = t => !!(t && t.d && t.d.by === 'claude');
const showClaude = () => !!store.settings().showClaudeTasks;
// 3.18.2: «Solo mie» nasconde le attività assegnate solo ad altri (es. azioni delle riunioni).
const others = t => { const r = t && t.d && t.d.resp; return !!(r && r.length && !r.includes('Io')); };
const onlyMine = () => !!store.settings().onlyMineTasks;
const shown = t => (showClaude() || !byClaude(t)) && (!onlyMine() || !others(t));

function currentList() {
  const R = app.R;
  let l = R.list && R.list !== 'starred' && store.get(R.list);
  if (!l || !store.alive(l)) l = lists()[0];
  R.list = l ? l.id : null;
  return R.list;
}

// ---------- scadenze ----------
export function plainDue(due) {
  if (!due || !due.date) return { due_at: null, remind_at: null };
  const [y, m, d] = due.date.split('-').map(Number);
  const [hh, mm] = (due.time || '00:00').split(':').map(Number);
  const at = new Date(y, m - 1, d, hh, mm);
  const rem = due.time ? at : new Date(y, m - 1, d, 9, 0);
  return { due_at: at.toISOString(), remind_at: rem.toISOString() };
}
function dueChip(d) {
  if (!d.due || !d.due.date) return '';
  const diff = dayDiff(d.due.date);
  const cls = diff < 0 ? 'late' : diff === 0 ? 'today' : '';
  return `<span class="chip ${cls}">${ic('cal')}${esc(fmtDay(d.due.date))}${d.due.time ? ' ' + esc(d.due.time) : ''}</span>`;
}
/** Data dopo «steps» ricorrenze, sempre contate dalla data di partenza (il 31 del mese resta il 31 dove esiste). */
function nextDate(date, rep, steps = 1) {
  const d = parseDay(date);
  const n = (rep.n || 1) * steps;
  if (rep.every === 'day') d.setDate(d.getDate() + n);
  if (rep.every === 'week') d.setDate(d.getDate() + 7 * n);
  if (rep.every === 'month') { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
  if (rep.every === 'year') d.setFullYear(d.getFullYear() + n);
  return isoDay(d);
}
/** 3.28.1: la prossima ricorrenza non nasce già scaduta: se se ne sono saltate alcune, si passa alla prima da oggi in poi. */
function followingDate(date, rep) {
  const today = isoDay(new Date());
  let k = 1, next = nextDate(date, rep, k);
  while (next < today && k < 20000) next = nextDate(date, rep, ++k);
  return next;
}

// ---------- tag e filtro ----------
// Filtro della schermata a colonne: vale per tutti gli elenchi, anche quelli nascosti.
const F = { tag: null, star: false, due: false, q: '' };
// 3.28.0: «In scadenza» = da fare, con data passata, di oggi o di domani.
const dueSoon = t => !t.completed && !!(t.d.due && t.d.due.date) && dayDiff(t.d.due.date) <= 1;
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const filtering = () => !!(F.tag || F.star || F.due || F.q.trim());
function ownMatch(t) {
  if (F.star && !t.d.star) return false;
  if (F.due && !dueSoon(t)) return false;
  const tags = taskTagsOf(t.d);
  if (F.tag && !tags.includes(F.tag)) return false;
  const terms = norm(F.q).split(/\s+/).filter(Boolean);
  if (terms.length) {
    const hay = norm((t.d.title || '') + ' ' + mdText(t.d.notes || '') + ' ' + tags.map(x => '#' + x).join(' ') + ' ' + (t.d.resp || []).join(' '));
    if (!terms.every(x => hay.includes(x))) return false;
  }
  return true;
}
/** 3.33.0: appuntamenti dei calendari collegati a un elenco. Non hanno tag né stella; contano testo e «In scadenza». */
function apptMatch(o) {
  if (F.tag || F.star || (F.due && !cals.dueSoon(o))) return false;
  const terms = norm(F.q).split(/\s+/).filter(Boolean), h = terms.length ? norm(cals.hay(o)) : '';
  return terms.every(x => h.includes(x));
}
const laneAppts = id => cals.visible(id).filter(apptMatch);
const matches = t => !filtering() || ownMatch(t) || subs(t.id).some(ownMatch);
/** Tag delle attività ancora da fare, con quante ne hanno ciascuno. */
export function taskTagCounts({ all = false } = {}) {
  const m = new Map();
  for (const t of store.all('task')) {
    if (!all && t.completed) continue;
    if (!shown(t)) continue;
    const l = listOf(t);
    if (!l || !store.alive(l)) continue;
    for (const x of taskTagsOf(t.d)) m.set(x, (m.get(x) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'it'));
}
/** Quante attività sono in scadenza (sotto-attività comprese) e quante di queste già scadute. */
function dueCounts() {
  let n = 0, late = 0;
  for (const t of store.all('task')) {
    if (!dueSoon(t) || !shown(t)) continue;
    if (isSub(t) && !shown(store.get(t.parent_id))) continue;
    const l = listOf(t);
    if (!l || !store.alive(l)) continue;
    n++;
    if (dayDiff(t.d.due.date) < 0) late++;
  }
  for (const l of cals.feedLists()) n += cals.visible(l).filter(cals.dueSoon).length;
  return { n, late };
}
function setFilter(patch) { Object.assign(F, patch); app.render(); }

// ---------- riga attività ----------
function taskRow(t, opts = {}) {
  const d = t.d;
  const kids = subs(t.id);
  const doneKids = kids.filter(k => k.completed).length;
  const sub = isSub(t);
  const chips = [
    dueChip(d),
    sub ? '' : cals.taskChip(t.id),
    d.repeat && d.repeat.every && d.repeat.every !== 'none' ? `<span class="chip">${ic('repeat')}${esc(REPEAT[d.repeat.every])}</span>` : '',
    byClaude(t) && !sub ? `<span class="chip claude" title="Creata da Claude">${ic('sparkle')}Claude</span>` : '',
    !sub && kids.length ? `<span class="chip">${ic('sub')}${doneKids}/${kids.length}</span>` : '',
    ...(d.resp || []).slice(0, 3).map(n => `<span class="chip resp" title="Assegnata a ${esc(n)}"><span class="mav sm" style="background:${pColor(n)}">${esc(pIni(n))}</span>${esc(n === 'Io' ? 'Io' : String(n).split(' ')[0])}</span>`),
    d.proj && store.get(d.proj) && store.alive(store.get(d.proj)) ? `<button class="chip" data-a="projopen" data-pid="${esc(d.proj)}" title="Apri il progetto">${ic('proj')}${esc(store.get(d.proj).d.title || 'Progetto')}</button>` : '',
    d.page ? `<span class="chip">${ic('page')}pagina</span>` : '',
    d.mail ? `<span class="chip mail">${ic('mail')}da email</span>` : '',
    (d.drawings || []).length ? `<span class="chip">${ic('sketch')}${d.drawings.length}</span>` : '',
    (d.atts || []).length ? `<span class="chip" title="Allegati">${ic('link')}${d.atts.length}</span>` : '',
    ...taskTagsOf(d).slice(0, 4).map(x => `<button class="chip tag ${x === F.tag ? 'on' : ''}" data-a="tag" data-tag="${esc(x)}"${tc(x)} title="Mostra tutte le attività con #${esc(x)}">#${esc(x)}</button>`),
  ].join('');
  const sel = app.desk && (app.R.task ? t.id === app.R.task : t.id === justAdded);
  return `<div class="task ${sub ? 'sub' : ''} ${t.completed ? 'done' : ''} ${sel ? 'sel' : ''} ${opts.drag ? 'can-drag' : ''}" data-id="${t.id}">
    ${opts.drag ? `<span class="handle" data-a="drag" aria-label="Trascina per spostare">${ic('drag')}</span>` : '<span></span>'}
    <button class="check needs-net" data-a="check" aria-label="${t.completed ? 'Segna da fare' : 'Completa'}"><span>${ic('check')}</span></button>
    <div class="body" data-a="open"><div class="t">${d.title ? mdInline(d.title) : esc(title(t))}</div>${d.notes && mdText(d.notes) ? `<div class="n md">${mdPreview(d.notes, 2)}</div>` : ''}${chips ? `<div class="chips">${chips}</div>` : ''}</div>
    <button class="star needs-net ${d.star ? 'on' : ''}" data-a="star" aria-label="Speciale">${ic('star')}</button>
  </div>`;
}

// ---------- colori di sfondo degli elenchi ----------
// Tinta di base; lo sfondo vero è un mix con il colore della superficie, così va bene nei due temi.
const LANE_COLORS = [
  ['', 'Nessuno'], ['#E5534B', 'Rosso'], ['#E8912D', 'Arancione'], ['#D9B42A', 'Giallo'], ['#3FA46A', 'Verde'],
  ['#2AA198', 'Verde acqua'], ['#3B82F6', 'Blu'], ['#8B5CF6', 'Viola'], ['#E05BA6', 'Rosa'], ['#8A949E', 'Grigio'],
];
export const laneColor = l => { const c = l && l.d && l.d.color; return LANE_COLORS.some(([x]) => x && x === c) ? c : ''; };
async function pickLaneColor(id) {
  const l = store.get(id);
  if (!l) return;
  const cur = laneColor(l);
  const el = sheet(`<h3>Colore di sfondo di «${esc(title(l))}»</h3>
    <div class="lane-colors" role="radiogroup" aria-label="Colore di sfondo">${LANE_COLORS.map(([c, n]) => `<button type="button" role="radio" aria-checked="${c === cur}" data-color="${c}" title="${n}" aria-label="${n}" style="${c ? `--lane:${c}` : ''}" class="${c ? '' : 'none'}"><span></span><small>${n}</small></button>`).join('')}</div>
    <div class="row-end"><button class="btn ghost" data-close>Chiudi</button></div>`, { label: 'Colore di sfondo' });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-color]');
    if (!b || !store.canWrite()) return;
    store.update(id, d => { d.color = b.dataset.color || null; });
    closeOverlay();
  });
}

// ---------- colonna di sinistra: elenchi da mostrare, speciali, tag ----------
const hiddenSet = () => new Set(store.settings().hiddenLists || []);
const openCount = id => store.children(id, 'task').filter(t => !t.completed && shown(t)).length;
function sideHTML() {
  const ls = lists();
  const hid = hiddenSet();
  const nStar = store.all('task').filter(t => t.d.star && !t.completed && shown(t) && listOf(t) && store.alive(listOf(t))).length;
  const tags = taskTagCounts();
  const due = dueCounts();
  const nCl = store.all('task').filter(t => byClaude(t) && !t.completed && !isSub(t) && listOf(t) && store.alive(listOf(t))).length;
  const nOth = store.all('task').filter(t => others(t) && !t.completed && listOf(t) && store.alive(listOf(t))).length;
  return `<div class="tside">
    <button class="tcreate needs-net" data-a="add">${ic('plus')}Crea</button>
    <button class="tnav" data-a="all" aria-current="${!filtering() && view !== 'cal'}">${ic('tasks')}Tutte le attività</button>
    <button class="tnav" data-a="f-star" aria-current="${F.star}">${ic('star')}Speciali${nStar ? `<span class="cnt">${nStar}</span>` : ''}</button>
    <button class="tnav" data-a="f-due" aria-current="${F.due}" title="Attività scadute o in scadenza oggi e domani, da tutti gli elenchi">${ic('clock')}In scadenza${due.n ? `<span class="cnt ${due.late ? 'late' : ''}" ${due.late ? `title="${due.late} già ${due.late === 1 ? 'scaduta' : 'scadute'}"` : ''}>${due.n}</span>` : ''}</button>
    ${nCl || showClaude() ? `<label class="tlrow tclaude" title="Attività create da Claude: nascoste finché non le mostri"><input type="checkbox" data-claude ${showClaude() ? 'checked' : ''} aria-label="Mostra le attività di Claude"><span class="nm">Attività di Claude</span><span class="cnt">${nCl || ''}</span></label>` : ''}
    ${nOth || onlyMine() ? `<label class="tlrow tclaude" title="Nasconde le attività assegnate solo ad altre persone"><input type="checkbox" data-mine ${onlyMine() ? 'checked' : ''} aria-label="Solo le mie attività"><span class="nm">Solo mie</span><span class="cnt">${nOth ? nOth + ' di altri' : ''}</span></label>` : ''}
    <div class="tsec">Elenchi</div>
    ${ls.map(l => `<label class="tlrow" data-id="${l.id}"><input type="checkbox" data-vis="${l.id}" ${hid.has(l.id) ? '' : 'checked'} aria-label="Mostra «${esc(title(l))}»"><span class="nm">${esc(title(l))}</span>${laneColor(l) ? `<span class="ldot" style="--lane:${laneColor(l)}"></span>` : ''}<span class="cnt">${openCount(l.id) || ''}</span></label>`).join('')}
    ${ls.length ? '' : '<p class="muted" style="padding:4px 12px;font-size:13px">Ancora nessun elenco.</p>'}
    <button class="tnav add needs-net" data-a="new-list">${ic('plus')}Crea nuovo elenco</button>
    <button class="tnav" data-a="cal" aria-current="${view === 'cal'}">${ic('cal')}Calendario</button>
    ${cals.writable().length ? `<button class="tnav needs-net" data-a="ap-new">${ic('plus')}Nuovo appuntamento</button>` : ''}
    <button class="tnav" data-a="calfeeds" title="Calendari Google e Microsoft dentro gli elenchi">${ic('link')}Calendari collegati${cals.feeds().length ? `<span class="cnt">${cals.feeds().length}</span>` : ''}</button>
    <div class="tsec">Tag${tags.length ? `<button class="linkbtn tcbtn needs-net" data-a="tagcolors">Colori</button>` : ''}</div>
    <div class="ttags">${tags.length ? tags.map(([x, n]) => `<button class="chip tag ${x === F.tag ? 'on' : ''}" data-a="tag" data-tag="${esc(x)}" aria-pressed="${x === F.tag}"${tc(x)}>#${esc(x)} <span class="n">${n}</span></button>`).join('') : '<p class="muted" style="font-size:13px;margin:0">Aggiungi un tag a un\'attività (nel dettaglio, oppure scrivendo #parola nel titolo) per ritrovarla qui da qualsiasi elenco.</p>'}</div>
  </div>`;
}
async function sideAction(b) {
  switch (b.dataset.a) {
    case 'add': quickAdd(); return true;
    case 'all': view = 'board'; try { localStorage.setItem('znk-tview', 'board'); } catch (e) { /* */ } setFilter({ tag: null, star: false, due: false, q: '' }); return true;
    case 'cal': setView('cal'); return true;
    case 'calfeeds': cals.openDialog(); return true;
    case 'ap-new': cals.apptForm({ list: b.dataset.id || null }); return true;
    case 'appt': { const o = cals.byKey(b.dataset.id) || calAppts.get(b.dataset.id); if (o) cals.openAppt(o); return true; }
    case 'f-star': setFilter({ star: !F.star }); return true;
    case 'f-due':
      // Si apre sempre nelle colonne: nel calendario le scadute dei mesi passati non si vedrebbero.
      if (!F.due && view === 'cal') { view = 'board'; try { localStorage.setItem('znk-tview', 'board'); } catch (e) { /* */ } }
      setFilter({ due: !F.due }); return true;
    case 'new-list': newList(); return true;
    case 'tagcolors': manageTagColors(allTagCounts()); return true;
    case 'tag': setFilter({ tag: F.tag === b.dataset.tag ? null : b.dataset.tag }); return true;
    case 'projopen': app.go({ view: 'projects', proj: b.dataset.pid }); return true;
  }
  return false;
}
function setVisible(id, on) {
  if (!store.canWrite()) return;
  store.update('settings', d => {
    const s = new Set(d.hiddenLists || []);
    if (on) s.delete(id); else s.add(id);
    d.hiddenLists = [...s].filter(x => store.get(x));
  });
  if (on) laneFocus = id;
}
function setShowClaude(on) {
  if (!store.canWrite()) return;
  store.update('settings', d => { d.showClaudeTasks = !!on; });
}
export function renderSide(el) {
  const sc = el._scroll ? el._scroll.scrollTop : 0;
  el.innerHTML = `<div class="topbar">
      <div class="grow" style="padding-left:10px"><div class="apptitle">Attività</div></div>
      <button class="ib" data-only="desk" data-fold="list" aria-label="Nascondi elenchi" title="Nascondi elenchi (Ctrl+\\)">${ic('panel')}</button>
    </div><div class="scroll">${sideHTML()}</div>`;
  el._scroll = $('.scroll', el);
  el._scroll.scrollTop = sc;
  if (el._bound) return;
  el._bound = true;
  el.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) sideAction(b); });
  el.addEventListener('change', e => { const c = e.target.closest('[data-vis]'); if (c) setVisible(c.dataset.vis, c.checked); if (e.target.closest('[data-claude]')) setShowClaude(e.target.checked); if (e.target.closest('[data-mine]')) store.update('settings', d => { d.onlyMineTasks = !!e.target.checked; }); });
}
function listsSheet() {
  const el = sheet(`<h3>Elenchi e tag</h3><div class="side-sheet">${sideHTML()}</div>`, { label: 'Elenchi e tag' });
  el.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && b.dataset.a !== 'new-list' && b.dataset.a !== 'add') closeOverlay(); if (b) sideAction(b); });
  el.addEventListener('change', e => { const c = e.target.closest('[data-vis]'); if (c) setVisible(c.dataset.vis, c.checked); if (e.target.closest('[data-claude]')) setShowClaude(e.target.checked); if (e.target.closest('[data-mine]')) store.update('settings', d => { d.onlyMineTasks = !!e.target.checked; }); });
}

// ---------- schermata a colonne ----------
/** Righe della colonna: con le date in ordine gli appuntamenti si mescolano alle attività, altrimenti stanno in cima. */
function mixRows(top, appts, byDate, row) {
  const day = t => { const d = [t, ...(F.due ? subs(t.id).filter(dueSoon) : [])].map(x => x.d.due).filter(x => x && x.date).map(x => x.date + ' ' + (x.time || '')).sort()[0]; return d || '9999'; };
  const out = [];
  let i = 0;
  for (const t of byDate ? top : []) {
    while (i < appts.length && isoDay(appts[i].start) + ' ' + cals.timeOf(appts[i]) < day(t)) out.push(cals.rowHTML(appts[i++]));
    out.push(row(t));
  }
  while (i < appts.length) out.push(cals.rowHTML(appts[i++]));
  return out.join('') + (byDate ? '' : top.map(row).join(''));
}
let D = null;              // trascinamento in corso
let pendingRender = false; // aggiornamenti arrivati durante il trascinamento
let addOpen = null;        // colonna con il campo «Aggiungi» aperto
let addJustOpened = false;
let addPos = 'top';        // «Aggiungi» in cima o in fondo alla colonna
let justAdded = null;      // ultima attività aggiunta: resta evidenziata anche senza dettaglio aperto
let laneFocus = null;      // colonna da portare in vista al prossimo disegno
const doneOpen = new Set();
let findOpen = false;

// Ogni colonna ha il suo ordinamento (salvato, cifrato, nelle impostazioni).
const byDue = (a, b) => ((a.d.due && a.d.due.date) || '9999').localeCompare((b.d.due && b.d.due.date) || '9999') || ((a.d.due && a.d.due.time) || '').localeCompare((b.d.due && b.d.due.time) || '');
const SORTS = {
  manual: { label: 'Ordine personale', bar: '' },
  date: { label: 'Data di scadenza', bar: 'Ordinate per data di scadenza', fn: byDue },
  created: { label: 'Data di creazione', bar: 'Le più recenti in alto', fn: (a, b) => (b.created_at || '').localeCompare(a.created_at || '') },
  starred: { label: 'Aggiunte di recente a Speciali', bar: 'Prima le speciali, le più recenti in alto', fn: (a, b) => (+!!b.d.star - +!!a.d.star) || ((b.d.starredAt || 0) - (a.d.starredAt || 0)) },
  title: { label: 'Titolo', bar: 'In ordine alfabetico', fn: (a, b) => title(a).localeCompare(title(b), 'it', { sensitivity: 'base', numeric: true }) },
};
const laneMode = (st, id) => { const m = (st.sortTasks || {})[id]; return SORTS[m] ? m : 'manual'; };

function laneData(l, nofilter = false) {
  const st = store.settings();
  const mode = laneMode(st, l.id);
  const all = store.children(l.id, 'task').filter(t => shown(t) && (nofilter || matches(t)));
  const top = all.filter(t => !t.completed);
  const done = all.filter(t => t.completed);
  // Con «In scadenza» prima le più vecchie; conta anche la data delle sotto-attività.
  if (F.due && !nofilter) {
    const first = t => [t, ...subs(t.id)].filter(dueSoon).sort(byDue)[0] || t;
    top.sort((a, b) => byDue(first(a), first(b)) || a.sort - b.sort);
  } else if (SORTS[mode] && SORTS[mode].fn) top.sort((a, b) => SORTS[mode].fn(a, b) || a.sort - b.sort);
  done.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  return { mode, top, done };
}
function laneHTML(l, hidden) {
  const { mode, top, done } = laneData(l);
  const appts = laneAppts(l.id);
  const drag = !S.offline && !F.due;
  const rowWithSubs = t => taskRow(t, { drag }) + subs(t.id).map(s => taskRow(s)).join('');
  const open = doneOpen.has(l.id);
  const col = laneColor(l);
  const addRow = pos => `<div class="lane-addrow"><span class="check"><span></span></span><input class="lane-in" data-lane-in="${l.id}" data-pos="${pos}" placeholder="Titolo" aria-label="Nuova attività in ${esc(title(l))}" enterkeyhint="done" autocomplete="off"></div>`;
  const openTop = addOpen === l.id && addPos === 'top', openEnd = addOpen === l.id && addPos === 'end';
  return `<section class="lane ${col ? 'tinted' : ''}" data-lane="${l.id}" aria-label="${esc(title(l))}" ${col ? `style="--lane:${col}"` : ''}>
    <header class="lane-h">
      <span class="handle lane-grab" data-a="lane-drag" aria-label="Trascina per spostare l'elenco" title="Trascina per spostare l'elenco">${ic('drag')}</span>
      <h3>${esc(title(l))}</h3>
      ${hidden ? '<span class="chip" title="Elenco nascosto: compare perché corrisponde al filtro">nascosto</span>' : ''}
      <span class="cnt">${top.length + appts.length || ''}</span>
      <button class="ib needs-net" data-a="list-menu" data-id="${l.id}" aria-label="Azioni elenco">${ic('more')}</button>
    </header>
    <div class="lane-add needs-net">${openTop ? addRow('top')
      : `<button class="linkbtn" data-a="lane-add" data-id="${l.id}" title="Aggiunge in cima">${ic('plus', 'sm')}Aggiungi un'attività</button>`}</div>
    ${SORTS[mode].bar && !F.due ? `<div class="sortbar">${ic('sliders', 'sm')}${SORTS[mode].bar}</div>` : ''}
    <div class="lane-body" data-lanebody="${l.id}">
      ${top.length || appts.length ? mixRows(top, appts, F.due || mode === 'date', rowWithSubs) : `<div class="lane-empty">${filtering() ? 'Nessuna attività da fare corrisponde.' : 'Nessuna attività da fare.'}</div>`}
      <div class="lane-add end needs-net">${openEnd ? addRow('end') : `<button class="linkbtn" data-a="lane-add-end" data-id="${l.id}" title="Aggiunge in fondo">${ic('plus', 'sm')}Aggiungi attività</button>`}</div>
      ${done.length ? `<button class="donehead" data-a="toggle-done" data-id="${l.id}" aria-expanded="${open}">Completate (${done.length})${ic('chev')}</button>${open ? done.map(t => taskRow(t)).join('') : ''}` : ''}
    </div>
  </section>`;
}

export function renderBoard(el) {
  if (D && D.started) { pendingRender = true; el.classList.add('dragging-on'); return; }
  if (!el._shell) {
    el._shell = true;
    el.innerHTML = `
      <div class="topbar" data-only="phone">
        <div class="grow" style="padding-left:10px"><div class="apptitle">Attività</div></div>
        <button class="ib" data-a="find" aria-label="Filtra per testo o tag">${ic('search')}</button>
        <button class="ib" data-a="cal-toggle" aria-label="Calendario">${ic('cal')}</button>
        <button class="ib" data-a="lists" aria-label="Elenchi e tag">${ic('list')}</button>
        <button class="ib" data-a="lock" aria-label="Blocca">${ic('lock')}</button>
      </div>
      <div class="tfilter">
        <label class="tfind">${ic('search', 'sm')}<input id="tFind" type="search" placeholder="Filtra per testo o #tag in tutti gli elenchi" aria-label="Filtra attività" autocomplete="off"></label>
        <div class="tactive"></div>
      </div>
      <div class="lanechips" data-only="phone"></div>
      <div class="board"></div>
      <button class="fab needs-net" data-a="add" data-only="phone">${ic('plus')}Attività</button>`;
    bindBoard(el);
  }
  const board = $('.board', el);
  // Conserva scorrimenti e campo in scrittura: lo schermo si ridisegna a ogni modifica.
  const keepX = board.scrollLeft;
  const keepY = {};
  $$('.lane-body', board).forEach(b => { keepY[b.dataset.lanebody] = b.scrollTop; });
  const ae = document.activeElement;
  const typing = ae && ae.dataset && ae.dataset.laneIn ? { id: ae.dataset.laneIn, v: ae.value } : null;

  const hid = hiddenSet();
  const f = filtering();
  const ls = lists();
  const lanes = f ? ls.filter(l => { const { top, done } = laneData(l); return top.length || done.length || laneAppts(l.id).length; }) : ls.filter(l => !hid.has(l.id));
  el.classList.toggle('find-open', findOpen || f);
  const fi = $('#tFind', el);
  if (document.activeElement !== fi && fi.value !== F.q) fi.value = F.q;
  const n = f ? lanes.reduce((s, l) => s + laneData(l).top.length + laneAppts(l.id).length, 0) : 0;
  $('.tactive', el).innerHTML = (F.star ? `<button class="chip on" data-a="f-star">${ic('star')}Speciali ${ic('close')}</button>` : '')
    + (F.due ? `<button class="chip on" data-a="f-due" title="Scadute, di oggi e di domani">${ic('clock')}In scadenza ${ic('close')}</button>` : '')
    + (F.tag ? `<button class="chip tag on" data-a="tag" data-tag="${esc(F.tag)}"${tc(F.tag)}>#${esc(F.tag)} ${ic('close')}</button><button class="linkbtn" data-tagall="${esc(F.tag)}" title="Pagine, attività, progetti e riunioni con #${esc(F.tag)}">Vedi ovunque</button>` : '')
    + (f ? `<span class="muted">${n} da fare in ${lanes.length} ${lanes.length === 1 ? 'elenco' : 'elenchi'}</span><button class="linkbtn" data-a="all">Togli filtro</button>` : '');
  const dc = dueCounts();
  $('.lanechips', el).innerHTML = (dc.n || F.due ? `<button class="tab duetab ${dc.late ? 'late' : ''}" data-a="f-due" aria-pressed="${F.due}">${ic('clock', 'sm')}In scadenza${dc.n ? ` ${dc.n}` : ''}</button>` : '')
    + lanes.map(l => `<button class="tab" data-a="lane-jump" data-id="${l.id}">${esc(title(l))}</button>`).join('')
    + `<button class="tab needs-net" data-a="new-list" aria-label="Nuovo elenco">${ic('plus', 'sm')}Elenco</button>`;

  el.classList.toggle('cal-on', view === 'cal');
  if (view === 'cal') {
    const sc = $('.tcal-grid,.tcal-agenda', board);
    const keep = sc ? sc.scrollTop : 0;
    board.innerHTML = calHTML();
    const sc2 = $('.tcal-grid,.tcal-agenda', board);
    if (sc2) sc2.scrollTop = keep;
    if (!app.desk && !el._calJump) { el._calJump = true; const td = $('.tcal-ad.today', board); if (td) td.scrollIntoView({ block: 'start' }); }
    return;
  }
  el._calJump = false;
  if (!ls.length) board.innerHTML = `<div class="empty" style="margin:auto"><b>Nessun elenco</b>Crea il primo elenco per cominciare.<br><br><button class="btn primary needs-net" data-a="new-list">${ic('plus', 'sm')}Nuovo elenco</button></div>`;
  else if (!lanes.length) board.innerHTML = `<div class="empty" style="margin:auto">${f ? (F.due && !F.tag && !F.star && !F.q.trim() ? '<b>Niente in scadenza</b>Nessuna attività scaduta, di oggi o di domani.' : '<b>Nessuna attività corrisponde</b>Prova un altro tag o un\'altra parola.') : '<b>Tutti gli elenchi sono nascosti</b>Spunta un elenco a sinistra per vederlo qui.'}</div>`;
  else board.innerHTML = lanes.map(l => laneHTML(l, hid.has(l.id))).join('') + (app.desk && !f ? `<button class="lane-new needs-net" data-a="new-list">${ic('plus')}Nuovo elenco</button>` : '');

  board.scrollLeft = keepX;
  $$('.lane-body', board).forEach(b => { if (keepY[b.dataset.lanebody]) b.scrollTop = keepY[b.dataset.lanebody]; });
  const inp = addOpen && $(`[data-lane-in="${addOpen}"]`, board);
  if (inp && ((typing && typing.id === addOpen) || addJustOpened)) { if (typing) inp.value = typing.v; inp.focus({ preventScroll: true }); }
  addJustOpened = false;
  if (laneFocus) {
    const ln = $(`[data-lane="${laneFocus}"]`, board);
    laneFocus = null;
    if (ln) ln.scrollIntoView({ block: 'nearest', inline: app.desk ? 'nearest' : 'start' });
  }
  const sel = app.desk && app.R.task && $(`.task[data-id="${app.R.task}"]`, board);
  if (sel && el._lastSel !== app.R.task) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  el._lastSel = app.R.task;
  markLaneChip(el);
}

function laneAtView(el) {
  const board = $('.board', el);
  const lanes = $$('.lane', board);
  if (!lanes.length) return null;
  const x = board.getBoundingClientRect().left + 20;
  let best = lanes[0], bd = Infinity;
  for (const ln of lanes) { const dd = Math.abs(ln.getBoundingClientRect().left - x); if (dd < bd) { bd = dd; best = ln; } }
  return best.dataset.lane;
}
function markLaneChip(el) {
  if (app.desk) return;
  const cur = laneAtView(el);
  $$('.lanechips .tab[data-id]', el).forEach(b => b.setAttribute('aria-selected', String(b.dataset.id === cur)));
  const on = $('.lanechips .tab[aria-selected="true"]', el);
  if (on) { const c = $('.lanechips', el); const r = on.getBoundingClientRect(), rc = c.getBoundingClientRect(); if (r.left < rc.left || r.right > rc.right) c.scrollLeft += r.left - rc.left - 16; }
}

function addInLane(listId, value, pos = 'top') {
  const t = value.trim();
  if (!t || !store.canWrite()) return;
  const tags = F.tag ? [F.tag] : [];
  // Con «In scadenza» acceso la nuova attività è per oggi, altrimenti sparirebbe subito.
  const due = F.due ? { date: isoDay(new Date()) } : null;
  const id = store.create('task', listId, { title: t, notes: '', star: F.star, starredAt: F.star ? Date.now() : null, due, repeat: { every: 'none' }, tags }, { first: pos !== 'end', plain: plainDue(due) });
  // La nuova attività diventa quella selezionata; se il dettaglio è aperto, mostra lei.
  justAdded = id;
  if (app.desk && app.R.task) app.go({ task: id, list: listId });
}

function bindBoard(el) {
  el.addEventListener('click', async e => {
    if (el._swallow) { el._swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const row = b.closest('.task');
    const lane = b.closest('.lane');
    const id = row ? row.dataset.id : b.dataset.id;
    // Il pulsante «Attività» del telefono aggiunge nella colonna in vista.
    if (b.classList.contains('fab')) { quickAdd(null, laneAtView(el)); return; }
    if (await sideAction(b)) return;
    if (calAction(b)) return;
    switch (b.dataset.a) {
      case 'open': justAdded = null; app.go({ view: 'tasks', task: id, list: lane ? lane.dataset.lane : app.R.list }); break;
      case 'check': toggle(id); break;
      case 'star': if (store.canWrite()) store.update(id, d => { d.star = !d.star; d.starredAt = d.star ? Date.now() : null; }); break;
      case 'toggle-done': if (doneOpen.has(id)) doneOpen.delete(id); else doneOpen.add(id); app.render(); break;
      case 'lane-add': addOpen = id; addPos = 'top'; addJustOpened = true; app.render(); break;
      case 'lane-add-end': addOpen = id; addPos = 'end'; addJustOpened = true; app.render(); break;
      case 'list-menu': listMenu(id); break;
      case 'lane-jump': { const ln = $(`[data-lane="${id}"]`, el); if (ln) ln.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' }); break; }
      case 'find': findOpen = !findOpen; el.classList.toggle('find-open', findOpen || filtering()); if (findOpen) $('#tFind', el).focus(); break;
      case 'lists': listsSheet(); break;
      case 'cal-toggle': setView(view === 'cal' ? 'board' : 'cal'); break;
      case 'lock': app.lock(); break;
    }
  });
  const fi = $('#tFind', el);
  const apply = debounce(() => { F.q = fi.value; app.render(); }, 150);
  fi.addEventListener('input', apply);
  fi.addEventListener('keydown', e => { if (e.key === 'Escape' && fi.value) { e.stopPropagation(); fi.value = ''; F.q = ''; app.render(); } });
  el.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.appt[role=button]')) { e.preventDefault(); e.target.click(); return; }
    const inp = e.target.closest('[data-lane-in]');
    if (!inp) return;
    if (e.key === 'Enter') { e.preventDefault(); addInLane(inp.dataset.laneIn, inp.value, inp.dataset.pos); inp.value = ''; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); addOpen = null; app.render(); }
  });
  el.addEventListener('focusout', e => {
    const inp = e.target.closest && e.target.closest('[data-lane-in]');
    if (!inp) return;
    setTimeout(() => {
      if (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.laneIn) return;
      if (inp.value.trim()) addInLane(inp.dataset.laneIn, inp.value, inp.dataset.pos);
      if (addOpen === inp.dataset.laneIn) { addOpen = null; app.render(); }
    }, 120);
  });
  el.addEventListener('change', e => { if (e.target.closest('[data-cal-done]')) { calDone = e.target.checked; app.render(); } });
  bindCalDrag(el);
  $('.board', el).addEventListener('scroll', debounce(() => markLaneChip(el), 80), { passive: true });
  $('.board', el).addEventListener('wheel', e => {
    // Rotella sullo spazio vuoto o sull'intestazione: scorre le colonne di lato.
    const b = $('.board', el);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const body = e.target.closest('.lane-body');
    if (body && body.scrollHeight > body.clientHeight) return;
    if (b.scrollWidth > b.clientWidth) { b.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  bindDrag(el);
}

// ---------- calendario delle attività con data ----------
let view = (() => { try { return localStorage.getItem('znk-tview') === 'cal' ? 'cal' : 'board'; } catch (e) { return 'board'; } })();
let calMonth = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let calDone = false;
let calAppts = new Map(); // appuntamenti disegnati nel mese, per aprirli
function setView(v) {
  view = v;
  try { localStorage.setItem('znk-tview', v); } catch (e) { /* */ }
  if (app.R.view !== 'tasks') app.go({ view: 'tasks' }); else app.render();
}
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const GIORNI = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
/** Attività con data, divise per giorno: elenchi mostrati (o tutti, se c'è un filtro), sotto-attività comprese. */
function datedByDay(from, to) {
  const hid = hiddenSet();
  const f = filtering();
  const m = new Map();
  for (const t of store.all('task')) {
    const day = t.d.due && t.d.due.date;
    if (!day || day < from || day > to) continue;
    if (t.completed && !calDone) continue;
    if (!shown(t) || (isSub(t) && !shown(store.get(t.parent_id)))) continue;
    const l = listOf(t);
    if (!l || !store.alive(l)) continue;
    if (f ? !ownMatch(t) : hid.has(l.id)) continue;
    if (!m.has(day)) m.set(day, []);
    m.get(day).push(t);
  }
  for (const a of m.values()) a.sort((x, y) => Number(x.completed) - Number(y.completed) || ((x.d.due.time || '99') < (y.d.due.time || '99') ? -1 : (x.d.due.time || '99') > (y.d.due.time || '99') ? 1 : 0) || title(x).localeCompare(title(y), 'it'));
  return m;
}
function calHTML() {
  const y = calMonth.getFullYear(), mo = calMonth.getMonth();
  const first = new Date(y, mo, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const last = new Date(y, mo + 1, 0);
  const end = new Date(last); end.setDate(last.getDate() + (6 - ((last.getDay() + 6) % 7)));
  const today = isoDay(new Date());
  const byDay = datedByDay(isoDay(start), isoDay(end));
  // Appuntamenti dei calendari collegati, in ogni giorno che toccano.
  const apDay = new Map(), hid = hiddenSet(), stop = new Date(end); stop.setDate(stop.getDate() + 1);
  calAppts = new Map();
  for (const o of cals.between(start, stop)) {
    if (filtering() ? !apptMatch(o) : hid.has(cals.listOfAppt(o))) continue;
    calAppts.set(o.key, o);
    for (const d of cals.daysOf(o)) { if (!apDay.has(d)) apDay.set(d, []); apDay.get(d).push(o); }
  }
  for (const d of apDay.keys()) if (d >= isoDay(start) && d <= isoDay(end) && !byDay.has(d)) byDay.set(d, []);
  const apChip = o => `<button class="tcal-t appt ${cals.phase(o)}" data-a="appt" data-id="${esc(o.key)}" title="${esc(o.title)} · ${esc(cals.whenText(o))}">${ic('cal', 'sm')}${o.all ? '' : `<b>${cals.timeOf(o)}</b> `}<span style="flex:0 1 auto;overflow:hidden;text-overflow:ellipsis">${esc(o.title)}</span></button>`;
  const inMonth = [...byDay.entries()].filter(([d]) => d.slice(0, 7) === isoDay(first).slice(0, 7));
  const n = inMonth.reduce((s, [d, a]) => s + a.length + (apDay.get(d) || []).length, 0);
  const chip = t => `<button class="tcal-t ${t.completed ? 'done' : ''} ${!t.completed && t.d.due.date < today ? 'late' : ''} ${isSub(t) ? 'sub' : ''} ${app.desk && t.id === app.R.task ? 'sel' : ''}" data-a="open" data-id="${t.id}" ${app.desk && !S.offline ? 'draggable="true"' : ''} title="${esc(title(t))} · ${esc(title(listOf(t)))}">${t.d.due.time ? `<b>${esc(t.d.due.time)}</b> ` : ''}${t.d.star ? ic('star', 'sm') : ''}${esc(title(t))}</button>`;
  const head = `<div class="tcal-h">
      <button class="ib" data-a="cal-prev" aria-label="Mese precedente">${ic('back')}</button>
      <h3>${MESI[mo]} ${y}</h3>
      <button class="ib" data-a="cal-next" aria-label="Mese successivo">${ic('fwd')}</button>
      <button class="btn ghost small" data-a="cal-today">Oggi</button>
      <span class="muted tcal-n">${n ? `${n} ${n === 1 ? 'attività' : 'attività'} con data` : 'Nessuna attività con data in questo mese'}</span>
      <span style="flex:1"></span>
      <label class="tcal-done"><input type="checkbox" data-cal-done ${calDone ? 'checked' : ''}> Mostra completate</label>
      <button class="btn ghost small" data-a="cal-close">${ic('list', 'sm')}Colonne</button>
    </div>`;
  if (!app.desk) {
    // Telefono: agenda del mese, solo i giorni con attività.
    const days = inMonth.sort((a, b) => a[0].localeCompare(b[0]));
    return `<div class="tcal phone">${head}<div class="tcal-agenda">${days.length ? days.map(([d, ts]) => `<div class="tcal-ad ${d === today ? 'today' : ''}"><div class="tcal-adh">${esc(fmtDay(d, true))}<button class="ib needs-net" data-a="cal-add" data-day="${d}" aria-label="Nuova attività per questo giorno">${ic('plus', 'sm')}</button></div>${(apDay.get(d) || []).map(cals.rowHTML).join('')}${ts.map(t => taskRow(t)).join('')}</div>`).join('') : '<div class="empty"><b>Niente in programma</b>Dai una data a un\'attività per vederla qui.</div>'}</div></div>`;
  }
  const cells = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = isoDay(d);
    const ts = byDay.get(k) || [];
    cells.push(`<div class="tcal-d ${d.getMonth() !== mo ? 'other' : ''} ${k === today ? 'today' : ''} ${k < today ? 'past' : ''}" data-day="${k}">
      <div class="dn"><span>${d.getDate()}</span><button class="ib needs-net" data-a="cal-add" data-day="${k}" aria-label="Nuova attività il ${d.getDate()}">${ic('plus', 'sm')}</button></div>
      <div class="tcal-ts">${(apDay.get(k) || []).map(apChip).join('')}${ts.map(chip).join('')}</div></div>`);
  }
  return `<div class="tcal">${head}<div class="tcal-dow">${GIORNI.map(g => `<span>${g}</span>`).join('')}</div><div class="tcal-grid" style="--rows:${cells.length / 7}">${cells.join('')}</div></div>`;
}
function calAction(b) {
  switch (b.dataset.a) {
    case 'cal-prev': calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); app.render(); return true;
    case 'cal-next': calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); app.render(); return true;
    case 'cal-today': { const d = new Date(); calMonth = new Date(d.getFullYear(), d.getMonth(), 1); app.render(); return true; }
    case 'cal-close': setView('board'); return true;
    case 'cal-add': quickAdd({ title: '', date: b.dataset.day, star: F.star, tags: F.tag ? [F.tag] : [], list: currentList() }); return true;
  }
  return false;
}
// PC: un'attività si sposta a un altro giorno trascinandola nel calendario.
function bindCalDrag(el) {
  el.addEventListener('dragstart', e => {
    const c = e.target.closest && e.target.closest('.tcal-t[draggable]');
    if (!c) return;
    e.dataTransfer.setData('text/x-znk-task', c.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    c.classList.add('drag-src');
  });
  el.addEventListener('dragend', () => $$('.tcal .drag-src,.tcal .cal-over', el).forEach(x => x.classList.remove('drag-src', 'cal-over')));
  el.addEventListener('dragover', e => {
    const cell = e.target.closest && e.target.closest('.tcal-d');
    if (!cell || !e.dataTransfer || ![...e.dataTransfer.types].includes('text/x-znk-task')) return;
    e.preventDefault();
    $$('.tcal .cal-over', el).forEach(x => { if (x !== cell) x.classList.remove('cal-over'); });
    cell.classList.add('cal-over');
  });
  el.addEventListener('drop', e => {
    const cell = e.target.closest && e.target.closest('.tcal-d');
    const id = e.dataTransfer && e.dataTransfer.getData('text/x-znk-task');
    $$('.tcal .cal-over', el).forEach(x => x.classList.remove('cal-over'));
    if (!cell || !id) return;
    e.preventDefault();
    const t = store.get(id);
    if (!t || !t.d.due || t.d.due.date === cell.dataset.day) return;
    const prev = t.d.due.date;
    setDue(id, { date: cell.dataset.day });
    toast(`Spostata a ${fmtDay(cell.dataset.day)}`, 'Annulla', () => setDue(id, { date: prev }));
  });
}

// ---------- trascinamento: attività (anche tra colonne) e colonne ----------
function bindDrag(el) {
  const board = () => $('.board', el);
  const clear = () => $$('.drop-before,.drop-end,.drop-lane,.lane-before,.lane-after', el).forEach(x => x.classList.remove('drop-before', 'drop-end', 'drop-lane', 'lane-before', 'lane-after'));
  let raf = 0;
  const tick = () => {
    raf = 0;
    if (!D || !D.started) return;
    const b = board(); const r = b.getBoundingClientRect();
    const edge = Math.min(70, r.width / 5);
    let moved = false;
    if (D.x < r.left + edge) { b.scrollLeft -= Math.ceil((r.left + edge - D.x) / 4); moved = true; }
    else if (D.x > r.right - edge) { b.scrollLeft += Math.ceil((D.x - r.right + edge) / 4); moved = true; }
    if (D.type === 'task' && D.lane) {
      const body = $('.lane-body', D.lane);
      if (body) {
        const rb = body.getBoundingClientRect();
        if (D.y < rb.top + 40 && D.y > rb.top - 60) { body.scrollTop -= 8; moved = true; }
        else if (D.y > rb.bottom - 40) { body.scrollTop += 8; moved = true; }
      }
    }
    if (moved) { target(); raf = requestAnimationFrame(tick); }
  };
  const start = () => {
    D.started = true;
    const r = D.el.getBoundingClientRect();
    D.dx = D.x0 - r.left; D.dy = D.y0 - r.top;
    const g = D.el.cloneNode(true);
    g.classList.add('drag-ghost');
    g.style.width = r.width + 'px';
    if (D.type === 'lane') g.style.height = Math.min(r.height, 420) + 'px';
    el.appendChild(g);
    D.ghost = g;
    D.el.classList.add('drag-src');
    el.classList.add('dragging-on');
    try { el.setPointerCapture(D.pid); } catch (e) { /* */ }
  };
  const target = () => {
    clear();
    const g = D.ghost;
    g.style.transform = `translate(${D.x - D.dx}px, ${D.y - D.dy}px)`;
    const under = document.elementFromPoint(D.x, D.y);
    let lane = under && under.closest('.lane');
    const lanes = $$('.lane', board());
    if (!lane) {
      // Fuori dalle colonne: prende la più vicina in orizzontale.
      let bd = Infinity;
      for (const ln of lanes) { const rc = ln.getBoundingClientRect(); const dd = D.x < rc.left ? rc.left - D.x : D.x > rc.right ? D.x - rc.right : 0; if (dd < bd) { bd = dd; lane = ln; } }
    }
    if (!lane) return;
    if (D.type === 'lane') {
      const others = lanes.filter(x => x !== D.el);
      const before = others.find(x => { const rc = x.getBoundingClientRect(); return D.x < rc.left + rc.width / 2; });
      if (before) before.classList.add('lane-before'); else if (others.length) others[others.length - 1].classList.add('lane-after');
      D.target = { before: before ? before.dataset.lane : null, after: !before && others.length ? others[others.length - 1].dataset.lane : null };
      return;
    }
    D.lane = lane;
    lane.classList.add('drop-lane');
    const rows = $$('.lane-body > .task:not(.sub):not(.done)', lane).filter(x => x !== D.el);
    const before = rows.find(x => { const rc = x.getBoundingClientRect(); return D.y < rc.top + rc.height / 2; });
    if (before) before.classList.add('drop-before');
    else { const body = $('.lane-body', lane); if (body) body.classList.add('drop-end'); }
    D.target = { lane: lane.dataset.lane, before: before ? before.dataset.id : null };
  };
  el.addEventListener('pointerdown', e => {
    if (S.offline || D || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = e.target.closest('[data-a=drag],[data-a=lane-drag]');
    const mouse = e.pointerType === 'mouse';
    let type = null, src = null;
    if (h && h.dataset.a === 'lane-drag') { type = 'lane'; src = h.closest('.lane'); }
    else if (h) { type = 'task'; src = h.closest('.task'); }
    else if (mouse && app.desk && !e.target.closest('button,input,a,select,textarea')) {
      // Con il mouse si trascina anche dalla riga o dall'intestazione della colonna.
      const row = e.target.closest('.task.can-drag');
      const head = e.target.closest('.lane-h');
      if (row) { type = 'task'; src = row; } else if (head) { type = 'lane'; src = head.closest('.lane'); }
    }
    if (!type || !src) return;
    if (h) e.preventDefault();
    D = { type, el: src, id: type === 'lane' ? src.dataset.lane : src.dataset.id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, started: false, now: !!h };
    if (D.now) { start(); target(); }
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
    if (e && e.type === 'pointerup' && d.target && store.canWrite()) {
      if (d.type === 'lane') await dropLane(d.id, d.target);
      else await dropTask(d.id, d.target);
    }
    if (pendingRender) { pendingRender = false; app.render(); }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
async function dropTask(id, { lane, before }) {
  const t = store.get(id);
  if (!t || !lane) return;
  const sibs = store.children(lane, 'task').filter(x => !x.completed && x.id !== id);
  let sort;
  const i = before ? sibs.findIndex(x => x.id === before) : -1;
  if (i < 0) sort = sibs.length ? sibs[sibs.length - 1].sort + 1000 : 1000;
  else sort = i > 0 ? (sibs[i - 1].sort + sibs[i].sort) / 2 : sibs[i].sort - 1000;
  const moved = t.parent_id !== lane;
  if (!moved && laneMode(store.settings(), lane) !== 'manual') { toast('Questo elenco è ordinato in automatico: scegli «Ordine personale» dal menu ⋮ per riordinarlo a mano.'); return; }
  if (!moved && sort === t.sort) return;
  await store.batch([moved ? { id, sort, parent_id: lane } : { id, sort }]);
  if (moved) toast(`Spostata in «${title(store.get(lane))}»`, 'Annulla', () => store.batch([{ id, sort: t.sort, parent_id: t.parent_id }]));
}
async function dropLane(id, { before, after }) {
  const order = lists().map(l => l.id).filter(x => x !== id);
  let i = before ? order.indexOf(before) : after ? order.indexOf(after) + 1 : order.length;
  if (i < 0) i = order.length;
  order.splice(i, 0, id);
  const ops = [];
  order.forEach((lid, k) => { const l = store.get(lid); if (l && l.sort !== (k + 1) * 1000) ops.push({ id: lid, sort: (k + 1) * 1000 }); });
  if (ops.length) await store.batch(ops);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.defaultPrevented && app.desk && app.R && app.R.view === 'tasks' && app.R.task && !isOverlayOpen()) app.go({ task: null });
});

/** Attività ricorrente completata: crea subito la successiva (anche quando la completa Google Tasks). */
export function spawnRepeat(t) {
  if (!(t.d.repeat && t.d.repeat.every && t.d.repeat.every !== 'none') || isSub(t)) return null;
  // Riaperta e completata di nuovo: la successiva c'è già.
  if (store.all('task').some(x => x.d.prev === t.id)) return null;
  const base = (t.d.due && t.d.due.date) || isoDay(new Date());
  const due = { date: followingDate(base, t.d.repeat), time: t.d.due ? t.d.due.time : null };
  const nextId = uuid();
  const nd = { ...structuredClone(t.d), due, drawings: [], mail: null, g: null, prev: t.id };
  // L'azione del progetto o l'appuntamento del CRM riguardano solo questa volta.
  delete nd.pact; delete nd.appt;
  store.save(nextId, { kind: 'task', parent_id: t.parent_id, sort: t.sort + 0.5, d: nd, ...plainDue(due), completed: false });
  for (const s of subs(t.id)) store.save(uuid(), { kind: 'task', parent_id: nextId, sort: s.sort, d: { ...structuredClone(s.d), due: null, g: null }, completed: false });
  return nextId;
}

/** 3.18.1: un'attività nata da un'azione del progetto (d.pact) completata o riaperta cambia anche lo stato dell'azione. */
function pactDone(t, done) {
  // 3.18.2: prossimo passo del CRM fatto (o riaperto) da Attività.
  const ap = t && t.d && t.d.appt && store.get(t.d.appt);
  if (ap && store.alive(ap) && store.canWrite() && !!ap.d.nextDone !== done) store.update(ap.id, d => { d.nextDone = done; });
  const n = t && t.d && t.d.pact && store.get(t.d.pact);
  if (!n || !store.alive(n) || !store.canWrite()) return;
  const st = done ? 'done' : (n.d.st === 'done' ? 'todo' : n.d.st);
  if (st !== n.d.st) store.update(n.id, d => { d.st = st; });
}
export async function toggle(id) {
  if (!store.canWrite()) return;
  const t = store.get(id);
  if (!t) return;
  const was = t.completed;
  const ops = [{ id, completed: !was }];
  const nextId = was ? null : spawnRepeat(t);
  await store.batch(ops);
  pactDone(t, !was);
  if (!was) toast(nextId ? `Completata. Prossima: ${fmtDay(store.get(nextId).d.due.date)}` : 'Attività completata', 'Annulla', () => {
    store.batch([{ id, completed: false }]);
    pactDone(t, false);
    if (nextId) store.trash(nextId);
  });
}

async function removeTask(id) {
  if (!store.canWrite()) return;
  const t = store.get(id);
  if (!t) return;
  const n = subs(id).length;
  if (!await confirmDialog(`Eliminare «${title(t)}»?`, `${isSub(t) ? 'La sotto-attività' : 'L\'attività'}${n === 1 ? ' e la sua sotto-attività' : n ? ` e le sue ${n} sotto-attività` : ''} ${n ? 'vanno' : 'va'} nel cestino per 30 giorni.`, { ok: 'Elimina', danger: true })) return;
  await store.trash(id);
  if (app.R.task === id) app.go({ task: null });
  toast('Attività nel cestino', 'Annulla', () => store.restore(id));
}

async function newList() {
  if (!store.canWrite()) return;
  const r = await promptDialog('Nuova lista', { label: 'Nome', placeholder: 'Es. Lavoro', ok: 'Crea' });
  if (!r || !r.value) return;
  const id = store.create('list', null, { title: r.value });
  app.go({ list: id, task: null });
}
async function listMenu(id) {
  const l = store.get(id);
  if (!l) return;
  const mode = laneMode(store.settings(), id);
  const hidden = hiddenSet().has(id);
  const first = lists()[0];
  const a = await choose(title(l), [
    { html: '<span class="muted" style="font-size:12.5px;font-weight:700">Ordina per</span>', disabled: true, value: 'x' },
    ...Object.entries(SORTS).map(([k, v]) => ({ label: v.label, value: 'sort:' + k })),
    { sep: true },
    { label: 'Rinomina elenco', value: 'rename', icon: 'pen' },
    { label: 'Colore di sfondo', value: 'color', icon: 'hl' },
    { label: 'Elimina elenco', value: 'del', icon: 'trash', danger: true },
    { label: 'Sposta l\'elenco in prima posizione', value: 'first', icon: 'up', disabled: first && first.id === id },
    { label: hidden ? 'Mostra nella schermata' : 'Nascondi dalla schermata', value: 'hide', icon: 'panel' },
    { sep: true },
    ...(cals.feeds().length ? [{ label: cals.defaultOf(id) ? `Calendario predefinito: ${cals.defaultOf(id).name}` : 'Calendario predefinito', value: 'defcal', icon: 'cal' }] : []),
    ...(cals.writable(id).length ? [{ label: 'Nuovo appuntamento sul calendario', value: 'appt', icon: 'cal' }] : []),
    { label: 'Stampa elenco', value: 'print', icon: 'print' },
    { label: 'Elimina tutte le attività completate', value: 'clear', icon: 'check' },
  ], { current: 'sort:' + mode });
  if (!a || a === 'x') return;
  if (a === 'print') { printList(id); return; }
  if (a === 'defcal') { cals.chooseDefault(id); return; }
  if (a === 'appt') { cals.apptForm({ list: id }); return; }
  if (a === 'color') { pickLaneColor(id); return; }
  if (!store.canWrite()) return;
  if (a.startsWith('sort:')) store.update('settings', d => { d.sortTasks = d.sortTasks || {}; d.sortTasks[id] = a.slice(5); });
  if (a === 'rename') { const r = await promptDialog('Rinomina elenco', { label: 'Nome', value: title(l) }); if (r && r.value) store.update(id, d => { d.title = r.value; }); }
  if (a === 'first') { await dropLane(id, { before: first.id }); laneFocus = id; app.render(); }
  if (a === 'hide') setVisible(id, hidden);
  if (a === 'clear') {
    const done = store.children(id, 'task').filter(t => t.completed);
    if (!done.length) { toast('Nessuna attività completata.'); return; }
    if (await confirmDialog(`Eliminare ${done.length} attività completate?`, 'Vanno nel cestino per 30 giorni.', { ok: 'Elimina', danger: true })) {
      for (const t of done) await store.trash(t.id);
      toast('Completate eliminate.');
    }
  }
  if (a === 'del') {
    const n = store.children(id, 'task').length;
    if (await confirmDialog(`Eliminare l'elenco «${esc(title(l))}»?`, `L'elenco e le sue ${n} attività vanno nel cestino per 30 giorni.`, { ok: 'Elimina', danger: true })) {
      await store.trash(id);
      app.go({ list: null, task: null });
      toast('Elenco nel cestino', 'Annulla', () => store.restore(id));
    }
  }
}

// Stampa: le attività da fare (con sotto-attività, scadenze, tag e note) e quelle completate.
function printList(id) {
  const l = store.get(id);
  const w = window.open('', '_blank');
  if (!w) { toast('Il browser ha bloccato la finestra di stampa.'); return; }
  const { top } = laneData(l, true);
  const done = store.children(id, 'task').filter(t => t.completed);
  const row = (t, sub) => `<li class="${t.completed ? 'done' : ''} ${sub ? 'sub' : ''}"><b>${esc(title(t))}</b>${t.d.due && t.d.due.date ? ` <span class="m">· ${esc(fmtDay(t.d.due.date))}${t.d.due.time ? ' ' + esc(t.d.due.time) : ''}</span>` : ''}${t.d.star ? ' ★' : ''}${taskTagsOf(t.d).length ? ` <span class="m">${taskTagsOf(t.d).map(x => '#' + esc(x)).join(' ')}</span>` : ''}${t.d.notes ? `<div class="n">${esc(mdText(t.d.notes))}</div>` : ''}</li>`;
  const block = ts => ts.map(t => row(t) + subs(t.id).map(s => row(s, true)).join('')).join('');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(title(l))}</title><style>body{font:15px/1.5 system-ui;max-width:760px;margin:30px auto;padding:0 20px}ul{list-style:none;padding:0}li{padding:6px 0 6px 26px;border-bottom:1px solid #ddd;position:relative}li::before{content:"☐";position:absolute;left:0}li.done::before{content:"☑"}li.done b{text-decoration:line-through;color:#777}li.sub{margin-left:26px}.m{color:#666;font-size:13px}.n{color:#444;font-size:13px;white-space:pre-wrap}h2{font-size:16px;margin-top:28px}</style><h1>${esc(title(l))}</h1><ul>${block(top) || '<li>Nessuna attività da fare.</li>'}</ul>${done.length ? `<h2>Completate (${done.length})</h2><ul>${done.map(t => row(t)).join('')}</ul>` : ''}`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

// ---------- aggiunta rapida ----------
export function quickAdd(state = null, listId = null) {
  if (!store.canWrite()) return;
  const ls = lists();
  if (!ls.length) { newList(); return; }
  const cur = listId && store.get(listId) ? listId : currentList();
  const st = state || { title: '', date: F.due ? isoDay(new Date()) : null, star: F.star, tags: F.tag ? [F.tag] : [], list: cur };
  const el = sheet(`<h3>Nuova attività</h3><form>
    <input class="field-in" name="t" placeholder="Cosa devi fare?" value="${esc(st.title)}" autocomplete="off" enterkeyhint="done">
    <div class="chips" style="margin-top:10px;align-items:center;gap:8px">
      <button type="button" class="chip ${st.date ? 'today' : ''}" data-q="date" style="padding:7px 10px">${ic('cal')}${st.date ? esc(fmtDay(st.date)) : 'Data'}</button>
      <button type="button" class="chip" data-q="star" style="padding:7px 10px;${st.star ? 'color:var(--due)' : ''}">${ic('star')}${st.star ? 'Speciale' : 'Stella'}</button>
      <label class="chip" style="padding:3px 6px">${ic('list')}<select name="l" class="sel" style="border:0;background:transparent;min-height:30px;padding:2px">${ls.map(l => `<option value="${l.id}" ${l.id === st.list ? 'selected' : ''}>${esc(title(l))}</option>`).join('')}</select></label>
    </div>
    <p class="ok">Andrà nell'elenco «<b class="ln">${esc(title(store.get(st.list)))}</b>»${(st.tags || []).length ? ` con il tag ${st.tags.map(x => '#' + esc(x)).join(' ')}` : ''}.</p>
    <div class="row-end"><button type="button" class="btn ghost" data-close>Chiudi</button><button class="btn primary">Aggiungi</button></div></form>`);
  const f = $('form', el);
  const sync = () => { st.title = f.t.value; st.list = f.l.value; $('.ln', el).textContent = title(store.get(st.list)); };
  f.l.addEventListener('change', sync);
  f.t.addEventListener('input', sync);
  el.addEventListener('click', async e => {
    const q = e.target.closest('[data-q]');
    if (!q) return;
    sync();
    if (q.dataset.q === 'star') { st.star = !st.star; quickAdd(st); }
    if (q.dataset.q === 'date') { const d = await pickDate(st.date, 'Scadenza'); if (d !== undefined) st.date = d || null; quickAdd(st); }
  });
  f.addEventListener('submit', e => {
    e.preventDefault();
    sync();
    const t = st.title.trim();
    if (!t) return;
    const due = st.date ? { date: st.date, time: null } : null;
    const id = store.create('task', st.list, { title: t, notes: '', star: st.star, starredAt: st.star ? Date.now() : null, due, repeat: { every: 'none' }, tags: st.tags || [] }, { first: true, plain: plainDue(due) });
    laneFocus = st.list;
    toast(`Aggiunta a «${title(store.get(st.list))}»`, 'Apri', () => app.go({ view: 'tasks', list: st.list, task: id }));
    quickAdd({ title: '', date: F.due ? isoDay(new Date()) : null, star: st.star, tags: st.tags, list: st.list });
  });
  if (!('ontouchstart' in window) || state) setTimeout(() => f.t.focus(), 50);
}

// ---------- dettaglio ----------
let T = null;
const saveTitle = debounce((id, v) => { const it = store.get(id); if (it && it.d && it.d.title !== v) store.update(id, d => { d.title = v; }); }, 600);
export function flush() {
  if (!T) return;
  const ti = $('#dTitle', T.el);
  if (ti && T.titleDirty) saveTitle.flush(T.id, ti.value);
  if (T.editor) T.editor.flush();
}

export function renderDetail(el, id) {
  if (!el) { if (T) { flush(); T = null; } return; }
  const t = store.get(id);
  if (!t || !t.d) return;
  if (T && T.id === id && T.el === el && el.isConnected) { updateDetail(t); return; }
  if (T) flush();
  const ro = S.offline;
  el.innerHTML = `
    <div class="topbar">
      <button class="ib" data-a="back" data-only="phone" aria-label="Indietro">${ic('back')}</button>
      ${app.R.from === 'search' ? `<button class="btn ghost small" data-only="desk" data-a="to-search" style="margin-left:8px">${ic('back', 'sm')}Risultati</button>` : ''}
      <div class="grow" style="padding-left:6px"><button class="chip list needs-net" data-a="move" id="dList"></button></div>
      <button class="ib needs-net" data-a="to-top" aria-label="Sposta in cima" title="Sposta in cima">${ic('up')}</button>
      <button class="ib needs-net" data-a="to-bottom" aria-label="Sposta in fondo" title="Sposta in fondo">${ic('down')}</button>
      <button class="ib needs-net" data-a="star" id="dStar" aria-label="Speciale">${ic('star')}</button>
      <button class="ib needs-net" data-a="del" aria-label="Elimina">${ic('trash')}</button>
      <button class="ib" data-a="close" data-only="desk" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button>
    </div>
    <div class="scroll"><div class="form">
      ${ro ? '<div class="ro-note">Offline: sola lettura.</div>' : ''}
      <div id="dParent"></div>
      <textarea id="dTitle" class="title-in" rows="1" placeholder="Titolo" aria-label="Titolo attività" ${ro ? 'readonly' : ''}>${esc(t.d.title || '')}</textarea>
      <div id="dTools"></div>
      <div id="dNotes"></div>
      <div id="dMail"></div>
      <div class="frow">${ic('cal')}<div class="grow" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="datebtn needs-net" data-a="date" id="dDate"></button>
        <input class="time needs-net" type="time" id="dTime" aria-label="Ora">
        <button class="ib needs-net" data-a="clear-date" id="dClear" aria-label="Togli data">${ic('close', 'sm')}</button></div></div>
      <div class="frow">${ic('repeat')}<select id="dRepeat" aria-label="Ripeti" class="needs-net">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <label id="dEveryWrap" class="muted" style="font-size:13px">ogni <input type="number" min="1" max="99" id="dEvery" class="time" style="width:70px"></label></div>
      <div class="frow" id="dRespRow" style="align-items:flex-start">${ic('users')}<div class="grow tagedit pkresp"><span id="dRespChips"></span>
        <input type="text" id="dRespIn" class="needs-net" placeholder="Assegna a… (nome, azienda o email)" aria-label="Assegna a una persona" autocomplete="off" enterkeyhint="done" ${ro ? 'readonly' : ''}></div></div>
      <div class="frow" style="align-items:flex-start">${ic('tag')}<div class="grow tagedit"><span id="dTagChips"></span>
        <input type="text" id="dTagIn" class="needs-net" data-tagfield data-tagopts="dTagList" placeholder="Aggiungi tag" aria-label="Aggiungi tag" autocomplete="off" enterkeyhint="done" ${ro ? 'readonly' : ''}><datalist id="dTagList"></datalist></div></div>
      <div class="frow" id="dSubsRow" style="align-items:flex-start">${ic('sub')}<div class="grow"><div class="subs" id="dSubs"></div>
        <div class="subrow needs-net"><span class="mini"><span style="border-style:dashed"></span></span><input type="text" id="dNewSub" placeholder="Aggiungi sotto-attività" aria-label="Nuova sotto-attività"></div></div></div>
      <div class="frow" style="align-items:flex-start">${ic('link')}<div class="grow" id="dAtts"></div></div>
      <div class="frow" style="align-items:flex-start">${ic('sketch')}<div class="grow"><div class="sketches" id="dSketches"></div>
        <button class="linkbtn needs-net" data-a="draw">${ic('pen', 'sm')}Nuovo disegno</button></div></div>
      <div class="frow" id="dProjRow">${ic('proj')}<select id="dProj" class="needs-net" aria-label="Progetto collegato"></select><button class="ib" data-a="projopen2" id="dProjGo" aria-label="Apri il progetto" title="Apri il progetto">${ic('fwd', 'sm')}</button></div>
      <div class="frow" id="dPageRow">${ic('page')}<div class="grow" id="dPage"></div></div>
      <div class="frow muted" style="font-size:12.5px" id="dMeta"></div>
    </div></div>
    <div class="bottombar needs-net"><button class="btn primary" data-a="done" id="dDone"></button></div>`;
  const ed = new Editor($('#dNotes', el), {
    md: t.d.notes || '', small: true, readonly: ro, ownerId: id, placeholder: 'Aggiungi dettagli',
    onChange: md => { if (store.canWrite()) store.update(id, d => { d.notes = md; }); },
    onDraw: drawId => drawFor(id, drawId),
    onOpenRef: openRef,
  });
  $('#dTools', el).innerHTML = ro ? '' : toolbarHTML(true, 'inline');
  $$('.etools', el).forEach(b => ed.bindToolbar(b));
  T = { id, el, editor: ed };
  const ti = $('#dTitle', el);
  autosize(ti);
  ti.addEventListener('input', () => { autosize(ti); T.titleDirty = true; if (!S.offline) saveTitle(id, ti.value); });
  ti.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ed.focusEnd(); } });
  $('#dTime', el).addEventListener('change', e => setDue(id, { time: e.target.value || null }));
  $('#dProj', el).addEventListener('change', e => { if (store.canWrite()) store.update(id, d => { d.proj = e.target.value || null; }); });
  $('#dRepeat', el).addEventListener('change', e => { if (store.canWrite()) store.update(id, d => { d.repeat = { every: e.target.value, n: d.repeat && d.repeat.n || 1 }; if (e.target.value !== 'none' && !(d.due && d.due.date)) toast('Aggiungi una data: la ripetizione parte da lì.'); }); });
  $('#dEvery', el).addEventListener('change', e => { if (store.canWrite()) store.update(id, d => { d.repeat = { ...(d.repeat || { every: 'day' }), n: Math.max(1, Math.min(99, +e.target.value || 1)) }; }); });
  // 3.17.0: assegnazione a persone della rubrica unica (come nelle Riunioni): un nome nuovo apre il pop-up email e azienda.
  const respIn = $('#dRespIn', el);
  personInput(respIn, {
    onPick: n => { if (store.canWrite()) store.update(id, d => { d.resp = [...new Set([...(d.resp || []), n])]; }); setTimeout(() => respIn.focus(), 30); },
    exclude: () => new Set((store.get(id).d.resp || [])),
  });
  respIn.addEventListener('keydown', e => { if (e.key === 'Backspace' && !respIn.value && store.canWrite()) { const r = store.get(id).d.resp || []; if (r.length) store.update(id, d => { d.resp = r.slice(0, -1); }); } });
  $('#dRespChips', el).addEventListener('click', e => { const b = e.target.closest('[data-rmresp]'); if (b && store.canWrite()) { e.stopPropagation(); const i = +b.dataset.rmresp; store.update(id, d => { d.resp = (d.resp || []).filter((_, j) => j !== i); }); } });
  const tagIn = $('#dTagIn', el);
  const addTag = () => {
    const v = tagIn.value.split(',').map(normTag).filter(Boolean);
    tagIn.value = '';
    if (!v.length || !store.canWrite()) return;
    store.update(id, d => { d.tags = [...new Set([...(d.tags || []), ...v])]; });
  };
  tagIn.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !tagIn.value && store.canWrite()) { const tg = store.get(id).d.tags || []; if (tg.length) store.update(id, d => { d.tags = tg.slice(0, -1); }); }
  });
  tagIn.addEventListener('change', () => { if (tagIn.value && allTagCounts().some(([x]) => x === normTag(tagIn.value))) addTag(); });
  tagIn.addEventListener('blur', addTag);
  $('#dNewSub', el).addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v || !store.canWrite()) return;
    store.create('task', id, { title: v, notes: '', repeat: { every: 'none' } });
    e.target.value = '';
  });
  el.onclick = e => { if (attClick(e, id, openRef)) return; onDetailClick(e, id); };
  bindDropZone(el, () => id);
  el.onchange = e => {
    const inp = e.target.closest('.subrow input[type=text][data-id]');
    if (inp && store.canWrite()) { const v = inp.value.trim(); if (v) store.update(inp.dataset.id, d => { d.title = v; }); }
  };
  updateDetail(t);
}

function updateDetail(t) {
  const el = T.el;
  const d = t.d;
  const l = listOf(t);
  const sub = isSub(t);
  $('#dList', el).innerHTML = `${ic('list')}${esc(l ? title(l) : '')}`;
  $('#dStar', el).classList.toggle('on', !!d.star);
  $('#dStar', el).style.color = d.star ? 'var(--due)' : '';
  $('#dParent', el).innerHTML = sub ? `<button class="linkbtn" data-a="parent">${ic('back', 'sm')}Sotto-attività di «${esc(title(store.get(t.parent_id)))}»</button>` : '';
  const ti = $('#dTitle', el);
  if (document.activeElement !== ti && ti.value !== (d.title || '')) { ti.value = d.title || ''; autosize(ti); }
  if (T.editor && !el.contains(document.activeElement) && d.notes !== T.editor.md) T.editor.setMd(d.notes || '');
  T.editor.setReadonly(S.offline);
  const db = $('#dDate', el);
  db.textContent = d.due && d.due.date ? fmtDay(d.due.date, true) : 'Aggiungi data';
  db.classList.toggle('empty', !(d.due && d.due.date));
  $('#dTime', el).value = d.due && d.due.time ? d.due.time : '';
  $('#dTime', el).hidden = !(d.due && d.due.date);
  $('#dClear', el).hidden = !(d.due && d.due.date);
  const rep = (d.repeat && d.repeat.every) || 'none';
  $('#dRepeat', el).value = rep;
  $('#dEveryWrap', el).hidden = rep === 'none';
  $('#dEvery', el).value = (d.repeat && d.repeat.n) || 1;
  $('#dRepeat', el).closest('.frow').hidden = sub;
  $('#dMail', el).innerHTML = d.mail ? mailCard(d.mail) : '';
  const ah = attsHTML(t);
  if ($('#dAtts', el)._h !== ah) { $('#dAtts', el).innerHTML = ah; $('#dAtts', el)._h = ah; }
  const rh = respChips(d.resp || [], { ro: S.offline });
  if ($('#dRespChips', el)._h !== rh) { $('#dRespChips', el).innerHTML = rh; $('#dRespChips', el)._h = rh; }
  // Tag: quelli aggiunti qui si tolgono con la ×; gli #hashtag vengono dal testo.
  const own = d.tags || [];
  const fromText = taskTagsOf({ title: d.title, notes: d.notes }).filter(x => !own.includes(x));
  $('#dTagChips', el).innerHTML = own.map(x => `<span class="chip tag" data-a="tagcolor" data-tag="${esc(x)}" title="Tocca per il colore"${tc(x)}>#${esc(x)}<button class="needs-net" data-a="tag-rm" data-tag="${esc(x)}" aria-label="Togli il tag ${esc(x)}">${ic('close')}</button></span>`).join('')
    + fromText.map(x => `<span class="chip tag" data-a="tagcolor" data-tag="${esc(x)}" title="Dal testo dell'attività · tocca per il colore"${tc(x)}>#${esc(x)}</span>`).join('');
  $('#dTagList', el).innerHTML = allTagCounts().filter(([x]) => !own.includes(x)).map(([x]) => `<option value="${esc(x)}">`).join('');
  // Sotto-attività: riordinabili, con scadenza propria, promuovibili (punto 33).
  $('#dSubsRow', el).hidden = sub;
  if (!sub) {
    const ks = subs(t.id);
    $('#dSubs', el).innerHTML = ks.map((k, i) => `<div class="subrow ${k.completed ? 'done' : ''}">
      <button class="mini needs-net" data-a="sub-check" data-id="${k.id}" aria-label="Completa"><span>${ic('check')}</span></button>
      <input type="text" value="${esc(k.d.title)}" data-id="${k.id}" aria-label="Sotto-attività" ${S.offline ? 'readonly' : ''}>
      ${k.d.due && k.d.due.date ? dueChip(k.d) : ''}
      <button class="ib needs-net" data-a="sub-menu" data-id="${k.id}" data-i="${i}" aria-label="Azioni sotto-attività" style="width:36px;height:36px">${ic('more')}</button></div>`).join('');
  }
  const sk = $('#dSketches', el);
  const ids = (d.drawings || []).filter(x => store.get(x));
  if (sk.dataset.ids !== ids.join(',')) {
    sk.dataset.ids = ids.join(',');
    sk.innerHTML = ids.map(x => `<img data-draw="${x}" alt="Disegno">`).join('');
    for (const img of $$('img', sk)) store.getDrawing(img.dataset.draw).then(dd => drawingToBlobURL(dd, { maxW: 220, scale: 1 })).then(u => { img.src = u; }).catch(() => { img.alt = 'Non disponibile'; });
  }
  const pg = d.page && store.get(d.page);
  $('#dPageRow', el).hidden = !pg;
  // Progetto collegato: solo per le attività principali (le sotto-attività seguono la loro attività).
  const pj = $('#dProj', el), projs = store.all('project').sort(store.bySort);
  $('#dProjRow', el).hidden = sub || (!projs.length && !d.proj);
  const psig = JSON.stringify([d.proj || '', projs.map(x => [x.id, x.d.title])]);
  if (pj._s !== psig && document.activeElement !== pj) {
    pj._s = psig;
    pj.innerHTML = `<option value="">Nessun progetto</option>${projs.map(x => `<option value="${x.id}" ${x.id === d.proj ? 'selected' : ''}>${esc(x.d.title || 'Senza titolo')}</option>`).join('')}`;
  }
  $('#dProjGo', el).hidden = !(d.proj && store.get(d.proj));
  $('#dPage', el).innerHTML = pg ? `<button class="linkbtn" data-a="open-page">${ic('page', 'sm')}${esc(title(pg))}${!store.alive(pg) ? ' (nel cestino)' : ''}</button>` : '';
  $('#dMeta', el).textContent = `Creata ${fmtWhen(t.created_at)}${byClaude(t) ? ' da Claude' : ''} · modificata ${fmtWhen(t.updated_at)}`;
  $('#dDone', el).textContent = t.completed ? 'Segna come da fare' : 'Segna come completata';
}

// «Sposta in cima / in fondo»: tra le attività da fare dello stesso elenco (o della stessa attività madre).
async function moveEnd(id, top) {
  const t = store.get(id);
  if (!t || !store.canWrite()) return;
  const sibs = store.children(t.parent_id, 'task').filter(x => !x.completed && x.id !== id);
  if (!sibs.length) return;
  const sort = top ? sibs[0].sort - 1000 : sibs[sibs.length - 1].sort + 1000;
  if ((top && t.sort < sibs[0].sort) || (!top && t.sort > sibs[sibs.length - 1].sort)) { toast(top ? 'È già in cima.' : 'È già in fondo.'); return; }
  await store.batch([{ id, sort }]);
  const l = listOf(t);
  if (!isSub(t) && l && laneMode(store.settings(), l.id) !== 'manual') toast(`Fatto. L'elenco però è ordinato per «${SORTS[laneMode(store.settings(), l.id)].label.toLowerCase()}»: scegli «Ordine personale» dal menu ⋮ per vederlo.`);
  else toast(top ? 'Spostata in cima' : 'Spostata in fondo');
}

async function setDue(id, patch) {
  if (!store.canWrite()) return;
  const t = store.get(id);
  const due = { ...(t.d.due || {}), ...patch };
  const nd = due.date ? due : null;
  await store.save(id, { d: { ...structuredClone(t.d), due: nd }, ...plainDue(nd) });
  scheduleLocalReminders();
}

async function onDetailClick(e, id) {
  const b = e.target.closest('[data-a]');
  if (!b || b.closest('#dNotes')) return;
  const t = store.get(id);
  switch (b.dataset.a) {
    case 'back': history.state && history.state.znk ? history.back() : app.go({ task: null }); break;
    case 'projopen2': if (t && t.d.proj) app.go({ view: 'projects', proj: t.d.proj }); break;
    case 'close': app.go({ task: null }); break;
    case 'to-top': case 'to-bottom': moveEnd(id, b.dataset.a === 'to-top'); break;
    case 'tagcolor': pickTagColor(b.dataset.tag).then(ok => ok && app.render()); break;
    case 'tag-rm': if (store.canWrite()) store.update(id, d => { d.tags = (d.tags || []).filter(x => x !== b.dataset.tag); }); break;
    case 'to-search': app.go({ view: 'search', task: null, from: null }); break;
    case 'star': if (store.canWrite()) store.update(id, d => { d.star = !d.star; d.starredAt = d.star ? Date.now() : null; }); break;
    case 'del': removeTask(id); break;
    case 'done': toggle(id); break;
    case 'parent': app.go({ task: t.parent_id }); break;
    case 'open-page': openRef('page/' + t.d.page); break;
    case 'date': { const d = await pickDate(t.d.due && t.d.due.date); if (d !== undefined) setDue(id, d ? { date: d } : { date: null, time: null }); break; }
    case 'clear-date': setDue(id, { date: null, time: null }); break;
    case 'move': {
      if (!store.canWrite() || isSub(t)) { if (isSub(t)) toast('Sposta l\'attività principale, oppure promuovi prima la sotto-attività.'); return; }
      const to = await choose('Sposta in', lists().map(l => ({ label: title(l), value: l.id, icon: 'list' })), { current: t.parent_id });
      if (to && to !== t.parent_id) { await store.batch([{ id, parent_id: to, sort: store.nextSort(to, 'task', true) }]); app.go({ list: to }); toast(`Spostata in «${title(store.get(to))}»`); }
      break;
    }
    case 'draw': {
      const did = await drawFor(id, null);
      if (did) store.update(id, d => { d.drawings = [...(d.drawings || []), did]; });
      break;
    }
    case 'sub-check': toggle(b.dataset.id); break;
    case 'sub-menu': subMenu(id, b.dataset.id); break;
  }
  const img = e.target.closest('img[data-draw]');
  if (img) {
    const a = await choose('Disegno', [{ label: 'Apri e modifica', value: 'edit', icon: 'pen' }, { label: 'Togli dall\'attività', value: 'rm', icon: 'trash', danger: true }]);
    if (a === 'edit') { const did = await drawFor(id, img.dataset.draw); if (did) { $('#dSketches', T.el).dataset.ids = ''; updateDetail(store.get(id)); } }
    if (a === 'rm' && store.canWrite() && await confirmDialog('Togliere il disegno?', 'Il disegno va nel cestino per 30 giorni.', { ok: 'Togli', danger: true })) { store.update(id, d => { d.drawings = (d.drawings || []).filter(x => x !== img.dataset.draw); }); store.trash(img.dataset.draw); }
  }
}

async function subMenu(parentId, sid) {
  const k = store.get(sid);
  const ks = subs(parentId);
  const i = ks.findIndex(x => x.id === sid);
  const a = await choose(title(k), [
    { label: k.d.due && k.d.due.date ? `Scadenza: ${fmtDay(k.d.due.date)}` : 'Aggiungi scadenza', value: 'date', icon: 'cal' },
    { label: 'Apri i dettagli', value: 'open', icon: 'fwd' },
    { label: 'Sposta su', value: 'up', icon: 'up', disabled: i === 0 },
    { label: 'Sposta giù', value: 'down', icon: 'down', disabled: i === ks.length - 1 },
    { label: 'Promuovi ad attività', value: 'promote', icon: 'tasks' },
    { label: 'Elimina', value: 'del', icon: 'trash', danger: true },
  ]);
  if (!a) return;
  if (a === 'open') { app.go({ task: sid }); return; }
  if (!store.canWrite()) return;
  if (a === 'date') { const d = await pickDate(k.d.due && k.d.due.date); if (d !== undefined) setDue(sid, d ? { date: d } : { date: null, time: null }); }
  if (a === 'up' || a === 'down') { const j = i + (a === 'up' ? -1 : 1); store.batch([{ id: sid, sort: ks[j].sort }, { id: ks[j].id, sort: k.sort }]); }
  if (a === 'promote') { const l = listOf(store.get(parentId)); await store.batch([{ id: sid, parent_id: l.id, sort: store.get(parentId).sort + 1 }]); toast('Ora è un\'attività della lista.'); }
  if (a === 'del') removeTask(sid);
}

// ---------- promemoria creati dal dispositivo (con il titolo, finché l'app è aperta) ----------
let remT = [];
export function scheduleLocalReminders() {
  remT.forEach(clearTimeout); remT = [];
  if (!('Notification' in window) || Notification.permission !== 'granted' || !store.settings().notify) return;
  const now = Date.now();
  for (const t of store.all('task')) {
    if (t.completed || !t.remind_at) continue;
    const at = new Date(t.remind_at).getTime();
    if (at <= now || at - now > 864e5) continue;
    remT.push(setTimeout(async () => {
      const cur = store.get(t.id);
      if (!cur || cur.completed || !S.space) return;
      const reg = await navigator.serviceWorker.getRegistration();
      const opts = { body: cur.d.due && cur.d.due.time ? `Alle ${cur.d.due.time}` : 'In scadenza oggi', tag: 'znk-' + t.id, icon: undefined, data: { task: t.id } };
      if (reg) reg.showNotification(cur.d.title || 'Attività in scadenza', opts); else new Notification(cur.d.title || 'Attività in scadenza', opts);
    }, at - now));
  }
}
store.onChange(debounce(scheduleLocalReminders, 2000));
export { pad };
