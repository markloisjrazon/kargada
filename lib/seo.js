'use strict';
/* =====================================================================
   Public, search-engine-facing pages: the homepage visitors (and Google)
   see before logging in, a few service pages, robots.txt and sitemap.xml.

   Everything here is true to what KARGADA actually offers — vehicles come
   straight from the fleet list, so the pages can never advertise a truck
   the app doesn't book. Prices are not printed: the app quotes them live.
   ===================================================================== */
const fleet = require('./fleet');
const { company } = require('./company');

const SITE = () => String(process.env.PUBLIC_URL || 'https://kargadaph.com').replace(/\/+$/, '');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const UPDATED = '2026-12-11';

/* ------------------------------------------------------------ content --- */

const HOME_FAQ = [
  ['What is KARGADA?', 'KARGADA is a Philippine online booking platform for trucks and vans. You enter the pick-up and drop-off, choose a vehicle, see the price right away, and track your cargo live until it is delivered.'],
  ['How much does it cost to rent a truck?', 'The price depends on the vehicle and the distance. Enter your pick-up and drop-off in the app and you get the full, VAT-inclusive price before you book, with no hidden charges.'],
  ['What vehicles can I book?', 'From a sedan or MPV for small parcels, to L300 vans, closed vans, open trucks, 6-wheeler trucks and wing vans up to 40 ft (28 tons) for big cargo.'],
  ['Can I track my cargo?', 'Yes. Every booking has a live tracking page with the truck on the map, the driver and plate number, and each step from pick-up to delivery. Updates also arrive by email and in the app.'],
  ['Do you deliver to Visayas and Mindanao?', 'Yes. Interisland trucking by RORO ferry is door to door between Luzon, Visayas and Mindanao, with one all-in price per truck that includes the ferry, tolls and port fees.'],
  ['Can I book for lipat-bahay (house moving)?', 'Yes. Choose a closed van or truck, add helpers, and schedule the pick-up time that suits you.'],
  ['How is KARGADA different from other delivery and trucking apps?', 'KARGADA focuses on cargo and trucking: city deliveries, heavy trucks up to 40 ft wing vans, and interisland trucking in one app, with an instant all-in price, live tracking and a Filipino support team.'],
  ['How do I pay?', 'Pay by bank transfer or in cash. Approved business accounts can be billed after the trip, and every booking comes with a receipt you can print.']
];

const PAGES = {
  '/': {
    title: 'KARGADA — Book Trucks & Vans in the Philippines | Trucking & Cargo Delivery',
    desc: 'Book a truck or van in minutes. Instant price, live cargo tracking, trucking services across Luzon, Visayas and Mindanao — from L300 vans to 40 ft wing vans.',
    h1: 'Trucking and cargo delivery, booked in minutes',
    lead: 'Book a truck or van anywhere in the Philippines. Set your pick-up and drop-off, pick a vehicle, and get an instant all-in price. Track your cargo live until it arrives.',
    kicker: 'Philippine logistics platform',
    home: true,
    faq: HOME_FAQ
  },
  '/trucking': {
    title: 'Truck for Hire & Trucking Services Philippines — KARGADA',
    desc: 'Truck rental and trucking services in the Philippines: closed vans, open trucks, 6-wheeler and wing vans. Instant price, scheduled or same-day pick-up, live tracking.',
    h1: 'Truck for hire and trucking services',
    kicker: 'Trucking · Cargo · Delivery',
    lead: 'Need a truck today or on a set date? Book closed vans, open trucks, 6-wheeler trucks and wing vans with a driver and helper. You see the full price before you book.',
    points: [
      ['Every truck size', 'From a 1-ton L300 to 12-ton and 28-ton wing vans for pallets, construction materials and bulk cargo.'],
      ['Multiple drop-offs', 'Add several stops in one booking — ideal for deliveries to branches, stores and project sites.'],
      ['Scheduled or ASAP', 'Book for right now or pick a date and time. You get a reminder before pick-up.'],
      ['Business ready', 'Invoices, booking history and one account for your whole team.']
    ],
    faq: [
      ['How do I book a truck?', 'Enter the pick-up and drop-off, choose the truck, add helpers if needed, and confirm. A driver is assigned and you can track the truck live.'],
      ['What is the biggest truck I can book?', 'A 40 ft wing van that carries up to 28 tons.'],
      ['Is there a helper?', 'Most vans and trucks come with one helper. You can add extra helpers in the app.']
    ]
  },
  '/interisland-trucking': {
    title: 'Interisland Trucking by RORO — Luzon, Visayas, Mindanao | KARGADA',
    desc: 'Door-to-door interisland trucking by RORO ferry between Luzon, Visayas and Mindanao. One all-in price per truck including ferry, tolls and port fees.',
    h1: 'Interisland trucking by RORO ferry',
    kicker: 'Luzon ⇄ Visayas ⇄ Mindanao',
    lead: 'Ship a full truck of cargo door to door between islands — Manila to Cebu, Davao, Cagayan de Oro, Tacloban, Mindoro and more. One fixed all-in price per truck.',
    points: [
      ['Door to door', 'The same truck picks up at your warehouse and delivers to the receiver — no transfers at the port.'],
      ['All-in price', 'RORO ferry, tolls and port and terminal fees are included in the price you see.'],
      ['Van to wing van', 'L300 vans, closed vans, 6-wheeler trucks and wing vans.'],
      ['Tracked trip', 'Follow each step of the trip and get updates by email and in the app.']
    ],
    faq: [
      ['Which routes do you cover?', 'Any pick-up and drop-off on different islands, including Metro Manila to Cebu, Davao, Cagayan de Oro, Tacloban and Oriental Mindoro, and Cebu to Manila, Bacolod and Dumaguete.'],
      ['Is the RORO ferry fee included?', 'Yes. The price per truck includes the ferry, tolls and port and terminal fees.']
    ]
  },
  '/lipat-bahay': {
    title: 'Lipat-Bahay & House Moving Truck Philippines — KARGADA',
    desc: 'Lipat-bahay made easy: book a closed van or truck with helpers for house or office moving. Instant price, scheduled pick-up and live tracking.',
    h1: 'Lipat-bahay and house moving',
    kicker: 'Moving · Lipat-bahay · Office moving',
    lead: 'Moving house, condo or office? Book a closed van or truck with helpers, choose your moving date, and track the truck on the way to your new place.',
    points: [
      ['Right-size truck', 'Light van for a studio, closed van or 6-wheeler for a full house.'],
      ['Helpers included', 'Add extra helpers for heavy furniture and appliances.'],
      ['Your schedule', 'Pick the date and time; you get a reminder before the truck arrives.'],
      ['Safe and tracked', 'See the driver, plate number and the truck on the map the whole trip.']
    ],
    faq: [
      ['What truck do I need for lipat-bahay?', 'A light van or L300 for a room or studio, a closed van 4W for a small house, and a closed van 6W or 6-wheeler truck for a full house.'],
      ['Can I move to another province?', 'Yes — anywhere in Luzon by road, and to Visayas or Mindanao with interisland trucking.']
    ]
  }
};

/* ------------------------------------------------------------- layout --- */

function jsonLd(path, p) {
  const c = company();
  const site = SITE();
  const org = {
    '@type': 'Organization', '@id': site + '/#org', name: 'KARGADA', alternateName: ['Kargada PH', 'kargadaph'],
    legalName: c.registeredName, url: site + '/', logo: { '@type': 'ImageObject', url: site + '/brand/kargada-icon-512.png', width: 512, height: 512 },
    email: c.email, areaServed: { '@type': 'Country', name: 'Philippines' },
    address: { '@type': 'PostalAddress', addressLocality: 'San Simon', addressRegion: 'Pampanga', addressCountry: 'PH' }
  };
  const graph = [org];
  if (p.home) graph.push({ '@type': 'WebSite', '@id': site + '/#website', name: 'KARGADA', alternateName: 'kargadaph', url: site + '/', publisher: { '@id': site + '/#org' }, inLanguage: 'en-PH' });
  graph.push({ '@type': 'Service', name: p.h1, serviceType: p.kicker, description: p.desc, provider: { '@id': site + '/#org' },
    areaServed: { '@type': 'Country', name: 'Philippines' }, url: site + (path === '/' ? '/' : path) });
  if (p.faq && p.faq.length) graph.push({ '@type': 'FAQPage', mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  if (!p.home) graph.push({ '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'KARGADA', item: site + '/' },
    { '@type': 'ListItem', position: 2, name: p.h1, item: site + path }] });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

function head(path, p) {
  const site = SITE();
  const url = site + (path === '/' ? '/' : path);
  return `<!DOCTYPE html>
<html lang="en-PH">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.desc)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#1f51ff">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/brand/kargada-icon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/kargada-icon-96.png" type="image/png" sizes="96x96">
<link rel="icon" href="/brand/kargada-icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="KARGADA">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${site}/img/kargada-fleet-hero.webp">
<meta property="og:locale" content="en_PH">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${jsonLd(path, p)}</script>
<style>${CSS}</style>
</head>`;
}

const NAV = [['/fleet', 'Our fleet'], ['/trucking', 'Trucking'], ['/interisland-trucking', 'Interisland'], ['/lipat-bahay', 'Lipat-bahay']];

function header(path) {
  return `<header class="s-top"><div class="s-wrap s-top-in">
  <a class="s-brand" href="/" aria-label="KARGADA home"><img src="/brand/kargada-icon.svg" alt="" width="34" height="34"><span>KARGADA</span></a>
  <nav class="s-nav">${NAV.map(([h, t]) => `<a href="${h}"${h === path ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
  <div class="s-cta"><a class="s-link" href="/login">Log in</a><a class="s-btn" href="/signup">Book now</a></div>
</div></header>`;
}

function vehicles() {
  const cards = fleet.FLEET.map((v) => `<li class="s-veh"><img src="/img/vehicles/${v.id}.webp" srcset="/img/vehicles/${v.id}.webp 480w, /img/vehicles/${v.id}@2x.webp 960w" sizes="260px" width="480" height="300" alt="${esc(v.name)}" loading="lazy" decoding="async"><b>${esc(v.name)}</b><span>Up to ${v.capacityKg >= 1000 ? (v.capacityKg / 1000).toLocaleString('en-PH') + (v.capacityKg === 1000 ? ' ton' : ' tons') : v.capacityKg + ' kg'}${v.dimensions ? ' · ' + esc(v.dimensions) : ''}</span></li>`).join('');
  return `<section class="s-sec"><div class="s-wrap">
  <h2>Vehicles you can book</h2>
  <p class="s-sub">From small parcels to full truckloads — every vehicle comes with a professional driver.</p>
  <ul class="s-vehs">${cards}</ul>
  <p class="f-more"><a class="s-btn-ghost" href="/fleet">See the full fleet →</a></p>
</div></section>`;
}

function faq(list) {
  if (!list || !list.length) return '';
  return `<section class="s-sec s-alt"><div class="s-wrap s-narrow">
  <h2>Frequently asked questions</h2>
  ${list.map(([q, a]) => `<details class="s-faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
</div></section>`;
}

function footer() {
  const c = company();
  return `<footer class="s-foot"><div class="s-wrap s-foot-in">
  <div><a class="s-brand" href="/"><img src="/brand/kargada-icon.svg" alt="" width="28" height="28"><span>KARGADA</span></a>
  <p>Online trucking and cargo booking across the Philippines.</p>
  <p class="s-small">${esc(c.businessName)} is a brand of ${esc(c.registeredName)} (${esc(c.entityType)}, DTI BN No. ${esc(c.dtiNo)}) · ${esc(c.address)}</p></div>
  <div class="s-foot-links">
    <b>Services</b>${NAV.map(([h, t]) => `<a href="${h}">${t === 'Interisland' ? 'Interisland trucking' : t}</a>`).join('')}<a href="/signup">Book a truck</a>
  </div>
  <div class="s-foot-links">
    <b>Company</b><a href="mailto:${esc(c.email)}">${esc(c.email)}</a><a href="/terms">Terms of Service</a><a href="/terms-of-carriage">Terms of Carriage</a><a href="/privacy">Privacy Notice</a><a href="/bir-registration">Business registration</a>
  </div>
</div><div class="s-wrap s-copy">© ${new Date().getFullYear()} KARGADA · kargadaph.com</div></footer>`;
}

const STEPS = [['1', 'Set pick-up and drop-off', 'Type the addresses or pin them on the map. Add more stops if you need.'],
  ['2', 'Choose a vehicle', 'See every vehicle with its capacity and the all-in price, VAT included.'],
  ['3', 'Track until delivered', 'A driver is assigned. Follow the truck live and get updates by email and in the app.']];

const FLEET_PAGE = {
  title: 'Our Fleet — Sedans, Vans and Trucks for Hire | KARGADA',
  desc: 'See the KARGADA fleet: Toyota Vios, Innova, Fortuner, Hiace and Hilux, Mitsubishi L300, Isuzu closed vans, open trucks, wing vans and 40 ft container trucks.',
  h1: 'Our fleet', kicker: 'Sedans · Vans · Trucks · Wing vans'
};
// Photos and example models for each vehicle type (the app books by type; the model shown is a typical unit).
const MODELS = {
  sedan: [['sedan', 'Toyota Vios']], mpv_suv: [['mpv', 'Toyota Innova'], ['mpv_suv', 'Toyota Fortuner']], light_van: [['light_van', 'Toyota Hiace']],
  small_pickup: [['small_pickup', 'Toyota Hilux']], l300_van: [['l300_van', 'Mitsubishi L300']], closed_van_4w: [['closed_van_4w', 'Isuzu N-Series']],
  closed_van_6w: [['closed_van_6w', 'Isuzu N-Series']], open_truck_10: [['open_truck_10', 'Isuzu open truck']], open_truck_21: [['open_truck_21', 'Isuzu Forward open truck']],
  fwd_truck_6w: [['fwd_truck_6w', 'Isuzu Forward wing van']], wing_van_32: [['wing_van_32', 'Isuzu GIGA wing van']], wing_van_40: [['wing_van_40', 'Isuzu GIGA with 40 ft container']]
};
function renderFleet() {
  const p = FLEET_PAGE;
  const cap = (kg) => kg >= 1000 ? (kg / 1000).toLocaleString('en-PH') + (kg === 1000 ? ' ton' : ' tons') : kg + ' kg';
  const pic = (id, alt) => `<img src="/img/vehicles/${id}.webp" srcset="/img/vehicles/${id}.webp 480w, /img/vehicles/${id}@2x.webp 960w" sizes="(max-width: 700px) 90vw, 360px" width="480" height="300" alt="${esc(alt)}" decoding="async">`;
  const cards = fleet.FLEET.map((v) => {
    const ms = MODELS[v.id] || [[v.id, v.name]];
    const name = v.name.replace(/\s*\([^)]*\)/g, '');
    return `<li class="f-card${ms.length > 1 ? ' f-wide' : ''}">
      <div class="f-pics">${ms.map(([img, model]) => `<figure>${pic(img, 'KARGADA ' + name + ' — ' + model)}<figcaption>${esc(model)}</figcaption></figure>`).join('')}</div>
      <div class="f-info"><b>${esc(name)}</b><span>Up to ${cap(v.capacityKg)}${v.dimensions ? ' · ' + esc(v.dimensions) : ''}</span>${v.blurb ? `<p>${esc(v.blurb)}</p>` : ''}</div>
    </li>`;
  }).join('');
  return `${head('/fleet', p)}
<body>
${header('/fleet')}
<main>
<section class="s-hero f-hero"><div class="s-wrap s-hero-in">
  <div class="s-hero-txt"><p class="s-kicker">${esc(p.kicker)}</p><h1>The KARGADA fleet</h1>
    <p class="s-lead">From a Toyota Vios for documents to a 40 ft container truck for full loads — every vehicle in KARGADA livery, with a professional driver.</p>
    <div class="s-hero-cta"><a class="s-btn s-btn-lg" href="/signup">Book a vehicle</a><a class="s-btn-ghost" href="/login">I have an account</a></div></div>
  <figure class="s-hero-art"><img src="/img/kargada-fleet-hero.webp" srcset="/img/kargada-fleet-hero-800.webp 800w, /img/kargada-fleet-hero.webp 1254w" sizes="(max-width: 900px) 92vw, 540px" width="1254" height="1254" alt="The KARGADA fleet" fetchpriority="high"></figure>
</div></section>
<section class="s-sec"><div class="s-wrap"><h2>Every vehicle you can book</h2><p class="s-sub">Pictures show a typical unit for each type; the vehicle assigned to your trip may be a similar model.</p>
  <ul class="f-grid">${cards}</ul></div></section>
<section class="s-band"><div class="s-wrap s-band-in"><div><h2>Ready to move your cargo?</h2><p>Create a free account and get your price in under a minute.</p></div><a class="s-btn s-btn-lg s-btn-w" href="/signup">Book a truck</a></div></section>
</main>
${footer()}
</body></html>`;
}

/** "Drive with KARGADA" — recruitment page. Honest about the current stage: free to join, no promised bookings or earnings. */
function renderDrive({ open = false, founding = null } = {}) {
  const p = { title: 'Drive with KARGADA — Free Driver Partner Registration | KARGADA',
    desc: 'Join the KARGADA driver partner network. Free registration — no activation or membership fees. Bring your van or truck and apply online.',
    h1: 'Drive with KARGADA', kicker: 'Driver partners · Free to join' };
  const cta = open ? '<a class="s-btn s-btn-lg" href="/drive/apply">Apply now — it\'s free</a>' : '<span class="s-btn s-btn-lg d-off">Applications open soon</span>';
  const steps = [['1', 'Create your account', 'Sign up with your mobile number or Google — the same KARGADA account customers use.'],
    ['2', 'Fill in your profile', "Your driver's license, your vehicle (if you have one), where and when you can drive."],
    ['3', 'Upload documents', "License (front and back), NBI or police clearance, a photo of you — and the OR/CR and a photo if you bring a vehicle."],
    ['4', 'Get verified', 'Our team checks everything and lets you know. You can follow your application status online.']];
  const faq = [
    ['How much does it cost to join?', 'Nothing. Registration, activation and membership are free. KARGADA never asks drivers for a joining fee.'],
    ['When will I get bookings?', 'KARGADA is building its driver network now and opens bookings to verified driver partners in phases, area by area. We will notify you when bookings become available in your area. We cannot promise a number of bookings or earnings.'],
    ['What vehicles can I register?', 'From vans and pickups to closed vans, open trucks and wing vans. You can also apply without a vehicle as a professional driver.'],
    ["What license do I need?", "A valid Philippine driver's license. Most cargo vehicles need a Professional license with the right restriction codes for the vehicle."],
    ['How is my data protected?', 'Your documents are stored privately and are only seen by the KARGADA team for verification, under the Data Privacy Act of 2012 (RA 10173). See our Privacy Notice.']];
  const fp = founding ? `<section class="s-sec s-alt"><div class="s-wrap s-narrow"><h2>Founding driver programme</h2>
    <p class="s-sub">Early verified drivers${founding.areas.length ? ' in ' + esc(founding.areas.join(', ')) : ''} may qualify for an introductory commission of <b>${founding.introCommissionPct}%</b> (standard ${founding.standardCommissionPct}%)${founding.endDate ? ' until ' + esc(founding.endDate) : ''}, for up to ${founding.maxParticipants} drivers. Terms are confirmed when you are verified.</p></div></section>` : '';
  return `${head('/drive', p)}
<body>
${header('/drive')}
<main>
<section class="s-hero"><div class="s-wrap s-hero-in">
  <div class="s-hero-txt"><p class="s-kicker">${esc(p.kicker)}</p><h1>Drive with KARGADA</h1>
    <p class="s-lead">Join the KARGADA driver partner network. Registration is free — no activation or membership fees, ever. Drivers keep 100% of tips.</p>
    <div class="s-hero-cta">${cta}<a class="s-btn-ghost" href="/drive/apply">Check my application</a></div>
    <ul class="s-trust"><li>Free registration</li><li>No membership fee</li><li>Status tracked online</li></ul></div>
  <figure class="s-hero-art"><img src="/img/kargada-fleet-hero.webp" srcset="/img/kargada-fleet-hero-800.webp 800w, /img/kargada-fleet-hero.webp 1254w" sizes="(max-width: 900px) 92vw, 540px" width="1254" height="1254" alt="KARGADA vehicles" fetchpriority="high"></figure>
</div></section>
<section class="s-sec"><div class="s-wrap"><h2>How to apply</h2>
  <ol class="s-steps d-steps">${steps.map(([n, t, d]) => `<li><span class="s-num">${n}</span><b>${t}</b><p>${d}</p></li>`).join('')}</ol>
  <p class="d-note">Where we are today: KARGADA fulfils most bookings through trucking partners while we grow our own driver network. Verified driver partners are invited to bookings in phases, area by area — we will tell you honestly when bookings are available where you drive.</p>
</div></section>
${fp}
${faq.length ? `<section class="s-sec s-alt"><div class="s-wrap s-narrow"><h2>Questions drivers ask</h2>${faq.map(([q, a]) => `<details class="s-faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></section>` : ''}
<section class="s-band"><div class="s-wrap s-band-in"><div><h2>Ready to join?</h2><p>It takes about 10 minutes. Have your license and clearance ready.</p></div>${open ? '<a class="s-btn s-btn-lg s-btn-w" href="/drive/apply">Apply now</a>' : '<span class="s-btn s-btn-lg s-btn-w d-off">Opening soon</span>'}</div></section>
</main>
${footer()}
</body></html>`;
}

function render(path) {
  if (path === '/fleet') return renderFleet();
  const p = PAGES[path];
  if (!p) return null;
  const hero = `<section class="s-hero"><div class="s-wrap s-hero-in">
  <div class="s-hero-txt">
    <p class="s-kicker">${esc(p.kicker)}</p>
    <h1>${esc(p.h1)}</h1>
    <p class="s-lead">${esc(p.lead)}</p>
    <div class="s-hero-cta"><a class="s-btn s-btn-lg" href="/signup">Get an instant price</a><a class="s-btn-ghost" href="/login">I have an account</a></div>
    <ul class="s-trust"><li>Instant all-in price</li><li>Live cargo tracking</li><li>Luzon · Visayas · Mindanao</li></ul>
  </div>
  <figure class="s-hero-art"><img src="/img/kargada-fleet-hero.webp" srcset="/img/kargada-fleet-hero-800.webp 800w, /img/kargada-fleet-hero.webp 1254w" sizes="(max-width: 900px) 92vw, 540px" width="1254" height="1254" alt="The KARGADA fleet: sedan, MPV, SUV, van and trucks in KARGADA livery" fetchpriority="high"></figure>
</div></section>`;
  const how = `<section class="s-sec"><div class="s-wrap">
  <h2>How it works</h2>
  <ol class="s-steps">${STEPS.map(([n, t, d]) => `<li><span class="s-num">${n}</span><b>${t}</b><p>${d}</p></li>`).join('')}</ol>
</div></section>`;
  const points = p.points ? `<section class="s-sec s-alt"><div class="s-wrap">
  <h2>Why book with KARGADA</h2>
  <ul class="s-points">${p.points.map(([t, d]) => `<li><b>${esc(t)}</b><p>${esc(d)}</p></li>`).join('')}</ul>
</div></section>` : `<section class="s-sec s-alt"><div class="s-wrap">
  <h2>One platform for every kind of cargo</h2>
  <ul class="s-points s-links">
    <li><a href="/trucking"><b>Trucking &amp; truck for hire →</b><p>Closed vans, open trucks, 6-wheelers and wing vans for business and project cargo.</p></a></li>
    <li><a href="/interisland-trucking"><b>Interisland trucking →</b><p>Door to door by RORO ferry between Luzon, Visayas and Mindanao.</p></a></li>
    <li><a href="/lipat-bahay"><b>Lipat-bahay →</b><p>House and office moving with helpers and a schedule that fits you.</p></a></li>
    <li><a href="/signup"><b>Same-day deliveries →</b><p>Sedans, MPVs and vans for parcels, stocks and online-shop orders.</p></a></li>
  </ul>
</div></section>`;
  const cta = `<section class="s-band"><div class="s-wrap s-band-in"><div><h2>Ready to move your cargo?</h2><p>Create a free account and get your price in under a minute.</p></div><a class="s-btn s-btn-lg s-btn-w" href="/signup">Book a truck</a></div></section>`;
  return `${head(path, p)}
<body>
${header(path)}
<main>${hero}${how}${points}${vehicles()}${faq(p.faq)}${cta}</main>
${footer()}
</body></html>`;
}

/* --------------------------------------------------- robots + sitemap --- */

function robots() {
  return `User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /track/
Disallow: /d/
Disallow: /s/
Disallow: /finding/
Disallow: /invoice/
Disallow: /auth/
Disallow: /driver/
Disallow: /drive/apply

Sitemap: ${SITE()}/sitemap.xml
`;
}

function sitemap() {
  const urls = [['/', '1.0', 'weekly'], ['/fleet', '0.9', 'monthly'], ['/trucking', '0.9', 'monthly'], ['/interisland-trucking', '0.9', 'monthly'], ['/lipat-bahay', '0.8', 'monthly'],
    ['/signup', '0.6', 'yearly'], ['/terms', '0.3', 'yearly'], ['/terms-of-carriage', '0.3', 'yearly'], ['/privacy', '0.3', 'yearly'], ['/bir-registration', '0.3', 'yearly']];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, pr, f]) => `  <url><loc>${SITE()}${u}</loc><lastmod>${UPDATED}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n')}
</urlset>
`;
}

/* ---------------------------------------------------------------- css --- */
const CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:16px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2329;background:#fff}
a{color:#1f51ff}h1,h2{line-height:1.2;margin:0 0 12px}h2{font-size:clamp(24px,3vw,32px)}
.s-wrap{max-width:1160px;margin:0 auto;padding:0 20px}.s-narrow{max-width:820px}
.s-top{position:sticky;top:0;z-index:5;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);border-bottom:1px solid #eceef2}
.s-top-in{display:flex;align-items:center;gap:20px;height:66px}
.s-brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:#1f2329;font-weight:800;letter-spacing:.08em;font-size:19px}
.s-nav{display:flex;gap:22px;margin-left:12px}.s-nav a{color:#4b5563;text-decoration:none;font-weight:600;font-size:15px}.s-nav a:hover,.s-nav a[aria-current]{color:#1f51ff}
.s-cta{margin-left:auto;display:flex;align-items:center;gap:14px}.s-link{color:#1f2329;text-decoration:none;font-weight:600}
.s-btn{display:inline-block;background:#1f51ff;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:10px;white-space:nowrap}
.s-btn:hover{background:#1238d6}.s-btn-lg{padding:15px 26px;font-size:17px;border-radius:12px}
.s-btn-ghost{display:inline-block;padding:15px 18px;font-weight:700;text-decoration:none;color:#1f2329}
.s-hero{background:radial-gradient(1200px 500px at 85% -10%,#dfe7ff 0,transparent 60%),linear-gradient(180deg,#f5f7ff,#fff);padding:64px 0 56px}
.s-hero-in{display:grid;grid-template-columns:1.15fr .85fr;gap:48px;align-items:center}
.s-kicker{color:#1f51ff;font-weight:700;text-transform:uppercase;letter-spacing:.08em;font-size:13px;margin:0 0 10px}
.s-hero h1{font-size:clamp(34px,5vw,56px);letter-spacing:-.02em}
.s-lead{font-size:19px;color:#4b5563;max-width:600px;margin:0 0 26px}
.s-hero-cta{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.s-trust{list-style:none;padding:0;margin:26px 0 0;display:flex;flex-wrap:wrap;gap:10px 22px;color:#4b5563;font-weight:600;font-size:14px}
.s-trust li:before{content:'✓';color:#18a058;font-weight:800;margin-right:6px}
.s-hero-art{margin:0;border-radius:24px;overflow:hidden;box-shadow:0 30px 70px rgba(11,20,53,.35);aspect-ratio:1/1;background:#0b1435}.s-hero-art img{display:block;width:100%;height:100%;object-fit:cover}
.s-hero-card{background:#fff;border:1px solid #e6e8ec;border-radius:20px;box-shadow:0 24px 60px rgba(22,49,216,.14);padding:22px}
.s-card-top{display:flex;align-items:center;gap:8px;font-weight:700}.s-dot{width:10px;height:10px;border-radius:50%;background:#1f51ff;box-shadow:0 0 0 5px #e3e9ff}
.s-ref{margin-left:auto;color:#8a919c;font-size:13px;font-weight:600}
.s-track{display:flex;gap:6px;margin:20px 0 6px}.s-track i{flex:1;height:6px;border-radius:6px;background:#e6e8ec}.s-track i.on{background:#18a058}.s-track i.cur{background:#1f51ff}
.s-track-l{display:flex;justify-content:space-between;font-size:11px;color:#8a919c;font-weight:600}
.s-route{display:grid;gap:12px;margin:20px 0;padding:14px;background:#f6f8fb;border-radius:12px}.s-route small{display:block;color:#8a919c;font-size:12px}
.s-card-foot{display:flex;justify-content:space-between;color:#4b5563;font-size:14px}.s-card-foot b{color:#1f51ff}
.s-sec{padding:64px 0}.s-alt{background:#f6f8fb}.s-sub{color:#4b5563;margin:0 0 26px}
.s-steps,.s-points,.s-vehs{list-style:none;padding:0;margin:26px 0 0;display:grid;gap:16px}
.s-steps{grid-template-columns:repeat(3,1fr)}.s-steps li,.s-points li{background:#fff;border:1px solid #e6e8ec;border-radius:16px;padding:22px}
.s-steps p,.s-points p{margin:6px 0 0;color:#4b5563}.s-num{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#1f51ff;color:#fff;font-weight:800;margin-bottom:10px}
.s-steps b,.s-points b{display:block;font-size:18px}
.s-points{grid-template-columns:repeat(4,1fr)}.s-links a{text-decoration:none;color:inherit;display:block}.s-links li:hover{border-color:#1f51ff}
.s-vehs{grid-template-columns:repeat(4,1fr)}.s-veh{border:1px solid #e6e8ec;border-radius:16px;padding:12px 16px 16px;background:#fff;transition:transform .2s,box-shadow .2s}.s-veh:hover{transform:translateY(-3px);box-shadow:0 14px 30px rgba(15,23,48,.1)}.s-veh img{display:block;width:100%;height:auto;aspect-ratio:8/5;object-fit:contain;margin-bottom:8px}.s-veh b{display:block}.s-veh span{color:#4b5563;font-size:14px}
.s-faq{background:#fff;border:1px solid #e6e8ec;border-radius:12px;padding:16px 18px;margin:10px 0}.s-faq summary{font-weight:700;cursor:pointer}.s-faq p{margin:10px 0 0;color:#4b5563}
.s-band{background:linear-gradient(135deg,#1f51ff,#1238d6);color:#fff;padding:52px 0}.s-band-in{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap}.s-band p{margin:0;color:#dbe4ff}
.s-btn-w{background:#fff;color:#1f51ff}.s-btn-w:hover{background:#eef2ff}
.s-foot{background:#0f1730;color:#c9d1e6;padding:48px 0 20px;font-size:14px}.s-foot .s-brand{color:#fff}
.s-foot-in{display:grid;grid-template-columns:2fr 1fr 1fr;gap:32px}.s-foot-links{display:grid;gap:8px;align-content:start}.s-foot-links b{color:#fff}.s-foot a{color:#c9d1e6;text-decoration:none}.s-foot a:hover{color:#fff}
.s-small{font-size:12px;color:#8e98b3}.s-copy{border-top:1px solid #222c4a;margin-top:32px;padding-top:16px;font-size:12px;color:#8e98b3}
.f-grid{list-style:none;padding:0;margin:26px 0 0;display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.f-card{background:#fff;border:1px solid #e6e8ec;border-radius:20px;overflow:hidden;display:flex;flex-direction:column;transition:transform .2s,box-shadow .2s}
.f-card:hover{transform:translateY(-4px);box-shadow:0 20px 44px rgba(15,23,48,.12)}
.f-wide{grid-column:span 2}
.f-pics{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:radial-gradient(400px 200px at 50% 90%,#e6edff,#f6f8fc)}
.f-pics figure{margin:0;padding:18px 16px 10px;text-align:center}.f-pics img{display:block;width:100%;height:auto;aspect-ratio:8/5;object-fit:contain}
.f-pics figcaption{font-size:12px;font-weight:700;color:#5b6475;margin-top:6px}
.f-info{padding:16px 20px 20px}.f-info b{display:block;font-size:18px}.f-info span{color:#4b5563;font-size:14px}.f-info p{margin:8px 0 0;color:#5b6475;font-size:14px}
.f-grid>.f-card:last-child{grid-column:1/-1;flex-direction:row;align-items:center}.f-grid>.f-card:last-child .f-pics{flex:0 0 58%}.f-grid>.f-card:last-child .f-info{padding:24px 32px}.f-grid>.f-card:last-child .f-info b{font-size:24px}
.f-more{margin:22px 0 0;text-align:center}.f-more .s-btn-ghost{color:#1f51ff}

.d-steps{grid-template-columns:repeat(4,1fr)}.d-note{margin:22px 0 0;padding:16px 18px;border-radius:14px;background:#eef4ff;color:#1f3a8a;font-size:15px}.d-off{opacity:.6;cursor:default;pointer-events:none}
@media (max-width:900px){.d-steps{grid-template-columns:1fr 1fr}}
@media (max-width:900px){.f-grid{grid-template-columns:1fr 1fr}.f-wide{grid-column:span 2}}
@media (max-width:700px){.f-grid>.f-card:last-child{flex-direction:column;align-items:stretch}.f-grid>.f-card:last-child .f-pics{flex:none}}
@media (max-width:560px){.f-grid{grid-template-columns:1fr}.f-wide{grid-column:auto}.f-pics{grid-auto-flow:row}}
@media (max-width:900px){.s-hero-in{grid-template-columns:1fr}.s-hero-art{margin:0;border-radius:24px;overflow:hidden;box-shadow:0 30px 70px rgba(11,20,53,.35);aspect-ratio:1/1;background:#0b1435}.s-hero-art img{display:block;width:100%;height:100%;object-fit:cover}
.s-hero-art{max-width:520px}.s-steps,.s-points{grid-template-columns:1fr 1fr}.s-vehs{grid-template-columns:1fr 1fr}.s-nav{display:none}.s-foot-in{grid-template-columns:1fr}}
@media (max-width:560px){.s-hero{padding:40px 0}.s-steps,.s-points{grid-template-columns:1fr}.s-sec{padding:44px 0}.s-link{display:none}.s-lead{font-size:17px}}
`;

module.exports = { render, renderDrive, robots, sitemap, PATHS: [...Object.keys(PAGES), '/fleet'] };
