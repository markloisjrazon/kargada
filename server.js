'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { URL } = require('url');

const fleet = require('./lib/fleet');
const pricing = require('./lib/pricing');
const places = require('./lib/places');
const store = require('./lib/store');
const { renderInvoice } = require('./lib/invoice');

/**
 * Build stamp appended to local asset URLs. Because it changes whenever a
 * file changes, a new deploy is fetched under a new URL and can never be
 * served from a stale cache entry.
 */
function computeBuildId(dir) {
  let newest = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const st = fs.statSync(full);
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      }
    }
  };
  try { walk(dir); } catch (e) { /* fall back to start time */ }
  return String(Math.round(newest || Date.now())).slice(-9);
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

function apiConfig(res) {
  sendJson(res, 200, {
    app: { name: 'KARGADA', tagline: 'Freight, quoted in seconds.', currency: 'PHP' },
    map: {
      // OpenFreeMap serves OSM vector tiles with no API key and no request
      // limits. Override to self-host or move to a commercial provider.
      styleDark: process.env.MAP_STYLE_DARK || 'https://tiles.openfreemap.org/styles/dark',
      styleLight: process.env.MAP_STYLE_LIGHT || 'https://tiles.openfreemap.org/styles/positron'
    },
    fleet: fleet.FLEET,
    services: fleet.SERVICES,
    driverPreferences: fleet.DRIVER_PREFERENCES,
    surcharges: fleet.SURCHARGES,
    kargadaServiceFee: fleet.KARGADA_SERVICE_FEE
  });
}

/** Address search: OpenStreetMap when reachable, local gazetteer otherwise. */
async function apiGeocode(res, query) {
  const q = (query || '').trim();
  if (q.length < 2) return sendJson(res, 200, { results: [] });

  const local = places.searchPlaces(q);

  try {
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=ph&limit=6&q=' +
      encodeURIComponent(q);
    const r = await fetchWithTimeout(url);
    if (r.ok) {
      const data = await r.json();
      const remote = (Array.isArray(data) ? data : []).map((item) => ({
        label: item.display_name,
        name: item.name || item.display_name.split(',')[0],
        region: (item.display_name.split(',')[1] || '').trim(),
        lat: Number(item.lat),
        lng: Number(item.lon),
        source: 'osm'
      }));
      if (remote.length) {
        return sendJson(res, 200, { results: remote, provider: 'osm' });
      }
    }
  } catch (err) {
    // Fall through to the offline gazetteer.
  }

  sendJson(res, 200, { results: local, provider: 'kargada' });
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

  try {
    const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;
    const r = await fetchWithTimeout(url);
    if (r.ok) {
      const data = await r.json();
      const route = data && data.routes && data.routes[0];
      if (route) {
        return sendJson(res, 200, {
          distanceKm: pricing.round2(route.distance / 1000),
          durationMin: Math.round(route.duration / 60),
          geometry: route.geometry ? route.geometry.coordinates.map((c) => [c[1], c[0]]) : null,
          provider: 'osrm'
        });
      }
    }
  } catch (err) {
    // Fall through to the geometric estimate.
  }

  const distanceKm = pricing.estimateRouteKm(points);
  sendJson(res, 200, {
    distanceKm,
    durationMin: pricing.estimateDurationMin(distanceKm),
    geometry: points.map((p) => [p.lat, p.lng]),
    provider: 'estimate'
  });
}

/**
 * Ground elevation for a set of points, from OpenTopoData's SRTM dataset.
 * Returns nulls rather than guesses when the service is unreachable, so the
 * client can hide elevation rather than display an invented figure.
 */
async function apiElevation(res, body) {
  const points = Array.isArray(body.points) ? body.points.slice(0, 100) : [];
  if (!points.length) return sendJson(res, 400, { error: 'No points supplied.' });

  try {
    const locs = points.map((p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`).join('|');
    const url = 'https://api.opentopodata.org/v1/srtm90m?locations=' + encodeURIComponent(locs);
    const r = await fetchWithTimeout(url);
    if (r.ok) {
      const data = await r.json();
      if (data && Array.isArray(data.results)) {
        return sendJson(res, 200, {
          elevations: data.results.map((x) => (typeof x.elevation === 'number' ? x.elevation : null)),
          provider: 'opentopodata',
          dataset: 'srtm90m'
        });
      }
    }
  } catch (err) {
    // Fall through: elevation is an enhancement, never a blocker.
  }

  sendJson(res, 200, { elevations: points.map(() => null), provider: null });
}

function apiQuote(res, body) {
  const quote = pricing.buildQuote({
    vehicleId: body.vehicleId,
    distanceKm: body.distanceKm,
    stops: body.stops,
    services: body.services,
    driverPreference: body.driverPreference,
    pickupAt: body.pickupAt
  });
  sendJson(res, 200, quote);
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

function apiCreateBooking(res, body) {
  const required = ['vehicleId', 'pickup', 'destinations'];
  for (const key of required) {
    if (!body[key]) return sendJson(res, 400, { error: `Missing field: ${key}` });
  }
  if (!Array.isArray(body.destinations) || !body.destinations.length) {
    return sendJson(res, 400, { error: 'At least one destination is required.' });
  }
  if (!body.contact || !body.contact.name || !body.contact.phone) {
    return sendJson(res, 400, { error: 'Sender name and phone number are required.' });
  }

  const quote = pricing.buildQuote({
    vehicleId: body.vehicleId,
    distanceKm: body.distanceKm,
    stops: body.destinations.length,
    services: body.services,
    driverPreference: body.driverPreference,
    pickupAt: body.pickupAt
  });

  const booking = store.createBooking({
    pickup: body.pickup,
    destinations: body.destinations,
    pickupAt: body.pickupAt || new Date().toISOString(),
    schedulingMode: body.schedulingMode === 'quick' ? 'quick' : 'schedule',
    contact: body.contact,
    recipient: body.recipient || null,
    assignedDriver: body.assignedDriver || null,
    paymentMethod: body.paymentMethod || 'cash',
    notes: body.notes || '',
    quote
  });

  sendJson(res, 201, booking);
}

// ------------------------------------------------------------ static files --

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest', '.ttf', '.txt']);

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
        res.end(html);
      });
    }

    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.html') {
      const stamped = data
        .toString('utf8')
        .replace(/(src|href)="(\/(?:js|css)\/[^"?]+)"/g, `$1="$2?v=${BUILD_ID}"`);
      data = Buffer.from(stamped, 'utf8');
    }

    // Content-derived ETag with revalidation: the browser keeps the file but
    // always checks, so a deploy is visible immediately and an unchanged
    // asset still costs only a 304. A long max-age here previously left
    // clients pinned to stale JS after a deploy.
    const etag = '"' + crypto.createHash('sha1').update(data).digest('base64').slice(0, 20) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }

    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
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

// ------------------------------------------------------------------ router --

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  try {
    if (pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, service: 'kargada', time: new Date().toISOString() });
    }

    if (pathname.startsWith('/api/')) {
      if (req.method === 'GET' && pathname === '/api/config') return apiConfig(res);
      if (req.method === 'GET' && pathname === '/api/geocode') {
        return await apiGeocode(res, url.searchParams.get('q'));
      }
      if (req.method === 'GET' && pathname === '/api/bookings') {
        return sendJson(res, 200, { bookings: store.listBookings(50) });
      }

      const bookingMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)$/);
      if (req.method === 'GET' && bookingMatch) {
        const booking = store.getBooking(bookingMatch[1]);
        if (!booking) return sendJson(res, 404, { error: 'Booking not found' });
        return sendJson(res, 200, booking);
      }

      if (req.method === 'POST') {
        const body = await readBody(req);
        if (pathname === '/api/route') return await apiRoute(res, body);
        if (pathname === '/api/elevation') return await apiElevation(res, body);
        if (pathname === '/api/quote') return apiQuote(res, body);
        if (pathname === '/api/recommend') return apiRecommend(res, body);
        if (pathname === '/api/bookings') return apiCreateBooking(res, body);
      }

      return sendJson(res, 404, { error: 'Unknown endpoint' });
    }

    // Printable invoice page.
    const invoiceMatch = pathname.match(/^\/invoice\/([A-Za-z0-9-]+)$/);
    if (invoiceMatch) {
      const booking = store.getBooking(invoiceMatch[1]);
      if (!booking) return sendText(res, 404, 'Invoice not found');
      return sendText(res, 200, renderInvoice(booking), MIME['.html']);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed');
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('[kargada]', err);
    sendJson(res, status, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`KARGADA listening on http://${HOST}:${PORT}`);
});

module.exports = server;
