'use strict';

/* ===================================================================
   KARGADA rate card — calibrated to match Transportify and Lalamove.

   Fares use the Lalamove-style tiered model: a flat base fare plus a
   per-kilometre rate that can change across distance bands. `addStop`
   is the fee per additional drop-off. Rates are based on the published
   Philippine "regular delivery" fleet prices of Lalamove (Metro Manila)
   and Transportify; both carriers apply dynamic pricing in their apps,
   so these are indicative and matched as closely as a fixed card can.

   A precomputed fare table (distance grid × every vehicle) is generated
   and persisted to the database for fast, consistent lookups — the quote
   endpoint reads the table instead of recomputing on every request.
   =================================================================== */

const INF = Infinity;

// base: flat base fare (PHP). tiers: perKm applied to the km within each
// band, cumulative (first band from 0). addStop: per extra drop-off.
const RATE_CARD = {
  // Calibrated to Transportify's live price calculator (Dec 2026): each line
  // reproduces Transportify's Manila → San Fernando, Pampanga (75 km) quote,
  // with Transportify's published base fare. The wing vans also reproduce the
  // 16.95 km quotes. KARGADA's markup (default 15%) is added on top.
  sedan:         { base: 140,   tiers: [{ to: INF, perKm: 23.18 }],  addStop: 50 },   // ₱1,878 @75
  mpv_suv:       { base: 180,   tiers: [{ to: INF, perKm: 28.92 }],  addStop: 50 },   // ₱2,349 @75
  light_van:     { base: 380,   tiers: [{ to: INF, perKm: 27.58 }],  addStop: 60 },   // ₱2,448 @75
  small_pickup:  { base: 500,   tiers: [{ to: INF, perKm: 39.50 }],  addStop: 60 },   // ₱3,462 @75
  l300_van:      { base: 430,   tiers: [{ to: INF, perKm: 29.85 }],  addStop: 60 },   // ₱2,668 @75
  closed_van_4w: { base: 1800,  tiers: [{ to: INF, perKm: 51.25 }],  addStop: 150 },  // ₱5,643 @75
  open_truck_10: { base: 2000,  tiers: [{ to: INF, perKm: 66.94 }],  addStop: 150 },  // ₱7,020 @75
  closed_van_6w: { base: 3100,  tiers: [{ to: INF, perKm: 70.40 }],  addStop: 300 },  // ₱8,380 @75 (5,000 kg)
  open_truck_21: { base: 4800,  tiers: [{ to: INF, perKm: 95.58 }],  addStop: 300 },  // ₱11,968 @75
  fwd_truck_6w:  { base: 4450,  tiers: [{ to: INF, perKm: 71.07 }],  addStop: 300 },  // ₱9,780 @75
  wing_van_32:   { base: 7141,  tiers: [{ to: INF, perKm: 106.24 }], addStop: 800 },  // ₱8,941 @16.95, ₱15,108 @75
  wing_van_40:   { base: 12033, tiers: [{ to: INF, perKm: 179.00 }], addStop: 800 }   // ₱15,065 @16.95
};

// Factory defaults, kept so the admin can reset a vehicle.
const cloneCard = (c) => ({ base: c.base, addStop: c.addStop, tiers: c.tiers.map((t) => ({ to: t.to, perKm: t.perKm })) });
const DEFAULTS = Object.fromEntries(Object.entries(RATE_CARD).map(([id, c]) => [id, cloneCard(c)]));

// KARGADA's markup on top of the carrier rate card, in percent (0 = same as carrier).
// Default 15%; the admin can change it on the Rates page (or KARGADA_MARKUP_PCT).
const envMarkup = Number(process.env.KARGADA_MARKUP_PCT);
const DEFAULT_MARKUP = Number.isFinite(envMarkup) && envMarkup >= 0 ? envMarkup : 15;
let MARKUP_PCT = DEFAULT_MARKUP;

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Base + distance fare for a vehicle over `km`, from the tiered card. */
function computeFare(vehicleId, km) {
  const cost = carrierFare(vehicleId, km);
  return cost == null ? null : round2(cost * (1 + MARKUP_PCT / 100));
}

/** What the carrier charges (rate card only, no KARGADA markup). */
function carrierFare(vehicleId, km) {
  const card = RATE_CARD[vehicleId];
  if (!card) return null;
  let fare = card.base;
  let prev = 0;
  for (const tier of card.tiers) {
    const span = Math.max(0, Math.min(km, tier.to) - prev);
    fare += span * tier.perKm;
    prev = tier.to;
    if (km <= tier.to) break;
  }
  return round2(fare);
}

const addStopFee = (vehicleId) => (RATE_CARD[vehicleId] ? round2(RATE_CARD[vehicleId].addStop * (1 + MARKUP_PCT / 100)) : 0);

// ------------------------------------------------------ admin overrides --
const toJson = (card) => ({ base: card.base, addStop: card.addStop,
  tiers: card.tiers.map((t) => ({ to: t.to === INF ? null : t.to, perKm: t.perKm })) });
const fromJson = (c) => ({ base: Number(c.base), addStop: Number(c.addStop),
  tiers: c.tiers.map((t) => ({ to: t.to == null ? INF : Number(t.to), perKm: Number(t.perKm) })) });

/** Validate an admin-supplied card; returns an error string or null. */
function checkCard(c) {
  const num = (v) => typeof v === 'number' ? v : Number(v);
  if (!c || !Array.isArray(c.tiers) || !c.tiers.length || c.tiers.length > 4) return 'needs 1–4 distance bands';
  if (!(num(c.base) >= 0 && num(c.base) <= 200000)) return 'base fare must be 0–200,000';
  if (!(num(c.addStop) >= 0 && num(c.addStop) <= 20000)) return 'extra-stop fee must be 0–20,000';
  let prev = 0;
  for (let i = 0; i < c.tiers.length; i++) {
    const t = c.tiers[i];
    const last = i === c.tiers.length - 1;
    if (!(num(t.perKm) >= 0 && num(t.perKm) <= 5000)) return 'per-km rate must be 0–5,000';
    if (last) { if (t.to != null) return 'last band must have no upper limit'; }
    else if (!(num(t.to) > prev && num(t.to) < 2000)) return 'band limits must increase';
    prev = num(t.to);
  }
  return null;
}

/** Replace the live rate card (and markup). `cards` is { id: jsonCard } for overridden vehicles. */
function applySettings(settings) {
  const cards = (settings && settings.cards) || {};
  for (const id of Object.keys(DEFAULTS)) {
    RATE_CARD[id] = cards[id] && !checkCard(cards[id]) ? fromJson(cards[id]) : cloneCard(DEFAULTS[id]);
  }
  const raw = settings ? settings.markupPct : undefined;
  const m = Number(raw);
  MARKUP_PCT = raw != null && raw !== '' && Number.isFinite(m) && m >= 0 && m <= 300 ? m : DEFAULT_MARKUP;
  TABLE = null;
}

function settingsView() {
  return {
    markupPct: MARKUP_PCT,
    vehicles: Object.keys(DEFAULTS).map((id) => ({ id, card: toJson(RATE_CARD[id]), defaults: toJson(DEFAULTS[id]),
      custom: JSON.stringify(toJson(RATE_CARD[id])) !== JSON.stringify(toJson(DEFAULTS[id])) }))
  };
}

/** Fingerprint of the live card + markup, so a stale saved table is never reused. */
function fingerprint() {
  const src = JSON.stringify({ m: MARKUP_PCT, c: Object.fromEntries(Object.entries(RATE_CARD).map(([k, v]) => [k, toJson(v)])) });
  return require('crypto').createHash('sha1').update(src).digest('hex').slice(0, 16);
}

/**
 * Realistic travel-time estimate, used only when a routing engine (OSRM)
 * can't give a real duration. Philippine city traffic is slow for short
 * trips and faster on long inter-city runs, so average speed rises with
 * distance. A pickup/handling buffer is added. This mirrors the ETA range
 * Transportify and Lalamove show (they use live routing for the exact
 * figure; so does KARGADA when OSRM is reachable).
 */
function estimateDurationMin(km) {
  const d = Math.max(0, Number(km) || 0);
  // Average km/h: ~16 for short city hops, approaching ~48 on long highways.
  const speed = Math.min(48, 16 + d * 0.28);
  const travel = (d / speed) * 60;
  const buffer = 8; // dispatch + handling
  return Math.max(10, Math.round(travel + buffer));
}

// ----------------------------------------------------- precomputed table --
// Fine distance grid so a lookup never has to recompute the tiered fare.
const STEP_KM = 0.1;
const MAX_KM = 800;
const STEPS = Math.round(MAX_KM / STEP_KM); // 8000 per vehicle

let TABLE = null; // { step, maxKm, vehicles: { id: Float64Array } }

function buildTable() {
  const vehicles = {};
  for (const id of Object.keys(RATE_CARD)) {
    const row = new Float64Array(STEPS + 1);
    for (let i = 0; i <= STEPS; i++) row[i] = computeFare(id, i * STEP_KM);
    vehicles[id] = row;
  }
  TABLE = { step: STEP_KM, maxKm: MAX_KM, vehicles, rows: (STEPS + 1) * Object.keys(RATE_CARD).length };
  return TABLE;
}

/** Fare from the precomputed table (linear interpolation between steps). */
function fareFromTable(vehicleId, km) {
  if (!TABLE) buildTable();
  const row = TABLE.vehicles[vehicleId];
  if (!row) return null;
  const d = Math.max(0, Number(km) || 0);
  if (d >= MAX_KM) return computeFare(vehicleId, d); // beyond the grid, compute directly
  const pos = d / STEP_KM;
  const i = Math.floor(pos);
  const f = pos - i;
  return round2(row[i] + (row[i + 1] - row[i]) * f);
}

/**
 * The quote engine's fare entry point: reads the persisted table when it's
 * loaded, otherwise the in-memory one, otherwise computes directly.
 */
function fareFor(vehicleId, km) {
  return fareFromTable(vehicleId, km);
}

/** A compact, serialisable snapshot of the table for the database. */
function tableSnapshot() {
  if (!TABLE) buildTable();
  const vehicles = {};
  for (const [id, row] of Object.entries(TABLE.vehicles)) {
    vehicles[id] = Array.from(row, (n) => round2(n));
  }
  return { step: TABLE.step, maxKm: TABLE.maxKm, rows: TABLE.rows, builtAt: new Date().toISOString(), fingerprint: fingerprint(), vehicles };
}

/** Load a snapshot read back from the database into memory. */
function loadSnapshot(snap) {
  if (!snap || !snap.vehicles || snap.step !== STEP_KM || snap.maxKm !== MAX_KM) return false;
  if (snap.fingerprint !== fingerprint()) return false;   // rates changed since it was built
  const vehicles = {};
  for (const id of Object.keys(RATE_CARD)) {
    if (!Array.isArray(snap.vehicles[id])) return false;
    vehicles[id] = Float64Array.from(snap.vehicles[id]);
  }
  TABLE = { step: STEP_KM, maxKm: MAX_KM, vehicles, rows: snap.rows };
  return true;
}

module.exports = {
  RATE_CARD, computeFare, carrierFare, fareFor, addStopFee, estimateDurationMin,
  buildTable, tableSnapshot, loadSnapshot,
  applySettings, settingsView, checkCard, fingerprint,
  get markupPct() { return MARKUP_PCT; },
  get table() { return TABLE; }
};
