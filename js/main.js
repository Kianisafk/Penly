// Penly start-up: theme, storage, profiles, then hand over to the interface.
import {html, render} from './vendor/preact-htm.js';
import {app, refresh} from './app.js';
import {lsJson, lsGet, HIGHLIGHTS} from './util.js';
import {S, initStore, dget, allKeys} from './store.js';
import {hooks} from './ink.js';
import * as D from './data.js';
import {flushEditor} from './editor.js';
import {App, applyUi} from './ui.js';

const ui = lsJson('penly:ui') || {};
app.theme = ['light', 'dark'].includes(ui.theme) ? ui.theme : 'auto';
app.sort = ['modified', 'title', 'created'].includes(ui.sort) ? ui.sort : 'modified';
app.hl = HIGHLIGHTS[ui.hl] ? ui.hl : 'yellow';
app.desk = ['dots', 'grid', 'lines', 'plain'].includes(ui.desk) ? ui.desk : 'dots';
app.cov = ['s', 'm', 'l'].includes(ui.cov) ? ui.cov : 'm';
applyUi();

const root = document.getElementById('root');
root.textContent = '';
render(html`<${App}/>`, root);
window.__penlyStarted = true;

// save everything the moment the app is hidden or closed
const saveAll = () => { flushEditor().catch(() => {}); D.flushIndex(); };
addEventListener('pagehide', saveAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveAll(); });
// text boxes are measured with Figtree: repaint once the font has arrived
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => hooks.repaint());

(async () => {
  await initStore();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { const d = await dget('!profiles'); if (d && Array.isArray(d.list)) app.profiles = d; } catch(e){}
  if (!app.profiles.list.length){
    try { app.legacy = S.mode === 'idb' && (await allKeys('docs')).includes('index'); } catch(e){}
    app.view = 'who'; refresh(); return;
  }
  const last = app.profiles.list.find(p => p.id === lsGet('penly:last'));
  if (last && !last.pin) D.enterProfile(last);
  else { app.view = 'who'; refresh(); }
})();
