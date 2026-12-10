import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';

/**
 * Static analysis of a source repository — any language.
 *
 * Depth varies by language:
 *  - JavaScript/TypeScript: full analysis — components, API-client calls,
 *    Express routes, imports/exports, SQL, env vars.
 *  - Python: imports, functions/classes, Flask/FastAPI routes, SQL, env vars.
 *  - Everything else (Go, Java, Ruby, PHP, C#, Rust, SQL files, configs):
 *    structural indexing — files, line counts, SQL statements, env vars.
 *
 * Everything extracted keeps its file and line so claims can be verified.
 */

const LANG_BY_EXT = {
  '.js': 'js', '.jsx': 'js', '.ts': 'js', '.tsx': 'js', '.mjs': 'js', '.cjs': 'js',
  '.py': 'python',
  '.go': 'go', '.java': 'jvm', '.kt': 'jvm', '.rb': 'ruby', '.php': 'php',
  '.cs': 'csharp', '.rs': 'rust', '.c': 'c', '.h': 'c', '.cpp': 'c', '.hpp': 'c', '.cc': 'c',
  '.sql': 'sql', '.html': 'web', '.css': 'web', '.vue': 'web', '.svelte': 'web',
  '.md': 'doc', '.yml': 'config', '.yaml': 'config', '.toml': 'config',
};
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '__pycache__', '.venv', 'venv', 'target', 'vendor', '.next',
  'site-packages', 'dist-packages', '__MACOSX', '.mypy_cache', '.pytest_cache', '.turbo', '.cache']);
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock)$/;

export function indexRepo(repoDir, repoName) {
  const pkg = readJsonSafe(path.join(repoDir, 'package.json'));
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const markers = readMarkerFiles(repoDir);

  const MAX_FILE_BYTES = 512 * 1024;
  const MAX_FILES = 2000;
  const files = [];
  // Never index SystemAtlas's own runtime data dir (extracted zips, uploads)
  // from an outer repo — e.g. connecting this project's folder as a source
  // would otherwise duplicate every extracted repo inside it.
  const dataDirAbs = path.resolve(DATA_DIR);
  const repoInsideDataDir = path.resolve(repoDir).startsWith(dataDirAbs);
  walk(repoDir, (absPath) => {
    if (files.length >= MAX_FILES) return;
    if (!repoInsideDataDir && path.resolve(absPath).startsWith(dataDirAbs)) return;
    const relPath = path.relative(repoDir, absPath).split(path.sep).join('/');
    const lang = LANG_BY_EXT[path.extname(absPath).toLowerCase()];
    if (!lang || SKIP_FILES.test(relPath)) return;
    if (fs.statSync(absPath).size > MAX_FILE_BYTES) return;
    const source = fs.readFileSync(absPath, 'utf8');
    files.push(analyzeFile(relPath, source, repoName, lang));
  });

  // Resolve Python module imports to in-repo file paths (second pass).
  resolvePythonImports(files);

  const stack = detectStack(deps, markers, files);
  const kind = detectKind(deps, markers, files);

  const repo = {
    name: repoName,
    dir: repoDir,
    kind,
    stack,
    description: pkg?.description || '',
    version: pkg?.version || '',
    dependencies: Object.keys(pkg?.dependencies || {}).concat(markers.pythonDeps || []),
    files,
    entryPoints: findEntryPoints(files, pkg, kind),
    apiClientFunctions: [],
    endpoints: [],
    sqlStatements: files.flatMap((f) => f.sql.map((s) => ({ ...s, file: f.path }))),
    envVars: collectEnvVars(files),
  };

  // HTTP clients: JS fetch/axios in frontends, Python requests/httpx anywhere
  // (a Python "frontend" like Streamlit lives inside backend-kind repos too).
  repo.apiClientFunctions = [
    ...(kind === 'frontend' ? extractApiClientFunctions(files) : []),
    ...extractPythonApiCalls(files),
  ];
  repo.endpoints = [...extractExpressEndpoints(files), ...extractPythonEndpoints(files)];
  if (repo.endpoints.length && repo.kind === 'service') repo.kind = 'backend';

  return repo;
}

// ---------------------------------------------------------------- file level

function analyzeFile(relPath, source, repoName, lang) {
  const base = {
    path: relPath,
    repo: repoName,
    lang,
    loc: source.split('\n').length,
    imports: [],
    exportedFunctions: [],
    isComponent: false,
    envVars: [],
    sql: [],
    calls: [],
    source,
  };
  if (lang === 'js') return { ...base, ...analyzeJs(source) };
  if (lang === 'python') return { ...base, ...analyzePython(source) };
  return { ...base, ...analyzeGeneric(source, lang) };
}

// ------------------------------------------------------------------ JS / TS

function analyzeJs(source) {
  const imports = [];
  const importRe = /import\s+(?:([\w$]+)\s*,\s*)?(?:\{([^}]*)\}|([\w$]+))?\s*from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(source)) !== null) {
    const named = (m[2] || '')
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/).pop())
      .filter(Boolean);
    imports.push({ default: m[1] || m[3] || null, named, from: m[4], line: lineOf(source, m.index) });
  }

  const exportedFunctions = [];
  const exportRe = /export\s+(default\s+)?(?:async\s+)?function\s+([\w$]+)/g;
  while ((m = exportRe.exec(source)) !== null) {
    exportedFunctions.push({ name: m[2], line: lineOf(source, m.index), isDefault: Boolean(m[1]) });
  }
  const exportConstRe = /export\s+(?:const|let)\s+([\w$]+)\s*=/g;
  while ((m = exportConstRe.exec(source)) !== null) {
    exportedFunctions.push({ name: m[1], line: lineOf(source, m.index), isDefault: false });
  }

  const isComponent =
    exportedFunctions.some((f) => /^[A-Z]/.test(f.name)) && /<[A-Za-z]/.test(source);

  const envVars = matchAll(source, /(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)/g);

  const sql = extractSqlFromStrings(source, [/`([^`]*)`/g]);

  const calls = [];
  for (const imp of imports) {
    if (!imp.from.startsWith('.')) continue;
    for (const name of [...imp.named, ...(imp.default ? [imp.default] : [])]) {
      const idx = source.search(new RegExp(`\\b${escapeRe(name)}\\s*\\(`));
      const jsxIdx = source.search(new RegExp(`<${escapeRe(name)}[\\s/>]`));
      if (idx !== -1 || jsxIdx !== -1) {
        const useIdx = idx !== -1 ? idx : jsxIdx;
        calls.push({ name, from: imp.from, line: lineOf(source, useIdx), usage: idx !== -1 ? 'call' : 'jsx' });
      }
    }
  }

  return { imports, exportedFunctions, isComponent, envVars, sql, calls };
}

// ------------------------------------------------------------------- Python

function analyzePython(source) {
  const imports = [];
  let m;
  const fromRe = /^from\s+([\w.]+)\s+import\s+(.+)$/gm;
  while ((m = fromRe.exec(source)) !== null) {
    const named = m[2]
      .replace(/[()]/g, '')
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/)[0])
      .filter((s) => s && s !== '*');
    imports.push({ default: null, named, from: m[1], pythonModule: true, line: lineOf(source, m.index) });
  }
  const importRe = /^import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/gm;
  while ((m = importRe.exec(source)) !== null) {
    imports.push({ default: m[2] || m[1].split('.').pop(), named: [], from: m[1], pythonModule: true, line: lineOf(source, m.index) });
  }

  const exportedFunctions = [];
  const defRe = /^(?:async\s+)?def\s+(\w+)\s*\(/gm;
  while ((m = defRe.exec(source)) !== null) {
    exportedFunctions.push({ name: m[1], line: lineOf(source, m.index), isDefault: false });
  }
  const classRe = /^class\s+(\w+)/gm;
  while ((m = classRe.exec(source)) !== null) {
    exportedFunctions.push({ name: m[1], line: lineOf(source, m.index), isDefault: false, isClass: true });
  }

  const envVars = matchAll(
    source,
    /os\.(?:environ(?:\.get)?[[(]|getenv\()\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g
  );

  const sql = extractSqlFromStrings(source, [
    /"""([\s\S]*?)"""/g,
    /'''([\s\S]*?)'''/g,
    /"([^"\n]{15,})"/g,
    /'([^'\n]{15,})'/g,
  ]);

  return { imports, exportedFunctions, envVars, sql, calls: [] };
}

/**
 * Second pass: map Python module imports ("services.order_service", relative
 * ".repo") to in-repo files, so the graph can build call edges. Resolved
 * imports get from='./<path-without-ext>' just like JS relative imports.
 */
function resolvePythonImports(files) {
  const byModulePath = new Map();
  for (const f of files.filter((x) => x.lang === 'python')) {
    byModulePath.set(f.path.replace(/\.py$/, ''), f.path);
    byModulePath.set(f.path.replace(/\/__init__\.py$/, ''), f.path);
  }
  const roots = ['', 'src/', 'app/'];

  for (const file of files.filter((x) => x.lang === 'python')) {
    for (const imp of file.imports) {
      if (!imp.pythonModule) continue;
      let candidates = [];
      const dots = imp.from.match(/^(\.+)(.*)$/);
      if (dots) {
        const up = dots[1].length - 1;
        const baseParts = file.path.split('/').slice(0, -(1 + up));
        const rel = dots[2] ? dots[2].split('.').join('/') : '';
        candidates = [[...baseParts, rel].filter(Boolean).join('/')];
      } else {
        const modPath = imp.from.split('.').join('/');
        candidates = roots.map((r) => r + modPath);
        // Suffix match: `from agent import …` inside backend/ resolves to
        // backend/agent.py even though "backend" isn't a known root.
        for (const [key] of byModulePath) {
          if (key.endsWith(`/${modPath}`) && !candidates.includes(key)) candidates.push(key);
        }
      }
      for (const candidate of candidates) {
        const hit = byModulePath.get(candidate);
        if (hit) {
          // Rewrite as a path relative to the importing file, so the graph's
          // JS-style import resolution works unchanged.
          const target = hit.replace(/\.py$/, '');
          let rel = path.posix.relative(path.posix.dirname(file.path), target);
          if (!rel.startsWith('.')) rel = `./${rel}`;
          imp.from = rel;
          imp.resolvedPython = true;
          break;
        }
      }
    }
    // Call detection for resolved imports (mirrors the JS pass).
    for (const imp of file.imports) {
      if (!imp.resolvedPython) continue;
      for (const name of imp.named) {
        const idx = file.source.search(new RegExp(`\\b${escapeRe(name)}\\s*\\(`));
        if (idx !== -1) {
          file.calls.push({ name, from: imp.from, line: lineOf(file.source, idx), usage: 'call' });
        }
      }
    }
  }
}

/**
 * Python HTTP-client calls: requests/httpx invocations with a literal or
 * f-string URL. Each call becomes an apiClientFunction (named after the
 * enclosing `def`) so the graph can match it to an endpoint by method+path —
 * this is how a Streamlit/CLI frontend gets consumer edges.
 */
function extractPythonApiCalls(files) {
  const fns = [];
  const seen = new Set();
  for (const file of files.filter((f) => f.lang === 'python')) {
    let m;
    const callRe = /\b(?:requests|httpx|session|client)\.(get|post|put|patch|delete)\(\s*(?:f?["']([^"']+)["']|([A-Z_][A-Z0-9_]*)\s*\+\s*f?["']([^"']+)["'])/g;
    while ((m = callRe.exec(file.source)) !== null) {
      const rawUrl = m[2] ?? m[4];
      const urlPath = pathFromUrl(rawUrl);
      if (!urlPath) continue;
      const method = m[1].toUpperCase();
      const line = lineOf(file.source, m.index);
      const name = enclosingDef(file.source, m.index) || `${method.toLowerCase()}_${urlPath.split('/').filter(Boolean)[0] || 'root'}`;
      // Dedupe on the NORMALIZED path — "http://host/health" and
      // f"{BASE}/health" are the same call target.
      const key = `${file.path}#${name}#${method} ${normalizePath(urlPath)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fns.push({ name, file: file.path, line, method, path: normalizePath(urlPath), rawPath: urlPath });
    }
  }
  return fns;
}

/** Extract the request path from a URL literal: strips scheme://host and leading {VAR} interpolations. */
function pathFromUrl(url) {
  let s = String(url);
  const scheme = s.match(/^https?:\/\/[^/]+(\/.*)?$/);
  if (scheme) s = scheme[1] || '/';
  s = s.replace(/^\{[^}]*\}/, ''); // f"{BASE_URL}/chat" → "/chat"
  if (!s.startsWith('/')) return null;
  return s.split('?')[0];
}

/** Name of the `def` enclosing a source index (nearest definition above it). */
function enclosingDef(source, index) {
  const before = source.slice(0, index);
  const defs = [...before.matchAll(/^[ \t]*(?:async\s+)?def\s+(\w+)\s*\(/gm)];
  return defs.length ? defs[defs.length - 1][1] : null;
}

// ----------------------------------------------------- generic (other langs)

function analyzeGeneric(source, lang) {
  const exportedFunctions = [];
  let m;
  const fnRes = {
    go: /^func\s+(?:\([^)]*\)\s*)?(\w+)\s*\(/gm,
    ruby: /^\s*def\s+(\w+)/gm,
    rust: /^\s*(?:pub\s+)?fn\s+(\w+)/gm,
    php: /function\s+(\w+)\s*\(/g,
  }[lang];
  if (fnRes) {
    while ((m = fnRes.exec(source)) !== null) {
      exportedFunctions.push({ name: m[1], line: lineOf(source, m.index), isDefault: false });
    }
  }

  const envVars = matchAll(
    source,
    /(?:os\.Getenv|ENV\[|getenv|System\.getenv|Environment\.GetEnvironmentVariable)\(?\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g
  );

  const stringPatterns = lang === 'sql'
    ? [/^([\s\S]+)$/] // the whole file is SQL
    : [/`([^`]*)`/g, /"([^"\n]{15,})"/g];
  const sql = extractSqlFromStrings(source, stringPatterns);

  return { exportedFunctions, envVars, sql };
}

// -------------------------------------------------------- frontend API calls

function extractApiClientFunctions(files) {
  const fns = [];
  for (const file of files.filter((f) => f.lang === 'js')) {
    if (!/fetch\s*\(|axios/.test(file.source) && !/request\s*\(/.test(file.source)) continue;
    for (const fn of file.exportedFunctions) {
      const body = functionBody(file.source, fn.name);
      if (!body) continue;
      const req =
        body.match(/request\s*\(\s*['"](GET|POST|PUT|PATCH|DELETE)['"]\s*,\s*(`[^`]*`|'[^']*'|"[^"]*")/i) ||
        matchFetch(body);
      if (!req) continue;
      const rawPath = req[2].replace(/^[`'"]|[`'"]$/g, '');
      if (!rawPath.includes('/')) continue;
      fns.push({
        name: fn.name,
        file: file.path,
        line: fn.line,
        method: req[1].toUpperCase(),
        path: normalizePath(rawPath),
        rawPath,
      });
    }
  }
  return fns;
}

function matchFetch(body) {
  const m = body.match(/fetch\s*\(\s*(`[^`]*`|'[^']*'|"[^"]*")/);
  if (!m) return null;
  const methodMatch = body.match(/method\s*:\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/i);
  return [m[0], methodMatch ? methodMatch[1] : 'GET', m[1]];
}

// ---------------------------------------------------------- express endpoints

function extractExpressEndpoints(files) {
  const endpoints = [];
  const seenMounts = new Set(); // "file|prefix" — guards cycles and duplicate walks
  const seenEndpoints = new Set();

  // A repo (or monorepo) can contain several express apps — walk each of them.
  const entries = files.filter((f) => f.lang === 'js' && /\bapp\s*=\s*express\s*\(\)/.test(f.source));
  for (const entry of entries) collect(entry, '', [], entry, 1, 0);
  return endpoints;

  function defaultImports(file) {
    const map = new Map();
    for (const imp of file.imports) {
      if (imp.default && imp.from.startsWith('.')) map.set(imp.default, resolveImport(file.path, imp.from));
    }
    return map;
  }

  /** Record this file's own handlers, then follow app.use/router.use mounts recursively. */
  function collect(file, prefix, middleware, mountedFrom, mountLine, depth) {
    const mountKey = `${file.path}|${prefix}`;
    if (depth > 4 || seenMounts.has(mountKey)) return;
    seenMounts.add(mountKey);

    const handlerRe = /\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]*)['"]/g;
    let h;
    while ((h = handlerRe.exec(file.source)) !== null) {
      const subPath = h[2] === '/' ? '' : h[2];
      const line = lineOf(file.source, h.index);
      const key = `${file.path}#${line}#${h[1]} ${normalizePath(`${prefix}${subPath}`)}`;
      if (seenEndpoints.has(key)) continue;
      seenEndpoints.add(key);
      endpoints.push({
        method: h[1].toUpperCase(),
        path: normalizePath(`${prefix}${subPath}`),
        rawPath: `${prefix}${subPath || '/'}`,
        file: file.path,
        line,
        mountFile: mountedFrom.path,
        mountLine,
        middleware,
      });
    }

    // Mounts: app.use('/p', mw…, router) and router.use(subRouter) / router.use('/p', subRouter)
    const imports = defaultImports(file);
    const mountRe = /\b(?:app|router)\.use\s*\(\s*([^)]+)\)/g;
    let m;
    while ((m = mountRe.exec(file.source)) !== null) {
      const args = m[1].split(',').map((s) => s.trim());
      let subPrefix = '';
      if (/^['"]/.test(args[0])) subPrefix = args.shift().slice(1, -1);
      if (!args.length) continue;
      const routerVar = args[args.length - 1];
      const extraMiddleware = args.slice(0, -1);
      const routeFilePath = imports.get(routerVar);
      if (!routeFilePath) continue; // not an imported router (e.g. inline middleware)
      const routeFile = files.find((f) => f.path === routeFilePath || f.path === `${routeFilePath}.js`);
      if (!routeFile) continue;
      collect(routeFile, `${prefix}${subPrefix}`, [...middleware, ...extraMiddleware], file, lineOf(file.source, m.index), depth + 1);
    }
  }
}

// ----------------------------------------------------------- python endpoints

/** Flask (@app.route) and FastAPI-style (@app.get / @router.post) routes. */
function extractPythonEndpoints(files) {
  const endpoints = [];
  for (const file of files.filter((f) => f.lang === 'python')) {
    let m;
    const verbRe = /@(\w+)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g;
    while ((m = verbRe.exec(file.source)) !== null) {
      endpoints.push(pyEndpoint(m[2].toUpperCase(), m[3], file, m.index));
    }
    const routeRe = /@(\w+)\.route\(\s*['"]([^'"]+)['"]\s*(?:,\s*methods\s*=\s*\[([^\]]*)\])?/g;
    while ((m = routeRe.exec(file.source)) !== null) {
      const methods = m[3]
        ? m[3].split(',').map((s) => s.trim().replace(/['"]/g, '').toUpperCase()).filter(Boolean)
        : ['GET'];
      for (const method of methods) {
        endpoints.push(pyEndpoint(method, m[2], file, m.index));
      }
    }
  }
  return endpoints;
}

function pyEndpoint(method, rawPath, file, index) {
  return {
    method,
    path: normalizePath(rawPath),
    rawPath,
    file: file.path,
    line: lineOf(file.source, index),
    middleware: [],
  };
}

// ----------------------------------------------------------------- SQL parse

/** Scan string literals (per-language patterns) for SQL statements. */
function extractSqlFromStrings(source, patterns) {
  const sql = [];
  const seen = new Set();
  for (const re of patterns) {
    let m;
    while ((m = re.exec(source)) !== null) {
      const text = m[1];
      if (!/\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE)\b/i.test(text || '')) {
        if (!re.global) break;
        continue;
      }
      const statement = text.replace(/\s+/g, ' ').trim();
      if (!seen.has(statement)) {
        seen.add(statement);
        sql.push({
          statement,
          operation: statement.match(/\b(SELECT|INSERT|UPDATE|DELETE|CREATE)\b/i)?.[1].toUpperCase() || 'SELECT',
          line: lineOf(source, m.index),
          ...extractSqlTargets(text),
        });
      }
      if (!re.global) break;
    }
    re.lastIndex = 0;
  }
  return sql;
}

export function extractSqlTargets(sqlText) {
  const sql = sqlText.replace(/\s+/g, ' ');
  const tables = [];
  const aliases = new Map();

  const fromJoinRe = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi;
  let m;
  while ((m = fromJoinRe.exec(sql)) !== null) {
    const table = m[1];
    const alias = m[2];
    if (/^(SELECT|WHERE|SET|VALUES|ON|AND|OR|ORDER|GROUP|LEFT|RIGHT|INNER|OUTER|JOIN)$/i.test(table)) continue;
    if (!tables.includes(table)) tables.push(table);
    aliases.set(table, table);
    if (alias && !/^(ON|SET|WHERE|VALUES|LEFT|RIGHT|INNER|JOIN|ORDER|GROUP)$/i.test(alias)) {
      aliases.set(alias, table);
    }
  }

  const columns = new Set();
  const qualifiedRe = /\b(\w+)\.(\w+)\b/g;
  while ((m = qualifiedRe.exec(sql)) !== null) {
    const table = aliases.get(m[1]);
    if (table) columns.add(`${table}.${m[2]}`);
  }

  const insertCols = sql.match(/INSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)/i);
  if (insertCols) {
    for (const col of insertCols[2].split(',')) columns.add(`${insertCols[1]}.${col.trim()}`);
  }
  const updateSet = sql.match(/UPDATE\s+(\w+)\s+SET\s+(.*?)(?:\bWHERE\b|$)/i);
  if (updateSet) {
    for (const assign of updateSet[2].split(',')) {
      const col = assign.trim().match(/^(\w+)\s*=/);
      if (col) columns.add(`${updateSet[1]}.${col[1]}`);
    }
  }
  if (tables.length === 1) {
    const selectList = sql.match(/SELECT\s+(.*?)\s+FROM\b/i);
    if (selectList && !selectList[1].includes('*')) {
      for (const part of selectList[1].split(',')) {
        const bare = part.trim().match(/^(\w+)(?:\s+AS\s+\w+)?$/i);
        if (bare && !/^(SUM|COUNT|AVG|MIN|MAX|DISTINCT)$/i.test(bare[1])) {
          columns.add(`${tables[0]}.${bare[1]}`);
        }
      }
    }
  }

  return { tables, columns: [...columns] };
}

// ------------------------------------------------------------------- helpers

function walk(dir, onFile) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), onFile);
    } else if (!entry.name.startsWith('._') && entry.name !== '.DS_Store') { // macOS metadata, never source
      onFile(path.join(dir, entry.name));
    }
  }
}

function readMarkerFiles(repoDir) {
  const markers = { pythonDeps: [] };
  const read = (f) => {
    try { return fs.readFileSync(path.join(repoDir, f), 'utf8'); } catch { return null; }
  };
  markers.requirements = read('requirements.txt');
  markers.pyproject = read('pyproject.toml');
  markers.goMod = read('go.mod');
  markers.gemfile = read('Gemfile');
  markers.cargo = read('Cargo.toml');
  markers.pom = read('pom.xml') || read('build.gradle');
  markers.composer = read('composer.json');
  if (markers.requirements) {
    markers.pythonDeps = markers.requirements
      .split('\n')
      .map((l) => l.trim().split(/[=<>~[\s]/)[0])
      .filter((l) => l && !l.startsWith('#'));
  }
  if (markers.pyproject) {
    markers.pythonDeps.push(...matchAllPlain(markers.pyproject, /"(\w[\w-]*)[=<>~^]/g));
  }
  return markers;
}

function detectStack(deps, markers, files) {
  const stack = [];
  if (deps.react) stack.push('React');
  if (deps.vite) stack.push('Vite');
  if (deps['react-router-dom']) stack.push('React Router');
  if (deps.express) stack.push('Express');
  if (deps['better-sqlite3'] || deps.sqlite3) stack.push('SQLite');
  if (deps.pg) stack.push('PostgreSQL');
  if (deps.jsonwebtoken) stack.push('JWT auth');
  if (deps.bcryptjs || deps.bcrypt) stack.push('bcrypt');

  const py = markers.pythonDeps.map((d) => d.toLowerCase());
  if (markers.requirements || markers.pyproject || files.some((f) => f.lang === 'python')) stack.push('Python');
  if (py.includes('fastapi')) stack.push('FastAPI');
  if (py.includes('flask')) stack.push('Flask');
  if (py.includes('django')) stack.push('Django');
  if (py.some((d) => ['psycopg2', 'psycopg2-binary', 'asyncpg'].includes(d))) stack.push('PostgreSQL');
  if (py.includes('sqlalchemy')) stack.push('SQLAlchemy');

  if (markers.goMod) stack.push('Go');
  if (markers.gemfile) stack.push('Ruby');
  if (markers.cargo) stack.push('Rust');
  if (markers.pom) stack.push('Java/Kotlin');
  if (markers.composer) stack.push('PHP');
  return stack;
}

function detectKind(deps, markers, files) {
  if (deps.react || deps.vue || deps.svelte) return 'frontend';
  if (deps.express || deps.fastify || deps.koa) return 'backend';
  const py = markers.pythonDeps.map((d) => d.toLowerCase());
  if (py.some((d) => ['fastapi', 'flask', 'django'].includes(d))) return 'backend';
  if (files.some((f) => f.lang && f.lang !== 'doc' && f.lang !== 'config' && f.lang !== 'web')) return 'service';
  return 'unknown';
}

function findEntryPoints(files, pkg, kind) {
  const entries = [];
  const push = (f, reason) => {
    if (f && !entries.some((e) => e.path === f.path)) entries.push({ path: f.path, reason });
  };
  if (pkg?.main) {
    push(files.find((x) => x.path === pkg.main || `./${x.path}` === pkg.main), 'package.json "main"');
  }
  for (const f of files) {
    if (/src\/(main|index)\.(jsx?|tsx?)$/.test(f.path)) {
      push(f, kind === 'frontend' ? 'app bootstrap (ReactDOM.render)' : 'server bootstrap');
    }
    if (/App\.(jsx|tsx)$/.test(f.path)) push(f, 'root component / route definitions');
    if (/(^|\/)(main|app|server|manage)\.py$/.test(f.path)) push(f, 'application entry point');
    if (/(^|\/)main\.go$/.test(f.path)) push(f, 'application entry point');
  }
  return entries;
}

function collectEnvVars(files) {
  const byName = new Map();
  for (const f of files) {
    for (const v of f.envVars) {
      if (!byName.has(v.name)) byName.set(v.name, []);
      byName.get(v.name).push({ file: f.path, line: v.line });
    }
  }
  return [...byName.entries()].map(([name, usages]) => ({ name, usages }));
}

/** Body of a named function — brace-matched (JS family). */
export function functionBody(source, name) {
  const re = new RegExp(`function\\s+${escapeRe(name)}\\s*\\([^)]*\\)\\s*\\{|(?:const|let)\\s+${escapeRe(name)}\\s*=[^{]*\\{`);
  const m = source.match(re);
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 1;
  let i = start;
  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++;
    if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(start, i);
}

/** Body of a named Python function — indentation-based. */
export function pythonFunctionBody(source, name) {
  const lines = source.split('\n');
  const defRe = new RegExp(`^(\\s*)(?:async\\s+)?def\\s+${escapeRe(name)}\\s*\\(`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(defRe);
    if (!m) continue;
    const indent = m[1].length;
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === '') {
        body.push(line);
        continue;
      }
      const lineIndent = line.match(/^\s*/)[0].length;
      if (lineIndent <= indent) break;
      body.push(line);
    }
    return body.join('\n');
  }
  return null;
}

export function normalizePath(p) {
  return p
    .replace(/\$\{[^}]*\}/g, ':param')
    .replace(/\{[^}]+\}/g, ':param') // FastAPI/Flask {id} params
    .replace(/<[^>]+>/g, ':param') // Flask <int:id> params
    .replace(/:[A-Za-z_]\w*/g, ':param')
    .replace(/\/$/, '') || '/';
}

function resolveImport(fromFile, spec) {
  const baseDir = path.posix.dirname(fromFile);
  const resolved = path.posix.normalize(path.posix.join(baseDir, spec));
  return resolved.replace(/\.js$/, '') + (spec.endsWith('.js') ? '.js' : '');
}

export function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchAll(source, re) {
  const out = [];
  let m;
  while ((m = re.exec(source)) !== null) {
    out.push({ name: m[1], line: lineOf(source, m.index) });
  }
  return out;
}

function matchAllPlain(source, re) {
  const out = [];
  let m;
  while ((m = re.exec(source)) !== null) out.push(m[1]);
  return out;
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}
