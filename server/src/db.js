import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { int } from './util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
const dbPath = process.env.DB_PATH || path.join(ROOT, 'data', 'bank.db');
if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));

// Additive migrations for databases created before these columns existed.
const MIGRATIONS = [
  ['admins', 'ts', 'INTEGER NOT NULL DEFAULT 0'], // 2FA enabled
  ['admins', 'tsc', 'TEXT'], // 2FA secret
  ['admins', 'tokens_after', 'INTEGER NOT NULL DEFAULT 0'], // unix seconds; older sessions are revoked
  ['users', 'tokens_after', 'INTEGER NOT NULL DEFAULT 0'],
  ['branch_staff', 'tokens_after', 'INTEGER NOT NULL DEFAULT 0'],
];
for (const [table, col, def] of MIGRATIONS) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

// Columns stored as JSON text, parsed automatically on read.
const JSON_COLS = new Set(['form', 'detail', 'credentials', 'permissions', 'kyc_data', 'translations', 'attachments', 'shortcodes', 'payload', 'value']);

const norm = (params) => params.map((x) => {
  if (x === undefined) return null;
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (x !== null && typeof x === 'object') return JSON.stringify(x);
  return x;
});

const parse = (row) => {
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    if (JSON_COLS.has(k) && typeof v === 'string') {
      try { o[k] = JSON.parse(v); } catch { o[k] = v; }
    } else o[k] = v;
  }
  return o;
};

const cache = new Map();
const prep = (sql) => {
  let st = cache.get(sql);
  if (!st) { st = db.prepare(sql); cache.set(sql, st); }
  return st;
};

export const all = (sql, ...p) => prep(sql).all(...norm(p)).map(parse);
export const get = (sql, ...p) => {
  const r = prep(sql).get(...norm(p));
  return r ? parse(r) : undefined;
};
export const run = (sql, ...p) => prep(sql).run(...norm(p));
export const val = (sql, ...p) => {
  const r = prep(sql).get(...norm(p));
  return r ? Object.values(r)[0] : undefined;
};

export function insert(table, obj) {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return Number(run(sql, ...keys.map((k) => obj[k])).lastInsertRowid);
}

export function update(table, id, obj) {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  return run(sql, ...keys.map((k) => obj[k]), id).changes;
}

let depth = 0;
/** Synchronous transaction with nested savepoint support. Never await inside fn. */
export function tx(fn) {
  const sp = `sp${depth}`;
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth++;
  try {
    const r = fn();
    if (r instanceof Promise) throw new Error('tx() callback must be synchronous');
    depth--;
    db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return r;
  } catch (e) {
    depth--;
    db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  }
}

/** Paginate a SELECT. Reads ?page & ?per_page from the request. */
export function paginate(sql, params, req, perDefault = 20) {
  const page = Math.max(1, int(req.query.page, 1));
  const per = Math.min(100, Math.max(1, int(req.query.per_page, perDefault)));
  const total = val(`SELECT COUNT(*) FROM (${sql})`, ...params);
  const data = all(`${sql} LIMIT ? OFFSET ?`, ...params, per, (page - 1) * per);
  return { data, total, page, per_page: per, last_page: Math.max(1, Math.ceil(total / per)) };
}

/** Build a WHERE clause from a list of [condition, ...params] pairs (falsy entries skipped). */
export function where(parts) {
  const conds = [];
  const params = [];
  for (const p of parts) {
    if (!p) continue;
    const [c, ...ps] = p;
    conds.push(c);
    params.push(...ps);
  }
  return { sql: conds.length ? ` WHERE ${conds.join(' AND ')}` : '', params };
}
