// CRM › Oggi, Agenda (appuntamenti e visite) e Opportunità (con righe di prodotti, progetti e righe libere).
// Tutto personale e cifrato come il resto dello spazio (kind 'appt' e 'opp').
import { ic } from './icons.js';
import { $, $$, esc, sheet, closeOverlay, confirmDialog, promptDialog, toast, choose } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import * as people from './people.js';
import { ro, go, norm, num, eur, eur2, fmtN, kEur, nid, addrOf, mapsUrl, coSections, coBadges, ctSections } from './crm-core.js';
import { products, prodLabel, priceFor, listsFor } from './crm-catalog.js';
import { sGet, ready as sharedReady } from './crm-shared.js';
import { plainDue, spawnRepeat } from './tasks.js';

// ---------- costanti e aiuti ----------
export const STAGES = [['Nuova', 's3'], ['Qualificata', 's6'], ['Offerta', 's4'], ['Trattativa', 's1'], ['Vinta', 's2'], ['Persa', 'muted']];
const WON = 4, LOST = 5;
const DEF_PROB = [10, 25, 40, 60, 100, 0];
export const TYPES = [['visita', 'Visita', 'pin'], ['tel', 'Telefonata', 'call'], ['video', 'Videochiamata', 'meet'], ['altro', 'Altro', 'cal']];
const FREQ_CAT = { A: 30, B: 60, C: 90 };
const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const MM = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => iso(new Date());
const pday = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = pday(s); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((pday(b) - pday(a)) / 864e5);
export const fdate = s => s ? `${pad(pday(s).getDate())}/${pad(pday(s).getMonth() + 1)}/${pday(s).getFullYear()}` : '—';
const fday = s => { const d = pday(s); return `${GG[d.getDay()]} ${d.getDate()} ${MM[d.getMonth()]}`; };
const coName = id => people.coName(id) || 'Azienda non più in rubrica';
const coOf = id => { const c = store.get(id); return c && store.alive(c) ? c : null; };

export const appts = () => store.all('appt').sort((a, b) => (a.d.date + (a.d.time || '99')).localeCompare(b.d.date + (b.d.time || '99')));
export const opps = () => store.all('opp');
const projects = () => store.all('project').sort((a, b) => (a.d.title || '').localeCompare(b.d.title || '', 'it'));

export const lineTot = l => Math.round((+l.qty || 0) * (+l.price || 0) * (100 - (+l.disc || 0))) / 100;
export const oppValue = o => (o.d.lines || []).length ? (o.d.lines || []).reduce((a, l) => a + lineTot(l), 0) : (+o.d.est || 0);
export const oppYear = o => +String(o.d.dc || o.d.due || o.created_at || todayIso()).slice(0, 4);
export const isOpen = o => (o.d.stage || 0) < WON;
const kindOf = o => { const L = o.d.lines || []; if (!L.length) return 'generica'; const n = { p: 'prodotti', j: 'progetti', g: 'righe libere' }; return [...new Set(L.map(l => n[l.t]))].join(' + '); };

/** Frequenza di visita di un'azienda (giorni): la sua, oppure quella della categoria. */
export const freqOf = c => +c.d.freq || FREQ_CAT[c.d.cat] || 0;
const visitsOf = coId => appts().filter(a => a.d.co === coId && a.d.st === 'done' && (a.d.type || 'visita') === 'visita');
export const lastVisit = coId => { const v = visitsOf(coId); return v.length ? v[v.length - 1].d.date : null; };
const nextAppt = coId => appts().find(a => a.d.co === coId && a.d.st !== 'done' && a.d.st !== 'cancel' && a.d.date >= todayIso());
/** Giorni di ritardo sulla frequenza (>0 = da visitare), null se non si segue. */
export function overdue(c) {
  const f = freqOf(c); if (!f) return null;
  const lv = lastVisit(c.id);
  const since = lv ? daysBetween(lv, todayIso()) : 9999;
  return since - f;
}
export function toVisit() {
  return people.companies().map(c => ({ c, late: overdue(c), lv: lastVisit(c.id), next: nextAppt(c.id) })).filter(x => x.late !== null && x.late > 0 && !x.next).sort((a, b) => b.late - a.late);
}
// ---------- 3.18.2: il «Prossimo passo» di visite e appuntamenti è anche un'attività nell'elenco «CRM» ----------
function crmList() {
  const ls = store.all('list');
  const l = ls.find(x => x.d && x.d.crmList) || ls.find(x => norm(x.d && x.d.title) === 'crm');
  return l ? l.id : store.create('list', null, { title: 'CRM', crmList: true });
}
const nextTitle = d => { const co = d.co ? people.coName(d.co) : ''; return (d.next || 'Ricontattare') + (co ? ' · ' + co : ''); };
const nextNotes = d => { const co = d.co ? people.coName(d.co) : ''; const ty = (TYPES.find(x => x[0] === d.type) || TYPES[0])[1]; return `Prossimo passo da: ${ty} del ${fdate(d.date)}${d.title ? ` («${d.title}»)` : ''}.${co ? `\nAzienda: ${co}.` : ''}`; };
/** Crea, aggiorna o toglie l'attività del prossimo passo di un appuntamento. */
export function syncNextTask(id) {
  const a = store.get(id);
  if (!a || !store.canWrite()) return;
  const d = a.d || {};
  const t = d.ntask ? store.get(d.ntask) : null;
  const want = store.alive(a) && (String(d.next || '').trim() || d.nextDate) && d.st !== 'cancel';
  if (!want) {
    if (t && store.alive(t) && !t.completed) store.trash(t.id);
    if (d.ntask && store.alive(a)) store.update(id, x => { delete x.ntask; delete x.ntt; });
    return;
  }
  const due = d.nextDate ? { date: d.nextDate } : null, title = nextTitle(d), done = !!d.nextDone;
  if (!t || !store.alive(t)) {
    if (t) return; // eliminata a mano in Attività: non si ricrea
    const tid = store.create('task', crmList(), { title, notes: nextNotes(d), star: false, due, repeat: { every: 'none' }, tags: [], appt: id, co: d.co || '' },
      { first: true, plain: { ...plainDue(due), ...(done ? { completed: true } : {}) } });
    store.update(id, x => { x.ntask = tid; x.ntt = title; });
    return;
  }
  const nd = { ...t.d };
  if (t.d.title === (d.ntt ?? t.d.title) && t.d.title !== title) nd.title = title; // un titolo cambiato a mano in Attività resta
  if (JSON.stringify(t.d.due || null) !== JSON.stringify(due)) nd.due = due;
  if ((t.d.co || '') !== (d.co || '')) nd.co = d.co || '';
  if (JSON.stringify(nd) !== JSON.stringify(t.d)) store.save(t.id, { d: nd, ...plainDue(due) });
  if (!!t.completed !== done) { if (done) spawnRepeat(store.get(t.id)); store.batch([{ id: t.id, completed: done }]); }
  if (d.ntt !== title) store.update(id, x => { x.ntt = title; });
}
/** All'avvio: i prossimi passi aperti senza attività la ricevono. */
export function syncAllNextTasks() {
  if (!store.canWrite()) return 0;
  let n = 0;
  for (const a of store.all('appt')) if (!a.d.ntask && !a.d.nextDone && (String(a.d.next || '').trim() || a.d.nextDate) && a.d.st !== 'cancel') { syncNextTask(a.id); n++; }
  return n;
}
/** Da riprendere: prossimi passi scaduti, opportunità oltre l'obiettivo o ferme da 30 giorni. */
export function followUps() {
  const t = todayIso(), out = [];
  const all = appts();
  for (const a of all) {
    if (a.d.st !== 'done' || !a.d.nextDate || a.d.nextDate > addDays(t, 3) || a.d.nextDone) continue;
    if (all.some(b => b.d.co === a.d.co && b !== a && b.d.date > a.d.date && b.d.st !== 'cancel')) continue;
    out.push({ kind: 'appt', id: a.id, co: a.d.co, t: a.d.next || 'Ricontattare', s: `prossimo passo della ${(TYPES.find(x => x[0] === a.d.type) || TYPES[0])[1].toLowerCase()} del ${fdate(a.d.date)}`, late: daysBetween(a.d.nextDate, t) });
  }
  for (const o of opps().filter(isOpen)) {
    if (o.d.due && o.d.due < t) out.push({ kind: 'opp', id: o.id, co: o.d.co, t: `${o.d.title || 'Opportunità'} oltre la data obiettivo`, s: `${STAGES[o.d.stage || 0][0]} · obiettivo ${fdate(o.d.due)}`, late: daysBetween(o.d.due, t), v: oppValue(o) });
    else {
      const last = [o.updated_at.slice(0, 10), ...all.filter(a => a.d.opp === o.id).map(a => a.d.date)].sort().pop();
      const idle = daysBetween(last, t);
      if (idle > 30) out.push({ kind: 'opp', id: o.id, co: o.d.co, t: `${o.d.title || 'Opportunità'} ferma in «${STAGES[o.d.stage || 0][0]}»`, s: `nessuna attività da ${idle} giorni`, late: 0, v: oppValue(o) });
    }
  }
  return out.sort((a, b) => b.late - a.late);
}

// ---------- appuntamenti ----------
export function newAppt(extra = {}) {
  if (ro()) return;
  const co = extra.co ? coOf(extra.co) : null;
  const d = { co: '', ct: '', title: '', type: 'visita', date: todayIso(), time: '', dur: 60, addr: co ? addrOf(co.d) : '', st: 'plan', outcome: '', next: '', nextDate: '', opp: '', ...extra };
  editAppt(null, d);
}
export function editAppt(id, d0) {
  const it = id ? store.get(id) : null;
  const d = structuredClone(it ? it.d : d0);
  const dis = ro() ? ' disabled' : '';
  const ctOpts = co => people.peopleOf(co).map(p => `<option value="${p.ct.id}"${d.ct === p.ct.id ? ' selected' : ''}>${esc(p.ct.d.name)}${p.role ? ' · ' + esc(p.role) : ''}</option>`).join('');
  const opOpts = co => opps().filter(o => o.d.co === co && (isOpen(o) || o.id === d.opp)).map(o => `<option value="${o.id}"${d.opp === o.id ? ' selected' : ''}>${esc(o.d.title || 'Opportunità')}</option>`).join('');
  const done = d.st === 'done';
  const s = sheet(`<h3>${it ? (done ? 'Visita' : 'Appuntamento') : (done ? 'Registra visita' : 'Nuovo appuntamento')}</h3>
    <div class="cgrid">
      <label class="cfield wide"><span>Azienda</span><input class="field-in" id="apCo" list="apCos" value="${esc(d.co ? coName(d.co) : '')}" placeholder="Cliente" autocomplete="off"${dis}></label>
      <datalist id="apCos">${people.companies().map(c => `<option value="${esc(c.d.name)}">`).join('')}</datalist>
      <label class="cfield"><span>Tipo</span><select class="field-in" id="apTy"${dis}>${TYPES.map(([k, l]) => `<option value="${k}"${d.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="cfield"><span>Persona</span><select class="field-in" id="apCt"${dis}><option value="">—</option>${d.co ? ctOpts(d.co) : ''}</select></label>
      <label class="cfield"><span>Data</span><input class="field-in" type="date" id="apD" value="${esc(d.date)}"${dis}></label>
      <label class="cfield"><span>Ora</span><input class="field-in" type="time" id="apH" value="${esc(d.time || '')}"${dis}></label>
      <label class="cfield"><span>Durata (min)</span><input class="field-in" type="number" id="apDur" value="${esc(d.dur || 60)}" min="5" step="5"${dis}></label>
      <label class="cfield"><span>Opportunità</span><select class="field-in" id="apOp"${dis}><option value="">—</option>${d.co ? opOpts(d.co) : ''}</select></label>
      <label class="cfield wide"><span>Oggetto</span><input class="field-in" id="apT" value="${esc(d.title || '')}" placeholder="es. Presentazione listino"${dis}></label>
      <label class="cfield wide"><span>Indirizzo</span><input class="field-in" id="apA" value="${esc(d.addr || '')}"${dis}></label>
      <div class="cfield wide apdone"${done ? '' : ' hidden'}>
        <label class="cfield"><span>Esito</span><textarea class="field-in" id="apO" rows="3"${dis}>${esc(d.outcome || '')}</textarea></label>
        <div class="cgrid"><label class="cfield"><span>Prossimo passo</span><input class="field-in" id="apN" value="${esc(d.next || '')}" placeholder="es. Inviare offerta"${dis}></label>
        <label class="cfield"><span>Entro il</span><input class="field-in" type="date" id="apND" value="${esc(d.nextDate || '')}"${dis}></label></div>
      </div>
    </div>
    <div class="row-btns">${it && !ro() ? '<button class="btn ghost" data-del style="margin-right:auto;color:var(--danger)">Elimina</button>' : ''}
      ${d.addr ? `<a class="btn ghost" href="${esc(mapsUrl(d.addr))}" target="_blank" rel="noopener">${ic('pin', 'sm')}Mappa</a>` : ''}
      <button class="btn ghost" data-x>Chiudi</button>${ro() ? '' : `${!done ? '<button class="btn ghost" data-done>Fatta…</button>' : ''}<button class="btn primary" data-ok>Salva</button>`}</div>`, { label: 'Appuntamento', wide: true });
  const C = $('#apCo', s);
  C.addEventListener('change', () => {
    const co = people.findCompany(C.value);
    d.co = co ? co.id : '';
    $('#apCt', s).innerHTML = '<option value="">—</option>' + (co ? ctOpts(co.id) : '');
    $('#apOp', s).innerHTML = '<option value="">—</option>' + (co ? opOpts(co.id) : '');
    if (co && !$('#apA', s).value) $('#apA', s).value = addrOf(co.d);
  });
  $('[data-x]', s).onclick = closeOverlay;
  if (ro()) return;
  const read = () => {
    const co = people.findCompany(C.value);
    return { ...d, co: co ? co.id : (C.value.trim() ? people.ensureCompany(C.value.trim(), 'pro') : ''), ct: $('#apCt', s).value, type: $('#apTy', s).value, date: $('#apD', s).value || todayIso(), time: $('#apH', s).value, dur: +$('#apDur', s).value || 60, opp: $('#apOp', s).value, title: $('#apT', s).value.trim(), addr: $('#apA', s).value.trim(), outcome: $('#apO', s).value, next: $('#apN', s).value.trim(), nextDate: $('#apND', s).value };
  };
  const save = nd => {
    if (!nd.co && !nd.title) { toast('Indica almeno l\'azienda o l\'oggetto.'); return false; }
    const myId = it ? it.id : store.create('appt', null, nd, { sort: 0 });
    if (it) store.update(it.id, x => Object.assign(x, nd));
    // Il prossimo passo di una visita precedente è considerato fatto quando si registra la successiva.
    if (nd.st === 'done') for (const a of appts()) if (a.d.co === nd.co && a.id !== myId && a.d.st === 'done' && a.d.nextDate && !a.d.nextDone && a.d.date <= nd.date) { store.update(a.id, x => { x.nextDone = true; }); syncNextTask(a.id); }
    syncNextTask(myId);
    return true;
  };
  $('[data-ok]', s).onclick = () => { if (save(read())) closeOverlay(); };
  const db = $('[data-done]', s);
  if (db) db.onclick = () => { d.st = 'done'; $('.apdone', s).hidden = false; db.remove(); $('#apO', s).focus(); };
  const del = $('[data-del]', s);
  if (del) del.onclick = async () => { closeOverlay(); if (await confirmDialog('Eliminare l\'appuntamento?', '', { ok: 'Elimina', danger: true })) { const tk = it.d.ntask && store.get(it.d.ntask); await store.trash(it.id); if (tk && store.alive(tk) && !tk.completed) await store.trash(tk.id); toast('Eliminato.', 'Annulla', () => { store.restore(it.id); if (tk) store.restore(tk.id); }); } };
}
const apptRow = (a, showDate = false) => {
  const ty = TYPES.find(x => x[0] === a.d.type) || TYPES[0];
  return `<button class="crow capr ${a.d.st}" data-appt="${a.id}"><span class="ctime">${showDate ? esc(fday(a.d.date)) + '<br>' : ''}${esc(a.d.time || '—')}</span>
    <span class="cmid"><b>${esc(a.d.co ? coName(a.d.co) : a.d.title || 'Appuntamento')}</b><small>${ic(ty[2], 'sm')} ${esc([a.d.title || ty[1], a.d.st === 'done' ? 'fatta' + (a.d.outcome ? ': ' + a.d.outcome.split('\n')[0] : '') : a.d.st === 'cancel' ? 'annullato' : ''].filter(Boolean).join(' · '))}</small></span></button>`;
};

// ---------- Oggi ----------
export function renderToday(el) {
  if (!el._bound) bindCommon(el);
  const t = todayIso(), y = new Date().getFullYear();
  const todayA = appts().filter(a => a.d.date === t && a.d.st !== 'cancel');
  const nextA = appts().filter(a => a.d.date > t && a.d.date <= addDays(t, 7) && a.d.st === 'plan');
  const tv = toVisit(), fu = followUps();
  const open = opps().filter(isOpen);
  const pipe = open.reduce((a, o) => a + oppValue(o), 0), weighted = open.reduce((a, o) => a + oppValue(o) * (o.d.prob ?? DEF_PROB[o.d.stage || 0]) / 100, 0);
  const won = opps().filter(o => o.d.stage === WON && oppYear(o) === y).reduce((a, o) => a + oppValue(o), 0);
  const sig = JSON.stringify([t, todayA.map(a => a.id + a.updated_at), nextA.length, tv.map(x => x.c.id + x.late), fu.map(x => x.id + x.late), pipe, won, extraToday.map(f => f.sig && f.sig())]);
  if (el._sig === sig) return; el._sig = sig;
  const stages = STAGES.slice(0, 4).map((s, i) => ({ s, v: open.filter(o => (o.d.stage || 0) === i).reduce((a, o) => a + oppValue(o), 0) }));
  const mx = Math.max(1, ...stages.map(x => x.v));
  const d = new Date();
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('home')}Oggi, ${['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'][d.getDay()]} ${d.getDate()} ${['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'][d.getMonth()]}<span class="sp"></span>
      <button class="btn primary small needs-net" data-a="newappt">${ic('plus', 'sm')}Appuntamento</button><button class="btn ghost small needs-net" data-a="logvisit">Registra visita</button></h2>
    <div class="ckpis">
      <div class="ckpi"><small>Appuntamenti oggi</small><b>${todayA.length}</b><span>${nextA.length} nei prossimi 7 giorni</span></div>
      <div class="ckpi"><small>Clienti da visitare</small><b class="${tv.length ? 'late' : ''}">${tv.length}</b><span>oltre la loro frequenza</span></div>
      <div class="ckpi"><small>Da riprendere</small><b>${fu.length}</b><span>prossimi passi e trattative ferme</span></div>
      <div class="ckpi"><small>Pipeline aperta</small><b>${kEur(pipe)}</b><span>pesata ${kEur(weighted)}</span></div>
      <div class="ckpi"><small>Vinto nel ${y}</small><b>${kEur(won)}</b><span>${opps().filter(o => o.d.stage === WON && oppYear(o) === y).length} opportunità</span></div>
      ${extraToday.map(f => f.kpi ? f.kpi() : '').join('')}
    </div>
    <div class="cgrid2">
      <div>
        <div class="ccard"><h3>${ic('cal', 'sm')} Oggi</h3>${todayA.length ? todayA.map(a => apptRow(a)).join('') : '<p class="muted">Nessun appuntamento oggi.</p>'}
          ${extraToday.map(f => f.today ? f.today() : '').join('')}</div>
        <div class="ccard"><h3>Da riprendere</h3>${fu.length ? fu.slice(0, 12).map(x => `<button class="crow" data-${x.kind === 'opp' ? 'opp' : 'appt'}="${x.id}"><span class="cmid"><b>${esc(x.t)}</b><small>${esc(coName(x.co))} · ${esc(x.s)}</small></span>${x.late > 0 ? `<span class="cbadge late">scaduto da ${x.late} g</span>` : x.v ? `<span class="cbadge">${kEur(x.v)}</span>` : ''}</button>`).join('') : '<p class="muted">Niente in sospeso.</p>'}</div>
      </div>
      <div>
        <div class="ccard"><h3>Clienti da visitare</h3>${tv.length ? tv.slice(0, 12).map(x => `<div class="crow"><button class="cmid" data-co="${x.c.id}" style="text-align:left"><b>${esc(x.c.d.name)}</b><small>${esc([x.c.d.city, x.lv ? 'ultima visita ' + fdate(x.lv) : 'mai visitata', 'ogni ' + freqOf(x.c) + ' g'].filter(Boolean).join(' · '))}</small></button><span class="cbadge late">+${x.late > 999 ? '—' : x.late} g</span><button class="ib needs-net" data-a="newappt" data-co="${x.c.id}" title="Fissa appuntamento" aria-label="Fissa appuntamento">${ic('plus')}</button></div>`).join('') : '<p class="muted">Tutti i clienti con una frequenza di visita sono in regola. La frequenza si imposta nella scheda dell\'azienda (o vale quella della categoria: A 30, B 60, C 90 giorni).</p>'}</div>
        <div class="ccard"><h3>Pipeline aperta</h3>${stages.map(x => `<div class="cpipe"><span>${x.s[0]}</span><div class="cbarp"><i style="width:${Math.round(x.v / mx * 100)}%;background:var(--${x.s[1]})"></i></div><b>${kEur(x.v)}</b></div>`).join('')}
          <button class="linkbtn" data-go="opp">Vai alle opportunità</button></div>
        <div class="ccard"><h3>Prossimi 7 giorni</h3>${nextA.length ? nextA.map(a => apptRow(a, true)).join('') : '<p class="muted">Niente in agenda.</p>'}</div>
      </div>
    </div></div></div>`;
}
/** Altre parti del CRM aggiungono riquadri a «Oggi» (obiettivi, giro). */
export const extraToday = [];
/** Aggiunte all'Agenda (calendario esterno): head() sotto il titolo, day(data) in fondo al giorno, sig(). */
export const agendaHooks = [];

// ---------- Agenda ----------
const AG = { start: null };
const monday = s => { const d = pday(s); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return iso(d); };
export function renderAgenda(el) {
  if (!el._bound) bindCommon(el);
  if (!AG.start) AG.start = monday(todayIso());
  const days = [...Array(7)].map((_, i) => addDays(AG.start, i));
  const list = appts().filter(a => a.d.date >= days[0] && a.d.date <= days[6]);
  const sig = JSON.stringify([AG.start, list.map(a => a.id + a.updated_at), todayIso(), agendaHooks.map(h => h.sig && h.sig())]);
  if (el._sig === sig) return; el._sig = sig;
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('cal')}Agenda<span class="sp"></span><button class="ib" data-wk="-7" aria-label="Settimana prima">${ic('back')}</button><button class="btn ghost small" data-wk="0">Oggi</button><button class="ib" data-wk="7" aria-label="Settimana dopo" style="transform:scaleX(-1)">${ic('back')}</button>
      <button class="btn primary small needs-net" data-a="newappt">${ic('plus', 'sm')}Appuntamento</button></h2>
    <p class="muted">Settimana dal ${fdate(days[0])} al ${fdate(days[6])} · ${list.filter(a => a.d.st !== 'cancel').length} appuntamenti</p>
    ${agendaHooks.map(h => h.head ? h.head() : '').join('')}
    <div class="cweek">${days.map(dd => { const L = list.filter(a => a.d.date === dd); return `<div class="cday ${dd === todayIso() ? 'today' : ''}"><div class="cdayh"><b>${esc(fday(dd))}</b><button class="ib needs-net" data-a="newappt" data-date="${dd}" aria-label="Aggiungi il ${esc(fday(dd))}">${ic('plus', 'sm')}</button></div>${L.map(a => apptRow(a)).join('')}${agendaHooks.map(h => h.day ? h.day(dd) : '').join('')}${L.length || agendaHooks.some(h => h.day && h.day(dd)) ? '' : '<p class="muted cfree">libero</p>'}</div>`; }).join('')}</div>
  </div></div>`;
}

// ---------- Opportunità: elenco e Kanban per anno ----------
const OPV = { year: new Date().getFullYear(), view: localStorage.getItem('znk-oppview') || 'board', q: '' };
export function renderOpps(el, id) {
  if (!el._bound) bindCommon(el);
  if (id && store.get(id) && store.get(id).kind === 'opp') return renderOpp(el, id);
  const all = opps();
  const years = [...new Set([new Date().getFullYear(), ...all.map(oppYear)])].sort((a, b) => b - a);
  const k = norm(OPV.q);
  const inY = all.filter(o => oppYear(o) === OPV.year);
  const vis = inY.filter(o => !k || norm([o.d.title, coName(o.d.co), (o.d.tags || []).join(' ')].join(' ')).includes(k));
  const sig = JSON.stringify([OPV, vis.map(o => o.id + o.updated_at), app.desk, 'list']);
  if (el._sig === sig) return; el._sig = sig;
  const sum = f => vis.filter(f).reduce((a, o) => a + oppValue(o), 0);
  const wonN = vis.filter(o => o.d.stage === WON).length, lostN = vis.filter(o => o.d.stage === LOST).length;
  const a = document.activeElement, refocus = a && a.dataset && a.dataset.oq !== undefined;
  el.innerHTML = `<div class="scroll"><div class="cpagein">
    <h2>${ic('euro')}Opportunità <select class="ysel" data-year aria-label="Anno">${years.map(y => `<option value="${y}"${y === OPV.year ? ' selected' : ''}>${y}</option>`).join('')}</select><span class="sp"></span>
      <span class="cseg"><button data-ov="board" aria-pressed="${OPV.view === 'board'}">Kanban</button><button data-ov="list" aria-pressed="${OPV.view === 'list'}">Elenco</button></span>
      <button class="btn primary small needs-net" data-a="newopp">${ic('plus', 'sm')}Opportunità</button></h2>
    <div class="ckpis">
      <div class="ckpi"><small>Aperte</small><b>${kEur(sum(isOpen))}</b><span>${vis.filter(isOpen).length} opportunità</span></div>
      <div class="ckpi"><small>Vinte</small><b>${kEur(sum(o => o.d.stage === WON))}</b><span>${wonN}</span></div>
      <div class="ckpi"><small>Perse</small><b>${kEur(sum(o => o.d.stage === LOST))}</b><span>${lostN}</span></div>
      <div class="ckpi"><small>Tasso di vittoria</small><b>${wonN + lostN ? Math.round(wonN / (wonN + lostN) * 100) + '%' : '—'}</b><span>sulle chiuse del ${OPV.year}</span></div>
    </div>
    <div class="ctools"><label class="tfind">${ic('search', 'sm')}<input type="search" data-oq value="${esc(OPV.q)}" placeholder="Cerca opportunità o cliente" autocomplete="off"></label></div>
    <p class="muted">L'anno è quello della chiusura (vinta o persa) oppure, se è aperta, quello della data obiettivo.</p>
    ${OPV.view === 'board' ? `<div class="board cboard">${STAGES.map(([n, c], i) => { const L = vis.filter(o => (o.d.stage || 0) === i); return `<div class="clane" data-stage="${i}"><div class="clh" style="--c:var(--${c})"><b>${n}</b><span>${L.length} · ${kEur(L.reduce((a, o) => a + oppValue(o), 0))}</span></div>
        ${L.map(o => `<button class="ccardo" data-opp="${o.id}" draggable="${ro() ? 'false' : 'true'}" style="--c:var(--${c})"><b>${esc(o.d.title || 'Senza titolo')}</b><small>${esc(coName(o.d.co))}</small><span><em>${eur(oppValue(o))}</em>${esc(dts(o))}</span></button>`).join('')}</div>`; }).join('')}</div>`
    : vis.length ? `<table class="ctable stack"><thead><tr><th>Opportunità</th><th>Cliente</th><th>Fase</th><th>Date</th><th class="n">Valore</th></tr></thead><tbody>${vis.sort((a, b) => (a.d.stage || 0) - (b.d.stage || 0) || oppValue(b) - oppValue(a)).map(o => `<tr data-open="${o.id}"><td data-l="Opportunità"><b>${esc(o.d.title || 'Senza titolo')}</b><br><small class="muted">${esc(kindOf(o))}</small></td><td data-l="Cliente">${esc(coName(o.d.co))}</td><td data-l="Fase"><span class="cstage" style="--c:var(--${STAGES[o.d.stage || 0][1]})">${STAGES[o.d.stage || 0][0]}</span></td><td data-l="Date">${esc(dts(o))}</td><td class="n" data-l="Valore">${eur(oppValue(o))}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty"><b>Nessuna opportunità nel ${OPV.year}</b>Creane una con «Opportunità».</div>`}
  </div></div>`;
  if (refocus) { const q = $('[data-oq]', el); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
const dts = o => o.d.stage >= WON ? `${o.d.stage === WON ? 'vinta' : 'persa'} il ${fdate(o.d.dc)}` : (o.d.due ? `obiettivo ${fdate(o.d.due)}` : 'senza data');

export function newOpp(extra = {}) {
  if (ro()) return null;
  const due = addDays(todayIso(), 60);
  const id = store.create('opp', null, { title: '', co: '', ct: '', stage: 0, prob: DEF_PROB[0], due, dc: '', est: 0, lines: [], reason: '', notes: '', tags: [], ...extra }, { sort: 0 });
  OPV.year = oppYear({ d: { due, ...extra } });
  go({ cv: 'opp', cid: id });
  return id;
}
function setStage(id, st) {
  const o = store.get(id); if (!o || ro()) return;
  const was = o.d.stage || 0;
  if (was === st) return;
  const apply = reason => store.update(id, d => {
    d.stage = st; d.prob = DEF_PROB[st];
    if (st >= WON) { if (was < WON || !d.dc) d.dc = todayIso(); } else d.dc = '';
    if (st === LOST) d.reason = reason || d.reason || ''; else if (st !== LOST) d.reason = st >= WON ? d.reason : '';
  });
  if (st === LOST) promptDialog('Motivo della perdita', { label: 'Facoltativo: prezzo, concorrente, rinviata…', value: o.d.reason || '', ok: 'Segna persa' }).then(r => { if (r) apply(r.value); });
  else apply();
}

// ---------- opportunità aperta ----------
let OE = null; // { id, t }
function renderOpp(el, id) {
  const o = store.get(id);
  const co = coOf(o.d.co);
  const sig = JSON.stringify([id, o.updated_at, sharedReady(), appts().filter(a => a.d.opp === id).map(a => a.id + a.updated_at), co && co.updated_at]);
  if (el._sig === sig && el._mode === 'opp') return;
  el._sig = sig; el._mode = 'opp';
  const d = o.d, L = d.lines || [], st = d.stage || 0, dis = ro() ? ' disabled' : '';
  const keep = document.activeElement && el.contains(document.activeElement) ? [document.activeElement.dataset.of, document.activeElement.dataset.li, document.activeElement.dataset.lf] : null;
  const lists = co && sharedReady() ? listsFor(co) : [];
  const late = d.dc && d.due && d.dc > d.due;
  const acts = appts().filter(a => a.d.opp === id).reverse();
  el.innerHTML = `<div class="topbar cdtop"><button class="ib" data-a="oppback" aria-label="Indietro">${ic('back')}</button><div class="grow"><div class="crumb">Opportunità · ${oppYear(o)}</div></div>
      ${ro() ? '' : `<button class="ib" data-a="oppmenu" aria-label="Altre azioni">${ic('more')}</button>`}</div>
    <div class="scroll"><div class="cpagein">
    <input class="ctitle" data-of="title" value="${esc(d.title || '')}" placeholder="Titolo dell'opportunità"${dis}>
    <div class="cstages">${STAGES.map(([n, c], i) => `<button data-st="${i}" style="--c:var(--${c})" aria-pressed="${i === st}"${dis}>${n}</button>`).join('')}</div>
    <div class="cgrid" style="margin:12px 0">
      <label class="cfield"><span>Cliente</span><input class="field-in" data-of="coName" list="opCos" value="${esc(co ? co.d.name : '')}" placeholder="Azienda"${dis}></label>
      <datalist id="opCos">${people.companies().map(c => `<option value="${esc(c.d.name)}">`).join('')}</datalist>
      <label class="cfield"><span>Referente</span><select class="field-in" data-of="ct"${dis}><option value="">—</option>${co ? people.peopleOf(co.id).map(p => `<option value="${p.ct.id}"${d.ct === p.ct.id ? ' selected' : ''}>${esc(p.ct.d.name)}</option>`).join('') : ''}</select></label>
      <label class="cfield"><span>Data obiettivo</span><input class="field-in" type="date" data-of="due" value="${esc(d.due || '')}"${dis}></label>
      <label class="cfield"><span>Probabilità %</span><input class="field-in" type="number" min="0" max="100" data-of="prob" value="${esc(d.prob ?? DEF_PROB[st])}"${dis}></label>
      ${st >= WON ? `<label class="cfield"><span>${st === WON ? 'Vinta il' : 'Persa il'}</span><input class="field-in" type="date" data-of="dc" value="${esc(d.dc || '')}"${dis}></label>` : ''}
      ${st === LOST ? `<label class="cfield"><span>Motivo</span><input class="field-in" data-of="reason" value="${esc(d.reason || '')}"${dis}></label>` : ''}
    </div>
    ${late ? `<p class="muted">Chiusa ${daysBetween(d.due, d.dc)} giorni dopo la data obiettivo.</p>` : ''}
    <div class="ccard"><h3>Valore <b class="copv">${eur2(oppValue(o))}</b></h3>
      ${L.length ? `<table class="ctable stack clines"><thead><tr><th>Voce</th><th class="n">Q.tà</th><th class="n">Prezzo</th><th class="n">Sconto %</th><th class="n">Totale</th><th></th></tr></thead><tbody>
        ${L.map((l, i) => `<tr><td data-l="${l.t === 'p' ? 'Prodotto' : l.t === 'j' ? 'Progetto' : 'Voce'}">${l.t === 'g' ? `<input class="field-in cline" data-li="${i}" data-lf="desc" value="${esc(l.desc || '')}" placeholder="Descrizione"${dis}>` : `<b>${esc(l.desc || '')}</b>`}<small class="muted cltag">${l.t === 'p' ? esc((l.code ? l.code + ' · ' : '') + (l.plName || 'prezzo base') + (l.max ? ` · sconto max ${fmtN(l.max)}%` : '')) : l.t === 'j' ? 'progetto' : 'riga libera'}</small></td>
          <td class="n" data-l="Q.tà"><input class="cnum" data-li="${i}" data-lf="qty" inputmode="decimal" value="${esc(fmtN(l.qty))}"${dis}></td>
          <td class="n" data-l="Prezzo">${l.t === 'p' ? eur2(l.price) : `<input class="cnum" data-li="${i}" data-lf="price" inputmode="decimal" value="${esc(fmtN(l.price))}"${dis}>`}</td>
          <td class="n" data-l="Sconto">${l.t === 'p' && l.max > 0 ? `<input class="cnum" data-li="${i}" data-lf="disc" inputmode="decimal" value="${esc(fmtN(l.disc || 0))}"${dis}>` : l.t === 'p' ? '<span class="muted" title="Nessuno sconto su questa voce">—</span>' : `<input class="cnum" data-li="${i}" data-lf="disc" inputmode="decimal" value="${esc(fmtN(l.disc || 0))}"${dis}>`}</td>
          <td class="n" data-l="Totale">${eur2(lineTot(l))}</td><td>${ro() ? '' : `<button class="ib" data-rml="${i}" aria-label="Togli">${ic('close')}</button>`}</td></tr>`).join('')}</tbody></table>`
      : `<label class="cfield" style="max-width:260px"><span>Valore stimato €</span><input class="field-in" data-of="est" inputmode="decimal" value="${esc(fmtN(d.est || 0))}"${dis}></label><p class="muted">Opportunità generica: aggiungi prodotti, progetti o righe libere per calcolare il valore.</p>`}
      ${ro() ? '' : `<div class="ctools" style="margin-top:10px">
        ${sharedReady() ? `<label class="tfind">${ic('box', 'sm')}<input data-addprod list="opProds" placeholder="+ Prodotto dal catalogo" autocomplete="off"></label>
        ${lists.length > 1 ? `<select class="ysel" data-pl title="Listino"><option value="">Listino migliore</option>${lists.map(pl => `<option value="${pl.id}">${esc(pl.d.name)}${pl.d.type === 'cust' ? ' (cliente)' : ''}</option>`).join('')}</select>` : ''}
        <datalist id="opProds">${products().filter(p => !p.d.off).slice(0, 3000).map(p => `<option value="${esc(prodLabel(p))}">`).join('')}</datalist>` : ''}
        <select class="ysel" data-addproj><option value="">+ Progetto…</option>${projects().map(p => `<option value="${p.id}">${esc(p.d.title || 'Senza titolo')}</option>`).join('')}</select>
        <button class="btn ghost small" data-a="addfree">${ic('plus', 'sm')}Riga libera</button></div>`}
      ${co ? '' : '<p class="muted">Scegli il cliente per avere i suoi prezzi dedicati.</p>'}
    </div>
    <div class="ccard"><h3>Attività <button class="linkbtn needs-net" data-a="newappt" data-co="${d.co}" data-opp="${id}" style="margin-left:auto">${ic('plus', 'sm')}Appuntamento</button></h3>${acts.length ? acts.map(a => apptRow(a, true)).join('') : '<p class="muted">Nessun appuntamento collegato.</p>'}</div>
    <div class="cgrid"><label class="cfield wide"><span>Note</span><textarea class="field-in" data-of="notes" rows="4"${dis}>${esc(d.notes || '')}</textarea></label></div>
  </div></div>`;
  if (keep) { const n = keep[0] ? $(`[data-of="${keep[0]}"]`, el) : $(`[data-li="${keep[1]}"][data-lf="${keep[2]}"]`, el); if (n) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (e) { /* */ } } }
}
function oppSave(id, fn, redraw = false) {
  const el = document.querySelector('.crm .cpage');
  store.update(id, fn);
  if (el && !redraw) el._sig = JSON.stringify([id, store.get(id).updated_at, sharedReady(), appts().filter(a => a.d.opp === id).map(a => a.id + a.updated_at), (coOf(store.get(id).d.co) || {}).updated_at]);
  const v = el && $('.copv', el); if (v) v.textContent = eur2(oppValue(store.get(id)));
}

// ---------- eventi comuni ----------
function bindCommon(el) {
  el._bound = true;
  const timers = {};
  const deb = (k, fn) => { clearTimeout(timers[k]); timers[k] = setTimeout(fn, 500); };
  el.addEventListener('click', async e => {
    const b = e.target.closest('button,[data-open],a'); if (!b) return;
    if (b.dataset.appt) return editAppt(b.dataset.appt);
    if (b.dataset.opp && !b.dataset.a) return go({ cv: 'opp', cid: b.dataset.opp });
    if (b.dataset.open) return go({ cid: b.dataset.open });
    if (b.dataset.co && !b.dataset.a) return go({ cv: 'aziende', cid: b.dataset.co });
    if (b.dataset.go) return go({ cv: b.dataset.go, cid: null });
    if (b.dataset.wk !== undefined) { AG.start = +b.dataset.wk ? addDays(AG.start, +b.dataset.wk) : monday(todayIso()); el._sig = null; return renderAgenda(el); }
    if (b.dataset.ov) { OPV.view = b.dataset.ov; localStorage.setItem('znk-oppview', OPV.view); el._sig = null; return renderOpps(el); }
    if (b.dataset.st !== undefined) return setStage(app.R.cid, +b.dataset.st);
    if (b.dataset.rml !== undefined) return oppSave(app.R.cid, d => { d.lines.splice(+b.dataset.rml, 1); }, true);
    const a = b.dataset.a;
    if (a === 'newappt') return newAppt({ ...(b.dataset.co ? { co: b.dataset.co } : {}), ...(b.dataset.date ? { date: b.dataset.date } : {}), ...(b.dataset.opp ? { opp: b.dataset.opp } : {}) });
    if (a === 'logvisit') return newAppt({ st: 'done', time: new Date().toTimeString().slice(0, 5) });
    if (a === 'newopp') return newOpp();
    if (a === 'oppback') { flushOpp(); return go({ cid: null }); }
    if (a === 'addfree') return oppSave(app.R.cid, d => { d.lines = [...(d.lines || []), { t: 'g', desc: '', qty: 1, price: 0, disc: 0 }]; }, true);
    if (a === 'oppmenu') {
      const o = store.get(app.R.cid);
      const r = await choose(o.d.title || 'Opportunità', [{ label: 'Duplica', icon: 'copy', value: 'dup' }, { label: 'Elimina', icon: 'trash', value: 'del', danger: true }]);
      if (r === 'dup') { const id = store.create('opp', null, { ...structuredClone(o.d), title: (o.d.title || '') + ' (copia)', stage: 0, dc: '', reason: '' }, { sort: 0 }); go({ cid: id }); }
      if (r === 'del' && await confirmDialog('Eliminare l\'opportunità?', '', { ok: 'Elimina', danger: true })) { await store.trash(o.id); go({ cid: null }); toast('Eliminata.', 'Annulla', () => store.restore(o.id)); }
    }
  });
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.oq !== undefined) { OPV.q = t.value; return deb('q', () => { el._sig = null; renderOpps(el); }); }
    const id = app.R.cid; if (!id || ro()) return;
    if (t.dataset.of && !['coName', 'ct', 'due', 'dc'].includes(t.dataset.of)) { const f = t.dataset.of; const v = ['prob', 'est'].includes(f) ? num(t.value) : t.value; deb('f' + f, () => oppSave(id, d => { d[f] = v; })); }
    if (t.dataset.li !== undefined) {
      const i = +t.dataset.li, f = t.dataset.lf;
      deb('l' + i + f, () => oppSave(id, d => {
        const l = d.lines[i]; if (!l) return;
        if (f === 'desc') { l.desc = t.value; return; }
        let v = num(t.value);
        if (f === 'disc' && l.t === 'p' && v > (l.max || 0)) { v = l.max || 0; t.value = fmtN(v); toast(`Su questa voce lo sconto massimo è ${fmtN(l.max || 0)}%.`); }
        if (f === 'disc') v = Math.max(0, Math.min(100, v));
        l[f] = v;
      }));
    }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.year !== undefined) { OPV.year = +t.value; el._sig = null; return renderOpps(el); }
    const id = app.R.cid; if (!id || ro()) return;
    if (t.dataset.of === 'coName') { const co = people.findCompany(t.value) || (t.value.trim() ? { id: people.ensureCompany(t.value.trim(), 'pro') } : null); oppSave(id, d => { d.co = co ? co.id : ''; d.ct = ''; }, true); }
    if (t.dataset.of === 'ct') oppSave(id, d => { d.ct = t.value; });
    if (t.dataset.of === 'due' || t.dataset.of === 'dc') { const f = t.dataset.of; oppSave(id, d => { d[f] = t.value; }, true); }
    if (t.dataset.li !== undefined || t.dataset.of) { for (const k in timers) { /* i ritardi salvano da soli */ } }
    if (t.dataset.addprod !== undefined && t.value.trim()) {
      const k = norm(t.value);
      t.value = '';
      const p = products().find(x => norm(prodLabel(x)) === k) || products().find(x => norm(x.d.code) === k) || products().find(x => norm(prodLabel(x)).includes(k));
      if (!p) { toast('Prodotto non trovato nel catalogo.'); return; }
      const o = store.get(id), co = coOf(o.d.co);
      const plSel = $('[data-pl]', el);
      const pr = priceFor(p.id, co, plSel ? plSel.value : '');
      oppSave(id, d => { d.lines = [...(d.lines || []), { t: 'p', p: p.id, code: p.d.code || '', desc: p.d.name || '', qty: 1, price: pr.price, disc: 0, max: pr.max, pl: pr.pl, plName: pr.plName }]; }, true);
      setTimeout(() => { const n = $('[data-addprod]', el); if (n) n.focus(); }, 0);
    }
    if (t.dataset.addproj !== undefined && t.value) {
      const pj = store.get(t.value);
      t.value = '';
      oppSave(id, d => { d.lines = [...(d.lines || []), { t: 'j', pj: pj.id, desc: pj.d.title || 'Progetto', qty: 1, price: 0, disc: 0 }]; }, true);
    }
  });
  // Kanban: trascina una scheda in un'altra fase.
  el.addEventListener('dragstart', e => { const c = e.target.closest('[data-opp]'); if (c) { e.dataTransfer.setData('text/znk-opp', c.dataset.opp); e.dataTransfer.effectAllowed = 'move'; } });
  el.addEventListener('dragover', e => { const l = e.target.closest('.clane'); if (l && [...e.dataTransfer.types].includes('text/znk-opp')) { e.preventDefault(); l.classList.add('over'); } });
  el.addEventListener('dragleave', e => { const l = e.target.closest('.clane'); if (l) l.classList.remove('over'); });
  el.addEventListener('drop', e => { const l = e.target.closest('.clane'); if (!l) return; e.preventDefault(); l.classList.remove('over'); const id = e.dataTransfer.getData('text/znk-opp'); if (id) setStage(id, +l.dataset.stage); });
  el._flush = () => {};
}
function flushOpp() { /* i campi si salvano mentre si scrive */ }

// ---------- riquadri nella scheda dell'azienda ----------
coSections.push({
  id: 'visite', top: true,
  sig: c => appts().filter(a => a.d.co === c.id).map(a => a.id + a.updated_at).join() + opps().filter(o => o.d.co === c.id).map(o => o.id + o.updated_at).join(),
  render(el, c) {
    if (!el) return;
    const A = appts().filter(a => a.d.co === c.id && a.d.st !== 'cancel');
    const lv = lastVisit(c.id), nx = nextAppt(c.id), late = overdue(c);
    const O = opps().filter(o => o.d.co === c.id).sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)) || String(b.d.dc || b.d.due).localeCompare(String(a.d.dc || a.d.due)));
    el.innerHTML = `<div class="cvisit"><div><small>Ultima visita</small><b>${lv ? fdate(lv) : 'mai'}</b></div><div><small>Prossimo appuntamento</small><b>${nx ? fdate(nx.d.date) + (nx.d.time ? ' ' + nx.d.time : '') : '—'}</b></div><div><small>Frequenza</small><b>${freqOf(c) ? 'ogni ' + freqOf(c) + ' g' : '—'}</b>${late > 0 && !nx ? `<span class="cbadge late">da visitare</span>` : ''}</div>
      <div class="cvbtn"><button class="btn primary small needs-net" data-cva="appt">${ic('plus', 'sm')}Appuntamento</button><button class="btn ghost small needs-net" data-cva="visit">Registra visita</button><button class="btn ghost small needs-net" data-cva="opp">${ic('plus', 'sm')}Opportunità</button></div></div>
      ${O.length ? `<h4>Opportunità <span class="muted">${O.length}</span></h4>${O.slice(0, 8).map(o => `<button class="crow" data-cvo="${o.id}"><span class="cstage" style="--c:var(--${STAGES[o.d.stage || 0][1]})">${STAGES[o.d.stage || 0][0]}</span><span class="cmid"><b>${esc(o.d.title || 'Senza titolo')}</b><small>${esc(dts(o))}</small></span><b>${eur(oppValue(o))}</b></button>`).join('')}` : ''}
      ${A.length ? `<h4>Visite e appuntamenti <span class="muted">${A.length}</span></h4>${A.slice().reverse().slice(0, 10).map(a => apptRow(a, true).replace('data-appt', 'data-cvap')).join('')}` : ''}`;
    if (!el._b) {
      el._b = true;
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        e.stopPropagation();
        const cid = el.closest('.cdet')._id;
        if (b.dataset.cvap) return editAppt(b.dataset.cvap);
        if (b.dataset.cvo) return go({ cv: 'opp', cid: b.dataset.cvo });
        if (b.dataset.cva === 'appt') return newAppt({ co: cid });
        if (b.dataset.cva === 'visit') return newAppt({ co: cid, st: 'done', time: new Date().toTimeString().slice(0, 5) });
        if (b.dataset.cva === 'opp') return newOpp({ co: cid });
      });
    }
  },
});
coBadges.push({ sig: () => appts().length + ':' + appts().filter(a => a.d.st === 'done').length, html: c => { const l = overdue(c); return l !== null && l > 0 && !nextAppt(c.id) ? '<span class="cbadge late" title="Da visitare">da visitare</span>' : ''; } });
ctSections.push({
  id: 'ctappt',
  sig: c => appts().filter(a => a.d.ct === c.id).map(a => a.id + a.updated_at).join(),
  render(el, c) {
    if (!el) return;
    const A = appts().filter(a => a.d.ct === c.id);
    el.innerHTML = A.length ? `<h4>Appuntamenti <span class="muted">${A.length}</span></h4>${A.slice().reverse().slice(0, 10).map(a => apptRow(a, true).replace('data-appt', 'data-cvap')).join('')}` : '';
    if (!el._b) { el._b = true; el.addEventListener('click', e => { const b = e.target.closest('[data-cvap]'); if (b) { e.stopPropagation(); editAppt(b.dataset.cvap); } }); }
  },
});
