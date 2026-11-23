import { useEffect, useRef, useState } from 'react';
import { api, baseName, loadLocal, projectColor, saveLocal } from '../api.js';

// Alt+F: search text across the workspace (sidebar view). Esc returns to the explorer.
export default function SearchPanel({ projects, currentProject, seed, onOpenAt, onClose }) {
  const [query, setQuery] = useState('');
  const [opts, setOpts] = useState(() => loadLocal('pet.searchOpts', { caseSensitive: false, wholeWord: false, regex: false, scope: 'all' }));
  const [include, setInclude] = useState('');
  const [showInclude, setShowInclude] = useState(false);
  const [res, setRes] = useState(null); // { results, total, truncated }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [active, setActive] = useState(null); // "path:line:col" of the last opened match
  const inputRef = useRef(null);
  const reqId = useRef(0);

  useEffect(() => saveLocal('pet.searchOpts', opts), [opts]);

  // Each Alt+F focuses the box (prefilled with the editor selection, if any).
  useEffect(() => {
    if (!seed) return;
    if (seed.text) setQuery(seed.text);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [seed]);

  const roots = opts.scope === 'current' && currentProject ? [currentProject] : projects.map((p) => p.path);

  const run = () => {
    const q = query;
    if (q.length < 2 || !roots.length) {
      setRes(null);
      setError('');
      return;
    }
    const id = ++reqId.current;
    setBusy(true);
    setError('');
    api
      .search({ roots, query: q, caseSensitive: opts.caseSensitive, wholeWord: opts.wholeWord, regex: opts.regex, include })
      .then((r) => {
        if (id !== reqId.current) return;
        setRes(r);
        setCollapsed(new Set());
      })
      .catch((e) => id === reqId.current && (setError(e.message), setRes(null)))
      .finally(() => id === reqId.current && setBusy(false));
  };

  // Search as you type (debounced).
  useEffect(() => {
    const t = setTimeout(run, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, opts.caseSensitive, opts.wholeWord, opts.regex, opts.scope, include, projects, currentProject]);

  const toggle = (k) => setOpts((o) => ({ ...o, [k]: !o[k] }));
  const fileCount = res?.results.length || 0;
  const projName = (root) => projects.find((p) => p.path === root)?.name || baseName(root);

  return (
    <div className="search-panel" onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), onClose())}>
      <div className="sidebar-head">
        <span>SEARCH</span>
        <button className="icon-btn" title="Back to the explorer (Esc)" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="search-box">
        <div className="search-input-row">
          <input
            ref={inputRef}
            className="search-input"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && run()}
            spellCheck={false}
          />
          <button className={`search-opt ${opts.caseSensitive ? 'on' : ''}`} title="Match case" onClick={() => toggle('caseSensitive')}>
            Aa
          </button>
          <button className={`search-opt ${opts.wholeWord ? 'on' : ''}`} title="Whole word" onClick={() => toggle('wholeWord')}>
            <u>ab</u>
          </button>
          <button className={`search-opt ${opts.regex ? 'on' : ''}`} title="Regular expression" onClick={() => toggle('regex')}>
            .*
          </button>
        </div>
        <div className="search-scope">
          <button className={`search-chip ${opts.scope === 'all' ? 'on' : ''}`} onClick={() => setOpts((o) => ({ ...o, scope: 'all' }))}>
            ALL PROJECTS
          </button>
          <button
            className={`search-chip ${opts.scope === 'current' ? 'on' : ''}`}
            onClick={() => setOpts((o) => ({ ...o, scope: 'current' }))}
            disabled={!currentProject}
            title={currentProject || ''}
          >
            CURRENT
          </button>
          <button className={`search-chip ${showInclude || include ? 'on' : ''}`} title="Only files matching a pattern" onClick={() => setShowInclude((s) => !s)}>
            FILTER
          </button>
        </div>
        {(showInclude || include) && (
          <input
            className="search-input small"
            placeholder="files to include, e.g. *.jsx, src/**"
            value={include}
            onChange={(e) => setInclude(e.target.value)}
            spellCheck={false}
          />
        )}
        <div className="search-summary">
          {busy ? 'Searching…' : error ? <span className="error">{error}</span> : res ? `${res.total} result${res.total === 1 ? '' : 's'} in ${fileCount} file${fileCount === 1 ? '' : 's'}` : query.length === 1 ? 'Type at least 2 characters' : ''}
          {res?.truncated && !busy && <span className="search-warn"> · stopped early, refine the search</span>}
        </div>
      </div>
      <div className="search-results">
        {res?.results.map((f) => {
          const isCollapsed = collapsed.has(f.path);
          const slash = f.rel.lastIndexOf('/');
          return (
            <div key={f.path} className="sr-file" style={{ '--repo-color': projectColor(f.root) }}>
              <div
                className="sr-file-head"
                title={f.path}
                onClick={() =>
                  setCollapsed((c) => {
                    const n = new Set(c);
                    n.has(f.path) ? n.delete(f.path) : n.add(f.path);
                    return n;
                  })
                }
              >
                <span className="twisty">{isCollapsed ? '▸' : '▾'}</span>
                <span className="repo-dot" />
                <span className="sr-name">{f.rel.slice(slash + 1)}</span>
                <span className="sr-dir">{roots.length > 1 ? `${projName(f.root)}/` : ''}{slash >= 0 ? f.rel.slice(0, slash) : ''}</span>
                <span className="count-badge small">{f.matches.length}</span>
              </div>
              {!isCollapsed &&
                f.matches.map((m) => {
                  const key = `${f.path}:${m.line}:${m.col}`;
                  const pre = m.preview.slice(0, m.previewOffset);
                  return (
                    <div
                      key={key}
                      className={`sr-match ${active === key ? 'active' : ''}`}
                      title={`${f.rel}:${m.line}`}
                      onClick={() => {
                        setActive(key);
                        onOpenAt(f.path, { startLineNumber: m.line, startColumn: m.col, endLineNumber: m.line, endColumn: m.col + m.len });
                      }}
                    >
                      <span className="sr-line">{m.line}</span>
                      <span className="sr-text">
                        {pre.trimStart()}
                        <mark>{m.preview.slice(m.previewOffset, m.previewOffset + m.len)}</mark>
                        {m.preview.slice(m.previewOffset + m.len)}
                      </span>
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
