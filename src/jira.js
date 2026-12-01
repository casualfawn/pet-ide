import { useCallback, useEffect, useRef, useState } from 'react';
import { loadLocal, saveLocal } from './api.js';

// Jira board state for the JIRA panel and the active-ticket bar (server/jira.js does the talking to Jira).
// Polls while the page is visible, refreshes on focus, and moves issues optimistically (rolled back if Jira refuses).

const POLL_MS = 30_000;

async function call(url, opts) {
  const res = await fetch(url, opts);
  const isJson = (res.headers.get('content-type') || '').includes('json');
  if (!isJson) throw new Error('The PET IDE server is out of date: restart it (npm run dev) to load the Jira connection');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

export const jiraApi = {
  boards: () => call('/api/jira/boards'),
  board: (id) => call(`/api/jira/board${id ? `?id=${id}` : ''}`),
  transition: (key, statusIds) =>
    call('/api/jira/transition', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, statusIds }) }),
};

// A plausible git branch to base a ticket's worktree on, and safe inside the quoted `claude "/megadev ..."` command.
export const isBranchName = (s) => /^(?!-)(?!.*\.\.)[\w./-]+$/.test(String(s).trim());

// Active = being worked on: the "In Progress"-type statuses (In Progress, In Review, ...).
export const isActive = (issue) => issue.category === 'indeterminate';

export function useJiraBoard({ notify } = {}) {
  const [boardId, setBoardIdState] = useState(() => loadLocal('pet.jiraBoard', null));
  const [boards, setBoards] = useState([]);
  const [data, setData] = useState(null); // { configured, board, columns, issues, fetchedAt, site } | { configured: false }
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState({}); // key -> statusId it's being moved to
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await jiraApi.board(boardId);
      if (n !== seq.current) return; // a newer refresh is on its way
      setData(d);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(e.message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [boardId]);

  useEffect(() => {
    jiraApi.boards().then((r) => setBoards(r.boards || [])).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const tick = () => document.visibilityState === 'visible' && refresh();
    const t = setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', tick);
    };
  }, [refresh]);

  const setBoardId = (id) => {
    setBoardIdState(id);
    saveLocal('pet.jiraBoard', id);
  };

  // Move an issue into a column: shows there at once, then Jira decides. On refusal it jumps back.
  const move = useCallback(
    async (issue, column) => {
      if (column.statusIds.includes(issue.statusId)) return;
      setPending((p) => ({ ...p, [issue.key]: column.statusIds[0] }));
      try {
        const r = await jiraApi.transition(issue.key, column.statusIds);
        setData((d) => d && { ...d, issues: d.issues.map((i) => (i.key === issue.key ? { ...i, statusId: r.statusId, status: r.status, category: r.category } : i)) });
        notify?.('success', `${issue.key} → ${r.status}`, issue.summary);
      } catch (e) {
        notify?.('error', `Couldn't move ${issue.key}`, e.message);
      } finally {
        setPending(({ [issue.key]: _, ...rest }) => rest);
        refresh();
      }
    },
    [notify, refresh],
  );

  // Issues with any in-flight moves applied.
  const issues = (data?.issues || []).map((i) => {
    const to = pending[i.key];
    if (!to) return i;
    const col = data.columns.find((c) => c.statusIds.includes(to));
    return { ...i, statusId: to, status: col?.name || i.status, moving: true };
  });

  return { data, issues, boards, boardId: data?.board?.id ?? boardId, setBoardId, error, loading, refresh, move };
}
