(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const next = (() => {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?!\/)/.test(n) ? n : null;     // same-site paths only
  })();

  function show(which) {
    $('#loginForm').hidden = which !== 'login';
    $('#signupForm').hidden = which !== 'signup';
    document.title = (which === 'login' ? 'Log in' : 'Create account') + ' — KARGADA';
    history.replaceState(null, '', '/' + which + location.search);
    (which === 'login' ? $('#loginId') : $('#suName')).focus();
  }
  // Google sign-in: shown only once the server has it configured.
  fetch('/api/auth/providers').then((r) => r.json()).then((p) => {
    if (!p.google) return;
    document.querySelectorAll('.google-wrap').forEach((w) => {
      w.hidden = false;
      if (next) w.querySelector('a').href = '/auth/google?next=' + encodeURIComponent(next);
    });
  }).catch(() => {});
  const err = new URLSearchParams(location.search).get('error');
  if (err) $('#loginError').textContent = err.slice(0, 160);

  document.querySelectorAll('[data-switch]').forEach((a) =>
    a.addEventListener('click', (e) => { e.preventDefault(); show(a.dataset.switch); }));
  if (location.pathname === '/signup') show('signup');

  document.querySelectorAll('.pw-toggle').forEach((b) =>
    b.addEventListener('click', () => {
      const input = document.getElementById(b.dataset.pw);
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      b.textContent = showing ? 'Show' : 'Hide';
      b.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    }));

  async function post(path, body, errEl, btn) {
    errEl.textContent = '';
    btn.disabled = true;
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      location.href = next || ((data.user.role === 'admin' || data.user.role === 'staff') ? '/admin' : '/');
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
    }
  }

  $('#loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $('#loginId').value.trim();
    const pw = $('#loginPw').value;
    if (!id || !pw) { $('#loginError').textContent = 'Enter your mobile number or email, and your password.'; return; }
    post('/api/auth/login', { identifier: id, password: pw }, $('#loginError'), e.submitter || $('#loginForm button[type=submit]'));
  });

  // Confirm password: say as they type whether the two match.
  function pwMatch(final) {
    const a = $('#suPw').value, b = $('#suPw2').value, msg = $('#suPw2Msg'), inp = $('#suPw2');
    let text = '', bad = false;
    if (b && a !== b && (final || b.length >= a.length)) { text = 'Passwords don\'t match.'; bad = true; }
    else if (b && a === b) text = '✓ Passwords match';
    else if (final && !b) { text = 'Type your password again to confirm it.'; bad = true; }
    msg.textContent = text;
    msg.classList.toggle('ok', Boolean(text) && !bad);
    msg.classList.toggle('bad', bad);
    inp.classList.toggle('invalid', bad);
    inp.setAttribute('aria-invalid', String(bad));
    return !bad && Boolean(b);
  }
  $('#suPw').addEventListener('input', () => { if ($('#suPw2').value) pwMatch(false); });
  $('#suPw2').addEventListener('input', () => pwMatch(false));
  $('#suPw2').addEventListener('blur', () => { if ($('#suPw2').value) pwMatch(true); });

  $('#signupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('#suPw').value.length < 8) {
      $('#signupError').textContent = 'Use a password of at least 8 characters.';
      $('#suPw').focus(); return;
    }
    if (!pwMatch(true)) {
      $('#signupError').textContent = $('#suPw2').value ? 'Passwords don\'t match. Please type the same password in both fields.' : 'Type your password again to confirm it.';
      $('#suPw2').focus(); return;
    }
    if (!$('#suConsent').checked) {
      $('#signupError').textContent = 'Please agree to the Terms of Service and Privacy Notice to create your account.';
      return;
    }
    post('/api/auth/signup', {
      consent: { privacy: true, terms: true },
      name: $('#suName').value.trim(),
      phone: $('#suPhone').value.replace(/\s/g, ''),
      email: $('#suEmail').value.trim(),
      password: $('#suPw').value,
      passwordConfirm: $('#suPw2').value
    }, $('#signupError'), e.submitter || $('#signupForm button[type=submit]'));
  });

  // Background: KARGADA's own 3D fleet, parked around the card.
  $('#authArt').innerHTML = [
    ['wing_van_32', 'a-wing'], ['fwd_truck_6w', 'a-truck'], ['small_pickup', 'a-pickup'],
    ['mpv_suv', 'a-mpv'], ['sedan', 'a-sedan'], ['closed_van_4w', 'a-van']
  ].map(([id, cls]) => `<span class="${cls}"><img class="v3 v3-img" src="/img/vehicles/${id}.webp" srcset="/img/vehicles/${id}.webp 480w, /img/vehicles/${id}@2x.webp 960w" sizes="240px" alt="" decoding="async" draggable="false"></span>`).join('');
})();
