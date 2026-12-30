/* ===================================================================
   KARGADA — booking app
   One screen: addresses and vehicle on the left, a 2D map with pickup
   and drop-off pins joined by the route line on the right.
   =================================================================== */
(function () {
  'use strict';

  // ------------------------------------------------------------- state --
  const state = {
    couponMode: 'auto',
    config: null,
    step: 1,
    pickup: null,            // { label, lat, lng }
    destinations: [null],    // at least one slot
    vehicleId: null,
    services: [],
    driverPreference: 'all',
    schedulingMode: 'quick',   // quick | schedule | fullday
    quickOption: 0,            // 0 = ASAP, else hours from now
    schedAt: null,             // chosen Schedule time (ms)
    fullDayAt: null,           // chosen Full Day start (ms)
    pickupProblem: null,       // server said the pick-up time isn't available
    pickupAt: null,
    paymentMethod: 'bank',
    distanceKm: 0,
    durationMin: 0,
    geometry: null,          // [[lat, lng], ...]
    routeProvider: null,
    quote: null,
    quotation: null,         // saved quotation { id, ... }
    step: 1,
    maxStep: 1,              // furthest step unlocked (2 needs Continue to extras)
    bookedSig: null,         // route + vehicle that Continue to extras was pressed for
    rates: {},               // live per-vehicle fares { vehicleId: { amount, distanceKm } }
    rateSource: 'kargada',
    recommender: { weightKg: null, volumeM3: null, weatherSensitive: false, oversized: false }
  };

  const BRAND = '#1f51ff';
  const MAX_STOPS = 5;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const peso = (n) =>
    '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const short = (label) => String(label || '').split(',')[0];

  const iconFor = (v) => (window.KARGADA_ICONS && window.KARGADA_ICONS[v.icon]) || '';
  /** 3D vehicle on its road; falls back to the line icon. */
  // KARGADA's own vehicle pictures (public/img/vehicles); drawn art is the fallback.
  const VEH_IMG = ['sedan', 'mpv_suv', 'light_van', 'small_pickup', 'l300_van', 'closed_van_4w', 'closed_van_6w',
    'open_truck_10', 'open_truck_21', 'fwd_truck_6w', 'wing_van_32', 'wing_van_40'];
  const VEH_BY_ICON = { sedan: 'sedan', suv: 'mpv_suv', van: 'light_van', pickup: 'small_pickup', l300: 'l300_van',
    closedvan: 'closed_van_4w', opentruck: 'open_truck_10', fwd: 'fwd_truck_6w', wingvan: 'wing_van_32' };
  const vehImg = (v) => {
    // Interisland-only vehicles borrow a picture: the 21ft Wing Van uses the Isuzu Forward wing-van photo.
    const VEH_ALIAS = { wing_van_21: 'fwd_truck_6w' };
    const id = VEH_IMG.includes(v.id) ? v.id : (VEH_ALIAS[v.id] || VEH_BY_ICON[v.icon]);
    if (!id) return null;
    const alt = v.name ? esc(v.name) : '';
    return `<img class="v3 v3-img" src="/img/vehicles/${id}.webp" srcset="/img/vehicles/${id}.webp 480w, /img/vehicles/${id}@2x.webp 960w" sizes="(max-width: 860px) 160px, 240px" alt="${alt}" loading="lazy" decoding="async" draggable="false">`;
  };
  const art3d = (v) => vehImg(v) || (window.KARGADA_VEH3D ? window.KARGADA_VEH3D.render(v.icon) : iconFor(v));

  const vehicleById = (id) => state.config.fleet.find((v) => v.id === id);

  function toast(message, isError) {
    const el = $('#toast');
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.className = 'toast'), 3400);
  }

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    if (res.status === 401) {
      location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash);
      throw new Error('Please log in.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed (' + res.status + ')'), { status: res.status, data });
    return data;
  }

  // --------------------------------------------------------------- map --
  const hasMapLib = () => typeof maplibregl !== 'undefined';

  function styleUrl() {
    const cfg = (state.config && state.config.map) || {};
    return cfg.styleLight || (window.KG_MAP ? window.KG_MAP.style() : 'https://tiles.openfreemap.org/styles/positron');
  }

  /** A teardrop pin. Pickup is the brand colour; drop-offs are dark and numbered. */
  function pinEl(kind, label) {
    const el = document.createElement('div');
    el.className = 'pin pin-' + kind;
    el.innerHTML =
      '<svg viewBox="0 0 32 42" aria-hidden="true">' +
      '<path d="M16 41c-1-1.6-14-15.6-14-25.2C2 7.7 8.3 1.5 16 1.5S30 7.7 30 15.8C30 25.4 17 39.4 16 41z"/>' +
      '</svg><span>' + esc(label) + '</span>';
    return el;
  }

  function vanEl() {
    const el = document.createElement('div');
    el.className = 'live-dot';
    return el;
  }

  /** Adds the route source and its two line layers (white casing + brand line). */
  function addRouteLayers(m, id) {
    m.addSource(id, { type: 'geojson', data: lineFeature([]) });
    m.addLayer({
      id: id + '-casing', type: 'line', source: id,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 9 }
    });
    m.addLayer({
      id: id + '-line', type: 'line', source: id,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': BRAND, 'line-width': 5 }
    });
  }

  const lineFeature = (coords) => ({
    type: 'Feature', properties: {},
    geometry: { type: 'LineString', coordinates: coords }
  });

  function fitTo(m, coords, padding) {
    if (!coords.length) return;
    if (coords.length === 1) {
      m.easeTo({ center: coords[0], zoom: 13.5, duration: 600 });
      return;
    }
    const b = coords.reduce((acc, c) => acc.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
    m.fitBounds(b, { padding, maxZoom: 14, duration: 700 });
  }

  let map = null;
  let mapReady = false;
  let markers = [];

  function mapUnavailable(el, reason) {
    el.innerHTML = '<div class="map-offline">' + reason + '<br>Booking and pricing still work.</div>';
  }

  /**
   * Creates a MapLibre map, or returns null if the browser can't draw one
   * (for example when WebGL is disabled or blocked). A map failure must never
   * stop the rest of the page from working.
   */
  function createMap(container, options) {
    const el = typeof container === 'string' ? document.getElementById(container) : container;
    if (!hasMapLib()) {
      mapUnavailable(el, 'The map could not load on this network.');
      return null;
    }
    if (maplibregl.supported && !maplibregl.supported({ failIfMajorPerformanceCaveat: false })) {
      mapUnavailable(el, 'This browser has graphics (WebGL) turned off, so the map can\'t be shown.');
      return null;
    }
    try {
      const m = new maplibregl.Map({ container: el, style: styleUrl(), attributionControl: { compact: true },
        pitch: window.KG_MAP ? window.KG_MAP.PITCH : 0, maxPitch: 70, ...options });
      return window.KG_MAP && !(window.maplibregl && window.maplibregl.google) ? window.KG_MAP.enhance(m) : m;
    } catch (err) {
      console.error('[kargada] map failed to start', err);
      mapUnavailable(el, 'The map couldn\'t start in this browser. Restarting the browser usually fixes it.');
      return null;
    }
  }

  function initMap() {
    map = createMap('map', { center: [121.0, 14.6], zoom: 10 });
    if (!map) return;
    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-right');
    map.on('load', () => {
      addRouteLayers(map, 'route');
      mapReady = true;
      drawMap();
    });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => map.resize()).observe($('#map'));
    }
  }

  /** Mapping padding leaves room for the floating route chip on top. */
  const mapPadding = () => ({ top: 80, bottom: 60, left: 60, right: 60 });

  function drawMap() {
    // Phones: the map only takes space once there is something to show on it.
    const vb = document.getElementById('view-book');
    if (vb) vb.classList.toggle('has-points', !!(state.pickup || state.destinations.some(Boolean)));
    if (!map || !mapReady) return;

    markers.forEach((m) => m.remove());
    markers = [];

    const points = [];
    if (state.pickup) {
      points.push([state.pickup.lng, state.pickup.lat]);
      markers.push(
        draggable(new maplibregl.Marker({ element: pinEl('pickup', ''), anchor: 'bottom', draggable: true })
          .setLngLat([state.pickup.lng, state.pickup.lat])
          .setPopup(new maplibregl.Popup({ offset: 36, closeButton: false }).setText(state.pickup.label)), -1)
          .addTo(map)
      );
    }
    const multi = state.destinations.length > 1;
    state.destinations.forEach((d, i) => {
      if (!d) return;
      points.push([d.lng, d.lat]);
      markers.push(
        draggable(new maplibregl.Marker({ element: pinEl('drop', multi ? String(i + 1) : ''), anchor: 'bottom', draggable: true })
          .setLngLat([d.lng, d.lat])
          .setPopup(new maplibregl.Popup({ offset: 36, closeButton: false }).setText(d.label)), i)
          .addTo(map)
      );
    });

    const coords = (state.geometry || []).map((g) => [g[1], g[0]]);
    map.getSource('route').setData(lineFeature(coords.length > 1 ? coords : []));

    // After a pin is dragged, keep the user's zoom instead of jumping out to the whole route.
    if (keepView) keepView = false;
    else fitTo(map, coords.length > 1 ? coords : points, mapPadding());
    $('#pinHint').hidden = !points.length;
  }

  /** Wrong spot? Drag the pin: we look up the address there and re-price the route. */
  let keepView = false;
  function draggable(marker, index) {
    marker.on('dragstart', () => { marker.getElement().classList.add('dragging'); if (marker.getPopup()) marker.getPopup().remove(); });
    marker.on('dragend', async () => {
      marker.getElement().classList.remove('dragging');
      const { lat, lng } = marker.getLngLat();
      const input = index < 0 ? $('#pickupInput') : document.querySelectorAll('#destinations .stop-input')[index];
      const old = index < 0 ? state.pickup : state.destinations[index];
      const point = { ...old, lat, lng, label: 'Pinned location (' + lat.toFixed(5) + ', ' + lng.toFixed(5) + ')', name: 'Pinned location', pinned: true };
      try {
        const r = await api('/api/reverse?lat=' + lat + '&lng=' + lng);
        point.label = r.label; point.name = r.name;
      } catch (err) {
        if (/outside/.test(err.message)) { toast(err.message, true); drawMap(); return; }
      }
      if (index < 0) state.pickup = point; else state.destinations[index] = point;
      if (!/^Pinned location/.test(point.label)) places.remember(point);
      if (input) input.value = point.label;
      keepView = true;
      toast((index < 0 ? 'Pick-up' : 'Drop-off') + ' pin moved — price updated.');
      refreshRoute();
    });
    return marker;
  }

  function updateRouteChip() {
    const chip = $('#routeChip');
    if (!state.distanceKm) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.textContent =
      state.distanceKm.toFixed(1) + ' km · about ' + state.durationMin + ' min' +
      (state.routeProvider === 'estimate' ? ' (estimated)' : '');
  }

  // --------------------------------------------------- recent places --
  // Places this customer used before, so they can pick them again in one tap.
  // Kept in this browser only (per account) plus the places on their past
  // orders; nothing new is sent to the server. "Clear" removes them.
  const places = {
    MAX: 15,
    key: () => 'kargada.places.v1.' + ((state.user && state.user.id) || 'guest'),
    load() {
      try { return JSON.parse(localStorage.getItem(this.key()) || '[]').filter((p) => p && p.label && isFinite(p.lat)); }
      catch (e) { return []; }
    },
    save(list) {
      try { localStorage.setItem(this.key(), JSON.stringify(list.slice(0, this.MAX))); } catch (e) { /* storage off */ }
    },
    same: (a, b) => a.label === b.label || (Math.abs(a.lat - b.lat) < 0.0003 && Math.abs(a.lng - b.lng) < 0.0003),
    remember(p) {
      if (!p || !p.label || !isFinite(p.lat) || !isFinite(p.lng) || /^My location \(/.test(p.label)) return;
      const item = { label: p.label, name: p.name || p.label.split(',')[0], region: p.region || '', lat: p.lat, lng: p.lng, usedAt: Date.now() };
      this.save([item, ...this.load().filter((x) => !this.same(x, item))]);
    },
    forget(i) { const l = this.load(); l.splice(i, 1); this.save(l); },
    clear() { this.save([]); this.fromOrdersList = []; },
    fromOrdersList: [],
    /** Pick-ups and drop-offs from the customer's past orders (lower priority). */
    fromOrders(bookings) {
      const seen = [];
      (bookings || []).forEach((b) => [b.pickup, ...(b.destinations || [])].forEach((p) => {
        if (p && p.label && isFinite(p.lat) && !seen.some((x) => this.same(x, p))) {
          seen.push({ label: p.label, name: p.name || p.label.split(',')[0], lat: p.lat, lng: p.lng, past: true });
        }
      }));
      this.fromOrdersList = seen.slice(0, this.MAX);
    },
    /** Saved places first, then past-order places, de-duplicated; filtered by the typed words. */
    list(q) {
      const mine = this.load();
      const all = [...mine, ...this.fromOrdersList.filter((p) => !mine.some((x) => this.same(x, p)))];
      const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter((p) => words.every((w) => p.label.toLowerCase().includes(w)));
    }
  };

  // ----------------------------------------------------- autocomplete --
  const ICON_PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

  const ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
  const ICON_MAP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg>';

  /**
   * Address box with suggestions. `opts.locate` / `opts.pin` add the
   * "Current location" row and the "Pin your address on map" button.
   */
  function attachAutocomplete(input, box, onPick, opts = {}) {
    let timer = null;
    let results = [];
    let resultsFor = '';             // the text those results were looked up for
    let dirty = false;               // typed since the last pick
    let seq = 0;                     // ignore answers that arrive after a newer keystroke
    const close = () => box.classList.remove('open');
    const isAddress = (r) => r && !r.recent && (Number.isFinite(Number(r.lat)) || r.source === 'google');
    const G = () => window.KG_GMAPS && window.KG_GMAPS.on && window.KG_GMAPS.suggest;

    async function pick(r, note) {
      if (r.source === 'google' && !Number.isFinite(Number(r.lat))) {
        try { r = await window.KG_GMAPS.resolve(r); }
        catch (e) { toast('Couldn’t get that place from Google. Try again or pin it on the map.', true); return; }
      }
      const picked = { label: r.label, name: r.name, region: r.region, lat: r.lat, lng: r.lng, source: r.source };
      input.value = picked.label;
      dirty = false;
      close();
      if (r.source !== 'google') places.remember(picked);     // Google's coordinates aren't kept in "recent places"
      onPick(picked);
      if (note) toast('Using “' + (picked.name || picked.label) + '” — check the pin on the map.');
    }
    /** Our free search first; Google adds shops and businesses (skipped when the
     *  text is plainly a barangay/town we already know, to save Google searches). */
    async function lookup(q) {
      const ref = state.pickup && input.id !== 'pickupInput' ? state.pickup : null;
      const near = ref ? '&lat=' + ref.lat + '&lng=' + ref.lng : '';
      const data = await api('/api/geocode?q=' + encodeURIComponent(q) + near);
      const ours = data.results || [];
      if (!G() || q.length < 3) return ours;
      const head = q.split(',')[0].trim().toLowerCase();
      const knownArea = ours[0] && ours[0].source === 'psgc' && ours[0].name.toLowerCase().startsWith(head) && q.split(/\s+/).length <= 3;
      if (knownArea) return ours;
      let g = [];
      try { g = await window.KG_GMAPS.suggest(q, ref || state.pickup); } catch (e) { return ours; }   // quota reached / offline
      if (!g.length) return ours;
      const official = ours.filter((r) => r.source === 'psgc' && !g.some((x) => x.name.toLowerCase() === r.name.toLowerCase()));
      return [...g, ...official.slice(0, 3)];
    }
    /** Typed but not chosen → use the best match (Enter, or leaving the box). */
    async function commitTyped(note) {
      const q = input.value.trim();
      if (!dirty || q.length < 2) return;
      let top = resultsFor === q ? results.find((r) => isAddress(r) || r.recent) : null;
      if (!top) {
        try { const found = await lookup(q); if (input.value.trim() !== q || !dirty) return; top = found[0]; }
        catch (e) { return; }
      }
      if (top) pick(top, note);
      else toast('We couldn’t find “' + q + '”. Choose a place from the list or pin it on the map.', true);
    }

    const row = (r, i) => `<button type="button" class="suggestion${r.recent ? ' recent' : ''}" data-i="${i}">
        ${r.recent ? ICON_CLOCK : ICON_PIN}
        <span><b>${esc(r.name)}</b><small>${esc(r.recent ? r.label : (r.source === 'psgc' || r.source === 'google') ? r.region : r.label)}</small></span>
        ${r.recent && r.saved ? `<span class="forget" data-forget="${r.savedIndex}" title="Remove from recent places" role="button">✕</span>` : ''}
      </button>`;

    /** Recent places when the box is empty (or matching ones while typing). */
    function recentFor(q) {
      const mine = places.load();
      return places.list(q).slice(0, q ? 3 : 8).map((p) => {
        const savedIndex = mine.findIndex((x) => places.same(x, p));
        return { ...p, recent: true, saved: savedIndex >= 0, savedIndex };
      });
    }

    const locateRow = () => (opts.locate ? `<button type="button" class="suggestion locate-row" data-act="locate">
        ${ICON_LOCATE}<span><b>Current location</b><small>Use where you are now (GPS)</small></span></button>` : '');
    const pinFoot = () => (opts.pin ? `<div class="suggest-foot"><b>Don't see your address?</b>
        <button type="button" class="pin-map-btn" data-act="pin">${ICON_MAP} Pin your address on map</button></div>` : '');

    function showRecent() {
      if (input.value.trim().length >= 2) return;
      results = recentFor('');
      if (!results.length && !opts.locate && !opts.pin) return close();
      box.innerHTML = locateRow() +
        (results.length ? '<div class="suggest-head">Recent places<button type="button" class="suggest-clear" data-clear>Clear</button></div>' + results.map(row).join('') : '') +
        pinFoot();
      box.classList.add('open');
    }
    input.addEventListener('focus', showRecent);
    input.addEventListener('click', showRecent);

    input.addEventListener('input', () => {
      const q = input.value.trim();
      dirty = true;
      clearTimeout(timer);
      if (q.length < 2) { showRecent(); return; }
      timer = setTimeout(async () => {
        try {
          // Bias to the pick-up (or the user's area) so nearby barangays come first.
          const mine = ++seq;
          const found = await lookup(q);
          if (mine !== seq) return;
          const recent = recentFor(q);
          results = [...recent, ...found.filter((r) => !recent.some((p) => places.same(p, r)))];
          resultsFor = q;
          if (!results.length) {
            box.innerHTML = '<div class="suggest-empty">No match yet — try the store or landmark name with the town, e.g. “WalterMart San Jose”.</div>' + pinFoot();
            box.classList.add('open');
            return;
          }
          box.innerHTML = results.map(row).join('') +
            (results.some((r) => r.source === 'google') ? '<div class="suggest-google">Powered by Google</div>' : '') + pinFoot();
          box.classList.add('open');
        } catch (err) {
          close();
        }
      }, 250);
    });

    // mousedown fires before blur, so the pick lands before the list closes.
    box.addEventListener('mousedown', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        e.preventDefault();
        close(); input.blur();
        if (act.dataset.act === 'locate') opts.locate();
        else opts.pin();
        return;
      }
      if (e.target.closest('[data-clear]')) {
        e.preventDefault();
        places.clear(); close(); toast('Recent places cleared.');
        return;
      }
      const forget = e.target.closest('[data-forget]');
      if (forget) {
        e.preventDefault();
        places.forget(Number(forget.dataset.forget));
        input.value.trim().length >= 2 ? input.dispatchEvent(new Event('input')) : showRecent();
        return;
      }
      const el = e.target.closest('.suggestion');
      if (!el) return;
      e.preventDefault();
      pick(results[Number(el.dataset.i)]);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(timer);
      commitTyped(false);
    });
    // Leaving the box with a typed address that wasn't chosen: use the best match,
    // so the price always follows what the box shows.
    input.addEventListener('blur', () => setTimeout(() => { close(); if (dirty) commitTyped(true); }, 200));
  }

  /**
   * Fill a pick-up or drop-off from the phone's GPS. `apply(spot)` stores the
   * point and returns a check that it is still the current one (so a late
   * address lookup never overwrites a newer choice).
   */
  function useMyLocation(btn, input, apply) {
    if (!navigator.geolocation) return toast('Location is not available on this device.', true);
    btn.disabled = true;
    toast('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        const spot = {
          label: `My location (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude
        };
        const stillCurrent = apply(spot);
        input.value = spot.label;
        refreshRoute();
        // Swap the coordinates for a readable address (the route doesn't change).
        api('/api/reverse?lat=' + spot.lat + '&lng=' + spot.lng).then((r) => {
          if (!stillCurrent()) return;
          spot.label = r.label; spot.name = r.name;
          if (document.body.contains(input)) input.value = r.label;
          places.remember(spot);
        }).catch(() => {});
      },
      (err) => {
        btn.disabled = false;
        const why = {
          1: 'Location access is blocked. Allow it in your browser’s site settings, or type the address.',
          2: 'Your location isn’t available right now. Please type the address.',
          3: 'Finding your location took too long. Try again or type the address.'
        }[err && err.code];
        toast(why || 'Could not get your location. Please type the address.', true);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  // ------------------------------------------------- pin on the map --
  let pinMap = null, pinDone = null, pinSeq = 0, pinSpot = null;

  /** Full-screen map with a fixed centre pin; drag the map, then confirm. */
  function openPinMap(title, start, onDone) {
    pinDone = onDone; pinSpot = null;
    $('#pinTitle').textContent = title;
    $('#pinAddr').textContent = 'Move the map to put the pin on your exact spot';
    $('#pinConfirm').disabled = true;
    openModal($('#pinSheet'));
    const centre = start ? [start.lng, start.lat] : map ? map.getCenter().toArray() : [121.0, 14.6];
    const zoom = start ? 17 : 13;
    if (!pinMap) {
      pinMap = createMap('pinMap', { center: centre, zoom });
      if (!pinMap) { closeModal($('#pinSheet')); return toast('The map could not load here. Please type the address.', true); }
      pinMap.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-right');
      pinMap.on('movestart', () => $('#pinSheet').classList.add('moving'));
      pinMap.on('moveend', () => { $('#pinSheet').classList.remove('moving'); lookUpPin(); });
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => pinMap.resize()).observe($('#pinMap'));
    } else {
      setTimeout(() => { pinMap.resize(); pinMap.jumpTo({ center: centre, zoom }); lookUpPin(); }, 30);
    }
  }

  function lookUpPin() {
    const c = pinMap.getCenter();
    const mine = ++pinSeq;
    const lat = +c.lat.toFixed(6), lng = +c.lng.toFixed(6);
    pinSpot = { label: `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`, lat, lng, pinned: true };
    $('#pinAddr').textContent = 'Finding the address…';
    $('#pinConfirm').disabled = false;
    api('/api/reverse?lat=' + lat + '&lng=' + lng).then((r) => {
      if (mine !== pinSeq) return;
      pinSpot.label = r.label; pinSpot.name = r.name;
      $('#pinAddr').textContent = r.label;
    }).catch(() => { if (mine === pinSeq) $('#pinAddr').textContent = pinSpot.label; });
  }

  function wirePinMap() {
    $('#pinConfirm').addEventListener('click', () => {
      if (!pinSpot || !pinDone) return;
      const spot = { ...pinSpot };
      closeModal($('#pinSheet'));
      places.remember(spot);
      pinDone(spot);
    });
    $('#pinLocate').addEventListener('click', () => {
      if (!navigator.geolocation || !pinMap) return;
      navigator.geolocation.getCurrentPosition((pos) => pinMap.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 17 }),
        () => toast('Could not get your location.', true), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
  }

  /** Location options for an address box: GPS and pin-on-map, both feeding `set(spot)`. */
  function spotOptions(input, btn, title, current, set) {
    const put = (spot) => { set(spot); input.value = spot.label; };
    return {
      locate: () => useMyLocation(btn || input, input, (spot) => { set(spot); return () => current() === spot; }),
      pin: () => openPinMap(title, current() || null, (spot) => { put(spot); refreshRoute(); })
    };
  }

  const LOCATE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';

  // ------------------------------------------------------- destinations --
  function renderDestinations() {
    const wrap = $('#destinations');
    wrap.innerHTML = '';
    const multi = state.destinations.length > 1;

    state.destinations.forEach((dest, i) => {
      const row = document.createElement('div');
      row.className = 'stop-row';
      row.innerHTML = `
        <span class="stop-dot drop" aria-hidden="true">${multi ? i + 1 : ''}</span>
        <div class="autocomplete">
          <input type="text" class="stop-input" placeholder="${multi ? 'Stop ' + (i + 1) : 'Drop-off location'}"
            autocomplete="off" aria-label="Drop-off location ${i + 1}">
          <div class="suggestions"></div>
        </div>
        <button class="icon-btn locate-drop" type="button" title="Use my current location" aria-label="Use my current location for drop-off ${i + 1}">${LOCATE_SVG}</button>
        ${multi ? '<button class="icon-btn remove" title="Remove stop" aria-label="Remove stop">✕</button>' : ''}`;

      const input = $('input', row);
      if (dest) input.value = dest.label;

      attachAutocomplete(input, $('.suggestions', row), (picked) => {
        state.destinations[i] = picked;
        refreshRoute();
      }, spotOptions(input, $('.locate-drop', row), multi ? 'Pin stop ' + (i + 1) : 'Pin your drop-off', () => state.destinations[i], (spot) => {
        const prev = state.destinations[i];
        state.destinations[i] = prev ? Object.assign(spot, { details: prev.details, contactName: prev.contactName, contactPhone: prev.contactPhone }) : spot;
      }));

      // Editing the address drops the old point at once, so no price for the old place stays on screen.
      input.addEventListener('input', () => {
        const d = state.destinations[i];
        if (d && input.value !== d.label) { state.destinations[i] = null; refreshRoute(); }
      });

      $('.locate-drop', row).addEventListener('click', (e) => {
        useMyLocation(e.currentTarget, input, (spot) => {
          const prev = state.destinations[i];
          state.destinations[i] = prev ? Object.assign(spot, { details: prev.details, contactName: prev.contactName, contactPhone: prev.contactPhone }) : spot;
          return () => state.destinations[i] === spot;
        });
      });

      const removeBtn = $('.remove', row);
      if (removeBtn) {
        removeBtn.addEventListener('click', () => {
          state.destinations.splice(i, 1);
          renderDestinations();
          refreshRoute();
        });
      }
      wrap.appendChild(row);
    });

    $('#addStopBtn').hidden = state.destinations.length >= MAX_STOPS;
  }

  // -------------------------------------------------------- route calc --
  let routeSeq = 0;

  async function refreshRoute() {
    const seq = ++routeSeq;
    const points = [state.pickup, ...state.destinations].filter(Boolean);

    if (!state.pickup || !state.destinations.some(Boolean)) {
      state.distanceKm = 0;
      state.durationMin = 0;
      state.geometry = null;
      state.quote = null;
      state.rates = {};
      drawMap();
      updateRouteChip();
      updateFooter();
      renderVehicles();
      return;
    }

    drawMap();   // pins first, line once the route returns

    try {
      const data = await api('/api/route', { method: 'POST', body: JSON.stringify({ points }) });
      if (seq !== routeSeq) return;   // a newer edit superseded this lookup
      state.distanceKm = data.distanceKm;
      state.durationMin = data.durationMin;
      state.geometry = data.geometry;
      state.routeProvider = data.provider;
    } catch (err) {
      if (seq !== routeSeq) return;
      toast('Could not calculate the route. Please re-select your points.', true);
      return;
    }

    drawMap();
    updateRouteChip();
    renderVehicles();
    await Promise.all([refreshRates(), refreshQuote()]);
  }

  // ---------------------------------------------------------- quoting --
  const routePoints = () => [state.pickup, ...state.destinations].filter(Boolean);

  /** Fields every server-side price needs. */
  const pricingBody = () => ({
    points: routePoints(),
    distanceKm: state.distanceKm,
    stops: state.destinations.filter(Boolean).length,
    services: state.services,
    driverPreference: state.driverPreference,
    schedulingMode: state.schedulingMode,
    quickOption: state.schedulingMode === 'quick' ? state.quickOption : undefined,
    pickupAt: currentPickupIso()
  });

  /** Live fares for every vehicle (Transportify when configured). */
  async function refreshRates() {
    if (!state.distanceKm) { state.rates = {}; return; }
    try {
      const data = await api('/api/rates', { method: 'POST', body: JSON.stringify(pricingBody()) });
      state.rates = data.rates || {};
      state.rateSource = data.source;
    } catch (err) {
      state.rates = {};
    }
    renderVehicles();
  }

  async function refreshQuote() {
    if (!state.vehicleId || !state.distanceKm) {
      state.quote = null;
      updateFooter();
      return null;
    }
    try {
      const res = await api('/api/quote', {
        method: 'POST',
        body: JSON.stringify({ vehicleId: state.vehicleId, ...pricingBody(), coupon: couponWanted() })
      });
      const v = res.voucher; delete res.voucher;
      state.quote = res;
      if (v) setBookCoupon(v.coupon, v.coupon ? null : (state.couponMode === 'manual' && v.error ? 'manual' : null), v.error);
      state.pickupProblem = null;
      state.ackTotal = null;                       // a fresh quote replaces any acknowledged change
      const pc = document.getElementById('priceChange'); if (pc) pc.hidden = true;
    } catch (err) {
      state.quote = null;
      if (err.data && err.data.pickupError) state.pickupProblem = err.message;   // shown under the Next button
      else toast(err.message, true);
    }
    updateFooter();
    renderTimeMode();
    if (state.step === 3) renderBreakdown();
    return state.quote;
  }

  function updateFooter() {
    $('#priceAmount').textContent = state.quote ? peso(couponTotal(state.quote.total)) : '₱0.00';
    let meta;
    if (!state.distanceKm) meta = 'Set a route to see the price';
    else if (!state.vehicleId) meta = state.distanceKm.toFixed(1) + ' km · choose a vehicle';
    else meta = (state.quote ? state.quote.distanceKm : state.distanceKm).toFixed(1) + ' km · ' + vatNote() +
      (state.coupon && state.quote ? (couponOff(state.quote.total, state.coupon) ? ' · ' + couponName(state.coupon) + ' voucher applied' : ' · voucher needs ' + peso(state.coupon.minSpend) + ' minimum') : '');
    $('#priceKm').textContent = meta;
    refreshSteps();
  }

  /** Client-side estimate for the vehicle list; the server quote is the real price. */
  function estimateFor(v) {
    if (!state.distanceKm) return null;
    const mult = state.schedulingMode === 'fullday' ? fullDayCfg().multiplier : 1;   // Full Day: × standard fare
    const live = state.rates[v.id];
    if (live) return live.amount * mult + state.config.kargadaServiceFee;
    const extra = Math.max(0, state.distanceKm - v.baseKm) * v.perKm;
    return (v.baseFare + extra) * mult + state.config.kargadaServiceFee;
  }

  // --------------------------------------------------------- vehicles --
  /** "Wing Van 32ft (12 tons)" → "Wing Van 32ft"; the card label leads with the payload. */
  const cardName = (v) => v.name.replace(/\s*\([^)]*\)/g, '').trim();

  /** Legal cargo limits for a vehicle (Anti-Overloading Act RA 8794, LTO rules, prohibited goods). */
  function cargoLimits(v) {
    const truck = v.capacityKg > 1000;
    return {
      short: `Max ${v.capacityKg.toLocaleString()} kg · no dangerous or prohibited cargo`,
      full: `Load no more than ${v.capacityKg.toLocaleString()} kg within ${v.dimensions}. ` +
        'Overloading is illegal under the Anti-Overloading Act (RA 8794) and LTO rules' +
        (truck ? ', including the 13,500 kg per-axle limit' : '') +
        '; the driver may refuse an overloaded or unsafe load, and fines from false declarations are for the shipper. ' +
        'Not allowed: explosives, fireworks, firearms/ammunition, LPG and fuels, flammable, toxic or corrosive chemicals, ' +
        'illegal drugs, cash/valuables, and live animals or wildlife without permits. No passengers in the cargo area.'
    };
  }

  function renderVehicles() {
    const list = $('#vehicleList');
    const keep = list.scrollLeft;
    const selIdx = state.config.fleet.findIndex((v) => v.id === state.vehicleId);
    const showAll = state.vehAll || selIdx >= 6;
    list.classList.toggle('show-all', showAll);
    const more = $('#vehMore');
    if (more) { more.hidden = state.config.fleet.length <= 6; more.innerHTML = showAll ? 'Show fewer <span aria-hidden="true">⌃</span>' : 'See all ' + state.config.fleet.length + ' vehicles <span aria-hidden="true">⌄</span>'; }
    list.innerHTML = state.config.fleet
      .map((v, idx) => {
        const est = estimateFor(v);
        const on = v.id === state.vehicleId;
        return `
        <button class="vcard${on ? ' selected' : ''}${idx >= 6 ? ' extra' : ''}" data-id="${v.id}" role="option" aria-selected="${on}">
          <span class="vcard-art">${art3d(v)}</span>
          <span class="vcard-name">${esc(cardName(v))}</span>
          <span class="vcard-cap">Up to ${v.capacityKg >= 1000 ? (v.capacityKg / 1000).toLocaleString() + (v.capacityKg === 1000 ? ' ton' : ' tons') : v.capacityKg.toLocaleString() + ' kg'}</span>
          <span class="vcard-price">${est ? peso(est) : 'from ' + peso(v.baseFare)}</span>
        </button>`;
      })
      .join('');
    list.scrollLeft = keep;
    updateVehNav();

    const v = state.vehicleId && vehicleById(state.vehicleId);
    const box = $('#vehicleDetail');
    box.hidden = !v;
    if (v) {
      const est = estimateFor(v);
      box.innerHTML = `
        <div class="vd-head">
          <b>${esc(v.name)}</b>
          <span>${est ? peso(est) : 'from ' + peso(v.baseFare)}${state.rateSource === 'transportify' && state.rates[v.id] ? '<small>Transportify rate</small>' : ''}</span>
        </div>
        <div class="vd-specs">Up to ${v.capacityKg.toLocaleString()} kg · ${esc(v.dimensions)}</div>
        <p>${esc(v.blurb)}</p>
        <details class="vd-limits">
          <summary><span class="warn-ic" aria-hidden="true">!</span> ${esc(cargoLimits(v).short)}</summary>
          <p>${esc(cargoLimits(v).full)} <a href="/terms-of-carriage" target="_blank" rel="noopener">Terms of Carriage</a></p>
        </details>`;
    }
  }

  function updateVehNav() {
    const s = $('#vehicleList');
    $('#vehPrev').hidden = s.scrollLeft < 8;
    $('#vehNext').hidden = s.scrollLeft + s.clientWidth > s.scrollWidth - 8;
  }

  async function selectVehicle(id) {
    state.vehicleId = id;
    // A truck can't do "Pickup in 2 hours": fall back to ASAP and say so.
    if (state.schedulingMode === 'quick' && state.quickOption && state.quickOption < leadHoursFor(id)) {
      toast(`Pickup in ${state.quickOption} hours isn't available for this truck — set to ASAP. Trucks need about ${leadHoursFor(id)} hours.`);
      state.quickOption = 0;
    }
    renderVehicles();
    renderTimeMode();
    await refreshQuote();
  }

  // --------------------------------------------------------- services --
  function renderServices() {
    $('#serviceList').innerHTML = state.config.services
      .map((s) => {
        const on = state.services.includes(s.id);
        return `
        <label class="svc${s.locked ? ' locked' : ''}">
          <input type="checkbox" data-id="${s.id}" ${on ? 'checked' : ''} ${s.locked ? 'disabled' : ''}>
          <span class="check" aria-hidden="true"></span>
          <span class="svc-info">
            <span class="svc-name">${esc(s.name)}</span>
            <span class="svc-note">${esc(s.note)}</span>
          </span>
          <span class="svc-price">${s.price ? peso(s.price) : 'Free'}</span>
        </label>`;
      })
      .join('');
  }

  function renderDriverPrefs() {
    $('#driverPrefs').innerHTML = state.config.driverPreferences
      .map((p) =>
        `<button class="seg${p.id === state.driverPreference ? ' active' : ''}" data-pref="${p.id}"
           title="${esc(p.fee ? peso(p.fee) : p.note)}">${esc(p.name)}</button>`)
      .join('');
  }

  // ------------------------------------------------- pick-up time modes --
  // All times are Philippine time (UTC+8, no daylight saving).
  const PH_OFF = 8 * 3600e3;
  const ph = (ms) => { const d = new Date(ms + PH_OFF); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() }; };
  const phMs = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m, d, h, mi) - PH_OFF;
  const dayKey = (p) => p.y * 10000 + p.m * 100 + p.d;
  const schedCfg = () => (state.config && state.config.schedule) || { quickOptions: [0, 2, 4, 6, 9], slotMinutes: 30, daysAhead: 30, quickVehicles: [], fullDay: { hours: 10, multiplier: 4 } };
  const fullDayCfg = () => schedCfg().fullDay;
  const leadHoursFor = (id) => (!id || schedCfg().quickVehicles.includes(id) ? 1 : 4);
  const SLOT = () => schedCfg().slotMinutes * 60e3;
  /** Earliest bookable slot for the chosen vehicle (now + lead time, rounded up to the slot). */
  const earliestMs = (id = state.vehicleId) => Math.ceil((Date.now() + leadHoursFor(id) * 3600e3) / SLOT()) * SLOT();
  const latestMs = () => Date.now() + schedCfg().daysAhead * 86400e3;
  const quickMs = (opt) => (opt ? Math.ceil((Date.now() + opt * 3600e3) / 300e3) * 300e3 : Date.now());
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
  /** "Today, 1:30 PM" · "Tomorrow, 1:00 AM" · "Sat, Dec 12, 9:00 AM" */
  function fmtWhen(ms) {
    const t = ph(ms), now = ph(Date.now());
    const diff = Math.round((phMs(t.y, t.m, t.d) - phMs(now.y, now.m, now.d)) / 86400e3);
    const day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
      : new Date(ms).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric' });
    return day + ', ' + fmtTime(ms);
  }
  /** Full Day end, read-only: start + configured hours. Time only on the same day, date + time if it crosses midnight. */
  const fullDayEnd = (start) => start + fullDayCfg().hours * 3600e3;
  function fmtEnd(start, end = fullDayEnd(start)) {
    const a = ph(start), b = ph(end);
    if (dayKey(a) === dayKey(b)) return fmtTime(end);
    return new Date(end).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + fmtTime(end);
  }
  function currentPickupMs() {
    if (state.schedulingMode === 'schedule') return state.schedAt;
    if (state.schedulingMode === 'fullday') return state.fullDayAt;
    return quickMs(state.quickOption);
  }
  const currentPickupIso = () => { const ms = currentPickupMs(); return new Date(ms || Date.now()).toISOString(); };
  function pickupText() {
    if (state.schedulingMode === 'fullday') return state.fullDayAt ? 'Full Day ' + fmtWhen(state.fullDayAt) + ' – ' + fmtEnd(state.fullDayAt) + ' (' + fullDayCfg().hours + ' h)' : 'Full Day';
    if (state.schedulingMode === 'schedule') return state.schedAt ? fmtWhen(state.schedAt) : 'Schedule';
    return state.quickOption ? fmtWhen(quickMs(state.quickOption)) + ' (in ' + state.quickOption + ' h)' : 'ASAP';
  }

  /** The three mode buttons, the summary line and the Full Day fare note. */
  function renderTimeMode() {
    const mode = state.schedulingMode;
    $$('[data-tmode]').forEach((b) => { const on = b.dataset.tmode === mode; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); });
    const lead = leadHoursFor(state.vehicleId);
    let label = 'Pick-up', when, sub;
    if (mode === 'quick') {
      if (state.quickOption) { when = 'Pickup in ' + state.quickOption + ' hours'; sub = fmtWhen(quickMs(state.quickOption)); }
      else { when = 'ASAP'; sub = lead === 1 ? 'Driver at pick-up in about an hour' : 'Trucks reach the pick-up in about 4 hours'; }
    } else if (mode === 'schedule') {
      label = 'Scheduled'; when = state.schedAt ? fmtWhen(state.schedAt) : 'Choose date & time'; sub = '';
    } else {
      const fd = fullDayCfg();
      label = 'Full Day'; when = state.fullDayAt ? fmtWhen(state.fullDayAt) : 'Choose date & start time';
      sub = state.fullDayAt ? 'Ends ' + fmtEnd(state.fullDayAt) + ' · ' + fd.hours + ' hours' : fd.hours + ' hours from your start time';
    }
    $('#tsLabel').textContent = label; $('#tsWhen').textContent = when; $('#tsSub').textContent = sub || '';
    $('#timeSummary').classList.toggle('has-problem', !!state.pickupProblem);
    const note = $('#fullDayNote');
    const q = state.quote;
    if (mode === 'fullday' && q && q.fullDay) {
      note.hidden = false;
      note.innerHTML = `<div class="fd-row"><span>Full Day fare <small>${q.fullDay.multiplier} × ${peso(q.fullDay.standardFare)} standard fare · ${q.fullDay.hours} hours</small></span><b>${peso(q.fullDay.fare)}</b></div>
        <div class="fd-row fd-total"><span>Total</span><b>${peso(couponTotal(q.total))}</b></div>`;
    } else note.hidden = true;
  }

  // Quick: one tap picks an option.
  function openQuick() {
    const lead = leadHoursFor(state.vehicleId);
    $('#quickList').innerHTML = schedCfg().quickOptions.map((h) => {
      const off = h && h < lead;
      const on = state.schedulingMode === 'quick' && state.quickOption === h;
      const name = h ? 'Pickup in ' + h + ' hours' : 'ASAP — now';
      const sub = off ? 'Not available for trucks (needs about ' + lead + ' hours)' : h ? fmtWhen(quickMs(h)) : (lead === 1 ? 'Driver at pick-up in about an hour' : 'Earliest truck pick-up in about 4 hours');
      return `<label class="quick-opt${on ? ' on' : ''}${off ? ' off' : ''}">
        <input type="radio" name="quickOpt" value="${h}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>
        <span class="qo-text"><b>${name}</b><small>${esc(sub)}</small></span><span class="radio" aria-hidden="true"></span></label>`;
    }).join('');
    $('#quickHelp').textContent = 'Times are Philippine time and are set when you book.';
    openModal($('#quickSheet'));
    const first = $('#quickList input:checked') || $('#quickList input:not(:disabled)'); if (first) first.focus();
  }

  // Schedule / Full Day: calendar + 30-minute slots. Nothing changes until Confirm.
  const pk = { kind: 'schedule', y: 0, m: 0, sel: null };
  function openPicker(kind) {
    pk.kind = kind;
    const cur = kind === 'fullday' ? state.fullDayAt : state.schedAt;
    const min = earliestMs();
    pk.sel = cur && cur >= min && cur <= latestMs() ? cur : null;
    const show = ph(pk.sel || min);
    pk.y = show.y; pk.m = show.m; pk.day = pk.sel ? dayKey(ph(pk.sel)) : dayKey(ph(min));
    const fd = fullDayCfg();
    $('#timeEyebrow').textContent = kind === 'fullday' ? 'Full Day' : 'Schedule';
    $('#timeTitle').textContent = kind === 'fullday' ? 'Choose pick-up date & start time' : 'Choose pick-up date & time';
    $('#timeNote').hidden = kind !== 'fullday';
    $('#timeNote').innerHTML = `<b>Full Day</b> books the vehicle for exactly <b>${fd.hours} hours</b> from the start time you pick — the end time is set for you. The fare is ${fd.multiplier} × the standard transport fare.`;
    drawPicker();
    openModal($('#timeSheet'));
  }
  function drawPicker() {
    const min = earliestMs(), max = latestMs();
    const minDay = dayKey(ph(min)), maxDay = dayKey(ph(max)), today = dayKey(ph(Date.now()));
    $('#calMonth').textContent = new Date(Date.UTC(pk.y, pk.m, 1)).toLocaleDateString('en-PH', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    $('#calPrev').disabled = pk.y * 12 + pk.m <= ph(min).y * 12 + ph(min).m;
    $('#calNext').disabled = pk.y * 12 + pk.m >= ph(max).y * 12 + ph(max).m;
    const first = new Date(Date.UTC(pk.y, pk.m, 1)).getUTCDay();
    const days = new Date(Date.UTC(pk.y, pk.m + 1, 0)).getUTCDate();
    let html = '';
    for (let i = 0; i < first; i++) html += '<span class="cal-pad"></span>';
    for (let d = 1; d <= days; d++) {
      const k = pk.y * 10000 + pk.m * 100 + d;
      const off = k < minDay || k > maxDay;
      html += `<button type="button" class="cal-day${k === pk.day ? ' sel' : ''}${k === today ? ' today' : ''}" data-day="${d}" ${off ? 'disabled aria-disabled="true"' : ''} aria-pressed="${k === pk.day}" aria-label="${new Date(Date.UTC(pk.y, pk.m, d)).toLocaleDateString('en-PH', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })}${off ? ' (unavailable)' : ''}">${d}</button>`;
    }
    $('#calGrid').innerHTML = html;
    // Time slots for the selected day.
    const y = Math.floor(pk.day / 10000), m = Math.floor(pk.day / 100) % 100, d = pk.day % 100;
    $('#slotDay').textContent = new Date(Date.UTC(y, m, d)).toLocaleDateString('en-PH', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
    const step = schedCfg().slotMinutes;
    let slots = '', avail = 0;
    for (let mins = 0; mins < 1440; mins += step) {
      const ms = phMs(y, m, d, Math.floor(mins / 60), mins % 60);
      const off = ms < min || ms > max || (pk.kind === 'fullday' && fullDayEnd(ms) > max);
      if (!off) avail += 1;
      slots += `<button type="button" class="slot${ms === pk.sel ? ' sel' : ''}" data-ms="${ms}" role="option" aria-selected="${ms === pk.sel}" ${off ? 'disabled aria-disabled="true"' : ''}>${fmtTime(ms)}</button>`;
    }
    $('#slotGrid').innerHTML = slots;
    $('#slotHint').textContent = dayKey(ph(min)) === pk.day ? 'Earliest ' + fmtTime(min) + (leadHoursFor(state.vehicleId) > 1 ? ' (trucks need 4 hours)' : '') : '';
    if (!avail) $('#slotHint').textContent = 'No times left on this day.';
    const fd = fullDayCfg();
    $('#timePreview').innerHTML = pk.kind === 'fullday'
      ? `<span class="fd-window"><span class="fdw-cell"><small>Starts</small><b>${pk.sel ? fmtWhen(pk.sel) : 'Choose a time'}</b></span>
         <span class="fdw-cell ro" aria-readonly="true"><small>Ends (${fd.hours} h, automatic)</small><b id="fdEnd">${pk.sel ? fmtEnd(pk.sel) : '—'}</b></span></span>`
      : (pk.sel ? `Pick-up <b>${fmtWhen(pk.sel)}</b>` : 'Choose a time.');
    $('#timeConfirm').disabled = !pk.sel;
    const sel = $('#slotGrid .slot.sel') || $('#slotGrid .slot:not(:disabled)');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }
  function wireTimeModes() {
    $$('[data-tmode]').forEach((b) => b.addEventListener('click', () => {
      const m = b.dataset.tmode;
      if (m === 'quick') openQuick(); else openPicker(m);
    }));
    $('#timeSummary').addEventListener('click', () => (state.schedulingMode === 'quick' ? openQuick() : openPicker(state.schedulingMode)));
    $('#quickList').addEventListener('change', async (e) => {
      if (e.target.name !== 'quickOpt') return;
      state.schedulingMode = 'quick'; state.quickOption = Number(e.target.value);
      closeModal($('#quickSheet'));
      await afterTimeChange();
    });
    $('#calPrev').addEventListener('click', () => { pk.m -= 1; if (pk.m < 0) { pk.m = 11; pk.y -= 1; } drawPicker(); });
    $('#calNext').addEventListener('click', () => { pk.m += 1; if (pk.m > 11) { pk.m = 0; pk.y += 1; } drawPicker(); });
    $('#calGrid').addEventListener('click', (e) => {
      const b = e.target.closest('.cal-day'); if (!b || b.disabled) return;
      const d = Number(b.dataset.day);
      pk.day = pk.y * 10000 + pk.m * 100 + d;
      // Keep the same clock time on the new day when it's available; otherwise the first free slot.
      const min = earliestMs(), max = latestMs();
      let next = null;
      const okAt = (ms) => ms >= min && ms <= max && !(pk.kind === 'fullday' && fullDayEnd(ms) > max);
      if (pk.sel) { const t = ph(pk.sel); const ms = phMs(pk.y, pk.m, d, t.h, t.mi); if (okAt(ms)) next = ms; }
      if (next == null) {
        for (let mins = 0; mins < 1440; mins += schedCfg().slotMinutes) { const ms = phMs(pk.y, pk.m, d, Math.floor(mins / 60), mins % 60); if (okAt(ms)) { next = ms; break; } }
      }
      pk.sel = next;
      drawPicker();
    });
    $('#slotGrid').addEventListener('click', (e) => {
      const b = e.target.closest('.slot'); if (!b || b.disabled) return;
      pk.sel = Number(b.dataset.ms); drawPicker();
    });
    $('#timeCancel').addEventListener('click', () => closeModal($('#timeSheet')));   // previous selection untouched
    $('#timeConfirm').addEventListener('click', async () => {
      if (!pk.sel || pk.sel < earliestMs()) { drawPicker(); return toast('That time just became unavailable. Please choose another.', true); }
      if (pk.kind === 'fullday') state.fullDayAt = pk.sel; else state.schedAt = pk.sel;
      state.schedulingMode = pk.kind;
      closeModal($('#timeSheet'));
      await afterTimeChange();
    });
    // Keep "Today, 11:30 AM" style labels current.
    setInterval(() => { if (state.schedulingMode === 'quick') renderTimeMode(); }, 60000);
    renderTimeMode();
  }
  async function afterTimeChange() {
    state.pickupProblem = null;
    renderTimeMode();
    renderVehicles();
    await Promise.all([refreshRates(), refreshQuote()]);
    if (state.step > 1) renderSummary();
  }

  // ------------------------------------------------------------- steps --
  function validateStep1() {
    if (!state.pickup) return 'Please set a pick-up location.';
    if (!state.destinations.some(Boolean)) return 'Please set a drop-off location.';
    if (state.destinations.some((d) => !d)) return 'Fill in or remove the empty stop.';
    if (!state.distanceKm) return 'Still calculating the route. Try again in a moment.';
    if (!state.vehicleId) return 'Please choose a vehicle.';
    if (state.schedulingMode === 'schedule' && !state.schedAt) return 'Choose a pick-up date and time.';
    if (state.schedulingMode === 'fullday' && !state.fullDayAt) return 'Choose the Full Day pick-up date and start time.';
    if (state.pickupProblem) return state.pickupProblem;
    return null;
  }

  // ------------------------------------------------------- step flow --
  // 1 Route & vehicle → (quotation + Continue to extras) → 2 Extras → 3 Details & payment.
  // Each step's button only unlocks once that step's requirements are met.
  const STEP_BUTTON = { 1: 'Next', 2: 'Continue', 3: 'Book now' };

  /** Normalise a PH mobile to 9XXXXXXXXX ('' if invalid). */
  function phMobile(v) {
    const d = String(v || '').replace(/\D/g, '');
    const m = d.match(/^(?:63|0)?(9\d{9})$/);
    return m ? m[1] : '';
  }

  const routeSig = () => JSON.stringify([
    state.pickup && [state.pickup.lat, state.pickup.lng],
    state.destinations.map((d) => d && [d.lat, d.lng]),
    state.vehicleId, state.schedulingMode, state.pickupAt
  ]);

  function stepProblem(n) {
    if (n === 1) return validateStep1();
    if (n === 2) {
      if (state.driverPreference === 'assign' && !$('#assignDriver').value.trim()) return 'Enter the driver name or ID you want.';
      return null;
    }
    if (!$('#senderName').value.trim()) return 'Enter your full name.';
    if (!phMobile($('#senderPhone').value)) return 'Enter a valid mobile number, e.g. 917 123 4567.';
    const badStop = stopContactProblem();
    if (badStop) return badStop;
    const email = $('#senderEmail').value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Check your email address.';
    if (!consentGiven($('#quoteConsent'))) return 'Agree to the Terms of Carriage and Privacy Notice.';
    return null;
  }

  /** Enable/disable the step button, show what's missing, and update the stepper. */
  function refreshSteps() {
    // Changing the route or vehicle after Continue to extras needs a fresh quotation.
    if (state.step === 1 && state.bookedSig && routeSig() !== state.bookedSig) { state.maxStep = 1; state.bookedSig = null; }
    const problem = stepProblem(state.step);
    const btn = $('#nextBtn');
    // On the last step Book now stays tappable: a tap with something missing takes the
    // customer to the field that needs attention instead of doing nothing.
    const cc = state.step === 3 && problem ? stopContactCheck() : null;
    // A missing or invalid recipient keeps Book now disabled (the hint says why);
    // other contact issues leave it tappable so a tap leads to the field.
    const contactIssue = cc && cc.msg === problem && !cc.recipient;
    if (!btn.dataset.busy) btn.disabled = Boolean(problem) && !contactIssue;
    btn.classList.toggle('needs-fix', Boolean(contactIssue));
    btn.setAttribute('aria-describedby', 'nextHint');
    $('#nextHint').textContent = problem || '';
    $$('#stepper .step').forEach((el) => {
      const n = Number(el.dataset.step);
      const open = n <= state.maxStep && n !== state.step;
      el.classList.toggle('current', n === state.step);
      el.classList.toggle('done', n < state.step || (n <= state.maxStep && n !== state.step && !stepProblem(n)));
      el.classList.toggle('locked', n > state.maxStep);
      el.disabled = !open;
      el.setAttribute('aria-current', n === state.step ? 'step' : 'false');
      el.title = n > state.maxStep ? (n === 2 ? 'Choose your route and vehicle, then press Continue to extras' : 'Finish the extras first') : '';
    });
    $$('#stepper .step-bar').forEach((bar, i) => bar.classList.toggle('filled', i + 1 < state.maxStep || i + 1 < state.step));
  }

  function goToStep(n) {
    const prev = state.step;
    state.step = n;
    state.maxStep = Math.max(state.maxStep, n);
    const vb = document.getElementById('view-book'); if (vb) vb.dataset.step = String(n);
    $$('.pane').forEach((p) => {
      const on = Number(p.dataset.pane) === n;
      p.classList.toggle('active', on);
      p.classList.remove('slide-next', 'slide-prev');
      if (on && prev !== n) { void p.offsetWidth; p.classList.add(n > prev ? 'slide-next' : 'slide-prev'); }
    });
    $('#nextBtn').textContent = STEP_BUTTON[n];
    $('.panel-scroll').scrollTop = 0;
    if (n > 1) renderSummary();
    if (n === 3) renderBreakdown();
    refreshSteps();
  }

  async function handleNext() {
    const problem = stepProblem(state.step);
    if (problem) {
      const c = state.step === 3 && stopContactCheck();
      if (c && c.msg === problem) showContactError(c);
      return toast(problem, true);
    }
    if (state.step === 1) return showQuotation();
    if (state.step === 2) return goToStep(3);
    return placeOrder();
  }

  /** Saves a quotation on the server and shows it with Continue to extras. */
  async function showQuotation() {
    const btn = $('#nextBtn');
    btn.disabled = true; btn.dataset.busy = '1';
    try {
      const qt = await api('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({ vehicleId: state.vehicleId, ...pricingBody(), coupon: couponWanted() })
      });
      state.quotation = qt;
      state.quote = qt.fullQuote || qt.quote;
      setBookCoupon(qt.coupon, qt.coupon ? (state.couponMode === 'manual' ? 'manual' : 'auto') : null, qt.couponError);
      updateFooter();

      const q = qt.fullQuote || qt.quote;   // full price; dq below has the voucher
      const v = vehicleById(state.vehicleId);
      const dests = qt.destinations;
      const valid = new Date(qt.validUntil).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
      $('#quoteTitle').textContent = 'Your ' + q.vehicle.name + ' price';
      const dq = qt.quote;   // with the voucher (if any) — what the customer pays
      $('#quoteAmount').innerHTML = dq.discount ? `${peso(dq.total)} <s class="quote-was">${peso(q.total)}</s>` : peso(q.total);
      $('#quoteNote').textContent = vatNote() + ' · ' + qt.id + ' · valid until ' + valid;
      $('#quoteVehicle').innerHTML = art3d(v);
      $('#quoteBody').innerHTML = `
        <div class="kv"><span>Pick-up</span><span>${esc(qt.pickup.label)}</span></div>
        ${dests.map((d, i) => `<div class="kv"><span>${dests.length > 1 ? 'Stop ' + (i + 1) : 'Drop-off'}</span><span>${esc(d.label)}</span></div>`).join('')}
        <div class="kv"><span>Pick-up time</span><span>${esc(pickupText())}${q.fullDay ? `<small>${q.fullDay.hours}-hour Full Day · ${q.fullDay.multiplier} × ${peso(q.fullDay.standardFare)} standard fare</small>` : ''}</span></div>
        <div class="kv"><span>Distance</span><span>${q.distanceKm.toFixed(1)} km</span></div>
        <div class="kv"><span>Est. duration</span><span>${q.durationMin} min</span></div>
        <div class="kv"><span>Price</span><span>${peso(q.total)}</span></div>
        ${dq.discount ? `<div class="kv discount"><span>Voucher ${esc(dq.discount.code)} — ${esc(couponName(dq.discount))}<small>Applied automatically · change it on the last step</small></span><span>−${peso(dq.discount.amount)}</span></div>
        <div class="kv total"><span>You pay</span><span>${peso(dq.total)}</span></div>` : ''}
        <div class="kv"><span>Regular includes</span><span>${esc(q.includes || 'Driver, fuel, one extra helper, load/unload, insurance')}</span></div>
        <div class="kv"><span>Expense</span><span>${esc(q.expense || 'Your driver must receive your advance approval to reimburse tolls and parking.')}</span></div>
        ${q.available ? `<div class="kv"><span>Available</span><span>${esc(q.available)}</span></div>` : ''}
        ${q.rateSource === 'transportify' ? '<p class="muted small">Transport fare based on the live Transportify rate for this route.</p>' : ''}`;
      $('#quoteDocLink').href = '/quotation/' + encodeURIComponent(qt.id);
      openModal($('#quoteSheet'));
    } catch (err) {
      toast(err.message, true);
    } finally {
      delete btn.dataset.busy;
      refreshSteps();
    }
  }

  function renderSummary() {
    const v = vehicleById(state.vehicleId);
    const dests = state.destinations.filter(Boolean);
    const when = pickupText();

    const html = `
      <div class="sum-stop"><span class="stop-dot pickup"></span><span>${esc(state.pickup.label)}</span></div>
      ${dests.map((d, i) => `
        <div class="sum-stop"><span class="stop-dot drop">${dests.length > 1 ? i + 1 : ''}</span><span>${esc(d.label)}</span></div>`).join('')}
      <div class="sum-meta">
        <span>${esc(v.name)}</span><span>${state.distanceKm.toFixed(1)} km</span><span>${esc(when)}</span>
      </div>`;
    $$('[data-trip-summary]').forEach((el) => { el.innerHTML = html; });
    renderStopContacts();
  }

  // ---------------------------------------------- contacts at each stop --
  /** The pick-up and every drop-off, in order. Contacts live on the place objects. */
  const withContact = (p) => p && ({ ...p,
    details: String(p.details || '').trim(),
    contactName: String(p.contactName || '').trim(),
    contactPhone: phMobile(p.contactPhone || '') || String(p.contactPhone || '').trim() });
  const allStops = () => [state.pickup, ...state.destinations.filter(Boolean)].filter(Boolean);
  const me = () => ({ name: $('#senderName').value.trim(), phone: phMobile($('#senderPhone').value) || '' });

  function renderStopContacts() {
    const box = $('#stopContacts');
    if (!box) return;
    const stops = allStops();
    if (state.payer == null || state.payer >= stops.length) state.payer = 0;
    // First time at step 3: the pick-up contact defaults to the person booking.
    if (stops[0] && stops[0].contactName == null && stops[0].contactPhone == null) {
      const m = me(); stops[0].contactName = m.name; stops[0].contactPhone = m.phone; lastMe = m;
    }
    const multi = stops.length > 2;
    box.innerHTML = stops.map((p, i) => `
      <div class="sc" data-stop="${i}">
        <div class="sc-head">
          <span class="sc-badge ${i ? 'to' : 'fr'}">${i ? (multi ? 'TO ' + i : 'TO') : 'FR'}</span>
          <span class="sc-addr">${esc(p.label)}</span>
        </div>
        <div class="sc-body">
          <input type="text" class="input" data-f="details" maxlength="200" placeholder="Location details — floor, unit, gate, landmark" value="${esc(p.details || '')}">
          <div class="sc-quick">
            <button type="button" class="chip-btn" data-addme>＋ Add me</button>
            ${i ? '<button type="button" class="chip-btn" data-same-as-pickup>Same as pick-up</button>' : ''}
          </div>
          <p class="sc-req" hidden>Required — this person pays KARGADA</p>
          <input type="text" class="input" data-f="contactName" maxlength="120" autocomplete="name" aria-label="${i ? 'Drop-off' : 'Pick-up'} contact name" placeholder="${i ? 'Recipient name' : 'Contact name at pick-up'}" value="${esc(p.contactName || '')}">
          <p class="sc-err" id="scErrN${i}" data-for="contactName" role="alert" hidden></p>
          <div class="phone-row"><span class="cc">+63</span>
            <input type="tel" class="input" data-f="contactPhone" maxlength="13" inputmode="tel" autocomplete="tel-national" aria-label="${i ? 'Drop-off' : 'Pick-up'} contact phone" placeholder="Phone number" value="${esc(p.contactPhone || '')}"></div>
          <p class="sc-err" id="scErrP${i}" data-for="contactPhone" role="alert" hidden></p>
          <label class="payer${state.payer === i ? ' on' : ''}">
            <input type="radio" name="payer" value="${i}" ${state.payer === i ? 'checked' : ''}>
            <span class="radio" aria-hidden="true"></span> Responsible for payment
          </label>
        </div>
      </div>`).join('');
    applyPayerRequired();
  }

  /** Keep the pick-up contact in step with "Your contact" until the customer edits it. */
  let lastMe = null;
  function syncPickupContact() {
    const p = state.pickup; if (!p) return;
    const m = me();
    if (lastMe && (p.contactName || '') === lastMe.name && (p.contactPhone || '') === lastMe.phone) { p.contactName = m.name; p.contactPhone = m.phone; renderStopContacts(); }
    lastMe = m;
  }

  /**
   * Contact checks for step 3. The person marked "Responsible for payment" must
   * have a name and a valid phone; other contacts are optional, but a phone that
   * is filled in must be valid. Returns { msg, stop, field } or null.
   */
  function stopContactCheck() {
    const stops = allStops();
    // Every drop-off needs a recipient name and a valid phone, whoever pays.
    // Book now stays disabled until these are right (recipient: true).
    for (let k = 1; k < stops.length; k++) {
      const d = stops[k];
      const noName = !String(d.contactName || '').trim();
      if (noName || !phMobile(d.contactPhone || '')) {
        const which = stops.length > 2 ? ` for drop-off ${k}` : '';
        return { msg: `Enter the recipient's name and a valid phone number${which} to continue.`, stop: k, field: noName ? 'contactName' : 'contactPhone', recipient: true };
      }
    }
    const i = state.payer || 0;
    const p = stops[i];
    if (p) {
      if (!String(p.contactName || '').trim()) return { msg: 'Enter the payer\'s name.', stop: i, field: 'contactName' };
      if (!phMobile(p.contactPhone || '')) return { msg: 'Enter a valid phone number for the payer.', stop: i, field: 'contactPhone' };
    }
    for (let k = 0; k < stops.length; k++) {
      const ph = String(stops[k].contactPhone || '').trim();
      if (ph && !phMobile(ph)) {
        return { msg: k ? `Check the phone number for drop-off ${stops.length > 2 ? k : ''}`.trim() + '.' : 'Check the pick-up contact\'s phone number.', stop: k, field: 'contactPhone' };
      }
    }
    return null;
  }
  const stopContactProblem = () => { const c = stopContactCheck(); return c ? c.msg : null; };

  /** Mark the payer's name and phone as required (other contacts keep what they typed). */
  function applyPayerRequired() {
    $$('#stopContacts .sc').forEach((row) => {
      const on = Number(row.dataset.stop) === (state.payer || 0);
      const drop = Number(row.dataset.stop) > 0;      // recipients are always required
      row.classList.toggle('is-payer', on);
      row.classList.toggle('is-recipient', drop);
      $$('[data-f="contactName"], [data-f="contactPhone"]', row).forEach((inp) => {
        inp.required = on || drop;
        inp.setAttribute('aria-required', String(on || drop));
        if (!on && !drop) { inp.removeAttribute('aria-invalid'); inp.classList.remove('invalid'); }
      });
      const n = $('[data-f="contactName"]', row), ph = $('[data-f="contactPhone"]', row);
      n.placeholder = on ? "Payer's name (required)" : (drop ? 'Recipient name (required)' : 'Contact name at pick-up');
      ph.placeholder = on || drop ? 'Mobile number (required)' : 'Phone number';
      const hint = $('.sc-req', row);
      if (hint) { hint.hidden = !on && !drop; hint.textContent = on ? 'Required — this person pays KARGADA' : 'Required — the driver calls this person at drop-off'; }
      if (!on && !drop) $$('.sc-err', row).forEach((e) => { e.hidden = true; });
    });
  }

  /** Show which field needs attention: scroll to it, focus it, say what's wrong. */
  function showContactError(c) {
    const row = $(`#stopContacts .sc[data-stop="${c.stop}"]`); if (!row) return;
    const inp = $(`[data-f="${c.field}"]`, row);
    const err = $(`.sc-err[data-for="${c.field}"]`, row);
    if (inp) {
      inp.setAttribute('aria-invalid', 'true'); inp.classList.add('invalid');
      if (err) { err.textContent = c.msg; err.hidden = false; inp.setAttribute('aria-describedby', err.id); }
      inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => inp.focus({ preventScroll: true }), 250);
    }
  }
  /** As the customer fixes a field, clear its error. */
  function clearFixedErrors() {
    const c = stopContactCheck();
    $$('#stopContacts [aria-invalid="true"]').forEach((inp) => {
      const row = inp.closest('.sc');
      if (!c || Number(row.dataset.stop) !== c.stop || inp.dataset.f !== c.field) {
        inp.removeAttribute('aria-invalid'); inp.classList.remove('invalid');
        const err = $(`.sc-err[data-for="${inp.dataset.f}"]`, row); if (err) err.hidden = true;
      }
    });
  }

  function wireStopContacts() {
    const box = $('#stopContacts');
    box.addEventListener('input', (e) => {
      const f = e.target.dataset.f; if (!f) return;
      const i = Number(e.target.closest('[data-stop]').dataset.stop);
      const p = allStops()[i]; if (!p) return;
      p[f] = e.target.value;
      clearFixedErrors();
      refreshSteps();
    });
    box.addEventListener('change', (e) => {
      if (e.target.name !== 'payer') return;
      state.payer = Number(e.target.value);
      $$('.payer', box).forEach((l) => l.classList.toggle('on', l.contains(e.target)));
      applyPayerRequired();   // the requirement moves; everyone's details stay
      refreshSteps();
    });
    box.addEventListener('click', (e) => {
      const row = e.target.closest('[data-stop]'); if (!row) return;
      const p = allStops()[Number(row.dataset.stop)]; if (!p) return;
      let src = null;
      if (e.target.closest('[data-addme]')) { src = me(); if (!src.name && !src.phone) return toast('Fill in Your contact first.', true); }
      if (e.target.closest('[data-same-as-pickup]')) { const pk = allStops()[0]; src = { name: pk.contactName || '', phone: pk.contactPhone || '' }; }
      if (!src) return;
      p.contactName = src.name; p.contactPhone = src.phone;
      $('[data-f="contactName"]', row).value = src.name;
      $('[data-f="contactPhone"]', row).value = src.phone;
      clearFixedErrors();       // filled by Add me / Same as pick-up: checked exactly like typing
      refreshSteps();
    });
  }

  function renderBreakdown() {
    const el = $('#breakdown');
    const q = state.quote;
    if (!q) { el.innerHTML = '<p class="muted">Choose a route and vehicle to see the price.</p>'; return; }
    const b = q.breakdown;
    const row = (label, amount) => `<div class="kv"><span>${esc(label)}</span><span>${peso(amount)}</span></div>`;
    // Render straight from the quote's line items so it always matches the invoice.
    const rows = q.lines.map((l) => row(l.label, l.amount));
    q.services.filter((s) => s.price === 0).forEach((s) =>
      rows.push(`<div class="kv"><span>${esc(s.name)}</span><span class="free">Free</span></div>`));
    const total = couponTotal(b.total);
    if (state.coupon && total < b.total) rows.push(`<div class="kv discount"><span>Voucher ${esc(state.coupon.code)} — ${esc(couponName(state.coupon))}</span><span>−${peso(r2(b.total - total))}</span></div>`);
    else if (state.coupon) rows.push(`<div class="kv discount"><span>Voucher ${esc(state.coupon.code)} needs a minimum spend of ${peso(state.coupon.minSpend)}</span><span>—</span></div>`);
    const vatable = r2(total / 1.12);
    rows.push(`<div class="kv total"><span>Total</span><span>${peso(total)}</span></div>`);
    if (window.KARGADA_VAT) rows.push(`<p class="vat">Includes VAT 12% ${peso(r2(total - vatable))} · VATable sales ${peso(vatable)}</p>`);
    el.innerHTML = rows.join('');
  }

  /** 'VAT inclusive' only once the seller is VAT-registered. */
  const vatNote = () => (window.KARGADA_VAT ? 'VAT inclusive' : 'All-in price');

  // ------------------------------------------------------ legal footer --
  async function renderLegalFooter() {
    let L;
    try { L = await (await fetch('/api/legal')).json(); } catch (e) { return; }
    const html = `
      <div class="sf-main"><b>${esc(L.registeredName)}</b> (${esc(L.entityType || '')}${L.dtiNo ? ', DTI BN No. ' + esc(L.dtiNo) : ''})${L.ownerName ? ' · Prop. ' + esc(L.ownerName) : ''}
        · ${esc(L.address)} · ${L.birRegistered ? 'TIN ' + esc(L.tin) + ' · ' + (L.vatRegistered ? 'VAT-registered' : 'Non-VAT') : 'BIR registration in process'}</div>
      <div class="sf-links">
        <button type="button" class="sf-cor" data-cor>${L.birRegistered ? 'BIR Certificate of Registration' : 'Business registration'}</button>
        <a href="/privacy" target="_blank" rel="noopener">Privacy Notice</a>
        <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
        <a href="/terms-of-carriage" target="_blank" rel="noopener">Terms of Carriage</a>
        <a href="mailto:${esc(L.email)}">${esc(L.email)}</a>
      </div>
      <div class="sf-sub">© ${new Date().getFullYear()} KARGADA · Powered by ${esc(L.poweredBy)}</div>`;
    window.KARGADA_VAT = Boolean(L.vatRegistered);
    if (!L.vatRegistered) $$('[data-vat-note]').forEach((el) => { el.textContent = el.dataset.vatNote || 'All-in price'; });
    $$('[data-legal-footer]').forEach((el) => { el.innerHTML = html; });
    const row = (k, v) => `<div class="kv"><span>${esc(k)}</span><span>${v ? esc(v) : '<span class="muted">To be posted</span>'}</span></div>`;
    $('#corBody').innerHTML =
      row('Registered name', L.registeredName) + row('Business type', L.entityType) + row('DTI business name no.', L.dtiNo) + row('Valid', L.dtiValid) + row('Brand / app', L.businessName) + row('Address', L.address) +
      (L.birRegistered ? row('TIN', L.tin) + row('VAT status', L.vatRegistered ? 'VAT-registered' : 'Non-VAT')
        : '<p class="muted small">BIR registration is in process. Our TIN and Certificate of Registration (Form 2303) will be posted here once issued.</p>') +
      row('Revenue District Office', L.cor.rdo) + row('COR control no.', L.cor.ocn) + row('Registered on', L.cor.registeredOn) +
      row('Tax types', L.cor.taxTypes) + row('Line of business', L.cor.lineOfBusiness) +
      (L.cor.imageUrl ? `<img class="cor-img" src="${esc(L.cor.imageUrl)}" alt="BIR Certificate of Registration">`
        : '<p class="muted small">A scanned copy of BIR Form 2303 will be posted here.</p>');
    document.addEventListener('click', (e) => { if (e.target.closest('[data-cor]')) openModal($('#corSheet')); });
  }

  // ---------------------------------------------------------- consent --
  /** Wire a .consent block so `button` only enables when every box is ticked. */
  function wireConsent(box, button) {
    const update = () => { button.disabled = $$('input[data-consent]', box).some((i) => !i.checked); };
    box.addEventListener('change', update);
    update();
  }
  const consentOf = (box) => Object.fromEntries($$('input[data-consent]', box).map((i) => [i.dataset.consent, i.checked]));
  const consentGiven = (box) => $$('input[data-consent]', box).every((i) => i.checked);

  // ---------------------------------------------------------- booking --
  async function placeOrder() {
    const name = $('#senderName').value.trim();
    const phone = phMobile($('#senderPhone').value);
    if (!name) return toast('Please enter your name.', true);
    if (!phone) return toast('Enter a valid mobile number, e.g. 9171234567.', true);

    if (!consentGiven($('#quoteConsent'))) {
      openModal($('#quoteSheet'));
      return toast('Please agree to the Terms of Carriage and Privacy Notice first.', true);
    }
    if (state.placing) return;          // extra taps while sending do nothing
    state.placing = true;
    const btn = $('#nextBtn');
    btn.disabled = true; btn.dataset.busy = '1';
    try {
      const booking = await api('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          checkoutId: checkoutId(),          // same id on every retry → the server returns the same booking
          ...pricingBody(),
          expectedTotal: state.ackTotal != null ? state.ackTotal : (state.quote ? couponTotal(state.quote.total) : undefined),
          vehicleId: state.vehicleId,
          quotationId: state.quotation ? state.quotation.id : null,
          pickup: withContact(state.pickup),
          destinations: state.destinations.filter(Boolean).map(withContact),
          payer: state.payer || 0,
          requireSignatures: $('#requireSig').checked,
          assignedDriver: $('#assignDriver').value.trim() || null,
          paymentMethod: state.paymentMethod,
          notes: $('#notes').value.trim(),
          consent: consentOf($('#quoteConsent')),
          coupon: state.coupon ? state.coupon.code : '',
          contact: {
            name, phone,
            company: $('#senderCompany').value.trim(),
            email: $('#senderEmail').value.trim(),
            address: $('#senderAddress').value.trim(),
            tin: $('#senderTin').value.trim()
          },
          recipient: (() => {
            const d = state.destinations.filter(Boolean)[0] || {};
            return { name: String(d.contactName || '').trim(), phone: phMobile(d.contactPhone || '') || String(d.contactPhone || '').trim() };
          })()
        })
      });
      if (state.coupon) { state.coupon = null; $('#couponInput').value = ''; setCouponMsg('#couponMsg', ''); loadPromo(); }
      state.couponMode = 'auto';
      booking._geometry = state.geometry;
      showConfirmation({ id: booking.checkoutId || (readCk() || {}).id, booking });
    } catch (err) {
      if (err.data && err.data.quoteChanged) {
        // Show the new total; the next Book now agrees to it.
        const was = err.data.previousTotal;
        await refreshQuote();
        state.ackTotal = err.data.total;
        renderBreakdown();
        $('#priceAmount').textContent = peso(err.data.total);
        showPriceChange(was, err.data.total);
        return;
      }
      if (err.data && err.data.pickupError) { state.pickupProblem = err.message; renderTimeMode(); }
      if (err.data && err.data.payerField) showContactError({ msg: err.message, stop: err.data.payerStop, field: err.data.payerField });
      if (!err.status) {
        // We can't tell whether it arrived — the same checkout id makes tapping again safe.
        toast('We couldn\'t confirm your booking — check your connection and tap Book now again. You won\'t be booked twice.', true);
      } else toast(err.message, true);
    } finally {
      state.placing = false;
      delete btn.dataset.busy;
      refreshSteps();
    }
  }

  /** "Price updated" banner above Book now. */
  function showPriceChange(was, now) {
    let el = $('#priceChange');
    if (!el) { el = document.createElement('div'); el.id = 'priceChange'; el.className = 'price-change'; el.setAttribute('role', 'alert'); $('.panel-foot').before(el); }
    el.innerHTML = `<b>Price updated</b> from ${peso(was)} to <b>${peso(now)}</b>. Check the total, then tap <b>Book now</b> to confirm.`;
    el.hidden = false;
  }

  // ------------------------------------------------- checkout + confirm --
  const CK_KEY = 'kargada.checkout';
  function readCk() { try { return JSON.parse(localStorage.getItem(CK_KEY) || 'null'); } catch (e) { return null; } }
  function writeCk(v) { try { localStorage.setItem(CK_KEY, JSON.stringify(v)); } catch (e) { /* private mode: the server still guards */ } }
  function newCheckoutId() {
    const c = window.crypto || {};
    const hex = c.randomUUID ? c.randomUUID().replace(/-/g, '')
      : Array.from(c.getRandomValues ? c.getRandomValues(new Uint8Array(16)) : Array.from({ length: 16 }, () => Math.random() * 256 | 0),
        (b) => b.toString(16).padStart(2, '0')).join('');
    return 'ck_' + hex;
  }
  /** One stable id per checkout; replaced only after a booking is confirmed and Start new booking is tapped. */
  function checkoutId() {
    let ck = readCk();
    if (!ck || !ck.id || ck.done) { ck = { id: newCheckoutId() }; writeCk(ck); }
    return ck.id;
  }

  const PAY_STATUS = {
    paid: ['Paid', 'ok', () => 'Payment confirmed by KARGADA.'],
    checking: ['Payment being checked', 'wait', () => 'You told us you paid. KARGADA is checking it now.'],
    pay_after_trip: ['Pay after trip', 'info', () => 'No payment now. Your account pays KARGADA after the delivery.'],
    awaiting_cash: ['Not paid yet — cash to KARGADA', 'wait', () => 'No payment was taken at checkout. ' + esc((payInfoCache && payInfoCache.cashWhere) || 'Pay cash to KARGADA staff.') + ' Never pay the driver.'],
    awaiting_transfer: ['Not paid yet — bank transfer', 'wait', (b) => {
      const P = payInfoCache || {};
      const acct = P.bankName && P.accountNo ? `<b>${esc(P.bankName)}</b> · ${esc(P.accountName || '')} · <b>${esc(P.accountNo)}</b>` : 'KARGADA\'s bank account (details in Orders)';
      return `No payment was taken at checkout. Send <b>${peso(b.quote.total + ((b.tip && b.tip.amount) || 0))}</b> to ${acct} with <b>${esc(b.id)}</b> as the reference, then tap <b>I've paid</b> in Orders. Never pay the driver.`;
    }],
    cancelled: ['Cancelled', 'info', () => 'This order was cancelled.']
  };

  /** Booking reference + current status. Stays until "Start new booking". */
  async function showConfirmation(view) {
    clearDraft();
    const b = view.booking;
    if (!b) return;
    state.ckView = view;
    writeCk({ id: view.id, done: true, bookingId: b.id });
    if (!payInfoCache) { try { payInfoCache = await api('/api/payment-info'); } catch (e) { payInfoCache = {}; } }
    const st = PAY_STATUS[b.paymentStatus] || PAY_STATUS.awaiting_transfer;
    const dests = b.destinations || [];
    $('#confirmPane').innerHTML = `
      <div class="cf-card">
        <div class="cf-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <h2 class="cf-title" tabindex="-1">Booking placed</h2>
        <div class="cf-ref">
          <span>Booking reference</span>
          <b id="cfRef">${esc(b.id)}</b>
          <button type="button" class="chip-btn" data-copy-ref>Copy</button>
        </div>
        <div class="cf-row cf-status"><span>Status</span><b class="badge s-${esc(String(b.status).toLowerCase())}" id="cfStatus">${esc(STATUS_LABEL[b.status] || b.status)}</b></div>
        <div class="cf-pay is-${st[1]}">
          <div class="cf-pay-head"><span>Payment</span><b id="cfPay">${st[0]}</b></div>
          <p>${st[2](b)}</p>
        </div>
        <div class="cf-trip">
          <div class="cf-row"><span>Vehicle</span><b>${esc((b.quote && b.quote.vehicle && b.quote.vehicle.name) || '')}</b></div>
          <div class="cf-row"><span>Pick-up</span><b>${esc(bookingWhen(b))}</b></div>
          <div class="cf-row"><span>Total</span><b>${peso(b.quote.total)}</b></div>
          <div class="cf-stop"><span class="stop-dot pickup"></span><span>${esc(b.pickup.label)}</span></div>
          ${dests.map((d, i) => `<div class="cf-stop"><span class="stop-dot drop">${dests.length > 1 ? i + 1 : ''}</span><span>${esc(d.label)}</span></div>`).join('')}
        </div>
        <div class="cf-actions">
          <button type="button" class="btn secondary" data-cf-orders>View in Orders</button>
          <button type="button" class="btn primary" data-cf-new>Start new booking</button>
        </div>
      </div>`;
    $('#view-book').classList.add('confirmed');
    $('#confirmPane').hidden = false;
    // Replace, don't push: Back leaves cleanly and coming back lands on this same booking.
    try { history.replaceState({ kargada: 'confirmed' }, '', location.pathname + location.hash); } catch (e) { /* ignore */ }
    const t = $('.cf-title', $('#confirmPane')); if (t) t.focus();
    if (b.status === 'SEARCHING' || b.status === 'CONFIRMED') { try { showLiveOrder(b); } catch (e) { /* map optional */ } }
  }

  /** "Full Day Fri, Dec 11, 1:00 AM – 11:00 AM (10 h)", "Tomorrow, 10:00 AM" or "ASAP". */
  function bookingWhen(b) {
    const start = new Date(b.pickupAt).getTime();
    if (b.schedulingMode === 'fullday' && b.fullDay) return 'Full Day ' + fmtWhen(start) + ' – ' + fmtEnd(start, new Date(b.fullDay.endsAt).getTime()) + ' (' + b.fullDay.hours + ' h)';
    if (b.schedulingMode === 'quick' && !b.quickOption) return 'ASAP';
    return fmtWhen(start);
  }

  /** Only this starts a separate checkout. */
  async function startNewBooking() {
    const v = state.ckView;
    if (v && v.id) { try { await api('/api/checkouts/' + encodeURIComponent(v.id) + '/dismiss', { method: 'POST', body: '{}' }); } catch (e) { /* reset locally anyway */ } }
    try { localStorage.removeItem(CK_KEY); } catch (e) { /* ignore */ }
    clearDraft();
    location.replace('/');
  }

  function wireConfirm() {
    $('#confirmPane').addEventListener('click', (e) => {
      if (e.target.closest('[data-cf-new]')) return startNewBooking();
      if (e.target.closest('[data-cf-orders]')) return showView('orders');
      if (e.target.closest('[data-copy-ref]')) {
        const ref = $('#cfRef').textContent;
        (navigator.clipboard ? navigator.clipboard.writeText(ref) : Promise.reject()).then(() => toast('Reference copied.'), () => toast(ref));
      }
    });
    // Coming Back to a cached page: re-check with the server.
    window.addEventListener('pageshow', (e) => { if (e.persisted) recoverCheckout(); });
  }

  /** On open, refresh or Back: bring back the confirmed booking until Start new booking. */
  async function recoverCheckout() {
    try {
      const { checkout } = await api('/api/checkouts/current');
      if (checkout && checkout.booking) return showConfirmation(checkout);
    } catch (e) { /* nothing to recover */ }
    // A checkout this browser sent but never saw confirmed (e.g. connection dropped): ask the server.
    const ck = readCk();
    if (ck && ck.id && !ck.done) {
      try { const v = await api('/api/checkouts/' + encodeURIComponent(ck.id)); if (v.booking && !v.dismissed) showConfirmation(v); } catch (e) { /* not booked */ }
    }
  }

  // ------------------------------------------------ live order (map card) --
  let liveId = null;
  let livePoll = null;
  let liveTick = null;
  let liveStartedAt = 0;
  let chatOpen = false;
  let lastMsgCount = 0;

  function stopLive() {
    if (livePoll) clearInterval(livePoll);
    if (liveTick) clearInterval(liveTick);
    livePoll = liveTick = null;
  }

  function closeLive() {
    stopLive();
    liveId = null;
    chatOpen = false;
    $('#liveOrder').hidden = true;
    $('#liveOrder').innerHTML = '';
  }

  async function showLiveOrder(booking) {
    liveId = booking.id;
    liveStartedAt = new Date(booking.createdAt || Date.now()).getTime();
    chatOpen = false;
    lastMsgCount = 0;
    if (booking._geometry) { state.geometry = booking._geometry; drawMap(); }
    renderLive(booking, []);
    $('#liveOrder').hidden = false;
    await refreshLive();
    stopLive();
    livePoll = setInterval(refreshLive, 8000);
    liveTick = setInterval(() => {
      const t = $('#liveElapsed');
      if (t && liveState === 'SEARCHING') t.textContent = fmtElapsed(Date.now() - liveStartedAt);
    }, 1000);
  }

  let liveState = 'SEARCHING';
  let liveBooking = null;

  function fmtElapsed(ms) {
    const s = Math.floor(ms / 1000), m = Math.floor(s / 60);
    return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + ':' + String(s % 60).padStart(2, '0');
  }

  async function refreshLive() {
    if (!liveId) return;
    try {
      const b = await api('/api/bookings/' + encodeURIComponent(liveId));
      liveBooking = b;
      liveState = b.status;
      let messages = [];
      if (b.status === 'CONFIRMED' || b.status === 'COMPLETED') {
        const m = await api('/api/bookings/' + encodeURIComponent(liveId) + '/messages');
        messages = m.messages || [];
      }
      if (b.status === 'CANCELLED') { renderLive(b, []); return; }
      renderLive(b, messages);
    } catch (err) { /* keep trying */ }
  }

  function renderLive(b, messages) {
    const el = $('#liveOrder');
    const last = b.destinations[b.destinations.length - 1];

    if (b.status === 'SEARCHING' || b.status === 'PENDING') {
      el.innerHTML = `
        <div class="lo-row">
          <span class="lo-radar" aria-hidden="true"><i></i><i></i><i></i></span>
          <div class="lo-main">
            <div class="lo-title">Finding a driver… <span class="lo-time"><span id="liveElapsed">0:00</span> · usually 30–60 min</span></div>
            <div class="lo-sub">${esc(placeName(b.pickup))} → ${esc(placeName(last))}</div>
          </div>
          <button class="lo-cancel" id="liveCancel">Cancel</button>
        </div>`;
      $('#liveCancel').addEventListener('click', () => liveCancel(b.id));
      return;
    }

    if (b.status === 'CONFIRMED' || b.status === 'COMPLETED') {
      const d = b.driver || {};
      const driver = d.name || b.assignedDriver || 'Your driver';
      const initials = driver.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
      const truck = [d.vehicleColor, d.vehicleModel || d.vehicleType || b.quote.vehicle.name].filter(Boolean).join(' ');
      el.innerHTML = `
        <div class="lo-row">
          <span class="lo-avatar">${esc(initials)}</span>
          <div class="lo-main">
            <div class="lo-title">${b.status === 'COMPLETED' ? 'Delivered' : 'Driver on the way'}</div>
            <div class="lo-sub">${esc(driver)}${d.plateNumber ? ' · <span class="plate-tag lo-plate">' + esc(d.plateNumber) + '</span>' : ''} · ${esc(truck)}</div>
          </div>
          ${d.phone ? `<a class="lo-call" href="tel:+63${esc(d.phone)}" title="Call +63 ${esc(d.phone)}" aria-label="Call driver">✆</a>` : ''}
          <button class="lo-chat-btn" id="liveChatBtn">Message${msgBadge(messages)}</button>
          <button class="lo-x" id="liveClose" title="Hide">✕</button>
        </div>
        <div class="lo-chat" id="liveChat"${chatOpen ? '' : ' hidden'}>
          <div class="chat-log" id="chatLog">${renderMessages(messages, 'customer', { driver: driver })}</div>
          <form class="chat-form" id="chatForm">
            <input type="text" id="chatInput" placeholder="Message your driver…" autocomplete="off" maxlength="2000">
            <button type="submit" aria-label="Send">➤</button>
          </form>
        </div>
        <div class="lo-foot">
          <button class="lo-link" id="liveTrack">Track</button>
          <a class="lo-link" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener">Invoice</a>
        </div>`;
      lastMsgCount = messages.length;
      $('#liveChatBtn').addEventListener('click', () => {
        chatOpen = !chatOpen;
        $('#liveChat').hidden = !chatOpen;
        const badge = $('#liveChatBtn .lo-badge'); if (badge && chatOpen) badge.remove();
        if (chatOpen) { const l = $('#chatLog'); if (l) l.scrollTop = l.scrollHeight; $('#chatInput').focus(); }
      });
      $('#liveClose').addEventListener('click', closeLive);
      $('#liveTrack').addEventListener('click', () => openRealTracking(b.id));
      $('#chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat(b.id); });
      if (chatOpen) { const l = $('#chatLog'); if (l) l.scrollTop = l.scrollHeight; }
      return;
    }

    if (b.status === 'CANCELLED') {
      el.innerHTML = `
        <div class="lo-row">
          <span class="lo-avatar cancel">✕</span>
          <div class="lo-main"><div class="lo-title">Order cancelled</div>
            <div class="lo-sub">${esc(b.id)}</div></div>
          <button class="lo-x" id="liveClose" title="Close">✕</button>
        </div>`;
      $('#liveClose').addEventListener('click', closeLive);
      stopLive();
    }
  }

  /** "My location (14.5, 121.0)" → "Your location"; otherwise the first part of the address. */
  const placeName = (p) => (/^my location/i.test(String(p && p.label)) ? 'Your location' : short(p && p.label));

  const msgBadge = (messages) => {
    const n = messages.filter((m) => m.sender !== 'customer').length;
    return n && !chatOpen ? ` <span class="lo-badge">${n}</span>` : '';
  };

  function renderMessages(messages, mySide, names) {
    if (!messages.length) return '<div class="chat-empty">No messages yet. Say hello to your driver.</div>';
    const n = names || {};
    return messages.map((m) => {
      const mine = m.sender === mySide;
      const who = m.sender === 'customer' ? (mine ? 'You' : (n.customer || 'Customer'))
        : m.sender === 'driver' ? (n.driver ? n.driver + ' · Driver' : 'Driver') : 'KARGADA Support';
      return `<div class="bubble ${mine ? 'me' : 'them'}">
        ${mine ? '' : `<span class="bubble-who">${esc(who)}</span>`}
        <span class="bubble-text">${esc(m.text)}</span>
        ${m.editedAt ? '<span class="bubble-edited">edited</span>' : ''}
      </div>`;
    }).join('');
  }

  async function sendChat(id) {
    const input = $('#chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    try {
      await api('/api/bookings/' + encodeURIComponent(id) + '/messages', {
        method: 'POST', body: JSON.stringify({ text, as: 'customer' })
      });
      await refreshLive();
    } catch (err) { toast(err.message, true); input.value = text; }
  }

  async function liveCancel(id) {
    if (!confirm('Stop searching and cancel this order?')) return;
    try {
      await api('/api/bookings/' + encodeURIComponent(id) + '/cancel', { method: 'POST', body: JSON.stringify({ reason: '' }) });
      await refreshLive();
      toast('Order cancelled.');
    } catch (err) { toast(err.message, true); }
  }

  /** On load, resurface the most recent still-active order as the map card. */
  async function resumeLiveOrder() {
    try {
      const data = await api('/api/bookings');
      places.fromOrders(data.bookings);
      const active = (data.bookings || []).find((b) => b.status === 'SEARCHING' || b.status === 'CONFIRMED');
      if (active) showLiveOrder(active);
    } catch (err) { /* ignore */ }
  }

  // ------------------------------------------------------- payment panel --
  // Customers pay KARGADA first (bank transfer or cash); the truck is dispatched once payment is confirmed.
  let payInfoCache = null;
  function payPanel(b) {
    if (b.status === 'CANCELLED') return '';
    const tipDue = b.tip && b.tip.amount && !b.tip.receivedAt ? b.tip.amount : 0;
    if (b.paidAt && tipDue) return `<div class="order-pay wait">✓ Order paid. Your driver tip of <b>${peso(tipDue)}</b> is still to send — use <b>${esc(b.id)}</b> as the reference. It goes 100% to your driver.</div>`;
    if (b.paidAt) return '<div class="order-pay paid">✓ Paid — thank you!</div>';
    if (b.paymentMethod === 'billed') return '<div class="order-pay">Pay after trip — KARGADA will send your bill once the delivery is done.</div>';
    if (b.paymentNotice) return `<div class="order-pay wait">⏳ Payment sent (ref <b>${esc(b.paymentNotice.ref)}</b>). We're confirming it — your truck is dispatched once confirmed.</div>`;
    const P = payInfoCache || {};
    const amount = peso(b.quote.total + tipDue);
    const bank = P.accountNo
      ? `<div class="pay-bank"><span>${esc(P.bankName || 'Bank')}</span><b>${esc(P.accountNo)}</b><span>${esc(P.accountName || '')}</span></div>`
      : '<p class="small">KARGADA will send you our bank details by message.</p>';
    return `<div class="order-pay due">
      <div class="pay-head"><b>Payment needed: ${amount}</b><span>Pay before your truck is dispatched · reference <b>${esc(b.id)}</b></span></div>
      ${b.paymentMethod === 'cash' ? `<p class="small">${esc(P.cashWhere || 'Pay cash to KARGADA staff before pick-up.')}</p>` : bank}
      ${P.note ? `<p class="small muted">${esc(P.note)}</p>` : ''}
      ${b.paymentMethod === 'cash' ? '' : `<form class="pay-form" data-paid-form="${esc(b.id)}">
        <input class="input" name="ref" maxlength="80" placeholder="Bank / transfer reference no." autocomplete="off" required>
        <button class="btn primary sm" type="submit">I've paid</button></form>`}
      <p class="small muted">Never pay the driver — KARGADA pays the trucking partner for you.</p>
    </div>`;
  }

  // ------------------------------------------------ real cargo tracking --
  /** Opens the order's tracking page (live truck + timeline) in a new tab. */
  async function openRealTracking(id) {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api('/api/bookings/' + encodeURIComponent(id) + '/track');
      if (w) w.location.href = r.url; else location.href = r.url;
    } catch (err) { if (w) w.close(); toast(err.message, true); }
  }

  async function copyTrackingLink(id) {
    try {
      const r = await api('/api/bookings/' + encodeURIComponent(id) + '/track');
      copyText(location.origin + r.url, 'Tracking link copied — send it to your recipient.');
    } catch (err) { toast(err.message, true); }
  }

  // ----------------------------------------------------- live tracking --
  let trackMap = null;
  let trackTimer = null;

  /** Opens a 2D map of the order and replays the trip at speed. */
  async function openTracking(booking) {
    const q = booking.quote;
    const last = booking.destinations[booking.destinations.length - 1];
    $('#trackRef').textContent = 'Order ' + booking.id;
    $('#trackVehicle').textContent = q.vehicle.name;
    $('#trackFrom').textContent = short(booking.pickup.label);
    $('#trackTo').textContent = short(last.label);
    $('#trackInvoice').href = '/invoice/' + encodeURIComponent(booking.id);
    $('#trackBar').style.width = '0%';
    openModal($('#trackSheet'));

    let geo = booking._geometry;
    if (!geo || geo.length < 2) {
      try {
        const data = await api('/api/route', {
          method: 'POST',
          body: JSON.stringify({ points: [booking.pickup, ...booking.destinations] })
        });
        geo = data.geometry;
      } catch (err) { /* fall back to straight legs */ }
    }
    if (!geo || geo.length < 2) {
      geo = [[booking.pickup.lat, booking.pickup.lng]].concat(booking.destinations.map((d) => [d.lat, d.lng]));
    }
    const coords = geo.map((g) => [g[1], g[0]]);

    let live = null;
    closeTrackMap();
    $('#trackMap').innerHTML = '';
    trackMap = createMap('trackMap', { center: coords[0], zoom: 11 });
    if (trackMap) {
      trackMap.on('load', () => {
        addRouteLayers(trackMap, 'trk');
        trackMap.getSource('trk').setData(lineFeature(coords));
        new maplibregl.Marker({ element: pinEl('pickup', ''), anchor: 'bottom' })
          .setLngLat([booking.pickup.lng, booking.pickup.lat]).addTo(trackMap);
        booking.destinations.forEach((d, i) => {
          new maplibregl.Marker({ element: pinEl('drop', booking.destinations.length > 1 ? String(i + 1) : ''), anchor: 'bottom' })
            .setLngLat([d.lng, d.lat]).addTo(trackMap);
        });
        live = new maplibregl.Marker({ element: vanEl() }).setLngLat(coords[0]).addTo(trackMap);
        fitTo(trackMap, coords, 50);
      });
    }

    const phases = [
      [0.00, 'Driver assigned'], [0.05, 'Heading to pick-up'], [0.12, 'Loading'],
      [0.18, 'On the way'], [0.90, 'Arriving'], [0.97, 'Unloading'], [1.00, 'Delivered']
    ];
    const REPLAY_MS = 90000;
    const started = performance.now();
    if (trackTimer) cancelAnimationFrame(trackTimer);

    const tick = (now) => {
      const t = Math.min(1, (now - started) / REPLAY_MS);
      const along = t <= 0.16 ? 0 : t >= 0.92 ? 1 : (t - 0.16) / 0.76;

      if (live) {
        const pos = along * (coords.length - 1);
        const i = Math.floor(pos);
        const f = pos - i;
        const a = coords[i];
        const b = coords[Math.min(coords.length - 1, i + 1)];
        live.setLngLat([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      }

      $('#trackBar').style.width = (t * 100).toFixed(1) + '%';
      $('#trackRemaining').textContent = Math.max(0, q.distanceKm * (1 - along)).toFixed(1) + ' km';
      $('#trackEta').textContent = t >= 1 ? 'Delivered' : Math.max(1, Math.round(q.durationMin * (1 - t))) + ' min';
      let label = phases[0][1];
      for (const [at, text] of phases) if (t >= at) label = text;
      $('#trackStatus').textContent = label;

      if (t < 1) trackTimer = requestAnimationFrame(tick);
    };
    trackTimer = requestAnimationFrame(tick);
  }

  function closeTrackMap() {
    if (trackMap) { trackMap.remove(); trackMap = null; }
  }

  function stopTracking() {
    if (trackTimer) { cancelAnimationFrame(trackTimer); trackTimer = null; }
    closeTrackMap();
  }

  // ------------------------------------------------------- recommender --
  function wireRecommender() {
    const pickOne = (group, key) =>
      $$(group + ' .chip').forEach((c) =>
        c.addEventListener('click', () => {
          $$(group + ' .chip').forEach((x) => x.classList.remove('active'));
          c.classList.add('active');
          state.recommender[key] = Number(c.dataset[key === 'weightKg' ? 'w' : 'v']);
        }));
    pickOne('#weightChips', 'weightKg');
    pickOne('#volumeChips', 'volumeM3');

    $$('#specialChips .chip').forEach((c) =>
      c.addEventListener('click', () => {
        c.classList.toggle('active');
        const on = c.classList.contains('active');
        if (c.dataset.s === 'weather') state.recommender.weatherSensitive = on;
        else state.recommender.oversized = on;
      }));

    $('#runRecommend').addEventListener('click', async () => {
      if (!state.recommender.weightKg) return toast('Pick an approximate weight first.', true);
      try {
        const rec = await api('/api/recommend', { method: 'POST', body: JSON.stringify(state.recommender) });
        const v = rec.recommended;
        const est = estimateFor(v);
        $('#recResult').innerHTML = `
          <div class="rec-card">
            <div class="rec-head"><span class="rec-art drive">${art3d(v)}</span>
              <div><b>${esc(v.name)}</b><small>${v.capacityKg.toLocaleString()} kg · ${esc(v.dimensions)}</small></div>
              ${est ? `<span class="veh-price">${peso(est)}</span>` : ''}
            </div>
            <p class="muted">${esc(rec.reason)}</p>
            <button class="btn primary full" id="useRec">Use this vehicle</button>
          </div>
          ${rec.alternatives.length ? `<p class="muted small">Also fits: ${rec.alternatives.map((a) => esc(a.name)).join(' · ')}</p>` : ''}`;
        $('#useRec').addEventListener('click', async () => {
          closeModal($('#recommendSheet'));
          await selectVehicle(v.id);
          toast(v.name + ' selected.');
        });
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // ------------------------------------------------------------ pages --
  function renderFleetPage() {
    $('#fleetGrid').innerHTML = state.config.fleet
      .map((v) => `
      <div class="fleet-card">
        <div class="fleet-head">
          <span class="fleet-art drive">${art3d(v)}</span>
          <div>
            <div class="veh-name">${esc(v.name)}</div>
            <div class="veh-sub">${v.capacityKg.toLocaleString()} kg · ${esc(v.dimensions)}</div>
          </div>
        </div>
        <p class="fleet-blurb">${esc(v.blurb)}</p>
        <p class="fleet-limit"><span class="warn-ic" aria-hidden="true">!</span>${esc(cargoLimits(v).full)}</p>
        <div class="kv"><span>Base fare</span><span>${peso(v.baseFare)}</span></div>
        <div class="kv"><span>Per km</span><span>₱${Number(v.perKm).toFixed(2)}</span></div>
      </div>`)
      .join('');
  }

  const STATUS_LABEL = {
    SEARCHING: 'Finding a driver', PENDING: 'Awaiting confirmation',
    CONFIRMED: 'Driver assigned', COMPLETED: 'Completed', CANCELLED: 'Cancelled'
  };

  async function loadOrders() {
    const list = $('#ordersList');
    try {
      const data = await api('/api/bookings');
      if (!payInfoCache) { try { payInfoCache = await api('/api/payment-info'); } catch (e) { payInfoCache = {}; } }
      if (!data.bookings.length) {
        list.innerHTML = '<div class="empty">No orders yet. Book your first delivery from the Book tab.</div>';
        return;
      }
      list.innerHTML = data.bookings
        .map((b) => `
        <div class="order">
          <div class="order-top">
            <span class="order-id">${esc(b.id)}</span>
            <span class="badge s-${esc(b.status.toLowerCase())}">${esc(STATUS_LABEL[b.status] || b.status)}</span>
            <span class="order-total">${peso(b.quote.total + ((b.tip && b.tip.amount) || 0))}${b.tip && b.tip.amount ? `<small class="tip-tag" title="Driver tip, included in the amount">incl. ₱${b.tip.amount} tip</small>` : ''}</span>
          </div>
          ${b.quote.discount ? `<div class="order-coupon used">🎟 Coupon <b>${esc(b.quote.discount.code)}</b> — ${b.quote.discount.pct}% off (−${peso(b.quote.discount.amount)}) is on your invoice</div>`
            : (b.status === 'SEARCHING' || b.status === 'CONFIRMED') ? `<form class="order-coupon" data-coupon-order="${esc(b.id)}">
              <span>Have a promo coupon?</span>
              <input class="input coupon-input" name="code" placeholder="KRG-XXXX-XXXX" maxlength="20" autocomplete="off" spellcheck="false">
              <button class="btn secondary sm" type="submit">Apply to this order</button></form>` : ''}
          ${(b.waits || []).map((w) => w.mode === 'manual' ? `<div class="order-wait">⏱ <b>Waiting time${w.stop === -1 ? '' : ' at ' + esc(w.stopName)}</b> — ${w.hours} h × ${peso(w.ratePerHour)} = <b>${peso(w.charged)}</b>, included in your total.</div>` : `<div class="order-wait">⏱ <b>Waiting time at ${esc(w.stopName)}</b> — ${w.running ? 'the truck has been waiting since' : 'from'} ${new Date(w.startedAt).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${w.endedAt ? ' to ' + new Date(w.endedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : ''}.
            ${w.hours ? `${w.hours} h × ${peso(w.ratePerHour)} = <b>${peso(w.charged)}</b>, included in your total.` : `Still within the free ${w.freeMinutes >= 60 && w.freeMinutes % 60 === 0 ? w.freeMinutes / 60 + ' h' : w.freeMinutes + ' min'}.`}
            <small>${w.freeMinutes ? 'After ' + (w.freeMinutes >= 60 && w.freeMinutes % 60 === 0 ? w.freeMinutes / 60 + ' h' : w.freeMinutes + ' min') + ' free, ' : ''}waiting is ${peso(w.ratePerHour)} per started hour${w.running ? ', and the amount updates each hour while the truck waits' : ''}.</small></div>`).join('')}
          ${payPanel(b)}
          <div class="order-route">
            <div class="sum-stop"><span class="stop-dot pickup"></span><span>${esc(b.pickup.label)}</span></div>
            ${b.destinations.map((d) => `<div class="sum-stop"><span class="stop-dot drop"></span><span>${esc(d.label)}</span></div>`).join('')}
          </div>
          <div class="order-foot">
            <span class="muted small">${esc(b.quote.vehicle.name)} · ${b.quote.distanceKm.toFixed(1)} km${b.priceUpdatedAt ? ' · <b class="price-upd">Price updated ' + new Date(b.priceUpdatedAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + '</b>' : ''}</span>
            <span class="order-actions">
              ${b.status !== 'CANCELLED' ? `<button class="btn primary sm" data-track-order="${esc(b.id)}">Track</button>` : ''}
              ${b.status === 'SEARCHING' || b.status === 'CONFIRMED' ? `<button class="btn ghost sm" data-track-copy="${esc(b.id)}" title="Copy a tracking link for your recipient">Share tracking</button>` : ''}
              ${b.status === 'SEARCHING' || b.status === 'CONFIRMED' || b.status === 'PENDING' ? `<button class="btn ghost-danger sm" data-cancel="${esc(b.id)}">Cancel</button>` : ''}
              <a class="btn secondary sm" href="/invoice/${encodeURIComponent(b.id)}" target="_blank" rel="noopener" title="Open, print or save as PDF">Invoice (PDF)</a>
              ${b.status === 'SEARCHING' ? `<button class="btn primary sm" data-live="${esc(b.id)}">View search</button>` : ''}
              ${b.status === 'CONFIRMED' ? `<button class="btn primary sm" data-live="${esc(b.id)}">Driver &amp; chat</button>` : ''}
            </span>
          </div>
        </div>`)
        .join('');
      $$('[data-track]', list).forEach((btn) =>
        btn.addEventListener('click', () => {
          const booking = data.bookings.find((b) => b.id === btn.dataset.track);
          if (booking) openTracking(booking);
        }));
      $$('[data-live]', list).forEach((btn) =>
        btn.addEventListener('click', () => {
          const booking = data.bookings.find((b) => b.id === btn.dataset.live);
          if (booking) { showView('book'); showLiveOrder(booking); }
        }));
      $$('[data-cancel]', list).forEach((btn) =>
        btn.addEventListener('click', () => askCancel(btn.dataset.cancel)));
      $$('[data-paid-form]', list).forEach((f) => f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = f.querySelector('button'); btn.disabled = true;
        try {
          await api('/api/bookings/' + encodeURIComponent(f.dataset.paidForm) + '/paid-notice', { method: 'POST', body: JSON.stringify({ ref: f.ref.value }) });
          toast('Thank you! We\'ll confirm your payment and dispatch your truck.'); loadOrders();
        } catch (err) { toast(err.message, true); btn.disabled = false; }
      }));
      $$('[data-track-order]', list).forEach((x) => x.addEventListener('click', () => openRealTracking(x.dataset.trackOrder)));
      $$('[data-track-copy]', list).forEach((x) => x.addEventListener('click', () => copyTrackingLink(x.dataset.trackCopy)));
      $$('[data-coupon-order]', list).forEach((f) => f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = f.elements.code.value.trim();
        if (!code) return toast('Enter your coupon code.', true);
        try {
          await api('/api/bookings/' + encodeURIComponent(f.dataset.couponOrder) + '/coupon', { method: 'POST', body: JSON.stringify({ code }) });
          toast('Voucher applied — the discount is now on your invoice.');
          loadOrders(); loadPromo();
        } catch (err) { toast(err.message, true); }
      }));
    } catch (err) {
      list.innerHTML = '<div class="empty">Could not load orders right now.</div>';
    }
  }

  // ------------------------------------------------------- interisland --
  const ii = { couponMode: 'auto', data: null, from: 'Metro Manila', pick: null, pickup: null, dropoff: null, wired: false,
    s: { pickup: null, dropoff: null, result: null, wired: false } };

  async function loadInterisland() {
    if (!ii.data) {
      try { ii.data = await api('/api/interisland'); } catch (e) { return toast(e.message, true); }
      const li = (list) => (list || []).map((x) => '<li>' + esc(x) + '</li>').join('');
      $('#iiIncludes').innerHTML = li(ii.data.includes);
      $('#iiExcludes').innerHTML = li(ii.data.excludes);
      $('#iiIncludedList').innerHTML = li(ii.data.includes);
      $('#iiExcludedList').innerHTML = li(ii.data.excludes);
    }
    wireInterislandSearch();
    renderInterisland();
  }

  function renderInterisland() {
    const d = ii.data;
    $('#iiOrigins').innerHTML = Object.keys(d.origins).map((o) =>
      `<button class="seg${o === ii.from ? ' active' : ''}" role="tab" data-from="${esc(o)}">From ${esc(o)}</button>`).join('');
    $('#iiHead').innerHTML = '<th>To</th>' + d.vehicles.map((v) =>
      `<th><span class="ii-art">${art3d(vehicleById(v.id) || { id: v.id, icon: v.icon || v.id, name: v.name })}</span>${esc(v.name)}</th>`).join('');
    $('#iiRows').innerHTML = d.origins[ii.from].map((r) => `<tr><th scope="row">${esc(r.to)}${r.estimate ? '<sup class="ii-est" title="Island-by-island estimate, confirmed before approval">*</sup>' : ''}</th>${
      r.prices.map((p, i) => `<td><button class="ii-cell" data-to="${esc(r.to)}" data-v="${i}">${peso(p).replace('.00', '')}</button></td>`).join('')}</tr>`).join('');
  }

  // ---- "anywhere" search: any pick-up and drop-off on different islands ----
  function wireInterislandSearch() {
    if (ii.s.wired) return;
    ii.s.wired = true;
    const ready = () => { $('#iisGo').disabled = !(ii.s.pickup && ii.s.dropoff); };
    const changed = (which) => () => { ii.s[which] = null; ii.s.result = null; $('#iisResult').innerHTML = ''; ready(); };
    attachAutocomplete($('#iisPickup'), $('#iisPickupSuggest'), (p) => { ii.s.pickup = p; ready(); if (ii.s.dropoff) searchInterisland(); });
    attachAutocomplete($('#iisDropoff'), $('#iisDropoffSuggest'), (p) => { ii.s.dropoff = p; ready(); if (ii.s.pickup) searchInterisland(); });
    $('#iisPickup').addEventListener('input', changed('pickup'));
    $('#iisDropoff').addEventListener('input', changed('dropoff'));
    $('#iisGo').addEventListener('click', searchInterisland);
    $('#iisSwap').addEventListener('click', () => {
      [ii.s.pickup, ii.s.dropoff] = [ii.s.dropoff, ii.s.pickup];
      [$('#iisPickup').value, $('#iisDropoff').value] = [$('#iisDropoff').value, $('#iisPickup').value];
      ready();
      if (ii.s.pickup && ii.s.dropoff) searchInterisland(); else $('#iisResult').innerHTML = '';
    });
    $('#iisResult').addEventListener('click', (e) => {
      const b = e.target.closest('[data-iis-v]');
      if (b) openInterislandSearch(Number(b.dataset.iisV));
      if (e.target.closest('[data-goto-book]')) showView('book');
    });
  }

  async function searchInterisland() {
    if (!ii.s.pickup || !ii.s.dropoff) return;
    const out = $('#iisResult');
    out.innerHTML = '<p class="muted small">Finding prices…</p>';
    try {
      const r = await api('/api/interisland/search', { method: 'POST', body: JSON.stringify({ pickup: ii.s.pickup, dropoff: ii.s.dropoff }) });
      ii.s.result = r.ok ? r : null;
      if (!r.ok) {
        out.innerHTML = `<div class="ii-result-msg">${esc(r.message)}${r.reason === 'same-island' ? ' <button class="link-btn" type="button" data-goto-book>Go to Book →</button>' : ''}</div>`;
        return;
      }
      out.innerHTML = `
        <div class="ii-result-head">
          <div><b>${esc(r.from)} → ${esc(r.to)}</b>
            <small>${esc(r.fromIsland)} → ${esc(r.toIsland)} by RoRo ferry (${r.legs.map((l) => esc(l.from) + ' → ' + esc(l.to)).join(', then ')}) · ${esc(r.transit)} transit</small></div>
          <span class="badge ${r.source === 'table' ? 's-completed' : 's-pending'}">${r.source === 'table' ? 'Fixed price' : 'Estimated price'}</span>
        </div>
        <div class="ii-result-grid">${r.prices.map((x, i) => `
          <button type="button" class="ii-result-card" data-iis-v="${i}">
            <span class="ii-art">${art3d(vehicleById(x.vehicle.id) || { id: x.vehicle.id, icon: x.vehicle.icon || x.vehicle.id, name: x.vehicle.name })}</span>
            <span class="ii-rc-name">${esc(x.vehicle.name)}</span>
            <b>${peso(x.price).replace('.00', '')}</b>
            <span class="ii-rc-book">Book</span>
          </button>`).join('')}</div>
        <p class="muted small">${vatNote()} · <b>RoRo / ferry fees included</b>, plus port &amp; terminal fees, wharfage, arrastre, tolls, fuel, driver and helper — no extra charges at the port.${r.source === 'estimate' ? ' Estimated prices are confirmed with the truck and ferry schedule before we approve your booking.' : ''}</p>`;
    } catch (e) {
      out.innerHTML = `<div class="ii-result-msg">${esc(e.message)}</div>`;
    }
  }

  function setInterislandMode(search) {
    $('#iiAddrFields').hidden = search;
    $('#iiAddrFixed').hidden = !search;
  }

  function openInterislandSearch(vi) {
    const r = ii.s.result;
    const x = r.prices[vi];
    ii.pick = { mode: 'search', vehicleId: x.vehicle.id };
    ii.pickup = ii.s.pickup; ii.dropoff = ii.s.dropoff;
    setInterislandMode(true);
    $('#iiRoute').textContent = r.from + ' → ' + r.to;
    $('#iiVehicle').textContent = x.vehicle.name;
    $('#iiPrice').textContent = peso(x.price);
    ii.basePrice = x.price;
    $('#iiFixedPickup').textContent = ii.pickup.label;
    $('#iiFixedDropoff').textContent = ii.dropoff.label;
    $('#iiEstimateNote').hidden = r.source !== 'estimate';
    $('#iiFerries').textContent = 'Ferry: ' + r.legs.map((l) => l.from + ' → ' + l.to).join(', then ');
    prepInterislandForm();
    openModal($('#iiSheet'));
  }

  function prepInterislandForm() {
    $('#iiNotes').value = '';
    ii.coupon = null; $('#iiCoupon').value = ''; setCouponMsg('#iiCouponMsg', '');
    usePendingIi();
    const min = new Date(Date.now() + 49 * 3600 * 1000); min.setMinutes(0, 0, 0);
    const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $('#iiWhen').min = local(min); $('#iiWhen').value = local(min);
    $('#iiName').value = (state.user && state.user.name) || '';
    $('#iiPhone').value = (state.user && state.user.phone) || '';
  }

  function openInterisland(to, vi) {
    const v = ii.data.vehicles[vi];
    const row = ii.data.origins[ii.from].find((r) => r.to === to);
    ii.pick = { from: ii.from, to, vehicleId: v.id, price: row.prices[vi] };
    ii.pickup = ii.dropoff = null;
    setInterislandMode(false);
    $('#iiEstimateNote').hidden = true;
    $('#iiFerries').textContent = '';
    $('#iiRoute').textContent = ii.from + ' → ' + to;
    $('#iiVehicle').textContent = v.name;
    $('#iiPrice').textContent = peso(row.prices[vi]);
    ii.basePrice = row.prices[vi];
    $('#iiFromName').textContent = ii.from;
    $('#iiToName').textContent = to;
    $('#iiPickup').value = ''; $('#iiDropoff').value = ''; $('#iiNotes').value = '';
    ii.coupon = null; $('#iiCoupon').value = ''; setCouponMsg('#iiCouponMsg', '');
    usePendingIi();
    const min = new Date(Date.now() + 49 * 3600 * 1000); min.setMinutes(0, 0, 0);
    const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $('#iiWhen').min = local(min); $('#iiWhen').value = local(min);
    $('#iiName').value = (state.user && state.user.name) || '';
    $('#iiPhone').value = (state.user && state.user.phone) || '';
    if (!ii.wired) {
      attachAutocomplete($('#iiPickup'), $('#iiPickupSuggest'), (p) => { ii.pickup = p; });
      attachAutocomplete($('#iiDropoff'), $('#iiDropoffSuggest'), (p) => { ii.dropoff = p; });
      ii.wired = true;
    }
    openModal($('#iiSheet'));
  }

  async function bookInterisland() {
    if (!ii.pickup) return toast('Choose the pick-up address from the suggestions.', true);
    if (!ii.dropoff) return toast('Choose the delivery address from the suggestions.', true);
    const phone = $('#iiPhone').value.replace(/\D/g, '').replace(/^(63|0)(?=9\d{9}$)/, '');
    if (!$('#iiName').value.trim()) return toast('Please enter your name.', true);
    if (!/^9\d{9}$/.test(phone)) return toast('Enter a valid mobile number, e.g. 9171234567.', true);
    const btn = $('#iiBook'); btn.disabled = true;
    try {
      const b = await api('/api/interisland/bookings', { method: 'POST', body: JSON.stringify({
        ...ii.pick, pickup: ii.pickup, dropoff: ii.dropoff,
        pickupAt: new Date($('#iiWhen').value).toISOString(), paymentMethod: $('#iiPay').value,
        notes: $('#iiNotes').value.trim(),
        consent: consentOf($('#iiConsent')),
        coupon: ii.coupon ? ii.coupon.code : '',
        contact: { name: $('#iiName').value.trim(), phone, email: (state.user && state.user.email) || '' }
      }) });
      closeModal($('#iiSheet'));
      toast('Interisland booking ' + b.id + ' requested — we\'ll confirm the truck and ferry schedule.');
      if (ii.coupon) { ii.coupon = null; loadPromo(); }
      showView('orders');
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  }

  // ------------------------------------------------------- cancelling --
  let cancelId = null;

  function askCancel(id) {
    cancelId = id;
    $('#cancelRef').textContent = id;
    $('#cancelReason').value = '';
    openModal($('#cancelSheet'));
  }

  async function confirmCancel() {
    if (!cancelId) return;
    const btn = $('#confirmCancelBtn');
    btn.disabled = true;
    try {
      await api('/api/bookings/' + encodeURIComponent(cancelId) + '/cancel', {
        method: 'POST',
        body: JSON.stringify({ reason: $('#cancelReason').value.trim() })
      });
      closeModal($('#cancelSheet'));
      toast('Order ' + cancelId + ' cancelled.');
      cancelId = null;
      loadOrders();
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  // ------------------------------------------------------------ modals --
  const openModal = (el) => el.classList.add('open');
  function closeModal(el) {
    el.classList.remove('open');
    if (el.id === 'trackSheet') stopTracking();
    if (el.id === 'promoSheet') promo.dismiss();
    if (el.id === 'shareSheet') clearInterval(earn.poll);
  }

  // ---------------------------------------------- share & earn coupons --
  const r2 = (n) => Math.round(n * 100) / 100;
  /** Amount a coupon takes off a pre-discount total (0 if under its minimum spend). */
  const couponOff = (t, c) => {
    if (!c || (c.minSpend && t < c.minSpend)) return 0;
    if (Number.isFinite(c.off)) return r2(Math.min(t, c.off));   // the server's exact amount (caps + profit guard)
    const off = c.fixed ? c.fixed : c.cap ? Math.min(t * c.pct / 100, c.cap) : t * c.pct / 100;
    return r2(Math.min(t, off));
  };
  const couponName = (c, kind) => {
    if (c.fixed) return peso(c.fixed) + ' off';
    const cap = kind === 'interisland' && c.capIi ? c.capIi : c.cap;
    return c.pct + '% off' + (cap ? ' (max ' + peso(cap) + ')' : '');
  };
  const couponTotal = (t) => r2(t - couponOff(t, state.coupon));
  const SHARE_APPS = [
    { id: 'facebook', name: 'Facebook' }, { id: 'messenger', name: 'Messenger' }, { id: 'x', name: 'X' },
    { id: 'instagram', name: 'Instagram' }, { id: 'whatsapp', name: 'WhatsApp' }, { id: 'viber', name: 'Viber' },
    { id: 'wechat', name: 'WeChat' }, { id: 'other', name: 'More apps' }
  ];
  const SHARE_TEXT = 'Book trucks and interisland RoRo delivery anywhere in the Philippines with KARGADA — fixed all-in prices you see before you book.';
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const earn = { status: null, links: {}, poll: null, tick: null };

  function setCouponMsg(sel, text, ok) {
    const el = $(sel); if (!el) return;
    el.textContent = text; el.className = 'coupon-msg' + (text ? (ok ? ' ok' : ' bad') : '');
  }

  const left = (iso) => {
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 0) return 'expired';
    const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
    return (h ? h + 'h ' : '') + m + 'm';
  };

  async function loadPromo() {
    try { earn.status = await api('/api/promo'); } catch (e) { return; }
    renderCouponBar();
    renderPromoState();
    if ($('#shareSheet').classList.contains('open')) renderShare();
    if (vch.list) loadVouchers();
    renderCouponChips();
    if (state.couponMode === 'auto' && !state.coupon && state.quote) autoPickBook();
  }

  function renderCouponBar() {
    const c = earn.status && (earn.status.wallet || []).find((x) => Date.parse(x.expiresAt) > Date.now());
    earn.barCoupon = c || null;
    const bar = $('#couponBar');
    const live = Boolean(c);
    bar.hidden = !live;
    if (!live) return;
    bar.innerHTML = `<span class="cb-ticket">🎟</span>
      <span>Your <b>${esc(couponName(c))}</b> ${c.source === 'voucher' ? 'voucher' : 'coupon'} <b class="cb-code">${esc(c.code)}</b> — use it within <b>${left(c.expiresAt)}</b> (expires ${new Date(c.expiresAt).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})</span>
      <button class="btn secondary sm" type="button" data-copy-coupon>Copy</button>
      <button class="btn primary sm" type="button" data-use-coupon>Use on a booking</button>`;
  }

  function renderPromoState() {
    const st = earn.status;
    if (!st) return;
    $('#promoLive').hidden = !st.active;
    $('#promoTeaser').hidden = st.active;
    $$('.promo-pct').forEach((el) => { el.textContent = st.pct + '% off'; });
    $$('[data-open-promo]').forEach((b) => {
      b.innerHTML = st.active
        ? `<span class="promo-strip-tag">PROMO</span><span><b>Share KARGADA and get ${st.pct}% off your booking</b> — tap to get your coupon</span><span class="promo-strip-go" aria-hidden="true">›</span>`
        : `<span class="promo-strip-tag">ABANGAN</span><span><b>New promo will be posted on December 08, 2026</b> — tap to see the details</span><span class="promo-strip-go" aria-hidden="true">›</span>`;
    });
  }

  async function openShare() {
    closeModal($('#promoSheet'));
    openModal($('#shareSheet'));
    await loadPromo();
    renderShare();
    const st = earn.status;
    if (st && st.active && !st.coupon) {
      // Get every personal link up front so each button opens instantly (no popup blocking).
      await Promise.all(SHARE_APPS.map(async (a) => {
        if (earn.links[a.id]) return;
        try { earn.links[a.id] = (await api('/api/promo/share', { method: 'POST', body: JSON.stringify({ channel: a.id }) })).url; } catch (e) { /* shown below */ }
      }));
      renderShare();
      clearInterval(earn.poll);
      earn.poll = setInterval(async () => {
        if (!$('#shareSheet').classList.contains('open')) { clearInterval(earn.poll); return; }
        const had = earn.status && earn.status.coupon;
        await loadPromo();
        if (!had && earn.status.coupon) toast('Share confirmed! Your coupon is ready.');
      }, 5000);
    }
  }

  function renderShare() {
    const st = earn.status;
    const body = $('#shareBody');
    if (!st) { body.innerHTML = '<p class="muted">Loading…</p>'; return; }
    if (!st.active) {
      body.innerHTML = `<p>The share-and-earn promo starts on <b>${new Date(st.startsAt).toLocaleDateString('en-PH', { month: 'long', day: '2-digit', year: 'numeric' })}</b>. Come back then to get your ${st.pct}% coupon.</p>`;
      return;
    }
    const c = st.coupon;
    if (c) {
      const msg = c.status === 'active' ? `Use it within <b>${left(c.expiresAt)}</b> on a new booking or an active order.`
        : c.status === 'redeemed' ? `You used it on order <b>${esc(c.bookingId)}</b>. Thanks for sharing KARGADA!`
        : 'This coupon expired — coupons must be used within ' + st.hours + ' hours.';
      body.innerHTML = `<div class="coupon-card ${esc(c.status)}">
          <span>${c.status === 'active' ? 'Your coupon' : c.status === 'redeemed' ? 'Coupon used' : 'Coupon expired'}</span>
          <b>${esc(c.code)}</b><small>${c.pct}% off · ${msg}</small></div>
        ${c.status === 'active' ? '<div class="share-actions"><button class="btn secondary" type="button" data-copy-coupon>Copy code</button><button class="btn primary" type="button" data-use-coupon>Use on a booking</button></div>' : ''}
        <p class="muted small">One coupon per account for this promo.</p>`;
      return;
    }
    const verifiedNone = !(st.shares || []).some((x) => x.verified);
    body.innerHTML = `
      <ol class="share-steps"><li>Pick an app and share your personal KARGADA link.</li>
        <li>When <b>a friend opens your link</b>, your coupon appears here automatically.</li>
        <li>Use it within <b>${st.hours} hours</b> for <b>${st.pct}% off</b> your invoice.</li></ol>
      <div class="share-grid">${SHARE_APPS.map((a) => `
        <button type="button" class="share-btn sb-${a.id}" data-share-app="${a.id}" ${earn.links[a.id] ? '' : 'disabled'}>
          <span class="sb-dot" aria-hidden="true">${esc(a.name[0])}</span>${esc(a.name)}</button>`).join('')}</div>
      <label class="share-link"><span>Or copy your link</span>
        <span class="coupon-row"><input class="input" readonly value="${esc(earn.links.other || earn.links.facebook || '')}" id="shareLinkInput">
        <button class="btn secondary" type="button" data-copy-link>Copy</button></span></label>
      <p class="share-wait">${verifiedNone ? '<span class="dot-pulse"></span> Waiting for a friend to open your link…' : ''}</p>
      <p class="muted small">Only visits from other people count — link previews and your own clicks don't. One coupon per account.</p>`;
  }

  async function copyText(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch (e) { const i = $('#shareLinkInput'); if (i) { i.select(); } toast('Select the link and copy it.', true); }
  }

  function doShare(id) {
    const url = earn.links[id];
    if (!url) return;
    const t = encodeURIComponent(SHARE_TEXT), u = encodeURIComponent(url), tu = encodeURIComponent(SHARE_TEXT + ' ' + url);
    const open = (href) => window.open(href, '_blank', 'noopener,width=640,height=640');
    switch (id) {
      case 'facebook': return open('https://www.facebook.com/sharer/sharer.php?u=' + u);
      case 'x': return open('https://twitter.com/intent/tweet?text=' + t + '&url=' + u);
      case 'whatsapp': return open('https://wa.me/?text=' + tu);
      case 'viber': location.href = 'viber://forward?text=' + tu; return copyText(url, 'Link copied too — paste it in Viber if it didn\'t open.');
      case 'messenger':
        if (isMobile) { location.href = 'fb-messenger://share/?link=' + u; return; }
        copyText(url, 'Link copied — paste it in a Messenger chat.'); return open('https://www.messenger.com/');
      case 'instagram':
        copyText(url, 'Link copied — paste it in your Instagram story (link sticker), bio or a DM.');
        return isMobile ? (location.href = 'instagram://app') : open('https://www.instagram.com/');
      case 'wechat':
        copyText(url, 'Link copied — paste it in a WeChat chat or Moments.');
        if (isMobile) location.href = 'weixin://';
        return;
      default:
        if (navigator.share) return navigator.share({ title: 'KARGADA', text: SHARE_TEXT, url }).catch(() => {});
        return copyText(url, 'Link copied — paste it anywhere to share.');
    }
  }

  async function applyBookCoupon() {
    const code = $('#couponInput').value.trim();
    if (!code) { setBookCoupon(null, 'off'); updateFooter(); if (state.step === 3) renderBreakdown(); return; }
    try {
      const r = await api('/api/promo/check', { method: 'POST', body: JSON.stringify({ code, kind: 'regular' }) });
      state.couponMode = 'manual'; state.coupon = r.coupon;
      if (state.quote) await refreshQuote(); else setBookCoupon(r.coupon, 'manual');
    } catch (e) {
      state.coupon = null;
      setCouponMsg('#couponMsg', e.message, false);
    }
    updateFooter();
    if (state.step === 3) renderBreakdown();
  }

  function showIiPrice() {
    const base = ii.basePrice || 0;
    $('#iiPrice').innerHTML = ii.coupon && couponOff(base, ii.coupon)
      ? `${peso(r2(base - couponOff(base, ii.coupon)))} <s class="ii-was">${peso(base)}</s>` : peso(base);
  }

  async function applyIiCoupon() {
    const code = $('#iiCoupon').value.trim();
    const show = () => {
      const base = ii.basePrice || 0;
      $('#iiPrice').innerHTML = ii.coupon
        ? `${peso(r2(base - couponOff(base, ii.coupon)))} <s class="ii-was">${peso(base)}</s>` : peso(base);
    };
    if (!code) { ii.coupon = null; ii.couponMode = 'off'; setCouponMsg('#iiCouponMsg', ''); renderCouponChips(); show(); return; }
    try {
      const r = await api('/api/promo/check', { method: 'POST', body: JSON.stringify({ code, kind: 'interisland', total: ii.basePrice || undefined, route: iiRoute() }) });
      setIiCoupon(r.coupon, 'manual');
    } catch (e) { ii.coupon = null; setCouponMsg('#iiCouponMsg', e.message, false); renderCouponChips(); }
    show();
  }

  function wireEarn() {
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-share]')) { e.preventDefault(); openShare(); return; }
      const sa = e.target.closest('[data-share-app]'); if (sa) { doShare(sa.dataset.shareApp); return; }
      if (e.target.closest('[data-copy-link]')) { copyText($('#shareLinkInput').value, 'Link copied.'); return; }
      const inShare = e.target.closest('#shareSheet');
      const c = earn.status && (inShare ? earn.status.coupon : (earn.barCoupon || earn.status.coupon));
      if (e.target.closest('[data-copy-coupon]') && c) { copyText(c.code, 'Coupon code copied.'); return; }
      if (e.target.closest('[data-use-coupon]') && c) { closeModal($('#shareSheet')); useCoupon(c); }
    });
    $('#couponApply').addEventListener('click', applyBookCoupon);
    document.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-chip]');
      if (chip) {
        if (chip.dataset.chipKind === 'interisland') { $('#iiCoupon').value = chip.dataset.chip; applyIiCoupon(); }
        else { $('#couponInput').value = chip.dataset.chip; applyBookCoupon(); }
        return;
      }
      const rm = e.target.closest('[data-coupon-remove]');
      if (rm) {
        if (rm.closest('#iiCouponMsg')) { setIiCoupon(null, 'off'); return; }
        setBookCoupon(null, 'off'); updateFooter(); if (state.step === 3) renderBreakdown();
      }
    });
    $('#couponInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyBookCoupon(); } });
    $('#couponInput').addEventListener('input', () => {
      if (state.coupon && $('#couponInput').value.trim().toUpperCase() !== state.coupon.code) {
        state.coupon = null; state.couponMode = 'off'; setCouponMsg('#couponMsg', ''); renderCouponChips(); updateFooter(); if (state.step === 3) renderBreakdown();
      }
    });
    $('#iiCouponApply').addEventListener('click', applyIiCoupon);
    wireVouchers();
    wireNews();
    wireBell();
    $('#iiCoupon').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyIiCoupon(); } });
    clearInterval(earn.tick);
    earn.tick = setInterval(renderCouponBar, 30000);   // keep the countdown fresh
  }

  // ------------------------------------------------- notification bell --
  // Order updates, news and voucher reminders — in one bell for every user.
  const BELL_SEEN = 'kargada.bellSeen';
  const bell = { items: [], orders: [], timer: null };
  const ORDER_EV = { DRIVER_ASSIGNED: ['🧑‍✈️', 'Driver assigned'], ON_THE_WAY: ['🛣️', 'Driver on the way to pick-up'], PICKED_UP: ['📦', 'Cargo picked up'],
    IN_TRANSIT: ['🚚', 'Your cargo is in transit'], ON_FERRY: ['⛴️', 'Your cargo is on the RoRo ferry'], ARRIVED: ['📍', 'Truck arrived at drop-off'],
    DELIVERED: ['✅', 'Delivered'], CANCELLED: ['✖', 'Order cancelled'], NOTE: ['ℹ️', 'Trip update'] };
  const bellSeen = () => { try { return localStorage.getItem(BELL_SEEN) || ''; } catch (e) { return ''; } };
  const relTime = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }); };

  const SRV_ICON = { order_created: '📦', booking_confirmed: '✅', dispatch_submitted: '🚚', driver_assigned: '🚚', driver_changed: '🔁', vehicle_changed: '🔁',
    pickup_reminder: '⏰', cargo_picked_up: '📦', in_transit: '🛣️', delivery_delayed: '⏳', partial_delivery: '📍', delivery_completed: '✅',
    payment_verified: '₱', booking_cancelled: '✕', booking_rebooked: '🔁' };
  function bellItems() {
    const out = [];
    const srv = bell.server || { notifications: [], since: null };
    // Order updates since the Notification Center started come from the server (read state synced).
    srv.notifications.forEach((n) => out.push({ at: n.at, icon: SRV_ICON[n.event] || '•', title: n.title + (n.bookingId ? ' — ' + n.bookingId : ''), text: n.text,
      go: n.bookingId ? 'track:' + n.bookingId : 'orders', serverId: n.id, read: n.read }));
    for (const b of bell.orders) {
      const ev = [];
      if (b.confirmedAt) ev.push({ type: 'DRIVER_ASSIGNED', at: b.confirmedAt, text: b.driver ? b.driver.name + ' · ' + (b.driver.plateNumber || '') : '' });
      (b.trackEvents || []).forEach((e) => ev.push(e));
      if (b.completedAt) ev.push({ type: 'DELIVERED', at: b.completedAt, text: 'Thank you for booking with KARGADA!' });
      if (b.cancelledAt) ev.push({ type: 'CANCELLED', at: b.cancelledAt, text: b.cancelReason || '' });
      ev.forEach((e) => { if (srv.since && e.at >= srv.since) return; const [ic, label] = ORDER_EV[e.type] || ['•', 'Update'];
        out.push({ at: e.at, icon: ic, title: `${label} — ${b.id}`, text: [e.place, e.text].filter(Boolean).join(' · '), go: 'track:' + b.id }); });
    }
    (news.posts || []).forEach((p) => out.push({ at: p.date + 'T08:00:00+08:00', icon: '📰', title: p.title, text: p.tag, go: 'news' }));
    ((earn.status && earn.status.wallet) || []).forEach((c) => {
      const left = Date.parse(c.expiresAt) - Date.now();
      if (left > 0 && left < 3 * 3600e3) out.push({ at: new Date(Date.parse(c.expiresAt) - 3 * 3600e3).toISOString(), icon: '⏰', title: `Your ${couponName(c)} voucher expires soon`, text: 'Use it before ' + new Date(c.expiresAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }), go: 'vouchers' });
    });
    const claimable = (vch.list || []).filter((v) => v.state === 'available').length;
    if (claimable) out.push({ at: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), icon: '🎟️', title: `${claimable} voucher${claimable === 1 ? '' : 's'} ready to claim`, text: 'Claim and they apply automatically at checkout', go: 'vouchers' });
    return out.filter((x) => Date.parse(x.at) <= Date.now() + 60000).sort((a, z) => z.at.localeCompare(a.at)).slice(0, 30);
  }

  function renderBell() {
    bell.items = bellItems();
    const seen = bellSeen();
    const isUnread = (x) => (x.serverId ? !x.read : new Date(x.at).toISOString() > seen);
    const unread = bell.items.filter(isUnread).length;
    const c = $('#bellCount'); c.hidden = !unread; c.textContent = unread > 9 ? '9+' : unread;
    $('#bellList').innerHTML = bell.items.length ? bell.items.map((x, i) => `<li class="${isUnread(x) ? 'unread' : ''}" data-bell="${i}">
        <span class="bell-ic">${x.icon}</span><div><b>${esc(x.title)}</b>${x.text ? `<p>${esc(x.text)}</p>` : ''}<small>${relTime(x.at)}</small></div></li>`).join('')
      : '<li class="bell-empty">No notifications yet.</li>';
  }

  async function refreshBell() {
    try { bell.orders = (await api('/api/bookings')).bookings || []; } catch (e) { /* offline */ }
    try { bell.server = await api('/api/notifications'); } catch (e) { /* offline */ }
    if (!news.posts) await loadNews(true);
    if (!vch.list) { try { vch.list = (await api('/api/vouchers')).vouchers; } catch (e) { /* ignore */ } }
    renderBell();
  }

  /** Email / SMS order updates on or off (in-app updates always show here). */
  function wireNotifPrefs() {
    const box = $('#bellPrefs'); if (!box) return;
    api('/api/me/notification-prefs').then((p) => { $('#prefEmail').checked = p.email; $('#prefSms').checked = p.sms; box.hidden = false; }).catch(() => {});
    box.addEventListener('change', async () => {
      try { await api('/api/me/notification-prefs', { method: 'POST', body: JSON.stringify({ email: $('#prefEmail').checked, sms: $('#prefSms').checked }) }); toast('Notification settings saved.'); }
      catch (e) { toast(e.message, true); }
    });
  }

  function wireBell() {
    const panel = $('#bellPanel'), btn = $('#bellBtn');
    const close = () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = panel.hidden;
      panel.hidden = !open; btn.setAttribute('aria-expanded', String(open));
      if (open) refreshBell();
    });
    const readAll = () => {
      try { localStorage.setItem(BELL_SEEN, new Date().toISOString()); } catch (e) { /* ignore */ }
      if (bell.server && bell.server.unread) api('/api/notifications/read', { method: 'POST', body: JSON.stringify({ all: true }) }).then((r) => { bell.server = r; renderBell(); }).catch(() => {});
      renderBell();
    };
    $('#bellAll').addEventListener('click', readAll);
    wireNotifPrefs();
    $('#bellList').addEventListener('click', (e) => {
      const li = e.target.closest('[data-bell]'); if (!li) return;
      const it = bell.items[Number(li.dataset.bell)]; if (!it) return;
      close();
      if (it.serverId && !it.read) api('/api/notifications/read', { method: 'POST', body: JSON.stringify({ ids: [it.serverId] }) }).then((r) => { bell.server = r; renderBell(); }).catch(() => {});
      if (it.go.startsWith('track:')) openRealTracking(it.go.slice(6)); else showView(it.go);
    });
    document.addEventListener('click', (e) => { if (!panel.hidden && !e.target.closest('.bell-wrap')) close(); });
    // Opening the panel marks everything read after a moment.
    btn.addEventListener('click', () => setTimeout(() => { if (!panel.hidden) readAll(); }, 2500));
    refreshBell();
    bell.timer = setInterval(() => { if (!document.hidden) refreshBell(); }, 60000);
  }

  // -------------------------------------------------------------- news --
  const NEWS_SEEN = 'kargada.newsSeen';
  const news = { posts: null };
  const newsDate = (d) => new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' });

  async function loadNews(badgeOnly) {
    try { if (!news.posts) news.posts = (await api('/api/news')).posts; } catch (e) { if (!badgeOnly) $('#newsList').innerHTML = '<div class="empty">Could not load news right now.</div>'; return; }
    let seen = ''; try { seen = localStorage.getItem(NEWS_SEEN) || ''; } catch (e) { /* storage off */ }
    const unread = news.posts.filter((p) => p.date > seen).length;
    const b = $('#newsBadge'); b.hidden = !unread || !badgeOnly; b.textContent = unread;
    if (badgeOnly) return;
    try { localStorage.setItem(NEWS_SEEN, news.posts[0].date); } catch (e) { /* storage off */ }
    $('#newsList').innerHTML = news.posts.map((p, i) => `
      <article class="news-card${i === 0 ? ' lead' : ''}">
        <img class="news-img" src="${esc(p.image)}" alt="${esc(p.title)} — poster" loading="lazy" width="1080" height="1080">
        <div class="news-body">
          <div class="news-meta"><span class="news-tag">${esc(p.tag)}</span><span>${newsDate(p.date)}</span></div>
          <h3>${esc(p.title)}</h3>
          ${p.body.map((t) => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('')}
          <div class="news-actions">
            <button class="btn primary" type="button" data-news-cta="${esc(p.cta.action)}">${esc(p.cta.label)}</button>
            <a class="btn secondary" href="${esc(p.image)}" download="KARGADA-${esc(p.id)}.jpg">Download poster</a>
            <button class="btn ghost" type="button" data-open-share>Share KARGADA</button>
          </div>
        </div>
      </article>`).join('');
  }

  function wireNews() {
    $('#newsList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-news-cta]'); if (!b) return;
      const a = b.dataset.newsCta;
      if (a === 'share') { openShare(); return; }
      showView(a === 'vouchers' ? 'vouchers' : a === 'interisland' ? 'interisland' : a === 'orders' ? 'orders' : 'book');
    });
    loadNews(true);
  }

  // ---------------------------------------------------------- vouchers --
  const vch = { list: null, tick: null };
  const SCISSORS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>';
  const SCOPE_LABEL = { interisland: 'Interisland only', regular: 'City / provincial only' };
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
  const longLeft = (iso) => {
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 0) return 'ended';
    const d = Math.floor(ms / 86400e3), h = Math.floor((ms % 86400e3) / 3600e3), m = Math.floor((ms % 3600e3) / 60e3), sec = Math.floor((ms % 60e3) / 1000);
    return d ? `${d}d ${h}h ${m}m` : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  async function loadVouchers() {
    try { vch.list = (await api('/api/vouchers')).vouchers; } catch (e) { $('#voucherList').innerHTML = '<div class="empty">Could not load vouchers right now.</div>'; return; }
    renderVouchers();
  }

  function renderVoucherBadge() {
    const n = (vch.list || []).filter((v) => v.state === 'available' || v.state === 'share').length;
    const b = $('#voucherBadge'); b.hidden = !n; b.textContent = n;
  }

  function renderVouchers() {
    renderVoucherBadge();
    const el = $('#voucherList');
    if (!el || !vch.list) return;
    const order = { available: 0, share: 0, claimed: 1, locked: 2, soon: 2, used: 3, ineligible: 4, expired: 4, ended: 5 };
    const list = [...vch.list].sort((a, b) => (a.id === 'first10' ? -1 : b.id === 'first10' ? 1 : order[a.state] - order[b.state]));
    el.innerHTML = list.map((v) => {
      const cond = [v.minSpend ? '*Minimum spend of ' + peso(v.minSpend) : '*No minimum spend', v.cap ? 'Capped at ' + peso(v.cap) + (v.capIi && v.capIi !== v.cap ? ' (' + peso(v.capIi) + ' interisland)' : '') : '']
        .filter(Boolean).join(' · ');
      const c = v.coupon;
      let side = '', timer = '';
      if (v.state === 'available') {
        side = `<button class="btn primary vc-claim" type="button" data-claim="${esc(v.id)}">Claim</button>`;
        if (v.validTill) timer = `<span class="vc-timer" data-until="${esc(v.validTill)}">Ends in ${longLeft(v.validTill)}</span>`;
      } else if (v.state === 'share') {
        side = `<button class="btn primary vc-claim" type="button" data-open-share>Share to claim</button>`;
      } else if (v.state === 'claimed') {
        side = `<button class="btn primary vc-claim" type="button" data-use-voucher="${esc(c.code)}">Use now</button>`;
        timer = `<span class="vc-timer live" data-until="${esc(c.expiresAt)}">⏱ Use within ${longLeft(c.expiresAt)}</span>`;
      } else {
        const label = { used: 'Used', expired: 'Expired', ended: 'Ended', soon: 'Soon', ineligible: 'Not eligible', locked: 'Locked' }[v.state];
        side = `<span class="vc-state">${label}</span>`;
      }
      const note = v.state === 'claimed' ? `<span class="vc-codebox"><b class="vc-code">${esc(c.code)}</b><button class="text-btn" type="button" data-copy-code="${esc(c.code)}">Copy</button></span>`
        : v.state === 'used' && c ? 'Used on order ' + esc(c.bookingId || '')
        : v.state === 'ineligible' ? 'For first-time customers — your account already has a booking.'
        : v.state === 'locked' ? 'Unlocks after your first completed booking — salamat, suki!'
        : v.state === 'soon' && v.validFrom ? 'Claim from ' + fmtDate(v.validFrom)
        : v.state === 'share' || (v.id === 'share' && v.state !== 'expired') ? 'Share your KARGADA link — when a friend opens it, this voucher is yours.'
        : `Timer: ${v.hours} hours from the moment you claim.`;
      const till = v.state === 'claimed' ? 'Expires: ' + new Date(c.expiresAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : v.validTill ? 'Valid till: ' + fmtDate(v.validTill) : 'Valid while the promo runs';
      const dim = ['used', 'expired', 'ended', 'ineligible'].includes(v.state);
      return `<div class="voucher-wrap${dim ? ' dim' : ''}${v.firstBooking ? ' hero' : ''}"><article class="voucher">
        <div class="vc-logo"><img src="/brand/kargada-icon.svg" alt="" width="34" height="34"><span>KARGADA</span></div>
        <div class="vc-body">
          <span class="vc-type">${esc(v.type)}${v.tag ? ` <em class="vc-tag">${esc(v.tag)}</em>` : ''}</span>
          <b class="vc-title">${esc(v.title)}</b>
          <span class="vc-cond">${esc(cond)}</span>
          ${v.scope !== 'all' ? `<span class="vc-scope">${esc(SCOPE_LABEL[v.scope] || v.scope)}</span>` : v.firstBooking ? '<span class="vc-scope">First booking only</span>' : v.returning ? '<span class="vc-scope">Returning customers</span>' : ''}
          <span class="vc-till">${esc(till)} ${timer}</span>
          ${v.state === 'claimed' ? note : `<span class="vc-note">${note}</span>`}
        </div>
        <div class="vc-cut" aria-hidden="true">${SCISSORS}</div>
        <div class="vc-side">${side}</div>
      </article></div>`;
    }).join('');
  }

  function tickVouchers() {
    $$('#voucherList [data-until]').forEach((t) => {
      const live = t.classList.contains('live');
      const l = longLeft(t.dataset.until);
      if (l === 'ended') { loadVouchers(); loadPromo(); return; }
      t.textContent = (live ? '⏱ Use within ' : 'Ends in ') + l;
    });
  }

  /** Put a claimed code on the right booking form. */
  function useCoupon(c) {
    if (c.scope === 'interisland' || $('#iiSheet').classList.contains('open')) {
      $('#iiCoupon').value = c.code;
      if ($('#iiSheet').classList.contains('open')) { applyIiCoupon(); return; }
      earn.pendingIi = c.code;
      showView('interisland');
      toast('Pick a route and truck — your voucher is added when you book.');
      return;
    }
    $('#couponInput').value = c.code;
    showView('book'); applyBookCoupon();
    toast(state.step === 3 ? 'Voucher applied.' : 'Voucher added — it comes off your total when you book.');
  }

  function usePendingIi() {
    ii.couponMode = 'auto';
    if (!earn.pendingIi) { autoPickIi(); return; }
    $('#iiCoupon').value = earn.pendingIi;
    earn.pendingIi = null;
    applyIiCoupon();
  }

  // ------------------------------------------- automatic voucher pick --
  // couponMode: 'auto' (we pick the best usable voucher), 'manual' (the
  // customer chose one) or 'off' (they removed it).
  const couponWanted = () => (state.couponMode === 'off' ? '' : state.couponMode === 'manual' && state.coupon ? state.coupon.code : 'auto');

  function voucherLine(c, how, kind) {
    const full = c.fixed || 0;
    const note = Number.isFinite(c.off) ? ` · <b>−${peso(c.off)}</b>` : '';
    return `✓ ${how === 'auto' ? 'Best voucher applied automatically' : 'Voucher applied'}: <b>${esc(couponName(c, kind))}</b> (${esc(c.code)})${note} · expires in ${left(c.expiresAt)}
      <button type="button" class="link-btn coupon-remove" data-coupon-remove>Remove</button>`;
  }

  function setBookCoupon(c, mode, error) {
    if (mode) state.couponMode = mode;
    state.coupon = c || null;
    $('#couponInput').value = c ? c.code : '';
    const el = $('#couponMsg');
    if (c) {
      const short = state.quote && c.minSpend && state.quote.total < c.minSpend;
      el.innerHTML = short ? `This voucher needs a minimum spend of ${peso(c.minSpend)}. <button type="button" class="link-btn coupon-remove" data-coupon-remove>Remove</button>`
        : voucherLine(c, state.couponMode);
      el.className = 'coupon-msg ' + (short ? 'bad' : 'ok');
    } else if (error) setCouponMsg('#couponMsg', error, false);
    else setCouponMsg('#couponMsg', state.couponMode === 'off' ? 'No voucher on this booking.' : '', true);
    renderCouponChips();
  }

  function setIiCoupon(c, mode) {
    if (mode) ii.couponMode = mode;
    ii.coupon = c || null;
    $('#iiCoupon').value = c ? c.code : '';
    const el = $('#iiCouponMsg');
    if (c) { el.innerHTML = voucherLine(c, ii.couponMode, 'interisland'); el.className = 'coupon-msg ok'; }
    else setCouponMsg('#iiCouponMsg', ii.couponMode === 'off' ? 'No voucher on this booking.' : '', true);
    showIiPrice();
    renderCouponChips();
  }

  const iiRoute = () => (ii.pick ? { ...ii.pick, pickup: ii.pickup, dropoff: ii.dropoff } : null);

  /** City bookings: the quote endpoint picks the voucher (refreshQuote). */
  async function autoPickBook() {
    if (state.couponMode !== 'auto' || !state.quote) return;
    await refreshQuote();
  }

  async function autoPickIi() {
    if (ii.couponMode !== 'auto' || !ii.basePrice || !ii.pick) return;
    let c = null;
    try { c = (await api('/api/promo/best', { method: 'POST', body: JSON.stringify({ kind: 'interisland', route: iiRoute() }) })).coupon; } catch (e) { c = null; }
    if (ii.couponMode === 'auto') setIiCoupon(c, 'auto');
  }

  /** "Your vouchers" chips under each coupon box, to switch between them. */
  function renderCouponChips() {
    const wallet = (earn.status && earn.status.wallet) || [];
    const draw = (sel, kind, current) => {
      const box = $(sel); if (!box) return;
      const list = wallet.filter((c) => c.scope === 'all' || c.scope === kind);
      box.hidden = !list.length;
      box.innerHTML = list.length ? '<span>Your vouchers:</span>' + list.map((c) =>
        `<button type="button" class="coupon-chip${current && current.code === c.code ? ' on' : ''}" data-chip-kind="${kind}" data-chip="${esc(c.code)}">${esc(couponName(c, kind))}${c.minSpend ? ' · min ' + peso(c.minSpend) : ''}</button>`).join('') : '';
    };
    draw('#couponChips', 'regular', state.coupon);
    draw('#iiCouponChips', 'interisland', ii.coupon);
  }

  function wireVouchers() {
    $('#voucherList').addEventListener('click', async (e) => {
      const cl = e.target.closest('[data-claim]');
      if (cl) {
        cl.disabled = true; cl.textContent = 'Claiming…';
        try {
          const r = await api('/api/vouchers/claim', { method: 'POST', body: JSON.stringify({ id: cl.dataset.claim }) });
          toast('Voucher claimed! Code ' + r.coupon.code + ' — the timer has started.');
        } catch (err) { toast(err.message, true); }
        await loadVouchers(); loadPromo();
        return;
      }
      const cp = e.target.closest('[data-copy-code]');
      if (cp) { copyText(cp.dataset.copyCode, 'Voucher code copied.'); return; }
      const use = e.target.closest('[data-use-voucher]');
      if (use) {
        const v = vch.list.find((x) => x.coupon && x.coupon.code === use.dataset.useVoucher);
        if (v) useCoupon(v.coupon);
      }
    });
    clearInterval(vch.tick);
    vch.tick = setInterval(() => { if ($('#view-vouchers').classList.contains('active')) tickVouchers(); }, 1000);
  }

  // ----------------------------------------------------- promo poster --
  // Teaser for the promo posted on Dec 8, 2026. Pops up once a day until
  // closed (✕, "Got it", backdrop or Esc); the banner strip reopens it.
  const promo = {
    key: 'kargada.promo.2026-12-08',

    today: () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10),
    dismiss() { try { localStorage.setItem(this.key, this.today()); } catch (e) { /* storage off */ } },
    seenToday() { try { return localStorage.getItem(this.key) === this.today(); } catch (e) { return false; } },
    open() { openModal($('#promoSheet')); setTimeout(() => $('#promoSheet .promo-close').focus(), 50); },
    maybeShow() {
      const st = earn.status;
      const relevant = st && (st.active || Date.now() < Date.parse(st.startsAt));
      if (relevant && !this.seenToday() && !(st.coupon && st.coupon.status === 'redeemed')) setTimeout(() => this.open(), 1200);
    }
  };

  function wireModals() {
    $$('.modal-backdrop').forEach((bd) =>
      bd.addEventListener('click', (e) => {
        if (e.target === bd || e.target.closest('[data-close]')) closeModal(bd);
      }));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') $$('.modal-backdrop.open').forEach(closeModal);
    });
  }

  // -------------------------------------------------------------- wire --
  function showView(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'orders') loadOrders();
    if (name === 'interisland') loadInterisland();
    if (name === 'vouchers') loadVouchers();
    if (name === 'news') loadNews();
    const t = $('.tab[data-view="' + name + '"]'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (name === 'book' && map) setTimeout(() => map.resize(), 50);
  }

  function wireUI() {
    attachAutocomplete($('#pickupInput'), $('#pickupSuggest'), (picked) => {
      state.pickup = picked;
      refreshRoute();
    }, spotOptions($('#pickupInput'), $('#locateBtn'), 'Pin your pick-up', () => state.pickup, (spot) => { state.pickup = spot; }));
    $('#pickupInput').addEventListener('input', () => {
      if (state.pickup && $('#pickupInput').value !== state.pickup.label) { state.pickup = null; refreshRoute(); }
    });
    wirePinMap();

    $('#addStopBtn').addEventListener('click', () => {
      if (state.destinations.length >= MAX_STOPS) return toast('Up to ' + MAX_STOPS + ' stops per order.', true);
      state.destinations.push(null);
      renderDestinations();
      const inputs = $$('#destinations .stop-input');
      inputs[inputs.length - 1].focus();
    });

    $('#locateBtn').addEventListener('click', () => {
      useMyLocation($('#locateBtn'), $('#pickupInput'), (spot) => { state.pickup = spot; return () => state.pickup === spot; });
    });

    $('#vehicleList').addEventListener('click', (e) => {
      const card = e.target.closest('.vcard');
      if (card) {
        const id = card.dataset.id;
        selectVehicle(id);   // re-renders the strip synchronously
        const fresh = $(`#vehicleList [data-id="${id}"]`);
        if (fresh) fresh.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    });
    $('#vehicleList').addEventListener('scroll', updateVehNav, { passive: true });
    window.addEventListener('resize', updateVehNav);
    const page = (dir) => {
      const s = $('#vehicleList');
      s.scrollBy({ left: dir * (s.clientWidth - 60), behavior: 'smooth' });
    };
    $('#vehPrev').addEventListener('click', () => page(-1));
    $('#vehNext').addEventListener('click', () => page(1));

    $('#serviceList').addEventListener('change', async (e) => {
      const id = e.target.dataset.id;
      if (!id) return;
      if (e.target.checked) { if (!state.services.includes(id)) state.services.push(id); }
      else state.services = state.services.filter((s) => s !== id);
      await refreshQuote();
    });

    $('#driverPrefs').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pref]');
      if (!btn) return;
      state.driverPreference = btn.dataset.pref;
      renderDriverPrefs();
      $('#assignDriver').hidden = state.driverPreference !== 'assign';
      refreshSteps();
      await refreshQuote();
    });

    wireTimeModes();

    $$('[data-pay]').forEach((btn) =>
      btn.addEventListener('click', () => {
        $$('[data-pay]').forEach((b) => b.classList.toggle('active', b === btn));
        state.paymentMethod = btn.dataset.pay;
      }));

    $('#nextBtn').addEventListener('click', handleNext);
    $('#bookNowBtn').addEventListener('click', () => {
      closeModal($('#quoteSheet'));
      state.bookedSig = routeSig();
      goToStep(2);
    });
    $$('[data-back]').forEach((b) => b.addEventListener('click', () => goToStep(Number(b.dataset.back))));
    $('#stepper').addEventListener('click', (e) => {
      const st = e.target.closest('.step');
      if (st && !st.disabled) goToStep(Number(st.dataset.step));
    });
    // Re-check requirements as the customer types or ticks boxes.
    $('.panel').addEventListener('input', refreshSteps);
    $('.panel').addEventListener('change', refreshSteps);
    $('#quoteConsent').addEventListener('change', refreshSteps);
    refreshSteps();

    $('#recommendBtn').addEventListener('click', () => {
      $('#recResult').innerHTML = '';
      openModal($('#recommendSheet'));
    });

    $('#confirmCancelBtn').addEventListener('click', confirmCancel);
    $('#iiOrigins').addEventListener('click', (e) => {
      const b = e.target.closest('[data-from]'); if (!b) return;
      ii.from = b.dataset.from; renderInterisland();
    });
    $('#iiRows').addEventListener('click', (e) => {
      const c = e.target.closest('.ii-cell'); if (c) openInterisland(c.dataset.to, Number(c.dataset.v));
    });
    $('#iiBook').addEventListener('click', bookInterisland);
    $('#iiChangeAddr').addEventListener('click', () => { closeModal($('#iiSheet')); $('#iisPickup').focus(); });
    wireConsent($('#quoteConsent'), $('#bookNowBtn'));
    renderLegalFooter();
    wireConsent($('#iiConsent'), $('#iiBook'));

    $$('.tab').forEach((t) => t.addEventListener('click', () => { showView(t.dataset.view); closeNav(); }));
    wireNav();
    wireModeSwitch();
    wireStopContacts();
    $('#senderName').addEventListener('change', syncPickupContact);
    $('#senderPhone').addEventListener('change', syncPickupContact);
    $('#vehMore').addEventListener('click', () => { state.vehAll = !state.vehAll; renderVehicles(); });

    wireModals();
    $$('[data-open-promo]').forEach((b) => b.addEventListener('click', () => promo.open()));
    $('#promoBook').addEventListener('click', () => { closeModal($('#promoSheet')); showView('book'); });
    wireRecommender();
  }

  // ---------------------------------------------------- mobile menu --
  function openNav() {
    const d = $('#navDrawer');
    $('#navScrim').hidden = false;
    requestAnimationFrame(() => { document.body.classList.add('nav-open'); });
    d.setAttribute('aria-hidden', 'false');
    $('#navToggle').setAttribute('aria-expanded', 'true');
    setTimeout(() => { const a = $('.nd-item.active', d) || $('.nd-item', d); if (a) a.focus(); }, 60);
  }
  function closeNav() {
    if (!document.body.classList.contains('nav-open')) return;
    document.body.classList.remove('nav-open');
    $('#navDrawer').setAttribute('aria-hidden', 'true');
    $('#navToggle').setAttribute('aria-expanded', 'false');
    setTimeout(() => { if (!document.body.classList.contains('nav-open')) $('#navScrim').hidden = true; }, 250);
  }
  function wireNav() {
    $('#navToggle').addEventListener('click', () => (document.body.classList.contains('nav-open') ? closeNav() : openNav()));
    $('#navClose').addEventListener('click', closeNav);
    $('#navScrim').addEventListener('click', closeNav);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeNav(); });
    $('#ndLogout').addEventListener('click', () => $('#logoutBtn').click());
    window.matchMedia('(min-width: 861px)').addEventListener('change', (m) => { if (m.matches) closeNav(); });
  }

  /** Delivery is live; Ride launches in 2027. */
  function wireModeSwitch() {
    $$('[data-mode-svc]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.modeSvc === 'ride') {
        toast('KARGADA Ride is coming soon (2027). See News for updates.');
        return;
      }
      showView('book');
    }));
  }

  /** Pay-after-trip shows only for accounts KARGADA approved. */
  function showPayLater(on) {
    $$('[data-pay="billed"]').forEach((b) => { b.hidden = !on; });
    $$('[data-paylater-note]').forEach((n) => { n.hidden = !on; });
    const opt = document.querySelector('#iiPay option[value="billed"]');
    if (opt) { opt.hidden = !on; opt.disabled = !on; }
    if (!on && state.paymentMethod === 'billed') {
      state.paymentMethod = 'bank';
      $$('[data-pay]').forEach((b) => b.classList.toggle('active', b.dataset.pay === 'bank'));
    }
  }

  // -------------------------------------------------------------- boot --

  // ------------------------------------------------- booking draft (survives refresh) --
  // Everything the customer typed or pinned on the Book page is kept in this browser
  // so a refresh, a closed tab or a dropped connection doesn't erase it. Cleared when
  // the order is placed or "Start new booking" is tapped. Expires after 24 hours.
  const DRAFT_TTL = 24 * 3600e3;
  const DRAFT_FIELDS = ['senderName', 'senderPhone', 'senderEmail', 'senderCompany', 'senderAddress', 'senderTin', 'notes', 'assignDriver'];
  const draftKey = () => 'kargada.draft.' + ((state.user && state.user.id) || 'me');
  const okSpot = (p) => p && typeof p.label === 'string' && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
  let draftLast = '';
  let draftOn = false;

  function draftSnapshot() {
    const typedStops = $$('#destinations .stop-input').map((i) => i.value);
    const fields = {};
    DRAFT_FIELDS.forEach((id) => { const el = document.getElementById(id); if (el) fields[id] = el.value; });
    const sig = document.getElementById('requireSig');
    return {
      v: 1, at: Date.now(),
      pickup: state.pickup, destinations: state.destinations,
      vehicleId: state.vehicleId, services: state.services, driverPreference: state.driverPreference,
      schedulingMode: state.schedulingMode, quickOption: state.quickOption, schedAt: state.schedAt, fullDayAt: state.fullDayAt,
      paymentMethod: state.paymentMethod, step: state.step, recommender: state.recommender,
      typed: { pickup: ($('#pickupInput') || {}).value || '', stops: typedStops },
      fields, requireSig: sig ? sig.checked : true
    };
  }
  function draftHasContent(d) {
    return Boolean(d.pickup || d.destinations.some(Boolean) || d.typed.pickup.trim() || d.typed.stops.some((t) => t && t.trim()));
  }
  function saveDraft() {
    if (!draftOn || state.ckView) return;
    let d; try { d = draftSnapshot(); } catch (e) { return; }
    const body = JSON.stringify({ ...d, at: 0 });
    if (body === draftLast) return;
    draftLast = body;
    try {
      if (draftHasContent(d)) localStorage.setItem(draftKey(), JSON.stringify(d));
      else localStorage.removeItem(draftKey());
    } catch (e) { /* storage full or off: nothing to keep */ }
  }
  function clearDraft() {
    draftOn = false;
    try { localStorage.removeItem(draftKey()); } catch (e) { /* ignore */ }
  }
  function readDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey()) || 'null');
      if (!d || d.v !== 1 || Date.now() - d.at > DRAFT_TTL) return null;
      return d;
    } catch (e) { return null; }
  }
  /** Put a saved draft back into the form state (before the form is drawn). */
  function applyDraft(d) {
    const ids = new Set(((state.config && state.config.fleet) || []).map((v) => v.id));
    const svc = new Set(((state.config && state.config.services) || []).map((x) => x.id));
    state.pickup = okSpot(d.pickup) ? d.pickup : null;
    const dests = Array.isArray(d.destinations) ? d.destinations.slice(0, MAX_STOPS).map((x) => (okSpot(x) ? x : null)) : [null];
    state.destinations = dests.length ? dests : [null];
    if (d.vehicleId && ids.has(d.vehicleId)) state.vehicleId = d.vehicleId;
    if (Array.isArray(d.services)) {
      const locked = state.config.services.filter((x) => x.locked && x.included).map((x) => x.id);
      state.services = Array.from(new Set([...locked, ...d.services.filter((x) => svc.has(x))]));
    }
    if (d.driverPreference) state.driverPreference = d.driverPreference;
    if (d.paymentMethod) state.paymentMethod = d.paymentMethod;
    if (d.recommender) state.recommender = Object.assign(state.recommender, d.recommender);
    // Times in the past are dropped: the customer picks again.
    const now = Date.now();
    if (d.schedulingMode === 'schedule' && d.schedAt > now) { state.schedulingMode = 'schedule'; state.schedAt = d.schedAt; }
    else if (d.schedulingMode === 'fullday' && d.fullDayAt > now) { state.schedulingMode = 'fullday'; state.fullDayAt = d.fullDayAt; }
    else if (d.schedulingMode === 'quick') { state.schedulingMode = 'quick'; state.quickOption = Number(d.quickOption) || 0; }
    return d;
  }
  /** After the form is drawn: typed text, contact fields, then the route and price. */
  async function finishDraftRestore(d) {
    if (!state.pickup && d.typed && d.typed.pickup) $('#pickupInput').value = d.typed.pickup;
    if (state.pickup) $('#pickupInput').value = state.pickup.label;
    const stops = $$('#destinations .stop-input');
    ((d.typed && d.typed.stops) || []).forEach((t, i) => { if (stops[i] && !state.destinations[i] && t) stops[i].value = t; });
    Object.entries(d.fields || {}).forEach(([id, v]) => { const el = document.getElementById(id); if (el && v) el.value = v; });
    const sig = document.getElementById('requireSig'); if (sig && typeof d.requireSig === 'boolean') sig.checked = d.requireSig;
    renderServices(); renderDriverPrefs(); renderTimeMode();
    if (state.pickup && state.destinations.some(Boolean)) await refreshRoute();
    if (state.vehicleId) await selectVehicle(state.vehicleId);
    refreshSteps();
    if (state.pickup || state.destinations.some(Boolean)) {
      toast(d.step > 1 ? 'We kept your booking details — tap Continue to pick up where you left off.' : 'We kept your booking details.');
    }
  }
  function wireDraft() {
    draftOn = true;
    const view = document.getElementById('view-book');
    if (view) ['input', 'change', 'click'].forEach((ev) => view.addEventListener(ev, () => setTimeout(saveDraft, 0), true));
    setInterval(saveDraft, 1500);                       // catches map pins and async picks
    window.addEventListener('pagehide', saveDraft);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraft(); });
  }

  async function boot() {
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
      $('#whoAmI').textContent = me.user.name;
      $('#whoAmI').dataset.initials = String(me.user.name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      $('#adminLink').hidden = me.user.role !== 'admin' && me.user.role !== 'staff';
      $('#ndAdmin').hidden = $('#adminLink').hidden;
      $('#ndName').textContent = me.user.name || 'KARGADA';
      $('#ndEmail').textContent = me.user.email || (me.user.phone ? '+63 ' + me.user.phone : '');
      // Prefill the order contact from the account.
      $('#senderName').value = me.user.name || '';
      $('#senderPhone').value = me.user.phone || '';
      $('#senderEmail').value = me.user.email || '';
      showPayLater(!!me.user.payLater || me.user.role === 'admin' || me.user.role === 'staff');
    } catch (err) { return; }
    $('#logoutBtn').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      location.href = '/login';
    });

    try {
      state.config = await api('/api/config');
    } catch (err) {
      return toast('Could not reach the KARGADA service.', true);
    }
    state.services = state.config.services.filter((s) => s.included).map((s) => s.id);
    state.pickupAt = new Date(Date.now() + 30 * 60000).toISOString();
    const draft = readDraft();
    if (draft) { try { applyDraft(draft); } catch (e) { console.warn('[kargada] draft ignored', e); } }

    // The form comes first so it works even if the map can't start.
    renderDestinations();
    renderVehicles();
    renderServices();
    renderDriverPrefs();
    renderFleetPage();
    updateFooter();
    wireUI();
    if (window.KG_GMAPS) { try { await Promise.race([window.KG_GMAPS.ready, new Promise((r) => setTimeout(r, 6000))]); } catch (e) { /* standard map */ } }
    try { initMap(); } catch (err) { console.error('[kargada] map init failed', err); }

    // Links from the invoice / finding pages: /#track=KG-… or /#orders
    const m = location.hash.match(/^#track=([A-Za-z0-9-]+)$/);
    if (m) {
      history.replaceState(null, '', '/');
      showView('orders');
      try {
        const booking = await api('/api/bookings/' + encodeURIComponent(m[1]));
        if (booking.status === 'CONFIRMED') openTracking(booking);
      } catch (err) { toast('Order not found.', true); }
    } else if (location.hash === '#orders') {
      history.replaceState(null, '', '/');
      showView('orders');
    } else if (location.hash === '#vouchers' || location.hash === '#news') {
      const v = location.hash.slice(1);
      history.replaceState(null, '', '/');
      showView(v);
    }

    wireConfirm();
    await recoverCheckout();
    if (!state.ckView) {
      if (draft) { try { await finishDraftRestore(draft); } catch (e) { console.warn('[kargada] draft restore failed', e); } }
      wireDraft();
    }

    // Bring back the live card for any order still searching or in progress.
    resumeLiveOrder();
    wireEarn();
    loadPromo().then(() => { if (!state.ckView) promo.maybeShow(); });   // never over a booking confirmation
    loadVouchers();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
