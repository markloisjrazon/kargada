/* ===================================================================
   KARGADA — "finding a driver" screen
   Shown right after an order is placed. Polls the order until a driver
   is assigned (status CONFIRMED) or it's cancelled. Searching a driver
   typically takes 30 min – 1 hour.
   =================================================================== */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (l) => String(l || '').split(',')[0];

  const id = (location.pathname.match(/\/finding\/([A-Za-z0-9-]+)/) || [])[1];
  let startedAt = Date.now();
  let poll = null, tick = null, done = false;

  function toast(m, err) { const el = $('#toast'); el.textContent = m; el.className = 'toast show' + (err ? ' error' : ''); clearTimeout(el._t); el._t = setTimeout(() => (el.className = 'toast'), 3000); }

  async function api(path, opts) {
    const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); throw new Error('login'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Request failed');
    return d;
  }

  function fmtElapsed(ms) {
    const s = Math.floor(ms / 1000), m = Math.floor(s / 60);
    return (m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + ':' + String(s % 60).padStart(2, '0')) + ' elapsed';
  }

  function renderSummary(b) {
    const last = b.destinations[b.destinations.length - 1];
    $('#summary').innerHTML = `
      <div class="kv"><span>Order</span><span>${esc(b.id)}</span></div>
      <div class="kv"><span>From</span><span>${esc(short(b.pickup.label))}</span></div>
      <div class="kv"><span>To</span><span>${esc(short(last.label))}</span></div>
      <div class="kv"><span>Vehicle</span><span>${esc(b.quote.vehicle.name)}</span></div>
      <div class="kv total"><span>Total</span><span>${peso(b.quote.total)}</span></div>`;
    $('#invoiceLink').href = '/invoice/' + encodeURIComponent(b.id);
  }

  function show(state) {
    ['searching', 'found', 'cancelled'].forEach((s) => ($('#state-' + s).hidden = s !== state));
  }

  function onConfirmed(b) {
    done = true; clearInterval(poll); clearInterval(tick);
    show('found');
    $('#found-sub').textContent = b.assignedDriver
      ? 'Driver ' + b.assignedDriver + ' has accepted your booking and is on the way to your pick-up.'
      : 'A driver has accepted your booking and is on the way to your pick-up.';
    $('#actions').innerHTML =
      `<a class="btn primary" href="/#track=${encodeURIComponent(b.id)}">Track delivery</a>` +
      `<a class="btn secondary" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener">View invoice</a>` +
      `<a class="btn secondary" href="/#orders">Go to Orders</a>`;
  }

  function onCancelled(b) {
    done = true; clearInterval(poll); clearInterval(tick);
    show('cancelled');
    if (b.cancelReason) $('#cancel-sub').textContent = 'This booking was cancelled: ' + b.cancelReason;
    $('#actions').innerHTML =
      `<a class="btn primary" href="/">Book again</a>` +
      `<a class="btn secondary" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener">View invoice</a>`;
  }

  async function refresh() {
    try {
      const b = await api('/api/bookings/' + encodeURIComponent(id));
      renderSummary(b);
      if (b.status === 'CONFIRMED' || b.status === 'COMPLETED') return onConfirmed(b);
      if (b.status === 'CANCELLED') return onCancelled(b);
      // still searching
      if (b.createdAt) startedAt = new Date(b.createdAt).getTime();
    } catch (err) { /* keep trying */ }
  }

  // cancel
  function wireCancel() {
    const sheet = $('#cancelSheet');
    $('#cancelBtn').addEventListener('click', () => { $('#cRef').textContent = id; sheet.classList.add('open'); });
    sheet.addEventListener('click', (e) => { if (e.target === sheet || e.target.closest('[data-close]')) sheet.classList.remove('open'); });
    $('#cConfirm').addEventListener('click', async () => {
      $('#cConfirm').disabled = true;
      try {
        const b = await api('/api/bookings/' + encodeURIComponent(id) + '/cancel', { method: 'POST', body: JSON.stringify({ reason: $('#cReason').value.trim() }) });
        sheet.classList.remove('open'); onCancelled(b);
      } catch (err) { toast(err.message, true); $('#cConfirm').disabled = false; }
    });
  }

  if (!id) { location.href = '/'; return; }
  wireCancel();
  refresh();
  poll = setInterval(() => { if (!done) refresh(); }, 10000);
  tick = setInterval(() => { if (!done) $('#timer').textContent = fmtElapsed(Date.now() - startedAt); }, 1000);
})();
