// Jira Cloud connection for the JIRA panel (board columns, drag to transition) and the megadev skill's helper.
//
// Credentials: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN from the process environment, else from pet-ide/.env.
// The .env is parsed into this module only (not process.env), so terminals started by the server never inherit
// the token. It's re-read when the file changes, so editing .env needs no restart.
//
//   GET  /api/jira/boards                 boards the account can see
//   GET  /api/jira/board?id=<boardId>     columns (from the board's own configuration) + its issues
//   POST /api/jira/transition {key, statusIds}  move an issue into a column (any of the column's statuses)
//   GET  /api/jira/proxy?path=<api path>  read-only passthrough for skills/megadev/jira.mjs (allowlisted paths)
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
// What the proxy forwards: reading issues, their comments, JQL search, and agile boards/sprints. GET only.
const PROXY_OK = /^\/rest\/(api\/3\/(issue\/[A-Z][A-Z0-9_]+-\d+(\/comment)?|search\/jql|field|myself)|agile\/1\.0\/(board|sprint)(\/[\w/]*)?)(\?[^#]*)?$/i;
const DONE_DAYS = 14; // done issues older than this drop off the board (like Jira's own kanban boards)

export function mountJira(app, { root }) {
  const envFile = path.join(root, '.env');
  // The parsed .env, re-read when its mtime changes. Concurrent requests share one read (a promise), so none of them
  // sees the empty state mid-read (the board and boards calls arrive together on page load).
  let envLoad = null; // { mtime, values: Promise<object> }
  const readEnv = async () => {
    let mtime = -1;
    try {
      mtime = (await fs.stat(envFile)).mtimeMs;
    } catch { /* no .env */ }
    if (!envLoad || envLoad.mtime !== mtime) {
      envLoad = { mtime, values: mtime < 0 ? Promise.resolve({}) : fs.readFile(envFile, 'utf8').then(parseEnv, () => ({})) };
    }
    return envLoad.values;
  };
  const config = async () => {
    const fileEnv = await readEnv();
    const v = (k) => process.env[k] || fileEnv[k] || '';
    const base = v('JIRA_BASE_URL').replace(/\/+$/, '');
    const email = v('JIRA_EMAIL');
    const token = v('JIRA_API_TOKEN');
    if (!base || !email || !token) return null;
    return { base, auth: 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64'), boardId: v('JIRA_BOARD_ID') };
  };

  const jira = async (cfg, apiPath, { method = 'GET', body } = {}) => {
    const res = await fetch(cfg.base + apiPath, {
      method,
      headers: { Authorization: cfg.auth, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch { /* not json */ }
    if (!res.ok) {
      const e = new Error(data?.errorMessages?.join('; ') || Object.values(data?.errors || {}).join('; ') || `Jira returned ${res.status}`);
      e.status = res.status === 401 || res.status === 403 ? 502 : res.status; // our auth failing isn't the browser's 401
      e.jiraStatus = res.status;
      throw e;
    }
    return data;
  };

  // Small caches: who "me" is, and each board's configuration (columns rarely change).
  const cache = new Map();
  const cached = async (key, ms, fn) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ms) return hit.v;
    const v = await fn();
    cache.set(key, { v, t: Date.now() });
    return v;
  };

  const needConfig = async (res) => {
    const cfg = await config();
    if (!cfg) res.json({ configured: false, error: 'Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN in .env' });
    return cfg;
  };

  const listBoards = (cfg) =>
    cached(`boards`, 5 * 60e3, async () => {
      const r = await jira(cfg, '/rest/agile/1.0/board?maxResults=100');
      return r.values.map((b) => ({ id: b.id, name: b.name, type: b.type, projectKey: b.location?.projectKey || null }));
    });

  // No board chosen (in the app or JIRA_BOARD_ID): the one whose project changed most recently, i.e. the one in use
  // (sites start with Jira's example projects, so "the first board" is usually the wrong one).
  const busiestBoard = (cfg, boards) =>
    cached('busiest', 5 * 60e3, async () => {
      const latest = await Promise.all(
        boards.map(async (b) => {
          if (!b.projectKey) return 0;
          try {
            const r = await jira(cfg, `/rest/api/3/search/jql?jql=${encodeURIComponent(`project = "${b.projectKey}" ORDER BY updated DESC`)}&fields=updated&maxResults=1`);
            return Date.parse(r.issues?.[0]?.fields?.updated) || 0;
          } catch {
            return 0;
          }
        }),
      );
      const best = latest.indexOf(Math.max(...latest));
      return boards[Math.max(0, best)]?.id;
    });

  app.get('/api/jira/boards', async (_req, res) => {
    const cfg = await needConfig(res);
    if (!cfg) return;
    const boards = await listBoards(cfg);
    res.json({ configured: true, site: cfg.base, defaultBoardId: Number(cfg.boardId) || (await busiestBoard(cfg, boards)) || null, boards });
  });

  app.get('/api/jira/board', async (req, res) => {
    const cfg = await needConfig(res);
    if (!cfg) return;
    const boards = await listBoards(cfg);
    const id = Number(req.query.id) || Number(cfg.boardId) || (await busiestBoard(cfg, boards));
    const board = boards.find((b) => b.id === id);
    if (!board) return res.status(404).json({ error: boards.length ? `No board ${id}` : 'No Jira boards found for this account' });

    const [me, conf] = await Promise.all([
      cached('me', 10 * 60e3, () => jira(cfg, '/rest/api/3/myself')),
      cached(`conf:${id}`, 5 * 60e3, () => jira(cfg, `/rest/agile/1.0/board/${id}/configuration`)),
    ]);
    const columns = conf.columnConfig.columns
      .map((c) => ({ name: c.name, statusIds: c.statuses.map((s) => String(s.id)) }))
      .filter((c) => c.statusIds.length);
    const statusIds = columns.flatMap((c) => c.statusIds);

    // The board's issues: its project (and the open sprint, on scrum boards), in the columns' statuses.
    // Done issues only if they changed recently, so the last column doesn't grow forever.
    const scope = board.projectKey ? `project = "${board.projectKey}"` : `filter = ${conf.filter?.id}`;
    const jql = [
      scope,
      board.type === 'scrum' && 'sprint in openSprints()',
      statusIds.length && `status in (${statusIds.join(',')})`,
      `(statusCategory != Done OR updated >= -${DONE_DAYS}d)`,
    ].filter(Boolean).join(' AND ');
    const fields = 'summary,status,issuetype,priority,assignee,updated,parent';
    const search = async (order) => {
      const out = [];
      let token = '';
      do {
        const r = await jira(cfg, `/rest/api/3/search/jql?jql=${encodeURIComponent(`${jql} ORDER BY ${order}`)}&fields=${fields}&maxResults=100${token && `&nextPageToken=${encodeURIComponent(token)}`}`);
        out.push(...r.issues);
        token = r.nextPageToken || '';
      } while (token && out.length < 400);
      return out;
    };
    let raw;
    try {
      raw = await search('Rank ASC');
    } catch {
      raw = await search('updated DESC'); // boards without ranking
    }
    const issues = raw.map((i) => {
      const f = i.fields;
      const who = f.assignee;
      return {
        key: i.key,
        summary: f.summary,
        statusId: String(f.status?.id),
        status: f.status?.name,
        category: f.status?.statusCategory?.key, // new | indeterminate | done
        type: f.issuetype?.name,
        subtask: !!f.issuetype?.subtask,
        priority: f.priority?.name || null,
        assignee: who ? { name: who.displayName, me: who.accountId === me.accountId } : null,
        parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary } : null,
        updated: f.updated,
        url: `${cfg.base}/browse/${i.key}`,
      };
    });
    res.json({ configured: true, site: cfg.base, board, columns, issues, fetchedAt: Date.now() });
  });

  app.post('/api/jira/transition', async (req, res) => {
    const cfg = await needConfig(res);
    if (!cfg) return;
    const key = String(req.body?.key || '').toUpperCase();
    const want = (Array.isArray(req.body?.statusIds) ? req.body.statusIds : []).map(String);
    if (!KEY_RE.test(key) || !want.length) return res.status(400).json({ error: 'key and statusIds required' });
    const { transitions } = await jira(cfg, `/rest/api/3/issue/${key}/transitions`);
    // The first allowed transition into any of the column's statuses (in the column's order).
    const t = want.map((s) => transitions.find((x) => String(x.to?.id) === s)).find(Boolean);
    if (!t) {
      const can = transitions.map((x) => x.to?.name).filter(Boolean).join(', ') || 'nothing';
      return res.status(409).json({ error: `${key} can't move there from its current status (it can go to: ${can})` });
    }
    await jira(cfg, `/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: t.id } } });
    const after = await jira(cfg, `/rest/api/3/issue/${key}?fields=status`);
    const s = after.fields.status;
    res.json({ ok: true, key, statusId: String(s.id), status: s.name, category: s.statusCategory?.key });
  });

  app.get('/api/jira/proxy', async (req, res) => {
    const cfg = await config();
    if (!cfg) return res.status(503).json({ error: 'Jira is not configured in PET IDE (.env)' });
    const p = String(req.query.path || '');
    if (!PROXY_OK.test(p) || p.includes('..')) return res.status(400).json({ error: 'path not allowed' });
    res.json(await jira(cfg, p));
  });
}
