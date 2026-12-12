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

  /* ------------------------------------------------ private invitations (owner) */
  const IST = { pending: ['Pending', 'amber'], redeemed: ['Redeemed', 'green'], expired: ['Expired', ''], revoked: ['Revoked', 'red'] };
  const ACT = { created: 'Created', resent: 'New link sent (old one invalidated)', revoked: 'Revoked', redeemed: 'Redeemed', expired: 'Expired', code_sent: 'Code sent', code_wrong: 'Wrong code entered' };
  let INV = { invites: [], audit: [], enabled: true };
  function renderInv() {
    const p = $('#invPanel'); if (!p) return;
    p.hidden = false;
    $('#invForm').hidden = !INV.enabled;
    const mob = $('#invForm [name=contactType] option[value=mobile]'); if (mob) { mob.disabled = !INV.smsReady; mob.textContent = INV.smsReady ? 'Mobile' : 'Mobile (needs SMS set up)'; }
    $('#invSummary').innerHTML = INV.enabled
      ? `Only invited people can apply. Each link is <b>single-use</b>, expires (48 hours by default), and only works for the person it's bound to — they must log in with that email/mobile and enter a code we send to it. The link is shown once: copy it right away.`
      : 'Private invitations are <b>off</b> in Operations — every link and invited application is paused.';
    $('#invList').innerHTML = INV.invites.length ? `<table class="ops-table"><thead><tr><th>Applicant</th><th>Invitation</th><th>Application</th><th>Activity</th><th>Expires</th><th></th></tr></thead><tbody>${INV.invites.map((i) => {
      const [lab, cls] = IST[i.status] || [i.status, ''];
      const app = i.applicationStatus ? `<span class="pill ${ST_CLASS[i.applicationStatus] || ''}">${esc(S.statuses[i.applicationStatus] ? S.statuses[i.applicationStatus].split(' —')[0] : i.applicationStatus)}</span>` : '<small class="muted">—</small>';
      const contact = i.contact ? (i.contact.type === 'email' ? esc(i.contact.value) : '+63 ' + esc(i.contact.value)) : '';
      return `<tr><td><b>${esc(i.name)}</b><small>${contact}${i.note ? ' · ' + esc(i.note) : ''}</small><small>${esc(i.id)} · by ${esc(i.createdBy)} ${when(i.createdAt)}</small></td>
        <td><span class="pill ${cls}">${lab}</span>${i.redeemedAt ? `<small>${when(i.redeemedAt)}</small>` : ''}</td><td>${app}</td>
        <td><small>Opened ${i.opens}× · codes ${i.codesSent}</small>${i.lastOpenedAt ? `<small>last ${when(i.lastOpenedAt)}</small>` : ''}</td>
        <td>${i.status === 'pending' || i.status === 'expired' ? when(i.expiresAt) : '—'}</td>
        <td class="inv-acts">${i.status === 'pending' || i.status === 'expired' ? `<button class="btn secondary sm" data-inv-resend="${esc(i.id)}" title="Make a new link; the old one stops working">Resend</button>` : ''}
          ${i.status !== 'revoked' ? `<button class="btn ghost-danger sm" data-inv-revoke="${esc(i.id)}">Revoke</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="muted small">No invitations yet.</p>';
    $('#invAudit').innerHTML = INV.audit.length ? `<ul class="ops-hist">${INV.audit.map((a) => `<li><div>${esc(ACT[a.action] || a.action)} · <b>${esc(a.inviteId)}</b>${a.detail ? ' — ' + esc(a.detail) : ''}<small>${when(a.at)} · ${esc(a.by)}</small></div></li>`).join('')}</ul>` : '<p class="muted small">Nothing yet.</p>';
  }
  function showLink(r, title) {
    const box = $('#invNew'); box.hidden = false;
    box.innerHTML = `<div><b>${esc(title)} for ${esc(r.invite.name)}</b> · <span class="neg">copy it now — it won't be shown again</span></div>
      <div class="inv-link"><input class="input" readonly value="${esc(r.link)}"><button class="btn primary sm" type="button" id="invCopy">Copy link</button></div>
      <small class="muted">Send it privately to ${esc(r.invite.contact.type === 'email' ? r.invite.contact.value : '+63 ' + r.invite.contact.value)} (Messenger, Viber, SMS or email). It works once, only for them, until ${when(r.invite.expiresAt)}.</small>`;
    $('#invCopy').onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Invitation link copied.'); } catch (err) { $('#invNew input').select(); } };
  }
  async function loadInv() {
    try { INV = await api('/api/admin/drive/invites'); renderInv(); } catch (e) { /* not the owner — panel stays hidden */ }
  }
  document.addEventListener('change', (e) => {
    const t = e.target.closest('#invForm [name=contactType]'); if (!t) return;
    $('#invForm [name=contact]').placeholder = t.value === 'email' ? 'juan@gmail.com' : '9XX XXX XXXX';
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'invForm') return;
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api('/api/admin/drive/invites', { method: 'POST', body: JSON.stringify({ name: f.name.value, contactType: f.contactType.value, contact: f.contact.value, hours: Number(f.hours.value), note: f.note.value }) });
      INV = { ...INV, ...r }; renderInv(); f.reset(); showLink(r, 'Invitation link');
    } catch (err) { toast(err.message, true); }
  });
  document.addEventListener('click', async (e) => {
    const rs = e.target.closest('[data-inv-resend]');
    if (rs) {
      if (!window.confirm('Make a new link for this invitation? The previous link stops working immediately.')) return;
      try { const r = await api('/api/admin/drive/invites/' + encodeURIComponent(rs.dataset.invResend) + '/resend', { method: 'POST', body: '{}' }); INV = { ...INV, ...r }; renderInv(); showLink(r, 'New invitation link'); }
      catch (err) { toast(err.message, true); }
      return;
    }
    const b = e.target.closest('[data-inv-revoke]'); if (!b) return;
    if (!window.confirm('Revoke this invitation? The link stops working immediately. If it was already redeemed, the applicant loses access to their application.')) return;
    try { INV = { ...INV, ...(await api('/api/admin/drive/invites/' + encodeURIComponent(b.dataset.invRevoke) + '/revoke', { method: 'POST', body: '{}' })) }; renderInv(); toast('Invitation revoked.'); }
    catch (err) { toast(err.message, true); }
  });

  window.KargadaApps = { load: () => { load(); loadInv(); } };
})();
