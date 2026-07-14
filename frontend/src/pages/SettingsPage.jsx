import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';

export default function SettingsPage() {
  const [ws, setWs] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.workspace().then(setWs).catch(setError);
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!ws) return <Loading />;

  return (
    <>
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Workspace and engine configuration.</p>

      <div className="card">
        <h3>Answer engine</h3>
        <table className="data">
          <tbody>
            <tr>
              <td>LLM composition</td>
              <td>
                {ws.llmEnabled
                  ? <span className="chip verified">{ws.llmProvider} enabled — conversational answers over verified evidence</span>
                  : <span className="chip kind">Deterministic engine</span>}
              </td>
            </tr>
            <tr>
              <td>Enable chat</td>
              <td>Set <code>ANTHROPIC_API_KEY</code> (Claude) or <code>GEMINI_API_KEY</code> (Gemini) in <code>backend/.env</code> and restart the backend. If both are set, Claude is used. Workspace answers stay grounded in evidence from static analysis — general questions are answered as a normal assistant.</td>
            </tr>
            <tr>
              <td>SQL safety</td>
              <td>All generated and user-written SQL passes a read-only gate: single SELECT, no mutations or schema changes, enforced row limit.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>Index status</h3>
        <table className="data">
          <tbody>
            <tr><td>Workspace</td><td>{ws.meta.name}</td></tr>
            <tr><td>Last indexed</td><td>{new Date(ws.meta.indexedAt).toLocaleString()} ({ws.meta.indexDurationMs} ms)</td></tr>
            <tr><td>Graph</td><td>{ws.graph.nodes} nodes · {ws.graph.edges} verified edges</td></tr>
            <tr><td>Sources</td><td>{ws.sources.repos.length} repositories · {ws.sources.database.tables} tables · {ws.sources.datasets.length} datasets</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
