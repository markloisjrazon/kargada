/* KARGADA — private driver invitation (/drive/invite#token=…).
   The token sits after "#", so it is never sent to the server in the URL. The page hands it over once
   (the server keeps it in an HttpOnly cookie) and removes it from the address bar straight away. */
(function () {
  'use strict';
  const main = document.getElementById('ivMain');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const card = (title, body) => `<section class="dv-hero"><h1>${title}</h1><p>KARGADA driver partner programme · private invitation</p></section><section class="dv-card">${body}</section>`;
  async function post(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), credentials: 'same-origin', cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(d.error || 'Something went wrong. Please try again.'); e.status = res.status; throw e; }
    return d;
  }

  // Take the token out of the address bar immediately (before anything else runs).
  const m = location.hash.match(/token=([A-Za-z0-9_-]{43})/);
  const token = m ? m[1] : '';
  if (location.hash) history.replaceState(null, '', location.pathname);

  function invalid(reason) {
    main.innerHTML = card('Invitation not available', `<p>${esc(reason || 'This invitation link cannot be used.')}</p><p class="dv-muted">Questions? Email <a href="mailto:support@kargadaph.com">support@kargadaph.com</a>.</p>`);
  }

  function render(s) {
    const until = new Date(s.expiresAt).toLocaleString('en-PH', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const intro = `<p>Hi ${esc(s.firstName)}, you've been invited to apply as a KARGADA driver partner. Joining is free — no registration, activation or membership fees.</p>
      <div class="dv-note">KARGADA is preparing its driver network. Verified drivers stay on standby until bookings open in their area — we don't promise bookings or earnings.</div>
      <p class="dv-muted" style="font-size:13px">This invitation is for <b>${esc(s.contactMasked)}</b> and works until ${esc(until)}. Please don't forward it — it only works for you.</p>`;
    const contactWord = s.contactType === 'email' ? 'email address' : 'mobile number';
    if (!s.loggedIn) {
      main.innerHTML = card("You're invited", intro + `<h2 style="margin-top:18px">Step 1 — your KARGADA account</h2>
        <p class="dv-muted">Create an account with the ${contactWord} above (or log in to it). You'll come back here automatically.</p>
        <div class="dv-choice"><a class="dv-btn primary" href="/signup?next=/drive/invite">Create a free account</a><a class="dv-btn secondary" href="/login?next=/drive/invite">Log in</a></div>`);
      return;
    }
    if (s.isTeam) { main.innerHTML = card("You're invited", intro + '<p><b>You are logged in with an admin or staff account.</b> Log out and use the applicant\'s own account.</p><button class="dv-btn secondary" id="ivOut">Log out</button>'); wireOut(); return; }
    if (!s.accountMatches) {
      main.innerHTML = card("You're invited", intro + `<p><b>This invitation is for ${esc(s.contactMasked)}</b>, but you're logged in with a different account.</p>
        <p class="dv-muted">Log out, then log in or create an account with that ${contactWord}.</p><button class="dv-btn secondary" id="ivOut">Log out</button>`);
      wireOut(); return;
    }
    main.innerHTML = card("You're invited", intro + `<h2 style="margin-top:18px">Step 2 — confirm it's you</h2>
      <p class="dv-muted">We'll send a 6-digit code to ${esc(s.contactMasked)}.</p>
      <button class="dv-btn primary" id="ivSend">Send my code</button>
      <form id="ivCodeForm" hidden style="margin-top:14px"><label class="dv-f">Verification code<input class="dv-in" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required></label>
        <div class="dv-choice" style="margin-top:10px"><button class="dv-btn primary" type="submit">Verify and start my application</button><button class="dv-btn secondary" type="button" id="ivResend">Send a new code</button></div></form>
      <p id="ivMsg" class="dv-muted"></p>`);
    const msg = (t, err) => { const el = document.getElementById('ivMsg'); el.textContent = t; el.style.color = err ? '#b42318' : ''; };
    const send = async (btn) => {
      btn.disabled = true;
      try { const r = await post('/api/drive/invite/send-code'); msg('Code sent to ' + r.sentTo + '. It expires in 10 minutes.'); document.getElementById('ivCodeForm').hidden = false; document.getElementById('ivSend').style.display = 'none'; }
      catch (e) { msg(e.message, true); } finally { btn.disabled = false; }
    };
    document.getElementById('ivSend').onclick = (e) => send(e.target);
    document.getElementById('ivResend').onclick = (e) => send(e.target);
    document.getElementById('ivCodeForm').onsubmit = async (e) => {
      e.preventDefault(); const b = e.target.querySelector('[type=submit]'); b.disabled = true;
      try { const r = await post('/api/drive/invite/redeem', { code: e.target.code.value.trim() }); location.replace(r.next || '/drive/apply'); }
      catch (err) { msg(err.message, true); b.disabled = false; }
    };
  }
  function wireOut() {
    document.getElementById('ivOut').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); location.reload(); };
  }

  (async () => {
    try {
      const s = token ? await post('/api/drive/invite/claim', { token }) : await post('/api/drive/invite/state');
      if (!s.ok) return invalid(s.reason);
      render(s);
    } catch (e) { invalid(e.status === 404 ? 'Driver invitations are not available right now.' : e.message); }
  })();
})();
