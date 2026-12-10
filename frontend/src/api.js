// When auth is enabled, AuthContext registers a provider that returns the
// current user's ID token; every API call attaches it.
let tokenProvider = null;
export function setTokenProvider(fn) {
  tokenProvider = fn;
}

async function authHeaders(extra = {}) {
  const token = tokenProvider ? await tokenProvider() : null;
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

function failed(res, detail, code) {
  // An ended guest session gets explained on the landing page, not just bounced.
  if (code === 'guest_expired') sessionStorage.setItem('sa-guest-ended', '1');
  if (res.status === 401) window.dispatchEvent(new Event('auth-required'));
  return new Error(detail);
}

async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = `${res.status}`;
    let code;
    try {
      const data = await res.json();
      detail = data.error || detail;
      code = data.code;
    } catch { /* keep status */ }
    throw failed(res, detail, code);
  }
  return res.status === 204 ? null : res.json();
}

async function rawUpload(path, file, contentType) {
  const res = await fetch(path, {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': contentType }),
    body: file,
  });
  if (!res.ok) {
    let detail = `${res.status}`;
    let code;
    try { const data = await res.json(); detail = data.error || detail; code = data.code; } catch { /* keep status */ }
    throw failed(res, detail, code);
  }
  return res.json();
}

export const api = {
  workspace: () => request('GET', '/api/workspace'),
  repos: () => request('GET', '/api/repos'),
  file: (repo, path) => request('GET', `/api/repos/${repo}/file?path=${encodeURIComponent(path)}`),
  schema: () => request('GET', '/api/schema'),
  graph: () => request('GET', '/api/graph'),
  flows: () => request('GET', '/api/flows'),
  trace: (payload) => request('POST', '/api/trace', payload),
  impact: (nodeId) => request('POST', '/api/impact', { nodeId }),
  impactSuggestions: () => request('GET', '/api/impact/suggestions'),
  drift: () => request('GET', '/api/drift'),
  guestStatus: () => request('GET', '/api/guest'),
  datasets: () => request('GET', '/api/datasets'),
  uploadDataset: (name, csv) => request('POST', '/api/datasets/upload', { name, csv }),
  deleteDataset: (id) => request('DELETE', `/api/datasets/${id}`),
  addRepoPath: (name, path) => request('POST', '/api/sources/repo', { name, path }),
  // Streams the zip as raw bytes — no base64 inflation, supports large repos.
  addRepoZipBinary: (name, file) =>
    rawUpload(`/api/sources/repo/zip-binary?name=${encodeURIComponent(name)}`, file, 'application/zip'),
  // Uploads a SQLite .db/.sqlite file into the workspace (opened read-only).
  uploadDatabaseFile: (name, file) =>
    rawUpload(`/api/sources/database/upload?name=${encodeURIComponent(name)}`, file, 'application/octet-stream'),
  removeRepo: (name) => request('DELETE', `/api/sources/repo/${encodeURIComponent(name)}`),
  connectDatabase: (payload) => request('POST', '/api/sources/database', payload),
  disconnectDatabase: () => request('DELETE', '/api/sources/database'),
  query: (sql) => request('POST', '/api/query', { sql }),
  ask: (question, history = [], context = null) => request('POST', '/api/ask', { question, history, context }),
  sources: () => request('GET', '/api/sources'),
  findings: (scope) => request('GET', `/api/findings${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`),
  search: (q) => request('GET', `/api/search?q=${encodeURIComponent(q)}`),
  datasetStats: (id) => request('GET', `/api/datasets/${id}/stats`),
  exploreDataset: (id, params) => request('POST', `/api/datasets/${id}/explore`, params),
  datasetAnomalies: (id) => request('GET', `/api/datasets/${id}/anomalies`),
  reports: () => request('GET', '/api/reports'),
  saveReport: (title, content) => request('POST', '/api/reports', { title, content }),
  deleteReport: (id) => request('DELETE', `/api/reports/${id}`),
};
