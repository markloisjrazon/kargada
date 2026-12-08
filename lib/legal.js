'use strict';
/* =====================================================================
   Legal pages, generated from lib/company.js:
     /privacy            Privacy Notice (Data Privacy Act, RA 10173)
     /terms              Terms of Service (website & account)
     /terms-of-carriage  Terms and Conditions of Carriage
     /bir-registration   Business & BIR registration details (COR 2303)

   NOTE FOR THE OWNER: these texts are a careful starting point, not legal
   advice. Have a Philippine lawyer review them — especially the liability
   limit (CARRIAGE_LIABILITY_CAP) and the insurance statement.
   ===================================================================== */

const { company, LEGAL_VERSIONS } = require('./company');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH');
const liabilityCap = () => Number(process.env.CARRIAGE_LIABILITY_CAP) || 10000;
const fmt = (iso) => new Date(iso + 'T00:00:00+08:00').toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Manila' });

function footer(c) {
  return `<footer class="legal-foot">
    <b>${esc(c.registeredName)}</b> (${esc(c.entityType)}${c.dtiNo ? ', DTI BN No. ' + esc(c.dtiNo) : ''})${c.ownerName ? ' · Prop. ' + esc(c.ownerName) : ''} · ${esc(c.address)} · ${c.birRegistered && c.tin ? 'TIN ' + esc(c.tin) : 'BIR registration in process'}<br>
    <a href="/privacy">Privacy Notice</a> · <a href="/terms">Terms of Service</a> ·
    <a href="/terms-of-carriage">Terms of Carriage</a> · <a href="/bir-registration">Business registration</a> ·
    <a href="/login">Log in</a><br>Powered by ${esc(c.poweredBy)}</footer>`;
}

function page(title, updated, body) {
  const c = company();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — KARGADA</title>
<link rel="icon" href="/brand/kargada-icon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/favicon.ico" sizes="any">
<link rel="stylesheet" href="/css/styles.css">
</head>
<body class="legal-body">
<main class="legal">
  <a class="brand" href="/"><img class="brand-mark" src="/brand/kargada-icon.svg" alt="" width="32" height="32"><span class="brand-name">KARGADA</span></a>
  <h1>${esc(title)}</h1>
  ${updated ? `<p class="muted">Effective ${esc(fmt(updated))} · version ${esc(updated)}</p>` : ''}
  ${body(c)}
  ${footer(c)}
</main>
</body>
</html>`;
}

/* ------------------------------------------------------- Privacy Notice */
const privacy = () => page('Privacy Notice', LEGAL_VERSIONS.privacy, (c) => `
  <p>This notice explains how <b>${esc(c.registeredName)}</b> ("KARGADA", "we"), ${esc(c.address)},
  collects and uses your personal information when you use ${esc(c.website)} and our booking services,
  in line with the <b>Data Privacy Act of 2012 (Republic Act No. 10173)</b>, its Implementing Rules and
  Regulations, and the issuances of the National Privacy Commission (NPC). We are the
  <b>personal information controller</b> for the data described here.</p>

  <h2>1. Personal information we collect</h2>
  <ul>
    <li><b>Account:</b> name, mobile number, email address, and a password stored only as a salted hash. If you use
      “Continue with Google”, we receive your Google name, email, profile photo and account ID — never your Google password.</li>
    <li><b>Bookings:</b> pick-up and delivery addresses and map points, schedule, vehicle, services, cargo description,
      recipient name and mobile, notes and messages with your driver.</li>
    <li><b>Invoicing:</b> registered name, business address and TIN, if you provide them for your order documents.</li>
    <li><b>Location:</b> your device location, only when you tap “Use my current location”.</li>
    <li><b>Technical &amp; consent records:</b> IP address, browser type and the date and time you accepted this notice and our terms.</li>
    <li><b>Cookies &amp; device storage:</b> a sign-in cookie that keeps you logged in, and a list of your recent
      pick-up and drop-off places saved <i>only in your own browser</i> so you can pick them again quickly. Recent places
      are not sent to us; remove them any time with “Clear” in the address list or by clearing your browser data.
      We do not use advertising or tracking cookies.</li>
    <li><b>Share-and-earn promos:</b> if you share your personal KARGADA link, we record when it is opened (time, a
      one-way scrambled form of the visitor's network address and the browser type) only to confirm the share and to issue
      and check your coupon. We don't learn who your friends are or what you posted.</li>
  </ul>
  <p>We do not knowingly collect sensitive personal information (such as health, religion or government ID numbers other than a TIN you choose to give for invoicing).</p>

  <h2>2. Why we use it, and our legal basis</h2>
  <table class="legal-table">
    <tr><th>Purpose</th><th>Legal basis (RA 10173, Sec. 12)</th></tr>
    <tr><td>Create and secure your account; sign you in</td><td>Contract with you</td></tr>
    <tr><td>Quote, confirm, dispatch and track deliveries; let you message your driver</td><td>Contract with you</td></tr>
    <tr><td>Issue quotations, order summaries and (once BIR-registered) sales invoices; keep books of accounts</td><td>Legal obligation (NIRC and BIR regulations)</td></tr>
    <tr><td>Prevent fraud and misuse; keep records of consents and orders</td><td>Legitimate interests and legal obligation</td></tr>
    <tr><td>Service messages about your bookings</td><td>Contract with you</td></tr>
    <tr><td>Marketing</td><td>Only with your separate consent — we currently send none</td></tr>
  </table>

  <h2>3. Who receives your information</h2>
  <ul>
    <li><b>Drivers and trucking partners</b> assigned to your booking: names, addresses, mobile numbers and cargo details needed to complete it.</li>
    <li><b>Service providers</b> acting for us under data-processing obligations: cloud hosting (Railway), sign-in (Google),
      and map and routing services (OpenStreetMap / OpenFreeMap / OSRM). Some of these process data outside the Philippines;
      we require them to protect it to a standard comparable to the Data Privacy Act.</li>
    <li><b>Government authorities</b> when the law requires it (for example the BIR, or a court order).</li>
  </ul>
  <p>We do not sell your personal information.</p>

  <h2>4. How long we keep it</h2>
  <ul>
    <li>Account data: while your account is open, then deleted or anonymised within 90 days of closure unless a record must be kept.</li>
    <li>Orders, invoices and their records: for the period required by tax law (at least 10 years under the NIRC as amended).</li>
    <li>Consent records: for as long as the agreement they prove is relevant, plus the legal retention period.</li>
  </ul>

  <h2>5. How we protect it</h2>
  <p>Encrypted connections (HTTPS), hashed passwords, access limited to authorised staff, and audit records of
  sign-ins, consents and order changes. If a personal data breach is likely to put you at real risk, we will notify you
  and the NPC as the law requires.</p>

  <h2>6. Your rights</h2>
  <p>Under RA 10173 you may: be informed; object; access your data; ask us to correct it; ask us to erase or block it;
  receive a copy in a portable format; withdraw consent; and claim damages. Withdrawing consent does not affect
  processing already done, and some records (such as invoices) must be kept by law.
  You may also file a complaint with the <b>National Privacy Commission</b> (privacy.gov.ph).</p>

  <h2>7. Contact our Data Protection Officer</h2>
  <p>${esc(c.dpoName)} · <a href="mailto:${esc(c.dpoEmail)}">${esc(c.dpoEmail)}</a> · ${esc(c.registeredName)}, ${esc(c.address)}.
  ${c.npcRegNo ? 'NPC registration no. ' + esc(c.npcRegNo) + '.' : ''} We reply within 15 working days.</p>

  <h2>8. Changes</h2>
  <p>If we change this notice in a way that affects you, we will show the new version and ask for your agreement again before your next booking.</p>`);

/* ------------------------------------------------------ Terms of Service */
const terms = () => page('Terms of Service', LEGAL_VERSIONS.terms, (c) => `
  <p>These terms govern your use of the KARGADA website and account, operated by <b>${esc(c.registeredName)}</b>.
  Each delivery is also governed by our <a href="/terms-of-carriage">Terms and Conditions of Carriage</a>.
  How we handle personal data is explained in our <a href="/privacy">Privacy Notice</a>.</p>

  <h2>1. Your account</h2>
  <ul>
    <li>You must be at least 18 years old, or book with the consent of a parent or guardian.</li>
    <li>Give accurate details and keep your sign-in secure. You are responsible for bookings made from your account.</li>
    <li>We may suspend accounts used for fraud, abuse, or illegal shipments.</li>
  </ul>

  <h2>2. Quotations, prices and payment</h2>
  <ul>
    <li>Quotations are valid for 24 hours and are based on the route, vehicle and services chosen.</li>
    <li>Prices are in Philippine pesos and include 12% VAT. One fixed price is shown; there are no hidden fees.</li>
    <li>Tolls and parking are not included and are reimbursed at cost, only with your approval.</li>
    <li>If we must change a price before pick-up (for example, the cargo or route differs from the booking), we will tell you first; you may cancel without charge.</li>
    <li>Pay in cash or GCash at pick-up, or on the agreed terms of a billed business account.</li>
  </ul>

  <h2>3. Cancellations</h2>
  <p>You may cancel from your Orders page before the driver arrives at pick-up. The invoice of a cancelled order is voided.</p>

  <h2>4. Acceptable use</h2>
  <p>Do not misuse the service, attempt to access other users' data, or interfere with the site's security.</p>

  <h2>5. Liability for the website</h2>
  <p>We work to keep the site available and accurate but do not guarantee uninterrupted access.
  Nothing in these terms limits rights you have under the Consumer Act of the Philippines (RA 7394) or other laws that cannot be waived.</p>

  <h2>6. Governing law</h2>
  <p>These terms are governed by Philippine law. Disputes go to the proper courts of Quezon City, without prejudice to remedies available to you under consumer protection laws.</p>

  <h2>7. Contact</h2>
  <p><a href="mailto:${esc(c.email)}">${esc(c.email)}</a> · ${esc(c.address)}</p>`);

/* -------------------------------------------- Terms & Conditions of Carriage */
const carriage = () => page('Terms and Conditions of Carriage', LEGAL_VERSIONS.carriage, (c) => `
  <p>These conditions apply to every delivery booked on KARGADA, carried by <b>${esc(c.registeredName)}</b>
  or by an accredited trucking partner acting for it ("the Carrier"). The person booking ("the Shipper") accepts them
  when placing a booking. They are read together with the Civil Code provisions on common carriers (Articles 1732–1766).</p>

  <h2>1. The Shipper's declarations</h2>
  <ul>
    <li>The Shipper must describe the cargo truthfully: type, quantity, approximate weight and size, and any special handling.</li>
    <li>The Shipper confirms it owns the cargo or is authorised to ship it, and that it is not prohibited (section 3).</li>
    <li>Cargo must be packed to withstand normal handling and road transport. Fragile items must be marked.</li>
    <li>For cargo worth more than ${peso(liabilityCap())}, the Shipper should declare its value in the booking notes (see section 6).</li>
  </ul>

  <h2>2. Weight, size and loading limits</h2>
  <ul>
    <li>Cargo must not exceed the rated payload or cargo space of the vehicle booked, as shown on the booking page.</li>
    <li>Under the <b>Anti-Overloading Act (RA 8794)</b> and DPWH/LTO rules, a vehicle may not exceed its registered gross weight
      or the legal axle-load limit (13,500 kg per axle). The driver may refuse to load cargo that would overload the vehicle.</li>
    <li>If the cargo is heavier or larger than declared, the Carrier may re-quote, require a bigger vehicle, or cancel.
      Any fines or costs caused by an inaccurate declaration are for the Shipper's account.</li>
    <li>Truck-ban hours and local traffic rules may change pick-up and delivery times.</li>
  </ul>

  <h2>3. Prohibited and restricted items</h2>
  <p>The Carrier will not knowingly carry, and the Shipper must not book:</p>
  <ul>
    <li>Illegal drugs and controlled precursors (RA 9165); counterfeit or smuggled goods.</li>
    <li>Firearms, ammunition, explosives, fireworks and their parts, unless with the required PNP/government permits (RA 10591, RA 7183).</li>
    <li>Hazardous substances — flammable, toxic, corrosive, radioactive or infectious materials, LPG and fuels — unless the
      booking is approved in writing for a properly licensed vehicle (RA 6969 and related rules).</li>
    <li>Live animals, plants and wildlife or their products without the required permits (RA 9147, RA 8485).</li>
    <li>Cash, cheques, securities, precious metals, jewellery and similar valuables.</li>
    <li>Human remains, and any item whose transport is banned by law or needs a permit the Shipper does not have.</li>
    <li>Passengers: no person may ride in the cargo area.</li>
  </ul>
  <p>If prohibited cargo is found, the Carrier may refuse or stop the delivery and report it to the authorities.
  The Shipper is responsible for any resulting loss, fine or liability.</p>

  <h2>4. Pick-up, delivery and waiting time</h2>
  <ul>
    <li>Each stop includes free waiting time as shown in the booking. Long waits may be charged after we tell you.</li>
    <li>Delivery is complete when the cargo is handed to the consignee or another person at the delivery address.
      The receiver should inspect the cargo and note any visible damage before the driver leaves.</li>
    <li>Interisland deliveries depend on ferry (RORO) schedules and weather; stated transit times are estimates.</li>
  </ul>

  <h2>5. Claims</h2>
  <p>Report visible loss or damage at delivery and in writing within <b>24 hours</b>; hidden damage within <b>7 days</b>,
  to <a href="mailto:${esc(c.email)}">${esc(c.email)}</a> with photos and the order number. We aim to respond within 15 working days.</p>

  <h2>6. Liability</h2>
  <ul>
    <li>The Carrier exercises extraordinary diligence over the cargo as required by law.</li>
    <li>By agreement under Articles 1749–1750 of the Civil Code, the Carrier's liability for loss of or damage to cargo is limited to
      the <b>value declared by the Shipper in the booking</b>, or ${peso(liabilityCap())} per booking if no value was declared.
      This limit does not apply where the loss is caused by the Carrier's fraud, gross negligence or wilful act.</li>
    <li>The Carrier is not liable for loss or delay caused by events it could not foresee or avoid, such as natural disasters,
      war, acts of public authorities, the character of the goods or defects in their packing, or the Shipper's own acts (Art. 1734).</li>
    <li>The Carrier is not liable for indirect losses such as lost profit, except where the law does not allow this exclusion.</li>
  </ul>

  <h2>7. Price and payment</h2>
  <p>The booked price covers the vehicle, driver, fuel and the included helper. Tolls and parking are reimbursed at cost with
  the Shipper's prior approval. Prices include 12% VAT.</p>

  <h2>8. Governing law</h2>
  <p>Philippine law applies. These conditions do not remove any right the Shipper has under laws that cannot be waived.</p>`);

/* --------------------------------------------- Business & BIR registration */
const birRegistration = () => page('Business & BIR Registration', null, (c) => {
  const row = (k, v) => `<tr><th>${esc(k)}</th><td>${v ? esc(v) : '<span class="muted">To be posted</span>'}</td></tr>`;
  return `
  <table class="legal-table kv-table">
    ${row('Registered name', c.registeredName)}
    ${row('Business type', c.entityType)}
    ${row('Proprietor', c.ownerName)}
    ${row('DTI business name no.', c.dtiNo)}
    ${row('DTI registration valid', c.dtiValid)}
    ${row('DTI territorial scope', c.dtiScope)}
    ${row('Brand / app', c.businessName)}
    ${row('Registered address', c.address)}
    ${c.birRegistered ? row('TIN', c.tin) + row('VAT status', c.vatRegistered ? 'VAT-registered' : 'Non-VAT') : '<tr><th>BIR registration</th><td>In process — our TIN and Certificate of Registration (Form 2303) will be posted here once issued.</td></tr>'}
    ${c.secRegNo ? row('SEC registration no.', c.secRegNo) : ''}
    ${c.birRegistered ? row('BIR Revenue District Office', c.cor.rdo) + row('COR (Form 2303) control no.', c.cor.ocn)
      + row('Date of registration', c.cor.registeredOn) + row('Tax types', c.cor.taxTypes) : ''}
    ${row('Line of business', c.cor.lineOfBusiness)}
    ${c.birRegistered ? row('CAS / e-invoicing permit no.', c.casPermitNo) : ''}
  </table>
  ${c.cor.imageUrl
    ? `<h2>Certificate of Registration (BIR Form 2303)</h2><p><img class="cor-img" src="${esc(c.cor.imageUrl)}" alt="BIR Certificate of Registration of ${esc(c.registeredName)}"></p>`
    : (c.birRegistered ? '<p class="muted">The BIR Certificate of Registration (Form 2303) will be posted here.</p>' : '')}
  <p>Questions about our registration: <a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p>`;
});

/** Public facts for the site footer and COR modal (no secrets). */
function publicInfo() {
  const c = company();
  return {
    registeredName: c.registeredName, businessName: c.businessName, address: c.address, tin: c.tin,
    dtiValid: c.dtiValid, dtiScope: c.dtiScope,
    birRegistered: c.birRegistered, entityType: c.entityType, ownerName: c.ownerName, dtiNo: c.dtiNo,
    vatRegistered: c.vatRegistered, email: c.email, dpoEmail: c.dpoEmail, poweredBy: c.poweredBy,
    secRegNo: c.secRegNo, cor: c.cor, casPermitNo: c.casPermitNo, versions: LEGAL_VERSIONS
  };
}

module.exports = { privacy, terms, carriage, birRegistration, publicInfo, LEGAL_VERSIONS };
