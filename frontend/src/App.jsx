import { Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
import HomePage from './pages/HomePage.jsx';
import AskPage from './pages/AskPage.jsx';
import ReposPage from './pages/ReposPage.jsx';
import RepoDetailPage from './pages/RepoDetailPage.jsx';
import DataExplorerPage from './pages/DataExplorerPage.jsx';
import DatasetDetailPage from './pages/DatasetDetailPage.jsx';
import SchemaExplorerPage from './pages/SchemaExplorerPage.jsx';
import ArchitectureMapPage from './pages/ArchitectureMapPage.jsx';
import FlowsPage from './pages/FlowsPage.jsx';
import OnboardingPage from './pages/OnboardingPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

const CRUMB_LABELS = {
  ask: 'Ask Atlas',
  repos: 'Repositories',
  data: 'Data Explorer',
  schema: 'Schema Explorer',
  architecture: 'Architecture Map',
  flows: 'Request Flows',
  onboarding: 'Onboarding',
  reports: 'Reports',
  settings: 'Settings',
};

function Breadcrumbs() {
  const { pathname } = useLocation();
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 0) return <div className="crumbs"><span className="current">Workspace</span></div>;

  const crumbs = [{ to: '/', label: 'Workspace' }];
  let acc = '';
  for (const seg of segments) {
    acc += `/${seg}`;
    crumbs.push({ to: acc, label: CRUMB_LABELS[seg] || decodeURIComponent(seg) });
  }
  return (
    <div className="crumbs">
      {crumbs.map((c, i) => (
        <span key={c.to} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          {i > 0 && <span className="sep">›</span>}
          {i === crumbs.length - 1
            ? <span className="current">{c.label}</span>
            : <Link to={c.to}>{c.label}</Link>}
        </span>
      ))}
    </div>
  );
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="logo">🗺</span> SystemAtlas AI
        </Link>
        <Breadcrumbs />
        <div className="actions">
          <button className="primary" onClick={() => navigate('/ask')}>✦ Ask Atlas</button>
          <button className="ghost" title="Settings" onClick={() => navigate('/settings')}>⚙</button>
        </div>
      </header>

      <main className="page" key={location.pathname}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/ask" element={<AskPage />} />
          <Route path="/repos" element={<ReposPage />} />
          <Route path="/repos/:name" element={<RepoDetailPage />} />
          <Route path="/data" element={<DataExplorerPage />} />
          <Route path="/data/:id" element={<DatasetDetailPage />} />
          <Route path="/schema" element={<SchemaExplorerPage />} />
          <Route path="/architecture" element={<ArchitectureMapPage />} />
          <Route path="/flows" element={<FlowsPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
    </>
  );
}
