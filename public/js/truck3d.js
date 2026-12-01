/* ===================================================================
   KARGADA — live 3D truck
   A three.js scene showing the booked unit in motion. The truck holds
   position while the road, markings and roadside furniture stream past,
   which reads as movement without ever running out of world.
   =================================================================== */
(function (global) {
  'use strict';

  /** Body proportions per fleet group, in scene units. */
  const PROFILES = {
    sedan:        { cab: 2.6, cargo: 0,   height: 0.95, width: 1.5, axles: 2, open: false, low: true },
    suv:          { cab: 2.8, cargo: 0,   height: 1.15, width: 1.6, axles: 2, open: false, low: true },
    van:          { cab: 1.5, cargo: 2.6, height: 1.6,  width: 1.7, axles: 2, open: false },
    pickup:       { cab: 1.7, cargo: 2.0, height: 1.25, width: 1.7, axles: 2, open: true },
    l300:         { cab: 1.5, cargo: 2.8, height: 1.65, width: 1.7, axles: 2, open: false },
    closedvan:    { cab: 1.8, cargo: 4.0, height: 2.1,  width: 1.95, axles: 2, open: false },
    opentruck:    { cab: 1.8, cargo: 4.2, height: 1.5,  width: 1.95, axles: 2, open: true },
    fwd:          { cab: 2.0, cargo: 5.4, height: 2.4,  width: 2.1, axles: 3, open: false },
    wingvan:      { cab: 2.1, cargo: 7.4, height: 2.6,  width: 2.2, axles: 3, open: false }
  };

  const THEMES = {
    dark:  { sky: 0x0a0a0c, fog: 0x0a0a0c, road: 0x1b1b20, ground: 0x111115,
             line: 0xc9a961, body: 0xe8e4dc, cargo: 0xf2efe9, accent: 0xc9a961,
             hemiSky: 0x404050, hemiGround: 0x101014, dirInt: 1.5, hemiInt: 1.1 },
    light: { sky: 0xe9e5dd, fog: 0xe9e5dd, road: 0xb2ada3, ground: 0xd8d3c8,
             line: 0x9a7724, body: 0xffffff, cargo: 0xfbfaf7, accent: 0x9a7724,
             hemiSky: 0xffffff, hemiGround: 0xbdb8ac, dirInt: 2.0, hemiInt: 1.4 }
  };

  function profileFor(iconId) {
    return PROFILES[iconId] || PROFILES.closedvan;
  }

  /**
   * @returns {object|null} controller, or null when WebGL is unavailable.
   */
  function create(canvas, options) {
    const opts = options || {};
    if (typeof global.THREE === 'undefined') return null;
    const THREE = global.THREE;

    // Probe WebGL before building anything.
    try {
      const probe = document.createElement('canvas');
      const ctx = probe.getContext('webgl') || probe.getContext('experimental-webgl');
      if (!ctx) return null;
    } catch (e) {
      return null;
    }

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
    } catch (e) {
      return null;
    }

    let theme = THEMES[opts.theme === 'light' ? 'light' : 'dark'];
    let profile = profileFor(opts.icon);

    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(theme.sky);
    scene.fog = new THREE.Fog(theme.fog, 26, 78);

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 400);

    // ---------------------------------------------------------- lights --
    const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiInt);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, theme.dirInt);
    sun.position.set(-9, 14, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 60;
    sun.shadow.camera.left = -18;
    sun.shadow.camera.right = 18;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    scene.add(sun);

    const rim = new THREE.DirectionalLight(theme.accent, 0.5);
    rim.position.set(10, 6, -10);
    scene.add(rim);

    // ----------------------------------------------------------- world --
    const world = new THREE.Group();
    scene.add(world);

    const groundMat = new THREE.MeshStandardMaterial({ color: theme.ground, roughness: 1 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 420), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -120;
    ground.receiveShadow = true;
    world.add(ground);

    const roadMat = new THREE.MeshStandardMaterial({ color: theme.road, roughness: 0.95 });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(11, 420), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.02, -120);
    road.receiveShadow = true;
    world.add(road);

    // Streaming elements: centre dashes, edge lines and roadside posts.
    const lineMat = new THREE.MeshStandardMaterial({
      color: theme.line, roughness: 0.5, emissive: new THREE.Color(theme.line), emissiveIntensity: 0.25
    });
    const postMat = new THREE.MeshStandardMaterial({ color: theme.body, roughness: 0.8 });

    const SPAN = 180;        // length of the recycling corridor
    const DASH_GAP = 9;
    const dashes = [];
    const dashGeo = new THREE.BoxGeometry(0.22, 0.04, 3.4);
    for (let z = 12; z > -SPAN; z -= DASH_GAP) {
      const d = new THREE.Mesh(dashGeo, lineMat);
      d.position.set(0, 0.05, z);
      world.add(d);
      dashes.push(d);
    }

    const posts = [];
    const postGeo = new THREE.BoxGeometry(0.16, 1.05, 0.16);
    for (let z = 12; z > -SPAN; z -= 14) {
      [-7.2, 7.2].forEach((x) => {
        const p = new THREE.Mesh(postGeo, postMat);
        p.position.set(x, 0.52, z);
        p.castShadow = true;
        world.add(p);
        posts.push(p);
      });
    }

    // ----------------------------------------------------------- truck --
    const truck = new THREE.Group();
    scene.add(truck);

    const bodyMat = new THREE.MeshStandardMaterial({ color: theme.body, roughness: 0.42, metalness: 0.12 });
    const cargoMat = new THREE.MeshStandardMaterial({ color: theme.cargo, roughness: 0.6, metalness: 0.05 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.18, metalness: 0.6 });
    const trimMat = new THREE.MeshStandardMaterial({
      color: theme.accent, roughness: 0.35, metalness: 0.4,
      emissive: new THREE.Color(theme.accent), emissiveIntensity: 0.18
    });
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.9 });
    const hubMat = new THREE.MeshStandardMaterial({ color: theme.accent, roughness: 0.4, metalness: 0.5 });

    const totalLen = profile.cab + profile.cargo;
    const wheelR = profile.low ? 0.34 : 0.46;
    const deckY = wheelR + 0.22;

    // Chassis
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(profile.width * 0.92, 0.18, totalLen),
      trimMat
    );
    chassis.position.set(0, deckY - 0.08, 0);
    chassis.castShadow = true;
    truck.add(chassis);

    // Cab
    const cabH = profile.low ? profile.height : profile.height * 0.78;
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(profile.width, cabH, profile.cab),
      bodyMat
    );
    cab.position.set(0, deckY + cabH / 2, totalLen / 2 - profile.cab / 2);
    cab.castShadow = true;
    truck.add(cab);

    // Windscreen
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(profile.width * 0.88, cabH * 0.42, 0.08),
      glassMat
    );
    glass.position.set(0, deckY + cabH * 0.68, totalLen / 2 - 0.02);
    truck.add(glass);

    // Cargo body
    if (profile.cargo > 0) {
      if (profile.open) {
        const deck = new THREE.Mesh(
          new THREE.BoxGeometry(profile.width, 0.16, profile.cargo),
          cargoMat
        );
        deck.position.set(0, deckY + 0.08, totalLen / 2 - profile.cab - profile.cargo / 2);
        deck.castShadow = true;
        truck.add(deck);
        // Side stakes
        const stakeGeo = new THREE.BoxGeometry(0.08, 0.6, 0.08);
        const n = Math.max(2, Math.round(profile.cargo / 1.1));
        for (let i = 0; i <= n; i++) {
          const z = totalLen / 2 - profile.cab - (profile.cargo * i) / n;
          [-profile.width / 2, profile.width / 2].forEach((x) => {
            const s = new THREE.Mesh(stakeGeo, cargoMat);
            s.position.set(x, deckY + 0.44, z);
            s.castShadow = true;
            truck.add(s);
          });
        }
      } else {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(profile.width * 1.04, profile.height, profile.cargo),
          cargoMat
        );
        box.position.set(0, deckY + profile.height / 2, totalLen / 2 - profile.cab - profile.cargo / 2);
        box.castShadow = true;
        truck.add(box);

        // Brand stripe down the flank
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(profile.width * 1.06, 0.16, profile.cargo * 0.82),
          trimMat
        );
        stripe.position.set(0, deckY + profile.height * 0.34, box.position.z);
        truck.add(stripe);
      }
    }

    // Wheels
    const wheels = [];
    const tyreGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.32, 20);
    const hubGeo = new THREE.CylinderGeometry(wheelR * 0.42, wheelR * 0.42, 0.34, 14);
    const axleZ = [totalLen / 2 - profile.cab * 0.72];
    if (profile.axles === 2) {
      axleZ.push(-totalLen / 2 + totalLen * 0.18);
    } else {
      axleZ.push(-totalLen / 2 + totalLen * 0.26, -totalLen / 2 + totalLen * 0.12);
    }
    axleZ.forEach((z) => {
      [-1, 1].forEach((side) => {
        const g = new THREE.Group();
        const tyre = new THREE.Mesh(tyreGeo, tyreMat);
        tyre.rotation.z = Math.PI / 2;
        tyre.castShadow = true;
        const hub = new THREE.Mesh(hubGeo, hubMat);
        hub.rotation.z = Math.PI / 2;
        g.add(tyre, hub);
        g.position.set(side * (profile.width / 2 + 0.02), wheelR, z);
        truck.add(g);
        wheels.push(g);
      });
    });

    // Headlamps
    [-1, 1].forEach((side) => {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.14, 0.06),
        new THREE.MeshStandardMaterial({
          color: 0xfff6e0, emissive: 0xfff0cc, emissiveIntensity: 1.3, roughness: 0.3
        })
      );
      lamp.position.set(side * profile.width * 0.33, deckY + 0.18, totalLen / 2 + 0.02);
      truck.add(lamp);
    });

    truck.position.y = 0;

    // ---------------------------------------------------------- camera --
    const camDist = Math.max(10, totalLen * 1.65);
    function placeCamera(t) {
      const sway = Math.sin(t * 0.00022) * 0.22;
      camera.position.set(
        Math.sin(sway + 0.62) * camDist,
        3.1 + totalLen * 0.17,
        Math.cos(sway + 0.62) * camDist
      );
      camera.lookAt(0, profile.height * 0.5 + 0.5, -0.6);
    }

    // ------------------------------------------------------- animation --
    let speed = 0;          // 0..1, scales scroll + wheel spin
    let running = true;
    let raf = null;
    let last = performance.now();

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

      const metresPerSec = 18 * speed;
      const travel = metresPerSec * dt;

      // Stream the road past the truck and recycle anything behind it.
      for (const d of dashes) {
        d.position.z += travel;
        if (d.position.z > 14) d.position.z -= SPAN + DASH_GAP;
      }
      for (const p of posts) {
        p.position.z += travel;
        if (p.position.z > 14) p.position.z -= SPAN + 14;
      }

      for (const w of wheels) w.rotation.x -= (travel / wheelR);

      // Idle shimmer so a stationary truck still feels alive.
      const bob = speed > 0.02 ? Math.sin(now * 0.012) * 0.012 : Math.sin(now * 0.002) * 0.004;
      truck.position.y = bob;
      truck.rotation.z = speed > 0.02 ? Math.sin(now * 0.008) * 0.004 : 0;

      placeCamera(now);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(frame);
    }

    resize();
    placeCamera(0);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);

    return {
      setSpeed(v) { speed = Math.max(0, Math.min(1, Number(v) || 0)); },
      setTheme(name) {
        theme = THEMES[name === 'light' ? 'light' : 'dark'];
        scene.background = new THREE.Color(theme.sky);
        scene.fog.color = new THREE.Color(theme.fog);
        groundMat.color = new THREE.Color(theme.ground);
        roadMat.color = new THREE.Color(theme.road);
        lineMat.color = new THREE.Color(theme.line);
        lineMat.emissive = new THREE.Color(theme.line);
        bodyMat.color = new THREE.Color(theme.body);
        cargoMat.color = new THREE.Color(theme.cargo);
        hemi.color = new THREE.Color(theme.hemiSky);
        hemi.groundColor = new THREE.Color(theme.hemiGround);
        hemi.intensity = theme.hemiInt;
        sun.intensity = theme.dirInt;
      },
      resize,
      dispose() {
        running = false;
        if (raf) cancelAnimationFrame(raf);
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

  global.KargadaTruck3D = { create, PROFILES };
})(window);
