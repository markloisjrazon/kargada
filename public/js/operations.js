/* KARGADA admin — Operational Settings (owner only).
   Fulfillment mode, module switches, founding-driver programme, driver network and
   fulfillment money. Every change asks for a reason and can be reverted. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const peso = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = (iso) => iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const toast = (m, e) => window.KargadaAdmin && window.KargadaAdmin.toast(m, e);
  let S = null;

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    if (res.status === 401) { location.href = '/login?next=/admin'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  /* A small dialog that asks for a reason (and, for a mode change, the mode name). */
  function ask({ title, body, confirmWord, button = 'Save change', danger = false }) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'ops-dlg';
      d.innerHTML = `<form method="dialog" class="ops-dlg-in">
        <h3>${esc(title)}</h3>${body ? `<p class="muted">${body}</p>` : ''}
        <label class="ops-lbl">Reason for this change <small>(saved in the change history)</small>
          <textarea class="input" name="reason" rows="2" maxlength="300" required placeholder="e.g. Starting a pilot in Pampanga with 3 accredited drivers"></textarea></label>
        ${confirmWord ? `<label class="ops-lbl">Type <b>${esc(confirmWord)}</b> to confirm<input class="input" name="confirm" autocomplete="off" required></label>` : ''}
        <div class="ops-dlg-foot"><button class="btn secondary" value="cancel" type="submit" formnovalidate>Cancel</button>
          <button class="btn ${danger ? 'danger' : 'primary'}" value="ok" type="submit">${esc(button)}</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => {
        const f = d.querySelector('form');
        const out = d.returnValue === 'ok' ? { reason: f.reason.value.trim(), confirm: f.confirm ? f.confirm.value.trim() : '' } : null;
        d.remove(); resolve(out);
      });
      d.showModal();
    });
  }

  const MOD_STATE = { on: ['On', 'on'], off: ['Off', 'off'], standby: ['Standby', 'standby'] };

  function render() {
    const c = S;
    const active = c.modes.find((m) => m.active);
    $('#opsModePill').innerHTML = `<span class="ops-dot"></span>${esc(active.label)}`;
    const modes = c.modes.map((m) => `<li class="ops-mode${m.active ? ' active' : ''}${m.ready ? '' : ' locked'}">
        <div><b>${esc(m.label)}</b>${m.active ? '<span class="ops-tag live">Active</span>' : m.ready ? '' : '<span class="ops-tag">Not built yet</span>'}
        <p>${esc(m.desc)}</p>${m.ready ? '' : `<p class="ops-needs">Needs: ${esc(m.needs)}</p>`}</div>
        ${m.active ? '' : `<button class="btn secondary sm" data-mode="${esc(m.id)}" ${m.ready ? '' : 'disabled'}>Switch to this</button>`}
      </li>`).join('');
    const mods = c.modules.map((m) => {
      const [lab, cls] = MOD_STATE[m.state] || [m.state, ''];
      const opts = ['on', 'standby', 'off'].map((st) => `<option value="${st}" ${st === m.state ? 'selected' : ''} ${st === 'on' && !m.ready ? 'disabled' : ''}>${MOD_STATE[st][0]}</option>`).join('');
      return `<tr><td><b>${esc(m.label)}</b><small>${esc(m.note)}</small></td>
        <td>${m.ready ? '<span class="ops-tag live">Built</span>' : '<span class="ops-tag">Not built yet</span>'}</td>
        <td><span class="ops-state ${cls}">${lab}</span></td>
        <td>${m.locked ? '<small class="muted">Always on</small>' : `<select class="input sm" data-module="${esc(m.id)}">${opts}</select>`}</td></tr>`;
    }).join('');
    const f = c.founding;
    const n = c.network;
    const comp = n.compliance || {};
    const fin = c.fulfillment;
    const finRows = fin.rows.length ? fin.rows.map((r) => `<tr><td><b>${esc(r.label)}</b></td><td>${r.orders}</td><td>${peso(r.revenue)}</td>
        <td>${peso(r.providerCost)}${r.costMissing ? `<small class="neg"> · ${r.costMissing} without cost</small>` : ''}</td><td>${peso(r.expenses)}</td>
        <td>${r.margin == null ? '<small class="muted">Add provider costs to see it</small>' : `<b class="${r.margin < 0 ? 'neg' : 'pos'}">${peso(r.margin)}</b>`}</td></tr>`).join('')
      : '<tr><td colspan="6" class="muted">No orders in the last 30 days.</td></tr>';
    const hist = c.history.length ? c.history.map((h) => {
      const what = h.kind === 'mode' ? `Mode: ${esc(h.from)} → <b>${esc(h.to)}</b>` : h.kind === 'module' ? `${esc((c.modules.find((m) => m.id === h.module) || {}).label || h.module)}: ${esc(h.from)} → <b>${esc(h.to)}</b>` : 'Founding driver programme updated';
      return `<li><div>${what}${h.revertOf ? ' <span class="ops-tag">Revert</span>' : ''}<small>${when(h.at)} · ${esc(h.by)} — “${esc(h.reason)}”</small></div>
        ${h.reverted || h.revertOf ? (h.reverted ? '<small class="muted">Reverted</small>' : '') : `<button class="btn ghost sm" data-revert="${esc(h.id)}">Revert</button>`}</li>`;
    }).join('') : '<li class="muted">No changes yet. Production starts in External only.</li>';

    $('#opsBody').innerHTML = `
    <div class="ops-grid">
      <section class="ops-card ops-wide"><h2>Fulfillment mode</h2>
        <p class="muted">Modes marked “Not built yet” unlock when the software behind them is finished and tested — they can't be switched on by accident.</p>
        <ul class="ops-modes">${modes}</ul></section>

      <section class="ops-card ops-wide"><h2>Modules</h2>
        <table class="ops-table"><thead><tr><th>Module</th><th>Software</th><th>Now</th><th>Set to</th></tr></thead><tbody>${mods}</tbody></table></section>

      <section class="ops-card"><h2>Founding driver programme</h2>
        <p class="muted">Registration, activation and membership are always free. Drivers keep 100% of tips. The offer stays off until you switch it on, and never changes the commission of a booking already accepted.</p>
        <form id="opsFounding" class="ops-form">
          <label class="ops-check"><input type="checkbox" name="enabled" ${f.enabled ? 'checked' : ''}> Offer the introductory commission</label>
          <div class="ops-row"><label>Standard commission %<input class="input" name="standardCommissionPct" type="number" step="0.5" min="0" max="30" value="${f.standardCommissionPct}"></label>
          <label>Introductory commission %<input class="input" name="introCommissionPct" type="number" step="0.5" min="0" max="30" value="${f.introCommissionPct}"></label></div>
          <div class="ops-row"><label>Maximum participants<input class="input" name="maxParticipants" type="number" min="1" value="${f.maxParticipants}"></label>
          <label>Areas (comma-separated)<input class="input" name="areas" value="${esc(f.areas.join(', '))}" placeholder="Pampanga, Bulacan, Metro Manila"></label></div>
          <div class="ops-row"><label>Starts<input class="input" name="startDate" type="date" value="${esc(f.startDate)}"></label>
          <label>Ends<input class="input" name="endDate" type="date" value="${esc(f.endDate)}"></label></div>
          <p class="ops-fees">Registration ₱0 · Activation ₱0 · Monthly ₱0 · Tips 100% to driver</p>
          <button class="btn primary" type="submit">Save programme</button>
        </form></section>

      <section class="ops-card"><h2>Driver network</h2>
        <div class="ops-stats">
          <div><b>${n.total}</b><span>Drivers in register</span></div>
          <div><b>${n.activeLast30}</b><span>Drove for us (30 days)</span></div>
          <div><b>${comp.ok || 0}</b><span>Documents complete</span></div>
          <div><b>${(comp.expiring || 0) + (comp.expired || 0)}</b><span>Expiring / expired</span></div>
          <div><b>${n.withPhone}</b><span>With mobile number</span></div>
          <div><b>${n.selfRegistered}</b><span>Verified self-registered partners</span></div>
        </div>
        ${n.applications ? `<p class="ops-apps">Applications: <b>${n.applications.started}</b> started · <b>${n.applications.submitted}</b> submitted · <b>${n.applications.pending}</b> waiting · <b>${n.applications.verified}</b> verified${n.applications.conversionPct != null ? ` · ${n.applications.conversionPct}% submit after starting` : ''}${n.applications.approvalPct != null ? ` · ${n.applications.approvalPct}% approved` : ''}</p>` : ''}
        ${n.verifiedByProvince && n.verifiedByProvince.length ? `<p class="ops-apps">Verified partners by province: ${n.verifiedByProvince.map((x) => esc(x.province) + ' ' + x.count).join(' · ')}</p>` : ''}
        ${n.byVehicle.length ? `<ul class="ops-bars">${n.byVehicle.map((v) => `<li><span>${esc(v.vehicle)}</span><i style="--w:${Math.max(6, Math.round(v.count / Math.max(...n.byVehicle.map((x) => x.count)) * 100))}%"></i><b>${v.count}</b></li>`).join('')}</ul>` : ''}
        <p class="muted small">${esc(n.note)}</p></section>

      <section class="ops-card ops-wide"><h2>Fulfillment money — last ${fin.days} days</h2>
        <table class="ops-table"><thead><tr><th>Fulfilled by</th><th>Orders</th><th>Customer amount</th><th>Provider cost</th><th>Other costs</th><th>Contribution margin</th></tr></thead><tbody>${finRows}</tbody></table>
        <p class="muted small">External trips never use the driver-commission engine. ${esc(fin.internal.note)}</p></section>

      <section class="ops-card ops-wide"><h2>Change history</h2><ul class="ops-hist">${hist}</ul></section>
    </div>`;
  }

  async function load() {
    try { S = await api('/api/admin/operations'); render(); }
    catch (e) { $('#opsBody').innerHTML = `<p class="neg">${esc(e.message)}</p>`; }
  }

  async function post(path, payload) {
    try { S = await api(path, { method: 'POST', body: JSON.stringify(payload) }); render(); toast('Saved — logged in the change history.'); }
    catch (e) { toast(e.message, true); }
  }

  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#opsSection')) return;
    const m = e.target.closest('[data-mode]');
    if (m) {
      const mode = S.modes.find((x) => x.id === m.dataset.mode);
      const a = await ask({ title: 'Switch to ' + mode.label + '?', body: esc(mode.desc) + ' Orders already in progress keep their current fulfillment.', confirmWord: mode.id, button: 'Switch mode' });
      if (a) post('/api/admin/operations/mode', { mode: mode.id, confirm: a.confirm, reason: a.reason });
      return;
    }
    const r = e.target.closest('[data-revert]');
    if (r) {
      const a = await ask({ title: 'Revert this change?', body: 'The setting goes back to what it was before this change.', button: 'Revert' });
      if (a) post('/api/admin/operations/revert', { id: r.dataset.revert, reason: a.reason });
    }
  });
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('#opsSection [data-module]');
    if (!sel) return;
    const mod = S.modules.find((x) => x.id === sel.dataset.module);
    const a = await ask({ title: `${mod.label}: set to ${sel.options[sel.selectedIndex].text}?` });
    if (a) post('/api/admin/operations/module', { id: mod.id, state: sel.value, reason: a.reason });
    else sel.value = mod.state;
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'opsFounding') return;
    e.preventDefault();
    const f = e.target;
    const founding = { enabled: f.enabled.checked, standardCommissionPct: Number(f.standardCommissionPct.value), introCommissionPct: Number(f.introCommissionPct.value),
      maxParticipants: Number(f.maxParticipants.value), areas: f.areas.value, startDate: f.startDate.value, endDate: f.endDate.value };
    const a = await ask({ title: 'Save the founding driver programme?', body: founding.enabled ? 'The introductory commission will be <b>on</b> for eligible new drivers.' : 'The introductory offer stays <b>off</b>.' });
    if (a) post('/api/admin/operations/founding', { founding, reason: a.reason });
  });

  window.KargadaOps = { load };
})();
