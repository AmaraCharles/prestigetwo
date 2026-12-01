import { useEffect, useState } from 'react';
import { useApp } from './app.jsx';
import { download, api } from './api.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Button({ variant, size, block, loading, children, className, ...p }) {
  return (
    <button type="button" className={cx('btn', variant, size, block && 'block', className)} disabled={loading || p.disabled} {...p}>
      {loading ? 'Please wait…' : children}
    </button>
  );
}

export function Card({ title, actions, children, flush, className }) {
  return (
    <div className={cx('card', className)}>
      {(title || actions) && <div className="card-h"><h3>{title}</h3>{actions && <div className="row">{actions}</div>}</div>}
      <div className={cx('card-b', flush && 'flush')}>{children}</div>
    </div>
  );
}

export function Stat({ label, value, hint, primary }) {
  return (
    <div className={cx('card stat', primary && 'primary')}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  const { t } = useApp();
  return (
    <div className="page-h">
      <div><h1>{t(title)}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function useMoney() {
  const { settings } = useApp();
  return (v, cur) => {
    const n = Number(v || 0);
    return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur || settings.currency}`;
  };
}
export function Money({ value, currency, sign }) {
  const money = useMoney();
  return <span className={cx('nowrap', sign === '+' && 'pos', sign === '-' && 'neg')}>{sign}{money(value, currency)}</span>;
}

export const date = (s, withTime = true) => {
  if (!s) return '—';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  return withTime ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : d.toLocaleDateString(undefined, { dateStyle: 'medium' });
};
export const ago = (s) => {
  if (!s) return '';
  const diff = (Date.now() - new Date(String(s).replace(' ', 'T') + 'Z')) / 1000;
  const f = (n, u) => `${Math.round(n)} ${u}${Math.round(n) === 1 ? '' : 's'} ${diff < 0 ? 'from now' : 'ago'}`;
  const a = Math.abs(diff);
  if (a < 60) return 'just now';
  if (a < 3600) return f(a / 60, 'minute');
  if (a < 86400) return f(a / 3600, 'hour');
  return f(a / 86400, 'day');
};
export const humanize = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function Badge({ tone, children }) { return <span className={cx('badge', tone)}>{children}</span>; }

const STATUS = {
  deposit: { 0: ['Initiated', ''], 1: ['Successful', 'ok'], 2: ['Pending', 'warn'], 3: ['Rejected', 'danger'] },
  withdraw: { 1: ['Approved', 'ok'], 2: ['Pending', 'warn'], 3: ['Rejected', 'danger'] },
  transfer: { 0: ['Pending', 'warn'], 1: ['Completed', 'ok'], 2: ['Rejected', 'danger'] },
  dps: { 1: ['Running', 'info'], 2: ['Matured', 'ok'], 3: ['Withdrawn', ''] },
  fdr: { 1: ['Running', 'info'], 2: ['Closed', ''] },
  loan: { 0: ['Pending', 'warn'], 1: ['Running', 'info'], 2: ['Paid', 'ok'], 3: ['Rejected', 'danger'] },
  ticket: { 0: ['Open', 'info'], 1: ['Answered', 'ok'], 2: ['Customer reply', 'warn'], 3: ['Closed', ''] },
  kyc: { 0: ['Unverified', 'danger'], 1: ['Verified', 'ok'], 2: ['Pending', 'warn'] },
  active: { 0: ['Disabled', 'danger'], 1: ['Active', 'ok'] },
  user: { 0: ['Banned', 'danger'], 1: ['Active', 'ok'] },
  priority: { 1: ['Low', ''], 2: ['Medium', 'info'], 3: ['High', 'danger'] },
};
export function Status({ kind, value }) {
  const [label, tone] = STATUS[kind]?.[value] || [String(value), ''];
  return <Badge tone={tone}>{label}</Badge>;
}

export function Table({ columns, rows, empty = 'No records found', onRow }) {
  if (!rows) return <div className="empty">Loading…</div>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{columns.map((c, i) => <th key={i} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={columns.length}><div className="empty">{empty}</div></td></tr>}
          {rows.map((r, i) => (
            <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} style={onRow ? { cursor: 'pointer' } : undefined}>
              {columns.map((c, j) => <td key={j} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ meta, onPage }) {
  if (!meta || meta.last_page <= 1) return null;
  return (
    <div className="pager">
      <span className="muted small">Page {meta.page} of {meta.last_page} · {meta.total} records</span>
      <div className="row">
        <Button size="sm" variant="ghost" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Button>
        <Button size="sm" variant="ghost" disabled={meta.page >= meta.last_page} onClick={() => onPage(meta.page + 1)}>Next</Button>
      </div>
    </div>
  );
}

export function Modal({ open, title, onClose, children, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={cx('card modal', wide && 'wide')} role="dialog" aria-modal="true">
        <div className="card-h"><h3>{title}</h3><button className="link-btn" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="card-b">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, required, hint, children, full }) {
  return (
    <label className={cx('field', full && 'full')}>
      {label && <span className="lbl">{label}{required && <span className="req"> *</span>}</span>}
      {children}
      {hint && <div className="hint">{hint}</div>}
    </label>
  );
}
export const Input = (p) => <input className="input" {...p} />;
export const Textarea = (p) => <textarea className="input" {...p} />;
export function Select({ options, placeholder, ...p }) {
  return (
    <select className="input" {...p}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
    </select>
  );
}
export function Check({ label, ...p }) {
  return <label className="check"><input type="checkbox" {...p} /> {label}</label>;
}

export function Alert({ tone = 'info', children }) { return <div className={cx('alert', tone)}>{children}</div>; }
export function Empty({ children }) { return <div className="empty">{children}</div>; }

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map(([k, label]) => <button type="button" key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>)}
    </div>
  );
}

export function DL({ items }) {
  return <div className="dl">{items.filter(Boolean).map(([k, v], i) => [<div key={`k${i}`}>{k}</div>, <div key={`v${i}`}>{v ?? '—'}</div>])}</div>;
}

/** Authenticated file link: fetches the file with the right token and opens it. */
export function FileLink({ name, label }) {
  if (!name) return <span className="muted">—</span>;
  return <button type="button" className="link-btn" onClick={() => download(`/files/${name}`, name, true)}>{label || 'View file'}</button>;
}

/** Public image (profile pictures). */
export function Avatar({ name, image }) {
  return <div className="avatar">{image ? <img src={`/api/files/${image}`} alt="" /> : (name || '?').slice(0, 1).toUpperCase()}</div>;
}

/** Render a submitted dynamic-form detail list. */
export function Detail({ detail }) {
  if (!Array.isArray(detail) || !detail.length) return <span className="muted">No additional details</span>;
  return <DL items={detail.map((d) => [d.label, d.type === 'file' ? <FileLink name={d.value} /> : Array.isArray(d.value) ? d.value.join(', ') : String(d.value || '—')])} />;
}

/** A small form inside a modal collecting fields, used for approve/reject reasons etc. */
export function PromptModal({ open, title, fields, submitLabel = 'Submit', tone, onSubmit, onClose, children }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onSubmit(Object.fromEntries(new FormData(e.target)));
        setBusy(false);
        if (ok !== false) onClose();
      }}>
        {children}
        {fields?.map((f) => (
          <Field key={f.name} label={f.label} required={f.required}>
            {f.type === 'textarea' ? <Textarea name={f.name} required={f.required} defaultValue={f.value} />
              : f.type === 'select' ? <Select name={f.name} options={f.options} defaultValue={f.value} />
                : <Input name={f.name} type={f.type || 'text'} step="any" required={f.required} defaultValue={f.value} />}
          </Field>
        ))}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={tone} loading={busy}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Mini monthly bar chart (two series). */
export function BarChart({ data, series }) {
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key])));
  const money = useMoney();
  return (
    <div>
      <div className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>
      <div className="chart">
        {data.map((d) => (
          <div className="col" key={d.month} title={`${d.month}\n${series.map((s) => `${s.label}: ${money(d[s.key])}`).join('\n')}`}>
            {series.map((s) => <span key={s.key} style={{ height: `${(d[s.key] / max) * 100}%`, background: s.color }} />)}
          </div>
        ))}
      </div>
      <div className="chart-x">{data.map((d) => <span key={d.month}>{d.month.slice(5)}</span>)}</div>
    </div>
  );
}

export function Progress({ value, max }) {
  return <div className="bar" title={`${value}/${max}`}><span style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%` }} /></div>;
}

export function SearchBar({ q, set, children, placeholder = 'Search…' }) {
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); set({ search: new FormData(e.target).get('search') }); }}>
      <div style={{ flex: '1 1 220px' }}><Input name="search" defaultValue={q.search || ''} placeholder={placeholder} /></div>
      {children}
      <Button type="submit" variant="ghost">Search</Button>
    </form>
  );
}

export const fetchJson = api;
