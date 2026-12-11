/* ===================================================================
   KARGADA — Notification Center (admin)
   History of every message, templates, and channel settings.
   Admins edit templates and settings; staff can view and retry.
   =================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  const toast = (m, e) => (window.KargadaAdmin ? window.KargadaAdmin.toast(m, e) : alert(m));

  const IC = {
    bell: '<path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/>',
    inbox: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v6H3v-6z"/>',
    send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/>',
    test: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"/>'
  };
  const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    if (res.status === 401) { location.href = '/login?next=/admin'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Request failed (' + res.status + ')'); e.data = data; throw e; }
    return data;
  }

  const ST = { sent: ['Sent', 'green'], pending: ['Pending', 'amber'], scheduled: ['Scheduled', 'violet'], failed: ['Failed', 'red'], dry_run: ['Dry run', 'slate'], cancelled: ['Cancelled', 'muted'] };
  const CH = { inapp: 'In-app', email: 'Email', sms: 'SMS', push: 'Push' };
  const pill = (s) => { const [t, c] = ST[s] || [s, 'muted']; return `<span class="dsp-st st-${c}"><i></i>${esc(t)}</span>`; };
  const CARDS = [['', 'Total', 'inbox', 'blue'], ['sent', 'Sent', 'send', 'green'], ['pending', 'Pending', 'clock', 'amber'], ['scheduled', 'Scheduled', 'cal', 'violet'], ['failed', 'Failed', 'alert', 'red']];

  const S = { cfg: null, tab: 'history', page: 0, status: '', booted: false, tplKey: null, tplDirty: false };
  const PAGE = 20;

  async function boot() {
    if (S.booted) return;
    $('#notifySection [data-ic="bell"]').innerHTML = ic('bell');
    $$('#notifySection [data-ic="search"]').forEach((el) => { el.innerHTML = ic('search'); });
    await loadConfig();
    $('#ntfEvent').innerHTML += S.cfg.events.map((e) => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('');
    let t;
    const reset = () => { S.page = 0; loadHistory(); };
    $('#ntfQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(reset, 300); });
    ['ntfEvent', 'ntfChannel', 'ntfAudience', 'ntfFrom', 'ntfTo'].forEach((id) => $('#' + id).addEventListener('change', reset));
    $('#ntfStatus').addEventListener('change', (e) => { S.status = e.target.value; reset(); });
    $('#ntfClear').addEventListener('click', () => { ['ntfQ', 'ntfEvent', 'ntfChannel', 'ntfStatus', 'ntfAudience', 'ntfFrom', 'ntfTo'].forEach((id) => { $('#' + id).value = ''; }); S.status = ''; reset(); });
    $('#ntfCards').addEventListener('click', (e) => { const c = e.target.closest('[data-st]'); if (!c) return; S.status = S.status === c.dataset.st ? '' : c.dataset.st; $('#ntfStatus').value = S.status; showTab('history'); reset(); });
    $$('.ntf-subtab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.ntab)));
    $('#ntfRows').addEventListener('click', onRow);
    $('#ntfPages').addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { S.page = Number(b.dataset.page); loadHistory(); } });
    $('#ntfEvents').addEventListener('click', (e) => { const b = e.target.closest('[data-tpl]'); if (b) pickTemplate(b.dataset.tpl); });
    S.booted = true;
  }
  async function loadConfig() { S.cfg = await api('/api/admin/notify/config'); renderPills(); }

  async function load(quiet) {
    try { await boot(); } catch (e) { return showError(e.message); }
    if (S.tab === 'history') return loadHistory(quiet);
    if (!quiet) { await loadConfig().catch(() => {}); if (S.tab === 'templates') renderEvents(); if (S.tab === 'settings') renderSettings(); }
    loadStats();
  }
  function showError(msg) { const el = $('#ntfError'); el.hidden = false; el.textContent = 'Couldn\'t load notifications: ' + msg; }
  function showTab(t) {
    if (S.tab === 'templates' && t !== 'templates' && S.tplDirty && !confirm('Discard your unsaved template changes?')) return;
    if (t !== 'templates') S.tplDirty = false;
    S.tab = t;
    $$('.ntf-subtab').forEach((b) => { b.classList.toggle('active', b.dataset.ntab === t); b.setAttribute('aria-selected', String(b.dataset.ntab === t)); });
    $('#ntfHistory').hidden = t !== 'history'; $('#ntfTemplates').hidden = t !== 'templates'; $('#ntfSettings').hidden = t !== 'settings';
    if (t === 'history') loadHistory();
    if (t === 'templates') { renderEvents(); if (!S.tplKey) pickTemplate(firstKey()); }
    if (t === 'settings') renderSettings();
  }

  function renderPills() {
    const c = S.cfg.channels;
    const p = (on, label, title) => `<span class="dsp-mode ${on ? 'on' : ''}" title="${esc(title || '')}"><i></i>${label}</span>`;
    $('#ntfPills').innerHTML = (S.cfg.dryRun ? p(false, 'Dry-run mode', 'Customer messages are logged but not shown or sent') : p(true, 'Live', 'Messages are delivered'))
      + p(true, 'In-app') + p(c.email.on, 'Email ' + (c.email.on ? 'on' : 'off'), c.email.configured ? '' : 'Not set up yet') + p(c.sms.on, 'SMS ' + (c.sms.on ? 'on' : 'off'), c.sms.configured ? '' : 'Not set up yet');
  }
  function renderCards(stats) {
    $('#ntfCards').innerHTML = CARDS.map(([st, label, i, tone]) => `<button type="button" class="dsp-card tone-${tone}${S.status === st && st ? ' on' : ''}${st === 'failed' && stats.failed ? ' alert' : ''}" data-st="${st}">
      <span class="dsp-card-ic">${ic(i)}</span><span class="dsp-card-t">${label}</span><b>${st ? stats[st] : stats.total}</b></button>`).join('');
  }
  async function loadStats() { try { const r = await api('/api/admin/notify/center?limit=1'); renderCards(r.stats); } catch (e) { /* ignore */ } }

  // ------------------------------------------------------------ history --
  async function loadHistory(quiet) {
    const p = new URLSearchParams({ offset: S.page * PAGE, limit: PAGE });
    const add = (k, id) => { const v = $('#' + id).value.trim(); if (v) p.set(k, v); };
    add('q', 'ntfQ'); add('event', 'ntfEvent'); add('channel', 'ntfChannel'); add('audience', 'ntfAudience'); add('from', 'ntfFrom'); add('to', 'ntfTo');
    if (S.status) p.set('status', S.status);
    if (!quiet && !$('#ntfRows').children.length) $('#ntfRows').innerHTML = Array.from({ length: 4 }, () => '<tr class="sk-row"><td colspan="8"><span class="sk-line"></span></td></tr>').join('');
    try {
      const r = await api('/api/admin/notify/center?' + p);
      $('#ntfError').hidden = true;
      renderCards(r.stats);
      $('#ntfEmpty').hidden = r.items.length > 0;
      $('#ntfEmpty').innerHTML = `${ic('inbox')}<p>${r.stats.total ? 'No notifications match these filters.' : 'No notifications yet. New bookings, driver assignments, payments and deliveries will appear here.'}</p>`;
      $('#ntfRows').innerHTML = r.items.map((n) => `<tr data-id="${esc(n.id)}" class="${n.status === 'failed' ? 'is-overdue' : ''}" tabindex="0">
        <td><b>${esc(when(n.sentAt || n.sendAt || n.createdAt))}</b>${n.status === 'scheduled' ? '<small>scheduled</small>' : ''}</td>
        <td>${esc(n.eventLabel)}<small>${n.audience === 'admin' ? 'Admin alert' : 'Customer'}</small></td>
        <td>${n.bookingId ? `<span class="ref">${esc(n.bookingId)}</span>` : '—'}<small>${esc(n.customer || '')}</small></td>
        <td>${esc(n.to)}</td>
        <td>${esc(CH[n.channel] || n.channel)}</td>
        <td class="ntf-msg"><b>${esc(n.subject)}</b><small>${esc(n.body)}</small></td>
        <td>${pill(n.status)}${n.lastError ? `<small class="neg" title="${esc(n.lastError)}">${esc(n.lastError.slice(0, 60))}</small>` : n.attempts > 1 ? `<small>${n.attempts} attempts</small>` : ''}</td>
        <td class="actions"><button class="btn ghost sm" type="button" data-view="${esc(n.id)}">Preview</button>${n.status === 'failed' ? `<button class="btn secondary sm" type="button" data-retry="${esc(n.id)}">Retry</button>` : ''}</td>
      </tr>`).join('');
      const pages = Math.max(1, Math.ceil(r.total / PAGE));
      $('#ntfShowing').textContent = r.total ? `Showing ${S.page * PAGE + 1} to ${Math.min(r.total, (S.page + 1) * PAGE)} of ${r.total}` : '';
      $('#ntfPages').innerHTML = `<button type="button" class="pg" data-page="${S.page - 1}" ${S.page === 0 ? 'disabled' : ''} aria-label="Previous page">‹</button>
        <button type="button" class="pg on" aria-current="true">${S.page + 1}</button>
        <button type="button" class="pg" data-page="${S.page + 1}" ${S.page >= pages - 1 ? 'disabled' : ''} aria-label="Next page">›</button>`;
    } catch (e) { showError(e.message); }
  }

  async function onRow(e) {
    const r = e.target.closest('[data-retry]');
    if (r) {
      r.disabled = true;
      try { const n = await api('/api/admin/notify/item/' + r.dataset.retry + '/retry', { method: 'POST', body: '{}' }); toast('Retrying — ' + (ST[n.status] || [n.status])[0].toLowerCase() + '.'); setTimeout(() => loadHistory(true), 1500); }
      catch (err) { toast(err.message, true); r.disabled = false; }
      return;
    }
    const v = e.target.closest('[data-view]') || e.target.closest('tr[data-id]');
    if (v) openItem(v.dataset.view || v.dataset.id);
  }
  async function openItem(id) {
    try {
      const n = await api('/api/admin/notify/item/' + id);
      $('#ntfSheetEyebrow').textContent = `${n.eventLabel} · ${CH[n.channel]} · ${n.audience === 'admin' ? 'Admin team' : 'Customer'}`;
      $('#ntfSheetTitle').textContent = n.bookingId || 'Notification';
      $('#ntfSheetBody').innerHTML = `
        <div class="ntf-preview ch-${esc(n.channel)}">
          <div class="ntf-preview-to">To: <b>${esc(n.to)}</b> ${pill(n.status)}</div>
          ${n.channel !== 'sms' ? `<div class="ntf-preview-subj">${esc(n.subject)}</div>` : ''}
          <div class="ntf-preview-body">${esc(n.body).replace(/\n/g, '<br>')}</div>
        </div>
        <h4 class="mini-title">Delivery log</h4>
        <ol class="dsp-hist">${(n.log || []).slice().reverse().map((l) => `<li><span>${esc(when(l.at))} · ${esc((ST[l.status] || [l.status])[0])}</span>${esc(l.info || '')}</li>`).join('')}</ol>
        <p class="muted small">Created ${esc(when(n.createdAt))}${n.sendAt ? ' · scheduled for ' + esc(when(n.sendAt)) : ''}${n.readAt ? ' · read ' + esc(when(n.readAt)) : ''}${n.attempts ? ' · ' + n.attempts + ' attempt' + (n.attempts > 1 ? 's' : '') : ''}</p>`;
      $('#ntfSheetFoot').innerHTML = `${n.bookingId ? `<button class="btn ghost" type="button" id="ntfOpenOrder">Open in Dispatch Center</button>` : ''}
        ${n.status === 'failed' ? `<button class="btn primary" type="button" id="ntfRetry">Retry</button>` : ''}<button class="btn secondary" data-close>Close</button>`;
      $('#ntfSheet').classList.add('open');
      const oo = $('#ntfOpenOrder'); if (oo) oo.onclick = () => { $('#ntfSheet').classList.remove('open'); document.querySelector('.admin-tab[data-tab="dispatch"]').click(); window.KargadaDispatch.open(n.bookingId); };
      const rt = $('#ntfRetry'); if (rt) rt.onclick = async () => { try { await api('/api/admin/notify/item/' + n.id + '/retry', { method: 'POST', body: '{}' }); toast('Retrying.'); $('#ntfSheet').classList.remove('open'); setTimeout(() => loadHistory(true), 1500); } catch (err) { toast(err.message, true); } };
      $$('#ntfSheet [data-close]').forEach((b) => { b.onclick = () => $('#ntfSheet').classList.remove('open'); });
    } catch (e) { toast(e.message, true); }
  }

  // ---------------------------------------------------------- templates --
  const firstKey = () => Object.keys(S.cfg.templates)[0];
  function renderEvents() {
    const cust = S.cfg.events.filter((e) => e.customer), adm = S.cfg.events.filter((e) => e.admin && !e.customer);
    const item = (e) => {
      const key = e.customer ? `${e.id}.customer.inapp` : `${e.id}.admin.inapp`;
      const on = Object.entries(S.cfg.templates).filter(([k]) => k.startsWith(e.id + '.')).some(([, t]) => t.active);
      const custom = Object.entries(S.cfg.templates).some(([k, t]) => k.startsWith(e.id + '.') && t.custom);
      return `<button type="button" class="ntf-ev${S.tplKey && S.tplKey.startsWith(e.id + '.') ? ' on' : ''}" data-tpl="${esc(key)}"><span>${esc(e.label)}</span>
        <small>${on ? '' : 'off'}${custom ? ' edited' : ''}</small></button>`;
    };
    $('#ntfEvents').innerHTML = `<p class="ntf-ev-h">Customer messages</p>${cust.map(item).join('')}<p class="ntf-ev-h">Admin alerts</p>${adm.map(item).join('')}`;
  }
  function pickTemplate(key) {
    if (S.tplDirty && key !== S.tplKey && !confirm('Discard your unsaved template changes?')) return;
    S.tplKey = key; S.tplDirty = false;
    renderEvents(); renderEditor();
  }
  function renderEditor() {
    const key = S.tplKey; const t = S.cfg.templates[key]; if (!t) return;
    const [ev, aud, ch] = key.split('.');
    const e = S.cfg.events.find((x) => x.id === ev);
    const owner = S.cfg.owner;
    const tabs = (e.customer ? ['inapp', 'email', 'sms'].map((c) => [`${ev}.customer.${c}`, 'Customer · ' + CH[c]]) : []).concat(e.admin ? [[`${ev}.admin.inapp`, 'Admin alert']] : []);
    const vars = Object.entries(S.cfg.vars).filter(([v]) => aud === 'admin' || !S.cfg.adminOnlyVars.includes(v)).concat(aud === 'customer' ? Object.entries(S.cfg.extras) : []);
    const chNote = ch === 'inapp' ? '' : !S.cfg.channels[ch].on ? `<p class="dsp-warn">${CH[ch]} is switched off — this template is ready for when you turn it on in Channels &amp; settings.</p>` : '';
    $('#ntfEditor').innerHTML = `
      <div class="ntf-ed-head"><h3>${esc(e.label)}</h3>${t.custom ? '<span class="dsp-st st-violet"><i></i>Edited</span>' : '<span class="dsp-st st-slate"><i></i>Default</span>'}</div>
      <div class="dsp-view ntf-chtabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" class="seg${k === key ? ' active' : ''}" data-tpl="${esc(k)}" role="tab" aria-selected="${k === key}">${esc(l)}</button>`).join('')}</div>
      ${chNote}
      <label class="dsp-check ntf-active"><input type="checkbox" id="tplActive" ${t.active ? 'checked' : ''} ${owner ? '' : 'disabled'}> Send this message</label>
      ${ch !== 'sms' ? `<label class="dsp-field"><span>${ch === 'email' ? 'Email subject' : 'Title'}</span><input class="input" id="tplSubject" maxlength="200" value="${esc(t.subject)}" ${owner ? '' : 'disabled'}></label>` : ''}
      <label class="dsp-field"><span>Message</span><textarea class="input" id="tplBody" rows="${ch === 'email' ? 9 : 4}" maxlength="2000" ${owner ? '' : 'disabled'}>${esc(t.body)}</textarea></label>
      <p class="ntf-valid" id="tplValid"></p>
      <div class="ntf-vars"><span>Insert:</span>${vars.map(([v, d]) => `<button type="button" class="ntf-var" data-var="${esc(v)}" title="${esc(d)}" ${owner ? '' : 'disabled'}>{{${esc(v)}}}</button>`).join('')}</div>
      <div class="ntf-prev-row">
        <label class="dsp-field"><span>Preview with order (optional)</span><input class="input" id="tplOrder" placeholder="KG-… — leave empty for a sample order"></label>
        <button class="btn secondary" type="button" id="tplPreview">Preview</button>
      </div>
      <div id="tplOut"></div>
      ${owner ? `<div class="ntf-ed-foot">${t.custom ? '<button class="btn ghost" type="button" id="tplReset">Reset to default</button>' : ''}<span class="grow"></span>
        <button class="btn primary" type="button" id="tplSave">Save template</button></div>` : '<p class="muted small">Only an Admin can edit templates.</p>'}`;
    const ed = $('#ntfEditor');
    ed.oninput = (e2) => { if (e2.target.matches('#tplSubject, #tplBody')) { S.tplDirty = true; validate(); } };
    ed.onchange = (e2) => { if (e2.target.id === 'tplActive') S.tplDirty = true; };
    ed.onclick = (e2) => {
      const tb = e2.target.closest('.ntf-chtabs [data-tpl]'); if (tb) return pickTemplate(tb.dataset.tpl);
      const vb = e2.target.closest('[data-var]');
      if (vb) { const ta = $('#tplBody'); const ins = `{{${vb.dataset.var}}}`; const p = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, p) + ins + ta.value.slice(ta.selectionEnd ?? p); ta.focus(); ta.selectionStart = ta.selectionEnd = p + ins.length; S.tplDirty = true; validate(); return; }
      if (e2.target.id === 'tplPreview') return preview();
      if (e2.target.id === 'tplSave') return saveTpl();
      if (e2.target.id === 'tplReset') return resetTpl();
    };
    validate();
  }
  /** Same rule as the server: only known placeholders (customer messages can't use admin-only ones). */
  function validate() {
    const aud = S.tplKey.split('.')[1];
    const txt = ($('#tplSubject') ? $('#tplSubject').value : '') + ' ' + $('#tplBody').value;
    const bad = new Set();
    for (const m of txt.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)) {
      const v = m[1];
      if (!(v in S.cfg.vars) && !(v in S.cfg.extras)) bad.add(v);
      else if (aud === 'customer' && S.cfg.adminOnlyVars.includes(v)) bad.add(v);
    }
    if (/\{\{(?![^}]*\}\})/.test(txt)) bad.add('unclosed {{');
    const el = $('#tplValid');
    el.className = 'ntf-valid ' + (bad.size ? 'bad' : 'ok');
    el.textContent = bad.size ? 'Not allowed: ' + [...bad].map((b) => `{{${b}}}`).join(', ') + ' — use the buttons below.' : '✓ All placeholders are valid.';
    if ($('#tplSave')) $('#tplSave').disabled = bad.size > 0;
    return !bad.size;
  }
  async function preview() {
    try {
      const r = await api('/api/admin/notify/preview', { method: 'POST', body: JSON.stringify({ key: S.tplKey, subject: $('#tplSubject') ? $('#tplSubject').value : '', body: $('#tplBody').value, bookingId: $('#tplOrder').value.trim() || undefined }) });
      const ch = S.tplKey.split('.')[2];
      if (ch === 'email') {
        const h = await api('/api/admin/notify/email-preview', { method: 'POST', body: JSON.stringify({ event: S.tplKey.split('.')[0], subject: $('#tplSubject').value, body: $('#tplBody').value, bookingId: $('#tplOrder').value.trim() || undefined }) });
        $('#tplOut').innerHTML = `<div class="ntf-preview-to">${r.sample ? 'Demo order' : 'Order ' + esc($('#tplOrder').value.trim())} · how the email looks${r.invalid.length ? ' · <span class="neg">has invalid placeholders</span>' : ''}</div>
          <div class="ntf-preview-subj">${esc(h.subject)}</div><iframe class="ntf-email-frame" title="Email preview" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>`;
        frame($('#tplOut iframe'), h.html);
        return;
      }
      $('#tplOut').innerHTML = `<div class="ntf-preview ch-${ch}">
        <div class="ntf-preview-to">${r.sample ? 'Sample order' : 'Order ' + esc($('#tplOrder').value.trim())}${r.invalid.length ? ' · <span class="neg">has invalid placeholders</span>' : ''}${r.smsLength != null ? ` · ${r.smsLength} characters${r.smsLength > 160 ? ' (' + Math.ceil(r.smsLength / 153) + ' SMS parts)' : ''}` : ''}</div>
        ${ch !== 'sms' ? `<div class="ntf-preview-subj">${esc(r.subject)}</div>` : ''}<div class="ntf-preview-body">${esc(r.body).replace(/\n/g, '<br>')}</div></div>`;
    } catch (e) { toast(e.message, true); }
  }
  /** Show an email's HTML in a sandboxed frame, sized to its content. */
  function frame(el, html) {
    el.srcdoc = html.replace('<head>', '<head><base target="_blank">');
    const fit = () => { try { el.style.height = (el.contentDocument.documentElement.scrollHeight + 4) + 'px'; } catch (e) { el.style.height = '1100px'; } };
    el.onload = () => { fit(); setTimeout(fit, 400); setTimeout(fit, 1500); };
  }
  async function saveTpl() {
    if (!validate()) return;
    try {
      const t = await api('/api/admin/notify/template', { method: 'POST', body: JSON.stringify({ key: S.tplKey, subject: $('#tplSubject') ? $('#tplSubject').value : '', body: $('#tplBody').value, active: $('#tplActive').checked }) });
      S.cfg.templates[S.tplKey] = t; S.tplDirty = false; renderEvents(); renderEditor(); toast('Template saved — new messages use it from now on.');
    } catch (e) { toast(e.message, true); }
  }
  async function resetTpl() {
    if (!confirm('Reset this template to the default wording?')) return;
    try { const t = await api('/api/admin/notify/template', { method: 'POST', body: JSON.stringify({ key: S.tplKey, reset: true }) }); S.cfg.templates[S.tplKey] = t; S.tplDirty = false; renderEvents(); renderEditor(); toast('Back to the default wording.'); }
    catch (e) { toast(e.message, true); }
  }

  // ----------------------------------------------------------- settings --
  function renderSettings() {
    const c = S.cfg, owner = c.owner, r = c.reminders;
    const chCard = (k) => { const x = c.channels[k]; return `<div class="ntf-ch">
      <div class="ntf-ch-head"><b>${esc(x.name)}</b><span class="dsp-mode ${x.on ? 'on' : ''}"><i></i>${x.on ? 'On' : k === 'push' ? 'Coming later' : x.configured ? 'Off' : 'Not set up'}</span></div>
      <p class="muted small">${k === 'push' ? 'App push notifications will be added with the mobile app.' : x.configured ? 'Credentials found in Railway.' : 'Add ' + esc(x.needs) + ' in Railway → Variables. Keys are never shown here.'}</p>
      ${k !== 'push' ? `<label class="dsp-check"><input type="checkbox" data-ch="${k}" ${x.enabled ? 'checked' : ''} ${owner && x.configured ? '' : 'disabled'}> Send customer ${k === 'email' ? 'emails' : 'text messages'}</label>` : ''}
      ${k === 'email' && owner ? `<div class="ntf-test">
        <b>Test email</b>
        <p class="muted small">Sends one email to you only, using a demo order (or a real order number). The customer receives nothing and no order changes.</p>
        <div class="ntf-test-row">
          <select class="input" id="testEvent">${c.events.filter((e) => e.customer).map((e) => `<option value="${esc(e.id)}"${e.id === 'in_transit' ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}</select>
          <input class="input" id="testOrder" placeholder="Order KG-… (optional)">
        </div>
        <label class="dsp-check"><input type="checkbox" id="testExact"> Exactly as the customer sees it — no test banner (needs an order number)</label>
        <div class="ntf-test-row">
          <input class="input" id="testTo" type="email" placeholder="you@example.com" value="${esc(S.testTo || '')}">
          <button class="btn secondary" type="button" id="testPreview">Preview</button>
          <button class="btn primary" type="button" id="testSend" ${x.configured ? '' : 'disabled'}>Send test</button>
        </div>
        <div id="testOut"></div>
      </div>` : ''}
    </div>`; };
    const num = (k, label, unit, min, max) => `<label class="ntf-num">${label} <input type="number" class="input" data-rem="${k}" min="${min}" max="${max}" value="${r[k]}" ${owner ? '' : 'disabled'}> ${unit}</label>`;
    $('#ntfSettings').innerHTML = `
      <div class="ntf-set-grid">
        <div>
          <h3 class="ntf-h">Mode</h3>
          <div class="ntf-ch ${c.dryRun ? 'dry' : ''}">
            <label class="dsp-check"><input type="checkbox" id="setDry" ${c.dryRun ? 'checked' : ''} ${owner ? '' : 'disabled'}> <b>Dry-run mode</b></label>
            <p class="muted small">When on, customer messages are written and logged here but <b>not shown or sent</b> to anyone — use it to check wording on real orders. Admin alerts still appear in your bell.</p>
          </div>
          <h3 class="ntf-h">Channels</h3>
          <div class="ntf-ch"><div class="ntf-ch-head"><b>In-app</b><span class="dsp-mode on"><i></i>On</span></div><p class="muted small">Customer bell in the booking app and your admin bell. Always on.</p></div>
          ${chCard('email')}${chCard('sms')}${chCard('push')}
          <p class="muted small">Customers can turn email or SMS updates off from their bell. Failed sends retry automatically (1, 2, 4, 8 min…) up to 5 times, then show as Failed with a Retry button.</p>
        </div>
        <div>
          <h3 class="ntf-h">Reminders</h3>
          <div class="ntf-ch ntf-rem">
            ${num('pickupReminderHours', 'Remind customers before pick-up:', 'hours', 1, 48)}
            ${num('adminUpcomingHours', 'Alert admin about pick-ups within', 'hours', 1, 48)}
            ${num('unassignedHours', 'Alert admin when no driver within', 'hours of pick-up', 1, 72)}
            ${num('paymentWaitMinutes', 'Alert admin when a payment waits', 'minutes to be verified', 5, 1440)}
            ${num('cancelUnresolvedHours', 'Alert admin when a provider cancellation is unconfirmed after', 'hours', 1, 72)}
            <p class="muted small">Overdue pick-ups and delays use the Dispatch Center warning settings. All times are Philippine time.</p>
          </div>
          ${owner ? '<button class="btn primary" type="button" id="setSave">Save settings</button>' : '<p class="muted small">Only an Admin can change these settings.</p>'}
          ${owner && c.audit.length ? `<h3 class="ntf-h">Change log</h3><ol class="dsp-hist">${c.audit.map((a) => `<li><span>${esc(when(a.at))} · ${esc(a.by)}</span>${esc(a.action)}${a.detail ? ' — ' + esc(a.detail) : ''}</li>`).join('')}</ol>` : ''}
          <p class="muted small">Notifications started ${esc(when(c.startedAt))}. Earlier events are never sent again.</p>
        </div>
      </div>`;
    const tp = $('#testPreview');
    if (tp) {
      const args = () => ({ event: $('#testEvent').value, bookingId: $('#testOrder').value.trim() || undefined, exact: $('#testExact').checked });
      tp.onclick = async () => {
        try {
          const h = await api('/api/admin/notify/email-preview', { method: 'POST', body: JSON.stringify(args()) });
          $('#testOut').innerHTML = `<div class="ntf-preview-subj">${esc(h.subject)}</div><iframe class="ntf-email-frame" title="Email preview" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>`;
          frame($('#testOut iframe'), h.html);
        } catch (e) { toast(e.message, true); }
      };
      $('#testSend').onclick = async (ev) => {
        const to = $('#testTo').value.trim(); S.testTo = to;
        if (!to) return toast('Enter the email address to send the test to.', true);
        const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'Sending…';
        try { await api('/api/admin/notify/test-email', { method: 'POST', body: JSON.stringify({ ...args(), to }) }); toast('Test email sent to ' + to + ' — check your inbox (and Spam, the first time).'); }
        catch (e) { toast(e.message, true); }
        finally { btn.disabled = false; btn.textContent = 'Send test'; }
      };
    }
    const sv = $('#setSave');
    if (sv) sv.onclick = async () => {
      const body = { dryRun: $('#setDry').checked, reminders: {} };
      $$('[data-ch]').forEach((x) => { if (!x.disabled) body[x.dataset.ch] = { enabled: x.checked }; });
      $$('[data-rem]').forEach((x) => { body.reminders[x.dataset.rem] = x.value; });
      if (body.dryRun !== S.cfg.dryRun && !confirm(body.dryRun ? 'Turn on dry-run? Customers will stop receiving notifications until you turn it off.' : 'Turn off dry-run? Customers will start receiving notifications.')) return;
      try { S.cfg = await api('/api/admin/notify/settings', { method: 'POST', body: JSON.stringify(body) }); renderPills(); renderSettings(); toast('Settings saved.'); }
      catch (e) { toast(e.message, true); }
    };
  }

  window.KargadaNotify = { load };
})();
