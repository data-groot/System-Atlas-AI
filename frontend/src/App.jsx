import { useEffect, useState } from 'react';
import { Routes, Route, NavLink, Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { AtlasProvider, useAtlas } from './context/AtlasContext.jsx';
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
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <span className="logo">🗺</span> SystemAtlas AI
      </Link>
      <span style={{ flex: 1 }} />
      <div className="actions">
        <button className="primary" onClick={() => atlas.setOpen(!atlas.open)}>✦ Ask Atlas</button>
      </div>
    </header>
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
