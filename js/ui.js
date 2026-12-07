// The interface: every screen, menu and dialog, as Preact components (htm templates, no build step).
import {html, h, Component, useState, useEffect, useLayoutEffect, useRef} from './vendor/preact-htm.js';
import {app, refresh, useApp, toast, hideToast, openDialog, closeDialog, showMenu, closeMenu} from './app.js';
import {lsGet, uid, BOARDS, COVERS, TEMPLATES, PAPERS, PEN_COLORS, HL_COLORS, SIZES, SIZE_NAMES, FONTS, HIGHLIGHTS, PEN_KINDS, EV_TYPES, PCOLORS, TRASH_DAYS, ymd, parseYmd, todayStr, dayDiff, relDay, plural, fmtBytes, lsSet} from './util.js';
import {S, storageUse} from './store.js';
import {drawTemplate, hooks} from './ink.js';
import * as D from './data.js';
import * as ed from './editor.js';

/* ---------- small helpers ---------- */
const svg = body => html`<svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML=${{__html: body}}></svg>`;
const DOTS = '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>';
const ICONS = {
  pen: '<path d="M4 20l1.2-4.8L16 4.4l3.6 3.6L8.8 18.8z"/><path d="M14 6.4l3.6 3.6"/>',
  hl: '<path d="M4 21h8"/><path d="M6 18l-1.6 3h3.2"/><path d="M8.5 17.5l-2-2 9.5-9.5 4 4z"/>',
  eraser: '<path d="M8 20h12"/><path d="M4.6 15.4l9.8-9.8 5 5L11 19H8.2z"/><path d="M9.4 10.6l5 5"/>',
  lasso: '<ellipse cx="12" cy="9" rx="8" ry="5" stroke-dasharray="3 2.5"/><path d="M8 13.5c-1.5 2-1 4.5 1.5 4.5 2 0 2-2.5 0-2.5"/>',
  select: '<path d="M6 3l12 7.5-5.2 1.3L10 17z"/><path d="M13 12l4 5"/>',
  type: '<path d="M5 7V4.5h14V7"/><path d="M12 4.5v15"/><path d="M9 19.5h6"/>',
  shapes: '<rect x="3" y="3" width="9" height="9" rx="1"/><circle cx="15.5" cy="15.5" r="5.5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
  side: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  undo: '<path d="M9 5L4 10l5 5"/><path d="M4 10h11a5 5 0 010 10h-4"/>',
  redo: '<path d="M15 5l5 5-5 5"/><path d="M20 10H9a5 5 0 000 10h4"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  page: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/>',
  dots: DOTS,
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'
};
const TOOL_NAMES = {pen: 'Pen (P)', hl: 'Highlighter (H)', eraser: 'Eraser (E)', lasso: 'Lasso: select handwriting to move, recolor or delete (L)', select: 'Select text boxes and photos (V)', type: 'Type with the keyboard: tap the page where you want to write (T)', shapes: 'Shapes: lines, boxes and circles snap clean (S)'};

function filePicker(accept, onFile){
  const i = document.createElement('input');
  i.type = 'file'; i.accept = accept; i.hidden = true;
  i.onchange = () => { const f = i.files[0]; i.value = ''; if (f) onFile(f); };
  document.body.append(i);
  return () => i.click();
}
const pickPdf = filePicker('application/pdf', f => D.importPdf(f));
const pickMedia = filePicker('image/*,application/pdf,.pdf', f => askPlace(f));
// a picture or PDF can go on the page/whiteboard you're on, or become its own page; asked every time
function askPlace(f){
  const wb = ed.isBoard(), pdf = ed.isPdfFile(f), go = own => { closeDialog(); ed.insertFile(f, own); };
  openDialog(() => html`<${Dialog} title=${pdf ? 'Add a PDF' : 'Add a picture'} buttons=${[{label: 'Cancel'}]}>
    <p class="mut" style="margin-top:-6px">${f.name}</p>
    <div class="kinds">
      <button class="kindt" onClick=${() => go(false)}><span class="kv here"><i></i></span><b>${wb ? 'On this whiteboard' : 'On this page'}</b><small>${pdf ? 'Every PDF page is placed as a picture you can move, resize and write on' : 'Move, resize and write on it'}</small></button>
      <button class="kindt" onClick=${() => go(true)}><span class="kv own"><i></i></span><b>${pdf ? 'Each page as its own page' : 'As its own page'}</b><small>${pdf ? 'Added after this one, one page per PDF page' : 'A new page that is just this picture'}</small></button>
    </div>
  <//>`);
}
// drop or paste a picture or PDF while a notebook is open
addEventListener('dragover', e => { if (app.view === 'editor' && !app.dialog && e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
addEventListener('drop', e => {
  if (app.view !== 'editor' || app.dialog || !e.dataTransfer) return;
  const f = [...e.dataTransfer.files].find(f => /^image\//.test(f.type) || ed.isPdfFile(f));
  if (f){ e.preventDefault(); askPlace(f); }
});
addEventListener('paste', e => {
  if (app.view !== 'editor' || app.dialog || ed.isTyping() || !e.clipboardData) return;
  const f = [...e.clipboardData.files].find(f => /^image\//.test(f.type) || ed.isPdfFile(f));
  if (f){ e.preventDefault(); askPlace(f); }
});
const pickRestore = filePicker('application/json,.json', f => restoreFlow(f));

/* ---------- dialogs ---------- */
function Dialog({title, children, buttons, wide}){
  const [busy, setBusy] = useState(false), latest = useRef(buttons);
  latest.current = buttons;
  const click = async i => {
    if (busy) return;
    const mine = app.dialog;
    // let the last keystroke (or autocorrect) re-render first, then act on the newest values
    await new Promise(r => setTimeout(r, 0));
    const b = latest.current[i];
    if (!b || app.dialog !== mine) return;
    if (b.action){
      setBusy(true);
      let r;
      try { r = await b.action(); } finally { setBusy(false); }
      if (r === false) return;
    }
    if (app.dialog === mine) closeDialog();
  };
  return html`<div class=${'mbox' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label=${title}>
    <h3>${title}</h3>
    ${children}
    <div class="mfoot">${buttons.map((b, i) => html`<button class=${'btn' + (b.primary ? ' pri' : '') + (b.danger ? ' danger' : '')} disabled=${busy} onClick=${() => click(i)}>${b.label}</button>`)}</div>
  </div>`;
}
const Field = ({label, children}) => html`<label>${label}</label>${children}`;
function DialogHost(){
  const d = app.dialog;
  useEffect(() => {
    if (!d) return;
    const t = setTimeout(() => { const i = document.querySelector('.mbox input[type=text], .mbox input.pin, .mbox textarea'); if (i) i.focus(); }, 60);
    return () => clearTimeout(t);
  }, [d && d.key]);
  if (!d) return null;
  return html`<div id="modal" onPointerDown=${e => { if (e.target === e.currentTarget) closeDialog(); }}>${h(DialogBody, {key: d.key, render: d.render})}</div>`;
}
const DialogBody = ({render}) => render();

function AskText({title, label, value, ok, fn}){
  const [v, setV] = useState(value || '');
  const submit = () => fn(v);
  return html`<${Dialog} title=${title} buttons=${[{label: 'Cancel'}, {label: ok, primary: true, action: submit}]}>
    <${Field} label=${label}><input type="text" value=${v} onInput=${e => setV(e.target.value)} onKeyDown=${e => { if (e.key === 'Enter'){ e.preventDefault(); submit(); closeDialog(); } }}/><//>
  <//>`;
}
export const askText = (title, label, value, ok, fn) => openDialog(() => html`<${AskText} title=${title} label=${label} value=${value} ok=${ok} fn=${fn}/>`);
export const confirmBox = (title, text, ok, fn) => openDialog(() => html`<${Dialog} title=${title} buttons=${[{label: 'Cancel'}, {label: ok, danger: true, action: fn}]}><p class="mut">${text}</p><//>`);

function PaperPicker({value, onChange, orient}){
  const {tpl, paper, land} = value;
  const set = o => onChange({...value, ...o});
  return html`
    <${Field} label="Paper color"><div class="seg">${Object.keys(PAPERS).map(k => html`<button class=${paper === k ? 'on' : ''} onClick=${() => set({paper: k})}>${PAPERS[k].name}</button>`)}</div><//>
    ${orient !== false && html`<${Field} label="Orientation"><div class="seg">${[[false, 'Portrait'], [true, 'Landscape']].map(([k, n]) => html`<button class=${!!land === k ? 'on' : ''} onClick=${() => set({land: k})}>${n}</button>`)}</div><//>`}
    <${Field} label="Template"><div class="tpls">${TEMPLATES.map(([k, n]) => html`<button class=${'tpl' + (tpl === k ? ' on' : '')} onClick=${() => set({tpl: k})}><${TplPreview} tpl=${k} paper=${paper} land=${land}/><span>${n}</span></button>`)}</div><//>`;
}
function TplPreview({tpl, paper, land}){
  const ref = useRef();
  useLayoutEffect(() => {
    const cv = ref.current, w = land ? 842 : 595, hh = land ? 595 : 842, sc = .4;
    cv.width = w * sc; cv.height = hh * sc;
    const x = cv.getContext('2d'); x.scale(sc, sc); drawTemplate(x, tpl, paper, w, hh);
  }, [tpl, paper, land]);
  return html`<canvas ref=${ref}></canvas>`;
}
function Covers({value, onChange, colors}){
  const list = colors ? colors.map(c => [c, c]) : Object.entries(COVERS);
  return html`<div class="covs">${list.map(([k, c]) => html`<button style=${{background: c}} class=${value === k ? 'on' : ''} title=${k} aria-label=${k} onClick=${() => onChange(k)}></button>`)}</div>`;
}
function NewNotebook(){
  const [title, setTitle] = useState('');
  const [cover, setCover] = useState(Object.keys(COVERS)[app.idx.notebooks.length % Object.keys(COVERS).length]);
  const [p, setP] = useState({tpl: 'lined', paper: 'white', land: false});
  const [board, setBoard] = useState(null);
  const create = async () => {
    try { const id = await D.createNotebook({title: title.trim(), cover, ...p, board}); closeDialog(); ed.openNotebook(id); }
    catch(e){ toast('Could not create the notebook. Is storage full?'); return false; }
  };
  return html`<${Dialog} title="New notebook" wide buttons=${[{label: 'Cancel'}, {label: 'Create', primary: true, action: create}]}>
    <${Field} label="Title"><input type="text" placeholder="e.g. Biology" value=${title} onInput=${e => setTitle(e.target.value)} onKeyDown=${e => { if (e.key === 'Enter'){ e.preventDefault(); create(); } }}/><//>
    <${Field} label="Cover"><${Covers} value=${cover} onChange=${setCover}/><//>
    <${Field} label="Start with"><div class="seg">
      <button class=${board ? '' : 'on'} onClick=${() => { setBoard(null); if (p.tpl === 'dotted') setP({...p, tpl: 'lined'}); }}>Pages, like a book</button>
      <button class=${board ? 'on' : ''} onClick=${() => { setBoard(board || 'h'); if (p.tpl === 'lined') setP({...p, tpl: 'dotted'}); }}>A big whiteboard</button>
    </div><//>
    ${board && html`<${Field} label="Whiteboard size"><${BoardSizes} value=${board} onChange=${setBoard}/><//>`}
    <${PaperPicker} value=${board ? {...p, land: true} : p} onChange=${v => setP({...v, land: board ? p.land : v.land})} orient=${!board}/>
  <//>`;
}
// size tiles drawn to scale against one A4 sheet, so "Giant" reads as giant
function BoardSizes({value, onChange}){
  return html`<div class="bsizes">${BOARDS.map(([k, n, w, hh], i) => html`<button class=${value === k ? 'on' : ''} onClick=${() => onChange(k)}>
    <span class="bsz" style=${{width: w / 34 + 'px', height: hh / 34 + 'px'}}><i></i></span><b>${n}</b><small>${[4, 9, 16][i]} sheets of paper</small></button>`)}</div>`;
}
function ChooseKind({meta, res}){
  const pick = b => { closeDialog(); res(b); };
  return html`<${Dialog} title=${meta.title} buttons=${[{label: 'Cancel'}]}>
    <p class="mut" style="margin-top:-6px">This notebook has pages and whiteboards. Which do you want to open?</p>
    <div class="kinds">
      <button class="kindt" onClick=${() => pick(false)}><span class="kv notes"><i></i><i></i><i></i></span><b>Notes</b><small>Flip through pages like a book</small></button>
      <button class="kindt" onClick=${() => pick(true)}><span class="kv board"><i></i></span><b>Whiteboards</b><small>Big spaces you zoom and move around</small></button>
    </div>
  <//>`;
}
hooks.chooseKind = meta => new Promise(res => openDialog(() => html`<${ChooseKind} meta=${meta} res=${res}/>`));
function ChangePaper({pg}){
  const [p, setP] = useState({tpl: pg.bg, paper: pg.paper});
  return html`<${Dialog} title="Change paper" wide buttons=${[{label: 'Cancel'}, {label: 'Apply', primary: true, action: () => ed.changePaper(pg, p)}]}>
    <${PaperPicker} value=${p} onChange=${setP} orient=${false}/>
  <//>`;
}
function Shortcuts(){
  const rows = [['P / H / E', 'Pen, highlighter, eraser'], ['L / V / T', 'Lasso, select, type'], ['S', 'Shapes on or off'], ['⌘Z / ⇧⌘Z', 'Undo / redo'], ['Two-finger double tap', 'Undo'], ['← / →', 'Previous / next page or whiteboard'], ['0', 'Fit page / show whole whiteboard'], ['⌘V', 'Paste a screenshot'], ['Delete', 'Delete the selection'], ['⌘ + scroll, pinch', 'Zoom']];
  return html`<${Dialog} title="Shortcuts" buttons=${[{label: 'Done', primary: true}]}>
    <dl class="keys">${rows.map(([k, v]) => html`<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`)}</dl>
  <//>`;
}

/* ---------- tutorial: shown on first start, again from Settings ---------- */
const TOUR = [
  ['pen', 'Welcome to Penly', ['Handwritten notes for school, made for iPad and Apple Pencil.', 'Everything is saved on this device as you write, and Penly works without internet.', 'This takes a minute. You can skip it and find it again in Settings.']],
  ['add', 'Notebooks and folders', ['Tap New notebook. Choose pages like a book, or one big whiteboard.', 'Make folders, and folders inside folders. Tap the arrow next to a folder to fold it away.', 'Drag a notebook onto a folder to file it. Star the ones you use most.']],
  ['page', 'Notes or whiteboards', ['A notebook can hold both. When it has both, Penly asks which to open.', 'The Notes | Whiteboard switch at the top changes between them. The arrows only flip through the kind you are in.', 'Whiteboards come in Large, Huge and Giant. The small map in the corner shows where you are: tap or drag it to jump.']],
  ['pen', 'Writing', ['Pencil writes. One finger scrolls, two fingers pinch to zoom.', 'Tap two fingers twice to undo. Want to draw with your finger? Turn it on in the ⋯ menu.', 'Pick pen type, colour and size in the bar. Press harder for thicker lines, or turn pressure off.']],
  ['lasso', 'Tools', ['Highlighter goes under your ink. Eraser removes whole lines it touches.', 'Lasso circles handwriting to move, recolour or delete it. Select moves and resizes text boxes and pictures.', 'Shapes makes lines, boxes and circles snap clean.']],
  ['type', 'Typing and formulas', ['The T tool types with a keyboard. Tap where the text should go.', 'Choose font, size and colour. Math mode turns x^2 into x², and Chemistry mode turns H2O into H₂O.']],
  ['add', 'Pictures and PDFs', ['Tap + and choose Picture or PDF. Each time, you decide: put it on this page or whiteboard, or make it its own page.', 'You can also drag in or paste a screenshot.', 'To turn a whole PDF into a notebook, use Import PDF in the library, or drop the PDF onto the library.']],
  ['search', 'Find things and plan', ['Search finds notebook names, typed text and text inside PDFs.', 'Add tests and assignments from a notebook\'s ⋯ menu so Penly can remind you what is coming up.']],
  ['gear', 'Keep your notes safe', ['Deleted notebooks stay in Recently deleted for ' + TRASH_DAYS + ' days.', 'Save a backup now and then (Backup in the library). If Safari\'s data is cleared, a backup is the only way back.', 'Settings changes colours, fonts, sizes and the toolbar. Have fun!']]
];
function Tour(){
  const [i, setI] = useState(0), [icon, title, lines] = TOUR[i], last = i === TOUR.length - 1;
  const done = () => { lsSet('penly:tour', '1'); closeDialog(); };
  return html`<div class="mbox tour" role="dialog" aria-modal="true" aria-label=${title}>
    <div class="tart" key=${i}>${svg(ICONS[icon])}</div>
    <h3>${title}</h3>
    <ul>${lines.map(l => html`<li>${l}</li>`)}</ul>
    <div class="tdots" aria-label=${'Step ' + (i + 1) + ' of ' + TOUR.length}>${TOUR.map((_, k) => html`<button class=${k === i ? 'on' : ''} aria-label=${'Step ' + (k + 1)} onClick=${() => setI(k)}></button>`)}</div>
    <div class="mfoot">
      ${!last && html`<button class="btn" style="margin-right:auto" onClick=${done}>Skip</button>`}
      ${i > 0 && html`<button class="btn" onClick=${() => setI(i - 1)}>Back</button>`}
      <button class="btn pri" onClick=${() => last ? done() : setI(i + 1)}>${last ? 'Start writing' : 'Next'}</button>
    </div>
  </div>`;
}
export const openTour = () => openDialog(() => html`<${Tour}/>`);

/* ---------- pop-up menu ---------- */
function Menu(){
  const m = app.menu, ref = useRef();
  useLayoutEffect(() => {
    const el = ref.current; if (!m || !el) return;
    const mw = el.offsetWidth, mh = el.offsetHeight;
    const x = Math.min(m.r.left, innerWidth - mw - 8);
    let y = m.r.bottom + 6;
    if (y + mh > innerHeight - 8) y = Math.max(8, m.r.top - mh - 6);
    el.style.left = Math.max(8, x) + 'px'; el.style.top = y + 'px'; el.style.visibility = 'visible';
  }, [m && m.key]);
  if (!m) return null;
  const run = fn => () => { closeMenu(); fn(); };
  return html`<div id="menu" key=${m.key} ref=${ref} role="menu" style="visibility:hidden">${m.items.map(it =>
    it.sep ? html`<div class="ms"></div>`
    : it.title ? html`<div class="mt">${it.title}</div>`
    : it.swatches ? html`<div class="mrow">${it.swatches.map(([c, fn, on]) => html`<button class=${'sw' + (on ? ' on' : '')} style=${{background: c}} aria-label="Color" onClick=${run(fn)}></button>`)}</div>`
    : html`<button class=${'mi' + (it.danger ? ' danger' : '')} role="menuitem" disabled=${!!it.disabled} onClick=${run(it.action)}>${it.label}${it.hint && html`<small class="hint">${it.hint}</small>`}${it.checked && html`<span class="ck">✓</span>`}</button>`)}</div>`;
}
document.addEventListener('pointerdown', e => {
  if (app.menu){ const m = document.getElementById('menu'); if (m && !m.contains(e.target)) closeMenu(); }
}, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (app.menu){ e.preventDefault(); closeMenu(); }
  else if (app.dialog){ e.preventDefault(); closeDialog(); }
});

function Toast(){
  const t = app.toast; if (!t) return null;
  return html`<div id="toast" role="status" key=${t.id}><span>${t.msg}</span>${t.action && html`<button class="tact" onClick=${() => { hideToast(); t.action.fn(); }}>${t.action.label}</button>`}</div>`;
}

/* ---------- profiles ---------- */
const Avatar = ({p, size}) => html`<i class="av" style=${{background: p.color, width: size + 'px', height: size + 'px', fontSize: Math.round(size * .45) + 'px'}}>${(p.name.trim()[0] || '?').toUpperCase()}</i>`;
function Who(){
  const list = app.profiles.list;
  return html`<div id="who"><div class="whoin">
    <div class="whobrand"><h1><span class="logo">Penly</span></h1><p class="by">made by Kianimon</p></div>
    <h2 id="whoTitle">${app.legacy ? 'Penly now has profiles. Create yours to keep your notebooks.' : list.length ? 'Who\'s writing?' : 'Welcome! Create your profile to start.'}</h2>
    <div class="wholist">
      ${list.map(p => html`<button class="pcard" key=${p.id} onClick=${() => tryEnter(p)}><${Avatar} p=${p} size=${88}/><span>${p.name}</span>${p.pin && html`<small>PIN</small>`}</button>`)}
      <button class="pcard add" onClick=${() => openDialog(() => html`<${ProfileDialog}/>`)}><i class="av" style="width:88px;height:88px;font-size:40px">+</i><span>New profile</span></button>
    </div>
  </div></div>`;
}
function tryEnter(p){
  if (!p.pin){ D.enterProfile(p); return; }
  openDialog(() => html`<${PinDialog} p=${p}/>`);
}
function PinDialog({p}){
  const [v, setV] = useState(''), [err, setErr] = useState('');
  const go = async () => {
    if ((await D.pinHash(p.id, v)) === p.pin){ closeDialog(); D.enterProfile(p); return; }
    setErr('Wrong PIN. Try again.'); setV('');
    return false;
  };
  return html`<${Dialog} title=${'Hi ' + p.name + '!'} buttons=${[{label: 'Cancel'}, {label: 'Open', primary: true, action: go}]}>
    <${Field} label="Enter your PIN"><input class="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" value=${v} onInput=${e => setV(e.target.value)} onKeyDown=${e => { if (e.key === 'Enter'){ e.preventDefault(); go(); } }}/><//>
    ${err && html`<p class="err">${err}</p>`}
  <//>`;
}
function ProfileDialog({p}){
  const [name, setName] = useState(p ? p.name : '');
  const [color, setColor] = useState(p ? p.color : PCOLORS[app.profiles.list.length % PCOLORS.length]);
  const [pin, setPin] = useState(''), [removePin, setRemove] = useState(false), [err, setErr] = useState('');
  const save = async () => {
    const n = name.trim(), pv = pin.trim();
    if (!n){ setErr('Type a name.'); return false; }
    if (pv && !/^\d{4,8}$/.test(pv)){ setErr('The PIN must be 4 to 8 digits.'); return false; }
    if (p){
      p.name = n; p.color = color;
      if (removePin) p.pin = null; else if (pv) p.pin = await D.pinHash(p.id, pv);
      await D.saveProfiles(); refresh();
    } else {
      const np = {id: uid(), name: n, color, pin: null, created: Date.now()};
      if (pv) np.pin = await D.pinHash(np.id, pv);
      closeDialog();
      await D.createProfile(np);
    }
  };
  return html`<${Dialog} title=${p ? 'Edit profile' : 'New profile'} buttons=${[{label: 'Cancel'}, {label: p ? 'Save' : 'Create', primary: true, action: save}]}>
    <${Field} label="Name"><input type="text" placeholder="Your name" value=${name} onInput=${e => setName(e.target.value)}/><//>
    <${Field} label="Color"><${Covers} colors=${PCOLORS} value=${color} onChange=${setColor}/><//>
    <${Field} label=${p && p.pin ? 'New PIN' : 'PIN (optional, 4–8 digits)'}><input class="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" placeholder=${p && p.pin ? 'Empty keeps your PIN' : 'Optional'} value=${pin} onInput=${e => setPin(e.target.value)}/><//>
    ${p && p.pin && html`<label class="chk"><input type="checkbox" checked=${removePin} onChange=${e => setRemove(e.target.checked)}/>Remove my PIN</label>`}
    <p class="mut small">A PIN stops others on this device from opening your notebooks by accident. It is a lock for friends and family, not strong security.</p>
    ${err && html`<p class="err">${err}</p>`}
  <//>`;
}
function whoMenu(anchor){
  const p = D.curProfile(); if (!p) return;
  showMenu(anchor, [
    {label: 'Switch profile', action: D.showWho},
    {label: 'Edit profile', action: () => openDialog(() => html`<${ProfileDialog} p=${p}/>`)},
    {sep: true},
    {label: 'Delete profile…', danger: true, action: () => confirmBox('Delete ' + p.name + '\'s profile?', 'All of ' + p.name + '\'s notebooks and calendar entries on this device will be deleted. Save a backup first if you want to keep them.', 'Delete profile', () => D.deleteProfile(p))}
  ]);
}

/* ---------- backup ---------- */
async function restoreFlow(file){
  const data = await D.readBackup(file);
  if (!data){ toast('That file is not a Penly backup.'); return; }
  const n = (data.docs.index && data.docs.index.notebooks || []).length;
  openDialog(() => html`<${Dialog} title="Restore backup?" buttons=${[{label: 'Cancel'}, {label: 'Restore', primary: true, action: () => D.applyBackup(data)}]}>
    <p class="mut">This backup from ${new Date(data.created).toLocaleDateString()} has ${plural(n, 'notebook')}. They will be added to this device. Notebooks that are already here are replaced by the version in the backup; others are kept.</p>
  <//>`);
}
function backupInfo(){
  if (S.mode !== 'idb') return {text: 'Notes can\'t be saved in this browser. Turn off Private Browsing.', warn: true, days: null};
  const last = app.meta && app.meta.lastBackup;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const has = app.idx && app.idx.notebooks.length;
  return {
    text: 'Saved on this device · ' + (last ? 'last backup ' + (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago') : 'no backup yet'),
    warn: !!has && (!last || days > 7), days, last
  };
}

/* ---------- library ---------- */
/* ---------- app settings (saved on this device) ---------- */
/* ---------- app settings (saved on this device) ----------
   Each option: [key, default, allowed values]. Unknown saved values fall back to the default. */
const ACCENTS = {blue: '#2b4bff', purple: '#8a5cf6', green: '#1f9d6a', red: '#e0464a', orange: '#ee7a1a', teal: '#1597a5'};
const UI_FONTS = {penly: ["'Bricolage Grotesque', Figtree, system-ui, sans-serif", 'Figtree, system-ui, sans-serif'],
  classic: ['Georgia, "Times New Roman", serif', 'Georgia, "Times New Roman", serif'],
  rounded: ['ui-rounded, "SF Pro Rounded", system-ui, sans-serif', 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'],
  hand: ['Caveat, "Bradley Hand", cursive', 'Figtree, system-ui, sans-serif'],
  system: ['system-ui, sans-serif', 'system-ui, sans-serif']};
const DESKS = {grey: '', warm: '#e6dfd2', blue: '#d9e3f2', slate: '#3a3f4a', black: '#000000'};
const UI_OPTS = [
  ['theme', 'auto', ['auto', 'light', 'dark']], ['sort', 'modified', ['modified', 'title', 'created']],
  ['hl', 'yellow', Object.keys(HIGHLIGHTS)], ['acc', 'blue', Object.keys(ACCENTS)], ['font', 'penly', Object.keys(UI_FONTS)],
  ['corners', 'soft', ['sharp', 'soft', 'round']], ['zoom', '100', ['90', '100', '115', '130']],
  ['desk', 'dots', ['dots', 'grid', 'lines', 'plain']], ['cov', 'm', ['s', 'm', 'l']], ['details', 'on', ['on', 'off']],
  ['tb', 'top', ['top', 'bottom']], ['deskc', 'grey', Object.keys(DESKS)], ['collapsed', [], null]
];
export function loadUi(saved){
  for (const [k, def, ok] of UI_OPTS) app[k] = ok ? (ok.includes(saved[k]) ? saved[k] : def) : (Array.isArray(saved[k]) ? saved[k] : def);
  applyUi();
}
function saveUi(){ const o = {}; for (const [k] of UI_OPTS) o[k] = app[k]; lsSet('penly:ui', JSON.stringify(o)); }
export function applyUi(){
  const r = document.documentElement, set = (k, v) => v ? r.style.setProperty(k, v) : r.style.removeProperty(k);
  if (app.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = app.theme;
  Object.assign(r.dataset, {desk: app.desk, corners: app.corners, details: app.details, tb: app.tb});
  set('--hl', app.hl !== 'yellow' && HIGHLIGHTS[app.hl]);
  set('--acc', app.acc !== 'blue' && ACCENTS[app.acc]);
  set('--disp', UI_FONTS[app.font][0]); set('--body', UI_FONTS[app.font][1]);
  set('--desk', DESKS[app.deskc]);
  set('--cov', {s: '118px', m: '150px', l: '196px'}[app.cov]);
  set('--z', String(app.zoom / 100));
}
function setUi(k, v){ app[k] = v; applyUi(); saveUi(); refresh(); }
function Choice({k, opts}){
  return html`<div class="seg">${opts.map(([v, n]) => html`<button class=${app[k] === v ? 'on' : ''} onClick=${() => setUi(k, v)}>${n}</button>`)}</div>`;
}
const Dots = ({k, map}) => html`<div class="covs">${Object.entries(map).map(([v, c]) => html`<button style=${{background: c || '#e4e8ef'}} class=${app[k] === v ? 'on' : ''} title=${v} aria-label=${v} onClick=${() => setUi(k, v)}></button>`)}</div>`;
function Settings(){
  const [used, setUsed] = useState(null);
  useEffect(() => { storageUse().then(setUsed); }, []);
  return html`<${Dialog} title="Settings" wide buttons=${[{label: 'Reset all', action: () => { lsSet('penly:ui', JSON.stringify({collapsed: app.collapsed})); loadUi({collapsed: app.collapsed}); refresh(); return false; }}, {label: 'Done', primary: true}]}>
    <h4 class="sgroup">Look</h4>
    <${Field} label="Light or dark"><${Choice} k="theme" opts=${[['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]}/><//>
    <${Field} label="Highlighter colour (marks what's selected)"><${Dots} k="hl" map=${HIGHLIGHTS}/><//>
    <${Field} label="Accent colour (links and focus)"><${Dots} k="acc" map=${ACCENTS}/><//>
    <${Field} label="Interface font"><${Choice} k="font" opts=${[['penly', 'Penly'], ['classic', 'Classic'], ['rounded', 'Rounded'], ['hand', 'Handwritten'], ['system', 'System']]}/><//>
    <${Field} label="Corners"><${Choice} k="corners" opts=${[['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']]}/><//>
    <${Field} label="Size of everything"><${Choice} k="zoom" opts=${[['90', 'Smaller'], ['100', 'Normal'], ['115', 'Bigger'], ['130', 'Biggest']]}/><//>
    <h4 class="sgroup">Library</h4>
    <${Field} label="Background"><${Choice} k="desk" opts=${[['dots', 'Dots'], ['grid', 'Squares'], ['lines', 'Lines'], ['plain', 'Plain']]}/><//>
    <${Field} label="Notebook size on the shelf"><${Choice} k="cov" opts=${[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]}/><//>
    <${Field} label="Page count and date under notebooks"><${Choice} k="details" opts=${[['on', 'Show'], ['off', 'Hide']]}/><//>
    <${Field} label="Sort notebooks by"><${Choice} k="sort" opts=${[['modified', 'Recently edited'], ['title', 'Name'], ['created', 'Date created']]}/><//>
    <h4 class="sgroup">Writing</h4>
    <${Field} label="Pen toolbar"><${Choice} k="tb" opts=${[['top', 'At the top'], ['bottom', 'At the bottom']]}/><//>
    <${Field} label="Colour around the page"><${Dots} k="deskc" map=${DESKS}/><//>
    <label class="chk"><input type="checkbox" checked=${ed.pressure} onChange=${ed.togglePressure}/>Pencil pressure changes line width</label>
    <label class="chk"><input type="checkbox" checked=${ed.finger} onChange=${ed.toggleFinger}/>Draw with finger (two fingers scroll)</label>
    <p class="mut small" style="margin-top:18px">${used != null ? 'Penly uses ' + fmtBytes(used) + ' on this device. ' : ''}<button class="linkb" onClick=${() => openDialog(() => html`<${Shortcuts}/>`)}>Keyboard shortcuts</button> · <button class="linkb" onClick=${openTour}>Show the tutorial again</button></p>
  <//>`;
}
const openSettings = () => openDialog(() => html`<${Settings}/>`);
function Library(){
  const I = app.idx, bi = backupInfo(), p = D.curProfile();
  return html`<div id="lib" class=${app.dragging ? 'drop' : ''}>
    <header class="lhead">
      <div>
        <h1><span class="logo">Penly</span><span class="by">made by Kianimon</span></h1>
        <p class="mut" style=${bi.warn ? 'color:var(--danger)' : ''}>${bi.text}</p>
      </div>
      <div class="lact">
        ${p && html`<button class="whob" onClick=${e => whoMenu(e.currentTarget)}><${Avatar} p=${p} size=${32}/><span>${p.name}</span></button>`}
        <div class="qwrap">${svg(ICONS.search)}<input id="q" type="search" placeholder="Search notebooks, PDFs and text" aria-label="Search" autocomplete="off" value=${app.query} onInput=${e => { app.query = e.target.value; refresh(); }}/></div>
        <button class="btn" onClick=${e => I && showMenu(e.currentTarget, [{label: 'Save a backup', action: D.saveBackup}, {label: 'Restore from a backup…', action: pickRestore}])}>Backup</button>
        <button class="btn" onClick=${() => I && pickPdf()}>Import PDF</button>
        <button class="btn pri" onClick=${() => I && openDialog(() => html`<${NewNotebook}/>`)}>New notebook</button>
        <button class="ib" title="Settings" aria-label="Settings" onClick=${openSettings}>${svg(ICONS.gear)}</button>
      </div>
    </header>
    ${!I ? html`<div id="loading" class="mut">${app.loadErr || 'Loading your notebooks…'}</div>` : html`
      ${bi.warn && I.notebooks.length > 0 && S.mode === 'idb' && html`<div class="banner"><span>${bi.last ? 'Your last backup was ' + bi.days + ' days ago.' : 'You have never made a backup.'} If this device is lost or Safari's data is cleared, your notes are gone.</span><button class="btn pri" onClick=${D.saveBackup}>Back up now</button></div>`}
      <div class="lbody">
        <${Folders}/>
        <main id="libmain">${app.query.trim() ? html`<${SearchResults} q=${app.query.trim()}/>` : app.folder === 'cal' ? html`<${Calendar}/>` : app.folder === 'trash' ? html`<${Trash}/>` : html`<${Grid}/>`}</main>
      </div>`}
  </div>`;
}
const newFolder = parent => askText(parent ? 'New folder inside' : 'New folder', 'Name', '', 'Create', v => {
  v = v.trim(); if (!v) return;
  const f = {id: uid(), name: v}; if (parent) f.parent = parent;
  app.idx.folders.push(f); app.folder = f.id; D.saveIndex(); refresh();
});
const indent = d => ' '.repeat(d);
function folderMenu(anchor, f){
  const I = app.idx, inside = D.folderIds(f.id), up = D.parentOf(f);
  showMenu(anchor, [
    {label: 'New folder inside', action: () => newFolder(f.id)},
    {label: 'Rename folder', action: () => askText('Rename folder', 'Name', f.name, 'Rename', v => { v = v.trim(); if (v){ f.name = v; D.saveIndex(); refresh(); } })},
    {title: 'Move folder into'},
    {label: 'Top level', checked: !up, action: () => { delete f.parent; D.saveIndex(); refresh(); }},
    // a folder can't go inside itself or one of its own subfolders
    ...D.folderTree().filter(([x]) => !inside.has(x.id)).map(([x, d]) => ({label: indent(d) + x.name, checked: up === x.id, action: () => { f.parent = x.id; D.saveIndex(); refresh(); }})),
    {sep: true},
    {label: 'Delete folder', danger: true, action: () => confirmBox('Delete "' + f.name + '"?', 'The folder is removed. Its notebooks and folders move up to ' + (up ? '"' + I.folders.find(x => x.id === up).name + '"' : 'the top level') + '. Nothing else is deleted.', 'Delete folder', () => {
      I.folders = I.folders.filter(x => x !== f);
      for (const x of I.folders) if (x.parent === f.id){ if (up) x.parent = up; else delete x.parent; }
      I.notebooks.forEach(n => { if (n.folder === f.id) n.folder = up; });
      if (app.folder === f.id) app.folder = up || 'all';
      D.saveIndex(); refresh();
    })}
  ]);
}
/* drag a notebook onto a folder (or All / Favorites / Recently deleted) */
let dragNb = null, dropOn = null;
function dropNb(target){
  const n = app.idx.notebooks.find(x => x.id === dragNb); dragNb = null; dropOn = null;
  if (!n){ refresh(); return; }
  if (target === 'trash'){ D.trashNotebook(n); return; }
  if (target === 'fav') n.fav = true;
  else { n.folder = target === 'all' ? null : target; const f = app.idx.folders.find(x => x.id === target); toast('Moved "' + n.title + '" to ' + (f ? '"' + f.name + '"' : 'no folder')); }
  D.saveIndex(); refresh();
}
const dropProps = target => ({
  onDragOver: e => { if (!dragNb) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropOn !== target){ dropOn = target; refresh(); } },
  onDragLeave: () => { if (dropOn === target){ dropOn = null; refresh(); } },
  onDrop: e => { if (!dragNb) return; e.preventDefault(); dropNb(target); }
});
const Item = ({id, label, count, menu, depth, drop}) => html`<button class=${'fi' + (app.folder === id ? ' on' : '') + (drop && dropOn === drop ? ' dropok' : '')} style=${depth ? {paddingLeft: 8 + depth * 18 + 'px'} : null} onClick=${() => { app.folder = id; app.query = ''; refresh(); }} onContextMenu=${menu ? e => { e.preventDefault(); menu(e.currentTarget); } : undefined} ...${drop ? dropProps(drop) : {}}><span>${label}</span>${count != null && html`<small class="cnt">${count}</small>`}</button>`;
function toggleFold(id){ setUi('collapsed', app.collapsed.includes(id) ? app.collapsed.filter(x => x !== id) : [...app.collapsed, id]); }
function Folders(){
  const I = app.idx, up = D.upcomingCount(), tree = D.folderTree();
  const parents = new Set(I.folders.map(f => D.parentOf(f)).filter(Boolean));
  const rows = []; let hideBelow = Infinity;
  for (const [f, d] of tree){
    if (d > hideBelow) continue;
    hideBelow = app.collapsed.includes(f.id) && parents.has(f.id) ? d : Infinity;
    rows.push([f, d]);
  }
  const anyOpen = [...parents].some(id => !app.collapsed.includes(id));
  return html`<nav id="folders" aria-label="Folders">
    <${Item} id="all" label="All notebooks" count=${I.notebooks.length} drop="all"/>
    <${Item} id="fav" label="Favorites" count=${I.notebooks.filter(n => n.fav).length} drop="fav"/>
    <${Item} id="cal" label="Calendar" count=${up || null}/>
    <div class="fh"><span>Folders</span>${parents.size > 0 && html`<button class="fhb" onClick=${() => setUi('collapsed', anyOpen ? [...parents] : [])}>${anyOpen ? 'Collapse all' : 'Expand all'}</button>`}</div>
    ${rows.map(([f, d]) => html`<div class="firow" key=${f.id}>
      ${parents.has(f.id) ? html`<button class="fold" style=${{marginLeft: d * 18 + 'px'}} aria-label=${(app.collapsed.includes(f.id) ? 'Show' : 'Hide') + ' folders inside ' + f.name} aria-expanded=${String(!app.collapsed.includes(f.id))} onClick=${() => toggleFold(f.id)}>${app.collapsed.includes(f.id) ? '▸' : '▾'}</button>` : html`<span class="fold" style=${{marginLeft: d * 18 + 'px'}}></span>`}
      <${Item} id=${f.id} label=${f.name} count=${D.countIn(f.id)} menu=${a => folderMenu(a, f)} drop=${f.id}/>
    </div>`)}
    <button class="fi add" onClick=${() => newFolder(null)}><span>+ New folder</span></button>
    <div class="fh"></div>
    <${Item} id="trash" label="Recently deleted" count=${I.trash.length || null} drop="trash"/>
  </nav>`;
}
function Grid(){
  const I = app.idx;
  if (!['all', 'fav'].includes(app.folder) && !I.folders.some(f => f.id === app.folder)) app.folder = 'all';
  const list = D.visibleNotebooks(), fo = I.folders.find(f => f.id === app.folder);
  const title = fo ? fo.name : app.folder === 'fav' ? 'Favorites' : 'All notebooks';
  const go = id => () => { app.folder = id; refresh(); };
  const subs = fo ? I.folders.filter(f => D.parentOf(f) === fo.id) : [];
  return html`
    <h2 id="secTitle">${fo ? D.folderPath(fo.id).map((f, i, a) => i < a.length - 1 ? html`<button class="crumb" onClick=${go(f.id)}>${f.name}</button><span class="crumbsep">›</span>` : f.name) : title}${fo && html` <button class="ib" style="vertical-align:middle" title="Folder options" onClick=${e => folderMenu(e.currentTarget, fo)}>${svg(DOTS)}</button>`}</h2>
    ${fo && html`<div class="subfs">${subs.map(f => html`<button class=${'subf' + (dropOn === f.id ? ' dropok' : '')} key=${f.id} onClick=${go(f.id)} onContextMenu=${e => { e.preventDefault(); folderMenu(e.currentTarget, f); }} ...${dropProps(f.id)}><b>${f.name}</b><small>${plural(D.countIn(f.id), 'notebook')}</small></button>`)}<button class="subf add" onClick=${() => newFolder(fo.id)}><b>+ Folder inside</b><small>Sort this folder further</small></button></div>`}
    ${!list.length && subs.length ? null : !list.length ? html`<div class="empty">
        <div class="stackart"><i style="background:#2f5fd0"></i><i style="background:#e2b21c"></i><i style="background:#2e9d62"></i><i style="background:#d64545"></i></div>
        <h3>${app.folder === 'fav' ? 'No favorites yet' : 'Start your first notebook'}</h3>
        <p class="mut">${app.folder === 'fav' ? 'Open the ⋯ menu on a notebook and choose Add to favorites.' : 'Make a notebook for each subject, or import a worksheet as a PDF and write on it with Apple Pencil. You can also drop a PDF anywhere on this page.'}</p>
        ${app.folder !== 'fav' && html`<div class="lact"><button class="btn pri" onClick=${() => openDialog(() => html`<${NewNotebook}/>`)}>New notebook</button><button class="btn" onClick=${pickPdf}>Import PDF</button></div>`}
      </div>`
    : html`<div class="grid">${list.map(n => html`<${Card} key=${n.id} n=${n}/>`)}</div>`}`;
}
function Cover({n, children}){
  return html`<div class="cov" style=${{'--c': COVERS[n.cover] || COVERS.blue}}><div class="lab">${n.title}</div>${children}</div>`;
}
function Card({n}){
  const due = D.nextEvent(n.id);
  return html`<div class=${'nb' + (dragNb === n.id ? ' dragging' : '')} draggable="true" onDragStart=${e => { dragNb = n.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.title); refresh(); }} onDragEnd=${() => { dragNb = null; dropOn = null; refresh(); }}>
    <button class="covb" aria-label=${'Open ' + n.title} onClick=${() => ed.openNotebook(n.id)}>
      <${Cover} n=${n}>
        ${n.pdf && html`<span class="badge">PDF</span>`}
        ${n.fav && html`<span class="star">★</span>`}
        ${due && html`<span class="due" style=${{'--t': EV_TYPES[due.type].c}}>${EV_TYPES[due.type].n + ' ' + relDay(due.date)}</span>`}
      <//>
    </button>
    <div class="nbm">
      <div><b>${n.title}</b><small>${plural(n.pages, 'page')} · ${new Date(n.modified).toLocaleDateString(undefined, {day: 'numeric', month: 'short'})}</small></div>
      <button class="ib" title="Notebook options" aria-label="Notebook options" onClick=${e => { e.stopPropagation(); nbMenu(e.currentTarget, n); }}>${svg(DOTS)}</button>
    </div>
  </div>`;
}
function nbMenu(anchor, n){
  const I = app.idx, save = () => { D.saveIndex(); refresh(); };
  showMenu(anchor, [
    {label: 'Open', action: () => ed.openNotebook(n.id)},
    {label: n.fav ? 'Remove from favorites' : 'Add to favorites', action: () => { n.fav = !n.fav; save(); }},
    {label: 'Rename', action: () => askText('Rename notebook', 'Title', n.title, 'Rename', v => { v = v.trim(); if (v){ n.title = v; save(); } })},
    {label: 'Add test or assignment…', action: () => openEvent(null, {nb: n.id})},
    {title: 'Cover color'},
    {swatches: Object.entries(COVERS).map(([k, c]) => [c, () => { n.cover = k; save(); }, n.cover === k])},
    {title: 'Move to folder'},
    {label: 'No folder', checked: !n.folder, action: () => { n.folder = null; save(); }},
    ...D.folderTree().map(([f, d]) => ({label: indent(d) + f.name, checked: n.folder === f.id, action: () => { n.folder = f.id; save(); }})),
    {sep: true},
    {label: 'Duplicate', action: () => D.duplicateNotebook(n)},
    {label: 'Delete', danger: true, action: () => D.trashNotebook(n)}
  ]);
}
function Trash(){
  const list = app.idx.trash.slice().sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  const left = t => Math.max(0, TRASH_DAYS - Math.floor((Date.now() - (t.deletedAt || 0)) / 864e5));
  return html`
    <div class="sechead"><h2 id="secTitle">Recently deleted</h2>
      ${list.length > 0 && html`<button class="btn danger" onClick=${() => confirmBox('Empty Recently deleted?', plural(list.length, 'notebook') + ' and all their pages will be deleted for good. This cannot be undone.', 'Delete all', () => D.deleteForever(list.map(t => t.id)))}>Empty</button>`}</div>
    <p class="mut" style="margin:-8px 0 20px">Deleted notebooks stay here for ${TRASH_DAYS} days, then Penly removes them and frees the space.</p>
    ${!list.length ? html`<p class="mut">Nothing here.</p>` : html`<div class="tlist">${list.map(t => html`<div class="trow" key=${t.id}>
      <div class="tcov"><${Cover} n=${t}/></div>
      <div class="tinfo"><b>${t.title}</b><small>${plural(t.pages, 'page')} · removed for good in ${plural(left(t), 'day')}</small></div>
      <button class="btn" onClick=${() => D.restoreFromTrash(t.id)}>Restore</button>
      <button class="btn danger" onClick=${() => confirmBox('Delete "' + t.title + '" for good?', 'All its pages will be deleted. This cannot be undone.', 'Delete', () => D.deleteForever([t.id]))}>Delete</button>
    </div>`)}</div>`}`;
}
function Snippet({s, k, len}){
  const a = Math.max(0, k - 60), z = Math.min(s.length, k + len + 80);
  return html`<p>${a ? '…' : ''}${s.slice(a, k)}<mark>${s.slice(k, k + len)}</mark>${s.slice(k + len, z)}${z < s.length ? '…' : ''}</p>`;
}
function SearchResults({q}){
  const [st, setSt] = useState({q: null, hits: []});
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => { const hits = await D.search(q); if (alive) setSt({q, hits}); }, 220);
    return () => { alive = false; clearTimeout(t); };
  }, [q, app.idx]);
  const done = st.q === q, hits = done ? st.hits : [];
  const where = x => x.kind === 'title' ? 'Notebook title' : x.kind === 'pdf' ? 'PDF page ' + (x.i + 1) : 'Typed text · page ' + (x.i + 1);
  const open = x => () => ed.openNotebook(x.n.id, x.kind === 'pdf' ? {pdfPage: x.i} : x.kind === 'text' ? {pageId: x.pgId} : {page: 0});
  return html`<h2 id="secTitle">Search</h2>
    <div class="res">${!done ? html`<p class="mut">Searching…</p>`
      : !hits.length ? html`<p class="mut">Nothing found for "${q}". Search looks at notebook titles, text in imported PDFs and typed text boxes.</p>`
      : hits.slice(0, 80).map(x => html`<button class="ri" onClick=${open(x)}><b>${x.n.title}</b><small>${where(x)}</small>${x.kind !== 'title' && html`<${Snippet} s=${x.s} k=${x.k} len=${q.length}/>`}</button>`)}</div>`;
}

/* ---------- calendar ---------- */
function afterEventChange(){ refresh(); }
export function openEvent(ev, defaults){ openDialog(() => html`<${EventDialog} ev=${ev} defaults=${defaults || {}}/>`); }
function EventDialog({ev, defaults}){
  const [title, setTitle] = useState(ev ? ev.title : '');
  const [type, setType] = useState(ev ? ev.type : (defaults.type || 'test'));
  const [date, setDate] = useState(ev ? ev.date : (defaults.date || app.calSel || todayStr()));
  const [time, setTime] = useState(ev && ev.time || '');
  const [nb, setNb] = useState(ev ? (ev.nb || '') : (defaults.nb || ''));
  const [notes, setNotes] = useState(ev && ev.notes || '');
  const [err, setErr] = useState('');
  const buttons = [];
  if (ev) buttons.push({label: 'Delete', danger: true, action: () => { app.events.list = app.events.list.filter(x => x.id !== ev.id); D.saveEvents(); afterEventChange(); }});
  buttons.push({label: 'Cancel'}, {label: 'Save', primary: true, action: () => {
    const t = title.trim();
    if (!t || !date){ setErr(!t ? 'Give it a title.' : 'Pick a date.'); return false; }
    const data = {id: ev ? ev.id : uid(), title: t, type, date, time: time || '', nb: nb || null, notes: notes.trim(), done: ev ? !!ev.done : false};
    if (ev) app.events.list = app.events.list.map(x => x.id === ev.id ? data : x); else app.events.list.push(data);
    D.saveEvents();
    app.calSel = data.date; const d = parseYmd(data.date); app.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    afterEventChange();
  }});
  const nbs = app.idx.notebooks.slice().sort((a, b) => a.title.localeCompare(b.title));
  return html`<${Dialog} title=${ev ? 'Edit entry' : 'Add to calendar'} buttons=${buttons}>
    <${Field} label="Title"><input type="text" placeholder="e.g. Maths test, chapter 4" value=${title} onInput=${e => setTitle(e.target.value)}/><//>
    <${Field} label="Type"><div class="seg">${Object.entries(EV_TYPES).map(([k, t]) => html`<button class=${type === k ? 'on' : ''} onClick=${() => setType(k)}>${t.n}</button>`)}</div><//>
    <div class="two">
      <div><${Field} label="Date"><input type="date" value=${date} onInput=${e => setDate(e.target.value)} onChange=${e => setDate(e.target.value)}/><//></div>
      <div><${Field} label="Time (optional)"><input type="time" value=${time} onInput=${e => setTime(e.target.value)} onChange=${e => setTime(e.target.value)}/><//></div>
    </div>
    <${Field} label="Notebook"><select value=${nb} onChange=${e => setNb(e.target.value)}><option value="">No notebook</option>${nbs.map(n => html`<option value=${n.id}>${n.title}</option>`)}</select><//>
    <${Field} label="Notes"><textarea style="min-height:80px" placeholder="Topics, pages to learn, what to bring…" value=${notes} onInput=${e => setNotes(e.target.value)}></textarea><//>
    ${err && html`<p class="err">${err}</p>`}
  <//>`;
}
function EventRow({e, showDate}){
  const nb = e.nb && app.idx.notebooks.find(n => n.id === e.nb);
  const toggle = ev => { ev.stopPropagation(); app.events.list = app.events.list.map(x => x.id === e.id ? {...x, done: !x.done} : x); D.saveEvents(); refresh(); };
  return html`<div class=${'ev' + (e.done ? ' done' : '')} style=${{'--t': EV_TYPES[e.type].c}} onClick=${() => openEvent(e)}>
    <button class="ck" title=${e.done ? 'Mark as not done' : 'Mark as done'} onClick=${toggle}>${e.done ? '✓' : ''}</button>
    <div class="evb"><b>${e.title}</b>
      <small>${EV_TYPES[e.type].n}${showDate ? ' · ' + parseYmd(e.date).toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short'}) + ' (' + relDay(e.date) + ')' : ''}${e.time ? ' · ' + e.time : ''}</small>
      ${e.notes && html`<p>${e.notes}</p>`}
    </div>
    ${nb && html`<button class="nbchip" style=${{'--c': COVERS[nb.cover] || COVERS.blue}} title="Open notebook" onClick=${ev => { ev.stopPropagation(); ed.openNotebook(nb.id); }}>${nb.title}</button>`}
  </div>`;
}
function Calendar(){
  if (!app.calMonth){ const t = new Date(); app.calMonth = new Date(t.getFullYear(), t.getMonth(), 1); }
  if (!app.calSel) app.calSel = todayStr();
  const M = app.calMonth, sel = app.calSel, evs = D.sortedEvents(), byDay = {};
  for (const e of evs) (byDay[e.date] = byDay[e.date] || []).push(e);
  const shift = k => () => { app.calMonth = new Date(M.getFullYear(), M.getMonth() + k, 1); refresh(); };
  const offset = (M.getDay() + 6) % 7, today = todayStr(), cells = [];
  for (let i = 0; i < 42; i++){
    const d = new Date(M.getFullYear(), M.getMonth(), 1 - offset + i), ds = ymd(d), list = byDay[ds] || [];
    cells.push(html`<button class=${'day' + (d.getMonth() !== M.getMonth() ? ' out' : '') + (ds === today ? ' today' : '') + (ds === sel ? ' sel' : '')} onClick=${() => { app.calSel = ds; refresh(); }}>
      <span class="num">${d.getDate()}</span>
      ${list.slice(0, 2).map(e => html`<span class=${'chip' + (e.done ? ' done' : '')} style=${{'--t': EV_TYPES[e.type].c}}>${e.title}</span>`)}
      ${list.length > 2 && html`<span class="more">+${list.length - 2}</span>`}
    </button>`);
  }
  const dayList = byDay[sel] || [], up = evs.filter(e => !e.done && dayDiff(e.date) >= 0).slice(0, 12);
  return html`<h2 id="secTitle">Calendar</h2><div id="cal">
    <section class="month">
      <div class="mhead"><h3>${M.toLocaleDateString(undefined, {month: 'long', year: 'numeric'})}</h3>
        <div class="mnav">
          <button class="btn sq" aria-label="Previous month" onClick=${shift(-1)}>‹</button>
          <button class="btn" onClick=${() => { const t = new Date(); app.calMonth = new Date(t.getFullYear(), t.getMonth(), 1); app.calSel = todayStr(); refresh(); }}>Today</button>
          <button class="btn sq" aria-label="Next month" onClick=${shift(1)}>›</button>
          <button class="btn pri" onClick=${() => openEvent(null, {date: sel})}>Add</button>
        </div>
      </div>
      <div class="mgrid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => html`<div class="wd">${w}</div>`)}${cells}</div>
    </section>
    <section class="agenda">
      <h3>${parseYmd(sel).toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'})}</h3>
      ${!dayList.length && html`<p class="mut">Nothing planned on this day.</p>`}
      ${dayList.map(e => html`<${EventRow} key=${e.id} e=${e}/>`)}
      <button class="btn" onClick=${() => openEvent(null, {date: sel})}>+ Add on this day</button>
      <h3 style="margin-top:28px">Coming up</h3>
      ${!up.length && html`<p class="mut">No tests or assignments coming up. Add one with the Add button, and link it to a notebook so it shows on the cover.</p>`}
      ${up.map(e => html`<${EventRow} key=${e.id} e=${e} showDate/>`)}
    </section>
  </div>`;
}

/* ---------- editor ---------- */
class Stage extends Component {
  shouldComponentUpdate(){ return false; }
  componentDidMount(){ ed.attach(this.base); }
  componentWillUnmount(){ ed.detach(); }
  render(){ return html`<div id="stage"></div>`; }
}
function Thumb({pg, i, n, on}){
  const ref = useRef(), btn = useRef();
  useLayoutEffect(() => { ed.drawThumb(pg, ref.current); }, [pg, pg.bg, pg.paper, ed.sideVer]);
  useEffect(() => { if (on && btn.current) btn.current.scrollIntoView({block: 'nearest'}); }, [on]);
  return html`<button ref=${btn} class=${'th' + (on ? ' on' : '')} data-id=${pg.id} onClick=${() => ed.gotoPage(i)} aria-label=${(pg.wb ? 'Whiteboard ' : 'Page ') + n}>
    <canvas ref=${ref} width="240" height=${Math.round(240 * pg.h / pg.w)}></canvas><span>${n}</span></button>`;
}
function Side(){
  return html`<aside id="side">${ed.kindPages().map((i, k) => html`<${Thumb} key=${ed.NBD.pages[i].id} pg=${ed.NBD.pages[i]} i=${i} n=${k + 1} on=${i === ed.pi}/>`)}</aside>`;
}
function Tools(){
  const t = ed.tool, TS = ed.TS;
  const sep = () => html`<span class="sep"></span>`;
  const out = [html`<div class="tgroup">${['pen', 'hl', 'eraser', 'lasso', 'type', 'select'].map(k => html`<button class="ib" title=${TOOL_NAMES[k]} aria-label=${TOOL_NAMES[k]} aria-pressed=${String(t === k)} onClick=${() => ed.setTool(k)}>${svg(ICONS[k])}</button>`)}
    <button class="ib" title=${TOOL_NAMES.shapes} aria-label=${TOOL_NAMES.shapes} aria-pressed=${String(ed.shapes)} onClick=${ed.toggleShapes}>${svg(ICONS.shapes)}</button></div>`];
  if (t === 'type'){
    out.push(sep(), ...PEN_COLORS.map(c => html`<button class=${'sw' + (TS.type.c === c ? ' on' : '')} style=${{background: c}} title="Text color" aria-label="Text color" onClick=${() => ed.setTypeColor(c)}></button>`));
    out.push(sep(), html`<button class="kind" title="Font" style=${{fontFamily: (FONTS[TS.type.f] || FONTS.sans)[1]}} onClick=${e => showMenu(e.currentTarget, Object.entries(FONTS).map(([k, [n]]) => ({label: n, checked: (TS.type.f || 'sans') === k, action: () => ed.setTypeFont(k)})))}>${(FONTS[TS.type.f] || FONTS.sans)[0]} ▾</button>`);
    out.push(sep(), ...[[11, 'XS', 12], [14, 'S', 14], [18, 'M', 17], [26, 'L', 21], [38, 'XL', 25], [54, 'XXL', 27]].map(([fs, lab, px]) => html`<button class=${'fsb' + (TS.type.fs === fs ? ' on' : '')} style=${{fontSize: px + 'px'}} title="Text size" onClick=${() => ed.setTypeSize(fs)}>${lab}</button>`));
  }
  if (t === 'pen' || t === 'hl' || t === 'eraser'){
    out.push(sep());
    if (t === 'pen') out.push(html`<button class="kind" title="Pen type" onClick=${e => showMenu(e.currentTarget, PEN_KINDS.map(([k, n]) => ({label: n, checked: TS.pen.k === k, action: () => ed.setPenKind(k)})))}>${(PEN_KINDS.find(k => k[0] === TS.pen.k) || PEN_KINDS[0])[1]} ▾</button>`);
    if (t !== 'eraser'){
      const cols = t === 'pen' ? PEN_COLORS : HL_COLORS;
      out.push(...[...cols, ...ed.recent.filter(c => !cols.includes(c))].map(c => html`<button class=${'sw' + (TS[t].c === c ? ' on' : '')} style=${{background: c}} title="Color" aria-label="Color" onClick=${() => ed.setToolColor(c)}></button>`));
      out.push(html`<input type="color" id="cpick" title="Pick any colour (it stays in your swatches)" aria-label="Custom color" value=${TS[t].c} onInput=${e => ed.setToolColor(e.target.value)} onChange=${e => ed.keepColor(e.target.value)}/>`, sep());
    }
    out.push(...SIZES[t].map((z, i) => html`<button class=${'szb' + (TS[t].z === i ? ' on' : '')} title=${SIZE_NAMES[i]} aria-label=${SIZE_NAMES[i]} onClick=${() => ed.setToolSize(i)}><i style=${{width: [3, 5, 9, 14, 20][i] + 'px', height: [3, 5, 9, 14, 20][i] + 'px', background: t === 'eraser' ? 'currentColor' : TS[t].c}}></i></button>`));
  }
  return html`<div class="bar bar2" id="tools">${out}</div>`;
}
function pageMenu(anchor){
  const pg = ed.curPg(), n = ed.NBD.pages.length, wb = ed.isBoard(), word = wb ? 'whiteboard' : 'page';
  const num = ed.kindPages().indexOf(ed.pi) + 1;
  showMenu(anchor, [
    {title: wb ? 'Add a whiteboard this size' : 'Add a page after this one'},
    ...TEMPLATES.map(([k, name]) => ({label: name, action: () => ed.insertPage(ed.newPageLike(k))})),
    {sep: true},
    {label: 'Duplicate ' + word, action: ed.duplicatePage},
    {label: 'Change paper…', disabled: pg.pdf != null, action: () => openDialog(() => html`<${ChangePaper} pg=${pg}/>`)},
    {label: 'Move ' + word + ' earlier', disabled: !ed.canStep(-1), action: () => ed.movePage(-1)},
    {label: 'Move ' + word + ' later', disabled: !ed.canStep(1), action: () => ed.movePage(1)},
    {sep: true},
    {label: 'Delete ' + word, danger: true, disabled: n < 2, action: () => confirmBox('Delete this ' + word + '?', (wb ? 'Whiteboard ' : 'Page ') + num + ' and everything on it will be deleted. You can undo right after.', 'Delete ' + word, ed.deletePage)}
  ]);
}
function Editor(){
  const NB = ed.NB, NBD = ed.NBD;
  if (!NB || !NBD) return null;
  const ne = D.nextEvent(NB.id), wb = ed.isBoard(), list = ed.kindPages();
  const toBoards = e => ed.hasKind(true) ? ed.switchKind(true) : showMenu(e.currentTarget, [{title: 'New whiteboard'}, ...BOARDS.map(([k, n], i) => ({label: n + ' (' + [4, 9, 16][i] + ' sheets of paper)', action: () => ed.switchKind(true, k)}))]);
  const btn = (k, title, fn, dis, pressed) => html`<button class="ib" title=${title} aria-label=${title} disabled=${!!dis} aria-pressed=${pressed == null ? undefined : String(pressed)} onClick=${fn}>${svg(ICONS[k])}</button>`;
  return html`<div id="ed">
    <div class="bar bar1">
      <button class="back" aria-label="Library" onClick=${ed.closeNotebook}>${svg(ICONS.back)}<span>Library</span></button>
      ${btn('side', wb ? 'Whiteboards' : 'Pages', ed.toggleSide, false, ed.sideOpen)}
      <div class="seg kindsw" role="group" aria-label="Notes or whiteboards">
        <button class=${wb ? '' : 'on'} aria-pressed=${String(!wb)} onClick=${() => ed.switchKind(false)}>Notes</button>
        <button class=${wb ? 'on' : ''} aria-pressed=${String(wb)} onClick=${toBoards}><span class="lg">Whiteboard</span><span class="sm">Board</span></button>
      </div>
      <div class="mid">
        ${btn('back', wb ? 'Previous whiteboard' : 'Previous page', () => ed.stepPage(-1), !ed.canStep(-1))}
        <div class="ttl"><b>${NB.title}</b><small>${wb ? 'Whiteboard' : 'Page'} ${list.indexOf(ed.pi) + 1} of ${list.length}${ne ? ' · ' + EV_TYPES[ne.type].n + ' ' + relDay(ne.date) : ''}</small></div>
        ${btn('next', wb ? 'Next whiteboard' : 'Next page', () => ed.stepPage(1), !ed.canStep(1))}
      </div>
      <span id="status" class=${ed.status === 'Not saved' ? 'bad' : ''}>${ed.status}</span>
      ${btn('undo', 'Undo (⌘Z)', ed.undo, !ed.canUndo())}
      ${btn('redo', 'Redo (⇧⌘Z)', ed.redo, !ed.canRedo())}
      ${btn('add', 'Insert', e => showMenu(e.currentTarget, [
        {label: 'Text box (keyboard)', action: ed.addTextBox},
        {label: 'Picture or PDF…', action: pickMedia},
        {label: wb ? 'New whiteboard this size' : 'New page after this one', action: () => ed.insertPage(ed.newPageLike(ed.curPg().pdf != null ? 'lined' : ed.curPg().bg))},
        {title: 'New whiteboard'},
        ...BOARDS.map(([k, n], i) => ({label: n + ' (' + [4, 9, 16][i] + ' sheets of paper)', action: () => ed.insertPage(ed.newBoard(k))}))
      ]))}
      ${btn('page', wb ? 'Whiteboard' : 'Page', e => pageMenu(e.currentTarget))}
      ${btn('dots', 'More', e => showMenu(e.currentTarget, [
        {label: 'Draw with finger', checked: ed.finger, action: ed.toggleFinger},
        {label: 'Pencil pressure', checked: ed.pressure, action: ed.togglePressure},
        {label: wb ? 'Show whole whiteboard' : 'Fit page to screen', hint: '0', action: ed.fitAndRender},
        {sep: true},
        {label: 'Add test or assignment…', action: () => openEvent(null, {nb: NB.id})},
        {label: 'Export as PDF', action: ed.exportPdf},
        {label: 'Rename notebook', action: () => askText('Rename notebook', 'Title', NB.title, 'Rename', v => { v = v.trim(); if (v) ed.renameNotebook(v); })},
        {label: 'Settings…', action: openSettings}
      ]))}
    </div>
    <${Tools}/>
    <div class="edbody">
      ${ed.sideOpen && html`<${Side} key="side"/>`}
      <${Stage} key="stage"/>
    </div>
  </div>`;
}

/* ---------- drag a PDF or backup onto the library ---------- */
let dragDepth = 0;
const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
addEventListener('dragenter', e => { if (app.view !== 'lib' || !app.idx || !hasFiles(e)) return; dragDepth++; if (!app.dragging){ app.dragging = true; refresh(); } });
addEventListener('dragleave', () => { if (!app.dragging) return; if (--dragDepth <= 0){ dragDepth = 0; app.dragging = false; refresh(); } });
addEventListener('dragover', e => { if (app.dragging) e.preventDefault(); });
addEventListener('drop', e => {
  if (!app.dragging) return;
  e.preventDefault(); dragDepth = 0; app.dragging = false; refresh();
  for (const f of e.dataTransfer.files){
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) D.importPdf(f);
    else if (/\.json$/i.test(f.name)) restoreFlow(f);
  }
});

/* ---------- root ---------- */
export function App(){
  useApp();
  // first time in the library: show the tutorial once
  useEffect(() => { if (app.view === 'lib' && !app.dialog && !lsGet('penly:tour')){ lsSet('penly:tour', '1'); openTour(); } }, [app.view]);
  return html`
    ${app.view === 'boot' && html`<div class="boot"><b>Penly</b></div>`}
    ${app.view === 'who' && html`<${Who}/>`}
    ${app.view === 'lib' && html`<${Library}/>`}
    ${app.view === 'editor' && html`<${Editor}/>`}
    ${app.dragging && html`<div class="dropzone"><div>Drop a PDF to import it, or a Penly backup to restore it</div></div>`}
    <${Menu}/><${DialogHost}/><${Toast}/>`;
}
