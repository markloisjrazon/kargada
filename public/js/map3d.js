/* KARGADA — shared map setup: base style and 3D buildings.
 * The style comes from the server (<meta name="kg-map">): MapTiler Streets when a
 * MapTiler key is set (it already contains 3D buildings), otherwise OpenFreeMap.
 * When a style has no 3D building layer, one is added from its building data.
 * Maps open slightly tilted so buildings stand out when zoomed in. */
(function () {
  'use strict';
  const meta = document.querySelector('meta[name="kg-map"]');
  const FALLBACK = 'https://tiles.openfreemap.org/styles/positron';
  const PITCH = 45;

  function style() { return (meta && meta.content) || FALLBACK; }

  function addBuildings(map) {
    let layers;
    try { layers = map.getStyle().layers || []; } catch (e) { return; }
    if (layers.some((l) => l.type === 'fill-extrusion')) return;          // style already has 3D buildings
    const flat = layers.find((l) => l['source-layer'] === 'building');
    if (!flat) return;
    const label = layers.find((l) => l.type === 'symbol' && l.layout && l.layout['text-field']);
    try {
      map.addLayer({
        id: 'kg-3d-buildings', type: 'fill-extrusion', source: flat.source, 'source-layer': 'building', minzoom: 14,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': '#d9dde6',
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_height'], ['get', 'height'], 6]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
          'fill-extrusion-opacity': 0.75
        }
      }, label && label.id);
    } catch (e) { /* the map still works in 2D */ }
  }

  /** Options every KARGADA map starts with (callers' options win). */
  function options(extra) {
    return Object.assign({ style: style(), pitch: PITCH, maxPitch: 70 }, extra || {});
  }

  function enhance(map) {
    if (!map) return map;
    map.on('load', () => addBuildings(map));
    return map;
  }

  window.KG_MAP = { style, options, enhance, PITCH };
})();
