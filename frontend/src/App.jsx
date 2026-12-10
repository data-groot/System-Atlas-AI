import { useEffect, useState } from 'react';
import { Routes, Route, Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AtlasProvider, useAtlas } from './context/AtlasContext.jsx';
import { AuthProvider, useAuth, GUEST_ENDED_KEY } from './context/AuthContext.jsx';
import GuestTimer from './components/GuestTimer.jsx';
import AtlasPanel from './components/AtlasPanel.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import Landing, { Spark } from './pages/Landing.jsx';
import { chapterFor } from './components/SourceBook.jsx';
import { warp, WarpLayer } from './components/Warp.jsx';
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
import ImpactPage from './pages/ImpactPage.jsx';
import DriftPage from './pages/DriftPage.jsx';

function TopBar({ onPalette }) {
  const atlas = useAtlas();
  const auth = useAuth();
  const chapter = chapterFor(useLocation().pathname);
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <span className="logo"><Spark size={16} /></span> <span className="brand-text">SystemAtlas</span>
      </Link>
      {chapter && (
        <nav className="crumbs-book" aria-label="Breadcrumb">
          <Link to={chapter.href} className="crumb-book" onClick={(e) => { e.preventDefault(); warp(chapter.href, 'out'); }}>📖 <span>Book</span></Link>
          <span className="crumb-sep">›</span>
          <span className="crumb-here">{chapter.title}</span>
        </nav>
      )}
      <button className="cmdk-trigger" aria-label="Search or jump to" onClick={onPalette}>
        <span className="cmdk-ico" aria-hidden>⌕</span><span className="cmdk-text">Search or jump to…</span><kbd>{isMac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      <span style={{ flex: 1 }} />
      <div className="actions">
        <button className="primary" onClick={() => atlas.setOpen(!atlas.open)}>✦ <span className="hide-sm">Ask Atlas</span></button>
        {auth.user?.isGuest && <GuestTimer />}
        {auth.status === 'signed-in' && auth.user && !auth.user.isGuest && (
          <div className="user-chip" title={auth.user.email || ''}>
            {auth.user.photo
              ? <img className="user-avatar" src={auth.user.photo} alt="" referrerPolicy="no-referrer" />
              : <span className="user-avatar user-avatar-fallback">{(auth.user.name || auth.user.email || '?')[0]}</span>}
            <span className="user-name">{auth.user.name || auth.user.email}</span>
            <button className="ghost signout" onClick={auth.logout}>Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}

/** Signed-out visitors get the public landing page; every CTA starts Google sign-in. */
function LoginScreen() {
  const auth = useAuth();
  const [error, setError] = useState(null);
  const [ended] = useState(() => sessionStorage.getItem(GUEST_ENDED_KEY) === '1');
  const start = async () => {
    setError(null);
    try { await auth.login(); } catch (err) { setError(err.message); }
  };
  const guest = async () => {
    setError(null);
    try { await auth.loginGuest(); } catch (err) { setError(`Couldn't start a guest session: ${err.message}`); }
  };
  return (
    <Landing onStart={start} startLabel="Continue with Google" error={error}
      onGuest={guest} guest={auth.guestCfg}
      notice={ended ? 'Your guest session ended and everything in it was deleted. Sign in with Google to keep your work, or start another guest session.' : null} />
  );
}

/** Floating button on every feature page: warp back to this page's chapter in the book. */
function ReturnToBook() {
  const chapter = chapterFor(useLocation().pathname);
  if (!chapter) return null;
  return (
    <button className="book-return" aria-label="Back to the book" title="Back to the book" onClick={() => warp(chapter.href, 'out')}>
      <span className="br-icon" aria-hidden>📖</span><span className="br-label">Back to the book</span>
    </button>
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
  const location = useLocation();
  const navigate = useNavigate();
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
  if (location.pathname === '/welcome') return <Landing signedIn onStart={() => navigate('/')} startLabel="Open my workspace" />;
  return <Shell />;
}

function Shell() {
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  return (
    <AtlasProvider>
      <TopBar onPalette={() => setPaletteOpen(true)} />
      <div className="app-shell">
        <main className="page" key={location.pathname}>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/sources/repo/:name/:tab?" element={<RepoWorkspace />} />
            <Route path="/sources/database/:tab?" element={<DatabaseWorkspace />} />
            <Route path="/sources/dataset/:id/:tab?" element={<DatasetWorkspace />} />
            <Route path="/cross/architecture" element={<CrossArchitecturePage />} />
            <Route path="/cross/flows" element={<CrossFlowsPage />} />
            <Route path="/cross/search" element={<CrossSearchPage />} />
            <Route path="/cross/impact" element={<ImpactPage />} />
            <Route path="/cross/drift" element={<DriftPage />} />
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
      <CommandPalette open={paletteOpen} setOpen={setPaletteOpen} />
      <ReturnToBook />
      <WarpLayer />
    </AtlasProvider>
  );
}
