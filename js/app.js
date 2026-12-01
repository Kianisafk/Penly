// App-wide UI state. Components read `app` directly and call refresh() after changing it.
import {useReducer, useLayoutEffect, useRef} from './vendor/preact-htm.js';

export const app = {
  view: 'boot',            // boot | who | lib | editor
  profiles: {list: []},
  legacy: false,           // notebooks from before profiles existed are waiting for a profile
  pid: null,
  idx: null,               // {v, folders, notebooks, trash}
  events: {list: []},
  meta: null,              // {lastBackup}
  loadErr: '',
  folder: 'all',           // all | fav | cal | trash | <folder id>
  query: '',
  calMonth: null, calSel: null,
  dialog: null, menu: null, toast: null,
  dragging: false
};

let ver = 0, queued = false;
const subs = new Set();
export function refresh(){
  ver++;
  if (queued) return;
  queued = true;
  Promise.resolve().then(() => { queued = false; for (const f of subs) f(); });
}
export function useApp(){
  const [, force] = useReducer(x => x + 1, 0), seen = useRef(ver);
  seen.current = ver;
  useLayoutEffect(() => {
    const f = () => { if (seen.current !== ver) force(); };
    subs.add(f);
    if (seen.current !== ver) force();
    return () => subs.delete(f);
  }, []);
  return app;
}

/* toast */
let toastT = null;
export function toast(msg, opts){
  opts = opts || {};
  clearTimeout(toastT);
  app.toast = {msg, action: opts.action || null, id: Math.random()};
  if (!opts.sticky) toastT = setTimeout(hideToast, opts.action ? 7000 : 3200);
  refresh();
}
export function hideToast(){ clearTimeout(toastT); if (app.toast){ app.toast = null; refresh(); } }

/* dialogs: render(close) returns the dialog's vnode */
export function openDialog(render){ app.menu = null; app.dialog = {render, key: Math.random()}; refresh(); }
export function closeDialog(){ if (app.dialog){ app.dialog = null; refresh(); } }

/* pop-up menus anchored to a button */
export function showMenu(anchor, items){
  const r = anchor.getBoundingClientRect();
  app.menu = {r: {left: r.left, top: r.top, bottom: r.bottom}, items, key: Math.random()};
  refresh();
}
export function closeMenu(){ if (app.menu){ app.menu = null; refresh(); } }
