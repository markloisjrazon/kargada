'use strict';
/*
 * Branded HTML email for customer notifications — a delivery-status email in
 * the style of the big shipping apps: status headline, a 5-step progress
 * tracker, the message, order details, recent tracking updates and a big
 * "Track my cargo" button.
 *
 * Email-safe: tables + inline styles only, no web fonts, no SVG, no scripts.
 * Uses only customer-safe values (the same ones the templates may use) —
 * never provider costs, margins or internal notes.
 */
const tracking = require('./tracking');

const C = { brand: '#1f51ff', brandDark: '#1238d6', soft: '#eef2ff', ink: '#1f2329', ink2: '#4b5563', muted: '#8a919c', line: '#e6e8ec', bg: '#f2f4f7', ok: '#18a058', warn: '#b26a00', danger: '#d93025' };
const FONT = '-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Where each event sits on the tracker (the order's real progress wins if it is further along).
const EVENT_STAGE = { order_created: 0, booking_confirmed: 0, dispatch_submitted: 0, booking_rebooked: 0, driver_assigned: 1, driver_changed: 1,
  cargo_picked_up: 2, in_transit: 3, partial_delivery: 3, delivery_delayed: 3, delivery_completed: 4 };
// Headline shown above the tracker.
const HEAD = {
  order_created: ['Booking received', 'We\'re finding the right truck for you.'],
  booking_confirmed: ['Booking confirmed', 'Your pick-up is scheduled.'],
  dispatch_submitted: ['Arranging your truck', 'We\'re matching you with a driver.'],
  driver_assigned: ['Driver assigned', 'Your driver is getting ready for pick-up.'],
  driver_changed: ['Driver updated', 'A new driver will handle your delivery.'],
  vehicle_changed: ['Vehicle updated', 'Your booking now uses a different vehicle.'],
  pickup_reminder: ['Pick-up coming up', 'Please have your cargo ready.'],
  cargo_picked_up: ['Cargo picked up', 'Your cargo is with the driver.'],
  in_transit: ['On the way', 'Your cargo is heading to the drop-off.'],
  partial_delivery: ['Drop-off delivered', 'The truck continues to the next stop.'],
  delivery_delayed: ['Running a little late', 'We\'re checking with the driver.'],
  delivery_completed: ['Delivered', 'Your cargo has arrived. Thank you!'],
  payment_verified: ['Payment received', 'Thank you — your payment is confirmed.'],
  booking_cancelled: ['Booking cancelled', 'This booking will not push through.'],
  booking_rebooked: ['Booking rebooked', 'Your booking is active again.']
};

function stageFor(event, b) {
  if (event === 'booking_cancelled' || (b && b.status === 'CANCELLED' && event !== 'booking_rebooked')) return -1;
  let s = EVENT_STAGE[event] == null ? 0 : EVENT_STAGE[event];
  try { if (b && b.status !== 'CANCELLED') s = Math.max(s, tracking.stageOf(b, tracking.timeline(b))); } catch (e) { /* sample orders */ }
  return s;
}

function tracker(stage) {
  const names = tracking.STAGES;   // Booked → Driver assigned → Picked up → In transit → Delivered
  const cells = names.map((name, i) => {
    const done = i < stage || (stage === names.length - 1 && i === stage), cur = i === stage && !done;
    const dot = done ? `background:${C.ok};color:#fff;border:2px solid ${C.ok}` : cur ? `background:${C.brand};color:#fff;border:2px solid ${C.brand}` : `background:#fff;color:${C.muted};border:2px solid ${C.line}`;
    const mark = done ? '&#10003;' : String(i + 1);
    const lineL = i === 0 ? 'transparent' : i <= stage ? (i < stage || stage === i ? C.ok : C.line) : C.line;
    const lineR = i === names.length - 1 ? 'transparent' : i < stage ? C.ok : C.line;
    return `<td width="20%" align="center" valign="top" style="padding:0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td width="50%" style="padding-top:13px"><div style="height:3px;line-height:3px;font-size:0;background:${lineL}">&nbsp;</div></td>
        <td width="28" style="padding:0"><div style="width:24px;height:24px;line-height:24px;border-radius:50%;text-align:center;font:700 12px ${FONT};${dot}">${mark}</div></td>
        <td width="50%" style="padding-top:13px"><div style="height:3px;line-height:3px;font-size:0;background:${lineR}">&nbsp;</div></td>
      </tr></table>
      <div style="font:${cur ? 700 : 500} 11px/1.3 ${FONT};color:${cur ? C.brand : done ? C.ink : C.muted};padding:6px 2px 0">${esc(name)}</div>
    </td>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>`;
}

const row = (label, value) => value ? `<tr>
  <td style="padding:7px 0;font:13px/1.4 ${FONT};color:${C.muted};width:38%;vertical-align:top">${esc(label)}</td>
  <td style="padding:7px 0;font:600 13px/1.4 ${FONT};color:${C.ink};vertical-align:top">${value}</td></tr>` : '';

function updates(b) {
  let ev = [];
  try { ev = tracking.timeline(b).slice(-4).reverse(); } catch (e) { ev = []; }
  if (!ev.length) return '';
  const fmt = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const items = ev.map((e, i) => `<tr>
    <td width="18" valign="top" style="padding:3px 0 0"><div style="width:10px;height:10px;border-radius:50%;background:${i === 0 ? C.brand : '#c8ccd3'}"></div></td>
    <td style="padding:0 0 12px">
      <div style="font:${i === 0 ? 700 : 500} 13px/1.4 ${FONT};color:${i === 0 ? C.ink : C.ink2}">${esc(e.label)}${e.place ? ' · ' + esc(e.place) : ''}</div>
      <div style="font:12px/1.4 ${FONT};color:${C.muted}">${esc(fmt(e.at))}</div>
    </td></tr>`).join('');
  return `<tr><td style="padding:4px 28px 8px">
    <div style="font:700 12px ${FONT};letter-spacing:.06em;text-transform:uppercase;color:${C.muted};padding:0 0 10px">Latest updates</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${items}</table>
  </td></tr>`;
}

/**
 * Build the HTML for a customer email.
 * @param {object} o { event, subject, body (rendered text), booking, vars (varsFor result), site, test }
 */
function build(o) {
  const b = o.booking || {};
  const v = o.vars || {};
  const site = String(o.site || 'https://kargadaph.com').replace(/\/+$/, '');
  const stage = stageFor(o.event, b);
  const [title, sub] = HEAD[o.event] || [o.subject || 'Order update', ''];
  const trackUrl = v.tracking_url || site + '/';

  // Message: the template text without the signature / bare link (the button and footer carry those).
  const lines = String(o.body || '').split('\n').filter((l) => l.trim() !== '— KARGADA' && l.trim() !== trackUrl);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const message = esc(lines.join('\n')).replace(/(https:\/\/[^\s<]+)/g, `<a href="$1" style="color:${C.brand}">$1</a>`).replace(/\n/g, '<br>');

  const status = stage < 0
    ? `<div style="background:#fdecea;border-radius:10px;padding:12px 14px;font:600 13px/1.4 ${FONT};color:${C.danger}">This booking was cancelled${v.cancel_reason ? ' — ' + esc(v.cancel_reason) : ''}.</div>`
    : tracker(stage);

  const drops = (b.destinations || []).map((d) => d.label).filter(Boolean);
  const dropHtml = drops.length > 1 ? drops.map((d, i) => `${i + 1}. ${esc(d)}`).join('<br>') : esc(v.delivery_address);
  const driver = v.driver_name ? `${esc(v.driver_name)}${v.plate_number ? ` <span style="font-weight:500;color:${C.ink2}">· ${esc(v.plate_number)}</span>` : ''}` : '';

  const details = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    ${row('Order', esc(v.order_ref))}
    ${row('Pick-up time', esc(v.pickup_time))}
    ${row('From', esc(v.pickup_address))}
    ${row(drops.length > 1 ? `To (${drops.length} stops)` : 'To', dropHtml)}
    ${row('Vehicle', esc(v.vehicle))}
    ${row('Driver', driver)}
    ${row('Total', esc(v.amount))}
    ${row('Payment', esc(v.payment_status))}
  </table>`;

  const testBar = o.test ? `<tr><td style="background:#fff7e0;padding:10px 28px;font:600 12px/1.4 ${FONT};color:${C.warn};text-align:center">Test email · only sent to you — no real booking was changed</td></tr>` : '';
  const pre = esc(`${title} · ${v.order_ref || ''} — ${sub}`);

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.subject || title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${pre}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${C.line}">
  <tr><td style="background:${C.brand};background-image:linear-gradient(135deg,${C.brand},${C.brandDark});padding:20px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle"><img src="${site}/brand/kargada-icon-192.png" width="34" height="34" alt="" style="display:inline-block;vertical-align:middle;border-radius:8px;border:0">
        <span style="display:inline-block;vertical-align:middle;padding-left:10px;font:800 20px ${FONT};letter-spacing:.08em;color:#ffffff">KARGADA</span></td>
      <td align="right" valign="middle" style="font:600 12px ${FONT};color:#dbe4ff">${esc(v.order_ref || '')}</td>
    </tr></table>
  </td></tr>
  ${testBar}
  <tr><td style="padding:28px 28px 6px">
    <div style="font:800 24px/1.25 ${FONT};color:${stage < 0 ? C.danger : stage === 4 ? C.ok : C.ink}">${esc(title)}</div>
    ${sub ? `<div style="font:15px/1.5 ${FONT};color:${C.ink2};padding-top:4px">${esc(sub)}</div>` : ''}
  </td></tr>
  <tr><td style="padding:18px 22px 6px">${status}</td></tr>
  <tr><td style="padding:18px 28px 4px;font:15px/1.6 ${FONT};color:${C.ink}">${message}</td></tr>
  <tr><td align="center" style="padding:20px 28px 24px">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:10px;background:${C.brand}">
      <a href="${esc(trackUrl)}" style="display:inline-block;padding:14px 34px;font:700 15px ${FONT};color:#ffffff;text-decoration:none;border-radius:10px">${stage === 4 ? 'View delivery details' : 'Track my cargo'} &rarr;</a>
    </td></tr></table>
    <div style="font:12px/1.4 ${FONT};color:${C.muted};padding-top:8px">${stage === 4 ? 'See the full trip history and proof of delivery.' : stage < 0 ? 'See the order details anytime.' : 'See the truck on the map and every update in real time.'}</div>
  </td></tr>
  <tr><td style="padding:0 28px"><div style="height:1px;background:${C.line};line-height:1px;font-size:0">&nbsp;</div></td></tr>
  <tr><td style="padding:18px 28px 10px">
    <div style="font:700 12px ${FONT};letter-spacing:.06em;text-transform:uppercase;color:${C.muted};padding:0 0 6px">Order details</div>
    ${details}
  </td></tr>
  ${updates(b)}
  <tr><td style="background:#f8f9fb;padding:20px 28px;border-top:1px solid ${C.line}">
    <div style="font:13px/1.5 ${FONT};color:${C.ink2}">Questions about this delivery? Message us anytime in the KARGADA app.</div>
    <div style="font:12px/1.5 ${FONT};color:${C.muted};padding-top:8px"><a href="${site}" style="color:${C.brand};text-decoration:none;font-weight:600">kargadaph.com</a> · Trucking &amp; freight booking across the Philippines</div>
    <div style="font:11px/1.5 ${FONT};color:${C.muted};padding-top:8px">You're getting this because you booked with KARGADA. You can turn off email updates from the bell in your account.</div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

module.exports = { build, stageFor };
