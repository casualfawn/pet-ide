import { useEffect, useRef, useState } from 'react';

// Status images live in public/status/; null = text placeholder.
const STATUS_IMAGES = {
  idle: '/status/mega_health_1.png?v=3',
  building: null,
  success: null,
  error: null,
  warning: null,
};

const timeAgo = (t) => {
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return new Date(t).toLocaleTimeString();
};

export default function TopBar({ status, notifications, setNotifications, projects, onProjectClick }) {
  const [petOpen, setPetOpen] = useState(false);
  const panelRef = useRef(null);
  const unread = notifications.filter((n) => !n.read).length;
  const img = STATUS_IMAGES[status.state];

  useEffect(() => {
    if (!petOpen) return;
    const close = (e) => panelRef.current && !panelRef.current.contains(e.target) && setPetOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [petOpen]);

  const togglePet = () => {
    if (!petOpen) setNotifications((ns) => ns.map((n) => ({ ...n, read: true })));
    setPetOpen((o) => !o);
  };

  return (
    <header className="topbar">
      <div className={`status-indicator status-${status.state}`} title={`Status: ${status.label}`}>
        {img ? <img src={img} alt={status.label} /> : <span className="status-placeholder">{status.label}</span>}
      </div>

      <div className="pet-wrap" ref={panelRef}>
        <button className={`pet-btn ${unread ? 'has-unread' : ''}`} onClick={togglePet} title="PET notifications">
          <span className="pet-icon-stack">
            <img className="pet-icon" src="/status/pet_icon.png" alt="PET" draggable="false" />
            {/* Same sprite with only the screen lit green; fades in on hover. */}
            <img className="pet-icon pet-icon-lit" src="/status/pet_icon_lit.png" alt="" aria-hidden="true" draggable="false" />
          </span>
          {unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
        </button>
        {petOpen && (
          <div className="pet-panel">
            <div className="pet-panel-head">
              <span>PET LOG</span>
              <button className="link-btn" onClick={() => setNotifications([])}>
                Clear
              </button>
            </div>
            {notifications.length === 0 ? (
              <div className="pet-empty">No messages.</div>
            ) : (
              <ul className="pet-list">
                {notifications.map((n) => (
                  <li key={n.id} className={`pet-item lvl-${n.level}`}>
                    <div className="pet-item-title">{n.title}</div>
                    {n.message && <div className="pet-item-msg">{n.message}</div>}
                    <div className="pet-item-time">{timeAgo(n.time)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="project-bars">
        {projects.map((p) => (
          <button key={p.path} className="project-bar" title={`${p.name}\n${p.path}`} onClick={() => onProjectClick(p)} />
        ))}
      </div>
    </header>
  );
}
