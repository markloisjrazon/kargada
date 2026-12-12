/* ===================================================================
   KARGADA — Dispatch Center (admin)
   Left: manage one order's dispatch. Right: the queue.
   Customer order details are read-only here; changing the order itself
   uses the existing Orders dialogs (Change vehicle, Cancel, View order).
   =================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (iso, asap) => {
    if (asap) return 'ASAP';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const whenLong = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(', ', ', ').replace(/, (\d{4}),/, ', $1 at');
  };
  const ago = (iso) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (!Number.isFinite(m)) return '—';
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); return h < 48 ? h + ' h ago' : Math.round(h / 24) + ' d ago';
  };
  const phone = (p) => (p ? '+63 ' + String(p).replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3') : '');
  const short = (l) => String(l || '').split(',').slice(0, 2).join(',').trim();
  const toast = (m, e) => (window.KargadaAdmin ? window.KargadaAdmin.toast(m, e) : alert(m));
  const norm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');

  /* Line icons (stroke = currentColor). */
  const IC = {
    truck: '<path d="M3 6h11v9H3z"/><path d="M14 9h4l3 3v3h-7z"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>',
    hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    check: '<path d="M5 12l4 4 10-10"/>',
    checkc: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
    pin: '<path d="M12 21s7-6.5 7-12a7 7 0 10-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    package: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    peso: '<path d="M7 20V4h6a4 4 0 010 8H7M5 8h14M5 11h14"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/>',
    refresh: '<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>',
    more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
    route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6a4 4 0 000-8h-4a4 4 0 010-8h6"/>'
  };
  const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;
  const paintIcons = (root) => $$('[data-ic]', root).forEach((el) => { if (!el.firstChild) el.innerHTML = ic(el.dataset.ic); });

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    if (res.status === 401) { location.href = '/login?next=/admin'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Request failed (' + res.status + ')'); e.data = data; e.status = res.status; throw e; }
    return data;
  }

  const CARDS = [
    ['pending', 'Pending Dispatch', 'hourglass', 'amber'], ['awaiting', 'Awaiting Driver', 'clock', 'violet'],
    ['assigned', 'Driver Assigned', 'user', 'blue'], ['upcoming', 'Upcoming Pickups', 'calendar', 'cyan'],
    ['transit', 'In Transit', 'truck', 'green'], ['completed', 'Completed Today', 'checkc', 'slate'], ['exceptions', 'Exceptions', 'alert', 'red']
  ];
  const ST_CLASS = { pending: 'amber', submitted: 'violet', awaiting_driver: 'violet', driver_assigned: 'blue', en_route: 'blue', at_pickup: 'blue',
    picked_up: 'green', in_transit: 'green', partially_delivered: 'green', delivered: 'teal', completed: 'slate', cancellation_pending: 'red', cancelled: 'muted', exception: 'red' };
  const badge = (s, label) => `<span class="dsp-st st-${ST_CLASS[s] || 'muted'}"><i></i>${esc(label)}</span>`;

  const S = { cfg: null, card: '', view: 'compact', page: 0, rows: [], total: 0, loading: false, detail: null, dirty: new Set(), booted: false,
    combo: { items: [], next: null, active: -1, seq: 0, timer: null, open: false } };
  const PAGE = () => (S.view === 'compact' ? 8 : 25);

  // ---------------------------------------------------------- queue --
  const isoDay = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
  function params() {
    const p = new URLSearchParams();
    const v = (id) => $('#' + id).value.trim();
    if (S.card) p.set('card', S.card);
    if (v('dspQ')) p.set('q', v('dspQ'));
    if (v('dspFStatus')) p.set('status', v('dspFStatus'));
    if (v('dspFProvider')) p.set('provider', v('dspFProvider'));
    if (v('dspFVehicle')) p.set('vehicle', v('dspFVehicle'));
    if (v('dspFPay')) p.set('pay', v('dspFPay'));
    const dr = v('dspFDate'), now = Date.now();
    if (dr === 'today') { p.set('from', isoDay(now)); p.set('to', isoDay(now)); }
    if (dr === 'tomorrow') { p.set('from', isoDay(now + 864e5)); p.set('to', isoDay(now + 864e5)); }
    if (dr === 'week') { p.set('from', isoDay(now)); p.set('to', isoDay(now + 6 * 864e5)); }
    if (dr === 'custom') { if (v('dspFFrom')) p.set('from', v('dspFFrom')); if (v('dspFTo')) p.set('to', v('dspFTo')); }
    if ($('#dspFAll').checked) p.set('scope', 'all');
    p.set('offset', S.page * PAGE()); p.set('limit', PAGE());
    return p;
  }

  async function boot() {
    if (S.booted) return;
    S.booted = true;
    paintIcons(document.getElementById('dispatchSection'));
    try { S.cfg = await api('/api/admin/dispatch/config'); } catch (e) { S.booted = false; throw e; }
    const opt = (v, t) => `<option value="${esc(v)}">${esc(t)}</option>`;
    $('#dspFStatus').innerHTML += Object.entries(S.cfg.statuses).map(([k, t]) => opt(k, t)).join('');
    $('#dspFProvider').innerHTML += Object.entries(S.cfg.providerTypes).map(([k, t]) => opt(k, t)).join('') + opt('none', 'No provider yet');
    $('#dspFVehicle').innerHTML += S.cfg.vehicles.map((v) => opt(v.name, v.name)).join('');
    $('#dspFPay').innerHTML += Object.entries(S.cfg.payStatuses).map(([k, t]) => opt(k, t)).join('');
    document.body.classList.toggle('dsp-owner', S.cfg.owner);
    $('#dspSettingsBtn').hidden = !S.cfg.owner;
    if (S.cfg.fulfillmentMode) {
      const b = $('#dspModeBanner');
      b.innerHTML = S.cfg.fulfillmentMode === 'EXTERNAL_ONLY'
        ? '<span>Fulfillment mode: <b>External only</b> — every booking here is fulfilled by Transportify or a saved trucking partner, not by KARGADA-accredited drivers.</span>'
        : `<span>Fulfillment mode: <b>${esc(S.cfg.fulfillmentModeLabel)}</b></span>`;
      b.hidden = false;
    }
    $('#dspMode').innerHTML = `<i></i>${S.cfg.modes.transportify === 'API' ? 'API mode' : 'Manual mode'}`;
    $('#dspMode').title = S.cfg.modes.note;
    let t;
    const reset = () => { S.page = 0; load(); };
    $('#dspQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(reset, 300); });
    ['dspFStatus', 'dspFProvider', 'dspFVehicle', 'dspFPay', 'dspFFrom', 'dspFTo', 'dspFAll'].forEach((id) => $('#' + id).addEventListener('change', reset));
    $('#dspFDate').addEventListener('change', (e) => {
      const custom = e.target.value === 'custom';
      $('#dspRange').hidden = !custom;
      if (custom) { $('#dspMoreFilters').hidden = false; $('#dspMoreF').setAttribute('aria-expanded', 'true'); }
      reset();
    });
    $('#dspMoreF').addEventListener('click', (e) => { const h = !$('#dspMoreFilters').hidden; $('#dspMoreFilters').hidden = h; e.target.setAttribute('aria-expanded', String(!h)); });
    $('#dspClear').addEventListener('click', () => {
      ['dspQ', 'dspFStatus', 'dspFProvider', 'dspFVehicle', 'dspFPay', 'dspFFrom', 'dspFTo', 'dspFDate'].forEach((id) => { $('#' + id).value = ''; });
      $('#dspFAll').checked = false; $('#dspRange').hidden = true; S.card = ''; reset();
    });
    $('#dspCards').addEventListener('click', (e) => {
      const c = e.target.closest('[data-card]'); if (!c) return;
      S.card = S.card === c.dataset.card ? '' : c.dataset.card; reset();
    });
    $$('.dsp-view .seg').forEach((b) => b.addEventListener('click', () => {
      S.view = b.dataset.view; $$('.dsp-view .seg').forEach((x) => x.classList.toggle('active', x === b));
      $('#dspLayout').classList.toggle('detailed', S.view === 'detailed'); reset();
    }));
    $('#dspRefresh').addEventListener('click', () => { load(); if (S.detail && !S.dirty.size) selectOrder(S.detail.order.id, true); });
    $('#dspPages').addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { S.page = Number(b.dataset.page); load(); } });
    $('#dspRows').addEventListener('click', onRowClick);
    $('#dspRows').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-id]')) pick(e.target.dataset.id); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.row-menu, [data-menu]')) closeMenus(); });
    $('#dspSettingsBtn').addEventListener('click', openSettings);
    $('#thSave').addEventListener('click', saveSettings);
    wirePanel();
  }

  async function load(quiet) {
    try { await boot(); } catch (e) { return showError(e.message); }
    if (S.loading && quiet) return;
    S.loading = true;
    if (!quiet && !S.rows.length) skeleton();
    try {
      const data = await api('/api/admin/dispatch?' + params());
      $('#dspError').hidden = true;
      S.rows = data.rows; S.total = data.total;
      if (S.page > 0 && !S.rows.length) { S.page = 0; S.loading = false; return load(quiet); }
      renderCards(data.summary);
      renderRows();
    } catch (e) { showError(e.message); }
    finally { S.loading = false; }
  }
  function showError(msg) {
    const el = $('#dspError'); el.hidden = false;
    el.innerHTML = `Couldn't load the Dispatch Center: ${esc(msg)} <button class="btn ghost sm" type="button" id="dspRetry">Try again</button>`;
    $('#dspRetry').onclick = () => load();
  }
  function skeleton() {
    $('#dspCards').innerHTML = CARDS.map(() => '<div class="dsp-card sk"><span class="sk-line"></span><span class="sk-line short"></span></div>').join('');
    $('#dspRows').innerHTML = Array.from({ length: 4 }, () => `<tr class="sk-row"><td colspan="20"><span class="sk-line"></span></td></tr>`).join('');
  }
  function renderCards(sum) {
    $('#dspCards').innerHTML = CARDS.map(([k, t, i, tone]) => `<button type="button" class="dsp-card tone-${tone}${S.card === k ? ' on' : ''}${k === 'exceptions' && sum[k] ? ' alert' : ''}" data-card="${k}" aria-pressed="${S.card === k}">
      <span class="dsp-card-ic">${ic(i)}</span><span class="dsp-card-t">${t}</span><b>${sum[k] || 0}</b></button>`).join('');
  }

  function renderRows() {
    const detailed = S.view === 'detailed';
    const owner = S.cfg.owner;
    $('#dspHead').innerHTML = detailed
      ? `<tr><th>Order</th><th>Customer</th><th>Pickup</th><th>Pick-up location</th><th>Destination</th><th class="num">Drops</th><th>Requested vehicle</th>
        <th>Assigned vehicle</th><th>Provider</th><th>Booking ref</th><th>Driver</th><th class="num">Customer price</th>${owner ? '<th class="num">Provider cost</th>' : ''}
        <th>Payment</th><th>Status</th><th>Updated</th><th></th></tr>`
      : '<tr><th>Order</th><th>Customer</th><th>Pickup</th><th>Vehicle</th><th>Status</th><th></th></tr>';
    const rows = S.rows;
    $('#dspEmpty').hidden = rows.length > 0;
    $('#dspEmpty').innerHTML = `${ic('package')}<p>${S.card || [...params().keys()].some((k) => !['offset', 'limit'].includes(k)) ? 'No orders match these filters.' : 'No orders need dispatching right now.'}</p>`;
    const sel = S.detail && S.detail.order.id;
    $('#dspRows').innerHTML = rows.map((r) => {
      const hi = r.exceptions.some((e) => e.level === 'high');
      const cls = [r.overdue ? 'is-overdue' : hi ? 'is-exception' : '', r.id === sel ? 'is-selected' : ''].join(' ');
      const exIc = r.exceptions.length ? `<span class="row-ex" title="${esc(r.exceptions.map((e) => '• ' + e.message).join('\n'))}">${ic('alert')}${r.exceptions.length}</span>` : '';
      const menu = `<td class="row-act"><button class="icon-btn" type="button" data-menu="${esc(r.id)}" aria-label="Actions for ${esc(r.id)}" aria-haspopup="menu">${ic('more')}</button></td>`;
      const pick = `<td class="${r.overdue ? 'dsp-late' : ''}">${esc(when(r.pickupAt, r.asap))}${r.overdue ? '<small>Overdue</small>' : ''}</td>`;
      const cust = `<td><b>${esc(r.customer)}</b>${detailed ? `<small>${esc(phone(r.phone))}</small>` : ''}</td>`;
      if (!detailed) {
        return `<tr data-id="${esc(r.id)}" class="${cls}" tabindex="0">
          <td><span class="ref">${esc(r.id)}</span>${exIc}</td>${cust}${pick}<td>${esc(r.bookedVehicle || r.requestedVehicle)}</td><td>${badge(r.status, r.statusLabel)}</td>${menu}</tr>`;
      }
      return `<tr data-id="${esc(r.id)}" class="${cls}" tabindex="0">
        <td><span class="ref">${esc(r.id)}</span>${exIc}${r.rebookedFrom ? `<small>from ${esc(r.rebookedFrom)}</small>` : ''}</td>${cust}${pick}
        <td class="dsp-place">${esc(short(r.pickup))}</td><td class="dsp-place">${esc(short(r.destination))}</td><td class="num">${r.drops}</td>
        <td>${esc(r.requestedVehicle)}${r.bookedVehicle && r.bookedVehicle !== r.requestedVehicle ? `<small>now ${esc(r.bookedVehicle)}</small>` : ''}</td>
        <td>${esc(r.assignedVehicle || '—')}</td><td>${esc(r.provider || '—')}</td>
        <td>${r.externalRef ? (r.externalUrl ? `<a href="${esc(r.externalUrl)}" target="_blank" rel="noopener">${esc(r.externalRef)}</a>` : esc(r.externalRef)) : '—'}</td>
        <td>${esc(r.driver || '—')}${r.plate ? `<small>${esc(r.plate)}</small>` : ''}</td>
        <td class="num">${peso(r.price)}</td>${owner ? `<td class="num">${r.providerCost == null ? '—' : peso(r.providerCost)}</td>` : ''}
        <td>${esc((S.cfg.payStatuses || {})[r.paymentStatus] || r.paymentStatus)}</td><td>${badge(r.status, r.statusLabel)}</td>
        <td><small>${esc(ago(r.updatedAt))}</small></td>${menu}</tr>`;
    }).join('');
    // Pager
    const n = PAGE(), pages = Math.max(1, Math.ceil(S.total / n));
    const from = S.total ? S.page * n + 1 : 0, to = Math.min(S.total, (S.page + 1) * n);
    $('#dspShowing').textContent = S.total ? `Showing ${from} to ${to} of ${S.total} order${S.total > 1 ? 's' : ''}` : '';
    const nums = [];
    for (let i = 0; i < pages; i++) if (i === 0 || i === pages - 1 || Math.abs(i - S.page) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
    $('#dspPages').innerHTML = `<button type="button" class="pg" data-page="${S.page - 1}" ${S.page === 0 ? 'disabled' : ''} aria-label="Previous page">‹</button>`
      + nums.map((i) => (i === '…' ? '<span class="pg-gap">…</span>' : `<button type="button" class="pg${i === S.page ? ' on' : ''}" data-page="${i}" aria-current="${i === S.page}">${i + 1}</button>`)).join('')
      + `<button type="button" class="pg" data-page="${S.page + 1}" ${S.page >= pages - 1 ? 'disabled' : ''} aria-label="Next page">›</button>`;
  }

  function closeMenus() { $$('.row-menu').forEach((m) => m.remove()); }
  async function onRowClick(e) {
    const mb = e.target.closest('[data-menu]');
    if (mb) {
      e.stopPropagation(); const open = mb.parentElement.querySelector('.row-menu'); closeMenus(); if (open) return;
      const id = mb.dataset.menu;
      mb.parentElement.insertAdjacentHTML('beforeend', `<div class="row-menu" role="menu">
        <button role="menuitem" type="button" data-act="manage">Manage dispatch</button>
        <button role="menuitem" type="button" data-act="copy">Copy booking details</button>
        <button role="menuitem" type="button" data-act="view">View order</button></div>`);
      $('.row-menu button', mb.parentElement).focus();
      $('.row-menu', mb.parentElement).onclick = async (ev) => {
        const a = ev.target.closest('[data-act]'); if (!a) return; ev.stopPropagation(); closeMenus();
        if (a.dataset.act === 'manage') pick(id);
        if (a.dataset.act === 'view') window.KargadaAdmin.view(id);
        if (a.dataset.act === 'copy') { try { const d = await api('/api/admin/dispatch/' + encodeURIComponent(id)); copy(bookingText(d.order), `Booking details for ${id} copied.`); } catch (err) { toast(err.message, true); } }
      };
      return;
    }
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr[data-id]'); if (tr) pick(tr.dataset.id);
  }
  async function pick(id) {
    const ok = await selectOrder(id);
    if (ok && window.innerWidth < 1100) $('#dspManage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------------------------------------------------- confirmation --
  function ask(title, text, yes, danger) {
    return new Promise((resolve) => {
      $('#dspAskTitle').textContent = title; $('#dspAskText').textContent = text; $('#dspAskExtra').innerHTML = '';
      const y = $('#dspAskYes'); y.textContent = yes || 'Continue'; y.className = 'btn ' + (danger ? 'danger' : 'primary');
      const bd = $('#dspAsk'); bd.classList.add('open');
      const done = (v) => { bd.classList.remove('open'); y.onclick = $('#dspAskNo').onclick = null; document.removeEventListener('keydown', key, true); resolve(v); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      document.addEventListener('keydown', key, true);
      y.onclick = () => done(true); $('#dspAskNo').onclick = () => done(false);
      setTimeout(() => $('#dspAskNo').focus(), 30);
    });
  }

  // ------------------------------------------------------- the panel --
  function wirePanel() {
    $('#dspSave').addEventListener('click', updateAll);
    $('#dspDiscard').addEventListener('click', async () => {
      if (await ask('Discard your changes?', `Your unsaved changes to ${S.detail.order.id} will be lost.`, 'Discard', true)) selectOrder(S.detail.order.id, true, true);
    });
    $('#dspCancelOrderBtn').addEventListener('click', async () => {
      if (!S.detail) return;
      if (S.dirty.size && !(await ask('Unsaved changes', 'Save or discard your dispatch changes before cancelling the order.', 'Discard and continue', true))) return;
      setDirty(null);
      window.KargadaAdmin.askCancel(S.detail.order.id);
    });
    wireCombo();
    // The Orders dialogs (Change vehicle, Cancel) tell us when they change an order.
    document.addEventListener('kargada:order-updated', (e) => {
      if (S.detail && e.detail && e.detail.id === S.detail.order.id) selectOrder(e.detail.id, true, true);
      if (!$('#dispatchSection').hidden) load(true);
    });
    window.addEventListener('beforeunload', (e) => { if (S.dirty.size) { e.preventDefault(); e.returnValue = ''; } });
  }

  function setDirty(group) {
    if (group === null) S.dirty.clear(); else if (group) S.dirty.add(group);
    const d = S.dirty.size > 0;
    $('#dspDirty').hidden = !d; $('#dspDiscard').hidden = !d;
  }
  function resetPanel() {
    S.detail = null; setDirty(null);
    $('#dspCombo').value = ''; $('#dspComboClear').hidden = true;
    $('#dspBody').innerHTML = `<div class="dsp-empty-pick">${ic('package')}<p>Choose an order above, or click one in the Dispatch Queue, to manage its dispatch.</p></div>`;
    $('#dspFoot').hidden = true;
    $$('#dspRows tr.is-selected').forEach((r) => r.classList.remove('is-selected'));
  }

  /** Load an order into the panel. Everything shown comes fresh from the server. */
  async function selectOrder(id, keepScroll, force) {
    if (!force && S.detail && S.dirty.size && S.detail.order.id !== id) {
      const ok = await ask('Switch orders?', `You have unsaved changes for ${S.detail.order.id}. Switching to ${id} will discard them.`, 'Discard and switch', true);
      if (!ok) { $('#dspCombo').value = S.detail.order.id; return false; }
    }
    const body = $('#dspBody');
    if (!keepScroll) body.innerHTML = '<div class="dsp-loading"><span class="sk-line"></span><span class="sk-line"></span><span class="sk-line short"></span><span class="sk-line"></span></div>';
    try {
      const d = await api('/api/admin/dispatch/' + encodeURIComponent(id));
      render(d);
      $$('#dspRows tr').forEach((r) => r.classList.toggle('is-selected', r.dataset.id === id));
      return true;
    } catch (e) {
      body.innerHTML = `<div class="dsp-error">Couldn't load ${esc(id)}: ${esc(e.message)}</div>`;
      $('#dspFoot').hidden = true; S.detail = null; setDirty(null);
      return false;
    }
  }

  // ---------------------------------------------- order picker (combobox) --
  function wireCombo() {
    const inp = $('#dspCombo'), list = $('#dspList');
    const C = S.combo;
    const open = (v) => { C.open = v; list.hidden = !v; inp.setAttribute('aria-expanded', String(v)); if (!v) inp.removeAttribute('aria-activedescendant'); };
    const fetchPage = async (more) => {
      const seq = ++C.seq;
      const q = new URLSearchParams({ q: inp.value.trim() === (S.detail && S.detail.order.id) ? '' : inp.value.trim(), history: $('#dspHist').checked ? '1' : '0', offset: more ? C.next : 0 });
      if (!more) { list.innerHTML = '<li class="combo-msg">Searching…</li>'; open(true); }
      try {
        const r = await api('/api/admin/dispatch/search?' + q);
        if (seq !== C.seq) return;
        C.items = more ? C.items.concat(r.items) : r.items; C.next = r.nextOffset; C.total = r.total;
        if (!more) C.active = C.items.length ? 0 : -1;
        draw();
      } catch (e) { if (seq === C.seq) list.innerHTML = `<li class="combo-msg err">${esc(e.message)}</li>`; }
    };
    const draw = () => {
      if (!C.items.length) { list.innerHTML = `<li class="combo-msg">No ${$('#dspHist').checked ? '' : 'active '}orders match.${$('#dspHist').checked ? '' : ' Tick “Include completed & cancelled” to search older orders.'}</li>`; return; }
      list.innerHTML = C.items.map((o, i) => `<li role="option" id="dspOpt${i}" data-i="${i}" class="combo-opt${i === C.active ? ' active' : ''}" aria-selected="${i === C.active}">
        <span class="co-main"><b>${esc(o.id)}</b> — ${esc(o.customer)} — ${esc(o.vehicle)}</span>
        <span class="co-sub">${esc(when(o.pickupAt, o.asap))}${o.externalRef ? ' · ref ' + esc(o.externalRef) : ''} ${badge(o.status, o.statusLabel)}</span></li>`).join('')
        + (C.next != null ? `<li class="combo-msg">Showing ${C.items.length} of ${C.total} — scroll for more</li>` : '');
      if (C.active >= 0) inp.setAttribute('aria-activedescendant', 'dspOpt' + C.active);
    };
    const choose = async (i) => {
      const o = C.items[i]; if (!o) return;
      open(false);
      const ok = await selectOrder(o.id);
      if (ok) { inp.value = o.id; $('#dspComboClear').hidden = false; }
    };
    const scrollActive = () => { const el = $('#dspOpt' + C.active); if (el) el.scrollIntoView({ block: 'nearest' }); };
    inp.addEventListener('input', () => { clearTimeout(C.timer); C.timer = setTimeout(() => fetchPage(false), 250); });
    inp.addEventListener('focus', () => { inp.select(); if (!C.open) fetchPage(false); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!C.open) return fetchPage(false); C.active = Math.min(C.items.length - 1, C.active + 1); draw(); scrollActive(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); C.active = Math.max(0, C.active - 1); draw(); scrollActive(); }
      else if (e.key === 'Enter') { if (C.open && C.active >= 0) { e.preventDefault(); choose(C.active); } }
      else if (e.key === 'Escape') { if (C.open) { e.preventDefault(); e.stopPropagation(); open(false); inp.value = S.detail ? S.detail.order.id : ''; } }
      else if (e.key === 'Tab') open(false);
    });
    list.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); choose(Number(li.dataset.i)); } });
    list.addEventListener('scroll', () => { if (C.next != null && !C.busy && list.scrollTop + list.clientHeight > list.scrollHeight - 40) { C.busy = true; fetchPage(true).finally(() => { C.busy = false; }); } });
    document.addEventListener('mousedown', (e) => { if (C.open && !e.target.closest('#dspComboWrap')) { open(false); inp.value = S.detail ? S.detail.order.id : ''; } });
    $('#dspHist').addEventListener('change', () => { inp.focus(); fetchPage(false); });
    $('#dspComboClear').addEventListener('click', async () => {
      if (S.dirty.size && !(await ask('Clear this order?', `Your changes to ${S.detail.order.id} haven't been saved.`, 'Discard changes', true))) return;
      resetPanel(); inp.focus();
    });
  }

  // ------------------------------------------------------------ render --
  const copyBtn = (text, label) => ` <button type="button" class="copy-btn" data-copy="${esc(text)}" aria-label="Copy ${esc(label || '')}" title="Copy">${ic('copy')}</button>`;
  const kv = (k, v, copyText) => (v === '' || v == null ? '' : `<div class="kv"><span>${k}</span><span>${v}${copyText ? copyBtn(copyText, k) : ''}</span></div>`);
  const field = (label, html, cls) => `<label class="dsp-field ${cls || ''}"><span>${label}</span>${html}</label>`;
  const fact = (i, html) => `<li>${ic(i)}<span>${html}</span></li>`;

  function render(d) {
    S.detail = d; setDirty(null);
    const o = d.order, r = d.dispatch, owner = S.cfg.owner, closed = !d.dispatchable;
    $('#dspCombo').value = o.id; $('#dspComboClear').hidden = false;
    const prov = r.provider || {}; const ext = r.external || {}; const drv = o.driver || {};
    const confirmedDriver = o.status === 'CONFIRMED' || o.status === 'COMPLETED';
    const last = o.destinations[o.destinations.length - 1] || {};
    const pickTxt = o.schedulingMode === 'schedule' || o.schedulingMode === 'fullday' ? whenLong(o.pickupAt) : 'ASAP (booked ' + when(o.createdAt) + ')';
    const opt = (v, t, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(t)}</option>`;
    const providerOpts = '<option value="">Choose provider…</option>' + Object.entries(S.cfg.providerTypes).map(([k, t]) => opt(k, t, prov.type)).join('');
    const partnerOpts = '<option value="">Choose partner…</option>' + S.cfg.partners.map((p) => opt(p.id, p.name, prov.partnerId)).join('');
    const vehNames = S.cfg.vehicles.map((v) => v.name);
    const curVeh = drv.vehicleType || o.bookedVehicle;
    const vehOpts = vehNames.map((n) => opt(n, n, curVeh)).join('') + (curVeh && !vehNames.includes(curVeh) ? opt(curVeh, curVeh, curVeh) : '');
    const statusOpts = [`<option value="" selected>● ${esc(d.statusLabel)} (current)</option>`].concat(d.next.map((n) => `<option value="${n.id}">→ ${esc(n.label)}</option>`)).join('');
    const pstat = S.cfg.providerStatuses.map((s) => opt(s, s || 'Not set', ext.status || '')).join('');
    const confDate = ext.confirmedAt ? new Date(Date.parse(ext.confirmedAt) + 8 * 3600000).toISOString().slice(0, 16) : '';
    const f = d.finance;
    const ex = d.exceptions.map((e) => `<li class="lv-${e.level}">${ic('alert')}<div><b>${esc(e.message)}</b><span>${esc(e.fix)}</span></div></li>`).join('');
    const stops = [o.pickup, ...o.destinations].map((p, i) => `<div class="dsp-stop">
        <span class="stop-dot ${i ? 'drop' : 'pickup'}">${i && o.destinations.length > 1 ? i : ''}</span>
        <div><b>${i ? (o.destinations.length > 1 ? 'Drop-off ' + i : 'Drop-off') : 'Pick-up'}</b>${o.payer === i ? ' <small class="payer-tag">Pays KARGADA</small>' : ''}
          <p>${esc(p.label)}${copyBtn(p.label, 'address')}</p>
          ${p.details ? `<small>${esc(p.details)}</small>` : ''}
          ${p.contactName || p.contactPhone ? `<small>${esc(p.contactName || '—')}${p.contactPhone ? ' · ' + esc(phone(p.contactPhone)) + copyBtn('0' + p.contactPhone, 'number') : ''}</small>` : '<small class="muted">No contact given</small>'}
        </div></div>`).join('');

    $('#dspBody').innerHTML = `
    <article class="dsp-order">
      <div class="dsp-order-main">
        <div class="dsp-order-head"><h3>${esc(o.id)}</h3>${badge(d.status, d.statusLabel)}</div>
        <p class="dsp-order-cust">${esc(o.customer.company || o.customer.name)}${o.customer.company && o.customer.name ? ` <small>· ${esc(o.customer.name)}</small>` : ''}</p>
        <ul class="dsp-facts">
          ${fact('calendar', 'Pickup: ' + esc(pickTxt) + (o.fullDay ? ` · Full Day ${o.fullDay.hours} h` : ''))}
          ${fact('pin', 'From: ' + esc(short(o.pickup.label)))}
          ${fact('flag', 'To: ' + esc(short(last.label)) + (o.destinations.length > 1 ? ` (${o.destinations.length} drop-offs)` : ''))}
          ${fact('truck', 'Requested Vehicle: ' + esc(o.requestedVehicle) + (o.bookedVehicle !== o.requestedVehicle ? ` → now <b>${esc(o.bookedVehicle)}</b>` : ''))}
          ${fact('package', 'Cargo: ' + esc(o.cargo.description || o.notes || 'Not described'))}
          ${fact('peso', 'Customer Quotation: <b>' + peso(o.total) + '</b> · ' + esc(o.paymentStatusLabel))}
        </ul>
      </div>
      <div class="dsp-order-btns">
        <button class="btn secondary" type="button" id="dspCopyAll">${ic('copy')} Copy Booking Details</button>
        <a class="btn secondary" href="${esc(S.cfg.transportifyUrl)}" target="_blank" rel="noopener">${ic('ext')} Open Transportify</a>
        ${ext.url ? `<a class="btn secondary" href="${esc(ext.url)}" target="_blank" rel="noopener">${ic('ext')} View Provider Booking</a>` : ''}
        <button class="btn secondary" type="button" id="dspView">${ic('file')} View Order</button>
      </div>
    </article>

    ${d.exceptions.length ? `<ul class="dsp-exlist" aria-label="Things to fix">${ex}</ul>` : ''}
    ${closed ? `<p class="dsp-closed">${o.status === 'CANCELLED' ? 'This order is cancelled' : 'This order is completed'} — it can't be dispatched again.${o.rebookedAs ? ` It was rebooked as <a href="#" data-open="${esc(o.rebookedAs)}">${esc(o.rebookedAs)}</a>.` : ''}</p>` : ''}
    ${d.transferOffer && !closed ? `<div class="dsp-transfer">The original order <b>${esc(d.transferOffer.from)}</b> has ${esc(d.transferOffer.provider)} booking <b>${esc(d.transferOffer.ref)}</b>${d.transferOffer.cancelStatus === 'pending' ? ' (cancellation pending)' : ''}.
      <button class="btn secondary sm" type="button" id="dspTransferBtn">Move it to ${esc(o.id)}</button></div>` : ''}
    ${r.cancel && r.cancel.status === 'pending' ? `<div class="dsp-cancelbox"><b>Provider cancellation pending.</b> Cancel booking ${esc(ext.ref)} with ${esc(prov.name || 'the provider')}, then confirm here.
      <div class="dsp-grid">${field('Cancellation reference', '<input class="input" id="fCRef" maxlength="60">')}${owner ? field('Cancellation charge (₱)', '<input class="input" id="fCCharge" inputmode="decimal" placeholder="0">') : ''}</div>
      <button class="btn primary sm" type="button" id="dspCancelConfirm">Confirm provider cancellation</button></div>` : ''}

    <div class="dsp-grid g2">
      ${field('Logistics Provider', `<select class="input" id="fProv" data-g="dispatch" ${closed ? 'disabled' : ''}>${providerOpts}</select>`)}
      ${field('External Booking Reference', `<input class="input mono" id="fRef" data-g="dispatch" maxlength="60" placeholder="e.g. 21104241" value="${esc(ext.ref || '')}" ${closed ? 'disabled' : ''} autocomplete="off">`)}
      <span id="fPartnerWrap" class="g-span" ${prov.type === 'partner' ? '' : 'hidden'}>${field('Trucking partner', `<select class="input" id="fPartner" data-g="dispatch">${partnerOpts}</select>`)}${S.cfg.partners.length ? '' : '<small class="muted">No partners saved yet — add them under Trucking partners.</small>'}</span>
      <span id="fOtherWrap" class="g-span" ${prov.type === 'other' ? '' : 'hidden'}>${field('Provider name', `<input class="input" id="fOther" data-g="dispatch" maxlength="80" value="${esc(prov.type === 'other' ? prov.name : '')}">`)}</span>
    </div>
    <div class="dsp-grid g3">
      ${field('Driver', `<input class="input" id="dName" data-g="driver" maxlength="80" placeholder="Full name" value="${esc(drv.name || '')}" ${closed ? 'disabled' : ''}>`)}
      ${field('Plate Number', `<input class="input mono" id="dPlate" data-g="driver" maxlength="12" placeholder="ABC1234" value="${esc(drv.plateNumber || '')}" ${closed ? 'disabled' : ''}>`)}
      ${field('Assigned Vehicle', `<select class="input" id="dType" data-g="driver" ${closed ? 'disabled' : ''}>${vehOpts}</select>`)}
      ${field('Driver Mobile', `<input class="input" id="dPhone" data-g="driver" inputmode="tel" maxlength="13" placeholder="9XX XXX XXXX" value="${esc(drv.phone || '')}" ${closed ? 'disabled' : ''}>`)}
      ${field('Make &amp; Model', `<input class="input" id="dModel" data-g="driver" maxlength="80" placeholder="e.g. Isuzu F-Series" value="${esc(drv.vehicleModel || '')}" ${closed ? 'disabled' : ''}>`)}
      ${field('Vehicle Colour', `<input class="input" id="dColor" data-g="driver" maxlength="40" placeholder="e.g. White" value="${esc(drv.vehicleColor || '')}" ${closed ? 'disabled' : ''}>`)}
    </div>
    ${drv.vehicleType && o.bookedVehicle && norm(drv.vehicleType) !== norm(o.bookedVehicle) ? `<p class="dsp-warn">The driver's truck (${esc(drv.vehicleType)}) differs from the booked vehicle (${esc(o.bookedVehicle)}). To change what the customer pays, use <a href="#" id="dspChangeVeh2">Change vehicle</a> — the price only changes when you confirm it there.</p>` : ''}
    <div class="dsp-grid g2">
      ${field('Dispatch Status', `<select class="input dsp-status-sel st-${ST_CLASS[d.status]}" id="fStatus" data-g="status" ${d.next.length ? '' : 'disabled'}>${statusOpts}</select>`)}
      <span id="fNoteWrap" hidden>${field('Note', '<input class="input" id="fNote" data-g="status" maxlength="300" placeholder="What happened? (required for an exception)">')}</span>
    </div>
    <p class="dsp-help">${confirmedDriver ? `Driver assigned ${esc(when(o.confirmedAt))}. ` : 'Filling in the driver and pressing Update Dispatch assigns them — the customer then sees the driver, plate and vehicle, and their chat opens. '}Driver steps (On the way, Picked up…) also update the customer's tracking page.</p>

    <div class="dsp-acc">
      <details${!closed && ext.ref ? '' : ''}><summary>Order details <small>contacts · stops · extras · payment</small></summary><div class="acc-body">
        ${kv('Customer', esc(o.customer.name), o.customer.name)}${kv('Company', esc(o.customer.company), o.customer.company)}
        ${kv('Mobile', esc(phone(o.customer.phone)), o.customer.phone && '0' + o.customer.phone)}${kv('Email', esc(o.customer.email), o.customer.email)}
        <p class="acc-sub">${ic('route')} Route — ${o.destinations.length} drop-off${o.destinations.length > 1 ? 's' : ''} · ${Number(o.distanceKm || 0).toFixed(1)} km</p>
        <div class="dsp-stops">${stops}</div>
        ${kv('Helpers', o.helpers ? o.helpers + ' extra helper' + (o.helpers > 1 ? 's' : '') : 'None')}
        ${kv('Extras', esc(o.services.filter((x) => !/helper/i.test(x.name)).map((x) => x.name).join(', ') || 'None'))}
        ${kv('Weight · size', esc([o.cargo.weight, o.cargo.dimensions].filter(Boolean).join(' · ') || 'Not recorded'))}
        ${kv('Instructions', o.notes ? esc(o.notes) : '<span class="muted">None</span>', o.notes)}
        ${o.vehicleHistory.map((h) => kv('Vehicle changed ' + when(h.at), esc(h.from + ' → ' + h.to))).join('')}
        ${kv('Payment', esc(o.paymentMethod + ' · ' + o.paymentStatusLabel) + (o.paymentNotice ? ` · customer ref ${esc(o.paymentNotice.ref || '—')}` : ''))}
        <p class="muted small">Customer payment is verified only with Mark paid in Finance — never by dispatch.</p>
        ${o.rebookedFrom ? kv('Rebooked from', `<a href="#" data-open="${esc(o.rebookedFrom)}">${esc(o.rebookedFrom)}</a>`) : ''}${o.rebookedAs ? kv('Rebooked as', `<a href="#" data-open="${esc(o.rebookedAs)}">${esc(o.rebookedAs)}</a>`) : ''}
        ${kv('Tracking', (o.live ? '<span class="live-dot"></span> Driver is sharing live location' : 'Live location not available — the customer sees milestones only') + (o.trackUrl ? ` · <a href="${esc(o.trackUrl)}" target="_blank" rel="noopener">open ↗</a>` : ''))}
        ${!closed && (o.status === 'SEARCHING' || o.status === 'PENDING') && !o.interisland ? '<button class="btn ghost sm" type="button" id="dspChangeVeh">Change vehicle</button>' : ''}
      </div></details>
      <details><summary>Provider booking <small>status · link · ${owner ? 'cost · ' : ''}notes</small></summary><div class="acc-body">
        <div class="dsp-grid g2">
          ${field('Provider status (as you checked it)', `<select class="input" id="fPStatus" data-g="dispatch">${pstat}</select>`)}
          ${field('Confirmed on', `<input class="input" type="datetime-local" id="fConf" data-g="dispatch" value="${confDate}">`)}
          ${field('Booking link', `<input class="input" id="fUrl" data-g="dispatch" maxlength="500" placeholder="https://…" value="${esc(ext.url || '')}">`, 'g-span')}
          ${owner ? field('Provider cost (₱)', `<input class="input" id="fCost" data-g="dispatch" inputmode="decimal" value="${ext.cost == null ? '' : ext.cost}">`) : ''}
        </div>
        ${field('Provider notes', `<textarea class="input" id="fPNotes" data-g="dispatch" rows="2" maxlength="1000">${esc(ext.notes || '')}</textarea>`)}
        ${r.cancel && r.cancel.status === 'confirmed' ? `<p class="small">Provider cancellation confirmed ${esc(when(r.cancel.confirmedAt))}${r.cancel.ref ? ' · ref ' + esc(r.cancel.ref) : ''}${owner && r.cancel.charge ? ' · charge ' + peso(r.cancel.charge) : ''}.</p>` : ''}
      </div></details>
      ${!closed ? `<details><summary>Paste provider details <small>fill the form from Transportify's text</small></summary><div class="acc-body">
        <p class="muted small">Paste the booking text copied from Transportify (or a partner's message). You'll see what was found before anything changes; nothing is saved until you press Update Dispatch.</p>
        <textarea class="input" id="fPaste" rows="5" placeholder="Paste here…"></textarea>
        <button class="btn secondary sm" type="button" id="dspParse">Read details</button>
        <div id="dspPreview"></div></div></details>` : ''}
      <details><summary>Driver extras <small>photo · notes</small></summary><div class="acc-body">
        <div class="dsp-photo">
          ${r.driverPhoto ? `<img src="${esc(r.driverPhoto)}" alt="Driver photo" id="dPhotoImg">` : `<span class="dsp-photo-none" id="dPhotoImg">${ic('user')}</span>`}
          <label class="btn ghost sm">Upload photo (optional)<input type="file" accept="image/*" id="dPhoto" hidden ${closed ? 'disabled' : ''}></label>
          ${r.driverPhoto ? '<button class="btn ghost sm" type="button" id="dPhotoDel">Remove</button>' : ''}
        </div>
        ${field('Driver notes', `<textarea class="input" id="dNotes" data-g="driver" rows="2" maxlength="300" ${closed ? 'disabled' : ''}>${esc(drv.notes || '')}</textarea>`)}
      </div></details>
      ${owner && f ? `<details><summary>Money <small>admin only · ${f.profit == null ? 'enter provider cost' : 'profit ' + peso(f.profit)}</small></summary><div class="acc-body">
        <div class="dsp-money">
          <div><span>Customer quotation</span><b>${peso(f.price)}</b></div>
          <div><span>Provider cost</span><b>${f.providerCost == null ? '—' : peso(f.providerCost)}</b></div>
          <div><span>Other expenses</span><b>${peso(f.expenses)}</b></div>
          <div class="${f.profit == null ? '' : f.profit < 0 ? 'neg' : 'pos'}"><span>Contribution profit</span><b>${f.profit == null ? '—' : peso(f.profit)}</b><small>${f.margin == null ? '' : f.margin + '% margin'}</small></div>
        </div>
        <p class="acc-sub">Other expenses</p>
        <div id="fExpenses">${(r.expenses || []).map((x) => expRow(x)).join('')}</div>
        <button class="btn ghost sm" type="button" id="fAddExp">+ Add expense</button>
        <div class="dsp-grid g2">
          ${field('Provider payment', `<select class="input" id="fPPay" data-g="dispatch">${opt('unpaid', 'Not yet paid', r.providerPayment || 'unpaid')}${opt('paid', 'Paid', r.providerPayment)}</select>`)}
          <div class="dsp-field"><span>Customer payment</span><p class="dsp-ro">${esc(o.paymentStatusLabel)}</p></div>
        </div>
      </div></details>` : ''}
      <details><summary>Proof of delivery &amp; notes</summary><div class="acc-body">
        <label class="dsp-check"><input type="checkbox" id="fPod" data-g="dispatch" ${r.pod && r.pod.received ? 'checked' : ''}> Proof of delivery received (signed receipt / photo)</label>
        ${field('POD note', `<input class="input" id="fPodNote" data-g="dispatch" maxlength="300" value="${esc((r.pod && r.pod.note) || '')}">`)}
        ${field('Dispatch notes (internal)', `<textarea class="input" id="fNotes" data-g="dispatch" rows="2" maxlength="2000">${esc(r.notes || '')}</textarea>`)}
      </div></details>
      <details><summary>Dispatch history <small>${(r.history || []).length} entr${(r.history || []).length === 1 ? 'y' : 'ies'}</small></summary><div class="acc-body">
        ${(r.history || []).length ? `<ol class="dsp-hist">${r.history.slice().reverse().map((h) => `<li><span>${esc(when(h.at))} · ${esc(h.by)}</span>${esc(h.detail)}</li>`).join('')}</ol>` : '<p class="muted small">No dispatch activity yet.</p>'}
      </div></details>
    </div>`;

    $('#dspFoot').hidden = false;
    $('#dspSave').disabled = false;
    $('#dspCancelOrderBtn').hidden = closed;
    $('#dspSave').hidden = closed && !S.cfg.owner && false;
    wireBody(d);
  }

  const expRow = (x) => `<div class="dsp-exp"><input class="input" data-g="dispatch" data-exp="label" maxlength="80" placeholder="e.g. Toll fee" value="${esc(x ? x.label : '')}">
    <input class="input" data-g="dispatch" data-exp="amount" inputmode="decimal" placeholder="₱" value="${x ? x.amount : ''}"><button type="button" class="btn ghost sm" data-exp-del aria-label="Remove expense">✕</button></div>`;

  function wireBody(d) {
    const body = $('#dspBody');
    const mark = (e) => { const g = e.target.closest('[data-g]'); if (g) { setDirty(g.dataset.g); g.classList.remove('invalid'); } };
    body.oninput = mark;
    body.onchange = (e) => {
      mark(e);
      if (e.target.id === 'fProv') { $('#fPartnerWrap').hidden = e.target.value !== 'partner'; $('#fOtherWrap').hidden = e.target.value !== 'other'; }
      if (e.target.id === 'fStatus') { $('#fNoteWrap').hidden = !e.target.value; if (!e.target.value) S.dirty.delete('status'), setDirty(); }
      if (e.target.id === 'dPhoto') photoPicked(e.target.files[0]);
    };
    body.onclick = async (e) => {
      const cp = e.target.closest('[data-copy]'); if (cp) { e.preventDefault(); return copy(cp.dataset.copy, 'Copied.'); }
      const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); return selectOrder(op.dataset.open); }
      if (e.target.closest('[data-exp-del]')) { e.target.closest('.dsp-exp').remove(); return setDirty('dispatch'); }
      const id = (e.target.closest('[id]') || {}).id;
      if (id === 'fAddExp') return $('#fExpenses').insertAdjacentHTML('beforeend', expRow(null));
      if (id === 'dspCopyAll') return copy(bookingText(d.order), 'Booking details copied — paste them into Transportify.');
      if (id === 'dspView') return window.KargadaAdmin.view(d.order.id);
      if (id === 'dspParse') return parsePaste();
      if (id === 'dspApplyParse') return applyParse();
      if (id === 'dspCancelConfirm') return confirmCancel();
      if (id === 'dspTransferBtn') return transfer();
      if (id === 'dPhotoDel') { S.photo = ''; $('#dPhotoImg').outerHTML = `<span class="dsp-photo-none" id="dPhotoImg">Removed — press Update Dispatch</span>`; return setDirty('dispatch'); }
      if (id === 'dspChangeVeh' || id === 'dspChangeVeh2') {
        e.preventDefault();
        if (d.order.status !== 'SEARCHING' && d.order.status !== 'PENDING') return toast('The booked vehicle can only be changed before the driver is approved.', true);
        if (S.dirty.size && !(await ask('Unsaved changes', 'Save or discard your dispatch changes before changing the vehicle.', 'Discard and continue', true))) return;
        setDirty(null);
        if (!window.KargadaAdmin.booking(d.order.id)) await window.KargadaAdmin.reload();
        return window.KargadaAdmin.askVehicle(d.order.id);
      }
    };
    S.photo = undefined;
  }

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) { /* ignore */ } t.remove();
    }
    toast(msg);
  }

  /** The text an admin pastes into Transportify when booking by hand. */
  function bookingText(o) {
    const L = [];
    const c = (p) => [p.contactName, p.contactPhone ? '0' + p.contactPhone : ''].filter(Boolean).join(' · ');
    L.push(`KARGADA order ${o.id}`);
    L.push(`Pick-up time: ${o.schedulingMode === 'schedule' || o.schedulingMode === 'fullday' ? when(o.pickupAt) : 'ASAP'}${o.fullDay ? ` (Full Day, ${o.fullDay.hours} h)` : ''}`);
    L.push(`Vehicle: ${o.bookedVehicle}`);
    L.push('');
    L.push(`PICK-UP: ${o.pickup.label}`);
    if (o.pickup.details) L.push(`  Details: ${o.pickup.details}`);
    if (c(o.pickup)) L.push(`  Contact: ${c(o.pickup)}`);
    o.destinations.forEach((p, i) => {
      L.push(`DROP-OFF ${o.destinations.length > 1 ? i + 1 : ''}`.trim() + `: ${p.label}`);
      if (p.details) L.push(`  Details: ${p.details}`);
      if (c(p)) L.push(`  Contact: ${c(p)}`);
    });
    L.push('');
    L.push(`Cargo: ${o.cargo.description || 'not specified'}`);
    L.push(`Helpers: ${o.helpers ? o.helpers + ' extra helper' + (o.helpers > 1 ? 's' : '') : 'none (driver only)'}`);
    const extras = o.services.filter((x) => !/helper/i.test(x.name)).map((x) => x.name);
    L.push(`Extra services: ${extras.length ? extras.join(', ') : 'none'}`);
    if (o.requireSignatures) L.push('Signature / proof of delivery required at every stop');
    if (o.notes) L.push(`Instructions: ${o.notes}`);
    return L.join('\n');
  }

  // ------------------------------------------------- Update Dispatch --
  function dispatchBody(version) {
    const v = (id) => { const el = $('#' + id); return el ? el.value : undefined; };
    const owner = S.cfg.owner;
    const type = v('fProv');
    const b = {
      version,
      provider: { type: type || '', partnerId: type === 'partner' ? v('fPartner') : '', name: type === 'other' ? v('fOther') : '' },
      external: { ref: (v('fRef') || '').trim(), url: (v('fUrl') || '').trim(), status: v('fPStatus') || '', notes: v('fPNotes') || '',
        confirmedAt: v('fConf') ? new Date(v('fConf') + ':00+08:00').toISOString() : '' },
      pod: { received: $('#fPod').checked, note: v('fPodNote') || '' },
      notes: v('fNotes') || ''
    };
    if (owner && $('#fCost')) b.external.cost = v('fCost').trim();
    if (owner && $('#fExpenses')) b.expenses = $$('#fExpenses .dsp-exp').map((r) => ({ label: $('[data-exp="label"]', r).value, amount: $('[data-exp="amount"]', r).value }));
    if (owner && $('#fPPay')) b.providerPayment = v('fPPay');
    if (S.photo !== undefined) b.driverPhoto = S.photo;
    if (!S.detail.dispatchable) { delete b.provider; b.external = { status: b.external.status, notes: b.external.notes, ...(b.external.cost !== undefined ? { cost: b.external.cost } : {}) }; }
    return b;
  }
  function driverBody() {
    const v = (id) => $('#' + id).value.trim();
    const driver = { name: v('dName'), phone: v('dPhone').replace(/\D/g, '').replace(/^63/, '').replace(/^0/, ''), vehicleType: v('dType'),
      vehicleModel: v('dModel'), plateNumber: v('dPlate'), vehicleColor: v('dColor'), notes: v('dNotes') };
    const prev = S.detail.order.driver || {};   // keep licence/registration already on file
    for (const k of ['licenseNo', 'licenseType', 'licenseExpiry', 'licenseRestrictions', 'orNumber', 'crNumber', 'registrationExpiry', 'savedDriverId']) if (prev[k]) driver[k] = prev[k];
    return driver;
  }
  const FIELD_OF = { ref: 'fRef', url: 'fUrl', cost: 'fCost', provider: 'fProv', confirmedAt: 'fConf', expenses: 'fExpenses' };

  /**
   * One button: saves the provider booking, then the driver (assigning them if
   * the order has no approved driver yet), then the status — in that order,
   * each step using the version the previous one returned.
   */
  async function updateAll() {
    const d = S.detail; if (!d) return;
    const id = d.order.id;
    const groups = new Set(S.dirty);
    if (!groups.size) return toast('Nothing changed yet.');
    const statusTo = $('#fStatus') ? $('#fStatus').value : '';
    if (groups.has('status') && !statusTo) groups.delete('status');
    // Decide up front what the customer will see, and ask once.
    const drv = groups.has('driver') ? driverBody() : null;
    const approve = drv && d.order.status !== 'CONFIRMED' && d.order.status !== 'COMPLETED' && drv.name.length >= 2;
    if (approve && !(await ask('Assign this driver?', `${drv.name} (${drv.plateNumber || 'no plate'}, ${drv.vehicleType}) will be shown to the customer for ${id} and their chat will open.`, 'Assign driver'))) return;
    if (statusTo === 'completed' && !(await ask('Complete this order?', `${id} will be marked Completed for the customer too.`, 'Mark completed'))) return;
    if (statusTo === 'exception' && !$('#fNote').value.trim()) { $('#fNote').classList.add('invalid'); $('#fNote').focus(); return toast('Describe the problem for the exception.', true); }
    const btn = $('#dspSave'); btn.disabled = true;
    let cur = d, done = [];
    const post = (path, body) => api('/api/admin/dispatch/' + encodeURIComponent(id) + path, { method: 'POST', body: JSON.stringify(body) });
    try {
      if (groups.has('dispatch')) { cur = await post('', dispatchBody(cur.dispatch.version || 0)); S.detail = cur; S.dirty.delete('dispatch'); done.push('booking details'); }
      if (groups.has('driver')) { cur = await post('/driver', { version: cur.dispatch.version || 0, driver: { ...drv, approve } }); S.detail = cur; S.dirty.delete('driver'); done.push(approve ? 'driver assigned' : 'driver details'); }
      if (groups.has('status')) { cur = await post('/status', { version: cur.dispatch.version || 0, status: statusTo, note: $('#fNote').value }); S.detail = cur; S.dirty.delete('status'); done.push('status → ' + cur.statusLabel); }
      render(cur);
      toast(`${id}: ${done.join(', ')} saved.`);
      load(true); window.KargadaAdmin.reload();
    } catch (e) {
      if (done.length) toast(`${done.join(', ')} saved — but: ${e.message}`, true); else toast(e.message, true);
      if (e.data && e.data.conflict) {
        if (await ask('Updated by someone else', e.message, 'Reload their version')) render(e.data.current);
      } else {
        const fld = e.data && e.data.field && FIELD_OF[e.data.field];
        const target = fld ? $('#' + fld) : /driver|plate|vehicle type|mobile/i.test(e.message) ? $('#dName') : null;
        if (target) { const acc = target.closest('details'); if (acc) acc.open = true; target.classList.add('invalid'); target.focus(); }
      }
      setDirty();
    } finally { btn.disabled = false; }
  }

  async function confirmCancel() {
    const d = S.detail;
    if (!(await ask('Confirm provider cancellation?', `Only confirm once ${d.dispatch.external.ref} is really cancelled with ${d.dispatch.provider.name || 'the provider'}.`, 'Yes, it is cancelled'))) return;
    try {
      const r = await api('/api/admin/dispatch/' + encodeURIComponent(d.order.id) + '/cancel-confirm', { method: 'POST',
        body: JSON.stringify({ version: d.dispatch.version || 0, ref: $('#fCRef').value, charge: $('#fCCharge') ? $('#fCCharge').value : undefined }) });
      render(r); load(true); toast('Provider cancellation confirmed.');
    } catch (e) { toast(e.message, true); }
  }

  async function transfer() {
    const d = S.detail, t = d.transferOffer;
    if (S.dirty.size && !(await ask('Unsaved changes', 'Save or discard your changes before moving a provider booking.', 'Discard and continue', true))) return;
    const ok = await ask('Move the provider booking?', `${t.provider} booking ${t.ref} will be moved from ${t.from} to ${d.order.id}. The driver is not moved — assign the driver on ${d.order.id} separately. Only do this if the provider booking really serves the new order.`, 'Move booking');
    if (!ok) return;
    try {
      const r = await api('/api/admin/dispatch/' + encodeURIComponent(t.from) + '/transfer', { method: 'POST',
        body: JSON.stringify({ version: t.version, toBookingId: d.order.id, targetVersion: d.dispatch.version || 0, confirm: true }) });
      render(r.to); load(true); toast(`Booking ${t.ref} moved to ${d.order.id}.`);
    } catch (e) { toast(e.message, true); if (e.data && e.data.conflict) selectOrder(d.order.id, true, true); }
  }

  // ------------------------------------------- driver photo (optional) --
  function photoPicked(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) return toast('Choose an image file.', true);
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 320 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      S.photo = c.toDataURL('image/jpeg', 0.8);
      $('#dPhotoImg').outerHTML = `<img src="${S.photo}" alt="Driver photo" id="dPhotoImg">`;
      setDirty('dispatch');
    };
    img.onerror = () => toast('That image could not be read.', true);
    img.src = url;
  }

  // ------------------------------------ Paste Provider Details (parser) --
  /*
   * Deterministic: labelled values first ("Booking ID: 123"), then well-known
   * shapes (PH mobile numbers, plates, peso amounts, vehicle names). Several
   * different values for one field = ambiguous; the admin decides.
   */
  function parseProvider(text) {
    const t = String(text || '').replace(/\r/g, '');
    const out = {};
    const uniq = (a) => [...new Set(a.map((x) => String(x).trim()).filter(Boolean))];
    const label = (re) => uniq([...t.matchAll(re)].map((m) => m[1]));
    // Booking reference
    let refs = label(/(?:booking\s*(?:id|no\.?|number|code|ref(?:erence)?)|reference\s*(?:no\.?|number)?|ref\.?\s*no\.?|order\s*(?:id|no\.?|number))\s*[:#\-]?\s*#?\s*([A-Z0-9][A-Z0-9-]{3,})/gi);
    if (!refs.length) refs = uniq([...t.matchAll(/(?:^|\s)#\s?(\d{5,})\b/g)].map((m) => m[1]));
    out.ref = refs;
    // Driver name
    out.name = label(/driver(?:'s)?\s*(?:name)?\s*[:\-]\s*([A-Za-zÑñ][A-Za-zÑñ.'\- ]{1,58}[A-Za-zÑñ.])/gi).map((s) => s.replace(/\s+/g, ' '));
    // Mobile numbers (prefer those on a driver/contact/phone line)
    const ph = (s) => s.replace(/\D/g, '').replace(/^63/, '').replace(/^0/, '');
    const lines = t.split('\n');
    const phoneRe = /(?:\+?63|0)?[\s-]?9\d{2}[\s-]?\d{3}[\s-]?\d{4}/g;
    const near = lines.filter((l) => /driver|contact|phone|mobile|tel|cp/i.test(l)).flatMap((l) => l.match(phoneRe) || []);
    out.phone = uniq((near.length ? near : (t.match(phoneRe) || [])).map(ph)).filter((p) => /^9\d{9}$/.test(p));
    // Plate
    let plates = label(/plate\s*(?:no\.?|number|#)?\s*[:#\-]?\s*([A-Z]{2,3}[\s-]?\d{3,5}|\d{3,4}[\s-]?[A-Z]{2,3})\b/gi);
    if (!plates.length) plates = uniq((t.match(/\b[A-Z]{3}[\s-]?\d{3,4}\b/g) || []).filter((p) => !/^(PHP|KG-|REF)/i.test(p)));
    out.plate = plates.map((p) => p.toUpperCase().replace(/[\s-]+/, ' ').replace(/^([A-Z]+) (\d+)$/, '$1$2'));
    // Vehicle type: match the fleet names KARGADA uses
    const lower = t.toLowerCase();
    const KEYS = [[/wing\s*van[^\n]{0,12}40/i, 'wing_van_40'], [/wing\s*van[^\n]{0,12}32/i, 'wing_van_32'], [/wing\s*van/i, 'wing_van_32'],
      [/6\s*w(?:heel(?:er)?)?\s*fwd|fwd\s*(?:truck)?/i, 'fwd_truck_6w'], [/open\s*truck[^\n]{0,8}21|21\s*ft\s*open/i, 'open_truck_21'],
      [/open\s*truck[^\n]{0,8}10|10\s*ft\s*open/i, 'open_truck_10'], [/closed\s*van[^\n]{0,6}6\s*w/i, 'closed_van_6w'], [/closed\s*van/i, 'closed_van_4w'],
      [/l300|l-300/i, 'l300_van'], [/light\s*van/i, 'light_van'], [/small\s*pick\s*-?up|pick\s*-?up\s*truck/i, 'small_pickup'],
      [/mpv|suv/i, 'mpv_suv'], [/\bsedan\b/i, 'sedan']];
    const vLine = label(/(?:vehicle|truck|service)\s*(?:type)?\s*[:\-]\s*([^\n]{3,60})/gi).join('\n') || lower;
    const vids = uniq(KEYS.filter(([re]) => re.test(vLine)).map(([, id]) => id));
    out.vehicle = uniq(vids.map((id) => (S.cfg.vehicles.find((v) => v.id === id) || {}).name));
    if (out.vehicle.length > 1 && vids.includes('wing_van_40') && vids.includes('wing_van_32')) out.vehicle = [out.vehicle[0]];
    // Pick-up time
    const pt = label(/pick\s*-?\s*up\s*(?:time|date|schedule|on)?\s*[:\-]\s*([^\n]{6,60})/gi);
    out.pickup = uniq(pt.map((s) => { const ms = Date.parse(s.replace(/(\d)(am|pm)/i, '$1 $2')); return Number.isNaN(ms) ? 'invalid:' + s : new Date(ms).toISOString(); }));
    // Cost (a labelled peso amount; otherwise any single ₱ amount)
    const amt = (s) => Number(String(s).replace(/,/g, ''));
    let costs = label(/(?:total(?:\s*(?:fare|price|cost|amount))?|fare|price|cost|amount\s*due|you\s*pay)\s*[:\-]?\s*(?:PHP|₱|P)\s?([\d,]+(?:\.\d{1,2})?)/gi).map(amt);
    if (!costs.length) costs = uniq((t.match(/(?:PHP|₱)\s?([\d,]+(?:\.\d{1,2})?)/gi) || []).map((m) => m.replace(/[^\d.,]/g, ''))).map(amt);
    out.cost = uniq(costs.filter((n) => n > 0 && n < 10000000));
    return out;
  }

  const PF = [
    ['ref', 'Booking reference', 'fRef', 'dispatch'], ['name', 'Driver name', 'dName', 'driver'], ['phone', 'Driver mobile', 'dPhone', 'driver'],
    ['vehicle', 'Vehicle type', 'dType', 'driver'], ['plate', 'Plate number', 'dPlate', 'driver'], ['pickup', 'Pick-up time', null], ['cost', 'Provider cost (₱)', 'fCost', 'dispatch']
  ];
  function parsePaste() {
    const text = $('#fPaste').value;
    if (!text.trim()) return toast('Paste the provider\'s booking details first.', true);
    const p = parseProvider(text); S.parsed = p;
    const o = S.detail.order;
    const rows = PF.map(([k, label, target]) => {
      if (k === 'cost' && !$('#fCost')) return '';
      const vals = p[k] || [];
      const cur = target && $('#' + target) ? $('#' + target).value.trim() : '';
      let state = 'ok', note = '', val = vals[0];
      if (!vals.length) { state = 'missing'; note = 'Not found'; }
      else if (vals.length > 1) { state = 'ambiguous'; note = 'Several values: ' + vals.join(' / '); }
      if (k === 'pickup' && vals.length) {
        if (String(val).startsWith('invalid:')) { state = 'invalid'; note = 'Could not read “' + val.slice(8) + '”'; val = ''; }
        else {
          const diff = Math.abs(Date.parse(val) - Date.parse(o.pickupAt)) / 60000;
          note = diff > 30 ? `Differs from the order's pick-up (${when(o.pickupAt)}) — check with the customer` : 'Matches the order';
          if (diff > 30) state = 'ambiguous';
        }
      }
      if (k === 'phone' && val && !/^9\d{9}$/.test(val)) { state = 'invalid'; note = 'Not a PH mobile number'; }
      const display = k === 'pickup' && val ? when(val) : k === 'phone' && val ? phone(val) : k === 'cost' && val ? peso(val) : val;
      const overwrite = cur && val && String(cur).replace(/\D/g, '') !== String(val).replace(/\D/g, '') && cur.toUpperCase() !== String(val).toUpperCase();
      const can = target && val && state !== 'invalid';
      return `<tr class="pv-${state}"><td>${label}</td><td>${display ? esc(display) : '—'}${note ? `<small>${esc(note)}</small>` : ''}</td>
        <td>${cur ? esc(k === 'cost' ? peso(cur) : cur) : '<span class="muted">empty</span>'}</td>
        <td>${can ? `<label class="dsp-check"><input type="checkbox" data-use="${k}" ${overwrite || state === 'ambiguous' ? '' : 'checked'}> ${overwrite ? 'Replace' : 'Use'}</label>` : ''}</td></tr>`;
    }).join('');
    $('#dspPreview').innerHTML = `<table class="dsp-pv"><thead><tr><th>Field</th><th>Found</th><th>Now</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted small">Ticked values fill the form. Values that would replace something are not ticked — tick them only if you're sure.</p>
      <button class="btn secondary sm" type="button" id="dspApplyParse">Fill the form</button>`;
  }
  function applyParse() {
    const p = S.parsed || {}; let n = 0;
    for (const [k, , target, g] of PF) {
      const box = $(`[data-use="${k}"]`);
      if (!box || !box.checked || !target || !$('#' + target)) continue;
      const v = p[k][0];
      if (k === 'vehicle') { const sel = $('#dType'); if (![...sel.options].some((o) => o.value === v)) sel.insertAdjacentHTML('beforeend', `<option>${esc(v)}</option>`); sel.value = v; }
      else $('#' + target).value = v;
      setDirty(g);
      if (k === 'ref' && !$('#fProv').value) { $('#fProv').value = 'transportify'; $('#fProv').dispatchEvent(new Event('change', { bubbles: true })); }
      n++;
    }
    toast(n ? `${n} field${n > 1 ? 's' : ''} filled — review, then press Update Dispatch.` : 'Nothing was ticked.');
  }

  // ---------------------------------------------------- thresholds --
  function openSettings() {
    const t = S.cfg.thresholds;
    $('#thUpcoming').value = t.upcomingHours; $('#thOverdue').value = t.overdueMinutes; $('#thStale').value = t.staleHours; $('#thUnpaid').value = t.unpaidHours;
    $('#thError').textContent = '';
    $('#dspSettings').classList.add('open');
  }
  async function saveSettings() {
    try {
      const r = await api('/api/admin/dispatch/config', { method: 'POST', body: JSON.stringify({ thresholds: {
        upcomingHours: $('#thUpcoming').value, overdueMinutes: $('#thOverdue').value, staleHours: $('#thStale').value, unpaidHours: $('#thUnpaid').value } }) });
      S.cfg.thresholds = r.thresholds;
      $('#dspSettings').classList.remove('open');
      toast('Warning settings saved.'); load();
    } catch (e) { $('#thError').textContent = e.message; }
  }

  window.KargadaDispatch = { load, open: async (id) => { try { await boot(); } catch (e) { return; } return id ? pick(id) : $('#dspCombo').focus(); }, parseProvider: (t) => parseProvider(t) };
})();
