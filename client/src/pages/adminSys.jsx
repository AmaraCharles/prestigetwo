import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp, useFetch, useAction, useQuery } from '../app.jsx';
import { post, put, del } from '../api.js';
import { FormBuilder } from '../forms.jsx';
import {
  Button, Card, PageHeader, Money, Table, Pager, Field, Input, Select, Textarea, Check, Alert, Status, DL,
  Modal, Tabs, date, ago, humanize, SearchBar, PromptModal,
} from '../ui.jsx';
import { CrudPage } from './admin.jsx';
import { TicketThread } from './userMoney.jsx';

/** Edit one settings section. fields: [{ name, label, type, options, hint, full }] */
function SettingsSection({ title, skey, fields, initial, after, children }) {
  const [v, setV] = useState(initial);
  const [run, busy] = useAction();
  const { reloadSettings } = useApp();
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  return (
    <Card title={title}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => put(`/admin/settings/${skey}`, v)); if (r) { setV(r.value); reloadSettings(); after?.(); } }}>
        <div className="form-grid">
          {fields.map((f) => {
            const val = v[f.name];
            let input;
            if (f.type === 'bool') input = <Check checked={!!val} onChange={(e) => set(f.name, e.target.checked)} label={f.checkLabel || 'Enabled'} />;
            else if (f.type === 'textarea') input = <Textarea value={val ?? ''} onChange={(e) => set(f.name, e.target.value)} rows={f.rows} />;
            else if (f.type === 'select') input = <Select value={val ?? ''} onChange={(e) => set(f.name, e.target.value)} options={f.options} />;
            else if (f.type === 'form') input = <FormBuilder value={val || []} onChange={(x) => set(f.name, x)} />;
            else input = <Input type={f.type === 'number' ? 'number' : f.type === 'password' ? 'password' : 'text'} step="any" value={val ?? ''} onChange={(e) => set(f.name, f.type === 'number' ? e.target.value : e.target.value)} autoComplete="off" />;
            return <Field key={f.name} label={f.label} hint={f.hint} full={f.full || ['textarea', 'form'].includes(f.type)}>{input}</Field>;
          })}
        </div>
        {children?.(v, set)}
        <div><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Card>
  );
}

const bools = (names) => names.map(([name, label]) => ({ name, label, type: 'bool' }));

export function GeneralSettings() {
  const { data } = useFetch('/admin/settings');
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="General settings" />
      <SettingsSection title="Site" skey="general" initial={data.general} fields={[
        { name: 'site_name', label: 'Site name' }, { name: 'currency', label: 'Currency code' }, { name: 'currency_symbol', label: 'Currency symbol' },
        { name: 'account_prefix', label: 'Account number prefix', hint: 'Applies to new accounts' }, { name: 'signup_bonus', label: 'Sign-up bonus', type: 'number' },
        { name: 'meta_description', label: 'SEO description', full: true }, { name: 'meta_keywords', label: 'SEO keywords', full: true },
      ]} />
      <SettingsSection title="Security & verification" skey="general" initial={data.general} fields={[
        ...bools([['registration', 'Allow registration'], ['email_verification', 'Require email verification'], ['sms_verification', 'Require mobile verification'], ['kyc_required', 'Require KYC for money movement']]),
        ...bools([['otp_required', 'Require OTP for transactions'], ['otp_email', 'OTP via email'], ['otp_sms', 'OTP via SMS']]),
      ]} />
      <SettingsSection title="Maintenance & cookies" skey="general" initial={data.general} fields={[
        { name: 'maintenance', label: 'Maintenance mode', type: 'bool', checkLabel: 'On (customers and staff are locked out)' }, { name: 'maintenance_message', label: 'Maintenance message', type: 'textarea' },
        { name: 'cookie_enabled', label: 'Cookie banner', type: 'bool' }, { name: 'cookie_text', label: 'Cookie text', type: 'textarea' },
      ]} />
      <SettingsSection title="Modules" skey="modules" initial={data.modules} fields={Object.keys(data.modules).map((k) => ({ name: k, label: humanize(k), type: 'bool' }))} />
    </div>
  );
}

export function TransferSettings() {
  const { data } = useFetch('/admin/settings');
  if (!data) return <p className="muted">Loading…</p>;
  const lim = (prefix) => [
    { name: 'min', label: 'Minimum per transfer', type: 'number' }, { name: 'max', label: 'Maximum per transfer', type: 'number' },
    { name: 'fixed', label: 'Fixed charge', type: 'number' }, { name: 'percent', label: 'Percent charge', type: 'number' },
    { name: 'daily_limit', label: 'Daily amount limit', type: 'number', hint: '0 = unlimited' }, { name: 'daily_count', label: 'Daily count limit', type: 'number', hint: '0 = unlimited' },
    ...(prefix === 'wire' ? [{ name: 'monthly_limit', label: 'Monthly amount limit', type: 'number' }, { name: 'monthly_count', label: 'Monthly count limit', type: 'number' }] : []),
  ];
  return (
    <div className="stack">
      <PageHeader title="Transfer settings" />
      {data.own_transfer && <SettingsSection title="Transfers within the bank" skey="own_transfer" initial={data.own_transfer} fields={lim('own')} />}
      {data.wire_transfer && <SettingsSection title="Wire transfers" skey="wire_transfer" initial={data.wire_transfer} fields={[...lim('wire'), { name: 'instructions', label: 'Instructions', type: 'textarea' }, { name: 'form', label: 'Wire transfer form', type: 'form' }]} />}
      <p className="muted">Other-bank limits are configured per bank under <Link to="/admin/other-banks">Other banks</Link>.</p>
    </div>
  );
}

export function ReferralSettings() {
  const { data } = useFetch('/admin/settings');
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="Referral commission" subtitle="When a referred customer's deposit succeeds, each upline level earns this percentage." />
      <SettingsSection title="Deposit commission levels" skey="referral" initial={data.referral} fields={[]}>
        {(v, set) => (
          <div className="stack">
            {v.deposit_levels.map((p, i) => (
              <div key={i} className="row">
                <span style={{ width: 70 }}>Level {i + 1}</span>
                <div className="input-group" style={{ width: 160 }}><Input type="number" step="any" min="0" value={p} onChange={(e) => set('deposit_levels', v.deposit_levels.map((x, j) => (j === i ? e.target.value : x)))} /><span className="addon">%</span></div>
                <Button size="sm" variant="ghost" onClick={() => set('deposit_levels', v.deposit_levels.filter((_, j) => j !== i))}>Remove</Button>
              </div>
            ))}
            <div><Button size="sm" variant="ghost" onClick={() => set('deposit_levels', [...v.deposit_levels, 0])}>+ Add level</Button></div>
          </div>
        )}
      </SettingsSection>
    </div>
  );
}

export function NotificationSettings() {
  const { data } = useFetch('/admin/settings');
  const tpl = useFetch('/admin/templates');
  const [tab, setTab] = useState('templates');
  const [edit, setEdit] = useState(null);
  const [test, setTest] = useState(null);
  const [run, busy] = useAction();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="Notifications" actions={<><Button variant="ghost" onClick={() => setTest('email')}>Send test email</Button><Button variant="ghost" onClick={() => setTest('sms')}>Send test SMS</Button></>} />
      <Tabs value={tab} onChange={setTab} tabs={[['templates', 'Templates'], ['email', 'Email (SMTP)'], ['sms', 'SMS'], ['global', 'Email layout']]} />
      {tab === 'email' && <SettingsSection title="Email delivery" skey="mail" initial={data.mail} fields={[
        { name: 'driver', label: 'Driver', type: 'select', options: [['log', 'Log to server console (development)'], ['smtp', 'SMTP']] },
        { name: 'host', label: 'SMTP host' }, { name: 'port', label: 'Port', type: 'number' }, { name: 'secure', label: 'Use TLS (port 465)', type: 'bool' },
        { name: 'username', label: 'Username' }, { name: 'password', label: 'Password', type: 'password' }, { name: 'from_email', label: 'From email' }, { name: 'from_name', label: 'From name' },
      ]} />}
      {tab === 'sms' && <SettingsSection title="SMS delivery" skey="sms" initial={data.sms} fields={[
        { name: 'driver', label: 'Driver', type: 'select', options: [['log', 'Log to server console (development)'], ['twilio', 'Twilio']] },
        { name: 'twilio_sid', label: 'Twilio account SID' }, { name: 'twilio_token', label: 'Twilio auth token', type: 'password' }, { name: 'twilio_from', label: 'From number' },
      ]} />}
      {tab === 'global' && <SettingsSection title="Global email template" skey="mail" initial={data.mail} fields={[{ name: 'global_template', label: 'HTML layout — use {{message}}, {{fullname}}, {{site_name}}', type: 'textarea', rows: 10 }]} />}
      {tab === 'templates' && (
        <Card flush>
          <Table rows={tpl.data} columns={[
            { label: 'Template', render: (r) => <><strong>{r.name}</strong><div className="muted small">{r.subject}</div></> },
            { label: 'Email', render: (r) => <Status kind="active" value={r.email_status} /> }, { label: 'SMS', render: (r) => <Status kind="active" value={r.sms_status} /> },
            { label: '', render: (r) => <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r })}>Edit</Button> },
          ]} />
        </Card>
      )}
      <Modal open={!!edit} title={edit?.name} onClose={() => setEdit(null)} wide>
        {edit && <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => put(`/admin/templates/${edit.id}`, edit))) { setEdit(null); tpl.reload(); } }}>
          <Alert>Shortcodes: {['fullname', 'username', 'site_name', 'currency', 'account_number', ...edit.shortcodes].map((s) => <code key={s} style={{ marginRight: 4 }}>{`{{${s}}}`}</code>)}</Alert>
          <Field label="Subject"><Input value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></Field>
          <Field label="Email body (HTML)"><Textarea rows={5} value={edit.email_body} onChange={(e) => setEdit({ ...edit, email_body: e.target.value })} /></Field>
          <Field label="SMS / in-app text"><Textarea rows={3} value={edit.sms_body} onChange={(e) => setEdit({ ...edit, sms_body: e.target.value })} /></Field>
          <div className="row"><Check label="Send email" checked={!!edit.email_status} onChange={(e) => setEdit({ ...edit, email_status: e.target.checked })} /><Check label="Send SMS" checked={!!edit.sms_status} onChange={(e) => setEdit({ ...edit, sms_status: e.target.checked })} /></div>
          <Button type="submit" loading={busy}>Save template</Button>
        </form>}
      </Modal>
      <PromptModal open={!!test} title={`Send test ${test}`} onClose={() => setTest(null)} fields={[{ name: 'to', label: test === 'sms' ? 'Mobile number' : 'Email address', required: true }]}
        onSubmit={(b) => run(() => post('/admin/notifications/test', { ...b, via: test })).then(Boolean)} />
    </div>
  );
}

function ListEditor({ value, onChange, keys }) {
  return (
    <div className="stack">
      {value.map((item, i) => (
        <div key={i} className="card card-b stack">
          {keys.map(([k, label, long]) => <Field key={k} label={label}>{long ? <Textarea value={item[k] || ''} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} rows={2} /> : <Input value={item[k] || ''} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />}</Field>)}
          <div><Button size="sm" variant="ghost" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</Button></div>
        </div>
      ))}
      <div><Button size="sm" variant="ghost" onClick={() => onChange([...value, {}])}>+ Add</Button></div>
    </div>
  );
}

export function FrontendContent() {
  const { data } = useFetch('/admin/settings');
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="Website content" subtitle={<>Edit the public home page. Static pages are managed under <Link to="/admin/pages">Pages</Link>.</>} />
      <SettingsSection title="Home page" skey="frontend" initial={data.frontend} fields={[
        { name: 'tagline', label: 'Tagline (under the logo)', full: true },
        { name: 'hero_title', label: 'Hero title (sentences go on separate lines)', full: true }, { name: 'hero_subtitle', label: 'Hero subtitle', type: 'textarea' },
        { name: 'hero_image', label: 'Hero image URL (default /images/hero.jpg; leave empty for the drawn building)', full: true },
        { name: 'about_title', label: 'About title', full: true }, { name: 'about_text', label: 'About text', type: 'textarea' },
        { name: 'contact_email', label: 'Contact email' }, { name: 'contact_phone', label: 'Contact phone' }, { name: 'contact_address', label: 'Address', full: true },
        { name: 'footer_text', label: 'Footer text', full: true },
      ]}>
        {(v, set) => (
          <div className="grid g2">
            <div><h3>Features</h3><ListEditor value={v.features} onChange={(x) => set('features', x)} keys={[['title', 'Title'], ['text', 'Text', true]]} /></div>
            <div><h3>FAQ</h3><ListEditor value={v.faq} onChange={(x) => set('faq', x)} keys={[['q', 'Question'], ['a', 'Answer', true]]} /></div>
          </div>
        )}
      </SettingsSection>
    </div>
  );
}

export const Pages = () => (
  <CrudPage title="Pages" subtitle="Static pages such as About, Terms and Privacy." path="/admin/pages" wide defaults={{ in_menu: 0, in_footer: 1, content: '' }}
    columns={[{ label: 'Title', key: 'title' }, { label: 'URL', render: (r) => <a href={`/p/${r.slug}`} target="_blank" rel="noreferrer">/p/{r.slug}</a> }, { label: 'Menu', render: (r) => (r.in_menu ? 'Yes' : '—') }, { label: 'Footer', render: (r) => (r.in_footer ? 'Yes' : '—') }, { label: 'Status', render: (r) => <Status kind="active" value={r.status} /> }]}
    fields={[{ name: 'title', label: 'Title', required: true }, { name: 'slug', label: 'Slug', required: true }, { name: 'in_menu', label: 'Show in header menu', type: 'bool', checkLabel: 'Yes' }, { name: 'in_footer', label: 'Show in footer', type: 'bool', checkLabel: 'Yes' }, { name: 'status', label: 'Published', type: 'bool', checkLabel: 'Yes' }, { name: 'content', label: 'Content (plain text; blank line = new paragraph)', type: 'textarea' }]} />
);

export function Languages() {
  const [edit, setEdit] = useState(null);
  const [run, busy] = useAction();
  const { reloadSettings } = useApp();
  const [key, setKey] = useState(0);
  return (
    <div className="stack">
      <CrudPage key={key} title="Languages" path="/admin/languages" defaults={{ is_default: 0, translations: {} }}
        columns={[{ label: 'Language', render: (r) => <><strong>{r.name}</strong> <code>{r.code}</code></> }, { label: 'Default', render: (r) => (r.is_default ? <span className="badge primary">Default</span> : '') }, { label: 'Keys', render: (r) => Object.keys(r.translations || {}).length },
          { label: 'Translate', render: (r) => <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r, rows: Object.entries(r.translations || {}) })}>Translations</Button> }]}
        fields={[{ name: 'name', label: 'Name', required: true }, { name: 'code', label: 'Code (e.g. fr)', required: true }, { name: 'is_default', label: 'Default language', type: 'bool', checkLabel: 'Yes' }]} />
      <Modal open={!!edit} title={`${edit?.name} translations`} onClose={() => setEdit(null)} wide>
        {edit && <form className="stack" onSubmit={async (e) => {
          e.preventDefault();
          const translations = Object.fromEntries(edit.rows.filter(([k]) => k.trim()));
          if (await run(() => put(`/admin/languages/${edit.id}`, { translations }))) { setEdit(null); setKey((x) => x + 1); reloadSettings(); }
        }}>
          <p className="muted small">The key is the English text shown in the interface (e.g. “Dashboard”); the value is its translation.</p>
          {edit.rows.map(([k, v], i) => (
            <div className="row" key={i}>
              <div style={{ flex: 1 }}><Input value={k} placeholder="English" onChange={(e) => setEdit({ ...edit, rows: edit.rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)) })} /></div>
              <div style={{ flex: 1 }}><Input value={v} placeholder="Translation" onChange={(e) => setEdit({ ...edit, rows: edit.rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)) })} /></div>
              <Button size="sm" variant="ghost" onClick={() => setEdit({ ...edit, rows: edit.rows.filter((_, j) => j !== i) })}>✕</Button>
            </div>
          ))}
          <div className="row"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...edit, rows: [...edit.rows, ['', '']] })}>+ Add key</Button></div>
          <Button type="submit" loading={busy}>Save translations</Button>
        </form>}
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ reports
export function Reports() {
  const [tab, setTab] = useState('transactions');
  return (
    <div className="stack">
      <PageHeader title="Reports" />
      <Tabs value={tab} onChange={setTab} tabs={[['transactions', 'Transaction log'], ['logins', 'Login history'], ['notifications', 'Notification history'], ['audit', 'Admin audit log']]} />
      {tab === 'transactions' && <TrxReport />}
      {tab === 'logins' && <LoginReport />}
      {tab === 'notifications' && <NotifReport />}
      {tab === 'audit' && <AuditReport />}
    </div>
  );
}

function TrxReport() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/admin/reports/transactions?${qs}`);
  return (
    <>
      <Card><SearchBar q={q} set={set} placeholder="TRX, username, details">
        <Select value={q.type || ''} onChange={(e) => set({ type: e.target.value })} options={[['+', 'Credit'], ['-', 'Debit']]} placeholder="All types" style={{ width: 'auto' }} />
        <Select value={q.remark || ''} onChange={(e) => set({ remark: e.target.value })} options={(data?.remarks || []).map((r) => [r, humanize(r)])} placeholder="All categories" style={{ width: 'auto' }} />
        <Input type="date" value={q.from || ''} onChange={(e) => set({ from: e.target.value })} style={{ width: 'auto' }} aria-label="From" />
        <Input type="date" value={q.to || ''} onChange={(e) => set({ to: e.target.value })} style={{ width: 'auto' }} aria-label="To" />
      </SearchBar></Card>
      <Card flush>
        <Table rows={data?.data} columns={[
          { label: 'Date', render: (r) => date(r.created_at) }, { label: 'TRX', render: (r) => <span className="mono small">{r.trx}</span> },
          { label: 'User', render: (r) => <Link to={`/admin/users/${r.user_id}`}>@{r.username}</Link> },
          { label: 'Details', render: (r) => <div>{r.details}<div className="muted small">{humanize(r.remark)}{r.branch_name && ` · ${r.branch_name}`}</div></div> },
          { label: 'Amount', num: true, render: (r) => <Money value={r.amount} sign={r.trx_type} /> }, { label: 'Charge', num: true, render: (r) => <Money value={r.charge} /> },
          { label: 'Balance', num: true, render: (r) => <Money value={r.post_balance} /> },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </>
  );
}
function LoginReport() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/admin/reports/logins?${qs}`);
  return (
    <>
      <Card><SearchBar q={q} set={set} placeholder="Username or IP" /></Card>
      <Card flush>
        <Table rows={data?.data} columns={[{ label: 'Time', render: (r) => date(r.created_at) }, { label: 'User', render: (r) => <Link to={`/admin/users/${r.user_id}`}>@{r.username}</Link> }, { label: 'IP', key: 'ip' }, { label: 'Browser', key: 'browser' }, { label: 'OS', key: 'os' }]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </>
  );
}
function AuditReport() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/admin/audit?${qs}`);
  const [view, setView] = useState(null);
  return (
    <>
      <Card><SearchBar q={q} set={set} placeholder="Path, e.g. /users/12/balance" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={setView} columns={[{ label: 'Time', render: (r) => date(r.created_at) }, { label: 'Admin', render: (r) => `@${r.admin_username}` }, { label: 'Action', render: (r) => <span className="mono small">{r.method} {r.path.replace('/api/admin', '')}</span> }, { label: 'IP', key: 'ip' }]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!view} title={view ? `${view.method} ${view.path}` : ''} onClose={() => setView(null)} wide>
        {view && <pre className="small" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify(view.detail, null, 2)}</pre>}
      </Modal>
    </>
  );
}
function NotifReport() {
  const [q, set, qs] = useQuery();
  const { data } = useFetch(`/admin/reports/notifications?${qs}`);
  const [view, setView] = useState(null);
  return (
    <>
      <Card><SearchBar q={q} set={set} placeholder="Recipient or subject" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={setView} columns={[{ label: 'Time', render: (r) => date(r.created_at) }, { label: 'Channel', render: (r) => <span className="badge">{r.channel}</span> }, { label: 'To', key: 'sent_to' }, { label: 'Subject', render: (r) => r.subject || '—' }, { label: 'Status', render: (r) => <span className={`badge ${String(r.status).startsWith('failed') ? 'danger' : 'ok'}`}>{r.status}</span> }]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <Modal open={!!view} title={view?.subject || 'SMS'} onClose={() => setView(null)} wide>
        {view && <div style={{ whiteSpace: 'pre-wrap' }}>{view.message.replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ')}</div>}
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ support tickets
export function AdminTickets() {
  const [q, set, qs] = useQuery({ status: 'pending' });
  const { data } = useFetch(`/admin/tickets?${qs}`);
  const nav = useNavigate();
  return (
    <div className="stack">
      <PageHeader title="Support tickets" />
      <Tabs value={q.status} onChange={(status) => set({ status })} tabs={[['pending', 'Needs reply'], ['1', 'Answered'], ['3', 'Closed'], ['', 'All']]} />
      <Card><SearchBar q={q} set={set} placeholder="Ticket, subject or email" /></Card>
      <Card flush>
        <Table rows={data?.data} onRow={(r) => nav(`/admin/tickets/${r.id}`)} columns={[
          { label: 'Ticket', render: (r) => <span className="mono">#{r.ticket}</span> }, { label: 'Subject', key: 'subject' },
          { label: 'From', render: (r) => (r.username ? `@${r.username}` : <span>{r.name} <span className="badge">guest</span></span>) },
          { label: 'Priority', render: (r) => <Status kind="priority" value={r.priority} /> }, { label: 'Status', render: (r) => <Status kind="ticket" value={r.status} /> }, { label: 'Last reply', render: (r) => ago(r.last_reply) },
        ]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}

export function AdminTicket() {
  const { id } = useParams();
  const { data, reload } = useFetch(`/admin/tickets/${id}`);
  const [run, busy] = useAction();
  const nav = useNavigate();
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <PageHeader title={`#${data.ticket} · ${data.subject}`} subtitle={<>{data.name} · {data.email} {data.user_id && <Link to={`/admin/users/${data.user_id}`}>(view user)</Link>}</>}
        actions={<Button variant="ghost" onClick={async () => { if (window.confirm('Delete ticket?') && await run(() => del(`/admin/tickets/${id}`))) nav('/admin/tickets'); }}>Delete</Button>} />
      <TicketThread t={data} busy={busy} staffSide
        onReply={async (fd) => { const r = await run(() => post(`/admin/tickets/${id}/reply`, fd)); if (r) reload(); return r; }}
        onClose={async () => { if (await run(() => post(`/admin/tickets/${id}/close`))) reload(); }} />
    </div>
  );
}

// ------------------------------------------------------------------ subscribers, cron, system
export function Subscribers() {
  const [q, set, qs] = useQuery();
  const { data, reload } = useFetch(`/admin/subscribers?${qs}`);
  const [run] = useAction();
  const [mail, setMail] = useState(false);
  return (
    <div className="stack">
      <PageHeader title="Subscribers" actions={<Button onClick={() => setMail(true)}>Email all subscribers</Button>} />
      <Card flush>
        <Table rows={data?.data} empty="No subscribers yet" columns={[{ label: 'Email', key: 'email' }, { label: 'Subscribed', render: (r) => date(r.created_at) }, { label: '', render: (r) => <Button size="sm" variant="ghost" onClick={async () => { if (await run(() => del(`/admin/subscribers/${r.id}`))) reload(); }}>Remove</Button> }]} />
        <Pager meta={data} onPage={(page) => set({ page })} />
      </Card>
      <PromptModal open={mail} title="Email all subscribers" submitLabel="Send" onClose={() => setMail(false)} fields={[{ name: 'subject', label: 'Subject', required: true }, { name: 'message', label: 'Message', type: 'textarea', required: true }]}
        onSubmit={(b) => run(() => post('/admin/subscribers/send', b)).then(Boolean)} />
    </div>
  );
}

export function Cron() {
  const [q, set, qs] = useQuery();
  const { data, reload } = useFetch(`/admin/cron?${qs}`);
  const [run, busy] = useAction();
  return (
    <div className="stack">
      <PageHeader title="Scheduled jobs" subtitle="The server checks every minute for due DPS installments, FDR interest and loan installments." actions={<>
        <Button loading={busy} onClick={async () => { const r = await run(() => post('/admin/cron/run', {})); if (r) reload(); }}>Run all now</Button>
        <Button variant="ghost" onClick={async () => { if (await run(() => del('/admin/cron/logs'))) reload(); }}>Clear logs</Button>
      </>} />
      <div className="row">{data?.jobs.map((j) => <Button key={j} variant="ghost" size="sm" onClick={async () => { if (await run(() => post('/admin/cron/run', { job: j }))) reload(); }}>Run {j}</Button>)}</div>
      <Card flush>
        <Table rows={data?.logs.data} empty="No runs yet" columns={[{ label: 'Job', render: (r) => <strong>{r.job}</strong> }, { label: 'Started', render: (r) => date(r.started_at) }, { label: 'Processed', key: 'processed' }, { label: 'Result', render: (r) => (r.error ? <span className="badge danger" title={r.error}>Error</span> : <span className="badge ok">OK</span>) }]} />
        <Pager meta={data?.logs} onPage={(page) => set({ page })} />
      </Card>
    </div>
  );
}

export function SystemInfo() {
  const { data } = useFetch('/admin/system');
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <PageHeader title="System information" />
      <div className="grid g2">
        <Card title="Server"><DL items={[['Node.js', data.node], ['Platform', data.platform], ['Uptime', `${Math.floor(data.uptime_seconds / 3600)}h ${Math.floor((data.uptime_seconds % 3600) / 60)}m`], ['Memory', `${data.memory_mb} MB`], ['Database size', `${data.db_size_kb} KB`]]} /></Card>
        <Card title="Records"><DL items={Object.entries(data.counts).map(([k, v]) => [humanize(k), v.toLocaleString()])} /></Card>
      </div>
    </div>
  );
}
