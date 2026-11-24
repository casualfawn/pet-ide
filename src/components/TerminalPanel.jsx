import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { baseName, isInside, loadLocal, projectColor, saveLocal } from '../api.js';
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

export default function TerminalPanel({ open, setOpen, cwd, run }) {
  const [terms, setTerms] = useState([]); // { id, cwd, label }
  const [active, setActive] = useState(null);
  const [height, setHeight] = useState(() => loadLocal('pet.termHeight', 320));
  const panelRef = useRef(null);
  const [fire, setFire] = useState(0);

  useEffect(() => saveLocal('pet.termHeight', height), [height]);

  const addTerm = () => {
    const id = ++termSeq;
    setTerms((t) => [...t, { id, cwd, label: cwd ? baseName(cwd) : 'shell' }]);
    setActive(id);
    setOpen(true);
  };

  const closeTerm = (id) => {
    const idx = terms.findIndex((t) => t.id === id);
    const next = terms.filter((t) => t.id !== id);
    setTerms(next);
    if (active === id) setActive(next[Math.max(0, idx - 1)]?.id ?? null);
    if (next.length === 0) setOpen(false);
  };

  // run = { jobs: [{ cwd, command, label }], t }: open a new session per job in its cwd and type the
  // command once the shell is up (used by the chip menu to start Claude skills). Skips the "land in the
  // current project" logic below for that opening.
  const skipLanding = useRef(false);
  useEffect(() => {
    if (!run?.jobs?.length) return;
    const added = run.jobs.map((j) => ({ id: ++termSeq, cwd: j.cwd, label: j.label || baseName(j.cwd), initialInput: j.command }));
    setTerms((t) => [...t, ...added]);
    setActive(added[0].id);
    skipLanding.current = !open;
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // Opening the panel lands you in the current project's directory:
  // stay on the active session if it's already there, else switch to one that is, else start one.
  useEffect(() => {
    if (!open) return;
    if (skipLanding.current) {
      skipLanding.current = false;
      return;
    }
    const same = (a, b) => !!a && !!b && isInside(a, b) && isInside(b, a);
    const cur = terms.find((t) => t.id === active);
    if (cur && same(cur.cwd, cwd)) return;
    const match = terms.find((t) => same(t.cwd, cwd));
    if (match) setActive(match.id);
    else addTerm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  // Clicking anywhere outside the expanded terminal collapses it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) setOpen(false);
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

  return (
    <>
      <button className="terminal-strip" onClick={() => setOpen(true)} title="Open terminal (Alt+T)">
        <span className="prompt-glyph">&gt;_</span>
        <span>TERMINAL</span>
        {terms.length > 0 && <span className="strip-count">{terms.length} session{terms.length > 1 ? 's' : ''}</span>}
      </button>

      <div
        ref={panelRef}
        className="terminal-panel"
        style={{ height, display: open ? 'flex' : 'none' }}
        // Enter in a terminal (a command, or a message to Claude) fires the navi's buster.
        onKeyDownCapture={(e) => e.key === 'Enter' && !e.isComposing && e.target.closest('.xterm') && setFire((n) => n + 1)}
      >
        <div className="resizer-y" onMouseDown={startDrag} />
        <div className="terminal-head">
          <span className="prompt-glyph">&gt;_</span>
          <div className="term-tabs" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
            {terms.map((t) => (
              <div
                key={t.id}
                className={`term-tab ${t.id === active ? 'active' : ''}`}
                onClick={() => setActive(t.id)}
                title={t.cwd}
                style={{ '--repo-color': projectColor(t.cwd) }}
              >
                <span className="repo-dot" />
                <span>
                  {t.id}: {t.label}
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
            <button className="icon-btn new-term-btn" title="New terminal" onClick={addTerm}>
              +
            </button>
          </div>
        </div>
        <div className="terminal-body">
          {terms.map((t) => (
            <TerminalView key={t.id} cwd={t.cwd} visible={open && t.id === active} initialInput={t.initialInput} />
          ))}
          {open && <NaviSprite fire={fire} />}
        </div>
      </div>
    </>
  );
}
