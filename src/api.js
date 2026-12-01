async function json(res) {
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error || msg;
    } catch { /* not json */ }
    throw new Error(msg);
  }
  // An /api route the running server doesn't have (it predates the route) falls through to the page's HTML.
  if (!(res.headers.get('content-type') || '').includes('json')) {
    throw new Error('the server is out of date. Restart it (npm run dev) to load this feature');
  }
  return res.json();
}

const post = (url, body, method = 'POST') =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json);

const q = (p) => encodeURIComponent(p);

export const api = {
  list: (p) => fetch(`/api/fs/list?path=${q(p)}`).then(json),
  read: (p) => fetch(`/api/fs/read?path=${q(p)}`).then(json),
  write: (p, content) => post('/api/fs/write', { path: p, content }),
  create: (p, type) => post('/api/fs/create', { path: p, type }),
  getWorkspace: () => fetch('/api/workspace').then(json),
  saveWorkspace: (ws) => post('/api/workspace', ws, 'PUT'),
  pickFolder: () => post('/api/pick-folder', {}),
  info: () => fetch('/api/info').then(json),
  gitStatus: (p) => fetch(`/api/git/status?path=${q(p)}`).then(json),
  reviewTargets: (p) => fetch(`/api/git/review-targets?path=${q(p)}`).then(json),
  gitShow:(root, rel) => fetch(`/api/git/show?root=${q(root)}&rel=${q(rel)}`).then(json),
  codeFiles: (root) => fetch(`/api/code/files?root=${q(root)}`).then(json),
  search: (opts) => post('/api/code/search', opts),
  tsProject: (root) => fetch(`/api/code/tsproject?root=${q(root)}`).then(json),
  lint: (root, file, text) => post('/api/code/lint', { root, file, text }),
};

// Stable per-project colour (same folder -> same colour every session).
const PROJECT_COLORS = ['#6ea8fe', '#e5a663', '#6cc785', '#c792ea', '#56c8d8', '#e88aa8', '#d4c46a', '#b8b8b8'];
const normKey = (p) => String(p || '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
const hashIndex = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % PROJECT_COLORS.length;
};
let assigned = new Map();

// Give workspace projects distinct colours: each starts at its hashed colour and
// moves to the next free one on a clash (stable as long as the project list is).
export const assignProjectColors = (paths) => {
  const next = new Map();
  const used = new Set();
  for (const p of paths) {
    const k = normKey(p);
    let i = hashIndex(k);
    for (let n = 0; n < PROJECT_COLORS.length && used.has(i); n++) i = (i + 1) % PROJECT_COLORS.length;
    used.add(i);
    next.set(k, PROJECT_COLORS[i]);
  }
  assigned = next;
};

export const projectColor = (p) => assigned.get(normKey(p)) || PROJECT_COLORS[hashIndex(normKey(p))];

// App tabs (Teams, Outlook, ...) are keyed "app::<name>".
export const APP_PREFIX = 'app::';
export const isAppKey = (k) => typeof k === 'string' && k.startsWith(APP_PREFIX);
export const appKey = (name) => APP_PREFIX + name;
export const appName = (k) => k.slice(APP_PREFIX.length);

// Diff tabs are keyed "diff::<abs path>" so they can sit beside normal file tabs.
export const DIFF_PREFIX = 'diff::';
export const isDiffKey = (k) => typeof k === 'string' && k.startsWith(DIFF_PREFIX);
export const diffKey = (p) => DIFF_PREFIX + p;
export const diffTarget = (k) => k.slice(DIFF_PREFIX.length);

export const baseName = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

export const isInside = (child, parent) => {
  const norm = (s) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const c = norm(child);
  const pa = norm(parent);
  return c === pa || c.startsWith(pa + '/');
};

export const loadLocal = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};

export const saveLocal = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable */ }
};
