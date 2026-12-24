// Collegamento di un monitor dal telefono (3.32.0): si apre inquadrando il QR code della bacheca.
// Elenco delle bacheche → PIN → la chiave della bacheca passa al monitor, chiusa per lui.
import { fromPin, openK, pairTag, checkCode, sealForMonitor } from '../js/boardkey.js';

const CFG = JSON.parse(document.getElementById('znk-config').textContent);
const root = document.getElementById('board');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = q => root.querySelector(q);
const TAG = location.hash.slice(1);
const CODE = TAG.split('.')[0];
let P = null; // { pub, boards, check }

async function call(path, body) {
  let res;
  try {
    res = await fetch(CFG.rest + 'wall/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  } catch (e) { throw new Error('Nessuna connessione con il sito: riprova.'); }
  let j = null;
  try { j = await res.json(); } catch (e) { /* risposta vuota */ }
  if (!res.ok || !j) throw Object.assign(new Error((j && j.message) || `Errore del sito (${res.status}).`), { code: j && j.code });
  return j;
}
function msg(title, text, more = '') {
  root.innerHTML = `<main class="lk end"><h1 tabindex="-1">${esc(title)}</h1><p>${esc(text)}</p>${more}</main>`;
  $('h1').focus();
}
const gone = e => msg('QR code scaduto', e.message);
const checkBox = () => `<p class="chk">Sul monitor deve esserci <b>${esc(P.check)}</b>. Se è diverso, non continuare.</p>`;

function list(err = '') {
  const l = P.boards;
  if (!l.length) { msg('Nessuna bacheca in elenco', 'In ZNoteKeeper, Impostazioni › Bacheche, spunta «Mostra nell\'elenco del telefono».', `<a class="go" href="${esc(CFG.app)}">Apri ZNoteKeeper</a>`); return; }
  root.innerHTML = `<main class="lk"><h1 tabindex="-1">Quale bacheca?</h1>${checkBox()}<p class="err" role="alert">${esc(err)}</p>
    <div class="ls">${l.map((b, i) => `<button type="button" data-i="${i}"><b>${esc(b.name)}</b>${b.expired ? '<small>PIN scaduto</small>' : ''}</button>`).join('')}</div></main>`;
  $('.ls').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) pick(l[+b.dataset.i]); });
  $('h1').focus();
}
function pick(b) {
  if (b.expired) {
    msg('PIN scaduto', `Il PIN di «${b.name}» va rinnovato in ZNoteKeeper, Impostazioni › Bacheche. Poi inquadra di nuovo il QR code.`, `<a class="go" href="${esc(CFG.app)}">Apri ZNoteKeeper</a><button type="button" class="alt">Scegli un'altra bacheca</button>`);
    $('.alt').addEventListener('click', () => list());
    return;
  }
  root.innerHTML = `<form class="lk" autocomplete="off"><h1>${esc(b.name)}</h1>${checkBox()}
    <label for="lp">PIN di 8 cifre</label><input id="lp" type="text" inputmode="numeric" maxlength="8" autocomplete="off" required>
    <label for="ln">Nome di questo monitor <small>(facoltativo)</small></label><input id="ln" type="text" maxlength="60" autocomplete="off" placeholder="per esempio Ingresso">
    <p class="err" role="alert"></p><button class="go">Avvia sul monitor</button><button type="button" class="alt">Scegli un'altra bacheca</button></form>`;
  const pin = $('#lp'), err = $('.err'), go = $('.go');
  let busy = false;
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 8); });
  $('.alt').addEventListener('click', () => { if (!busy) list(); });
  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    if (pin.value.length !== 8) { err.textContent = 'Il PIN ha 8 cifre.'; pin.focus(); return; }
    busy = true; go.disabled = true; err.textContent = 'Controllo il PIN…';
    try {
      const { auth, wrap } = await fromPin(b.bid, pin.value);
      const r = await call('pair/open', { code: CODE, bid: b.bid, auth, name: $('#ln').value });
      const k = await openK(wrap, b.bid, r.kwrap);
      await call('pair/done', { code: CODE, grant: r.grant, box: await sealForMonitor(P.pub, CODE, b.bid, k) });
      msg('Fatto', `«${b.name}» parte sul monitor tra pochi secondi. Puoi chiudere questa pagina.`);
    } catch (x) {
      if (x.code === 'znk_pair_gone') { gone(x); return; }
      busy = false; go.disabled = false; err.textContent = x.message;
      if (x.code === 'znk_board_pin') { pin.value = ''; pin.focus(); }
    }
  });
  pin.focus();
}

(async () => {
  if (!window.isSecureContext || !crypto.subtle) { msg('Serve una connessione sicura', 'Apri la pagina con un indirizzo che inizia per https.'); return; }
  if (!/^[a-z2-9]{8}\.[\w-]{24}$/.test(TAG)) { msg('Inquadra il QR code', 'Questa pagina si apre inquadrando con il telefono il QR code che c\'è sul monitor.'); return; }
  try {
    const r = await call('pair/info', { code: CODE });
    if (await pairTag(CODE, r.pub) !== TAG) { msg('Collegamento non sicuro', 'La chiave ricevuta non è quella del monitor. Inquadra di nuovo il QR code.'); return; }
    P = { ...r, check: await checkCode(CODE, r.pub) };
    list();
  } catch (e) {
    if (e.code === 'znk_pair_gone') gone(e);
    else { msg('Monitor non raggiunto', e.message, '<button type="button" class="go">Riprova</button>'); $('.go').addEventListener('click', () => location.reload()); }
  }
})();
window.addEventListener('hashchange', () => location.reload());
