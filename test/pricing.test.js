'use strict';

const assert = require('assert');
const pricing = require('../lib/pricing');
const fleet = require('../lib/fleet');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name + '\n    ' + err.message);
    process.exitCode = 1;
  }
}

console.log('\nKARGADA pricing\n');

test('base fare alone applies within the included distance', () => {
  const q = pricing.buildQuote({ vehicleId: 'l300_van', distanceKm: 4, stops: 1, services: [] });
  assert.strictEqual(q.chargeableKm, 0);
  assert.strictEqual(q.breakdown.distanceFare, 1100);
});

test('distance beyond the base is charged per km', () => {
  const v = fleet.byId('closed_van_4w');
  const q = pricing.buildQuote({ vehicleId: 'closed_van_4w', distanceKm: 57, stops: 1, services: [] });
  const expected = v.baseFare + (57 - v.baseKm) * v.perKm;
  assert.strictEqual(q.breakdown.distanceFare, expected);
});

test('the ₱5,000 KARGADA Service Add-on is on every quotation', () => {
  for (const v of fleet.FLEET) {
    const q = pricing.buildQuote({ vehicleId: v.id, distanceKm: 10, stops: 1, services: [] });
    assert.strictEqual(q.breakdown.kargadaServiceFee, 5000, v.id + ' is missing the add-on');
    assert.ok(
      q.lines.some((l) => l.code === 'KSA' && l.amount === 5000),
      v.id + ' has no KSA line'
    );
  }
});

test('the total equals the sum of its parts', () => {
  const q = pricing.buildQuote({
    vehicleId: 'wing_van_32',
    distanceKm: 57,
    stops: 3,
    services: ['extra_helper2', 'hard_hat'],
    driverPreference: 'assign',
    pickupAt: '2026-12-02T09:00:00'
  });
  const b = q.breakdown;
  const sum =
    b.distanceFare + b.stopFee + b.nightFee + b.servicesTotal + b.preferenceFee + b.kargadaServiceFee;
  assert.strictEqual(b.subtotal, pricing.round2(sum));
  assert.strictEqual(b.total, pricing.round2(b.subtotal + b.platformFee));
});

test('line items add up to the total', () => {
  const q = pricing.buildQuote({
    vehicleId: 'closed_van_6w',
    distanceKm: 120.5,
    stops: 2,
    services: ['special_help', 'safety_shoes', 'first_aid'],
    driverPreference: 'favorite',
    pickupAt: '2026-12-02T14:00:00'
  });
  const sum = pricing.round2(q.lines.reduce((t, l) => t + l.amount, 0));
  assert.strictEqual(sum, q.breakdown.total);
});

test('additional stops are ₱300 each', () => {
  const q = pricing.buildQuote({ vehicleId: 'l300_van', distanceKm: 20, stops: 4, services: [] });
  assert.strictEqual(q.breakdown.stopFee, 900);
});

test('night pickups add a 10% differential', () => {
  const day = pricing.buildQuote({ vehicleId: 'l300_van', distanceKm: 30, stops: 1, services: [], pickupAt: '2026-12-02T10:00:00' });
  const night = pricing.buildQuote({ vehicleId: 'l300_van', distanceKm: 30, stops: 1, services: [], pickupAt: '2026-12-02T23:00:00' });
  assert.strictEqual(day.breakdown.nightFee, 0);
  assert.strictEqual(night.breakdown.nightFee, pricing.round2(day.breakdown.distanceFare * 0.1));
});

test('VAT is presented inclusive of the total', () => {
  const q = pricing.buildQuote({ vehicleId: 'sedan', distanceKm: 12, stops: 1, services: [] });
  assert.strictEqual(pricing.round2(q.breakdown.vatableSales + q.breakdown.vat), q.breakdown.total);
});

test('the platform fee never drops below the minimum', () => {
  const q = pricing.buildQuote({ vehicleId: 'sedan', distanceKm: 1, stops: 1, services: [] });
  assert.ok(q.breakdown.platformFee >= fleet.SURCHARGES.platformFeeMin);
});

test('an unknown vehicle is rejected', () => {
  assert.throws(() => pricing.buildQuote({ vehicleId: 'rocket', distanceKm: 10 }), /Unknown vehicle/);
});

test('the recommender picks the smallest unit that fits', () => {
  const r = pricing.recommendVehicle({ weightKg: 900, volumeM3: 2.5 }, fleet.FLEET);
  assert.strictEqual(r.recommended.id, 'l300_van');
});

test('the recommender respects an enclosed-body requirement', () => {
  const r = pricing.recommendVehicle({ weightKg: 1800, volumeM3: 6, weatherSensitive: true }, fleet.FLEET);
  assert.ok(/van/.test(r.recommended.id), 'expected an enclosed van, got ' + r.recommended.id);
});

test('distance estimation grows with separation', () => {
  const manila = { lat: 14.5995, lng: 120.9842 };
  const guiguinto = { lat: 14.8333, lng: 120.8833 };
  const km = pricing.estimateRouteKm([manila, guiguinto]);
  assert.ok(km > 25 && km < 55, 'unexpected distance: ' + km);
});

console.log(`\n${passed} passed\n`);
