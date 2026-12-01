import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, insert, val, tx, run } from './db.js';
import { credit } from './ledger.js';
import { DRIVERS } from './gateways.js';

const T = (act, name, subject, body, codes = []) => ({ act, name, subject, body, codes });
const TEMPLATES = [
  T('EVER_CODE', 'Email verification code', 'Verify your email', 'Your email verification code is <b>{{code}}</b>.', ['code']),
  T('SVER_CODE', 'Mobile verification code', 'Verify your mobile', 'Your mobile verification code is {{code}}.', ['code']),
  T('PASS_RESET_CODE', 'Password reset code', 'Password reset code', 'Use code <b>{{code}}</b> to reset your password. It expires in 30 minutes. If you did not request this, ignore this message.', ['code']),
  T('PASS_RESET_DONE', 'Password reset done', 'Your password was changed', 'Your password was changed at {{time}} (UTC). If this was not you, contact support immediately.', ['time']),
  T('OTP', 'Transaction OTP', 'Your verification code', 'Your one-time code is <b>{{code}}</b>. It expires in {{minutes}} minutes. Never share it with anyone.', ['code', 'minutes']),
  T('ACCOUNT_OPENED', 'Account opened', 'Welcome to {{site_name}}', 'Your account is ready. Account number: <b>{{account_number}}</b>. {{password}}', ['account_number', 'password']),
  T('DEPOSIT_COMPLETE', 'Deposit completed', 'Deposit successful', 'Your deposit of {{amount}} {{currency}} via {{method}} was successful. Charge: {{charge}} {{currency}}. TRX: {{trx}}.', ['amount', 'charge', 'method', 'trx']),
  T('DEPOSIT_REQUEST', 'Deposit request', 'Deposit request received', 'Your deposit request of {{amount}} {{currency}} via {{method}} is under review. TRX: {{trx}}.', ['amount', 'method', 'trx']),
  T('DEPOSIT_REJECT', 'Deposit rejected', 'Deposit rejected', 'Your deposit of {{amount}} {{currency}} via {{method}} was rejected. Reason: {{reason}}. TRX: {{trx}}.', ['amount', 'method', 'trx', 'reason']),
  T('WITHDRAW_REQUEST', 'Withdraw request', 'Withdraw request received', 'Your withdraw request of {{amount}} {{currency}} via {{method}} is being processed. Charge: {{charge}} {{currency}}. TRX: {{trx}}.', ['amount', 'charge', 'method', 'trx']),
  T('WITHDRAW_APPROVE', 'Withdraw approved', 'Withdrawal approved', 'Your withdrawal of {{amount}} {{currency}} via {{method}} has been sent. TRX: {{trx}}.', ['amount', 'method', 'trx']),
  T('WITHDRAW_REJECT', 'Withdraw rejected', 'Withdrawal rejected', 'Your withdrawal of {{amount}} {{currency}} was rejected and refunded. Reason: {{reason}}. TRX: {{trx}}.', ['amount', 'method', 'trx', 'reason']),
  T('BAL_ADD', 'Balance added', 'Balance added to your account', '{{amount}} {{currency}} was added to your account. Note: {{remark}}. New balance: {{post_balance}} {{currency}}.', ['amount', 'remark', 'post_balance']),
  T('BAL_SUB', 'Balance subtracted', 'Balance deducted from your account', '{{amount}} {{currency}} was deducted from your account. Note: {{remark}}. New balance: {{post_balance}} {{currency}}.', ['amount', 'remark', 'post_balance']),
  T('TRANSFER_SENT', 'Transfer sent', 'Money sent', 'You sent {{amount}} {{currency}} to account {{to_account}}. Charge: {{charge}} {{currency}}. TRX: {{trx}}.', ['amount', 'charge', 'to_account', 'trx']),
  T('TRANSFER_RECEIVED', 'Transfer received', 'Money received', 'You received {{amount}} {{currency}} from account {{from_account}}. TRX: {{trx}}.', ['amount', 'from_account', 'trx']),
  T('OTHER_TRANSFER_REQUEST', 'Other bank transfer request', 'Transfer request received', 'Your transfer of {{amount}} {{currency}} to {{bank}} ({{account}}) is being processed. TRX: {{trx}}.', ['amount', 'charge', 'bank', 'account', 'trx']),
  T('OTHER_TRANSFER_COMPLETE', 'Other bank transfer completed', 'Transfer completed', 'Your transfer of {{amount}} {{currency}} has been completed. TRX: {{trx}}.', ['amount', 'trx']),
  T('OTHER_TRANSFER_REJECT', 'Other bank transfer rejected', 'Transfer rejected', 'Your transfer of {{amount}} {{currency}} was rejected and refunded. Reason: {{reason}}. TRX: {{trx}}.', ['amount', 'trx', 'reason']),
  T('WIRE_REQUEST', 'Wire transfer request', 'Wire transfer received', 'Your wire transfer of {{amount}} {{currency}} is under review. Charge: {{charge}} {{currency}}. TRX: {{trx}}.', ['amount', 'charge', 'trx']),
  T('WIRE_COMPLETE', 'Wire transfer completed', 'Wire transfer completed', 'Your wire transfer of {{amount}} {{currency}} has been completed. TRX: {{trx}}.', ['amount', 'trx']),
  T('WIRE_REJECT', 'Wire transfer rejected', 'Wire transfer rejected', 'Your wire transfer of {{amount}} {{currency}} was rejected and refunded. Reason: {{reason}}. TRX: {{trx}}.', ['amount', 'trx', 'reason']),
  T('DPS_OPENED', 'DPS opened', 'DPS opened', 'Your DPS {{dps_number}} ({{plan}}) is open. Installment: {{per_installment}} {{currency}}. Maturity amount: {{matured_amount}} {{currency}}.', ['plan', 'dps_number', 'per_installment', 'matured_amount']),
  T('DPS_INSTALLMENT', 'DPS installment paid', 'DPS installment paid', 'Installment #{{installment}} of {{amount}} {{currency}} for DPS {{dps_number}} was paid. Delay charge: {{delay_charge}} {{currency}}.', ['dps_number', 'amount', 'delay_charge', 'installment']),
  T('DPS_MATURED', 'DPS matured', 'Your DPS has matured', 'DPS {{dps_number}} has matured. You can now withdraw {{matured_amount}} {{currency}} to your balance.', ['dps_number', 'matured_amount']),
  T('DPS_CLOSED', 'DPS withdrawn', 'DPS withdrawn', '{{amount}} {{currency}} from DPS {{dps_number}} was added to your balance.', ['dps_number', 'amount']),
  T('FDR_OPENED', 'FDR opened', 'FDR opened', 'Your FDR {{fdr_number}} ({{plan}}) of {{amount}} {{currency}} is open. Interest per installment: {{interest}} {{currency}}.', ['plan', 'fdr_number', 'amount', 'interest']),
  T('FDR_INTEREST', 'FDR interest paid', 'FDR interest received', 'Interest of {{amount}} {{currency}} for FDR {{fdr_number}} was added to your balance.', ['fdr_number', 'amount']),
  T('FDR_CLOSED', 'FDR closed', 'FDR closed', 'FDR {{fdr_number}} is closed and {{amount}} {{currency}} returned to your balance.', ['fdr_number', 'amount']),
  T('LOAN_REQUEST', 'Loan application', 'Loan application received', 'Your loan application {{loan_number}} for {{amount}} {{currency}} ({{plan}}) is under review.', ['plan', 'loan_number', 'amount']),
  T('LOAN_APPROVE', 'Loan approved', 'Loan approved', 'Loan {{loan_number}} of {{amount}} {{currency}} was approved and added to your balance. Installment: {{per_installment}} {{currency}}.', ['loan_number', 'amount', 'per_installment']),
  T('LOAN_REJECT', 'Loan rejected', 'Loan rejected', 'Loan application {{loan_number}} for {{amount}} {{currency}} was rejected. Reason: {{reason}}.', ['loan_number', 'amount', 'reason']),
  T('LOAN_INSTALLMENT', 'Loan installment paid', 'Loan installment paid', 'Installment #{{installment}} of {{amount}} {{currency}} for loan {{loan_number}} was paid. Delay charge: {{delay_charge}} {{currency}}.', ['loan_number', 'amount', 'delay_charge', 'installment']),
  T('LOAN_PAID', 'Loan fully paid', 'Loan fully paid', 'Congratulations! Loan {{loan_number}} is fully repaid.', ['loan_number']),
  T('KYC_APPROVE', 'KYC approved', 'Identity verified', 'Your KYC verification was approved. All features are now available.'),
  T('KYC_REJECT', 'KYC rejected', 'KYC verification rejected', 'Your KYC verification was rejected. Reason: {{reason}}. Please submit again.', ['reason']),
  T('REFERRAL_COMMISSION', 'Referral commission', 'Referral commission received', 'You earned {{amount}} {{currency}} level {{level}} commission from {{from_username}}.', ['amount', 'level', 'from_username']),
  T('ADMIN_SUPPORT_REPLY', 'Support reply', 'Reply to ticket #{{ticket_id}}', 'Our team replied to "{{ticket_subject}}":<br><br>{{reply}}', ['ticket_id', 'ticket_subject', 'reply']),
  T('BRANCH_DEPOSIT', 'Branch deposit', 'Cash deposit received', '{{amount}} {{currency}} cash was deposited to your account at our branch. TRX: {{trx}}. Balance: {{post_balance}} {{currency}}.', ['amount', 'trx', 'post_balance']),
  T('BRANCH_WITHDRAW', 'Branch withdrawal', 'Cash withdrawal', '{{amount}} {{currency}} cash was withdrawn from your account at our branch. TRX: {{trx}}. Balance: {{post_balance}} {{currency}}.', ['amount', 'trx', 'post_balance']),
];

const strip = (s) => s.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '');

export function ensureSeed() {
  // templates are upserted so new ones appear after upgrades
  for (const t of TEMPLATES) {
    if (!get('SELECT 1 FROM notification_templates WHERE act = ?', t.act)) {
      insert('notification_templates', { act: t.act, name: t.name, subject: t.subject, email_body: t.body, sms_body: strip(t.body), shortcodes: t.codes, email_status: 1, sms_status: ['EVER_CODE', 'PASS_RESET_CODE', 'OTP'].includes(t.act) ? 0 : 1 });
    }
  }
  // One gateway row per automatic driver; new drivers appear (disabled) after upgrades.
  for (const [code, d] of Object.entries(DRIVERS)) {
    if (!get('SELECT 1 FROM gateways WHERE code = ?', code)) {
      insert('gateways', {
        code, type: 'auto', status: 0, min_amount: 1000, max_amount: 5000000, fixed_charge: 0, percent_charge: 0,
        ...d.defaults, credentials: Object.fromEntries(d.credentials.map((c) => [c.key, c.options ? c.options[0] : ''])),
      });
    }
  }
  if (val('SELECT COUNT(*) FROM admins')) return;

  const h = (p) => bcrypt.hashSync(p, 10);

  // Production: create only the first admin from env vars. No demo users, staff, balances or sample plans.
  if (process.env.NODE_ENV === 'production') {
    const { ADMIN_USERNAME = 'admin', ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
      throw new Error('First production start: set ADMIN_EMAIL and ADMIN_PASSWORD (min 12 chars) to create the first admin.');
    }
    tx(() => {
      insert('admins', { name: 'Super Admin', email: ADMIN_EMAIL, username: ADMIN_USERNAME, password: h(ADMIN_PASSWORD) });
      insert('languages', { code: 'en', name: 'English', is_default: 1, translations: {} });
      insert('pages', { slug: 'about', title: 'About us', content: 'The Prestige Crest Bank is a digital-first bank.', in_menu: 1 });
      insert('pages', { slug: 'privacy-policy', title: 'Privacy policy', content: 'Replace with your reviewed privacy policy.', in_menu: 0, in_footer: 1 });
      insert('pages', { slug: 'terms', title: 'Terms of service', content: 'Replace with your reviewed terms of service.', in_menu: 0, in_footer: 1 });
    });
    console.log(`Created first admin "${ADMIN_USERNAME}". Remove ADMIN_PASSWORD from the environment now.`);
    return;
  }

  tx(() => {
    insert('admins', { name: 'Super Admin', email: 'admin@theprestigecrestbank.local', username: 'admin', password: h('admin12345') });
    insert('roles', { name: 'Support agent', permissions: ['dashboard', 'users', 'tickets', 'kyc'] });
    insert('roles', { name: 'Finance officer', permissions: ['dashboard', 'deposits', 'withdrawals', 'transfers', 'loans', 'dps', 'fdr', 'reports'] });

    insert('gateways', {
      min_amount: 1000, max_amount: 5000000,
      code: 'manual_bank', name: 'Bank Deposit', type: 'manual', status: 1, currency: 'USD', rate: 1, fixed_charge: 0,
      instructions: 'Transfer the payable amount to account 0012345678 (The Prestige Crest Bank Holdings) and upload your receipt.',
      form: [
        { name: 'sender_name', label: 'Sender name', type: 'text', required: true },
        { name: 'reference', label: 'Bank reference', type: 'text', required: true },
        { name: 'receipt', label: 'Payment receipt', type: 'file', required: true, extensions: 'jpg,jpeg,png,pdf' },
      ],
    });

    insert('withdraw_methods', { name: 'Bank Account', currency: 'USD', rate: 1, min_amount: 1000, max_amount: 2000000, fixed_charge: 100, percent_charge: 1, instructions: 'Funds arrive within 1-2 business days.', form: [
      { name: 'bank_name', label: 'Bank name', type: 'text', required: true },
      { name: 'account_name', label: 'Account name', type: 'text', required: true },
      { name: 'account_number', label: 'Account number', type: 'text', required: true },
    ] });
    insert('withdraw_methods', { name: 'Mobile Wallet', currency: 'USD', rate: 1, min_amount: 500, max_amount: 100000, fixed_charge: 50, percent_charge: 0.5, form: [
      { name: 'wallet', label: 'Wallet provider', type: 'select', required: true, options: ['PayPal', 'Wise', 'Payoneer'] },
      { name: 'wallet_id', label: 'Wallet email / ID', type: 'text', required: true },
    ] });

    insert('other_banks', { name: 'Riverside Bank', min_amount: 1000, max_amount: 1000000, fixed_charge: 200, percent_charge: 0.5, daily_limit: 2000000, daily_count: 10, processing_time: '1 business day', form: [{ name: 'branch', label: 'Branch name', type: 'text', required: false }] });
    insert('other_banks', { name: 'Summit Credit Union', min_amount: 500, max_amount: 500000, fixed_charge: 150, percent_charge: 0, processing_time: 'Same day', form: [] });

    insert('dps_plans', { name: 'Starter Saver', per_installment: 5000, installment_interval: 30, total_installment: 12, interest_rate: 6, delay_value: 3, fixed_charge: 200, percent_charge: 1 });
    insert('dps_plans', { name: 'Growth Saver', per_installment: 20000, installment_interval: 30, total_installment: 24, interest_rate: 9, delay_value: 5, fixed_charge: 500, percent_charge: 1 });
    insert('dps_plans', { name: 'Weekly Habit', per_installment: 1000, installment_interval: 7, total_installment: 52, interest_rate: 5, delay_value: 2, fixed_charge: 50, percent_charge: 0 });

    insert('fdr_plans', { name: '3-Month Fixed', interest_rate: 1, installment_interval: 30, locked_days: 90, min_amount: 10000, max_amount: 5000000 });
    insert('fdr_plans', { name: '1-Year Fixed', interest_rate: 1.5, installment_interval: 30, locked_days: 365, min_amount: 50000, max_amount: 20000000 });

    insert('loan_plans', { name: 'Personal Loan', min_amount: 50000, max_amount: 1000000, installment_percent: 9, installment_interval: 30, total_installment: 12, delay_value: 5, fixed_charge: 1000, percent_charge: 2, instructions: 'Repaid automatically from your balance every 30 days.', form: [
      { name: 'purpose', label: 'Purpose of loan', type: 'select', required: true, options: ['Education', 'Medical', 'Home improvement', 'Business', 'Other'] },
      { name: 'monthly_income', label: 'Monthly income', type: 'number', required: true },
      { name: 'income_proof', label: 'Proof of income', type: 'file', required: false, extensions: 'jpg,jpeg,png,pdf' },
    ] });
    insert('loan_plans', { name: 'Quick Cash', min_amount: 10000, max_amount: 100000, installment_percent: 27, installment_interval: 30, total_installment: 4, delay_value: 2, fixed_charge: 500, percent_charge: 1, form: [] });

    const b1 = insert('branches', { name: 'Downtown', code: 'DT01', routing_number: '021000021', swift_code: 'TPCBUS33', email: 'downtown@theprestigecrestbank.local', mobile: '+1 555 0101', address: '100 Market Street' });
    const b2 = insert('branches', { name: 'Riverside', code: 'RS02', routing_number: '021000022', swift_code: 'TPCBUS33RS', email: 'riverside@theprestigecrestbank.local', mobile: '+1 555 0102', address: '42 River Road' });
    const mgr = insert('branch_staff', { name: 'Morgan Manager', email: 'manager@theprestigecrestbank.local', password: h('staff12345'), designation: 1 });
    const off = insert('branch_staff', { name: 'Alex Officer', email: 'officer@theprestigecrestbank.local', password: h('staff12345'), designation: 0 });
    insert('branch_staff_branches', { staff_id: mgr, branch_id: b1 });
    insert('branch_staff_branches', { staff_id: mgr, branch_id: b2 });
    insert('branch_staff_branches', { staff_id: off, branch_id: b1 });

    insert('languages', { code: 'en', name: 'English', is_default: 1, translations: {} });
    insert('languages', { code: 'fr', name: 'Français', is_default: 0, translations: { Dashboard: 'Tableau de bord', Deposit: 'Dépôt', Withdraw: 'Retrait', Transfer: 'Virement', Transactions: 'Transactions', Login: 'Connexion', Register: 'Inscription', Profile: 'Profil', Logout: 'Déconnexion', Support: 'Assistance', Loans: 'Prêts', Referrals: 'Parrainages' } });

    insert('pages', { slug: 'about', title: 'About us', content: 'The Prestige Crest Bank is a digital-first bank.\n\nWe believe banking should be simple, transparent and available wherever you are.', in_menu: 1 });
    insert('pages', { slug: 'privacy-policy', title: 'Privacy policy', content: 'We collect only the information needed to provide banking services and comply with regulations.\n\nWe never sell your data.', in_menu: 0, in_footer: 1 });
    insert('pages', { slug: 'terms', title: 'Terms of service', content: 'By opening an account you agree to use our services lawfully and keep your credentials secure.', in_menu: 0, in_footer: 1 });

    const demo = insert('users', { account_number: '1000000001', firstname: 'Demo', lastname: 'Customer', username: 'demo', email: 'demo@theprestigecrestbank.local', mobile: '+15550199', country: 'United States', password: h('demo12345'), ev: 1, sv: 1, kv: 1, branch_id: b1 });
    const friend = insert('users', { account_number: '1000000002', firstname: 'Jamie', lastname: 'Friend', username: 'jamie', email: 'jamie@theprestigecrestbank.local', country: 'United States', password: h('demo12345'), ev: 1, sv: 1, kv: 1, ref_by: demo });
    credit(demo, 250000, 'balance_add', 'Opening balance');
    credit(friend, 50000, 'balance_add', 'Opening balance');
  });
  console.log('Seeded demo data. Admin: admin / admin12345 · User: demo / demo12345 · Staff: manager@theprestigecrestbank.local / staff12345');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--reset')) {
    for (const t of ['users', 'admins', 'roles', 'gateways', 'withdraw_methods', 'other_banks', 'dps_plans', 'fdr_plans', 'loan_plans', 'branch_staff', 'branches', 'languages', 'pages', 'settings', 'notification_templates', 'subscribers', 'support_tickets', 'cron_logs', 'files', 'otps', 'password_resets']) run(`DELETE FROM ${t}`);
  }
  ensureSeed();
}
