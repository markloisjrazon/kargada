/* KARGADA — driver location sharing page (/d/<token>). Works in any phone browser. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = location.pathname.split('/').pop();
  const API = '/api/driver/' + encodeURIComponent(token);
  const SEND_EVERY = 20000;
  const S = { trip: null, watch: null, lastSent: 0, pending: null, wake: null, sent: 0, error: '' };
  const STEPS = [['ON_THE_WAY', '🛣️ On the way to pick-up'], ['PICKED_UP', '📦 Cargo picked up'], ['IN_TRANSIT', '🚚 In transit'], ['ON_FERRY', '⛴️ On the RoRo ferry'], ['ARRIVED', '📍 Arrived at drop-off']];

  async function call(path, body) {
    const r = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }

  function render() {
    const t = S.trip;
    const sharing = S.watch != null;
    const active = t.status === 'CONFIRMED';
    $('#drvMain').innerHTML = `
      <section class="drv-card">
        <span class="drv-order">Order ${esc(t.order)}</span>
        <h1>Hi ${esc((t.driver || 'driver').split(' ')[0])}!</h1>
        <div class="drv-route"><p><i class="dot pick"></i>${esc(t.pickup)}</p>${t.stops.map((s) => `<p><i class="dot drop"></i>${esc(s)}</p>`).join('')}</div>
        ${t.contact ? `<p class="drv-contact">Customer: <b>${esc(t.contact.name)}</b> · <a href="tel:+63${esc(t.contact.phone)}">+63 ${esc(t.contact.phone)}</a></p>` : ''}
        ${t.recipient ? `<p class="drv-contact">Recipient: <b>${esc(t.recipient.name)}</b>${t.recipient.phone ? ` · <a href="tel:+63${esc(t.recipient.phone)}">+63 ${esc(t.recipient.phone)}</a>` : ''}</p>` : ''}
      </section>
      ${active ? `
      <section class="drv-card">
        <button class="drv-share ${sharing ? 'on' : ''}" id="drvShare" type="button">${sharing ? '⏸ Stop sharing location' : '▶ Start sharing location'}</button>
        <p class="drv-status" id="drvStatus">${status()}</p>
        <p class="muted small">Keep this page open while driving. The customer sees your truck on the map. Your location is only shared during this trip.</p>
      </section>
      <section class="drv-card">
        <h2>Trip updates</h2>
        <div class="drv-steps">${STEPS.map(([k, l]) => `<button type="button" class="drv-step${t.events.includes(k) ? ' done' : ''}" data-step="${k}">${l}${t.events.includes(k) ? ' ✓' : ''}</button>`).join('')}</div>
      </section>` : `<section class="drv-card"><h2>${t.status === 'COMPLETED' ? 'Trip completed — salamat po! 🙏' : 'This trip is not active.'}</h2></section>`}`;
  }

  function status() {
    if (S.error) return '⚠️ ' + esc(S.error);
    if (S.watch == null) return 'Location sharing is off.';
    return S.lastSent ? `<span class="live-dot"></span> Sharing · last sent ${Math.round((Date.now() - S.lastSent) / 1000)} sec ago · ${S.sent} updates` : '<span class="live-dot"></span> Waiting for GPS…';
  }

  async function send(pos) {
    const c = pos.coords;
    try {
      await call('/location', { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, speed: c.speed, heading: c.heading });
      S.lastSent = Date.now(); S.sent++; S.error = '';
    } catch (e) { S.error = e.message; if (/not active|completed/.test(e.message)) stop(); }
    const el = $('#drvStatus'); if (el) el.innerHTML = status();
  }

  function start() {
    if (!('geolocation' in navigator)) { S.error = 'This phone browser cannot share location.'; render(); return; }
    S.watch = navigator.geolocation.watchPosition((pos) => {
      S.pending = pos;
      if (Date.now() - S.lastSent >= SEND_EVERY) send(pos);
    }, (err) => { S.error = err.code === 1 ? 'Location permission denied — allow location for this site in your browser settings.' : 'GPS not available right now.'; const el = $('#drvStatus'); if (el) el.innerHTML = status(); },
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    // Keep the screen awake where supported, so sharing doesn't stop.
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { S.wake = w; }).catch(() => {});
    render();
  }
  function stop() {
    if (S.watch != null) navigator.geolocation.clearWatch(S.watch);
    S.watch = null; if (S.wake) { S.wake.release().catch(() => {}); S.wake = null; }
    render();
  }

  document.addEventListener('click', async (e) => {
    if (e.target.closest('#drvShare')) { S.watch == null ? start() : stop(); return; }
    const b = e.target.closest('[data-step]');
    if (b && !b.classList.contains('done')) {
      b.disabled = true;
      try { await call('/event', { type: b.dataset.step }); S.trip.events.push(b.dataset.step); if (S.pending) send(S.pending); render(); }
      catch (err) { alert(err.message); b.disabled = false; }
    }
  });
  // Send the latest fix on a timer too (watchPosition may be quiet while parked).
  setInterval(() => { if (S.watch != null && S.pending && Date.now() - S.lastSent >= SEND_EVERY) send(S.pending); const el = $('#drvStatus'); if (el) el.innerHTML = status(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.watch != null && navigator.wakeLock && !S.wake) navigator.wakeLock.request('screen').then((w) => { S.wake = w; }).catch(() => {}); });

  call('').then((t) => { S.trip = t; render(); }).catch((e) => { $('#drvMain').innerHTML = `<section class="drv-card"><h1>Link not valid</h1><p class="muted">${esc(e.message)}</p></section>`; });
})();
