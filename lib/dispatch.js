'use strict';
/*
 * Dispatch Center — the work of getting a truck to every order.
 *
 * Each order has at most ONE dispatch record (store.dispatches, keyed by
 * bookingId). Orders without a record are still in the queue: their dispatch
 * is "derived" (Pending Dispatch) until an admin saves something, so new
 * orders appear automatically and duplicates are impossible.
 *
 * The dispatch status is internal and sits on top of the existing order
 * statuses (SEARCHING / PENDING / CONFIRMED / COMPLETED / CANCELLED), which
 * stay the source of truth for the customer. The provider's own booking
 * status (e.g. what Transportify shows) is stored separately and is only ever
 * what an admin entered — or, later, what an authorised API reports.
 */
const crypto = require('crypto');
const store = require('./store');
const fleet = require('./fleet');
const tracking = require('./tracking');

const STATUS = {
  pending: 'Pending Dispatch',
  submitted: 'Booking Submitted',
  awaiting_driver: 'Awaiting Driver',
  driver_assigned: 'Driver Assigned',
  en_route: 'En Route to Pickup',
  at_pickup: 'Arrived at Pickup',
  picked_up: 'Cargo Picked Up',
  in_transit: 'In Transit',
  partially_delivered: 'Partially Delivered',
  delivered: 'Delivered',
  completed: 'Completed',
  cancellation_pending: 'Cancellation Pending',
  cancelled: 'Cancelled',
  exception: 'Dispatch Exception'
};
const FLOW = ['pending', 'submitted', 'awaiting_driver', 'driver_assigned', 'en_route', 'at_pickup', 'picked_up',
  'in_transit', 'partially_delivered', 'delivered', 'completed'];
const RANK = Object.fromEntries(FLOW.map((s, i) => [s, i]));
const PRE_DRIVER = new Set(['pending', 'submitted', 'awaiting_driver']);
const MOVING = new Set(['en_route', 'at_pickup', 'picked_up', 'in_transit', 'partially_delivered', 'delivered']);

/* Allowed manual moves. Cancelled / Cancellation Pending come from cancelling
   the order (existing Cancel) and confirming the provider's cancellation. */
const NEXT = {
  pending: ['submitted', 'awaiting_driver', 'driver_assigned', 'exception'],
  submitted: ['awaiting_driver', 'driver_assigned', 'pending', 'exception'],
  awaiting_driver: ['driver_assigned', 'submitted', 'pending', 'exception'],
  driver_assigned: ['en_route', 'at_pickup', 'picked_up', 'awaiting_driver', 'exception'],
  en_route: ['at_pickup', 'picked_up', 'exception'],
  at_pickup: ['picked_up', 'exception'],
  picked_up: ['in_transit', 'partially_delivered', 'delivered', 'exception'],
  in_transit: ['partially_delivered', 'delivered', 'exception'],
  partially_delivered: ['partially_delivered', 'delivered', 'exception'],
  delivered: ['completed', 'exception'],
  exception: ['pending', 'submitted', 'awaiting_driver', 'driver_assigned', 'en_route', 'at_pickup', 'picked_up',
    'in_transit', 'partially_delivered', 'delivered', 'completed'],
  completed: [], cancelled: [], cancellation_pending: []
};

/* Dispatch steps that add a customer tracking milestone (once each). */
const TRACK_FOR = { en_route: 'ON_THE_WAY', at_pickup: 'AT_PICKUP', picked_up: 'PICKED_UP', in_transit: 'IN_TRANSIT',
  partially_delivered: 'ARRIVED', delivered: 'DELIVERED' };
/* …and the other way: a driver's tap on their tracking link moves the dispatch. */
const FROM_TRACK = { ON_THE_WAY: 'en_route', AT_PICKUP: 'at_pickup', PICKED_UP: 'picked_up', IN_TRANSIT: 'in_transit', ON_FERRY: 'in_transit', DELIVERED: 'delivered' };

const PROVIDER_TYPES = {
  transportify: 'Transportify',
  partner: 'Trucking partner',
  own: 'KARGADA own fleet',
  other: 'Other provider'
};
const PROVIDER_STATUS = ['', 'Draft', 'Submitted', 'Locating driver', 'Driver accepted', 'In progress', 'Delivered', 'Cancelled', 'Other'];

const DEFAULT_THRESHOLDS = { upcomingHours: 24, overdueMinutes: 30, staleHours: 6, unpaidHours: 24 };
function thresholds() {
  const t = store.getSetting('dispatchThresholds') || {};
  const out = {};
  for (const [k, v] of Object.entries(DEFAULT_THRESHOLDS)) out[k] = Number(t[k]) > 0 ? Number(t[k]) : v;
  return out;
}
function setThresholds(input) {
  const cur = thresholds();
  const lim = { upcomingHours: [1, 168], overdueMinutes: [5, 1440], staleHours: [1, 72], unpaidHours: [1, 168] };
  for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
    if (input[k] == null || input[k] === '') continue;
    const n = Number(input[k]);
    if (!(n >= lim[k][0] && n <= lim[k][1])) throw Object.assign(new Error(`${k} must be between ${lim[k][0]} and ${lim[k][1]}.`), { status: 400 });
    cur[k] = n;
  }
  store.setSetting('dispatchThresholds', cur);
  return cur;
}

const apiEnabled = () => process.env.DISPATCH_API_ENABLED === 'true';
const now = () => new Date().toISOString();
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const vehicleName = (id) => (fleet.FLEET.find((v) => v.id === id) || {}).name || id || '';
const norm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');
const digits = (s) => String(s || '').replace(/\D/g, '');

/** A fresh (unsaved) record for an order. */
function blank(b) {
  return { id: null, bookingId: b.id, mode: 'MANUAL', status: null,
    provider: { type: '', partnerId: '', name: '' },
    external: { ref: '', url: '', status: '', cost: null, confirmedAt: '', notes: '' },
    cancel: { status: 'none', ref: '', charge: null, reason: '', at: '', confirmedAt: '' },
    expenses: [], providerPayment: 'unpaid', pod: { received: false, note: '', at: '' }, notes: '',
    version: 0, createdAt: null, updatedAt: null, updatedBy: null, history: [] };
}
const recordFor = (b) => store.getDispatch(b.id) || blank(b);

/** The status the dashboard shows: the saved one, kept consistent with the order. */
function effectiveStatus(b, rec) {
  rec = rec || recordFor(b);
  if (b.status === 'CANCELLED') {
    return rec.external.ref && rec.cancel.status === 'pending' ? 'cancellation_pending' : 'cancelled';
  }
  if (b.status === 'COMPLETED') return 'completed';
  let s = rec.status || (rec.external.ref ? 'submitted' : 'pending');
  if (s === 'exception') return s;
  if (b.status === 'CONFIRMED' && PRE_DRIVER.has(s)) s = 'driver_assigned';
  if (b.status !== 'CONFIRMED' && RANK[s] >= RANK.driver_assigned) s = 'awaiting_driver';
  // A driver's own taps on their tracking link count too.
  for (const e of b.trackEvents || []) {
    const t = FROM_TRACK[e.type];
    if (t && b.status === 'CONFIRMED' && RANK[t] > RANK[s]) s = t;
  }
  return s;
}

function nextStatuses(b, rec) {
  const s = effectiveStatus(b, rec);
  let list = NEXT[s] || [];
  if ((b.destinations || []).length < 2) list = list.filter((x) => x !== 'partially_delivered');
  return list;
}

const lastActivity = (b, rec) => [b.updatedAt, rec.updatedAt, b.confirmedAt, b.position && b.position.at,
  ...((b.trackEvents || []).map((e) => e.at))].filter(Boolean).sort().pop() || b.createdAt;

/** Problems to fix, with what to do about them. */
function exceptions(b, rec, ctx = {}) {
  rec = rec || recordFor(b);
  const t = ctx.thresholds || thresholds();
  const s = effectiveStatus(b, rec);
  const out = [];
  const add = (code, level, message, fix) => out.push({ code, level, message, fix });
  const active = b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED';
  const pickMs = Date.parse(b.pickupAt || b.createdAt);
  const nowMs = ctx.now || Date.now();
  const hoursTo = (pickMs - nowMs) / 3600000;
  if (s === 'exception') add('flagged', 'high', 'Marked as a dispatch exception' + (rec.statusNote ? ': ' + rec.statusNote : '.'), 'Resolve the problem, then move the dispatch to its correct status.');
  if (active && b.status !== 'CONFIRMED' && hoursTo <= t.upcomingHours && hoursTo > -t.overdueMinutes / 60) {
    add('no_driver', 'high', `Pick-up in ${hoursTo < 1 ? Math.max(0, Math.round(hoursTo * 60)) + ' min' : Math.round(hoursTo) + ' h'} and no driver is assigned.`, 'Book the truck with the provider and assign the driver.');
  }
  if (active && RANK[s] < RANK.picked_up && nowMs - pickMs > t.overdueMinutes * 60000) {
    add('overdue', 'high', `Pick-up was due ${Math.round((nowMs - pickMs) / 60000)} min ago and the cargo isn't picked up.`, 'Call the driver or provider; update the status or reschedule with the customer.');
  }
  const third = rec.provider.type === 'transportify' || rec.provider.type === 'other' || rec.provider.type === 'partner';
  if (active && third && !rec.external.ref && (RANK[s] >= RANK.submitted || b.status === 'CONFIRMED')) {
    add('no_ref', 'medium', `No ${rec.provider.type === 'transportify' ? 'Transportify' : 'provider'} booking reference recorded.`, 'Copy the booking number from the provider and save it here.');
  }
  if (rec.external.ref && ctx.refCounts && ctx.refCounts[refKey(rec.provider, rec.external.ref)] > 1) {
    add('dup_ref', 'high', `Booking reference ${rec.external.ref} is used on more than one order.`, 'Check which order the provider booking belongs to and correct the other.');
  }
  const want = b.quote && b.quote.vehicle ? b.quote.vehicle.name : '';
  if (b.driver && b.driver.vehicleType && want && norm(b.driver.vehicleType) !== norm(want) && b.status !== 'CANCELLED') {
    add('vehicle_mismatch', 'medium', `Booked ${want}, but the driver's truck is ${b.driver.vehicleType}.`, 'Use Change vehicle (the price follows), or assign a matching truck.');
  }
  if (b.status === 'CONFIRMED' && b.driver && !b.driver.phone) {
    add('no_driver_phone', 'medium', 'The assigned driver has no mobile number.', 'Add the driver\'s mobile so the customer and team can reach them.');
  }
  if (active && b.paymentMethod !== 'billed' && !b.paidAt && hoursTo <= t.unpaidHours) {
    add('unpaid', b.paymentNotice ? 'medium' : 'low', b.paymentNotice ? `Customer says paid (ref ${b.paymentNotice.ref || '—'}) — not verified yet.` : 'Customer payment not received yet.',
      'Check the bank/cash and use Mark paid in Finance. Payment is never verified automatically.');
  }
  if (s === 'cancellation_pending') {
    add('cancel_pending', 'high', 'The order is cancelled but the provider booking is not confirmed cancelled.', 'Cancel it with the provider, then confirm the cancellation here (with any charge).');
  }
  if (MOVING.has(s) && b.status === 'CONFIRMED' && nowMs - Date.parse(lastActivity(b, rec)) > t.staleHours * 3600000) {
    add('stale', 'medium', `No update for over ${t.staleHours} h while ${STATUS[s].toLowerCase()}.`, 'Check with the driver and update the status.');
  }
  const podDone = rec.pod.received || (b.carrier && (b.carrier.pod || []).length);
  if ((s === 'delivered' || s === 'completed') && b.requireSignatures !== false && !podDone) {
    add('no_pod', 'medium', 'Proof of delivery not recorded.', 'Get the signed receipt or photo from the driver and tick Proof of delivery received.');
  }
  return out;
}

const refKey = (p, ref) => `${(p && p.type) || ''}:${(p && p.partnerId) || ''}:${String(ref || '').trim().toUpperCase()}`;
function refCounts() {
  const m = {};
  for (const d of store.listDispatches()) if (d.external && d.external.ref) m[refKey(d.provider, d.external.ref)] = (m[refKey(d.provider, d.external.ref)] || 0) + 1;
  return m;
}
/** Another order already using this provider reference, if any. */
function refTaken(provider, ref, bookingId) {
  if (!ref) return null;
  const k = refKey(provider, ref);
  const hit = store.listDispatches().find((d) => d.bookingId !== bookingId && d.external && d.external.ref && refKey(d.provider, d.external.ref) === k);
  return hit ? hit.bookingId : null;
}

function providerLabel(rec) {
  const p = rec.provider || {};
  if (!p.type) return '';
  if (p.type === 'partner') return p.name || 'Trucking partner';
  if (p.type === 'other') return p.name || 'Other provider';
  return PROVIDER_TYPES[p.type];
}

/** One queue row (costs only for owners). */
function row(b, rec, ctx) {
  const s = effectiveStatus(b, rec);
  const ex = exceptions(b, rec, ctx);
  const first = (b.vehicleHistory && b.vehicleHistory[0] && b.vehicleHistory[0].from) || (b.quote && b.quote.vehicle && b.quote.vehicle.id);
  const last = (b.destinations || [])[b.destinations.length - 1] || {};
  const out = {
    id: b.id, orderStatus: b.status, status: s, statusLabel: STATUS[s],
    customer: (b.contact && (b.contact.company || b.contact.name)) || '', contactName: b.contact ? b.contact.name : '',
    phone: b.contact ? b.contact.phone : '',
    pickupAt: b.pickupAt || b.createdAt, asap: b.schedulingMode !== 'schedule' && b.schedulingMode !== 'fullday',
    pickup: b.pickup ? b.pickup.label : '', destination: last.label || '', drops: (b.destinations || []).length,
    requestedVehicle: vehicleName(first), bookedVehicle: b.quote && b.quote.vehicle ? b.quote.vehicle.name : '',
    assignedVehicle: (b.driver && b.driver.vehicleType) || '',
    provider: providerLabel(rec), providerType: rec.provider.type || '', externalRef: rec.external.ref || '', externalUrl: rec.external.url || '',
    driver: b.driver ? b.driver.name : (b.assignedDriver || ''), plate: b.driver ? b.driver.plateNumber : '',
    price: b.quote ? b.quote.total : 0,
    paymentStatus: ctx.paymentStatus ? ctx.paymentStatus(b) : '',
    updatedAt: lastActivity(b, rec),
    exceptions: ex, overdue: ex.some((e) => e.code === 'overdue'),
    rebookedFrom: b.rebookedFrom || null, rebookedAs: b.rebookedAs || null, completedAt: b.completedAt || null
  };
  if (ctx.owner) out.providerCost = rec.external.cost == null ? null : rec.external.cost;
  return out;
}

const ACTIVE_ORDER = (b) => b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED';

/** Server-side order search for the order picker. */
function search(q, { history = false, offset = 0, limit = 20 } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  const num = digits(needle);
  const extByBooking = {};
  for (const d of store.listDispatches()) if (d.external && d.external.ref) extByBooking[d.bookingId] = d.external.ref;
  let list = store.listBookings(100000, (b) => (history ? true : ACTIVE_ORDER(b)));
  if (needle) {
    list = list.filter((b) => {
      const c = b.contact || {};
      if (b.id.toLowerCase().includes(needle) || String(b.invoiceNo || '').toLowerCase().includes(needle)) return true;
      if (String(c.name || '').toLowerCase().includes(needle) || String(c.company || '').toLowerCase().includes(needle)) return true;
      if (extByBooking[b.id] && extByBooking[b.id].toLowerCase().includes(needle)) return true;
      if (num.length >= 4 && (digits(c.phone).includes(num.replace(/^63/, '').replace(/^0/, '')))) return true;
      return false;
    });
  }
  // Active orders first, soonest pick-up first; history after, newest first.
  list.sort((a, z) => {
    const aa = ACTIVE_ORDER(a) ? 0 : 1, zz = ACTIVE_ORDER(z) ? 0 : 1;
    if (aa !== zz) return aa - zz;
    return aa === 0 ? String(a.pickupAt || a.createdAt).localeCompare(String(z.pickupAt || z.createdAt))
      : String(z.createdAt).localeCompare(String(a.createdAt));
  });
  const total = list.length;
  const page = list.slice(offset, offset + limit).map((b) => {
    const rec = recordFor(b);
    const s = effectiveStatus(b, rec);
    return { id: b.id, customer: (b.contact && (b.contact.company || b.contact.name)) || '', contactName: b.contact ? b.contact.name : '',
      vehicle: b.quote && b.quote.vehicle ? b.quote.vehicle.name : '', pickupAt: b.pickupAt || b.createdAt,
      asap: b.schedulingMode !== 'schedule' && b.schedulingMode !== 'fullday',
      orderStatus: b.status, status: s, statusLabel: STATUS[s], externalRef: rec.external.ref || '' };
  });
  return { items: page, total, nextOffset: offset + limit < total ? offset + limit : null };
}

/* Summary cards. Each is a filter on the queue. */
const CARDS = {
  pending: (r) => r.status === 'pending',
  awaiting: (r) => r.status === 'submitted' || r.status === 'awaiting_driver',
  assigned: (r) => r.status === 'driver_assigned',
  upcoming: (r, t, nowMs) => ACTIVE_STATUS(r.status) && RANK[r.status] < RANK.picked_up && Date.parse(r.pickupAt) - nowMs <= t.upcomingHours * 3600000 && Date.parse(r.pickupAt) >= nowMs - t.overdueMinutes * 60000,
  transit: (r) => ['en_route', 'at_pickup', 'picked_up', 'in_transit', 'partially_delivered', 'delivered'].includes(r.status),
  completed: (r, t, nowMs) => r.status === 'completed' && !!r.completedAt && phDay(r.completedAt) === phDay(new Date(nowMs).toISOString()),
  exceptions: (r) => r.exceptions.length > 0 && r.status !== 'completed' && r.status !== 'cancelled'
};
const phDay = (iso) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10);
function ACTIVE_STATUS(s) { return s !== 'completed' && s !== 'cancelled' && s !== 'cancellation_pending'; }

function queue(params, ctx) {
  const t = thresholds();
  const nowMs = Date.now();
  const counts = refCounts();
  const c = { ...ctx, thresholds: t, refCounts: counts, now: nowMs };
  const all = store.listBookings(100000).map((b) => row(b, recordFor(b), c));
  const summary = Object.fromEntries(Object.entries(CARDS).map(([k, f]) => [k, all.filter((r) => f(r, t, nowMs)).length]));
  let list = all;
  const p = params;
  if (p.card && CARDS[p.card]) list = list.filter((r) => CARDS[p.card](r, t, nowMs));
  else if (p.scope !== 'all') list = list.filter((r) => ACTIVE_STATUS(r.status) || r.status === 'cancellation_pending' || (Date.now() - Date.parse(r.updatedAt) < 7 * 86400000));
  if (p.status) list = list.filter((r) => r.status === p.status);
  if (p.provider) list = list.filter((r) => (p.provider === 'none' ? !r.providerType : r.providerType === p.provider));
  if (p.vehicle) { const v = norm(p.vehicle); list = list.filter((r) => norm(r.bookedVehicle) === v || norm(r.requestedVehicle) === v || norm(r.assignedVehicle) === v); }
  if (p.pay) list = list.filter((r) => r.paymentStatus === p.pay);
  if (p.from) list = list.filter((r) => String(r.pickupAt) >= new Date(p.from + 'T00:00:00+08:00').toISOString());
  if (p.to) list = list.filter((r) => String(r.pickupAt) <= new Date(p.to + 'T23:59:59+08:00').toISOString());
  if (p.q) {
    const q = String(p.q).trim().toLowerCase(); const n = digits(q);
    list = list.filter((r) => [r.id, r.customer, r.contactName, r.externalRef, r.driver, r.plate].some((x) => String(x || '').toLowerCase().includes(q))
      || (n.length >= 4 && digits(r.phone).includes(n.replace(/^63/, '').replace(/^0/, ''))));
  }
  // Urgency: problems and overdue first, then the soonest active pick-up; finished work last.
  const weight = (r) => (r.overdue ? 0 : r.exceptions.some((e) => e.level === 'high') ? 1 : ACTIVE_STATUS(r.status) ? 2 : r.status === 'cancellation_pending' ? 1 : 3);
  list.sort((a, z) => weight(a) - weight(z) || (weight(a) < 3 ? String(a.pickupAt).localeCompare(String(z.pickupAt)) : String(z.updatedAt).localeCompare(String(a.updatedAt))));
  const offset = Math.max(0, Number(p.offset) || 0), limit = Math.min(200, Math.max(1, Number(p.limit) || 50));
  return { summary, total: list.length, rows: list.slice(offset, offset + limit), nextOffset: offset + limit < list.length ? offset + limit : null, thresholds: t };
}

/** Record an audit entry and bump the version (the caller saves). */
function audit(rec, by, action, detail) {
  rec.history = [...(rec.history || []), { at: now(), by, action, detail: detail || '' }].slice(-300);
  rec.version = (rec.version || 0) + 1;
  rec.updatedAt = now();
  rec.updatedBy = by;
}
function ensureId(rec) {
  if (!rec.id) { rec.id = 'DSP-' + crypto.randomBytes(5).toString('hex').toUpperCase(); rec.createdAt = now(); }
  return rec;
}

/** Add a tracking milestone once (no duplicates of the same type and text). */
function trackOnce(b, type, text, by) {
  if ((b.trackEvents || []).some((e) => e.type === type && (e.text || '') === (text || ''))) return false;
  tracking.addEvent(b, type, { text, by });
  return true;
}

module.exports = { STATUS, FLOW, NEXT, TRACK_FOR, PROVIDER_TYPES, PROVIDER_STATUS, DEFAULT_THRESHOLDS, thresholds, setThresholds,
  apiEnabled, blank, recordFor, effectiveStatus, nextStatuses, exceptions, refKey, refTaken, refCounts, providerLabel,
  row, search, queue, audit, ensureId, trackOnce, vehicleName, ACTIVE_ORDER };
