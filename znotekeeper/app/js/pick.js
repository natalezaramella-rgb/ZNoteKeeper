// 3.17.0: scelta di persone e aziende dalla rubrica unica (people.js), uguale in Riunioni, Attività e Progetti.
// - companyInput(): suggerimenti delle aziende già memorizzate mentre scrivi.
// - personInput(): suggerimenti delle persone (nome, azienda, email); «Nuova persona «xyz»» apre il pop-up
//   con nome, email e azienda e la salva in rubrica (e nel CRM, con la sua azienda).
// - personDialog(): il pop-up, su un livello suo: si apre anche sopra un altro foglio senza chiuderlo.
import { ic } from './icons.js';
import { esc, toast } from './ui.js';
import * as store from './store.js';
import * as people from './people.js';

export const ME = people.ME;
const norm = people.norm;
const COLS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6'];
export const colorOf = n => `var(${COLS[[...String(n)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLS.length]})`;
export const ini = n => n === ME ? 'IO' : String(n).split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
export const okMail = v => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(v || '').trim());
const words = v => norm(v).split(/[\s@.,;()\-]+/).filter(Boolean);
const hits = (k, ...vals) => vals.some(v => v && (norm(v).startsWith(k) || words(v).some(w => w.startsWith(k))));

export function hlt(v, q) {
  const k = norm(q).trim(); v = String(v || '');
  if (!k || !v) return esc(v);
  const lv = norm(v); let i = lv.startsWith(k) ? 0 : -1;
  if (i < 0) { const mm = lv.match(new RegExp('[\\s@.]' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); i = mm ? mm.index + 1 : lv.indexOf(k); }
  return i < 0 ? esc(v) : esc(v.slice(0, i)) + '<mark>' + esc(v.slice(i, i + k.length)) + '</mark>' + esc(v.slice(i + k.length));
}

// ---------- tendina di suggerimenti sotto un campo ----------
let BOX = null;
function hide() { if (BOX) { BOX.remove(); BOX = null; } }
window.addEventListener('resize', hide);
document.addEventListener('scroll', e => { if (BOX && !(e.target.closest && e.target.closest('.pksug'))) hide(); }, true);

/**
 * Lega a un campo una tendina. rows(q) → [{ html, pick }] (pick: funzione chiamata alla scelta).
 * enter(q) è chiamata con Invio quando nessuna riga è evidenziata.
 */
function suggest(input, { rows, enter, minLen = 1 }) {
  const show = () => {
    const q = input.value;
    const list = q.trim().length >= minLen ? rows(q) : [];
    if (!list.length) { hide(); return; }
    if (!BOX || BOX._in !== input) {
      hide();
      BOX = document.createElement('div'); BOX.className = 'msug pksug'; BOX.setAttribute('role', 'listbox'); BOX._in = input;
      document.body.appendChild(BOX);
      BOX.addEventListener('pointerdown', e => e.preventDefault());
      BOX.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b || !BOX) return; const r = BOX._rows[+b.dataset.i]; hide(); r.pick(); });
    }
    BOX._rows = list;
    const r = input.getBoundingClientRect();
    const w = Math.min(Math.max(r.width, 300), 400, window.innerWidth - 16);
    BOX.style.width = w + 'px';
    BOX.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    const below = window.innerHeight - r.bottom;
    if (below < 240 && r.top > below) { BOX.style.top = ''; BOX.style.bottom = (window.innerHeight - r.top + 4) + 'px'; } else { BOX.style.bottom = ''; BOX.style.top = (r.bottom + 4) + 'px'; }
    BOX.innerHTML = list.map((x, i) => `<button type="button" data-i="${i}" class="${i === 0 ? 'on' : ''} ${x.cls || ''}" role="option">${x.html}</button>`).join('');
  };
  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', show);
  input.addEventListener('focus', () => { if (input.value.trim()) show(); });
  input.addEventListener('blur', () => setTimeout(() => { if (BOX && BOX._in === input) hide(); }, 150));
  input.addEventListener('keydown', e => {
    const btns = BOX && BOX._in === input ? [...BOX.querySelectorAll('button')] : [];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && btns.length) {
      e.preventDefault();
      let i = btns.findIndex(b => b.classList.contains('on'));
      i = (i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
      btns.forEach((b, j) => b.classList.toggle('on', j === i));
      btns[i].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Escape' && btns.length) { e.preventDefault(); e.stopPropagation(); hide(); return; }
    if (e.key === 'Enter') {
      const on = btns.find(b => b.classList.contains('on'));
      if (on) { e.preventDefault(); e.stopPropagation(); const r = BOX._rows[+on.dataset.i]; hide(); r.pick(); return; }
      if (enter) { e.preventDefault(); e.stopPropagation(); hide(); enter(input.value); }
    }
  });
  return { hide, refresh: show };
}

// ---------- aziende ----------
/** Suggerisce le aziende già memorizzate (tutte: clienti, prospect, rubrica…). onPick(nome) facoltativo. */
export function companyInput(input, { onPick = null } = {}) {
  return suggest(input, {
    rows: q => {
      const k = norm(q).trim();
      const list = people.companies().filter(c => c.d.name && hits(k, c.d.name, c.d.city)).slice(0, 8);
      const exact = list.some(c => norm(c.d.name) === k);
      return [
        ...list.map(c => ({ pick: () => { input.value = c.d.name; input.dispatchEvent(new Event('change', { bubbles: true })); if (onPick) onPick(c.d.name); }, html: `<span class="mav sq" style="background:${colorOf(c.d.name)};border-radius:7px">${esc(ini(c.d.name))}</span><b>${hlt(c.d.name, q)}</b><small>${esc([people.relLabel(people.relOf(c)), c.d.city, people.peopleOf(c.id).length ? (people.peopleOf(c.id).length === 1 ? '1 persona' : people.peopleOf(c.id).length + ' persone') : ''].filter(Boolean).join(' · '))}</small>` })),
        ...(exact || !list.length ? [] : [{ cls: 'pnewb', pick: () => { if (onPick) onPick(input.value.trim()); }, html: `<span class="ico">${ic('plus', 'sm')}</span><b>Nuova azienda «${esc(q.trim())}»</b><small>Resta memorizzata per le prossime volte</small>` }]),
      ];
    },
  });
}

// ---------- persone ----------
/**
 * Campo per scegliere una persona. onPick(nome) riceve un nome della rubrica (o «Io»).
 * Un nome nuovo apre il pop-up con email e azienda e poi la sceglie.
 */
export function personInput(input, { onPick, exclude = () => new Set(), allowMe = true } = {}) {
  const pickNew = q => personDialog({ name: q.trim() }).then(n => { if (n) onPick(n); else input.focus(); });
  const choose = n => { input.value = ''; onPick(people.canon(n)); };
  return suggest(input, {
    rows: q => {
      const k = norm(q).trim(); if (!k) return [];
      const ex = exclude();
      const names = [...(allowMe ? [ME] : []), ...people.knownNames()].filter(n => !ex.has(n));
      const list = names.filter(n => n === ME ? 'io'.startsWith(k) : hits(k, n, people.coOfName(n), people.mailOfName(n)))
        .sort((a, b) => Number(!norm(b).startsWith(k)) - Number(!norm(a).startsWith(k)) || a.localeCompare(b, 'it')).slice(0, 8);
      const exact = [ME, ...people.knownNames()].some(n => norm(n) === k);
      return [
        ...list.map(n => ({ pick: () => choose(n), html: `<span class="mav" style="background:${colorOf(n)}">${esc(ini(n))}</span><b>${n === ME ? 'Io' : hlt(n, q)}</b><small>${n === ME ? 'tu' : [people.coOfName(n) ? hlt(people.coOfName(n), q) : '', people.mailOfName(n) ? hlt(people.mailOfName(n), q) : '<i>senza email</i>'].filter(Boolean).join(' · ')}</small>` })),
        ...(exact ? [] : [{ cls: 'pnewb', pick: () => { input.value = ''; pickNew(q); }, html: `<span class="ico">${ic('plus', 'sm')}</span><b>Nuova persona «${esc(q.trim())}»</b><small>Aggiungi email e azienda: resta in rubrica</small>` }]),
      ];
    },
    enter: q => {
      const v = q.trim(); if (!v) return;
      if (norm(v) === 'io' && allowMe) return choose(ME);
      const ex = people.knownNames().find(n => norm(n) === norm(v));
      if (ex) return choose(ex);
      input.value = ''; pickNew(v);
    },
  });
}

/**
 * Pop-up persona (nome, email, azienda): crea o aggiorna il contatto in rubrica. Risolve con il nome salvato, o null.
 * Ha un livello suo (non usa il foglio dell'app), così non chiude il foglio da cui è aperto.
 */
export function personDialog({ name = '' } = {}) {
  return new Promise(res => {
    const known = name && people.findContact(name);
    const wrap = document.createElement('div');
    wrap.className = 'pklayer';
    wrap.innerHTML = `<div class="backdrop" data-x></div><div class="sheet" role="dialog" aria-modal="true" aria-label="${known ? 'Persona' : 'Nuova persona'}"><div class="grab"></div>
      <form class="mpform" autocomplete="off">
        <h3 class="mph3">${known ? `<span class="mav" style="background:${colorOf(name)}">${esc(ini(name))}</span>` : ic('plus')}<span>${known ? esc(name) : 'Nuova persona'}</span></h3>
        <label class="flab" for="pkN">Nome e cognome *</label><input class="field-in" id="pkN" value="${esc(name)}" placeholder="es. Marta Bianchi" required>
        <label class="flab" for="pkE">Email</label><input class="field-in" id="pkE" type="email" inputmode="email" value="${esc(known ? known.d.email || '' : '')}" placeholder="facoltativa">
        <label class="flab" for="pkA">Azienda</label><input class="field-in" id="pkA" value="${esc(known ? people.firstCo(known) : '')}" placeholder="facoltativa: scrivi le prime lettere">
        <p class="muted mfhint">Resta salvata (cifrata) in rubrica e nel CRM: la ritrovi in Riunioni, Attività e Progetti scrivendo le prime lettere del nome, dell’azienda o dell’email. Un’azienda nuova entra nel CRM come «Rubrica», non come cliente o prospect.</p>
        <div class="row-end mfrow"><span class="grow"></span><button type="button" class="btn ghost" data-x>Annulla</button><button type="submit" class="btn primary needs-net">${known ? 'Salva' : 'Aggiungi'}</button></div>
      </form></div>`;
    // Accanto a #overlay, dentro l'app: prende gli stessi stili del foglio (centrato su PC).
    const ov = document.getElementById('overlay');
    ((ov && ov.parentElement) || document.body).appendChild(wrap);
    const N = wrap.querySelector('#pkN'), E = wrap.querySelector('#pkE'), A = wrap.querySelector('#pkA');
    companyInput(A);
    setTimeout(() => (name ? E : N).focus(), 60);
    let done = false;
    const close = v => { if (done) return; done = true; hide(); wrap.remove(); res(v); };
    wrap.addEventListener('click', e => { if (e.target.closest('[data-x]')) close(null); });
    wrap.addEventListener('keydown', e => { if (e.key === 'Escape' && !BOX) { e.preventDefault(); close(null); } e.stopPropagation(); });
    wrap.querySelector('form').addEventListener('submit', ev => {
      ev.preventDefault();
      const n = N.value.trim();
      if (!n) { N.classList.add('bad'); N.focus(); return; }
      const em = E.value.trim();
      if (em && !okMail(em)) { E.classList.add('bad'); E.focus(); toast('Indirizzo email non valido.'); return; }
      if (!store.canWrite()) { close(null); return; }
      const dup = !known && people.findContact(n);
      if (dup) people.savePerson(dup.d.name, dup.d.name, em || dup.d.email || '', A.value.trim() || people.firstCo(dup));
      else people.savePerson(known ? name : null, n, em, A.value.trim());
      if ((store.settings().contactsDel || []).includes(n)) store.update('settings', d => { d.contactsDel = (d.contactsDel || []).filter(x => x !== n); });
      const out = dup ? dup.d.name : n;
      // 3.25.0: le stesse persone scritte con maiuscole o accenti diversi prendono il nome della rubrica.
      try { people.canonRefs(); } catch (e2) { console.warn(e2); }
      toast(dup ? `${out} era già in rubrica: dati aggiornati` : `${out} salvato in rubrica`);
      close(out);
    });
  });
}

/** Chip delle persone assegnate, con × per toglierle. */
export function respChips(list, { ro = false, attr = 'data-rmresp' } = {}) {
  return (list || []).map((n, i) => `<span class="mchip rp" title="${esc(n === ME ? 'Io' : [n, people.coOfName(n), people.mailOfName(n)].filter(Boolean).join(' · '))}"><span class="mav sm" style="background:${colorOf(n)}">${esc(ini(n))}</span>${esc(n)}${ro ? '' : `<button type="button" class="rx needs-net" ${attr}="${i}" aria-label="Togli ${esc(n)}">×</button>`}</span>`).join('');
}
