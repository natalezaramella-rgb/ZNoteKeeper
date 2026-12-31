// CRM per agenti: schermata unica con le sue sezioni (menu a sinistra su PC, barra in basso sul telefono).
import { ic } from './icons.js';
import { $, $$, esc, choose } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import { crmInfo, go } from './crm-core.js';
import * as cp from './crm-people.js';
import { renderImport } from './crm-import.js';
import { renderCatalog } from './crm-catalog.js';
import { renderToday, renderAgenda, renderOpps } from './crm-sales.js';
import { renderTrip } from './crm-trip.js';
import * as crmCal from './crm-cal.js';
import { renderGoals, renderTeam } from './crm-team.js';
import { isManager } from './crm-core.js';
import * as leads from './crm-leads.js';
export const cal = crmCal;

/**
 * Sezioni del CRM. kind 'split' = elenco + scheda; 'page' = pagina unica.
 * bar: posto nella barra in basso del telefono (le altre vanno in «Altro»).
 */
export const SUBS = [
  { id: 'oggi', label: 'Oggi', icon: 'home', kind: 'page', page: el => renderToday(el), bar: 1 },
  { id: 'agenda', label: 'Agenda', icon: 'cal', kind: 'page', page: el => renderAgenda(el), bar: 2 },
  { id: 'giro', label: 'Giro', icon: 'route', kind: 'page', page: el => renderTrip(el), bar: 3 },
  { id: 'aziende', label: 'Clienti', long: 'Aziende', icon: 'bld', kind: 'split', list: cp.renderCoList, detail: cp.renderCompany, dkind: 'company', bar: 4 },
  { id: 'contatti', label: 'Contatti', icon: 'person', kind: 'split', list: cp.renderCtList, detail: cp.renderContact, dkind: 'contact' },
  { id: 'lead', label: 'Lead', long: 'Lead e campagne', icon: 'search', kind: 'page', page: (el, id) => leads.renderLeads(el, id) },
  { id: 'scarti', label: 'Scarti', long: 'Scarti da confermare', icon: 'archive', kind: 'page', page: el => leads.renderDiscards(el), when: () => leads.whenDis(), count: () => leads.nDis() },
  { id: 'opp', label: 'Opportunità', icon: 'euro', kind: 'page', page: (el, id) => renderOpps(el, id) },
  { id: 'obiettivi', label: 'Obiettivi', icon: 'target', kind: 'page', page: el => renderGoals(el) },
  { id: 'squadra', label: 'Squadra', icon: 'org', kind: 'page', page: (el, id) => renderTeam(el, id), when: () => isManager() },
  { id: 'catalogo', label: 'Catalogo', icon: 'box', kind: 'page', page: (el, id) => renderCatalog(el, id) },
  { id: 'import', label: 'Importa', icon: 'upload', kind: 'page', page: el => renderImport(el) },
];
export const addSub = (s, before) => { const i = before ? SUBS.findIndex(x => x.id === before) : -1; if (i >= 0) SUBS.splice(i, 0, s); else SUBS.push(s); };
const visible = () => SUBS.filter(s => !s.when || s.when());
const cur = () => { const v = visible(); return v.find(s => s.id === app.R.cv) || v[0]; };

let shellEl = null;
export function enabled() { return !!crmInfo(); }

function shell(el) {
  if (el._crm) return;
  el._crm = true;
  el.innerHTML = `<div class="crm">
      <nav class="cnav" aria-label="Sezioni del CRM"><div class="cnavh">${ic('bld')}<b>CRM</b></div><div class="cnavl"></div></nav>
      <div class="cbody"><div class="clist screen-in"></div><div class="cdet screen-in"></div><div class="cpage screen-in"></div></div>
      <nav class="cbar" aria-label="CRM"></nav></div>`;
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-cv]');
    if (b) { e.preventDefault(); if (b.dataset.cv === 'more') return moreMenu(); go({ cv: b.dataset.cv, cid: null }); }
  });
}

async function moreMenu() {
  const bar = new Set(barSubs().map(s => s.id));
  const opts = visible().filter(s => !bar.has(s.id)).map(s => ({ label: s.long || s.label, icon: s.icon, value: 'cv:' + s.id }));
  const a = await choose('CRM', [...opts, { sep: true },
    { label: 'Attività', icon: 'tasks', value: 'v:tasks' }, { label: 'Diario', icon: 'book', value: 'v:notes' },
    { label: 'Progetti', icon: 'proj', value: 'v:projects' }, { label: 'Riunioni', icon: 'meet', value: 'v:meetings' },
    { label: 'Altre sezioni dell\'app', icon: 'more', value: 'v:more' }], { current: 'cv:' + cur().id });
  if (!a) return;
  if (a.startsWith('cv:')) return go({ cv: a.slice(3), cid: null });
  if (a === 'v:more') { app.go({ view: 'tasks', cid: null }); setTimeout(() => { const m = document.querySelector('#nav [data-nav=more]'); if (m) m.click(); }, 50); return; }
  app.go({ view: a.slice(2), cid: null });
}
const barSubs = () => visible().filter(s => s.bar).sort((a, b) => a.bar - b.bar).slice(0, 4);

/** Disegna il CRM nel pannello. Restituisce false se sul telefono la scheda aperta copre tutto (niente barra dell'app). */
export function render(el) {
  shellEl = el;
  shell(el);
  const s = cur();
  if (app.R.cv !== s.id) app.R.cv = s.id;
  const desk = app.desk;
  let id = app.R.cid;
  const it = id ? store.get(id) : null;
  if (id && s.kind === 'split' && (!it || !store.alive(it) || (s.dkind && it.kind !== s.dkind))) { id = null; app.R.cid = null; }
  $('.cnavl', el).innerHTML = visible().map(x => `<button data-cv="${x.id}" aria-current="${x.id === s.id}">${ic(x.icon)}<span>${esc(x.long || x.label)}</span>${x.count ? `<em>${x.count() || ''}</em>` : ''}</button>`).join('');
  const bs = barSubs();
  $('.cbar', el).innerHTML = bs.map(x => `<button data-cv="${x.id}" aria-current="${x.id === s.id}"><span class="pill">${ic(x.icon)}</span>${esc(x.label)}</button>`).join('')
    + `<button data-cv="more" aria-current="${!bs.some(x => x.id === s.id)}"><span class="pill">${ic('more')}</span>Altro</button>`;
  const list = $('.clist', el), det = $('.cdet', el);
  let page = $('.cpage', el);
  const root = $('.crm', el);
  root.classList.toggle('split', s.kind === 'split');
  root.classList.toggle('has-det', !!id);
  if (s.kind === 'split') {
    page.hidden = true; page._sub = null;
    list.hidden = !desk && !!id;
    det.hidden = !id;
    if (!list.hidden) s.list(list);
    if (id) {
      if (det._sub !== s.id + id) { det._sub = s.id + id; det._sig = null; }
      s.detail(det, id);
    } else if (desk) {
      det.hidden = false; det._sub = null; det._sig = null;
      det.innerHTML = `<div class="empty" style="margin:auto"><b>${esc(s.emptyT || 'Niente di aperto')}</b>${esc(s.emptyS || 'Scegli dall\'elenco o aggiungi con +.')}</div>`;
    }
  } else {
    list.hidden = det.hidden = true; list._kind = null;
    page.hidden = false;
    if (page._sub !== s.id) {
      // Ogni sezione lega i suoi eventi al pannello: cambiando sezione si parte da un pannello nuovo.
      if (page._flush) page._flush();
      const np = page.cloneNode(false); page.replaceWith(np); page = np;
      page._sub = s.id;
    }
    s.page(page, id);
  }
  return desk || !(id && s.kind === 'split') && !s.full;
}
export function flush() {
  if (!shellEl) return;
  for (const p of $$('.cdet,.cpage', shellEl)) if (p._flush) p._flush();
}
export function forget() { if (shellEl) { shellEl._crm = false; shellEl.innerHTML = ''; } shellEl = null; }
