// Chiavi del diario condiviso con un link (3.24.0). Usato dall'app del proprietario e dalla pagina degli ospiti.
// K (32 byte casuali) sta solo nel frammento "#" del link: da K si ricavano la chiave di cifratura,
// la chiave delle impronte (HMAC) e il gettone di lettura che il sito confronta con la sua impronta.
const te = new TextEncoder();
const td = new TextDecoder();
const subtle = crypto.subtle;

export const b64u = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

export const newSecret = () => b64u(crypto.getRandomValues(new Uint8Array(32)));

export async function sha256hex(str) {
  const h = new Uint8Array(await subtle.digest('SHA-256', te.encode(str)));
  return [...h].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function hkdf(raw, info) {
  const k = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) }, k, 256));
}

/** Apre K (base64url): { sid, enc, mac, read } */
export async function openShareKey(sid, k) {
  const raw = unb64u(k);
  if (raw.length !== 32) throw new Error('Link non valido.');
  const enc = await subtle.importKey('raw', await hkdf(raw, 'znk-share-enc'), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const mac = await subtle.importKey('raw', await hkdf(raw, 'znk-share-mac'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const read = b64u(await hkdf(raw, 'znk-share-read'));
  return { sid, enc, mac, read };
}

/** Impronta del contenuto (dice se un elemento è cambiato senza mostrarlo al sito). */
export async function tagOf(key, v) {
  const s = new Uint8Array(await subtle.sign('HMAC', key.mac, te.encode(JSON.stringify(v))));
  return b64u(s);
}

async function seal(key, id, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(key.sid + '|' + id) }, key.enc, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return 's1.' + b64(out);
}
async function open(key, id, str) {
  if (!str || !str.startsWith('s1.')) throw new Error('formato');
  const u = unb64(str.slice(3));
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(key.sid + '|' + id) }, key.enc, u.subarray(12)));
}
export const encObj = async (key, id, obj) => seal(key, id, te.encode(JSON.stringify(obj)));
export const decObj = async (key, id, str) => JSON.parse(td.decode(await open(key, id, str)));
export async function encFile(key, id, meta, bytes) {
  const m = te.encode(JSON.stringify(meta));
  const buf = new Uint8Array(4 + m.length + bytes.length);
  new DataView(buf.buffer).setUint32(0, m.length);
  buf.set(m, 4); buf.set(bytes, 4 + m.length);
  return seal(key, id, buf);
}
export async function decFile(key, id, str) {
  const buf = await open(key, id, str);
  const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0);
  return { meta: JSON.parse(td.decode(buf.subarray(4, 4 + n))), bytes: buf.subarray(4 + n) };
}

/** Parte del contenuto di un elemento dell'albero che viaggia nel diario condiviso. */
export const TREE = new Set(['notebook', 'section', 'group', 'page']);
export function treeVal(kind, parent, sort, d) {
  d = d || {};
  return {
    k: kind, p: parent || null, s: +sort || 0, t: String(d.title || ''), m: String(d.md || ''),
    c: kind === 'section' ? (+d.color || 3) : 0,
    a: (d.atts || []).map(a => ({ id: a.id, name: a.name || '', type: a.type || '', size: +a.size || 0, ...(/^https?:\/\//i.test(a.url || '') ? { url: a.url } : {}) })),
  };
}
export const treeTag = (key, v) => tagOf(key, [v.k, v.p, v.s, v.t, v.m, v.c, v.a.map(a => a.id)]);
