/* KARGADA — driver invitation link (/driver/invite/<token>). The server checks the token every time. */
(function () {
  'use strict';
  const main = document.getElementById('ivMain');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = location.pathname.split('/').pop();
  const here = location.pathname;
  const card = (title, body) => `<section class="dv-hero"><h1>${title}</h1><p>KARGADA driver partner programme · by invitation</p></section><section class="dv-card">${body}</section>`;

  async function boot() {
    let r;
    try { r = await (await fetch('/api/driver-invite/' + encodeURIComponent(token), { credentials: 'same-origin', cache: 'no-store' })).json(); }
    catch (e) { main.innerHTML = card('Something went wrong', '<p>Please try again in a moment.</p>'); return; }
    if (!r.valid) { main.innerHTML = card('Invitation not available', `<p>${esc(r.reason || r.error || 'This link cannot be used.')}</p><p class="dv-muted">Questions? Email <a href="mailto:support@kargadaph.com">support@kargadaph.com</a>.</p>`); return; }
    const until = new Date(r.expiresAt).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' });
    const intro = `<p>You've been invited to apply as a KARGADA driver partner. Joining is free — no registration, activation or membership fees.</p>
      <div class="dv-note">KARGADA is preparing its driver network. Verified drivers stay on standby until bookings open in their area — we don't promise bookings or earnings.</div>
      <p class="dv-muted" style="font-size:13px">This invitation works until ${esc(until)}. Please don't share it.</p>`;
    if (!r.loggedIn) {
      main.innerHTML = card("You're invited", intro + `<h2 style="margin-top:18px">Step 1 — your KARGADA account</h2><p class="dv-muted">Create an account (or log in), and you'll come back here.</p>
        <div class="dv-choice"><a class="dv-btn primary" href="/signup?next=${encodeURIComponent(here)}">Create a free account</a><a class="dv-btn secondary" href="/login?next=${encodeURIComponent(here)}">Log in</a></div>`);
      return;
    }
    main.innerHTML = card("You're invited", intro + `<p style="margin-top:16px">Logged in as <b>${esc(r.name || '')}</b>.</p><button class="dv-btn primary" id="ivAccept">Accept invitation and start my application</button><p id="ivErr" class="dv-muted"></p>`);
    document.getElementById('ivAccept').onclick = async (e) => {
      e.target.disabled = true;
      const res = await fetch('/api/driver-invite/' + encodeURIComponent(token) + '/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' });
      const d = await res.json().catch(() => ({}));
      if (res.ok) location.href = d.next || '/drive/apply';
      else { e.target.disabled = false; document.getElementById('ivErr').textContent = d.error || 'Could not accept the invitation.'; }
    };
  }
  boot();
})();
