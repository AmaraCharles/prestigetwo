import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, Navigate } from 'react-router-dom';
import { useApp, useFetch, useAction, useQuery } from '../app.jsx';
import { useSession, Shell, UserMenu } from '../layout.jsx';
import {
  Home, ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, Building2, Globe, Users, FileText, History, PiggyBank, Landmark, HandCoins,
  BadgeCheck, Gift, User, Settings, LifeBuoy, Eye, EyeOff, ArrowUp, ArrowDown, ArrowRight, ChevronRight, Wallet, Banknote,
} from 'lucide-react';
import { PhoneArt, ShieldArt } from '../brand.jsx';
import { post, put, formBody, download, tokens } from '../api.js';
import { DynamicFields } from '../forms.jsx';
import {
  Button, Card, Stat, PageHeader, Money, Table, Pager, Field, Input, Select, Alert, Status, DL, Detail,
  Tabs, date, ago, humanize, SearchBar, useMoney,
} from '../ui.jsx';

export function UserLayout() {
  const { me, logout } = useSession();
  const { settings } = useApp();
  const m = settings.modules;
  const u = me.user;
  const nav = [
    { items: [{ to: '/user/dashboard', label: 'Dashboard', icon: Home }] },
    {
      group: 'Banking', items: [
        { to: '/user/deposit', label: 'Deposit', icon: ArrowDownToLine, show: m.deposit, end: true },
        { to: '/user/withdraw', label: 'Withdraw', icon: ArrowUpFromLine, show: m.withdraw, end: true },
        { to: '/user/transfer/own', label: 'Transfer within bank', icon: ArrowLeftRight, show: m.own_transfer },
        { to: '/user/transfer/other', label: 'Transfer to other bank', icon: Building2, show: m.other_transfer },
        { to: '/user/transfer/wire', label: 'Wire transfer', icon: Globe, show: m.wire_transfer },
        { to: '/user/beneficiaries', label: 'Beneficiaries', icon: Users, show: m.own_transfer || m.other_transfer },
        { to: '/user/transactions', label: 'Statements', icon: FileText },
      ],
    },
    {
      group: 'History', items: [
        { to: '/user/deposit/history', label: 'Deposit history', icon: History, show: m.deposit },
        { to: '/user/withdraw/history', label: 'Withdraw history', icon: History, show: m.withdraw },
        { to: '/user/transfer/history', label: 'Transfer history', icon: History },
      ],
    },
    {
      group: 'Savings & loans', items: [
        { to: '/user/dps', label: 'DPS', icon: PiggyBank, show: m.dps },
        { to: '/user/fdr', label: 'FDR', icon: Landmark, show: m.fdr },
        { to: '/user/loans', label: 'Loans', icon: HandCoins, show: m.loan },
      ],
    },
    {
      group: 'Account', items: [
        { to: '/user/kyc', label: 'KYC verification', icon: BadgeCheck, show: m.kyc && settings.kyc_required, count: u.kv === 1 ? 0 : 1 },
        { to: '/user/referrals', label: 'Referrals', icon: Gift, show: m.referral },
        { to: '/user/profile', label: 'Profile', icon: User },
        { to: '/user/security', label: 'Settings', icon: Settings },
        { to: '/user/tickets', label: 'Help & Support', icon: LifeBuoy, show: m.support },
      ],
    },
  ];
  return (
    <Shell nav={nav} onLogout={logout}
      menu={<span className="muted small">A/C <strong className="mono">{u.account_number}</strong></span>}
      user={<UserMenu name={`${u.firstname} ${u.lastname}`} sub={`@${u.username}`} image={u.image} onLogout={logout}
        bell={{ to: '/user/notifications', count: me.unread }}
        links={[{ to: '/user/profile', label: 'Profile' }, { to: '/user/security', label: 'Security' }, { to: '/user/notifications', label: 'Notifications' }]} />}>
      <Outlet />
    </Shell>
  );
}

/** Notice for KYC-gated features. */
export function KycNotice() {
  const { me } = useSession();
  const { settings } = useApp();
  if (!settings.kyc_required || !settings.modules.kyc || me.user.kv === 1) return null;
  return (
    <Alert tone="warn">
      {me.user.kv === 2 ? 'Your KYC documents are under review. Some features are unavailable until approval.' : <>Verify your identity to unlock withdrawals, transfers and savings products. <Link to="/user/kyc">Complete KYC →</Link></>}
    </Alert>
  );
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

/** Amount with the currency symbol in front, e.g. $2,480,750.32 */
function useSymbolMoney() {
  const { settings } = useApp();
  return (v) => {
    const n = Number(v || 0);
    const abs = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '-' : ''}${settings.currency_symbol || ''}${abs}`;
  };
}

function trxIcon(r) {
  if (r.trx_type === '+') return { Icon: ArrowUp, tone: 'in' };
  if (/transfer/.test(r.remark || '')) return { Icon: ArrowRight, tone: 'neutral' };
  return { Icon: ArrowDown, tone: 'out' };
}

export function Dashboard() {
  const { data } = useFetch('/user/dashboard');
  const { me } = useSession();
  const { settings, t } = useApp();
  const fmt = useSymbolMoney();
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('nb_hide_balance') === '1'; } catch { return false; } });
  const toggle = () => setHidden((h) => { try { localStorage.setItem('nb_hide_balance', h ? '0' : '1'); } catch { /* ignore */ } return !h; });
  if (!data) return <p className="muted">Loading…</p>;
  const m = settings.modules;
  const u = me.user;
  const mask = (v) => (hidden ? '••••••' : fmt(v));
  const change = data.month_change_percent;

  const actions = [
    m.own_transfer && { to: '/user/transfer/own', label: 'Transfer Money', Icon: ArrowLeftRight },
    m.deposit && { to: '/user/deposit', label: 'Add Money', Icon: ArrowDownToLine },
    m.withdraw && { to: '/user/withdraw', label: 'Withdraw', Icon: Banknote },
    { to: '/user/transactions', label: 'Statements', Icon: FileText },
    m.other_transfer && { to: '/user/transfer/other', label: 'Other Banks', Icon: Building2 },
    m.loan && { to: '/user/loans', label: 'Loans', Icon: HandCoins },
  ].filter(Boolean).slice(0, 4);

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const accounts = [
    { to: '/user/transactions', Icon: Wallet, name: 'Main Account', sub: data.account_number, mono: true, value: data.balance },
    m.dps && { to: '/user/dps', Icon: PiggyBank, name: 'DPS Savings', sub: `${plural(data.dps_running, 'active plan')}`, value: data.dps_deposited_amount },
    m.fdr && { to: '/user/fdr', Icon: Landmark, name: 'Fixed Deposit', sub: `${plural(data.fdr_running, 'active deposit')}`, value: data.fdr_locked_amount },
    m.loan && { to: '/user/loans', Icon: HandCoins, name: 'Loans', sub: `${plural(data.loan_running, 'running loan')} · outstanding`, value: data.loan_due_amount, owed: true },
  ].filter(Boolean);

  return (
    <div className="dash">
      <div className="greet">
        <div className="greet-hi">{t(greeting())},</div>
        <h1>{u.firstname} {u.lastname}</h1>
        <p>{t('Here’s what’s happening with your accounts today.')}</p>
      </div>
      <KycNotice />

      <div className="dash-row r1">
        <section className="balance-card" style={settings.frontend.hero_image ? { '--bc-photo': `url("${settings.frontend.hero_image}")` } : undefined}>
          <div className="bc-copy">
            <div className="bc-label">{t('Total Balance')}
              <button type="button" className="eye" onClick={toggle} aria-label={hidden ? 'Show balance' : 'Hide balance'}>{hidden ? <EyeOff size={22} /> : <Eye size={22} />}</button>
            </div>
            <div className="bc-amount">{mask(data.balance)}</div>
            {change !== null && change !== undefined ? (
              <div className="bc-change">
                <span className={change >= 0 ? 'up' : 'down'}>{change >= 0 ? <ArrowUp size={18} /> : <ArrowDown size={18} />} {change >= 0 ? '+' : ''}{change}%</span> {t('this month')}
              </div>
            ) : <div className="bc-change">{t('Account')} <span className="mono">{data.account_number}</span></div>}
          </div>
          <div className="bc-split" />
        </section>

        <section className="card quick">
          <h2>{t('Quick Actions')}</h2>
          <div className="quick-grid">
            {actions.map(({ to, label, Icon }) => (
              <Link key={to} to={to} className="qa"><span className="qa-ico"><Icon size={26} strokeWidth={1.8} /></span><span>{t(label)}</span></Link>
            ))}
          </div>
        </section>
      </div>

      <div className="dash-row r2">
        <section className="card list-card">
          <div className="lc-h"><h2>{t('Your Accounts')}</h2><Link to="/user/transactions">{t('View All')} <ArrowRight size={16} /></Link></div>
          {accounts.map((a) => (
            <Link key={a.name} to={a.to} className="acct">
              <span className="acct-ico"><a.Icon size={22} strokeWidth={1.8} /></span>
              <span className="acct-name"><strong>{t(a.name)}</strong><span className={`muted ${a.mono ? 'mono' : ''}`}>{a.sub}</span></span>
              <span className={`acct-val ${a.owed && a.value > 0 ? 'neg' : ''}`}>{mask(a.value)}</span>
              <ChevronRight size={20} className="muted chev" />
            </Link>
          ))}
        </section>

        <section className="card list-card">
          <div className="lc-h"><h2>{t('Recent Transactions')}</h2><Link to="/user/transactions">{t('View All')} <ArrowRight size={16} /></Link></div>
          {data.transactions.length === 0 && <div className="empty">{t('No transactions yet')}</div>}
          {data.transactions.slice(0, 5).map((r) => {
            const { Icon, tone } = trxIcon(r);
            const amount = r.trx_type === '-' ? r.amount + r.charge : r.amount;
            return (
              <div key={r.id} className="trx">
                <span className={`trx-ico ${tone}`}><Icon size={20} /></span>
                <span className="trx-name"><strong>{r.details}</strong><span className="muted">{date(r.created_at)}</span></span>
                <span className={`trx-amt ${r.trx_type === '+' ? 'pos' : ''}`}>{hidden ? '••••' : `${r.trx_type}${fmt(amount)}`}</span>
              </div>
            );
          })}
        </section>
      </div>

      <div className="dash-row r3">
        <section className="promo">
          <div className="promo-copy">
            <h2>{settings.frontend.hero_title}</h2>
            <p>{t('Grow your savings with DPS plans and fixed deposits, or apply for a loan in minutes.')}</p>
            <Link to="/plans" className="btn pill white">{t('Explore Our Services')} <ArrowRight size={16} /></Link>
          </div>
          <PhoneArt />
        </section>
        <section className="card secure">
          <ShieldArt />
          <div>
            <h2>{t('Stay Secure')}</h2>
            <p className="muted">{t('Never share your password or OTP with anyone.')}</p>
            <Link to="/user/security">{t('Learn More')} <ArrowRight size={16} /></Link>
          </div>
        </section>
      </div>

      {data.upcoming.length > 0 && (
        <Card title="Upcoming installments" flush>
          <Table rows={data.upcoming} columns={[
            { label: 'Product', render: (r) => <><strong>{r.kind}</strong> <span className="muted mono small">{r.number}</span></> },
            { label: 'Due', render: (r) => <span title={date(r.next_installment_at)}>{ago(r.next_installment_at)}</span> },
            { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> },
          ]} />
          <div className="card-b small muted">Installments are charged automatically from your balance when due. Keep enough funds to avoid delay charges.</div>
        </Card>
      )}
    </div>
  );
}

export function TrxTable({ rows, compact }) {
  return (
    <Table rows={rows} empty="No transactions yet" columns={[
      { label: 'Date', render: (r) => <span className="nowrap">{date(r.created_at)}</span> },
      !compact && { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
      { label: 'Details', render: (r) => <div>{r.details}<div className="muted small">{humanize(r.remark)}</div></div> },
      { label: 'Amount', num: true, render: (r) => <Money value={r.trx_type === '-' ? r.amount + r.charge : r.amount} sign={r.trx_type} /> },
      !compact && { label: 'Balance', num: true, render: (r) => <Money value={r.post_balance} /> },
      !compact && { label: '', render: (r) => <button className="link-btn small" onClick={() => download(`/user/receipt/${r.trx}`, `receipt-${r.trx}.pdf`)}>Receipt</button> },
    ].filter(Boolean)} />
  );
}

export function Transactions() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/transactions?${qs}`);
  const [busy, setBusy] = useState(false);
  const statement = async () => {
    setBusy(true);
    try { await download(`/user/statement.pdf?${new URLSearchParams({ from: q.from || '', to: q.to || '' })}`, 'statement.pdf'); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <PageHeader title="Transactions" actions={<Button variant="ghost" loading={busy} onClick={statement}>Download statement (PDF)</Button>} />
      <Card>
        <SearchBar q={q} set={set} placeholder="Search TRX or details">
          <Select value={q.type || ''} onChange={(e) => set({ type: e.target.value })} options={[['+', 'Credit'], ['-', 'Debit']]} placeholder="All types" style={{ width: 'auto' }} />
          <Select value={q.remark || ''} onChange={(e) => set({ remark: e.target.value })} options={(data?.remarks || []).map((r) => [r, humanize(r)])} placeholder="All categories" style={{ width: 'auto' }} />
          <Input type="date" value={q.from || ''} onChange={(e) => set({ from: e.target.value })} style={{ width: 'auto' }} aria-label="From" />
          <Input type="date" value={q.to || ''} onChange={(e) => set({ to: e.target.value })} style={{ width: 'auto' }} aria-label="To" />
        </SearchBar>
      </Card>
      <Card flush><TrxTable rows={data?.data} /><Pager meta={data} onPage={(page) => set({ page })} /></Card>
    </div>
  );
}

// ------------------------------------------------------------------ verification gate
export function Authorize() {
  const { me, reload, logout } = useSession();
  const [run, busy] = useAction();
  const need = me.needs[0];
  const autoSent = useRef('');
  useEffect(() => {
    // Send the first code automatically; "Send code" is still there to resend.
    if ((need === 'email' || need === 'sms') && autoSent.current !== need) {
      autoSent.current = need;
      post('/user/authorization/send', { type: need }).catch(() => { /* a recent code is still valid */ });
    }
  }, [need]);
  if (!need) return <Navigate to="/user/dashboard" replace />;
  const label = { email: 'Verify your email', sms: 'Verify your mobile number', '2fa': 'Two-factor authentication' }[need];
  const verify = async (e) => {
    e.preventDefault();
    const r = await run(() => post('/user/authorization/verify', { type: need, code: new FormData(e.target).get('code') }));
    if (r) { if (r.token) tokens.set('user', r.token); await reload(); }
  };
  return (
    <div className="auth-wrap">
      <div className="auth-card card card-b stack">
        <h2>{label}</h2>
        {need === '2fa' ? <p className="muted">Enter the 6-digit code from your authenticator app.</p>
          : <p className="muted">We've sent a 6-digit code to <strong>{need === 'email' ? me.user.email : me.user.mobile || 'your mobile'}</strong>.</p>}
        {need !== '2fa' && <Button variant="ghost" loading={busy} onClick={() => run(() => post('/user/authorization/send', { type: need }))}>Resend code</Button>}
        <form className="stack" onSubmit={verify}>
          <Input name="code" className="input otp-input" maxLength={6} inputMode="numeric" required autoFocus />
          <Button type="submit" block loading={busy}>Verify</Button>
        </form>
        <button className="link-btn" onClick={logout}>Sign out</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ profile & security
export function Profile() {
  const { me, reload } = useSession();
  const [run, busy] = useAction();
  const u = me.user;
  return (
    <div className="stack">
      <PageHeader title="Profile" />
      <div className="grid g2">
        <Card title="Personal information">
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => put('/user/profile', formBody(e.target, true)))) reload(); }}>
            <div className="form-grid">
              <Field label="First name" required><Input name="firstname" defaultValue={u.firstname} required /></Field>
              <Field label="Last name" required><Input name="lastname" defaultValue={u.lastname} required /></Field>
              <Field label="Mobile"><Input name="mobile" defaultValue={u.mobile || ''} /></Field>
              <Field label="Country"><Input name="country" defaultValue={u.country || ''} /></Field>
              <Field label="City"><Input name="city" defaultValue={u.city || ''} /></Field>
              <Field label="State"><Input name="state" defaultValue={u.state || ''} /></Field>
              <Field label="Zip"><Input name="zip" defaultValue={u.zip || ''} /></Field>
              <Field label="Address" full><Input name="address" defaultValue={u.address || ''} /></Field>
              <Field label="Profile photo" full><Input name="image" type="file" accept=".jpg,.jpeg,.png,.webp" /></Field>
            </div>
            <Button type="submit" loading={busy}>Save changes</Button>
          </form>
        </Card>
        <Card title="Account">
          <DL items={[['Account number', <span className="mono">{u.account_number}</span>], ['Username', u.username], ['Email', u.email],
            ['KYC', <Status kind="kyc" value={u.kv} />], ['Two-factor', u.ts ? 'Enabled' : 'Disabled'], ['Member since', date(u.created_at, false)]]} />
        </Card>
      </div>
    </div>
  );
}

export function Security() {
  const [tab, setTab] = useState('password');
  return (
    <div className="stack">
      <PageHeader title="Security" />
      <Tabs value={tab} onChange={setTab} tabs={[['password', 'Change password'], ['2fa', 'Two-factor authentication'], ['logins', 'Login history']]} />
      {tab === 'password' && <ChangePassword path="/user/password" />}
      {tab === '2fa' && <TwoFactor />}
      {tab === 'logins' && <LoginHistory />}
    </div>
  );
}

export function ChangePassword({ path }) {
  const [run, busy] = useAction();
  return (
    <Card title="Change password">
      <form className="stack" style={{ maxWidth: 420 }} onSubmit={async (e) => { e.preventDefault(); const f = e.target; const r = await run(() => post(path, formBody(f))); if (r) { if (r.token) tokens.set(path.split('/')[1], r.token); f.reset(); } }}>
        <Field label="Current password" required><Input name="current_password" type="password" required /></Field>
        <Field label="New password" required><Input name="password" type="password" minLength={8} required /></Field>
        <Field label="Confirm new password" required><Input name="password_confirmation" type="password" minLength={8} required /></Field>
        <Button type="submit" loading={busy}>Update password</Button>
      </form>
    </Card>
  );
}

export function TwoFactor({ guard = 'user' }) {
  const { data, reload } = useFetch(`/${guard}/2fa`);
  const { reload: reloadMe } = useSession();
  const [run, busy] = useAction();
  if (!data) return <p className="muted">Loading…</p>;
  const submit = (action) => async (e) => {
    e.preventDefault();
    const r = await run(() => post(`/${guard}/2fa/${action}`, { code: new FormData(e.target).get('code') }));
    if (r) { if (r.token) tokens.set(guard, r.token); reload(); reloadMe(); }
  };
  return (
    <Card title="Authenticator app">
      {data.enabled ? (
        <form className="stack" style={{ maxWidth: 420 }} onSubmit={submit('disable')}>
          <Alert tone="ok">Two-factor authentication is enabled. You'll be asked for a code when signing in.</Alert>
          <Field label="Enter a current code to disable"><Input name="code" className="input otp-input" maxLength={6} required /></Field>
          <Button type="submit" variant="danger" loading={busy}>Disable 2FA</Button>
        </form>
      ) : (
        <div className="grid g2">
          <div className="stack">
            <p>Scan this QR code with Google Authenticator, Authy or a similar app, then enter the 6-digit code.</p>
            <img src={data.qr} alt="2FA QR code" width="180" height="180" style={{ background: '#fff', padding: 8, borderRadius: 8 }} />
            <p className="small muted">Or enter this key manually: <code>{data.secret}</code></p>
          </div>
          <form className="stack" onSubmit={submit('enable')}>
            <Field label="Verification code" required><Input name="code" className="input otp-input" maxLength={6} required /></Field>
            <Button type="submit" loading={busy}>Enable 2FA</Button>
          </form>
        </div>
      )}
    </Card>
  );
}

function LoginHistory() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/logins?${qs}`);
  return (
    <Card flush>
      <Table rows={data?.data} columns={[{ label: 'Time', render: (r) => date(r.created_at) }, { label: 'IP', key: 'ip' }, { label: 'Browser', key: 'browser' }, { label: 'OS', key: 'os' }]} />
      <Pager meta={data} onPage={(page) => set({ page })} />
    </Card>
  );
}

// ------------------------------------------------------------------ KYC
export function Kyc() {
  const { data, reload } = useFetch('/user/kyc');
  const { reload: reloadMe } = useSession();
  const [run, busy] = useAction();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="KYC verification" subtitle="We are required to verify the identity of every account holder." />
      {data.kv === 1 && <Alert tone="ok">Your identity is verified. Thank you!</Alert>}
      {data.kv === 2 && <Alert tone="warn">Your documents are under review. We'll notify you when it's done.</Alert>}
      {data.kv === 0 && data.reject_reason && <Alert tone="danger">Your previous submission was rejected: {data.reject_reason}</Alert>}
      {data.kv === 0 ? (
        <Card title="Submit documents">
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => post('/user/kyc', formBody(e.target, true)))) { reload(); reloadMe(); } }}>
            <div className="form-grid"><DynamicFields form={data.form} /></div>
            <Button type="submit" loading={busy}>Submit for review</Button>
          </form>
        </Card>
      ) : data.data && <Card title="Submitted information"><Detail detail={data.data} /></Card>}
    </div>
  );
}

// ------------------------------------------------------------------ notifications & referrals
export function Notifications() {
  const [q, set, qs] = useQuery();
  const { data, reload } = useFetch(`/user/notifications?${qs}`);
  const { reload: reloadMe } = useSession();
  const [run] = useAction();
  return (
    <div className="stack">
      <PageHeader title="Notifications" actions={<Button variant="ghost" onClick={async () => { await run(() => post('/user/notifications/read-all')); reload(); reloadMe(); }}>Mark all as read</Button>} />
      <Card flush>
        <Table rows={data?.data} empty="You're all caught up" columns={[
          { label: '', render: (r) => (r.is_read ? '' : <span className="badge primary">New</span>) },
          { label: 'Notification', render: (r) => <div><strong>{r.title}</strong><div className="muted small" style={{ whiteSpace: 'pre-line' }}>{r.body}</div></div> },
          { label: 'When', render: (r) => <span className="nowrap muted small">{ago(r.created_at)}</span> },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}

export function Referrals() {
  const { data } = useFetch('/user/referrals');
  const { me } = useSession();
  const { toast } = useApp();
  const money = useMoney();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="Referrals" subtitle="Invite friends and earn a commission on their deposits." />
      <div className="grid g3">
        <Stat primary label="Total commission" value={money(data.commission_amount)} />
        <Stat label="Direct referrals" value={data.levels[0]?.users.length || 0} />
        <Stat label="Commission levels" value={data.levels.map((l) => `${l.percent}%`).join(' / ') || '—'} />
      </div>
      <Card title="Your referral link">
        <div className="input-group">
          <Input readOnly value={me.referral_link} onFocus={(e) => e.target.select()} />
          <button className="addon link-btn" onClick={() => { navigator.clipboard?.writeText(me.referral_link); toast('Link copied', 'success'); }}>Copy</button>
        </div>
      </Card>
      <div className="grid g2">
        <Card title="Referral tree" flush>
          {data.levels.map((l) => (
            <div key={l.level} className="card-b" style={{ borderBottom: '1px solid var(--border)' }}>
              <strong>Level {l.level}</strong> <span className="muted small">({l.percent}% commission)</span>
              <div className="row small" style={{ marginTop: 6 }}>{l.users.length ? l.users.map((u) => <span key={u.id} className="badge">@{u.username}</span>) : <span className="muted">No referrals yet</span>}</div>
            </div>
          ))}
        </Card>
        <Card title="Recent commissions" flush>
          <Table rows={data.commissions} empty="No commissions yet" columns={[{ label: 'Date', render: (r) => date(r.created_at) }, { label: 'Details', key: 'details' }, { label: 'Amount', num: true, render: (r) => <Money value={r.amount} sign="+" /> }]} />
        </Card>
      </div>
    </div>
  );
}

export { DL };
