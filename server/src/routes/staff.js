import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { get, all, insert, update, val, tx, paginate, where } from '../db.js';
import { auth, loadStaff, moduleOn, revokeSessions, sign } from '../auth.js';
import { notify } from '../notify.js';
import { credit, debit } from '../ledger.js';
import { newAccountNumber } from '../banking.js';
import { ah, fail, need, amountIn, isEmail, trxId, fmt, int, randomToken } from '../util.js';

const r = Router();
r.use(auth('staff'), moduleOn('branch'));

// Managers see everything in their branches; account officers only their own work.
const scope = (req, alias = 'x') => (req.staff.designation === 1
  ? [`${alias}.branch_id IN (${req.staff.branch_ids.map(() => '?').join(',') || 'NULL'})`, ...req.staff.branch_ids]
  : [`${alias}.staff_id = ?`, req.staff.id]);
const userScope = (req) => (req.staff.designation === 1
  ? [`u.branch_id IN (${req.staff.branch_ids.map(() => '?').join(',') || 'NULL'})`, ...req.staff.branch_ids]
  : ['u.branch_staff_id = ?', req.staff.id]);

const branchFor = (req) => {
  const b = int(req.body.branch_id) || req.staff.branch_ids[0];
  if (!req.staff.branch_ids.includes(b)) fail('You are not assigned to this branch');
  return b;
};

r.get('/me', (req, res) => res.ok({
  staff: req.staff,
  branches: all(`SELECT * FROM branches WHERE id IN (${req.staff.branch_ids.map(() => '?').join(',') || 'NULL'})`, ...req.staff.branch_ids),
}));

r.get('/dashboard', (req, res) => {
  const [c, ...p] = scope(req);
  const [uc, ...up] = userScope(req);
  res.ok({
    accounts: val(`SELECT COUNT(*) FROM users u WHERE ${uc}`, ...up),
    deposit_amount: val(`SELECT COALESCE(SUM(amount),0) FROM deposits x WHERE ${c}`, ...p),
    withdraw_amount: val(`SELECT COALESCE(SUM(amount),0) FROM withdrawals x WHERE ${c}`, ...p),
    today_deposit_amount: val(`SELECT COALESCE(SUM(amount),0) FROM deposits x WHERE ${c} AND date(created_at) = date('now')`, ...p),
    today_withdraw_amount: val(`SELECT COALESCE(SUM(amount),0) FROM withdrawals x WHERE ${c} AND date(created_at) = date('now')`, ...p),
    transactions: all(`SELECT x.*, u.username, u.account_number FROM transactions x JOIN users u ON u.id = x.user_id WHERE ${c} ORDER BY x.id DESC LIMIT 10`, ...p),
  });
});

r.put('/profile', (req, res) => {
  need(req.body, ['name']);
  update('branch_staff', req.staff.id, { name: req.body.name, mobile: req.body.mobile, address: req.body.address });
  res.ok({ message: 'Profile updated', staff: loadStaff(req.staff.id) });
});
r.post('/password', ah(async (req, res) => {
  need(req.body, ['current_password', 'password']);
  const s = get('SELECT password FROM branch_staff WHERE id = ?', req.staff.id);
  if (!(await bcrypt.compare(String(req.body.current_password), s.password))) fail('Current password is incorrect');
  if (String(req.body.password).length < 8) fail('Password must be at least 8 characters');
  if (req.body.password !== req.body.password_confirmation) fail('Password confirmation does not match');
  update('branch_staff', req.staff.id, { password: await bcrypt.hash(String(req.body.password), 10) });
  revokeSessions('staff', req.staff.id);
  res.ok({ message: 'Password changed', token: sign('staff', req.staff.id) });
}));

// ------------------------------------------------ accounts
r.get('/accounts', (req, res) => {
  const w = where([userScope(req), req.query.search && ['(u.username LIKE ? OR u.account_number LIKE ? OR u.email LIKE ?)', ...Array(3).fill(`%${req.query.search}%`)]]);
  res.ok(paginate(`SELECT u.id, u.account_number, u.firstname, u.lastname, u.username, u.email, u.mobile, u.balance, u.status, u.created_at, b.name AS branch_name
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id${w.sql} ORDER BY u.id DESC`, w.params, req));
});

r.post('/accounts', ah(async (req, res) => {
  const b = req.body;
  need(b, ['firstname', 'lastname', 'username', 'email', 'mobile']);
  if (!isEmail(b.email)) fail('Invalid email');
  if (!/^[a-zA-Z0-9_]{4,30}$/.test(b.username)) fail('Username must be 4-30 letters, numbers or underscores');
  if (get('SELECT 1 FROM users WHERE email = ? OR username = ?', b.email, b.username)) fail('Email or username already registered');
  const branchId = branchFor(req);
  const password = randomToken(5);
  const hash = await bcrypt.hash(password, 10);
  const id = insert('users', {
    account_number: newAccountNumber(), firstname: b.firstname, lastname: b.lastname, username: b.username, email: b.email,
    mobile: b.mobile, country: b.country, city: b.city, address: b.address, zip: b.zip, password: hash, ev: 1, sv: 1,
    branch_id: branchId, branch_staff_id: req.staff.id,
  });
  const u = get('SELECT * FROM users WHERE id = ?', id);
  notify(u, 'ACCOUNT_OPENED', { account_number: u.account_number, password: `Username: ${u.username}. Temporary password: ${password} — please change it after signing in.` });
  res.ok({ message: 'Account opened. Login details were emailed to the customer.', account_number: u.account_number, temporary_password: password });
}));

/** Lookup any account by number (for counter deposits/withdrawals). */
r.get('/lookup/:account', (req, res) => {
  const u = get('SELECT id, account_number, firstname, lastname, username, email, mobile, balance, status, image FROM users WHERE account_number = ?', req.params.account);
  if (!u) fail('Account not found', 404);
  res.ok(u);
});

r.get('/accounts/:id', (req, res) => {
  const [uc, ...up] = userScope(req);
  const u = get(`SELECT u.id, u.account_number, u.firstname, u.lastname, u.username, u.email, u.mobile, u.country, u.city, u.address, u.balance, u.status, u.kv, u.created_at FROM users u WHERE u.id = ? AND ${uc}`, req.params.id, ...up);
  if (!u) fail('Account not found', 404);
  res.ok({ ...u, transactions: all('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 20', u.id) });
});

// ------------------------------------------------ counter deposit / withdraw
r.post('/deposit', (req, res) => {
  need(req.body, ['account_number', 'amount']);
  const amount = amountIn(req.body.amount);
  const branchId = branchFor(req);
  const u = get('SELECT * FROM users WHERE account_number = ?', req.body.account_number);
  if (!u || !u.status) fail('Account not found or inactive');
  const trx = trxId();
  tx(() => {
    insert('deposits', { user_id: u.id, amount, charge: 0, rate: 1, final_amount: amount, trx, status: 1, branch_id: branchId, staff_id: req.staff.id, detail: req.body.note ? [{ label: 'Note', value: req.body.note }] : null });
    credit(u.id, amount, 'branch_deposit', `Cash deposit at branch`, { trx, branch_id: branchId, staff_id: req.staff.id });
  });
  notify(u, 'BRANCH_DEPOSIT', { amount: fmt(amount), trx, post_balance: fmt(val('SELECT balance FROM users WHERE id = ?', u.id)) });
  res.ok({ message: 'Deposit successful', trx });
});

r.post('/withdraw', (req, res) => {
  need(req.body, ['account_number', 'amount']);
  const amount = amountIn(req.body.amount);
  const branchId = branchFor(req);
  const u = get('SELECT * FROM users WHERE account_number = ?', req.body.account_number);
  if (!u || !u.status) fail('Account not found or inactive');
  const trx = trxId();
  tx(() => {
    debit(u.id, amount, 0, 'branch_withdraw', 'Cash withdrawal at branch', { trx, branch_id: branchId, staff_id: req.staff.id });
    insert('withdrawals', { user_id: u.id, amount, charge: 0, after_charge: amount, rate: 1, final_amount: amount, trx, status: 1, branch_id: branchId, staff_id: req.staff.id, detail: req.body.note ? [{ label: 'Note', value: req.body.note }] : null });
  });
  notify(u, 'BRANCH_WITHDRAW', { amount: fmt(amount), trx, post_balance: fmt(val('SELECT balance FROM users WHERE id = ?', u.id)) });
  res.ok({ message: 'Withdrawal successful', trx });
});

// ------------------------------------------------ history
r.get('/deposits', (req, res) => {
  const w = where([scope(req), req.query.search && ['(x.trx LIKE ? OR u.account_number LIKE ?)', `%${req.query.search}%`, `%${req.query.search}%`]]);
  res.ok(paginate(`SELECT x.*, u.username, u.account_number, s.name AS staff_name, b.name AS branch_name FROM deposits x JOIN users u ON u.id = x.user_id LEFT JOIN branch_staff s ON s.id = x.staff_id LEFT JOIN branches b ON b.id = x.branch_id${w.sql} ORDER BY x.id DESC`, w.params, req));
});
r.get('/withdrawals', (req, res) => {
  const w = where([scope(req), req.query.search && ['(x.trx LIKE ? OR u.account_number LIKE ?)', `%${req.query.search}%`, `%${req.query.search}%`]]);
  res.ok(paginate(`SELECT x.*, u.username, u.account_number, s.name AS staff_name, b.name AS branch_name FROM withdrawals x JOIN users u ON u.id = x.user_id LEFT JOIN branch_staff s ON s.id = x.staff_id LEFT JOIN branches b ON b.id = x.branch_id${w.sql} ORDER BY x.id DESC`, w.params, req));
});
r.get('/transactions', (req, res) => {
  const w = where([scope(req), req.query.search && ['(x.trx LIKE ? OR u.account_number LIKE ?)', `%${req.query.search}%`, `%${req.query.search}%`]]);
  res.ok(paginate(`SELECT x.*, u.username, u.account_number FROM transactions x JOIN users u ON u.id = x.user_id${w.sql} ORDER BY x.id DESC`, w.params, req));
});

export default r;
