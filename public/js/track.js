/* KARGADA — public cargo tracking page (/track/<token>). */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const token = location.pathname.split('/').pop();
  const fmt = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const ago = (iso) => { const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? s + ' sec ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };
  const ICON = { BOOKED: '📝', DRIVER_ASSIGNED: '🧑‍✈️', ON_THE_WAY: '🛣️', PICKED_UP: '📦', IN_TRANSIT: '🚚', ON_FERRY: '⛴️', ARRIVED: '📍', DELIVERED: '✅', CANCELLED: '✖', NOTE: 'ℹ️' };
  let map = null, truck = null, fitted = false, data = null;

  function truckEl() {
    const el = document.createElement('div');
    el.className = 'trk-truck';
    el.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="#fff"><path d="M3 6h11v9H3zM14 9h4l3 3v3h-7zM6.5 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/></svg>';
    return el;
  }
  function pin(cls, text) { const el = document.createElement('div'); el.className = 'trk-pin ' + cls; el.textContent = text || ''; return el; }

  function initMap(d) {
    if (map || !window.maplibregl || !d.pickup) return;
    const K = window.KG_MAP;
    map = new maplibregl.Map(Object.assign(K ? K.options() : { style: 'https://tiles.openfreemap.org/styles/positron' },
      { container: 'trkMap', center: [d.pickup.lng, d.pickup.lat], zoom: 10, attributionControl: { compact: true } }));
    if (K && !maplibregl.google) K.enhance(map);
    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    map.on('load', () => {
      new maplibregl.Marker({ element: pin('pick') }).setLngLat([d.pickup.lng, d.pickup.lat]).addTo(map);
      d.stops.forEach((s, i) => new maplibregl.Marker({ element: pin('drop', d.stops.length > 1 ? i + 1 : '') }).setLngLat([s.lng, s.lat]).addTo(map));
      map.addSource('trail', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } } });
      map.addLayer({ id: 'trail', type: 'line', source: 'trail', paint: { 'line-color': '#1f51ff', 'line-width': 4, 'line-opacity': .75 } });
      drawLive(d);
    });
  }

  function drawLive(d) {
    if (!map || !map.isStyleLoaded()) return;
    const src = map.getSource('trail');
    if (src) src.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: d.position ? [...d.trail, [d.position.lng, d.position.lat]] : [] } });
    if (d.position) {
      if (!truck) truck = new maplibregl.Marker({ element: truckEl() }).setLngLat([d.position.lng, d.position.lat]).addTo(map);
      else truck.setLngLat([d.position.lng, d.position.lat]);
    } else if (truck) { truck.remove(); truck = null; }
    if (!fitted) {
      const pts = [[d.pickup.lng, d.pickup.lat], ...d.stops.map((s) => [s.lng, s.lat])];
      if (d.position) pts.push([d.position.lng, d.position.lat]);
      const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
      map.fitBounds(b, { padding: 50, maxZoom: 14, duration: 0 });
      fitted = true;
    }
  }

  function render(d) {
    const cancelled = d.status === 'CANCELLED';
    const stepper = d.stages.map((s, i) => `<li class="${cancelled ? '' : i < d.stage ? 'done' : i === d.stage ? 'now' : ''}"><i></i><span>${esc(s)}</span></li>`).join('');
    const head = cancelled ? 'This order was cancelled' : d.stage >= 4 ? 'Delivered' : d.position ? (d.stage >= 2 ? 'Your cargo is on the way' : 'Driver heading to pick-up')
      : ['Order placed — finding a driver', 'Driver assigned', 'Cargo picked up', 'In transit'][d.stage] || 'In progress';
    $('#trkTop').innerHTML = `
      <div class="trk-top-row">
        <div><span class="trk-order">Order ${esc(d.order)}${d.interisland ? ' · Interisland' : ''}</span><h1>${esc(head)}</h1>
          ${d.etaMin != null && d.stage < 4 ? `<p class="trk-eta">About <b>${d.remainingKm} km</b> to go · ETA <b>${d.etaMin < 90 ? d.etaMin + ' min' : Math.round(d.etaMin / 6) / 10 + ' h'}</b></p>` : ''}</div>
        ${d.driver ? `<div class="trk-driver"><span>Driver</span><b>${esc(d.driver.name)}</b><small>${esc(d.driver.vehicle)}${d.driver.plate ? ' · <b class="plate-tag">' + esc(d.driver.plate) + '</b>' : ''}</small></div>` : ''}
      </div>
      ${cancelled ? '' : `<ol class="trk-steps">${stepper}</ol>`}
      <div class="trk-route"><span><i class="dot pick"></i>${esc(d.pickup ? d.pickup.label : '')}</span>${d.stops.map((s) => `<span><i class="dot drop"></i>${esc(s.label)}</span>`).join('')}</div>`;
    $('#trkTimeline').innerHTML = d.events.map((e, i) => `<li class="${i === 0 ? 'latest' : ''}">
      <span class="ic">${ICON[e.type] || '•'}</span>
      <div><b>${esc(e.label)}</b>${e.place ? ` · ${esc(e.place)}` : ''}${e.text ? `<p>${esc(e.text)}</p>` : ''}<small>${fmt(e.at)}</small></div></li>`).join('');
    $('#trkLive').innerHTML = d.position ? `<span class="live-dot"></span> Live location · updated ${ago(d.position.at)}`
      : d.stage >= 4 || cancelled ? '' : d.lastSeen ? `Live location paused · last seen ${ago(d.lastSeen)}`
      : d.stage >= 1 ? 'Live location appears here once the driver starts sharing.' : 'The map shows the truck once a driver is assigned.';
    initMap(d); drawLive(d);
  }

  async function load() {
    if (window.KG_GMAPS) { try { await Promise.race([window.KG_GMAPS.ready, new Promise((r) => setTimeout(r, 6000))]); } catch (e) { /* standard map */ } }
    try {
      const r = await fetch('/api/track/' + encodeURIComponent(token), { headers: { Accept: 'application/json' } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Tracking not found.');
      data = j; render(j);
      document.title = `${j.order} — Track your cargo — KARGADA`;
    } catch (e) { $('#trkTop').innerHTML = `<h1>Tracking unavailable</h1><p class="muted">${esc(e.message)}</p>`; }
  }
  load();
  setInterval(() => { if (!document.hidden && (!data || (data.status !== 'COMPLETED' && data.status !== 'CANCELLED'))) load(); }, 15000);
})();
