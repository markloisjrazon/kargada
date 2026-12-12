/* KARGADA — driver partner application (kargadaph.com/drive/apply) */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = $('#dvMain');
  let CFG = null, APP = null, ME = null, busy = false;

  function toast(msg, err) {
    const t = document.createElement('div'); t.className = 'dv-toast' + (err ? ' err' : ''); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 3200);
  }
  async function api(path, opts) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong (' + res.status + ')'); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  /* ---------------------------------------------------------- screens */
  function signedOut() {
    if (CFG && !CFG.publicRegistration) {
      main.innerHTML = `<section class="dv-hero"><h1>Driver partner applications</h1><p>By invitation only for now.</p></section>
        <section class="dv-card"><h2>Already invited?</h2><p>Open the invitation link KARGADA sent you, or log in if you've already accepted it.</p>
        <div class="dv-choice"><a class="dv-btn secondary" href="/login?next=/drive/apply">Log in</a></div></section>`;
      return;
    }
    main.innerHTML = `<section class="dv-hero"><h1>Apply as a KARGADA driver partner</h1><p>Free to join — no registration, activation or membership fees.</p></section>
      <section class="dv-card"><h2>Start with a KARGADA account</h2><p>Use your mobile number or Google. If you already book with KARGADA, log in with the same account.</p>
        <div class="dv-choice"><a class="dv-btn primary" href="/signup?next=/drive/apply">Create a free account</a><a class="dv-btn secondary" href="/login?next=/drive/apply">Log in</a></div></section>`;
  }
  function closed() {
    main.innerHTML = `<section class="dv-hero"><h1>Applications are by invitation</h1><p>KARGADA is preparing its driver partner programme with a small group of invited drivers.</p></section>
      <section class="dv-card"><p>Questions? Email <a href="mailto:support@kargadaph.com">support@kargadaph.com</a>.</p></section>`;
  }

  const STEP = { draft: 0, needs_changes: 0, submitted: 1, verified: 2, rejected: 1 };
  function statusView(a) {
    const kind = a.status === 'verified' ? 'ok' : a.status === 'rejected' ? 'bad' : a.status === 'needs_changes' ? 'warn' : '';
    const icon = { verified: '✓', rejected: '✕', needs_changes: '!', submitted: '⏳' }[a.status] || '•';
    const s = STEP[a.status];
    let body = '';
    if (a.status === 'submitted') body = '<p>Thank you! Our team is checking your details and documents. This usually takes a few working days. You can close this page — your status is saved here.</p>';
    if (a.status === 'verified') body = `<p><b>${esc(a.availability ? a.availability.message : '')}</b></p>
      ${a.founding ? `<div class="dv-note">Founding driver programme: introductory commission ${a.founding.introCommissionPct}% (standard ${a.founding.standardCommissionPct}%)${a.founding.areas.length ? ' in ' + esc(a.founding.areas.join(', ')) : ''}. Final terms are confirmed in your driver agreement.</div>` : ''}
      <div class="dv-note">Keep your license and documents up to date. Registration and membership stay free.</div>`;
    if (a.status === 'rejected') body = `<p>We're unable to approve your application at this time.</p>${a.review && a.review.note ? `<div class="dv-note">${esc(a.review.note)}</div>` : ''}<p class="dv-muted">Questions? Email <a href="mailto:support@kargadaph.com">support@kargadaph.com</a>.</p>`;
    return `<section class="dv-card"><div class="dv-status ${kind}"><span class="ic">${icon}</span><div><h2>${esc(a.statusLabel)}</h2>
      <div class="dv-steps"><i class="${s > 0 ? 'on' : 'cur'}"></i><i class="${s > 1 ? 'on' : s === 1 ? 'cur' : ''}"></i><i class="${s > 1 ? 'on' : ''}"></i></div>
      <small class="dv-muted">Apply · Review · Verified</small>${body}</div></div></section>`;
  }

  function sel(name, value, opts, ph) {
    return `<select class="dv-in" name="${name}"><option value="">${ph || 'Choose…'}</option>${Object.entries(opts).map(([k, t]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  }

  function form(a) {
    const p = a.personal, l = a.license, v = a.vehicle, w = a.work;
    const vehOpts = Object.fromEntries(CFG.vehicles.map((x) => [x.id, x.name]));
    const docs = Object.entries(CFG.docs).map(([k, d]) => {
      const has = a.docs[k];
      const need = d.required === true ? 'Required' : 'Required if you bring a vehicle';
      return `<div class="dv-doc${has ? ' done' : ''}" data-doc-box="${k}" ${d.required === 'own' && v.mode !== 'own' ? 'hidden' : ''}>
        <b>${esc(d.label)}</b><small>${has ? '✓ Uploaded ' + esc(has.name || '') : need + ' · photo or PDF, up to 3.5 MB'}</small>
        <div class="row"><label class="dv-btn secondary sm">${has ? 'Replace' : 'Upload'}<input type="file" accept="image/*,application/pdf" data-doc="${k}" hidden></label>
        ${has ? `<a class="dv-btn secondary sm" href="/api/drive/me/docs/${k}" target="_blank" rel="noopener">View</a>` : ''}</div></div>`;
    }).join('');
    const changes = a.status === 'needs_changes' && a.review ? `<section class="dv-card"><div class="dv-status warn"><span class="ic">!</span><div><h2>Please update your application</h2><div class="dv-note">${esc(a.review.note)}</div></div></div></section>` : '';
    return `<section class="dv-hero"><h1>Driver partner application</h1><p>Free to join · about 10 minutes · your progress is saved</p></section>
    ${changes}
    <form id="dvForm" autocomplete="on">
      <section class="dv-card"><h2>About you</h2><p>Use your name exactly as it appears on your driver's license.</p><div class="dv-grid">
        <label class="dv-f full">Full name<input class="dv-in" name="personal.fullName" value="${esc(p.fullName)}" autocomplete="name" required></label>
        <label class="dv-f">Mobile number<input class="dv-in" name="personal.mobile" value="${esc(p.mobile)}" inputmode="tel" placeholder="9XX XXX XXXX" autocomplete="tel"></label>
        <label class="dv-f">Email <small>(from your account)</small><input class="dv-in" value="${esc(ME.email || '')}" disabled></label>
        <label class="dv-f">City / municipality<input class="dv-in" name="personal.city" value="${esc(p.city)}" placeholder="e.g. San Fernando"></label>
        <label class="dv-f">Province<input class="dv-in" name="personal.province" value="${esc(p.province)}" placeholder="e.g. Pampanga"></label>
        <label class="dv-f full">Address <small>(optional)</small><input class="dv-in" name="personal.address" value="${esc(p.address)}" autocomplete="street-address"></label>
      </div></section>

      <section class="dv-card"><h2>Driver's license</h2><p>Most cargo vehicles need a Professional license with the right restriction codes.</p><div class="dv-grid">
        <label class="dv-f">License number<input class="dv-in" name="license.number" value="${esc(l.number)}" placeholder="A01-23-456789"></label>
        <label class="dv-f">License type${sel('license.type', l.type, CFG.licenseTypes)}</label>
        <label class="dv-f">Expiry date<input class="dv-in" type="date" name="license.expiry" value="${esc(l.expiry)}"></label>
        <label class="dv-f">Restriction codes <small>(e.g. B, B1, C, CE)</small><input class="dv-in" name="license.restrictions" value="${esc(l.restrictions)}"></label>
      </div></section>

      <section class="dv-card"><h2>Your vehicle</h2><p>You can apply with your own vehicle, or as a driver without one.</p>
        <div class="dv-choice"><label><input type="radio" name="vehicle.mode" value="own" ${v.mode === 'own' ? 'checked' : ''}><span>I have a vehicle</span></label>
          <label><input type="radio" name="vehicle.mode" value="none" ${v.mode === 'none' ? 'checked' : ''}><span>Driver only — no vehicle</span></label></div>
        <div class="dv-grid" id="dvVeh" style="margin-top:14px" ${v.mode === 'own' ? '' : 'hidden'}>
          <label class="dv-f">Vehicle type${sel('vehicle.type', v.type, vehOpts)}</label>
          <label class="dv-f">Plate number<input class="dv-in" name="vehicle.plate" value="${esc(v.plate)}" placeholder="NKR 8980"></label>
          <label class="dv-f">Make and model<input class="dv-in" name="vehicle.makeModel" value="${esc(v.makeModel)}" placeholder="Isuzu N-Series"></label>
          <label class="dv-f">Year <small>(optional)</small><input class="dv-in" name="vehicle.year" value="${esc(v.year)}" inputmode="numeric" maxlength="4"></label>
          <label class="dv-f">Colour <small>(optional)</small><input class="dv-in" name="vehicle.color" value="${esc(v.color)}"></label>
          <label class="dv-f">Registration (OR/CR) expiry <small>(optional)</small><input class="dv-in" type="date" name="vehicle.registrationExpiry" value="${esc(v.registrationExpiry)}"></label>
          <label class="dv-f full">Ownership${sel('vehicle.ownership', v.ownership, { owned: 'I own it', financed: "It's financed / on loan", authorized: "I'm authorized by the owner" })}</label>
        </div></section>

      <section class="dv-card"><h2>Work</h2><div class="dv-grid">
        <label class="dv-f">Years driving for work<input class="dv-in" name="work.yearsDriving" value="${esc(w.yearsDriving)}" inputmode="numeric" maxlength="2"></label>
        <label class="dv-f">Availability${sel('work.availability', w.availability, CFG.availability)}</label>
        <label class="dv-f full">Areas you can drive <small>(cities or provinces)</small><input class="dv-in" name="work.areas" value="${esc(w.areas)}" placeholder="Pampanga, Bulacan, Metro Manila"></label>
        <label class="dv-f full">Experience <small>(optional — trucks you've driven, companies or apps)</small><textarea class="dv-in" name="work.experience" maxlength="400">${esc(w.experience)}</textarea></label>
      </div></section>

      <section class="dv-card"><h2>Documents</h2><p>Take clear photos in good light — all four corners visible. Documents are stored privately and only seen by the KARGADA team for verification.</p>
        <div class="dv-docs">${docs}</div></section>

      <section class="dv-card"><h2>Confirm and submit</h2>
        <label class="dv-check"><input type="checkbox" id="dvTruth"><span>The information and documents I provide are true and belong to me.</span></label>
        <label class="dv-check"><input type="checkbox" id="dvPrivacy"><span>I agree that KARGADA processes my personal data and documents to verify me as a driver partner, as explained in the <a href="/privacy" target="_blank">Privacy Notice</a> (Data Privacy Act of 2012, RA 10173).</span></label>
        <p class="dv-muted" style="font-size:13px">Joining is free. KARGADA does not guarantee a number of bookings or earnings.</p>
        <div id="dvMissing"></div>
      </section>
      <div class="dv-bar"><span class="dv-left" id="dvSaved"></span><button class="dv-btn secondary" type="button" id="dvSave">Save draft</button><button class="dv-btn primary" type="submit" id="dvSubmit">Submit application</button></div>
    </form>`;
  }

  function collect() {
    const f = $('#dvForm'); const out = { personal: {}, license: {}, vehicle: {}, work: {} };
    f.querySelectorAll('[name]').forEach((el) => {
      if (el.type === 'radio' && !el.checked) return;
      const [g, k] = el.name.split('.'); if (out[g]) out[g][k] = el.value;
    });
    if (!out.vehicle.mode) delete out.vehicle.mode;
    return out;
  }

  async function save(quiet) {
    const r = await api('/api/drive/me', { method: 'POST', body: JSON.stringify(collect()) });
    APP = r.application;
    const s = $('#dvSaved'); if (s) s.textContent = 'Saved ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
    if (!quiet) toast('Draft saved.');
    return APP;
  }

  /* Shrink big photos in the browser before upload (keeps them readable). */
  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result); fr.onerror = () => reject(new Error('Could not read the file.'));
      fr.readAsDataURL(file);
    });
  }
  async function prepare(file) {
    if (file.type === 'application/pdf') { if (file.size > 3.5 * 1024 * 1024) throw new Error('The PDF is too big — keep it under 3.5 MB.'); return readFile(file); }
    if (!/^image\//.test(file.type)) throw new Error('Upload a photo or a PDF.');
    const url = await readFile(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That photo could not be opened. Try a JPG or PNG.')); i.src = url; });
    const max = 1800, sc = Math.min(1, max / Math.max(img.width, img.height));
    if (sc === 1 && file.size < 1.5 * 1024 * 1024 && /jpe?g|png|webp/.test(file.type)) return url;
    const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  function render() {
    if (!APP || ['draft', 'needs_changes'].includes(APP.status)) {
      main.innerHTML = form(APP || { status: 'draft', personal: { fullName: ME.name || '', mobile: (String(ME.phone || '').replace(/\D/g, '').match(/9\d{9}$/) || [''])[0], city: '', province: '', address: '' }, license: {}, vehicle: {}, work: {}, docs: {} });
      wire();
    } else {
      main.innerHTML = `<section class="dv-hero"><h1>Your driver application</h1><p>Reference ${esc(APP.id)}${APP.submittedAt ? ' · submitted ' + new Date(APP.submittedAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</p></section>${statusView(APP)}`;
    }
  }

  function wire() {
    const f = $('#dvForm');
    f.querySelectorAll('[name="vehicle.mode"]').forEach((r) => r.addEventListener('change', () => {
      const own = f.querySelector('[name="vehicle.mode"]:checked').value === 'own';
      $('#dvVeh').hidden = !own;
      f.querySelectorAll('[data-doc-box]').forEach((b) => { if (CFG.docs[b.dataset.docBox].required === 'own') b.hidden = !own; });
    }));
    $('#dvSave').addEventListener('click', () => save().catch((e) => toast(e.message, true)));
    f.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-doc]'); if (!inp || !inp.files[0]) return;
      const kind = inp.dataset.doc, box = inp.closest('.dv-doc');
      box.querySelector('small').textContent = 'Uploading…';
      try {
        await save(true);                                 // creates the application on first upload
        const dataUrl = await prepare(inp.files[0]);
        const r = await api('/api/drive/me/doc', { method: 'POST', body: JSON.stringify({ kind, dataUrl, name: inp.files[0].name }) });
        APP = r.application; render(); toast('Uploaded.');
      } catch (err) { box.querySelector('small').textContent = err.message; toast(err.message, true); }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (busy) return; busy = true;
      const btn = $('#dvSubmit'); btn.disabled = true; btn.textContent = 'Submitting…';
      try {
        await save(true);
        const r = await api('/api/drive/me/submit', { method: 'POST', body: JSON.stringify({ consent: { truthful: $('#dvTruth').checked, privacy: $('#dvPrivacy').checked } }) });
        APP = r.application; render(); window.scrollTo(0, 0);
      } catch (err) {
        const m = $('#dvMissing');
        if (err.data && err.data.missing) m.innerHTML = `<div class="dv-missing"><b>Almost there — please complete:</b><br>${err.data.missing.map(esc).join(' · ')}</div>`;
        else toast(err.message, true);
      } finally { busy = false; btn.disabled = false; btn.textContent = 'Submit application'; }
    });
  }

  async function boot() {
    try {
      CFG = await api('/api/drive/config');
      if (!CFG.loggedIn) return signedOut();
      ME = (await api('/api/auth/me')).user;
      $('#dvTopR').innerHTML = `<span>${esc(ME.name || '')}</span><button type="button" id="dvOut">Log out</button>`;
      $('#dvOut').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); location.href = '/drive/apply'; };
      const r = await api('/api/drive/me');
      APP = r.application;
      if (!r.open && (!APP || ['draft', 'needs_changes'].includes(APP.status))) return closed();
      render();
    } catch (e) { if (e.status === 401) return signedOut(); main.innerHTML = `<section class="dv-card"><p>${esc(e.message)}</p></section>`; }
  }
  boot();
})();
