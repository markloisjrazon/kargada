'use strict';

/**
 * Admin alerts for new orders, cancellations, customer messages and signups,
 * so they reach your phone even when the dashboard is closed. Two channels,
 * used together when both are set up:
 *
 * TELEGRAM (free, instant)
 *   TELEGRAM_BOT_TOKEN   token from @BotFather                         required
 *   Your phone is linked from the admin page (bell → Telegram → Connect);
 *   linked chats are saved in the data store. TELEGRAM_CHAT_ID can also list
 *   chat ids directly (comma-separated).
 *
 * SMS via PhilSMS (needs an approved sender ID)
 *   PHILSMS_API_TOKEN, ADMIN_SMS_TO, PHILSMS_SENDER_ID, PHILSMS_URL
 *
 *   ADMIN_ALERT_EVENTS (or ADMIN_SMS_EVENTS): order,cancel,message,signup
 *   default order,cancel,message
 *
 * Sending never blocks or fails a customer's request: errors are logged and
 * kept in a short in-memory log shown in the admin page.
 */

const crypto = require('crypto');
const store = require('./store');

// PhilSMS accounts on dashboard.philsms.com use this API host (app.philsms.com is a
// separate, older system that rejects dashboard tokens as "Unauthenticated").
const SMS_API = (process.env.PHILSMS_URL || 'https://dashboard.philsms.com/api/v3').trim().replace(/\/+$/, '');
const TG_API = (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/+$/, '');
const log = [];                       // last sends, newest first
const lastChat = new Map();           // order id -> time of last chat alert
const CHAT_GAP_MS = 15 * 60 * 1000;   // at most one chat alert per order per 15 min
let linkCode = null;                  // { code, at } while connecting Telegram
let botInfo = null;                   // cached getMe

const clean = (v) => String(v || '').trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '').trim();

const env = () => ({
  smsToken: clean(process.env.PHILSMS_API_TOKEN),
  sender: (process.env.PHILSMS_SENDER_ID || 'PhilSMS').trim().slice(0, 11),
  smsTo: String(process.env.ADMIN_SMS_TO || '').split(',').map(toIntl).filter(Boolean),
  tgToken: clean(process.env.TELEGRAM_BOT_TOKEN),
  events: new Set(String(process.env.ADMIN_ALERT_EVENTS || process.env.ADMIN_SMS_EVENTS || 'order,cancel,message,tracking')
    .split(',').map((s) => s.trim().toLowerCase()))
});

/** Telegram chats to alert: linked from the admin page + TELEGRAM_CHAT_ID. */
function tgChats() {
  const linked = store.getSetting('telegramChats') || [];
  const fromEnv = String(process.env.TELEGRAM_CHAT_ID || '').split(',').map((s) => s.trim()).filter(Boolean)
    .map((id) => ({ id, name: 'from TELEGRAM_CHAT_ID' }));
  const all = [...linked, ...fromEnv];
  return all.filter((c, i) => all.findIndex((x) => String(x.id) === String(c.id)) === i);
}

/** 09171234567 / +63 917 123 4567 / 9171234567 -> 639171234567 */
function toIntl(v) {
  const d = String(v || '').replace(/\D/g, '');
  const m = d.match(/^(?:63|0)?(9\d{9})$/);
  return m ? '63' + m[1] : '';
}

/** Keep SMS to the plain GSM alphabet: a single ₱ or emoji doubles the cost. */
function plain(text) {
  return String(text)
    .replace(/₱/g, 'PHP ')
    .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/→/g, '>')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E\n]/g, '')
    .replace(/[ \t]+/g, ' ').trim();
}
const html = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function record(entry) {
  log.unshift(entry);
  if (log.length > 30) log.pop();
  if (!entry.ok) console.warn('[alert]', entry.channel, entry.event, entry.error);
  return entry;
}

async function call(url, opts, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    return { r, data };
  } finally {
    clearTimeout(timer);
  }
}
const errText = (err, who) => (err.name === 'AbortError' ? who + ' did not answer in time' : String(err.message).slice(0, 200));

// ---------------------------------------------------------------- SMS --

async function sendSms(message, { event = 'test' } = {}) {
  const e = env();
  const text = plain(message).slice(0, 459);
  const entry = { channel: 'sms', at: new Date().toISOString(), event, to: e.smsTo.length, ok: false };
  if (!e.smsToken || !e.smsTo.length) { entry.error = 'SMS is not set up'; return record(entry); }
  try {
    const { r, data } = await call(SMS_API + '/sms/send', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + e.smsToken, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ recipient: e.smsTo.join(','), sender_id: e.sender, type: 'plain', message: text })
    });
    entry.ok = r.ok && data.status === 'success';
    if (!entry.ok) entry.error = String(data.message || 'PhilSMS error ' + r.status).slice(0, 200);
  } catch (err) { entry.error = errText(err, 'PhilSMS'); }
  return record(entry);
}

async function smsBalance() {
  const e = env();
  if (!e.smsToken) return null;
  try {
    const { data } = await call(SMS_API + '/balance', { headers: { Authorization: 'Bearer ' + e.smsToken, Accept: 'application/json' } });
    return data.status === 'success' ? data.data : { error: data.message || 'Could not read balance' };
  } catch (err) { return { error: errText(err, 'PhilSMS') }; }
}

// ----------------------------------------------------------- Telegram --

async function tg(method, body) {
  const token = env().tgToken;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set');
  const { data } = await call(`${TG_API}/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
  });
  if (!data.ok) throw new Error(data.description || 'Telegram error');
  return data.result;
}

async function bot() {
  if (botInfo && botInfo.token === env().tgToken) return botInfo;
  const me = await tg('getMe');
  botInfo = { token: env().tgToken, username: me.username, name: me.first_name };
  return botInfo;
}

async function sendTelegram(htmlText, { event = 'test', url } = {}) {
  const chats = tgChats();
  const entry = { channel: 'telegram', at: new Date().toISOString(), event, to: chats.length, ok: false };
  if (!env().tgToken || !chats.length) { entry.error = 'Telegram is not connected'; return record(entry); }
  const results = await Promise.all(chats.map((c) => tg('sendMessage', {
    chat_id: c.id, text: htmlText.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true,
    ...(url ? { reply_markup: { inline_keyboard: [[{ text: 'Open in KARGADA admin', url }]] } } : {})
  }).then(() => null, (err) => err)));
  const failed = results.filter(Boolean);
  entry.ok = failed.length < chats.length;
  if (failed.length) entry.error = errText(failed[0], 'Telegram');
  return record(entry);
}

/** Step 1 of connecting: a one-time link that opens the bot with a secret code. */
async function telegramLink() {
  const b = await bot();
  linkCode = { code: crypto.randomBytes(9).toString('base64url'), at: Date.now() };
  return { url: `https://t.me/${b.username}?start=${linkCode.code}`, bot: '@' + b.username };
}

/** Step 2: find the chat that pressed Start with our code and save it. */
async function telegramConfirm() {
  if (!linkCode || Date.now() - linkCode.at > 15 * 60 * 1000) throw new Error('The link expired. Click Connect again.');
  // Read every pending update (Telegram returns at most 100 per call).
  let all = [], offset;
  for (let page = 0; page < 10; page++) {
    const batch = await tg('getUpdates', { timeout: 0, limit: 100, allowed_updates: ['message'], ...(offset ? { offset } : {}) });
    all = all.concat(batch);
    if (batch.length < 100) break;
    offset = batch[batch.length - 1].update_id + 1;
  }
  const code = linkCode.code;
  const hit = all.slice().reverse().find((u) => u.message && typeof u.message.text === 'string' && u.message.text.includes(code));
  if (!hit) {
    const since = Math.floor(linkCode.at / 1000) - 60;
    const recent = all.filter((u) => u.message && u.message.date >= since).length;
    let why;
    if (!all.length) {
      why = 'Telegram has no messages waiting for this bot. If you already pressed START, another app or server that uses this same bot token is probably reading its messages first — disconnect it there, or create a separate bot just for KARGADA alerts.';
    } else if (!recent) {
      why = `Telegram returned ${all.length} older message(s) but nothing from the last few minutes. Open the link again and tap START (or send "/start ${code}" to the bot).`;
    } else {
      why = `The bot got ${recent} new message(s), but none contained the code. Send exactly "/start ${code}" to the bot.`;
    }
    console.log('[telegram] confirm: no match;', all.length, 'updates,', recent, 'recent');
    throw new Error('Not yet — ' + why);
  }
  const chat = hit.message.chat;
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.title || chat.username || String(chat.id);
  const chats = (store.getSetting('telegramChats') || []).filter((c) => String(c.id) !== String(chat.id));
  chats.push({ id: chat.id, name, username: chat.username || null, linkedAt: new Date().toISOString() });
  store.setSetting('telegramChats', chats);
  linkCode = null;
  // Mark the updates as read so old /start messages aren't re-scanned.
  await tg('getUpdates', { offset: hit.update_id + 1, timeout: 0 }).catch(() => {});
  await sendTelegram('✅ <b>KARGADA alerts connected.</b>\nYou will get a message here for new orders, cancellations and customer messages.', { event: 'connected' });
  return { name };
}

function telegramDisconnect(id) {
  store.setSetting('telegramChats', (store.getSetting('telegramChats') || []).filter((c) => String(c.id) !== String(id)));
}

// ------------------------------------------------------------- status --

async function status() {
  const e = env();
  let b = null;
  if (e.tgToken) { try { b = await bot(); } catch (err) { b = { error: err.message }; } }
  return {
    events: [...e.events],
    telegram: {
      hasToken: Boolean(e.tgToken),
      bot: b && b.username ? '@' + b.username : null,
      error: b && b.error ? b.error : null,
      chats: tgChats().map((c) => ({ id: String(c.id), name: c.name }))
    },
    sms: {
      configured: Boolean(e.smsToken && e.smsTo.length),
      hasToken: Boolean(e.smsToken),
      recipients: e.smsTo.map((n) => '0' + n.slice(2, 5) + ' ••• ' + n.slice(-4)),
      sender: e.sender
    },
    log: log.slice(0, 10)
  };
}

/** Send a test to every channel that is set up. */
async function test() {
  const out = [];
  const e = env();
  if (e.tgToken && tgChats().length) {
    out.push(await sendTelegram('🔔 <b>KARGADA test alert</b>\nTelegram notifications are working. You will get a message here for new orders, cancellations and customer messages.', { event: 'test', url: adminUrl() }));
  }
  if (e.smsToken && e.smsTo.length) {
    out.push(await sendSms('KARGADA test alert: SMS notifications are working. You will get a text for new orders, cancellations and customer messages.', { event: 'test' }));
  }
  return out;
}

// ------------------------------------------------------------ the alerts --

const site = () => (process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/\/+$/, '');
const adminUrl = () => site() + '/admin';
const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const place = (label) => String(label || '').split(',').slice(0, 2).join(',').trim();
const mobile = (p) => (p ? '0' + String(p).replace(/^0/, '') : '');

function fire(event, { sms, tgHtml }) {
  const e = env();
  if (!e.events.has(event)) return;
  if (e.tgToken && tgChats().length) sendTelegram(tgHtml, { event, url: adminUrl() }).catch(() => {});
  if (e.smsToken && e.smsTo.length) sendSms(sms, { event }).catch(() => {});
}

function newOrder(b) {
  const q = b.quote || {};
  const c = b.contact || {};
  const last = (b.destinations || [])[b.destinations.length - 1] || {};
  const extras = (q.services || []).filter((s) => s.id !== 'std_service').map((s) => s.name);
  const smsExtras = extras.filter((x) => x !== '1st Extra Helper');
  const when = b.schedulingMode === 'schedule' && b.pickupAt
    ? new Date(b.pickupAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'ASAP';
  const dist = q.interisland ? 'Interisland' : q.distanceKm ? Number(q.distanceKm).toFixed(1) + ' km' : '';
  const pay = { billed: 'Billed', cash: 'Cash to KARGADA', bank: 'Bank transfer' }[b.paymentMethod] || 'Bank transfer';
  fire('order', {
    sms: [
      `KARGADA NEW ORDER ${b.id}`,
      `${c.name} ${mobile(c.phone)}`,
      `${place(b.pickup && b.pickup.label)} > ${place(last.label)}${dist ? ', ' + dist : ''}`,
      `${q.vehicle ? q.vehicle.name : ''}, ${when}, ${peso(q.total)} ${pay}`,
      smsExtras.length ? '+ ' + smsExtras.join(', ') : '',
      b.notes ? 'Note: ' + String(b.notes).slice(0, 80) : '',
      site().replace(/^https?:\/\//, '') + '/admin'
    ].filter(Boolean).join('\n'),
    tgHtml: [
      `🚚 <b>New order ${html(b.id)}</b>`,
      `👤 ${html(c.name)} · ${html(mobile(c.phone))}${c.company ? ' · ' + html(c.company) : ''}`,
      `📍 ${html(place(b.pickup && b.pickup.label))}`,
      ...(b.destinations || []).map((d, i, a) => `🏁 ${a.length > 1 ? (i + 1) + '. ' : ''}${html(place(d.label))}`),
      `🛻 ${html(q.vehicle ? q.vehicle.name : '')}${dist ? ' · ' + html(dist) : ''} · ${html(when)}`,
      `💰 <b>${html(peso(q.total))}</b> · ${pay}`,
      extras.length ? `➕ ${html(extras.join(', '))}` : '',
      b.notes ? `📝 <i>${html(String(b.notes).slice(0, 300))}</i>` : ''
    ].filter(Boolean).join('\n')
  });
}

function cancelled(b) {
  if (b.cancelledBy === 'admin') return;
  const who = (b.contact || {}).name || '';
  fire('cancel', {
    sms: `KARGADA: ${b.id} was CANCELLED by the customer (${who})` + (b.cancelReason ? '. Reason: ' + String(b.cancelReason).slice(0, 100) : '.'),
    tgHtml: `❌ <b>Order ${html(b.id)} cancelled</b> by the customer (${html(who)})` + (b.cancelReason ? `\nReason: <i>${html(b.cancelReason)}</i>` : '')
  });
}

function chat(b, text) {
  const prev = lastChat.get(b.id) || 0;
  if (Date.now() - prev < CHAT_GAP_MS) return;
  lastChat.set(b.id, Date.now());
  const who = (b.contact || {}).name || 'customer';
  fire('message', {
    sms: `KARGADA: new message on ${b.id} from ${who}: "${String(text).slice(0, 100)}" ${site().replace(/^https?:\/\//, '')}/admin`,
    tgHtml: `💬 <b>Message on ${html(b.id)}</b> from ${html(who)}:\n<i>${html(String(text).slice(0, 500))}</i>`
  });
}

const TRACK_LABEL = { ON_THE_WAY: 'driver on the way to pick-up', PICKED_UP: 'cargo picked up', IN_TRANSIT: 'in transit',
  ON_FERRY: 'on the RoRo ferry', ARRIVED: 'truck arrived at drop-off' };
function tracking(b, e) {
  const what = TRACK_LABEL[e.type] || 'update';
  fire('tracking', {
    sms: `KARGADA: ${b.id} - ${what} (driver ${(b.driver && b.driver.name) || ''}).`,
    tgHtml: `📍 <b>${html(b.id)}</b> — ${html(what)}${b.driver ? ' · driver ' + html(b.driver.name) : ''}`
  });
}

function carrierAlert(b, msg) {
  if (!b) return;
  fire('order', {
    sms: `KARGADA: ${b.id} - ${String(msg).slice(0, 140)}`,
    tgHtml: `🚚 <b>${html(b.id)}</b> — ${html(msg)}`
  });
}

function signup(u) {
  fire('signup', {
    sms: `KARGADA: new customer signed up - ${u.name}${u.phone ? ' ' + mobile(u.phone) : ''}${u.email ? ' ' + u.email : ''}`,
    tgHtml: `👤 <b>New customer:</b> ${html(u.name)}${u.phone ? ' · ' + html(mobile(u.phone)) : ''}${u.email ? ' · ' + html(u.email) : ''}`
  });
}

module.exports = {
  status, test, smsBalance, sendSms, sendTelegram,
  telegramLink, telegramConfirm, telegramDisconnect,
  newOrder, cancelled, chat, signup, tracking, carrierAlert, plain, toIntl
};
