import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, EmptyState } from '../components/shared.jsx';

/** Repository index: one card per repo — click through for the deep dive. */
export default function ReposPage() {
  const [repos, setRepos] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    api.repos().then(setRepos).catch(setError);
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!repos) return <Loading />;

  return (
    <>
      <h1 className="page-title">Repositories</h1>
      <p className="page-sub">Every connected repository, indexed by static analysis. Select one to explore its structure, API surface, and files.</p>

      {repos.length === 0 && (
        <EmptyState glyph="⌥" title="No repositories connected">
          Connect one from the Workspace page — local folder or .zip, any language.
        </EmptyState>
      )}

      <div className="grid cols-2 stagger">
        {repos.map((r) => {
          const components = r.files.filter((f) => f.isComponent).length;
          const sqlFiles = r.files.filter((f) => f.sqlCount > 0).length;
          return (
            <div className="tile clickable" key={r.name} onClick={() => navigate(`/repos/${encodeURIComponent(r.name)}`)}>
              <h3>
                <span className="tile-icon repo">⌥</span> {r.name}
                {r.version && <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: 12 }}>v{r.version}</span>}
              </h3>
              {r.description && <div className="tile-sub" style={{ marginBottom: 8 }}>{r.description}</div>}
              <div className="tile-sub">{r.stack.length ? r.stack.join(' · ') : 'stack not detected'}</div>
              <div className="tile-foot">
                <span className="chip kind">{r.kind}</span>
                <span className="chip kind">{r.files.length} files</span>
                {r.endpoints.length > 0 && <span className="chip accent">{r.endpoints.length} endpoints</span>}
                {components > 0 && <span className="chip accent">{components} components</span>}
                {sqlFiles > 0 && <span className="chip kind">{sqlFiles} files with SQL</span>}
                <span style={{ flex: 1 }} />
                <span style={{ color: 'var(--accent)', fontSize: 12.5, fontWeight: 600 }}>Explore →</span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
