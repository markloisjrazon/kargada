/* ===================================================================
   KARGADA — 3D route engine

   A neon wireframe world built from the real route geometry:
     · an infinite grid plane with a scanning sweep
     · the route as a glowing tube with a brighter core
     · chevron arrows streaming along the path to show direction
     · waypoint pillars with steady beacons and rotating reticles
     · the booked vehicle driving the route, with a follow camera

   Everything is drawn with plain three.js primitives so it needs no
   post-processing passes, loaders or external assets.
   =================================================================== */
(function (global) {
  'use strict';

  const PALETTES = {
    dark: {
      bg: 0x04080e, fog: 0x04080e,
      grid: 0x0e3348, gridHot: 0x1b6c93,
      route: 0x00d8ff, routeGlow: 0x0a6f96,
      pickup: 0xffffff, drop: 0x00d8ff, truckAccent: 0x00d8ff,
      body: 0x202b36, cargo: 0x2a3844, glass: 0x061018,
      building: 0x0b1a26, buildingEdge: 0x1d6a8e,
      arrow: 0xaff4ff, text: 0xeaf6ff,
      hemiSky: 0x1d3b52, hemiGround: 0x04080e, hemi: 0.9, dir: 1.2, glowOpacity: 0.36
    },
    light: {
      bg: 0xe6eef5, fog: 0xe6eef5,
      grid: 0xb3c6d4, gridHot: 0x7aa8c4,
      route: 0x0077a8, routeGlow: 0x4fb3d4,
      pickup: 0x27323c, drop: 0x0077a8, truckAccent: 0x0077a8,
      body: 0xffffff, cargo: 0xf3f7fa, glass: 0x44525f,
      building: 0xd3dde6, buildingEdge: 0x9ab4c6,
      arrow: 0x0077a8, text: 0x16222c,
      hemiSky: 0xffffff, hemiGround: 0xbecad5, hemi: 1.5, dir: 1.9, glowOpacity: 0.22
    }
  };

  const WORLD = 52;   // route is normalised into a box of this size

  /**
   * Projects lat/lng pairs into centred, Y-up scene coordinates.
   * Equirectangular is accurate enough over a single delivery route.
   */
  function project(points) {
    const lat0 = points.reduce((s, p) => s + p[0], 0) / points.length;
    const lng0 = points.reduce((s, p) => s + p[1], 0) / points.length;
    const kx = Math.cos((lat0 * Math.PI) / 180);

    const raw = points.map((p) => [(p[1] - lng0) * kx, p[0] - lat0]);
    let maxAbs = 0;
    raw.forEach(([x, z]) => {
      maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(z));
    });
    const scale = maxAbs > 0 ? (WORLD / 2) / maxAbs : 1;

    // Negate Z so north points away from the camera.
    return raw.map(([x, z]) => ({ x: x * scale, z: -z * scale }));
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
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
    } catch (e) { return null; }

    let P = PALETTES[opts.theme === 'light' ? 'light' : 'dark'];

    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = false;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(P.bg);
    scene.fog = new THREE.Fog(P.fog, 60, 190);

    const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 700);

    // ----------------------------------------------------------- lights --
    const hemi = new THREE.HemisphereLight(P.hemiSky, P.hemiGround, P.hemi);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, P.dir);
    key.position.set(-30, 50, 24);
    scene.add(key);
    const fill = new THREE.PointLight(P.route, 2.4, 170);
    fill.position.set(0, 18, 0);
    scene.add(fill);

    // ------------------------------------------------------------- grid --
    const gridGroup = new THREE.Group();
    scene.add(gridGroup);

    const grid = new THREE.GridHelper(260, 65, P.gridHot, P.grid);
    grid.material.transparent = true;
    grid.material.opacity = 0.42;
    gridGroup.add(grid);

    const grid2 = new THREE.GridHelper(260, 13, P.gridHot, P.gridHot);
    grid2.material.transparent = true;
    grid2.material.opacity = 0.2;
    grid2.position.y = 0.01;
    gridGroup.add(grid2);

    // Radar sweep: a bright ring that expands outward and restarts.
    const sweepMat = new THREE.MeshBasicMaterial({
      color: P.route, transparent: true, opacity: 0.3,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
    });
    // A static horizon ring frames the grid.
    const sweep = new THREE.Mesh(new THREE.RingGeometry(46, 46.6, 128), sweepMat);
    sweep.rotation.x = -Math.PI / 2;
    sweep.position.y = 0.04;
    gridGroup.add(sweep);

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

    function track(obj) { disposables.push(obj); return obj; }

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

    /**
     * Scatters low-poly blocks either side of the corridor so the route
     * reads as running through a city rather than empty space. Instanced
     * so a few hundred blocks cost two draw calls.
     */
    function buildCity(pts) {
      const COUNT = 150;
      const bodyGeo = track(new THREE.BoxGeometry(1, 1, 1));
      const bodyMat = track(new THREE.MeshStandardMaterial({
        color: P.building, roughness: 0.85, metalness: 0.1
      }));
      const roofGeo = track(new THREE.BoxGeometry(1, 1, 1));
      const roofMat = track(new THREE.MeshBasicMaterial({
        color: P.buildingEdge, transparent: true, opacity: 0.75
      }));

      const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, COUNT);
      const roofs = new THREE.InstancedMesh(roofGeo, roofMat, COUNT);
      bodies.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      roofs.instanceMatrix.setUsage(THREE.StaticDrawUsage);

      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const up = new THREE.Vector3(0, 1, 0);

      // Deterministic pseudo-random so the skyline is stable across redraws.
      let seed = 1337;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };

      for (let i = 0; i < COUNT; i++) {
        const u = rnd();
        const centre = curve.getPointAt(u);
        const tan = curve.getTangentAt(u);
        const side = rnd() < 0.5 ? -1 : 1;
        const right = new THREE.Vector3().crossVectors(tan, up).normalize();

        // Keep a clear corridor either side of the carriageway.
        const offset = 11 + rnd() * 30;
        const along = (rnd() - 0.5) * 9;

        const x = centre.x + right.x * offset * side + tan.x * along;
        const z = centre.z + right.z * offset * side + tan.z * along;

        const w = 1.3 + rnd() * 2.6;
        const d = 1.3 + rnd() * 2.6;
        const h = 0.8 + Math.pow(rnd(), 2.6) * 6.5;
        const rot = Math.atan2(tan.x, tan.z);

        q.setFromAxisAngle(up, rot);
        m.compose(new THREE.Vector3(x, h / 2, z), q, new THREE.Vector3(w, h, d));
        bodies.setMatrixAt(i, m);

        m.compose(new THREE.Vector3(x, h + 0.06, z), q, new THREE.Vector3(w * 1.02, 0.12, d * 1.02));
        roofs.setMatrixAt(i, m);
      }

      bodies.instanceMatrix.needsUpdate = true;
      roofs.instanceMatrix.needsUpdate = true;
      track(bodies);
      track(roofs);
      routeGroup.add(bodies);
      routeGroup.add(roofs);
    }

    /**
     * @param {Array<[number,number]>} latlngs  ordered route geometry
     * @param {object} meta  { stops: [{index, kind, label}], icon }
     */
    function setRoute(latlngs, meta) {
      clearRoute();
      if (!latlngs || latlngs.length < 2) return;

      const pts = project(latlngs).map((p) => new THREE.Vector3(p.x, 0.5, p.z));
      curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3);
      routeLength = curve.getLength();

      // --- route tube: a solid core inside a soft additive shell ---------
      const seg = Math.min(420, Math.max(80, pts.length * 5));

      const coreMat = track(new THREE.MeshBasicMaterial({ color: P.route }));
      const core = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, 0.3, 10, false), coreMat);
      track(core);
      routeGroup.add(core);

      const glowMat = track(new THREE.MeshBasicMaterial({
        color: P.routeGlow, transparent: true, opacity: P.glowOpacity,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      const glow = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, 1.05, 10, false), glowMat);
      track(glow);
      routeGroup.add(glow);

      // Ground shadow of the route, so the path reads against the grid.
      const shadowMat = track(new THREE.MeshBasicMaterial({
        color: P.route, transparent: true, opacity: 0.16, depthWrite: false
      }));
      const shadowPts = pts.map((v) => new THREE.Vector3(v.x, 0.03, v.z));
      const shadowCurve = new THREE.CatmullRomCurve3(shadowPts, false, 'catmullrom', 0.3);
      const routeShadow = new THREE.Mesh(
        new THREE.TubeGeometry(shadowCurve, seg, 0.5, 6, false), shadowMat
      );
      track(routeShadow);
      routeGroup.add(routeShadow);

      buildCity(pts);

      // --- direction chevrons streaming along the path -------------------
      const arrowGeo = track(new THREE.ConeGeometry(0.42, 1.1, 4));
      const arrowMat = track(new THREE.MeshBasicMaterial({
        color: P.arrow, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      const arrowCount = Math.min(34, Math.max(8, Math.round(routeLength / 3.2)));
      for (let i = 0; i < arrowCount; i++) {
        const a = new THREE.Mesh(arrowGeo, arrowMat);
        a.userData.offset = i / arrowCount;
        routeGroup.add(a);
        arrows.push(a);
      }

      // --- waypoint pillars, beacons and reticles ------------------------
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

        // Vertical light beam
        const beamMat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.22,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
        }));
        const beam = new THREE.Mesh(track(new THREE.CylinderGeometry(0.16, 0.5, 18, 12, 1, true)), beamMat);
        beam.position.y = 9;
        node.add(beam);

        // Blinking core
        const coreM = track(new THREE.MeshBasicMaterial({ color: colour }));
        const orb = new THREE.Mesh(track(new THREE.SphereGeometry(0.62, 18, 14)), coreM);
        orb.position.y = 1.5;
        node.add(orb);

        const haloMat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.26,
          blending: THREE.AdditiveBlending, depthWrite: false
        }));
        const halo = new THREE.Mesh(track(new THREE.SphereGeometry(1.15, 18, 14)), haloMat);
        halo.position.y = 1.5;
        node.add(halo);

        // Ground pulse ring
        const pulseMat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.34, side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending, depthWrite: false
        }));
        const pulse = new THREE.Mesh(track(new THREE.RingGeometry(1.15, 1.4, 48)), pulseMat);
        pulse.rotation.x = -Math.PI / 2;
        pulse.position.y = 0.06;
        node.add(pulse);

        // Crosshair reticle: two counter-rotating broken rings + ticks
        const reticleMat = track(new THREE.MeshBasicMaterial({
          color: colour, transparent: true, opacity: 0.85,
          blending: THREE.AdditiveBlending, depthWrite: false
        }));
        const ringA = new THREE.Mesh(track(new THREE.TorusGeometry(2.0, 0.045, 6, 48, Math.PI * 1.25)), reticleMat);
        ringA.rotation.x = -Math.PI / 2;
        ringA.position.y = 0.1;
        node.add(ringA);

        const ringB = new THREE.Mesh(track(new THREE.TorusGeometry(2.6, 0.035, 6, 48, Math.PI * 0.75)), reticleMat);
        ringB.rotation.x = -Math.PI / 2;
        ringB.position.y = 0.1;
        node.add(ringB);

        const tickGeo = track(new THREE.BoxGeometry(0.07, 0.07, 0.75));
        [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((ang) => {
          const tick = new THREE.Mesh(tickGeo, reticleMat);
          tick.position.set(Math.sin(ang) * 3.1, 0.1, Math.cos(ang) * 3.1);
          tick.rotation.y = ang;
          node.add(tick);
        });

        routeGroup.add(node);
        beacons.push({ node, orb, halo, pulse, ringA, ringB, beam, phase: Math.random() * Math.PI * 2 });
      });

      // --- the vehicle ---------------------------------------------------
      if (global.KargadaTruck3D) {
        const built = global.KargadaTruck3D.buildTruck(THREE, (meta && meta.icon) || 'closedvan', {
          body: P.body, cargo: P.cargo, accent: P.truckAccent, glass: P.glass
        });
        truck = built.group;
        truckWheels = built.wheels;
        truckWheelR = built.wheelR;
        built.materials.forEach((m) => disposables.push({ material: m }));
        // Scale the unit so a long wing van still reads on a short route.
        const s = Math.max(0.7, Math.min(2.2, routeLength / 60));
        truck.scale.setScalar(s);
        truckLen = built.length * s;
        routeGroup.add(truck);
      }

      frameRoute();
      setProgress(progress);
    }

    // ----------------------------------------------------------- camera --
    let camMode = opts.cameraMode || 'orbit';   // 'orbit' | 'follow'
    let orbitAngle = 0.6;
    let orbitDist = WORLD * 1.25;
    let orbitHeight = WORLD * 0.62;
    let userAngle = null;
    let progress = 0;

    function frameRoute() {
      orbitDist = WORLD * 1.15;
      orbitHeight = WORLD * 0.78;
    }

    function updateCamera(dt) {
      if (camMode === 'follow' && curve && truck) {
        const at = Math.min(1, progress);
        const here = curve.getPointAt(at);
        const tangent = curve.getTangentAt(at);
        if (!here || !tangent) return;
        const back = tangent.clone().multiplyScalar(-1);
        // Sit off to one side so the unit reads in three-quarter view
        // instead of hiding directly behind its own tail.
        const right = new THREE.Vector3()
          .crossVectors(tangent, new THREE.Vector3(0, 1, 0))
          .normalize()
          .multiplyScalar(truckLen * 0.75 + 3);
        const pos = here.clone()
          .add(back.multiplyScalar(truckLen * 1.35 + 6))
          .add(right)
          .add(new THREE.Vector3(0, truckLen * 0.42 + 3.6, 0));
        camera.position.lerp(pos, Math.min(1, dt * 2.2));

        // Aim a little further down the route so the road leads the eye.
        const ahead = curve.getPointAt(Math.min(1, at + 0.035)) || here;
        camera.lookAt(ahead.x, ahead.y + truckLen * 0.18, ahead.z);
        return;
      }
      if (userAngle === null) orbitAngle += dt * 0.085;
      const a = userAngle !== null ? userAngle : orbitAngle;
      camera.position.set(Math.sin(a) * orbitDist, orbitHeight, Math.cos(a) * orbitDist);
      camera.lookAt(0, 0, 0);
    }

    // Drag to spin, wheel to zoom.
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
      orbitDist = Math.max(18, Math.min(150, orbitDist + Math.sign(e.deltaY) * 4));
      orbitHeight = orbitDist * 0.5;
    }, { passive: false });

    // -------------------------------------------------------- progress --
    function setProgress(t) {
      progress = Math.max(0, Math.min(1, Number(t) || 0));
      if (!curve || !truck) return;
      const pos = curve.getPointAt(progress);
      const tan = curve.getTangentAt(progress);
      if (!pos || !tan) return;
      truck.position.set(pos.x, 0.08, pos.z);
      truck.lookAt(pos.x + tan.x, 0.08, pos.z + tan.z);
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

      // Chevrons flow toward the destination
      if (curve) {
        for (const a of arrows) {
          a.userData.offset = (a.userData.offset + dt * 0.055) % 1;
          const u = a.userData.offset;
          const p = curve.getPointAt(u);
          const tan = curve.getTangentAt(u);
          if (!p || !tan) continue;
          a.position.copy(p).setY(p.y + 0.05);
          a.lookAt(p.x + tan.x, p.y + 0.05 + tan.y, p.z + tan.z);
          a.rotateX(Math.PI / 2);
          // Fade in and out at the ends of the run
          a.material.opacity = 0.9;
          a.scale.setScalar(0.8 + Math.sin(u * Math.PI) * 0.35);
        }
      }

      // Beacons hold a steady glow; only the reticles rotate.
      for (const b of beacons) {
        b.ringA.rotation.z += dt * 0.35;
        b.ringB.rotation.z -= dt * 0.25;
      }

      // Wheels turn with travel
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
    function setTheme(name) {
      P = PALETTES[name === 'light' ? 'light' : 'dark'];
      scene.background = new THREE.Color(P.bg);
      scene.fog.color = new THREE.Color(P.fog);
      hemi.color = new THREE.Color(P.hemiSky);
      hemi.groundColor = new THREE.Color(P.hemiGround);
      hemi.intensity = P.hemi;
      key.intensity = P.dir;
      fill.color = new THREE.Color(P.route);
      grid.material.color = new THREE.Color(P.grid);
      grid2.material.color = new THREE.Color(P.gridHot);
      sweepMat.color = new THREE.Color(P.route);
      if (lastRoute) setRoute(lastRoute.latlngs, lastRoute.meta);
    }

    let lastRoute = null;
    function setRouteCached(latlngs, meta) {
      lastRoute = { latlngs: latlngs, meta: meta };
      setRoute(latlngs, meta);
    }

    return {
      setRoute: setRouteCached,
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
            (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
          }
        });
        renderer.dispose();
      }
    };
  }

  global.KargadaRoute3D = { create, PALETTES };
})(window);
