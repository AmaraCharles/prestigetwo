import { useEffect, useState } from 'react';
import {
  ArrowRight, Building2, Check as CheckIcon, HandCoins, Headset, Landmark, Mail, MapPin, Menu, Phone, PiggyBank, ShieldCheck, X, Zap,
} from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { useApp, useFetch, useAction } from '../app.jsx';
import { post, tokens, formBody } from '../api.js';
import { Logo, BuildingArt } from '../brand.jsx';
import { Button, Card, Field, Input, Textarea, Check, Alert, Money, Empty } from '../ui.jsx';

function CookieBanner() {
  const { settings } = useApp();
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem('nb_cookie') === '1'; } catch { return false; } });
  if (!settings.cookie_enabled || seen) return null;
  return (
    <div className="card card-b cookie row between">
      <span>{settings.cookie_text}</span>
      <Button size="sm" onClick={() => { try { localStorage.setItem('nb_cookie', '1'); } catch { /* ignore */ } setSeen(true); }}>Accept</Button>
    </div>
  );
}

export function PublicLayout() {
  const { settings, t } = useApp();
  const fe = settings.frontend;
  const loggedIn = !!tokens.get('user');
  const [run] = useAction();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const account = loggedIn ? <Link className="btn pill" to="/user/dashboard">{t('Dashboard')}</Link> : (
    <>
      <Link className="btn pill outline" to="/login">{t('Login')}</Link>
      {settings.registration && <Link className="btn pill" to="/register">{t('Open Account')}</Link>}
    </>
  );
  return (
    <>
      <header className="pub-nav">
        <div className="inner">
          <Link to="/" className="pub-brand">
            <Logo size={58} />
            <span><span className="name">{settings.site_name}</span>{fe.tagline && <em>{fe.tagline}</em>}</span>
          </Link>
          <span className="vdiv hide-md" />
          <nav className={`pub-links ${open ? 'open' : ''}`} aria-label="Main">
            <NavLink to="/" end>{t('Home')}</NavLink>
            <NavLink to="/plans">{t('Plans')}</NavLink>
            {settings.modules.branch && <NavLink to="/branches">{t('Branches')}</NavLink>}
            {settings.pages.filter((p) => p.in_menu).map((p) => <NavLink key={p.slug} to={`/p/${p.slug}`}>{p.title}</NavLink>)}
            <NavLink to="/contact">{t('Help & Support')}</NavLink>
            <div className="pub-links-cta">{account}</div>
          </nav>
          <div className="pub-actions">
            <span className="vdiv hide-md" />
            <div className="pub-cta">{account}</div>
            <button type="button" className="icon-btn pub-burger" onClick={() => setOpen((o) => !o)} aria-label="Menu" aria-expanded={open}>
              {open ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>
      </header>
      <Outlet />
      <footer className="footer">
        <div className="wrap footer-grid">
          <div>
            <Link to="/" className="pub-brand"><Logo size={46} /><span><span className="name">{settings.site_name}</span>{fe.tagline && <em>{fe.tagline}</em>}</span></Link>
            <p className="footer-text">{fe.footer_text}</p>
          </div>
          <div className="footer-col">
            <strong>{t('Explore')}</strong>
            <Link to="/plans">{t('Products & rates')}</Link>
            {settings.modules.branch && <Link to="/branches">{t('Branches')}</Link>}
            {settings.pages.filter((p) => p.in_menu).map((p) => <Link key={p.slug} to={`/p/${p.slug}`}>{p.title}</Link>)}
            <Link to="/contact">{t('Help & Support')}</Link>
            <Link to="/login">{t('Online banking login')}</Link>
          </div>
          <div className="footer-col">
            <strong>{t('Contact')}</strong>
            {fe.contact_email && <span><Mail size={15} /> {fe.contact_email}</span>}
            {fe.contact_phone && <span><Phone size={15} /> {fe.contact_phone}</span>}
            {fe.contact_address && <span><MapPin size={15} /> {fe.contact_address}</span>}
          </div>
          <div className="footer-col">
            <strong>{t('Newsletter')}</strong>
            <form className="row" onSubmit={async (e) => { e.preventDefault(); const f = e.target; const r = await run(() => post('/public/subscribe', formBody(f))); if (r) f.reset(); }}>
              <div style={{ flex: 1, minWidth: 0 }}><Input name="email" type="email" required placeholder="you@example.com" aria-label="Email" /></div>
              <Button type="submit" className="pill">{t('Subscribe')}</Button>
            </form>
            <div className="row small">{settings.pages.filter((p) => p.in_footer).map((p) => <Link key={p.slug} to={`/p/${p.slug}`}>{p.title}</Link>)}</div>
          </div>
        </div>
        <div className="wrap footer-bottom">© {new Date().getFullYear()} {settings.site_name}</div>
      </footer>
      <CookieBanner />
    </>
  );
}

const FEATURE_ICONS = [Zap, PiggyBank, Landmark, HandCoins, ShieldCheck, Building2];

export function Home() {
  const { settings, t } = useApp();
  const fe = settings.frontend;
  const plans = useFetch('/public/plans');
  const lines = String(fe.hero_title || '').split(/(?<=[.!?])\s+/);
  const trust = [
    { Icon: ShieldCheck, text: 'Your Security, Our Priority' },
    { Icon: Zap, text: 'Instant Transactions' },
    { Icon: Headset, text: 'Dedicated Support' },
  ];
  return (
    <>
      <section className="hero">
        <div className="hero-art">{fe.hero_image ? <img src={fe.hero_image} alt="" /> : <BuildingArt name={settings.site_name} />}</div>
        <div className="wrap hero-copy">
          <h1>{lines.map((l, i) => <span key={i}>{l}</span>)}</h1>
          <p>{fe.hero_subtitle}</p>
          <div className="hero-cta">
            {settings.registration && <Link className="btn pill lg" to="/register">{t('Open an Account')} <ArrowRight size={20} /></Link>}
            <Link className="text-link" to="/plans">{t('Explore Our Services')} <ArrowRight size={18} /></Link>
          </div>
        </div>
      </section>

      <section className="trust">
        <div className="wrap trust-in">
          {trust.map(({ Icon, text }) => (
            <div key={text} className="trust-i"><Icon size={44} strokeWidth={1.5} /><span>{t(text)}</span></div>
          ))}
        </div>
        <svg className="wave" viewBox="0 0 1440 110" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 110v-8c420 6 820-4 1110-34 130-13 240-34 330-58v100z" fill="var(--primary)" />
        </svg>
      </section>

      <section className="section"><div className="wrap">
        <h2 className="serif">{fe.about_title}</h2>
        <p className="lead">{fe.about_text}</p>
        <div className="grid g3" style={{ marginTop: 32 }}>
          {fe.features.map((f, i) => {
            const Icon = FEATURE_ICONS[i % FEATURE_ICONS.length];
            return <div className="feature" key={i}><div className="ico"><Icon size={24} strokeWidth={1.8} /></div><h3>{f.title}</h3><p>{f.text}</p></div>;
          })}
        </div>
      </div></section>

      {plans.data && settings.modules.dps && plans.data.dps.length > 0 && (
        <section className="section tint"><div className="wrap">
          <div className="section-h"><h2 className="serif">Popular savings plans</h2><Link to="/plans" className="text-link">{t('See all plans')} <ArrowRight size={18} /></Link></div>
          <div className="grid g3">{plans.data.dps.slice(0, 3).map((p) => <DpsPlanCard key={p.id} p={p} />)}</div>
        </div></section>
      )}

      <section className="section"><div className="wrap narrow">
        <h2 className="serif">Frequently asked questions</h2>
        <div className="faq">{fe.faq.map((f, i) => <details key={i} className="card"><summary>{f.q}</summary><p className="muted">{f.a}</p></details>)}</div>
      </div></section>

      {settings.registration && (
        <section className="section"><div className="wrap">
          <div className="cta-band">
            <div><h2 className="serif">{t('Ready to bank smarter?')}</h2><p>{t('Open your account online in minutes.')}</p></div>
            <Link className="btn pill white lg" to="/register">{t('Open an Account')} <ArrowRight size={20} /></Link>
          </div>
        </div></section>
      )}
    </>
  );
}

function PlanShell({ name, kicker, featured, figure, figureNote, items, note, action }) {
  return (
    <div className={`card plan${featured ? ' featured' : ''}`}>
      {featured && <span className="plan-flag">Most popular</span>}
      <div className="plan-kicker">{kicker}</div>
      <h3>{name}</h3>
      <div className="plan-figure"><div className="big">{figure}</div><div className="muted small">{figureNote}</div></div>
      <ul className="plan-list">{items.filter(Boolean).map((x, i) => <li key={i}><CheckIcon size={16} /><span>{x}</span></li>)}</ul>
      {note && <div className="plan-note">{note}</div>}
      {action && <div className="plan-action">{action}</div>}
    </div>
  );
}

export function DpsPlanCard({ p, action, featured }) {
  const total = p.per_installment * p.total_installment;
  return (
    <PlanShell name={p.name} kicker="Savings plan" featured={featured} action={action}
      figure={<>{p.interest_rate}<small>%</small></>} figureNote="interest at maturity"
      items={[<><Money value={p.per_installment} /> every {p.installment_interval} days</>, <>{p.total_installment} installments in total</>,
        <>You deposit <Money value={total} /></>, <>You receive <strong><Money value={total * (1 + p.interest_rate / 100)} /></strong></>]} />
  );
}
export function FdrPlanCard({ p, action, featured }) {
  return (
    <PlanShell name={p.name} kicker="Fixed deposit" featured={featured} action={action}
      figure={<>{p.interest_rate}<small>%</small></>} figureNote={`interest every ${p.installment_interval} days`}
      items={[<>Term: <strong>{p.locked_days} days</strong></>, <>Deposit <Money value={p.min_amount} /> – <Money value={p.max_amount} /></>,
        'Interest paid straight to your balance', 'Deposit returned when you close after the term']} />
  );
}
export function LoanPlanCard({ p, action, featured }) {
  return (
    <PlanShell name={p.name} kicker="Loan" featured={featured} action={action}
      figure={<>{p.total_installment}<small> payments</small></>} figureNote={`of ${p.installment_percent}% each, every ${p.installment_interval} days`}
      items={[<>Borrow <Money value={p.min_amount} /> – <Money value={p.max_amount} /></>,
        <>Total repayable: <strong>{(p.installment_percent * p.total_installment).toFixed(2)}%</strong> of the loan</>,
        !p.instructions && 'Repaid automatically from your balance']}
      note={p.instructions} />
  );
}

// ------------------------------------------------------------------ auth pages
function AuthCard({ title, subtitle, children, footer }) {
  const { settings } = useApp();
  return (
    <div className="auth-wrap">
      <div className="auth-card stack">
        <Link to="/" className="pub-brand auth-brand"><Logo size={50} /><span><span className="name">{settings.site_name}</span>{settings.frontend.tagline && <em>{settings.frontend.tagline}</em>}</span></Link>
        <div className="card card-b stack">
          <div><h2>{title}</h2>{subtitle && <p className="muted">{subtitle}</p>}</div>
          {children}
        </div>
        {footer && <div className="muted" style={{ textAlign: 'center' }}>{footer}</div>}
      </div>
    </div>
  );
}

const LOGIN = {
  user: { title: 'Welcome back', field: 'username', label: 'Username or email', home: '/user/dashboard' },
  admin: { title: 'Admin sign in', field: 'username', label: 'Username or email', home: '/admin/dashboard' },
  staff: { title: 'Branch staff sign in', field: 'email', label: 'Email', home: '/staff/dashboard' },
};

export function Login({ guard = 'user' }) {
  const cfg = LOGIN[guard];
  const { settings } = useApp();
  const [run, busy] = useAction();
  const nav = useNavigate();
  const loc = useLocation();
  const [banned, setBanned] = useState(null);
  const [needCode, setNeedCode] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBanned(null);
    try {
      const r = await post(`/auth/${guard}/login`, formBody(e.target));
      tokens.set(guard, r.token);
      nav(loc.state?.from || cfg.home, { replace: true });
    } catch (err) {
      if (err.data?.code === 'BANNED') setBanned(err.data.reason || 'No reason provided');
      else if (err.data?.code === 'TWO_FACTOR_REQUIRED' && !needCode) setNeedCode(true);
      else run(() => Promise.reject(err));
    }
  };
  return (
    <AuthCard title={cfg.title} footer={guard === 'user' && settings.registration ? <>New here? <Link to="/register">Create an account</Link></> : null}>
      {banned && <Alert tone="danger">Your account is banned. Reason: {banned}</Alert>}
      {settings.maintenance && guard !== 'admin' && <Alert tone="warn">{settings.maintenance_message}</Alert>}
      <form className="stack" onSubmit={submit}>
        <Field label={cfg.label} required><Input name={cfg.field} required autoComplete="username" /></Field>
        <Field label="Password" required><Input name="password" type="password" required autoComplete="current-password" /></Field>
        {needCode && <Field label="Authenticator code" required><Input name="code" className="input otp-input" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus required /></Field>}
        <div className="row between"><span /><Link to={`/forgot/${guard}`}>Forgot password?</Link></div>
        <Button type="submit" block loading={busy}>Sign in</Button>
      </form>
    </AuthCard>
  );
}

export function Register() {
  const { settings } = useApp();
  const [params] = useSearchParams();
  const [run, busy] = useAction();
  const nav = useNavigate();
  if (!settings.registration) return <AuthCard title="Registration closed"><Alert tone="warn">New registrations are currently disabled.</Alert></AuthCard>;
  const submit = async (e) => {
    e.preventDefault();
    const body = formBody(e.target);
    body.agree = !!body.agree;
    const r = await run(() => post('/auth/user/register', body));
    if (r) { tokens.set('user', r.token); nav(r.needs.length ? '/user/authorize' : '/user/dashboard'); }
  };
  return (
    <AuthCard title="Open your account" subtitle="It takes less than two minutes." footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <Field label="First name" required><Input name="firstname" required /></Field>
          <Field label="Last name" required><Input name="lastname" required /></Field>
          <Field label="Username" required full><Input name="username" required pattern="[A-Za-z0-9_]{4,30}" title="4-30 letters, numbers or underscores" /></Field>
          <Field label="Email" required full><Input name="email" type="email" required /></Field>
          <Field label="Mobile"><Input name="mobile" type="tel" /></Field>
          <Field label="Country"><Input name="country" /></Field>
          <Field label="Password" required><Input name="password" type="password" minLength={8} required autoComplete="new-password" /></Field>
          <Field label="Confirm password" required><Input name="password_confirmation" type="password" minLength={8} required autoComplete="new-password" /></Field>
          {settings.modules.referral && <Field label="Referred by (username)" full><Input name="ref" defaultValue={params.get('ref') || ''} /></Field>}
        </div>
        <Check name="agree" value="1" required label={<span>I agree to the <Link to="/p/terms">terms</Link> and <Link to="/p/privacy-policy">privacy policy</Link></span>} />
        <Button type="submit" block loading={busy}>Create account</Button>
      </form>
    </AuthCard>
  );
}

export function Forgot() {
  const { guard = 'user' } = useParams();
  const { settings } = useApp();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [run, busy] = useAction();
  const nav = useNavigate();
  const loginPath = guard === 'user' ? '/login' : `/${guard}/login`;
  return (
    <AuthCard title="Reset password" footer={<Link to={loginPath}>Back to sign in</Link>}>
      {settings.screen_inbox && <Alert tone="warn">Email delivery isn’t switched on yet, so reset codes can’t be emailed. After requesting a code, <Link to="/contact">contact support</Link>; we’ll confirm your identity and give it to you.</Alert>}
      {step === 1 && (
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); const em = new FormData(e.target).get('email'); if (await run(() => post(`/auth/${guard}/forgot`, { email: em }))) { setEmail(em); setStep(2); } }}>
          <p className="muted">Enter your account email and we'll send you a 6-digit reset code.</p>
          <Field label="Email" required><Input name="email" type="email" required /></Field>
          <Button type="submit" block loading={busy}>Send code</Button>
        </form>
      )}
      {step === 2 && (
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post(`/auth/${guard}/verify-code`, { email, code: new FormData(e.target).get('code') }), { success: '' }); if (r) { setToken(r.token); setStep(3); } }}>
          <Alert>Code sent to <strong>{email}</strong> if an account exists.</Alert>
          <Field label="Verification code" required><Input name="code" className="input otp-input" maxLength={6} required /></Field>
          <Button type="submit" block loading={busy}>Verify</Button>
        </form>
      )}
      {step === 3 && (
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => post(`/auth/${guard}/reset`, { token, ...formBody(e.target) }))) nav(loginPath); }}>
          <Field label="New password" required><Input name="password" type="password" minLength={8} required /></Field>
          <Field label="Confirm password" required><Input name="password_confirmation" type="password" minLength={8} required /></Field>
          <Button type="submit" block loading={busy}>Update password</Button>
        </form>
      )}
    </AuthCard>
  );
}
