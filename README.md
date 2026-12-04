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
| **Simple booking screen** | One page: addresses, vehicle and services on the left, the map on the right, the total price always visible at the bottom. |
| **2D route map** | MapLibre GL with OpenFreeMap vector tiles — no API key, no request limits. Pickup and drop-off pins joined by the route line. |
| **12 vehicle types** | Sedan through to a 40ft / 28-ton wing van, each with its own base fare and per-km rate, priced for your route in the list. |
| **Vehicle Recommender** | "Help me choose": describe the load and it picks the smallest — therefore cheapest — unit that fits. |
| **Order tracking** | A 2D map follows the booked vehicle along the route through its delivery phases. |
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
| `MAP_STYLE_DARK` | OpenFreeMap `dark` | MapLibre style URL used by the dark theme. |
| `MAP_STYLE_LIGHT` | OpenFreeMap `positron` | MapLibre style URL used by the light theme. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | Your admin login for `/admin` (password ≥ 10 characters). Created or updated on every start. |
| `SELLER_REGISTERED_NAME`, `SELLER_TIN`, `SELLER_ADDRESS` | — | Seller details printed on the BIR sales invoice (TIN as `123-456-789-00000`). |
| `SELLER_BUSINESS_NAME`, `SELLER_PHONE`, `SELLER_EMAIL` | KARGADA Logistics, —, support@kargada.ph | Optional extra seller details. |
| `SELLER_CAS_ACK_NO`, `SELLER_CAS_ACK_DATE` | — | BIR CAS / e-invoicing acknowledgment certificate, printed when set. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | — | Turn on "Continue with Google" (OAuth 2.0 client from Google Cloud Console). Redirect URI: `<site>/auth/google/callback`. |
| `PUBLIC_URL` | from the request | Your site's address, e.g. `https://kargada.example.com`, if it differs from what Railway reports. |
| `TRANSPORTIFY_API_KEY` | — | Use live Transportify rates and distance. Without it, the KARGADA rate card is used. |
| `TRANSPORTIFY_API_BASE` | `https://api.sandbox.deliveree.com` | Switch to `https://api.deliveree.com` when live. |
| `TRANSPORTIFY_VEHICLE_MAP` | auto by payload | JSON mapping KARGADA vehicle ids to Transportify `vehicle_type_id`s. |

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
| `POST` | `/api/quotations` | Save a quotation (valid 24 hours). |
| `POST` | `/api/bookings/:id/cancel` | Cancel your own pending or confirmed order. |
| `GET` | `/api/admin/bookings` | All orders (admin). |
| `POST` | `/api/admin/bookings/:id/status` | Confirm, complete or cancel an order (admin). |
| `GET` | `/quotation/:id` | Printable quotation. |
| `GET` | `/invoice/:id` | Printable BIR-style sales invoice (Print → Save as PDF). |
| `GET` | `/healthz` | Health check. |

### Resilience

Nothing on the page is loaded from a third-party CDN: MapLibre GL is served
from `/vendor/`, gzipped by the server, so an ad blocker or a filtering ISP
cannot break the map.

Address search uses OpenStreetMap when the host has outbound network access and
falls back to a built-in gazetteer of Philippine cities and municipalities
otherwise. Road distance uses OSRM when reachable and falls back to a
road-factored geometric estimate. The app never fails to produce a quote.

Map tiles deliberately avoid OpenStreetMap's own raster servers: their usage
policy forbids application traffic, and a blocked request returns a
*successful* "Access blocked" image rather than an HTTP error, which no error
handler can detect. OpenFreeMap serves OSM vector tiles instead, with no key
and no request limits. The booking flow never depends on the map.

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
public/vendor/       self-hosted MapLibre GL
test/pricing.test.js pricing test suite
```

---

MIT licensed.
