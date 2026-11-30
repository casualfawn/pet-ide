import { useEffect, useRef, useState } from 'react';
import CustomGauge from './CustomGauge.jsx';

// Status images live in public/status/; null = text placeholder.
const STATUS_IMAGES = {
  idle: '/status/mega_health_1.png?v=3',
  building: null,
  success: null,
  error: null,
  warning: null,
};

// Pixel-art signal bars: quarter-circle rings rasterised onto a small grid (origin = bottom-left,
// i.e. the PET's antenna). Each ring is 2 cells thick for a chunky, video-game look.
const SIGNAL_GRID = 14;
const SIGNAL_RINGS = [
  [3.2, 5.2], // inner bar
  [6.8, 8.8], // middle bar
  [10.4, 12.4], // outer bar
];
const SIGNAL_CELLS = SIGNAL_RINGS.map(([r0, r1]) => {
  const cells = [];
  for (let x = 0; x < SIGNAL_GRID; x++) {
    for (let y = 0; y < SIGNAL_GRID; y++) {
      const d = Math.hypot(x + 0.5, y + 0.5);
      if (d >= r0 && d < r1) cells.push([x, SIGNAL_GRID - 1 - y]);
    }
  }
  return cells;
});

function PixelSignal() {
  return (
    <svg className="pet-signal" viewBox={`0 0 ${SIGNAL_GRID} ${SIGNAL_GRID}`} shapeRendering="crispEdges" aria-hidden="true">
      {/* antenna tip */}
      <rect className="sig-dot" x={0} y={SIGNAL_GRID - 2} width={2} height={2} />
      {SIGNAL_CELLS.map((cells, i) => (
        <g key={i} className={`sig-bar sig-bar-${i + 1}`}>
          {cells.map(([x, y]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} />
          ))}
        </g>
      ))}
    </svg>
  );
}

// Trying out the 7-frame PET sheet (PET + navi head + its own signal waves). false = the original icon.
const PET_ICON_V2 = true;
// Project quick-switch bars in the top bar (green rectangles). Hidden for now; true brings them back.
const SHOW_PROJECT_BARS = false;
// Custom gauge centred in the top bar (trial). false hides it.
const SHOW_CUSTOM_GAUGE = true;
// Preview: extra placeholder project bars (0 = none).
const DEMO_EXTRA_BARS = 0;
// public/status/pet_icon_2.png: the sheet's frames as cut (7 cells of 108x57 px, PET body's top-left at
// (0, 8), 48px tall), shown at exactly 1:1 (see .pet2 in CSS). Enclosed backdrop pockets cleared (lower handle loop, beside the head);
// the white band at the top of the handle is kept.
// Frames 0-6 = the alert animation (0 = idle); cell 7 = hover (frame 0 with the screen lit).
const PET2 = { src: '/status/pet_icon_2.png?v=7' };

// Alert animation: hard frame steps (the PET hops between frames, which draws the eye); the speed is
// in CSS (.pet-btn.signal .pet2-layer).
function PetIconV2() {
  return (
    <span className="pet2" aria-label="PET" role="img">
      <span className="pet2-layer" style={{ backgroundImage: `url(${PET2.src})` }} />
    </span>
  );
}

const timeAgo = (t) => {
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return new Date(t).toLocaleTimeString();
};

export default function TopBar({ status, notifications, setNotifications, projects, onProjectClick, petAlerts = 0, onAckAlerts, onNotificationClick, onOpenChips, recharge = 0 }) {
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
    if (!petOpen) {
      setNotifications((ns) => ns.map((n) => ({ ...n, read: true })));
      onAckAlerts?.(); // opening the log stops the signal animation
    }
    setPetOpen((o) => !o);
  };
  const signal = petAlerts > 0;

  return (
    <header className="topbar">
      <div className={`status-indicator status-${status.state}`} title={`Status: ${status.label}`}>
        {img ? <img src={img} alt={status.label} /> : <span className="status-placeholder">{status.label}</span>}
      </div>

      <div className="pet-wrap" ref={panelRef}>
        <button
          className={`pet-btn ${unread ? 'has-unread' : ''} ${signal ? 'signal' : ''}`}
          onClick={togglePet}
          title={signal ? `${petAlerts} incoming alert${petAlerts > 1 ? 's' : ''} — click to view` : 'PET notifications'}
        >
          {/* Incoming-signal waves (orange), shown while there are unacknowledged alerts. */}
          {signal && !PET_ICON_V2 && <PixelSignal />}
          {PET_ICON_V2 ? (
            <span className="pet-icon-stack">
              <PetIconV2 />
            </span>
          ) : (
          <span className="pet-icon-stack">
            <img className="pet-icon" src="/status/pet_icon.png" alt="PET" draggable="false" />
            {/* Same sprite with only the screen lit green; fades in on hover. */}
            <img className="pet-icon pet-icon-lit" src="/status/pet_icon_lit.png" alt="" aria-hidden="true" draggable="false" />
          </span>
          )}
          {unread > 0 && <span className={`badge ${signal ? 'alert' : ''}`}>{unread > 99 ? '99+' : unread}</span>}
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
                  <li
                    key={n.id}
                    className={`pet-item lvl-${n.level} ${n.action ? 'clickable' : ''}`}
                    onClick={() => {
                      if (!n.action) return;
                      onNotificationClick?.(n);
                      setPetOpen(false);
                    }}
                    title={n.action ? (n.action.type === 'file' ? 'Open report' : 'Open conversation') : undefined}
                  >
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

      {/* The chip menu it opens lives in App (it covers the sidebar). */}
      {SHOW_CUSTOM_GAUGE && <CustomGauge onOpen={onOpenChips} recharge={recharge} />}

      {SHOW_PROJECT_BARS && (
        <div className="project-bars">
          {projects.map((p) => (
            <button key={p.path} className="project-bar" title={`${p.name}\n${p.path}`} onClick={() => onProjectClick(p)} />
          ))}
          {/* Preview only: placeholder bars to see how more projects look. */}
          {Array.from({ length: DEMO_EXTRA_BARS }, (_, i) => (
            <button key={`demo-${i}`} className="project-bar" title="Preview bar (not a project)" tabIndex={-1} />
          ))}
        </div>
      )}
    </header>
  );
}
