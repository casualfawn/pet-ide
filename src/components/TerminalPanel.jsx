import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { api, baseName, isInside, loadLocal, projectColor, saveLocal } from '../api.js';
import { isActive, isBranchName, useJiraBoard } from '../jira.js';
import JiraBoard from './JiraBoard.jsx';
import NaviSprite from './NaviSprite.jsx';

const THEME = {
  background: 'rgba(0, 0, 0, 0)', // panel's --term-bg shows through
  // Invisible scrollbar (wheel/keyboard scrolling still works).
  scrollbarSliderBackground: 'rgba(0, 0, 0, 0)',
  scrollbarSliderHoverBackground: 'rgba(0, 0, 0, 0)',
  scrollbarSliderActiveBackground: 'rgba(0, 0, 0, 0)',
  foreground: '#d6ecff',
  cursor: '#7fd8ff',
  selectionBackground: '#1f4b7a',
  black: '#0a1424',
  blue: '#3d9bff',
  cyan: '#4fe3ff',
  green: '#47e07a',
  yellow: '#ffd84a',
  red: '#ff5a5a',
  magenta: '#d27bff',
  white: '#d6ecff',
  brightBlack: '#4c6a8c',
};

function TerminalView({ cwd, visible, onTitle, initialInput }) {
  const elRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);

  useEffect(() => {
    const el = elRef.current;
    const term = new Terminal({
      fontFamily: "'Cascadia Mono', Consolas, 'Courier New', monospace",
      fontSize: 13,
      cursorBlink: true,
      scrollback: 10000,
      allowTransparency: true,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;
    try {
      fit.fit();
    } catch { /* not visible yet */ }

    // Ctrl+C copies when text is selected (else SIGINT); Ctrl+V pastes via the browser.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey) return true;
      const k = e.key.toLowerCase();
      if (k === 'c' && (e.shiftKey || term.hasSelection())) {
        navigator.clipboard?.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      if (k === 'v') return false;
      if (k === '`') return false; // let the panel toggle shortcuts through
      return true;
    });

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const qs = new URLSearchParams({ cwd: cwd || '', cols: term.cols, rows: term.rows });
    const ws = new WebSocket(`${proto}://${location.host}/pty?${qs}`);
    // initialInput: typed once the shell has printed something (its prompt), then Enter.
    let pending = initialInput;
    let typeTimer = null;
    ws.onmessage = (e) => {
      term.write(e.data);
      if (pending && !typeTimer) {
        typeTimer = setTimeout(() => {
          send({ type: 'input', data: `${pending}\r` });
          pending = null;
        }, 400);
      }
    };
    ws.onclose = () => term.write('\r\n\x1b[90m[session ended]\x1b[0m\r\n');
    const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
    const d1 = term.onData((data) => send({ type: 'input', data }));
    const d2 = term.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
    const d3 = term.onTitleChange((t) => onTitle?.(t));
    ws.onopen = () => send({ type: 'resize', cols: term.cols, rows: term.rows });

    const ro = new ResizeObserver(() => {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        try {
          fit.fit();
        } catch { /* ignore */ }
      }
    });
    ro.observe(el);

    return () => {
      clearTimeout(typeTimer);
      ro.disconnect();
      d1.dispose();
      d2.dispose();
      d3.dispose();
      ws.onclose = null;
      ws.close();
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!visible) return;
    requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch { /* ignore */ }
      termRef.current?.focus();
    });
  }, [visible]);

  return <div ref={elRef} className="xterm-host" style={{ display: visible ? 'block' : 'none' }} />;
}

let termSeq = 0;

// ---- work items: terminals that belong to a Jira ticket ------------------------------------------------------
// Clicking a ticket (JIRA board or the bar) "jacks in": its own group of terminals, shown on their own (scope).
// The first time it starts `claude --session-id <uuid> "/megadev KEY"` in the ticket's repo; the group's tabs are
// saved (pet.workItems) so after a reload they come back: shells in the same folder, Claude tabs resumed with
// `claude --resume <uuid>`.
const ITEMS_KEY = 'pet.workItems'; // { [KEY]: { repo, summary, tabs: [{ tid, cwd, label, kind: 'claude'|'shell', sessionId? }] } }
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
const newId = () => crypto.randomUUID();
// Where megadev puts the ticket's worktree: <repo parent>/<repo name>-worktrees/<KEY> (see skills/megadev/SKILL.md).
const worktreeFor = (repo, key) => {
  const r = repo.replace(/[\\/]+$/, '');
  const sep = r.includes('\\') ? '\\' : '/';
  const i = Math.max(r.lastIndexOf('\\'), r.lastIndexOf('/'));
  return `${r.slice(0, i)}${sep}${r.slice(i + 1)}-worktrees${sep}${key}`;
};

// "Start dev work" prompt, inside the panel: pick the repo (skipped with one project), then the base branch the
// ticket's worktree branches off (default main). Start runs megadev with --base, so the skill doesn't ask again.

function DevSetup({ setup, setSetup, projects, onStart }) {
  const { issues, repo, base } = setup;
  const keys = issues.map((i) => i.key).join(', ');
  const ok = isBranchName(base);
  const start = () => ok && onStart(issues, repo, base.trim());
  // Any click outside the prompt (the terminal, the tabs, elsewhere in the app) puts it away.
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setSetup(null);
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [setSetup]);
  return (
    <div ref={ref} className="repo-picker" role="dialog" aria-label={`Start dev work on ${keys}`}>
      <div className="repo-picker-title">
        Start dev work on <b>{keys}</b>
        {issues.map((i) => (
          <span key={i.key} className="setup-sum">
            {issues.length > 1 && `${i.key}: `}
            {i.summary}
          </span>
        ))}
      </div>
      {!repo ? (
        <>
          <div className="setup-label">Which repo should megadev work in?</div>
          {projects.map((p) => (
            <button key={p.path} className="repo-pick" style={{ '--repo-color': projectColor(p.path) }} onClick={() => setSetup({ ...setup, repo: p.path })}>
              <span className="repo-dot" /> {p.name || baseName(p.path)} <span className="repo-pick-path">{p.path}</span>
            </button>
          ))}
          <button className="repo-pick cancel" onClick={() => setSetup(null)}>
            Cancel
          </button>
        </>
      ) : (
        <form
          className="setup-form"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div className="setup-repo" style={{ '--repo-color': projectColor(repo) }}>
            <span className="repo-dot" /> {baseName(repo)} <span className="repo-pick-path">{repo}</span>
          </div>
          <label className="setup-label" htmlFor="setup-base">
            Base branch for the <b>{keys}</b> worktree{issues.length > 1 ? 's' : ''}
          </label>
          <input
            id="setup-base"
            className={`setup-input ${ok ? '' : 'bad'}`}
            value={base}
            autoFocus
            spellCheck={false}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setSetup({ ...setup, base: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && setSetup(null)}
          />
          <div className="setup-actions">
            {projects.length > 1 && (
              <button type="button" className="repo-pick cancel" onClick={() => setSetup({ ...setup, repo: null })}>
                ← Repo
              </button>
            )}
            <button type="button" className="repo-pick cancel" onClick={() => setSetup(null)}>
              Cancel
            </button>
            <button type="submit" className="setup-go" disabled={!ok}>
              Jack in: start megadev
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function TerminalPanel({ open, setOpen, cwd, run, devStart, projects = [], notify }) {
  const [terms, setTerms] = useState([]); // { id, cwd, label, initialInput?, item?, tid?, kind?, sessionId? }
  const [active, setActive] = useState(null);
  const [height, setHeight] = useState(() => loadLocal('pet.termHeight', 320));
  const [view, setView] = useState(() => loadLocal('pet.bottomView', 'terminal')); // 'terminal' | 'jira'
  const [scope, setScope] = useState(null); // ticket key whose terminals are shown, or null = all
  const [mine, setMine] = useState(() => loadLocal('pet.jiraMine', false));
  // Starting dev work on a ticket: { issue, repo (null = pick one), base } while the "repo / base branch" prompt is up.
  const [setup, setSetup] = useState(null);
  const panelRef = useRef(null);
  const [fire, setFire] = useState(0);
  const jira = useJiraBoard({ notify });
  const items = useRef(loadLocal(ITEMS_KEY, {}));

  useEffect(() => saveLocal('pet.termHeight', height), [height]);
  // The start-dev prompt doesn't outlive the panel (closed with Alt+T, a click outside, ...) or the terminal view.
  useEffect(() => {
    if (!open || view !== 'terminal') setSetup(null);
  }, [open, view]);
  useEffect(() => saveLocal('pet.bottomView', view), [view]);
  useEffect(() => saveLocal('pet.jiraMine', mine), [mine]);

  const saveItems = () => saveLocal(ITEMS_KEY, items.current);
  const remember = (key, repo, summary, tabs) => {
    const it = (items.current[key] ||= { repo, summary, tabs: [] });
    it.repo = repo || it.repo;
    it.summary = summary || it.summary;
    it.tabs.push(...tabs.map(({ tid, cwd: c, label, kind, sessionId }) => ({ tid, cwd: c, label, kind, sessionId })));
    saveItems();
  };
  const forget = (t) => {
    const it = t.item && items.current[t.item];
    if (!it) return;
    it.tabs = it.tabs.filter((s) => s.tid !== t.tid);
    saveItems();
  };

  // Live terminals per ticket (for the board's ▶ badges and the bar).
  const sessions = {};
  for (const t of terms) if (t.item) sessions[t.item] = (sessions[t.item] || 0) + 1;
  const shownTerms = scope ? terms.filter((t) => t.item === scope) : terms;

  const addTerms = (list, { focus = list[0]?.id } = {}) => {
    setTerms((t) => [...t, ...list]);
    if (focus != null) setActive(focus);
  };

  const addTerm = async () => {
    const id = ++termSeq;
    if (scope && items.current[scope]?.repo) {
      // In a ticket's scope: a shell in its worktree (once megadev has made it), else in its repo.
      const it = items.current[scope];
      const wt = worktreeFor(it.repo, scope);
      const where = await api.list(wt).then(() => wt, () => it.repo);
      const t = { id, cwd: where, label: `${scope} ${baseName(where) === scope ? 'worktree' : 'shell'}`, item: scope, tid: newId(), kind: 'shell' };
      remember(scope, it.repo, null, [t]);
      addTerms([t]);
    } else {
      addTerms([{ id, cwd, label: cwd ? baseName(cwd) : 'shell' }]);
    }
    setView('terminal');
    setOpen(true);
  };

  const closeTerm = (id) => {
    const t = terms.find((x) => x.id === id);
    forget(t);
    const visible = shownTerms;
    const idx = visible.findIndex((x) => x.id === id);
    const next = terms.filter((x) => x.id !== id);
    const nextVisible = visible.filter((x) => x.id !== id);
    setTerms(next);
    // A ticket's scope stays up even with no terminals left (+ opens a shell in its worktree).
    if (active === id) setActive((nextVisible.length ? nextVisible[Math.max(0, idx - 1)] : next[next.length - 1])?.id ?? null);
    if (next.length === 0 && view === 'terminal') setOpen(false);
  };

  // run = { jobs: [{ cwd, command, label }], t }: open a new session per job in its cwd and type the
  // command once the shell is up (used by the chip menu to start Claude skills). Skips the "land in the
  // current project" logic below for that opening.
  const skipLanding = useRef(false);
  useEffect(() => {
    if (!run?.jobs?.length) return;
    const added = run.jobs.map((j) => ({ id: ++termSeq, cwd: j.cwd, label: j.label || baseName(j.cwd), initialInput: j.command }));
    addTerms(added);
    setScope(null);
    setView('terminal');
    skipLanding.current = !open;
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // Kick off dev work: the ONLY time a ticket's terminal is created for you. It runs megadev in the repo with the
  // chosen base branch; the ticket is then "started" (items[KEY].started) and never kicked off again from here.
  const startMegadev = (issues, repo, base) => {
    const added = issues.map((issue) => {
      const sessionId = newId();
      const t = {
        id: ++termSeq, cwd: repo, label: `${issue.key} megadev`, item: issue.key, tid: newId(), kind: 'claude', sessionId,
        initialInput: `claude --session-id ${sessionId} ${psQuote(`/megadev ${issue.key} --base ${base}`)}`,
      };
      remember(issue.key, repo, issue.summary, [t]);
      items.current[issue.key].started = true;
      items.current[issue.key].base = base;
      return t;
    });
    saveItems();
    addTerms(added);
    setScope(issues.length === 1 ? issues[0].key : null); // several tickets: show all their tabs
    setSetup(null);
  };

  // From the chip menu (BeginDev + ticket chips): the same prompt, for one or more tickets.
  useEffect(() => {
    if (!devStart?.issues?.length) return;
    const fresh = devStart.issues.filter((i) => !items.current[i.key]?.started);
    if (!fresh.length) return;
    if (!projects.length) {
      notify?.('warning', 'Can\'t start dev work', 'Add a project folder to the workspace first: megadev runs in a repo.');
      return;
    }
    setView('terminal');
    skipLanding.current = !open;
    setOpen(true);
    if (devStart.repo && isBranchName(devStart.base || '')) return startMegadev(fresh, devStart.repo, devStart.base.trim()); // answered in the chip menu
    setScope(null);
    setSetup({ issues: fresh, repo: devStart.repo || (projects.length === 1 ? projects[0].path : null), base: devStart.base || 'main' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devStart]);
  // Jack in to a ticket: its live terminals; else the saved ones after a reload (shells reopened, Claude resumed);
  // else, if dev work was started before, its (empty) scope where + opens a shell in the worktree;
  // else the "start dev work" prompt (repo, then base branch).
  const jackIn = (issue) => {
    const key = issue.key;
    setSetup(null);
    setView('terminal');
    skipLanding.current = !open;
    setOpen(true);
    const live = terms.filter((t) => t.item === key);
    if (live.length) {
      setScope(key);
      if (!live.some((t) => t.id === active)) setActive(live[0].id);
      return;
    }
    const saved = items.current[key];
    if (saved?.tabs?.length) {
      setScope(key);
      addTerms(
        saved.tabs.map((s) => ({
          id: ++termSeq, cwd: s.cwd, label: s.label, item: key, tid: s.tid, kind: s.kind, sessionId: s.sessionId,
          initialInput: s.kind === 'claude' && s.sessionId ? `claude --resume ${s.sessionId}` : undefined,
        })),
      );
      return;
    }
    if (saved?.started || saved?.tabs) {
      // Started before (all its terminals were closed since): no automatic terminal again.
      setScope(key);
      return;
    }
    if (!projects.length) {
      notify?.('warning', `Can't start ${key}`, 'Add a project folder to the workspace first: megadev runs in a repo.');
      return;
    }
    setScope(null);
    setSetup({ issues: [issue], repo: projects.length === 1 ? projects[0].path : null, base: 'main' });
  };

  // Landing in the terminal view (opening the panel on it, or switching to it): the current project's
  // directory. Stay on the active session if it's already there, else switch to one that is, else start one.
  // (In a ticket's scope it stays there; ticket terminals don't count as "the project's".)
  const land = () => {
    if (scope && items.current[scope]) return;
    setScope(null);
    const same = (a, b) => !!a && !!b && isInside(a, b) && isInside(b, a);
    const cur = terms.find((t) => t.id === active);
    if (cur && same(cur.cwd, cwd)) return;
    const match = terms.find((t) => !t.item && same(t.cwd, cwd));
    if (match) setActive(match.id);
    else addTerm();
  };
  useEffect(() => {
    if (!open || view !== 'terminal') return;
    if (skipLanding.current) {
      skipLanding.current = false;
      return;
    }
    land();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const showTerminals = () => {
    if (view === 'terminal') return;
    setView('terminal');
    if (!setup) land();
  };

  // Alt+T / Ctrl+` toggle the panel from the keyboard. Opening remembers what had focus
  // (e.g. the editor, with its caret); closing hands focus back so you keep typing where you were.
  const openRef = useRef(open);
  openRef.current = open;
  const returnFocus = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      const ctrlTick = e.ctrlKey && !e.altKey && (e.key === '`' || e.code === 'Backquote');
      const altT = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyT';
      if (!ctrlTick && !altT) return;
      e.preventDefault();
      e.stopPropagation();
      if (!openRef.current) {
        const a = document.activeElement;
        returnFocus.current = a && a !== document.body && !panelRef.current?.contains(a) ? a : null;
        setView('terminal');
        setOpen(true);
      } else {
        setOpen(false);
        const el = returnFocus.current;
        returnFocus.current = null;
        requestAnimationFrame(() => el?.isConnected && el.focus({ preventScroll: true }));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setOpen]);

  // Clicking anywhere outside the expanded panel collapses it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) {
        setOpen(false);
        setSetup(null);
      }
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [open, setOpen]);

  const startDrag = (e) => {
    e.preventDefault();
    const main = panelRef.current.parentElement.getBoundingClientRect();
    const move = (ev) => setHeight(Math.max(120, Math.min(main.height - 40, main.bottom - ev.clientY)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('dragging-y');
    };
    document.body.classList.add('dragging-y');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const openView = (v) => {
    setView(v);
    if (v === 'terminal') setScope(null);
    setOpen(true);
  };
  // The bar's tickets: the active ones (In Progress, In Review, ...), plus any with live terminals.
  const barIssues = jira.issues.filter((i) => (isActive(i) && (!mine || i.assignee?.me)) || sessions[i.key]);
  const scopeIssue = scope && (jira.issues.find((i) => i.key === scope) || { key: scope, summary: items.current[scope]?.summary || '' });

  return (
    <>
      {/* Under the open panel: contents hidden, background kept (the see-through panel relies on it at the bottom). */}
      <div className={`terminal-strip ${open ? 'under' : ''}`}>
        <button className="strip-btn" onClick={() => openView('jira')} title="Jira board">
          <span>JIRA</span>
        </button>
        <button className="strip-btn" onClick={() => openView('terminal')} title="Open terminal (Alt+T)">
          <span className="prompt-glyph">&gt;_</span>
          <span>TERMINAL</span>
        </button>
        <div className="strip-tickets" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
          {barIssues.map((i) => (
            <button
              key={i.key}
              className={`strip-ticket cat-${i.category} ${sessions[i.key] ? 'live' : ''}`}
              onClick={() => jackIn(i)}
              title={`${i.key}: ${i.summary}\n${i.status}${i.assignee ? ` · ${i.assignee.name}` : ''}\n\nClick: jack in to this ticket's terminals`}
            >
              <span className="strip-dot" />
              <span className="strip-key">{i.key}</span>
              <span className="strip-sum">{i.summary}</span>
              {sessions[i.key] > 0 && <span className="strip-live">▶{sessions[i.key]}</span>}
            </button>
          ))}
          {!barIssues.length && jira.data?.configured && <span className="strip-none">no active tickets</span>}
        </div>
        {terms.length > 0 && <span className="strip-count">{terms.length} session{terms.length > 1 ? 's' : ''}</span>}
      </div>

      <div
        ref={panelRef}
        className="terminal-panel"
        style={{ height, display: open ? 'flex' : 'none' }}
        // Enter in a terminal (a command, or a message to Claude) fires the navi's buster.
        onKeyDownCapture={(e) => e.key === 'Enter' && !e.isComposing && e.target.closest('.xterm') && setFire((n) => n + 1)}
      >
        <div className="resizer-y" onMouseDown={startDrag} />
        <div className="terminal-head">
          <div className="view-tabs">
            <button className={`view-tab ${view === 'jira' ? 'active' : ''}`} onClick={() => setView('jira')} title="Jira board">
              JIRA
            </button>
            <button className={`view-tab ${view === 'terminal' ? 'active' : ''}`} onClick={showTerminals} title="Terminals (Alt+T)">
              <span className="prompt-glyph">&gt;_</span> TERMINAL
            </button>
          </div>
          {view === 'terminal' && (
            <>
              {scopeIssue && (
                <span className="scope-pill" title={`Showing ${scope}'s terminals only`}>
                  <span className="strip-key">{scope}</span>
                  <span className="scope-sum">{scopeIssue.summary}</span>
                  <button className="tab-close-sm" onClick={() => setScope(null)} title="Show all terminals">
                    ✕
                  </button>
                </span>
              )}
              <div className="term-tabs" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
                {shownTerms.map((t) => (
                  <div
                    key={t.id}
                    className={`term-tab ${t.id === active ? 'active' : ''}`}
                    onClick={() => setActive(t.id)}
                    title={t.cwd}
                    style={{ '--repo-color': projectColor(items.current[t.item]?.repo || t.cwd) }}
                  >
                    <span className="repo-dot" />
                    {t.item && !scope && <span className="tab-item">{t.item}</span>}
                    <span>
                      {t.id}: {t.item && t.label.startsWith(t.item) ? t.label.slice(t.item.length + 1) : t.label}
                    </span>
                    <button
                      className="tab-close-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTerm(t.id);
                      }}
                      title="Kill terminal"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button className="icon-btn new-term-btn" title={scope ? `New shell for ${scope}` : 'New terminal'} onClick={addTerm}>
                  +
                </button>
              </div>
            </>
          )}
        </div>
        <div className="terminal-body" style={{ display: view === 'terminal' ? undefined : 'none' }}>
          {terms.map((t) => (
            <TerminalView key={t.id} cwd={t.cwd} visible={open && view === 'terminal' && t.id === active} initialInput={t.initialInput} />
          ))}
          {open && view === 'terminal' && <NaviSprite fire={fire} />}
          {scope && !shownTerms.length && !setup && (
            <div className="scope-empty">
              No terminals open for <b>{scope}</b>. <button className="link-btn" onClick={addTerm}>+ Open a shell</button> in its worktree.
            </div>
          )}
          {setup && <DevSetup setup={setup} setSetup={setSetup} projects={projects} onStart={startMegadev} />}
        </div>
        {view === 'jira' && (
          <div className="jira-body">
            <JiraBoard jira={jira} mine={mine} setMine={setMine} sessions={sessions} onJackIn={jackIn} />
          </div>
        )}
      </div>
    </>
  );
}
