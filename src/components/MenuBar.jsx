import { useEffect, useRef, useState } from 'react';

// Horizontal menu bar. menus: [{ label, items: [{ label, shortcut?, action?, disabled?, checked?, separator? }] }]
// Click a menu to open it; while one is open, hovering another switches to it. Esc / click outside closes.
export default function MenuBar({ menus: menusProp, right }) {
  const [open, setOpen] = useState(null); // index of the open menu
  const barRef = useRef(null);
  const menus = typeof menusProp === 'function' ? menusProp() : menusProp;

  useEffect(() => {
    if (open === null) return;
    const onDown = (e) => barRef.current && !barRef.current.contains(e.target) && setOpen(null);
    const onKey = (e) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const run = (item) => {
    if (item.disabled || item.separator) return;
    setOpen(null);
    // Run after the menu closes so actions that move focus (editor find, etc.) aren't undone.
    setTimeout(() => item.action?.(), 0);
  };

  return (
    <nav className="menubar" ref={barRef}>
      {menus.map((m, i) => (
        <div key={m.label} className="menu">
          <button
            className={`menu-title ${open === i ? 'open' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault(); // keep focus where it was (e.g. in the editor)
              setOpen(open === i ? null : i);
            }}
            onMouseEnter={() => open !== null && setOpen(i)}
          >
            {m.label}
          </button>
          {open === i && (
            <div className="menu-dropdown" role="menu">
              {m.items.map((it, j) =>
                it.separator ? (
                  <div key={j} className="menu-sep" />
                ) : (
                  <button
                    key={j}
                    role="menuitem"
                    className={`menu-item ${it.disabled ? 'disabled' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => run(it)}
                    title={it.title}
                  >
                    <span className="menu-check">{it.checked ? '✓' : ''}</span>
                    <span className="menu-label">{it.label}</span>
                    {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      ))}
      {right && <div className="menubar-right">{right}</div>}
    </nav>
  );
}
