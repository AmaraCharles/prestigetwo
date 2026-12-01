import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import path from 'node:path';
import { get, all, insert, run, update, tx } from '../db.js';
import { settings, publicSettings } from '../settings.js';
import { authenticator } from 'otplib';
import { sign, userNeeds, rateLimit, publicUser, loadAdmin, loadStaff, readToken, assertNotLocked, loginFailed, loginOk, revokeSessions } from '../auth.js';
import { notify, sendEmail, adminAlert } from '../notify.js';
import { credit } from '../ledger.js';
import { newAccountNumber } from '../banking.js';
import { canRead, UPLOAD_DIR } from '../files.js';
import { ah, fail, need, isEmail, digits, randomToken, toC, parseAgent, addMinutes, now } from '../util.js';

const r = Router();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// ------------------------------------------------------------------ public data
r.get('/public/settings', (_req, res) => {
  res.ok({
    ...publicSettings(),
    languages: all('SELECT code, name, is_default FROM languages ORDER BY is_default DESC, name'),
    pages: all('SELECT slug, title, in_menu, in_footer FROM pages WHERE status = 1 ORDER BY id'),
  });
});

r.get('/public/lang/:code', (req, res) => {
  const l = get('SELECT translations FROM languages WHERE code = ?', req.params.code);
  res.ok(l?.translations || {});
});

r.get('/public/plans', (_req, res) => {
  res.ok({
    dps: all('SELECT * FROM dps_plans WHERE status = 1 ORDER BY per_installment'),
    fdr: all('SELECT * FROM fdr_plans WHERE status = 1 ORDER BY min_amount'),
    loan: all('SELECT id, name, min_amount, max_amount, installment_percent, installment_interval, total_installment, delay_value, fixed_charge, percent_charge, instructions FROM loan_plans WHERE status = 1 ORDER BY min_amount'),
  });
});

r.get('/public/pages/:slug', (req, res) => {
  const p = get('SELECT * FROM pages WHERE slug = ? AND status = 1', req.params.slug);
  if (!p) fail('Page not found', 404);
  res.ok(p);
});

r.get('/public/branches', (_req, res) => {
  res.ok(all('SELECT id, name, code, routing_number, swift_code, email, mobile, address, map_location FROM branches WHERE status = 1 ORDER BY name'));
});

r.post('/public/subscribe', rateLimit(5), (req, res) => {
  const email = String(req.body.email || '').trim();
  if (!isEmail(email)) fail('Please enter a valid email');
  if (get('SELECT 1 FROM subscribers WHERE email = ?', email)) fail('You are already subscribed');
  insert('subscribers', { email });
  res.ok({ message: 'Thanks for subscribing!' });
});

r.post('/public/contact', rateLimit(5), (req, res) => {
  need(req.body, ['name', 'email', 'subject', 'message']);
  if (!isEmail(req.body.email)) fail('Please enter a valid email');
  const ticket = digits(8);
  tx(() => {
    const id = insert('support_tickets', { name: req.body.name, email: req.body.email, ticket, subject: String(req.body.subject).slice(0, 200), priority: 2, status: 0 });
    insert('support_messages', { ticket_id: id, message: String(req.body.message).slice(0, 5000) });
    adminAlert(`New contact message from ${req.body.name}`, `/admin/tickets/${id}`);
  });
  res.ok({ message: `Message received. Your ticket number is #${ticket}.` });
});

// Authenticated or public file download (token in Authorization header).
r.get('/files/:name', (req, res) => {
  const f = canRead(path.basename(req.params.name), readToken(req));
  if (!f) fail('File not found', 404);
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `inline; filename="${(f.original || f.name).replace(/"/g, '')}"`);
  res.sendFile(path.join(UPLOAD_DIR, f.name));
});

// ------------------------------------------------------------------ user auth
function recordLogin(req, userId) {
  const { browser, os } = parseAgent(req.headers['user-agent']);
  insert('user_logins', { user_id: userId, ip: req.ip, browser, os });
}

r.post('/auth/user/register', rateLimit(10), ah(async (req, res) => {
  const s = settings().general;
  if (!s.registration) fail('Registration is currently disabled', 403);
  const b = req.body;
  need(b, ['firstname', 'lastname', 'username', 'email', 'password']);
  if (!isEmail(b.email)) fail('Please enter a valid email');
  if (!/^[a-zA-Z0-9_]{4,30}$/.test(b.username)) fail('Username must be 4-30 letters, numbers or underscores');
  if (String(b.password).length < 8) fail('Password must be at least 8 characters');
  if (b.password !== b.password_confirmation) fail('Password confirmation does not match');
  if (!b.agree) fail('You must accept the terms to continue');
  if (get('SELECT 1 FROM users WHERE email = ?', b.email)) fail('This email is already registered');
  if (get('SELECT 1 FROM users WHERE username = ?', b.username)) fail('This username is taken');
  const ref = b.ref ? get('SELECT id FROM users WHERE username = ?', b.ref) : null;
  const hash = await bcrypt.hash(String(b.password), 10);
  const u = tx(() => {
    const id = insert('users', {
      account_number: newAccountNumber(), firstname: b.firstname.trim(), lastname: b.lastname.trim(),
      username: b.username.trim(), email: b.email.trim(), mobile: b.mobile || null, country: b.country || null,
      password: hash, ev: s.email_verification ? 0 : 1, sv: s.sms_verification ? 0 : 1, ref_by: ref?.id || null,
    });
    const bonus = toC(s.signup_bonus || 0);
    if (bonus > 0) credit(id, bonus, 'signup_bonus', 'Welcome bonus');
    adminAlert(`New member registered: ${b.username}`, `/admin/users/${id}`, id);
    return get('SELECT * FROM users WHERE id = ?', id);
  });
  notify(u, 'ACCOUNT_OPENED', { account_number: u.account_number });
  recordLogin(req, u.id);
  res.ok({ token: sign('user', u.id), user: publicUser(u), needs: userNeeds(u) });
}));

r.post('/auth/user/login', rateLimit(10), ah(async (req, res) => {
  need(req.body, ['username', 'password']);
  assertNotLocked('user', req.body.username);
  const u = get('SELECT * FROM users WHERE username = ? OR email = ?', req.body.username, req.body.username);
  if (!u || !(await bcrypt.compare(String(req.body.password), u.password))) { loginFailed('user', req.body.username); fail('Invalid username or password', 401); }
  loginOk('user', req.body.username);
  if (!u.status) fail('Your account has been banned', 403, { code: 'BANNED', reason: u.ban_reason });
  recordLogin(req, u.id);
  res.ok({ token: sign('user', u.id), user: publicUser(u), needs: userNeeds(u) });
}));

r.post('/auth/admin/login', rateLimit(10), ah(async (req, res) => {
  need(req.body, ['username', 'password']);
  assertNotLocked('admin', req.body.username);
  const a = get('SELECT * FROM admins WHERE username = ? OR email = ?', req.body.username, req.body.username);
  if (!a || !(await bcrypt.compare(String(req.body.password), a.password))) { loginFailed('admin', req.body.username); fail('Invalid username or password', 401); }
  if (!a.status) fail('This admin account is disabled', 403);
  if (a.ts) {
    if (!req.body.code) fail('Enter the 6-digit code from your authenticator app', 401, { code: 'TWO_FACTOR_REQUIRED' });
    if (!authenticator.check(String(req.body.code), a.tsc || '')) { loginFailed('admin', req.body.username); fail('Invalid authenticator code', 401, { code: 'TWO_FACTOR_REQUIRED' }); }
  }
  loginOk('admin', req.body.username);
  res.ok({ token: sign('admin', a.id), admin: loadAdmin(a.id) });
}));

r.post('/auth/staff/login', rateLimit(10), ah(async (req, res) => {
  need(req.body, ['email', 'password']);
  assertNotLocked('staff', req.body.email);
  const s = get('SELECT * FROM branch_staff WHERE email = ?', req.body.email);
  if (!s || !(await bcrypt.compare(String(req.body.password), s.password))) { loginFailed('staff', req.body.email); fail('Invalid email or password', 401); }
  loginOk('staff', req.body.email);
  if (!s.status) fail('This staff account is disabled', 403);
  res.ok({ token: sign('staff', s.id), staff: loadStaff(s.id) });
}));

// ------------------------------------------------------------------ password reset (all guards)
const TABLE = { user: 'users', admin: 'admins', staff: 'branch_staff' };
const guardTable = (g) => TABLE[g] || fail('Unknown account type', 404);

r.post('/auth/:guard/forgot', rateLimit(5), (req, res) => {
  const table = guardTable(req.params.guard);
  const email = String(req.body.email || '').trim();
  const acct = get(`SELECT * FROM ${table} WHERE email = ?`, email);
  // Always respond the same way so emails can't be enumerated.
  if (acct) {
    run('DELETE FROM password_resets WHERE guard = ? AND email = ?', req.params.guard, email);
    const code = digits(6);
    insert('password_resets', { guard: req.params.guard, email, code: sha(code) });
    if (req.params.guard === 'user') notify(acct, 'PASS_RESET_CODE', { code }, { via: 'email' });
    else sendEmail(email, `${settings().general.site_name} password reset code`, `<p>Your password reset code is <b>${code}</b>. It expires in 30 minutes.</p>`);
  }
  res.ok({ message: 'If that email exists, a reset code has been sent.' });
});

r.post('/auth/:guard/verify-code', rateLimit(10), (req, res) => {
  guardTable(req.params.guard);
  const pr = get('SELECT * FROM password_resets WHERE guard = ? AND email = ? ORDER BY id DESC', req.params.guard, String(req.body.email || ''));
  if (!pr || pr.created_at < addMinutes(null, -30)) fail('The code is invalid or expired');
  if (pr.attempts >= 5) fail('Too many attempts. Request a new code.');
  if (sha(req.body.code) !== pr.code) {
    run('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', pr.id);
    fail('The code is invalid or expired');
  }
  const token = randomToken();
  update('password_resets', pr.id, { token: sha(token) });
  res.ok({ token });
});

r.post('/auth/:guard/reset', rateLimit(10), ah(async (req, res) => {
  const table = guardTable(req.params.guard);
  need(req.body, ['token', 'password']);
  if (String(req.body.password).length < 8) fail('Password must be at least 8 characters');
  if (req.body.password !== req.body.password_confirmation) fail('Password confirmation does not match');
  const pr = get('SELECT * FROM password_resets WHERE guard = ? AND token = ?', req.params.guard, sha(req.body.token));
  if (!pr || pr.created_at < addMinutes(null, -30)) fail('Reset link is invalid or expired');
  const hash = await bcrypt.hash(String(req.body.password), 10);
  run(`UPDATE ${table} SET password = ? WHERE email = ?`, hash, pr.email);
  run('DELETE FROM password_resets WHERE id = ?', pr.id);
  const acct = get(`SELECT * FROM ${table} WHERE email = ?`, pr.email);
  if (acct) revokeSessions(req.params.guard, acct.id); // sign out every device
  if (req.params.guard === 'user') notify(acct, 'PASS_RESET_DONE', { time: now() });
  res.ok({ message: 'Password updated. You can now sign in.' });
}));

export default r;
