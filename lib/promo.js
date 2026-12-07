'use strict';
/* =====================================================================
   "Share & get 2% off" promo (starts December 08, 2026).

   1. A signed-in customer picks a social app; we give them a personal link
      kargadaph.com/s/<token> to share (Facebook, Messenger, X, Instagram,
      WhatsApp, Viber, WeChat, or the phone's share sheet).
   2. The share counts as successful only when SOMEONE ELSE opens that link
      in a real browser. Link-preview robots (they fetch a link the moment it
      is pasted, even if never posted) and the customer's own clicks are
      ignored. Websites can't see inside Facebook/Instagram etc., so a real
      visit is the only proof that the link was actually shared.
   3. On the first successful share we issue ONE random coupon per customer.
      It must be used within 12 hours, on a new booking (regular or
      interisland) or an active order on the Orders page; after that it
      expires. It takes 2% off the order total (VAT recomputed) and can be
      used once.

   Railway variables (optional): PROMO_START, PROMO_END (ISO dates),
   PROMO_PCT (default 2), PROMO_COUPON_HOURS (default 12), PUBLIC_URL.
   ===================================================================== */

const crypto = require('crypto');
const store = require('./store');

const cfg = () => ({
  start: Date.parse(process.env.PROMO_START || '2026-12-08T00:00:00+08:00'),
  end: process.env.PROMO_END ? Date.parse(process.env.PROMO_END) : Infinity,
  pct: Math.min(50, Math.max(0, Number(process.env.PROMO_PCT) || 2)),
  hours: Math.max(1, Number(process.env.PROMO_COUPON_HOURS) || 12),
  site: (process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/\/+$/, '')
});

const CHANNELS = ['facebook', 'messenger', 'x', 'instagram', 'whatsapp', 'viber', 'wechat', 'other'];

const r2 = (n) => Math.round(n * 100) / 100;
const ipHash = (ip) => crypto.createHash('sha256').update('kargada-promo|' + String(ip || '')).digest('hex').slice(0, 20);

/** Robots that open links to build previews (not people). */
const BOT_RE = /bot\b|crawler|spider|facebookexternalhit|facebot|facebookcatalog|meta-externalagent|twitterbot|whatsapp|viber|telegrambot|slackbot|discordbot|linkedinbot|skypeuripreview|embedly|pinterest|redditbot|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|ia_archiver|preview|headless|curl|wget|python-requests|node-fetch|axios|okhttp|go-http-client|java\//i;
const isBot = (ua) => !ua || BOT_RE.test(ua);

function active(now = Date.now()) {
  const c = cfg();
  return now >= c.start && now < c.end;
}

/** A coupon's current state, with expiry applied. */
function couponState(c, now = Date.now()) {
  if (!c) return null;
  const status = c.status === 'redeemed' ? 'redeemed' : now >= Date.parse(c.expiresAt) ? 'expired' : 'active';
  return { code: c.code, pct: c.pct, issuedAt: c.issuedAt, expiresAt: c.expiresAt, status,
    bookingId: c.bookingId || null, redeemedAt: c.redeemedAt || null, channel: c.channel };
}

const couponOf = (userId) => store.listCoupons((c) => c.userId === userId).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))[0] || null;

/** Unambiguous random code, e.g. KRG-7HQ2-M9XA. */
function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (;;) {
    const bytes = crypto.randomBytes(8);
    let s = '';
    for (let i = 0; i < 8; i++) s += A[bytes[i] % A.length];
    const code = `KRG-${s.slice(0, 4)}-${s.slice(4)}`;
    if (!store.getCoupon(code)) return code;
  }
}

/** Status for the signed-in customer (shown in the share panel). */
function status(user) {
  const c = cfg();
  const mine = store.listShares((x) => x.userId === user.id);
  return {
    active: active(), startsAt: new Date(c.start).toISOString(), endsAt: Number.isFinite(c.end) ? new Date(c.end).toISOString() : null,
    pct: c.pct, hours: c.hours,
    coupon: couponState(couponOf(user.id)),
    shares: mine.map((x) => ({ channel: x.channel, url: shareUrl(x.token), verified: Boolean(x.verifiedAt) }))
  };
}

const shareUrl = (token) => `${cfg().site}/s/${token}`;

/** Personal link for one channel (re-used if the customer shares there again). */
function createShare(user, channel, ip, ua) {
  if (!active()) throw new Error(Date.now() < cfg().start ? 'The promo starts on December 08, 2026.' : 'This promo has ended.');
  const ch = CHANNELS.includes(channel) ? channel : 'other';
  const existing = store.listShares((x) => x.userId === user.id && x.channel === ch)[0];
  const rec = existing || store.addShare({
    token: crypto.randomBytes(6).toString('base64url'), userId: user.id, channel: ch,
    createdAt: new Date().toISOString(), ownerIp: ipHash(ip), ownerUa: String(ua || '').slice(0, 200),
    visits: 0, botHits: 0, verifiedAt: null
  });
  if (existing) store.updateShare(rec.token, { ownerIps: [...new Set([...(rec.ownerIps || [rec.ownerIp]), ipHash(ip)])] });
  return { url: shareUrl(rec.token), channel: ch, verified: Boolean(rec.verifiedAt) };
}

/**
 * Someone opened a share link. Count it if it's a person who isn't the sharer;
 * the first such visit verifies the share and issues the coupon.
 * Returns the share record (or null) — the caller always shows the landing page.
 */
function recordVisit(token, { ip, ua, visitorUserId }) {
  const sh = store.getShare(token);
  if (!sh) return null;
  if (isBot(ua)) { store.updateShare(token, { botHits: (sh.botHits || 0) + 1 }); return sh; }
  const own = visitorUserId === sh.userId || (sh.ownerIps || [sh.ownerIp]).includes(ipHash(ip));
  if (own) return sh;
  store.updateShare(token, { visits: (sh.visits || 0) + 1, lastVisitAt: new Date().toISOString() });
  if (!sh.verifiedAt && active()) {
    store.updateShare(token, { verifiedAt: new Date().toISOString() });
    issueCoupon(sh.userId, sh.channel);
  }
  return sh;
}

/** One coupon per customer for this promo. */
function issueCoupon(userId, channel) {
  if (store.listCoupons((c) => c.userId === userId).length) return null;
  const c = cfg();
  const now = Date.now();
  return store.addCoupon({ code: newCode(), userId, channel, pct: c.pct, status: 'issued',
    issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + c.hours * 3600e3).toISOString() });
}

/** Check a code for this customer. Returns { ok, pct, coupon } or { ok:false, error }. */
function check(user, code) {
  const c = store.getCoupon(code);
  if (!c) return { ok: false, error: 'That coupon code is not valid.' };
  if (c.userId !== user.id) return { ok: false, error: 'This coupon belongs to another account.' };
  const st = couponState(c);
  if (st.status === 'redeemed') return { ok: false, error: `This coupon was already used on order ${c.bookingId}.` };
  if (st.status === 'expired') return { ok: false, error: 'This coupon has expired — coupons must be used within ' + cfg().hours + ' hours.' };
  return { ok: true, pct: c.pct, coupon: st };
}

/**
 * Take the coupon's % off a quote: adds a negative DISCOUNT line and
 * recomputes the total and VAT. Safe to call again after price edits
 * (the discount is always pct of the lines before the discount).
 */
function applyDiscount(q, pct, code, vatType) {
  const lines = (q.lines || []).filter((l) => l.code !== 'DISCOUNT');
  const gross = r2(lines.reduce((t, l) => t + l.amount, 0));
  const off = r2(gross * pct / 100);
  const discountLine = { code: 'DISCOUNT', label: `Promo coupon ${code} — ${pct}% off`, qty: 1, unit: -off, amount: -off };
  const total = r2(gross - off);
  const vatable = (vatType || 'vatable') === 'vatable';
  const vatableSales = vatable ? r2(total / 1.12) : total;
  return { ...q, lines: [...lines, discountLine], total,
    discount: { code, pct, amount: off, grossTotal: gross },
    breakdown: { ...q.breakdown, total, vatableSales, vat: vatable ? r2(total - vatableSales) : 0 } };
}

/** Mark a coupon used on an order. */
function redeem(code, bookingId) {
  return store.updateCoupon(code, { status: 'redeemed', bookingId, redeemedAt: new Date().toISOString() });
}

/** Landing page for /s/<token>: preview card for apps + instant redirect for people. */
function landingHtml() {
  const c = cfg();
  const title = 'KARGADA — book trucks and interisland RoRo delivery anywhere in the Philippines';
  const desc = 'Fixed prices, VAT inclusive, official BIR invoice. City trucking and interisland trucking by RoRo ferry, Luzon ⇄ Visayas ⇄ Mindanao.';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="KARGADA">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:url" content="${c.site}/"><meta property="og:image" content="${c.site}/img/interisland-roro.jpg">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${c.site}/img/interisland-roro.jpg">
<meta http-equiv="refresh" content="0; url=/">
</head><body><p>Opening <a href="/">KARGADA</a>…</p></body></html>`;
}

module.exports = { cfg, CHANNELS, active, status, createShare, recordVisit, check, applyDiscount, redeem, couponState, couponOf,
  landingHtml, isBot, issueCoupon };
