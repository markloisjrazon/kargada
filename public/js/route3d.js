/* ===================================================================
   KARGADA — 3D route engine (topographic)

   A contour-mapped terrain with the route laid over it as a warm amber
   line, place labels, route shields and bracketed callouts — the
   cartographic language of a navigation console.

   Contours are baked into a canvas texture from the same height field
   that displaces the mesh, so the lines sit exactly on the landform
   without needing a custom shader.
   =================================================================== */
(function (global) {
  'use strict';

  const PALETTES = {
    dark: {
      skyTop: '#0c141c', skyBottom: '#1b2630',
      fog: 0x18222c, fogNear: 90, fogFar: 330,
      terrain: '#263440', terrainLo: '#1a252f', contour: 'rgba(188,214,232,0.30)',
      contourMajor: 'rgba(206,228,244,0.52)',
      route: 0xf0a63c, routeCore: 0xffd79a,
      origin: 0xf0a63c, drop: 0xf0a63c,
      body: 0xdfe6ec, cargo: 0xeef2f6, glass: 0x1b242e, truckAccent: 0xf0a63c,
      label: '#e8f0f7', labelDim: 'rgba(188,210,228,0.72)',
      shieldFill: 'rgba(10,18,26,0.9)', shieldEdge: '#7fb4d8', shieldText: '#9fd0ee',
      calloutFill: 'rgba(10,18,26,0.86)', calloutTick: '#c6dced', calloutValue: '#9fd0ee',
      hemiSky: 0x6a8ca8, hemiGround: 0x0e161d, hemi: 0.9,
      sun: 0xdce9f6, sunInt: 1.5, exposure: 1.12
    },
    light: {
      skyTop: '#c3d3e0', skyBottom: '#eaf0f5',
      fog: 0xdfe8ef, fogNear: 110, fogFar: 380,
      terrain: '#cfdae3', terrainLo: '#b9c7d3', contour: 'rgba(70,100,125,0.28)',
      contourMajor: 'rgba(48,76,99,0.5)',
      route: 0xd9821a, routeCore: 0xffc268,
      origin: 0xd9821a, drop: 0xd9821a,
      body: 0xffffff, cargo: 0xf4f7fa, glass: 0x4a5a69, truckAccent: 0xd9821a,
      label: '#17222c', labelDim: 'rgba(40,62,80,0.75)',
      shieldFill: 'rgba(255,255,255,0.92)', shieldEdge: '#3d6c8d', shieldText: '#1d4765',
      calloutFill: 'rgba(255,255,255,0.9)', calloutTick: '#436684', calloutValue: '#1d4765',
      hemiSky: 0xffffff, hemiGround: 0xb6c4d0, hemi: 1.3,
      sun: 0xfff7ea, sunInt: 2.0, exposure: 1.0
    }
  };

  const WORLD = 56;          // route normalised into a box of this size
  const TERRAIN = 230;       // terrain plane extent
  const TERRAIN_SEG = 200;   // displacement resolution
  const CONTOUR_PX = 1024;    // contour texture resolution
  const CONTOUR_STEP = 1.5;  // scene units between contour lines

  /* ------------------------------------------------------- height field -- */
  /** Deterministic rolling landform; identical every redraw. */
  function heightAt(x, z) {
    let h = 0;
    h += Math.sin(x * 0.0205 + 1.7) * Math.cos(z * 0.0242 - 0.6) * 10.5;
    h += Math.sin(x * 0.0455) * Math.cos(z * 0.0381) * 5.4;
    h += Math.sin(x * 0.0931 + 2.3) * Math.cos(z * 0.0825 + 1.1) * 1.7;

    const massif = (px, pz, amp, rad) => {
      const dx = x - px, dz = z - pz;
      return amp * Math.exp(-(dx * dx + dz * dz) / (2 * rad * rad));
    };
    h += massif(-46, -32, 17, 24);
    h += massif(42, 34, 14, 20);
    h += massif(12, -56, 11, 17);
    h += massif(-30, 52, 9, 16);
    return h;
  }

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

  /**
   * Bakes contour lines by banding the height field and marking pixels
   * where the band index changes — an edge detect, far cheaper than
   * marching squares and visually identical at this line weight.
   */
  function contourTexture(THREE, P) {
    const N = CONTOUR_PX;
    const c = document.createElement('canvas');
    c.width = N; c.height = N;
    const ctx = c.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, N, N);
    grad.addColorStop(0, P.terrain);
    grad.addColorStop(1, P.terrainLo);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, N, N);

    const bands = new Int16Array(N * N);
    const half = TERRAIN / 2;
    for (let j = 0; j < N; j++) {
      const z = -half + (j / (N - 1)) * TERRAIN;
      for (let i = 0; i < N; i++) {
        const x = -half + (i / (N - 1)) * TERRAIN;
        bands[j * N + i] = Math.floor(heightAt(x, z) / CONTOUR_STEP);
      }
    }

    const img = ctx.getImageData(0, 0, N, N);
    const d = img.data;
    const minor = parseRGBA(P.contour);
    const major = parseRGBA(P.contourMajor);

    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        const b = bands[j * N + i];
        if (b !== bands[j * N + i + 1] || b !== bands[(j + 1) * N + i]) {
          // Every fifth contour is drawn heavier, as on a printed map.
          const col = (b % 5 === 0) ? major : minor;
          const o = (j * N + i) * 4;
          d[o]     = d[o]     + (col[0] - d[o]) * col[3];
          d[o + 1] = d[o + 1] + (col[1] - d[o + 1]) * col[3];
          d[o + 2] = d[o + 2] + (col[2] - d[o + 2]) * col[3];
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function parseRGBA(str) {
    const m = str.match(/rgba?\(([^)]+)\)/);
    if (!m) return [255, 255, 255, 0.3];
    const p = m[1].split(',').map((v) => parseFloat(v));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }

  /* ------------------------------------------------------------- labels -- */
  /** Plain place name, as printed on a map — no frame. */
  function placeLabel(THREE, text, colour, size) {
    const fs = size || 46;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = `500 ${fs}px "Oswald", system-ui, sans-serif`;
    g.font = font;
    const w = Math.ceil(g.measureText(text).width);
    c.width = w + 30; c.height = fs + 26;
    const ctx = c.getContext('2d');
    ctx.font = font;
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = colour;
    ctx.letterSpacing = '3px';
    ctx.fillText(text, 15, 12);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
    }));
    spr.scale.set(c.width / 46, c.height / 46, 1);
    return spr;
  }

  /** Bracketed readout with tick marks, as in the reference. */
  function calloutLabel(THREE, value, caption, P) {
    const vFs = 40, cFs = 22, pad = 18, tick = 10;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    g.font = `600 ${vFs}px "Oswald", system-ui, sans-serif`;
    const vw = g.measureText(value).width;
    g.font = `500 ${cFs}px "Oswald", system-ui, sans-serif`;
    const cw = g.measureText(caption).width;

    c.width = Math.ceil(Math.max(vw, cw)) + pad * 2 + 40;
    c.height = vFs + cFs + pad * 2 + tick + 10;

    const ctx = c.getContext('2d');
    // Tick rule across the top, open in the middle.
    ctx.strokeStyle = P.calloutTick;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(2, tick); ctx.lineTo(2, 2); ctx.lineTo(c.width * 0.3, 2);
    ctx.moveTo(c.width * 0.7, 2); ctx.lineTo(c.width - 2, 2); ctx.lineTo(c.width - 2, tick);
    ctx.stroke();

    ctx.fillStyle = P.calloutFill;
    ctx.fillRect(0, tick + 4, c.width, c.height - tick - 4);

    ctx.textBaseline = 'top';
    ctx.fillStyle = P.calloutValue;
    ctx.font = `600 ${vFs}px "Oswald", system-ui, sans-serif`;
    ctx.fillText(value, pad, tick + 10);

    ctx.fillStyle = P.labelDim;
    ctx.font = `500 ${cFs}px "Oswald", system-ui, sans-serif`;
    ctx.letterSpacing = '2px';
    ctx.fillText(caption, pad, tick + 12 + vFs);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
    }));
    spr.scale.set(c.width / 46, c.height / 46, 1);
    return spr;
  }

  /** Rounded route shield carrying a leg number. */
  function shieldLabel(THREE, text, P) {
    const s = 62;
    const c = document.createElement('canvas');
    c.width = s; c.height = s;
    const ctx = c.getContext('2d');
    const r = 11;
    ctx.beginPath();
    ctx.roundRect(4, 4, s - 8, s - 8, r);
    ctx.fillStyle = P.shieldFill;
    ctx.fill();
    ctx.strokeStyle = P.shieldEdge;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = P.shieldText;
    ctx.font = `600 30px "Oswald", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, s / 2, s / 2 + 2);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
    }));
    spr.scale.set(1.7, 1.7, 1);
    return spr;
  }

  /* -------------------------------------------------------- projection -- */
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

  /* ============================================================ engine == */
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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = P.exposure;

    const scene = new THREE.Scene();
    scene.background = skyTexture(THREE, P.skyTop, P.skyBottom);
    scene.fog = new THREE.Fog(P.fog, P.fogNear, P.fogFar);

    const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.5, 1200);

    const hemi = new THREE.HemisphereLight(P.hemiSky, P.hemiGround, P.hemi);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(P.sun, P.sunInt);
    sun.position.set(-70, 95, 55);
    scene.add(sun);
    const ambient = new THREE.AmbientLight(0xffffff, 0.18);
    scene.add(ambient);

    /* ------------------------------------------------------- terrain -- */
    const terrainGeo = new THREE.PlaneGeometry(TERRAIN, TERRAIN, TERRAIN_SEG, TERRAIN_SEG);
    terrainGeo.rotateX(-Math.PI / 2);
    {
      const pos = terrainGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
      }
      pos.needsUpdate = true;
      terrainGeo.computeVertexNormals();
    }
    let terrainTex = contourTexture(THREE, P);
    const terrainMat = new THREE.MeshStandardMaterial({
      map: terrainTex, roughness: 0.97, metalness: 0
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    scene.add(terrain);

    /* ------------------------------------------------ dynamic layers -- */
    const routeGroup = new THREE.Group();
    scene.add(routeGroup);

    let curve = null;
    let truck = null;
    let truckWheels = [];
    let truckWheelR = 0.46;
    let truckLen = 8;
    let routeLength = 1;
    let disposables = [];

    const track = (o) => { disposables.push(o); return o; };
    const lift = (x, z, by) => heightAt(x, z) + (by || 0);

    function clearRoute() {
      routeGroup.clear();
      disposables.forEach((d) => {
        if (d.geometry) d.geometry.dispose();
        if (d.material) {
          (Array.isArray(d.material) ? d.material : [d.material]).forEach((m) => m.dispose());
        }
      });
      disposables = [];
      truck = null;
      truckWheels = [];
      curve = null;
    }

    /** Flat ribbon that drapes over the landform. */
    function ribbonGeometry(samples, halfWidth, yOffset) {
      const pts = curve.getSpacedPoints(samples);
      const n = pts.length;
      const position = new Float32Array(n * 2 * 3);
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

        const lx = p.x + right.x, lz = p.z + right.z;
        const rx = p.x - right.x, rz = p.z - right.z;
        const o = i * 6;
        position[o]     = lx; position[o + 1] = lift(lx, lz, yOffset); position[o + 2] = lz;
        position[o + 3] = rx; position[o + 4] = lift(rx, rz, yOffset); position[o + 5] = rz;

        if (i < n - 1) {
          const k = i * 2;
          index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      return g;
    }

    function buildRibbon(samples) {
      const band = (halfWidth, yOff, colour, opacity, additive) => {
        const mat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: opacity < 1, opacity: opacity,
          blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
          depthWrite: !additive, side: THREE.DoubleSide, toneMapped: false
        }));
        const mesh = new THREE.Mesh(track(ribbonGeometry(samples, halfWidth, yOff)), mat);
        track(mesh);
        routeGroup.add(mesh);
      };
      const w = WORLD * 0.010;
      band(w * 2.8, 0.22, P.route, 0.16, true);
      band(w * 1.0, 0.30, P.route, 1, false);
      band(w * 0.3, 0.36, P.routeCore, 0.85, false);
    }

    /* ------------------------------------------------- instrumentation -- */
    function instrument(meta) {
      const km = (meta && meta.distanceKm) || routeLength;
      const avgKph = (meta && meta.avgKph) || 0;
      const elevations = (meta && meta.elevations) || null;
      const stepKm = Math.max(5, Math.round(km / 4 / 5) * 5);

      for (let d = stepKm; d < km - stepKm * 0.4; d += stepKm) {
        const u = d / km;
        const p = curve.getPointAt(u);
        if (!p) continue;
        const tan = curve.getTangentAt(u) || new THREE.Vector3(0, 0, 1);
        const right = new THREE.Vector3()
          .crossVectors(tan, new THREE.Vector3(0, 1, 0))
          .normalize()
          .multiplyScalar(WORLD * 0.085);

        // Prefer a measured ground elevation; fall back to trip progress.
        let value = d.toFixed(0) + ' km';
        let caption = avgKph ? Math.round((d / Math.max(avgKph, 1)) * 60) + ' MIN ELAPSED' : 'FROM ORIGIN';
        if (elevations) {
          const idx = Math.min(elevations.length - 1, Math.round(u * (elevations.length - 1)));
          const e = elevations[idx];
          if (typeof e === 'number') {
            value = Math.round(e) + ' m';
            caption = 'ABOVE SEA LEVEL';
          }
        }

        const spr = calloutLabel(THREE, value, caption, P);
        const lx = p.x + right.x, lz = p.z + right.z;
        spr.position.set(lx, lift(lx, lz, WORLD * 0.07), lz);
        track(spr);
        routeGroup.add(spr);

        const leadMat = track(new THREE.LineBasicMaterial({
          color: P.route, transparent: true, opacity: 0.45, toneMapped: false
        }));
        const leadGeo = track(new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(p.x, lift(p.x, p.z, 0.4), p.z),
          new THREE.Vector3(lx, lift(lx, lz, WORLD * 0.045), lz)
        ]));
        track(new THREE.Line(leadGeo, leadMat));
        routeGroup.add(new THREE.Line(leadGeo, leadMat));
      }
    }

    /* ------------------------------------------------------- set route -- */
    function setRoute(latlngs, meta) {
      clearRoute();
      if (!latlngs || latlngs.length < 2) return;

      const pts = project(latlngs).map((p) => new THREE.Vector3(p.x, 0, p.z));
      curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
      routeLength = curve.getLength();

      buildRibbon(Math.min(900, Math.max(180, pts.length * 3)));
      instrument(meta);

      const stops = (meta && meta.stops) || [
        { index: 0, kind: 'pickup' },
        { index: latlngs.length - 1, kind: 'drop' }
      ];

      stops.forEach((stop, n) => {
        const idx = Math.max(0, Math.min(pts.length - 1, stop.index));
        const base = pts[idx];
        const y = lift(base.x, base.z, 0);

        // Marker post with a glowing head.
        const postMat = track(new THREE.MeshBasicMaterial({ color: P.route, toneMapped: false }));
        const post = new THREE.Mesh(track(new THREE.CylinderGeometry(0.12, 0.12, 3.2, 10)), postMat);
        post.position.set(base.x, y + 1.6, base.z);
        track(post);
        routeGroup.add(post);

        const halo = new THREE.Mesh(
          track(new THREE.CircleGeometry(WORLD * 0.035, 40)),
          track(new THREE.MeshBasicMaterial({
            color: P.route, transparent: true, opacity: 0.22,
            blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
          }))
        );
        halo.rotation.x = -Math.PI / 2;
        halo.position.set(base.x, y + 0.14, base.z);
        track(halo);
        routeGroup.add(halo);

        // Shield carries the leg number; origin gets a dot.
        const shield = shieldLabel(THREE, stop.kind === 'pickup' ? '0' : String(n), P);
        shield.position.set(base.x, y + 4.6, base.z);
        track(shield);
        routeGroup.add(shield);

        if (stop.label) {
          const name = String(stop.label).split(',')[0].toUpperCase();
          const lab = placeLabel(THREE, name, P.label, 44);
          lab.position.set(base.x, y + 7.0, base.z);
          track(lab);
          routeGroup.add(lab);
        }
      });

      // Terrain feature names, placed clear of the corridor.
      ((meta && meta.places) || []).forEach((pl) => {
        const lab = placeLabel(THREE, String(pl.name).toUpperCase(), P.labelDim, 38);
        lab.position.set(pl.x, lift(pl.x, pl.z, 3.2), pl.z);
        track(lab);
        routeGroup.add(lab);
      });

      if (global.KargadaTruck3D) {
        const built = global.KargadaTruck3D.buildTruck(THREE, (meta && meta.icon) || 'closedvan', {
          body: P.body, cargo: P.cargo, accent: P.truckAccent, glass: P.glass
        });
        truck = built.group;
        truckWheels = built.wheels;
        truckWheelR = built.wheelR;
        built.materials.forEach((mm) => disposables.push({ material: mm }));
        const s = Math.max(0.8, Math.min(2.0, routeLength / 70));
        truck.scale.setScalar(s);
        truckLen = built.length * s;
        routeGroup.add(truck);
      }

      let radius = 1;
      pts.forEach((p) => { radius = Math.max(radius, Math.hypot(p.x, p.z)); });
      orbitDist = Math.max(34, radius * 2.7);
      orbitHeight = orbitDist * 0.52;

      setProgress(progress);
    }

    /* ----------------------------------------------------------- camera -- */
    let camMode = opts.cameraMode || 'orbit';
    let orbitAngle = 0.7;
    let orbitDist = WORLD * 1.3;
    let orbitHeight = WORLD * 0.8;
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
          .add(right);
        pos.y = lift(pos.x, pos.z, truckLen * 0.5 + 4);
        camera.position.lerp(pos, Math.min(1, dt * 2.4));
        const ahead = curve.getPointAt(Math.min(1, at + 0.04)) || here;
        camera.lookAt(ahead.x, lift(ahead.x, ahead.z, truckLen * 0.2), ahead.z);
        return;
      }
      if (userAngle === null) orbitAngle += dt * 0.05;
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
      orbitDist = Math.max(20, Math.min(220, orbitDist + Math.sign(e.deltaY) * 5));
      orbitHeight = orbitDist * 0.62;
    }, { passive: false });

    function setProgress(t) {
      progress = Math.max(0, Math.min(1, Number(t) || 0));
      if (!curve || !truck) return;
      const pos = curve.getPointAt(progress);
      const tan = curve.getTangentAt(progress);
      if (!pos || !tan) return;
      truck.position.set(pos.x, lift(pos.x, pos.z, 0.3), pos.z);
      truck.lookAt(pos.x + tan.x, truck.position.y, pos.z + tan.z);
    }

    /* -------------------------------------------------------- animation -- */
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

    /* ---------------------------------------------------------- theming -- */
    let lastRoute = null;

    function setTheme(name) {
      P = PALETTES[name === 'light' ? 'light' : 'dark'];
      scene.background = skyTexture(THREE, P.skyTop, P.skyBottom);
      scene.fog.color = new THREE.Color(P.fog);
      scene.fog.near = P.fogNear;
      scene.fog.far = P.fogFar;
      hemi.color = new THREE.Color(P.hemiSky);
      hemi.groundColor = new THREE.Color(P.hemiGround);
      hemi.intensity = P.hemi;
      sun.color = new THREE.Color(P.sun);
      sun.intensity = P.sunInt;
      renderer.toneMappingExposure = P.exposure;
      if (terrainTex) terrainTex.dispose();
      terrainTex = contourTexture(THREE, P);
      terrainMat.map = terrainTex;
      terrainMat.needsUpdate = true;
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
        terrainGeo.dispose();
        terrainMat.dispose();
        if (terrainTex) terrainTex.dispose();
        renderer.dispose();
      }
    };
  }

  global.KargadaRoute3D = { create, PALETTES, heightAt };
})(window);
