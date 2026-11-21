import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isInside, loadLocal, saveLocal } from '../api.js';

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

export default function Sidebar({ projects, onAddProject, onRemoveProject, onOpenFile, activePath, focusProject, notify }) {
  const [expanded, setExpanded] = useState(() => new Set(loadLocal('pet.expanded', [])));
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
          return (
            <div key={p.path} className="project" ref={(el) => projectRefs.current.set(p.path, el)}>
              <div className="project-head" onClick={() => toggle(p.path)} title={p.path}>
                <span className="twisty">{open ? '▾' : '▸'}</span>
                <span className="project-name">{p.name}</span>
                <span className="project-actions" onClick={(e) => e.stopPropagation()}>
                  <button className="icon-btn" title="Refresh" onClick={() => refreshProject(p.path)}>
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
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
