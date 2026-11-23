// Code-intelligence endpoints: file listing (Ctrl+O), text search (Ctrl+Shift+F),
// TypeScript project loading (cross-file IntelliSense in Monaco), and ESLint.
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Directories never worth walking (when git isn't there to apply .gitignore).
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.cache',
  '.turbo', '.venv', 'venv', '__pycache__', '.idea', '.vs', 'target', 'bin', 'obj',
  'AppData', 'Application Data', 'Local Settings', '$Recycle.Bin',
]);
const LIST_CAP = 25000;
const LIST_TIME_MS = 4000;

// ---- file listing --------------------------------------------------------------
// git repo → `git ls-files` (tracked + untracked, .gitignore respected); else a capped walk.
const listCache = new Map(); // root -> { at, files, truncated }

async function walk(root) {
  const files = [];
  const started = Date.now();
  let truncated = false;
  const stack = [''];
  while (stack.length) {
    if (files.length >= LIST_CAP || Date.now() - started > LIST_TIME_MS) {
      truncated = true;
      break;
    }
    const rel = stack.pop();
    let ents;
    try {
      ents = await fs.readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue; // EPERM etc.
    }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) stack.push(r);
      } else if (e.isFile()) files.push(r);
    }
  }
  return { files, truncated };
}

export async function listFiles(root, git) {
  const hit = listCache.get(root);
  if (hit && Date.now() - hit.at < 15000) return hit;
  let result;
  try {
    // Scoped to `root` even when it's a subfolder of a bigger repo.
    const out = await git(root, ['ls-files', '-co', '--exclude-standard', '-z', '--', '.']);
    let files = out.split('\0').filter(Boolean);
    const truncated = files.length > LIST_CAP;
    if (truncated) files = files.slice(0, LIST_CAP);
    result = { files, truncated };
  } catch {
    result = await walk(root);
  }
  result.at = Date.now();
  listCache.set(root, result);
  return result;
}

// ---- search ------------------------------------------------------------------------
const MAX_FILE = 1024 * 1024;
const MAX_MATCHES = 2000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function search({ roots, query, regex, caseSensitive, wholeWord, include }, git) {
  let src = regex ? query : escapeRe(query);
  if (wholeWord) src = `\\b(?:${src})\\b`;
  let re;
  try {
    re = new RegExp(src, caseSensitive ? 'g' : 'gi');
  } catch (e) {
    const err = new Error(`Invalid regex: ${e.message}`);
    err.status = 400;
    throw err;
  }
  const incRe = include ? globToRe(include) : null;
  const results = [];
  let total = 0;
  let truncated = false;
  const started = Date.now();
  // Nested projects (C:\Users and C:\Users\me\repo): most specific root first, each file once.
  const ordered = [...roots].sort((a, b) => b.length - a.length);
  const seen = new Set();
  for (const root of ordered) {
    const { files } = await listFiles(root, git);
    for (const rel of files) {
      if (total >= MAX_MATCHES || Date.now() - started > 15000) {
        truncated = true;
        break;
      }
      if (incRe && !incRe.test(rel)) continue;
      const full = path.join(root, rel);
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      let buf;
      try {
        const st = await fs.stat(full);
        if (st.size > MAX_FILE) continue;
        buf = await fs.readFile(full);
      } catch {
        continue;
      }
      if (buf.subarray(0, 8000).includes(0)) continue; // binary
      const text = buf.toString('utf8');
      re.lastIndex = 0;
      if (!re.test(text)) continue;
      const matches = [];
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && total < MAX_MATCHES; i++) {
        const line = lines[i];
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line))) {
          if (m[0].length === 0) {
            re.lastIndex++;
            continue;
          }
          // Trim very long lines around the match for the preview.
          const start = Math.max(0, m.index - 60);
          matches.push({
            line: i + 1,
            col: m.index + 1,
            len: m[0].length,
            preview: line.slice(start, start + 220),
            previewOffset: m.index - start,
          });
          total++;
          if (total >= MAX_MATCHES) break;
        }
      }
      results.push({ root, rel, path: full, matches });
    }
  }
  return { results, total, truncated };
}

function globToRe(glob) {
  // Comma-separated globs: "*.js, src/**" — matched against the relative path (forward slashes).
  const parts = glob.split(',').map((g) => g.trim()).filter(Boolean);
  const res = parts.map((g) => {
    let s = '';
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === '*') {
        if (g[i + 1] === '*') {
          s += '.*';
          i++;
          if (g[i + 1] === '/') i++;
        } else s += '[^/]*';
      } else if (c === '?') s += '[^/]';
      else s += escapeRe(c);
    }
    // No slash in the glob → match the file name anywhere.
    return g.includes('/') ? `^${s}$` : `(^|/)${s}$`;
  });
  return new RegExp(res.join('|'), 'i');
}

// ---- TypeScript project loading -----------------------------------------------------
const CODE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const SRC_CAP = { files: 3000, bytes: 12 * 1024 * 1024, perFile: 1024 * 1024 };
const LIB_CAP = { bytes: 30 * 1024 * 1024, perPackage: 6 * 1024 * 1024 };

// tsconfig/jsconfig are JSONC: strip comments + trailing commas.
function parseJsonc(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

// Resolve a config incl. "extends" chains (relative files and packages like @tsconfig/node20).
async function readConfig(file, depth = 0) {
  const cfg = parseJsonc(await fs.readFile(file, 'utf8'));
  let base = {};
  const exts = cfg.extends ? (Array.isArray(cfg.extends) ? cfg.extends : [cfg.extends]) : [];
  for (const ext of exts) {
    if (depth > 5) break;
    let target;
    try {
      if (ext.startsWith('.') || path.isAbsolute(ext)) target = path.resolve(path.dirname(file), ext);
      else target = createRequire(file).resolve(ext.endsWith('.json') ? ext : `${ext}`);
      if (!target.endsWith('.json') && !fsSync.existsSync(target)) target += '.json';
      const parent = await readConfig(target, depth + 1);
      // Relative paths in the parent are relative to the parent file.
      const pco = parent.compilerOptions || {};
      if (pco.baseUrl) pco.baseUrl = path.resolve(path.dirname(target), pco.baseUrl);
      base = { ...base, ...parent, compilerOptions: { ...base.compilerOptions, ...pco } };
    } catch { /* unresolvable extends: ignore */ }
  }
  return { ...base, ...cfg, compilerOptions: { ...(base.compilerOptions || {}), ...(cfg.compilerOptions || {}) } };
}

async function collectSources(root, git) {
  const { files } = await listFiles(root, git);
  const out = [];
  let bytes = 0;
  for (const rel of files) {
    if (out.length >= SRC_CAP.files || bytes >= SRC_CAP.bytes) break;
    if (!CODE_EXT.test(rel) || rel.split('/').some((s) => SKIP_DIRS.has(s))) continue;
    const full = path.join(root, rel);
    try {
      const st = await fs.stat(full);
      if (st.size > SRC_CAP.perFile) continue;
      const content = await fs.readFile(full, 'utf8');
      bytes += content.length;
      out.push({ path: full, content });
    } catch { /* gone */ }
  }
  return out;
}

// Type definitions from node_modules: every package the project depends on (and theirs,
// transitively), shipping package.json + all .d.ts files, plus everything in @types.
async function collectLibs(root) {
  const nm = path.join(root, 'node_modules');
  if (!fsSync.existsSync(nm)) return [];
  const libs = [];
  let bytes = 0;
  const seen = new Set();
  const queue = [];
  const enqueueDeps = (pkg) => {
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const d of Object.keys(pkg?.[k] || {})) queue.push(d);
  };
  try {
    enqueueDeps(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')));
  } catch { /* no package.json */ }
  try {
    for (const d of await fs.readdir(path.join(nm, '@types'))) queue.push(`@types/${d}`);
  } catch { /* no @types */ }

  const addDts = async (dir, budget) => {
    let used = 0;
    const stack = [dir];
    while (stack.length && used < budget) {
      const d = stack.pop();
      let ents;
      try {
        ents = await fs.readdir(d, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of ents) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== 'node_modules' && !e.name.startsWith('.')) stack.push(full);
        } else if (/\.d\.(ts|mts|cts)$/.test(e.name) || e.name === 'package.json') {
          // package.json files (incl. nested ones) drive "types"/"exports" resolution.
          try {
            const content = await fs.readFile(full, 'utf8');
            used += content.length;
            libs.push({ path: full, content });
          } catch { /* skip */ }
        }
      }
    }
    return used;
  };

  while (queue.length && bytes < LIB_CAP.bytes) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const dir = path.join(nm, ...name.split('/'));
    let pkg;
    try {
      pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      continue; // not installed
    }
    bytes += await addDts(dir, Math.min(LIB_CAP.perPackage, LIB_CAP.bytes - bytes));
    // Follow runtime deps so e.g. @types/react → csstype resolves. Also the package's own @types twin.
    for (const d of Object.keys(pkg.dependencies || {})) queue.push(d);
    if (!name.startsWith('@types/')) queue.push(`@types/${name.replace(/^@([^/]+)\//, '$1__')}`);
  }
  return libs;
}

export async function loadTsProject(root, git) {
  const has = (f) => fsSync.existsSync(path.join(root, f));
  const configFile = ['tsconfig.json', 'jsconfig.json'].find(has) || null;
  const isCode = configFile || has('package.json');
  if (!isCode) return { isCode: false };
  let config = null;
  let configError = null;
  if (configFile) {
    try {
      config = await readConfig(path.join(root, configFile));
      // Solution-style tsconfig ({ files: [], references: [...] }): use the first referenced app config.
      if (Array.isArray(config.references) && config.files?.length === 0) {
        for (const ref of config.references) {
          let p = path.resolve(root, ref.path);
          if (!p.endsWith('.json')) p = path.join(p, 'tsconfig.json');
          try {
            const sub = await readConfig(p);
            config = { ...sub, compilerOptions: { ...sub.compilerOptions } };
            break;
          } catch { /* try next */ }
        }
      }
    } catch (e) {
      configError = `${configFile}: ${e.message}`;
    }
  }
  let pkgType = null;
  try {
    pkgType = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).type || null;
  } catch { /* none */ }
  const [sources, libs] = await Promise.all([collectSources(root, git), collectLibs(root)]);
  return { isCode: true, root, configFile, config, configError, pkgType, sources, libs };
}

// ---- ESLint ---------------------------------------------------------------------------
// Uses the project's own ESLint + config when it has one; otherwise PET IDE's built-in
// fallback (JS/JSX only): eslint:recommended + react-hooks + browser/node globals.
const FLAT_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts'];
const LEGACY_CONFIGS = ['.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yaml', '.eslintrc.yml'];
const linters = new Map(); // root -> Promise<{ eslint, source }>

async function makeBuiltin(root) {
  const { ESLint } = await import('eslint');
  const js = (await import('@eslint/js')).default;
  const globals = (await import('globals')).default;
  const reactHooks = (await import('eslint-plugin-react-hooks')).default;
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true, // ignore any config on disk
    overrideConfig: [
      js.configs.recommended,
      {
        files: ['**/*.{js,jsx,mjs,cjs}'],
        plugins: { 'react-hooks': reactHooks },
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
          parserOptions: { ecmaFeatures: { jsx: true } },
          globals: { ...globals.browser, ...globals.node, ...globals.es2024 },
        },
        linterOptions: { reportUnusedDisableDirectives: 'warn' },
        rules: {
          // Components used only in JSX look unused without eslint-plugin-react → ignore Capitalized names.
          'no-unused-vars': ['warn', { varsIgnorePattern: '^[A-Z_]', args: 'none', caughtErrors: 'none' }],
          'no-empty': ['warn', { allowEmptyCatch: true }],
          'react-hooks/rules-of-hooks': 'error',
          'react-hooks/exhaustive-deps': 'warn',
        },
      },
      { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } },
    ],
  });
  return { eslint, source: 'built-in' };
}

async function makeProjectLinter(root) {
  const has = (f) => fsSync.existsSync(path.join(root, f));
  const flat = FLAT_CONFIGS.some(has);
  const legacy = !flat && LEGACY_CONFIGS.some(has);
  if (!flat && !legacy) return null;
  let modPath;
  try {
    modPath = createRequire(path.join(root, 'package.json')).resolve('eslint');
  } catch {
    return null; // config but ESLint not installed in the project
  }
  const mod = await import(pathToFileURL(modPath).href);
  const lib = mod.ESLint ? mod : mod.default;
  let eslint;
  if (lib.loadESLint) {
    const ESLintClass = await lib.loadESLint({ useFlatConfig: flat, cwd: root });
    eslint = new ESLintClass({ cwd: root });
  } else eslint = new lib.ESLint({ cwd: root });
  return { eslint, source: 'project' };
}

function getLinter(root) {
  if (!linters.has(root)) {
    linters.set(
      root,
      (async () => {
        try {
          const own = await makeProjectLinter(root);
          if (own) return own;
        } catch (e) {
          return { error: `Project ESLint failed to load: ${e.message}` };
        }
        return makeBuiltin(root);
      })(),
    );
  }
  return linters.get(root);
}

export async function lint({ root, file, text }) {
  const base = path.basename(file);
  // Editing an ESLint config (or package.json) → rebuild the linter next time.
  if (FLAT_CONFIGS.includes(base) || LEGACY_CONFIGS.includes(base) || base === 'package.json') linters.delete(root);
  const l = await getLinter(root);
  if (l.error) return { source: null, error: l.error, messages: [] };
  const isJs = /\.(js|jsx|mjs|cjs)$/i.test(file);
  if (l.source === 'built-in' && !isJs) return { source: null, messages: [] }; // fallback can't parse TS
  if (await l.eslint.isPathIgnored(file)) return { source: l.source, ignored: true, messages: [] };
  const [r] = await l.eslint.lintText(text, { filePath: file });
  return {
    source: l.source,
    messages: (r?.messages || []).map((m) => ({
      line: m.line || 1,
      column: m.column || 1,
      endLine: m.endLine,
      endColumn: m.endColumn,
      severity: m.severity, // 1 warn, 2 error
      message: m.message,
      ruleId: m.ruleId,
    })),
  };
}
