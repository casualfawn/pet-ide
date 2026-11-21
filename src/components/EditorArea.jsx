import { useEffect, useRef, useState } from 'react';
import monaco from '../monaco.js';
import { api } from '../api.js';

// One Monaco editor instance; one model per open file (keeps undo history per tab).
export default function EditorArea({ tabs, activePath, onActivate, onClose, onDirty, notify }) {
  const hostRef = useRef(null);
  const editorRef = useRef(null);
  const files = useRef(new Map()); // path -> { model, savedVersion, viewState }
  const shownPath = useRef(null);
  const props = useRef({});
  props.current = { onDirty, notify, activePath };
  const [placeholder, setPlaceholder] = useState(null); // message shown instead of the editor

  useEffect(() => {
    const editor = monaco.editor.create(hostRef.current, {
      model: null,
      theme: 'net-navi',
      automaticLayout: true,
      fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, 'Courier New', monospace",
      fontSize: 14,
      lineNumbers: 'on',
      minimap: { enabled: true },
      scrollBeyondLastLine: true,
      renderWhitespace: 'selection',
      tabSize: 2,
      smoothScrolling: true,
      // No visible horizontal scrollbar; Shift+wheel / trackpad still scrolls sideways.
      scrollbar: { horizontal: 'hidden', horizontalScrollbarSize: 0 },
    });
    editorRef.current = editor;

    const save = async () => {
      const path = shownPath.current;
      const f = path && files.current.get(path);
      if (!f) return;
      const version = f.model.getAlternativeVersionId();
      try {
        await api.write(path, f.model.getValue());
        f.savedVersion = version;
        props.current.onDirty(path, f.model.getAlternativeVersionId() !== f.savedVersion);
      } catch (e) {
        props.current.notify('error', 'Save failed', `${path}\n${e.message}`);
      }
    };

    // Capture Ctrl/Cmd+S everywhere except inside the terminal.
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (e.target instanceof Element && e.target.closest('.terminal-panel')) return;
        e.preventDefault();
        e.stopPropagation();
        save();
      }
    };
    window.addEventListener('keydown', onKey, true);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      editor.dispose();
      for (const f of files.current.values()) f.model.dispose();
      files.current.clear();
    };
  }, []);

  // Switch the visible model when the active tab changes (loading the file on first open).
  useEffect(() => {
    const editor = editorRef.current;
    let cancelled = false;

    const prev = shownPath.current && files.current.get(shownPath.current);
    if (prev) prev.viewState = editor.saveViewState();

    if (!activePath) {
      shownPath.current = null;
      editor.setModel(null);
      setPlaceholder(null);
      return;
    }

    const show = (f) => {
      shownPath.current = activePath;
      editor.setModel(f.model);
      if (f.viewState) editor.restoreViewState(f.viewState);
      setPlaceholder(null);
      editor.focus();
    };

    const existing = files.current.get(activePath);
    if (existing) {
      show(existing);
      return;
    }

    shownPath.current = null;
    editor.setModel(null);
    setPlaceholder('Loading…');
    api
      .read(activePath)
      .then((r) => {
        if (cancelled) return;
        if (r.binary || r.tooLarge) {
          setPlaceholder(r.binary ? 'Binary file — not shown in the editor.' : `File too large to open (${(r.size / 1048576).toFixed(1)} MB).`);
          return;
        }
        if (files.current.has(activePath)) return show(files.current.get(activePath));
        const uri = monaco.Uri.file(activePath);
        const model = monaco.editor.getModel(uri) || monaco.editor.createModel(r.content, undefined, uri);
        const f = { model, savedVersion: model.getAlternativeVersionId(), viewState: null };
        const path = activePath;
        model.onDidChangeContent(() => props.current.onDirty(path, model.getAlternativeVersionId() !== f.savedVersion));
        files.current.set(path, f);
        show(f);
      })
      .catch((e) => !cancelled && setPlaceholder(`Could not open file: ${e.message}`));

    return () => {
      cancelled = true;
    };
  }, [activePath]);

  // Dispose models for tabs that were closed.
  useEffect(() => {
    const open = new Set(tabs.map((t) => t.path));
    for (const [path, f] of files.current) {
      if (!open.has(path)) {
        if (shownPath.current === path) shownPath.current = null;
        f.model.dispose();
        files.current.delete(path);
      }
    }
  }, [tabs]);

  return (
    <div className="editor-area">
      <div className="tabs" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
        {tabs.map((t) => (
          <div
            key={t.path}
            className={`tab ${t.path === activePath ? 'active' : ''} ${t.dirty ? 'dirty' : ''}`}
            title={t.path}
            onClick={() => onActivate(t.path)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(t.path);
              }
            }}
          >
            <span className="tab-name">{t.name}</span>
            <button
              className="tab-close"
              onClick={(e) => {
                e.stopPropagation();
                onClose(t.path);
              }}
              title="Close"
            >
              <span className="x">✕</span>
              <span className="dot">●</span>
            </button>
          </div>
        ))}
      </div>
      <div className="editor-host-wrap">
        <div ref={hostRef} className="editor-host" style={{ visibility: activePath && !placeholder ? 'visible' : 'hidden' }} />
        {!activePath && (
          <div className="editor-empty">
            <div className="editor-empty-title">PET IDE</div>
            <div>Open a file from the workspace to start editing.</div>
            <div className="keys">Ctrl+S save · Ctrl+` toggle terminal · Middle-click tab to close</div>
          </div>
        )}
        {activePath && placeholder && <div className="editor-empty">{placeholder}</div>}
      </div>
    </div>
  );
}
