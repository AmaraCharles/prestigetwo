-- The Prestige Crest Bank schema. All money columns are INTEGER cents. Timestamps are UTC 'YYYY-MM-DD HH:MM:SS'.

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL, -- NULL = super admin
  status INTEGER NOT NULL DEFAULT 1,
  image TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  routing_number TEXT,
  swift_code TEXT,
  email TEXT,
  mobile TEXT,
  address TEXT,
  map_location TEXT,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS branch_staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  mobile TEXT,
  address TEXT,
  password TEXT NOT NULL,
  designation INTEGER NOT NULL DEFAULT 0, -- 0 account officer, 1 branch manager
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS branch_staff_branches (
  staff_id INTEGER NOT NULL REFERENCES branch_staff(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, branch_id)
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_number TEXT NOT NULL UNIQUE,
  firstname TEXT NOT NULL,
  lastname TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  mobile TEXT,
  country TEXT,
  city TEXT,
  state TEXT,
  address TEXT,
  zip TEXT,
  image TEXT,
  password TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  status INTEGER NOT NULL DEFAULT 1,          -- 1 active, 0 banned
  ban_reason TEXT,
  ev INTEGER NOT NULL DEFAULT 0,              -- email verified
  sv INTEGER NOT NULL DEFAULT 0,              -- mobile verified
  kv INTEGER NOT NULL DEFAULT 0,              -- KYC: 0 unverified, 1 verified, 2 pending
  kyc_data TEXT,
  kyc_reject_reason TEXT,
  ts INTEGER NOT NULL DEFAULT 0,              -- 2FA enabled
  tsc TEXT,                                   -- 2FA secret
  ver_code TEXT,
  ver_code_sent_at TEXT,
  ref_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  branch_staff_id INTEGER REFERENCES branch_staff(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_logins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip TEXT, browser TEXT, os TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guard TEXT NOT NULL,
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  token TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  charge INTEGER NOT NULL DEFAULT 0,
  post_balance INTEGER NOT NULL,
  trx_type TEXT NOT NULL CHECK (trx_type IN ('+','-')),
  trx TEXT NOT NULL,
  remark TEXT NOT NULL,
  details TEXT,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  staff_id INTEGER REFERENCES branch_staff(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_trx_user ON transactions(user_id, id);

CREATE TABLE IF NOT EXISTS gateways (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'manual',        -- 'auto' | 'manual'
  status INTEGER NOT NULL DEFAULT 1,
  currency TEXT NOT NULL DEFAULT 'USD',
  rate REAL NOT NULL DEFAULT 1,               -- 1 site currency = rate gateway currency
  min_amount INTEGER NOT NULL DEFAULT 100,
  max_amount INTEGER NOT NULL DEFAULT 10000000,
  fixed_charge INTEGER NOT NULL DEFAULT 0,
  percent_charge REAL NOT NULL DEFAULT 0,
  credentials TEXT NOT NULL DEFAULT '{}',
  form TEXT NOT NULL DEFAULT '[]',
  instructions TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gateway_id INTEGER REFERENCES gateways(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  charge INTEGER NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 1,
  final_amount INTEGER NOT NULL,              -- payable in gateway currency (cents)
  method_currency TEXT,
  trx TEXT NOT NULL UNIQUE,
  status INTEGER NOT NULL DEFAULT 0,          -- 0 initiated, 1 successful, 2 pending review, 3 rejected
  detail TEXT,
  provider_ref TEXT,
  admin_feedback TEXT,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  staff_id INTEGER REFERENCES branch_staff(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS withdraw_methods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  rate REAL NOT NULL DEFAULT 1,
  min_amount INTEGER NOT NULL DEFAULT 100,
  max_amount INTEGER NOT NULL DEFAULT 10000000,
  fixed_charge INTEGER NOT NULL DEFAULT 0,
  percent_charge REAL NOT NULL DEFAULT 0,
  form TEXT NOT NULL DEFAULT '[]',
  instructions TEXT,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method_id INTEGER REFERENCES withdraw_methods(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  charge INTEGER NOT NULL DEFAULT 0,
  after_charge INTEGER NOT NULL,
  rate REAL NOT NULL DEFAULT 1,
  final_amount INTEGER NOT NULL,
  currency TEXT,
  trx TEXT NOT NULL UNIQUE,
  status INTEGER NOT NULL DEFAULT 2,          -- 1 approved, 2 pending, 3 rejected
  detail TEXT,
  admin_feedback TEXT,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  staff_id INTEGER REFERENCES branch_staff(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS other_banks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  min_amount INTEGER NOT NULL DEFAULT 100,
  max_amount INTEGER NOT NULL DEFAULT 10000000,
  fixed_charge INTEGER NOT NULL DEFAULT 0,
  percent_charge REAL NOT NULL DEFAULT 0,
  daily_limit INTEGER NOT NULL DEFAULT 0,     -- 0 = unlimited
  monthly_limit INTEGER NOT NULL DEFAULT 0,
  daily_count INTEGER NOT NULL DEFAULT 0,
  monthly_count INTEGER NOT NULL DEFAULT 0,
  processing_time TEXT,
  instructions TEXT,
  form TEXT NOT NULL DEFAULT '[]',
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('own','other')),
  bank_id INTEGER REFERENCES other_banks(id) ON DELETE CASCADE,
  beneficiary_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  beneficiary_id INTEGER REFERENCES beneficiaries(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('own','other','wire')),
  amount INTEGER NOT NULL,
  charge INTEGER NOT NULL DEFAULT 0,
  final_amount INTEGER NOT NULL,
  trx TEXT NOT NULL UNIQUE,
  status INTEGER NOT NULL DEFAULT 0,          -- 0 pending, 1 completed, 2 rejected
  detail TEXT,
  reject_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dps_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  per_installment INTEGER NOT NULL,
  installment_interval INTEGER NOT NULL,      -- days
  total_installment INTEGER NOT NULL,
  interest_rate REAL NOT NULL,                -- % on total deposited, paid at maturity
  delay_value INTEGER NOT NULL DEFAULT 0,     -- grace days before delay charge
  fixed_charge INTEGER NOT NULL DEFAULT 0,    -- delay charge
  percent_charge REAL NOT NULL DEFAULT 0,     -- delay charge % of installment
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES dps_plans(id) ON DELETE SET NULL,
  dps_number TEXT NOT NULL UNIQUE,
  plan_name TEXT,
  per_installment INTEGER NOT NULL,
  total_installment INTEGER NOT NULL,
  given_installment INTEGER NOT NULL DEFAULT 0,
  installment_interval INTEGER NOT NULL,
  interest_rate REAL NOT NULL,
  delay_value INTEGER NOT NULL DEFAULT 0,
  delay_fixed_charge INTEGER NOT NULL DEFAULT 0,
  delay_percent_charge REAL NOT NULL DEFAULT 0,
  delay_charge INTEGER NOT NULL DEFAULT 0,    -- total delay charges paid
  matured_amount INTEGER NOT NULL,
  next_installment_at TEXT,
  status INTEGER NOT NULL DEFAULT 1,          -- 1 running, 2 matured, 3 withdrawn
  withdrawn_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fdr_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  interest_rate REAL NOT NULL,                -- % of principal paid every interval
  installment_interval INTEGER NOT NULL,      -- days
  locked_days INTEGER NOT NULL,
  min_amount INTEGER NOT NULL,
  max_amount INTEGER NOT NULL,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fdr (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES fdr_plans(id) ON DELETE SET NULL,
  fdr_number TEXT NOT NULL UNIQUE,
  plan_name TEXT,
  amount INTEGER NOT NULL,
  interest_rate REAL NOT NULL,
  per_installment INTEGER NOT NULL,           -- interest per interval
  installment_interval INTEGER NOT NULL,
  given_installment INTEGER NOT NULL DEFAULT 0,
  profit_total INTEGER NOT NULL DEFAULT 0,
  next_installment_at TEXT,
  locked_until TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 1,          -- 1 running, 2 closed
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS loan_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  min_amount INTEGER NOT NULL,
  max_amount INTEGER NOT NULL,
  installment_percent REAL NOT NULL,          -- each installment = % of loan amount
  installment_interval INTEGER NOT NULL,
  total_installment INTEGER NOT NULL,
  delay_value INTEGER NOT NULL DEFAULT 0,
  fixed_charge INTEGER NOT NULL DEFAULT 0,
  percent_charge REAL NOT NULL DEFAULT 0,
  instructions TEXT,
  form TEXT NOT NULL DEFAULT '[]',
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES loan_plans(id) ON DELETE SET NULL,
  loan_number TEXT NOT NULL UNIQUE,
  plan_name TEXT,
  amount INTEGER NOT NULL,
  per_installment INTEGER NOT NULL,
  total_installment INTEGER NOT NULL,
  given_installment INTEGER NOT NULL DEFAULT 0,
  installment_interval INTEGER NOT NULL,
  delay_value INTEGER NOT NULL DEFAULT 0,
  delay_fixed_charge INTEGER NOT NULL DEFAULT 0,
  delay_percent_charge REAL NOT NULL DEFAULT 0,
  delay_charge INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  next_installment_at TEXT,
  status INTEGER NOT NULL DEFAULT 0,          -- 0 pending, 1 running, 2 paid, 3 rejected
  admin_feedback TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS installments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('dps','fdr','loan')),
  ref_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  delay_charge INTEGER NOT NULL DEFAULT 0,
  scheduled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_inst ON installments(kind, ref_id);

CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  ticket TEXT NOT NULL UNIQUE,
  subject TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 2,        -- 1 low, 2 medium, 3 high
  status INTEGER NOT NULL DEFAULT 0,          -- 0 open, 1 answered, 2 customer reply, 3 closed
  last_reply TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  message TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY,
  original TEXT,
  mime TEXT,
  owner_type TEXT,
  owner_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  url TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notification_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  act TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  email_body TEXT NOT NULL,
  sms_body TEXT NOT NULL,
  shortcodes TEXT NOT NULL DEFAULT '[]',
  email_status INTEGER NOT NULL DEFAULT 1,
  sms_status INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  sent_to TEXT,
  subject TEXT,
  message TEXT,
  status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT,
  send_via TEXT NOT NULL,
  action TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  in_menu INTEGER NOT NULL DEFAULT 1,
  in_footer INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS languages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  translations TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS cron_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

-- Every successful admin write (who did what, to what, from where). Secrets are redacted.
CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  admin_username TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_admin ON admin_audit(admin_id, id);
