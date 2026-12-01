import { useEffect, useRef, useState } from 'react';
import MenuBar from './MenuBar.jsx';

// App header: brand, menus, current project (menuRight), status, Run button, notifications.
export const APP_NAME = 'Workbench';

const timeAgo = (t) => {
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return new Date(t).toLocaleTimeString();
};

// The app mark: a white prompt (>_) on a Lilly red tile.
export function BrandMark({ className = 'brand-mark' }) {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      <rect width="20" height="20" rx="5" fill="#FF413B" />
      <path d="M5.5 6.5 9 10l-3.5 3.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.5 14h4" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M10 2.5a5 5 0 0 0-5 5v2.8c0 .7-.3 1.4-.8 1.9L3.5 13v1h13v-1l-.7-.8c-.5-.5-.8-1.2-.8-1.9V7.5a5 5 0 0 0-5-5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M8 16.2a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M6.5 4.5v11l9-5.5-9-5.5Z" fill="currentColor" />
    </svg>
  );
}

export default function TopBar({ menus, menuRight, status, notifications, setNotifications, alerts = 0, onAckAlerts, onNotificationClick, runOpen, onToggleRun }) {
  const [logOpen, setLogOpen] = useState(false);
  const panelRef = useRef(null);
  const unread = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!logOpen) return;
    const close = (e) => panelRef.current && !panelRef.current.contains(e.target) && setLogOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [logOpen]);

  const toggleLog = () => {
    if (!logOpen) {
      setNotifications((ns) => ns.map((n) => ({ ...n, read: true })));
      onAckAlerts?.();
    }
    setLogOpen((o) => !o);
  };
  const alerting = alerts > 0;
  const busy = status.state && status.state !== 'idle';

  return (
    <header className="topbar">
      <div className="brand" title={APP_NAME}>
        <BrandMark />
        <span className="brand-name">{APP_NAME}</span>
      </div>
      <MenuBar menus={menus} />
      <div className="topbar-right">
        {menuRight}
        {busy && (
          <span className={`status-pill status-${status.state}`} title={`Status: ${status.label}`}>
            <span className="status-dot" />
            {status.label.charAt(0) + status.label.slice(1).toLowerCase()}
          </span>
        )}
        <button className={`run-toggle ${runOpen ? 'on' : ''}`} onClick={onToggleRun} title="Run a Claude skill (Alt+R)" aria-expanded={runOpen}>
          <PlayIcon />
          Run
        </button>
        <div className="notif-wrap" ref={panelRef}>
          <button
            className={`notif-btn ${alerting ? 'alerting' : ''} ${logOpen ? 'on' : ''}`}
            onClick={toggleLog}
            title={alerting ? `${alerts} new alert${alerts > 1 ? 's' : ''}` : 'Notifications'}
            aria-label="Notifications"
          >
            <BellIcon />
            {unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
          {logOpen && (
            <div className="notif-panel">
              <div className="notif-head">
                <span>Notifications</span>
                {notifications.length > 0 && (
                  <button className="link-btn" onClick={() => setNotifications([])}>
                    Clear all
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <div className="notif-empty">You're all caught up.</div>
              ) : (
                <ul className="notif-list">
                  {notifications.map((n) => (
                    <li
                      key={n.id}
                      className={`notif-item lvl-${n.level} ${n.action ? 'clickable' : ''}`}
                      onClick={() => {
                        if (!n.action) return;
                        onNotificationClick?.(n);
                        setLogOpen(false);
                      }}
                      title={n.action ? (n.action.type === 'file' ? 'Open report' : 'Open conversation') : undefined}
                    >
                      <div className="notif-item-title">{n.title}</div>
                      {n.message && <div className="notif-item-msg">{n.message}</div>}
                      <div className="notif-item-time">{timeAgo(n.time)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
