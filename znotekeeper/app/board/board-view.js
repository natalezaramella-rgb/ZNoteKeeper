// Bacheca per monitor (3.29.0): pagina pubblica. QR code o PIN → copia cifrata dei dati → pagine a rotazione.
// All'indirizzo unico (senza codice) si parte dal QR code e ci si torna quando il PIN scade.
// Pensata per 1920×1080; le misure sono in rem legati alla finestra, quindi si adatta agli altri monitor 16:9.
import { ic, installSprite } from '../js/icons.js';
import { $, esc, pad, isoDay, dayDiff, parseDay, fmtDay } from '../js/ui.js';
import { mdToHtml, mdInline } from '../js/md.js';
import { fromPin, openK, importK, openData, newPair, pairTag, checkCode, openFromPhone, CODE_LEN } from '../js/boardkey.js';

const CFG = JSON.parse(document.getElementById('znk-config').textContent);
const root = $('#board');
const POLL = 30; // secondi tra un aggiornamento e l'altro, se le impostazioni non dicono altro
const HOLD = 5 * 60 * 1000; // ferma da così tanto senza tocchi: la bacheca riparte da sola
installSprite();

// ---------- memoria del monitor ----------
// La chiave sta in IndexedDB come CryptoKey non estraibile: resta usabile solo da questo browser.
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('znk-board', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function kv(mode, fn) {
  const db = await idb();
  try { return await new Promise((res, rej) => { const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); } finally { db.close(); }
}
// L'indirizzo unico e quello di ogni bacheca hanno ciascuno la propria memoria: più finestre non si pestano i piedi.
const SLOT = CFG.bid ? 'board:' + CFG.bid : 'wall';
const remember = v => kv('readwrite', s => s.put(v, SLOT)).catch(() => {});
const get = k => kv('readonly', s => s.get(k)).catch(() => null);
const drop = k => kv('readwrite', s => s.delete(k)).catch(() => {});
async function recall() {
  const me = await get(SLOT);
  if (me) return me;
  const old = await get('board'); // prima della 3.32.0 la memoria era una sola
  return old && (!CFG.bid || CFG.bid === old.bid) ? old : null;
}
async function forget() {
  const me = await recall(), old = await get('board');
  await drop(SLOT);
  if (me && old && old.token === me.token) await drop('board');
}

async function call(path, body, token) {
  let res;
  const base = CFG.rest + 'wall/' + path;
  try {
    res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { 'X-ZNK-Board': token } : {}) }, body: JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  } catch (e) { throw Object.assign(new Error('Nessuna connessione con il sito.'), { offline: true }); }
  let j = null;
  try { j = await res.json(); } catch (e) { /* risposta vuota */ }
  if (!res.ok || !j) throw Object.assign(new Error((j && j.message) || `Errore del sito (${res.status}).`), { code: j && j.code, status: res.status });
  return j;
}

// ---------- tema ----------
// Vale quello scelto in Impostazioni; il pulsante sulla bacheca lo cambia solo su questo monitor.
let baseTheme = '';
const ownTheme = () => { try { const t = localStorage.getItem('znk-board-theme'); return ['dark', 'light'].includes(t) ? t : ''; } catch (e) { return ''; } };
function applyTheme() {
  const t = ownTheme() || baseTheme;
  if (t) document.documentElement.dataset.theme = t; else document.documentElement.removeAttribute('data-theme');
  const b = $('.wtheme', root), dark = isDark();
  if (b) { b.innerHTML = ic(dark ? 'sun' : 'moon'); b.title = dark ? 'Passa al tema chiaro' : 'Passa al tema scuro'; b.setAttribute('aria-label', b.title); }
}
function isDark() {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  c.fillStyle = getComputedStyle(document.body).backgroundColor; c.fillRect(0, 0, 1, 1);
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
  return r * 0.3 + g * 0.59 + b * 0.11 < 128;
}
function flipTheme() {
  try { localStorage.setItem('znk-board-theme', isDark() ? 'light' : 'dark'); } catch (e) { /* */ }
  applyTheme();
}

// ---------- QR code ----------
let Q = null; // { priv, code, secret, exp, t0, timer }
function endPair() { if (Q) { clearTimeout(Q.timer); Q = null; } }
function drawQr(canvas, text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), cell = 8, pad = 4 * cell, g = canvas.getContext('2d');
  canvas.width = canvas.height = n * cell + pad * 2;
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); // sempre scuro su bianco: lo legge ogni telefono
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect(pad + x * cell, pad + y * cell, cell, cell);
}
function askQr(msg = '') {
  stop(); endPair();
  baseTheme = '';
  root.classList.remove('held');
  root.innerHTML = `<section class="wqr"><button type="button" class="wtheme"></button>
    <div class="wqrc"><canvas role="img" aria-label="QR code per collegare questo monitor"></canvas></div>
    <div class="wqrt"><h1>Bacheca</h1>${msg ? `<p class="wold">${esc(msg)}</p>` : ''}
      <ol><li>Inquadra il QR code con il telefono</li><li>Controlla che il codice sia <b class="wchk">····</b></li><li>Scegli la bacheca e scrivi il PIN</li></ol>
      <p class="wqs" role="status">Preparo il QR code…</p><button type="button" class="wpinhere">Scrivi il PIN qui</button></div></section>`;
  $('.wpinhere', root).addEventListener('click', () => { endPair(); askPin(); });
  applyTheme();
  const q = Q = { timer: null };
  newQr(q);
}
const say = t => { const e = $('.wqs', root); if (e && e.textContent !== t) e.textContent = t; };
async function newQr(q) {
  try {
    const { priv, pub } = await newPair();
    const r = await call('pair/new', { pub, old: q.code, secret: q.secret });
    const url = `${new URL(CFG.link, location.href).href}#${await pairTag(r.code, pub)}`, chk = await checkCode(r.code, pub);
    if (Q !== q) return;
    Object.assign(q, { priv, code: r.code, secret: r.secret, exp: Date.now() + (r.ttl - 20) * 1000, t0: q.t0 || Date.now() });
    drawQr($('.wqrc canvas', root), url);
    $('.wchk', root).textContent = chk;
    $('.wqrc', root).classList.add('on');
    say('Il QR code si rinnova da solo.');
    q.timer = setTimeout(() => poll(q), 2000);
  } catch (e) {
    if (Q !== q) return;
    $('.wqrc', root).classList.remove('on');
    say(`${e.message} Riprovo tra poco.`);
    q.timer = setTimeout(() => newQr(q), 15000);
  }
}
/** Chiede spesso nei primi dieci minuti, poi con più calma: il monitor può restare qui per giorni. */
async function poll(q) {
  if (Q !== q) return;
  if (Date.now() > q.exp) { newQr(q); return; }
  let wait = Date.now() - q.t0 < 600000 ? 2500 : 8000;
  try {
    const r = await call('pair/poll', { code: q.code, secret: q.secret });
    if (Q !== q) return;
    if (r.box) {
      const me = { bid: r.bid, token: r.token, key: await importK(await openFromPhone(q.priv, q.code, r.bid, r.box)) };
      await remember(me);
      endPair();
      start(me);
      return;
    }
    if (r.seen) { say('Telefono collegato: scegli la bacheca e scrivi il PIN.'); wait = 1500; }
  } catch (e) {
    if (Q !== q) return;
    if (!e.offline && e.status !== 503) { newQr(q); return; }
    say(e.message);
  }
  q.timer = setTimeout(() => poll(q), wait);
}
/** Da dove si comincia: l'indirizzo unico mostra il QR code, quello di una bacheca chiede il PIN. */
const enter = msg => CFG.bid ? askPin(msg) : askQr(msg);

// ---------- PIN ----------
function askPin(msg = '') {
  stop();
  root.classList.remove('held');
  baseTheme = '';
  let bid = CFG.bid;
  try { bid = bid || localStorage.getItem('znk-board-code') || ''; } catch (e) { /* */ }
  const needCode = !CFG.bid;
  root.innerHTML = `<form class="wpin" autocomplete="off">
    <button type="button" class="wtheme"></button>
    <div class="logo">ZN</div><h1>Bacheca</h1>
    ${needCode ? `<label class="wcode"><span>Codice della bacheca</span><input id="wCode" type="text" maxlength="${CODE_LEN}" value="${esc(bid)}" autocapitalize="off" spellcheck="false" autocomplete="off"></label>` : ''}
    <label class="sr" for="wPin">PIN di 8 cifre</label>
    <div class="wbox"><input id="wPin" type="text" inputmode="numeric" maxlength="8" autocomplete="off" aria-describedby="wMsg"><div class="wdots" aria-hidden="true">${'<i></i>'.repeat(8)}</div></div>
    <p id="wMsg" role="alert">${esc(msg) || '&nbsp;'}</p>
    <div class="wkeys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '←'].map(k => `<button type="button" data-k="${k}" aria-label="${k === 'C' ? 'Cancella tutto' : k === '←' ? 'Cancella una cifra' : k}">${k}</button>`).join('')}</div>
    <button type="button" class="wpinhere">Collega con il telefono</button>
  </form>`;
  const pin = $('#wPin'), out = $('#wMsg'), dots = [...root.querySelectorAll('.wdots i')];
  let busy = false, code = $('#wCode');
  $('.wpinhere', root).addEventListener('click', () => { if (busy) return; if (CFG.bid) location.href = CFG.generic; else askQr(); });
  // Se ci sono bacheche in elenco si sceglie il nome, invece di copiare il codice.
  if (needCode) call('list', {}).then(r => {
    if (!code.isConnected || busy || !r.boards.length) return;
    const s = document.createElement('select');
    s.id = 'wCode';
    for (const b of r.boards) s.add(new Option(b.name, b.bid, false, b.bid === bid));
    code.replaceWith(s); code = s;
    s.previousElementSibling.textContent = 'Quale bacheca?';
    s.addEventListener('change', () => pin.focus());
    pin.focus();
  }).catch(() => {});
  const show = () => dots.forEach((d, i) => { d.className = i < pin.value.length ? 'on' : i === pin.value.length ? 'cur' : ''; });
  const go = async () => {
    if (busy || pin.value.length < 8) return;
    const b = needCode ? code.value.trim().toLowerCase() : CFG.bid;
    if (b.length !== CODE_LEN) { out.textContent = `Scrivi il codice di ${CODE_LEN} caratteri: è la fine dell'indirizzo diretto, in ZNoteKeeper, sezione Bacheche.`; code.focus(); return; }
    busy = true; pin.disabled = true; out.textContent = 'Controllo il PIN…';
    try {
      const { auth, wrap } = await fromPin(b, pin.value);
      const r = await call('open', { bid: b, auth });
      const me = { bid: b, token: r.token, key: await importK(await openK(wrap, b, r.kwrap)) };
      await remember(me);
      try { localStorage.setItem('znk-board-code', b); } catch (e) { /* */ }
      start(me);
    } catch (e) {
      busy = false; pin.disabled = false; pin.value = ''; show(); out.textContent = e.message; pin.focus();
    }
  };
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 8); show(); go(); });
  root.querySelector('.wkeys').addEventListener('click', e => {
    const k = e.target.closest('[data-k]');
    if (!k || busy) return;
    const v = k.dataset.k;
    pin.value = v === 'C' ? '' : v === '←' ? pin.value.slice(0, -1) : (pin.value + v).slice(0, 8);
    show(); go();
  });
  root.querySelector('form').addEventListener('submit', e => { e.preventDefault(); go(); });
  show(); applyTheme();
  (needCode && !bid ? code : pin).focus();
}

// ---------- pagine ----------
// Ogni pagina: title, html(dati, giorni) → contenuto (se è più alto dello schermo scorre da solo), note(dati, giorni) → riassunto in alto.
// Una pagina nuova si aggiunge qui e in PAGES di js/board.js.
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ini = n => String(n).split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const hue = n => `var(--s${[...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) % 6 + 1})`;
const safeCss = c => /^(#[0-9A-Fa-f]{6}|var\(--[a-z0-9-]+(,\s*#[0-9A-Fa-f]{3,8})?\))$/.test(c || '') ? c : 'var(--muted)';
const who = r => (r || []).length ? `<span class="wwho">${r.slice(0, 2).map(n => `<span class="wav" style="--c:${hue(n)}">${esc(ini(n))}</span>`).join('')}<span class="nm">${esc(r[0])}${r.length > 1 ? ` +${r.length - 1}` : ''}</span></span>` : '';
const cls = d => { const n = dayDiff(d); return n < 0 ? 'late' : n === 0 ? 'today' : n === 1 ? 'tom' : ''; };
const dayLab = x => { const n = dayDiff(x.d); return (n < -1 ? `${-n} giorni fa` : fmtDay(x.d)) + (x.h && n >= 0 ? ` ${x.h}` : ''); };
const within = days => x => dayDiff(x.d) <= days;
const empty = (h, p) => `<div class="wempty">${ic('check')}<h2>${h}</h2><p>${p}</p></div>`;

function projCard(p, days) {
  const due = p.due.filter(within(days)), late = due.filter(x => dayDiff(x.d) < 0).length;
  const at = p.at ? fmtDay(isoDay(new Date(p.at))) : '';
  return `<article class="wcard">
    <header><h2>${mdInline(p.t)}</h2>${p.st ? `<span class="wst" style="--c:${safeCss(p.stc)}">${esc(p.st)}</span>` : ''}</header>
    <div class="wown">${p.ow ? `<span class="wav" style="--c:${hue(p.ow)}">${esc(ini(p.ow))}</span><b>${esc(p.ow)}</b>` : '<span class="none">Senza responsabile</span>'}</div>
    <div class="wstate"><div class="md">${p.md ? mdToHtml(p.md) : '<p class="none">Nessuno stato scritto.</p>'}</div></div>
    ${at ? `<div class="wat">Stato: ${esc(at.toLowerCase())}</div>` : ''}
    <footer class="${late ? 'late' : due.length ? 'soon' : ''}">${due.length ? `<div class="wsum">${late ? plural(late, 'scaduta', 'scadute') : ''}${late && due.length > late ? ' · ' : ''}${due.length > late ? `${due.length - late} in scadenza` : ''}</div>
      ${due.slice(0, 2).map(x => `<div class="wd"><span class="wday ${cls(x.d)}">${esc(dayLab(x))}</span><span class="tt">${mdInline(x.t)}</span></div>`).join('')}` : '<div class="wsum none">Nessuna attività in scadenza</div>'}</footer>
  </article>`;
}
function dueRow(x) {
  const late = dayDiff(x.d) < 0, when = late ? dayLab(x) : x.h;
  const sub = [x.up, x.p || x.l].filter(Boolean).join(' › ');
  return `<div class="wrow ${cls(x.d)}${x.k ? ' stripe' : ''}"${tinted(x)[1]}><div class="wmain"><div class="tt">${x.s ? ic('star', 'sm') : ''}${mdInline(x.t)}</div><div class="sub">${x.st ? `<b>${esc(x.st)}</b> · ` : ''}${esc(sub)}</div></div>
    <div class="wend">${when ? `<span class="wday ${cls(x.d)}">${esc(when)}</span>` : ''}${who(x.r)}</div></div>`;
}
// Scadenze raggruppate: tutte le scadute insieme (ogni riga dice da quando), poi un gruppo per giorno.
function dueGroups(l) {
  const out = [];
  for (const x of l) {
    const late = dayDiff(x.d) < 0, k = late ? 'late' : x.d;
    let g = out[out.length - 1];
    if (!g || g.k !== k) {
      const n = dayDiff(x.d), long = parseDay(x.d).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
      g = { k, c: cls(x.d), t: late ? 'Scadute' : n === 0 ? 'Oggi' : n === 1 ? 'Domani' : long, s: !late && n < 2 ? long : '', items: [] };
      out.push(g);
    }
    g.items.push(x);
  }
  return out;
}
const dueGroup = g => `<section><h2 class="wday-h ${g.c}"><span>${esc(g.t)}</span>${g.s ? `<small>${esc(g.s)}</small>` : ''}<b>${g.items.length}</b></h2><div class="wrows">${g.items.map(dueRow).join('')}</div></section>`;
// ---------- pagine «Calendario» e «Attività» (se ne possono aggiungere più d'una) ----------
// Dati: { view, group, due, back, ahead, items, more }. In items: c = completata, a = appuntamento, e = quando sparisce.
/** Colore dell'elenco: classe e variabile. */
const tinted = x => x.k ? [' tint', ` style="--lc:${safeCss(x.k)}"`] : ['', ''];
const toneOf = x => x.c ? 'done' : x.a ? (dayDiff(x.d) === 0 ? 'appt today' : 'appt') : x.d ? cls(x.d) : '';
const isLate = x => !!x.d && !x.c && !x.a && dayDiff(x.d) < 0;
const live = d => d.items.map(x => d.color === 'due' && x.k ? { ...x, k: '' } : x).filter(x => (!x.a || x.e > Date.now()) && (d.due === 'range' ? dayDiff(x.d) >= -d.back && dayDiff(x.d) <= d.ahead : d.due === 'late' ? isLate(x) : true));
const longDay = d => parseDay(d).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
function itemRow(x, withDay) {
  const tone = toneOf(x), when = withDay || isLate(x) ? (x.d ? dayLab(x) : '') : x.h || (x.a ? 'Tutto il giorno' : '');
  const [tc, ts] = tinted(x);
  return `<div class="wrow ${tone}${tc}"${ts}><div class="wmain"><div class="tt">${x.a ? ic('cal', 'sm') : x.c ? ic('check', 'sm') : x.s ? ic('star', 'sm') : ''}${x.a ? esc(x.t) : mdInline(x.t)}</div><div class="sub">${x.st ? `<b>${esc(x.st)}</b> · ` : ''}${esc([x.up, x.p || x.l].filter(Boolean).join(' › '))}</div></div>
    <div class="wend">${when ? `<span class="wday ${tone}">${esc(when)}</span>` : ''}${who(x.r)}</div></div>`;
}
/** how: day = un gruppo per giorno, due = scadute insieme e poi per giorno, list = elenco, who = assegnatario. */
function groups(l, how) {
  const m = new Map(), put = (k, g, x) => { if (!m.has(k)) m.set(k, { c: '', s: '', o: 0, ...g, items: [] }); m.get(k).items.push(x); };
  for (const x of l) {
    if (how === 'list') put(x.l, { t: x.l || 'Senza titolo' }, x);
    else if (how === 'who') { if ((x.r || []).length) for (const n of x.r) put('n' + n, { t: n }, x); else put('', { t: 'Senza assegnatario', o: 1 }, x); }
    else if (!x.d) put('none', { t: 'Senza scadenza' }, x);
    else if (how === 'due' && isLate(x)) put('late', { t: 'Scadute', c: 'late', o: -1 }, x);
    else { const n = dayDiff(x.d), name = { '-1': 'Ieri', 0: 'Oggi', 1: 'Domani' }[n]; put(x.d, { t: name || longDay(x.d), s: name ? longDay(x.d) : '', c: n === 0 ? 'today' : '' }, x); }
  }
  const out = [...m.values()];
  return how === 'day' ? out : out.sort((a, b) => a.o - b.o || (how === 'due' ? 0 : a.t.localeCompare(b.t, 'it')));
}
const groupHTML = (g, withDay) => `<section><h2 class="wday-h ${g.c}"><span>${esc(g.t)}</span>${g.s ? `<small>${esc(g.s)}</small>` : ''}<b>${g.items.length}</b></h2><div class="wrows">${g.items.map(x => itemRow(x, withDay)).join('')}</div></section>`;
const listHTML = (l, how) => `<div class="wdue">${groups(l, how).map(g => groupHTML(g, how === 'list' || how === 'who')).join('')}</div>`;
/** Settimane intere da lunedì a domenica; i giorni fuori dall'intervallo restano vuoti. */
function weeksHTML(l, d) {
  const now = parseDay(isoDay(new Date())), add = (x, n) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + n);
  const from = add(now, -d.back), to = add(now, d.ahead), start = add(from, -((from.getDay() + 6) % 7)), by = new Map();
  for (const x of l) by.set(x.d, [...(by.get(x.d) || []), x]);
  let cells = '';
  for (let w = start; w <= to; w = add(w, 7)) for (let i = 0; i < 7; i++) {
    const c = add(w, i), iso = isoDay(c), out = c < from || c > to, n = dayDiff(iso);
    const first = iso === isoDay(from) || c.getDate() === 1;
    cells += `<div class="wcell ${out ? 'out' : n === 0 ? 'today' : n < 0 ? 'past' : ''} ${i > 4 ? 'we' : ''}">${out ? '' : `<div class="wnum"><b>${c.getDate()}</b>${n === 0 ? '<span>Oggi</span>' : first ? `<span>${esc(c.toLocaleDateString('it-IT', { month: 'long' }))}</span>` : ''}</div>
      ${(by.get(iso) || []).map(x => `<div class="wev ${toneOf(x)}${tinted(x)[0]}"${tinted(x)[1]}>${x.h ? `<b>${esc(x.h)}</b> ` : ''}${x.a ? esc(x.t) : mdInline(x.t)}</div>`).join('')}`}</div>`;
  }
  return `<div class="wcal"><div class="wcalh">${['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'].map(x => `<span>${x}</span>`).join('')}</div><div class="wcells">${cells}</div></div>`;
}
const pageNote = d => {
  const l = live(d), late = l.filter(isLate).length, done = l.filter(x => x.c).length, ap = new Set(l.filter(x => x.a).map(x => x.t + x.e)).size, open = l.filter(x => !x.a && !x.c).length - late;
  return [late && `<b class="late">${plural(late, 'scaduta', 'scadute')}</b>`, open && `${open} da fare`, ap && plural(ap, 'appuntamento', 'appuntamenti'), done && plural(done, 'completata', 'completate'), d.more && `altre ${d.more} non mostrate`].filter(Boolean).join(' · ');
};
const noItems = () => empty('Niente da mostrare', 'Nessuna attività corrisponde ai filtri di questa pagina.');
const VIEWS = {
  cal: { title: 'Calendario', note: pageNote, html: d => { const l = live(d); return d.view === 'grid' ? weeksHTML(l, d) : l.length ? listHTML(l, 'day') : noItems(); } },
  list: { title: 'Attività', note: pageNote, html: d => { const l = live(d); return l.length ? listHTML(l, d.group) : noItems(); } },
  projects: {
    title: 'Progetti',
    note: d => plural(d.length, 'progetto', 'progetti'),
    html: (d, days) => d.length ? `<div class="wgrid n${d.length}">${d.map(p => projCard(p, days)).join('')}</div>` : empty('Nessun progetto da mostrare', 'Scegli gli stati dei progetti in ZNoteKeeper, sezione Bacheche.'),
  },
  due: {
    title: 'Attività in scadenza',
    note: (d, days) => {
      const l = d.filter(within(days)), late = l.filter(x => dayDiff(x.d) < 0).length, now = l.filter(x => dayDiff(x.d) === 0).length, next = l.length - late - now;
      return [late && `<b class="late">${plural(late, 'scaduta', 'scadute')}</b>`, now && `<b class="today">${now} oggi</b>`, next && (days === 1 ? `${next} domani` : `${next} nei prossimi ${days} giorni`)].filter(Boolean).join(' · ');
    },
    html: (d, days) => { const l = d.filter(within(days)); return l.length ? `<div class="wdue">${dueGroups(l).map(dueGroup).join('')}</div>` : empty('Nessuna attività in scadenza', days ? `Niente di scaduto e niente ${days === 1 ? 'fino a domani' : `nei prossimi ${days} giorni`}.` : 'Niente di scaduto e niente per oggi.'); },
  },
};

// ---------- rotazione ----------
// I secondi scelti valgono per una schermata. Una pagina più alta dello schermo scorre piano da sola e dura in
// proporzione (2 schermate e mezza = 2,5 volte): ferma all'inizio e alla fine per metà dei secondi, e nel mezzo
// ogni riga resta visibile proprio per i secondi scelti.
let W = null; // { me, ver, snap, checked, offline, list, i, left, dur, paused, timers }
function stop() { if (!W) return; W.timers.forEach(clearInterval); W = null; }

async function start(me) {
  stop();
  const w = W = { me, ver: -1, snap: null, checked: null, offline: false, list: [], i: 0, page: '', el: 0, dur: 0, paused: false, next: Infinity, day: isoDay(new Date()), timers: [] };
  root.innerHTML = '<div class="boot"><div class="logo">ZN</div><p>Carico la bacheca…</p></div>';
  w.timers.push(setInterval(() => { if (W === w && Date.now() >= w.next) pull(); }, 500), setInterval(tick, 250));
  await pull();
}

const every = w => Math.min(3600, Math.max(5, +(w.snap && w.snap.every) || POLL));
async function pull() {
  const w = W;
  if (!w || w.pulling) return;
  w.pulling = true;
  try {
    const r = await call('data', { ver: w.ver }, `${w.me.bid}.${w.me.token}`);
    if (W !== w) return;
    if (r.version !== CFG.version && r.version !== w.skip) {
      // Il plugin è stato aggiornato: la pagina si ricarica (una volta sola per versione).
      let done = ''; try { done = sessionStorage.getItem('znk-board-v'); sessionStorage.setItem('znk-board-v', r.version); } catch (e) { done = r.version; }
      w.skip = r.version;
      if (done !== r.version) { location.reload(); return; }
    }
    w.offline = false;
    w.checked = r.checked_at;
    if (r.data) { const snap = await openData(w.me.key, w.me.bid, r.data); if (W !== w) return; w.snap = snap; w.ver = r.ver; build(); }
    else if (r.empty) { w.snap = null; w.ver = -1; wait('La bacheca è pronta', 'Apri ZNoteKeeper e sbloccalo: i dati arrivano da lì entro un minuto.'); }
    head();
  } catch (e) {
    if (W !== w) return;
    if (e.status === 401) { await forget(); enter(e.message); return; }
    w.offline = true;
    if (!w.snap) wait('Bacheca non disponibile', `${e.message} Riprovo tra poco.`); else head();
  } finally { w.pulling = false; w.next = Date.now() + every(w) * 1000; }
}
function wait(h, p) { root.innerHTML = `<div class="wempty full"><h2>${esc(h)}</h2><p>${esc(p)}</p></div>`; W.list = []; }

/** Ricalcola le schermate con i dati nuovi (o a mezzanotte) restando sulla pagina che si stava guardando. */
function build() {
  const w = W, s = w.snap;
  baseTheme = ['dark', 'light'].includes(s.theme) ? s.theme : '';
  w.list = [];
  // Quando sparisce il prossimo appuntamento concluso.
  w.gone = Math.min(Infinity, ...s.pages.flatMap(p => (p.data.items || []).filter(x => x.a && x.e > Date.now()).map(x => x.e)));
  for (const p of s.pages) {
    const v = VIEWS[p.id];
    if (!v) continue;
    w.list.push({ id: p.key || p.id, html: v.html(p.data, s.days), sec: Math.max(3, +p.sec || 20), title: p.title || v.title, note: v.note(p.data, s.days) });
  }
  if (!w.list.length) { wait('Nessuna pagina da mostrare', 'Scegli le pagine in ZNoteKeeper, sezione Bacheche.'); return; }
  if (!$('.wtop', root)) {
    w.html = '';
    root.innerHTML = `<div class="wtop"><div class="wtit"><h1></h1><span class="wnote"></span></div><div class="wright"><span class="wstat" role="status"></span><button type="button" class="wtheme"></button><div class="wclock"><b></b><span></span></div></div></div>
      <main class="wmainarea" aria-live="off"></main><div class="wfoot"><div class="wdotsn"></div><div class="wbar"><i></i></div></div>
      <div class="wctl"><button type="button" data-w="go">Riprendi</button><button type="button" data-w="next">Cambia</button></div>`;
  }
  applyTheme();
  $('[data-w=next]', root).hidden = w.list.length < 2;
  const i = w.list.findIndex(x => x.id === w.page);
  show(Math.max(0, i), i >= 0);
}
/** keep: stessa pagina con dati nuovi, continua da dove era. */
function show(i, keep = false) {
  const w = W, x = w.list[i];
  w.i = i; w.page = x.id;
  if (!keep) w.el = 0;
  w.at = Date.now();
  const m = $('.wmainarea', root);
  if (!keep || w.html !== x.html || !m.firstChild) {
    const y = m.scrollTop;
    m.style.setProperty('--end', '0px');
    m.innerHTML = x.html; w.html = x.html;
    m.classList.toggle('still', keep);
    size(m);
    m.scrollTop = keep ? y : 0; // da ferma, con dati nuovi, si resta dove si stava leggendo
  }
  if (w.paused) spacer();
  measure();
  scroll();
  $('.wtit h1', root).textContent = x.title;
  $('.wnote', root).innerHTML = x.note;
  $('.wdotsn', root).innerHTML = w.list.length > 1 ? w.list.map((y, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('') : '';
  head();
}
function measure() {
  const w = W, m = $('.wmainarea', root), sec = w.list[w.i].sec;
  w.over = Math.max(0, m.scrollHeight - m.clientHeight);
  if (w.over < 6) w.over = 0;
  w.sec = sec;
  w.dur = sec * (1 + w.over / Math.max(1, m.clientHeight));
}
const elapsed = () => W.el + (W.paused ? 0 : (Date.now() - W.at) / 1000);
function scroll() {
  const w = W, m = w && $('.wmainarea', root);
  if (!m || !w.dur) return;
  if (w.paused) { m.classList.toggle('below', m.scrollTop < w.over - 2); return; } // qui scorre chi tocca
  const move = w.dur - w.sec, k = move > 0 ? Math.min(1, Math.max(0, (elapsed() - w.sec / 2) / move)) : 0;
  m.scrollTop = w.over * k;
  m.classList.toggle('below', w.over > 0 && k < 1);
}
(function frame() { if (W && W.over) scroll(); requestAnimationFrame(frame); })();
// ---------- ferma e riprendi ----------
/** Da ferma: spazio dopo il contenuto, così i pulsanti non coprono l'ultima riga. */
function spacer() {
  const m = $('.wmainarea', root), y = m.scrollTop;
  m.style.setProperty('--end', '0px');
  m.style.setProperty('--end', m.scrollHeight + 'px');
  m.scrollTop = y;
}
/** Un tocco, la rotella o la barra spaziatrice fermano la pagina: da lì si scorre a mano. */
function hold() {
  const w = W;
  if (!w || !w.list.length) return;
  w.touched = Date.now();
  if (w.paused) return;
  w.el = elapsed(); w.at = Date.now(); w.paused = true;
  root.classList.add('held');
  spacer();
  head();
}
/** Riparte dal punto in cui è stata lasciata. */
function resume() {
  const w = W, m = w && $('.wmainarea', root);
  if (!m || !w.paused) return;
  root.classList.remove('held');
  measure();
  if (w.over) w.el = w.sec / 2 + (w.dur - w.sec) * Math.min(1, m.scrollTop / w.over);
  w.at = Date.now(); w.paused = false;
  head();
}
const step = n => { const w = W; w.touched = Date.now(); show((w.i + n + w.list.length) % w.list.length); };
/** Grandezza di schede e righe: meno cose ci sono, più sono grandi. Le attività crescono finché stanno nello schermo, su una colonna se sono poche. */
function size(m) {
  const g = m.querySelector('.wgrid'), set = k => m.style.setProperty('--k', k);
  if (g) { const n = g.children.length; set(n === 1 ? 1.9 : n === 2 ? 1.6 : n <= 4 ? 1.4 : 1.2); }
  else if (m.querySelector('.wcal')) for (const k of [1.4, 1.25, 1.1, 1]) { set(k); if (m.scrollHeight <= m.clientHeight + 1) break; }
  else for (const [k, one] of [[2.5, 1], [2.2, 1], [1.9, 1], [1.7, 1], [1.5, 1], [1.5, 0], [1.4, 0]]) { set(k); m.classList.toggle('one', !!one); if (m.scrollHeight <= m.clientHeight + 1) break; }
  fit(m);
}
/** Gli stati più lunghi della scheda sfumano in fondo invece di essere tagliati a metà riga. */
function fit(m) { m.querySelectorAll('.wstate').forEach(s => s.classList.toggle('more', s.scrollHeight > s.clientHeight + 2)); }
function head() {
  const w = W, c = $('.wclock', root);
  if (!w || !c) return;
  const d = new Date();
  c.firstElementChild.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  c.lastElementChild.textContent = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const s = $('.wstat', root);
  const min = w.checked ? Math.floor((d - new Date(w.checked)) / 60000) : 0;
  const old = min < 60 ? '' : min < 1440 ? `Dati di ${Math.floor(min / 60)} h fa` : `Dati di ${plural(Math.floor(min / 1440), 'giorno', 'giorni')} fa`;
  s.textContent = w.offline ? 'Senza connessione' : w.paused ? 'Ferma' : old;
  s.className = `wstat ${w.offline ? 'bad' : ''}`;
}
function tick() {
  const w = W;
  if (!w || !w.list.length) return;
  const now = Date.now(), dt = (now - w.at) / 1000;
  w.at = now;
  const day = isoDay(new Date());
  if (day !== w.day || now >= w.gone) { w.day = day; build(); }
  if (w.paused && now - w.touched > HOLD) resume();
  if (!w.paused) w.el += dt;
  measure();
  if (!w.paused && w.el >= w.dur) { if (w.list.length > 1 || w.over) show((w.i + 1) % w.list.length); else w.el = 0; }
  const b = $('.wbar i', root);
  if (b) b.style.transform = `scaleX(${w.list.length > 1 || w.over ? Math.min(1, w.el / w.dur) : 0})`;
  if (Math.floor(now / 5000) !== w.sec5) { w.sec5 = Math.floor(now / 5000); head(); }
}

// ---------- comandi e schermo ----------
const full = () => { if (document.fullscreenElement) document.exitFullscreen(); else { const r = document.documentElement; if (r.requestFullscreen) r.requestFullscreen().catch(() => {}); } };
document.addEventListener('keydown', e => {
  if (!W || !W.list.length || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === ' ') { e.preventDefault(); if (W.paused) resume(); else hold(); }
  else if (e.key === 't' || e.key === 'T') flipTheme();
  else if (e.key === 'f' || e.key === 'F') full();
});
root.addEventListener('dblclick', e => { if (W && !e.target.closest('button')) full(); });
for (const ev of ['pointerdown', 'wheel', 'touchmove']) root.addEventListener(ev, e => { if (e.target.closest('.wmainarea')) hold(); }, { passive: true });
root.addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b || !W) return; if (b.dataset.w === 'go') resume(); else step(1); b.blur(); });
root.addEventListener('click', e => { const b = e.target.closest('.wtheme'); if (b) { flipTheme(); b.blur(); } });
let idleT = null;
document.addEventListener('mousemove', () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.toggle('idle', !!W), 3000); });
const resize = () => { const m = W && $('.wmainarea', root); if (!m) return; const y = m.scrollTop; m.style.setProperty('--end', '0px'); size(m); m.scrollTop = y; if (W.paused) spacer(); };
window.addEventListener('resize', resize);
if (document.fonts) document.fonts.addEventListener('loadingdone', resize);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
window.addEventListener('online', () => pull());
// Il monitor non va in sospensione mentre la bacheca è visibile (dove il browser lo permette).
async function awake() { try { if (!document.hidden && navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) { /* */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); pull(); } });
awake();

(async () => {
  if (!window.isSecureContext || !crypto.subtle) { root.innerHTML = '<div class="wempty full"><h2>Serve una connessione sicura</h2><p>Apri la bacheca con un indirizzo che inizia per https.</p></div>'; return; }
  const me = await recall();
  if (me && me.key && me.token) start(me); else enter();
})();
