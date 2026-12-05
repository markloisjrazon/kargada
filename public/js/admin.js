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

  async function setStatus(id, status, reason) {
    try {
      const updated = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/status', {
        method: 'POST', body: JSON.stringify({ status, reason })
      });
      const i = state.bookings.findIndex((b) => b.id === id);
      if (i >= 0) state.bookings[i] = updated;
      render();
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
    if (b.status === 'SEARCHING' || b.status === 'PENDING') out.push(`<button class="btn primary${sz}" data-act="CONFIRMED" data-id="${esc(b.id)}">Assign driver</button>`);
    if (b.status === 'CONFIRMED') out.push(`<button class="btn primary${sz}" data-act="COMPLETED" data-id="${esc(b.id)}">Mark completed</button>`);
    if (b.status === 'SEARCHING' || b.status === 'PENDING' || b.status === 'CONFIRMED') out.push(`<button class="btn ghost-danger${sz}" data-act="CANCEL" data-id="${esc(b.id)}">Cancel</button>`);
    out.push(`<a class="btn secondary${sz}" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener">Invoice</a>`);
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
        <td><b class="ref">${esc(b.id)}</b><small>${when(b.createdAt)}</small></td>
        <td><b>${esc(c.name)}</b><small>+63 ${esc(c.phone)}${c.company ? ' · ' + esc(c.company) : ''}</small></td>
        <td class="route-cell"><span>${esc(short(b.pickup.label))} → ${esc(short(last.label))}</span>
          <small>${b.destinations.length > 1 ? b.destinations.length + ' drop-offs · ' : ''}${b.quote.distanceKm.toFixed(1)} km</small></td>
        <td><span>${esc(b.quote.vehicle.name)}</span><small>${b.schedulingMode === 'schedule' ? when(b.pickupAt) : 'ASAP'}</small></td>
        <td class="num"><b>${peso(b.quote.total)}</b><small>${b.paymentMethod === 'billed' ? 'Billed' : 'Cash/GCash'}</small></td>
        <td><span class="badge s-${b.status.toLowerCase()}">${LABEL[b.status] || esc(b.status)}</span></td>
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
    $('#custTab').textContent = 'Customers (' + state.people.filter((u) => u.role !== 'admin').length + ')';
    $('#custEmpty').hidden = list.length > 0;
    $('#custRows').innerHTML = list.map((u) => {
      const initials = String(u.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
      const avatar = u.avatar
        ? `<img class="avatar" src="${esc(u.avatar)}" alt="" referrerpolicy="no-referrer">`
        : `<span class="avatar">${esc(initials)}</span>`;
      const methods = [
        u.google ? '<span class="g">Google</span>' : '',
        u.password ? '<span>Password</span>' : '',
        u.role === 'admin' ? '<span class="a">Admin</span>' : ''
      ].join('');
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
      </tr>`;
    }).join('');
  }

  function showTab(tab) {
    state.tab = tab;
    $$('.admin-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    $('#ordersSection').hidden = tab !== 'orders';
    $('#customersSection').hidden = tab !== 'customers';
    $('#pageTitle').textContent = tab === 'orders' ? 'Orders' : 'Customers';
    if (tab === 'customers') loadCustomers();
  }

  // ----------------------------------------------------------- details --
  function openDetail(id) {
    const b = state.bookings.find((x) => x.id === id);
    if (!b) return;
    const c = b.contact || {};
    const r = b.recipient || {};
    const kv = (k, v) => (v ? `<div class="kv"><span>${k}</span><span>${v}</span></div>` : '');
    $('#detailTitle').textContent = 'Order ' + b.id;
    $('#detailStatus').textContent = LABEL[b.status] || b.status;
    $('#detailBody').innerHTML = `
      <h4 class="mini-title">Customer</h4>
      ${kv('Name', esc(c.name))}${kv('Mobile', '+63 ' + esc(c.phone))}${kv('Email', esc(c.email))}
      ${kv('Company', esc(c.company))}${kv('Address', esc(c.address))}${kv('TIN', esc(c.tin))}
      ${kv('Account', b.account ? esc(b.account.name) + ' · ' + esc(b.account.email || '+63 ' + b.account.phone) : 'No account (older order)')}
      <h4 class="mini-title">Route</h4>
      <div class="sum-stop"><span class="stop-dot pickup"></span><span>${esc(b.pickup.label)}</span></div>
      ${b.destinations.map((d, i) => `<div class="sum-stop"><span class="stop-dot drop">${b.destinations.length > 1 ? i + 1 : ''}</span><span>${esc(d.label)}</span></div>`).join('')}
      ${kv('Distance', b.quote.distanceKm.toFixed(2) + ' km · about ' + b.quote.durationMin + ' min')}
      ${kv('Vehicle', esc(b.quote.vehicle.name))}
      ${kv('Pick-up', b.schedulingMode === 'schedule' ? when(b.pickupAt) : 'As soon as possible')}
      ${kv('Recipient', esc([r.name, r.phone && '+63 ' + r.phone].filter(Boolean).join(' · ')))}
      ${kv('Notes', esc(b.notes))}
      <h4 class="mini-title">Charges</h4>
      ${b.quote.lines.map((l) => kv(esc(l.label), peso(l.amount))).join('')}
      <div class="kv total"><span>Total (VAT inclusive)</span><span>${peso(b.quote.total)}</span></div>
      <h4 class="mini-title">History</h4>
      ${kv('Placed', when(b.createdAt))}${kv('Confirmed', b.confirmedAt && when(b.confirmedAt))}
      ${kv('Completed', b.completedAt && when(b.completedAt))}
      ${kv('Cancelled', b.cancelledAt && when(b.cancelledAt) + ' by ' + esc(b.cancelledBy || '—') + (b.cancelReason ? ' · ' + esc(b.cancelReason) : ''))}
      <div id="adminChat"></div>`;
    $('#detailFoot').innerHTML = actionButtons(b, true);
    openModal($('#detailSheet'));
    loadAdminChat(b);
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
      <div class="admin-chat" id="adminChatLog">${msgs.map(adminBubble).join('') || '<p class="muted small">No messages yet.</p>'}</div>
      <form class="chat-form" id="adminChatForm">
        <input type="text" id="adminChatInput" placeholder="Reply as the driver…" autocomplete="off" maxlength="2000">
        <button type="submit" aria-label="Send">➤</button>
      </form>
      <p class="muted small">You send as the driver. Click any message to edit it.</p>`;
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

  function adminBubble(m) {
    const who = m.sender === 'customer' ? 'Customer' : m.sender === 'driver' ? 'Driver' : 'Admin';
    const editing = chatEditId === m.id;
    if (editing) {
      return `<div class="abub ${m.sender}">
        <span class="abub-who">${who}</span>
        <input class="abub-edit" id="edit-${esc(m.id)}" value="${esc(m.text)}" maxlength="2000">
        <button class="abub-act" data-save="${esc(m.id)}">Save</button>
      </div>`;
    }
    return `<div class="abub ${m.sender}">
      <span class="abub-who">${who}${m.editedAt ? ' · edited' : ''}</span>
      <span class="abub-text">${esc(m.text)}</span>
      <button class="abub-act" data-edit="${esc(m.id)}" title="Edit">✎</button>
    </div>`;
  }

  function startEdit(b, mid) { chatEditId = mid; loadAdminChat(b).then(() => { const i = $('#edit-' + mid); if (i) { i.focus(); i.select(); } }); }

  async function saveEdit(b, mid) {
    const inp = $('#edit-' + mid); if (!inp) return;
    const text = inp.value.trim(); if (!text) return;
    try {
      await api('/api/admin/bookings/' + encodeURIComponent(b.id) + '/messages/' + encodeURIComponent(mid), { method: 'POST', body: JSON.stringify({ text }) });
      chatEditId = null; loadAdminChat(b); toast('Message updated.');
    } catch (err) { toast(err.message, true); }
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

  function onAction(e) {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      e.stopPropagation();
      if (btn.dataset.act === 'CANCEL') askCancel(btn.dataset.id);
      else setStatus(btn.dataset.id, btn.dataset.act);
      return true;
    }
    return !!e.target.closest('a');
  }

  // -------------------------------------------------------------- wire --
  async function boot() {
    try {
      const me = await api('/api/auth/me');
      if (me.user.role !== 'admin') { location.href = '/'; return; }
      $('#whoAmI').textContent = me.user.name;
    } catch (err) { return; }

    $('#logoutBtn').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      location.href = '/login';
    });
    $('#refreshBtn').addEventListener('click', () => (state.tab === 'customers' ? loadCustomers() : load()));
    $$('.admin-tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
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

    $('#confirmCancelBtn').addEventListener('click', async () => {
      if (!state.cancelId) return;
      closeModal($('#cancelSheet'));
      await setStatus(state.cancelId, 'CANCELLED', $('#cancelReason').value.trim());
      state.cancelId = null;
    });

    $$('.modal-backdrop').forEach((bd) => bd.addEventListener('click', (e) => {
      if (e.target === bd || e.target.closest('[data-close]')) closeModal(bd);
    }));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') $$('.modal-backdrop.open').forEach(closeModal);
    });

    await load();
    loadCustomers(true);
    setInterval(() => {
      if (document.hidden) return;
      load(true);
      if (state.tab === 'customers') loadCustomers(true);
    }, 20000);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
