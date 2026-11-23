// Project-wide code intelligence for Monaco's TypeScript/JavaScript engine.
//
// Every code project in the workspace (has tsconfig/jsconfig/package.json) gets its source files
// and node_modules type definitions registered as "extra libs" in both the TS and JS language
// services. Open tabs are live models, which take precedence over the extra-lib copy, so unsaved
// edits are always what the engine sees. That gives cross-file go-to-definition, references,
// hover types, auto-imports and errors.
//
// Compiler options come from the project's tsconfig.json / jsconfig.json (incl. "extends"); with
// no config, a sensible modern default is used (ESM, bundler resolution, JSX, DOM + ES2023).
import monaco from './monaco.js';
import { api } from './api.js';

const tsApi = monaco.typescript;
const DEFAULTS = [tsApi.typescriptDefaults, tsApi.javascriptDefaults];

// String → enum maps for tsconfig values (TypeScript's numeric enum values).
const TARGET = { es3: 0, es5: 1, es6: 2, es2015: 2, es2016: 3, es2017: 4, es2018: 5, es2019: 6, es2020: 7, es2021: 8, es2022: 9, es2023: 10, es2024: 11, esnext: 99 };
const MODULE = { none: 0, commonjs: 1, amd: 2, umd: 3, system: 4, es6: 5, es2015: 5, es2020: 6, es2022: 7, esnext: 99, node16: 100, node18: 101, nodenext: 199, preserve: 200 };
const RESOLUTION = { classic: 1, node: 2, node10: 2, nodejs: 2, node16: 3, nodenext: 99, bundler: 100 };
const JSX = { preserve: 1, react: 2, 'react-native': 3, 'react-jsx': 4, 'react-jsxdev': 5 };

const BASE_DEFAULT = {
  target: 'es2022',
  module: 'esnext',
  moduleResolution: 'bundler',
  jsx: 'react-jsx',
  lib: ['es2023', 'dom', 'dom.iterable'],
  allowJs: true,
  checkJs: false,
  strict: false,
  esModuleInterop: true,
  allowSyntheticDefaultImports: true,
  resolveJsonModule: true,
  skipLibCheck: true,
  isolatedModules: true,
};

const toUri = (p) => monaco.Uri.file(p).toString();

// Monaco gives "c:\…" (lowercase drive); the rest of the app uses "C:\…".
export const uriToPath = (uri) => {
  const p = uri.fsPath;
  return /^[a-z]:/.test(p) ? p[0].toUpperCase() + p.slice(1) : p;
};

function convertOptions(co, root) {
  const out = { ...co };
  const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
  if (typeof out.target === 'string') out.target = TARGET[lower(out.target)] ?? 99;
  if (typeof out.module === 'string') out.module = MODULE[lower(out.module)] ?? 99;
  if (typeof out.moduleResolution === 'string') out.moduleResolution = RESOLUTION[lower(out.moduleResolution)] ?? 100;
  if (typeof out.jsx === 'string') out.jsx = JSX[lower(out.jsx)] ?? 4;
  if (Array.isArray(out.lib)) out.lib = out.lib.map((l) => `lib.${String(l).toLowerCase()}.d.ts`);
  // Paths must be in the same URI space as the files.
  const base = out.baseUrl ? (/^[a-zA-Z]:|^\//.test(out.baseUrl) ? out.baseUrl : `${root}\\${out.baseUrl}`) : root;
  if (out.baseUrl || out.paths) out.baseUrl = toUri(base);
  if (Array.isArray(out.typeRoots)) delete out.typeRoots;
  for (const k of ['outDir', 'rootDir', 'declarationDir', 'tsBuildInfoFile', 'composite', 'incremental', 'noEmit', 'emitDeclarationOnly', 'plugins']) delete out[k];
  // bundler resolution needs ESM-ish module kind.
  if (out.moduleResolution === 100 && ![99, 6, 7, 200].includes(out.module)) out.module = 99;
  return { ...out, allowNonTsExtensions: true };
}

// ---- state -----------------------------------------------------------------------------
const projects = new Map(); // root -> { libs: {uri: content}, options, info }
let activeRoot = null;
const listeners = new Set();
const status = { loading: new Set(), loaded: new Map() }; // root -> summary
export const onStatus = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn(getStatus()));
export const getStatus = () => ({ loading: [...status.loading], loaded: Object.fromEntries(status.loaded), active: activeRoot });

// Bundler-style imports (CSS, assets, Vite ?worker/?raw/?url) so they don't show as missing modules.
const AMBIENT = `
declare module '*.css'; declare module '*.scss'; declare module '*.less';
declare module '*.module.css' { const classes: Record<string, string>; export default classes; }
declare module '*.png' { const src: string; export default src; }
declare module '*.jpg' { const src: string; export default src; }
declare module '*.jpeg' { const src: string; export default src; }
declare module '*.gif' { const src: string; export default src; }
declare module '*.svg' { const src: string; export default src; }
declare module '*.webp' { const src: string; export default src; }
declare module '*.woff2' { const src: string; export default src; }
declare module '*?worker' { const W: { new (): Worker }; export default W; }
declare module '*?raw' { const text: string; export default text; }
declare module '*?url' { const src: string; export default src; }
interface ImportMeta { readonly env: Record<string, any>; readonly hot?: any; glob(p: string, o?: any): Record<string, any>; }
`;
const AMBIENT_URI = 'file:///__pet-ide__/ambient.d.ts';

let pushTimer = null;
function pushLibs() {
  // One setExtraLibs call restarts the workers once (cheap compared to many addExtraLib calls).
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const libs = [{ filePath: AMBIENT_URI, content: AMBIENT }];
    for (const p of projects.values()) for (const [filePath, content] of Object.entries(p.libs)) libs.push({ filePath, content });
    for (const d of DEFAULTS) d.setExtraLibs(libs);
  }, 50);
}

function applyOptions() {
  const p = activeRoot && projects.get(activeRoot);
  const options = p ? p.options : convertOptions(BASE_DEFAULT, 'C:\\');
  for (const d of DEFAULTS) {
    d.setCompilerOptions(options);
    d.setDiagnosticsOptions({
      noSemanticValidation: false,
      noSyntaxValidation: false,
      // 7016: "could not find a declaration file for module" (untyped npm packages) — just noise.
      diagnosticCodesToIgnore: [7016],
    });
    d.setEagerModelSync(true);
  }
}

export async function loadProject(root, { notify } = {}) {
  if (projects.has(root) || status.loading.has(root)) return;
  status.loading.add(root);
  emit();
  try {
    const r = await api.tsProject(root);
    if (!r.isCode) {
      status.loaded.set(root, { isCode: false });
      return;
    }
    const libs = {};
    for (const f of r.libs) libs[toUri(f.path)] = f.content;
    for (const f of r.sources) libs[toUri(f.path)] = f.content;
    const co = r.config?.compilerOptions ? { ...BASE_DEFAULT, ...r.config.compilerOptions } : { ...BASE_DEFAULT };
    if (r.configFile === 'jsconfig.json') co.allowJs = true;
    const options = convertOptions(co, root);
    projects.set(root, { libs, options });
    status.loaded.set(root, {
      isCode: true,
      config: r.configFile || 'default (no tsconfig/jsconfig)',
      sources: r.sources.length,
      typeFiles: r.libs.length,
    });
    if (r.configError) notify?.('warning', 'Could not read project config', r.configError);
    pushLibs();
    if (root === activeRoot) applyOptions();
  } catch (e) {
    notify?.('error', 'Code intelligence failed to load', `${root}\n${e.message}`);
  } finally {
    status.loading.delete(root);
    emit();
  }
}

export function unloadProject(root) {
  if (!projects.delete(root)) return;
  status.loaded.delete(root);
  pushLibs();
  emit();
}

// Compiler options follow the project you're working in.
export function setActiveProject(root) {
  if (activeRoot === root) return;
  activeRoot = root;
  applyOptions();
  emit();
}

// A file was saved: refresh its extra-lib copy (used when its tab is closed). Batched.
let savedTimer = null;
export function fileSaved(path, content) {
  const uri = toUri(path);
  let changed = false;
  for (const p of projects.values()) {
    if (uri in p.libs && p.libs[uri] !== content) {
      p.libs[uri] = content;
      changed = true;
    }
  }
  if (!changed) return;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(pushLibs, 3000);
}

// Language id for a path (models Monaco creates from extra libs are always "typescript").
export function languageFor(path) {
  if (/\.(jsx?|mjs|cjs)$/i.test(path)) return 'javascript';
  if (/\.(tsx?|mts|cts)$/i.test(path)) return 'typescript';
  return null;
}

applyOptions();
pushLibs();
