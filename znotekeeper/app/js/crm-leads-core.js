// CRM › Lead e campagne: dati, stati e regole (la schermata è in crm-leads.js).
//
// - camp: campagna di ricerca. d { t, desc, start, end, cols[], files[], idle, closed }, acl = agenti, flag 1 = chiusa.
// - lead: azienda da contattare, una volta sola. d { n, city, prov, addr, cap, web, piva, sector, v:{col:{x,d,by,c,src,ai,im}}, p:{col:{x,d,src}} }
//         v = valori raccolti (ai: scritto dall'AI, im: dal file; da confermare), p = valori proposti dall'AI accanto a quelli delle persone.
// - lrow: riga di una campagna (parent = campagna, ref = lead). acl = [chi l'ha in carico],
//         flag 0 in lavorazione, 1 scarto proposto, 2 qualificato (acl = agente del prospect), 3 scartato.
// Le regole su chi può scrivere le fa rispettare il sito (class-znk-leads.php); qui si evita solo di proporle.
import { uuid } from './crypto.js';
import * as store from './store.js';
import { S } from './store.js';
import * as people from './people.js';
import { crmInfo, myId, norm, ro } from './crm-core.js';
import { SH, patchers, pull, ready, sAll, sGet, sPutRaw, changed, onShared } from './crm-shared.js';
import { appts, TYPES, todayIso } from './crm-sales.js';

export const BASE = [
  { id: 'sito', n: 'Sito web', t: 'sel', o: ['Moderno', 'Datato', 'Assente'] },
  { id: 'lav', n: 'Attività svolta', t: 'txt' },
  { id: 'dip', n: 'Dipendenti', t: 'sel', o: ['1-9', '10-49', '50-249', '250+'] },
  { id: 'ecc', n: 'Eccellenze', t: 'txt' },
  { id: 'ecom', n: 'E-commerce', t: 'bool' },
  { id: 'voto', n: 'Interesse', t: 'voto' },
  { id: 'ref', n: 'Referente', t: 'txt', opt: 1 },
  { id: 'tel', n: 'Telefono', t: 'txt', opt: 1 },
  { id: 'mail', n: 'Email', t: 'txt', opt: 1 },
  { id: 'note', n: 'Note', t: 'txt', opt: 1 },
];
export const CONTACT = ['ref', 'tel', 'mail'];
export const CTYPES = [['sel', 'Scelta da elenco'], ['bool', 'Sì o no'], ['voto', 'Voto da 1 a 5'], ['txt', 'Testo libero']];
export const WHY = ['Fuori target', 'Troppo piccola', 'Ha già un fornitore', 'Azienda chiusa', 'Non vuole essere contattata'];
export const ST = { todo: ['Da analizzare', ''], wip: ['In analisi', 'w'], done: ['Analizzato', 'a'], prop: ['Scarto proposto', 'w'], qual: ['Qualificato', 'q'], scar: ['Scartato', 'x'] };
export const IDLE = 7;

// ---------- lettura ----------
const byN = (a, b) => (a.d.n || '').localeCompare(b.d.n || '', 'it');
export const cols = () => [...BASE, ...sAll('lcol').map(x => ({ id: x.id, ...x.d })).sort((a, b) => a.n.localeCompare(b.n, 'it'))];
export const col = id => BASE.find(c => c.id === id) || (sGet(id) && sGet(id).kind === 'lcol' ? { id, ...sGet(id).d } : null);
export const opts = k => k.t === 'sel' ? k.o || [] : k.t === 'bool' ? ['Sì', 'No'] : k.t === 'voto' ? ['1', '2', '3', '4', '5'] : null;
export const camps = () => sAll('camp').sort((a, b) => (a.flag - b.flag) || String(b.d.start).localeCompare(String(a.d.start)) || String(b.d.t).localeCompare(a.d.t));
export const camp = id => { const c = id ? sGet(id) : null; return c && c.kind === 'camp' ? c : null; };
export const campCols = c => (c.d.cols || []).map(col).filter(Boolean);
let ix = null;
/** Righe per campagna e per lead (ricalcolate quando i dati cambiano). */
function index() {
  if (ix) return ix;
  const c = new Map(), l = new Map();
  for (const x of SH.values()) if (x.kind === 'lrow') { (c.get(x.parent) || c.set(x.parent, []).get(x.parent)).push(x); (l.get(x.ref) || l.set(x.ref, []).get(x.ref)).push(x); }
  for (const a of c.values()) a.sort((a, b) => (a.d.i || 0) - (b.d.i || 0));
  return (ix = { c, l });
}
onShared(() => { ix = null; });
export const rowsOf = cid => index().c.get(cid) || [];
export const rowsOfLead = id => index().l.get(id) || [];
export const leadOf = r => sGet(r.ref) || { id: r.ref, d: { n: '…', v: {} }, kind: 'lead', gone: true };
export const leads = () => sAll('lead').sort(byN);
export const who = r => (r.acl || [])[0] || 0;
export const canCreate = () => !!(crmInfo() && crmInfo().camp);
export const manages = c => { const ci = crmInfo(); return !!(c && ci && (c.owner === ci.id || ci.admin || (ci.team || []).includes(c.owner))); };
export const isAgent = c => (c.acl || []).includes(myId());
export const canEdit = (c, r) => !ro() && !c.flag && r.flag < 2 && (manages(c) || !who(r) || who(r) === myId());
export const val = (c, r, k) => ((c.flag && r.d.snap) || leadOf(r).d.v || {})[k];
export const txt = (c, r, k) => { const x = val(c, r, k); return x && x.x !== undefined ? String(x.x) : ''; };
/** Dato vecchio, importato o scritto dall'AI: vale, ma va confermato in questa campagna. */
export const stale = (c, x) => !c.flag && !!x && x.x !== '' && !!(x.ai || x.im || (x.c !== c.id && String(x.d) <= String(c.d.start)));
export function stat(c, r) {
  if (r.flag) return ['', 'prop', 'qual', 'scar'][r.flag];
  if (r.d.man) return 'done';
  const K = campCols(c).filter(k => !k.opt);
  let ok = 0;
  for (const k of K) { const x = val(c, r, k.id); if (x && x.x !== '' && !stale(c, x)) ok++; }
  return ok && ok >= K.length ? 'done' : ok || who(r) ? 'wip' : 'todo';
}
export const analysed = (c, r) => !['todo', 'wip'].includes(stat(c, r));
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/** Giorni da cui una riga presa in carico non viene toccata (0 = non è ferma). */
export function idle(c, r) {
  if (c.flag || r.flag || !who(r) || !r.d.t || stat(c, r) === 'done') return 0;
  const n = days(r.d.t, todayIso());
  return n >= (+c.d.idle || IDLE) ? n : 0;
}
/** Tutte le campagne di un lead: quelle visibili e quelle annotate quando è entrato in una nuova. */
export function history(leadId) {
  const out = new Map();
  for (const r of rowsOfLead(leadId)) {
    for (const p of r.d.prev || []) if (!out.has(p.id)) out.set(p.id, p);
    const c = camp(r.parent);
    if (c) out.set(c.id, { ...entry(c, r), live: true });
  }
  return [...out.values()].sort((a, b) => String(b.start).localeCompare(String(a.start)));
}
const entry = (c, r) => ({ id: c.id, t: c.d.t, start: c.d.start, who: r.flag === 2 ? r.d.an || who(r) : who(r), st: stat(c, r) });
/** Già cliente o prospect: annotato sulla riga, qualificato in una campagna o presente nella propria rubrica. */
const mineCo = l => { const i = index(); i.k = i.k || known2(); return !!l.d.n && !!i.k({ n: l.d.n, web: l.d.web, piva: l.d.piva }); };
export const known = r => r.flag === 2 || !!r.d.cli || mineCo(leadOf(r)) || rowsOfLead(r.ref).some(x => x.flag === 2);

// ---------- riconoscimento dei lead (le stesse regole sono in class-znk-claude-leads.php) ----------
export const kPiva = v => { const x = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^IT(?=\d{11}$)/, ''); return x.length >= 8 ? x : ''; };
export const kWeb = v => { const x = String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]; return /^[^\s@]+\.[a-z]{2,}$/.test(x) && !/(^|\.)(facebook|instagram|linkedin|google|paginegialle|youtube)\./.test(x) ? x : ''; };
export const kName = v => norm(v).replace(/[.']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\b(srls|srl|spa|snc|sas|ss|soc coop|societa|unipersonale|a socio unico|di)\b/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
export function finder(list = leads()) {
  const P = new Map(), W = new Map(), N = new Map();
  const add = l => { const p = kPiva(l.d.piva), w = kWeb(l.d.web), n = kName(l.d.n); if (p) P.set(p, l); if (w) W.set(w, l); if (n) N.set(n, l); };
  list.forEach(add);
  return {
    add,
    find: o => {
      const p = kPiva(o.piva), w = kWeb(o.web), n = kName(o.n);
      const a = p && P.get(p); if (a) return { l: a, by: 'P. IVA' };
      const ok = l => !(p && kPiva(l.d.piva) && kPiva(l.d.piva) !== p);
      const b = w && W.get(w); if (b && ok(b)) return { l: b, by: 'sito' };
      const c = n && N.get(n); if (c && ok(c)) return { l: c, by: 'nome' };
      return null;
    },
  };
}
/** Azienda già nella propria rubrica del CRM (cliente o prospect). */
function known2() {
  const f = finder(people.companies().filter(c => ['cli', 'pro'].includes(people.relOf(c))).map(c => ({ c, d: { n: c.d.name, piva: c.d.piva, web: c.d.web } })));
  return o => { const x = f.find(o); return x ? people.relOf(x.l.c) : ''; };
}

// ---------- scrittura ----------
const ERR = {
  znk_taken: 'La riga è già stata presa da un collega.', znk_forbidden: 'Non hai il permesso di modificarla.',
  znk_closed: 'La campagna è chiusa.', znk_exists: 'L\'azienda è già in questa campagna.', znk_conflict: 'Un collega la sta modificando: riprova.',
  znk_bad: 'Dati non validi.', znk_db: 'Il sito non è riuscito a salvare.',
};
let queue = Promise.resolve();
const clone = x => ({ ...x, acl: [...(x.acl || [])], d: structuredClone(x.d) });
/**
 * Applica subito le modifiche sullo schermo e le manda al sito, in ordine.
 * ops: [{ id, fn(x) }] per ciò che esiste, [{ id, kind, create: {d, acl, parent, ref, flag} }] per il nuovo, [{ id, del: true }].
 * fn deve poter essere riapplicata su una versione più nuova. Restituisce { ok, errors:[{id,error}] }.
 */
export function mutate(ops) {
  if (ro()) return Promise.reject(new Error('Sei in sola lettura.'));
  const before = new Map();
  ops = ops.filter(o => o.create || SH.has(o.id));
  for (const o of ops) {
    const cur = SH.get(o.id);
    if (!before.has(o.id)) before.set(o.id, cur ? clone(cur) : null);
    o.kind = o.kind || cur.kind;
    if (o.create) SH.set(o.id, { id: o.id, kind: o.kind, owner: myId(), acl: [], parent: '', ref: '', flag: 0, rev: 0, ...o.create });
    else if (o.del) { SH.delete(o.id); continue; }
    else { const x = clone(cur); o.fn(x); SH.set(o.id, x); }
    o.p = o.fn || (() => {});
    patchers.set(o.id, [...(patchers.get(o.id) || []), o.p]);
  }
  ix = null; changed();
  const run = queue.then(() => send(ops, before));
  queue = run.catch(() => {});
  return run;
}
async function send(ops, before) {
  const errors = [];
  let todo = ops;
  const undo = o => { const b = before.get(o.id), now = SH.get(o.id); if (!b) SH.delete(o.id); else if (!now || now.rev === b.rev) SH.set(o.id, b); };
  try {
    for (let n = 0; todo.length; n++) {
      const list = todo.map(o => {
        const x = SH.get(o.id) || before.get(o.id);
        if (o.del) return { id: o.id, kind: o.kind, deleted: true };
        const own = o.kind === 'lrow' || o.kind === 'camp';
        return { id: o.id, kind: o.kind, d: x.d, rev: x.rev, parent: x.parent, ref: x.ref, ...(own ? { acl: x.acl, flag: x.flag } : {}) };
      });
      const res = await sPutRaw(list);
      const again = [];
      res.forEach((r, i) => {
        const o = todo[i];
        if (!r.error) { const x = SH.get(o.id); if (x) x.rev = r.rev; return; }
        if (r.error === 'znk_conflict' && n < 4) again.push(o); else { errors.push({ id: o.id, error: ERR[r.error] || r.error }); undo(o); }
      });
      if (again.length) await pull();
      todo = again;
    }
  } catch (e) { todo.forEach(undo); throw e; } finally {
    for (const o of ops) if (o.p) { const a = (patchers.get(o.id) || []).filter(f => f !== o.p); if (a.length) patchers.set(o.id, a); else patchers.delete(o.id); }
    ix = null; changed();
    if (errors.length) pull().catch(() => {});
  }
  return { ok: ops.length - errors.length, errors };
}
const touch = (x, take) => { x.d.t = todayIso(); if (take && !who(x)) x.acl = [take]; };
/** Chi scrive in una riga libera la prende in carico: gli agenti sempre, il responsabile se è tra gli agenti. */
const taker = c => isAgent(c) || !manages(c) ? myId() : 0;

/** Scrive celle: [{ r, k, x }] nella campagna c. x '' svuota. Le righe non modificabili si saltano. */
export async function writeCells(c, list) {
  const ops = [], seen = new Map();
  let skipped = 0;
  for (const it of list) {
    const r = sGet(it.r.id);
    if (!r || !canEdit(c, r)) { skipped++; continue; }
    const x = String(it.x ?? '').trim(), cur = val(c, r, it.k);
    if ((cur ? String(cur.x) : '') === x && !stale(c, cur)) continue;
    (seen.get(r.id) || seen.set(r.id, { r, a: [] }).get(r.id)).a.push([it.k, x]);
  }
  const d = todayIso(), by = myId(), tk = taker(c);
  for (const { r, a } of seen.values()) {
    const empt = a.some(([k, x]) => !x && col(k) && !col(k).opt);
    ops.push({ id: r.id, fn: y => { touch(y, tk); if (empt) y.d.man = false; } });
    ops.push({ id: r.ref, fn: y => {
      y.d.v = y.d.v || {};
      for (const [k, x] of a) {
        const src = y.d.v[k] && String(y.d.v[k].x) === x ? y.d.v[k].src : '';
        if (x === '') delete y.d.v[k]; else y.d.v[k] = { x, d, by, c: c.id, ...(src ? { src } : {}) };
        if (y.d.p) delete y.d.p[k];
      }
    } });
  }
  const res = ops.length ? await mutate(ops) : { ok: 0, errors: [] };
  return { ...res, rows: seen.size, skipped, taken: [...seen.values()].filter(s => !who(s.r) && tk).length };
}
/** Conferma i dati vecchi, importati o dell'AI di alcune righe. */
export function confirmRows(c, rs) {
  return writeCells(c, rs.flatMap(r => campCols(c).map(k => ({ r, k: k.id, x: txt(c, r, k.id) })).filter(i => i.x !== '')));
}
export const editLead = (c, r, patch) => mutate([{ id: r.id, fn: y => touch(y, taker(c)) }, { id: r.ref, fn: y => Object.assign(y.d, patch) }]);
/** Rifiuta un valore proposto dall'AI. */
export const dropProposal = (c, r, k) => mutate([{ id: r.id, fn: y => touch(y, taker(c)) }, { id: r.ref, fn: y => { if (y.d.p) delete y.d.p[k]; } }]);

export const markDone = (c, rs) => mutate(rs.filter(r => canEdit(c, r) && !r.flag).map(r => ({ id: r.id, fn: y => { touch(y, taker(c)); y.d.man = true; } })));
export const assignRows = (c, rs, uid) => mutate(rs.filter(r => canEdit(c, r)).map(r => ({ id: r.id, fn: y => { y.d.t = todayIso(); y.acl = uid ? [uid] : []; } })));
export const propose = (c, rs, why, re) => mutate(rs.filter(r => canEdit(c, r) && !r.flag).map(r => ({ id: r.id, fn: y => { touch(y, taker(c)); y.flag = 1; Object.assign(y.d, { why, re, by: myId(), pd: todayIso() }); } })));
const clean = y => { for (const k of ['why', 're', 'by', 'pd', 'ai']) delete y.d[k]; };
/** Scarta (o conferma lo scarto proposto, senza why). */
export const discard = (rs, why, re) => mutate(rs.map(r => ({ id: r.id, fn: y => { y.flag = 3; if (why) Object.assign(y.d, { why, re, by: myId(), pd: todayIso() }); y.d.xd = todayIso(); } })));
/** Ritira la proposta, rimanda in analisi, riapre uno scartato: lo stato torna quello dei campi. */
export const reopen = (rs, wip = false) => mutate(rs.map(r => ({ id: r.id, fn: y => { y.flag = 0; clean(y); y.d.t = todayIso(); if (wip) y.d.man = false; } })));
export const qualify = (c, list) => mutate(list.map(({ r, uid }) => ({ id: r.id, fn: y => { y.d.an = who(r) || 0; y.d.qd = todayIso(); delete y.d.hit; delete y.d.got; y.flag = 2; y.acl = [uid]; } })));
export const unqualify = rs => mutate(rs.map(r => ({ id: r.id, fn: y => { y.flag = 0; y.acl = y.d.an ? [y.d.an] : []; y.d.t = todayIso(); y.d.man = true; for (const k of ['an', 'qd', 'hit', 'got']) delete y.d[k]; } })));
export const giveTo = (rs, uid) => mutate(rs.map(r => ({ id: r.id, fn: y => { y.acl = [uid]; delete y.d.got; delete y.d.hit; } })));

/** Divisione equa: la differenza tra agenti è al massimo 1; dove si può, il lead resta a chi l'ha analizzato. */
export function split(whos, g) {
  const base = Math.floor(whos.length / g.length); let extra = whos.length % g.length;
  const n = new Map(g.map(a => [a, 0]));
  const out = whos.map(w => {
    if (!n.has(w)) return 0;
    if (n.get(w) < base) { n.set(w, n.get(w) + 1); return w; }
    if (n.get(w) === base && extra) { extra--; n.set(w, base + 1); return w; }
    return 0;
  });
  return out.map(w => { if (w) return w; const a = g.reduce((x, y) => n.get(y) < n.get(x) ? y : x); n.set(a, n.get(a) + 1); return a; });
}

const sure = r => { if (r.errors.length) throw new Error(r.errors[0].error); return r; };
export async function saveCamp(id, d, agents) {
  if (id) { sure(await mutate([{ id, fn: x => { Object.assign(x.d, d); x.acl = agents; } }])); return id; }
  id = 'cp-' + uuid();
  sure(await mutate([{ id, kind: 'camp', create: { acl: agents, d: { files: [], ...d } } }]));
  return id;
}
export const delCamp = async id => { sure(await mutate([{ id, del: true }])); await pull(); };
/** Chiusura: ogni riga conserva i valori di oggi, così le statistiche non cambiano più. */
export async function closeCamp(c) {
  const K = c.d.cols || [];
  sure(await mutate(rowsOf(c.id).map(r => { const v = leadOf(r).d.v || {}, snap = Object.fromEntries(K.filter(k => v[k]).map(k => [k, v[k]])); return { id: r.id, fn: y => { y.d.snap = snap; } }; })));
  sure(await mutate([{ id: c.id, fn: x => { x.flag = 1; x.d.closed = todayIso(); } }]));
}
export const openCamp = async c => sure(await mutate([{ id: c.id, fn: x => { x.flag = 0; delete x.d.closed; } }]));
export async function newCol(d) { const id = 'lc-' + uuid().slice(0, 24); sure(await mutate([{ id, kind: 'lcol', create: { d } }])); return id; }

/**
 * Aggiunge aziende a una campagna: [{ n, city…, v:{col:valore}, use:{col:true} }] (use = valori del file che vincono sui nostri).
 * Le righe nascono sempre libere. Restituisce { nuovi, noti, doppi, errors }.
 */
export async function addLeads(c, list, { im = false } = {}) {
  const F = finder(), K2 = known2(), here = new Set(rowsOf(c.id).map(r => r.ref)), d = todayIso(), by = myId();
  const ops = [];
  let nuovi = 0, noti = 0, doppi = 0, i = Date.now();
  for (const o of list) {
    if (!String(o.n || '').trim()) continue;
    const hit = o.lead ? { l: sGet(o.lead) } : F.find(o);
    const base = {};
    for (const k of ['city', 'prov', 'addr', 'cap', 'web', 'piva', 'sector']) if (o[k]) base[k] = String(o[k]).trim();
    const vals = Object.entries(o.v || {}).filter(([, x]) => String(x).trim() !== '');
    const cell = x => ({ x: String(x).trim(), d, by, c: c.id, ...(im ? { im: 1 } : {}) });
    let id, prev = [];
    if (hit && hit.l) {
      id = hit.l.id;
      if (hit.l.fresh) {
        // Due righe dello stesso file per la stessa azienda: la seconda completa la prima.
        for (const [k, x] of vals) if (!hit.l.d.v[k]) hit.l.d.v[k] = cell(x);
        for (const [k, x] of Object.entries(base)) if (!hit.l.d[k]) hit.l.d[k] = x;
        doppi++; continue;
      }
      if (here.has(id)) doppi++;
      const add = vals.filter(([k, x]) => { const y = (hit.l.d.v || {})[k]; return !y || y.x === '' || (o.use && o.use[k] && String(y.x) !== String(x).trim()); });
      const miss = Object.entries(base).filter(([k]) => !hit.l.d[k]);
      if (add.length || miss.length) ops.push({ id, fn: y => { y.d.v = y.d.v || {}; for (const [k, x] of add) y.d.v[k] = cell(x); for (const [k, x] of miss) y.d[k] = x; } });
      if (here.has(id)) continue;
      prev = history(id).map(({ live, ...p }) => p); noti++;
    } else {
      id = 'ld-' + uuid();
      const nd = { n: String(o.n).trim(), ...base, v: Object.fromEntries(vals.map(([k, x]) => [k, cell(x)])) };
      ops.push({ id, kind: 'lead', create: { d: nd } });
      F.add({ id, d: nd, fresh: true }); nuovi++;
    }
    here.add(id);
    const cli = K2({ n: o.n, ...base });
    ops.push({ id: 'lr-' + uuid(), kind: 'lrow', create: { parent: c.id, ref: id, d: { i: i++, ...(prev.length ? { prev } : {}), ...(cli ? { cli } : {}) } } });
  }
  const res = ops.length ? await mutate(ops) : { errors: [] };
  return { nuovi, noti, doppi, errors: res.errors };
}
/** Nuova campagna a partire da righe di una precedente: gli stessi lead, sempre liberi. */
export const copyRows = (c, rs) => addLeads(c, rs.map(r => ({ lead: r.ref, n: leadOf(r).d.n || '-', city: '', web: leadOf(r).d.web, piva: leadOf(r).d.piva })));

// ---------- prospect: dalla campagna alla rubrica dell'agente ----------
export const myProspects = () => sAll('lrow').filter(r => r.flag === 2 && who(r) === myId());
export const coOfLead = id => people.companies().find(c => (c.d.leads || []).includes(id)) || null;
export const rowsOfCo = c => myProspects().filter(r => ((c.d && c.d.leads) || []).includes(r.ref));
export const toContact = c => rowsOfCo(c).some(r => !r.d.hit);
/** I lead qualificati a me entrano nella rubrica come Prospect, una volta sola, con referente e note. */
export async function deliver() {
  if (!ready() || S.offline || !store.canWrite()) return 0;
  const todo = myProspects().filter(r => !r.d.got && sGet(r.ref) && !patchers.has(r.id));
  if (!todo.length) return 0;
  const F = finder(people.companies().map(c => ({ c, d: { n: c.d.name, piva: c.d.piva, web: c.d.web } })));
  for (const r of todo) {
    const l = sGet(r.ref), v = l.d.v || {}, x = k => (v[k] && v[k].x) || '';
    const hit = coOfLead(l.id) ? { l: { c: coOfLead(l.id) } } : F.find(l.d);
    const base = { piva: l.d.piva, web: l.d.web, city: l.d.city, prov: l.d.prov, addr: l.d.addr, cap: l.d.cap, sector: l.d.sector, notes: x('note') };
    if (!x('ref')) { base.phone = x('tel'); base.email = x('mail'); }
    let id;
    if (hit) {
      id = hit.l.c.id;
      await store.update(id, d => { d.leads = [...new Set([...(d.leads || []), l.id])]; if (people.relOf({ d }) === 'alt') d.rel = 'pro'; for (const [k, y] of Object.entries(base)) if (y && !d[k]) d[k] = y; });
    } else {
      // Id legato al lead: due dispositivi dello stesso agente non creano due aziende.
      id = 'co-' + l.id.replace(/^ld-/, '');
      if (store.get(id)) id = uuid();
      await store.save(id, { kind: 'company', parent_id: null, sort: 0, d: { name: l.d.n, tags: [], rel: 'pro', leads: [l.id], ...Object.fromEntries(Object.entries(base).filter(([, y]) => y)) } });
    }
    if (x('ref')) {
      const ex = people.findContact(x('ref'));
      if (!ex) people.newContact({ name: x('ref'), phone: x('tel'), email: x('mail'), links: [{ co: id, role: '' }] });
      else if (!people.linksOf(ex).some(k => k.co === id)) store.update(ex.id, d => { d.links = [...(d.links || []), { co: id, role: '' }]; });
    }
    await mutate([{ id: r.id, fn: y => { y.d.got = todayIso(); } }]);
  }
  return todo.length;
}
/** Il primo contatto registrato nel CRM torna nella campagna: il responsabile vede se e come è andata. */
export async function syncHits() {
  if (!ready() || S.offline || !store.canWrite()) return;
  const ops = [];
  for (const r of myProspects()) {
    const co = r.d.got && coOfLead(r.ref);
    if (!co) continue;
    const A = appts().filter(a => a.d.co === co.id && a.d.st !== 'cancel' && (a.d.date >= r.d.qd));
    const a = A.find(y => y.d.st === 'done') || A[0];
    const hit = a ? { t: (TYPES.find(y => y[0] === a.d.type) || TYPES[0])[1], d: a.d.date, st: a.d.st === 'done' ? 'done' : 'plan', x: a.d.st === 'done' ? a.d.outcome || '' : '' } : null;
    if (JSON.stringify(hit) !== JSON.stringify(r.d.hit || null) && !patchers.has(r.id)) ops.push({ id: r.id, fn: y => { if (hit) y.d.hit = hit; else delete y.d.hit; } });
  }
  if (ops.length) await mutate(ops);
}
let busy = false;
export async function tick() {
  if (busy || !crmInfo()) return;
  busy = true;
  try { await deliver(); await syncHits(); } catch (e) { console.warn('Lead', e); } finally { busy = false; }
}
setInterval(tick, 5000);
export const proposals = () => camps().filter(c => !c.flag && manages(c)).flatMap(c => rowsOf(c.id).filter(r => r.flag === 1).map(r => ({ c, r })));
