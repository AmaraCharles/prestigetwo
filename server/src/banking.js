// Core banking operations. Every money movement happens inside tx() with ledger rows.
import { get, all, insert, update, run, val, tx } from './db.js';
import { credit, debit } from './ledger.js';
import { settings } from './settings.js';
import { notify, adminAlert } from './notify.js';
import { fail, pct, toC, fmt, trxId, digits, now, addDays, parseDate, startOfDay, startOfMonth } from './util.js';
import { otpAction } from './otp.js';

const cur = () => settings().general.currency;
const money = (c) => `${fmt(c)} ${cur()}`;
const user = (id) => get('SELECT * FROM users WHERE id = ?', id);

function uniqueNumber(table, col, prefix) {
  for (;;) {
    const n = prefix + digits(8);
    if (!val(`SELECT 1 FROM ${table} WHERE ${col} = ?`, n)) return n;
  }
}

export function newAccountNumber() {
  const prefix = settings().general.account_prefix || '';
  for (;;) {
    const n = prefix + digits(10 - Math.min(prefix.length, 6));
    if (!val('SELECT 1 FROM users WHERE account_number = ?', n)) return n;
  }
}

function checkRange(amount, min, max) {
  if (amount < min) fail(`Minimum amount is ${money(min)}`);
  if (max && amount > max) fail(`Maximum amount is ${money(max)}`);
}

/** Enforce daily/monthly sum and count limits on transfers. Limits are cents/counts; 0 = unlimited. */
function checkTransferLimits(userId, type, amount, lim, extra = ['1 = 1']) {
  const scope = (since) => {
    const row = get(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS s FROM transfers
      WHERE user_id = ? AND type = ? AND status != 2 AND created_at >= ? AND ${extra[0]}`, userId, type, since, ...extra.slice(1));
    return row;
  };
  const d = scope(startOfDay());
  if (lim.daily_limit && d.s + amount > lim.daily_limit) fail(`Daily transfer limit of ${money(lim.daily_limit)} exceeded`);
  if (lim.daily_count && d.n + 1 > lim.daily_count) fail(`Daily transfer count limit (${lim.daily_count}) reached`);
  if (lim.monthly_limit || lim.monthly_count) {
    const m = scope(startOfMonth());
    if (lim.monthly_limit && m.s + amount > lim.monthly_limit) fail(`Monthly transfer limit of ${money(lim.monthly_limit)} exceeded`);
    if (lim.monthly_count && m.n + 1 > lim.monthly_count) fail(`Monthly transfer count limit (${lim.monthly_count}) reached`);
  }
}

// ---------------------------------------------------------------- referrals
export function payReferral(fromUserId, baseAmount, source) {
  if (!settings().modules.referral) return;
  const levels = settings().referral.deposit_levels || [];
  let current = user(fromUserId);
  const from = current;
  for (let i = 0; i < levels.length && current?.ref_by; i++) {
    const upline = user(current.ref_by);
    if (!upline) break;
    const commission = pct(baseAmount, levels[i]);
    if (commission > 0 && upline.status) {
      credit(upline.id, commission, 'referral_commission', `Level ${i + 1} commission from ${from.username}'s ${source}`);
      notify(upline, 'REFERRAL_COMMISSION', { amount: fmt(commission), level: i + 1, from_username: from.username });
    }
    current = upline;
  }
}

// ---------------------------------------------------------------- deposits
export function createDeposit(u, gateway, amount) {
  if (!gateway || !gateway.status) fail('Payment method not available');
  checkRange(amount, gateway.min_amount, gateway.max_amount);
  const charge = gateway.fixed_charge + pct(amount, gateway.percent_charge);
  const finalAmount = Math.round((amount + charge) * gateway.rate);
  const id = insert('deposits', {
    user_id: u.id, gateway_id: gateway.id, amount, charge, rate: gateway.rate, final_amount: finalAmount,
    method_currency: gateway.currency, trx: trxId(), status: 0,
  });
  return get('SELECT * FROM deposits WHERE id = ?', id);
}

/** Mark a deposit successful and credit the user (idempotent). */
export function completeDeposit(depositId, note) {
  return tx(() => {
    const d = get('SELECT d.*, g.name AS gateway_name FROM deposits d LEFT JOIN gateways g ON g.id = d.gateway_id WHERE d.id = ?', depositId);
    if (!d) fail('Deposit not found', 404);
    if (d.status === 1) return d;
    if (d.status === 3) fail('This deposit was rejected');
    run('UPDATE deposits SET status = 1, admin_feedback = COALESCE(?, admin_feedback) WHERE id = ? AND status IN (0,2)', note || null, d.id);
    credit(d.user_id, d.amount, 'deposit', `Deposit via ${d.gateway_name || 'branch'}`, { trx: d.trx, charge: d.charge });
    payReferral(d.user_id, d.amount, 'deposit');
    notify(user(d.user_id), 'DEPOSIT_COMPLETE', { amount: fmt(d.amount), charge: fmt(d.charge), method: d.gateway_name, trx: d.trx });
    return d;
  });
}

export function rejectDeposit(depositId, reason) {
  const d = get('SELECT d.*, g.name AS gateway_name FROM deposits d LEFT JOIN gateways g ON g.id = d.gateway_id WHERE d.id = ?', depositId);
  if (!d || d.status !== 2) fail('Only pending deposits can be rejected');
  update('deposits', d.id, { status: 3, admin_feedback: reason });
  notify(user(d.user_id), 'DEPOSIT_REJECT', { amount: fmt(d.amount), method: d.gateway_name, trx: d.trx, reason });
}

// ---------------------------------------------------------------- withdrawals
otpAction('withdraw', (u, p) => tx(() => {
  const m = get('SELECT * FROM withdraw_methods WHERE id = ? AND status = 1', p.method_id);
  if (!m) fail('Withdraw method not available');
  const amount = p.amount;
  checkRange(amount, m.min_amount, m.max_amount);
  const charge = m.fixed_charge + pct(amount, m.percent_charge);
  const after = amount - charge;
  if (after <= 0) fail('Amount must be greater than the charge');
  const trx = trxId();
  debit(u.id, after, charge, 'withdraw', `Withdraw via ${m.name}`, { trx });
  const id = insert('withdrawals', {
    user_id: u.id, method_id: m.id, amount, charge, after_charge: after, rate: m.rate,
    final_amount: Math.round(after * m.rate), currency: m.currency, trx, status: 2, detail: p.detail,
  });
  adminAlert(`New withdraw request from ${u.username}`, `/admin/withdrawals/${id}`, u.id);
  notify(u, 'WITHDRAW_REQUEST', { amount: fmt(amount), charge: fmt(charge), method: m.name, trx });
  return { message: 'Withdraw request submitted', withdrawal: get('SELECT * FROM withdrawals WHERE id = ?', id) };
}));

export function decideWithdrawal(id, approve, feedback) {
  return tx(() => {
    const w = get('SELECT w.*, m.name AS method_name FROM withdrawals w LEFT JOIN withdraw_methods m ON m.id = w.method_id WHERE w.id = ?', id);
    if (!w || w.status !== 2) fail('Only pending withdrawals can be processed');
    update('withdrawals', id, { status: approve ? 1 : 3, admin_feedback: feedback });
    if (!approve) credit(w.user_id, w.amount, 'withdraw_reject', `Refund of rejected withdrawal ${w.trx}`);
    notify(user(w.user_id), approve ? 'WITHDRAW_APPROVE' : 'WITHDRAW_REJECT', { amount: fmt(w.amount), method: w.method_name, trx: w.trx, reason: feedback || '' });
  });
}

// ---------------------------------------------------------------- transfers
otpAction('own_transfer', (u, p) => tx(() => {
  const b = get("SELECT * FROM beneficiaries WHERE id = ? AND user_id = ? AND type = 'own'", p.beneficiary_id, u.id);
  if (!b) fail('Beneficiary not found');
  const to = user(b.beneficiary_user_id);
  if (!to || !to.status) fail('Receiver account is not active');
  if (to.id === u.id) fail('You cannot transfer to your own account');
  const s = settings().own_transfer;
  const amount = p.amount;
  checkRange(amount, toC(s.min), toC(s.max));
  checkTransferLimits(u.id, 'own', amount, { daily_limit: toC(s.daily_limit), daily_count: s.daily_count });
  const charge = toC(s.fixed) + pct(amount, s.percent);
  const trx = trxId();
  debit(u.id, amount, charge, 'own_transfer', `Transfer to ${to.account_number} (${b.short_name})`, { trx });
  credit(to.id, amount, 'received_transfer', `Received from ${u.account_number}`, { trx });
  const id = insert('transfers', { user_id: u.id, beneficiary_id: b.id, type: 'own', amount, charge, final_amount: amount + charge, trx, status: 1, detail: p.note ? [{ label: 'Note', value: p.note }] : null });
  notify(u, 'TRANSFER_SENT', { amount: fmt(amount), charge: fmt(charge), to_account: to.account_number, trx });
  notify(to, 'TRANSFER_RECEIVED', { amount: fmt(amount), from_account: u.account_number, trx });
  return { message: 'Transfer completed', transfer: get('SELECT * FROM transfers WHERE id = ?', id) };
}));

otpAction('other_transfer', (u, p) => tx(() => {
  const b = get("SELECT * FROM beneficiaries WHERE id = ? AND user_id = ? AND type = 'other'", p.beneficiary_id, u.id);
  if (!b) fail('Beneficiary not found');
  const bank = get('SELECT * FROM other_banks WHERE id = ? AND status = 1', b.bank_id);
  if (!bank) fail('This bank is currently unavailable');
  const amount = p.amount;
  checkRange(amount, bank.min_amount, bank.max_amount);
  checkTransferLimits(u.id, 'other', amount, bank, ['beneficiary_id IN (SELECT id FROM beneficiaries WHERE bank_id = ?)', bank.id]);
  const charge = bank.fixed_charge + pct(amount, bank.percent_charge);
  const trx = trxId();
  debit(u.id, amount, charge, 'other_bank_transfer', `Transfer to ${bank.name} ${b.account_number}`, { trx });
  const id = insert('transfers', { user_id: u.id, beneficiary_id: b.id, type: 'other', amount, charge, final_amount: amount + charge, trx, status: 0 });
  adminAlert(`Other bank transfer request from ${u.username}`, `/admin/transfers/${id}`, u.id);
  notify(u, 'OTHER_TRANSFER_REQUEST', { amount: fmt(amount), charge: fmt(charge), bank: bank.name, account: b.account_number, trx });
  return { message: 'Transfer request submitted for processing', transfer: get('SELECT * FROM transfers WHERE id = ?', id) };
}));

otpAction('wire_transfer', (u, p) => tx(() => {
  const s = settings().wire_transfer;
  const amount = p.amount;
  checkRange(amount, toC(s.min), toC(s.max));
  checkTransferLimits(u.id, 'wire', amount, {
    daily_limit: toC(s.daily_limit), monthly_limit: toC(s.monthly_limit), daily_count: s.daily_count, monthly_count: s.monthly_count,
  });
  const charge = toC(s.fixed) + pct(amount, s.percent);
  const trx = trxId();
  debit(u.id, amount, charge, 'wire_transfer', 'Wire transfer', { trx });
  const id = insert('transfers', { user_id: u.id, type: 'wire', amount, charge, final_amount: amount + charge, trx, status: 0, detail: p.detail });
  adminAlert(`Wire transfer request from ${u.username}`, `/admin/transfers/${id}`, u.id);
  notify(u, 'WIRE_REQUEST', { amount: fmt(amount), charge: fmt(charge), trx });
  return { message: 'Wire transfer request submitted', transfer: get('SELECT * FROM transfers WHERE id = ?', id) };
}));

export function decideTransfer(id, approve, reason) {
  return tx(() => {
    const t = get('SELECT * FROM transfers WHERE id = ?', id);
    if (!t || t.status !== 0) fail('Only pending transfers can be processed');
    update('transfers', id, { status: approve ? 1 : 2, reject_reason: approve ? null : reason });
    if (!approve) credit(t.user_id, t.amount + t.charge, 'transfer_refund', `Refund of rejected transfer ${t.trx}`);
    const act = t.type === 'wire' ? (approve ? 'WIRE_COMPLETE' : 'WIRE_REJECT') : (approve ? 'OTHER_TRANSFER_COMPLETE' : 'OTHER_TRANSFER_REJECT');
    notify(user(t.user_id), act, { amount: fmt(t.amount), trx: t.trx, reason: reason || '' });
  });
}

// ---------------------------------------------------------------- DPS
otpAction('dps_open', (u, p) => tx(() => {
  const plan = get('SELECT * FROM dps_plans WHERE id = ? AND status = 1', p.plan_id);
  if (!plan) fail('Plan not available');
  const totalDeposit = plan.per_installment * plan.total_installment;
  const matured = totalDeposit + pct(totalDeposit, plan.interest_rate);
  const number = uniqueNumber('dps', 'dps_number', 'DPS');
  const id = insert('dps', {
    user_id: u.id, plan_id: plan.id, dps_number: number, plan_name: plan.name, per_installment: plan.per_installment,
    total_installment: plan.total_installment, given_installment: 0, installment_interval: plan.installment_interval,
    interest_rate: plan.interest_rate, delay_value: plan.delay_value, delay_fixed_charge: plan.fixed_charge,
    delay_percent_charge: plan.percent_charge, matured_amount: matured, next_installment_at: now(), status: 1,
  });
  // first installment is charged immediately
  payDpsInstallment(get('SELECT * FROM dps WHERE id = ?', id), true);
  notify(u, 'DPS_OPENED', { plan: plan.name, dps_number: number, per_installment: fmt(plan.per_installment), matured_amount: fmt(matured) });
  return { message: 'DPS opened successfully', dps: get('SELECT * FROM dps WHERE id = ?', id) };
}));

function delayChargeFor(row, scheduledAt) {
  const lateDays = (Date.now() - parseDate(scheduledAt).getTime()) / 86400000;
  if (lateDays <= row.delay_value) return 0;
  return row.delay_fixed_charge + pct(row.per_installment, row.delay_percent_charge);
}

/** Pay the next DPS installment. Returns true on success, false if balance is insufficient. */
export function payDpsInstallment(dps, mustSucceed = false) {
  return tx(() => {
    const scheduled = dps.next_installment_at;
    const delay = delayChargeFor(dps, scheduled);
    try {
      debit(dps.user_id, dps.per_installment, delay, 'dps_installment', `DPS ${dps.dps_number} installment #${dps.given_installment + 1}`);
    } catch (e) {
      if (mustSucceed || e.extra?.code !== 'INSUFFICIENT_BALANCE') throw e;
      return false;
    }
    insert('installments', { kind: 'dps', ref_id: dps.id, amount: dps.per_installment, delay_charge: delay, scheduled_at: scheduled });
    const given = dps.given_installment + 1;
    const done = given >= dps.total_installment;
    update('dps', dps.id, {
      given_installment: given, delay_charge: dps.delay_charge + delay, status: done ? 2 : 1,
      next_installment_at: done ? null : addDays(scheduled, dps.installment_interval),
    });
    const u = user(dps.user_id);
    if (done) notify(u, 'DPS_MATURED', { dps_number: dps.dps_number, matured_amount: fmt(dps.matured_amount) });
    else if (given > 1) notify(u, 'DPS_INSTALLMENT', { dps_number: dps.dps_number, amount: fmt(dps.per_installment), delay_charge: fmt(delay), installment: given });
    return true;
  });
}

otpAction('dps_withdraw', (u, p) => tx(() => {
  const d = get('SELECT * FROM dps WHERE id = ? AND user_id = ?', p.id, u.id);
  if (!d || d.status !== 2) fail('Only matured DPS can be withdrawn');
  update('dps', d.id, { status: 3, withdrawn_at: now() });
  credit(u.id, d.matured_amount, 'dps_matured', `DPS ${d.dps_number} matured amount`);
  notify(u, 'DPS_CLOSED', { dps_number: d.dps_number, amount: fmt(d.matured_amount) });
  return { message: 'Matured amount added to your balance' };
}));

// ---------------------------------------------------------------- FDR
otpAction('fdr_open', (u, p) => tx(() => {
  const plan = get('SELECT * FROM fdr_plans WHERE id = ? AND status = 1', p.plan_id);
  if (!plan) fail('Plan not available');
  checkRange(p.amount, plan.min_amount, plan.max_amount);
  const number = uniqueNumber('fdr', 'fdr_number', 'FDR');
  debit(u.id, p.amount, 0, 'fdr_open', `FDR ${number} opened`);
  const id = insert('fdr', {
    user_id: u.id, plan_id: plan.id, fdr_number: number, plan_name: plan.name, amount: p.amount,
    interest_rate: plan.interest_rate, per_installment: pct(p.amount, plan.interest_rate),
    installment_interval: plan.installment_interval, next_installment_at: addDays(null, plan.installment_interval),
    locked_until: addDays(null, plan.locked_days), status: 1,
  });
  notify(u, 'FDR_OPENED', { plan: plan.name, fdr_number: number, amount: fmt(p.amount), interest: fmt(pct(p.amount, plan.interest_rate)) });
  return { message: 'FDR opened successfully', fdr: get('SELECT * FROM fdr WHERE id = ?', id) };
}));

export function payFdrInterest(f) {
  return tx(() => {
    credit(f.user_id, f.per_installment, 'fdr_interest', `FDR ${f.fdr_number} interest #${f.given_installment + 1}`);
    insert('installments', { kind: 'fdr', ref_id: f.id, amount: f.per_installment, scheduled_at: f.next_installment_at });
    update('fdr', f.id, {
      given_installment: f.given_installment + 1, profit_total: f.profit_total + f.per_installment,
      next_installment_at: addDays(f.next_installment_at, f.installment_interval),
    });
    notify(user(f.user_id), 'FDR_INTEREST', { fdr_number: f.fdr_number, amount: fmt(f.per_installment) });
  });
}

otpAction('fdr_close', (u, p) => tx(() => {
  const f = get('SELECT * FROM fdr WHERE id = ? AND user_id = ?', p.id, u.id);
  if (!f || f.status !== 1) fail('FDR not found or already closed');
  if (f.locked_until > now()) fail(`This FDR is locked until ${f.locked_until.slice(0, 10)}`);
  update('fdr', f.id, { status: 2, closed_at: now(), next_installment_at: null });
  credit(u.id, f.amount, 'fdr_closed', `FDR ${f.fdr_number} principal returned`);
  notify(u, 'FDR_CLOSED', { fdr_number: f.fdr_number, amount: fmt(f.amount) });
  return { message: 'FDR closed and principal returned to your balance' };
}));

// ---------------------------------------------------------------- Loans
otpAction('loan_apply', (u, p) => tx(() => {
  const plan = get('SELECT * FROM loan_plans WHERE id = ? AND status = 1', p.plan_id);
  if (!plan) fail('Plan not available');
  checkRange(p.amount, plan.min_amount, plan.max_amount);
  const number = uniqueNumber('loans', 'loan_number', 'LN');
  const id = insert('loans', {
    user_id: u.id, plan_id: plan.id, loan_number: number, plan_name: plan.name, amount: p.amount,
    per_installment: pct(p.amount, plan.installment_percent), total_installment: plan.total_installment,
    installment_interval: plan.installment_interval, delay_value: plan.delay_value, delay_fixed_charge: plan.fixed_charge,
    delay_percent_charge: plan.percent_charge, detail: p.detail, status: 0,
  });
  adminAlert(`New loan application from ${u.username}`, `/admin/loans/${id}`, u.id);
  notify(u, 'LOAN_REQUEST', { plan: plan.name, loan_number: number, amount: fmt(p.amount) });
  return { message: 'Loan application submitted', loan: get('SELECT * FROM loans WHERE id = ?', id) };
}));

export function decideLoan(id, approve, feedback) {
  return tx(() => {
    const l = get('SELECT * FROM loans WHERE id = ?', id);
    if (!l || l.status !== 0) fail('Only pending loans can be processed');
    if (approve) {
      update('loans', id, { status: 1, approved_at: now(), admin_feedback: feedback, next_installment_at: addDays(null, l.installment_interval) });
      credit(l.user_id, l.amount, 'loan_taken', `Loan ${l.loan_number} disbursed`);
      notify(user(l.user_id), 'LOAN_APPROVE', { loan_number: l.loan_number, amount: fmt(l.amount), per_installment: fmt(l.per_installment) });
    } else {
      update('loans', id, { status: 3, admin_feedback: feedback });
      notify(user(l.user_id), 'LOAN_REJECT', { loan_number: l.loan_number, amount: fmt(l.amount), reason: feedback || '' });
    }
  });
}

export function payLoanInstallment(l) {
  return tx(() => {
    const scheduled = l.next_installment_at;
    const delay = delayChargeFor(l, scheduled);
    try {
      debit(l.user_id, l.per_installment, delay, 'loan_installment', `Loan ${l.loan_number} installment #${l.given_installment + 1}`);
    } catch (e) {
      if (e.extra?.code !== 'INSUFFICIENT_BALANCE') throw e;
      return false;
    }
    insert('installments', { kind: 'loan', ref_id: l.id, amount: l.per_installment, delay_charge: delay, scheduled_at: scheduled });
    const given = l.given_installment + 1;
    const done = given >= l.total_installment;
    update('loans', l.id, {
      given_installment: given, delay_charge: l.delay_charge + delay, status: done ? 2 : 1,
      next_installment_at: done ? null : addDays(scheduled, l.installment_interval),
    });
    const u = user(l.user_id);
    notify(u, done ? 'LOAN_PAID' : 'LOAN_INSTALLMENT', { loan_number: l.loan_number, amount: fmt(l.per_installment), delay_charge: fmt(delay), installment: given });
    return true;
  });
}

// ---------------------------------------------------------------- scheduled jobs
function runJob(job, fn) {
  const id = insert('cron_logs', { job, started_at: now() });
  let processed = 0;
  let error = null;
  try { processed = fn(); } catch (e) { error = e.message; console.error(`[cron:${job}]`, e); }
  update('cron_logs', id, { processed, error, finished_at: now() });
  return { job, processed, error };
}

export const JOBS = {
  dps: () => runJob('dps', () => {
    let n = 0;
    for (const d of all('SELECT * FROM dps WHERE status = 1 AND next_installment_at <= ?', now())) if (payDpsInstallment(d)) n++;
    return n;
  }),
  fdr: () => runJob('fdr', () => {
    let n = 0;
    for (const f of all('SELECT * FROM fdr WHERE status = 1 AND next_installment_at <= ?', now())) { payFdrInterest(f); n++; }
    return n;
  }),
  loan: () => runJob('loan', () => {
    let n = 0;
    for (const l of all('SELECT * FROM loans WHERE status = 1 AND next_installment_at <= ?', now())) if (payLoanInstallment(l)) n++;
    return n;
  }),
  cleanup: () => runJob('cleanup', () => {
    const a = run("DELETE FROM otps WHERE expires_at < datetime('now','-1 day')").changes;
    const b = run("DELETE FROM password_resets WHERE created_at < datetime('now','-1 day')").changes;
    return a + b;
  }),
};

export function runAllJobs() {
  return Object.values(JOBS).map((j) => j());
}

let timer = null;
export function startScheduler(intervalMs = 60000) {
  if (timer) return;
  timer = setInterval(() => {
    // skip noisy log rows when there is nothing due
    const due = val('SELECT (SELECT COUNT(*) FROM dps WHERE status=1 AND next_installment_at <= ?) + (SELECT COUNT(*) FROM fdr WHERE status=1 AND next_installment_at <= ?) + (SELECT COUNT(*) FROM loans WHERE status=1 AND next_installment_at <= ?)', now(), now(), now());
    if (due > 0) { JOBS.dps(); JOBS.fdr(); JOBS.loan(); }
  }, intervalMs);
  setInterval(JOBS.cleanup, 6 * 3600 * 1000);
}
