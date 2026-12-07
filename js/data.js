// Library data: notebooks, folders, trash, search, calendar, backups and profiles.
import {app, refresh, toast, hideToast} from './app.js';
import {uid, A4, BOARDS, COVERS, TRASH_DAYS, dayDiff, plural, lsSet} from './util.js';
import {S, setPid, getPid, dget, dset, ddel, rawGet, rawPut, rawDel, putBlob, getBlob, delBlob, allKeys, uploadAsset, storeError, saveFile} from './store.js';
import {resetEditorCaches, flushEditor, editorAssetRefs} from './editor.js';

export const pkey = (nbId, pgId, i) => 'pg_' + nbId + '_' + pgId + '_' + i;
// a key pinned to one profile, so a save that finishes after switching profiles lands in the right place
const pk = (pid, id) => '!' + pid + ':' + id;

/* ---------- index (notebook list) ---------- */
let idxReady = false, idxT = null, idxPending = null;
export function saveIndex(){
  if (!idxReady) return;
  clearTimeout(idxT);
  idxPending = {pid: getPid(), data: app.idx};
  idxT = setTimeout(flushIndex, 400);
}
export async function flushIndex(){
  clearTimeout(idxT); idxT = null;
  const p = idxPending; idxPending = null;
  if (p) await dset(pk(p.pid, 'index'), p.data).catch(storeError);
}
/* folders can sit inside folders: a folder's optional `parent` is another folder's id.
   Older Penly versions ignore `parent` and just show every folder in one list. */
export function parentOf(f){ return f.parent && app.idx.folders.some(x => x.id === f.parent) ? f.parent : null; }
// every folder in display order, with its depth: [[folder, depth], …]
export function folderTree(){
  const out = [], seen = new Set();
  const walk = (pid, d) => { for (const f of app.idx.folders) if (parentOf(f) === pid && !seen.has(f.id)){ seen.add(f.id); out.push([f, d]); walk(f.id, d + 1); } };
  walk(null, 0);
  return out;
}
// the folder and everything inside it
export function folderIds(id){
  const ids = new Set([id]);
  for (let grew = true; grew;){ grew = false; for (const f of app.idx.folders) if (!ids.has(f.id) && ids.has(parentOf(f))){ ids.add(f.id); grew = true; } }
  return ids;
}
export function folderPath(id){
  const path = [];
  for (let f = app.idx.folders.find(x => x.id === id); f && path.length < 50; f = app.idx.folders.find(x => x.id === parentOf(f))) path.unshift(f);
  return path;
}
export const countIn = id => { const ids = folderIds(id); return app.idx.notebooks.filter(n => ids.has(n.folder)).length; };
export const folderForNew = () => app.idx.folders.some(f => f.id === app.folder) ? app.folder : null;
export function visibleNotebooks(){
  let l = app.idx.notebooks;
  if (app.folder === 'fav') l = l.filter(n => n.fav);
  else if (app.folder !== 'all') l = l.filter(n => n.folder === app.folder);
  const cmp = app.sort === 'title' ? (a, b) => a.title.localeCompare(b.title, undefined, {numeric: true, sensitivity: 'base'})
    : app.sort === 'created' ? (a, b) => (b.created || 0) - (a.created || 0)
    : (a, b) => (b.modified || 0) - (a.modified || 0);
  return l.slice().sort(cmp);
}

/* ---------- calendar ---------- */
export function saveEvents(){ dset('events', app.events).catch(storeError); }
export const sortedEvents = () => app.events.list.slice().sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
export const nextEvent = nbId => sortedEvents().find(e => e.nb === nbId && !e.done && dayDiff(e.date) >= 0 && dayDiff(e.date) <= 14);
export const upcomingCount = () => app.events.list.filter(e => !e.done && dayDiff(e.date) >= 0 && dayDiff(e.date) <= 7).length;

/* ---------- typed-text index, so search finds words in text boxes ---------- */
const txCache = {}, ttCache = {};
const textOf = els => (els || []).filter(e => e.type === 'text' && e.text).map(e => e.text).join('\n');
function getTT(nbId){
  const pid = getPid();
  return ttCache[nbId] || (ttCache[nbId] = (async () => {
    const v = await dget(pk(pid, 'tt_' + nbId));
    if (v && v.p) return v;
    const d = await dget(pk(pid, 'nb_' + nbId)), tt = {v: 1, p: {}};
    if (d && d.pages) for (const pg of d.pages){
      const d0 = await dget(pk(pid, pkey(nbId, pg.id, 0)));
      const t = textOf(d0 && d0.e); if (t) tt.p[pg.id] = t;
    }
    await dset(pk(pid, 'tt_' + nbId), tt);
    return tt;
  })().catch(() => { delete ttCache[nbId]; return null; }));
}
export async function updateTextIndex(nbId, pgId, text){
  const pid = getPid();
  try {
    const tt = await getTT(nbId);
    if (!tt || getPid() !== pid || (tt.p[pgId] || '') === text) return;
    if (text) tt.p[pgId] = text; else delete tt.p[pgId];
    await dset(pk(pid, 'tt_' + nbId), tt);
  } catch(e){}
}
export const pageText = textOf;

/* ---------- notebooks ---------- */
let busy = 0; // imports in progress: never clean up photos/PDFs while one is being saved
export async function createNotebook({title, cover, tpl, paper, land, board}){
  const id = uid(), now = Date.now(), size = land ? {w: A4.h, h: A4.w} : A4, b = BOARDS.find(x => x[0] === board);
  const pg = b ? {id: uid(), bg: tpl, pdf: null, paper, w: b[2], h: b[3], wb: 1} : {id: uid(), bg: tpl, pdf: null, paper, w: size.w, h: size.h};
  await dset('nb_' + id, {pages: [pg], pdf: null});
  app.idx.notebooks.unshift({id, title: title || 'Untitled', cover, folder: folderForNew(), fav: false, created: now, modified: now, pages: 1, pdf: false});
  saveIndex(); refresh();
  return id;
}
export async function importPdf(file){
  if (!window.pdfjsLib){ toast('The PDF reader failed to load. Check your connection and reload.'); return; }
  if (file.size > 150 * 1024 * 1024){ toast('That PDF is over 150 MB. Try a smaller file.'); return; }
  toast('Importing ' + file.name + '…', {sticky: true});
  busy++;
  try {
    const buf = await file.arrayBuffer();
    const doc = await pdfjsLib.getDocument({data: new Uint8Array(buf.slice(0))}).promise;
    const pages = [], texts = []; let total = 0;
    for (let i = 0; i < doc.numPages; i++){
      const p = await doc.getPage(i + 1), vp = p.getViewport({scale: 1});
      pages.push({id: uid(), bg: null, pdf: i, paper: 'white', w: Math.round(vp.width * 10) / 10, h: Math.round(vp.height * 10) / 10});
      try {
        const tc = await p.getTextContent();
        const s = tc.items.map(x => x.str).join(' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
        if (s && total + s.length < 150000){ texts.push({i, s}); total += s.length; }
      } catch(e){}
      if (i % 10 === 9) toast('Importing ' + file.name + '… ' + (i + 1) + ' of ' + doc.numPages, {sticky: true});
    }
    const asset = await uploadAsset(file);
    const id = uid(), now = Date.now();
    await dset('nb_' + id, {pages, pdf: asset});
    await dset('tx_' + id, {p: texts}); txCache[id] = {p: texts};
    try { doc.destroy(); } catch(e){}
    app.idx.notebooks.unshift({id, title: file.name.replace(/\.pdf$/i, ''), cover: Object.keys(COVERS)[Math.floor(Math.random() * Object.keys(COVERS).length)], folder: folderForNew(), fav: false, created: now, modified: now, pages: pages.length, pdf: true});
    saveIndex(); refresh();
    toast('Imported ' + plural(pages.length, 'page'));
  } catch(e){
    if (e && (e.name === 'QuotaExceededError' || e.code === 22)) storeError(e);
    else if (e && e.name === 'PasswordException') toast('This PDF is password protected. Remove the password and try again.');
    else toast('This PDF could not be opened.');
  } finally { busy--; }
}
export async function duplicateNotebook(n){
  toast('Duplicating…', {sticky: true});
  try {
    const d = await dget('nb_' + n.id); if (!d) throw new Error('missing');
    const id = uid(), now = Date.now();
    for (const pg of d.pages){
      const d0 = await dget(pkey(n.id, pg.id, 0)); if (!d0) continue;
      await dset(pkey(id, pg.id, 0), d0);
      for (let i = 1; i < (d0.n || 1); i++){ const di = await dget(pkey(n.id, pg.id, i)); if (di) await dset(pkey(id, pg.id, i), di); }
    }
    await dset('nb_' + id, d);
    for (const pre of ['tx_', 'tt_']){ const v = await dget(pre + n.id); if (v) await dset(pre + id, v); }
    app.idx.notebooks.unshift({...n, id, title: n.title + ' copy', fav: false, created: now, modified: now});
    saveIndex(); refresh(); toast('Duplicated');
  } catch(e){ toast('Could not duplicate this notebook.'); }
}

/* ---------- Recently deleted: notebooks wait 30 days before they are really removed ---------- */
export function trashNotebook(n){
  app.idx.notebooks = app.idx.notebooks.filter(x => x.id !== n.id);
  app.idx.trash.unshift({...n, deletedAt: Date.now()});
  saveIndex(); refresh();
  toast('"' + n.title + '" moved to Recently deleted', {action: {label: 'Undo', fn: () => restoreFromTrash(n.id)}});
}
export function restoreFromTrash(id){
  const t = app.idx.trash.find(x => x.id === id); if (!t) return;
  app.idx.trash = app.idx.trash.filter(x => x.id !== id);
  const n = {...t}; delete n.deletedAt;
  if (n.folder && !app.idx.folders.some(f => f.id === n.folder)) n.folder = null;
  app.idx.notebooks.push(n);
  saveIndex(); refresh();
  toast('"' + n.title + '" is back');
}
async function eraseNotebookDocs(id){
  const d = await dget('nb_' + id);
  if (d && d.pages) for (const pg of d.pages){
    const d0 = await dget(pkey(id, pg.id, 0)); if (!d0) continue;
    for (let i = 0; i < (d0.n || 1); i++) await ddel(pkey(id, pg.id, i));
  }
  for (const pre of ['nb_', 'tx_', 'tt_']) await ddel(pre + id);
  delete txCache[id]; delete ttCache[id];
}
export async function deleteForever(ids){
  const set = new Set(ids);
  app.idx.trash = app.idx.trash.filter(x => !set.has(x.id));
  saveIndex(); refresh();
  for (const id of ids){ try { await eraseNotebookDocs(id); } catch(e){} }
  await cleanupBlobs();
}
async function purgeOldTrash(){
  const old = app.idx.trash.filter(t => Date.now() - (t.deletedAt || 0) > TRASH_DAYS * 864e5).map(t => t.id);
  if (old.length) await deleteForever(old);
}
// remove PDFs and photos that no notebook uses any more (in any profile)
export async function cleanupBlobs(){
  if (S.mode !== 'idb' || busy) return;
  try {
    const used = new Set(editorAssetRefs());
    for (const k of await allKeys('docs')){
      const ks = String(k), id = ks.slice(ks.indexOf(':') + 1);
      if (!id.startsWith('nb_') && !id.startsWith('pg_')) continue;
      const v = await rawGet(k);
      if (v && v.pdf) used.add(v.pdf);
      if (v && v.e) for (const el of v.e) if (el.asset) used.add(el.asset);
    }
    if (busy) return;
    for (const b of await allKeys('blobs')) if (!used.has(b)) await delBlob(b);
  } catch(e){}
}

/* ---------- search: titles, PDF text and typed text boxes ---------- */
export async function search(q){
  const ql = q.toLowerCase(), hits = [], pid = getPid();
  for (const n of app.idx.notebooks.slice()){
    if (n.title.toLowerCase().includes(ql)) hits.push({n, kind: 'title'});
    if (n.pdf){
      if (!txCache[n.id]){ try { txCache[n.id] = (await dget(pk(pid, 'tx_' + n.id))) || {p: []}; } catch(e){ txCache[n.id] = {p: []}; } }
      for (const t of txCache[n.id].p){ const k = t.s.toLowerCase().indexOf(ql); if (k >= 0) hits.push({n, kind: 'pdf', i: t.i, s: t.s, k}); }
    }
    const tt = await getTT(n.id);
    if (tt){
      let order = null;
      for (const [pgId, s] of Object.entries(tt.p)){
        const k = s.toLowerCase().indexOf(ql); if (k < 0) continue;
        if (!order){ const d = await dget(pk(pid, 'nb_' + n.id)); order = d ? d.pages.map(p => p.id) : []; }
        const i = order.indexOf(pgId); if (i >= 0) hits.push({n, kind: 'text', i, pgId, s, k});
      }
    }
    if (getPid() !== pid) return [];
  }
  return hits;
}

/* ---------- backup & restore ---------- */
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
const unb64 = (str, type) => { const bin = atob(str), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], {type}); };
export const curProfile = () => app.profiles.list.find(p => p.id === app.pid);
export async function saveBackup(){
  await flushEditor(); await flushIndex();
  toast('Making backup…', {sticky: true});
  try {
    const prof = curProfile(), pre = getPid() + ':';
    const out = {app: 'penly', v: 2, profile: prof ? prof.name : '', created: new Date().toISOString(), docs: {}, blobs: {}};
    const keys = (await allKeys('docs')).map(String).filter(k => k.startsWith(pre)).map(k => k.slice(pre.length)).filter(k => k !== 'meta');
    const used = new Set();
    for (const k of keys){
      const v = await dget(k); out.docs[k] = v;
      if (k.startsWith('nb_') && v && v.pdf) used.add(v.pdf);
      if (k.startsWith('pg_') && v && v.e) for (const el of v.e) if (el.asset) used.add(el.asset);
    }
    for (const k of used){ const b = await getBlob(k); if (b) out.blobs[k] = {type: b.type || 'application/octet-stream', data: await b64(b)}; }
    const d = new Date(), name = 'Penly backup ' + (prof ? prof.name + ' ' : '') + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
    saveFile(name, new Blob([JSON.stringify(out)], {type: 'application/json'}));
    app.meta = {...(app.meta || {}), lastBackup: Date.now()};
    await dset('meta', app.meta);
    refresh();
    toast('Backup ready. Save it to Files or iCloud Drive.');
  } catch(e){ toast('Could not make the backup.'); }
}
export async function readBackup(file){
  let data;
  try { data = JSON.parse(await file.text()); } catch(e){ return null; }
  return data && data.app === 'penly' && data.docs ? data : null;
}
export async function applyBackup(data){
  const n = (data.docs.index && data.docs.index.notebooks || []).length;
  toast('Restoring…', {sticky: true});
  try {
    for (const [k, b] of Object.entries(data.blobs || {})) await putBlob(k, unb64(b.data, b.type));
    for (const [k, v] of Object.entries(data.docs)) if (k !== 'index' && k !== 'meta' && k !== 'events' && v) await dset(k, v);
    if (data.docs.events && data.docs.events.list){
      for (const ev of data.docs.events.list){ const i = app.events.list.findIndex(x => x.id === ev.id); if (i >= 0) app.events.list[i] = ev; else app.events.list.push(ev); }
      await dset('events', app.events);
    }
    const bi = data.docs.index || {}, I = app.idx;
    for (const f of bi.folders || []) if (!I.folders.some(x => x.id === f.id)) I.folders.push(f);
    for (const nb of bi.notebooks || []){
      I.trash = I.trash.filter(x => x.id !== nb.id);
      const i = I.notebooks.findIndex(x => x.id === nb.id);
      if (i >= 0) I.notebooks[i] = nb; else I.notebooks.push(nb);
      delete txCache[nb.id]; delete ttCache[nb.id];
    }
    for (const t of bi.trash || []) if (!I.notebooks.some(x => x.id === t.id) && !I.trash.some(x => x.id === t.id)) I.trash.push(t);
    resetEditorCaches();
    clearTimeout(idxT); idxT = null; idxPending = null;
    await dset('index', I);
    refresh();
    toast('Restored ' + plural(n, 'notebook'));
  } catch(e){ storeError(e); }
}

/* ---------- profiles ---------- */
export async function pinHash(pid, pin){
  const str = 'penly:' + pid + ':' + pin;
  try {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  } catch(e){ let h = 5381; for (const ch of str) h = ((h << 5) + h + ch.charCodeAt(0)) | 0; return 'x' + h; }
}
export function saveProfiles(){ return dset('!profiles', app.profiles).catch(storeError); }
export async function showWho(){
  await flushIndex();
  app.view = 'who'; app.query = ''; refresh();
}
export async function enterProfile(p){
  await flushIndex();
  setPid(p.id); app.pid = p.id; lsSet('penly:last', p.id);
  idxReady = false;
  Object.assign(app, {idx: null, events: {list: []}, meta: null, folder: 'all', calSel: null, calMonth: null, query: '', loadErr: '', view: 'lib'});
  for (const o of [txCache, ttCache]) for (const k of Object.keys(o)) delete o[k];
  resetEditorCaches();
  refresh();
  try {
    const d = await dget('index');
    const I = d && d.notebooks ? d : {v: 1, folders: [], notebooks: []};
    I.folders = I.folders || []; I.trash = I.trash || [];
    const ev = await dget('events');
    const meta = await dget('meta');
    if (getPid() !== p.id) return;
    app.idx = I; app.events = ev && ev.list ? ev : {list: []}; app.meta = meta;
  } catch(e){ app.loadErr = 'Penly could not open its storage. Close it completely and open it again.'; refresh(); return; }
  idxReady = true;
  refresh();
  purgeOldTrash();
}
export async function createProfile(np){
  app.profiles.list.push(np);
  await saveProfiles();
  if (app.legacy){ await migrateLegacy(np.id); app.legacy = false; }
  await enterProfile(np);
}
// notebooks made before profiles existed move into the first profile
async function migrateLegacy(pid){
  if (S.mode !== 'idb') return;
  for (const k of await allKeys('docs')){
    if (k === 'profiles' || String(k).includes(':')) continue;
    const v = await rawGet(k);
    await rawPut(pid + ':' + k, v);
    await rawDel(k);
  }
}
export async function deleteProfile(p){
  await flushIndex();
  const pre = p.id + ':';
  for (const k of await allKeys('docs')) if (String(k).startsWith(pre)) await rawDel(k);
  app.profiles.list = app.profiles.list.filter(x => x.id !== p.id);
  await saveProfiles();
  setPid(null); app.pid = null; app.idx = null; idxReady = false; lsSet('penly:last', '');
  app.view = 'who'; refresh();
  toast('Profile deleted');
  cleanupBlobs();
}
