import nodemailer from 'nodemailer';
import { get, insert } from './db.js';
import { settings } from './settings.js';

/** Messages that were only logged (no SMTP/Twilio). Shown in the dev inbox; never used in production. */
export const devOutbox = [];
let devSeq = 0;
const strip = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
function remember(channel, to, subject, text) {
  if (process.env.NODE_ENV === 'production') return;
  devOutbox.unshift({ id: ++devSeq, at: new Date().toISOString(), channel, to, subject, text });
  devOutbox.length = Math.min(devOutbox.length, 30);
}
export const devInboxEnabled = () => process.env.NODE_ENV !== 'production'
  && (settings().mail.driver !== 'smtp' || settings().sms.driver !== 'twilio');
/**
 * Live sites without email: each signed-in customer sees only their OWN undelivered
 * messages on screen. Password-reset codes are never shown (anyone can request one).
 */
export const screenInboxEnabled = () => process.env.NODE_ENV === 'production'
  && (settings().mail.driver !== 'smtp' || !settings().mail.host);

const fill = (tpl, data) => String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (data[k] ?? ''));

let transport = null;
let transportKey = '';
function mailer() {
  const m = settings().mail;
  const key = JSON.stringify([m.host, m.port, m.secure, m.username, m.password]);
  if (!transport || key !== transportKey) {
    transport = nodemailer.createTransport({
      host: m.host, port: Number(m.port), secure: !!m.secure,
      auth: m.username ? { user: m.username, pass: m.password } : undefined,
    });
    transportKey = key;
  }
  return transport;
}

export async function sendEmail(to, subject, html, userId = null) {
  const m = settings().mail;
  let status = 'sent';
  try {
    if (m.driver === 'smtp' && m.host) {
      await mailer().sendMail({ from: `"${m.from_name}" <${m.from_email}>`, to, subject, html });
    } else {
      console.log(`\n[mail:log] to=${to}\n  subject: ${subject}\n  ${strip(html)}\n`);
      remember('email', to, subject, strip(html));
      status = 'logged';
    }
  } catch (e) {
    status = `failed: ${e.message}`;
    console.error('[mail] send failed', e.message);
  }
  insert('notification_logs', { user_id: userId, channel: 'email', sent_to: to, subject, message: html, status });
}

export async function sendSms(to, message, userId = null) {
  const s = settings().sms;
  let status = 'sent';
  try {
    if (s.driver === 'twilio' && s.twilio_sid) {
      const body = new URLSearchParams({ To: to, From: s.twilio_from, Body: message });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${s.twilio_sid}/Messages.json`, {
        method: 'POST', body,
        headers: { Authorization: 'Basic ' + Buffer.from(`${s.twilio_sid}:${s.twilio_token}`).toString('base64') },
      });
      if (!r.ok) throw new Error(`Twilio HTTP ${r.status}`);
    } else {
      console.log(`\n[sms:log] to=${to}: ${message}\n`);
      remember('sms', to, null, message);
      status = 'logged';
    }
  } catch (e) {
    status = `failed: ${e.message}`;
  }
  insert('notification_logs', { user_id: userId, channel: 'sms', sent_to: to, subject: null, message, status });
}

/**
 * Send a templated notification to a user (email + sms per template flags) and
 * record an in-app notification. Never throws; delivery happens asynchronously.
 * opts.via: 'email' | 'sms' to force a single channel (used for codes).
 */
export function notify(user, act, data = {}, opts = {}) {
  try {
    const tpl = get('SELECT * FROM notification_templates WHERE act = ?', act);
    if (!tpl || !user) return;
    const s = settings();
    const vars = {
      site_name: s.general.site_name, currency: s.general.currency,
      fullname: `${user.firstname ?? user.name ?? ''} ${user.lastname ?? ''}`.trim(),
      username: user.username ?? '', account_number: user.account_number ?? '', ...data,
    };
    const subject = fill(tpl.subject, vars);
    const message = fill(tpl.email_body, vars);
    const sms = fill(tpl.sms_body, vars);
    const isUser = !!user.account_number;
    if (isUser && !opts.silent && !opts.via) insert('user_notifications', { user_id: user.id, title: subject, body: sms });
    const uid = isUser ? user.id : null;
    setImmediate(() => {
      if ((opts.via ? opts.via === 'email' : tpl.email_status) && user.email) {
        sendEmail(user.email, subject, fill(s.mail.global_template, { ...vars, message }), uid);
      }
      if ((opts.via ? opts.via === 'sms' : tpl.sms_status && s.general.sms_verification) && user.mobile) {
        sendSms(user.mobile, sms, uid);
      }
    });
  } catch (e) {
    console.error('[notify]', act, e.message);
  }
}

export function adminAlert(title, url, userId = null) {
  insert('admin_notifications', { title, url, user_id: userId });
}
