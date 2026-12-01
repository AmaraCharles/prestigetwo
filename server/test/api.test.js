// End-to-end API test against an in-memory database.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.UPLOAD_DIR = (await import('node:os')).tmpdir() + '/theprestigecrestbank-test-uploads';
const { app } = await import('../src/index.js');
const { saveSetting } = await import('../src/settings.js');
const { run, get } = await import('../src/db.js');
const { JOBS } = await import('../src/banking.js');

let server; let base;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  saveSetting('general', { otp_required: false, sms_verification: false });
});
after(() => server.close());

async function call(method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

let admin; let demo; let jamie;

test('logins work for all guards', async () => {
  admin = (await ok('POST', '/auth/admin/login', null, { username: 'admin', password: 'admin12345' })).token;
  demo = (await ok('POST', '/auth/user/login', null, { username: 'demo', password: 'demo12345' })).token;
  jamie = (await ok('POST', '/auth/user/login', null, { username: 'jamie', password: 'demo12345' })).token;
  const s = await ok('POST', '/auth/staff/login', null, { email: 'manager@theprestigecrestbank.local', password: 'staff12345' });
  assert.ok(s.staff.branch_ids.length === 2);
  const bad = await call('POST', '/auth/user/login', null, { username: 'demo', password: 'wrong' });
  assert.equal(bad.status, 401);
});

test('registration requires email verification', async () => {
  const r = await ok('POST', '/auth/user/register', null, { firstname: 'New', lastname: 'User', username: 'newuser', email: 'new@x.io', password: 'password1', password_confirmation: 'password1', agree: true, ref: 'demo' });
  assert.deepEqual(r.needs, ['email']);
  const blocked = await call('GET', '/user/dashboard', r.token);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'AUTH_INCOMPLETE');
  run("UPDATE users SET ver_code = ?, ver_code_sent_at = datetime('now') WHERE username = 'newuser'", (await import('node:crypto')).createHash('sha256').update('123456').digest('hex'));
  await ok('POST', '/user/authorization/verify', r.token, { type: 'email', code: '123456' });
  await ok('GET', '/user/dashboard', r.token);
});

test('own bank transfer moves money atomically', async () => {
  await ok('POST', '/user/beneficiaries/own', demo, { account_number: '1000000002', short_name: 'Jamie' });
  const [b] = await ok('GET', '/user/beneficiaries?type=own', demo);
  const r = await ok('POST', '/user/transfer/own', demo, { beneficiary_id: b.id, amount: 100 });
  assert.equal(r.transfer.amount, 100);
  const d = await ok('GET', '/user/dashboard', demo);
  assert.equal(d.balance, 2400);
  const j = await ok('GET', '/user/dashboard', jamie);
  assert.equal(j.balance, 600);
  const over = await call('POST', '/user/transfer/own', demo, { beneficiary_id: b.id, amount: 999999 });
  assert.equal(over.status, 422);
});

test('OTP gate protects transfers when enabled', async () => {
  saveSetting('general', { otp_required: true });
  const [b] = await ok('GET', '/user/beneficiaries?type=own', demo);
  const r = await ok('POST', '/user/transfer/own', demo, { beneficiary_id: b.id, amount: 10 });
  assert.equal(r.otp_required, true);
  const wrong = await call('POST', `/user/otp/${r.otp_id}/verify`, demo, { code: '000000' });
  assert.equal(wrong.status, 422);
  // inject a known code
  run('UPDATE otps SET code = ? WHERE id = ?', (await import('node:crypto')).createHash('sha256').update('654321').digest('hex'), r.otp_id);
  const done = await ok('POST', `/user/otp/${r.otp_id}/verify`, demo, { code: '654321' });
  assert.equal(done.message, 'Transfer completed');
  const replay = await call('POST', `/user/otp/${r.otp_id}/verify`, demo, { code: '654321' });
  assert.equal(replay.status, 422);
  saveSetting('general', { otp_required: false });
});

test('demo gateway deposit credits balance and pays referral commission', async () => {
  const methods = await ok('GET', '/user/deposit/methods', jamie);
  const demoGw = methods.find((m) => m.code === 'demo');
  const r = await ok('POST', '/user/deposit', jamie, { gateway_id: demoGw.id, amount: 100 });
  assert.equal(r.next, 'redirect');
  assert.equal(r.deposit.charge, 2); // 0.50 fixed + 1.5%
  await ok('POST', `/user/deposit/${r.deposit.trx}/verify`, jamie, {});
  const j = await ok('GET', '/user/dashboard', jamie);
  assert.equal(j.balance, 710); // 600 + 10 (OTP test) + 100
  const ref = await ok('GET', '/user/referrals', demo);
  assert.equal(ref.commission_amount, 5); // 5% level 1
});

test('manual deposit needs admin approval', async () => {
  const methods = await ok('GET', '/user/deposit/methods', demo);
  const gw = methods.find((m) => m.code === 'manual_bank');
  const r = await ok('POST', '/user/deposit', demo, { gateway_id: gw.id, amount: 50 });
  assert.equal(r.next, 'manual');
  const form = new FormData();
  form.append('sender_name', 'Demo'); form.append('reference', 'REF1');
  form.append('receipt', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'r.pdf');
  const sub = await fetch(`${base}/user/deposit/${r.deposit.trx}/manual`, { method: 'POST', headers: { Authorization: `Bearer ${demo}` }, body: form });
  assert.equal(sub.status, 200);
  const list = await ok('GET', '/admin/deposits?status=2', admin);
  assert.equal(list.data.length, 1);
  const before = (await ok('GET', '/user/dashboard', demo)).balance;
  await ok('POST', `/admin/deposits/${list.data[0].id}/approve`, admin, {});
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before + 50);
});

test('withdraw request is debited and refunded on rejection', async () => {
  const [m] = await ok('GET', '/user/withdraw/methods', demo);
  const before = (await ok('GET', '/user/dashboard', demo)).balance;
  const form = new FormData();
  form.append('method_id', m.id); form.append('amount', '100');
  form.append('bank_name', 'X'); form.append('account_name', 'Y'); form.append('account_number', '1');
  const res = await fetch(`${base}/user/withdraw`, { method: 'POST', headers: { Authorization: `Bearer ${demo}` }, body: form });
  const w = await res.json();
  assert.equal(res.status, 200, JSON.stringify(w));
  assert.equal(w.withdrawal.after_charge, 98); // 1 fixed + 1%
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before - 100);
  await ok('POST', `/admin/withdrawals/${w.withdrawal.id}/reject`, admin, { feedback: 'Invalid details' });
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before);
});

test('DPS, FDR and loan lifecycle with scheduled jobs', async () => {
  const plans = await ok('GET', '/user/dps/plans', demo);
  const p = plans.find((x) => x.name === 'Starter Saver');
  const before = (await ok('GET', '/user/dashboard', demo)).balance;
  const r = await ok('POST', '/user/dps', demo, { plan_id: p.id });
  assert.equal(r.dps.given_installment, 1);
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before - 50);
  // fast-forward: make all 11 remaining installments due one by one
  for (let i = 0; i < 11; i++) {
    run("UPDATE dps SET next_installment_at = datetime('now','-1 minute') WHERE id = ?", r.dps.id);
    JOBS.dps();
  }
  const d = await ok('GET', `/user/dps/${r.dps.id}`, demo);
  assert.equal(d.status, 2);
  assert.equal(d.installments.length, 12);
  await ok('POST', `/user/dps/${r.dps.id}/withdraw`, demo, {});
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before - 600 + 636); // 6% interest

  const [f] = await ok('GET', '/user/fdr/plans', demo);
  const fr = await ok('POST', '/user/fdr', demo, { plan_id: f.id, amount: 1000 });
  const early = await call('POST', `/user/fdr/${fr.fdr.id}/close`, demo, {});
  assert.equal(early.status, 422);
  run("UPDATE fdr SET next_installment_at = datetime('now','-1 minute'), locked_until = datetime('now','-1 minute') WHERE id = ?", fr.fdr.id);
  JOBS.fdr();
  assert.equal((await ok('GET', `/user/fdr/${fr.fdr.id}`, demo)).profit_total, 10);
  await ok('POST', `/user/fdr/${fr.fdr.id}/close`, demo, {});

  const lp = (await ok('GET', '/user/loan/plans', demo)).find((x) => x.name === 'Quick Cash');
  const lr = await ok('POST', '/user/loan', demo, { plan_id: lp.id, amount: 200 });
  assert.equal(lr.loan.status, 0);
  const b2 = (await ok('GET', '/user/dashboard', demo)).balance;
  await ok('POST', `/admin/loans/${lr.loan.id}/approve`, admin, {});
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, b2 + 200);
  for (let i = 0; i < 4; i++) {
    run("UPDATE loans SET next_installment_at = datetime('now','-1 minute') WHERE id = ?", lr.loan.id);
    JOBS.loan();
  }
  const loan = await ok('GET', `/user/loans/${lr.loan.id}`, demo);
  assert.equal(loan.status, 2);
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, b2 + 200 - 4 * 54);
});

test('wire and other-bank transfers stay pending until admin acts', async () => {
  const banks = await ok('GET', '/user/other-banks', demo);
  const form = new FormData();
  form.append('bank_id', banks[0].id); form.append('account_number', '9988'); form.append('account_name', 'Pat'); form.append('short_name', 'Pat');
  await fetch(`${base}/user/beneficiaries/other`, { method: 'POST', headers: { Authorization: `Bearer ${demo}` }, body: form });
  const [b] = await ok('GET', '/user/beneficiaries?type=other', demo);
  const before = (await ok('GET', '/user/dashboard', demo)).balance;
  const t = await ok('POST', '/user/transfer/other', demo, { beneficiary_id: b.id, amount: 100 });
  assert.equal(t.transfer.status, 0);
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before - 102.5);
  await ok('POST', `/admin/transfers/${t.transfer.id}/reject`, admin, { reason: 'Wrong account' });
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before);
});

test('KYC gate and admin review', async () => {
  run("UPDATE users SET kv = 0 WHERE username = 'jamie'");
  const blocked = await call('POST', '/user/dps', jamie, { plan_id: 1 });
  assert.equal(blocked.data.code, 'KYC_REQUIRED');
  const form = new FormData();
  form.append('id_type', 'Passport'); form.append('id_number', 'P123');
  form.append('id_front', new Blob(['img'], { type: 'image/png' }), 'id.png');
  const res = await fetch(`${base}/user/kyc`, { method: 'POST', headers: { Authorization: `Bearer ${jamie}` }, body: form });
  assert.equal(res.status, 200);
  const u = get("SELECT id, kv FROM users WHERE username = 'jamie'");
  assert.equal(u.kv, 2);
  await ok('POST', `/admin/users/${u.id}/kyc`, admin, { approve: true });
  assert.equal(get('SELECT kv FROM users WHERE id = ?', u.id).kv, 1);
});

test('branch staff counter deposit and withdraw', async () => {
  const staff = (await ok('POST', '/auth/staff/login', null, { email: 'officer@theprestigecrestbank.local', password: 'staff12345' })).token;
  await ok('POST', '/staff/deposit', staff, { account_number: '1000000002', amount: 40 });
  await ok('POST', '/staff/withdraw', staff, { account_number: '1000000002', amount: 15 });
  const dash = await ok('GET', '/staff/dashboard', staff);
  assert.equal(dash.deposit_amount, 40);
  assert.equal(dash.withdraw_amount, 15);
  const acc = await ok('POST', '/staff/accounts', staff, { firstname: 'Walk', lastname: 'In', username: 'walkin', email: 'walk@x.io', mobile: '+1555' });
  assert.ok(acc.account_number);
});

test('role permissions restrict admin areas', async () => {
  const roles = await ok('GET', '/admin/roles', admin);
  const support = roles.find((r) => r.name === 'Support agent');
  await ok('POST', '/admin/admins', admin, { name: 'Sam', email: 'sam@x.io', username: 'sam', password: 'password1', role_id: support.id });
  const sam = (await ok('POST', '/auth/admin/login', null, { username: 'sam', password: 'password1' })).token;
  await ok('GET', '/admin/users', sam);
  const denied = await call('GET', '/admin/deposits', sam);
  assert.equal(denied.status, 403);
});

// ---------------------------------------------------------------- security hardening
const { authenticator } = await import('otplib');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('only super admins can manage admins and roles', async () => {
  const role = await ok('POST', '/admin/roles', admin, { name: 'HR', permissions: ['admins', 'roles'] });
  const roleId = role.id ?? (await ok('GET', '/admin/roles', admin)).find((r) => r.name === 'HR').id;
  await ok('POST', '/admin/admins', admin, { name: 'Eve', email: 'eve@x.io', username: 'eve', password: 'password1', role_id: roleId });
  const eve = (await ok('POST', '/auth/admin/login', null, { username: 'eve', password: 'password1' })).token;
  assert.equal((await call('POST', '/admin/admins', eve, { name: 'Boss', email: 'boss@x.io', username: 'boss', password: 'password1' })).status, 403);
  assert.equal((await call('PUT', `/admin/roles/${roleId}`, eve, { name: 'HR', permissions: ['users'] })).status, 403);
  assert.equal((await call('PUT', '/admin/admins/1', eve, { name: 'x', email: 'evil@x.io', username: 'admin', password: 'hijacked123' })).status, 403);
});

test('admin actions are audited with secrets redacted', async () => {
  const uid = get("SELECT id FROM users WHERE username = 'jamie'").id;
  await ok('POST', `/admin/users/${uid}/balance`, admin, { amount: 1, type: 'add', remark: 'audit test' });
  await ok('POST', `/admin/users/${uid}/balance`, admin, { amount: 1, type: 'sub', remark: 'audit test' });
  const log = (await ok('GET', '/admin/audit', admin)).data;
  const entry = log.find((l) => l.path === `/api/admin/users/${uid}/balance`);
  assert.equal(entry.admin_username, 'admin');
  assert.equal(entry.detail.body.remark, 'audit test');
  const created = log.find((l) => l.path === '/api/admin/admins' && l.detail.body.username === 'eve');
  assert.equal(created.detail.body.password, '[redacted]');
});

test('"login as user" is read-only', async () => {
  const uid = get("SELECT id FROM users WHERE username = 'demo'").id;
  const imp = (await ok('POST', `/admin/users/${uid}/login-as`, admin)).token;
  await ok('GET', '/user/dashboard', imp);
  const r = await call('POST', '/user/transfer/own', imp, { account_number: '1000000002', amount: 1 });
  assert.equal(r.status, 403);
});

test('password change signs out other sessions; admin 2FA is enforced at login', async () => {
  await ok('POST', '/admin/admins', admin, { name: 'Pat', email: 'pat@x.io', username: 'pat', password: 'password1' });
  const old = (await ok('POST', '/auth/admin/login', null, { username: 'pat', password: 'password1' })).token;
  await pause(1100); // revocation has one-second resolution
  const { token } = await ok('POST', '/admin/password', old, { current_password: 'password1', password: 'password2', password_confirmation: 'password2' });
  assert.equal((await call('GET', '/admin/me', old)).status, 401);
  await ok('GET', '/admin/me', token);

  const { secret } = await ok('GET', '/admin/2fa', token);
  const after = (await ok('POST', '/admin/2fa/enable', token, { code: authenticator.generate(secret) })).token;
  await ok('GET', '/admin/me', after);
  const noCode = await call('POST', '/auth/admin/login', null, { username: 'pat', password: 'password2' });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.data.code, 'TWO_FACTOR_REQUIRED');
  await ok('POST', '/auth/admin/login', null, { username: 'pat', password: 'password2', code: authenticator.generate(secret) });
});

test('repeated failed logins lock the account', async () => {
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/auth/staff/login', null, { email: 'officer@theprestigecrestbank.local', password: 'nope' })).status, 401);
  }
  const locked = await call('POST', '/auth/staff/login', null, { email: 'officer@theprestigecrestbank.local', password: 'staff12345' });
  assert.equal(locked.status, 429);
});

test('health check responds', async () => {
  assert.deepEqual(await ok('GET', '/health'), { ok: true });
});

// ---------------------------------------------------------------- payment webhooks (offline)
const crypto = await import('node:crypto');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function setupGateway(code, credentials) {
  const { gateways } = await ok('GET', '/admin/gateways', admin);
  const g = gateways.find((x) => x.code === code);
  await ok('PUT', `/admin/gateways/${g.id}`, admin, { status: 1, currency: 'USD', rate: 1, fixed_charge: 0, percent_charge: 0, credentials });
  return g;
}
/** Create an initiated deposit directly (for gateways whose init needs the network). */
function makeDeposit(gatewayId, cents, extra = {}) {
  const trx = `T${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const uid = get("SELECT id FROM users WHERE username = 'demo'").id;
  run('INSERT INTO deposits (user_id, gateway_id, amount, charge, rate, final_amount, method_currency, trx, status, provider_ref, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    uid, gatewayId, cents, 0, 1, cents, 'USD', trx, 0, extra.provider_ref ?? null, extra.detail ? JSON.stringify(extra.detail) : null);
  return trx;
}
const statusOf = (trx) => get('SELECT status FROM deposits WHERE trx = ?', trx).status;
const ipn = (code, { form, json, query = '', headers = {} }) => fetch(`${base}/ipn/${code}${query}`, {
  method: 'POST',
  headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
  body: form ? new URLSearchParams(form).toString() : JSON.stringify(json || {}),
});

test('gateway secrets are masked and kept when unchanged', async () => {
  const g = await setupGateway('stripe', { secret_key: 'sk_test_123' });
  const after = (await ok('GET', '/admin/gateways', admin)).gateways.find((x) => x.id === g.id);
  assert.equal(after.credentials.secret_key, '••••••••');
  await ok('PUT', `/admin/gateways/${g.id}`, admin, { credentials: { secret_key: '••••••••' } });
  assert.equal(get('SELECT credentials FROM gateways WHERE id = ?', g.id).credentials.secret_key, 'sk_test_123');
});

test('Skrill: form checkout + signed status notification', async () => {
  const g = await setupGateway('skrill', { pay_to_email: 'shop@x.io', merchant_id: '777', secret_word: 'word' });
  const r = await ok('POST', '/user/deposit', demo, { gateway_id: g.id, amount: 20 });
  assert.equal(r.next, 'form');
  assert.equal(r.form.fields.transaction_id, r.deposit.trx);
  const before = (await ok('GET', '/user/dashboard', demo)).balance;
  const body = { pay_to_email: 'shop@x.io', merchant_id: '777', transaction_id: r.deposit.trx, mb_amount: '20.00', mb_currency: 'USD', status: '2', amount: '20.00', currency: 'USD' };
  const bad = await ipn('skrill', { form: { ...body, md5sig: 'WRONG' } });
  assert.equal(bad.status, 400);
  body.md5sig = md5(`777${r.deposit.trx}${md5('word').toUpperCase()}20.00USD2`).toUpperCase();
  assert.equal((await ipn('skrill', { form: body })).status, 200);
  assert.equal(statusOf(r.deposit.trx), 1);
  assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before + 20);
  // callback page polling reports success
  assert.equal((await ok('POST', `/user/deposit/${r.deposit.trx}/verify`, demo, {})).status, 1);
});

test('Payeer: signed form + IPN reply format', async () => {
  const g = await setupGateway('payeer', { shop_id: '12345', secret_key: 'k' });
  const r = await ok('POST', '/user/deposit', demo, { gateway_id: g.id, amount: 15 });
  const f = r.form.fields;
  assert.equal(f.m_sign, sha256(['12345', r.deposit.trx, '15.00', 'USD', f.m_desc, 'k'].join(':')).toUpperCase());
  const b = { m_operation_id: '1', m_operation_ps: '2609', m_operation_date: 'd', m_operation_pay_date: 'p', m_shop: '12345', m_orderid: r.deposit.trx, m_amount: '15.00', m_curr: 'USD', m_desc: f.m_desc, m_status: 'success' };
  b.m_sign = sha256([...Object.values(b), 'k'].join(':')).toUpperCase();
  const res = await ipn('payeer', { form: b });
  assert.equal(await res.text(), `${r.deposit.trx}|success`);
  assert.equal(statusOf(r.deposit.trx), 1);
});

test('Perfect Money: V2_HASH notification; underpayment is ignored', async () => {
  const g = await setupGateway('perfectmoney', { account: 'U111', alternate_passphrase: 'alt' });
  const sign = (b) => md5([b.PAYMENT_ID, b.PAYEE_ACCOUNT, b.PAYMENT_AMOUNT, b.PAYMENT_UNITS, b.PAYMENT_BATCH_NUM, b.PAYER_ACCOUNT, md5('alt').toUpperCase(), b.TIMESTAMPGMT].join(':')).toUpperCase();
  const under = makeDeposit(g.id, 5000);
  const b1 = { PAYMENT_ID: under, PAYEE_ACCOUNT: 'U111', PAYMENT_AMOUNT: '10.00', PAYMENT_UNITS: 'USD', PAYMENT_BATCH_NUM: '9', PAYER_ACCOUNT: 'U2', TIMESTAMPGMT: '1' };
  await ipn('perfectmoney', { form: { ...b1, V2_HASH: sign(b1) } });
  assert.equal(statusOf(under), 0);
  const full = makeDeposit(g.id, 5000);
  const b2 = { ...b1, PAYMENT_ID: full, PAYMENT_AMOUNT: '50.00' };
  await ipn('perfectmoney', { form: { ...b2, V2_HASH: sign(b2) } });
  assert.equal(statusOf(full), 1);
});

test('NOWPayments and CoinPayments: HMAC-signed IPNs', async () => {
  const np = await setupGateway('nowpayments', { api_key: 'a', ipn_secret: 'npsecret' });
  const t1 = makeDeposit(np.id, 3000);
  const body = { payment_status: 'finished', order_id: t1, price_amount: 30, price_currency: 'usd', payment_id: 5 };
  const sorted = JSON.stringify(Object.fromEntries(Object.keys(body).sort().map((k) => [k, body[k]])));
  assert.equal((await ipn('nowpayments', { json: body, headers: { 'x-nowpayments-sig': 'bad' } })).status, 400);
  await ipn('nowpayments', { json: body, headers: { 'x-nowpayments-sig': crypto.createHmac('sha512', 'npsecret').update(sorted).digest('hex') } });
  assert.equal(statusOf(t1), 1);

  const cp = await setupGateway('coinpayments', { public_key: 'p', private_key: 'q', merchant_id: 'M1', ipn_secret: 'cpsecret', coin: 'BTC' });
  const t2 = makeDeposit(cp.id, 4000);
  const raw = new URLSearchParams({ ipn_mode: 'hmac', merchant: 'M1', status: '100', invoice: t2, amount1: '40.00', currency1: 'USD' }).toString();
  const res = await fetch(`${base}/ipn/coinpayments`, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/x-www-form-urlencoded', HMAC: crypto.createHmac('sha512', 'cpsecret').update(raw).digest('hex') } });
  assert.equal(await res.text(), 'IPN OK');
  assert.equal(statusOf(t2), 1);
});

test('Blockchain.com: confirmed callback with enough satoshis', async () => {
  const g = await setupGateway('blockchain', { xpub: 'x', api_key: 'k', callback_secret: 'cb', confirmations: '1' });
  const t = makeDeposit(g.id, 10000, { provider_ref: '1Addr', detail: [{ name: 'crypto_amount', value: '0.00150000' }] });
  const q = (v, c) => `?invoice=${t}&secret=cb&address=1Addr&value=${v}&confirmations=${c}`;
  assert.equal(await (await ipn('blockchain', { query: q(150000, 0) })).text(), 'waiting');
  await ipn('blockchain', { query: q(100000, 3) });
  assert.equal(statusOf(t), 0); // underpaid
  assert.equal(await (await ipn('blockchain', { query: q(150000, 3) })).text(), '*ok*');
  assert.equal(statusOf(t), 1);
  assert.equal((await ipn('blockchain', { query: q(150000, 3).replace('secret=cb', 'secret=no') })).status, 400);
});

/** Replace calls to external providers; requests to our own test server pass through. */
function stubProviders(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).startsWith(base)) return real(url, opts);
    calls.push({ url: String(url), opts });
    return handler(String(url), opts);
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('NMI: token charge credits once; declines leave the deposit retryable', async () => {
  const g = await setupGateway('nmi', { security_key: 'sec', tokenization_key: 'tok-pub' });
  const r = await ok('POST', '/user/deposit', demo, { gateway_id: g.id, amount: 30 });
  assert.equal(r.next, 'card');
  const cfg = await ok('GET', `/user/deposit/${r.deposit.trx}/card`, demo);
  assert.equal(cfg.script, 'https://secure.nmi.com/token/Collect.js');
  assert.equal(cfg.tokenization_key, 'tok-pub');
  assert.equal(cfg.security_key, undefined);

  let approve = false;
  const stub = stubProviders(async () => new Response(approve ? 'response=1&responsetext=SUCCESS&transactionid=T99' : 'response=2&responsetext=DECLINE'));
  try {
    const declined = await call('POST', `/user/deposit/${r.deposit.trx}/card`, demo, { payment_token: 'pt1' });
    assert.equal(declined.status, 422);
    assert.match(declined.data.message, /DECLINE/);
    assert.equal(get('SELECT provider_ref FROM deposits WHERE trx = ?', r.deposit.trx).provider_ref, null);
    approve = true;
    const before = (await ok('GET', '/user/dashboard', demo)).balance;
    await ok('POST', `/user/deposit/${r.deposit.trx}/card`, demo, { payment_token: 'pt2' });
    assert.equal((await ok('GET', '/user/dashboard', demo)).balance, before + 30);
    const again = await call('POST', `/user/deposit/${r.deposit.trx}/card`, demo, { payment_token: 'pt3' });
    assert.equal(again.status, 422);
    const sent = new URLSearchParams(stub.calls.at(-1).opts.body);
    assert.equal(sent.get('amount'), '30.00');
    assert.equal(sent.get('payment_token'), 'pt2');
    assert.equal(stub.calls.length, 2); // the third attempt never reached NMI
  } finally { stub.restore(); }
});

test('2Checkout: signed buy-link; credited only after API confirms the order', async () => {
  const g = await setupGateway('twocheckout', { merchant_code: 'MC1', secret_key: 'api-secret', buy_link_secret: 'buy-secret', mode: 'live' });
  const r = await ok('POST', '/user/deposit', demo, { gateway_id: g.id, amount: 25 });
  const url = new URL(r.redirect_url);
  const q = Object.fromEntries(url.searchParams);
  assert.equal(q.merchant, 'MC1');
  assert.equal(q['order-ext-ref'], r.deposit.trx);
  // independent re-implementation of the documented ConvertPlus signature
  const signed = ['currency', 'customer-email', 'order-ext-ref', 'price', 'prod', 'qty', 'return-type', 'return-url', 'tangible', 'type'];
  const expect = crypto.createHmac('sha256', 'buy-secret').update(signed.map((k) => `${[...q[k]].length}${q[k]}`).join('')).digest('hex');
  assert.equal(q.signature, expect);

  let status = 'PENDING';
  const stub = stubProviders(async () => new Response(JSON.stringify({ RefNo: '555', ExternalReference: r.deposit.trx, Status: status, Currency: 'usd', GrossPrice: '25.00' }), { headers: { 'Content-Type': 'application/json' } }));
  try {
    const pending = await ok('POST', `/user/deposit/${r.deposit.trx}/verify`, demo, { refno: '555' });
    assert.equal(pending.status, 0);
    status = 'COMPLETE';
    assert.equal((await ok('POST', `/user/deposit/${r.deposit.trx}/verify`, demo, { refno: '555' })).status, 1);
    const auth = stub.calls[0].opts.headers['X-Avangate-Authentication'];
    assert.match(auth, /^code="MC1" date="[\d-]+ [\d:]+" hash="[0-9a-f]{64}" algo="sha256"$/);
    assert.ok(stub.calls[0].url.endsWith('/rest/6.0/orders/555/'));
  } finally { stub.restore(); }
});

test('ledger stays consistent: balance equals sum of transactions', () => {
  const rows = get(`SELECT COUNT(*) AS bad FROM users u WHERE u.balance != COALESCE((SELECT SUM(CASE WHEN trx_type = '+' THEN amount ELSE -(amount + charge) END) FROM transactions WHERE user_id = u.id), 0)`);
  assert.equal(rows.bad, 0);
});
