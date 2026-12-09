'use strict';

/* ===================================================================
   Transportify (Deliveree) rates
   Uses the public API v10 to get, for a given pick-up and drop-offs,
   the fare and road distance of every vehicle type. Each KARGADA vehicle
   is matched to one Transportify vehicle type.

   Environment (Railway → Variables):
     TRANSPORTIFY_API_KEY       API key from the Transportify API dashboard
     TRANSPORTIFY_API_BASE      default https://api.sandbox.deliveree.com
                                (use https://api.deliveree.com when live)
     TRANSPORTIFY_VEHICLE_MAP   optional JSON, KARGADA id → Transportify
                                vehicle_type_id, e.g. {"wing_van_32": 123}

   Without a key, or if the API fails, callers fall back to KARGADA's own
   rate card. A quote is never blocked by this service.
   Docs: https://developers.deliveree.com/
   =================================================================== */

const TIMEOUT_MS = 8000;
const TYPES_TTL_MS = 6 * 3600 * 1000;
const QUOTE_TTL_MS = 10 * 60 * 1000;

let typesCache = { at: 0, data: null };
const quoteCache = new Map();

const apiKey = () => process.env.TRANSPORTIFY_API_KEY || '';
const baseUrl = () => (process.env.TRANSPORTIFY_API_BASE || 'https://api.sandbox.deliveree.com').replace(/\/+$/, '');
const configured = () => !!apiKey();

async function call(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(baseUrl() + path, {
      ...options,
      signal: controller.signal,
      headers: {
        // The docs show the key in "Authorization" and mention "Api-Key"; send both.
        Authorization: apiKey(),
        'Api-Key': apiKey(),
        'Accept-Language': 'en',
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Transportify ${res.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function vehicleTypes() {
  if (typesCache.data && Date.now() - typesCache.at < TYPES_TTL_MS) return typesCache.data;
  const json = await call('/public_api/v10/vehicle_types');
  const data = Array.isArray(json.data) ? json.data : [];
  typesCache = { at: Date.now(), data };
  return data;
}

function vehicleMap() {
  try {
    return JSON.parse(process.env.TRANSPORTIFY_VEHICLE_MAP || '{}') || {};
  } catch (err) {
    console.warn('[transportify] TRANSPORTIFY_VEHICLE_MAP is not valid JSON; ignoring it');
    return {};
  }
}

/**
 * Picks the Transportify type for a KARGADA vehicle: the explicit map wins,
 * otherwise the smallest type whose payload covers the vehicle's capacity.
 */
function matchType(vehicle, types, quoted) {
  const forced = vehicleMap()[vehicle.id];
  if (forced != null) return types.find((t) => String(t.id) === String(forced)) || null;
  const candidates = types
    .filter((t) => quoted.has(String(t.id)) && Number(t.cargo_weight) > 0)
    .sort((a, b) => Number(a.cargo_weight) - Number(b.cargo_weight));
  return candidates.find((t) => Number(t.cargo_weight) >= vehicle.capacityKg) || null;
}

const isPeso = (c) => /₱|php/i.test(String(c || ''));

function cacheKey(points, timeType, pickupAt) {
  const pts = points.map((p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`).join('|');
  const slot = timeType === 'schedule' ? String(pickupAt || '').slice(0, 16) : 'now';
  return `${pts}#${timeType}#${slot}`;
}

/**
 * Returns { [kargadaVehicleId]: { amount, distanceKm, typeId, typeName } } for
 * every vehicle Transportify could price, or null if the service is off or
 * failed.
 */
async function ratesForFleet(fleetList, points, { schedulingMode, pickupAt } = {}) {
  if (!configured() || !Array.isArray(points) || points.length < 2) return null;
  if (typeof fetch !== 'function') return null;

  // Transportify only accepts scheduled pick-ups at least 2 hours out.
  let timeType = schedulingMode === 'schedule' ? 'schedule' : 'now';
  if (timeType === 'schedule' && new Date(pickupAt).getTime() - Date.now() < 2 * 3600 * 1000) timeType = 'now';

  const key = cacheKey(points, timeType, pickupAt);
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.data;

  try {
    const body = {
      time_type: timeType,
      locations: points.map((p) => ({
        address: String(p.label || p.name || `${p.lat}, ${p.lng}`),
        latitude: Number(p.lat),
        longitude: Number(p.lng)
      }))
    };
    if (timeType === 'schedule') body.pickup_time = new Date(pickupAt).toISOString();

    const [types, quote] = await Promise.all([
      vehicleTypes(),
      call('/public_api/v10/deliveries/get_quote', { method: 'POST', body: JSON.stringify(body) })
    ]);

    const byType = new Map();
    for (const q of quote.data || []) {
      if (!isPeso(q.currency)) continue;    // never mix currencies into a peso invoice
      byType.set(String(q.vehicle_type_id), q);
    }
    if (!byType.size) {
      console.warn('[transportify] quote returned no peso rates; using KARGADA rate card');
      return null;
    }

    const out = {};
    for (const v of fleetList) {
      const t = matchType(v, types, byType);
      const q = t && byType.get(String(t.id));
      if (!q) continue;
      out[v.id] = {
        amount: Math.round(Number(q.total_fees) * 100) / 100,
        distanceKm: Number(q.total_distance) || null,
        typeId: t.id,
        typeName: t.name
      };
    }
    quoteCache.set(key, { at: Date.now(), data: out });
    if (quoteCache.size > 500) quoteCache.delete(quoteCache.keys().next().value);
    return out;
  } catch (err) {
    console.warn('[transportify] falling back to KARGADA rate card:', err.message);
    return null;
  }
}

// ------------------------------------------------------------------
// Dispatch, status, tracking (API v10 — developers.deliveree.com)
// ------------------------------------------------------------------
const env = () => (/sandbox/.test(baseUrl()) ? 'sandbox' : 'production');

/** Deliveree booking status → what it means for a KARGADA order. */
const STATUS = {
  locating_driver: 'SEARCHING',
  driver_accept_booking: 'CONFIRMED',
  delivery_in_progress: 'IN_TRANSIT',
  delivery_complete: 'COMPLETED',
  delivery_completed: 'COMPLETED',     // the docs' sample response uses this spelling
  canceled: 'CANCELLED',
  cancelled: 'CANCELLED',
  locating_driver_timeout: 'TIMEOUT'
};

const intlPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  if (/^9\d{9}$/.test(d)) return '+63' + d;
  if (/^09\d{9}$/.test(d)) return '+63' + d.slice(1);
  if (/^639\d{9}$/.test(d)) return '+' + d;
  return p ? String(p) : '';
};

let extrasCache = new Map();   // vehicle_type_id → { at, data }
async function extraServices(vehicleTypeId, timeType = 'now') {
  const k = vehicleTypeId + '|' + timeType;
  const hit = extrasCache.get(k);
  if (hit && Date.now() - hit.at < TYPES_TTL_MS) return hit.data;
  const json = await call(`/public_api/v10/vehicle_types/${encodeURIComponent(vehicleTypeId)}/extra_services?time_type=${timeType}`);
  const data = Array.isArray(json.data) ? json.data : [];
  extrasCache.set(k, { at: Date.now(), data });
  return data;
}

function extraMap() {
  try { return JSON.parse(process.env.TRANSPORTIFY_EXTRA_MAP || '{}') || {}; }
  catch (e) { console.warn('[transportify] TRANSPORTIFY_EXTRA_MAP is not valid JSON; ignoring it'); return {}; }
}

/** KARGADA add-on services → Deliveree extra services (explicit map, else by name). */
function mapExtras(services, available) {
  const map = extraMap();
  const out = [];
  for (const s of services || []) {
    if (s.id === 'std_service' || s.id === 'extra_helper1') continue;   // included in the fare
    let id = map[s.id];
    if (id == null) {
      const words = String(s.name || '').toLowerCase().replace(/^(1st|2nd|3rd)\s+/, '');
      const hit = available.find((x) => String(x.name || '').toLowerCase().includes(words.split(' ').slice(-1)[0]) &&
        (words.includes('helper') ? /helper/i.test(x.name) : true) && x.pricing_method !== 'by_options');
      id = hit && hit.id;
    }
    if (id != null) out.push({ extra_requirement_id: Number(id), selected_amount: 1 });
  }
  return out;
}

/** Pick the Deliveree vehicle type for a KARGADA booking (stored quote type, map, or capacity match). */
async function typeForBooking(b) {
  const q = b.quote || {};
  if (q.carrierTypeId) return { id: q.carrierTypeId };
  const forced = vehicleMap()[q.vehicle && q.vehicle.id];
  if (forced != null) return { id: Number(forced) };
  const types = await vehicleTypes();
  const cap = (q.vehicle && q.vehicle.capacityKg) || 0;
  const t = types.filter((x) => Number(x.cargo_weight) >= cap).sort((a, z) => a.cargo_weight - z.cargo_weight)[0];
  if (!t) throw new Error('No Transportify vehicle type fits this truck. Set TRANSPORTIFY_VEHICLE_MAP.');
  return t;
}

/**
 * Create the Deliveree booking for a KARGADA order. Returns
 * { id, typeId, typeName, request } — throws with Deliveree's message on error.
 */
async function createDelivery(b, opts = {}) {
  if (!configured()) throw new Error('Transportify is not connected yet (TRANSPORTIFY_API_KEY is not set).');
  if (b.interisland) throw new Error('Interisland orders are not sent to Transportify.');
  const stops = b.destinations || [];
  if (stops.length + 1 > 15) throw new Error('Transportify allows up to 15 locations (1 pick-up + 14 drop-offs).');
  const c = b.contact || {}, r = b.recipient || {};
  let timeType = b.schedulingMode === 'schedule' ? 'schedule' : 'now';
  if (timeType === 'schedule' && Date.parse(b.pickupAt) - Date.now() < 2 * 3600e3) timeType = 'now';
  const type = await typeForBooking(b);
  let extras = [];
  try { extras = mapExtras((b.quote && b.quote.services) || [], await extraServices(type.id, timeType)); }
  catch (e) { console.warn('[transportify] extra services unavailable:', e.message); }
  const payer = (process.env.TRANSPORTIFY_PAYMENT_TYPE || 'credit').toLowerCase();
  const loc = (p, i) => ({
    address: String(p.label || p.name || `${p.lat}, ${p.lng}`).slice(0, 250),
    latitude: Number(p.lat), longitude: Number(p.lng),
    recipient_name: String(p.contactName || (i === 0 ? (c.name || 'Sender') : (r.name || c.name || 'Recipient'))).slice(0, 80),
    recipient_phone: intlPhone(p.contactPhone || (i === 0 ? c.phone : (r.phone || c.phone))),
    note: [p.details, i === 0 ? b.notes : p.notes].filter(Boolean).join(' · ').slice(0, 250),
    is_payer: payer === 'cash' ? i === (Number(b.payer) || 0) : false
  });
  const body = {
    vehicle_type_id: Number(type.id),
    time_type: timeType,
    job_order_number: b.id,
    note: String(b.notes || '').slice(0, 250),
    allow_parking_fees: process.env.TRANSPORTIFY_ALLOW_PARKING !== 'false',
    allow_tolls_fees: process.env.TRANSPORTIFY_ALLOW_TOLLS !== 'false',
    allow_waiting_time_fees: process.env.TRANSPORTIFY_ALLOW_WAITING === 'true',
    require_signatures: b.requireSignatures != null ? b.requireSignatures !== false : process.env.TRANSPORTIFY_REQUIRE_SIGNATURES !== 'false',
    locations: [b.pickup, ...stops].map(loc),
    extra_services: extras
  };
  if (payer === 'cash' || payer === 'credit') body.booking_payment_type = payer;
  if (process.env.TRANSPORTIFY_CUSTOMER_ID) body.customer_id = Number(process.env.TRANSPORTIFY_CUSTOMER_ID);
  if (timeType === 'schedule') body.pickup_time = new Date(b.pickupAt).toISOString();
  if (opts.dryRun) return { request: body };
  const res = await call('/public_api/v10/deliveries', { method: 'POST', body: JSON.stringify(body) });
  const id = res.booking_id || res.id || (res.data && (res.data.booking_id || res.data.id));
  if (!id) throw new Error('Transportify did not return a booking id.');
  return { id, typeId: type.id, typeName: type.name || null, request: body };
}

/** Delivery details (status, driver, GPS, POD, actual fees). */
async function getDelivery(id) {
  const json = await call(`/public_api/v10/deliveries/${encodeURIComponent(id)}`);
  return json.data && json.data.id ? json.data : json;
}

/** Cancel (free before a driver accepts, or within 5 minutes before pick-up). */
async function cancelDelivery(id) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(baseUrl() + `/public_api/v10/deliveries/${encodeURIComponent(id)}/cancel`, {
      method: 'POST', signal: controller.signal,
      headers: { Authorization: apiKey(), 'Api-Key': apiKey(), 'Accept-Language': 'en', Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`Transportify ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return true;
  } finally { clearTimeout(timer); }
}

async function userProfile() { return call('/public_api/v10/customers/user_profile', { method: 'POST', body: '{}' }); }

/** Normalise a delivery into what KARGADA stores on the order (admin-side). */
function summarize(d) {
  const drv = d.driver || null;
  const plate = d.vehicle && (d.vehicle.plate_number || (d.vehicle.vehicle_attributes && d.vehicle.vehicle_attributes.plate_number));
  const locs = Array.isArray(d.locations) ? d.locations : [];
  const pod = [];
  for (const l of locs) {
    for (const p of [...(l.proof_of_delivery_photos || []), ...(l.pod_photos || [])]) if (p && p.image_url) pod.push({ type: p.photo_type || 'pod', name: p.photo_name || '', url: p.image_url });
    if (l.signature_url) pod.push({ type: 'signature', name: 'Signature — ' + (l.name || ''), url: l.signature_url });
  }
  const fees = ['parking_fees', 'tolls_fees', 'waiting_time_fees'].reduce((t, k) => t + locs.reduce((a, l) => a + (Number(l[k]) || 0), 0), 0);
  return {
    status: d.status || null,
    kargadaStatus: STATUS[d.status] || null,
    fee: Number(d.total_fees) || null,
    currency: d.currency || null,
    reimbursements: Math.round(fees * 100) / 100,
    pod,
    trackingUrl: d.tracking_url || null,
    driver: drv ? { id: drv.id, name: drv.name || '', phone: drv.phone || '', imageUrl: drv.driver_image_url || null,
      lat: Number(drv.last_known_position_lat) || null, lng: Number(drv.last_known_position_lng) || null } : null,
    plate: plate || null,
    vehicleType: (d.vehicle_type_info && d.vehicle_type_info.name) || d.vehicle_type_name || null,
    etaToPickupSec: d.eta_from_driver_to_pickup == null ? null : Number(d.eta_from_driver_to_pickup),
    completedAt: d.completed_at || null,
    locations: locs.map((l) => ({ name: l.name, status: l.delivery_status || null, arrivedAt: l.arrived_at || null, leftAt: l.leaved_at || null,
      failedReason: l.failed_delivery_reason || '', trackingUrl: l.tracking_sharing || null }))
  };
}

module.exports = { configured, ratesForFleet, env, STATUS, vehicleTypes, extraServices, createDelivery, getDelivery, cancelDelivery,
  userProfile, summarize, intlPhone, baseUrl };
