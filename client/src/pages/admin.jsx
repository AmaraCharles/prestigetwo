import { useState } from 'react';
import { Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import { useFetch, useAction, useQuery } from '../app.jsx';
import { useSession, Shell, UserChip } from '../layout.jsx';
import { post, put, del, formBody, tokens } from '../api.js';
import { FormBuilder } from '../forms.jsx';
import {
  Button, Card, Stat, PageHeader, Money, Table, Pager, Field, Input, Select, Textarea, Check, Alert, Status, Detail,
  Modal, Tabs, date, ago, humanize, SearchBar, PromptModal, BarChart, useMoney,
} from '../ui.jsx';
import { ChangePassword, TwoFactor } from './user.jsx';

export const canDo = (me, perm) => me.admin.perms.includes('*') || me.admin.perms.includes(perm);

export function AdminLayout() {
  const { me, logout } = useSession();
  const c = (p) => canDo(me, p);
  const pend = me.pending;
  const nav = [
    { items: [{ to: '/admin/dashboard', label: 'Dashboard', show: c('dashboard') }] },
    { group: 'Customers', items: [
      { to: '/admin/users', label: 'Users', show: c('users') },
      { to: '/admin/kyc', label: 'KYC', show: c('kyc'), count: pend.kyc },
      { to: '/admin/tickets', label: 'Support tickets', show: c('tickets'), count: pend.tickets },
    ] },
    { group: 'Money', items: [
      { to: '/admin/deposits', label: 'Deposits', show: c('deposits'), count: pend.deposits },
      { to: '/admin/withdrawals', label: 'Withdrawals', show: c('withdrawals'), count: pend.withdrawals },
      { to: '/admin/transfers', label: 'Transfers', show: c('transfers'), count: pend.transfers },
      { to: '/admin/gateways', label: 'Payment gateways', show: c('gateways') },
      { to: '/admin/withdraw-methods', label: 'Withdraw methods', show: c('withdraw_methods') },
      { to: '/admin/other-banks', label: 'Other banks', show: c('other_banks') },
      { to: '/admin/transfer-settings', label: 'Transfer settings', show: c('settings') || c('wire_settings') },
    ] },
    { group: 'Products', items: [
      { to: '/admin/dps', label: 'DPS', show: c('dps') }, { to: '/admin/dps-plans', label: 'DPS plans', show: c('dps') },
      { to: '/admin/fdr', label: 'FDR', show: c('fdr') }, { to: '/admin/fdr-plans', label: 'FDR plans', show: c('fdr') },
      { to: '/admin/loans', label: 'Loans', show: c('loans'), count: pend.loans }, { to: '/admin/loan-plans', label: 'Loan plans', show: c('loans') },
    ] },
    { group: 'Organisation', items: [
      { to: '/admin/branches', label: 'Branches', show: c('branches') }, { to: '/admin/staff', label: 'Branch staff', show: c('branch_staff') },
      { to: '/admin/admins', label: 'Admins', show: c('admins') }, { to: '/admin/roles', label: 'Roles & permissions', show: c('roles') },
    ] },
    { group: 'Reports', items: [
      { to: '/admin/reports', label: 'Reports', show: c('reports') }, { to: '/admin/subscribers', label: 'Subscribers', show: c('subscribers') },
    ] },
    { group: 'Settings', items: [
      { to: '/admin/settings', label: 'General settings', show: c('settings') }, { to: '/admin/referral', label: 'Referral', show: c('referral') },
      { to: '/admin/notification-settings', label: 'Notifications', show: c('notifications') }, { to: '/admin/frontend', label: 'Website content', show: c('frontend') },
      { to: '/admin/pages', label: 'Pages', show: c('frontend') }, { to: '/admin/languages', label: 'Languages', show: c('languages') },
      { to: '/admin/cron', label: 'Scheduled jobs', show: c('cron') }, { to: '/admin/system', label: 'System info', show: c('system') },
    ] },
  ];
  return (
    <Shell nav={nav} onLogout={logout}
      menu={<Link to="/admin/notifications" className="btn ghost sm">🔔 {me.unread > 0 && <span className="badge danger">{me.unread}</span>}</Link>}
      user={<UserChip name={me.admin.name} sub={me.admin.role_name || 'Super admin'} image={me.admin.image} onLogout={logout} profilePath="/admin/profile" />}>
      <Outlet />
    </Shell>
  );
}

// ------------------------------------------------------------------ dashboard
export function AdminDashboard() {
  const { data } = useFetch('/admin/dashboard');
  const money = useMoney();
  if (!data) return <p className="muted">Loading…</p>;
  const { users: u, deposits: d, withdrawals: w, transfers: t, products: p } = data;
  return (
    <div className="stack">
      <PageHeader title="Dashboard" />
      <div className="grid g4">
        <Stat primary label="Customer balances" value={money(u.total_balance)} hint={`${u.total} accounts`} />
        <Stat label="Active users" value={u.active} hint={`${u.banned} banned`} />
        <Stat label="Unverified" value={u.email_unverified + u.mobile_unverified} hint={`${u.email_unverified} email · ${u.mobile_unverified} mobile`} />
        <Stat label="KYC pending" value={<Link to="/admin/kyc">{u.kyc_pending}</Link>} />
        <Stat label="Deposits" value={money(d.total_amount)} hint={`${d.pending} pending · charges ${money(d.charge_amount)}`} />
        <Stat label="Withdrawals" value={money(w.total_amount)} hint={`${w.pending} pending · charges ${money(w.charge_amount)}`} />
        <Stat label="Transfers" value={money(t.own_amount + t.other_amount + t.wire_amount)} hint={`${t.pending} pending review`} />
        <Stat label="FDR locked" value={money(p.fdr_locked_amount)} hint={`${p.fdr_running} running`} />
        <Stat label="DPS" value={p.dps_running} hint={`${p.dps_matured} matured · ${p.dps_due} overdue`} />
        <Stat label="Loans" value={p.loan_running} hint={`${p.loan_pending} pending · ${p.loan_due} overdue`} />
        <Stat label="Loan outstanding" value={money(p.loan_outstanding_amount)} />
      </div>
      <Card title="Deposits vs withdrawals (12 months)">
        <BarChart data={data.months} series={[{ key: 'deposit_amount', label: 'Deposits', color: 'var(--primary)' }, { key: 'withdraw_amount', label: 'Withdrawals', color: 'var(--warn)' }]} />
      </Card>
      <div className="grid g2">
        <Card title="Latest transactions" flush actions={<Link to="/admin/reports">All</Link>}>
          <Table rows={data.recent_transactions} columns={[
            { label: 'User', render: (r) => <Link to={`/admin/users/${r.user_id}`}>{r.username}</Link> },
            { label: 'Details', render: (r) => <span className="small">{r.details}</span> },
            { label: 'Amount', num: true, render: (r) => <Money value={r.amount} sign={r.trx_type} /> },
          ]} />
        </Card>
        <Card title="Newest customers" flush>
          <Table rows={data.recent_users} columns={[
            { label: 'User', render: (r) => <Link to={`/admin/users/${r.id}`}>{r.username}</Link> }, { label: 'Account', render: (r) => <span className="mono">{r.account_number}</span> },
            { label: 'Joined', render: (r) => ago(r.created_at) },
          ]} />
        </Card>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ users
const USER_TABS = [['', 'All'], ['active', 'Active'], ['banned', 'Banned'], ['email_unverified', 'Email unverified'], ['mobile_unverified', 'Mobile unverified'], ['kyc_unverified', 'KYC unverified'], ['kyc_pending', 'KYC pending'], ['with_balance', 'With balance']];

export function Users({ preset }) {
  const [q, set, qs] = useQuery(preset ? { filter: preset } : {});
  const { data } = useFetch(`/admin/users?${qs}`);
  const nav = useNavigate();
  const [notifyAll, setNotifyAll] = useState(false);
  const [run] = useAction();
  return (
    <div className="stack">
      <PageHeader title={preset === 'kyc_pending' ? 'KYC review queue' : 'Users'} actions={!preset && <Button variant="ghost" onClick={() => setNotifyAll(true)}>Notify all</Button>} />
      {preset === 'kyc_pending' && <p className="muted">Open a user to review the submitted documents. <Link to="/admin/kyc/form">Edit KYC form →</Link></p>}
      {!preset && <Tabs value={q.filter || ''} onChange={(filter) => set({ filter })} tabs={USER_TABS} />}
      <Card><SearchBar q={q} set={set} placeholder="Username, email, account number, mobile" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={(r) => nav(`/admin/users/${r.id}`)} columns={[
          { label: 'User', render: (r) => <div><strong>{r.firstname} {r.lastname}</strong><div className="muted small">@{r.username}</div></div> },
          { label: 'Account', render: (r) => <span className="mono">{r.account_number}</span> },
          { label: 'Email / mobile', render: (r) => <div className="small">{r.email}<div className="muted">{r.mobile}</div></div> },
          { label: 'Branch', render: (r) => r.branch_name || <span className="muted">Online</span> },
          { label: 'Balance', num: true, render: (r) => <Money value={r.balance} /> },
          { label: 'Status', render: (r) => <div className="row" style={{ gap: 4 }}><Status kind="user" value={r.status} /><Status kind="kyc" value={r.kv} /></div> },
          { label: 'Joined', render: (r) => date(r.created_at, false) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <PromptModal open={notifyAll} title="Send notification to all active users" submitLabel="Send" onClose={() => setNotifyAll(false)}
        fields={[{ name: 'via', label: 'Channel', type: 'select', options: [['email', 'Email'], ['sms', 'SMS'], ['all', 'Email + SMS']] }, { name: 'subject', label: 'Subject', required: true }, { name: 'message', label: 'Message', type: 'textarea', required: true }]}
        onSubmit={(b) => run(() => post('/admin/users/notify-all', b)).then(Boolean)} />
    </div>
  );
}

export function UserDetail() {
  const { id } = useParams();
  const { data, reload } = useFetch(`/admin/users/${id}`);
  const { me } = useSession();
  const [run, busy] = useAction();
  const [modal, setModal] = useState(null);
  const [tab, setTab] = useState('overview');
  const trx = useFetch(tab === 'transactions' ? `/admin/users/${id}/transactions` : null);
  if (!data) return <p className="muted">Loading…</p>;
  const u = data.user;
  const s = data.stats;
  const loginAs = async () => {
    const r = await run(() => post(`/admin/users/${id}/login-as`), { success: '' });
    if (r) { tokens.set('user', r.token); window.open('/user/dashboard', '_blank'); }
  };
  return (
    <div className="stack">
      <PageHeader title={`${u.firstname} ${u.lastname}`} subtitle={<>@{u.username} · <span className="mono">{u.account_number}</span> · joined {date(u.created_at, false)}</>} actions={<>
        <Button variant="ghost" onClick={loginAs}>Login as user</Button>
        <Button variant="ghost" onClick={() => setModal('notify')}>Send notification</Button>
        <Button onClick={() => setModal('add')}>Add balance</Button>
        <Button variant="ghost" onClick={() => setModal('sub')}>Subtract</Button>
        <Button variant={u.status ? 'danger' : 'ok'} onClick={() => (u.status ? setModal('ban') : run(() => post(`/admin/users/${id}/status`)).then(reload))}>{u.status ? 'Ban user' : 'Unban user'}</Button>
      </>} />
      {!u.status && <Alert tone="danger">Banned: {u.ban_reason}</Alert>}
      {u.kv === 2 && canDo(me, 'kyc') && (
        <Card title="KYC submission awaiting review" actions={<>
          <Button variant="ok" loading={busy} onClick={async () => { if (await run(() => post(`/admin/users/${id}/kyc`, { approve: true }))) reload(); }}>Approve</Button>
          <Button variant="danger" onClick={() => setModal('kyc')}>Reject</Button>
        </>}><Detail detail={u.kyc_data} /></Card>
      )}
      <div className="grid g4">
        <Stat primary label="Balance" value={<Money value={u.balance} />} />
        <Stat label="Deposited" value={<Money value={s.deposit_amount} />} />
        <Stat label="Withdrawn" value={<Money value={s.withdraw_amount} />} />
        <Stat label="Transferred" value={<Money value={s.transfer_amount} />} />
        <Stat label="Products" value={`${s.dps} DPS · ${s.fdr} FDR · ${s.loans} loans`} />
        <Stat label="Referrals" value={s.referrals} hint={u.referrer ? `Referred by @${u.referrer}` : undefined} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['overview', 'Edit profile'], ['transactions', 'Transactions'], ['logins', 'Recent logins'], ['kycdata', 'KYC data']]} />
      {tab === 'overview' && (
        <Card>
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            const b = formBody(e.target);
            ['ev', 'sv', 'ts'].forEach((k) => { b[k] = !!b[k]; });
            if (await run(() => put(`/admin/users/${id}`, b))) reload();
          }}>
            <div className="form-grid">
              {['firstname', 'lastname', 'email', 'mobile', 'country', 'city', 'state', 'zip', 'address'].map((k) => <Field key={k} label={humanize(k)}><Input name={k} defaultValue={u[k] || ''} /></Field>)}
              <Field label="KYC status"><Select name="kv" defaultValue={String(u.kv)} options={[['0', 'Unverified'], ['1', 'Verified'], ['2', 'Pending']]} /></Field>
            </div>
            <div className="row">
              <Check name="ev" value="1" defaultChecked={!!u.ev} label="Email verified" />
              <Check name="sv" value="1" defaultChecked={!!u.sv} label="Mobile verified" />
              <Check name="ts" value="1" defaultChecked={!!u.ts} disabled={!u.ts} label="2FA enabled (can only be turned off)" />
            </div>
            <div className="small muted">Branch: {u.branch_name || 'Online signup'} {u.staff_name && `· opened by ${u.staff_name}`}</div>
            <Button type="submit" loading={busy}>Save</Button>
          </form>
        </Card>
      )}
      {tab === 'transactions' && <Card flush><Table rows={trx.data?.data} columns={[
        { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
        { label: 'Details', render: (r) => <div>{r.details}<div className="muted small">{humanize(r.remark)}</div></div> },
        { label: 'Amount', num: true, render: (r) => <Money value={r.amount} sign={r.trx_type} /> }, { label: 'Charge', num: true, render: (r) => <Money value={r.charge} /> },
        { label: 'Balance', num: true, render: (r) => <Money value={r.post_balance} /> },
      ]} /></Card>}
      {tab === 'logins' && <Card flush><Table rows={data.logins} columns={[{ label: 'Time', render: (r) => date(r.created_at) }, { label: 'IP', key: 'ip' }, { label: 'Browser', key: 'browser' }, { label: 'OS', key: 'os' }]} /></Card>}
      {tab === 'kycdata' && <Card><Detail detail={u.kyc_data} />{u.kyc_reject_reason && <Alert tone="danger">Last rejection: {u.kyc_reject_reason}</Alert>}</Card>}

      <PromptModal open={modal === 'add' || modal === 'sub'} title={modal === 'add' ? 'Add balance' : 'Subtract balance'} tone={modal === 'sub' ? 'danger' : undefined} onClose={() => setModal(null)}
        fields={[{ name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'remark', label: 'Remark (shown to user)' }]}
        onSubmit={async (b) => { const r = await run(() => post(`/admin/users/${id}/balance`, { ...b, type: modal })); if (r) reload(); return !!r; }} />
      <PromptModal open={modal === 'ban'} title="Ban user" tone="danger" submitLabel="Ban" onClose={() => setModal(null)} fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        onSubmit={async (b) => { const r = await run(() => post(`/admin/users/${id}/status`, b)); if (r) reload(); return !!r; }} />
      <PromptModal open={modal === 'kyc'} title="Reject KYC" tone="danger" submitLabel="Reject" onClose={() => setModal(null)} fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        onSubmit={async (b) => { const r = await run(() => post(`/admin/users/${id}/kyc`, { approve: false, ...b })); if (r) reload(); return !!r; }} />
      <PromptModal open={modal === 'notify'} title={`Notify ${u.username}`} submitLabel="Send" onClose={() => setModal(null)}
        fields={[{ name: 'via', label: 'Channel', type: 'select', options: [['email', 'Email'], ['sms', 'SMS'], ['all', 'Email + SMS']] }, { name: 'subject', label: 'Subject', required: true }, { name: 'message', label: 'Message', type: 'textarea', required: true }]}
        onSubmit={(b) => run(() => post(`/admin/users/${id}/notify`, b)).then(Boolean)} />
    </div>
  );
}

export function KycForm() {
  const { data } = useFetch('/admin/kyc/form');
  const [form, setForm] = useState(null);
  const [run, busy] = useAction();
  const value = form ?? data;
  if (!value) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="KYC form" subtitle="Fields customers fill in to verify their identity." />
      <Card><FormBuilder value={value} onChange={setForm} /></Card>
      <div><Button loading={busy} onClick={() => run(() => put('/admin/kyc/form', { form: value }))}>Save form</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------ generic CRUD page
/**
 * fields: [{ name, label, type: text|textarea|money|number|int|bool|select|form, options, required, hint, full }]
 * columns: table columns. defaults: values for new records.
 */
export function CrudPage({ title, subtitle, path, columns, fields, defaults = {}, wide }) {
  const { data, reload } = useFetch(path);
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    const r = await run(() => (edit.id ? put(`${path}/${edit.id}`, edit) : post(path, edit)));
    if (r) { setEdit(null); reload(); }
  };
  const remove = async (row) => { if (window.confirm('Delete this record?') && await run(() => del(`${path}/${row.id}`))) reload(); };
  return (
    <div className="stack">
      <PageHeader title={title} subtitle={subtitle} actions={<Button onClick={() => setEdit({ status: 1, ...defaults })}>Add new</Button>} />
      <Card flush>
        <Table rows={data} columns={[...columns, { label: '', render: (r) => <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r })}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={() => remove(r)}>Delete</Button>
        </div> }]} />
      </Card>
      <Modal open={!!edit} title={edit?.id ? `Edit ${title.replace(/s$/, '')}` : `New ${title.replace(/s$/, '')}`} onClose={() => setEdit(null)} wide={wide}>
        {edit && <form className="stack" onSubmit={save}>
          <div className="form-grid">
            {fields.map((f) => {
              const v = edit[f.name];
              let input;
              if (f.type === 'bool') input = <Check checked={!!v} onChange={(e) => set(f.name, e.target.checked)} label={f.checkLabel || 'Enabled'} />;
              else if (f.type === 'textarea') input = <Textarea value={v ?? ''} onChange={(e) => set(f.name, e.target.value)} required={f.required} />;
              else if (f.type === 'select') input = <Select value={v ?? ''} onChange={(e) => set(f.name, e.target.value)} options={f.options} required={f.required} placeholder={f.required ? undefined : '—'} />;
              else if (f.type === 'form') input = <FormBuilder value={v || []} onChange={(x) => set(f.name, x)} />;
              else input = <Input type={['money', 'number', 'int'].includes(f.type) ? 'number' : 'text'} step={f.type === 'int' ? 1 : 'any'} min={['money', 'number', 'int'].includes(f.type) ? 0 : undefined} value={v ?? ''} onChange={(e) => set(f.name, e.target.value)} required={f.required} />;
              return <Field key={f.name} label={f.label} required={f.required} hint={f.hint} full={f.full || f.type === 'form' || f.type === 'textarea'}>{input}</Field>;
            })}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
        </form>}
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ profile & notifications
export function AdminProfile() {
  const { me, reload } = useSession();
  const [run, busy] = useAction();
  return (
    <div className="stack">
      <PageHeader title="My profile" />
      <div className="grid g2">
        <Card title="Profile">
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => put('/admin/profile', formBody(e.target, true)))) reload(); }}>
            <Field label="Name" required><Input name="name" defaultValue={me.admin.name} required /></Field>
            <Field label="Email" required><Input name="email" type="email" defaultValue={me.admin.email} required /></Field>
            <Field label="Photo"><Input name="image" type="file" accept=".jpg,.jpeg,.png,.webp" /></Field>
            <Button type="submit" loading={busy}>Save</Button>
          </form>
        </Card>
        <ChangePassword path="/admin/password" />
      </div>
      <TwoFactor guard="admin" />
    </div>
  );
}

export function AdminNotifications() {
  const [q, set, qs] = useQuery();
  const { data, reload } = useFetch(`/admin/notifications?${qs}`);
  const { reload: reloadMe } = useSession();
  const [run] = useAction();
  const nav = useNavigate();
  return (
    <div className="stack">
      <PageHeader title="Notifications" actions={<>
        <Button variant="ghost" onClick={async () => { await run(() => post('/admin/notifications/read-all')); reload(); reloadMe(); }}>Mark all read</Button>
        <Button variant="ghost" onClick={async () => { await run(() => del('/admin/notifications')); reload(); }}>Clear read</Button>
      </>} />
      <Card flush>
        <Table rows={data?.data} empty="No notifications" onRow={async (r) => { await post(`/admin/notifications/${r.id}/read`); reloadMe(); if (r.url) nav(r.url); }} columns={[
          { label: '', render: (r) => (r.is_read ? '' : <span className="badge primary">New</span>) },
          { label: 'Notification', render: (r) => <strong>{r.title}</strong> },
          { label: 'When', render: (r) => ago(r.created_at) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}
