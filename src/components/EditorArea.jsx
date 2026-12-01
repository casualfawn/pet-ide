import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import monaco from '../monaco.js';
import { api, appName, isAppKey, isDiffKey, loadLocal, projectColor, saveLocal } from '../api.js';
import { fileSaved, languageFor, uriToPath } from '../langservice.js';
import TeamsView from './TeamsView.jsx';

const LINTABLE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/i;

// Files changed by a cross-file action (e.g. rename symbol) while not open in a tab.
// Their models carry the unsaved change; when the tab opens it must show as dirty.
const backgroundEdited = new Set();

const APP_LABELS = { teams: 'Teams', outlook: 'Outlook', gmail: 'Gmail', calendar: 'Calendar' };

const FONT = "'Cascadia Code', 'Cascadia Mono', Consolas, 'Courier New', monospace";
const EDITOR_FONT_SIZE = 11; // zoomed-out like the diff view
const DIFF_FONT_SIZE = 11; // diff view (side by side, so small helps most here)
let diffSeq = 0;

// One Monaco editor instance; one model per open file (keeps undo history per tab).
// Diff tabs ("diff::<path>") use a separate Monaco diff editor: HEAD on the left, working tree on the right.
export default function EditorArea({
  tabs, activePath, reloadToken, onActivate, onClose, onDirty, onSaved, notify, commandsRef,
  reveal, onOpenAt, onBackgroundEdit, lintRoot, lintEnabled,
}) {
  const hostRef = useRef(null);
  const editorRef = useRef(null);
  const diffHostRef = useRef(null);
  const diffEditorRef = useRef(null);
  // The diff editor lives in a plain DOM node (not React-managed) so it can be moved between
  // the editor area and the full-screen overlay without being recreated.
  const diffNodeRef = useRef(null);
  const overlaySlotRef = useRef(null);
  const [diffExpanded, setDiffExpanded] = useState(false);
  // Focus mode: give the normal editor the same near-solid backdrop as the diff view.
  const [focusMode, setFocusMode] = useState(() => loadLocal('pet.editorFocus', false));
  useEffect(() => saveLocal('pet.editorFocus', focusMode), [focusMode]);
  const files = useRef(new Map()); // path -> { model, savedVersion, viewState }
  const diffs = useRef(new Map()); // diff key -> { original, modified }
  const shownPath = useRef(null);
  const props = useRef({});
  props.current = { onDirty, onSaved, notify, activePath, tabs, onOpenAt, onBackgroundEdit, lintRoot, lintEnabled };
  const [placeholder, setPlaceholder] = useState(null); // message shown instead of the editor

  // Editor zoom (font size), shared by the code editor and the diff view.
  const [fontSize, setFontSize] = useState(() => loadLocal('pet.editorFontSize', EDITOR_FONT_SIZE));
  useEffect(() => {
    saveLocal('pet.editorFontSize', fontSize);
    editorRef.current?.updateOptions({ fontSize });
    diffEditorRef.current?.updateOptions({ fontSize });
  }, [fontSize]);

  // Save one open file (by path). Used by Ctrl+S, Save and Save All.
  const saveFile = async (path) => {
    const f = path && files.current.get(path);
    if (!f) return false;
    const version = f.model.getAlternativeVersionId();
    if (version === f.savedVersion) return true;
    try {
      const content = f.model.getValue();
      await api.write(path, content);
      f.savedVersion = version;
      backgroundEdited.delete(path);
      fileSaved(path, content);
      props.current.onDirty(path, f.model.getAlternativeVersionId() !== f.savedVersion);
      props.current.onSaved?.(path);
      return true;
    } catch (e) {
      props.current.notify('error', 'Save failed', `${path}\n${e.message}`);
      return false;
    }
  };
  const saveFileRef = useRef(saveFile);
  saveFileRef.current = saveFile;

  // ---- ESLint: markers on open + as you type (debounced) ----------------------------
  const lintTimers = useRef(new Map());
  const lintNow = (path, model) => {
    const { lintRoot: rootOf, lintEnabled: enabled } = props.current;
    if (model.isDisposed()) return;
    if (!enabled || !LINTABLE.test(path)) return monaco.editor.setModelMarkers(model, 'eslint', []);
    const root = rootOf?.(path);
    if (!root) return;
    const version = model.getVersionId();
    api
      .lint(root, path, model.getValue())
      .then((r) => {
        if (model.isDisposed() || model.getVersionId() !== version) return; // stale; a newer run follows
        monaco.editor.setModelMarkers(
          model,
          'eslint',
          (r.messages || []).map((m) => ({
            severity: m.severity === 2 ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
            message: m.message,
            source: r.source === 'project' ? 'eslint' : 'eslint (built-in)',
            code: m.ruleId || undefined,
            startLineNumber: m.line,
            startColumn: m.column,
            endLineNumber: m.endLine ?? m.line,
            endColumn: m.endColumn ?? m.column + 1,
          })),
        );
      })
      .catch(() => {});
  };
  const lintSoon = (path, model, ms = 600) => {
    clearTimeout(lintTimers.current.get(path));
    lintTimers.current.set(path, setTimeout(() => lintNow(path, model), ms));
  };
  // Toggling ESLint (View menu) re-lints / clears every open file.
  useEffect(() => {
    for (const [p, f] of files.current) lintNow(p, f.model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lintEnabled]);

  useEffect(() => {
    const editor = monaco.editor.create(hostRef.current, {
      model: null,
      theme: 'workbench-dark',
      automaticLayout: true,
      fontFamily: FONT,
      fontSize: loadLocal('pet.editorFontSize', EDITOR_FONT_SIZE),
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

    // Ctrl/Cmd+S save, Ctrl/Cmd+Shift+S save all — everywhere except inside the terminal.
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        if (e.target instanceof Element && e.target.closest('.terminal-panel')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) for (const p of files.current.keys()) saveFileRef.current(p);
        else saveFileRef.current(shownPath.current);
      }
    };
    window.addEventListener('keydown', onKey, true);

    // Go to definition / references / peek into another file → open it in a tab at that spot.
    const opener = monaco.editor.registerEditorOpener({
      openCodeEditor(_source, resource, selectionOrPosition) {
        if (resource.scheme !== 'file') return false;
        props.current.onOpenAt?.(uriToPath(resource), selectionOrPosition);
        return true;
      },
    });

    // A file:// model that isn't one of our tabs got edited (rename symbol across files):
    // open it as a dirty tab so the change is visible and can be saved.
    const watchModel = (model) => {
      if (model.uri.scheme !== 'file') return;
      model.onDidChangeContent(() => {
        const path = uriToPath(model.uri);
        if (files.current.get(path)?.model === model) return;
        backgroundEdited.add(path);
        props.current.onBackgroundEdit?.(path);
      });
    };
    monaco.editor.getModels().forEach(watchModel);
    const created = monaco.editor.onDidCreateModel(watchModel);

    return () => {
      opener.dispose();
      created.dispose();
      for (const t of lintTimers.current.values()) clearTimeout(t);
      window.removeEventListener('keydown', onKey, true);
      // Clear refs too: on hot reload this component remounts and must not reuse disposed editors.
      editor.dispose();
      editorRef.current = null;
      diffEditorRef.current?.dispose();
      diffEditorRef.current = null;
      diffNodeRef.current?.remove();
      diffNodeRef.current = null;
      shownPath.current = null;
      for (const f of files.current.values()) f.model.dispose();
      for (const d of diffs.current.values()) {
        d.original.dispose();
        d.modified.dispose();
      }
      files.current.clear();
      diffs.current.clear();
    };
  }, []);

  const ensureDiffEditor = () => {
    if (!diffEditorRef.current) {
      const node = document.createElement('div');
      node.className = 'diff-node';
      diffHostRef.current.appendChild(node);
      diffNodeRef.current = node;
      diffEditorRef.current = monaco.editor.createDiffEditor(node, {
        theme: 'workbench-dark',
        automaticLayout: true,
        fontFamily: FONT,
        fontSize: loadLocal('pet.editorFontSize', DIFF_FONT_SIZE),
        readOnly: true,
        originalEditable: false,
        renderSideBySide: true,
        useInlineViewWhenSpaceIsLimited: false, // always side by side, even in the narrower window
        renderOverviewRuler: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        scrollbar: { horizontal: 'hidden', horizontalScrollbarSize: 0 },
      });
    }
    return diffEditorRef.current;
  };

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

    // ---- app tab (Teams, ...) — rendered by React, not Monaco ---------------
    if (isAppKey(activePath)) {
      shownPath.current = null;
      editor.setModel(null);
      setPlaceholder(null);
      return;
    }

    // ---- diff tab -------------------------------------------------------
    if (isDiffKey(activePath)) {
      shownPath.current = null;
      editor.setModel(null);
      const tab = props.current.tabs.find((t) => t.path === activePath);
      if (!tab?.diff) {
        setPlaceholder('Diff details missing — reopen it from the Working Tree panel.');
        return;
      }
      if (!diffs.current.has(activePath)) setPlaceholder('Loading diff…');
      const key = activePath;
      const { root, rel, from, code, file } = tab.diff;
      Promise.all([api.gitShow(root, from || rel), code === 'D' ? Promise.resolve({ content: '' }) : api.read(file)])
        .then(([orig, mod]) => {
          if (cancelled) return;
          if (mod.binary || mod.tooLarge) {
            setPlaceholder('Binary or very large file — diff not shown.');
            return;
          }
          const de = ensureDiffEditor();
          let d = diffs.current.get(key);
          if (!d) {
            const p = '/' + rel.replace(/\\/g, '/');
            const n = String(++diffSeq);
            d = {
              original: monaco.editor.createModel(orig.content, undefined, monaco.Uri.from({ scheme: 'git-head', path: p, query: n })),
              modified: monaco.editor.createModel(mod.content, undefined, monaco.Uri.from({ scheme: 'git-work', path: p, query: n })),
            };
            diffs.current.set(key, d);
          } else {
            if (d.original.getValue() !== orig.content) d.original.setValue(orig.content);
            if (d.modified.getValue() !== mod.content) d.modified.setValue(mod.content);
          }
          const cur = de.getModel();
          if (cur?.modified !== d.modified) de.setModel({ original: d.original, modified: d.modified });
          setPlaceholder(null);
        })
        .catch((e) => !cancelled && setPlaceholder(`Could not load diff: ${e.message}`));
      return () => {
        cancelled = true;
      };
    }

    // ---- regular file tab ------------------------------------------------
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
        const path = activePath;
        // A model may already exist: the TS engine creates one when you peek/go to a definition
        // in a file that isn't open. Reuse it (one model per URI), fixing its language.
        const existingModel = monaco.editor.getModel(uri);
        const model = existingModel || monaco.editor.createModel(r.content, undefined, uri);
        const lang = languageFor(path);
        if (existingModel && lang && model.getLanguageId() !== lang) monaco.editor.setModelLanguage(model, lang);
        const f = { model, savedVersion: model.getAlternativeVersionId(), viewState: null };
        files.current.set(path, f);
        if (existingModel && model.getValue() !== r.content) {
          if (backgroundEdited.has(path)) {
            f.savedVersion = -1; // keep the unsaved cross-file edit → tab shows dirty
          } else {
            model.setValue(r.content); // stale copy → disk wins
            f.savedVersion = model.getAlternativeVersionId();
          }
        }
        model.onDidChangeContent(() => {
          props.current.onDirty(path, model.getAlternativeVersionId() !== f.savedVersion);
          lintSoon(path, model);
        });
        if (f.savedVersion === -1) props.current.onDirty(path, true);
        show(f);
        lintNow(path, model);
      })
      .catch((e) => !cancelled && setPlaceholder(`Could not open file: ${e.message}`));

    return () => {
      cancelled = true;
    };
  }, [activePath, reloadToken]);

  // ---- jump to a position (search result, go to definition, Alt+O :line) ----------------
  const revealDone = useRef(0);
  useEffect(() => {
    const ed = editorRef.current;
    if (!reveal || reveal.t === revealDone.current || !ed) return;
    if (shownPath.current !== reveal.path || ed.getModel() !== files.current.get(reveal.path)?.model) return; // not loaded yet
    revealDone.current = reveal.t;
    const s = reveal.selection;
    const range = s
      ? {
          startLineNumber: s.startLineNumber ?? s.lineNumber,
          startColumn: s.startColumn ?? s.column ?? 1,
          endLineNumber: s.endLineNumber ?? s.lineNumber ?? s.startLineNumber,
          endColumn: s.endColumn ?? s.column ?? s.startColumn ?? 1,
        }
      : null;
    if (!range) return;
    requestAnimationFrame(() => {
      ed.setSelection(range);
      ed.revealRangeInCenterIfOutsideViewport(range, 0);
      ed.focus();
    });
  });

  // ---- expanded diff overlay -------------------------------------------------
  // Move the diff editor's node into the overlay (or back) whenever the mode changes.
  useEffect(() => {
    const node = diffNodeRef.current;
    const target = diffExpanded ? overlaySlotRef.current : diffHostRef.current;
    if (node && target && node.parentElement !== target) target.appendChild(node);
    diffEditorRef.current?.layout();
  }, [diffExpanded]);

  // Keep the active tab visible in the tab strip (e.g. when switching with Alt+A / Alt+D).
  const tabsStripRef = useRef(null);
  useEffect(() => {
    tabsStripRef.current?.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activePath]);

  // Leaving the diff tab always returns to normal size.
  useEffect(() => setDiffExpanded(false), [activePath]);

  // Esc also collapses.
  useEffect(() => {
    if (!diffExpanded) return;
    const onKey = (e) => e.key === 'Escape' && setDiffExpanded(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [diffExpanded]);

  // Dispose models for tabs that were closed.
  useEffect(() => {
    const open = new Set(tabs.map((t) => t.path));
    for (const [path, f] of files.current) {
      if (!open.has(path)) {
        if (shownPath.current === path) shownPath.current = null;
        clearTimeout(lintTimers.current.get(path));
        f.model.dispose();
        files.current.delete(path);
        backgroundEdited.delete(path); // closed without saving → change discarded
      }
    }
    for (const [key, d] of diffs.current) {
      if (!open.has(key)) {
        if (diffEditorRef.current?.getModel()?.modified === d.modified) diffEditorRef.current.setModel(null);
        d.original.dispose();
        d.modified.dispose();
        diffs.current.delete(key);
      }
    }
  }, [tabs]);

  const showingDiff = isDiffKey(activePath);
  const showingApp = isAppKey(activePath);
  const mainVisible = !!activePath && !showingDiff && !showingApp && !placeholder;
  const diffVisible = showingDiff && !placeholder;

  // Commands for the menu bar (App calls these through commandsRef).
  if (commandsRef) {
    commandsRef.current = {
      canEdit: mainVisible,
      save: () => saveFileRef.current(shownPath.current),
      saveAll: () => Promise.all([...files.current.keys()].map((p) => saveFileRef.current(p))),
      // Run a Monaco action (find, format, gotoLine, ...) or a core command (undo/redo) in the code editor.
      editorAction: (id) => {
        const ed = editorRef.current;
        if (!mainVisible || !ed) return;
        ed.focus();
        const action = ed.getAction(id);
        if (action) action.run();
        else ed.trigger('menu', id, null);
      },
      // Selected text in the code editor (single line only), e.g. to seed Alt+F.
      getSelectionText: () => {
        const ed = editorRef.current;
        const sel = mainVisible && ed?.getSelection();
        if (!sel || sel.isEmpty() || sel.startLineNumber !== sel.endLineNumber) return '';
        return ed.getModel().getValueInRange(sel);
      },
      focusEditor: () => mainVisible && editorRef.current?.focus(),
      fontSize,
      zoom: (d) => setFontSize((s) => Math.max(8, Math.min(24, s + d))),
      zoomReset: () => setFontSize(EDITOR_FONT_SIZE),
      focusMode,
      toggleFocus: () => setFocusMode((f) => !f),
    };
  }

  // When an editor becomes visible again, re-measure it (it had no size while hidden) and focus it.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (mainVisible && editorRef.current) {
        editorRef.current.layout();
        editorRef.current.focus();
      } else if (diffVisible && diffEditorRef.current) {
        diffEditorRef.current.layout();
      }
    });
    return () => cancelAnimationFrame(id);
  }, [mainVisible, diffVisible, activePath]);
  const activeTab = tabs.find((t) => t.path === activePath);

  return (
    <div className="editor-area">
      <div className="tabs" ref={tabsStripRef} onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
        {tabs.map((t) => (
          <div
            key={t.path}
            className={`tab ${t.path === activePath ? 'active' : ''} ${t.dirty ? 'dirty' : ''} ${t.diff ? 'diff-tab' : ''}`}
            title={t.diff ? `${t.diff.repo ? `[${t.diff.repo}] ` : ''}${t.diff.file}\nHEAD ↔ Working Tree` : t.path}
            style={t.diff?.repoPath ? { '--repo-color': projectColor(t.diff.repoPath) } : undefined}
            onClick={() => onActivate(t.path)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(t.path);
              }
            }}
          >
            {t.diff && <span className="tab-diff-icon">⇄</span>}
            {t.app && <span className="tab-diff-icon">{t.app === 'teams' ? '◈' : '▣'}</span>}
            <span className="tab-name">{t.name}</span>
            {t.diff?.repo && <span className="repo-chip">{t.diff.repo}</span>}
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
        {/* display:none (not visibility:hidden) — Monaco sets inline visibility:visible on inner
            elements, which would make a "hidden" editor still paint on top and swallow clicks. */}
        <div ref={hostRef} className={`editor-host ${focusMode ? 'focused' : ''}`} style={{ display: mainVisible ? 'block' : 'none' }} />
        {showingApp && (
          <div className="app-host">
            {appName(activePath) === 'teams' ? (
              <TeamsView />
            ) : (
              <div className="editor-empty">
                <div className="editor-empty-title">{(APP_LABELS[appName(activePath)] || appName(activePath)).toUpperCase()}</div>
                <div>Coming soon — placeholder for now.</div>
              </div>
            )}
          </div>
        )}
        <div ref={diffHostRef} className="editor-host diff-host" style={{ display: diffVisible ? 'block' : 'none' }} />
        {activePath && !showingDiff && !showingApp && !placeholder && (
          <button
            className={`focus-btn ${focusMode ? 'on' : ''}`}
            title={focusMode ? 'Focus mode on — click for see-through editor' : 'Focus mode: solid editor background'}
            onClick={() => setFocusMode((f) => !f)}
          />
        )}
        {showingDiff && !placeholder && !diffExpanded && (
          <button className="diff-expand-btn" title="Expand diff (click outside or Esc to close)" onClick={() => setDiffExpanded(true)}>
            ⤢
          </button>
        )}
        {diffExpanded &&
          createPortal(
            <div className="diff-overlay" onMouseDown={(e) => e.target === e.currentTarget && setDiffExpanded(false)}>
              <div
                className="diff-overlay-frame"
                style={activeTab?.diff?.repoPath ? { '--repo-color': projectColor(activeTab.diff.repoPath) } : undefined}
              >
                <div className="diff-overlay-head">
                  <span className="tab-diff-icon">⇄</span>
                  {activeTab?.diff?.repo && <span className="repo-chip">{activeTab.diff.repo}</span>}
                  {activeTab?.diff?.branch && <span className="git-branch-inline">⎇ {activeTab.diff.branch}</span>}
                  <span className="diff-overlay-title">{activeTab?.diff?.rel || activeTab?.name}</span>
                  <span className="diff-overlay-sides">HEAD ↔ Working Tree</span>
                  <button className="icon-btn" title="Back to normal size (Esc)" onClick={() => setDiffExpanded(false)}>
                    ⤡
                  </button>
                </div>
                <div className="diff-overlay-slot" ref={overlaySlotRef} />
              </div>
            </div>,
            document.body,
          )}
        {!activePath && (
          <div className="editor-empty">
            <div className="editor-empty-title">Workbench</div>
            <div>Open a file from the workspace to start editing.</div>
            <div className="keys">Alt+O open file · Alt+F search · F12 go to definition</div>
            <div className="keys">Ctrl+S save · Alt+T terminal · Alt+A / Alt+D switch tabs · Alt+W close tab</div>
            <div className="keys">Alt+1 Outlook · Alt+2 Calendar · Alt+3 Teams · Alt+Q / Alt+E switch project</div>
          </div>
        )}
        {activePath && placeholder && <div className="editor-empty">{placeholder}</div>}
      </div>
    </div>
  );
}
