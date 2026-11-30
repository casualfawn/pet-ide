import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

// Watches for /review-mega reports: the skill writes one file per run to ~/code-reviews/<repo-name>/<branch-or-local>-<date>.md
// (its "Phase 5"). Each pending run is matched to a report written after it started whose name starts with one
// of the run's report keys; then onReport(run, { path, verdict }) fires once.
const POLL_MS = 15000;
const GIVE_UP_MS = 3 * 60 * 60 * 1000; // long reviews (5 reviewers + a verifier running tests) can take a while
const sep = (home) => (home.includes('\\') ? '\\' : '/');

export function useReviewWatch(onReport) {
  const [pending, setPending] = useState([]); // { id, label, keys, start }
  const cb = useRef(onReport);
  cb.current = onReport;
  const home = useRef(null);

  const watch = useCallback((runs) => {
    const start = Date.now() - 5000; // a little slack for clock / mtime rounding
    setPending((p) => [...p, ...runs.map((r, i) => ({ ...r, id: `${start}-${i}`, start }))]);
  }, []);

  useEffect(() => {
    if (!pending.length) return;
    let stop = false;
    const tick = async () => {
      if (!home.current) home.current = (await api.info()).home;
      const root = home.current + sep(home.current) + 'code-reviews';
      let dirs;
      try {
        dirs = (await api.list(root)).items.filter((e) => e.type === 'dir');
      } catch {
        dirs = []; // no reports yet
      }
      const files = [];
      for (const d of dirs) {
        try {
          files.push(...(await api.list(d.path)).items.filter((e) => e.type === 'file' && e.name.endsWith('.md')));
        } catch { /* gone */ }
      }
      const done = new Map(); // pending id -> report
      const taken = new Set();
      for (const run of pending) {
        for (const f of files) {
          if (taken.has(f.path) || !run.keys.some((k) => f.name.startsWith(k + '-'))) continue;
          let rep;
          try {
            rep = await api.read(f.path);
          } catch {
            continue;
          }
          if (!(rep.mtime >= run.start)) continue;
          const verdict = (rep.content?.match(/^##\s*Verdict:\s*(.+)$/m) || [])[1]?.trim() || '';
          done.set(run.id, { path: f.path, verdict });
          taken.add(f.path);
          break;
        }
      }
      if (stop) return;
      const now = Date.now();
      const expired = pending.filter((r) => !done.has(r.id) && now - r.start > GIVE_UP_MS);
      for (const run of pending) if (done.has(run.id)) cb.current(run, done.get(run.id));
      if (done.size || expired.length) setPending((p) => p.filter((r) => !done.has(r.id) && !expired.includes(r)));
    };
    const t = setInterval(() => tick().catch(() => {}), POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [pending]);

  return watch;
}

// "🟡 Approve with nits" -> notification level.
export const verdictLevel = (v) => (/request changes|🔴/i.test(v) ? 'error' : /nits|discussion|🟡|🔵/i.test(v) ? 'warning' : /approve|🟢/i.test(v) ? 'success' : 'info');
