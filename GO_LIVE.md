# Going live: The Prestige Crest Bank

Work through the phases in order. Each phase has a **prompt** in a box. Paste it into Claude Code, opened in this project folder, and it does that step with you. Tick each box as you finish it.

---

## Phase 0: Legal check (before anything is public)

Calling yourself a "bank" and holding customers' money is regulated almost everywhere. You need a banking licence, or a partner bank or e-money licence, plus KYC/AML procedures, before real customers sign up. Without that, operating this site can be illegal, and payment providers like Stripe and Paystack will close the account.

- [ ] I have a licence or a regulated partner, **or** I'm launching as a demo/portfolio with no real money (then turn the deposit/withdraw modules off and label the site "Demo").

```
Prompt 0 — Demo mode (only if you have no licence yet)
Add a clearly visible "Demo — not a real bank, no real money" banner to every public and
customer page of this app, controlled by a new boolean setting general.demo_mode (default true)
editable in Admin → General settings. When demo_mode is on, disable the deposit, withdraw,
other_transfer and wire_transfer modules and hide all payment gateways. Add a test.
```

---

## Phase 1: Put the code in Git and on GitHub

- [ ] Create a free GitHub account and an **empty private** repository named `theprestigecrestbank`.

```
Prompt 1 — Git setup
Initialise git in this folder, check .gitignore excludes node_modules, server/data, server/uploads,
client/dist and .env, then make the first commit. Then connect it to my GitHub repository
https://github.com/<MY-USERNAME>/theprestigecrestbank and push. Ask me before pushing.
```

---

## Phase 2: Domain name

- [ ] Buy a domain, for example `theprestigecrestbank.com`, from Cloudflare Registrar, Namecheap or Porkbun.
- [ ] Keep the registrar login handy. You'll add DNS records in Phase 4.

---

## Phase 3: Pre-launch security pass

> **Done on 2026-12-01.** Fixed: admins could promote themselves to super admin; no admin 2FA; sessions survived password changes; "login as" could move money; no per-account lockout; staff could open any customer's documents; missing security headers (CSP, HSTS, framing); no admin audit log; no health check. Re-run Prompt 3a after any big change.

```
Prompt 3a — Security review
Do a security review of this whole codebase as if it is about to go live as a banking app.
Focus on: authentication and JWT handling, rate limiting on login/OTP/password-reset endpoints,
security headers (add helmet with a sensible CSP), file upload validation, admin "login as user",
SQL injection, and anything that lets one user see or move another user's money.
Fix what you find, run npm test, and give me a short list of what changed.
```

```
Prompt 3b — Production config check
Read server/src and .env.example. Confirm that in NODE_ENV=production: no demo accounts are
created, the dev outbox is disabled, JWT_SECRET is required, and CORS only allows CLIENT_URL.
Add a /api/health endpoint that returns {ok:true} for the hosting platform's health check.
```

---

## Phase 4: Hosting

> **Done on 2026-12-01: deployed to Fly.io** at https://theprestigecrestbank.fly.dev (app `theprestigecrestbank`, region `iad`, 1 GB encrypted volume `bank_data` with daily snapshots). Redeploy after changes with `fly deploy`. Keep it at ONE machine. To use your own domain: `fly certs add www.theprestigecrestbank.com`, add the DNS records it prints, then `fly secrets set CLIENT_URL=https://www.theprestigecrestbank.com APP_URL=https://www.theprestigecrestbank.com`.

This app stores everything in a SQLite file plus an uploads folder, so it needs a **server with a persistent disk**. Vercel, Netlify and other serverless hosts will lose your data. Pick **one** option.

### Option A: Railway (easiest, about $5–10/month)

- [ ] Sign up at railway.app and connect GitHub.

```
Prompt 4A — Deploy to Railway
Help me deploy this repo to Railway using the Dockerfile in the project root. Walk me through,
step by step and waiting for me at each step: creating the service from my GitHub repo, adding a
Volume mounted at /data, and setting these variables: NODE_ENV=production, JWT_SECRET (generate
one for me locally), CLIENT_URL and APP_URL = https://www.theprestigecrestbank.com,
DB_PATH=/data/bank.db, UPLOAD_DIR=/data/uploads, ADMIN_EMAIL, ADMIN_PASSWORD. Then tell me exactly
which DNS records to add at my registrar to connect www.theprestigecrestbank.com.
```

### Option B: Your own VPS (about $5–6/month, e.g. Hetzner or DigitalOcean)

```
Prompt 4B — Deploy to a VPS
I have an Ubuntu VPS at <IP ADDRESS>. Write a deploy/ folder with: a docker-compose.yml that runs
this app's Dockerfile with a named volume at /data and an env_file of .env, plus a Caddy container
that serves www.theprestigecrestbank.com with automatic HTTPS and redirects the bare domain to www.
Also write deploy/README.md with the exact commands to install Docker, copy the files, and start
everything, and the DNS A records to create.
```

- [ ] The site opens at `https://www.theprestigecrestbank.com` with the padlock (HTTPS).
- [ ] Logged in at `/admin/login` with ADMIN_EMAIL / ADMIN_PASSWORD, then **removed ADMIN_PASSWORD** from the host's variables and redeployed.

---

## Phase 5: Email and SMS (needed for sign-up codes and OTPs)

- [ ] Create an account with an email provider (Resend, Brevo, Postmark or Amazon SES) and verify your domain. They give you DNS records (SPF, DKIM, DMARC) to add.
- [ ] Optional: a Twilio account for SMS.

```
Prompt 5 — Email setup
I'm using <PROVIDER> for email. Tell me exactly which SMTP host, port, username and password to
enter in Admin → Notifications → Email settings in this app, and which DNS records (SPF, DKIM,
DMARC) to add for theprestigecrestbank.com so codes don't land in spam. Then help me send a test.
```

---

## Phase 6: Content and settings in the admin panel

- [ ] **General settings:** site name "The Prestige Crest Bank", currency, timezone, meta description.
- [ ] **Website content:** hero text, about, features, FAQ, real contact email/phone/address.
- [ ] **Pages:** real Privacy Policy and Terms, reviewed by a lawyer.
- [ ] **Branches, staff, plans (DPS/FDR/loans), withdraw methods, other banks:** create your real ones. Production starts empty.
- [ ] **Payment gateways:** enter live keys (Stripe/Paystack/Flutterwave) only once your licence allows it, and set each gateway's webhook URL to `https://www.theprestigecrestbank.com/api/ipn/<gateway>`.

```
Prompt 6 — Website copy
Write the homepage copy for The Prestige Crest Bank: tagline, hero title and subtitle, about
section, six feature cards and six FAQs, in the field structure of the "frontend" settings in
server/src/settings.js. Use a premium, trustworthy tone and make no claims about interest rates,
deposit insurance or licences that I haven't given you. Output it so I can paste it into
Admin → Website content.
```

```
Prompt 6b — Logo and favicon
Replace the generic bank logo in client/src/brand.jsx with a crest-style SVG mark for
"The Prestige Crest Bank" (shield shape, monogram "PC"), add a matching favicon.svg linked from
client/index.html, rebuild, and show me how it looks.
```

---

## Phase 7: Backups and monitoring

```
Prompt 7 — Backups
Add a nightly backup for this app's SQLite database at /data/bank.db and the /data/uploads folder
on my <Railway / VPS> setup: use SQLite's online backup (VACUUM INTO) so it's safe while running,
keep 14 days, and copy the backups off the server to <Backblaze B2 / Cloudflare R2 / S3>.
Also write the exact steps to restore from a backup, and test a restore.
```

- [ ] Set up a free uptime monitor (UptimeRobot or Better Stack) on `https://www.theprestigecrestbank.com/api/health`.

---

## Phase 8: Launch-day checklist

- [ ] Register a brand-new customer account end to end: email code, KYC, approve in admin.
- [ ] Make a small real deposit and withdrawal, plus a transfer between two test accounts with OTP.
- [ ] Turn on 2FA for every admin account (Admin → My profile → Authenticator app).
- [ ] Open Admin → Reports → Admin audit log and check your test actions appear there.
- [ ] Confirm `/admin/login` uses a strong password and that no `admin12345` or `demo` accounts exist.
- [ ] Download a backup and confirm it opens.

```
Prompt 8 — Final go-live check
Act as a launch reviewer. Using the live URL https://www.theprestigecrestbank.com, list everything
I should check before announcing the site, then go through this repo's GO_LIVE.md and tell me which
items still look unfinished based on the code and config.
```

---

## Updating the site later

```
Prompt — Ship a change
I want to change <WHAT>. Make the change, run npm test and npm run build, commit it with a clear
message, and push to GitHub so my host redeploys. Remind me to take a backup first if the change
touches the database schema.
```
