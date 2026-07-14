import { functionBody, pythonFunctionBody, lineOf } from '../indexer/repoIndexer.js';

/**
 * Builds the cross-layer knowledge graph from indexed repos + schema.
 *
 * Node types (layer order for tracing):
 *   component → apiFunction → endpoint → serviceFunction → repositoryFunction → table → column
 * plus: repo, middleware, envVar, database, dataset.
 *
 * Every edge carries evidence (file, line, snippet) and a `verified` flag.
 * Edges are only created from statically observed facts — never guessed.
 */
export function buildGraph({ repos, schema, datasets }) {
  const nodes = new Map();
  const edges = [];

  const addNode = (id, type, label, extra = {}) => {
    if (!nodes.has(id)) nodes.set(id, { id, type, label, ...extra });
    return nodes.get(id);
  };
  const addEdge = (from, to, type, evidence, verified = true) => {
    edges.push({ from, to, type, evidence, verified });
  };

  // ---- database, tables, columns
  addNode('db:shop', 'database', 'Shop database (SQLite)');
  for (const table of schema.tables) {
    const tId = `table:${table.name}`;
    addNode(tId, 'table', table.name, { file: schema.file, line: table.line, columns: table.columns.length });
    addEdge('db:shop', tId, 'contains', { file: schema.file, line: table.line, snippet: `CREATE TABLE ${table.name}` });
    for (const col of table.columns) {
      const cId = `column:${table.name}.${col.name}`;
      addNode(cId, 'column', `${table.name}.${col.name}`, {
        table: table.name,
        columnType: col.type,
        enumValues: col.enumValues,
        file: schema.file,
      });
      addEdge(tId, cId, 'has_column', { file: schema.file, line: table.line, snippet: `${col.name} ${col.type}` });
    }
    for (const fk of table.foreignKeys) {
      addEdge(`table:${table.name}`, `table:${fk.refTable}`, 'references', {
        file: schema.file,
        line: table.line,
        snippet: `${table.name}.${fk.column} REFERENCES ${fk.refTable}(${fk.refColumn})`,
      });
    }
  }

  // ---- datasets
  for (const ds of datasets) {
    addNode(`dataset:${ds.id}`, 'dataset', ds.name, { rowCount: ds.rowCount, columns: ds.columns.map((c) => c.name) });
  }

  // ---- repos
  const frontends = repos.filter((r) => r.kind === 'frontend');
  const backends = repos.filter((r) => r.kind === 'backend');
  for (const repo of repos) {
    addNode(`repo:${repo.name}`, 'repo', repo.name, { kind: repo.kind, stack: repo.stack, description: repo.description });
  }

  // ---- frontend: components + API client functions
  for (const repo of frontends) {
    for (const file of repo.files) {
      if (file.isComponent) {
        for (const fn of file.exportedFunctions.filter((f) => /^[A-Z]/.test(f.name))) {
          const id = `component:${repo.name}/${file.path}#${fn.name}`;
          addNode(id, 'component', fn.name, {
            repo: repo.name,
            file: `${repo.name}/${file.path}`,
            line: fn.line,
            isPage: /pages\//.test(file.path),
          });
        }
      }
    }
    for (const fn of repo.apiClientFunctions) {
      const id = `apiFunction:${repo.name}/${fn.file}#${fn.name}`;
      addNode(id, 'apiFunction', `${fn.name}()`, {
        repo: repo.name,
        file: `${repo.name}/${fn.file}`,
        line: fn.line,
        method: fn.method,
        path: fn.path,
      });
    }

    // component → component (JSX usage) and component → apiFunction (calls)
    for (const file of repo.files) {
      const fromComponents = file.exportedFunctions.filter((f) => /^[A-Z]/.test(f.name) && file.isComponent);
      const fromId = fromComponents.length
        ? `component:${repo.name}/${file.path}#${fromComponents[0].name}`
        : null;
      if (!fromId || !nodes.has(fromId)) continue;

      for (const call of file.calls) {
        const targetPath = resolveRel(file.path, call.from);
        const apiFn = repo.apiClientFunctions.find(
          (f) => f.name === call.name && (f.file === targetPath || f.file === `${targetPath}.js`)
        );
        if (apiFn) {
          addEdge(fromId, `apiFunction:${repo.name}/${apiFn.file}#${apiFn.name}`, 'calls', {
            file: `${repo.name}/${file.path}`,
            line: call.line,
            snippet: `${call.name}(...) called in ${file.path}`,
          });
          continue;
        }
        if (call.usage === 'jsx') {
          const target = [...nodes.values()].find(
            (n) =>
              n.type === 'component' &&
              n.label === call.name &&
              n.file &&
              n.file.startsWith(`${repo.name}/`) &&
              n.file.includes(basename(targetPath))
          );
          if (target) {
            addEdge(fromId, target.id, 'renders', {
              file: `${repo.name}/${file.path}`,
              line: call.line,
              snippet: `<${call.name} /> rendered in ${file.path}`,
            });
          }
        }
      }
    }
  }

  // ---- backend: endpoints, services, repositories, SQL
  for (const repo of backends) {
    for (const ep of repo.endpoints) {
      const id = endpointId(ep);
      addNode(id, 'endpoint', `${ep.method} ${ep.path}`, {
        repo: repo.name,
        method: ep.method,
        path: ep.path,
        file: `${repo.name}/${ep.file}`,
        line: ep.line,
        middleware: ep.middleware,
      });
      for (const mw of ep.middleware) {
        const mwId = `middleware:${repo.name}#${mw}`;
        addNode(mwId, 'middleware', mw, { repo: repo.name });
        addEdge(id, mwId, 'guarded_by', {
          file: `${repo.name}/${ep.mountFile}`,
          line: ep.mountLine,
          snippet: `app.use('${ep.rawPath.split('/').slice(0, 3).join('/')}', ${mw}, ...)`,
        });
      }
    }

    // function nodes for services and repositories
    for (const file of repo.files) {
      const layer = /services\//.test(file.path)
        ? 'serviceFunction'
        : /repositories\//.test(file.path)
          ? 'repositoryFunction'
          : null;
      if (!layer) continue;
      for (const fn of file.exportedFunctions) {
        addNode(`${layer}:${repo.name}/${file.path}#${fn.name}`, layer, `${fn.name}()`, {
          repo: repo.name,
          file: `${repo.name}/${file.path}`,
          line: fn.line,
        });
      }
    }

    // endpoint → serviceFunction: service calls inside each handler segment
    for (const ep of repo.endpoints) {
      const routeFile = repo.files.find((f) => f.path === ep.file);
      if (!routeFile) continue;
      const segment = routeFile.path.endsWith('.py')
        ? pyHandlerSegment(routeFile.source, ep.line)
        : handlerSegment(routeFile.source, ep.line);
      for (const imp of routeFile.imports) {
        if (!imp.from.startsWith('.')) continue;
        const targetPath = resolveRel(routeFile.path, imp.from);
        for (const name of imp.named) {
          if (!new RegExp(`\\b${name}\\s*\\(`).test(segment)) continue;
          const svcId = findFnNode(nodes, repo.name, targetPath, name, 'serviceFunction');
          if (svcId) {
            addEdge(endpointId(ep), svcId, 'calls', {
              file: `${repo.name}/${ep.file}`,
              line: ep.line,
              snippet: `${name}(...) called from ${ep.method} ${ep.rawPath} handler`,
            });
          }
        }
      }
    }

    // serviceFunction → repositoryFunction (per-function body analysis)
    for (const file of repo.files.filter((f) => /services\//.test(f.path))) {
      for (const fn of file.exportedFunctions) {
        const body = bodyOf(file, fn.name);
        if (!body) continue;
        const fromId = `serviceFunction:${repo.name}/${file.path}#${fn.name}`;
        for (const imp of file.imports) {
          if (!imp.from.startsWith('.')) continue;
          const targetPath = resolveRel(file.path, imp.from);
          for (const name of imp.named) {
            if (!new RegExp(`\\b${name}\\s*\\(`).test(body)) continue;
            const repoFnId = findFnNode(nodes, repo.name, targetPath, name, 'repositoryFunction');
            const svcFnId = findFnNode(nodes, repo.name, targetPath, name, 'serviceFunction');
            const toId = repoFnId || svcFnId;
            if (toId && toId !== fromId) {
              addEdge(fromId, toId, 'calls', {
                file: `${repo.name}/${file.path}`,
                line: fn.line,
                snippet: `${fn.name}() calls ${name}()`,
              });
            }
          }
        }
      }
    }

    // repositoryFunction → table/column via SQL inside the function body
    for (const file of repo.files.filter((f) => /repositories\//.test(f.path))) {
      for (const fn of file.exportedFunctions) {
        const body = bodyOf(file, fn.name);
        if (!body) continue;
        const normBody = body.replace(/\s+/g, ' ');
        const fromId = `repositoryFunction:${repo.name}/${file.path}#${fn.name}`;
        for (const stmt of file.sql) {
          if (!normBody.includes(stmt.statement.slice(0, 60))) continue;
          for (const table of stmt.tables) {
            if (!nodes.has(`table:${table}`)) continue;
            addEdge(fromId, `table:${table}`, stmt.operation === 'SELECT' ? 'reads' : 'writes', {
              file: `${repo.name}/${file.path}`,
              line: stmt.line,
              snippet: truncate(stmt.statement, 120),
            });
          }
          for (const col of stmt.columns) {
            if (!nodes.has(`column:${col}`)) continue;
            addEdge(fromId, `column:${col}`, stmt.operation === 'SELECT' ? 'reads' : 'writes', {
              file: `${repo.name}/${file.path}`,
              line: stmt.line,
              snippet: truncate(stmt.statement, 120),
            });
          }
        }
      }
    }
  }

  // ---- apiFunction → endpoint (method + normalized path match across repos)
  for (const fe of frontends) {
    for (const fn of fe.apiClientFunctions) {
      const fnId = `apiFunction:${fe.name}/${fn.file}#${fn.name}`;
      for (const be of backends) {
        const ep = be.endpoints.find((e) => e.method === fn.method && e.path === fn.path);
        if (ep) {
          addEdge(fnId, endpointId(ep), 'requests', {
            file: `${fe.name}/${fn.file}`,
            line: fn.line,
            snippet: `${fn.method} ${fn.rawPath} ⇄ ${be.name} ${ep.method} ${ep.rawPath}`,
          });
        }
      }
    }
  }

  return { nodes: [...nodes.values()], edges };
}

function endpointId(ep) {
  return `endpoint:${ep.method} ${ep.path}`;
}

function findFnNode(nodes, repoName, filePath, fnName, type) {
  for (const candidate of [`${filePath}`, `${filePath}.js`, `${filePath}.py`]) {
    const id = `${type}:${repoName}/${candidate}#${fnName}`;
    if (nodes.has(id)) return id;
  }
  return null;
}

/** Language-appropriate function body extraction. */
function bodyOf(file, fnName) {
  return file.path.endsWith('.py')
    ? pythonFunctionBody(file.source, fnName)
    : functionBody(file.source, fnName);
}

/** Python handler segment: from the route decorator to the next route decorator. */
function pyHandlerSegment(source, startLine) {
  const lines = source.split('\n');
  const start = startLine - 1;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*@\w+\.(get|post|put|patch|delete|route)\(/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/** Source segment of one route handler: from its line to the next router.<verb> or EOF. */
function handlerSegment(source, startLine) {
  const lines = source.split('\n');
  const start = startLine - 1;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/router\.(get|post|put|patch|delete)\s*\(/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function resolveRel(fromFile, spec) {
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    else if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function basename(p) {
  return p.split('/').pop().replace(/\.(jsx?|tsx?)$/, '');
}

function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
