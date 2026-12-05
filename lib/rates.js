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
  sedan:         { base: 100,  tiers: [{ to: 5, perKm: 18 }, { to: INF, perKm: 15 }], addStop: 45 },
  mpv_suv:       { base: 115,  tiers: [{ to: 30, perKm: 20 }, { to: INF, perKm: 17 }], addStop: 45 },
  light_van:     { base: 200,  tiers: [{ to: 30, perKm: 20 }, { to: INF, perKm: 17 }], addStop: 50 },
  small_pickup:  { base: 240,  tiers: [{ to: INF, perKm: 20 }], addStop: 50 },
  l300_van:      { base: 280,  tiers: [{ to: INF, perKm: 20 }], addStop: 50 },
  closed_van_4w: { base: 1040, tiers: [{ to: INF, perKm: 29 }], addStop: 100 },
  open_truck_10: { base: 890,  tiers: [{ to: INF, perKm: 25 }], addStop: 100 },
  closed_van_6w: { base: 1450, tiers: [{ to: INF, perKm: 33 }], addStop: 255 },
  open_truck_21: { base: 2694, tiers: [{ to: INF, perKm: 34 }], addStop: 255 },
  fwd_truck_6w:  { base: 4800, tiers: [{ to: INF, perKm: 48 }], addStop: 300 },
  wing_van_32:   { base: 5800, tiers: [{ to: INF, perKm: 60 }], addStop: 300 },
  wing_van_40:   { base: 7200, tiers: [{ to: INF, perKm: 85 }], addStop: 300 }
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Base + distance fare for a vehicle over `km`, from the tiered card. */
function computeFare(vehicleId, km) {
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

const addStopFee = (vehicleId) => (RATE_CARD[vehicleId] ? RATE_CARD[vehicleId].addStop : 0);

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
  return { step: TABLE.step, maxKm: TABLE.maxKm, rows: TABLE.rows, builtAt: new Date().toISOString(), vehicles };
}

/** Load a snapshot read back from the database into memory. */
function loadSnapshot(snap) {
  if (!snap || !snap.vehicles || snap.step !== STEP_KM || snap.maxKm !== MAX_KM) return false;
  const vehicles = {};
  for (const id of Object.keys(RATE_CARD)) {
    if (!Array.isArray(snap.vehicles[id])) return false;
    vehicles[id] = Float64Array.from(snap.vehicles[id]);
  }
  TABLE = { step: STEP_KM, maxKm: MAX_KM, vehicles, rows: snap.rows };
  return true;
}

module.exports = {
  RATE_CARD, computeFare, fareFor, addStopFee, estimateDurationMin,
  buildTable, tableSnapshot, loadSnapshot,
  get table() { return TABLE; }
};
