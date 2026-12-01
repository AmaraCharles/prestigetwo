import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Throw an HTTP error (default 422 validation). */
export const fail = (message, status = 422, extra) => {
  throw new HttpError(status, message, extra);
};

/** Wrap async route handlers so errors reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- money: stored as integer cents everywhere in the DB ----------
export const toC = (v) => {
  if (v === '' || v === null || v === undefined) return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
/** Parse a positive amount coming from the client (decimal units) into cents. */
export const amountIn = (v, label = 'Amount') => {
  const c = toC(v);
  if (!(c > 0)) fail(`${label} must be greater than zero`);
  return c;
};
/** percent of a cents value */
export const pct = (cents, percent) => Math.round((cents * Number(percent || 0)) / 100);
export const fmt = (cents) => (cents / 100).toFixed(2);

// Keys whose numeric values are cents and are converted to decimal units on output.
export const MONEY = new Set([
  'balance', 'amount', 'charge', 'post_balance', 'final_amount', 'after_charge', 'min_amount', 'max_amount',
  'fixed_charge', 'per_installment', 'delay_charge', 'matured_amount', 'profit_total', 'daily_limit',
  'monthly_limit', 'delay_fixed_charge', 'payable', 'commission',
]);
// Convention: any key ending in _amount or _balance is also money (e.g. dashboard aggregates).
const isMoneyKey = (k) => MONEY.has(k) || /_amount$|_balance$/.test(k);

/** Deep-convert cents → decimal for API responses. */
export function serialize(v) {
  if (Array.isArray(v)) return v.map(serialize);
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === 'number' && isMoneyKey(k)) o[k] = val / 100;
      else o[k] = serialize(val);
    }
    return o;
  }
  return v;
}

// ---------- dates (SQLite-friendly UTC "YYYY-MM-DD HH:MM:SS") ----------
export const sqlDate = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
export const now = () => sqlDate(new Date());
export const parseDate = (s) => new Date(s.replace(' ', 'T') + 'Z');
export const addDays = (s, days) => {
  const d = s ? parseDate(s) : new Date();
  return sqlDate(new Date(d.getTime() + Number(days) * 86400000));
};
export const addMinutes = (s, m) => {
  const d = s ? parseDate(s) : new Date();
  return sqlDate(new Date(d.getTime() + m * 60000));
};
export const startOfDay = () => now().slice(0, 10) + ' 00:00:00';
export const startOfMonth = () => now().slice(0, 7) + '-01 00:00:00';

// ---------- identifiers ----------
export const trxId = () => crypto.randomBytes(6).toString('hex').toUpperCase();
export const digits = (len) => {
  let s = '';
  while (s.length < len) s += crypto.randomInt(0, 10);
  return s;
};
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

// ---------- request helpers ----------
export function need(body, fields) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || String(body[f]).trim() === '');
  if (missing.length) fail(`The ${missing.join(', ').replace(/_/g, ' ')} field${missing.length > 1 ? 's are' : ' is'} required`);
}
export const bool = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
export const int = (v, d = 0) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ''));

export function parseAgent(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Unknown';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
    : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  return { browser, os };
}
