// The notebook editor engine: pages, saving, undo, camera, pen input and typing.
// Canvas work stays imperative for speed; the toolbars (ui.js) read the exported state.
import {app, refresh, toast, hideToast, showMenu, closeMenu} from './app.js';
import {uid, A4, BOARDS, PAPERS, PEN_COLORS, HL_COLORS, SIZES, FONTS, safeName, lsJson, lsSet} from './util.js';
import {S, dget, dset, ddel, uploadAsset, storeError, saveFile} from './store.js';
import {hooks, bbox, drawStroke, cloneStroke, moveStroke, snapShape, getImg, fitText, measureCtx, wrapLines, textFont, inkColor, pdfBitmap, pdfDocs, clearPdfCache, drawPage} from './ink.js';
import {pkey, saveIndex, updateTextIndex, pageText} from './data.js';

/* ---------- state the toolbars read ---------- */
export let NB = null, NBD = null, pi = 0;
export let tool = 'pen', shapes = false, finger = false, pressure = true, recent = [], status = '', sideOpen = false, sideVer = 0;
export const TS = {pen: {c: PEN_COLORS[0], z: 2, k: 'g'}, hl: {c: HL_COLORS[0], z: 2}, eraser: {z: 2}, type: {c: PEN_COLORS[0], fs: 18, m: 't', f: 'sans'}};
{
  const pref = lsJson('penly:prefs');
  if (pref){
    for (const k of ['pen', 'hl', 'eraser', 'type']) if (pref[k] && typeof pref[k] === 'object') Object.assign(TS[k], pref[k]);
    finger = !!pref.finger;
    if (pref.pressure === false) pressure = false;
    if (Array.isArray(pref.recent)) recent = pref.recent.slice(0, 6);
    // prefs from before v2 had 3 sizes; the old ones are now sizes 1–3 of 5
    for (const k of ['pen', 'hl', 'eraser']){
      if (!pref.v && pref[k] && TS[k].z >= 0 && TS[k].z <= 2) TS[k].z += 1;
      if (!(TS[k].z >= 0 && TS[k].z <= 4)) TS[k].z = 2;
    }
  }
}
export function savePrefs(){ lsSet('penly:prefs', JSON.stringify({v: 2, pen: TS.pen, hl: TS.hl, eraser: TS.eraser, type: TS.type, finger, pressure, recent})); }

const contents = {}, loadingP = {}, hist = {};
export const curPg = () => NBD && NBD.pages[pi];
const curC = () => { const p = curPg(); return p && contents[p.id]; };
export const pageContents = id => contents[id];

hooks.repaint = () => requestRender(true);
hooks.pageReady = pg => refreshThumb(pg);

/* ---------- loading and saving pages ----------
   A page is stored in parts of ~180 KB: pg_<nb>_<page>_0 holds {n, s: strokes, e: elements}, later parts {n, s}. */
export async function loadPage(nbId, pg){
  if (contents[pg.id]) return contents[pg.id];
  if (loadingP[pg.id]) return loadingP[pg.id];
  return loadingP[pg.id] = (async () => {
    const c = {strokes: [], elements: [], _parts: 1, _last: []};
    try {
      const d0 = await dget(pkey(nbId, pg.id, 0));
      if (d0){
        const n = d0.n || 1, docs = [d0];
        for (let i = 1; i < n; i++) docs.push(await dget(pkey(nbId, pg.id, i)));
        c.elements = d0.e || [];
        docs.forEach((d, i) => { if (d){ for (const s of (d.s || [])) c.strokes.push(s); c._last[i] = JSON.stringify(d); } });
        c._parts = n;
      }
    } finally { delete loadingP[pg.id]; }
    c._tt = pageText(c.elements);
    return contents[pg.id] = c;
  })();
}
async function savePage(nbId, pg){
  const c = contents[pg.id]; if (!c) return;
  const parts = []; let cur = [], size = 0;
  for (const st of c.strokes){
    const len = JSON.stringify(st, (k, v) => (k && k[0] === '_') ? undefined : v).length;
    if (size + len > 180000 && cur.length){ parts.push(cur); cur = []; size = 0; }
    cur.push(st); size += len + 1;
  }
  parts.push(cur);
  for (let i = 0; i < parts.length; i++){
    const body = i === 0 ? {n: parts.length, s: parts[0], e: c.elements} : {n: parts.length, s: parts[i]};
    const js = JSON.stringify(body, (k, v) => (k && k[0] === '_') ? undefined : v);
    if (c._last[i] !== js){ await dset(pkey(nbId, pg.id, i), body); c._last[i] = js; }
  }
  for (let i = parts.length; i < c._parts; i++){ await ddel(pkey(nbId, pg.id, i)); c._last[i] = undefined; }
  c._parts = parts.length;
  const txt = pageText(c.elements);
  if (c._tt !== txt){ c._tt = txt; updateTextIndex(nbId, pg.id, txt); }
}
const dirty = new Set();
let saveT = null, saveChain = Promise.resolve();
function setStatus(t){ if (status !== t){ status = t; refresh(); } }
function markDirty(pg){
  if (pg.wb && pg === curPg() && !miniT) miniT = setTimeout(updateMini, 500);
  dirty.add(pg.id); if (NB) NB._changed = true; setStatus('Saving…');
  clearTimeout(saveT); saveT = setTimeout(flushSave, 900);
}
// saves run one after another, never two at once
export function flushSave(){
  clearTimeout(saveT);
  const run = saveChain.then(doFlush);
  saveChain = run.catch(() => {});
  return run;
}
async function doFlush(){
  if (!NB || !dirty.size) return;
  const nbId = NB.id, nbd = NBD, ids = [...dirty]; dirty.clear();
  try {
    for (const id of ids){ const pg = nbd.pages.find(p => p.id === id); if (pg) await savePage(nbId, pg); }
    if (!dirty.size) setStatus(S.mode === 'memory' ? 'Not saved' : 'Saved');
  } catch(e){
    ids.forEach(i => dirty.add(i)); setStatus('Not saved'); storeError(e);
    clearTimeout(saveT); saveT = setTimeout(flushSave, 8000);
  }
}
function saveNbDoc(){ return dset('nb_' + NB.id, NBD).catch(storeError); }
export async function flushEditor(){ if (!NB) return; if (typing) commitTyping(); await flushSave(); }
export function resetEditorCaches(){ for (const o of [contents, hist, pdfDocs]) for (const k of Object.keys(o)) delete o[k]; }
// photos still referenced by open pages or undo history (never cleaned up)
export function editorAssetRefs(){
  const out = [];
  const add = els => { for (const e of els || []) if (e.asset) out.push(e.asset); };
  for (const c of Object.values(contents)) add(c.elements);
  for (const h of Object.values(hist)) for (const s of [...h.u, ...h.r]) add(s.e);
  return out;
}

/* ---------- undo / redo ---------- */
function H(){ const p = curPg(); return hist[p.id] || (hist[p.id] = {u: [], r: []}); }
export const canUndo = () => { const p = curPg(); return !!(p && hist[p.id] && hist[p.id].u.length); };
export const canRedo = () => { const p = curPg(); return !!(p && hist[p.id] && hist[p.id].r.length); };
function snapshot(){ const c = curC(); return {s: c.strokes.slice(), e: JSON.parse(JSON.stringify(c.elements))}; }
function commitHistory(snap){ const h = H(); h.u.push(snap); if (h.u.length > 100) h.u.shift(); h.r = []; refresh(); markDirty(curPg()); }
function restoreSnap(snap){ const c = curC(); c.strokes = snap.s; c.elements = snap.e; clearSel(); markDirty(curPg()); requestRender(true); refresh(); }
export function undo(){ if (!curC()) return; if (typing) commitTyping(); const h = H(); if (!h.u.length) return; h.r.push(snapshot()); restoreSnap(h.u.pop()); }
export function redo(){ if (!curC()) return; if (typing) commitTyping(); const h = H(); if (!h.r.length) return; h.u.push(snapshot()); restoreSnap(h.r.pop()); }

/* ---------- canvases and camera ---------- */
let stage = null, cvB, cvL, bctx, lctx, abar, typer, fbar, mini = null, ro = null, stageRect = null;
const miniCv = document.createElement('canvas'); let miniT = 0, miniAcc = '#3b6fe0';
let attachWait = [];
let cam = {x: 0, y: 0, s: 1}, minS = .1, maxS = 8, lastW = 0;
let dpr = Math.min(window.devicePixelRatio || 1, 3), desk = '#e7e9ed';
const snapCv = document.createElement('canvas'), snapCtx = snapCv.getContext('2d');
let viewSnap = null;
const whenAttached = () => stage ? Promise.resolve() : new Promise(r => attachWait.push(r));

export function attach(el){
  stage = el; stageRect = null; abarKey = '';
  cvB = document.createElement('canvas'); cvL = document.createElement('canvas');
  bctx = cvB.getContext('2d'); lctx = cvL.getContext('2d');
  abar = document.createElement('div'); abar.id = 'abar'; abar.hidden = true;
  abar.addEventListener('pointerdown', e => e.stopPropagation());
  typer = document.createElement('textarea'); typer.id = 'typer'; typer.hidden = true;
  typer.setAttribute('autocapitalize', 'sentences'); typer.setAttribute('aria-label', 'Text');
  typer.addEventListener('pointerdown', e => e.stopPropagation());
  typer.addEventListener('input', ev => { const e = typingEl(); if (!e) return; formulaInput(ev, e); syncTyper(); });
  typer.addEventListener('pointerup', () => { if (script && script.auto){ script = null; drawFbar(); } });
  typer.addEventListener('keydown', e => { if (e.key === 'Escape'){ e.preventDefault(); commitTyping(); } });
  typer.addEventListener('blur', () => setTimeout(() => { if (typing && document.activeElement !== typer && performance.now() - fbarTouch > 700) commitTyping(); }, 150));
  fbar = document.createElement('div'); fbar.id = 'fbar'; fbar.hidden = true;
  fbar.addEventListener('pointerdown', e => { fbarTouch = performance.now(); e.stopPropagation(); if (e.target.closest('button')) e.preventDefault(); });
  fbar.addEventListener('mousedown', e => e.preventDefault());
  // whiteboard overview: tap or drag on it to jump there
  mini = document.createElement('canvas'); mini.id = 'mini'; mini.hidden = true; mini.setAttribute('aria-label', 'Whiteboard overview');
  let miniId = null;
  const miniGo = e => {
    const pg = curPg(); if (!pg || !pg.wb) return;
    const r = mini.getBoundingClientRect(), k = pg.w / r.width;
    cam.x = stage.clientWidth / 2 - (e.clientX - r.left) * k * cam.s; cam.y = stage.clientHeight / 2 - (e.clientY - r.top) * k * cam.s;
    clampCam(); requestRender(true);
  };
  mini.addEventListener('pointerdown', e => { e.stopPropagation(); if (typing) commitTyping(); miniId = e.pointerId; capture(mini, e); miniGo(e); });
  mini.addEventListener('pointermove', e => { e.stopPropagation(); if (miniId === e.pointerId) miniGo(e); });
  for (const t of ['pointerup', 'pointercancel']) mini.addEventListener(t, e => { e.stopPropagation(); if (miniId === e.pointerId) miniId = null; });
  stage.append(cvB, cvL, mini, abar, typer, fbar);
  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerup', onEnd);
  stage.addEventListener('pointercancel', onEnd);
  stage.addEventListener('wheel', onWheel, {passive: false});
  stage.addEventListener('contextmenu', e => e.preventDefault());
  // iPad Scribble / text selection otherwise swallow Pencil events mid-stroke, leaving dotted lines.
  // Only on the page canvas, so taps on the floating buttons and text boxes still work.
  const noTouchDefault = e => { if (e.target.tagName === 'CANVAS' && e.cancelable) e.preventDefault(); };
  stage.addEventListener('touchstart', noTouchDefault, {passive: false});
  stage.addEventListener('touchmove', noTouchDefault, {passive: false});
  ro = new ResizeObserver(sizeCanvases); ro.observe(stage);
  const w = attachWait; attachWait = []; w.forEach(f => f());
}
export function detach(){
  if (ro) ro.disconnect();
  ro = null; stage = null; mini = null; clearTimeout(miniT); miniT = 0; viewSnap = null; gesture = null; act = null; live = null; typing = null; script = null;
  touches.clear();
  if (rafId) cancelAnimationFrame(rafId); rafId = 0;
}
function sizeCanvases(){
  if (!stage) return;
  stageRect = null;
  const W = stage.clientWidth, Hh = stage.clientHeight; if (!W || !Hh) return;
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  for (const c of [cvB, cvL]){ c.width = Math.round(W * dpr); c.height = Math.round(Hh * dpr); c.style.width = W + 'px'; c.style.height = Hh + 'px'; }
  if (Math.abs(W - lastW) > 1){ lastW = W; fit(); }
  requestRender(true);
}
// all: show the whole whiteboard; otherwise a whiteboard opens at normal writing size, top-left corner
export function fit(all){
  const pg = curPg(); if (!pg || !stage) return;
  if (pg.wb){
    const W = stage.clientWidth, Hh = stage.clientHeight, whole = Math.max(.02, Math.min((W - 48) / pg.w, (Hh - 48) / pg.h));
    const write = Math.min(1.2, (W - 48) / A4.w), s = all ? whole : Math.max(whole, write);
    cam = all ? {s, x: (W - pg.w * s) / 2, y: (Hh - pg.h * s) / 2} : {s, x: 24, y: 24};
    minS = whole * .8; maxS = Math.max(s, write) * 6; return;
  }
  const W = stage.clientWidth, s = Math.max(.05, (W - 48) / pg.w);
  cam = {s, x: (W - pg.w * s) / 2, y: 24}; minS = s * .5; maxS = s * 6;
}
export function fitAndRender(){ fit(true); requestRender(true); }
function clampCam(){
  const pg = curPg(); if (!pg || !stage) return;
  const W = stage.clientWidth, Hh = stage.clientHeight, pw = pg.w * cam.s, ph = pg.h * cam.s;
  cam.x = pw <= W - 48 ? (W - pw) / 2 : Math.min(24, Math.max(W - pw - 24, cam.x));
  cam.y = ph <= Hh - 48 ? Math.max(24, Math.min(cam.y, Hh - ph - 24)) : Math.min(24, Math.max(Hh - ph - 24, cam.y));
}
const toPage = (cx, cy) => [(cx - cam.x) / cam.s, (cy - cam.y) / cam.s];
let rafId = 0, needBase = false;
export function requestRender(base){
  if (base) needBase = true;
  if (!rafId && stage) rafId = requestAnimationFrame(() => {
    rafId = 0; if (!stage) return;
    if (viewSnap) drawSnap(); else if (needBase){ needBase = false; renderBase(); }
    renderLive(); drawMiniView();
  });
}
function updateMini(){
  clearTimeout(miniT); miniT = 0;
  if (!mini) return;
  const pg = curPg(); mini.hidden = !(pg && pg.wb); if (mini.hidden) return;
  const w = 180, h = Math.round(w * pg.h / pg.w), d = Math.min(dpr, 2), k = d * w / pg.w;
  miniCv.width = mini.width = Math.round(w * d); miniCv.height = mini.height = Math.round(h * d);
  mini.style.width = w + 'px'; mini.style.height = h + 'px';
  miniAcc = getComputedStyle(stage).getPropertyValue('--acc').trim() || '#3b6fe0';
  const x = miniCv.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0); drawPage(x, pg, contents[pg.id]);
  drawMiniView();
}
// the overview plus a box showing which part of the whiteboard is on screen
function drawMiniView(){
  const pg = curPg(); if (!mini || mini.hidden || !pg || !pg.wb) return;
  const x = mini.getContext('2d'), k = mini.width / pg.w;
  const [x0, y0] = toPage(0, 0), [x1, y1] = toPage(stage.clientWidth, stage.clientHeight);
  x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(miniCv, 0, 0);
  x.fillStyle = 'rgba(0,0,0,.18)'; x.beginPath(); x.rect(0, 0, mini.width, mini.height);
  x.rect(x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k); x.fill('evenodd');
  x.strokeStyle = miniAcc; x.lineWidth = 2 * Math.min(dpr, 2); x.strokeRect(x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k);
}
function renderBase(){
  const W = stage.clientWidth, Hh = stage.clientHeight;
  desk = getComputedStyle(stage).backgroundColor || desk;
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  bctx.fillStyle = desk; bctx.fillRect(0, 0, W, Hh);
  const pg = curPg(); if (!pg) return;
  const c = contents[pg.id];
  if (pg.pdf != null) pdfBitmap(NB.id, NBD.pdf, pg, pg.w * cam.s * dpr);
  bctx.save(); bctx.translate(cam.x, cam.y); bctx.scale(cam.s, cam.s);
  bctx.shadowColor = 'rgba(0,0,0,.22)'; bctx.shadowBlur = 14; bctx.shadowOffsetY = 2;
  bctx.fillStyle = (PAPERS[pg.paper] || PAPERS.white).fill; bctx.fillRect(0, 0, pg.w, pg.h);
  bctx.shadowColor = 'transparent';
  bctx.beginPath(); bctx.rect(0, 0, pg.w, pg.h); bctx.clip();
  const [vx0, vy0] = toPage(0, 0), [vx1, vy1] = toPage(W, Hh);
  drawPage(bctx, pg, c, {view: [vx0, vy0, vx1, vy1], skip: typing && typing.id});
  bctx.restore();
}
// while pinching or scrolling, move a snapshot of the page instead of redrawing every stroke
function beginView(){
  if (viewSnap || !stage) return;
  snapCv.width = cvB.width; snapCv.height = cvB.height; snapCtx.drawImage(cvB, 0, 0);
  viewSnap = {s: cam.s, x: cam.x, y: cam.y};
}
function drawSnap(){
  const k = cam.s / viewSnap.s;
  bctx.setTransform(1, 0, 0, 1, 0, 0);
  bctx.fillStyle = desk; bctx.fillRect(0, 0, cvB.width, cvB.height);
  bctx.setTransform(k, 0, 0, k, (cam.x - k * viewSnap.x) * dpr, (cam.y - k * viewSnap.y) * dpr);
  bctx.drawImage(snapCv, 0, 0);
}
function endView(){ if (!viewSnap) return; viewSnap = null; clampCam(); requestRender(true); }

/* ---------- live layer: current stroke, lasso, selection ---------- */
let live = null, pred = null, lasso = null, sel = null, selEl = null, eraserAt = null;
function renderLive(){
  const W = stage.clientWidth, Hh = stage.clientHeight;
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0); lctx.clearRect(0, 0, W, Hh);
  const pg = curPg(); if (!pg){ placeAbar(); return; }
  lctx.save(); lctx.translate(cam.x, cam.y); lctx.scale(cam.s, cam.s);
  if (live && live.p.length){
    if (pred && pred.length){
      // draw a little ahead of the pen (predicted points) so ink feels attached to the tip
      const pr = live.p[live.p.length - 1], tmp = {t: live.t, k: live.k, c: live.c, w: live.w, p: live.p.slice()};
      for (const [x, y] of pred) tmp.p.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, pr);
      drawStroke(lctx, tmp, pg.paper);
    } else drawStroke(lctx, live, pg.paper);
  }
  if (lasso && lasso.length > 2){
    lctx.setLineDash([6 / cam.s, 5 / cam.s]); lctx.lineWidth = 1.5 / cam.s; lctx.strokeStyle = '#2050e0';
    lctx.beginPath(); lctx.moveTo(lasso[0], lasso[1]); for (let i = 2; i < lasso.length; i += 2) lctx.lineTo(lasso[i], lasso[i+1]); lctx.stroke();
  }
  const box = selBox();
  if (box){
    lctx.setLineDash([6 / cam.s, 5 / cam.s]); lctx.lineWidth = 1.5 / cam.s; lctx.strokeStyle = '#2050e0';
    lctx.fillStyle = 'rgba(32,80,224,.06)'; lctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    lctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    if (selEl){ lctx.setLineDash([]); const r = 9 / cam.s; lctx.fillStyle = '#fff'; lctx.lineWidth = 2 / cam.s; lctx.beginPath(); lctx.arc(box[2], box[3], r, 0, 7); lctx.fill(); lctx.stroke(); }
  }
  if (eraserAt){ lctx.setLineDash([]); lctx.lineWidth = 1 / cam.s; lctx.strokeStyle = 'rgba(100,100,110,.8)'; lctx.beginPath(); lctx.arc(eraserAt[0], eraserAt[1], SIZES.eraser[TS.eraser.z] / cam.s, 0, 7); lctx.stroke(); }
  lctx.restore();
  if (typing) placeTyper();
  placeAbar();
}
function selBox(){
  const c = curC(); if (!c) return null;
  if (selEl){ const e = c.elements.find(x => x.id === selEl); if (!e){ selEl = null; return null; } return [e.x, e.y, e.x + e.w, e.y + e.h]; }
  if (!sel) return null;
  let b = [1e9, 1e9, -1e9, -1e9], any = false;
  for (const st of sel.strokes){ const s = bbox(st); b = [Math.min(b[0], s[0]), Math.min(b[1], s[1]), Math.max(b[2], s[2]), Math.max(b[3], s[3])]; any = true; }
  for (const e of c.elements) if (sel.els.has(e.id)){ b = [Math.min(b[0], e.x), Math.min(b[1], e.y), Math.max(b[2], e.x + e.w), Math.max(b[3], e.y + e.h)]; any = true; }
  return any ? b : null;
}
function clearSel(){ sel = null; selEl = null; lasso = null; }

/* floating action bar for selections */
let abarKey = '';
function placeAbar(){
  const box = dragging ? null : selBox();
  if (!box){ abar.hidden = true; abarKey = ''; return; }
  const key = selEl ? 'el:' + selEl : 'sel' + (sel && sel.strokes.size ? 1 : 0);
  if (key !== abarKey){ abarKey = key; buildAbar(); }
  abar.hidden = false;
  const W = stage.clientWidth;
  const x = Math.max(8, Math.min(W - abar.offsetWidth - 8, cam.x + (box[0] + box[2]) / 2 * cam.s - abar.offsetWidth / 2));
  let y = cam.y + box[1] * cam.s - abar.offsetHeight - 12;
  if (y < 8) y = Math.min(stage.clientHeight - abar.offsetHeight - 8, cam.y + box[3] * cam.s + 12);
  abar.style.left = x + 'px'; abar.style.top = y + 'px';
}
function abtn(label, fn){ const b = document.createElement('button'); b.className = 't'; b.textContent = label; b.onclick = fn; return b; }
export function deleteSelection(){
  const c = curC(); if (!c || (!sel && !selEl)) return;
  const s = snapshot();
  if (selEl) c.elements = c.elements.filter(x => x.id !== selEl);
  else { c.strokes = c.strokes.filter(x => !sel.strokes.has(x)); c.elements = c.elements.filter(x => !sel.els.has(x.id)); }
  clearSel(); commitHistory(s); requestRender(true);
}
function buildAbar(){
  abar.textContent = '';
  const c = curC();
  if (selEl){
    const e = c.elements.find(x => x.id === selEl);
    if (e && e.type === 'text') abar.append(abtn('Edit', () => startTyping(e.id)));
    abar.append(abtn('Delete', deleteSelection));
    return;
  }
  abar.append(abtn('Delete', deleteSelection));
  abar.append(abtn('Duplicate', () => {
    const s = snapshot(), ns = new Set(), ne = new Set();
    for (const st of sel.strokes){ const k = cloneStroke(st); moveStroke(k, 20, 20); c.strokes.push(k); ns.add(k); }
    for (const e of c.elements.slice()) if (sel.els.has(e.id)){ const k = {...e, id: uid(), x: e.x + 20, y: e.y + 20}; c.elements.push(k); ne.add(k.id); }
    sel = {strokes: ns, els: ne}; commitHistory(s); requestRender(true);
  }));
  if (sel.strokes.size){
    const d = document.createElement('span'); d.className = 'sep'; abar.append(d);
    for (const col of PEN_COLORS){
      const b = document.createElement('button'); b.className = 'sw'; b.style.background = col; b.title = 'Recolor';
      b.onclick = () => {
        const s = snapshot(), ns = new Set();
        c.strokes = c.strokes.map(st => { if (!sel.strokes.has(st)) return st; const k = cloneStroke(st); if (k.t !== 'h') k.c = col; ns.add(k); return k; });
        sel.strokes = ns; commitHistory(s); requestRender(true);
      };
      abar.append(b);
    }
  }
}

/* ---------- pointer input ----------
   Apple Pencil draws; one finger scrolls, two fingers zoom (unless "Draw with finger" is on).
   Two quick two-finger taps undo. */
const touches = new Map();
let gesture = null, act = null, penBusyUntil = 0, dragging = false, tapInfo = null, lastTwoTap = 0;
const rel = e => { const r = stageRect || (stageRect = stage.getBoundingClientRect()); return [e.clientX - r.left, e.clientY - r.top]; };
// capture can throw if the browser already let go of the pointer; never let that drop a stroke
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch(_){} };
const isNav = e => e.pointerType === 'touch' && !finger;
function onDown(e){
  if (!curPg() || !curC()) return;
  closeMenu(); stageRect = null;
  if (e.pointerType === 'pen'){ touches.clear(); tapInfo = null; if (gesture){ gesture = null; endView(); } }
  if (e.pointerType === 'touch' && (act && act.pen || performance.now() < penBusyUntil)) return;
  if (e.pointerType === 'touch' && act && !act.pen){
    // second finger while finger-drawing: cancel the stroke and scroll/zoom instead
    const c = curC(); if (act.changed && act.snap){ c.strokes = act.snap.s; c.elements = act.snap.e; requestRender(true); }
    tapInfo = {t: act.t0 || performance.now(), max: 2, moved: 0, start: new Map([[act.id, [act.sx, act.sy]], [e.pointerId, rel(e)]])};
    touches.set(act.id, act.last || [act.sx, act.sy]); live = null; pred = null; lasso = null; eraserAt = null; act = null; dragging = false;
    touches.set(e.pointerId, rel(e)); startGesture(); return;
  }
  if (isNav(e) || (e.pointerType === 'touch' && touches.size)){
    if (!touches.size) tapInfo = {t: performance.now(), max: 0, moved: 0, start: new Map()};
    touches.set(e.pointerId, rel(e)); capture(stage, e);
    if (tapInfo){ tapInfo.start.set(e.pointerId, rel(e)); tapInfo.max = Math.max(tapInfo.max, touches.size); }
    startGesture(); return;
  }
  if (act) return;
  if (e.button > 0) return;
  capture(stage, e);
  beginAction(e);
}
function onMove(e){
  if (touches.has(e.pointerId)){
    touches.set(e.pointerId, rel(e));
    if (tapInfo && tapInfo.start.has(e.pointerId)){ const s0 = tapInfo.start.get(e.pointerId), q = touches.get(e.pointerId); tapInfo.moved = Math.max(tapInfo.moved, Math.hypot(q[0] - s0[0], q[1] - s0[1])); }
    moveGesture(); return;
  }
  if (act && act.id === e.pointerId){
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of (evs.length ? evs : [e])) moveAction(ev);
    if (act && act.kind === 'draw' && e.getPredictedEvents){
      const pe = e.getPredictedEvents();
      pred = pe.length ? pe.slice(0, 2).map(ev => toPage(...rel(ev))) : null;
    }
    requestRender();
  } else if (!act && e.pointerType === 'pen' && e.buttons && (tool === 'pen' || tool === 'hl') && curC()){
    // Safari cancelled the stroke but the Pencil is still down: carry on drawing instead of losing ink
    beginAction(e);
  } else if (tool === 'eraser' && e.pointerType !== 'touch' && eraserAt){ eraserAt = null; requestRender(); }
}
function onEnd(e){
  if (touches.has(e.pointerId)){ touches.delete(e.pointerId); if (touches.size) startGesture(); else { gesture = null; endView(); checkTwoTap(); } return; }
  if (act && act.id === e.pointerId) endAction(e);
}
function onWheel(e){
  if (!curPg()) return;
  e.preventDefault(); beginView();
  if (e.ctrlKey || e.metaKey){ const [mx, my] = rel(e); zoomAt(mx, my, Math.exp(-e.deltaY * .01)); }
  else { cam.x -= e.deltaX; cam.y -= e.deltaY; }
  requestRender(); clearTimeout(onWheel.t); onWheel.t = setTimeout(endView, 160);
}
function checkTwoTap(){
  const t = tapInfo; tapInfo = null; if (!t) return;
  const now = performance.now();
  if (t.max === 2 && now - t.t < 350 && t.moved < 14){
    if (now - lastTwoTap < 550){ lastTwoTap = 0; undo(); } else lastTwoTap = now;
  } else lastTwoTap = 0;
}
function zoomAt(mx, my, f){ const s = Math.min(maxS, Math.max(minS, cam.s * f)), k = s / cam.s; cam.x = mx - (mx - cam.x) * k; cam.y = my - (my - cam.y) * k; cam.s = s; }
const centroid = pts => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
function startGesture(){
  beginView();
  const pts = [...touches.values()];
  const d = pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0;
  gesture = {c: centroid(pts), d, cam: {...cam}, n: pts.length};
}
function moveGesture(){
  if (!gesture) return;
  const pts = [...touches.values()];
  if (pts.length !== gesture.n){ startGesture(); return; }
  const c = centroid(pts);
  let s = gesture.cam.s;
  if (pts.length > 1 && gesture.d > 10){ const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]); s = Math.min(maxS, Math.max(minS, gesture.cam.s * d / gesture.d)); }
  const px = (gesture.c[0] - gesture.cam.x) / gesture.cam.s, py = (gesture.c[1] - gesture.cam.y) / gesture.cam.s;
  cam = {s, x: c[0] - px * s, y: c[1] - py * s};
  requestRender();
}
const pressureOf = e => (pressure && e.pointerType === 'pen') ? Math.max(.05, Math.min(1, e.pressure || .5)) : .5;
function beginAction(e){
  pred = null;
  if (typing){
    commitTyping();
    if (tool === 'type'){ act = {id: e.pointerId, kind: 'none', pen: e.pointerType === 'pen', changed: false, t0: performance.now()}; return; }
  }
  const [sx, sy] = rel(e), [x, y] = toPage(sx, sy), c = curC();
  act = {id: e.pointerId, pen: e.pointerType === 'pen', snap: snapshot(), changed: false, sx, sy, t0: performance.now()};
  if (tool === 'pen' || tool === 'hl'){
    if (sel || selEl) clearSel();
    act.kind = 'draw';
    live = {t: tool === 'hl' ? 'h' : 'p', k: tool === 'pen' ? TS.pen.k : undefined, c: TS[tool].c, w: SIZES[tool][TS[tool].z], p: []};
    addPoint(x, y, pressureOf(e));
  } else if (tool === 'eraser'){
    act.kind = 'erase'; eraseAt(x, y);
  } else if (tool === 'lasso'){
    const b = sel && selBox();
    if (b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) startMove(x, y);
    else { clearSel(); act.kind = 'lasso'; lasso = [x, y]; }
  } else if (tool === 'type'){
    act.kind = 'type'; act.x = x; act.y = y;
  } else if (tool === 'select'){
    const b = selEl && selBox(), hr = 14 / cam.s;
    if (b && Math.hypot(x - b[2], y - b[3]) < hr){
      const e0 = c.elements.find(q => q.id === selEl);
      act.kind = 'resize'; act.el = {...e0}; act.x0 = x; act.y0 = y; dragging = true;
    } else {
      const hit = [...c.elements].reverse().find(q => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
      if (hit){ selEl = hit.id; sel = null; act.kind = 'moveEl'; act.x0 = x; act.y0 = y; act.el = {...hit}; dragging = false; }
      else { selEl = null; act.kind = 'none'; }
    }
  }
  requestRender();
}
function startMove(x, y){
  const c = curC();
  act.kind = 'moveSel'; act.x0 = x; act.y0 = y; act.lx = x; act.ly = y;
  const ns = new Set();
  c.strokes = c.strokes.map(st => { if (!sel.strokes.has(st)) return st; const k = cloneStroke(st); ns.add(k); return k; });
  c.elements = c.elements.map(e => sel.els.has(e.id) ? {...e} : e);
  sel.strokes = ns;
}
function addPoint(x, y, pr){
  const p = live.p, n = p.length;
  if (n && Math.hypot(x - p[n-3], y - p[n-2]) < .35 / cam.s){ p[n-1] = Math.max(p[n-1], pr); return; }
  p.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(pr * 100) / 100);
  live._path = null; live._b = null;
}
function eraseAt(x, y){
  const c = curC(), r = SIZES.eraser[TS.eraser.z] / cam.s;
  eraserAt = [x, y];
  const keep = c.strokes.filter(st => {
    const b = bbox(st); if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return true;
    const p = st.p, rr = r + st.w / 2;
    for (let i = 0; i < p.length; i += 3) if (Math.hypot(p[i] - x, p[i+1] - y) < rr) return false;
    return true;
  });
  if (keep.length !== c.strokes.length){ c.strokes = keep; act.changed = true; requestRender(true); }
}
function moveAction(e){
  const [sx, sy] = rel(e), [x, y] = toPage(sx, sy), c = curC();
  act.last = [sx, sy];
  if (act.kind === 'draw') addPoint(x, y, pressureOf(e));
  else if (act.kind === 'erase') eraseAt(x, y);
  else if (act.kind === 'lasso') lasso.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
  else if (act.kind === 'moveSel'){
    const dx = x - act.lx, dy = y - act.ly; act.lx = x; act.ly = y; dragging = true;
    for (const st of sel.strokes) moveStroke(st, dx, dy);
    for (const el of c.elements) if (sel.els.has(el.id)){ el.x += dx; el.y += dy; }
    act.changed = true; requestRender(true);
  } else if (act.kind === 'moveEl'){
    if (Math.hypot(sx - act.sx, sy - act.sy) > 4) dragging = true;
    const el = c.elements.find(q => q.id === selEl);
    if (el && dragging){
      if (!act.cloned){ c.elements = c.elements.map(q => q.id === selEl ? {...q} : q); act.cloned = true; }
      const el2 = c.elements.find(q => q.id === selEl);
      el2.x = act.el.x + x - act.x0; el2.y = act.el.y + y - act.y0; act.changed = true; requestRender(true);
    }
  } else if (act.kind === 'resize'){
    if (!act.cloned){ c.elements = c.elements.map(q => q.id === selEl ? {...q} : q); act.cloned = true; }
    const el = c.elements.find(q => q.id === selEl), o = act.el;
    const nw = Math.max(40, o.w + x - act.x0), k = nw / o.w;
    if (el.type === 'img'){ el.w = nw; el.h = o.h * k; }
    else { el.w = nw; el.fs = Math.max(8, Math.round(o.fs * k * 10) / 10); fitText(el); }
    act.changed = true; requestRender(true);
  }
}
function endAction(e){
  const c = curC(), a = act; act = null; dragging = false; pred = null;
  if (a.pen) penBusyUntil = performance.now() + 400;
  if (a.kind === 'draw' && live && live.p.length){
    let st = live; live = null;
    if (shapes){ const sn = snapShape(st); if (sn) st = sn; }
    c.strokes = c.strokes.concat([st]);
    commitHistory(a.snap);
    if (st.t === 'h') requestRender(true);
    else {
      // paint just the new stroke onto the page instead of redrawing everything
      bctx.save(); bctx.setTransform(dpr, 0, 0, dpr, 0, 0); bctx.translate(cam.x, cam.y); bctx.scale(cam.s, cam.s);
      bctx.beginPath(); bctx.rect(0, 0, curPg().w, curPg().h); bctx.clip(); drawStroke(bctx, st, curPg().paper); bctx.restore();
    }
  } else if (a.kind === 'erase'){ eraserAt = null; if (a.changed) commitHistory(a.snap); }
  else if (a.kind === 'lasso'){
    const poly = lasso; lasso = null;
    if (poly && poly.length > 6){
      const inside = (x, y) => { let r = false; for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2){ const xi = poly[i], yi = poly[i+1], xj = poly[j], yj = poly[j+1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r; } return r; };
      const ss = new Set(), es = new Set();
      for (const st of c.strokes){ const p = st.p, n = p.length / 3; let k = 0; for (let i = 0; i < p.length; i += 3) if (inside(p[i], p[i+1])) k++; if (k / n > .6) ss.add(st); }
      for (const el of c.elements) if (inside(el.x + el.w / 2, el.y + el.h / 2)) es.add(el.id);
      sel = (ss.size || es.size) ? {strokes: ss, els: es} : null;
    }
  } else if (a.kind === 'moveSel' || a.kind === 'moveEl' || a.kind === 'resize'){ if (a.changed) commitHistory(a.snap); }
  else if (a.kind === 'type'){
    const [ux, uy] = rel(e);
    if (Math.hypot(ux - a.sx, uy - a.sy) < 12){
      const hit = [...c.elements].reverse().find(q => q.type === 'text' && a.x >= q.x && a.x <= q.x + q.w && a.y >= q.y && a.y <= q.y + q.h);
      if (hit) startTyping(hit.id); else newTextAt(a.x, a.y);
    }
  }
  live = null;
  requestRender(true);
}

/* ---------- keyboard typing ---------- */
let typing = null;
export const isTyping = () => !!typing;
function typingEl(){ const c = curC(); return typing && c ? c.elements.find(q => q.id === typing.id) : null; }
function placeTyper(){
  const e = typingEl(); if (!e){ typer.hidden = true; return; }
  const s = cam.s;
  placeFbar(e);
  Object.assign(typer.style, {left: cam.x + e.x * s + 'px', top: cam.y + e.y * s + 'px', width: e.w * s + 'px', height: Math.max(e.h, e.fs * 1.3 + 12) * s + 'px', padding: 6 * s + 'px', fontSize: e.fs * s + 'px', fontFamily: (FONTS[e.f] || FONTS.sans)[1], color: inkColor(e.c || '#1b1b1f', curPg().paper)});
}
function startTyping(id, snap){
  const c = curC(); if (!c) return;
  if (typing) commitTyping();
  const before = snap || snapshot();
  c.elements = c.elements.map(q => q.id === id ? {...q} : q);
  const e = c.elements.find(q => q.id === id); if (!e) return;
  typing = {id, snap: before, orig: e.text};
  selEl = null; sel = null;
  script = null; setTyperMode(e.m || 't');
  typer.value = e.text; typer.hidden = false; drawFbar(); placeTyper();
  typer.focus();
  try { typer.setSelectionRange(typer.value.length, typer.value.length); } catch(_){}
  requestRender(true);
}
function newTextAt(x, y){
  const pg = curPg(), c = curC(), snap = snapshot(), fs = TS.type.fs;
  const w = Math.max(140, Math.min(440, pg.w - x - 16));
  const e = {id: uid(), type: 'text', text: '', fs, c: TS.type.c, f: TS.type.f || 'sans', m: TS.type.m || 't', w, h: 0,
    x: Math.max(4, Math.min(pg.w - w - 4, x - 6)), y: Math.max(4, Math.min(pg.h - fs * 1.3 - 16, y - fs * .65 - 6))};
  fitText(e);
  c.elements = c.elements.concat([e]);
  startTyping(e.id, snap);
}
export function addTextBox(){
  if (!curC() || !stage) return;
  setTool('type');
  const [cx, cy] = toPage(stage.clientWidth / 2, stage.clientHeight / 3);
  newTextAt(cx, cy);
}
export function commitTyping(){
  const t = typing; if (!t) return; typing = null;
  typer.hidden = true; fbar.hidden = true; script = null; if (document.activeElement === typer) typer.blur();
  const c = curC(); if (!c) return;
  const e = c.elements.find(q => q.id === t.id); if (!e) return;
  const text = typer.value.replace(/\s+$/, '');
  if (!text.trim()){ c.elements = c.elements.filter(q => q.id !== t.id); if (t.orig) commitHistory(t.snap); }
  else { e.text = text; fitText(e); if (text !== t.orig) commitHistory(t.snap); }
  requestRender(true);
}
export function setTypeColor(col){
  TS.type.c = col; savePrefs(); refresh();
  const e = typingEl(); if (e){ e.c = col; placeTyper(); typer.focus(); }
}
export function setTypeFont(f){
  TS.type.f = f; savePrefs(); refresh();
  const e = typingEl(); if (e){ e.f = f; fitText(e); placeTyper(); typer.focus(); }
}
export function setTypeSize(fs){
  TS.type.fs = fs; savePrefs(); refresh();
  const e = typingEl(); if (e){ e.fs = fs; fitText(e); placeTyper(); typer.focus(); }
}

/* ---------- math + chemistry typing ---------- */
const SUP = {'0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','+':'⁺','-':'⁻','−':'⁻','=':'⁼','(':'⁽',')':'⁾','a':'ᵃ','b':'ᵇ','c':'ᶜ','d':'ᵈ','e':'ᵉ','f':'ᶠ','g':'ᵍ','h':'ʰ','i':'ⁱ','j':'ʲ','k':'ᵏ','l':'ˡ','m':'ᵐ','n':'ⁿ','o':'ᵒ','p':'ᵖ','r':'ʳ','s':'ˢ','t':'ᵗ','u':'ᵘ','v':'ᵛ','w':'ʷ','x':'ˣ','y':'ʸ','z':'ᶻ'};
const SUB = {'0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉','+':'₊','-':'₋','−':'₋','=':'₌','(':'₍',')':'₎','a':'ₐ','e':'ₑ','h':'ₕ','i':'ᵢ','j':'ⱼ','k':'ₖ','l':'ₗ','m':'ₘ','n':'ₙ','o':'ₒ','p':'ₚ','r':'ᵣ','s':'ₛ','t':'ₜ','u':'ᵤ','v':'ᵥ','x':'ₓ'};
const toScript = (str, map) => [...str].map(c => map[c] || map[c.toLowerCase()] || c).join('');
const PAIRS = {'->': '→', '<-': '←', '=>': '⇒', '<=': '≤', '>=': '≥', '!=': '≠', '+-': '±', '~=': '≈', '*': '·'};
const MATH_KEYS = ['√', 'π', '·', '×', '÷', '±', '≠', '≈', '≤', '≥', '∞', '°', '→', '⇒', '⇔', '∈', 'ℝ', 'ℕ', 'ℤ', '∠', '⊥', '∥', '△', 'Σ', '∫', 'Δ', 'α', 'β', 'γ', 'δ', 'θ', 'λ', 'μ', 'σ', 'φ', 'ω', '½', '⅓', '¼', '¾'];
const CHEM_KEYS = ['→', '⇌', '←', '↑', '↓', 'Δ', '⁺', '⁻', '²⁺', '³⁺', '²⁻', '³⁻', 'e⁻', '(s)', '(l)', '(g)', '(aq)', '·', '°C', 'δ⁺', 'δ⁻', 'ΔH', '⇄'];
const MODE_TIPS = {m: 'Math: x^2 → x², x_1 → x₁, <= → ≤, -> → →', c: 'Chemistry: H2O → H₂O, Fe^3+ → Fe³⁺, -> → →, <=> → ⇌'};
let script = null, fbarTouch = 0;
function syncTyper(){ const e = typingEl(); if (!e) return; e.text = typer.value; fitText(e); placeTyper(); }
function setTyperMode(m){
  const f = m !== 't';
  typer.setAttribute('autocapitalize', f ? 'off' : 'sentences');
  typer.setAttribute('autocorrect', f ? 'off' : 'on');
  typer.spellcheck = !f;
}
// shortcuts while typing: x^2, x_1, H2O, Fe^3+, ->, <=>
function formulaInput(ev, el){
  const mode = el.m || 't';
  if (ev.inputType !== 'insertText' || !ev.data || ev.data.length !== 1){ if (script && script.auto){ script = null; drawFbar(); } return; }
  const ch = ev.data, pos = typer.selectionStart, v = typer.value;
  if (v[pos - 1] !== ch) return;
  const prev = v[pos - 2] || '';
  const put = (str, back) => typer.setRangeText(str, pos - back, pos, 'end');
  if (script){
    const map = script.k === 'sup' ? SUP : SUB;
    let ok = !!(map[ch] || map[ch.toLowerCase()]), end = false;
    if (script.auto){
      if (/\s/.test(ch)) ok = false;
      else if ('+-−'.includes(ch)){ if (mode === 'c' && script.k === 'sup') end = true; else if (script.n > 0) ok = false; }
      else if (mode === 'c' && !/[0-9]/.test(ch) && script.k === 'sup') ok = false;
    }
    if (ok){ put(toScript(ch, map), 1); script.n++; if (end){ script = null; drawFbar(); } return; }
    if (script.auto){ script = null; drawFbar(); }
    else return;
  }
  if (mode === 't') return;
  if (ch === '^' || ch === '_'){ put('', 1); script = {k: ch === '^' ? 'sup' : 'sub', auto: true, n: 0}; drawFbar(); return; }
  const two = prev + ch;
  if (two === '←>' || two === '≤>'){ put(mode === 'c' ? '⇌' : '⇔', 2); return; }
  if (PAIRS[two]){ put(PAIRS[two], 2); return; }
  if (ch === '*'){ put('·', 1); return; }
  if (mode === 'c' && /[0-9]/.test(ch) && /[A-Za-z)\]₀-₉]/.test(prev)) put(SUB[ch], 1);
}
// clean up a whole box that was typed without shortcuts
function tidyFormula(str, mode){
  str = str.replace(/<=>|<->/g, mode === 'c' ? '⇌' : '⇔');
  for (const [a, b] of Object.entries(PAIRS)) if (a !== '*') str = str.split(a).join(b);
  if (mode === 'c'){
    str = str.replace(/\^(\d*[+\-−]?)/g, (m, g) => toScript(g, SUP));
    str = str.replace(/([A-Za-z)\]])(\d+)/g, (m, a, d) => a + toScript(d, SUB));
  } else {
    str = str.replace(/\^\(([^)]*)\)|\^(-?[0-9a-z]+)/gi, (m, a, b) => toScript(a != null ? a : b, SUP));
    str = str.replace(/_\(([^)]*)\)|_([0-9a-z]+)/gi, (m, a, b) => toScript(a != null ? a : b, SUB));
    str = str.replace(/sqrt/g, '√').replace(/\bpi\b/g, 'π').replace(/\*/g, '·');
  }
  return str;
}
function fbarInsert(str){
  const a = typer.selectionStart, b = typer.selectionEnd;
  typer.setRangeText(str, a, b, 'end'); syncTyper();
}
function drawFbar(){
  const el = typingEl(); if (!el){ fbar.hidden = true; return; }
  const mode = el.m || 't';
  fbar.textContent = '';
  const mk = (label, fn, title, cls) => {
    const b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1; b.textContent = label;
    if (title) b.title = title; if (cls) b.className = cls;
    b.onclick = () => { fn(b); try { typer.focus({preventScroll: true}); } catch(_){ typer.focus(); } };
    return b;
  };
  const sep = () => { const d = document.createElement('span'); d.className = 'sep'; fbar.append(d); };
  const seg = document.createElement('div'); seg.className = 'mseg';
  for (const [m, lab, tip] of [['t', 'Text', 'Normal text'], ['m', 'x² Math', MODE_TIPS.m], ['c', 'H₂O Chem', MODE_TIPS.c]]){
    seg.append(mk(lab, () => { el.m = m; TS.type.m = m; savePrefs(); script = null; setTyperMode(m); drawFbar(); placeTyper(); }, tip, mode === m ? 'on' : ''));
  }
  fbar.append(seg);
  if (mode !== 't'){
    sep();
    for (const [k, lab, tip] of [['sup', 'x²', 'Superscript (or type ^)'], ['sub', 'x₂', 'Subscript (or type _)']]){
      const b = mk(lab, () => {
        const a = typer.selectionStart, z = typer.selectionEnd;
        if (z > a){ typer.setRangeText(toScript(typer.value.slice(a, z), k === 'sup' ? SUP : SUB), a, z, 'end'); syncTyper(); return; }
        script = script && script.k === k ? null : {k, auto: false, n: 0}; drawFbar();
      }, tip);
      b.setAttribute('aria-pressed', String(!!(script && script.k === k)));
      fbar.append(b);
    }
    sep();
    for (const sym of mode === 'c' ? CHEM_KEYS : MATH_KEYS) fbar.append(mk(sym, () => fbarInsert(mode === 'c' && sym[0] === '(' ? ' ' + sym : sym)));
    sep();
    fbar.append(mk('✨ Tidy up', () => {
      const t = tidyFormula(typer.value, mode);
      if (t !== typer.value){ typer.value = t; syncTyper(); toast(mode === 'c' ? 'Formulas formatted' : 'Math formatted'); }
    }, mode === 'c' ? 'Turn H2O into H₂O, -> into → and so on for the whole box' : 'Turn x^2 into x², sqrt into √ and so on for the whole box', 'fx'));
  }
  fbar.hidden = false;
}
function placeFbar(e){
  if (fbar.hidden) return;
  const s = cam.s, W = stage.clientWidth, bw = Math.min(fbar.scrollWidth + 2, W - 16), bh = fbar.offsetHeight || 52;
  const top = cam.y + e.y * s, bottom = top + Math.max(e.h, e.fs * 1.3 + 12) * s;
  let y = top - bh - 10; if (y < 8) y = Math.min(bottom + 10, stage.clientHeight - bh - 8);
  const x = Math.max(8, Math.min(W - bw - 8, cam.x + e.x * s));
  fbar.style.left = x + 'px'; fbar.style.top = Math.max(8, y) + 'px';
}

/* ---------- tools ---------- */
export function setTool(k){
  tool = k;
  if (k !== 'lasso') sel = null;
  if (k !== 'select') selEl = null;
  refresh(); requestRender();
}
export function toggleShapes(){ shapes = !shapes; refresh(); toast(shapes ? 'Shapes on: lines, boxes and circles snap clean' : 'Shapes off'); }
export function toggleFinger(){
  finger = !finger; savePrefs(); refresh();
  toast(finger ? 'Finger draws. Use two fingers to scroll and zoom.' : 'Only Apple Pencil draws. One finger scrolls.');
}
export function setToolColor(c){ TS[tool].c = c; savePrefs(); refresh(); }
// a colour picked with the custom picker stays as a swatch (last 6)
export function keepColor(c){ recent = [c, ...recent.filter(x => x !== c)].slice(0, 6); setToolColor(c); }
export function togglePressure(){ pressure = !pressure; savePrefs(); refresh(); toast(pressure ? 'Pressure on: press harder for thicker lines' : 'Pressure off: every line has the same width'); }
export function setToolSize(i){ TS[tool].z = i; savePrefs(); refresh(); }
export function setPenKind(k){ TS.pen.k = k; savePrefs(); refresh(); }

/* ---------- notes vs whiteboards: a page with wb:1 is a whiteboard; arrows only flip through pages of one kind ---------- */
export const isBoard = () => !!(curPg() && curPg().wb);
const sameKind = (pg, b) => !!pg.wb === b;
export const kindPages = () => NBD ? NBD.pages.map((p, i) => i).filter(i => sameKind(NBD.pages[i], isBoard())) : [];
function stepIndex(d){ const b = isBoard(); for (let j = pi + d; NBD && j >= 0 && j < NBD.pages.length; j += d) if (sameKind(NBD.pages[j], b)) return j; return -1; }
export const canStep = d => stepIndex(d) >= 0;
export const stepPage = d => { const j = stepIndex(d); if (j >= 0) gotoPage(j); };
let lastOf = {};   // id of the last page you were on, per kind (ids, because positions shift when pages are added)
export function newBoard(key){
  const b = BOARDS.find(x => x[0] === key) || BOARDS[0], cur = curPg();
  return {id: uid(), bg: cur && cur.wb ? cur.bg : 'dotted', pdf: null, paper: cur && cur.pdf == null ? cur.paper : 'white', w: b[2], h: b[3], wb: 1};
}
// size: whiteboard size key, used when the notebook has no whiteboard yet
export function switchKind(b, size){
  if (!NBD || isBoard() === b) return;
  const k = NBD.pages.findIndex(p => p.id === lastOf[b]), j = k >= 0 ? k : NBD.pages.findIndex(p => sameKind(p, b));
  if (j >= 0) return gotoPage(j);
  return insertPage(b ? newBoard(size) : {id: uid(), bg: 'lined', pdf: null, paper: 'white', w: A4.w, h: A4.h});
}
export const hasKind = b => !!NBD && NBD.pages.some(p => sameKind(p, b));

/* ---------- open, navigate, pages ---------- */
export async function openNotebook(id, opts){
  opts = opts || {};
  const meta = app.idx.notebooks.find(n => n.id === id); if (!meta) return;
  toast('Opening…', {sticky: true});
  let d;
  try { d = await dget('nb_' + id); } catch(e){ toast('Could not open this notebook.'); return; }
  if (!d || !d.pages || !d.pages.length){ toast('This notebook could not be loaded.'); return; }
  hideToast();
  const explicit = opts.pdfPage != null || opts.pageId || opts.page != null;
  let want = opts.board;
  // notebook with both notes and whiteboards: ask which to open
  if (!explicit && want == null && d.pages.some(p => p.wb) && d.pages.some(p => !p.wb) && hooks.chooseKind){
    want = await hooks.chooseKind(meta); if (want == null) return;
  }
  NB = meta; NBD = d; pi = 0; lastOf = {}; lastW = 0; clearSel(); live = null; act = null;
  status = S.mode === 'memory' ? 'Not saved' : '';
  let k = -1;
  if (opts.pdfPage != null) k = NBD.pages.findIndex(p => p.pdf === opts.pdfPage);
  else if (opts.pageId) k = NBD.pages.findIndex(p => p.id === opts.pageId);
  else if (opts.page != null) k = opts.page;
  else k = meta.last || 0;   // reopen where you left off
  pi = Math.max(0, Math.min(k, NBD.pages.length - 1));
  if (want != null && !sameKind(NBD.pages[pi], want)) pi = Math.max(0, NBD.pages.findIndex(p => sameKind(p, want)));
  app.view = 'editor'; app.menu = null; refresh();
  await whenAttached();
  if (NB !== meta) return;
  sizeCanvases();
  await gotoPage(pi, true);
  if (sideOpen) warmSide();
}
export async function gotoPage(i, force){
  if (!NBD || i < 0 || i >= NBD.pages.length || (i === pi && !force)) return;
  if (typing) commitTyping();
  if (act){ act = null; live = null; pred = null; }
  const prev = curPg(); if (prev && i !== pi){ refreshThumb(prev); lastOf[!!prev.wb] = prev.id; }
  pi = i; clearSel(); refresh();
  const pg = curPg();
  await loadPage(NB.id, pg);
  if (curPg() !== pg || !stage) return;
  lastW = stage.clientWidth; fit(); requestRender(true); updateMini(); refresh();
  const nx = NBD.pages[i + 1]; if (nx) loadPage(NB.id, nx).catch(() => {});
}
export async function closeNotebook(){
  if (!NB) return;
  if (typing) commitTyping();
  await flushSave();
  if (dirty.size){ toast('Some changes could not be saved yet. Wait a moment and try again.'); return; }
  let ch = false;
  if (NB._changed){ NB.modified = Date.now(); NB.pages = NBD.pages.length; delete NB._changed; ch = true; }
  if (NB.last !== pi){ NB.last = pi; ch = true; }
  if (ch) saveIndex();
  NB = null; NBD = null; clearSel(); clearPdfCache();
  app.view = 'lib'; refresh();
}
export function renameNotebook(v){ if (!NB) return; NB.title = v; saveIndex(); refresh(); }
export function newPageLike(tpl){
  const cur = curPg();
  const base = cur.pdf != null ? {paper: 'white', w: A4.w, h: A4.h} : {paper: cur.paper, w: cur.w, h: cur.h, ...(cur.wb ? {wb: 1} : {})};
  return {id: uid(), bg: tpl, pdf: null, ...base};
}
function bumpSide(){ sideVer++; refresh(); }
export async function insertPage(pg){
  await flushSave();
  NBD.pages.splice(pi + 1, 0, pg);
  if (!contents[pg.id]) contents[pg.id] = {strokes: [], elements: [], _parts: 1, _last: [], _tt: ''};
  NB._changed = true; await saveNbDoc(); bumpSide(); await gotoPage(pi + 1);
}
export async function duplicatePage(){
  const cur = curPg(), c = await loadPage(NB.id, cur);
  const pg = {...cur, id: uid()};
  contents[pg.id] = {strokes: c.strokes.map(cloneStroke), elements: JSON.parse(JSON.stringify(c.elements)), _parts: 1, _last: []};
  await insertPage(pg); markDirty(pg);
}
export async function deletePage(){
  if (NBD.pages.length < 2) return;
  if (typing) commitTyping();
  const pg = curPg(), at = pi, nb = NB, nbd = NBD;
  await flushSave();
  const c = contents[pg.id];
  NBD.pages.splice(pi, 1); NB._changed = true; await saveNbDoc();
  const parts = c ? c._parts : 1;
  for (let i = 0; i < parts; i++) ddel(pkey(NB.id, pg.id, i)).catch(() => {});
  updateTextIndex(NB.id, pg.id, '');
  delete contents[pg.id];
  // stay with the same kind (notes or whiteboards) if there is one left
  const same = NBD.pages.map((p, i) => i).filter(i => sameKind(NBD.pages[i], !!pg.wb));
  const to = same.length ? (same.find(i => i >= at) ?? same[same.length - 1]) : Math.min(at, NBD.pages.length - 1);
  pi = -1; bumpSide(); gotoPage(to, true);
  if (c) toast((pg.wb ? 'Whiteboard' : 'Page') + ' deleted', {action: {label: 'Undo', fn: async () => {
    if (NB !== nb || NBD !== nbd){ toast('Open the notebook again to keep working.'); return; }
    const k = Math.min(at, NBD.pages.length);
    NBD.pages.splice(k, 0, pg);
    contents[pg.id] = {strokes: c.strokes, elements: c.elements, _parts: 1, _last: []};
    NB._changed = true; await saveNbDoc(); markDirty(pg); bumpSide(); await gotoPage(k, true);
  }}});
}
export async function movePage(d){
  const j = stepIndex(d); if (j < 0) return;
  const a = NBD.pages; [a[pi], a[j]] = [a[j], a[pi]]; pi = j; NB._changed = true;
  await saveNbDoc(); bumpSide();
}
export async function changePaper(pg, v){
  pg.bg = v.tpl; pg.paper = v.paper; NB._changed = true;
  await saveNbDoc(); requestRender(true); updateMini(); refreshThumb(pg); bumpSide();
}

/* photos and PDFs: every picture or PDF page becomes an image you can move and resize */
export const isPdfFile = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const jpeg = cv => new Promise((r, no) => cv.toBlob(b => b ? r(b) : no(new Error('encode')), 'image/jpeg', .86));
// returns [{asset, w, h}]: w and h in page units (a PDF page keeps its paper size)
async function fileImages(file){
  const out = [];
  if (isPdfFile(file)){
    if (!window.pdfjsLib) throw new Error('nopdf');
    const doc = await pdfjsLib.getDocument({data: new Uint8Array(await file.arrayBuffer())}).promise;
    try {
      if (doc.numPages > 100) throw new Error('big');
      for (let i = 1; i <= doc.numPages; i++){
        const p = await doc.getPage(i), vp1 = p.getViewport({scale: 1});
        const vp = p.getViewport({scale: Math.min(2.5, 1800 / Math.max(vp1.width, vp1.height))});
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
        await p.render({canvasContext: x, viewport: vp}).promise;
        out.push({asset: await uploadAsset(await jpeg(cv)), w: vp1.width, h: vp1.height}); cv.width = 0;
        if (doc.numPages > 1) toast('Adding PDF… page ' + i + ' of ' + doc.numPages, {sticky: true});
      }
    } finally { doc.destroy(); }
  } else {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    out.push({asset: await uploadAsset(await jpeg(cv)), w: cv.width, h: cv.height});
  }
  return out;
}
// own: each picture / PDF page becomes its own new page; otherwise it goes on the page or whiteboard you're on
export async function insertFile(file, own){
  const pg0 = curPg(); if (!curC() || !pg0) return;
  if (typing) commitTyping();
  toast(isPdfFile(file) ? 'Adding PDF…' : 'Adding picture…', {sticky: true});
  let items;
  try { items = await fileImages(file); }
  catch(e){ toast(e.message === 'big' ? 'That PDF has over 100 pages. Use "Import PDF" in the library to make it its own notebook.' : e.message === 'nopdf' ? 'The PDF reader failed to load. Check your connection and reload.' : 'Could not add that file.'); return; }
  if (curPg() !== pg0){ toast('Stay on the page while it is added. Try again.'); return; }
  if (own){
    await flushSave();
    const pages = items.map(it => {
      const k = isPdfFile(file) ? 1 : 842 / Math.max(it.w, it.h), w = Math.round(it.w * k * 10) / 10, h = Math.round(it.h * k * 10) / 10;
      const pg = {id: uid(), bg: 'blank', pdf: null, paper: 'white', w, h};
      contents[pg.id] = {strokes: [], elements: [{id: uid(), type: 'img', asset: it.asset, x: 0, y: 0, w, h}], _parts: 1, _last: [], _tt: ''};
      return pg;
    });
    NBD.pages.splice(pi + 1, 0, ...pages); NB._changed = true;
    await saveNbDoc(); pages.forEach(markDirty); bumpSide();
    toast(pages.length === 1 ? 'Added as a new page' : 'Added as ' + pages.length + ' new pages');
    await gotoPage(pi + 1);
    return;
  }
  const pg = curPg(), c = curC(), s = snapshot();
  const vw = stage.clientWidth / cam.s, vh = stage.clientHeight / cam.s, [vx0, vy0] = toPage(0, 0);
  // lay the pictures out in rows as wide as the page, then move the whole block next to where you're looking
  let x = 0, y = 0, rowH = 0, bw = 0;
  const els = items.map(it => {
    const sc = Math.min(1, pg.w * .6 / it.w, pg.h * .6 / it.h, vw * .8 / it.w, vh * .8 / it.h), w = it.w * sc, h = it.h * sc;
    if (x && x + w > pg.w - 16){ x = 0; y += rowH + 16; rowH = 0; }
    const e = {id: uid(), type: 'img', asset: it.asset, w, h, x, y};
    x += w + 16; rowH = Math.max(rowH, h); bw = Math.max(bw, x - 16); return e;
  });
  const ox = Math.max(8, Math.min(pg.w - bw - 8, vx0 + 16)), oy = Math.max(8, Math.min(pg.h - (y + rowH) - 8, vy0 + 16));
  for (const e of els){ e.x = Math.max(0, Math.min(pg.w - e.w, e.x + ox)); e.y = Math.max(0, Math.min(pg.h - e.h, e.y + oy)); }
  if (els.length === 1){ const e = els[0], [cx, cy] = toPage(stage.clientWidth / 2, stage.clientHeight / 2); e.x = Math.max(0, Math.min(pg.w - e.w, cx - e.w / 2)); e.y = Math.max(0, Math.min(pg.h - e.h, cy - e.h / 2)); }
  c.elements = c.elements.concat(els); tool = 'select'; selEl = els.length === 1 ? els[0].id : null;
  commitHistory(s); requestRender(true); hideToast();
}

/* sidebar thumbnails */
export function toggleSide(){ sideOpen = !sideOpen; refresh(); if (sideOpen) warmSide(); }
function warmSide(){
  const nbId = NB.id, nbd = NBD;
  (async () => { for (const pg of nbd.pages.slice()){ if (!NB || NB.id !== nbId || !sideOpen) return; try { await loadPage(nbId, pg); } catch(e){} refreshThumb(pg); } })();
}
export function drawThumb(pg, cv){
  if (!cv) return;
  const x = cv.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height);
  const k = cv.width / pg.w; x.scale(k, k); drawPage(x, pg, contents[pg.id]);
}
export function refreshThumb(pg){
  if (!sideOpen) return;
  const b = document.querySelector('#side [data-id="' + pg.id + '"] canvas'); if (b) drawThumb(pg, b);
}

/* export */
export async function exportPdf(){
  if (!window.jspdf){ toast('The PDF tool failed to load. Check your connection.'); return; }
  if (typing) commitTyping();
  await flushSave();
  toast('Making PDF…', {sticky: true});
  try {
    const {jsPDF} = window.jspdf; let doc = null;
    const nb = NB, nbd = NBD;
    for (let i = 0; i < nbd.pages.length; i++){
      const pg = nbd.pages[i];
      const c = await loadPage(nb.id, pg);
      if (pg.pdf != null) await pdfBitmap(nb.id, nbd.pdf, pg, pg.w * 2.5);
      for (const e of c.elements) if (e.type === 'img') await getImg(e.asset)._ready;
      const sc = Math.min(2.5, Math.sqrt(12e6 / (pg.w * pg.h)));   // iPad refuses canvases over ~16 million pixels
      const cv = document.createElement('canvas'); cv.width = Math.round(pg.w * sc); cv.height = Math.round(pg.h * sc);
      const x = cv.getContext('2d'); x.scale(sc, sc); drawPage(x, pg, c);
      const o = pg.w > pg.h ? 'landscape' : 'portrait';
      if (!doc) doc = new jsPDF({unit: 'pt', format: [pg.w, pg.h], orientation: o}); else doc.addPage([pg.w, pg.h], o);
      doc.addImage(cv.toDataURL('image/jpeg', .9), 'JPEG', 0, 0, pg.w, pg.h);
      cv.width = 0;
      if (nbd.pages.length > 4) toast('Making PDF… ' + (i + 1) + ' of ' + nbd.pages.length, {sticky: true});
    }
    hideToast();
    saveFile(safeName(nb.title) + '.pdf', doc.output('blob'));
  } catch(e){ toast('Could not make the PDF.'); }
}

/* ---------- keyboard shortcuts ---------- */
const KEY_TOOLS = {p: 'pen', h: 'hl', e: 'eraser', l: 'lasso', t: 'type', v: 'select'};
document.addEventListener('keydown', e => {
  if (app.view !== 'editor' || app.dialog || !NBD) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (mod && k === 'z'){ e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && k === 'y'){ e.preventDefault(); redo(); }
  else if (mod || e.altKey) return;
  else if (e.key === 'ArrowRight' || e.key === 'PageDown'){ e.preventDefault(); stepPage(1); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp'){ e.preventDefault(); stepPage(-1); }
  else if (e.key === 'Delete' || e.key === 'Backspace'){ if (sel || selEl){ e.preventDefault(); deleteSelection(); } }
  else if (e.key === 'Escape'){ if (sel || selEl){ clearSel(); requestRender(); } else if (app.menu) closeMenu(); }
  else if (KEY_TOOLS[k]) setTool(KEY_TOOLS[k]);
  else if (k === 's') toggleShapes();
  else if (k === '0') fitAndRender();
});
