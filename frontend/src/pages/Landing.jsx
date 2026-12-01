import { useEffect, useRef, useState } from 'react';
import './landing.css';

/**
 * Public marketing page. `onStart` is the primary action: Google sign-in when
 * signed out, or "open the workspace" when already signed in / demo mode.
 */
export default function Landing({ onStart, startLabel = 'Map my system', signedIn = false, error, onGuest, guest, notice }) {
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useReveal();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const nav = [['Features', '#features'], ['How it works', '#how-it-works'], ['Ask Atlas', '#ask'], ['FAQ', '#faq']];

  return (
    <div className="lp">
      <header className={`lp-header${scrolled ? ' scrolled' : ''}`}>
        <div className="lp-container lp-header-row">
          <a href="#top" className="lp-wordmark" onClick={() => setMenu(false)}><Spark size={20} /> SYSTEMATLAS</a>
          <nav className="lp-nav">
            {nav.map(([l, h]) => <a key={h} href={h}>{l}</a>)}
          </nav>
          <div className="lp-header-cta">
            {!signedIn && <button className="lp-pill ghost" onClick={onStart}>Log in</button>}
            <button className="lp-pill dark" onClick={onStart}>{signedIn ? 'Open workspace' : 'Get started'}</button>
          </div>
          <button className="lp-burger" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <span /><span /><span />
          </button>
        </div>
        <div className={`lp-mobile-menu${menu ? ' open' : ''}`}>
          {nav.map(([l, h]) => <a key={h} href={h} onClick={() => setMenu(false)}>{l}</a>)}
          <button className="lp-pill dark" onClick={() => { setMenu(false); onStart(); }}>
            {signedIn ? 'Open workspace' : 'Get started'}
          </button>
        </div>
      </header>

      <main id="top">
        <Hero onStart={onStart} startLabel={startLabel} error={error} onGuest={onGuest} guest={guest} notice={notice} />
        <Marquee />
        <Features />
        <HowItWorks />
        <Numbers />
        <AskDemo />
        <Faq />
        <Cta onStart={onStart} startLabel={startLabel} />
      </main>
      <Footer />
    </div>
  );
}

/* ------------------------------------------------------------------ hero */

function Hero({ onStart, startLabel, error, onGuest, guest, notice }) {
  const ref = useRef(null);
  // Mouse parallax: write the pointer offset into CSS vars; layers multiply it.
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--mx', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    ref.current.style.setProperty('--my', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  return (
    <section className="lp-hero" ref={ref} onMouseMove={onMove}>
      <div className="lp-container lp-hero-grid">
        <div className="lp-hero-copy">
          <div className="lp-badge lp-rise" style={{ '--d': 0 }}>
            <span className="lp-badge-icon"><Spark size={14} color="#fff" /></span>
            ENGINEERING INTELLIGENCE PLATFORM
          </div>
          <h1 className="lp-h1">
            <span className="lp-rise" style={{ '--d': 1 }}>Map it.</span>
            <span className="lp-rise" style={{ '--d': 2 }}>Ask it.</span>
          </h1>
          <p className="lp-lead lp-rise" style={{ '--d': 3 }}>
            Drop in your repositories, databases and datasets. SystemAtlas indexes them into one
            evidence-backed knowledge graph, so you can trace any value from the button on screen to
            the column in the table and ask about it in plain English.
          </p>
          <div className="lp-rise" style={{ '--d': 4 }}>
            {notice && <div className="lp-notice" role="status">{notice}</div>}
            <button className="lp-cta" onClick={onStart}>{startLabel} <span aria-hidden>→</span></button>
            {onGuest && guest && (
              <div className="lp-guest">
                <button className="lp-guest-btn" onClick={onGuest}>
                  <span className="lp-guest-clock" aria-hidden>⏱</span> Try it free for {guest.ttlMinutes} min, no sign-in
                </button>
                <p className="lp-guest-note">
                  Demo system preloaded · nothing is saved, everything is deleted when the {guest.ttlMinutes} minutes end ·
                  {' '}{guest.askLimit} Ask Atlas questions, which are answered by Google Gemini · uploads up to {guest.uploadMb} MB
                </p>
              </div>
            )}
            {error && <div className="lp-error">{error}</div>}
          </div>
          <div className="lp-proof lp-rise" style={{ '--d': 5 }}>
            <span className="lp-proof-dots"><i style={{ background: 'var(--pink)' }} /><i style={{ background: 'var(--yellow)' }} /><i style={{ background: 'var(--mint)' }} /></span>
            Built for engineers who inherit other people's systems
          </div>
        </div>
        <HeroArt />
      </div>
    </section>
  );
}

const PIPE = [
  { k: 'UI', c: 'var(--sky)' },
  { k: 'API', c: 'var(--yellow)' },
  { k: 'SVC', c: 'var(--mint)' },
  { k: 'SQL', c: '#fff' },
];

function HeroArt() {
  // 64px modules arranged around a pill that "traces" a request through four layers.
  const cells = [
    [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0],
    [0, 1], [1, 1], [10, 1], [0, 2], [10, 2],
    [2, 4], [3, 4], [8, 4], [9, 3],
  ];
  return (
    <div className="lp-art" aria-hidden>
      <div className="lp-art-cells">
        {cells.map(([x, y], i) => <span key={i} style={{ left: x * 64, top: y * 64 + 192 }} />)}
        <span className="pinkfill" style={{ left: 576, top: 0 }} />
        <span style={{ left: 512, top: 128 }} />
        <span style={{ left: 448, top: 128 }} />
      </div>
      <div className="lp-pill-art">
        <div className="lp-record"><div className="lp-record-ring" /><Spark size={34} /></div>
        <div className="lp-pipe">
          {PIPE.map((p, i) => (
            <div className="lp-pipe-step" key={p.k} style={{ '--i': i }}>
              <span className="lp-pipe-node" style={{ background: p.c }}>{p.k}</span>
              {i < PIPE.length - 1 && <span className="lp-pipe-wire"><i /></span>}
            </div>
          ))}
        </div>
      </div>
      <div className="lp-orbit">
        <svg viewBox="0 0 120 120">
          <defs><path id="orbit" d="M60 60 m-46 0 a46 46 0 1 1 92 0 a46 46 0 1 1 -92 0" /></defs>
          <text><textPath href="#orbit">INDEX · TRACE · VERIFY · ASK · INDEX · TRACE · VERIFY · ASK ·</textPath></text>
        </svg>
        <Spark size={44} />
      </div>
      <Spark className="lp-star s1" size={58} />
      <Spark className="lp-star s2" size={46} />
      <div className="lp-float-card">
        <div className="mono">orders.total_amount</div>
        <div className="lp-float-path">RevenueCard → GET /api/analytics/revenue</div>
        <span className="chip-ok">✓ verified</span>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- marquee */

const STACK = ['React', 'Express', 'FastAPI', 'Flask', 'TypeScript', 'Python', 'SQLite', 'PostgreSQL DDL', 'CSV', 'Go', 'Java', 'LangGraph', 'Gemini', 'Claude'];

function Marquee() {
  const row = STACK.map((s) => <span key={s} className="lp-tech"><Spark size={12} /> {s}</span>);
  return (
    <div className="lp-marquee" aria-label="Supported stacks">
      <div className="lp-marquee-track">{row}{row}</div>
    </div>
  );
}

/* -------------------------------------------------------------- features */

const FEATURES = [
  { icon: '✦', bg: 'var(--orange)', title: 'Ask Atlas', span: 7,
    body: 'A multi-agent assistant that answers questions about your whole system. Every claim is checked against the index and cited by file and line before you see it.' },
  { icon: '⬡', bg: 'var(--yellow)', title: 'Architecture Map', span: 5,
    body: 'A live, zoomable map of components, endpoints, services and tables, with animated data flow drawn from static analysis rather than guesswork.' },
  { icon: '⇄', bg: 'var(--pink)', title: 'End-to-End Flows', span: 5,
    body: 'Follow one request from UI component to API call, handler, repository and table, with the code shown at each step.' },
  { icon: '⛁', bg: 'var(--mint)', title: 'Data that explains itself', span: 7,
    body: 'Schema diagrams, a read-only SQL workbench, dataset statistics and anomaly detection, all linked to the code that reads and writes them.' },
];

function Features() {
  return (
    <section id="features" className="lp-section">
      <div className="lp-container">
        <h2 className="lp-h2 center lp-reveal">One graph.<br />Every layer.</h2>
        <div className="lp-bento">
          {FEATURES.map((f, i) => (
            <article key={f.title} className="lp-bento-card lp-reveal" style={{ '--span': f.span, '--d': i % 2 }}>
              <span className="lp-icon" style={{ background: f.bg }}>{f.icon}</span>
              <h3 className="lp-h3">{f.title}</h3>
              <p>{f.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- how it works */

const STEPS = [
  { n: '01', title: 'Connect', body: 'Upload a repo as a zip, attach a SQLite file or DDL schema, or drop in a CSV. Your workspace is private to your Google account.' },
  { n: '02', title: 'Index', body: 'SystemAtlas parses imports, routes, HTTP calls, SQL and env vars across JS/TS and Python, then links them into one knowledge graph.', hot: true },
  { n: '03', title: 'Trace & ask', body: 'Open the architecture map, follow a value end to end, or ask Atlas. Answers come with evidence cards, not vibes.' },
];

function HowItWorks() {
  return (
    <section id="how-it-works" className="lp-section">
      <div className="lp-container lp-how">
        <div className="lp-how-intro lp-reveal">
          <h2 className="lp-h2">From zip to<br />answers</h2>
          <p className="lp-lead">No agents to install and no config files. If it's in the code, SystemAtlas can show you where.</p>
          <Spark className="lp-how-star" size={64} />
        </div>
        <div className="lp-how-steps">
          {STEPS.map((s) => (
            <article key={s.n} className={`lp-step lp-reveal${s.hot ? ' hot' : ''}`}>
              <span className="lp-step-n">{s.n}</span>
              <h3 className="lp-h3">{s.title}</h3>
              <p>{s.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- numbers */

const NUMBERS = [
  ['3', 'Source types: code, databases, datasets'],
  ['4', 'Layers traced, UI → API → service → table'],
  ['0', 'Writes. The SQL gate is read-only'],
  ['L:42', 'File-and-line evidence on every answer'],
];

function Numbers() {
  return (
    <section className="lp-section tight">
      <div className="lp-container lp-numbers lp-reveal">
        {NUMBERS.map(([v, l]) => (
          <div key={v} className="lp-number">
            <div className="lp-number-v">{v}</div>
            <div className="lp-number-l">{l}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- ask demo */

const QA = [
  { q: 'Where does the revenue number on the dashboard come from?',
    a: 'DashboardPage calls fetchRevenueSummary(), which hits GET /api/analytics/revenue. That route calls analyticsService.revenueSummary(), which reads SUM(orders.total_amount) for paid, shipped and delivered orders.',
    ev: ['shopfront/src/pages/DashboardPage.jsx:12', 'shop-api/src/routes/analytics.js:7', 'shop-api/src/repositories/analyticsRepository.js:8'] },
  { q: 'Which endpoint writes to the payments table?',
    a: 'POST /api/payments. The route hands off to paymentService, which calls paymentRepository.insertPayment(). The router is mounted behind the requireAuth middleware.',
    ev: ['shop-api/src/routes/payments.js:8', 'shop-api/src/repositories/paymentRepository.js:5', 'shop-api/src/index.js:21'] },
  { q: 'Anything strange in the monthly sales data?',
    a: 'Yes. North America in 2025-06 is a sharp outlier against its own trend while the other regions hold steady. The holiday months also spike, but that pattern repeats every year.',
    ev: ['monthly_sales.csv · 2025-06 · NA', 'anomaly detector'] },
];

function AskDemo() {
  const [i, setI] = useState(0);
  const [typed, setTyped] = useState('');
  const qa = QA[i];
  useEffect(() => {
    setTyped('');
    let n = 0;
    const t = setInterval(() => {
      n += 2;
      setTyped(qa.a.slice(0, n));
      if (n >= qa.a.length) clearInterval(t);
    }, 22);
    const next = setTimeout(() => setI((x) => (x + 1) % QA.length), 9000);
    return () => { clearInterval(t); clearTimeout(next); };
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = typed.length >= qa.a.length;

  return (
    <section id="ask" className="lp-section gray">
      <div className="lp-container">
        <h2 className="lp-h2 center lp-reveal">Ask in plain English</h2>
        <div className="lp-ask lp-reveal">
          <div className="lp-ask-tabs">
            {QA.map((x, k) => (
              <button key={k} className={k === i ? 'on' : ''} onClick={() => setI(k)}>{x.q}</button>
            ))}
          </div>
          <div className="lp-chat">
            <div className="lp-chat-head"><Spark size={16} /> ASK ATLAS <span className="lp-live" /> live demo</div>
            <div className="lp-bubble q">{qa.q}</div>
            <div className="lp-bubble a">
              {typed}{!done && <span className="lp-caret" />}
              {done && (
                <div className="lp-ev">
                  {qa.ev.map((e) => <span key={e}>{e}</span>)}
                  <span className="ok">✓ claims verified</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- faq */

const FAQS = [
  ['What can I connect?', 'Code repositories (zip upload), SQLite database files or DDL-only schemas, and CSV datasets. Each source gets its own workspace, and Atlas reasons across all of them.'],
  ['Which languages are supported?', 'JavaScript and TypeScript get full-depth tracing, as does Python (Flask and FastAPI routes, SQL, imports). Go, Java, Ruby, PHP, C#, Rust and SQL files are indexed structurally.'],
  ['Does it make things up?', 'Facts come from static analysis. The LLM only writes narrative over verified evidence, and structured claims are checked against the index before the answer is shown.'],
  ['Is my code private?', 'Yes. You sign in with Google, and each account gets an isolated workspace. Nobody else can see or query your sources.'],
  ['Can it change my database?', 'No. All SQL goes through a read-only validator, so writes and DDL are rejected before they run.'],
  ['What does it cost?', "It's free while in beta."],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section id="faq" className="lp-section">
      <div className="lp-container narrow">
        <h2 className="lp-h2 center lp-reveal">Questions, answered</h2>
        <div className="lp-faq lp-reveal">
          {FAQS.map(([q, a], k) => (
            <div key={q} className={`lp-faq-item${open === k ? ' open' : ''}`}>
              <button onClick={() => setOpen(open === k ? -1 : k)} aria-expanded={open === k}>
                {q}<span className="lp-chev">⌄</span>
              </button>
              <div className="lp-faq-body"><div><p>{a}</p></div></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ cta/footer */

function Cta({ onStart, startLabel }) {
  return (
    <section className="lp-cta-band">
      <div className="lp-cta-inner lp-reveal">
        <h2 className="lp-h2">Ready to see<br />your system?</h2>
        <p>Connect a repo and get a map in under a minute.</p>
        <button className="lp-cta dark" onClick={onStart}>{startLabel} <span aria-hidden>→</span></button>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="lp-footer">
      <div className="lp-container lp-footer-top">
        <div>
          <span className="lp-footer-spark"><Spark size={22} /></span>
          <p>Engineering intelligence for systems you didn't write.</p>
          <a href="https://github.com/data-groot/System-Atlas-AI" target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
        <div className="lp-footer-links">
          <strong>Product</strong>
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
          <a href="#faq">FAQ</a>
        </div>
      </div>
      <div className="lp-container lp-footer-meta">
        <span>© {new Date().getFullYear()} SystemAtlas AI</span>
        <span><span className="lp-live" /> All systems operational</span>
      </div>
      <div className="lp-giant" aria-hidden>SYSTEMATLAS</div>
    </footer>
  );
}

/* --------------------------------------------------------------- helpers */

export function Spark({ size = 24, color = 'currentColor', className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path d="M50 0 C54 38 62 46 100 50 C62 54 54 62 50 100 C46 62 38 54 0 50 C38 46 46 38 50 0Z" fill={color} />
    </svg>
  );
}

/** Adds `.in` to `.reveal` elements as they scroll into view. */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.lp .lp-reveal');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}
