'use strict';
/*
 * A made-up order for test emails and the demo tracking page. Never saved,
 * never linked to a customer. The demo truck moves along the route as time
 * passes, so the tracking page looks alive on every refresh.
 */
const DEMO_TOKEN = 'kargada-demo-tracking-0001';
const DEMO_REF = 'KG-DEMO-0001';

const PICKUP = { label: 'Santa Maria, Bulacan', lat: 14.81862, lng: 120.95995 };
const STOPS = [
  { label: 'Novaliches, Quezon City', lat: 14.72018, lng: 121.03812 },
  { label: 'Fairview, Quezon City', lat: 14.73421, lng: 121.05971 }
];
const STAGE_OF = { order_created: 0, booking_confirmed: 0, dispatch_submitted: 0, booking_rebooked: 0, booking_cancelled: 0,
  driver_assigned: 1, driver_changed: 1, vehicle_changed: 1, pickup_reminder: 1, payment_verified: 1,
  cargo_picked_up: 2, in_transit: 3, partial_delivery: 3, delivery_delayed: 3, delivery_completed: 4 };

const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const lerp = (a, b, t) => ({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });

/** The demo order as it would look right after `event` (default: on the road). */
function booking(event = 'in_transit') {
  const stage = STAGE_OF[event] == null ? 3 : STAGE_OF[event];
  const b = {
    id: DEMO_REF, demo: true, status: stage === 4 ? 'COMPLETED' : stage >= 1 ? 'CONFIRMED' : 'PENDING',
    schedulingMode: 'schedule', createdAt: ago(240), pickupAt: stage >= 2 ? ago(75) : new Date(Date.now() + 2 * 3600e3).toISOString(),
    contact: { name: 'Juan Dela Cruz', company: 'Sample Trading Co.' },
    pickup: PICKUP, destinations: STOPS,
    quote: { total: 13575, vehicle: { name: 'Open Truck 21ft' } }, paymentMethod: 'bank', paidAt: stage >= 1 ? ago(200) : null,
    trackToken: DEMO_TOKEN, trackEvents: []
  };
  if (event === 'booking_cancelled') { b.status = 'CANCELLED'; b.cancelledAt = ago(5); b.cancelReason = 'Requested by customer'; b.paidAt = null; return b; }
  if (stage >= 1) {
    b.confirmedAt = ago(180);
    b.driver = { name: 'Melboy C. Gaitera', plateNumber: 'NKR 8980', vehicleType: 'Open Truck 21ft' };
  }
  const ev = (type, min, place = '') => b.trackEvents.push({ type, at: ago(min), by: 'driver', place });
  if (stage >= 2) { ev('ON_THE_WAY', 150); ev('AT_PICKUP', 95, 'Santa Maria, Bulacan'); ev('PICKED_UP', 80, 'Santa Maria, Bulacan'); }
  if (stage >= 3) ev('IN_TRANSIT', 70);
  if (event === 'partial_delivery') ev('ARRIVED', 10, 'Novaliches, Quezon City');
  if (stage === 4) { ev('ARRIVED', 25, 'Fairview, Quezon City'); ev('DELIVERED', 8, 'Fairview, Quezon City'); b.completedAt = ago(8); }
  if (stage === 2 || stage === 3) {
    // Truck position: loops along pick-up → first drop-off every 40 minutes.
    const t = stage === 2 ? 0.08 : 0.15 + ((Date.now() / 60000) % 40) / 40 * 0.8;
    const steps = 24; const trail = [];
    for (let i = 0; i <= steps; i++) { const p = lerp(PICKUP, STOPS[0], (t * i) / steps); trail.push({ lat: p.lat, lng: p.lng, at: ago(70 - i) }); }
    const pos = trail[trail.length - 1];
    b.position = { lat: pos.lat, lng: pos.lng, at: new Date().toISOString(), heading: 135, speed: 42 };
    b.trail = trail;
  }
  return b;
}

module.exports = { DEMO_TOKEN, DEMO_REF, booking, STAGE_OF };
