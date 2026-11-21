import { useCallback, useEffect, useRef, useState } from 'react';
import { api, assignProjectColors, baseName, diffKey, diffTarget, isDiffKey, isInside, loadLocal, saveLocal } from './api.js';import TopBar from './components/TopBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import EditorArea from './components/EditorArea.jsx';
import TerminalPanel from './components/TerminalPanel.jsx';

let notifSeq = 0;

export default function App() {
  const [projects, setProjects] = useState([]);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [tabs, setTabs] = useState(() => loadLocal('pet.tabs', [])); // [{ path, name, dirty }]
  const [activePath, setActivePath] = useState(() => loadLocal('pet.active', null));
  const [notifications, setNotifications] = useState([]);
  const [status, setStatus] = useState({ state: 'idle', label: 'IDLE' });
  const [sidebarWidth, setSidebarWidth] = useState(() => loadLocal('pet.sidebarWidth', 280));
  const [termOpen, setTermOpen] = useState(false);
  const [focusProject, setFocusProject] = useState(null);
  const [home, setHome] = useState('');

  // ---- notifications ----------------------------------------------------
  const notify = useCallback((level, title, message = '') => {
    setNotifications((n) => [{ id: ++notifSeq, level, title, message, time: Date.now(), read: false }, ...n].slice(0, 100));
  }, []);

  useEffect(() => {
    let ws;
    let retry;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/events`);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.kind === 'notify') {
          notify(msg.level, msg.title, msg.message);
          if (msg.status) setStatus({ state: msg.status, label: msg.status.toUpperCase() });
        } else if (msg.kind === 'status') {
          setStatus({ state: msg.state, label: (msg.label || msg.state).toUpperCase() });
        }
      };
      ws.onclose = () => (retry = setTimeout(connect, 2000));
    };
    connect();
    return () => {
      clearTimeout(retry);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [notify]);

  // ---- workspace ----------------------------------------------------------
  useEffect(() => {
    api.getWorkspace().then((ws) => {
      // Normalize older entries saved with forward slashes (e.g. "C:/Users").
      const win = navigator.userAgent.includes('Windows');
      setProjects((ws.projects || []).map((p) => (win ? { ...p, path: p.path.replace(/\//g, '\\') } : p)));
      setWorkspaceLoaded(true);
    });
    api.info().then((i) => setHome(i.home)).catch(() => {});
  }, []);

  useEffect(() => {
    if (workspaceLoaded) api.saveWorkspace({ projects }).catch((e) => notify('error', 'Could not save workspace', e.message));
  }, [projects, workspaceLoaded, notify]);

  const addProject = useCallback(
    async (dir) => {
      const raw = dir.trim().replace(/^"|"$/g, '');
      // Server returns the canonical absolute path (native separators); throws if unreadable.
      const { path: clean } = await api.list(raw);
      const existing = projects.find((p) => isInside(p.path, clean) && isInside(clean, p.path));
      if (existing) {
        setFocusProject({ path: existing.path, t: Date.now() });
        return;
      }
      setProjects((ps) => [...ps, { path: clean, name: baseName(clean) }]);
      notify('info', 'Project added', clean);
    },
    [projects, notify],
  );

  const removeProject = useCallback((path) => setProjects((ps) => ps.filter((p) => p.path !== path)), []);

  // ---- tabs ---------------------------------------------------------------
  useEffect(() => saveLocal('pet.tabs', tabs.map((t) => ({ ...t, dirty: false }))), [tabs]);
  useEffect(() => saveLocal('pet.active', activePath), [activePath]);
  useEffect(() => saveLocal('pet.sidebarWidth', sidebarWidth), [sidebarWidth]);

  const openFile = useCallback((path) => {
    setTabs((ts) => (ts.some((t) => t.path === path) ? ts : [...ts, { path, name: baseName(path), dirty: false }]));
    setActivePath(path);
  }, []);

  // Open (or re-open and refresh) a side-by-side diff of a changed file.
  const [reloadToken, setReloadToken] = useState(0);
  const [gitTick, setGitTick] = useState(0);
  const openDiff = useCallback((file, root, project, branch) => {
    const key = diffKey(file.path);
    const diff = {
      root,
      rel: file.rel,
      from: file.from,
      code: file.code,
      file: file.path,
      repo: project.name,
      repoPath: project.path,
      branch,
    };
    const name = baseName(file.rel);
    setTabs((ts) =>
      ts.some((t) => t.path === key)
        ? ts.map((t) => (t.path === key ? { ...t, name, diff } : t))
        : [...ts, { path: key, name, dirty: false, diff }],
    );
    setActivePath(key);
    setReloadToken((n) => n + 1);
  }, []);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const closeTab = useCallback((path) => {
    const ts = tabsRef.current;
    const tab = ts.find((t) => t.path === path);
    if (tab?.dirty && !window.confirm(`${tab.name} has unsaved changes. Close anyway?`)) return;
    const idx = ts.findIndex((t) => t.path === path);
    const next = ts.filter((t) => t.path !== path);
    setTabs(next);
    setActivePath((cur) => (cur !== path ? cur : next[Math.min(idx, next.length - 1)]?.path ?? null));
  }, []);

  const setDirty = useCallback((path, dirty) => {
    setTabs((ts) => (ts.some((t) => t.path === path && t.dirty !== dirty) ? ts.map((t) => (t.path === path ? { ...t, dirty } : t)) : ts));
  }, []);

  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (tabsRef.current.some((t) => t.dirty)) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Terminal opens in the project that contains the active file, else the first project.
  // Distinct colour per workspace project (used by sidebar, working tree, diff tabs).
  assignProjectColors(projects.map((p) => p.path));

  // "Current project" = the one you last worked in (opened a file/diff in, or clicked in the sidebar/top bar).
  // New terminals open there.
  const [currentProject, setCurrentProject] = useState(() => loadLocal('pet.currentProject', null));
  useEffect(() => saveLocal('pet.currentProject', currentProject), [currentProject]);
  const activeFile = isDiffKey(activePath) ? diffTarget(activePath) : activePath;
  const projectOf = (p) => (p ? projects.find((pr) => isInside(p, pr.path))?.path : undefined);
  useEffect(() => {
    const p = projectOf(activeFile);
    if (p) setCurrentProject(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, projects]);
  useEffect(() => {
    if (focusProject) setCurrentProject(focusProject.path);
  }, [focusProject]);
  const terminalCwd =
    projects.find((p) => p.path === currentProject)?.path || projectOf(activeFile) || projects[0]?.path || home;

  // ---- sidebar resize ---------------------------------------------------
  const startSidebarDrag = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const move = (ev) => setSidebarWidth(Math.max(160, Math.min(700, startW + ev.clientX - startX)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('dragging-x');
    };
    document.body.classList.add('dragging-x');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <div className="shell">
      <TopBar
        status={status}
        notifications={notifications}
        setNotifications={setNotifications}
        projects={projects}
        onProjectClick={(p) => setFocusProject({ path: p.path, t: Date.now() })}
      />
      <div className="app">
      <div className="body">
        <div className="sidebar" style={{ width: sidebarWidth }}>
          {workspaceLoaded && (
            <Sidebar
              onSelectProject={setCurrentProject}
              onOpenDiff={openDiff}
              gitRefreshToken={gitTick}
              projects={projects}
              onAddProject={addProject}
              onRemoveProject={removeProject}
              onOpenFile={openFile}
              activePath={activePath}
              focusProject={focusProject}
              notify={notify}
            />
          )}
        </div>
        <div className="resizer-x" onMouseDown={startSidebarDrag} />
        <div className="main">
          <EditorArea
            tabs={tabs}
            activePath={activePath}
            reloadToken={reloadToken}
            onActivate={setActivePath}
            onClose={closeTab}
            onDirty={setDirty}
            onSaved={() => setGitTick((n) => n + 1)}
            notify={notify}
          />
          <TerminalPanel open={termOpen} setOpen={setTermOpen} cwd={terminalCwd} />
        </div>
      </div>
      </div>
    </div>
  );
}
