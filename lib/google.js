'use strict';

/* ===================================================================
   Sign in with Google — OAuth 2.0 authorization-code flow (OpenID
   Connect), no dependencies.

     /auth/google            → redirect to Google's consent screen
     /auth/google/callback   → exchange the code, read the verified
                               profile, log the person in

   Environment (Railway → Variables):
     GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   from Google Cloud Console
     PUBLIC_URL   optional, e.g. https://kargada.example.com — otherwise
                  taken from the request (Railway sends the real host).
   Authorized redirect URI to register in Google:
     <your site>/auth/google/callback
   =================================================================== */

const crypto = require('crypto');
const store = require('./store');
const auth = require('./auth');

const STATE_COOKIE = 'kargada_oauth';
const TIMEOUT_MS = 10000;
// Overridable only so the flow can be tested against a local stand-in.
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const USERINFO_URL = process.env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo';

const configured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

function siteUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = auth.isHttps(req) ? 'https' : 'http';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  return `${proto}://${host}`;
}

const redirectUri = (req) => siteUrl(req) + '/auth/google/callback';

/** Same-site paths only, so the login can't be bounced to another site. */
const safeNext = (n) => (/^\/(?!\/)[^\s]*$/.test(String(n || '')) ? n : null);

function stateCookie(req, value, maxAge) {
  return [
    `${STATE_COOKIE}=${value}`, 'Path=/auth/google', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`,
    auth.isHttps(req) ? 'Secure' : null
  ].filter(Boolean).join('; ');
}

function redirect(res, location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(302, headers);
  res.end();
}

const loginError = (res, req, msg) =>
  redirect(res, '/login?error=' + encodeURIComponent(msg), stateCookie(req, '', 0));

/** Step 1: send the person to Google. */
function start(req, res, url) {
  if (!configured()) return redirect(res, '/login?error=' + encodeURIComponent('Google sign-in is not set up yet.'));
  const state = crypto.randomBytes(24).toString('hex');
  const next = safeNext(url.searchParams.get('next')) || '';
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });
  redirect(res, AUTH_URL + '?' + params,
    stateCookie(req, `${state}.${encodeURIComponent(next)}`, 600));
}

async function fetchJson(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...options, signal: controller.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((data && (data.error_description || data.error)) || 'HTTP ' + r.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** Step 2: Google sends the person back with a code. */
async function callback(req, res, url) {
  if (!configured()) return loginError(res, req, 'Google sign-in is not set up yet.');
  if (url.searchParams.get('error')) return loginError(res, req, 'Google sign-in was cancelled.');

  const [savedState, savedNext] = String(auth.parseCookies(req)[STATE_COOKIE] || '').split('.');
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!savedState || !state || state !== savedState || !code) {
    return loginError(res, req, 'Google sign-in expired. Please try again.');
  }

  let profile;
  try {
    // Exchange the code server-to-server; the access token never reaches the browser.
    const token = await fetchJson(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri(req),
        grant_type: 'authorization_code'
      })
    });
    profile = await fetchJson(USERINFO_URL, {
      headers: { Authorization: 'Bearer ' + token.access_token }
    });
  } catch (err) {
    console.warn('[google] sign-in failed:', err.message);
    return loginError(res, req, 'Could not sign in with Google. Please try again.');
  }

  if (!profile.sub || !profile.email || profile.email_verified !== true) {
    return loginError(res, req, 'Your Google account needs a verified email address.');
  }

  // Find by Google id, else link to an existing account with the same verified email.
  let user = store.findUserByGoogle(profile.sub);
  if (!user) {
    const existing = store.findUser(profile.email);
    if (existing) {
      user = store.updateUser(existing.id, { googleId: String(profile.sub), avatar: existing.avatar || profile.picture || null });
    } else {
      user = store.createUser({
        name: profile.name || profile.email.split('@')[0],
        email: profile.email,
        googleId: profile.sub,
        avatar: profile.picture || null
      });
      require('./notify').signup(user);
    }
  }

  auth.logIn(req, res, user);
  const next = safeNext(decodeURIComponent(savedNext || ''));
  // logIn set the session cookie; clear the state cookie alongside it.
  res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], stateCookie(req, '', 0)));
  redirect(res, next || (user.role === 'admin' ? '/admin' : '/'));
}

module.exports = { configured, start, callback };
