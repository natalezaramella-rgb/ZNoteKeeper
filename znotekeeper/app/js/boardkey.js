// Chiavi della bacheca per monitor (3.29.0). Usato dall'app del proprietario e dalla pagina della bacheca.
// Dal PIN (8 cifre) si ricavano due valori: «auth», che il sito confronta con la sua impronta, e la chiave
// che chiude K. K (32 byte casuali) cifra la copia dei dati mostrati in bacheca.
import { rand, b64, unb64 } from './crypto.js';

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = crypto.subtle;
const PIN_ITER = 600000;

export const CODE_LEN = 8;
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789'; // senza i, l, o, 0, 1: si copiano male a mano
function pickRandom(abc, n) {
  let s = '';
  while (s.length < n) for (const x of rand(32)) if (x < 256 - (256 % abc.length) && s.length < n) s += abc[x % abc.length];
  return s;
}
export const newCode = () => pickRandom(ABC, CODE_LEN);
export const newPin = () => { let p; do p = pickRandom('0123456789', 8); while (weakPin(p)); return p; };
export const newKey = () => b64(rand(32));
export const okPin = p => /^\d{8}$/.test(p);
/** Tutte cifre uguali, coppie o quartine ripetute, sequenze in fila. */
export function weakPin(p) {
  if (/^(\d)\1{7}$/.test(p) || /^(\d\d)\1{3}$/.test(p) || /^(\d{4})\1$/.test(p)) return true;
  const st = (+p[1] - +p[0] + 10) % 10;
  return (st === 1 || st === 9) && [...p].every((c, i) => !i || (+c - +p[i - 1] + 10) % 10 === st);
}

const hex = u => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
export const sha = async s => hex(new Uint8Array(await subtle.digest('SHA-256', te.encode(s))));

/** PIN → { auth (hex), wrap (chiave AES) } */
export async function fromPin(bid, pin) {
  const base = await subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('znk-board|' + bid), iterations: PIN_ITER }, base, 256);
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) });
  return {
    auth: hex(new Uint8Array(await subtle.deriveBits(p('znk-board-auth'), hk, 256))),
    wrap: await subtle.deriveKey(p('znk-board-wrap'), hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  };
}
/** Chiave K pronta per cifrare; non si può più riestrarre dal browser. */
export const importK = k => subtle.importKey('raw', unb64(k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

async function seal(key, aad, text) {
  const iv = rand(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, te.encode(text)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return 'b1.' + b64(out);
}
async function open(key, aad, box) {
  if (!String(box || '').startsWith('b1.')) throw new Error('Dati della bacheca non leggibili.');
  const u = unb64(box.slice(3));
  return td.decode(await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(aad) }, key, u.subarray(12)));
}
export const sealK = (wrap, bid, k) => seal(wrap, 'znk-board-k|' + bid, k);
export const openK = (wrap, bid, box) => open(wrap, 'znk-board-k|' + bid, box);
export const sealData = (key, bid, json) => seal(key, 'znk-board-data|' + bid, json);
export const openData = async (key, bid, box) => JSON.parse(await open(key, 'znk-board-data|' + bid, box));

// ---------- collegamento con il QR code (3.32.0) ----------
// Il monitor crea una coppia di chiavi usa e getta (P-256). Nel QR ci sono il codice e l'impronta della chiave
// pubblica, dopo il cancelletto: il telefono controlla che la chiave avuta dal sito sia proprio quella del monitor,
// poi chiude K per quella chiave. Il sito trasporta solo dati che non può aprire.
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const b64url = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function pairKey(priv, pub, code, bid, use) {
  const bits = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', unb64(pub), EC, false, []) }, priv, 256);
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(`znk-board-pair|${code}|${bid}`) }, hk, { name: 'AES-GCM', length: 256 }, false, [use]);
}
const rawPub = async k => b64(new Uint8Array(await subtle.exportKey('raw', k)));
const digest = async s => new Uint8Array(await subtle.digest('SHA-256', te.encode(s)));

/** Coppia del monitor: { priv (non estraibile), pub (base64) } */
export async function newPair() {
  const k = await subtle.generateKey(EC, false, ['deriveBits']);
  return { priv: k.privateKey, pub: await rawPub(k.publicKey) };
}
/** Quello che va nel QR dopo il cancelletto, e il controllo fatto dal telefono. */
export const pairTag = async (code, pub) => `${code}.${b64url((await digest('znk-board-pub|' + pub)).slice(0, 18))}`;
/** Quattro caratteri uguali sul monitor e sul telefono. */
export async function checkCode(code, pub) {
  const u = await digest(`znk-board-check|${code}|${pub}`);
  return [...u.slice(0, 4)].map(x => ABC[x % ABC.length]).join('').toUpperCase();
}
/** Telefono: chiude K per il monitor. */
export async function sealForMonitor(pub, code, bid, k) {
  const me = await newPair();
  return `${me.pub}|${await seal(await pairKey(me.priv, pub, code, bid, 'encrypt'), `znk-board-pair|${code}|${bid}`, k)}`;
}
/** Monitor: riapre K. */
export async function openFromPhone(priv, code, bid, box) {
  const [pub, ct] = String(box).split('|');
  return open(await pairKey(priv, pub, code, bid, 'decrypt'), `znk-board-pair|${code}|${bid}`, ct);
}
