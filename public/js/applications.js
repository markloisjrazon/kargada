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
        <small>${esc(a.id)}${a.inviteLabel ? ' · invited: ' + esc(a.inviteLabel) : ''} · submitted ${when(a.submittedAt)} · ${esc(a.personal.city)}, ${esc(a.personal.province)}</small></div></header>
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

  /* ------------------------------------------------ invitations (owner) */
  const IST = { active: ['Active', 'green'], used: ['Used', 'violet'], expired: ['Expired', ''], revoked: ['Revoked', 'red'] };
  let INV = { invites: [], enabled: true };
  function renderInv() {
    const p = $('#invPanel'); if (!p) return;
    p.hidden = false;
    $('#invForm').hidden = !INV.enabled;
    $('#invSummary').innerHTML = INV.enabled
      ? `Registration is <b>invitation-only</b>${INV.publicRegistration ? ' (public registration is also ON)' : ''}. Links are single-use by default, expire, and are checked by the server on every use. The full link is shown once — copy it right away.`
      : 'Invitation-only registration is <b>off</b> in Operations — existing links don\'t work.';
    $('#invList').innerHTML = INV.invites.length ? `<table class="ops-table"><thead><tr><th>For</th><th>Status</th><th>Used</th><th>Opened</th><th>Expires</th><th>Accepted by</th><th></th></tr></thead><tbody>${INV.invites.map((i) => {
      const [lab, cls] = IST[i.status] || [i.status, ''];
      return `<tr><td><b>${esc(i.label)}</b><small>${esc(i.note || '')}${i.note ? ' · ' : ''}${esc(i.id)} · by ${esc(i.createdBy)} ${when(i.createdAt)}</small></td>
        <td><span class="pill ${cls}">${lab}</span></td><td>${i.uses}/${i.maxUses}</td><td>${i.opens}${i.lastOpenedAt ? `<small>${when(i.lastOpenedAt)}</small>` : ''}</td>
        <td>${when(i.expiresAt)}</td><td>${i.acceptedBy.length ? i.acceptedBy.map((a) => esc(a.name || a.email) + `<small>${when(a.at)}</small>`).join('') : '—'}</td>
        <td>${i.status === 'active' ? `<button class="btn ghost-danger sm" data-inv-revoke="${esc(i.id)}">Revoke</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="muted small">No invitations yet.</p>';
  }
  async function loadInv() {
    try { INV = await api('/api/admin/drive/invites'); renderInv(); } catch (e) { /* not the owner — panel stays hidden */ }
  }
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'invForm') return;
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api('/api/admin/drive/invites', { method: 'POST', body: JSON.stringify({ label: f.label.value, days: Number(f.days.value), maxUses: Number(f.maxUses.value), note: f.note.value }) });
      INV.invites = r.invites; renderInv(); f.reset();
      const box = $('#invNew'); box.hidden = false;
      box.innerHTML = `<div><b>Invitation link for ${esc(r.invite.label)}</b> · <span class="neg">copy it now — it won't be shown again</span></div>
        <div class="inv-link"><input class="input" readonly value="${esc(r.link)}"><button class="btn primary sm" type="button" id="invCopy">Copy link</button></div>
        <small class="muted">Send it privately (Messenger, Viber, SMS). Works until ${when(r.invite.expiresAt)} for ${r.invite.maxUses} ${r.invite.maxUses === 1 ? 'person' : 'people'}.</small>`;
      $('#invCopy').onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Invitation link copied.'); } catch (err) { $('#invNew input').select(); } };
    } catch (err) { toast(err.message, true); }
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-inv-revoke]'); if (!b) return;
    if (!window.confirm('Revoke this invitation? The link stops working immediately, and anyone who accepted it but hasn\'t submitted can no longer submit.')) return;
    try { INV.invites = (await api('/api/admin/drive/invites/' + encodeURIComponent(b.dataset.invRevoke) + '/revoke', { method: 'POST', body: '{}' })).invites; renderInv(); toast('Invitation revoked.'); }
    catch (err) { toast(err.message, true); }
  });

  window.KargadaApps = { load: () => { load(); loadInv(); } };
})();
