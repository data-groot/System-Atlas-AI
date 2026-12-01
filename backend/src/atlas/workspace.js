import { WORKSPACE, seedSources } from '../config.js';
import { indexRepo } from '../indexer/repoIndexer.js';
import { indexSchema, indexSchemaText } from '../indexer/schemaIndexer.js';
import { indexDatasetFile, indexDatasetText } from '../indexer/datasetIndexer.js';
import { buildGraph } from '../graph/buildGraph.js';
import { makeGraphIndex } from '../graph/trace.js';
import { listUploads, getSources } from '../store/workspaceStore.js';
import { activeDdl, databaseInfo } from '../store/database.js';

import { currentUid, isGuestUid } from '../auth/context.js';
import { onGuestPurge } from '../auth/guest.js';

/**
 * Indexes the whole workspace (at boot and after source changes) and holds it
 * in memory: repos, schema, datasets, the knowledge graph, and its index.
 * Sources = the built-in demo system (demo mode) + everything the user connected.
 *
 * One indexed workspace per user, LRU-capped: graphs are memory-heavy, so we
 * keep only the most recently active users hot and re-index on return.
 */
const MAX_CACHED_WORKSPACES = 8;
const cache = new Map(); // uid → state (Map preserves insertion order for LRU)
onGuestPurge((uid) => cache.delete(uid));

export function getWorkspace() {
  const uid = currentUid();
  if (cache.has(uid)) {
    const hit = cache.get(uid);
    cache.delete(uid); // refresh LRU position
    cache.set(uid, hit);
    return hit;
  }
  {
    const startedAt = Date.now();
    const guest = isGuestUid(uid);
    const seed = seedSources(guest);
    const sources = getSources();
    const sourceErrors = [];

    // Repositories: demo + user-connected (each isolated so one bad source
    // doesn't take the workspace down).
    const repoDefs = [
      ...seed.repos.map((r) => ({ ...r, origin: 'demo' })),
      ...sources.repos.map((r) => ({ name: r.name, path: r.path, origin: 'user' })),
    ];
    const repos = [];
    for (const def of repoDefs) {
      try {
        const repo = indexRepo(def.path, def.name);
        repo.origin = def.origin;
        repos.push(repo);
      } catch (err) {
        sourceErrors.push({ source: `repo:${def.name}`, error: err.message });
      }
    }

    // Database schema: user-connected SQLite/DDL, the demo schema file (demo
    // mode), or an empty schema when nothing is connected (production mode).
    const emptySchema = () => ({ file: null, tables: [], indexes: [], relationships: [] });
    let schema;
    try {
      const custom = activeDdl();
      schema = custom
        ? indexSchemaText(custom.ddl, custom.label)
        : seed.schemaFile
          ? indexSchema(seed.schemaFile)
          : emptySchema();
      if (custom && schema.tables.length === 0) {
        sourceErrors.push({ source: 'database', error: 'No CREATE TABLE statements could be parsed from the connected source.' });
      }
    } catch (err) {
      sourceErrors.push({ source: 'database', error: err.message });
      try {
        schema = seed.schemaFile ? indexSchema(seed.schemaFile) : emptySchema();
      } catch {
        schema = emptySchema();
      }
    }

    // Datasets: demo + uploads.
    const datasets = seed.datasets.map((d) => {
      const ds = indexDatasetFile(d.file, d.id, d.name);
      ds.origin = 'demo';
      return ds;
    });
    for (const upload of listUploads()) {
      try {
        const ds = indexDatasetText(upload.csv, upload.id, upload.name);
        ds.origin = 'user';
        datasets.push(ds);
      } catch (err) {
        sourceErrors.push({ source: `dataset:${upload.name}`, error: err.message });
      }
    }

    const graph = buildGraph({ repos, schema, datasets, dbLabel: databaseInfo().label.split(' (')[0] });
    const index = makeGraphIndex(graph);

    const state = {
      meta: {
        id: WORKSPACE.id,
        name: guest ? 'Guest Workspace' : WORKSPACE.name,
        description: WORKSPACE.description,
        indexedAt: new Date().toISOString(),
        indexDurationMs: Date.now() - startedAt,
        sourceErrors,
      },
      repos,
      schema,
      datasets,
      graph,
      index,
    };
    cache.set(uid, state);
    while (cache.size > MAX_CACHED_WORKSPACES) {
      cache.delete(cache.keys().next().value); // evict least-recently-used
    }
    console.log(
      `Indexed workspace [${uid}]: ${repos.length} repos, ` +
        `${schema.tables.length} tables, ${datasets.length} datasets, ` +
        `${graph.nodes.length} graph nodes, ${graph.edges.length} edges (${state.meta.indexDurationMs}ms)` +
        (sourceErrors.length ? ` — ${sourceErrors.length} source error(s)` : '')
    );
    return state;
  }
}

/** Re-index the current user's workspace (after source changes). */
export function reindexWorkspace() {
  cache.delete(currentUid());
  return getWorkspace();
}
