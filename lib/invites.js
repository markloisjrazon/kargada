'use strict';
/* =====================================================================
   Driver invitations — private, invitation-only driver registration.

   - The link carries a random 256-bit token. Only its SHA-256 hash is
     stored, so a copy of the database can't be turned into working links;
     the full link is shown to the admin once, when it is created.
   - Every check happens on the server: unknown, expired, revoked or
     used-up tokens are refused. A hidden URL on its own grants nothing.
   - Accepting an invitation only lets that account fill in a driver
     application. It gives no access to bookings, dispatch or deliveries.
   ===================================================================== */
const crypto = require('crypto');
const store = require('./store');

const KEY = 'driverInvites';
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const now = () => new Date().toISOString();
const list = () => (store.getSetting(KEY) || []).slice();
const save = (arr) => store.setSetting(KEY, arr.slice(-1000));

function status(inv, at = Date.now()) {
  if (inv.revokedAt) return 'revoked';
  if (Date.parse(inv.expiresAt) <= at) return 'expired';
  if ((inv.uses || 0) >= inv.maxUses) return 'used';
  return 'active';
}

/** Create an invitation. Returns the record and the one-time token (only time it is visible). */
function create({ label, days = 7, maxUses = 1, note = '', by }) {
  const name = String(label || '').trim().slice(0, 80);
  if (name.length < 2) throw new Error('Write who the invitation is for (e.g. "Pilot driver — Juan, Pampanga").');
  const d = Math.round(Number(days));
  if (!Number.isFinite(d) || d < 1 || d > 30) throw new Error('Choose how long the link works: 1 to 30 days.');
  const u = Math.round(Number(maxUses));
  if (!Number.isFinite(u) || u < 1 || u > 20) throw new Error('A link can be used by 1 to 20 people.');
  const token = crypto.randomBytes(32).toString('base64url');
  const inv = { id: 'INV' + crypto.randomBytes(5).toString('hex').toUpperCase(), tokenHash: hash(token), label: name, note: String(note || '').trim().slice(0, 200),
    maxUses: u, uses: 0, opens: 0, lastOpenedAt: null, expiresAt: new Date(Date.now() + d * 86400000).toISOString(),
    createdAt: now(), createdBy: by, revokedAt: null, revokedBy: null, acceptedBy: [] };
  save([...list(), inv]);
  return { invite: inv, token };
}

const findByToken = (token) => {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(String(token || ''))) return null;
  const h = hash(token);
  return list().find((i) => crypto.timingSafeEqual(Buffer.from(i.tokenHash, 'hex'), Buffer.from(h, 'hex'))) || null;
};
const get = (id) => list().find((i) => i.id === id) || null;

function update(id, fn) {
  const arr = list();
  const i = arr.findIndex((x) => x.id === id);
  if (i < 0) return null;
  fn(arr[i]); save(arr);
  return arr[i];
}

/** Public check when the link is opened. Counts the open. Says only whether it can be used. */
function check(token) {
  const inv = findByToken(token);
  if (!inv) return { valid: false, reason: 'This invitation link is not valid. Please ask KARGADA for a new one.' };
  update(inv.id, (x) => { x.opens = (x.opens || 0) + 1; x.lastOpenedAt = now(); });
  const st = status(inv);
  if (st !== 'active') return { valid: false, reason: { revoked: 'This invitation was cancelled. Please ask KARGADA for a new one.', expired: 'This invitation has expired. Please ask KARGADA for a new one.', used: 'This invitation has already been used.' }[st] };
  return { valid: true, expiresAt: inv.expiresAt };
}

/** Accept with a logged-in account. One acceptance per account per invitation. */
function accept(token, user) {
  const inv = findByToken(token);
  if (!inv) throw new Error('This invitation link is not valid.');
  if (inv.acceptedBy.some((a) => a.userId === user.id)) return inv;          // already accepted — harmless repeat
  const st = status(inv);
  if (st !== 'active') throw new Error({ revoked: 'This invitation was cancelled.', expired: 'This invitation has expired.', used: 'This invitation has already been used.' }[st]);
  return update(inv.id, (x) => { x.uses = (x.uses || 0) + 1; x.acceptedBy = [...x.acceptedBy, { userId: user.id, name: user.name || '', email: user.email || '', at: now() }]; });
}

function revoke(id, by) {
  const inv = get(id);
  if (!inv) throw new Error('Invitation not found.');
  if (inv.revokedAt) throw new Error('Already revoked.');
  return update(id, (x) => { x.revokedAt = now(); x.revokedBy = by; });
}

/** May this application still be edited and submitted under its invitation? */
const honours = (inviteId) => { const inv = inviteId && get(inviteId); return !!inv && !inv.revokedAt; };

const view = (i) => ({ id: i.id, label: i.label, note: i.note, status: status(i), maxUses: i.maxUses, uses: i.uses || 0, opens: i.opens || 0,
  lastOpenedAt: i.lastOpenedAt, expiresAt: i.expiresAt, createdAt: i.createdAt, createdBy: i.createdBy, revokedAt: i.revokedAt, revokedBy: i.revokedBy,
  acceptedBy: i.acceptedBy });

module.exports = { create, check, accept, revoke, get, honours, status, view, list: () => list().map(view).reverse() };
