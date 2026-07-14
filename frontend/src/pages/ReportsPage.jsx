import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox, Markdown } from '../components/shared.jsx';

export default function ReportsPage() {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState(null);

  const refresh = () => api.reports().then(setReports).catch(setError);
  useEffect(() => { refresh(); }, []);

  async function remove(id) {
    await api.deleteReport(id);
    refresh();
  }

  if (error) return <ErrorBox error={error} />;
  if (!reports) return <Loading />;

  return (
    <>
      <h1 className="page-title">Reports</h1>
      <p className="page-sub">Answers saved from Ask Atlas, with their evidence citations.</p>

      {reports.length === 0 && (
        <div className="card" style={{ color: 'var(--text-muted)' }}>
          No reports yet. Ask a question in Ask Atlas and click “Save as report”.
        </div>
      )}

      {reports.map((r) => (
        <div className="card" key={r.id}>
          <h3 style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            {r.title}
            <span>
              <span style={{ color: 'var(--text-muted)', fontSize: 11.5, fontWeight: 400, marginRight: 10 }}>
                {new Date(r.createdAt).toLocaleString()}
              </span>
              <button className="ghost" onClick={() => remove(r.id)}>Delete</button>
            </span>
          </h3>
          <Markdown text={r.content} />
        </div>
      ))}
    </>
  );
}
