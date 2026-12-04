/* ===================================================================
   KARGADA — 3D vehicle illustrations
   Low-poly isometric vehicles built from shaded boxes, in neon blue,
   standing on a short stretch of road with a soft ground shadow.
   Hovering a .vcard (or anything with .drive) makes the road flow
   backwards and the wheels spin; the vehicle itself stays put.
   =================================================================== */
(function (global) {
  'use strict';

  const C = Math.cos(Math.PI / 6);
  const S = 0.5;
  // Isometric projection, mirrored so vehicles face down-left.
  const P = (x, y, z) => [(y - x) * C, (x + y) * S - z];
  const pts = (list) => list.map((p) => P(...p).map((n) => n.toFixed(2)).join(',')).join(' ');

  const MAT = {
    body:  { top: '#9bbcff', front: '#4f7dff', side: '#1f51ff', edge: '#7fe3ff' },
    cargo: { top: '#eef3ff', front: '#cfdcff', side: '#adc4ff', edge: '#8fd8ff' },
    glass: { top: '#9bbcff', front: '#0d2466', side: '#12307f', edge: '#5ad7ff' },
    bed:   { top: '#163a9e', front: '#4f7dff', side: '#1f51ff', edge: '#7fe3ff' }
  };

  /** One box: three visible faces (top, front at x1, side at y1). */
  function box(b) {
    const m = MAT[b.m || 'body'];
    const { x0, x1, y0, y1, z0, z1 } = b;
    const side = pts([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
    const front = pts([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
    const top = pts([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
    let out =
      `<polygon points="${side}" fill="${m.side}"/>` +
      `<polygon points="${front}" fill="${m.front}"/>` +
      `<polygon points="${top}" fill="${m.top}" stroke="${m.edge}" stroke-width=".45" stroke-opacity=".9"/>`;
    if (b.m === 'bed') {
      // Open bed: show the floor inside with a rim.
      const r = 1.1;
      out += `<polygon points="${pts([[x0 + r, y0 + r, z1], [x1 - r, y0 + r, z1], [x1 - r, y1 - r, z1], [x0 + r, y1 - r, z1]])}" fill="#0b225e"/>`;
    }
    // Soft highlight along the top edge of the long side.
    out += `<polyline points="${pts([[x0, y1, z1], [x1, y1, z1]])}" stroke="#ffffff" stroke-opacity=".35" stroke-width=".5" fill="none"/>`;
    return out;
  }

  /** Window (or stripe) on a box face; u/v are 0–1 fractions of that face. */
  function pane(b, w) {
    const { x0, x1, y0, y1, z0, z1 } = b;
    const lerp = (a, c, t) => a + (c - a) * t;
    const [u0, u1] = w.u;
    const [v0, v1] = w.v;
    let quad;
    if (w.face === 'front') {
      const yA = lerp(y0, y1, u0), yB = lerp(y0, y1, u1);
      const zA = lerp(z0, z1, v0), zB = lerp(z0, z1, v1);
      quad = [[x1, yA, zA], [x1, yB, zA], [x1, yB, zB], [x1, yA, zB]];
    } else {
      const xA = lerp(x0, x1, u0), xB = lerp(x0, x1, u1);
      const zA = lerp(z0, z1, v0), zB = lerp(z0, z1, v1);
      quad = [[xA, y1, zA], [xB, y1, zA], [xB, y1, zB], [xA, y1, zB]];
    }
    const fill = w.fill || (w.face === 'front' ? MAT.glass.front : MAT.glass.side);
    return `<polygon points="${pts(quad)}" fill="${fill}"${w.fill ? '' : ' stroke="#5ad7ff" stroke-width=".35" stroke-opacity=".8"'}/>`;
  }

  /** Wheel on the visible side (y = yMax), drawn as a circle in that plane. */
  function wheel(x, y, r) {
    const [cx, cy] = P(x, y, r);
    // Local (u, v) → screen: u along the vehicle's length, v up.
    const m = `matrix(${(-C).toFixed(4)},${S},0,-1,${cx.toFixed(2)},${cy.toFixed(2)})`;
    const spokes = [0, 60, 120].map((a) => {
      const t = (a * Math.PI) / 180, k = r * 0.5;
      return `<line x1="${(-Math.cos(t) * k).toFixed(2)}" y1="${(-Math.sin(t) * k).toFixed(2)}" x2="${(Math.cos(t) * k).toFixed(2)}" y2="${(Math.sin(t) * k).toFixed(2)}"/>`;
    }).join('');
    return `<g transform="${m}">
      <circle r="${r}" fill="#121a33"/>
      <circle r="${(r * 0.62).toFixed(2)}" fill="#c9d6ff"/>
      <g class="v3-spokes" stroke="#4a5f9c" stroke-width="${(r * 0.14).toFixed(2)}" stroke-linecap="round">${spokes}</g>
      <circle r="${(r * 0.16).toFixed(2)}" fill="#1f51ff"/>
    </g>`;
  }

  // -------------------------------------------------------------- models --
  // x = length (front at the high end), y = width, z = height. Units are arbitrary.
  const car = (len, h, cabin) => ({
    w: 16,
    boxes: [
      { x0: 0, x1: len, y0: 0, y1: 16, z0: 3, z1: h },
      { x0: cabin[0], x1: cabin[1], y0: 1.5, y1: 14.5, z0: h, z1: h + cabin[2] }
    ],
    panes: [
      { b: 1, face: 'front', u: [0.06, 0.94], v: [0.1, 0.92] },
      { b: 1, face: 'side', u: [0.06, 0.47], v: [0.15, 0.88] },
      { b: 1, face: 'side', u: [0.53, 0.94], v: [0.15, 0.88] },
      { b: 0, face: 'front', u: [0.12, 0.3], v: [0.55, 0.8], fill: '#e8f7ff' },
      { b: 0, face: 'front', u: [0.7, 0.88], v: [0.55, 0.8], fill: '#e8f7ff' }
    ],
    wheels: [[len * 0.2, 3.2], [len * 0.8, 3.2]]
  });

  const truck = (cargoLen, cargoH, cabLen, cabH, axles, opts = {}) => {
    const gap = 1;
    const cab0 = cargoLen + gap;
    const r = opts.r || 4;
    const zc = opts.open ? 5 : 5.5;
    const cargo = opts.open
      ? { x0: 0, x1: cargoLen, y0: 0, y1: 17, z0: zc, z1: zc + cargoH, m: 'bed' }
      : { x0: 0, x1: cargoLen, y0: 0, y1: 17, z0: zc, z1: zc + cargoH, m: 'cargo' };
    const wheels = [[cab0 + cabLen * 0.5, r]];
    axles.forEach((f) => wheels.push([cargoLen * f, r]));
    const panes = [
      { b: 1, face: 'front', u: [0.08, 0.92], v: [0.5, 0.9] },
      { b: 1, face: 'side', u: [0.45, 0.9], v: [0.5, 0.88] },
      { b: 1, face: 'front', u: [0.1, 0.26], v: [0.12, 0.26], fill: '#e8f7ff' },
      { b: 1, face: 'front', u: [0.74, 0.9], v: [0.12, 0.26], fill: '#e8f7ff' }
    ];
    if (opts.stripe) panes.push({ b: 0, face: 'side', u: [0.02, 0.98], v: [0.42, 0.5], fill: '#1f51ff' });
    if (opts.wing) panes.push({ b: 0, face: 'side', u: [0.02, 0.98], v: [0.9, 0.94], fill: '#7fa2ff' });
    return {
      w: 17,
      boxes: [cargo, { x0: cab0, x1: cab0 + cabLen, y0: 0.5, y1: 16.5, z0: 3, z1: cabH }],
      panes,
      wheels
    };
  };

  const MODELS = {
    sedan: car(40, 10, [11, 30, 6]),
    suv: car(40, 11.5, [8, 33, 7.5]),
    van: {
      w: 16,
      boxes: [{ x0: 0, x1: 38, y0: 0, y1: 16, z0: 3, z1: 20 }],
      panes: [
        { b: 0, face: 'front', u: [0.08, 0.92], v: [0.55, 0.92] },
        { b: 0, face: 'side', u: [0.5, 0.95], v: [0.55, 0.9] },
        { b: 0, face: 'side', u: [0.05, 0.45], v: [0.55, 0.9] },
        { b: 0, face: 'front', u: [0.1, 0.26], v: [0.15, 0.27], fill: '#e8f7ff' },
        { b: 0, face: 'front', u: [0.74, 0.9], v: [0.15, 0.27], fill: '#e8f7ff' }
      ],
      wheels: [[7, 3.4], [31, 3.4]]
    },
    pickup: {
      w: 16,
      boxes: [
        { x0: 0, x1: 22, y0: 0, y1: 16, z0: 3, z1: 10, m: 'bed' },
        { x0: 22, x1: 42, y0: 0, y1: 16, z0: 3, z1: 11 },
        { x0: 23, x1: 36, y0: 1.5, y1: 14.5, z0: 11, z1: 18 }
      ],
      panes: [
        { b: 2, face: 'front', u: [0.06, 0.94], v: [0.1, 0.9] },
        { b: 2, face: 'side', u: [0.08, 0.92], v: [0.15, 0.88] },
        { b: 1, face: 'front', u: [0.12, 0.3], v: [0.55, 0.8], fill: '#e8f7ff' },
        { b: 1, face: 'front', u: [0.7, 0.88], v: [0.55, 0.8], fill: '#e8f7ff' }
      ],
      wheels: [[8, 3.4], [34, 3.4]]
    },
    l300: truck(30, 15, 11, 20, [0.25], { r: 3.6, stripe: true }),
    closedvan: truck(34, 19, 12, 21, [0.25], { stripe: true }),
    opentruck: truck(36, 8, 12, 21, [0.22], { open: true }),
    fwd: truck(44, 22, 12, 22, [0.18, 0.36], { r: 4.2, stripe: true }),
    wingvan: truck(52, 24, 12, 23, [0.12, 0.27, 0.42], { r: 4.2, wing: true, stripe: true })
  };

  // -------------------------------------------------------------- render --
  let uid = 0;

  function render(key) {
    const m = MODELS[key] || MODELS.closedvan;
    const id = 'v3' + (++uid);
    const xMax = Math.max(...m.boxes.map((b) => b.x1));
    const yMax = m.w;
    const zMax = Math.max(...m.boxes.map((b) => b.z1));

    // Fit the view to the vehicle with room for the road and shadow.
    const corners = [];
    [0, xMax].forEach((x) => [0, yMax].forEach((y) => [0, zMax].forEach((z) => corners.push(P(x, y, z)))));
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const padX = 10, padTop = 4, padBottom = 9;
    const vx = Math.min(...xs) - padX;
    const vy = Math.min(...ys) - padTop;
    const vw = Math.max(...xs) - Math.min(...xs) + padX * 2;
    const vh = Math.max(...ys) - Math.min(...ys) + padTop + padBottom;

    // Road: a band along the vehicle's length, long enough to run off both ends.
    const L0 = -60, L1 = xMax + 60;
    const yA = -7, yB = yMax + 9;
    const road = pts([[L0, yA, 0], [L1, yA, 0], [L1, yB, 0], [L0, yB, 0]]);
    const line = (y) => {
      const [a, b] = [P(L0, y, 0), P(L1, y, 0)];
      return `M${a[0].toFixed(2)} ${a[1].toFixed(2)}L${b[0].toFixed(2)} ${b[1].toFixed(2)}`;
    };

    // Ground shadow: footprint pushed slightly towards the viewer, blurred.
    const shadow = pts([[-1, -1, 0], [xMax + 1, -1, 0], [xMax + 2, yMax + 3, 0], [0, yMax + 3, 0]]);

    const parts = m.boxes.map((b, i) => box(b) + m.panes.filter((p) => p.b === i).map((p) => pane(b, p)).join(''));
    const wheels = m.wheels.map(([x, r]) => wheel(x, yMax, r)).join('');

    return `<svg class="v3" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" aria-hidden="true">
  <defs>
    <filter id="${id}s" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="1.6"/></filter>
    <linearGradient id="${id}f" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff" stop-opacity="1"/>
      <stop offset=".78" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <mask id="${id}m" maskUnits="userSpaceOnUse" x="${vx}" y="${vy}" width="${vw}" height="${vh}">
      <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#${id}f)"/>
    </mask>
  </defs>
  <g class="v3-road" mask="url(#${id}m)">
    <polygon points="${road}" fill="#dfe7fc"/>
    <path d="${line(yA)}" stroke="#bccbf5" stroke-width=".7"/>
    <path d="${line(yB)}" stroke="#bccbf5" stroke-width=".7"/>
    <path class="v3-lane" d="${line(yB - 3.2)}" stroke="#ffffff" stroke-width="1.6" stroke-dasharray="7 6"/>
    <path class="v3-grit" d="${line(yA + 2.5)}" stroke="#a3b6ee" stroke-width=".9" stroke-linecap="round" stroke-dasharray=".1 12.9"/>
    <path class="v3-grit" d="${line(yB + 1.8)}" stroke="#a3b6ee" stroke-width=".9" stroke-linecap="round" stroke-dasharray=".1 12.9"/>
  </g>
  <polygon points="${shadow}" fill="#0a1a55" fill-opacity=".38" filter="url(#${id}s)"/>
  <g class="v3-body">${parts.join('')}${wheels}</g>
</svg>`;
  }

  global.KARGADA_VEH3D = { render, keys: Object.keys(MODELS) };
})(window);
