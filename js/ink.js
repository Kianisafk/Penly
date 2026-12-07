// Drawing: paper templates, pen strokes, text boxes, photos and PDF pages.
// Pure canvas code shared by the editor, thumbnails and PDF export.
import {PAPERS, FONTS} from './util.js';
import {getBlob} from './store.js';

// the editor sets these so late-loading photos and PDF pages repaint
export const hooks = {repaint(){}, pageReady(pg){}};

/* ---------- paper templates ---------- */
// v = [x0, y0, x1, y1]: only draw the lines on screen (whiteboards are huge)
export function drawTemplate(ctx, tpl, paper, w, h, v){
  const P = PAPERS[paper] || PAPERS.white;
  ctx.fillStyle = P.fill; ctx.fillRect(0, 0, w, h);
  const [vx0, vy0, vx1, vy1] = v || [0, 0, w, h];
  const from = (a, sp, o) => o + Math.max(0, Math.ceil((a - o) / sp)) * sp;
  ctx.strokeStyle = P.line; ctx.lineWidth = .6; ctx.beginPath();
  const H = (y, x0 = 0, x1 = w) => { ctx.moveTo(x0, y); ctx.lineTo(x1, y); };
  const V = (x, y0 = 0, y1 = h) => { ctx.moveTo(x, y0); ctx.lineTo(x, y1); };
  if (tpl === 'lined' || tpl === 'narrow'){
    const sp = tpl === 'lined' ? 28 : 21;
    for (let y = from(vy0, sp, 76); y < Math.min(h - 24, vy1 + 1); y += sp) H(y);
    ctx.stroke(); ctx.beginPath(); ctx.strokeStyle = P.acc; V(64); ctx.stroke();
  } else if (tpl === 'grid' || tpl === 'smallgrid'){
    const sp = tpl === 'grid' ? 20 : 12;
    for (let x = from(vx0, sp, sp); x < Math.min(w, vx1 + 1); x += sp) V(x);
    for (let y = from(vy0, sp, sp); y < Math.min(h, vy1 + 1); y += sp) H(y);
    ctx.stroke();
  } else if (tpl === 'dotted'){
    ctx.fillStyle = P.line; ctx.beginPath();
    for (let y = from(vy0 - 2, 20, 20); y < Math.min(h, vy1 + 2); y += 20) for (let x = from(vx0 - 2, 20, 20); x < Math.min(w, vx1 + 2); x += 20){ ctx.moveTo(x + 1.1, y); ctx.arc(x, y, 1.1, 0, 7); }
    ctx.fill();
  } else if (tpl === 'cornell'){
    const head = 96, cue = Math.min(170, w * .28), sum = h - 150;
    for (let y = head + 28; y < sum - 4; y += 28) H(y, cue);
    ctx.stroke(); ctx.beginPath(); ctx.strokeStyle = P.acc; ctx.lineWidth = 1.2;
    H(head); H(sum); V(cue, head, sum); ctx.stroke();
  } else if (tpl === 'music'){
    // staves of five lines, 7pt apart, with room between them for notes and lyrics
    ctx.lineWidth = .7;
    const gap = 7, staff = gap * 4, step = staff + 44, mx = 40;
    for (let y = 70; y + staff < h - 40; y += step) for (let i = 0; i < 5; i++) H(y + i * gap, mx, w - mx);
    ctx.stroke();
  }
}

/* ---------- strokes ----------
   A stroke is {t: 'p' pen | 'h' highlighter, k: pen kind, c: color, w: width, p: [x, y, pressure, x, y, pressure, …]} */
export function bbox(st){
  if (st._b) return st._b;
  const p = st.p; let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (let i = 0; i < p.length; i += 3){ const x = p[i], y = p[i+1]; if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  const m = st.w * 1.3 + 1;
  return st._b = [a - m, b - m, c + m, d + m];
}
function radius(st, pr, ang){
  if (st.t === 'h') return st.w / 2;
  switch (st.k){
    case 'b': return st.w * (.42 + .16 * pr);
    case 'f': return st.w * (.3 + .9 * pr) / 2 * (.3 + 1.05 * Math.abs(Math.sin((ang || 0) - Math.PI / 4))) * 1.2;
    case 'r': return st.w * (.08 + 1.6 * Math.pow(pr, 1.4)) / 2 * 1.5;
    case 'c': return st.w * (.38 + .45 * pr) / 2;
    default: return st.w * (.35 + .9 * pr) / 2;
  }
}
let noiseCv = null;
const patCache = {};
function pencilFill(ctx, color){
  if (patCache[color]) return patCache[color];
  if (!noiseCv){
    noiseCv = document.createElement('canvas'); noiseCv.width = noiseCv.height = 48;
    const x = noiseCv.getContext('2d'), im = x.createImageData(48, 48);
    for (let i = 0; i < im.data.length; i += 4){ const a = Math.random(); im.data[i+3] = a < .22 ? 30 : a < .55 ? 150 : 235; }
    x.putImageData(im, 0, 0);
  }
  const c = document.createElement('canvas'); c.width = c.height = 48;
  const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 48, 48);
  x.globalCompositeOperation = 'destination-in'; x.drawImage(noiseCv, 0, 0);
  return patCache[color] = ctx.createPattern(c, 'repeat');
}
// The outline of a stroke as one filled shape. Edges run through the midpoints of
// neighbouring samples with quadratic curves, so ink looks smooth instead of faceted.
export function strokePath(st){
  if (st._path) return st._path;
  const p = st.p, n = p.length / 3, path = new Path2D();
  if (n === 1){ path.arc(p[0], p[1], Math.max(.3, radius(st, p[2], 0)), 0, 7); return st._path = path; }
  const L = [], R = [], ang = [], rad = [];
  for (let i = 0; i < n; i++){
    const a = Math.max(i - 1, 0) * 3, b = Math.min(i + 1, n - 1) * 3;
    const dx = p[b] - p[a], dy = p[b+1] - p[a+1], len = Math.hypot(dx, dy) || 1;
    let r = radius(st, p[i*3+2], Math.atan2(dy, dx));
    if (st.k === 'r' || st.k === 'f'){ const f = Math.min(1, (i + 1) / 5, (n - i) / 5); r *= .45 + .55 * f; }
    r = Math.max(.15, r);
    const nx = -dy / len, ny = dx / len, x = p[i*3], y = p[i*3+1];
    L.push(x + nx * r, y + ny * r); R.push(x - nx * r, y - ny * r); ang.push(Math.atan2(ny, nx)); rad.push(r);
  }
  path.moveTo(L[0], L[1]);
  for (let i = 1; i < n - 1; i++) path.quadraticCurveTo(L[i*2], L[i*2+1], (L[i*2] + L[i*2+2]) / 2, (L[i*2+1] + L[i*2+3]) / 2);
  path.lineTo(L[(n-1)*2], L[(n-1)*2+1]);
  const e = (n - 1) * 3;
  path.arc(p[e], p[e+1], rad[n-1], ang[n-1], ang[n-1] - Math.PI, true);
  for (let i = n - 2; i >= 1; i--) path.quadraticCurveTo(R[i*2], R[i*2+1], (R[i*2] + R[i*2-2]) / 2, (R[i*2+1] + R[i*2-1]) / 2);
  path.lineTo(R[0], R[1]);
  path.arc(p[0], p[1], rad[0], ang[0] + Math.PI, ang[0], true);
  path.closePath();
  return st._path = path;
}
export const inkColor = (c, paper) => ((PAPERS[paper] || {}).dark && c === '#1b1b1f') ? '#f2f3f5' : c;
export function drawStroke(ctx, st, paper){
  const col = inkColor(st.c, paper);
  ctx.fillStyle = (st.k === 'c' && st.t !== 'h') ? pencilFill(ctx, col) : col;
  ctx.globalAlpha = st.t === 'h' ? .38 : st.k === 'c' ? .92 : 1;
  ctx.fill(strokePath(st));
  ctx.globalAlpha = 1;
}
export function drawStrokes(ctx, strokes, paper, view){
  const vis = st => { if (!view) return true; const b = bbox(st); return b[2] >= view[0] && b[0] <= view[2] && b[3] >= view[1] && b[1] <= view[3]; };
  // highlighter goes underneath the ink
  for (const st of strokes) if (st.t === 'h' && vis(st)) drawStroke(ctx, st, paper);
  for (const st of strokes) if (st.t !== 'h' && vis(st)) drawStroke(ctx, st, paper);
}
export const cloneStroke = st => ({t: st.t, k: st.k, c: st.c, w: st.w, p: st.p.slice()});
export function moveStroke(st, dx, dy){
  const p = st.p;
  for (let i = 0; i < p.length; i += 3){ p[i] = Math.round((p[i] + dx) * 10) / 10; p[i+1] = Math.round((p[i+1] + dy) * 10) / 10; }
  st._b = null; st._path = null;
}

/* shape recognition: a hand-drawn line, rectangle or ellipse becomes a clean one */
export function snapShape(st){
  const p = st.p, n = p.length / 3; if (n < 6) return null;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const prs = [];
  for (let i = 0; i < n; i++){ const x = p[i*3], y = p[i*3+1]; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); prs.push(p[i*3+2]); }
  const bw = x1 - x0, bh = y1 - y0, diag = Math.hypot(bw, bh); if (diag < 30) return null;
  const fx = p[0], fy = p[1], lx = p[(n-1)*3], ly = p[(n-1)*3+1];
  const gap = Math.hypot(fx - lx, fy - ly);
  let pts = null;
  const interp = (vs, steps) => { const out = []; for (let k = 0; k < vs.length - 1; k++){ const [ax, ay] = vs[k], [bx, by] = vs[k+1]; for (let s = 0; s <= steps; s++){ const t = s / steps; out.push([ax + (bx - ax) * t, ay + (by - ay) * t]); } } return out; };
  if (gap > diag * .25){
    const len = Math.hypot(lx - fx, ly - fy); if (!len) return null;
    const dx = lx - fx, dy = ly - fy, c = lx * fy - ly * fx; let md = 0;
    for (let i = 0; i < n; i++) md = Math.max(md, Math.abs(dy * p[i*3] - dx * p[i*3+1] + c) / len);
    if (md < Math.max(6, len * .06)) pts = interp([[fx, fy], [lx, ly]], 24);
  } else {
    if (bw < 15 || bh < 15) return null;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = bw / 2, ry = bh / 2;
    let es = 0, rs = 0;
    for (let i = 0; i < n; i++){
      const x = p[i*3], y = p[i*3+1], ex = (x - cx) / rx, ey = (y - cy) / ry;
      es += Math.abs(Math.sqrt(ex * ex + ey * ey) - 1);
      rs += Math.min(Math.abs(x - x0), Math.abs(x - x1), Math.abs(y - y0), Math.abs(y - y1)) / Math.min(rx, ry);
    }
    es /= n; rs /= n;
    if (rs < es && rs < .12) pts = interp([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], 16);
    else if (es < .15){ pts = []; for (let i = 0; i <= 72; i++){ const a = i / 72 * Math.PI * 2; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } }
  }
  if (!pts) return null;
  prs.sort((a, b) => a - b); const pr = prs[prs.length >> 1];
  const out = []; for (const [x, y] of pts) out.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, pr);
  return {t: st.t, k: st.k, c: st.c, w: st.w, p: out};
}

/* ---------- text boxes and photos ---------- */
const imgCache = {};
export function getImg(id){
  if (imgCache[id]) return imgCache[id];
  const im = new Image();
  im._ready = getBlob(id).then(b => new Promise(r => {
    if (!b){ r(); return; }
    im.onload = () => { hooks.repaint(); r(); };
    im.onerror = () => r();
    im.src = URL.createObjectURL(b);
  })).catch(() => {});
  return imgCache[id] = im;
}
export const measureCtx = document.createElement('canvas').getContext('2d');
export function wrapLines(ctx, text, maxW){
  const out = [];
  for (const para of String(text).split('\n')){
    let line = '';
    for (const word of para.split(' ')){
      const t = line ? line + ' ' + word : word;
      if (ctx.measureText(t).width > maxW && line){ out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
export const textFont = (fs, f) => '500 ' + fs + 'px ' + (FONTS[f] || FONTS.sans)[1];
export function fitText(e){
  measureCtx.font = textFont(e.fs, e.f);
  e.h = Math.ceil(wrapLines(measureCtx, e.text, e.w - 12).length * e.fs * 1.3 + 12);
}
function drawElements(ctx, pg, c, skipId){
  for (const e of c.elements){
    if (skipId && e.id === skipId) continue;
    if (e.type === 'img'){
      const im = getImg(e.asset);
      if (im.complete && im.naturalWidth) ctx.drawImage(im, e.x, e.y, e.w, e.h);
      else { ctx.fillStyle = 'rgba(128,128,128,.15)'; ctx.fillRect(e.x, e.y, e.w, e.h); }
    } else {
      ctx.font = textFont(e.fs, e.f); ctx.fillStyle = inkColor(e.c || '#1b1b1f', pg.paper); ctx.textBaseline = 'top';
      wrapLines(ctx, e.text, e.w - 12).forEach((l, i) => ctx.fillText(l, e.x + 6, e.y + 6 + i * e.fs * 1.3));
    }
  }
}

/* ---------- PDF pages ---------- */
export const pdfDocs = {}, pdfCache = new Map();
function getPdf(nbId, asset){
  if (!pdfDocs[nbId]){
    pdfDocs[nbId] = (async () => {
      if (!window.pdfjsLib) throw new Error('pdf.js missing');
      const blob = await getBlob(asset); if (!blob) throw new Error('pdf missing');
      return pdfjsLib.getDocument({data: new Uint8Array(await blob.arrayBuffer())}).promise;
    })();
    pdfDocs[nbId].catch(() => { delete pdfDocs[nbId]; });
  }
  return pdfDocs[nbId];
}
export async function pdfBitmap(nbId, asset, pg, targetW){
  const key = pg.id, have = pdfCache.get(key);
  if (have && (have.busy || have.w >= targetW * .8 || have.failed)) return have;
  const entry = {cv: have && have.cv, w: have ? have.w : 0, busy: true};
  pdfCache.set(key, entry);
  try {
    const doc = await getPdf(nbId, asset);
    const page = await doc.getPage(pg.pdf + 1);
    const vp1 = page.getViewport({scale: 1});
    const vp = page.getViewport({scale: Math.min(targetW * 1.25, 3200) / vp1.width});
    const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    await page.render({canvasContext: cv.getContext('2d'), viewport: vp}).promise;
    if (entry.cv && entry.cv !== cv) entry.cv.width = 0;
    entry.cv = cv; entry.w = cv.width; entry.busy = false;
    pdfCache.delete(key); pdfCache.set(key, entry);
    while (pdfCache.size > 8){ const k = pdfCache.keys().next().value, v = pdfCache.get(k); if (v.cv) v.cv.width = 0; pdfCache.delete(k); }
    hooks.repaint(); hooks.pageReady(pg);
  } catch(e){ entry.busy = false; entry.failed = true; }
  return entry;
}
export function clearPdfCache(){ for (const v of pdfCache.values()) if (v.cv) v.cv.width = 0; pdfCache.clear(); }

/* ---------- a whole page: screen, thumbnails, export ---------- */
export function drawPage(ctx, pg, c, opts){
  if (pg.pdf != null){
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, pg.w, pg.h);
    const b = pdfCache.get(pg.id);
    if (b && b.cv && b.cv.width) ctx.drawImage(b.cv, 0, 0, pg.w, pg.h);
  } else drawTemplate(ctx, pg.bg, pg.paper, pg.w, pg.h, opts && opts.view);
  if (c){ drawElements(ctx, pg, c, opts && opts.skip); drawStrokes(ctx, c.strokes, pg.paper, opts && opts.view); }
}
