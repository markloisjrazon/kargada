'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Minimal append-safe JSON store. Bookings are kept in memory and mirrored to
 * disk so a restart on a single Railway instance does not lose recent work.
 * DATA_DIR can be pointed at a Railway volume for durable storage.
 */
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'bookings.json');
const RATE_TABLE_FILE = path.join(DATA_DIR, 'ratetable.json');
const RATE_SETTINGS_FILE = path.join(DATA_DIR, 'ratecard.json');

let bookings = [];
let quotations = [];
let users = [];
let sessions = {};
let consents = [];   // audit log of legal acceptances (RA 10173 proof of consent)
let drivers = [];    // saved driver & vehicle compliance records
let partners = [];   // trucking partners (operators) and their fleets
let settings = {};   // small app settings (e.g. linked Telegram chats)
let shares = [];     // promo share links (one per user per channel)
let coupons = [];    // promo coupons issued after a verified share
let expenses = [];   // company expenses (finance ledger)
let checkouts = [];  // one per checkout: stable id -> booking (duplicate guard)
let dispatches = []; // Dispatch Center: one record per order (provider booking, audit history)
let notifications = []; // Notification Center: one entry per message per channel (unique key)
let applications = [];  // driver partner applications (recruitment)
let sequence = 1;
let quoteSequence = 1;
let writable = true;

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      bookings = Array.isArray(raw.bookings) ? raw.bookings : [];
      sequence = Number(raw.sequence) || bookings.length + 1;
      quotations = Array.isArray(raw.quotations) ? raw.quotations : [];
      users = Array.isArray(raw.users) ? raw.users : [];
      sessions = raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {};
      consents = Array.isArray(raw.consents) ? raw.consents : [];
      drivers = Array.isArray(raw.drivers) ? raw.drivers : [];
      partners = Array.isArray(raw.partners) ? raw.partners : [];
      settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
      shares = Array.isArray(raw.shares) ? raw.shares : [];
      coupons = Array.isArray(raw.coupons) ? raw.coupons : [];
      expenses = Array.isArray(raw.expenses) ? raw.expenses : [];
      checkouts = Array.isArray(raw.checkouts) ? raw.checkouts : [];
      dispatches = Array.isArray(raw.dispatches) ? raw.dispatches : [];
      notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
      applications = Array.isArray(raw.applications) ? raw.applications : [];
      quoteSequence = Number(raw.quoteSequence) || quotations.length + 1;
    }
  } catch (err) {
    console.warn('[store] could not load existing data:', err.message);
    bookings = [];
  }
}

function persist() {
  if (!writable) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    // Write to a temp file and rename: a crash mid-write can't corrupt the data file.
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ sequence, quoteSequence, bookings, quotations, users, sessions, consents, drivers, partners, settings, shares, coupons, expenses, checkouts, dispatches, notifications, applications }));
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    // A read-only filesystem must not break the booking flow.
    writable = false;
    console.warn('[store] persistence disabled (read-only filesystem):', err.message);
  }
}

function pad(n, width) {
  return String(n).padStart(width, '0');
}

function nextReference(prefix, n) {
  // Year-month in Philippine time, so an order at 1 AM on the 1st gets the new month
  // (the server clock is UTC). Invoice numbers must stay inside the BIR-approved series.
  const ph = new Date(Date.now() + 8 * 3600 * 1000);
  const stamp = `${ph.getUTCFullYear()}${pad(ph.getUTCMonth() + 1, 2)}`;
  return `${prefix}-${stamp}-${pad(n === undefined ? sequence : n, 5)}`;
}

/** Quotations are valid for 24 hours from issue. */
const QUOTE_VALID_MS = 24 * 3600 * 1000;

function createQuotation(record) {
  const now = Date.now();
  const quotation = {
    id: nextReference('QT', quoteSequence),
    createdAt: new Date(now).toISOString(),
    validUntil: new Date(now + QUOTE_VALID_MS).toISOString(),
    ...record
  };
  quoteSequence += 1;
  quotations.unshift(quotation);
  if (quotations.length > 2000) quotations.length = 2000;
  persist();
  return quotation;
}

function getQuotation(id) {
  return quotations.find((q) => q.id === id) || null;
}

function createBooking(record) {
  const now = new Date().toISOString();
  const booking = {
    id: nextReference('KG'),
    invoiceNo: nextReference('INV'),
    status: 'SEARCHING',        // SEARCHING → CONFIRMED → COMPLETED, or CANCELLED
    createdAt: now,
    ...record
  };
  sequence += 1;
  bookings.unshift(booking);
  if (bookings.length > 2000) bookings.length = 2000;
  persist();
  return booking;
}

function getBooking(id) {
  return bookings.find((b) => b.id === id && !b.deletedAt) || null;
}

function listBookings(limit = 50, filter) {
  const live = bookings.filter((b) => !b.deletedAt);
  return (filter ? live.filter(filter) : live).slice(0, limit);
}

/**
 * Remove an order from every view. The record stays in the data file (marked
 * deleted) so invoice numbers remain in sequence for BIR.
 */
function deleteBooking(id, by, reason) {
  const booking = getBooking(id);
  if (!booking) return null;
  const now = new Date().toISOString();
  if (booking.status === 'SEARCHING' || booking.status === 'PENDING' || booking.status === 'CONFIRMED') {
    booking.status = 'CANCELLED';
    booking.cancelledAt = now;
    booking.cancelledBy = 'admin';
  }
  booking.deletedAt = now;
  booking.deletedBy = by || 'admin';
  booking.deleteReason = String(reason || '').slice(0, 300);
  persist();
  return booking;
}

// ------------------------------------------------------------- users --
const normEmail = (e) => String(e || '').trim().toLowerCase();
const normPhone = (p) => String(p || '').replace(/\D/g, '').replace(/^(63|0)(?=9\d{9}$)/, '');

function findUser(identifier) {
  const email = normEmail(identifier);
  const phone = normPhone(identifier);
  return users.find((u) => (email && u.email === email) || (phone && u.phone && u.phone === phone)) || null;
}

const getUser = (id) => users.find((u) => u.id === id) || null;

// -------------------------------------------------- rate table (pricing) --
// The precomputed fare table lives in its own file so it never bloats
// bookings.json. It is temporary, regenerable data, kept in the volume.
function saveRateTable(snapshot) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(RATE_TABLE_FILE, JSON.stringify(snapshot));
    return true;
  } catch (err) {
    console.warn('[store] could not persist rate table:', err.message);
    return false;
  }
}

/** Admin-edited rate card + markup ({ cards, markupPct, updatedAt, updatedBy }). */
function saveRateSettings(settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(RATE_SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

function getRateSettings() {
  try {
    if (fs.existsSync(RATE_SETTINGS_FILE)) return JSON.parse(fs.readFileSync(RATE_SETTINGS_FILE, 'utf8'));
  } catch (err) {
    console.warn('[store] could not read rate settings:', err.message);
  }
  return null;
}

function getRateTable() {
  try {
    if (fs.existsSync(RATE_TABLE_FILE)) return JSON.parse(fs.readFileSync(RATE_TABLE_FILE, 'utf8'));
  } catch (err) {
    console.warn('[store] could not read rate table:', err.message);
  }
  return null;
}

const findUserByGoogle = (sub) => users.find((u) => u.googleId && u.googleId === String(sub)) || null;

function createUser({ name, email, phone, passwordHash, role, googleId, avatar }) {
  const user = {
    id: 'U' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name).trim(),
    email: normEmail(email) || null,
    phone: normPhone(phone) || null,
    passwordHash: passwordHash || null,
    googleId: googleId ? String(googleId) : null,
    avatar: avatar || null,
    role: role || 'customer',
    createdAt: new Date().toISOString()
  };
  users.push(user);
  persist();
  return user;
}

function updateUser(id, patch) {
  const user = getUser(id);
  if (!user) return null;
  Object.assign(user, patch);
  persist();
  return user;
}

const listUsers = () => users.filter((u) => !u.deletedAt);

/**
 * Delete an account. Accounts with no orders are removed outright. Accounts
 * with orders keep a stub (name only) so their invoices stay complete for BIR;
 * email, mobile, password, Google link and photo are wiped so nobody can sign
 * in with it again. Either way all of the account's sessions end.
 */
function deleteUser(id, by) {
  const user = getUser(id);
  if (!user || user.deletedAt) return null;
  for (const [t, sess] of Object.entries(sessions)) if (sess.userId === id) delete sessions[t];
  const hasOrders = bookings.some((b) => b.userId === id);
  if (hasOrders) {
    Object.assign(user, { email: null, phone: null, passwordHash: null, googleId: null, avatar: null,
      role: 'customer', deletedAt: new Date().toISOString(), deletedBy: by || null });
  } else {
    users = users.filter((u) => u.id !== id);
  }
  persist();
  return { id, kept: hasOrders };
}

// ---------------------------------------------------------- sessions --
function createSession(token, userId, ttlMs) {
  sessions[token] = { userId, expires: Date.now() + ttlMs };
  // Drop expired sessions while we're here.
  for (const [t, sess] of Object.entries(sessions)) if (sess.expires < Date.now()) delete sessions[t];
  persist();
}

function getSession(token) {
  const sess = token && sessions[token];
  if (!sess) return null;
  if (sess.expires < Date.now()) { delete sessions[token]; return null; }
  return sess;
}

function deleteSession(token) {
  if (sessions[token]) { delete sessions[token]; persist(); }
}

function updateBooking(id, patch) {
  const booking = getBooking(id);
  if (!booking) return null;
  Object.assign(booking, patch, { updatedAt: new Date().toISOString() });
  persist();
  return booking;
}

// --------------------------------------------------- order messages (chat) --
let messageSeq = 1;

function addMessage(bookingId, { sender, text, byUserId }) {
  const booking = getBooking(bookingId);
  if (!booking) return null;
  if (!Array.isArray(booking.messages)) booking.messages = [];
  const message = {
    id: 'M' + Date.now().toString(36) + (messageSeq++).toString(36),
    sender,                                    // 'customer' | 'driver' | 'admin'
    text: String(text).slice(0, 2000),
    at: new Date().toISOString(),
    byUserId: byUserId || null
  };
  booking.messages.push(message);
  if (booking.messages.length > 500) booking.messages.shift();
  persist();
  return message;
}

function editMessage(bookingId, messageId, text, editorId, sender) {
  const booking = getBooking(bookingId);
  if (!booking || !Array.isArray(booking.messages)) return null;
  const message = booking.messages.find((m) => m.id === messageId);
  if (!message) return null;
  message.text = String(text).slice(0, 2000);
  if (sender && ['customer', 'driver', 'admin'].includes(sender)) message.sender = sender;
  message.editedAt = new Date().toISOString();
  message.editedBy = editorId || 'admin';
  persist();
  return message;
}

load();

// ---------------------------------------------------------- consents --
/** Append-only record of what a user agreed to, when, and from where. */
function addConsent(record) {
  const entry = {
    id: 'C' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    at: new Date().toISOString(),
    ...record
  };
  consents.push(entry);
  persist();
  return entry;
}
const listConsents = (filter) => (filter ? consents.filter(filter) : consents.slice());

// ------------------------------------------------ driver applications --
const listApplications = () => applications.slice();
const getApplication = (id) => applications.find((a) => a.id === id) || null;
const getApplicationByUser = (userId) => applications.find((a) => a.userId === userId) || null;
function saveApplication(rec) {
  const now = new Date().toISOString();
  let a = rec.id && getApplication(rec.id);
  if (a) Object.assign(a, rec, { updatedAt: now });
  else { a = { ...rec, id: 'DA' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(), createdAt: now, updatedAt: now }; applications.push(a); }
  persist();
  return a;
}

// ----------------------------------------------------------- drivers --
function saveDriver(record) {
  const now = new Date().toISOString();
  let d = record.id && drivers.find((x) => x.id === record.id);
  if (d) {
    Object.assign(d, record, { updatedAt: now });
  } else {
    d = { ...record, id: 'D' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: now, updatedAt: now };
    drivers.push(d);
  }
  persist();
  return d;
}
const listDrivers = () => drivers.filter((d) => !d.archivedAt);
const getDriver = (id) => drivers.find((d) => d.id === id && !d.archivedAt) || null;
function archiveDriver(id, by) {
  const d = getDriver(id);
  if (!d) return null;
  d.archivedAt = new Date().toISOString();
  d.archivedBy = by;
  persist();
  return d;
}

// --------------------------------------------------------- dispatches --
// One record per order (bookingId is unique). Records are never deleted.
const getDispatch = (bookingId) => dispatches.find((d) => d.bookingId === bookingId) || null;
const listDispatches = () => dispatches;
function saveDispatch(rec) {
  const i = dispatches.findIndex((d) => d.bookingId === rec.bookingId);
  if (i >= 0) dispatches[i] = rec; else dispatches.push(rec);
  persist();
  return rec;
}

// ------------------------------------------------------ notifications --
// Each entry has a unique idempotency key; adding a key twice returns the first.
const notifByKey = new Map();
const indexNotifs = () => { notifByKey.clear(); for (const n of notifications) notifByKey.set(n.key, n); };
function addNotification(rec) {
  if (!notifByKey.size && notifications.length) indexNotifs();
  const hit = notifByKey.get(rec.key);
  if (hit) return { rec: hit, created: false };
  notifications.push(rec);
  notifByKey.set(rec.key, rec);
  // Keep the newest 20,000; older delivered entries are trimmed first.
  if (notifications.length > 20000) { notifications.splice(0, notifications.length - 20000); indexNotifs(); }
  persist();
  return { rec, created: true };
}
const getNotification = (id) => notifications.find((n) => n.id === id) || null;
const listNotifications = (filter) => (filter ? notifications.filter(filter) : notifications);
function updateNotification(id, patch, quiet) {
  const n = getNotification(id);
  if (!n) return null;
  Object.assign(n, patch, { updatedAt: new Date().toISOString() });
  if (!quiet) persist();
  return n;
}
const saveAll = () => persist();

// ---------------------------------------------------------- partners --
function savePartner(record) {
  const now = new Date().toISOString();
  let p = record.id && partners.find((x) => x.id === record.id && !x.deletedAt);
  if (p) {
    Object.assign(p, record, { updatedAt: now });
  } else {
    p = { ...record, id: 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: now, updatedAt: now };
    partners.push(p);
  }
  persist();
  return p;
}
const listPartners = () => partners.filter((p) => !p.deletedAt);
function deletePartner(id, by) {
  const p = partners.find((x) => x.id === id && !x.deletedAt);
  if (!p) return null;
  p.deletedAt = new Date().toISOString();
  p.deletedBy = by;
  persist();
  return p;
}

const getSetting = (key) => settings[key];
function setSetting(key, value) {
  if (value === undefined) delete settings[key]; else settings[key] = value;
  persist();
}

// ---------------------------------------------------- promo shares/coupons --
function addShare(rec) { shares.push(rec); persist(); return rec; }
const getShare = (token) => shares.find((x) => x.token === token) || null;
function updateShare(token, patch) { const x = getShare(token); if (!x) return null; Object.assign(x, patch); persist(); return x; }
const listShares = (fn) => (fn ? shares.filter(fn) : shares.slice());
function addCoupon(rec) { coupons.push(rec); persist(); return rec; }
const getCoupon = (code) => coupons.find((c) => c.code === String(code || '').toUpperCase().trim()) || null;
function updateCoupon(code, patch) { const c = getCoupon(code); if (!c) return null; Object.assign(c, patch); persist(); return c; }
const listCoupons = (fn) => (fn ? coupons.filter(fn) : coupons.slice());

// ---------------------------------------------------------- expenses --
function addExpense(rec) {
  const e = { id: 'E' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...rec, createdAt: new Date().toISOString() };
  expenses.push(e); persist(); return e;
}
function deleteExpense(id) {
  const n = expenses.length; expenses = expenses.filter((e) => e.id !== id);
  if (expenses.length !== n) persist();
  return expenses.length !== n;
}
const listExpenses = () => expenses.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));

// ------------------------------------------------------------ checkouts --
function getCheckout(id) { return checkouts.find((c) => c.id === id) || null; }
function listCheckouts(userId) { return checkouts.filter((c) => !userId || c.userId === userId); }
/** Insert or update (by id). Returns the stored copy. */
function saveCheckout(rec) {
  const i = checkouts.findIndex((c) => c.id === rec.id);
  const now = new Date().toISOString();
  if (i === -1) checkouts.unshift({ createdAt: now, ...rec, updatedAt: now });
  else checkouts[i] = { ...checkouts[i], ...rec, updatedAt: now };
  if (checkouts.length > 20000) checkouts.length = 20000;
  persist();
  return getCheckout(rec.id);
}

module.exports = {
  getCheckout, listCheckouts, saveCheckout,
  getDispatch, listDispatches, saveDispatch,
  addNotification, getNotification, listNotifications, updateNotification, saveAll,
  addExpense, deleteExpense, listExpenses,
  addShare, getShare, updateShare, listShares, addCoupon, getCoupon, updateCoupon, listCoupons,
  getSetting, setSetting, listApplications, getApplication, getApplicationByUser, saveApplication, DATA_DIR,
  savePartner, listPartners, deletePartner,
  deleteBooking, addConsent, listConsents, saveDriver, listDrivers, getDriver, archiveDriver,
  createBooking, getBooking, listBookings, updateBooking, deleteUser,
  createQuotation, getQuotation,
  findUser, findUserByGoogle, getUser, createUser, updateUser, listUsers, normEmail, normPhone,
  createSession, getSession, deleteSession,
  saveRateTable, getRateTable, saveRateSettings, getRateSettings,
  addMessage, editMessage
};
