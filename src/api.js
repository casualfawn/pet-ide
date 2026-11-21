async function json(res) {
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error || msg;
    } catch { /* not json */ }
    throw new Error(msg);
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
  getWorkspace: () => fetch('/api/workspace').then(json),
  saveWorkspace: (ws) => post('/api/workspace', ws, 'PUT'),
  pickFolder: () => post('/api/pick-folder', {}),
  info: () => fetch('/api/info').then(json),
};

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
