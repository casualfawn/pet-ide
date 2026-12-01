import { useEffect, useRef, useState } from 'react';
import { loadReviewTargets, refMatchesTicket } from '../reviewTargets.js';
import { isBranchName, jiraApi } from '../jira.js';
import { baseName, loadLocal, projectColor } from '../api.js';

// Run panel: a drawer that slides out over the sidebar (Alt+R, or the Run button in the header).
// Pick an action (a Claude skill), pick one or more targets, then Run:
//   - Code review (/review-mega): targets = open PRs and local changes in the workspace's repos and worktrees
//     (reviewTargets.js). Run opens one terminal tab per target (onRun).
//   - Start development (/megadev): targets = Jira tickets not started yet (no branch / worktree named after them,
//     not started from the IDE). Next asks for the repo (if there's more than one) and the base branch (onBeginDev).
export const ACTIONS = [
  {
    id: 'review',
    skill: 'review-mega',
    name: 'Code review',
    desc: 'Review a pull request or local changes',
    verb: 'Run review',
  },
  {
    id: 'dev',
    skill: 'megadev',
    name: 'Start development',
    desc: 'Branch, worktree and implementation for a Jira ticket',
    verb: 'Next',
  },
];

function ReviewIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12.3 12.3 17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function DevIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="5" cy="4.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="5" cy="15.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="15" cy="7" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5 6.5v7M15 9c0 3-4 3.5-8.6 5.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
const ICONS = { review: ReviewIcon, dev: DevIcon };

export default function RunPanel({ open, onClose, onRun, onBeginDev, projects = [] }) {
  const [actionId, setActionId] = useState('review');
  const [picked, setPicked] = useState([]); // target / ticket ids, in pick order
  const [ask, setAsk] = useState(null); // Start development, after Next: { issues, repo, base }
  const ref = useRef(null);

  // Review targets, scanned each time the panel opens.
  const [scan, setScan] = useState({ loading: false, targets: [], notes: [], repos: 0 });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setScan((s) => ({ ...s, loading: true }));
    loadReviewTargets(projects)
      .then((r) => live && setScan({ loading: false, ...r }))
      .catch((e) => live && setScan({ loading: false, targets: [], notes: [e.message], repos: 0 }));
    return () => {
      live = false;
    };
  }, [open, projects]);

  // Jira tickets for Start development.
  const [jira, setJira] = useState({ loading: false, issues: [], error: null });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setJira((j) => ({ ...j, loading: true }));
    jiraApi
      .board(loadLocal('pet.jiraBoard', null))
      .then((d) => live && setJira({ loading: false, issues: d.configured ? d.issues : [], error: d.configured ? null : 'Jira is not set up (.env)' }))
      .catch((e) => live && setJira({ loading: false, issues: [], error: e.message }));
    return () => {
      live = false;
    };
  }, [open]);

  const started = open ? loadLocal('pet.workItems', {}) : {};
  const newTickets = jira.issues
    .filter((i) => i.category !== 'done' && !i.subtask && !started[i.key] && !(scan.refs || []).some((r) => refMatchesTicket(r, i.key)))
    // mine first, then not-yet-started statuses (To Do) before in-progress ones; board order otherwise
    .sort((a, b) => (b.assignee?.me ? 1 : 0) - (a.assignee?.me ? 1 : 0) || (a.category === 'new' ? 0 : 1) - (b.category === 'new' ? 0 : 1));

  const action = ACTIONS.find((a) => a.id === actionId);
  const items =
    actionId === 'dev'
      ? newTickets.map((i) => ({
          id: `ticket:${i.key}`, kind: 'ticket', issue: i, name: i.key, title: i.summary,
          meta: `${i.status}${i.assignee ? ` · ${i.assignee.me ? 'you' : i.assignee.name}` : ' · unassigned'}`,
        }))
      : scan.targets.map((t) => ({ ...t, title: t.detail.split('\n')[0], meta: t.detail.split('\n').slice(1).join(' · ') }));
  const byId = (id) => items.find((c) => c.id === id);
  const ready = picked.length > 0;

  // Reset each time it opens.
  useEffect(() => {
    if (!open) return;
    setPicked([]);
    setAsk(null);
  }, [open]);

  const chooseAction = (id) => {
    if (id === actionId) return;
    setActionId(id);
    setPicked([]);
    setAsk(null);
  };
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const run = () => {
    if (!ready) return;
    if (actionId === 'dev') {
      setAsk({ issues: picked.map((id) => byId(id).issue), repo: projects.length === 1 ? projects[0].path : null, base: 'main' });
      return;
    }
    onRun?.(picked.map((id) => ({ skill: action.skill, skillName: action.name, target: byId(id) })));
    onClose();
  };
  const askOk = ask && isBranchName(ask.base);
  const startDev = () => {
    if (!askOk || !ask.repo) return;
    onBeginDev?.({ issues: ask.issues, repo: ask.repo, base: ask.base.trim() });
    onClose();
  };

  // Keyboard: Esc goes back a step / closes; Enter runs (when focus isn't in a text field or on a button).
  const keyRef = useRef(null);
  keyRef.current = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (ask) setAsk(null);
      else onClose();
      return;
    }
    if (e.key === 'Enter' && !ask && !e.ctrlKey && !e.altKey && !(e.target instanceof Element && e.target.closest('input, button, textarea'))) {
      e.preventDefault();
      e.stopPropagation();
      run();
    }
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => keyRef.current?.(e);
    // Clicks on the header's Run button (it toggles the panel) don't count as "outside".
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && !e.target.closest('.run-toggle') && onClose();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  // Empty / loading / error state for the target list.
  const listNote =
    actionId === 'dev'
      ? jira.loading && !jira.issues.length
        ? 'Loading tickets from Jira…'
        : jira.error
          ? { error: `Couldn't reach Jira: ${jira.error}` }
          : !newTickets.length
            ? 'Every open ticket already has a branch. Nothing new to start.'
            : null
      : scan.loading && !scan.targets.length
        ? 'Scanning repositories for pull requests and local changes…'
        : !scan.targets.length
          ? scan.notes.length
            ? { error: `Couldn't scan the repositories: ${scan.notes[0]}` }
            : scan.repos
              ? 'No open pull requests or local changes to review.'
              : 'No git repositories in the workspace yet.'
          : null;
  const pickedNames = picked.map((id) => byId(id)?.name).filter(Boolean);
  const askKeys = ask?.issues.map((i) => i.key).join(', ');

  return (
    <aside className="runp" ref={ref} role="dialog" aria-label="Run">
      <header className="runp-head">
        <div>
          <div className="runp-title">Run</div>
          <div className="runp-sub">Claude Code skills on your repositories</div>
        </div>
        <button className="icon-btn runp-close" onClick={onClose} title="Close (Esc)" aria-label="Close">
          ✕
        </button>
      </header>

      {!ask ? (
        <>
          <div className="runp-section">
            <div className="runp-label">Action</div>
            <div className="runp-actions" role="radiogroup" aria-label="Action">
              {ACTIONS.map((a) => {
                const Icon = ICONS[a.id];
                return (
                  <button
                    key={a.id}
                    role="radio"
                    aria-checked={a.id === actionId}
                    className={`runp-action ${a.id === actionId ? 'on' : ''}`}
                    onClick={() => chooseAction(a.id)}
                    title={`/${a.skill}`}
                  >
                    <span className="runp-action-icon">
                      <Icon />
                    </span>
                    <span className="runp-action-text">
                      <span className="runp-action-name">{a.name}</span>
                      <span className="runp-action-desc">{a.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="runp-section runp-grow">
            <div className="runp-label">
              {actionId === 'dev' ? 'Jira tickets' : 'Targets'}
              {items.length > 0 && <span className="runp-count">{items.length}</span>}
              {(actionId === 'dev' ? jira.loading : scan.loading) && items.length > 0 && <span className="runp-spin" title="Refreshing" />}
            </div>
            <div className="runp-list">
              {listNote ? (
                <div className={`runp-note ${listNote.error ? 'error' : ''}`}>{listNote.error || listNote}</div>
              ) : (
                items.map((it) => {
                  const on = picked.includes(it.id);
                  return (
                    <label key={it.id} className={`runp-item ${on ? 'on' : ''}`} title={it.kind === 'ticket' ? `/megadev ${it.name}` : `${it.detail}\n\n/review-mega ${it.args}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(it.id)} />
                      <span className="runp-check" aria-hidden="true" />
                      <span className="runp-item-text">
                        <span className="runp-item-top">
                          <span className="runp-item-name">{it.name}</span>
                          {it.kind === 'pr' && <span className="runp-tag">PR</span>}
                          {it.kind === 'local' && <span className="runp-tag muted">Local</span>}
                          {it.kind === 'ticket' && it.issue.assignee?.me && <span className="runp-tag muted">Mine</span>}
                        </span>
                        <span className="runp-item-title">{it.title}</span>
                        {it.meta && <span className="runp-item-meta">{it.meta}</span>}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <footer className="runp-foot">
            <div className="runp-summary">
              {ready ? (
                <>
                  <b>{action.name}</b> on {pickedNames.join(', ')}
                </>
              ) : (
                `Select ${actionId === 'dev' ? 'one or more tickets' : 'one or more targets'}`
              )}
            </div>
            <div className="runp-buttons">
              <button className="btn" onClick={onClose}>
                Cancel
              </button>
              <button className="btn primary" disabled={!ready} onClick={run}>
                {action.verb}
              </button>
            </div>
          </footer>
        </>
      ) : (
        <>
          <div className="runp-section runp-grow">
            <div className="runp-label">Start development</div>
            <div className="runp-tickets">
              {ask.issues.map((i) => (
                <div key={i.key} className="runp-ticket">
                  <span className="runp-item-name">{i.key}</span> {i.summary}
                </div>
              ))}
            </div>

            <div className="runp-label">Repository</div>
            <div className="runp-repos">
              {projects.map((p) => (
                <button
                  key={p.path}
                  className={`runp-repo ${ask.repo === p.path ? 'on' : ''}`}
                  style={{ '--repo-color': projectColor(p.path) }}
                  title={p.path}
                  onClick={() => setAsk({ ...ask, repo: p.path })}
                >
                  <span className="repo-dot" />
                  <span className="runp-repo-name">{p.name || baseName(p.path)}</span>
                  <span className="runp-repo-path">{p.path}</span>
                </button>
              ))}
            </div>

            <label className="runp-label" htmlFor="runp-base">
              Base branch
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                startDev();
              }}
            >
              <input
                id="runp-base"
                className={`runp-input ${askOk ? '' : 'bad'}`}
                value={ask.base}
                autoFocus
                spellCheck={false}
                aria-label={`Base branch for ${askKeys}`}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setAsk({ ...ask, base: e.target.value })}
              />
              {!askOk && <div className="runp-hint error">That isn't a valid branch name.</div>}
              {askOk && <div className="runp-hint">The ticket's worktree branches off this.</div>}
            </form>
          </div>
          <footer className="runp-foot">
            <div className="runp-summary">{!ask.repo ? 'Choose a repository' : <><b>/megadev</b> {askKeys}</>}</div>
            <div className="runp-buttons">
              <button className="btn" onClick={() => setAsk(null)}>
                Back
              </button>
              <button className="btn primary" disabled={!askOk || !ask.repo} onClick={startDev}>
                Start
              </button>
            </div>
          </footer>
        </>
      )}
    </aside>
  );
}
