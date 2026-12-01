/* ===================================================================
   KARGADA — vehicle model builder
   Constructs a low-poly truck sized from the booked fleet unit. Used by
   the 3D route engine; holds no scene of its own.
   =================================================================== */
(function (global) {
  'use strict';

  /** Body proportions per fleet glyph, in scene units (≈ metres). */
  const PROFILES = {
    sedan:     { cab: 2.6, cargo: 0,   height: 0.95, width: 1.5,  axles: 2, open: false, low: true },
    suv:       { cab: 2.8, cargo: 0,   height: 1.15, width: 1.6,  axles: 2, open: false, low: true },
    van:       { cab: 1.5, cargo: 2.6, height: 1.6,  width: 1.7,  axles: 2, open: false },
    l300:      { cab: 1.5, cargo: 2.8, height: 1.65, width: 1.7,  axles: 2, open: false },
    pickup:    { cab: 1.7, cargo: 2.0, height: 1.25, width: 1.7,  axles: 2, open: true },
    closedvan: { cab: 1.8, cargo: 4.0, height: 2.1,  width: 1.95, axles: 2, open: false },
    opentruck: { cab: 1.8, cargo: 4.2, height: 1.5,  width: 1.95, axles: 2, open: true },
    fwd:       { cab: 2.0, cargo: 5.4, height: 2.4,  width: 2.1,  axles: 3, open: false },
    wingvan:   { cab: 2.1, cargo: 7.4, height: 2.6,  width: 2.2,  axles: 3, open: false }
  };

  const profileFor = (icon) => PROFILES[icon] || PROFILES.closedvan;

  /**
   * @param {object} THREE
   * @param {string} icon  fleet glyph id
   * @param {object} c     colours: { body, cargo, accent, glass }
   * @returns {{group:object, wheels:object[], length:number, height:number, materials:object[]}}
   */
  function buildTruck(THREE, icon, c) {
    const p = profileFor(icon);
    const group = new THREE.Group();
    const materials = [];

    const mat = (m) => { materials.push(m); return m; };

    const bodyMat = mat(new THREE.MeshStandardMaterial({ color: c.body, roughness: 0.38, metalness: 0.25 }));
    const cargoMat = mat(new THREE.MeshStandardMaterial({ color: c.cargo, roughness: 0.55, metalness: 0.1 }));
    const glassMat = mat(new THREE.MeshStandardMaterial({
      color: c.glass, roughness: 0.1, metalness: 0.9,
      emissive: new THREE.Color(c.accent), emissiveIntensity: 0.12
    }));
    const trimMat = mat(new THREE.MeshStandardMaterial({
      color: c.accent, roughness: 0.3, metalness: 0.5,
      emissive: new THREE.Color(c.accent), emissiveIntensity: 0.65
    }));
    const tyreMat = mat(new THREE.MeshStandardMaterial({ color: 0x0d0d12, roughness: 0.95 }));
    const hubMat = mat(new THREE.MeshStandardMaterial({
      color: c.accent, roughness: 0.35, metalness: 0.7,
      emissive: new THREE.Color(c.accent), emissiveIntensity: 0.3
    }));
    const lampMat = mat(new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: 0xfff3d4, emissiveIntensity: 2.2, roughness: 0.25
    }));
    const tailMat = mat(new THREE.MeshStandardMaterial({
      color: 0xff4d4d, emissive: 0xff2222, emissiveIntensity: 1.6, roughness: 0.3
    }));

    const totalLen = p.cab + p.cargo;
    const wheelR = p.low ? 0.34 : 0.46;
    const deckY = wheelR + 0.22;
    const noseZ = totalLen / 2;

    // Chassis rail
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(p.width * 0.9, 0.16, totalLen), trimMat);
    chassis.position.set(0, deckY - 0.09, 0);
    chassis.castShadow = true;
    group.add(chassis);

    // Cab
    const cabH = p.low ? p.height : p.height * 0.76;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(p.width, cabH, p.cab), bodyMat);
    cab.position.set(0, deckY + cabH / 2, noseZ - p.cab / 2);
    cab.castShadow = true;
    group.add(cab);

    // Windscreen + side glass
    const glass = new THREE.Mesh(new THREE.BoxGeometry(p.width * 0.9, cabH * 0.4, 0.07), glassMat);
    glass.position.set(0, deckY + cabH * 0.7, noseZ - 0.015);
    group.add(glass);
    [-1, 1].forEach((s) => {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, cabH * 0.34, p.cab * 0.5), glassMat);
      side.position.set(s * (p.width / 2 + 0.005), deckY + cabH * 0.68, noseZ - p.cab * 0.45);
      group.add(side);
    });

    // Cargo
    if (p.cargo > 0) {
      const cargoZ = noseZ - p.cab - p.cargo / 2;
      if (p.open) {
        const deck = new THREE.Mesh(new THREE.BoxGeometry(p.width, 0.16, p.cargo), cargoMat);
        deck.position.set(0, deckY + 0.08, cargoZ);
        deck.castShadow = true;
        group.add(deck);
        const stakeGeo = new THREE.BoxGeometry(0.08, 0.6, 0.08);
        const n = Math.max(2, Math.round(p.cargo / 1.1));
        for (let i = 0; i <= n; i++) {
          const z = noseZ - p.cab - (p.cargo * i) / n;
          [-p.width / 2, p.width / 2].forEach((x) => {
            const st = new THREE.Mesh(stakeGeo, cargoMat);
            st.position.set(x, deckY + 0.44, z);
            st.castShadow = true;
            group.add(st);
          });
        }
      } else {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(p.width * 1.04, p.height, p.cargo), cargoMat
        );
        box.position.set(0, deckY + p.height / 2, cargoZ);
        box.castShadow = true;
        group.add(box);

        // Glowing flank stripe
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(p.width * 1.07, 0.14, p.cargo * 0.84), trimMat
        );
        stripe.position.set(0, deckY + p.height * 0.33, cargoZ);
        group.add(stripe);

        // Roof edge light bar
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(p.width * 0.8, 0.07, 0.22), trimMat
        );
        bar.position.set(0, deckY + p.height + 0.03, noseZ - p.cab - 0.2);
        group.add(bar);
      }
    }

    // Wheels
    const wheels = [];
    const tyreGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.3, 18);
    const hubGeo = new THREE.CylinderGeometry(wheelR * 0.4, wheelR * 0.4, 0.33, 12);
    const axleZ = [noseZ - p.cab * 0.72];
    if (p.axles === 2) axleZ.push(-totalLen / 2 + totalLen * 0.18);
    else axleZ.push(-totalLen / 2 + totalLen * 0.26, -totalLen / 2 + totalLen * 0.12);

    axleZ.forEach((z) => {
      [-1, 1].forEach((side) => {
        const g = new THREE.Group();
        const tyre = new THREE.Mesh(tyreGeo, tyreMat);
        tyre.rotation.z = Math.PI / 2;
        tyre.castShadow = true;
        const hub = new THREE.Mesh(hubGeo, hubMat);
        hub.rotation.z = Math.PI / 2;
        g.add(tyre, hub);
        g.position.set(side * (p.width / 2 + 0.02), wheelR, z);
        group.add(g);
        wheels.push(g);
      });
    });

    // Lamps
    [-1, 1].forEach((s) => {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.13, 0.06), lampMat);
      lamp.position.set(s * p.width * 0.32, deckY + 0.16, noseZ + 0.02);
      group.add(lamp);

      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.05), tailMat);
      tail.position.set(s * p.width * 0.34, deckY + 0.2, -totalLen / 2 - 0.02);
      group.add(tail);
    });

    return {
      group,
      wheels,
      wheelR,
      length: totalLen,
      height: deckY + (p.cargo > 0 && !p.open ? p.height : p.height),
      materials
    };
  }

  global.KargadaTruck3D = { buildTruck, PROFILES, profileFor };
})(window);
