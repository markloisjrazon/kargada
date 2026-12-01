/* ===================================================================
   KARGADA — 3D route engine

   A naturalistic city built from the real route geometry: extruded
   blocks arranged on a street lattice, a glowing route ribbon laid on
   the asphalt, atmospheric haze toward the horizon, and the booked
   vehicle driving the line.

   Realism comes from filmic tone mapping, physically-based materials,
   real shadows and depth fog rather than from any post-processing pass,
   so it stays dependency-free.
   =================================================================== */
(function (global) {
  'use strict';

  const PALETTES = {
    dark: {
      skyTop: '#0a1119', skyBottom: '#1d2a36',
      fog: 0x131c25, fogNear: 55, fogFar: 240,
      ground: 0x161c23, asphalt: 0x232b34, kerb: 0x2c343e,
      buildingLo: 0x2e3741, buildingHi: 0x5d6a77,
      windowGlow: 0xffd9a0, windowChance: 0.34,
      route: 0x27c8ff, routeCore: 0xdff6ff,
      pickup: 0x45e39a, drop: 0x27c8ff,
      body: 0xdfe6ec, cargo: 0xeef2f6, glass: 0x1b242e, truckAccent: 0x27c8ff,
      arrow: 0xffffff,
      hemiSky: 0x89a6c4, hemiGround: 0x141a21, hemi: 1.15,
      sun: 0xdbe8ff, sunInt: 1.7, exposure: 1.18
    },
    light: {
      skyTop: '#b9cfe2', skyBottom: '#e8eef4',
      fog: 0xdbe5ee, fogNear: 70, fogFar: 280,
      ground: 0xcdd6de, asphalt: 0xb8c2cb, kerb: 0xdce3ea,
      buildingLo: 0xcfd7de, buildingHi: 0xf2f5f8,
      windowGlow: 0x8fa6bb, windowChance: 0.12,
      route: 0x0a84c8, routeCore: 0x9fe4ff,
      pickup: 0x12a16a, drop: 0x0a84c8,
      body: 0xffffff, cargo: 0xf4f7fa, glass: 0x4a5a69, truckAccent: 0x0a84c8,
      arrow: 0x0a5f8f,
      hemiSky: 0xffffff, hemiGround: 0xaab6c2, hemi: 1.1,
      sun: 0xfff6e8, sunInt: 2.0, exposure: 1.0
    }
  };

  const WORLD = 56;        // route normalised into a box of this size
  const BLOCK = 8.5;       // city block pitch
  const STREET = 2.6;      // carriageway width between blocks
  const CORRIDOR = 7.5;    // clearance kept either side of the route

  /** Equirectangular projection, centred and scaled into scene units. */
  function project(points) {
    const lat0 = points.reduce((s, p) => s + p[0], 0) / points.length;
    const lng0 = points.reduce((s, p) => s + p[1], 0) / points.length;
    const kx = Math.cos((lat0 * Math.PI) / 180);
    const raw = points.map((p) => [(p[1] - lng0) * kx, p[0] - lat0]);
    let maxAbs = 0;
    raw.forEach(([x, z]) => { maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(z)); });
    const scale = maxAbs > 0 ? (WORLD / 2) / maxAbs : 1;
    return raw.map(([x, z]) => ({ x: x * scale, z: -z * scale }));
  }

  /** Vertical gradient used as the sky dome / background. */
  function skyTexture(THREE, top, bottom) {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }


  /** Canvas-texture sprite used for in-world telemetry labels. */
  function makeLabel(THREE, text, colour, sub) {
    const pad = 12, fs = 40, subFs = 24;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    g.font = `600 ${fs}px "Oswald", system-ui, sans-serif`;
    const w = Math.ceil(g.measureText(text).width);
    let sw = 0;
    if (sub) {
      g.font = `500 ${subFs}px "Oswald", system-ui, sans-serif`;
      sw = Math.ceil(g.measureText(sub).width);
    }
    c.width = Math.max(w, sw) + pad * 2 + 8;
    c.height = fs + (sub ? subFs + 6 : 0) + pad * 2;

    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(6,12,18,0.82)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.9;
    // Corner ticks rather than a full border.
    const t = 14;
    ctx.beginPath();
    ctx.moveTo(1, t); ctx.lineTo(1, 1); ctx.lineTo(t, 1);
    ctx.moveTo(c.width - t, c.height - 1); ctx.lineTo(c.width - 1, c.height - 1);
    ctx.lineTo(c.width - 1, c.height - t);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = colour;
    ctx.font = `600 ${fs}px "Oswald", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(text, pad + 4, pad - 2);
    if (sub) {
      ctx.fillStyle = 'rgba(220,236,248,0.72)';
      ctx.font = `500 ${subFs}px "Oswald", system-ui, sans-serif`;
      ctx.fillText(sub, pad + 4, pad + fs + 2);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
    }));
    spr.scale.set(c.width / 40, c.height / 40, 1);
    spr.userData.ratio = c.height / c.width;
    return spr;
  }

  function create(canvas, options) {
    const opts = options || {};
    if (typeof global.THREE === 'undefined') return null;
    const THREE = global.THREE;

    try {
      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl') || probe.getContext('experimental-webgl'))) return null;
    } catch (e) { return null; }

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    } catch (e) { return null; }

    let P = PALETTES[opts.theme === 'light' ? 'light' : 'dark'];

    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    // Filmic response + correct colour space is most of what reads as "real".
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = P.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = skyTexture(THREE, P.skyTop, P.skyBottom);
    scene.fog = new THREE.Fog(P.fog, P.fogNear, P.fogFar);

    const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.5, 900);

    // ----------------------------------------------------------- lights --
    const hemi = new THREE.HemisphereLight(P.hemiSky, P.hemiGround, P.hemi);
    scene.add(hemi);

    const ambient = new THREE.AmbientLight(0xffffff, 0.22);
    scene.add(ambient);

    const sun = new THREE.DirectionalLight(P.sun, P.sunInt);
    sun.position.set(-48, 70, 38);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 210;
    sun.shadow.camera.left = -WORLD;
    sun.shadow.camera.right = WORLD;
    sun.shadow.camera.top = WORLD;
    sun.shadow.camera.bottom = -WORLD;
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);

    // ------------------------------------------------------------ ground --
    const groundMat = new THREE.MeshStandardMaterial({ color: P.ground, roughness: 0.96, metalness: 0 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(760, 760), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // --------------------------------------------------- dynamic layers --
    const routeGroup = new THREE.Group();
    scene.add(routeGroup);

    let curve = null;
    let arrows = [];
    let beacons = [];
    let truck = null;
    let truckWheels = [];
    let truckWheelR = 0.46;
    let truckLen = 8;
    let routeLength = 1;
    let disposables = [];

    const track = (o) => { disposables.push(o); return o; };

    function clearRoute() {
      routeGroup.clear();
      disposables.forEach((d) => {
        if (d.geometry) d.geometry.dispose();
        if (d.material) {
          (Array.isArray(d.material) ? d.material : [d.material]).forEach((m) => m.dispose());
        }
      });
      disposables = [];
      arrows = [];
      beacons = [];
      truck = null;
      truckWheels = [];
      curve = null;
    }

    /* --------------------------------------------------------------------
       City: a street lattice with blocks of buildings, skipping the strip
       the route runs through so the carriageway stays legible.
       ----------------------------------------------------------------- */
    function buildCity(samples) {
      const half = WORLD * 0.95;
      const pitch = BLOCK + STREET;

      // Deterministic noise so the skyline is identical between redraws.
      let seed = 20261202;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };

      const nearRoute = (x, z, limit) => {
        for (let i = 0; i < samples.length; i++) {
          const dx = samples[i].x - x;
          const dz = samples[i].z - z;
          if (dx * dx + dz * dz < limit * limit) return true;
        }
        return false;
      };

      // --- asphalt lattice ---------------------------------------------
      const roadMat = track(new THREE.MeshStandardMaterial({
        color: P.asphalt, roughness: 0.92, metalness: 0
      }));
      const roadGeo = track(new THREE.PlaneGeometry(1, 1));
      const roadCount = Math.ceil((half * 2) / pitch) + 1;
      const roads = new THREE.InstancedMesh(roadGeo, roadMat, roadCount * 2);
      roads.receiveShadow = true;
      const rm = new THREE.Matrix4();
      const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      let ri = 0;
      for (let k = 0; k < roadCount; k++) {
        const o = -half + k * pitch;
        rm.compose(new THREE.Vector3(o, 0.02, 0), flat, new THREE.Vector3(STREET, half * 2, 1));
        roads.setMatrixAt(ri++, rm);
        const flatZ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2));
        rm.compose(new THREE.Vector3(0, 0.02, o), flatZ, new THREE.Vector3(STREET, half * 2, 1));
        roads.setMatrixAt(ri++, rm);
      }
      roads.count = ri;
      roads.instanceMatrix.needsUpdate = true;
      track(roads);
      routeGroup.add(roads);

      // --- blocks --------------------------------------------------------
      const cells = [];
      for (let x = -half; x <= half; x += pitch) {
        for (let z = -half; z <= half; z += pitch) {
          if (nearRoute(x, z, CORRIDOR)) continue;
          cells.push([x, z]);
        }
      }

      const MAX = Math.min(900, cells.length * 2);
      const bGeo = track(new THREE.BoxGeometry(1, 1, 1));
      const bMat = track(new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.04 }));
      const buildings = new THREE.InstancedMesh(bGeo, bMat, MAX);
      buildings.castShadow = true;
      buildings.receiveShadow = true;
      buildings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);

      const lo = new THREE.Color(P.buildingLo);
      const hi = new THREE.Color(P.buildingHi);
      const col = new THREE.Color();
      const m = new THREE.Matrix4();
      const noRot = new THREE.Quaternion();
      let bi = 0;

      for (const [cx, cz] of cells) {
        if (bi >= MAX) break;
        // Two or three masses per block, inset from the kerb.
        const per = 1 + Math.floor(rnd() * 2.6);
        for (let n = 0; n < per && bi < MAX; n++) {
          const w = BLOCK * (0.28 + rnd() * 0.4);
          const d = BLOCK * (0.28 + rnd() * 0.4);
          const ox = (rnd() - 0.5) * (BLOCK - w);
          const oz = (rnd() - 0.5) * (BLOCK - d);
          const x = cx + ox;
          const z = cz + oz;
          if (nearRoute(x, z, CORRIDOR * 0.8)) continue;

          // Taller toward the middle of the map: a plausible downtown.
          const distN = Math.min(1, Math.hypot(x, z) / half);
          const bias = 1 - distN;
          const h = 1.6 + Math.pow(rnd(), 2.1) * (4 + bias * 13);

          m.compose(new THREE.Vector3(x, h / 2, z), noRot, new THREE.Vector3(w, h, d));
          buildings.setMatrixAt(bi, m);

          col.copy(lo).lerp(hi, rnd() * 0.85 + bias * 0.15);
          buildings.setColorAt(bi, col);
          bi++;
        }
      }
      buildings.count = bi;
      buildings.instanceMatrix.needsUpdate = true;
      if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
      track(buildings);
      routeGroup.add(buildings);
    }

    /* --------------------------------------------------------------------
       Route ribbon.

       Built as a flat triangle strip rather than a tube: for each sample we
       step left and right of the tangent in the ground plane, so the band
       always lies perfectly flat and bends smoothly. A squashed tube — the
       previous approach — shears into visible facets on every curve.
       ----------------------------------------------------------------- */
    function ribbonGeometry(samples, halfWidth, y) {
      const pts = curve.getSpacedPoints(samples);
      const n = pts.length;
      const position = new Float32Array(n * 2 * 3);
      const uv = new Float32Array(n * 2 * 2);
      const index = [];
      const up = new THREE.Vector3(0, 1, 0);
      const tan = new THREE.Vector3();
      const right = new THREE.Vector3();

      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(n - 1, i + 1)];
        tan.set(b.x - a.x, 0, b.z - a.z);
        if (tan.lengthSq() < 1e-9) tan.set(0, 0, 1);
        tan.normalize();
        right.crossVectors(tan, up).normalize().multiplyScalar(halfWidth);

        const o = i * 6;
        position[o]     = p.x + right.x;
        position[o + 1] = y;
        position[o + 2] = p.z + right.z;
        position[o + 3] = p.x - right.x;
        position[o + 4] = y;
        position[o + 5] = p.z - right.z;

        const v = i / (n - 1);
        const q = i * 4;
        uv[q] = 0; uv[q + 1] = v; uv[q + 2] = 1; uv[q + 3] = v;

        if (i < n - 1) {
          const k = i * 2;
          index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(index);
      g.computeVertexNormals();
      return g;
    }

    function buildRibbon(samples) {
      const band = (halfWidth, y, colour, opacity, additive) => {
        const mat = track(new THREE.MeshBasicMaterial({
          color: colour,
          transparent: opacity < 1,
          opacity: opacity,
          blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
          depthWrite: !additive,
          side: THREE.DoubleSide,
          toneMapped: false
        }));
        const mesh = new THREE.Mesh(track(ribbonGeometry(samples, halfWidth, y)), mat);
        track(mesh);
        routeGroup.add(mesh);
      };

      // Widths scale with the map so a 1,300 km haul is not drawn as a
      // motorway-wide slab.
      const w = WORLD * 0.011;
      band(w * 3.4, 0.035, P.route, 0.12, true);   // outer haze
      band(w * 1.9, 0.055, P.route, 0.34, true);   // glow
      band(w * 1.0, 0.08, P.route, 1, false);      // body
      band(w * 0.34, 0.1, P.routeCore, 1, false);  // hot core
    }

    /**
     * Distance ticks, kilometre callouts and target rings — the route
     * reads as an instrumented track rather than a plain line.
     */
    function instrumentRoute(totalKm, avgKph) {
      const km = totalKm > 0 ? totalKm : routeLength;
      const stepKm = Math.max(5, Math.round(km / 4 / 5) * 5);
      const tickMat = track(new THREE.MeshBasicMaterial({
        color: P.routeCore, transparent: true, opacity: 0.85, toneMapped: false
      }));
      const tickW = WORLD * 0.06;
      const tickGeo = track(new THREE.BoxGeometry(0.1, 0.02, tickW));

      for (let d = stepKm; d < km - stepKm * 0.4; d += stepKm) {
        const u = d / km;
        const p = curve.getPointAt(u);
        const tan = curve.getTangentAt(u);
        if (!p || !tan) continue;

        const tick = new THREE.Mesh(tickGeo, tickMat);
        tick.position.set(p.x, 0.12, p.z);
        tick.lookAt(p.x + tan.x, 0.12, p.z + tan.z);
        track(tick);
        routeGroup.add(tick);

        const label = makeLabel(
          THREE,
          d.toFixed(0) + ' KM',
          '#' + new THREE.Color(P.route).getHexString(),
          avgKph ? Math.round((d / Math.max(avgKph, 1)) * 60) + ' MIN' : null
        );
        const right = new THREE.Vector3()
          .crossVectors(tan, new THREE.Vector3(0, 1, 0))
          .normalize()
          .multiplyScalar(WORLD * 0.08);
        label.position.set(p.x + right.x, WORLD * 0.06, p.z + right.z);
        track(label);
        routeGroup.add(label);

        const leadMat = track(new THREE.LineBasicMaterial({
          color: P.route, transparent: true, opacity: 0.5, toneMapped: false
        }));
        const leadGeo = track(new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(p.x, 0.12, p.z),
          new THREE.Vector3(p.x + right.x, WORLD * 0.05, p.z + right.z)
        ]));
        const lead = new THREE.Line(leadGeo, leadMat);
        track(lead);
        routeGroup.add(lead);
      }
    }

    /** Concentric target rings, as on a plotting console. */
    function targetRings(x, z, colour) {
      const g = new THREE.Group();
      const r0 = WORLD * 0.06;
      [r0, r0 * 1.45, r0 * 2.0].forEach((r, i) => {
        const mat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.4 - i * 0.1,
          side: THREE.DoubleSide, toneMapped: false
        }));
        const ring = new THREE.Mesh(track(new THREE.RingGeometry(r, r + r * 0.02, 72)), mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.07;
        g.add(ring);
      });
      const cmat = track(new THREE.MeshBasicMaterial({
        color: colour, transparent: true, opacity: 0.55, toneMapped: false
      }));
      const cgeo = track(new THREE.BoxGeometry(0.08, 0.02, r0 * 0.65));
      [0, Math.PI / 2].forEach((a) => {
        const bar = new THREE.Mesh(cgeo, cmat);
        bar.position.set(Math.sin(a) * r0 * 2.3, 0.08, Math.cos(a) * r0 * 2.3);
        bar.rotation.y = a;
        g.add(bar);
        const bar2 = bar.clone();
        bar2.position.set(-Math.sin(a) * r0 * 2.3, 0.08, -Math.cos(a) * r0 * 2.3);
        g.add(bar2);
      });
      g.position.set(x, 0, z);
      track(g);
      return g;
    }

    /**
     * @param {Array<[number,number]>} latlngs  ordered route geometry
     * @param {object} meta  { stops:[{index,kind,label}], icon }
     */
    function setRoute(latlngs, meta) {
      clearRoute();
      if (!latlngs || latlngs.length < 2) return;

      const pts = project(latlngs).map((p) => new THREE.Vector3(p.x, 0, p.z));
      curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
      routeLength = curve.getLength();

      const seg = Math.min(500, Math.max(120, pts.length * 6));
      const samples = curve.getSpacedPoints(Math.min(260, Math.max(60, Math.round(routeLength))));

      buildCity(samples);
      buildRibbon(Math.min(900, Math.max(160, pts.length * 3)));
      instrumentRoute((meta && meta.distanceKm) || 0, (meta && meta.avgKph) || 0);

      // --- direction chevrons -------------------------------------------
      const arrowGeo = track(new THREE.ConeGeometry(0.3, 0.82, 3));
      const arrowMat = track(new THREE.MeshBasicMaterial({
        color: P.arrow, transparent: true, opacity: 0.9,
        depthWrite: false, toneMapped: false
      }));
      const arrowCount = Math.min(40, Math.max(10, Math.round(routeLength / 3)));
      for (let i = 0; i < arrowCount; i++) {
        const a = new THREE.Mesh(arrowGeo, arrowMat);
        a.userData.offset = i / arrowCount;
        a.scale.set(1, 0.18, 1);
        routeGroup.add(a);
        arrows.push(a);
      }

      // --- waypoint markers ---------------------------------------------
      const stops = (meta && meta.stops) || [
        { index: 0, kind: 'pickup' },
        { index: latlngs.length - 1, kind: 'drop' }
      ];

      stops.forEach((stop) => {
        const idx = Math.max(0, Math.min(pts.length - 1, stop.index));
        const base = pts[idx];
        const colour = stop.kind === 'pickup' ? P.pickup : P.drop;
        const node = new THREE.Group();
        node.position.set(base.x, 0, base.z);

        const glowMat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.3,
          blending: THREE.AdditiveBlending, depthWrite: false,
          side: THREE.DoubleSide, toneMapped: false
        }));

        // Ground halo
        const halo = new THREE.Mesh(track(new THREE.CircleGeometry(2.6, 48)), glowMat);
        halo.rotation.x = -Math.PI / 2;
        halo.position.y = 0.05;
        node.add(halo);

        // Soft column of light
        const beam = new THREE.Mesh(
          track(new THREE.CylinderGeometry(0.5, 0.5, 14, 16, 1, true)), glowMat
        );
        beam.position.y = 7;
        node.add(beam);

        // Teardrop pin
        const pinMat = track(new THREE.MeshStandardMaterial({
          color: colour, roughness: 0.3, metalness: 0.1,
          emissive: new THREE.Color(colour), emissiveIntensity: 0.9
        }));
        const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.85, 24, 18)), pinMat);
        head.position.y = 3.4;
        head.castShadow = true;
        node.add(head);
        const stem = new THREE.Mesh(track(new THREE.ConeGeometry(0.42, 2.1, 20)), pinMat);
        stem.position.y = 2.0;
        stem.rotation.x = Math.PI;
        node.add(stem);

        node.add(targetRings(0, 0, colour));

        // Waypoint callout: name and leg distance.
        if (stop.label) {
          const tag = makeLabel(
            THREE,
            stop.kind === 'pickup' ? 'ORIGIN' : 'DESTINATION',
            '#' + new THREE.Color(colour).getHexString(),
            stop.label
          );
          tag.position.set(0, 7.4, 0);
          track(tag);
          node.add(tag);
        }

        routeGroup.add(node);
        beacons.push({ node, halo });
      });

      // --- vehicle --------------------------------------------------------
      if (global.KargadaTruck3D) {
        const built = global.KargadaTruck3D.buildTruck(THREE, (meta && meta.icon) || 'closedvan', {
          body: P.body, cargo: P.cargo, accent: P.truckAccent, glass: P.glass
        });
        truck = built.group;
        truckWheels = built.wheels;
        truckWheelR = built.wheelR;
        built.materials.forEach((mm) => disposables.push({ material: mm }));
        truck.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        const s = Math.max(0.8, Math.min(2.0, routeLength / 70));
        truck.scale.setScalar(s);
        truckLen = built.length * s;
        routeGroup.add(truck);
      }

      // Frame on the route's actual extent rather than a fixed distance.
      let radius = 1;
      pts.forEach((p) => { radius = Math.max(radius, Math.hypot(p.x, p.z)); });
      orbitDist = Math.max(26, radius * 2.15);
      orbitHeight = orbitDist * 0.78;

      sun.target.position.set(0, 0, 0);
      setProgress(progress);
    }

    // ----------------------------------------------------------- camera --
    let camMode = opts.cameraMode || 'orbit';
    let orbitAngle = 0.7;
    let orbitDist = WORLD * 1.25;
    let orbitHeight = WORLD * 1.02;
    let userAngle = null;
    let progress = 0;

    function updateCamera(dt) {
      if (camMode === 'follow' && curve && truck) {
        const at = Math.min(1, progress);
        const here = curve.getPointAt(at);
        const tangent = curve.getTangentAt(at);
        if (!here || !tangent) return;
        const back = tangent.clone().multiplyScalar(-1);
        const right = new THREE.Vector3()
          .crossVectors(tangent, new THREE.Vector3(0, 1, 0))
          .normalize()
          .multiplyScalar(truckLen * 0.55 + 2.5);
        const pos = here.clone()
          .add(back.multiplyScalar(truckLen * 1.5 + 6))
          .add(right)
          .add(new THREE.Vector3(0, truckLen * 0.5 + 4, 0));
        camera.position.lerp(pos, Math.min(1, dt * 2.4));
        const ahead = curve.getPointAt(Math.min(1, at + 0.04)) || here;
        camera.lookAt(ahead.x, ahead.y + truckLen * 0.14, ahead.z);
        return;
      }
      if (userAngle === null) orbitAngle += dt * 0.055;
      const a = userAngle !== null ? userAngle : orbitAngle;
      camera.position.set(Math.sin(a) * orbitDist, orbitHeight, Math.cos(a) * orbitDist);
      camera.lookAt(0, 0, 0);
    }

    let dragging = false;
    let lastX = 0;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true; lastX = e.clientX;
      if (userAngle === null) userAngle = orbitAngle;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      userAngle -= (e.clientX - lastX) * 0.008;
      lastX = e.clientX;
    });
    canvas.addEventListener('pointerup', (e) => {
      dragging = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      orbitDist = Math.max(16, Math.min(160, orbitDist + Math.sign(e.deltaY) * 4));
      orbitHeight = orbitDist * 0.82;
    }, { passive: false });

    // -------------------------------------------------------- progress --
    function setProgress(t) {
      progress = Math.max(0, Math.min(1, Number(t) || 0));
      if (!curve || !truck) return;
      const pos = curve.getPointAt(progress);
      const tan = curve.getTangentAt(progress);
      if (!pos || !tan) return;
      truck.position.set(pos.x, 0.02, pos.z);
      truck.lookAt(pos.x + tan.x, 0.02, pos.z + tan.z);
    }

    // ------------------------------------------------------- animation --
    let running = true;
    let raf = null;
    let last = performance.now();
    let speedScale = 0;

    function resize() {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 360;
      if (canvas.width !== w || canvas.height !== h) {
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      }
    }

    function frame(now) {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      resize();

      if (curve) {
        for (const a of arrows) {
          a.userData.offset = (a.userData.offset + dt * 0.05) % 1;
          const u = a.userData.offset;
          const p = curve.getPointAt(u);
          const tan = curve.getTangentAt(u);
          if (!p || !tan) continue;
          a.position.set(p.x, 0.13, p.z);
          a.lookAt(p.x + tan.x, 0.13, p.z + tan.z);
          a.rotateX(Math.PI / 2);
        }
      }

      if (truckWheels.length && speedScale > 0) {
        const spin = (speedScale * routeLength * dt) / Math.max(0.1, truckWheelR);
        for (const w of truckWheels) w.rotation.x -= spin * 0.05;
      }

      updateCamera(dt);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(frame);
    }

    resize();
    updateCamera(0.016);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);

    // ---------------------------------------------------------- theming --
    let lastRoute = null;

    function setTheme(name) {
      P = PALETTES[name === 'light' ? 'light' : 'dark'];
      scene.background = skyTexture(THREE, P.skyTop, P.skyBottom);
      scene.fog.color = new THREE.Color(P.fog);
      scene.fog.near = P.fogNear;
      scene.fog.far = P.fogFar;
      groundMat.color = new THREE.Color(P.ground);
      hemi.color = new THREE.Color(P.hemiSky);
      hemi.groundColor = new THREE.Color(P.hemiGround);
      hemi.intensity = P.hemi;
      sun.color = new THREE.Color(P.sun);
      sun.intensity = P.sunInt;
      renderer.toneMappingExposure = P.exposure;
      if (lastRoute) setRoute(lastRoute.latlngs, lastRoute.meta);
    }

    return {
      setRoute(latlngs, meta) {
        lastRoute = { latlngs: latlngs, meta: meta };
        setRoute(latlngs, meta);
      },
      setProgress,
      setSpeed(v) { speedScale = Math.max(0, Math.min(1, Number(v) || 0)); },
      setCameraMode(mode) {
        camMode = mode === 'follow' ? 'follow' : 'orbit';
        if (camMode === 'orbit') userAngle = null;
      },
      setTheme,
      resize,
      hasRoute() { return !!curve; },
      dispose() {
        running = false;
        if (raf) cancelAnimationFrame(raf);
        clearRoute();
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) {
            (Array.isArray(o.material) ? o.material : [o.material]).forEach((mm) => mm.dispose());
          }
        });
        renderer.dispose();
      }
    };
  }

  global.KargadaRoute3D = { create, PALETTES };
})(window);
