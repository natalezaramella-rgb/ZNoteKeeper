// Calendari Google e Microsoft dentro le Attività (3.33.0).
//
// Ogni calendario si collega con il suo link iCal di sola lettura e mostra gli appuntamenti nell'elenco scelto.
// Gli appuntamenti NON diventano attività: restano solo in memoria, si rileggono dal calendario ogni 10 minuti e
// spariscono 4 ore dopo la fine. Il sito fa da ponte per scaricare il file (vedi ZNK_CalFeed) e non conserva nulla.
// Per scrivere si manda un invito per email alla casella del calendario; finché l'appuntamento non torna dal link
// lo si mostra «in arrivo», con i dati tenuti nell'elemento cifrato 'calfeeds':
//   { feeds: [{ id, name, url, list, days, email }],
//     sent: { uid: { f, seq, at, t, s, e, all, place, desc, gone } } }   s, e = ISO; tolti 4 ore dopo la fine
//
// Calendario predefinito di un elenco: def = { listId: { f, since } }. Le attività con data di quell'elenco vanno sul
// calendario come inviti; in sent hanno in più { task, ok, off }: ok = il calendario ha mostrato l'ora mandata (da lì in
// poi un'ora diversa è uno spostamento fatto sul calendario), off = sincronizzazione spenta lasciando l'evento.
import { api, isOffline } from './api.js';
import * as store from './store.js';
import { S } from './store.js';
import { $, esc, sheet, closeOverlay, confirmDialog, choose, toast, isoDay, parseDay, fmtDay, dayDiff, fmtWhen, pad } from './ui.js';
import { ic } from './icons.js';
import { app } from './ctx.js';
import { uuid } from './crypto.js';
import { mdText } from './md.js';

const ID = 'calfeeds';
export const KEEP = 4 * 3600000; // un appuntamento finito resta visibile 4 ore
const EVERY = 10 * 60000, RETRY = 3 * 60000, SETTLE = 24 * 3600000;
const DAYS = [[1, 'Solo oggi e domani'], [7, 'Prossimi 7 giorni'], [14, 'Prossimi 14 giorni'], [30, 'Prossimi 30 giorni'], [90, 'Prossimi 3 mesi']];

const state = () => { const it = store.get(ID); return (it && store.alive(it) && it.d) || {}; };
export const feeds = () => state().feeds || [];
const feed = id => feeds().find(f => f.id === id);
const sentAll = () => state().sent || {};
const listAlive = id => { const l = id && store.get(id); return l && l.kind === 'list' && store.alive(l) ? l : null; };
const canSave = () => !S.offline && !app.readonly;
export const writable = listId => feeds().filter(f => f.email && listAlive(f.list) && (!listId || f.list === listId));
async function patch(fn) {
  const d = structuredClone(state());
  d.feeds = d.feeds || []; d.sent = d.sent || {}; d.def = d.def || {};
  fn(d);
  await store.save(ID, { kind: 'settings', parent_id: null, sort: 0, d });
}

// ---------- lettura ----------
const DATA = new Map(); // id → { url, cal, at, err, memo }
let lib = null;         // calics.js: si carica solo se c'è almeno un calendario
let running = false, lastSig = '';

async function load(url) {
  lib = lib || await import('./calics.js');
  const r = await api('POST', 'cal/feed', { url }, { quiet: true });
  try { return lib.parseIcs(r.ics); } catch (e) { throw new Error('Il calendario è arrivato, ma non riesco a leggerlo.'); }
}
export async function refresh(force = false) {
  if (running || !S.space || S.offline) return;
  running = true;
  const space = S.space;
  try {
    await Promise.all(feeds().map(async f => {
      let x = DATA.get(f.id);
      if (x && x.url === f.url && !force && Date.now() - x.at < (x.err ? RETRY : EVERY)) return;
      if (!x || x.url !== f.url) x = { url: f.url, cal: null, at: 0, err: '', memo: null };
      let cal = x.cal, err = '';
      try { cal = await load(f.url); } catch (e) { err = isOffline(e) ? 'Nessuna connessione.' : e.message; }
      if (S.space !== space || !feed(f.id) || feed(f.id).url !== f.url) return; // bloccata o cambiata nel frattempo
      DATA.set(f.id, { url: f.url, cal, at: Date.now(), ok: err ? x.ok : Date.now(), err, memo: null });
    }));
    if (S.space === space) await prune();
  } finally { running = false; }
  if (S.space === space) { repaint(); paintDialog(); }
}
/** Gli inviti finiti da 4 ore non servono più. */
async function prune() {
  if (!canSave()) return;
  const now = Date.now();
  const old = Object.entries(sentAll()).filter(([, r]) => new Date(r.e) - 0 + KEEP < now || !feed(r.f)).map(([u]) => u);
  if (old.length) await patch(d => { for (const u of old) delete d.sent[u]; });
}
/** Ridisegna solo se è cambiato qualcosa: arrivi, inizio, fine, sparizione dopo 4 ore. */
function repaint() {
  const sig = feeds().map(f => f.id + ':' + visible(f.list).filter(o => o.f === f.id).map(o => [o.key, +o.start, +o.end, o.title, o.place, phase(o), o.wait].join('|')).join(';')).join('\n') + isoDay(new Date());
  if (sig !== lastSig) { lastSig = sig; store.emit(); }
}
/** Dal controllo periodico dell'app (ogni 25 secondi). */
export function tick(synced = false) {
  if (!feeds().length) return;
  repaint();
  refresh().then(() => synced && syncTasks()).catch(e => console.warn('calendari', e));
}
/** Letti (o almeno provati) tutti i calendari collegati: prima gli appuntamenti sono incompleti. */
export const ready = () => feeds().every(f => { const x = DATA.get(f.id); return x && x.url === f.url; });
export function forget() { DATA.clear(); lastSig = ''; pushErr = ''; pushWait = 0; }

/** Appuntamenti di un calendario nell'intervallo, con sopra gli inviti mandati e non ancora tornati dal link. */
function occs(f, from, to) {
  const x = DATA.get(f.id);
  const cal = x && x.url === f.url && x.cal;
  const k = +from + '-' + +to;
  let base = [];
  if (cal && lib) {
    if (!x.memo || x.memo.k !== k) x.memo = { k, list: lib.occurrences(cal, from, to) };
    base = x.memo.list.map(o => ({ ...o, f: f.id, key: `ap:${f.id}:${o.uid}:${o.rid}` }));
  }
  const now = Date.now();
  for (const [uid, r] of Object.entries(sentAll())) {
    // L'attività sincronizzata si vede già da sola: niente doppione, nemmeno se lo stesso evento sta in un altro calendario.
    if (r.task && !r.gone && (!r.off || taskAlive(r.task))) {
      const own = r.f === f.id;
      base = base.filter(o => o.uid !== uid && !(own && !o.rec && o.title === r.t && slot(o) === slot(r)));
      continue;
    }
    if (r.gone && now - r.at < SETTLE) base = base.filter(o => o.uid !== uid);
    if (r.f !== f.id) continue;
    const s = new Date(r.s), e = new Date(r.e), fresh = now - r.at < SETTLE;
    // Alcuni calendari cambiano il codice dell'invito: allora valgono titolo e ora.
    const hit = base.find(o => o.uid === uid) || base.find(o => !o.rec && o.title === r.t && +o.start === +s);
    if (r.gone) { if (hit && fresh) base = base.filter(o => o !== hit); continue; }
    if (hit) {
      hit.mine = uid;
      if (!fresh || (+hit.start === +s && +hit.end === +e && hit.title === r.t && hit.place === (r.place || ''))) continue;
      base = base.filter(o => o !== hit); // aggiornamento appena mandato: il link ha ancora i dati vecchi
    } else if (cal && cal.uids.has(uid) && !fresh) continue; // spostato sul calendario, fuori da questo intervallo
    if (s < to && e > from) base.push({ f: f.id, key: `ap:${f.id}:${uid}:`, uid, rid: '', mine: uid, wait: fresh ? 'new' : 'late', start: s, end: e, all: !!r.all, title: r.t, place: r.place || '', desc: r.desc || '', rec: false });
  }
  return base;
}
const byStart = (a, b) => a.start - b.start || a.title.localeCompare(b.title, 'it');
const hourOf = t => { const d = new Date(t); d.setMinutes(0, 0, 0); return d; };
/** Appuntamenti da mostrare ora in un elenco: dai non finiti (o finiti da meno di 4 ore) ai prossimi giorni scelti. */
export function visible(listId) {
  const now = Date.now();
  const out = [];
  for (const f of feeds()) {
    if (!f.list || f.list !== listId) continue;
    const to = parseDay(isoDay(new Date())); to.setDate(to.getDate() + (f.days || 7) + 1);
    out.push(...occs(f, hourOf(now - KEEP - 3600000), to).filter(o => +o.end + KEEP > now));
  }
  return out.sort(byStart);
}
/** Per il calendario mensile: tutti gli appuntamenti dell'intervallo, tranne quelli finiti da più di 4 ore. */
export function between(from, to) {
  const now = Date.now();
  const out = [];
  for (const f of feeds()) if (listAlive(f.list)) out.push(...occs(f, from, to).filter(o => +o.end + KEEP > now));
  return out.sort(byStart);
}
export const listOfAppt = o => { const f = feed(o.f); return f ? f.list : null; };
/** Tutti gli elenchi con almeno un calendario collegato. */
export const feedLists = () => [...new Set(feeds().map(f => f.list))].filter(listAlive);

// ---------- testo ----------
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const phase = o => { const n = Date.now(); return n >= +o.end && +o.end > +o.start ? 'done' : n >= +o.start ? (+o.end === +o.start ? 'done' : 'now') : 'next'; };
const lastDayOf = o => isoDay(new Date(o.all || +o.end > +o.start ? +o.end - 1 : +o.end));
export function whenText(o, long = false) {
  const a = isoDay(o.start), b = lastDayOf(o);
  if (o.all) return a === b ? `${fmtDay(a, long)}, tutto il giorno` : `${fmtDay(a, long)} – ${fmtDay(b, long)}`;
  if (+o.end === +o.start) return `${fmtDay(a, long)} ${hm(o.start)}`;
  return a === b || +o.end - +o.start < 12 * 3600000 ? `${fmtDay(a, long)} ${hm(o.start)}–${hm(o.end)}` : `${fmtDay(a, long)} ${hm(o.start)} – ${fmtDay(b, long)} ${hm(o.end)}`;
}
/** Giorni toccati dall'appuntamento (per il calendario mensile). */
export function daysOf(o) {
  const out = [], last = lastDayOf(o);
  for (let d = parseDay(isoDay(o.start)); isoDay(d) <= last && out.length < 400; d.setDate(d.getDate() + 1)) out.push(isoDay(d));
  return out;
}
export const timeOf = o => o.all ? '' : hm(o.start);
export const dueSoon = o => dayDiff(isoDay(o.start)) <= 1;
export const hay = o => [o.title, o.place, o.desc, (feed(o.f) || {}).name || ''].join(' ');
const waitChip = o => o.wait === 'new' ? `<span class="chip" title="Invito mandato: comparirà sul calendario appena lo riceve">${ic('mail')}in arrivo sul calendario</span>`
  : o.wait === 'late' ? `<span class="chip late" title="Il calendario non mostra ancora questo appuntamento">${ic('mail')}non risulta sul calendario</span>` : '';

export function rowHTML(o) {
  const f = feed(o.f) || {}, p = phase(o);
  return `<div class="appt ${p}" data-a="appt" data-id="${esc(o.key)}" role="button" tabindex="0">
    <span class="apic">${ic('cal')}</span>
    <div class="body"><div class="t">${esc(o.title)}</div>
      <div class="chips"><span class="chip ${p === 'now' || (p === 'next' && dayDiff(isoDay(o.start)) === 0) ? 'today' : ''}">${ic('clock')}${esc(whenText(o))}</span>${p === 'now' ? '<span class="chip today">in corso</span>' : p === 'done' ? '<span class="chip">concluso</span>' : ''}${o.rec ? `<span class="chip" title="Si ripete">${ic('repeat')}</span>` : ''}${o.place ? `<span class="chip">${ic('pin')}${esc(o.place)}</span>` : ''}${waitChip(o)}<span class="chip" title="Calendario">${esc(f.name || 'Calendario')}</span></div></div>
  </div>`;
}
export const byKey = key => { for (const l of feedLists()) { const o = visible(l).find(x => x.key === key); if (o) return o; } return null; };

// ---------- dettaglio ----------
const linkify = t => esc(t).replace(/https:\/\/[^\s<>"']+?(?=(?:&(?:gt|lt|quot|#39);|[).,;]?(?:\s|$)))/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
/** Le descrizioni possono arrivare in HTML: qui serve solo il testo, con gli indirizzi dei link. */
function plain(t) {
  if (!/<[a-z][^>]*>/i.test(t)) return t;
  const doc = new DOMParser().parseFromString(t.replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '$&\n'), 'text/html');
  doc.querySelectorAll('a[href^="https://"]').forEach(a => { if (!a.textContent.includes(a.getAttribute('href'))) a.append(' ' + a.getAttribute('href') + ' '); });
  doc.querySelectorAll('style,script').forEach(x => x.remove());
  return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
}
export function openAppt(o) {
  const f = feed(o.f);
  if (!f) return;
  const desc = plain(o.desc);
  const edit = o.mine && f.email && !o.rec;
  const el = sheet(`<h3>${esc(o.title)}</h3><div class="apdet">
      <div class="frow">${ic('clock')}<div class="grow">${esc(whenText(o, true))}${o.rec ? ' · si ripete' : ''}</div></div>
      ${o.place ? `<div class="frow">${ic('pin')}<div class="grow">${linkify(o.place)}</div></div>` : ''}
      <div class="frow">${ic('cal')}<div class="grow">${esc(f.name)}${waitChip(o) ? ` ${waitChip(o)}` : ''}</div></div>
      ${desc ? `<div class="apdesc">${linkify(desc)}</div>` : ''}
      ${o.wait === 'late' ? `<p class="hint">Apri l'email dell'invito in ${esc(f.email)} e accettala: alcune caselle aggiungono gli inviti solo dopo la risposta.</p>` : ''}
      <p class="hint">${edit ? 'Le modifiche partono come invito aggiornato alla casella del calendario.' : 'Per modificarlo aprilo nel suo calendario: da qui si possono cambiare solo gli appuntamenti creati con ZNoteKeeper.'} Sparisce da solo 4 ore dopo la fine.</p></div>
    <div class="row-end">${edit ? '<button class="btn danger needs-net" data-x="del">Annulla appuntamento</button><button class="btn ghost needs-net" data-x="edit">Modifica</button>' : ''}<button class="btn primary" data-close>Chiudi</button></div>`, { label: 'Appuntamento' });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]');
    if (!b || !store.canWrite()) return;
    if (b.dataset.x === 'edit') { apptForm({ o }); return; }
    if (!await confirmDialog(`Annullare «${o.title}»?`, `L'annullamento parte per email a ${esc(f.email)}.`, { ok: 'Annulla appuntamento', cancel: 'Indietro', danger: true })) return;
    try { await send(f, { ...fromOcc(o), uid: o.mine }, true); toast('Annullamento mandato al calendario.'); } catch (err) { toast(err.message); }
  });
}

// ---------- scrittura: invito per email ----------
const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const fromOcc = o => ({ t: o.title, s: o.start.toISOString(), e: o.end.toISOString(), all: o.all, place: o.place, desc: plain(o.desc) });
async function send(f, r, gone = false) {
  const old = r.uid && sentAll()[r.uid];
  const uid = r.uid || `${uuid()}@znotekeeper`;
  const seq = old ? old.seq + 1 : 0;
  const day = d => isoDay(d).replace(/-/g, '');
  const s = new Date(r.s), e = new Date(r.e);
  const res = await api('POST', 'cal/invite', { method: gone ? 'cancel' : 'request', to: f.email, uid, seq, title: r.t, place: r.place || '', desc: r.desc || '', all: !!r.all, start: r.all ? day(s) : utc(s), end: r.all ? day(e) : utc(e) });
  await patch(d => { d.sent[uid] = { f: f.id, seq, at: Date.now(), t: r.t, s: r.s, e: r.e, all: !!r.all, place: r.place || '', desc: r.desc || '', ...(r.task ? { task: r.task } : {}), ...(gone ? { gone: 1 } : {}) }; if (res.from) d.from = res.from; });
  repaint();
  return res;
}

/** Nuovo appuntamento, o modifica di uno creato qui ({ o }). */
export function apptForm({ o = null, list = null, date = null } = {}) {
  if (!store.canWrite()) return;
  const ws = o ? [feed(o.f)] : writable();
  if (!ws.length) { toast('Per creare appuntamenti indica la casella email in uno dei calendari collegati.'); openDialog(); return; }
  const sel = (ws.find(f => f.list === list) || ws[0]).id;
  let s, e;
  if (o) { s = o.start; e = o.all ? new Date(o.end.getFullYear(), o.end.getMonth(), o.end.getDate() - 1) : o.end; } else {
    s = date ? parseDay(date) : new Date();
    if (date) s.setHours(9, 0, 0, 0); else s.setHours(s.getHours() + 1, 0, 0, 0);
    e = new Date(+s + 3600000);
  }
  const el = sheet(`<h3>${o ? 'Modifica appuntamento' : 'Nuovo appuntamento'}</h3><form class="apform">
    <input class="field-in" name="t" maxlength="250" placeholder="Titolo" aria-label="Titolo" value="${esc(o ? o.title : '')}" autocomplete="off">
    <label class="flab" for="apF">Calendario</label><select class="field-in" id="apF" name="f" ${o ? 'disabled' : ''}>${ws.map(f => `<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
    <label class="apall"><input type="checkbox" name="all" ${o && o.all ? 'checked' : ''}> Tutto il giorno</label>
    <div class="apwhen"><span>Dal</span><input class="field-in" type="date" name="sd" aria-label="Giorno di inizio" value="${isoDay(s)}" required><input class="field-in" type="time" name="st" aria-label="Ora di inizio" value="${o && o.all ? '09:00' : hm(s)}">
      <span>al</span><input class="field-in" type="date" name="ed" aria-label="Giorno di fine" value="${isoDay(e)}" required><input class="field-in" type="time" name="et" aria-label="Ora di fine" value="${o && o.all ? '10:00' : hm(e)}"></div>
    <input class="field-in" name="place" maxlength="500" placeholder="Luogo o link della riunione" aria-label="Luogo" value="${esc(o ? o.place : '')}" autocomplete="off">
    <textarea class="field-in" name="desc" maxlength="5000" placeholder="Descrizione" aria-label="Descrizione">${esc(o ? plain(o.desc) : '')}</textarea>
    <p class="hint">Parte un invito per email a <b class="apto"></b>. L'email non è cifrata.</p>
    <div class="err" role="alert"></div>
    <div class="row-end"><button type="button" class="btn ghost" data-close>Chiudi</button><button class="btn primary">${o ? 'Manda la modifica' : 'Manda al calendario'}</button></div></form>`, { label: 'Appuntamento' });
  const fm = $('form', el);
  const sync = () => { $('.apto', el).textContent = (feed(fm.f.value) || {}).email || ''; fm.classList.toggle('allday', fm.all.checked); };
  sync();
  // Spostando l'inizio, la fine lo segue con la stessa durata.
  const at = (d, t) => { const x = parseDay(d); const [h, m] = (t || '00:00').split(':').map(Number); x.setHours(h, m, 0, 0); return x; };
  let prev = at(fm.sd.value, fm.st.value);
  fm.addEventListener('change', ev => {
    sync();
    if ((ev.target === fm.sd || ev.target === fm.st) && fm.sd.value && fm.ed.value) {
      const n = at(fm.sd.value, fm.st.value), end = new Date(+at(fm.ed.value, fm.et.value) + (n - prev));
      fm.ed.value = isoDay(end); fm.et.value = hm(end); prev = n;
    }
  });
  fm.addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = m => { $('.err', el).textContent = m; };
    const f = feed(fm.f.value), all = fm.all.checked, t = fm.t.value.trim();
    if (!t) { err('Scrivi un titolo.'); return; }
    if (!fm.sd.value || !fm.ed.value || (!all && (!fm.st.value || !fm.et.value))) { err('Completa giorno e ora.'); return; }
    const a = at(fm.sd.value, all ? '' : fm.st.value), b = at(fm.ed.value, all ? '' : fm.et.value);
    if (all) b.setDate(b.getDate() + 1);
    if (b <= a) { err('La fine deve essere dopo l\'inizio.'); return; }
    if (+b < Date.now()) { err('L\'appuntamento è già finito: controlla la data.'); return; }
    fm.classList.add('busy');
    try {
      await send(f, { t, s: a.toISOString(), e: b.toISOString(), all, place: fm.place.value.trim(), desc: fm.desc.value.trim(), uid: o ? o.mine : null });
      closeOverlay();
      toast(o ? 'Modifica mandata al calendario.' : 'Invito mandato: comparirà sul calendario appena lo riceve.');
    } catch (x) { err(x.message); fm.classList.remove('busy'); }
  });
}

// ---------- calendario predefinito di un elenco: sincronizzazione delle attività con data ----------
const QUIET = 40000, BATCH = 8; // si aspetta che la modifica sia finita, e si mandano pochi inviti per volta
const ME = uuid();
let pushing = false, pushErr = '', pushWait = 0;
const taskAlive = id => { const t = store.get(id); return t && t.kind === 'task' && store.alive(t) ? t : null; };
/** Calendario predefinito dell'elenco, o null. */
export const defaultOf = listId => { const x = (state().def || {})[listId]; const f = x && feed(x.f); return f && f.email ? f : null; };
const linkOf = id => Object.entries(sentAll()).find(([, r]) => r.task === id && !r.gone);
const hidClaude = t => t.d.by === 'claude' && !store.settings().showClaudeTasks;
/** L'attività come evento: solo titolo e data. Senza ora = tutto il giorno; con l'ora dura un'ora (o quanto sul calendario). */
function asEvent(t, r) {
  const due = t.d.due;
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due.date || '')) return null;
  const s = parseDay(due.date), all = !due.time;
  if (!all) { const [h, m] = due.time.split(':').map(Number); s.setHours(h, m, 0, 0); }
  const e = all ? new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1) : new Date(+s + (r && !r.all ? new Date(r.e) - new Date(r.s) : 3600000));
  return { t: mdText(t.d.title || '').replace(/\s+/g, ' ').trim().slice(0, 250) || 'Senza titolo', s: s.toISOString(), e: e.toISOString(), all, place: '', desc: '' };
}
const slot = x => x.all ? 'g' + isoDay(new Date(x.s || x.start)) : 'h' + +new Date(x.s || x.start);

/** Prima ciò che dice il calendario (spostati, eliminati), poi gli inviti da mandare. */
async function syncTasks() {
  if (pushing || !S.space || !canSave()) return;
  if (!Object.keys(state().def || {}).length && !Object.values(sentAll()).some(r => r.task)) return;
  pushing = true;
  const space = S.space;
  try {
    await pull();
    if (S.space !== space || Date.now() < pushWait) return;
    const ops = todo();
    if (!ops.length) return;
    const lease = state().lease;
    if (lease && lease.by !== ME && Date.now() - lease.at < 90000) return; // ci sta pensando un altro dispositivo
    await patch(d => { d.lease = { by: ME, at: Date.now() }; });
    for (const op of ops.slice(0, BATCH)) {
      if (S.space !== space || !canSave()) return;
      await send(op.f, op.r, op.gone);
    }
    pushErr = '';
  } catch (e) {
    pushErr = isOffline(e) ? '' : e.message;
    pushWait = Date.now() + 10 * 60000;
    paintDialog();
  } finally { pushing = false; }
}
async function pull() {
  const now = Date.now(), upd = {}, moved = [];
  for (const [uid, r] of Object.entries(sentAll())) {
    if (!r.task || r.gone || r.off) continue;
    const x = DATA.get(r.f), t = taskAlive(r.task);
    if (!x || !x.cal || x.err || x.at < r.at || !t) continue;
    const o = lib.single(x.cal, uid);
    if (!o) { if (r.ok && +new Date(r.e) > now) upd[uid] = { gone: 'cal' }; continue; } // tolto dal calendario: l'attività resta
    if (slot(o) === slot(r)) { if (!r.ok) upd[uid] = { ok: 1 }; continue; }
    const mine = asEvent(t, r);
    if (!r.ok || !mine || slot(mine) !== slot(r)) continue; // il link è in ritardo, o vince la modifica fatta qui
    upd[uid] = { s: o.start.toISOString(), e: o.end.toISOString(), all: o.all };
    moved.push([t.id, { ...t.d.due, date: isoDay(o.start), time: o.all ? null : hm(o.start) }]);
  }
  if (!Object.keys(upd).length) return;
  await patch(d => { for (const u of Object.keys(upd)) if (d.sent[u]) Object.assign(d.sent[u], upd[u]); });
  const { plainDue } = await import('./tasks.js');
  for (const [id, due] of moved) { const d = structuredClone(store.get(id).d); d.due = due; await store.save(id, { d, ...plainDue(due) }); }
}
function todo() {
  const now = Date.now(), out = [], def = state().def || {};
  const settled = t => now - new Date(t.updated_at || 0) > QUIET;
  for (const [uid, r] of Object.entries(sentAll())) {
    if (!r.task || r.gone || r.off || +new Date(r.e) < now) continue;
    const t = store.get(r.task), f = feed(r.f);
    if (!f || !f.email || (t && !settled(t))) continue;
    const dead = !t || !!t.deleted_at;
    if (!dead && (t.completed || !t.d)) continue; // fatta: sul calendario resta com'era
    const ev = dead ? null : asEvent(t, r);
    if (!ev || (def[t.parent_id] || {}).f !== r.f) out.push({ f, r: { ...r, uid }, gone: true });
    else if (slot(ev) !== slot(r) || ev.t !== r.t) out.push({ f, r: { ...ev, uid, task: t.id } });
  }
  for (const [lid, x] of Object.entries(def)) {
    const f = defaultOf(lid);
    if (!f || !listAlive(lid)) continue;
    for (const t of store.children(lid, 'task')) {
      if (t.completed || !settled(t) || hidClaude(t) || linkOf(t.id)) continue;
      const ev = asEvent(t);
      if (!ev || +new Date(ev.e) < now) continue;
      const old = Object.values(sentAll()).filter(r => r.task === t.id);
      // Tolta dal calendario: torna solo se qui cambia data. Le attività di prima, solo se chieste.
      if (old.some(r => r.gone === 'cal' && slot(r) === slot(ev))) continue;
      if (x.since && !old.length && new Date(t.created_at) < x.since) continue;
      // Codice ricavato dall'attività: se due dispositivi la mandano insieme, sul calendario resta una sola.
      const uid = `${t.id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40)}-${ev.s.slice(0, 10).replace(/-/g, '')}-${old.length}@znotekeeper`;
      out.push({ f, r: { ...ev, uid, task: t.id } });
    }
  }
  return out;
}
/** Segno sulla riga dell'attività che sta anche sul calendario. */
export function taskChip(id) {
  if (!feeds().length) return '';
  const l = linkOf(id), f = l && !l[1].off && feed(l[1].f);
  return f ? `<span class="chip" title="Sincronizzata con il calendario ${esc(f.name)}">${ic('cal')}${esc(f.name)}</span>` : '';
}
/** Sceglie (o toglie) il calendario predefinito di un elenco. */
export async function chooseDefault(listId) {
  if (!store.canWrite()) return;
  const l = listAlive(listId), cur = defaultOf(listId), ws = feeds().filter(f => f.email);
  if (!l) return;
  if (!ws.length) { toast('Prima collega un calendario e indica la sua casella email.'); openDialog(); return; }
  const a = await choose(`Calendario predefinito di «${l.d.title || 'Senza titolo'}»`, [...ws.map(f => ({ label: f.name, value: f.id, icon: 'cal' })), { label: 'Nessuno', value: '-', icon: 'close' }],
    { current: cur ? cur.id : '-', text: 'Le attività con data di questo elenco vanno anche su quel calendario, con un invito per email. Partono titolo e data, non cifrati; le note restano qui.' });
  if (!a || a === (cur ? cur.id : '-')) return;
  if (cur && a === '-') {
    const n = Object.values(sentAll()).filter(r => r.task && !r.gone && !r.off && r.f === cur.id && (store.get(r.task) || {}).parent_id === listId && +new Date(r.e) > Date.now()).length;
    const k = n ? await choose('Spegnere la sincronizzazione?', [{ label: `Lascia sul calendario ${n === 1 ? 'l\'evento già mandato' : `i ${n} eventi già mandati`}`, value: 'keep' }, { label: 'Toglili anche dal calendario', value: 'del', danger: true }]) : 'keep';
    if (!k) return;
    await patch(d => { delete d.def[listId]; if (k === 'keep') for (const r of Object.values(d.sent)) if (r.task && !r.gone && r.f === cur.id && (store.get(r.task) || {}).parent_id === listId) r.off = 1; });
    toast('Sincronizzazione spenta.');
  } else {
    const f = feed(a), n = store.children(listId, 'task').filter(t => { const ev = !t.completed && !hidClaude(t) && asEvent(t); return ev && +new Date(ev.e) > Date.now(); }).length;
    const k = n ? await choose(`Mandare anche le attività già presenti?`, [{ label: `Sì, manda ${n === 1 ? 'quella con data futura' : `le ${n} con data futura`} (un'email ciascuna)`, value: 'all' }, { label: 'No, solo quelle nuove', value: 'new' }], { text: `Calendario ${esc(f.name)}, casella ${esc(f.email)}.` }) : 'new';
    if (!k) return;
    await patch(d => { d.def[listId] = { f: a, since: k === 'new' ? Date.now() : 0 }; for (const r of Object.values(d.sent)) if (r.off && r.f === a && (store.get(r.task) || {}).parent_id === listId) delete r.off; });
    toast(`«${l.d.title || 'Senza titolo'}» è sincronizzato con ${f.name}: gli inviti partono entro un minuto circa.`);
  }
  pushWait = 0; pushErr = '';
  store.emit(); paintDialog();
}

// ---------- calendari collegati ----------
let dlg = null;
const kindOf = u => /google\.com\//.test(u) ? 'Google' : 'Microsoft';
/** Corregge gli errori più comuni nel link incollato. */
function cleanUrl(u) {
  u = u.trim().replace(/^webcals?:\/\//i, 'https://');
  if (/^https:\/\/outlook\.[^?]*\.html$/i.test(u)) u = u.replace(/\.html$/i, '.ics');
  return u;
}
/** Il codice nel link di Google è l'indirizzo della casella (calendario principale) o di un calendario secondario. */
function googleId(u) { const m = u.match(/\/calendar\/ical\/([^/]+)\//); try { return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; } }
const secondary = u => /@(group\.(v\.)?calendar|import\.calendar)\.google\.com$/i.test(googleId(u));

export function settingsHTML() {
  const l = feeds(), bad = l.filter(f => (DATA.get(f.id) || {}).err || !listAlive(f.list)).length;
  return `<div class="srow">${ic('cal')}<div class="grow"><div class="lab">Calendari nelle Attività</div><div class="hint">${l.length ? `${l.length === 1 ? 'Un calendario collegato' : `${l.length} calendari collegati`}: ${esc(l.map(f => f.name).join(', '))}.${bad ? ' <b>Uno o più calendari hanno un problema: apri per vedere.</b>' : ''}` : 'Mostra negli elenchi gli appuntamenti di calendari Google e Microsoft, con il link di condivisione.'}</div></div><button class="btn ${l.length ? 'ghost' : 'primary'} small" data-a="calfeeds">${l.length ? 'Gestisci' : 'Collega'}</button></div>`;
}
function listBody() {
  const l = feeds();
  return `<h3>Calendari collegati</h3>
    ${l.length ? l.map(f => {
      const x = DATA.get(f.id) || {}, li = listAlive(f.list);
      const st = !li ? '<span class="bad">L\'elenco non c\'è più: scegline un altro.</span>' : x.err ? `<span class="bad">${esc(x.err)}</span>` : x.ok ? `Letto ${esc(fmtWhen(new Date(x.ok).toISOString()))}` : 'Carico…';
      return `<button type="button" class="bitem" data-feed="${f.id}"><span class="grow"><b>${esc(f.name)}</b><small>${kindOf(f.url)}${li ? ` · elenco «${esc(li.d.title || 'Senza titolo')}»` : ''} · ${f.email ? 'lettura e nuovi appuntamenti' : 'sola lettura'}</small><small>${st}</small></span>${ic('fwd', 'sm')}</button>`;
    }).join('') : '<p class="muted">Collega uno o più calendari Google e Microsoft con il loro link: gli appuntamenti compaiono nell\'elenco di attività che scegli e spariscono 4 ore dopo la fine.</p>'}
    ${pushErr ? `<p class="bad">Invito non partito: ${esc(pushErr)} Riprovo tra qualche minuto.</p>` : ''}
    ${l.some(f => f.email) ? `<h4>Elenchi sincronizzati</h4><p class="hint">Le attività con data di un elenco possono andare da sole sul suo calendario predefinito.</p>
      ${store.all('list').sort(store.bySort).map(x => { const d = defaultOf(x.id); return `<button type="button" class="bitem" data-def="${x.id}"><span class="grow"><b>${esc(x.d.title || 'Senza titolo')}</b><small>${d ? `sincronizzato con ${esc(d.name)}` : 'nessun calendario predefinito'}</small></span>${ic('fwd', 'sm')}</button>`; }).join('')}` : ''}
    <div class="row-end">${l.length ? `<button class="btn ghost needs-net" data-x="now">Aggiorna ora</button>` : ''}<button class="btn ghost needs-net" data-x="new">${ic('plus', 'sm')}Collega calendario</button><button class="btn primary" data-close>Fatto</button></div>`;
}
function paintDialog() { if (dlg && dlg.isConnected) dlg.innerHTML = listBody(); }
export function openDialog(done) {
  const el = sheet('<div class="bdlg"></div>', { label: 'Calendari collegati', onClose: () => { dlg = null; if (done) done(); } });
  dlg = $('.bdlg', el);
  paintDialog();
  dlg.addEventListener('click', e => {
    const f = e.target.closest('[data-feed]'), b = e.target.closest('[data-x]');
    const df = e.target.closest('[data-def]');
    if (df) chooseDefault(df.dataset.def).then(() => openDialog(done));
    if (f) feedForm(feed(f.dataset.feed), done);
    if (b && b.dataset.x === 'new') feedForm(null, done);
    if (b && b.dataset.x === 'now') { b.disabled = true; refresh(true).catch(() => {}); }
  });
  refresh().catch(() => {});
}
function feedForm(f, done) {
  if (!store.canWrite()) return;
  const lists = store.all('list').sort(store.bySort);
  const el = sheet(`<div class="bdlg"><h3>${f ? esc(f.name) : 'Collega un calendario'}</h3><form>
    <label class="flab" for="cfU">Link del calendario (iCal)</label>
    <input class="field-in" id="cfU" name="url" value="${esc(f ? f.url : '')}" placeholder="https://…/basic.ics oppure …/calendar.ics" autocomplete="off" spellcheck="false">
    <details class="bdir" ${f ? '' : 'open'}><summary>Dove trovo il link</summary>
      <p class="hint"><b>Google</b> (dal computer): calendar.google.com › Impostazioni › scegli il calendario a sinistra › Integra calendario › <b>Indirizzo segreto in formato iCal</b>.</p>
      <p class="hint"><b>Microsoft</b> (Outlook sul web): Impostazioni › Calendario › Calendari condivisi › Pubblica un calendario › scegli «Può visualizzare tutti i dettagli» › Pubblica › copia il link <b>ICS</b>.</p>
      <p class="hint">Chi ha il link legge il calendario: qui resta cifrato tra i tuoi dati. Se manca, l'azienda che gestisce l'account ha spento la condivisione.</p></details>
    <label class="flab" for="cfN">Nome</label><input class="field-in" id="cfN" name="name" maxlength="80" value="${esc(f ? f.name : '')}" placeholder="Vuoto = il nome del calendario" autocomplete="off">
    <label class="flab" for="cfL">Mostra gli appuntamenti nell'elenco</label><select class="field-in" id="cfL" name="list">${lists.map(l => `<option value="${l.id}" ${f && f.list === l.id ? 'selected' : ''}>${esc(l.d.title || 'Senza titolo')}</option>`).join('')}<option value="+" ${lists.length ? '' : 'selected'}>Nuovo elenco con il nome del calendario</option></select>
    <label class="flab" for="cfD">Quanto avanti</label><select class="field-in" id="cfD" name="days">${DAYS.map(([v, l]) => `<option value="${v}" ${v === ((f && f.days) || 7) ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="cfmail"><label class="flab" for="cfE">Casella email del calendario (per creare appuntamenti da qui)</label><input class="field-in" id="cfE" name="email" type="email" maxlength="190" value="${esc((f && f.email) || '')}" placeholder="Vuoto = sola lettura" autocomplete="off">
      <p class="hint">I nuovi appuntamenti partono come invito per email a questa casella e finiscono nel suo calendario principale.</p></div>
    <p class="hint cfsec" hidden>È un calendario secondario di Google: gli inviti arrivano solo in quello principale, quindi resta in sola lettura.</p>
    <div class="err" role="alert"></div>
    <div class="row-end">${f ? '<button type="button" class="btn danger" data-x="del">Scollega</button>' : ''}<button type="button" class="btn ghost" data-x="back">Indietro</button><button class="btn primary">${f ? 'Salva' : 'Collega'}</button></div></form></div>`, { label: 'Calendario' });
  const fm = $('form', el);
  const sync = () => {
    const u = cleanUrl(fm.url.value), sec = secondary(u), id = googleId(u);
    $('.cfmail', el).hidden = sec; $('.cfsec', el).hidden = !sec;
    if (!f && !fm.email.value && !sec && /^[^@\s]+@[^@\s]+\.[a-z]+$/i.test(id)) fm.email.value = id;
  };
  fm.url.addEventListener('input', sync);
  sync();
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === 'back') { openDialog(done); return; }
    if (!await confirmDialog(`Scollegare «${f.name}»?`, 'I suoi appuntamenti non compaiono più nelle Attività. Il calendario non cambia.', { ok: 'Scollega', danger: true })) { openDialog(done); return; }
    await patch(d => { d.feeds = d.feeds.filter(x => x.id !== f.id); for (const u of Object.keys(d.sent)) if (d.sent[u].f === f.id) delete d.sent[u]; for (const l of Object.keys(d.def)) if (d.def[l].f === f.id) delete d.def[l]; });
    DATA.delete(f.id); repaint(); openDialog(done);
  });
  fm.addEventListener('submit', async e => {
    e.preventDefault();
    const err = m => { $('.err', el).textContent = m; fm.classList.remove('busy'); };
    const url = cleanUrl(fm.url.value), email = secondary(url) ? '' : fm.email.value.trim();
    if (!/^https:\/\//i.test(url)) { err('Incolla il link del calendario.'); return; }
    if (!/\.ics(\?|$)/i.test(url)) { err('Questo non è il link iCal: deve finire con «.ics». Segui le istruzioni in «Dove trovo il link».'); return; }
    if (feeds().some(x => x.url === url && (!f || x.id !== f.id))) { err('Questo calendario è già collegato.'); return; }
    err(''); fm.classList.add('busy');
    try {
      let cal = null;
      if (!f || f.url !== url) cal = await load(url);
      const name = fm.name.value.trim() || (cal && cal.name) || (f && f.name) || `Calendario ${kindOf(url)}`;
      const list = fm.list.value === '+' ? store.create('list', null, { title: name }) : fm.list.value;
      const id = f ? f.id : uuid();
      const v = { id, name: name.slice(0, 80), url, list, days: +fm.days.value, email };
      await patch(d => { const i = d.feeds.findIndex(x => x.id === id); if (i < 0) d.feeds.push(v); else d.feeds[i] = v; });
      if (cal) DATA.set(id, { url, cal, at: Date.now(), ok: Date.now(), err: '', memo: null });
      repaint(); openDialog(done);
      if (email && (!f || !f.email)) toast('Calendario collegato. Nei nuovi appuntamenti l\'invito arriva alla casella indicata.');
    } catch (x) { err(x.message); }
  });
}
