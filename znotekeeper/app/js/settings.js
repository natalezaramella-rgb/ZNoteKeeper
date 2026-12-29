// Impostazioni: email → nota, sicurezza, app, account.
import { ic } from './icons.js';
import { $, esc, toast, confirmDialog, promptDialog, sheet, closeOverlay, fmtWhen } from './ui.js';
import { api, CFG } from './api.js';
import { kv, wipeAll } from './db.js';
import { mailTargets, pathOf } from './struct.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import * as L from './lock.js';
import { manage as manageMfa } from './mfa.js';
import { exportBackup, restoreBackup, exportMarkdown } from './transfer.js';
import { importOneNote } from './onenote.js';
import { unb64, b64, rand, aesEnc } from './crypto.js';
import { scheduleLocalReminders } from './tasks.js';
import * as Z from './zlock.js';
import * as G from './gtasks.js';
import * as CF from './calfeeds.js';
import * as V from './vault.js';
import * as K from './share.js';
import * as CL from './claude.js';
import * as WT from './watch.js';
import { deriveSecret, PW_ITER } from './crypto.js';

let mailInfo = null;
let local = { pin: false, bio: false, bioOk: false };

async function loadLocal() {
  local.pin = !!(await kv.get('pin')) && !!(S.me && S.me.device && S.me.device.pin);
  local.bio = !!(await kv.get('bio'));
  local.rem = !!(await kv.get('rem'));
  local.bioOk = await L.bioSupported();
  local.zbio = await Z.hasBio();
}

const row = (icon, lab, hint, right) => `<div class="srow">${icon ? ic(icon) : ''}<div class="grow"><div class="lab">${lab}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>${right || ''}</div>`;
const sw = (id, on, label, extra = '') => `<label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} aria-label="${esc(label)}" ${extra}><span></span></label>`;
const btn = (a, label, cls = 'ghost') => `<button class="btn ${cls} small" data-a="${a}">${label}</button>`;

export function render(el) {
  if (!el._bound) {
    el._bound = true;
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    loadLocal().then(() => paint(el));
    G.onInfo(() => { if (el.isConnected && !(el.contains(document.activeElement) && document.activeElement.matches('input[type=email],input[type=text]'))) paint(el); });
    CL.load(() => { if (el.isConnected) paint(el); });
    if (!S.offline) api('GET', 'mail').then(m => { mailInfo = m; paint(el); }).catch(() => {});
  }
  if (el.contains(document.activeElement) && document.activeElement.matches('input[type=email],input[type=text]')) return;
  paint(el);
}

function paint(el) {
  const st = store.settings();
  const me = S.me || { user: {}, recovery: {} };
  const mailCfg = st.mail || {};
  const secs = mailTargets().sort((a, b) => pathOf(a).localeCompare(pathOf(b), 'it'));
  const lists = store.all('list').sort(store.bySort);
  const er = S.recovery || me.recovery.email || 'off';
  const theme = localStorage.getItem('znk-theme') || 'auto';
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const notifOn = !!st.notify && 'Notification' in window && Notification.permission === 'granted';
  const scroll = $('.scroll', el);
  const top = scroll ? scroll.scrollTop : 0;
  el.innerHTML = `
    <div class="topbar"><div class="grow" style="padding-left:10px"><div class="apptitle">Impostazioni</div></div><button class="ib" data-a="lock" data-only="phone" aria-label="Blocca">${ic('lock')}</button></div>
    <div class="scroll">
      <div class="sect"><div class="secure">${ic('shield')}<div><b>Tutto è cifrato su questo dispositivo</b><span>Titoli, testi, disegni, immagini ed email importate arrivano al sito già cifrati (AES-256-GCM). La password delle note non lascia mai il dispositivo. In chiaro restano solo date di scadenza, stato completato e ordine, che servono a ordinare e ad avvisarti.</span></div></div></div>

      <div class="sect"><h3>Email → nota</h3><div class="card">
        ${mailInfo && mailInfo.address ? row('mail', 'Inoltra a questo indirizzo', `<div class="addr">${esc(mailInfo.address)}</div>`, `<button class="ib" data-a="copy-addr" aria-label="Copia indirizzo">${ic('copy')}</button>`)
          : row('mail', 'Indirizzo personale', mailInfo ? 'La casella email non è ancora configurata dall\'amministratore del sito (Utenti › ZNoteKeeper › Email → nota).' : (S.offline ? 'Non disponibile offline.' : 'Carico…'))}
        ${row('', 'Cosa viene importato', '<div class="flow"><span>Oggetto → titolo</span><span>Corpo → testo (Markdown)</span><span>Immagini e PDF fino a 5 MB → allegati cifrati</span><s>altri allegati: solo il nome</s></div>')}
        <div class="srow"><div class="grow"><div class="lab">Dove finisce</div><div class="hint">Scrivi <b>#nome</b> nell'oggetto per mandarla in una sezione o lista con quel nome (es. #ricette).</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <select id="mMode" class="needs-net"><option value="page" ${mailCfg.mode !== 'task' ? 'selected' : ''}>Nuova pagina in</option><option value="task" ${mailCfg.mode === 'task' ? 'selected' : ''}>Nuova attività in</option></select>
            <select id="mDest" class="needs-net">${mailCfg.mode === 'task' ? lists.map(l => `<option value="${l.id}" ${l.id === mailCfg.list ? 'selected' : ''}>${esc(l.d.title)}</option>`).join('') : secs.map(s => `<option value="${s.id}" ${s.id === mailCfg.section ? 'selected' : ''}>${esc([pathOf(s), s.d.title].filter(Boolean).join(' › '))}</option>`).join('')}</select>
          </div></div></div>
        <div class="srow"><div class="grow"><div class="lab">Mittenti ammessi</div><div class="hint">Solo le email da questi indirizzi diventano note, e solo se il loro dominio supera i controlli SPF/DKIM. Il sito conserva un'impronta dell'indirizzo, non l'indirizzo.</div>
          <div class="senders">${mailInfo ? (mailInfo.senders.length ? mailInfo.senders.map(s => `<span class="sender">${esc(s.hint)}<button data-a="rm-sender" data-h="${s.hash}" aria-label="Rimuovi" class="needs-net">${ic('close', 'sm')}</button></span>`).join('') : '<span class="hint">Nessun mittente: aggiungi i tuoi indirizzi.</span>') : ''}</div>
          <form id="addSender" class="needs-net" style="display:flex;gap:8px;margin-top:8px"><input class="field-in" type="email" placeholder="tuo@indirizzo.it" style="min-height:40px;padding:8px 12px" aria-label="Nuovo mittente"><button class="btn ghost small">Aggiungi</button></form></div></div>
        ${row('', 'Controllo della casella', mailInfo && mailInfo.last_check ? `Ultimo controllo: ${esc(fmtWhen(mailInfo.last_check))}` : 'Mai eseguito', btn('mail-test', 'Prova'))}
        ${row('', 'Indirizzo compromesso o pieno di spam?', 'Generane uno nuovo: quello vecchio smette subito di funzionare.', btn('mail-regen', 'Rigenera'))}
        <div class="srow"><div class="hint">L'email viaggia in chiaro dal tuo provider fino al sito; lì viene subito chiusa con la tua chiave pubblica e cancellata dalla casella. Da quel momento può leggerla solo chi conosce la tua password.</div></div>
      </div></div>

      <div class="sect"><h3>Google Tasks</h3><div class="card">${gtasksHTML(me, lists)}</div></div>

      <div class="sect"><h3>Calendari</h3><div class="card">${CF.settingsHTML()}</div></div>

      <div class="sect"><h3>Claude</h3><div class="card">${CL.settingsHTML()}</div></div>


      <div class="sect"><h3>Sicurezza</h3><div class="card">
        ${row('lock', 'Blocco automatico', 'Dopo questo tempo senza attività l\'app si richiude.', `<select id="autolock"><option value="0">Subito</option><option value="1">1 minuto</option><option value="5">5 minuti</option><option value="15">15 minuti</option><option value="60">1 ora</option></select>`)}
        ${row('finger', 'Sblocco con impronta o volto', local.bioOk ? 'Su questo dispositivo. Richiede un browser che supporti le passkey con estensione PRF (Chrome/Edge recenti, Android, iPhone con iOS 18 o successivo).' : 'Non disponibile su questo dispositivo o browser: usa il PIN.', local.bioOk ? sw('bio', local.bio, 'Sblocco biometrico', 'class="needs-net"') : '')}
        ${row('phone', 'Ricorda questo dispositivo', 'Si apre senza password finché non premi «Blocca» o lo scolleghi. Il blocco automatico resta spento. Solo su un dispositivo che usi solo tu.', sw('remember', local.rem, 'Ricorda questo dispositivo', 'class="needs-net"'))}
        ${row('key', 'PIN di sblocco', 'Solo su questo dispositivo e solo online. Dopo 5 errori si disattiva.', sw('pin', local.pin, 'PIN', 'class="needs-net"'))}
        ${row('shield', 'Verifica in due passaggi', me.mfa ? 'Attiva: oltre alla password serve il codice della tua app di autenticazione.' : 'Spenta. Aggiunge alla password un codice a 6 cifre generato dal tuo telefono.', `<button class="btn ${me.mfa ? 'ghost' : 'primary'} small needs-net" data-a="mfa">${me.mfa ? 'Gestisci' : 'Attiva'}</button>`)}
        ${row('shield', 'Codice di recupero', me.recovery.code_created ? `Creato ${esc(fmtWhen(me.recovery.code_created))}. Quello vecchio smette di valere.` : '', btn('new-code', 'Nuovo'))}
        ${row('mail', 'Recupero via email', er === 'off' ? 'Spento. Con il recupero attivo il sito conserva una copia protetta della chiave, legata alla tua email e alla password WordPress attuali.' : er === 'pending' ? 'Recupero in corso: completabile dopo 24 ore.' : er === 'ready' ? 'Recupero pronto per essere completato.' : `Attivo per ${esc(me.user.email || '')}. Link monouso di 30 minuti, poi 24 ore di attesa.`, sw('mailrec', er !== 'off', 'Recupero via email', 'class="needs-net"'))}
        ${er === 'pending' || er === 'ready' ? row('', 'Non hai chiesto tu il recupero?', '', btn('er-cancel', 'Annulla recupero', 'danger')) : ''}
        ${row('phone', 'Dispositivi collegati', 'Scollega un dispositivo perso o che non usi più.', btn('devices', 'Gestisci'))}
        ${row('key', 'Cambia password delle note', 'Immediato: le note restano come sono.', btn('change-pw', 'Cambia'))}
      </div></div>

      <div class="sect"><h3>Password dei segreti</h3><div class="card">
        ${zRows(st)}
      </div></div>

      <div class="sect"><h3>Backup ed esportazione</h3><div class="card">
        ${row('download', 'Backup cifrato', 'File .znk con tutto il tuo spazio, leggibile solo con la tua password.', btn('backup', 'Scarica'))}
        ${row('upload', 'Ripristina da backup', 'Aggiunge o sostituisce gli elementi presenti nel file.', btn('restore', 'Scegli file'))}
        ${row('upload', 'Importa da OneNote', 'Porta un blocco appunti di OneNote nel Diario: sezioni, pagine e sottopagine, immagini, file allegati e disegni a mano. Sul PC Windows con OneNote desktop scarica lo script, fai clic destro › «Esegui con PowerShell» (oppure: <code>powershell -ExecutionPolicy Bypass -File onenote-esporta.ps1 -Blocco "Nome"</code>): crea un .zip in Download. Poi scegli qui quel file.', `<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><a class="btn ghost small" href="${esc(CFG.assets)}tools/onenote-esporta.ps1" download="onenote-esporta.ps1">Scarica script</a>${btn('onenote', 'Scegli file', 'ghost needs-net')}</div>`)}
        ${row('md', 'Esportazione leggibile', 'Archivio .zip con pagine e attività in Markdown, immagini e disegni. Non cifrato.', btn('export-md', 'Esporta'))}
        ${row('trash', 'Cestino', 'Pagine, attività, sezioni e liste eliminate negli ultimi 30 giorni.', btn('trash', 'Apri'))}
      </div></div>

      <div class="sect"><h3>App sul telefono e sul PC</h3><div class="card">
        ${app.standalone() ? row('phone', 'App installata', 'Stai usando ZNoteKeeper come app.') :
          row('phone', 'Installa ZNoteKeeper', app.canInstall ? 'Finestra propria, icona nel menu Start o nella Home, apertura anche offline.' : isIOS ? 'In Safari: tocca Condividi, poi «Aggiungi alla schermata Home». Serve anche per ricevere i promemoria.' : 'Dal menu del browser: «Installa app» (Chrome, Edge) oppure l\'icona di installazione nella barra degli indirizzi.', app.canInstall ? btn('install', 'Installa', 'primary') : '')}
        ${row('check', 'App Android: widget e Android Auto', 'Le tue attività sulla schermata Home del telefono, come il widget di Google Tasks: le vedi, le spunti e ne aggiungi di nuove. In Android Auto: agenda di oggi e domani con «Naviga» verso il luogo delle riunioni, azioni assegnate a te, promemoria letti ad alta voce e attività o appunti dettati. Prima scarica e installa l\'app (Android chiede di consentire l\'installazione da questa fonte), poi tocca «Collega» da questo telefono.', `<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><a class="btn ghost small" href="${esc(CFG.assets)}widget/znotekeeper-widget.apk" download="ZNoteKeeper-widget.apk">Scarica app</a>${btn('widget-pair', 'Collega', 'primary needs-net')}</div>`)}
        ${row('check', 'Galaxy Watch', 'Le stesse attività al polso: elenco, spunta, nuova attività a voce o da tastiera, riquadro accanto al quadrante. Orologi con Wear OS (Galaxy Watch dal 4 in poi).', btn('watch-help', 'Come si fa'))}
        ${row('key', 'Estensione Chrome per le password', 'Usa «I miei secrets» come gestore di password di Chrome (o Edge) al posto di quello di Google: sui siti salvati propone utente e password e li compila, e ti chiede se salvare quelli nuovi. Scarica lo zip, estrailo in una cartella, apri chrome://extensions, attiva «Modalità sviluppatore» e scegli «Carica estensione non pacchettizzata». Poi tocca «Collega».', `<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><a class="btn ghost small" href="${esc(CFG.assets)}ext/znotekeeper-password.zip" download="ZNoteKeeper-password-chrome.zip">Scarica estensione</a>${btn('ext-pair', 'Collega', 'primary needs-net')}</div>`)}
        ${row('bell', 'Promemoria delle scadenze', 'Con l\'app aperta il promemoria mostra il titolo; quando è chiusa arriva un avviso generico «Hai un\'attività in scadenza», perché il sito non può leggere i titoli.', sw('notif', notifOn, 'Promemoria', 'class="needs-net"'))}
        ${row('sliders', 'Aspetto', '', `<select id="theme"><option value="auto" ${theme === 'auto' ? 'selected' : ''}>Come il sistema</option><option value="light" ${theme === 'light' ? 'selected' : ''}>Chiaro</option><option value="dark" ${theme === 'dark' ? 'selected' : ''}>Scuro</option></select>`)}
        ${app.desk ? row('', 'Scorciatoie da tastiera', 'Ctrl+K cerca · Alt+N nuova pagina · Alt+T nuova attività · Alt+1…7 cambia sezione · Ctrl+S salva i segreti · Ctrl+Maiusc+L blocca · Ctrl+\\ nasconde i pannelli · nel testo: Ctrl+B, Ctrl+I, Ctrl+K link, Tab rientro') : ''}
      </div></div>

      <div class="sect" style="padding-bottom:28px"><h3>Account</h3><div class="card">
        <div class="srow"><div class="logo" style="width:38px;height:38px;font-size:15px;border-radius:11px">${esc((me.user.name || '?').slice(0, 1).toUpperCase())}</div><div class="grow"><div class="lab">${esc(me.user.name || '')}</div><div class="hint">Utente WordPress ${esc(me.user.login || '')} · ${esc(me.user.email || '')}</div></div></div>
        ${me.user.admin ? row('sliders', 'Utenti abilitati e casella email', 'Solo per gli amministratori del sito.', `<a class="btn ghost small" href="${esc(me.user.admin_url)}" target="_blank" rel="noopener">Apri</a>`) : ''}
        ${row('logout', 'Scollega questo dispositivo', 'Cancella la copia locale cifrata e il collegamento. Per riaprire servirà di nuovo l\'accesso al sito.', btn('unpair', 'Scollega', 'danger'))}
        ${row('', 'Versione', `ZNoteKeeper ${esc(CFG.version)} · ${esc(CFG.site)}`)}
      </div></div>
    </div>`;
  $('#autolock', el).value = String(st.autolock ?? 5);
  if ($('#zmin', el)) $('#zmin', el).value = String(Z.minutes());
  const sc = $('.scroll', el); if (sc) sc.scrollTop = top;
}

function zRows(st) {
  const z = st.zlock;
  if (!z) return row('lock', 'Password dei segreti', 'Spenta. Una seconda password, diversa da quella delle note, per aprire Foglio segreto, I miei secrets e Secrets clienti. Quei dati vengono cifrati una seconda volta con una chiave che si apre solo con questa password.', '<button class="btn primary small needs-net" data-a="z-on">Attiva</button>');
  return `${row('lock', 'Password dei segreti', `Attiva${z.created ? ' dal ' + esc(fmtWhen(z.created)) : ''}: Foglio segreto, I miei secrets e Secrets clienti sono cifrati anche con questa password. ${S.zk ? 'Ora le sezioni sono aperte.' : 'Ora le sezioni sono chiuse.'}`, S.zk ? btn('z-lock', 'Chiudi ora') : '')}
    ${row('', 'Richiedila se non le usi da', 'Con «Ogni volta» la chiede quando rientri in una delle tre sezioni da un\'altra parte dell\'app. Il blocco automatico dell\'app chiude comunque anche queste.', `<select id="zmin" class="needs-net">${Z.MINUTES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`)}
    ${local.bio ? row('finger', 'Impronta o volto anche per i segreti', 'Solo su questo dispositivo, con lo sblocco biometrico dell\'app già attivo.', sw('zbio', local.zbio, 'Impronta per i segreti')) : ''}
    ${row('key', 'Cambia password dei segreti', 'Immediato: i dati non vengono ricifrati.', btn('z-change', 'Cambia', 'ghost needs-net'))}
    ${row('shield', 'Codice di recupero dei segreti', 'Serve se dimentichi la password dei segreti. Generandone uno nuovo, il vecchio smette di valere.', btn('z-code', 'Nuovo', 'ghost needs-net'))}
    ${row('', 'Spegni la password dei segreti', 'Le tre sezioni tornano protette solo dalla password delle note.', btn('z-off', 'Spegni', 'danger needs-net'))}`;
}

async function onChange(e) {
  const t = e.target;
  const el = t.closest('[data-pane]') || document;
  if (t.id === 'theme') { localStorage.setItem('znk-theme', t.value); applyTheme(); return; }
  if (t.id === 'zmin') { await Z.setMinutes(+t.value); return; }
  if (t.dataset.gskip) { if (store.canWrite()) { await G.setSkip(t.dataset.gskip, !t.checked); paint(el); } return; }
  if (t.id === 'zbio') { t.checked = !t.checked; if (await Z.toggleBio(!local.zbio)) local.zbio = !local.zbio; paint(el); return; }
  if (t.id === 'clEditMine') { if (store.canWrite()) store.update('settings', d => { d.claudeEditMine = t.checked; }); else t.checked = !t.checked; return; }
  if (t.id === 'autolock') { if (store.canWrite()) store.update('settings', d => { d.autolock = +t.value; }); return; }
  if (t.id === 'mMode') {
    if (!store.canWrite()) return;
    const mode = t.value;
    store.update('settings', d => { d.mail = { ...(d.mail || {}), mode }; if (mode === 'task' && !d.mail.list) d.mail.list = (store.all('list')[0] || {}).id; if (mode === 'page' && !d.mail.section) d.mail.section = (store.all('section')[0] || {}).id; });
    return;
  }
  if (t.id === 'mDest') { if (store.canWrite()) store.update('settings', d => { d.mail = { ...(d.mail || {}) }; d.mail[d.mail.mode === 'task' ? 'list' : 'section'] = t.value; }); return; }
  if (t.id === 'remember') {
    try {
      if (t.checked) { await L.enableRemember(); local.rem = true; try { localStorage.setItem('znk-remember', '1'); } catch (x) { /* */ } toast('Questo dispositivo ora si apre senza password.'); }
      else { await L.forgetRemember(); local.rem = false; try { localStorage.setItem('znk-remember', '0'); } catch (x) { /* */ } toast('Dispositivo dimenticato: al prossimo accesso servirà la password.'); }
    } catch (err) { toast(err.message); }
    paint(el); return;
  }
  if (t.id === 'pin') {
    t.checked = !t.checked;
    if (!local.pin) { const p = await L.askPassword('Attiva il PIN'); if (p && await L.enablePin(p.auth)) { local.pin = true; S.me.device.pin = true; toast('PIN attivo su questo dispositivo.'); } }
    else { await L.disablePin(); local.pin = false; S.me.device.pin = false; toast('PIN disattivato.'); }
    paint(el); return;
  }
  if (t.id === 'bio') {
    t.checked = !t.checked;
    if (!local.bio) {
      const p = await L.askPassword('Attiva impronta o volto');
      if (!p) return;
      try { await L.enableBio(); local.bio = true; toast('Sblocco con impronta o volto attivo su questo dispositivo.'); } catch (err) { toast(err.name === 'NotAllowedError' ? 'Operazione annullata.' : err.message); }
    } else { await L.disableBio(); await kv.del('zbio'); local.bio = false; local.zbio = false; toast('Sblocco biometrico disattivato.'); }
    paint(el); return;
  }
  if (t.id === 'mailrec') {
    const on = t.checked;
    t.checked = !on;
    try { if (await L.toggleEmailRecovery(on)) { S.recovery = on ? 'on' : 'off'; } } catch (err) { toast(err.message); }
    paint(el); return;
  }
  if (t.id === 'notif') {
    t.checked = !t.checked;
    await toggleNotify(!store.settings().notify || Notification.permission !== 'granted');
    paint(el);
  }
}

async function toggleNotify(on) {
  if (!store.canWrite()) return;
  if (!on) {
    store.update('settings', d => { d.notify = false; });
    try { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); await api('DELETE', 'push'); } catch (e) { /* */ }
    toast('Promemoria spenti su questo dispositivo.');
    return;
  }
  if (!('Notification' in window)) { toast('Questo browser non supporta le notifiche. Su iPhone aggiungi prima l\'app alla schermata Home.'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Permesso per le notifiche non concesso.'); return; }
  await store.update('settings', d => { d.notify = true; });
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.pushManager && S.me.push_key) {
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(S.me.push_key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((S.me.push_key.length + 3) % 4)) });
      await api('POST', 'push', { endpoint: sub.endpoint });
    }
    toast('Promemoria attivi.');
  } catch (e) { toast('Promemoria attivi solo con l\'app aperta: ' + e.message); }
  scheduleLocalReminders();
}

function gtasksHTML(me, lists) {
  if (!G.available()) return row('tasks', 'Sincronizzazione con Google Tasks', 'Non ancora configurata sul sito: l\'amministratore deve inserire il client OAuth di Google in Utenti › ZNoteKeeper › Google Tasks.' + (me.user && me.user.admin ? ` <a href="${esc(me.user.admin_url + '&tab=gtasks')}" target="_blank" rel="noopener">Apri ↗</a>` : ''));
  const st = G.state() || {};
  const priv = '<div class="srow"><div class="hint">Gli elenchi sincronizzati si trovano anche su Google <b>in chiaro</b> (titoli, note, scadenze). Tag, stella, colori, ora, ripetizioni, allegati e disegni restano solo qui. La sincronizzazione avviene mentre l\'app è aperta e sbloccata su un tuo dispositivo; il sito non vede le attività.</div></div>';
  if (!G.connected()) {
    return row('tasks', 'Sincronizza con Google Tasks', st.broken ? '<b>Google ha revocato l\'accesso</b> (o il consenso è scaduto): collega di nuovo l\'account.' : 'Le attività e gli elenchi restano allineati nei due sensi con il tuo account Google.', '<button class="btn primary small needs-net" data-a="gt-connect">Collega</button>') + priv;
  }
  const inf = G.info;
  const skip = new Set(st.skip || []);
  const when = inf.running ? 'Sincronizzazione in corso…' : inf.err ? `<span style="color:var(--danger,#c33)">${esc(inf.err)}</span>` : inf.last ? `Ultima sincronizzazione: ${esc(fmtWhen(inf.last.toISOString()))}${inf.stats && (inf.stats.up || inf.stats.down) ? ` · ${inf.stats.up} inviate, ${inf.stats.down} ricevute` : ''}` : st.last ? `Ultima sincronizzazione: ${esc(fmtWhen(st.last))}` : 'Collegato: la prima sincronizzazione parte tra poco.';
  return row('tasks', 'Collegato a Google Tasks', when, `${btn('gt-sync', 'Sincronizza ora')}`)
    + `<div class="srow"><div class="grow"><div class="lab">Elenchi da sincronizzare</div><div class="hint">Togli la spunta per tenere un elenco solo in ZNoteKeeper. Gli elenchi nuovi su Google arrivano qui da soli.</div>
      <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">${lists.map(l => `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-gskip="${l.id}" ${skip.has(l.id) ? '' : 'checked'} class="needs-net">${esc(l.d.title || 'Senza titolo')}</label>`).join('') || '<span class="hint">Nessun elenco.</span>'}</div></div></div>`
    + row('', 'Scollega l\'account Google', 'Elenchi e attività restano qui e su Google, ma smettono di sincronizzarsi.', btn('gt-off', 'Scollega'))
    + priv;
}

async function onClick(e) {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const el = b.closest('[data-pane]');
  const a = b.dataset.a;
  try {
    if (a.startsWith('cl-') && await CL.onAction(a, b, () => paint(el))) return;
    switch (a) {
      case 'lock': app.lock(); break;
      case 'calfeeds': CF.openDialog(() => paint(el)); break;
      case 'z-on': await Z.enableFlow(); paint(el); break;
      case 'gt-connect':
        if (!await confirmDialog('Collegare Google Tasks?', 'Gli elenchi sincronizzati saranno anche sul tuo account Google, leggibili da Google (non cifrati). Potrai escludere singoli elenchi o scollegare quando vuoi.', { ok: 'Continua' })) break;
        G.connect();
        break;
      case 'gt-sync': G.syncNow().catch(() => {}); break;
      case 'gt-off':
        if (await confirmDialog('Scollegare Google Tasks?', 'Elenchi e attività restano qui e su Google, ma smettono di sincronizzarsi.', { ok: 'Scollega', danger: true })) { await G.disconnect(); toast('Google Tasks scollegato.'); paint(el); }
        break;
      case 'z-lock': await app.zrelock(true); paint(el); break;
      case 'z-change': await Z.changeFlow(); break;
      case 'z-code': await Z.newCodeFlow(); break;
      case 'z-off': await Z.disableFlow(); paint(el); break;
      case 'copy-addr': navigator.clipboard.writeText(mailInfo.address).then(() => toast('Indirizzo copiato.')); break;
      case 'rm-sender': mailInfo.senders = await api('DELETE', `mail/senders/${b.dataset.h}`); paint(el); break;
      case 'mail-test': await api('POST', 'mail/test', {}); toast('Email di prova creata: tra un attimo la trovi tra le note.'); setTimeout(async () => { await store.sync(); (await import('./mailin.js')).importInbox(); }, 500); break;
      case 'mail-regen':
        if (await confirmDialog('Generare un nuovo indirizzo?', 'Quello attuale smetterà subito di funzionare: aggiorna gli inoltri automatici che lo usano.', { ok: 'Rigenera', danger: true })) { const r = await api('POST', 'mail/regenerate', {}); mailInfo.address = r.address; paint(el); toast('Nuovo indirizzo pronto.'); }
        break;
      case 'new-code': await L.newRecoveryCodeFlow(); S.me = await api('GET', 'me'); paint(el); break;
      case 'er-cancel': await api('POST', 'recover/email/cancel', {}); S.recovery = 'on'; toast('Recupero annullato.'); paint(el); break;
      case 'mfa': await manageMfa(L.askPassword); S.me = await api('GET', 'me'); paint(el); break;
      case 'devices': devices(); break;
      case 'widget-pair': await widgetPair(); break;
      case 'watch-help': WT.help(); break;
      case 'ext-pair': await extPair(); break;
      case 'change-pw': L.changePassword(); break;
      case 'backup': exportBackup(); break;
      case 'restore': restoreBackup(); break;
      case 'export-md': exportMarkdown(); break;
      case 'onenote': importOneNote(); break;
      case 'trash': app.go({ view: 'notes', section: 'v:trash', page: null }); break;
      case 'install': if (await app.install()) toast('ZNoteKeeper installata.'); paint(el); break;
      case 'unpair':
        if (await confirmDialog('Scollegare questo dispositivo?', 'La copia locale verrà cancellata. Le note restano sul sito, cifrate.', { ok: 'Scollega', danger: true })) {
          try { await api('DELETE', 'device'); } catch (err) { /* */ }
          await wipeAll();
          location.href = CFG.home;
        }
        break;
    }
  } catch (err) { toast(err.message); }
}

document.addEventListener('submit', async e => {
  if (e.target.id !== 'addSender') return;
  e.preventDefault();
  const inp = e.target.querySelector('input');
  try { mailInfo.senders = await api('POST', 'mail/senders', { email: inp.value.trim() }); inp.value = ''; paint(e.target.closest('[data-pane]')); toast('Mittente aggiunto.'); } catch (err) { toast(err.message); }
});

/**
 * Collega il widget Android: la chiave dello spazio parte chiusa con una chiave di passaggio casuale,
 * che va al telefono solo nel link. Il sito tiene la chiave chiusa per 15 minuti e la consegna una volta.
 */
async function widgetPair() {
  const p = await L.askPassword('Collega il widget Android', 'Il widget potrà leggere elenchi e attività, spuntarle e aggiungerne. Inserisci la password delle note.');
  if (!p) return;
  const kRaw = rand(32);
  const k = await crypto.subtle.importKey('raw', kRaw, { name: 'AES-GCM' }, false, ['encrypt']);
  const wrapped = await aesEnc(k, S.space.raw, 'znk-widget');
  const ua = navigator.userAgent;
  const m = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build[^;)]*)?\)/);
  const r = await api('POST', 'widget/pair', { auth: p.auth, wrapped, name: m && m[1] !== 'K' ? m[1] : '' });
  const abs = u => new URL(u, location.href).href;
  const q = `r=${encodeURIComponent(abs(CFG.rest))}&a=${encodeURIComponent(abs(CFG.app))}&t=${encodeURIComponent(r.token)}&k=${encodeURIComponent(b64(kRaw))}&n=${encodeURIComponent(CFG.site || '')}`;
  const code = `znotekeeper://pair?${q}`;
  const link = `intent://pair?${q}#Intent;scheme=znotekeeper;package=it.zaramella.znotekeeper;end`;
  const el = sheet(`<h3>Collega il widget</h3>
    <p class="muted">Tocca «Apri l'app del widget»: si apre ZNoteKeeper Widget e il collegamento si completa da solo. Poi tieni premuto su uno spazio vuoto della Home › Widget › ZNoteKeeper.</p>
    <p class="muted">Il collegamento vale <b>15 minuti</b> e una volta sola. Non condividerlo: apre le tue attività.</p>
    <div class="row-end" style="flex-wrap:wrap"><button class="btn ghost" data-a="copy">Copia codice</button><a class="btn primary" href="${esc(link)}">Apri l'app del widget</a></div>
    <p class="hint" style="margin-top:10px">Se l'app è su un altro telefono, copia il codice, mandalo a te stesso in modo sicuro e incollalo nell'app.</p>`);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-a=copy]')) navigator.clipboard.writeText(code).then(() => toast('Codice copiato.'));
  });
}

/** Chiede (e controlla) la password che aprirà l'estensione: quella dei segreti se è attiva, altrimenti quella delle note. */
function askExtPassword() {
  if (!store.zActive()) return L.askPassword('Collega l\'estensione Chrome', 'L\'estensione si aprirà con la password delle note. Inseriscila per confermare.');
  return new Promise(res => {
    let done = false;
    const el = sheet(`<h3>Collega l'estensione Chrome</h3><p class="muted">L'estensione si aprirà con la password dei segreti. Inseriscila per confermare.</p>
      <form><input class="field-in" type="password" autocomplete="off" placeholder="Password dei segreti" aria-label="Password dei segreti">
      <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Conferma</button></div></form>`,
    { onClose: () => { if (!done) res(null); } });
    const f = $('form', el);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const password = $('input', el).value;
      if (!password) return;
      f.classList.add('busy');
      if (await Z.checkPassword(password)) { done = true; closeOverlay(); res({ password, auth: '' }); return; }
      $('.err', el).textContent = 'Password dei segreti errata.';
      f.classList.remove('busy');
    });
  });
}

/**
 * Collega l'estensione Chrome (1.23.0). All'estensione vanno solo le chiavi di «I miei secrets» (non la chiave
 * dello spazio), chiuse con una chiave ricavata dalla password e poi con una chiave di passaggio casuale che sta
 * solo nel codice. Il sito tiene il pacchetto 15 minuti e lo consegna una volta.
 */
async function extPair() {
  if (!store.zOpen()) { toast('Apri prima «I miei secrets» con la password dei segreti, poi torna qui.'); app.go({ view: 'vault' }); return; }
  try { await V.ensureKeys(); } catch (e) { toast(e.message); return; }
  const p = await askExtPassword();
  if (!p) return;
  toast('Preparo il codice di collegamento…');
  try {
    const row = await api('GET', 'vault/keys');
    const sec = await K.exportUserSecret(S.space, row.keys, store.zActive() ? S.zk : null);
    const te = new TextEncoder();
    const salt = b64(rand(16));
    const d = await deriveSecret(p.password, salt, PW_ITER);
    const local = await aesEnc(d.kek, te.encode(JSON.stringify({ v: 1, uid: row.uid, e: sec.e, s: sec.s, pub_enc: sec.pub_enc, pub_sig: sec.pub_sig })), 'znk-ext-keys');
    const kRaw = rand(32);
    const k = await crypto.subtle.importKey('raw', kRaw, { name: 'AES-GCM' }, false, ['encrypt']);
    const wrapped = await aesEnc(k, te.encode(JSON.stringify({ v: 1, local, kdf: { salt, iter: PW_ITER }, zl: store.zActive() })), 'znk-ext');
    const ua = navigator.userAgent;
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : 'browser';
    const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
    const r = await api('POST', 'ext/pair', { auth: p.auth || '', wrapped, name: br + (os ? ' su ' + os : '') });
    const abs = u => new URL(u, location.href).href;
    const json = JSON.stringify({ r: abs(CFG.rest), a: abs(CFG.app), n: CFG.site || '', t: r.token, k: b64(kRaw) });
    const code = 'ZNK1.' + b64(te.encode(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const el = sheet(`<h3>Collega l'estensione</h3>
      <p class="muted">1. Tocca «Copia codice».<br>2. In Chrome apri l'estensione <b>ZNoteKeeper Password</b> (icona del puzzle in alto a destra, poi la Z) e incolla il codice.<br>3. Inserisci la password ${store.zActive() ? 'dei segreti' : 'delle note'} per completare.</p>
      <p class="muted">Il codice vale <b>15 minuti</b> e una volta sola. Non condividerlo.</p>
      <textarea class="field-in" readonly rows="3" style="font-family:monospace;font-size:11px;word-break:break-all" aria-label="Codice di collegamento">${esc(code)}</textarea>
      <p class="hint">Per usarla al posto di Google: in Chrome apri Impostazioni › Compilazione automatica › Gestore delle password e spegni «Offri di salvare le password» e «Accedi automaticamente». Se un giorno cambi la password, ricollega l'estensione.</p>
      <div class="row-end"><button class="btn ghost" data-close>Chiudi</button><button class="btn primary" data-a="copy">Copia codice</button></div>`);
    el.addEventListener('click', e => {
      if (e.target.closest('[data-a=copy]')) navigator.clipboard.writeText(code).then(() => toast('Codice copiato.'), () => toast('Copia non riuscita: seleziona il codice e copialo a mano.'));
    });
  } catch (e) { toast(e.message); }
}

async function devices() {
  const p = await L.askPassword('Dispositivi collegati');
  if (!p) return;
  const list = await api('GET', 'devices');
  const el = sheet(`<h3>Dispositivi collegati</h3><p class="muted">Ogni dispositivo resta collegato per 180 giorni dall'ultimo uso.</p>
    ${list.map(d => `<div class="ver"><div class="grow"><b>${esc(d.name)}</b>${d.current ? ' <span class="chip tag">questo</span>' : ''}<div class="path">Ultimo uso ${esc(fmtWhen(d.last_seen))} · collegato ${esc(fmtWhen(d.created))}${d.pin ? ' · PIN' : ''}${d.remember ? ' · ricordato' : ''}${d.push ? ' · promemoria' : ''}${d.widget ? ' · solo attività' : ''}${d.ext ? ' · solo I miei secrets' : ''}</div></div>
      ${d.current ? '' : `<button class="btn ghost small" data-dev="${d.id}">Scollega</button>`}</div>`).join('')}
    <div class="row-end"><button class="btn primary" data-close>Fatto</button></div>`);
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-dev]');
    if (!b) return;
    try { await api('DELETE', `devices/${b.dataset.dev}`, { auth: p.auth }); b.closest('.ver').remove(); toast('Dispositivo scollegato.'); } catch (err) { toast(err.message); }
  });
}

export function applyTheme() {
  const t = localStorage.getItem('znk-theme') || 'auto';
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  const dark = isDark();
  const m = document.querySelector('meta[name=theme-color]');
  if (m) {
    // colori dell'aspetto scelto per il sito (variabili CSS), con i valori originali come riserva
    const cs = getComputedStyle(document.documentElement);
    m.content = (cs.getPropertyValue('--surface') || '').trim() || (dark ? '#131A18' : '#FBFCFB');
  }
  document.querySelectorAll('[data-nav="theme"]').forEach(b => {
    b.title = dark ? 'Passa al tema chiaro' : 'Passa al tema scuro';
    b.querySelector('.pill').innerHTML = ic(dark ? 'sun' : 'moon');
    b.querySelector('.tl').textContent = dark ? 'Chiaro' : 'Scuro';
  });
  const sel = document.getElementById('theme');
  if (sel) sel.value = t;
}

/** Interruttore chiaro/scuro: la scelta resta su questo dispositivo. */
// Conta il tema che si vede davvero: con un sito scuro anche «Come il sistema» può essere scuro.
export function isDark() {
  const cs = (getComputedStyle(document.documentElement).colorScheme || '').trim();
  if (cs === 'dark' || cs === 'light') return cs === 'dark';
  const t = localStorage.getItem('znk-theme') || 'auto';
  return t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
}
export function toggleTheme() {
  localStorage.setItem('znk-theme', isDark() ? 'light' : 'dark');
  applyTheme();
}
try { applyTheme(); } catch (e) { /* */ }
export { closeOverlay, promptDialog };
