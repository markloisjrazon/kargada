'use strict';
/* =====================================================================
   Interisland trucking (Luzon ⇄ Visayas ⇄ Mindanao by RORO ferry).
   Base prices: Transportify's published "Popular Routes" (Dec 2026),
   door to door, including RORO ferry, tolls and port/terminal fees.

   • Table routes: KARGADA adds its interisland markup (default 18%).
   • "Anywhere" search: for any pick-up and drop-off on different islands,
     the carrier cost is estimated from a per-truck line (fixed + per-km)
     fitted to the table's own carrier costs, then KARGADA's search markup
     (default 17%) is added. A search that lands on a table route uses the
     table price, so the same trip never shows two prices.
   ===================================================================== */

const phPlaces = require('./phplaces');

const VEHICLES = [
  { id: 'l300_van', name: 'L300 / Van' },
  { id: 'closed_van_4w', name: 'Closed Van Truck' },
  { id: 'fwd_truck_6w', name: '6W FWD Truck' },
  { id: 'wing_van_21', name: '21ft Wing Van', icon: 'wing_van_32' },
  { id: 'wing_van_32', name: '10W Wing Van (32ft)' }
];
const WING21_OVER_6W = 1.05;   // 21ft Wing Van = 6W FWD Truck + 5%

// [destination, [L300/Van, Closed Van, 6W FWD, 10W Wing Van]] — Transportify ₱
// (the 21ft Wing Van column is derived from the 6W FWD price, see costsOf)
const ROUTES = {
  'Metro Manila': [
    ['Cebu', [58000, 74000, 95000, 110000]],
    ['Davao', [72000, 90000, 116500, 138500]],
    ['Oriental Mindoro', [22000, 33000, 45000, 55000]],
    ['Cagayan de Oro', [66930, 81480, 110095, 129495]],
    ['Northern Leyte (Tacloban)', [38000, 46000, 64000, 78500]]
  ],
  Cebu: [
    ['Mega Manila', [58500, 81500, 97000, 109000]],
    ['Negros Oriental (Dumaguete)', [22500, 28000, 33500, 38500]],
    ['Negros Occidental (Bacolod)', [22500, 28000, 33500, 36500]],
    ['Northern Leyte (Tacloban)', [29500, 32000, 37500, 42000]],
    ['Eastern Panay (Iloilo)', [30500, 36500, 48000, 52000]]
  ],
  Davao: [
    ['Mega Manila', [70200, 88900, 114800, 136800]],
    ['Cebu', [36600, 45300, 54600, 63700]],
    ['Negros Oriental (Dumaguete)', [33700, 42900, 56700, 63500]],
    ['Negros Occidental (Bacolod)', [35400, 44200, 61600, 66700]],
    ['Northern Leyte (Tacloban)', [35400, 44300, 56000, 69700]],
    ['Southern Samar (Catbalogan)', [38000, 46400, 58200, 73800]],
    ['Western Panay (Antique)', [43800, 56200, 76200, 88500]]
  ]
};

/** The 4 published costs → the 5 columns (21ft Wing Van = 6W FWD + 5%). */
const costsOf = ([l300, cvan, fwd6, wing32]) => [l300, cvan, fwd6, Math.round(fwd6 * WING21_OVER_6W), wing32];

// Where each table place is (city centre), and how close counts as "that place".
const HUBS = {
  'Metro Manila': [14.5995, 120.9842, 45],
  'Mega Manila': [14.5995, 120.9842, 70],
  Cebu: [10.3157, 123.8854, 40],
  Davao: [7.0731, 125.6128, 40],
  'Oriental Mindoro': [13.4115, 121.1803, 45],
  'Cagayan de Oro': [8.4542, 124.6319, 35],
  'Northern Leyte (Tacloban)': [11.2443, 125.0039, 35],
  'Negros Oriental (Dumaguete)': [9.3068, 123.3054, 35],
  'Negros Occidental (Bacolod)': [10.6765, 122.9509, 35],
  'Eastern Panay (Iloilo)': [10.7202, 122.5621, 35],
  'Southern Samar (Catbalogan)': [11.7753, 124.8861, 35],
  'Western Panay (Antique)': [10.7449, 121.9406, 35]
};

const pct = (name, dflt) => { const n = Number(process.env[name]); return Number.isFinite(n) && n >= 0 ? n : dflt; };
const MARKUP_PCT = pct('INTERISLAND_MARKUP_PCT', 18);          // table routes
const SEARCH_MARKUP_PCT = pct('INTERISLAND_SEARCH_MARKUP_PCT', 17); // anywhere search

const withMarkup = (cost, m = MARKUP_PCT) => Math.round(cost * (1 + m / 100));

function km(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// ------------------------------------------------ fitted cost per truck --
// cost ≈ fixed + perKm × straight-line km, least squares over the table.
const MODEL = VEHICLES.map((_, v) => {
  const pts = [];
  for (const [from, rows] of Object.entries(ROUTES)) {
    for (const [to, costs] of rows) pts.push([km(HUBS[from], HUBS[to]), costsOf(costs)[v]]);
  }
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  const perKm = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  const fixed = my - perKm * mx;
  // Never quote below the cheapest published route for this truck.
  const floor = Math.min(...pts.map((p) => p[1]));
  return { fixed, perKm, floor };
});
const estimateCost = (v, dKm) => Math.max(MODEL[v].floor, Math.round((MODEL[v].fixed + MODEL[v].perKm * dKm) / 10) * 10);

// ------------------------------------------------------------- islands --
// Provinces grouped by the island you can drive across without a ferry.
const ISLAND_OF = {};
const islands = {
  Luzon: ['Abra', 'Apayao', 'Aurora', 'Bataan', 'Batangas', 'Benguet', 'Bulacan', 'Cagayan', 'Camarines Norte', 'Camarines Sur',
    'Albay', 'Sorsogon', 'Cavite', 'Ifugao', 'Ilocos Norte', 'Ilocos Sur', 'Isabela', 'Kalinga', 'La Union', 'Laguna',
    'Mountain Province', 'NCR, City of Manila, First District (Not a Province)', 'NCR, Second District (Not a Province)',
    'NCR, Third District (Not a Province)', 'NCR, Fourth District (Not a Province)', 'Nueva Ecija', 'Nueva Vizcaya',
    'Pampanga', 'Pangasinan', 'Quezon', 'Quirino', 'Rizal', 'Tarlac', 'Zambales'],
  Mindoro: ['Occidental Mindoro', 'Oriental Mindoro'],
  'Samar & Leyte': ['Samar', 'Northern Samar', 'Eastern Samar', 'Leyte', 'Southern Leyte', 'Biliran'],
  Panay: ['Aklan', 'Antique', 'Capiz', 'Iloilo'],
  Negros: ['Negros Occidental', 'Negros Oriental'],
  Mindanao: ['Agusan del Norte', 'Agusan del Sur', 'Bukidnon', 'Cotabato', 'Davao Occidental', 'Davao Oriental', 'Davao de Oro',
    'Davao del Norte', 'Davao del Sur', 'Lanao del Norte', 'Lanao del Sur', 'Maguindanao del Norte', 'Maguindanao del Sur',
    'Misamis Occidental', 'Misamis Oriental', 'Sarangani', 'South Cotabato', 'Sultan Kudarat', 'Surigao del Norte',
    'Surigao del Sur', 'Zamboanga Sibugay', 'Zamboanga del Norte', 'Zamboanga del Sur', 'Special Geographic Area'],
  Basilan: ['Basilan', 'City of Isabela (Not a Province)']
};
for (const [island, provs] of Object.entries(islands)) for (const p of provs) ISLAND_OF[p] = island;

/** Island and a short place name for a point, from the PSGC gazetteer. */
function whereIs(p) {
  const n = phPlaces.nearest(p.lat, p.lng);
  if (!n || !n.province) return null;
  return { island: ISLAND_OF[n.province] || n.provinceName || n.province, town: n.town, province: n.provinceName,
    short: [n.town, n.provinceName && n.provinceName !== n.town ? n.provinceName : ''].filter(Boolean).join(', ') };
}

/** A table route whose origin and destination both match these points, if any. */
function tableRouteFor(a, b) {
  const near = (pt, name) => HUBS[name] && km([pt.lat, pt.lng], HUBS[name]) <= HUBS[name][2];
  for (const [from, rows] of Object.entries(ROUTES)) {
    if (!near(a, from)) continue;
    for (const row of rows) if (near(b, row[0])) return { from, row };
  }
  return null;
}

/**
 * Prices for every truck between two points anywhere in the Philippines.
 * Returns { ok:false, reason } when no ferry is needed or a point is unknown.
 */
function searchQuote(pickup, dropoff) {
  const a = whereIs(pickup), b = whereIs(dropoff);
  if (!a || !b) return { ok: false, reason: 'unknown', message: 'We couldn\'t place one of these addresses in the Philippines. Try a nearby town or barangay.' };
  if (a.island === b.island) {
    return { ok: false, reason: 'same-island', island: a.island,
      message: `Both places are on ${a.island} — no ferry needed. Book this trip on the Book tab for a regular land delivery.` };
  }
  const dKm = Math.round(km([pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]));
  const table = tableRouteFor(pickup, dropoff);
  const prices = VEHICLES.map((veh, v) => {
    const cost = table ? costsOf(table.row[1])[v] : estimateCost(v, dKm);
    const markupPct = table ? MARKUP_PCT : SEARCH_MARKUP_PCT;
    return { vehicle: veh, cost, markupPct, price: withMarkup(cost, markupPct) };
  });
  return {
    ok: true,
    source: table ? 'table' : 'estimate',
    from: table ? table.from : a.short, to: table ? table.row[0] : b.short,
    fromIsland: a.island, toIsland: b.island,
    straightKm: dKm,
    transit: dKm < 250 ? '1–2 days' : dKm < 600 ? '2–4 days' : '3–6 days',
    prices
  };
}

/** Price list for customers (KARGADA prices only — no carrier cost). */
function priceList() {
  const origins = {};
  for (const [from, rows] of Object.entries(ROUTES)) {
    origins[from] = rows.map(([to, costs]) => ({ to, prices: costsOf(costs).map((c) => withMarkup(c)) }));
  }
  return {
    vehicles: VEHICLES,
    origins,
    includes: ['RORO ferry fees', 'Toll fees', 'Port & terminal fees', 'Door-to-door delivery', 'Driver and fuel'],
    transit: '1–5 days depending on the route and weather',
    leadHours: 48
  };
}

/** Cost (carrier) and KARGADA price for one table route, or null if not offered. */
function quote(from, to, vehicleId) {
  const rows = ROUTES[from];
  const v = VEHICLES.findIndex((x) => x.id === vehicleId);
  if (!rows || v < 0) return null;
  const row = rows.find(([dest]) => dest === to);
  if (!row) return null;
  const cost = costsOf(row[1])[v];
  return { from, to, vehicle: VEHICLES[v], cost, price: withMarkup(cost), markupPct: MARKUP_PCT };
}

module.exports = { priceList, quote, searchQuote, VEHICLES, ROUTES, MARKUP_PCT, SEARCH_MARKUP_PCT, MODEL, HUBS, km, costsOf };
