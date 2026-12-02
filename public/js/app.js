/* ===================================================================
   KARGADA — booking console
   =================================================================== */
(function () {
  'use strict';

  // ------------------------------------------------------------- state --
  const state = {
    config: null,
    step: 1,
    pickup: null,            // { label, lat, lng }
    destinations: [null],    // array of points (at least one slot)
    vehicleId: null,
    services: [],            // selected service ids
    driverPreference: 'all',
    assignedDriver: '',
    schedulingMode: 'quick',
    pickupAt: null,
    paymentMethod: 'cash',
    distanceKm: 0,
    durationMin: 0,
    geometry: null,
    quote: null,
    recommender: { weightKg: null, volumeM3: null, weatherSensitive: false, oversized: false }
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const peso = (n) =>
    '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const iconFor = (v) => (window.KARGADA_ICONS && window.KARGADA_ICONS[v.icon]) || '';

  // ------------------------------------------------------------ theme --
  function currentThemeIsLight() {
    return document.documentElement.getAttribute('data-theme') === 'light';
  }

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function setTheme(name) {
    document.documentElement.setAttribute('data-theme', name);
    try { localStorage.setItem('kargada-theme', name); } catch (e) {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', name === 'light' ? '#f4f5f7' : '#08080a');
    if (tracker) tracker.setTheme(name);
    if (route3d) route3d.setTheme(name);
    if (map && map.setStyle) {
      mapStyleReady = false;
      map.setStyle(styleUrl(name));   // 'style.load' re-adds the route layers
    }
  }

  function toast(message, isError) {
    const el = $('#toast');
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.className = 'toast'), 3600);
  }

  async function api(path, options) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  // --------------------------------------------------------------- map --
  let map, markers = [];
  let mapStyleReady = false;
  const ROUTE_COLOUR = currentThemeIsLight() ? '#c70a18' : '#ff1f2d';
  let route3d = null;       // 3D engine behind the map pane
  let tracker = null;       // 3D engine inside the tracking sheet
  let trackTimer = null;    // tracking animation frame
  let liveMarker = null;    // moving vehicle marker on the 2D map
  let lastBooking = null;

  function initMap() {
    if (typeof maplibregl === 'undefined') {
      $('#mapBadge').textContent = 'Map unavailable';
      $('#map').innerHTML =
        '<div class="map-offline">The route map could not load on this network.<br>' +
        'Your pickup, drop-off and pricing are unaffected.</div>';
      initRoute3D();
      return;
    }

    map = new maplibregl.Map({
      container: 'map',
      style: styleUrl(currentTheme()),
      center: [120.9, 14.83],
      zoom: 9,
      attributionControl: { compact: true }
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    // Route layers live on the style, so they must be re-added whenever the
    // style is swapped for a theme change.
    map.on('style.load', () => {
      mapStyleReady = true;
      drawRoute();
    });

    map.on('error', (e) => {
      if (e && e.error && /style|tiles/i.test(String(e.error.message || ''))) {
        $('#mapBadge').textContent = 'Map tiles unavailable';
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => map.resize()).observe(document.getElementById('map'));
    }
    window.addEventListener('resize', () => map.resize());

    initRoute3D();
  }

  /** OpenFreeMap style for the active theme. */
  function styleUrl(theme) {
    const cfg = (state.config && state.config.map) || {};
    return theme === 'light'
      ? (cfg.styleLight || 'https://tiles.openfreemap.org/styles/positron')
      : (cfg.styleDark || 'https://tiles.openfreemap.org/styles/dark');
  }

  /** Boots the 3D route pane, falling back to the 2D map if WebGL is out. */
  function initRoute3D() {
    const wrap = document.querySelector('.map-wrap');
    route3d = window.KargadaRoute3D
      ? window.KargadaRoute3D.create($('#routeCanvas'), { theme: currentTheme() })
      : null;

    if (!route3d) {
      wrap.classList.add('mode-2d');
      $$('.map-mode').forEach((b) => (b.style.display = 'none'));
      return;
    }
    wrap.classList.add('mode-3d');
  }

  /** Samples the route and asks the server for ground elevation. */
  async function fetchElevations(geometry) {
    if (!geometry || geometry.length < 2) return null;
    const N = 24;
    const pts = [];
    for (let i = 0; i < N; i++) {
      const g = geometry[Math.round((i / (N - 1)) * (geometry.length - 1))];
      pts.push({ lat: g[0], lng: g[1] });
    }
    try {
      const data = await api('/api/elevation', { method: 'POST', body: JSON.stringify({ points: pts }) });
      const els = data.elevations || [];
      return els.some((e) => typeof e === 'number') ? els : null;
    } catch (err) {
      return null;
    }
  }

  /** Pushes the current route geometry into the 3D scene. */
  function syncRoute3D() {
    if (!route3d || !state.geometry || state.geometry.length < 2) return;
    const stops = [{ index: 0, kind: 'pickup' }];
    // Mark each destination at its nearest point on the drawn geometry.
    const dests = state.destinations.filter(Boolean);
    dests.forEach((d, i) => {
      let best = 0;
      let bestDist = Infinity;
      state.geometry.forEach((g, gi) => {
        const dist = (g[0] - d.lat) ** 2 + (g[1] - d.lng) ** 2;
        if (dist < bestDist) { bestDist = dist; best = gi; }
      });
      stops.push({ index: best, kind: 'drop', label: d.label });
    });

    const vehicle = state.vehicleId
      ? state.config.fleet.find((v) => v.id === state.vehicleId)
      : null;

    const avgKph = state.durationMin > 0 ? state.distanceKm / (state.durationMin / 60) : 0;
    stops[0].label = state.pickup ? state.pickup.label : '';

    const meta = {
      stops,
      icon: vehicle ? vehicle.icon : 'closedvan',
      distanceKm: state.distanceKm,
      avgKph
    };
    route3d.setRoute(state.geometry, meta);
    route3d.setProgress(0);

    // Ground elevation is an enhancement: draw the route first, then
    // upgrade the callouts once real figures arrive. If the service is
    // unreachable the callouts stay on distance rather than invent heights.
    fetchElevations(state.geometry).then((elevations) => {
      if (!elevations || !route3d) return;
      meta.elevations = elevations;
      route3d.setRoute(state.geometry, meta);
      route3d.setProgress(0);
    });

    $('#hudRoute').textContent = state.distanceKm.toFixed(1) + ' km · ' + stops.length + ' nodes';
  }

  /** Boots the 3D route pane, falling back to the 2D map if WebGL is out. */
  function initRoute3D() {
    const wrap = document.querySelector('.map-wrap');
    route3d = window.KargadaRoute3D
      ? window.KargadaRoute3D.create($('#routeCanvas'), { theme: currentTheme() })
      : null;

    if (!route3d) {
      wrap.classList.add('mode-2d');
      $$('.map-mode').forEach((b) => (b.style.display = 'none'));
      return;
    }
    wrap.classList.add('mode-3d');
  }


  /**
   * Tile providers, tried in order.
   *
   * OpenStreetMap's own servers are deliberately not used: they are
   * volunteer-run, their usage policy forbids application traffic, and they
   * answer blocked requests with a *successful* "Access blocked" image rather
   * than an HTTP error — which no error handler can detect. The default
   * provider comes from the server so it can be repointed with TILE_URL
   * without a code change.
   */
  function markerEl(label, kind) {
    const el = document.createElement('div');
    el.className = 'map-marker' + (kind === 'drop' ? ' drop' : kind === 'live' ? ' live' : '');
    el.textContent = label;
    return el;
  }

  function drawRoute() {
    if (!map || !mapStyleReady) return;

    markers.forEach((m) => m.remove());
    markers = [];

    const points = [];
    if (state.pickup) {
      points.push(state.pickup);
      markers.push(
        new maplibregl.Marker({ element: markerEl('P', 'pickup') })
          .setLngLat([state.pickup.lng, state.pickup.lat])
          .setPopup(new maplibregl.Popup({ offset: 18 }).setText(state.pickup.label))
          .addTo(map)
      );
    }
    state.destinations.forEach((d, i) => {
      if (!d) return;
      points.push(d);
      markers.push(
        new maplibregl.Marker({ element: markerEl(String(i + 1), 'drop') })
          .setLngLat([d.lng, d.lat])
          .setPopup(new maplibregl.Popup({ offset: 18 }).setText(d.label))
          .addTo(map)
      );
    });

    // Route line as a GeoJSON source so it restyles cleanly.
    const coords = (state.geometry || []).map((g) => [g[1], g[0]]);
    const data = {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords.length > 1 ? coords : [] }
    };

    if (map.getSource('kargada-route')) {
      map.getSource('kargada-route').setData(data);
    } else {
      map.addSource('kargada-route', { type: 'geojson', data: data });
      map.addLayer({
        id: 'kargada-route-glow',
        type: 'line',
        source: 'kargada-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ROUTE_COLOUR, 'line-width': 12,
          'line-blur': 10, 'line-opacity': 0.4
        }
      });
      map.addLayer({
        id: 'kargada-route-line',
        type: 'line',
        source: 'kargada-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ROUTE_COLOUR, 'line-width': 4 }
      });
    }

    if (points.length === 1) {
      map.easeTo({ center: [points[0].lng, points[0].lat], zoom: 12.5, duration: 700 });
    } else if (points.length > 1) {
      const all = coords.length > 1 ? coords : points.map((p) => [p.lng, p.lat]);
      const bounds = all.reduce(
        (b, c) => b.extend(c),
        new maplibregl.LngLatBounds(all[0], all[0])
      );
      map.fitBounds(bounds, { padding: 70, maxZoom: 13.5, duration: 900 });
    }
  }

  // ----------------------------------------------------- autocomplete --
  function attachAutocomplete(input, box, onPick) {
    let timer = null;

    const close = () => box.classList.remove('open');

    input.addEventListener('input', () => {
      const q = input.value.trim();
      clearTimeout(timer);
      if (q.length < 2) return close();
      timer = setTimeout(async () => {
        try {
          const data = await api('/api/geocode?q=' + encodeURIComponent(q));
          if (!data.results.length) return close();
          box.innerHTML = data.results
            .map(
              (r, i) =>
                `<div class="suggestion" data-i="${i}">${r.name}<small>${r.label}</small></div>`
            )
            .join('');
          box.classList.add('open');
          box.querySelectorAll('.suggestion').forEach((el) => {
            el.addEventListener('click', () => {
              const picked = data.results[Number(el.dataset.i)];
              input.value = picked.label;
              close();
              onPick(picked);
            });
          });
        } catch (err) {
          close();
        }
      }, 280);
    });

    input.addEventListener('blur', () => setTimeout(close, 180));
  }

  // ------------------------------------------------------- destinations --
  function renderDestinations() {
    const wrap = $('#destinations');
    wrap.innerHTML = '';

    state.destinations.forEach((dest, i) => {
      const field = document.createElement('div');
      field.className = 'field dest-row';
      field.innerHTML = `
        <label class="field-label">
          <span class="pin drop">${i + 1}</span> Drop-off ${state.destinations.length > 1 ? i + 1 : ''}
        </label>
        <div class="autocomplete">
          <input type="text" class="input" placeholder="e.g. Cabiao, Nueva Ecija" autocomplete="off">
          <div class="suggestions"></div>
        </div>
        ${state.destinations.length > 1 ? '<button class="remove-dest" title="Remove">✕</button>' : ''}`;

      const input = field.querySelector('input');
      const box = field.querySelector('.suggestions');
      if (dest) input.value = dest.label;

      attachAutocomplete(input, box, (picked) => {
        state.destinations[i] = picked;
        refreshRoute();
      });

      const removeBtn = field.querySelector('.remove-dest');
      if (removeBtn) {
        removeBtn.addEventListener('click', () => {
          state.destinations.splice(i, 1);
          renderDestinations();
          refreshRoute();
        });
      }

      wrap.appendChild(field);
    });
  }

  // -------------------------------------------------------- route calc --
  /** Runs a renderer, reporting rather than swallowing any fault. */
  function safely(what, fn) {
    try {
      fn();
    } catch (err) {
      console.error('[kargada] ' + what + ' failed:', err);
    }
  }

  async function refreshRoute() {
    const points = [state.pickup, ...state.destinations].filter(Boolean);
    drawRoute();

    if (!state.pickup || !state.destinations.some(Boolean)) {
      state.distanceKm = 0;
      state.geometry = null;
      updatePriceBar();
      updateGuide();
      return;
    }

    $('#routeHint').textContent = 'Calculating the best route…';

    try {
      const data = await api('/api/route', { method: 'POST', body: JSON.stringify({ points }) });
      state.distanceKm = data.distanceKm;
      state.durationMin = data.durationMin;
      state.geometry = data.geometry;
      state.routeProvider = data.provider;
      $('#routeHint').textContent =
        `Route found: ${data.distanceKm.toFixed(2)} km · about ${data.durationMin} min` +
        (data.provider === 'estimate' ? ' (estimated)' : '');
    } catch (err) {
      console.error('[kargada] route lookup failed', err);
      $('#routeHint').textContent = 'Could not calculate the route. Please re-select your points.';
      return;
    }

    // Each renderer is isolated: a fault in the 2D map must not stop the 3D
    // world or the telemetry panel, and vice versa.
    safely('2D map', drawRoute);
    safely('3D route', syncRoute3D);
    safely('telemetry', renderTelemetry);

    await refreshQuote();
    updateGuide();
  }

  // ---------------------------------------------------------- quoting --
  async function refreshQuote() {
    if (!state.vehicleId || !state.distanceKm) {
      state.quote = null;
      updatePriceBar();
      return null;
    }
    try {
      state.quote = await api('/api/quote', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: state.vehicleId,
          distanceKm: state.distanceKm,
          stops: state.destinations.filter(Boolean).length,
          services: state.services,
          driverPreference: state.driverPreference,
          pickupAt: state.pickupAt || new Date().toISOString()
        })
      });
      updatePriceBar();
      renderBreakdown();
      return state.quote;
    } catch (err) {
      toast(err.message, true);
      return null;
    }
  }

  function updatePriceBar() {
    $('#priceAmount').textContent = state.quote ? peso(state.quote.total) : '₱0.00';
    $('#priceKm').textContent = state.distanceKm ? state.distanceKm.toFixed(2) + ' km' : '0 km';
  }

  function renderBreakdown() {
    const el = $('#breakdown');
    if (!state.quote) {
      el.innerHTML = '<div class="bd-row"><span>Complete steps 1 and 2 to see the price.</span></div>';
      return;
    }
    const q = state.quote;
    const b = q.breakdown;
    const rows = [];

    rows.push(row(`Base fare — ${q.vehicle.name} (first ${q.vehicle.baseKm} km)`, b.baseFare));
    if (b.distanceExtra > 0) {
      rows.push(row(`Distance — ${q.chargeableKm.toFixed(2)} km @ ₱${q.vehicle.perKm}/km`, b.distanceExtra));
    }
    if (b.stopFee > 0) rows.push(row(`Additional stops (${q.stops - 1})`, b.stopFee));
    if (b.nightFee > 0) rows.push(row('Night differential (+10%)', b.nightFee));

    q.services.forEach((s) => {
      rows.push(
        s.price > 0
          ? row(s.name, s.price)
          : `<div class="bd-row free"><span>${s.name}</span><span>Free</span></div>`
      );
    });

    if (b.preferenceFee > 0) rows.push(row('Driver preference — ' + q.driverPreference.name, b.preferenceFee));

    rows.push(
      `<div class="bd-row highlight"><span>KARGADA Service Add-on</span><span>${peso(b.kargadaServiceFee)}</span></div>`
    );
    rows.push(row('Platform fee', b.platformFee));
    rows.push(`<div class="bd-row total"><span>Total</span><span>${peso(b.total)}</span></div>`);
    rows.push(
      `<div class="bd-vat">VAT-inclusive · VATable sales ${peso(b.vatableSales)} · VAT 12% ${peso(b.vat)}</div>`
    );

    el.innerHTML = rows.join('');

    function row(label, amount) {
      return `<div class="bd-row"><span>${label}</span><span>${peso(amount)}</span></div>`;
    }
  }

  // --------------------------------------------------------- vehicles --
  function estimateFor(vehicle) {
    if (!state.distanceKm) return null;
    const extra = Math.max(0, state.distanceKm - vehicle.baseKm) * vehicle.perKm;
    // Mirrors the server: fare + mandatory add-on. Server stays the source of truth.
    return vehicle.baseFare + extra + state.config.kargadaServiceFee;
  }

  function renderVehicleSheet(group) {
    const list = $('#vehicleList');
    const fleet = state.config.fleet.filter((v) => (group === 'All' ? true : v.group === group));

    list.innerHTML = fleet
      .map((v) => {
        const est = estimateFor(v);
        return `
        <button class="veh-card${v.id === state.vehicleId ? ' selected' : ''}" data-id="${v.id}">
          ${iconFor(v)}
          <span class="veh-meta">
            <span class="veh-name">${v.name}</span>
            <span class="veh-sub">${v.capacityKg.toLocaleString()} kg · ${v.dimensions}</span>
          </span>
          <span class="veh-card-price">
            <b>${est ? peso(est) : peso(v.baseFare)}</b>
            <small>${est ? 'for this route' : 'base fare'}</small>
          </span>
        </button>`;
      })
      .join('');

    list.querySelectorAll('.veh-card').forEach((card) => {
      card.addEventListener('click', async () => {
        state.vehicleId = card.dataset.id;
        const v = state.config.fleet.find((x) => x.id === state.vehicleId);
        $('#vehIcon').innerHTML = iconFor(v);
        $('#vehName').textContent = v.name;
        $('#vehSub').textContent = `${v.capacityKg.toLocaleString()} kg · ${v.dimensions}`;
        closeSheet($('#vehicleSheet'));
        syncRoute3D();
        await refreshQuote();
        renderTelemetry();
        updateGuide();
      });
    });
  }

  function renderVehicleTabs() {
    const groups = ['All', 'Light', 'Medium', 'Heavy'];
    const tabs = $('#vehTabs');
    tabs.innerHTML = groups
      .map((g, i) => `<button class="sheet-tab${i === 0 ? ' active' : ''}" data-g="${g}">${g}</button>`)
      .join('');
    tabs.querySelectorAll('.sheet-tab').forEach((t) => {
      t.addEventListener('click', () => {
        tabs.querySelectorAll('.sheet-tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        renderVehicleSheet(t.dataset.g);
      });
    });
  }

  // --------------------------------------------------------- services --
  function renderServices() {
    const list = $('#serviceList');
    list.innerHTML = state.config.services
      .map((s) => {
        const on = state.services.includes(s.id);
        return `
        <div class="service${on ? ' on' : ''}${s.locked ? ' locked' : ''}" data-id="${s.id}">
          <span class="svc-box">${on ? '✓' : ''}</span>
          <span class="svc-meta">
            <span class="svc-name">${s.name}</span>
            <span class="svc-note">${s.note}</span>
          </span>
          <span class="svc-price ${s.price ? '' : 'free'}">${s.price ? peso(s.price) : 'Free'}</span>
        </div>`;
      })
      .join('');

    list.querySelectorAll('.service').forEach((el) => {
      const svc = state.config.services.find((s) => s.id === el.dataset.id);
      if (svc.locked) return;
      el.addEventListener('click', async () => {
        const i = state.services.indexOf(svc.id);
        if (i >= 0) state.services.splice(i, 1);
        else state.services.push(svc.id);
        renderServices();
        await refreshQuote();
      });
    });
  }

  function renderDriverPrefs() {
    const row = $('#driverPrefs');
    row.innerHTML = state.config.driverPreferences
      .map(
        (p) => `
      <button class="toggle${p.id === state.driverPreference ? ' active' : ''}" data-pref="${p.id}">
        ${p.name}<small>${p.fee ? peso(p.fee) : p.note}</small>
      </button>`
      )
      .join('');

    row.querySelectorAll('[data-pref]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.driverPreference = btn.dataset.pref;
        renderDriverPrefs();
        $('#assignDriver').style.display = state.driverPreference === 'assign' ? 'block' : 'none';
        await refreshQuote();
      });
    });
  }

  // ------------------------------------------------------------ guide --
  const GUIDE = {
    1: {
      empty: 'Set your pickup and drop-off to begin. Start typing a city or barangay and pick a suggestion.',
      noVehicle: 'Route locked in. Now choose a vehicle — or tap the Vehicle Recommender and we will size it for you.',
      ready: 'Everything is set. Tap Get Price to see your itemised quotation.'
    },
    2: 'Pick how you want your driver assigned, then add any extra services the site requires. Totals update as you tap.',
    3: 'Review the breakdown, fill in who is sending and receiving, then confirm. Your invoice is generated instantly.'
  };

  function updateGuide() {
    const body = $('#guideBody');
    if (state.step === 1) {
      if (!state.pickup || !state.destinations.some(Boolean)) body.textContent = GUIDE[1].empty;
      else if (!state.vehicleId) body.textContent = GUIDE[1].noVehicle;
      else body.textContent = GUIDE[1].ready;
    } else {
      body.textContent = GUIDE[state.step];
    }
    $$('.gstep').forEach((el) => {
      el.classList.toggle('done', Number(el.dataset.gstep) <= state.step);
    });
  }

  // ------------------------------------------------------------- steps --
  function goToStep(n) {
    state.step = n;
    $$('.step-pane').forEach((p) => p.classList.toggle('active', Number(p.dataset.pane) === n));
    $$('.step').forEach((s) => {
      const i = Number(s.dataset.step);
      s.classList.toggle('active', i === n);
      s.classList.toggle('done', i < n);
    });
    $('#backBtn').style.display = n === 1 ? 'none' : 'inline-grid';
    $('#nextBtn').textContent = n === 1 ? 'Get Price' : n === 2 ? 'Continue' : 'Confirm Booking';
    if (n === 3) renderBreakdown();
    updateGuide();
  }

  function validateStep1() {
    if (!state.pickup) return 'Please choose a pickup location.';
    if (!state.destinations.some(Boolean)) return 'Please choose at least one drop-off location.';
    if (!state.vehicleId) return 'Please choose a vehicle, or use the Vehicle Recommender.';
    if (!state.distanceKm) return 'We could not compute the distance yet. Please re-select your points.';
    return null;
  }

  async function handleNext() {
    if (state.step === 1) {
      const problem = validateStep1();
      if (problem) return toast(problem, true);
      const quote = await refreshQuote();
      if (quote) showQuote(quote);
      return;
    }
    if (state.step === 2) return goToStep(3);
    await confirmBooking();
  }

  // ------------------------------------------------------- quote modal --
  function showQuote(q) {
    $('#quoteVehicle').textContent = q.vehicle.name;
    $('#quoteAmount').textContent = peso(q.total);
    $('#quoteBody').innerHTML = `
      <div class="conf-row"><span>Pickup</span><span>${state.pickup.label}</span></div>
      ${state.destinations
        .filter(Boolean)
        .map((d, i) => `<div class="conf-row"><span>Drop-off ${i + 1}</span><span>${d.label}</span></div>`)
        .join('')}
      <div class="conf-row"><span>Distance</span><span>${q.distanceKm.toFixed(2)} km</span></div>
      <div class="conf-row"><span>Estimated duration</span><span>${q.durationMin} min</span></div>
      <div class="conf-row"><span>Capacity</span><span>up to ${q.vehicle.capacityKg.toLocaleString()} kg</span></div>
      <div class="conf-row"><span>Includes</span><span>Driver, fuel, 1 extra helper, load/unload, insurance</span></div>
      <div class="conf-row"><span>KARGADA Service Add-on</span><span>${peso(q.breakdown.kargadaServiceFee)}</span></div>
      <div class="conf-row"><span>Expense policy</span><span>Tolls and parking are reimbursed at cost with your advance approval.</span></div>`;
    openSheet($('#quoteSheet'));
  }

  // ---------------------------------------------------------- booking --
  async function confirmBooking() {
    const name = $('#senderName').value.trim();
    const phone = $('#senderPhone').value.trim();
    if (!name) return toast('Please enter the sender name.', true);
    if (!/^9\d{9}$/.test(phone.replace(/\s/g, '')))
      return toast('Enter a valid mobile number, e.g. 9171234567.', true);

    $('#nextBtn').disabled = true;
    try {
      const booking = await api('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: state.vehicleId,
          pickup: state.pickup,
          destinations: state.destinations.filter(Boolean),
          distanceKm: state.distanceKm,
          services: state.services,
          driverPreference: state.driverPreference,
          assignedDriver: $('#assignDriver').value.trim() || null,
          schedulingMode: state.schedulingMode,
          pickupAt: state.pickupAt || new Date().toISOString(),
          paymentMethod: state.paymentMethod,
          notes: $('#notes').value.trim(),
          contact: {
            name,
            phone: phone.replace(/\s/g, ''),
            company: $('#senderCompany').value.trim(),
            email: $('#senderEmail').value.trim()
          },
          recipient: {
            name: $('#recipientName').value.trim(),
            phone: $('#recipientPhone').value.trim()
          }
        })
      });

      $('#confirmBody').innerHTML = `
        <div class="conf-row"><span>Booking reference</span><span>${booking.id}</span></div>
        <div class="conf-row"><span>Invoice number</span><span>${booking.invoiceNo}</span></div>
        <div class="conf-row"><span>Vehicle</span><span>${booking.quote.vehicle.name}</span></div>
        <div class="conf-row"><span>Pickup</span><span>${booking.pickup.label}</span></div>
        <div class="conf-row"><span>Distance</span><span>${booking.quote.distanceKm.toFixed(2)} km</span></div>
        <div class="conf-row"><span>Total</span><span>${peso(booking.quote.total)}</span></div>
        <p class="muted" style="margin-top:14px">We are matching you with a driver now. You will receive an SMS once a
        driver accepts. Your invoice is ready to print or save as PDF.</p>`;
      $('#invoiceLink').href = '/invoice/' + booking.id;
      lastBooking = booking;
      closeSheet($('#quoteSheet'));
      openSheet($('#confirmSheet'));
      toast('Booking ' + booking.id + ' confirmed.');
      loadBookings();
    } catch (err) {
      toast(err.message, true);
    } finally {
      $('#nextBtn').disabled = false;
    }
  }

  // ---------------------------------------------------- live tracking --
  /**
   * Opens the 3D tracking view for a booking and plays the journey through
   * at an accelerated rate, keeping the 2D map marker in step.
   */
  function openTracking(booking) {
    const q = booking.quote;
    const vehicle = state.config.fleet.find((v) => v.id === q.vehicle.id);

    $('#trackRef').textContent = booking.id;
    $('#trackVehicle').textContent = q.vehicle.name;
    $('#trackFrom').textContent = booking.pickup.label;
    $('#trackTo').textContent = booking.destinations[booking.destinations.length - 1].label;
    $('#trackInvoice').href = '/invoice/' + booking.id;
    $('#trackRemaining').textContent = q.distanceKm.toFixed(2) + ' km';
    $('#trackCovered').textContent = '0.00 km';

    openSheet($('#trackSheet'));

    if (tracker) { tracker.dispose(); tracker = null; }

    const canvas = $('#truckCanvas');
    tracker = window.KargadaRoute3D
      ? window.KargadaRoute3D.create(canvas, { theme: currentTheme(), cameraMode: 'follow' })
      : null;

    if (tracker) {
      const geo = (state.geometry && state.geometry.length > 1)
        ? state.geometry
        : [[booking.pickup.lat, booking.pickup.lng]].concat(
            booking.destinations.map((d) => [d.lat, d.lng])
          );
      const stops = [{ index: 0, kind: 'pickup' }, { index: geo.length - 1, kind: 'drop' }];
      tracker.setRoute(geo, { stops, icon: vehicle ? vehicle.icon : 'closedvan' });
      tracker.setCameraMode('follow');
    }

    $('#trackFallback').hidden = !!tracker;
    canvas.style.display = tracker ? 'block' : 'none';

    // Replay the trip over ~2 minutes regardless of its real duration.
    const REPLAY_MS = 120000;
    const started = performance.now();
    if (trackTimer) cancelAnimationFrame(trackTimer);

    const phases = [
      [0.00, 'Driver assigned'],
      [0.04, 'Heading to pickup'],
      [0.12, 'Loading cargo'],
      [0.20, 'En route'],
      [0.88, 'Approaching drop-off'],
      [0.97, 'Unloading'],
      [1.00, 'Delivered']
    ];

    function tick(now) {
      const t = Math.min(1, (now - started) / REPLAY_MS);

      // The truck idles while loading and unloading.
      const moving = t > 0.16 && t < 0.92;
      if (tracker) {
        tracker.setSpeed(moving ? 1 : t >= 1 ? 0 : 0.08);
        // Hold at the pickup while loading, then run the route.
        const along = t <= 0.16 ? 0 : t >= 0.92 ? 1 : (t - 0.16) / 0.76;
        tracker.setProgress(along);
      }

      const covered = q.distanceKm * t;
      $('#trackBar').style.width = (t * 100).toFixed(1) + '%';
      $('#trackCovered').textContent = covered.toFixed(2) + ' km';
      $('#trackRemaining').textContent = Math.max(0, q.distanceKm - covered).toFixed(2) + ' km';

      const minsLeft = Math.round(q.durationMin * (1 - t));
      $('#trackEta').textContent = t >= 1 ? 'Delivered' : minsLeft + ' min';

      let label = phases[0][1];
      for (const [at, text] of phases) if (t >= at) label = text;
      $('#trackStatus').textContent = label;

      moveRouteMarker(t);

      if (t < 1) trackTimer = requestAnimationFrame(tick);
    }
    trackTimer = requestAnimationFrame(tick);
  }

  /** Slides a marker along the drawn route geometry at fraction t. */
  function moveRouteMarker(t) {
    if (!map || !mapStyleReady || !state.geometry || state.geometry.length < 2) return;
    const pts = state.geometry;
    const pos = Math.min(pts.length - 1, Math.max(0, t * (pts.length - 1)));
    const i = Math.floor(pos);
    const f = pos - i;
    const a = pts[i];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const lngLat = [a[1] + (b[1] - a[1]) * f, a[0] + (b[0] - a[0]) * f];

    if (!liveMarker) {
      liveMarker = new maplibregl.Marker({ element: markerEl('▲', 'live') })
        .setLngLat(lngLat)
        .addTo(map);
    } else {
      liveMarker.setLngLat(lngLat);
    }
  }

  function closeTracking() {
    if (trackTimer) { cancelAnimationFrame(trackTimer); trackTimer = null; }
    if (tracker) { tracker.dispose(); tracker = null; }
    if (liveMarker) { liveMarker.remove(); liveMarker = null; }
  }

  // ------------------------------------------------------- recommender --
  function wireRecommender() {
    $$('#weightChips .chip').forEach((c) =>
      c.addEventListener('click', () => {
        $$('#weightChips .chip').forEach((x) => x.classList.remove('active'));
        c.classList.add('active');
        state.recommender.weightKg = Number(c.dataset.w);
      })
    );
    $$('#volumeChips .chip').forEach((c) =>
      c.addEventListener('click', () => {
        $$('#volumeChips .chip').forEach((x) => x.classList.remove('active'));
        c.classList.add('active');
        state.recommender.volumeM3 = Number(c.dataset.v);
      })
    );
    $$('#specialChips .chip').forEach((c) =>
      c.addEventListener('click', () => {
        c.classList.toggle('active');
        const on = c.classList.contains('active');
        if (c.dataset.s === 'weather') state.recommender.weatherSensitive = on;
        else state.recommender.oversized = on;
      })
    );

    $('#runRecommend').addEventListener('click', async () => {
      if (!state.recommender.weightKg) return toast('Pick an approximate weight first.', true);
      try {
        const rec = await api('/api/recommend', {
          method: 'POST',
          body: JSON.stringify(state.recommender)
        });
        const v = rec.recommended;
        const est = estimateFor(v);
        $('#recResult').innerHTML = `
          <div class="rec-card">
            <div class="rec-head">${iconFor(v)}<h4>${v.name}</h4></div>
            <p>${rec.reason}</p>
            ${est ? `<p><b style="color:var(--accent);font-size:18px">${peso(est)}</b> estimated for your current route</p>` : ''}
            <button class="btn primary full" id="useRec">Use this vehicle</button>
          </div>
          ${rec.alternatives.length
            ? `<p class="muted" style="margin-top:12px">Also fits: ${rec.alternatives.map((a) => a.name).join(' · ')}</p>`
            : ''}`;
        $('#useRec').addEventListener('click', async () => {
          state.vehicleId = v.id;
          $('#vehIcon').innerHTML = iconFor(v);
          $('#vehName').textContent = v.name;
          $('#vehSub').textContent = `${v.capacityKg.toLocaleString()} kg · ${v.dimensions}`;
          closeSheet($('#recommendSheet'));
          await refreshQuote();
          updateGuide();
          toast(v.name + ' selected.');
        });
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // -------------------------------------------------------- telemetry --
  /** Great-circle distance in km between two [lat,lng] pairs. */
  function haversineKm(a, b) {
    const R = 6371, toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function bearing(a, b) {
    const toRad = (d) => (d * Math.PI) / 180;
    const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
    const x = Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
      Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
                   'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  /**
   * Splits the drawn geometry at each waypoint to give per-leg distances,
   * then derives the figures a dispatcher actually needs.
   */
  function routeTelemetry() {
    const geo = state.geometry || [];
    const dests = state.destinations.filter(Boolean);
    if (!state.pickup || !dests.length || geo.length < 2) return null;

    // Index of the geometry vertex nearest each waypoint.
    const nearest = (pt) => {
      let bi = 0, bd = Infinity;
      geo.forEach((g, i) => {
        const d = (g[0] - pt.lat) ** 2 + (g[1] - pt.lng) ** 2;
        if (d < bd) { bd = d; bi = i; }
      });
      return bi;
    };

    // Cumulative geometric length, used to apportion the routed distance.
    const cum = [0];
    for (let i = 1; i < geo.length; i++) cum.push(cum[i - 1] + haversineKm(geo[i - 1], geo[i]));
    const geoTotal = cum[cum.length - 1] || 1;
    const scale = state.distanceKm / geoTotal;   // keep legs summing to the routed total

    const marks = [0].concat(dests.map((d) => nearest(d)));
    const legs = [];
    for (let i = 1; i < marks.length; i++) {
      const from = marks[i - 1], to = Math.max(marks[i], from);
      legs.push({
        label: dests[i - 1].label,
        km: Math.max(0, (cum[to] - cum[from]) * scale)
      });
    }

    const durationMin = state.durationMin || 0;
    const avgKph = durationMin > 0 ? (state.distanceKm / (durationMin / 60)) : 0;
    const last = dests[dests.length - 1];
    const brg = bearing([state.pickup.lat, state.pickup.lng], [last.lat, last.lng]);
    const eta = new Date(Date.now() + durationMin * 60000);

    return {
      distanceKm: state.distanceKm,
      durationMin,
      avgKph,
      bearing: brg,
      compass: COMPASS[Math.round(brg / 22.5) % 16],
      legs,
      stops: dests.length,
      eta,
      vertices: geo.length
    };
  }

  /** Paints the telemetry panel beside the map. */
  function renderTelemetry() {
    const t = routeTelemetry();
    const panel = $('#telemetry');
    if (!t) { panel.hidden = true; return; }
    panel.hidden = false;

    const q = state.quote;
    const v = q ? q.vehicle : null;
    const fmt = (n, d) => Number(n).toFixed(d === undefined ? 1 : d);
    const hhmm = t.eta.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });

    const cells = [
      ['Total distance', fmt(t.distanceKm, 2), 'km', true],
      ['Transit time', String(t.durationMin), 'min'],
      ['Average speed', fmt(t.avgKph, 0), 'km/h'],
      ['Heading', fmt(t.bearing, 0) + '°', t.compass],
      ['Waypoints', String(t.stops + 1), 'nodes'],
      ['Arrival', hhmm, 'ETA']
    ];

    if (v) {
      cells.push(['Unit', v.name, '', false, true]);
      cells.push(['Rate', '₱' + v.perKm, '/km beyond ' + v.baseKm + ' km', false, true]);
      cells.push(['Chargeable', fmt(q.chargeableKm, 1), 'km']);
      cells.push(['Payload', v.capacityKg.toLocaleString(), 'kg max']);
    }

    $('#telSource').textContent = state.routeProvider === 'osrm' ? 'OSRM' : 'ESTIMATE';

    $('#telGrid').innerHTML = cells
      .map(
        ([k, val, unit, accent, full]) => `
      <div class="tel-cell${full ? ' full' : ''}">
        <span class="tel-k">${k}</span>
        <span class="tel-v${accent ? ' accent' : ''}">${val}${unit ? `<small>${unit}</small>` : ''}</span>
      </div>`
      )
      .join('');

    $('#telLegs').innerHTML = `
      <div class="tel-leg">
        <span class="tel-node">P</span>
        <span class="lbl">Origin<small>${state.pickup.label}</small></span>
        <span class="km">0.0</span>
      </div>` +
      t.legs
        .map(
          (leg, i) => `
      <div class="tel-leg">
        <span class="tel-node drop">${i + 1}</span>
        <span class="lbl">Leg ${i + 1}<small>${leg.label}</small></span>
        <span class="km">${fmt(leg.km, 1)}</span>
      </div>`
        )
        .join('');
  }

  // --------------------------------------------------------- dashboard --
  /** Aggregates the booking history into the command-deck tiles. */
  function renderDashboard(bookings) {
    const list = bookings || [];
    const totalSpend = list.reduce((t, b) => t + b.quote.total, 0);
    const totalKm = list.reduce((t, b) => t + b.quote.distanceKm, 0);
    const active = list.filter((b) => b.status === 'CONFIRMED').length;

    const tiles = [
      { label: 'Active dispatches', value: active, meta: 'Awaiting or in transit', hot: true },
      { label: 'Total shipments', value: list.length, meta: 'All time' },
      { label: 'Distance moved', value: totalKm.toFixed(0), unit: 'km', meta: 'Across all routes' },
      { label: 'Logistics spend', value: peso(totalSpend).replace('₱', ''), unit: '₱', meta: 'VAT inclusive' }
    ];

    $('#statGrid').innerHTML = tiles
      .map(
        (t) => `
      <div class="stat-tile hud-frame${t.hot ? ' hot' : ''}">
        <span class="stat-label">${t.label}</span>
        <span class="stat-value">${t.unit === '₱' ? '₱' : ''}${t.value}${
          t.unit && t.unit !== '₱' ? `<small>${t.unit}</small>` : ''
        }</span>
        <span class="stat-meta">${t.meta}</span>
      </div>`
      )
      .join('');

    // Most recent booking becomes the active shipment panel.
    const latest = list[0];
    if (latest) {
      $('#activeStatus').textContent = latest.status;
      $('#activeShipment').innerHTML = `
        <div class="route-strip">
          <span class="pin">P</span>
          <span class="leg"><b>${latest.pickup.label.split(',')[0]}</b>
            <span class="stat-meta">${latest.pickup.label}</span></span>
          <span class="arrow">→</span>
          <span class="leg"><b>${latest.destinations[0].label.split(',')[0]}</b>
            <span class="stat-meta">${latest.destinations[0].label}</span></span>
        </div>
        <div class="track-bar slim"><i style="width:18%"></i></div>
        <div class="conf-row"><span>Reference</span><span>${latest.id}</span></div>
        <div class="conf-row"><span>Vehicle</span><span>${latest.quote.vehicle.name}</span></div>
        <div class="conf-row"><span>Distance</span><span>${latest.quote.distanceKm.toFixed(2)} km</span></div>
        <div class="conf-row"><span>Total</span><span>${peso(latest.quote.total)}</span></div>
        <button class="btn primary" data-track="${latest.id}">Track in 3D</button>`;

      $('#activeShipment').querySelector('[data-track]').addEventListener('click', () => {
        openTracking(latest);
      });
    } else {
      $('#activeStatus').textContent = 'Standby';
      $('#activeShipment').innerHTML =
        '<p class="muted">No dispatches yet. Plot a route to bring the deck online.</p>';
    }

    // Fleet readiness: how often each class has been used.
    const counts = {};
    list.forEach((b) => {
      counts[b.quote.vehicle.name] = (counts[b.quote.vehicle.name] || 0) + 1;
    });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const max = top.length ? top[0][1] : 1;
    $('#readiness').innerHTML = top.length
      ? top
          .map(
            ([name, n]) => `
        <div class="ready-row">
          <span>${name}</span><span class="n">${n}×</span>
          <span class="ready-bar"><i style="width:${Math.round((n / max) * 100)}%"></i></span>
        </div>`
          )
          .join('')
      : '<p class="muted">Fleet idle. All 12 classes available for dispatch.</p>';

    $('#dashBookings').innerHTML = list.length
      ? list
          .slice(0, 6)
          .map(
            (b) => `
        <div class="dash-row">
          <span class="ref">${b.id}</span>
          <span class="path">${b.pickup.label.split(',')[0]} → ${b.destinations
              .map((d) => d.label.split(',')[0])
              .join(' → ')}</span>
          <span class="amt">${peso(b.quote.total)}</span>
          <a class="link-btn" href="/invoice/${b.id}" target="_blank" rel="noopener">Invoice</a>
        </div>`
          )
          .join('')
      : '<p class="muted">No manifest entries yet.</p>';
  }

  // ------------------------------------------------------------ pages --
  function renderFleetPage() {
    $('#fleetGrid').innerHTML = state.config.fleet
      .map(
        (v) => `
      <div class="fleet-card">
        <div class="fleet-head">
          ${iconFor(v)}
          <div>
            <div class="fleet-name">${v.name}</div>
            <div class="fleet-cap">${v.capacityKg.toLocaleString()} kg · ${v.dimensions}</div>
          </div>
        </div>
        <p class="fleet-blurb">${v.blurb}</p>
        <div class="fleet-price">
          <div>Base fare (first ${v.baseKm} km)<b>${peso(v.baseFare)}</b></div>
          <div>Per km after<b>₱${v.perKm}</b></div>
        </div>
        <div class="tags">${v.bestFor.map((t) => `<span class="tag">${t}</span>`).join('')}</div>
      </div>`
      )
      .join('');
  }

  async function loadBookings() {
    try {
      const data = await api('/api/bookings');
      renderDashboard(data.bookings);
      const list = $('#bookingsList');
      if (!data.bookings.length) {
        list.innerHTML = '<div class="empty">No bookings yet. Your confirmed bookings will appear here.</div>';
        return;
      }
      list.innerHTML = data.bookings
        .map(
          (b) => `
        <div class="booking-card">
          <div>
            <div class="booking-ref">${b.id}</div>
            <span class="badge">${b.status}</span>
          </div>
          <div class="booking-route">
            ${b.pickup.label}
            <small>→ ${b.destinations.map((d) => d.label).join(' → ')}</small>
            <small>${b.quote.vehicle.name} · ${b.quote.distanceKm.toFixed(2)} km</small>
          </div>
          <div class="booking-total">${peso(b.quote.total)}</div>
          <a class="btn secondary" href="/invoice/${b.id}" target="_blank" rel="noopener">Invoice</a>
          <button class="btn primary" data-track="${b.id}">Track</button>
        </div>`
        )
        .join('');

      list.querySelectorAll('[data-track]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const booking = data.bookings.find((b) => b.id === btn.dataset.track);
          if (booking) openTracking(booking);
        });
      });
    } catch (err) {
      /* non-fatal */
    }
  }

  // ------------------------------------------------------------ sheets --
  const openSheet = (el) => el.classList.add('open');
  const closeSheet = (el) => {
    el.classList.remove('open');
    if (el.id === 'trackSheet') closeTracking();
  };

  function wireSheets() {
    $$('.sheet-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd || e.target.hasAttribute('data-close')) closeSheet(bd);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') $$('.sheet-backdrop.open').forEach(closeSheet);
    });
  }

  // -------------------------------------------------------------- wire --
  function wireUI() {
    attachAutocomplete($('#pickupInput'), $('#pickupSuggest'), (picked) => {
      state.pickup = picked;
      refreshRoute();
    });

    $('#addStopBtn').addEventListener('click', () => {
      if (state.destinations.length >= 5) return toast('Up to 5 drop-offs per booking.', true);
      state.destinations.push(null);
      renderDestinations();
    });

    $('#locateBtn').addEventListener('click', () => {
      if (!navigator.geolocation) return toast('Location is not available on this device.', true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.pickup = {
            label: `My location (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude
          };
          $('#pickupInput').value = state.pickup.label;
          refreshRoute();
        },
        () => toast('Could not get your location. Please type the address.', true)
      );
    });

    $('#vehicleSelect').addEventListener('click', () => {
      renderVehicleTabs();
      renderVehicleSheet('All');
      openSheet($('#vehicleSheet'));
    });

    $('#recommendBtn').addEventListener('click', () => {
      $('#recResult').innerHTML = '';
      openSheet($('#recommendSheet'));
    });

    $$('[data-mode]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        $$('[data-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.schedulingMode = btn.dataset.mode;
        const picker = $('#pickupAt');
        if (state.schedulingMode === 'schedule') {
          picker.style.display = 'block';
          if (!picker.value) {
            const d = new Date(Date.now() + 2 * 3600 * 1000);
            d.setMinutes(0, 0, 0);
            picker.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
          }
          state.pickupAt = new Date(picker.value).toISOString();
        } else {
          picker.style.display = 'none';
          state.pickupAt = new Date(Date.now() + 30 * 60000).toISOString();
        }
        await refreshQuote();
      })
    );

    $('#pickupAt').addEventListener('change', async (e) => {
      state.pickupAt = new Date(e.target.value).toISOString();
      await refreshQuote();
    });

    $$('[data-pay]').forEach((btn) =>
      btn.addEventListener('click', () => {
        $$('[data-pay]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.paymentMethod = btn.dataset.pay;
      })
    );

    $('#nextBtn').addEventListener('click', handleNext);
    $('#backBtn').addEventListener('click', () => goToStep(Math.max(1, state.step - 1)));
    $('#proceedBtn').addEventListener('click', () => {
      closeSheet($('#quoteSheet'));
      goToStep(2);
    });

    $$('.step').forEach((s) =>
      s.addEventListener('click', () => {
        const target = Number(s.dataset.step);
        if (target > 1 && validateStep1()) return toast(validateStep1(), true);
        goToStep(target);
      })
    );

    const showView = (name) => {
      $$('.nav-link').forEach((l) => l.classList.toggle('active', l.dataset.view === name));
      $$('.view').forEach((v) => v.classList.remove('active'));
      const target = $('#view-' + name);
      if (target) target.classList.add('active');
      if (name === 'bookings' || name === 'dash') loadBookings();
      if (name === 'book') {
        if (map && map.resize) setTimeout(() => map.resize(), 60);
        if (route3d) setTimeout(() => route3d.resize(), 60);
      }
    };

    $$('.nav-link').forEach((link) =>
      link.addEventListener('click', () => showView(link.dataset.view))
    );

    $('#dashNewBooking').addEventListener('click', () => showView('book'));
    $$('[data-view-jump]').forEach((b) =>
      b.addEventListener('click', () => showView(b.dataset.viewJump))
    );

    $$('.map-mode').forEach((btn) =>
      btn.addEventListener('click', () => {
        const wrap = document.querySelector('.map-wrap');
        const mode = btn.dataset.mapmode;
        $$('.map-mode').forEach((b) => b.classList.toggle('active', b === btn));
        wrap.classList.toggle('mode-3d', mode === '3d');
        wrap.classList.toggle('mode-2d', mode === '2d');
        if (mode === '2d' && map && map.resize) setTimeout(() => map.resize(), 50);
        if (mode === '3d' && route3d) route3d.resize();
      })
    );

    $('#themeToggle').addEventListener('click', () => {
      setTheme(currentTheme() === 'light' ? 'dark' : 'light');
    });

    $('#trackBtn').addEventListener('click', () => {
      if (!lastBooking) return;
      closeSheet($('#confirmSheet'));
      openTracking(lastBooking);
    });

    $('#guideToggle').addEventListener('click', () => {
      const g = $('#guide');
      g.classList.toggle('collapsed');
      $('#guideToggle').textContent = g.classList.contains('collapsed') ? '+' : '−';
    });

    wireSheets();
    wireRecommender();
  }

  // -------------------------------------------------------------- boot --
  async function boot() {
    try {
      state.config = await api('/api/config');
    } catch (err) {
      return toast('Could not reach the KARGADA service.', true);
    }

    // Services that ship switched on by default.
    state.services = state.config.services.filter((s) => s.included).map((s) => s.id);
    state.pickupAt = new Date(Date.now() + 30 * 60000).toISOString();

    initMap();
    renderDestinations();
    renderServices();
    renderDriverPrefs();
    renderFleetPage();
    if (window.KargadaShowcase) {
      window.KargadaShowcase.render($('#showcaseBody'), state.config.fleet);
    }
    renderBreakdown();
    wireUI();
    updateGuide();
    loadBookings();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
