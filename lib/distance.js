'use strict';
/*
 * Billing distance — the km a KARGADA quote is charged on.
 *
 * Transportify prices on Google Maps road distance. Google prefers the toll
 * expressways (NLEX, SCTEX, SLEX…), which are often longer in km than the
 * route OSRM (our free routing engine) picks. To charge the same km as
 * Transportify:
 *
 *   1. GOOGLE_MAPS_API_KEY set  → Google Routes API distance (exact match).
 *      Google's route is never drawn: their terms don't allow it on a
 *      non-Google map, so the map keeps the OSRM line and only the number
 *      is used.
 *   2. Otherwise                → OSRM road km, corrected from side-by-side
 *      Transportify quotes (Dec 2026, 11 trips):
 *        • other routes × DISTANCE_FACTOR (default 1.08 — Google's routes
 *          averaged ~8% longer outside the corridor below)
 *        • instead, + CORRIDOR_KM (default 32) for each leg into or out of western
 *          Bataan (Morong / Bagac), where Google routes via SCTEX/Subic:
 *          Santa Maria +33 km, Manila +35 km, Calamba +31 km.
 *   3. No routing engine at all → straight line × road factor × the same
 *      correction.
 *
 * Results are cached by rounded coordinates so the vehicle list, the quote
 * and the booking all charge the same km for the same route.
 */

const pricing = require('./pricing');

const NETWORK_TIMEOUT_MS = 8000;
const num = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const FACTOR = num(process.env.DISTANCE_FACTOR, 1.08);
const CORRIDOR_KM = num(process.env.DISTANCE_CORRIDOR_KM, 32);
const googleKey = () => process.env.GOOGLE_MAPS_API_KEY || '';
const OSRM_URL = (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');

// Western Bataan (Morong, Bagac): Google reaches it via SCTEX → Subic, a long
// detour compared with OSRM's route down the Roman/Bataan roads.
const inWestBataan = (p) => p.lat >= 14.45 && p.lat <= 14.80 && p.lng >= 120.20 && p.lng <= 120.40;
const eastOfBay = (p) => p.lng >= 120.55;

function corridorLegs(points) {
  let n = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if ((inWestBataan(a) && eastOfBay(b)) || (inWestBataan(b) && eastOfBay(a))) n++;
  }
  return n;
}

/** OSRM/estimate km → the km Transportify (Google) would charge. */
function correct(roadKm, points) {
  const legs = corridorLegs(points);
  // The corridor detour already explains the whole gap on those trips, so the
  // general factor applies only to routes without it.
  if (legs) return { km: pricing.round2(roadKm + legs * CORRIDOR_KM), note: `road ${pricing.round2(roadKm)} km + ${legs * CORRIDOR_KM} km expressway route (western Bataan)` };
  return { km: pricing.round2(roadKm * FACTOR), note: `road ${pricing.round2(roadKm)} km × ${FACTOR}` };
}

const cache = new Map();
const CACHE_MS = 6 * 3600 * 1000;
const keyOf = (points) => points.map((p) => Number(p.lat).toFixed(4) + ',' + Number(p.lng).toFixed(4)).join(';');

async function timed(url, options = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), NETWORK_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: ctl.signal, headers: { 'User-Agent': 'KARGADA/1.0 (logistics booking platform)', ...(options.headers || {}) } });
  } finally { clearTimeout(t); }
}

async function osrm(points) {
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const r = await timed(`${OSRM_URL}/route/v1/driving/${coords}?overview=full&geometries=geojson`);
  if (!r.ok) throw new Error('osrm ' + r.status);
  const route = ((await r.json()).routes || [])[0];
  if (!route) throw new Error('osrm: no route');
  return {
    km: route.distance / 1000,
    min: Math.round(route.duration / 60),
    geometry: route.geometry ? route.geometry.coordinates.map((c) => [c[1], c[0]]) : null
  };
}

async function google(points) {
  const ll = (p) => ({ location: { latLng: { latitude: Number(p.lat), longitude: Number(p.lng) } } });
  const body = {
    origin: ll(points[0]),
    destination: ll(points[points.length - 1]),
    intermediates: points.slice(1, -1).map(ll),
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_UNAWARE',
    regionCode: 'PH'
  };
  const r = await timed('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': googleKey(), 'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration' },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('google routes ' + r.status);
  const route = ((await r.json()).routes || [])[0];
  if (!route || !route.distanceMeters) throw new Error('google routes: no route');
  return { km: route.distanceMeters / 1000, min: Math.round(parseInt(route.duration, 10) / 60) || null };
}

/**
 * { distanceKm (billed), roadKm (map route), durationMin, geometry, provider, billing }
 * provider: 'google' | 'osrm' | 'estimate'
 */
async function route(points) {
  const key = keyOf(points);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  let road = null;
  try { road = await osrm(points); } catch (e) { /* fall back below */ }
  const roadKm = road ? road.km : pricing.estimateRouteKm(points);

  let data = null;
  if (googleKey()) {
    try {
      const g = await google(points);
      data = { distanceKm: pricing.round2(g.km), roadKm: pricing.round2(roadKm), durationMin: g.min || (road && road.min) || pricing.estimateDurationMin(g.km),
        geometry: road ? road.geometry : points.map((p) => [p.lat, p.lng]), provider: 'google', billing: 'Google Maps road distance (same source as Transportify)' };
    } catch (e) { console.warn('[distance] Google Routes failed, using corrected OSRM:', e.message); }
  }
  if (!data) {
    const c = correct(roadKm, points);
    data = { distanceKm: c.km, roadKm: pricing.round2(roadKm), durationMin: road ? road.min : pricing.estimateDurationMin(c.km),
      geometry: road ? road.geometry : points.map((p) => [p.lat, p.lng]), provider: road ? 'osrm' : 'estimate', billing: c.note };
  }
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return data;
}

module.exports = { route, correct, corridorLegs, FACTOR, CORRIDOR_KM, googleConfigured: () => Boolean(googleKey()) };
