// Orologio Galaxy Watch / Wear OS (3.38.0): conferma del collegamento chiesto dall'orologio con un QR code.
// L'orologio sceglie da solo il proprio token e una chiave di passaggio, e mette nel QR code l'impronta del token
// e la chiave. Tutto sta dopo il «#» dell'indirizzo, quindi al sito non arriva: qui chiudiamo la chiave dello spazio
// con quella chiave e il sito la tiene, chiusa, finché l'orologio non la ritira (15 minuti, una volta sola).
import { esc, sheet, toast } from './ui.js';
import { api, CFG } from './api.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { aesEnc, unb64 } from './crypto.js';
import { askPassword } from './lock.js';

const KEY = 'znk-watch';
const std = s => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return t + '='.repeat((4 - t.length % 4) % 4); };

/** Il QR code apre l'app con #w=<impronta>.<chiave>: si tiene da parte fino allo sblocco, solo in questa scheda. */
export function capture() {
  const m = location.hash.match(/^#w=([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22})$/);
  if (!m) return false;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ h: m[1], k: m[2], t: Date.now() }));
    history.replaceState(null, '', location.pathname + location.search);
  } catch (e) { /* */ }
  return true;
}

function pending() {
  let v = null;
  try {
    v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    sessionStorage.removeItem(KEY);
  } catch (e) { /* */ }
  return v && v.h && v.k && Date.now() - v.t < 10 * 60000 ? v : null;
}

/** Quattro cifre uguali su orologio e telefono (Pairing.check dell'app dell'orologio). */
export function checkCode(hash) {
  const n = (hash[0] * 16777216 + hash[1] * 65536 + hash[2] * 256 + hash[3]) % 10000;
  return String(n).padStart(4, '0');
}

/** Dopo lo sblocco: se è stato inquadrato il QR code di un orologio, chiede la conferma con la password delle note. */
export async function pendingFlow() {
  const v = pending();
  if (!v) return;
  if (app.readonly || S.offline) { toast('Per collegare l\'orologio serve la connessione: riprova quando sei online.'); return; }
  const hash = unb64(std(v.h));
  const p = await askPassword('Collegare l\'orologio?', `Continua solo se sul tuo orologio leggi il codice ${checkCode(hash)}. L'orologio potrà leggere elenchi e attività, spuntarle e aggiungerne. Inserisci la password delle note.`);
  if (!p) return;
  try {
    const k = await crypto.subtle.importKey('raw', unb64(std(v.k)), { name: 'AES-GCM' }, false, ['encrypt']);
    const wrapped = await aesEnc(k, S.space.raw, 'znk-widget');
    const watch = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
    await api('POST', 'widget/pair', { auth: p.auth, wrapped, watch });
    sheet('<h3>Orologio collegato</h3><p class="muted">Tra qualche secondo l\'orologio mostra le tue attività. Per scollegarlo: Impostazioni › Sicurezza › Dispositivi collegati.</p><div class="row-end"><button class="btn primary" data-close>Fatto</button></div>');
  } catch (e) { toast(e.message); }
}

/** Impostazioni › Orologio: come si installa e si collega. */
export function help() {
  const el = sheet(`<h3>Galaxy Watch</h3>
    <p class="muted"><b>Collegare.</b> Apri ZNoteKeeper sull'orologio: compare un QR code. Inquadralo con la fotocamera del telefono, apri il link, sblocca ZNoteKeeper, controlla che le quattro cifre siano le stesse e inserisci la password delle note.</p>
    <p class="muted"><b>Riquadro.</b> Dal quadrante scorri verso sinistra fino a «Aggiungi riquadri» e scegli ZNoteKeeper.</p>
    <p class="muted"><b>Installare.</b> L'app non è sul Play Store: si installa dal PC con il debug wireless dell'orologio.</p>
    <div class="row-end" style="flex-wrap:wrap"><a class="btn ghost" href="${esc(CFG.assets)}widget/znotekeeper-watch.apk" download="ZNoteKeeper-watch.apk">Scarica app</a><button class="btn primary" data-close>Chiudi</button></div>`);
  return el;
}
