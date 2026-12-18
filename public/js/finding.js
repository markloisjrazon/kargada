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

  const TIP_MAX = 1000;
  const tipOf = (b) => (b.tip && b.tip.amount) || 0;
  let tipPick = 0;

  function renderTip(b) {
    const card = $('#tipCard');
    const open = (b.status === 'SEARCHING' || b.status === 'PENDING') && !b.interisland;
    card.hidden = !open;
    if (!open) return;
    const now = tipOf(b);
    $('#tipNow').hidden = !now;
    $('#tipNow').textContent = now ? 'Your tip: ' + peso(now) + ' — thank you! You can add more.' : '';
    const left = TIP_MAX - now;
    card.querySelectorAll('.tip-chip').forEach((c) => { c.disabled = Number(c.dataset.tip) > left; });
    if (left < 20) { $('#tipAdd').disabled = true; $('#tipAdd').textContent = 'Maximum tip reached'; }
  }

  function setPick(n) {
    tipPick = n;
    const b = $('#tipAdd');
    b.disabled = !(n >= 20);
    b.textContent = n >= 20 ? 'Add ₱' + n.toLocaleString('en-PH') + ' tip' : 'Add tip';
  }

  function wireTip() {
    const card = $('#tipCard');
    card.addEventListener('click', (e) => {
      const c = e.target.closest('.tip-chip');
      if (!c || c.disabled) return;
      card.querySelectorAll('.tip-chip').forEach((x) => x.classList.toggle('on', x === c));
      $('#tipCustom').value = '';
      setPick(Number(c.dataset.tip));
    });
    $('#tipCustom').addEventListener('input', (e) => {
      card.querySelectorAll('.tip-chip').forEach((x) => x.classList.remove('on'));
      const n = Math.floor(Number(e.target.value));
      setPick(Number.isFinite(n) ? n : 0);
    });
    $('#tipAdd').addEventListener('click', async () => {
      if (!(tipPick >= 20)) return;
      $('#tipAdd').disabled = true;
      try {
        const b = await api('/api/bookings/' + encodeURIComponent(id) + '/tip', { method: 'POST', body: JSON.stringify({ amount: tipPick }) });
        toast('Tip added — ₱' + tipPick.toLocaleString('en-PH') + ' goes to your driver.');
        card.querySelectorAll('.tip-chip').forEach((x) => x.classList.remove('on'));
        $('#tipCustom').value = '';
        setPick(0);
        renderSummary(b);
      } catch (err) { toast(err.message, true); $('#tipAdd').disabled = false; }
    });
  }

  let etaAt = 0;
  function renderEta(b) {
    const open = b.status === 'SEARCHING' || b.status === 'PENDING';
    const card = $('#etaCard');
    etaAt = open && b.confirmEta ? Date.parse(b.confirmEta.at) : 0;
    card.hidden = !open || !(etaAt || b.incentive);
    $('#etaLead').hidden = !b.incentive;
    $('#etaBox').hidden = !etaAt;
    $('#timer').hidden = Boolean(etaAt);
    tickEta();
  }
  function tickEta() {
    if (!etaAt) { $('#etaLate').hidden = true; return; }
    const left = Math.max(0, Math.round((etaAt - Date.now()) / 1000));
    const m = Math.floor(left / 60), sec = left % 60;
    $('#etaClock').innerHTML = String(m).padStart(2, '0') + '<i>m</i> ' + String(sec).padStart(2, '0') + '<i>s</i>';
    $('#etaBox').hidden = left === 0;
    $('#etaLate').hidden = left > 0;
  }

  function renderSummary(b) {
    const last = b.destinations[b.destinations.length - 1];
    $('#summary').innerHTML = `
      <div class="kv"><span>Order</span><span>${esc(b.id)}</span></div>
      <div class="kv"><span>From</span><span>${esc(short(b.pickup.label))}</span></div>
      <div class="kv"><span>To</span><span>${esc(short(last.label))}</span></div>
      <div class="kv"><span>Vehicle</span><span>${esc(b.quote.vehicle.name)}</span></div>
      <div class="kv${tipOf(b) ? '' : ' total'}"><span>${tipOf(b) ? 'Delivery' : 'Total'}</span><span>${peso(b.quote.total)}</span></div>
      ${tipOf(b) ? `<div class="kv"><span>Driver tip</span><span>${peso(tipOf(b))}</span></div>
      <div class="kv total"><span>Total to pay</span><span>${peso(b.quote.total + tipOf(b))}</span></div>` : ''}`;
    renderTip(b);
    renderEta(b);
    $('#invoiceLink').href = '/invoice/' + encodeURIComponent(b.id);
  }

  function show(state) {
    ['searching', 'found', 'cancelled'].forEach((s) => ($('#state-' + s).hidden = s !== state));
  }

  function onConfirmed(b) {
    done = true; clearInterval(poll); clearInterval(tick);
    $('#tipCard').hidden = true; $('#etaCard').hidden = true;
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
  wireTip();
  refresh();
  poll = setInterval(() => { if (!done) refresh(); }, 10000);
  tick = setInterval(() => { if (!done) { $('#timer').textContent = fmtElapsed(Date.now() - startedAt); tickEta(); } }, 1000);
})();
