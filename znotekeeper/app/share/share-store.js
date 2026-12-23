// Sostituto di store.js nella pagina del diario condiviso (mappa degli import): l'editor dell'app
// legge e salva immagini e disegni attraverso queste funzioni, che usano la copia condivisa cifrata.
export const H = { get: () => undefined, canWrite: () => false, putBlob: null, getDrawing: null, blobURL: null };
export const get = id => H.get(id);
export const canWrite = () => H.canWrite();
export const putBlob = (meta, bytes, parentId) => H.putBlob(meta, bytes, parentId);
export const getDrawing = id => H.getDrawing(id);
export const blobURL = id => H.blobURL(id);
export const S = { offline: false, items: new Map() };
