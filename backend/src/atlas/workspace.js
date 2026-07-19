import { WORKSPACE } from '../config.js';
import { indexRepo } from '../indexer/repoIndexer.js';
import { indexSchema, indexSchemaText } from '../indexer/schemaIndexer.js';
import { indexDatasetFile, indexDatasetText } from '../indexer/datasetIndexer.js';
import { buildGraph } from '../graph/buildGraph.js';
import { makeGraphIndex } from '../graph/trace.js';
import { listUploads, getSources } from '../store/workspaceStore.js';
import { activeDdl, databaseInfo } from '../store/database.js';

/**
 * Indexes the whole workspace at boot (and after source changes) and holds it
 * in memory: repos, schema, datasets, the knowledge graph, and its index.
 * Sources = the built-in demo system + everything the user connected.
 */
let state = null;

export function getWorkspace() {
  if (!state) {
    const startedAt = Date.now();
    const sources = getSources();
    const sourceErrors = [];

    // Repositories: demo + user-connected (each isolated so one bad source
    // doesn't take the workspace down).
    const repoDefs = [
      ...WORKSPACE.repos.map((r) => ({ ...r, origin: 'demo' })),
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
        : WORKSPACE.schemaFile
          ? indexSchema(WORKSPACE.schemaFile)
          : emptySchema();
      if (custom && schema.tables.length === 0) {
        sourceErrors.push({ source: 'database', error: 'No CREATE TABLE statements could be parsed from the connected source.' });
      }
    } catch (err) {
      sourceErrors.push({ source: 'database', error: err.message });
      try {
        schema = WORKSPACE.schemaFile ? indexSchema(WORKSPACE.schemaFile) : emptySchema();
      } catch {
        schema = emptySchema();
      }
    }

    // Datasets: demo + uploads.
    const datasets = WORKSPACE.datasets.map((d) => {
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

    state = {
      meta: {
        id: WORKSPACE.id,
        name: WORKSPACE.name,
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
    console.log(
      `Indexed workspace "${WORKSPACE.name}": ${repos.length} repos, ` +
        `${schema.tables.length} tables, ${datasets.length} datasets, ` +
        `${graph.nodes.length} graph nodes, ${graph.edges.length} edges (${state.meta.indexDurationMs}ms)` +
        (sourceErrors.length ? ` — ${sourceErrors.length} source error(s)` : '')
    );
  }
  return state;
}

/** Re-index (after source changes). */
export function reindexWorkspace() {
  state = null;
  return getWorkspace();
}
