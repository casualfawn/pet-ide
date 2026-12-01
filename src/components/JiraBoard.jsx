import { useState } from 'react';

// The JIRA tab of the bottom panel: the board's columns (from Jira's own board configuration), drag a card to
// another column to move it in Jira. Clicking a card jacks into its work item (its terminals; megadev the first time).

const TYPE_GLYPH = { bug: '✹', story: '◆', epic: '⬢', task: '■', subtask: '▪', 'sub-task': '▪' };
const glyph = (type) => TYPE_GLYPH[String(type || '').toLowerCase()] || '■';
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
};

export default function JiraBoard({ jira, mine, setMine, sessions, onJackIn }) {
  const { data, issues, boards, boardId, setBoardId, error, loading, refresh, move } = jira;
  const [drag, setDrag] = useState(null); // key being dragged
  const [over, setOver] = useState(null); // column name hovered while dragging

  if (data && !data.configured) {
    return <div className="jira-empty">Jira isn&apos;t set up: add JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN to <code>.env</code>.</div>;
  }
  if (!data) {
    return <div className="jira-empty">{error ? <span className="jira-error">{error}</span> : 'Jacking in to Jira…'}</div>;
  }

  const shown = mine ? issues.filter((i) => i.assignee?.me) : issues;
  const byKey = (k) => issues.find((i) => i.key === k);

  return (
    <div className="jira-board">
      <div className="jira-bar">
        <select className="jira-select" value={boardId || ''} onChange={(e) => setBoardId(Number(e.target.value))} title="Board">
          {(boards.length ? boards : [data.board]).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <label className="jira-toggle" title="Only tickets assigned to me">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mine
        </label>
        <span className="jira-sync" title={error || undefined}>
          {error ? <span className="jira-error">⚠ {error}</span> : loading ? 'syncing…' : `synced ${ago(data.fetchedAt)}`}
        </span>
        <button className="icon-btn" onClick={refresh} title="Sync now">
          ⟳
        </button>
        <a className="jira-open" href={`${data.site}/jira/software/projects/${data.board.projectKey}/boards/${data.board.id}`} target="_blank" rel="noreferrer" title="Open the board in Jira">
          ↗
        </a>
      </div>

      <div className="jira-cols" style={{ '--cols': data.columns.length }}>
        {data.columns.map((col) => {
          const cards = shown.filter((i) => col.statusIds.includes(i.statusId));
          const canDrop = drag && !col.statusIds.includes(byKey(drag)?.statusId);
          return (
            <section
              key={col.name}
              className={`jira-col ${over === col.name && canDrop ? 'over' : ''}`}
              onDragOver={(e) => {
                if (!canDrop) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOver(col.name);
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                const issue = byKey(e.dataTransfer.getData('text/x-jira-key') || drag);
                setOver(null);
                setDrag(null);
                if (issue) move(issue, col);
              }}
            >
              <header className="jira-col-head">
                <span>{col.name}</span>
                <span className="jira-count">{cards.length}</span>
              </header>
              <div className="jira-cards">
                {cards.map((i) => {
                  const live = sessions[i.key] || 0;
                  return (
                    <article
                      key={i.key}
                      className={`jira-card cat-${i.category} ${i.moving ? 'moving' : ''} ${drag === i.key ? 'dragging' : ''}`}
                      draggable={!i.moving}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/x-jira-key', i.key);
                        e.dataTransfer.effectAllowed = 'move';
                        setDrag(i.key);
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      onClick={() => onJackIn(i)}
                      title={`${i.key}: ${i.summary}\n${i.status}${i.parent ? `\nParent: ${i.parent.key} ${i.parent.summary}` : ''}\n\nClick: jack in (terminals for this ticket) · Drag: move it in Jira`}
                    >
                      <div className="jira-card-top">
                        <span className={`jira-type t-${String(i.type).toLowerCase()}`}>{glyph(i.type)}</span>
                        <span className="jira-key">{i.key}</span>
                        {live > 0 && <span className="jira-live" title={`${live} terminal${live > 1 ? 's' : ''} open`}>▶ {live}</span>}
                        <a className="jira-card-link" href={i.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Open in Jira">
                          ↗
                        </a>
                      </div>
                      <div className="jira-summary">{i.summary}</div>
                      <div className="jira-card-foot">
                        {i.priority && <span className={`jira-prio p-${i.priority.toLowerCase()}`}>{i.priority}</span>}
                        {i.moving && <span className="jira-moving">moving…</span>}
                        <span className={`jira-avatar ${i.assignee?.me ? 'me' : ''}`} title={i.assignee?.name || 'Unassigned'}>
                          {i.assignee ? initials(i.assignee.name) : '–'}
                        </span>
                      </div>
                    </article>
                  );
                })}
                {!cards.length && <div className="jira-col-empty">{canDrop ? 'Drop here' : '—'}</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
