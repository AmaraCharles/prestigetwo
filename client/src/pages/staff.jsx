import { useState } from 'react';
import { Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import { useFetch, useAction, useQuery } from '../app.jsx';
import { useSession, Shell, UserChip } from '../layout.jsx';
import { api, post, put, formBody } from '../api.js';
import { Button, Card, Stat, PageHeader, Money, Table, Pager, Field, Input, Select, Alert, Status, DL, Modal, date, humanize, SearchBar } from '../ui.jsx';
import { ChangePassword } from './user.jsx';

export function StaffLayout() {
  const { me, logout } = useSession();
  const nav = [
    { items: [{ to: '/staff/dashboard', label: 'Dashboard' }] },
    { group: 'Counter', items: [{ to: '/staff/deposit', label: 'Cash deposit' }, { to: '/staff/withdraw', label: 'Cash withdrawal' }] },
    { group: 'Customers', items: [{ to: '/staff/accounts', label: 'Accounts', end: true }, { to: '/staff/accounts/new', label: 'Open account' }] },
    { group: 'History', items: [{ to: '/staff/deposits', label: 'Deposits' }, { to: '/staff/withdrawals', label: 'Withdrawals' }, { to: '/staff/transactions', label: 'Transactions' }] },
    { group: 'Account', items: [{ to: '/staff/profile', label: 'Profile' }] },
  ];
  return (
    <Shell nav={nav} onLogout={logout} menu={<span className="muted small">{me.staff.designation ? 'Branch manager' : 'Account officer'} · {me.branches.map((b) => b.name).join(', ')}</span>}
      user={<UserChip name={me.staff.name} sub={me.staff.email} onLogout={logout} profilePath="/staff/profile" />}>
      <Outlet />
    </Shell>
  );
}

export function StaffDashboard() {
  const { data } = useFetch('/staff/dashboard');
  const { me } = useSession();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="Dashboard" subtitle={me.staff.designation ? 'Totals for all your branches' : 'Your own activity'} actions={<><Link className="btn" to="/staff/deposit">Cash deposit</Link><Link className="btn ghost" to="/staff/withdraw">Cash withdrawal</Link></>} />
      <div className="grid g4">
        <Stat primary label="Accounts" value={data.accounts} />
        <Stat label="Deposits today" value={<Money value={data.today_deposit_amount} />} hint={<>All time <Money value={data.deposit_amount} /></>} />
        <Stat label="Withdrawals today" value={<Money value={data.today_withdraw_amount} />} hint={<>All time <Money value={data.withdraw_amount} /></>} />
      </div>
      <Card title="Recent transactions" flush><StaffTrx rows={data.transactions} /></Card>
    </div>
  );
}

const StaffTrx = ({ rows }) => (
  <Table rows={rows} columns={[
    { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
    { label: 'Account', render: (r) => <span className="mono">{r.account_number}</span> }, { label: 'Details', render: (r) => <>{r.details}<div className="muted small">{humanize(r.remark)}</div></> },
    { label: 'Amount', num: true, render: (r) => <Money value={r.amount} sign={r.trx_type} /> },
  ]} />
);

function Counter({ kind }) {
  const { me } = useSession();
  const [acct, setAcct] = useState(null);
  const [err, setErr] = useState('');
  const [run, busy] = useAction();
  const [done, setDone] = useState(null);
  const lookup = async (e) => {
    e.preventDefault();
    setErr(''); setAcct(null); setDone(null);
    try { setAcct(await api(`/staff/lookup/${new FormData(e.target).get('account').trim()}`)); } catch (x) { setErr(x.message); }
  };
  const submit = async (e) => {
    e.preventDefault();
    const b = formBody(e.target);
    if (!window.confirm(`${kind === 'deposit' ? 'Deposit' : 'Withdraw'} ${b.amount} for account ${acct.account_number}?`)) return;
    const r = await run(() => post(`/staff/${kind}`, { ...b, account_number: acct.account_number }));
    if (r) { setDone(r.trx); setAcct(await api(`/staff/lookup/${acct.account_number}`)); e.target.reset(); }
  };
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <PageHeader title={kind === 'deposit' ? 'Cash deposit' : 'Cash withdrawal'} />
      <Card>
        <form className="row" onSubmit={lookup}>
          <div style={{ flex: 1 }}><Input name="account" placeholder="Customer account number" required /></div>
          <Button type="submit" variant="ghost">Find account</Button>
        </form>
        {err && <div style={{ marginTop: 12 }}><Alert tone="danger">{err}</Alert></div>}
      </Card>
      {done && <Alert tone="ok">Completed. Transaction ID <strong className="mono">{done}</strong></Alert>}
      {acct && (
        <Card title={`${acct.firstname} ${acct.lastname}`}>
          <div className="grid g2">
            <DL items={[['Account', <span className="mono">{acct.account_number}</span>], ['Username', acct.username], ['Mobile', acct.mobile], ['Balance', <strong><Money value={acct.balance} /></strong>], ['Status', <Status kind="user" value={acct.status} />]]} />
            <form className="stack" onSubmit={submit}>
              {me.branches.length > 1 && <Field label="Branch"><Select name="branch_id" options={me.branches.map((b) => [b.id, b.name])} /></Field>}
              <Field label="Amount" required><Input name="amount" type="number" step="0.01" min="0.01" required /></Field>
              <Field label="Note"><Input name="note" /></Field>
              <Button type="submit" loading={busy} disabled={!acct.status}>{kind === 'deposit' ? 'Deposit cash' : 'Withdraw cash'}</Button>
            </form>
          </div>
        </Card>
      )}
    </div>
  );
}
export const StaffDeposit = () => <Counter kind="deposit" />;
export const StaffWithdraw = () => <Counter kind="withdraw" />;

export function StaffAccounts() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/staff/accounts?${qs}`);
  const nav = useNavigate();
  return (
    <div className="stack">
      <PageHeader title="Accounts" actions={<Link className="btn" to="/staff/accounts/new">Open account</Link>} />
      <Card><SearchBar q={q} set={set} placeholder="Username, account number, email" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={(r) => nav(`/staff/accounts/${r.id}`)} columns={[
          { label: 'Customer', render: (r) => <><strong>{r.firstname} {r.lastname}</strong><div className="muted small">@{r.username}</div></> },
          { label: 'Account', render: (r) => <span className="mono">{r.account_number}</span> }, { label: 'Branch', key: 'branch_name' },
          { label: 'Balance', num: true, render: (r) => <Money value={r.balance} /> }, { label: 'Status', render: (r) => <Status kind="user" value={r.status} /> }, { label: 'Opened', render: (r) => date(r.created_at, false) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}

export function StaffAccount() {
  const { id } = useParams();
  const { data } = useFetch(`/staff/accounts/${id}`);
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title={`${data.firstname} ${data.lastname}`} subtitle={<span className="mono">{data.account_number}</span>} />
      <div className="grid g2">
        <Card title="Customer"><DL items={[['Username', data.username], ['Email', data.email], ['Mobile', data.mobile], ['Address', [data.address, data.city, data.country].filter(Boolean).join(', ')], ['KYC', <Status kind="kyc" value={data.kv} />], ['Opened', date(data.created_at)]]} /></Card>
        <Stat primary label="Balance" value={<Money value={data.balance} />} />
      </div>
      <Card title="Recent transactions" flush><StaffTrx rows={data.transactions.map((t) => ({ ...t, account_number: data.account_number }))} /></Card>
    </div>
  );
}

export function StaffOpenAccount() {
  const { me } = useSession();
  const [run, busy] = useAction();
  const [created, setCreated] = useState(null);
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <PageHeader title="Open account" subtitle="The customer receives their login details by email." />
      <Card>
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post('/staff/accounts', formBody(e.target))); if (r) { setCreated(r); e.target.reset(); } }}>
          <div className="form-grid">
            <Field label="First name" required><Input name="firstname" required /></Field>
            <Field label="Last name" required><Input name="lastname" required /></Field>
            <Field label="Username" required><Input name="username" required pattern="[A-Za-z0-9_]{4,30}" /></Field>
            <Field label="Email" required><Input name="email" type="email" required /></Field>
            <Field label="Mobile" required><Input name="mobile" required /></Field>
            <Field label="Country"><Input name="country" /></Field>
            <Field label="City"><Input name="city" /></Field>
            <Field label="Zip"><Input name="zip" /></Field>
            <Field label="Address" full><Input name="address" /></Field>
            {me.branches.length > 1 && <Field label="Branch"><Select name="branch_id" options={me.branches.map((b) => [b.id, b.name])} /></Field>}
          </div>
          <Button type="submit" loading={busy}>Open account</Button>
        </form>
      </Card>
      <Modal open={!!created} title="Account opened" onClose={() => setCreated(null)}>
        {created && <div className="stack">
          <DL items={[['Account number', <strong className="mono">{created.account_number}</strong>], ['Temporary password', <strong className="mono">{created.temporary_password}</strong>]]} />
          <Alert tone="warn">Hand these to the customer securely. They should change the password after first sign-in.</Alert>
        </div>}
      </Modal>
    </div>
  );
}

function StaffHistory({ title, path, amountKey = 'amount' }) {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`${path}?${qs}`);
  const { me } = useSession();
  return (
    <div className="stack">
      <PageHeader title={title} />
      <Card><SearchBar q={q} set={set} placeholder="TRX or account number" /></Card>
      <Card flush>
        <Table rows={data?.data} columns={[
          { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
          { label: 'Account', render: (r) => <span className="mono">{r.account_number}</span> },
          path !== '/staff/transactions' && me.staff.designation === 1 && { label: 'Staff', key: 'staff_name' },
          path !== '/staff/transactions' && { label: 'Branch', key: 'branch_name' },
          path === '/staff/transactions' && { label: 'Details', key: 'details' },
          { label: 'Amount', num: true, render: (r) => <Money value={r[amountKey]} sign={r.trx_type} /> },
        ].filter(Boolean)} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}
export const StaffDeposits = () => <StaffHistory title="Deposits" path="/staff/deposits" />;
export const StaffWithdrawals = () => <StaffHistory title="Withdrawals" path="/staff/withdrawals" />;
export const StaffTransactions = () => <StaffHistory title="Transactions" path="/staff/transactions" />;

export function StaffProfile() {
  const { me, reload } = useSession();
  const [run, busy] = useAction();
  return (
    <div className="stack">
      <PageHeader title="Profile" />
      <div className="grid g2">
        <Card title="Profile">
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => put('/staff/profile', formBody(e.target)))) reload(); }}>
            <Field label="Name" required><Input name="name" defaultValue={me.staff.name} required /></Field>
            <Field label="Mobile"><Input name="mobile" defaultValue={me.staff.mobile || ''} /></Field>
            <Field label="Address"><Input name="address" defaultValue={me.staff.address || ''} /></Field>
            <Button type="submit" loading={busy}>Save</Button>
          </form>
        </Card>
        <ChangePassword path="/staff/password" />
      </div>
    </div>
  );
}
