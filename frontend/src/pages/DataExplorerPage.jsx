import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, EmptyState } from '../components/shared.jsx';

/** Dataset index: one card per dataset — click through to profile + chat. */
export default function DataExplorerPage() {
  const [datasets, setDatasets] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    api.datasets().then(setDatasets).catch(setError);
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!datasets) return <Loading />;

  return (
    <>
      <h1 className="page-title">Data Explorer</h1>
      <p className="page-sub">Every connected dataset, profiled automatically. Select one to explore it and chat with the data.</p>

      {datasets.length === 0 && (
        <EmptyState glyph="▦" title="No datasets yet">
          Upload a CSV from the Workspace page to start analyzing.
        </EmptyState>
      )}

      <div className="grid cols-2 stagger">
        {datasets.map((d) => {
          const numeric = d.columns.filter((c) => c.type === 'number').length;
          const dates = d.columns.filter((c) => c.type === 'date').length;
          const cats = d.columns.filter((c) => c.type === 'string').length;
          return (
            <div className="tile clickable" key={d.id} onClick={() => navigate(`/data/${encodeURIComponent(d.id)}`)}>
              <h3><span className="tile-icon data">▦</span> {d.name}</h3>
              <div className="tile-sub">{d.rowCount.toLocaleString()} rows × {d.columns.length} columns</div>
              <div className="tile-foot">
                {numeric > 0 && <span className="chip kind">{numeric} numeric</span>}
                {dates > 0 && <span className="chip kind">{dates} date</span>}
                {cats > 0 && <span className="chip kind">{cats} categorical</span>}
                <span style={{ flex: 1 }} />
                <span style={{ color: 'var(--accent)', fontSize: 12.5, fontWeight: 600 }}>Analyze →</span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
