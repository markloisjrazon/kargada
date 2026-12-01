/* ===================================================================
   KARGADA — showcase scenes

   Original marketing scenes drawn entirely in SVG so they inherit the
   app's theme tokens and stay crisp at any size. No external assets.
   =================================================================== */
(function (global) {
  'use strict';

  /** Shared defs: glow filters and gradients, injected once per scene. */
  const defs = (id) => `
    <defs>
      <linearGradient id="${id}-route" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity=".15"/>
        <stop offset="45%" stop-color="var(--accent)" stop-opacity="1"/>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="1"/>
      </linearGradient>
      <linearGradient id="${id}-fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity=".35"/>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="${id}-pool">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity=".5"/>
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
      </radialGradient>
      <filter id="${id}-glow" x="-60%" y="-60%" width="220%" height="220%">
        <feGaussianBlur stdDeviation="4" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <filter id="${id}-soft" x="-60%" y="-60%" width="220%" height="220%">
        <feGaussianBlur stdDeviation="10"/>
      </filter>
    </defs>`;

  /** A plausible street lattice behind the map scenes. */
  function streets(w, h, step, opacity) {
    let out = '';
    for (let x = step; x < w; x += step) {
      out += `<line x1="${x}" y1="0" x2="${x - 18}" y2="${h}" stroke="var(--ink)" stroke-opacity="${opacity}" stroke-width="1"/>`;
    }
    for (let y = step; y < h; y += step * 0.8) {
      out += `<line x1="0" y1="${y}" x2="${w}" y2="${y + 10}" stroke="var(--ink)" stroke-opacity="${opacity}" stroke-width="1"/>`;
    }
    return out;
  }

  /* ------------------------------------------------- 1 · live tracking -- */
  function sceneTracking() {
    const id = 's1';
    return `
    <svg viewBox="0 0 520 600" role="img" aria-label="KARGADA live tracking on a phone">
      ${defs(id)}
      <rect width="520" height="600" fill="transparent"/>

      <!-- phone body -->
      <rect x="130" y="20" width="260" height="560" rx="34"
            fill="var(--surface-3)" stroke="var(--line-strong)" stroke-width="1.5"/>
      <rect x="140" y="30" width="240" height="540" rx="26" fill="var(--bg)"/>
      <rect x="226" y="38" width="68" height="9" rx="4.5" fill="var(--surface-3)"/>

      <!-- map -->
      <clipPath id="${id}-clip"><rect x="140" y="56" width="240" height="420" rx="4"/></clipPath>
      <g clip-path="url(#${id}-clip)">
        <rect x="140" y="56" width="240" height="420" fill="var(--surface-2)"/>
        <g transform="translate(140,56)" opacity=".5">${streets(240, 420, 52, 0.1)}</g>

        <!-- route -->
        <path d="M190 450 C 200 380 250 360 258 300 C 266 240 220 210 240 150 C 252 112 300 100 318 86"
              fill="none" stroke="var(--accent)" stroke-opacity=".3" stroke-width="12"
              stroke-linecap="round" filter="url(#${id}-soft)"/>
        <path d="M190 450 C 200 380 250 360 258 300 C 266 240 220 210 240 150 C 252 112 300 100 318 86"
              fill="none" stroke="url(#${id}-route)" stroke-width="4" stroke-linecap="round"/>

        <!-- vehicle marker -->
        <g transform="translate(258,300)">
          <circle r="17" fill="var(--accent)" opacity=".18"/>
          <circle r="9" fill="var(--accent)" filter="url(#${id}-glow)"/>
          <path d="M-4 3 L0 -5 L4 3 L0 1 Z" fill="var(--accent-ink)"/>
        </g>

        <!-- destination pin -->
        <g transform="translate(318,86)">
          <ellipse cy="3" rx="9" ry="3" fill="var(--accent)" opacity=".25"/>
          <path d="M0 2 C -8 -6 -8 -14 0 -14 C 8 -14 8 -6 0 2 Z" fill="var(--accent)"/>
          <circle cy="-9" r="3" fill="var(--bg)"/>
        </g>
      </g>

      <!-- live pill -->
      <g transform="translate(158,74)">
        <rect width="96" height="26" rx="13" fill="var(--surface)" stroke="var(--line)"/>
        <circle cx="15" cy="13" r="4" fill="var(--accent)"/>
        <text x="27" y="17" font-size="10" font-weight="700" letter-spacing="1.6"
              fill="var(--ink)" font-family="var(--font-display)">LIVE</text>
      </g>

      <!-- stat card -->
      <g transform="translate(152,392)">
        <rect width="216" height="72" rx="8" fill="var(--surface)" stroke="var(--line)"/>
        ${[['SPEED', '62', 'km/h'], ['DISTANCE', '245', 'km'], ['ETA', '11:45', 'AM']]
          .map(
            ([l, v, u], i) => `
          <g transform="translate(${14 + i * 68},0)">
            <text y="24" font-size="8" letter-spacing="1.6" fill="var(--muted)"
                  font-family="var(--font-display)" font-weight="600">${l}</text>
            <text y="46" font-size="19" font-weight="600" fill="var(--ink)"
                  font-family="var(--font-display)">${v}</text>
            <text y="60" font-size="8" fill="var(--muted)">${u}</text>
          </g>`
          )
          .join('')}
      </g>

      <!-- wordmark -->
      <text x="260" y="512" text-anchor="middle" font-size="19" font-weight="700"
            letter-spacing="7" fill="var(--ink)" font-family="var(--font-display)">KARGADA</text>
      <text x="260" y="530" text-anchor="middle" font-size="7.5" letter-spacing="4.5"
            fill="var(--muted)" font-family="var(--font-display)">LOGISTICS PLATFORM</text>
    </svg>`;
  }

  /* ------------------------------------------------- 2 · isometric hub -- */
  function sceneHub() {
    const id = 's2';
    const box = (x, y, w, h, d, shade) => `
      <g transform="translate(${x},${y})">
        <path d="M0 0 l${w} ${-w * 0.5} l${d} ${d * 0.5} l${-w} ${w * 0.5} Z"
              fill="var(--ink)" fill-opacity="${0.22 * shade}"/>
        <path d="M0 0 l0 ${h} l${d} ${d * 0.5} l0 ${-h} Z"
              fill="var(--ink)" fill-opacity="${0.11 * shade}"/>
        <path d="M${d} ${d * 0.5} l0 ${h} l${w} ${-w * 0.5} l0 ${-h} Z"
              fill="var(--ink)" fill-opacity="${0.16 * shade}"/>
      </g>`;

    return `
    <svg viewBox="0 0 720 560" role="img" aria-label="KARGADA smart logistics hub">
      ${defs(id)}

      <!-- ground plate -->
      <path d="M360 120 L690 300 L360 480 L30 300 Z"
            fill="var(--surface-2)" stroke="var(--line)" />
      <path d="M360 150 L640 300 L360 450 L80 300 Z"
            fill="none" stroke="var(--accent)" stroke-opacity=".35" stroke-dasharray="6 7"/>

      <!-- circuit traces -->
      <path d="M160 300 L300 378 L470 288 L600 356" fill="none"
            stroke="var(--accent)" stroke-opacity=".5" stroke-width="2" filter="url(#${id}-glow)"/>
      <circle cx="300" cy="378" r="4" fill="var(--accent)"/>
      <circle cx="470" cy="288" r="4" fill="var(--accent)"/>

      <!-- pallets of cargo -->
      ${box(120, 300, 34, 22, 26, 1)}
      ${box(152, 318, 30, 18, 22, .9)}
      ${box(96, 282, 26, 16, 20, .8)}
      ${box(545, 322, 32, 20, 24, 1)}
      ${box(500, 350, 26, 16, 20, .85)}

      <!-- the unit: cab + trailer in isometric -->
      <g transform="translate(250,250)">
        <path d="M0 0 l120 -62 l56 30 l-120 62 Z" fill="var(--ink)" fill-opacity=".2"/>
        <path d="M0 0 l0 46 l56 30 l0 -46 Z" fill="var(--ink)" fill-opacity=".1"/>
        <path d="M56 30 l0 46 l120 -62 l0 -46 Z" fill="var(--ink)" fill-opacity=".15"/>
        <path d="M176 -32 l34 -18 l30 16 l0 30 l-30 16 l-34 -18 Z"
              fill="var(--ink)" fill-opacity=".24"/>
        <path d="M196 -30 l20 -10 l14 8 l-20 10 Z" fill="var(--accent)" fill-opacity=".55"/>
        <path d="M0 46 l56 30 l120 -62" fill="none" stroke="var(--accent)"
              stroke-width="2.5" filter="url(#${id}-glow)"/>
      </g>

      <!-- floating data panels -->
      ${[
        [60, 70, 150, 92, 'THROUGHPUT'],
        [236, 34, 130, 78, 'ROUTES'],
        [392, 56, 142, 86, 'FLEET LOAD'],
        [556, 112, 118, 70, 'SPEND']
      ]
        .map(([x, y, w, h, label]) => `
        <g transform="translate(${x},${y})">
          <rect width="${w}" height="${h}" rx="3" fill="var(--surface)"
                stroke="var(--accent)" stroke-opacity=".45"/>
          <text x="10" y="18" font-size="8" letter-spacing="2" fill="var(--accent)"
                font-family="var(--font-display)" font-weight="600">${label}</text>
          ${[0, 1, 2, 3, 4]
            .map(
              (i) => `<rect x="${10 + i * 15}" y="${h - 12 - (12 + i * 7)}" width="9"
                       height="${12 + i * 7}" fill="var(--accent)" fill-opacity="${0.3 + i * 0.14}"/>`
            )
            .join('')}
          <line x1="10" y1="${h - 10}" x2="${w - 10}" y2="${h - 10}"
                stroke="var(--line-strong)"/>
        </g>`)
        .join('')}

      <!-- connector filaments -->
      <path d="M135 162 L250 238 M300 112 L330 206 M460 142 L430 212 M612 182 L520 262"
            stroke="var(--accent)" stroke-opacity=".3" stroke-dasharray="3 5"/>

      <text x="360" y="516" text-anchor="middle" font-size="22" font-weight="700"
            letter-spacing="8" fill="var(--ink)" font-family="var(--font-display)">KARGADA</text>
      <text x="360" y="536" text-anchor="middle" font-size="8" letter-spacing="5"
            fill="var(--muted)" font-family="var(--font-display)">CONNECTED LOGISTICS</text>
    </svg>`;
  }

  /* --------------------------------------------------- 3 · route trail -- */
  function sceneTrail() {
    const id = 's3';
    return `
    <svg viewBox="0 0 900 460" role="img" aria-label="KARGADA route trail">
      ${defs(id)}
      <rect width="900" height="460" fill="transparent"/>

      <!-- perspective road -->
      <path d="M330 460 L430 190 L470 190 L620 460 Z" fill="var(--surface-2)"/>
      <path d="M450 190 L450 460" stroke="var(--line)" stroke-dasharray="14 18" stroke-width="2"/>

      <!-- horizon haze -->
      <ellipse cx="450" cy="195" rx="260" ry="46" fill="url(#${id}-pool)"/>

      <!-- the trail -->
      <path d="M470 450 C 520 360 430 300 455 240 C 468 210 452 198 450 192"
            fill="none" stroke="var(--accent)" stroke-opacity=".28" stroke-width="26"
            stroke-linecap="round" filter="url(#${id}-soft)"/>
      <path d="M470 450 C 520 360 430 300 455 240 C 468 210 452 198 450 192"
            fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/>

      <!-- unit silhouette -->
      <g transform="translate(372,318) scale(2.5)">
        <path d="M6 22V9.2c0-.7.6-1.3 1.3-1.3h23.4c.7 0 1.3.6 1.3 1.3V22"
              fill="var(--surface-3)" stroke="var(--ink)" stroke-opacity=".5"/>
        <path d="M32 12.8h4.6c.8 0 1.5.3 2 .9l4.7 5.3c.4.4.6 1 .6 1.6V22"
              fill="var(--surface-3)" stroke="var(--ink)" stroke-opacity=".5"/>
        <path d="M35.4 14.2v4.4h7.2" fill="var(--accent)" fill-opacity=".3"/>
        <rect x="6" y="17" width="26" height="1.6" fill="var(--accent)" opacity=".85"/>
        <circle cx="14" cy="22" r="3.2" fill="var(--ink)" fill-opacity=".75"/>
        <circle cx="37" cy="22" r="3.2" fill="var(--ink)" fill-opacity=".75"/>
      </g>

      <!-- headline -->
      <text x="70" y="150" font-size="52" font-weight="700" letter-spacing="1"
            fill="var(--ink)" font-family="var(--font-display)">ONE PLATFORM.</text>
      <text x="70" y="206" font-size="52" font-weight="700" letter-spacing="1"
            fill="var(--accent)" font-family="var(--font-display)">EVERY KILOMETRE.</text>
      <text x="72" y="244" font-size="12" letter-spacing="3.4" fill="var(--muted)"
            font-family="var(--font-display)">INSTANT QUOTES · LIVE TRACKING · VAT INVOICING</text>

      <g transform="translate(70,286)">
        <rect width="168" height="40" fill="var(--accent)"/>
        <text x="84" y="26" text-anchor="middle" font-size="13" font-weight="600"
              letter-spacing="3" fill="var(--accent-ink)"
              font-family="var(--font-display)">BOOK A UNIT</text>
      </g>

      <text x="830" y="424" text-anchor="end" font-size="17" font-weight="700"
            letter-spacing="6" fill="var(--ink)" font-family="var(--font-display)">KARGADA</text>
    </svg>`;
  }

  /* ------------------------------------------------------ 4 · spotlight -- */
  function sceneSpotlight() {
    const id = 's4';
    return `
    <svg viewBox="0 0 760 520" role="img" aria-label="KARGADA fleet spotlight">
      ${defs(id)}
      <!-- light cone -->
      <path d="M356 0 L404 0 L560 400 L200 400 Z" fill="url(#${id}-fade)" opacity=".5"/>
      <ellipse cx="380" cy="400" rx="230" ry="52" fill="url(#${id}-pool)"/>

      <g transform="translate(228,268) scale(3.1)">
        <path d="M2 22V7.2c0-.6.5-1.1 1.1-1.1h30.8c.6 0 1.1.5 1.1 1.1V22"
              fill="var(--surface-3)" stroke="var(--ink)" stroke-opacity=".45"/>
        <path d="M35 11.4h4.6c.8 0 1.5.3 2 .9l4.8 5.8c.4.4.6 1 .6 1.6V22"
              fill="var(--surface-3)" stroke="var(--ink)" stroke-opacity=".45"/>
        <path d="M38.4 12.8v4.6h7.4" fill="var(--accent)" fill-opacity=".35"/>
        <rect x="2" y="16.6" width="33" height="1.3" fill="var(--accent)" opacity=".9"/>
        <circle cx="10" cy="22" r="3" fill="var(--ink)" fill-opacity=".8"/>
        <circle cx="26" cy="22" r="3" fill="var(--ink)" fill-opacity=".8"/>
        <circle cx="42" cy="22" r="3" fill="var(--ink)" fill-opacity=".8"/>
      </g>

      <text x="380" y="438" text-anchor="middle" font-size="15" letter-spacing="4"
            fill="var(--muted)" font-family="var(--font-display)">EFFORT MOVES EVERYTHING</text>
      <text x="380" y="476" text-anchor="middle" font-size="30" font-weight="700"
            letter-spacing="10" fill="var(--ink)" font-family="var(--font-display)">KARGADA</text>
    </svg>`;
  }

  /* --------------------------------------------------- 5 · fleet lineup -- */
  function sceneFleet(fleet) {
    const picks = ['l300_van', 'closed_van_4w', 'open_truck_21', 'wing_van_40'];
    const cards = picks
      .map((id) => fleet.find((v) => v.id === id))
      .filter(Boolean)
      .map(
        (v) => `
      <div class="lineup-card hud-frame">
        ${(global.KARGADA_ICONS && global.KARGADA_ICONS[v.icon]) || ''}
        <span class="lineup-name">${v.name}</span>
        <span class="lineup-cap">${v.capacityKg.toLocaleString()} kg · ${v.dimensions}</span>
      </div>`
      )
      .join('');
    return `<div class="lineup">${cards}</div>`;
  }

  /** Builds every section into the showcase view. */
  function render(container, fleet) {
    const scenes = [
      {
        eyebrow: 'Concept 01',
        title: 'Live tracking, in the hand',
        copy: 'Every booking carries a live view: the unit on the map, speed, distance covered and a hardening ETA. Drivers move, the map moves with them.',
        art: sceneTracking(),
        tall: true
      },
      {
        eyebrow: 'Concept 02',
        title: 'The connected hub',
        copy: 'Bookings, fleet load, routing and spend resolve into one operations picture — the warehouse floor and the data layer in the same frame.',
        art: sceneHub()
      },
      {
        eyebrow: 'Concept 03',
        title: 'One platform. Every kilometre.',
        copy: 'From a single parcel in a sedan to twenty-eight tonnes in a wing van, quoted on the same engine and invoiced on the same terms.',
        art: sceneTrail(),
        wide: true
      },
      {
        eyebrow: 'Concept 04',
        title: 'Effort moves everything',
        copy: 'Behind every tracked shipment is a driver and a crew. The platform exists to make their day legible, paid and provable.',
        art: sceneSpotlight()
      },
      {
        eyebrow: 'Concept 05',
        title: 'Twelve classes, one engine',
        copy: 'The full fleet rendered in a single drawing system, so a sedan and a forty-foot wing van read as members of the same family.',
        art: sceneFleet(fleet),
        wide: true
      }
    ];

    container.innerHTML = scenes
      .map(
        (s, i) => `
      <section class="showcase-section${s.wide ? ' wide' : ''}${i % 2 ? ' flip' : ''}">
        <div class="showcase-copy">
          <span class="eyebrow">${s.eyebrow}</span>
          <h3 class="showcase-title">${s.title}</h3>
          <p class="showcase-text">${s.copy}</p>
        </div>
        <figure class="showcase-art${s.tall ? ' tall' : ''}">${s.art}</figure>
      </section>`
      )
      .join('');
  }

  global.KargadaShowcase = { render };
})(window);
