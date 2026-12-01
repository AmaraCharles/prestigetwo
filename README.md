# The Prestige Crest Bank

A full digital-banking platform: **Node.js (Express) API + React (Vite) frontend**, with three portals — customers, admins and branch staff.

## Quick start

Requires **Node.js 22.13+** (uses the built-in `node:sqlite`, so there is no database server to install).

```bash
npm run install:all      # installs server + client dependencies
npm run dev              # API on :4000, React dev server on :5173
```

Open http://localhost:5173. Demo accounts (created automatically on first start):

| Portal | URL | Login | Password |
|---|---|---|---|
| Customer | `/login` | `demo` (or `jamie`) | `demo12345` |
| Admin | `/admin/login` | `admin` | `admin12345` |
| Branch manager | `/staff/login` | `manager@theprestigecrestbank.local` | `staff12345` |
| Account officer | `/staff/login` | `officer@theprestigecrestbank.local` | `staff12345` |

Emails and SMS are **printed to the server console** until you configure SMTP / Twilio in *Admin → Notifications* — that is where you'll find verification codes and OTPs while developing.

**Going live:** follow [GO_LIVE.md](GO_LIVE.md) (step-by-step with copy-paste prompts). Production needs `ADMIN_EMAIL` / `ADMIN_PASSWORD` on first start (see `.env.example`); demo accounts are never created when `NODE_ENV=production`. A `Dockerfile` is included.

Production: `npm run build && npm start` — the API serves the built React app on port 4000. Set `JWT_SECRET` (required when `NODE_ENV=production`), optionally `PORT`, `DB_PATH`, `UPLOAD_DIR`, `CLIENT_URL`.

Tests: `npm test` runs end-to-end API tests on an in-memory database (auth, transfers, OTP, deposits, withdrawals, DPS/FDR/loan lifecycles with the scheduler, KYC, staff counter, role permissions, ledger consistency).

## Features

**Customers** — registration with referral links · email / SMS verification · 2FA (authenticator app) · password reset · KYC with admin-defined form · dashboard · transactions with filters, PDF statements and receipts · deposits (demo sandbox, Stripe, Paystack, Flutterwave, manual gateways with custom forms) · withdrawals (custom methods & forms) · beneficiaries · transfers within the bank, to other banks and by wire (limits, charges, admin review) · OTP confirmation of every money movement (email, SMS or authenticator) · DPS savings plans · FDR fixed deposits · loans with custom application forms · multi-level referral commissions · support tickets with attachments · notifications · profile & login history.

**Admins** — dashboard with stats and 12-month chart · user management (filters, edit, ban, add/subtract balance, login-as, notify one/all) · KYC review & form builder · deposits / withdrawals / transfers review · gateways & withdraw methods · other banks · transfer limits & wire form · DPS / FDR / loan plans and accounts (loan approval) · branches, branch staff, admins, roles & permissions · referral levels · general settings, modules, maintenance mode, cookie banner, SEO · email/SMS config and editable templates · reports (transactions, logins, notifications) · support tickets · subscribers & newsletter · website content and pages · languages & translations · scheduled jobs · system info.

**Branch staff** — open customer accounts · counter cash deposit / withdrawal · account lookup · history; managers see all activity in their branches, officers see their own.

## How it works

- **Money** is stored as integer cents. Every balance change goes through `ledger.js` inside a SQLite transaction and writes a transaction row; debits use a guarded `UPDATE … WHERE balance >= ?` so balances can't go negative. The API converts cents to decimals on output (`serialize` in `util.js`).
- **Scheduled jobs** (`banking.js`) run every minute: DPS and loan installments are auto-debited (with grace period and delay charges), FDR interest is credited. Admins can trigger them manually.
- **OTP**: sensitive actions are registered with `otpAction()`; the route returns `{ otp_required, otp_id }`, and `/user/otp/:id/verify` executes the stored action exactly once.
- **Dynamic forms**: admins design forms (KYC, manual gateways, withdraw methods, other banks, loan plans, wire transfers); `forms.js` validates submissions and stores uploaded files privately (served only to their owner or staff).

```
server/src
  index.js        app, middleware, error handling
  db.js schema.sql seed.js
  auth.js otp.js ledger.js banking.js gateways.js notify.js forms.js files.js pdf.js crud.js settings.js
  routes/ public.js user.js admin.js staff.js
client/src
  main.jsx (routes) app.jsx api.js ui.jsx forms.jsx layout.jsx
  pages/ public.jsx user.jsx userMoney.jsx admin.jsx adminOps.jsx adminSys.jsx staff.jsx
```

## Payment gateways

20 automatic gateways plus the demo sandbox. They are all disabled until you add credentials in *Admin → Payment gateways*:

| Type | Gateways | How payment is confirmed |
|---|---|---|
| Hosted checkout (redirect) | Stripe, PayPal, Checkout.com, Razorpay, Instamojo, Mollie, Mercado Pago, Paystack, Flutterwave, Coinbase Commerce, CoinGate, BTCPay | server re-checks the payment with the provider when the customer returns |
| Form post | Authorize.Net (Accept Hosted), Paytm | server re-checks with the provider |
| Form post + webhook | Skrill, Perfect Money, Payeer | signed notification to `/api/ipn/<code>` |
| Crypto + webhook | NOWPayments, CoinPayments, Blockchain.com (pay-to-address) | signed notification to `/api/ipn/<code>` |
| Hosted buy-link | 2Checkout (Verifone ConvertPlus) | server queries the 2Checkout order API (the IPN only triggers that check) |
| Tokenized card | NMI (Collect.js lightbox) | server charges the one-time token and credits only on approval; card numbers never touch your server |

Deposits are credited only when the provider confirms the exact amount and currency. Webhook URLs are shown on each gateway's settings page and must be reachable from the internet (set `APP_URL` to your public URL). Stored secrets are never sent back to the browser. Several providers have a *Mode → sandbox* option for testing.

Not included: VoguePay (the service has shut down) and Cashmaal. The Stripe.js and Stripe V3 variants are also left out, because Stripe Checkout already covers them.

## Email

Out of the box, emails are printed to the server console. To send real email, open *Admin → Notifications → Email (SMTP)*, set **Driver** to SMTP and enter your provider's host, port, username and password. For Gmail that's `smtp.gmail.com`, port 465 with TLS on, and an app password. Then use *Send test email*. Each send attempt, and whether it worked, appears in *Reports → Notification history*.

## Before going live

Disable the **Demo Card** gateway, set a strong `JWT_SECRET`, configure SMTP, put the app behind HTTPS, back up `server/data/bank.db`, and review the code with your own security and compliance requirements in mind. SQLite suits a single server; for multiple instances move to PostgreSQL.
