// Connettore per Claude (2.5.0): approvazione del collegamento chiesto da Claude e pannello in Impostazioni.
// La chiave dello spazio parte dal browser solo quando l'utente approva, con la password delle note.
import { ic } from './icons.js';
import { $, esc, toast, confirmDialog, sheet, closeOverlay, fmtWhen } from './ui.js';
import { api } from './api.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';
import { b64, deriveSecret } from './crypto.js';
import { askPassword } from './lock.js';

const KEY = 'znk-claude';
const SECS = [['tasks', 'Attività'], ['projects', 'Progetti'], ['meetings', 'Riunioni'], ['notes', 'Diario'], ['leads', 'Lead e campagne (CRM)']];
const secs = () => SECS.filter(([k]) => k !== 'leads' || (S.me && S.me.crm));
const LEVELS = [['', 'Nessun accesso'], ['r', 'Sola lettura'], ['rw', 'Lettura e scrittura']];

/** All'avvio: Claude ha mandato qui il browser con ?claude=<richiesta>. La teniamo da parte fino allo sblocco. */
export function capture() {
  try {
    const p = new URLSearchParams(location.search);
    const id = p.get('claude');
    if (!id) return;
    localStorage.setItem(KEY, JSON.stringify({ id, t: Date.now() }));
    p.delete('claude');
    const q = p.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
  } catch (e) { /* */ }
}

function pendingId() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && v.id && Date.now() - v.t < 15 * 60000) return v.id;
    localStorage.removeItem(KEY);
  } catch (e) { /* */ }
  return null;
}
const forget = () => { try { localStorage.removeItem(KEY); } catch (e) { /* */ } };

const permSelect = (k, v) => `<select data-perm="${k}" aria-label="Accesso">${LEVELS.map(([x, l]) => `<option value="${x}" ${x === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const permRows = perms => secs().map(([k, l]) => `<div class="srow" style="min-height:0;padding:8px 0"><div class="grow"><div class="lab">${l}</div></div>${permSelect(k, perms[k] || '')}</div>`).join('')
  + (S.me && S.me.crm ? `<label class="check-line"><input type="checkbox" data-permc ${perms.leadsc ? 'checked' : ''}> <span>Dei lead, Claude può leggere anche referenti, telefoni ed email</span></label>` : '');
const readPerms = el => {
  const p = Object.fromEntries([...el.querySelectorAll('[data-perm]')].map(s => [s.dataset.perm, s.value])), c = el.querySelector('[data-permc]');
  if (c) p.leadsc = p.leads && c.checked ? 'r' : '';
  return p;
};
const permText = p => SECS.filter(([k]) => p[k]).map(([k, l]) => `${l}: ${p[k] === 'rw' ? 'legge e scrive' : 'legge'}${k === 'leads' && p.leadsc ? ', anche i contatti' : ''}`).join(' · ') || 'Nessun accesso';

const RISK = `<div class="secure" style="margin:10px 0"><div><b>Cosa cambia per la cifratura</b><span>Per rispondere a Claude il sito deve poter aprire le sezioni scelte: custodisce la chiave delle note chiusa con il token di Claude e la apre solo durante le sue richieste. Chi controllasse il server in quel momento potrebbe leggere quei dati, e ciò che Claude legge passa da Anthropic. Foglio segreto, Secrets clienti e I miei secrets non vengono mai letti da Claude. Puoi scollegare quando vuoi.</span></div></div>`;

/** Dopo lo sblocco: se c'è una richiesta di Claude in attesa, chiede all'utente se approvarla. */
export async function pendingFlow() {
  const id = pendingId();
  if (!id) return;
  if (app.readonly || S.offline) { toast('Per collegare Claude serve la connessione: riprova da Claude quando sei online.'); return; }
  let info;
  try { info = await api('GET', `claude/request?req=${encodeURIComponent(id)}`); } catch (e) { forget(); toast(e.message); return; }
  let done = false;
  const zl = store.zActive();
  const el = sheet(`<h3>Collegare Claude a ZNoteKeeper?</h3>
    <p class="muted"><b>${esc(info.name || 'Claude')}</b> chiede di accedere al tuo spazio. Dopo la conferma torni su <b>${esc(info.host)}</b>. Scegli cosa può fare:</p>
    <form>
      ${permRows({ tasks: 'rw', projects: 'rw', meetings: 'rw', notes: 'rw', leads: '' })}
      ${RISK}
      ${info.loopback ? '<p class="hint">La richiesta arriva da un programma su questo computer (Claude Code o simile). Approva solo se l\'hai avviata tu adesso.</p>' : ''}
      ${zl ? '' : '<p class="hint"><b>Consiglio:</b> attiva la «Password dei segreti» in Impostazioni. Con quella i segreti hanno una serratura in più che il sito non riceve mai, nemmeno con questo collegamento.</p>'}
      <label class="flab">Password delle note</label>
      <input class="field-in" type="password" autocomplete="current-password" placeholder="Password delle note" aria-label="Password delle note">
      <div class="err"></div>
      <div class="row-end"><button type="button" class="btn ghost" data-a="deny">Rifiuta</button><button class="btn primary">Collega</button></div>
    </form>`, { label: 'Collegare Claude', onClose: () => { if (!done) deny(id, false); } });
  const f = $('form', el);
  const er = m => { $('.err', el).textContent = m; };
  el.addEventListener('click', e => { if (e.target.closest('[data-a=deny]')) { done = true; closeOverlay(); deny(id, true); } });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const perms = readPerms(el);
    if (!Object.values(perms).some(Boolean)) return er('Scegli almeno una sezione.');
    const password = $('input[type=password]', el).value;
    if (!password) return er('Inserisci la password delle note.');
    f.classList.add('busy');
    try {
      const d = await deriveSecret(password, S.vault.kdf.salt, S.vault.kdf.iter);
      const r = await api('POST', 'claude/approve', { req: id, auth: d.auth, perms, key: b64(S.space.raw) });
      done = true;
      forget();
      closeOverlay();
      $('#screens').insertAdjacentHTML('afterbegin', '<div class="boot" style="position:fixed;inset:0;z-index:50;background:var(--bg)"><div class="logo">ZN</div><p>Collegato. Torno a Claude…</p></div>');
      location.href = r.redirect;
    } catch (err) {
      er(err.message);
      f.classList.remove('busy');
      if (err.code === 'znk_claude_req') forget();
    }
  });
}

async function deny(id, go) {
  forget();
  try {
    const r = await api('POST', 'claude/deny', { req: id });
    if (go && r.redirect) location.href = r.redirect;
  } catch (e) { /* */ }
}

/**
 * 3.16.0: le attività create da Claude prima della 3.16.0 non hanno d.by. Una volta sola, chiediamo al sito
 * quali sono (le riconosce dall'ora di creazione nel registro degli accessi) e le marchiamo.
 */
export async function markOldTasks() {
  if (S.offline || app.readonly || !store.canWrite() || store.settings().claudeTasksMarked) return;
  const r = await api('GET', 'claude/made');
  for (const id of (r && r.ids) || []) {
    const t = store.get(id);
    if (t && t.kind === 'task' && t.d && !t.d.by) await store.update(id, d => { d.by = 'claude'; });
  }
  await store.update('settings', d => { d.claudeTasksMarked = true; });
}

/**
 * 3.16.1: riordino una tantum delle attività di Claude. Un elenco che porta il nome esatto di un progetto
 * (Claude lo creava per ogni progetto) cede le sue attività di Claude all'elenco «Progetti», con il riferimento
 * al progetto; se resta vuoto va nel cestino (si recupera). Le sotto-attività di Claude perdono i tag.
 */
export async function tidyTasks() {
  if (S.offline || app.readonly || !store.canWrite() || store.settings().claudeTasksTidy2) return;
  const norm = x => String(x || '').trim().toLowerCase();
  const projs = new Map();
  for (const p of store.all('project')) { const k = norm(p.d.title); if (k) projs.set(k, projs.has(k) ? null : p.id); }
  const lists = store.all('list');
  let pl = lists.find(l => l.d && l.d.projList) || lists.find(l => norm(l.d && l.d.title) === 'progetti');
  let moved = 0, trashed = 0, untag = 0;
  for (const l of lists) {
    const pid = projs.get(norm(l.d && l.d.title));
    if (!pid || l === pl || (l.d && l.d.projList)) continue;
    const ts = store.children(l.id, 'task').filter(t => t.d && t.d.by === 'claude');
    if (!ts.length) continue;
    if (!pl) { const id = store.create('list', null, { title: 'Progetti', projList: true }); pl = store.get(id); }
    for (const t of ts) {
      const d = structuredClone(t.d); d.proj = d.proj || pid;
      await store.save(t.id, { parent_id: pl.id, sort: store.nextSort(pl.id, 'task', true), d });
      moved++;
    }
    if (!store.children(l.id).length) { await store.trash(l.id); trashed++; }
  }
  for (const t of store.all('task')) {
    const p = store.get(t.parent_id);
    if (t.d.by === 'claude' && ((p && p.kind === 'task') || t.d.proj) && (t.d.tags || []).length) { await store.update(t.id, d => { d.tags = []; }); untag++; }
  }
  await store.update('settings', d => { d.claudeTasksTidy2 = true; });
  if (moved || untag) toast(`Attività di Claude riordinate: ${moved} spostate in «Progetti»${trashed ? `, ${trashed} elenchi vuoti nel cestino` : ''}${untag ? `, tag tolti da ${untag} attività` : ''}.`);
}

// ---------- Impostazioni › Claude ----------
let info = null;
let loading = false;

export function load(repaint) {
  if (loading || S.offline) return;
  loading = true;
  api('GET', 'claude').then(r => { info = r; repaint(); }).catch(() => {}).finally(() => { loading = false; });
}

const row = (icon, lab, hint, right) => `<div class="srow">${icon ? ic(icon) : ''}<div class="grow"><div class="lab">${lab}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>${right || ''}</div>`;

export function settingsHTML() {
  if (!info) return row('link', 'Collega Claude', S.offline ? 'Non disponibile offline.' : 'Carico…');
  const gs = info.grants;
  return row('link', 'Indirizzo del connettore', `Chiedi a Claude di salvare attività, note, progetti e riunioni, o di dirti a che punto è un progetto. In Claude apri <b>Impostazioni › Connettori › Aggiungi connettore personalizzato</b>, incolla questo indirizzo e conferma qui con la password delle note. Vale su claude.ai, sul telefono e su Claude Desktop.<div class="addr">${esc(info.url)}</div>`, `<button class="ib" data-a="cl-copy" aria-label="Copia indirizzo">${ic('copy')}</button>`)
    + (gs.length ? gs.map(g => `<div class="srow"><div class="grow"><div class="lab">${esc(g.name || 'Claude')}</div><div class="hint">${esc(permText(g.perms))}<br>Collegato ${esc(fmtWhen(g.created))} · ${g.last_used ? `ultimo uso ${esc(fmtWhen(g.last_used))} · ${g.uses} richieste` : 'mai usato'}</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><button class="btn ghost small needs-net" data-a="cl-perms" data-id="${g.id}">Permessi</button><button class="btn danger small needs-net" data-a="cl-off" data-id="${g.id}">Scollega</button></div></div>`).join('')
      : row('', 'Nessun collegamento attivo', 'Finché non colleghi Claude, il sito non ha modo di aprire i tuoi dati.'))
    + row('proj', 'Claude può modificare le mie note', 'Nei Progetti Claude scrive nella sua area (istruzioni, contesto, decisioni, diario) e legge tutto. Se attivi questa opzione può anche cambiare la descrizione dei progetti e le tue note.', `<label class="switch"><input type="checkbox" id="clEditMine" class="needs-net" ${store.settings().claudeEditMine ? 'checked' : ''} aria-label="Claude può modificare le mie note"><span></span></label>`)
    + row('', 'Registro degli accessi', info.log.length ? `Ultima richiesta ${esc(fmtWhen(info.log[0].at))}. Il registro tiene strumento, ora ed esito: mai titoli o testi.` : 'Ancora nessuna richiesta di Claude.', info.log.length ? '<button class="btn ghost small" data-a="cl-log">Apri</button>' : '')
    + '<div class="srow"><div class="hint">Con un collegamento attivo il sito custodisce la chiave delle note chiusa con il token di Claude e la apre solo durante le sue richieste; chi controllasse il server in quel momento potrebbe leggere le sezioni consentite. I segreti restano sempre esclusi. Senza collegamenti, tutto torna leggibile solo da te.</div></div>';
}

export async function onAction(a, b, repaint) {
  if (a === 'cl-copy') { navigator.clipboard.writeText(info.url).then(() => toast('Indirizzo copiato.'), () => toast('Copia non riuscita: seleziona l\'indirizzo e copialo a mano.')); return true; }
  if (a === 'cl-off') {
    if (await confirmDialog('Scollegare Claude?', 'Claude non potrà più leggere né scrivere e il sito butta subito la chiave custodita. Potrai ricollegarlo quando vuoi.', { ok: 'Scollega', danger: true })) {
      await api('DELETE', `claude/grants/${b.dataset.id}`);
      info = await api('GET', 'claude');
      toast('Claude scollegato.');
      repaint();
    }
    return true;
  }
  if (a === 'cl-perms') { editPerms(Number(b.dataset.id), repaint); return true; }
  if (a === 'cl-log') { showLog(); return true; }
  return false;
}

function editPerms(id, repaint) {
  const g = info.grants.find(x => x.id === id);
  if (!g) return;
  const el = sheet(`<h3>Cosa può fare ${esc(g.name || 'Claude')}</h3>
    <form>${permRows(g.perms)}
    <p class="hint">Vale dalla prossima richiesta di Claude. Per dare più accesso serve la password delle note.</p>
    <div class="err"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Salva</button></div></form>`, { label: 'Permessi di Claude' });
  const f = $('form', el);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const perms = readPerms(el);
    if (!Object.values(perms).some(Boolean)) { $('.err', el).textContent = 'Lascia almeno una sezione, oppure scollega.'; return; }
    const more = Object.keys(perms).some(k => perms[k].length > (g.perms[k] || '').length);
    let auth;
    if (more) {
      const p = await askPassword('Conferma i nuovi permessi', 'Stai dando più accesso a Claude: inserisci la password delle note.');
      if (!p) return;
      auth = p.auth;
    }
    try {
      await api('POST', `claude/grants/${id}`, { perms, auth });
      info = await api('GET', 'claude');
      closeOverlay();
      toast('Permessi aggiornati.');
      repaint();
    } catch (err) { toast(err.message); }
  });
}

function showLog() {
  const name = t => (info.tools && info.tools[t]) || t;
  sheet(`<h3>Registro degli accessi di Claude</h3><p class="muted">Le ultime ${info.log.length} richieste. Il sito non registra titoli né testi.</p>
    <div style="max-height:55vh;overflow:auto">${info.log.map(l => `<div class="ver"><div class="grow"><b>${esc(name(l.tool))}</b> <span class="chip tag">${l.rw === 'w' ? 'scrive' : 'legge'}</span>${l.ok ? '' : ' <span class="chip late">non riuscita</span>'}<div class="path">${esc(fmtWhen(l.at))}${l.grant ? ' · ' + esc(l.grant) : ''}</div></div></div>`).join('')}</div>
    <div class="row-end"><button class="btn primary" data-close>Chiudi</button></div>`, { label: 'Registro degli accessi' });
}
