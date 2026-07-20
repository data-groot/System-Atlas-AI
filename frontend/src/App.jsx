import { useEffect, useState } from 'react';
import { Routes, Route, NavLink, Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { AtlasProvider, useAtlas } from './context/AtlasContext.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import AtlasPanel from './components/AtlasPanel.jsx';
import { api } from './api.js';
import OverviewPage from './pages/OverviewPage.jsx';
import RepoWorkspace from './pages/RepoWorkspace.jsx';
import DatabaseWorkspace from './pages/DatabaseWorkspace.jsx';
import DatasetWorkspace from './pages/DatasetWorkspace.jsx';
import CrossArchitecturePage from './pages/ArchitectureMapPage.jsx';
import CrossFlowsPage from './pages/FlowsPage.jsx';
import CrossSearchPage from './pages/CrossSearchPage.jsx';
import AskPage from './pages/AskPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

const SOURCE_ICONS = { repo: '⌥', database: '⛁', dataset: '▦' };

function Sidebar() {
  const [catalog, setCatalog] = useState(null);
  const location = useLocation();

  // Refresh the source list on navigation and whenever the overview page
  // signals a connect/remove via the 'sources-changed' event.
  useEffect(() => {
    api.sources().then(setCatalog).catch(() => {});
  }, [location.pathname]);
  useEffect(() => {
    const onChange = () => api.sources().then(setCatalog).catch(() => {});
    window.addEventListener('sources-changed', onChange);
    return () => window.removeEventListener('sources-changed', onChange);
  }, []);

  const sourcePath = (s) =>
    s.kind === 'repo' ? `/sources/repo/${encodeURIComponent(s.id)}`
    : s.kind === 'database' ? '/sources/database'
    : `/sources/dataset/${encodeURIComponent(s.id)}`;

  return (
    <nav className="sidebar">
      <NavLink to="/" end className="side-link">◈ Overview</NavLink>

      <div className="side-group">Sources</div>
      {(catalog?.sources || []).map((s) => (
        <NavLink key={`${s.kind}:${s.id}`} to={sourcePath(s)} className="side-link source">
          <span className="side-icon">{SOURCE_ICONS[s.kind]}</span>
          <span className="side-name">{s.kind === 'database' ? s.name.split(' (')[0] : s.name}</span>
          <span className={`health-dot ${s.health}`} title={s.healthDetail || s.health} />
        </NavLink>
      ))}

      <div className="side-group">Cross-system</div>
      <NavLink to="/cross/architecture" className="side-link">⬡ Architecture Map</NavLink>
      <NavLink to="/cross/flows" className="side-link">⇄ End-to-End Flows</NavLink>
      <NavLink to="/cross/search" className="side-link">⌕ Global Search</NavLink>

      <div className="side-group">Workspace</div>
      <NavLink to="/reports" className="side-link">▤ Reports</NavLink>
      <NavLink to="/settings" className="side-link">⚙ Settings</NavLink>
    </nav>
  );
}

function TopBar() {
  const atlas = useAtlas();
  const auth = useAuth();
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <span className="logo">🗺</span> SystemAtlas AI
      </Link>
      <span style={{ flex: 1 }} />
      <div className="actions">
        <button className="primary" onClick={() => atlas.setOpen(!atlas.open)}>✦ Ask Atlas</button>
        {auth.status === 'signed-in' && auth.user && (
          <div className="user-chip" title={auth.user.email || ''}>
            {auth.user.photo
              ? <img className="user-avatar" src={auth.user.photo} alt="" referrerPolicy="no-referrer" />
              : <span className="user-avatar user-avatar-fallback">{(auth.user.name || auth.user.email || '?')[0]}</span>}
            <span className="user-name">{auth.user.name || auth.user.email}</span>
            <button className="ghost" onClick={auth.logout}>Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}

/** Full-page sign-in gate shown when the backend requires authentication. */
function LoginScreen() {
  const auth = useAuth();
  const [error, setError] = useState(null);
  return (
    <div className="login-screen">
      <div className="login-card pop-in">
        <div className="login-logo">🗺</div>
        <h1>SystemAtlas AI</h1>
        <p>
          Index your repositories, databases, and datasets into one evidence-backed
          knowledge graph — then trace, visualize, and ask questions about your system.
        </p>
        <button
          className="primary login-btn"
          onClick={async () => {
            setError(null);
            try { await auth.login(); } catch (err) { setError(err.message); }
          }}
        >
          Continue with Google
        </button>
        {error && <div className="error-box" style={{ marginTop: 12 }}>{error}</div>}
        <div className="login-foot">
          Your workspace is private — only you can see the sources you connect.
        </div>
      </div>
    </div>
  );
}

// Redirect helpers for pre-v3 URLs.
function LegacyRepoRedirect() {
  const { name } = useParams();
  return <Navigate to={`/sources/repo/${name}`} replace />;
}
function LegacyDatasetRedirect() {
  const { id } = useParams();
  return <Navigate to={`/sources/dataset/${id}`} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

function AuthGate() {
  const auth = useAuth();
  // If any API call comes back 401 (expired session), fall back to the login gate.
  useEffect(() => {
    const onAuthRequired = () => auth.logout().catch(() => {});
    window.addEventListener('auth-required', onAuthRequired);
    return () => window.removeEventListener('auth-required', onAuthRequired);
  }, [auth]);

  if (auth.status === 'loading') {
    return <div className="login-screen"><div className="spinner" /></div>;
  }
  if (auth.status === 'unconfigured') {
    return (
      <div className="login-screen">
        <div className="login-card">
          <h1>Almost there</h1>
          <p>
            This deployment requires sign-in, but Firebase Authentication isn't configured yet.
            Set <code>FIREBASE_WEB_API_KEY</code> (and enable Google sign-in in the Firebase
            console) — see DEPLOYMENT.md.
          </p>
        </div>
      </div>
    );
  }
  if (auth.status === 'signed-out') return <LoginScreen />;
  return <Shell />;
}

function Shell() {
  const location = useLocation();
  return (
    <AtlasProvider>
      <TopBar />
      <div className="app-shell">
        <Sidebar />
        <main className="page" key={location.pathname}>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/sources/repo/:name/:tab?" element={<RepoWorkspace />} />
            <Route path="/sources/database/:tab?" element={<DatabaseWorkspace />} />
            <Route path="/sources/dataset/:id/:tab?" element={<DatasetWorkspace />} />
            <Route path="/cross/architecture" element={<CrossArchitecturePage />} />
            <Route path="/cross/flows" element={<CrossFlowsPage />} />
            <Route path="/cross/search" element={<CrossSearchPage />} />
            <Route path="/ask" element={<AskPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            {/* legacy routes */}
            <Route path="/repos" element={<Navigate to="/" replace />} />
            <Route path="/repos/:name" element={<LegacyRepoRedirect />} />
            <Route path="/schema" element={<Navigate to="/sources/database" replace />} />
            <Route path="/data" element={<Navigate to="/" replace />} />
            <Route path="/data/:id" element={<LegacyDatasetRedirect />} />
            <Route path="/architecture" element={<Navigate to="/cross/architecture" replace />} />
            <Route path="/flows" element={<Navigate to="/cross/flows" replace />} />
          </Routes>
        </main>
      </div>
      <AtlasPanel />
    </AtlasProvider>
  );
}
