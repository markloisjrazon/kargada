/* KARGADA admin — driver partner applications (Drivers tab). */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const toast = (m, e) => window.KargadaAdmin && window.KargadaAdmin.toast(m, e);
  let S = { list: [], filter: 'open', docs: {}, statuses: {}, drafts: 0, open: false };

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }
  const AVAIL = { full_time: 'Full-time', part_time: 'Part-time', weekends: 'Weekends only' };
  const LIC = { professional: 'Professional', 'non-professional': 'Non-professional' };
  const OWN = { owned: 'owned', financed: 'financed', authorized: 'authorized by owner' };
  const ST_CLASS = { submitted: 'amber', needs_changes: 'violet', verified: 'green', rejected: 'red' };

  function card(a) {
    const docs = Object.entries(S.docs).filter(([k, d]) => d.required === true || a.vehicle.mode === 'own' || a.docs[k])
      .map(([k, d]) => a.docs[k] ? `<a class="app-doc" href="/api/admin/drive/applications/${esc(a.id)}/docs/${k}" target="_blank" rel="noopener">📄 ${esc(d.label)}</a>` : `<span class="app-doc missing">✕ ${esc(d.label)}</span>`).join('');
    const lic = a.license;
    const expired = lic.expiry && lic.expiry < new Date().toISOString().slice(0, 10);
    const veh = a.vehicle.mode === 'own' ? `${esc(a.vehicleName || a.vehicle.type)} · ${esc(a.vehicle.makeModel)} ${esc(a.vehicle.year)} · <b>${esc(a.vehicle.plate)}</b> · ${esc(OWN[a.vehicle.ownership] || a.vehicle.ownership)}${a.vehicle.registrationExpiry ? ' · OR/CR until ' + esc(a.vehicle.registrationExpiry) : ''}` : 'Driver only (no vehicle)';
    const can = ['submitted', 'needs_changes', 'verified'].includes(a.status);
    return `<article class="app-card">
      <header><div><b>${esc(a.personal.fullName)}</b> <span class="pill ${ST_CLASS[a.status] || ''}">${esc(S.statuses[a.status] || a.status)}</span>
        <small>${esc(a.id)} · submitted ${when(a.submittedAt)} · ${esc(a.personal.city)}, ${esc(a.personal.province)}</small></div></header>
      <dl class="app-kv">
        <div><dt>Mobile</dt><dd>${a.personal.mobile ? '+63 ' + esc(a.personal.mobile) : '—'}</dd></div>
        <div><dt>Email</dt><dd>${esc(a.email || (a.account && a.account.email) || '—')}</dd></div>
        <div><dt>License</dt><dd>${esc(lic.number)} · ${esc(LIC[lic.type] || lic.type)} · <span class="${expired ? 'neg' : ''}">until ${esc(lic.expiry)}</span>${lic.restrictions ? ' · ' + esc(lic.restrictions) : ''}</dd></div>
        <div><dt>Vehicle</dt><dd>${veh}</dd></div>
        <div><dt>Work</dt><dd>${esc(a.work.yearsDriving || '?')} yrs · ${esc(AVAIL[a.work.availability] || a.work.availability)} · ${esc(a.work.areas || '—')}</dd></div>
        ${a.work.experience ? `<div><dt>Experience</dt><dd>${esc(a.work.experience)}</dd></div>` : ''}
      </dl>
      <div class="app-docs">${docs}</div>
      ${a.review ? `<p class="app-review">Last review: <b>${esc(S.statuses[a.review.decision])}</b> · ${when(a.review.at)}${a.review.note ? ' — “' + esc(a.review.note) + '”' : ''}</p>` : ''}
      ${can ? `<div class="app-act">
        ${a.status !== 'verified' ? `<button class="btn primary sm" data-review="verified" data-id="${esc(a.id)}">Verify</button>` : ''}
        <button class="btn secondary sm" data-review="needs_changes" data-id="${esc(a.id)}">Ask for changes</button>
        <button class="btn ghost-danger sm" data-review="rejected" data-id="${esc(a.id)}">Not approve</button></div>` : ''}
    </article>`;
  }

  function render() {
    const open = S.list.filter((a) => a.status === 'submitted');
    $('#appPanel').hidden = !S.list.length && !S.open && !S.drafts;
    $('#appSummary').innerHTML = `${open.length} waiting for review · ${S.list.filter((a) => a.status === 'verified').length} verified · ${S.drafts} started but not submitted · Registration is <b>${S.open ? 'open' : 'closed'}</b> (Operations tab)`;
    const shown = S.list.filter((a) => S.filter === 'all' || (S.filter === 'open' ? ['submitted', 'needs_changes'].includes(a.status) : a.status === S.filter));
    $('#appList').innerHTML = shown.length ? shown.map(card).join('') : '<p class="muted small">Nothing here.</p>';
    $$('#appFilters .seg').forEach((b) => b.classList.toggle('active', b.dataset.af === S.filter));
  }
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  async function load() {
    try { const r = await api('/api/admin/drive/applications'); S = { ...S, list: r.applications, docs: r.docs, statuses: r.statuses, drafts: r.drafts, open: r.open }; render(); }
    catch (e) { /* staff without access or offline — keep the panel hidden */ }
  }

  function ask(decision, a) {
    const title = { verified: 'Verify ' + a.personal.fullName + '?', needs_changes: 'Ask for changes', rejected: 'Not approve this application?' }[decision];
    const ph = { verified: 'Optional note for the driver', needs_changes: 'What should they fix? e.g. The license photo is blurry — please upload a clearer one.', rejected: 'Reason the driver will see' }[decision];
    return new Promise((resolve) => {
      const d = document.createElement('dialog'); d.className = 'ops-dlg';
      d.innerHTML = `<form method="dialog" class="ops-dlg-in"><h3>${esc(title)}</h3>
        ${decision === 'verified' ? '<p class="muted">Check that the documents are clear and match the name and plate. The driver will see the “verified” message — no bookings are promised.</p>' : ''}
        <label class="ops-lbl">Note${decision === 'verified' ? ' (optional)' : ''}<textarea class="input" name="note" rows="3" maxlength="500" ${decision === 'verified' ? '' : 'required'} placeholder="${esc(ph)}"></textarea></label>
        <div class="ops-dlg-foot"><button class="btn secondary" value="cancel" formnovalidate>Cancel</button><button class="btn ${decision === 'rejected' ? 'danger' : 'primary'}" value="ok">Save</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => { const v = d.returnValue === 'ok' ? d.querySelector('[name=note]').value.trim() : null; d.remove(); resolve(v); });
      d.showModal();
    });
  }

  document.addEventListener('click', async (e) => {
    const f = e.target.closest('#appFilters [data-af]');
    if (f) { S.filter = f.dataset.af; render(); return; }
    const b = e.target.closest('#appList [data-review]');
    if (!b) return;
    const a = S.list.find((x) => x.id === b.dataset.id);
    const note = await ask(b.dataset.review, a);
    if (note == null) return;
    try {
      const r = await api('/api/admin/drive/applications/' + encodeURIComponent(a.id) + '/review', { method: 'POST', body: JSON.stringify({ decision: b.dataset.review, note }) });
      S.list = S.list.map((x) => (x.id === a.id ? r.application : x)); render(); toast('Saved — the driver sees the new status.');
    } catch (err) { toast(err.message, true); }
  });

  window.KargadaApps = { load };
})();
