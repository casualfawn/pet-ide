import { useCallback, useEffect, useRef, useState } from 'react';
import { api, baseName, isInside, loadLocal, projectColor, saveLocal } from '../api.js';
import { useGitStatus } from '../useGitStatus.js';

const CODE_LABEL = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Untracked', T: 'Type changed' };

// Collapsible "DIFF" node at the bottom of a project's tree: that project's changed files.
function DiffSection({ project, status, open, onToggle, onRefresh, onOpenDiff, activePath }) {
  const files = status.files || [];
  return (
    <>
      <div className="tree-row diff-row" style={{ paddingLeft: 6 }} onClick={onToggle} title={`Changes vs HEAD${status.branch ? ` on ${status.branch}` : ''}`}>
        <span className="twisty">{open ? '▾' : '▸'}</span>
        <span className="diff-row-icon">⇄</span>
        <span className="diff-row-label">DIFF</span>
        {status.branch && <span className="git-branch">⎇ {status.branch}</span>}
        {files.length > 0 && <span className="count-badge small">{files.length}</span>}
        <button
          className="icon-btn diff-row-refresh"
          title="Refresh changes"
          onClick={(e) => {
            e.stopPropagation();
            onRefresh();
          }}
        >
          ⟳
        </button>
      </div>
      {open &&
        (status.error ? (
          <div className="tree-note error" style={{ paddingLeft: 26 }}>{status.error}</div>
        ) : files.length === 0 ? (
          <div className="tree-note" style={{ paddingLeft: 26 }}>No changes.</div>
        ) : (
          files.map((f) => {
            const dir = f.rel.includes('/') ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '';
            return (
              <div
                key={f.rel}
                className={`git-file ${activePath === 'diff::' + f.path ? 'active' : ''}`}
                title={`${f.rel}${f.from ? ` (from ${f.from})` : ''} — ${CODE_LABEL[f.code] || f.code}${f.staged ? ' (staged)' : ''}`}
                onClick={() => onOpenDiff(f, status.root, project, status.branch)}
              >
                <span className={`git-name code-${f.code}`}>{baseName(f.rel)}</span>
                {dir && <span className="git-dir">{dir}</span>}
                <span className={`git-code code-${f.code}`}>{f.code}</span>
              </div>
            );
          })
        ))}
    </>
  );
}

function TreeNode({ entry, depth, ctx }) {
  const isDir = entry.type === 'dir';
  const expanded = isDir && ctx.expanded.has(entry.path);
  const children = ctx.children.get(entry.path);
  const err = ctx.errors.get(entry.path);
  return (
    <>
      <div
        className={`tree-row ${ctx.activePath === entry.path ? 'active' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={() => (isDir ? ctx.toggle(entry.path) : ctx.openFile(entry.path))}
        title={entry.path}
      >
        <span className="twisty">{isDir ? (expanded ? '▾' : '▸') : ''}</span>
        <span className={`node-icon ${isDir ? (expanded ? 'dir-open' : 'dir') : 'file'}`} />
        <span className="label">{entry.name}</span>
      </div>
      {expanded &&
        (err ? (
          <div className="tree-note error" style={{ paddingLeft: 26 + depth * 14 }}>{err}</div>
        ) : !children ? (
          <div className="tree-note" style={{ paddingLeft: 26 + depth * 14 }}>loading…</div>
        ) : children.length === 0 ? (
          <div className="tree-note" style={{ paddingLeft: 26 + depth * 14 }}>(empty)</div>
        ) : (
          children.map((c) => <TreeNode key={c.path} entry={c} depth={depth + 1} ctx={ctx} />)
        ))}
    </>
  );
}

export default function Sidebar({ onSelectProject, projects, onAddProject, onRemoveProject, onOpenFile, onOpenDiff, gitRefreshToken, activePath, focusProject, notify }) {
  const [expanded, setExpanded] = useState(() => new Set(loadLocal('pet.expanded', [])));
  // DIFF sections start collapsed; remembered per project.
  const [diffOpen, setDiffOpen] = useState(() => new Set(loadLocal('pet.diffOpen', [])));
  useEffect(() => saveLocal('pet.diffOpen', [...diffOpen]), [diffOpen]);
  const [git, refreshGit] = useGitStatus(projects, gitRefreshToken, diffOpen.size > 0);
  const toggleDiff = (p) =>
    setDiffOpen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const [children, setChildren] = useState(() => new Map());
  const [errors, setErrors] = useState(() => new Map());
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [addError, setAddError] = useState('');
  const [picking, setPicking] = useState(false);
  const projectRefs = useRef(new Map());

  useEffect(() => saveLocal('pet.expanded', [...expanded]), [expanded]);

  const inFlight = useRef(new Set());
  const load = useCallback(async (dir) => {
    if (inFlight.current.has(dir)) return;
    inFlight.current.add(dir);
    try {
      const { items } = await api.list(dir);
      setChildren((m) => new Map(m).set(dir, items));
      setErrors((m) => {
        if (!m.has(dir)) return m;
        const n = new Map(m);
        n.delete(dir);
        return n;
      });
    } catch (e) {
      setErrors((m) => new Map(m).set(dir, e.message));
    } finally {
      inFlight.current.delete(dir);
    }
  }, []);

  // Load contents of every expanded directory we haven't fetched yet (incl. restored state).
  useEffect(() => {
    for (const p of expanded) {
      if (!children.has(p) && !errors.has(p) && projects.some((pr) => isInside(p, pr.path))) load(p);
    }
  }, [expanded, children, errors, projects, load]);

  // New projects start expanded.
  const knownProjects = useRef(null);
  useEffect(() => {
    if (knownProjects.current === null) {
      knownProjects.current = new Set(projects.map((p) => p.path));
      if (!loadLocal('pet.expanded', null)) setExpanded(new Set(projects.map((p) => p.path)));
      return;
    }
    const fresh = projects.filter((p) => !knownProjects.current.has(p.path));
    knownProjects.current = new Set(projects.map((p) => p.path));
    if (fresh.length) setExpanded((s) => new Set([...s, ...fresh.map((p) => p.path)]));
  }, [projects]);

  // Top-bar project click: expand + scroll into view.
  useEffect(() => {
    if (!focusProject) return;
    setExpanded((s) => new Set(s).add(focusProject.path));
    projectRefs.current.get(focusProject.path)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [focusProject]);

  const toggle = useCallback((dir) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(dir)) n.delete(dir);
      else n.add(dir);
      return n;
    });
  }, []);

  const refreshProject = (root) => {
    for (const p of expanded) if (isInside(p, root)) load(p);
  };

  const collapseProject = (root) => setExpanded((s) => new Set([...s].filter((p) => !isInside(p, root))));

  const submitAdd = async (dir) => {
    if (!dir?.trim()) return;
    setAddError('');
    try {
      await onAddProject(dir);
      setAdding(false);
      setNewPath('');
    } catch (e) {
      setAddError(e.message);
    }
  };

  const browse = async () => {
    setPicking(true);
    try {
      const { path } = await api.pickFolder();
      if (path) await submitAdd(path);
    } catch (e) {
      setAddError(e.message);
    } finally {
      setPicking(false);
    }
  };

  const ctx = { expanded, children, errors, toggle, openFile: onOpenFile, activePath };

  return (
    <div className="sidebar-inner">
      <div className="sidebar-head">
        <span>WORKSPACE</span>
        <button className="icon-btn" title="Add project folder" onClick={() => setAdding((a) => !a)}>
          +
        </button>
      </div>

      {adding && (
        <div className="add-project">
          <input
            autoFocus
            placeholder="C:\path\to\project"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitAdd(newPath);
              if (e.key === 'Escape') setAdding(false);
            }}
          />
          <div className="add-project-actions">
            <button onClick={() => submitAdd(newPath)}>Add</button>
            <button onClick={browse} disabled={picking}>
              {picking ? 'Waiting…' : 'Browse…'}
            </button>
            <button onClick={() => setAdding(false)}>Cancel</button>
          </div>
          {picking && <div className="hint">A folder dialog opened — check your taskbar if it's hidden.</div>}
          {addError && <div className="hint error">{addError}</div>}
        </div>
      )}

      <div className="tree">
        {projects.length === 0 && !adding && (
          <div className="empty-workspace">
            <p>No projects in the workspace.</p>
            <button onClick={() => setAdding(true)}>Add Project Folder</button>
          </div>
        )}
        {projects.map((p) => {
          const open = expanded.has(p.path);
          const status = git[p.path];
          const changeCount = status?.isRepo ? status.files.length : 0;
          return (
            <div key={p.path} className="project" onMouseDown={() => onSelectProject?.(p.path)} ref={(el) => projectRefs.current.set(p.path, el)} style={{ '--repo-color': projectColor(p.path) }}>
              <div
                className="project-head"
                onClick={() => {
                  toggle(p.path);
                  onSelectProject?.(p.path);
                }}
                title={p.path}
              >
                <span className="twisty">{open ? '▾' : '▸'}</span>
                <span className="repo-dot" />
                <span className="project-name">{p.name}</span>
                {changeCount > 0 && (
                  <span className="count-badge small" title={`${changeCount} changed file${changeCount > 1 ? 's' : ''}`}>
                    {changeCount}
                  </span>
                )}
                <span className="project-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn"
                    title="Refresh"
                    onClick={() => {
                      refreshProject(p.path);
                      refreshGit();
                    }}
                  >
                    ⟳
                  </button>
                  <button className="icon-btn" title="Collapse all" onClick={() => collapseProject(p.path)}>
                    ⊟
                  </button>
                  <button
                    className="icon-btn"
                    title="Remove from workspace"
                    onClick={() => {
                      onRemoveProject(p.path);
                      notify('info', 'Project removed', p.path);
                    }}
                  >
                    ✕
                  </button>
                </span>
              </div>
              {open && (
                <div className="project-tree">
                  {errors.get(p.path) ? (
                    <div className="tree-note error">{errors.get(p.path)}</div>
                  ) : !children.get(p.path) ? (
                    <div className="tree-note">loading…</div>
                  ) : (
                    children.get(p.path).map((c) => <TreeNode key={c.path} entry={c} depth={0} ctx={ctx} />)
                  )}
                  {status?.isRepo && (
                    <DiffSection
                      project={p}
                      status={status}
                      open={diffOpen.has(p.path)}
                      onToggle={() => toggleDiff(p.path)}
                      onRefresh={refreshGit}
                      onOpenDiff={onOpenDiff}
                      activePath={activePath}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
