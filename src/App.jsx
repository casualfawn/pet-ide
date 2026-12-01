import { useCallback, useEffect, useRef, useState } from 'react';
import { api, appKey, assignProjectColors, baseName, diffKey, diffTarget, isAppKey, isDiffKey, isInside, loadLocal, projectColor, saveLocal } from './api.js';
import MenuBar from './components/MenuBar.jsx';
import { AboutModal, PromptModal, ShortcutsModal } from './components/Modals.jsx';
import { teams } from './teams/provider.js';
import TopBar from './components/TopBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import EditorArea from './components/EditorArea.jsx';
import TerminalPanel from './components/TerminalPanel.jsx';
import BootScreen from './components/BootScreen.jsx';
import CyberBackground from './components/CyberBackground.jsx';
import QuickOpen from './components/QuickOpen.jsx';
import SearchPanel from './components/SearchPanel.jsx';
import ChipMenu, { ChipRail, MIN_WIDTH as CHIP_MENU_MIN_W, RAIL as CHIP_RAIL } from './components/ChipMenu.jsx';
import { reviewCommand } from './reviewTargets.js';
import { useReviewWatch, verdictLevel } from './reviewWatch.js';
import { getStatus as getLsStatus, loadProject, onStatus as onLsStatus, setActiveProject, unloadProject } from './langservice.js';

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

  // ---- look & feel toggles (View menu) ----------------------------------
  const [bootAnim, setBootAnim] = useState(() => loadLocal('pet.bootAnim', true));
  const [animBg, setAnimBg] = useState(() => loadLocal('pet.animBg', true));
  const [pixelFont, setPixelFont] = useState(() => loadLocal('pet.pixelFont', true));
  const [booting, setBooting] = useState(bootAnim);
  useEffect(() => saveLocal('pet.bootAnim', bootAnim), [bootAnim]);
  useEffect(() => saveLocal('pet.animBg', animBg), [animBg]);
  useEffect(() => saveLocal('pet.pixelFont', pixelFont), [pixelFont]);
  useEffect(() => {
    document.body.classList.toggle('pixel-ui', pixelFont);
  }, [pixelFont]);
  const endBoot = useCallback(() => setBooting(false), []);

  // ---- notifications ----------------------------------------------------
  // action (optional): what clicking the entry in the PET log does, e.g. { type: 'teams', convId }
  const notify = useCallback((level, title, message = '', action = null) => {
    setNotifications((n) => [{ id: ++notifSeq, level, title, message, action, time: Date.now(), read: false }, ...n].slice(0, 100));
  }, []);

  // PET "incoming signal" alerts (orange waves) — cleared when you open the PET log.
  const [petAlerts, setPetAlerts] = useState(0);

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
  // Last project list known to be on disk — we only write when the list really changes, so simply
  // loading the page (possibly in several windows at once) never rewrites workspace.json.
  const savedWorkspace = useRef(null);
  useEffect(() => {
    api
      .getWorkspace()
      .then((ws) => {
        // Normalize older entries saved with forward slashes (e.g. "C:/Users").
        const win = navigator.userAgent.includes('Windows');
        const loaded = (ws.projects || []).map((p) => (win ? { ...p, path: p.path.replace(/\//g, '\\') } : p));
        savedWorkspace.current = JSON.stringify(ws.projects || []);
        setProjects(loaded);
        setWorkspaceLoaded(true);
      })
      .catch((e) => notify('error', 'Could not load workspace', `${e.message}\nNothing will be saved until this is fixed.`));
    api.info().then((i) => setHome(i.home)).catch(() => {});
  }, [notify]);

  useEffect(() => {
    if (!workspaceLoaded) return;
    const json = JSON.stringify(projects);
    if (json === savedWorkspace.current) return;
    api
      .saveWorkspace({ projects })
      .then(() => (savedWorkspace.current = json))
      .catch((e) => notify('error', 'Could not save workspace', e.message));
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

  // Returns the path actually used (an already-open tab wins, compared case-insensitively —
  // Windows paths can arrive as "c:\…" from the code engine and "C:\…" from the tree).
  const openFile = useCallback((path) => {
    const same = tabsRef.current.find((t) => t.path.toLowerCase() === path.toLowerCase());
    const p = same ? same.path : path;
    setTabs((ts) => (ts.some((t) => t.path === p) ? ts : [...ts, { path: p, name: baseName(p), dirty: false }]));
    setActivePath(p);
    return p;
  }, []);

  // Open a file and jump to a position/selection (search results, go to definition, Alt+O name:line).
  const [jump, setJump] = useState(null); // { path, selection, t }
  const openAt = useCallback(
    (path, selection) => {
      const p = openFile(path);
      if (selection) setJump({ path: p, selection, t: Date.now() });
    },
    [openFile],
  );

  // A cross-file edit (rename symbol) changed a file that isn't open: add it as a dirty tab, don't switch.
  const onBackgroundEdit = useCallback((path) => {
    setTabs((ts) => {
      const same = ts.find((t) => t.path.toLowerCase() === path.toLowerCase());
      if (same) return same.dirty ? ts : ts.map((t) => (t === same ? { ...t, dirty: true } : t));
      return [...ts, { path, name: baseName(path), dirty: true }];
    });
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

  // ---- apps (Teams, Outlook, ...) open as tabs ---------------------------
  const APP_NAMES = { teams: 'Teams', outlook: 'Outlook', gmail: 'Gmail', calendar: 'Calendar' };
  const openApp = useCallback((name) => {
    const key = appKey(name);
    setTabs((ts) => (ts.some((t) => t.path === key) ? ts : [...ts, { path: key, name: APP_NAMES[name] || name, dirty: false, app: name }]));
    setActivePath(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Teams unread count (sidebar badge) + PET pings for messages you're not looking at.
  const [teamsUnread, setTeamsUnread] = useState(() => teams.unreadTotal());
  // Only @mentions, VIP people and watched conversations alert the PET; everything else is just unread badges.
  useEffect(
    () =>
      teams.subscribe((evt) => {
        setTeamsUnread(teams.unreadTotal());
        if (evt.type !== 'incoming' || evt.seen || !evt.alert) return;
        const where = evt.kind === 'channel' ? `#${evt.title}` : evt.title;
        const title =
          evt.alert === 'mention' ? `@ Mentioned in ${where}` : evt.alert === 'vip' ? `★ ${evt.from}` : `📡 ${where}`;
        notify('alert', title, `${evt.from}: ${evt.text}`, { type: 'teams', convId: evt.convId });
        setPetAlerts((n) => n + 1);
      }),
    [notify],
  );

  const openNotification = useCallback(
    (n) => {
      if (n.action?.type === 'teams') {
        openApp('teams');
        teams.requestOpen(n.action.convId);
      } else if (n.action?.type === 'file') {
        openFile(n.action.path);
      }
    },
    [openApp, openFile],
  );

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

  // ---- Alt shortcuts (ignored while typing in the terminal; shells use Alt keys) ----
  //   Alt+A / Alt+D   previous / next tab (wraps)
  //   Alt+W           close current tab
  //   Alt+1 / 2 / 3   Outlook / Calendar / Teams
  //   Alt+Q / Alt+E   emphasize previous / next workspace project (expand it, collapse the last)
  //   Alt+O           open file (quick open)        Alt+F   search in files
  //   Alt+R           chip select (Claude skills)
  const shortcutRef = useRef({});
  useEffect(() => {
    const onKey = (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // Works everywhere, including the terminal (captured first, so the shell doesn't also get the key).
      const action = shortcutRef.current[e.code];
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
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
  // Most specific project containing the path (projects can be nested, e.g. C:\Users and C:\Users\me\repo).
  const projectOf = (p) =>
    p
      ? projects
          .filter((pr) => isInside(p, pr.path))
          .sort((a, b) => b.path.length - a.path.length)[0]?.path
      : undefined;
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

  // ---- code intelligence (TS/JS engine fed with each code project + its tsconfig/jsconfig) ----
  const [lsStatus, setLsStatus] = useState(getLsStatus);
  useEffect(() => onLsStatus(setLsStatus), []);
  const loadedRoots = useRef(new Set());
  useEffect(() => {
    if (!workspaceLoaded) return;
    const now = new Set(projects.map((p) => p.path));
    for (const r of loadedRoots.current) if (!now.has(r)) unloadProject(r);
    for (const r of now) loadProject(r, { notify });
    loadedRoots.current = now;
  }, [projects, workspaceLoaded, notify]);
  useEffect(() => setActiveProject(terminalCwd), [terminalCwd]);

  const [lintEnabled, setLintEnabled] = useState(() => loadLocal('pet.eslint', true));
  useEffect(() => saveLocal('pet.eslint', lintEnabled), [lintEnabled]);
  const projectOfRef = useRef(projectOf);
  projectOfRef.current = projectOf;
  const lintRoot = useCallback((p) => projectOfRef.current(p), []);

  // ---- Alt+O quick open, Alt+F search (not while typing in the terminal) ----
  const [quickOpen, setQuickOpen] = useState(false);
  const [sidebarView, setSidebarView] = useState('explorer'); // 'explorer' | 'search'
  const [searchSeed, setSearchSeed] = useState(null); // { text, t } — focuses/prefills the search box
  const openSearch = () => {
    setSidebarHidden(false);
    setSidebarView('search');
    setSearchSeed({ text: commandsRef.current.getSelectionText?.() || '', t: Date.now() });
  };
  const closeSearch = () => {
    setSidebarView('explorer');
    commandsRef.current.focusEditor?.();
  };
  // (bound as Alt+O / Alt+F in the Alt shortcut map below)

  const switchTab = (dir) => {
    const ts = tabsRef.current;
    if (ts.length < 2) return;
    const i = ts.findIndex((t) => t.path === activePath);
    setActivePath(ts[(i + dir + ts.length) % ts.length].path);
  };
  const emphasizeProject = (dir) => {
    if (!projects.length) return;
    let i = projects.findIndex((p) => p.path === currentProject);
    i = i < 0 ? (dir > 0 ? 0 : projects.length - 1) : (i + dir + projects.length) % projects.length;
    setFocusProject({ path: projects[i].path, t: Date.now(), exclusive: true });
  };
  shortcutRef.current = {
    KeyA: () => switchTab(-1),
    KeyD: () => switchTab(1),
    KeyW: () => activePath && closeTab(activePath),
    Digit1: () => openApp('outlook'),
    Digit2: () => openApp('calendar'),
    Digit3: () => openApp('teams'),
    KeyQ: () => emphasizeProject(-1),
    KeyE: () => emphasizeProject(1),
    KeyO: () => projects.length && setQuickOpen(true),
    KeyF: () => projects.length && openSearch(),
  };

  // ---- menu bar ---------------------------------------------------------
  const commandsRef = useRef({}); // filled by EditorArea: save, saveAll, editorAction, zoom, focus...
  const [sidebarHidden, setSidebarHidden] = useState(() => loadLocal('pet.sidebarHidden', false));
  useEffect(() => saveLocal('pet.sidebarHidden', sidebarHidden), [sidebarHidden]);
  const [modal, setModal] = useState(null); // 'newFile' | 'newFolder' | 'shortcuts' | 'about'
  const [reveal, setReveal] = useState(null); // { path, t } — expand the tree down to a new file

  // ---- chip menu (opened from the custom gauge) ---------------------------
  // It covers the sidebar, exactly as wide as it. Opening it shows the sidebar if hidden and widens it to
  // at least CHIP_MENU_MIN_W; closing puts both back (unless the sidebar was resized meanwhile).
  // CHIP_MENU_AT: 'editor' = it slides in over the editor's left edge (sidebar stays as it is, visible);
  // 'sidebar' = it covers the sidebar exactly (widening / showing the sidebar as needed).
  const CHIP_MENU_AT = 'sidebar';
  const [chipOpen, setChipOpen] = useState(false);
  const [gaugeRecharge, setGaugeRecharge] = useState(0);
  const chipRestore = useRef(null); // { width, hidden, setWidth } to put back on close
  const openChips = useCallback(() => {
    if (chipOpen) return;
    if (CHIP_MENU_AT === 'editor') return setChipOpen(true);
    const w = Math.max(sidebarWidth, CHIP_MENU_MIN_W + CHIP_RAIL.w - CHIP_RAIL.tuck); // rail + menu at >= 2x
    chipRestore.current = { width: sidebarWidth, hidden: sidebarHidden, setWidth: w };
    if (w !== sidebarWidth) setSidebarWidth(w);
    if (sidebarHidden) setSidebarHidden(false);
    setChipOpen(true);
  }, [chipOpen, sidebarWidth, sidebarHidden]);
  const closeChips = useCallback(() => {
    setChipOpen(false);
    const r = chipRestore.current;
    chipRestore.current = null;
    if (!r) return;
    setSidebarWidth((cur) => (cur === r.setWidth ? r.width : cur)); // keep a width the user dragged to
    if (r.hidden) setSidebarHidden(true);
  }, []);
  const toggleChips = useCallback(() => (chipOpen ? closeChips() : openChips()), [chipOpen, closeChips, openChips]);
  shortcutRef.current.KeyR = toggleChips; // Alt+R (with the other Alt shortcuts above)
  // OK in the chip menu: run the chosen Claude skill on each chosen repo, each in its own terminal tab
  // (an interactive `claude "/<skill>"` session in that repo, so you can watch and answer it).
  const [termRun, setTermRun] = useState(null);
  // A finished /review-mega report: PET alert with the verdict; clicking it opens the report.
  const watchReviews = useReviewWatch((run, rep) => {
    notify(verdictLevel(rep.verdict), `${run.label} done`, rep.verdict || 'Report written', { type: 'file', path: rep.path });
    setPetAlerts((n) => n + 1);
  });
  const runChips = useCallback(
    (jobs) => {
      setTermRun({
        t: Date.now(),
        jobs: jobs.map((j) => ({ cwd: j.target.cwd, command: reviewCommand(j.skill, j.target.args), label: `${j.skillName}: ${j.target.name}` })),
      });
      for (const j of jobs) notify('info', `${j.skillName} started`, `/${j.skill} ${j.target.args} on ${j.target.name}`);
      watchReviews(jobs.map((j) => ({ label: `${j.skillName}: ${j.target.name}`, keys: j.target.reportKeys })));
      setGaugeRecharge((r) => r + 1);
    },
    [notify, watchReviews],
  );
  // BeginDev in the chip menu (tickets picked, repo + base branch typed to Lan): the bottom panel starts /megadev
  // for each ticket. Without repo/base it shows its own "start dev work" prompt instead.
  const [devStart, setDevStart] = useState(null); // { issues, repo?, base?, t }
  const beginDev = useCallback((req) => {
    setDevStart({ ...req, t: Date.now() });
    setGaugeRecharge((r) => r + 1);
  }, []);

  // Ctrl+B toggles the sidebar (not while typing in the terminal).
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyB') return;
      if (e.target instanceof Element && e.target.closest('.terminal-panel')) return;
      e.preventDefault();
      setSidebarHidden((h) => !h);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Branch + change count for the current project (right side of the menu bar).
  const currentProj = projects.find((p) => p.path === terminalCwd) || null;
  const [projGit, setProjGit] = useState(null);
  useEffect(() => {
    if (!currentProj) return setProjGit(null);
    let alive = true;
    const fetchIt = () =>
      api
        .gitStatus(currentProj.path)
        .then((r) => alive && setProjGit(r))
        .catch(() => alive && setProjGit(null));
    fetchIt();
    const t = setInterval(fetchIt, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [currentProj?.path, gitTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // New file/folder relative to the current project.
  const createEntry = async (rel, type) => {
    const base = currentProj?.path || projects[0]?.path;
    if (!base) throw new Error('Add a project folder first.');
    const sep = base.includes('\\') ? '\\' : '/';
    const clean = rel.replace(/[\\/]+/g, sep).replace(/^[\\/]+/, '');
    const r = await api.create(base + sep + clean, type);
    setReveal({ path: r.path, t: Date.now() });
    if (type === 'file') openFile(r.path);
  };

  const addProjectViaPicker = async () => {
    try {
      const { path } = await api.pickFolder();
      if (path) await addProject(path);
    } catch (e) {
      notify('error', 'Could not add folder', e.message);
    }
  };

  const closeAllTabs = () => {
    const dirty = tabsRef.current.filter((t) => t.dirty);
    if (dirty.length && !window.confirm(`${dirty.length} file(s) have unsaved changes. Close all anyway?`)) return;
    setTabs([]);
    setActivePath(null);
  };

  const canEdit = !!activePath && !isDiffKey(activePath) && !isAppKey(activePath);
  const cmd = (name, ...args) => () => commandsRef.current[name]?.(...args);
  const edit = (id) => cmd('editorAction', id);
  // Built when a menu opens, so checkmarks/labels that come from the editor are current.
  const menus = () => [
    {
      label: 'File',
      items: [
        { label: 'New File…', action: () => setModal('newFile'), disabled: !projects.length },
        { label: 'New Folder…', action: () => setModal('newFolder'), disabled: !projects.length },
        { label: 'Add Project Folder…', action: addProjectViaPicker },
        { separator: true },
        { label: 'Open File…', shortcut: 'Alt+O', action: () => setQuickOpen(true), disabled: !projects.length },
        { separator: true },
        { label: 'Save', shortcut: 'Ctrl+S', action: cmd('save'), disabled: !canEdit },
        { label: 'Save All', shortcut: 'Ctrl+Shift+S', action: cmd('saveAll'), disabled: !tabs.some((t) => t.dirty) },
        { separator: true },
        { label: 'Close Tab', shortcut: 'Alt+W', action: () => activePath && closeTab(activePath), disabled: !activePath },
        { label: 'Close All Tabs', action: closeAllTabs, disabled: !tabs.length },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', action: edit('undo'), disabled: !canEdit },
        { label: 'Redo', shortcut: 'Ctrl+Y', action: edit('redo'), disabled: !canEdit },
        { separator: true },
        { label: 'Find', shortcut: 'Ctrl+F', action: edit('actions.find'), disabled: !canEdit },
        { label: 'Replace', shortcut: 'Ctrl+H', action: edit('editor.action.startFindReplaceAction'), disabled: !canEdit },
        { label: 'Find in Files', shortcut: 'Alt+F', action: openSearch, disabled: !projects.length },
        { separator: true },
        { label: 'Rename Symbol', shortcut: 'F2', action: edit('editor.action.rename'), disabled: !canEdit },
        { label: 'Toggle Comment', shortcut: 'Ctrl+/', action: edit('editor.action.commentLine'), disabled: !canEdit },
        { label: 'Format Document', shortcut: 'Shift+Alt+F', action: edit('editor.action.formatDocument'), disabled: !canEdit },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Show Terminal', shortcut: 'Alt+T', action: () => setTermOpen(true) },
        { label: 'Sidebar', shortcut: 'Ctrl+B', checked: !sidebarHidden, action: () => setSidebarHidden((h) => !h) },
        { label: 'Focus Mode', checked: !!commandsRef.current.focusMode, action: cmd('toggleFocus') },
        { label: 'ESLint', checked: lintEnabled, action: () => setLintEnabled((v) => !v) },
        { separator: true },
        { label: 'Animated Background', checked: animBg, action: () => setAnimBg((v) => !v) },
        { label: 'Pixel Font (menu & sidebar)', checked: pixelFont, action: () => setPixelFont((v) => !v) },
        { label: 'Jack-In Boot Screen', checked: bootAnim, action: () => setBootAnim((v) => !v) },
        { separator: true },
        { label: 'Zoom In', action: cmd('zoom', 1) },
        { label: 'Zoom Out', action: cmd('zoom', -1) },
        { label: `Reset Zoom (${commandsRef.current.fontSize ?? 11}px)`, action: cmd('zoomReset') },
        { separator: true },
        { label: 'Command Palette', shortcut: 'F1', action: edit('editor.action.quickCommand'), disabled: !canEdit },
      ],
    },
    {
      label: 'Go',
      items: [
        { label: 'Go to File…', shortcut: 'Alt+O', action: () => setQuickOpen(true), disabled: !projects.length },
        { label: 'Chip Select…', shortcut: 'Alt+R', action: toggleChips },
        { label: 'Go to Definition', shortcut: 'F12', action: edit('editor.action.revealDefinition'), disabled: !canEdit },
        { label: 'Peek Definition', shortcut: 'Alt+F12', action: edit('editor.action.peekDefinition'), disabled: !canEdit },
        { label: 'Find All References', shortcut: 'Shift+F12', action: edit('editor.action.referenceSearch.trigger'), disabled: !canEdit },
        { label: 'Next Problem', shortcut: 'F8', action: edit('editor.action.marker.nextInFiles'), disabled: !canEdit },
        { separator: true },
        { label: 'Next Tab', shortcut: 'Alt+D', action: () => switchTab(1), disabled: tabs.length < 2 },
        { label: 'Previous Tab', shortcut: 'Alt+A', action: () => switchTab(-1), disabled: tabs.length < 2 },
        { separator: true },
        { label: 'Next Project', shortcut: 'Alt+E', action: () => emphasizeProject(1), disabled: !projects.length },
        { label: 'Previous Project', shortcut: 'Alt+Q', action: () => emphasizeProject(-1), disabled: !projects.length },
        { separator: true },
        { label: 'Go to Line…', shortcut: 'Ctrl+G', action: edit('editor.action.gotoLine'), disabled: !canEdit },
      ],
    },
    {
      label: 'Git',
      items: [{ label: 'Refresh Changes', action: () => setGitTick((n) => n + 1) }],
    },
    {
      label: 'Apps',
      items: [
        { label: 'Outlook', shortcut: 'Alt+1', action: () => openApp('outlook') },
        { label: 'Calendar', shortcut: 'Alt+2', action: () => openApp('calendar') },
        { label: 'Teams', shortcut: 'Alt+3', action: () => openApp('teams') },
        { label: 'Gmail', action: () => openApp('gmail') },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', action: () => setModal('shortcuts') },
        { label: 'Replay Jack-In', action: () => setBooting(true) },
        {
          // Fake incoming alert: starts the PET's signal animation until the PET is clicked.
          label: 'Test PET Signal',
          action: () => {
            notify('alert', 'Test signal', 'Click the PET to acknowledge.');
            setPetAlerts((n) => n + 1);
          },
        },
        { label: 'About PET IDE', action: () => setModal('about') },
      ],
    },
  ];

  const changeCount = projGit?.isRepo ? projGit.files.length : 0;
  // Code-intelligence state for the current project: "TS…" while loading, "TS" once ready.
  const ls = currentProj && lsStatus.loaded[currentProj.path];
  const lsLoading = currentProj && lsStatus.loading.includes(currentProj.path);
  const menuRight = currentProj && (
    <span className="mb-status" style={{ '--repo-color': projectColor(currentProj.path) }} title={currentProj.path}>
      <span className="repo-dot" />
      <span className="mb-proj">{currentProj.name}</span>
      {projGit?.branch && <span className="mb-branch">⎇ {projGit.branch}</span>}
      {projGit?.isRepo && (
        <span className={`mb-changes ${changeCount ? 'dirty' : ''}`}>{changeCount ? `● ${changeCount} changed` : '✓ clean'}</span>
      )}
      {(lsLoading || ls?.isCode) && (
        <span
          className={`mb-ts ${lsLoading ? 'loading' : ''}`}
          title={
            lsLoading
              ? 'Loading code intelligence…'
              : `Code intelligence: ${ls.config}\n${ls.sources} source files · ${ls.typeFiles} type definition files${lintEnabled ? '\nESLint on' : ''}`
          }
        >
          {lsLoading ? 'TS…' : 'TS'}
        </span>
      )}
    </span>
  );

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
    <>
    {animBg && <CyberBackground />}
    {booting && <BootScreen onDone={endBoot} />}
    <div className="shell">
      <TopBar
        status={status}
        notifications={notifications}
        setNotifications={setNotifications}
        projects={projects}
        onProjectClick={(p) => setFocusProject({ path: p.path, t: Date.now() })}
        petAlerts={petAlerts}
        onAckAlerts={() => setPetAlerts(0)}
        onNotificationClick={openNotification}
        onOpenChips={toggleChips}
        recharge={gaugeRecharge}
      />
      <MenuBar menus={menus} right={menuRight} />
      <div className="app">
      <div className="body">
        {chipOpen && <div className="chip-dim" />}
        <div className={`sidebar ${chipOpen && CHIP_MENU_AT === 'sidebar' ? 'chips-open' : ''}`} style={{ width: sidebarWidth, display: sidebarHidden ? 'none' : undefined }}>
          {/* Chip rail: slides in with the chip menu (it's the menu's holder); click it to put the menu away. */}
          {chipOpen && CHIP_MENU_AT === 'sidebar' && <ChipRail open onToggle={toggleChips} />}
          {sidebarView === 'search' && (
            <SearchPanel projects={projects} currentProject={currentProject} seed={searchSeed} onOpenAt={openAt} onClose={closeSearch} />
          )}
          {/* Explorer stays mounted (keeps expanded folders) while the search view is up. */}
          {workspaceLoaded && (
            <div className="sidebar-view" style={{ display: sidebarView === 'search' ? 'none' : undefined }}>
            <Sidebar
              reveal={reveal}
              onOpenApp={openApp}
              activeApp={activePath}
              teamsUnread={teamsUnread}
              onSelectProject={setCurrentProject}
              currentProject={currentProject}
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
            </div>
          )}
          {CHIP_MENU_AT === 'sidebar' && (
            <ChipMenu
              open={chipOpen}
              width={sidebarWidth - CHIP_RAIL.w + CHIP_RAIL.tuck}
              left={CHIP_RAIL.w - CHIP_RAIL.tuck}
              top={CHIP_RAIL.top}
              projects={projects}
              onClose={closeChips}
              onRun={runChips}
              onBeginDev={beginDev}
            />
          )}
        </div>
        {!sidebarHidden && <div className="resizer-x" onMouseDown={startSidebarDrag} />}
        <div className={`main ${chipOpen && CHIP_MENU_AT === 'editor' ? 'chips-open' : ''}`}>
          {CHIP_MENU_AT === 'editor' && <ChipMenu open={chipOpen} width={CHIP_MENU_MIN_W} projects={projects} onClose={closeChips} onRun={runChips} onBeginDev={beginDev} />}
          <EditorArea
            tabs={tabs}
            activePath={activePath}
            reloadToken={reloadToken}
            onActivate={setActivePath}
            onClose={closeTab}
            onDirty={setDirty}
            onSaved={() => setGitTick((n) => n + 1)}
            notify={notify}
            commandsRef={commandsRef}
            reveal={jump}
            onOpenAt={openAt}
            onBackgroundEdit={onBackgroundEdit}
            lintRoot={lintRoot}
            lintEnabled={lintEnabled}
          />
          <TerminalPanel open={termOpen} setOpen={setTermOpen} cwd={terminalCwd} run={termRun} devStart={devStart} projects={projects} notify={notify} />
        </div>
      </div>
      </div>

      {(modal === 'newFile' || modal === 'newFolder') && (
        <PromptModal
          title={modal === 'newFile' ? 'NEW FILE' : 'NEW FOLDER'}
          label={`In ${currentProj?.name || projects[0]?.name || 'project'}:`}
          placeholder={modal === 'newFile' ? 'src/utils/helpers.js' : 'src/components/widgets'}
          hint="Path relative to the project root; missing folders are created."
          onSubmit={(rel) => createEntry(rel, modal === 'newFile' ? 'file' : 'dir')}
          onClose={() => setModal(null)}
        />
      )}
      {quickOpen && (
        <QuickOpen projects={projects} currentProject={currentProject} tabs={tabs} onOpen={openAt} onClose={() => setQuickOpen(false)} />
      )}
      {modal === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}
      {modal === 'about' && <AboutModal onClose={() => setModal(null)} />}
    </div>
    </>
  );
}
