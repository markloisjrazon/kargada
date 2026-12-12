'use strict';
/* =====================================================================
   Operational Settings — how KARGADA fulfils bookings, and which parts of
   the independent-driver programme are switched on.

   Rules
   - Production default is EXTERNAL_ONLY: bookings go to Transportify (or a
     saved trucking partner) exactly as today.
   - A mode or module can only be switched on once the software behind it is
     built and tested ("ready"). Unbuilt parts show as "not built yet" and
     cannot be enabled by accident.
   - Every change is owner-only, needs a reason, is written to a history,
     and can be reverted. Changes never touch orders already in progress.
   - The founding-driver commission offer stays OFF until the owner turns it
     on, and never changes the commission of a booking already accepted.
   ===================================================================== */
const store = require('./store');

const MODES = {
  EXTERNAL_ONLY: { label: 'External only', ready: true,
    desc: 'Every booking is fulfilled through Transportify or a saved trucking partner, as today. Driver recruitment can run in the background.' },
  HYBRID_MANUAL: { label: 'Hybrid — manual', ready: false, needs: 'the KARGADA Driver app, driver accreditation and internal assignment',
    desc: 'Dispatchers choose per booking between a KARGADA driver and Transportify. Only accredited drivers and approved vehicles.' },
  HYBRID_AUTOMATIC: { label: 'Hybrid — automatic', ready: false, needs: 'internal dispatch, offer time-outs and fallback rules',
    desc: 'Offers each booking to eligible KARGADA drivers first, then falls back to the external provider.' },
  INTERNAL_ONLY: { label: 'Internal only', ready: false, needs: 'a proven driver network and completed pilot operations',
    desc: 'Only accredited KARGADA drivers fulfil bookings; admins keep an emergency override.' }
};

/* Modules. state: on | off | standby. "ready" = the software exists and is tested. */
const MODULES = {
  customerBooking:       { label: 'Customer booking', ready: true, def: 'on', locked: true, note: 'The booking app on kargadaph.com.' },
  externalDispatch:      { label: 'External manual dispatch (Transportify)', ready: true, def: 'on', locked: true, note: 'Dispatch Center: provider, reference, driver, status and tracking.' },
  tracking:              { label: 'Customer tracking (live & manual)', ready: true, def: 'on', locked: true, note: 'Tracking page, driver GPS link, emails.' },
  driverManagement:      { label: 'Driver register (admin)', ready: true, def: 'on', note: 'Drivers tab: saved drivers, documents and expiry checks.' },
  driverRecruitment:     { label: 'Public recruitment page', ready: true, def: 'off', note: 'Public "Drive with KARGADA" page at kargadaph.com/drive. Off = page hidden, no links anywhere.' },
  driverRegistration:    { label: 'Public driver registration (anyone)', ready: true, def: 'off', note: 'Anyone with an account can apply at kargadaph.com/drive/apply. Keep off while recruitment is invitation-only.' },
  driverInvites:         { label: 'Private driver invitations', ready: true, def: 'on', note: 'Only invited people can apply: link bound to their email/mobile, verified by code, single-use. Off = every link and invited application is paused.' },
  driverAccreditation:   { label: 'Driver accreditation review', ready: true, def: 'on', note: 'Drivers tab: check documents, Verify / Ask for changes / Not approve. Verified drivers stay on standby.' },
  marketplace:           { label: 'Internal booking marketplace', ready: false, def: 'off', note: 'Approved drivers see and accept bookings.' },
  autoDispatch:          { label: 'Automatic internal dispatch', ready: false, def: 'off', note: 'Offers bookings to drivers automatically.' },
  commissionCollection:  { label: 'Driver commission collection', ready: false, def: 'off', note: 'Collects KARGADA commission from internal trips.' },
  payouts:               { label: 'Driver payouts', ready: false, def: 'off', note: 'Settles driver earnings. Off until approved and tested.' }
};

const FOUNDING_DEFAULT = {
  enabled: false,              // owner approval required
  registrationFee: 0, activationFee: 0, monthlyFee: 0,   // always free
  standardCommissionPct: 10,
  introCommissionPct: 5,
  tipsToDriverPct: 100,
  maxParticipants: 100,
  areas: [],                   // e.g. ["Pampanga", "Bulacan", "Metro Manila"]
  vehicles: [],                // fleet ids; empty = all
  startDate: '', endDate: ''
};

const KEY = 'operations';
const now = () => new Date().toISOString();

function raw() {
  const s = store.getSetting(KEY) || {};
  const modules = {};
  for (const [id, m] of Object.entries(MODULES)) modules[id] = (s.modules && s.modules[id]) || m.def;
  return { mode: MODES[s.mode] ? s.mode : 'EXTERNAL_ONLY', modules, founding: { ...FOUNDING_DEFAULT, ...(s.founding || {}) },
    history: Array.isArray(s.history) ? s.history : [], updatedAt: s.updatedAt || null, updatedBy: s.updatedBy || null };
}

function config() {
  const r = raw();
  return {
    mode: r.mode,
    modes: Object.entries(MODES).map(([id, m]) => ({ id, ...m, active: id === r.mode })),
    modules: Object.entries(MODULES).map(([id, m]) => ({ id, label: m.label, note: m.note, ready: m.ready, locked: !!m.locked, state: r.modules[id] })),
    founding: r.founding,
    history: r.history.slice(0, 50),
    updatedAt: r.updatedAt, updatedBy: r.updatedBy
  };
}

const mode = () => raw().mode;
const isOn = (id) => raw().modules[id] === 'on';

function save(r, by, entry) {
  const h = { id: 'OP' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: now(), by, ...entry };
  store.setSetting(KEY, { mode: r.mode, modules: r.modules, founding: r.founding, history: [h, ...r.history].slice(0, 200), updatedAt: h.at, updatedBy: by });
  return h;
}

function needReason(reason) {
  const t = String(reason || '').trim();
  if (t.length < 5) throw new Error('Write a short reason for this change (it goes in the change history).');
  return t.slice(0, 300);
}

/** Switch fulfillment mode. Only modes whose software is ready can be chosen. */
function setMode(next, { by, reason, confirm } = {}) {
  const m = MODES[next];
  if (!m) throw new Error('Unknown fulfillment mode.');
  const r = raw();
  if (next === r.mode) throw new Error('That mode is already active.');
  if (!m.ready) throw new Error(`${m.label} isn't available yet — it needs ${m.needs}.`);
  if (confirm !== next) throw new Error('Type the mode name to confirm.');
  const why = needReason(reason);
  const before = r.mode; r.mode = next;
  return save(r, by, { kind: 'mode', from: before, to: next, reason: why });
}

/** Turn a module on/off/standby. Locked core modules and unbuilt modules can't be switched on. */
function setModule(id, state, { by, reason } = {}) {
  const m = MODULES[id];
  if (!m) throw new Error('Unknown module.');
  if (!['on', 'off', 'standby'].includes(state)) throw new Error('Choose on, off or standby.');
  if (m.locked) throw new Error(`${m.label} is part of the live service and stays on.`);
  if (state === 'on' && !m.ready) throw new Error(`${m.label} isn't built yet, so it can't be switched on.`);
  const r = raw();
  if (r.modules[id] === state) throw new Error('No change.');
  const why = needReason(reason);
  const before = r.modules[id]; r.modules[id] = state;
  return save(r, by, { kind: 'module', module: id, from: before, to: state, reason: why });
}

const pct = (v, lo, hi, label) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${label} must be between ${lo}% and ${hi}%.`);
  return Math.round(n * 100) / 100;
};
const dateOk = (v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Save the founding-driver programme. Fees are always free; the offer stays off unless enabled. */
function setFounding(input, { by, reason } = {}) {
  const r = raw();
  const f = { ...r.founding };
  if ('standardCommissionPct' in input) f.standardCommissionPct = pct(input.standardCommissionPct, 0, 30, 'Standard commission');
  if ('introCommissionPct' in input) f.introCommissionPct = pct(input.introCommissionPct, 0, 30, 'Introductory commission');
  if (f.introCommissionPct > f.standardCommissionPct) throw new Error('The introductory commission should not be higher than the standard commission.');
  if ('maxParticipants' in input) {
    const n = Math.round(Number(input.maxParticipants));
    if (!Number.isFinite(n) || n < 1 || n > 100000) throw new Error('Maximum participants must be a number from 1.');
    f.maxParticipants = n;
  }
  if ('areas' in input) f.areas = (Array.isArray(input.areas) ? input.areas : String(input.areas || '').split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 50).map((s) => s.slice(0, 60));
  if ('vehicles' in input) f.vehicles = (Array.isArray(input.vehicles) ? input.vehicles : []).map(String).slice(0, 30);
  if ('startDate' in input) { if (!dateOk(input.startDate)) throw new Error('Start date must be YYYY-MM-DD.'); f.startDate = input.startDate || ''; }
  if ('endDate' in input) { if (!dateOk(input.endDate)) throw new Error('End date must be YYYY-MM-DD.'); f.endDate = input.endDate || ''; }
  if (f.startDate && f.endDate && f.endDate < f.startDate) throw new Error('The end date is before the start date.');
  if ('enabled' in input) f.enabled = input.enabled === true;
  f.registrationFee = 0; f.activationFee = 0; f.monthlyFee = 0; f.tipsToDriverPct = 100;   // never charged
  const why = needReason(reason);
  const before = r.founding; r.founding = f;
  return save(r, by, { kind: 'founding', from: before, to: f, reason: why });
}

/** Undo a change from the history (restores the "from" value). */
function revert(historyId, { by, reason } = {}) {
  const r = raw();
  const h = r.history.find((x) => x.id === historyId);
  if (!h) throw new Error('Change not found.');
  if (h.reverted) throw new Error('This change was already reverted.');
  const why = needReason(reason);
  if (h.kind === 'mode') { if (!MODES[h.from].ready) throw new Error('That mode is no longer available.'); r.mode = h.from; }
  else if (h.kind === 'module') r.modules[h.module] = h.from;
  else if (h.kind === 'founding') r.founding = { ...FOUNDING_DEFAULT, ...h.from };
  else throw new Error('This change can\'t be reverted.');
  h.reverted = now();
  return save(r, by, { kind: h.kind, module: h.module, from: h.to, to: h.from, reason: why, revertOf: h.id });
}

module.exports = { MODES, MODULES, FOUNDING_DEFAULT, config, mode, isOn, setMode, setModule, setFounding, revert };
