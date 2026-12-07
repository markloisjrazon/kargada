'use strict';
/* =====================================================================
   Every place in the Philippines, searchable offline:
   88 provinces / NCR districts, 1,642 cities & municipalities and all
   42,022 barangays (PSA PSGC boundaries; geo/ph-places.json, built by
   scripts/build-ph-places.py). Each entry has a map pin (centre point).

   Streets and landmarks are not in the official lists; those still come
   from OpenStreetMap through /api/geocode.
   ===================================================================== */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'geo', 'ph-places.json');

// Ways people type things → the words used in the official names.
const SYNONYMS = {
  sto: 'santo', sta: 'santa', sto_: 'santo', pob: 'poblacion', gen: 'general', hen: 'heneral',
  mt: 'mount', st: 'saint', ft: 'fort', bgy: '', brgy: '', bry: '', barangay: '', brg: '', no: '',
  city: 'city', mla: 'manila', qc: 'quezon city', bgc: 'fort bonifacio', ncr: 'metro manila',
  mm: 'metro manila', cdo: 'cagayan de oro', gensan: 'general santos'
};

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // ñ → n, é → e
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(s) {
  const out = [];
  for (const t of norm(s).split(' ')) {
    if (!t) continue;
    const syn = SYNONYMS[t];
    if (syn === '') continue;
    if (syn) out.push(...syn.split(' ')); else out.push(t);
  }
  return out;
}

/** "City of San Fernando" → "San Fernando City"; NCR districts → "Metro Manila". */
function niceMuni(name) {
  const m = /^City of (.+)$/i.exec(name);
  return m ? m[1] + ' City' : name;
}
function niceProv(name) {
  if (/^NCR\b/i.test(name)) return 'Metro Manila';
  return name.replace(/\s*\(Not a Province\)\s*$/i, '').replace(/^City of (.+)$/i, '$1 City');
}
function niceBgy(name) {
  return name.replace(/^B(?:g|r)y\.?\s*No\.?\s*/i, 'Barangay ').replace(/\bPob\.$/, 'Poblacion');
}

let entries = null;

function load() {
  if (entries) return entries;
  entries = [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (err) {
    console.warn('[phplaces] gazetteer not available:', err.message);
    return entries;
  }
  const provs = data.provinces.map(([name, region, lat, lng]) => ({ name: niceProv(name), raw: name, region, lat, lng }));
  const munis = data.munis.map(([name, p, lat, lng]) => ({ name: niceMuni(name), raw: name, prov: provs[p], lat, lng }));

  const add = (kind, name, parts, lat, lng, extra) => {
    if (lat == null || lng == null) return;
    const label = [name, ...parts].filter(Boolean).join(', ');
    const own = tokens(name);
    entries.push({
      kind, name, label, lat, lng, ...extra,
      own,                                   // the place's own name words
      all: new Set([...own, ...tokens(parts.join(' '))]),
      ownStr: own.join(' ')
    });
  };

  const seenProv = new Set();
  for (const p of provs) {
    if (seenProv.has(p.name)) continue;      // the 4 NCR districts → one "Metro Manila"
    seenProv.add(p.name);
    add('province', p.name, [p.region === p.name ? '' : p.region], p.lat, p.lng);
  }
  for (const m of munis) {
    const prov = m.prov.name === m.name ? '' : m.prov.name;
    add(/city/i.test(m.raw) ? 'city' : 'municipality', m.name, [prov], m.lat, m.lng,
      { alias: tokens(m.raw), provRaw: m.prov.raw });  // also match "City of …"
  }
  for (const [name, mi, lat, lng, code, sub] of data.barangays) {
    const m = munis[mi];
    const prov = m.prov.name === m.name ? '' : m.prov.name;
    add(sub ? 'district' : 'barangay', niceBgy(name), [m.name, prov], lat, lng,
      { psgc: code, alias: tokens(name), inCity: /city/i.test(m.raw), provRaw: m.prov.raw, muni: m.name, provName: m.prov.name });
  }
  console.log('[phplaces] loaded', entries.length, 'places');
  return entries;
}

const KIND_RANK = { city: 0, municipality: 1, province: 2, district: 2, barangay: 3 };
const KIND_LABEL = { city: 'City', municipality: 'Municipality', province: 'Province', district: 'District', barangay: 'Barangay' };

function km(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180;
  const x = (bLng - aLng) * r * Math.cos(((aLat + bLat) / 2) * r);
  const y = (bLat - aLat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}

/**
 * Every query word must start one of the place's words (its own name or the
 * city/province it sits in). Matches on the place's own name rank first.
 */
function search(query, limit = 8, near) {
  const q = tokens(query);
  if (!q.length) return [];
  const list = load();
  const words = (e) => (e.alias ? new Set([...e.all, ...e.alias]) : e.all);
  const scored = [];
  for (const e of list) {
    const pool = words(e);
    let ok = true;
    let ownHits = 0;
    for (const t of q) {
      let hit = false;
      for (const w of pool) { if (w.startsWith(t)) { hit = true; break; } }
      if (!hit) { ok = false; break; }
      if (e.own.some((w) => w.startsWith(t)) || (e.alias && e.alias.some((w) => w.startsWith(t)))) ownHits++;
    }
    if (!ok || !ownHits) continue;
    const joined = q.join(' ');
    let score = ownHits * 10;
    if (e.ownStr === joined) score += 40;                 // exact name
    else if (e.kind === 'city' && e.ownStr === joined + ' city') score += 42;   // "bacolod" → Bacolod City
    else if (e.ownStr.startsWith(joined)) score += 25;    // name starts with what was typed
    else if (e.own[0] && e.own[0].startsWith(q[0])) score += 12;
    score -= KIND_RANK[e.kind] * 3;
    score -= e.own.length * 0.5;
    if (e.inCity) score += 1.5;                           // tie-break toward city barangays
    if (e.kind === 'district') score += 6;                // Manila's Tondo, Ermita, Malate…
    if (near && Number.isFinite(near.lat) && Number.isFinite(near.lng)) {
      const d = km(near.lat, near.lng, e.lat, e.lng);
      score += Math.max(0, 14 - Math.log2(1 + d) * 2);    // nearby places first (≈14 pts at 0 km, 0 at ~120 km)
    }
    scored.push([score, e]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].label.length - b[1].label.length);
  return scored.slice(0, limit).map(([, e]) => ({
    label: e.label + ', Philippines',
    name: e.name,
    region: KIND_LABEL[e.kind] + ' · ' + e.label.split(', ').slice(1).join(', '),
    lat: e.lat,
    lng: e.lng,
    kind: e.kind,
    psgc: e.psgc || null,
    source: 'psgc'
  }));
}

/** The barangay whose centre is closest to a point (used when a pin is dragged). */
function nearest(lat, lng) {
  let best = null, bestD = Infinity;
  for (const box of [0.2, 0.7]) {            // widen once for remote points
    for (const e of load()) {
      if (e.kind !== 'barangay' && e.kind !== 'district') continue;
      if (Math.abs(e.lat - lat) > box || Math.abs(e.lng - lng) > box) continue;
      const d = km(lat, lng, e.lat, e.lng);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) break;
  }
  return best ? { name: best.name, label: best.label + ', Philippines', km: bestD,
    province: best.provRaw || null, provinceName: best.provName || null, town: best.muni || null } : null;
}

module.exports = { search, nearest, load, count: () => load().length };
