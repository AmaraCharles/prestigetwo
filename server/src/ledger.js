import { run, val, insert } from './db.js';
import { fail, trxId } from './util.js';

/**
 * Credit a user's balance and write a ledger row. Call inside tx().
 * amount/charge are cents. Returns the transaction id.
 */
export function credit(userId, amount, remark, details, extra = {}) {
  if (!(amount > 0)) fail('Credit amount must be positive');
  run('UPDATE users SET balance = balance + ? WHERE id = ?', amount, userId);
  const post = val('SELECT balance FROM users WHERE id = ?', userId);
  return insert('transactions', {
    user_id: userId, amount, charge: extra.charge || 0, post_balance: post, trx_type: '+',
    trx: extra.trx || trxId(), remark, details, branch_id: extra.branch_id, staff_id: extra.staff_id,
  });
}

/**
 * Debit amount + charge from a user's balance atomically (fails if insufficient). Call inside tx().
 */
export function debit(userId, amount, charge, remark, details, extra = {}) {
  const total = amount + (charge || 0);
  if (!(total > 0)) fail('Debit amount must be positive');
  const r = run('UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?', total, userId, total);
  if (!r.changes) fail('Insufficient balance', 422, { code: 'INSUFFICIENT_BALANCE' });
  const post = val('SELECT balance FROM users WHERE id = ?', userId);
  return insert('transactions', {
    user_id: userId, amount, charge: charge || 0, post_balance: post, trx_type: '-',
    trx: extra.trx || trxId(), remark, details, branch_id: extra.branch_id, staff_id: extra.staff_id,
  });
}
