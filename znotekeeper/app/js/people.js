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
  const s = new Set(contacts().map(c => c.d.name).filter(Boolean));
  const add = n => { if (n && !del.has(n)) s.add(n); };
  for (const m of store.all('meeting')) {
    (m.d.people || []).forEach(p => add(p.n));
    for (const x of [...(m.d.dec || []), ...(m.d.act || [])]) (x.resp || []).forEach(add);
  }
  for (const k of ['pact', 'task']) for (const it of store.all(k)) ((it.d && it.d.resp) || []).forEach(add);
  for (const p of store.all('project')) add(p.d && p.d.owner);
  s.delete(ME);
  return [...s].sort((a, b) => a.localeCompare(b, 'it'));
}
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
