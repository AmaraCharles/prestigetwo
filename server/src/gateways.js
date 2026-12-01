// Automatic payment gateway drivers, written against each provider's public API.
//
// A driver exposes:
//   label, credentials: [{ key, label, secret?, options? }], defaults: seed values
//   init(deposit, user, ctx) -> one of
//        { redirect_url, provider_ref? }               browser goes to a hosted page
//        { form: { action, method, fields }, ... }     browser auto-submits a form
//        { crypto: { address, amount, currency, uri } } customer pays an address
//   verify(deposit, query, gateway) -> true only if the provider confirms the exact amount (optional)
//   ipn(req, gateway) -> { trx, paid, amount?, currency?, check?(deposit), reply? }   webhook (optional)
//
// ctx = { gateway, clientUrl, apiUrl }. Amounts in deposits are integer cents of the gateway currency.
import crypto from 'node:crypto';
import { fail } from './util.js';

// ------------------------------------------------------------------ helpers
const dec = (c) => (c / 100).toFixed(2);
const cents = (v) => Math.round(Number(v) * 100);
const cred = (g, k) => String(g.credentials?.[k] ?? '').trim();
const sandbox = (g) => cred(g, 'mode') === 'sandbox';
const requireCreds = (g, keys) => {
  const missing = keys.filter((k) => !cred(g, k));
  if (missing.length) fail(`${g.name} is not configured yet (missing ${missing.join(', ')})`, 503);
};
const returnUrl = (ctx, d) => `${ctx.clientUrl}/user/deposit/callback?trx=${d.trx}`;
/** Server-side return endpoint for providers that POST the customer back. */
const serverReturn = (ctx, d) => `${ctx.apiUrl}/api/gateway-return/${d.trx}`;
const cancelUrl = (ctx) => `${ctx.clientUrl}/user/deposit/history`;
const ipnUrl = (ctx, code) => `${ctx.apiUrl}/api/ipn/${code}`;
const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (alg, key, data) => crypto.createHmac(alg, key).update(data).digest('hex');
const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
const C = (key, label, opts = {}) => ({ key, label, ...opts });
const MODE = C('mode', 'Mode', { options: ['live', 'sandbox'] });

/** fetch wrapper: parses JSON (tolerating BOMs), throws a 502 with the provider's message on HTTP errors. */
async function http(url, { method = 'GET', headers = {}, json, form, body, allowError = false } = {}) {
  const h = { Accept: 'application/json', ...headers };
  let payload = body;
  if (json !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(json); }
  if (form !== undefined) { h['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  const r = await fetch(url, { method, headers: h, body: payload });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text.replace(/^﻿/, '')); } catch { data = text; }
  if (!r.ok && !allowError) {
    const msg = data?.message || data?.error?.message || data?.error_description || data?.detail
      || (typeof data?.error === 'string' && data.error) || data?.errors?.[0]?.message || `HTTP ${r.status}`;
    fail(`Payment provider error: ${msg}`, 502);
  }
  return allowError ? { ok: r.ok, status: r.status, data } : data;
}

const sortDeep = (v) => (Array.isArray(v) ? v.map(sortDeep)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])])) : v);

// Paytm checksum (AES-128-CBC over sha256(body|salt)+salt), per Paytm's published algorithm.
const PAYTM_IV = '@@@@&&&&####$$$$';
function paytmSign(str, key) {
  const salt = crypto.randomBytes(3).toString('base64');
  const hash = sha256(`${str}|${salt}`) + salt;
  const c = crypto.createCipheriv(key.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc', key, PAYTM_IV);
  return c.update(hash, 'binary', 'base64') + c.final('base64');
}

// ------------------------------------------------------------------ drivers
export const DRIVERS = {
  demo: {
    label: 'Demo sandbox — simulates a card payment. Disable before going live.',
    credentials: [],
    defaults: { name: 'Demo Card (sandbox)', currency: 'USD', rate: 1, percent_charge: 1.5, fixed_charge: 50, status: 1 },
    async init(d, _u, ctx) { return { redirect_url: `${ctx.clientUrl}/user/deposit/demo/${d.trx}` }; },
    async verify() { return true; },
  },

  // ---------------------------------------------------------------- cards / wallets
  stripe: {
    label: 'Stripe Checkout (hosted card page; covers cards, Apple Pay, Google Pay).',
    credentials: [C('secret_key', 'Secret key', { secret: true })],
    defaults: { name: 'Stripe', currency: 'USD', rate: 1, percent_charge: 2.9, fixed_charge: 30 },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['secret_key']);
      const s = await http('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` },
        form: {
          mode: 'payment', success_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx), customer_email: u.email, client_reference_id: d.trx,
          'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': d.method_currency.toLowerCase(),
          'line_items[0][price_data][unit_amount]': String(d.final_amount), 'line_items[0][price_data][product_data][name]': `Deposit ${d.trx}`,
        },
      });
      return { redirect_url: s.url, provider_ref: s.id };
    },
    async verify(d, _q, g) {
      const s = await http(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(d.provider_ref)}`, { headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` } });
      return s.payment_status === 'paid' && s.amount_total === d.final_amount && s.client_reference_id === d.trx;
    },
  },

  paypal: {
    label: 'PayPal Checkout (Orders v2 API).',
    credentials: [C('client_id', 'Client ID'), C('client_secret', 'Client secret', { secret: true }), MODE],
    defaults: { name: 'PayPal', currency: 'USD', rate: 1, percent_charge: 3.5, fixed_charge: 30 },
    base: (g) => (sandbox(g) ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com'),
    async token(g) {
      const r = await http(`${this.base(g)}/v1/oauth2/token`, {
        method: 'POST', form: { grant_type: 'client_credentials' },
        headers: { Authorization: `Basic ${Buffer.from(`${cred(g, 'client_id')}:${cred(g, 'client_secret')}`).toString('base64')}` },
      });
      return r.access_token;
    },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['client_id', 'client_secret']);
      const o = await http(`${this.base(g)}/v2/checkout/orders`, {
        method: 'POST', headers: { Authorization: `Bearer ${await this.token(g)}` },
        json: {
          intent: 'CAPTURE',
          purchase_units: [{ reference_id: d.trx, custom_id: d.trx, amount: { currency_code: d.method_currency, value: dec(d.final_amount) } }],
          application_context: { return_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx), user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING' },
        },
      });
      const link = o.links?.find((l) => l.rel === 'approve' || l.rel === 'payer-action');
      if (!link) fail('PayPal did not return an approval link', 502);
      return { redirect_url: link.href, provider_ref: o.id };
    },
    async verify(d, _q, g) {
      const auth = { Authorization: `Bearer ${await this.token(g)}` };
      // Capture the approved order; if it was already captured, read it instead.
      const cap = await http(`${this.base(g)}/v2/checkout/orders/${encodeURIComponent(d.provider_ref)}/capture`, { method: 'POST', headers: auth, json: {}, allowError: true });
      const order = cap.ok ? cap.data : await http(`${this.base(g)}/v2/checkout/orders/${encodeURIComponent(d.provider_ref)}`, { headers: auth });
      const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
      return order.status === 'COMPLETED' && capture?.status === 'COMPLETED'
        && capture.amount?.currency_code === d.method_currency && cents(capture.amount.value) === d.final_amount
        && (order.purchase_units[0].custom_id ?? order.purchase_units[0].reference_id) === d.trx;
    },
  },

  checkout: {
    label: 'Checkout.com Hosted Payments Page.',
    credentials: [C('secret_key', 'Secret key', { secret: true }), C('processing_channel_id', 'Processing channel ID (if your account requires it)'), C('billing_country', 'Default billing country (ISO-2, e.g. US)'), MODE],
    defaults: { name: 'Checkout.com', currency: 'USD', rate: 1, percent_charge: 2.9 },
    base: (g) => (sandbox(g) ? 'https://api.sandbox.checkout.com' : 'https://api.checkout.com'),
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['secret_key']);
      const body = {
        amount: d.final_amount, currency: d.method_currency, reference: d.trx,
        billing: { address: { country: (cred(g, 'billing_country') || 'US').toUpperCase() } },
        customer: { email: u.email, name: `${u.firstname} ${u.lastname}` },
        success_url: returnUrl(ctx, d), failure_url: cancelUrl(ctx), cancel_url: cancelUrl(ctx),
      };
      if (cred(g, 'processing_channel_id')) body.processing_channel_id = cred(g, 'processing_channel_id');
      const r = await http(`${this.base(g)}/hosted-payments`, { method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` }, json: body });
      return { redirect_url: r._links?.redirect?.href, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(`${this.base(g)}/hosted-payments/${encodeURIComponent(d.provider_ref)}`, { headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` } });
      return r.status === 'Payment Received' && r.reference === d.trx && r.amount === d.final_amount && r.currency === d.method_currency;
    },
  },

  authorize_net: {
    label: 'Authorize.Net Accept Hosted (card page hosted by Authorize.Net; charges in your account currency).',
    credentials: [C('login_id', 'API login ID'), C('transaction_key', 'Transaction key', { secret: true }), MODE],
    defaults: { name: 'Authorize.Net', currency: 'USD', rate: 1, percent_charge: 2.9, fixed_charge: 30 },
    api: (g) => (sandbox(g) ? 'https://apitest.authorize.net/xml/v1/request.api' : 'https://api.authorize.net/xml/v1/request.api'),
    auth: (g) => ({ name: cred(g, 'login_id'), transactionKey: cred(g, 'transaction_key') }),
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['login_id', 'transaction_key']);
      // Authorize.Net's JSON API is schema-ordered: keep the key order below.
      const r = await http(this.api(g), {
        method: 'POST',
        json: {
          getHostedPaymentPageRequest: {
            merchantAuthentication: this.auth(g),
            transactionRequest: { transactionType: 'authCaptureTransaction', amount: dec(d.final_amount), order: { invoiceNumber: d.trx, description: 'Account deposit' }, customer: { email: u.email } },
            hostedPaymentSettings: {
              setting: [
                { settingName: 'hostedPaymentReturnOptions', settingValue: JSON.stringify({ showReceipt: false, url: returnUrl(ctx, d), urlText: 'Continue', cancelUrl: cancelUrl(ctx), cancelUrlText: 'Cancel' }) },
                { settingName: 'hostedPaymentButtonOptions', settingValue: JSON.stringify({ text: 'Pay' }) },
              ],
            },
          },
        },
      });
      if (r.messages?.resultCode !== 'Ok' || !r.token) fail(`Authorize.Net: ${r.messages?.message?.[0]?.text || 'could not create payment page'}`, 502);
      return { form: { action: sandbox(g) ? 'https://test.authorize.net/payment/payment' : 'https://accept.authorize.net/payment/payment', method: 'POST', fields: { token: r.token } } };
    },
    async verify(d, _q, g) {
      const r = await http(this.api(g), {
        method: 'POST',
        json: { getUnsettledTransactionListRequest: { merchantAuthentication: this.auth(g), sorting: { orderBy: 'submitTimeUTC', orderDescending: 'true' }, paging: { limit: '1000', offset: '1' } } },
      });
      return (r.transactions || []).some((t) => t.invoiceNumber === d.trx
        && ['capturedPendingSettlement', 'settledSuccessfully'].includes(t.transactionStatus) && cents(t.settleAmount) === d.final_amount);
    },
  },

  nmi: {
    label: 'NMI card payments via Collect.js: card details are entered in NMI’s secure lightbox and tokenized, so your server only ever sees a one-time token.',
    credentials: [C('security_key', 'Private security key', { secret: true }), C('tokenization_key', 'Public tokenization key (Collect.js)'), C('gateway_url', 'Gateway URL (blank = https://secure.nmi.com; resellers may differ)')],
    defaults: { name: 'Card (NMI)', currency: 'USD', rate: 1, percent_charge: 2.9, fixed_charge: 30 },
    base: (g) => (cred(g, 'gateway_url') || 'https://secure.nmi.com').replace(/\/+$/, ''),
    async init(_d, _u, ctx) {
      requireCreds(ctx.gateway, ['security_key', 'tokenization_key']);
      return { card: true };
    },
    /** Public values the browser needs to open the Collect.js lightbox. */
    cardConfig(g) { return { script: `${this.base(g)}/token/Collect.js`, tokenization_key: cred(g, 'tokenization_key') }; },
    /** Charge a Collect.js payment token. Returns NMI's transaction id or throws if declined. */
    async charge(d, token, u, g) {
      const r = await http(`${this.base(g)}/api/transact.php`, {
        method: 'POST',
        form: { security_key: cred(g, 'security_key'), type: 'sale', amount: dec(d.final_amount), currency: d.method_currency, payment_token: token, orderid: d.trx, email: u.email },
      });
      const p = new URLSearchParams(typeof r === 'string' ? r : '');
      if (p.get('response') !== '1') fail(`Card payment declined: ${p.get('responsetext') || 'unknown error'}`, 422);
      return p.get('transactionid');
    },
  },

  twocheckout: {
    label: '2Checkout (Verifone) ConvertPlus hosted checkout via a signed buy-link. Payment is confirmed by querying the 2Checkout order API.',
    credentials: [C('merchant_code', 'Merchant code'), C('secret_key', 'Secret key (API)', { secret: true }), C('buy_link_secret', 'Buy-link secret word', { secret: true }), C('mode', 'Mode', { options: ['live', 'test'] })],
    defaults: { name: '2Checkout', currency: 'USD', rate: 1, percent_charge: 3.5, fixed_charge: 35 },
    // ConvertPlus signature: the signable params sorted by name, each value prefixed by its length, HMAC-SHA256 with the buy-link secret.
    SIGNED: ['return-url', 'return-type', 'expiration', 'order-ext-ref', 'item-ext-ref', 'lock', 'customer-ref', 'customer-email', 'currency', 'prod', 'price', 'qty', 'tangible', 'type', 'opt', 'coupon', 'description', 'recurrence', 'duration', 'renewal-price'],
    sign(params, secret) {
      const s = Object.keys(params).filter((k) => this.SIGNED.includes(k)).sort().map((k) => `${[...String(params[k])].length}${params[k]}`).join('');
      return hmac('sha256', secret, s);
    },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['merchant_code', 'secret_key', 'buy_link_secret']);
      const p = {
        'return-url': returnUrl(ctx, d), 'return-type': 'redirect', 'order-ext-ref': d.trx, 'customer-email': u.email,
        currency: d.method_currency, prod: `Deposit ${d.trx}`, price: dec(d.final_amount), qty: '1', type: 'PRODUCT', tangible: '0',
      };
      const qs = new URLSearchParams({ merchant: cred(g, 'merchant_code'), dynamic: '1', ...p, signature: this.sign(p, cred(g, 'buy_link_secret')), ...(cred(g, 'mode') === 'test' ? { test: '1' } : {}) });
      return { redirect_url: `https://secure.2checkout.com/checkout/buy?${qs}` };
    },
    /** Fetch an order from the 2Checkout REST API (v6) with HMAC-SHA256 merchant authentication. */
    async order(g, refNo) {
      const code = cred(g, 'merchant_code');
      const date = new Date().toISOString().slice(0, 19).replace('T', ' ');
      const hash = hmac('sha256', cred(g, 'secret_key'), `${Buffer.byteLength(code)}${code}${Buffer.byteLength(date)}${date}`);
      return http(`https://api.2checkout.com/rest/6.0/orders/${encodeURIComponent(refNo)}/`, {
        headers: { 'X-Avangate-Authentication': `code="${code}" date="${date}" hash="${hash}" algo="sha256"` },
      });
    },
    paid: (o, d) => o?.ExternalReference === d.trx && o.Status === 'COMPLETE'
      && String(o.Currency || '').toUpperCase() === d.method_currency && cents(o.GrossPrice) >= d.final_amount,
    async verify(d, query, g) {
      const refno = query?.refno || query?.REFNO;
      if (!refno) return false;
      return this.paid(await this.order(g, refno), d);
    },
    // The IPN is used only as a trigger: the order is re-fetched from the API before crediting.
    async ipn(req, g) {
      const b = req.body;
      const first = (k) => [].concat(b[`${k}[]`] ?? b[k] ?? '')[0];
      const order = b.REFNO ? await this.order(g, b.REFNO) : null;
      const date = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const len = (v) => `${Buffer.byteLength(String(v))}${v}`;
      const reply = `<EPAYMENT>${date}|${hmac('md5', cred(g, 'secret_key'), len(first('IPN_PID')) + len(first('IPN_PNAME')) + len(b.IPN_DATE || '') + len(date))}</EPAYMENT>`;
      return { trx: order?.ExternalReference, paid: !!order, check: (dep) => this.paid(order, dep), reply };
    },
  },

  razorpay: {
    label: 'Razorpay Payment Links (India).',
    credentials: [C('key_id', 'Key ID'), C('key_secret', 'Key secret', { secret: true })],
    defaults: { name: 'Razorpay', currency: 'INR', rate: 83, percent_charge: 2 },
    auth: (g) => ({ Authorization: `Basic ${Buffer.from(`${cred(g, 'key_id')}:${cred(g, 'key_secret')}`).toString('base64')}` }),
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['key_id', 'key_secret']);
      const r = await http('https://api.razorpay.com/v1/payment_links', {
        method: 'POST', headers: this.auth(g),
        json: { amount: d.final_amount, currency: d.method_currency, reference_id: d.trx, description: `Deposit ${d.trx}`, customer: { name: `${u.firstname} ${u.lastname}`, email: u.email }, callback_url: returnUrl(ctx, d), callback_method: 'get' },
      });
      return { redirect_url: r.short_url, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(d.provider_ref)}`, { headers: this.auth(g) });
      return r.status === 'paid' && r.reference_id === d.trx && r.amount_paid >= d.final_amount && r.currency === d.method_currency;
    },
  },

  instamojo: {
    label: 'Instamojo (India, INR only).',
    credentials: [C('client_id', 'Client ID'), C('client_secret', 'Client secret', { secret: true }), MODE],
    defaults: { name: 'Instamojo', currency: 'INR', rate: 83, percent_charge: 2 },
    base: (g) => (sandbox(g) ? 'https://test.instamojo.com' : 'https://api.instamojo.com'),
    async token(g) {
      const r = await http(`${this.base(g)}/oauth2/token/`, { method: 'POST', form: { grant_type: 'client_credentials', client_id: cred(g, 'client_id'), client_secret: cred(g, 'client_secret') } });
      return r.access_token;
    },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['client_id', 'client_secret']);
      if (d.method_currency !== 'INR') fail('Instamojo only accepts INR — set the gateway currency to INR', 503);
      const r = await http(`${this.base(g)}/v2/payment_requests/`, {
        method: 'POST', headers: { Authorization: `Bearer ${await this.token(g)}` },
        form: { purpose: `Deposit ${d.trx}`, amount: dec(d.final_amount), buyer_name: `${u.firstname} ${u.lastname}`, email: u.email, redirect_url: returnUrl(ctx, d), allow_repeated_payments: 'false' },
      });
      return { redirect_url: r.longurl, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(`${this.base(g)}/v2/payment_requests/${encodeURIComponent(d.provider_ref)}/`, { headers: { Authorization: `Bearer ${await this.token(g)}` } });
      return r.status === 'Completed' && cents(r.amount) === d.final_amount;
    },
  },

  paytm: {
    label: 'Paytm (India, INR only). Uses Paytm checksum signing.',
    credentials: [C('mid', 'Merchant ID (MID)'), C('merchant_key', 'Merchant key', { secret: true }), C('website', 'Website name (WEBSTAGING for test, DEFAULT for live)'), MODE],
    defaults: { name: 'Paytm', currency: 'INR', rate: 83, percent_charge: 2 },
    host: (g) => (sandbox(g) ? 'https://securegw-stage.paytm.in' : 'https://securegw.paytm.in'),
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['mid', 'merchant_key']);
      if (d.method_currency !== 'INR') fail('Paytm only accepts INR — set the gateway currency to INR', 503);
      const mid = cred(g, 'mid');
      const body = {
        requestType: 'Payment', mid, websiteName: cred(g, 'website') || (sandbox(g) ? 'WEBSTAGING' : 'DEFAULT'), orderId: d.trx,
        callbackUrl: serverReturn(ctx, d), txnAmount: { value: dec(d.final_amount), currency: 'INR' }, userInfo: { custId: `CUST${u.id}` },
      };
      const q = `mid=${encodeURIComponent(mid)}&orderId=${d.trx}`;
      const r = await http(`${this.host(g)}/theia/api/v1/initiateTransaction?${q}`, {
        method: 'POST', json: { body, head: { signature: paytmSign(JSON.stringify(body), cred(g, 'merchant_key')) } },
      });
      const token = r.body?.txnToken;
      if (r.body?.resultInfo?.resultStatus !== 'S' || !token) fail(`Paytm: ${r.body?.resultInfo?.resultMsg || 'could not start payment'}`, 502);
      return { form: { action: `${this.host(g)}/theia/api/v1/showPaymentPage?${q}`, method: 'POST', fields: { mid, orderId: d.trx, txnToken: token } } };
    },
    async verify(d, _q, g) {
      const body = { mid: cred(g, 'mid'), orderId: d.trx };
      const r = await http(`${this.host(g)}/v3/order/status`, { method: 'POST', json: { body, head: { signature: paytmSign(JSON.stringify(body), cred(g, 'merchant_key')) } } });
      return r.body?.resultInfo?.resultStatus === 'TXN_SUCCESS' && r.body.orderId === d.trx && cents(r.body.txnAmount) === d.final_amount;
    },
  },

  mollie: {
    label: 'Mollie (Europe). Use a test_ key for testing.',
    credentials: [C('api_key', 'API key', { secret: true })],
    defaults: { name: 'Mollie', currency: 'EUR', rate: 0.92, percent_charge: 1.8, fixed_charge: 25 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['api_key']);
      const r = await http('https://api.mollie.com/v2/payments', {
        method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'api_key')}` },
        json: { amount: { currency: d.method_currency, value: dec(d.final_amount) }, description: `Deposit ${d.trx}`, redirectUrl: returnUrl(ctx, d), metadata: { trx: d.trx } },
      });
      return { redirect_url: r._links?.checkout?.href, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.mollie.com/v2/payments/${encodeURIComponent(d.provider_ref)}`, { headers: { Authorization: `Bearer ${cred(g, 'api_key')}` } });
      return r.status === 'paid' && r.metadata?.trx === d.trx && r.amount?.currency === d.method_currency && cents(r.amount.value) === d.final_amount;
    },
  },

  mercadopago: {
    label: 'Mercado Pago Checkout Pro (Latin America).',
    credentials: [C('access_token', 'Access token', { secret: true }), MODE],
    defaults: { name: 'Mercado Pago', currency: 'BRL', rate: 5, percent_charge: 4.99 },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['access_token']);
      const r = await http('https://api.mercadopago.com/checkout/preferences', {
        method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'access_token')}` },
        json: {
          items: [{ title: `Deposit ${d.trx}`, quantity: 1, unit_price: Number(dec(d.final_amount)), currency_id: d.method_currency }],
          external_reference: d.trx, payer: { email: u.email },
          back_urls: { success: returnUrl(ctx, d), pending: returnUrl(ctx, d), failure: cancelUrl(ctx) }, auto_return: 'approved',
        },
      });
      return { redirect_url: sandbox(g) ? r.sandbox_init_point : r.init_point, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(d.trx)}`, { headers: { Authorization: `Bearer ${cred(g, 'access_token')}` } });
      return (r.results || []).some((p) => p.status === 'approved' && p.external_reference === d.trx && p.currency_id === d.method_currency && cents(p.transaction_amount) >= d.final_amount);
    },
  },

  paystack: {
    label: 'Paystack (Africa).',
    credentials: [C('secret_key', 'Secret key', { secret: true })],
    defaults: { name: 'Paystack', currency: 'NGN', rate: 1500, percent_charge: 1.5 },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['secret_key']);
      const r = await http('https://api.paystack.co/transaction/initialize', {
        method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` },
        json: { email: u.email, amount: d.final_amount, currency: d.method_currency, reference: d.trx, callback_url: returnUrl(ctx, d) },
      });
      return { redirect_url: r.data.authorization_url, provider_ref: d.trx };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.paystack.co/transaction/verify/${encodeURIComponent(d.trx)}`, { headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` } });
      return r.data?.status === 'success' && r.data.amount === d.final_amount && r.data.currency === d.method_currency;
    },
  },

  flutterwave: {
    label: 'Flutterwave (Africa).',
    credentials: [C('secret_key', 'Secret key', { secret: true })],
    defaults: { name: 'Flutterwave', currency: 'NGN', rate: 1500, percent_charge: 1.4 },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['secret_key']);
      const r = await http('https://api.flutterwave.com/v3/payments', {
        method: 'POST', headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` },
        json: { tx_ref: d.trx, amount: dec(d.final_amount), currency: d.method_currency, redirect_url: returnUrl(ctx, d), customer: { email: u.email, name: `${u.firstname} ${u.lastname}` } },
      });
      return { redirect_url: r.data.link, provider_ref: d.trx };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(d.trx)}`, { headers: { Authorization: `Bearer ${cred(g, 'secret_key')}` } });
      return r.data?.status === 'successful' && r.data.currency === d.method_currency && cents(r.data.amount) >= d.final_amount;
    },
  },

  // ---------------------------------------------------------------- e-wallets confirmed by IPN
  skrill: {
    label: 'Skrill Quick Checkout. Confirmed by Skrill’s status_url notification (MD5 signature with your secret word).',
    credentials: [C('pay_to_email', 'Merchant email'), C('merchant_id', 'Merchant ID'), C('secret_word', 'Secret word', { secret: true })],
    defaults: { name: 'Skrill', currency: 'USD', rate: 1, percent_charge: 2.5 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['pay_to_email', 'merchant_id', 'secret_word']);
      return {
        form: {
          action: 'https://pay.skrill.com', method: 'POST',
          fields: {
            pay_to_email: cred(g, 'pay_to_email'), transaction_id: d.trx, return_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx),
            status_url: ipnUrl(ctx, 'skrill'), language: 'EN', amount: dec(d.final_amount), currency: d.method_currency,
            detail1_description: 'Deposit', detail1_text: d.trx,
          },
        },
      };
    },
    async ipn(req, g) {
      const b = req.body;
      const sig = md5(`${b.merchant_id}${b.transaction_id}${md5(cred(g, 'secret_word')).toUpperCase()}${b.mb_amount}${b.mb_currency}${b.status}`).toUpperCase();
      if (!safeEq(sig, String(b.md5sig || '').toUpperCase())) fail('Bad signature', 400);
      if (String(b.merchant_id) !== cred(g, 'merchant_id') || String(b.pay_to_email).toLowerCase() !== cred(g, 'pay_to_email').toLowerCase()) fail('Wrong merchant', 400);
      return { trx: b.transaction_id, paid: String(b.status) === '2', amount: b.amount, currency: b.currency };
    },
  },

  perfectmoney: {
    label: 'Perfect Money (USD/EUR). Confirmed by STATUS_URL notification (V2_HASH with your alternate passphrase).',
    credentials: [C('account', 'Payee account (e.g. U1234567)'), C('alternate_passphrase', 'Alternate passphrase', { secret: true })],
    defaults: { name: 'Perfect Money', currency: 'USD', rate: 1, percent_charge: 0.5 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['account', 'alternate_passphrase']);
      return {
        form: {
          action: 'https://perfectmoney.com/api/step1.asp', method: 'POST',
          fields: {
            PAYEE_ACCOUNT: cred(g, 'account'), PAYEE_NAME: 'Account deposit', PAYMENT_AMOUNT: dec(d.final_amount), PAYMENT_UNITS: d.method_currency,
            PAYMENT_ID: d.trx, STATUS_URL: ipnUrl(ctx, 'perfectmoney'), PAYMENT_URL: returnUrl(ctx, d), PAYMENT_URL_METHOD: 'LINK',
            NOPAYMENT_URL: cancelUrl(ctx), NOPAYMENT_URL_METHOD: 'LINK', SUGGESTED_MEMO: `Deposit ${d.trx}`,
          },
        },
      };
    },
    async ipn(req, g) {
      const b = req.body;
      const hash = md5([b.PAYMENT_ID, b.PAYEE_ACCOUNT, b.PAYMENT_AMOUNT, b.PAYMENT_UNITS, b.PAYMENT_BATCH_NUM, b.PAYER_ACCOUNT,
        md5(cred(g, 'alternate_passphrase')).toUpperCase(), b.TIMESTAMPGMT].join(':')).toUpperCase();
      if (!safeEq(hash, String(b.V2_HASH || '').toUpperCase())) fail('Bad signature', 400);
      if (b.PAYEE_ACCOUNT !== cred(g, 'account')) fail('Wrong payee', 400);
      return { trx: b.PAYMENT_ID, paid: true, amount: b.PAYMENT_AMOUNT, currency: b.PAYMENT_UNITS };
    },
  },

  payeer: {
    label: 'Payeer merchant. Set the status URL below in your Payeer shop settings (success/fail URLs are configured there too).',
    credentials: [C('shop_id', 'Shop ID (m_shop)'), C('secret_key', 'Secret key', { secret: true })],
    defaults: { name: 'Payeer', currency: 'USD', rate: 1, percent_charge: 0.95 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['shop_id', 'secret_key']);
      const desc = Buffer.from(`Deposit ${d.trx}`).toString('base64');
      const amount = dec(d.final_amount);
      const sign = sha256([cred(g, 'shop_id'), d.trx, amount, d.method_currency, desc, cred(g, 'secret_key')].join(':')).toUpperCase();
      return { form: { action: 'https://payeer.com/merchant/', method: 'GET', fields: { m_shop: cred(g, 'shop_id'), m_orderid: d.trx, m_amount: amount, m_curr: d.method_currency, m_desc: desc, m_sign: sign, lang: 'en' } } };
    },
    async ipn(req, g) {
      const b = req.body;
      const parts = [b.m_operation_id, b.m_operation_ps, b.m_operation_date, b.m_operation_pay_date, b.m_shop, b.m_orderid, b.m_amount, b.m_curr, b.m_desc, b.m_status];
      if (b.m_params !== undefined) parts.push(b.m_params);
      parts.push(cred(g, 'secret_key'));
      if (!safeEq(sha256(parts.join(':')).toUpperCase(), b.m_sign) || String(b.m_shop) !== cred(g, 'shop_id')) {
        return { trx: b.m_orderid, paid: false, reply: `${b.m_orderid}|error` };
      }
      return { trx: b.m_orderid, paid: b.m_status === 'success', amount: b.m_amount, currency: b.m_curr, reply: `${b.m_orderid}|success` };
    },
  },

  // ---------------------------------------------------------------- crypto
  coinbase_commerce: {
    label: 'Coinbase Commerce (crypto checkout priced in your fiat currency).',
    credentials: [C('api_key', 'API key', { secret: true })],
    defaults: { name: 'Coinbase Commerce', currency: 'USD', rate: 1, percent_charge: 1 },
    headers: (g) => ({ 'X-CC-Api-Key': cred(g, 'api_key'), 'X-CC-Version': '2018-03-22' }),
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['api_key']);
      const r = await http('https://api.commerce.coinbase.com/charges', {
        method: 'POST', headers: this.headers(g),
        json: { name: 'Account deposit', description: `Deposit ${d.trx}`, pricing_type: 'fixed_price', local_price: { amount: dec(d.final_amount), currency: d.method_currency }, metadata: { trx: d.trx }, redirect_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx) },
      });
      return { redirect_url: r.data.hosted_url, provider_ref: r.data.code };
    },
    async verify(d, _q, g) {
      const r = await http(`https://api.commerce.coinbase.com/charges/${encodeURIComponent(d.provider_ref)}`, { headers: this.headers(g) });
      const c = r.data;
      return c?.metadata?.trx === d.trx && (c.timeline || []).some((t) => t.status === 'COMPLETED' || t.status === 'RESOLVED')
        && c.pricing?.local?.currency === d.method_currency && cents(c.pricing.local.amount) === d.final_amount;
    },
  },

  coingate: {
    label: 'CoinGate (crypto). Confirmed by checking the order status.',
    credentials: [C('api_token', 'API auth token', { secret: true }), MODE],
    defaults: { name: 'CoinGate', currency: 'USD', rate: 1, percent_charge: 1 },
    base: (g) => (sandbox(g) ? 'https://api-sandbox.coingate.com/v2' : 'https://api.coingate.com/v2'),
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['api_token']);
      const r = await http(`${this.base(g)}/orders`, {
        method: 'POST', headers: { Authorization: `Token ${cred(g, 'api_token')}` },
        json: { order_id: d.trx, price_amount: Number(dec(d.final_amount)), price_currency: d.method_currency, receive_currency: 'DO_NOT_CONVERT', title: `Deposit ${d.trx}`, success_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx), callback_url: ipnUrl(ctx, 'coingate') },
      });
      return { redirect_url: r.payment_url, provider_ref: String(r.id) };
    },
    async verify(d, _q, g) {
      const r = await http(`${this.base(g)}/orders/${encodeURIComponent(d.provider_ref)}`, { headers: { Authorization: `Token ${cred(g, 'api_token')}` } });
      return r.status === 'paid' && r.order_id === d.trx && r.price_currency === d.method_currency && cents(r.price_amount) === d.final_amount;
    },
    // CoinGate's callback is unsigned, so treat it only as a hint and re-check the order via the API.
    async ipn(req, g) {
      const id = req.body?.id;
      const order = id ? await http(`${this.base(g)}/orders/${encodeURIComponent(id)}`, { headers: { Authorization: `Token ${cred(g, 'api_token')}` } }) : {};
      return { trx: order.order_id, paid: order.status === 'paid', amount: order.price_amount, currency: order.price_currency };
    },
  },

  nowpayments: {
    label: 'NOWPayments hosted invoice (crypto). Confirmed by IPN signed with your IPN secret.',
    credentials: [C('api_key', 'API key', { secret: true }), C('ipn_secret', 'IPN secret', { secret: true }), MODE],
    defaults: { name: 'NOWPayments', currency: 'USD', rate: 1, percent_charge: 0.5 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['api_key', 'ipn_secret']);
      const r = await http(`${sandbox(g) ? 'https://api-sandbox.nowpayments.io' : 'https://api.nowpayments.io'}/v1/invoice`, {
        method: 'POST', headers: { 'x-api-key': cred(g, 'api_key') },
        json: { price_amount: Number(dec(d.final_amount)), price_currency: d.method_currency.toLowerCase(), order_id: d.trx, order_description: `Deposit ${d.trx}`, ipn_callback_url: ipnUrl(ctx, 'nowpayments'), success_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx) },
      });
      return { redirect_url: r.invoice_url, provider_ref: String(r.id) };
    },
    async ipn(req, g) {
      const sig = hmac('sha512', cred(g, 'ipn_secret'), JSON.stringify(sortDeep(req.body)));
      if (!safeEq(sig, req.headers['x-nowpayments-sig'])) fail('Bad signature', 400);
      const b = req.body;
      return { trx: b.order_id, paid: b.payment_status === 'finished', amount: b.price_amount, currency: String(b.price_currency || '').toUpperCase() };
    },
  },

  coinpayments: {
    label: 'CoinPayments (crypto). Confirmed by HMAC-signed IPN. Choose the coin customers pay with.',
    credentials: [C('public_key', 'API public key'), C('private_key', 'API private key', { secret: true }), C('merchant_id', 'Merchant ID'), C('ipn_secret', 'IPN secret', { secret: true }), C('coin', 'Coin to receive (e.g. BTC, LTC, USDT.TRC20)')],
    defaults: { name: 'CoinPayments', currency: 'USD', rate: 1, percent_charge: 0.5 },
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['public_key', 'private_key', 'merchant_id', 'ipn_secret']);
      const body = new URLSearchParams({
        version: '1', cmd: 'create_transaction', key: cred(g, 'public_key'), format: 'json', amount: dec(d.final_amount),
        currency1: d.method_currency, currency2: cred(g, 'coin') || 'BTC', buyer_email: u.email, invoice: d.trx, custom: d.trx,
        ipn_url: ipnUrl(ctx, 'coinpayments'), success_url: returnUrl(ctx, d), cancel_url: cancelUrl(ctx),
      }).toString();
      const r = await http('https://www.coinpayments.net/api.php', {
        method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', HMAC: hmac('sha512', cred(g, 'private_key'), body) },
      });
      if (r.error !== 'ok') fail(`CoinPayments: ${r.error}`, 502);
      return { redirect_url: r.result.checkout_url, provider_ref: r.result.txn_id };
    },
    async ipn(req, g) {
      const b = req.body;
      if (b.ipn_mode !== 'hmac' || !safeEq(hmac('sha512', cred(g, 'ipn_secret'), req.rawBody || ''), req.headers.hmac)) fail('Bad signature', 400);
      if (String(b.merchant) !== cred(g, 'merchant_id')) fail('Wrong merchant', 400);
      const status = parseInt(b.status, 10);
      return { trx: b.invoice || b.custom, paid: status >= 100 || status === 2, amount: b.amount1, currency: b.currency1, reply: 'IPN OK' };
    },
  },

  btcpay: {
    label: 'BTCPay Server (self-hosted crypto). Needs a Greenfield API key with invoice permissions.',
    credentials: [C('server_url', 'Server URL (https://…)'), C('store_id', 'Store ID'), C('api_key', 'API key', { secret: true })],
    defaults: { name: 'BTCPay', currency: 'USD', rate: 1, percent_charge: 0 },
    url: (g, p) => `${cred(g, 'server_url').replace(/\/+$/, '')}/api/v1/stores/${encodeURIComponent(cred(g, 'store_id'))}${p}`,
    async init(d, u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['server_url', 'store_id', 'api_key']);
      if (!/^https:\/\//.test(cred(g, 'server_url'))) fail('BTCPay server URL must start with https://', 503);
      const r = await http(this.url(g, '/invoices'), {
        method: 'POST', headers: { Authorization: `token ${cred(g, 'api_key')}` },
        json: { amount: dec(d.final_amount), currency: d.method_currency, metadata: { orderId: d.trx, buyerEmail: u.email }, checkout: { redirectURL: returnUrl(ctx, d), redirectAutomatically: true } },
      });
      return { redirect_url: r.checkoutLink, provider_ref: r.id };
    },
    async verify(d, _q, g) {
      const r = await http(this.url(g, `/invoices/${encodeURIComponent(d.provider_ref)}`), { headers: { Authorization: `token ${cred(g, 'api_key')}` } });
      return r.status === 'Settled' && r.metadata?.orderId === d.trx && r.currency === d.method_currency && cents(r.amount) === d.final_amount;
    },
  },

  blockchain: {
    label: 'Blockchain.com Receive Payments (Bitcoin to your own xpub wallet). Customers pay a unique BTC address.',
    credentials: [C('xpub', 'Wallet xPub'), C('api_key', 'Receive Payments API key', { secret: true }), C('callback_secret', 'Callback secret (any long random string)', { secret: true }), C('confirmations', 'Confirmations required (default 1)')],
    defaults: { name: 'Bitcoin (Blockchain.com)', currency: 'USD', rate: 1, percent_charge: 0 },
    async init(d, _u, ctx) {
      const g = ctx.gateway;
      requireCreds(g, ['xpub', 'api_key', 'callback_secret']);
      const btc = String(await http(`https://blockchain.info/tobtc?currency=${encodeURIComponent(d.method_currency)}&value=${dec(d.final_amount)}`)).trim();
      if (!(Number(btc) > 0)) fail('Could not get the BTC exchange rate', 502);
      const callback = `${ipnUrl(ctx, 'blockchain')}?invoice=${d.trx}&secret=${encodeURIComponent(cred(g, 'callback_secret'))}`;
      const r = await http(`https://api.blockchain.info/v2/receive?xpub=${encodeURIComponent(cred(g, 'xpub'))}&callback=${encodeURIComponent(callback)}&key=${encodeURIComponent(cred(g, 'api_key'))}`);
      if (!r.address) fail('Blockchain.com did not return an address', 502);
      return { crypto: { address: r.address, amount: btc, currency: 'BTC', uri: `bitcoin:${r.address}?amount=${btc}` }, provider_ref: r.address };
    },
    async ipn(req, g) {
      const q = req.query;
      if (!safeEq(q.secret, cred(g, 'callback_secret'))) fail('Bad secret', 400);
      const confirmed = parseInt(q.confirmations, 10) >= (parseInt(cred(g, 'confirmations'), 10) || 1);
      return {
        trx: q.invoice, paid: confirmed,
        // value is in satoshi; compare with the BTC amount quoted when the address was issued
        check: (dep) => {
          const quoted = (dep.detail || []).find((x) => x.name === 'crypto_amount')?.value;
          return dep.provider_ref === q.address && Number(q.value) >= Math.round(Number(quoted) * 1e8);
        },
        // Blockchain.com keeps retrying until it receives *ok*
        reply: confirmed ? '*ok*' : 'waiting',
      };
    },
  },
};

/** Driver metadata safe to send to the admin UI. */
export const driverInfo = () => Object.fromEntries(Object.entries(DRIVERS).map(([k, d]) => [k, {
  label: d.label, credentials: d.credentials, ipn: !!d.ipn, verify: !!d.verify,
}]));
