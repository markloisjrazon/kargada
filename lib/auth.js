'use strict';

/* ===================================================================
   Accounts and sessions — no dependencies.
   Passwords: scrypt with a per-user salt. Sessions: random token in an
   HttpOnly cookie, looked up in the store.

   Admin account comes from the environment (Railway → Variables):
     ADMIN_EMAIL, ADMIN_PASSWORD   created or updated on every start
   =================================================================== */

const crypto = require('crypto');
const store = require('./store');

const COOKIE = 'kargada_session';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;            // Google-only accounts have no password
  const [scheme, saltHex, hashHex] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

const isHttps = (req) =>
  String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || !!req.socket.encrypted;

function sessionCookie(req, token, maxAgeSec) {
  return [
    `${COOKIE}=${token ? encodeURIComponent(token) : ''}`,
    'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`,
    isHttps(req) ? 'Secure' : null
  ].filter(Boolean).join('; ');
}

/** Starts a session and sets its cookie on the response. */
/** True when this account's email is the configured admin email. */
const isAdminEmail = (u) => !!(u && u.email && process.env.ADMIN_EMAIL &&
  u.email === store.normEmail(process.env.ADMIN_EMAIL));

function logIn(req, res, user) {
  // Signing in (e.g. with Google) as ADMIN_EMAIL grants the admin role.
  if (isAdminEmail(user) && user.role !== 'admin') store.updateUser(user.id, { role: 'admin' });
  const token = crypto.randomBytes(32).toString('hex');
  store.createSession(token, user.id, SESSION_TTL_MS);
  res.setHeader('Set-Cookie', sessionCookie(req, token, Math.floor(SESSION_TTL_MS / 1000)));
}

function logOut(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) store.deleteSession(token);
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
}

/** The signed-in user for this request, or null. */
function currentUser(req) {
  const sess = store.getSession(parseCookies(req)[COOKIE]);
  return sess ? store.getUser(sess.userId) : null;
}

const publicUser = (u) => u && {
  id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, avatar: u.avatar || null,
  google: !!u.googleId, password: !!u.passwordHash, payLater: !!u.payLater
};

// --------------------------------------------------- brute-force guard --
const attempts = new Map();   // ip → { n, since }
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

function tooManyAttempts(req) {
  const rec = attempts.get(clientIp(req));
  return !!rec && Date.now() - rec.since < WINDOW_MS && rec.n >= MAX_ATTEMPTS;
}

function noteFailedAttempt(req) {
  const ip = clientIp(req);
  const rec = attempts.get(ip);
  if (!rec || Date.now() - rec.since > WINDOW_MS) attempts.set(ip, { n: 1, since: Date.now() });
  else rec.n += 1;
}

const clearAttempts = (req) => attempts.delete(clientIp(req));

// ------------------------------------------------------------- admin --
function ensureAdmin() {
  const email = store.normEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD;
  if (!email) {
    console.warn('[auth] ADMIN_EMAIL not set: no admin account. Set it in Railway → Variables.');
    return;
  }
  if (!password) {
    // No password: the admin signs in with Google (or an existing account) using ADMIN_EMAIL.
    const existing = store.findUser(email);
    if (existing && existing.role !== 'admin') store.updateUser(existing.id, { role: 'admin' });
    console.log('[auth] admin email set; sign in with Google as', email);
    return;
  }
  if (password.length < 10) {
    console.warn('[auth] ADMIN_PASSWORD is shorter than 10 characters: admin account not created.');
    return;
  }
  const existing = store.findUser(email);
  if (existing) {
    const patch = { role: 'admin' };
    if (!verifyPassword(password, existing.passwordHash)) patch.passwordHash = hashPassword(password);
    store.updateUser(existing.id, patch);
  } else {
    store.createUser({ name: process.env.ADMIN_NAME || 'Admin', email, passwordHash: hashPassword(password), role: 'admin' });
  }
  console.log('[auth] admin account ready:', email);
}

module.exports = {
  parseCookies, isHttps,
  hashPassword, verifyPassword, logIn, logOut, currentUser, publicUser,
  tooManyAttempts, noteFailedAttempt, clearAttempts, ensureAdmin, isAdminEmail };
