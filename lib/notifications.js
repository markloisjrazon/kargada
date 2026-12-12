'use strict';
/*
 * Notification Center — one engine for every message KARGADA sends.
 *
 *   emit(event, booking, opts)   called by the server AFTER a change is saved.
 *     • One entry per message per channel, each with a unique key
 *       (event + order + variant + audience + channel): the same event can
 *       never notify twice, and nothing is sent for unchanged records.
 *     • In-app messages are delivered at once (they are the entry itself).
 *     • Email / SMS go to a persistent queue and are sent by the worker, with
 *       retries and exponential backoff. They stay OFF until credentials are
 *       set in Railway AND an admin switches the channel on.
 *     • Dry-run mode: customer messages are rendered and logged but never
 *       shown or sent.
 *   scan()   every minute: scheduled pick-up reminders and admin reminders.
 *
 * Only events after the engine first started are ever created — history is
 * never replayed. Customer templates may use only customer-safe variables
 * (no provider costs, margins, internal notes or credentials).
 *
 * Existing Telegram / PhilSMS phone alerts to the admin (lib/notify.js) keep
 * working as before.
 */
const crypto = require('crypto');
const store = require('./store');
const tracking = require('./tracking');
const emailTpl = require('./email-html');

const SITE = () => (process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/\/+$/, '');
const now = () => new Date().toISOString();
const MAX_ATTEMPTS = 5;
const RETRY_BASE = () => Number(process.env.NOTIFY_RETRY_BASE_MS) || 60 * 1000;
const backoffMs = (attempt) => Math.min(60 * 60 * 1000, RETRY_BASE() * 2 ** Math.max(0, attempt - 1));   // 1, 2, 4, 8, 16 min… max 1 h

/* ------------------------------------------------------------- variables -- */
const VARS = {
  customer_name: 'Customer name', company_name: 'Company name', order_ref: 'Order reference',
  driver_name: 'Driver name', plate_number: 'Plate number', vehicle: 'Assigned vehicle (or booked vehicle)',
  previous_vehicle: 'Vehicle before a change', pickup_time: 'Pick-up date and time (Philippine time)',
  pickup_address: 'Pick-up address', delivery_address: 'Final delivery address', drop_number: 'Drop-off number (partial delivery)',
  drop_count: 'Number of drop-offs', tracking_url: 'Customer tracking link', amount: 'Order total (₱)',
  payment_status: 'Payment status', cancel_reason: 'Cancellation reason', new_order_ref: 'Replacement order reference',
  issue: 'Short description of the issue (admin alerts)'
};
const ADMIN_ONLY_VARS = new Set(['issue']);

const phTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAY = { paid: 'Paid', billed: 'Pay after trip', checking: 'Payment being verified', unpaid: 'Awaiting payment' };

/** Customer-safe values for an order. Never provider costs, margins or internal notes. */
function varsFor(b, extra = {}, ctx = {}) {
  const c = b.contact || {};
  const last = (b.destinations || [])[b.destinations.length - 1] || {};
  const d = b.driver && (b.status === 'CONFIRMED' || b.status === 'COMPLETED') ? b.driver : null;
  const pay = b.paidAt ? 'paid' : b.paymentMethod === 'billed' ? 'billed' : b.paymentNotice ? 'checking' : 'unpaid';
  return {
    customer_name: (c.name || '').split(' ')[0] || 'there',
    company_name: c.company || c.name || '',
    order_ref: b.id,
    driver_name: d ? d.name : '',
    plate_number: d ? d.plateNumber || '' : '',
    vehicle: (d && d.vehicleType) || (b.quote && b.quote.vehicle ? b.quote.vehicle.name : ''),
    previous_vehicle: extra.previous_vehicle || '',
    pickup_time: b.schedulingMode === 'schedule' || b.schedulingMode === 'fullday' ? phTime(b.pickupAt) : 'as soon as possible',
    pickup_address: b.pickup ? b.pickup.label : '',
    delivery_address: last.label || '',
    drop_number: extra.drop_number || '',
    drop_count: String((b.destinations || []).length),
    tracking_url: ctx.trackUrl || (b.trackToken ? SITE() + '/track/' + b.trackToken : SITE() + '/'),
    amount: peso(b.quote ? b.quote.total : 0),
    payment_status: PAY[pay],
    cancel_reason: b.cancelReason || extra.cancel_reason || '',
    new_order_ref: extra.new_order_ref || b.rebookedAs || '',
    issue: extra.issue || '',
    ...(extra.vars || {})
  };
}

/* -------------------------------------------------------------- templates -- */
/*
 * Template key: event.audience.channel  (audience: customer | admin;
 * channel: inapp | email | sms). Fields: subject (title for in-app), body, active.
 */
const T = (subject, body, active = true) => ({ subject, body, active });
const C = (title, body, email, sms, active = true) => ({
  inapp: T(title, body, active),
  email: T(email[0], email[1], active),
  sms: T('', sms, active)
});
const SIGN = '\n\n— KARGADA\n{{tracking_url}}';
const EVENTS = {
  order_created: { label: 'New order created', customer: C('Booking received', 'We got your booking {{order_ref}} for {{pickup_time}}. We\'ll let you know when your driver is assigned.',
    ['Booking {{order_ref}} received', 'Hi {{customer_name}},\n\nWe received your booking {{order_ref}}.\nPick-up: {{pickup_time}}\nFrom: {{pickup_address}}\nTo: {{delivery_address}}\nTotal: {{amount}}\n\nWe\'ll message you when your driver is assigned.' + SIGN],
    'KARGADA: Booking {{order_ref}} received for {{pickup_time}}. We\'ll text you when your driver is assigned.'),
    admin: T('New order {{order_ref}}', '{{company_name}} · {{vehicle}} · {{pickup_time}} · {{amount}}') },
  booking_confirmed: { label: 'Booking confirmed', customer: C('Booking confirmed', 'Your booking {{order_ref}} is confirmed for {{pickup_time}}.',
    ['Booking {{order_ref}} confirmed', 'Hi {{customer_name}},\n\nYour booking {{order_ref}} is confirmed for {{pickup_time}}.' + SIGN],
    'KARGADA: Booking {{order_ref}} confirmed for {{pickup_time}}.', false) },
  dispatch_submitted: { label: 'Dispatch submitted', customer: C('We\'re arranging your truck', 'Your truck for {{order_ref}} is being arranged. We\'ll tell you as soon as a driver is assigned.',
    ['We\'re arranging your truck for {{order_ref}}', 'Hi {{customer_name}},\n\nWe\'re arranging your {{vehicle}} for {{order_ref}} ({{pickup_time}}). We\'ll message you as soon as a driver is assigned.' + SIGN],
    'KARGADA: We\'re arranging your truck for {{order_ref}}. We\'ll text you once a driver is assigned.', false),
    admin: T('Dispatch submitted · {{order_ref}}', '{{company_name}} · {{vehicle}} · {{pickup_time}}') },
  driver_assigned: { label: 'Driver assigned', customer: C('Driver assigned', '{{driver_name}} will handle {{order_ref}} — {{vehicle}}, plate {{plate_number}}. Pick-up: {{pickup_time}}.',
    ['Your driver for {{order_ref}}', 'Hi {{customer_name}},\n\nYour driver is {{driver_name}}.\nVehicle: {{vehicle}}\nPlate: {{plate_number}}\nPick-up: {{pickup_time}}\n\nYou can chat with your driver in the KARGADA app.' + SIGN],
    'KARGADA: Driver for {{order_ref}}: {{driver_name}}, {{vehicle}} {{plate_number}}. Pick-up {{pickup_time}}.') },
  driver_changed: { label: 'Driver changed', customer: C('Your driver changed', 'The driver for {{order_ref}} is now {{driver_name}} — {{vehicle}}, plate {{plate_number}}.',
    ['New driver for {{order_ref}}', 'Hi {{customer_name}},\n\nThe driver for {{order_ref}} has changed.\nDriver: {{driver_name}}\nVehicle: {{vehicle}}\nPlate: {{plate_number}}' + SIGN],
    'KARGADA: New driver for {{order_ref}}: {{driver_name}}, {{vehicle}} {{plate_number}}.') },
  vehicle_changed: { label: 'Vehicle changed', customer: C('Vehicle updated', 'Your booking {{order_ref}} now uses a {{vehicle}} (was {{previous_vehicle}}). New total: {{amount}}.',
    ['Vehicle updated for {{order_ref}}', 'Hi {{customer_name}},\n\nYour booking {{order_ref}} now uses a {{vehicle}} (was {{previous_vehicle}}).\nNew total: {{amount}}\n\nReply in the app if you have questions.' + SIGN],
    'KARGADA: {{order_ref}} now uses a {{vehicle}}. New total {{amount}}.') },
  pickup_reminder: { label: 'Pick-up reminder', customer: C('Pick-up coming up', 'Reminder: pick-up for {{order_ref}} is at {{pickup_time}} from {{pickup_address}}.',
    ['Pick-up reminder · {{order_ref}}', 'Hi {{customer_name}},\n\nReminder: your pick-up for {{order_ref}} is at {{pickup_time}}.\nFrom: {{pickup_address}}\nPlease have the cargo ready.' + SIGN],
    'KARGADA reminder: pick-up for {{order_ref}} at {{pickup_time}}. Please have the cargo ready.') },
  cargo_picked_up: { label: 'Cargo picked up', customer: C('Cargo picked up', 'Your cargo for {{order_ref}} was marked as picked up. Follow it here: {{tracking_url}}',
    ['Cargo picked up · {{order_ref}}', 'Hi {{customer_name}},\n\nYour cargo for {{order_ref}} was marked as picked up and is on its way to {{delivery_address}}.' + SIGN],
    'KARGADA: Cargo for {{order_ref}} picked up. Track: {{tracking_url}}') },
  in_transit: { label: 'Delivery in transit', customer: C('On the way', 'Your cargo for {{order_ref}} is in transit to {{delivery_address}}.',
    ['{{order_ref}} is on the way', 'Hi {{customer_name}},\n\nYour cargo for {{order_ref}} is in transit to {{delivery_address}}.' + SIGN],
    'KARGADA: {{order_ref}} is in transit. Track: {{tracking_url}}') },
  delivery_delayed: { label: 'Delivery delayed', customer: C('Your delivery is taking longer', 'Your delivery {{order_ref}} is taking longer than expected. Our team is checking with the driver and will update you.',
    ['Update on {{order_ref}}', 'Hi {{customer_name}},\n\nYour delivery {{order_ref}} is taking longer than expected. Our team is checking with the driver and will update you shortly.' + SIGN],
    'KARGADA: {{order_ref}} is taking longer than expected. We\'re checking with the driver.', false),
    admin: T('Possible delay · {{order_ref}}', '{{issue}}') },
  partial_delivery: { label: 'Partial delivery', customer: C('Drop-off {{drop_number}} of {{drop_count}} delivered', 'Drop-off {{drop_number}} of {{drop_count}} for {{order_ref}} was marked as delivered.',
    ['Drop-off {{drop_number}} of {{drop_count}} delivered · {{order_ref}}', 'Hi {{customer_name}},\n\nDrop-off {{drop_number}} of {{drop_count}} for {{order_ref}} was marked as delivered. The truck continues to the next stop.' + SIGN],
    'KARGADA: {{order_ref}} drop-off {{drop_number}} of {{drop_count}} delivered.') },
  delivery_completed: { label: 'Delivery completed', customer: C('Delivered', 'Your delivery {{order_ref}} is complete. Thank you for booking with KARGADA!',
    ['Delivered · {{order_ref}}', 'Hi {{customer_name}},\n\nYour delivery {{order_ref}} to {{delivery_address}} is complete.\nThank you for booking with KARGADA!' + SIGN],
    'KARGADA: {{order_ref}} delivered. Thank you!') },
  payment_verified: { label: 'Payment verified', customer: C('Payment received', 'We received your payment of {{amount}} for {{order_ref}}. Thank you!',
    ['Payment received · {{order_ref}}', 'Hi {{customer_name}},\n\nWe received your payment of {{amount}} for {{order_ref}}. Thank you!' + SIGN],
    'KARGADA: Payment of {{amount}} for {{order_ref}} received. Thank you!') },
  payment_submitted: { label: 'Payment to verify', admin: T('Payment to verify · {{order_ref}}', '{{company_name}} says they paid {{amount}}. Check the bank, then Mark paid.') },
  booking_cancelled: { label: 'Booking cancelled', customer: C('Booking cancelled', 'Your booking {{order_ref}} was cancelled.{{cancel_reason_line}}',
    ['Booking {{order_ref}} cancelled', 'Hi {{customer_name}},\n\nYour booking {{order_ref}} was cancelled.{{cancel_reason_line}}\n\nIf this is a mistake, message us in the app.' + SIGN],
    'KARGADA: Booking {{order_ref}} was cancelled.'),
    admin: T('Cancelled by customer · {{order_ref}}', '{{company_name}}{{cancel_reason_line}}') },
  booking_rebooked: { label: 'Booking rebooked', customer: C('Booking rebooked', 'Your cancelled booking {{order_ref}} was rebooked as {{new_order_ref}} for {{pickup_time}}.',
    ['Rebooked as {{new_order_ref}}', 'Hi {{customer_name}},\n\nYour booking {{order_ref}} was rebooked as {{new_order_ref}}.\nPick-up: {{pickup_time}}\nTotal: {{amount}}' + SIGN],
    'KARGADA: {{order_ref}} rebooked as {{new_order_ref}} for {{pickup_time}}.') },
  dispatch_exception: { label: 'Dispatch exception', admin: T('Dispatch exception · {{order_ref}}', '{{issue}}') },
  reminder_upcoming: { label: 'Upcoming pick-up (admin)', admin: T('Pick-up soon · {{order_ref}}', '{{pickup_time}} · {{company_name}} · driver {{driver_name}}') },
  reminder_unassigned: { label: 'No driver yet (admin)', admin: T('No driver yet · {{order_ref}}', 'Pick-up {{pickup_time}} · {{company_name}} · {{vehicle}}') },
  reminder_payment: { label: 'Payment waiting (admin)', admin: T('Payment still to verify · {{order_ref}}', '{{company_name}} · {{amount}} — check the bank, then Mark paid.') },
  reminder_overdue: { label: 'Overdue pick-up (admin)', admin: T('Overdue pick-up · {{order_ref}}', '{{issue}}') },
  reminder_cancel: { label: 'Provider cancellation unresolved (admin)', admin: T('Provider cancellation pending · {{order_ref}}', '{{issue}}') }
};
// {{cancel_reason_line}} is a convenience: " Reason: …" only when there is a reason.
const DERIVED = { cancel_reason_line: (v) => (v.cancel_reason ? ' Reason: ' + v.cancel_reason : '') };

function defaultTemplate(key) {
  const [ev, aud, ch] = key.split('.');
  const e = EVENTS[ev]; if (!e || !e[aud]) return null;
  return aud === 'admin' ? (ch === 'inapp' ? e.admin : null) : e.customer[ch] || null;
}
const templateKeys = () => Object.entries(EVENTS).flatMap(([ev, e]) =>
  [...(e.customer ? ['inapp', 'email', 'sms'].map((ch) => `${ev}.customer.${ch}`) : []), ...(e.admin ? [`${ev}.admin.inapp`] : [])]);
function template(key) {
  const def = defaultTemplate(key); if (!def) return null;
  const saved = (store.getSetting('notifTemplates') || {})[key];
  return saved ? { ...def, ...saved, custom: true } : { ...def, custom: false };
}

const VAR_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;
/** Unknown or not-allowed variables in a template. */
function validate(key, subject, body) {
  const aud = key.split('.')[1];
  const bad = new Set();
  for (const m of `${subject || ''} ${body || ''}`.matchAll(VAR_RE)) {
    const v = m[1];
    if (!(v in VARS) && !(v in DERIVED)) bad.add(v);
    else if (aud === 'customer' && ADMIN_ONLY_VARS.has(v)) bad.add(v);
  }
  if (/\{\{(?![^}]*\}\})/.test(`${subject || ''}${body || ''}`)) bad.add('(unclosed {{)');
  return [...bad];
}
function render(text, vars) {
  return String(text || '').replace(VAR_RE, (_, k) => (k in DERIVED ? DERIVED[k](vars) : vars[k] == null ? '' : String(vars[k])))
    .replace(/[ \t]+\n/g, '\n').trim();
}

/* -------------------------------------------------------------- channels -- */
const settings = () => ({ dryRun: false, email: { enabled: false }, sms: { enabled: false }, ...(store.getSetting('notifSettings') || {}) });
const REMINDER_DEFAULTS = { pickupReminderHours: 2, adminUpcomingHours: 3, unassignedHours: 6, paymentWaitMinutes: 60, cancelUnresolvedHours: 2 };
function reminders() {
  const r = (store.getSetting('notifSettings') || {}).reminders || {};
  const out = {};
  for (const [k, v] of Object.entries(REMINDER_DEFAULTS)) out[k] = Number(r[k]) > 0 ? Number(r[k]) : v;
  return out;
}

const ADAPTERS = {
  email: {
    name: 'Email (Resend)',
    configured: () => !!(process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL_FROM),
    needs: 'RESEND_API_KEY and NOTIFY_EMAIL_FROM (e.g. "KARGADA <updates@kargadaph.com>", on a domain verified in Resend)',
    async send(n) {
      const url = (process.env.RESEND_API_URL || 'https://api.resend.com').replace(/\/+$/, '') + '/emails';
      const b = n.bookingId ? store.getBooking(n.bookingId) : null;
      const html = emailHtml(n, b || n.sampleBooking || {}, !!n.test);
      const r = await fetchJson(url, { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json',
        'Idempotency-Key': n.id }, body: JSON.stringify({ from: emailFrom(), to: [n.recipient.email], subject: n.subject, text: n.body, html }) });
      if (!r.ok) throw new Error((r.data && (r.data.message || r.data.error)) || 'HTTP ' + r.status);
      return { providerId: r.data && r.data.id };
    }
  },
  sms: {
    name: 'SMS (Semaphore)',
    configured: () => !!process.env.SEMAPHORE_API_KEY,
    needs: 'SEMAPHORE_API_KEY (and optionally SEMAPHORE_SENDER_NAME, an approved sender name)',
    async send(n) {
      const url = (process.env.SEMAPHORE_API_URL || 'https://api.semaphore.co').replace(/\/+$/, '') + '/api/v4/messages';
      const form = new URLSearchParams({ apikey: process.env.SEMAPHORE_API_KEY, number: '0' + n.recipient.phone, message: n.body });
      if (process.env.SEMAPHORE_SENDER_NAME) form.set('sendername', process.env.SEMAPHORE_SENDER_NAME);
      const r = await fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
      const first = Array.isArray(r.data) ? r.data[0] : null;
      if (!r.ok || !first || !first.message_id) throw new Error((r.data && (r.data.message || JSON.stringify(r.data).slice(0, 160))) || 'HTTP ' + r.status);
      return { providerId: String(first.message_id) };
    }
  },
  push: { name: 'Push (coming later)', configured: () => false, needs: 'not available yet', async send() { throw new Error('Push is not available yet.'); } }
};
/** Sender with a display name: a bare address in NOTIFY_EMAIL_FROM becomes "KARGADA <address>". */
function emailFrom() {
  const raw = String(process.env.NOTIFY_EMAIL_FROM || '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (/<[^<>@\s]+@[^<>\s]+>\s*$/.test(raw) && !/^</.test(raw)) return raw;
  const addr = (raw.match(/[^\s<>"']+@[^\s<>"']+/) || [raw])[0];
  return `${process.env.NOTIFY_EMAIL_NAME || 'KARGADA'} <${addr}>`;
}
/** A short transactional email (e.g. a verification code) — not tied to an order. */
async function sendSimpleEmail({ to, subject, text, idempotencyKey }) {
  if (!ADAPTERS.email.configured()) throw new Error('Email is not set up.');
  const url = (process.env.RESEND_API_URL || 'https://api.resend.com').replace(/\/+$/, '') + '/emails';
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1730">
    <div style="font-weight:800;letter-spacing:.12em;color:#1f51ff;margin-bottom:16px">KARGADA</div>${esc(text).replace(/\n/g, '<br>')}</div>`;
  const r = await fetchJson(url, { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, body: JSON.stringify({ from: emailFrom(), to: [to], subject, text, html }) });
  if (!r.ok) throw new Error((r.data && (r.data.message || r.data.error)) || 'HTTP ' + r.status);
  return true;
}
async function sendSimpleSms({ phone, text }) {
  if (!ADAPTERS.sms.configured()) throw new Error('SMS is not set up.');
  return ADAPTERS.sms.send({ recipient: { phone }, body: text });
}
/** Branded HTML for a customer email (falls back to simple HTML if anything is missing). */
function emailHtml(n, b, test) {
  try {
    return emailTpl.build({ event: n.event, subject: n.subject, body: n.body, booking: b, vars: varsFor(b, {}, { trackUrl: n.trackUrl }), site: SITE(), test });
  } catch (e) {
    return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2329">' +
      String(n.body).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>') + '</div>';
  }
}
async function fetchJson(url, opts, ms = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await res.text(); let data = null; try { data = JSON.parse(text); } catch (e) { data = { message: text.slice(0, 200) }; }
    return { ok: res.ok, status: res.status, data };
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'timed out' : e.message); }
  finally { clearTimeout(t); }
}
const channelOn = (ch) => ADAPTERS[ch] && ADAPTERS[ch].configured() && settings()[ch] && settings()[ch].enabled === true;

/* ------------------------------------------------------------------ emit -- */
let started = null;
function init() {
  started = store.getSetting('notifStartedAt');
  if (!started) { started = now(); store.setSetting('notifStartedAt', started); }
  return started;
}
const startedAt = () => started || init();

function audit(by, action, detail) {
  const a = store.getSetting('notifAudit') || [];
  a.push({ at: now(), by, action, detail });
  store.setSetting('notifAudit', a.slice(-500));
}

const id = () => 'N' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const logEntry = (status, info) => ({ at: now(), status, info: info || '' });

function makeRec(key, base, fields) {
  const t = now();
  return { id: id(), key, ...base, ...fields, attempts: 0, createdAt: t, updatedAt: t, log: [logEntry(fields.status, fields.status === 'scheduled' ? 'scheduled for ' + phTime(fields.sendAt) : '')] };
}

/**
 * Create the notifications for an event on an order. Call AFTER the change
 * is saved. opts: { variant, extra, by, sendAt, audience: 'customer'|'admin'|'both', trackUrl }
 */
function emit(event, b, opts = {}) {
  if (!b || !EVENTS[event]) return [];
  startedAt();
  const e = EVENTS[event];
  const st = settings();
  const created = [];
  const extra = opts.extra || {};
  // Customer messages carry the order's own tracking link.
  if (e.customer && (opts.audience || 'both') !== 'admin' && !b.trackToken && b.userId) { tracking.ensureTrackToken(b); b = store.getBooking(b.id) || b; }
  const v = varsFor(b, extra, { trackUrl: opts.trackUrl });
  const keyBase = `${event}:${b.id}:${opts.variant || ''}`;
  const base = { event, bookingId: b.id, customerName: (b.contact && (b.contact.company || b.contact.name)) || '', meta: { pickupAt: b.pickupAt, ...(opts.meta || {}) } };
  const scheduled = opts.sendAt && Date.parse(opts.sendAt) > Date.now();
  const want = opts.audience || 'both';

  if (e.customer && want !== 'admin') {
    const user = b.userId ? store.getUser(b.userId) : null;
    const prefs = (user && user.notifPrefs) || {};
    const c = b.contact || {};
    const targets = [
      ['inapp', !!user, { type: 'customer', userId: user && user.id }],
      ['email', channelOn('email') && prefs.email !== false && !!(c.email || (user && user.email)), { type: 'customer', userId: user && user.id, email: c.email || (user && user.email) }],
      ['sms', channelOn('sms') && prefs.sms !== false && /^9\d{9}$/.test(store.normPhone(c.phone || (user && user.phone) || '')), { type: 'customer', userId: user && user.id, phone: store.normPhone(c.phone || (user && user.phone) || '') }]
    ];
    for (const [ch, ok, recipient] of targets) {
      const tpl = template(`${event}.customer.${ch}`);
      if (!ok || !tpl || !tpl.active) continue;
      const status = scheduled ? 'scheduled' : st.dryRun ? 'dry_run' : ch === 'inapp' ? 'sent' : 'pending';
      const r = store.addNotification(makeRec(`${keyBase}:customer:${ch}`, base, {
        audience: 'customer', channel: ch, recipient, template: `${event}.customer.${ch}`,
        subject: render(tpl.subject, v), body: render(tpl.body, v), status, dryRun: !!st.dryRun && !scheduled,
        sendAt: scheduled ? opts.sendAt : null, nextAttemptAt: status === 'pending' ? now() : null, sentAt: status === 'sent' ? now() : null
      }));
      if (r.created) created.push(r.rec);
    }
  }
  if (e.admin && want !== 'customer' && e.admin.active !== false) {
    const tpl = template(`${event}.admin.inapp`);
    if (tpl && tpl.active) {
      const status = scheduled ? 'scheduled' : 'sent';
      const r = store.addNotification(makeRec(`${keyBase}:admin:inapp`, base, {
        audience: 'admin', channel: 'inapp', recipient: { type: 'admin' }, template: `${event}.admin.inapp`,
        subject: render(tpl.subject, v), body: render(tpl.body, v), status, sendAt: scheduled ? opts.sendAt : null, sentAt: status === 'sent' ? now() : null,
        go: opts.go || 'dispatch'
      }));
      if (r.created) created.push(r.rec);
    }
  }
  if (created.some((n) => n.status === 'pending')) setImmediate(() => processQueue().catch(() => {}));
  return created;
}

/** Cancel scheduled messages that no longer apply (e.g. pick-up time changed, order cancelled). */
function cancelScheduled(bookingId, test, why) {
  let n = 0;
  for (const r of store.listNotifications((x) => x.bookingId === bookingId && x.status === 'scheduled' && (!test || test(x)))) {
    r.status = 'cancelled'; r.log.push(logEntry('cancelled', why || '')); r.updatedAt = now(); n++;
  }
  if (n) store.saveAll();
  return n;
}

/* ---------------------------------------------------------------- worker -- */
let busy = false;
/** Send what's due: scheduled messages whose time has come, and pending email/SMS (with retries). */
async function processQueue() {
  if (busy) return;
  busy = true;
  try {
    const nowMs = Date.now();
    const st = settings();
    const due = store.listNotifications((n) => (n.status === 'scheduled' && Date.parse(n.sendAt) <= nowMs)
      || (n.status === 'pending' && (!n.nextAttemptAt || Date.parse(n.nextAttemptAt) <= nowMs)));
    for (const n of due.slice(0, 100)) {
      if (n.status === 'scheduled') {
        const b = store.getBooking(n.bookingId);
        const active = b && (b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED');
        if (!active || (n.meta && n.meta.pickupAt && b.pickupAt !== n.meta.pickupAt)) {
          n.status = 'cancelled'; n.log.push(logEntry('cancelled', !b ? 'order deleted' : !active ? 'order is ' + b.status.toLowerCase() : 'pick-up time changed')); n.updatedAt = now();
          continue;
        }
        // Fresh details at send time (driver may have been assigned since).
        const tpl = template(n.template) || {};
        const v = varsFor(b, {}, {});
        n.subject = render(tpl.subject, v); n.body = render(tpl.body, v);
        if (n.audience === 'customer' && tpl.active === false) { n.status = 'cancelled'; n.log.push(logEntry('cancelled', 'template switched off')); continue; }
        if (n.channel === 'inapp' || n.audience === 'admin') {
          n.status = n.audience === 'customer' && st.dryRun ? 'dry_run' : 'sent'; n.sentAt = now(); n.log.push(logEntry(n.status)); n.updatedAt = now();
          continue;
        }
        if (st.dryRun) { n.status = 'dry_run'; n.dryRun = true; n.log.push(logEntry('dry_run', 'dry-run mode — not sent')); continue; }
        if (!channelOn(n.channel)) { n.status = 'cancelled'; n.log.push(logEntry('cancelled', 'channel switched off')); n.updatedAt = now(); continue; }
        n.status = 'pending'; n.nextAttemptAt = now();
      }
      if (n.status !== 'pending' || n.channel === 'inapp') continue;
      const ad = ADAPTERS[n.channel];
      if (st.dryRun) { n.status = 'dry_run'; n.dryRun = true; n.log.push(logEntry('dry_run', 'dry-run mode — not sent')); n.updatedAt = now(); continue; }
      if (!ad || !channelOn(n.channel)) {
        n.attempts += 1; n.lastError = `${ad ? ad.name : n.channel} is switched off or not configured`;
        n.status = 'failed'; n.log.push(logEntry('failed', n.lastError)); n.updatedAt = now();
        continue;
      }
      n.attempts += 1;
      try {
        const r = await ad.send(n);
        n.status = 'sent'; n.sentAt = now(); n.providerId = r && r.providerId; n.lastError = '';
        n.log.push(logEntry('sent', `attempt ${n.attempts}${n.providerId ? ' · id ' + n.providerId : ''}`));
      } catch (err) {
        n.lastError = String(err.message || err).slice(0, 300);
        if (n.attempts >= MAX_ATTEMPTS) { n.status = 'failed'; n.log.push(logEntry('failed', `attempt ${n.attempts}: ${n.lastError} — giving up`)); }
        else { n.nextAttemptAt = new Date(Date.now() + backoffMs(n.attempts)).toISOString(); n.log.push(logEntry('retry', `attempt ${n.attempts}: ${n.lastError} — next try in ${Math.round(backoffMs(n.attempts) / 1000)} s`)); }
      }
      n.updatedAt = now();
    }
    if (due.length) store.saveAll();
  } finally { busy = false; }
}

function retry(idv, by) {
  const n = store.getNotification(idv);
  if (!n) return { status: 404, error: 'Notification not found.' };
  if (n.status !== 'failed') return { status: 409, error: 'Only failed notifications can be retried.' };
  if (n.channel !== 'inapp' && !channelOn(n.channel)) return { status: 409, error: `${ADAPTERS[n.channel].name} is switched off or not configured.` };
  n.status = 'pending'; n.nextAttemptAt = now(); n.attempts = 0;
  n.log.push(logEntry('pending', 'manual retry by ' + by)); n.updatedAt = now();
  store.saveAll();
  setImmediate(() => processQueue().catch(() => {}));
  return { rec: n };
}

/* ------------------------------------------------------------ scheduler -- */
/*
 * Runs every minute. Creates (once each, by key):
 *   • customer pick-up reminders, scheduled ahead of the pick-up
 *   • admin reminders for conditions that need action now
 * `dispatchInfo(b)` comes from the server: { status, exceptions[] }.
 */
function scan(dispatchInfo) {
  startedAt();
  const r = reminders();
  const nowMs = Date.now();
  const H = 3600000;
  for (const b of store.listBookings(100000, (x) => x.status === 'SEARCHING' || x.status === 'PENDING' || x.status === 'CONFIRMED' || x.status === 'CANCELLED')) {
    if (b.status === 'CANCELLED') {
      cancelScheduled(b.id, null, 'order cancelled');
      const di = dispatchInfo(b);
      const ex = di.exceptions.find((e) => e.code === 'cancel_pending');
      if (ex && b.cancelledAt && nowMs - Date.parse(b.cancelledAt) > r.cancelUnresolvedHours * H) {
        emit('reminder_cancel', b, { variant: b.cancelledAt, audience: 'admin', extra: { issue: ex.message + ' ' + ex.fix } });
      }
      continue;
    }
    const scheduledPickup = b.schedulingMode === 'schedule' || b.schedulingMode === 'fullday';
    const pickMs = Date.parse(b.pickupAt || b.createdAt);
    // Pick-up time changed: drop reminders for the old time.
    cancelScheduled(b.id, (x) => x.meta && x.meta.pickupAt && x.meta.pickupAt !== b.pickupAt, 'pick-up time changed');
    if (scheduledPickup && pickMs > nowMs) {
      const sendAt = new Date(pickMs - r.pickupReminderHours * H).toISOString();
      // Only create reminders for pick-ups booked before the reminder time.
      if (Date.parse(sendAt) > Date.parse(b.createdAt)) emit('pickup_reminder', b, { variant: b.pickupAt, audience: 'customer', sendAt: Date.parse(sendAt) > nowMs ? sendAt : null });
      if (b.status === 'CONFIRMED' && pickMs - nowMs <= r.adminUpcomingHours * H) emit('reminder_upcoming', b, { variant: b.pickupAt, audience: 'admin' });
    }
    if (b.status !== 'CONFIRMED' && pickMs - nowMs <= r.unassignedHours * H && pickMs > nowMs - H) emit('reminder_unassigned', b, { variant: b.pickupAt, audience: 'admin' });
    if (b.paymentNotice && !b.paidAt && b.paymentNotice.at && nowMs - Date.parse(b.paymentNotice.at) > r.paymentWaitMinutes * 60000) emit('reminder_payment', b, { variant: b.paymentNotice.at, audience: 'admin' });
    const di = dispatchInfo(b);
    const od = di.exceptions.find((e) => e.code === 'overdue');
    if (od) emit('reminder_overdue', b, { variant: b.pickupAt, audience: 'admin', extra: { issue: od.message + ' ' + od.fix } });
    const stale = di.exceptions.find((e) => e.code === 'stale');
    if (stale) emit('delivery_delayed', b, { variant: new Date(nowMs + 8 * H).toISOString().slice(0, 10), extra: { issue: stale.message + ' ' + stale.fix } });
    for (const e of di.exceptions.filter((x) => x.code === 'dup_ref' || x.code === 'flagged')) {
      emit('dispatch_exception', b, { variant: e.code + ':' + new Date(nowMs + 8 * H).toISOString().slice(0, 10), audience: 'admin', extra: { issue: e.message + ' ' + e.fix } });
    }
  }
  return processQueue();
}

let timer = null;
function start(makeInfo) {
  init();
  if (timer) return;
  const tick = () => scan(makeInfo()).catch((e) => console.warn('[notifications]', e.message));
  timer = setInterval(tick, Number(process.env.NOTIFY_TICK_MS) || 60000);
  timer.unref();
  setTimeout(tick, 5000).unref();
}

/* ------------------------------------------------------------ read views -- */
function forCustomer(userId, limit = 50) {
  const list = store.listNotifications((n) => n.audience === 'customer' && n.channel === 'inapp' && n.status === 'sent' && n.recipient && n.recipient.userId === userId)
    .slice(-limit).reverse()
    .map((n) => ({ id: n.id, event: n.event, bookingId: n.bookingId, title: n.subject, text: n.body, at: n.sentAt || n.createdAt, read: !!n.readAt }));
  return { unread: list.filter((n) => !n.read).length, notifications: list, since: startedAt() };
}
function markCustomerRead(userId, ids) {
  let n = 0;
  for (const r of store.listNotifications((x) => x.audience === 'customer' && x.channel === 'inapp' && x.recipient && x.recipient.userId === userId && !x.readAt && (ids === 'all' || ids.includes(x.id)))) { r.readAt = now(); n++; }
  if (n) store.saveAll();
  return n;
}
const adminInbox = () => store.listNotifications((n) => n.audience === 'admin' && n.channel === 'inapp' && n.status === 'sent');

module.exports = { sendSimpleEmail, sendSimpleSms, emailFrom, emailHtml, EVENTS, VARS, ADMIN_ONLY_VARS, DERIVED, MAX_ATTEMPTS, backoffMs, ADAPTERS, REMINDER_DEFAULTS, varsFor, template, templateKeys, validate, render,
  settings, reminders, channelOn, init, startedAt, emit, cancelScheduled, processQueue, retry, scan, start, forCustomer, markCustomerRead, adminInbox, audit };
