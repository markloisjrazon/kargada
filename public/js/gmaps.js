/* KARGADA — Google Maps mode.
 *
 * When the server provides a Google Maps browser key (<meta name="kg-gmaps">),
 * this loads Google Maps and installs a small adapter as window.maplibregl, so
 * the existing map code (route line, draggable pins, pin picker, tracking) runs
 * on a Google map without being rewritten. Without a key nothing happens and
 * the pages keep using MapLibre + MapTiler.
 *
 * It also offers Google place search (KG_GMAPS.suggest / KG_GMAPS.resolve) with
 * session tokens: typing and choosing one place counts as one search session.
 *
 * Google's terms: Google place results are shown only on a Google map, carry
 * Google's attribution, and their coordinates are not kept in the browser's
 * "recent places" list (see app.js).
 */
(function () {
  'use strict';
  const keyMeta = document.querySelector('meta[name="kg-gmaps"]');
  const KEY = keyMeta && keyMeta.content;
  if (!KEY) return;
  const MAP_ID = (document.querySelector('meta[name="kg-gmapid"]') || {}).content || 'DEMO_MAP_ID';

  let resolveReady;
  const ready = new Promise((res) => { resolveReady = res; });
  window.KG_GMAPS = { ready, on: true };
  // Hold the MapLibre style helper back: in Google mode the map is Google's.
  if (window.KG_MAP) window.KG_MAP.google = true;

  // Google's bootstrap loader (official inline loader, written out as a function).
  (function (g) {
    let h, a, k, p = 'The Google Maps JavaScript API', c = 'google', l = 'importLibrary', q = '__ib__', m = document, b = window;
    b = b[c] || (b[c] = {});
    const d = b.maps || (b.maps = {}), r = new Set(), e = new URLSearchParams();
    const u = () => h || (h = new Promise(async (f, n) => {
      a = m.createElement('script');
      e.set('libraries', [...r] + '');
      for (k in g) e.set(k.replace(/[A-Z]/g, (t) => '_' + t[0].toLowerCase()), g[k]);
      e.set('callback', c + '.maps.' + q);
      a.src = 'https://maps.' + c + 'apis.com/maps/api/js?' + e;
      d[q] = f;
      a.onerror = () => (h = n(Error(p + ' could not load.')));
      a.nonce = (m.querySelector('script[nonce]') || {}).nonce || '';
      m.head.append(a);
    }));
    d[l] ? console.warn(p + ' only loads once.') : (d[l] = (f, ...n) => r.add(f) && u().then(() => d[l](f, ...n)));
  })({ key: KEY, v: 'weekly', region: 'PH', language: 'en' });

  const ll = (c) => (Array.isArray(c) ? { lat: c[1], lng: c[0] } : { lat: Number(c.lat), lng: Number(c.lng) });

  async function start() {
    const [{ Map, InfoWindow }, { AdvancedMarkerElement }, core, places] = await Promise.all([
      google.maps.importLibrary('maps'), google.maps.importLibrary('marker'),
      google.maps.importLibrary('core'), google.maps.importLibrary('places')
    ]);

    // ------------------------------------------------------------------ map --
    class KMap {
      constructor(o) {
        const el = typeof o.container === 'string' ? document.getElementById(o.container) : o.container;
        this._handlers = {};
        this._sources = {};
        this.g = new Map(el, {
          mapId: MAP_ID, center: ll(o.center || [121.0, 14.6]), zoom: (o.zoom || 10) + 1,
          tilt: 45, heading: 0, gestureHandling: 'greedy', clickableIcons: false,
          mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
          zoomControl: true, rotateControl: true, cameraControl: false
        });
        this._loaded = false;
        google.maps.event.addListenerOnce(this.g, 'tilesloaded', () => { this._loaded = true; this._fire('load'); });
        this.g.addListener('dragstart', () => this._fire('movestart'));
        this.g.addListener('idle', () => this._fire('moveend'));
      }
      _fire(ev) { (this._handlers[ev] || []).forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }
      on(ev, fn) {
        if (ev === 'load' && this._loaded) { setTimeout(fn, 0); return this; }
        (this._handlers[ev] = this._handlers[ev] || []).push(fn); return this;
      }
      once(ev, fn) { const w = () => { this.off(ev, w); fn(); }; return this.on(ev, w); }
      off(ev, fn) { this._handlers[ev] = (this._handlers[ev] || []).filter((x) => x !== fn); return this; }
      addControl() { return this; }
      resize() { return this; }
      remove() { Object.values(this._sources).forEach((s) => s.lines.forEach((p) => p.setMap(null))); this._handlers = {}; }
      getCenter() { const c = this.g.getCenter(); const o = { lat: c.lat(), lng: c.lng() }; o.toArray = () => [o.lng, o.lat]; return o; }
      getZoom() { return this.g.getZoom() - 1; }
      getPitch() { return this.g.getTilt() || 0; }
      jumpTo(o) { if (o.center) this.g.setCenter(ll(o.center)); if (o.zoom != null) this.g.setZoom(o.zoom + 1); return this; }
      easeTo(o) { if (o.center) this.g.panTo(ll(o.center)); if (o.zoom != null) this.g.setZoom(Math.round(o.zoom + 1)); return this; }
      flyTo(o) { return this.easeTo(o); }
      fitBounds(b, o = {}) {
        const pad = typeof o.padding === 'number' ? o.padding : o.padding || 40;
        this.g.fitBounds(b._g(), pad);
        if (o.maxZoom != null) google.maps.event.addListenerOnce(this.g, 'idle', () => { if (this.g.getZoom() > o.maxZoom + 1) this.g.setZoom(o.maxZoom + 1); });
        return this;
      }
      // Route line: a "source" holds the line; each "layer" draws it once (casing + colour).
      addSource(id, s) { this._sources[id] = { data: s.data, lines: [] }; return this; }
      addLayer(l) {
        const s = this._sources[l.source]; if (!s) return this;
        const p = l.paint || {};
        const line = new google.maps.Polyline({ map: this.g, path: [], strokeColor: p['line-color'] || '#2f6bff', strokeWeight: p['line-width'] || 4,
          strokeOpacity: 1, clickable: false, zIndex: s.lines.length + 1 });
        s.lines.push(line); this._draw(l.source); return this;
      }
      getSource(id) { const me = this; return { setData(d) { me._sources[id].data = d; me._draw(id); } }; }
      _draw(id) {
        const s = this._sources[id];
        const coords = (s.data && s.data.geometry && s.data.geometry.coordinates) || [];
        const path = coords.map((c) => ({ lat: c[1], lng: c[0] }));
        s.lines.forEach((p) => p.setPath(path));
      }
      getStyle() { return { layers: [] }; }
      isStyleLoaded() { return this._loaded; }
      loaded() { return this._loaded; }
    }

    class LngLatBounds {
      constructor(sw, ne) { this.b = new google.maps.LatLngBounds(); if (sw) this.extend(sw); if (ne) this.extend(ne); }
      extend(c) { this.b.extend(ll(c)); return this; }
      _g() { return this.b; }
    }

    class Popup {
      constructor() { this.text = ''; this.iw = new InfoWindow({ headerDisabled: true }); }
      setText(t) { this.text = t; const d = document.createElement('div'); d.textContent = t; d.style.cssText = 'font:500 13px/1.35 Inter,system-ui,sans-serif;max-width:240px'; this.iw.setContent(d); return this; }
      remove() { this.iw.close(); return this; }
    }

    class Marker {
      constructor(o = {}) {
        this.el = o.element || document.createElement('div');
        if (o.anchor !== 'bottom') this.el.style.transform = 'translateY(50%)';   // MapLibre's default anchor is the centre
        this.m = new AdvancedMarkerElement({ content: this.el, gmpDraggable: Boolean(o.draggable) });
        this.popup = null;
        this.m.addListener('click', () => { if (this.popup && this.m.map) this.popup.iw.open({ anchor: this.m, map: this.m.map }); });
      }
      setLngLat(c) { this.m.position = ll(c); return this; }
      getLngLat() { const p = this.m.position; const lat = typeof p.lat === 'function' ? p.lat() : p.lat; const lng = typeof p.lng === 'function' ? p.lng() : p.lng; return { lat, lng }; }
      addTo(map) { this.m.map = map.g; return this; }
      remove() { this.m.map = null; if (this.popup) this.popup.remove(); return this; }
      setPopup(p) { this.popup = p; return this; }
      getPopup() { return this.popup; }
      getElement() { return this.el; }
      on(ev, fn) {
        const name = ev === 'dragstart' ? 'dragstart' : ev === 'dragend' ? 'dragend' : ev;
        this.m.addListener(name, fn); return this;
      }
    }

    class NavigationControl { constructor() {} }

    window.maplibregl = { Map: KMap, Marker, Popup, LngLatBounds, NavigationControl, supported: () => true, google: true };

    // ------------------------------------------------------------ places --
    let session = null;
    const newSession = () => (session = new places.AutocompleteSessionToken());

    /** Google suggestions for typed text → [{ name, region, label, placeId, source:'google', _p }] */
    async function suggest(text, near) {
      if (!session) newSession();
      const req = { input: text, sessionToken: session, includedRegionCodes: ['ph'], language: 'en', region: 'ph' };
      if (near && Number.isFinite(near.lat)) req.locationBias = { center: { lat: near.lat, lng: near.lng }, radius: 50000 };
      const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions(req);
      return (suggestions || []).filter((s) => s.placePrediction).slice(0, 6).map((s) => {
        const p = s.placePrediction;
        const main = (p.mainText && p.mainText.text) || p.text.text;
        const sec = (p.secondaryText && p.secondaryText.text) || '';
        return { name: main, region: sec.replace(/, Philippines$/, ''), label: p.text.text, placeId: p.placeId, source: 'google', _p: p };
      });
    }
    /** Location of a chosen suggestion (ends the search session). */
    async function resolve(r) {
      const place = r._p.toPlace();
      await place.fetchFields({ fields: ['location', 'formattedAddress', 'displayName'] });
      session = null;
      const name = (place.displayName && String(place.displayName)) || r.name;
      const addr = place.formattedAddress || r.label;
      return { label: addr.toLowerCase().startsWith(name.toLowerCase()) ? addr : name + ', ' + addr, name, region: r.region,
        lat: place.location.lat(), lng: place.location.lng(), source: 'google', placeId: r.placeId };
    }

    Object.assign(window.KG_GMAPS, { suggest, resolve, newSession });
    resolveReady(true);
  }

  start().catch((e) => {
    console.error('[kargada] Google Maps could not start — using the standard map.', e);
    window.KG_GMAPS.on = false;
    if (window.KG_MAP) window.KG_MAP.google = false;
    resolveReady(false);
  });
})();
