'use strict';
/*
 * Carrier dispatch — keeps a KARGADA order in step with its Transportify
 * (Deliveree API v10) booking.
 *
 *   dispatch()  POST /deliveries                → order.carrier.id
 *   webhook     Transportify → /api/webhooks/transportify (status changes)
 *   sync()      GET  /deliveries/{id}           → status, driver, GPS, POD, fees
 *   cancel()    POST /deliveries/{id}/cancel    (when the order is cancelled)
 *
 * Status mapping:
 *   locating_driver          → order stays "Finding a driver"
 *   driver_accept_booking    → order CONFIRMED with the Transportify driver + plate
 *   delivery_in_progress     → tracking "Cargo picked up" / "In transit"
 *   delivery_complete(d)     → order COMPLETED
 *   canceled / locating_driver_timeout → admin alerted to re-dispatch (order kept open)
 * The driver's last known position feeds KARGADA's live tracking map.
 */
const store = require('./store');
const tracking = require('./tracking');
const tf = require('./transportify');

const ACTIVE = new Set(['locating_driver', 'driver_accept_booking', 'delivery_in_progress']);
let hooks = { onConfirmed: () => {}, alert: () => {} };
const setHooks = (h) => { hooks = { ...hooks, ...h }; };

const now = () => new Date().toISOString();
const local9 = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d; };

async function dispatch(bookingId, by) {
  const b = store.getBooking(bookingId);
  if (!b) throw new Error('Order not found');
  if (b.status === 'CANCELLED' || b.status === 'COMPLETED') throw new Error('This order is closed.');
  if (b.carrier && b.carrier.id && ACTIVE.has(b.carrier.status)) throw new Error(`Already sent to Transportify (#${b.carrier.id}).`);
  const r = await tf.createDelivery(b);
  const carrier = { provider: 'transportify', env: tf.env(), id: r.id, typeId: r.typeId, typeName: r.typeName,
    status: 'locating_driver', dispatchedAt: now(), dispatchedBy: by || 'system', history: [...((b.carrier && b.carrier.history) || [])] };
  if (b.carrier && b.carrier.id) carrier.history.push({ id: b.carrier.id, status: b.carrier.status, at: now() });
  store.updateBooking(b.id, { carrier });
  tracking.addEvent(store.getBooking(b.id), 'NOTE', { text: 'Booking sent to our trucking partner — finding the nearest driver.', by: 'system' });
  return store.getBooking(b.id).carrier;
}

/** Apply a Deliveree delivery object to the KARGADA order. */
function apply(bookingId, delivery) {
  let b = store.getBooking(bookingId);
  if (!b || !b.carrier) return null;
  const s = tf.summarize(delivery);
  const prev = b.carrier.status;
  const carrier = { ...b.carrier, status: s.status || prev, fee: s.fee || b.carrier.fee || null, currency: s.currency || b.carrier.currency,
    reimbursements: s.reimbursements, trackingUrl: s.trackingUrl || b.carrier.trackingUrl || null, driver: s.driver || b.carrier.driver || null,
    plate: s.plate || b.carrier.plate || null, vehicleType: s.vehicleType || b.carrier.vehicleType || null, pod: s.pod.length ? s.pod : (b.carrier.pod || []),
    locations: s.locations, etaToPickupSec: s.etaToPickupSec, lastSync: now() };
  const patch = { carrier };
  const kStatus = s.kargadaStatus;

  // Driver accepted → the order is confirmed with the partner's driver.
  if ((kStatus === 'CONFIRMED' || kStatus === 'IN_TRANSIT' || kStatus === 'COMPLETED') && s.driver &&
      (b.status === 'SEARCHING' || b.status === 'PENDING')) {
    Object.assign(patch, {
      status: 'CONFIRMED', confirmedAt: now(), confirmedBy: 'transportify',
      assignedDriver: s.driver.name,
      driver: { name: s.driver.name, phone: local9(s.driver.phone), vehicleType: s.vehicleType || carrier.typeName || (b.quote && b.quote.vehicle && b.quote.vehicle.name) || '',
        plateNumber: s.plate || '', source: 'transportify', addedAt: now(), addedBy: 'transportify', updatedAt: now(), updatedBy: 'transportify' }
    });
  }
  store.updateBooking(b.id, patch);
  b = store.getBooking(b.id);
  if (patch.status === 'CONFIRMED') hooks.onConfirmed(b);

  const had = (t) => (b.trackEvents || []).some((e) => e.type === t);
  if (kStatus === 'IN_TRANSIT' && !had('PICKED_UP')) tracking.addEvent(b, 'PICKED_UP', { by: 'transportify' });
  const last = s.locations[s.locations.length - 1];
  if (last && last.arrivedAt && !had('ARRIVED') && b.status !== 'COMPLETED') tracking.addEvent(store.getBooking(b.id), 'ARRIVED', { by: 'transportify' });

  // Live position from the partner's driver app.
  b = store.getBooking(b.id);
  if (b.status === 'CONFIRMED' && s.driver && s.driver.lat && s.driver.lng) {
    try { tracking.recordPosition(b, { lat: s.driver.lat, lng: s.driver.lng }); } catch (e) { /* outside PH / bad fix */ }
  }

  b = store.getBooking(b.id);
  if (kStatus === 'COMPLETED' && b.status !== 'COMPLETED' && b.status !== 'CANCELLED') {
    store.updateBooking(b.id, { status: 'COMPLETED', completedAt: s.completedAt || now() });
  }
  if ((kStatus === 'CANCELLED' || kStatus === 'TIMEOUT') && prev !== s.status && b.status !== 'CANCELLED') {
    hooks.alert(b, kStatus === 'TIMEOUT'
      ? 'Transportify could not find a driver in time. Re-send it or assign a partner driver.'
      : 'Transportify cancelled this booking. Re-send it or assign a partner driver.');
  }
  return store.getBooking(b.id);
}

async function sync(bookingId) {
  const b = store.getBooking(bookingId);
  if (!b || !b.carrier || !b.carrier.id) throw new Error('This order was not sent to Transportify.');
  return apply(b.id, await tf.getDelivery(b.carrier.id));
}

async function cancel(bookingId) {
  const b = store.getBooking(bookingId);
  if (!b || !b.carrier || !b.carrier.id || !ACTIVE.has(b.carrier.status)) return false;
  try {
    await tf.cancelDelivery(b.carrier.id);
    store.updateBooking(b.id, { carrier: { ...b.carrier, status: 'canceled', cancelledAt: now() } });
    return true;
  } catch (e) {
    store.updateBooking(b.id, { carrier: { ...b.carrier, cancelError: e.message, cancelTriedAt: now() } });
    hooks.alert(store.getBooking(b.id), 'Could not cancel on Transportify: ' + e.message + ' — cancel it in the Transportify dashboard.');
    return false;
  }
}

/** Find the KARGADA order for a Deliveree id (webhook). */
const byCarrierId = (id) => store.listBookings(100000, (b) => b.carrier && String(b.carrier.id) === String(id))[0] || null;

/** Webhook body → delivery id (payload format isn't fixed in the docs, so accept the common shapes). */
function webhookId(body) {
  const d = body || {};
  return d.booking_id || d.id || (d.data && (d.data.booking_id || d.data.id)) || (d.delivery && d.delivery.id) || (d.booking && d.booking.id) || null;
}

// Poll active bookings as a safety net (webhooks are primary).
let timer = null;
function startPolling(everyMs = 60000) {
  if (timer || !tf.configured()) return;
  timer = setInterval(async () => {
    const active = store.listBookings(500, (b) => b.carrier && b.carrier.id && ACTIVE.has(b.carrier.status) && b.status !== 'CANCELLED');
    for (const b of active.slice(0, 20)) {
      try { await sync(b.id); } catch (e) { console.warn('[carrier] sync', b.id, e.message); }
    }
  }, everyMs);
  if (timer.unref) timer.unref();
}

module.exports = { dispatch, apply, sync, cancel, byCarrierId, webhookId, startPolling, setHooks, ACTIVE };
