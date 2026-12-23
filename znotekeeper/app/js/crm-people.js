// CRM › Aziende e Contatti: la rubrica unica, cifrata (people.js), con ruoli per azienda.
import { ic } from './icons.js';
import { $, $$, esc, sheet, closeOverlay, confirmDialog, toast } from './ui.js';
import { app } from './ctx.js';
import * as store from './store.js';
import * as people from './people.js';
import { personMeetings, renamePerson, colorOf, ini, meetLabel } from './meet.js';
import { ro, go, fieldHTML, bindFields, needsDraw, sigOf, keepFocus, hay, norm, mapsUrl, telUrl, webUrl, addrOf, tagsInput, parseTags, coSections, ctSections, coBadges } from './crm-core.js';

const CO_FIELDS = [
  ['rel', 'Tipo', 'select', people.RELS],
  ['code', 'Codice cliente'], ['piva', 'P. IVA / C.F.'], ['sector', 'Settore', 'text', 'cSectors'],
  ['cat', 'Categoria', 'select', [['', '—'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['P', 'Potenziale']]],
  ['phone', 'Telefono', 'tel'], ['email', 'Email', 'email'], ['web', 'Sito web'],
  ['addr', 'Indirizzo'], ['cap', 'CAP'], ['city', 'Città'], ['prov', 'Provincia'],
  ['freq', 'Visita ogni (giorni)', 'number'],
];
const CT_FIELDS = [['email', 'Email', 'email'], ['phone', 'Telefono', 'tel'], ['mobile', 'Cellulare', 'tel']];
const Q = { co: '', ct: '', cat: '', rel: '' };

const coHay = c => hay(c.d.name, c.d.code, c.d.piva, c.d.city, c.d.prov, c.d.sector, c.d.email, c.d.phone, (c.d.tags || []).map(t => '#' + t), people.peopleOf(c.id).map(p => p.ct.d.name));
const ctHay = c => hay(c.d.name, c.d.email, c.d.phone, c.d.mobile, (c.d.tags || []).map(t => '#' + t), people.linksOf(c).map(l => [people.coName(l.co), l.role]));
const match = (h, q) => norm(q).split(/\s+/).filter(Boolean).every(t => h.includes(t));

// ---------- elenchi ----------
function listShell(el, kind) {
  if (el._kind === kind) return;
  el._kind = kind;
  const co = kind === 'co';
  el.innerHTML = `<div class="ctop">
      <label class="tfind">${ic('search', 'sm')}<input type="search" data-q placeholder="${co ? 'Cerca azienda, città, P. IVA, #tag' : 'Cerca nome, email, azienda, #tag'}" autocomplete="off"></label>
      <button class="ib needs-net" data-a="new" aria-label="${co ? 'Nuova azienda' : 'Nuovo contatto'}" title="${co ? 'Nuova azienda' : 'Nuovo contatto'}">${ic('plus')}</button></div>
    ${co ? '<div class="cchips" data-rels></div><div class="cchips" data-cats></div>' : ''}
    <div class="ccount muted"></div><button class="cdupb needs-net" data-a="dups" hidden></button><div class="scroll clistb"></div>`;
  const inp = $('[data-q]', el);
  inp.value = Q[kind];
  inp.addEventListener('input', () => { Q[kind] = inp.value; draw(el); });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-a],[data-open],[data-cat],[data-rel]');
    if (!b) return;
    if (b.dataset.open) return go({ cid: b.dataset.open });
    if (b.dataset.rel !== undefined) { Q.rel = Q.rel === b.dataset.rel ? '' : b.dataset.rel; return draw(el); }
    if (b.dataset.cat !== undefined) { Q.cat = Q.cat === b.dataset.cat ? '' : b.dataset.cat; return draw(el); }
    if (b.dataset.a === 'new') newRecord(kind);
    if (b.dataset.a === 'dups') dupsSheet(kind);
  });
}
function draw(el) { if (el._kind === 'co') renderCoList(el, true); else renderCtList(el, true); }

export function renderCoList(el, force) {
  listShell(el, 'co');
  const all = people.companies();
  const vis = all.filter(c => (!Q.rel || people.relOf(c) === Q.rel) && (!Q.cat || (c.d.cat || '') === Q.cat) && (!Q.co || match(coHay(c), Q.co)));
  const cats = [...new Set(all.map(c => c.d.cat).filter(Boolean))].sort();
  const relN = Object.fromEntries(people.RELS.map(([k]) => [k, all.filter(c => people.relOf(c) === k).length]));
  const sig = JSON.stringify([vis.map(c => c.id + c.updated_at), cats, Q, app.R.cid, store.all('contact').length, coBadges.map(b => b.sig && b.sig()), ro()]);
  if (!force && el._ls === sig) return; el._ls = sig;
  dupButton(el, people.dupCompanies(), 'aziende');
  // Tipo di azienda: clienti, prospect, fornitori, partner e «Rubrica» (quelle nate da Riunioni, Attività e Progetti).
  $('[data-rels]', el).innerHTML = people.RELS.filter(([k]) => relN[k] || Q.rel === k).length > 1 || Q.rel ? people.RELS.filter(([k]) => relN[k] || Q.rel === k).map(([k, l]) => `<button class="chip ${Q.rel === k ? 'on' : ''}" data-rel="${k}">${esc(k === 'alt' ? 'Rubrica' : l)} <span class="muted">${relN[k]}</span></button>`).join('') : '';
  $('[data-cats]', el).innerHTML = cats.length > 1 ? cats.map(k => `<button class="chip ${Q.cat === k ? 'on' : ''}" data-cat="${esc(k)}">${k === 'P' ? 'Potenziali' : 'Cat. ' + esc(k)}</button>`).join('') : '';
  $('.ccount', el).textContent = all.length ? (vis.length === all.length ? `${all.length} aziende` : `${vis.length} di ${all.length} aziende`) : '';
  const b = $('.clistb', el);
  b.innerHTML = !all.length ? `<div class="empty"><b>Nessuna azienda</b>Aggiungi i tuoi clienti con + oppure importali da Excel.</div>`
    : !vis.length ? '<div class="empty"><b>Nessuna azienda trovata</b>Prova un\'altra parola.</div>'
      : vis.map(c => {
        const n = people.peopleOf(c.id).length;
        const badges = coBadges.map(f => f.html(c)).join('');
        return `<button class="crow ${app.R.cid === c.id ? 'on' : ''}" data-open="${c.id}"><span class="cav sq" style="background:${colorOf(c.d.name || '?')}">${esc(ini(c.d.name || '?'))}</span>
          <span class="cmid"><b>${esc(c.d.name || 'Senza nome')}</b><small>${esc([c.d.city && c.d.city + (c.d.prov ? ` (${c.d.prov})` : ''), c.d.sector, n ? `${n} ${n === 1 ? 'persona' : 'persone'}` : ''].filter(Boolean).join(' · ') || '—')}</small></span>
          ${people.relOf(c) !== 'cli' ? `<span class="ccat crel" title="${esc(people.relLabel(people.relOf(c)))}">${esc(people.relOf(c) === 'alt' ? 'Rubrica' : people.relLabel(people.relOf(c)))}</span>` : ''}${c.d.cat ? `<span class="ccat">${esc(c.d.cat)}</span>` : ''}${badges}</button>`;
      }).join('');
}

export function renderCtList(el, force) {
  listShell(el, 'ct');
  const all = people.contacts();
  const vis = all.filter(c => !Q.ct || match(ctHay(c), Q.ct));
  const sig = JSON.stringify([vis.map(c => c.id + c.updated_at), Q.ct, app.R.cid, store.all('company').length, ['meeting', 'task', 'pact', 'project'].map(k => store.all(k).reduce((m, x) => (x.updated_at > m ? x.updated_at : m), '')), ro()]);
  if (!force && el._ls === sig) return; el._ls = sig;
  dupButton(el, people.dupPeople(), 'persone');
  $('.ccount', el).textContent = all.length ? (vis.length === all.length ? `${all.length} contatti` : `${vis.length} di ${all.length} contatti`) : '';
  $('.clistb', el).innerHTML = !all.length ? `<div class="empty"><b>Nessun contatto</b>Le persone delle Riunioni compaiono qui. Aggiungine altre con +.</div>`
    : !vis.length ? '<div class="empty"><b>Nessun contatto trovato</b>Prova un\'altra parola.</div>'
      : vis.map(c => `<button class="crow ${app.R.cid === c.id ? 'on' : ''}" data-open="${c.id}"><span class="cav" style="background:${colorOf(c.d.name || '?')}">${esc(ini(c.d.name || '?'))}</span>
        <span class="cmid"><b>${esc(c.d.name || 'Senza nome')}</b><small>${esc(people.linksOf(c).map(l => people.coName(l.co) + (l.role ? ' · ' + l.role : '')).join(' — ') || c.d.email || '—')}</small></span></button>`).join('');
}

/** 3.25.0: «N possibili doppioni» sopra l'elenco, se ce ne sono. */
function dupButton(el, groups, what) {
  const b = $('.cdupb', el); if (!b) return;
  b.hidden = !groups.length || ro();
  b.innerHTML = groups.length ? `${ic('users', 'sm')}<span>${groups.length === 1 ? '1 possibile doppione' : groups.length + ' possibili doppioni'} tra le ${what}</span><b>Controlla e unisci</b>` : '';
}

async function newRecord(kind) {
  if (ro()) return;
  const co = kind === 'co';
  const h = `<h3>${co ? 'Nuova azienda' : 'Nuovo contatto'}</h3>
    <label class="flab" for="cnN">${co ? 'Ragione sociale' : 'Nome e cognome'}</label><input class="field-in" id="cnN" autocomplete="off">
    ${co ? '' : `<label class="flab" for="cnA">Azienda</label><input class="field-in" id="cnA" list="cnAz" placeholder="facoltativa"><datalist id="cnAz">${people.companies().map(c => `<option value="${esc(c.d.name)}">`).join('')}</datalist>
      <label class="flab" for="cnR">Ruolo in azienda</label><input class="field-in" id="cnR" placeholder="facoltativo, es. Responsabile acquisti">`}
    <p class="cdup muted" hidden></p>
    <div class="row-btns"><button class="btn ghost" data-x>Annulla</button><button class="btn primary" data-ok>Crea</button></div>`;
  const s = sheet(h, { label: co ? 'Nuova azienda' : 'Nuovo contatto' });
  const N = $('#cnN', s);
  N.focus();
  N.addEventListener('input', () => {
    const f = co ? people.findCompany(N.value) : people.findContact(N.value);
    const p = $('.cdup', s); p.hidden = !f; p.textContent = f ? 'Esiste già: creandola apri quella esistente.' : '';
  });
  $('[data-x]', s).onclick = closeOverlay;
  const ok = () => {
    const name = N.value.trim(); if (!name) { N.focus(); return; }
    let id;
    if (co) id = people.ensureCompany(name, Q.rel || 'cli');
    else {
      const ex = people.findContact(name);
      const az = $('#cnA', s).value.trim(), role = $('#cnR', s).value.trim();
      const cid = az ? people.ensureCompany(az, 'cli') : null;
      if (ex) { id = ex.id; if (cid && !people.linksOf(ex).some(l => l.co === cid)) store.update(id, d => { d.links = [...(d.links || []), { co: cid, role }]; }); }
      else id = people.newContact({ name, links: cid ? [{ co: cid, role }] : [] });
    }
    closeOverlay();
    go({ cv: co ? 'aziende' : 'contatti', cid: id });
  };
  $('[data-ok]', s).onclick = ok;
  N.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
}

// ---------- schede ----------
const extraSig = (secs, it) => secs.map(s => s.sig ? s.sig(it) : '').join('|');
function backBar(title, kind) {
  return `<div class="topbar cdtop"><button class="ib" data-a="back" data-only="phone" aria-label="Indietro">${ic('back')}</button>
    <div class="grow"><div class="crumb">${kind}</div></div>
    <button class="ib needs-net" data-a="menu" aria-label="Altre azioni">${ic('more')}</button>
    <button class="ib" data-a="close" data-only="desk" aria-label="Chiudi" title="Chiudi (Esc)">${ic('close')}</button></div>`;
}

export function renderCompany(el, id) {
  const c = store.get(id);
  if (!el._bound) bindDetail(el);
  el._id = id;
  const ppl = people.peopleOf(id);
  const sig = sigOf(c) + JSON.stringify(ppl.map(p => [p.ct.id, p.ct.d.name, p.ct.d.email, p.ct.d.phone, p.ct.d.mobile, p.role])) + extraSig(coSections, c) + ro();
  if (!needsDraw(el, sig)) { coSections.forEach(s => s.live && s.live($(`[data-sec="${s.id}"]`, el), c)); return; }
  const d = c.d;
  keepFocus(el, () => {
    const addr = addrOf(d);
    el.innerHTML = backBar(d.name, 'Azienda') + `<div class="scroll cdscroll"><div class="cdwrap">
      <div class="chead"><span class="cav sq big" style="background:${colorOf(d.name || '?')}">${esc(ini(d.name || '?'))}</span>
        <div class="grow"><input class="ctitle" data-f="name" value="${esc(d.name || '')}" placeholder="Ragione sociale" aria-label="Ragione sociale"${ro() ? ' disabled' : ''}>
        <div class="cquick">${d.phone ? `<a class="chip list" href="${esc(telUrl(d.phone))}">${ic('call', 'sm')}${esc(d.phone)}</a>` : ''}${d.email ? `<a class="chip list" href="mailto:${esc(d.email)}">${ic('mail', 'sm')}${esc(d.email)}</a>` : ''}${d.web ? `<a class="chip list" href="${esc(webUrl(d.web))}" target="_blank" rel="noopener">${ic('link', 'sm')}Sito</a>` : ''}${addr ? `<a class="chip list" href="${esc(mapsUrl(addr))}" target="_blank" rel="noopener">${ic('pin', 'sm')}Mappa</a>` : ''}</div></div></div>
      ${coSections.filter(s => s.top).map(s => `<section class="csec" data-sec="${s.id}"></section>`).join('')}
      <section class="csec"><h4>Persone <span class="muted">${ppl.length || ''}</span><button class="linkbtn needs-net" data-a="addperson">${ic('plus', 'sm')}Collega persona</button></h4>
        ${ppl.length ? `<div class="cppl">${ppl.map(p => `<div class="cpr"><button class="cav" style="background:${colorOf(p.ct.d.name)}" data-open-ct="${p.ct.id}" aria-label="Apri ${esc(p.ct.d.name)}">${esc(ini(p.ct.d.name))}</button>
          <div class="cmid"><button class="cname" data-open-ct="${p.ct.id}">${esc(p.ct.d.name)}</button>
          <input class="crole" data-role="${p.ct.id}" value="${esc(p.role)}" placeholder="Ruolo" aria-label="Ruolo di ${esc(p.ct.d.name)}"${ro() ? ' disabled' : ''}>
          <small>${[p.ct.d.email && `<a href="mailto:${esc(p.ct.d.email)}">${esc(p.ct.d.email)}</a>`, (p.ct.d.mobile || p.ct.d.phone) && `<a href="${esc(telUrl(p.ct.d.mobile || p.ct.d.phone))}">${esc(p.ct.d.mobile || p.ct.d.phone)}</a>`].filter(Boolean).join(' · ')}</small></div>
          <button class="ib needs-net" data-unlink="${p.ct.id}" aria-label="Scollega ${esc(p.ct.d.name)}" title="Scollega da questa azienda">${ic('close')}</button></div>`).join('')}</div>`
        : '<p class="muted">Nessuna persona collegata.</p>'}</section>
      ${coSections.filter(s => !s.top).map(s => `<section class="csec" data-sec="${s.id}"></section>`).join('')}
      <section class="csec"><h4>Dati</h4><div class="cgrid">${CO_FIELDS.map(f => fieldHTML(d, f)).join('')}
        <label class="cfield wide"><span>Tag</span>${tagsInput(d.tags)}</label>
        ${fieldHTML(d, ['notes', 'Note', 'textarea'])}</div>
        <datalist id="cSectors">${[...new Set(people.companies().map(x => x.d.sector).filter(Boolean))].map(s => `<option value="${esc(s)}">`).join('')}</datalist></section>
    </div></div>`;
  });
  coSections.forEach(s => s.render($(`[data-sec="${s.id}"]`, el), c));
}

export function renderContact(el, id) {
  const c = store.get(id);
  if (!el._bound) bindDetail(el);
  el._id = id;
  const links = people.linksOf(c);
  const meets = personMeetings(c.d.name);
  // 3.17.0: attività e azioni dei progetti assegnate a questa persona.
  const asg = [...store.all('task'), ...store.all('pact')].filter(t => t.d && (t.d.resp || []).includes(c.d.name) && !(t.kind === 'task' ? t.completed : t.d.st === 'done'));
  const sig = sigOf(c) + JSON.stringify(links.map(l => [l.co, people.coName(l.co)])) + meets.map(m => m.id + m.updated_at).join() + asg.map(t => t.id + t.updated_at).join() + extraSig(ctSections, c) + ro();
  if (!needsDraw(el, sig)) return;
  const d = c.d;
  keepFocus(el, () => {
    el.innerHTML = backBar(d.name, 'Contatto') + `<div class="scroll cdscroll"><div class="cdwrap">
      <div class="chead"><span class="cav big" style="background:${colorOf(d.name || '?')}">${esc(ini(d.name || '?'))}</span>
        <div class="grow"><input class="ctitle" data-f="name" value="${esc(d.name || '')}" placeholder="Nome e cognome" aria-label="Nome e cognome"${ro() ? ' disabled' : ''}>
        <div class="cquick">${d.mobile ? `<a class="chip list" href="${esc(telUrl(d.mobile))}">${ic('phone', 'sm')}${esc(d.mobile)}</a>` : ''}${d.phone ? `<a class="chip list" href="${esc(telUrl(d.phone))}">${ic('call', 'sm')}${esc(d.phone)}</a>` : ''}${d.email ? `<a class="chip list" href="mailto:${esc(d.email)}">${ic('mail', 'sm')}${esc(d.email)}</a>` : ''}</div></div></div>
      <section class="csec"><h4>Aziende <span class="muted">${links.length || ''}</span><button class="linkbtn needs-net" data-a="addco">${ic('plus', 'sm')}Collega azienda</button></h4>
        ${links.length ? `<div class="cppl">${links.map((l, i) => `<div class="cpr"><button class="cav sq" style="background:${colorOf(people.coName(l.co))}" data-open-co="${l.co}">${esc(ini(people.coName(l.co)))}</button>
          <div class="cmid"><button class="cname" data-open-co="${l.co}">${esc(people.coName(l.co))}</button>
          <input class="crole" data-lrole="${i}" value="${esc(l.role || '')}" placeholder="Ruolo" aria-label="Ruolo"${ro() ? ' disabled' : ''}></div>
          ${i ? `<button class="ib needs-net" data-first="${l.co}" title="Mettila per prima: è l'azienda mostrata nelle Riunioni" aria-label="Metti per prima">${ic('up')}</button>` : ''}
          <button class="ib needs-net" data-unco="${l.co}" aria-label="Scollega" title="Scollega">${ic('close')}</button></div>`).join('')}</div>`
        : '<p class="muted">Nessuna azienda collegata.</p>'}</section>
      ${ctSections.map(s => `<section class="csec" data-sec="${s.id}"></section>`).join('')}
      <section class="csec"><h4>Dati</h4><div class="cgrid">${CT_FIELDS.map(f => fieldHTML(d, f)).join('')}
        <label class="cfield wide"><span>Tag</span>${tagsInput(d.tags)}</label>
        ${fieldHTML(d, ['notes', 'Note', 'textarea'])}</div></section>
      <section class="csec"><h4>Riunioni <span class="muted">${meets.length || ''}</span></h4>
        ${meets.length ? `<div class="clinks">${meets.slice(0, 30).map(m => `<button class="crow" data-meet="${m.id}">${ic('meet', 'sm')}<span class="cmid"><b>${esc(meetLabel(m))}</b></span></button>`).join('')}</div>` : '<p class="muted">Nessuna riunione con questa persona.</p>'}</section>
      <section class="csec"><h4>Attività assegnate <span class="muted">${asg.length || ''}</span></h4>
        ${asg.length ? `<div class="clinks">${asg.slice(0, 30).map(t => `<button class="crow" ${t.kind === 'task' ? `data-task="${t.id}"` : `data-pact="${t.parent_id}"`}>${ic(t.kind === 'task' ? 'tasks' : 'proj', 'sm')}<span class="cmid"><b>${esc(t.kind === 'task' ? t.d.title || 'Senza titolo' : t.d.t || 'Azione')}</b>${t.kind === 'pact' && store.get(t.parent_id) ? `<small>${esc(store.get(t.parent_id).d.title || 'Progetto')}</small>` : ''}</span></button>`).join('')}</div>` : '<p class="muted">Nessuna attività da fare assegnata a questa persona.</p>'}</section>
    </div></div>`;
  });
  ctSections.forEach(s => s.render($(`[data-sec="${s.id}"]`, el), c));
}

function bindDetail(el) {
  el._bound = true;
  const flushF = bindFields(el, () => el._id, {
    after: (d, f) => {
      if (f === 'name') d.name = String(d.name || '').trim();
    },
  });
  el._flush = flushF;
  // Rinominare un contatto aggiorna anche le riunioni (dove le persone sono per nome).
  let oldName = null;
  el.addEventListener('focusin', e => { if (e.target.matches('.ctitle')) oldName = (store.get(el._id) || {}).d?.name; });
  el.addEventListener('change', e => {
    const it = store.get(el._id); if (!it || ro()) return;
    if (e.target.matches('.ctitle') && it.kind === 'contact' && oldName && oldName !== e.target.value.trim()) {
      const n = e.target.value.trim();
      const dup = people.findContact(n);
      if (dup && dup.id !== it.id) { toast('Esiste già un contatto con questo nome.'); e.target.value = oldName; store.update(it.id, d => { d.name = oldName; }); return; }
      renamePerson(oldName, n); oldName = n;
    }
    if (e.target.matches('[data-tags]')) { store.update(it.id, d => { d.tags = parseTags(e.target.value); }); }
    if (e.target.dataset.role) { const ct = e.target.dataset.role, v = e.target.value.trim(); store.update(ct, d => { (d.links || []).forEach(l => { if (l.co === it.id) l.role = v; }); }); }
    if (e.target.dataset.lrole !== undefined) { const i = +e.target.dataset.lrole, v = e.target.value.trim(); const live = people.linksOf(it); const co = live[i] && live[i].co; store.update(it.id, d => { (d.links || []).forEach(l => { if (l.co === co) l.role = v; }); }); }
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button,a'); if (!b) return;
    const it = store.get(el._id); if (!it) return;
    if (b.dataset.openCt) return go({ cv: 'contatti', cid: b.dataset.openCt });
    if (b.dataset.openCo) return go({ cv: 'aziende', cid: b.dataset.openCo });
    if (b.dataset.meet) return app.go({ view: 'meetings', meet: b.dataset.meet });
    if (b.dataset.task) { const t = store.get(b.dataset.task); return app.go({ view: 'tasks', list: t && t.parent_id, task: b.dataset.task }); }
    if (b.dataset.pact) return app.go({ view: 'projects', proj: b.dataset.pact });
    if (ro() && b.classList.contains('needs-net')) return;
    if (b.dataset.unlink) { store.update(b.dataset.unlink, d => { d.links = (d.links || []).filter(l => l.co !== it.id); }); return; }
    if (b.dataset.unco) { store.update(it.id, d => { d.links = (d.links || []).filter(l => l.co !== b.dataset.unco); }); return; }
    if (b.dataset.first) { store.update(it.id, d => { const L = d.links || []; const i = L.findIndex(l => l.co === b.dataset.first); if (i > 0) L.unshift(...L.splice(i, 1)); d.links = L; }); return; }
    const a = b.dataset.a;
    if (a === 'back' || a === 'close') { el._flush && el._flush(); return go({ cid: null }); }
    if (a === 'addperson') return linkSheet(it, 'ct');
    if (a === 'addco') return linkSheet(it, 'co');
    if (a === 'menu') return menu(it);
  });
}

function linkSheet(it, want) {
  const ct = want === 'ct';
  const opts = ct ? people.contacts().filter(c => !people.linksOf(c).some(l => l.co === it.id)).map(c => c.d.name) : people.companies().filter(c => !people.linksOf(it).some(l => l.co === c.id)).map(c => c.d.name);
  const s = sheet(`<h3>${ct ? 'Collega una persona' : 'Collega un\'azienda'}</h3>
    <label class="flab" for="lkN">${ct ? 'Persona' : 'Azienda'}</label><input class="field-in" id="lkN" list="lkL" autocomplete="off" placeholder="${ct ? 'Nome di un contatto, o uno nuovo' : 'Nome di un\'azienda, o una nuova'}">
    <datalist id="lkL">${opts.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <label class="flab" for="lkR">Ruolo</label><input class="field-in" id="lkR" placeholder="facoltativo">
    <p class="muted lkhint"></p>
    <div class="row-btns"><button class="btn ghost" data-x>Annulla</button><button class="btn primary" data-ok>Collega</button></div>`, { label: 'Collega' });
  const N = $('#lkN', s), hint = $('.lkhint', s);
  N.focus();
  N.addEventListener('input', () => { const v = N.value.trim(); hint.textContent = v && !(ct ? people.findContact(v) : people.findCompany(v)) ? (ct ? 'Nuovo contatto: verrà creato.' : 'Nuova azienda: verrà creata.') : ''; });
  $('[data-x]', s).onclick = closeOverlay;
  const ok = () => {
    const v = N.value.trim(), role = $('#lkR', s).value.trim();
    if (!v) { N.focus(); return; }
    if (ct) {
      const ex = people.findContact(v);
      if (ex) store.update(ex.id, d => { d.links = [...(d.links || []).filter(l => l.co !== it.id), { co: it.id, role }]; });
      else people.newContact({ name: v, links: [{ co: it.id, role }] });
    } else {
      const co = people.ensureCompany(v, 'cli');
      store.update(it.id, d => { d.links = [...(d.links || []).filter(l => l.co !== co), { co, role }]; });
    }
    closeOverlay();
  };
  $('[data-ok]', s).onclick = ok;
  s.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) ok(); });
}

async function menu(it) {
  const { choose } = await import('./ui.js');
  const co = it.kind === 'company';
  const a = await choose(it.d.name || '', [
    ...(co ? [] : [{ label: 'Nuova riunione con questa persona', icon: 'meet', value: 'meet' }]),
    { label: co ? 'Unisci con un\'altra azienda…' : 'Unisci con un altro contatto…', icon: 'users', value: 'merge' },
    { label: co ? 'Elimina azienda' : 'Elimina contatto', icon: 'trash', value: 'del', danger: true },
  ]);
  if (a === 'merge') return mergeSheet(it);
  if (a === 'meet') {
    const { newMeeting } = await import('./meet.js');
    newMeeting({ people: [{ n: 'Io' }, { n: it.d.name }] });
    return;
  }
  if (a === 'del') {
    const n = co ? people.peopleOf(it.id).length : 0;
    if (!await confirmDialog(co ? 'Eliminare l\'azienda?' : 'Eliminare il contatto?', co ? `«${it.d.name}» va nel cestino.${n ? ` Le ${n} persone collegate restano in rubrica.` : ''}` : `«${it.d.name}» va nel cestino. Nelle riunioni passate il nome resta.`, { ok: 'Elimina', danger: true })) return;
    await store.trash(it.id);
    go({ cid: null });
    toast('Eliminato.', 'Annulla', () => store.restore(it.id));
  }
}

// ---------- unione di doppioni (3.25.0) ----------
const UL = it => people.usageText(it.kind === 'company' ? people.usageCoOf(it.id) : people.usageOf(it.d.name, it.id)) || 'non usato altrove';
const sub = x => x.ct ? [people.firstCo(x.ct), x.ct.d.email].filter(Boolean).join(' · ') : x.co ? [people.relLabel(people.relOf(x.co)), x.co.d.city, x.co.d.piva].filter(Boolean).join(' · ') : 'solo nome, non in rubrica';
const useOf = x => x.ct ? people.usageText(people.usageOf(x.name, x.ct.id)) : x.co ? people.usageText(people.usageCoOf(x.co.id)) : people.usageText(people.usageOf(x.name));
/** Il migliore da tenere: un record (non un nome sciolto), con più dati e più usato. */
function bestOf(g) {
  const score = x => (x.ct || x.co ? 1000 : 0) + Object.values((x.ct || x.co || { d: {} }).d).filter(v => !(v == null || v === '' || (Array.isArray(v) && !v.length))).length * 10
    + Object.values(x.co ? people.usageCoOf(x.co.id) : people.usageOf(x.name, x.ct && x.ct.id)).reduce((a, b) => a + b, 0) + ((x.name.match(/\p{Lu}/gu) || []).length ? 1 : 0);
  return [...g].sort((a, b) => score(b) - score(a))[0];
}

/**
 * Unisce un gruppo: keepX = voce scelta (il suo nome resta). Il record tenuto è keepX se è un record,
 * altrimenti il primo record del gruppo (con il nome di keepX). Restituisce l'id tenuto, o ''.
 */
async function mergeGroup(g, keepX) {
  const isCo = !!g[0].co;
  const rec = keepX.ct || keepX.co || (g.find(x => x.ct || x.co) || {}).ct;
  const name = keepX.name;
  if (isCo) {
    for (const x of g) if (x.co.id !== rec.id) await people.mergeCompany(rec.id, x.co.id, { name });
    return rec.id;
  }
  if (!rec) { people.rewriteNames(new Map(g.filter(x => x.name !== name).map(x => [x.name, name]))); people.canonRefs(); return ''; }
  for (const x of g) if (x.ct ? x.ct.id !== rec.id : true) await people.mergeContact(rec.id, x.ct ? { dropId: x.ct.id, name } : { dropName: x.name, name });
  people.canonRefs();
  return rec.id;
}

function groupHTML(g, gi) {
  const best = bestOf(g);
  return `<div class="mgrp" data-g="${gi}">${g.map((x, i) => `<label class="mgrow"><input type="radio" name="mg${gi}" value="${i}"${x === best ? ' checked' : ''}>
      <span class="cav${x.co ? ' sq' : ''}" style="background:${colorOf(x.name)}">${esc(ini(x.name))}</span>
      <span class="cmid"><b>${esc(x.name)}</b><small>${esc(sub(x))}</small><small class="muted">${esc(useOf(x) || 'non usato altrove')}</small></span></label>`).join('')}
    <div class="row-end"><span class="muted grow">Il nome scelto resta; il resto passa a lui.</span><button class="btn primary needs-net" data-merge="${gi}">Unisci</button></div></div>`;
}

/** Elenco dei possibili doppioni, ognuno con «Unisci». */
function dupsSheet(kind) {
  if (ro()) return;
  const co = kind === 'co';
  const draw = () => {
    const groups = co ? people.dupCompanies() : people.dupPeople();
    s._groups = groups;
    $('.mgbody', s).innerHTML = groups.length ? groups.map(groupHTML).join('') : `<p class="muted">Nessun doppione: ${co ? 'ogni azienda' : 'ogni persona'} compare una volta sola.</p>`;
  };
  const s = sheet(`<h3>${co ? 'Aziende doppie' : 'Persone doppie'}</h3>
    <p class="muted">${co ? 'Aziende con lo stesso nome (a parte S.r.l., S.p.A., maiuscole e punteggiatura) o la stessa P. IVA.' : 'Persone con lo stesso nome (anche a parole invertite, maiuscole o accenti diversi) o la stessa email, comprese quelle scritte solo nelle riunioni e nelle attività.'}
    Unendo, ${co ? 'persone, appuntamenti, opportunità e attività' : 'riunioni, attività, azioni dei progetti, appuntamenti e opportunità'} passano a quella che tieni, i dati mancanti si completano e l'altra va nel Cestino.</p>
    <div class="mgbody"></div>
    <div class="row-btns"><button class="btn ghost" data-x>Chiudi</button></div>`, { label: co ? 'Aziende doppie' : 'Persone doppie', wide: true });
  draw();
  $('[data-x]', s).onclick = closeOverlay;
  s.addEventListener('change', e => {
    const gr = e.target.closest('.mgrp'); const b = gr && $('[data-merge]', gr); if (!b) return;
    delete b.dataset.armed; b.textContent = 'Unisci';
    const w = $('.row-end .grow', gr); w.textContent = 'Il nome scelto resta; il resto passa a lui.'; w.classList.remove('mgwarn');
  });
  s.addEventListener('click', async e => {
    const b = e.target.closest('[data-merge]'); if (!b) return;
    const gi = +b.dataset.merge, g = s._groups[gi];
    const pick = $(`input[name="mg${gi}"]:checked`, s);
    const keep = g[pick ? +pick.value : 0];
    const others = g.filter(x => x !== keep).map(x => '«' + x.name + '»').join(', ');
    // conferma nella riga stessa (il foglio di conferma chiuderebbe questo)
    if (b.dataset.armed !== String(keep.name)) {
      b.dataset.armed = keep.name; b.textContent = 'Sì, unisci';
      const w = b.closest('.row-end').querySelector('.grow');
      w.textContent = `${others} ${g.length > 2 ? 'diventano' : 'diventa'} «${keep.name}» ovunque.${g.some(x => x !== keep && (x.ct || x.co)) ? ' Il doppione va nel Cestino.' : ''} Confermi?`;
      w.classList.add('mgwarn');
      return;
    }
    b.disabled = true;
    try { await mergeGroup(g, keep); toast(`Unito in «${keep.name}».`); } catch (err) { toast(err.message || 'Unione non riuscita.'); }
    draw();
  });
}

/** Dal menu della scheda: unisce questo contatto (o azienda) con un altro scelto per nome. */
function mergeSheet(it) {
  if (ro()) return;
  const co = it.kind === 'company';
  const others = co ? people.companies().filter(c => c.id !== it.id && c.d.name).map(c => ({ co: c, name: c.d.name }))
    : [...people.contacts().filter(c => c.id !== it.id && c.d.name).map(c => ({ ct: c, name: c.d.name })),
      ...people.knownNames().filter(n => !people.findContact(n)).map(n => ({ name: n }))];
  const s = sheet(`<h3>Unisci «${esc(it.d.name || '')}» con…</h3>
    <label class="flab" for="mgN">${co ? 'L\'altra azienda' : 'L\'altro contatto, o un nome usato nelle riunioni e attività'}</label>
    <input class="field-in" id="mgN" list="mgL" autocomplete="off" placeholder="Scrivi le prime lettere">
    <datalist id="mgL">${others.map(x => `<option value="${esc(x.name)}">${esc(sub(x))}</option>`).join('')}</datalist>
    <div class="mgpre"></div><p class="mgwarn"></p>
    <div class="row-btns"><button class="btn ghost" data-x>Annulla</button><button class="btn primary needs-net" data-ok disabled>Unisci</button></div>`, { label: 'Unisci' });
  const N = $('#mgN', s), pre = $('.mgpre', s), ok = $('[data-ok]', s);
  const me = co ? { co: it, name: it.d.name } : { ct: it, name: it.d.name };
  let g = null;
  const upd = () => {
    const k = norm(N.value);
    const x = others.find(o => norm(o.name) === k);
    g = x ? [me, x] : null;
    ok.disabled = !g; ok.textContent = 'Unisci'; delete ok.dataset.armed; $('.mgwarn', s).textContent = '';
    pre.innerHTML = g ? `<p class="muted">Scegli il nome che resta:</p>${groupHTML(g, 0).replace(/<div class="row-end">[\s\S]*<\/div><\/div>$/, '</div>')}` : (N.value.trim() ? '<p class="muted">Scegli un nome dall\'elenco.</p>' : '');
    if (g) { const r = $$(`input[name="mg0"]`, pre); r.forEach((b, i) => { b.checked = i === 0; }); }
  };
  pre.addEventListener('change', () => { ok.textContent = 'Unisci'; delete ok.dataset.armed; $('.mgwarn', s).textContent = ''; });
  N.addEventListener('input', upd);
  N.focus();
  $('[data-x]', s).onclick = closeOverlay;
  ok.onclick = async () => {
    if (!g) return;
    const pick = $('input[name="mg0"]:checked', pre);
    const keep = g[pick ? +pick.value : 0];
    const drop = g.find(x => x !== keep);
    if (ok.dataset.armed !== keep.name) {
      ok.dataset.armed = keep.name; ok.textContent = 'Sì, unisci';
      $('.mgwarn', s).textContent = `«${drop.name}» diventa «${keep.name}» in tutto ZNoteKeeper: ${co ? 'persone, appuntamenti, opportunità e attività' : 'riunioni, attività, azioni dei progetti, appuntamenti e opportunità'} passano alla scheda che resta.${drop.ct || drop.co ? ' Il doppione va nel Cestino.' : ''} Confermi?`;
      return;
    }
    // la scheda aperta resta: è lei il record tenuto, con il nome scelto
    const keepX = { ...me, name: keep.name };
    try { await mergeGroup(g.map(x => (x === me ? keepX : x)), keepX); toast(`Unito in «${keep.name}».`); } catch (err) { toast(err.message || 'Unione non riuscita.'); return; }
    closeOverlay();
    go({ cid: it.id });
  };
}
