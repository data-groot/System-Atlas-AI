async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = `${res.status}`;
    try {
      const data = await res.json();
      detail = data.error || detail;
    } catch { /* keep status */ }
    throw new Error(detail);
  }
  return res.status === 204 ? null : res.json();
}

export const api = {
  workspace: () => request('GET', '/api/workspace'),
  repos: () => request('GET', '/api/repos'),
  file: (repo, path) => request('GET', `/api/repos/${repo}/file?path=${encodeURIComponent(path)}`),
  schema: () => request('GET', '/api/schema'),
  graph: () => request('GET', '/api/graph'),
  flows: () => request('GET', '/api/flows'),
  trace: (payload) => request('POST', '/api/trace', payload),
  datasets: () => request('GET', '/api/datasets'),
  uploadDataset: (name, csv) => request('POST', '/api/datasets/upload', { name, csv }),
  deleteDataset: (id) => request('DELETE', `/api/datasets/${id}`),
  addRepoPath: (name, path) => request('POST', '/api/sources/repo', { name, path }),
  addRepoZip: (name, zipBase64) => request('POST', '/api/sources/repo/zip', { name, zipBase64 }),
  removeRepo: (name) => request('DELETE', `/api/sources/repo/${encodeURIComponent(name)}`),
  connectDatabase: (payload) => request('POST', '/api/sources/database', payload),
  disconnectDatabase: () => request('DELETE', '/api/sources/database'),
  analyzeDataset: (id, question, history = []) => request('POST', `/api/datasets/${id}/analyze`, { question, history }),
  query: (sql) => request('POST', '/api/query', { sql }),
  ask: (question, history = []) => request('POST', '/api/ask', { question, history }),
  onboarding: (profile) => request('POST', '/api/onboarding', profile),
  reports: () => request('GET', '/api/reports'),
  saveReport: (title, content) => request('POST', '/api/reports', { title, content }),
  deleteReport: (id) => request('DELETE', `/api/reports/${id}`),
};
