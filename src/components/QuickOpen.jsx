import { useEffect, useMemo, useRef, useState } from 'react';
import { api, baseName, isAppKey, isDiffKey, isInside, projectColor } from '../api.js';

// Alt+O: fuzzy-find a file across every workspace project. "name:42" jumps to line 42.
const cache = new Map(); // root -> { at, files, truncated }
const FRESH_MS = 20000;
const MAX_SHOWN = 60;

async function filesFor(root) {
  const hit = cache.get(root);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit;
  const r = await api.codeFiles(root);
  const v = { at: Date.now(), files: r.files, truncated: r.truncated };
  cache.set(root, v);
  return v;
}

// Subsequence match with bonuses for consecutive chars, word starts and camelCase humps.
function fuzzy(q, s) {
  let qi = 0;
  let score = 0;
  let last = -2;
  const positions = [];
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i].toLowerCase() !== q[qi]) continue;
    let bonus = 1;
    if (i === last + 1) bonus += 5;
    const prev = s[i - 1];
    if (i === 0 || '/\\._- '.includes(prev)) bonus += 8;
    else if (prev && prev === prev.toLowerCase() && s[i] !== s[i].toLowerCase()) bonus += 6;
    score += bonus;
    positions.push(i);
    last = i;
    qi++;
  }
  return qi === q.length ? { score: score - s.length * 0.05, positions } : null;
}

function Highlight({ text, positions, offset = 0 }) {
  if (!positions?.length) return text;
  const set = new Set(positions.map((p) => p - offset));
  return [...text].map((c, i) => (set.has(i) ? <b key={i}>{c}</b> : c));
}

export default function QuickOpen({ projects, currentProject, tabs, onOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [lists, setLists] = useState({}); // root -> files
  const [loading, setLoading] = useState(true);
  const [truncated, setTruncated] = useState([]);
  const [sel, setSel] = useState(0);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  // Take focus from Monaco / the terminal even if they grab it back on the same tick.
  useEffect(() => {
    inputRef.current?.focus();
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all(
      projects.map((p) =>
        filesFor(p.path)
          .then((r) => alive && (setLists((l) => ({ ...l, [p.path]: r.files })), r.truncated && setTruncated((t) => [...t, p.name])))
          .catch(() => {}),
      ),
    ).finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [projects]);

  // "App.jsx:42" or "App.jsx:42:7" → open at that line/column.
  const { q, line, col } = useMemo(() => {
    const m = query.trim().match(/^(.*?)(?::(\d+))?(?::(\d+))?$/);
    return { q: (m?.[1] || '').replace(/\s+/g, '').toLowerCase(), line: m?.[2] ? +m[2] : null, col: m?.[3] ? +m[3] : null };
  }, [query]);

  const items = useMemo(() => {
    const recent = tabs.filter((t) => !isDiffKey(t.path) && !isAppKey(t.path)).map((t) => t.path);
    const recentSet = new Set(recent.map((p) => p.toLowerCase()));
    // Nested projects (e.g. C:\Users and C:\Users\me\repo): list each file under its most specific project.
    const roots = Object.keys(lists).sort((a, b) => b.length - a.length);
    const seen = new Set();
    const all = [];
    for (const root of roots) {
      const proj = projects.find((p) => p.path === root);
      for (const rel of lists[root]) {
        const path = `${root}\\${rel.replace(/\//g, '\\')}`;
        const key = path.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        all.push({ root, rel, path, name: proj?.name || baseName(root), recent: recentSet.has(key) });
      }
    }
    if (!q) {
      const rec = recent.map((path) => {
        const root = roots.find((r) => isInside(path, r));
        return { root, rel: root ? path.slice(root.length + 1).replace(/\\/g, '/') : path, path, name: root ? projects.find((p) => p.path === root)?.name : '', recent: true };
      });
      const cur = all.filter((f) => f.root === currentProject && !f.recent).slice(0, MAX_SHOWN - rec.length);
      return [...rec, ...cur].slice(0, MAX_SHOWN);
    }
    const scored = [];
    for (const f of all) {
      const slash = f.rel.lastIndexOf('/');
      const base = f.rel.slice(slash + 1);
      let m = fuzzy(q, base);
      let positions;
      let score;
      if (m) {
        score = m.score + 20;
        positions = m.positions.map((p) => p + slash + 1);
      } else {
        m = fuzzy(q, f.rel);
        if (!m) continue;
        score = m.score;
        positions = m.positions;
      }
      if (f.root === currentProject) score += 3;
      if (f.recent) score += 5;
      scored.push({ ...f, score, positions });
    }
    scored.sort((a, b) => b.score - a.score || a.rel.length - b.rel.length);
    return scored.slice(0, MAX_SHOWN);
  }, [lists, q, tabs, currentProject, projects]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.qo-item.sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const choose = (it) => {
    if (!it) return;
    onOpen(it.path, line ? { lineNumber: line, column: col || 1 } : null);
    onClose();
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[sel]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="qo-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="qo" role="dialog" aria-label="Open file">
        <div className="qo-head">
          <span className="qo-glyph">▶</span>
          <input
            ref={inputRef}
            autoFocus
            className="qo-input"
            placeholder="Open file…   (name, path, or name:line)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
          />
          {loading && <span className="qo-note">indexing…</span>}
        </div>
        <div className="qo-list" ref={listRef}>
          {!q && items.length > 0 && <div className="qo-section">{tabs.length ? 'OPEN TABS & CURRENT PROJECT' : 'CURRENT PROJECT'}</div>}
          {items.map((it, i) => {
            const slash = it.rel.lastIndexOf('/');
            const base = it.rel.slice(slash + 1);
            const dir = slash >= 0 ? it.rel.slice(0, slash) : '';
            return (
              <div
                key={it.path}
                className={`qo-item ${i === sel ? 'sel' : ''}`}
                onMouseMove={() => i !== sel && setSel(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(it);
                }}
                style={{ '--repo-color': projectColor(it.root || '') }}
              >
                <span className="repo-dot" />
                <span className="qo-name">
                  <Highlight text={base} positions={it.positions?.filter((p) => p > slash)} offset={slash + 1} />
                </span>
                <span className="qo-dir">
                  <Highlight text={dir} positions={it.positions?.filter((p) => p < slash)} />
                </span>
                {it.recent && <span className="qo-tag">OPEN</span>}
                <span className="qo-proj">{it.name}</span>
              </div>
            );
          })}
          {!loading && items.length === 0 && <div className="qo-empty">{q ? 'No matching files.' : 'No files.'}</div>}
        </div>
        <div className="qo-foot">
          <span>↑↓ select · Enter open · Esc close · name:42 jumps to a line</span>
          {truncated.length > 0 && <span className="qo-warn">Large folder, partial list: {truncated.join(', ')}</span>}
        </div>
      </div>
    </div>
  );
}
