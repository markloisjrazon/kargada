'use strict';
/* =====================================================================
   Interisland trucking (Luzon ⇄ Visayas ⇄ Mindanao by RORO ferry).
   Base prices: Transportify's published "Popular Routes" (Dec 2026),
   door to door, including RORO ferry, tolls and port/terminal fees.
   KARGADA adds its interisland markup (default 18%) on top.
   ===================================================================== */

const VEHICLES = [
  { id: 'l300_van', name: 'L300 / Van' },
  { id: 'closed_van_4w', name: 'Closed Van Truck' },
  { id: 'fwd_truck_6w', name: '6W FWD Truck' },
  { id: 'wing_van_32', name: '10W Wing Van (32ft)' }
];

// [destination, [L300/Van, Closed Van, 6W FWD, 10W Wing Van]] — Transportify ₱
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

const envMarkup = Number(process.env.INTERISLAND_MARKUP_PCT);
const MARKUP_PCT = Number.isFinite(envMarkup) && envMarkup >= 0 ? envMarkup : 18;

const withMarkup = (cost) => Math.round(cost * (1 + MARKUP_PCT / 100));

/** Price list for customers (KARGADA prices only — no carrier cost). */
function priceList() {
  const origins = {};
  for (const [from, rows] of Object.entries(ROUTES)) {
    origins[from] = rows.map(([to, costs]) => ({ to, prices: costs.map(withMarkup) }));
  }
  return {
    vehicles: VEHICLES,
    origins,
    includes: ['RORO ferry fees', 'Toll fees', 'Port & terminal fees', 'Door-to-door delivery', 'Driver and fuel'],
    transit: '1–5 days depending on the route and weather',
    leadHours: 48
  };
}

/** Cost (carrier) and KARGADA price for one route, or null if not offered. */
function quote(from, to, vehicleId) {
  const rows = ROUTES[from];
  const v = VEHICLES.findIndex((x) => x.id === vehicleId);
  if (!rows || v < 0) return null;
  const row = rows.find(([dest]) => dest === to);
  if (!row) return null;
  const cost = row[1][v];
  return { from, to, vehicle: VEHICLES[v], cost, price: withMarkup(cost), markupPct: MARKUP_PCT };
}

module.exports = { priceList, quote, VEHICLES, ROUTES, MARKUP_PCT };
