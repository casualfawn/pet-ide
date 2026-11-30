import { useEffect, useRef, useState } from 'react';

function ModalFrame({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <span>{title}</span>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// Single text input (e.g. "New File" name). onSubmit may throw to show an error.
export function PromptModal({ title, label, placeholder, hint, onSubmit, onClose }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => inputRef.current?.focus(), []);
  const submit = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <ModalFrame title={title} onClose={onClose}>
      {label && <div className="modal-label">{label}</div>}
      <input
        ref={inputRef}
        className="modal-input"
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      {hint && <div className="hint">{hint}</div>}
      {error && <div className="hint error">{error}</div>}
      <div className="modal-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={submit} disabled={!value.trim() || busy}>
          Create
        </button>
      </div>
    </ModalFrame>
  );
}

export function ShortcutsModal({ onClose }) {
  const groups = [
    ['Files', [['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save all'], ['Alt+W', 'Close tab']]],
    ['Navigation', [['Alt+O', 'Open file (name:line jumps)'], ['Alt+F', 'Search in files'], ['Alt+R', 'Chip select (run a Claude skill on a PR or local changes)'],['Alt+A / Alt+D', 'Previous / next tab'], ['Alt+Q / Alt+E', 'Previous / next project'], ['Ctrl+G', 'Go to line']]],
    ['Code', [['F12', 'Go to definition'], ['Alt+F12', 'Peek definition'], ['Shift+F12', 'Find references'], ['F2', 'Rename symbol'], ['F8', 'Next problem'], ['Ctrl+Space', 'Suggestions']]],
    ['View', [['Alt+T / Ctrl+`', 'Toggle terminal (back to your cursor)'], ['Ctrl+B', 'Toggle sidebar'], ['F1', 'Command palette']]],
    ['Editing', [['Ctrl+F', 'Find'], ['Ctrl+H', 'Replace'], ['Ctrl+/', 'Toggle comment'], ['Shift+Alt+F', 'Format document']]],
    ['Apps', [['Alt+1', 'Outlook'], ['Alt+2', 'Calendar'], ['Alt+3', 'Teams']]],
  ];
  return (
    <ModalFrame title="KEYBOARD SHORTCUTS" onClose={onClose} wide>
      <div className="shortcut-grid">
        {groups.map(([name, rows]) => (
          <div key={name} className="shortcut-group">
            <div className="shortcut-group-title">{name}</div>
            {rows.map(([k, d]) => (
              <div key={k} className="shortcut-row">
                <kbd>{k}</kbd>
                <span>{d}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="hint">Alt shortcuts are ignored while typing in the terminal (the shell uses them).</div>
    </ModalFrame>
  );
}

export function AboutModal({ onClose }) {
  return (
    <ModalFrame title="ABOUT" onClose={onClose}>
      <div className="about">
        <img src="/status/pet_icon.png" alt="" className="about-pet" />
        <div>
          <div className="about-title">PET IDE</div>
          <div className="hint">v0.1 · React + Monaco + xterm.js on a local Node server</div>
          <div className="hint">Jack in. Code on. 🌐</div>
        </div>
      </div>
    </ModalFrame>
  );
}
