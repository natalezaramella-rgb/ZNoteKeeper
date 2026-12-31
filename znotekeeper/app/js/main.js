// Avvio dell'app ZNoteKeeper: collegamento del dispositivo, sblocco, layout telefono/PC, navigazione.
import { initTagSuggest } from './tagsugg.js';
import { CFG, api, setToken, setSession, onAuthError, isOffline } from './api.js';
import { kv } from './db.js';
import { installSprite, ic } from './icons.js';
import { $, $$, esc, closeOverlay, isOverlayOpen, toast, confirmDialog, choose } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import { S } from './store.js';
import { renderSetup, renderLock, forgetRemember } from './lock.js';
import * as notes from './notes.js';
import * as ntree from './ntree.js';
import { migrate as migrateTree } from './struct.js';
import * as tasks from './tasks.js';
import * as projects from './projects.js';
import * as meet from './meet.js';
import * as crmSales from './crm-sales.js';
import * as search from './search.js';
import * as settings from './settings.js';
import * as access from './access.js';
import * as secrets from './secrets.js';
import * as vault from './vault.js';
import * as zlock from './zlock.js';
import { importInbox } from './mailin.js';
import * as gtasks from './gtasks.js';
import * as calfeeds from './calfeeds.js';
import * as claude from './claude.js';
import * as watch from './watch.js';
import * as crm from './crm.js';
import * as people from './people.js';
import * as crmShared from './crm-shared.js';
import * as nbshare from './nbshare.js';
import * as board from './board.js';
import { renderSection as renderDevops } from './devops.js';

const root = document.getElementById('app');
const mq = matchMedia('(min-width: 900px)');
let me = null;
let pollT = null;
let started = false;

// ---------- service worker e installazione ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; app.canInstall = true; });
app.install = async () => {
  if (!installEvt) return false;
  installEvt.prompt();
  const r = await installEvt.userChoice;
  installEvt = null; app.canInstall = false;
  return r.outcome === 'accepted';
};
app.standalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(CFG.sw, { scope: new URL('./', CFG.app).pathname }).catch(e => console.warn('SW', e));
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'updated') app.updated = true; });
  // Dopo un aggiornamento del plugin la pagina aperta può avere ancora pezzi della versione vecchia (presi dalla
  // cache del service worker precedente). Quando subentra quello nuovo si ricarica: subito se l'app è ancora
  // bloccata, altrimenti lo si propone, per non interrompere chi sta scrivendo.
  if (navigator.serviceWorker.controller) {
    let swapped = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swapped) return;
      swapped = true;
      if (!S.space) location.reload();
      else toast('ZNoteKeeper è stato aggiornato.', 'Ricarica', () => location.reload());
    });
  }
}

// Tastiera virtuale su iPhone: l'app segue l'area visibile.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const fitVV = () => { root.style.height = vv.height + 'px'; root.style.bottom = 'auto'; };
  vv.addEventListener('resize', fitVV);
  fitVV();
}

function navArrows() {
  const n = $('#nav'), u = $('#navUp'), d = $('#navDown');
  if (!n || !u) return;
  const on = app.desk && !n.hidden && n.scrollHeight > n.clientHeight + 2;
  u.hidden = !on || n.scrollTop < 4;
  d.hidden = !on || n.scrollTop + n.clientHeight > n.scrollHeight - 4;
}
initTagSuggest();
// Un chip o link con data-tagall porta alla vista del tag: tutto ciò che lo usa, in ogni funzione.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-tagall]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  app.go({ view: 'notes', section: 'tag:' + b.dataset.tagall, page: null, node: null, from: null });
}, true);
function shell() {
  root.innerHTML = `
    <div id="screens"></div>
    <nav class="nav" id="nav" aria-label="Sezioni dell'app" hidden>
      <button data-nav="crm" class="navcrm" hidden><span class="pill">${ic('bld')}</span>CRM</button>
      <button data-nav="tasks"><span class="pill">${ic('tasks')}</span>Attività</button>
      <button data-nav="notes"><span class="pill">${ic('book')}</span>Diario</button>
      <button data-nav="projects"><span class="pill">${ic('proj')}</span>Progetti</button>
      <button data-nav="devops" class="navx"><span class="pill">${ic('chart')}</span>Avanzamenti</button>
      <button data-nav="meetings"><span class="pill">${ic('meet')}</span>Riunioni</button>
      <button data-nav="vault" class="navx"><span class="pill">${ic('key')}</span><span class="nl">I miei secrets</span><span class="ns">Secrets</span></button>
      <button data-nav="secrets" class="navx"><span class="pill">${ic('shield')}</span><span class="nl">Foglio segreto</span><span class="ns">Foglio</span></button>
      <button data-nav="access" class="navx"><span class="pill">${ic('mail')}</span><span class="nl">Secrets clienti</span><span class="ns">Clienti</span></button>
      <button data-nav="boards" class="navx"><span class="pill">${ic('board')}</span>Bacheche</button>
      <button data-nav="search"><span class="pill">${ic('search')}</span>Cerca</button>
      <button data-nav="settings" class="navx"><span class="pill">${ic('sliders')}</span>Impostazioni</button>
      <button data-nav="more" class="navmore" aria-label="Altre sezioni"><span class="pill">${ic('more')}</span>Altro</button>
      <button class="navtheme" data-nav="theme" title="Cambia tema"><span class="pill">${ic('sun')}</span><span class="tl">Tema</span></button>
      <button class="navlock" data-nav="lock" title="Blocca (Ctrl+Maiusc+L)"><span class="pill">${ic('lock')}</span>Blocca</button>
    </nav>
    <button class="navscr up" id="navUp" data-only="desk" aria-label="Scorri il menu in su" hidden>${ic('chev')}</button>
    <button class="navscr down" id="navDown" data-only="desk" aria-label="Scorri il menu in giù" hidden>${ic('chev')}</button>
    <div id="overlay"></div><div id="toastRoot"></div>`;
  // PC: se le voci non stanno in altezza, il menu scorre con le frecce in alto e in basso (e con la rotella).
  const nav = $('#nav');
  nav.addEventListener('scroll', navArrows, { passive: true });
  window.addEventListener('resize', navArrows);
  $('#navUp').addEventListener('click', () => nav.scrollBy({ top: -160, behavior: 'smooth' }));
  $('#navDown').addEventListener('click', () => nav.scrollBy({ top: 160, behavior: 'smooth' }));
  $('#nav').addEventListener('click', e => {
    const b = e.target.closest('[data-nav]');
    if (!b) return;
    if (b.dataset.nav === 'lock') return app.lock();
    if (b.dataset.nav === 'theme') return settings.toggleTheme();
    if (b.dataset.nav === 'more') return moreMenu();
    const same = app.R.view === b.dataset.nav;
    go({ view: b.dataset.nav, page: same ? null : app.R.page, task: same ? null : app.R.task, acc: same ? null : app.R.acc, vent: same ? null : app.R.vent, proj: same ? null : app.R.proj, meet: same ? null : app.R.meet, cid: same ? null : app.R.cid, bd: same ? null : app.R.bd, bdp: null, sver: null }, { replace: true });
  });
}

// Telefono: le sezioni meno usate stanno in «Altro», così la barra in basso resta corta.
async function moreMenu() {
  const v = app.R && app.R.view;
  const a = await choose('Altro', [
    { label: 'Avanzamenti', icon: 'chart', value: 'devops', hint: 'Cosa è stato fatto su DevOps, progetto per progetto' },
    { label: 'I miei secrets', icon: 'key', value: 'vault' },
    { label: 'Foglio segreto', icon: 'shield', value: 'secrets', hint: secrets.dirty() ? 'Modifiche non salvate' : '' },
    { label: 'Secrets clienti', icon: 'mail', value: 'access' },
    { label: 'Bacheche', icon: 'board', value: 'boards' },
    { label: 'Impostazioni', icon: 'sliders', value: 'settings' },
    settings.isDark() ? { label: 'Tema chiaro', icon: 'sun', value: 'theme' } : { label: 'Tema scuro', icon: 'moon', value: 'theme' },
    { sep: true },
    { label: 'Blocca', icon: 'lock', value: 'lock' },
  ], { current: ['devops', 'vault', 'access', 'secrets', 'boards', 'settings'].includes(v) ? v : null });
  if (!a) return;
  if (a === 'lock') { app.lock(); return; }
  if (a === 'theme') { settings.toggleTheme(); return; }
  go({ view: a, page: null, task: null, acc: null, vent: null, sver: null, proj: null, meet: null, cid: null, bd: null, bdp: null }, { replace: true });
}

function message(title, html) {
  $('#screens').innerHTML = `<section class="screen lock full"><div class="logo">ZN</div><h2>${esc(title)}</h2><p>${html}</p></section>`;
  $('#nav').hidden = true;
}

// ---------- avvio ----------
async function boot() {
  claude.capture();
  watch.capture();
  installSprite();
  shell();
  try { settings.applyTheme(); } catch (e) { /* */ }
  onAuthError(async err => {
    if (err.code === 'znk_no_device') { await kv.del('token'); location.href = CFG.pair; }
    else if (err.code === 'znk_disabled') { store.forgetMemory(); message('Accesso non abilitato', esc(err.message)); }
    else if (err.code === 'znk_locked' && S.space) { toast('Sessione scaduta: sblocca di nuovo.'); app.lock(true); }
  });
  const token = await kv.get('token');
  if (!token) { location.replace(CFG.pair); return; }
  setToken(token);
  try {
    me = await api('GET', 'me', undefined, { quiet: true });
    await kv.set('me', me);
    store.setOffline(false);
  } catch (e) {
    if (e.code === 'znk_no_device') { await kv.del('token'); location.replace(CFG.pair); return; }
    if (e.code === 'znk_disabled') { message('Accesso non abilitato', esc(e.message) + '<br><br>Chiedi all\'amministratore del sito di abilitarti da Utenti › ZNoteKeeper.'); return; }
    if (!isOffline(e)) { message('Errore', esc(e.message)); return; }
    me = await kv.get('me');
    store.setOffline(true);
    if (!me) { message('Sei offline', 'Collegati a internet per il primo avvio di ZNoteKeeper.'); return; }
  }
  S.me = me;
  if (!me.has_vault) {
    if (S.offline) { message('Sei offline', 'Collegati a internet per creare il tuo spazio.'); return; }
    renderSetup($('#screens'), { onDone: () => enter({ readonly: false, fresh: true }) });
    return;
  }
  showLock();
}

// Il sito rifiuta più volte di fila la sessione appena aperta: dopo il secondo rifiuto ci si ferma con un messaggio,
// invece di riaprire e ribloccare all'infinito su un dispositivo ricordato.
let enterAt = 0;
let refused = 0;
function showLock() {
  $('#nav').hidden = true;
  const stop = refused >= 2;
  renderLock($('#screens'), { me, offline: S.offline, onUnlocked: enter, auto: !stop,
    notice: stop ? 'Il sito non conserva la sessione appena aperta: può essere un problema del database del sito (per esempio pieno). Le note non sono state toccate. Riprova più tardi.' : '' });
}

async function enter({ readonly, fresh }) {
  const space = S.space;
  enterAt = Date.now();
  app.readonly = !!readonly;
  if (readonly) store.setOffline(true);
  $('#screens').innerHTML = '<div class="boot"><div class="logo">ZN</div><p>Apro le note…</p></div>';
  await store.loadCache();
  if (!readonly) {
    let synced = false;
    try { synced = await store.sync(); } catch (e) { toast(e.message); }
    if (S.space !== space) return; // ribloccata durante l'apertura: niente migrazioni né dati iniziali
    if (synced) refused = 0;
    if (fresh || synced && !store.all('section').length && !store.all('list').length && !store.get('settings')) await createDefaults();
    // 1.7.0: un solo albero taccuino › sezione › gruppo › pagina › nota (prima: gruppo di sezioni › sezione).
    try { await migrateTree(); } catch (e) { console.warn('migrazione del taccuino', e); }
    // 3.0.0: la rubrica delle Riunioni diventa contatti e aziende cifrati (rubrica unica con il CRM).
    try { await people.migrate(); } catch (e) { console.warn('migrazione della rubrica', e); }
    // 3.17.0: le aziende nate dalle Riunioni diventano «Rubrica (altro)», non clienti.
    try { await people.migrateRel(); } catch (e) { console.warn('tipo aziende', e); }
    // 3.25.0: la stessa persona scritta con maiuscole o accenti diversi diventa un nome solo, quello della rubrica.
    try { people.canonRefs(); } catch (e) { console.warn('nomi delle persone', e); }
    // 3.18.1: le azioni dei progetti compaiono anche in Attività › Progetti.
    try { projects.syncAllPactTasks(); } catch (e) { console.warn('azioni dei progetti', e); }
    // 3.18.2: tutte le azioni delle riunioni in Attività › Riunioni.
    try { await meet.allActsToTasks(); } catch (e) { console.warn('azioni delle riunioni', e); }
    // 3.18.2: i prossimi passi del CRM in Attività › CRM.
    try { crmSales.syncAllNextTasks(); } catch (e) { console.warn('prossimi passi CRM', e); }
    importInbox().catch(e => console.warn(e));
    if (crm.enabled()) crmShared.init().catch(e => console.warn('CRM', e));
    // 3.24.0: diari condivisi con un link.
    nbshare.init(); setTimeout(() => nbshare.syncAll().catch(() => {}), 3000);
    // 3.29.0: bacheca per monitor.
    board.init(); setTimeout(() => board.publish(), 3500);
    if (store.zOpen()) vault.ensureKeys().catch(e => console.warn('chiavi secrets', e));
  }
  started = true;
  if (readonly && crm.enabled()) crmShared.init().catch(() => {});
  buildScreens();
  const p = new URLSearchParams(location.search);
  const doIt = p.get('do');
  if (doIt) history.replaceState(null, '', location.pathname);
  const st = store.settings();
  // Le Impostazioni non sono una schermata da cui ripartire: si torna alle Attività.
  app.R = { view: st.lastView === 'settings' ? 'tasks' : st.lastView || 'notes', section: st.lastSection || null, page: null, list: st.lastList || null, task: null, from: null };
  if (doIt === 'search') app.R.view = 'search';
  // Dal widget Android: ?task=<id> apre direttamente l'attività.
  const openTask = p.get('task');
  if (openTask) {
    history.replaceState(null, '', location.pathname);
    let t = store.get(openTask), list = null;
    for (let x = t, n = 0; x && n < 10; x = store.get(x.parent_id), n++) if (x.kind === 'list') { list = x.id; break; }
    if (t && store.alive(t) && list) Object.assign(app.R, { view: 'tasks', list, task: openTask });
  }
  render();
  if (doIt === 'new-page') notes.newPage();
  if (doIt === 'new-task') tasks.quickAdd();
  startPolling();
  startAutolock();
  tasks.scheduleLocalReminders();
  if (!app.readonly) { gtasks.finishConnect().catch(() => {}); setTimeout(() => gtasks.tick(), 3000); if (crm.enabled()) crm.cal.finishConnect().catch(() => {}); }
  calfeeds.tick();
  // Claude ha chiesto di collegarsi (?claude=…): ora che l'app è sbloccata, lo chiediamo all'utente.
  claude.pendingFlow().catch(e => console.warn(e));
  // QR code dell'orologio (#w=…).
  watch.pendingFlow().catch(e => console.warn(e));
  if (!app.readonly) setTimeout(() => claude.markOldTasks().then(() => claude.tidyTasks()).catch(e => console.warn(e)), 2000);
}

async function createDefaults() {
  const nb = (store.all('notebook')[0] || {}).id || store.create('notebook', null, { title: 'Il mio diario', main: true }, { sort: 0 });
  const inbox = store.create('section', nb, { title: 'Posta in arrivo', color: 6, inbox: true }, { sort: 1000 });
  const list = store.create('list', null, { title: 'Personale' }, { sort: 1000 });
  await store.save('settings', { kind: 'settings', parent_id: null, sort: 0, d: { autolock: 5, mail: { mode: 'page', section: inbox, list }, lastSection: inbox, lastList: list } });
}

function startPolling() {
  clearInterval(pollT);
  pollT = setInterval(async () => {
    if (!S.space || document.hidden) return;
    try {
      const ok = await store.sync();
      if (ok && S.inbox) importInbox();
      if (ok && app.R && app.R.view === 'vault' && store.zOpen()) vault.refresh();
      if (ok && app.readonly) { app.readonly = false; toast('Di nuovo online: puoi modificare le note.'); }
      if (ok) gtasks.tick();
      if (ok) calfeeds.tick(true);
      if (ok) nbshare.syncAll();
      if (ok) board.publish();
      if (ok && crm.enabled()) { if (crmShared.ready()) crmShared.pull().catch(() => {}); else crmShared.init().catch(() => {}); }
    } catch (e) { /* */ }
  }, 25000);
}
window.addEventListener('online', () => { if (S.space) store.sync().then(ok => { if (ok && S.inbox) importInbox(); }).catch(() => {}); });
// App già aperta quando si inquadra il QR code dell'orologio.
window.addEventListener('hashchange', () => { if (watch.capture() && started && S.space) watch.pendingFlow().catch(e => console.warn(e)); });
window.addEventListener('focus', () => { if (S.space && !S.syncing) store.sync().catch(() => {}); });

// ---------- Kanban scorrevoli a destra/sinistra su PC ----------
// Rotella (anche senza Maiusc), trascinamento sullo sfondo e barra sottile.
const HSCROLL = '.board, .pxboard';
function canScrollY(el, dy) {
  const st = getComputedStyle(el);
  if (!/(auto|scroll)/.test(st.overflowY) || el.scrollHeight <= el.clientHeight + 1) return false;
  return dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0;
}
document.addEventListener('wheel', e => {
  if (!app.desk || e.ctrlKey || e.defaultPrevented || !e.target.closest) return;
  const b = e.target.closest(HSCROLL);
  if (!b || b.scrollWidth <= b.clientWidth + 1) return;
  if (e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // trackpad e Maiusc+rotella: già nativi
  const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? b.clientWidth : 1);
  // Se sotto il puntatore c'è una colonna che scorre in verticale, scorre lei.
  for (let n = e.target; n && n !== b; n = n.parentElement) if (canScrollY(n, dy)) return;
  // Il Kanban delle azioni sta dentro una pagina che scorre: lì la rotella resta alla pagina.
  if (b.classList.contains('pxboard')) return;
  const max = b.scrollWidth - b.clientWidth;
  if ((dy > 0 && b.scrollLeft >= max - 1) || (dy < 0 && b.scrollLeft <= 0)) return;
  e.preventDefault();
  b.scrollLeft += dy;
}, { passive: false });
let hDrag = null;
document.addEventListener('pointerdown', e => {
  if (!app.desk || e.pointerType !== 'mouse' || e.button !== 0 || !e.target.closest) return;
  const b = e.target.closest(HSCROLL);
  if (!b || b.scrollWidth <= b.clientWidth + 1) return;
  // Solo sullo sfondo: non su schede, intestazioni (si trascinano) o comandi.
  if (e.target.closest('.task,.pcard,.pxcard,.lane-h,.pxlane header,button,a,input,select,textarea,label,[contenteditable],[draggable=true],[data-a]')) return;
  hDrag = { b, x: e.clientX, left: b.scrollLeft, moved: false, pid: e.pointerId };
});
document.addEventListener('pointermove', e => {
  if (!hDrag || e.pointerId !== hDrag.pid) return;
  const dx = e.clientX - hDrag.x;
  if (!hDrag.moved) { if (Math.abs(dx) < 5) return; hDrag.moved = true; hDrag.b.classList.add('hgrab'); window.getSelection()?.removeAllRanges(); }
  e.preventDefault();
  hDrag.b.scrollLeft = hDrag.left - dx;
});
const hEnd = e => {
  if (!hDrag || (e && e.pointerId !== hDrag.pid)) return;
  const d = hDrag; hDrag = null;
  d.b.classList.remove('hgrab');
  if (d.moved) { const stop = ev => { ev.stopPropagation(); ev.preventDefault(); }; document.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 0); }
};
document.addEventListener('pointerup', hEnd);
document.addEventListener('pointercancel', hEnd);

// ---------- blocco automatico ----------
let lastAct = Date.now();
let hiddenAt = 0;
let lockT = null;
function startAutolock() {
  const bump = () => { lastAct = Date.now(); if (app.R && zlock.VIEWS.includes(app.R.view)) zlock.touch(); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, bump, { passive: true, capture: true }));
  clearInterval(lockT);
  lockT = setInterval(() => {
    if (S.space) zCheck();
    if (!S.space || S.remembered) return;
    const m = store.settings().autolock ?? 5;
    if (m > 0 && Date.now() - lastAct > m * 60000) app.lock(false, { auto: true });
  }, 15000);
}
document.addEventListener('visibilitychange', () => {
  if (!S.space) return;
  if (!document.hidden) zCheck();
  const m = store.settings().autolock ?? 5;
  if (document.hidden) {
    hiddenAt = Date.now();
    notes.flush();
    tasks.flush();
    projects.flush(); meet.flush(); crm.flush();
    if (m === 0 && !S.remembered) setTimeout(() => { if (document.hidden) app.lock(false, { auto: true }); }, 1500);
    if (S.zk && zlock.minutes() === 0) setTimeout(() => { if (document.hidden && !secrets.dirty() && !vault.dirty()) app.zrelock(); }, 1500);
  } else if (hiddenAt && m > 0 && !S.remembered && Date.now() - hiddenAt > m * 60000) app.lock(false, { auto: true });
});

// ---------- password dei segreti ----------
const inZone = () => !!(app.R && zlock.VIEWS.includes(app.R.view));
/** Scaduto il tempo dall'ultimo uso, la chiave dei segreti si dimentica (ma mai con modifiche non salvate aperte). */
function zCheck(draw = true) {
  if (!S.zk) return;
  if (inZone() && (secrets.dirty() || vault.dirty())) return;
  if (zlock.expired(inZone())) { zForget(); if (draw && started) render(); }
}
function zForget() {
  if (!S.zk) return false;
  access.flush();
  secrets.forget();
  vault.forget();
  zlock.forget();
  return true;
}
app.zrelock = async (ask = false) => {
  if (ask && (secrets.dirty() || vault.dirty()) && !await confirmDialog('Modifiche non salvate', 'Chiudendo le sezioni protette perdi le modifiche non salvate.', { ok: 'Chiudi comunque', danger: true })) return;
  if (zForget() && started) render();
};

app.lock = async (expired = false, { auto = false } = {}) => {
  if (!S.space) return;
  refused = expired && Date.now() - enterAt < 20000 ? refused + 1 : 0;
  if (!expired && !auto && vault.dirty() && !await confirmDialog('Secret non salvato', 'Stai modificando una voce di «I miei secrets»: bloccando perdi le modifiche.', { ok: 'Blocca comunque', danger: true })) return;
  if (!expired && !auto && secrets.dirty() && !await confirmDialog('Segreti non salvati', 'Nel «Foglio segreto» ci sono modifiche non salvate: bloccando le perdi.', { ok: 'Blocca comunque', danger: true })) return;
  // «Blocca» scelto a mano su un dispositivo ricordato: lo dimentica, altrimenti si riaprirebbe da solo.
  if (!expired && S.remembered) { await forgetRemember(); toast('Questo dispositivo non è più ricordato: al prossimo accesso servirà la password.'); }
  notes.flush(); tasks.flush(); projects.flush(); meet.flush();
  secrets.forget();
  vault.forget();
  board.leave();
  closeOverlay();
  if (!expired) api('POST', 'lock', {}, { quiet: true }).catch(() => {});
  setSession(null);
  gtasks.forget();
  calfeeds.forget();
  crmShared.forget();
  crm.cal.forget();
  store.forgetMemory();
  started = false;
  clearInterval(pollT);
  try { me = await api('GET', 'me', undefined, { quiet: true }); S.me = me; await kv.set('me', me); store.setOffline(false); } catch (e) { if (isOffline(e)) store.setOffline(true); }
  showLock();
};

// ---------- layout e navigazione ----------
const panes = {};
function buildScreens() {
  const sc = $('#screens');
  sc.innerHTML = `
    <section class="screen" id="nTree" data-pane="tree"></section>
    <section class="screen" id="nList" data-pane="nlist"></section>
    <section class="screen" id="nPage" data-pane="npage"></section>
    <section class="screen" id="nOver" data-pane="nover"></section>
    <section class="screen" id="tList" data-pane="tlist"></section>
    <section class="screen" id="tBoard" data-pane="tboard"></section>
    <section class="screen" id="tDetail" data-pane="tdetail"></section>
    <section class="screen" id="pList" data-pane="plist"></section>
    <section class="screen" id="pBoard" data-pane="pboard"></section>
    <section class="screen" id="pDetail" data-pane="pdetail"></section>
    <section class="screen" id="mList" data-pane="mlist"></section>
    <section class="screen" id="mDetail" data-pane="mdetail"></section>
    <section class="screen" id="aList" data-pane="alist"></section>
    <section class="screen" id="aDetail" data-pane="adetail"></section>
    <section class="screen" id="vTree" data-pane="vtree"></section>
    <section class="screen" id="vList" data-pane="vlist"></section>
    <section class="screen" id="vMain" data-pane="vmain"></section>
    <section class="screen" id="sMain" data-pane="smain"></section>
    <section class="screen" id="sVer" data-pane="sver"></section>
    <section class="screen" id="sSearch" data-pane="search"></section>
    <section class="screen" id="dMain" data-pane="devops"></section>
    <section class="screen" id="bMain" data-pane="boards"></section>
    <section class="screen" id="sSettings" data-pane="settings"></section>
    <section class="screen" id="cMain" data-pane="crm"></section>
    <section class="screen" id="zLock" data-pane="zlock"></section>
    <section class="screen" id="sEmpty" data-pane="empty"><div class="empty" style="margin:auto"></div></section>`;
  for (const el of $$('[data-pane]', sc)) panes[el.dataset.pane] = el;
  $('#nav').hidden = false;
  const cb = $('#nav [data-nav=crm]'); if (cb) cb.hidden = !crm.enabled();
}

function setPane(el, cls) {
  el.hidden = !cls;
  el.className = 'screen' + (cls ? ' ' + cls : '');
  el.style.left = el.style.width = el.style.right = '';
}

// ---------- pannelli richiudibili (PC) ----------
// Due interruttori validi per tutte le sezioni: «tree» (colonna di navigazione: sezioni, cartelle)
// e «list» (elenco: pagine, attività, secrets, clienti). Aprendo un'altra sezione la scelta resta.
const FOLD_KEY = 'znk-fold';
const NAVW = 84, RAILW = 44;
function getFold() {
  let f = {};
  try { f = JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { /* */ }
  if ('tlist' in f) { f.list = !!(f.list || f.tlist); delete f.tlist; try { localStorage.setItem(FOLD_KEY, JSON.stringify(f)); } catch (e) { /* */ } }
  return f;
}
function saveFold(f) { try { localStorage.setItem(FOLD_KEY, JSON.stringify(f)); } catch (e) { /* */ } render(); }
function setFold(k, v) { const f = getFold(); f[k] = v; saveFold(f); }
const RAIL = {
  notes: { tree: ['book', 'Mostra il diario'], list: ['page', 'Mostra l\'elenco'] },
  tasks: { list: ['list', 'Mostra elenchi e tag'] },
  projects: { list: ['proj', 'Mostra l\'elenco dei progetti'] },
  meetings: { list: ['meet', 'Mostra l\'elenco delle riunioni'] },
  vault: { tree: ['folder', 'Mostra cartelle'], list: ['key', 'Mostra elenco dei secrets'] },
  access: { list: ['mail', 'Mostra elenco dei clienti'] },
};
function foldRail(view, keys) {
  let rail = $('#foldRail');
  if (!keys.length) { if (rail) rail.remove(); return; }
  if (!rail) { rail = document.createElement('div'); rail.id = 'foldRail'; rail.className = 'foldrail'; root.appendChild(rail); }
  rail.style.left = NAVW + 'px';
  rail.innerHTML = keys.map(k => { const [i, l] = RAIL[view][k]; return `<button class="ib" data-unfold="${k}" aria-label="${l}" title="${l} (Ctrl+\\)">${ic(i)}</button>`; }).join('');
}
function place(el, left, width) {
  el.style.left = left + 'px';
  el.style.width = width ? width + 'px' : '';
  el.style.right = width ? 'auto' : '0';
}
/** PC: dispone le colonne richiudibili di una sezione e restituisce dove comincia l'area di lavoro. */
function columns(view, fold, cols) {
  const folded = cols.filter(c => fold[c.k]).map(c => c.k);
  foldRail(view, folded);
  let x = NAVW + (folded.length ? RAILW : 0);
  for (const c of cols) {
    if (fold[c.k]) continue;
    setPane(c.el, c.cls); place(c.el, x, c.w); c.render(c.el); x += c.w;
  }
  return x;
}
function mainPane(el, x) { setPane(el, 'pane-main'); place(el, x, 0); }
function toggleAllFolds() {
  const keys = Object.keys(RAIL[app.R.view] || {});
  if (!keys.length) return;
  const f = getFold();
  const all = keys.every(k => f[k]);
  keys.forEach(k => { f[k] = !all; });
  saveFold(f);
}
document.addEventListener('click', e => {
  const f = e.target.closest('[data-fold],[data-unfold]');
  if (!f) return;
  e.preventDefault(); e.stopPropagation();
  if (f.dataset.fold) setFold(f.dataset.fold, true); else setFold(f.dataset.unfold, false);
}, true);
document.addEventListener('click', e => { if (e.target.closest('#sEmpty [data-a=mnew]')) meet.newMeeting(); });

let lastRendered = {};
export function render() {
  if (!started) return;
  const R = app.R;
  const desk = app.desk = mq.matches;
  root.classList.toggle('desk', desk);
  for (const p of Object.values(panes)) p.hidden = true;
  const nav = R.view;
  const inMore = ['devops', 'vault', 'access', 'secrets', 'boards', 'settings'].includes(nav);
  $$('#nav [data-nav]').forEach(b => b.setAttribute('aria-current', String(b.dataset.nav === nav || (b.dataset.nav === 'more' && inMore))));
  if (desk) { const cur = $('#nav [aria-current="true"]'); if (cur && nav !== lastRendered.view) cur.scrollIntoView({ block: 'nearest' }); }
  requestAnimationFrame(navArrows);
  const offlineBar = $('#offlineBar');
  if (S.offline && !offlineBar) root.insertAdjacentHTML('afterbegin', '<div class="offline-bar" id="offlineBar">Offline · sola lettura delle note già scaricate</div>');
  if (!S.offline && offlineBar) offlineBar.remove();

  let showNav = true;
  // Password dei segreti: uscendo dalle sezioni con «Ogni volta», o a tempo scaduto, la chiave si dimentica.
  if (S.zk) zCheck(false);
  const zLocked = zlock.VIEWS.includes(R.view) && !store.zOpen();
  if (!zLocked) zlock.resetPane(panes.zlock);
  if (R.view !== 'access' || zLocked) access.renderDetail(null);
  if (R.view !== 'vault' || zLocked) vault.renderDetail(null);
  if (R.view !== 'secrets' || zLocked) { secrets.renderMain(null); secrets.renderVersion(null); }
  const fold = desk ? getFold() : {};
  if (!desk || !RAIL[R.view]) foldRail(null, []);
  if (R.view !== 'projects') projects.renderDetail(null);
  if (R.view !== 'meetings' || zLocked) meet.renderDetail(null);
  const unfoldBtn = fold.list ? '<br><br><button class="btn ghost small" data-unfold="list">Mostra l\'elenco</button>' : '';
  if (R.view === 'crm' && !crm.enabled()) R.view = 'tasks';
  if (R.view !== 'boards') board.leave();
  if (R.view !== 'crm') root.classList.remove('in-crm');
  if (zLocked) {
    notes.renderPage(null); tasks.renderDetail(null);
    if (desk) { foldRail(null, []); mainPane(panes.zlock, NAVW); } else setPane(panes.zlock, 'has-nav');
    zlock.renderPane(panes.zlock, R.view);
  } else if (R.view === 'notes') {
    // Un solo pannello ad albero; l'elenco compare solo per Preferiti, Recenti, etichette e Cestino.
    const special = String(R.section || '').includes(':');
    if (R.node && !store.alive(store.get(R.node))) R.node = null;
    if (desk) {
      const cols = [{ k: 'tree', el: panes.tree, cls: 'pane-tree pane-ntree', w: 320, render: ntree.renderTree }];
      if (special) cols.push({ k: 'list', el: panes.nlist, cls: 'pane-list', w: 340, render: notes.renderList });
      const x = columns('notes', fold, cols);
      if (R.page && store.get(R.page)) { mainPane(panes.npage, x); notes.renderPage(panes.npage, R.page); }
      else if (R.node && !special) { notes.renderPage(null); mainPane(panes.nover, x); ntree.renderOverview(panes.nover, R.node); }
      else { mainPane(panes.empty, x); emptyMsg('Nessuna pagina aperta', 'Scegli una pagina o una nota nell\'albero, oppure creane una nuova (Alt+N).', fold.tree ? '<br><br><button class="btn ghost small" data-unfold="tree">Mostra il diario</button>' : ''); notes.renderPage(null); }
    } else if (R.page && store.get(R.page)) {
      setPane(panes.npage, 'full'); notes.renderPage(panes.npage, R.page); showNav = false;
    } else if (special) {
      setPane(panes.nlist, 'has-nav'); notes.renderList(panes.nlist); notes.renderPage(null);
    } else {
      setPane(panes.tree, 'has-nav pane-ntree'); ntree.renderTree(panes.tree); notes.renderPage(null);
    }
  } else if (R.view === 'tasks') {
    // Elenchi a colonne: a sinistra quali mostrare e i tag, a destra le colonne; il dettaglio si apre di lato.
    notes.renderPage(null);
    if (desk) {
      const x = columns('tasks', fold, [{ k: 'list', el: panes.tlist, cls: 'pane-list pane-tside', w: 272, render: tasks.renderSide }]);
      mainPane(panes.tboard, x); panes.tboard.classList.add('pane-board'); tasks.renderBoard(panes.tboard);
      const open = !!(R.task && store.get(R.task));
      panes.tboard.classList.toggle('has-drawer', open);
      if (open) { setPane(panes.tdetail, 'pane-drawer'); tasks.renderDetail(panes.tdetail, R.task); }
      else tasks.renderDetail(null);
    } else if (R.task && store.get(R.task)) {
      setPane(panes.tdetail, 'full'); tasks.renderDetail(panes.tdetail, R.task); showNav = false;
    } else {
      setPane(panes.tboard, 'has-nav pane-board'); tasks.renderBoard(panes.tboard); tasks.renderDetail(null);
    }
  } else if (R.view === 'projects') {
    // Elenco (o filtri) a sinistra, richiudibile; a destra il progetto aperto, oppure il Kanban con il dettaglio di lato.
    notes.renderPage(null); tasks.renderDetail(null);
    const pid = R.proj && store.alive(store.get(R.proj)) ? R.proj : null;
    const kanban = projects.viewMode() === 'board';
    if (desk) {
      if (pid && projects.isFull()) {
        // Progetto a finestra intera: niente elenco né Kanban dei progetti, solo il dettaglio (con il Kanban delle azioni).
        foldRail(null, []);
        mainPane(panes.pdetail, NAVW); panes.pdetail.classList.add('pane-pdetail', 'pfull'); projects.renderDetail(panes.pdetail, pid);
      } else {
      const x = columns('projects', fold, [{ k: 'list', el: panes.plist, cls: 'pane-list pane-pside', w: 340, render: projects.renderSide }]);
      if (kanban) {
        mainPane(panes.pboard, x); panes.pboard.classList.add('pane-board', 'pane-pboard'); projects.renderBoard(panes.pboard);
        panes.pboard.classList.toggle('has-drawer', !!pid);
        if (pid) { setPane(panes.pdetail, 'pane-drawer pane-pdetail'); projects.renderDetail(panes.pdetail, pid); } else projects.renderDetail(null);
      } else if (pid) { mainPane(panes.pdetail, x); panes.pdetail.classList.add('pane-pdetail'); projects.renderDetail(panes.pdetail, pid); }
      else { mainPane(panes.empty, x); emptyMsg('Nessun progetto aperto', 'Scegli un progetto dall\'elenco o creane uno nuovo.', unfoldBtn); projects.renderDetail(null); }
      }
    } else if (pid) {
      setPane(panes.pdetail, 'full pane-pdetail'); projects.renderDetail(panes.pdetail, pid); showNav = false;
    } else {
      setPane(panes.plist, 'has-nav pane-pside'); projects.renderSide(panes.plist); projects.renderDetail(null);
    }
  } else if (R.view === 'meetings') {
    // Elenco delle riunioni a sinistra (richiudibile), la riunione aperta occupa il resto.
    notes.renderPage(null); tasks.renderDetail(null);
    const mid = R.meet && store.alive(store.get(R.meet)) ? R.meet : null;
    if (desk) {
      const x = columns('meetings', fold, [{ k: 'list', el: panes.mlist, cls: 'pane-list pane-mside', w: 320, render: meet.renderSide }]);
      if (mid) { mainPane(panes.mdetail, x); panes.mdetail.classList.add('pane-mdetail'); meet.renderDetail(panes.mdetail, mid); }
      else { mainPane(panes.empty, x); emptyMsg('Nessuna riunione aperta', 'Scegli una riunione dall\'elenco o aprine una nuova: data e ora si compilano da sole.', unfoldBtn + '<br><br><button class="btn primary small needs-net" data-a="mnew">Nuova riunione</button>'); meet.renderDetail(null); }
    } else if (mid) {
      setPane(panes.mdetail, 'full pane-mdetail'); meet.renderDetail(panes.mdetail, mid); showNav = false;
    } else {
      setPane(panes.mlist, 'has-nav pane-mside'); meet.renderSide(panes.mlist); meet.renderDetail(null);
    }
  } else if (R.view === 'vault') {
    notes.renderPage(null); tasks.renderDetail(null);
    const ve = R.vent;
    if (desk) {
      const x = columns('vault', fold, [
        { k: 'tree', el: panes.vtree, cls: 'pane-tree', w: 260, render: vault.renderTree },
        { k: 'list', el: panes.vlist, cls: 'pane-list', w: 340, render: vault.renderList },
      ]);
      if (ve) { mainPane(panes.vmain, x); vault.renderDetail(panes.vmain, ve); }
      else { mainPane(panes.empty, x); emptyMsg('Nessun secret aperto', 'Scegli una voce dall\'elenco o aggiungine una nuova.', unfoldBtn); vault.renderDetail(null); }
    } else if (ve) {
      setPane(panes.vmain, 'full'); vault.renderDetail(panes.vmain, ve); showNav = false;
    } else {
      setPane(panes.vlist, 'has-nav'); vault.renderList(panes.vlist); vault.renderDetail(null);
    }
  } else if (R.view === 'access') {
    notes.renderPage(null); tasks.renderDetail(null);
    if (desk) {
      const x = columns('access', fold, [{ k: 'list', el: panes.alist, cls: 'pane-list', w: 380, render: access.renderList }]);
      if (R.acc && store.get(R.acc)) { mainPane(panes.adetail, x); access.renderDetail(panes.adetail, R.acc); }
      else { mainPane(panes.empty, x); emptyMsg('Nessun secret cliente aperto', 'Scegli un cliente dall\'elenco o aggiungine uno nuovo.', unfoldBtn); access.renderDetail(null); }
    } else if (R.acc && store.get(R.acc)) {
      setPane(panes.adetail, 'full'); access.renderDetail(panes.adetail, R.acc); showNav = false;
    } else {
      setPane(panes.alist, 'has-nav'); access.renderList(panes.alist); access.renderDetail(null);
    }
  } else if (R.view === 'secrets') {
    notes.renderPage(null); tasks.renderDetail(null);
    // Le versioni si scelgono dall'elenco a discesa in alto: niente colonna dedicata.
    const v = R.sver && R.sver !== 'list' ? R.sver : null;
    if (desk) {
      if (v) { secrets.renderMain(null); mainPane(panes.sver, NAVW); secrets.renderVersion(panes.sver, v); }
      else { secrets.renderVersion(null); mainPane(panes.smain, NAVW); secrets.renderMain(panes.smain); }
    } else if (v) {
      secrets.renderMain(null); setPane(panes.sver, 'full'); secrets.renderVersion(panes.sver, v); showNav = false;
    } else {
      secrets.renderVersion(null); setPane(panes.smain, 'has-nav'); secrets.renderMain(panes.smain);
    }
  } else if (R.view === 'crm') {
    // CRM: menu delle sue sezioni a sinistra (PC) o barra propria in basso (telefono).
    notes.renderPage(null); tasks.renderDetail(null);
    root.classList.add('in-crm');
    if (desk) { foldRail(null, []); mainPane(panes.crm, NAVW); panes.crm.classList.add('pane-crm'); crm.render(panes.crm); }
    else { setPane(panes.crm, 'full pane-crm'); crm.render(panes.crm); showNav = false; }
  } else if (R.view === 'search') {
    notes.renderPage(null); tasks.renderDetail(null);
    setPane(panes.search, 'has-nav pane-full'); search.render(panes.search);
  } else if (R.view === 'devops') {
    notes.renderPage(null); tasks.renderDetail(null);
    setPane(panes.devops, 'has-nav pane-full'); renderDevops(panes.devops);
  } else if (R.view === 'boards') {
    notes.renderPage(null); tasks.renderDetail(null);
    setPane(panes.boards, 'has-nav pane-full'); board.render(panes.boards);
  } else if (R.view === 'settings') {
    notes.renderPage(null); tasks.renderDetail(null);
    setPane(panes.settings, 'has-nav pane-full'); settings.render(panes.settings);
  }
  $('#nav').hidden = !showNav && !desk;
  typingCheck();
  lastRendered = { ...R };
}
function emptyMsg(t, s, extra = '') { $('.empty', panes.empty).innerHTML = `<b>${esc(t)}</b>${esc(s)}${extra}`; }

/** Cambia schermata. Su telefono le schermate di dettaglio entrano nella cronologia (tasto indietro). */
function go(patch, { replace = false } = {}) {
  notes.flush(); tasks.flush(); access.flush(); projects.flush(); meet.flush(); crm.flush();
  const prev = { ...app.R };
  Object.assign(app.R, patch);
  const R = app.R;
  const deeper = (R.page && R.page !== prev.page) || (R.task && R.task !== prev.task) || (R.proj && R.proj !== prev.proj) || (R.meet && R.meet !== prev.meet) || (R.cid && R.cid !== prev.cid) || (R.view === 'crm' && prev.view === 'crm' && R.cv !== prev.cv) || (R.acc && R.acc !== prev.acc) || (R.vent && R.vent !== prev.vent) || (R.sver && R.sver !== prev.sver) || (R.bd && R.bd !== prev.bd) || (R.bdp && R.bdp !== prev.bdp);
  if (!mq.matches && deeper && !replace) history.pushState({ znk: { ...R } }, '');
  else history.replaceState({ znk: { ...R } }, '');
  const st = store.settings();
  if (S.space && !S.offline && (st.lastView !== R.view || (R.section && st.lastSection !== R.section) || (R.list && st.lastList !== R.list))) {
    saveNav();
  }
  closeOverlay();
  if (prev.view !== R.view || deeper) root.classList.remove('chrome-hidden');
  render();
}
let navT = null;
function saveNav() {
  clearTimeout(navT);
  navT = setTimeout(() => {
    const R = app.R;
    const it = store.get('settings');
    if (!it || !it.d) return;
    const recents = it.d.recents || [];
    store.update('settings', d => {
      d.lastView = R.view;
      if (R.section && !String(R.section).includes(':')) d.lastSection = R.section;
      if (R.list && R.list !== 'starred') d.lastList = R.list;
      d.recents = recents;
    });
  }, 1500);
}
app.go = go;
app.render = render;

window.addEventListener('popstate', e => {
  if (isOverlayOpen()) { closeOverlay(); history.pushState({ znk: { ...app.R } }, ''); return; }
  const st = e.state && e.state.znk;
  notes.flush(); tasks.flush(); access.flush(); projects.flush(); meet.flush();
  if (st) Object.assign(app.R, st);
  else Object.assign(app.R, { page: null, task: null, acc: null, vent: null, sver: null, proj: null, meet: null, cid: null, bd: null, bdp: null });
  render();
});
mq.addEventListener('change', () => render());
store.onChange(() => { if (started) render(); });

// ---------- scorciatoie da tastiera (PC) ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && isOverlayOpen() && !document.querySelector('.drawscreen')) { e.preventDefault(); closeOverlay(); return; }
  if (!S.space || !started) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  const typing = e.target.closest && e.target.closest('input,textarea,[contenteditable=true]');
  if (mod && e.shiftKey && k === 'l') { e.preventDefault(); app.lock(); return; }
  if (mod && e.key === '\\' && app.desk) {
    e.preventDefault();
    toggleAllFolds();
    return;
  }
  if (mod && k === 'k' && !typing) { e.preventDefault(); go({ view: 'search' }); setTimeout(() => { const q = $('#q'); if (q) q.focus(); }, 30); return; }
  if (mod && e.shiftKey && k === 'f') { e.preventDefault(); go({ view: 'search' }); setTimeout(() => { const q = $('#q'); if (q) q.focus(); }, 30); return; }
  if (e.altKey && !mod) {
    if (k === 'n') { e.preventDefault(); notes.newPage(); return; }
    if (k === 't') { e.preventDefault(); tasks.quickAdd(); return; }
    if (k === '0' && crm.enabled()) { e.preventDefault(); go({ view: 'crm' }); return; }
    if (['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(k)) { e.preventDefault(); go({ view: ['tasks', 'notes', 'vault', 'secrets', 'access', 'search', 'settings', 'projects', 'meetings'][+k - 1] }); return; }
  }
  if (k === 'escape' && !isOverlayOpen() && !typing) {
    if (app.R.view === 'crm' && app.R.cid) go({ cid: null }); else if (app.R.view === 'boards') { if (app.R.bdp) go({ bdp: null }); else if (app.R.bd) go({ bd: null }); } else if (app.R.page) go({ page: null }); else if (app.R.task) go({ task: null }); else if (app.R.proj && app.R.view === 'projects') go({ proj: null }); else if (app.R.meet && app.R.view === 'meetings') go({ meet: null }); else if (app.R.acc) go({ acc: null }); else if (app.R.vent && app.R.vent !== 'new') go({ vent: null }); else if (app.R.sver) go({ sver: null });
  }
});

// ---------- telefono: barre che si fanno da parte ----------
// Scorrendo verso il basso la barra delle sezioni scompare (torna scorrendo in su);
// mentre si scrive sparisce del tutto e compare la barra di formattazione.
const lastY = new WeakMap();
document.addEventListener('scroll', e => {
  if (app.desk || !started) return;
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('.screen.has-nav')) return;
  const y = t.scrollTop, p = lastY.has(t) ? lastY.get(t) : 0;
  lastY.set(t, y);
  if (y < 24) root.classList.remove('chrome-hidden');
  else if (y > p + 8) root.classList.add('chrome-hidden');
  // In fondo alla pagina la barra che sparisce allunga lo schermo e sposta lo scorrimento da sola: non è un gesto.
  else if (y < p - 8 && y + t.clientHeight < t.scrollHeight - 2) root.classList.remove('chrome-hidden');
}, true);
const isTyping = el => !!(el && el.closest && el.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]),textarea,[contenteditable=true],.etools'));
let typingT = null;
document.addEventListener('focusin', e => { clearTimeout(typingT); if (isTyping(e.target) && !e.target.closest('.sheet')) root.classList.add('typing'); });
// Se il campo sparisce mentre si scrive (per esempio la password allo sblocco) non tutti i browser avvisano
// con focusout: senza questo controllo anche a ogni disegno, la barra delle sezioni resterebbe nascosta.
function typingCheck() {
  clearTimeout(typingT);
  typingT = setTimeout(() => { if (!isTyping(document.activeElement)) root.classList.remove('typing'); }, 150);
}
document.addEventListener('focusout', typingCheck);

boot().catch(e => { console.error(e); message('Errore di avvio', esc(e.message)); });
