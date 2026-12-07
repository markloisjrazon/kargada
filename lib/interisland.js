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

// More popular destinations per origin, priced island by island (road km + RoRo
// crossings, see the model below) because the carrier price list doesn't cover them.
// [name, lat, lng] — city centre of the destination.
const EXTRA_DESTS = {
  'Metro Manila': [
    ['Iloilo City (Panay)', 10.7202, 122.5621], ['Bacolod City (Negros Occidental)', 10.6765, 122.9509],
    ['Tagbilaran City (Bohol)', 9.6496, 123.8547], ['Dumaguete City (Negros Oriental)', 9.3068, 123.3054],
    ['Puerto Princesa (Palawan)', 9.7392, 118.7353], ['Zamboanga City', 6.9214, 122.0790],
    ['General Santos City', 6.1164, 125.1716], ['Masbate City', 12.3700, 123.6200]
  ],
  Cebu: [
    ['Tagbilaran City (Bohol)', 9.6496, 123.8547], ['Cagayan de Oro', 8.4542, 124.6319], ['Davao City', 7.0731, 125.6128],
    ['Surigao City', 9.7843, 125.4888], ['Iligan City', 8.2280, 124.2452], ['Masbate City', 12.3700, 123.6200],
    ['Zamboanga City', 6.9214, 122.0790]
  ],
  Davao: [
    ['Iloilo City (Panay)', 10.7202, 122.5621], ['Tagbilaran City (Bohol)', 9.6496, 123.8547], ['Ormoc City (Leyte)', 11.0064, 124.6075],
    ['Puerto Princesa (Palawan)', 9.7392, 118.7353], ['Masbate City', 12.3700, 123.6200],
    ['Calapan City (Oriental Mindoro)', 13.4115, 121.1803], ['Legazpi City (Albay)', 13.1391, 123.7438]
  ]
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
  Basilan: ['Basilan', 'City of Isabela (Not a Province)'],
  Cebu: ['Cebu'], Bohol: ['Bohol'], Siquijor: ['Siquijor'], Guimaras: ['Guimaras'], Masbate: ['Masbate'], Romblon: ['Romblon'],
  Marinduque: ['Marinduque'], Catanduanes: ['Catanduanes'], Palawan: ['Palawan'], Camiguin: ['Camiguin'],
  'Dinagat Islands': ['Dinagat Islands'], Sulu: ['Sulu'], 'Tawi-Tawi': ['Tawi-Tawi'], Batanes: ['Batanes']
};
for (const [island, provs] of Object.entries(islands)) for (const p of provs) ISLAND_OF[p] = island;

// ---------------------------------------------------- RORO port network --
// Main truck-carrying RORO ports and the regular ferry links between them
// (Strong Republic Nautical Highway + long-haul RORO). [island, lat, lng]
const PORTS = {
  Manila: ['Luzon', 14.595, 120.960], Batangas: ['Luzon', 13.755, 121.045], Lucena: ['Luzon', 13.905, 121.620],
  Matnog: ['Luzon', 12.585, 124.085], Pilar: ['Luzon', 12.925, 123.675], Tabaco: ['Luzon', 13.360, 123.735],
  Calapan: ['Mindoro', 13.415, 121.185], 'Roxas (Mindoro)': ['Mindoro', 12.590, 121.520],
  Caticlan: ['Panay', 11.930, 121.950], Iloilo: ['Panay', 10.695, 122.575], Dumangas: ['Panay', 10.825, 122.710], 'Roxas (Capiz)': ['Panay', 11.600, 122.750],
  Bacolod: ['Negros', 10.670, 122.940], 'San Carlos': ['Negros', 10.480, 123.420], Dumaguete: ['Negros', 9.310, 123.310],
  'Cebu City': ['Cebu', 10.300, 123.900], Toledo: ['Cebu', 10.380, 123.640], 'Lilo-an (Santander)': ['Cebu', 9.425, 123.330],
  Tagbilaran: ['Bohol', 9.645, 123.850], Tubigon: ['Bohol', 10.050, 123.960], Jagna: ['Bohol', 9.650, 124.370],
  Allen: ['Samar & Leyte', 12.500, 124.280], Ormoc: ['Samar & Leyte', 11.005, 124.605], Hilongos: ['Samar & Leyte', 10.370, 124.750],
  'Liloan (Leyte)': ['Samar & Leyte', 10.160, 125.120],
  'Cagayan de Oro': ['Mindanao', 8.490, 124.660], Lipata: ['Mindanao', 9.830, 125.570], Davao: ['Mindanao', 7.100, 125.640],
  Zamboanga: ['Mindanao', 6.900, 122.070], Dapitan: ['Mindanao', 8.660, 123.420], Iligan: ['Mindanao', 8.235, 124.240],
  Ozamiz: ['Mindanao', 8.150, 123.850], Balingoan: ['Mindanao', 9.000, 124.850], 'General Santos': ['Mindanao', 6.100, 125.155],
  Masbate: ['Masbate', 12.370, 123.620], Odiongan: ['Romblon', 12.400, 121.990], Balanacan: ['Marinduque', 13.530, 121.870],
  'San Andres': ['Catanduanes', 13.600, 124.100], 'Puerto Princesa': ['Palawan', 9.740, 118.740],
  Siquijor: ['Siquijor', 9.215, 123.515], Jordan: ['Guimaras', 10.660, 122.600], Benoni: ['Camiguin', 9.200, 124.780],
  'San Jose (Dinagat)': ['Dinagat Islands', 10.000, 125.570], Isabela: ['Basilan', 6.700, 121.970], Jolo: ['Sulu', 6.050, 121.000],
  Bongao: ['Tawi-Tawi', 5.030, 119.770]
};
const FERRIES = [
  ['Manila', 'Cebu City'], ['Manila', 'Iloilo'], ['Manila', 'Bacolod'], ['Manila', 'Cagayan de Oro'], ['Manila', 'Zamboanga'],
  ['Manila', 'Dumaguete'], ['Manila', 'Puerto Princesa'], ['Manila', 'Roxas (Capiz)'], ['Manila', 'Tagbilaran'],
  ['Manila', 'Ozamiz'], ['Manila', 'Davao'], ['Manila', 'General Santos'],
  ['Batangas', 'Calapan'], ['Batangas', 'Odiongan'], ['Batangas', 'Caticlan'], ['Lucena', 'Balanacan'], ['Pilar', 'Masbate'],
  ['Tabaco', 'San Andres'], ['Matnog', 'Allen'], ['Roxas (Mindoro)', 'Caticlan'], ['Odiongan', 'Caticlan'],
  ['Iloilo', 'Bacolod'], ['Dumangas', 'Bacolod'], ['Iloilo', 'Jordan'], ['Iloilo', 'Cagayan de Oro'], ['Iloilo', 'Puerto Princesa'],
  ['Toledo', 'San Carlos'], ['Lilo-an (Santander)', 'Dumaguete'], ['Dumaguete', 'Dapitan'], ['Dumaguete', 'Siquijor'],
  ['Cebu City', 'Tagbilaran'], ['Cebu City', 'Tubigon'], ['Cebu City', 'Ormoc'], ['Cebu City', 'Hilongos'], ['Cebu City', 'Masbate'],
  ['Cebu City', 'Cagayan de Oro'], ['Cebu City', 'Iligan'], ['Cebu City', 'Ozamiz'], ['Cebu City', 'Lipata'], ['Cebu City', 'Davao'],
  ['Jagna', 'Cagayan de Oro'], ['Tagbilaran', 'Dumaguete'], ['Liloan (Leyte)', 'Lipata'], ['Benoni', 'Balingoan'],
  ['Lipata', 'San Jose (Dinagat)'], ['Zamboanga', 'Isabela'], ['Zamboanga', 'Jolo'], ['Jolo', 'Bongao']
];

const ROAD_FACTOR = 1.3;   // road distance ≈ 1.3 × straight line
// Relative cost of a sea km and of each crossing vs a road km, used to pick the route.
const PLAN_WEIGHTS = { sea: 1.4, crossing: 80 };

/**
 * Cheapest door → port → ferry … ferry → port → door route between two
 * points on different islands. Returns { landKm, seaKm, crossings, via } or null.
 * Route choice uses typical relative costs (a road km ≈ 2 sea km, a crossing ≈ 120 road km).
 */
function plan(a, aIsland, b, bIsland, W = PLAN_WEIGHTS) {
  const nodes = { A: [aIsland, a.lat, a.lng], B: [bIsland, b.lat, b.lng], ...PORTS };
  const edges = {};
  const add = (x, y, kind, d) => { (edges[x] = edges[x] || []).push([y, kind, d]); (edges[y] = edges[y] || []).push([x, kind, d]); };
  const names = Object.keys(nodes);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const p = nodes[names[i]], q = nodes[names[j]];
      if (p[0] === q[0]) add(names[i], names[j], 'land', km([p[1], p[2]], [q[1], q[2]]) * ROAD_FACTOR);
    }
  }
  for (const [x, y] of FERRIES) add(x, y, 'sea', km([PORTS[x][1], PORTS[x][2]], [PORTS[y][1], PORTS[y][2]]));
  const weight = (kind, d) => (kind === 'land' ? d : d * W.sea + W.crossing);
  const best = { A: { w: 0, landKm: 0, seaKm: 0, crossings: 0, via: [] } };
  const todo = new Set(['A']);
  while (todo.size) {
    let u = null;
    for (const n of todo) if (!u || best[n].w < best[u].w) u = n;
    todo.delete(u);
    if (u === 'B') break;
    for (const [v, kind, d] of edges[u] || []) {
      if (v === 'A') continue;
      const cur = best[u];
      const w = cur.w + weight(kind, d);
      if (!best[v] || w < best[v].w - 1e-9) {
        best[v] = { w, landKm: cur.landKm + (kind === 'land' ? d : 0), seaKm: cur.seaKm + (kind === 'sea' ? d : 0),
          crossings: cur.crossings + (kind === 'sea' ? 1 : 0), via: kind === 'sea' ? [...cur.via, [u, v]] : cur.via };
        todo.add(v);
      }
    }
  }
  return best.B && best.B.crossings > 0 ? best.B : null;
}

// ------------------------------------------- calibrated cost per truck --
// cost ≈ fixed + road₱ × road km + sea₱ × sea km + ₱ per ferry crossing,
// least squares over the published routes' carrier costs (no negative rates).
function solve(A, y) {                        // normal equations, Gaussian elimination
  const n = A[0].length;
  const M = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)),
    A.reduce((s, r, k) => s + r[i] * y[k], 0)]);
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-9) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}

const TABLE_TRIPS = [];
for (const [from, rows] of Object.entries(ROUTES)) {
  for (const [to, costs] of rows) {
    const a = { lat: HUBS[from][0], lng: HUBS[from][1] }, b = { lat: HUBS[to][0], lng: HUBS[to][1] };
    TABLE_TRIPS.push({ from, to, costs: costsOf(costs), trip: null, a, b });
  }
}

const FEATURES = (t) => [1, t.landKm, t.seaKm, t.crossings];
function calibrate() {
  return VEHICLES.map((_, v) => {
    const pts = TABLE_TRIPS.filter((t) => t.trip);
    const y = pts.map((t) => t.costs[v]);
    let active = [0, 1, 2, 3], coef;
    for (let guard = 0; guard < 4; guard++) {   // drop any feature that comes out negative, refit
      const sol = solve(pts.map((t) => active.map((k) => FEATURES(t.trip)[k])), y);
      coef = [0, 0, 0, 0]; if (sol) active.forEach((k, i) => { coef[k] = sol[i]; });
      const neg = active.filter((k) => k > 0 && coef[k] < 0);
      if (!neg.length) break;
      active = active.filter((k) => !neg.includes(k));
    }
    const raw = (trip) => FEATURES(trip).reduce((s, f, k) => s + f * coef[k], 0);
    // No-loss guard: scale up so every published route is covered by the estimate.
    const safety = Math.max(1, ...pts.map((t) => t.costs[v] / raw(t.trip)));
    const floor = Math.min(...y);
    return { fixed: coef[0], perRoadKm: coef[1], perSeaKm: coef[2], perCrossing: coef[3], safety, floor,
      cost: (trip) => Math.max(floor, Math.ceil(raw(trip) * safety / 10) * 10) };
  });
}
let MODEL = null;
function model() {
  if (MODEL) return MODEL;
  for (const t of TABLE_TRIPS) {
    const ai = whereIs(t.a), bi = whereIs(t.b);
    t.trip = ai && bi && ai.island !== bi.island ? plan(t.a, ai.island, t.b, bi.island) : null;
  }
  MODEL = calibrate();
  return MODEL;
}

/** Island and a short place name for a point, from the PSGC gazetteer. */
function whereIs(p) {
  const n = phPlaces.nearest(p.lat, p.lng);
  if (!n || !n.province) return null;
  return { island: ISLAND_OF[n.province] || n.provinceName || n.province, town: n.town, province: n.provinceName,
    short: [n.town, n.provinceName && n.provinceName !== n.town ? n.provinceName : ''].filter(Boolean).join(', ') };
}

/** A popular route whose origin and destination both match these points, if any. */
function tableRouteFor(a, b) {
  const near = (pt, hub) => hub && km([pt.lat, pt.lng], hub) <= hub[2];
  for (const [from, rows] of Object.entries(allRows())) {
    if (!near(a, HUBS[from])) continue;
    for (const row of rows) if (near(b, row.hub)) return { from, row };
  }
  return null;
}

/**
 * Prices for every truck between two points anywhere in the Philippines,
 * with the RoRo part of each price split per ferry crossing.
 * Returns { ok:false, reason } when no ferry is needed or a point is unknown.
 */
function searchQuote(pickup, dropoff) {
  const a = whereIs(pickup), b = whereIs(dropoff);
  if (!a || !b) return { ok: false, reason: 'unknown', message: 'We couldn\'t place one of these addresses in the Philippines. Try a nearby town or barangay.' };
  if (a.island === b.island) {
    return { ok: false, reason: 'same-island', island: a.island,
      message: `Both places are on ${a.island} — no ferry needed. Book this trip on the Book tab for a regular land delivery.` };
  }
  const trip = plan(pickup, a.island, dropoff, b.island);
  if (!trip) {
    return { ok: false, reason: 'no-roro', message: `There's no regular RORO service between ${a.island} and ${b.island} yet. Message us and we'll quote it for you.` };
  }
  const M = model();
  const table = tableRouteFor(pickup, dropoff);
  const legs = trip.via.map(([x, y]) => ({ from: x, to: y, fromIsland: PORTS[x][0], toIsland: PORTS[y][0],
    seaKm: Math.round(km([PORTS[x][1], PORTS[x][2]], [PORTS[y][1], PORTS[y][2]])) }));
  const est = modelCosts(trip);
  const prices = VEHICLES.map((veh, v) => {
    const m = M[v];
    const modelCost = est[v];
    const cost = table ? table.row.costs[v] : modelCost;
    const markupPct = table ? table.row.markupPct : SEARCH_MARKUP_PCT;
    const price = withMarkup(cost, markupPct);
    // Split the customer price: RoRo per crossing (sea km + crossing fee) and the road/handling rest.
    const share = (c) => c * m.safety * (1 + markupPct / 100) * (price / withMarkup(modelCost, markupPct) || 1);
    const roro = legs.map((l) => Math.round(share(m.perCrossing + m.perSeaKm * l.seaKm)));
    return { vehicle: veh, cost, markupPct, price, roro, road: price - roro.reduce((x, y) => x + y, 0) };
  });
  const landKm = Math.round(trip.landKm), seaKm = Math.round(trip.seaKm);
  return {
    ok: true,
    source: table && !table.row.estimate ? 'table' : 'estimate',
    from: table ? table.from : a.short, to: table ? table.row.to : b.short,
    fromIsland: a.island, toIsland: b.island,
    roadKm: landKm, seaKm, crossings: trip.crossings, legs,
    straightKm: landKm + seaKm,
    transit: trip.crossings >= 3 || seaKm > 900 ? '3–6 days' : seaKm > 250 ? '2–4 days' : '1–3 days',
    prices
  };
}

/** 5 truck costs for a trip from the island model (21ft Wing Van = 6W FWD + 5%). */
function modelCosts(trip) {
  const M = model();
  const c = VEHICLES.map((_, v) => M[v].cost(trip));
  c[3] = Math.round(c[2] * WING21_OVER_6W);
  return c;
}

let ROWS = null;
/** Every popular route per origin: published ones first, then the island-priced extras. */
function allRows() {
  if (ROWS) return ROWS;
  ROWS = {};
  for (const [from, rows] of Object.entries(ROUTES)) {
    ROWS[from] = rows.map(([to, costs]) => ({ to, costs: costsOf(costs), markupPct: MARKUP_PCT, estimate: false,
      hub: HUBS[to] }));
    for (const [to, lat, lng] of EXTRA_DESTS[from] || []) {
      const o = { lat: HUBS[from][0], lng: HUBS[from][1] }, d = { lat, lng };
      const a = whereIs(o), b = whereIs(d);
      const trip = a && b && a.island !== b.island ? plan(o, a.island, d, b.island) : null;
      if (!trip) continue;
      ROWS[from].push({ to, costs: modelCosts(trip), markupPct: SEARCH_MARKUP_PCT, estimate: true, hub: [lat, lng, 30] });
    }
  }
  return ROWS;
}

/** Everything the interisland price covers (shown to customers when booking). */
const INCLUDED = [
  'RoRo ferry fare for the truck on every crossing',
  'Port & terminal fees, wharfage and arrastre (cargo handling at the port)',
  'Weighbridge / scale fees at the port',
  'Toll fees on the whole route',
  'Fuel for the whole trip',
  'Driver and helper, including their ferry fare and meals',
  'Door-to-door pick-up and delivery',
  '12% VAT'
];
/** Charges that can apply only in these situations (agreed with the customer first). */
const NOT_INCLUDED = [
  'Storage or waiting charges if the cargo can\'t be loaded or received on schedule',
  'Special permits or escorts for oversized or overweight cargo',
  'Extra loading/unloading crew beyond the driver and helper'
];

/** Price list for customers (KARGADA prices only — no carrier cost). */
function priceList() {
  const origins = {};
  for (const [from, rows] of Object.entries(allRows())) {
    origins[from] = rows.map((r) => ({ to: r.to, estimate: r.estimate, prices: r.costs.map((c) => withMarkup(c, r.markupPct)) }));
  }
  return {
    vehicles: VEHICLES,
    origins,
    includes: INCLUDED,
    excludes: NOT_INCLUDED,
    transit: '1–5 days depending on the route and weather',
    leadHours: 48
  };
}

/** Cost (carrier) and KARGADA price for one table route, or null if not offered. */
function quote(from, to, vehicleId) {
  const rows = allRows()[from];
  const v = VEHICLES.findIndex((x) => x.id === vehicleId);
  if (!rows || v < 0) return null;
  const row = rows.find((r) => r.to === to);
  if (!row) return null;
  const cost = row.costs[v];
  return { from, to, vehicle: VEHICLES[v], cost, price: withMarkup(cost, row.markupPct), markupPct: row.markupPct, estimate: row.estimate };
}

module.exports = { PLAN_WEIGHTS, priceList, quote, searchQuote, model, plan, VEHICLES, ROUTES, PORTS, TABLE_TRIPS, MARKUP_PCT, SEARCH_MARKUP_PCT, HUBS, km, costsOf };
