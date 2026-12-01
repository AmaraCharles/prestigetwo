import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Button, Field, Input, Select, Textarea, Check, Modal, Alert } from './ui.jsx';
import { post } from './api.js';
import { useApp } from './app.jsx';

/** Render admin-defined fields as uncontrolled inputs (collect with FormData). */
export function DynamicFields({ form }) {
  if (!Array.isArray(form) || !form.length) return null;
  return form.map((f) => {
    const common = { name: f.name, required: f.required && f.type !== 'checkbox' };
    let input;
    switch (f.type) {
      case 'textarea': input = <Textarea {...common} />; break;
      case 'select': input = <Select {...common} options={f.options} placeholder="Select…" />; break;
      case 'radio': input = <div className="row">{f.options.map((o) => <label key={o} className="check"><input type="radio" {...common} value={o} /> {o}</label>)}</div>; break;
      case 'checkbox': input = <div className="row">{f.options.map((o) => <Check key={o} name={f.name} value={o} label={o} />)}</div>; break;
      case 'file': input = <Input {...common} type="file" accept={(f.extensions || '').split(',').map((e) => `.${e}`).join(',')} />; break;
      default: input = <Input {...common} type={['number', 'email', 'date'].includes(f.type) ? f.type : 'text'} step="any" />;
    }
    return <Field key={f.name} label={f.label} required={f.required} full={f.type === 'textarea'} hint={f.type === 'file' ? `Allowed: ${f.extensions}` : undefined}>{input}</Field>;
  });
}

const TYPES = [['text', 'Text'], ['textarea', 'Paragraph'], ['number', 'Number'], ['email', 'Email'], ['date', 'Date'], ['select', 'Dropdown'], ['radio', 'Radio'], ['checkbox', 'Checkboxes'], ['file', 'File upload']];

/** Admin editor for dynamic form definitions. Controlled: value = array, onChange(array). */
export function FormBuilder({ value = [], onChange }) {
  const set = (i, patch) => onChange(value.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i, d) => {
    const a = [...value];
    const j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    onChange(a);
  };
  return (
    <div className="stack">
      {value.length === 0 && <p className="muted small">No custom fields. Add fields to collect extra information.</p>}
      {value.map((f, i) => (
        <div key={i} className="fb-row">
          <Input placeholder="Label" value={f.label || ''} onChange={(e) => set(i, { label: e.target.value })} />
          <Select options={TYPES} value={f.type || 'text'} onChange={(e) => set(i, { type: e.target.value })} />
          {['select', 'radio', 'checkbox'].includes(f.type)
            ? <Input placeholder="Options, comma separated" value={Array.isArray(f.options) ? f.options.join(', ') : f.options || ''} onChange={(e) => set(i, { options: e.target.value })} />
            : f.type === 'file'
              ? <Input placeholder="Extensions e.g. jpg,png,pdf" value={f.extensions || 'jpg,jpeg,png,pdf'} onChange={(e) => set(i, { extensions: e.target.value })} />
              : <span className="muted small">—</span>}
          <Check label="Required" checked={!!f.required} onChange={(e) => set(i, { required: e.target.checked })} />
          <div className="row" style={{ gap: '.25rem' }}>
            <Button size="sm" variant="ghost" onClick={() => move(i, -1)} aria-label="Move up">↑</Button>
            <Button size="sm" variant="ghost" onClick={() => move(i, 1)} aria-label="Move down">↓</Button>
            <Button size="sm" variant="danger" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove">✕</Button>
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={() => onChange([...value, { label: '', type: 'text', required: true }])}>+ Add field</Button>
    </div>
  );
}

// ------------------------------------------------------------------ OTP confirmation
const OtpCtx = createContext(null);
export const useOtp = () => useContext(OtpCtx);

/**
 * Wrap user pages. useOtp()(promise) resolves with the final action result, or
 * null when the user cancels. If the API asks for OTP, a modal collects the code.
 */
export function OtpProvider({ children }) {
  const { toast } = useApp();
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const resolver = useRef(null);

  const run = useCallback(async (promise) => {
    let r;
    try { r = await promise; } catch (e) { toast(e.message, 'error'); return null; }
    if (!r?.otp_required) { if (r?.message) toast(r.message, 'success'); return r; }
    setPending(r);
    return new Promise((res) => { resolver.current = res; });
  }, [toast]);

  const close = (val) => { setPending(null); resolver.current?.(val); resolver.current = null; };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await post(`/user/otp/${pending.otp_id}/verify`, { code: new FormData(e.target).get('code') });
      if (r?.message) toast(r.message, 'success');
      close(r);
    } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
  };

  const resend = async () => {
    try { toast((await post(`/user/otp/${pending.otp_id}/resend`)).message, 'success'); } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <OtpCtx.Provider value={run}>
      {children}
      <Modal open={!!pending} title="Confirm it's you" onClose={() => close(null)}>
        {pending && (
          <form className="stack" onSubmit={submit}>
            <Alert>{pending.via === '2fa' ? 'Enter the 6-digit code from your authenticator app.' : `We sent a 6-digit code to your ${pending.via === 'sms' ? 'mobile number' : 'email'}. It expires in 10 minutes.`}</Alert>
            <Input name="code" className="input otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus />
            <div className="row between">
              {pending.via !== '2fa' ? <button type="button" className="link-btn" onClick={resend}>Resend code</button> : <span />}
              <div className="row"><Button variant="ghost" onClick={() => close(null)}>Cancel</Button><Button type="submit" loading={busy}>Confirm</Button></div>
            </div>
          </form>
        )}
      </Modal>
    </OtpCtx.Provider>
  );
}

/** Choose OTP channel when more than one is available. */
export function OtpVia({ methods }) {
  if (!methods || methods.length < 2) return null;
  const label = { email: 'Email', sms: 'SMS', '2fa': 'Authenticator app' };
  return <Field label="Send verification code via"><Select name="otp_via" options={methods.map((m) => [m, label[m]])} /></Field>;
}
