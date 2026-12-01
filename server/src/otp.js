import { authenticator } from 'otplib';
import crypto from 'node:crypto';
import { get, insert, run, update } from './db.js';
import { settings } from './settings.js';
import { notify } from './notify.js';
import { fail, digits, addMinutes, now } from './util.js';

const handlers = {};
/** Register an action that may require OTP confirmation. fn(user, payload) returns response data. */
export const otpAction = (name, fn) => { handlers[name] = fn; };

const hash = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

/** OTP channels available to this user. */
export function otpMethods(user) {
  const g = settings().general;
  const m = [];
  if (g.otp_email) m.push('email');
  if (g.otp_sms && user.mobile) m.push('sms');
  if (user.ts) m.push('2fa');
  return m;
}

/**
 * Run an action, or — if OTP is required — create a pending OTP and return
 * { otp_required, otp_id, via } so the client can collect the code.
 */
export async function withOtp(req, action, payload) {
  const user = req.user;
  const methods = otpMethods(user);
  if (!settings().general.otp_required || !methods.length) return handlers[action](user, payload);
  const via = req.body.otp_via && methods.includes(req.body.otp_via) ? req.body.otp_via : methods[0];
  const code = via === '2fa' ? null : digits(6);
  const id = insert('otps', {
    user_id: user.id, code: code ? hash(code) : null, send_via: via, action, payload,
    expires_at: addMinutes(null, 10),
  });
  if (code) notify(user, 'OTP', { code, minutes: 10 }, { via });
  return { otp_required: true, otp_id: id, via, methods };
}

export async function verifyOtp(user, id, code) {
  const o = get('SELECT * FROM otps WHERE id = ? AND user_id = ?', id, user.id);
  if (!o || o.used_at) fail('This verification request is no longer valid');
  if (o.expires_at < now()) fail('The code has expired. Please start again.');
  if (o.attempts >= 5) fail('Too many wrong attempts. Please start again.');
  const ok = o.send_via === '2fa' ? authenticator.check(String(code || ''), user.tsc || '') : hash(code) === o.code;
  if (!ok) {
    run('UPDATE otps SET attempts = attempts + 1 WHERE id = ?', id);
    fail('Invalid verification code');
  }
  // Mark used before executing so a code can never run twice.
  const claimed = run('UPDATE otps SET used_at = ? WHERE id = ? AND used_at IS NULL', now(), id);
  if (!claimed.changes) fail('This verification request is no longer valid');
  const fresh = get('SELECT * FROM users WHERE id = ?', user.id);
  return handlers[o.action](fresh, o.payload);
}

export function resendOtp(user, id) {
  const o = get('SELECT * FROM otps WHERE id = ? AND user_id = ?', id, user.id);
  if (!o || o.used_at || o.send_via === '2fa') fail('Nothing to resend');
  if (o.created_at > addMinutes(null, -1)) fail('Please wait a minute before requesting a new code');
  const code = digits(6);
  update('otps', id, { code: hash(code), attempts: 0, expires_at: addMinutes(null, 10), created_at: now() });
  notify(user, 'OTP', { code, minutes: 10 }, { via: o.send_via });
  return { message: 'A new code has been sent' };
}
