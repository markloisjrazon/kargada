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

module.exports = { configured, ratesForFleet };
