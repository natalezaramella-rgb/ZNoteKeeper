// Allegati di attività e pagine/note: file cifrati nel browser come ogni altro dato (store.putBlob).
// Sull'elemento resta solo l'elenco d.atts = [{ id, name, type, size }]; i byte stanno in un blob figlio.
// 3.27.0: gli artefatti allegati da Claude (zip, apk…) hanno anche url: sono file nella galleria di WordPress, non cifrati.
import { ic } from './icons.js';
import { esc, toast, confirmDialog, fmtSize } from './ui.js';
import * as store from './store.js';
import { S } from './store.js';
import { app } from './ctx.js';

export const MAX_ATT = 10 * 1024 * 1024;
const kindIcon = t => /^image\//.test(t || '') ? 'photo' : t === 'application/pdf' ? 'page' : 'upload';

/** Indirizzo di un allegato in galleria, o '' (solo http/https). */
export const attUrl = a => /^https?:\/\//i.test((a && a.url) || '') ? a.url : '';

/** Riquadro «Allegati»: elenco, pulsante e (su PC) zona dove trascinare i file. */
export function attsHTML(item) {
  const atts = ((item && item.d && item.d.atts) || []).filter(a => attUrl(a) || store.get(a.id));
  const ro = S.offline;
  return `<div class="atts-box">
    <div class="atts-list">${atts.map(a => `<span class="att">
      ${attUrl(a) ? `<a class="att-open" href="${esc(attUrl(a))}" target="_blank" rel="noopener noreferrer" download title="Scarica dalla galleria di WordPress (file non cifrato)">${ic('download', 'sm')}<span class="nm">${esc(a.name || 'allegato')}</span><span class="sz">${fmtSize(a.size || 0)} · galleria</span></a>`
    : `<button class="att-open" data-a="att-open" data-id="${a.id}" title="Apri o scarica">${ic(kindIcon(a.type), 'sm')}<span class="nm">${esc(a.name || 'allegato')}</span><span class="sz">${fmtSize(a.size || 0)}</span></button>`}
      ${ro ? '' : `<button class="att-rm needs-net" data-a="att-rm" data-id="${esc(a.id)}" aria-label="Togli ${esc(a.name || 'allegato')}">${ic('close', 'sm')}</button>`}</span>`).join('')}</div>
    ${ro ? '' : `<div class="att-drop needs-net" data-a="att-add" role="button" tabindex="0">${ic('upload', 'sm')}<span><b>Allega file</b><span data-only="desk"> o trascinali qui</span></span><small>fino a 10 MB ciascuno, cifrati</small></div>`}
  </div>`;
}

let busy = 0;
export async function addFiles(ownerId, files) {
  files = [...(files || [])];
  if (!files.length || !store.canWrite()) return;
  const ok = [];
  for (const f of files) {
    if (f.size > MAX_ATT) { toast(`«${f.name}» è troppo grande (massimo 10 MB).`); continue; }
    ok.push(f);
  }
  if (!ok.length) return;
  busy++;
  toast(ok.length === 1 ? `Cifro e carico «${ok[0].name}»…` : `Cifro e carico ${ok.length} file…`);
  const added = [];
  try {
    for (const f of ok) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const type = f.type || 'application/octet-stream';
      const id = await store.putBlob({ name: f.name, type }, bytes, ownerId);
      added.push({ id, name: f.name, type, size: bytes.length });
    }
  } catch (e) {
    toast('Allegato non caricato: ' + (e.message || e));
  } finally { busy--; }
  if (!added.length) return;
  store.update(ownerId, d => { d.atts = [...(d.atts || []), ...added]; });
  toast(added.length === 1 ? `Allegato «${added[0].name}»` : `${added.length} file allegati`);
}

export function pickFiles(ownerId) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true;
  inp.onchange = () => addFiles(ownerId, inp.files);
  inp.click();
}

async function removeAtt(ownerId, attId) {
  const it = store.get(ownerId);
  const a = it && (it.d.atts || []).find(x => x.id === attId);
  if (!a || !store.canWrite()) return;
  if (attUrl(a)) {
    if (!await confirmDialog(`Togliere «${a.name || 'allegato'}»?`, 'Si toglie solo il link: il file resta nella galleria di WordPress (Media), da dove puoi eliminarlo.', { ok: 'Togli', danger: true })) return;
    store.update(ownerId, d => { d.atts = (d.atts || []).filter(x => x.id !== attId); });
    toast('Link tolto', 'Annulla', () => store.update(ownerId, d => { d.atts = [...(d.atts || []).filter(x => x.id !== attId), a]; }));
    return;
  }
  if (!await confirmDialog(`Togliere «${a.name || 'allegato'}»?`, 'Il file va nel cestino per 30 giorni.', { ok: 'Togli', danger: true })) return;
  store.update(ownerId, d => { d.atts = (d.atts || []).filter(x => x.id !== attId); });
  await store.trash(attId);
  toast('Allegato nel cestino', 'Annulla', async () => { await store.restore(attId); store.update(ownerId, d => { d.atts = [...(d.atts || []).filter(x => x.id !== attId), a]; }); });
}

/** Gestisce i clic sugli allegati; restituisce true se il clic era suo. */
export function attClick(e, ownerId, openRef) {
  const b = e.target.closest('[data-a^="att-"]');
  if (!b) return false;
  if (b.dataset.a === 'att-open') openRef('att/' + b.dataset.id);
  if (b.dataset.a === 'att-rm') removeAtt(ownerId, b.dataset.id);
  if (b.dataset.a === 'att-add') pickFiles(ownerId);
  return true;
}

/**
 * Trascinamento di file su tutto il pannello (PC). Le immagini lasciate dentro il testo restano
 * immagini nel testo (le gestisce l'editor); tutto il resto diventa allegato.
 */
export function bindDropZone(el, getOwner) {
  let depth = 0;
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const off = () => { depth = 0; el.classList.remove('file-over'); };
  el.ondragenter = e => { if (!hasFiles(e) || S.offline || !app.desk) return; depth++; el.classList.add('file-over'); };
  el.ondragleave = e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) off(); };
  el.ondragover = e => { if (hasFiles(e) && !S.offline) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } };
  el.ondrop = e => {
    off();
    if (!hasFiles(e) || S.offline) return;
    // Se l'editor ha già preso le immagini lasciate nel testo, qui restano gli altri file.
    const files = [...e.dataTransfer.files].filter(f => !e.defaultPrevented || !f.type.startsWith('image/'));
    e.preventDefault();
    const id = getOwner();
    if (id && files.length) addFiles(id, files);
  };
}
