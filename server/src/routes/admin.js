import { Router } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { get, all, insert, update, run, val, tx, paginate, where, db } from '../db.js';
import { settings, saveSetting, DEFAULTS } from '../settings.js';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { auth, can, sign, loadAdmin, publicUser, PERMISSIONS, superOnly, revokeSessions } from '../auth.js';
import { notify, sendEmail, sendSms } from '../notify.js';
import { credit, debit } from '../ledger.js';
import { completeDeposit, rejectDeposit, decideWithdrawal, decideTransfer, decideLoan, JOBS, runAllJobs } from '../banking.js';
import { DRIVERS, driverInfo } from '../gateways.js';
import { multipart, saveFile } from '../files.js';
import { cleanFormDef } from '../forms.js';
import { crud, pick } from '../crud.js';
import { ah, fail, need, amountIn, int, isEmail, fmt, now } from '../util.js';

const r = Router();
r.use(auth('admin'));

// Audit trail: record every successful change an admin makes. Secrets are redacted.
const SECRET_KEY = /pass|secret|token|key|tsc|code/i;
const redact = (v, depth = 0) => {
  if (depth > 3 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redact(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(x, depth + 1)]));
};
r.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    try {
      const files = (req.files || []).map((f) => f.originalname);
      const detail = JSON.stringify({ body: redact(req.body || {}), ...(files.length ? { files } : {}) }).slice(0, 4000);
      insert('admin_audit', { admin_id: req.admin.id, admin_username: req.admin.username, method: req.method, path: req.originalUrl.slice(0, 300), detail, ip: req.ip });
    } catch (e) { console.error('audit log failed', e); }
  });
  next();
});

r.get('/audit', can('reports'), (req, res) => {
  const w = where([req.query.admin_id && ['admin_id = ?', int(req.query.admin_id)], req.query.search && ['path LIKE ?', `%${req.query.search}%`]]);
  res.ok(paginate(`SELECT * FROM admin_audit${w.sql} ORDER BY id DESC`, w.params, req, 50));
});

// Managing admins and roles is reserved to super admins (prevents self-promotion).
r.use(['/admins', '/roles', '/permissions'], superOnly);

// ------------------------------------------------------------------ self
r.get('/me', (req, res) => res.ok({
  admin: req.admin,
  unread: val('SELECT COUNT(*) FROM admin_notifications WHERE is_read = 0'),
  pending: {
    deposits: val('SELECT COUNT(*) FROM deposits WHERE status = 2'),
    withdrawals: val('SELECT COUNT(*) FROM withdrawals WHERE status = 2'),
    transfers: val('SELECT COUNT(*) FROM transfers WHERE status = 0'),
    loans: val('SELECT COUNT(*) FROM loans WHERE status = 0'),
    kyc: val('SELECT COUNT(*) FROM users WHERE kv = 2'),
    tickets: val('SELECT COUNT(*) FROM support_tickets WHERE status IN (0,2)'),
  },
}));

r.put('/profile', multipart, (req, res) => {
  need(req.body, ['name', 'email']);
  if (!isEmail(req.body.email)) fail('Invalid email');
  const patch = { name: req.body.name, email: req.body.email };
  const img = req.files?.find((f) => f.fieldname === 'image');
  if (img) patch.image = saveFile(img, 'public', null, 'jpg,jpeg,png,webp');
  update('admins', req.admin.id, patch);
  res.ok({ message: 'Profile updated', admin: loadAdmin(req.admin.id) });
});

r.post('/password', ah(async (req, res) => {
  need(req.body, ['current_password', 'password']);
  const a = get('SELECT password FROM admins WHERE id = ?', req.admin.id);
  if (!(await bcrypt.compare(String(req.body.current_password), a.password))) fail('Current password is incorrect');
  if (String(req.body.password).length < 8) fail('Password must be at least 8 characters');
  if (req.body.password !== req.body.password_confirmation) fail('Password confirmation does not match');
  update('admins', req.admin.id, { password: await bcrypt.hash(String(req.body.password), 10) });
  revokeSessions('admin', req.admin.id);
  res.ok({ message: 'Password changed', token: sign('admin', req.admin.id) });
}));

// ------------------------------------------------------------------ own two-factor authentication
r.get('/2fa', ah(async (req, res) => {
  const a = get('SELECT username, ts, tsc FROM admins WHERE id = ?', req.admin.id);
  if (a.ts) return res.ok({ enabled: true });
  let secret = a.tsc;
  if (!secret) { secret = authenticator.generateSecret(); update('admins', req.admin.id, { tsc: secret }); }
  const uri = authenticator.keyuri(`admin:${a.username}`, settings().general.site_name, secret);
  res.ok({ enabled: false, secret, qr: await QRCode.toDataURL(uri) });
}));
r.post('/2fa/enable', (req, res) => {
  const a = get('SELECT tsc FROM admins WHERE id = ?', req.admin.id);
  if (!a.tsc || !authenticator.check(String(req.body.code || ''), a.tsc)) fail('Invalid authenticator code');
  update('admins', req.admin.id, { ts: 1 });
  revokeSessions('admin', req.admin.id);
  res.ok({ message: 'Two-factor authentication enabled', token: sign('admin', req.admin.id) });
});
r.post('/2fa/disable', (req, res) => {
  const a = get('SELECT ts, tsc FROM admins WHERE id = ?', req.admin.id);
  if (!a.ts || !authenticator.check(String(req.body.code || ''), a.tsc || '')) fail('Invalid authenticator code');
  update('admins', req.admin.id, { ts: 0, tsc: null });
  res.ok({ message: 'Two-factor authentication disabled' });
});

r.get('/notifications', (req, res) => res.ok(paginate('SELECT n.*, u.username FROM admin_notifications n LEFT JOIN users u ON u.id = n.user_id ORDER BY n.id DESC', [], req)));
r.post('/notifications/read-all', (_req, res) => { run('UPDATE admin_notifications SET is_read = 1'); res.ok({ message: 'Done' }); });
r.post('/notifications/:id/read', (req, res) => { run('UPDATE admin_notifications SET is_read = 1 WHERE id = ?', req.params.id); res.ok({}); });
r.delete('/notifications', (_req, res) => { run('DELETE FROM admin_notifications WHERE is_read = 1'); res.ok({ message: 'Read notifications cleared' }); });

// ------------------------------------------------------------------ dashboard
r.get('/dashboard', can('dashboard'), (_req, res) => {
  const v = (sql, ...p) => val(sql, ...p) || 0;
  const months = all(`WITH RECURSIVE m(n, d) AS (SELECT 0, date('now','start of month') UNION ALL SELECT n+1, date(d,'-1 month') FROM m WHERE n < 11)
    SELECT strftime('%Y-%m', d) AS month,
      (SELECT COALESCE(SUM(amount),0) FROM deposits WHERE status = 1 AND strftime('%Y-%m', created_at) = strftime('%Y-%m', d)) AS deposit_amount,
      (SELECT COALESCE(SUM(amount),0) FROM withdrawals WHERE status = 1 AND strftime('%Y-%m', created_at) = strftime('%Y-%m', d)) AS withdraw_amount
    FROM m ORDER BY month`);
  res.ok({
    users: {
      total: v('SELECT COUNT(*) FROM users'), active: v('SELECT COUNT(*) FROM users WHERE status = 1'),
      banned: v('SELECT COUNT(*) FROM users WHERE status = 0'), email_unverified: v('SELECT COUNT(*) FROM users WHERE ev = 0'),
      mobile_unverified: v('SELECT COUNT(*) FROM users WHERE sv = 0'), kyc_pending: v('SELECT COUNT(*) FROM users WHERE kv = 2'),
      total_balance: v('SELECT SUM(balance) FROM users'),
    },
    deposits: {
      total_amount: v('SELECT SUM(amount) FROM deposits WHERE status = 1'), charge_amount: v('SELECT SUM(charge) FROM deposits WHERE status = 1'),
      pending: v('SELECT COUNT(*) FROM deposits WHERE status = 2'), rejected: v('SELECT COUNT(*) FROM deposits WHERE status = 3'),
    },
    withdrawals: {
      total_amount: v('SELECT SUM(amount) FROM withdrawals WHERE status = 1'), charge_amount: v('SELECT SUM(charge) FROM withdrawals WHERE status = 1'),
      pending: v('SELECT COUNT(*) FROM withdrawals WHERE status = 2'), rejected: v('SELECT COUNT(*) FROM withdrawals WHERE status = 3'),
    },
    transfers: {
      own_amount: v("SELECT SUM(amount) FROM transfers WHERE type = 'own' AND status = 1"),
      other_amount: v("SELECT SUM(amount) FROM transfers WHERE type = 'other' AND status = 1"),
      wire_amount: v("SELECT SUM(amount) FROM transfers WHERE type = 'wire' AND status = 1"),
      pending: v('SELECT COUNT(*) FROM transfers WHERE status = 0'),
    },
    products: {
      dps_running: v('SELECT COUNT(*) FROM dps WHERE status = 1'), dps_matured: v('SELECT COUNT(*) FROM dps WHERE status = 2'),
      dps_due: v('SELECT COUNT(*) FROM dps WHERE status = 1 AND next_installment_at < ?', now()),
      fdr_running: v('SELECT COUNT(*) FROM fdr WHERE status = 1'), fdr_locked_amount: v('SELECT SUM(amount) FROM fdr WHERE status = 1'),
      loan_running: v('SELECT COUNT(*) FROM loans WHERE status = 1'), loan_pending: v('SELECT COUNT(*) FROM loans WHERE status = 0'),
      loan_due: v('SELECT COUNT(*) FROM loans WHERE status = 1 AND next_installment_at < ?', now()),
      loan_outstanding_amount: v('SELECT SUM(per_installment * (total_installment - given_installment)) FROM loans WHERE status = 1'),
    },
    months,
    recent_transactions: all('SELECT t.*, u.username FROM transactions t JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 8'),
    recent_users: all('SELECT id, username, email, account_number, created_at FROM users ORDER BY id DESC LIMIT 6'),
  });
});

// ------------------------------------------------------------------ users
const USER_FILTERS = {
  active: 'u.status = 1', banned: 'u.status = 0', email_unverified: 'u.ev = 0', mobile_unverified: 'u.sv = 0',
  kyc_unverified: 'u.kv = 0', kyc_pending: 'u.kv = 2', with_balance: 'u.balance > 0',
};

r.get('/users', can('users'), (req, res) => {
  const q = req.query;
  const w = where([
    USER_FILTERS[q.filter] && [USER_FILTERS[q.filter]],
    q.search && ['(u.username LIKE ? OR u.email LIKE ? OR u.account_number LIKE ? OR u.firstname || \' \' || u.lastname LIKE ? OR u.mobile LIKE ?)', ...Array(5).fill(`%${q.search}%`)],
    q.branch_id && ['u.branch_id = ?', int(q.branch_id)],
  ]);
  res.ok(paginate(`SELECT u.id, u.account_number, u.firstname, u.lastname, u.username, u.email, u.mobile, u.country, u.balance, u.status, u.ev, u.sv, u.kv, u.created_at, b.name AS branch_name
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id${w.sql} ORDER BY u.id DESC`, w.params, req));
});

r.get('/users/:id', can('users'), (req, res) => {
  const u = get('SELECT u.*, b.name AS branch_name, s.name AS staff_name, rf.username AS referrer FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN branch_staff s ON s.id = u.branch_staff_id LEFT JOIN users rf ON rf.id = u.ref_by WHERE u.id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  const id = u.id;
  const v = (sql) => val(sql, id) || 0;
  res.ok({
    user: publicUser(u),
    stats: {
      deposit_amount: v('SELECT SUM(amount) FROM deposits WHERE user_id = ? AND status = 1'),
      withdraw_amount: v('SELECT SUM(amount) FROM withdrawals WHERE user_id = ? AND status = 1'),
      transfer_amount: v('SELECT SUM(amount) FROM transfers WHERE user_id = ? AND status = 1'),
      transactions: v('SELECT COUNT(*) FROM transactions WHERE user_id = ?'),
      dps: v('SELECT COUNT(*) FROM dps WHERE user_id = ?'), fdr: v('SELECT COUNT(*) FROM fdr WHERE user_id = ?'),
      loans: v('SELECT COUNT(*) FROM loans WHERE user_id = ?'), referrals: v('SELECT COUNT(*) FROM users WHERE ref_by = ?'),
    },
    logins: all('SELECT * FROM user_logins WHERE user_id = ? ORDER BY id DESC LIMIT 10', id),
  });
});

r.put('/users/:id', can('users'), (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  const data = pick(req.body, {
    firstname: 'text', lastname: 'text', email: 'text', mobile: 'text', country: 'text', city: 'text', state: 'text',
    address: 'text', zip: 'text', ev: 'bool', sv: 'bool', ts: 'bool', kv: 'int',
  }, { partial: true });
  if (data.email && !isEmail(data.email)) fail('Invalid email');
  if (data.email && get('SELECT 1 FROM users WHERE email = ? AND id != ?', data.email, u.id)) fail('Email already in use');
  if (data.kv !== undefined && ![0, 1, 2].includes(data.kv)) fail('Invalid KYC status');
  if (data.ts === 1 && !u.tsc) delete data.ts; // can only disable 2FA from admin
  if (data.ts === 0) data.tsc = null;
  update('users', u.id, data);
  res.ok({ message: 'User updated' });
});

r.post('/users/:id/balance', can('users'), (req, res) => {
  need(req.body, ['amount', 'type']);
  const amount = amountIn(req.body.amount);
  const remark = String(req.body.remark || '').trim() || (req.body.type === 'add' ? 'Added by admin' : 'Subtracted by admin');
  const u = get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  tx(() => {
    if (req.body.type === 'add') credit(u.id, amount, 'balance_add', remark);
    else if (req.body.type === 'sub') debit(u.id, amount, 0, 'balance_subtract', remark);
    else fail('Invalid type');
  });
  notify(u, req.body.type === 'add' ? 'BAL_ADD' : 'BAL_SUB', { amount: fmt(amount), remark, post_balance: fmt(val('SELECT balance FROM users WHERE id = ?', u.id)) });
  res.ok({ message: `Balance ${req.body.type === 'add' ? 'added' : 'subtracted'}` });
});

r.post('/users/:id/status', can('users'), (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  if (u.status) {
    need(req.body, ['reason']);
    update('users', u.id, { status: 0, ban_reason: req.body.reason });
  } else update('users', u.id, { status: 1, ban_reason: null });
  res.ok({ message: u.status ? 'User banned' : 'User unbanned' });
});

r.post('/users/:id/login-as', can('users'), (req, res) => {
  const u = get('SELECT id FROM users WHERE id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  res.ok({ token: sign('user', u.id, { tv: true, imp: req.admin.id }) });
});

r.post('/users/:id/kyc', can('kyc'), (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u || u.kv !== 2) fail('No pending KYC for this user');
  if (req.body.approve) {
    update('users', u.id, { kv: 1, kyc_reject_reason: null });
    notify(u, 'KYC_APPROVE', {});
  } else {
    need(req.body, ['reason']);
    update('users', u.id, { kv: 0, kyc_reject_reason: req.body.reason });
    notify(u, 'KYC_REJECT', { reason: req.body.reason });
  }
  res.ok({ message: req.body.approve ? 'KYC approved' : 'KYC rejected' });
});

function sendCustom(u, via, subject, message) {
  const g = settings();
  if (via !== 'sms') {
    const html = g.mail.global_template.replace(/\{\{\s*message\s*\}\}/g, message.replace(/\n/g, '<br>'))
      .replace(/\{\{\s*site_name\s*\}\}/g, g.general.site_name).replace(/\{\{\s*fullname\s*\}\}/g, `${u.firstname} ${u.lastname}`);
    sendEmail(u.email, subject, html, u.id);
  }
  if (via !== 'email' && u.mobile) sendSms(u.mobile, message, u.id);
  insert('user_notifications', { user_id: u.id, title: subject, body: message });
}

r.post('/users/:id/notify', can('users'), (req, res) => {
  need(req.body, ['subject', 'message']);
  const u = get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u) fail('User not found', 404);
  sendCustom(u, req.body.via, req.body.subject, req.body.message);
  res.ok({ message: 'Notification sent' });
});

r.post('/users/notify-all', can('users'), (req, res) => {
  need(req.body, ['subject', 'message']);
  const users = all(`SELECT * FROM users WHERE status = 1${USER_FILTERS[req.body.filter] ? ` AND ${USER_FILTERS[req.body.filter].replace(/u\./g, '')}` : ''}`);
  users.forEach((u, i) => setTimeout(() => sendCustom(u, req.body.via, req.body.subject, req.body.message), i * 50));
  res.ok({ message: `Queued for ${users.length} user(s)` });
});

r.get('/users/:id/transactions', can('users'), (req, res) => {
  res.ok(paginate('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC', [req.params.id], req));
});

// ------------------------------------------------------------------ KYC form
r.get('/kyc/form', can('kyc'), (_req, res) => res.ok(settings().kyc_form));
r.put('/kyc/form', can('kyc'), (req, res) => res.ok({ message: 'KYC form saved', form: saveSetting('kyc_form', cleanFormDef(req.body.form)) }));

// ------------------------------------------------------------------ deposits
const DEP_SQL = `SELECT d.*, u.username, u.account_number, g.name AS gateway_name, b.name AS branch_name, s.name AS staff_name FROM deposits d
  JOIN users u ON u.id = d.user_id LEFT JOIN gateways g ON g.id = d.gateway_id LEFT JOIN branches b ON b.id = d.branch_id LEFT JOIN branch_staff s ON s.id = d.staff_id`;

r.get('/deposits', can('deposits'), (req, res) => {
  const q = req.query;
  const w = where([
    q.status !== undefined && q.status !== '' ? ['d.status = ?', int(q.status)] : ['d.status != 0'],
    q.search && ['(d.trx LIKE ? OR u.username LIKE ?)', `%${q.search}%`, `%${q.search}%`],
    q.gateway_id && ['d.gateway_id = ?', int(q.gateway_id)],
    q.from && ['d.created_at >= ?', `${q.from} 00:00:00`], q.to && ['d.created_at <= ?', `${q.to} 23:59:59`],
  ]);
  res.ok(paginate(`${DEP_SQL}${w.sql} ORDER BY d.id DESC`, w.params, req));
});
r.get('/deposits/:id', can('deposits'), (req, res) => {
  const d = get(`${DEP_SQL} WHERE d.id = ?`, req.params.id);
  if (!d) fail('Not found', 404);
  res.ok(d);
});
r.post('/deposits/:id/approve', can('deposits'), (req, res) => {
  const d = get('SELECT status FROM deposits WHERE id = ?', req.params.id);
  if (!d || d.status !== 2) fail('Only pending deposits can be approved');
  completeDeposit(int(req.params.id), req.body.feedback);
  res.ok({ message: 'Deposit approved' });
});
r.post('/deposits/:id/reject', can('deposits'), (req, res) => {
  need(req.body, ['feedback']);
  rejectDeposit(int(req.params.id), req.body.feedback);
  res.ok({ message: 'Deposit rejected' });
});

// ------------------------------------------------------------------ gateways
const MASK = '••••••••';
r.get('/gateways', can('gateways'), (_req, res) => {
  // Never send stored secrets back to the browser; show a mask when one is set.
  const gateways = all('SELECT * FROM gateways ORDER BY type, name').map((g) => {
    const secrets = (DRIVERS[g.code]?.credentials || []).filter((c) => c.secret).map((c) => c.key);
    const creds = { ...g.credentials };
    for (const k of secrets) if (creds[k]) creds[k] = MASK;
    return { ...g, credentials: creds };
  });
  res.ok({ gateways, drivers: driverInfo() });
});
const GW_SPEC = { name: 'text', status: 'bool', currency: 'text', rate: 'num', min_amount: 'money', max_amount: 'money', fixed_charge: 'money', percent_charge: 'num', instructions: 'text', form: 'form', credentials: 'json' };
r.post('/gateways', can('gateways'), (req, res) => {
  const data = pick(req.body, GW_SPEC, { required: ['name', 'currency', 'rate'] });
  delete data.credentials;
  if (!(data.rate > 0)) fail('Rate must be greater than zero');
  const id = insert('gateways', { ...data, type: 'manual', code: `manual_${Date.now()}` });
  res.ok({ message: 'Manual gateway created', item: get('SELECT * FROM gateways WHERE id = ?', id) });
});
r.put('/gateways/:id', can('gateways'), (req, res) => {
  const g = get('SELECT * FROM gateways WHERE id = ?', req.params.id);
  if (!g) fail('Not found', 404);
  const data = pick(req.body, GW_SPEC, { partial: true });
  if (data.rate !== undefined && !(data.rate > 0)) fail('Rate must be greater than zero');
  if (g.type === 'auto') {
    delete data.form;
    if (data.credentials) {
      const allowed = (DRIVERS[g.code]?.credentials || []).map((c) => c.key);
      data.credentials = Object.fromEntries(allowed.map((k) => {
        const v = data.credentials[k];
        return [k, String(v === undefined || v === MASK ? (g.credentials[k] ?? '') : v).trim()];
      }));
    }
  } else delete data.credentials;
  update('gateways', g.id, data);
  res.ok({ message: 'Gateway saved' });
});
r.delete('/gateways/:id', can('gateways'), (req, res) => {
  const g = get('SELECT * FROM gateways WHERE id = ?', req.params.id);
  if (!g || g.type !== 'manual') fail('Only manual gateways can be deleted');
  run('DELETE FROM gateways WHERE id = ?', g.id);
  res.ok({ message: 'Deleted' });
});

// ------------------------------------------------------------------ withdraw methods & withdrawals
crud(r, '/withdraw-methods', 'withdraw_methods', {
  name: 'text', currency: 'text', rate: 'num', min_amount: 'money', max_amount: 'money', fixed_charge: 'money',
  percent_charge: 'num', form: 'form', instructions: 'text', status: 'bool',
}, 'withdraw_methods', { required: ['name', 'currency', 'rate'] });

const WD_SQL = `SELECT w.*, u.username, u.account_number, m.name AS method_name, b.name AS branch_name, s.name AS staff_name FROM withdrawals w
  JOIN users u ON u.id = w.user_id LEFT JOIN withdraw_methods m ON m.id = w.method_id LEFT JOIN branches b ON b.id = w.branch_id LEFT JOIN branch_staff s ON s.id = w.staff_id`;
r.get('/withdrawals', can('withdrawals'), (req, res) => {
  const q = req.query;
  const w = where([
    q.status !== undefined && q.status !== '' && ['w.status = ?', int(q.status)],
    q.search && ['(w.trx LIKE ? OR u.username LIKE ?)', `%${q.search}%`, `%${q.search}%`],
    q.from && ['w.created_at >= ?', `${q.from} 00:00:00`], q.to && ['w.created_at <= ?', `${q.to} 23:59:59`],
  ]);
  res.ok(paginate(`${WD_SQL}${w.sql} ORDER BY w.id DESC`, w.params, req));
});
r.get('/withdrawals/:id', can('withdrawals'), (req, res) => {
  const w = get(`${WD_SQL} WHERE w.id = ?`, req.params.id);
  if (!w) fail('Not found', 404);
  res.ok(w);
});
r.post('/withdrawals/:id/approve', can('withdrawals'), (req, res) => { decideWithdrawal(int(req.params.id), true, req.body.feedback); res.ok({ message: 'Withdrawal approved' }); });
r.post('/withdrawals/:id/reject', can('withdrawals'), (req, res) => { need(req.body, ['feedback']); decideWithdrawal(int(req.params.id), false, req.body.feedback); res.ok({ message: 'Withdrawal rejected and refunded' }); });

// ------------------------------------------------------------------ transfers
const TR_SQL = `SELECT t.*, u.username, u.account_number AS sender_account, b.short_name, b.account_number, b.account_name, b.detail AS beneficiary_detail, ob.name AS bank_name
  FROM transfers t JOIN users u ON u.id = t.user_id LEFT JOIN beneficiaries b ON b.id = t.beneficiary_id LEFT JOIN other_banks ob ON ob.id = b.bank_id`;
r.get('/transfers', can('transfers'), (req, res) => {
  const q = req.query;
  const w = where([
    ['own', 'other', 'wire'].includes(q.type) && ['t.type = ?', q.type],
    q.status !== undefined && q.status !== '' && ['t.status = ?', int(q.status)],
    q.search && ['(t.trx LIKE ? OR u.username LIKE ?)', `%${q.search}%`, `%${q.search}%`],
  ]);
  res.ok(paginate(`${TR_SQL}${w.sql} ORDER BY t.id DESC`, w.params, req));
});
r.get('/transfers/:id', can('transfers'), (req, res) => {
  const t = get(`${TR_SQL} WHERE t.id = ?`, req.params.id);
  if (!t) fail('Not found', 404);
  if (t.beneficiary_detail && typeof t.beneficiary_detail === 'string') t.beneficiary_detail = JSON.parse(t.beneficiary_detail);
  res.ok(t);
});
r.post('/transfers/:id/approve', can('transfers'), (req, res) => { decideTransfer(int(req.params.id), true); res.ok({ message: 'Transfer marked as completed' }); });
r.post('/transfers/:id/reject', can('transfers'), (req, res) => { need(req.body, ['reason']); decideTransfer(int(req.params.id), false, req.body.reason); res.ok({ message: 'Transfer rejected and refunded' }); });

crud(r, '/other-banks', 'other_banks', {
  name: 'text', min_amount: 'money', max_amount: 'money', fixed_charge: 'money', percent_charge: 'num', daily_limit: 'money',
  monthly_limit: 'money', daily_count: 'int', monthly_count: 'int', processing_time: 'text', instructions: 'text', form: 'form', status: 'bool',
}, 'other_banks', { required: ['name'] });

// ------------------------------------------------------------------ DPS / FDR / Loans
const minMax = (d) => { if (d.min_amount !== undefined && d.max_amount !== undefined && d.min_amount > d.max_amount) fail('Minimum cannot exceed maximum'); };
crud(r, '/dps-plans', 'dps_plans', {
  name: 'text', per_installment: 'money', installment_interval: 'int', total_installment: 'int', interest_rate: 'num',
  delay_value: 'int', fixed_charge: 'money', percent_charge: 'num', status: 'bool',
}, 'dps', {
  required: ['name', 'per_installment', 'installment_interval', 'total_installment', 'interest_rate'],
  validate: (d) => { if (d.per_installment === 0 || d.installment_interval === 0 || d.total_installment === 0) fail('Installment, interval and count must be greater than zero'); },
});
crud(r, '/fdr-plans', 'fdr_plans', {
  name: 'text', interest_rate: 'num', installment_interval: 'int', locked_days: 'int', min_amount: 'money', max_amount: 'money', status: 'bool',
}, 'fdr', { required: ['name', 'interest_rate', 'installment_interval', 'locked_days', 'min_amount', 'max_amount'], validate: (d) => { minMax(d); if (d.installment_interval === 0) fail('Interval must be greater than zero'); } });
crud(r, '/loan-plans', 'loan_plans', {
  name: 'text', min_amount: 'money', max_amount: 'money', installment_percent: 'num', installment_interval: 'int', total_installment: 'int',
  delay_value: 'int', fixed_charge: 'money', percent_charge: 'num', instructions: 'text', form: 'form', status: 'bool',
}, 'loans', { required: ['name', 'min_amount', 'max_amount', 'installment_percent', 'installment_interval', 'total_installment'], validate: (d) => { minMax(d); if (d.installment_interval === 0 || d.total_installment === 0) fail('Interval and installment count must be greater than zero'); } });

function productList(table, perm, extraFilters) {
  r.get(`/${table}`, can(perm), (req, res) => {
    const q = req.query;
    const w = where([
      q.status !== undefined && q.status !== '' && (q.status === 'due' ? [`x.status = 1 AND x.next_installment_at < ?`, now()] : ['x.status = ?', int(q.status)]),
      q.search && [`(x.${extraFilters} LIKE ? OR u.username LIKE ?)`, `%${q.search}%`, `%${q.search}%`],
      q.user_id && ['x.user_id = ?', int(q.user_id)],
    ]);
    res.ok(paginate(`SELECT x.*, u.username, u.account_number FROM ${table} x JOIN users u ON u.id = x.user_id${w.sql} ORDER BY x.id DESC`, w.params, req));
  });
  r.get(`/${table}/:id`, can(perm), (req, res) => {
    const row = get(`SELECT x.*, u.username, u.account_number, u.balance AS user_balance FROM ${table} x JOIN users u ON u.id = x.user_id WHERE x.id = ?`, req.params.id);
    if (!row) fail('Not found', 404);
    const kind = table === 'loans' ? 'loan' : table;
    res.ok({ ...row, installments: all('SELECT * FROM installments WHERE kind = ? AND ref_id = ? ORDER BY id', kind, row.id) });
  });
}
productList('dps', 'dps', 'dps_number');
productList('fdr', 'fdr', 'fdr_number');
productList('loans', 'loans', 'loan_number');
r.post('/loans/:id/approve', can('loans'), (req, res) => { decideLoan(int(req.params.id), true, req.body.feedback); res.ok({ message: 'Loan approved and disbursed' }); });
r.post('/loans/:id/reject', can('loans'), (req, res) => { need(req.body, ['feedback']); decideLoan(int(req.params.id), false, req.body.feedback); res.ok({ message: 'Loan rejected' }); });

// ------------------------------------------------------------------ branches & staff
crud(r, '/branches', 'branches', {
  name: 'text', code: 'text', routing_number: 'text', swift_code: 'text', email: 'text', mobile: 'text', address: 'text', map_location: 'text', status: 'bool',
}, 'branches', {
  required: ['name', 'code'], order: 'name',
  validate: (d, id) => { if (d.code && get('SELECT 1 FROM branches WHERE code = ? AND id != ?', d.code, id || 0)) fail('Branch code already exists'); },
});

r.get('/staff', can('branch_staff'), (_req, res) => {
  const rows = all('SELECT id, name, email, mobile, address, designation, status, created_at FROM branch_staff ORDER BY id DESC');
  for (const s of rows) s.branches = all('SELECT b.id, b.name FROM branch_staff_branches x JOIN branches b ON b.id = x.branch_id WHERE x.staff_id = ?', s.id);
  res.ok(rows);
});
const saveStaff = async (req, id) => {
  const b = req.body;
  need(b, ['name', 'email']);
  if (!isEmail(b.email)) fail('Invalid email');
  if (get('SELECT 1 FROM branch_staff WHERE email = ? AND id != ?', b.email, id || 0)) fail('Email already in use');
  const branchIds = (Array.isArray(b.branch_ids) ? b.branch_ids : []).map(Number).filter(Boolean);
  if (!branchIds.length) fail('Assign at least one branch');
  const designation = int(b.designation) === 1 ? 1 : 0;
  if (designation === 0 && branchIds.length > 1) fail('An account officer can be assigned to one branch only');
  if (!id && String(b.password || '').length < 8) fail('Password must be at least 8 characters');
  const data = { name: b.name, email: b.email, mobile: b.mobile || null, address: b.address || null, designation, status: b.status === undefined ? 1 : (b.status ? 1 : 0) };
  if (b.password) {
    if (String(b.password).length < 8) fail('Password must be at least 8 characters');
    data.password = await bcrypt.hash(String(b.password), 10);
  }
  tx(() => {
    if (id) { update('branch_staff', id, data); if (b.password || !data.status) revokeSessions('staff', id); } else id = insert('branch_staff', data);
    run('DELETE FROM branch_staff_branches WHERE staff_id = ?', id);
    for (const bid of branchIds) insert('branch_staff_branches', { staff_id: id, branch_id: bid });
  });
};
r.post('/staff', can('branch_staff'), ah(async (req, res) => { await saveStaff(req); res.ok({ message: 'Staff created' }); }));
r.put('/staff/:id', can('branch_staff'), ah(async (req, res) => {
  if (!get('SELECT 1 FROM branch_staff WHERE id = ?', req.params.id)) fail('Not found', 404);
  await saveStaff(req, int(req.params.id));
  res.ok({ message: 'Staff saved' });
}));
r.post('/staff/:id/login-as', can('branch_staff'), (req, res) => {
  if (!get('SELECT 1 FROM branch_staff WHERE id = ?', req.params.id)) fail('Not found', 404);
  res.ok({ token: sign('staff', int(req.params.id), { imp: req.admin.id }) });
});

// ------------------------------------------------------------------ admins & roles
r.get('/permissions', can('roles'), (_req, res) => res.ok(PERMISSIONS));
crud(r, '/roles', 'roles', { name: 'text', permissions: 'json' }, 'roles', {
  required: ['name'], order: 'name',
  validate: (d) => { if (d.permissions && (!Array.isArray(d.permissions) || d.permissions.some((p) => !PERMISSIONS.includes(p)))) fail('Invalid permissions'); },
});
r.get('/admins', can('admins'), (_req, res) => res.ok(all('SELECT a.id, a.name, a.email, a.username, a.role_id, a.status, a.created_at, r.name AS role_name FROM admins a LEFT JOIN roles r ON r.id = a.role_id ORDER BY a.id')));
const saveAdmin = async (req, id) => {
  const b = req.body;
  need(b, ['name', 'email', 'username']);
  if (!isEmail(b.email)) fail('Invalid email');
  if (get('SELECT 1 FROM admins WHERE (email = ? OR username = ?) AND id != ?', b.email, b.username, id || 0)) fail('Email or username already in use');
  const data = { name: b.name, email: b.email, username: b.username, role_id: b.role_id ? int(b.role_id) : null, status: b.status === undefined ? 1 : (b.status ? 1 : 0) };
  if (id === req.admin.id && (data.role_id !== req.admin.role_id || !data.status)) fail('You cannot change your own role or status');
  if (!id && String(b.password || '').length < 8) fail('Password must be at least 8 characters');
  if (b.password) data.password = await bcrypt.hash(String(b.password), 10);
  if (id) { update('admins', id, data); if (b.password || !data.status) revokeSessions('admin', id); } else insert('admins', data);
};
r.post('/admins', can('admins'), ah(async (req, res) => { await saveAdmin(req); res.ok({ message: 'Admin created' }); }));
r.put('/admins/:id', can('admins'), ah(async (req, res) => { await saveAdmin(req, int(req.params.id)); res.ok({ message: 'Admin saved' }); }));
r.delete('/admins/:id', can('admins'), (req, res) => {
  if (int(req.params.id) === req.admin.id) fail('You cannot delete yourself');
  if (!get('SELECT role_id FROM admins WHERE id = ?', req.params.id)?.role_id && val('SELECT COUNT(*) FROM admins WHERE role_id IS NULL') <= 1) fail('Cannot delete the last super admin');
  run('DELETE FROM admins WHERE id = ?', req.params.id);
  res.ok({ message: 'Deleted' });
});

// ------------------------------------------------------------------ settings
const SETTING_PERM = { general: 'settings', modules: 'settings', own_transfer: 'settings', wire_transfer: 'wire_settings', referral: 'referral', mail: 'notifications', sms: 'notifications', frontend: 'frontend' };
r.get('/settings', (req, res) => {
  const s = settings();
  const out = {};
  for (const [k, p] of Object.entries(SETTING_PERM)) if (req.admin.perms.includes('*') || req.admin.perms.includes(p)) out[k] = s[k];
  res.ok(out);
});
r.put('/settings/:key', (req, res) => {
  const key = req.params.key;
  const perm = SETTING_PERM[key];
  if (!perm) fail('Unknown setting', 404);
  if (!req.admin.perms.includes('*') && !req.admin.perms.includes(perm)) fail('You do not have permission for this action', 403);
  const def = DEFAULTS[key];
  const body = req.body || {};
  const value = {};
  for (const k of Object.keys(def)) {
    if (body[k] === undefined) continue;
    const d = def[k];
    if (typeof d === 'boolean') value[k] = !!body[k];
    else if (typeof d === 'number') { const n = Number(body[k]); if (!Number.isFinite(n) || n < 0) fail(`${k.replace(/_/g, ' ')} must be a valid number`); value[k] = n; }
    else if (Array.isArray(d)) value[k] = k === 'form' ? cleanFormDef(body[k]) : body[k];
    else value[k] = String(body[k]);
  }
  if (key === 'referral' && value.deposit_levels) value.deposit_levels = value.deposit_levels.map(Number).filter((n) => Number.isFinite(n) && n >= 0).slice(0, 10);
  res.ok({ message: 'Settings saved', value: saveSetting(key, value) });
});

r.get('/templates', can('notifications'), (_req, res) => res.ok(all('SELECT * FROM notification_templates ORDER BY name')));
r.put('/templates/:id', can('notifications'), (req, res) => {
  update('notification_templates', req.params.id, pick(req.body, { subject: 'text', email_body: 'text', sms_body: 'text', email_status: 'bool', sms_status: 'bool' }, { partial: true }));
  res.ok({ message: 'Template saved' });
});
r.post('/notifications/test', can('notifications'), ah(async (req, res) => {
  if (req.body.via === 'sms') { need(req.body, ['to']); await sendSms(req.body.to, `Test SMS from ${settings().general.site_name}`); }
  else { if (!isEmail(req.body.to)) fail('Enter a valid email'); await sendEmail(req.body.to, 'Test email', '<p>Your mail configuration works.</p>'); }
  const last = get('SELECT status FROM notification_logs ORDER BY id DESC LIMIT 1');
  res.ok({ message: `Result: ${last?.status}` });
}));

// ------------------------------------------------------------------ reports
r.get('/reports/transactions', can('reports'), (req, res) => {
  const q = req.query;
  const w = where([
    q.search && ['(t.trx LIKE ? OR u.username LIKE ? OR t.details LIKE ?)', `%${q.search}%`, `%${q.search}%`, `%${q.search}%`],
    ['+', '-'].includes(q.type) && ['t.trx_type = ?', q.type], q.remark && ['t.remark = ?', q.remark],
    q.user_id && ['t.user_id = ?', int(q.user_id)], q.branch_id && ['t.branch_id = ?', int(q.branch_id)],
    q.from && ['t.created_at >= ?', `${q.from} 00:00:00`], q.to && ['t.created_at <= ?', `${q.to} 23:59:59`],
  ]);
  res.ok({
    ...paginate(`SELECT t.*, u.username, u.account_number, b.name AS branch_name FROM transactions t JOIN users u ON u.id = t.user_id LEFT JOIN branches b ON b.id = t.branch_id${w.sql} ORDER BY t.id DESC`, w.params, req),
    remarks: all('SELECT DISTINCT remark FROM transactions ORDER BY remark').map((x) => x.remark),
  });
});
r.get('/reports/logins', can('reports'), (req, res) => {
  const w = where([req.query.search && ['(u.username LIKE ? OR l.ip LIKE ?)', `%${req.query.search}%`, `%${req.query.search}%`], req.query.user_id && ['l.user_id = ?', int(req.query.user_id)]]);
  res.ok(paginate(`SELECT l.*, u.username FROM user_logins l JOIN users u ON u.id = l.user_id${w.sql} ORDER BY l.id DESC`, w.params, req));
});
r.get('/reports/notifications', can('reports'), (req, res) => {
  const w = where([req.query.search && ['(n.sent_to LIKE ? OR n.subject LIKE ?)', `%${req.query.search}%`, `%${req.query.search}%`], req.query.user_id && ['n.user_id = ?', int(req.query.user_id)]]);
  res.ok(paginate(`SELECT n.id, n.user_id, n.channel, n.sent_to, n.subject, n.status, n.created_at, n.message, u.username FROM notification_logs n LEFT JOIN users u ON u.id = n.user_id${w.sql} ORDER BY n.id DESC`, w.params, req));
});

// ------------------------------------------------------------------ support tickets
r.get('/tickets', can('tickets'), (req, res) => {
  const q = req.query;
  const w = where([
    q.status === 'pending' ? ['t.status IN (0,2)'] : q.status !== undefined && q.status !== '' && ['t.status = ?', int(q.status)],
    q.search && ['(t.ticket LIKE ? OR t.subject LIKE ? OR t.email LIKE ?)', `%${q.search}%`, `%${q.search}%`, `%${q.search}%`],
  ]);
  res.ok(paginate(`SELECT t.*, u.username FROM support_tickets t LEFT JOIN users u ON u.id = t.user_id${w.sql} ORDER BY CASE WHEN t.status IN (0,2) THEN 0 ELSE 1 END, t.priority DESC, t.last_reply DESC`, w.params, req));
});
r.get('/tickets/:id', can('tickets'), (req, res) => {
  const t = get('SELECT t.*, u.username FROM support_tickets t LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?', req.params.id);
  if (!t) fail('Not found', 404);
  res.ok({ ...t, messages: all('SELECT m.*, a.name AS admin_name FROM support_messages m LEFT JOIN admins a ON a.id = m.admin_id WHERE ticket_id = ? ORDER BY m.id', t.id) });
});
r.post('/tickets/:id/reply', can('tickets'), multipart, (req, res) => {
  const t = get('SELECT * FROM support_tickets WHERE id = ?', req.params.id);
  if (!t) fail('Not found', 404);
  need(req.body, ['message']);
  // Attachments are owned by the ticket's customer so they can download them.
  const files = (req.files || []).filter((f) => f.fieldname === 'attachments').slice(0, 5)
    .map((f) => ({ name: saveFile(f, t.user_id ? 'user' : 'public', t.user_id, 'jpg,jpeg,png,pdf,doc,docx'), original: f.originalname }));
  insert('support_messages', { ticket_id: t.id, admin_id: req.admin.id, message: String(req.body.message).slice(0, 5000), attachments: files });
  update('support_tickets', t.id, { status: 1, last_reply: now() });
  const u = t.user_id ? get('SELECT * FROM users WHERE id = ?', t.user_id) : { name: t.name, email: t.email };
  notify(u, 'ADMIN_SUPPORT_REPLY', { ticket_id: t.ticket, ticket_subject: t.subject, reply: req.body.message });
  res.ok({ message: 'Reply sent' });
});
r.post('/tickets/:id/close', can('tickets'), (req, res) => { update('support_tickets', req.params.id, { status: 3 }); res.ok({ message: 'Ticket closed' }); });
r.delete('/tickets/:id', can('tickets'), (req, res) => { run('DELETE FROM support_tickets WHERE id = ?', req.params.id); res.ok({ message: 'Ticket deleted' }); });

// ------------------------------------------------------------------ subscribers
r.get('/subscribers', can('subscribers'), (req, res) => res.ok(paginate('SELECT * FROM subscribers ORDER BY id DESC', [], req, 50)));
r.delete('/subscribers/:id', can('subscribers'), (req, res) => { run('DELETE FROM subscribers WHERE id = ?', req.params.id); res.ok({ message: 'Removed' }); });
r.post('/subscribers/send', can('subscribers'), (req, res) => {
  need(req.body, ['subject', 'message']);
  const subs = all('SELECT email FROM subscribers');
  const html = `<div style="font-family:Arial,sans-serif">${String(req.body.message).replace(/</g, '&lt;').replace(/\n/g, '<br>')}</div>`;
  subs.forEach((s, i) => setTimeout(() => sendEmail(s.email, req.body.subject, html), i * 50));
  res.ok({ message: `Email queued for ${subs.length} subscriber(s)` });
});

// ------------------------------------------------------------------ CMS: pages & languages
crud(r, '/pages', 'pages', { slug: 'text', title: 'text', content: 'text', in_menu: 'bool', in_footer: 'bool', status: 'bool' }, 'frontend', {
  required: ['slug', 'title'],
  validate: (d, id) => {
    if (d.slug !== undefined) {
      d.slug = d.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      if (!d.slug) fail('Invalid slug');
      if (get('SELECT 1 FROM pages WHERE slug = ? AND id != ?', d.slug, id || 0)) fail('Slug already exists');
    }
  },
});
crud(r, '/languages', 'languages', { code: 'text', name: 'text', is_default: 'bool', translations: 'json' }, 'languages', {
  required: ['code', 'name'], order: 'is_default DESC, name',
  validate: (d, id) => {
    if (d.code && get('SELECT 1 FROM languages WHERE code = ? AND id != ?', d.code, id || 0)) fail('Language code exists');
    if (d.translations !== undefined && (typeof d.translations !== 'object' || Array.isArray(d.translations))) fail('Translations must be an object of key → text');
    if (d.is_default) run('UPDATE languages SET is_default = 0');
  },
});

// ------------------------------------------------------------------ cron & system
r.get('/cron', can('cron'), (req, res) => res.ok({
  jobs: Object.keys(JOBS),
  logs: paginate('SELECT * FROM cron_logs ORDER BY id DESC', [], req, 30),
}));
r.post('/cron/run', can('cron'), (req, res) => {
  const job = req.body.job;
  res.ok({ message: 'Jobs executed', results: job && JOBS[job] ? [JOBS[job]()] : runAllJobs() });
});
r.delete('/cron/logs', can('cron'), (_req, res) => { run('DELETE FROM cron_logs'); res.ok({ message: 'Logs cleared' }); });

r.get('/system', can('system'), (_req, res) => {
  let dbSize = 0;
  try { dbSize = fs.statSync(db.location?.() || '').size; } catch { /* in-memory */ }
  res.ok({
    node: process.version, platform: `${process.platform} ${process.arch}`, uptime_seconds: Math.round(process.uptime()),
    memory_mb: Math.round(process.memoryUsage().rss / 1048576), db_size_kb: Math.round(dbSize / 1024),
    counts: Object.fromEntries(['users', 'transactions', 'deposits', 'withdrawals', 'transfers', 'dps', 'fdr', 'loans', 'support_tickets'].map((t) => [t, val(`SELECT COUNT(*) FROM ${t}`)])),
  });
});

export default r;
