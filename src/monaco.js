import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

self.MonacoEnvironment = {
  getWorker(_id, label) {
    if (label === 'json') return new JsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    return new EditorWorker();
  },
};

monaco.editor.defineTheme('net-navi', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  // Transparent so the glass panel + background image show through.
  colors: {
    'editor.background': '#00000000',
    'editorGutter.background': '#00000000',
    'minimap.background': '#00000040',
    'editorOverviewRuler.background': '#00000000',
    'editorStickyScroll.background': '#0a1424e6',
    'editorLineNumber.foreground': '#6f93bd',
    'editorLineNumber.activeForeground': '#a8e6ff',
    'editor.lineHighlightBackground': '#4fc3ff1a',
    'editor.lineHighlightBorder': '#00000000',
    'editorCursor.foreground': '#7fd8ff',
    // Diff view (VS Code-like green/red, a bit stronger to read over the glass)
    'diffEditor.insertedLineBackground': '#3fb95030',
    'diffEditor.insertedTextBackground': '#3fb95070',
    'diffEditor.removedLineBackground': '#f8514930',
    'diffEditor.removedTextBackground': '#f8514970',
    'diffEditorGutter.insertedLineBackground': '#3fb95050',
    'diffEditorGutter.removedLineBackground': '#f8514950',
    'diffEditor.diagonalFill': '#4fc3ff20',
    'diffEditor.border': '#1d3a5f',
  },
});

export default monaco;
