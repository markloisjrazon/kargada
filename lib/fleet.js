'use strict';

/**
 * KARGADA fleet catalogue.
 *
 * Pricing model (per vehicle):
 *   baseFare  -> covers the first `baseKm` kilometres
 *   perKm     -> charged on every kilometre beyond `baseKm`
 *
 * All amounts are in PHP.
 */

const FLEET = [
  {
    id: 'sedan',
    name: 'Sedan',
    group: 'Light',
    icon: 'sedan',
    capacityKg: 200,
    dimensions: '3.5 x 2.5 x 2.5 ft',
    volumeM3: 0.5,
    baseFare: 240,
    baseKm: 3,
    perKm: 18,
    helpers: 0,
    blurb: 'Documents, parcels and small boxes. Fastest and cheapest option.',
    bestFor: ['Documents', 'Parcels', 'Small boxes']
  },
  {
    id: 'mpv_suv',
    name: 'MPV / SUV',
    group: 'Light',
    icon: 'suv',
    capacityKg: 300,
    dimensions: '4.5 x 3 x 3 ft',
    volumeM3: 1.2,
    baseFare: 330,
    baseKm: 3,
    perKm: 21,
    helpers: 0,
    blurb: 'Bulkier parcels and a few medium boxes with room to spare.',
    bestFor: ['Medium boxes', 'Retail restock', 'Event kits']
  },
  {
    id: 'light_van',
    name: 'Light Van',
    group: 'Light',
    icon: 'van',
    capacityKg: 600,
    dimensions: '6 x 4 x 4 ft',
    volumeM3: 2.0,
    baseFare: 520,
    baseKm: 3,
    perKm: 26,
    helpers: 0,
    blurb: 'A more affordable substitute for the L300 for lighter loads.',
    bestFor: ['Light cargo', 'Online seller stock', 'Small appliances']
  },
  {
    id: 'small_pickup',
    name: 'Small Pickup',
    group: 'Light',
    icon: 'pickup',
    capacityKg: 1000,
    dimensions: '6 x 5 x open',
    volumeM3: 2.4,
    baseFare: 760,
    baseKm: 5,
    perKm: 28,
    helpers: 0,
    blurb: 'Open bed for construction supplies and odd-shaped cargo.',
    bestFor: ['Hardware', 'Plants & lumber', 'Open cargo']
  },
  {
    id: 'l300_van',
    name: 'L300 / Van',
    group: 'Medium',
    icon: 'l300',
    capacityKg: 1000,
    dimensions: '8 x 4.5 x 4.5 ft',
    volumeM3: 3.0,
    baseFare: 1100,
    baseKm: 5,
    perKm: 32,
    helpers: 1,
    blurb: 'The workhorse for business deliveries and small house moves.',
    bestFor: ['Business delivery', 'Small move', 'Multiple medium boxes']
  },
  {
    id: 'closed_van_4w',
    name: 'Closed Van 4W',
    group: 'Medium',
    icon: 'closedvan',
    capacityKg: 2000,
    dimensions: '10 x 6 x 6 ft',
    volumeM3: 8.0,
    baseFare: 1950,
    baseKm: 5,
    perKm: 42,
    helpers: 1,
    blurb: 'Enclosed and weather-proof. The standard for palletised goods.',
    bestFor: ['Pallets', 'Appliances', 'Weather-sensitive cargo']
  },
  {
    id: 'closed_van_6w',
    name: 'Closed Van 6W',
    group: 'Heavy',
    icon: 'closedvan',
    capacityKg: 5000,
    dimensions: '14 x 6 x 6 ft',
    volumeM3: 14.0,
    baseFare: 3300,
    baseKm: 5,
    perKm: 55,
    helpers: 1,
    blurb: 'Six-wheeler enclosed body for bulk crates and full-room moves.',
    bestFor: ['Bulk crates', 'Full-room move', 'Distribution runs']
  },
  {
    id: 'open_truck_10',
    name: 'Open Truck 10ft',
    group: 'Medium',
    icon: 'opentruck',
    capacityKg: 2000,
    dimensions: '10 x 6 x open',
    volumeM3: 7.0,
    baseFare: 1800,
    baseKm: 5,
    perKm: 40,
    helpers: 1,
    blurb: 'Open deck for tall or irregular cargo that will not fit a van.',
    bestFor: ['Steel & rebar', 'Scaffolding', 'Tall cargo']
  },
  {
    id: 'open_truck_21',
    name: 'Open Truck 21ft',
    group: 'Heavy',
    icon: 'opentruck',
    capacityKg: 7000,
    dimensions: '21 x 6 x open',
    volumeM3: 20.0,
    baseFare: 4200,
    baseKm: 5,
    perKm: 62,
    helpers: 1,
    blurb: 'Long open deck for heavy construction and industrial loads.',
    bestFor: ['Construction materials', 'Heavy equipment', 'Long cargo']
  },
  {
    id: 'fwd_truck_6w',
    name: '6W FWD Truck',
    group: 'Heavy',
    icon: 'fwd',
    capacityKg: 7000,
    dimensions: '18 x 6 x 7 ft',
    volumeM3: 21.0,
    baseFare: 4850,
    baseKm: 5,
    perKm: 68,
    helpers: 1,
    blurb: 'The middle ground between a closed van and a wing van.',
    bestFor: ['Warehouse transfer', 'Heavy palletised goods']
  },
  {
    id: 'wing_van_32',
    name: 'Wing Van 32ft (12 tons)',
    group: 'Heavy',
    icon: 'wingvan',
    capacityKg: 12000,
    dimensions: '32 x 7.8 x 7.8 ft',
    volumeM3: 55.0,
    baseFare: 6500,
    baseKm: 5,
    perKm: 86,
    helpers: 1,
    blurb: 'Ten-wheeler wing van. Side-opening body for fast forklift loading.',
    bestFor: ['FTL freight', 'Factory output', 'Forklift loading']
  },
  {
    id: 'wing_van_40',
    name: 'Wing Van 40ft (28 tons)',
    group: 'Heavy',
    icon: 'wingvan',
    capacityKg: 28000,
    dimensions: '40 x 7.8 x 7.8 ft',
    volumeM3: 68.0,
    baseFare: 8800,
    baseKm: 5,
    perKm: 104,
    helpers: 1,
    blurb: 'The largest unit in the fleet for maximum-volume freight.',
    bestFor: ['Maximum volume freight', 'Interisland trunk haul']
  }
];

/** Optional paid services, mirrored on the quotation and the invoice. */
const SERVICES = [
  { id: 'std_service',  name: 'Standard Service',            price: 0,    included: true,  locked: true,  note: 'Driver, fuel, loading/unloading, insurance and 24/7 support.' },
  { id: 'extra_helper1',name: '1st Extra Helper',            price: 0,    included: true,  locked: false, note: 'One extra helper rides along at no charge.' },
  { id: 'extra_helper2',name: '2nd Extra Helper',            price: 500,  included: false, locked: false, note: 'A second helper for heavy or high-volume loading.' },
  { id: 'special_help', name: 'Special Help',                price: 350,  included: false, locked: false, note: 'Driver assists with careful handling of fragile cargo.' },
  { id: 'reflect_vest', name: 'Reflectorized Vest',          price: 120,  included: false, locked: false, note: 'Crew wears high-visibility vests on site.' },
  { id: 'safety_shoes', name: 'Safety Shoes',                price: 180,  included: false, locked: false, note: 'Steel-toe footwear for warehouse and site entry.' },
  { id: 'safety_gloves',name: 'Safety Gloves',               price: 90,   included: false, locked: false, note: 'Protective gloves for the crew.' },
  { id: 'hairnet',      name: 'Hairnet',                     price: 60,   included: false, locked: false, note: 'Required by most food-grade facilities.' },
  { id: 'hard_hat',     name: 'Hard Hat',                    price: 150,  included: false, locked: false, note: 'Required on construction sites.' },
  { id: 'first_aid',    name: 'First Aid Kit',               price: 200,  included: false, locked: false, note: 'On-board first aid kit.' },
  { id: 'tire_chock',   name: 'Tire Chock ("Kalso")',        price: 140,  included: false, locked: false, note: 'Wheel chocks for loading on a slope.' },
  { id: 'oil_drip_pan', name: 'Oil Drip Pan',                price: 160,  included: false, locked: false, note: 'Keeps the loading bay free of oil drips.' },
  { id: 'fire_ext',     name: 'Fire Extinguisher',           price: 220,  included: false, locked: false, note: 'On-board extinguisher for facility compliance.' },
  { id: 'doc_printing', name: 'Document Printing',           price: 100,  included: false, locked: false, note: 'Driver prints your waybill or delivery receipt.' },
  { id: 'id_badge',     name: 'Require KARGADA ID Badge',    price: 80,   included: false, locked: false, note: 'Driver presents a company ID badge on arrival.' }
];

/** Driver preference modes, mirrored on the booking record. */
const DRIVER_PREFERENCES = [
  { id: 'all',      name: 'All Drivers', fee: 0,   note: 'Broadcast to every available driver. Fastest match.' },
  { id: 'favorite', name: 'Favorites',   fee: 0,   note: 'Offer to your saved drivers first, then everyone else.' },
  { id: 'assign',   name: 'Assign',      fee: 250, note: 'Lock the booking to one specific driver you name.' }
];

// Surcharges default to OFF so a quote matches the published Transportify /
// Lalamove fare (base + distance + stops + any optional services). Set these
// env vars to add a KARGADA margin on top.
//   additionalStop  — fallback per-stop fee (the rate card sets it per vehicle)
//   nightDifferential — fraction added on the fare for 22:00–05:00 pickups
//   platformFeeRate / platformFeeMin — a booking fee on the subtotal
//   KARGADA_SERVICE_FEE — flat service add-on per order
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const SURCHARGES = {
  additionalStop: num(process.env.ADDITIONAL_STOP_FEE, 50),
  nightDifferential: num(process.env.NIGHT_DIFFERENTIAL, 0),
  platformFeeRate: num(process.env.PLATFORM_FEE_RATE, 0),
  platformFeeMin: num(process.env.PLATFORM_FEE_MIN, 0),
  vatRate: 0.12
};

/** Optional flat KARGADA service add-on (0 = off, to match carrier fares). */
const KARGADA_SERVICE_FEE = num(process.env.KARGADA_SERVICE_FEE, 0);

const byId = (id) => FLEET.find((v) => v.id === id) || null;
const serviceById = (id) => SERVICES.find((s) => s.id === id) || null;
const preferenceById = (id) => DRIVER_PREFERENCES.find((p) => p.id === id) || DRIVER_PREFERENCES[0];

module.exports = {
  FLEET,
  SERVICES,
  DRIVER_PREFERENCES,
  SURCHARGES,
  KARGADA_SERVICE_FEE,
  byId,
  serviceById,
  preferenceById
};

// Keep each vehicle's displayed "from" price in step with the calibrated
// rate card (base fare and first-tier per-km), so the vehicle list and the
// quote never disagree. rates.js has no dependency on this file, so there
// is no require cycle.
function syncFleetRates() {
  try {
    const rates = require('./rates');
    for (const v of FLEET) {
      const c = rates.RATE_CARD[v.id];
      if (!c) continue;
      const k = 1 + rates.markupPct / 100;
      v.baseFare = Math.round(c.base * k * 100) / 100;
      v.baseKm = 0;
      v.perKm = Math.round(c.tiers[0].perKm * k * 100) / 100;
    }
  } catch (e) { /* rate card optional */ }
}
syncFleetRates();
module.exports.syncFleetRates = syncFleetRates;
