'use strict';
/*
 * Cargo tracking — like a courier's parcel tracker.
 *
 * • Every order gets a secret tracking link (/track/<token>) the customer can
 *   open or forward to the recipient. It shows a milestone timeline and, while
 *   the driver is sharing, the truck's live position on a map.
 * • The driver gets a separate secret link (/d/<token>). Opened in the phone's
 *   browser, "Start sharing" sends the GPS position about every 20 seconds and
 *   lets the driver tap "Cargo picked up" / "Arrived". No app install needed.
 * • Admins/staff can add milestones and notes from the dashboard.
 */
const crypto = require('crypto');
const store = require('./store');

const token = () => crypto.randomBytes(18).toString('base64url');

const TYPES = {
  BOOKED: 'Order placed',
  DRIVER_ASSIGNED: 'Driver assigned',
  ON_THE_WAY: 'Driver on the way to pick-up',
  AT_PICKUP: 'Driver arrived at pick-up',
  PICKED_UP: 'Cargo picked up',
  IN_TRANSIT: 'In transit',
  ON_FERRY: 'On the RoRo ferry',
  ARRIVED: 'Arrived at drop-off',
  DELIVERED: 'Delivered',
  CANCELLED: 'Order cancelled',
  NOTE: 'Update'
};
const DRIVER_TYPES = new Set(['ON_THE_WAY', 'PICKED_UP', 'IN_TRANSIT', 'ON_FERRY', 'ARRIVED']);
const TEAM_TYPES = new Set(['ON_THE_WAY', 'PICKED_UP', 'IN_TRANSIT', 'ON_FERRY', 'ARRIVED', 'NOTE']);
// The progress bar: Booked → Driver assigned → Picked up → In transit → Delivered
const STAGES = ['Booked', 'Driver assigned', 'Picked up', 'In transit', 'Delivered'];
const STAGE_OF = { BOOKED: 0, DRIVER_ASSIGNED: 1, ON_THE_WAY: 1, AT_PICKUP: 1, PICKED_UP: 2, IN_TRANSIT: 3, ON_FERRY: 3, ARRIVED: 3, DELIVERED: 4 };

const LIVE_MS = 10 * 60 * 1000;   // a position older than this is not "live"

function ensureTrackToken(b) {
  if (b.trackToken) return b.trackToken;
  const t = token();
  store.updateBooking(b.id, { trackToken: t });
  return t;
}

function ensureDriverToken(b, regenerate) {
  if (b.driverToken && !regenerate) return b.driverToken;
  const t = token();
  store.updateBooking(b.id, { driverToken: t });
  return t;
}

const findBy = (field, t) => (t && t.length >= 20 ? store.listBookings(100000, (b) => b[field] === t)[0] || null : null);

/** All milestones of an order, oldest first. */
function timeline(b) {
  const ev = [{ type: 'BOOKED', at: b.createdAt, by: 'system' }];
  if (b.confirmedAt) ev.push({ type: 'DRIVER_ASSIGNED', at: b.confirmedAt, by: 'system',
    text: b.driver ? `${b.driver.name.split(' ')[0]} · ${b.driver.vehicleType || ''} ${b.driver.plateNumber ? '· ' + b.driver.plateNumber : ''}`.trim() : '' });
  for (const e of b.trackEvents || []) ev.push(e);
  if (b.completedAt && !(b.trackEvents || []).some((e) => e.type === 'DELIVERED')) ev.push({ type: 'DELIVERED', at: b.completedAt, by: 'system' });
  if (b.cancelledAt) ev.push({ type: 'CANCELLED', at: b.cancelledAt, by: 'system', text: b.cancelReason || '' });
  return journeyOrder(ev.filter((e) => e.at))
    .map((e) => ({ type: e.type, label: TYPES[e.type] || 'Update', at: e.at, text: e.text || '', place: e.place || '' }));
}

/* Where each milestone sits in a trip. The history follows this order (oldest step first),
   so a step recorded late — e.g. "On the way" tapped after "In transit" — still shows in its place,
   with its real time. Notes and repeatable stops keep their time order between milestones. */
const RANK = { BOOKED: 0, DRIVER_ASSIGNED: 1, ON_THE_WAY: 2, AT_PICKUP: 3, PICKED_UP: 4, IN_TRANSIT: 5, ON_FERRY: 6, ARRIVED: 7, DELIVERED: 8, CANCELLED: 9 };
function journeyOrder(ev) {
  const byTime = ev.slice().sort((a, z) => a.at.localeCompare(z.at));
  // Give every event a rank: milestones their own; notes the rank of the latest milestone before them.
  let cur = 0;
  const ranked = byTime.map((e, i) => {
    if (RANK[e.type] != null) cur = Math.max(cur, RANK[e.type]);
    return { e, r: RANK[e.type] != null ? RANK[e.type] : cur + 0.5, i };
  });
  return ranked.sort((a, z) => a.r - z.r || a.i - z.i).map((x) => x.e);
}

function stageOf(b, events) {
  if (b.status === 'CANCELLED') return -1;
  if (b.status === 'COMPLETED') return 4;
  return Math.max(0, ...events.map((e) => (STAGE_OF[e.type] == null ? 0 : STAGE_OF[e.type])));
}

const r5 = (n) => Math.round(n * 1e5) / 1e5;
function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Public view for /track/<token>: no prices, no contacts, no internal fields. */
function publicView(b) {
  const events = timeline(b);
  const stage = stageOf(b, events);
  const dest = (b.destinations || [])[b.destinations.length - 1] || null;
  const pos = b.position && Date.now() - Date.parse(b.position.at) < LIVE_MS && b.status === 'CONFIRMED' ? b.position : null;
  let remainingKm = null, etaMin = null;
  if (pos && dest && stage >= 2) {
    remainingKm = Math.round(km(pos, dest) * 1.3 * 10) / 10;   // road ≈ 1.3 × straight line
    etaMin = Math.round(remainingKm / (b.interisland ? 30 : 32) * 60);
  }
  const d = b.driver && (b.status === 'CONFIRMED' || b.status === 'COMPLETED') ? b.driver : null;
  return {
    order: b.id, status: b.status, stage, stages: STAGES,
    interisland: Boolean(b.interisland || (b.quote && b.quote.interisland)),
    vehicle: (b.quote && b.quote.vehicle && b.quote.vehicle.name) || '',
    pickup: b.pickup ? { label: b.pickup.label, lat: b.pickup.lat, lng: b.pickup.lng } : null,
    stops: (b.destinations || []).map((x) => ({ label: x.label, lat: x.lat, lng: x.lng })),
    driver: d ? { name: d.name.split(' ')[0], vehicle: [d.vehicleColor, d.vehicleModel].filter(Boolean).join(' ') || d.vehicleType || '', plate: d.plateNumber || '' } : null,
    position: pos ? { lat: pos.lat, lng: pos.lng, at: pos.at, heading: pos.heading == null ? null : pos.heading } : null,
    lastSeen: b.position ? b.position.at : null,
    trail: pos ? (b.trail || []).slice(-150).map((p) => [p.lng, p.lat]) : [],
    remainingKm, etaMin,
    events: events.slice().reverse()
  };
}

/** Driver sends a GPS fix. Keeps a thinned trail (≥150 m or ≥2 min apart, max 600 points). */
function recordPosition(b, p) {
  const lat = Number(p.lat), lng = Number(p.lng);
  if (!(lat > 4 && lat < 22 && lng > 116 && lng < 127.5)) throw new Error('Location is outside the Philippines.');
  const at = new Date().toISOString();
  const pos = { lat: r5(lat), lng: r5(lng), at,
    accuracy: Number.isFinite(Number(p.accuracy)) ? Math.round(Number(p.accuracy)) : null,
    speed: Number.isFinite(Number(p.speed)) ? Math.round(Number(p.speed) * 3.6) : null,   // m/s → km/h
    heading: Number.isFinite(Number(p.heading)) ? Math.round(Number(p.heading)) : null };
  const trail = (b.trail || []).slice();
  const last = trail[trail.length - 1];
  if (!last || km(last, pos) > 0.15 || Date.parse(at) - Date.parse(last.at) > 120000) trail.push({ lat: pos.lat, lng: pos.lng, at });
  store.updateBooking(b.id, { position: pos, trail: trail.slice(-600) });
  return pos;
}

function addEvent(b, type, { text = '', place = '', by = 'system' } = {}) {
  if (!TYPES[type]) throw new Error('Unknown tracking update.');
  // A one-time milestone that is already recorded, or that comes before a step already reached
  // (e.g. "On the way" after "Picked up"), is not added again — the trip only moves forward.
  if (RANK[type] != null && type !== 'ARRIVED' && type !== 'ON_FERRY') {
    const done = (b.trackEvents || []).filter((e) => RANK[e.type] != null);
    if (done.some((e) => e.type === type) || done.some((e) => RANK[e.type] > RANK[type] && e.type !== 'CANCELLED')) return null;
  }
  const e = { type, at: new Date().toISOString(), text: String(text).slice(0, 200), place: String(place).slice(0, 120), by };
  store.updateBooking(b.id, { trackEvents: [...(b.trackEvents || []), e] });
  return e;
}

/** For the driver page: just enough to do the job. */
function driverView(b) {
  return {
    order: b.id, status: b.status,
    pickup: b.pickup ? b.pickup.label : '', stops: (b.destinations || []).map((x) => x.label),
    recipient: b.recipient && b.recipient.name ? { name: b.recipient.name, phone: b.recipient.phone || '' } : null,
    contact: b.contact ? { name: b.contact.name, phone: b.contact.phone } : null,
    driver: b.driver ? b.driver.name : '',
    lastSent: b.position ? b.position.at : null,
    events: timeline(b).filter((e) => DRIVER_TYPES.has(e.type)).map((e) => e.type)
  };
}

module.exports = { TYPES, DRIVER_TYPES, TEAM_TYPES, STAGES, ensureTrackToken, ensureDriverToken, findBy, timeline, stageOf, publicView,
  recordPosition, addEvent, driverView };
