/* ===================================================================
   KARGADA — admin dashboard
   Every customer order, newest first. Confirm, complete or cancel.
   =================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const peso = (n) =>
    '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (l) => String(l || '').split(',')[0];
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—'
      : d.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };

  const LABEL = { SEARCHING: 'Finding driver', PENDING: 'Awaiting', CONFIRMED: 'Driver assigned', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
  const state = { bookings: [], customers: 0, filter: 'ALL', query: '', cancelId: null, seen: null,
    tab: 'orders', people: [], custQuery: '' };

  function toast(msg, err) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast show' + (err ? ' error' : '');
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.className = 'toast'), 3200);
  }

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    if (res.status === 401) { location.href = '/login?next=/admin'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  // -------------------------------------------------------------- data --
  async function load(quiet) {
    try {
      const data = await api('/api/admin/bookings');
      const before = state.seen;
      state.bookings = data.bookings;
      state.customers = data.customers;
      state.seen = new Set(data.bookings.map((b) => b.id));
      if (before) {
        const fresh = data.bookings.filter((b) => !before.has(b.id)).length;
        if (fresh) toast(fresh + ' new order' + (fresh > 1 ? 's' : '') + ' received.');
      }
      $('#updatedAt').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) +
        ' · refreshes every 20 seconds';
      render();
    } catch (err) {
      if (!quiet) toast(err.message, true);
    }
  }

  function etaText(at) {
    const left = Math.max(0, Math.round((Date.parse(at) - Date.now()) / 1000));
    return left ? 'Confirming in ' + String(Math.floor(left / 60)).padStart(2, '0') + 'm ' + String(left % 60).padStart(2, '0') + 's' : 'Countdown ended';
  }
  setInterval(() => {
    document.querySelectorAll('[data-eta-at]').forEach((el) => {
      const t = etaText(el.dataset.etaAt);
      if (el.textContent !== t) el.textContent = t;
      el.classList.toggle('late', t === 'Countdown ended');
    });
  }, 1000);

  async function setFinding(id, patch) {
    try {
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/finding', { method: 'POST', body: JSON.stringify(patch) });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      render();
      toast('incentive' in patch ? (patch.incentive ? 'Incentive message shown to the customer.' : 'Incentive message hidden.') : patch.etaMinutes ? 'Countdown started — the customer sees it now.' : 'Countdown hidden.');
      if ($('#detailSheet').classList.contains('open')) openDetail(id);
    } catch (err) { toast(err.message, true); }
  }
  // ---------------------------------------------------------- waiting time --
  const hm = (min) => (min >= 60 ? Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '') : min + ' min');
  /** Same rule as the server: free time first, then every started hour at the hourly rate. */
  function waitNow(el) {
    const start = Date.parse(el.dataset.waitStart);
    const end = el.dataset.waitEnd ? Date.parse(el.dataset.waitEnd) : Date.now();
    const minutes = Math.max(0, Math.floor((end - start) / 60000));
    const free = Number(el.dataset.waitFree) || 0;
    const hours = Math.ceil(Math.max(0, minutes - free) / 60);
    const rate = Number(el.dataset.waitRate) || 0;
    const left = free - minutes;
    return `<b>${hm(minutes)}</b> waited · ` + (hours ? `${hours} h billed × ${peso(rate)} = <b>${peso(hours * rate)}</b>` : `free time${left > 0 ? ' — ' + hm(left) + ' left' : ''}`) +
      (!el.dataset.waitEnd && hours ? ` <small>· next hour at ${hm(free + hours * 60)}</small>` : '');
  }
  const tickWaits = () => document.querySelectorAll('[data-wait-start]').forEach((el) => { const t = waitNow(el); if (el.innerHTML !== t) el.innerHTML = t; });
  setInterval(tickWaits, 15000);
  const hrs = (h) => { const n = Number(h); return (Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, '')) + (n === 1 ? ' hour' : ' hours'); };
  function openWaitFee(id, wid) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    const w = wid ? (b.waitInfo || []).find((x) => x.id === wid) : null;
    const def = b.waitDefaults || { ratePerHour: 100 };
    const f = $('#waitFeeForm');
    f.dataset.order = id;
    f.id.value = w ? w.id : '';
    const stops = [[0, 'Pick-up']].concat((b.destinations || []).map((d, i) => [i + 1, b.destinations.length > 1 ? 'Drop-off ' + (i + 1) : 'Drop-off']), [[-1, 'All stops (whole trip)']]);
    f.stop.innerHTML = stops.map(([n, t]) => `<option value="${n}">${t}</option>`).join('');
    const lastStop = (b.destinations || []).length;
    f.stop.value = String(w ? w.stop : lastStop);
    f.ratePerHour.value = w ? w.ratePerHour : def.ratePerHour;
    f.hours.value = w ? w.hours : '';
    f.note.value = w ? w.note || '' : '';
    $('#waitFeeOrder').textContent = 'Order ' + id;
    $('#waitFeeTitle').textContent = w ? 'Edit waiting fee' : 'Add waiting fee';
    $('#waitFeeSave').textContent = w ? 'Save changes' : 'Add to invoice';
    $('#waitFeeError').textContent = '';
    waitFeeTotal();
    openModal($('#waitFeeSheet'));
    setTimeout(() => (w ? f.ratePerHour : f.hours).focus(), 50);
  }
  function waitFeeTotal() {
    const f = $('#waitFeeForm');
    const b = state.bookings.find((x) => x.id === f.dataset.order);
    const rate = Number(f.ratePerHour.value), h = Number(f.hours.value);
    const fee = rate > 0 && h > 0 ? Math.round(rate * h * 100) / 100 : 0;
    const old = f.id.value && b ? ((b.waitInfo || []).find((x) => x.id === f.id.value) || {}).charged || 0 : 0;
    const vat = !b || (b.vatType || 'vatable') === 'vatable';
    const add = vat ? fee : Math.round(fee / 1.12 * 100) / 100;
    $('#waitFeeTotal').innerHTML = fee
      ? `<div><span>Waiting fee</span><b>${hrs(h)} × ${peso(rate)} = ${peso(fee)}</b></div>` +
        (vat ? '' : `<div><span>Without VAT (${esc(b.vatType.replace('_', '-'))})</span><b>${peso(add)}</b></div>`) +
        (b ? `<div><span>New order total</span><b>${peso(b.quote.total - old + add)}</b></div>` : '')
      : '<span class="muted">Enter the rate and the hours to see the fee.</span>';
  }
  document.addEventListener('input', (e) => { if (e.target.closest('#waitFeeForm')) waitFeeTotal(); });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('#waitFeeForm');
    if (!f) return;
    e.preventDefault();
    const rate = Number(f.ratePerHour.value), h = Number(f.hours.value);
    if (!(rate > 0)) { $('#waitFeeError').textContent = 'Enter the waiting fee per hour.'; f.ratePerHour.focus(); return; }
    if (!(h > 0)) { $('#waitFeeError').textContent = 'Enter the hours of waiting.'; f.hours.focus(); return; }
    $('#waitFeeSave').disabled = true;
    try {
      const id = f.dataset.order;
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/waiting', { method: 'POST',
        body: JSON.stringify({ action: 'manual', id: f.id.value || undefined, stop: Number(f.stop.value), hours: h, ratePerHour: rate, note: f.note.value }) });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      closeModal($('#waitFeeSheet'));
      render();
      if ($('#detailSheet').classList.contains('open')) openDetail(id);
      toast((f.id.value ? 'Waiting fee updated.' : 'Waiting fee added to the invoice.') + ' Total now ' + peso(updated.quote.total) + '.');
    } catch (err) { $('#waitFeeError').textContent = err.message; }
    finally { $('#waitFeeSave').disabled = false; }
  });
  const localInput = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

  function waitBlock(b) {
    if (b.interisland || !(b.status === 'CONFIRMED' || b.status === 'COMPLETED')) return '';
    const waits = b.waitInfo || [];
    const def = b.waitDefaults || { freeMinutes: 60, ratePerHour: 100 };
    const stops = [[0, 'Pick-up']].concat((b.destinations || []).map((d, i) => [i + 1, b.destinations.length > 1 ? 'Drop-off ' + (i + 1) : 'Drop-off']));
    const free = stops.filter(([n]) => !waits.some((w) => w.stop === n && w.mode !== 'manual'));
    const total = waits.reduce((t, w) => t + (w.charged || 0), 0);
    return `<h4 class="mini-title">Waiting time</h4>
      <div class="wait-admin" data-wait-order="${esc(b.id)}">
        <div class="wait-top"><span class="muted small">Type the hours and rate, or record start and end times below.</span><button class="btn primary sm" type="button" data-act="WAIT_FEE" data-id="${esc(b.id)}">+ Add waiting fee</button></div>
        ${waits.map((w) => w.mode === 'manual' ? `<div class="wait-row manual">
          <div class="wait-head"><b>${esc(w.stopName)}</b> <span class="wait-done">Typed-in fee</span>${w.note ? `<small>${esc(w.note)}</small>` : ''}</div>
          <div class="wait-now-fixed"><b>${hrs(w.hours)}</b> × ${peso(w.ratePerHour)}/hour = <b>${peso(w.hours * w.ratePerHour)}</b></div>
          <div class="wait-btns">
            <button class="btn secondary sm" data-act="WAIT_FEE" data-id="${esc(b.id)}" data-wait="${esc(w.id)}">Edit</button>
            <button class="btn ghost-danger sm" data-act="WAIT_REMOVE" data-id="${esc(b.id)}" data-wait="${esc(w.id)}">Remove</button>
          </div></div>` : `<div class="wait-row${w.running ? ' running' : ''}">
          <div class="wait-head"><b>${esc(w.stopName)}</b> ${w.running ? '<span class="wait-live">● Waiting now</span>' : '<span class="wait-done">Ended</span>'}
            <small>${when(w.startedAt)}${w.endedAt ? ' → ' + when(w.endedAt) : ''} · ${peso(w.ratePerHour)}/hour${w.freeMinutes ? ' after ' + hm(w.freeMinutes) + ' free' : ', no free time'}</small></div>
          <div class="wait-now" data-wait-start="${esc(w.startedAt)}" data-wait-end="${esc(w.endedAt || (w.running ? '' : (b.completedAt || '')))}" data-wait-free="${w.freeMinutes}" data-wait-rate="${w.ratePerHour}"></div>
          <div class="wait-btns">
            ${w.running ? `<button class="btn primary sm" data-act="WAIT_STOP" data-id="${esc(b.id)}" data-wait="${esc(w.id)}">Stop now</button>` : ''}
            <button class="btn secondary sm" data-act="WAIT_EDIT" data-id="${esc(b.id)}" data-wait="${esc(w.id)}">Edit</button>
            <button class="btn ghost-danger sm" data-act="WAIT_REMOVE" data-id="${esc(b.id)}" data-wait="${esc(w.id)}">Remove</button>
          </div></div>`).join('')}
        ${total ? `<p class="wait-sum">Waiting fee on this order: <b>${peso(total)}</b> — already in the total below.${b.paidAt ? ' <b class="neg">The order was marked paid before this — collect the waiting fee from the customer.</b>' : ''}</p>` : ''}
        ${free.length || waits.length ? `<form class="wait-form" data-wait-form="${esc(b.id)}" ${free.length ? '' : 'hidden'}>
          <input type="hidden" name="id" value="">
          <div class="wait-grid">
            <label>Stop<select class="input sm" name="stop">${stops.map(([n, t]) => `<option value="${n}"${free.some(([f]) => f === n) ? '' : ' disabled'}>${t}</option>`).join('')}</select></label>
            <label>Waiting started<input class="input sm" type="datetime-local" name="startedAt" value="${localInput(new Date().toISOString())}" required></label>
            <label>Ended <small>(blank = still waiting)</small><input class="input sm" type="datetime-local" name="endedAt"></label>
            <label>Rate per hour (₱)<input class="input sm" type="number" name="ratePerHour" min="1" max="5000" step="1" value="${def.ratePerHour}"></label>
            <label>Free time (minutes)<input class="input sm" type="number" name="freeMinutes" min="0" max="1440" step="1" value="${def.freeMinutes}"></label>
          </div>
          <div class="wait-btns"><button class="btn primary sm" type="submit" data-wait-submit>Start waiting time</button>
            <button class="btn ghost sm" type="button" data-act="WAIT_CANCEL" data-id="${esc(b.id)}" hidden>Cancel edit</button></div>
          <p class="muted small">Every started hour after the free time is charged and added to the order total, the customer's Orders page and the invoice. While it's still waiting, the charge goes up by itself each hour.</p>
        </form>` : ''}
      </div>`;
  }

  async function sendWait(id, payload, msg) {
    try {
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/waiting', { method: 'POST', body: JSON.stringify(payload) });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      render();
      toast(msg + ' Total now ' + peso(updated.quote.total) + '.');
      if ($('#detailSheet').classList.contains('open')) openDetail(id);
    } catch (err) { toast(err.message, true); }
  }
  function waitEdit(id, wid) {
    const b = state.bookings.find((x) => x.id === id);
    const w = b && (b.waitInfo || []).find((x) => x.id === wid);
    const f = document.querySelector(`[data-wait-form="${CSS.escape(id)}"]`);
    if (!w || !f) return;
    f.hidden = false;
    f.id.value = w.id;
    [...f.stop.options].forEach((o) => { o.disabled = Number(o.value) !== w.stop && o.disabled; });
    f.stop.querySelector(`option[value="${w.stop}"]`).disabled = false;
    f.stop.value = String(w.stop);
    f.startedAt.value = localInput(w.startedAt);
    f.endedAt.value = localInput(w.endedAt);
    f.ratePerHour.value = w.ratePerHour;
    f.freeMinutes.value = w.freeMinutes;
    f.querySelector('[data-wait-submit]').textContent = 'Save changes';
    f.querySelector('[data-act="WAIT_CANCEL"]').hidden = false;
    f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-wait-form]');
    if (!f) return;
    e.preventDefault();
    const iso = (v) => (v ? new Date(v).toISOString() : '');
    if (!f.startedAt.value) { toast('Enter the time the waiting started.', true); return; }
    sendWait(f.dataset.waitForm, { action: 'save', id: f.id.value || undefined, stop: Number(f.stop.value),
      startedAt: iso(f.startedAt.value), endedAt: iso(f.endedAt.value), ratePerHour: Number(f.ratePerHour.value), freeMinutes: Number(f.freeMinutes.value) },
      f.id.value ? 'Waiting time updated.' : 'Waiting time started.');
  });

  document.addEventListener('change', (e) => {
    const c = e.target.closest('input[data-act="INCENTIVE"]');
    if (c) setFinding(c.dataset.id, { incentive: c.checked });
  });

  async function markTip(id, action) {
    try {
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/tip', { method: 'POST', body: JSON.stringify({ action }) });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      render();
      toast(action === 'received' ? 'Tip marked as received.' : 'Tip marked as added on the trucking partner.');
      if ($('#detailSheet').classList.contains('open')) openDetail(id);
    } catch (err) { toast(err.message, true); }
  }

  async function setStatus(id, status, reason) {
    try {
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/status', {
        method: 'POST', body: JSON.stringify({ status, reason })
      });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      render();
      document.dispatchEvent(new CustomEvent('kargada:order-updated', { detail: { id } }));
      toast('Order ' + id + ' ' + LABEL[status].toLowerCase() + '.');
      if ($('#detailSheet').classList.contains('open')) openDetail(id);
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ------------------------------------------------------------ render --
  function renderStats() {
    const count = (s) => state.bookings.filter((b) => b.status === s).length;
    const revenue = state.bookings
      .filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED')
      .reduce((t, b) => t + b.quote.total, 0);
    const tiles = [
      ['Finding a driver', count('SEARCHING'), 'hot'],
      ['Confirmed', count('CONFIRMED')],
      ['Completed', count('COMPLETED')],
      ['Cancelled', count('CANCELLED')],
      ['Booked revenue', peso(revenue)],
      ['Customers', state.customers]
    ];
    $('#stats').innerHTML = tiles.map(([k, v, hot]) =>
      `<div class="stat${hot ? ' hot' : ''}"><span>${k}</span><b>${v}</b></div>`).join('');
    $$('#filters .seg').forEach((b) => {
      const n = b.dataset.filter === 'ALL' ? state.bookings.length : count(b.dataset.filter);
      b.textContent = (b.dataset.filter === 'ALL' ? 'All' : LABEL[b.dataset.filter]) + ' (' + n + ')';
    });
  }

  function matches(b) {
    if (state.filter !== 'ALL' && b.status !== state.filter) return false;
    if (!state.query) return true;
    const c = b.contact || {};
    const hay = [b.id, b.invoiceNo, c.name, c.phone, c.email, c.company, b.pickup.label,
      ...b.destinations.map((d) => d.label), b.quote.vehicle.name].join(' ').toLowerCase();
    return hay.includes(state.query);
  }

  function actionButtons(b, big) {
    const sz = big ? '' : ' sm';
    const out = [];
    if (b.status === 'SEARCHING' || b.status === 'PENDING') out.push(`<button class="btn primary${sz}" data-act="DRIVER" data-id="${esc(b.id)}">${b.driver ? 'Review &amp; approve' : 'Assign driver'}</button>`);
    if (b.status === 'CONFIRMED') out.push(`<button class="btn primary${sz}" data-act="COMPLETED" data-id="${esc(b.id)}">Mark completed</button>`);
    // Live monitoring: the customer's tracking page (map, driver location, every step), opened in a new tab.
    if (big && b.status !== 'CANCELLED') out.push(`<button class="btn secondary live-btn${sz}" data-act="LIVE" data-id="${esc(b.id)}" title="Open the live tracking map — the same page the customer sees"><span class="live-dot" aria-hidden="true"></span>Live tracking</button>`);
    if (big && b.carrier && b.carrier.trackingUrl && /^https:\/\//.test(b.carrier.trackingUrl)) out.push(`<a class="btn secondary${sz}" href="${esc(b.carrier.trackingUrl)}" target="_blank" rel="noopener" title="Transportify's own tracking page">Transportify tracking</a>`);
    if (b.status === 'CONFIRMED' || b.status === 'COMPLETED') out.push(`<button class="btn secondary${sz}" data-act="DRIVER" data-id="${esc(b.id)}">Edit driver</button>`);
    if ((b.status === 'SEARCHING' || b.status === 'PENDING') && !b.interisland) out.push(`<button class="btn secondary${sz}" data-act="VEHICLE" data-id="${esc(b.id)}" title="Switch to another vehicle; the price follows the size">Change vehicle</button>`);
    if (b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED') out.push(`<button class="btn ghost-danger${sz}" data-act="CANCEL" data-id="${esc(b.id)}">Cancel</button>`);
    if (b.status === 'CANCELLED' && !b.rebookedAs) out.push(`<button class="btn primary${sz}" data-act="REBOOK" data-id="${esc(b.id)}" title="Create a new order with the same details">Rebooking</button>`);
    if (b.rebookedAs) out.push(`<button class="btn ghost${sz} rebook-link" data-act="GOTO" data-id="${esc(b.rebookedAs)}" title="Open the new order">Rebooked → ${esc(b.rebookedAs)}</button>`);
    out.push(`<a class="btn secondary${sz}" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener">Invoice</a>`);
    out.push(`<button class="btn icon-danger${sz}" data-act="DELETE" data-id="${esc(b.id)}" title="Delete order" aria-label="Delete order ${esc(b.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>${big ? ' Delete' : ''}</button>`);
    return out.join('');
  }

  function render() {
    renderStats();
    const list = state.bookings.filter(matches);
    $('#empty').hidden = list.length > 0;
    $('#rows').innerHTML = list.map((b) => {
      const c = b.contact || {};
      const last = b.destinations[b.destinations.length - 1];
      return `
      <tr data-row="${esc(b.id)}" class="${b.status === 'PENDING' ? 'is-pending' : ''}">
        <td><b class="ref">${esc(b.id)}</b><small>${when(b.createdAt)}</small>${b.confirmEta && (b.status === 'SEARCHING' || b.status === 'PENDING') ? `<small class="eta-pill mini" data-eta-at="${esc(b.confirmEta.at)}">${etaText(b.confirmEta.at)}</small>` : ''}${b.tip && b.tip.amount ? `<small class="tip-tag${b.tip.forwardedAt ? ' done' : ''}" title="${b.tip.forwardedAt ? 'Tip added on the trucking partner' : 'Add the same tip on the trucking partner'}">Tip ₱${b.tip.amount.toLocaleString('en-PH')}${b.tip.forwardedAt ? ' ✓' : ''}</small>` : ''}${b.rebookedFrom ? `<small class="rebook-from">Rebooked from ${esc(b.rebookedFrom)}</small>` : ''}</td>
        <td><b>${esc(c.name)}</b><small>+63 ${esc(c.phone)}${c.company ? ' · ' + esc(c.company) : ''}</small></td>
        <td class="route-cell"><span>${esc(short(b.pickup.label))} → ${esc(short(last.label))}</span>
          <small>${b.destinations.length > 1 ? b.destinations.length + ' drop-offs · ' : ''}${b.quote.distanceKm.toFixed(1)} km</small></td>
        <td><span>${esc(b.quote.vehicle.name)}</span><small>${b.schedulingMode === 'schedule' ? when(b.pickupAt) : 'ASAP'}</small>${(() => {
          const extra = (b.quote.services || []).filter((x) => x.id !== 'std_service');
          return extra.length ? `<small class="req-mini" title="${esc(extra.map((x) => x.name).join(', '))}">+ ${esc(extra.map((x) => x.name).join(', '))}</small>` : '';
        })()}</td>
        <td class="num"><b>${peso(b.quote.total)}</b><small>${b.paidAt ? '✓ Paid' : b.paymentNotice ? '⏳ Customer says paid' : ({ billed: 'Billed', cash: 'Cash · unpaid', bank: 'Bank · unpaid' }[b.paymentMethod] || 'Unpaid')}</small></td>
        <td><span class="badge s-${b.status.toLowerCase()}">${LABEL[b.status] || esc(b.status)}</span>${driverLine(b)}</td>
        <td class="actions">${actionButtons(b)}</td>
      </tr>`;
    }).join('');
  }

  // --------------------------------------------------------- customers --
  async function loadCustomers(quiet) {
    try {
      const data = await api('/api/admin/customers');
      state.people = data.customers;
      renderCustomers();
    } catch (err) {
      if (!quiet) toast(err.message, true);
    }
  }

  function renderCustomers() {
    const q = state.custQuery;
    const list = state.people.filter((u) => !q ||
      [u.name, u.email, u.phone].join(' ').toLowerCase().includes(q));
    $('#custTab').textContent = 'Customers (' + state.people.filter((u) => u.role !== 'admin' && u.role !== 'staff').length + ')';
    $('#custEmpty').hidden = list.length > 0;
    $('#custRows').innerHTML = list.map((u) => {
      const initials = String(u.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
      const avatar = u.avatar
        ? `<img class="avatar" src="${esc(u.avatar)}" alt="" referrerpolicy="no-referrer">`
        : `<span class="avatar">${esc(initials)}</span>`;
      const methods = [
        u.google ? '<span class="g">Google</span>' : '',
        u.password ? '<span>Password</span>' : '',
        u.role === 'admin' ? '<span class="a">Admin</span>' : u.role === 'staff' ? '<span class="s">Staff</span>' : ''
      ].join('');
      const self = state.me && u.id === state.me.id;
      const locked = self || u.mainAdmin || !state.isOwner;
      const why = self ? 'You can\'t change your own account' : u.mainAdmin ? 'Main admin account (ADMIN_EMAIL)' : !state.isOwner ? 'Only an Admin can change this' : '';
      const role = `<select class="input role-select r-${esc(u.role || 'customer')}" data-role-user="${esc(u.id)}" ${locked ? `disabled title="${esc(why)}"` : ''}>
          ${ROLE_OPTS.map(([v, l]) => `<option value="${v}" ${(u.role || 'customer') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      const del = locked ? '' : `<button class="btn ghost-danger sm" type="button" data-del-user="${esc(u.id)}" title="Delete this account">Delete</button>`;
      return `
      <tr>
        <td><div class="cust">${avatar}<b>${esc(u.name)}</b></div></td>
        <td><span>${u.email ? esc(u.email) : '—'}</span><small>${u.phone ? '+63 ' + esc(u.phone) : 'No mobile yet'}</small></td>
        <td><span class="method">${methods}</span></td>
        <td>${when(u.createdAt)}</td>
        <td class="num"><b>${u.orders}</b></td>
        <td class="num">${u.active}</td>
        <td class="num">${peso(u.spent)}</td>
        <td>${u.lastOrderAt ? when(u.lastOrderAt) : '—'}</td>
        <td>${role}</td>
        <td>${u.role === 'admin' || u.role === 'staff' ? '<small class="muted">Team</small>'
          : `<label class="paylater-tog"><input type="checkbox" data-paylater-user="${esc(u.id)}" ${u.payLater ? 'checked' : ''} ${state.isOwner ? '' : 'disabled title="Only an Admin can change this"'}> <span>${u.payLater ? 'Approved' : 'Off'}</span></label>`}</td>
        <td class="actions-col">${del}</td>
      </tr>`;
    }).join('');
  }

  // ------------------------------------------------- roles & deletion --
  const ROLE_OPTS = [['customer', 'Customer'], ['staff', 'Staff'], ['admin', 'Admin']];
  const ROLE_PERMS = {
    customer: ['Books trucks and sees only their own orders.', 'No access to the admin dashboard.'],
    staff: ['Opens the admin dashboard: orders, drivers, trucking partners and chat.', 'Can update order status and assign drivers.',
      'Cannot change prices, VAT, rates or alerts, delete orders, or manage accounts.'],
    admin: ['Full access to everything in the admin dashboard.', 'Can change prices, rates and alerts, delete orders, and manage roles and accounts.']
  };
  const roleName = (r) => (ROLE_OPTS.find(([v]) => v === r) || [r, r])[1];
  const pending = { action: null, user: null, role: null, select: null };

  function askRole(select) {
    const u = state.people.find((x) => x.id === select.dataset.roleUser);
    if (!u) return;
    Object.assign(pending, { action: 'role', user: u, role: select.value, select });
    $('#userRef').textContent = u.email || (u.phone ? '+63 ' + u.phone : '');
    $('#userTitle').textContent = `Make ${u.name} ${select.value === 'admin' ? 'an' : 'a'} ${roleName(select.value)}?`;
    $('#userWhat').innerHTML = `Their role changes from <b>${esc(roleName(u.role || 'customer'))}</b> to <b>${esc(roleName(select.value))}</b>. As ${esc(roleName(select.value))} they:`;
    $('#userPerms').innerHTML = ROLE_PERMS[select.value].map((t) => `<li>${esc(t)}</li>`).join('');
    $('#userTypeWrap').hidden = true;
    const btn = $('#userConfirmBtn');
    btn.className = 'btn primary'; btn.disabled = false; btn.textContent = 'Yes, make ' + roleName(select.value);
    openModal($('#userSheet'));
  }

  function askDeleteUser(id) {
    const u = state.people.find((x) => x.id === id);
    if (!u) return;
    Object.assign(pending, { action: 'delete', user: u, role: null, select: null });
    $('#userRef').textContent = u.email || (u.phone ? '+63 ' + u.phone : '');
    $('#userTitle').textContent = `Delete ${u.name}'s account?`;
    $('#userWhat').innerHTML = u.orders
      ? `They are signed out everywhere and can no longer log in. Their email, mobile, password and Google link are erased. Because they have <b>${u.orders} order${u.orders === 1 ? '' : 's'}</b>, those orders and invoices are kept (with their name) for BIR records.`
      : 'They are signed out everywhere and the account is erased completely. They can sign up again later as a new customer.';
    $('#userPerms').innerHTML = '<li><b>This can\'t be undone.</b></li>';
    $('#userTypeWrap').hidden = false; $('#userType').value = '';
    const btn = $('#userConfirmBtn');
    btn.className = 'btn danger'; btn.disabled = true; btn.textContent = 'Delete account';
    openModal($('#userSheet'));
    setTimeout(() => $('#userType').focus(), 50);
  }

  async function confirmUserAction() {
    const { action, user: u, role } = pending;
    if (!u) return;
    const btn = $('#userConfirmBtn'); btn.disabled = true;
    try {
      if (action === 'role') {
        await api('/api/admin/users/' + encodeURIComponent(u.id) + '/role', { method: 'POST', body: JSON.stringify({ role }) });
        toast(`${u.name} is now ${role === 'admin' ? 'an' : 'a'} ${roleName(role)}.`);
      } else {
        const r = await api('/api/admin/users/' + encodeURIComponent(u.id) + '/delete', { method: 'POST', body: '{}' });
        toast(r.kept ? `${u.name}'s account was deleted — their orders are kept for BIR.` : `${u.name}'s account was deleted.`);
      }
      pending.select = null;
      closeModal($('#userSheet'));
      loadCustomers();
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  }

  function wireUsers() {
    $('#custRows').addEventListener('change', (e) => { const s = e.target.closest('[data-role-user]'); if (s) askRole(s); });
    $('#custRows').addEventListener('change', async (e) => {
      const box = e.target.closest('[data-paylater-user]');
      if (!box) return;
      const u = state.people.find((x) => x.id === box.dataset.paylaterUser);
      const on = box.checked;
      if (on && !confirm(`Let ${u ? u.name : 'this customer'} pay after the trip?\n\nTheir trucks can be sent before they pay, so you pay Transportify even if they pay you late — or never. Only approve partners you trust.`)) { box.checked = false; return; }
      box.disabled = true;
      try {
        const r = await api('/api/admin/users/' + encodeURIComponent(box.dataset.paylaterUser) + '/paylater', { method: 'POST', body: JSON.stringify({ on }) });
        if (u) u.payLater = r.user.payLater;
        toast(on ? 'Approved to pay after the trip.' : 'Pay after trip turned off.');
      } catch (err) { box.checked = !on; toast(err.message, true); }
      renderCustomers();
    });
    $('#custRows').addEventListener('click', (e) => { const b = e.target.closest('[data-del-user]'); if (b) askDeleteUser(b.dataset.delUser); });
    $('#userType').addEventListener('input', () => { $('#userConfirmBtn').disabled = $('#userType').value.trim().toUpperCase() !== 'DELETE'; });
    $('#userConfirmBtn').addEventListener('click', confirmUserAction);
    // Closing the prompt without confirming puts the role menu back.
    new MutationObserver(() => { if (!$('#userSheet').classList.contains('open') && state.people) renderCustomers(); })
      .observe($('#userSheet'), { attributes: true, attributeFilter: ['class'] });
  }

  function showTab(tab) {
    state.tab = tab;
    $$('.admin-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    $('#ordersSection').hidden = tab !== 'orders';
    $('#customersSection').hidden = tab !== 'customers';
    $('#ratesSection').hidden = tab !== 'rates';
    $('#driversSection').hidden = tab !== 'drivers';
    $('#partnersSection').hidden = tab !== 'partners';
    $('#financeSection').hidden = tab !== 'finance';
    $('#dispatchSection').hidden = tab !== 'dispatch';
    $('#notifySection').hidden = tab !== 'notifications';
    $('#opsSection').hidden = tab !== 'operations';
    document.body.classList.toggle('tab-dispatch', tab === 'dispatch' || tab === 'notifications');
    $('#stats').hidden = tab === 'finance' || tab === 'dispatch' || tab === 'notifications' || tab === 'operations';
    if (tab === 'notifications') window.KargadaNotify.load();
    if (tab === 'operations') window.KargadaOps.load();
    $('#pageTitle').textContent = { orders: 'Orders', dispatch: 'Dispatch Center', notifications: 'Notification Center', customers: 'Customers', rates: 'Rates', drivers: 'Drivers', partners: 'Trucking partners', finance: 'Finance', operations: 'Operations' }[tab];
    if (tab === 'dispatch') window.KargadaDispatch.load();
    if (tab === 'drivers') { loadDrivers(); window.KargadaApps && window.KargadaApps.load(); }
    if (tab === 'partners') loadPartners();
    if (tab === 'customers') loadCustomers();
    if (tab === 'rates') loadRates();
    if (tab === 'finance') window.KargadaFinance.load();
  }

  // ----------------------------------------------------------- details --
  /** Everything the customer picked, so the crew sent matches the order. */
  function requestBlock(b) {
    const q = b.quote || {};
    const svc = q.services || [];
    const pref = q.driverPreference;
    const items = svc.map((x) => `<li><span class="req-tick">✓</span><span>${esc(x.name)}</span>
      <b>${x.price > 0 ? peso(x.price) : 'Free'}</b></li>`).join('');
    return `<ul class="req-list">${items || '<li class="muted">No services recorded</li>'}</ul>
      <div class="kv"><span>Driver preference</span><span>${pref ? esc(pref.name) + (pref.fee ? ' · ' + peso(pref.fee) : '') : 'Any available driver'}
        ${b.assignedDriver ? '<br><small>Requested driver: <b>' + esc(b.assignedDriver) + '</b></small>' : ''}</span></div>
      <div class="kv"><span>Payment</span><span>${({ billed: 'Pay after trip', cash: 'Cash to KARGADA', bank: 'Bank transfer' }[b.paymentMethod] || 'Cash (old order)')}</span></div>`;
  }

  function openDetail(id) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    const c = b.contact || {};
    const r = b.recipient || {};
    const kv = (k, v) => (v ? `<div class="kv"><span>${k}</span><span>${v}</span></div>` : '');
    $('#detailTitle').textContent = 'Order ' + b.id;
    $('#detailStatus').textContent = LABEL[b.status] || b.status;
    $('#detailBody').innerHTML = `<div class="dt-grid"><div class="dt-col">
      <h4 class="mini-title">Customer</h4>
      ${kv('Name', esc(c.name))}${kv('Mobile', '+63 ' + esc(c.phone))}${kv('Email', esc(c.email))}
      ${kv('Company', esc(c.company))}${kv('Address', esc(c.address))}${kv('TIN', esc(c.tin))}
      ${kv('Account', b.account ? esc(b.account.name) + ' · ' + esc(b.account.email || '+63 ' + b.account.phone) : 'No account (older order)')}
      <h4 class="mini-title">Route</h4>
      ${[b.pickup, ...b.destinations].map((d, i) => `<div class="sum-stop"><span class="stop-dot ${i ? 'drop' : 'pickup'}">${i && b.destinations.length > 1 ? i : ''}</span><span>${esc(d.label)}
        ${d.details ? `<br><small>${esc(d.details)}</small>` : ''}
        ${d.contactName || d.contactPhone ? `<br><small>👤 ${esc(d.contactName || '—')}${d.contactPhone ? ' · +63 ' + esc(d.contactPhone) : ''}</small>` : ''}
        ${(b.payer || 0) === i && b.payer != null ? '<br><small class="payer-tag">Responsible for payment</small>' : ''}</span></div>`).join('')}
      ${b.requireSignatures === false ? kv('Signatures', 'Not required') : b.requireSignatures ? kv('Signatures', 'Required at every stop') : ''}
      ${b.interisland && b.interisland.legs ? kv('Cost split (admin only)', esc('Road ' + peso(b.interisland.road) + ' (' + b.interisland.roadKm + ' km) · ' +
        b.interisland.legs.map((l) => 'RoRo ' + l.from + ' → ' + l.to + ' ' + peso(l.price)).join(' · '))) : ''}
      ${b.interisland && b.interisland.estimate ? '<p class="comp-box expiring"><b>Estimated interisland price.</b> This route came from the “anywhere” search — check the carrier\'s actual price and adjust the price/markup before approving.</p>' : ''}
      ${b.quote.interisland ? kv('Interisland', esc(b.quote.interisland.from) + ' → ' + esc(b.quote.interisland.to) + ' · ' + esc(b.quote.interisland.transit) + ' by RORO')
        : kv('Distance', b.quote.distanceKm.toFixed(2) + ' km · about ' + b.quote.durationMin + ' min')}
      ${kv('Vehicle', esc(b.quote.vehicle.name))}
      ${b.status === 'SEARCHING' || b.status === 'PENDING' ? `<div class="eta-admin">
        <div><b>Customer countdown</b> <small>Copy the partner's “Confirming in” time. The customer sees the same countdown on their screen.</small></div>
        <div class="eta-admin-row">
          ${b.confirmEta ? `<span class="eta-pill big" data-eta-at="${esc(b.confirmEta.at)}">${etaText(b.confirmEta.at)}</span><small class="eta-by">until ${new Date(b.confirmEta.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</small>` : '<span class="eta-pill off">Not shown</span>'}
          <input class="input sm" id="etaMin" type="number" min="1" max="240" placeholder="min" aria-label="Minutes until confirmation">
          <button class="btn primary sm" data-act="ETA_SET" data-id="${esc(b.id)}">Start countdown</button>
          ${b.confirmEta ? `<button class="btn ghost sm" data-act="ETA_CLEAR" data-id="${esc(b.id)}">Hide</button>` : ''}
        </div>
        <label class="eta-inc"><input type="checkbox" data-act="INCENTIVE" data-id="${esc(b.id)}" ${b.incentive ? 'checked' : ''}> Only tick this if the partner shows high volume / a special incentive on this booking — the customer sees “Due to high volume, we are applying special incentives to speed up your assignment.”</label>
      </div>` : ''}
      ${b.tip && b.tip.amount ? `<div class="tip-admin">
        <div><b>Customer tip: ${peso(b.tip.amount)}</b> <small>100% for the driver · total to collect ${peso(b.quote.total + b.tip.amount)}</small></div>
        <ol>
          <li class="${b.tip.receivedAt ? 'ok' : ''}">${b.tip.receivedAt ? 'Collected from the customer ' + when(b.tip.receivedAt) : 'Collect the tip with the order payment'}</li>
          <li class="${b.tip.forwardedAt ? 'ok' : ''}">${b.tip.forwardedAt ? 'Added on the trucking partner ' + when(b.tip.forwardedAt) : 'Add the same ' + peso(b.tip.amount) + ' tip on the trucking partner (Transportify → booking → <b>Add Tip</b>)'}</li>
        </ol>
        <div class="tip-admin-btns">
          ${b.tip.receivedAt ? '' : `<button class="btn secondary sm" data-act="TIP_RECEIVED" data-id="${esc(b.id)}">Tip received</button>`}
          ${b.tip.forwardedAt ? '' : `<button class="btn primary sm" data-act="TIP_FORWARDED" data-id="${esc(b.id)}">Added on Transportify</button>`}
        </div>
      </div>` : ''}
      ${kv('Pick-up', b.schedulingMode === 'schedule' ? when(b.pickupAt) : 'As soon as possible')}
      ${kv('Recipient', esc([r.name, r.phone && '+63 ' + r.phone].filter(Boolean).join(' · ')))}
      <h4 class="mini-title">Customer request</h4>
      ${requestBlock(b)}
      ${b.notes ? `<div class="req-notes"><span>Notes from customer</span><p>${esc(b.notes)}</p></div>` : ''}
      <h4 class="mini-title">Driver &amp; truck</h4>
      ${b.driver ? `${kv('Driver', esc(b.driver.name))}${kv('Mobile', b.driver.phone ? '+63 ' + esc(b.driver.phone) : '')}${kv('License', esc(b.driver.licenseNo))}
        ${kv('Truck', esc([b.driver.vehicleColor, b.driver.vehicleModel].filter(Boolean).join(' ') || '') + (b.driver.vehicleModel || b.driver.vehicleColor ? ' · ' : '') + esc(b.driver.vehicleType))}
        ${kv('Plate no.', '<b class="plate-tag">' + esc(b.driver.plateNumber) + '</b>')}
        ${kv('License', esc([b.driver.licenseType, b.driver.licenseExpiry && 'exp. ' + b.driver.licenseExpiry, b.driver.licenseRestrictions].filter(Boolean).join(' · ')))}
        ${kv('OR / CR', esc([b.driver.orNumber && 'OR ' + b.driver.orNumber, b.driver.crNumber && 'CR ' + b.driver.crNumber, b.driver.registrationExpiry && 'exp. ' + b.driver.registrationExpiry].filter(Boolean).join(' · ')))}
        ${(() => { const c = complianceOf(b.driver); return c.status === 'ok' ? '' : `<p class="comp-box ${c.status}">${c.blocking.concat(c.warnings).map(esc).join(' · ')}</p>`; })()}
        ${kv('Notes', esc(b.driver.notes))}
        ${kv('Last edited', when(b.driver.updatedAt) + ' by ' + esc(b.driver.updatedBy || '—'))}
        ${b.status === 'SEARCHING' || b.status === 'PENDING' ? '<p class="muted small">Saved, not yet approved.</p>' : ''}`
        : `<p class="muted small">${b.assignedDriver ? esc(b.assignedDriver) + ' — no contact or truck details yet. Use <b>Edit driver</b> to add them.' : 'No driver yet.'}</p>`}
      <h4 class="mini-title">Payment</h4>
      <div id="adminPay">${payBlock(b)}</div>
      ${b.interisland || (b.quote && b.quote.interisland) ? '' : `<h4 class="mini-title">Transportify</h4><div id="adminCarrier">${carrierBlock(b)}</div>`}
      <h4 class="mini-title">Live tracking</h4>
      <div id="adminTrack">${trackBlock(b)}</div>
      </div><div class="dt-col">
      ${waitBlock(b)}
      <h4 class="mini-title">Charges</h4>
      ${b.pricingInfo && b.pricingInfo.cost ? `<div class="kv admin-only"><span>Your cost · margin</span><span>${peso(b.pricingInfo.cost)} · <b class="${b.pricingInfo.margin < 0 ? 'neg' : 'pos'}">${peso(b.pricingInfo.margin)}</b> (${b.pricingInfo.markupPct}%)</span></div>` : ''}
      ${(b.pricingInfo && b.pricingInfo.history || []).map((h) => `<div class="kv admin-only"><span>Price changed ${when(h.at)}</span><span>${peso(h.from)} → ${peso(h.to)} · ${esc(h.by)}</span></div>`).join('')}
      ${b.quote.lines.map((l) => kv(esc(l.label), peso(l.amount))).join('')}
      <div class="kv total"><span>Total (VAT inclusive)</span><span>${peso(b.quote.total)}</span></div>
      <h4 class="mini-title">VAT treatment (invoice)</h4>
      <div class="vat-box" data-vat-id="${esc(b.id)}">
        <select class="input" data-vat-type ${b.status === 'COMPLETED' || b.status === 'CANCELLED' ? 'disabled' : ''}>
          ${[['vatable', 'VATable — 12% VAT included'], ['zero_rated', 'Zero-rated sale (0% VAT)'], ['exempt', 'VAT-exempt sale']]
            .map(([v, t]) => `<option value="${v}"${(b.vatType || 'vatable') === v ? ' selected' : ''}>${t}</option>`).join('')}
        </select>
        <input class="input" data-vat-ref placeholder="Basis, e.g. buyer's PEZA/BOI cert. no." value="${esc(b.vatReference || '')}"
          ${b.status === 'COMPLETED' || b.status === 'CANCELLED' ? 'disabled' : ''}>
        <button class="btn secondary sm" data-vat-save ${b.status === 'COMPLETED' || b.status === 'CANCELLED' ? 'disabled' : ''}>Apply</button>
      </div>
      <p class="muted small">Zero-rated or exempt removes the 12% VAT from the price. Keep the buyer's supporting document on file.</p>
            <h4 class="mini-title">Customer consent</h4>
      ${(b.consents || []).length ? b.consents.map((c) => kv('Agreed ' + when(c.at),
        Object.entries(c.documents).map(([d, v]) => ({ privacy: 'Privacy Notice', carriage: 'Terms of Carriage', terms: 'Terms of Service' }[d] || d) + ' v' + v).map(esc).join(', ') +
        '<br><small class="muted">IP ' + esc(c.ip || '—') + '</small>')).join('')
        : '<p class="muted small">No consent on record (order placed before consent was required).</p>'}
      <h4 class="mini-title">History</h4>
      ${kv('Placed', when(b.createdAt))}${kv('Confirmed', b.confirmedAt && when(b.confirmedAt))}
      ${kv('Completed', b.completedAt && when(b.completedAt))}
      ${kv('Rebooked from', b.rebookedFrom && esc(b.rebookedFrom) + ' · ' + when(b.rebookedAt) + ' by ' + esc(b.rebookedBy || '—'))}
      ${kv('Rebooked as', b.rebookedAs && esc(b.rebookedAs) + ' · ' + when(b.rebookedAt) + ' by ' + esc(b.rebookedBy || '—'))}
      ${kv('Cancelled', b.cancelledAt && when(b.cancelledAt) + ' by ' + esc(b.cancelledBy || '—') + (b.cancelReason ? ' · ' + esc(b.cancelReason) : ''))}
      <div id="adminChat"></div>
      </div></div>`;
    $('#detailFoot').innerHTML = actionButtons(b, true);
    tickWaits();
    wireTrack(b);
    wireCarrier(b);
    wirePay(b);
    openModal($('#detailSheet'));
    loadAdminChat(b);
  }

  // ------------------------------------------------ admin: Transportify --
  const TF_LABEL = { locating_driver: 'Finding a driver', driver_accept_booking: 'Driver accepted', delivery_in_progress: 'In transit',
    delivery_complete: 'Delivered', delivery_completed: 'Delivered', canceled: 'Cancelled', cancelled: 'Cancelled', locating_driver_timeout: 'No driver found (timed out)' };
  function carrierBlock(b) {
    const c = b.carrier;
    const open = b.status !== 'CANCELLED' && b.status !== 'COMPLETED';
    const active = c && ['locating_driver', 'driver_accept_booking', 'delivery_in_progress'].includes(c.status);
    if (!c || !c.id) {
      return `<p class="muted small">Not sent. ${open ? 'Send it to Transportify to get a driver from their fleet, or assign your own partner driver below.' : ''}</p>
        ${open ? '<div class="track-admin-btns"><button class="btn secondary sm" data-tf="preview">Preview request</button><button class="btn primary sm" data-tf="dispatch">Send to Transportify</button></div>' : ''}
        <pre class="tf-preview" id="tfPreview" hidden></pre>`;
    }
    return `<div class="kv"><span>Transportify booking</span><span><b>#${esc(c.id)}</b> · ${esc(TF_LABEL[c.status] || c.status)}${c.env === 'sandbox' ? ' · <span class="pill-sand">SANDBOX</span>' : ''}</span></div>
      ${c.typeName || c.vehicleType ? `<div class="kv"><span>Vehicle type</span><span>${esc(c.vehicleType || c.typeName)}</span></div>` : ''}
      ${c.driver ? `<div class="kv"><span>Driver</span><span>${esc(c.driver.name)}${c.driver.phone ? ' · ' + esc(c.driver.phone) : ''}${c.plate ? ' · <b class="plate-tag">' + esc(c.plate) + '</b>' : ''}</span></div>` : ''}
      ${c.fee ? `<div class="kv admin-only"><span>Transportify charge (your cost)</span><span>${peso(c.fee)}${c.reimbursements ? ' + ' + peso(c.reimbursements) + ' tolls/parking/waiting' : ''}</span></div>` : ''}
      ${c.trackingUrl ? `<div class="kv"><span>Transportify tracking</span><span><a href="${esc(c.trackingUrl)}" target="_blank" rel="noopener">Open ↗</a></span></div>` : ''}
      ${(c.pod || []).length ? `<div class="kv"><span>Proof of delivery</span><span>${c.pod.map((p, i) => `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.type === 'signature' ? 'Signature' : 'Photo ' + (i + 1))}</a>`).join(' · ')}</span></div>` : ''}
      <div class="kv"><span>Last update</span><span>${c.lastSync ? when(c.lastSync) : 'waiting for first update'}</span></div>
      <div class="track-admin-btns">
        <button class="btn secondary sm" data-tf="sync">Refresh status</button>
        ${active && open ? '<button class="btn ghost-danger sm" data-tf="cancel">Cancel on Transportify</button>' : ''}
        ${!active && open ? '<button class="btn primary sm" data-tf="dispatch">Send again</button>' : ''}
      </div>`;
  }

  function payBlock(b) {
    const m = { billed: 'Pay after trip (approved partner)', cash: 'Cash to KARGADA', bank: 'Bank transfer' }[b.paymentMethod] || 'Cash (old order)';
    const closed = b.status === 'CANCELLED';
    return `<div class="kv"><span>Method</span><span>${m}</span></div>
      <div class="kv"><span>Status</span><span>${b.paidAt ? `<b class="pos">✓ Paid</b> · ${when(b.paidAt)}${b.paidBy ? ' · ' + esc(b.paidBy) : ''}`
        : b.paymentNotice ? `<b class="warn-t">Customer says paid</b> · ref <b>${esc(b.paymentNotice.ref)}</b> · ${when(b.paymentNotice.at)} — check your bank`
        : b.paymentMethod === 'billed' ? 'Billed — collect per partner terms' : '<b class="neg">Not paid yet</b>'}</span></div>
      ${closed ? '' : `<div class="track-admin-btns">${b.paidAt ? '<button class="btn ghost sm" data-pay-act="undo">Undo paid</button>' : '<button class="btn primary sm" data-pay-act="paid">Mark paid</button>'}</div>`}`;
  }

  function wirePay(b) {
    const box = $('#adminPay'); if (!box) return;
    box.onclick = async (e) => {
      const btn = e.target.closest('[data-pay-act]'); if (!btn) return;
      const paid = btn.dataset.payAct === 'paid';
      if (paid && !window.confirm(`Confirm you received ${peso(b.quote.total)} for ${b.id}?`)) return;
      btn.disabled = true;
      try {
        const row = await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/paid', { method: 'POST', body: JSON.stringify({ paid, ref: b.paymentNotice ? b.paymentNotice.ref : '' }) });
        b.paidAt = row.paidAt; box.innerHTML = payBlock(b); toast(paid ? 'Marked paid.' : 'Payment undone.');
        const c = $('#adminCarrier'); if (c) c.innerHTML = carrierBlock(b);
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
  }

  function wireCarrier(b) {
    const box = $('#adminCarrier'); if (!box) return;
    box.onclick = async (e) => {
      const btn = e.target.closest('[data-tf]'); if (!btn) return;
      const act = btn.dataset.tf;
      if (act === 'dispatch' && !window.confirm(`Send order ${b.id} to Transportify now?\n\nThis creates a real Transportify booking (charged to your Transportify account when live).`)) return;
      if (act === 'cancel' && !window.confirm('Cancel this booking on Transportify? It is free only before a driver accepts or within 5 minutes before pick-up.')) return;
      btn.disabled = true;
      try {
        let r;
        try { r = await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/carrier/' + act, { method: 'POST', body: '{}' }); }
        catch (err) {
          if (act !== 'dispatch' || !/Not paid yet/.test(err.message) || !window.confirm('This order is NOT marked paid yet.\n\nSend it to Transportify anyway? You will pay Transportify even if the customer never pays.')) throw err;
          r = await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/carrier/dispatch', { method: 'POST', body: JSON.stringify({ force: true }) });
        }
        if (act === 'preview') { const pre = $('#tfPreview'); pre.hidden = false; pre.textContent = JSON.stringify(r.request, null, 2); btn.disabled = false; return; }
        Object.assign(b, r); box.innerHTML = carrierBlock(b);
        toast({ dispatch: 'Sent to Transportify — finding a driver.', sync: 'Status refreshed.', cancel: 'Cancelled on Transportify.' }[act]);
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
  }

  // ------------------------------------------------ admin: live tracking --
  const TRACK_LABEL = { BOOKED: 'Order placed', DRIVER_ASSIGNED: 'Driver assigned', ON_THE_WAY: 'On the way to pick-up', PICKED_UP: 'Cargo picked up',
    IN_TRANSIT: 'In transit', ON_FERRY: 'On the RoRo ferry', ARRIVED: 'Arrived at drop-off', DELIVERED: 'Delivered', NOTE: 'Update' };
  const agoTxt = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };

  function trackBlock(b) {
    if (b.status === 'CANCELLED') return '<p class="muted small">Order cancelled.</p>';
    const live = b.position && Date.now() - Date.parse(b.position.at) < 10 * 60000;
    const events = (b.trackEvents || []).slice().reverse();
    const open = b.status === 'CONFIRMED';
    return `
      <p class="small">${b.position ? `${live ? '<span class="live-dot"></span><b>Driver is sharing live location</b>' : 'Driver location paused'} · last update ${agoTxt(b.position.at)}${b.position.speed != null ? ' · ' + b.position.speed + ' km/h' : ''}`
        : open ? 'The driver has not shared a location yet. Send them the <b>driver link</b> (Viber/SMS) — they open it on their phone and tap “Start sharing”.' : 'Approve a driver to start live tracking.'}</p>
      <div class="track-admin-btns">
        ${open ? '<button class="btn primary sm" data-trk-driver>Copy driver link</button>' : ''}
        <button class="btn secondary sm" data-trk-customer>Copy customer tracking link</button>
        <button class="btn ghost sm" data-trk-open>Open tracking page</button>
      </div>
      ${open ? `<div class="track-admin-steps">${['ON_THE_WAY', 'PICKED_UP', 'IN_TRANSIT', ...(b.interisland || (b.quote && b.quote.interisland) ? ['ON_FERRY'] : []), 'ARRIVED']
        .map((t) => `<button class="chip-btn${events.some((e) => e.type === t) ? ' done' : ''}" data-trk-step="${t}">${TRACK_LABEL[t]}</button>`).join('')}</div>
      <form class="track-admin-note" data-trk-note>
        <input class="input" name="place" maxlength="120" placeholder="Where? e.g. NLEX Balintawak">
        <input class="input" name="text" maxlength="200" placeholder="Update for the customer, e.g. Light traffic, ETA 3 PM">
        <button class="btn secondary sm" type="submit">Post update</button>
      </form>` : ''}
      ${events.length ? `<ul class="track-admin-log">${events.slice(0, 6).map((e) => `<li><b>${esc(TRACK_LABEL[e.type] || e.type)}</b>${e.place ? ' · ' + esc(e.place) : ''}${e.text ? ' — ' + esc(e.text) : ''}<small>${when(e.at)} · ${esc(e.by === 'driver' ? 'driver' : e.by || '')}</small></li>`).join('')}</ul>` : ''}`;
  }

  function wireTrack(b) {
    const box = $('#adminTrack'); if (!box) return;
    const copy = async (text, msg) => { try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { window.prompt('Copy this link:', text); } };
    const links = async (regenerate) => api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/driver-link', { method: 'POST', body: JSON.stringify({ regenerate: !!regenerate }) });
    box.onclick = async (e) => {
      try {
        if (e.target.closest('[data-trk-driver]')) { const r = await links(); copy(location.origin + r.url, 'Driver link copied — send it to the driver by Viber or SMS.'); return; }
        if (e.target.closest('[data-trk-customer]')) {
          const r = b.status === 'CONFIRMED' ? await links() : await api('/api/bookings/' + encodeURIComponent(b.id) + '/track').then((x) => ({ trackUrl: x.url }));
          copy(location.origin + r.trackUrl, 'Customer tracking link copied.'); return;
        }
        if (e.target.closest('[data-trk-open]')) { const r = await api('/api/bookings/' + encodeURIComponent(b.id) + '/track'); window.open(r.url, '_blank', 'noopener'); return; }
        const st = e.target.closest('[data-trk-step]');
        if (st) { const nb = await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/track-event', { method: 'POST', body: JSON.stringify({ type: st.dataset.trkStep }) }); refreshTrack(nb); toast('Customer tracking updated.'); }
      } catch (err) { toast(err.message, true); }
    };
    box.onsubmit = async (e) => {
      const f = e.target.closest('[data-trk-note]'); if (!f) return;
      e.preventDefault();
      try {
        const nb = await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/track-event', { method: 'POST', body: JSON.stringify({ type: 'NOTE', text: f.text.value, place: f.place.value }) });
        refreshTrack(nb); toast('Update posted to the customer.');
      } catch (err) { toast(err.message, true); }
    };
    function refreshTrack(nb) { Object.assign(b, nb); box.innerHTML = trackBlock(b); }
  }

  // -------------------------------------------- admin: order conversation --
  let chatEditId = null;

  async function loadAdminChat(b) {
    const box = $('#adminChat');
    if (!box) return;
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') {
      box.innerHTML = '<h4 class="mini-title">Conversation</h4><p class="muted small">Chat opens once a driver is assigned.</p>';
      return;
    }
    let data;
    try { data = await api('/api/bookings/' + encodeURIComponent(b.id) + '/messages'); }
    catch (err) { box.innerHTML = '<p class="muted small">Could not load the conversation.</p>'; return; }
    const msgs = data.messages || [];
    box.innerHTML = `
      <h4 class="mini-title">Conversation — driver ${esc(data.driver || '')} &amp; customer</h4>
      <div class="admin-chat" id="adminChatLog">${msgs.map((m) => adminBubble(m, data)).join('') || '<p class="muted small">No messages yet.</p>'}</div>
      <form class="chat-form" id="adminChatForm">
        <input type="text" id="adminChatInput" placeholder="Reply as the driver…" autocomplete="off" maxlength="2000">
        <button type="submit" aria-label="Send">➤</button>
      </form>
      <p class="muted small">You send as the driver. Click ✎ to edit a message's text or who sent it.</p>`;
    const log = $('#adminChatLog'); if (log) log.scrollTop = log.scrollHeight;
    $('#adminChatForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = $('#adminChatInput'); const text = inp.value.trim(); if (!text) return;
      inp.value = '';
      try { await api('/api/bookings/' + encodeURIComponent(b.id) + '/messages', { method: 'POST', body: JSON.stringify({ text, as: 'driver' }) }); loadAdminChat(b); }
      catch (err) { toast(err.message, true); inp.value = text; }
    });
    $$('#adminChatLog [data-edit]').forEach((el) => el.addEventListener('click', () => startEdit(b, el.dataset.edit)));
    $$('#adminChatLog [data-save]').forEach((el) => el.addEventListener('click', () => saveEdit(b, el.dataset.save)));
  }

  const SENDERS = { customer: 'Customer', driver: 'Driver', admin: 'Support' };

  function adminBubble(m, data) {
    const d = data || {};
    const who = m.sender === 'customer' ? (d.customerName ? d.customerName + ' · Customer' : 'Customer')
      : m.sender === 'driver' ? (d.driverName ? d.driverName + ' · Driver' : 'Driver') : 'KARGADA Support';
    if (chatEditId === m.id) {
      return `<div class="abub ${m.sender}">
        <select class="abub-sender" id="sender-${esc(m.id)}" title="Who sent this message">
          ${Object.keys(SENDERS).map((k) => `<option value="${k}"${k === m.sender ? ' selected' : ''}>${SENDERS[k]}</option>`).join('')}
        </select>
        <input class="abub-edit" id="edit-${esc(m.id)}" value="${esc(m.text)}" maxlength="2000">
        <button class="abub-act" data-save="${esc(m.id)}">Save</button>
      </div>`;
    }
    return `<div class="abub ${m.sender}">
      <span class="abub-who">${esc(who)}${m.editedAt ? ' · edited' : ''}</span>
      <span class="abub-text">${esc(m.text)}</span>
      <button class="abub-act" data-edit="${esc(m.id)}" title="Edit">✎</button>
    </div>`;
  }

  function startEdit(b, mid) { chatEditId = mid; loadAdminChat(b).then(() => { const i = $('#edit-' + mid); if (i) { i.focus(); i.select(); } }); }

  async function saveEdit(b, mid) {
    const inp = $('#edit-' + mid); if (!inp) return;
    const text = inp.value.trim(); if (!text) return;
    try {
      const sel = $('#sender-' + mid);
      await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/messages/' + encodeURIComponent(mid), { method: 'POST', body: JSON.stringify({ text, sender: sel ? sel.value : undefined }) });
      chatEditId = null; loadAdminChat(b); toast('Message updated.');
    } catch (err) { toast(err.message, true); }
  }

  // -------------------------------------------------------------- rates --
  const rs = { data: null, fitId: null, fit: null };
  const num = (v) => (v === '' || v == null ? NaN : Number(v));

  async function loadTransportify() {
    const el = $('#tfPanel'); if (!el) return;
    let t;
    try { t = await api('/api/admin/transportify'); } catch (err) { el.innerHTML = `<p class="muted small">${esc(err.message)}</p>`; return; }
    if (!t.configured) {
      el.innerHTML = `<h4 class="mini-title">Transportify API</h4>
        <p class="small"><b>Not connected.</b> Prices use KARGADA's rate card. When Transportify sends your API key, add it in Railway → Variables as <code>TRANSPORTIFY_API_KEY</code> (sandbox first).</p>
        <p class="muted small">Webhook URL to give Transportify: <code>${esc(t.webhookUrl)}</code> · also set <code>TRANSPORTIFY_WEBHOOK_KEY</code> (any long random text) and give the same key to Transportify.</p>`;
      return;
    }
    const p = t.profile || {};
    el.innerHTML = `<h4 class="mini-title">Transportify API — ${t.env === 'sandbox' ? '<span class="pill-sand">SANDBOX</span>' : '<span class="pill-live">LIVE</span>'}</h4>
      ${t.error ? `<p class="comp-box blocked small">${esc(t.error)}</p>` : ''}
      <p class="small">${p.name ? `Account: <b>${esc(p.name)}</b> · ${esc(p.user_type || '')} · ${esc(p.country_code || '')} · ${esc(p.currency || '')}${p.allow_post_payment ? ' · post-payment allowed' : ''}` : 'Account details unavailable.'}</p>
      <p class="small">Payment type sent: <b>${esc(t.paymentType)}</b> · Auto-send new orders: <b>${t.autoDispatch ? 'ON' : 'OFF (click “Send to Transportify” on each order)'}</b></p>
      <p class="small">Webhook: <code>${esc(t.webhookUrl)}</code> · key ${t.webhookKeySet ? '<b>set ✓</b>' : '<b class="neg">not set</b> — add <code>TRANSPORTIFY_WEBHOOK_KEY</code>'}</p>
      ${(t.mapping || []).length ? `<details class="small"><summary>Vehicle matching (${t.vehicleTypes.length} Transportify types)</summary>
        <table class="mini-table">${t.mapping.map((m) => `<tr><td>${esc(m.kargada)} (${m.capacityKg} kg)</td><td>→ ${esc(m.transportify)}${m.forced ? ' · set' : ' · auto'}</td></tr>`).join('')}</table>
        <p class="muted">Override with <code>TRANSPORTIFY_VEHICLE_MAP</code>, e.g. {"wing_van_32": 123}.</p></details>` : ''}`;
  }

  async function loadRates() {
    loadTransportify();
    try {
      rs.data = await api('/api/admin/rates');
      $('#markupPct').value = rs.data.markupPct;
      renderRates();
    } catch (err) { toast(err.message, true); }
  }

  /** Card → editable row values (supports one or two distance bands). */
  function rowValues(card) {
    const t = card.tiers;
    return { base: card.base, r1: t[0].perKm, to: t.length > 1 ? t[0].to : '', r2: t.length > 1 ? t[1].perKm : '', stop: card.addStop };
  }

  function renderRates() {
    const d = rs.data;
    $('#ratesMeta').textContent = d.updatedAt ? 'Last saved ' + when(d.updatedAt) + ' by ' + (d.updatedBy || '—') : 'Using KARGADA default rates.';
    $('#rateRows').innerHTML = d.vehicles.map((v) => {
      const r = rowValues(v.card);
      const inp = (k, val, step) => `<input class="input rate-in" type="number" min="0" step="${step}" data-k="${k}" value="${val}">`;
      return `<tr data-rate="${esc(v.id)}">
        <td><b>${esc(d.names[v.id] || v.id)}</b>${v.custom ? '<small class="drv-line">edited</small>' : ''}</td>
        <td class="num">${inp('base', r.base, '1')}</td>
        <td class="num">${inp('r1', r.r1, '0.01')}</td>
        <td class="num">${inp('to', r.to, '1')}</td>
        <td class="num">${inp('r2', r.r2, '0.01')}</td>
        <td class="num">${inp('stop', r.stop, '1')}</td>
        <td class="num"><b class="pv" data-pv="${esc(v.id)}"></b></td>
        <td class="rate-acts"><button class="btn secondary sm" data-fit="${esc(v.id)}">Fit</button>
          <button class="btn ghost sm" data-reset="${esc(v.id)}" title="Back to KARGADA default">Reset</button></td>
      </tr>`;
    }).join('');
    updatePreviews();
  }

  function readCard(tr) {
    const g = (k) => num($(`[data-k="${k}"]`, tr).value);
    const base = g('base'), r1 = g('r1'), to = g('to'), r2 = g('r2'), stop = g('stop');
    const tiers = Number.isFinite(to) && to > 0 && Number.isFinite(r2)
      ? [{ to, perKm: r1 }, { to: null, perKm: r2 }] : [{ to: null, perKm: r1 }];
    return { base, addStop: Number.isFinite(stop) ? stop : 0, tiers };
  }

  function priceFor(card, km, markup) {
    let fare = card.base, prev = 0;
    for (const t of card.tiers) {
      const top = t.to == null ? Infinity : t.to;
      fare += Math.max(0, Math.min(km, top) - prev) * t.perKm;
      prev = top;
      if (km <= top) break;
    }
    return fare * (1 + (markup || 0) / 100);
  }

  function updatePreviews() {
    const km = num($('#previewKm').value) || 0;
    const markup = num($('#markupPct').value) || 0;
    $('#pvKm').textContent = km;
    $$('#rateRows [data-rate]').forEach((tr) => {
      const c = readCard(tr);
      const el = $('.pv', tr);
      el.textContent = Number.isFinite(c.base) && Number.isFinite(c.tiers[0].perKm) ? peso(priceFor(c, km, markup)) : '—';
    });
  }

  async function saveRates() {
    const cards = {};
    $$('#rateRows [data-rate]').forEach((tr) => { cards[tr.dataset.rate] = readCard(tr); });
    const err = $('#ratesErr');
    const bad = Object.entries(cards).find(([, c]) => !Number.isFinite(c.base) || !Number.isFinite(c.tiers[0].perKm));
    if (bad) { err.textContent = (rs.data.names[bad[0]] || bad[0]) + ': enter a base fare and a per-km rate.'; err.hidden = false; return; }
    err.hidden = true;
    const btn = $('#saveRates'); btn.disabled = true;
    try {
      rs.data = await api('/api/admin/rates', { method: 'POST', body: JSON.stringify({ cards, markupPct: num($('#markupPct').value) || 0 }) });
      renderRates();
      toast('Rates saved. New quotes use them right away.');
    } catch (e) { err.textContent = e.message; err.hidden = false; }
    finally { btn.disabled = false; }
  }

  function resetRate(id) {
    const v = rs.data.vehicles.find((x) => x.id === id);
    const tr = $(`#rateRows [data-rate="${id}"]`);
    const r = rowValues(v.defaults);
    for (const k of ['base', 'r1', 'to', 'r2', 'stop']) $(`[data-k="${k}"]`, tr).value = r[k];
    updatePreviews();
    toast('Reset to default — press Save rates to keep it.');
  }

  // Fit base + per-km to Transportify quotes (least squares on 2–3 points).
  function openFit(id) {
    rs.fitId = id; rs.fit = null;
    $('#fitTitle').textContent = 'Fit ' + (rs.data.names[id] || id) + ' from quotes';
    $$('#fitSheet [data-fk], #fitSheet [data-fp]').forEach((i) => (i.value = ''));
    $('#fitOut').innerHTML = '';
    $('#fitApply').disabled = true;
    openModal($('#fitSheet'));
  }

  function computeFit() {
    const pts = [0, 1, 2].map((i) => [num($(`#fitSheet [data-fk="${i}"]`).value), num($(`#fitSheet [data-fp="${i}"]`).value)])
      .filter(([k, p]) => k > 0 && p > 0);
    const out = $('#fitOut');
    rs.fit = null; $('#fitApply').disabled = true;
    if (pts.length < 2) { out.innerHTML = '<p class="muted small">Enter at least two quotes.</p>'; return; }
    const n = pts.length, sx = pts.reduce((a, p) => a + p[0], 0), sy = pts.reduce((a, p) => a + p[1], 0);
    const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0), sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-9) { out.innerHTML = '<p class="drv-err">Use quotes with different distances.</p>'; return; }
    const perKm = Math.round(((n * sxy - sx * sy) / den) * 100) / 100;
    const base = Math.round((sy - perKm * sx) / n);
    if (perKm < 0 || base < 0) { out.innerHTML = '<p class="drv-err">These quotes don\'t fit a base + per-km price (check the distances).</p>'; return; }
    const rows = pts.map(([k, p]) => {
      const f = base + perKm * k;
      return `<div class="kv"><span>${k} km · Transportify ${peso(p)}</span><span>KARGADA ${peso(f)} <small class="${Math.abs(f - p) <= 5 ? 'ok' : 'warn'}">${f - p >= 0 ? '+' : ''}${Math.round(f - p)}</small></span></div>`;
    }).join('');
    out.innerHTML = `<div class="fit-res"><b>Base ${peso(base)}</b> + <b>₱${perKm}/km</b></div>${rows}`;
    rs.fit = { base, perKm };
    $('#fitApply').disabled = false;
  }

  function applyFit() {
    if (!rs.fit) return;
    const tr = $(`#rateRows [data-rate="${rs.fitId}"]`);
    $('[data-k="base"]', tr).value = rs.fit.base;
    $('[data-k="r1"]', tr).value = rs.fit.perKm;
    $('[data-k="to"]', tr).value = '';
    $('[data-k="r2"]', tr).value = '';
    closeModal($('#fitSheet'));
    updatePreviews();
    toast('Rates filled in — press Save rates to apply.');
  }

  // ----------------------------------------------------- driver details --
  function driverLine(b) {
    const d = b.driver;
    if (d) return `<small class="drv-line">${esc(d.name)} · <span class="plate-tag">${esc(d.plateNumber)}</span>${b.status === 'SEARCHING' || b.status === 'PENDING' ? ' · not approved' : ''}</small>`;
    if (b.assignedDriver) return `<small class="drv-line warn">${esc(b.assignedDriver)} · details missing</small>`;
    return '';
  }

  // ------------------------------------------------- per-order pricing --
  const pr = { info: null, total: null, dirty: false };
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function fillPrice(b) {
    const p = b.pricingInfo || {};
    pr.info = p; pr.dirty = false;
    const box = $('#priceBox');
    const locked = b.status === 'COMPLETED' || b.status === 'CANCELLED';
    box.classList.toggle('locked', locked);
    $('#pCost').textContent = p.cost ? peso(p.cost) : '—';
    $('#pMarkup').value = p.markupPct != null ? p.markupPct : '';
    $('#pTotal').value = round2(b.quote.total);
    $('#pMarkup').disabled = $('#pTotal').disabled = $('#pSave').disabled = $('#pReset').disabled = locked;
    $('#priceFlag').textContent = p.adjusted ? 'Adjusted' : '';
    priceMeta();
  }

  /** Recompute margin + warnings from the current inputs. */
  function priceMeta() {
    const p = pr.info || {};
    const total = num($('#pTotal').value);
    const transport = total - (p.others || 0);
    const margin = transport - (p.cost || 0);
    const el = $('#pMargin');
    el.textContent = Number.isFinite(margin) && p.cost ? peso(margin) : '—';
    el.className = margin < 0 ? 'neg' : margin < (p.cost || 0) * 0.05 ? 'thin' : 'pos';
    const notes = [];
    if (p.others) notes.push('Includes ' + peso(p.others) + ' extras the customer chose.');
    if (margin < 0) notes.push('Below cost: you lose ' + peso(-margin) + '.');
    notes.push('Default markup ' + p.defaultMarkupPct + '% (change in Rates).');
    $('#pNote').textContent = notes.join(' ');
  }

  function onMarkup() {
    const p = pr.info; const m = num($('#pMarkup').value);
    if (!p || !p.cost || !Number.isFinite(m)) return;
    $('#pTotal').value = round2(p.cost * (1 + m / 100) + (p.others || 0));
    pr.dirty = 'markup'; priceMeta();
  }

  function onTotal() {
    const p = pr.info; const t = num($('#pTotal').value);
    if (p && p.cost && Number.isFinite(t)) $('#pMarkup').value = round2(((t - (p.others || 0)) / p.cost - 1) * 100);
    pr.dirty = 'total'; priceMeta();
  }

  function resetPrice() {
    const p = pr.info; if (!p) return;
    $('#pMarkup').value = p.defaultMarkupPct;
    onMarkup();
  }

  /** Save the price if it was changed. Returns the updated booking, or null if nothing to save. */
  async function savePrice() {
    if (!pr.dirty || !driverId) return null;
    const p = pr.info || {};
    const t = num($('#pTotal').value);
    if (p.cost && t - (p.others || 0) < p.cost &&
        !confirm('This price is below your cost of ' + peso(p.cost + (p.others || 0)) + '. You will lose money on this order. Save anyway?')) {
      throw new Error('Price not saved.');
    }
    const body = pr.dirty === 'markup'
      ? { mode: 'markup', markupPct: num($('#pMarkup').value) }
      : { mode: 'total', total: num($('#pTotal').value) };
    const updated = await api('/api/admin/bookings/' + encodeURIComponent(driverId) + '/price', { method: 'POST', body: JSON.stringify(body) });
    const i = state.bookings.findIndex((x) => x.id === updated.id);
    if (i >= 0) state.bookings[i] = updated;
    pr.dirty = false;
    return updated;
  }

  async function savePriceOnly() {
    const err = $('#driverErr');
    try {
      const u = await savePrice();
      if (!u) return toast('Price unchanged.');
      err.hidden = true; fillPrice(u); render();
      toast('Price updated to ' + peso(u.quote.total) + '.');
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  }

  // ------------------------------------------- driver & vehicle compliance --
  const DOC_FIELDS = ['licenseType', 'licenseExpiry', 'licenseRestrictions', 'orNumber', 'crNumber', 'registrationExpiry'];
  const drv = { list: [], editing: null };
  const STATUS = { ok: ['OK', 's-completed'], expiring: ['Expiring soon', 's-pending'], expired: ['Expired', 's-cancelled'], incomplete: ['Incomplete', 's-searching'] };

  /** Same rules as the server: expired blocks approval; missing/expiring warns. */
  function complianceOf(d) {
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const blocking = [], warnings = [];
    const check = (label, exp) => {
      if (!exp) { warnings.push(label + ' expiry not recorded'); return 'missing'; }
      if (exp < today) { blocking.push(label + ' expired on ' + exp); return 'expired'; }
      if (exp <= soon) { warnings.push(label + ' expires on ' + exp); return 'expiring'; }
      return 'ok';
    };
    const lic = check("Driver's license", d.licenseExpiry);
    const reg = check('Vehicle registration (OR/CR)', d.registrationExpiry);
    if (!d.licenseNo) warnings.push('license number not recorded');
    if (d.licenseType === 'non-professional') warnings.push('non-professional license — drivers for hire need a Professional license');
    else if (!d.licenseType) warnings.push('license type not recorded');
    if (!d.orNumber || !d.crNumber) warnings.push('OR/CR numbers not recorded');
    const status = blocking.length ? 'expired' : [lic, reg].includes('expiring') ? 'expiring' : warnings.length ? 'incomplete' : 'ok';
    return { status, blocking, warnings };
  }

  function showCompliance() {
    const c = complianceOf(driverPayload());
    const box = $('#compBox');
    box.hidden = c.status === 'ok' && !c.warnings.length;
    box.className = 'comp-box ' + c.status;
    box.innerHTML = (c.blocking.length ? '<b>Approval blocked:</b> ' + c.blocking.map(esc).join('; ') + '.<br>' : '') +
      (c.warnings.length ? '<span>' + c.warnings.map(esc).join(' · ') + '</span>' : '');
    if (!$('#driverApprove').hidden) $('#driverApprove').disabled = c.blocking.length > 0;
  }

  function fillSavedPick(selected) {
    $('#savedPick').innerHTML = '<option value="">— New driver —</option>' + drv.list.map((d) =>
      `<option value="${esc(d.id)}"${d.id === selected ? ' selected' : ''}>${esc(d.name)} · ${esc(d.plateNumber)} · ${esc(STATUS[d.compliance.status][0])}</option>`).join('');
  }

  function useSaved() {
    const d = drv.list.find((x) => x.id === $('#savedPick').value);
    const f = $('#driverForm');
    f.elements.savedDriverId.value = d ? d.id : '';
    if (d) {
      for (const k of ['name', 'phone', 'licenseNo', 'vehicleType', 'plateNumber', 'vehicleModel', 'vehicleColor', ...DOC_FIELDS]) {
        f.elements[k].value = d[k] || '';
      }
    }
    showCompliance();
  }

  async function loadDrivers(quiet) {
    try { drv.list = (await api('/api/admin/drivers')).drivers; } catch (e) { if (!quiet) toast(e.message, true); return; }
    const counts = { expired: 0, expiring: 0, incomplete: 0 };
    drv.list.forEach((d) => { if (counts[d.compliance.status] != null) counts[d.compliance.status]++; });
    $('#drvTab').textContent = 'Drivers (' + drv.list.length + ')' + (counts.expired ? ' ⚠' : '');
    $('#drvSummary').innerHTML = [
      counts.expired && `<b class="neg">${counts.expired} with expired documents</b>`,
      counts.expiring && `<b class="thin">${counts.expiring} expiring within 30 days</b>`,
      counts.incomplete && `${counts.incomplete} with missing documents`
    ].filter(Boolean).join(' · ') || (drv.list.length ? '<b class="pos">All documents valid.</b>' : '');
    $('#drvEmpty').hidden = drv.list.length > 0;
    const exp = (d, k) => d[k] ? `<small class="${d[k] < new Date().toISOString().slice(0, 10) ? 'neg' : ''}">exp. ${esc(d[k])}</small>` : '<small class="muted">no expiry</small>';
    $('#drvRows').innerHTML = drv.list.map((d) => `
      <tr>
        <td><b>${esc(d.name)}</b><small>${d.phone ? '+63 ' + esc(d.phone) : 'No mobile'}</small></td>
        <td><span>${esc(d.licenseNo || '—')}</span><small>${esc(d.licenseType || 'type?')}${d.licenseRestrictions ? ' · ' + esc(d.licenseRestrictions) : ''}</small>${exp(d, 'licenseExpiry')}</td>
        <td><span class="plate-tag">${esc(d.plateNumber)}</span><small>${esc([d.vehicleColor, d.vehicleModel].filter(Boolean).join(' ') || d.vehicleType)}</small></td>
        <td><span>OR ${esc(d.orNumber || '—')}</span><small>CR ${esc(d.crNumber || '—')}</small>${exp(d, 'registrationExpiry')}</td>
        <td><span class="badge ${STATUS[d.compliance.status][1]}">${STATUS[d.compliance.status][0]}</span>
          ${d.compliance.blocking.concat(d.compliance.warnings).length ? `<small class="drv-line">${esc(d.compliance.blocking.concat(d.compliance.warnings)[0])}</small>` : ''}</td>
        <td class="actions"><button class="btn secondary sm" data-drv-edit="${esc(d.id)}">Edit</button>
          <button class="btn icon-danger sm" data-drv-arch="${esc(d.id)}" title="Remove from saved drivers">✕</button></td>
      </tr>`).join('');
  }

  /** Edit a saved driver using the same form (without an order). */
  function editProfile(id) {
    const d = drv.list.find((x) => x.id === id) || {};
    drv.editing = id || 'new';
    driverId = null;
    const f = $('#driverForm');
    for (const k of ['name', 'phone', 'licenseNo', 'vehicleType', 'plateNumber', 'vehicleModel', 'vehicleColor', 'notes', ...DOC_FIELDS]) f.elements[k].value = d[k] || '';
    f.elements.savedDriverId.value = d.id || '';
    $('#priceBox').hidden = true;
    $('#savedPickWrap').hidden = true;
    $('#driverRef').textContent = 'Saved drivers';
    $('#driverTitle').textContent = id ? 'Edit ' + d.name : 'Add a driver';
    $('#driverApprove').hidden = true;
    $('#driverSave').textContent = 'Save driver';
    $('#driverSave').className = 'btn primary';
    $('#driverHint').textContent = 'Saved drivers can be picked when you assign an order.';
    $('#driverErr').hidden = true;
    showCompliance();
    openModal($('#driverSheet'));
  }

  async function saveProfile() {
    const p = driverPayload();
    const err = $('#driverErr');
    try {
      await api('/api/admin/drivers', { method: 'POST', body: JSON.stringify({ ...p, id: drv.editing === 'new' ? undefined : drv.editing }) });
      closeModal($('#driverSheet'));
      toast('Driver saved.');
      loadDrivers();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  }

  // ----------------------------------------------------- trucking partners --
  const pt = { list: [], types: [], editing: null, open: new Set() };
  const PT_STATUS = { active: ['Active', 's-completed'], inactive: ['Inactive', 's-searching'], blacklisted: ['Blacklisted', 's-cancelled'] };
  const typeName = (v) => v.type === 'other' ? (v.typeLabel || 'Other vehicle') : ((pt.types.find((t) => t.id === v.type) || {}).name || v.type);
  const fmtPh = (d) => d ? '0' + d.slice(0, 3) + ' ' + d.slice(3, 6) + ' ' + d.slice(6) : '';
  const areasOf = (p) => (p.areas || '').split(',').map((a) => a.trim()).filter(Boolean);
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

  async function loadPartners() {
    try {
      const r = await api('/api/admin/partners');
      pt.list = r.partners; pt.types = r.vehicleTypes;
    } catch (e) { toast(e.message, true); return; }
    // filter options from the data you entered
    const keepV = $('#ptVehicle').value, keepA = $('#ptArea').value;
    const used = new Map();
    pt.list.forEach((p) => p.vehicles.forEach((v) => used.set(v.type === 'other' ? 'other:' + (v.typeLabel || 'Other') : v.type, typeName(v))));
    $('#ptVehicle').innerHTML = '<option value="">All truck types</option>' +
      [...used].sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('');
    $('#ptVehicle').value = used.has(keepV) ? keepV : '';
    const areas = new Map();
    pt.list.forEach((p) => areasOf(p).forEach((a) => areas.set(a.toLowerCase(), a)));
    $('#ptArea').innerHTML = '<option value="">All areas</option>' +
      [...areas.values()].sort().map((a) => `<option value="${esc(a.toLowerCase())}">${esc(a)}</option>`).join('');
    $('#ptArea').value = areas.has(keepA) ? keepA : '';
    $('#ptTab').textContent = 'Trucking partners (' + pt.list.length + ')';
    renderPartners();
  }

  function filteredPartners() {
    const words = norm($('#ptSearch').value).split(' ').filter(Boolean);
    const vt = $('#ptVehicle').value, area = $('#ptArea').value, st = $('#ptStatus').value, ch = $('#ptChannel').value;
    const out = pt.list.filter((p) => {
      if (st && p.status !== st) return false;
      if (ch && !p[ch]) return false;
      if (area && !areasOf(p).some((a) => a.toLowerCase() === area)) return false;
      if (vt && !p.vehicles.some((v) => (v.type === 'other' ? 'other:' + (v.typeLabel || 'Other') : v.type) === vt)) return false;
      if (!words.length) return true;
      const hay = norm([p.name, p.contactPerson, p.address, p.areas, p.email, p.notes, p.facebook, p.phone, p.whatsapp, p.viber,
        fmtPh(p.phone), ...p.vehicles.flatMap((v) => [v.plateNumber, v.plateNumber.replace(/\s/g, ''), v.driverName, v.driverPhone, typeName(v), v.notes])].join(' '));
      return words.every((w) => hay.includes(w));
    });
    const by = $('#ptSort').value;
    out.sort((a, b) => by === 'trucks' ? b.vehicles.length - a.vehicles.length
      : by === 'rating' ? (b.rating || 0) - (a.rating || 0)
      : by === 'recent' ? String(b.updatedAt).localeCompare(String(a.updatedAt))
      : a.name.localeCompare(b.name));
    return out;
  }

  function contactLinks(p) {
    const L = [];
    if (p.phone) L.push(`<a class="ch ch-call" href="tel:+63${esc(p.phone)}" title="Call">📞 ${esc(fmtPh(p.phone))}</a>`);
    if (p.whatsapp) L.push(`<a class="ch ch-wa" href="https://wa.me/63${esc(p.whatsapp)}" target="_blank" rel="noopener" title="WhatsApp ${esc(fmtPh(p.whatsapp))}">WhatsApp</a>`);
    if (p.viber) L.push(`<a class="ch ch-vb" href="viber://chat?number=%2B63${esc(p.viber)}" title="Viber ${esc(fmtPh(p.viber))}">Viber</a>`);
    if (p.facebook) L.push(`<a class="ch ch-fb" href="${esc(p.facebook)}" target="_blank" rel="noopener" title="${esc(p.facebook)}">Facebook</a>`);
    if (p.email) L.push(`<a class="ch" href="mailto:${esc(p.email)}" title="${esc(p.email)}">Email</a>`);
    return L.join('') || '<span class="muted small">No contact yet</span>';
  }

  function renderPartners() {
    const list = filteredPartners();
    const trucks = pt.list.reduce((n, p) => n + p.vehicles.length, 0);
    const act = pt.list.filter((p) => p.status === 'active').length;
    $('#ptSummary').innerHTML = pt.list.length
      ? `<b>${act}</b> active partner${act === 1 ? '' : 's'} · <b>${trucks}</b> truck${trucks === 1 ? '' : 's'} on file` +
        (list.length !== pt.list.length ? ` · showing <b>${list.length}</b> of ${pt.list.length}` : '') : '';
    const empty = $('#ptEmpty');
    empty.hidden = list.length > 0;
    empty.textContent = pt.list.length ? 'No partners match your search or filters.' : 'No trucking partners yet. Click “Add partner” to save your first one.';
    const q = norm($('#ptSearch').value);
    $('#ptRows').innerHTML = list.map((p) => {
      const counts = {};
      p.vehicles.forEach((v) => { const n = typeName(v); counts[n] = (counts[n] || 0) + 1; });
      const chips = Object.entries(counts).map(([n, c]) => `<span class="pt-chip">${c}× ${esc(n)}</span>`).join('');
      const open = pt.open.has(p.id) || (q && p.vehicles.some((v) => norm(v.plateNumber + ' ' + v.driverName).includes(q)));
      const veh = p.vehicles.map((v) => `<tr><td>${esc(typeName(v))}</td><td><span class="plate-tag">${esc(v.plateNumber || '—')}</span></td>
          <td>${esc(v.driverName || '—')}</td><td>${v.driverPhone ? `<a href="tel:+63${esc(v.driverPhone)}">${esc(fmtPh(v.driverPhone))}</a>` : '—'}</td><td class="muted">${esc(v.notes || '')}</td></tr>`).join('');
      return `<tr class="pt-row${p.status === 'blacklisted' ? ' pt-black' : ''}">
        <td><b>${esc(p.name)}</b>${p.rating ? `<span class="pt-stars" title="${p.rating}/5">${'★'.repeat(p.rating)}</span>` : ''}
          <small>${esc(p.contactPerson || '')}${p.contactPerson && p.address ? ' · ' : ''}${esc(p.address || '')}</small></td>
        <td><div class="pt-channels">${contactLinks(p)}</div></td>
        <td>${p.vehicles.length ? `<button class="link-btn pt-toggle" data-pt-toggle="${esc(p.id)}">${p.vehicles.length} truck${p.vehicles.length === 1 ? '' : 's'} ${open ? '▴' : '▾'}</button><div class="pt-chips">${chips}</div>` : '<span class="muted small">No trucks yet</span>'}</td>
        <td><small>${esc(p.areas || '—')}</small></td>
        <td><span class="badge ${PT_STATUS[p.status][1]}">${PT_STATUS[p.status][0]}</span></td>
        <td class="actions"><button class="btn secondary sm" data-pt-edit="${esc(p.id)}">Edit</button></td>
      </tr>` + (open && p.vehicles.length ? `<tr class="pt-sub"><td colspan="6"><table class="pt-veh-table">
          <thead><tr><th>Type</th><th>Plate</th><th>Driver</th><th>Driver mobile</th><th>Notes</th></tr></thead><tbody>${veh}</tbody></table></td></tr>` : '');
    }).join('');
  }

  function vehRow(v = {}) {
    const row = document.createElement('div');
    row.className = 'pt-veh';
    row.innerHTML = `
      <select class="input" data-k="type">${pt.types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}<option value="other">Other…</option></select>
      <input class="input" data-k="typeLabel" maxlength="60" placeholder="Vehicle type">
      <input class="input plate" data-k="plateNumber" maxlength="12" placeholder="Plate no.">
      <input class="input" data-k="driverName" maxlength="120" placeholder="Driver name">
      <input class="input" data-k="driverPhone" inputmode="numeric" maxlength="13" placeholder="Driver mobile">
      <button class="btn icon-danger sm" type="button" data-rm title="Remove truck">✕</button>
      <input class="input" data-k="notes" maxlength="200" placeholder="Notes (e.g. aluminum van, with lift gate)">`;
    const sel = $('[data-k=type]', row);
    sel.value = v.type || pt.types[0].id;
    for (const k of ['typeLabel', 'plateNumber', 'driverName', 'notes']) $(`[data-k=${k}]`, row).value = v[k] || '';
    $('[data-k=driverPhone]', row).value = v.driverPhone || '';
    const sync = () => { $('[data-k=typeLabel]', row).hidden = sel.value !== 'other'; };
    sel.addEventListener('change', sync); sync();
    $('[data-rm]', row).addEventListener('click', () => { row.remove(); countVeh(); });
    $('#ptVehicles').appendChild(row);
    countVeh();
    return row;
  }
  const countVeh = () => { const n = $('#ptVehicles').children.length; $('#ptVehCount').textContent = n ? '(' + n + ')' : ''; };

  function editPartner(id) {
    const p = pt.list.find((x) => x.id === id) || { status: 'active', vehicles: [] };
    pt.editing = id || null;
    const f = $('#ptForm');
    f.reset();
    for (const k of ['name', 'contactPerson', 'address', 'areas', 'email', 'notes']) f.elements[k].value = p[k] || '';
    for (const k of ['phone', 'whatsapp', 'viber']) f.elements[k].value = p[k] || '';
    f.elements.facebook.value = p.facebook || '';
    f.elements.status.value = p.status || 'active';
    f.elements.rating.value = String(p.rating || 0);
    $('#ptVehicles').innerHTML = '';
    (p.vehicles.length ? p.vehicles : [{}]).forEach((v) => vehRow(v));
    $('#ptTitle').textContent = id ? 'Edit ' + p.name : 'Add partner';
    $('#ptDelete').hidden = !id;
    $('#ptErr').hidden = true;
    openModal($('#partnerSheet'));
    setTimeout(() => f.elements.name.focus(), 50);
  }

  async function savePartner() {
    const f = $('#ptForm');
    const v = (k) => f.elements[k].value.trim();
    const body = {
      id: pt.editing || undefined,
      name: v('name'), contactPerson: v('contactPerson'), status: v('status'), address: v('address'), areas: v('areas'),
      phone: v('phone'), email: v('email'), whatsapp: v('whatsapp'), viber: v('viber'), facebook: v('facebook'),
      rating: Number(v('rating')), notes: v('notes'),
      vehicles: [...$('#ptVehicles').children].map((r) => {
        const g = (k) => $(`[data-k=${k}]`, r).value.trim();
        return { type: g('type'), typeLabel: g('typeLabel'), plateNumber: g('plateNumber'), driverName: g('driverName'), driverPhone: g('driverPhone'), notes: g('notes') };
      })
    };
    const err = $('#ptErr');
    if (!body.name) { err.textContent = 'Company / operator name is required.'; err.hidden = false; return; }
    $('#ptSave').disabled = true;
    try {
      await api('/api/admin/partners', { method: 'POST', body: JSON.stringify(body) });
      closeModal($('#partnerSheet'));
      toast(pt.editing ? 'Partner updated.' : 'Partner added.');
      loadPartners();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
    finally { $('#ptSave').disabled = false; }
  }

  function wirePartners() {
    let t = null;
    $('#ptSearch').addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderPartners, 120); });
    for (const id of ['#ptVehicle', '#ptArea', '#ptStatus', '#ptChannel', '#ptSort']) $(id).addEventListener('change', renderPartners);
    $('#ptClear').addEventListener('click', () => {
      $('#ptSearch').value = ''; for (const id of ['#ptVehicle', '#ptArea', '#ptStatus', '#ptChannel']) $(id).value = '';
      $('#ptSort').value = 'name'; renderPartners();
    });
    $('#ptAdd').addEventListener('click', () => editPartner(null));
    $('#ptAddVeh').addEventListener('click', () => { const r = vehRow({}); $('[data-k=plateNumber]', r).focus(); });
    $('#ptSave').addEventListener('click', savePartner);
    $('#ptForm').addEventListener('submit', (e) => { e.preventDefault(); savePartner(); });
    $('#ptForm').addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy-phone]'); if (!b) return;
      e.preventDefault(); $('#ptForm').elements[b.dataset.copyPhone].value = $('#ptForm').elements.phone.value;
    });
    $('#ptDelete').addEventListener('click', async () => {
      const p = pt.list.find((x) => x.id === pt.editing);
      if (!p || !confirm('Delete ' + p.name + ' and its ' + p.vehicles.length + ' truck(s) from your partners?')) return;
      try { await api('/api/admin/partners/' + encodeURIComponent(p.id) + '/delete', { method: 'POST', body: '{}' });
        closeModal($('#partnerSheet')); toast('Partner deleted.'); loadPartners(); }
      catch (e) { toast(e.message, true); }
    });
    $('#ptRows').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-pt-edit]'); if (ed) return editPartner(ed.dataset.ptEdit);
      const tg = e.target.closest('[data-pt-toggle]');
      if (tg) { const id = tg.dataset.ptToggle; pt.open.has(id) ? pt.open.delete(id) : pt.open.add(id); renderPartners(); }
    });
  }

  let driverId = null;

  function openDriver(id) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    driverId = id;
    drv.editing = null;
    $('#priceBox').hidden = false;
    $('#savedPickWrap').hidden = false;
    loadDrivers(true).then(() => fillSavedPick($('#driverForm').elements.savedDriverId.value));
    const d = b.driver || {};
    const f = $('#driverForm');
    f.elements.name.value = d.name || (b.driver ? '' : (b.assignedDriver || ''));
    f.elements.phone.value = d.phone || '';
    f.elements.licenseNo.value = d.licenseNo || '';
    f.elements.vehicleType.value = d.vehicleType || b.quote.vehicle.name;
    f.elements.plateNumber.value = d.plateNumber || '';
    f.elements.vehicleModel.value = d.vehicleModel || '';
    f.elements.vehicleColor.value = d.vehicleColor || '';
    f.elements.notes.value = d.notes || '';
    for (const k of DOC_FIELDS) f.elements[k].value = d[k] || '';
    f.elements.savedDriverId.value = d.savedDriverId || '';
    fillSavedPick(d.savedDriverId || '');
    showCompliance();
    $('#vehTypes').innerHTML = (state.fleet || []).map((v) => `<option value="${esc(v.name)}">`).join('');
    const pending = b.status === 'SEARCHING' || b.status === 'PENDING';
    $('#driverRef').textContent = 'Order ' + b.id + ' · ' + b.quote.vehicle.name;
    $('#driverTitle').textContent = pending ? 'Assign a driver' : 'Edit driver & truck';
    $('#driverApprove').hidden = !pending;
    $('#driverSave').textContent = pending ? 'Save details' : 'Save changes';
    $('#driverSave').className = 'btn ' + (pending ? 'secondary' : 'primary');
    $('#driverHint').textContent = pending
      ? 'Fill in the required (*) fields, then approve. The customer sees the driver\'s name, truck, plate and mobile (if given) once approved.'
      : 'Changes show to the customer right away.';
    $('#driverErr').hidden = true;
    fillPrice(b);
    closeModal($('#detailSheet'));
    openModal($('#driverSheet'));
    setTimeout(() => (f.elements.name.value ? f.elements.phone : f.elements.name).focus(), 60);
  }

  function driverPayload() {
    const f = $('#driverForm');
    const v = (n) => f.elements[n].value.trim();
    return { name: v('name'), phone: v('phone'), licenseNo: v('licenseNo'), vehicleType: v('vehicleType'),
      plateNumber: v('plateNumber'), vehicleModel: v('vehicleModel'), vehicleColor: v('vehicleColor'), notes: v('notes'),
      licenseType: v('licenseType'), licenseExpiry: v('licenseExpiry'), licenseRestrictions: v('licenseRestrictions'),
      orNumber: v('orNumber'), crNumber: v('crNumber'), registrationExpiry: v('registrationExpiry'),
      savedDriverId: v('savedDriverId') };
  }

  function checkDriver(p) {
    const miss = [];
    if (p.name.length < 2) miss.push('name');
    if (p.phone && !/^(\+?63|0)?9\d{9}$/.test(p.phone.replace(/[\s-]/g, ''))) miss.push('a valid mobile (or leave it blank)');
    if (!p.vehicleType) miss.push('truck type');
    if (!/^[A-Z0-9]{1,4}[ -]?[A-Z0-9]{2,5}$/i.test(p.plateNumber.replace(/\s+/g, ' '))) miss.push('a valid plate number');
    return miss;
  }

  async function submitDriver(approve) {
    if (drv.editing) return saveProfile();
    if (!driverId) return;
    const p = driverPayload();
    const miss = checkDriver(p);
    const err = $('#driverErr');
    if (miss.length) { err.textContent = 'Please enter ' + miss.join(', ') + '.'; err.hidden = false; return; }
    err.hidden = true;
    const btns = [$('#driverSave'), $('#driverApprove')];
    btns.forEach((x) => (x.disabled = true));
    try {
      await savePrice();
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(driverId) + '/driver', {
        method: 'POST', body: JSON.stringify({ ...p, approve })
      });
      const i = state.bookings.findIndex((x) => x.id === updated.id);
      if (i >= 0) state.bookings[i] = updated;
      closeModal($('#driverSheet'));
      render();
      toast(approve ? 'Driver ' + updated.driver.name + ' assigned to ' + updated.id + '.' : 'Driver details saved.');
      openDetail(updated.id);
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally {
      btns.forEach((x) => (x.disabled = false));
    }
  }

  // ------------------------------------------------------------ delete --
  let deleteId = null;

  function askDelete(id) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    deleteId = id;
    const c = b.contact || {};
    $('#deleteRef').textContent = 'Order ' + b.id;
    $('#deleteWhat').innerHTML = `<b>${esc(b.id)}</b> · ${esc(c.name || 'Customer')} · ${esc(b.quote.vehicle.name)} · <b>${peso(b.quote.total)}</b>`;
    $('#deleteActive').hidden = !(b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED');
    $('#deleteReason').value = '';
    closeModal($('#detailSheet'));
    openModal($('#deleteSheet'));
  }

  async function confirmDelete() {
    if (!deleteId) return;
    const btn = $('#confirmDeleteBtn'); btn.disabled = true;
    try {
      await api('/api/admin/bookings/' + encodeURIComponent(deleteId) + '/delete', {
        method: 'POST', body: JSON.stringify({ reason: $('#deleteReason').value.trim() })
      });
      state.bookings = state.bookings.filter((b) => b.id !== deleteId);
      if (state.seen) state.seen.delete(deleteId);
      closeModal($('#deleteSheet'));
      render();
      toast('Order ' + deleteId + ' deleted.');
      deleteId = null;
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  }

  // ------------------------------------------------------ notifications --
  const bell = { unread: 0, list: [], first: true };
  const BELL_ICON = { order: '📦', cancel: '✕', message: '💬', signup: '👤', compliance: '⚠', order_created: '📦', booking_cancelled: '✕',
    payment_submitted: '₱', reminder_payment: '₱', reminder_unassigned: '🚚', reminder_upcoming: '⏰', reminder_overdue: '⏰',
    reminder_cancel: '⚠', dispatch_exception: '⚠', delivery_delayed: '⏳', dispatch_submitted: '🚚' };

  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return when(iso);
  }

  async function loadBell() {
    let data;
    try { data = await api('/api/admin/notifications'); } catch (e) { return; }
    const grew = !bell.first && data.unread > bell.unread;
    bell.unread = data.unread; bell.list = data.notifications;
    renderBell();
    if (grew) {
      const top = bell.list.find((n) => n.unread);
      toast('🔔 ' + (top ? top.title : 'New notification'));
      $('#bellBtn').classList.remove('ring'); void $('#bellBtn').offsetWidth; $('#bellBtn').classList.add('ring');
    }
    bell.first = false;
  }

  function renderBell() {
    const badge = $('#bellBadge');
    badge.hidden = !bell.unread;
    badge.textContent = bell.unread > 99 ? '99+' : bell.unread;
    document.title = (bell.unread ? '(' + bell.unread + ') ' : '') + 'Admin — KARGADA';
    $('#bellList').innerHTML = bell.list.length ? bell.list.map((n) => `
      <button class="bell-item${n.unread ? ' unread' : ''}" data-id="${esc(n.id)}" data-go="${esc(n.go || 'order')}" data-booking="${esc(n.bookingId || '')}" data-type="${n.type}">
        <span class="bell-ic t-${n.type}">${BELL_ICON[n.type] || '•'}</span>
        <span class="bell-body"><b>${esc(n.title)}</b><small>${esc(n.text)}</small></span>
        <span class="bell-time">${ago(n.at)}</span>
      </button>`).join('') : '<p class="muted small bell-empty">No notifications yet.</p>';
  }

  function toggleBell(open) {
    const panel = $('#bellPanel');
    const show = open != null ? open : panel.hidden;
    panel.hidden = !show;
    $('#bellBtn').setAttribute('aria-expanded', String(show));
    if (show) loadSms();
  }

  /** Phone alerts: Telegram (connect / test) and SMS (PhilSMS) status. */
  async function loadSms() {
    const box = $('#smsBox');
    let s;
    try { s = await api('/api/admin/alerts'); } catch (e) { box.innerHTML = ''; return; }
    const t = s.telegram, m = s.sms;
    const tgOn = t.hasToken && t.chats.length > 0;
    let tgHtml;
    if (!t.hasToken) {
      tgHtml = `<div class="sms-line"><span class="sms-dot off"></span><b>Telegram alerts off</b></div>
        <p class="muted small">Create a bot with <b>@BotFather</b> in Telegram and add its token as <code>TELEGRAM_BOT_TOKEN</code> in Railway → Variables.</p>`;
    } else if (t.error) {
      tgHtml = `<div class="sms-line"><span class="sms-dot off"></span><b>Telegram</b></div><p class="small neg">Bot token problem: ${esc(t.error)}</p>`;
    } else {
      tgHtml = `<div class="sms-line"><span class="sms-dot ${tgOn ? 'on' : 'off'}"></span><b>Telegram ${tgOn ? 'alerts on' : '— not connected'}</b>
          <button class="text-btn" data-alert="tg-link">${tgOn ? 'Add phone' : 'Connect'}</button></div>
        <p class="muted small">Bot ${esc(t.bot)}${t.chats.length ? ' · to ' + t.chats.map((c) => `${esc(c.name)} <button class="link-x" data-alert="tg-off" data-id="${esc(c.id)}" title="Disconnect">✕</button>`).join(', ') : ''}</p>
        <div id="tgConnect" hidden></div>`;
    }
    const smsOn = m.configured;
    const units = m.balance && !m.balance.error ? (m.balance.remaining_balance ?? m.balance.remaining_unit ?? null) : null;
    const smsHtml = `<div class="sms-line"><span class="sms-dot ${smsOn ? 'on' : 'off'}"></span><b>SMS ${smsOn ? 'alerts on' : 'alerts off'}</b></div>
      <p class="muted small">${smsOn ? `To ${m.recipients.map(esc).join(', ')} · sender ${esc(m.sender)}${units != null ? ' · ' + esc(String(units)) + ' left' : ''}`
        : 'Add <code>PHILSMS_API_TOKEN</code> and <code>ADMIN_SMS_TO</code> in Railway to also get texts.'}</p>`;
    const last = (s.log || []).find((x) => x.channel === 'telegram') || (s.log || [])[0];
    box.innerHTML = tgHtml + smsHtml +
      ((tgOn || smsOn) ? `<div class="sms-line"><button class="btn secondary sm" data-alert="test">Send test alert</button></div>` : '') +
      (last ? `<p class="small ${last.ok ? 'pos' : 'neg'}">Last ${esc(last.channel)} ${esc(last.event)} ${when(last.at)}: ${last.ok ? 'sent' : 'failed — ' + esc(last.error || '')}</p>` : '');
  }

  async function alertAction(e) {
    const b = e.target.closest('[data-alert]');
    if (!b) return;
    e.stopPropagation();
    const kind = b.dataset.alert;
    try {
      if (kind === 'test') {
        b.disabled = true; b.textContent = 'Sending…';
        const r = await api('/api/admin/alerts/test', { method: 'POST', body: '{}' });
        const bad = r.results.filter((x) => !x.ok);
        toast(bad.length ? 'Sent on ' + r.results.filter((x) => x.ok).map((x) => x.channel).join(', ') + '; ' + bad.map((x) => x.channel + ' failed: ' + x.error).join('; ') : 'Test alert sent — check your phone.', bad.length > 0);
        return loadSms();
      }
      if (kind === 'tg-link') {
        const r = await api('/api/admin/alerts/telegram/link', { method: 'POST', body: '{}' });
        const box = $('#tgConnect');
        box.hidden = false;
        box.innerHTML = `<ol class="tg-steps">
            <li>Open this link in Telegram (on this computer it opens Telegram Desktop or Telegram Web; or send it to yourself and open it on your phone), then tap <b>START</b>:</li></ol>
          <a class="tg-link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a>
          <p class="muted small">This link works once and expires in 15 minutes — don't share it.</p>
          <button class="btn primary sm" data-alert="tg-confirm">I pressed Start</button>`;
        return;
      }
      if (kind === 'tg-confirm') {
        b.disabled = true; b.textContent = 'Checking…';
        const r = await api('/api/admin/alerts/telegram/confirm', { method: 'POST', body: '{}' });
        toast('Telegram connected for ' + r.name + '.');
        return loadSms();
      }
      if (kind === 'tg-off') {
        if (!confirm('Stop sending alerts to this Telegram chat?')) return;
        await api('/api/admin/alerts/telegram/disconnect', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) });
        return loadSms();
      }
    } catch (err) {
      toast(err.message, true);
      if (b.disabled) { b.disabled = false; b.textContent = kind === 'tg-confirm' ? 'I pressed Start' : 'Send test alert'; }
    }
  }

  async function markAllRead() {
    try {
      const data = await api('/api/admin/notifications/read', { method: 'POST', body: JSON.stringify({ all: true }) });
      bell.unread = data.unread; bell.list = data.notifications; renderBell();
    } catch (e) { toast(e.message, true); }
  }

  function onBellItem(e) {
    const item = e.target.closest('.bell-item');
    if (!item) return;
    toggleBell(false);
    // Mark just this one as read.
    if (item.classList.contains('unread')) {
      api('/api/admin/notifications/read', { method: 'POST', body: JSON.stringify({ ids: [item.dataset.id] }) })
        .then((data) => { bell.unread = data.unread; bell.list = data.notifications; renderBell(); }).catch(() => {});
    }
    if (item.dataset.go === 'dispatch' && item.dataset.booking) { showTab('dispatch'); window.KargadaDispatch.open(item.dataset.booking); return; }
    if (item.dataset.type === 'signup') { showTab('customers'); return; }
    if (item.dataset.type === 'compliance') { showTab('drivers'); return; }
    const id = item.dataset.booking;
    if (!id) return;
    showTab('orders');
    if (state.bookings.some((b) => b.id === id)) openDetail(id);
    else toast('That order was deleted.', true);
  }

  // ------------------------------------------------------------ modals --
  const openModal = (el) => el.classList.add('open');
  const closeModal = (el) => el.classList.remove('open');

  function askCancel(id) {
    state.cancelId = id;
    $('#cancelRef').textContent = id;
    $('#cancelReason').value = '';
    openModal($('#cancelSheet'));
  }

  // ------------------------------------------------------ change vehicle --
  const fleetOptions = (current) => (state.fleet || []).map((v) =>
    `<option value="${esc(v.id)}"${v.id === current ? ' selected' : ''}>${esc(v.name)}${v.capacityKg ? ' · up to ' + Number(v.capacityKg).toLocaleString('en-PH') + ' kg' : ''}${v.id === current ? ' (booked)' : ''}</option>`).join('');
  /** Ask the server what the order costs with another vehicle. */
  const previewVehicle = (id, vehicleId) => api('/api/admin/bookings/' + encodeURIComponent(id) + '/vehicle',
    { method: 'POST', body: JSON.stringify({ vehicleId, preview: true }) });
  const amountNote = (t, ref, label) => {
    if (!(t > 0)) return ['Enter the amount the customer will pay.', 'bad'];
    if (Math.abs(t - ref) < 0.005) return [label, ''];
    return [`${label.replace(/\.$/, '')} — you changed it ${t > ref ? '+' : '−'}${peso(Math.abs(t - ref))}.`, 'changed'];
  };
  const numIn = (el) => Number(String(el.value).trim().replace(/,/g, ''));

  function askVehicle(id) {
    const b = state.bookings.find((x) => x.id === id); if (!b) return;
    const cur = b.quote.vehicle ? b.quote.vehicle.id : '';
    state.veh = { id, cur, from: b.quote.total, price: b.quote.total, seq: 0 };
    $('#vehRef').textContent = b.id;
    $('#vehNow').innerHTML = `Booked: <b>${esc(b.quote.vehicle ? b.quote.vehicle.name : '')}</b> · ${peso(b.quote.total)}${b.fullDay ? ' · Full Day' : ''}`;
    $('#vehSelect').innerHTML = fleetOptions(cur);
    $('#vehDriverWarn').hidden = !(b.driver && b.driver.name);
    $('#vehTotal').value = b.quote.total.toFixed(2);
    $('#vehPrice').textContent = 'Choose another vehicle to see its price.';
    $('#vehError').textContent = '';
    $('#vehGo').disabled = true;
    syncVehTotal();
    openModal($('#vehSheet'));
  }
  async function onVehChange() {
    const v = state.veh; if (!v) return;
    const vid = $('#vehSelect').value;
    $('#vehError').textContent = '';
    if (vid === v.cur) { v.price = v.from; $('#vehTotal').value = v.from.toFixed(2); $('#vehPrice').textContent = 'Choose another vehicle to see its price.'; $('#vehGo').disabled = true; return syncVehTotal(); }
    const seq = ++v.seq;
    $('#vehPrice').textContent = 'Working out the price…'; $('#vehGo').disabled = true;
    try {
      const p = await previewVehicle(v.id, vid);
      if (seq !== v.seq) return;
      v.price = p.total;
      $('#vehTotal').value = p.total.toFixed(2);
      $('#vehPrice').innerHTML = `New price for <b>${esc(p.vehicle.name)}</b>: <b>${peso(p.total)}</b> <span class="${p.total >= v.from ? 'up' : 'down'}">(${p.total >= v.from ? '+' : '−'}${peso(Math.abs(p.total - v.from))} vs booked)</span>`;
      $('#vehGo').disabled = false;
    } catch (e) { if (seq === v.seq) { $('#vehPrice').textContent = ''; $('#vehError').textContent = e.message; } }
    syncVehTotal();
  }
  function syncVehTotal() {
    const v = state.veh; if (!v) return;
    const [text, cls] = amountNote(numIn($('#vehTotal')), v.price, $('#vehSelect').value === v.cur ? 'Current price.' : 'Price for this vehicle.');
    $('#vehTotalNote').textContent = text; $('#vehTotalNote').className = 'rebook-note' + (cls ? ' ' + cls : '');
  }
  async function submitVehicle() {
    const v = state.veh; if (!v) return;
    const vehicleId = $('#vehSelect').value; const total = numIn($('#vehTotal'));
    if (vehicleId === v.cur) { $('#vehError').textContent = 'Choose a different vehicle.'; return; }
    if (!(total > 0)) { $('#vehError').textContent = 'Enter a valid amount.'; return; }
    const btn = $('#vehGo'); btn.disabled = true;
    try {
      const u = await api('/api/admin/bookings/' + encodeURIComponent(v.id) + '/vehicle', { method: 'POST', body: JSON.stringify({ vehicleId, total }) });
      const i = state.bookings.findIndex((x) => x.id === u.id); if (i >= 0) state.bookings[i] = u;
      state.veh = null; closeModal($('#vehSheet')); render();
      document.dispatchEvent(new CustomEvent('kargada:order-updated', { detail: { id: u.id } }));
      if ($('#detailSheet').classList.contains('open')) openDetail(u.id);
      toast(`${u.id}: now ${u.quote.vehicle.name} at ${peso(u.quote.total)}.`);
    } catch (e) { $('#vehError').textContent = e.message; btn.disabled = false; }
  }

  // ---------------------------------------------------------- rebooking --
  /** Manila wall-clock "YYYY-MM-DDTHH:MM" for a time (for the datetime input). */
  const phLocal = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 16);
  function askRebook(id) {
    const b = state.bookings.find((x) => x.id === id); if (!b) return;
    state.rebookId = id;
    const c = b.contact || {};
    const last = b.destinations[b.destinations.length - 1] || {};
    const sameOk = b.pickupAt && new Date(b.pickupAt).getTime() > Date.now() + 60000;
    $('#rebookRef').textContent = b.id;
    $('#rebookInfo').innerHTML = `
      <div><span>Customer</span><b>${esc(c.name)}</b> · +63 ${esc(c.phone)}${c.company ? ' · ' + esc(c.company) : ''}</div>
      <div><span>Route</span>${esc(short(b.pickup.label))} → ${esc(short(last.label))}${b.destinations.length > 1 ? ` (${b.destinations.length} drop-offs)` : ''}</div>
      <div><span>Vehicle</span>${esc(b.quote.vehicle ? b.quote.vehicle.name : '')}${b.fullDay ? ' · Full Day' : ''}</div>
      ${b.paidAt ? '<div class="rebook-paid">Payment received for the cancelled order moves to the new order.</div>' : ''}`;
    const same = $('#rebookSame');
    same.disabled = !sameOk;
    $('#rebookSameText').textContent = sameOk ? 'Same pick-up time — ' + when(b.pickupAt) : 'Same pick-up time (already passed)';
    $$('input[name=rebookWhen]').forEach((r) => { r.checked = r.value === (sameOk ? 'same' : 'asap'); });
    const dt = $('#rebookAt');
    const base = sameOk ? new Date(b.pickupAt).getTime() : Date.now() + 2 * 3600000;
    dt.min = phLocal(Date.now()); dt.value = phLocal(Math.ceil(base / 1800000) * 1800000);
    syncRebookWhen();
    state.rebookTotal = b.quote.total;
    state.rebookFrom = b.quote.total;
    state.rebookVeh = b.quote.vehicle ? b.quote.vehicle.id : '';
    state.rebookSeq = 0;
    $('#rebookVehRow').hidden = Boolean(b.interisland);
    $('#rebookVeh').innerHTML = fleetOptions(state.rebookVeh);
    $('#rebookTotal').value = b.quote.total.toFixed(2);
    syncRebookTotal();
    $('#rebookError').textContent = '';
    $('#rebookGo').disabled = false;
    openModal($('#rebookSheet'));
  }
  function syncRebookTotal() {
    $('#rebookError').textContent = '';
    const t = numIn($('#rebookTotal'));
    const note = $('#rebookTotalNote');
    const vehChanged = $('#rebookVeh').value && $('#rebookVeh').value !== state.rebookVeh;
    if (!(t > 0)) { note.textContent = 'Enter the amount the customer will pay.'; note.className = 'rebook-note bad'; return; }
    if (!vehChanged) {
      const same = Math.abs(t - state.rebookFrom) < 0.005;
      note.textContent = same ? 'Same as the cancelled order.' : `Changed from ${peso(state.rebookFrom)} (${t > state.rebookFrom ? '+' : '−'}${peso(Math.abs(t - state.rebookFrom))}).`;
      note.className = 'rebook-note' + (same ? '' : ' changed');
      return;
    }
    const [text, cls] = amountNote(t, state.rebookTotal, `Price for this vehicle (cancelled order was ${peso(state.rebookFrom)}).`);
    note.textContent = text; note.className = 'rebook-note' + (cls ? ' ' + cls : '');
  }
  async function onRebookVeh() {
    const id = state.rebookId; const vid = $('#rebookVeh').value;
    const seq = ++state.rebookSeq;
    if (vid === state.rebookVeh) { state.rebookTotal = state.rebookFrom; $('#rebookTotal').value = state.rebookFrom.toFixed(2); $('#rebookGo').disabled = false; return syncRebookTotal(); }
    $('#rebookTotalNote').textContent = 'Working out the price…'; $('#rebookGo').disabled = true;
    try {
      const p = await previewVehicle(id, vid);
      if (seq !== state.rebookSeq) return;
      state.rebookTotal = p.total; $('#rebookTotal').value = p.total.toFixed(2);
      $('#rebookGo').disabled = false; syncRebookTotal();
    } catch (e) { if (seq === state.rebookSeq) { $('#rebookError').textContent = e.message; } }
  }
  function syncRebookWhen() {
    const v = ($('input[name=rebookWhen]:checked') || {}).value;
    $('#rebookAt').disabled = v !== 'time';
  }
  async function submitRebook() {
    const id = state.rebookId; if (!id) return;
    const v = ($('input[name=rebookWhen]:checked') || {}).value || 'asap';
    let pickup = v;
    if (v === 'time') {
      const raw = $('#rebookAt').value;
      if (!raw) { $('#rebookError').textContent = 'Choose the pick-up date and time.'; return; }
      pickup = new Date(raw + ':00+08:00').toISOString();     // the input is Manila time
    }
    const total = Number($('#rebookTotal').value.trim().replace(/,/g, ''));
    if (!(total > 0)) { $('#rebookError').textContent = 'Enter a valid amount.'; $('#rebookTotal').focus(); return; }
    const btn = $('#rebookGo'); btn.disabled = true;
    try {
      const r = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/rebook', { method: 'POST', body: JSON.stringify({ pickup, total, vehicleId: $('#rebookVeh').value || undefined }) });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = r.original;
      state.bookings.unshift(r.booking);
      if (state.seen) state.seen.add(r.booking.id);   // not a "new order" alert on the next refresh
      state.rebookId = null;
      closeModal($('#rebookSheet'));
      if ($('#detailSheet').classList.contains('open')) closeModal($('#detailSheet'));
      render();
      toast(`Rebooked as ${r.booking.id} at ${peso(r.booking.quote.total)} — now Finding driver.`);
      goToOrder(r.booking.id);
    } catch (err) {
      $('#rebookError').textContent = err.message;
      btn.disabled = false;
      if (/Already rebooked/.test(err.message)) load();
    }
  }
  /** Show one order: clear filters, search for it, highlight its row. */
  function goToOrder(id) {
    state.filter = 'ALL'; state.query = id.toLowerCase();
    const q = $('#search') || $('input[type=search]'); if (q) q.value = id;
    $$('[data-filter]').forEach((f) => f.classList.toggle('active', f.dataset.filter === 'ALL'));
    render();
    const row = $(`tr[data-row="${CSS.escape(id)}"]`);
    if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => row.classList.remove('flash'), 2400); }
  }

  /** Open the order's live tracking page in a new tab (the tab opens at once, so pop-up blockers allow it). */
  async function openLive(id) {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api('/api/bookings/' + encodeURIComponent(id) + '/track');
      if (w) { w.opener = null; w.location.href = r.url; } else location.href = r.url;
    } catch (err) { if (w) w.close(); toast(err.message, true); }
  }

  function onAction(e) {
    const btn = e.target.closest('[data-act]');
    if (btn && btn.dataset.act === 'INCENTIVE') return;   // handled on 'change'
    if (btn) {
      e.stopPropagation();
      if (btn.dataset.act === 'CANCEL') askCancel(btn.dataset.id);
      else if (btn.dataset.act === 'DRIVER') openDriver(btn.dataset.id);
      else if (btn.dataset.act === 'DELETE') askDelete(btn.dataset.id);
      else if (btn.dataset.act === 'REBOOK') askRebook(btn.dataset.id);
      else if (btn.dataset.act === 'VEHICLE') askVehicle(btn.dataset.id);
      else if (btn.dataset.act === 'GOTO') goToOrder(btn.dataset.id);
      else if (btn.dataset.act === 'LIVE') openLive(btn.dataset.id);
      else if (btn.dataset.act === 'ETA_SET') setFinding(btn.dataset.id, { etaMinutes: Number(($('#etaMin') || {}).value) });
      else if (btn.dataset.act === 'ETA_CLEAR') setFinding(btn.dataset.id, { etaMinutes: null });
      else if (btn.dataset.act === 'WAIT_STOP') sendWait(btn.dataset.id, { action: 'stop', id: btn.dataset.wait }, 'Waiting time stopped.');
      else if (btn.dataset.act === 'WAIT_REMOVE') { if (confirm('Remove this waiting time and its charge from the order?')) sendWait(btn.dataset.id, { action: 'remove', id: btn.dataset.wait }, 'Waiting time removed.'); }
      else if (btn.dataset.act === 'WAIT_FEE') openWaitFee(btn.dataset.id, btn.dataset.wait);
      else if (btn.dataset.act === 'WAIT_EDIT') waitEdit(btn.dataset.id, btn.dataset.wait);
      else if (btn.dataset.act === 'WAIT_CANCEL') openDetail(btn.dataset.id);
      else if (btn.dataset.act === 'TIP_RECEIVED' || btn.dataset.act === 'TIP_FORWARDED') markTip(btn.dataset.id, btn.dataset.act === 'TIP_RECEIVED' ? 'received' : 'forwarded');
      else setStatus(btn.dataset.id, btn.dataset.act);
      return true;
    }
    return !!e.target.closest('a');
  }

  // -------------------------------------------------------------- wire --
  async function boot() {
    try {
      const me = await api('/api/auth/me');
      if (me.user.role !== 'admin' && me.user.role !== 'staff') { location.href = '/'; return; }
      state.me = me.user; state.isOwner = me.user.role === 'admin';
      $('#whoAmI').textContent = me.user.name;
      if (!state.isOwner) {
        document.body.classList.add('is-staff');
        $('.admin-tab[data-tab="rates"]').hidden = true;
        $('.admin-tab[data-tab="finance"]').hidden = true;
        $('.admin-tab[data-tab="operations"]').hidden = true;
        const badge = $('.admin-tag'); if (badge) badge.textContent = 'Staff';
      }
    } catch (err) { return; }

    $('#logoutBtn').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      location.href = '/login';
    });
    $('#refreshBtn').addEventListener('click', () => (state.tab === 'operations' ? window.KargadaOps.load() : state.tab === 'dispatch' ? window.KargadaDispatch.load() : state.tab === 'notifications' ? window.KargadaNotify.load() : state.tab === 'customers' ? loadCustomers() : state.tab === 'rates' ? loadRates()
      : state.tab === 'finance' ? window.KargadaFinance.load() : load()));
    $$('.admin-tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
    wireUsers();
    $('#custSearch').addEventListener('input', (e) => { state.custQuery = e.target.value.trim().toLowerCase(); renderCustomers(); });
    $$('#filters .seg').forEach((b) => b.addEventListener('click', () => {
      state.filter = b.dataset.filter;
      $$('#filters .seg').forEach((x) => x.classList.toggle('active', x === b));
      render();
    }));
    $('#search').addEventListener('input', (e) => { state.query = e.target.value.trim().toLowerCase(); render(); });

    $('#rows').addEventListener('click', (e) => {
      if (onAction(e)) return;
      const row = e.target.closest('[data-row]');
      if (row) openDetail(row.dataset.row);
    });
    $('#detailFoot').addEventListener('click', onAction);
    $('#detailBody').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (btn && (['ETA_SET', 'ETA_CLEAR', 'TIP_RECEIVED', 'TIP_FORWARDED'].includes(btn.dataset.act) || btn.dataset.act.startsWith('WAIT_'))) onAction(e);
    });
    $('#detailBody').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'etaMin') { e.preventDefault(); const b = $('[data-act="ETA_SET"]'); if (b) b.click(); }
    });
    $('#detailBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-vat-save]'); if (!btn) return;
      const box = btn.closest('[data-vat-id]');
      const vatType = $('[data-vat-type]', box).value;
      if (vatType !== 'vatable' && !confirm('Change this order to ' + (vatType === 'exempt' ? 'VAT-exempt' : 'zero-rated') + '? The 12% VAT will be removed from the price and invoice.')) return;
      try {
        const u = await api('/api/admin/bookings/' + encodeURIComponent(box.dataset.vatId) + '/vat', { method: 'POST',
          body: JSON.stringify({ vatType, reference: $('[data-vat-ref]', box).value }) });
        const i = state.bookings.findIndex((x) => x.id === u.id); if (i >= 0) state.bookings[i] = u;
        render(); openDetail(u.id); toast('VAT treatment updated. Total ' + peso(u.quote.total) + '.');
      } catch (err) { toast(err.message, true); }
    });
    $('#confirmDeleteBtn').addEventListener('click', confirmDelete);
    $('#bellBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleBell(); });
    $('#smsBox').addEventListener('click', alertAction);
    $('#bellRead').addEventListener('click', markAllRead);
    $('#bellList').addEventListener('click', onBellItem);
    $('#bellCenter').addEventListener('click', () => { toggleBell(false); showTab('notifications'); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.bell-wrap')) toggleBell(false); });
    $('#saveRates').addEventListener('click', saveRates);
    $('#rateRows').addEventListener('input', updatePreviews);
    $('#markupPct').addEventListener('input', updatePreviews);
    $('#previewKm').addEventListener('input', updatePreviews);
    $('#rateRows').addEventListener('click', (e) => {
      const f = e.target.closest('[data-fit]'); if (f) return openFit(f.dataset.fit);
      const r = e.target.closest('[data-reset]'); if (r) resetRate(r.dataset.reset);
    });
    $('#fitSheet').addEventListener('input', computeFit);
    $('#fitApply').addEventListener('click', applyFit);
    wirePartners();
    $('#savedPick').addEventListener('change', useSaved);
    $('#driverForm').addEventListener('input', showCompliance);
    $('#driverForm').addEventListener('change', showCompliance);
    $('#drvAdd').addEventListener('click', () => editProfile(null));
    $('#drvRows').addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-drv-edit]'); if (ed) return editProfile(ed.dataset.drvEdit);
      const ar = e.target.closest('[data-drv-arch]'); if (!ar) return;
      if (!confirm('Remove this driver from your saved drivers? Past orders keep their driver details.')) return;
      try { await api('/api/admin/drivers/' + encodeURIComponent(ar.dataset.drvArch) + '/archive', { method: 'POST', body: '{}' }); loadDrivers(); toast('Driver removed.'); }
      catch (err) { toast(err.message, true); }
    });
    $('#pMarkup').addEventListener('input', onMarkup);
    $('#pTotal').addEventListener('input', onTotal);
    $('#pReset').addEventListener('click', resetPrice);
    $('#pSave').addEventListener('click', savePriceOnly);
    $('#driverSave').addEventListener('click', () => submitDriver(false));
    $('#driverApprove').addEventListener('click', () => submitDriver(true));
    $('#driverForm').addEventListener('submit', (e) => { e.preventDefault(); submitDriver(!$('#driverApprove').hidden); });
    $('#driverForm').elements.plateNumber.addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase(); });
    api('/api/config').then((c) => { state.fleet = c.fleet; }).catch(() => {});

    $('#confirmCancelBtn').addEventListener('click', async () => {
      if (!state.cancelId) return;
      closeModal($('#cancelSheet'));
      await setStatus(state.cancelId, 'CANCELLED', $('#cancelReason').value.trim());
      state.cancelId = null;
    });

    $('#rebookGo').addEventListener('click', submitRebook);
    $$('input[name=rebookWhen]').forEach((r) => r.addEventListener('change', syncRebookWhen));
    $('#rebookTotal').addEventListener('input', syncRebookTotal);
    $('#rebookVeh').addEventListener('change', onRebookVeh);
    $('#vehSelect').addEventListener('change', onVehChange);
    $('#vehTotal').addEventListener('input', () => { $('#vehError').textContent = ''; syncVehTotal(); });
    $('#vehGo').addEventListener('click', submitVehicle);

    $$('.modal-backdrop:not(.no-auto-close)').forEach((bd) => bd.addEventListener('click', (e) => {
      if (e.target === bd || e.target.closest('[data-close]')) closeModal(bd);
    }));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      // Close only the top-most dialog; the Dispatch Center guards its own unsaved changes.
      const open = $$('.modal-backdrop.open'); const top = open[open.length - 1];
      if (top && !top.classList.contains('no-auto-close')) closeModal(top);
    });

    await load();
    loadCustomers(true);
    loadBell();
    setInterval(loadBell, 15000);
    setInterval(() => {
      if (document.hidden) return;
      load(true);
      if (state.tab === 'customers') loadCustomers(true);
      if (state.tab === 'dispatch') window.KargadaDispatch.load(true);
      if (state.tab === 'notifications') window.KargadaNotify.load(true);
    }, 20000);
  }

  // Shared with the Dispatch Center (dispatch.js): reuse these dialogs rather than copying them.
  window.KargadaAdmin = {
    askVehicle: (id) => askVehicle(id),
    askCancel: (id) => askCancel(id),
    view: (id) => openDetail(id),
    toast: (m, e) => toast(m, e),
    reload: () => load(true),
    booking: (id) => state.bookings.find((b) => b.id === id) || null,
    isOwner: () => !!state.isOwner
  };

  document.addEventListener('DOMContentLoaded', boot);
})();
