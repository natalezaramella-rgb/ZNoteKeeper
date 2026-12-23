// Importazione di un blocco appunti OneNote nel Diario (3.22.0).
// Il file .zip lo crea lo script tools/onenote-esporta.ps1 sul PC Windows (OneNote desktop, interfaccia COM):
//   onenote.xml        struttura del blocco (gruppi di sezioni, sezioni, pagine con pageLevel)
//   pages/pN.xml       contenuto di ogni pagina (XML di OneNote, immagini in base64)
//   files/fN           file allegati alle pagine; files/inkN.json tratti dei disegni a mano; files/pN.pdf pagina in PDF
// Tutto si cifra qui nel browser, come ogni altro dato: il server riceve solo elementi cifrati.
import * as store from './store.js';
import { uuid } from './crypto.js';
import { $, sheet, closeOverlay, toast, pickFile, choose, esc } from './ui.js';
import { htmlToMd } from './md.js';
import { notebooks, nextSortIn, title as nodeTitle } from './struct.js';
import { SHEET_W, SHEET_H } from './draw.js';
import { MAX_ATT } from './attach.js';

// ---------- lettura dello ZIP (stored e deflate) ----------
const td8 = new TextDecoder();
export async function readZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Il file non è un archivio .zip valido.');
  let count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const u64 = o => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;
  // ZIP64 (oltre 65.535 voci o 4 GB): i valori veri stanno nel record «zip64 end of central directory».
  if ((count === 0xFFFF || p === 0xFFFFFFFF) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = u64(eocd - 12);
    if (dv.getUint32(z, true) === 0x06064b50) { count = u64(z + 32); p = u64(z + 48); }
  }
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    let csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    let off = dv.getUint32(p + 42, true);
    if (csize === 0xFFFFFFFF || usize === 0xFFFFFFFF || off === 0xFFFFFFFF) {
      let x = p + 46 + nl;
      const end = x + xl;
      while (x + 4 <= end) {
        const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (usize === 0xFFFFFFFF) { usize = u64(q); q += 8; }
          if (csize === 0xFFFFFFFF) { csize = u64(q); q += 8; }
          if (off === 0xFFFFFFFF) { off = u64(q); }
          break;
        }
        x += 4 + len;
      }
    }
    const name = td8.decode(buf.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');
    entries.set(name, { method, csize, off });
    p += 46 + nl + xl + cl;
  }
  const bytes = async name => {
    const e = entries.get(String(name || '').replace(/\\/g, '/'));
    if (!e) return null;
    const lnl = dv.getUint16(e.off + 26, true), lxl = dv.getUint16(e.off + 28, true);
    const data = buf.subarray(e.off + 30 + lnl + lxl, e.off + 30 + lnl + lxl + e.csize);
    if (e.method === 0) return data;
    if (e.method !== 8) throw new Error('Compressione non supportata nel file .zip.');
    const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(ds).arrayBuffer());
  };
  const text = async name => { const b = await bytes(name); return b ? td8.decode(b) : null; };
  return { entries, bytes, text };
}

// ---------- XML di OneNote ----------
const kids = (el, name) => el ? [...el.children].filter(c => !name || (Array.isArray(name) ? name.includes(c.localName) : c.localName === name)) : [];
const kid = (el, name) => kids(el, name)[0] || null;
const attr = (el, a) => (el && el.getAttribute(a)) || '';
const isTrue = v => v === 'true';
const inBin = el => isTrue(attr(el, 'isRecycleBin')) || isTrue(attr(el, 'isInRecycleBin')) || isTrue(attr(el, 'isDeletedPages'));
const plain = html => { const d = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html'); return (d.body.textContent || '').replace(/\s+/g, ' ').trim(); };

// Colori di OneNote → classi di ZNoteKeeper (evidenziatore hl-*, colore testo tc-*).
let cx = null;
function rgb(css) {
  if (!css) return null;
  if (!cx) cx = document.createElement('canvas').getContext('2d');
  cx.fillStyle = '#000001'; cx.fillStyle = css.trim();
  const v = cx.fillStyle;
  if (v === '#000001' || !/^#[0-9a-f]{6}$/i.test(v)) return null;
  return [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16));
}
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l };
}
export function hlKey(css) {
  const c = rgb(css); if (!c) return null;
  const { h, s, l } = hsl(c);
  if (s < 0.15 || l > 0.97 || l < 0.08) return null;
  if (h < 25 || h >= 345) return h < 15 || h >= 345 ? (l > 0.7 ? 'p' : 'o') : 'o';
  if (h < 45) return 'o';
  if (h < 70) return 'y';
  if (h < 160) return 'g';
  if (h < 260) return 'b';
  return 'p';
}
export function tcKey(css) {
  const c = rgb(css); if (!c) return null;
  const { h, s, l } = hsl(c);
  if (s < 0.2 || l < 0.12 || l > 0.92) return (s < 0.2 && l > 0.3 && l < 0.8) ? 'm' : null;
  if (h < 15 || h >= 340) return 'r';
  if (h < 50) return 'o';
  if (h < 70) return 'o';
  if (h < 170) return 'g';
  if (h < 255) return 'b';
  return 'v';
}
const escA = s => esc(String(s || '')).replace(/"/g, '&quot;');
function styleWrap(style, inner) {
  if (!style || !inner) return inner;
  const st = {};
  for (const part of String(style).split(';')) { const i = part.indexOf(':'); if (i > 0) st[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim(); }
  let out = inner;
  if (/bold|[6-9]00/.test(st['font-weight'] || '')) out = `<b>${out}</b>`;
  if (/italic/.test(st['font-style'] || '')) out = `<i>${out}</i>`;
  if (/line-through/.test(st['text-decoration'] || '')) out = `<s>${out}</s>`;
  const fg = tcKey(st.color);
  if (fg) out = `<span class="tc-${fg}">${out}</span>`;
  const bg = hlKey(st.background || st['background-color']);
  if (bg) out = `<mark class="hl-${bg}">${out}</mark>`;
  return out;
}
/** Testo di un <one:T> (HTML ridotto di OneNote) → HTML sicuro con sole formattazioni conosciute. */
export function tHtml(t) {
  const d = new DOMParser().parseFromString(`<body>${t.textContent || ''}</body>`, 'text/html');
  const walk = n => {
    if (n.nodeType === 3) return esc(n.textContent).replace(/\n/g, '<br>');
    if (n.nodeType !== 1) return '';
    const tag = n.nodeName;
    if (tag === 'BR') return '<br>';
    let inner = [...n.childNodes].map(walk).join('');
    if (tag === 'A') {
      const href = n.getAttribute('href') || '';
      if (/^(https?:|mailto:|tel:)/i.test(href)) return `<a href="${escA(href)}">${inner || esc(href)}</a>`;
      if (/^onenote:/i.test(href)) return inner; // collegamento a un'altra pagina di OneNote: resta il testo
      return inner;
    }
    if (tag === 'B' || tag === 'STRONG') inner = `<b>${inner}</b>`;
    else if (tag === 'I' || tag === 'EM') inner = `<i>${inner}</i>`;
    else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') inner = `<s>${inner}</s>`;
    return styleWrap(n.getAttribute('style'), inner);
  };
  return styleWrap(attr(t, 'style'), [...d.body.childNodes].map(walk).join(''));
}

// ---------- pagina → HTML (poi Markdown con lo stesso convertitore dell'editor) ----------
const CHECK_SYMBOLS = new Set(['3']);
const pos = el => { const p = kid(el, 'Position'); return p ? [parseFloat(attr(p, 'y')) || 0, parseFloat(attr(p, 'x')) || 0] : [0, 0]; };
const BLOCK_RE = /^<(p|h[1-6]|ul|ol|table|blockquote|pre|hr|div)\b/;

/**
 * Converte il documento XML di una pagina. `io` fa il lavoro asincrono (immagini, file, disegni):
 *   io.image(base64, format, alt) → '<img …>' o ''
 *   io.file(el) → '<a …>' o ''
 *   io.ink(el)  → '<img …>' o ''
 */
export async function pageHtml(doc, io) {
  const page = doc.documentElement;
  const qs = new Map(), tags = new Map();
  for (const q of kids(page, 'QuickStyleDef')) qs.set(attr(q, 'index'), attr(q, 'name'));
  for (const t of kids(page, 'TagDef')) tags.set(attr(t, 'index'), { name: attr(t, 'name'), symbol: attr(t, 'symbol'), type: attr(t, 'type') });
  const isCheck = tg => {
    const def = tags.get(attr(tg, 'index')) || {};
    return tg.hasAttribute('completed') && (CHECK_SYMBOLS.has(def.symbol) || /to.?do|da fare|discut|pianific|chiam|call|planner|outlook|task/i.test(def.name || ''));
  };

  // Scrittura a mano: il testo riconosciuto da OneNote (la pagina com'era può restare nel PDF allegato, se scelto).
  const inkText = el => {
    const words = el.localName === 'InkWord' ? [el] : [...el.getElementsByTagName('*')].filter(x => x.localName === 'InkWord');
    const t = words.map(w => attr(w, 'recognizedText')).filter(Boolean).join(' ').trim();
    return t ? esc(t) + ' ' : '';
  };
  // Note scritte a mano salvate da OneNote come disegni: la trascrizione fatta dallo script (znkText).
  const drawnText = el => attr(el, 'znkText').split('\n').map(x => x.trim()).filter(Boolean).map(x => esc(x)).join('<br>');
  // Disegni a mano: tutti quelli della pagina in un solo disegno, dove compare il primo.
  const inkEls = [...page.getElementsByTagName('*')].filter(x => x.localName === 'InkDrawing' && x.getAttribute('znkInk'));
  let inkDone = false;
  const inkOnce = async () => {
    if (inkDone || !inkEls.length) return '';
    inkDone = true;
    return io.ink(inkEls);
  };
  async function inline(oe) {
    let out = '';
    for (const c of kids(oe)) {
      const n = c.localName;
      if (n === 'T') out += tHtml(c);
      else if (n === 'Image') out += await io.image(c);
      else if (n === 'InsertedFile' || n === 'MediaFile') out += await io.file(c);
      else if (n === 'InkDrawing') out += drawnText(c) + await inkOnce();
      else if (n === 'InkWord' || n === 'InkParagraph') out += inkText(c);
      else if (n === 'Table') out += await table(c);
    }
    return out;
  }
  async function cellInline(cell) {
    const parts = [];
    for (const ch of kids(cell, 'OEChildren')) for (const oe of kids(ch, 'OE')) {
      const s = (await inline(oe)).replace(/<table[\s\S]*<\/table>/g, '');
      if (s) parts.push(s);
      for (const sub of kids(oe, 'OEChildren')) parts.push(await cellInline({ children: [sub] }));
    }
    return parts.filter(Boolean).join('<br>');
  }
  async function table(tb) {
    const rows = kids(tb, 'Row');
    if (!rows.length) return '';
    const cols = Math.max(...rows.map(r => kids(r, 'Cell').length), 1);
    let h = '<table>';
    for (let i = 0; i < rows.length; i++) {
      const cells = kids(rows[i], 'Cell');
      const tag = i === 0 ? 'th' : 'td';
      let tr = '';
      for (let k = 0; k < cols; k++) tr += `<${tag}>${cells[k] ? await cellInline(cells[k]) : ''}</${tag}>`;
      h += i === 0 ? `<thead><tr>${tr}</tr></thead><tbody>` : `<tr>${tr}</tr>`;
    }
    return h + '</tbody></table>';
  }
  const listKind = oe => {
    const tg = kids(oe, 'Tag').find(isCheck);
    if (tg) return { k: 'todo', done: isTrue(attr(tg, 'completed')) };
    const l = kid(oe, 'List');
    if (l) return { k: kid(l, 'Number') ? 'ol' : 'ul' };
    return null;
  };
  const tagPrefix = oe => kids(oe, 'Tag').filter(t => !isCheck(t)).map(t => (tags.get(attr(t, 'index')) || {}).name).filter(Boolean).map(n => `<b>[${esc(n)}]</b> `).join('');
  async function blocks(oech) {
    let out = '', list = null;
    const close = () => { if (list) { out += list.k === 'ol' ? '</ol>' : '</ul>'; list = null; } };
    for (const oe of kids(oech, 'OE')) {
      const lk = listKind(oe);
      let body = tagPrefix(oe) + await inline(oe);
      const nested = [];
      for (const ch of kids(oe, 'OEChildren')) nested.push(await blocks(ch));
      if (lk) {
        const k = lk.k === 'ol' ? 'ol' : 'ul';
        if (!list || list.k !== k || (lk.k === 'todo') !== list.todo) { close(); list = { k, todo: lk.k === 'todo' }; out += k === 'ol' ? '<ol>' : (lk.k === 'todo' ? '<ul class="todo">' : '<ul>'); }
        const cls = lk.k === 'todo' ? ` class="task-item${lk.done ? ' done' : ''}"` : '';
        out += `<li${cls}>${body || '<br>'}${nested.join('')}</li>`;
        continue;
      }
      close();
      const style = (qs.get(attr(oe, 'quickStyleIndex')) || '').toLowerCase();
      const hm = /^h([1-6])$/.exec(style);
      if (!body) { /* solo contenuto annidato */ }
      else if (BLOCK_RE.test(body) && !/^<(p|h[1-6])\b/.test(body)) out += body;
      else if (hm) out += `<h${Math.min(6, +hm[1] + 1)}>${body}</h${Math.min(6, +hm[1] + 1)}>`;
      else if (style === 'code') out += `<pre><code>${plainOf(body)}</code></pre>`;
      else if (style === 'cite' || style === 'quote') out += `<blockquote><p>${body}</p></blockquote>`;
      else out += `<p>${body}</p>`;
      out += nested.join('');
    }
    close();
    return out;
  }
  const plainOf = html => esc(plain(html.replace(/<br>/g, '\n')));

  const parts = kids(page, ['Outline', 'Image', 'InsertedFile', 'MediaFile', 'InkDrawing']).map((el, i) => ({ el, p: pos(el), i }));
  parts.sort((a, b) => (a.p[0] - b.p[0]) || (a.p[1] - b.p[1]) || (a.i - b.i));
  let html = '';
  for (const { el } of parts) {
    const n = el.localName;
    if (n === 'Outline') { for (const ch of kids(el, 'OEChildren')) html += await blocks(ch); }
    else if (n === 'Image') { const s = await io.image(el); if (s) html += `<p>${s}</p>`; }
    else if (n === 'InkDrawing') { const tx = drawnText(el); if (tx) html += `<p>${tx}</p>`; const s = await inkOnce(); if (s) html += `<p>${s}</p>`; }
    else { const s = await io.file(el); if (s) html += `<p>${s}</p>`; }
  }
  const t = kid(page, 'Title');
  const titleText = t ? plain(kids(t, 'OE').map(oe => kids(oe, 'T').map(x => x.textContent).join(' ')).join(' ')) : '';
  return { html, title: titleText || attr(page, 'name') };
}

/** Toglie i punti che non cambiano la forma del tratto (Ramer-Douglas-Peucker). p = [x,y,x,y,…] */
export function simplify(p, tol = 0.3) {
  const n = p.length >> 1;
  if (n < 3) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const st = [[0, n - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, L = dx * dx + dy * dy;
    let far = -1, max = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = p[2 * i] - ax, py = p[2 * i + 1] - ay;
      const t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > max) { max = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; st.push([a, far], [far, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]);
  return out;
}

/** Tratti di un disegno di OneNote (JSON dello script) → disegno di ZNoteKeeper sul foglio 800×1000. */
export function inkToDrawing(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (let i = 0; i + 1 < s.p.length; i += 2) {
    x0 = Math.min(x0, s.p[i]); y0 = Math.min(y0, s.p[i + 1]); x1 = Math.max(x1, s.p[i]); y1 = Math.max(y1, s.p[i + 1]);
  }
  if (x0 === Infinity) return null;
  const M = 24;
  const sc = Math.min((SHEET_W - 2 * M) / Math.max(1, x1 - x0), (SHEET_H - 2 * M) / Math.max(1, y1 - y0), 2);
  const out = [];
  for (const s of strokes) {
    if (!s.p || s.p.length < 2) continue;
    const p = [];
    for (let i = 0; i + 1 < s.p.length; i += 2) p.push(Math.round((M + (s.p[i] - x0) * sc) * 10) / 10, Math.round((M + (s.p[i + 1] - y0) * sc) * 10) / 10);
    const hl = !!s.hl;
    const w = Math.max(1, Math.min(40, (+s.s || 2) * sc));
    out.push({ t: hl ? 'hl' : 'pen', c: /^#[0-9A-F]{6}$/i.test(s.c) ? s.c : '#17211E', s: Math.round((hl ? w / 3 : w) * 10) / 10, p: simplify(p) });
  }
  return out.length ? { v: 1, w: SHEET_W, h: SHEET_H, strokes: out } : null;
}

// ---------- struttura ----------
/**
 * Dal blocco OneNote alla struttura del Diario:
 *  sezione → sezione; gruppo di sezioni → sezione, con le sue sezioni come gruppi
 *  (gruppi di sezioni più interni: gruppi col percorso nel nome); pagina → pagina; sottopagina → nota.
 */
export function planFrom(nb) {
  const sections = [];
  const pagesOf = sec => {
    const out = [];
    for (const p of kids(sec, 'Page')) {
      if (inBin(p)) continue;
      out.push({ name: attr(p, 'name'), file: attr(p, 'znkFile'), level: parseInt(attr(p, 'pageLevel'), 10) || 1, created: attr(p, 'dateTime') });
    }
    return out;
  };
  const lockedOf = sec => isTrue(attr(sec, 'locked')) || isTrue(attr(sec, 'encrypted'));
  let locked = 0;
  for (const el of kids(nb, ['Section', 'SectionGroup'])) {
    if (inBin(el)) continue;
    if (el.localName === 'Section') { if (lockedOf(el)) locked++; sections.push({ name: attr(el, 'name'), color: attr(el, 'color'), pages: pagesOf(el), groups: [] }); continue; }
    const groups = [];
    const walkGroup = (g, prefix) => {
      for (const c of kids(g, ['Section', 'SectionGroup'])) {
        if (inBin(c)) continue;
        if (c.localName === 'Section') { if (lockedOf(c)) locked++; groups.push({ name: prefix + attr(c, 'name'), pages: pagesOf(c) }); }
        else walkGroup(c, prefix + attr(c, 'name') + ' › ');
      }
    };
    walkGroup(el, '');
    sections.push({ name: attr(el, 'name'), color: '', pages: [], groups });
  }
  return { name: attr(nb, 'name') || 'OneNote', sections, locked };
}

const SEC_COLORS = 6;
function secColor(hex, i) {
  const c = rgb(hex);
  if (!c) return (i % SEC_COLORS) + 1;
  const { h, s } = hsl(c);
  if (s < 0.15) return (i % SEC_COLORS) + 1;
  // Ordine indicativo della tavolozza --s1…--s6 (giallo, verde, blu, viola, rosso, arancione).
  if (h < 20 || h >= 330) return 5;
  if (h < 45) return 6;
  if (h < 75) return 1;
  if (h < 170) return 2;
  if (h < 250) return 3;
  return 4;
}

// ---------- importazione ----------
function progress(title) {
  const say = t => { const p = $('#oneProg', el); if (p) p.textContent = t; };
  say.stop = false;
  const el = sheet(`<h3>${esc(title)}</h3><p class="muted" id="oneProg">Preparo…</p><p class="muted" style="font-size:.85em">Non chiudere la pagina finché non ha finito.</p><div class="row-end"><button type="button" class="btn ghost" id="oneStop">Interrompi</button></div>`,
    { onClose: () => { say.stop = true; } });
  $('#oneStop', el).addEventListener('click', e => { say.stop = true; e.target.disabled = true; e.target.textContent = 'Mi fermo…'; });
  return say;
}
const MB = n => (n / 1048576).toLocaleString('it-IT', { maximumFractionDigits: n < 10485760 ? 1 : 0 }) + ' MB';
const DB = 4 / 3; // i dati cifrati stanno nel database in base64
const dbDown = e => !!e && (e.code === 'offline' || e.code === 'znk_locked' || e.status >= 500);

/** Riduce un'immagine (larghezza 1600, altezza 4000, WebP). Se non conviene o non si può, resta com'è. */
export async function shrinkImage(bytes, type) {
  if (type === 'image/gif' || bytes.length < 40000) return { bytes, type };
  try {
    const bmp = await createImageBitmap(new Blob([bytes], { type }));
    const sc = Math.min(1, 1600 / bmp.width, 4000 / bmp.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * sc)); c.height = Math.max(1, Math.round(bmp.height * sc));
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    const b = await new Promise(r => c.toBlob(r, 'image/webp', 0.8));
    if (b && b.type === 'image/webp' && b.size < bytes.length * 0.9) return { bytes: new Uint8Array(await b.arrayBuffer()), type: 'image/webp' };
  } catch (e) { /* formato non leggibile dal browser */ }
  return { bytes, type };
}

/** Peso di quello che si importerà, prima di salvare qualsiasi cosa. */
async function measure(zip, pages, say) {
  const r = { img: 0, nImg: 0, imgSmall: 0, pdf: 0, nPdf: 0, files: 0 };
  const pick = []; // campione casuale di immagini, per stimare quanto si riducono
  for (let i = 0; i < pages.length && !say.stop; i++) {
    if (i % 5 === 0) say(`Misuro il contenuto: pagina ${i + 1} di ${pages.length}…`);
    const xml = pages[i].file ? await zip.text(pages[i].file) : null;
    if (!xml) continue;
    const pdf = /\bznkPdf="([^"]+)"/.exec(xml);
    if (pdf && /<(?:\w+:)?Ink(?:Word|Paragraph)\b|\bznkText="/.test(xml)) { const e = zip.entries.get(pdf[1]); if (e) { r.pdf += e.csize; r.nPdf++; } }
    for (const m of xml.matchAll(/<(?:\w+:)?(?:InsertedFile|MediaFile)\b[^>]*\bznkFile="([^"]+)"/g)) { const e = zip.entries.get(m[1]); if (e) r.files += e.csize; }
    const re = /<(?:\w+:)?Image\b([^>]*)>/g;
    for (let m; (m = re.exec(xml));) {
      if (m[1].endsWith('/')) continue;
      const end = xml.slice(re.lastIndex).search(/<\/(?:\w+:)?Image>/);
      if (end < 0) break;
      const body = xml.slice(re.lastIndex, re.lastIndex + end);
      re.lastIndex += end;
      const d = /<(?:\w+:)?Data>([^<]*)</.exec(body);
      if (!d) continue;
      const size = d[1].length * 0.75;
      r.img += size; r.nImg++;
      const type = IMG_TYPE[(/\bformat="(\w+)"/.exec(m[1]) || [])[1] || 'png'];
      if (!type) continue;
      const k = pick.length < 12 ? pick.length : Math.floor(Math.random() * r.nImg);
      if (k < 12) pick[k] = { b64: (' ' + d[1]).slice(1), type };
    }
  }
  let a = 0, b = 0;
  for (const s of pick) { if (say.stop) break; try { const bytes = b64bytes(s.b64); const o = await shrinkImage(bytes, s.type); a += bytes.length; b += o.bytes.length; } catch (e) { /* */ } }
  r.imgSmall = a ? r.img * b / a : 0;
  return r;
}

/** Scelte di peso. Restituisce { small, pdf } o null. */
function askWeight(m) {
  return new Promise(res => {
    let done = false;
    const el = sheet(`<h3>Quanto spazio occuperà</h3><p class="muted">Lo spazio è quello nel database del sito: controlla nel pannello dell'hosting quanto ne resta libero. Se si riempie, il sito smette di salvare.</p>
      <form>
      <label class="check-line"><input type="checkbox" name="small" checked> <span>Riduci le immagini (${m.nImg}): circa ${MB(m.imgSmall * DB)} invece di ${MB(m.img * DB)}</span></label>
      ${m.nPdf ? `<label class="check-line"><input type="checkbox" name="pdf"> <span>Allega in PDF l'originale ${m.nPdf === 1 ? "dell'unica pagina scritta" : `delle ${m.nPdf} pagine scritte`} a mano: altri ${MB(m.pdf * DB)}. Senza, la scrittura a mano resta solo come testo riconosciuto, che può avere errori.</span></label>` : ''}
      <p style="margin-top:14px"><b id="oneTot"></b></p>
      <div class="row-end"><button type="button" class="btn ghost" data-close>Annulla</button><button class="btn primary">Continua</button></div></form>`,
    { onClose: () => { if (!done) res(null); } });
    const f = $('form', el);
    const val = () => ({ small: f.small.checked, pdf: !!(f.pdf && f.pdf.checked) });
    const tot = () => { const v = val(); $('#oneTot', el).textContent = `Totale stimato: circa ${MB(((v.small ? m.imgSmall : m.img) + (v.pdf ? m.pdf : 0) + m.files) * DB)}${m.files ? `, di cui ${MB(m.files * DB)} di file allegati` : ''}, più testi e disegni.`; };
    f.addEventListener('change', tot); tot();
    f.addEventListener('submit', e => { e.preventDefault(); done = true; const v = val(); closeOverlay(); res(v); });
  });
}
const fmtDate = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const EXT_TYPE = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', doc: 'application/msword', xls: 'application/vnd.ms-excel', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822' };
const typeOf = name => EXT_TYPE[(String(name).split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
const b64bytes = s => { const bin = atob(String(s).replace(/\s+/g, '')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const IMG_TYPE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
async function toPng(bytes, type) {
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  const b = await new Promise(r => c.toBlob(r, 'image/png'));
  return new Uint8Array(await b.arrayBuffer());
}

export async function importOneNote() {
  if (!store.canWrite()) return;
  const [f] = await pickFile('.zip,application/zip');
  if (!f) return;
  let zip, nb;
  try {
    zip = await readZip(f);
    const xml = await zip.text('onenote.xml');
    if (!xml) throw new Error('Nel file manca onenote.xml: crealo con lo script di esportazione di ZNoteKeeper.');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('onenote.xml non è leggibile.');
    nb = [...doc.getElementsByTagName('*')].find(e => e.localName === 'Notebook');
    if (!nb) throw new Error('Nessun blocco appunti nel file.');
  } catch (e) { toast(e.message); return; }
  const plan = planFrom(nb);
  const nPages = plan.sections.reduce((n, s) => n + s.pages.length + s.groups.reduce((m, g) => m + g.pages.length, 0), 0);
  const meter = progress('Importa da OneNote');
  let weight;
  try { weight = await measure(zip, plan.sections.flatMap(s => [...s.pages, ...s.groups.flatMap(g => g.pages)]), meter); }
  catch (e) { closeOverlay(); toast('Non riesco a leggere il file: ' + (e.message || e)); return; }
  if (meter.stop) { closeOverlay(); return; }
  closeOverlay();
  const pref = await askWeight(weight);
  if (!pref) return;
  const opts = [{ label: `Nuovo diario «${plan.name}»`, value: 'new', icon: 'plus' }, ...notebooks().map(n => ({ label: `Dentro «${nodeTitle(n)}»`, hint: 'Le sezioni si aggiungono in fondo', value: n.id, icon: 'book' }))];
  const where = await choose('Importa da OneNote', opts, { text: `Blocco «${esc(plan.name)}»: ${plan.sections.length} ${plan.sections.length === 1 ? 'sezione' : 'sezioni'} e ${nPages} ${nPages === 1 ? 'pagina' : 'pagine'}. Tutto viene cifrato qui nel browser prima di essere salvato.${plan.locked ? ` <b>${plan.locked} sezioni protette da password</b> non sono nel file: sbloccale in OneNote e riesporta.` : ''}` });
  if (!where) return;
  const say = progress('Importa da OneNote');
  const rep = { bytes: 0, pages: 0, images: 0, files: 0, drawings: 0, pdf: 0, skipped: [] };
  try {
    // 1) Diario, sezioni, gruppi e pagine (vuote) in pochi invii.
    const ops = [];
    let nbId = where;
    if (where === 'new') { nbId = uuid(); ops.push({ id: nbId, kind: 'notebook', parent_id: null, sort: nextSortIn(null), d: { title: plan.name } }); }
    let sSort = where === 'new' ? 0 : nextSortIn(nbId) - 1000;
    const jobs = []; // { id, page, parentTitle }
    const addPages = (list, parentId) => {
      let sort = 0, last = null;
      for (const p of list) {
        const id = uuid();
        sort += 1000;
        const under = p.level > 1 && last ? last : null;
        ops.push({ id, kind: 'page', parent_id: under || parentId, sort, d: { title: p.name || 'Senza titolo', md: '' } });
        if (!under) last = id;
        jobs.push({ id, page: p });
      }
    };
    plan.sections.forEach((s, i) => {
      const sid = uuid();
      sSort += 1000;
      ops.push({ id: sid, kind: 'section', parent_id: nbId, sort: sSort, d: { title: s.name || 'Sezione', color: secColor(s.color, i) } });
      addPages(s.pages, sid);
      let gSort = 0;
      for (const g of s.groups) {
        const gid = uuid();
        gSort += 1000;
        ops.push({ id: gid, kind: 'group', parent_id: sid, sort: gSort, d: { title: g.name || 'Gruppo' } });
        addPages(g.pages, gid);
      }
    });
    say(`Creo ${ops.length} elementi della struttura…`);
    await store.putMany(ops, (n, tot) => say(`Struttura: ${n} di ${tot}…`));

    // 2) Contenuto di ogni pagina: immagini, file e disegni cifrati come allegati della pagina.
    const updates = [];
    let k = 0;
    for (const job of jobs) {
      if (say.stop) { rep.stopped = jobs.length - k; break; }
      k++;
      say(`Pagina ${k} di ${jobs.length}: ${job.page.name || ''} · ${MB(rep.bytes)} salvati`);
      const xml = job.page.file ? await zip.text(job.page.file) : null;
      if (!xml) { rep.skipped.push(`${job.page.name}: contenuto mancante`); continue; }
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.querySelector('parsererror')) { rep.skipped.push(`${job.page.name}: pagina non leggibile`); continue; }
      const atts = [];
      const putFile = async (name, bytes, type) => {
        if (bytes.length > MAX_ATT) { rep.skipped.push(`${job.page.name}: «${name}» supera 10 MB`); return null; }
        const id = await store.putBlob({ name, type }, bytes, job.id);
        rep.bytes += bytes.length * DB;
        return { id, name, type, size: bytes.length };
      };
      const io = {
        image: async el => {
          try {
            const data = kid(el, 'Data');
            if (!data) return '';
            const fmt = (attr(el, 'format') || 'png').toLowerCase();
            let bytes = b64bytes(data.textContent), type = IMG_TYPE[fmt];
            if (!type) { rep.skipped.push(`${job.page.name}: immagine in formato ${fmt}`); return ''; }
            if (pref.small) ({ bytes, type } = await shrinkImage(bytes, type));
            if (type === 'image/bmp') { bytes = await toPng(bytes, type); type = 'image/png'; }
            const a = await putFile(`immagine.${type === 'image/webp' ? 'webp' : type === 'image/png' ? 'png' : fmt}`, bytes, type);
            if (!a) return '';
            rep.images++;
            return `<img data-znk="img/${a.id}" alt="${escA((attr(el, 'alt') || '').replace(/[[\]]/g, ''))}">`;
          } catch (e) { if (dbDown(e)) throw e; rep.skipped.push(`${job.page.name}: un'immagine non importata`); return ''; }
        },
        file: async el => {
          const name = attr(el, 'preferredName') || 'allegato';
          const path = attr(el, 'znkFile');
          const bytes = path ? await zip.bytes(path) : null;
          if (!bytes) { rep.skipped.push(`${job.page.name}: file «${name}» non trovato`); return esc(`\u{1F4CE} ${name}`); }
          const a = await putFile(name, bytes, typeOf(name));
          if (!a) return esc(`\u{1F4CE} ${name}`);
          atts.push(a); rep.files++;
          return `<a data-znk="att/${a.id}" href="#">\u{1F4CE} ${esc(name)}</a>`;
        },
        ink: async els => {
          try {
            const all = [];
            for (const el of els) {
              const txt = await zip.text(attr(el, 'znkInk'));
              if (!txt) continue;
              const strokes = JSON.parse(txt).filter(x => x && Array.isArray(x.p) && x.p.length >= 2);
              if (!strokes.length) continue;
              // Posizione del disegno nella pagina (punti → unità WPF 1/96"). Se i tratti sono già lì, niente spostamento.
              const [py, px] = pos(el).map(v => v * 4 / 3);
              let mx = Infinity, my = Infinity;
              for (const st of strokes) for (let i = 0; i + 1 < st.p.length; i += 2) { mx = Math.min(mx, st.p[i]); my = Math.min(my, st.p[i + 1]); }
              const abs = Math.abs(mx - px) < 60 && Math.abs(my - py) < 60;
              const dx = abs || !(px || py) ? 0 : px - mx, dy = abs || !(px || py) ? 0 : py - my;
              for (const st of strokes) all.push({ ...st, p: st.p.map((v, i) => v + (i % 2 ? dy : dx)) });
            }
            const d = inkToDrawing(all);
            if (!d) return '';
            const id = await store.saveDrawing(uuid(), job.id, d);
            rep.drawings++; rep.bytes += (store.get(id) || {}).size || 0;
            return `<img data-znk="drawing/${id}" alt="disegno">`;
          } catch (e) { if (dbDown(e)) throw e; rep.skipped.push(`${job.page.name}: disegno non convertito`); return ''; }
        },
      };
      const { html, title } = await pageHtml(doc, io);
      // Il PDF serve solo dove c'è scrittura a mano: i disegni sono già disegni.
      const hand = [...doc.documentElement.getElementsByTagName('*')].some(x => x.localName === 'InkWord' || x.localName === 'InkParagraph' || x.hasAttribute('znkText'));
      const pdf = pref.pdf && hand && attr(doc.documentElement, 'znkPdf');
      if (pdf) {
        const bytes = await zip.bytes(pdf);
        if (bytes) { const a = await putFile(`${title || job.page.name || 'pagina'} (originale OneNote).pdf`, bytes, 'application/pdf'); if (a) { atts.push(a); rep.pdf++; } }
      }
      const when = fmtDate(job.page.created);
      let md = htmlToMd((when ? `<p><i>${esc(when)}</i></p>` : '') + html);
      if (!md.trim()) md = '';
      const it = store.get(job.id);
      updates.push({ id: job.id, kind: 'page', d: { ...(it && it.d), title: title || job.page.name || 'Senza titolo', md, ...(atts.length ? { atts } : {}) } });
      rep.pages++;
      if (updates.length >= 50) { await store.putMany(updates.splice(0)); }
    }
    if (updates.length) await store.putMany(updates.splice(0));
    closeOverlay();
    const sk = rep.skipped.length ? `<p class="muted" style="margin-top:10px">Non importato (${rep.skipped.length}):</p><ul class="muted" style="max-height:30vh;overflow:auto;font-size:.85em">${rep.skipped.slice(0, 200).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
    sheet(`<h3>${rep.stopped ? 'Importazione interrotta' : 'Importazione completata'}</h3><p>${rep.stopped ? `Mancano ${rep.stopped} pagine, create ma vuote: per ripartire da zero elimina il diario importato. ` : ''}Spazio usato nel database: circa ${MB(rep.bytes)}, più i testi.</p><p>${rep.pages} pagine, ${rep.images} immagini, ${rep.files} file allegati, ${rep.drawings} disegni${rep.pdf ? `, ${rep.pdf} pagine con disegni anche in PDF` : ''}.</p>${sk}<p class="muted">Ora puoi eliminare il file .zip dal PC: non è cifrato.</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="oneDone">Chiudi</button></div>`);
    const b = $('#oneDone'); if (b) b.onclick = closeOverlay;
  } catch (e) {
    closeOverlay();
    toast('Importazione interrotta: ' + (e.message || e) + '. Quello già importato resta nel Diario.');
  }
}

