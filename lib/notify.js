'use strict';

/**
 * SMS alerts to the KARGADA admin through PhilSMS (https://dashboard.philsms.com),
 * so new orders reach your phone even when the dashboard is closed.
 *
 * Railway variables:
 *   PHILSMS_API_TOKEN   API token from the PhilSMS dashboard (Developers)   required
 *   ADMIN_SMS_TO        your mobile(s), comma-separated: 09171234567,0918…  required
 *   PHILSMS_SENDER_ID   approved sender name, e.g. KARGADA (≤ 11 chars)     default PhilSMS
 *   ADMIN_SMS_EVENTS    which alerts: order,cancel,message,signup           default order,cancel,message
 *
 * Sending never blocks or fails a customer's request: errors are logged and
 * kept in a short in-memory log shown in the admin page.
 */

// PhilSMS accounts on dashboard.philsms.com use this API host (app.philsms.com is a
// separate, older system that rejects dashboard tokens as "Unauthenticated").
const API = (process.env.PHILSMS_URL || 'https://dashboard.philsms.com/api/v3').trim().replace(/\/+$/, '');
const log = [];                       // last sends, newest first
const lastChatSms = new Map();        // order id -> time of last chat alert
const CHAT_GAP_MS = 15 * 60 * 1000;   // at most one chat alert per order per 15 min

const env = () => ({
  token: String(process.env.PHILSMS_API_TOKEN || '').trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '').trim(),
  sender: (process.env.PHILSMS_SENDER_ID || 'PhilSMS').slice(0, 11),
  to: String(process.env.ADMIN_SMS_TO || '').split(',').map(toIntl).filter(Boolean),
  events: new Set(String(process.env.ADMIN_SMS_EVENTS || 'order,cancel,message').split(',').map((s) => s.trim().toLowerCase()))
});

/** 09171234567 / +63 917 123 4567 / 9171234567 -> 639171234567 */
function toIntl(v) {
  const d = String(v || '').replace(/\D/g, '');
  const m = d.match(/^(?:63|0)?(9\d{9})$/);
  return m ? '63' + m[1] : '';
}

/** Keep to the plain GSM alphabet: a single ₱ or emoji doubles the SMS cost. */
function plain(text) {
  return String(text)
    .replace(/₱/g, 'PHP ')
    .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/→/g, '>')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')        // ñ -> n, é -> e
    .replace(/[^\x20-\x7E\n]/g, '')
    .replace(/[ \t]+/g, ' ').trim();
}

const status = () => {
  const e = env();
  return {
    configured: Boolean(e.token && e.to.length),
    hasToken: Boolean(e.token),
    recipients: e.to.map((n) => '0' + n.slice(2, 5) + ' ••• ' + n.slice(-4)),
    sender: e.sender,
    events: [...e.events],
    log: log.slice(0, 10)
  };
};

async function send(message, { event = 'test', to } = {}) {
  const e = env();
  const recipients = to ? [toIntl(to)].filter(Boolean) : e.to;
  const text = plain(message).slice(0, 459);                   // max 3 SMS parts
  const entry = { at: new Date().toISOString(), event, to: recipients.length, chars: text.length, ok: false };
  log.unshift(entry); if (log.length > 30) log.pop();
  if (!e.token || !recipients.length) { entry.error = 'SMS alerts are not set up'; return entry; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(API + '/sms/send', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: 'Bearer ' + e.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ recipient: recipients.join(','), sender_id: e.sender, type: 'plain', message: text })
    });
    const data = await r.json().catch(() => ({}));
    entry.ok = r.ok && data.status === 'success';
    if (!entry.ok) entry.error = String(data.message || 'PhilSMS error ' + r.status).slice(0, 200);
  } catch (err) {
    entry.error = err.name === 'AbortError' ? 'PhilSMS did not answer in time' : String(err.message).slice(0, 200);
  } finally {
    clearTimeout(timer);
  }
  if (!entry.ok) console.warn('[sms]', event, entry.error);
  return entry;
}

async function balance() {
  const e = env();
  if (!e.token) return null;
  try {
    const r = await fetch(API + '/balance', { headers: { Authorization: 'Bearer ' + e.token, Accept: 'application/json' } });
    const data = await r.json().catch(() => ({}));
    return data.status === 'success' ? data.data : { error: data.message || 'Could not read balance' };
  } catch (err) {
    return { error: err.message };
  }
}

// ------------------------------------------------------------ the alerts --

const peso = (n) => 'PHP ' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const place = (label) => String(label || '').split(',').slice(0, 2).join(',').trim();
const mobile = (p) => (p ? '0' + String(p).replace(/^0/, '') : '');
const site = () => (process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');

function fire(event, message, opts) {
  if (!env().events.has(event)) return;
  send(message, { event, ...opts }).catch(() => {});
}

function newOrder(b) {
  const q = b.quote || {};
  const c = b.contact || {};
  const last = (b.destinations || [])[b.destinations.length - 1] || {};
  const extras = (q.services || []).filter((s) => s.id !== 'std_service' && s.id !== 'extra_helper1').map((s) => s.name);
  const when = b.schedulingMode === 'schedule' && b.pickupAt
    ? new Date(b.pickupAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'ASAP';
  fire('order', [
    `KARGADA NEW ORDER ${b.id}`,
    `${c.name} ${mobile(c.phone)}`,
    `${place(b.pickup && b.pickup.label)} > ${place(last.label)}${q.interisland ? ' (Interisland)' : q.distanceKm ? ', ' + Number(q.distanceKm).toFixed(1) + 'km' : ''}`,
    `${q.vehicle ? q.vehicle.name : ''}, ${when}, ${peso(q.total)} ${b.paymentMethod === 'billed' ? 'Billed' : 'Cash'}`,
    extras.length ? '+ ' + extras.join(', ') : '',
    b.notes ? 'Note: ' + String(b.notes).slice(0, 80) : '',
    site() + '/admin'
  ].filter(Boolean).join('\n'));
}

function cancelled(b) {
  if (b.cancelledBy === 'admin') return;
  fire('cancel', `KARGADA: ${b.id} was CANCELLED by the customer (${(b.contact || {}).name || ''})` +
    (b.cancelReason ? '. Reason: ' + String(b.cancelReason).slice(0, 100) : '.'));
}

function chat(b, text) {
  const prev = lastChatSms.get(b.id) || 0;
  if (Date.now() - prev < CHAT_GAP_MS) return;
  lastChatSms.set(b.id, Date.now());
  fire('message', `KARGADA: new message on ${b.id} from ${(b.contact || {}).name || 'customer'}: "${String(text).slice(0, 100)}" ${site()}/admin`);
}

function signup(u) {
  fire('signup', `KARGADA: new customer signed up - ${u.name}${u.phone ? ' ' + mobile(u.phone) : ''}${u.email ? ' ' + u.email : ''}`);
}

module.exports = { send, balance, status, newOrder, cancelled, chat, signup, plain, toIntl };
