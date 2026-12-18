'use strict';
const fs = require('fs');
const path = require('path');

/** Authorized representative's signature, embedded in invoices (not served as a public file). */
const SIGNATURE = (() => {
  try {
    const file = process.env.INVOICE_SIGNATURE_FILE || path.join(__dirname, 'assets', 'signature-pcd.png');
    return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
  } catch (err) { return ''; }
})();

/* ===================================================================
   KARGADA — printable documents
   One white-and-neon-blue layout, two documents:
     · Quotation      /quotation/:id   (not valid for input tax)
     · Sales Invoice  /invoice/:id     (VAT invoice, RR 7-2024 fields)
   =================================================================== */

const peso = (n) =>
  '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function fmtDate(iso, withTime = true) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const opts = { year: 'numeric', month: 'short', day: '2-digit', timeZone: 'Asia/Manila' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('en-PH', opts);
}

const qtyText = (q) => (q % 1 === 0 ? String(q) : Number(q).toFixed(2));

/**
 * Seller details printed on every document. Set these as environment
 * variables (Railway → Variables) to match the BIR Certificate of
 * Registration; anything left unset is flagged on screen, never printed
 * with an invented value.
 */
const { company } = require('./company');

function seller() {
  const c = company();
  return { ...c, casAck: c.casPermitNo, casAckDate: c.casPermitDate };
}

function missingSellerFields(s) {
  const missing = [];
  if (!s.birRegistered) return missing;   // pre-registration: documents are order summaries
  if (!s.registeredName) missing.push('SELLER_REGISTERED_NAME');
  if (!s.tin) missing.push('SELLER_TIN');
  if (!s.address) missing.push('SELLER_ADDRESS');
  return missing;
}

const todo = (name) => `<span class="todo">${esc(name)} not set</span>`;

// ------------------------------------------------------------ shared CSS --
const CSS = `
  :root { --brand:#1f51ff; --brand-dark:#1238d6; --brand-soft:#eef2ff; --ink:#1f2329; --ink-2:#4b5563;
          --muted:#8a919c; --line:#e6e8ec; --drop:#2b2f36; }
  * { box-sizing:border-box; }
  html { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  body { margin:0; padding:28px 16px 48px; background:#f5f6f8; color:var(--ink);
         font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
         -webkit-font-smoothing:antialiased; }
  .bar { max-width:820px; margin:0 auto 14px; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .bar .spacer { flex:1; }
  .bar a, .bar button { display:inline-flex; align-items:center; height:38px; padding:0 16px; border-radius:9px;
         font:600 13px/1 inherit; font-family:inherit; text-decoration:none; cursor:pointer;
         border:1px solid var(--line); background:#fff; color:var(--ink); }
  .bar .primary { background:var(--brand); border-color:var(--brand); color:#fff; }
  .bar .primary:hover { background:var(--brand-dark); }
  .notice { max-width:820px; margin:0 auto 14px; padding:10px 14px; border-radius:9px; font-size:12px;
            background:#fff8e6; border:1px solid #f5d48a; color:#7a5a00; }
  .notice code { font-size:11px; }
  .sheet { max-width:820px; margin:0 auto; background:#fff; border-top:6px solid var(--brand);
           border-radius:6px; box-shadow:0 8px 30px rgba(20,24,31,.08); padding:36px 44px 30px; }

  .head { display:flex; justify-content:space-between; gap:28px; padding-bottom:22px; border-bottom:1px solid var(--line); }
  .logo { display:flex; align-items:center; gap:10px; margin-bottom:10px; }
  .logo-mark { width:34px; height:34px; border-radius:9px; background:var(--brand); color:#fff;
               display:grid; place-items:center; font-weight:800; font-size:19px; }
  .logo-name { font-weight:800; font-size:20px; letter-spacing:.5px; }
  .seller { font-size:12px; color:var(--ink-2); line-height:1.6; }
  .seller b { color:var(--ink); }
  .doc { text-align:right; min-width:220px; }
  .doc h1 { margin:0 0 8px; color:var(--brand); font-size:22px; font-weight:800; letter-spacing:1px; }
  .doc .meta { display:grid; grid-template-columns:auto auto; gap:2px 14px; justify-content:end; font-size:12px; }
  .doc .meta span:nth-child(odd) { color:var(--muted); text-align:right; }
  .doc .meta span:nth-child(even) { font-weight:600; text-align:right; }
  .pill { display:inline-block; margin-top:10px; padding:3px 10px; border-radius:999px; font-size:10px; font-weight:700;
          letter-spacing:.6px; text-transform:uppercase; background:var(--brand-soft); color:var(--brand-dark); }

  .pill.void { background:#fdecea; color:#b3261e; }
  .cols { display:grid; grid-template-columns:1fr 1fr; gap:28px; padding:20px 0; border-bottom:1px solid var(--line); }
  h3 { margin:0 0 8px; font-size:10px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:var(--brand); }
  .kv { display:grid; grid-template-columns:118px 1fr; gap:10px; padding:2px 0; }
  .kv span:first-child { color:var(--muted); }
  .kv span:last-child { font-weight:600; }

  .route { padding:18px 0; border-bottom:1px solid var(--line); }
  .stop { display:flex; gap:10px; align-items:flex-start; padding:4px 0; }
  .dot { flex:none; width:11px; height:11px; margin-top:4px; border-radius:50%; background:var(--brand); }
  .dot.drop { background:var(--drop); border-radius:3px; }
  .stop small { display:block; color:var(--muted); font-size:10px; font-weight:700; letter-spacing:.6px; text-transform:uppercase; }
  .stop div { font-weight:600; }
  .trip { display:flex; flex-wrap:wrap; gap:6px 22px; margin-top:10px; font-size:12px; color:var(--ink-2); }
  .trip b { color:var(--ink); }

  table { width:100%; border-collapse:collapse; margin-top:20px; }
  thead th { background:var(--brand-soft); color:var(--brand-dark); font-size:10px; font-weight:700; letter-spacing:.6px;
             text-transform:uppercase; text-align:left; padding:9px 10px; }
  thead th:first-child { border-radius:6px 0 0 6px; }
  thead th:last-child { border-radius:0 6px 6px 0; }
  td { padding:10px; border-bottom:1px solid var(--line); vertical-align:top; }
  .num { text-align:right; white-space:nowrap; }
  td.amt { font-weight:700; }
  .incl { margin:10px 10px 0; font-size:12px; color:var(--ink-2); }
  .incl b { color:var(--ink); }

  .sum { display:grid; grid-template-columns:1fr 300px; gap:28px; margin-top:20px; align-items:start; }
  .terms { font-size:12px; color:var(--ink-2); }
  .terms p { margin:0 0 8px; }
  .totals .row { display:flex; justify-content:space-between; padding:5px 0; font-size:12px; }
  .totals .row span:first-child { color:var(--ink-2); }
  .totals .row span:last-child { font-weight:600; }
  .totals .sep { border-top:1px solid var(--line); margin:6px 0; }
  .totals .due { display:flex; justify-content:space-between; align-items:center; margin-top:10px;
                 padding:12px 14px; border-radius:8px; background:var(--brand); color:#fff; }
  .totals .due span:first-child { font-size:11px; font-weight:700; letter-spacing:.6px; text-transform:uppercase; }
  .totals .due span:last-child { font-size:19px; font-weight:800; }

  .sign { display:grid; grid-template-columns:1fr 1fr; gap:40px; margin-top:22px; font-size:11px; color:var(--muted); align-items:start; }
  .sign .sig-space { height:64px; position:relative; }
  .sign .sig-img { position:absolute; left:50%; bottom:-10px; height:78px; width:auto; transform:translateX(-50%) rotate(-4deg); }
  .sign .sig-line { border-top:1px solid var(--ink-2); padding-top:6px; }
  .sign .sig-name { display:block; color:var(--ink); font-size:12.5px; font-weight:700; margin-bottom:1px; }
  .foot { margin-top:26px; padding-top:14px; border-top:1px solid var(--line); font-size:11px; color:var(--muted);
          display:flex; justify-content:space-between; gap:20px; flex-wrap:wrap; }
  .foot b { color:var(--ink-2); }
  .todo { color:#b45309; background:#fff8e6; border-radius:4px; padding:0 4px; font-weight:600; }
  .watermark.void { border-color:#d93025; color:#b3261e; background:#fdecea; }
  .watermark { margin-top:18px; padding:10px 14px; border:1px dashed var(--brand); border-radius:8px;
               color:var(--brand-dark); font-size:12px; font-weight:600; text-align:center; }

  @media (max-width:640px) {
    body { padding:12px 8px 32px; }
    .sheet { padding:24px 18px; }
    .head, .sum { display:block; }
    .doc { text-align:left; margin-top:18px; }
    .doc .meta { justify-content:start; }
    .doc .meta span:nth-child(odd) { text-align:left; }
  .cols { grid-template-columns:1fr; gap:16px; }
    .totals { margin-top:16px; }
  }
  .blank { display:inline-block; min-width:180px; border-bottom:1px solid #9aa3af; height:1em; }
  .bir { margin-top:14px; padding-top:10px; border-top:1px dashed #cfd5dd; display:flex; flex-wrap:wrap; gap:4px 18px; font-size:10.5px; color:#5b6472; }
  @page { size:A4; margin:12mm; }
  @media print {
    body { background:#fff; padding:0; }
    .bar, .notice { display:none; }
    .sheet { box-shadow:none; border-radius:0; padding:0; max-width:none; border-top-width:5px; padding-top:18px; }
    .todo { background:none; }
    tr, .sum, .sign { break-inside:avoid; }
    body { font-size:12px; }
    .head { padding-bottom:14px; }
    .cols, .route { padding:12px 0; }
    table { margin-top:12px; }
    td { padding:7px 10px; }
    .sum { margin-top:12px; }
    .totals .row { padding:3px 0; }
    .sign { margin-top:22px; }
    .foot { margin-top:16px; }
  }
`;

// ------------------------------------------------------------- pieces --
function sellerBlock(s) {
  return `
    <div class="logo"><span class="logo-mark">K</span><span class="logo-name">KARGADA</span></div>
    <div class="seller">
      <b>${s.registeredName ? esc(s.registeredName) : todo('Registered name')}</b>${s.businessName && !String(s.registeredName).includes(s.businessName) ? ` · ${esc(s.businessName)}` : ''}<br>
      ${s.address ? esc(s.address) : todo('Business address')}<br>
      ${s.birRegistered ? `${s.vatRegistered ? 'VAT Reg. TIN' : 'Non-VAT Reg. TIN'}: ${s.tin ? esc(s.tin) : todo('TIN')}`
        : `${s.ownerName ? 'Prop. ' + esc(s.ownerName) + ' · ' : ''}DTI BN No. ${esc(s.dtiNo || '—')} · BIR registration in process`}<br>
      ${esc(s.email)}${s.phone ? ' · ' + esc(s.phone) : ''}
    </div>`;
}

function routeBlock(pickup, destinations, q, scheduleText) {
  const multi = destinations.length > 1;
  return `
  <div class="route">
    <h3>Route</h3>
    <div class="stop"><span class="dot"></span><span><small>Pick-up</small><div>${esc(pickup.label || pickup.name || '')}</div></span></div>
    ${destinations.map((d, i) => `
    <div class="stop"><span class="dot drop"></span><span><small>Drop-off${multi ? ' ' + (i + 1) : ''}</small><div>${esc(d.label || d.name || '')}</div></span></div>`).join('')}
    <div class="trip">
      ${q.interisland ? `<span>Route <b>${esc(q.interisland.from)} → ${esc(q.interisland.to)}</b></span>
      <span>Transit <b>${esc(q.interisland.transit)} (RORO)</b></span>` : `<span>Distance <b>${q.distanceKm.toFixed(2)} km</b></span>
      <span>Est. duration <b>${q.durationMin} min</b></span>`}
      <span>Vehicle <b>${esc(q.vehicle.name)}</b>${q.vehicle.capacityKg ? ' · up to ' + Number(q.vehicle.capacityKg).toLocaleString() + ' kg' : ''}</span>
      ${scheduleText ? `<span>Pick-up <b>${esc(scheduleText)}</b></span>` : ''}
    </div>
  </div>`;
}

function chargesTable(q) {
  const rows = q.lines.map((l) => `
      <tr>
        <td>${esc(l.label)}</td>
        <td class="num">${qtyText(l.qty)}</td>
        <td class="num">${peso(l.unit)}</td>
        <td class="num amt">${peso(l.amount)}</td>
      </tr>`).join('');
  const included = q.services.filter((s) => s.price === 0).map((s) => esc(s.name)).join(', ');
  return `
  <table>
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${included ? `<p class="incl"><b>Included at no charge:</b> ${included}, driver, fuel, loading/unloading and goods-in-transit insurance.</p>` : ''}`;
}

/** VAT summary in the order BIR invoices show it. All prices are VAT-inclusive. */
function totalsBlock(b, dueLabel, vatType) {
  const t = vatType || 'vatable';
  const vatable = t === 'vatable' ? b.vatableSales : 0;
  const exempt = t === 'exempt' ? b.total : 0;
  const zero = t === 'zero_rated' ? b.total : 0;
  return `
  <div class="totals">
    <div class="row"><span>Total sales${t === 'vatable' ? ' (VAT inclusive)' : ''}</span><span>${peso(b.total)}</span></div>
    <div class="row"><span>Less: VAT</span><span>${peso(b.vat)}</span></div>
    <div class="row"><span>Amount net of VAT</span><span>${peso(b.total - b.vat)}</span></div>
    <div class="sep"></div>
    <div class="row"><span>VATable sales</span><span>${peso(vatable)}</span></div>
    <div class="row"><span>VAT-exempt sales</span><span>${peso(exempt)}</span></div>
    <div class="row"><span>Zero-rated sales</span><span>${peso(zero)}</span></div>
    <div class="row"><span>VAT amount (12%)</span><span>${peso(b.vat)}</span></div>
    <div class="due"><span>${esc(dueLabel)}</span><span>${peso(b.total)}</span></div>
  </div>`;
}

/** Total only — for a seller that is not (yet) VAT-registered. */
const TIPCSS = '.tipbox{margin-top:10px;border-top:1px dashed #cfd6e4;padding-top:8px}';
function simpleTotal(b, dueLabel) {
  return `
  <div class="totals">
    <div class="due"><span>${esc(dueLabel)}</span><span>${peso(b.total)}</span></div>
    <p class="muted small" style="margin-top:6px">All-in price. No VAT is shown because the seller is not VAT-registered.</p>
  </div>`;
}

function page(title, notice, bar, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}${TIPCSS}</style>
</head>
<body>
<div class="bar">${bar}</div>
${notice}
<div class="sheet">${body}</div>
<script src="/js/print.js"></script>
</body>
</html>`;
}

function setupNotice(s) {
  const missing = missingSellerFields(s);
  if (!missing.length) return '';
  return `<div class="notice"><b>Only you need to fix this:</b> seller details required on a BIR sales invoice are not set.
    Add ${missing.map((m) => `<code>${m}</code>`).join(', ')} in Railway → Variables. This note doesn't print.</div>`;
}

const scheduleText = (rec) =>
  rec.schedulingMode === 'quick' ? 'As soon as possible' : fmtDate(rec.pickupAt);

// ---------------------------------------------------------- quotation --
function renderQuotation(qt) {
  const s = seller();
  const q = qt.quote;
  const expired = Date.now() > new Date(qt.validUntil).getTime();

  const bar = `
    <a href="/">← Back to booking</a>
    <span class="spacer"></span>
    <button data-print>Print / Save as PDF</button>`;

  const body = `
  <div class="head">
    <div>${sellerBlock(s)}</div>
    <div class="doc">
      <h1>QUOTATION</h1>
      <div class="meta">
        <span>Quotation no.</span><span>${esc(qt.id)}</span>
        <span>Date issued</span><span>${fmtDate(qt.createdAt)}</span>
        <span>Valid until</span><span>${fmtDate(qt.validUntil)}</span>
      </div>
      <span class="pill">${expired ? 'Expired' : 'Valid 24 hours'}</span>
    </div>
  </div>

  ${routeBlock(qt.pickup, qt.destinations, q, scheduleText(qt))}

  ${chargesTable(q)}

  <div class="sum">
    <div class="terms">
      <h3>Terms</h3>
      <p>Prices are in Philippine pesos and include 12% VAT. The amount is fixed for the route, vehicle and services above; changes to any of them are re-quoted.</p>
      <p><b>Regular includes:</b> ${esc(q.includes || 'Driver, fuel, one extra helper, load/unload, insurance')}.</p>
      <p><b>Expense:</b> ${esc(q.expense || 'Your driver must receive your advance approval to reimburse tolls and parking.')} Tolls and parking are not included in the price and are reimbursed at cost.</p>
      ${q.available ? `<p><b>Available:</b> ${esc(q.available)}</p>` : ''}
      <p>Driver preference: <b>${esc(q.driverPreference.name)}</b>.</p>
      ${(q.services || []).length ? `<p><b>Services:</b> ${q.services.map((x) => esc(x.name) + (x.price > 0 ? '' : ' (free)')).join(', ')}.</p>` : ''}
    </div>
    ${s.vatRegistered ? totalsBlock(q.breakdown, 'Estimated total') : simpleTotal(q.breakdown, 'Estimated total')}
  </div>

  <div class="watermark">This is a quotation, not an invoice. It cannot be used to claim input VAT.</div>

  <div class="foot">
    <span><b>${esc(s.registeredName)}</b> · ${esc(s.email)} · 24/7 dispatch${s.poweredBy ? ' · Powered by ' + esc(s.poweredBy) : ''}</span>
    <span>System-generated quotation</span>
  </div>`;

  return page(`Quotation ${qt.id} — KARGADA`, '', bar, body);
}

/** Contact at each stop and who pays (falls back to the single recipient on older orders). */
function stopContactsKv(booking, r) {
  const stops = [booking.pickup, ...(booking.destinations || [])].filter(Boolean);
  const multi = stops.length > 2;
  const rows = stops.map((p, i) => {
    if (!p.contactName && !p.contactPhone && !p.details) return '';
    const label = i ? (multi ? 'Drop-off ' + i : 'Drop-off') : 'Pick-up';
    return `<div class="kv"><span>${label} contact</span><span>${esc(p.contactName || '—')}${p.contactPhone ? ' · +63 ' + esc(p.contactPhone) : ''}${p.details ? '<br><small>' + esc(p.details) + '</small>' : ''}</span></div>`;
  }).join('');
  const payer = booking.payer != null && stops[booking.payer]
    ? `<div class="kv"><span>Pays for this trip</span><span>${esc(stops[booking.payer].contactName || (booking.payer ? 'Drop-off contact' : 'Pick-up contact'))} (${booking.payer ? 'drop-off' : 'pick-up'})</span></div>` : '';
  const sig = booking.requireSignatures ? '<div class="kv"><span>Signatures</span><span>Required at every stop</span></div>' : '';
  if (rows) return rows + payer + sig;
  return (r.name || r.phone ? `<div class="kv"><span>Recipient</span><span>${esc(r.name || '')}${r.phone ? ' · +63 ' + esc(r.phone) : ''}</span></div>` : '') + payer + sig;
}

// -------------------------------------------------------- sales invoice --
function renderInvoice(booking) {
  const s = seller();
  const q = booking.quote;
  const c = booking.contact || {};
  const r = booking.recipient || {};
  const payment = { billed: 'Pay after trip (approved partner)', cash: 'Cash to KARGADA (before dispatch)', bank: 'Bank transfer (before dispatch)' }[booking.paymentMethod] || 'Bank transfer (before dispatch)';

  const bar = `
    <a href="/">← Book another delivery</a>
    <a href="/#track=${encodeURIComponent(booking.id)}">Track order</a>
    <span class="spacer"></span>
    <button class="primary" data-print>Print / Save as PDF</button>`;

  const body = `
  <div class="head">
    <div>${sellerBlock(s)}</div>
    <div class="doc">
      <h1>${s.birRegistered ? 'SALES INVOICE' : 'ORDER SUMMARY'}</h1>
      ${s.birRegistered ? '' : '<div class="doc-sub">Acknowledgment receipt — not an official invoice</div>'}
      <div class="meta">
        ${s.birRegistered ? `<span>Invoice no.</span><span>${esc(booking.invoiceNo)}</span>` : ''}
        <span>Date</span><span>${fmtDate(booking.createdAt, false)}</span>
        <span>Order ref.</span><span>${esc(booking.id)}</span>
        ${booking.quotationId ? `<span>Quotation</span><span>${esc(booking.quotationId)}</span>` : ''}
      </div>
      <span class="pill${booking.status === 'CANCELLED' ? ' void' : ''}">${esc(({
        SEARCHING: 'Finding a driver', PENDING: 'Awaiting confirmation', CONFIRMED: 'Driver assigned', COMPLETED: 'Completed', CANCELLED: 'Cancelled'
      })[booking.status] || booking.status)}</span>
    </div>
  </div>

  <div class="cols">
    <div>
      <h3>Sold to</h3>
      <div class="kv"><span>Registered name</span><span>${esc(c.company || c.name)}</span></div>
      ${c.company ? `<div class="kv"><span>Contact person</span><span>${esc(c.name)}</span></div>` : ''}
      <div class="kv"><span>Address</span><span>${c.address ? esc(c.address) : '<span class="blank"></span>'}</span></div>
      <div class="kv"><span>TIN</span><span>${c.tin ? esc(c.tin) : '<span class="blank"></span>'}</span></div>
      ${booking.vatType && booking.vatType !== 'vatable' ? `<div class="kv"><span>${booking.vatType === 'zero_rated' ? 'Zero-rating basis' : 'Exemption basis'}</span><span>${esc(booking.vatReference || '—')}</span></div>` : ''}
      <div class="kv"><span>Mobile</span><span>+63 ${esc(c.phone)}</span></div>
      ${c.email ? `<div class="kv"><span>Email</span><span>${esc(c.email)}</span></div>` : ''}
    </div>
    <div>
      <h3>Order details</h3>
      <div class="kv"><span>Pick-up</span><span>${esc(scheduleText(booking))}</span></div>
      <div class="kv"><span>Payment</span><span>${payment}</span></div>
      ${(q.services || []).length ? `<div class="kv"><span>Services</span><span>${q.services.map((x) => esc(x.name) + (x.price > 0 ? '' : ' (free)')).join(', ')}</span></div>` : ''}
      <div class="kv"><span>Driver</span><span>${booking.driver ? esc(booking.driver.name) + (booking.driver.phone ? ' · +63 ' + esc(booking.driver.phone) : '') : esc(q.driverPreference.name) + (booking.assignedDriver ? ' — ' + esc(booking.assignedDriver) : '')}</span></div>
      ${booking.driver ? `<div class="kv"><span>Truck</span><span>${esc([booking.driver.vehicleColor, booking.driver.vehicleModel].filter(Boolean).join(' '))}${booking.driver.vehicleModel || booking.driver.vehicleColor ? ' · ' : ''}${esc(booking.driver.vehicleType)} · Plate ${esc(booking.driver.plateNumber)}</span></div>` : ''}
      ${stopContactsKv(booking, r)}
      ${booking.notes ? `<div class="kv"><span>Notes</span><span>${esc(booking.notes)}</span></div>` : ''}
    </div>
  </div>

  ${routeBlock(booking.pickup, booking.destinations, q, '')}

  ${chargesTable(q)}

  <div class="sum">
    <div class="terms">
      <h3>Payment terms</h3>
      <p>${booking.paymentMethod === 'billed'
        ? 'Pay KARGADA after the delivery is done, within the agreed terms. Do not pay the driver.'
        : 'Pay KARGADA in full before your truck is dispatched (bank transfer or cash). Use your order number ' + esc(booking.id) + ' as the reference. Do not pay the driver.'}</p>
      ${booking.paidAt ? `<p><b>PAID</b> on ${fmtDate(booking.paidAt, false)}.</p>` : ''}
      <p>Tolls and parking are reimbursed at cost and need your approval before the driver incurs them.</p>
      ${booking.vatType === 'zero_rated' ? '<p><b>Zero-rated sale</b> under the NIRC, as amended. VAT is not charged on this invoice.</p>' : ''}
      ${booking.vatType === 'exempt' ? '<p><b>VAT-exempt sale.</b> VAT is not charged on this invoice.</p>' : ''}
    </div>
    <div>
    ${s.vatRegistered ? totalsBlock(q.breakdown, 'Total amount due', booking.vatType) : simpleTotal(q.breakdown, 'Total amount due')}
    ${booking.tip && booking.tip.amount > 0 ? `<div class="totals tipbox">
      <div class="row"><span>Driver tip — passed in full to the driver (not part of KARGADA's sales)</span><span>${peso(booking.tip.amount)}</span></div>
      <div class="due"><span>Total to pay KARGADA</span><span>${peso(q.breakdown.total + booking.tip.amount)}</span></div>
    </div>` : ''}
    </div>
  </div>

  ${booking.status === 'CANCELLED'
    ? `<div class="watermark void">Order cancelled on ${fmtDate(booking.cancelledAt)}. This ${s.birRegistered ? 'invoice' : 'order summary'} is void.</div>`
    : ''}

  <div class="sign">
    <div><div class="sig-space"></div><div class="sig-line">Received the above services in good order</div></div>
    <div><div class="sig-space">${booking.status !== 'CANCELLED' && SIGNATURE ? `<img class="sig-img" src="${SIGNATURE}" alt="Signature of ${esc(s.authorizedRep)}">` : ''}</div>
      <div class="sig-line"><b class="sig-name">${esc(s.authorizedRep)}</b>Authorized representative · KARGADA</div></div>
  </div>

  ${s.birRegistered ? `<div class="bir">
    <span>BIR Permit / Acknowledgment Certificate No.: <b>${s.casAck ? esc(s.casAck) : 'pending'}</b></span>
    <span>Date issued: <b>${s.casAckDate ? esc(s.casAckDate) : 'pending'}</b></span>
    <span>Approved series: <b>${s.invoiceSeries ? esc(s.invoiceSeries) : 'pending'}</b></span>
    <span>${s.vatRegistered ? 'This document is valid for claim of input tax.' : 'THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX.'}</span>
    <span>System-generated sales invoice issued under BIR Revenue Regulations No. 7-2024.</span>
  </div>` : `<div class="bir">
    <span><b>THIS IS NOT AN OFFICIAL RECEIPT OR SALES INVOICE.</b> ${esc(s.registeredName)} is completing its BIR registration.</span>
    <span>This order summary acknowledges your booking and the amount agreed. It is not valid for claim of input tax.</span>
  </div>`}

  <div class="foot">
    <span><b>${esc(s.registeredName)}</b> · ${esc(s.email)} · 24/7 dispatch${s.poweredBy ? ' · Powered by ' + esc(s.poweredBy) : ''}</span>
    <span>System-generated ${s.birRegistered ? 'invoice' : 'order summary'} · valid without signature</span>
  </div>`;

  return page(s.birRegistered ? `Sales Invoice ${booking.invoiceNo} — KARGADA` : `Order Summary ${booking.id} — KARGADA`, setupNotice(s), bar, body);
}

module.exports = { renderInvoice, renderQuotation, peso };
