import { useState } from 'react';
import { api } from '../api.js';
import { Markdown, ErrorBox, TracePath } from '../components/shared.jsx';

export default function OnboardingPage() {
  const [profile, setProfile] = useState({ role: 'Backend engineer', team: 'payments', experience: 'mid', task: 'Add a refund flow to payments' });
  const [guide, setGuide] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      setGuide(await api.onboarding(profile));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const set = (k) => (e) => setProfile((p) => ({ ...p, [k]: e.target.value }));

  return (
    <>
      <h1 className="page-title">Onboarding</h1>
      <p className="page-sub">Tell Atlas who you are and what you'll work on — get a personalized, evidence-based ramp-up guide.</p>

      <div className="card">
        <div className="grid cols-4">
          <label style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Role
            <input style={{ width: '100%', marginTop: 4 }} value={profile.role} onChange={set('role')} />
          </label>
          <label style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Team
            <input style={{ width: '100%', marginTop: 4 }} value={profile.team} onChange={set('team')} />
          </label>
          <label style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Experience
            <select style={{ width: '100%', marginTop: 4 }} value={profile.experience} onChange={set('experience')}>
              <option value="junior">Junior</option>
              <option value="mid">Mid-level</option>
              <option value="senior">Senior</option>
            </select>
          </label>
          <label style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>First task / feature
            <input style={{ width: '100%', marginTop: 4 }} value={profile.task} onChange={set('task')} />
          </label>
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="primary" onClick={generate} disabled={busy}>{busy ? 'Building your guide…' : 'Generate onboarding guide'}</button>
        </div>
      </div>

      {error && <ErrorBox error={error} />}

      {guide && (
        <>
          <div className="card">
            <h3>System overview</h3>
            <Markdown text={guide.overview} />
          </div>

          <div className="grid cols-2">
            <div className="card">
              <h3>Reading order</h3>
              {guide.readingOrder.map((r, i) => (
                <div key={r.file} style={{ fontSize: 12.8, marginBottom: 7 }}>
                  <strong style={{ color: 'var(--text-muted)' }}>{i + 1}.</strong> <code>{r.file}</code>
                  <div style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 20 }}>{r.why}</div>
                </div>
              ))}
            </div>
            <div className="card">
              <h3>Key endpoints & tables</h3>
              <div className="section-label" style={{ marginTop: 0 }}>Endpoints</div>
              {guide.keyEndpoints.map((e) => (
                <div key={e.label} style={{ fontSize: 12.8, marginBottom: 4 }}>
                  <code>{e.label}</code>
                  <span style={{ color: 'var(--text-muted)' }}> — {e.file}:{e.line}{e.middleware.length ? ` · 🔒 ${e.middleware.join(',')}` : ''}</span>
                </div>
              ))}
              <div className="section-label">Tables</div>
              {guide.keyTables.map((t) => (
                <div key={t.table} style={{ fontSize: 12.8, marginBottom: 4 }}>
                  <code>{t.table}</code>
                  <span style={{ color: 'var(--text-muted)' }}> — related: {t.related.map((r) => r.table).join(', ') || 'none'}</span>
                </div>
              ))}
            </div>
          </div>

          {guide.exampleTraces.length > 0 && (
            <div className="card">
              <h3>Follow one request end to end</h3>
              <div className="grid cols-2">
                {guide.exampleTraces.map((t, i) => <div key={i}><TracePath steps={t} /></div>)}
              </div>
            </div>
          )}

          <div className="grid cols-2">
            <div className="card">
              <h3>First-week plan</h3>
              {guide.firstWeekPlan.map((d) => (
                <div key={d.day} style={{ marginBottom: 9, fontSize: 13 }}>
                  <strong>{d.day}</strong> — <span style={{ color: 'var(--text-secondary)' }}>{d.focus}</span>
                </div>
              ))}
            </div>
            <div className="card">
              <h3>Questions worth asking teammates</h3>
              <ul style={{ margin: 0, paddingLeft: 20, color: 'var(--text-secondary)', fontSize: 13 }}>
                {guide.questionsForTeammates.map((q) => <li key={q} style={{ marginBottom: 6 }}>{q}</li>)}
              </ul>
            </div>
          </div>

          <div className="card">
            <h3>Glossary</h3>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Term</th><th>Meaning</th></tr></thead>
                <tbody>
                  {guide.glossary.map((g) => (
                    <tr key={g.term}><td><code>{g.term}</code></td><td>{g.definition}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
