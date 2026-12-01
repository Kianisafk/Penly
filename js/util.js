// Shared constants and small helpers. No imports, no side effects.
export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
// JSON replacer: fields starting with "_" are runtime caches and never stored.
export const rep = (k, v) => (k && k[0] === '_') ? undefined : v;
export const clone = o => JSON.parse(JSON.stringify(o, rep));
export const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
export const safeName = s => String(s || 'Notebook').replace(/[\\/:*?"<>|]/g, '-');

export const A4 = {w: 595, h: 842};
export const COVERS = {blue: '#2f5fd0', red: '#d64545', green: '#2e9d62', orange: '#ef8a2c', purple: '#7f56d9', teal: '#1f9aa3', pink: '#e05a95', yellow: '#e2b21c', graphite: '#4a4f57'};
export const TEMPLATES = [['blank', 'Blank'], ['lined', 'Lined'], ['narrow', 'Narrow lined'], ['grid', 'Grid'], ['smallgrid', 'Small grid'], ['dotted', 'Dotted'], ['cornell', 'Cornell'], ['music', 'Music staff']];
export const PAPERS = {
  white: {name: 'White', fill: '#ffffff', line: '#aecae6', acc: '#eb8585', text: '#16181d'},
  cream: {name: 'Cream', fill: '#fcf7e6', line: '#b7cbe0', acc: '#e48a7f', text: '#16181d'},
  dark:  {name: 'Dark',  fill: '#1e2026', line: '#3b404a', acc: '#7a4a4a', text: '#f2f3f5'}
};
export const PEN_COLORS = ['#1b1b1f', '#2050e0', '#d8343a', '#1f9d55', '#8a3ffc', '#f08c00'];
export const HL_COLORS = ['#ffe14d', '#7ee081', '#7cc8ff', '#ff9ad5', '#ffb366'];
export const SIZES = {pen: [1.3, 2.1, 3.3], hl: [8, 14, 22], eraser: [6, 12, 22]};
export const PEN_KINDS = [['g', 'Gel pen'], ['b', 'Ballpoint'], ['f', 'Fountain pen'], ['r', 'Brush pen'], ['c', 'Pencil']];
export const EV_TYPES = {test: {n: 'Test', c: '#d64545'}, assignment: {n: 'Assignment', c: '#2f5fd0'}, homework: {n: 'Homework', c: '#2e9d62'}, other: {n: 'Other', c: '#7a7f88'}};
export const PCOLORS = ['#2f5fd0', '#d64545', '#2e9d62', '#ef8a2c', '#7f56d9', '#1f9aa3', '#e05a95', '#4a4f57'];
export const TRASH_DAYS = 30;

// dates are stored as "YYYY-MM-DD" in local time
export const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const todayStr = () => ymd(new Date());
export const dayDiff = s => Math.round((parseYmd(s) - parseYmd(todayStr())) / 864e5);
export function relDay(s){
  const d = dayDiff(s);
  if (d === 0) return 'today'; if (d === 1) return 'tomorrow'; if (d === -1) return 'yesterday';
  return d > 0 ? 'in ' + d + ' days' : -d + ' days ago';
}
export function fmtBytes(n){
  if (!n) return '0 MB';
  return n < 1e9 ? Math.max(1, Math.round(n / 1e6)) + ' MB' : (n / 1e9).toFixed(1) + ' GB';
}

export const lsGet = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
export function lsJson(k){ try { return JSON.parse(lsGet(k) || 'null'); } catch(e){ return null; } }
