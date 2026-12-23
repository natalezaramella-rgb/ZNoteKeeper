// Rubrica unica: aziende e contatti cifrati, usati da CRM, Riunioni, Progetti e Attività.
// Un contatto può stare in più aziende, ognuna con un ruolo facoltativo (d.links = [{co, role}]).
import * as store from './store.js';

export const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const byName = (a, b) => String(a.d.name || '').localeCompare(String(b.d.name || ''), 'it', { sensitivity: 'base' });
export const companies = () => store.all('company').sort(byName);
export const contacts = () => store.all('contact').sort(byName);
export const coName = id => { const c = store.get(id); return c && store.alive(c) ? c.d.name || '' : ''; };
export const findCompany = name => { const k = norm(name); return k ? companies().find(c => norm(c.d.name) === k) || null : null; };
export const findContact = name => { const k = norm(name); return k ? contacts().find(c => norm(c.d.name) === k) || null : null; };
/** Aziende collegate (vive) di un contatto, con ruolo. */
export const linksOf = ct => ((ct && ct.d && ct.d.links) || []).filter(l => coName(l.co));
/** Contatti di un'azienda, con il ruolo che hanno lì. */
export const peopleOf = coId => contacts().flatMap(ct => linksOf(ct).filter(l => l.co === coId).map(l => ({ ct, role: l.role || '' })));
/** Prima azienda del contatto (quella mostrata nelle Riunioni). */
export const firstCo = ct => { const l = linksOf(ct)[0]; return l ? coName(l.co) : ''; };

/** Vista compatibile con la vecchia rubrica delle Riunioni: { nome: { email, az } }. */
export function personMap() {
  const out = {};
  for (const ct of contacts()) if (ct.d.name) out[ct.d.name] = { email: ct.d.email || '', az: firstCo(ct) };
  return out;
}

/**
 * Tipo di rapporto con l'azienda (3.17.0). '' = vecchie aziende del CRM, valgono come clienti.
 * Le aziende create da Riunioni, Attività e Progetti nascono «Altro (rubrica)»: non sono prospect né clienti.
 */
export const RELS = [['cli', 'Cliente'], ['pro', 'Prospect'], ['for', 'Fornitore'], ['par', 'Partner'], ['alt', 'Rubrica (altro)']];
export const relOf = c => (c && c.d && c.d.rel) || 'cli';
export const relLabel = k => (RELS.find(r => r[0] === k) || RELS[0])[1];

/** Azienda per nome: la trova o la crea (rel = tipo per una nuova; fuori dal CRM 'alt'). */
export function ensureCompany(name, rel = 'alt') {
  name = String(name || '').trim();
  if (!name) return null;
  const c = findCompany(name);
  if (c) return c.id;
  return store.create('company', null, { name, tags: [], rel }, { sort: 0 });
}

/** Tutti i nomi di persona conosciuti: rubrica, persone delle riunioni, responsabili di azioni e attività. */
export const ME = 'Io';
export function knownNames() {
  const del = new Set((store.settings().contactsDel || []));
  // 3.25.0: un nome solo, anche se scritto con maiuscole o accenti diversi; vince come è scritto in rubrica.
  const s = new Map();
  for (const c of contacts()) if (c.d.name && !s.has(norm(c.d.name))) s.set(norm(c.d.name), c.d.name);
  const add = n => { if (n && n !== ME && !del.has(n) && !s.has(norm(n))) s.set(norm(n), n); };
  for (const n of refNames()) add(n);
  return [...s.values()].sort((a, b) => a.localeCompare(b, 'it'));
}
/** Nomi di persona usati fuori dalla rubrica: riunioni, azioni, attività, responsabili dei progetti. */
function refNames() {
  const out = [];
  for (const m of store.all('meeting')) {
    (m.d.people || []).forEach(p => out.push(p.n));
    for (const x of [...(m.d.dec || []), ...(m.d.act || [])]) (x.resp || []).forEach(n => out.push(n));
  }
  for (const k of ['pact', 'task']) for (const it of store.all(k)) ((it.d && it.d.resp) || []).forEach(n => out.push(n));
  for (const p of store.all('project')) if (p.d && p.d.owner) out.push(p.d.owner);
  return out.filter(n => n && n !== ME);
}
/** Il nome come è scritto in rubrica, se c'è un contatto con lo stesso nome a parte maiuscole e accenti. */
export const canon = n => { if (!n || n === ME) return n; const c = findContact(n); return c ? c.d.name : n; };
export const contactOf = name => findContact(name);
export const mailOfName = n => { const c = n && n !== ME ? findContact(n) : null; return c ? c.d.email || '' : ''; };
export const coOfName = n => { const c = n && n !== ME ? findContact(n) : null; return c ? firstCo(c) : ''; };

/**
 * 3.17.0, una volta: le aziende nate dalle Riunioni (solo nome, nessun dato CRM, nessuna visita né opportunità)
 * diventano «Rubrica (altro)» invece di sembrare clienti.
 */
export async function migrateRel() {
  const st = store.get('settings');
  if (!st || !st.d || st.d.coRel || !store.canWrite()) return 0;
  const used = new Set([...store.all('appt'), ...store.all('opp')].map(x => x.d && x.d.co).filter(Boolean));
  const DATA = ['code', 'piva', 'sector', 'cat', 'phone', 'email', 'web', 'addr', 'cap', 'city', 'prov', 'freq', 'notes'];
  let n = 0;
  for (const c of companies()) {
    if (c.d.rel || used.has(c.id) || DATA.some(f => String(c.d[f] ?? '').trim()) || (c.d.tags || []).length) continue;
    store.update(c.id, d => { d.rel = 'alt'; });
    n++;
  }
  await store.update('settings', d => { d.coRel = true; });
  return n;
}

export function newContact(d) {
  return store.create('contact', null, { name: '', email: '', phone: '', mobile: '', notes: '', tags: [], links: [], ...d }, { sort: 0 });
}

/**
 * Salva una persona dalle Riunioni (nome, email, azienda). Se l'azienda cambia, la nuova diventa la prima
 * collegata; le altre aziende e i ruoli restano.
 */
export function savePerson(old, name, email, az) {
  name = String(name || '').trim();
  const ct = (old && findContact(old)) || findContact(name);
  const coId = az ? ensureCompany(az) : null;
  if (!ct) {
    return newContact({ name, email: String(email || '').trim(), links: coId ? [{ co: coId, role: '' }] : [] });
  }
  store.update(ct.id, d => {
    d.name = name;
    d.email = String(email || '').trim();
    const links = (d.links || []).filter(l => coName(l.co));
    if (coId) {
      const i = links.findIndex(l => l.co === coId);
      const l = i >= 0 ? links.splice(i, 1)[0] : { co: coId, role: '' };
      links.unshift(l);
    } else if (!az && links.length) links.shift();
    d.links = links;
  });
  return ct.id;
}

export function delPerson(name) {
  const ct = findContact(name);
  if (ct) store.trash(ct.id);
}

/**
 * 3.0.0: la rubrica delle Riunioni (settings.contacts) diventa contatti e aziende cifrati, una volta sola.
 * settings.contacts resta com'è come copia di sicurezza.
 */
export async function migrate() {
  const st = store.get('settings');
  if (!st || !st.d || st.d.rubrica2 || !store.canWrite()) return false;
  const old = st.d.contacts && typeof st.d.contacts === 'object' ? st.d.contacts : {};
  const del = new Set(st.d.contactsDel || []);
  let n = 0;
  for (const [name, v] of Object.entries(old)) {
    if (!name || del.has(name) || findContact(name)) continue;
    const e = typeof v === 'string' ? { email: v, az: '' } : (v || {});
    const co = e.az ? ensureCompany(e.az) : null;
    newContact({ name, email: e.email || '', links: co ? [{ co, role: '' }] : [] });
    n++;
  }
  await store.update('settings', d => { d.rubrica2 = true; });
  return n;
}

// ---------- doppioni e unione (3.25.0) ----------
// Riunioni, attività, azioni e progetti tengono le persone per NOME; appuntamenti e opportunità per id del contatto;
// attività del CRM, appuntamenti e opportunità le aziende per id. Unire = riscrivere tutti questi riferimenti.

const uniq = a => [...new Set(a)];
/**
 * Riscrive i nomi di persona in tutto il database. map: nome esatto → nome nuovo.
 * Restituisce quanti elementi ha cambiato.
 */
export function rewriteNames(map) {
  if (!map.size || !store.canWrite()) return 0;
  const R = n => (map.has(n) ? map.get(n) : n);
  const RL = l => uniq((l || []).map(R));
  const hit = l => (l || []).some(n => map.has(n));
  let n = 0;
  for (const m of store.all('meeting')) {
    const d = m.d;
    const g = d.giro || {};
    if (!(d.people || []).some(p => map.has(p.n)) && ![...(d.dec || []), ...(d.act || [])].some(x => hit(x.resp)) && !hit(g.people)) continue;
    store.update(m.id, dd => {
      const seen = new Set();
      dd.people = (dd.people || []).map(p => ({ ...p, n: R(p.n) })).filter(p => !seen.has(p.n) && seen.add(p.n));
      [...(dd.dec || []), ...(dd.act || [])].forEach(x => { if (x.resp) x.resp = RL(x.resp); });
      if (dd.giro && Array.isArray(dd.giro.people)) dd.giro.people = RL(dd.giro.people);
    });
    n++;
  }
  const notesFix = t => String(t || '').replace(/^(Responsabili: )(.*)$/m, (all, a, b) => a + uniq(b.replace(/\.$/, '').split(', ').map(R)).join(', ') + '.');
  for (const k of ['task', 'pact']) for (const t of store.all(k)) {
    if (!hit(t.d && t.d.resp)) continue;
    store.update(t.id, d => { d.resp = RL(d.resp); if (k === 'task' && d.notes) d.notes = notesFix(d.notes); });
    n++;
  }
  for (const p of store.all('project')) if (p.d && map.has(p.d.owner)) { store.update(p.id, d => { d.owner = R(d.owner); }); n++; }
  const st = store.settings();
  const presets = Array.isArray(st.giroPresets) ? st.giroPresets : [];
  const del = st.contactsDel || [];
  if (presets.some(pr => hit(pr.people)) || del.some(x => [...map.values()].includes(x))) {
    const nv = new Set(map.values());
    store.update('settings', d => {
      if (Array.isArray(d.giroPresets)) d.giroPresets.forEach(pr => { if (Array.isArray(pr.people)) pr.people = RL(pr.people); });
      d.contactsDel = (d.contactsDel || []).filter(x => !nv.has(x));
    });
  }
  return n;
}

/**
 * Nomi scritti in modo diverso solo per maiuscole o accenti («ludovica massimino» e «Ludovica Massimino»):
 * prendono la grafia della rubrica, o quella con le maiuscole se la persona non è in rubrica.
 */
export function canonRefs() {
  if (!store.canWrite()) return 0;
  const byKey = new Map();
  for (const c of contacts()) if (c.d.name && !byKey.has(norm(c.d.name))) byKey.set(norm(c.d.name), { name: c.d.name, ct: true });
  const loose = new Map();
  for (const n of refNames()) { const k = norm(n); if (byKey.has(k)) continue; if (!loose.has(k)) loose.set(k, new Set()); loose.get(k).add(n); }
  const caps = n => (n.match(/\p{Lu}/gu) || []).length;
  for (const [k, set] of loose) if (set.size > 1) byKey.set(k, { name: [...set].sort((a, b) => caps(b) - caps(a) || a.localeCompare(b))[0] });
  const map = new Map();
  for (const n of uniq(refNames())) { const e = byKey.get(norm(n)); if (e && e.name !== n) map.set(n, e.name); }
  return rewriteNames(map);
}

/** Quante cose usano una persona (per nome e, se è un contatto, per id). */
export function usageOf(name, ctId = null) {
  const k = norm(name);
  const has = l => (l || []).some(n => norm(n) === k);
  const u = { meet: 0, task: 0, pact: 0, proj: 0, appt: 0, opp: 0 };
  if (k) {
    for (const m of store.all('meeting')) if ((m.d.people || []).some(p => norm(p.n) === k) || [...(m.d.dec || []), ...(m.d.act || [])].some(x => has(x.resp))) u.meet++;
    for (const t of store.all('task')) if (has(t.d.resp)) u.task++;
    for (const t of store.all('pact')) if (has(t.d.resp)) u.pact++;
    for (const p of store.all('project')) if (p.d.owner && norm(p.d.owner) === k) u.proj++;
  }
  if (ctId) { for (const a of store.all('appt')) if (a.d.ct === ctId) u.appt++; for (const o of store.all('opp')) if (o.d.ct === ctId) u.opp++; }
  return u;
}
export function usageCoOf(coId) {
  const u = { ppl: peopleOf(coId).length, appt: 0, opp: 0, task: 0 };
  for (const a of store.all('appt')) if (a.d.co === coId) u.appt++;
  for (const o of store.all('opp')) if (o.d.co === coId) u.opp++;
  for (const t of store.all('task')) if (t.d.co === coId) u.task++;
  return u;
}
const U_LAB = { meet: ['riunione', 'riunioni'], task: ['attività', 'attività'], pact: ['azione di progetto', 'azioni di progetto'], proj: ['progetto come responsabile', 'progetti come responsabile'], appt: ['appuntamento', 'appuntamenti'], opp: ['opportunità', 'opportunità'], ppl: ['persona', 'persone'] };
/** «3 attività, 1 riunione» */
export const usageText = u => Object.entries(u).filter(([, v]) => v).map(([k, v]) => `${v} ${U_LAB[k][v === 1 ? 0 : 1]}`).join(', ');

const blank = v => v == null || (typeof v === 'string' ? !v.trim() : Array.isArray(v) ? !v.length : false);
/** Unisce i dati di drop in keep: i campi vuoti si riempiono, quelli diversi finiscono nelle note. */
function mergeData(d, x, labels) {
  const extra = [];
  for (const [f, v] of Object.entries(x)) {
    if (['name', 'links', 'tags', 'notes', 'rel'].includes(f) || blank(v)) continue;
    if (blank(d[f])) d[f] = v;
    else if (typeof v !== 'object' && String(d[f]).trim() !== String(v).trim() && labels[f]) extra.push(`${labels[f]}: ${v}`);
  }
  d.tags = uniq([...(d.tags || []), ...(x.tags || [])]);
  const notes = [d.notes, x.notes].map(t => String(t || '').trim()).filter(Boolean);
  if (extra.length) notes.push(`Dall'unione con «${x.name}»:\n${extra.join('\n')}`);
  d.notes = uniq(notes).join('\n\n');
}
const CT_LAB = { email: 'Altra email', phone: 'Altro telefono', mobile: 'Altro cellulare' };
const CO_LAB = { code: 'Altro codice cliente', piva: 'Altra P. IVA', phone: 'Altro telefono', email: 'Altra email', web: 'Altro sito', addr: 'Altro indirizzo', city: 'Altra città', sector: 'Altro settore' };

/**
 * Unisce in un contatto (keepId) un altro contatto (id) o un nome che non è in rubrica.
 * name = nome finale (facoltativo: resta quello di keep). Tutti i riferimenti passano a keep; l'altro va nel Cestino.
 */
export async function mergeContact(keepId, { dropId = null, dropName = '', name = '' } = {}) {
  const keep = store.get(keepId); if (!keep || !store.canWrite()) return false;
  const drop = dropId ? store.get(dropId) : null;
  const oldNames = uniq([drop ? drop.d.name : dropName, keep.d.name].filter(Boolean));
  const final = String(name || keep.d.name || '').trim();
  if (drop) {
    store.update(keepId, d => {
      mergeData(d, drop.d, CT_LAB);
      const links = [...(d.links || [])];
      for (const l of drop.d.links || []) { const o = links.find(y => y.co === l.co); if (!o) links.push({ ...l }); else if (!o.role && l.role) o.role = l.role; }
      d.links = links;
    });
    for (const k of ['appt', 'opp']) for (const it of store.all(k)) if (it.d.ct === dropId) store.update(it.id, d => { d.ct = keepId; });
  }
  if (final !== keep.d.name) store.update(keepId, d => { d.name = final; });
  // tutte le grafie dei due nomi (maiuscole, accenti) diventano il nome finale
  const keys = new Set(oldNames.map(norm));
  const map = new Map(uniq(refNames()).filter(n => keys.has(norm(n)) && n !== final).map(n => [n, final]));
  for (const n of oldNames) if (n !== final) map.set(n, final);
  rewriteNames(map);
  if (drop) await store.trash(drop.id);
  return true;
}

/** Unisce un'azienda (dropId) in un'altra (keepId): persone, appuntamenti, opportunità e attività passano a keep. */
export async function mergeCompany(keepId, dropId, { name = '' } = {}) {
  const keep = store.get(keepId), drop = store.get(dropId);
  if (!keep || !drop || keepId === dropId || !store.canWrite()) return false;
  store.update(keepId, d => {
    mergeData(d, drop.d, CO_LAB);
    if ((!d.rel || d.rel === 'alt') && drop.d.rel && drop.d.rel !== 'alt') d.rel = drop.d.rel;
    if (name && name.trim()) d.name = name.trim();
  });
  for (const ct of store.all('contact')) if ((ct.d.links || []).some(l => l.co === dropId)) store.update(ct.id, d => {
    const out = [];
    for (const l of d.links || []) { const co = l.co === dropId ? keepId : l.co; const o = out.find(y => y.co === co); if (!o) out.push({ ...l, co }); else if (!o.role && l.role) o.role = l.role; }
    d.links = out;
  });
  for (const k of ['appt', 'opp', 'task']) for (const it of store.all(k)) if (it.d && it.d.co === dropId) store.update(it.id, d => { d.co = keepId; });
  await store.trash(dropId);
  return true;
}

// Chiavi per riconoscere i doppioni: stesse parole in qualsiasi ordine, a parte maiuscole, accenti e punteggiatura.
const words = s => norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(Boolean);
const personKey = s => words(s).sort().join(' ');
const LEGAL = new Set(['srl', 'srls', 'spa', 'sas', 'snc', 'sapa', 'scarl', 'scrl', 'coop', 'ltd', 'gmbh', 'inc', 'sa', 'ag', 'bv', 'sl', 'llc', 'the']);
const coKey = s => { const w = norm(s).replace(/\b(s\.?\s?r\.?\s?l|s\.?\s?p\.?\s?a|s\.?\s?a\.?\s?s|s\.?\s?n\.?\s?c)\.?(?=\s|$)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(x => x && !LEGAL.has(x)); return w.sort().join(' '); };
function groupBy(items, keysOf) {
  const parent = items.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const seen = new Map();
  items.forEach((it, i) => keysOf(it).filter(Boolean).forEach(k => { if (seen.has(k)) parent[find(i)] = find(seen.get(k)); else seen.set(k, i); }));
  const g = new Map();
  items.forEach((it, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(it); });
  return [...g.values()].filter(l => l.length > 1);
}
/**
 * Possibili doppioni tra le persone: contatti con lo stesso nome (anche a parole invertite) o la stessa email,
 * e nomi usati in riunioni/attività che corrispondono a un contatto. Ogni voce: { ct } oppure { name }.
 */
export function dupPeople() {
  const del = new Set(store.settings().contactsDel || []);
  const cts = contacts().filter(c => c.d.name).map(ct => ({ ct, name: ct.d.name }));
  const have = new Set(cts.map(x => norm(x.name)));
  const loose = new Map();
  for (const n of refNames()) if (!del.has(n) && !have.has(norm(n)) && !loose.has(norm(n))) loose.set(norm(n), { name: n });
  return groupBy([...cts, ...loose.values()], x => [personKey(x.name) && 'n:' + personKey(x.name), x.ct && x.ct.d.email ? 'e:' + norm(x.ct.d.email) : '']);
}
export function dupCompanies() {
  return groupBy(companies().filter(c => c.d.name).map(co => ({ co, name: co.d.name })), x => { const p = String(x.co.d.piva || '').replace(/\D/g, ''); return [coKey(x.name) && 'n:' + coKey(x.name), p.length > 5 ? 'p:' + p : '']; });
}
