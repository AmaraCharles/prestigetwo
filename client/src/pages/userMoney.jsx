import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp, useFetch, useAction, useQuery } from '../app.jsx';
import { useSession } from '../layout.jsx';
import { api, post, del, formBody } from '../api.js';
import { DynamicFields, useOtp, OtpVia } from '../forms.jsx';
import {
  Button, Card, Stat, PageHeader, Money, Table, Pager, Field, Input, Select, Textarea, Alert, Status, DL, Detail,
  Modal, Tabs, Empty, date, ago, SearchBar, Progress, FileLink, useMoney,
} from '../ui.jsx';
import { KycNotice } from './user.jsx';
import { DpsPlanCard, FdrPlanCard, LoanPlanCard } from './public.jsx';

const charge = (amount, fixed, percent) => (Number(fixed) || 0) + (Number(amount) || 0) * (Number(percent) || 0) / 100;

// ================================================================== deposits
/** Some gateways (Skrill, Payeer, Perfect Money, Authorize.Net, Paytm) need a form POST/GET to their checkout. */
function postToGateway({ action, method, fields }) {
  const f = document.createElement('form');
  f.method = method || 'POST';
  f.action = action;
  for (const [k, v] of Object.entries(fields || {})) {
    const i = document.createElement('input');
    i.type = 'hidden'; i.name = k; i.value = v;
    f.appendChild(i);
  }
  document.body.appendChild(f);
  f.submit();
}

/** Poll a deposit until the provider confirms it (webhooks may take a while). */
function useDepositStatus(trx, verify, query = '') {
  const [state, setState] = useState({ status: null, message: 'Checking payment status…' });
  useEffect(() => {
    let stop = false;
    let tries = 0;
    // Providers append references (e.g. 2Checkout's refno) to the return URL; pass them on for verification.
    const body = Object.fromEntries(new URLSearchParams(query));
    const tick = async () => {
      try {
        const r = verify ? await post(`/user/deposit/${trx}/verify`, body) : await api(`/user/deposit/${trx}`);
        if (stop) return;
        setState({ status: r.status, message: r.message || (r.status === 1 ? 'Deposit successful' : 'Waiting for confirmation…') });
        if (r.status === 0 && ++tries < 60) setTimeout(tick, 5000);
      } catch (e) { if (!stop) setState({ status: -1, message: e.message }); }
    };
    tick();
    return () => { stop = true; };
  }, [trx, verify, query]);
  return state;
}
export function Deposit() {
  const { data: methods } = useFetch('/user/deposit/methods');
  const { settings } = useApp();
  const [sel, setSel] = useState(null);
  const [amount, setAmount] = useState('');
  const [run, busy] = useAction();
  const nav = useNavigate();
  const money = useMoney();
  const g = methods?.find((m) => m.id === sel);
  const fee = g ? charge(amount, g.fixed_charge, g.percent_charge) : 0;
  const submit = async (e) => {
    e.preventDefault();
    const r = await run(() => post('/user/deposit', { gateway_id: sel, amount }), { success: '' });
    if (!r) return;
    if (r.next === 'manual') nav(`/user/deposit/manual/${r.deposit.trx}`);
    else if (r.next === 'crypto') nav(`/user/deposit/crypto/${r.deposit.trx}`);
    else if (r.next === 'card') nav(`/user/deposit/card/${r.deposit.trx}`);
    else if (r.next === 'form') postToGateway(r.form);
    else window.location.href = r.redirect_url;
  };
  return (
    <div className="stack">
      <PageHeader title="Deposit" subtitle="Add money to your account" actions={<Link className="btn ghost" to="/user/deposit/history">History</Link>} />
      {!methods ? <p className="muted">Loading…</p> : !methods.length ? <Empty>No payment methods are available right now.</Empty> : (
        <div className="grid g2">
          <Card title="1. Choose a payment method">
            <div className="stack">
              {methods.map((m) => (
                <label key={m.id} className="card card-b row between" style={{ cursor: 'pointer', borderColor: sel === m.id ? 'var(--primary)' : undefined }}>
                  <span className="row"><input type="radio" name="gw" checked={sel === m.id} onChange={() => setSel(m.id)} /><strong>{m.name}</strong>{m.type === 'manual' && <span className="badge">Manual review</span>}</span>
                  <span className="muted small">{money(m.min_amount)} – {money(m.max_amount)}</span>
                </label>
              ))}
            </div>
          </Card>
          <Card title="2. Enter amount">
            {!g ? <p className="muted">Select a payment method first.</p> : (
              <form className="stack" onSubmit={submit}>
                <Field label="Amount" required hint={`Limit ${money(g.min_amount)} – ${money(g.max_amount)}`}>
                  <Input type="number" step="0.01" min={g.min_amount} max={g.max_amount} value={amount} onChange={(e) => setAmount(e.target.value)} required />
                </Field>
                <DL items={[
                  ['Charge', `${money(fee)} (${money(g.fixed_charge)} + ${g.percent_charge}%)`],
                  ['Payable', money((Number(amount) || 0) + fee)],
                  g.currency !== settings.currency && [`In ${g.currency}`, money(((Number(amount) || 0) + fee) * g.rate, g.currency)],
                  ['You will receive', money(Number(amount) || 0)],
                ]} />
                {g.instructions && <Alert>{g.instructions}</Alert>}
                <Button type="submit" loading={busy}>Continue</Button>
              </form>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

export function DepositManual() {
  const { trx } = useParams();
  const { data } = useFetch(`/user/deposit/${trx}`);
  const [run, busy] = useAction();
  const nav = useNavigate();
  if (!data) return <p className="muted">Loading…</p>;
  if (data.status !== 0) return <Alert>This deposit has already been submitted. <Link to="/user/deposit/history">View history</Link></Alert>;
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <PageHeader title={`Pay with ${data.gateway_name}`} />
      <Card>
        <DL items={[['Amount', <Money value={data.amount} />], ['Charge', <Money value={data.charge} />], ['Payable', <strong><Money value={data.final_amount} currency={data.method_currency} /></strong>], ['Reference', <span className="mono">{data.trx}</span>]]} />
      </Card>
      {data.instructions && <Alert>{data.instructions}</Alert>}
      <Card title="Payment details">
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => post(`/user/deposit/${trx}/manual`, formBody(e.target, true)))) nav('/user/deposit/history'); }}>
          <div className="form-grid"><DynamicFields form={data.form} /></div>
          <Button type="submit" loading={busy}>Submit deposit</Button>
        </form>
      </Card>
    </div>
  );
}

/** Sandbox gateway "checkout" page. */
export function DemoPay() {
  const { trx } = useParams();
  const { data } = useFetch(`/user/deposit/${trx}`);
  const [run, busy] = useAction();
  const nav = useNavigate();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div style={{ maxWidth: 460 }} className="stack">
      <PageHeader title="Demo checkout" />
      <Alert tone="warn">Sandbox gateway — no real card is charged.</Alert>
      <Card>
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => post(`/user/deposit/${trx}/verify`, {}))) nav('/user/deposit/history'); }}>
          <DL items={[['Pay', <strong><Money value={data.final_amount} currency={data.method_currency} /></strong>], ['Reference', data.trx]]} />
          <Field label="Card number"><Input defaultValue="4242 4242 4242 4242" /></Field>
          <div className="form-grid"><Field label="Expiry"><Input defaultValue="12/30" /></Field><Field label="CVC"><Input defaultValue="123" /></Field></div>
          <Button type="submit" loading={busy}>Pay now</Button>
        </form>
      </Card>
    </div>
  );
}

/** Return URL for hosted gateways: verifies the payment server-side. */
export function DepositCallback() {
  const [params] = useSearchParams();
  const { reload } = useSession();
  const s = useDepositStatus(params.get('trx'), true, params.toString());
  useEffect(() => { if (s.status === 1) reload(); }, [s.status, reload]);
  return (
    <div className="stack" style={{ maxWidth: 520 }}>
      <PageHeader title="Payment status" />
      <Alert tone={s.status === 1 ? 'ok' : s.status === -1 ? 'danger' : 'info'}>{s.message}</Alert>
      {s.status === 0 && <p className="muted small">This page updates automatically. You can also leave it — your balance is credited as soon as the provider confirms.</p>}
      <Link to="/user/deposit/history">Go to deposit history</Link>
    </div>
  );
}

/** Card payment through NMI Collect.js: the card form is NMI's lightbox; we only receive a token. */
export function CardPay() {
  const { trx } = useParams();
  const { data, error } = useFetch(`/user/deposit/${trx}/card`);
  const { reload } = useSession();
  const { toast } = useApp();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!data?.script || data.deposit.status !== 0) return undefined;
    const s = document.createElement('script');
    s.src = data.script;
    s.setAttribute('data-tokenization-key', data.tokenization_key);
    s.onload = () => {
      window.CollectJS.configure({
        variant: 'lightbox',
        callback: async (resp) => {
          setBusy(true);
          try {
            const r = await post(`/user/deposit/${trx}/card`, { payment_token: resp.token });
            toast(r.message, 'success');
            setDone(true);
            reload();
          } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
        },
      });
      setReady(true);
    };
    s.onerror = () => toast('Could not load the secure card form', 'error');
    document.body.appendChild(s);
    return () => { s.remove(); };
  }, [data, trx, toast, reload]);
  if (error) return <Alert tone="danger">{error.message}</Alert>;
  if (!data) return <p className="muted">Loading…</p>;
  const paid = done || data.deposit.status === 1;
  return (
    <div className="stack" style={{ maxWidth: 520 }}>
      <PageHeader title={`Pay with ${data.deposit.gateway_name}`} />
      {paid ? <Alert tone="ok">Payment approved. Your balance has been credited.</Alert> : (
        <Card>
          <div className="stack">
            <DL items={[['Amount', <strong><Money value={data.deposit.final_amount} currency={data.deposit.method_currency} /></strong>], ['Reference', <span className="mono">{data.deposit.trx}</span>]]} />
            <p className="muted small">Your card details are entered in a secure window provided by our card processor and never reach our servers.</p>
            <Button disabled={!ready} loading={busy} onClick={() => window.CollectJS.startPaymentRequest()}>Enter card &amp; pay</Button>
          </div>
        </Card>
      )}
      <Link to="/user/deposit/history">Go to deposit history</Link>
    </div>
  );
}

/** Pay-to-address page for on-chain crypto gateways. */
export function CryptoPay() {
  const { trx } = useParams();
  const { data } = useFetch(`/user/deposit/${trx}`);
  const s = useDepositStatus(trx, false);
  const { toast } = useApp();
  if (!data) return <p className="muted">Loading…</p>;
  const field = (n) => (data.detail || []).find((x) => x.name === n)?.value;
  const copy = (v) => { navigator.clipboard?.writeText(v); toast('Copied', 'success'); };
  const addr = field('crypto_address');
  const amount = field('crypto_amount');
  return (
    <div className="stack" style={{ maxWidth: 620 }}>
      <PageHeader title={`Pay with ${data.gateway_name}`} />
      {s.status === 1 ? <Alert tone="ok">Payment received — your balance has been credited.</Alert>
        : <Alert>Send <strong>exactly</strong> the amount below to this address. The deposit completes automatically after network confirmation.</Alert>}
      <Card>
        <DL items={[
          ['Amount', <span className="row"><strong className="mono">{amount}</strong> BTC <button className="link-btn small" onClick={() => copy(amount)}>Copy</button></span>],
          ['Address', <span className="row" style={{ wordBreak: 'break-all' }}><span className="mono">{addr}</span><button className="link-btn small" onClick={() => copy(addr)}>Copy</button></span>],
          ['Value', <Money value={data.final_amount} currency={data.method_currency} />],
          ['Reference', <span className="mono">{data.trx}</span>],
          ['Status', <Status kind="deposit" value={s.status === 1 ? 1 : data.status} />],
        ]} />
        <div style={{ marginTop: 12 }}><a className="btn" href={field('crypto_uri')}>Open in wallet</a></div>
      </Card>
    </div>
  );
}

export function DepositHistory() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/deposits?${qs}`);
  const [view, setView] = useState(null);
  return (
    <div className="stack">
      <PageHeader title="Deposit history" actions={<Link className="btn" to="/user/deposit">New deposit</Link>} />
      <Card><SearchBar q={q} set={set} placeholder="Search TRX" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={setView} columns={[
          { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
          { label: 'Method', render: (r) => r.gateway_name || 'Branch' }, { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> },
          { label: 'Charge', num: true, render: (r) => <Money value={r.charge} /> }, { label: 'Status', render: (r) => <Status kind="deposit" value={r.status} /> },
          { label: '', render: (r) => r.status === 0 && (r.gateway_name ? <Link to={`/user/deposit/manual/${r.trx}`} onClick={(e) => e.stopPropagation()}>Complete</Link> : null) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!view} title="Deposit details" onClose={() => setView(null)}>
        {view && <div className="stack">
          <DL items={[['TRX', view.trx], ['Method', view.gateway_name || 'Branch'], ['Amount', <Money value={view.amount} />], ['Charge', <Money value={view.charge} />], ['Paid', <Money value={view.final_amount} currency={view.method_currency} />], ['Status', <Status kind="deposit" value={view.status} />], view.admin_feedback && ['Admin note', view.admin_feedback]]} />
          <Detail detail={view.detail} />
        </div>}
      </Modal>
    </div>
  );
}

// ================================================================== withdraw
export function Withdraw() {
  const { data: methods } = useFetch('/user/withdraw/methods');
  const { me, reload } = useSession();
  const otp = useOtp();
  const nav = useNavigate();
  const money = useMoney();
  const [sel, setSel] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const m = methods?.find((x) => String(x.id) === String(sel));
  const fee = m ? charge(amount, m.fixed_charge, m.percent_charge) : 0;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = await otp(api('/user/withdraw', { method: 'POST', body: formBody(e.target, true) }));
    setBusy(false);
    if (r) { reload(); nav('/user/withdraw/history'); }
  };
  return (
    <div className="stack">
      <PageHeader title="Withdraw" subtitle={<>Available: <Money value={me.user.balance} /></>} actions={<Link className="btn ghost" to="/user/withdraw/history">History</Link>} />
      <KycNotice />
      <Card>
        <form className="stack" onSubmit={submit}>
          <div className="form-grid">
            <Field label="Method" required><Select name="method_id" value={sel} onChange={(e) => setSel(e.target.value)} required options={(methods || []).map((x) => [x.id, x.name])} placeholder="Select…" /></Field>
            <Field label="Amount" required hint={m && `Limit ${money(m.min_amount)} – ${money(m.max_amount)}`}><Input name="amount" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
            {m && <div className="full"><DL items={[['Charge', money(fee)], ['You receive', money(((Number(amount) || 0) - fee) * m.rate, m.currency)]]} /></div>}
            {m?.instructions && <div className="full"><Alert>{m.instructions}</Alert></div>}
            {m && <DynamicFields form={m.form} />}
            <OtpVia methods={me.otp_methods} />
          </div>
          <Button type="submit" loading={busy} disabled={!m}>Request withdrawal</Button>
        </form>
      </Card>
    </div>
  );
}

export function WithdrawHistory() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/withdrawals?${qs}`);
  const [view, setView] = useState(null);
  return (
    <div className="stack">
      <PageHeader title="Withdraw history" actions={<Link className="btn" to="/user/withdraw">New withdrawal</Link>} />
      <Card><SearchBar q={q} set={set} placeholder="Search TRX" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={setView} columns={[
          { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
          { label: 'Method', render: (r) => r.method_name || 'Branch' }, { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> },
          { label: 'Receivable', num: true, render: (r) => <Money value={r.final_amount} currency={r.currency} /> }, { label: 'Status', render: (r) => <Status kind="withdraw" value={r.status} /> },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!view} title="Withdrawal details" onClose={() => setView(null)}>
        {view && <div className="stack"><DL items={[['TRX', view.trx], ['Amount', <Money value={view.amount} />], ['Charge', <Money value={view.charge} />], ['Receivable', <Money value={view.final_amount} currency={view.currency} />], ['Status', <Status kind="withdraw" value={view.status} />], view.admin_feedback && ['Admin note', view.admin_feedback]]} /><Detail detail={view.detail} /></div>}
      </Modal>
    </div>
  );
}

// ================================================================== beneficiaries & transfers
export function Beneficiaries() {
  const { settings } = useApp();
  const [tab, setTab] = useState(settings.modules.own_transfer ? 'own' : 'other');
  const { data, reload } = useFetch(`/user/beneficiaries?type=${tab}`);
  const banks = useFetch(tab === 'other' ? '/user/other-banks' : null);
  const [adding, setAdding] = useState(false);
  const [bankId, setBankId] = useState('');
  const [lookup, setLookup] = useState(null);
  const [run, busy] = useAction();
  const bank = banks.data?.find((b) => String(b.id) === String(bankId));
  const check = async (acc) => {
    setLookup(null);
    if (acc.length < 6) return;
    try { setLookup(await api(`/user/beneficiaries/lookup/${acc}`)); } catch (e) { setLookup({ error: e.message }); }
  };
  const save = async (e) => {
    e.preventDefault();
    const r = tab === 'own' ? await run(() => post('/user/beneficiaries/own', formBody(e.target)))
      : await run(() => post('/user/beneficiaries/other', formBody(e.target, true)));
    if (r) { setAdding(false); reload(); }
  };
  return (
    <div className="stack">
      <PageHeader title="Beneficiaries" actions={<Button onClick={() => setAdding(true)}>Add beneficiary</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[settings.modules.own_transfer && ['own', `Within ${settings.site_name}`], settings.modules.other_transfer && ['other', 'Other banks']].filter(Boolean)} />
      <Card flush>
        <Table rows={data} empty="No beneficiaries yet" columns={[
          { label: 'Nickname', key: 'short_name' }, { label: 'Account name', key: 'account_name' }, { label: 'Account number', render: (r) => <span className="mono">{r.account_number}</span> },
          tab === 'other' && { label: 'Bank', key: 'bank_name' },
          { label: '', render: (r) => <div className="row">
            <Link className="btn sm" to={`/user/transfer/${tab}?beneficiary=${r.id}`}>Send</Link>
            <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Remove this beneficiary?') && await run(() => del(`/user/beneficiaries/${r.id}`))) reload(); }}>Remove</Button>
          </div> },
        ].filter(Boolean)} />
      </Card>
      <Modal open={adding} title="Add beneficiary" onClose={() => setAdding(false)}>
        <form className="stack" onSubmit={save}>
          {tab === 'own' ? <>
            <Field label="Account number" required><Input name="account_number" required onChange={(e) => check(e.target.value.trim())} /></Field>
            {lookup && (lookup.error ? <Alert tone="danger">{lookup.error}</Alert> : <Alert tone="ok">Account holder: <strong>{lookup.account_name}</strong></Alert>)}
            <Field label="Nickname" required><Input name="short_name" required /></Field>
          </> : <>
            <Field label="Bank" required><Select name="bank_id" required value={bankId} onChange={(e) => setBankId(e.target.value)} options={(banks.data || []).map((b) => [b.id, b.name])} placeholder="Select bank" /></Field>
            <div className="form-grid">
              <Field label="Account number" required><Input name="account_number" required /></Field>
              <Field label="Account name" required><Input name="account_name" required /></Field>
              <Field label="Nickname" required full><Input name="short_name" required /></Field>
              {bank && <DynamicFields form={bank.form} />}
            </div>
          </>}
          <Button type="submit" loading={busy}>Save beneficiary</Button>
        </form>
      </Modal>
    </div>
  );
}

function TransferForm({ type }) {
  const { me, reload } = useSession();
  const { settings } = useApp();
  const [params] = useSearchParams();
  const otp = useOtp();
  const nav = useNavigate();
  const money = useMoney();
  const bens = useFetch(`/user/beneficiaries?type=${type}`);
  const cfg = useFetch('/user/transfer/settings');
  const [ben, setBen] = useState(params.get('beneficiary') || '');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const b = bens.data?.find((x) => String(x.id) === String(ben));
  const banks = useFetch(type === 'other' ? '/user/other-banks' : null);
  const bank = type === 'other' && b ? banks.data?.find((x) => x.id === b.bank_id) : null;
  const lim = type === 'own' ? cfg.data && { min: cfg.data.own.min, max: cfg.data.own.max, fixed: cfg.data.own.fixed, percent: cfg.data.own.percent, daily: cfg.data.own.daily_limit }
    : bank && { min: bank.min_amount, max: bank.max_amount, fixed: bank.fixed_charge, percent: bank.percent_charge, daily: bank.daily_limit };
  const fee = lim ? charge(amount, lim.fixed, lim.percent) : 0;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = await otp(post(`/user/transfer/${type}`, formBody(e.target)));
    setBusy(false);
    if (r) { reload(); nav('/user/transfer/history'); }
  };
  return (
    <div className="stack">
      <PageHeader title={type === 'own' ? `Transfer within ${settings.site_name}` : 'Transfer to other bank'} subtitle={<>Available: <Money value={me.user.balance} /></>} actions={<Link className="btn ghost" to="/user/beneficiaries">Manage beneficiaries</Link>} />
      <KycNotice />
      {bens.data && !bens.data.length ? <Alert>Add a beneficiary first. <Link to="/user/beneficiaries">Add beneficiary →</Link></Alert> : (
        <Card>
          <form className="stack" onSubmit={submit}>
            <div className="form-grid">
              <Field label="Beneficiary" required><Select name="beneficiary_id" value={ben} onChange={(e) => setBen(e.target.value)} required placeholder="Select…" options={(bens.data || []).map((x) => [x.id, `${x.short_name} — ${x.account_number}${x.bank_name ? ` (${x.bank_name})` : ''}`])} /></Field>
              <Field label="Amount" required hint={lim && `Limit ${money(lim.min)} – ${money(lim.max)}${lim.daily ? ` · daily ${money(lim.daily)}` : ''}`}><Input name="amount" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
              {type === 'own' && <Field label="Note (optional)" full><Input name="note" maxLength={120} /></Field>}
              {lim && <div className="full"><DL items={[['Charge', money(fee)], ['Total deducted', money((Number(amount) || 0) + fee)], bank?.processing_time && ['Processing time', bank.processing_time]]} /></div>}
              <OtpVia methods={me.otp_methods} />
            </div>
            <Button type="submit" loading={busy}>Send money</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
export const OwnTransfer = () => <TransferForm type="own" />;
export const OtherTransfer = () => <TransferForm type="other" />;

export function WireTransfer() {
  const { me, reload } = useSession();
  const cfg = useFetch('/user/transfer/settings');
  const otp = useOtp();
  const nav = useNavigate();
  const money = useMoney();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const w = cfg.data?.wire;
  return (
    <div className="stack">
      <PageHeader title="Wire transfer" subtitle={<>Available: <Money value={me.user.balance} /></>} />
      <KycNotice />
      {w && <Alert>{w.instructions} Limits: {money(w.min)} – {money(w.max)} per transfer, {money(w.daily_limit)} daily, {money(w.monthly_limit)} monthly.</Alert>}
      {w && (
        <Card>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await otp(api('/user/transfer/wire', { method: 'POST', body: formBody(e.target, true) })); setBusy(false); if (r) { reload(); nav('/user/transfer/history'); } }}>
            <div className="form-grid">
              <Field label="Amount" required><Input name="amount" type="number" step="0.01" min={w.min} max={w.max} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
              <div><DL items={[['Charge', money(charge(amount, w.fixed, w.percent))], ['Total deducted', money((Number(amount) || 0) + charge(amount, w.fixed, w.percent))]]} /></div>
              <DynamicFields form={w.form} />
              <OtpVia methods={me.otp_methods} />
            </div>
            <Button type="submit" loading={busy}>Submit wire transfer</Button>
          </form>
        </Card>
      )}
    </div>
  );
}

export function TransferHistory() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/transfers?${qs}`);
  const [view, setView] = useState(null);
  return (
    <div className="stack">
      <PageHeader title="Transfer history" />
      <Tabs value={q.type || ''} onChange={(type) => set({ type })} tabs={[['', 'All'], ['own', 'Within bank'], ['other', 'Other bank'], ['wire', 'Wire']]} />
      <Card flush>
        <Table rows={data?.data} onRow={setView} columns={[
          { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
          { label: 'To', render: (r) => (r.type === 'wire' ? (r.detail?.find((d) => d.name === 'beneficiary_name')?.value || 'Wire') : <>{r.short_name} <span className="muted small">{r.account_number}{r.bank_name ? ` · ${r.bank_name}` : ''}</span></>) },
          { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Charge', num: true, render: (r) => <Money value={r.charge} /> },
          { label: 'Status', render: (r) => <Status kind="transfer" value={r.status} /> },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!view} title="Transfer details" onClose={() => setView(null)}>
        {view && <div className="stack"><DL items={[['TRX', view.trx], ['Type', view.type], ['Amount', <Money value={view.amount} />], ['Charge', <Money value={view.charge} />], ['Status', <Status kind="transfer" value={view.status} />], view.reject_reason && ['Reason', view.reject_reason]]} /><Detail detail={view.detail} /></div>}
      </Modal>
    </div>
  );
}

// ================================================================== DPS / FDR / Loans
function ProductTabs({ tab, setTab, label }) {
  return <Tabs value={tab} onChange={setTab} tabs={[['mine', `My ${label}`], ['plans', 'Open new']]} />;
}

export function DpsPage() {
  const [tab, setTab] = useState('mine');
  const [q, set, qs] = useQuery();
  const list = useFetch(`/user/dps?${qs}`);
  const plans = useFetch(tab === 'plans' ? '/user/dps/plans' : null);
  const { me, reload } = useSession();
  const otp = useOtp();
  const [choice, setChoice] = useState(null);
  const open = async (e) => {
    e.preventDefault();
    const r = await otp(post('/user/dps', { plan_id: choice.id, ...formBody(e.target) }));
    if (r) { setChoice(null); setTab('mine'); list.reload(); reload(); }
  };
  return (
    <div className="stack">
      <PageHeader title="Deposit Pension Scheme (DPS)" subtitle="Save a fixed amount regularly and earn interest at maturity." />
      <KycNotice />
      <ProductTabs tab={tab} setTab={setTab} label="DPS" />
      {tab === 'mine' ? (
        <Card flush>
          <Table rows={list.data?.data} empty="You have no DPS yet" columns={[
            { label: 'DPS no.', render: (r) => <Link className="mono" to={`/user/dps/${r.id}`}>{r.dps_number}</Link> }, { label: 'Plan', key: 'plan_name' },
            { label: 'Installment', num: true, render: (r) => <Money value={r.per_installment} /> },
            { label: 'Progress', render: (r) => <div style={{ minWidth: 120 }}><Progress value={r.given_installment} max={r.total_installment} /><span className="small muted">{r.given_installment}/{r.total_installment}</span></div> },
            { label: 'Next due', render: (r) => (r.next_installment_at ? date(r.next_installment_at, false) : '—') },
            { label: 'At maturity', num: true, render: (r) => <Money value={r.matured_amount} /> }, { label: 'Status', render: (r) => <Status kind="dps" value={r.status} /> },
          ]} />
          <Pager meta={list.data} onPage={(page) => set({ page })} />
        </Card>
      ) : (
        <div className="grid g3">{(plans.data || []).map((p) => <DpsPlanCard key={p.id} p={p} action={<Button onClick={() => setChoice(p)}>Open this DPS</Button>} />)}</div>
      )}
      <Modal open={!!choice} title={`Open ${choice?.name}`} onClose={() => setChoice(null)}>
        {choice && <form className="stack" onSubmit={open}>
          <Alert>The first installment of <strong><Money value={choice.per_installment} /></strong> is charged now. Next installments are charged automatically every {choice.installment_interval} days. Late payments beyond {choice.delay_value} days incur a delay charge.</Alert>
          <OtpVia methods={me.otp_methods} />
          <Button type="submit">Confirm</Button>
        </form>}
      </Modal>
    </div>
  );
}

function InstallmentTable({ rows, label = 'Installment' }) {
  return <Table rows={rows} empty="None yet" columns={[{ label: 'Scheduled', render: (r) => date(r.scheduled_at, false) }, { label: 'Paid on', render: (r) => date(r.created_at) }, { label, num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Delay charge', num: true, render: (r) => <Money value={r.delay_charge} /> }]} />;
}

export function DpsDetail() {
  const { id } = useParams();
  const { data, reload } = useFetch(`/user/dps/${id}`);
  const { reload: reloadMe } = useSession();
  const otp = useOtp();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title={`DPS ${data.dps_number}`} subtitle={data.plan_name} actions={data.status === 2 && <Button onClick={async () => { if (await otp(post(`/user/dps/${id}/withdraw`, {}))) { reload(); reloadMe(); } }}>Withdraw matured amount</Button>} />
      {data.status === 2 && <Alert tone="ok">This DPS has matured. Withdraw <strong><Money value={data.matured_amount} /></strong> to your balance.</Alert>}
      <div className="grid g4">
        <Stat label="Installment" value={<Money value={data.per_installment} />} hint={`every ${data.installment_interval} days`} />
        <Stat label="Paid" value={`${data.given_installment} / ${data.total_installment}`} />
        <Stat label="Deposited" value={<Money value={data.per_installment * data.given_installment} />} />
        <Stat label="At maturity" value={<Money value={data.matured_amount} />} hint={`${data.interest_rate}% interest`} />
      </div>
      <Card title="Details"><DL items={[['Status', <Status kind="dps" value={data.status} />], ['Opened', date(data.created_at)], ['Next installment', date(data.next_installment_at)], ['Grace period', `${data.delay_value} days`], ['Delay charges paid', <Money value={data.delay_charge} />], data.withdrawn_at && ['Withdrawn', date(data.withdrawn_at)]]} /></Card>
      <Card title="Installments" flush><InstallmentTable rows={data.installments} /></Card>
    </div>
  );
}

export function FdrPage() {
  const [tab, setTab] = useState('mine');
  const [q, set, qs] = useQuery();
  const list = useFetch(`/user/fdr?${qs}`);
  const plans = useFetch(tab === 'plans' ? '/user/fdr/plans' : null);
  const { me, reload } = useSession();
  const otp = useOtp();
  const money = useMoney();
  const [choice, setChoice] = useState(null);
  const [amount, setAmount] = useState('');
  return (
    <div className="stack">
      <PageHeader title="Fixed Deposit Receipt (FDR)" subtitle="Lock funds for a fixed term and receive regular interest." />
      <KycNotice />
      <ProductTabs tab={tab} setTab={setTab} label="FDR" />
      {tab === 'mine' ? (
        <Card flush>
          <Table rows={list.data?.data} empty="You have no FDR yet" columns={[
            { label: 'FDR no.', render: (r) => <Link className="mono" to={`/user/fdr/${r.id}`}>{r.fdr_number}</Link> }, { label: 'Plan', key: 'plan_name' },
            { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Interest / period', num: true, render: (r) => <Money value={r.per_installment} /> },
            { label: 'Earned', num: true, render: (r) => <Money value={r.profit_total} /> }, { label: 'Locked until', render: (r) => date(r.locked_until, false) },
            { label: 'Status', render: (r) => <Status kind="fdr" value={r.status} /> },
          ]} />
          <Pager meta={list.data} onPage={(page) => set({ page })} />
        </Card>
      ) : (
        <div className="grid g3">{(plans.data || []).map((p) => <FdrPlanCard key={p.id} p={p} action={<Button onClick={() => { setChoice(p); setAmount(''); }}>Open FDR</Button>} />)}</div>
      )}
      <Modal open={!!choice} title={`Open ${choice?.name}`} onClose={() => setChoice(null)}>
        {choice && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await otp(post('/user/fdr', { plan_id: choice.id, ...formBody(e.target) })); if (r) { setChoice(null); setTab('mine'); list.reload(); reload(); } }}>
          <Field label="Amount" required hint={`${money(choice.min_amount)} – ${money(choice.max_amount)}`}><Input name="amount" type="number" step="0.01" min={choice.min_amount} max={choice.max_amount} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
          <DL items={[['Interest every ' + choice.installment_interval + ' days', money((Number(amount) || 0) * choice.interest_rate / 100)], ['Lock-in', `${choice.locked_days} days`]]} />
          <OtpVia methods={me.otp_methods} />
          <Button type="submit">Confirm</Button>
        </form>}
      </Modal>
    </div>
  );
}

export function FdrDetail() {
  const { id } = useParams();
  const { data, reload } = useFetch(`/user/fdr/${id}`);
  const { reload: reloadMe } = useSession();
  const otp = useOtp();
  if (!data) return <p className="muted">Loading…</p>;
  const unlocked = new Date(data.locked_until.replace(' ', 'T') + 'Z') <= new Date();
  return (
    <div className="stack">
      <PageHeader title={`FDR ${data.fdr_number}`} subtitle={data.plan_name} actions={data.status === 1 && <Button disabled={!unlocked} title={unlocked ? '' : 'Locked'} onClick={async () => { if (window.confirm('Close this FDR and return the principal to your balance?') && await otp(post(`/user/fdr/${id}/close`, {}))) { reload(); reloadMe(); } }}>Close FDR</Button>} />
      <div className="grid g4">
        <Stat label="Principal" value={<Money value={data.amount} />} />
        <Stat label="Interest / period" value={<Money value={data.per_installment} />} hint={`${data.interest_rate}% every ${data.installment_interval} days`} />
        <Stat label="Total earned" value={<Money value={data.profit_total} />} />
        <Stat label="Locked until" value={date(data.locked_until, false)} hint={unlocked ? 'Unlocked' : ago(data.locked_until)} />
      </div>
      <Card title="Details"><DL items={[['Status', <Status kind="fdr" value={data.status} />], ['Opened', date(data.created_at)], ['Next interest', date(data.next_installment_at)], data.closed_at && ['Closed', date(data.closed_at)]]} /></Card>
      <Card title="Interest payouts" flush><InstallmentTable rows={data.installments} label="Interest" /></Card>
    </div>
  );
}

export function LoansPage() {
  const [tab, setTab] = useState('mine');
  const [q, set, qs] = useQuery();
  const list = useFetch(`/user/loans?${qs}`);
  const plans = useFetch(tab === 'plans' ? '/user/loan/plans' : null);
  const { me } = useSession();
  const otp = useOtp();
  const money = useMoney();
  const [choice, setChoice] = useState(null);
  const [amount, setAmount] = useState('');
  return (
    <div className="stack">
      <PageHeader title="Loans" subtitle="Apply online and repay automatically in installments." />
      <KycNotice />
      <ProductTabs tab={tab} setTab={setTab} label="loans" />
      {tab === 'mine' ? (
        <Card flush>
          <Table rows={list.data?.data} empty="You have no loans" columns={[
            { label: 'Loan no.', render: (r) => <Link className="mono" to={`/user/loans/${r.id}`}>{r.loan_number}</Link> }, { label: 'Plan', key: 'plan_name' },
            { label: 'Amount', num: true, render: (r) => <Money value={r.amount} /> }, { label: 'Installment', num: true, render: (r) => <Money value={r.per_installment} /> },
            { label: 'Progress', render: (r) => <div style={{ minWidth: 120 }}><Progress value={r.given_installment} max={r.total_installment} /><span className="small muted">{r.given_installment}/{r.total_installment}</span></div> },
            { label: 'Next due', render: (r) => (r.next_installment_at ? date(r.next_installment_at, false) : '—') },
            { label: 'Status', render: (r) => <Status kind="loan" value={r.status} /> },
          ]} />
          <Pager meta={list.data} onPage={(page) => set({ page })} />
        </Card>
      ) : (
        <div className="grid g3">{(plans.data || []).map((p) => <LoanPlanCard key={p.id} p={p} action={<Button onClick={() => { setChoice(p); setAmount(''); }}>Apply</Button>} />)}</div>
      )}
      <Modal open={!!choice} title={`Apply for ${choice?.name}`} onClose={() => setChoice(null)} wide>
        {choice && <form className="stack" onSubmit={async (e) => { e.preventDefault(); const fd = formBody(e.target, true); fd.append('plan_id', choice.id); const r = await otp(api('/user/loan', { method: 'POST', body: fd })); if (r) { setChoice(null); setTab('mine'); list.reload(); } }}>
          <div className="form-grid">
            <Field label="Loan amount" required hint={`${money(choice.min_amount)} – ${money(choice.max_amount)}`}><Input name="amount" type="number" step="0.01" min={choice.min_amount} max={choice.max_amount} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
            <div><DL items={[['Per installment', money((Number(amount) || 0) * choice.installment_percent / 100)], ['Installments', `${choice.total_installment} × every ${choice.installment_interval} days`], ['Total repayable', money((Number(amount) || 0) * choice.installment_percent * choice.total_installment / 100)]]} /></div>
            <DynamicFields form={choice.form} />
            <OtpVia methods={me.otp_methods} />
          </div>
          <Button type="submit">Submit application</Button>
        </form>}
      </Modal>
    </div>
  );
}

export function LoanDetail() {
  const { id } = useParams();
  const { data } = useFetch(`/user/loans/${id}`);
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title={`Loan ${data.loan_number}`} subtitle={data.plan_name} />
      {data.status === 0 && <Alert tone="warn">Your application is under review.</Alert>}
      {data.status === 3 && <Alert tone="danger">Rejected: {data.admin_feedback}</Alert>}
      <div className="grid g4">
        <Stat label="Loan amount" value={<Money value={data.amount} />} />
        <Stat label="Installment" value={<Money value={data.per_installment} />} hint={`every ${data.installment_interval} days`} />
        <Stat label="Paid" value={`${data.given_installment} / ${data.total_installment}`} />
        <Stat label="Remaining" value={<Money value={data.per_installment * (data.total_installment - data.given_installment)} />} />
      </div>
      <Card title="Details"><DL items={[['Status', <Status kind="loan" value={data.status} />], ['Applied', date(data.created_at)], ['Approved', date(data.approved_at)], ['Next installment', date(data.next_installment_at)], ['Delay charges paid', <Money value={data.delay_charge} />]]} /></Card>
      <Card title="Application details"><Detail detail={data.detail} /></Card>
      <Card title="Installments" flush><InstallmentTable rows={data.installments} /></Card>
    </div>
  );
}

// ================================================================== support
export function Tickets() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/user/tickets?${qs}`);
  const nav = useNavigate();
  return (
    <div className="stack">
      <PageHeader title="Support tickets" actions={<Link className="btn" to="/user/tickets/new">New ticket</Link>} />
      <Card flush>
        <Table rows={data?.data} onRow={(r) => nav(`/user/tickets/${r.ticket}`)} empty="No tickets yet" columns={[
          { label: 'Ticket', render: (r) => <span className="mono">#{r.ticket}</span> }, { label: 'Subject', key: 'subject' },
          { label: 'Priority', render: (r) => <Status kind="priority" value={r.priority} /> }, { label: 'Status', render: (r) => <Status kind="ticket" value={r.status} /> },
          { label: 'Last reply', render: (r) => ago(r.last_reply) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}

export function NewTicket() {
  const [run, busy] = useAction();
  const nav = useNavigate();
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <PageHeader title="New support ticket" />
      <Card>
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post('/user/tickets', formBody(e.target, true))); if (r) nav(`/user/tickets/${r.ticket}`); }}>
          <div className="form-grid">
            <Field label="Subject" required><Input name="subject" required maxLength={200} /></Field>
            <Field label="Priority"><Select name="priority" defaultValue="2" options={[['1', 'Low'], ['2', 'Medium'], ['3', 'High']]} /></Field>
            <Field label="Message" required full><Textarea name="message" required rows={6} /></Field>
            <Field label="Attachments" full hint="Up to 5 files: jpg, png, pdf, doc, docx (5MB each)"><Input type="file" name="attachments" multiple accept=".jpg,.jpeg,.png,.pdf,.doc,.docx" /></Field>
          </div>
          <Button type="submit" loading={busy}>Open ticket</Button>
        </form>
      </Card>
    </div>
  );
}

export function TicketThread({ t, onReply, onClose, busy, staffSide }) {
  return (
    <div className="stack">
      <div className="row between">
        <div className="row"><Status kind="ticket" value={t.status} /><Status kind="priority" value={t.priority} /><span className="muted small">Opened {date(t.created_at)}</span></div>
        {t.status !== 3 && onClose && <Button variant="ghost" size="sm" onClick={onClose}>Close ticket</Button>}
      </div>
      <div className="chat">
        {t.messages.map((m) => (
          <div key={m.id} className={`msg ${m.admin_id ? 'staff' : ''}`} style={staffSide ? { alignSelf: m.admin_id ? 'flex-end' : 'flex-start' } : undefined}>
            <div className="small muted">{m.admin_id ? (m.admin_name || 'Support') : t.name} · {date(m.created_at)}</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.message}</div>
            {m.attachments?.length > 0 && <div className="row small" style={{ marginTop: 6 }}>{m.attachments.map((a) => <FileLink key={a.name} name={a.name} label={`📎 ${a.original}`} />)}</div>}
          </div>
        ))}
      </div>
      <Card title="Reply">
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); const f = e.target; if (await onReply(formBody(f, true))) f.reset(); }}>
          <Textarea name="message" required rows={4} />
          <Input type="file" name="attachments" multiple accept=".jpg,.jpeg,.png,.pdf,.doc,.docx" />
          <Button type="submit" loading={busy}>Send reply</Button>
        </form>
      </Card>
    </div>
  );
}

export function TicketView() {
  const { ticket } = useParams();
  const { data, reload } = useFetch(`/user/tickets/${ticket}`);
  const [run, busy] = useAction();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <PageHeader title={`#${data.ticket} · ${data.subject}`} />
      <TicketThread t={data} busy={busy}
        onReply={async (fd) => { const r = await run(() => post(`/user/tickets/${ticket}/reply`, fd)); if (r) reload(); return r; }}
        onClose={async () => { if (await run(() => post(`/user/tickets/${ticket}/close`))) reload(); }} />
    </div>
  );
}
