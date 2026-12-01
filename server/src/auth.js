import jwt from 'jsonwebtoken';
import { get, all } from './db.js';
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

export const sign = (guard, id, extra = {}) => jwt.sign({ g: guard, sub: id, ...extra }, SECRET, { expiresIn: '7d' });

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
  delete a.password;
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
      if (!u) return next(new HttpError(401, 'Unauthenticated'));
      if (!u.status) return next(new HttpError(403, 'Your account has been banned', { code: 'BANNED', reason: u.ban_reason }));
      const needs = userNeeds(u, p);
      if (needs.length && !allowIncomplete) return next(new HttpError(403, 'Account verification required', { code: 'AUTH_INCOMPLETE', needs }));
      req.user = u;
      req.token = p;
    } else if (guard === 'admin') {
      const a = loadAdmin(p.sub);
      if (!a || !a.status) return next(new HttpError(401, 'Unauthenticated'));
      req.admin = a;
    } else {
      const s = loadStaff(p.sub);
      if (!s || !s.status) return next(new HttpError(401, 'Unauthenticated'));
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
export const rateLimit = (max = 10, windowMs = 60000) => (req, _res, next) => {
  const key = `${req.ip}:${req.baseUrl}${req.path}`;
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  if (arr.length > max) return next(new HttpError(429, 'Too many attempts. Please wait a minute and try again.'));
  next();
};
