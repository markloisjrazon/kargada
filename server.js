'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { URL } = require('url');

const fleet = require('./lib/fleet');
const pricing = require('./lib/pricing');
const distance = require('./lib/distance');
const places = require('./lib/places');
const phPlaces = require('./lib/phplaces');
const interisland = require('./lib/interisland');
const legal = require('./lib/legal');
const notify = require('./lib/notify');
const promo = require('./lib/promo');
const news = require('./lib/news');
const tracking = require('./lib/tracking');
const carrier = require('./lib/carrier');
const dispatch = require('./lib/dispatch');
const dispatchProviders = require('./lib/dispatch-providers');
const notifications = require('./lib/notifications');
const demo = require('./lib/demo');
const seo = require('./lib/seo');
const operations = require('./lib/operations');
const recruit = require('./lib/recruit');
const invites = require('./lib/invites');
const store = require('./lib/store');
const { renderInvoice, renderQuotation } = require('./lib/invoice');
const transportify = require('./lib/transportify');
const rateCard = require('./lib/rates');
const auth = require('./lib/auth');
const google = require('./lib/google');
const schedule = require('./lib/schedule');

/**
 * Build stamp appended to local asset URLs. Because it changes whenever a
 * file changes, a new deploy is fetched under a new URL and can never be
 * served from a stale cache entry.
 */
/** Build id = hash of the app's files (public/ + server code), so it changes exactly
 *  when a deploy changes something — independent of file timestamps, which some
 *  build systems reset. Railway's commit id is used when it is available. */
function computeBuildId(dir) {
  const sha = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.SOURCE_COMMIT || '';
  if (sha) return sha.slice(0, 10);
  const h = crypto.createHash('sha1');
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else { h.update(entry.name); h.update(fs.readFileSync(full)); }
    }
  };
  try { walk(dir); h.update(fs.readFileSync(__filename)); } catch (e) { h.update(String(Date.now())); }
  return h.digest('hex').slice(0, 10);
}

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const BUILD_ID = computeBuildId(path.join(__dirname, 'public'));
const NETWORK_TIMEOUT_MS = 4000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

// ---------------------------------------------------------------- helpers --

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limitBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function fetchWithTimeout(url, options = {}) {
  if (typeof fetch !== 'function') throw new Error('fetch unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { 'User-Agent': 'KARGADA/1.0 (logistics booking platform)', ...(options.headers || {}) }
    });
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------ api handlers --

/** The base map. With MAPTILER_KEY set: MapTiler Streets (has 3D buildings).
 *  Without it: OpenFreeMap (no key needed). MAP_STYLE_LIGHT overrides both. */
function mapStyle() {
  if (process.env.MAP_STYLE_LIGHT) return process.env.MAP_STYLE_LIGHT;
  const key = String(process.env.MAPTILER_KEY || '').trim();
  const name = process.env.MAPTILER_STYLE || 'streets-v2';
  if (key) return `https://api.maptiler.com/maps/${encodeURIComponent(name)}/style.json?key=${encodeURIComponent(key)}`;
  return 'https://tiles.openfreemap.org/styles/positron';
}

function apiConfig(res) {
  sendJson(res, 200, {
    app: { name: 'KARGADA', tagline: 'Freight, quoted in seconds.', currency: 'PHP' },
    map: { styleLight: mapStyle(), styleDark: process.env.MAP_STYLE_DARK || mapStyle(), provider: process.env.MAPTILER_KEY ? 'maptiler' : 'openfreemap' },
    fleet: fleet.FLEET,
    services: fleet.SERVICES,
    driverPreferences: fleet.DRIVER_PREFERENCES,
    surcharges: fleet.SURCHARGES,
    kargadaServiceFee: fleet.KARGADA_SERVICE_FEE,
    schedule: schedule.config(),
    rateSource: transportify.configured() ? 'transportify' : 'kargada'
  });
}

/** Address search, best source first:
    1. Photon (OpenStreetMap search built for type-ahead: partial words, typos,
       shops/malls/landmarks, nearest first). Set PHOTON_URL to self-host.
    2. The official PSGC list of every barangay, city and province (offline).
    3. Nominatim, only when the first two find little.
    4. A typed street pinned to the barangay/town named in it. */
/** Looks like a street address or a landmark rather than a barangay / town name. */
const STREETISH = /\d|\b(st|street|ave|avenue|road|rd|blvd|boulevard|highway|hwy|drive|dr|lane|ln|ext|corner|cor|mall|sm|robinsons|hospital|school|university|church|market|terminal|port|airport|building|bldg|tower|plaza|subd|subdivision|village|phase|blk|block|lot|purok|sitio)\b/i;
const PHOTON_URL = (process.env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/$/, '');
const geoCache = new Map();          // query -> { at, results }
const GEO_TTL_MS = 24 * 3600 * 1000;

function photonLabel(p) {
  const city = p.city || p.county || '';
  const parts = [p.name, p.housenumber && p.street ? p.housenumber + ' ' + p.street : p.street,
    p.locality, p.district, city, p.state];
  const seen = new Set();
  const out = parts.filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
  return out.join(', ') + ', Philippines';
}

async function photonSearch(q, near) {
  let url = PHOTON_URL + '/api/?limit=8&bbox=116,4.2,127,21.5&q=' + encodeURIComponent(q);
  if (near) url += `&lat=${near.lat}&lon=${near.lng}&location_bias_scale=0.3`;
  const r = await fetchWithTimeout(url);
  if (!r.ok) return [];
  const data = await r.json();
  return (data.features || [])
    .filter((f) => (f.properties.countrycode || 'PH') === 'PH')
    .map((f) => {
      const p = f.properties;
      const label = photonLabel(p);
      const name = p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || label.split(',')[0];
      return {
        label,
        name,
        region: label.split(', ').slice(1, -1).slice(0, 3).join(', '),
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        kind: p.osm_value || p.type,
        source: 'osm'
      };
    });
}

async function nominatimSearch(q, near) {
  let url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=ph&addressdetails=0&limit=6&q=' +
    encodeURIComponent(q);
  if (near) {
    const d = 1.5;
    url += `&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
  }
  const r = await fetchWithTimeout(url);
  if (!r.ok) return [];
  const data = await r.json();
  return (Array.isArray(data) ? data : []).map((item) => ({
    label: item.display_name,
    name: item.name || item.display_name.split(',')[0],
    region: item.display_name.split(',').slice(1, 3).join(',').trim(),
    lat: Number(item.lat),
    lng: Number(item.lon),
    source: 'osm'
  }));
}

async function apiGeocode(res, query, near) {
  const q = String(query || '').trim().slice(0, 200);
  if (q.length < 2) return sendJson(res, 200, { results: [] });
  const key = q.toLowerCase() + '|' + (near ? near.lat.toFixed(1) + ',' + near.lng.toFixed(1) : '');
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < GEO_TTL_MS) return sendJson(res, 200, { results: hit.results, provider: 'cache' });

  const official = phPlaces.search(q, 6, near);

  let osm = [];
  try { osm = await photonSearch(q, near); } catch (err) { /* fall through */ }
  if (osm.length < 2) {
    // Photon also tries without the "City"/"Municipality" words people often add.
    const loose = q.replace(/\b(city|municipality|of|brgy\.?|barangay)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (loose && loose !== q) { try { osm = osm.concat(await photonSearch(loose, near)); } catch (err) { /* ignore */ } }
  }
  if (osm.length < 2 && !official.length) {
    try { osm = osm.concat(await nominatimSearch(q, near)); } catch (err) { /* offline */ }
  }

  if (STREETISH.test(q) && osm.length < 2) {
    const parts = q.split(',').map((x) => x.trim()).filter(Boolean);
    let street = '', area = null;
    if (parts.length > 1) {
      street = parts[0];
      area = phPlaces.search(parts.slice(1).join(' '), 1, near)[0] || null;
    } else {
      const words = q.split(/\s+/);
      for (let i = 1; i < words.length && !area; i++) {
        const h = phPlaces.search(words.slice(i).join(' '), 1, near)[0];
        if (h) { street = words.slice(0, i).join(' '); area = h; }
      }
    }
    if (area && street) {
      osm.push({ ...area, name: street, label: street + ', ' + area.label, region: 'Street · ' + area.label.replace(/, Philippines$/, ''),
        source: 'street' });
    }
  }

  // A query that IS a barangay/town name ("sibut", "baesa") shows the official
  // entry first; anything else (shops, malls, streets) shows map results first.
  const head = q.split(',')[0].trim().toLowerCase();
  const exactPlace = official.length && official[0].name.toLowerCase().startsWith(head) && !STREETISH.test(q) &&
    !(osm[0] && osm[0].kind && !/^(village|suburb|neighbourhood|hamlet|city|town|municipality|administrative|quarter|locality|district|state|county)$/.test(osm[0].kind));
  const first = exactPlace ? official : osm;
  const second = first === osm ? official : osm;
  const out = [];
  const close = (a, b) => Math.abs(a.lat - b.lat) < 0.003 && Math.abs(a.lng - b.lng) < 0.003;
  for (const r of [...first, ...second]) {
    if (out.length >= 8) break;
    if (out.some((o) => o.name.toLowerCase() === r.name.toLowerCase() && close(o, r))) continue;
    out.push(r);
  }
  if (out.length) {
    geoCache.set(key, { at: Date.now(), results: out });
    if (geoCache.size > 5000) geoCache.delete(geoCache.keys().next().value);
  }
  sendJson(res, 200, { results: out, provider: 'photon+psgc' });
}

/** Address of a map point (for a dragged pin): Photon reverse, else the nearest barangay. */
async function apiReverse(res, lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < PH_BOUNDS.minLat || lat > PH_BOUNDS.maxLat ||
      lng < PH_BOUNDS.minLng || lng > PH_BOUNDS.maxLng) {
    return sendJson(res, 400, { error: 'That point is outside the Philippines.' });
  }
  const area = phPlaces.nearest(lat, lng);
  let street = null;
  try {
    const r = await fetchWithTimeout(`${PHOTON_URL}/reverse?lat=${lat}&lon=${lng}&limit=1&radius=0.15`);
    if (r.ok) {
      const f = ((await r.json()).features || [])[0];
      if (f && (f.properties.countrycode || 'PH') === 'PH') {
        const p = f.properties;
        street = p.name && p.osm_key !== 'highway' && p.osm_key !== 'place' ? p.name
          : [p.housenumber, p.street || (p.osm_key === 'highway' ? p.name : '')].filter(Boolean).join(' ') || null;
      }
    }
  } catch (err) { /* offline: barangay only */ }
  const base = area ? area.label : 'Philippines';
  const label = street && !base.toLowerCase().startsWith(street.toLowerCase()) ? street + ', ' + base : base;
  sendJson(res, 200, { label, name: street || (area && area.name) || 'Pinned location', lat, lng });
}

/** Road distance: OSRM when reachable, geometric estimate otherwise. */
async function apiRoute(res, body) {
  const points = Array.isArray(body.points) ? body.points : [];
  if (points.length < 2) {
    return sendJson(res, 400, { error: 'At least a pickup and one destination are required.' });
  }
  for (const p of points) {
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number') {
      return sendJson(res, 400, { error: 'Each point needs numeric lat and lng.' });
    }
  }

  const r = await distance.route(points);
  sendJson(res, 200, r);
}

// ----------------------------------------------------------- pricing --

const validPoint = (p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));

/** Pick-up followed by drop-offs, from either {points} or {pickup, destinations}. */
function routePoints(body) {
  const pts = Array.isArray(body.points)
    ? body.points
    : [body.pickup].concat(Array.isArray(body.destinations) ? body.destinations : []);
  return pts.filter(validPoint);
}

/** Live Transportify fares for the whole fleet, or null to use the rate card. */
function fleetRates(body) {
  return transportify.ratesForFleet(fleet.FLEET, routePoints(body), {
    schedulingMode: body.schedulingMode,
    pickupAt: body.pickupAt
  });
}

/** Server-side quote: the browser never decides a price. */
/** Server-side price for a request. The pick-up time and mode are checked here (throws 400 if unavailable). */
async function quoteFor(body) {
  const pick = schedule.resolvePickup(body, body.vehicleId);
  const rates = await fleetRates(body);
  const points = routePoints(body);
  return pricing.buildQuote({
    vehicleId: body.vehicleId,
    distanceKm: body.distanceKm,
    stops: body.stops || Math.max(1, points.length - 1),
    services: body.services,
    driverPreference: body.driverPreference,
    pickupAt: pick.pickupAt,
    schedulingMode: pick.mode,
    quickOption: pick.quickOption,
    fullDay: pick.fullDay,
    availableText: schedule.availableText(pick),
    providerFare: rates && rates[body.vehicleId]
  });
}

async function apiQuote(res, body) {
  sendJson(res, 200, await quoteFor(body));
}

/** Fare per vehicle for the vehicle list, before one is chosen. */
async function apiRates(res, body) {
  const live = await fleetRates(body);
  if (live) {
    // Customers see KARGADA's price (carrier cost + markup), never the carrier's own fare.
    const m = 1 + rateCard.markupPct / 100;
    const out = {};
    for (const [id, r] of Object.entries(live)) out[id] = { amount: r2(r.amount * m), distanceKm: r.distanceKm };
    return sendJson(res, 200, { source: 'kargada', rates: out });
  }
  // No live provider: return the calibrated KARGADA rate-card fare per vehicle
  // for this route, so the vehicle cards match the quote exactly.
  const points = routePoints(body);
  let km = Number(body.distanceKm) || 0;
  if (!km && points.length >= 2) km = distance.correct(pricing.estimateRouteKm(points), points).km;
  const out = {};
  if (km > 0) {
    for (const v of fleet.FLEET) {
      const amount = rateCard.fareFor(v.id, km);
      if (amount) out[v.id] = { amount, distanceKm: km };
    }
  }
  sendJson(res, 200, { source: 'kargada', rates: out });
}

async function apiCreateQuotation(res, body, user) {
  const points = routePoints(body);
  if (points.length < 2) return sendJson(res, 400, { error: 'A pick-up and at least one drop-off are required.' });
  const fullQuote = await quoteFor(body);
  // Vouchers: 'auto' picks the customer's best usable one; a code uses that one; '' means none.
  const want = String(body.coupon == null ? 'auto' : body.coupon).trim();
  let picked = null, couponError = null;
  if (fullQuote && !fullQuote.error && want) {
    const v = voucherFor(user, want, 'regular', fullQuote.total, voucherMaxFor('regular', fullQuote));
    if (v.coupon) picked = v; else couponError = v.error || null;
  }
  const quote = picked ? promo.applyDiscount(fullQuote, picked.spec, 'vatable') : fullQuote;
  const quotation = store.createQuotation({
    userId: user.id,
    pickup: points[0],
    destinations: points.slice(1),
    schedulingMode: fullQuote.schedulingMode,
    quickOption: fullQuote.quickOption,
    pickupAt: fullQuote.pickupAt,
    quote
  });
  sendJson(res, 201, { ...quotation, quote: hideCost(quotation.quote), fullQuote: hideCost(fullQuote), coupon: picked ? picked.coupon : null, couponError });
}

/** Admins and staff run the dashboard; only admins change prices, rates, alerts, roles and deletions. */
const isTeam = (u) => !!u && (u.role === 'admin' || u.role === 'staff');
const ROLES = ['customer', 'staff', 'admin'];

/** Customers never see what KARGADA pays the carrier. */
const hideCost = (q) => (q && typeof q === 'object' && 'carrierCost' in q ? (({ carrierCost: _c, carrierTypeId: _t, ...rest }) => rest)(q) : q);

const canSee = (user, record) => !!record && (isTeam(user) || record.userId === user.id);

/** What a customer sees of an order: driver details only once approved, no internal fields. */
function forCustomer(b, user) {
  if (!b || isTeam(user)) return b;
  const { driver, pricing, interisland: _cost, driverToken: _dt, carrier, ...rest } = b;
  rest.quote = hideCost(rest.quote);
  rest.confirmEta = b.confirmEta ? { at: b.confirmEta.at } : null;
  rest.incentive = Boolean(b.incentive);
  rest.waits = waitView(b);
  delete rest.waitLog;
  if (carrier) rest.carrier = { trackingUrl: carrier.trackingUrl || null, pod: carrier.pod || [], status: carrier.status || null };
  const shown = driver && (b.status === 'CONFIRMED' || b.status === 'COMPLETED');
  return {
    ...rest,
    assignedDriver: shown ? b.assignedDriver : null,
    driver: shown ? { name: driver.name, phone: driver.phone, vehicleType: driver.vehicleType,
      plateNumber: driver.plateNumber, vehicleModel: driver.vehicleModel, vehicleColor: driver.vehicleColor } : null
  };
}

/** Customers pay KARGADA first (bank transfer or cash); partners on a billed account pay later. */
const payMethod = (m) => (['bank', 'cash', 'billed'].includes(m) ? m : 'bank');
const PAY_LABEL = { bank: 'Bank transfer', cash: 'Cash to KARGADA', billed: 'Pay after trip' };
/** Pay-after-trip is only for accounts an Admin approved (and the team itself). */
const canPayLater = (u) => !!u && (u.payLater === true || isTeam(u));
const PAY_LATER_DENIED = 'Pay after trip is only for approved partners. Choose Bank transfer or Cash to KARGADA — or ask KARGADA to approve your account.';
const payInfo = () => ({
  bankName: process.env.PAY_BANK_NAME || '', accountName: process.env.PAY_ACCOUNT_NAME || '', accountNo: process.env.PAY_ACCOUNT_NO || '',
  cashWhere: process.env.PAY_CASH_INSTRUCTIONS || 'Pay cash to KARGADA staff before your pick-up; ask for an acknowledgment.',
  note: process.env.PAY_NOTE || ''
});

const CANCELLABLE = new Set(['SEARCHING', 'PENDING', 'CONFIRMED']);

function apiCancelBooking(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!canSee(user, booking)) return sendJson(res, 404, { error: 'Order not found' });
  if (booking.status === 'CANCELLED') return sendJson(res, 200, booking);
  if (!CANCELLABLE.has(booking.status)) {
    return sendJson(res, 409, { error: 'This order can no longer be cancelled.' });
  }
  const updated = store.updateBooking(id, {
    status: 'CANCELLED',
    cancelledAt: new Date().toISOString(),
    cancelledBy: isTeam(user) ? 'admin' : 'customer',
    cancelReason: String((body && body.reason) || '').slice(0, 300)
  });
  notify.cancelled(updated);
  dispatchOnCancel(updated, isTeam(user) ? user.email : 'customer', updated.cancelReason);
  notifyCancelled(updated, !isTeam(user));
  if (updated.carrier && updated.carrier.id) carrier.cancel(id).catch(() => {});
  sendJson(res, 200, forCustomer(updated, user));
}

// ------------------------------------------------------------ driver tips --
// A customer can add a tip while KARGADA is still finding a driver. The tip is
// passed in full to the driver: it is shown apart from the order total, is not
// part of KARGADA's sales or VAT, and the dispatcher adds the same amount on the
// trucking partner's booking (e.g. Transportify's "Add Tip").
const TIP_MIN = 20;
const TIP_MAX = Number(process.env.TIP_MAX) > 0 ? Number(process.env.TIP_MAX) : 1000;
const TIPPABLE = new Set(['SEARCHING', 'PENDING']);
const tipAmount = (b) => (b && b.tip && b.tip.amount) || 0;

function apiAddTip(res, id, body, user) {
  const b = store.getBooking(id);
  if (!canSee(user, b) || isTeam(user)) return sendJson(res, 404, { error: 'Order not found' });
  if (!TIPPABLE.has(b.status) || b.driver) return sendJson(res, 409, { error: 'A driver is already assigned, so a tip can no longer be added here.' });
  if (b.interisland) return sendJson(res, 400, { error: 'Tips are not available for interisland orders.' });
  const add = Number(body && body.amount);
  if (!Number.isInteger(add) || add < TIP_MIN) return sendJson(res, 400, { error: `Enter a whole amount of at least ₱${TIP_MIN}.` });
  const total = tipAmount(b) + add;
  if (total > TIP_MAX) return sendJson(res, 400, { error: `Tips can add up to ₱${TIP_MAX.toLocaleString('en-PH')} per order.` });
  const at = new Date().toISOString();
  const prev = b.tip || {};
  const tip = { amount: total, history: [...(prev.history || []), { at, add }],
    receivedAt: null, receivedBy: null,                                  // a new amount must be collected again
    forwardedAt: null, forwardedBy: null };                              // …and added again on the partner's booking
  const updated = store.updateBooking(id, { tip });
  console.log('[tip]', id, '+₱' + add, '→ ₱' + total);
  sendJson(res, 200, forCustomer(updated, user));
}

// ------------------------------------------------------------ waiting time --
// The dispatcher records when the truck started waiting at a stop (typed in by
// hand) and, later, when it ended. After the free time, every started hour is
// charged at the hourly rate and added to the order as a "Waiting time" line, so
// the total the customer pays, the invoice and VAT all include it. While the
// wait is still running the charge goes up on its own each new hour.
// Defaults follow the partner's published rules: small vehicles 60 min free then
// ₱100/hour (₱50 per 30 min); big trucks and wing vans 6 hours free then ₱200/hour.
const WAIT_BIG = new Set(['open_truck_21', 'fwd_truck_6w', 'wing_van_32', 'wing_van_40']);
function waitDefaults(b) {
  const vid = b && b.quote && b.quote.vehicle && b.quote.vehicle.id;
  return WAIT_BIG.has(vid) ? { freeMinutes: 360, ratePerHour: 200 } : { freeMinutes: 60, ratePerHour: 100 };
}
const WAITABLE = new Set(['CONFIRMED', 'COMPLETED']);
function stopName(b, stop) {
  if (stop === -1) return 'All stops';
  if (stop === 0) return 'Pick-up';
  const n = (b.destinations || []).length;
  return n > 1 ? 'Drop-off ' + stop : 'Drop-off';
}
/** One wait's time and charge right now (or at its end / the order's end). */
function waitCalc(b, w, now = Date.now()) {
  // Typed-in fee: the hours and the hourly rate are set by hand, no clock.
  if (w.mode === 'manual') return { minutes: Math.round(w.hours * 60), billableMinutes: Math.round(w.hours * 60), hours: w.hours, amount: r2(w.hours * w.ratePerHour), running: false };
  const start = Date.parse(w.startedAt);
  const orderEnd = b.completedAt || b.cancelledAt;
  let end = w.endedAt ? Date.parse(w.endedAt) : now;
  if (!w.endedAt && orderEnd) end = Math.min(end, Date.parse(orderEnd));
  const minutes = Math.max(0, Math.floor((end - start) / 60000));
  const billableMinutes = Math.max(0, minutes - (w.freeMinutes || 0));
  const hours = Math.ceil(billableMinutes / 60);
  return { minutes, billableMinutes, hours, amount: r2(hours * w.ratePerHour), running: !w.endedAt && !orderEnd };
}
function waitView(b) {
  const vat = (b.vatType || 'vatable') === 'vatable';
  return (b.waits || []).map((w) => {
    const c = waitCalc(b, w);
    return { id: w.id, mode: w.mode || 'timed', note: w.note || '', stop: w.stop, stopName: stopName(b, w.stop), startedAt: w.startedAt || null, endedAt: w.endedAt || null,
      ratePerHour: w.ratePerHour, freeMinutes: w.freeMinutes, ...c, charged: vat ? c.amount : r2(c.amount / 1.12) };
  });
}
/** The quote with its "Waiting time" lines set from the order's waits (none = removed). */
function withWaitLines(q, b, waits) {
  const vatType = b.vatType || 'vatable';
  const vatable = vatType === 'vatable';
  const old = r2((q.lines || []).filter((l) => l.code === 'WAITING').reduce((t, l) => t + l.amount, 0));
  const lines = (q.lines || []).filter((l) => l.code !== 'WAITING');
  let add = 0;
  for (const w of waits || []) {
    const c = waitCalc(b, w);
    if (!(c.amount > 0)) continue;
    const amount = vatable ? c.amount : r2(c.amount / 1.12);
    const unit = vatable ? w.ratePerHour : r2(w.ratePerHour / 1.12);
    add = r2(add + amount);
    lines.push({ code: 'WAITING', waitId: w.id, qty: c.hours, unit, amount,
      label: `Waiting time — ${stopName(b, w.stop)}, ${c.hours} h × ₱${unit.toLocaleString('en-PH')}` + (w.mode !== 'manual' && w.freeMinutes ? ` (after ${w.freeMinutes >= 60 && w.freeMinutes % 60 === 0 ? w.freeMinutes / 60 + ' h' : w.freeMinutes + ' min'} free)` : '') });
  }
  const total = r2((q.total || 0) - old + add);
  const vatableSales = vatable ? r2(total / 1.12) : total;
  return { ...q, lines, total, breakdown: { ...(q.breakdown || {}), total, vatableSales, vat: vatable ? r2(total - vatableSales) : 0 } };
}
const stripWaiting = (q, b) => withWaitLines(q, b, []);
const keepWaiting = (q, b) => ((b.waits || []).length ? withWaitLines(q, b, b.waits) : q);

/** Bring the order's waiting lines up to date; returns the updated order when the total changed. */
function refreshWaiting(id) {
  const b = store.getBooking(id);
  if (!b || !(b.waits || []).length) return b;
  const quote = withWaitLines(b.quote, b, b.waits);
  const sig = (q) => q.lines.filter((l) => l.code === 'WAITING').map((l) => l.waitId + ':' + l.amount).join('|') + '#' + q.total;
  if (sig(quote) === sig(b.quote)) return b;
  console.log('[waiting]', id, '₱' + b.quote.total, '→ ₱' + quote.total);
  return store.updateBooking(id, { quote });
}
// A running wait goes up one hour at a time; check often so the total never lags.
setInterval(() => {
  try {
    for (const b of store.listBookings(100000, (x) => (x.waits || []).some((w) => !w.endedAt && w.mode !== 'manual') && !x.cancelledAt)) refreshWaiting(b.id);
  } catch (e) { console.error('[waiting] tick', e.message); }
}, 20 * 1000).unref();

/**
 * POST /api/admin/bookings/:id/waiting
 *   { action: 'save', id?, stop, startedAt, endedAt?, ratePerHour, freeMinutes }
 *   { action: 'stop', id, endedAt? }   { action: 'remove', id }
 */
function apiAdminWaiting(res, id, body, user) {
  const b = store.getBooking(id);
  if (!b) return sendJson(res, 404, { error: 'Order not found' });
  if (b.interisland) return sendJson(res, 400, { error: 'Waiting time is not used on interisland orders.' });
  if (!WAITABLE.has(b.status)) return sendJson(res, 409, { error: 'Waiting time can be added once a driver is assigned.' });
  const waits = [...(b.waits || [])];
  const at = new Date().toISOString();
  const time = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : NaN; };
  const action = String(body.action || 'save');
  const idx = body.id ? waits.findIndex((w) => w.id === body.id) : -1;
  if ((action === 'stop' || action === 'remove' || body.id) && idx < 0) return sendJson(res, 404, { error: 'That waiting time was not found.' });
  let note;
  if (action === 'remove') {
    note = 'removed ' + stopName(b, waits[idx].stop);
    waits.splice(idx, 1);
  } else if (action === 'stop') {
    if (waits[idx].mode === 'manual') return sendJson(res, 400, { error: 'A typed-in waiting fee has no clock to stop.' });
    const end = body.endedAt ? time(body.endedAt) : Date.now();
    if (!Number.isFinite(end)) return sendJson(res, 400, { error: 'Enter a valid end time.' });
    if (end <= time(waits[idx].startedAt)) return sendJson(res, 400, { error: 'The end time must be after the start time.' });
    if (end > Date.now() + 5 * 60000) return sendJson(res, 400, { error: 'The end time can\'t be in the future.' });
    waits[idx] = { ...waits[idx], endedAt: new Date(end).toISOString(), endedBy: user.email };
    note = 'stopped ' + stopName(b, waits[idx].stop);
  } else if (action === 'manual') {
    // Typed-in waiting fee: hours × hourly rate, added to the order (and its invoice) as is.
    const stop = Number(body.stop);
    if (!Number.isInteger(stop) || stop < -1 || stop > (b.destinations || []).length) return sendJson(res, 400, { error: 'Choose the stop for this waiting fee.' });
    const hours = Math.round(Number(body.hours) * 100) / 100;
    if (!(hours > 0 && hours <= 240)) return sendJson(res, 400, { error: 'Enter the waiting hours, from 0.25 to 240.' });
    const rate = Math.round(Number(body.ratePerHour) * 100) / 100;
    if (!(rate > 0 && rate <= 5000)) return sendJson(res, 400, { error: 'Enter a rate per hour from ₱1 to ₱5,000.' });
    if (idx >= 0 && waits[idx].mode !== 'manual') return sendJson(res, 400, { error: 'That one uses start and end times. Edit it there instead.' });
    const w = { ...(idx >= 0 ? waits[idx] : { id: 'w' + crypto.randomBytes(4).toString('hex'), createdAt: at, createdBy: user.email }),
      mode: 'manual', stop, hours, ratePerHour: rate, freeMinutes: 0, startedAt: null, endedAt: null,
      note: String(body.note || '').trim().slice(0, 200), updatedAt: at, updatedBy: user.email };
    if (idx >= 0) waits[idx] = w; else waits.push(w);
    note = (idx >= 0 ? 'edited typed-in fee ' : 'added typed-in fee ') + stopName(b, stop) + ` ${hours} h × ₱${rate}`;
  } else if (action === 'save') {
    const stop = Number(body.stop);
    if (!Number.isInteger(stop) || stop < 0 || stop > (b.destinations || []).length) return sendJson(res, 400, { error: 'Choose the stop where the truck is waiting.' });
    const start = time(body.startedAt);
    if (!Number.isFinite(start)) return sendJson(res, 400, { error: 'Enter the time the waiting started.' });
    if (start > Date.now() + 5 * 60000) return sendJson(res, 400, { error: 'The start time can\'t be in the future.' });
    if (start < Date.now() - 14 * 86400000) return sendJson(res, 400, { error: 'The start time is more than 14 days ago.' });
    let end = null;
    if (body.endedAt) {
      end = time(body.endedAt);
      if (!Number.isFinite(end)) return sendJson(res, 400, { error: 'Enter a valid end time, or leave it blank while the truck is still waiting.' });
      if (end <= start) return sendJson(res, 400, { error: 'The end time must be after the start time.' });
      if (end > Date.now() + 5 * 60000) return sendJson(res, 400, { error: 'The end time can\'t be in the future.' });
    }
    const rate = Math.round(Number(body.ratePerHour) * 100) / 100;
    if (!(rate > 0 && rate <= 5000)) return sendJson(res, 400, { error: 'Enter an hourly rate from ₱1 to ₱5,000.' });
    const free = Number(body.freeMinutes == null || body.freeMinutes === '' ? 0 : body.freeMinutes);
    if (!Number.isInteger(free) || free < 0 || free > 1440) return sendJson(res, 400, { error: 'Free time must be 0 to 1,440 minutes.' });
    if (idx < 0 && waits.some((w) => w.stop === stop && w.mode !== 'manual')) return sendJson(res, 409, { error: stopName(b, stop) + ' already has a waiting time. Edit that one instead.' });
    const w = { ...(idx >= 0 ? waits[idx] : { id: 'w' + crypto.randomBytes(4).toString('hex'), createdAt: at, createdBy: user.email }),
      stop, startedAt: new Date(start).toISOString(), endedAt: end ? new Date(end).toISOString() : null,
      ratePerHour: rate, freeMinutes: free, updatedAt: at, updatedBy: user.email };
    if (idx >= 0 && waits[idx].mode === 'manual') return sendJson(res, 400, { error: 'That one is a typed-in fee. Edit it with Add waiting fee.' });
    if (idx >= 0) waits[idx] = w; else waits.push(w);
    note = (idx >= 0 ? 'edited ' : 'started ') + stopName(b, stop);
  } else return sendJson(res, 400, { error: 'Unknown action.' });
  const next = { ...b, waits };
  const quote = withWaitLines(b.quote, next, waits);
  const log = [...(b.waitLog || []), { at, by: user.email, note, from: b.quote.total, to: quote.total }];
  store.updateBooking(id, { waits, quote, waitLog: log });
  console.log('[waiting]', id, note, '₱' + b.quote.total, '→ ₱' + quote.total, 'by', user.email);
  sendJson(res, 200, withCustomer(store.getBooking(id)));
}

/** POST /api/admin/bookings/:id/tip  { action: 'received' | 'forwarded' } */
function apiAdminTip(res, id, body, user) {
  const b = store.getBooking(id);
  if (!b) return sendJson(res, 404, { error: 'Order not found' });
  if (!tipAmount(b)) return sendJson(res, 400, { error: 'This order has no tip.' });
  const at = new Date().toISOString();
  const tip = { ...b.tip };
  if (body.action === 'received') { tip.receivedAt = at; tip.receivedBy = user.email; }
  else if (body.action === 'forwarded') { tip.forwardedAt = at; tip.forwardedBy = user.email; }
  else return sendJson(res, 400, { error: 'Unknown action.' });
  sendJson(res, 200, store.updateBooking(id, { tip }));
}

// ------------------------------------------------- finding-a-driver countdown --
// The countdown the customer sees is a real confirmation estimate the dispatcher
// copies from the trucking partner (e.g. Transportify's "Confirming in 05m 45s").
// The "incentive" line shows only when the dispatcher actually added one.
/** POST /api/admin/bookings/:id/finding  { etaMinutes?: 1..240 | null, incentive?: boolean } */
function apiAdminFinding(res, id, body, user) {
  const b = store.getBooking(id);
  if (!b) return sendJson(res, 404, { error: 'Order not found' });
  if (!TIPPABLE.has(b.status)) return sendJson(res, 409, { error: 'This order is no longer finding a driver.' });
  const at = new Date().toISOString();
  const patch = {};
  if ('etaMinutes' in body) {
    if (body.etaMinutes === null || body.etaMinutes === '') patch.confirmEta = null;
    else {
      const m = Number(body.etaMinutes);
      if (!(m >= 1 && m <= 240)) return sendJson(res, 400, { error: 'Enter between 1 and 240 minutes.' });
      patch.confirmEta = { at: new Date(Date.now() + Math.round(m * 60) * 1000).toISOString(), setAt: at, setBy: user.email };
    }
  }
  if ('incentive' in body) patch.incentive = body.incentive ? { at, by: user.email } : null;
  if (!Object.keys(patch).length) return sendJson(res, 400, { error: 'Nothing to change.' });
  sendJson(res, 200, store.updateBooking(id, patch));
}

// ------------------------------------------------------------ accounts --

// ------------------------------------------------------- consent (RA 10173) --
// Railway's proxy appends the real client address as the LAST X-Forwarded-For
// entry; earlier entries come from the client and can be forged.
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();

/**
 * Check that the user ticked the required agreements, and log the acceptance.
 * Returns an error message, or null when consent is valid.
 */
function takeConsent(req, body, user, context, docs, ref) {
  const c = body && body.consent;
  if (!c || docs.some((d) => c[d] !== true)) {
    const names = { privacy: 'the Privacy Notice', terms: 'the Terms of Service', carriage: 'the Terms of Carriage' };
    return 'Please agree to ' + docs.map((d) => names[d]).join(' and ') + ' to continue.';
  }
  store.addConsent({
    userId: user ? user.id : null,
    context,                                   // 'signup' | 'booking' | 'interisland'
    ref: ref || null,                          // order number once created
    documents: Object.fromEntries(docs.map((d) => [d, legal.LEGAL_VERSIONS[d]])),
    ip: clientIp(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 300)
  });
  return null;
}

function apiSignup(req, res, body) {
  const name = String(body.name || '').trim();
  const email = store.normEmail(body.email);
  const phone = store.normPhone(body.phone);
  const password = String(body.password || '');
  if (!name) return sendJson(res, 400, { error: 'Please enter your name.' });
  if (!/^9\d{9}$/.test(phone)) return sendJson(res, 400, { error: 'Enter a valid mobile number, e.g. 9171234567.' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
  if (password.length < 8) return sendJson(res, 400, { error: 'Use a password of at least 8 characters.' });
  if (body.passwordConfirm != null && String(body.passwordConfirm) !== password) return sendJson(res, 400, { error: 'Passwords don\'t match. Please type the same password in both fields.' });
  if (store.findUser(phone) || (email && store.findUser(email))) {
    return sendJson(res, 409, { error: 'An account with this mobile number or email already exists. Log in instead.' });
  }
  const c = body.consent;
  if (!c || c.privacy !== true || c.terms !== true) {
    return sendJson(res, 400, { error: 'Please agree to the Privacy Notice and Terms of Service to create an account.' });
  }
  const user = store.createUser({ name, email, phone, passwordHash: auth.hashPassword(password) });
  takeConsent(req, body, user, 'signup', ['privacy', 'terms']);
  notify.signup(user);
  auth.logIn(req, res, user);
  sendJson(res, 201, { user: auth.publicUser(user) });
}

function apiLogin(req, res, body) {
  if (auth.tooManyAttempts(req)) {
    return sendJson(res, 429, { error: 'Too many attempts. Please wait 15 minutes and try again.' });
  }
  const user = store.findUser(body.identifier);
  if (!user || !auth.verifyPassword(body.password, user.passwordHash)) {
    auth.noteFailedAttempt(req);
    return sendJson(res, 401, { error: 'Wrong mobile number, email or password.' });
  }
  auth.clearAttempts(req);
  auth.logIn(req, res, user);
  sendJson(res, 200, { user: auth.publicUser(user) });
}

// --------------------------------------------------------------- admin --

const ADMIN_STATUSES = new Set(['SEARCHING', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED']);

function withCustomer(b) {
  const u = b.userId ? store.getUser(b.userId) : null;
  return { ...b, account: u ? auth.publicUser(u) : null, pricingInfo: pricingOf(b), waitInfo: waitView(b), waitDefaults: waitDefaults(b),
    consents: store.listConsents((c) => c.ref === b.id) };
}

// -------------------------------------------------------- admin: rates --
function apiAdminSaveRates(res, body, user) {
  const ids = new Set(fleet.FLEET.map((v) => v.id));
  const cards = {};
  for (const [id, c] of Object.entries(body.cards || {})) {
    if (!ids.has(id)) continue;
    const err = rateCard.checkCard(c);
    if (err) return sendJson(res, 400, { error: (fleet.FLEET.find((v) => v.id === id) || {}).name + ': ' + err + '.' });
    cards[id] = c;
  }
  const markupPct = Number(body.markupPct || 0);
  if (!(markupPct >= 0 && markupPct <= 300)) return sendJson(res, 400, { error: 'Markup must be between 0% and 300%.' });
  const settings = { cards, markupPct, updatedAt: new Date().toISOString(), updatedBy: user.email };
  try { store.saveRateSettings(settings); } catch (e) { return sendJson(res, 500, { error: 'Could not save rates: ' + e.message }); }
  rateCard.applySettings(settings);
  fleet.syncFleetRates();
  rebuildRateTable();
  console.log('[rates] rate card updated by', user.email, '· markup', markupPct + '%');
  sendJson(res, 200, { ...rateCard.settingsView(), updatedAt: settings.updatedAt, updatedBy: settings.updatedBy,
    names: Object.fromEntries(fleet.FLEET.map((v) => [v.id, v.name])) });
}

// ------------------------------------------------- admin: notifications --
/** Things a customer did that the admin should see: new orders, cancellations, messages, sign-ups. */
function adminNotifications(admin) {
  const seen = admin.notifSeenAt || '';
  const read = new Set(admin.notifRead || []);
  const since = notifications.startedAt();   // newer orders/cancellations come from the Notification Center
  const events = notifications.adminInbox().map((n) => ({ id: 'n-' + n.id, type: n.event, at: n.sentAt || n.createdAt, bookingId: n.bookingId,
    title: n.subject, text: n.body, go: n.go || 'dispatch' }));
  for (const b of store.listBookings(2000)) {
    const who = (b.contact && b.contact.name) || 'A customer';
    const mine = b.userId && b.userId === admin.id;   // the admin's own test orders
    if (!mine) {
      if (b.createdAt < since) events.push({ id: 'o-' + b.id, type: 'order', at: b.createdAt, bookingId: b.id,
        title: 'New order ' + b.id, text: who + ' · ' + b.quote.vehicle.name + ' · ₱' + b.quote.total.toLocaleString('en-PH', { minimumFractionDigits: 2 }) });
      if (b.status === 'CANCELLED' && b.cancelledBy !== 'admin' && b.cancelledAt && b.cancelledAt < since) {
        events.push({ id: 'c-' + b.id, type: 'cancel', at: b.cancelledAt, bookingId: b.id,
          title: 'Order cancelled by customer', text: b.id + ' · ' + who + (b.cancelReason ? ' · "' + b.cancelReason + '"' : '') });
      }
    }
    if (!mine) for (const [i, t] of ((b.tip && b.tip.history) || []).entries()) {
      events.push({ id: 't-' + b.id + '-' + i, type: 'tip', at: t.at, bookingId: b.id,
        title: 'Tip added: +₱' + t.add + ' on ' + b.id, text: who + ' · tip now ₱' + b.tip.amount + ' — collect it and add the same tip on the trucking partner' });
    }
    for (const m of b.messages || []) {
      if (m.sender !== 'customer' || (m.byUserId && m.byUserId === admin.id)) continue;
      events.push({ id: 'm-' + m.id, type: 'message', at: m.at, bookingId: b.id,
        title: 'Message from ' + who, text: b.id + ' · ' + String(m.text).slice(0, 90) });
    }
  }
  for (const u of store.listUsers()) {
    if (isTeam(u) || !u.createdAt) continue;
    events.push({ id: 'u-' + u.id, type: 'signup', at: u.createdAt, title: 'New customer signed up',
      text: (u.name || 'Customer') + (u.email ? ' · ' + u.email : u.phone ? ' · +63 ' + u.phone : '') });
  }
  for (const d of store.listDrivers()) {
    const c = compliance(d);
    if (c.status !== 'expired' && c.status !== 'expiring') continue;
    // Dated the morning of the day it became urgent, so it shows once as unread.
    const at = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    events.push({ id: 'd-' + d.id + '-' + at.slice(0, 10), type: 'compliance', at, driverId: d.id,
      title: (c.status === 'expired' ? 'Expired documents: ' : 'Documents expiring: ') + d.name,
      text: [...c.blocking, ...c.warnings.filter((w) => /expires/.test(w))].join(' · ') });
  }
  events.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const isUnread = (e) => String(e.at) > seen && !read.has(e.id);
  const list = events.slice(0, 60).map((e) => ({ ...e, unread: isUnread(e) }));
  return { unread: events.filter(isUnread).length, notifications: list };
}

// ------------------------------------------------- admin: Transportify --
async function apiTransportifyStatus(req, res) {
  const out = { configured: transportify.configured(), env: transportify.env(), base: transportify.baseUrl(),
    webhookUrl: (process.env.PUBLIC_URL || ('https://' + req.headers.host)).replace(/\/+$/, '') + '/api/webhooks/transportify',
    webhookKeySet: Boolean(process.env.TRANSPORTIFY_WEBHOOK_KEY), autoDispatch: process.env.TRANSPORTIFY_AUTO_DISPATCH === 'true',
    paymentType: (process.env.TRANSPORTIFY_PAYMENT_TYPE || 'credit').toLowerCase(), profile: null, vehicleTypes: [], error: null };
  if (out.configured) {
    try { out.profile = await transportify.userProfile(); } catch (e) { out.error = e.message; }
    try {
      const types = await transportify.vehicleTypes();
      let map = {}; try { map = JSON.parse(process.env.TRANSPORTIFY_VEHICLE_MAP || '{}'); } catch (e) { /* ignore */ }
      out.vehicleTypes = types.map((t) => ({ id: t.id, name: t.name, kg: t.cargo_weight, cbm: t.cargo_cubic_meter }));
      out.mapping = fleet.FLEET.map((v) => {
        const forced = map[v.id];
        const t = forced != null ? types.find((x) => String(x.id) === String(forced))
          : types.filter((x) => Number(x.cargo_weight) >= v.capacityKg).sort((a, z) => a.cargo_weight - z.cargo_weight)[0];
        return { kargada: v.name, kargadaId: v.id, capacityKg: v.capacityKg, transportify: t ? t.name + ' (#' + t.id + ', ' + t.cargo_weight + ' kg)' : '—', forced: forced != null };
      });
    } catch (e) { out.error = out.error || e.message; }
  }
  sendJson(res, 200, out);
}

// ----------------------------------------------------- admin: finance --
const EXPENSE_CATS = ['Fuel & tolls', 'Salaries & wages', 'Marketing & ads', 'Software & subscriptions', 'Office & rent',
  'Utilities & internet', 'Taxes & permits', 'Bank & payment fees', 'Repairs & maintenance', 'Professional fees', 'Other'];

/** One row per order with everything the finance dashboard needs. */
function financeRow(b) {
  const q = b.quote || {};
  const bd = q.breakdown || {};
  const p = pricingOf(b);
  const u = b.userId ? store.getUser(b.userId) : null;
  const total = r2(q.total || 0);
  const vatType = b.vatType || 'vatable';
  return {
    id: b.id, invoiceNo: b.invoiceNo || null, status: b.status,
    date: b.completedAt || b.confirmedAt || b.pickupAt || b.createdAt,
    createdAt: b.createdAt, completedAt: b.completedAt || null,
    customer: (b.contact && (b.contact.company || b.contact.name)) || (u && u.name) || '—',
    kind: b.interisland ? 'Interisland' : 'City / provincial',
    vehicle: (q.vehicle && q.vehicle.name) || '—',
    total, vatType,
    vatableSales: vatType === 'vatable' ? r2(bd.vatableSales != null ? bd.vatableSales : total / 1.12) : 0,
    vat: vatType === 'vatable' ? r2(bd.vat != null ? bd.vat : total - total / 1.12) : 0,
    zeroRated: vatType === 'zero_rated' ? total : 0, exempt: vatType === 'exempt' ? total : 0,
    cost: r2(p.cost || 0), discount: r2((q.discount && q.discount.amount) || 0),
    paymentMethod: b.paymentMethod || 'cash', paid: Boolean(b.paidAt), paidAt: b.paidAt || null, paidRef: b.paidRef || ''
  };
}

function apiAdminFinance(res) {
  const rows = store.listBookings(100000).map(financeRow);
  sendJson(res, 200, { orders: rows, expenses: store.listExpenses(), categories: EXPENSE_CATS, generatedAt: new Date().toISOString() });
}

function apiAdminMarkPaid(res, id, body, admin) {
  const b = store.getBooking(id);
  if (!b) return sendJson(res, 404, { error: 'Order not found' });
  if (b.status === 'CANCELLED') return sendJson(res, 409, { error: 'A cancelled order can\'t be marked paid.' });
  const paid = body.paid !== false;
  const wasPaid = !!b.paidAt;
  const now = new Date().toISOString();
  // A tip already on the order was part of the amount the customer was asked to pay.
  const tipPatch = paid && tipAmount(b) && !b.tip.receivedAt ? { tip: { ...b.tip, receivedAt: now, receivedBy: admin.email + ' (with payment)' } } : {};
  store.updateBooking(id, paid
    ? { paidAt: now, paidBy: admin.email, paidRef: String(body.ref || '').slice(0, 80), ...tipPatch }
    : { paidAt: null, paidBy: null, paidRef: '' });
  if (paid && !wasPaid) notifications.emit('payment_verified', store.getBooking(id), { variant: store.getBooking(id).paidAt });
  if (paid && process.env.TRANSPORTIFY_AUTO_DISPATCH === 'true' && transportify.configured() && !b.interisland && !(b.carrier && b.carrier.id)) {
    carrier.dispatch(id, 'auto (paid)').catch((e) => notify.carrierAlert(store.getBooking(id), 'Auto-send to Transportify failed: ' + e.message));
  }
  sendJson(res, 200, financeRow(store.getBooking(id)));
}

function apiAdminAddExpense(res, body, admin) {
  const amount = r2(Number(body.amount));
  if (!(amount > 0 && amount < 100000000)) return sendJson(res, 400, { error: 'Enter the amount.' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? body.date : new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const category = EXPENSE_CATS.includes(body.category) ? body.category : 'Other';
  const description = String(body.description || '').trim().slice(0, 200);
  if (!description) return sendJson(res, 400, { error: 'Describe the expense (e.g. "Facebook ads — December").' });
  const e = store.addExpense({ date, category, description, amount, payee: String(body.payee || '').trim().slice(0, 120),
    vatIncluded: body.vatIncluded !== false, receipt: String(body.receipt || '').trim().slice(0, 80), by: admin.email });
  sendJson(res, 201, e);
}

// ------------------------------------------------ admin: roles & delete --
function apiAdminUser(res, id, action, body, admin) {
  const target = store.getUser(id);
  if (!target || target.deletedAt) return sendJson(res, 404, { error: 'Account not found.' });
  const isMainAdmin = auth.isAdminEmail(target);
  if (action === 'role') {
    const role = String(body.role || '');
    if (!ROLES.includes(role)) return sendJson(res, 400, { error: 'Choose Customer, Staff or Admin.' });
    if (target.id === admin.id) return sendJson(res, 409, { error: 'You can\'t change your own role.' });
    if (isMainAdmin && role !== 'admin') return sendJson(res, 409, { error: 'This is the main admin account (ADMIN_EMAIL) — it always stays Admin.' });
    store.updateUser(target.id, { role, roleSetBy: admin.email, roleSetAt: new Date().toISOString() });
    console.log('[users] role', target.id, target.role, '->', role, 'by', admin.email);
    return sendJson(res, 200, { ok: true, user: auth.publicUser(store.getUser(target.id)) });
  }
  if (action === 'paylater') {
    const on = body.on === true;
    store.updateUser(target.id, { payLater: on, payLaterSetBy: admin.email, payLaterSetAt: new Date().toISOString() });
    console.log('[users] pay-after-trip', on ? 'ON' : 'OFF', target.id, 'by', admin.email);
    return sendJson(res, 200, { ok: true, user: auth.publicUser(store.getUser(target.id)) });
  }
  if (target.id === admin.id) return sendJson(res, 409, { error: 'You can\'t delete your own account.' });
  if (isMainAdmin) return sendJson(res, 409, { error: 'The main admin account (ADMIN_EMAIL) can\'t be deleted.' });
  const r = store.deleteUser(target.id, admin.email);
  console.log('[users] deleted', target.id, r && r.kept ? '(kept name for invoices)' : '', 'by', admin.email);
  return sendJson(res, 200, { ok: true, ...r });
}

// -------------------------------------------------- admin: order pricing --
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const TRANSPORT = new Set(['FARE', 'STOP']);

/** What the trip costs KARGADA (Transportify-matched rate card, no markup) and the rest of the bill. */
function pricingOf(b) {
  const q = b.quote || {};
  const lines = q.lines || [];
  const vid = q.vehicle && q.vehicle.id;
  const km = Number(q.distanceKm) || 0;
  const card = rateCard.RATE_CARD[vid];
  const stops = Math.max(0, (Number(q.stops) || 1) - 1);
  // Best known cost: the carrier's actual fee (after dispatch), else the live quote, else the rate card.
  const actual = b.carrier && Number(b.carrier.fee) > 0 ? Number(b.carrier.fee) : null;
  const live = q.carrierCost != null ? Number(q.carrierCost) : null;
  const fareCost = b.interisland ? b.interisland.cost : (actual != null ? actual : live != null ? live : (rateCard.carrierFare(vid, km) || 0));
  const stopCost = card && !b.interisland && actual == null && live == null ? r2(card.addStop * stops) : 0;
  const cost = r2(fareCost + stopCost);
  const transport = r2(lines.filter((l) => TRANSPORT.has(l.code)).reduce((t, l) => t + l.amount, 0));
  const others = r2(lines.filter((l) => !TRANSPORT.has(l.code)).reduce((t, l) => t + l.amount, 0));
  const markupPct = cost > 0 ? r2((transport / cost - 1) * 100) : null;
  return { cost, fareCost, stopCost, transport, others, total: q.total, margin: r2(transport - cost), markupPct,
    defaultMarkupPct: b.interisland ? interisland.MARKUP_PCT : rateCard.markupPct, adjusted: !!(b.pricing && b.pricing.history && b.pricing.history.length),
    history: (b.pricing && b.pricing.history) || [] };
}

/** Rebuild the quote with a new transport amount (fare + stops), keeping one fixed, VAT-inclusive price. */
function repriceQuote(q, p, transport) {
  const fare = p.cost > 0 ? r2(transport * (p.fareCost / p.cost)) : transport;
  const stop = r2(transport - fare);
  const lines = q.lines.map((l) => {
    if (l.code === 'FARE') return { ...l, unit: fare, amount: fare };
    if (l.code === 'STOP') {
      const unit = l.qty ? r2(stop / l.qty) : stop;
      return { ...l, unit, amount: stop, label: l.label.replace(/×\s*₱[\d,.]+/, '× ₱' + unit) };
    }
    return l;
  });
  const total = r2(transport + p.others);
  const vatableSales = r2(total / 1.12);
  const breakdown = { ...q.breakdown, baseFare: fare, distanceFare: fare, stopFee: stop,
    subtotal: r2(total - (q.breakdown.platformFee || 0)), total, vatableSales, vat: r2(total - vatableSales) };
  return { ...q, lines, breakdown, total };
}

/** Set the order's VAT treatment: VATable (12% included), zero-rated, or VAT-exempt. */
function apiAdminSetVat(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!booking) return sendJson(res, 404, { error: 'Order not found' });
  if (booking.status === 'CANCELLED' || booking.status === 'COMPLETED') {
    return sendJson(res, 409, { error: 'The VAT treatment can only be changed before the order is completed.' });
  }
  const type = ['vatable', 'zero_rated', 'exempt'].includes(body.vatType) ? body.vatType : null;
  if (!type) return sendJson(res, 400, { error: 'Choose VATable, zero-rated or VAT-exempt.' });
  const reference = String(body.reference || '').trim().slice(0, 200);
  if (type !== 'vatable' && reference.length < 3) {
    return sendJson(res, 400, { error: 'Enter the basis for this treatment, e.g. the buyer\'s PEZA/BOI certificate number.' });
  }
  const from = booking.vatType || 'vatable';
  const finalQuote = keepWaiting(vatConvert(stripWaiting(booking.quote, booking), from, type), { ...booking, vatType: type });
  store.updateBooking(id, { quote: finalQuote, vatType: type, vatReference: type === 'vatable' ? '' : reference,
    vatSetBy: user.email, vatSetAt: new Date().toISOString() });
  console.log('[vat]', id, from, '->', type, 'by', user.email);
  sendJson(res, 200, withCustomer(store.getBooking(id)));
}

/** Convert a quote between VAT treatments (VAT-inclusive when VATable; zero-rated/exempt exclude the 12%). */
function vatConvert(q, from, type) {
  const factor = from === type ? 1 : from === 'vatable' ? 1 / 1.12 : type === 'vatable' ? 1.12 : 1;
  const lines = q.lines.map((l) => ({ ...l, unit: r2(l.unit * factor), amount: r2(l.amount * factor) }));
  const total = r2(lines.reduce((t, l) => t + l.amount, 0));
  const vatableSales = type === 'vatable' ? r2(total / 1.12) : total;
  const quote = { ...q, lines, total,
    services: (q.services || []).map((x) => ({ ...x, price: r2(x.price * factor) })),
    breakdown: { ...q.breakdown, baseFare: r2(q.breakdown.baseFare * factor), distanceFare: r2(q.breakdown.distanceFare * factor),
      stopFee: r2(q.breakdown.stopFee * factor), servicesTotal: r2(q.breakdown.servicesTotal * factor),
      subtotal: total, total, vatableSales, vat: type === 'vatable' ? r2(total - vatableSales) : 0 } };
  return promo.reapply(quote, type);
}

// ----------------------------------------------------------- change vehicle --
/**
 * The order's price with another vehicle: same route, stops, extras, driver
 * preference, pick-up time and Full Day; VAT treatment and voucher re-applied.
 */
async function vehicleQuote(b, vehicleId) {
  if (b.interisland) return { error: 'Interisland orders don\'t use a land vehicle.' };
  if (!fleet.FLEET.some((v) => v.id === vehicleId)) return { error: 'Unknown vehicle type.' };
  const oq = b.quote || {};
  const rates = await fleetRates({ pickup: b.pickup, destinations: b.destinations, schedulingMode: b.schedulingMode, pickupAt: b.pickupAt }).catch(() => null);
  let q = pricing.buildQuote({
    vehicleId,
    distanceKm: oq.distanceKm,
    stops: oq.stops || (b.destinations || []).length || 1,
    services: (oq.services || []).map((x) => x.id),
    driverPreference: oq.driverPreference && oq.driverPreference.id,
    pickupAt: b.pickupAt,
    schedulingMode: b.schedulingMode,
    quickOption: b.quickOption,
    fullDay: b.fullDay ? { hours: b.fullDay.hours, multiplier: b.fullDay.multiplier, endsAt: b.fullDay.endsAt } : null,
    availableText: oq.available,
    providerFare: rates && rates[vehicleId]
  });
  if (!q || q.error) return { error: (q && q.error) || 'Could not price that vehicle.' };
  if (b.vatType && b.vatType !== 'vatable') q = vatConvert(q, 'vatable', b.vatType);
  if (oq.discount) q = promo.applyDiscount(q, { ...oq.discount, max: undefined }, b.vatType);
  return { quote: q };
}

/** POST /api/admin/bookings/:id/vehicle  { vehicleId, total?, preview? } */
async function apiAdminChangeVehicle(res, id, body, user) {
  const b = store.getBooking(id);
  if (!b) return sendJson(res, 404, { error: 'Order not found' });
  const vehicleId = String(body.vehicleId || '');
  const r = await vehicleQuote(b, vehicleId);
  if (r.error) return sendJson(res, 400, { error: r.error });
  if (body.preview) {
    const v = r.quote.vehicle || {};
    return sendJson(res, 200, { vehicle: { id: v.id, name: v.name }, total: r.quote.total, from: b.quote.total, lines: r.quote.lines });
  }
  if (b.status !== 'SEARCHING' && b.status !== 'PENDING') {
    return sendJson(res, 409, { error: 'The vehicle can only be changed while the order is finding a driver.' });
  }
  if (b.carrier && b.carrier.id && carrier.ACTIVE.has(b.carrier.status)) {
    return sendJson(res, 409, { error: 'This order was already sent to the trucking partner. Cancel it there first.' });
  }
  if (vehicleId === (b.quote.vehicle && b.quote.vehicle.id)) return sendJson(res, 400, { error: 'That is already the vehicle on this order.' });
  let quote = r.quote;
  const at = new Date().toISOString();
  const fromName = b.quote.vehicle ? b.quote.vehicle.name : '';
  const entry = { at, by: user.email, from: b.quote.total, to: quote.total, mode: 'vehicle', reason: `Vehicle changed: ${fromName} → ${quote.vehicle.name}` };
  let pricing_ = { ...(b.pricing || {}), originalTotal: (b.pricing && b.pricing.originalTotal) || b.quote.total,
    history: [...((b.pricing && b.pricing.history) || []), entry] };
  // The admin may also set the amount for the new vehicle.
  if (body.total != null && body.total !== '') {
    const t = Math.round(Number(body.total) * 100) / 100;
    if (!(t > 0)) return sendJson(res, 400, { error: 'Enter a valid amount.' });
    if (Math.abs(t - quote.total) > 0.009) {
      const pr = newPrice({ ...b, quote, pricing: pricing_ }, { mode: 'total', total: t, reason: 'Amount set with the vehicle change' }, user);
      if (pr.error) return sendJson(res, 400, { error: pr.error });
      quote = pr.quote; pricing_ = pr.pricing;
    }
  }
  const vh = [...(b.vehicleHistory || []), { at, by: user.email, from: b.quote.vehicle && b.quote.vehicle.id, to: vehicleId }];
  quote = keepWaiting(quote, b);
  store.updateBooking(id, { quote, pricing: pricing_, priceUpdatedAt: at, vehicleHistory: vh });
  notifications.emit('vehicle_changed', store.getBooking(id), { variant: vehicleId + '|' + at, extra: { previous_vehicle: fromName } });
  console.log('[vehicle]', id, fromName, '->', quote.vehicle.name, b.quote.total, '->', quote.total, 'by', user.email);
  sendJson(res, 200, withCustomer(store.getBooking(id)));
}

function apiAdminSetPrice(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!booking) return sendJson(res, 404, { error: 'Order not found' });
  if (booking.status === 'CANCELLED' || booking.status === 'COMPLETED') {
    return sendJson(res, 409, { error: 'Prices can only be changed before the order is completed.' });
  }
  // The total typed in is what the customer pays, waiting time included: price the rest, then add the waiting back.
  const base = stripWaiting(booking.quote, booking);
  const waitAmt = r2(booking.quote.total - base.total);
  const body2 = waitAmt && body.mode !== 'markup' ? { ...body, total: r2(Number(body.total) - waitAmt) } : body;
  const r = newPrice({ ...booking, quote: base }, body2, user);
  if (r.error) return sendJson(res, 400, { error: r.error });
  r.quote = keepWaiting(r.quote, booking);
  r.entry.to = r.quote.total;
  if (waitAmt) r.entry.from = booking.quote.total;
  store.updateBooking(id, { quote: r.quote, pricing: r.pricing, priceUpdatedAt: r.entry.at });
  console.log('[price]', id, r.entry.from, '->', r.quote.total, 'by', user.email);
  sendJson(res, 200, withCustomer(store.getBooking(id)));
}

/**
 * The admin's new price for an order: by total (what the customer pays) or by
 * markup over cost. Returns { quote, pricing, entry } or { error }.
 */
function newPrice(booking, body, user) {
  // A coupon order: edit the price before the discount, then take the coupon % off again.
  const disc = booking.quote.discount;
  const base = disc ? { ...booking, quote: { ...booking.quote, lines: booking.quote.lines.filter((l) => l.code !== 'DISCOUNT') } } : booking;
  const p = pricingOf(base);
  let transport;
  if (body.mode === 'markup') {
    const m = Number(body.markupPct);
    if (!(m >= -50 && m <= 300)) return { error: 'Markup must be between -50% and 300%.' };
    if (!(p.cost > 0)) return { error: 'No rate card cost for this vehicle; set a total instead.' };
    transport = r2(p.cost * (1 + m / 100));
  } else {
    const t = Number(body.total);
    if (!(t > 0 && t < 10000000)) return { error: 'Enter a valid total price.' };
    const gross = promo.grossFor(t, disc);   // the total entered is what the customer pays
    transport = r2(gross - p.others);
    if (!(transport > 0)) return { error: 'The total must be more than the extras (' + p.others + ').' };
  }
  const before = booking.quote.total;
  const repriced = repriceQuote(base.quote, p, transport);
  const quote = disc ? promo.applyDiscount(repriced, { ...disc, max: undefined }, booking.vatType) : repriced;   // the admin's price is final
  const entry = { at: new Date().toISOString(), by: user.email, from: before, to: quote.total,
    mode: body.mode === 'markup' ? 'markup' : 'total', reason: String(body.reason || '').trim().slice(0, 200) };
  const pricing = { ...(booking.pricing || {}), originalTotal: (booking.pricing && booking.pricing.originalTotal) || before,
    history: [...((booking.pricing && booking.pricing.history) || []), entry] };
  return { quote, pricing, entry };
}

// ------------------------------------------------------- driver details --
// The admin records the real driver and truck before approving an order.
const PLATE_RE = /^[A-Z0-9]{1,4}[ -]?[A-Z0-9]{2,5}$/;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// LTO license number, e.g. N01-23-456789 (letter + 2 digits, 2 digits, 6 digits).
const LICENSE_RE = /^[A-Z]\d{2}-\d{2}-\d{6}$/;

function cleanDriver(body, fallbackVehicle) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const date = (v) => (DATE_RE.test(s(v, 10)) && !Number.isNaN(new Date(s(v, 10)).getTime()) ? s(v, 10) : '');
  const phone = store.normPhone(body.phone);
  const plate = s(body.plateNumber, 12).toUpperCase().replace(/\s+/g, ' ');
  const d = {
    name: s(body.name, 80),
    phone,
    vehicleType: s(body.vehicleType, 80) || fallbackVehicle || '',
    plateNumber: plate,
    vehicleModel: s(body.vehicleModel, 80),
    vehicleColor: s(body.vehicleColor, 40),
    licenseNo: s(body.licenseNo, 30).toUpperCase().replace(/\s+/g, ''),
    licenseType: body.licenseType === 'non-professional' ? 'non-professional' : body.licenseType === 'professional' ? 'professional' : '',
    licenseExpiry: date(body.licenseExpiry),
    licenseRestrictions: s(body.licenseRestrictions, 40).toUpperCase(),
    orNumber: s(body.orNumber, 30).toUpperCase(),
    crNumber: s(body.crNumber, 30).toUpperCase(),
    registrationExpiry: date(body.registrationExpiry),
    savedDriverId: s(body.savedDriverId, 40),
    notes: s(body.notes, 300)
  };
  const errors = [];
  if (d.name.length < 2) errors.push('driver name');
  if (String(body.phone || '').trim() && !/^9\d{9}$/.test(phone)) errors.push('a valid driver mobile (e.g. 9171234567), or leave it blank');
  if (!d.vehicleType) errors.push('truck / vehicle type');
  if (!PLATE_RE.test(plate)) errors.push('a valid plate number (e.g. ABC 1234)');
  if (d.licenseNo && !LICENSE_RE.test(d.licenseNo)) errors.push('a license number in the LTO format N01-23-456789, or leave it blank');
  if (s(body.licenseExpiry, 10) && !d.licenseExpiry) errors.push('a valid license expiry date');
  if (s(body.registrationExpiry, 10) && !d.registrationExpiry) errors.push('a valid registration expiry date');
  return { d, errors };
}

/**
 * Compliance check for a driver/vehicle record.
 * blocking: problems that stop approval (expired documents).
 * warnings: missing or soon-to-expire documents.
 */
function compliance(d, onDate) {
  const today = (onDate ? new Date(onDate) : new Date()).toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const blocking = [];
  const warnings = [];
  const check = (label, exp) => {
    if (!exp) { warnings.push(label + ' expiry not recorded'); return 'missing'; }
    if (exp < today) { blocking.push(label + ' expired on ' + exp); return 'expired'; }
    if (exp <= soon) { warnings.push(label + ' expires on ' + exp); return 'expiring'; }
    return 'ok';
  };
  const license = check("Driver's license", d.licenseExpiry);
  const registration = check('Vehicle registration (OR/CR)', d.registrationExpiry);
  if (!d.licenseNo) warnings.push('license number not recorded');
  if (d.licenseType === 'non-professional') warnings.push('non-professional license — drivers for hire need a Professional license');
  else if (!d.licenseType) warnings.push('license type not recorded');
  if (!d.orNumber || !d.crNumber) warnings.push('OR/CR numbers not recorded');
  const status = blocking.length ? 'expired' : [license, registration].includes('expiring') ? 'expiring'
    : warnings.length ? 'incomplete' : 'ok';
  return { status, license, registration, blocking, warnings };
}

const driverComplete = (d) => !!(d && d.name && d.vehicleType && d.plateNumber);

function greet(booking, d) {
  if (Array.isArray(booking.messages) && booking.messages.length) return;
  store.addMessage(booking.id, { sender: 'driver', text:
    `Hi! This is ${d.name}, your KARGADA driver. I've accepted your booking and I'm heading to your pick-up point now. ` +
    `Look for a ${[d.vehicleColor, d.vehicleModel || d.vehicleType].filter(Boolean).join(' ')}, plate ${d.plateNumber}.` });
}

/** Save the driver's details; with approve=true also assigns the driver (CONFIRMED). */
function driverView(d) { return { ...d, compliance: compliance(d) }; }

// -------------------------------------------------------- trucking partners --

/** Contact links: digits-only PH mobile → +63 number; Facebook → page URL. */
function phMobile(v) {
  const d = String(v || '').replace(/\D/g, '');
  const m = d.match(/^(?:63|0)?(9\d{9})$/);
  return m ? m[1] : '';
}
function fbUrl(v) {
  const t = str(v, 200);
  if (!t) return '';
  const m = t.match(/^(?:https?:\/\/)?(?:www\.|m\.|web\.)?(facebook\.com|fb\.com|fb\.me)\/([^\s?#]+)/i);
  if (m) return 'https://www.facebook.com/' + m[2].replace(/\/+$/, '');
  if (/^[A-Za-z0-9.\-_]{3,80}$/.test(t)) return 'https://www.facebook.com/' + t;
  return null;
}

function cleanPartner(b) {
  const name = str(b.name, 120);
  if (!name) return { error: 'Company / operator name is required.' };
  const fb = fbUrl(b.facebook);
  if (fb === null) return { error: 'Facebook page: paste the page link (facebook.com/...) or the page username.' };
  const phone = phMobile(b.phone), whatsapp = phMobile(b.whatsapp), viber = phMobile(b.viber);
  for (const [k, raw, val] of [['Mobile', b.phone, phone], ['WhatsApp', b.whatsapp, whatsapp], ['Viber', b.viber, viber]]) {
    if (str(raw, 30) && !val) return { error: k + ' number should be a PH mobile number like 0917 123 4567.' };
  }
  const email = str(b.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email address doesn\'t look right.' };
  const vehicles = (Array.isArray(b.vehicles) ? b.vehicles : []).slice(0, 200).map((v) => ({
    type: fleet.FLEET.some((f) => f.id === v.type) ? v.type : 'other',
    typeLabel: str(v.typeLabel, 60),
    plateNumber: str(v.plateNumber, 15).toUpperCase(),
    driverName: str(v.driverName, 120),
    driverPhone: phMobile(v.driverPhone),
    notes: str(v.notes, 200)
  })).filter((v) => v.plateNumber || v.driverName || v.typeLabel || v.type !== 'other');
  const plates = vehicles.map((v) => v.plateNumber).filter(Boolean);
  if (new Set(plates).size !== plates.length) return { error: 'The same plate number is listed twice.' };
  return {
    value: {
      name,
      contactPerson: str(b.contactPerson, 120),
      phone, whatsapp, viber, email,
      facebook: fb,
      address: str(b.address, 300),
      areas: str(b.areas, 300),
      status: ['active', 'inactive', 'blacklisted'].includes(b.status) ? b.status : 'active',
      rating: Math.max(0, Math.min(5, Math.round(Number(b.rating) || 0))),
      notes: str(b.notes, 1000),
      vehicles
    }
  };
}

function apiAdminSavePartner(res, body, user) {
  const c = cleanPartner(body || {});
  if (c.error) return sendJson(res, 400, { error: c.error });
  const id = body.id && store.listPartners().some((p) => p.id === body.id) ? body.id : undefined;
  const saved = store.savePartner({ ...c.value, id, updatedBy: user.email });
  sendJson(res, id ? 200 : 201, saved);
}

function apiAdminSaveProfile(res, body, user) {
  const { d, errors } = cleanDriver(body, '');
  if (errors.length) return sendJson(res, 400, { error: 'Please enter ' + errors.join(', ') + '.' });
  if (body.id && !store.getDriver(String(body.id))) return sendJson(res, 404, { error: 'Driver not found' });
  const { savedDriverId: _s, ...profile } = d;
  const saved = store.saveDriver({ ...(body.id ? store.getDriver(String(body.id)) : {}), ...profile,
    id: body.id ? String(body.id) : undefined, updatedBy: user.email });
  sendJson(res, 200, driverView(saved));
}

function apiAdminSetDriver(res, id, body, user) {
  const r = setDriver(id, body, user);
  if (r.error) return sendJson(res, r.status, { error: r.error });
  sendJson(res, 200, withCustomer(r.booking));
}

/** Save (and optionally approve) an order's driver. Shared by Orders and the Dispatch Center. */
function setDriver(id, body, user) {
  const booking = store.getBooking(id);
  if (!booking) return { status: 404, error: 'Order not found' };
  if (booking.status === 'CANCELLED') return { status: 409, error: 'This order is cancelled.' };
  const { d, errors } = cleanDriver(body, booking.quote && booking.quote.vehicle && booking.quote.vehicle.name);
  if (errors.length) return { status: 400, error: 'Please enter ' + errors.join(', ') + '.' };
  const now = new Date().toISOString();
  const prev = booking.driver || {};
  const driver = { ...d, addedAt: prev.addedAt || now, addedBy: prev.addedBy || user.email,
    updatedAt: now, updatedBy: user.email };
  const patch = { driver, assignedDriver: d.name };
  const approving = body.approve === true && (booking.status === 'SEARCHING' || booking.status === 'PENDING');
  const comp = compliance(d);
  if (approving && comp.blocking.length) {
    return { status: 400, error: 'Cannot approve: ' + comp.blocking.join('; ') + '. Update the documents or choose another driver.' };
  }
  if (approving) Object.assign(patch, { status: 'CONFIRMED', confirmedAt: now, confirmedBy: user.email });
  const updated = store.updateBooking(id, patch);
  if (approving) greet(updated, d);
  if (approving) notifyConfirmed(updated);
  else if (booking.status === 'CONFIRMED' && prev.name && (prev.name !== d.name || prev.plateNumber !== d.plateNumber)) {
    notifications.emit('driver_changed', updated, { variant: d.name + '|' + d.plateNumber + '|' + now });
  }
  // Keep the saved-drivers register up to date (matched by saved id, else by name + plate).
  const { savedDriverId, notes: _n, ...profile } = d;
  const match = (savedDriverId && store.getDriver(savedDriverId)) ||
    store.listDrivers().find((x) => x.name.toLowerCase() === d.name.toLowerCase() && x.plateNumber === d.plateNumber);
  const saved = store.saveDriver({ ...(match || {}), ...profile, id: match ? match.id : undefined, lastOrder: id, updatedBy: user.email });
  if (!match) store.updateBooking(id, { driver: { ...updated.driver, savedDriverId: saved.id } });
  return { booking: store.getBooking(id), approved: approving, prev };
}

function apiAdminSetStatus(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!booking) return sendJson(res, 404, { error: 'Order not found' });
  const status = String(body.status || '').toUpperCase();
  if (!ADMIN_STATUSES.has(status)) return sendJson(res, 400, { error: 'Unknown status.' });
  const wasStatus = booking.status;
  const now = new Date().toISOString();
  const patch = { status };
  if (status === 'CONFIRMED') {
    if (!driverComplete(booking.driver)) {
      return sendJson(res, 400, { error: 'Add the driver\'s name, truck type and plate number before approving.' });
    }
    const comp = compliance(booking.driver);
    if (comp.blocking.length) return sendJson(res, 400, { error: 'Cannot approve: ' + comp.blocking.join('; ') + '.' });
    Object.assign(patch, { confirmedAt: now, confirmedBy: user.email, assignedDriver: booking.driver.name });
  }
  if (status === 'COMPLETED') patch.completedAt = now;
  if (status === 'CANCELLED') Object.assign(patch, { cancelledAt: now, cancelledBy: 'admin', cancelReason: String(body.reason || '').slice(0, 300) });
  const updated = store.updateBooking(id, patch);
  if (status === 'CONFIRMED') greet(updated, booking.driver);
  if (status !== wasStatus) {
    if (status === 'CONFIRMED') notifyConfirmed(updated);
    if (status === 'COMPLETED') notifications.emit('delivery_completed', updated);
    if (status === 'CANCELLED') notifyCancelled(updated, false);
  }
  if (status === 'CANCELLED' && wasStatus !== 'CANCELLED') dispatchOnCancel(updated, user.email, patch.cancelReason);
  if (status === 'CANCELLED' && updated.carrier && updated.carrier.id) carrier.cancel(id).catch(() => {});
  sendJson(res, 200, withCustomer(store.getBooking(id)));
}

// ---------------------------------------------------------------- rebooking --
/*
 * Admin "Rebooking": the customer wants a cancelled order again. We create a NEW
 * order (new reference and invoice number) with the same customer, route, vehicle,
 * extras, contacts and price; the cancelled one stays cancelled, linked both ways.
 * body.pickup: 'same' | 'asap' | ISO date-time.
 */
function apiAdminRebook(res, id, body, user) {
  return withLock('rebook:' + id, async () => {
    const orig = store.getBooking(id);
    if (!orig) return sendJson(res, 404, { error: 'Order not found' });
    if (orig.status !== 'CANCELLED') return sendJson(res, 409, { error: 'Only a cancelled order can be rebooked.' });
    if (orig.rebookedAs && store.getBooking(orig.rebookedAs)) {
      return sendJson(res, 409, { error: `Already rebooked as ${orig.rebookedAs}.`, rebookedAs: orig.rebookedAs });
    }
    const now = Date.now();
    const choice = String(body.pickup || 'same');
    let pickupAt, mode;
    if (choice === 'asap') { pickupAt = new Date(now).toISOString(); mode = 'quick'; }
    else {
      const t = choice === 'same' ? new Date(orig.pickupAt).getTime() : new Date(choice).getTime();
      if (!Number.isFinite(t)) return sendJson(res, 400, { error: 'Choose a valid pick-up date and time.' });
      if (t < now - 60 * 1000) return sendJson(res, 400, { error: choice === 'same' ? 'The original pick-up time has passed. Choose ASAP or a new time.' : 'That pick-up time has already passed.' });
      if (t > now + 60 * 86400000) return sendJson(res, 400, { error: 'Choose a pick-up time within the next 60 days.' });
      pickupAt = new Date(t).toISOString(); mode = 'schedule';
    }
    const copy = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
    const fullDay = orig.fullDay ? { ...copy(orig.fullDay), endsAt: new Date(new Date(pickupAt).getTime() + (Number(orig.fullDay.hours) || 10) * 3600000).toISOString() } : null;
    const quote = (orig.waits || []).length ? stripWaiting(copy(orig.quote), orig) : (copy(orig.quote) || {});   // the old order's waiting time stays with it
    quote.pickupAt = pickupAt;
    if (!orig.interisland) quote.schedulingMode = fullDay ? 'fullday' : mode;
    if (fullDay && quote.fullDay) quote.fullDay = { ...quote.fullDay, endsAt: fullDay.endsAt };
    const at = new Date().toISOString();
    const record = {
      userId: orig.userId,
      pickup: copy(orig.pickup),
      destinations: copy(orig.destinations),
      pickupAt,
      schedulingMode: orig.interisland ? 'schedule' : (fullDay ? 'fullday' : mode),
      quickOption: mode === 'quick' && !fullDay ? 0 : undefined,
      fullDay,
      contact: copy(orig.contact),
      quotationId: orig.quotationId || null,
      recipient: copy(orig.recipient) || null,
      assignedDriver: null,
      paymentMethod: orig.paymentMethod,
      payer: orig.payer,
      requireSignatures: orig.requireSignatures,
      notes: orig.notes || '',
      quote,
      ...(orig.interisland ? { interisland: copy(orig.interisland) } : {}),
      ...(orig.vatType ? { vatType: orig.vatType, vatReference: orig.vatReference || '' } : {}),
      ...(orig.pricing ? { pricing: copy(orig.pricing) } : {}),
      rebookedFrom: orig.id, rebookedAt: at, rebookedBy: user.email,
      // Money already received for the cancelled order moves with the customer.
      ...(orig.paidAt ? { paidAt: orig.paidAt, paidBy: orig.paidBy, paidRef: [orig.paidRef, 'carried from ' + orig.id].filter(Boolean).join(' · ') } : {})
    };
    Object.keys(record).forEach((k) => record[k] === undefined && delete record[k]);
    // The admin may switch the vehicle (priced for the new size)…
    if (body.vehicleId && body.vehicleId !== (quote.vehicle && quote.vehicle.id)) {
      const vq = await vehicleQuote(record, String(body.vehicleId));
      if (vq.error) return sendJson(res, 400, { error: vq.error });
      const at2 = new Date().toISOString();
      record.pricing = { ...(record.pricing || {}), originalTotal: (record.pricing && record.pricing.originalTotal) || quote.total,
        history: [...((record.pricing && record.pricing.history) || []), { at: at2, by: user.email, from: quote.total, to: vq.quote.total, mode: 'vehicle',
          reason: `Vehicle changed on rebooking: ${quote.vehicle ? quote.vehicle.name : ''} → ${vq.quote.vehicle.name}` }] };
      record.vehicleHistory = [{ at: at2, by: user.email, from: quote.vehicle && quote.vehicle.id, to: body.vehicleId }];
      record.quote = vq.quote;
    }
    // …and set a different amount for the new order.
    if (body.total != null && body.total !== '') {
      const t = Math.round(Number(body.total) * 100) / 100;
      if (!(t > 0)) return sendJson(res, 400, { error: 'Enter a valid amount.' });
      if (Math.abs(t - record.quote.total) > 0.009) {
        const r = newPrice(record, { mode: 'total', total: t, reason: 'Rebooking of ' + orig.id }, user);
        if (r.error) return sendJson(res, 400, { error: r.error });
        record.quote = r.quote; record.pricing = r.pricing; record.priceUpdatedAt = r.entry.at;
      }
    }
    const nb = store.createBooking(record);
    store.updateBooking(orig.id, { rebookedAs: nb.id, rebookedAt: at, rebookedBy: user.email });
    notifications.emit('booking_rebooked', nb, { extra: { vars: { order_ref: orig.id, new_order_ref: nb.id } } });
    sendJson(res, 201, { booking: withCustomer(nb), original: withCustomer(store.getBooking(orig.id)) });
  });
}


// ======================================================= notification events --
// Called only after the change is saved. Keys make every event idempotent.
const TRACK_EVENT = { PICKED_UP: 'cargo_picked_up', IN_TRANSIT: 'in_transit', ON_FERRY: 'in_transit' };
function notifyTrack(b, type) { const ev = TRACK_EVENT[type]; if (ev && b) notifications.emit(ev, b); }
function notifyConfirmed(b) {
  if (!b) return;
  const d = b.driver || {};
  notifications.emit('booking_confirmed', b);
  notifications.emit('driver_assigned', b, { variant: (d.name || b.assignedDriver || '') + '|' + (d.plateNumber || '') });
}
function notifyCancelled(b, byCustomer) {
  if (!b) return;
  notifications.cancelScheduled(b.id, null, 'order cancelled');
  notifications.emit('booking_cancelled', b, { audience: byCustomer ? 'both' : 'customer' });
}

// ============================================================ Dispatch Center --
/*
 * Admin/staff only. Owners (role admin) also see provider costs and margins;
 * staff never do, and customers never see any of it.
 */
const TRANSPORTIFY_WEB = () => process.env.TRANSPORTIFY_WEB_URL || 'https://webapp.transportify.com.ph/';
const PAY_STATUS_LABEL = { paid: 'Paid', pay_after_trip: 'Pay after trip', checking: 'Payment to verify', awaiting_cash: 'Awaiting cash',
  awaiting_transfer: 'Awaiting transfer', cancelled: 'Cancelled' };
const dctx = (user) => ({ owner: user.role === 'admin', paymentStatus });

function dispatchConfig(user) {
  return {
    statuses: dispatch.STATUS, flow: dispatch.FLOW, providerTypes: dispatch.PROVIDER_TYPES, providerStatuses: dispatch.PROVIDER_STATUS,
    partners: store.listPartners().map((p) => ({ id: p.id, name: p.name })),
    vehicles: fleet.FLEET.map((v) => ({ id: v.id, name: v.name })),
    payStatuses: PAY_STATUS_LABEL, thresholds: dispatch.thresholds(), owner: user.role === 'admin', fulfillmentMode: operations.mode(), fulfillmentModeLabel: operations.MODES[operations.mode()].label,
    transportifyUrl: TRANSPORTIFY_WEB(), modes: dispatchProviders.modes()
  };
}

/** Everything the dispatcher needs about an order, read-only. */
function dispatchOrder(b, owner) {
  const c = b.contact || {};
  const stop = (p, i) => ({ seq: i, label: p.label, details: p.details || '', contactName: p.contactName || '', contactPhone: p.contactPhone || '' });
  const services = (b.quote.services || []).filter((x) => x.id !== 'std_service');
  const first = (b.vehicleHistory && b.vehicleHistory[0] && b.vehicleHistory[0].from) || (b.quote.vehicle && b.quote.vehicle.id);
  const o = {
    id: b.id, invoiceNo: b.invoiceNo, status: b.status, createdAt: b.createdAt,
    customer: { name: c.name || '', company: c.company || '', phone: c.phone || '', email: c.email || '', address: c.address || '' },
    pickup: stop(b.pickup || {}, 0), destinations: (b.destinations || []).map((d, i) => stop(d, i + 1)), payer: b.payer || 0,
    pickupAt: b.pickupAt, schedulingMode: b.schedulingMode, fullDay: b.fullDay || null,
    requestedVehicle: dispatch.vehicleName(first), bookedVehicle: b.quote.vehicle ? b.quote.vehicle.name : '',
    bookedVehicleId: b.quote.vehicle ? b.quote.vehicle.id : '',
    vehicleHistory: (b.vehicleHistory || []).map((h) => ({ at: h.at, by: h.by, from: dispatch.vehicleName(h.from), to: dispatch.vehicleName(h.to) })),
    services: services.map((x) => ({ name: x.name, price: x.price })),
    helpers: services.filter((x) => /helper/i.test(x.id)).length,
    notes: b.notes || '', cargo: { description: b.cargo || '', weight: b.cargoWeight || '', dimensions: b.cargoDimensions || '' },
    distanceKm: b.quote.distanceKm, durationMin: b.quote.durationMin, interisland: Boolean(b.interisland),
    total: b.quote.total, lines: b.quote.lines, tip: tipAmount(b), paymentMethod: PAY_LABEL[b.paymentMethod] || b.paymentMethod,
    paymentStatus: paymentStatus(b), paymentStatusLabel: PAY_STATUS_LABEL[paymentStatus(b)] || '', paidAt: b.paidAt || null,
    paymentNotice: b.paymentNotice || null,
    requireSignatures: b.requireSignatures !== false,
    driver: b.driver || null, confirmedAt: b.confirmedAt || null,
    rebookedFrom: b.rebookedFrom || null, rebookedAs: b.rebookedAs || null,
    trackUrl: b.trackToken ? '/track/' + b.trackToken : null,
    live: Boolean(b.position && Date.now() - Date.parse(b.position.at) < 10 * 60 * 1000)
  };
  if (!owner) { delete o.lines; }
  return o;
}

function dispatchRecordView(rec, owner) {
  const r = JSON.parse(JSON.stringify(rec));
  if (!owner) {
    delete r.expenses; if (r.external) delete r.external.cost; if (r.cancel) delete r.cancel.charge; delete r.providerPayment;
  }
  return r;
}

function dispatchDetail(b, user) {
  const owner = user.role === 'admin';
  const rec = dispatch.recordFor(b);
  const st = dispatch.effectiveStatus(b, rec);
  const out = {
    order: dispatchOrder(b, owner), dispatch: dispatchRecordView(rec, owner), saved: Boolean(rec.id),
    status: st, statusLabel: dispatch.STATUS[st], next: dispatch.nextStatuses(b, rec).map((s) => ({ id: s, label: dispatch.STATUS[s] })),
    exceptions: dispatch.exceptions(b, rec, { refCounts: dispatch.refCounts() }),
    dispatchable: dispatch.ACTIVE_ORDER(b)
  };
  if (owner) {
    const cost = rec.external.cost == null ? null : Number(rec.external.cost);
    const extra = (rec.expenses || []).reduce((t, e) => t + (Number(e.amount) || 0), 0) + (Number(rec.cancel.charge) || 0);
    const price = b.status === 'CANCELLED' ? 0 : b.quote.total;
    const profit = cost == null ? null : r2(price - cost - extra);
    out.finance = { price, providerCost: cost, expenses: r2(extra), profit, margin: profit == null || !price ? null : r2(profit / price * 100),
      paymentStatus: paymentStatus(b), providerPayment: rec.providerPayment || 'unpaid' };
  }
  // A rebooked order: the original's provider booking may be moved here (never automatically).
  if (b.rebookedFrom) {
    const ob = store.getBooking(b.rebookedFrom); const orec = ob && store.getDispatch(ob.id);
    if (orec && orec.external && orec.external.ref) {
      out.transferOffer = { from: ob.id, provider: dispatch.providerLabel(orec), ref: orec.external.ref, version: orec.version,
        cancelStatus: orec.cancel.status };
    }
  }
  return out;
}

const vconflict = (res, rec, b, user) => sendJson(res, 409, { error: 'Someone else updated this dispatch' + (rec.updatedBy ? ' (' + rec.updatedBy + ')' : '') + '. Reload to see their changes before saving yours.',
  conflict: true, current: dispatchDetail(b, user) });

const s_ = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
function money(v) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/[₱,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 && n < 10000000 ? r2(n) : NaN;
}

/** POST /api/admin/dispatch/:id — save provider, booking reference, costs and notes. */
function dispatchSave(res, b, body, user) {
  const owner = user.role === 'admin';
  const existing = store.getDispatch(b.id);
  const rec = existing ? JSON.parse(JSON.stringify(existing)) : dispatch.blank(b);
  if (Number(body.version || 0) !== (rec.version || 0)) return vconflict(res, rec, b, user);
  const active = dispatch.ACTIVE_ORDER(b);
  if (!existing && !active) return sendJson(res, 409, { error: `${b.id} is ${b.status === 'CANCELLED' ? 'cancelled' : 'completed'} — it can't get a new dispatch.` });
  const changes = [];
  const set = (obj, key, val, label) => { if (val !== undefined && JSON.stringify(obj[key]) !== JSON.stringify(val)) { changes.push(`${label}: ${obj[key] == null || obj[key] === '' ? '—' : obj[key]} → ${val == null || val === '' ? '—' : val}`); obj[key] = val; } };

  if (body.provider) {
    const type = s_(body.provider.type, 20);
    if (type && !dispatch.PROVIDER_TYPES[type]) return sendJson(res, 400, { error: 'Choose a logistics provider from the list.' });
    let partnerId = '', name = '';
    if (type === 'partner') {
      const p = store.listPartners().find((x) => x.id === s_(body.provider.partnerId, 40));
      if (!p) return sendJson(res, 400, { error: 'Choose one of your saved trucking partners.' });
      partnerId = p.id; name = p.name;
    } else if (type === 'other') {
      name = s_(body.provider.name, 80);
      if (!name) return sendJson(res, 400, { error: 'Enter the provider\'s name.' });
    } else if (type) name = dispatch.PROVIDER_TYPES[type];
    const np = { type, partnerId, name };
    if (JSON.stringify(np) !== JSON.stringify(rec.provider)) {
      if (!active && existing) return sendJson(res, 409, { error: 'This order is closed — the provider can\'t be changed.' });
      changes.push(`Provider: ${dispatch.providerLabel(rec) || '—'} → ${dispatch.providerLabel({ provider: np }) || '—'}`);
      rec.provider = np;
    }
  }
  if (body.external) {
    const e = body.external;
    const ref = e.ref === undefined ? rec.external.ref : s_(e.ref, 60);
    if (ref && !/^[A-Za-z0-9][A-Za-z0-9 #._\/-]*$/.test(ref)) return sendJson(res, 400, { error: 'The booking reference can only use letters, numbers, spaces and - _ . / #', field: 'ref' });
    if (ref !== rec.external.ref && !active) return sendJson(res, 409, { error: 'This order is closed — the booking reference can\'t be changed.' });
    if (ref && !rec.provider.type) return sendJson(res, 400, { error: 'Choose the logistics provider for this booking reference.', field: 'provider' });
    const taken = dispatch.refTaken(rec.provider, ref, b.id);
    if (taken) return sendJson(res, 409, { error: `Booking reference ${ref} is already used on ${taken} for this provider.`, field: 'ref', duplicateOf: taken });
    set(rec.external, 'ref', ref, 'Booking reference');
    if (e.url !== undefined) {
      const url = s_(e.url, 500);
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) return sendJson(res, 400, { error: 'The booking link must start with https://', field: 'url' });
      set(rec.external, 'url', url, 'Booking link');
    }
    if (e.status !== undefined) set(rec.external, 'status', s_(e.status, 40), 'Provider status (entered by admin)');
    if (e.confirmedAt !== undefined) {
      const d = s_(e.confirmedAt, 40);
      if (d && Number.isNaN(Date.parse(d))) return sendJson(res, 400, { error: 'Enter a valid confirmation date.', field: 'confirmedAt' });
      set(rec.external, 'confirmedAt', d ? new Date(d).toISOString() : '', 'Confirmed on');
    }
    if (e.notes !== undefined) set(rec.external, 'notes', s_(e.notes, 1000), 'Provider notes');
    if (owner && e.cost !== undefined) {
      const m = money(e.cost); if (Number.isNaN(m)) return sendJson(res, 400, { error: 'Enter the provider cost as a number.', field: 'cost' });
      set(rec.external, 'cost', m, 'Provider cost');
    }
  }
  if (owner && Array.isArray(body.expenses)) {
    const ex = [];
    for (const x of body.expenses.slice(0, 20)) {
      const label = s_(x.label, 80); const amount = money(x.amount);
      if (!label && (amount == null)) continue;
      if (!label || Number.isNaN(amount) || amount == null) return sendJson(res, 400, { error: 'Each expense needs a description and an amount.', field: 'expenses' });
      ex.push({ label, amount });
    }
    set(rec, 'expenses', ex, 'Other expenses');
  }
  if (owner && body.providerPayment !== undefined) {
    if (!['unpaid', 'paid'].includes(body.providerPayment)) return sendJson(res, 400, { error: 'Provider payment must be unpaid or paid.' });
    set(rec, 'providerPayment', body.providerPayment, 'Provider payment');
  }
  if (body.pod) {
    const rec_ = !!body.pod.received;
    if (rec_ !== !!rec.pod.received) { changes.push(`Proof of delivery: ${rec_ ? 'received' : 'not received'}`); rec.pod = { ...rec.pod, received: rec_, at: rec_ ? new Date().toISOString() : '' }; }
    if (body.pod.note !== undefined) set(rec.pod, 'note', s_(body.pod.note, 300), 'POD note');
  }
  if (body.notes !== undefined) set(rec, 'notes', s_(body.notes, 2000), 'Dispatch notes');
  if (typeof body.driverPhoto === 'string') {
    const ph = body.driverPhoto;
    if (ph && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(ph)) return sendJson(res, 400, { error: 'The driver photo must be a JPEG, PNG or WebP image.' });
    if (ph.length > 200000) return sendJson(res, 400, { error: 'The driver photo is too large (max about 150 KB).' });
    if (ph !== (rec.driverPhoto || '')) { changes.push(ph ? 'Driver photo added' : 'Driver photo removed'); rec.driverPhoto = ph; }
  }
  if (!changes.length) return sendJson(res, 200, { ...dispatchDetail(b, user), unchanged: true });
  // A booking reference on a still-pending dispatch means the booking was submitted.
  let submitted = false;
  if (rec.external.ref && (!rec.status || rec.status === 'pending')) { rec.status = 'submitted'; submitted = true; changes.push('Status: Pending Dispatch → Booking Submitted'); }
  dispatch.ensureId(rec);
  dispatch.audit(rec, user.email, 'update', changes.join('; '));
  store.saveDispatch(rec);
  if (submitted) notifications.emit('dispatch_submitted', store.getBooking(b.id));
  console.log('[dispatch]', b.id, 'saved by', user.email);
  sendJson(res, 200, dispatchDetail(store.getBooking(b.id), user));
}

/** POST /api/admin/dispatch/:id/status — move the dispatch along; keeps the order and tracking in step. */
function dispatchStatus(res, b, body, user) {
  const existing = store.getDispatch(b.id);
  const rec = existing ? JSON.parse(JSON.stringify(existing)) : dispatch.blank(b);
  if (Number(body.version || 0) !== (rec.version || 0)) return vconflict(res, rec, b, user);
  const to = String(body.status || '');
  const from = dispatch.effectiveStatus(b, rec);
  if (!dispatch.STATUS[to]) return sendJson(res, 400, { error: 'Unknown dispatch status.' });
  if (!dispatch.nextStatuses(b, rec).includes(to)) {
    return sendJson(res, 400, { error: `Can't move from ${dispatch.STATUS[from]} to ${dispatch.STATUS[to]}.` });
  }
  const needsDriver = ['driver_assigned', 'en_route', 'at_pickup', 'picked_up', 'in_transit', 'partially_delivered', 'delivered', 'completed'];
  if (needsDriver.includes(to) && b.status !== 'CONFIRMED') {
    return sendJson(res, 400, { error: 'Assign and approve the driver first (Driver & vehicle).' });
  }
  const note = s_(body.note, 300);
  if (to === 'exception' && !note) return sendJson(res, 400, { error: 'Describe the problem for the exception.' });
  const by = user.email;
  // Customer-facing milestone (once each; partial deliveries name the drop-off).
  const tt = dispatch.TRACK_FOR[to];
  let tracked = false;
  if (tt) {
    let text = note;
    if (to === 'partially_delivered') {
      const done = (b.trackEvents || []).filter((e) => e.type === 'ARRIVED' && /^Drop-off \d+ of/.test(e.text || '')).length;
      const k = Math.min(Number(body.dropIndex) || done + 1, b.destinations.length - 1);
      text = `Drop-off ${k} of ${b.destinations.length} delivered`;
    }
    tracked = dispatch.trackOnce(b, tt, text, by);
  }
  if (to === 'completed') store.updateBooking(b.id, { status: 'COMPLETED', completedAt: new Date().toISOString() });
  const nb_ = store.getBooking(b.id);
  if (tracked && tt) notifyTrack(nb_, tt);
  if (tracked && to === 'partially_delivered') {
    const k = (nb_.trackEvents || []).filter((e) => e.type === 'ARRIVED' && /^Drop-off \d+ of/.test(e.text || '')).length;
    notifications.emit('partial_delivery', nb_, { variant: String(k), extra: { drop_number: String(k) } });
  }
  if (to === 'delivered' || to === 'completed') notifications.emit('delivery_completed', nb_);
  if (to === 'exception') notifications.emit('dispatch_exception', nb_, { variant: new Date().toISOString(), audience: 'admin', extra: { issue: note } });
  rec.status = to;
  rec.statusNote = to === 'exception' ? note : '';
  dispatch.ensureId(rec);
  dispatch.audit(rec, by, 'status', `${dispatch.STATUS[from]} → ${dispatch.STATUS[to]}${note ? ' · ' + note : ''}${tracked ? ' · customer tracking updated' : ''}`);
  store.saveDispatch(rec);
  sendJson(res, 200, dispatchDetail(store.getBooking(b.id), user));
}

/** POST /api/admin/dispatch/:id/driver — save/approve the driver (same rules as Orders). */
function dispatchDriver(res, b, body, user) {
  const existing = store.getDispatch(b.id);
  const rec = existing ? JSON.parse(JSON.stringify(existing)) : dispatch.blank(b);
  if (Number(body.version || 0) !== (rec.version || 0)) return vconflict(res, rec, b, user);
  if (!existing && !dispatch.ACTIVE_ORDER(b)) return sendJson(res, 409, { error: `${b.id} is closed — it can't get a new dispatch.` });
  const before = b.driver ? { name: b.driver.name, plate: b.driver.plateNumber } : null;
  const wasConfirmed = b.status === 'CONFIRMED';
  const r = setDriver(b.id, body.driver || {}, user);
  if (r.error) return sendJson(res, r.status, { error: r.error });
  const d = r.booking.driver;
  let detail = `${r.approved ? 'Driver assigned' : 'Driver details saved'}: ${d.name}${d.phone ? ' · +63 ' + d.phone : ''} · ${d.vehicleType}${d.plateNumber ? ' · ' + d.plateNumber : ''}`;
  if (r.approved && (!rec.status || dispatch.FLOW.indexOf(rec.status) < dispatch.FLOW.indexOf('driver_assigned'))) rec.status = 'driver_assigned';
  // Changing the driver after confirmation: tell the customer (once per change).
  if (wasConfirmed && before && (before.name !== d.name || before.plate !== d.plateNumber)) {
    if (dispatch.trackOnce(r.booking, 'NOTE', `Driver updated: ${d.name.split(' ')[0]}${d.plateNumber ? ' · ' + d.plateNumber : ''}`, user.email)) detail += ' · customer tracking updated';
  }
  dispatch.ensureId(rec);
  dispatch.audit(rec, user.email, 'driver', detail);
  store.saveDispatch(rec);
  sendJson(res, 200, dispatchDetail(store.getBooking(b.id), user));
}

/** POST /api/admin/dispatch/:id/cancel-confirm — the provider booking is cancelled too. */
function dispatchCancelConfirm(res, b, body, user) {
  const existing = store.getDispatch(b.id);
  if (!existing) return sendJson(res, 404, { error: 'No dispatch record for this order.' });
  const rec = JSON.parse(JSON.stringify(existing));
  if (Number(body.version || 0) !== (rec.version || 0)) return vconflict(res, rec, b, user);
  if (b.status !== 'CANCELLED' || rec.cancel.status !== 'pending') return sendJson(res, 409, { error: 'There is no provider cancellation waiting to be confirmed.' });
  const charge = user.role === 'admin' ? money(body.charge) : null;
  if (Number.isNaN(charge)) return sendJson(res, 400, { error: 'Enter the cancellation charge as a number (0 if none).' });
  rec.cancel = { ...rec.cancel, status: 'confirmed', ref: s_(body.ref, 60), charge: charge == null ? rec.cancel.charge : charge, confirmedAt: new Date().toISOString(), confirmedBy: user.email };
  rec.external.status = 'Cancelled';
  rec.status = 'cancelled';
  dispatch.audit(rec, user.email, 'cancel', `Provider cancellation confirmed${rec.cancel.ref ? ' · ref ' + rec.cancel.ref : ''}${charge != null ? ' · charge ₱' + charge.toFixed(2) : ''}`);
  store.saveDispatch(rec);
  sendJson(res, 200, dispatchDetail(store.getBooking(b.id), user));
}

/**
 * POST /api/admin/dispatch/:id/transfer — move this order's provider booking to another
 * order (e.g. its rebooking). Needs confirm:true; never moves the driver.
 */
function dispatchTransfer(res, b, body, user) {
  const src = store.getDispatch(b.id);
  if (!src || !src.external.ref) return sendJson(res, 400, { error: 'This order has no provider booking to move.' });
  if (Number(body.version || 0) !== (src.version || 0)) return vconflict(res, src, b, user);
  const tb = store.getBooking(s_(body.toBookingId, 40));
  if (!tb || tb.id === b.id) return sendJson(res, 404, { error: 'Choose the order to move it to.' });
  if (!dispatch.ACTIVE_ORDER(tb)) return sendJson(res, 409, { error: `${tb.id} is ${tb.status.toLowerCase()} — it can't take a provider booking.` });
  const tex = store.getDispatch(tb.id);
  const trec = tex ? JSON.parse(JSON.stringify(tex)) : dispatch.blank(tb);
  if (Number(body.targetVersion || 0) !== (trec.version || 0)) return vconflict(res, trec, tb, user);
  if (trec.external.ref) return sendJson(res, 409, { error: `${tb.id} already has provider booking ${trec.external.ref}.` });
  if (body.confirm !== true) return sendJson(res, 400, { error: 'Confirm moving the provider booking.', needsConfirm: true });
  const s = JSON.parse(JSON.stringify(src));
  trec.provider = { ...s.provider }; trec.external = { ...s.external };
  if (!trec.status || trec.status === 'pending') trec.status = 'submitted';
  trec.linkedFrom = b.id;
  dispatch.ensureId(trec);
  dispatch.audit(trec, user.email, 'link', `Provider booking ${s.external.ref} (${dispatch.providerLabel(s)}) moved here from ${b.id}. Driver not transferred.`);
  s.external = { ...dispatch.blank(b).external, notes: s.external.notes };
  s.cancel = { ...s.cancel, status: 'transferred' };
  s.linkedTo = tb.id;
  if (b.status === 'CANCELLED') s.status = 'cancelled';
  dispatch.audit(s, user.email, 'link', `Provider booking ${src.external.ref} moved to ${tb.id}.`);
  store.saveDispatch(trec); store.saveDispatch(s);
  console.log('[dispatch] transfer', src.external.ref, b.id, '->', tb.id, 'by', user.email);
  sendJson(res, 200, { from: dispatchDetail(store.getBooking(b.id), user), to: dispatchDetail(store.getBooking(tb.id), user) });
}

/** Cancelling an order keeps its dispatch history and flags an open provider booking. */
function dispatchOnCancel(b, by, reason) {
  const ex = store.getDispatch(b.id);
  if (!ex) return;
  const rec = JSON.parse(JSON.stringify(ex));
  if (rec.external.ref && rec.cancel.status !== 'confirmed' && rec.cancel.status !== 'transferred') {
    rec.cancel = { ...rec.cancel, status: 'pending', reason: String(reason || '').slice(0, 300), at: new Date().toISOString() };
    dispatch.audit(rec, by, 'cancel', `Order cancelled${reason ? ' (' + reason + ')' : ''} — provider booking ${rec.external.ref} must be cancelled with ${dispatch.providerLabel(rec)}.`);
  } else {
    rec.status = 'cancelled';
    dispatch.audit(rec, by, 'cancel', `Order cancelled${reason ? ' (' + reason + ')' : ''}.`);
  }
  store.saveDispatch(rec);
}


// ================================================== Notification Center (API) --
function notifView(n, full) {
  const v = { id: n.id, event: n.event, eventLabel: (notifications.EVENTS[n.event] || {}).label || n.event, bookingId: n.bookingId, customer: n.customerName,
    audience: n.audience, channel: n.channel, status: n.status, subject: n.subject, body: full ? n.body : String(n.body || '').slice(0, 160),
    to: n.audience === 'admin' ? 'Admin team' : n.channel === 'email' ? n.recipient.email : n.channel === 'sms' ? '+63 ' + n.recipient.phone : 'Customer (app)',
    attempts: n.attempts, lastError: n.lastError || '', createdAt: n.createdAt, sendAt: n.sendAt, sentAt: n.sentAt, nextAttemptAt: n.nextAttemptAt, readAt: n.readAt || null };
  if (full) v.log = n.log;
  return v;
}
function notifyCenter(q) {
  const all = store.listNotifications();
  const count = (st) => all.filter((n) => n.status === st).length;
  const stats = { total: all.length, sent: count('sent'), pending: count('pending'), scheduled: count('scheduled'), failed: count('failed'),
    dryRun: count('dry_run'), cancelled: count('cancelled') };
  const needle = String(q.get('q') || '').trim().toLowerCase();
  const from = q.get('from') ? new Date(q.get('from') + 'T00:00:00+08:00').toISOString() : '';
  const to = q.get('to') ? new Date(q.get('to') + 'T23:59:59+08:00').toISOString() : '';
  let list = all.filter((n) => (!q.get('event') || n.event === q.get('event')) && (!q.get('channel') || n.channel === q.get('channel'))
    && (!q.get('status') || n.status === q.get('status')) && (!q.get('audience') || n.audience === q.get('audience'))
    && (!from || n.createdAt >= from) && (!to || n.createdAt <= to)
    && (!needle || String(n.bookingId || '').toLowerCase().includes(needle) || String(n.customerName || '').toLowerCase().includes(needle)
      || String((n.recipient && (n.recipient.email || n.recipient.phone)) || '').toLowerCase().includes(needle)));
  list = list.slice().sort((a, z) => String(z.createdAt).localeCompare(String(a.createdAt)));
  const offset = Math.max(0, Number(q.get('offset')) || 0), limit = Math.min(100, Number(q.get('limit')) || 25);
  return { stats, total: list.length, items: list.slice(offset, offset + limit).map((n) => notifView(n)), nextOffset: offset + limit < list.length ? offset + limit : null };
}
function notifyConfig(user) {
  const owner = user.role === 'admin';
  const st = notifications.settings();
  const ch = {};
  for (const [k, a] of Object.entries(notifications.ADAPTERS)) ch[k] = { name: a.name, configured: a.configured(), enabled: !!(st[k] && st[k].enabled), on: notifications.channelOn(k), needs: a.needs };
  ch.inapp = { name: 'In-app', configured: true, enabled: true, on: true };
  return {
    events: Object.entries(notifications.EVENTS).map(([id, e]) => ({ id, label: e.label, customer: !!e.customer, admin: !!e.admin })),
    templates: Object.fromEntries(notifications.templateKeys().map((k) => [k, notifications.template(k)])),
    vars: notifications.VARS, adminOnlyVars: [...notifications.ADMIN_ONLY_VARS], extras: { cancel_reason_line: '" Reason: …" when there is a reason' },
    channels: ch, dryRun: !!st.dryRun, reminders: notifications.reminders(), startedAt: notifications.startedAt(), owner,
    audit: owner ? (store.getSetting('notifAudit') || []).slice(-50).reverse() : []
  };
}
async function handleNotify(req, res, url, pathname, user) {
  const owner = user.role === 'admin';
  if (req.method === 'GET') {
    if (pathname === '/api/admin/notify/center') return sendJson(res, 200, notifyCenter(url.searchParams));
    if (pathname === '/api/admin/notify/config') return sendJson(res, 200, notifyConfig(user));
    const m = pathname.match(/^\/api\/admin\/notify\/item\/([A-Za-z0-9]+)$/);
    if (m) { const n = store.getNotification(m[1]); return n ? sendJson(res, 200, notifView(n, true)) : sendJson(res, 404, { error: 'Notification not found.' }); }
    return sendJson(res, 404, { error: 'Not found' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
  const body = await readBody(req);
  const rm = pathname.match(/^\/api\/admin\/notify\/item\/([A-Za-z0-9]+)\/retry$/);
  if (rm) {
    const r = notifications.retry(rm[1], user.email);
    if (r.error) return sendJson(res, r.status, { error: r.error });
    notifications.audit(user.email, 'retry', rm[1]);
    return sendJson(res, 200, notifView(r.rec, true));
  }
  if (pathname === '/api/admin/notify/preview') {
    const key = String(body.key || '');
    const def = notifications.template(key);
    if (!def) return sendJson(res, 400, { error: 'Unknown template.' });
    const subject = body.subject != null ? String(body.subject).slice(0, 200) : def.subject;
    const text = body.body != null ? String(body.body).slice(0, 2000) : def.body;
    const bad = notifications.validate(key, subject, text);
    let b = body.bookingId ? store.getBooking(String(body.bookingId)) : null;
    if (body.bookingId && !b) return sendJson(res, 404, { error: 'Order not found.' });
    if (!b) b = sampleBooking();
    const v = notifications.varsFor(b, { previous_vehicle: 'Light Van', drop_number: '1', new_order_ref: 'KG-202612-00099', issue: 'Example issue text.', cancel_reason: b.cancelReason || 'Example reason' });
    return sendJson(res, 200, { subject: notifications.render(subject, v), body: notifications.render(text, v), invalid: bad, sample: !body.bookingId, smsLength: key.endsWith('.sms') ? notifications.render(text, v).length : null });
  }
  if (pathname === '/api/admin/notify/email-preview') {
    const r = customerEmail(body);
    return r.error ? sendJson(res, r.status || 400, { error: r.error }) : sendJson(res, 200, { subject: r.subject, html: r.html, sample: r.sample });
  }
  if (!owner) return sendJson(res, 403, { error: 'Only an Admin can change notification templates and settings.' });
  if (pathname === '/api/admin/notify/test-email') {
    const to = String(body.to || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to) || to.length > 200) return sendJson(res, 400, { error: 'Enter a valid email address.' });
    if (!notifications.ADAPTERS.email.configured()) return sendJson(res, 409, { error: 'Email isn\'t set up yet — add RESEND_API_KEY and NOTIFY_EMAIL_FROM in Railway.' });
    const t = Date.now(); testEmailLog = testEmailLog.filter((x) => t - x < 10 * 60000);
    if (testEmailLog.length >= 10) return sendJson(res, 429, { error: 'Too many test emails — try again in a few minutes.' });
    const r = customerEmail(body);
    if (r.error) return sendJson(res, r.status || 400, { error: r.error });
    testEmailLog.push(t);
    try {
      // "Exact copy": a real order, sent to the admin exactly as the customer gets it (no test banner, no [Test] in the subject).
      const exact = body.exact === true && !r.sample;
      const sent = await notifications.ADAPTERS.email.send({ id: 'test-' + crypto.randomBytes(8).toString('hex'), event: r.event, subject: (exact ? '' : '[Test] ') + r.subject, body: r.body,
        recipient: { email: to }, bookingId: null, sampleBooking: r.booking, test: !exact });
      notifications.audit(user.email, exact ? 'customer-view copy' : 'test email', `${r.event} → ${to}${r.sample ? ' (sample order)' : ' (' + r.booking.id + ')'}`);
      return sendJson(res, 200, { ok: true, to, providerId: sent && sent.providerId });
    } catch (err) {
      return sendJson(res, 502, { error: 'Resend didn\'t accept it: ' + String(err.message || err).slice(0, 200) });
    }
  }
  if (pathname === '/api/admin/notify/template') {
    const key = String(body.key || '');
    const def = notifications.template(key);
    if (!def) return sendJson(res, 400, { error: 'Unknown template.' });
    const all = store.getSetting('notifTemplates') || {};
    if (body.reset) { delete all[key]; store.setSetting('notifTemplates', all); notifications.audit(user.email, 'template reset', key); return sendJson(res, 200, notifications.template(key)); }
    const subject = String(body.subject != null ? body.subject : def.subject).slice(0, 200);
    const text = String(body.body != null ? body.body : def.body).slice(0, 2000);
    if (!text.trim()) return sendJson(res, 400, { error: 'The message can\'t be empty.' });
    if (!key.endsWith('.sms') && !subject.trim()) return sendJson(res, 400, { error: 'Add a title / subject.' });
    const bad = notifications.validate(key, subject, text);
    if (bad.length) return sendJson(res, 400, { error: 'Unknown or not allowed: ' + bad.map((x) => '{{' + x + '}}').join(', '), invalid: bad });
    all[key] = { subject, body: text, active: body.active !== false, updatedAt: new Date().toISOString(), updatedBy: user.email };
    store.setSetting('notifTemplates', all);
    notifications.audit(user.email, 'template saved', `${key}${body.active === false ? ' (off)' : ''}`);
    return sendJson(res, 200, notifications.template(key));
  }
  if (pathname === '/api/admin/notify/settings') {
    const cur = { ...(store.getSetting('notifSettings') || {}) };
    const changes = [];
    if (typeof body.dryRun === 'boolean' && body.dryRun !== !!cur.dryRun) { cur.dryRun = body.dryRun; changes.push('dry-run ' + (body.dryRun ? 'ON' : 'off')); }
    for (const ch of ['email', 'sms']) {
      if (!body[ch] || typeof body[ch].enabled !== 'boolean') continue;
      if (body[ch].enabled && !notifications.ADAPTERS[ch].configured()) return sendJson(res, 400, { error: `${notifications.ADAPTERS[ch].name} isn't set up yet. Add ${notifications.ADAPTERS[ch].needs} in Railway first.` });
      if (!!(cur[ch] && cur[ch].enabled) !== body[ch].enabled) { cur[ch] = { enabled: body[ch].enabled }; changes.push(ch + ' ' + (body[ch].enabled ? 'ON' : 'off')); }
    }
    if (body.reminders) {
      const lim = { pickupReminderHours: [1, 48], adminUpcomingHours: [1, 48], unassignedHours: [1, 72], paymentWaitMinutes: [5, 1440], cancelUnresolvedHours: [1, 72] };
      const r = { ...(cur.reminders || {}) };
      for (const [k, [lo, hi]] of Object.entries(lim)) {
        if (body.reminders[k] == null || body.reminders[k] === '') continue;
        const n = Number(body.reminders[k]);
        if (!(n >= lo && n <= hi)) return sendJson(res, 400, { error: `${k} must be between ${lo} and ${hi}.` });
        if (r[k] !== n) { r[k] = n; changes.push(`${k} = ${n}`); }
      }
      cur.reminders = r;
    }
    store.setSetting('notifSettings', cur);
    if (changes.length) notifications.audit(user.email, 'settings', changes.join(', '));
    return sendJson(res, 200, notifyConfig(user));
  }
  return sendJson(res, 404, { error: 'Not found' });
}
let testEmailLog = [];
/** Render a customer email (subject, text, branded HTML) for an event — on a real order or the demo order. */
function customerEmail(body) {
  const event = String(body.event || '');
  const key = event + '.customer.email';
  const tpl = notifications.template(key);
  if (!tpl) return { error: 'Unknown email.' };
  let b = null;
  if (body.bookingId) { b = store.getBooking(String(body.bookingId)); if (!b) return { status: 404, error: 'Order not found.' }; }
  const sample = !b;
  if (!b) b = demo.booking(event);
  const v = notifications.varsFor(b, { previous_vehicle: 'L300 Van', drop_number: '1', new_order_ref: 'KG-DEMO-0002', cancel_reason: b.cancelReason || '' });
  const subject = notifications.render(body.subject != null ? String(body.subject).slice(0, 200) : tpl.subject, v);
  const text = notifications.render(body.body != null ? String(body.body).slice(0, 2000) : tpl.body, v);
  const html = notifications.emailHtml({ event, subject, body: text }, b, !(body.exact === true && !sample));
  return { event, subject, body: text, html, booking: b, sample };
}
/** A made-up order for template previews (never saved). */
function sampleBooking() {
  return { id: 'KG-202612-00001', status: 'CONFIRMED', schedulingMode: 'schedule', pickupAt: new Date(Date.now() + 864e5).toISOString(),
    contact: { name: 'Juan Dela Cruz', company: 'Sample Trading Co.' }, pickup: { label: 'Santa Maria, Bulacan' },
    destinations: [{ label: 'Novaliches, Quezon City' }, { label: 'Fairview, Quezon City' }], quote: { total: 13575, vehicle: { name: 'Open Truck 21ft' } },
    driver: { name: 'Melboy C. Gaitera', plateNumber: 'NKR8980', vehicleType: 'Open Truck 21ft' }, paymentMethod: 'bank', trackToken: 'sample-tracking-link' };
}

// ------------------------------------------------- driver recruitment --
function sendDoc(res, doc) {
  res.writeHead(200, { 'Content-Type': doc.type, 'Content-Length': doc.buf.length, 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" });
  res.end(doc.buf);
}

/** The applicant's own application. Registration must be switched on in Operations (team can always test). */
// ------------------------------------------------ private invitations --
const INV_COOKIE = 'kg_inv';
const rl = new Map();
/** Simple sliding-window rate limit (per key). */
function limited(key, max, windowMs) {
  const t = Date.now(); const arr = (rl.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t); rl.set(key, arr);
  if (rl.size > 20000) rl.clear();
  return arr.length > max;
}
function readCookie(req, name) {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
function invCookie(req, token, maxAge) {
  return [`${INV_COOKIE}=${token ? encodeURIComponent(token) : ''}`, 'Path=/api/drive/invite', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`,
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'Secure' : null].filter(Boolean).join('; ');
}

async function handleInvite(req, res, pathname, user) {
  res.setHeader('Cache-Control', 'no-store');
  if (!operations.isOn('driverInvites')) return sendJson(res, 404, { error: 'Not found' });
  const ip = clientIp(req);
  if (limited('inv:' + ip, 40, 10 * 60 * 1000)) return sendJson(res, 429, { error: 'Too many attempts. Please wait a few minutes and try again.' });
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
  const body = await readBody(req, 8 * 1024).catch(() => ({}));
  const state = (inv) => ({ ok: true, firstName: (inv.name || '').split(' ')[0], contactType: inv.contact.type, contactMasked: invites.mask(inv.contact), expiresAt: inv.expiresAt,
    loggedIn: !!user, accountMatches: invites.accountMatches(inv, user), isTeam: isTeam(user) });

  // 1. The page hands over the token from the link (#token=…) once; it is kept in an HttpOnly cookie from then on.
  if (pathname === '/api/drive/invite/claim') {
    const token = String(body.token || '');
    const r = invites.check(token);
    if (!r.ok) { res.setHeader('Set-Cookie', invCookie(req, '', 0)); return sendJson(res, 200, { ok: false, reason: r.reason }); }
    res.setHeader('Set-Cookie', invCookie(req, token, 3 * 3600));
    return sendJson(res, 200, state(r.inv));
  }
  const token = readCookie(req, INV_COOKIE);
  if (pathname === '/api/drive/invite/forget') { res.setHeader('Set-Cookie', invCookie(req, '', 0)); return sendJson(res, 200, { ok: true }); }
  if (!token) return sendJson(res, 200, { ok: false, reason: 'Open the invitation link from KARGADA again.' });
  const inv = invites.byToken(token);
  if (pathname === '/api/drive/invite/state') {
    const r = invites.check(token);
    return sendJson(res, 200, r.ok ? state(r.inv) : { ok: false, reason: r.reason });
  }
  if (!user) return sendJson(res, 401, { error: 'Please log in first.' });
  if (isTeam(user)) return sendJson(res, 400, { error: 'Admin and staff accounts cannot redeem a driver invitation — use the applicant\'s own account.' });
  if (!inv) return sendJson(res, 400, { error: 'This invitation link is not valid.' });

  // 2. Send a verification code to the invitation's email / mobile (must match the logged-in account).
  if (pathname === '/api/drive/invite/send-code') {
    if (limited('invcode:' + user.id, 6, 60 * 60 * 1000)) return sendJson(res, 429, { error: 'Too many codes requested. Please try again later.' });
    try {
      const code = invites.issueCode(inv, user);
      const text = `Your KARGADA driver invitation code is ${code}. It expires in 10 minutes. Don't share this code with anyone.`;
      if (inv.contact.type === 'email') await notifications.sendSimpleEmail({ to: inv.contact.value, subject: 'Your KARGADA verification code', text, idempotencyKey: 'invcode-' + inv.id + '-' + Date.now() });
      else await notifications.sendSimpleSms({ phone: inv.contact.value, text });
      return sendJson(res, 200, { ok: true, sentTo: invites.mask(inv.contact) });
    } catch (err) { return sendJson(res, 400, { error: err.message }); }
  }
  // 3. Redeem with the code — atomic, single use. The account is then authorized for its own application.
  if (pathname === '/api/drive/invite/redeem') {
    if (limited('invredeem:' + user.id, 10, 15 * 60 * 1000)) return sendJson(res, 429, { error: 'Too many attempts. Please wait and try again.' });
    try {
      const done = invites.redeem(token, String(body.code || '').trim(), user);
      let a = store.getApplicationByUser(user.id);
      if (!a) store.saveApplication({ ...recruit.blank(user), inviteId: done.id, authorizedAt: done.redeemedAt });
      else store.saveApplication({ ...a, inviteId: done.id, authorizedAt: done.redeemedAt });
      res.setHeader('Set-Cookie', invCookie(req, '', 0));
      console.log('[invite]', done.id, 'redeemed');
      return sendJson(res, 200, { ok: true, next: '/drive/apply' });
    } catch (err) { return sendJson(res, 400, { error: err.message }); }
  }
  return sendJson(res, 404, { error: 'Not found' });
}

/**
 * Is this account allowed into the driver application (page, API, documents)?
 * Only: the KARGADA team (testing), public registration if ever switched on,
 * or an applicant whose own invitation was redeemed and not revoked.
 * A normal customer account never gets access by default.
 */
function driveAuthorized(user, a) {
  if (!user) return false;
  if (isTeam(user)) return true;
  if (operations.isOn('driverRegistration')) return true;
  return !!(a && a.inviteId && operations.isOn('driverInvites') && invites.authorizes(a.inviteId, user.id));
}
const driveOpenFor = driveAuthorized;

async function handleDrive(req, res, pathname, user) {
  let a = store.getApplicationByUser(user.id);
  res.setHeader('Cache-Control', 'no-store');
  if (!driveAuthorized(user, a)) return sendJson(res, 404, { error: 'Not found' });
  const open = true;
  if (req.method === 'GET' && pathname === '/api/drive/me') return sendJson(res, 200, { open, application: a ? recruit.applicantView(a) : null });
  const doc = pathname.match(/^\/api\/drive\/me\/docs\/([a-z_]+)$/);
  if (req.method === 'GET' && doc) {
    const d = a && recruit.readDoc(a, doc[1]);
    return d ? sendDoc(res, d) : sendJson(res, 404, { error: 'Document not found.' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
  const body = await readBody(req, pathname === '/api/drive/me/doc' ? 5 * 1024 * 1024 : 64 * 1024).catch((e) => ({ __err: e }));
  if (body.__err) return sendJson(res, body.__err.statusCode || 400, { error: body.__err.statusCode === 413 ? 'The file is too big — keep it under 3.5 MB.' : 'Could not read the request.' });
  try {
    if (!a) a = store.saveApplication(recruit.blank(user));
    if (pathname === '/api/drive/me') recruit.update(a, body);
    else if (pathname === '/api/drive/me/doc') recruit.addDoc(a, String(body.kind || ''), body.dataUrl, body.name);
    else if (pathname === '/api/drive/me/submit') {
      recruit.submit(a, { consent: body.consent, ip: clientIp(req) });
      store.addConsent({ userId: user.id, context: 'driver_application', ref: a.id, documents: { privacy: legal.LEGAL_VERSIONS.privacy },
        ip: clientIp(req), userAgent: String(req.headers['user-agent'] || '').slice(0, 300) });
      console.log('[recruit] application submitted', a.id);
    } else return sendJson(res, 404, { error: 'Not found' });
    store.saveApplication(a);
    return sendJson(res, 200, { open, application: recruit.applicantView(a) });
  } catch (err) { return sendJson(res, 400, { error: err.message, missing: err.missing }); }
}

async function handleDriveAdmin(req, res, pathname, user) {
  if (pathname === '/api/admin/drive/invites' || pathname.startsWith('/api/admin/drive/invites/')) {
    if (user.role !== 'admin') return sendJson(res, 403, { error: 'Only the Admin (owner) can manage driver invitations.' });
    res.setHeader('Cache-Control', 'no-store');
    const site = String(process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/\/+$/, '');
    const listView = () => {
      const appOf = (inv) => { const u = inv.redeemedBy && store.getApplicationByUser(inv.redeemedBy.userId); return u ? u.status : null; };
      return { invites: invites.list().map((i) => invites.view(i, appOf(i))).reverse(), audit: invites.auditLog(100),
        enabled: operations.isOn('driverInvites'), publicRegistration: operations.isOn('driverRegistration'), smsReady: notifications.ADAPTERS.sms.configured(), emailReady: notifications.ADAPTERS.email.configured() };
    };
    if (req.method === 'GET' && pathname === '/api/admin/drive/invites') return sendJson(res, 200, listView());
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
    if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
    const body = await readBody(req);
    const link = (token) => site + '/drive/invite#token=' + token;
    try {
      if (pathname === '/api/admin/drive/invites') {
        if (!operations.isOn('driverInvites')) return sendJson(res, 409, { error: 'Private driver invitations are off in Operations.' });
        const { invite, token } = invites.create({ name: body.name, contactType: body.contactType, contact: body.contact, hours: body.hours == null ? 48 : body.hours, note: body.note,
          by: user.email, smsReady: notifications.ADAPTERS.sms.configured() });
        console.log('[invite] created', invite.id);
        return sendJson(res, 200, { invite: invites.view(invite), link: link(token), ...listView() });
      }
      const act = pathname.match(/^\/api\/admin\/drive\/invites\/(INV[A-F0-9]+)\/(resend|revoke)$/);
      if (act && act[2] === 'resend') { const { invite, token } = invites.resend(act[1], user.email); console.log('[invite] resent', invite.id); return sendJson(res, 200, { invite: invites.view(invite), link: link(token), ...listView() }); }
      if (act && act[2] === 'revoke') { invites.revoke(act[1], user.email); console.log('[invite] revoked', act[1]); return sendJson(res, 200, listView()); }
    } catch (err) { return sendJson(res, 400, { error: err.message }); }
    return sendJson(res, 404, { error: 'Not found' });
  }
  if (req.method === 'GET' && pathname === '/api/admin/drive/applications') {
    const list = store.listApplications().filter((a) => a.status !== 'draft').map(recruit.adminView)
      .sort((x, z) => String(z.submittedAt || '').localeCompare(String(x.submittedAt || '')));
    const drafts = store.listApplications().filter((a) => a.status === 'draft').length;
    return sendJson(res, 200, { applications: list, drafts, open: operations.isOn('driverRegistration'), statuses: recruit.STATUS, docs: recruit.DOCS });
  }
  const doc = pathname.match(/^\/api\/admin\/drive\/applications\/([A-Z0-9]+)\/docs\/([a-z_]+)$/);
  if (req.method === 'GET' && doc) {
    const a = store.getApplication(doc[1]);
    const d = a && recruit.readDoc(a, doc[2]);
    return d ? sendDoc(res, d) : sendJson(res, 404, { error: 'Document not found.' });
  }
  const rv = pathname.match(/^\/api\/admin\/drive\/applications\/([A-Z0-9]+)\/review$/);
  if (req.method === 'POST' && rv) {
    if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
    const body = await readBody(req);
    if (!operations.isOn('driverAccreditation')) return sendJson(res, 409, { error: 'Driver accreditation review is off in Operations.' });
    const a = store.getApplication(rv[1]);
    if (!a) return sendJson(res, 404, { error: 'Application not found.' });
    try {
      recruit.review(a, { decision: String(body.decision || ''), note: body.note, by: user.email });
      store.saveApplication(a);
      console.log('[recruit]', a.id, '→', a.status, 'by', user.email);
      return sendJson(res, 200, { application: recruit.adminView(a) });
    } catch (err) { return sendJson(res, 400, { error: err.message }); }
  }
  return sendJson(res, 404, { error: 'Not found' });
}

// ------------------------------------------------- operational settings --
/** Driver network, from the real driver register (no estimates). */
function driverNetwork() {
  const list = store.listDrivers();
  const since = Date.now() - 30 * 86400000;
  const recent = new Set(store.listBookings(5000).filter((b) => b.driver && Date.parse(b.confirmedAt || b.createdAt) > since)
    .flatMap((b) => [String(b.driver.savedDriverId || ''), ((b.driver.name || '') + '|' + (b.driver.plateNumber || ''))].filter(Boolean).map((k) => k.toLowerCase())));
  const by = {}; const comp = { ok: 0, expiring: 0, expired: 0, incomplete: 0 };
  let withPhone = 0, active = 0;
  for (const d of list) {
    const c = compliance(d).status; comp[c] = (comp[c] || 0) + 1;
    const v = d.vehicleType || 'Not recorded'; by[v] = (by[v] || 0) + 1;
    if (d.phone) withPhone++;
    if (recent.has(String(d.id).toLowerCase()) || recent.has(((d.name || '') + '|' + (d.plateNumber || '')).toLowerCase())) active++;
  }
  const apps = store.listApplications();
  const count = (st) => apps.filter((a) => a.status === st).length;
  const prov = {};
  apps.filter((a) => a.status === 'verified').forEach((a) => { const k = (a.personal.province || 'Not given').trim(); prov[k] = (prov[k] || 0) + 1; });
  const submittedEver = apps.filter((a) => a.submittedAt).length;
  return { total: list.length, withPhone, activeLast30: active, compliance: comp,
    byVehicle: Object.entries(by).sort((a, z) => z[1] - a[1]).map(([vehicle, count]) => ({ vehicle, count })),
    selfRegistered: count('verified'), applications: { started: apps.length, submitted: submittedEver, pending: count('submitted'), needsChanges: count('needs_changes'), verified: count('verified'), rejected: count('rejected'),
      conversionPct: apps.length ? Math.round(submittedEver / apps.length * 100) : null, approvalPct: submittedEver ? Math.round(count('verified') / submittedEver * 100) : null },
    verifiedByProvince: Object.entries(prov).sort((a, z) => z[1] - a[1]).map(([province, n]) => ({ province, count: n })),
    note: 'The register lists drivers your team saved from fulfilled bookings (mostly Transportify drivers). Self-registered partners are counted from applications.' };
}

/** Fulfillment money for the last N days, split by who fulfilled the trip. */
function fulfillmentSummary(days = 30) {
  const since = Date.now() - days * 86400000;
  const rows = {};
  for (const b of store.listBookings(5000)) {
    if (b.status === 'CANCELLED' || Date.parse(b.createdAt) < since) continue;
    const rec = dispatch.recordFor(b);
    const src = rec.provider && rec.provider.type ? rec.provider.type : 'unassigned';
    const r = rows[src] || (rows[src] = { source: src, label: src === 'unassigned' ? 'Not dispatched yet' : dispatch.PROVIDER_TYPES[src] || src, orders: 0, revenue: 0, providerCost: 0, expenses: 0, costMissing: 0 });
    r.orders++; r.revenue += Number(b.quote.total) || 0;
    const cost = rec.external && rec.external.cost != null ? Number(rec.external.cost) : null;
    if (cost == null) r.costMissing++; else r.providerCost += cost;
    r.expenses += (rec.expenses || []).reduce((t, e) => t + (Number(e.amount) || 0), 0);
  }
  const list = Object.values(rows).map((r) => ({ ...r, revenue: r2(r.revenue), providerCost: r2(r.providerCost), expenses: r2(r.expenses),
    margin: r.costMissing ? null : r2(r.revenue - r.providerCost - r.expenses) }));
  return { days, rows: list, internal: { orders: 0, note: 'No internal (KARGADA driver) trips yet — commission and driver earnings start when internal fulfillment is switched on.' } };
}

async function handleOperations(req, res, pathname, user) {
  const view = () => ({ ...operations.config(), network: driverNetwork(), fulfillment: fulfillmentSummary(30) });
  if (req.method === 'GET' && pathname === '/api/admin/operations') return sendJson(res, 200, view());
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
  const body = await readBody(req).catch(() => ({}));
  const ctx = { by: user.email, reason: body.reason };
  try {
    if (pathname === '/api/admin/operations/mode') operations.setMode(String(body.mode || ''), { ...ctx, confirm: String(body.confirm || '').trim().toUpperCase() });
    else if (pathname === '/api/admin/operations/module') operations.setModule(String(body.id || ''), String(body.state || ''), ctx);
    else if (pathname === '/api/admin/operations/founding') operations.setFounding(body.founding || {}, ctx);
    else if (pathname === '/api/admin/operations/revert') operations.revert(String(body.id || ''), ctx);
    else return sendJson(res, 404, { error: 'Not found' });
    console.log('[operations]', pathname.split('/').pop(), 'by', user.email);
    return sendJson(res, 200, view());
  } catch (err) { return sendJson(res, 400, { error: err.message }); }
}

async function handleDispatch(req, res, url, pathname, user) {
  const isOwner = user.role === 'admin';
  if (req.method === 'GET') {
    if (pathname === '/api/admin/dispatch/config') return sendJson(res, 200, dispatchConfig(user));
    if (pathname === '/api/admin/dispatch/search') {
      const q = url.searchParams;
      return sendJson(res, 200, dispatch.search(q.get('q'), { history: q.get('history') === '1', offset: Math.max(0, Number(q.get('offset')) || 0), limit: Math.min(50, Number(q.get('limit')) || 20) }));
    }
    if (pathname === '/api/admin/dispatch') {
      const p = Object.fromEntries(url.searchParams.entries());
      return sendJson(res, 200, dispatch.queue(p, dctx(user)));
    }
    const m = pathname.match(/^\/api\/admin\/dispatch\/([A-Za-z0-9-]+)$/);
    if (m) {
      const b = store.getBooking(m[1]);
      if (!b) return sendJson(res, 404, { error: 'Order not found' });
      return sendJson(res, 200, dispatchDetail(b, user));
    }
    return sendJson(res, 404, { error: 'Not found' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
  const body = await readBody(req, 400 * 1024);
  if (pathname === '/api/admin/dispatch/config') {
    if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can change the warning thresholds.' });
    try { return sendJson(res, 200, { thresholds: dispatch.setThresholds(body.thresholds || {}) }); }
    catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
  }
  const m = pathname.match(/^\/api\/admin\/dispatch\/([A-Za-z0-9-]+)(?:\/(status|driver|cancel-confirm|transfer))?$/);
  if (!m) return sendJson(res, 404, { error: 'Not found' });
  const id = m[1], action = m[2] || 'save';
  const keys = action === 'transfer' ? [id, s_(body.toBookingId, 40)].sort() : [id];
  // One change at a time per order (and both orders for a transfer).
  const run = () => {
    const b = store.getBooking(id);
    if (!b) return sendJson(res, 404, { error: 'Order not found' });
    if (action === 'save') return dispatchSave(res, b, body, user);
    if (action === 'status') return dispatchStatus(res, b, body, user);
    if (action === 'driver') return dispatchDriver(res, b, body, user);
    if (action === 'cancel-confirm') return dispatchCancelConfirm(res, b, body, user);
    return dispatchTransfer(res, b, body, user);
  };
  return withLock('dispatch:' + keys[0], () => (keys[1] ? withLock('dispatch:' + keys[1], run) : run()));
}

// ---------------------------------------------------------- order messages --
const chatEnabled = (b) => b && (b.status === 'CONFIRMED' || b.status === 'COMPLETED');

function apiGetMessages(res, id, user) {
  const booking = store.getBooking(id);
  if (!canSee(user, booking)) return sendJson(res, 404, { error: 'Order not found' });
  sendJson(res, 200, {
    enabled: chatEnabled(booking),
    status: booking.status,
    driver: booking.assignedDriver || null,
    customerName: (booking.contact && booking.contact.name) || null,
    driverName: (booking.driver && booking.driver.name) || booking.assignedDriver || null,
    driverInfo: chatEnabled(booking) ? (forCustomer(booking, user).driver || null) : null,
    messages: booking.messages || []
  });
}

function apiPostMessage(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!canSee(user, booking)) return sendJson(res, 404, { error: 'Order not found' });
  if (!chatEnabled(booking)) return sendJson(res, 409, { error: 'Chat opens once a driver is assigned.' });
  const text = String(body.text || '').trim();
  if (!text) return sendJson(res, 400, { error: 'Message is empty.' });
  // Who is talking: the order's owner is always the customer, even when that
  // account is also an admin. From the admin dashboard (as='driver'|'admin')
  // the admin speaks for the driver or for KARGADA support.
  const owner = booking.userId === user.id;
  let sender = 'customer';
  if (isTeam(user) && (body.as === 'driver' || body.as === 'admin')) sender = body.as;
  else if (!owner && isTeam(user)) sender = 'driver';
  const message = store.addMessage(id, { sender, text, byUserId: user.id });
  if (sender === 'customer') notify.chat(booking, text);
  sendJson(res, 201, message);
}

function apiEditMessage(res, id, messageId, body, user) {
  const booking = store.getBooking(id);
  if (!booking) return sendJson(res, 404, { error: 'Order not found' });
  const text = String(body.text || '').trim();
  if (!text) return sendJson(res, 400, { error: 'Message is empty.' });
  const message = store.editMessage(id, messageId, text, user.email, body.sender);
  if (!message) return sendJson(res, 404, { error: 'Message not found' });
  sendJson(res, 200, message);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function apiRecommend(res, body) {
  const result = pricing.recommendVehicle(
    {
      weightKg: body.weightKg,
      volumeM3: body.volumeM3,
      weatherSensitive: body.weatherSensitive,
      oversized: body.oversized
    },
    fleet.FLEET
  );
  sendJson(res, 200, result);
}

async function apiCreateBooking(req, res, body, user) {
  if (payMethod(body.paymentMethod) === 'billed' && !canPayLater(user)) return sendJson(res, 403, { error: PAY_LATER_DENIED, payLater: false });
  const required = ['vehicleId', 'pickup', 'destinations'];
  for (const key of required) {
    if (!body[key]) return sendJson(res, 400, { error: `Missing field: ${key}` });
  }
  if (!Array.isArray(body.destinations) || !body.destinations.length) {
    return sendJson(res, 400, { error: 'At least one destination is required.' });
  }
  if (!body.contact || !str(body.contact.name, 120) || !str(body.contact.phone, 20)) {
    return sendJson(res, 400, { error: 'Sender name and phone number are required.' });
  }

  if (!body.consent || body.consent.privacy !== true || body.consent.carriage !== true) {
    return sendJson(res, 400, { error: 'Please agree to the Privacy Notice and the Terms of Carriage to continue.' });
  }

  // Never trust client geometry: points must be real places in the Philippines,
  // and the billed distance can't be shorter than the straight line between them.
  const pickup = cleanPlace(body.pickup);
  const destinations = body.destinations.slice(0, 20).map(cleanPlace);
  if (!pickup || destinations.some((d) => !d)) {
    return sendJson(res, 400, { error: 'Please choose the pick-up and drop-off addresses from the suggestions (Philippines only).' });
  }
  if (!fleet.FLEET.some((v) => v.id === body.vehicleId)) return sendJson(res, 400, { error: 'Unknown vehicle type.' });
  // Every drop-off needs a recipient the driver can reach: name + valid mobile number,
  // whoever is paying. Checked before the payer so switching the payer can't skip it.
  // Older callers send a single drop-off's contact as a separate "recipient".
  if (destinations.length === 1 && body.recipient && !destinations[0].contactName && !destinations[0].contactPhone) {
    destinations[0].contactName = str(body.recipient.name, 120);
    destinations[0].contactPhone = str(body.recipient.phone, 20);
  }
  for (let k = 0; k < destinations.length; k++) {
    const d = destinations[k];
    if (!str(d.contactName, 120) || !/^9\d{9}$/.test(store.normPhone(d.contactPhone || ''))) {
      const which = destinations.length > 1 ? ` for drop-off ${k + 1}` : '';
      return sendJson(res, 400, { error: `Enter the recipient's name and a valid phone number${which}.`, recipientStop: k + 1, payerStop: k + 1, payerField: !str(d.contactName, 120) ? 'contactName' : 'contactPhone' });
    }
  }
  // Whoever is "Responsible for payment" needs a name and a valid mobile number.
  if (body.payer != null) {
    const stops = [pickup, ...destinations];
    const pi = Number(body.payer);
    if (!Number.isInteger(pi) || pi < 0 || pi >= stops.length) return sendJson(res, 400, { error: 'Choose who pays for this trip.' });
    const payer = stops[pi];
    if (!str(payer.contactName, 120)) return sendJson(res, 400, { error: 'Enter the payer\'s name.', payerStop: pi, payerField: 'contactName' });
    if (!/^9\d{9}$/.test(store.normPhone(payer.contactPhone || ''))) return sendJson(res, 400, { error: 'Enter a valid phone number for the payer.', payerStop: pi, payerField: 'contactPhone' });
  }
  let straightKm = 0;
  [pickup, ...destinations].reduce((a, b) => { straightKm += haversineKm(a, b); return b; });
  // The server decides the billed km (same route engine and correction as the map), never the browser.
  const claimedKm = Number(body.distanceKm);
  let serverKm = null;
  try { serverKm = (await distance.route([pickup, ...destinations])).distanceKm; } catch (e) { /* use the floor below */ }
  const distanceKm = Math.round((serverKm || Math.max(Number.isFinite(claimedKm) ? claimedKm : 0, straightKm)) * 100) / 100;
  if (distanceKm > 3000) return sendJson(res, 400, { error: 'That route is too long for land delivery — try Interisland.' });
  const pickupAt = body.pickupAt && !Number.isNaN(new Date(body.pickupAt).getTime()) ? new Date(body.pickupAt).toISOString() : new Date().toISOString();

  let quote;
  try {
    quote = await quoteFor({ ...body, pickup, destinations, points: [pickup, ...destinations], distanceKm, pickupAt, stops: destinations.length });
  } catch (err) {
    if (err.pickupError) return sendJson(res, 400, { error: err.message, pickupError: true });
    throw err;
  }
  const coupon = await couponFromBody(body, user, { kind: 'regular', total: quote && quote.total, max: quote && !quote.error ? voucherMaxFor('regular', quote) : undefined });
  if (coupon && coupon.error) return sendJson(res, 400, { error: coupon.error });
  if (coupon && quote && !quote.error) quote = promo.applyDiscount(quote, coupon.spec, 'vatable');
  // The customer must see the exact total before booking: if it changed since their
  // last quote (time passed, live rate moved, voucher ended), stop and show the new one.
  const expected = Number(body.expectedTotal);
  if (body.expectedTotal != null && Number.isFinite(expected) && quote && Math.abs(quote.total - expected) > 0.009) {
    return sendJson(res, 409, { error: `The price changed to ₱${quote.total.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Review the new total, then tap Book now again.`,
      quoteChanged: true, total: quote.total, previousTotal: expected, quote: hideCost(quote) });
  }
  const quotationId = body.quotationId && store.getQuotation(body.quotationId) ? body.quotationId : null;

  const booking = store.createBooking({
    userId: user.id,
    pickup,
    destinations,
    pickupAt: quote.pickupAt || pickupAt,
    schedulingMode: quote.schedulingMode || 'quick',
    quickOption: quote.quickOption,
    fullDay: quote.fullDay || null,
    contact: {
      name: str(body.contact.name, 120),
      phone: str(body.contact.phone, 20),
      company: str(body.contact.company, 160),
      email: str(body.contact.email, 160),
      address: str(body.contact.address, 300),
      tin: str(body.contact.tin, 30)
    },
    quotationId,
    recipient: body.recipient && (body.recipient.name || body.recipient.phone)
      ? { name: str(body.recipient.name, 120), phone: str(body.recipient.phone, 20) } : null,
    assignedDriver: str(body.assignedDriver, 120) || null,
    paymentMethod: payMethod(body.paymentMethod),
    payer: Number.isInteger(Number(body.payer)) && Number(body.payer) >= 0 && Number(body.payer) <= destinations.length ? Number(body.payer) : 0,
    requireSignatures: body.requireSignatures !== false,
    notes: str(body.notes, 1000),
    quote
  });

  takeConsent(req, body, user, 'booking', ['privacy', 'carriage'], booking.id);
  if (coupon) promo.redeem(coupon.code, booking.id);
  notify.newOrder(booking);
  notifications.emit('order_created', booking);

  // Remember the mobile number on accounts that don't have one yet (e.g. Google sign-ups).
  const phone = store.normPhone(body.contact.phone);
  if (!user.phone && /^9\d{9}$/.test(phone) && !store.findUser(phone)) store.updateUser(user.id, { phone });

  // Optional: send new city orders straight to Transportify.
  if (process.env.TRANSPORTIFY_AUTO_DISPATCH === 'true' && transportify.configured() && booking.paymentMethod === 'billed') {
    carrier.dispatch(booking.id, 'auto').catch((e) => notify.carrierAlert(store.getBooking(booking.id), 'Auto-send to Transportify failed: ' + e.message));
  }
  sendJson(res, 201, forCustomer(booking, user));
}

// ------------------------------------------------------------- checkout --
/*
 * Every checkout carries a stable id made by the page (ck_…). The server keeps
 * one record per id and handles requests for the same id one at a time, so
 * repeated taps, two tabs, network retries and concurrent submissions all get
 * the SAME booking reference. A new booking needs a new checkout id, which the
 * page only makes after "Start new booking".
 */
const CHECKOUT_RE = /^ck_[A-Za-z0-9_-]{16,64}$/;
const ckLocks = new Map();
/** Run fn after any earlier work for the same key has finished. */
function withLock(key, fn) {
  const prev = ckLocks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  ckLocks.set(key, tail);
  tail.then(() => { if (ckLocks.get(key) === tail) ckLocks.delete(key); });
  return run;
}

/** Payment state shown to the customer (follows the existing pay-KARGADA rules). */
function paymentStatus(b) {
  if (!b) return null;
  if (b.paidAt) return 'paid';
  if (b.status === 'CANCELLED') return 'cancelled';
  if (b.paymentMethod === 'billed') return 'pay_after_trip';
  if (b.paidNoticeAt || (b.paymentNotice && b.paymentNotice.at)) return 'checking';
  return b.paymentMethod === 'cash' ? 'awaiting_cash' : 'awaiting_transfer';
}
const withPay = (b, user) => ({ ...forCustomer(b, user), paymentStatus: paymentStatus(b) });

function checkoutView(ck, user) {
  const b = ck.bookingId ? store.getBooking(ck.bookingId) : null;
  return { id: ck.id, kind: ck.kind || 'regular', state: b ? 'booked' : ck.state, dismissed: !!ck.dismissedAt, booking: b ? withPay(b, user) : null };
}

/** Create a booking once per checkout id; repeats return the first booking (duplicate: true). */
async function createOnce(req, res, body, user, kind, create) {
  const id = String(body.checkoutId || '');
  // No checkout id (pages from before this update): unchanged behaviour.
  if (!id) {
    if (!isTeam(user) && rateLimited(req, res, 'booking')) return;
    return create(res);
  }
  if (!CHECKOUT_RE.test(id)) return sendJson(res, 400, { error: 'Invalid checkout. Please refresh the page and try again.' });
  return withLock('ck:' + id, async () => {
    const ck = store.getCheckout(id);
    if (ck && ck.userId !== user.id) return sendJson(res, 404, { error: 'Checkout not found.' });
    const done = ck && ck.bookingId && store.getBooking(ck.bookingId);
    if (done) return sendJson(res, 200, { ...withPay(done, user), duplicate: true, checkoutId: id });
    // Retries of the same checkout don't count against the booking rate limit.
    if (!(ck && ck.counted) && !isTeam(user) && rateLimited(req, res, 'booking')) return;
    store.saveCheckout({ id, userId: user.id, kind, state: 'creating', counted: true });
    const cap = captureRes();
    await create(cap);
    if (cap.status === 201 && cap.body && cap.body.id) {
      store.updateBooking(cap.body.id, { checkoutId: id });
      store.saveCheckout({ id, state: 'booked', bookingId: cap.body.id });
      return sendJson(res, 201, { ...withPay(store.getBooking(cap.body.id), user), checkoutId: id });
    }
    store.saveCheckout({ id, state: 'open' });
    return sendJson(res, cap.status || 500, cap.body || { error: 'Could not place the order.' });
  });
}

/** A stand-in response that records what a handler would send. */
function captureRes() {
  const cap = { status: 0, body: null };
  cap.setHeader = () => {};
  cap.writeHead = (st) => { cap.status = st; };
  cap.end = (raw) => { try { cap.body = JSON.parse(String(raw || 'null')); } catch { cap.body = null; } };
  return cap;
}

/** The confirmed booking to show when the app opens (until the customer taps Start new booking). */
function apiCheckoutCurrent(res, user) {
  const week = 7 * 24 * 3600e3;
  const ck = store.listCheckouts(user.id).find((c) => c.bookingId && !c.dismissedAt && Date.now() - new Date(c.updatedAt).getTime() < week);
  return sendJson(res, 200, { checkout: ck && store.getBooking(ck.bookingId) ? checkoutView(ck, user) : null });
}
function apiCheckoutGet(res, id, user) {
  const ck = CHECKOUT_RE.test(id) && store.getCheckout(id);
  if (!ck || ck.userId !== user.id) return sendJson(res, 404, { error: 'Checkout not found.' });
  return sendJson(res, 200, checkoutView(ck, user));
}
function apiCheckoutDismiss(res, id, user) {
  const ck = CHECKOUT_RE.test(id) && store.getCheckout(id);
  if (!ck || ck.userId !== user.id) return sendJson(res, 404, { error: 'Checkout not found.' });
  // "Start new booking" puts every confirmation shown so far behind the customer.
  const at = new Date().toISOString();
  for (const c of store.listCheckouts(user.id)) if (!c.dismissedAt && (c.bookingId || c.id === id)) store.saveCheckout({ id: c.id, dismissedAt: at });
  return sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------- interisland --
// ------------------------------------------------------------------ promo --

/** A coupon code sent with a booking: null (none), { error } or { code, spec }. */
async function couponFromBody(body, user, ctx) {
  const code = String((body && body.coupon) || '').trim();
  if (!code) return null;
  const r = promo.check(user, code, ctx);
  return r.ok ? { code: r.coupon.code, spec: r.spec } : { error: r.error };
}

/** Use a coupon on an active order from the Orders page (once, before completion). */
function apiApplyCoupon(res, id, body, user) {
  const booking = store.getBooking(id);
  if (!booking || (booking.userId !== user.id)) return sendJson(res, 404, { error: 'Order not found' });
  if (!['SEARCHING', 'CONFIRMED'].includes(booking.status)) {
    return sendJson(res, 409, { error: 'Coupons can only be used on orders that are not yet completed or cancelled.' });
  }
  if (booking.quote.discount) return sendJson(res, 409, { error: 'This order already has a coupon.' });
  const kindB = booking.interisland ? 'interisland' : 'regular';
  const r = promo.check(user, body.code, { kind: kindB, total: stripWaiting(booking.quote, booking).total, bookingId: id,
    max: kindB === 'interisland' ? promo.guardMax(booking.quote.total, booking.interisland.cost) : voucherMaxFor('regular', booking.quote) });
  if (!r.ok) return sendJson(res, 400, { error: r.error });
  const quote = keepWaiting(promo.applyDiscount(stripWaiting(booking.quote, booking), r.spec, booking.vatType), booking);
  store.updateBooking(id, { quote });
  promo.redeem(r.coupon.code, id);
  console.log('[promo] coupon', r.coupon.code, 'used on', id);
  sendJson(res, 200, forCustomer(store.getBooking(id), user));
}

/** Prices for every truck between any two places (anywhere-in-PH search). */
function apiInterislandSearch(res, body) {
  const pickup = cleanPlace(body.pickup), dropoff = cleanPlace(body.dropoff);
  if (!pickup || !dropoff) return sendJson(res, 400, { error: 'Choose the pick-up and drop-off from the suggestions (Philippines only).' });
  const r = interisland.searchQuote(pickup, dropoff);
  if (!r.ok) return sendJson(res, 200, { ok: false, reason: r.reason, message: r.message });
  // Customers see prices only — never the carrier cost or markup.
  sendJson(res, 200, { ...r, legs: r.legs.map((l) => ({ from: l.from, to: l.to, fromIsland: l.fromIsland, toIsland: l.toIsland })),
    prices: r.prices.map((x) => ({ vehicle: x.vehicle, price: x.price })) });
}

/** The server's own interisland quote (price + carrier cost) for a booking body. { q } or { error }. */
function interislandQuoteFor(body) {
  if (body.mode === 'search') {
    // Anywhere-in-PH booking: price is recomputed here, never taken from the page.
    const pickup = cleanPlace(body.pickup), dropoff = cleanPlace(body.dropoff);
    if (!pickup || !dropoff) return { error: 'Choose the pick-up and drop-off from the suggestions (Philippines only).' };
    const r = interisland.searchQuote(pickup, dropoff);
    if (!r.ok) return { error: r.message };
    const hit = r.prices.find((x) => x.vehicle.id === body.vehicleId);
    if (!hit) return { error: 'That truck is not available for interisland trips.' };
    return { q: { from: r.from, to: r.to, vehicle: hit.vehicle, cost: hit.cost, price: hit.price, markupPct: hit.markupPct,
      estimate: r.source === 'estimate', transit: r.transit, straightKm: r.straightKm,
      legs: r.legs.map((l, i) => ({ ...l, price: hit.roro[i] })), road: hit.road, roadKm: r.roadKm } };
  }
  const q = interisland.quote(body.from, body.to, body.vehicleId);
  return q ? { q } : { error: 'That interisland route or vehicle is not available.' };
}

/** Largest voucher discount allowed on an order (profit guard). */
function voucherMaxFor(kind, quote, iiCost) {
  if (kind === 'interisland') return promo.guardMax(quote.total, iiCost);
  const p = pricingOf({ quote });
  return promo.guardMax(p.transport, p.cost);
}

/** Pick a voucher for an order: want = 'auto' | code | ''. → { coupon (with .off), spec } | { error } | {} */
function voucherFor(user, want, kind, total, max) {
  want = String(want == null ? '' : want).trim();
  if (!want || !(total > 0)) return {};
  if (want.toLowerCase() === 'auto') {
    const b = promo.best(user, kind, total, max);
    return b ? { coupon: { ...b.coupon, off: b.off }, spec: b.spec } : {};
  }
  const r = promo.check(user, want, { kind, total, max });
  if (!r.ok) return { error: r.error };
  const off = r2(total - promo.applyDiscount({ lines: [{ code: 'X', amount: total }], total, breakdown: {} }, r.spec, 'vatable').total);
  return { coupon: { ...r.coupon, off }, spec: r.spec };
}

async function apiCreateInterisland(req, res, body, user) {
  if (payMethod(body.paymentMethod) === 'billed' && !canPayLater(user)) return sendJson(res, 403, { error: PAY_LATER_DENIED, payLater: false });
  const pickup = cleanPlace(body.pickup);
  const dropoff = cleanPlace(body.dropoff);
  const iq = interislandQuoteFor(body);
  if (iq.error) return sendJson(res, 400, { error: iq.error });
  const q = iq.q;
  if (!body.consent || body.consent.privacy !== true || body.consent.carriage !== true) {
    return sendJson(res, 400, { error: 'Please agree to the Privacy Notice and the Terms of Carriage to continue.' });
  }
  if (!pickup) return sendJson(res, 400, { error: 'Please choose the pick-up address in ' + q.from + '.' });
  if (!dropoff) return sendJson(res, 400, { error: 'Please choose the delivery address in ' + q.to + '.' });
  if (!body.contact || !body.contact.name || !/^9\d{9}$/.test(store.normPhone(body.contact.phone))) {
    return sendJson(res, 400, { error: 'Your name and a valid mobile number are required.' });
  }
  const when = new Date(body.pickupAt);
  if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() + 47 * 3600 * 1000) {
    return sendJson(res, 400, { error: 'Interisland pick-ups need to be booked at least 48 hours ahead.' });
  }
  const vehicle = fleet.FLEET.find((v) => v.id === q.vehicle.id) || {};
  const r = Math.PI / 180;
  const straightKm = Math.sqrt(((dropoff.lng - pickup.lng) * Math.cos(((pickup.lat + dropoff.lat) / 2) * r)) ** 2 +
    (dropoff.lat - pickup.lat) ** 2) * r * 6371;
  const total = q.price;
  const vatableSales = Math.round((total / 1.12) * 100) / 100;
  const quote = {
    vehicle: { id: q.vehicle.id, name: q.vehicle.name, capacityKg: vehicle.capacityKg, dimensions: vehicle.dimensions },
    distanceKm: Math.round(straightKm * 1.25 * 100) / 100,
    chargeableKm: 0,
    durationMin: null,
    rateSource: 'interisland',
    stops: 1,
    night: false,
    driverPreference: { id: 'all', name: 'Any available driver', fee: 0 },
    services: [],
    lines: [{ code: 'FARE', label: `Interisland trucking — ${q.from} → ${q.to}, ${q.vehicle.name} (RoRo ferry fees, tolls, port & terminal fees included)`,
      qty: 1, unit: total, amount: total }],
    breakdown: { baseFare: total, distanceExtra: 0, distanceFare: total, stopFee: 0, nightFee: 0, servicesTotal: 0,
      preferenceFee: 0, kargadaServiceFee: 0, subtotal: total, platformFee: 0, total, vatableSales,
      vat: Math.round((total - vatableSales) * 100) / 100 },
    currency: 'PHP',
    total,
    interisland: { from: q.from, to: q.to, transit: q.transit || '1–5 days',
      ...(q.legs ? { ferries: q.legs.map((l) => `${l.from} → ${l.to}`) } : {}) }
  };
  const coupon = await couponFromBody(body, user, { kind: 'interisland', total: quote.total, max: promo.guardMax(quote.total, q.cost) });
  if (coupon && coupon.error) return sendJson(res, 400, { error: coupon.error });
  const finalQuote = coupon ? promo.applyDiscount(quote, coupon.spec, 'vatable') : quote;
  const booking = store.createBooking({
    userId: user.id,
    pickup,
    destinations: [dropoff],
    pickupAt: when.toISOString(),
    schedulingMode: 'schedule',
    contact: {
      name: String(body.contact.name).slice(0, 120),
      phone: store.normPhone(body.contact.phone),
      company: String(body.contact.company || '').slice(0, 160),
      email: String(body.contact.email || '').slice(0, 160),
      address: '', tin: ''
    },
    quotationId: null,
    recipient: null,
    assignedDriver: null,
    paymentMethod: payMethod(body.paymentMethod),
    notes: String(body.notes || '').slice(0, 500),
    quote: finalQuote,
    interisland: { from: q.from, to: q.to, cost: q.cost, markupPct: q.markupPct, estimate: Boolean(q.estimate),
      ...(q.legs ? { legs: q.legs, road: q.road, roadKm: q.roadKm } : {}) }
  });
  takeConsent(req, body, user, 'interisland', ['privacy', 'carriage'], booking.id);
  if (coupon) promo.redeem(coupon.code, booking.id);
  notify.newOrder(booking);
  notifications.emit('order_created', booking);
  sendJson(res, 201, forCustomer(booking, user));
}

// ------------------------------------------------------------ static files --

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest', '.ttf', '.txt']);

/** Version-stamp a page: its /js and /css files get ?v=<build>, and the page records
 *  its build so an open tab can notice an update (js/update.js). */
/** Google Maps mode: a browser key (restricted to kargadaph.com) and an optional Map ID. */
function googleMeta() {
  const key = String(process.env.GOOGLE_MAPS_BROWSER_KEY || '').trim();
  if (!key || process.env.GOOGLE_MAPS_OFF === '1') return '';
  const esc = (v) => v.replace(/[^A-Za-z0-9_\-]/g, '');
  const id = String(process.env.GOOGLE_MAP_ID || '').trim();
  return `\n<meta name="kg-gmaps" content="${esc(key)}">` + (id ? `\n<meta name="kg-gmapid" content="${esc(id)}">` : '');
}

function stampHtml(buf) {
  return Buffer.from(buf.toString('utf8')
    .replace(/(src|href)="(\/(?:js|css)\/[^"?]+)"/g, `$1="$2?v=${BUILD_ID}"`)
    .replace('<head>', `<head>\n<meta name="kg-build" content="${BUILD_ID}">\n<meta name="kg-map" content="${mapStyle().replace(/"/g, '&quot;')}">` + googleMeta()), 'utf8');
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = decodeURIComponent(rel);
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendText(res, 403, 'Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      // Single-page fallback.
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) return sendText(res, 404, 'Not found');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(stampHtml(html));
      });
    }

    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.html') data = stampHtml(data);

    // Content-derived ETag with revalidation: the browser keeps the file but
    // always checks, so a deploy is visible immediately and an unchanged
    // asset still costs only a 304. A long max-age here previously left
    // clients pinned to stale JS after a deploy.
    const etag = '"' + crypto.createHash('sha1').update(data).digest('base64').slice(0, 20) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': res.getHeader('Cache-Control') || 'no-cache' });
      return res.end();
    }

    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': res.getHeader('Cache-Control') || 'no-cache',
      ETag: etag
    };

    // The vendored libraries are large; gzip keeps them cheap to fetch.
    const accepts = String(req.headers['accept-encoding'] || '');
    if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(accepts) && data.length > 1024) {
      return zlib.gzip(data, (gzErr, gzipped) => {
        if (gzErr) {
          res.writeHead(200, headers);
          return res.end(data);
        }
        headers['Content-Encoding'] = 'gzip';
        headers['Vary'] = 'Accept-Encoding';
        res.writeHead(200, headers);
        res.end(gzipped);
      });
    }

    res.writeHead(200, headers);
    res.end(data);
  });
}

// ---------------------------------------------------------------- security --

/** Strict CSP: no inline or third-party scripts, so injected markup cannot run.
    The map needs blob: workers and its tile host; images may come from https
    (e.g. the BIR certificate image URL). */
// Google Maps mode needs Google's hosts (their published allowlist); otherwise stay strict.
const GMAPS = Boolean(String(process.env.GOOGLE_MAPS_BROWSER_KEY || '').trim()) && process.env.GOOGLE_MAPS_OFF !== '1';
const G_HOSTS = 'https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.ggpht.com https://*.googleusercontent.com';
const CSP = [
  "default-src 'self'",
  "script-src 'self'" + (GMAPS ? " 'unsafe-eval' blob: " + G_HOSTS : ''),
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'" + (GMAPS ? ' https://fonts.googleapis.com' : ''),
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:" + (GMAPS ? ' https://fonts.gstatic.com' : ''),
  "connect-src 'self' https://tiles.openfreemap.org https://api.maptiler.com" + (GMAPS ? ' data: blob: ' + G_HOSTS : '') + (process.env.MAP_CONNECT_SRC ? ' ' + process.env.MAP_CONNECT_SRC : ''),
  ...(GMAPS ? ['frame-src https://*.google.com'] : []),
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'"
].join('; ');

function setSecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (auth.isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

/** Small in-memory fixed-window limiter (per IP + bucket). Enough for one
    Railway instance; move to a shared store if you scale out. */
const hits = new Map();
const LIMITS = {
  auth: { max: 10, windowMs: 10 * 60 * 1000 },      // login / signup attempts
  booking: { max: 20, windowMs: 60 * 60 * 1000 },   // orders placed
  message: { max: 60, windowMs: 10 * 60 * 1000 },   // chat messages
  geo: { max: 120, windowMs: 60 * 1000 },           // address search (proxies Nominatim)
  smsTest: { max: 5, windowMs: 60 * 60 * 1000 },    // admin "send test SMS" (costs credits)
  track: { max: 240, windowMs: 60 * 1000 }          // public tracking + driver GPS pings
};
function rateLimited(req, res, bucket) {
  const { max, windowMs } = LIMITS[bucket];
  const key = bucket + '|' + clientIp(req);
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now - h.start > windowMs) { h = { start: now, n: 0 }; hits.set(key, h); }
  h.n += 1;
  if (h.n <= max) return false;
  res.setHeader('Retry-After', String(Math.ceil((h.start + windowMs - now) / 1000)));
  sendJson(res, 429, { error: 'Too many requests. Please wait a few minutes and try again.' });
  return true;
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.start > 3600 * 1000) hits.delete(k); }, 10 * 60 * 1000).unref();

// ------------------------------------------------------------- validation --

const PH_BOUNDS = { minLat: 4.2, maxLat: 21.5, minLng: 116.0, maxLng: 127.0 };
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, n);

/** A map point inside the Philippines, or null. Drops any extra fields. */
function cleanPlace(p) {
  if (!p || typeof p !== 'object') return null;
  const lat = Number(p.lat), lng = Number(p.lng);
  const label = str(p.label, 300);
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < PH_BOUNDS.minLat || lat > PH_BOUNDS.maxLat || lng < PH_BOUNDS.minLng || lng > PH_BOUNDS.maxLng) return null;
  const out = { label, lat, lng };
  for (const k of ['details', 'contactName', 'contactPhone', 'notes']) if (p[k]) out[k] = str(p[k], 200);
  return out;
}

function haversineKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// ------------------------------------------------------------------ router --

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  setSecurityHeaders(req, res);

  try {
    if (pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, service: 'kargada', time: new Date().toISOString() });
    }

    const user = auth.currentUser(req);

    // ---------------------------------------------------------- accounts
    if (pathname.startsWith('/api/auth/')) {
      if (req.method === 'GET' && pathname === '/api/auth/providers') {
        return sendJson(res, 200, { google: google.configured() });
      }
      if (req.method === 'GET' && pathname === '/api/auth/me') {
        return sendJson(res, user ? 200 : 401, { user: auth.publicUser(user) });
      }
      if (req.method === 'POST') {
        if (!/application\/json/.test(String(req.headers['content-type'] || ''))) {
          return sendJson(res, 415, { error: 'JSON required' });
        }
        const body = await readBody(req);
        if ((pathname === '/api/auth/signup' || pathname === '/api/auth/login') && rateLimited(req, res, 'auth')) return;
        if (pathname === '/api/auth/signup') return apiSignup(req, res, body);
        if (pathname === '/api/auth/login') return apiLogin(req, res, body);
        if (pathname === '/api/auth/logout') { auth.logOut(req, res); return sendJson(res, 200, { ok: true }); }
      }
      return sendJson(res, 404, { error: 'Unknown endpoint' });
    }

    if (req.method === 'GET' && pathname === '/api/news') return sendJson(res, 200, { posts: news.list() });

    // Transportify (Deliveree) webhook: status updates for dispatched orders.
    if (pathname === '/api/webhooks/transportify') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const key = process.env.TRANSPORTIFY_WEBHOOK_KEY || '';
      const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const okKey = key && got.length === key.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key));
      if (!okKey) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req).catch(() => ({}));
      const id = carrier.webhookId(body);
      const b = id && carrier.byCarrierId(id);
      sendJson(res, 200, { ok: true, matched: Boolean(b) });
      if (b) carrier.sync(b.id).catch((e) => console.warn('[transportify webhook] sync failed:', e.message));
      return;
    }

    // Cargo tracking — public by secret link (customer/recipient) and driver link.
    const trackApi = pathname.match(/^\/api\/track\/([A-Za-z0-9_-]{20,40})$/);
    const driverApi = pathname.match(/^\/api\/driver\/([A-Za-z0-9_-]{20,40})(?:\/(location|event))?$/);
    if (trackApi || driverApi) {
      if (rateLimited(req, res, 'track')) return;
      res.setHeader('Cache-Control', 'no-store');
      if (trackApi && req.method === 'GET') {
        if (trackApi[1] === demo.DEMO_TOKEN) return sendJson(res, 200, { ...tracking.publicView(demo.booking('in_transit')), demo: true });
        const b = tracking.findBy('trackToken', trackApi[1]);
        return b ? sendJson(res, 200, tracking.publicView(b)) : sendJson(res, 404, { error: 'Tracking link not found.' });
      }
      if (driverApi) {
        const b = tracking.findBy('driverToken', driverApi[1]);
        if (!b) return sendJson(res, 404, { error: 'This driver link is no longer valid. Ask KARGADA for a new one.' });
        if (req.method === 'GET' && !driverApi[2]) return sendJson(res, 200, tracking.driverView(b));
        if (req.method === 'POST' && driverApi[2]) {
          if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
          if (b.status !== 'CONFIRMED') return sendJson(res, 409, { error: b.status === 'COMPLETED' ? 'This trip is completed — thank you!' : 'This trip is not active.' });
          const body = await readBody(req).catch(() => ({}));
          try {
            if (driverApi[2] === 'location') return sendJson(res, 200, { ok: true, position: tracking.recordPosition(b, body) });
            const type = String(body.type || '');
            if (!tracking.DRIVER_TYPES.has(type)) return sendJson(res, 400, { error: 'Unknown update.' });
            const e = tracking.addEvent(b, type, { text: body.text, by: 'driver' });
            if (!e) return sendJson(res, 200, { ok: true, event: null, skipped: 'This step is already done — the trip has moved past it.' });
            notify.tracking && notify.tracking(store.getBooking(b.id), e);
            notifyTrack(store.getBooking(b.id), type);
            return sendJson(res, 200, { ok: true, event: e });
          } catch (err) { return sendJson(res, 400, { error: err.message }); }
        }
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }
    if (req.method === 'GET' && pathname === '/api/legal') return sendJson(res, 200, legal.publicInfo());
    if (req.method === 'GET' && pathname === '/api/drive/config') {
      res.setHeader('Cache-Control', 'no-store');
      if (!driveAuthorized(user, user && store.getApplicationByUser(user.id))) return sendJson(res, 404, { error: 'Not found' });
      return sendJson(res, 200, { open: true, publicRegistration: operations.isOn('driverRegistration'), loggedIn: true, ...recruit.config() });
    }
    // Private driver invitations — every step is checked on the server.
    if (pathname.startsWith('/api/drive/invite/')) return await handleInvite(req, res, pathname, user);
    if (pathname.startsWith('/api/drive/')) {
      if (!user) { res.setHeader('Cache-Control', 'no-store'); return sendJson(res, 404, { error: 'Not found' }); }
      return await handleDrive(req, res, pathname, user);
    }

    if (pathname === '/api/version') { res.setHeader('Cache-Control', 'no-store'); return sendJson(res, 200, { build: BUILD_ID }); }
    if (pathname.startsWith('/api/')) {
      if (!user) return sendJson(res, 401, { error: 'Please log in.' });
      const isAdmin = isTeam(user);           // dashboard access (admin or staff)
      const isOwner = user.role === 'admin';  // full admin

      if (pathname.startsWith('/api/admin/notify/')) {
        if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
        return await handleNotify(req, res, url, pathname, user);
      }
      // Customer in-app notifications and preferences.
      if (req.method === 'GET' && pathname === '/api/notifications') return sendJson(res, 200, notifications.forCustomer(user.id));
      if (req.method === 'GET' && pathname === '/api/me/notification-prefs') return sendJson(res, 200, { email: (user.notifPrefs || {}).email !== false, sms: (user.notifPrefs || {}).sms !== false });
      if (req.method === 'POST' && (pathname === '/api/notifications/read' || pathname === '/api/me/notification-prefs' || pathname === '/api/admin/notifications/read')) {
        if (!/application\/json/.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { error: 'JSON required' });
        const body = await readBody(req);
        if (pathname === '/api/notifications/read') {
          const n = notifications.markCustomerRead(user.id, body.all === true ? 'all' : (Array.isArray(body.ids) ? body.ids.map(String).slice(0, 200) : []));
          return sendJson(res, 200, { marked: n, ...notifications.forCustomer(user.id) });
        }
        if (pathname === '/api/me/notification-prefs') {
          const prefs = { email: body.email !== false, sms: body.sms !== false };
          store.updateUser(user.id, { notifPrefs: prefs });
          return sendJson(res, 200, prefs);
        }
        if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
        if (body.all === true) store.updateUser(user.id, { notifSeenAt: new Date().toISOString(), notifRead: [] });
        else if (Array.isArray(body.ids)) store.updateUser(user.id, { notifRead: [...new Set([...(user.notifRead || []), ...body.ids.map(String).slice(0, 200)])].slice(-1000) });
        return sendJson(res, 200, adminNotifications(store.getUser(user.id)));
      }
      if (pathname.startsWith('/api/admin/drive/')) {
        if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
        return await handleDriveAdmin(req, res, pathname, user);
      }
      if (pathname === '/api/admin/operations' || pathname.startsWith('/api/admin/operations/')) {
        if (!isOwner) return sendJson(res, 403, { error: 'Only the Admin (owner) can view and change operational settings.' });
        return await handleOperations(req, res, pathname, user);
      }
      if (pathname === '/api/admin/dispatch' || pathname.startsWith('/api/admin/dispatch/')) {
        if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
        return await handleDispatch(req, res, url, pathname, user);
      }
      if (req.method === 'GET' && pathname === '/api/config') return apiConfig(res);
      if (req.method === 'GET' && pathname === '/api/promo') return sendJson(res, 200, promo.status(user));
      if (req.method === 'GET' && pathname === '/api/vouchers') return sendJson(res, 200, promo.vouchers(user));
      if (req.method === 'GET' && pathname === '/api/interisland') return sendJson(res, 200, interisland.priceList());
      if (req.method === 'GET' && pathname === '/api/reverse') {
        if (rateLimited(req, res, 'geo')) return;
        return await apiReverse(res, Number(url.searchParams.get('lat')), Number(url.searchParams.get('lng')));
      }
      if (req.method === 'GET' && pathname === '/api/geocode') {
        if (rateLimited(req, res, 'geo')) return;
        const nl = Number(url.searchParams.get('lat')), ng = Number(url.searchParams.get('lng'));
        const near = Number.isFinite(nl) && Number.isFinite(ng) && nl && ng ? { lat: nl, lng: ng } : null;
        return await apiGeocode(res, url.searchParams.get('q'), near);
      }
      if (req.method === 'GET' && pathname === '/api/bookings') {
        return sendJson(res, 200, { bookings: store.listBookings(100, (b) => b.userId === user.id).map((b) => forCustomer(b, user)) });
      }

      const bookingMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)$/);
      if (req.method === 'GET' && bookingMatch) {
        const booking = store.getBooking(bookingMatch[1]);
        if (!canSee(user, booking)) return sendJson(res, 404, { error: 'Order not found' });
        return sendJson(res, 200, forCustomer(booking, user));
      }

      const msgMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/messages$/);
      if (req.method === 'GET' && msgMatch) return apiGetMessages(res, msgMatch[1], user);
      if (req.method === 'GET' && pathname === '/api/payment-info') return sendJson(res, 200, payInfo());
      if (req.method === 'GET' && pathname === '/api/checkouts/current') return apiCheckoutCurrent(res, user);
      const ckGet = pathname.match(/^\/api\/checkouts\/([A-Za-z0-9_-]+)$/);
      if (req.method === 'GET' && ckGet) return apiCheckoutGet(res, ckGet[1], user);
      const trackLink = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/track$/);
      if (req.method === 'GET' && trackLink) {
        const b = store.getBooking(trackLink[1]);
        if (!canSee(user, b)) return sendJson(res, 404, { error: 'Order not found' });
        return sendJson(res, 200, { url: '/track/' + tracking.ensureTrackToken(b), ...tracking.publicView(store.getBooking(b.id)) });
      }

      if (pathname.startsWith('/api/admin/')) {
        if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
        if (req.method === 'GET' && pathname === '/api/admin/customers') {
          const all = store.listBookings(5000);
          const customers = store.listUsers().map((u) => {
            const mine = all.filter((b) => b.userId === u.id);
            const last = mine[0];
            return {
              ...auth.publicUser(u),
              mainAdmin: auth.isAdminEmail(u),
              createdAt: u.createdAt,
              orders: mine.length,
              active: mine.filter((b) => b.status === 'PENDING' || b.status === 'CONFIRMED').length,
              spent: mine.filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED')
                .reduce((t, b) => t + b.quote.total, 0),
              lastOrderAt: last ? last.createdAt : null
            };
          }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          return sendJson(res, 200, { customers });
        }
        if (req.method === 'GET' && pathname === '/api/admin/transportify') {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiTransportifyStatus(req, res);
        }
        if (req.method === 'GET' && pathname === '/api/admin/finance') {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can see Finance.' });
          return apiAdminFinance(res);
        }
        if (req.method === 'GET' && pathname === '/api/admin/rates') {
          const saved = store.getRateSettings() || {};
          return sendJson(res, 200, { ...rateCard.settingsView(), updatedAt: saved.updatedAt || null, updatedBy: saved.updatedBy || null,
            names: Object.fromEntries(fleet.FLEET.map((v) => [v.id, v.name])) });
        }
        if (req.method === 'GET' && pathname === '/api/admin/alerts') {
          const st = await notify.status();
          st.sms.balance = st.sms.hasToken ? await notify.smsBalance() : null;
          return sendJson(res, 200, st);
        }
        if (req.method === 'GET' && pathname === '/api/admin/partners') {
          return sendJson(res, 200, { partners: store.listPartners(),
            vehicleTypes: fleet.FLEET.map((v) => ({ id: v.id, name: v.name })) });
        }
        if (req.method === 'GET' && pathname === '/api/admin/drivers') {
          return sendJson(res, 200, { drivers: store.listDrivers().map(driverView) });
        }
        if (req.method === 'GET' && pathname === '/api/admin/notifications') {
          return sendJson(res, 200, adminNotifications(user));
        }
        if (req.method === 'GET' && pathname === '/api/admin/bookings') {
          return sendJson(res, 200, {
            bookings: store.listBookings(2000).map(withCustomer),
            customers: store.listUsers().filter((u) => !isTeam(u)).length
          });
        }
      }

      if (req.method === 'POST') {
        // Cross-site forms can't send JSON without a preflight; this blocks CSRF.
        if (!/application\/json/.test(String(req.headers['content-type'] || ''))) {
          return sendJson(res, 415, { error: 'JSON required' });
        }
        const body = await readBody(req);
        if (pathname === '/api/route') return await apiRoute(res, body);
        if (pathname === '/api/quote') {
          const q = await quoteFor(body);
          if (q && !q.error && body.coupon !== undefined) {
            const v = voucherFor(user, body.coupon, 'regular', q.total, voucherMaxFor('regular', q));
            return sendJson(res, 200, { ...hideCost(q), voucher: { coupon: v.coupon || null, error: v.error || null } });
          }
          return sendJson(res, 200, isTeam(user) ? q : hideCost(q));
        }
        if (pathname === '/api/rates') return await apiRates(res, body);
        if (pathname === '/api/quotations') return await apiCreateQuotation(res, body, user);
        const cancelMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/cancel$/);
        if (cancelMatch) return apiCancelBooking(res, cancelMatch[1], body, user);
        const tipMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/tip$/);
        if (tipMatch) return apiAddTip(res, tipMatch[1], body, user);
        const payNotice = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/paid-notice$/);
        if (payNotice) {
          const b = store.getBooking(payNotice[1]);
          if (!canSee(user, b)) return sendJson(res, 404, { error: 'Order not found' });
          if (b.status === 'CANCELLED') return sendJson(res, 409, { error: 'This order is cancelled.' });
          if (b.paidAt) return sendJson(res, 200, forCustomer(b, user));
          const ref = String(body.ref || '').trim().slice(0, 80);
          if (!ref) return sendJson(res, 400, { error: 'Enter your bank or transfer reference number.' });
          store.updateBooking(b.id, { paymentNotice: { ref, at: new Date().toISOString(), by: user.email || user.phone || user.id } });
          notifications.emit('payment_submitted', store.getBooking(b.id), { variant: store.getBooking(b.id).paymentNotice.at, audience: 'admin', go: 'order' });
          notify.carrierAlert(store.getBooking(b.id), `Customer says PAID ₱${Number(b.quote.total).toLocaleString('en-PH', { minimumFractionDigits: 2 })} by ${PAY_LABEL[b.paymentMethod] || b.paymentMethod}, ref "${ref}". Check your bank, then Mark paid.`);
          return sendJson(res, 200, forCustomer(store.getBooking(b.id), user));
        }
        const postMsgMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/messages$/);
        if (postMsgMatch && rateLimited(req, res, 'message')) return;
        if (postMsgMatch) return apiPostMessage(res, postMsgMatch[1], body, user);
        if (pathname === '/api/recommend') return apiRecommend(res, body);
        if (pathname === '/api/promo/share') {
          try { return sendJson(res, 200, promo.createShare(user, String(body.channel || ''), clientIp(req), req.headers['user-agent'])); }
          catch (err) { return sendJson(res, 400, { error: err.message }); }
        }
        if (pathname === '/api/promo/check') {
          const ctx = { kind: ['regular', 'interisland'].includes(body.kind) ? body.kind : undefined,
            total: Number(body.total) > 0 ? Number(body.total) : undefined };
          if (ctx.kind === 'interisland' && body.route) {
            const iq = interislandQuoteFor(body.route);
            if (!iq.error) {
              const v = voucherFor(user, body.code, 'interisland', iq.q.price, promo.guardMax(iq.q.price, iq.q.cost));
              return v.coupon ? sendJson(res, 200, { ok: true, pct: v.coupon.pct, coupon: v.coupon }) : sendJson(res, 400, { error: v.error || 'That coupon code is not valid.' });
            }
          }
          const r = promo.check(user, body.code, ctx);
          return r.ok ? sendJson(res, 200, { ok: true, pct: r.pct, coupon: r.coupon }) : sendJson(res, 400, { error: r.error });
        }
        if (pathname === '/api/promo/best') {
          // Interisland: { route } → priced and guarded on the server.
          if (!body.route) return sendJson(res, 200, { coupon: null, off: 0 });
          const iq = interislandQuoteFor(body.route);
          if (iq.error) return sendJson(res, 200, { coupon: null, off: 0 });
          const v = voucherFor(user, 'auto', 'interisland', iq.q.price, promo.guardMax(iq.q.price, iq.q.cost));
          return sendJson(res, 200, { coupon: v.coupon || null, off: v.coupon ? v.coupon.off : 0 });
        }
        if (pathname === '/api/vouchers/claim') {
          try { return sendJson(res, 200, { ok: true, coupon: promo.claim(user, String(body.id || '')) }); }
          catch (err) { return sendJson(res, 400, { error: err.message }); }
        }
        const couponMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)\/coupon$/);
        if (couponMatch) return apiApplyCoupon(res, couponMatch[1], body, user);
        // One booking per checkout id (rate limits are applied inside).
        if (pathname === '/api/bookings') return await createOnce(req, res, body, user, 'regular', (r) => apiCreateBooking(req, r, body, user));
        if (pathname === '/api/interisland/bookings') return await createOnce(req, res, body, user, 'interisland', (r) => apiCreateInterisland(req, r, body, user));
        const ckDismiss = pathname.match(/^\/api\/checkouts\/([A-Za-z0-9_-]+)\/dismiss$/);
        if (ckDismiss) return apiCheckoutDismiss(res, ckDismiss[1], user);
        if (pathname === '/api/interisland/search') {
          if (rateLimited(req, res, 'geo')) return;
          return apiInterislandSearch(res, body);
        }
        const carrierAct = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/carrier\/(dispatch|sync|cancel|preview)$/);
        if (carrierAct) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          if ((carrierAct[2] === 'dispatch' || carrierAct[2] === 'cancel') && !isOwner) return sendJson(res, 403, { error: 'Only an Admin can send or cancel Transportify bookings.' });
          try {
            if (carrierAct[2] === 'preview') {
              const b = store.getBooking(carrierAct[1]);
              if (!b) return sendJson(res, 404, { error: 'Order not found' });
              return sendJson(res, 200, await transportify.createDelivery(b, { dryRun: true }));
            }
            if (carrierAct[2] === 'dispatch') {
              const b = store.getBooking(carrierAct[1]);
              if (b && !b.paidAt && b.paymentMethod !== 'billed' && body.force !== true) {
                return sendJson(res, 409, { error: 'Not paid yet. Mark it paid first, or send anyway.', unpaid: true });
              }
              await carrier.dispatch(carrierAct[1], user.email);
            }
            if (carrierAct[2] === 'sync') await carrier.sync(carrierAct[1]);
            if (carrierAct[2] === 'cancel' && !(await carrier.cancel(carrierAct[1]))) return sendJson(res, 409, { error: 'Could not cancel on Transportify — check the order notes.' });
            return sendJson(res, 200, withCustomer(store.getBooking(carrierAct[1])));
          } catch (err) { return sendJson(res, 400, { error: err.message }); }
        }
        const trackEv = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/(track-event|driver-link)$/);
        if (trackEv) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          const b = store.getBooking(trackEv[1]);
          if (!b) return sendJson(res, 404, { error: 'Order not found' });
          if (trackEv[2] === 'driver-link') {
            if (b.status === 'CANCELLED' || b.status === 'COMPLETED') return sendJson(res, 409, { error: 'This order is closed.' });
            return sendJson(res, 200, { url: '/d/' + tracking.ensureDriverToken(b, body.regenerate === true), trackUrl: '/track/' + tracking.ensureTrackToken(store.getBooking(b.id)) });
          }
          const type = String(body.type || '');
          if (!tracking.TEAM_TYPES.has(type)) return sendJson(res, 400, { error: 'Unknown tracking update.' });
          if (type === 'NOTE' && !String(body.text || '').trim()) return sendJson(res, 400, { error: 'Write the update.' });
          tracking.addEvent(b, type, { text: body.text, place: body.place, by: user.email });
          notifyTrack(store.getBooking(b.id), type);
          return sendJson(res, 200, withCustomer(store.getBooking(b.id)));
        }
        const statusMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/status$/);
        if (statusMatch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminSetStatus(res, statusMatch[1], body, user);
        }
        const findAdm = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/finding$/);
        if (findAdm) return apiAdminFinding(res, findAdm[1], body, user);
        const waitAdm = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/waiting$/);
        if (waitAdm) return apiAdminWaiting(res, waitAdm[1], body, user);
        const tipAdm = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/tip$/);
        if (tipAdm) return apiAdminTip(res, tipAdm[1], body, user);
        const vehMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/vehicle$/);
        if (vehMatch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminChangeVehicle(res, vehMatch[1], body, user);
        }
        const rebookMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/rebook$/);
        if (rebookMatch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminRebook(res, rebookMatch[1], body, user);
        }
        const paidMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/paid$/);
        const expDel = pathname.match(/^\/api\/admin\/expenses\/([A-Za-z0-9]+)\/delete$/);
        if (paidMatch || expDel || pathname === '/api/admin/expenses') {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can change Finance records.' });
          if (paidMatch) return apiAdminMarkPaid(res, paidMatch[1], body, user);
          if (expDel) return store.deleteExpense(expDel[1]) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'Expense not found.' });
          return apiAdminAddExpense(res, body, user);
        }
        if (pathname === '/api/admin/vouchers/personal') {
          if (!isOwner) return sendJson(res, 403, { error: 'Only the Admin (owner) can issue personal vouchers.' });
          const email = String(body.email || '').trim().toLowerCase();
          const target = store.listUsers ? store.listUsers().find((u) => String(u.email || '').toLowerCase() === email) : null;
          if (!target) return sendJson(res, 404, { error: 'No account with that email.' });
          const pct = Number(body.pct) || 0, fixed = Number(body.fixed) || 0, days = Number(body.days) || 30;
          if (!((pct > 0 && pct <= 50) || (fixed > 0 && fixed <= 5000))) return sendJson(res, 400, { error: 'Give 1–50 % or ₱1–5,000 off.' });
          if (!(days >= 1 && days <= 365)) return sendJson(res, 400, { error: 'Valid for 1–365 days.' });
          const v = promo.issuePersonal({ userId: target.id, pct, fixed, cap: Number(body.cap) || 0, days, scope: body.scope || 'all',
            title: String(body.title || 'Personal Voucher').slice(0, 40), noGuard: body.skipProfitGuard === true, note: String(body.note || '').slice(0, 200), by: user.email });
          console.log('[voucher] personal', v.code, (pct ? pct + '%' : '₱' + fixed), 'for', target.id, 'by', user.email, body.skipProfitGuard ? '(no profit guard)' : '');
          return sendJson(res, 200, { voucher: v, for: target.email });
        }
        const userRoleMatch = pathname.match(/^\/api\/admin\/users\/([A-Za-z0-9]+)\/(role|delete|paylater)$/);
        if (userRoleMatch) {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can change roles, pay-after-trip or delete accounts.' });
          return apiAdminUser(res, userRoleMatch[1], userRoleMatch[2], body, user);
        }
        if (pathname === '/api/admin/rates') {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can do this (Staff accounts can\'t).' });
          return apiAdminSaveRates(res, body, user);
        }
        if (pathname === '/api/admin/notifications/seen') {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          store.updateUser(user.id, { notifSeenAt: new Date().toISOString() });
          return sendJson(res, 200, adminNotifications(store.getUser(user.id)));
        }
        if (pathname.startsWith('/api/admin/alerts/')) {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can do this (Staff accounts can\'t).' });
          try {
            if (pathname === '/api/admin/alerts/test') {
              if (rateLimited(req, res, 'smsTest')) return;
              const results = await notify.test();
              if (!results.length) return sendJson(res, 400, { error: 'No alert channel is set up yet.' });
              const failed = results.filter((x) => !x.ok);
              return failed.length === results.length
                ? sendJson(res, 400, { error: failed.map((x) => x.channel + ': ' + x.error).join(' · '), results })
                : sendJson(res, 200, { results });
            }
            if (pathname === '/api/admin/alerts/telegram/link') return sendJson(res, 200, await notify.telegramLink());
            if (pathname === '/api/admin/alerts/telegram/confirm') return sendJson(res, 200, await notify.telegramConfirm());
            if (pathname === '/api/admin/alerts/telegram/disconnect') {
              notify.telegramDisconnect(String(body.id || ''));
              return sendJson(res, 200, { ok: true });
            }
          } catch (err) {
            return sendJson(res, 400, { error: err.message });
          }
          return sendJson(res, 404, { error: 'Not found' });
        }
        if (pathname === '/api/admin/partners') {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminSavePartner(res, body, user);
        }
        const ptDel = pathname.match(/^\/api\/admin\/partners\/([A-Za-z0-9]+)\/delete$/);
        if (ptDel) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return store.deletePartner(ptDel[1], user.email) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'Partner not found' });
        }
        if (pathname === '/api/admin/drivers') {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminSaveProfile(res, body, user);
        }
        const drvArch = pathname.match(/^\/api\/admin\/drivers\/([A-Za-z0-9]+)\/archive$/);
        if (drvArch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return store.archiveDriver(drvArch[1], user.email) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'Driver not found' });
        }
        const delMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/delete$/);
        if (delMatch) {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can do this (Staff accounts can\'t).' });
          const gone = store.deleteBooking(delMatch[1], user.email, body.reason);
          if (!gone) return sendJson(res, 404, { error: 'Order not found' });
          console.log('[delete]', gone.id, 'by', user.email);
          return sendJson(res, 200, { ok: true, id: gone.id });
        }
        const vatMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/vat$/);
        if (vatMatch) {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can do this (Staff accounts can\'t).' });
          return apiAdminSetVat(res, vatMatch[1], body, user);
        }
        const priceMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/price$/);
        if (priceMatch) {
          if (!isOwner) return sendJson(res, 403, { error: 'Only an Admin can do this (Staff accounts can\'t).' });
          return apiAdminSetPrice(res, priceMatch[1], body, user);
        }
        const driverMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/driver$/);
        if (driverMatch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiAdminSetDriver(res, driverMatch[1], body, user);
        }
        const editMsgMatch = pathname.match(/^\/api\/admin\/bookings\/([A-Za-z0-9-]+)\/messages\/([A-Za-z0-9-]+)$/);
        if (editMsgMatch) {
          if (!isAdmin) return sendJson(res, 403, { error: 'Admins only.' });
          return apiEditMessage(res, editMsgMatch[1], editMsgMatch[2], body, user);
        }
      }

      return sendJson(res, 404, { error: 'Unknown endpoint' });
    }

    // ------------------------------------------------------- google sign-in
    if (req.method === 'GET' && pathname === '/auth/google') return google.start(req, res, url);
    if (req.method === 'GET' && pathname === '/auth/google/callback') return await google.callback(req, res, url);

    // ------------------------------------------------------------- pages
    const nextParam = (p) => '/login?next=' + encodeURIComponent(p);

    // ------------------------------------------- search engines + public pages
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/robots.txt') { res.setHeader('Cache-Control', 'public, max-age=3600'); return sendText(res, 200, seo.robots(), 'text/plain; charset=utf-8'); }
      if (pathname === '/sitemap.xml') { res.setHeader('Cache-Control', 'public, max-age=3600'); return sendText(res, 200, seo.sitemap(), 'application/xml; charset=utf-8'); }
      if (pathname === '/favicon.ico') return serveStatic(req, res, '/brand/favicon.ico');
      if (pathname === '/drive') {
        if (!operations.isOn('driverRecruitment') && !isTeam(user)) return sendText(res, 404, 'Not found', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return sendText(res, 200, seo.renderDrive({ open: operations.isOn('driverRegistration'), founding: recruit.config().founding }), 'text/html; charset=utf-8');
      }
      if (pathname === '/drive/apply' || pathname === '/drive/invite') {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cache-Control', 'no-store, private');
        if (pathname === '/drive/invite') return serveStatic(req, res, '/invite.html');
        // Generic 404 unless this account is authorized — the page itself is never shown to others.
        if (!driveAuthorized(user, user && store.getApplicationByUser(user.id))) return sendText(res, 404, 'Not found', 'text/plain; charset=utf-8');
        return serveStatic(req, res, '/drive.html');
      }
      // Logged-out visitors (and Google) get the public homepage; logged-in customers get the app as before.
      if (seo.PATHS.includes(pathname) && (pathname !== '/' || !user)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Vary', 'Cookie');
        return sendText(res, 200, seo.render(pathname), 'text/html; charset=utf-8');
      }
    }

    const LEGAL_PAGES = { '/privacy': legal.privacy, '/terms': legal.terms,
      '/terms-of-carriage': legal.carriage, '/bir-registration': legal.birRegistration };
    if (req.method === 'GET' && LEGAL_PAGES[pathname]) return sendText(res, 200, LEGAL_PAGES[pathname](), 'text/html; charset=utf-8');

    // Promo share link: count real visits (not previews or the sharer), then open the app.
    const shareMatch = req.method === 'GET' && pathname.match(/^\/s\/([A-Za-z0-9_-]{6,16})$/);
    if (shareMatch) {
      promo.recordVisit(shareMatch[1], { ip: clientIp(req), ua: req.headers['user-agent'], visitorUserId: user && user.id });
      res.setHeader('Cache-Control', 'no-store');
      return sendText(res, 200, promo.landingHtml(), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && /^\/track\/[A-Za-z0-9_-]{20,40}$/.test(pathname)) return serveStatic(req, res, '/track.html');
    if (req.method === 'GET' && /^\/d\/[A-Za-z0-9_-]{20,40}$/.test(pathname)) return serveStatic(req, res, '/driver.html');

    if (pathname === '/login' || pathname === '/signup') {
      if (user) return redirect(res, isTeam(user) ? '/admin' : '/');
      return serveStatic(req, res, '/login.html');
    }
    if (pathname === '/login.html' || pathname === '/admin.html') return redirect(res, pathname.replace('.html', ''));

    if (pathname === '/admin') {
      if (!user) return redirect(res, nextParam('/admin'));
      if (!isTeam(user)) return redirect(res, '/');
      return serveStatic(req, res, '/admin.html');
    }

    if (pathname === '/' || pathname === '/index.html') {
      if (!user) return redirect(res, '/login');
    }

    // "Finding a driver" page, shown right after an order is placed.
    const findingMatch = pathname.match(/^\/finding\/([A-Za-z0-9-]+)$/);
    if (findingMatch) {
      if (!user) return redirect(res, nextParam(pathname));
      const booking = store.getBooking(findingMatch[1]);
      if (!canSee(user, booking)) return redirect(res, '/');
      return serveStatic(req, res, '/finding.html');
    }

    // Printable invoice page.
    const invoiceMatch = pathname.match(/^\/invoice\/([A-Za-z0-9-]+)$/);
    if (invoiceMatch) {
      if (!user) return redirect(res, nextParam(pathname));
      const booking = store.getBooking(invoiceMatch[1]);
      if (!canSee(user, booking)) return sendText(res, 404, 'Invoice not found');
      return sendText(res, 200, renderInvoice(forCustomer(booking, user)), MIME['.html']);
    }

    const quotationMatch = pathname.match(/^\/quotation\/([A-Za-z0-9-]+)$/);
    if (quotationMatch) {
      if (!user) return redirect(res, nextParam(pathname));
      const quotation = store.getQuotation(quotationMatch[1]);
      if (!canSee(user, quotation)) return sendText(res, 404, 'Quotation not found');
      return sendText(res, 200, renderQuotation(quotation), MIME['.html']);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed');
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('[kargada]', err);
    sendJson(res, status, { error: err.message || 'Server error', ...(err.pickupError ? { pickupError: true } : {}) });
  }
});

auth.ensureAdmin();

// Precomputed fare table: load the persisted snapshot from the database, or
// build it (~96k rows across the fleet) and persist it for next time.
function rebuildRateTable() {
  rateCard.buildTable();
  return store.saveRateTable(rateCard.tableSnapshot());
}

setTimeout(() => phPlaces.load(), 0);   // load the PH places index once at startup

(function initRateTable() {
  try {
    const saved = store.getRateSettings();
    if (saved) { rateCard.applySettings(saved); fleet.syncFleetRates(); console.log('[rates] admin rate card loaded'); }
    if (rateCard.loadSnapshot(store.getRateTable())) {
      console.log('[rates] loaded fare table from database');
    } else {
      const ok = rebuildRateTable();
      console.log('[rates] built fare table' + (ok ? ' and persisted to database' : ' (in memory; database read-only)'));
    }
  } catch (err) {
    console.warn('[rates] table init failed, using on-the-fly pricing:', err.message);
  }
})();

carrier.setHooks({
  onConfirmed: (b) => { try { greet(b, b.driver); } catch (e) { /* ignore */ } },
  alert: (b, msg) => notify.carrierAlert(b, msg)
});

server.listen(PORT, HOST, () => {
  console.log(`KARGADA listening on http://${HOST}:${PORT}`);
  carrier.startPolling(Number(process.env.TRANSPORTIFY_POLL_MS) || 60000);
  notifications.start(() => { const rc = dispatch.refCounts(); return (b) => ({ status: dispatch.effectiveStatus(b), exceptions: dispatch.exceptions(b, null, { refCounts: rc }) }); });
});

module.exports = server;
