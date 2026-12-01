import { all, run } from './db.js';

// Settings hold human (decimal) money values; convert with toC() when used.
export const DEFAULTS = {
  general: {
    site_name: 'The Prestige Crest Bank',
    currency: 'USD',
    currency_symbol: '$',
    account_prefix: '10',
    registration: true,
    email_verification: true,
    sms_verification: false,
    kyc_required: true,
    otp_required: true,
    otp_email: true,
    otp_sms: false,
    signup_bonus: 0,
    maintenance: false,
    maintenance_message: 'We are performing scheduled maintenance. Please check back soon.',
    meta_description: 'Modern digital banking: deposits, transfers, savings and loans.',
    meta_keywords: 'bank, savings, loan, deposit',
    cookie_enabled: true,
    cookie_text: 'We use cookies to keep you signed in and to improve your experience.',
    timezone: 'UTC',
  },
  modules: {
    deposit: true, withdraw: true, own_transfer: true, other_transfer: true, wire_transfer: true,
    dps: true, fdr: true, loan: true, referral: true, branch: true, kyc: true, support: true,
  },
  own_transfer: { min: 1, max: 50000, fixed: 0, percent: 0, daily_limit: 100000, daily_count: 50 },
  wire_transfer: {
    min: 100, max: 100000, fixed: 10, percent: 1, daily_limit: 200000, monthly_limit: 1000000,
    daily_count: 10, monthly_count: 100,
    instructions: 'International wire transfers are reviewed and processed within 1-3 business days.',
    form: [
      { name: 'beneficiary_name', label: 'Beneficiary name', type: 'text', required: true },
      { name: 'bank_name', label: 'Bank name', type: 'text', required: true },
      { name: 'swift_code', label: 'SWIFT / BIC', type: 'text', required: true },
      { name: 'iban', label: 'IBAN / Account number', type: 'text', required: true },
      { name: 'country', label: 'Country', type: 'text', required: true },
      { name: 'purpose', label: 'Purpose', type: 'textarea', required: false },
    ],
  },
  referral: { deposit_levels: [5, 2, 1] }, // % commission per referral level on successful deposits
  mail: {
    driver: 'log', host: '', port: 587, secure: false, username: '', password: '',
    from_email: 'no-reply@theprestigecrestbank.local', from_name: 'The Prestige Crest Bank',
    global_template: '<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px"><h2 style="color:#0f766e">{{site_name}}</h2><p>Hello {{fullname}},</p><div>{{message}}</div><p style="color:#6b7280;font-size:12px;margin-top:32px">This is an automated message from {{site_name}}.</p></div>',
  },
  sms: { driver: 'log', twilio_sid: '', twilio_token: '', twilio_from: '' },
  kyc_form: [
    { name: 'id_type', label: 'ID type', type: 'select', required: true, options: ['National ID', 'Passport', 'Driver License'] },
    { name: 'id_number', label: 'ID number', type: 'text', required: true },
    { name: 'id_front', label: 'ID front image', type: 'file', required: true, extensions: 'jpg,jpeg,png,pdf' },
    { name: 'selfie', label: 'Selfie holding ID', type: 'file', required: false, extensions: 'jpg,jpeg,png' },
  ],
  frontend: {
    tagline: 'Banking for a greater you',
    hero_title: 'Bank Smarter. Live Better.',
    hero_subtitle: 'Secure, reliable and innovative banking solutions designed around you.',
    hero_image: '/images/hero.jpg',
    about_title: 'Built for everyday banking',
    about_text: 'The Prestige Crest Bank combines the reliability of a traditional bank with the convenience of a modern app. Visit any of our branches or bank entirely online.',
    features: [
      { title: 'Instant transfers', text: 'Send money to any The Prestige Crest Bank account instantly, or to other banks and abroad.' },
      { title: 'Savings plans', text: 'Build a habit with monthly DPS installments and earn interest on maturity.' },
      { title: 'Fixed deposits', text: 'Lock in funds and receive regular interest payouts directly to your balance.' },
      { title: 'Flexible loans', text: 'Apply online, get approved quickly and repay in simple installments.' },
      { title: 'Bank-grade security', text: 'Two-factor authentication, OTP-confirmed transactions and KYC verification.' },
      { title: 'Branch network', text: 'Prefer face-to-face? Our branch staff can open accounts and handle cash for you.' },
    ],
    faq: [
      { q: 'How do I open an account?', a: 'Register online and verify your email, or visit any branch.' },
      { q: 'Are there transfer fees?', a: 'Transfers between The Prestige Crest Bank accounts are free within your daily limit. Other-bank and wire fees are shown before you confirm.' },
      { q: 'How is DPS interest paid?', a: 'Interest is added to your DPS when the final installment is paid; you can then withdraw the matured amount to your balance.' },
    ],
    contact_email: 'support@theprestigecrestbank.local',
    contact_phone: '+1 555 0100',
    contact_address: '100 Market Street, Springfield',
    footer_text: 'Digital banking for everyone.',
  },
};

let cache = null;

export function settings() {
  if (!cache) {
    const stored = Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
    cache = {};
    for (const [k, def] of Object.entries(DEFAULTS)) {
      const s = stored[k];
      cache[k] = Array.isArray(def) ? (Array.isArray(s) ? s : def) : { ...def, ...(s && typeof s === 'object' ? s : {}) };
    }
  }
  return cache;
}

export function saveSetting(key, value) {
  if (!(key in DEFAULTS)) throw new Error(`Unknown setting ${key}`);
  const merged = Array.isArray(DEFAULTS[key]) ? value : { ...settings()[key], ...value };
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, merged);
  cache = null;
  return settings()[key];
}

/** Settings safe to expose publicly. */
export function publicSettings() {
  const s = settings();
  const g = s.general;
  return {
    site_name: g.site_name, currency: g.currency, currency_symbol: g.currency_symbol,
    registration: g.registration, maintenance: g.maintenance, maintenance_message: g.maintenance_message,
    meta_description: g.meta_description, meta_keywords: g.meta_keywords,
    cookie_enabled: g.cookie_enabled, cookie_text: g.cookie_text, kyc_required: g.kyc_required,
    modules: s.modules, frontend: s.frontend,
    dev_inbox: process.env.NODE_ENV !== 'production' && (s.mail.driver !== 'smtp' || s.sms.driver !== 'twilio'),
    screen_inbox: process.env.NODE_ENV === 'production' && (s.mail.driver !== 'smtp' || !s.mail.host),
  };
}
