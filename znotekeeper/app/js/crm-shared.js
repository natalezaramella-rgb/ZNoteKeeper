// CRM: dati condivisi tra i colleghi (catalogo, listini, obiettivi, copie per i superiori).
// Sono cifrati con una «chiave di gruppo» AES-256 che il sito non conosce: ogni utente del CRM ha una coppia
// ECDH (la privata è nel suo spazio cifrato) e chi ha già la chiave di gruppo la consegna avvolta ai nuovi.
// Il sito decide chi vede cosa (listini assegnati, organigramma) ma non legge il contenuto.
import { api, isOffline } from './api.js';
import { kv } from './db.js';
import { b64, unb64, rand, aesEnc, aesDec, uuid } from './crypto.js';
import { wrapFor, unwrap } from './share.js';
import * as store from './store.js';
import { S } from './store.js';

const subtle = crypto.subtle;
const te = new TextEncoder(), td = new TextDecoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const KEY_ID = 'crmkey';
const wrapCtx = uid => `crm-gk|${uid}|1`;
const aad = (id, kind) => `znk-crm-v1|${id}|${kind}`;

/** Modifiche in attesa di salvataggio (lead e campagne): id → [fn]; si riapplicano sulle versioni che arrivano dal sito. */
export const patchers = new Map();
export const SH = new Map();          // id → { id, kind, owner, acl, d, rev, by, at }
const C = { gk: null, keys: null, state: 'off', err: '', seq: 0, busy: null, loaded: false, uid: 0 };
const listeners = new Set();
export const onShared = fn => listeners.add(fn);
const emit = () => { listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } }); store.emit(); };
export const keyState = () => C.state; // off | wait | ok | err
export const keyErr = () => C.err;
export const ready = () => !!C.gk;

export function forget() { patchers.clear(); C.ah = ''; C.gk = null; C.keys = null; C.state = 'off'; C.seq = 0; C.loaded = false; C.busy = null; SH.clear(); }

// ---------- chiavi ----------
async function myKeys() {
  let it = store.get(KEY_ID);
  if (!it || !it.d || !it.d.priv) {
    const k = await subtle.generateKey(ECDH, true, ['deriveBits']);
    const d = { priv: b64(await subtle.exportKey('pkcs8', k.privateKey)), pub: b64(await subtle.exportKey('spki', k.publicKey)), gk: null };
    await store.save(KEY_ID, { kind: 'crmkey', parent_id: null, sort: 0, d });
    it = store.get(KEY_ID);
  }
  return { d: it.d, encPriv: await subtle.importKey('pkcs8', unb64(it.d.priv), ECDH, false, ['deriveBits']), pub_enc: it.d.pub };
}
async function setGk(raw) {
  C.gk = await subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  C.gkRaw = raw;
  const it = store.get(KEY_ID);
  if (it && it.d && it.d.gk !== b64(raw)) await store.update(KEY_ID, d => { d.gk = b64(raw); });
}

/** Prepara le chiavi: crea la propria coppia, riceve o crea la chiave di gruppo, la consegna ai colleghi. */
export function init() {
  if (C.busy) return C.busy;
  C.busy = (async () => {
    if (!S.me || !S.me.crm) { C.state = 'off'; return; }
    C.uid = S.me.crm.id;
    await loadCache();
    try {
      if (!store.canWrite() && !store.get(KEY_ID)) throw Object.assign(new Error('offline'), { code: 'offline' });
      const keys = await myKeys();
      C.keys = keys;
      if (keys.d.gk && !C.gk) await setGk(unb64(keys.d.gk));
      if (S.offline) { C.state = C.gk ? 'ok' : 'wait'; return; }
      let r = await api('GET', 'crm/keys', undefined, { quiet: true });
      if (r.pub !== keys.pub_enc) { await api('POST', 'crm/keys/pub', { pub: keys.pub_enc }, { quiet: true }); r = await api('GET', 'crm/keys', undefined, { quiet: true }); }
      if (r.gk) {
        // Vale sempre la chiave consegnata dal sito (quella salvata nello spazio può essere di prima).
        const raw = await unwrap(keys, r.gk, wrapCtx(C.uid));
        if (!C.gkRaw || b64(raw) !== b64(C.gkRaw)) { await setGk(raw); SH.clear(); C.rows = new Map(); C.seq = 0; }
      } else if (C.gk && r.any) {
        // Chiave vecchia: i colleghi ne hanno un'altra, si aspetta che la consegnino.
        C.gk = null; C.gkRaw = null; SH.clear(); C.rows = new Map(); C.seq = 0;
        await store.update(KEY_ID, d => { d.gk = null; });
      } else if (C.gk && !r.any) {
        await api('POST', 'crm/keys/init', { gk: await wrapFor(C.gkRaw, keys.pub_enc, wrapCtx(C.uid)) }, { quiet: true });
        r = await api('GET', 'crm/keys', undefined, { quiet: true });
      }
      if (!C.gk && !r.any) {
        // Primo utente del CRM: crea la chiave di gruppo.
        const raw = rand(32);
        await api('POST', 'crm/keys/init', { gk: await wrapFor(raw, keys.pub_enc, wrapCtx(C.uid)) }, { quiet: true });
        await setGk(raw);
        r = await api('GET', 'crm/keys', undefined, { quiet: true });
      }
      C.state = C.gk ? 'ok' : 'wait';
      if (C.gk) await grantOthers(r.members);
      if (C.gk) await pull(true);
    } catch (e) {
      if (isOffline(e)) { C.state = C.gk ? 'ok' : 'wait'; }
      else { C.state = C.gk ? 'ok' : 'err'; C.err = e.message || String(e); console.warn('CRM chiavi', e); }
    } finally {
      C.busy = null; emit();
    }
  })();
  return C.busy;
}

async function grantOthers(members) {
  const grants = [];
  for (const m of members || []) if (m.pub && !m.has && m.id !== C.uid) grants.push({ uid: m.id, pub: m.pub, gk: await wrapFor(C.gkRaw, m.pub, wrapCtx(m.id)) });
  if (grants.length) await api('POST', 'crm/keys/grant', { grants }, { quiet: true });
}

// ---------- dati condivisi ----------
const cacheKey = () => 'crm-shared-' + C.uid;
async function decryptRow(r) {
  if (r.deleted || !r.data) return null;
  const d = JSON.parse(td.decode(await aesDec(C.gk, JSON.parse(r.data), aad(r.id, r.kind))));
  const x = { id: r.id, kind: r.kind, owner: r.owner, acl: r.acl || [], parent: r.parent || '', ref: r.ref || '', flag: r.flag || 0, d, rev: r.rev, by: r.by, at: r.at };
  for (const f of patchers.get(r.id) || []) f(x);
  return x;
}
async function loadCache() {
  if (C.loaded) return;
  const c = await kv.get(cacheKey());
  const it = store.get(KEY_ID);
  if (c && it && it.d && it.d.gk) {
    if (!C.gk) await setGk(unb64(it.d.gk));
    C.seq = c.seq || 0;
    C.bad = 0;
    for (const r of c.rows || []) { try { const x = await decryptRow(r); if (x) SH.set(x.id, x); } catch (e) { C.bad++; } }
    C.rows = new Map((c.rows || []).map(r => [r.id, r]));
  }
  C.loaded = true;
}
let lastGrant = 0;
/** Scarica le novità (cifrate) e le apre; ogni tanto consegna la chiave ai colleghi nuovi. */
export async function pull(full = false) {
  if (!C.gk || S.offline) return false;
  if (Date.now() - lastGrant > 5000 && C.keys) {
    lastGrant = Date.now();
    try { const r = await api('GET', 'crm/keys', undefined, { quiet: true }); await grantOthers(r.members); } catch (e) { /* */ }
  }
  if (!C.rows) C.rows = new Map();
  // Con righe che non si aprivano (chiave cambiata) si riscarica tutto.
  let since = full && (!C.rows.size || C.bad) ? 0 : C.seq;
  if (since === 0) { C.bad = 0; }
  let changed = false;
  for (let n = 0; n < 20; n++) {
    const r = await api('GET', `crm/shared?since=${since}&ah=${C.ah || ''}`, undefined, { quiet: true });
    for (const row of r.items) {
      changed = true;
      if (row.deleted) { C.rows.delete(row.id); SH.delete(row.id); continue; }
      C.rows.set(row.id, row);
      try { const x = await decryptRow(row); if (x) SH.set(x.id, x); } catch (e) { C.bad = (C.bad || 0) + 1; console.warn('CRM: elemento non leggibile', row.id); }
    }
    // Elenco di ciò che si può vedere: il sito lo manda solo se è cambiato.
    const alive = r.alive ? new Set(r.alive) : null;
    C.ah = r.ah || '';
    if (alive) for (const id of [...SH.keys()]) if (!alive.has(id) && !patchers.has(id)) { SH.delete(id); C.rows.delete(id); changed = true; }
    since = C.seq = Math.max(C.seq, r.seq);
    if (!r.more) break;
  }
  await kv.set(cacheKey(), { seq: C.seq, rows: [...C.rows.values()] });
  if (changed) emit();
  return changed;
}

export const sAll = kind => [...SH.values()].filter(x => x.kind === kind);
export const sGet = id => SH.get(id) || null;

/** Salva elementi condivisi: [{ id?, kind, d, acl?, deleted? }]. */
export async function sPut(list) {
  if (!C.gk) throw new Error('Chiave del CRM non ancora disponibile.');
  const items = [];
  for (const x of list) {
    const id = x.id || uuid();
    const cur = SH.get(id);
    const o = { id, kind: x.kind, base_rev: cur ? cur.rev : undefined, force: true };
    if (x.deleted) o.deleted = true;
    else o.data = JSON.stringify(await aesEnc(C.gk, te.encode(JSON.stringify(x.d)), aad(id, x.kind)));
    if (x.acl) o.acl = x.acl;
    items.push(o);
  }
  const ids = [];
  for (let i = 0; i < items.length; i += 250) {
    const r = await api('POST', 'crm/shared', { items: items.slice(i, i + 250) });
    for (const res of r.results) if (res.error) throw new Error(res.error === 'znk_forbidden' ? 'Non hai il permesso di modificarlo.' : 'Salvataggio non riuscito (' + res.error + ').');
  }
  for (const it of items) {
    ids.push(it.id);
    const src = list[items.indexOf(it)];
    if (it.deleted) SH.delete(it.id);
    else SH.set(it.id, { ...(SH.get(it.id) || { owner: C.uid, acl: src.acl || [] }), id: it.id, kind: it.kind, d: src.d, ...(src.acl ? { acl: src.acl } : {}) });
  }
  emit();
  pull().catch(() => {});
  return ids;
}
/**
 * Scrittura con controllo delle versioni (lead e campagne): list = [{ id, kind, d, acl?, parent?, ref?, flag?, rev?, deleted? }].
 * Non cambia SH; restituisce gli esiti del sito, nello stesso ordine: [{ id, rev } | { id, error }].
 */
export async function sPutRaw(list) {
  if (!C.gk) throw new Error('Chiave del CRM non ancora disponibile.');
  const out = [];
  for (let i = 0; i < list.length; i += 250) {
    const items = [];
    for (const x of list.slice(i, i + 250)) {
      const o = { id: x.id, kind: x.kind };
      if (x.rev) o.base_rev = x.rev;
      if (x.deleted) o.deleted = true;
      else o.data = JSON.stringify(await aesEnc(C.gk, te.encode(JSON.stringify(x.d)), aad(x.id, x.kind)));
      for (const k of ['acl', 'parent', 'ref', 'flag']) if (x[k] !== undefined) o[k] = x[k];
      items.push(o);
    }
    out.push(...(await api('POST', 'crm/shared', { items })).results);
  }
  return out;
}
/** Un elemento che non viaggia con la sincronizzazione (file di una campagna). */
export async function sFetch(id) {
  const r = await api('GET', 'crm/shared/item?id=' + encodeURIComponent(id));
  return JSON.parse(td.decode(await aesDec(C.gk, JSON.parse(r.data), aad(r.id, r.kind))));
}
export const changed = emit;
export const sDel = (id, kind) => sPut([{ id, kind, deleted: true }]);
export async function assign(id, uids) {
  const r = await api('POST', 'crm/assign', { id, uids });
  const x = SH.get(id); if (x) x.acl = r.acl;
  emit();
  pull().catch(() => {});
  return r.acl;
}
