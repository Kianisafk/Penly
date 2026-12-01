// Storage: everything stays on this device in IndexedDB ("penly", stores "docs" and "blobs").
// The key format is unchanged from Penly 1, so existing notebooks and backups keep working:
//   docs  "<profileId>:<id>"  (ids: index, events, meta, nb_<id>, pg_<nb>_<page>_<part>, tx_<id>, tt_<id>)
//   docs  "profiles"          (written as "!profiles": a leading "!" means "no profile prefix")
//   blobs "<assetId>"         (PDF files and photos)
import {toast} from './app.js';
import {uid, clone} from './util.js';

export const S = {mode: 'memory'};
let PID = null, IDB = null;
const MEM = {}, MEMB = {};
export const setPid = id => { PID = id; };
export const getPid = () => PID;
const K = id => id[0] === '!' ? id.slice(1) : PID + ':' + id;

function openIdb(){
  return new Promise((res, rej) => {
    const r = indexedDB.open('penly', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs');
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('blocked'));
  });
}
function tx(store, mode, fn){
  return new Promise((res, rej) => {
    const t = IDB.transaction(store, mode), st = t.objectStore(store);
    let out;
    const r = fn(st);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export async function initStore(){
  try { IDB = await openIdb(); S.mode = 'idb'; } catch(e){ S.mode = 'memory'; }
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch(e){}
}

export async function dget(id){
  if (S.mode === 'idb'){ const v = await tx('docs', 'readonly', st => st.get(K(id))); return v ? clone(v) : null; }
  return MEM[K(id)] ? clone(MEM[K(id)]) : null;
}
export function dset(id, data){
  const body = clone(data);
  return S.mode === 'idb' ? tx('docs', 'readwrite', st => st.put(body, K(id))) : Promise.resolve(void (MEM[K(id)] = body));
}
export function ddel(id){ return rawDel(K(id)); }
export function rawGet(k){ return S.mode === 'idb' ? tx('docs', 'readonly', st => st.get(k)) : Promise.resolve(MEM[k]); }
export function rawPut(k, v){ return S.mode === 'idb' ? tx('docs', 'readwrite', st => st.put(v, k)) : Promise.resolve(void (MEM[k] = v)); }
export function rawDel(k){ return S.mode === 'idb' ? tx('docs', 'readwrite', st => st.delete(k)) : Promise.resolve(void delete MEM[k]); }
export function putBlob(id, b){ return S.mode === 'idb' ? tx('blobs', 'readwrite', st => st.put(b, id)) : Promise.resolve(void (MEMB[id] = b)); }
export function getBlob(id){ return S.mode === 'idb' ? tx('blobs', 'readonly', st => st.get(id)) : Promise.resolve(MEMB[id]); }
export function delBlob(id){ return S.mode === 'idb' ? tx('blobs', 'readwrite', st => st.delete(id)) : Promise.resolve(void delete MEMB[id]); }
export function allKeys(store){ return S.mode === 'idb' ? tx(store, 'readonly', st => st.getAllKeys()) : Promise.resolve(Object.keys(store === 'docs' ? MEM : MEMB)); }
export async function uploadAsset(blob){ const id = uid(); await putBlob(id, blob); return id; }

export function storeError(e){
  if (e && (e.name === 'QuotaExceededError' || e.code === 22)) toast('This device is out of space for Penly. Empty Recently deleted or free up storage.');
  else toast('Could not save. Penly will try again.');
}
export async function storageUse(){
  try { if (navigator.storage && navigator.storage.estimate){ const e = await navigator.storage.estimate(); return e.usage || 0; } } catch(e){}
  return null;
}
export function saveFile(filename, data){
  const blob = data instanceof Blob ? data : new Blob([data]);
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
