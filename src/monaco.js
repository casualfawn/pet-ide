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

// Dark theme in the app's palette (charcoal neutrals, Lilly red accent). Solid backgrounds.
monaco.editor.defineTheme('workbench-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#1c1c1c',
    'editorGutter.background': '#1c1c1c',
    'minimap.background': '#1c1c1c',
    'editorOverviewRuler.background': '#1c1c1c',
    'editorStickyScroll.background': '#222222',
    'editorLineNumber.foreground': '#5f5f5f',
    'editorLineNumber.activeForeground': '#d0d0d0',
    'editor.lineHighlightBackground': '#ffffff0a',
    'editor.lineHighlightBorder': '#00000000',
    'editorCursor.foreground': '#ff413b',
    'editor.selectionBackground': '#ff413b38',
    'editor.inactiveSelectionBackground': '#ff413b1f',
    'editorWidget.background': '#262626',
    'editorWidget.border': '#494949',
    'editorSuggestWidget.background': '#262626',
    'editorSuggestWidget.border': '#494949',
    'editorSuggestWidget.selectedBackground': '#3a3a3a',
    'focusBorder': '#ff413b99',
    'scrollbarSlider.background': '#ffffff1a',
    'scrollbarSlider.hoverBackground': '#ffffff2a',
    // Diff view (VS Code-like green/red)
    'diffEditor.insertedLineBackground': '#3fb95026',
    'diffEditor.insertedTextBackground': '#3fb95060',
    'diffEditor.removedLineBackground': '#f8514926',
    'diffEditor.removedTextBackground': '#f8514960',
    'diffEditorGutter.insertedLineBackground': '#3fb95040',
    'diffEditorGutter.removedLineBackground': '#f8514940',
    'diffEditor.diagonalFill': '#ffffff14',
    'diffEditor.border': '#494949',
  },
});

export default monaco;
