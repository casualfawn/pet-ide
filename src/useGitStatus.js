import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const FAST_MS = 5000; // while any DIFF section is expanded
const SLOW_MS = 15000; // otherwise (keeps change counts current)

// Git status for every workspace project: { [projectPath]: { isRepo, root, branch, files } | { error } }.
// Refreshes on mount, when projects change, on refreshToken bumps (e.g. after save), on window focus, and on a poll.
export function useGitStatus(projects, refreshToken, fast) {
  const [results, setResults] = useState({});
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const entries = await Promise.all(
        projects.map(async (p) => {
          try {
            return [p.path, await api.gitStatus(p.path)];
          } catch (e) {
            return [p.path, { error: e.message }];
          }
        }),
      );
      setResults(Object.fromEntries(entries));
    } finally {
      busy.current = false;
    }
  }, [projects]);

  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), fast ? FAST_MS : SLOW_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
    };
  }, [refresh, refreshToken, fast]);

  return [results, refresh];
}
