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

  // Showcase panel: the KARGADA fleet driving through, with a live-tracking card.
  const FLEET = [
    ['sedan', 'Sedan', 'Documents & small parcels · up to 200 kg'],
    ['mpv_suv', 'MPV / SUV', 'Bulkier parcels · up to 300 kg'],
    ['light_van', 'Light Van', 'Boxes & online-shop orders · up to 600 kg'],
    ['small_pickup', 'Small Pickup', 'Open-bed loads · up to 1 ton'],
    ['l300_van', 'L300 / Van', 'Boxes & appliances · up to 1 ton'],
    ['closed_van_4w', 'Closed Van 4W', 'Stocks & lipat-bahay · up to 2 tons'],
    ['open_truck_10', 'Open Truck 10ft', 'Materials & equipment · up to 2 tons'],
    ['closed_van_6w', 'Closed Van 6W', 'Bigger moves & deliveries · up to 5 tons'],
    ['open_truck_21', 'Open Truck 21ft', 'Construction materials · up to 7 tons'],
    ['fwd_truck_6w', '6W FWD Truck', 'Heavy cargo · up to 7 tons'],
    ['wing_van_32', 'Wing Van 32ft', 'Pallets & bulk loads · up to 12 tons'],
    ['wing_van_40', 'Wing Van 40ft', 'Full truckloads · up to 28 tons']
  ];
  const img = (id) => `<img src="/img/vehicles/${id}.webp" srcset="/img/vehicles/${id}.webp 480w, /img/vehicles/${id}@2x.webp 960w" sizes="(max-width: 1200px) 420px, 560px" alt="" decoding="async" draggable="false">`;
  const art = $('#authArt');
  art.innerHTML = `
    <div class="as-bg"><svg class="as-route" viewBox="0 0 600 800" preserveAspectRatio="none"><path d="M-20 690 C 140 640, 120 520, 260 470 S 470 380, 520 250 S 560 90, 640 40"/></svg></div>
    <div class="as-in">
      <a class="as-brand" href="/" tabindex="-1"><img src="/brand/kargada-icon.svg" alt="" width="36" height="36"><span>KARGADA</span></a>
      <div class="as-copy">
        <p class="as-kicker"><span class="as-live"></span>Trucking across the Philippines</p>
        <h2>Move any cargo, <em>anywhere</em> — booked in minutes.</h2>
        <p class="as-lead">Instant all-in prices, verified drivers and live tracking from pick-up to delivery.</p>
      </div>
      <div class="as-stage">
        <div class="as-glow"></div><div class="as-road"><i></i></div>
        ${FLEET.map(([id], i) => `<div class="as-veh${i === 0 ? ' on' : ''}" data-i="${i}">${img(id)}</div>`).join('')}
        <div class="as-track">
          <div class="as-track-top"><span class="as-pulse"></span><b>In transit</b><small id="asRef">KG-202612-00418</small></div>
          <div class="as-bar"><i></i></div>
          <div class="as-track-foot"><span>Bulacan → Quezon City</span><b id="asEta">ETA 18 min</b></div>
        </div>
      </div>
      <div class="as-cap"><b id="asName">${FLEET[0][1]}</b><span id="asDesc">${FLEET[0][2]}</span>
        <div class="as-dots">${FLEET.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div></div>
      <ul class="as-trust"><li><b>Instant</b><span>all-in price</span></li><li><b>Live</b><span>GPS tracking</span></li><li><b>12</b><span>vehicle types</span></li><li><b>Luzon · Visayas · Mindanao</b><span>coverage</span></li></ul>
    </div>`;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let cur = 0;
  const vehs = art.querySelectorAll('.as-veh'), dots = art.querySelectorAll('.as-dots i');
  function go(n) {
    const prev = vehs[cur]; prev.classList.remove('on'); prev.classList.add('out');
    setTimeout(() => prev.classList.remove('out'), 900);
    cur = n % vehs.length;
    vehs[cur].classList.add('on');
    dots.forEach((d, i) => d.classList.toggle('on', i === cur));
    $('#asName').textContent = FLEET[cur][1]; $('#asDesc').textContent = FLEET[cur][2];
    $('#asEta').textContent = 'ETA ' + (8 + ((cur * 7) % 23)) + ' min';
    $('#asRef').textContent = 'KG-202612-00' + (418 + cur * 13);
  }
  if (!reduce && art.offsetParent !== null) setInterval(() => { if (!document.hidden) go(cur + 1); }, 3400);
})();
