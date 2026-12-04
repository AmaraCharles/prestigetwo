// Inner public pages: Products & rates, Branches, Help & Support, and content pages (About, Privacy, Terms…).
// Every page must still look complete on a brand-new install with no plans or branches configured.
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, Building2, CalendarClock, Calculator, Check, ChevronRight, CircleHelp, Clock, Copy, FileText,
  Globe, HandCoins, Headset, KeyRound, Landmark, Lock, Mail, MapPin, MessageSquare, Navigation, Phone, PiggyBank, Search,
  ShieldAlert, ShieldCheck, Smartphone, TrendingUp, UserPlus, Wallet,
} from 'lucide-react';
import { useApp, useFetch, useAction } from '../app.jsx';
import { post, formBody } from '../api.js';
import { Button, Field, Input, Textarea, Select, Money, Empty } from '../ui.jsx';
import { DpsPlanCard, FdrPlanCard, LoanPlanCard } from './public.jsx';

// ------------------------------------------------------------------ shared building blocks
export function PageHero({ eyebrow, title, subtitle, crumbs = [], children }) {
  return (
    <section className="page-hero">
      <svg className="page-hero-art" viewBox="0 0 600 400" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx="520" cy="200" r={70 + i * 52} fill="none" stroke="currentColor" strokeWidth="1" opacity={0.5 - i * 0.07} />)}
        <path d="M520 120 l60 22 v52 c0 40-26 70-60 84 c-34-14-60-44-60-84 v-52z" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".55" />
      </svg>
      <div className="wrap page-hero-in">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          {crumbs.map((c) => <span key={c}><ChevronRight size={14} />{c}</span>)}
        </nav>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        {children}
      </div>
    </section>
  );
}

function SectionTitle({ eyebrow, title, text, center }) {
  return (
    <div className={`sec-title${center ? ' center' : ''}`}>
      {eyebrow && <div className="eyebrow dark">{eyebrow}</div>}
      <h2 className="serif">{title}</h2>
      {text && <p className="lead">{text}</p>}
    </div>
  );
}

function CtaBand({ title = 'Ready to bank smarter?', text = 'Open your account online in minutes. No branch visit needed.' }) {
  const { settings, t } = useApp();
  return (
    <section className="section"><div className="wrap">
      <div className="cta-band">
        <div><h2 className="serif">{t(title)}</h2><p>{t(text)}</p></div>
        <div className="row">
          {settings.registration && <Link className="btn pill white lg" to="/register">{t('Open an Account')} <ArrowRight size={20} /></Link>}
          <Link className="btn pill ghost-light lg" to="/contact">{t('Talk to us')}</Link>
        </div>
      </div>
    </div></section>
  );
}

function SoonCard({ Icon, title, text }) {
  return (
    <div className="soon-card">
      <div className="ico"><Icon size={26} strokeWidth={1.7} /></div>
      <div><h3>{title}</h3><p>{text}</p></div>
      <Link className="btn pill outline" to="/contact">Ask an adviser <ArrowRight size={16} /></Link>
    </div>
  );
}

const fmtNum = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ------------------------------------------------------------------ Products & rates
export function Plans() {
  const { settings } = useApp();
  const { data } = useFetch('/public/plans');
  const m = settings.modules;
  const tabs = [
    m.dps && { id: 'savings', label: 'Savings plans', Icon: PiggyBank },
    m.fdr && { id: 'fixed', label: 'Fixed deposits', Icon: Landmark },
    m.loan && { id: 'loans', label: 'Loans', Icon: HandCoins },
  ].filter(Boolean);
  const hasCalc = !!data && ((m.fdr && data.fdr.length) || (m.loan && data.loan.length) || (m.dps && !m.fdr && data.dps.length));

  return (
    <>
      <PageHero eyebrow="Products & rates" title="Grow, protect and borrow, on clear terms"
        subtitle="Every plan shows its rate, schedule and total cost up front. No hidden fees, no fine print surprises."
        crumbs={['Products & rates']}>
        <div className="hero-tabs">
          {tabs.map(({ id, label, Icon }) => <a key={id} href={`#${id}`}><Icon size={18} /> {label}</a>)}
          {hasCalc && <a href="#calculator"><Calculator size={18} /> Calculators</a>}
        </div>
      </PageHero>

      <section className="section"><div className="wrap">
        <div className="pillars">
          {[
            { Icon: BadgeCheck, t: 'Transparent pricing', d: 'Rates, schedules and charges are published before you commit.' },
            { Icon: CalendarClock, t: 'Automatic schedules', d: 'Installments and interest payouts run on time, every time.' },
            { Icon: ShieldCheck, t: 'OTP-protected', d: 'Opening or closing a plan is confirmed with a one-time code.' },
            { Icon: Smartphone, t: 'Fully online', d: 'Open, track and manage every product from your dashboard.' },
          ].map(({ Icon, t, d }) => <div key={t} className="pillar"><Icon size={22} /><div><strong>{t}</strong><span>{d}</span></div></div>)}
        </div>
      </div></section>

      {m.dps && (
        <section className="section tint" id="savings"><div className="wrap">
          <div className="product-head">
            <SectionTitle eyebrow="Deposit pension scheme" title="Savings plans"
              text="Save a fixed amount on a regular schedule and receive your deposits plus interest when the plan matures. Ideal for building a habit toward a goal." />
            <Steps items={['Pick a plan that fits your budget', 'Installments are debited automatically', 'Withdraw your matured amount to your balance']} />
          </div>
          {data?.dps?.length ? <div className="grid g3">{data.dps.map((p, i) => <DpsPlanCard key={p.id} p={p} featured={data.dps.length > 2 && i === 1} action={<OpenLink />} />)}</div>
            : <SoonCard Icon={PiggyBank} title="New savings plans are on the way" text="We're finalising our savings plan line-up. Talk to an adviser to be the first to know." />}
        </div></section>
      )}

      {m.fdr && (
        <section className="section" id="fixed"><div className="wrap">
          <div className="product-head">
            <SectionTitle eyebrow="Fixed deposit receipts" title="Fixed deposits"
              text="Place a lump sum for a fixed term and receive interest payouts straight to your balance on a regular schedule." />
            <Steps items={['Choose a term and deposit amount', 'Interest is paid to your balance each period', 'Close after the lock period to get your deposit back']} />
          </div>
          {data?.fdr?.length ? <div className="grid g3">{data.fdr.map((p, i) => <FdrPlanCard key={p.id} p={p} featured={data.fdr.length > 2 && i === 1} action={<OpenLink />} />)}</div>
            : <SoonCard Icon={Landmark} title="Fixed-term rates coming soon" text="Our fixed deposit terms are being set. An adviser can share indicative rates today." />}
        </div></section>
      )}

      {m.loan && (
        <section className="section tint" id="loans"><div className="wrap">
          <div className="product-head">
            <SectionTitle eyebrow="Personal finance" title="Loans"
              text="Apply online, get a decision from our team, and repay in fixed installments collected automatically from your balance." />
            <Steps items={['Apply online in a few minutes', 'Funds are credited once approved', 'Repay in equal, scheduled installments']} />
          </div>
          {data?.loan?.length ? <div className="grid g3">{data.loan.map((p, i) => <LoanPlanCard key={p.id} p={p} featured={data.loan.length > 2 && i === 1} action={<OpenLink label="Apply now" />} />)}</div>
            : <SoonCard Icon={HandCoins} title="Lending products launching soon" text="We're preparing our personal loan offers. Speak to an adviser about your needs." />}
        </div></section>
      )}

      {hasCalc && <section className="section" id="calculator"><div className="wrap">
        <SectionTitle center eyebrow="Plan ahead" title="Calculators" text="See what a plan would earn or cost before you open it. Figures use the same formulas as your account." />
        <div className="grid g2 calc-grid">
          {m.fdr && data.fdr.length > 0 && <FdrCalc plans={data.fdr} />}
          {m.loan && data.loan.length > 0 && <LoanCalc plans={data.loan} />}
          {m.dps && !m.fdr && data.dps.length > 0 && <DpsCalc plans={data.dps} />}
        </div>
      </div></section>}

      <CtaBand />
    </>
  );
}

function Steps({ items }) {
  return <ol className="steps">{items.map((s, i) => <li key={s}><span>{i + 1}</span>{s}</li>)}</ol>;
}

function OpenLink({ label = 'Get started' }) {
  const { settings } = useApp();
  return <Link className="btn pill block" to={settings.registration ? '/register' : '/login'}>{label} <ArrowRight size={16} /></Link>;
}

function CalcCard({ Icon, title, children, result, empty }) {
  return (
    <div className="calc card">
      <div className="calc-h"><span className="ico"><Icon size={20} /></span><h3>{title}</h3></div>
      {empty ? <p className="muted">Calculators become available once plans are published.</p> : <>
        <div className="calc-in">{children}</div>
        <div className="calc-out">{result}</div>
      </>}
    </div>
  );
}

function usePlanPick(plans) {
  const [id, setId] = useState('');
  const plan = plans.find((p) => String(p.id) === id) || plans[0];
  return [plan, setId];
}

function FdrCalc({ plans }) {
  const [plan, setId] = usePlanPick(plans);
  const [amount, setAmount] = useState('');
  const amt = Number(amount) || plan?.min_amount || 0;
  const per = (amt * (plan?.interest_rate || 0)) / 100;
  const payouts = plan ? Math.floor(plan.locked_days / plan.installment_interval) : 0;
  const outOfRange = plan && (amt < plan.min_amount || amt > plan.max_amount);
  return (
    <CalcCard Icon={TrendingUp} title="Fixed deposit earnings" empty={!plans.length}
      result={plan && <>
        <div className="calc-big"><Money value={per * payouts} /><span>interest over the {plan.locked_days}-day term</span></div>
        <dl className="calc-dl">
          <div><dt>Each payout</dt><dd><Money value={per} /></dd></div>
          <div><dt>Payouts in term</dt><dd>{payouts} × every {plan.installment_interval} days</dd></div>
          <div><dt>Deposit returned</dt><dd><Money value={amt} /></dd></div>
        </dl>
        {outOfRange && <p className="calc-note">This plan accepts <Money value={plan.min_amount} /> to <Money value={plan.max_amount} />.</p>}
      </>}>
      <Field label="Plan"><Select value={String(plan?.id || '')} onChange={(e) => setId(e.target.value)} options={plans.map((p) => [String(p.id), `${p.name} · ${p.interest_rate}%`])} /></Field>
      <Field label="Deposit amount"><Input type="number" min="0" step="any" inputMode="decimal" placeholder={fmtNum(plan?.min_amount)} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    </CalcCard>
  );
}

function LoanCalc({ plans }) {
  const [plan, setId] = usePlanPick(plans);
  const [amount, setAmount] = useState('');
  const amt = Number(amount) || plan?.min_amount || 0;
  const inst = (amt * (plan?.installment_percent || 0)) / 100;
  const total = inst * (plan?.total_installment || 0);
  const outOfRange = plan && (amt < plan.min_amount || amt > plan.max_amount);
  return (
    <CalcCard Icon={Calculator} title="Loan repayments" empty={!plans.length}
      result={plan && <>
        <div className="calc-big"><Money value={inst} /><span>per installment, every {plan.installment_interval} days</span></div>
        <dl className="calc-dl">
          <div><dt>Installments</dt><dd>{plan.total_installment}</dd></div>
          <div><dt>Total repayable</dt><dd><Money value={total} /></dd></div>
          <div><dt>Cost of borrowing</dt><dd><Money value={Math.max(0, total - amt)} /></dd></div>
        </dl>
        {outOfRange && <p className="calc-note">This plan lends <Money value={plan.min_amount} /> to <Money value={plan.max_amount} />.</p>}
        <p className="calc-note">Late installments may incur a delay charge. Approval is subject to review.</p>
      </>}>
      <Field label="Plan"><Select value={String(plan?.id || '')} onChange={(e) => setId(e.target.value)} options={plans.map((p) => [String(p.id), p.name])} /></Field>
      <Field label="Loan amount"><Input type="number" min="0" step="any" inputMode="decimal" placeholder={fmtNum(plan?.min_amount)} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    </CalcCard>
  );
}

function DpsCalc({ plans }) {
  const [plan, setId] = usePlanPick(plans);
  const total = plan ? plan.per_installment * plan.total_installment : 0;
  return (
    <CalcCard Icon={PiggyBank} title="Savings at maturity" empty={!plans.length}
      result={plan && <>
        <div className="calc-big"><Money value={total * (1 + plan.interest_rate / 100)} /><span>paid out at maturity</span></div>
        <dl className="calc-dl">
          <div><dt>You deposit</dt><dd><Money value={total} /></dd></div>
          <div><dt>Interest earned</dt><dd><Money value={(total * plan.interest_rate) / 100} /></dd></div>
        </dl>
      </>}>
      <Field label="Plan"><Select value={String(plan?.id || '')} onChange={(e) => setId(e.target.value)} options={plans.map((p) => [String(p.id), p.name])} /></Field>
    </CalcCard>
  );
}

// ------------------------------------------------------------------ Branches
const mapHref = (b) => (/^https:\/\//i.test(b.map_location || '') ? b.map_location
  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.address || b.name)}`);

export function Branches() {
  const { data } = useFetch('/public/branches');
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((b) => !s || [b.name, b.code, b.address].some((v) => String(v || '').toLowerCase().includes(s)));
  }, [data, q]);
  const services = [
    { Icon: UserPlus, t: 'Account opening', d: 'Open an account with a member of staff, with ID checked on the spot.' },
    { Icon: Wallet, t: 'Cash deposits & withdrawals', d: 'Pay in or take out cash at the counter, credited instantly.' },
    { Icon: BadgeCheck, t: 'Identity verification', d: 'Complete KYC in person if you prefer not to upload documents.' },
    { Icon: Headset, t: 'Personal advice', d: 'Talk through savings, fixed deposits and loans face to face.' },
  ];
  return (
    <>
      <PageHero eyebrow="Branches" title={data && !data.length ? 'Bank from anywhere, any time' : 'Banking in person, whenever you need it'}
        subtitle={data && !data.length ? 'Everything you need is online today. Branch locations will appear here as they open.' : 'Most things can be done online, but our branch teams are here for cash, account opening and advice.'}
        crumbs={['Branches']}>
        {data?.length > 0 && (
          <div className="hero-search">
            <Search size={18} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by city, address or branch code" aria-label="Search branches" />
          </div>
        )}
      </PageHero>

      <section className="section"><div className="wrap">
        {!data ? <p className="muted">Loading…</p> : data.length === 0 ? (
          <div className="digital-first">
            <div className="df-copy">
              <div className="eyebrow dark">Digital-first banking</div>
              <h2 className="serif">Your branch is in your pocket</h2>
              <p className="lead">Open an account, move money, save and borrow entirely online, with no queues or opening hours. Physical branch locations will be listed here as they open.</p>
              <ul className="ticks">
                {['Open an account in minutes', 'Transfers confirmed with one-time codes', 'Statements and receipts as PDFs', 'Support tickets answered by our team'].map((x) => <li key={x}><Check size={18} />{x}</li>)}
              </ul>
              <Link className="btn pill lg" to="/contact">Contact our team <ArrowRight size={18} /></Link>
            </div>
            <div className="df-art" aria-hidden="true"><Globe size={140} strokeWidth={0.8} /></div>
          </div>
        ) : (
          <>
            <div className="section-h"><h2 className="serif">{list.length} {list.length === 1 ? 'branch' : 'branches'}{q && ' found'}</h2></div>
            {list.length === 0 ? <Empty>No branches match "{q}".</Empty> : (
              <div className="grid g3">{list.map((b) => <BranchCard key={b.id} b={b} />)}</div>
            )}
          </>
        )}
      </div></section>

      {data?.length > 0 && <section className="section tint"><div className="wrap">
        <SectionTitle center eyebrow="At the counter" title="What you can do in branch" />
        <div className="grid g4">
          {services.map(({ Icon, t, d }) => <div className="feature" key={t}><div className="ico"><Icon size={24} strokeWidth={1.8} /></div><h3>{t}</h3><p>{d}</p></div>)}
        </div>
        <p className="muted center small" style={{ marginTop: '1.5rem' }}>Please bring a valid government-issued photo ID for any counter transaction.</p>
      </div></section>}

      <CtaBand title="Prefer to bank from home?" text="Everything you can do in branch, except cash, you can do online." />
    </>
  );
}

function BranchCard({ b }) {
  const [copied, setCopied] = useState('');
  const copy = async (label, v) => { try { await navigator.clipboard.writeText(v); setCopied(label); setTimeout(() => setCopied(''), 1400); } catch { /* ignore */ } };
  return (
    <article className="branch card">
      <div className="branch-top">
        <span className="ico"><Building2 size={22} /></span>
        <div><h3>{b.name}</h3><span className="badge">Branch {b.code}</span></div>
      </div>
      {b.address && <p className="branch-addr"><MapPin size={16} />{b.address}</p>}
      <div className="branch-links">
        {b.mobile && <a href={`tel:${b.mobile.replace(/[^\d+]/g, '')}`}><Phone size={15} />{b.mobile}</a>}
        {b.email && <a href={`mailto:${b.email}`}><Mail size={15} />{b.email}</a>}
      </div>
      {(b.routing_number || b.swift_code) && (
        <dl className="branch-codes">
          {b.routing_number && <div><dt>Routing</dt><dd className="mono">{b.routing_number}</dd><button type="button" onClick={() => copy('r', b.routing_number)} aria-label="Copy routing number">{copied === 'r' ? <Check size={14} /> : <Copy size={14} />}</button></div>}
          {b.swift_code && <div><dt>SWIFT</dt><dd className="mono">{b.swift_code}</dd><button type="button" onClick={() => copy('s', b.swift_code)} aria-label="Copy SWIFT code">{copied === 's' ? <Check size={14} /> : <Copy size={14} />}</button></div>}
        </dl>
      )}
      <a className="btn pill outline block" href={mapHref(b)} target="_blank" rel="noreferrer"><Navigation size={16} /> Get directions</a>
    </article>
  );
}

// ------------------------------------------------------------------ Help & Support
export function Contact() {
  const { settings } = useApp();
  const [run, busy] = useAction();
  const [sent, setSent] = useState('');
  const fe = settings.frontend;
  const channels = [
    fe.contact_email && { Icon: Mail, t: 'Email us', v: fe.contact_email, href: `mailto:${fe.contact_email}`, d: 'We reply within one business day.' },
    fe.contact_phone && { Icon: Phone, t: 'Call us', v: fe.contact_phone, href: `tel:${fe.contact_phone.replace(/[^\d+]/g, '')}`, d: 'Speak to our support team.' },
    fe.contact_address && { Icon: MapPin, t: 'Visit us', v: fe.contact_address, href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fe.contact_address)}`, d: 'Our head office.' },
  ].filter(Boolean);
  const quick = [
    { Icon: KeyRound, t: 'Forgot your password?', d: 'Reset it with a code.', to: '/forgot/user' },
    { Icon: UserPlus, t: 'Open an account', d: 'Takes a few minutes.', to: '/register', show: settings.registration },
    { Icon: MessageSquare, t: 'Existing customer?', d: 'Raise a ticket from your dashboard.', to: '/user/tickets' },
    { Icon: Landmark, t: 'Products & rates', d: 'Savings, deposits and loans.', to: '/plans' },
  ].filter((x) => x.show !== false);

  return (
    <>
      <PageHero eyebrow="Help & Support" title="How can we help?" subtitle="Find quick answers, or reach our team directly. We're here to help with your account, payments and products." crumbs={['Help & Support']} />

      <section className="section overlap"><div className="wrap">
        <div className="grid g4">
          {quick.map(({ Icon, t, d, to }) => (
            <Link key={t} to={to} className="quick card">
              <span className="ico"><Icon size={20} /></span>
              <span><strong>{t}</strong><span>{d}</span></span>
              <ArrowRight size={18} className="quick-arrow" />
            </Link>
          ))}
        </div>
      </div></section>

      <section className="section"><div className="wrap contact-grid">
        <div className="stack">
          <SectionTitle eyebrow="Contact" title="Send us a message" text="Tell us what you need and we'll reply by email. Existing customers get faster help by raising a ticket from their dashboard." />
          {channels.map(({ Icon, t, v, href, d }) => (
            <a key={t} className="channel" href={href} target={t === 'Visit us' ? '_blank' : undefined} rel="noreferrer">
              <span className="ico"><Icon size={20} /></span>
              <span><strong>{t}</strong><span className="v">{v}</span><span className="d">{d}</span></span>
            </a>
          ))}
          <div className="secure-note">
            <ShieldAlert size={22} />
            <div><strong>Stay safe</strong><p>We will never ask for your password, one-time codes or full card details by phone, email or message. If someone does, it isn't us. Report it to us straight away.</p></div>
          </div>
        </div>

        <div className="card contact-form">
          {sent ? (
            <div className="sent">
              <span className="ico ok"><Check size={28} /></span>
              <h3 className="serif">Message received</h3>
              <p className="muted">{sent}</p>
              <Button variant="ghost" onClick={() => setSent('')}>Send another message</Button>
            </div>
          ) : (
            <form className="stack" onSubmit={async (e) => { e.preventDefault(); const f = e.target; const r = await run(() => post('/public/contact', formBody(f)), { success: '' }); if (r) { setSent(r.message); f.reset(); } }}>
              <h3 className="serif form-title">Contact form</h3>
              <div className="form-grid">
                <Field label="Full name" required><Input name="name" required autoComplete="name" /></Field>
                <Field label="Email" required><Input name="email" type="email" required autoComplete="email" /></Field>
                <Field label="Subject" required full><Input name="subject" required maxLength={200} /></Field>
                <Field label="Message" required full><Textarea name="message" required rows={6} maxLength={5000} placeholder="Please don't include passwords, codes or card numbers." /></Field>
              </div>
              <Button type="submit" className="pill" block loading={busy}>Send message</Button>
              <p className="small muted center"><Clock size={13} style={{ verticalAlign: -2 }} /> Typical reply time: within one business day</p>
            </form>
          )}
        </div>
      </div></section>

      {fe.faq?.length > 0 && (
        <section className="section tint"><div className="wrap narrow">
          <SectionTitle center eyebrow="FAQ" title="Frequently asked questions" />
          <div className="faq">{fe.faq.map((f, i) => <details key={i} className="card"><summary><CircleHelp size={18} />{f.q}</summary><p className="muted">{f.a}</p></details>)}</div>
        </div></section>
      )}
    </>
  );
}

// ------------------------------------------------------------------ content pages (About, Privacy, Terms…)
/** Tiny, safe formatter for admin-written pages: "## Heading", "- item" lists, paragraphs. Rendered as text, never HTML. */
const isItem = (l) => /^\s*[-*•]\s+/.test(l);
function renderLines(lines, key) {
  if (!lines.length) return null;
  if (lines.every(isItem)) return <ul key={key}>{lines.map((l, j) => <li key={j}>{l.replace(/^\s*[-*•]\s+/, '')}</li>)}</ul>;
  return <p key={key} style={{ whiteSpace: 'pre-line' }}>{lines.join('\n')}</p>;
}
function renderContent(text) {
  return String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((block, i) => {
    const lines = block.split('\n').filter((l) => l.trim());
    if (/^#{2,3}\s/.test(lines[0] || '')) {
      return <div key={i}><h2 className="serif">{lines[0].replace(/^#+\s*/, '')}</h2>{renderLines(lines.slice(1), 'b')}</div>;
    }
    return renderLines(lines, i);
  });
}

const PAGE_ICON = { about: Building2, 'privacy-policy': Lock, terms: FileText };

export function CmsPage() {
  const { slug } = useParams();
  const { settings } = useApp();
  const { data, error } = useFetch(`/public/pages/${slug}`);
  const others = settings.pages.filter((p) => p.slug !== slug);
  if (error) return <><PageHero title="Page not found" crumbs={['Not found']} /><div className="wrap section"><Empty>This page doesn't exist or has been moved. <Link to="/">Back to home</Link></Empty></div></>;
  if (!data) return <div className="wrap section muted">Loading…</div>;
  const isAbout = slug === 'about';
  return (
    <>
      <PageHero eyebrow={isAbout ? 'Who we are' : 'Information'} title={data.title} crumbs={[data.title]}
        subtitle={isAbout ? settings.frontend.tagline : undefined} />

      <section className="section"><div className="wrap doc-layout">
        <article className="doc card">{renderContent(data.content)}</article>
        <aside className="doc-side">
          {others.length > 0 && (
            <div className="card side-card">
              <strong>More information</strong>
              {others.map((p) => { const Icon = PAGE_ICON[p.slug] || FileText; return <Link key={p.slug} to={`/p/${p.slug}`}><Icon size={16} />{p.title}<ChevronRight size={16} className="push" /></Link>; })}
            </div>
          )}
          <div className="card side-card dark">
            <Headset size={26} />
            <strong>Questions about this page?</strong>
            <p>Our team is happy to explain anything here.</p>
            <Link className="btn pill white" to="/contact">Contact support</Link>
          </div>
        </aside>
      </div></section>

      {isAbout && (
        <section className="section tint"><div className="wrap">
          <SectionTitle center eyebrow="What we stand for" title="Our commitments to you" />
          <div className="grid g3">
            {[
              { Icon: ShieldCheck, t: 'Security first', d: 'Two-factor sign-in, one-time codes on every payment, and identity checks on every account.' },
              { Icon: BadgeCheck, t: 'Clear and fair', d: 'Every rate, schedule and charge is shown before you agree to it.' },
              { Icon: Headset, t: 'People who listen', d: 'Real people answer your messages and support tickets.' },
            ].map(({ Icon, t, d }) => <div className="feature" key={t}><div className="ico"><Icon size={24} strokeWidth={1.8} /></div><h3>{t}</h3><p>{d}</p></div>)}
          </div>
        </div></section>
      )}
      {isAbout && <CtaBand />}
    </>
  );
}
