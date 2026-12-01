import jwt from 'jsonwebtoken';
import { get, all, run } from './db.js';
import { settings } from './settings.js';
import { HttpError } from './util.js';

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be set in production');
}

export const PERMISSIONS = [
  'dashboard', 'users', 'kyc', 'deposits', 'gateways', 'withdrawals', 'withdraw_methods', 'transfers', 'other_banks',
  'wire_settings', 'dps', 'fdr', 'loans', 'branches', 'branch_staff', 'admins', 'roles', 'referral', 'settings',
  'notifications', 'reports', 'tickets', 'subscribers', 'frontend', 'languages', 'cron', 'system',
];

// Session lifetimes: staff-side sessions are short; "login as" sessions shorter still.
const TTL = { user: '1d', admin: '8h', staff: '8h' };
export const sign = (guard, id, extra = {}) => jwt.sign({ g: guard, sub: id, ...extra }, SECRET, { expiresIn: extra.imp ? '1h' : TTL[guard] || '8h' });

const TABLES = { user: 'users', admin: 'admins', staff: 'branch_staff' };
/** Invalidate every existing session of an account (after a password change, reset, 2FA change...). */
export function revokeSessions(guard, id) {
  // Tokens issued in this same second stay valid, so a fresh token returned right now keeps working.
  run(`UPDATE ${TABLES[guard]} SET tokens_after = ? WHERE id = ?`, Math.floor(Date.now() / 1000), id);
}
const revoked = (acct, p) => (acct.tokens_after || 0) > (p.iat || 0);

/** Decode the bearer token on a request, or null. */
export function readToken(req) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) return null;
  try { return jwt.verify(t, SECRET); } catch { return null; }
}

/** Which verification steps a user still has to complete before using the dashboard. */
export function userNeeds(user, payload = {}) {
  const g = settings().general;
  const needs = [];
  if (g.email_verification && !user.ev) needs.push('email');
  if (g.sms_verification && !user.sv) needs.push('sms');
  if (user.ts && !payload.tv) needs.push('2fa');
  return needs;
}

export const loadAdmin = (id) => {
  const a = get('SELECT a.*, r.name AS role_name, r.permissions FROM admins a LEFT JOIN roles r ON r.id = a.role_id WHERE a.id = ?', id);
  if (!a) return null;
  a.perms = a.role_id ? (a.permissions || []) : ['*'];
  a.ts = a.ts ? 1 : 0;
  delete a.password;
  delete a.tsc;
  return a;
};

export const loadStaff = (id) => {
  const s = get('SELECT * FROM branch_staff WHERE id = ?', id);
  if (!s) return null;
  s.branch_ids = all('SELECT branch_id FROM branch_staff_branches WHERE staff_id = ?', id).map((r) => r.branch_id);
  delete s.password;
  return s;
};

/** Authenticate a guard: 'user' | 'admin' | 'staff'. */
export function auth(guard, { allowIncomplete = false } = {}) {
  return (req, _res, next) => {
    const p = readToken(req);
    if (!p || p.g !== guard) return next(new HttpError(401, 'Unauthenticated'));
    if (guard === 'user') {
      const u = get('SELECT * FROM users WHERE id = ?', p.sub);
      if (!u || revoked(u, p)) return next(new HttpError(401, 'Unauthenticated'));
      // An admin "logged in as" a customer can look but not move money or change anything.
      if (p.imp && !['GET', 'HEAD'].includes(req.method)) return next(new HttpError(403, 'Read-only: you are viewing this account as an admin'));
      if (!u.status) return next(new HttpError(403, 'Your account has been banned', { code: 'BANNED', reason: u.ban_reason }));
      const needs = userNeeds(u, p);
      if (needs.length && !allowIncomplete) return next(new HttpError(403, 'Account verification required', { code: 'AUTH_INCOMPLETE', needs }));
      req.user = u;
      req.token = p;
    } else if (guard === 'admin') {
      const a = loadAdmin(p.sub);
      if (!a || !a.status || revoked(a, p)) return next(new HttpError(401, 'Unauthenticated'));
      req.admin = a;
    } else {
      const s = loadStaff(p.sub);
      if (!s || !s.status || revoked(s, p)) return next(new HttpError(401, 'Unauthenticated'));
      if (p.imp && !['GET', 'HEAD'].includes(req.method)) return next(new HttpError(403, 'Read-only: you are viewing this staff account as an admin'));
      req.staff = s;
    }
    next();
  };
}

/** Try any guard (used for file downloads). */
export function anyAuth(req, _res, next) {
  const p = readToken(req);
  if (!p) return next(new HttpError(401, 'Unauthenticated'));
  req.principal = p;
  next();
}

export const can = (perm) => (req, _res, next) => {
  const perms = req.admin?.perms || [];
  if (perms.includes('*') || perms.includes(perm)) return next();
  next(new HttpError(403, 'You do not have permission for this action'));
};

/** Only super admins (no role) may manage admins and roles, so nobody can grant themselves more power. */
export const superOnly = (req, _res, next) => {
  if (req.admin?.perms?.includes('*')) return next();
  next(new HttpError(403, 'Only a super admin can do this'));
};

export const moduleOn = (name) => (_req, _res, next) => {
  if (settings().modules[name]) return next();
  next(new HttpError(403, 'This feature is currently disabled', { code: 'MODULE_DISABLED' }));
};

export const kycDone = (req, _res, next) => {
  const s = settings();
  if (!s.general.kyc_required || !s.modules.kyc || req.user.kv === 1) return next();
  next(new HttpError(403, req.user.kv === 2 ? 'Your KYC verification is under review' : 'Please complete KYC verification first', { code: 'KYC_REQUIRED', kv: req.user.kv }));
};

export const publicUser = (u) => {
  if (!u) return u;
  const { password, tsc, ver_code, ...rest } = u;
  return rest;
};

// Very small in-memory rate limiter for auth endpoints.
const hits = new Map();
const fails = new Map();
setInterval(() => {
  const t = Date.now();
  for (const [k, arr] of hits) if (!arr.length || t - arr[arr.length - 1] > 3600000) hits.delete(k);
  for (const [k, f] of fails) if (f.until < t && t - f.last > 3600000) fails.delete(k);
}, 600000).unref();

// Per-account lockout: stops password guessing spread across many IP addresses.
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60000;
const failKey = (guard, id) => `${guard}:${String(id || '').trim().toLowerCase()}`;
export function assertNotLocked(guard, id) {
  const f = fails.get(failKey(guard, id));
  if (f && f.until > Date.now()) throw new HttpError(429, 'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.');
}
export function loginFailed(guard, id) {
  const k = failKey(guard, id);
  const f = fails.get(k) || { count: 0, until: 0, last: 0 };
  f.count += 1;
  f.last = Date.now();
  if (f.count >= LOCK_AFTER) { f.until = Date.now() + LOCK_MS; f.count = 0; }
  fails.set(k, f);
}
export const loginOk = (guard, id) => fails.delete(failKey(guard, id));
export const rateLimit = (max = 10, windowMs = 60000) => (req, _res, next) => {
  const key = `${req.ip}:${req.baseUrl}${req.path}`;
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  if (arr.length > max) return next(new HttpError(429, 'Too many attempts. Please wait a minute and try again.'));
  next();
};
