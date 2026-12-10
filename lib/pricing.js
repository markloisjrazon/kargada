'use strict';

const {
  byId,
  serviceById,
  preferenceById,
  SURCHARGES,
  SERVICES,
  KARGADA_SERVICE_FEE
} = require('./fleet');
const rates = require('./rates');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Great-circle distance in km between two {lat, lng} points.
 */
function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Straight-line distance inflated by a road-winding factor. Used as a
 * fallback whenever a real routing engine is unavailable.
 */
const ROAD_FACTOR = 1.27;

function estimateRouteKm(points) {
  let km = 0;
  for (let i = 1; i < points.length; i++) {
    km += haversineKm(points[i - 1], points[i]);
  }
  return round2(km * ROAD_FACTOR);
}

/** Realistic ETA fallback; delegates to the rate module's traffic model. */
const estimateDurationMin = rates.estimateDurationMin;

function isNightPickup(isoWhen) {
  if (!isoWhen) return false;
  const d = new Date(isoWhen);
  if (Number.isNaN(d.getTime())) return false;
  // Pickup local hour as submitted by the client.
  const hour = d.getHours();
  return hour >= 22 || hour < 5;
}

/**
 * Build a full, itemised quotation.
 *
 * @param {object} input
 * @param {string} input.vehicleId
 * @param {number} input.distanceKm
 * @param {number} input.stops          total destinations (1 = single drop-off)
 * @param {string[]} input.services     selected service ids
 * @param {string} input.driverPreference
 * @param {string} input.pickupAt       ISO datetime
 */
function buildQuote(input) {
  const vehicle = byId(input.vehicleId);
  if (!vehicle) {
    const err = new Error('Unknown vehicle: ' + input.vehicleId);
    err.statusCode = 400;
    throw err;
  }

  // A live carrier rate (Transportify) replaces the rate card's distance
  // fare. It already includes extra stops and its own surcharges.
  const provider = input.providerFare && Number(input.providerFare.amount) > 0 ? input.providerFare : null;

  const distanceKm = Math.max(0, round2(
    Number(provider && provider.distanceKm) || Number(input.distanceKm) || 0
  ));
  const stops = Math.max(1, parseInt(input.stops, 10) || 1);
  // Record exactly what was asked for: no duplicates (never charge twice), and
  // the always-included Standard Service even if an old page left it out.
  const asked = Array.isArray(input.services) ? input.services.map(String) : [];
  const selected = [...new Set([...SERVICES.filter((x) => x.locked && x.included).map((x) => x.id), ...asked])];
  const preference = preferenceById(input.driverPreference);

  const lines = [];

  // 1. Transport fare (base + distance) ------------------------------------
  // The rate card already bundles base fare and the per-km distance charge
  // into one figure, matching how Transportify and Lalamove present a fare.
  let baseFare;
  let distanceFare;
  const chargeableKm = distanceKm;
  const distanceExtra = 0;
  const rateSource = provider ? 'transportify' : 'kargada';

  // Live carrier price = KARGADA's COST. The customer pays it plus KARGADA's
  // markup (same markup as the rate card), never the bare carrier price.
  // Full Day: the vehicle is booked for a block of hours — the standard transport
  // fare times a configurable multiplier (initially 4×). Other fees follow the usual rules.
  const fd = input.fullDay && Number(input.fullDay.multiplier) > 0 ? input.fullDay : null;
  const mult = fd ? Number(fd.multiplier) : 1;
  const carrierCost = provider ? round2(Number(provider.amount) * mult) : null;
  let standardFare;
  if (provider) {
    standardFare = round2(Number(provider.amount) * (1 + rates.markupPct / 100));
  } else {
    standardFare = round2(rates.fareFor(input.vehicleId, distanceKm) || 0);
  }
  baseFare = round2(standardFare * mult);
  distanceFare = baseFare;
  lines.push(fd ? {
    code: 'FARE',
    label: `Full Day transport fare — ${vehicle.name}, up to ${fd.hours} hours (${mult} × ₱${standardFare.toFixed(2)})`,
    qty: mult,
    unit: standardFare,
    amount: baseFare
  } : {
    code: 'FARE',
    label: `Transport fare — ${vehicle.name}, ${distanceKm.toFixed(2)} km`,
    qty: 1,
    unit: baseFare,
    amount: baseFare
  });

  // 2. Additional stops (rate card only; the live provider already includes them)
  const extraStops = stops - 1;
  let stopFee = 0;
  if (extraStops > 0 && !provider) {
    const perStop = rates.addStopFee(input.vehicleId) || SURCHARGES.additionalStop;
    stopFee = round2(extraStops * perStop);
    lines.push({
      code: 'STOP',
      label: `Additional stop${extraStops > 1 ? 's' : ''} (${extraStops} × ₱${perStop})`,
      qty: extraStops,
      unit: perStop,
      amount: stopFee
    });
  }

  // 3. Night differential — only when configured on (default off, to match carriers)
  const night = isNightPickup(input.pickupAt);
  let nightFee = 0;
  if (night && !provider && SURCHARGES.nightDifferential > 0) {
    nightFee = round2(distanceFare * SURCHARGES.nightDifferential);
    lines.push({
      code: 'NIGHT',
      label: `Night differential (10:00 PM – 5:00 AM pickup, +${SURCHARGES.nightDifferential * 100}%)`,
      qty: 1,
      unit: nightFee,
      amount: nightFee
    });
  }

  // 4. Extra services ------------------------------------------------------
  const serviceLines = [];
  let servicesTotal = 0;
  for (const id of selected) {
    const svc = serviceById(id);
    if (!svc) continue;
    servicesTotal = round2(servicesTotal + svc.price);
    serviceLines.push({ id: svc.id, name: svc.name, price: svc.price });
    if (svc.price > 0) {
      lines.push({ code: 'SVC', label: svc.name, qty: 1, unit: svc.price, amount: svc.price });
    }
  }

  // 5. Driver preference ---------------------------------------------------
  let preferenceFee = 0;
  if (preference.fee > 0) {
    preferenceFee = preference.fee;
    lines.push({
      code: 'PREF',
      label: `Driver preference — ${preference.name}`,
      qty: 1,
      unit: preference.fee,
      amount: preference.fee
    });
  }

  // 6. KARGADA service add-on — only when configured on (default off)
  if (KARGADA_SERVICE_FEE > 0) {
    lines.push({
      code: 'KSA',
      label: 'KARGADA Service Add-on (handling, insurance top-up & priority dispatch)',
      qty: 1,
      unit: KARGADA_SERVICE_FEE,
      amount: KARGADA_SERVICE_FEE
    });
  }

  // 7. Totals --------------------------------------------------------------
  const subtotal = round2(
    distanceFare + stopFee + nightFee + servicesTotal + preferenceFee + KARGADA_SERVICE_FEE
  );

  const platformFee = round2(
    Math.max(SURCHARGES.platformFeeMin, subtotal * SURCHARGES.platformFeeRate)
  );
  if (platformFee > 0) {
    lines.push({
      code: 'FEE',
      label: 'Platform fee',
      qty: 1,
      unit: platformFee,
      amount: platformFee
    });
  }

  const total = round2(subtotal + platformFee);

  // Philippine invoices are presented VAT-inclusive.
  const vatableSales = round2(total / (1 + SURCHARGES.vatRate));
  const vat = round2(total - vatableSales);

  return {
    vehicle: {
      id: vehicle.id,
      name: vehicle.name,
      capacityKg: vehicle.capacityKg,
      dimensions: vehicle.dimensions,
      baseFare: vehicle.baseFare,
      baseKm: vehicle.baseKm,
      perKm: vehicle.perKm
    },
    distanceKm,
    chargeableKm,
    durationMin: estimateDurationMin(distanceKm),
    rateSource: provider ? 'transportify' : 'kargada',
    carrierCost,                         // admin-only: what the live carrier charges (null = rate card)
    carrierTypeId: provider ? provider.typeId || null : null,
    stops,
    night,
    driverPreference: { id: preference.id, name: preference.name, fee: preference.fee },
    services: serviceLines,
    lines,
    breakdown: {
      baseFare,
      distanceExtra,
      distanceFare,
      stopFee,
      nightFee,
      servicesTotal,
      preferenceFee,
      kargadaServiceFee: KARGADA_SERVICE_FEE,
      subtotal,
      platformFee,
      total,
      vatableSales,
      vat
    },
    currency: 'PHP',
    total,
    schedulingMode: input.schedulingMode || 'quick',
    quickOption: input.quickOption == null ? null : input.quickOption,
    pickupAt: input.pickupAt || null,
    fullDay: fd ? { hours: Number(fd.hours), multiplier: mult, standardFare, fare: baseFare, endsAt: fd.endsAt || null } : null,
    ...terms(vehicle.id, input)
  };
}

// Vans and cars (sedan → L300) can usually be at the pick-up within an hour;
// trucks need about 4 hours to dispatch — matching Transportify's quotes.
const QUICK_VEHICLES = new Set(['sedan', 'mpv_suv', 'light_van', 'small_pickup', 'l300_van']);

/** The Includes / Expense / Available lines shown with every quote. */
function terms(vehicleId, input) {
  const leadHours = QUICK_VEHICLES.has(vehicleId) ? 1 : 4;
  let available;
  if (input.schedulingMode === 'schedule' && input.pickupAt && !Number.isNaN(new Date(input.pickupAt).getTime())) {
    const when = new Date(input.pickupAt).toLocaleString('en-PH', {
      timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
    });
    available = `Scheduled pickup on ${when}. Earliest possible pickup is ${leadHours === 1 ? 'within an hour' : 'in 4 hours'}.`;
  } else {
    available = `Earliest pickup ${leadHours === 1 ? 'within an hour' : 'in 4 hours'}. Later pickup times are also available.`;
  }
  if (input.availableText) available = input.availableText;
  return {
    leadHours,
    includes: 'Driver, fuel, one extra helper, load/unload, insurance',
    expense: 'Your driver must receive your advance approval to reimburse tolls and parking.',
    available
  };
}

/**
 * Score every vehicle against the cargo description and return a ranked
 * shortlist. The first entry is the recommendation.
 */
function recommendVehicle(cargo, fleet) {
  const weight = Math.max(0, Number(cargo.weightKg) || 0);
  const volume = Math.max(0, Number(cargo.volumeM3) || 0);
  const needsEnclosed = Boolean(cargo.weatherSensitive);
  const needsOpenBed = Boolean(cargo.oversized);

  const candidates = fleet
    .filter((v) => v.capacityKg >= weight && v.volumeM3 >= volume)
    .map((v) => {
      // Lower score is better: prefer the smallest vehicle that still fits.
      let score = (v.capacityKg - weight) / 1000 + (v.volumeM3 - volume);
      const isEnclosed = /van|sedan|suv/i.test(v.id) && !/open/i.test(v.id);
      const isOpen = /open|pickup/i.test(v.id);
      if (needsEnclosed && !isEnclosed) score += 25;
      if (needsOpenBed && !isOpen) score += 25;
      return { vehicle: v, score };
    })
    .sort((a, b) => a.score - b.score);

  if (!candidates.length) {
    const biggest = fleet[fleet.length - 1];
    return {
      recommended: biggest,
      alternatives: [],
      reason:
        'Your cargo exceeds the capacity of a single unit. We suggest the ' +
        biggest.name +
        ' and splitting the load across multiple bookings — or contact us for a dedicated freight plan.'
    };
  }

  const best = candidates[0].vehicle;
  const reasons = [];
  reasons.push(`Carries up to ${best.capacityKg.toLocaleString()} kg`);
  if (volume > 0) reasons.push(`${best.volumeM3} m³ of cargo space`);
  if (needsEnclosed) reasons.push('fully enclosed body to keep cargo dry');
  if (needsOpenBed) reasons.push('open deck for oversized or irregular cargo');

  return {
    recommended: best,
    alternatives: candidates.slice(1, 4).map((c) => c.vehicle),
    reason: `${best.name} is the smallest unit that fits your load — ${reasons.join(', ')}.`
  };
}

module.exports = {
  buildQuote,
  recommendVehicle,
  haversineKm,
  estimateRouteKm,
  estimateDurationMin,
  isNightPickup,
  round2,
  ROAD_FACTOR
};
