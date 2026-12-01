'use strict';

const peso = (n) =>
  '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/**
 * Render a printable, VAT-inclusive service invoice for a confirmed booking.
 */
function renderInvoice(booking) {
  const q = booking.quote;
  const b = q.breakdown;

  const lineRows = q.lines
    .map(
      (l) => `
      <tr>
        <td class="code">${esc(l.code)}</td>
        <td>${esc(l.label)}</td>
        <td class="num">${l.qty % 1 === 0 ? l.qty : Number(l.qty).toFixed(2)}</td>
        <td class="num">${peso(l.unit)}</td>
        <td class="num strong">${peso(l.amount)}</td>
      </tr>`
    )
    .join('');

  const stopRows = booking.destinations
    .map(
      (d, i) => `
      <div class="stop">
        <span class="pin drop">${i + 1}</span>
        <div>
          <div class="stop-label">Drop-off ${booking.destinations.length > 1 ? i + 1 : ''}</div>
          <div class="stop-addr">${esc(d.label || d.name || '')}</div>
        </div>
      </div>`
    )
    .join('');

  const freeServices = q.services
    .filter((s) => s.price === 0)
    .map((s) => esc(s.name))
    .join(' · ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${esc(booking.invoiceNo)} — KARGADA</title>
<style>
  :root { --ink:#0d1b2a; --muted:#64748b; --line:#e2e8f0; --brand:#0ea5a4; --brand-2:#1e3a5f; }
  * { box-sizing:border-box; }
  body { margin:0; padding:32px 20px; background:#f1f5f9; color:var(--ink);
         font:15px/1.55 "Inter","Segoe UI",system-ui,-apple-system,sans-serif; }
  .sheet { max-width:860px; margin:0 auto; background:#fff; border-radius:16px;
           box-shadow:0 18px 50px rgba(15,23,42,.12); overflow:hidden; }
  header { display:flex; justify-content:space-between; align-items:flex-start; gap:24px;
           padding:32px 40px; background:linear-gradient(120deg,var(--brand-2),#0f766e); color:#fff; }
  .brand { font-size:30px; font-weight:800; letter-spacing:.14em; }
  .brand small { display:block; font-size:11px; letter-spacing:.3em; opacity:.8; font-weight:600; margin-top:4px; }
  .doc { text-align:right; }
  .doc h1 { margin:0; font-size:20px; letter-spacing:.18em; font-weight:700; }
  .doc .no { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:15px; margin-top:6px; }
  .doc .status { display:inline-block; margin-top:10px; padding:4px 12px; border-radius:999px;
                 background:rgba(255,255,255,.18); font-size:11px; letter-spacing:.14em; font-weight:700; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:28px; padding:28px 40px; border-bottom:1px solid var(--line); }
  .grid h3, section h3 { margin:0 0 10px; font-size:11px; letter-spacing:.16em; text-transform:uppercase; color:var(--muted); }
  .kv { display:flex; justify-content:space-between; gap:16px; padding:3px 0; }
  .kv span:first-child { color:var(--muted); }
  .kv span:last-child { font-weight:600; text-align:right; }
  section { padding:28px 40px; border-bottom:1px solid var(--line); }
  .stop { display:flex; gap:12px; align-items:flex-start; padding:10px 0; }
  .pin { flex:0 0 26px; height:26px; border-radius:50%; display:grid; place-items:center;
         font-size:11px; font-weight:800; color:#fff; background:var(--brand); }
  .pin.drop { background:#f59e0b; }
  .stop-label { font-size:11px; letter-spacing:.14em; text-transform:uppercase; color:var(--muted); }
  .stop-addr { font-weight:600; }
  table { width:100%; border-collapse:collapse; }
  th { text-align:left; font-size:11px; letter-spacing:.14em; text-transform:uppercase; color:var(--muted);
       padding:0 0 10px; border-bottom:2px solid var(--line); }
  td { padding:11px 0; border-bottom:1px solid var(--line); vertical-align:top; }
  td.num, th.num { text-align:right; padding-left:22px; white-space:nowrap; }
  td.code { font-family:ui-monospace,Menlo,monospace; font-size:11px; color:var(--muted); width:52px; }
  td.strong { font-weight:700; }
  .totals { margin-left:auto; width:min(340px,100%); padding:20px 40px 10px; }
  .totals .kv { padding:6px 0; }
  .totals .grand { margin-top:10px; padding-top:14px; border-top:2px solid var(--ink); font-size:21px; font-weight:800; }
  .totals .grand span:first-child { color:var(--ink); }
  .vat { font-size:12px; color:var(--muted); padding:0 40px 24px; margin-left:auto; width:min(340px,100%); }
  footer { padding:24px 40px 34px; font-size:12px; color:var(--muted); }
  .tag { display:inline-block; background:#ecfeff; color:#0f766e; border:1px solid #99f6e4;
         border-radius:999px; padding:3px 10px; font-size:11px; font-weight:700; margin-right:6px; }
  .print { max-width:860px; margin:0 auto 16px; text-align:right; }
  .print button { background:var(--brand-2); color:#fff; border:0; border-radius:10px;
                  padding:10px 20px; font-weight:700; cursor:pointer; font-size:14px; }
  @media print { body { background:#fff; padding:0; } .sheet { box-shadow:none; } .print { display:none; } }
</style>
</head>
<body>
<div class="print"><button onclick="window.print()">Print / Save as PDF</button></div>
<div class="sheet">
  <header>
    <div class="brand">KARGADA<small>LOGISTICS PLATFORM</small></div>
    <div class="doc">
      <h1>SERVICE INVOICE</h1>
      <div class="no">${esc(booking.invoiceNo)}</div>
      <div class="status">${esc(booking.status)}</div>
    </div>
  </header>

  <div class="grid">
    <div>
      <h3>Billed to</h3>
      <div class="kv"><span>Name</span><span>${esc(booking.contact.name)}</span></div>
      <div class="kv"><span>Mobile</span><span>+63 ${esc(booking.contact.phone)}</span></div>
      ${booking.contact.company ? `<div class="kv"><span>Company</span><span>${esc(booking.contact.company)}</span></div>` : ''}
      ${booking.contact.email ? `<div class="kv"><span>Email</span><span>${esc(booking.contact.email)}</span></div>` : ''}
    </div>
    <div>
      <h3>Booking details</h3>
      <div class="kv"><span>Booking ref</span><span>${esc(booking.id)}</span></div>
      <div class="kv"><span>Issued</span><span>${fmtDate(booking.createdAt)}</span></div>
      <div class="kv"><span>Pickup schedule</span><span>${fmtDate(booking.pickupAt)}</span></div>
      <div class="kv"><span>Payment</span><span>${booking.paymentMethod === 'cash' ? 'Cash / GCash to driver' : 'Billed account'}</span></div>
    </div>
  </div>

  <section>
    <h3>Route</h3>
    <div class="stop">
      <span class="pin">P</span>
      <div>
        <div class="stop-label">Pickup</div>
        <div class="stop-addr">${esc(booking.pickup.label || booking.pickup.name || '')}</div>
      </div>
    </div>
    ${stopRows}
    <div class="kv" style="margin-top:14px"><span>Total distance</span><span>${q.distanceKm.toFixed(2)} km</span></div>
    <div class="kv"><span>Estimated duration</span><span>${q.durationMin} min</span></div>
    <div class="kv"><span>Vehicle</span><span>${esc(q.vehicle.name)} · up to ${q.vehicle.capacityKg.toLocaleString()} kg</span></div>
    <div class="kv"><span>Driver preference</span><span>${esc(q.driverPreference.name)}${booking.assignedDriver ? ' — ' + esc(booking.assignedDriver) : ''}</span></div>
  </section>

  <section>
    <h3>Charges</h3>
    <table>
      <thead>
        <tr><th>Code</th><th>Description</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Amount</th></tr>
      </thead>
      <tbody>${lineRows}</tbody>
    </table>
    ${freeServices ? `<p style="margin:16px 0 0"><span class="tag">INCLUDED</span>${freeServices}</p>` : ''}
  </section>

  <div class="totals">
    <div class="kv"><span>Subtotal</span><span>${peso(b.subtotal)}</span></div>
    <div class="kv"><span>Platform fee</span><span>${peso(b.platformFee)}</span></div>
    <div class="kv grand"><span>Total due</span><span>${peso(b.total)}</span></div>
  </div>
  <div class="vat">
    VAT-inclusive. VATable sales ${peso(b.vatableSales)} · VAT (12%) ${peso(b.vat)}
  </div>

  <footer>
    <strong>KARGADA Logistics Platform</strong> · support@kargada.ph · 24/7 dispatch<br>
    This invoice is system-generated and valid without a signature. Tolls and parking are reimbursed
    at cost and require your advance approval before the driver incurs them.
  </footer>
</div>
</body>
</html>`;
}

module.exports = { renderInvoice, peso };
