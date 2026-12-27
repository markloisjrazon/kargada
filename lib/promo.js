'use strict';
/* =====================================================================
   "Share & get 10% off" promo (starts December 08, 2026).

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
      expires. It takes 10% off the order total (VAT recomputed) and can be
      used once.

   Railway variables (optional): PROMO_START, PROMO_END (ISO dates),
   PROMO_PCT (default 2), PROMO_COUPON_HOURS (default 12), PUBLIC_URL.
   ===================================================================== */

const crypto = require('crypto');
const store = require('./store');

const cfg = () => ({
  start: Date.parse(process.env.PROMO_START || '2026-12-08T00:00:00+08:00'),
  end: process.env.PROMO_END ? Date.parse(process.env.PROMO_END) : Infinity,
  pct: Math.min(50, Math.max(0, Number(process.env.PROMO_PCT) || 10)),
  hours: Math.max(1, Number(process.env.PROMO_COUPON_HOURS) || 12),
  cap: Math.max(0, Number(process.env.PROMO_CAP) || 1000),          // max ₱ off a city/provincial booking
  capIi: Math.max(0, Number(process.env.PROMO_CAP_INTERISLAND) || 2000), // max ₱ off an interisland booking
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
  return { code: c.code, pct: c.pct || 0, fixed: c.fixed || 0, cap: c.cap || 0, capIi: c.capIi || 0, minSpend: c.minSpend || 0,
    scope: c.scope || 'all', source: c.source || 'share', voucherId: c.voucherId || null, title: c.title || null, noGuard: Boolean(c.noGuard),
    issuedAt: c.issuedAt, expiresAt: c.expiresAt, status,
    bookingId: c.bookingId || null, redeemedAt: c.redeemedAt || null, channel: c.channel };
}

const isShare = (c) => (c.source || 'share') === 'share';
const couponOf = (userId) => store.listCoupons((c) => c.userId === userId && isShare(c)).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))[0] || null;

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
    wallet: store.listCoupons((x) => x.userId === user.id).map((x) => couponState(x))
      .filter((x) => x.status === 'active').sort((a, b) => a.expiresAt.localeCompare(b.expiresAt)),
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
  if (store.listCoupons((c) => c.userId === userId && isShare(c)).length) return null;
  const c = cfg();
  const now = Date.now();
  return store.addCoupon({ code: newCode(), userId, channel, pct: c.pct, cap: c.cap, capIi: c.capIi, status: 'issued',
    issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + c.hours * 3600e3).toISOString() });
}

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const SCOPE_NAME = { interisland: 'interisland bookings', regular: 'city / provincial bookings' };

/**
 * Check a code for this customer. ctx (optional): { kind: 'regular'|'interisland', total }
 * where total is the order total before the discount (for the minimum spend).
 * Returns { ok, pct, coupon, spec } or { ok:false, error }.
 */
function check(user, code, ctx = {}) {
  const c = store.getCoupon(String(code || '').trim().toUpperCase());
  if (!c) return { ok: false, error: 'That coupon code is not valid.' };
  if (c.userId !== user.id) return { ok: false, error: 'This coupon belongs to another account.' };
  const st = couponState(c);
  if (st.status === 'redeemed') return { ok: false, error: `This coupon was already used on order ${c.bookingId}.` };
  if (st.status === 'expired') return { ok: false, error: 'This coupon has expired' + (st.source === 'share' ? ' — coupons must be used within ' + cfg().hours + ' hours.' : '.') };
  if (c.firstBooking && hasBooked(user, ctx.bookingId)) return { ok: false, error: 'This voucher is for your first booking only.' };
  if (c.returning && !hasCompleted(user)) return { ok: false, error: 'This Suki voucher unlocks after your first completed booking.' };
  if (ctx.kind && st.scope !== 'all' && st.scope !== ctx.kind) return { ok: false, error: `This voucher is for ${SCOPE_NAME[st.scope] || st.scope} only.` };
  if (Number.isFinite(ctx.total) && st.minSpend && ctx.total < st.minSpend) {
    return { ok: false, error: `This voucher needs a minimum spend of ${peso(st.minSpend)} (this order is ${peso(ctx.total)}).` };
  }
  return { ok: true, pct: st.pct, coupon: st, spec: specOf(st, ctx) };
}

/*
 * PROFIT GUARD — no voucher may push an order below cost. A discount can be
 * at most (price of the trip − carrier cost × (1 + VOUCHER_MIN_PROFIT_PCT)),
 * so KARGADA always keeps at least that profit over the carrier (default 5%).
 * Add-on services are passed through at cost, so they never count as margin.
 */
const minProfitPct = () => { const n = Number(process.env.VOUCHER_MIN_PROFIT_PCT); return Number.isFinite(n) && n >= 0 ? n : 5; };
const guardMax = (tripPrice, cost) => (cost > 0 ? Math.max(0, r2(tripPrice - cost * (1 + minProfitPct() / 100))) : 0);

/** What gets stored on the quote as `discount` (enough to re-apply after price edits). */
const specOf = (c, ctx = {}) => {
  const cap = ctx.kind === 'interisland' && c.capIi ? c.capIi : (c.cap || 0);
  const out = { code: c.code, pct: c.pct || 0, fixed: c.fixed || 0, cap, title: c.title || null };
  if (Number.isFinite(ctx.max) && !c.noGuard) out.max = ctx.max;   // owner-issued personal vouchers may skip the profit guard
  return out;
};

const discountLabel = (d) => d.fixed ? `Voucher ${d.code} — ${peso(d.fixed)} off`
  : `${d.title ? 'Voucher' : 'Promo coupon'} ${d.code} — ${d.pct}% off${d.cap ? ' (max ' + peso(d.cap) + ')' : ''}`;
const offFor = (gross, d) => r2(Math.min(gross, Number.isFinite(d.max) ? d.max : Infinity,
  d.fixed ? d.fixed : (d.cap ? Math.min(gross * d.pct / 100, d.cap) : gross * d.pct / 100)));

/** The pre-discount total that ends at `total` after discount d (for admin "set total"). */
function grossFor(total, d) {
  if (!d) return total;
  if (d.fixed) return r2(total + d.fixed);
  const g = r2(total / (1 - d.pct / 100));
  return d.cap && g * d.pct / 100 > d.cap ? r2(total + d.cap) : g;
}

/**
 * Take a coupon/voucher off a quote: adds a negative DISCOUNT line and
 * recomputes the total and VAT. Safe to call again after price edits
 * (the discount is always worked out from the lines before the discount).
 * spec: { code, pct, fixed, cap, title } — or the old (q, pct, code, vatType) form.
 */
function applyDiscount(q, spec, code, vatType) {
  if (typeof spec !== 'object') spec = { code, pct: Number(spec) || 0 };
  else vatType = code;
  const d = { code: spec.code, pct: spec.pct || 0, fixed: spec.fixed || 0, cap: spec.cap || 0, title: spec.title || null };
  if (Number.isFinite(spec.max)) d.max = spec.max;
  const lines = (q.lines || []).filter((l) => l.code !== 'DISCOUNT');
  const gross = r2(lines.reduce((t, l) => t + l.amount, 0));
  const off = offFor(gross, d);
  const full = offFor(gross, { ...d, max: undefined });
  const label = discountLabel(d) + (off < full ? ' · max for this trip' : '');
  const discountLine = { code: 'DISCOUNT', label, qty: 1, unit: -off, amount: -off };
  const total = r2(gross - off);
  const vatable = (vatType || 'vatable') === 'vatable';
  const vatableSales = vatable ? r2(total / 1.12) : total;
  return { ...q, lines: [...lines, discountLine], total,
    discount: { ...d, amount: off, grossTotal: gross },
    breakdown: { ...q.breakdown, total, vatableSales, vat: vatable ? r2(total - vatableSales) : 0 } };
}

/**
 * The customer's best usable coupon/voucher for an order of this kind and
 * pre-discount total: the one that takes the most off (ties: expires soonest).
 * Returns { coupon, spec, off } or null.
 */
function best(user, kind, total, max) {
  const now = Date.now();
  let pick = null;
  for (const c of store.listCoupons((x) => x.userId === user.id)) {
    const st = couponState(c, now);
    if (st.status !== 'active') continue;
    const r = check(user, st.code, { kind, total, max });
    if (!r.ok) continue;
    const off = offFor(total, r.spec);
    if (!(off > 0)) continue;
    if (!pick || off > pick.off || (off === pick.off && st.expiresAt < pick.coupon.expiresAt)) pick = { coupon: st, spec: r.spec, off };
  }
  return pick;
}

/** Re-apply the quote's own discount (after an admin price or VAT change). */
const reapply = (q, vatType) => (q.discount ? applyDiscount(q, q.discount, vatType) : q);

// ------------------------------------------------------------- vouchers --
/*
 * Claimable vouchers on the Vouchers page. Claiming one gives the customer a
 * personal code; its timer (VOUCHER_HOURS, default 12 h) starts at the claim,
 * but never runs past the voucher's "valid till" date. One claim per account.
 * Override the list with the Railway variable VOUCHERS_JSON (same fields).
 */
const DEFAULT_VOUCHERS = [
  // Every voucher is also limited by the profit guard (guardMax) — none can
  // take an order below carrier cost + VOUCHER_MIN_PROFIT_PCT.
  { id: 'first10', type: 'First Booking Voucher', title: '10% off', pct: 10, cap: 1000, capIi: 2000, minSpend: 0, scope: 'all',
    tag: 'FREE · New users', firstBooking: true, validFrom: '2026-12-08T00:00:00+08:00', validTill: '2026-12-25T23:59:59+08:00' },
  { id: 'suki5', type: 'Suki Voucher', title: '5% off', pct: 5, cap: 500, capIi: 1500, minSpend: 1500, scope: 'all',
    tag: 'Loyal customers', returning: true, validFrom: '2026-12-08T00:00:00+08:00', validTill: '2027-03-31T23:59:59+08:00' },
  { id: 'ii5', type: 'Interisland Voucher', title: '5% off', pct: 5, minSpend: 20000, cap: 1500, scope: 'interisland',
    validFrom: '2026-12-08T00:00:00+08:00', validTill: '2027-01-31T23:59:59+08:00' },
  { id: 'bigtruck300', type: 'Big Truck Voucher', title: '₱300 OFF', fixed: 300, minSpend: 8000, scope: 'regular', tag: 'Trucks & wing vans',
    validFrom: '2026-12-08T00:00:00+08:00', validTill: '2027-01-31T23:59:59+08:00' },
  { id: 'shop3', type: 'Shop Voucher', title: '3% off', pct: 3, minSpend: 1000, cap: 300, scope: 'all',
    validFrom: '2026-12-08T00:00:00+08:00', validTill: '2026-12-31T23:59:59+08:00' },
  { id: 'holiday100', type: 'Holiday Voucher', title: '₱100 OFF', fixed: 100, minSpend: 2000, scope: 'all', tag: 'Limited',
    validFrom: '2026-12-08T00:00:00+08:00', validTill: '2026-12-25T23:59:59+08:00' },
  { id: 'newyear200', type: 'New Year Voucher', title: '₱200 OFF', fixed: 200, minSpend: 3000, scope: 'all', tag: 'Coming soon',
    validFrom: '2026-12-26T00:00:00+08:00', validTill: '2027-01-10T23:59:59+08:00' }
];

function catalog() {
  let list = DEFAULT_VOUCHERS;
  if (process.env.VOUCHERS_JSON) {
    try { const j = JSON.parse(process.env.VOUCHERS_JSON); if (Array.isArray(j)) list = j; }
    catch (e) { console.error('[vouchers] VOUCHERS_JSON is not valid JSON — using the defaults'); }
  }
  return list.filter((v) => v && v.id && (v.pct > 0 || v.fixed > 0));
}
/** "First booking" vouchers: only for accounts with no orders yet (cancelled ones don't count). */
const hasBooked = (user, exceptId) => store.listBookings(1, (b) => b.userId === user.id && b.status !== 'CANCELLED' && b.id !== exceptId).length > 0;

const hasCompleted = (user) => store.listBookings(1, (b) => b.userId === user.id && b.status === 'COMPLETED').length > 0;

const voucherHours = () => Math.max(1, Number(process.env.VOUCHER_HOURS) || 12);

/** Every voucher with this customer's state: available / claimed / used / expired / soon / ended. */
function vouchers(user, now = Date.now()) {
  const mine = store.listCoupons((c) => c.userId === user.id && c.source === 'voucher');
  const list = catalog().map((v) => {
    const from = Date.parse(v.validFrom || 0) || 0, till = Date.parse(v.validTill || '') || Infinity;
    const c = mine.find((x) => x.voucherId === v.id);
    const cs = couponState(c, now);
    const state = cs ? (cs.status === 'active' ? 'claimed' : cs.status === 'redeemed' ? 'used' : 'expired')
      : now < from ? 'soon' : now >= till ? 'ended' : v.firstBooking && hasBooked(user) ? 'ineligible'
      : v.returning && !hasCompleted(user) ? 'locked' : 'available';
    return { id: v.id, type: v.type || 'Voucher', title: v.title || (v.fixed ? peso(v.fixed) + ' OFF' : v.pct + '% off'),
      pct: v.pct || 0, fixed: v.fixed || 0, cap: v.cap || 0, capIi: v.capIi || 0, minSpend: v.minSpend || 0, scope: v.scope || 'all', tag: v.tag || null,
      firstBooking: Boolean(v.firstBooking), returning: Boolean(v.returning),
      validFrom: from ? new Date(from).toISOString() : null, validTill: Number.isFinite(till) ? new Date(till).toISOString() : null,
      hours: voucherHours(), state, coupon: cs };
  });
  // Personal vouchers issued to this account by the owner.
  for (const c of store.listCoupons((x) => x.userId === user.id && x.source === 'personal')) {
    const cs = couponState(c, now);
    list.unshift({ id: 'p-' + c.code, type: c.title || 'Personal Voucher', title: c.fixed ? peso(c.fixed) + ' OFF' : c.pct + '% off',
      pct: c.pct || 0, fixed: c.fixed || 0, cap: c.cap || 0, capIi: c.capIi || 0, minSpend: c.minSpend || 0, scope: c.scope || 'all', tag: 'Just for you',
      firstBooking: false, returning: false, validFrom: c.issuedAt, validTill: c.expiresAt, hours: null,
      state: cs.status === 'active' ? 'claimed' : cs.status === 'redeemed' ? 'used' : 'expired', coupon: cs });
  }
  // The share-and-earn coupon as a voucher card too.
  const c = cfg();
  const sc = couponState(couponOf(user.id), now);
  list.push({ id: 'share', type: 'Share & Earn', title: c.pct + '% off', pct: c.pct, fixed: 0, cap: c.cap, capIi: c.capIi, minSpend: 0, scope: 'all', tag: 'Share to claim',
    validFrom: new Date(c.start).toISOString(), validTill: Number.isFinite(c.end) ? new Date(c.end).toISOString() : null, hours: c.hours,
    state: sc ? (sc.status === 'active' ? 'claimed' : sc.status === 'redeemed' ? 'used' : 'expired') : active(now) ? 'share' : now < c.start ? 'soon' : 'ended',
    coupon: sc });
  return { vouchers: list };
}

/** Claim a voucher: issues the customer's code and starts its timer. */
function claim(user, voucherId, now = Date.now()) {
  const v = catalog().find((x) => x.id === voucherId);
  if (!v) throw new Error('That voucher is not available.');
  const from = Date.parse(v.validFrom || 0) || 0, till = Date.parse(v.validTill || '') || Infinity;
  if (now < from) throw new Error('This voucher can be claimed from ' + new Date(from).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' }) + '.');
  if (now >= till) throw new Error('This voucher has ended.');
  const had = store.listCoupons((c) => c.userId === user.id && c.source === 'voucher' && c.voucherId === v.id)[0];
  if (had) throw new Error('You already claimed this voucher.');
  if (v.firstBooking && hasBooked(user)) throw new Error('This voucher is for your first booking only.');
  if (v.returning && !hasCompleted(user)) throw new Error('This Suki voucher unlocks after your first completed booking.');
  const expires = Math.min(now + voucherHours() * 3600e3, till);
  return couponState(store.addCoupon({ code: newCode(), userId: user.id, source: 'voucher', voucherId: v.id,
    title: v.type || 'Voucher', firstBooking: Boolean(v.firstBooking), returning: Boolean(v.returning), pct: v.pct || 0, fixed: v.fixed || 0, cap: v.cap || 0, capIi: v.capIi || 0, minSpend: v.minSpend || 0, scope: v.scope || 'all',
    status: 'issued', issuedAt: new Date(now).toISOString(), expiresAt: new Date(expires).toISOString() }), now);
}

/** Owner-issued voucher for one account (single use). noGuard lets it go below the profit guard. */
function issuePersonal({ userId, pct, fixed, cap, days, scope, title, noGuard, note, by }) {
  const now = Date.now();
  return couponState(store.addCoupon({ code: newCode(), userId, source: 'personal', title: title || 'Personal Voucher',
    pct: pct || 0, fixed: fixed || 0, cap: cap || 0, capIi: cap || 0, minSpend: 0, scope: scope || 'all', noGuard: Boolean(noGuard),
    note: note || '', issuedBy: by, status: 'issued', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + days * 86400e3).toISOString() }), now);
}

/** Mark a coupon used on an order. */
function redeem(code, bookingId) {
  return store.updateCoupon(code, { status: 'redeemed', bookingId, redeemedAt: new Date().toISOString() });
}

/** Landing page for /s/<token>: preview card for apps + instant redirect for people. */
function landingHtml() {
  const c = cfg();
  const title = 'KARGADA — book trucks and interisland RoRo delivery anywhere in the Philippines';
  const desc = 'Fixed all-in prices you see before you book. City trucking and interisland trucking by RoRo ferry, Luzon ⇄ Visayas ⇄ Mindanao.';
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

module.exports = { issuePersonal, guardMax, best, cfg, CHANNELS, active, status, createShare, recordVisit, check, applyDiscount, reapply, grossFor, redeem, couponState, couponOf,
  vouchers, claim, catalog,
  landingHtml, isBot, issueCoupon };
