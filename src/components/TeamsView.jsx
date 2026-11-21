import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { teams } from '../teams/provider.js';
import { ME_ID } from '../teams/mockData.js';
import { loadLocal, saveLocal } from '../api.js';

const AVATAR_COLORS = ['#4fc3ff', '#ff7ad9', '#ffd84a', '#7dff8a', '#b48cff', '#ff9f40', '#40e0d0', '#ff6b6b'];
const colorFor = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};
const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtListTime = (ts) => {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtTime(ts);
  const diffDays = (now - d) / 86400000;
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
const fmtDay = (ts) => {
  const d = new Date(ts);
  const now = new Date();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'TODAY';
  if (d.toDateString() === yest.toDateString()) return 'YESTERDAY';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase();
};

// Highlight "@You" mentions inside a message.
const renderText = (text) =>
  text.split(/(@You\b)/).map((part, i) =>
    part === '@You' ? (
      <span key={i} className="tm-mention">
        @You
      </span>
    ) : (
      part
    ),
  );

// Re-render whenever the provider changes.
function useTeamsVersion() {
  const [v, bump] = useReducer((n) => n + 1, 0);
  useEffect(() => teams.subscribe(() => bump()), []);
  return v;
}

function Avatar({ conv, personId, size = 32 }) {
  let label;
  let color;
  if (personId) {
    const p = teams.person(personId);
    label = initials(p.name);
    color = colorFor(p.id);
  } else if (conv.kind === 'channel') {
    label = '#';
    color = colorFor(conv.teamId || conv.id);
  } else if (conv.kind === 'group') {
    label = String(conv.members.length);
    color = colorFor(conv.id);
  } else {
    const other = conv.members.find((m) => m !== ME_ID);
    return <Avatar personId={other} size={size} />;
  }
  return (
    <span className={`tm-avatar ${conv?.kind === 'group' && !personId ? 'group' : ''}`} style={{ '--av': color, width: size, height: size, fontSize: size * 0.38 }}>
      {label}
    </span>
  );
}

const alertsOn = (c) => (c.kind === 'chat' ? teams.isVip(c.members.find((m) => m !== ME_ID)) : teams.isWatched(c.id));

function ConvRow({ c, active, onClick, indent }) {
  const preview = c.last ? `${c.last.from === ME_ID ? 'You: ' : c.kind !== 'chat' ? teams.person(c.last.from).name.split(' ')[0] + ': ' : ''}${c.last.text}` : '';
  return (
    <div className={`tm-conv ${active ? 'active' : ''} ${c.unread ? 'unread' : ''} ${indent ? 'indent' : ''}`} onClick={onClick} title={c.title}>
      {c.kind === 'channel' ? <span className="tm-hash">#</span> : <Avatar conv={c} size={30} />}
      <div className="tm-conv-main">
        <div className="tm-conv-top">
          <span className="tm-conv-title">{c.title}</span>
          {alertsOn(c) && <span className="tm-alert-flag" title="PET alerts on">📡</span>}
          {c.last && <span className="tm-conv-time">{fmtListTime(c.last.ts)}</span>}
        </div>
        {c.kind !== 'channel' && <div className="tm-conv-preview">{preview}</div>}
      </div>
      {c.unread > 0 && <span className="tm-unread">{c.unread}</span>}
    </div>
  );
}

function SyncScreen({ progress, onStart }) {
  return (
    <div className="tm-sync">
      <div className="tm-sync-title">TEAMS LINK</div>
      {!progress ? (
        <>
          <p>Pull all your chats and channels into the PET for the first time.</p>
          <button className="tm-btn" onClick={onStart}>
            JACK IN ▶
          </button>
          <p className="tm-dim">Prototype: uses mock data, nothing leaves this machine.</p>
        </>
      ) : (
        <>
          <div className="tm-sync-bar">
            <div className="tm-sync-fill" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 5}%` }} />
          </div>
          <div className="tm-sync-label">
            {progress.label} <span className="tm-dim">{progress.done}/{progress.total}</span>
          </div>
        </>
      )}
    </div>
  );
}

export default function TeamsView() {
  useTeamsVersion();
  const [progress, setProgress] = useState(null);
  const [activeId, setActiveId] = useState(() => loadLocal('pet.teams.active', null));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all'); // all | chats | channels
  const [drafts, setDrafts] = useState({});
  const threadRef = useRef(null);
  const inputRef = useRef(null);

  const synced = teams.isSynced();
  const convs = teams.conversations();
  const active = activeId ? convs.find((c) => c.id === activeId) : null;
  const msgs = active ? teams.messages(active.id) : [];
  const typingWho = active ? teams.typing(active.id) : null;

  useEffect(() => saveLocal('pet.teams.active', activeId), [activeId]);

  // Tell the provider what's on screen (incoming there counts as read); clear when the view closes.
  useEffect(() => {
    teams.setActive(synced ? activeId : null);
  }, [activeId, synced]);
  useEffect(() => () => teams.setActive(null), []);

  // Keep the open conversation marked read as messages arrive.
  useEffect(() => {
    if (active?.unread) teams.markRead(active.id);
  });

  // Stick to the bottom of the thread.
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeId, msgs.length, typingWho]);

  useEffect(() => inputRef.current?.focus(), [activeId]);

  // Jump to a conversation when asked (e.g. clicking a Teams alert in the PET log).
  useEffect(() => {
    const req = teams.takeOpenRequest();
    if (req) {
      setFilter('all');
      setQuery('');
      setActiveId(req);
    }
  });

  const [demoNote, setDemoNote] = useState('');
  const runDemo = (kind) => {
    const r = teams.demoAlert(kind);
    if (r) setDemoNote(`Incoming in 3s: ${r.from} in ${r.conv} — switch tabs to watch the PET`);
    setTimeout(() => setDemoNote(''), 6000);
  };

  const runSync = async (re) => {
    setProgress({ done: 0, total: 0, label: 'Connecting…' });
    await (re ? teams.resync(setProgress) : teams.sync(setProgress));
    setProgress(null);
    if (!activeId) setActiveId(teams.conversations()[0]?.id ?? null);
  };

  if (!synced) return <div className="tm-root"><SyncScreen progress={progress} onStart={() => runSync(false)} /></div>;

  const q = query.trim().toLowerCase();
  const matches = (c) => !q || c.title.toLowerCase().includes(q) || (c.last?.text || '').toLowerCase().includes(q);
  const chats = convs.filter((c) => c.kind !== 'channel' && matches(c));
  const teamList = teams.teams().map((t) => ({
    ...t,
    convs: t.channels.map((id) => convs.find((c) => c.id === id)).filter((c) => c && matches(c)),
  }));

  const draft = drafts[activeId] || '';
  const setDraft = (v) => setDrafts((d) => ({ ...d, [activeId]: v }));
  const send = () => {
    if (!draft.trim() || !active) return;
    teams.send(active.id, draft);
    setDraft('');
  };

  const subtitle = (() => {
    if (!active) return '';
    if (active.kind === 'chat') return teams.person(active.members.find((m) => m !== ME_ID)).title;
    if (active.kind === 'channel') return `${teams.teams().find((t) => t.id === active.teamId)?.name} · ${active.members.length} members`;
    return active.members.map((m) => (m === ME_ID ? 'You' : teams.person(m).name.split(' ')[0])).join(', ');
  })();

  // Build thread rows: day dividers + sender groups (same sender within 5 minutes).
  const rows = [];
  let prev = null;
  for (const m of msgs) {
    if (!prev || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString()) {
      rows.push({ type: 'day', key: `d${m.id}`, label: fmtDay(m.ts) });
      prev = null;
    }
    const grouped = prev && prev.from === m.from && m.ts - prev.ts < 5 * 60000;
    rows.push({ type: 'msg', key: m.id, m, head: !grouped });
    prev = m;
  }

  return (
    <div className="tm-root">
      {/* ---- conversation list ---- */}
      <aside className="tm-list">
        <div className="tm-list-head">
          <span className="tm-title">CHAT</span>
          <button className="icon-btn" title="Re-sync everything" onClick={() => runSync(true)}>
            ⟳
          </button>
        </div>
        <input className="tm-search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="tm-filters">
          {['all', 'chats', 'channels'].map((f) => (
            <button key={f} className={`tm-chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="tm-list-scroll">
          {filter !== 'channels' && (
            <>
              <div className="tm-section">CHATS</div>
              {chats.length === 0 && <div className="tm-empty-small">No chats match.</div>}
              {chats.map((c) => (
                <ConvRow key={c.id} c={c} active={c.id === activeId} onClick={() => setActiveId(c.id)} />
              ))}
            </>
          )}
          {filter !== 'chats' && (
            <>
              <div className="tm-section">TEAMS</div>
              {teamList.map((t) => (
                <div key={t.id} className="tm-team">
                  <div className="tm-team-name">
                    <span className="tm-team-badge" style={{ '--av': colorFor(t.id) }}>
                      {initials(t.name)}
                    </span>
                    {t.name}
                  </div>
                  {t.convs.map((c) => (
                    <ConvRow key={c.id} c={c} indent active={c.id === activeId} onClick={() => setActiveId(c.id)} />
                  ))}
                </div>
              ))}
            </>
          )}
        </div>

        {/* PET alert rules + demo */}
        <div className="tm-alerts">
          <div className="tm-section tm-alerts-head">📡 PET ALERTS</div>
          <div className="tm-alert-rule">
            <span className="tm-mention">@You</span> mentions — always
          </div>
          <div className="tm-alert-rule">
            ★ VIP:{' '}
            {teams.vips().length ? teams.vips().map((p) => p.name.split(' ')[0]).join(', ') : <span className="tm-dim">none</span>}
          </div>
          {teams.watched().length > 0 && (
            <div className="tm-alert-rule">
              Watching: {teams.watched().map((c) => (c.kind === 'channel' ? '#' + c.title : c.title)).join(', ')}
            </div>
          )}
          <div className="tm-alert-tests">
            <button className="tm-chip" onClick={() => runDemo('mention')}>
              TEST @MENTION
            </button>
            <button className="tm-chip" onClick={() => runDemo('vip')}>
              TEST VIP
            </button>
          </div>
          {demoNote && <div className="tm-demo-note">{demoNote}</div>}
        </div>
      </aside>

      {/* ---- thread ---- */}
      <section className="tm-thread">
        {progress && (
          <div className="tm-resync-overlay">
            <SyncScreen progress={progress} />
          </div>
        )}
        {!active ? (
          <div className="tm-empty">Select a conversation.</div>
        ) : (
          <>
            <header className="tm-thread-head">
              <Avatar conv={active} size={34} />
              <div className="tm-thread-titles">
                <div className="tm-thread-title">{active.kind === 'channel' ? `# ${active.title}` : active.title}</div>
                <div className="tm-thread-sub">{subtitle}</div>
              </div>
              {(() => {
                const on = alertsOn(active);
                const other = active.kind === 'chat' ? active.members.find((m) => m !== ME_ID) : null;
                const label = other ? teams.person(other).name.split(' ')[0] : active.kind === 'channel' ? '#' + active.title : 'this chat';
                return (
                  <button
                    className={`tm-alert-toggle ${on ? 'on' : ''}`}
                    title={
                      other
                        ? on
                          ? `PET alerts on for every message from ${label} (VIP). Click to turn off.`
                          : `Alert the PET on every message from ${label} (make VIP)`
                        : on
                          ? `PET alerts on for every message in ${label}. Click to turn off.`
                          : `Alert the PET on every message in ${label}`
                    }
                    onClick={() => (other ? teams.toggleVip(other) : teams.toggleWatch(active.id))}
                  >
                    📡 {on ? (other ? 'VIP' : 'WATCHING') : 'ALERTS OFF'}
                  </button>
                );
              })()}
              <span className="tm-mock-chip" title="Prototype — not connected to Microsoft Teams yet">
                MOCK
              </span>
            </header>

            <div className="tm-messages" ref={threadRef}>
              {rows.map((r) =>
                r.type === 'day' ? (
                  <div key={r.key} className="tm-day">
                    <span>{r.label}</span>
                  </div>
                ) : (
                  <div
                    key={r.key}
                    className={`tm-msg ${r.m.from === ME_ID ? 'mine' : ''} ${r.head ? 'head' : ''} ${r.m.mentions?.includes(ME_ID) ? 'mentioned' : ''}`}
                  >
                    {r.m.from !== ME_ID && <div className="tm-msg-av">{r.head && <Avatar personId={r.m.from} size={28} />}</div>}
                    <div className="tm-msg-body">
                      {r.head && (
                        <div className="tm-msg-meta">
                          {r.m.from !== ME_ID && <span className="tm-msg-name" style={{ color: colorFor(r.m.from) }}>{teams.person(r.m.from).name}</span>}
                          <span className="tm-msg-time">{fmtTime(r.m.ts)}</span>
                        </div>
                      )}
                      <div className="tm-bubble" title={new Date(r.m.ts).toLocaleString()}>
                        {renderText(r.m.text)}
                      </div>
                    </div>
                  </div>
                ),
              )}
              {typingWho && (
                <div className="tm-typing">
                  {teams.person(typingWho).name.split(' ')[0]} is typing<span className="tm-dots"><i>.</i><i>.</i><i>.</i></span>
                </div>
              )}
            </div>

            <div className="tm-composer">
              <textarea
                ref={inputRef}
                rows={1}
                placeholder={`Message ${active.kind === 'channel' ? '#' + active.title : active.title}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <button className="tm-btn" onClick={send} disabled={!draft.trim()}>
                SEND ▶
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
