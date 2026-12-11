'use strict';
/*
 * Logistics providers for the Dispatch Center.
 *
 * Every provider has the same shape, so the Dispatch Center, the dispatch
 * records and the customer tracking page don't change when a provider moves
 * from MANUAL (an admin books it on the provider's own website and records
 * the reference here) to API (KARGADA books it directly).
 *
 *   getQuotation(order)        createBooking(order)      getBooking(ref)
 *   updateBooking(ref, patch)  cancelBooking(ref)        getDriver(ref)
 *   getTracking(ref)           getProofOfDelivery(ref)   handleWebhook(event)
 *
 * Today every provider is MANUAL: those methods are not available and the
 * admin's own entries are the record. API mode for Transportify stays OFF
 * until DISPATCH_API_ENABLED=true is set in Railway — and that should only be
 * done once Transportify has issued official API documentation and
 * credentials for KARGADA and the adapter has been checked against them.
 * No Transportify endpoint is defined in this file.
 */
const transportify = require('./transportify');

const OPS = ['getQuotation', 'createBooking', 'getBooking', 'updateBooking', 'cancelBooking', 'getDriver',
  'getTracking', 'getProofOfDelivery', 'handleWebhook'];

const unavailable = (name, why) => Object.fromEntries(OPS.map((op) => [op, async () => {
  throw Object.assign(new Error(`${name}: ${op} is not available (${why}).`), { status: 501 });
}]));

/** A provider booked by hand on the provider's own website/app. */
const manual = (key, name) => ({ key, name, mode: 'MANUAL', ...unavailable(name, 'manual provider — record the booking in the Dispatch Center') });

const apiFlag = () => process.env.DISPATCH_API_ENABLED === 'true';

const PROVIDERS = {
  transportify: manual('transportify', 'Transportify'),
  partner: manual('partner', 'Trucking partner'),
  own: manual('own', 'KARGADA own fleet'),
  other: manual('other', 'Other provider')
};

/**
 * Transportify in API mode: only when the flag is on AND credentials are set.
 * The adapter must be completed against Transportify's official documentation
 * before the flag is turned on; until then every call refuses.
 */
function transportifyApi() {
  if (!apiFlag() || !transportify.configured()) return null;
  return { key: 'transportify', name: 'Transportify', mode: 'API',
    ...unavailable('Transportify API', 'adapter not yet verified against official documentation') };
}

function get(type) {
  if (type === 'transportify') return transportifyApi() || PROVIDERS.transportify;
  return PROVIDERS[type] || null;
}

/** What the Dispatch Center shows about modes. */
function modes() {
  return {
    transportify: get('transportify').mode,
    apiFlag: apiFlag(),
    apiCredentials: transportify.configured(),
    note: apiFlag() ? 'API mode is switched on, but bookings are still recorded manually until the adapter is verified.'
      : 'Manual mode: book on the provider\'s website, then record the reference here.'
  };
}

module.exports = { OPS, get, modes, apiFlag };
