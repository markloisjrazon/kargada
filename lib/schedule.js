'use strict';

/**
 * Pick-up time rules shared by quotes and bookings.
 *
 * Modes:
 *   quick    — ASAP, or a pick-up 2 / 4 / 6 / 9 hours from now (Philippine time)
 *   schedule — a chosen date and time
 *   fullday  — a chosen date and start time; the vehicle is booked for a block
 *              of service hours and the transport fare is multiplied
 *
 * Availability (KARGADA's rules): cars and vans can be at the pick-up within
 * 1 hour, trucks need 4 hours; bookings open up to BOOKING_DAYS_AHEAD days ahead.
 * Times are chosen in 30-minute slots. The server recomputes every time from
 * its own clock — the page's times are only a preview.
 */
const QUICK_VEHICLES = new Set(['sedan', 'mpv_suv', 'light_van', 'small_pickup', 'l300_van']);
const QUICK_OPTIONS = [0, 2, 4, 6, 9];           // 0 = ASAP
const SLOT_MIN = 30;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

function config() {
  return {
    quickOptions: QUICK_OPTIONS,
    slotMinutes: SLOT_MIN,
    daysAhead: num(process.env.BOOKING_DAYS_AHEAD, 30),
    quickVehicles: [...QUICK_VEHICLES],
    leadHours: { quick: 1, truck: 4 },
    fullDay: {
      hours: num(process.env.FULL_DAY_HOURS, 10),          // included service hours
      multiplier: num(process.env.FULL_DAY_MULTIPLIER, 4)  // × the standard transport fare
    }
  };
}

const leadHours = (vehicleId) => (QUICK_VEHICLES.has(vehicleId) ? 1 : 4);

/** Earliest bookable slot start for a vehicle: now + lead time, rounded UP to the next slot. */
function earliestSlot(vehicleId, now = Date.now()) {
  const t = now + leadHours(vehicleId) * 3600e3;
  const step = SLOT_MIN * 60e3;
  return Math.ceil(t / step) * step;
}

const bad = (message) => Object.assign(new Error(message), { statusCode: 400, pickupError: true });

const fmtPH = (ms) => new Date(ms).toLocaleString('en-PH', {
  timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
});

/**
 * Work out the real pick-up for a quote or booking.
 * Returns { mode, quickOption, pickupAt, fullDay } or throws a 400 error.
 */
function resolvePickup(body, vehicleId, now = Date.now()) {
  const cfg = config();
  const raw = String((body && body.schedulingMode) || 'quick');
  const mode = raw === 'schedule' || raw === 'fullday' ? raw : 'quick';
  const lead = leadHours(vehicleId);

  if (mode === 'quick') {
    const opt = Number(body && body.quickOption != null ? body.quickOption : 0);
    if (!QUICK_OPTIONS.includes(opt)) throw bad('Choose a Quick pick-up option.');
    if (opt && opt < lead) throw bad(`Pickup in ${opt} hours isn't available for this vehicle — trucks need at least ${lead} hours. Choose ASAP or a later option.`);
    // Timed options: round up to the next 5 minutes so the shown time isn't in the past.
    const at = opt ? Math.ceil((now + opt * 3600e3) / 300e3) * 300e3 : now;
    return { mode, quickOption: opt, pickupAt: new Date(at).toISOString(), fullDay: null, leadHours: lead };
  }

  const t = new Date(body && body.pickupAt).getTime();
  if (!Number.isFinite(t)) throw bad('Choose a pick-up date and time.');
  // A small grace: the page offers the earliest slot it computed a moment ago.
  const earliest = earliestSlot(vehicleId, now) - 5 * 60e3;
  if (t < earliest) {
    throw bad(`That pick-up time is no longer available. The earliest for this vehicle is ${fmtPH(earliestSlot(vehicleId, now))}.`);
  }
  if (t > now + cfg.daysAhead * 86400e3) throw bad(`Bookings open up to ${cfg.daysAhead} days ahead. Choose an earlier date.`);
  // Full Day: the whole service window must be bookable, not just the start.
  if (mode === 'fullday' && t + cfg.fullDay.hours * 3600e3 > now + cfg.daysAhead * 86400e3) {
    throw bad(`A Full Day must end within the next ${cfg.daysAhead} days. Choose an earlier start.`);
  }
  if (new Date(t).getUTCMinutes() % SLOT_MIN !== 0) throw bad('Choose a time on the hour or half hour.');
  const fullDay = mode === 'fullday'
    ? { hours: cfg.fullDay.hours, multiplier: cfg.fullDay.multiplier, endsAt: new Date(t + cfg.fullDay.hours * 3600e3).toISOString() }
    : null;
  return { mode, quickOption: null, pickupAt: new Date(t).toISOString(), fullDay, leadHours: lead };
}

/** The "Available" line shown on quotes. */
function availableText(pick) {
  const lead = pick.leadHours === 1 ? 'within an hour' : 'in about 4 hours';
  const at = fmtPH(new Date(pick.pickupAt).getTime());
  if (pick.mode === 'fullday') return `Full Day ${at} to ${fmtPH(new Date(pick.fullDay.endsAt).getTime())} (${pick.fullDay.hours} hours).`;
  if (pick.mode === 'schedule') return `Scheduled pickup on ${at}.`;
  if (pick.quickOption) return `Pickup in ${pick.quickOption} hours — about ${at}.`;
  return `ASAP — earliest pickup ${lead}.`;
}

module.exports = { config, resolvePickup, earliestSlot, leadHours, availableText, QUICK_OPTIONS, SLOT_MIN };
