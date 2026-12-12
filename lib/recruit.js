'use strict';
/* =====================================================================
   Driver partner recruitment — applications, documents and review.

   - Free: no registration, activation or membership fee, ever.
   - Honest: no promise of bookings or earnings. While KARGADA runs in
     External-only mode, verified drivers are told bookings will come later.
   - Private: documents are stored outside /public and only the applicant
     and KARGADA admins can open them (RA 10173 — Data Privacy Act).
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const fleet = require('./fleet');
const operations = require('./operations');

const DOC_DIR = path.join(store.DATA_DIR, 'driver-docs');
const MAX_DOC = 3.5 * 1024 * 1024;   // 3.5 MB per file (photos are shrunk in the browser first)

const DOCS = {
  license_front: { label: "Driver's license — front", required: true },
  license_back:  { label: "Driver's license — back", required: true },
  clearance:     { label: 'NBI or police clearance', required: true },
  photo:         { label: 'Clear photo of your face', required: true },
  or_cr:         { label: 'Vehicle OR/CR', required: 'own' },       // only when bringing a vehicle
  vehicle_photo: { label: 'Photo of the vehicle (side view)', required: 'own' }
};

const STATUS = {
  draft: 'Draft — not submitted yet',
  submitted: 'Submitted — waiting for review',
  needs_changes: 'Needs changes',
  verified: 'Verified',
  rejected: 'Not approved'
};

const LICENSE_TYPES = { professional: 'Professional', 'non-professional': 'Non-professional' };
const AVAILABILITY = { full_time: 'Full-time', part_time: 'Part-time', weekends: 'Weekends only' };

const str = (v, n = 120) => String(v == null ? '' : v).trim().slice(0, n);
const phMobile = (v) => { const d = String(v || '').replace(/\D/g, ''); const m = d.match(/^(?:63|0)?(9\d{9})$/); return m ? m[1] : ''; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const today = () => new Date().toISOString().slice(0, 10);

function blank(user) {
  return { userId: user.id, status: 'draft', email: user.email || '',
    personal: { fullName: user.name || '', mobile: phMobile(user.phone) || '', city: '', province: '', address: '' },
    license: { number: '', type: '', expiry: '', restrictions: '' },
    vehicle: { mode: '', type: '', makeModel: '', year: '', color: '', plate: '', registrationExpiry: '', ownership: '' },
    work: { yearsDriving: '', experience: '', availability: '', areas: '' },
    docs: {}, consent: null, review: null, history: [] };
}

/** Update the editable parts of a draft (or an application sent back for changes). */
function update(a, input) {
  if (!['draft', 'needs_changes'].includes(a.status)) throw new Error('Your application is with our team. You can edit it again if we ask for changes.');
  const p = input.personal || {}, l = input.license || {}, v = input.vehicle || {}, w = input.work || {};
  a.personal = { fullName: str(p.fullName ?? a.personal.fullName, 80), mobile: p.mobile != null ? phMobile(p.mobile) : a.personal.mobile,
    city: str(p.city ?? a.personal.city, 60), province: str(p.province ?? a.personal.province, 60), address: str(p.address ?? a.personal.address, 160) };
  a.license = { number: str(l.number ?? a.license.number, 20).toUpperCase(), type: LICENSE_TYPES[l.type] ? l.type : (l.type === undefined ? a.license.type : ''),
    expiry: l.expiry === undefined ? a.license.expiry : (isDate(l.expiry) ? l.expiry : ''), restrictions: str(l.restrictions ?? a.license.restrictions, 30).toUpperCase() };
  const fleetIds = fleet.FLEET.map((x) => x.id);
  a.vehicle = { mode: ['own', 'none'].includes(v.mode) ? v.mode : (v.mode === undefined ? a.vehicle.mode : ''),
    type: v.type === undefined ? a.vehicle.type : (fleetIds.includes(v.type) ? v.type : ''),
    makeModel: str(v.makeModel ?? a.vehicle.makeModel, 60), year: str(v.year ?? a.vehicle.year, 4).replace(/\D/g, ''), color: str(v.color ?? a.vehicle.color, 30),
    plate: str(v.plate ?? a.vehicle.plate, 12).toUpperCase(), registrationExpiry: v.registrationExpiry === undefined ? a.vehicle.registrationExpiry : (isDate(v.registrationExpiry) ? v.registrationExpiry : ''),
    ownership: ['owned', 'financed', 'authorized'].includes(v.ownership) ? v.ownership : (v.ownership === undefined ? a.vehicle.ownership : '') };
  a.work = { yearsDriving: str(w.yearsDriving ?? a.work.yearsDriving, 2).replace(/\D/g, ''), experience: str(w.experience ?? a.work.experience, 400),
    availability: AVAILABILITY[w.availability] ? w.availability : (w.availability === undefined ? a.work.availability : ''), areas: str(w.areas ?? a.work.areas, 200) };
  return a;
}

/** What is still missing before the application can be submitted. */
function missing(a) {
  const out = [];
  const p = a.personal, l = a.license, v = a.vehicle;
  if (!p.fullName || p.fullName.split(/\s+/).length < 2) out.push('Full name (first and last)');
  if (!p.mobile) out.push('Mobile number');
  if (!p.city || !p.province) out.push('City and province');
  if (!l.number) out.push("Driver's license number");
  if (!l.type) out.push('License type');
  if (!l.expiry) out.push('License expiry date');
  else if (l.expiry < today()) out.push('A license that has not expired');
  if (!v.mode) out.push('Whether you have your own vehicle');
  if (v.mode === 'own') {
    if (!v.type) out.push('Vehicle type');
    if (!v.plate) out.push('Plate number');
    if (!v.makeModel) out.push('Vehicle make and model');
    if (!v.ownership) out.push('Vehicle ownership');
  }
  if (!a.work.availability) out.push('Availability');
  for (const [k, d] of Object.entries(DOCS)) {
    if ((d.required === true || (d.required === 'own' && v.mode === 'own')) && !a.docs[k]) out.push(d.label);
  }
  return out;
}

function sniff(buf) {
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return ['image/jpeg', 'jpg'];
  if (buf.slice(0, 4).toString('hex') === '89504e47') return ['image/png', 'png'];
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return ['image/webp', 'webp'];
  if (buf.slice(0, 5).toString() === '%PDF-') return ['application/pdf', 'pdf'];
  return null;
}

/** Store one document (data URL from the browser). Replaces an older file of the same kind. */
function addDoc(a, kind, dataUrl, name) {
  if (!DOCS[kind]) throw new Error('Unknown document.');
  if (!['draft', 'needs_changes'].includes(a.status)) throw new Error('Your application is with our team. You can upload again if we ask for changes.');
  const m = String(dataUrl || '').match(/^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('Upload a photo (JPG, PNG, WebP) or a PDF.');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw new Error('The file is empty.');
  if (buf.length > MAX_DOC) throw new Error('The file is too big — keep it under 3.5 MB.');
  const t = sniff(buf);
  if (!t) throw new Error('Upload a photo (JPG, PNG, WebP) or a PDF.');
  const dir = path.join(DOC_DIR, a.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${kind}-${crypto.randomBytes(6).toString('hex')}.${t[1]}`;
  fs.writeFileSync(path.join(dir, file), buf);
  const old = a.docs[kind];
  if (old && old.file) { try { fs.unlinkSync(path.join(dir, old.file)); } catch (e) { /* already gone */ } }
  a.docs[kind] = { file, type: t[0], size: buf.length, name: str(name, 80), uploadedAt: new Date().toISOString() };
  return a.docs[kind];
}

function readDoc(a, kind) {
  const d = a.docs && a.docs[kind];
  if (!d) return null;
  const p = path.join(DOC_DIR, a.id, path.basename(d.file));
  if (!fs.existsSync(p)) return null;
  return { buf: fs.readFileSync(p), type: d.type };
}

function submit(a, { consent, ip }) {
  if (!['draft', 'needs_changes'].includes(a.status)) throw new Error('This application was already submitted.');
  const left = missing(a);
  if (left.length) throw Object.assign(new Error('Please complete: ' + left.join(', ') + '.'), { missing: left });
  if (!consent || consent.privacy !== true || consent.truthful !== true) throw new Error('Please confirm the two statements at the bottom.');
  a.consent = { privacy: true, truthful: true, at: new Date().toISOString(), ip: str(ip, 60) };
  a.status = 'submitted';
  a.submittedAt = a.consent.at;
  a.history = [...(a.history || []), { at: a.consent.at, by: 'applicant', status: 'submitted' }];
  return a;
}

function review(a, { decision, note, by }) {
  if (!['verified', 'needs_changes', 'rejected'].includes(decision)) throw new Error('Choose Verify, Ask for changes or Not approve.');
  if (!['submitted', 'needs_changes', 'verified'].includes(a.status)) throw new Error('This application is not waiting for review.');
  const text = str(note, 500);
  if (decision !== 'verified' && text.length < 5) throw new Error('Tell the applicant what to fix or why — they will see this note.');
  if (decision === 'verified') {
    const left = missing(a);
    if (left.length) throw new Error('Still missing: ' + left.join(', ') + '.');
  }
  const at = new Date().toISOString();
  a.status = decision;
  a.review = { decision, note: text, by, at };
  if (decision === 'verified') a.verifiedAt = at;
  a.history = [...(a.history || []), { at, by, status: decision, note: text }];
  return a;
}

/** What the applicant sees about bookings — honest about the current mode. */
function availability() {
  const mode = operations.mode();
  if (mode === 'EXTERNAL_ONLY') return { bookingsOpen: false, message: 'Your account is verified! KARGADA is currently expanding its driver network in your area. You will receive a notification when bookings become available.' };
  return { bookingsOpen: false, message: 'Your account is verified. Bookings for KARGADA drivers are opening in phases, starting with selected areas — we will contact you when your area is included.' };
}

function founding() {
  const f = operations.config().founding;
  if (!f.enabled) return null;
  return { standardCommissionPct: f.standardCommissionPct, introCommissionPct: f.introCommissionPct, areas: f.areas, startDate: f.startDate, endDate: f.endDate, maxParticipants: f.maxParticipants };
}

/** The applicant's own view (no internal reviewer details beyond the note). */
function applicantView(a) {
  const docs = {};
  for (const [k, d] of Object.entries(a.docs || {})) docs[k] = { name: d.name, type: d.type, size: d.size, uploadedAt: d.uploadedAt };
  return { id: a.id, status: a.status, statusLabel: STATUS[a.status], personal: a.personal, license: a.license, vehicle: a.vehicle, work: a.work, docs,
    missing: missing(a), submittedAt: a.submittedAt || null, review: a.review ? { decision: a.review.decision, note: a.review.note, at: a.review.at } : null,
    availability: a.status === 'verified' ? availability() : null, founding: founding() };
}

function adminView(a) {
  const u = store.getUser(a.userId);
  return { ...applicantView(a), email: a.email, account: u ? { id: u.id, name: u.name, email: u.email, phone: u.phone } : null,
    consent: a.consent, history: a.history || [], createdAt: a.createdAt, updatedAt: a.updatedAt,
    vehicleName: (fleet.FLEET.find((x) => x.id === a.vehicle.type) || {}).name || '', inviteId: a.inviteId || null,
    inviteLabel: a.inviteId ? (((i) => (i.name || i.label || '') + (i.contact ? ' · ' + require('./invites').mask(i.contact) : ''))(require('./invites').get(a.inviteId) || {})) : '' };
}

const config = () => ({ docs: DOCS, statuses: STATUS, licenseTypes: LICENSE_TYPES, availability: AVAILABILITY,
  vehicles: fleet.FLEET.map((v) => ({ id: v.id, name: v.name.replace(/\s*\([^)]*\)/, ''), capacityKg: v.capacityKg })),
  fees: { registration: 0, activation: 0, monthly: 0 }, founding: founding() });

module.exports = { DOCS, STATUS, blank, update, missing, addDoc, readDoc, submit, review, applicantView, adminView, config, availability };
