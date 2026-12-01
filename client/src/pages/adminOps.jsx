import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useFetch, useAction, useQuery } from '../app.jsx';
import { useSession } from '../layout.jsx';
import { post, put, del, tokens } from '../api.js';
import { FormBuilder } from '../forms.jsx';
import {
  Button, Card, PageHeader, Money, Table, Pager, Field, Input, Select, Textarea, Check, Alert, Status, DL, Detail,
  Modal, Tabs, date, SearchBar, PromptModal, Progress,
} from '../ui.jsx';
import { CrudPage } from './admin.jsx';

const MASK = '••••••••'; // server's placeholder for a stored secret
const userLink =(r) => <Link to={`/admin/users/${r.user_id}`} onClick={(e) => e.stopPropagation()}>@{r.username}</Link>;

/** List with status tabs + a detail modal (opened by row click or /:id in the URL). */
function ReviewList({ title, base, path, tabs, columns, detailItems, actions, extraFilters }) {
  const { id } = useParams();
  const nav = useNavigate();
  const [q, set, qs] = useQuery({ status: tabs?.[0]?.[0] ?? '' });
  const { data, reload } = useFetch(`${path}?${qs}`);
  const detail = useFetch(id ? `${path}/${id}` : null);
  const close = () => nav(base);
  const done = () => { reload(); detail.reload(); };
  return (
    <div className="stack">
      <PageHeader title={title} />
      {tabs && <Tabs value={q.status} onChange={(status) => set({ status })} tabs={tabs} />}
      <Card><SearchBar q={q} set={set} placeholder="TRX or username">{extraFilters?.(q, set)}</SearchBar></Card>
      <Card flush>
        <Table rows={data?.data} onRow={(r) => nav(`${base}/${r.id}`)} columns={columns} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!id} title={`${title} detail`} onClose={close} wide>
        {detail.data ? (
          <div className="stack">
            <DL items={detailItems(detail.data)} />
            {detail.data.detail !== undefined && <><h3>Submitted information</h3><Detail detail={detail.data.detail} /></>}
            {actions?.(detail.data, done)}
          </div>
        ) : <p className="muted">Loading…</p>}
      </Modal>
    </div>
  );
}

function Decide({ pending, approvePath, rejectPath, approveLabel = 'Approve', rejectField = 'feedback', onDone, approveNote }) {
  const [run, busy] = useAction();
  const [rejecting, setRejecting] = useState(false);
  if (!pending) return null;
  return (
    <>
      <div className="row">
        <Button variant="ok" loading={busy} onClick={async () => { if (window.confirm(`${approveLabel}?`) && await run(() => post(approvePath, {}))) onDone(); }}>{approveLabel}</Button>
        <Button variant="danger" onClick={() => setRejecting(true)}>Reject</Button>
      </div>
      {approveNote}
      <PromptModal open={rejecting} title="Reject" tone="danger" submitLabel="Reject" onClose={() => setRejecting(false)} fields={[{ name: rejectField, label: 'Reason (sent to customer)', type: 'textarea', required: true }]}
        onSubmit={async (b) => { const r = await run(() => post(rejectPath, b)); if (r) onDone(); return !!r; }} />
    </>
  );
}

// ------------------------------------------------------------------ deposits / withdrawals / transfers
export function Deposits() {
  return (
    <ReviewList title="Deposits" base="/admin/deposits" path="/admin/deposits"
      tabs={[['2', 'Pending'], ['1', 'Successful'], ['3', 'Rejected'], ['', 'All']]}
      columns={[
        { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
        { label: 'User', render: userLink }, { label: 'Method', render: (r) => r.gateway_name || `Branch: ${r.branch_name}` },
        { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Charge', num: true, render: (r) => <Money value={r.charge} /> },
        { label: 'Status', render: (r) => <Status kind="deposit" value={r.status} /> },
      ]}
      detailItems={(d) => [['TRX', d.trx], ['User', userLink(d)], ['Method', d.gateway_name || 'Branch counter'], ['Amount', <Money value={d.amount} />], ['Charge', <Money value={d.charge} />],
        ['Payable', <Money value={d.final_amount} currency={d.method_currency} />], ['Rate', `1 = ${d.rate} ${d.method_currency}`], ['Status', <Status kind="deposit" value={d.status} />],
        d.branch_name && ['Branch / staff', `${d.branch_name} · ${d.staff_name}`], d.admin_feedback && ['Admin note', d.admin_feedback], ['Date', date(d.created_at)]]}
      actions={(d, done) => <Decide pending={d.status === 2} approvePath={`/admin/deposits/${d.id}/approve`} rejectPath={`/admin/deposits/${d.id}/reject`} onDone={done} />} />
  );
}

export function Withdrawals() {
  return (
    <ReviewList title="Withdrawals" base="/admin/withdrawals" path="/admin/withdrawals"
      tabs={[['2', 'Pending'], ['1', 'Approved'], ['3', 'Rejected'], ['', 'All']]}
      columns={[
        { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
        { label: 'User', render: userLink }, { label: 'Method', render: (r) => r.method_name || `Branch: ${r.branch_name}` },
        { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Pay out', num: true, render: (r) => <Money value={r.final_amount} currency={r.currency} /> },
        { label: 'Status', render: (r) => <Status kind="withdraw" value={r.status} /> },
      ]}
      detailItems={(w) => [['TRX', w.trx], ['User', userLink(w)], ['Method', w.method_name || 'Branch counter'], ['Amount', <Money value={w.amount} />], ['Charge', <Money value={w.charge} />],
        ['After charge', <Money value={w.after_charge} />], ['Pay out', <strong><Money value={w.final_amount} currency={w.currency} /></strong>], ['Status', <Status kind="withdraw" value={w.status} />],
        w.admin_feedback && ['Admin note', w.admin_feedback], ['Date', date(w.created_at)]]}
      actions={(w, done) => <Decide pending={w.status === 2} approvePath={`/admin/withdrawals/${w.id}/approve`} rejectPath={`/admin/withdrawals/${w.id}/reject`} onDone={done}
        approveNote={<p className="muted small">Approve after you've sent the payout. Rejecting refunds the full amount to the customer.</p>} />} />
  );
}

export function Transfers() {
  return (
    <ReviewList title="Transfers" base="/admin/transfers" path="/admin/transfers"
      tabs={[['0', 'Pending'], ['1', 'Completed'], ['2', 'Rejected'], ['', 'All']]}
      extraFilters={(q, set) => <Select value={q.type || ''} onChange={(e) => set({ type: e.target.value })} placeholder="All types" options={[['own', 'Within bank'], ['other', 'Other bank'], ['wire', 'Wire']]} style={{ width: 'auto' }} />}
      columns={[
        { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
        { label: 'Type', render: (r) => ({ own: 'Within bank', other: 'Other bank', wire: 'Wire' }[r.type]) }, { label: 'From', render: userLink },
        { label: 'To', render: (r) => (r.type === 'wire' ? 'Wire beneficiary' : `${r.account_name} · ${r.account_number}${r.bank_name ? ` (${r.bank_name})` : ''}`) },
        { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Status', render: (r) => <Status kind="transfer" value={r.status} /> },
      ]}
      detailItems={(t) => [['TRX', t.trx], ['Type', t.type], ['Sender', <>{userLink(t)} · {t.sender_account}</>],
        t.type !== 'wire' && ['Beneficiary', `${t.account_name} · ${t.account_number}`], t.bank_name && ['Bank', t.bank_name],
        ['Amount', <Money value={t.amount} />], ['Charge', <Money value={t.charge} />], ['Status', <Status kind="transfer" value={t.status} />],
        t.reject_reason && ['Reject reason', t.reject_reason], ['Date', date(t.created_at)],
        ...((t.beneficiary_detail || []).map((d) => [d.label, String(d.value ?? '—')]))]}
      actions={(t, done) => <Decide pending={t.status === 0} approveLabel="Mark completed" rejectField="reason" approvePath={`/admin/transfers/${t.id}/approve`} rejectPath={`/admin/transfers/${t.id}/reject`} onDone={done} />} />
  );
}

// ------------------------------------------------------------------ gateways
export function Gateways() {
  const { data, reload } = useFetch('/admin/gateways');
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  if (!data) return <p className="muted">Loading…</p>;
  const driver = edit?.type === 'auto' ? data.drivers[edit.code] : null;
  const save = async (e) => {
    e.preventDefault();
    const r = await run(() => (edit.id ? put(`/admin/gateways/${edit.id}`, edit) : post('/admin/gateways', edit)));
    if (r) { setEdit(null); reload(); }
  };
  return (
    <div className="stack">
      <PageHeader title="Payment gateways" subtitle="Automatic gateways process card/online payments. Manual gateways are reviewed by staff." actions={<Button onClick={() => setEdit({ type: 'manual', status: 1, rate: 1, currency: 'USD', min_amount: 10, max_amount: 10000, fixed_charge: 0, percent_charge: 0, form: [] })}>Add manual gateway</Button>} />
      <Card flush>
        <Table rows={data.gateways} columns={[
          { label: 'Name', render: (r) => <strong>{r.name}</strong> }, { label: 'Type', render: (r) => (r.type === 'auto' ? <span className="badge info">Automatic</span> : <span className="badge">Manual</span>) },
          { label: 'Currency', render: (r) => `${r.currency} (rate ${r.rate})` }, { label: 'Limits', render: (r) => <><Money value={r.min_amount} /> – <Money value={r.max_amount} /></> },
          { label: 'Charge', render: (r) => <><Money value={r.fixed_charge} /> + {r.percent_charge}%</> }, { label: 'Status', render: (r) => <Status kind="active" value={r.status} /> },
          { label: '', render: (r) => <div className="row"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, _saved: Object.fromEntries(Object.entries(r.credentials || {}).filter(([, x]) => x === MASK)) })}>Configure</Button>
            {r.type === 'manual' && <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Delete gateway?') && await run(() => del(`/admin/gateways/${r.id}`))) reload(); }}>Delete</Button>}</div> },
        ]} />
      </Card>
      <Modal open={!!edit} title={edit?.id ? `Configure ${edit.name}` : 'New manual gateway'} onClose={() => setEdit(null)} wide>
        {edit && <form className="stack" onSubmit={save}>
          {driver && <Alert>{driver.label}
            {driver.ipn && <div className="small" style={{ marginTop: 6 }}>Notification / IPN URL for the provider dashboard: <code>{`${window.location.origin}/api/ipn/${edit.code}`}</code> (must be reachable from the internet).</div>}
          </Alert>}
          <div className="form-grid">
            <Field label="Name" required><Input value={edit.name || ''} onChange={(e) => set('name', e.target.value)} required /></Field>
            <Field label="Currency" required><Input value={edit.currency || ''} onChange={(e) => set('currency', e.target.value.toUpperCase())} required /></Field>
            <Field label="Rate" required hint="1 site currency = ? gateway currency"><Input type="number" step="any" value={edit.rate} onChange={(e) => set('rate', e.target.value)} required /></Field>
            <Field label="Minimum amount"><Input type="number" step="any" value={edit.min_amount} onChange={(e) => set('min_amount', e.target.value)} /></Field>
            <Field label="Maximum amount"><Input type="number" step="any" value={edit.max_amount} onChange={(e) => set('max_amount', e.target.value)} /></Field>
            <Field label="Fixed charge"><Input type="number" step="any" value={edit.fixed_charge} onChange={(e) => set('fixed_charge', e.target.value)} /></Field>
            <Field label="Percent charge"><Input type="number" step="any" value={edit.percent_charge} onChange={(e) => set('percent_charge', e.target.value)} /></Field>
            <Field label="Status"><Check checked={!!edit.status} onChange={(e) => set('status', e.target.checked)} label="Enabled" /></Field>
            {driver?.credentials.map((c) => {
              const setC = (v) => set('credentials', { ...edit.credentials, [c.key]: v });
              const v = edit.credentials?.[c.key] ?? '';
              const masked = v === MASK;
              return (
                <Field key={c.key} label={c.label} hint={masked ? 'Saved. Leave blank to keep the current value.' : undefined}>
                  {c.options ? <Select value={v || c.options[0]} onChange={(e) => setC(e.target.value)} options={c.options} />
                    : <Input type={c.secret ? 'password' : 'text'} autoComplete="off" placeholder={masked ? '(unchanged)' : ''} value={masked ? '' : v}
                      onChange={(e) => setC(e.target.value === '' && c.secret && edit._saved?.[c.key] ? MASK : e.target.value)} />}
                </Field>
              );
            })}
            <Field label="Instructions for customers" full><Textarea value={edit.instructions || ''} onChange={(e) => set('instructions', e.target.value)} /></Field>
          </div>
          {edit.type === 'manual' && <><h3>Information to collect</h3><FormBuilder value={edit.form || []} onChange={(f) => set('form', f)} /></>}
          <Button type="submit" loading={busy}>Save</Button>
        </form>}
      </Modal>
    </div>
  );
}

const ACTIVE = { label: 'Status', render: (r) => <Status kind="active" value={r.status} /> };
const LIMITS = { label: 'Limits', render: (r) => <><Money value={r.min_amount} /> – <Money value={r.max_amount} /></> };
const CHARGE = { label: 'Charge', render: (r) => <><Money value={r.fixed_charge} /> + {r.percent_charge}%</> };
const F = {
  name: { name: 'name', label: 'Name', required: true },
  min: { name: 'min_amount', label: 'Minimum amount', type: 'money', required: true },
  max: { name: 'max_amount', label: 'Maximum amount', type: 'money', required: true },
  fixed: { name: 'fixed_charge', label: 'Fixed charge', type: 'money' },
  percent: { name: 'percent_charge', label: 'Percent charge', type: 'number' },
  status: { name: 'status', label: 'Status', type: 'bool' },
  instructions: { name: 'instructions', label: 'Instructions', type: 'textarea' },
  form: { name: 'form', label: 'Information to collect', type: 'form' },
};

export const WithdrawMethods = () => (
  <CrudPage title="Withdraw methods" path="/admin/withdraw-methods" wide defaults={{ currency: 'USD', rate: 1, fixed_charge: 0, percent_charge: 0, form: [] }}
    columns={[{ label: 'Name', key: 'name' }, { label: 'Currency', render: (r) => `${r.currency} (rate ${r.rate})` }, LIMITS, CHARGE, ACTIVE]}
    fields={[F.name, { name: 'currency', label: 'Currency', required: true }, { name: 'rate', label: 'Rate', type: 'number', required: true, hint: '1 site currency = ? payout currency' }, F.min, F.max, F.fixed, F.percent, F.status, F.instructions, F.form]} />
);

export const OtherBanks = () => (
  <CrudPage title="Other banks" subtitle="Banks customers can transfer to. Transfers are processed manually." path="/admin/other-banks" wide defaults={{ fixed_charge: 0, percent_charge: 0, daily_limit: 0, monthly_limit: 0, daily_count: 0, monthly_count: 0, form: [] }}
    columns={[{ label: 'Bank', key: 'name' }, LIMITS, CHARGE, { label: 'Processing', key: 'processing_time' }, ACTIVE]}
    fields={[F.name, { name: 'processing_time', label: 'Processing time' }, F.min, F.max, F.fixed, F.percent,
      { name: 'daily_limit', label: 'Daily amount limit', type: 'money', hint: '0 = unlimited' }, { name: 'monthly_limit', label: 'Monthly amount limit', type: 'money', hint: '0 = unlimited' },
      { name: 'daily_count', label: 'Daily transfer count', type: 'int', hint: '0 = unlimited' }, { name: 'monthly_count', label: 'Monthly transfer count', type: 'int', hint: '0 = unlimited' },
      F.status, F.instructions, { ...F.form, label: 'Extra beneficiary fields' }]} />
);

export const DpsPlans = () => (
  <CrudPage title="DPS plans" path="/admin/dps-plans" defaults={{ delay_value: 0, fixed_charge: 0, percent_charge: 0 }}
    columns={[{ label: 'Plan', key: 'name' }, { label: 'Installment', render: (r) => <Money value={r.per_installment} /> }, { label: 'Schedule', render: (r) => `${r.total_installment} × ${r.installment_interval} days` }, { label: 'Interest', render: (r) => `${r.interest_rate}%` }, { label: 'Delay charge', render: (r) => <><Money value={r.fixed_charge} /> + {r.percent_charge}% after {r.delay_value}d</> }, ACTIVE]}
    fields={[F.name, { name: 'per_installment', label: 'Per installment', type: 'money', required: true }, { name: 'installment_interval', label: 'Interval (days)', type: 'int', required: true },
      { name: 'total_installment', label: 'Total installments', type: 'int', required: true }, { name: 'interest_rate', label: 'Interest at maturity (%)', type: 'number', required: true },
      { name: 'delay_value', label: 'Grace period (days)', type: 'int' }, { name: 'fixed_charge', label: 'Delay fixed charge', type: 'money' }, { name: 'percent_charge', label: 'Delay % of installment', type: 'number' }, F.status]} />
);

export const FdrPlans = () => (
  <CrudPage title="FDR plans" path="/admin/fdr-plans"
    columns={[{ label: 'Plan', key: 'name' }, { label: 'Interest', render: (r) => `${r.interest_rate}% / ${r.installment_interval}d` }, { label: 'Lock-in', render: (r) => `${r.locked_days} days` }, LIMITS, ACTIVE]}
    fields={[F.name, { name: 'interest_rate', label: 'Interest per interval (%)', type: 'number', required: true }, { name: 'installment_interval', label: 'Interest interval (days)', type: 'int', required: true },
      { name: 'locked_days', label: 'Lock-in period (days)', type: 'int', required: true }, F.min, F.max, F.status]} />
);

export const LoanPlans = () => (
  <CrudPage title="Loan plans" path="/admin/loan-plans" wide defaults={{ delay_value: 0, fixed_charge: 0, percent_charge: 0, form: [] }}
    columns={[{ label: 'Plan', key: 'name' }, LIMITS, { label: 'Repayment', render: (r) => `${r.total_installment} × ${r.installment_percent}% every ${r.installment_interval}d` }, { label: 'Total %', render: (r) => `${(r.total_installment * r.installment_percent).toFixed(2)}%` }, ACTIVE]}
    fields={[F.name, F.min, F.max, { name: 'installment_percent', label: 'Installment (% of loan)', type: 'number', required: true }, { name: 'installment_interval', label: 'Interval (days)', type: 'int', required: true },
      { name: 'total_installment', label: 'Total installments', type: 'int', required: true }, { name: 'delay_value', label: 'Grace period (days)', type: 'int' },
      { name: 'fixed_charge', label: 'Delay fixed charge', type: 'money' }, { name: 'percent_charge', label: 'Delay % of installment', type: 'number' }, F.status, F.instructions, { ...F.form, label: 'Application form' }]} />
);

// ------------------------------------------------------------------ product accounts
function ProductAccounts({ table, title, numberKey, statusKind, tabs, extra }) {
  return (
    <ReviewList title={title} base={`/admin/${table}`} path={`/admin/${table}`} tabs={tabs}
      columns={[
        { label: 'Number', render: (r) => <span className="mono">{r[numberKey]}</span> }, { label: 'User', render: userLink }, { label: 'Plan', key: 'plan_name' },
        { label: 'Amount', num: true, render: (r) => <Money value={table === 'dps' ? r.per_installment : r.amount} /> },
        table !== 'fdr' && { label: 'Progress', render: (r) => <div style={{ minWidth: 110 }}><Progress value={r.given_installment} max={r.total_installment} /><span className="small muted">{r.given_installment}/{r.total_installment}</span></div> },
        { label: 'Next due', render: (r) => date(r.next_installment_at, false) }, { label: 'Status', render: (r) => <Status kind={statusKind} value={r.status} /> },
      ].filter(Boolean)}
      detailItems={(r) => [['Number', r[numberKey]], ['User', <>{userLink(r)} · balance <Money value={r.user_balance} /></>], ['Plan', r.plan_name], ['Status', <Status kind={statusKind} value={r.status} />], ...extra(r), ['Opened', date(r.created_at)], ['Next due', date(r.next_installment_at)]]}
      actions={(r, done) => <>
        {table === 'loans' && <Decide pending={r.status === 0} approveLabel="Approve & disburse" approvePath={`/admin/loans/${r.id}/approve`} rejectPath={`/admin/loans/${r.id}/reject`} onDone={done} />}
        <h3>{table === 'fdr' ? 'Interest payouts' : 'Installments'}</h3>
        <Table rows={r.installments} empty="None yet" columns={[{ label: 'Scheduled', render: (i) => date(i.scheduled_at, false) }, { label: 'Paid', render: (i) => date(i.created_at) }, { label: 'Amount', num: true, render: (i) => <Money value={i.amount} /> }, { label: 'Delay charge', num: true, render: (i) => <Money value={i.delay_charge} /> }]} />
      </>} />
  );
}

export const DpsAccounts = () => <ProductAccounts table="dps" title="DPS" numberKey="dps_number" statusKind="dps" tabs={[['1', 'Running'], ['due', 'Overdue'], ['2', 'Matured'], ['3', 'Withdrawn'], ['', 'All']]}
  extra={(r) => [['Installment', <Money value={r.per_installment} />], ['Paid', `${r.given_installment} / ${r.total_installment} every ${r.installment_interval} days`], ['Interest', `${r.interest_rate}%`], ['Matured amount', <Money value={r.matured_amount} />], ['Delay charges', <Money value={r.delay_charge} />]]} />;
export const FdrAccounts = () => <ProductAccounts table="fdr" title="FDR" numberKey="fdr_number" statusKind="fdr" tabs={[['1', 'Running'], ['2', 'Closed'], ['', 'All']]}
  extra={(r) => [['Principal', <Money value={r.amount} />], ['Interest', `${r.interest_rate}% (${r.per_installment} per ${r.installment_interval} days)`], ['Total paid', <Money value={r.profit_total} />], ['Locked until', date(r.locked_until)]]} />;
export const LoanAccounts = () => <ProductAccounts table="loans" title="Loans" numberKey="loan_number" statusKind="loan" tabs={[['0', 'Pending'], ['1', 'Running'], ['due', 'Overdue'], ['2', 'Paid'], ['3', 'Rejected'], ['', 'All']]}
  extra={(r) => [['Loan amount', <Money value={r.amount} />], ['Installment', <Money value={r.per_installment} />], ['Paid', `${r.given_installment} / ${r.total_installment} every ${r.installment_interval} days`], ['Delay charges', <Money value={r.delay_charge} />], r.admin_feedback && ['Admin note', r.admin_feedback]]} />;

// ------------------------------------------------------------------ branches, staff, admins, roles
export const Branches = () => (
  <CrudPage title="Branches" path="/admin/branches"
    columns={[{ label: 'Branch', render: (r) => <><strong>{r.name}</strong> <span className="badge">{r.code}</span></> }, { label: 'Contact', render: (r) => <span className="small">{r.mobile}<br />{r.email}</span> }, { label: 'Address', key: 'address' }, { label: 'Routing / SWIFT', render: (r) => <span className="small mono">{r.routing_number} / {r.swift_code}</span> }, ACTIVE]}
    fields={[F.name, { name: 'code', label: 'Branch code', required: true }, { name: 'routing_number', label: 'Routing number' }, { name: 'swift_code', label: 'SWIFT code' }, { name: 'email', label: 'Email' }, { name: 'mobile', label: 'Phone' }, { name: 'address', label: 'Address', full: true }, { name: 'map_location', label: 'Map link', full: true }, F.status]} />
);

export function Staff() {
  const { data, reload } = useFetch('/admin/staff');
  const branches = useFetch('/admin/branches');
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  const toggleBranch = (id) => set('branch_ids', edit.designation === 1 ? (edit.branch_ids.includes(id) ? edit.branch_ids.filter((x) => x !== id) : [...edit.branch_ids, id]) : [id]);
  return (
    <div className="stack">
      <PageHeader title="Branch staff" subtitle="Account officers work in one branch; managers can oversee several." actions={<Button onClick={() => setEdit({ designation: 0, branch_ids: [], status: 1 })}>Add staff</Button>} />
      <Card flush>
        <Table rows={data} columns={[
          { label: 'Name', render: (r) => <><strong>{r.name}</strong><div className="muted small">{r.email}</div></> },
          { label: 'Role', render: (r) => (r.designation ? <span className="badge primary">Manager</span> : <span className="badge">Account officer</span>) },
          { label: 'Branches', render: (r) => r.branches.map((b) => b.name).join(', ') }, ACTIVE,
          { label: '', render: (r) => <div className="row"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, branch_ids: r.branches.map((b) => b.id), password: '' })}>Edit</Button>
            <Button size="sm" variant="ghost" onClick={async () => { const x = await run(() => post(`/admin/staff/${r.id}/login-as`), { success: '' }); if (x) { tokens.set('staff', x.token); window.open('/staff/dashboard', '_blank'); } }}>Login as</Button></div> },
        ]} />
      </Card>
      <Modal open={!!edit} title={edit?.id ? 'Edit staff' : 'New staff'} onClose={() => setEdit(null)}>
        {edit && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => (edit.id ? put(`/admin/staff/${edit.id}`, edit) : post('/admin/staff', edit))); if (r) { setEdit(null); reload(); } }}>
          <div className="form-grid">
            <Field label="Name" required><Input value={edit.name || ''} onChange={(e) => set('name', e.target.value)} required /></Field>
            <Field label="Email" required><Input type="email" value={edit.email || ''} onChange={(e) => set('email', e.target.value)} required /></Field>
            <Field label="Mobile"><Input value={edit.mobile || ''} onChange={(e) => set('mobile', e.target.value)} /></Field>
            <Field label="Designation"><Select value={String(edit.designation)} onChange={(e) => setEdit({ ...edit, designation: Number(e.target.value), branch_ids: edit.branch_ids.slice(0, Number(e.target.value) ? undefined : 1) })} options={[['0', 'Account officer'], ['1', 'Branch manager']]} /></Field>
            <Field label={edit.id ? 'New password (optional)' : 'Password'} required={!edit.id}><Input type="password" minLength={8} value={edit.password || ''} onChange={(e) => set('password', e.target.value)} required={!edit.id} /></Field>
            <Field label="Status"><Check checked={!!edit.status} onChange={(e) => set('status', e.target.checked)} label="Active" /></Field>
            <Field label="Address" full><Input value={edit.address || ''} onChange={(e) => set('address', e.target.value)} /></Field>
            <Field label="Branches" full><div className="row">{(branches.data || []).map((b) => <Check key={b.id} checked={edit.branch_ids.includes(b.id)} onChange={() => toggleBranch(b.id)} label={b.name} />)}</div></Field>
          </div>
          <Button type="submit" loading={busy}>Save</Button>
        </form>}
      </Modal>
    </div>
  );
}

export function Admins() {
  const { data, reload } = useFetch('/admin/admins');
  const roles = useFetch('/admin/roles');
  const { me } = useSession();
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  return (
    <div className="stack">
      <PageHeader title="Admins" subtitle="Admins without a role are super admins with full access." actions={<Button onClick={() => setEdit({ status: 1, role_id: '' })}>Add admin</Button>} />
      <Card flush>
        <Table rows={data} columns={[
          { label: 'Name', render: (r) => <><strong>{r.name}</strong><div className="muted small">@{r.username} · {r.email}</div></> },
          { label: 'Role', render: (r) => r.role_name || <span className="badge primary">Super admin</span> }, ACTIVE,
          { label: '', render: (r) => <div className="row"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, role_id: r.role_id || '', password: '' })}>Edit</Button>
            {r.id !== me.admin.id && <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Delete admin?') && await run(() => del(`/admin/admins/${r.id}`))) reload(); }}>Delete</Button>}</div> },
        ]} />
      </Card>
      <Modal open={!!edit} title={edit?.id ? 'Edit admin' : 'New admin'} onClose={() => setEdit(null)}>
        {edit && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => (edit.id ? put(`/admin/admins/${edit.id}`, edit) : post('/admin/admins', edit))); if (r) { setEdit(null); reload(); } }}>
          <div className="form-grid">
            <Field label="Name" required><Input value={edit.name || ''} onChange={(e) => set('name', e.target.value)} required /></Field>
            <Field label="Username" required><Input value={edit.username || ''} onChange={(e) => set('username', e.target.value)} required /></Field>
            <Field label="Email" required><Input type="email" value={edit.email || ''} onChange={(e) => set('email', e.target.value)} required /></Field>
            <Field label="Role"><Select value={String(edit.role_id)} onChange={(e) => set('role_id', e.target.value)} options={(roles.data || []).map((r) => [String(r.id), r.name])} placeholder="Super admin (all permissions)" /></Field>
            <Field label={edit.id ? 'New password (optional)' : 'Password'} required={!edit.id}><Input type="password" minLength={8} value={edit.password || ''} onChange={(e) => set('password', e.target.value)} required={!edit.id} /></Field>
            <Field label="Status"><Check checked={!!edit.status} onChange={(e) => set('status', e.target.checked)} label="Active" /></Field>
          </div>
          <Button type="submit" loading={busy}>Save</Button>
        </form>}
      </Modal>
    </div>
  );
}

export function Roles() {
  const { data, reload } = useFetch('/admin/roles');
  const perms = useFetch('/admin/permissions');
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  return (
    <div className="stack">
      <PageHeader title="Roles & permissions" actions={<Button onClick={() => setEdit({ name: '', permissions: [] })}>Add role</Button>} />
      <Card flush>
        <Table rows={data} columns={[
          { label: 'Role', render: (r) => <strong>{r.name}</strong> }, { label: 'Permissions', render: (r) => <div className="row" style={{ gap: 4 }}>{r.permissions.map((p) => <span key={p} className="badge">{p.replace(/_/g, ' ')}</span>)}</div> },
          { label: '', render: (r) => <div className="row"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...r })}>Edit</Button><Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Delete role? Admins with this role become super admins.') && await run(() => del(`/admin/roles/${r.id}`))) reload(); }}>Delete</Button></div> },
        ]} />
      </Card>
      <Modal open={!!edit} title={edit?.id ? 'Edit role' : 'New role'} onClose={() => setEdit(null)} wide>
        {edit && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => (edit.id ? put(`/admin/roles/${edit.id}`, edit) : post('/admin/roles', edit))); if (r) { setEdit(null); reload(); } }}>
          <Field label="Role name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required /></Field>
          <div className="grid g4">{(perms.data || []).map((p) => <Check key={p} label={p.replace(/_/g, ' ')} checked={edit.permissions.includes(p)} onChange={(e) => setEdit({ ...edit, permissions: e.target.checked ? [...edit.permissions, p] : edit.permissions.filter((x) => x !== p) })} />)}</div>
          <Button type="submit" loading={busy}>Save role</Button>
        </form>}
      </Modal>
    </div>
  );
}
