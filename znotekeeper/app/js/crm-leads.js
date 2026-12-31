// CRM › Lead e campagne: griglia stile Excel, importazione, qualifica, scarti, statistiche e vista telefono.
// Dati e regole sono in crm-leads-core.js.
import { ic } from './icons.js';
import { $, $$, esc, sheet, closeOverlay, confirmDialog, toast, toastErr, pickFile, download, fmtSize } from './ui.js';
import { app } from './ctx.js';
import { S } from './store.js';
import { b64, unb64, uuid } from './crypto.js';
import { readTable } from './sheet.js';
import { crmInfo, myId, personName, norm, go, ro, webUrl, telUrl, coBadges, coSections } from './crm-core.js';
import { pull, ready, sFetch, sPutRaw, onShared } from './crm-shared.js';
import { keyBanner } from './crm-catalog.js';
import { fdate, todayIso, newAppt, extraToday } from './crm-sales.js';
import * as L from './crm-leads-core.js';

const U = { sub: 'grid', f: {}, sel: new Set(), lim: 200, cid: null, off: new Set(), old: false };
let ver = 0, pageEl = null, confEl = null, foc = null;
onShared(() => { ver++; });
const name = uid => uid === myId() ? 'Io' : personName(uid);
const N = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const chip = s => `<span class="lgst ${L.ST[s][1]}">${L.ST[s][0]}</span>`;
const op = (a, s) => a.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}"${String(v) === String(s ?? '') ? ' selected' : ''}>${esc(t)}</option>`; }).join('');
const btn = (a, t, c = 'ghost', x = '') => `<button class="btn ${c} small needs-net" data-a="${a}" ${x}>${t}</button>`;
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';
const srcLink = x => x && safeUrl(x.src) ? `<a class="lgsrc" href="${esc(x.src)}" target="_blank" rel="noopener noreferrer" title="Fonte: ${esc(x.src)}" aria-label="Apri la fonte">${ic('link', 'sm')}</a>` : '';
const agentsOf = c => [...new Set([...(c.acl || []), ...L.rowsOf(c.id).map(L.who).filter(Boolean)])];
const draw = () => { if (pageEl && pageEl.isConnected) renderLeads(pageEl, app.R.cid, true); if (confEl && confEl.isConnected) renderDiscards(confEl, true); };
/** Esegue una modifica e racconta com'è andata. */
async function run(p, ok) {
  try {
    const r = await p;
    if (r && r.errors && r.errors.length) toast(`${r.errors.length > 1 ? r.errors.length + ' righe non salvate. ' : ''}${r.errors[0].error}`);
    else if (ok) toast(typeof ok === 'function' ? ok(r) : ok);
    return r;
  } catch (e) { toastErr(e); return null; } finally { draw(); }
}

// ---------- filtri ----------
const pass = (c, r) => Object.entries(U.f).every(([k, q]) => {
  if (!q) return true;
  const l = L.leadOf(r).d;
  if (k === 'n') return norm([l.n, l.city, l.prov, l.web, l.piva].filter(Boolean).join(' ')).includes(norm(q));
  if (k === 'who') return q === '-' ? !L.who(r) : L.who(r) === +q;
  if (k === 'st') return q === 'idle' ? !!L.idle(c, r) : L.stat(c, r) === q;
  if (k === 'camp') { const n = L.history(r.ref).length; return q === '1' ? n < 2 : n > 1; }
  const K = L.col(k); if (!K) return true;
  const x = L.txt(c, r, k);
  return q === '-' ? !x : L.opts(K) ? x === q : norm(x).includes(norm(q));
});
const filtered = () => Object.values(U.f).some(Boolean);
const vis = c => L.rowsOf(c.id).filter(r => pass(c, r));

// ---------- pagina ----------
export function renderLeads(el, id, force) {
  pageEl = el;
  if (!el._bound) bind(el);
  if (el.querySelector('.lged')) { el._late = true; return; }
  const c = L.camp(id);
  if (U.cid !== (c ? c.id : null)) { U.cid = c ? c.id : null; U.f = {}; U.sel.clear(); U.lim = 200; U.sub = 'grid'; }
  const sig = [ver, id, ro(), app.desk, ready()].join('|');
  if (!force && el._sig === sig) return;
  el._sig = sig; el._late = false;
  const g = $('.lgw', el), sx = g ? g.scrollLeft : 0, sy = g ? g.scrollTop : 0, ps = $('.scroll', el), py = ps && el._cid === U.cid ? ps.scrollTop : 0;
  const a = document.activeElement;
  if (!foc && a && a.id && el.contains(a)) foc = { id: a.id, pos: 'selectionStart' in a && a.type !== 'checkbox' ? a.selectionStart : null };
  el._cid = U.cid;
  el.innerHTML = c ? viewCamp(c) : viewList();
  const n = $('.lgw', el); if (n) { n.scrollLeft = sx; n.scrollTop = sy; }
  if (py) $('.scroll', el).scrollTop = py;
  if (foc) { const e = document.getElementById(foc.id); if (e) { e.focus({ preventScroll: !foc.show }); if (foc.pos != null) try { e.setSelectionRange(foc.pos, foc.pos); } catch (x) { /* */ } } foc = null; }
}
const span = c => `Lancio ${fdate(c.d.start)}${c.flag ? ` · chiusa il ${fdate(c.d.closed)}` : c.d.end ? ` · chiusura prevista ${fdate(c.d.end)}` : ''}`;

function viewList() {
  const all = L.camps();
  return `<div class="scroll"><div class="cpagein"><h2>${ic('search')}Lead e campagne<span class="sp"></span>${L.canCreate() && ready() ? btn('new', ic('plus', 'sm') + 'Nuova campagna', 'primary') : ''}</h2>${keyBanner()}
    ${!all.length ? `<div class="empty"><b>Nessuna campagna</b>${L.canCreate() ? 'Lancia una campagna di ricerca, carica l\'elenco di aziende da Excel e dividi il lavoro tra gli agenti.' : 'Qui trovi le campagne di ricerca a cui ti assegna il responsabile.'}</div>` : all.map(c => {
    const R = L.rowsOf(c.id), f = R.filter(r => L.analysed(c, r)).length, mine = R.filter(r => L.who(r) === myId() && r.flag < 2).length, free = R.filter(r => !L.who(r) && !r.flag).length;
    return `<button class="ccard lgcamp" data-camp="${c.id}"><span class="lgct"><b>${esc(c.d.t)}</b>${c.d.desc ? `<span>${esc(c.d.desc)}</span>` : ''}<small>${span(c)} · ${esc((c.acl || []).map(name).join(', ') || 'nessun agente')}</small></span>
        <span class="lgcp"><small>${f} analizzati su ${R.length}${c.flag ? '' : ` · ${N(free, 'libera', 'libere')}${mine ? ` · ${N(mine, 'mia', 'mie')}` : ''}`}</small><span class="cbarp"><i style="width:${R.length ? f / R.length * 100 : 0}%"></i></span></span>
        <span class="lgst ${c.flag ? '' : 'a'}">${c.flag ? 'Chiusa' : 'In corso'}</span></button>`;
  }).join('')}</div></div>`;
}

function viewCamp(c) {
  const R = vis(c), m = L.manages(c), ed = !c.flag && !ro(), stuck = ed && m ? L.rowsOf(c.id).filter(r => L.idle(c, r)).length : 0;
  return `<div class="scroll lgscroll"><div class="lgin"><div class="lghead"><div class="grow"><button class="linkbtn" data-a="back">${ic('back', 'sm')}Tutte le campagne</button><h2>${esc(c.d.t)}</h2>
      <p class="muted">${c.d.desc ? esc(c.d.desc) + '<br>' : ''}${span(c)} · ${esc((c.acl || []).map(name).join(', '))}</p></div>
      <div class="lgacts">${ed ? btn('row', ic('plus', 'sm') + 'Riga') : ''}${ed && m ? btn('imp', ic('upload', 'sm') + 'Importa Excel') + btn('col', ic('plus', 'sm') + 'Colonna') : ''}${R.length && L.canCreate() ? btn('from', `Crea campagna da ${R.length === 1 ? 'questo lead' : `questi ${R.length} lead`}`, filtered() ? 'primary' : 'ghost') : ''}<button class="ib" data-a="menu" aria-label="Altre azioni" title="Altre azioni">${ic('more')}</button></div></div>
    ${stuck ? `<div class="cdupb lgidle"><span>${N(stuck, 'riga ferma', 'righe ferme')} da almeno ${+c.d.idle || L.IDLE} giorni.</span><button class="linkbtn" data-a="seeidle">Vedi</button><button class="linkbtn needs-net" data-a="freeidle">Libera tutte</button></div>` : ''}
    <div class="lgbar"><div class="cseg">${[['grid', 'Griglia'], ['stats', 'Statistiche'], ['files', `File (${(c.d.files || []).length})`]].map(([k, t]) => `<button data-sub="${k}" aria-pressed="${U.sub === k}">${t}</button>`).join('')}</div>
      <span class="muted lgcount">${R.length === L.rowsOf(c.id).length ? N(R.length, 'riga', 'righe') : `${R.length} righe su ${L.rowsOf(c.id).length}`}</span>${filtered() ? '<button class="linkbtn" data-a="clear">Togli i filtri</button>' : ''}</div>
    ${U.sub === 'stats' ? viewStats(c, R) : U.sub === 'files' ? viewFiles(c) : app.desk ? viewGrid(c, R) : viewCards(c, R)}</div></div>`;
}
const legend = c => `<div class="lgkey"><span><i class="old"></i>Già lavorato in altre campagne</span><span><i class="cli"></i>Già cliente o prospect</span>${c.flag ? '<span>Valori fissati alla chiusura</span>' : '<span><em>Corsivo</em>: da confermare (dato vecchio, dal file o dell\'AI)</span>'}</div>`;
const rowCls = r => L.known(r) ? 'cli' : L.history(r.ref).length > 1 ? 'old' : '';
const detail = (c, r) => r.flag === 1 || r.flag === 3 ? `${r.d.why || ''}${r.d.re ? `, riprova dal ${fdate(r.d.re)}` : ''}` : r.flag === 2 ? `a ${name(L.who(r))}, ${hitText(r)}` : L.idle(c, r) ? `ferma da ${L.idle(c, r)} giorni` : '';
const hitText = r => !r.d.hit ? 'da contattare' : r.d.hit.st === 'plan' ? `${r.d.hit.t.toLowerCase()} il ${fdate(r.d.hit.d)}` : `contattato il ${fdate(r.d.hit.d)}${r.d.hit.x ? ': ' + r.d.hit.x.split('\n')[0].slice(0, 80) : ''}`;

function viewGrid(c, R) {
  const m = L.manages(c), ed = !c.flag && !ro(), K = L.campCols(c);
  for (const id of [...U.sel]) if (!R.some(r => r.id === id)) U.sel.delete(id);
  const P = ed ? R.filter(r => L.canEdit(c, r) || (m && r.flag)) : [];
  const Z = R.filter(r => U.sel.has(r.id)), no = Z.length ? '' : 'disabled', nd = Z.filter(r => L.stat(c, r) === 'done').length, w = Z.filter(r => r.flag < 2);
  const sel = (k, a) => `<select id="lf-${k}" data-flt="${k}" aria-label="Filtro">${op([['', 'Tutti'], ...a], U.f[k])}</select>`;
  const inp = k => `<input id="lf-${k}" data-flt="${k}" value="${esc(U.f[k] || '')}" placeholder="Cerca" aria-label="Filtro" autocomplete="off">`;
  return legend(c) + (ed ? `<div class="lgsel"><span>${Z.length ? N(Z.length, 'riga selezionata', 'righe selezionate') : 'Seleziona una o più righe per cambiarne lo stato'}</span>
      ${btn('man', 'Segna analizzato', 'ghost', no)}${btn('conf', 'Conferma dati', 'ghost', no)}${m ? btn('qual', nd ? `Qualifica (${nd})` : 'Qualifica', 'primary', nd ? '' : 'disabled title="Servono righe già analizzate"') + btn('scar', 'Scarta', 'ghost', no) : btn('prop', 'Proponi scarto', 'ghost', no)}${btn('asg', 'Riassegna', 'ghost', w.length ? '' : 'disabled')}</div>` : '')
    + `<div class="lgw"><table class="lgt"><thead><tr>${ed ? `<th class="ck"><input type="checkbox" id="lg-all" data-all aria-label="Seleziona tutte" ${P.length && P.every(r => U.sel.has(r.id)) ? 'checked' : ''}></th>` : ''}<th class="nm">Azienda</th><th>Campagne</th><th>In carico a</th><th>Stato</th><th>Città</th>${K.map(k => `<th>${esc(k.n)}</th>`).join('')}</tr>
      <tr class="fl">${ed ? '<th class="ck"></th>' : ''}<th class="nm">${inp('n')}</th><th>${sel('camp', [['1', 'Nuovi'], ['2', 'Già lavorati']])}</th><th>${sel('who', [['-', 'Libere'], ...agentsOf(c).map(a => [a, name(a)])])}</th><th>${sel('st', [...Object.entries(L.ST).map(([k, v]) => [k, v[0]]), ['idle', 'Righe ferme']])}</th><th></th>${K.map(k => `<th>${L.opts(k) ? sel(k.id, [...L.opts(k), ['-', 'Vuoto']]) : inp(k.id)}</th>`).join('')}</tr></thead>
      <tbody>${R.slice(0, U.lim).map(r => row(c, r, K, ed, m)).join('')}</tbody></table>${!R.length ? `<div class="empty">${L.rowsOf(c.id).length ? 'Nessuna riga con questi filtri.' : 'Nessuna riga: importa un Excel o aggiungi un\'azienda.'}</div>` : ''}${R.length > U.lim ? `<button class="linkbtn lgmore" data-a="more">Mostra altre ${Math.min(300, R.length - U.lim)} righe</button>` : ''}</div>`;
}
function row(c, r, K, ed, m) {
  const l = L.leadOf(r), e = L.canEdit(c, r), h = L.history(r.ref).length, s = L.stat(c, r), d = detail(c, r), w = L.who(r);
  const act = !ed ? '' : r.flag === 1 && !m && w === myId() ? '<button class="linkbtn" data-undo>Ritira</button>' : m && r.flag === 3 ? '<button class="linkbtn" data-undo>Riapri</button>' : m && r.flag === 2 && !r.d.hit ? '<button class="linkbtn" data-unq>Togli qualifica</button>' : '';
  return `<tr class="${rowCls(r)}${U.sel.has(r.id) ? ' on' : ''}" data-row="${r.id}">${ed ? `<td class="ck"><input type="checkbox" id="ls-${r.id}" data-sel ${e || (m && r.flag) ? '' : 'disabled'} ${U.sel.has(r.id) ? 'checked' : ''} aria-label="Seleziona ${esc(l.d.n)}"></td>` : ''}
    <td class="nm"><button class="lgn" data-open>${esc(l.d.n)}</button></td><td>${h > 1 ? `<button class="lghist" data-hist>${h} campagne</button>` : '<span class="muted">Nuovo</span>'}</td>
    <td>${w && r.flag !== 2 ? (e ? `<button class="linkbtn" data-reas>${esc(name(w))}</button>` : esc(name(w))) : r.flag === 2 ? esc(r.d.an ? name(r.d.an) : '—') : '<span class="muted">Libera</span>'}</td>
    <td>${chip(s)}${d ? `<small class="lgd${L.idle(c, r) ? ' late' : ''}" title="${esc(d)}">${esc(d)}</small>` : ''}${act}</td><td>${esc([l.d.city, l.d.prov && `(${l.d.prov})`].filter(Boolean).join(' '))}</td>
    ${K.map(k => cell(c, r, k, e)).join('')}</tr>`;
}
function cell(c, r, k, e) {
  const x = L.val(c, r, k.id), t = x ? String(x.x) : '', st = L.stale(c, x), p = !c.flag && (L.leadOf(r).d.p || {})[k.id];
  const tip = x && x.d ? `${x.ai ? 'Trovato dall\'AI' : x.im ? 'Dal file importato' : 'Verificato'} il ${fdate(x.d)}${x.by && !x.ai ? ' da ' + name(x.by) : ''}` : '';
  return `<td class="lgc${e ? ' ed' : ''}${st ? ' st' : ''}" id="lc-${r.id}-${k.id}" data-k="${esc(k.id)}" tabindex="${e ? 0 : -1}" title="${esc(tip)}"><span>${esc(t)}</span>${srcLink(x)}${p ? `<button class="lgp" data-prop title="L'AI propone un altro valore">AI: ${esc(p.x)}</button>` : ''}</td>`;
}
function viewCards(c, R) {
  return `<div class="cchips lgq">${[['', 'Tutti'], ['-', 'Liberi'], [String(myId()), 'Miei']].map(([v, t]) => `<button class="chip ${(U.f.who || '') === v ? 'on' : ''}" data-who="${v}">${t}</button>`).join('')}</div><label class="tfind lgfind">${ic('search', 'sm')}<input type="search" id="lf-n" data-flt="n" value="${esc(U.f.n || '')}" placeholder="Cerca azienda o città" autocomplete="off"></label>${legend(c)}
    ${R.slice(0, U.lim).map(r => { const l = L.leadOf(r).d, h = L.history(r.ref).length, d = detail(c, r); return `<button class="ccard lgcard ${rowCls(r)}" data-row="${r.id}" data-open><b>${esc(l.n)}</b><span class="muted">${esc(l.city || '')}</span><span class="lgl">${chip(L.stat(c, r))}<span>${L.who(r) ? esc(name(L.who(r))) : 'Libera'}</span>${h > 1 ? `<span class="muted">${h} campagne</span>` : ''}</span>${d ? `<small class="muted">${esc(d)}</small>` : ''}</button>`; }).join('') || '<div class="empty">Nessun lead con questo filtro.</div>'}${R.length > U.lim ? '<button class="linkbtn lgmore" data-a="more">Mostra altri</button>' : ''}`;
}
function viewStats(c, R) {
  const T = R.length;
  const bar = (t, n, k, v) => `<button class="lgbr" data-bk="${esc(k)}" data-bv="${esc(v)}"><span>${esc(t)}</span><span class="cbarp"><i style="width:${T ? n / T * 100 : 0}%"></i></span><b>${n}</b></button>`;
  const by = (k, a, g) => a.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return bar(t, R.filter(r => String(g(r)) === String(v)).length, k, v); }).join('');
  const K = L.campCols(c), extra = k => [...new Set(R.map(r => L.txt(c, r, k.id)).filter(x => x && !L.opts(k).includes(x)))];
  return `<p class="muted">Tocca una barra per vedere quelle righe nella griglia. I filtri si sommano.</p><div class="lgstats"><div class="ccard"><h3>Stato dei lead</h3>${by('st', Object.entries(L.ST).map(([k, v]) => [k, v[0]]), r => L.stat(c, r))}</div>
    <div class="ccard"><h3>Righe per agente</h3>${by('who', [...agentsOf(c).map(a => [a, name(a)]), ['-', 'Libere']], r => L.who(r) || '-')}</div>
    ${R.some(r => r.d.why && r.flag) ? `<div class="ccard"><h3>Motivi di scarto</h3>${[...new Set(R.filter(r => r.flag & 1).map(r => r.d.why))].map(w => `<div class="lgbr"><span>${esc(w)}</span><span class="cbarp"><i style="width:${R.filter(r => r.flag & 1 && r.d.why === w).length / T * 100}%"></i></span><b>${R.filter(r => r.flag & 1 && r.d.why === w).length}</b></div>`).join('')}</div>` : ''}
    ${K.filter(k => L.opts(k)).map(k => `<div class="ccard"><h3>${esc(k.n)}</h3>${by(k.id, [...L.opts(k), ...extra(k), ['-', 'Vuoto']], r => L.txt(c, r, k.id) || '-')}</div>`).join('')}
    ${K.filter(k => !L.opts(k) && !k.opt).map(k => { const n = R.filter(r => L.txt(c, r, k.id)).length; return `<div class="ccard"><h3>${esc(k.n)}</h3><p class="muted">Testo libero: ${n} compilati su ${T}</p>${bar('Vuoto', T - n, k.id, '-')}</div>`; }).join('')}</div>`;
}
function viewFiles(c) {
  const F = c.d.files || [], m = L.manages(c) && !ro() && !c.flag;
  return `${m ? `<div class="ctools">${btn('upl', ic('upload', 'sm') + 'Archivia un file')}<span class="muted">Gli Excel importati si archiviano da soli.</span></div>` : ''}${F.map(f => `<div class="ccard lgfile"><span class="cmid"><b>${esc(f.n)}</b><small>${fdate(f.d)} · ${esc(name(f.by))} · ${fmtSize(f.s)}${f.i ? ' · ' + esc(f.i) : ''}</small></span><button class="btn ghost small" data-file="${esc(f.id)}">${ic('download', 'sm')}Scarica</button></div>`).join('') || '<div class="empty">Nessun file in questa campagna.</div>'}`;
}

// ---------- celle ----------
const cellOf = td => { const r = L.rowsOf(U.cid).find(x => x.id === td.closest('[data-row]').dataset.row); return { r, k: L.col(td.dataset.k) }; };
function near(td, dx, dy) {
  const tr = td.parentNode, i = [...tr.children].indexOf(td);
  const t = dy ? (dy > 0 ? tr.nextElementSibling : tr.previousElementSibling)?.children[i] : tr.children[i + dx];
  return t && t.dataset.k ? t : null;
}
function edit(td, ch) {
  const c = L.camp(U.cid), { r, k } = cellOf(td);
  if (!c || !r || !k || td.querySelector('.lged')) return;
  if (!L.canEdit(c, r)) return toast(c.flag ? 'Campagna chiusa: i valori sono fissati.' : r.flag >= 2 ? 'Riga già decisa: non si modifica più.' : ro() ? 'Sei in sola lettura.' : `Riga in carico a ${name(L.who(r))}: puoi solo vederla.`);
  const x = L.txt(c, r, k.id), o = L.opts(k);
  td.innerHTML = o ? `<select class="lged">${op([['', '(vuoto)'], ...(x && !o.includes(x) ? [x] : []), ...o], x)}</select>` : `<input class="lged" value="${esc(ch ?? x)}">`;
  const e = td.firstChild; e.focus();
  if (!o && ch === undefined) e.select(); else if (!o) e.setSelectionRange(e.value.length, e.value.length);
  if (o && ch === undefined && e.showPicker) try { e.showPicker(); } catch (err) { /* */ }
  let done = false;
  const end = (save, dx = 0, dy = 0) => {
    if (done) return; done = true;
    const v = e.value, nx = near(td, dx, dy);
    if (dx || dy || !save) foc = { id: (nx || td).id, show: true };
    e.classList.remove('lged');
    if (save && v.trim() !== x) write(c, [{ r, k: k.id, x: v }]); else if (save && L.stale(c, L.val(c, r, k.id)) && (dx || dy) && v) write(c, [{ r, k: k.id, x: v }]);
    draw();
  };
  e.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter') { ev.preventDefault(); end(true, 0, 1); }
    if (ev.key === 'Tab') { ev.preventDefault(); end(true, ev.shiftKey ? -1 : 1); }
    if (ev.key === 'Escape') { ev.preventDefault(); end(false); }
  });
  if (o) e.addEventListener('change', () => { foc = { id: td.id }; end(true); });
  e.addEventListener('blur', () => setTimeout(() => end(true), 0));
}
const write = (c, list) => run(L.writeCells(c, list), r => r.skipped ? `${N(r.skipped, 'cella non modificabile saltata', 'celle non modificabili saltate')}.` : r.taken ? `${N(r.taken, 'riga presa', 'righe prese')} in carico da te.` : '').then(r => r);
function onKey(e) {
  const td = e.target.closest('td.lgc'); if (!td || e.target !== td) return;
  const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (mv) { const n = near(td, ...mv); if (n) { e.preventDefault(); n.focus(); } return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); return edit(td); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); const { r, k } = cellOf(td); foc = { id: td.id }; return void write(L.camp(U.cid), [{ r, k: k.id, x: '' }]); }
  if (e.key.length === 1) { e.preventDefault(); e.stopPropagation(); edit(td, e.key); }
}
/** Incolla un blocco copiato da Excel a partire dalla cella attiva. */
function onPaste(e) {
  const td = e.target.closest && e.target.closest('td.lgc'); if (!td || td.querySelector('.lged')) return;
  e.preventDefault();
  const c = L.camp(U.cid), K = L.campCols(c), R = vis(c).slice(0, U.lim);
  const T = tsv(e.clipboardData.getData('text/plain')), { r, k } = cellOf(td), r0 = R.findIndex(x => x.id === r.id), k0 = K.findIndex(x => x.id === k.id), list = [];
  T.forEach((a, i) => a.forEach((v, j) => { const rr = R[r0 + i], kk = K[k0 + j]; if (rr && kk) list.push({ r: rr, k: kk.id, x: fit(kk, v) }); }));
  foc = { id: td.id };
  if (list.length) write(c, list);
}
function tsv(t) {
  const out = [[]]; let f = '', q = false;
  t = String(t).replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === '\t') { out[out.length - 1].push(f); f = ''; }
    else if (c === '\n') { out[out.length - 1].push(f); f = ''; out.push([]); }
    else f += c;
  }
  out[out.length - 1].push(f);
  return out;
}
/** Porta un valore del file sulle voci della colonna (sì/si/x, 25 dipendenti → 10-49…). */
export function fit(k, v) {
  v = String(v ?? '').trim();
  const o = L.opts(k); if (!v || !o) return v;
  const h = o.find(x => norm(x) === norm(v)); if (h) return h;
  if (k.t === 'bool') return /^(s|y|yes|true|vero|x|1)$/i.test(v) ? 'Sì' : /^(n|false|falso|0)$/i.test(v) ? 'No' : v;
  if (k.id === 'dip') { const n = parseInt(v.replace(/[.\s]/g, ''), 10); if (/^[\d.\s]+$/.test(v) && n > 0) return n < 10 ? '1-9' : n < 50 ? '10-49' : n < 250 ? '50-249' : '250+'; }
  return v;
}

// ---------- eventi ----------
const selRows = () => L.rowsOf(U.cid).filter(r => U.sel.has(r.id));
function bind(el) {
  el._bound = true;
  el.addEventListener('keydown', onKey);
  el.addEventListener('paste', onPaste);
  el.addEventListener('copy', e => { const td = e.target.closest && e.target.closest('td.lgc'); if (td && !td.querySelector('.lged') && !String(getSelection())) { e.preventDefault(); const { r, k } = cellOf(td); e.clipboardData.setData('text/plain', L.txt(L.camp(U.cid), r, k.id)); } });
  el.addEventListener('dblclick', e => { const td = e.target.closest('td.lgc'); if (td) edit(td); });
  el.addEventListener('input', e => { const f = e.target.dataset.flt; if (f && e.target.tagName === 'INPUT') { U.f[f] = e.target.value; U.lim = 200; draw(); } });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.flt && t.tagName === 'SELECT') { U.f[t.dataset.flt] = t.value; U.lim = 200; return draw(); }
    if (t.dataset.all !== undefined) { const c = L.camp(U.cid); U.sel.clear(); if (t.checked) for (const r of vis(c)) if (L.canEdit(c, r) || (L.manages(c) && r.flag)) U.sel.add(r.id); return draw(); }
    if (t.dataset.sel !== undefined) { const id = t.closest('[data-row]').dataset.row; if (t.checked) U.sel.add(id); else U.sel.delete(id); draw(); }
  });
  el.addEventListener('click', e => {
    if (e.target.closest('a,input,select')) return;
    const td = e.target.closest('td.lgc'), b = e.target.closest('button');
    if (!b) { if (td) { if (document.activeElement === td && td._f) edit(td); else { $$('td.lgc', el).forEach(x => { x._f = false; }); td._f = true; if (td.tabIndex >= 0) td.focus(); } } return; }
    const D = b.dataset, c = L.camp(U.cid), rid = b.closest('[data-row]')?.dataset.row, r = rid && L.rowsOf(U.cid).find(x => x.id === rid);
    if (D.camp) return go({ cv: 'lead', cid: D.camp });
    if (D.sub) { U.sub = D.sub; return draw(); }
    if (D.who !== undefined) { U.f.who = D.who; return draw(); }
    if (D.bk) { U.f[D.bk] = D.bv; U.sub = 'grid'; return draw(); }
    if (D.file) return getFile(c, D.file);
    if (D.hist !== undefined) return histSheet(r.ref);
    if (D.reas !== undefined) return assignSheet(c, [r]);
    if (D.undo !== undefined) return void run(L.reopen([r]), 'Riga riaperta.');
    if (D.unq !== undefined) return void run(L.unqualify([r]), 'Qualifica tolta.');
    if (D.prop !== undefined) return proposalSheet(c, r, b.closest('td').dataset.k);
    if (D.open !== undefined) return leadSheet(c, r);
    if (D.a && A[D.a]) A[D.a](c);
  });
}
const A = {
  back: () => go({ cv: 'lead', cid: null }),
  clear: () => { U.f = {}; draw(); },
  more: () => { U.lim += 300; draw(); },
  new: () => campSheet(null),
  from: c => campSheet(null, vis(c), c),
  row: c => rowSheet(c), imp: c => importSheet(c), col: c => colSheet(c), upl: c => archive(c),
  man: c => { const R = selRows().filter(r => !r.flag); U.sel.clear(); run(L.markDone(c, R), r => `${N(r.ok, 'riga segnata', 'righe segnate')} come analizzate.`.replace('riga segnata come analizzate', 'riga segnata come analizzata')); },
  conf: c => { const R = selRows(); U.sel.clear(); run(L.confirmRows(c, R), r => r.rows ? `Dati confermati su ${N(r.rows, 'riga', 'righe')}.` : 'Non c\'era niente da confermare.'); },
  qual: c => qualifySheet(c), scar: c => discardSheet(c, selRows().filter(r => r.flag < 2), true), prop: c => discardSheet(c, selRows().filter(r => !r.flag), false),
  asg: c => assignSheet(c, selRows().filter(r => r.flag < 2)),
  seeidle: () => { U.f = { st: 'idle' }; U.sub = 'grid'; draw(); },
  freeidle: c => run(L.assignRows(c, L.rowsOf(c.id).filter(r => L.idle(c, r)), 0), r => `${N(r.ok, 'riga di nuovo libera', 'righe di nuovo libere')}.`),
  menu: c => campMenu(c),
};

// ---------- fogli ----------
const F = (l, h, x = '') => `<label class="cfield ${x}"><span>${esc(l)}</span>${h}</label>`;
const inF = (id, v = '', t = 'text', x = '') => `<input class="field-in" id="${id}" type="${t}" value="${esc(v)}" autocomplete="off" ${x}>`;
const ends = (ok, extra = '') => `<div class="row-btns lgend">${extra}<button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">${esc(ok)}</button></div>`;
/** Foglio con modulo: onOk può restituire false per restare aperto; un errore si mostra nel foglio. */
function form(title, body, ok, onOk, { wide = false, extra = '' } = {}) {
  const s = sheet(`<h3>${esc(title)}</h3><form>${body}<p class="cdup lgerr" hidden></p>${ends(ok, extra)}</form>`, { wide, label: title });
  const f = $('form', s), err = $('.lgerr', s);
  const fail = m => { err.textContent = m; err.hidden = false; };
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('.row-btns .btn.primary', f); if (b.disabled) return;
    b.disabled = true; err.hidden = true;
    try { if (await onOk(s, fail) !== false && s.isConnected) closeOverlay(); } catch (x) { fail(x.message || String(x)); } finally { b.disabled = false; draw(); }
  });
  return s;
}
function people() { const ci = crmInfo(); return [...new Set([ci.id, ...(ci.admin ? (ci.people || []).map(p => p.id) : ci.team || [])])]; }

function campSheet(c, rows = null, from = null) {
  const d = c ? c.d : { start: todayIso(), cols: from ? from.d.cols : L.BASE.map(k => k.id), idle: L.IDLE };
  const team = [...new Set([...people(), ...(c ? c.acl : [])])], on = new Set(c ? c.acl : from ? from.acl.filter(x => team.includes(x)) : team);
  form(c ? 'Dati della campagna' : 'Nuova campagna', `${rows ? `<p class="muted">Parte con ${N(rows.length, 'lead', 'lead')} da «${esc(from.d.t)}», tutti liberi. Dopo puoi aggiungere righe o importare un Excel.</p>` : ''}
    <div class="cgrid">${F('Titolo', inF('lcT', d.t, 'text', 'required maxlength="120"'), 'wide')}${F('Descrizione', `<textarea class="field-in" id="lcD" rows="2">${esc(d.desc || '')}</textarea>`, 'wide')}
    ${F('Data di lancio', inF('lcS', d.start, 'date', 'required'))}${F('Chiusura prevista (facoltativa)', inF('lcE', d.end, 'date'))}${F('Riga ferma dopo (giorni)', inF('lcI', d.idle || L.IDLE, 'number', 'min="1" max="365"'))}</div>
    <p class="flab">Agenti</p><div class="lgcks">${team.map(u => `<label><input type="checkbox" name="ag" value="${u}" ${on.has(u) ? 'checked' : ''}>${esc(u === myId() ? personName(u) + ' (io)' : personName(u))}</label>`).join('')}</div>
    <p class="flab">Colonne da compilare</p><div class="lgcks">${L.cols().map(k => `<label><input type="checkbox" name="co" value="${esc(k.id)}" ${(d.cols || []).includes(k.id) ? 'checked' : ''}>${esc(k.n)}</label>`).join('')}</div>`,
  c ? 'Salva' : 'Crea campagna', async (s, fail) => {
    const pick = n => $$(`[name=${n}]:checked`, s).map(x => x.value), ag = pick('ag').map(Number), co = pick('co');
    const nd = { t: $('#lcT', s).value.trim(), desc: $('#lcD', s).value.trim(), start: $('#lcS', s).value, end: $('#lcE', s).value, idle: +$('#lcI', s).value || L.IDLE, cols: [...(d.cols || []).filter(k => co.includes(k)), ...co.filter(k => !(d.cols || []).includes(k))] };
    if (!nd.t) { fail('Scrivi il titolo.'); return false; }
    if (!ag.length) { fail('Scegli almeno un agente.'); return false; }
    if (!co.length) { fail('Scegli almeno una colonna.'); return false; }
    if (nd.end && nd.end < nd.start) { fail('La chiusura prevista è prima del lancio.'); return false; }
    const id = await L.saveCamp(c && c.id, nd, ag);
    if (rows) { const r = await L.copyRows(L.camp(id), rows); if (r.errors.length) toast(r.errors[0].error); }
    if (!c) go({ cv: 'lead', cid: id });
  }, { wide: true });
}
async function campMenu(c) {
  const m = L.manages(c) && !ro();
  const { choose } = await import('./ui.js');
  const a = await choose(c.d.t, [{ label: 'Esporta le righe visibili per Excel (CSV)', icon: 'download', value: 'csv' },
    ...(m && !c.flag ? [{ label: 'Modifica dati, agenti e colonne', icon: 'pen', value: 'edit' }, { label: 'Chiudi la campagna', icon: 'archive', value: 'close' }] : []),
    ...(m && c.flag ? [{ label: 'Riapri la campagna', icon: 'restore', value: 'open' }] : []),
    ...(m ? [{ sep: true }, { label: 'Elimina la campagna', icon: 'trash', value: 'del', danger: true }] : [])]);
  if (a === 'csv') exportCsv(c);
  if (a === 'edit') campSheet(c);
  if (a === 'open') run(L.openCamp(c), 'Campagna riaperta.');
  if (a === 'close' && await confirmDialog('Chiudere la campagna?', 'I valori restano fissati a oggi: le statistiche non cambiano se un lead viene aggiornato in un\'altra campagna. Le righe non si potranno più modificare.', { ok: 'Chiudi la campagna' })) run(L.closeCamp(c), 'Campagna chiusa.');
  if (a === 'del' && await confirmDialog('Eliminare la campagna?', `Si eliminano ${N(L.rowsOf(c.id).length, 'riga', 'righe')}, i file archiviati e i lead che non sono in altre campagne. Non si può annullare. I prospect già consegnati restano nella rubrica degli agenti.`, { ok: 'Elimina', danger: true })) { go({ cv: 'lead', cid: null }); run(L.delCamp(c.id), 'Campagna eliminata.'); }
}
function exportCsv(c) {
  // Le celle che Excel leggerebbe come formule si neutralizzano con un apostrofo.
  const q = v => { v = String(v ?? ''); if (/^[=@\t]|^[+-](?![\d\s(]+)/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const K = L.campCols(c), H = ['Azienda', 'Città', 'Provincia', 'Sito', 'P. IVA', 'Campagne', 'In carico a', 'Stato', 'Motivo o esito', ...K.map(k => k.n)];
  const rows = vis(c).map(r => { const l = L.leadOf(r).d; return [l.n, l.city, l.prov, l.web, l.piva, L.history(r.ref).length, L.who(r) ? personName(L.who(r)) : '', L.ST[L.stat(c, r)][0], detail(c, r), ...K.map(k => L.txt(c, r, k.id))]; });
  download(`${c.d.t.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.csv`, '\ufeff' + [H, ...rows].map(r => r.map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}
function histSheet(leadId) {
  const l = L.leadOf({ ref: leadId }).d, H = L.history(leadId);
  const s = sheet(`<h3>${esc(l.n)}</h3><p class="muted">Presente in ${N(H.length, 'campagna', 'campagne')}</p>${H.map(h => `<div class="lghr"><span class="cmid"><b>${esc(h.t)}</b><small>Lancio ${fdate(h.start)} · ${h.who ? esc(name(h.who)) : 'nessuno'}</small></span>${chip(h.st)}${h.live ? `<button class="linkbtn" data-go-camp="${h.id}">Apri</button>` : ''}</div>`).join('')}<div class="row-btns"><button class="btn primary" data-close>Chiudi</button></div>`, { label: l.n });
  s.addEventListener('click', e => { const b = e.target.closest('[data-go-camp]'); if (b) { closeOverlay(); go({ cv: 'lead', cid: b.dataset.goCamp }); } });
}
function rowSheet(c) {
  const all = L.leads(), fd = L.finder(all);
  const s = form('Aggiungi riga', `<div class="cgrid">${F('Azienda', inF('lrN', '', 'text', 'required list="lrL"'), 'wide')}<datalist id="lrL">${all.slice(0, 1000).map(l => `<option value="${esc(l.d.n)}">`).join('')}</datalist>${F('Città', inF('lrC'))}${F('Provincia', inF('lrP'))}${F('Sito', inF('lrW'))}${F('P. IVA', inF('lrI'))}</div><p class="muted" id="lrM"></p>`, 'Aggiungi', async (x, fail) => {
    const o = { n: $('#lrN', x).value.trim(), city: $('#lrC', x).value, prov: $('#lrP', x).value, web: $('#lrW', x).value, piva: $('#lrI', x).value };
    if (!o.n) { fail('Scrivi il nome dell\'azienda.'); return false; }
    const r = await L.addLeads(c, [o]);
    if (r.errors.length) { fail(r.errors[0].error); return false; }
    if (r.doppi) { fail('L\'azienda è già in questa campagna.'); return false; }
    toast(r.noti ? 'Lead riconosciuto: arriva con i dati già raccolti.' : 'Nuovo lead aggiunto.');
  });
  s.addEventListener('input', () => { const h = fd.find({ n: $('#lrN', s).value, web: $('#lrW', s).value, piva: $('#lrI', s).value }); $('#lrM', s).textContent = h ? `Già conosciuto (${h.by}): ${h.l.d.n}, ${N(L.history(h.l.id).length, 'campagna', 'campagne')}.` : ''; });
}
function colSheet(c) {
  const free = L.cols().filter(k => !(c.d.cols || []).includes(k.id));
  const s = form('Aggiungi colonna', `<p class="muted">Le colonne stanno in un elenco comune: usando le stesse puoi confrontare le campagne.</p><div class="cgrid">${F('Dall\'elenco comune', `<select class="field-in" id="lkK">${op([['', 'Nuova colonna'], ...free.map(k => [k.id, k.n])], free[0] ? free[0].id : '')}</select>`, 'wide')}</div>
    <div class="cgrid" id="lkN">${F('Nome', inF('lkT', '', 'text', 'maxlength="60"'))}${F('Tipo', `<select class="field-in" id="lkY">${op(L.CTYPES, 'sel')}</select>`)}${F('Valori da scegliere, separati da virgola', inF('lkO'), 'wide')}</div>`, 'Aggiungi', async (x, fail) => {
    let k = $('#lkK', x).value;
    if (!k) {
      const n = $('#lkT', x).value.trim(), t = $('#lkY', x).value, o = [...new Set($('#lkO', x).value.split(/[,;]/).map(y => y.trim()).filter(Boolean))];
      if (!n) { fail('Scrivi il nome della colonna.'); return false; }
      if (L.cols().some(y => norm(y.n) === norm(n))) { fail('Esiste già nell\'elenco comune: sceglila da lì.'); return false; }
      if (t === 'sel' && o.length < 2) { fail('Scrivi almeno due valori.'); return false; }
      k = await L.newCol({ n, t, ...(t === 'sel' ? { o } : {}) });
    }
    await L.saveCamp(c.id, { cols: [...(L.camp(c.id).d.cols || []), k] }, L.camp(c.id).acl);
  });
  const up = () => { $('#lkN', s).hidden = !!$('#lkK', s).value; $('#lkO', s).closest('label').hidden = $('#lkY', s).value !== 'sel'; };
  s.addEventListener('change', up); up();
}
function assignSheet(c, R) {
  if (!R.length) return;
  form('Riassegna', `<p class="muted">${esc(R.slice(0, 6).map(r => L.leadOf(r).d.n).join(', '))}${R.length > 6 ? ` e altre ${R.length - 6}` : ''}</p>${F('In carico a', `<select class="field-in" id="laU">${op([...c.acl.map(a => [a, name(a)]), [0, 'Nessuno, torna libera']], L.who(R[0]))}</select>`)}`, 'Riassegna', async s => {
    const u = +$('#laU', s).value; U.sel.clear();
    await run(L.assignRows(c, R, u), u ? `In carico a ${name(u)}.` : 'Di nuovo libera.');
  });
}
function discardSheet(c, R, boss) {
  if (!R.length) return toast('Nessuna delle righe scelte si può scartare.');
  form(boss ? 'Scarta' : 'Proponi lo scarto', `<p class="muted">${esc(R.slice(0, 6).map(r => L.leadOf(r).d.n).join(', '))}${R.length > 6 ? ` e altre ${R.length - 6}` : ''}</p><div class="cgrid">${F('Motivo', `<select class="field-in" id="ldW">${op(L.WHY, R[0].d.why || L.WHY[0])}</select>`)}${F('Riprova dal (facoltativo)', inF('ldR', '', 'date'))}</div>${boss ? '' : '<p class="muted">Il responsabile conferma o rimanda in analisi.</p>'}`, boss ? 'Scarta' : 'Proponi', async s => {
    const w = $('#ldW', s).value, re = $('#ldR', s).value; U.sel.clear();
    await run(boss ? L.discard(R, w, re) : L.propose(c, R, w, re), r => boss ? `${N(r.ok, 'lead scartato', 'lead scartati')}.` : `${N(r.ok, 'scarto proposto', 'scarti proposti')} al responsabile.`);
  });
}
function qualifySheet(c) {
  const Z = selRows(), Q = Z.filter(r => L.stat(c, r) === 'done'), out = Z.length - Q.length, ag = c.acl;
  const def = r => ag.includes(L.who(r)) ? L.who(r) : ag[0];
  const s = form(`Qualifica ${Q.length} lead`, `<p class="muted">Diventano Prospect, da contattare, nel CRM dell'agente scelto. È proposto chi li ha analizzati.</p>${out ? `<p class="cdup">${out === 1 ? 'Una riga selezionata non è ancora analizzata e resta fuori.' : out + ' righe selezionate non sono ancora analizzate e restano fuori.'}</p>` : ''}
    <p class="flab">Dividi in parti uguali tra</p><div class="lgcks">${ag.map(a => `<label><input type="checkbox" name="qa" value="${a}">${esc(name(a))}</label>`).join('')}</div><p class="muted" id="lqN"></p>
    <div class="lgql">${Q.map(r => `<div class="lghr"><span class="cmid"><b>${esc(L.leadOf(r).d.n)}</b><small>${L.who(r) ? 'Analizzato da ' + esc(name(L.who(r))) : 'Nessuno in carico'}</small></span><select class="field-in" data-q="${r.id}" aria-label="Agente">${op(ag.map(a => [a, name(a)]), def(r))}</select></div>`).join('')}</div>`, 'Qualifica', async x => {
    const list = Q.map(r => ({ r, uid: +$(`[data-q="${r.id}"]`, x).value })); U.sel.clear();
    await run(L.qualify(c, list), r => `${N(r.ok, 'lead qualificato', 'lead qualificati')}: ora ${r.ok === 1 ? 'è un prospect' : 'sono prospect'}.`);
  }, { wide: true });
  const count = () => { const v = $$('[data-q]', s).map(x => +x.value); $('#lqN', s).textContent = ag.map(a => [a, v.filter(x => x === a).length]).filter(x => x[1]).map(([a, n]) => `${name(a)} ${n}`).join(' · '); };
  s.addEventListener('change', e => {
    if (e.target.name === 'qa') {
      const g = $$('[name=qa]:checked', s).map(x => +x.value);
      (g.length ? L.split(Q.map(L.who), g) : Q.map(def)).forEach((u, i) => { $(`[data-q="${Q[i].id}"]`, s).value = u; });
    }
    count();
  });
  count();
}
async function proposalSheet(c, r, k) {
  const K = L.col(k), p = (L.leadOf(r).d.p || {})[k]; if (!p) return;
  if (!L.canEdit(c, r)) return toast(`L'AI propone «${p.x}». Decide chi ha in carico la riga.`);
  const s = sheet(`<h3>${esc(K.n)}: proposta dell'AI</h3><p>Ora c'è <b>${esc(L.txt(c, r, k) || 'niente')}</b>, l'AI propone <b>${esc(p.x)}</b>.</p>${safeUrl(p.src) ? `<p><a href="${esc(p.src)}" target="_blank" rel="noopener noreferrer">Vedi la fonte</a></p>` : ''}<div class="row-btns"><button class="btn ghost" data-r="0">Tieni il nostro</button><button class="btn primary" data-r="1">Usa la proposta</button></div>`, { label: 'Proposta dell\'AI' });
  s.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (!b) return; closeOverlay(); if (b.dataset.r === '1') write(c, [{ r, k, x: p.x }]); else run(L.dropProposal(c, r, k)); });
}
/** Scheda di un lead: su telefono è il modo di lavorare, su PC si apre dal nome. */
function leadSheet(c, r) {
  const l = L.leadOf(r).d, e = L.canEdit(c, r), K = L.campCols(c), m = L.manages(c), h = L.history(r.ref).length, dis = e ? '' : 'disabled';
  const st = K.filter(k => L.stale(c, L.val(c, r, k.id))).length, s0 = L.stat(c, r);
  const field = k => {
    const x = L.val(c, r, k.id), t = L.txt(c, r, k.id), o = L.opts(k), p = !c.flag && (l.p || {})[k.id];
    const cap = `${esc(k.n)}${L.stale(c, x) ? ` <em>${x.ai ? 'trovato dall\'AI' : x.im ? 'dal file' : 'del ' + fdate(x.d)}, da confermare</em>` : ''}${srcLink(x)}`;
    const i = o ? `<select class="field-in" data-lk="${esc(k.id)}" ${dis}>${op([['', '(vuoto)'], ...(t && !o.includes(t) ? [t] : []), ...o], t)}</select>` : k.id === 'note' ? `<textarea class="field-in" data-lk="note" rows="2" ${dis}>${esc(t)}</textarea>` : `<input class="field-in" data-lk="${esc(k.id)}" value="${esc(t)}" ${dis} autocomplete="off">`;
    return `<label class="cfield ${o ? '' : 'wide'}"><span>${cap}</span>${i}${p ? `<small class="muted">L'AI propone: ${esc(p.x)}</small>` : ''}</label>`;
  };
  const extra = !e ? '' : `<div class="lgmini">${s0 === 'done' || r.flag ? '' : '<button type="button" class="btn ghost small" data-l="man">Segna analizzato</button>'}${r.flag ? '' : `<button type="button" class="btn ghost small" data-l="${m ? 'scar' : 'prop'}">${m ? 'Scarta' : 'Proponi scarto'}</button>`}${r.flag === 1 ? '<button type="button" class="btn ghost small" data-l="undo">Ritira lo scarto</button>' : ''}<button type="button" class="btn ghost small" data-l="asg">Riassegna</button></div>`;
  const read = s => $$('[data-lk]', s).map(i => ({ r, k: i.dataset.lk, x: i.value }));
  const save = async (s, all) => {
    const D = Object.fromEntries($$('[data-ld]', s).map(i => [i.dataset.ld, i.value.trim()])), ch = Object.entries(D).filter(([k, v]) => v !== (l[k] || ''));
    if (!(D.n || l.n)) throw new Error('Scrivi il nome dell\'azienda.');
    if (ch.length) { const y = await L.editLead(c, r, Object.fromEntries(ch)); if (y.errors.length) throw new Error(y.errors[0].error); }
    const list = read(s).filter(i => all || i.x.trim() !== L.txt(c, r, i.k)), y = list.length ? await L.writeCells(c, list) : null;
    if (y && y.errors.length) throw new Error(y.errors[0].error);
    if (y && y.taken) toast('Riga presa in carico da te.');
  };
  const body = `<p class="lgl">${chip(s0)}<span>${L.who(r) ? 'In carico a ' + esc(name(L.who(r))) : e ? 'Riga libera: salvando la prendi in carico' : 'Riga libera'}</span>${h > 1 ? `<button type="button" class="lghist" data-l="hist">${h} campagne</button>` : ''}${l.web ? `<a href="${esc(webUrl(l.web))}" target="_blank" rel="noopener noreferrer">Apri il sito</a>` : ''}</p>${detail(c, r) ? `<p class="muted">${esc(detail(c, r))}</p>` : ''}
    <div class="cgrid">${K.map(field).join('')}</div><details class="lgdet"><summary>Dati dell'azienda</summary><div class="cgrid">${[['n', 'Nome'], ['web', 'Sito'], ['city', 'Città'], ['prov', 'Provincia'], ['addr', 'Indirizzo'], ['cap', 'CAP'], ['piva', 'P. IVA'], ['sector', 'Settore']].map(([k, t]) => F(t, `<input class="field-in" data-ld="${k}" value="${esc(l[k] || '')}" ${dis} autocomplete="off">`)).join('')}</div></details>${extra}`;
  let s;
  if (e) s = form(l.n, body, 'Salva', x => save(x, false), { wide: true, extra: st ? '<button type="button" class="btn ghost" data-l="conf">Conferma dati e salva</button>' : '' });
  else s = sheet(`<h3>${esc(l.n)}</h3>${body}<div class="row-btns"><button class="btn primary" data-close>Chiudi</button></div>`, { wide: true, label: l.n });
  s.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-l]')?.dataset.l; if (!a) return;
    if (a === 'hist') return histSheet(r.ref);
    try {
      if (a === 'conf' || a === 'man') { await save(s, a === 'conf'); if (a === 'man') await run(L.markDone(c, [L.rowsOf(c.id).find(x => x.id === r.id)]), 'Riga segnata come analizzata.'); closeOverlay(); return draw(); }
    } catch (x) { return toastErr(x); }
    if (a === 'undo') { closeOverlay(); return run(L.reopen([r]), 'Riga riaperta.'); }
    if (a === 'asg') return assignSheet(c, [r]);
    discardSheet(c, [r], a === 'scar');
  });
}

// ---------- importazione ----------
const LF = [['n', 'Azienda'], ['city', 'Città'], ['prov', 'Provincia'], ['addr', 'Indirizzo'], ['cap', 'CAP'], ['web', 'Sito (indirizzo)'], ['piva', 'P. IVA'], ['sector', 'Settore']];
const HEADS = {
  n: ['azienda', 'ragione sociale', 'societa', 'ditta', 'denominazione', 'nome azienda', 'nominativo', 'nome', 'cliente', 'company', 'lead', 'name'],
  city: ['citta', 'comune', 'localita', 'city'], prov: ['provincia', 'prov', 'prov.', 'pr'], addr: ['indirizzo', 'via', 'sede', 'address'], cap: ['cap', 'c.a.p.', 'codice postale'],
  web: ['sito', 'sito internet', 'web', 'website', 'url', 'dominio', 'indirizzo web', 'www'], piva: ['partita iva', 'p.iva', 'p. iva', 'piva', 'p iva', 'vat', 'codice fiscale', 'cf'], sector: ['settore', 'settore merceologico', 'ateco', 'industry'],
  ref: ['referente', 'contatto', 'persona', 'nome referente'], tel: ['telefono', 'tel', 'tel.', 'phone', 'cellulare', 'numero'], mail: ['email', 'e-mail', 'mail', 'pec'], note: ['note', 'annotazioni'],
  dip: ['dipendenti', 'n. dipendenti', 'numero dipendenti', 'addetti'], ecc: ['eccellenze', 'eccellenza'], lav: ['attivita', 'attivita svolta', 'lavorazioni', 'tipo di lavoro', 'cosa fa'], ecom: ['ecommerce', 'e-commerce'], voto: ['interesse', 'voto'],
};
/** Intestazioni → campi del lead (f:), colonne esistenti (c:) o nuove colonne (+). */
export function mapHeads(H, rows) {
  const used = new Set(), h = H.map(x => norm(x).replace(/\s+/g, ' '));
  const map = h.map((x, i) => {
    const has = rows.some(r => String(r[i] ?? '').trim());
    if (!x && !has) return '';
    const c = L.cols().find(k => norm(k.n) === x);
    // «Sito web» con indirizzi dentro è il sito, non il giudizio sul sito.
    const url = rows.filter(r => /^(https?:|www\.)|\.[a-z]{2,}(\/|$)/i.test(String(r[i] ?? '').trim())).length;
    if ((!c || c.id === 'sito') && url > rows.length / 3 && !/mail|pec/.test(x) && !used.has('f:web')) { used.add('f:web'); return 'f:web'; }
    if (c && !used.has('c:' + c.id)) { used.add('c:' + c.id); return 'c:' + c.id; }
    return null;
  });
  for (const [t, words] of Object.entries(HEADS)) {
    const key = (LF.some(f => f[0] === t) ? 'f:' : 'c:') + t; if (used.has(key)) continue;
    for (const w of words) { const i = h.findIndex((x, j) => map[j] === null && x === w); if (i >= 0) { map[i] = key; used.add(key); break; } }
  }
  return map.map((x, i) => x === null ? (rows.some(r => String(r[i] ?? '').trim()) ? '+' : '') : x);
}
/** Tipo di una colonna nuova, guardando i valori. */
export function guessCol(n, vals) {
  const v = vals.map(x => String(x ?? '').trim()).filter(Boolean), u = [...new Set(v)];
  if (u.length && u.every(x => /^(s[iì]|no)$/i.test(x))) return { n, t: 'bool' };
  if (u.length > 1 && u.length <= 8 && v.length >= u.length * 2 && u.every(x => x.length <= 40)) return { n, t: 'sel', o: u.sort((a, b) => a.localeCompare(b, 'it', { numeric: true })) };
  return { n, t: 'txt' };
}
const headRow = rows => { const f = r => (r || []).filter(x => String(x).trim()).length, m = Math.max(0, ...rows.slice(0, 30).map(f)), i = rows.slice(0, 10).findIndex(r => f(r) >= Math.max(1, Math.ceil(m * 0.6))); return i < 0 ? 0 : i; };
async function importSheet(c) {
  const [f] = await pickFile('.xlsx,.xlsm,.csv,.txt,text/csv'); if (!f) return;
  let T;
  try { T = (await readTable(f)).filter(s => s.rows.length); if (!T.length) throw new Error('Il file è vuoto.'); } catch (e) { return toastErr(e); }
  const I = { si: 0, use: {} };
  const load = () => { I.rows = T[I.si].rows; I.h = headRow(I.rows); I.H = I.rows[I.h].map((x, i) => String(x || '').trim() || `Colonna ${i + 1}`); I.R = I.rows.slice(I.h + 1); I.map = mapHeads(I.rows[I.h], I.R); I.use = {}; };
  load();
  const parse = () => I.R.map(r => {
    const o = { v: {}, neu: {} };
    I.map.forEach((m, i) => { const x = String(r[i] ?? '').trim(); if (!m || !x) return; if (m === '+') o.neu[i] = x; else if (m.startsWith('f:')) { if (!o[m.slice(2)]) o[m.slice(2)] = x; } else o.v[m.slice(2)] = fit(L.col(m.slice(2)), x); });
    return o;
  }).filter(o => o.n);
  const view = s => {
    const P = parse(), F0 = L.finder(), here = new Set(L.rowsOf(c.id).map(r => r.ref)), kn = [], cf = [];
    let dup = 0;
    for (const o of P) { const h = F0.find(o); if (!h) continue; if (here.has(h.l.id)) dup++; else kn.push([o, h]); for (const [k, x] of Object.entries(o.v)) { const y = (h.l.d.v || {})[k]; if (y && y.x !== '' && norm(y.x) !== norm(x)) cf.push({ l: h.l, k, x, y }); } }
    I.P = P; I.cf = cf;
    $('#liB', s).innerHTML = `${T.length > 1 ? F('Foglio', `<select class="field-in" id="liS">${op(T.map((t, i) => [i, t.name]), I.si)}</select>`) : ''}
      <p><b>${P.length}</b> ${P.length === 1 ? 'azienda' : 'aziende'} nel file: ${N(P.length - kn.length - dup, "nuova", "nuove")}, ${N(kn.length, "già lavorata", "già lavorate")}${dup ? `, ${dup} già in questa campagna` : ''}.${I.R.length - P.length ? ` ${N(I.R.length - P.length, 'riga senza nome saltata', 'righe senza nome saltate')}.` : ''}</p>
      ${kn.length ? `<p class="muted">${esc(kn.slice(0, 5).map(([o, h]) => `${h.l.d.n} (${h.by})`).join(', '))}${kn.length > 5 ? ` e altre ${kn.length - 5}` : ''}: arrivano con i dati già raccolti.</p>` : ''}
      ${cf.length ? `<p class="flab">Valori diversi dai nostri</p><div class="ctools"><button type="button" class="btn ghost small" data-all-use="0">Tieni tutti i nostri</button><button type="button" class="btn ghost small" data-all-use="1">Usa tutti quelli del file</button></div><div class="lgql">${cf.slice(0, 200).map((x, i) => `<div class="lghr"><span class="cmid"><b>${esc(x.l.d.n)}</b><small>${esc(L.col(x.k).n)}</small></span><select class="field-in" data-cf="${i}">${op([['0', `Nostro: ${x.y.x} (${fdate(x.y.d)})`], ['1', `File: ${x.x}`]], I.use[x.l.id + '|' + x.k] ? '1' : '0')}</select></div>`).join('')}</div>` : ''}
      <details class="lgdet" ${I.map.includes('f:n') ? '' : 'open'}><summary>Colonne del file (${I.map.filter(x => x === '+').length} nuove)</summary><div class="cimap">${I.H.map((h, i) => `<label class="cimrow"><span><b>${esc(h)}</b><small>${esc(I.R.slice(0, 3).map(r => r[i]).filter(Boolean).join(' · ').slice(0, 80))}</small></span><select class="field-in" data-mp="${i}">${op([['', 'Non importare'], ['+', 'Nuova colonna'], ...LF.map(([k, t]) => ['f:' + k, t]), ...L.cols().map(k => ['c:' + k.id, 'Colonna: ' + k.n])], I.map[i])}</select></label>`).join('')}</div></details>`;
  };
  const s = form('Importa ' + f.name, '<div id="liB"></div>', 'Importa', async (x, fail) => {
    if (!I.map.includes('f:n')) { fail('Indica quale colonna contiene il nome dell\'azienda.'); return false; }
    if (!I.P.length) { fail('Nessuna azienda da importare.'); return false; }
    if (I.P.length > 5000) { fail('Al massimo 5000 righe per volta.'); return false; }
    // Colonne nuove: entrano nell'elenco comune e nella campagna.
    const ids = {};
    for (let i = 0; i < I.map.length; i++) if (I.map[i] === '+') { const g = guessCol(I.H[i], I.R.map(r => r[i])); const ex = L.cols().find(k => norm(k.n) === norm(g.n)); ids[i] = ex ? ex.id : await L.newCol(g); }
    const cc = L.camp(c.id), add = [...Object.values(ids), ...I.map.filter(y => y.startsWith('c:')).map(y => y.slice(2))].filter((k, i, a) => !(cc.d.cols || []).includes(k) && a.indexOf(k) === i);
    const F1 = L.finder();
    const list = I.P.map(o => { const h = F1.find(o); return { ...o, v: { ...o.v, ...Object.fromEntries(Object.entries(o.neu).map(([i, y]) => [ids[i], fit(L.col(ids[i]), y)])) }, use: h ? Object.fromEntries(Object.keys(o.v).filter(k => I.use[h.l.id + '|' + k]).map(k => [k, true])) : {} }; });
    if (add.length) await L.saveCamp(c.id, { cols: [...(cc.d.cols || []), ...add] }, cc.acl);
    const r = await L.addLeads(L.camp(c.id), list, { im: true });
    let note = '';
    try { await storeFile(L.camp(c.id), f, `${r.nuovi} nuovi, ${r.noti} già lavorati`); } catch (e) { note = ' Il file non è stato archiviato: ' + (e.message || e); }
    toast(r.errors.length ? `${r.errors.length} righe non salvate. ${r.errors[0].error}` : `Importati ${N(r.nuovi, 'lead nuovo', 'lead nuovi')} e ${r.noti} già lavorati.${note}`, null, null, note ? 9000 : 4500);
  }, { wide: true });
  s.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'liS') { I.si = +t.value; load(); view(s); }
    if (t.dataset.mp !== undefined) { const v = t.value; if (v.length > 1) I.map = I.map.map((m, i) => m === v && i !== +t.dataset.mp ? '' : m); I.map[+t.dataset.mp] = v; view(s); $('.lgdet', s).open = true; }
    if (t.dataset.cf !== undefined) { const x = I.cf[+t.dataset.cf]; I.use[x.l.id + '|' + x.k] = t.value === '1'; }
  });
  s.addEventListener('click', e => { const b = e.target.closest('[data-all-use]'); if (b) { for (const x of I.cf) I.use[x.l.id + '|' + x.k] = b.dataset.allUse === '1'; view(s); } });
  view(s);
}

// ---------- file archiviati (cifrati) ----------
const MAXF = 2 * 1024 * 1024;
async function storeFile(c, f, info = '') {
  if (f.size > MAXF) throw new Error('supera i 2 MB.');
  const id = 'cf-' + uuid(), r = await sPutRaw([{ id, kind: 'cfile', parent: c.id, d: { n: f.name, b: b64(await f.arrayBuffer()) } }]);
  if (r[0].error) throw new Error('salvataggio non riuscito.');
  const m = { id, n: f.name, s: f.size, d: todayIso(), by: myId(), i: info };
  const x = await L.mutate([{ id: c.id, fn: y => { y.d.files = [...(y.d.files || []).filter(z => z.id !== id), m]; } }]);
  if (x.errors.length) throw new Error(x.errors[0].error);
}
async function archive(c) {
  const [f] = await pickFile('*/*'); if (!f) return;
  try { await storeFile(c, f); toast('File archiviato.'); } catch (e) { toast('File non archiviato: ' + (e.message || e)); }
  draw();
}
async function getFile(c, id) {
  try { const d = await sFetch(id); download(d.n, unb64(d.b)); } catch (e) { toastErr(e); }
}

// ---------- cruscotto degli scarti ----------
export function renderDiscards(el, force) {
  confEl = el;
  if (!el._bound) {
    el._bound = true;
    el.addEventListener('change', e => { const id = e.target.dataset.off; if (id) { if (e.target.checked) U.off.delete(id); else U.off.add(id); draw(); } });
    el.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      const R = L.proposals().map(x => x.r).filter(r => !U.off.has(r.id)); U.off.clear();
      if (a === 'ok') run(L.discard(R), r => `${N(r.ok, 'scarto confermato', 'scarti confermati')}.`);
      if (a === 'no') run(L.reopen(R, true), r => `${N(r.ok, 'lead rimandato', 'lead rimandati')} in analisi.`);
    });
  }
  const sig = ver + '|' + ro(); if (!force && el._sig === sig) return; el._sig = sig;
  const P = L.proposals(), n = P.filter(x => !U.off.has(x.r.id)).length, sc = $('.scroll', el)?.scrollTop || 0;
  const by = [...new Set(P.map(x => x.r.d.why))].map(w => `${w} ${P.filter(x => x.r.d.why === w).length}`).join(' · ');
  el.innerHTML = `<div class="scroll"><div class="cpagein"><h2>${ic('archive')}Scarti da confermare<span class="sp"></span>${P.length ? btn('no', `Rimanda in analisi (${n})`, 'ghost', n && !ro() ? '' : 'disabled') + btn('ok', n === P.length ? `Conferma tutti (${n})` : `Conferma (${n})`, 'primary', n && !ro() ? '' : 'disabled') : ''}</h2>
    ${P.length ? `<p class="muted">Proposte da tutte le campagne aperte. ${esc(by)}</p>` : '<div class="empty"><b>Nessuno scarto da confermare</b>Qui arrivano le proposte degli agenti, con il motivo.</div>'}
    ${P.map(({ c, r }) => { const l = L.leadOf(r).d, v = L.campCols(c).filter(k => !L.CONTACT.includes(k.id) && L.txt(c, r, k.id)).map(k => `${k.n}: ${L.txt(c, r, k.id)}`).join(' · '); return `<label class="ccard lgdis"><input type="checkbox" data-off="${r.id}" id="lo-${r.id}" ${U.off.has(r.id) ? '' : 'checked'}><span><b>${esc(l.n)}</b> <span class="muted">${esc([l.city, l.web].filter(Boolean).join(' · '))}</span><span class="lgl"><span class="lgst x">${esc(r.d.why)}</span>${r.d.re ? `<span>Riprova dal ${fdate(r.d.re)}</span>` : ''}<span class="muted">${r.d.ai ? 'Proposto dall\'AI' : 'Proposto da ' + esc(name(r.d.by))} il ${fdate(r.d.pd)}, da «${esc(c.d.t)}»</span></span>${v ? `<small class="muted">${esc(v)}</small>` : ''}</span></label>`; }).join('')}</div></div>`;
  if (sc) $('.scroll', el).scrollTop = sc;
}

// ---------- prospect nella rubrica e in Oggi ----------
coBadges.push({ sig: () => L.myProspects().map(r => r.id + !!r.d.hit).join(), html: c => (c.d.leads || []).length && L.toContact(c) ? '<span class="cbadge" title="Prospect da una campagna, ancora senza contatti">da contattare</span>' : '' });
coSections.push({
  id: 'campagna', top: true,
  sig: c => JSON.stringify(L.rowsOfCo(c).map(r => [r.id, r.rev, r.d.hit, L.leadOf(r).rev])),
  render(el, c) {
    if (!el) return;
    el.innerHTML = L.rowsOfCo(c).map(r => {
      const k = L.camp(r.parent); if (!k) return '';
      const v = L.campCols(k).filter(x => !L.CONTACT.includes(x.id) && L.txt(k, r, x.id));
      return `<h4>Dalla campagna «${esc(k.d.t)}» ${r.d.hit ? '' : '<span class="cbadge">da contattare</span><button class="linkbtn needs-net" data-hit>Registra il primo contatto</button>'}</h4><p class="muted">Qualificato il ${fdate(r.d.qd)}${r.d.an ? ', analizzato da ' + esc(name(r.d.an)) : ''}${r.d.hit ? ' · ' + esc(hitText(r)) : ''}</p>${v.length ? `<div class="lgan">${v.map(x => `<span><small>${esc(x.n)}</small>${esc(L.txt(k, r, x.id))}${srcLink(L.val(k, r, x.id))}</span>`).join('')}</div>` : ''}`;
    }).join('');
    if (!el._b) { el._b = true; el.addEventListener('click', e => { if (e.target.closest('[data-hit]')) { e.stopPropagation(); newAppt({ co: el.closest('.cdet')._id, type: 'tel', title: 'Primo contatto', st: 'done', time: new Date().toTimeString().slice(0, 5), dur: 15 }); } }); }
  },
});
extraToday.push({
  sig: () => L.myProspects().filter(r => !r.d.hit).length + ':' + L.proposals().length,
  kpi: () => { const n = L.myProspects().filter(r => !r.d.hit && r.d.got).length; return n ? `<button class="ckpi ckpib" data-go="aziende"><small>Prospect da contattare</small><b>${n}</b><span>dalle campagne</span></button>` : ''; },
});

export const when = () => !!crmInfo();
export const whenDis = () => L.canCreate() && L.camps().some(L.manages);
export const nDis = () => L.proposals().length;
/** Con la griglia aperta si vedono in pochi secondi le righe prese dai colleghi. */
setInterval(() => { if (!document.hidden && ready() && !S.offline && app.R && app.R.view === 'crm' && ['lead', 'scarti'].includes(app.R.cv)) pull().catch(() => {}); }, 7000);
