/* ===================================================================
   KARGADA — line-art vehicle glyphs
   A single stroke weight and a shared 52×28 grid keep the fleet
   visually consistent at any size.
   =================================================================== */
(function (global) {
  'use strict';

  const wrap = (body) =>
    `<svg class="veh-glyph" viewBox="0 0 52 28" fill="none" stroke="currentColor"
      stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true">${body}</svg>`;

  const wheel = (cx) =>
    `<circle cx="${cx}" cy="21" r="3.1"/><circle cx="${cx}" cy="21" r=".8"/>`;

  /** Ground contact line, broken around each wheel. */
  const floor = (segments) => segments.map(([a, b]) => `<path d="M${a} 21H${b}"/>`).join('');

  const ICONS = {
    // Low saloon body with a raked screen.
    sedan: wrap(`
      <path d="M5 21v-2.6c0-1.5.9-2.5 2.4-2.9l5.1-1.3 4.2-3.6c.8-.7 1.7-1 2.8-1h9c1.1 0 2 .3 2.8 1l4.2 3.6 5.1 1.3c1.5.4 2.4 1.4 2.4 2.9V21"/>
      <path d="M17 14.2h18"/>
      <path d="M26 14.2V10"/>
      ${floor([[5, 11], [19, 29], [37, 47]])}
      ${wheel(15)}${wheel(33)}`),

    // Taller glasshouse, same footprint.
    suv: wrap(`
      <path d="M5 21v-4.2c0-1.4.9-2.4 2.3-2.8l4.8-1.2 3.6-4c.8-.8 1.7-1.2 2.9-1.2h11c1.2 0 2.1.4 2.9 1.2l3.6 4 4.8 1.2c1.4.4 2.3 1.4 2.3 2.8V21"/>
      <path d="M16 12.8h20"/>
      <path d="M26 12.8V7.6"/>
      ${floor([[5, 11], [19, 29], [37, 47]])}
      ${wheel(15)}${wheel(33)}`),

    // Compact high-roof van.
    van: wrap(`
      <path d="M6 21V9.4c0-.9.7-1.6 1.6-1.6h18.6c.9 0 1.6.7 1.6 1.6V21"/>
      <path d="M27.8 12.4h5.4c.8 0 1.5.3 2 .9l4.6 5.1c.4.5.7 1.1.7 1.8V21"/>
      <path d="M31 13.6v4.4h7"/>
      <path d="M10 12h13"/>
      ${floor([[6, 10], [18, 29], [37, 40.5]])}
      ${wheel(14)}${wheel(33)}`),

    // Cab with an open rear bed.
    pickup: wrap(`
      <path d="M5 21v-5.4c0-.8.5-1.4 1.3-1.6l4.2-1 3.6-3.8c.7-.8 1.6-1.2 2.7-1.2h7.4c1.1 0 2 .4 2.7 1.2l3.4 4"/>
      <path d="M16 13.4h12"/>
      <path d="M30.4 14.2H46v6.8"/>
      <path d="M30.4 17.6H46"/>
      ${floor([[5, 10], [18, 30], [38, 46]])}
      ${wheel(14)}${wheel(34)}`),

    // Four-wheeler with an enclosed box body.
    closedvan: wrap(`
      <path d="M5 21V8.6c0-.7.6-1.3 1.3-1.3h23.4c.7 0 1.3.6 1.3 1.3V21"/>
      <path d="M31 11.8h4.6c.8 0 1.5.3 2 .9l4.7 5.3c.4.4.6 1 .6 1.6V21"/>
      <path d="M34.4 13.2v4.4h7.2"/>
      <path d="M5 17.4h26"/>
      ${floor([[5, 9], [17, 32], [40, 44]])}
      ${wheel(13)}${wheel(36)}`),

    // Flat deck with removable side stakes.
    opentruck: wrap(`
      <path d="M4 21v-4.6h26V21"/>
      <path d="M4 16.4V11M11 16.4V11M18 16.4V11M25 16.4V11M30 16.4V11"/>
      <path d="M30 11.4h5.2c.8 0 1.5.3 2 .9l4.6 5.2c.4.4.6 1 .6 1.6V21"/>
      <path d="M33.6 12.8v4.4h7.2"/>
      ${floor([[4, 8], [16, 32], [40, 43]])}
      ${wheel(12)}${wheel(36)}`),

    // Six-wheeler forward-control truck.
    fwd: wrap(`
      <path d="M3 21V7.6c0-.7.6-1.2 1.2-1.2h26.6c.7 0 1.2.5 1.2 1.2V21"/>
      <path d="M32 10.8h4.8c.8 0 1.5.3 2 .9l4.8 5.6c.4.4.6 1 .6 1.6V21"/>
      <path d="M35.6 12.2v4.6h7.4"/>
      <path d="M3 17.2h29"/>
      ${floor([[3, 7], [15, 25], [33, 36], [44, 45]])}
      ${wheel(11)}${wheel(29)}${wheel(40)}`),

    // Ten-wheeler wing van: long body, side-opening panel.
    wingvan: wrap(`
      <path d="M2 21V6.8c0-.6.5-1.1 1.1-1.1h30.8c.6 0 1.1.5 1.1 1.1V21"/>
      <path d="M35 10.4h4.6c.8 0 1.5.3 2 .9l4.8 5.8c.4.4.6 1 .6 1.6V21"/>
      <path d="M38.4 11.8v4.6h7.4"/>
      <path d="M2 16.8h33"/>
      <path d="M6 5.7l4 5.4M18.5 5.7l4 5.4"/>
      ${floor([[2, 6], [14, 22], [30, 34], [42, 47]])}
      ${wheel(10)}${wheel(26)}${wheel(38)}`)
  };

  // The L300 shares the compact-van silhouette.
  ICONS.l300 = ICONS.van;

  global.KARGADA_ICONS = ICONS;
})(window);
