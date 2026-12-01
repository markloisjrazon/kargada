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

let bookings = [];
let sequence = 1;
let writable = true;

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      bookings = Array.isArray(raw.bookings) ? raw.bookings : [];
      sequence = Number(raw.sequence) || bookings.length + 1;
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
    fs.writeFileSync(DATA_FILE, JSON.stringify({ sequence, bookings }, null, 2));
  } catch (err) {
    // A read-only filesystem must not break the booking flow.
    writable = false;
    console.warn('[store] persistence disabled (read-only filesystem):', err.message);
  }
}

function pad(n, width) {
  return String(n).padStart(width, '0');
}

function nextReference(prefix) {
  const now = new Date();
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1, 2)}`;
  return `${prefix}-${stamp}-${pad(sequence, 5)}`;
}

function createBooking(record) {
  const now = new Date().toISOString();
  const booking = {
    id: nextReference('KG'),
    invoiceNo: nextReference('INV'),
    status: 'CONFIRMED',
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
  return bookings.find((b) => b.id === id) || null;
}

function listBookings(limit = 50) {
  return bookings.slice(0, limit);
}

function updateBooking(id, patch) {
  const booking = getBooking(id);
  if (!booking) return null;
  Object.assign(booking, patch, { updatedAt: new Date().toISOString() });
  persist();
  return booking;
}

load();

module.exports = { createBooking, getBooking, listBookings, updateBooking };
