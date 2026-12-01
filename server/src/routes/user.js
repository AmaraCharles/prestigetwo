import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { get, all, insert, update, run, val, tx, paginate, where } from '../db.js';
import { settings } from '../settings.js';
import { auth, userNeeds, publicUser, sign, kycDone, moduleOn, rateLimit, revokeSessions } from '../auth.js';
import { notify, adminAlert, screenInboxEnabled } from '../notify.js';
import { withOtp, verifyOtp, resendOtp, otpMethods } from '../otp.js';
import { multipart, saveFile } from '../files.js';
import { fillForm } from '../forms.js';
import { createDeposit, completeDeposit } from '../banking.js';
import { DRIVERS } from '../gateways.js';
import { sendPdf, m } from '../pdf.js';
import { ah, fail, need, amountIn, digits, now, addMinutes, int, startOfMonth } from '../util.js';

const r = Router();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const clientUrl = (req) => process.env.CLIENT_URL || req.headers.origin || `${req.protocol}://${req.get('host')}`;

// ======================================================= verification (incomplete accounts allowed)
const loose = auth('user', { allowIncomplete: true });

r.get('/me', loose, (req, res) => {
  const u = req.user;
  res.ok({
    user: publicUser(u),
    needs: userNeeds(u, req.token),
    otp_methods: otpMethods(u),
    unread: val('SELECT COUNT(*) FROM user_notifications WHERE user_id = ? AND is_read = 0', u.id),
    referral_link: `${clientUrl(req)}/register?ref=${encodeURIComponent(u.username)}`,
  });
});

// On-screen inbox (no email configured): this customer's own undelivered messages from the last hour.
// Reset-password codes are excluded so a reset can never be completed from someone else's screen.
r.get('/inbox', loose, (req, res) => {
  if (!screenInboxEnabled()) return res.ok([]);
  const reset = get("SELECT subject FROM notification_templates WHERE act = 'PASS_RESET_CODE'")?.subject;
  const rows = all(`SELECT id, created_at, channel, sent_to, subject, message FROM notification_logs
    WHERE user_id = ? AND status = 'logged' AND id > ? AND created_at >= ? AND (subject IS NULL OR subject != ?)
    ORDER BY id DESC LIMIT 20`, req.user.id, int(req.query.since), addMinutes(null, -60), reset || '');
  res.ok(rows.map((m) => ({ id: m.id, at: m.created_at.replace(' ', 'T') + 'Z', channel: m.channel, to: m.sent_to, subject: m.subject,
    text: String(m.message).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() })));
});

r.post('/authorization/send', loose, rateLimit(5), (req, res) => {
  const type = req.body.type;
  if (!['email', 'sms'].includes(type)) fail('Unknown verification type');
  const u = req.user;
  if (u.ver_code_sent_at && u.ver_code_sent_at > addMinutes(null, -1)) fail('Please wait a minute before requesting another code');
  const code = digits(6);
  update('users', u.id, { ver_code: sha(code), ver_code_sent_at: now() });
  notify(u, type === 'email' ? 'EVER_CODE' : 'SVER_CODE', { code }, { via: type });
  res.ok({ message: `Verification code sent to your ${type === 'email' ? 'email' : 'mobile'}` });
});

r.post('/authorization/verify', loose, rateLimit(10), (req, res) => {
  const { type, code } = req.body;
  const u = req.user;
  if (type === '2fa') {
    if (!u.ts || !authenticator.check(String(code || ''), u.tsc)) fail('Invalid authenticator code');
    return res.ok({ token: sign('user', u.id, { tv: true }), message: 'Verified' });
  }
  if (!['email', 'sms'].includes(type)) fail('Unknown verification type');
  if (!u.ver_code || u.ver_code_sent_at < addMinutes(null, -30) || sha(code) !== u.ver_code) fail('Invalid or expired code');
  update('users', u.id, { [type === 'email' ? 'ev' : 'sv']: 1, ver_code: null });
  res.ok({ message: 'Verified successfully' });
});

// ======================================================= everything below requires a complete account
r.use(auth('user'));

r.get('/dashboard', (req, res) => {
  const id = req.user.id;
  const sum = (sql) => val(sql, id) || 0;
  const som = startOfMonth();
  const monthIn = val("SELECT SUM(amount) FROM transactions WHERE user_id = ? AND trx_type = '+' AND created_at >= ?", id, som) || 0;
  const monthOut = val("SELECT SUM(amount + charge) FROM transactions WHERE user_id = ? AND trx_type = '-' AND created_at >= ?", id, som) || 0;
  const startBalance = req.user.balance - monthIn + monthOut;
  res.ok({
    month_in_amount: monthIn,
    month_out_amount: monthOut,
    month_change_percent: startBalance > 0 ? Math.round(((monthIn - monthOut) / startBalance) * 1000) / 10 : null,
    balance: req.user.balance,
    account_number: req.user.account_number,
    deposit_amount: sum('SELECT SUM(amount) FROM deposits WHERE user_id = ? AND status = 1'),
    withdraw_amount: sum('SELECT SUM(amount) FROM withdrawals WHERE user_id = ? AND status = 1'),
    transfer_amount: sum('SELECT SUM(amount) FROM transfers WHERE user_id = ? AND status = 1'),
    dps_running: sum('SELECT COUNT(*) FROM dps WHERE user_id = ? AND status = 1'),
    fdr_running: sum('SELECT COUNT(*) FROM fdr WHERE user_id = ? AND status = 1'),
    loan_running: sum('SELECT COUNT(*) FROM loans WHERE user_id = ? AND status = 1'),
    dps_deposited_amount: sum('SELECT SUM(per_installment * given_installment) FROM dps WHERE user_id = ? AND status IN (1,2)'),
    fdr_locked_amount: sum('SELECT SUM(amount) FROM fdr WHERE user_id = ? AND status = 1'),
    loan_due_amount: sum('SELECT SUM(per_installment * (total_installment - given_installment)) FROM loans WHERE user_id = ? AND status = 1'),
    pending_withdrawals: sum('SELECT COUNT(*) FROM withdrawals WHERE user_id = ? AND status = 2'),
    pending_transfers: sum('SELECT COUNT(*) FROM transfers WHERE user_id = ? AND status = 0'),
    upcoming: [
      ...all("SELECT 'DPS' AS kind, dps_number AS number, per_installment AS amount, next_installment_at FROM dps WHERE user_id = ? AND status = 1", id),
      ...all("SELECT 'Loan' AS kind, loan_number AS number, per_installment AS amount, next_installment_at FROM loans WHERE user_id = ? AND status = 1", id),
    ].sort((a, b) => (a.next_installment_at < b.next_installment_at ? -1 : 1)).slice(0, 5),
    transactions: all('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 8', id),
    kv: req.user.kv,
  });
});

// ------------------------------------------------------- transactions & statements
function trxFilter(req) {
  const q = req.query;
  return where([
    ['user_id = ?', req.user.id],
    q.search && ['(trx LIKE ? OR details LIKE ?)', `%${q.search}%`, `%${q.search}%`],
    ['+', '-'].includes(q.type) && ['trx_type = ?', q.type],
    q.remark && ['remark = ?', q.remark],
    q.from && ['created_at >= ?', `${q.from} 00:00:00`],
    q.to && ['created_at <= ?', `${q.to} 23:59:59`],
  ]);
}

r.get('/transactions', (req, res) => {
  const w = trxFilter(req);
  res.ok({
    ...paginate(`SELECT * FROM transactions${w.sql} ORDER BY id DESC`, w.params, req),
    remarks: all('SELECT DISTINCT remark FROM transactions WHERE user_id = ? ORDER BY remark', req.user.id).map((x) => x.remark),
  });
});

r.get('/statement.pdf', (req, res) => {
  const w = trxFilter(req);
  const rows = all(`SELECT * FROM transactions${w.sql} ORDER BY id ASC LIMIT 5000`, ...w.params);
  const u = req.user;
  sendPdf(res, `statement-${u.account_number}.pdf`, {
    title: 'Account statement',
    subtitle: `Generated ${now()} UTC`,
    info: [['Account holder', `${u.firstname} ${u.lastname}`], ['Account number', u.account_number],
      ['Period', `${req.query.from || 'beginning'} to ${req.query.to || 'today'}`], ['Current balance', m(u.balance)]],
    table: {
      head: ['Date', 'TRX', 'Details', 'Debit', 'Credit', 'Balance'],
      widths: [75, 70, 170, 65, 65, 70],
      body: rows.map((t) => [t.created_at.slice(0, 16), t.trx, t.details, t.trx_type === '-' ? m(t.amount + t.charge) : '', t.trx_type === '+' ? m(t.amount) : '', m(t.post_balance)]),
    },
  });
});

r.get('/receipt/:trx', (req, res) => {
  const t = get('SELECT * FROM transactions WHERE trx = ? AND user_id = ? ORDER BY id LIMIT 1', req.params.trx, req.user.id);
  if (!t) fail('Transaction not found', 404);
  const tr = get('SELECT * FROM transfers WHERE trx = ? AND user_id = ?', t.trx, req.user.id);
  const extra = (tr?.detail || []).map((d) => [d.label, Array.isArray(d.value) ? d.value.join(', ') : d.value]);
  sendPdf(res, `receipt-${t.trx}.pdf`, {
    title: 'Transaction receipt',
    info: [['Transaction ID', t.trx], ['Date (UTC)', t.created_at], ['Type', t.trx_type === '+' ? 'Credit' : 'Debit'],
      ['Description', t.details], ['Amount', m(t.amount)], ['Charge', m(t.charge)], ['Balance after', m(t.post_balance)],
      ...(tr ? [['Status', ['Pending', 'Completed', 'Rejected'][tr.status]]] : []), ...extra],
  });
});

// ------------------------------------------------------- profile, password, 2FA, logins
r.put('/profile', multipart, (req, res) => {
  const b = req.body;
  need(b, ['firstname', 'lastname']);
  const img = req.files?.find((f) => f.fieldname === 'image');
  const patch = {
    firstname: b.firstname, lastname: b.lastname, country: b.country, city: b.city, state: b.state, address: b.address, zip: b.zip,
  };
  if (img) {
    patch.image = saveFile(img, 'public', null, 'jpg,jpeg,png,webp');
  }
  if (b.mobile !== undefined && b.mobile !== req.user.mobile) {
    patch.mobile = b.mobile;
    if (settings().general.sms_verification) patch.sv = 0;
  }
  update('users', req.user.id, patch);
  res.ok({ message: 'Profile updated', user: publicUser(get('SELECT * FROM users WHERE id = ?', req.user.id)) });
});

r.post('/password', ah(async (req, res) => {
  need(req.body, ['current_password', 'password']);
  if (!(await bcrypt.compare(String(req.body.current_password), req.user.password))) fail('Current password is incorrect');
  if (String(req.body.password).length < 8) fail('Password must be at least 8 characters');
  if (req.body.password !== req.body.password_confirmation) fail('Password confirmation does not match');
  update('users', req.user.id, { password: await bcrypt.hash(String(req.body.password), 10) });
  revokeSessions('user', req.user.id); // other devices are signed out; this one gets a fresh token
  res.ok({ message: 'Password changed', token: sign('user', req.user.id, { tv: true }) });
}));

r.get('/2fa', ah(async (req, res) => {
  const u = req.user;
  if (u.ts) return res.ok({ enabled: true });
  let secret = u.tsc;
  if (!secret) { secret = authenticator.generateSecret(); update('users', u.id, { tsc: secret }); }
  const uri = authenticator.keyuri(u.username, settings().general.site_name, secret);
  res.ok({ enabled: false, secret, qr: await QRCode.toDataURL(uri) });
}));

r.post('/2fa/enable', (req, res) => {
  if (!req.user.tsc || !authenticator.check(String(req.body.code || ''), req.user.tsc)) fail('Invalid authenticator code');
  update('users', req.user.id, { ts: 1 });
  res.ok({ message: 'Two-factor authentication enabled', token: sign('user', req.user.id, { tv: true }) });
});

r.post('/2fa/disable', (req, res) => {
  if (!req.user.ts || !authenticator.check(String(req.body.code || ''), req.user.tsc)) fail('Invalid authenticator code');
  update('users', req.user.id, { ts: 0, tsc: null });
  revokeSessions('user', req.user.id);
  res.ok({ message: 'Two-factor authentication disabled', token: sign('user', req.user.id) });
});

r.get('/logins', (req, res) => {
  res.ok(paginate('SELECT * FROM user_logins WHERE user_id = ? ORDER BY id DESC', [req.user.id], req));
});

// ------------------------------------------------------- KYC
r.get('/kyc', (req, res) => {
  res.ok({ kv: req.user.kv, form: settings().kyc_form, data: req.user.kyc_data, reject_reason: req.user.kyc_reject_reason });
});

r.post('/kyc', moduleOn('kyc'), multipart, (req, res) => {
  if (req.user.kv === 1) fail('Your identity is already verified');
  if (req.user.kv === 2) fail('Your KYC is already under review');
  const data = fillForm(settings().kyc_form, req.body, req.files, req.user.id);
  update('users', req.user.id, { kyc_data: data, kv: 2, kyc_reject_reason: null });
  adminAlert(`KYC submitted by ${req.user.username}`, `/admin/users/${req.user.id}`, req.user.id);
  res.ok({ message: 'KYC submitted. We will review it shortly.' });
});

// ------------------------------------------------------- notifications
r.get('/notifications', (req, res) => {
  res.ok(paginate('SELECT * FROM user_notifications WHERE user_id = ? ORDER BY id DESC', [req.user.id], req));
});
r.post('/notifications/read-all', (req, res) => {
  run('UPDATE user_notifications SET is_read = 1 WHERE user_id = ?', req.user.id);
  res.ok({ message: 'All notifications marked as read' });
});

// ------------------------------------------------------- OTP confirmation
r.post('/otp/:id/verify', rateLimit(10), ah(async (req, res) => {
  res.ok(await verifyOtp(req.user, int(req.params.id), req.body.code));
}));
r.post('/otp/:id/resend', rateLimit(5), (req, res) => res.ok(resendOtp(req.user, int(req.params.id))));

// ------------------------------------------------------- deposits
r.get('/deposit/methods', moduleOn('deposit'), (_req, res) => {
  res.ok(all('SELECT id, code, name, type, currency, rate, min_amount, max_amount, fixed_charge, percent_charge, instructions FROM gateways WHERE status = 1 ORDER BY type, name'));
});

r.post('/deposit', moduleOn('deposit'), ah(async (req, res) => {
  need(req.body, ['gateway_id', 'amount']);
  const g = get('SELECT * FROM gateways WHERE id = ?', req.body.gateway_id);
  const d = createDeposit(req.user, g, amountIn(req.body.amount));
  if (g.type === 'manual') return res.ok({ next: 'manual', deposit: d });
  const driver = DRIVERS[g.code];
  if (!driver) fail('Gateway driver missing', 500);
  const base = clientUrl(req);
  const out = await driver.init(d, req.user, { gateway: g, clientUrl: base, apiUrl: process.env.APP_URL || base });
  const patch = {};
  if (out.provider_ref) patch.provider_ref = out.provider_ref;
  if (out.crypto) {
    patch.detail = [
      { name: 'crypto_address', label: `${out.crypto.currency} address`, type: 'text', value: out.crypto.address },
      { name: 'crypto_amount', label: `${out.crypto.currency} amount`, type: 'text', value: out.crypto.amount },
      { name: 'crypto_uri', label: 'Payment URI', type: 'text', value: out.crypto.uri },
    ];
  }
  if (Object.keys(patch).length) update('deposits', d.id, patch);
  if (out.crypto) return res.ok({ next: 'crypto', deposit: d });
  if (out.card) return res.ok({ next: 'card', deposit: d });
  if (out.form) return res.ok({ next: 'form', form: out.form, deposit: d });
  if (!out.redirect_url) fail('The payment provider did not return a checkout page', 502);
  res.ok({ next: 'redirect', redirect_url: out.redirect_url, deposit: d });
}));

r.get('/deposit/:trx', (req, res) => {
  const d = get(`SELECT d.*, g.name AS gateway_name, g.type AS gateway_type, g.code AS gateway_code, g.form, g.instructions
    FROM deposits d LEFT JOIN gateways g ON g.id = d.gateway_id WHERE d.trx = ? AND d.user_id = ?`, req.params.trx, req.user.id);
  if (!d) fail('Deposit not found', 404);
  res.ok(d);
});

// ---- tokenized card payments (NMI Collect.js)
const cardDeposit = (req) => {
  const d = get('SELECT * FROM deposits WHERE trx = ? AND user_id = ?', req.params.trx, req.user.id);
  if (!d) fail('Deposit not found', 404);
  const g = get("SELECT * FROM gateways WHERE id = ? AND type = 'auto' AND status = 1", d.gateway_id);
  const driver = g && DRIVERS[g.code];
  if (!driver?.charge) fail('This deposit does not use card payment');
  return { d, g, driver };
};

r.get('/deposit/:trx/card', (req, res) => {
  const { d, g, driver } = cardDeposit(req);
  res.ok({ ...driver.cardConfig(g), deposit: { trx: d.trx, status: d.status, final_amount: d.final_amount, method_currency: d.method_currency, gateway_name: g.name } });
});

r.post('/deposit/:trx/card', rateLimit(10), ah(async (req, res) => {
  const { d, g, driver } = cardDeposit(req);
  need(req.body, ['payment_token']);
  if (d.status !== 0) fail('This deposit is already processed');
  // Claim the deposit so two concurrent submissions can't charge the card twice.
  if (!run("UPDATE deposits SET provider_ref = 'charging' WHERE id = ? AND status = 0 AND provider_ref IS NULL", d.id).changes) fail('A payment for this deposit is already in progress');
  let txn;
  try {
    txn = await driver.charge(d, String(req.body.payment_token), req.user, g);
  } catch (e) {
    update('deposits', d.id, { provider_ref: null });
    throw e;
  }
  update('deposits', d.id, { provider_ref: txn || 'charged' });
  completeDeposit(d.id);
  res.ok({ status: 1, message: 'Payment approved — deposit successful' });
}));

r.post('/deposit/:trx/manual', multipart, (req, res) => {
  const d = get('SELECT * FROM deposits WHERE trx = ? AND user_id = ?', req.params.trx, req.user.id);
  if (!d || d.status !== 0) fail('This deposit cannot be submitted');
  const g = get("SELECT * FROM gateways WHERE id = ? AND type = 'manual'", d.gateway_id);
  if (!g) fail('Not a manual deposit');
  const detail = fillForm(g.form, req.body, req.files, req.user.id);
  update('deposits', d.id, { status: 2, detail });
  adminAlert(`Deposit request from ${req.user.username}`, `/admin/deposits/${d.id}`, req.user.id);
  notify(req.user, 'DEPOSIT_REQUEST', { amount: (d.amount / 100).toFixed(2), method: g.name, trx: d.trx });
  res.ok({ message: 'Deposit submitted for review' });
});

r.post('/deposit/:trx/verify', rateLimit(20), ah(async (req, res) => {
  const d = get('SELECT * FROM deposits WHERE trx = ? AND user_id = ?', req.params.trx, req.user.id);
  if (!d) fail('Deposit not found', 404);
  if (d.status === 1) return res.ok({ status: 1, message: 'Deposit already completed' });
  if (d.status !== 0) fail('This deposit cannot be verified');
  const g = get("SELECT * FROM gateways WHERE id = ? AND type = 'auto'", d.gateway_id);
  if (!g || !g.status) fail('Gateway unavailable');
  const driver = DRIVERS[g.code];
  // Webhook-only gateways (Skrill, Payeer, crypto…) are completed by the IPN; just report status.
  const ok = driver.verify ? await driver.verify(d, req.body, g) : false;
  if (!ok) return res.ok({ status: 0, message: 'Waiting for the payment provider to confirm your payment…' });
  completeDeposit(d.id);
  res.ok({ status: 1, message: 'Deposit successful' });
}));

r.get('/deposits', (req, res) => {
  const w = where([['d.user_id = ?', req.user.id], req.query.search && ['d.trx LIKE ?', `%${req.query.search}%`], req.query.status !== undefined && req.query.status !== '' && ['d.status = ?', int(req.query.status)]]);
  res.ok(paginate(`SELECT d.*, g.name AS gateway_name FROM deposits d LEFT JOIN gateways g ON g.id = d.gateway_id${w.sql} ORDER BY d.id DESC`, w.params, req));
});

// ------------------------------------------------------- withdrawals
r.get('/withdraw/methods', moduleOn('withdraw'), (_req, res) => {
  res.ok(all('SELECT * FROM withdraw_methods WHERE status = 1 ORDER BY name'));
});

r.post('/withdraw', moduleOn('withdraw'), kycDone, multipart, ah(async (req, res) => {
  need(req.body, ['method_id', 'amount']);
  const mth = get('SELECT * FROM withdraw_methods WHERE id = ? AND status = 1', req.body.method_id);
  if (!mth) fail('Withdraw method not available');
  const amount = amountIn(req.body.amount);
  if (amount > req.user.balance) fail('Insufficient balance');
  const detail = fillForm(mth.form, req.body, req.files, req.user.id);
  res.ok(await withOtp(req, 'withdraw', { method_id: mth.id, amount, detail }));
}));

r.get('/withdrawals', (req, res) => {
  const w = where([['w.user_id = ?', req.user.id], req.query.search && ['w.trx LIKE ?', `%${req.query.search}%`]]);
  res.ok(paginate(`SELECT w.*, m.name AS method_name FROM withdrawals w LEFT JOIN withdraw_methods m ON m.id = w.method_id${w.sql} ORDER BY w.id DESC`, w.params, req));
});

// ------------------------------------------------------- beneficiaries
r.get('/beneficiaries', (req, res) => {
  const type = req.query.type === 'other' ? 'other' : 'own';
  res.ok(all(`SELECT b.*, ob.name AS bank_name FROM beneficiaries b LEFT JOIN other_banks ob ON ob.id = b.bank_id
    WHERE b.user_id = ? AND b.type = ? ORDER BY b.id DESC`, req.user.id, type));
});

r.get('/beneficiaries/lookup/:account', rateLimit(30), (req, res) => {
  const u = get('SELECT firstname, lastname, account_number FROM users WHERE account_number = ? AND status = 1', req.params.account);
  if (!u) fail('No active account found with this number', 404);
  res.ok({ account_name: `${u.firstname} ${u.lastname}`, account_number: u.account_number });
});

r.post('/beneficiaries/own', (req, res) => {
  need(req.body, ['account_number', 'short_name']);
  const to = get('SELECT * FROM users WHERE account_number = ? AND status = 1', String(req.body.account_number).trim());
  if (!to) fail('No active account found with this number');
  if (to.id === req.user.id) fail('You cannot add your own account');
  if (get("SELECT 1 FROM beneficiaries WHERE user_id = ? AND type = 'own' AND beneficiary_user_id = ?", req.user.id, to.id)) fail('Beneficiary already exists');
  insert('beneficiaries', { user_id: req.user.id, type: 'own', beneficiary_user_id: to.id, account_number: to.account_number, account_name: `${to.firstname} ${to.lastname}`, short_name: req.body.short_name });
  res.ok({ message: 'Beneficiary added' });
});

r.get('/other-banks', moduleOn('other_transfer'), (_req, res) => {
  res.ok(all('SELECT * FROM other_banks WHERE status = 1 ORDER BY name'));
});

r.post('/beneficiaries/other', moduleOn('other_transfer'), multipart, (req, res) => {
  need(req.body, ['bank_id', 'account_number', 'account_name', 'short_name']);
  const bank = get('SELECT * FROM other_banks WHERE id = ? AND status = 1', req.body.bank_id);
  if (!bank) fail('Bank not available');
  const detail = fillForm(bank.form, req.body, req.files, req.user.id);
  insert('beneficiaries', { user_id: req.user.id, type: 'other', bank_id: bank.id, account_number: req.body.account_number, account_name: req.body.account_name, short_name: req.body.short_name, detail });
  res.ok({ message: 'Beneficiary added' });
});

r.delete('/beneficiaries/:id', (req, res) => {
  const ch = run('DELETE FROM beneficiaries WHERE id = ? AND user_id = ?', req.params.id, req.user.id).changes;
  if (!ch) fail('Beneficiary not found', 404);
  res.ok({ message: 'Beneficiary removed' });
});

// ------------------------------------------------------- transfers
r.post('/transfer/own', moduleOn('own_transfer'), kycDone, ah(async (req, res) => {
  need(req.body, ['beneficiary_id', 'amount']);
  res.ok(await withOtp(req, 'own_transfer', { beneficiary_id: int(req.body.beneficiary_id), amount: amountIn(req.body.amount), note: req.body.note || '' }));
}));

r.post('/transfer/other', moduleOn('other_transfer'), kycDone, ah(async (req, res) => {
  need(req.body, ['beneficiary_id', 'amount']);
  res.ok(await withOtp(req, 'other_transfer', { beneficiary_id: int(req.body.beneficiary_id), amount: amountIn(req.body.amount) }));
}));

r.get('/transfer/settings', (_req, res) => {
  const s = settings();
  res.ok({ own: s.own_transfer, wire: s.wire_transfer });
});

r.post('/transfer/wire', moduleOn('wire_transfer'), kycDone, multipart, ah(async (req, res) => {
  need(req.body, ['amount']);
  const detail = fillForm(settings().wire_transfer.form, req.body, req.files, req.user.id);
  res.ok(await withOtp(req, 'wire_transfer', { amount: amountIn(req.body.amount), detail }));
}));

r.get('/transfers', (req, res) => {
  const q = req.query;
  const w = where([['t.user_id = ?', req.user.id], ['own', 'other', 'wire'].includes(q.type) && ['t.type = ?', q.type], q.search && ['t.trx LIKE ?', `%${q.search}%`]]);
  res.ok(paginate(`SELECT t.*, b.short_name, b.account_number, b.account_name, ob.name AS bank_name FROM transfers t
    LEFT JOIN beneficiaries b ON b.id = t.beneficiary_id LEFT JOIN other_banks ob ON ob.id = b.bank_id${w.sql} ORDER BY t.id DESC`, w.params, req));
});

// ------------------------------------------------------- DPS
r.get('/dps/plans', moduleOn('dps'), (_req, res) => res.ok(all('SELECT * FROM dps_plans WHERE status = 1 ORDER BY per_installment')));
r.post('/dps', moduleOn('dps'), kycDone, ah(async (req, res) => {
  need(req.body, ['plan_id']);
  res.ok(await withOtp(req, 'dps_open', { plan_id: int(req.body.plan_id) }));
}));
r.get('/dps', (req, res) => {
  const w = where([['user_id = ?', req.user.id], req.query.status && ['status = ?', int(req.query.status)]]);
  res.ok(paginate(`SELECT * FROM dps${w.sql} ORDER BY id DESC`, w.params, req));
});
r.get('/dps/:id', (req, res) => {
  const d = get('SELECT * FROM dps WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!d) fail('Not found', 404);
  res.ok({ ...d, installments: all("SELECT * FROM installments WHERE kind = 'dps' AND ref_id = ? ORDER BY id", d.id) });
});
r.post('/dps/:id/withdraw', ah(async (req, res) => res.ok(await withOtp(req, 'dps_withdraw', { id: int(req.params.id) }))));

// ------------------------------------------------------- FDR
r.get('/fdr/plans', moduleOn('fdr'), (_req, res) => res.ok(all('SELECT * FROM fdr_plans WHERE status = 1 ORDER BY min_amount')));
r.post('/fdr', moduleOn('fdr'), kycDone, ah(async (req, res) => {
  need(req.body, ['plan_id', 'amount']);
  res.ok(await withOtp(req, 'fdr_open', { plan_id: int(req.body.plan_id), amount: amountIn(req.body.amount) }));
}));
r.get('/fdr', (req, res) => {
  const w = where([['user_id = ?', req.user.id], req.query.status && ['status = ?', int(req.query.status)]]);
  res.ok(paginate(`SELECT * FROM fdr${w.sql} ORDER BY id DESC`, w.params, req));
});
r.get('/fdr/:id', (req, res) => {
  const f = get('SELECT * FROM fdr WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!f) fail('Not found', 404);
  res.ok({ ...f, installments: all("SELECT * FROM installments WHERE kind = 'fdr' AND ref_id = ? ORDER BY id", f.id) });
});
r.post('/fdr/:id/close', ah(async (req, res) => res.ok(await withOtp(req, 'fdr_close', { id: int(req.params.id) }))));

// ------------------------------------------------------- Loans
r.get('/loan/plans', moduleOn('loan'), (_req, res) => res.ok(all('SELECT * FROM loan_plans WHERE status = 1 ORDER BY min_amount')));
r.post('/loan', moduleOn('loan'), kycDone, multipart, ah(async (req, res) => {
  need(req.body, ['plan_id', 'amount']);
  const plan = get('SELECT * FROM loan_plans WHERE id = ? AND status = 1', req.body.plan_id);
  if (!plan) fail('Plan not available');
  if (get('SELECT 1 FROM loans WHERE user_id = ? AND status = 0', req.user.id)) fail('You already have a loan application under review');
  const detail = fillForm(plan.form, req.body, req.files, req.user.id);
  res.ok(await withOtp(req, 'loan_apply', { plan_id: plan.id, amount: amountIn(req.body.amount), detail }));
}));
r.get('/loans', (req, res) => {
  const w = where([['user_id = ?', req.user.id], req.query.status && ['status = ?', int(req.query.status)]]);
  res.ok(paginate(`SELECT * FROM loans${w.sql} ORDER BY id DESC`, w.params, req));
});
r.get('/loans/:id', (req, res) => {
  const l = get('SELECT * FROM loans WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!l) fail('Not found', 404);
  res.ok({ ...l, installments: all("SELECT * FROM installments WHERE kind = 'loan' AND ref_id = ? ORDER BY id", l.id) });
});

// ------------------------------------------------------- referrals
r.get('/referrals', moduleOn('referral'), (req, res) => {
  const levels = settings().referral.deposit_levels;
  const tree = [];
  let ids = [req.user.id];
  for (let i = 0; i < Math.max(levels.length, 1) && ids.length; i++) {
    const rows = all(`SELECT id, username, firstname, lastname, created_at FROM users WHERE ref_by IN (${ids.map(() => '?').join(',')})`, ...ids);
    tree.push({ level: i + 1, percent: levels[i] ?? 0, users: rows });
    ids = rows.map((x) => x.id);
  }
  res.ok({
    levels: tree,
    commission_amount: val("SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id = ? AND remark = 'referral_commission'", req.user.id),
    commissions: all("SELECT * FROM transactions WHERE user_id = ? AND remark = 'referral_commission' ORDER BY id DESC LIMIT 50", req.user.id),
  });
});

// ------------------------------------------------------- support tickets
r.get('/tickets', (req, res) => {
  res.ok(paginate('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY last_reply DESC', [req.user.id], req));
});

const attachments = (req, ownerId) => (req.files || []).filter((f) => f.fieldname === 'attachments').slice(0, 5)
  .map((f) => ({ name: saveFile(f, 'user', ownerId, 'jpg,jpeg,png,pdf,doc,docx'), original: f.originalname }));

r.post('/tickets', moduleOn('support'), multipart, (req, res) => {
  need(req.body, ['subject', 'message']);
  const u = req.user;
  const ticket = digits(8);
  const files = attachments(req, u.id);
  const id = tx(() => {
    const id = insert('support_tickets', { user_id: u.id, name: `${u.firstname} ${u.lastname}`, email: u.email, ticket, subject: String(req.body.subject).slice(0, 200), priority: [1, 2, 3].includes(int(req.body.priority)) ? int(req.body.priority) : 2, status: 0 });
    insert('support_messages', { ticket_id: id, message: String(req.body.message).slice(0, 5000), attachments: files });
    return id;
  });
  adminAlert(`New support ticket from ${u.username}`, `/admin/tickets/${id}`, u.id);
  res.ok({ message: 'Ticket opened', ticket });
});

const myTicket = (req) => {
  const t = get('SELECT * FROM support_tickets WHERE ticket = ? AND user_id = ?', req.params.ticket, req.user.id);
  if (!t) fail('Ticket not found', 404);
  return t;
};

r.get('/tickets/:ticket', (req, res) => {
  const t = myTicket(req);
  res.ok({ ...t, messages: all('SELECT m.*, a.name AS admin_name FROM support_messages m LEFT JOIN admins a ON a.id = m.admin_id WHERE ticket_id = ? ORDER BY m.id', t.id) });
});

r.post('/tickets/:ticket/reply', multipart, (req, res) => {
  const t = myTicket(req);
  need(req.body, ['message']);
  insert('support_messages', { ticket_id: t.id, message: String(req.body.message).slice(0, 5000), attachments: attachments(req, req.user.id) });
  update('support_tickets', t.id, { status: 2, last_reply: now() });
  adminAlert(`Ticket #${t.ticket} has a new reply`, `/admin/tickets/${t.id}`, req.user.id);
  res.ok({ message: 'Reply sent' });
});

r.post('/tickets/:ticket/close', (req, res) => {
  const t = myTicket(req);
  update('support_tickets', t.id, { status: 3 });
  res.ok({ message: 'Ticket closed' });
});

export default r;
