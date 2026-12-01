// PET IDE backend: filesystem API, workspace persistence, real PTY terminals,
// and a notification/event channel. Binds to localhost only.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import fsSync from 'node:fs';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import pty from '@lydell/node-pty';
import { listFiles, search, loadTsProject, lint } from './code.js';
import { mountJira } from './jira.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROD = process.argv.includes('--prod');
const PORT = Number(process.env.PORT) || 5317;
const HOST = '127.0.0.1';
const DATA_DIR = path.join(os.homedir(), '.pet-ide');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');
const MAX_READ = 10 * 1024 * 1024;

// ---- request guards (this server exposes a shell + filesystem) -------------
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS].map((h) => `http://${h}`));
const hostOk = (req) => ALLOWED_HOSTS.has(String(req.headers.host || '').toLowerCase());
const originOk = (req) => !req.headers.origin || ALLOWED_ORIGINS.has(req.headers.origin);

const app = express();
app.use((req, res, next) => {
  if (!hostOk(req)) return res.status(403).send('Forbidden host');
  if (req.path.startsWith('/api') && !originOk(req)) return res.status(403).send('Forbidden origin');
  next();
});
app.use(express.json({ limit: '50mb' }));
// pausse 
const absPath = (p) => {
  const s = String(p || '');
  if (!s || !path.isAbsolute(s)) {
    const e = new Error('An absolute path is required');
    e.status = 400;
    throw e;
  }
  return path.resolve(s);
};

// ---- filesystem -------------------------------------------------------------
const HIDDEN = new Set(['.git']);

app.get('/api/fs/list', async (req, res) => {
  const dir = absPath(req.query.path);
  const ents = await fs.readdir(dir, { withFileTypes: true });
  const items = [];
  for (const e of ents) {
    if (HIDDEN.has(e.name)) continue;
    let type = e.isDirectory() ? 'dir' : 'file';
    if (e.isSymbolicLink()) {
      // Covers Windows junctions too. Skip links that can't be opened, e.g. the
      // legacy compatibility junctions ("Default User", "Application Data", ...)
      // that deny listing and that Explorer hides.
      const full = path.join(dir, e.name);
      try {
        const st = await fs.stat(full);
        type = st.isDirectory() ? 'dir' : 'file';
        if (type === 'dir') await (await fs.opendir(full)).close();
      } catch (err) {
        if (err.code === 'EPERM' || err.code === 'EACCES') continue;
        /* broken link: show as file */
      }
    }
    items.push({ name: e.name, path: path.join(dir, e.name), type });
  }
  const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  items.sort((a, b) => (a.type === b.type ? cmp.compare(a.name, b.name) : a.type === 'dir' ? -1 : 1));
  res.json({ path: dir, items });
});

app.get('/api/fs/read', async (req, res) => {
  const file = absPath(req.query.path);
  const st = await fs.stat(file);
  if (st.isDirectory()) return res.status(400).json({ error: 'Path is a directory' });
  if (st.size > MAX_READ) return res.json({ path: file, tooLarge: true, size: st.size });
  const buf = await fs.readFile(file);
  if (buf.subarray(0, 8000).includes(0)) return res.json({ path: file, binary: true, size: st.size });
  res.json({ path: file, content: buf.toString('utf8'), mtime: st.mtimeMs });
});

app.post('/api/fs/write', async (req, res) => {
  const file = absPath(req.body?.path);
  if (typeof req.body?.content !== 'string') return res.status(400).json({ error: 'content must be a string' });
  await fs.writeFile(file, req.body.content, 'utf8');
  const st = await fs.stat(file);
  res.json({ ok: true, mtime: st.mtimeMs });
});

// Create a new empty file or folder (fails if it already exists).
app.post('/api/fs/create', async (req, res) => {
  const target = absPath(req.body?.path);
  const type = req.body?.type === 'dir' ? 'dir' : 'file';
  try {
    await fs.access(target);
    return res.status(409).json({ error: 'Already exists' });
  } catch { /* good: doesn't exist */ }
  if (type === 'dir') await fs.mkdir(target, { recursive: true });
  else {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, '', { flag: 'wx' });
  }
  res.json({ ok: true, path: target, type });
});

// ---- workspace persistence ---------------------------------------------------
// Missing file = fresh workspace. Unreadable/corrupt file = error (never pretend it's empty,
// or the client would save the empty list back and wipe the real one).
app.get('/api/workspace', async (_req, res) => {
  let raw;
  try {
    raw = await fs.readFile(WORKSPACE_FILE, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return res.json({ projects: [] });
    throw e;
  }
  try {
    res.json(JSON.parse(raw));
  } catch {
    res.status(500).json({ error: 'workspace.json is unreadable — not loading it, so it is not overwritten' });
  }
});

// Atomic save (temp file + rename) so a concurrent read never sees a half-written file.
// The previous version is kept as workspace.json.bak.
app.put('/api/workspace', async (req, res) => {
  const body = req.body;
  if (!body || !Array.isArray(body.projects)) return res.status(400).json({ error: 'projects array required' });
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${WORKSPACE_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(body, null, 2));
  try {
    await fs.copyFile(WORKSPACE_FILE, `${WORKSPACE_FILE}.bak`);
  } catch { /* first save: nothing to back up */ }
  await fs.rename(tmp, WORKSPACE_FILE);
  res.json({ ok: true });
});

// Native folder picker (Windows). Returns { path } or { path: null } if cancelled.
app.post('/api/pick-folder', (_req, res) => {
  if (process.platform !== 'win32') return res.status(501).json({ error: 'Folder picker is Windows-only; type the path instead' });
  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Add a project folder to the PET IDE workspace'
$d.ShowNewFolderButton = $true
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }
$owner.Dispose()`;
  const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-NonInteractive', '-Command', script], { windowsHide: true });
  let out = '';
  ps.stdout.on('data', (d) => (out += d));
  ps.on('close', () => res.json({ path: out.trim() || null }));
  ps.on('error', (e) => res.status(500).json({ error: e.message }));
});

// ---- git ----------------------------------------------------------------------
const GIT = (() => {
  const fallback = 'C:\\Program Files\\Git\\cmd\\git.exe';
  if (process.platform === 'win32' && spawnSync('where', ['git'], { windowsHide: true }).status !== 0 && fsSync.existsSync(fallback)) {
    return fallback; // server started before git was added to PATH
  }
  return 'git';
})();

const git = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile(GIT, ['-c', 'core.quotepath=false', ...args], { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        err.message = (stderr || err.message).trim();
        return reject(err);
      }
      resolve(stdout);
    });
  });

// Changed files for the repo containing `path`, scoped to that folder.
app.get('/api/git/status', async (req, res) => {
  const dir = absPath(req.query.path);
  let top;
  try {
    top = path.resolve((await git(dir, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    return res.json({ isRepo: false });
  }
  const scope = path.relative(top, dir) || '.';
  const out = await git(top, ['status', '--porcelain=v1', '-z', '-b', '-uall', '--', scope]);
  const parts = out.split('\0');
  let branch = '';
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    if (entry.startsWith('## ')) {
      branch = entry.slice(3).split('...')[0].replace(/^No commits yet on /, '');
      continue;
    }
    const x = entry[0];
    const y = entry[1];
    const rel = entry.slice(3);
    let from;
    if (x === 'R' || x === 'C') from = parts[++i]; // -z: rename source follows
    const code = x === '?' ? 'U' : y !== ' ' ? y : x;
    files.push({ rel, from, code, staged: x !== ' ' && x !== '?', path: path.join(top, rel) });
  }
  res.json({ isRepo: true, root: top, branch, files });
});

// What /review-mega can review in the repo containing `path` (read-only):
//  - every worktree of the repo: its branch, uncommitted change count, and commits not yet pushed;
//  - the repo's open GitHub PRs (via gh; empty if gh is missing, not logged in, or there's no GitHub remote).
const gh = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { cwd, timeout: 10000, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.message = (stderr || err.message).trim();
        return reject(err);
      }
      resolve(stdout);
    });
  });
app.get('/api/git/review-targets', async (req, res) => {
  const dir = absPath(req.query.path);
  let common;
  try {
    common = path.resolve(dir, (await git(dir, ['rev-parse', '--git-common-dir'])).trim());
  } catch {
    return res.json({ isRepo: false });
  }
  // Worktrees ("git worktree list --porcelain": blocks of "worktree <path>", "HEAD <sha>", "branch refs/heads/x" | "detached").
  const worktrees = [];
  for (const block of (await git(dir, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/)) {
    const wt = {};
    for (const line of block.split(/\r?\n/)) {
      const [k, ...v] = line.split(' ');
      if (k === 'worktree') wt.path = path.resolve(v.join(' '));
      else if (k === 'HEAD') wt.head = v[0];
      else if (k === 'branch') wt.branch = v.join(' ').replace(/^refs\/heads\//, '');
      else if (k === 'detached') wt.detached = true;
      else if (k === 'bare') wt.bare = true;
      else if (k === 'prunable') wt.prunable = true;
    }
    if (wt.path && !wt.bare && !wt.prunable) worktrees.push(wt);
  }
  const main = worktrees[0]?.path || path.dirname(common);
  await Promise.all(
    worktrees.map(async (wt) => {
      try {
        const st = await git(wt.path, ['status', '--porcelain=v1', '-b', '-uall']);
        const [head, ...rest] = st.split(/\r?\n/);
        wt.changes = rest.filter(Boolean).length;
        wt.upstream = (head.match(/\.\.\.(\S+)/) || [])[1] || null;
        wt.ahead = Number((head.match(/ahead (\d+)/) || [])[1] || 0);
      } catch {
        wt.changes = 0;
        wt.ahead = 0;
      }
    }),
  );
  let remote = null;
  try {
    remote = (await git(main, ['remote', 'get-url', 'origin'])).trim();
  } catch { /* no origin */ }
  let defaultBranch = null;
  try {
    defaultBranch = (await git(main, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim().replace(/^origin\//, '');
  } catch { /* unknown */ }
  // Every local and origin branch name (the chip menu hides Jira tickets that already have a branch).
  let branches = [];
  try {
    branches = (await git(main, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin']))
      .split(/\r?\n/).filter((b) => b && b !== 'origin' && b !== 'origin/HEAD').map((b) => b.replace(/^origin\//, ''));
    branches = [...new Set(branches)];
  } catch { /* no branches yet */ }
  let prs = [];
  let ghError = null;
  if (remote && /github/i.test(remote)) {
    try {
      prs = JSON.parse(await gh(main, ['pr', 'list', '--state', 'open', '--limit', '30', '--json', 'number,title,headRefName,baseRefName,url,isDraft,author']));
    } catch (e) {
      ghError = e.message.split('\n')[0];
    }
  }
  res.json({ isRepo: true, root: main, name: path.basename(main), remote, defaultBranch, worktrees, branches, prs, ghError });
});

// Content of a file at HEAD (empty string if it doesn't exist there).
app.get('/api/git/show', async (req, res) => {
  const top = absPath(req.query.root);
  const rel = String(req.query.rel || '').replace(/\\/g, '/');
  if (!rel || rel.startsWith('-')) return res.status(400).json({ error: 'bad path' });
  try {
    res.json({ content: await git(top, ['show', `HEAD:${rel}`]) });
  } catch {
    res.json({ content: '' }); // new/untracked file, or no commits yet
  }
});

// ---- code intelligence: quick open, search, TypeScript projects, ESLint -----------
app.get('/api/code/files', async (req, res) => {
  const root = absPath(req.query.root);
  const { files, truncated } = await listFiles(root, git);
  res.json({ root, files, truncated });
});
app.post('/api/code/search', async (req, res) => {
  const { query, regex, caseSensitive, wholeWord, include } = req.body || {};
  const roots = (Array.isArray(req.body?.roots) ? req.body.roots : []).map(absPath);
  if (!query || !roots.length) return res.status(400).json({ error: 'query and roots required' });
  res.json(await search({ roots, query: String(query), regex: !!regex, caseSensitive: !!caseSensitive, wholeWord: !!wholeWord, include: include ? String(include) : '' }, git));
});
app.get('/api/code/tsproject', async (req, res) => {
  res.json(await loadTsProject(absPath(req.query.root), git));
});
app.post('/api/code/lint', async (req, res) => {
  const root = absPath(req.body?.root);
  const file = absPath(req.body?.file);
  if (typeof req.body?.text !== 'string') return res.status(400).json({ error: 'text required' });
  try {
    res.json(await lint({ root, file, text: req.body.text }));
  } catch (e) {
    res.json({ source: null, error: e.message, messages: [] });
  }
});

// ---- Jira (JIRA panel + the megadev skill's helper) -----------------------------
mountJira(app, { root: ROOT });

// ---- notifications / build status ------------------------------------------
// POST /api/notify { level: info|success|error|warning, title, message?, status? }
// POST /api/status { state: idle|building|success|error|warning, label? }
const eventClients = new Set();
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const c of eventClients) if (c.readyState === 1) c.send(data);
};
app.post('/api/notify', (req, res) => {
  const { level = 'info', title = 'Notification', message = '', status } = req.body || {};
  broadcast({ kind: 'notify', level, title, message, status, time: Date.now() });
  res.json({ ok: true, listeners: eventClients.size });
});
app.post('/api/status', (req, res) => {
  const { state = 'idle', label } = req.body || {};
  broadcast({ kind: 'status', state, label });
  res.json({ ok: true });
});

app.get('/api/info', (_req, res) => res.json({ home: os.homedir(), platform: process.platform, shell: pickShell() }));

// ---- terminals --------------------------------------------------------------
let cachedShell;
function pickShell() {
  if (cachedShell) return cachedShell;
  if (process.platform === 'win32') {
    const hasPwsh = spawnSync('where', ['pwsh.exe'], { windowsHide: true }).status === 0;
    cachedShell = hasPwsh ? 'pwsh.exe' : 'powershell.exe';
  } else {
    cachedShell = process.env.SHELL || 'bash';
  }
  return cachedShell;
}

const ptyWss = new WebSocketServer({ noServer: true });
ptyWss.on('connection', async (ws, req) => {
  const url = new URL(req.url, 'http://x');
  let cwd = url.searchParams.get('cwd') || os.homedir();
  try {
    if (!(await fs.stat(cwd)).isDirectory()) cwd = os.homedir();
  } catch {
    cwd = os.homedir();
  }
  const cols = Math.max(2, Number(url.searchParams.get('cols')) || 80);
  const rows = Math.max(2, Number(url.searchParams.get('rows')) || 24);

  let term;
  try {
    term = pty.spawn(pickShell(), [], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      // PET_IDE_URL: where tools run in this terminal (the megadev skill's Jira helper) reach this server.
      env: { ...process.env, TERM_PROGRAM: 'pet-ide', COLORTERM: 'truecolor', PET_IDE_URL: `http://127.0.0.1:${PORT}` },
    });
  } catch (e) {
    ws.send(`\r\n\x1b[31mFailed to start shell: ${e.message}\x1b[0m\r\n`);
    return ws.close();
  }

  term.onData((d) => ws.readyState === 1 && ws.send(d));
  term.onExit(({ exitCode }) => {
    if (ws.readyState === 1) {
      ws.send(`\r\n\x1b[90m[process exited with code ${exitCode}]\x1b[0m\r\n`);
      ws.close();
    }
  });
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === 'input' && typeof msg.data === 'string') term.write(msg.data);
    else if (msg.type === 'resize' && msg.cols > 0 && msg.rows > 0) {
      try {
        term.resize(Math.floor(msg.cols), Math.floor(msg.rows));
      } catch { /* pty may have exited */ }
    }
  });
  ws.on('close', () => {
    try {
      term.kill();
    } catch { /* already gone */ }
  });
});

const eventsWss = new WebSocketServer({ noServer: true });
eventsWss.on('connection', (ws) => {
  eventClients.add(ws);
  ws.on('close', () => eventClients.delete(ws));
});

// ---- http server + frontend -------------------------------------------------
const server = http.createServer(app);

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://x');
  const target = pathname === '/pty' ? ptyWss : pathname === '/events' ? eventsWss : null;
  if (!target) return; // e.g. Vite HMR handles its own upgrades
  if (!hostOk(req) || !req.headers.origin || !ALLOWED_ORIGINS.has(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws, req));
});

// Unknown /api routes: a JSON 404, not the page's HTML.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route' }));

if (PROD) {
  const dist = path.join(ROOT, 'dist');
  app.use(express.static(dist));
  app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    appType: 'spa',
    server: { middlewareMode: true, hmr: { server } },
  });
  app.use(vite.middlewares);
}

// JSON error handler for API routes
app.use((err, _req, res, _next) => {
  const denied = err.code === 'EACCES' || err.code === 'EPERM';
  const status = err.status || (err.code === 'ENOENT' ? 404 : denied ? 403 : 500);
  res.status(status).json({ error: denied ? 'Access denied' : err.code === 'ENOENT' ? 'Not found' : err.message });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  PET IDE running at http://localhost:${PORT}  (${PROD ? 'production' : 'dev'})\n`);
});
