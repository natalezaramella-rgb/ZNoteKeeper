// 3.41.0: progetti collegati ad Azure DevOps.
// d.devops = [{ id, name, url }]: i progetti DevOps collegati, li mette l'utente.
// d.dev = { md, v, at } e d.devHist = [versioni precedenti]: riassunto giornaliero, lo scrive solo Claude dal connettore.
// d.devW = { md, v, at, from, to } e d.devWHist: riassunto settimanale; from e to sono il lunedì e la domenica (AAAA-MM-GG).
// d.devTo = fin dove Claude aveva letto DevOps all'ultima scrittura: la lettura dopo riparte da lì.
// d.devErr = { t, at }: l'ultima lettura di DevOps non è riuscita; il connettore lo toglie alla prima lettura riuscita.
import { ic } from './icons.js';
import { $$, esc, sheet, toast, promptDialog, confirmDialog } from './ui.js';
import * as store from './store.js';
import { app } from './ctx.js';
import { hydrate } from './editor.js';
import { mdToHtml } from './md.js';
import { uuid } from './crypto.js';

const MAX = 20;
const when = iso => { const d = new Date(iso); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const dm = day => { const [, m, d] = String(day || '').split('-'); return `${+d}/${+m}`; };
const weekLab = x => `Settimana ${dm(x.from)} – ${dm(x.to)}`;
const linksOf = p => (Array.isArray(p.d.devops) ? p.d.devops : []);
const daily = p => [p.d.dev, ...(p.d.devHist || [])].filter(x => x && x.md);
const weekly = p => [p.d.devW, ...(p.d.devWHist || [])].filter(x => x && x.md);
const errHTML = p => (p.d.devErr ? `<div class="dverr" role="status">${ic('warn', 'sm')}<span>Lettura di DevOps non riuscita dal ${esc(when(p.d.devErr.at))}: ${esc(p.d.devErr.t)}</span></div>` : '');

/** Indirizzo di un progetto Azure DevOps → { org, name, url }, o null. Va bene anche la pagina di una scheda, di un repo o di una user story. */
export function parseDevops(v) {
  const t = String(v || '').trim();
  let u, seg;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : 'https://' + t);
    seg = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  let org = '';
  if (host === 'dev.azure.com') org = seg.shift() || '';
  else if (/^[a-z0-9-]+\.visualstudio\.com$/.test(host)) {
    org = host.split('.')[0];
    if (/^defaultcollection$/i.test(seg[0] || '')) seg.shift();
  }
  const name = seg[0] || '';
  if (!org || !name || name.startsWith('_')) return null; // «_settings», «_git»… sono pagine dell'organizzazione, non un progetto
  return { org, name, url: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(name)}` };
}

export const hasDevops = p => !!(linksOf(p).length || p.d.dev || p.d.devW || p.d.devErr);

// ---------- riquadro «Avanzamento DevOps» nel progetto ----------
let mode = 'day'; // riassunto mostrato nel progetto: giornaliero o settimanale

function boxHTML(p, ro) {
  const week = mode === 'week', s = (week ? weekly(p) : daily(p))[0], links = linksOf(p);
  const meta = s ? (week ? weekLab(s) : `v${s.v} · ${when(s.at)}`) : '';
  const tab = (k, l) => `<button type="button" class="chip ${mode === k ? 'on' : ''}" data-a="dv-mode" data-m="${k}" aria-pressed="${mode === k}">${l}</button>`;
  return `<h4>${ic('chart', 'sm')}Avanzamento DevOps <span class="cnt pstmeta">${esc(meta)}</span><button type="button" class="ib sm" data-a="dv-hist" aria-label="Storico dell'avanzamento DevOps" title="Storico dei riassunti">${ic('clock', 'sm')}</button></h4>
    <div class="dvlinks">${links.map(l => {
    const u = parseDevops(l.url);
    return `<span class="chip dvlink"><a ${u ? `href="${esc(u.url)}" target="_blank" rel="noopener noreferrer"` : ''} title="Apri in Azure DevOps">${ic('link', 'sm')}${esc(l.name || 'Progetto')}</a>${ro ? '' : `<button type="button" class="needs-net" data-a="dv-rm" data-id="${esc(l.id)}" aria-label="Scollega ${esc(l.name || 'progetto')}" title="Scollega">${ic('close')}</button>`}</span>`;
  }).join('')}
      ${ro || links.length >= MAX ? '' : `<button type="button" class="linkbtn needs-net" data-a="dv-add">${ic('plus', 'sm')}Collega un progetto DevOps</button>`}</div>
    ${errHTML(p)}
    <div class="dvper" role="group" aria-label="Riassunto">${tab('day', 'Giornaliero')}${tab('week', 'Settimanale')}</div>
    <div class="pstbox">${s ? `<div class="pnsnip dvmd md">${mdToHtml(s.md)}</div>` : `<span class="muted">Ancora nessun riassunto ${week ? 'settimanale' : 'giornaliero'}. Qui scrive solo Claude: il tuo «Ultimo stato progetto» non viene toccato.</span>`}</div>`;
}

/** Ridisegna il riquadro solo se è cambiato. */
export function updateDevops(box, p, ro) {
  if (!box) return;
  box.hidden = !hasDevops(p);
  const h = box.hidden ? '' : boxHTML(p, ro);
  if (box._h === h) return;
  box._h = h;
  box.innerHTML = h;
  $$('.dvmd', box).forEach(x => hydrate(x));
}

export async function addDevops(id) {
  if (!store.canWrite()) { toast('Offline: sola lettura.'); return; }
  const v = await promptDialog('Collega un progetto DevOps', {
    label: 'Indirizzo del progetto', placeholder: 'https://dev.azure.com/organizzazione/progetto', ok: 'Collega',
    extra: '<p class="muted dvhint">Copialo dal browser mentre sei nel progetto. Se il lavoro è diviso in più progetti DevOps, collegali uno alla volta.</p>',
    validate: x => {
      const r = parseDevops(x), p = store.get(id);
      if (!r) return 'Non è l\'indirizzo di un progetto Azure DevOps.';
      return p && linksOf(p).some(l => String(l.url).toLowerCase() === r.url.toLowerCase()) ? 'Questo progetto DevOps è già collegato.' : '';
    },
  });
  const r = v && parseDevops(v.value);
  if (!r || !store.canWrite()) return;
  store.update(id, d => { d.devops = [...(d.devops || []), { id: uuid().slice(0, 12), name: r.name, url: r.url }].slice(0, MAX); });
  toast(`«${r.name}» collegato`);
}

async function removeLink(id, lid) {
  const p = store.get(id), l = p && linksOf(p).find(x => x.id === lid);
  if (!l || !store.canWrite()) return;
  if (!await confirmDialog('Scollegare il progetto DevOps?', `«${esc(l.name)}» non comparirà più nei prossimi riassunti. Quelli già scritti restano nello storico; su DevOps non cambia nulla.`, { ok: 'Scollega' })) return;
  store.update(id, d => { d.devops = (d.devops || []).filter(x => x.id !== lid); if (!d.devops.length) delete d.devErr; });
}

function history(id) {
  const p = store.get(id);
  if (!p) return;
  const week = mode === 'week', all = week ? weekly(p) : daily(p);
  const el = sheet(`<h3>${ic('clock')} Storico dei riassunti ${week ? 'settimanali' : 'giornalieri'}</h3>
    ${all.length ? `<div class="psthist">${all.map((x, i) => `<details class="psth" ${i === 0 ? 'open' : ''}><summary><b>${week ? esc(weekLab(x)) : 'v' + esc(x.v || '?')}</b><span>${esc(x.at ? when(x.at) : '')}</span>${i === 0 ? '<span class="chip">attuale</span>' : ''}</summary>
      <div class="pnsnip md">${mdToHtml(x.md)}</div></details>`).join('')}</div>` : '<p class="muted">Ancora nessun riassunto.</p>'}
    <div class="row-end"><button class="btn ghost" data-close>Chiudi</button></div>`, { wide: true, label: 'Storico avanzamento DevOps' });
  $$('.pnsnip', el).forEach(x => hydrate(x));
}

/** Clic nel riquadro: true se era roba nostra. */
export function devopsClick(b, id) {
  const a = b.dataset.a;
  if (a === 'dv-add') addDevops(id);
  else if (a === 'dv-rm') removeLink(id, b.dataset.id);
  else if (a === 'dv-hist') history(id);
  else if (a === 'dv-mode') { mode = b.dataset.m; app.render(); } else return false;
  return true;
}

// ---------- sezione «Avanzamenti»: i riassunti di tutti i progetti in un elenco ----------
const PERIODS = [['last', 'Ultimo giorno'], ['7', '7 giorni'], ['30', '30 giorni'], ['week', 'Settimanale']];
const PKEY = 'znk-dvperiod';
let period = '';
function getPeriod() {
  if (!period) {
    try { period = localStorage.getItem(PKEY) || ''; } catch (e) { /* senza localStorage vale il predefinito */ }
    if (!PERIODS.some(([k]) => k === period)) period = 'last';
  }
  return period;
}
/** Riassunti del progetto da mostrare, dal più recente. wk = lunedì dell'ultima settimana riassunta in almeno un progetto. */
function reports(p, per, wk) {
  if (per === 'week') return weekly(p).filter(x => x.from === wk).slice(0, 1);
  if (per === 'last') return daily(p).slice(0, 1);
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - Number(per));
  return daily(p).filter(x => new Date(x.at) >= from);
}

function sectionHTML() {
  const per = getPeriod(), all = store.all('project').filter(p => p.d && hasDevops(p));
  const name = p => esc(p.d.title || 'Senza titolo');
  const last = p => String((p.d.dev || {}).at || '');
  const wk = all.map(p => (weekly(p)[0] || {}).from || '').sort().pop();
  const rows = all.map(p => ({ p, r: reports(p, per, wk) })).sort((a, b) => last(b.p).localeCompare(last(a.p)) || String(a.p.d.title || '').localeCompare(String(b.p.d.title || '')));
  const shown = rows.filter(x => x.r.length || x.p.d.devErr), quiet = rows.filter(x => !x.r.length && !x.p.d.devErr);
  if (!all.length) return '<p class="muted">Qui trovi in un solo elenco i riassunti di quello che è stato fatto su Azure DevOps, progetto per progetto. Per cominciare apri un progetto e scegli «Collega ad Azure DevOps…» dal menu ⋮.</p>';
  return `<div class="dvper" role="group" aria-label="Periodo">${PERIODS.map(([k, l]) => `<button type="button" class="chip ${k === per ? 'on' : ''}" data-per="${k}" aria-pressed="${k === per}">${l}</button>`).join('')}</div>
    ${shown.length ? '' : '<p class="muted">Ancora nessun riassunto da mostrare.</p>'}
    ${shown.map(({ p, r }) => `<section class="dvcard"><h2><button type="button" data-open="${esc(p.id)}" title="Apri il progetto">${name(p)}${ic('fwd', 'sm')}</button></h2>
      ${errHTML(p)}
      ${r.map(x => `<div class="dvwhen">${esc(per === 'week' ? weekLab(x) : when(x.at))}</div><div class="pnsnip dvmd md">${mdToHtml(x.md)}</div>`).join('')}</section>`).join('')}
    ${quiet.length ? `<p class="muted dvquiet">Senza novità${per === 'last' ? '' : ' nel periodo'}: ${quiet.map(({ p }) => `<button type="button" class="linkbtn" data-open="${esc(p.id)}">${name(p)}</button>`).join(', ')}</p>` : ''}`;
}

export function renderSection(pane) {
  const h = sectionHTML();
  if (!pane.firstChild) pane.innerHTML = '<div class="topbar"><div class="grow" style="padding-left:10px"><div class="apptitle">Avanzamenti</div></div></div><div class="scroll"><div class="dvsection"></div></div>';
  const box = pane.querySelector('.dvsection');
  if (box._h !== h) { box._h = h; box.innerHTML = h; $$('.dvmd', box).forEach(x => hydrate(x)); }
  pane.onclick = e => {
    const o = e.target.closest('[data-open]'), k = e.target.closest('[data-per]');
    if (o) { app.go({ view: 'projects', proj: o.dataset.open }); return; }
    if (!k) return;
    period = k.dataset.per;
    try { localStorage.setItem(PKEY, period); } catch (err) { /* vale per questa sessione */ }
    renderSection(pane);
  };
}
