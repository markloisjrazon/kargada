# KARGADA

**Freight, quoted in seconds.** A full-service FTL trucking and delivery booking
platform — instant quotations, live 2D route mapping, a vehicle recommender,
driver preferences and professional VAT-inclusive invoicing.

![Node](https://img.shields.io/badge/node-%3E%3D18-success)
![Dependencies](https://img.shields.io/badge/dependencies-0-blue)

---

## Features

| | |
|---|---|
| **Guided booking** | A persistent guide prompt coaches the user through every step and changes with context. |
| **3-step flow** | Route → Services → Summary, with validation before each step. |
| **12 vehicle types** | Sedan through to a 40ft / 28-ton wing van, each with its own base fare and per-km rate. |
| **Vehicle Recommender** | Describe the load; the engine picks the smallest — therefore cheapest — unit that fits. |
| **2D route map** | Self-hosted Leaflet with pickup and drop-off pins and a drawn route line. |
| **Live 3D tracking** | A three.js scene of the booked unit in motion — the road, markings and roadside furniture stream past while the wheels turn, with a synchronised marker on the 2D map. |
| **Light & dark themes** | Champagne on obsidian, or ink on bone. Follows the system preference and remembers the choice. |
| **Multi-stop** | Up to five drop-offs, each charged an additional-stop fee. |
| **Driver preferences** | All drivers, favorites, or assign a named driver. |
| **Extra services** | Helpers, PPE, document printing and more — all priced and itemised. |
| **Instant quotation** | A full line-item breakdown computed server-side. |
| **Professional invoice** | A printable, VAT-inclusive service invoice at `/invoice/:bookingId`. |

### Pricing model

```
distance fare = base fare (covers the first N km) + per-km rate × km beyond N
subtotal      = distance fare
              + additional stops (₱300 each)
              + night differential (+10%, for 22:00–05:00 pickups)
              + selected extra services
              + driver-preference fee
              + KARGADA Service Add-on  ₱5,000      ← applied to every quotation
total         = subtotal + platform fee (0.35%, minimum ₱48)
```

Totals are presented VAT-inclusive, with VATable sales and the 12% VAT shown
separately on the invoice, following Philippine invoicing practice.

All pricing is computed **server-side** in `lib/pricing.js` — the browser never
decides a price — and every line item is covered by the test suite.

---

## Running locally

```bash
git clone https://github.com/<your-account>/kargada.git
cd kargada
npm start              # no install step: zero dependencies
# http://localhost:3000
```

Run the tests:

```bash
npm test
```

---

## Deploying to Railway

1. Push this repository to GitHub.
2. In Railway: **New Project → Deploy from GitHub repo** and select it.
3. No configuration is needed. Railway reads `railway.json`, runs
   `node server.js`, injects `PORT`, and health-checks `/healthz`.
4. Under **Settings → Networking**, click **Generate Domain**.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Injected by Railway. |
| `HOST` | `0.0.0.0` | Bind address. |
| `DATA_DIR` | `./data` | Where bookings are written. Point it at a Railway volume for storage that survives redeploys. |
| `TILE_URL` | CARTO dark basemap | Map tile template. Point it at a keyed provider (MapTiler, Stadia, Mapbox) as traffic grows. |
| `TILE_ATTRIBUTION` | CARTO + OSM | Attribution shown on the map. |
| `TILE_SUBDOMAINS` | `abcd` | Subdomain list for the `{s}` placeholder. |
| `TILE_DARK` | `true` | Set `false` for a light basemap, which is then colour-corrected in dark mode. |

Without a volume, bookings live in memory for the life of the container and the
app logs that persistence is disabled — the booking flow is unaffected.

---

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/config` | Fleet, services, driver preferences and fees. |
| `GET` | `/api/geocode?q=` | Address search (OpenStreetMap, with an offline gazetteer fallback). |
| `POST` | `/api/route` | Road distance and duration for an ordered list of points. |
| `POST` | `/api/quote` | Full itemised quotation. |
| `POST` | `/api/recommend` | Vehicle recommendation for a described load. |
| `POST` | `/api/bookings` | Create a booking and generate its invoice number. |
| `GET` | `/api/bookings` | List recent bookings. |
| `GET` | `/api/bookings/:id` | Fetch one booking. |
| `GET` | `/invoice/:id` | Printable HTML invoice (Print → Save as PDF). |
| `GET` | `/healthz` | Health check. |

### Resilience

Nothing on the page is loaded from a third-party CDN: Leaflet and three.js are
served from `/vendor/`, gzipped by the server, so an ad blocker or a filtering
ISP cannot break the map or the 3D view.

Address search uses OpenStreetMap when the host has outbound network access and
falls back to a built-in gazetteer of Philippine cities and municipalities
otherwise. Road distance uses OSRM when reachable and falls back to a
road-factored geometric estimate. The app never fails to produce a quote.

Map tiles deliberately avoid OpenStreetMap's own servers: their usage policy
forbids application traffic, and a blocked request returns a *successful*
"Access blocked" image rather than an HTTP error, which no error handler can
detect. If the configured provider does fail, the client falls through a list
of alternatives and says so on the map badge. The 3D view degrades to a plain
progress readout where WebGL is unavailable.

---

## Project layout

```
server.js            zero-dependency HTTP server and router
lib/fleet.js         vehicle catalogue, services, fees
lib/pricing.js       quotation engine and vehicle recommender
lib/invoice.js       printable invoice renderer
lib/places.js        offline Philippine gazetteer
lib/store.js         booking store with JSON persistence
public/              single-page front end (HTML, CSS, vanilla JS)
public/js/icons.js   line-art vehicle glyphs
public/js/truck3d.js three.js live-tracking scene
public/vendor/       self-hosted Leaflet and three.js
test/pricing.test.js pricing test suite
```

---

MIT licensed.
