'use strict';
/* =====================================================================
   Private driver invitations.

   Security model
   - Token: 32 random bytes (256 bits), base64url. Only its SHA-256 hash is
     stored. The full link is shown to the admin once (on create / resend).
   - The link carries the token after "#", which browsers never send to the
     server, so it never reaches request logs, proxies or Referer headers.
     The page posts it once, then removes it from the address bar; the
     server keeps it in a short-lived HttpOnly, SameSite=Strict cookie that
     only the invitation API can read.
   - Each invitation is bound to one recipient (email or PH mobile). To
     redeem, the applicant must be logged in with an account that has that
     email/mobile AND enter a 6-digit code sent to it. A forwarded or leaked
     link can't be redeemed by someone else.
   - Single-use, 48 hours by default. Redemption is a synchronous
     check-and-set (Node runs it without interruption), so two requests can
     never both redeem the same token.
   - Every action is written to an audit log. Raw tokens and codes are never
     logged or stored.
   ===================================================================== */
const crypto = require('crypto');
const store = require('./store');

const KEY = 'driverInvites';
const AUDIT_KEY = 'driverInviteAudit';
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_TRIES = 5;
const CODE_COOLDOWN_MS = 60 * 1000;
const CODE_MAX_SENDS = 5;

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const now = () => new Date().toISOString();
const list = () => (store.getSetting(KEY) || []).slice();
const save = (arr) => store.setSetting(KEY, arr.slice(-2000));
const phMobile = (v) => { const d = String(v || '').replace(/\D/g, ''); const m = d.match(/^(?:63|0)?(9\d{9})$/); return m ? m[1] : ''; };
const normEmail = (v) => String(v || '').trim().toLowerCase();
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 200;

function audit(inviteId, action, by, detail) {
  const a = store.getSetting(AUDIT_KEY) || [];
  a.push({ at: now(), inviteId, action, by: by || 'system', detail: detail ? String(detail).slice(0, 200) : '' });
  store.setSetting(AUDIT_KEY, a.slice(-5000));
}

function statusOf(inv, at = Date.now()) {
  if (!inv.contact) return 'revoked';                 // legacy record (before recipient binding)
  if (inv.revokedAt) return 'revoked';
  if (inv.redeemedAt) return 'redeemed';
  if (Date.parse(inv.expiresAt) <= at) return 'expired';
  return 'pending';
}

function mask(contact) {
  if (!contact) return '';
  if (contact.type === 'email') {
    const [u, d] = contact.value.split('@');
    return (u.length <= 2 ? u[0] + '*' : u.slice(0, 2) + '*'.repeat(Math.min(6, u.length - 2))) + '@' + d;
  }
  return '+63 9•• ••• ' + contact.value.slice(-4);
}

function mutate(id, fn) {
  const arr = list();
  const i = arr.findIndex((x) => x.id === id);
  if (i < 0) return null;
  fn(arr[i]); save(arr);
  return arr[i];
}
const get = (id) => list().find((x) => x.id === id) || null;

/** Constant-time lookup by token hash. */
function byToken(token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token || ''))) return null;
  const h = Buffer.from(sha(token), 'hex');
  let hit = null;
  for (const inv of list()) {
    if (inv.tokenHash && crypto.timingSafeEqual(Buffer.from(inv.tokenHash, 'hex'), h)) hit = inv;
  }
  return hit;
}

function newToken() { const token = crypto.randomBytes(32).toString('base64url'); return { token, hash: sha(token) }; }

/** Create an invitation bound to one recipient. Returns the record and the token (only time it is visible). */
function create({ name, contactType, contact, hours = 48, note = '', by, smsReady = false }) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (n.split(' ').length < 2) throw new Error("Enter the applicant's full name (first and last).");
  let c;
  if (contactType === 'email') {
    const v = normEmail(contact);
    if (!validEmail(v)) throw new Error('Enter a valid email address.');
    c = { type: 'email', value: v };
  } else if (contactType === 'mobile') {
    const v = phMobile(contact);
    if (!v) throw new Error('Enter a valid PH mobile number (9XX XXX XXXX).');
    if (!smsReady) throw new Error('Mobile invitations need SMS set up (the code is sent by text). Use the email address for now.');
    c = { type: 'mobile', value: v };
  } else throw new Error('Choose email or mobile.');
  const h = Math.round(Number(hours));
  if (!Number.isFinite(h) || h < 1 || h > 24 * 14) throw new Error('Choose an expiry between 1 hour and 14 days.');
  const dup = list().find((x) => statusOf(x) === 'pending' && x.contact && x.contact.type === c.type && x.contact.value === c.value);
  if (dup) throw new Error('There is already a pending invitation for this ' + c.type + '. Resend or revoke it instead.');
  const { token, hash } = newToken();
  const inv = { id: 'INV' + crypto.randomBytes(5).toString('hex').toUpperCase(), name: n, contact: c, note: String(note || '').trim().slice(0, 200),
    tokenHash: hash, hours: h, expiresAt: new Date(Date.now() + h * 3600e3).toISOString(), createdAt: now(), createdBy: by,
    sends: 0, opens: 0, lastOpenedAt: null, revokedAt: null, revokedBy: null, redeemedAt: null, redeemedBy: null, code: null, expiryLogged: false };
  save([...list(), inv]);
  audit(inv.id, 'created', by, `${n} · ${mask(c)} · ${h}h`);
  return { invite: inv, token };
}

/** New link for a pending/expired invitation; the previous token stops working at once. */
function resend(id, by) {
  const inv = get(id);
  if (!inv) throw new Error('Invitation not found.');
  const st = statusOf(inv);
  if (st === 'redeemed') throw new Error('This invitation was already used — the applicant can log in to continue.');
  if (st === 'revoked') throw new Error('This invitation was revoked. Create a new one.');
  const { token, hash } = newToken();
  const upd = mutate(id, (x) => { x.tokenHash = hash; x.expiresAt = new Date(Date.now() + x.hours * 3600e3).toISOString(); x.code = null; x.sends = 0; x.expiryLogged = false; x.resentAt = now(); });
  audit(id, 'resent', by, 'previous link invalidated');
  return { invite: upd, token };
}

function revoke(id, by) {
  const inv = get(id);
  if (!inv) throw new Error('Invitation not found.');
  if (inv.revokedAt) throw new Error('Already revoked.');
  const upd = mutate(id, (x) => { x.revokedAt = now(); x.revokedBy = by; x.tokenHash = null; x.code = null; });
  audit(id, 'revoked', by, inv.redeemedAt ? 'access to the application removed' : '');
  return upd;
}

/** Look up a token for the invite page. Never says more than "valid" or a generic reason. */
function check(token) {
  const inv = byToken(token);
  if (!inv) return { ok: false, reason: 'This invitation link is not valid. Please ask KARGADA for a new one.' };
  const st = statusOf(inv);
  if (st === 'expired' && !inv.expiryLogged) { mutate(inv.id, (x) => { x.expiryLogged = true; }); audit(inv.id, 'expired', 'system'); }
  if (st !== 'pending') return { ok: false, reason: { expired: 'This invitation has expired. Please ask KARGADA to send a new one.', revoked: 'This invitation was cancelled.', redeemed: 'This invitation was already used. If it was you, log in to continue your application.' }[st] };
  mutate(inv.id, (x) => { x.opens = (x.opens || 0) + 1; x.lastOpenedAt = now(); });
  return { ok: true, inv };
}

/** Does this logged-in account own the invitation's email / mobile? */
function accountMatches(inv, user) {
  if (!user || !inv.contact) return false;
  if (inv.contact.type === 'email') return normEmail(user.email) === inv.contact.value;
  return phMobile(user.phone) === inv.contact.value;
}

/** Make a 6-digit code (stored hashed). The caller sends it. */
function issueCode(inv, user) {
  if (statusOf(inv) !== 'pending') throw new Error('This invitation can no longer be used.');
  if (!accountMatches(inv, user)) throw new Error('Log in with the account that uses ' + mask(inv.contact) + '.');
  const c = inv.code;
  if (c && Date.now() - Date.parse(c.sentAt) < CODE_COOLDOWN_MS) throw new Error('A code was just sent. Please wait a minute before asking for another.');
  if ((inv.sends || 0) >= CODE_MAX_SENDS) throw new Error('Too many codes requested. Please ask KARGADA to resend the invitation.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  mutate(inv.id, (x) => { x.code = { hash: sha(x.id + ':' + code), sentAt: now(), tries: 0, userId: user.id }; x.sends = (x.sends || 0) + 1; });
  audit(inv.id, 'code_sent', user.email || user.id, mask(inv.contact));
  return code;
}

/**
 * Redeem: synchronous check-and-set — no await between reading and writing,
 * so concurrent requests cannot both succeed.
 */
function redeem(token, code, user) {
  const inv = byToken(token);
  if (!inv) throw new Error('This invitation link is not valid.');
  const st = statusOf(inv);
  if (st !== 'pending') throw new Error(st === 'redeemed' ? 'This invitation was already used.' : st === 'expired' ? 'This invitation has expired.' : 'This invitation was cancelled.');
  if (!accountMatches(inv, user)) throw new Error('Log in with the account that uses ' + mask(inv.contact) + '.');
  const c = inv.code;
  if (!c || c.userId !== user.id) throw new Error('Ask for a verification code first.');
  if (Date.now() - Date.parse(c.sentAt) > CODE_TTL_MS) throw new Error('The code expired. Ask for a new one.');
  if (c.tries >= CODE_MAX_TRIES) throw new Error('Too many wrong codes. Ask for a new code.');
  const good = /^\d{6}$/.test(String(code || '')) && crypto.timingSafeEqual(Buffer.from(c.hash, 'hex'), Buffer.from(sha(inv.id + ':' + code), 'hex'));
  if (!good) { mutate(inv.id, (x) => { if (x.code) x.code.tries += 1; }); audit(inv.id, 'code_wrong', user.email || user.id); throw new Error('That code is not correct.'); }
  const done = mutate(inv.id, (x) => {
    x.redeemedAt = now(); x.redeemedBy = { userId: user.id, name: user.name || '', email: user.email || '' };
    x.tokenHash = null; x.code = null;                    // single use: the link is dead from now on
  });
  audit(inv.id, 'redeemed', user.email || user.id, 'verified by ' + inv.contact.type + ' code');
  return done;
}

/** Is this account's application authorized by a redeemed, non-revoked invitation? */
function authorizes(inviteId, userId) {
  const inv = inviteId && get(inviteId);
  return !!(inv && inv.redeemedAt && !inv.revokedAt && inv.redeemedBy && inv.redeemedBy.userId === userId);
}

const view = (i, appStatus) => ({ id: i.id, name: i.name || i.label || '', contact: i.contact ? { type: i.contact.type, value: i.contact.value } : null, note: i.note || '',
  status: statusOf(i), hours: i.hours, expiresAt: i.expiresAt, createdAt: i.createdAt, createdBy: i.createdBy, opens: i.opens || 0, lastOpenedAt: i.lastOpenedAt,
  codesSent: i.sends || 0, redeemedAt: i.redeemedAt, redeemedBy: i.redeemedBy, revokedAt: i.revokedAt, revokedBy: i.revokedBy, resentAt: i.resentAt || null,
  applicationStatus: appStatus || null });

const auditLog = (limit = 200) => (store.getSetting(AUDIT_KEY) || []).slice(-limit).reverse();

module.exports = { create, resend, revoke, check, issueCode, redeem, accountMatches, authorizes, statusOf, mask, get, byToken, view, list, auditLog };
