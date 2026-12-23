(() => {
  'use strict';

  const canvas = document.getElementById('bouquet-canvas');

  // ---------------------------------------------------------------------------
  // Deterministic PRNG for reproducible botanical composition
  // ---------------------------------------------------------------------------
  function createRng(seed) {
    let s = seed >>> 0;
    return function rand() {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rand = createRng(20261223);

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function mixColor(c1, c2, t) {
    return [
      lerp(c1[0], c2[0], t),
      lerp(c1[1], c2[1], t),
      lerp(c1[2], c2[2], t),
    ];
  }

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  // ---------------------------------------------------------------------------
  // Baked Volumetric Lighting & Bouquet Ambient Occlusion
  // ---------------------------------------------------------------------------
  const KEY_LIGHT = new THREE.Vector3(0.46, 0.78, 0.42).normalize();
  const FILL_LIGHT = new THREE.Vector3(-0.65, 0.32, -0.55).normalize();
  const BOUQUET_CORE = new THREE.Vector3(0.0, 0.45, 0.0);

  function bakeShading(baseRgb, pos, normal, localAO, shadowTint) {
    const n = normal.clone().normalize();
    const keyDot = Math.max(0, n.dot(KEY_LIGHT));
    const fillDot = Math.max(0, n.dot(FILL_LIGHT));

    // Distance from bouquet inner core adds macro ambient occlusion
    const distCore = pos.distanceTo(BOUQUET_CORE);
    const macroAO = clamp(0.48 + distCore * 0.42, 0.45, 1.08);
    const ao = clamp(localAO * macroAO, 0.24, 1.12);

    const lightFactor = (0.44 + keyDot * 0.62 + fillDot * 0.16) * ao;
    const warmLift = keyDot * 0.045;

    const r = clamp(lerp(shadowTint[0], baseRgb[0] * lightFactor + warmLift, clamp(ao * 0.92, 0.2, 1.0)), 0, 1);
    const g = clamp(lerp(shadowTint[1], baseRgb[1] * lightFactor + warmLift * 0.7, clamp(ao * 0.92, 0.2, 1.0)), 0, 1);
    const b = clamp(lerp(shadowTint[2], baseRgb[2] * lightFactor + warmLift * 0.8, clamp(ao * 0.92, 0.2, 1.0)), 0, 1);
    return [r, g, b];
  }

  // ---------------------------------------------------------------------------
  // Point Cloud Builder
  // ---------------------------------------------------------------------------
  const MAX_POINTS = 70000;
  const positions = [];
  const startPositions = [];
  const colors = [];
  const sizes = [];
  const seeds = [];
  const hoverDirs = [];
  const hoverSpheres = [];

  const SHADOW_FLOWER = hexToRgb('#240a14');
  const SHADOW_LEAF = hexToRgb('#07120c');
  const SHADOW_WRAP = hexToRgb('#26141c');

  function quantize(val, step) {
    return Math.round(val / step) * step;
  }

  function addPoint(pos, rgb, size, hoverDir, voxelStep = 0.014) {
    if (positions.length / 3 >= MAX_POINTS) return;

    // Subtle voxel-grid snap preserves pixel-art / micro-voxel crispness
    const qx = lerp(pos.x, quantize(pos.x, voxelStep), 0.6);
    const qy = lerp(pos.y, quantize(pos.y, voxelStep), 0.6);
    const qz = lerp(pos.z, quantize(pos.z, voxelStep), 0.6);

    positions.push(qx, qy, qz);

    // Scattered starting position for intro assembly (swirling upward from below)
    const angle = rand() * Math.PI * 2;
    const spreadR = 1.6 + rand() * 3.8;
    const sx = qx * 1.45 + Math.cos(angle) * spreadR;
    const sy = qy - 2.2 - rand() * 2.8;
    const sz = qz * 1.45 + Math.sin(angle) * spreadR;
    startPositions.push(sx, sy, sz);

    colors.push(rgb[0], rgb[1], rgb[2]);
    sizes.push(size);
    seeds.push(rand());

    const hd = hoverDir.clone();
    if (hd.lengthSq() < 1e-5) hd.set(0, 1, 0);
    hd.normalize();
    hoverDirs.push(hd.x, hd.y, hd.z);
  }

  function makeBasis(dir, roll = 0) {
    const forward = dir.clone().normalize();
    const worldUp = Math.abs(forward.y) > 0.92 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(worldUp, forward).normalize();
    const up = new THREE.Vector3().crossVectors(forward, right).normalize();
    if (roll !== 0) {
      const c = Math.cos(roll);
      const s = Math.sin(roll);
      const r2 = right.clone().multiplyScalar(c).addScaledVector(up, s);
      const u2 = up.clone().multiplyScalar(c).addScaledVector(right, -s);
      return { right: r2, up: u2, forward };
    }
    return { right, up, forward };
  }

  // ---------------------------------------------------------------------------
  // 1. Pink-and-White Lily Generator (6 recurved petals, dark spots, stamens)
  // ---------------------------------------------------------------------------
  const LILY_CREAM = hexToRgb('#faf3f5');
  const LILY_PINK = hexToRgb('#e5779d');
  const LILY_DEEP_PINK = hexToRgb('#c84c78');
  const LILY_THROAT = hexToRgb('#dce5cb');
  const LILY_SPOT = hexToRgb('#4b0d23');
  const LILY_FILAMENT = hexToRgb('#e6ead8');
  const LILY_ANTHER = hexToRgb('#b84c22');
  const LILY_POLLEN = hexToRgb('#e08b38');

  function generateLily(center, dir, scale = 1.0, roll = 0) {
    const basis = makeBasis(dir, roll);
    hoverSpheres.push({ center: center.clone().addScaledVector(basis.forward, 0.25 * scale), radius: 0.72 * scale });

    const petalCount = 6;
    const petalLen = 0.88 * scale;

    for (let p = 0; p < petalCount; p++) {
      const isInner = p % 2 === 1;
      const az = p * (Math.PI / 3) + (rand() - 0.5) * 0.04;
      const radDir = basis.right.clone().multiplyScalar(Math.cos(az)).addScaledVector(basis.up, Math.sin(az));
      const latDir = basis.right.clone().multiplyScalar(-Math.sin(az)).addScaledVector(basis.up, Math.cos(az));

      const widthScale = isInner ? 0.88 : 1.02;
      const nu = 34;
      const nv = 17;

      // Pre-generate deterministic dark speckle centers for this petal
      const spots = [];
      const spotCount = 15;
      for (let s = 0; s < spotCount; s++) {
        spots.push({
          u: 0.18 + rand() * 0.38,
          v: (rand() * 2 - 1) * 0.52,
          r2: 0.00075 + rand() * 0.0011,
        });
      }

      for (let iu = 0; iu < nu; iu++) {
        const u = iu / (nu - 1);
        // Tapered pointed petal width profile
        const w =
          widthScale *
          0.31 *
          scale *
          Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.84) *
          (1.0 - 0.14 * u);

        // Funnel throat curving outward and gracefully recurving back at tip
        const radial = petalLen * (0.04 + 0.86 * Math.sin(u * Math.PI * 0.54));
        const axial =
          petalLen *
          (0.68 * Math.pow(u, 0.65) - 0.42 * Math.pow(Math.max(0, u - 0.42) / 0.58, 1.85)) +
          (isInner ? 0.035 * scale : 0.0);

        for (let iv = 0; iv < nv; iv++) {
          // Skip tightly bunched base points so throat stays clean
          if (u < 0.06 && iv % 2 === 1) continue;

          const v = (iv / (nv - 1)) * 2 - 1;
          const absV = Math.abs(v);

          // Central keel + subtle edge ruffle
          const keel = -0.055 * scale * (1.0 - v * v) * Math.sin(Math.PI * u);
          const ruffle = 0.022 * scale * v * v * Math.sin(u * 13.5 + p * 1.9);

          const pWorld = center
            .clone()
            .addScaledVector(basis.forward, axial + keel + ruffle)
            .addScaledVector(radDir, radial)
            .addScaledVector(latDir, v * w);

          // Approximate outward surface normal for baked lighting
          const normal = basis.forward
            .clone()
            .multiplyScalar(1.0 - u * 0.85)
            .addScaledVector(radDir, 0.35 + u * 0.75)
            .addScaledVector(latDir, v * 0.32)
            .normalize();

          // Lily petal coloration: cream throat -> pink midblade -> white midrib & outer margin
          let baseCol = mixColor(LILY_DEEP_PINK, LILY_PINK, clamp((u - 0.15) / 0.55, 0, 1));
          const edgeWhite = clamp((absV - 0.62) / 0.32, 0, 1);
          const midribWhite = clamp(1.0 - absV / 0.22, 0, 1) * clamp(1.0 - Math.abs(u - 0.52) * 1.1, 0, 1);
          const tipWhite = clamp((u - 0.78) / 0.22, 0, 1);
          const whiteBlend = clamp(edgeWhite * 0.92 + midribWhite * 0.62 + tipWhite * 0.88, 0, 1);
          baseCol = mixColor(baseCol, LILY_CREAM, whiteBlend);

          if (u < 0.18) {
            baseCol = mixColor(LILY_THROAT, baseCol, clamp((u - 0.04) / 0.14, 0, 1));
          }

          // Dark burgundy speckles ("крап")
          let isSpot = false;
          if (u > 0.14 && u < 0.64 && absV < 0.64) {
            for (let s = 0; s < spots.length; s++) {
              const sp = spots[s];
              const du = u - sp.u;
              const dv = (v - sp.v) * 0.62;
              if (du * du + dv * dv < sp.r2) {
                isSpot = true;
                break;
              }
            }
          }
          if (isSpot) {
            baseCol = LILY_SPOT;
          }

          const localAO = clamp(0.46 + u * 0.58 + absV * 0.1, 0.35, 1.08);
          const baked = bakeShading(baseCol, pWorld, normal, localAO, SHADOW_FLOWER);
          const hDir = radDir.clone().multiplyScalar(0.75).addScaledVector(basis.forward, 0.55);
          const ptSize = isSpot ? 1.08 : 1.0 + rand() * 0.2;
          addPoint(pWorld, baked, ptSize, hDir, 0.013);
        }
      }

      // Add extra crisp raised speckles for unmistakable lily markings
      for (let s = 0; s < 10; s++) {
        const sp = spots[s];
        const u = sp.u;
        const v = sp.v;
        const w =
          widthScale *
          0.31 *
          scale *
          Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.84) *
          (1.0 - 0.14 * u);
        const radial = petalLen * (0.04 + 0.86 * Math.sin(u * Math.PI * 0.54));
        const axial =
          petalLen *
          (0.68 * Math.pow(u, 0.65) - 0.42 * Math.pow(Math.max(0, u - 0.42) / 0.58, 1.85)) +
          (isInner ? 0.035 * scale : 0.0);
        const keel = -0.055 * scale * (1.0 - v * v) * Math.sin(Math.PI * u);
        const pSpot = center
          .clone()
          .addScaledVector(basis.forward, axial + keel + 0.012 * scale)
          .addScaledVector(radDir, radial)
          .addScaledVector(latDir, v * w);
        const bakedSpot = bakeShading(LILY_SPOT, pSpot, basis.forward, 0.9, SHADOW_FLOWER);
        addPoint(pSpot, bakedSpot, 0.95, basis.forward, 0.011);
      }
    }

    // 6 Stamens + Anthers
    for (let st = 0; st < 6; st++) {
      const az = st * (Math.PI / 3) + Math.PI / 6;
      const radDir = basis.right.clone().multiplyScalar(Math.cos(az)).addScaledVector(basis.up, Math.sin(az));
      const filLen = 0.56 * scale;
      const nFil = 26;
      let tipPos = center.clone();

      for (let i = 0; i < nFil; i++) {
        const t = i / (nFil - 1);
        const ax = filLen * (t + 0.08 * Math.sin(t * Math.PI));
        const rd = 0.18 * scale * Math.pow(t, 1.35);
        const pFil = center.clone().addScaledVector(basis.forward, ax).addScaledVector(radDir, rd);
        tipPos = pFil;
        const col = mixColor(LILY_THROAT, LILY_FILAMENT, t);
        const baked = bakeShading(col, pFil, basis.forward, 0.72 + t * 0.35, SHADOW_FLOWER);
        addPoint(pFil, baked, 0.8, basis.forward, 0.01);
      }

      // Elongated pollen-dusted anther capsule at stamen tip
      const antherTangent = basis.forward
        .clone()
        .multiplyScalar(0.35)
        .addScaledVector(radDir, 0.92)
        .normalize();
      const antherOrtho = new THREE.Vector3().crossVectors(antherTangent, basis.up).normalize();
      for (let a = 0; a < 28; a++) {
        const u = (a / 27) * 2 - 1;
        const thick = 0.022 * scale * Math.sqrt(Math.max(0.05, 1 - u * u));
        const angle = (a * 2.4) % (Math.PI * 2);
        const pAnth = tipPos
          .clone()
          .addScaledVector(antherTangent, u * 0.075 * scale)
          .addScaledVector(antherOrtho, Math.cos(angle) * thick)
          .addScaledVector(basis.forward, Math.sin(angle) * thick);
        const col = mixColor(LILY_ANTHER, LILY_POLLEN, 0.35 + 0.65 * Math.abs(Math.sin(angle)));
        const baked = bakeShading(col, pAnth, basis.forward, 1.02, SHADOW_FLOWER);
        addPoint(pAnth, baked, 0.9, basis.forward, 0.009);
      }
    }

    // Central Pistil & Stigma
    const nPistil = 32;
    let stigmaPos = center.clone();
    for (let i = 0; i < nPistil; i++) {
      const t = i / (nPistil - 1);
      stigmaPos = center.clone().addScaledVector(basis.forward, 0.62 * scale * t);
      const baked = bakeShading(LILY_THROAT, stigmaPos, basis.forward, 0.78 + t * 0.3, SHADOW_FLOWER);
      addPoint(stigmaPos, baked, 0.85, basis.forward, 0.01);
    }
    for (let l = 0; l < 18; l++) {
      const a = (l / 18) * Math.PI * 2;
      const pSig = stigmaPos
        .clone()
        .addScaledVector(basis.right, Math.cos(a) * 0.026 * scale)
        .addScaledVector(basis.up, Math.sin(a) * 0.026 * scale);
      const baked = bakeShading(LILY_CREAM, pSig, basis.forward, 1.04, SHADOW_FLOWER);
      addPoint(pSig, baked, 0.9, basis.forward, 0.01);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Lush Rose Generator (Phyllotaxis spiral petals, pink or peach)
  // ---------------------------------------------------------------------------
  const ROSE_PALETTES = {
    pink: {
      deep: hexToRgb('#ab345b'),
      mid: hexToRgb('#ef83a6'),
      outer: hexToRgb('#f9c7d6'),
      rim: hexToRgb('#fdecf1'),
    },
    peach: {
      deep: hexToRgb('#cc5b44'),
      mid: hexToRgb('#f49a79'),
      outer: hexToRgb('#fbd4be'),
      rim: hexToRgb('#feede2'),
    },
  };

  function generateRose(center, dir, scale = 1.0, paletteName = 'pink') {
    const pal = ROSE_PALETTES[paletteName];
    const basis = makeBasis(dir, rand() * Math.PI * 2);
    hoverSpheres.push({ center: center.clone().addScaledVector(basis.forward, 0.14 * scale), radius: 0.48 * scale });

    const petalCount = 31;
    const goldenAngle = 2.39996323;

    for (let i = 0; i < petalCount; i++) {
      const t = i / (petalCount - 1);
      const az = i * goldenAngle + (rand() - 0.5) * 0.08;
      const radDir = basis.right.clone().multiplyScalar(Math.cos(az)).addScaledVector(basis.up, Math.sin(az));
      const latDir = basis.right.clone().multiplyScalar(-Math.sin(az)).addScaledVector(basis.up, Math.cos(az));

      const baseR = (0.024 + 0.23 * Math.pow(t, 0.85)) * scale;
      const tilt = 0.12 + 1.12 * Math.pow(t, 0.9);
      const arcHalf = (0.65 + 0.42 * t) * 0.82;
      const petalH = (0.21 + 0.21 * Math.sin(Math.PI * (0.18 + 0.72 * t))) * scale;

      const nu = t < 0.25 ? 8 : 10;
      const nv = t < 0.25 ? 7 : 9;

      for (let iu = 0; iu < nu; iu++) {
        const u = iu / (nu - 1);
        // Gentle outward reflex curl on upper third of outer petals
        const curlOut = u > 0.65 ? Math.pow((u - 0.65) / 0.35, 1.6) * (0.025 + 0.065 * t) * scale : 0;

        for (let iv = 0; iv < nv; iv++) {
          const v = (iv / (nv - 1)) * 2 - 1;
          // Slightly rounded upper petal profile
          const archDrop = -0.025 * scale * v * v * u;
          const phi = v * arcHalf * (0.55 + 0.45 * Math.sin(u * Math.PI * 0.65));

          const rLocal = baseR + u * petalH * Math.sin(tilt) + curlOut;
          const hLocal = u * petalH * Math.cos(tilt) + archDrop;

          // Cup petal curvature around its local radial vector
          const localRad = radDir.clone().multiplyScalar(Math.cos(phi)).addScaledVector(latDir, Math.sin(phi));

          const pWorld = center
            .clone()
            .addScaledVector(basis.forward, hLocal)
            .addScaledVector(localRad, rLocal);

          const normal = basis.forward
            .clone()
            .multiplyScalar(0.6 + 0.4 * u)
            .addScaledVector(localRad, 0.45 + 0.45 * t)
            .normalize();

          // Color transitions from saturated inner bud to soft luminous outer rim
          let baseCol = mixColor(pal.deep, pal.mid, clamp(t * 1.35, 0, 1));
          baseCol = mixColor(baseCol, pal.outer, clamp((t - 0.38) / 0.62, 0, 1));
          if (u > 0.68) {
            baseCol = mixColor(baseCol, pal.rim, ((u - 0.68) / 0.32) * (0.45 + 0.45 * t));
          }

          const localAO = clamp(0.36 + t * 0.42 + u * 0.36, 0.3, 1.1);
          const baked = bakeShading(baseCol, pWorld, normal, localAO, SHADOW_FLOWER);
          const hDir = localRad.clone().multiplyScalar(0.68).addScaledVector(basis.forward, 0.65);
          addPoint(pWorld, baked, 1.04 + rand() * 0.18, hDir, 0.013);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Dark Green Leaves & Stems
  // ---------------------------------------------------------------------------
  const LEAF_DARK = hexToRgb('#102618');
  const LEAF_MID = hexToRgb('#1d422a');
  const LEAF_VEIN = hexToRgb('#356141');
  const LEAF_TIP = hexToRgb('#47744f');

  function generateLeaf(basePos, dir, upHint, length, width, type = 'lily') {
    const forward = dir.clone().normalize();
    const right = new THREE.Vector3().crossVectors(upHint, forward).normalize();
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    const up = new THREE.Vector3().crossVectors(forward, right).normalize();

    hoverSpheres.push({ center: basePos.clone().addScaledVector(forward, length * 0.5), radius: length * 0.55 });

    const nu = type === 'lily' ? 24 : 17;
    const nv = 11;

    for (let iu = 0; iu < nu; iu++) {
      const u = iu / (nu - 1);
      const wProfile =
        type === 'lily'
          ? Math.sin(Math.PI * Math.pow(u, 0.62)) * (1 - 0.14 * u)
          : Math.sin(Math.PI * Math.pow(u, 0.52)) * (0.95 + 0.24 * Math.sin(u * Math.PI * 2));
      const w = width * 0.56 * wProfile;

      // Graceful arch
      const arch = -length * 0.26 * Math.pow(u, 1.7);
      const ext = length * u;
      const stagger = (iu % 2) * (0.5 / (nv - 1));

      for (let iv = 0; iv < nv; iv++) {
        const vNorm = clamp(iv / (nv - 1) + (iv < nv - 1 ? stagger : 0), 0, 1);
        const v = vNorm * 2 - 1;
        const absV = Math.abs(v);
        const fold = 0.045 * length * absV; // subtle V-fold along midrib

        const pWorld = basePos
          .clone()
          .addScaledVector(forward, ext)
          .addScaledVector(up, arch + fold)
          .addScaledVector(right, v * w);

        const normal = up.clone().addScaledVector(right, v * 0.35).normalize();

        let col = mixColor(LEAF_DARK, LEAF_MID, clamp(u * 0.9 + 0.15, 0, 1));
        if (absV < 0.24) {
          col = mixColor(col, LEAF_VEIN, (1 - absV / 0.24) * 0.78);
        }
        if (u > 0.72) {
          col = mixColor(col, LEAF_TIP, ((u - 0.72) / 0.28) * 0.6);
        }

        const localAO = clamp(0.5 + u * 0.62, 0.42, 1.08);
        const baked = bakeShading(col, pWorld, normal, localAO, SHADOW_LEAF);
        addPoint(pWorld, baked, 1.18 + rand() * 0.16, forward.clone().addScaledVector(up, 0.4), 0.015);
      }
    }
  }

  function generateStems() {
    // Subtle dark stems bundled inside the upper throat of the wrapping paper
    for (let s = 0; s < 14; s++) {
      const ang = (s / 14) * Math.PI * 2 + rand() * 0.3;
      const rTop = 0.12 + rand() * 0.32;
      const rBot = 0.04 + rand() * 0.11;
      for (let i = 0; i < 42; i++) {
        const t = i / 41;
        const y = lerp(-1.55, 0.15, t);
        const r = lerp(rBot, rTop, t);
        const p = new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r);
        const baked = bakeShading(LEAF_DARK, p, new THREE.Vector3(Math.cos(ang), 0.2, Math.sin(ang)), 0.38 + t * 0.3, SHADOW_LEAF);
        addPoint(p, baked, 1.0, new THREE.Vector3(0, 1, 0), 0.016);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Multi-Layered Dusty-Pink / Mauve Wrapping Paper & Ribbon
  // ---------------------------------------------------------------------------
  const WRAP_BACK = hexToRgb('#946477');
  const WRAP_MID = hexToRgb('#b17c90');
  const WRAP_FRONT = hexToRgb('#c28fa1');
  const WRAP_HIGHLIGHT = hexToRgb('#d8b1bf');
  const RIBBON_COL = hexToRgb('#7d495d');
  const RIBBON_HIGH = hexToRgb('#a66c82');

  function wrapRadiusAndPleat(y, theta, layerOffset, radialBias) {
    const yWaist = -1.62;
    let baseR;
    let hNorm;
    if (y >= yWaist) {
      hNorm = clamp((y - yWaist) / (0.76 - yWaist), 0, 1);
      baseR = 0.23 + 1.12 * Math.pow(hNorm, 0.72);
    } else {
      const dNorm = clamp((yWaist - y) / (yWaist - (-2.74)), 0, 1);
      hNorm = dNorm * 0.45;
      baseR = 0.23 + 0.34 * Math.pow(dNorm, 0.88);
    }

    const pleatWave = Math.sin(theta * 7.0 + layerOffset) * (0.032 + 0.055 * hNorm);
    const fineCrease = Math.cos(theta * 14.0 + layerOffset * 1.7 - y * 1.2) * (0.016 + 0.024 * hNorm);
    const r = baseR + radialBias + pleatWave + fineCrease;
    return { r, pleatSlope: Math.sin(theta * 7.0 + layerOffset), hNorm };
  }

  function generateWrapLayer(thetaStart, thetaEnd, yTopFn, radialBias, layerOffset, baseColor, nY, nT) {
    for (let iy = 0; iy < nY; iy++) {
      const tyBase = iy / (nY - 1);
      const rowStagger = (iy % 2) * (0.5 / (nT - 1));
      for (let it = 0; it < nT; it++) {
        const tt = clamp(it / (nT - 1) + (it < nT - 1 ? rowStagger : 0) + (rand() - 0.5) * 0.004, 0, 1);
        const theta = lerp(thetaStart, thetaEnd, tt);
        const yMax = yTopFn(theta);
        const yMin = -2.74 + 0.14 * Math.abs(Math.sin(theta * 2.5 + layerOffset));
        const ty = clamp(tyBase + (rand() - 0.5) * 0.005, 0, 1);
        const y = lerp(yMin, yMax, ty);

        const { r, pleatSlope, hNorm } = wrapRadiusAndPleat(y, theta, layerOffset, radialBias);
        // Slight spiral overlap toward edges of the sheet
        const edgeFlare = Math.pow(Math.abs(tt * 2 - 1), 3.0) * 0.06 * hNorm;
        const rr = r + edgeFlare;

        const x = Math.sin(theta) * rr;
        const z = Math.cos(theta) * rr;
        const p = new THREE.Vector3(x, y, z);

        const normal = new THREE.Vector3(Math.sin(theta), 0.28, Math.cos(theta)).normalize();
        const isEdge = ty > 0.96 || tt < 0.025 || tt > 0.975;
        let col = pleatSlope > 0.2 ? mixColor(baseColor, WRAP_HIGHLIGHT, (pleatSlope - 0.2) * 0.65) : baseColor;
        if (isEdge) col = mixColor(col, WRAP_HIGHLIGHT, 0.52);

        // Deep shadows inside pleat troughs & near pinched waist
        const waistShadow = Math.abs(y - (-1.62)) < 0.25 ? 0.72 : 1.0;
        const foldAO = clamp((0.68 + pleatSlope * 0.34) * waistShadow, 0.34, 1.08);
        const baked = bakeShading(col, p, normal, foldAO, SHADOW_WRAP);

        const hDir = new THREE.Vector3(Math.sin(theta) * 0.7, 0.35, Math.cos(theta) * 0.7);
        addPoint(p, baked, 1.34 + rand() * 0.2, hDir, 0.015);
      }
    }
  }

  function generateWrappingPaper() {
    // Hover spheres along the conical wrap body
    hoverSpheres.push({ center: new THREE.Vector3(0, -0.55, 0), radius: 1.02 });
    hoverSpheres.push({ center: new THREE.Vector3(0, -1.5, 0), radius: 0.62 });
    hoverSpheres.push({ center: new THREE.Vector3(0, -2.25, 0), radius: 0.54 });

    // Layer 1: Tall asymmetric back frame sheet (theta = PI is directly behind)
    generateWrapLayer(
      Math.PI * 0.22,
      Math.PI * 1.78,
      (th) => 0.74 - 1.12 * ((1 + Math.cos(th)) * 0.5),
      0.01,
      0.4,
      WRAP_BACK,
      74,
      88
    );

    // Layer 2: Left diagonal overlapping front sheet (dips in front to reveal roses)
    generateWrapLayer(
      -Math.PI * 0.32,
      Math.PI * 0.85,
      (th) => {
        const frontDip = Math.cos(th + 0.32);
        return 0.22 - 0.78 * Math.max(0, frontDip);
      },
      0.052,
      1.85,
      WRAP_MID,
      62,
      66
    );

    // Layer 3: Right diagonal overlapping front sheet (crosses over Layer 2 in front)
    generateWrapLayer(
      -Math.PI * 0.88,
      Math.PI * 0.34,
      (th) => {
        const frontDip = Math.cos(th - 0.35);
        return 0.26 - 0.78 * Math.max(0, frontDip);
      },
      0.088,
      3.1,
      WRAP_FRONT,
      62,
      66
    );

    // Inner deep collar lining behind flowers for rich depth
    generateWrapLayer(
      0,
      Math.PI * 2,
      (th) => 0.26 - 0.62 * ((1 + Math.cos(th)) * 0.5),
      -0.06,
      0.0,
      WRAP_BACK,
      22,
      54
    );

    // Pinch-waist dusty-mauve ribbon band & trailing ribbon tails
    const yWaist = -1.62;
    for (let ir = 0; ir < 7; ir++) {
      const y = yWaist - 0.045 + (ir / 6) * 0.09;
      for (let it = 0; it < 64; it++) {
        const th = (it / 63) * Math.PI * 2;
        const { r } = wrapRadiusAndPleat(y, th, 2.0, 0.115);
        const p = new THREE.Vector3(Math.sin(th) * r, y, Math.cos(th) * r);
        const n = new THREE.Vector3(Math.sin(th), 0.15, Math.cos(th));
        const col = ir === 3 ? RIBBON_HIGH : RIBBON_COL;
        const baked = bakeShading(col, p, n, 0.92, SHADOW_WRAP);
        addPoint(p, baked, 1.05, n, 0.014);
      }
    }

    // Two gentle ribbon tails draping downward in front
    for (let side of [-1, 1]) {
      for (let i = 0; i < 36; i++) {
        const t = i / 35;
        const y = lerp(yWaist - 0.02, -2.38, t);
        const x = side * (0.06 + 0.24 * Math.sin(t * 1.4));
        const z = 0.34 + 0.14 * Math.sin(t * 2.2) + t * 0.14;
        for (let w = -2; w <= 2; w++) {
          const p = new THREE.Vector3(x + w * 0.014, y, z);
          const col = Math.abs(w) < 2 ? RIBBON_COL : RIBBON_HIGH;
          const baked = bakeShading(col, p, new THREE.Vector3(0, 0.2, 1), 0.94, SHADOW_WRAP);
          addPoint(p, baked, 0.96, new THREE.Vector3(0, 0, 1), 0.012);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Assemble Complete Bouquet Composition
  // ---------------------------------------------------------------------------
  function buildBouquet() {
    // 4 Hero Lilies (front-left, front-right, upper-back-right, mid-back-left)
    generateLily(new THREE.Vector3(-0.38, 1.15, 0.34), new THREE.Vector3(-0.34, 0.72, 0.62), 1.05, 0.3);
    generateLily(new THREE.Vector3(0.58, 0.84, 0.46), new THREE.Vector3(0.54, 0.48, 0.68), 0.98, -0.4);
    generateLily(new THREE.Vector3(0.28, 1.22, -0.46), new THREE.Vector3(0.32, 0.78, -0.54), 0.94, 0.8);
    generateLily(new THREE.Vector3(-0.68, 0.72, -0.34), new THREE.Vector3(-0.68, 0.46, -0.42), 0.92, -0.9);

    // 10 Lush Pink & Peach Roses nested all around 360° visibly above the wrap neckline
    const roseSpecs = [
      { pos: [0.02, 0.42, 0.74], dir: [0.04, 0.38, 0.92], scale: 1.08, pal: 'pink' },
      { pos: [-0.66, 0.44, 0.46], dir: [-0.66, 0.36, 0.66], scale: 1.02, pal: 'peach' },
      { pos: [0.72, 0.34, 0.08], dir: [0.84, 0.36, 0.16], scale: 1.0, pal: 'pink' },
      { pos: [0.18, 1.04, 0.08], dir: [0.16, 0.94, 0.28], scale: 1.02, pal: 'peach' },
      { pos: [0.46, 0.14, 0.68], dir: [0.48, 0.22, 0.85], scale: 0.96, pal: 'peach' },
      { pos: [-0.36, 0.12, 0.72], dir: [-0.38, 0.2, 0.9], scale: 0.94, pal: 'pink' },
      { pos: [-0.16, 0.82, -0.58], dir: [-0.22, 0.62, -0.75], scale: 0.98, pal: 'pink' },
      { pos: [0.48, 0.54, -0.64], dir: [0.48, 0.38, -0.78], scale: 0.96, pal: 'peach' },
      { pos: [-0.38, 0.28, -0.68], dir: [-0.42, 0.28, -0.86], scale: 0.94, pal: 'peach' },
      { pos: [-0.78, 0.92, 0.04], dir: [-0.82, 0.56, 0.08], scale: 0.92, pal: 'pink' },
    ];

    for (const r of roseSpecs) {
      generateRose(
        new THREE.Vector3(r.pos[0], r.pos[1], r.pos[2]),
        new THREE.Vector3(r.dir[0], r.dir[1], r.dir[2]),
        r.scale,
        r.pal
      );
    }

    // Elongated Lily Leaves arching out gracefully
    const lilyLeaves = 18;
    for (let i = 0; i < lilyLeaves; i++) {
      const a = (i / lilyLeaves) * Math.PI * 2 + rand() * 0.22;
      const tier = i % 2;
      const baseR = tier === 0 ? 0.45 : 0.68;
      const baseY = tier === 0 ? 0.42 + rand() * 0.35 : 0.08 + rand() * 0.28;
      const base = new THREE.Vector3(Math.cos(a) * baseR, baseY, Math.sin(a) * baseR);
      const outDir = new THREE.Vector3(Math.cos(a) * 0.82, 0.48 + tier * 0.18, Math.sin(a) * 0.82);
      generateLeaf(base, outDir, new THREE.Vector3(0, 1, 0), 0.74 + rand() * 0.26, 0.22 + rand() * 0.05, 'lily');
    }

    // Ovate Rose Leaves framing the bouquet collar & between blooms
    const roseLeaves = 22;
    for (let i = 0; i < roseLeaves; i++) {
      const a = (i / roseLeaves) * Math.PI * 2 + 0.14 + rand() * 0.2;
      const baseR = 0.62 + rand() * 0.24;
      const baseY = -0.05 + rand() * 0.6;
      const base = new THREE.Vector3(Math.cos(a) * baseR, baseY, Math.sin(a) * baseR);
      const outDir = new THREE.Vector3(Math.cos(a) * 0.9, 0.18 + rand() * 0.42, Math.sin(a) * 0.9);
      generateLeaf(base, outDir, new THREE.Vector3(0, 1, 0), 0.46 + rand() * 0.16, 0.28 + rand() * 0.06, 'rose');
    }

    generateStems();
    generateWrappingPaper();
  }

  buildBouquet();

  // ---------------------------------------------------------------------------
  // 5. Pixel-Art Blue Butterfly Generator
  // ---------------------------------------------------------------------------
  function buildButterfly() {
    // Half-wing 18x15 pixel art bitmap (mirrored for left & right wings)
    // Legend: '.' = empty, 'B' = dark navy border/vein, 'D' = deep blue,
    //         'M' = cerulean blue, 'L' = sky highlight, 'W' = white border dot
    const halfWing = [
      '....BBBBBBB.......',
      '..BBMMMMMMMBB.....',
      '.BMMLLLLLMMMMB....',
      'BMMLLMMLLLLMMWB...',
      'BMLMMMMMMBMMMB....',
      'BMMMMDDDDMBMMB....',
      '.BMMDDDDDMBMMWB...',
      '..BBDDDDMBMMB.....',
      '...BMMDDDDMB......',
      '..BMMLLDDDMB......',
      '.BMLLLDDDDMBB.....',
      '.BMLLDDDDMMMWB....',
      '..BMMDDDDMMMB.....',
      '...BBDDDMMBB......',
      '.....BBBB.........',
    ];

    const pal = {
      B: hexToRgb('#10192b'),
      D: hexToRgb('#1f57b8'),
      M: hexToRgb('#3f8ef2'),
      L: hexToRgb('#7fc6ff'),
      W: hexToRgb('#dceeff'),
    };

    const bPos = [];
    const bCol = [];
    const bSide = []; // -1 left wing, +1 right wing, 0 body
    const bSize = [];

    const pxStep = 0.0155;
    const rows = halfWing.length;
    const cols = halfWing[0].length;

    for (let r = 0; r < rows; r++) {
      const z = (r - rows * 0.42) * pxStep; // forewing forward (-z), hindwing back (+z)
      for (let c = 0; c < cols; c++) {
        const ch = halfWing[r][c];
        if (ch === '.') continue;
        const col = pal[ch];
        const xDist = (c + 1.1) * pxStep;

        // Right wing (+X)
        bPos.push(xDist, 0, z);
        bCol.push(col[0], col[1], col[2]);
        bSide.push(1.0);
        bSize.push(ch === 'W' ? 0.9 : 1.05);

        // Left wing (-X)
        bPos.push(-xDist, 0, z);
        bCol.push(col[0], col[1], col[2]);
        bSide.push(-1.0);
        bSize.push(ch === 'W' ? 0.9 : 1.05);
      }
    }

    // Slender dark body + antennae
    for (let i = -7; i <= 7; i++) {
      bPos.push(0, 0, i * pxStep * 0.85);
      bCol.push(pal.B[0], pal.B[1], pal.B[2]);
      bSide.push(0.0);
      bSize.push(1.1);
    }
    for (let side of [-1, 1]) {
      for (let a = 1; a <= 5; a++) {
        bPos.push(side * a * 0.0085, a * 0.007, -0.11 - a * 0.014);
        bCol.push(pal.B[0], pal.B[1], pal.B[2]);
        bSide.push(0.0);
        bSize.push(0.75);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(bCol, 3));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(bSide, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(bSize, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAssemble: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uPointScale: { value: 30.0 },
        uFlapAngle: { value: 0 },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSide;
        attribute float aSize;

        uniform float uTime;
        uniform float uAssemble;
        uniform float uPixelRatio;
        uniform float uPointScale;
        uniform float uFlapAngle;

        varying vec3 vColor;

        void main() {
          vColor = aColor;
          vec3 p = position;

          // Flap wings around central thorax spine
          if (abs(aSide) > 0.5) {
            float wingDist = abs(p.x);
            float angle = uFlapAngle * aSide * (0.85 + wingDist * 1.4);
            float ca = cos(angle);
            float sa = sin(angle);
            float nx = p.x * ca - p.y * sa;
            float ny = p.x * sa + p.y * ca;
            p.x = nx;
            p.y = ny;
          }

          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float fadeScale = smoothstep(0.55, 0.95, uAssemble);
          gl_PointSize = clamp(aSize * fadeScale * uPixelRatio * uPointScale / max(1.0, -mvPosition.z), 0.0, 14.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        void main() {
          // Sharp square pixel-art point without blur
          gl_FragColor = vec4(vColor, 1.0);
        }
      `,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    return { points: new THREE.Points(geo, mat), material: mat };
  }

  // ---------------------------------------------------------------------------
  // 6. Hidden HTML5 Canvas -> Volumetric 3D Pixel Coordinates for «Аружан»
  // ---------------------------------------------------------------------------
  const NAME_CREAM = hexToRgb('#f9eef2');
  const NAME_BLUSH = hexToRgb('#f4bacb');
  const NAME_ROSE = hexToRgb('#e586a5');
  const NAME_PEACH = hexToRgb('#f5c9b6');
  const NAME_MAUVE = hexToRgb('#ba738b');

  const totalPoints = positions.length / 3;
  const morphPosArr = new Float32Array(totalPoints * 3);
  const morphColArr = new Float32Array(totalPoints * 3);
  const morphRoleArr = new Float32Array(totalPoints);
  const morphSeedArr = new Float32Array(totalPoints);

  // Build deterministic shuffled index lists prioritizing floral & wrap particles for text
  const morphRng = createRng(98765431);
  const floralIndices = [];
  const otherIndices = [];
  for (let i = 0; i < totalPoints; i++) {
    morphSeedArr[i] = morphRng();
    const r = colors[i * 3];
    const g = colors[i * 3 + 1];
    // Leaves are green-dominant (g > r); flowers & wrap are pink/peach/cream/mauve (r >= g)
    if (r >= g * 0.96) {
      floralIndices.push(i);
    } else {
      otherIndices.push(i);
    }
  }

  function shuffleArray(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }
  shuffleArray(floralIndices, morphRng);
  shuffleArray(otherIndices, morphRng);
  const orderedIndices = floralIndices.concat(otherIndices);

  function populateNameMorphTargets() {
    const offCanvas = document.createElement('canvas');
    offCanvas.width = 1800;
    offCanvas.height = 380;
    const ctx = offCanvas.getContext('2d');

    ctx.clearRect(0, 0, offCanvas.width, offCanvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const line1 = 'Аружан, сегодня правда красивая луна,';
    const line2 = 'не правда ли? ))';

    let fontSize = 78;
    const fontFamily = '"Cormorant Garamond", Georgia, "Times New Roman", serif';
    ctx.font = `500 ${fontSize}px ${fontFamily}`;

    const maxLineW = offCanvas.width - 140;
    const measuredW = ctx.measureText(line1).width;
    if (measuredW > maxLineW) {
      fontSize = Math.floor(fontSize * (maxLineW / measuredW));
      ctx.font = `500 ${fontSize}px ${fontFamily}`;
    }

    const centerX = offCanvas.width * 0.5;
    const centerY = offCanvas.height * 0.5;
    const lineSpacing = Math.round(fontSize * 1.62);

    ctx.fillText(line1, centerX, centerY - lineSpacing * 0.5);
    ctx.fillText(line2, centerX, centerY + lineSpacing * 0.5);

    const img = ctx.getImageData(0, 0, offCanvas.width, offCanvas.height);
    const data = img.data;
    const w = offCanvas.width;
    const h = offCanvas.height;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    const rawPixels = [];

    for (let py = 1; py < h - 1; py++) {
      for (let px = 1; px < w - 1; px++) {
        const idx = (py * w + px) * 4;
        const alpha = data[idx + 3];
        if (alpha > 82) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;

          const aL = data[(py * w + (px - 1)) * 4 + 3];
          const aR = data[(py * w + (px + 1)) * 4 + 3];
          const aU = data[((py - 1) * w + px) * 4 + 3];
          const aD = data[((py + 1) * w + px) * 4 + 3];
          const isRim = aL < 72 || aR < 72 || aU < 72 || aD < 72;
          rawPixels.push({ px, py, isRim, alpha: alpha / 255 });
        }
      }
    }

    const textW = Math.max(1, maxX - minX);
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const worldWidth = 3.92;
    const scaleFactor = worldWidth / textW;

    // Build ~34,000 crisp volumetric 3D pixel points across 2 thin depth layers (front & back)
    const targetTextPts = [];
    const desiredTextCount = Math.min(34000, Math.floor(totalPoints * 0.56));
    const layersPerSample = 2;
    const desiredSamples = Math.floor(desiredTextCount / layersPerSample);
    const step = Math.max(1, rawPixels.length / Math.max(1, desiredSamples));

    const texRng = createRng(13579246);
    for (let f = 0; f < rawPixels.length && targetTextPts.length < desiredTextCount; f += step) {
      const sample = rawPixels[Math.floor(f)];
      const wx = (sample.px - cx) * scaleFactor;
      const wy = -(sample.py - cy) * scaleFactor + 0.22;

      for (let layer = 0; layer < layersPerSample && targetTextPts.length < desiredTextCount; layer++) {
        const zDepth = layer === 0 ? 0.044 : -0.044;
        const qx = quantize(wx + (texRng() - 0.5) * 0.002, 0.006);
        const qy = quantize(wy + (texRng() - 0.5) * 0.002, 0.006);
        const qz = zDepth + (texRng() - 0.5) * 0.008;

        // Gentle botanical gradient: milky-cream highlights + blush/rose/peach + mauve shadow back
        const wave = 0.5 + 0.5 * Math.sin(qx * 1.8 + qy * 3.4);
        const peachWave = 0.5 + 0.5 * Math.cos(qx * 1.2 - qy * 2.2);
        let col = mixColor(NAME_ROSE, NAME_BLUSH, wave);
        col = mixColor(col, NAME_PEACH, peachWave * 0.26);

        if (sample.isRim || layer === 0) {
          const rimLift = sample.isRim ? 0.54 : 0.36;
          col = mixColor(col, NAME_CREAM, rimLift * (0.68 + 0.32 * texRng()));
        }
        if (layer === 1) {
          col = mixColor(col, NAME_MAUVE, 0.45);
        }

        targetTextPts.push({ x: qx, y: qy, z: qz, col });
      }
    }

    shuffleArray(targetTextPts, createRng(24681357));

    // Assign particles: [0..textCount) -> text, next ~1,800 -> floating dust motes, rest -> dissolve
    const dustCount = 1800;
    const dustRng = createRng(77553311);
    const dustPalette = [NAME_CREAM, NAME_BLUSH, NAME_PEACH, NAME_ROSE, NAME_MAUVE];

    for (let k = 0; k < totalPoints; k++) {
      const idx = orderedIndices[k];
      const i3 = idx * 3;

      if (k < targetTextPts.length) {
        const tp = targetTextPts[k];
        // Subtle 14% tint memory from original bouquet petal if floral
        const origR = colors[i3];
        const origG = colors[i3 + 1];
        const origB = colors[i3 + 2];
        const isWarmFloral = origR >= origG * 0.96;
        const blended = isWarmFloral
          ? [
              lerp(tp.col[0], clamp(origR * 1.12, 0.45, 1), 0.14),
              lerp(tp.col[1], clamp(origG * 1.08, 0.3, 0.95), 0.14),
              lerp(tp.col[2], clamp(origB * 1.08, 0.35, 0.96), 0.14),
            ]
          : tp.col;

        morphPosArr[i3] = tp.x;
        morphPosArr[i3 + 1] = tp.y;
        morphPosArr[i3 + 2] = tp.z;
        morphColArr[i3] = blended[0];
        morphColArr[i3 + 1] = blended[1];
        morphColArr[i3 + 2] = blended[2];
        morphRoleArr[idx] = 1.0;
      } else if (k < targetTextPts.length + dustCount) {
        // Rare twinkling dust motes & floating petal flecks framing the two-line phrase
        const ang = dustRng() * Math.PI * 2;
        const radX = 1.45 + dustRng() * 2.8;
        const radY = 0.65 + dustRng() * 1.45;
        let dx = Math.cos(ang) * radX;
        let dy = 0.22 + Math.sin(ang) * radY + (dustRng() - 0.5) * 0.55;
        let dz = (dustRng() * 2 - 1) * 1.55;

        // Keep motes slightly clear of the two-line letter slab so text stays crisp
        if (Math.abs(dx) < 2.15 && Math.abs(dy - 0.22) < 0.68 && Math.abs(dz) < 0.45) {
          dz += dz >= 0 ? 0.65 : -0.65;
        }

        const dCol = dustPalette[Math.floor(dustRng() * dustPalette.length)];
        morphPosArr[i3] = dx;
        morphPosArr[i3 + 1] = dy;
        morphPosArr[i3 + 2] = dz;
        morphColArr[i3] = dCol[0];
        morphColArr[i3 + 1] = dCol[1];
        morphColArr[i3 + 2] = dCol[2];
        morphRoleArr[idx] = 0.45;
      } else {
        // Excess particles scatter outward and fade down smoothly mid-transition
        const bx = positions[i3];
        const by = positions[i3 + 1];
        const bz = positions[i3 + 2];
        const ang = dustRng() * Math.PI * 2;
        const scatter = 1.4 + dustRng() * 2.2;
        morphPosArr[i3] = bx * 1.5 + Math.cos(ang) * scatter;
        morphPosArr[i3 + 1] = by * 0.9 + (dustRng() - 0.4) * 2.0;
        morphPosArr[i3 + 2] = bz * 1.5 + Math.sin(ang) * scatter;
        morphColArr[i3] = colors[i3];
        morphColArr[i3 + 1] = colors[i3 + 1];
        morphColArr[i3 + 2] = colors[i3 + 2];
        morphRoleArr[idx] = 0.0;
      }
    }
  }

  populateNameMorphTargets();

  // ---------------------------------------------------------------------------
  // Three.js Scene, Camera, Renderer & OrbitControls
  // ---------------------------------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050507);

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.enablePan = false;
  controls.rotateSpeed = 0.78;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 2.6;
  controls.maxDistance = 16.5;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = Math.PI - 0.3;

  const BOUQUET_TARGET = new THREE.Vector3(0, -0.35, 0);
  const NAME_TARGET = new THREE.Vector3(0, 0.22, 0);
  controls.target.copy(BOUQUET_TARGET);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x050507, 1);

  const bouquetGroup = new THREE.Group();
  scene.add(bouquetGroup);

  // Build Bouquet BufferGeometry & ShaderMaterial
  const bouquetGeo = new THREE.BufferGeometry();
  bouquetGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  bouquetGeo.setAttribute('aStartPos', new THREE.Float32BufferAttribute(startPositions, 3));
  bouquetGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  bouquetGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
  bouquetGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  bouquetGeo.setAttribute('aHoverDir', new THREE.Float32BufferAttribute(hoverDirs, 3));
  bouquetGeo.setAttribute('aMorphPos', new THREE.BufferAttribute(morphPosArr, 3));
  bouquetGeo.setAttribute('aMorphColor', new THREE.BufferAttribute(morphColArr, 3));
  bouquetGeo.setAttribute('aMorphRole', new THREE.BufferAttribute(morphRoleArr, 1));
  bouquetGeo.setAttribute('aMorphSeed', new THREE.BufferAttribute(morphSeedArr, 1));

  // Refresh text coordinates once Google Font "Cormorant Garamond" finishes loading
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      populateNameMorphTargets();
      bouquetGeo.attributes.aMorphPos.needsUpdate = true;
      bouquetGeo.attributes.aMorphColor.needsUpdate = true;
      bouquetGeo.attributes.aMorphRole.needsUpdate = true;
    });
  }

  const bouquetMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uAssemble: { value: 0 },
      uMorph: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uPointScale: { value: 30.0 },
      uHoverPos: { value: new THREE.Vector3(0, 0, 0) },
      uHoverStrength: { value: 0 },
    },
    vertexShader: `
      attribute vec3 aStartPos;
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aSeed;
      attribute vec3 aHoverDir;

      attribute vec3 aMorphPos;
      attribute vec3 aMorphColor;
      attribute float aMorphRole;
      attribute float aMorphSeed;

      uniform float uTime;
      uniform float uAssemble;
      uniform float uMorph;
      uniform float uPixelRatio;
      uniform float uPointScale;
      uniform vec3 uHoverPos;
      uniform float uHoverStrength;

      varying vec3 vColor;
      varying float vHoverGlow;

      float easeInOutCubic(float t) {
        return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0;
      }

      void main() {
        // 1. Intro assembly animation (gentle easeOutQuart with vertical + random stagger)
        float hNorm = clamp((position.y + 2.8) / 4.8, 0.0, 1.0);
        float delay = hNorm * 0.28 + aSeed * 0.30;
        float tAsm = clamp((uAssemble - delay) / (1.0 - 0.58), 0.0, 1.0);
        float easeAsm = 1.0 - pow(1.0 - tAsm, 4.0);

        float swirl = (1.0 - easeAsm) * (1.8 + aSeed * 1.4);
        float cs = cos(swirl);
        float ss = sin(swirl);
        vec3 swirledStart = vec3(
          aStartPos.x * cs - aStartPos.z * ss,
          aStartPos.y,
          aStartPos.x * ss + aStartPos.z * cs
        );
        vec3 bouquetPos = mix(swirledStart, position, easeAsm);

        // 2. Flowing wave-staggered easeInOutCubic morph between bouquet and two-line text
        float spatialWave = clamp((position.y + 2.8) / 4.8, 0.0, 1.0) * 0.55
                          + clamp((aMorphPos.x + 2.1) / 4.2, 0.0, 1.0) * 0.45;
        float mDelay = spatialWave * 0.22 + aMorphSeed * 0.14;
        float mLocal = clamp((uMorph - mDelay) / (1.0 - 0.36), 0.0, 1.0);
        float mEase = easeInOutCubic(mLocal);

        // Curved ribbon arc during particle flight
        float arc = sin(mEase * 3.14159265);
        float arcAngle = aMorphSeed * 6.2831853 + position.y * 0.9;
        vec3 flightArc = vec3(
          cos(arcAngle) * 0.42,
          0.26 + sin(arcAngle * 1.7) * 0.28,
          sin(arcAngle) * 0.42
        ) * arc;

        vec3 morphTarget = aMorphPos;

        // Gentle floating drift for persistent dust motes / petal flecks around the name
        if (aMorphRole > 0.2 && aMorphRole < 0.7) {
          float driftT = uTime * (0.35 + aMorphSeed * 0.35) + aMorphSeed * 20.0;
          morphTarget += vec3(
            sin(driftT) * 0.16,
            cos(driftT * 0.85) * 0.14,
            sin(driftT * 0.7 + 1.4) * 0.16
          ) * mEase;
        }

        vec3 pos = mix(bouquetPos, morphTarget, mEase) + flightArc;

        // Subtle living breathing motion
        float breath = sin(uTime * 1.15 + aSeed * 6.2831 + position.y * 1.1) * 0.006 * easeAsm * (1.0 - mEase * 0.5);
        pos += aHoverDir * breath;

        // Interactive hover / pointer bloom on bouquet (attenuated in text state so letters stay crisp)
        float distHover = distance(pos, uHoverPos);
        float hoverMask = smoothstep(0.95, 0.0, distHover) * uHoverStrength * easeAsm * (1.0 - mEase * 0.88) * (1.0 - arc * 0.85);
        float flutter = 1.0 + 0.16 * sin(uTime * 4.2 + aSeed * 12.0);
        pos += aHoverDir * (hoverMask * 0.14 * flutter * (1.0 - mEase));

        // Blend colors smoothly from bouquet palette to soft floral name palette
        vec3 baseCol = mix(aColor, aMorphColor, mEase);
        float twinkle = 1.0;
        if (aMorphRole > 0.2 && aMorphRole < 0.7) {
          twinkle = mix(1.0, 0.48 + 0.52 * sin(uTime * (1.8 + aMorphSeed * 2.2) + aMorphSeed * 31.0), mEase);
        }

        vColor = baseCol * twinkle;
        vHoverGlow = hoverMask;

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;

        // Target point size based on particle role in morphed state
        float morphedSize = aSize;
        if (aMorphRole > 0.8) {
          morphedSize = mix(0.44, 0.60, aMorphSeed);
        } else if (aMorphRole > 0.2) {
          morphedSize = mix(0.45, 0.82, aMorphSeed);
        } else {
          // Excess particles shrink gracefully to zero during morph
          morphedSize = aSize * (1.0 - smoothstep(0.2, 0.78, mLocal));
        }

        float sizeBoost = 1.0 + hoverMask * 0.22 * (1.0 - mEase);
        float finalSize = mix(aSize, morphedSize, mEase) * sizeBoost * mix(0.65, 1.0, easeAsm);
        float minPx = (aMorphRole < 0.1 && mLocal > 0.72) ? 0.0 : mix(1.35, 1.0, mEase);
        gl_PointSize = clamp(finalSize * uPixelRatio * uPointScale / max(1.0, -mvPosition.z), minPx, 14.0);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vHoverGlow;

      void main() {
        // Sharp square pixel without blur or circular discard
        vec3 col = vColor * (1.0 + vHoverGlow * 0.34) + vec3(0.055, 0.036, 0.045) * vHoverGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: false,
    depthTest: true,
    depthWrite: true,
  });

  const bouquetPoints = new THREE.Points(bouquetGeo, bouquetMat);
  bouquetGroup.add(bouquetPoints);

  // Add Blue Pixel Butterfly
  const butterfly = buildButterfly();
  bouquetGroup.add(butterfly.points);

  // ---------------------------------------------------------------------------
  // Responsive Framing & Smooth Camera Zoom Controller
  // ---------------------------------------------------------------------------
  function getBouquetDefaultDist(aspect) {
    return aspect < 0.85 ? clamp(4.9 / Math.max(aspect, 0.44), 7.6, 11.2) : 7.6;
  }

  function getNameDefaultDist(aspect) {
    return aspect < 0.85 ? clamp(6.35 / Math.max(aspect, 0.4), 5.65, 15.0) : 5.65;
  }

  let hasUserZoomed = false;
  let isDragging = false;
  let isMorphed = false;

  // Camera transition state (synced identically with MORPH_DURATION)
  let camAnimActive = false;
  let camAnimElapsed = 0;
  const CAM_ANIM_DURATION = 3.4;
  let camAnimDurationCurrent = CAM_ANIM_DURATION;
  const camStartTarget = new THREE.Vector3();
  const camEndTarget = new THREE.Vector3();
  let camStartDist = 7.6;
  let camEndDist = 5.05;
  let camStartPhi = 1.38;
  let camEndPhi = 1.48;
  let camStartTheta = 0;
  let camSavedBouquetDist = null;
  let yawStart = 0;
  let yawEnd = 0;

  function handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    const pr = Math.min(window.devicePixelRatio || 1, 2);

    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);

    if (!hasUserZoomed && !isMorphed && !camAnimActive) {
      camera.position.set(0, 1.15, getBouquetDefaultDist(aspect));
      controls.update();
    }

    const pointScale = clamp((h / 820) * 32.0, 20.0, 44.0);
    bouquetMat.uniforms.uPixelRatio.value = pr;
    bouquetMat.uniforms.uPointScale.value = pointScale;
    butterfly.material.uniforms.uPixelRatio.value = pr;
    butterfly.material.uniforms.uPointScale.value = pointScale;
  }

  controls.addEventListener('start', () => {
    isDragging = true;
    hasUserZoomed = true;
    // Allow immediate manual orbiting without fighting camera lerp
    camAnimActive = false;
  });
  controls.addEventListener('end', () => {
    isDragging = false;
  });

  window.addEventListener('resize', handleResize);
  handleResize();

  // ---------------------------------------------------------------------------
  // Pointer Hover Glow & Click/Tap Morph Toggle
  // ---------------------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2(99, 99);
  const invMatrix = new THREE.Matrix4();
  const localRay = new THREE.Ray();
  const namePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  let isPointerInside = false;
  let isTouchActive = false;
  let pointerDownPos = { x: 0, y: 0 };
  let lastPointerClient = { x: 0, y: 0 };
  let pointerDownTime = 0;
  let hoverFrameCounter = 0;

  let targetHoverStrength = 0;
  let currentHoverStrength = 0;
  const targetHoverPos = new THREE.Vector3(0, 0.5, 0);
  const currentHoverPos = new THREE.Vector3(0, 0.5, 0);

  function testSceneHoverHit(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);
    bouquetGroup.updateMatrixWorld();
    invMatrix.copy(bouquetGroup.matrixWorld).invert();
    localRay.copy(raycaster.ray).applyMatrix4(invMatrix);

    if (isMorphed) {
      const hitPt = new THREE.Vector3();
      if (localRay.intersectPlane(namePlane, hitPt)) {
        if (Math.abs(hitPt.x) < 2.25 && hitPt.y > -0.55 && hitPt.y < 1.0) {
          return hitPt;
        }
      }
      return null;
    }

    let closestDist = Infinity;
    let bestHit = null;
    const hitVec = new THREE.Vector3();
    const sphere = new THREE.Sphere();

    for (let i = 0; i < hoverSpheres.length; i++) {
      const hs = hoverSpheres[i];
      sphere.center.copy(hs.center);
      sphere.radius = hs.radius;
      if (localRay.intersectSphere(sphere, hitVec)) {
        const d = localRay.origin.distanceToSquared(hitVec);
        if (d < closestDist) {
          closestDist = d;
          bestHit = hitVec.clone();
        }
      }
    }

    return bestHit;
  }

  function triggerMorphToggle() {
    isMorphed = !isMorphed;

    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);

    camStartTarget.copy(controls.target);
    camStartDist = sph.radius;
    camStartPhi = sph.phi;
    camStartTheta = sph.theta;

    if (isMorphed) {
      camSavedBouquetDist = sph.radius;
      camEndTarget.copy(NAME_TARGET);
      camEndDist = getNameDefaultDist(aspect);
      camEndPhi = 1.48;

      // Smoothly align «Аружан» so it faces the camera cleanly regardless of rotation
      const camAzimuth = Math.atan2(offset.x, offset.z);
      let delta = (camAzimuth - bouquetGroup.rotation.y) % (Math.PI * 2);
      if (delta > Math.PI) delta -= Math.PI * 2;
      if (delta < -Math.PI) delta += Math.PI * 2;
      yawStart = bouquetGroup.rotation.y;
      yawEnd = yawStart + delta;
    } else {
      camEndTarget.copy(BOUQUET_TARGET);
      camEndDist = camSavedBouquetDist || getBouquetDefaultDist(aspect);
      camEndPhi = 1.38;
      yawStart = bouquetGroup.rotation.y;
      yawEnd = bouquetGroup.rotation.y;
    }

    const remainingMorph = Math.abs((isMorphed ? 1 : 0) - morphRaw);
    camAnimDurationCurrent = Math.max(0.45, remainingMorph * CAM_ANIM_DURATION);
    camAnimElapsed = 0;
    camAnimActive = true;
  }

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    isPointerInside = true;
    lastPointerClient.x = e.clientX;
    lastPointerClient.y = e.clientY;
    const hit = testSceneHoverHit(e.clientX, e.clientY);
    if (hit) {
      targetHoverPos.copy(hit);
      targetHoverStrength = 1.0;
    } else {
      targetHoverStrength = 0.0;
    }
  });

  canvas.addEventListener('pointerleave', () => {
    isPointerInside = false;
    targetHoverStrength = 0.0;
  });

  canvas.addEventListener('pointerdown', (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    pointerDownTime = performance.now();
    if (e.pointerType === 'touch') {
      isTouchActive = true;
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    const dt = performance.now() - pointerDownTime;
    const isClickOrTap = dx * dx + dy * dy < 49 && dt < 380;

    if (e.pointerType === 'touch') {
      isTouchActive = false;
    }

    if (isClickOrTap) {
      targetHoverStrength = 0.0;
      triggerMorphToggle();
    }
  });

  // ---------------------------------------------------------------------------
  // Animation Loop (60 FPS)
  // ---------------------------------------------------------------------------
  const startTime = performance.now();
  let lastFrame = startTime;
  const ASSEMBLE_DURATION = 4.8; // slow, unhurried bouquet assembly (seconds)
  const MORPH_DURATION = 3.4; // cinematic particle & camera morph (seconds)

  let morphRaw = 0;
  const prevButterflyPos = new THREE.Vector3();
  const nextButterflyPos = new THREE.Vector3();
  const butterflyBouquetPos = new THREE.Vector3();
  const butterflyNamePos = new THREE.Vector3();
  const camSpherical = new THREE.Spherical();
  const camOffset = new THREE.Vector3();

  function animate(now) {
    requestAnimationFrame(animate);

    const dt = Math.min((now - lastFrame) * 0.001, 0.05);
    lastFrame = now;
    const elapsed = (now - startTime) * 0.001;

    // Intro assembly progress
    const assembleProgress = clamp(elapsed / ASSEMBLE_DURATION, 0, 1);
    bouquetMat.uniforms.uAssemble.value = assembleProgress;
    bouquetMat.uniforms.uTime.value = elapsed;
    butterfly.material.uniforms.uAssemble.value = assembleProgress;
    butterfly.material.uniforms.uTime.value = elapsed;

    // Smooth morph progress (0 = bouquet, 1 = «Аружан»)
    const morphTargetVal = isMorphed ? 1 : 0;
    if (morphRaw !== morphTargetVal) {
      const step = dt / MORPH_DURATION;
      if (morphTargetVal > morphRaw) {
        morphRaw = Math.min(1, morphRaw + step);
      } else {
        morphRaw = Math.max(0, morphRaw - step);
      }
    }
    const morphEased = easeInOutCubic(morphRaw);
    bouquetMat.uniforms.uMorph.value = morphRaw;

    // Camera zoom & framing transition (yields immediately if user drags OrbitControls)
    if (camAnimActive) {
      camAnimElapsed += dt;
      const tCam = clamp(camAnimElapsed / camAnimDurationCurrent, 0, 1);
      const eCam = easeInOutCubic(tCam);

      controls.target.lerpVectors(camStartTarget, camEndTarget, eCam);
      camSpherical.radius = lerp(camStartDist, camEndDist, eCam);
      camSpherical.phi = lerp(camStartPhi, camEndPhi, eCam);
      camSpherical.theta = camStartTheta;
      camOffset.setFromSpherical(camSpherical);
      camera.position.copy(controls.target).add(camOffset);

      if (isMorphed) {
        bouquetGroup.rotation.y = lerp(yawStart, yawEnd, eCam);
      }

      if (tCam >= 1) {
        camAnimActive = false;
      }
    } else if (!isMorphed) {
      // Slow continuous rotation around vertical Y axis in bouquet state
      const spinEase = clamp((elapsed - 3.0) / 2.2, 0, 1);
      const dragFactor = isDragging ? 0.15 : 1.0;
      bouquetGroup.rotation.y += dt * 0.11 * spinEase * dragFactor * (1.0 - morphEased);
    }

    // Update pointer hover as scene rotates beneath a stationary desktop cursor
    if (isPointerInside && !isDragging && !isTouchActive) {
      hoverFrameCounter++;
      if (hoverFrameCounter % 3 === 0) {
        const hit = testSceneHoverHit(lastPointerClient.x, lastPointerClient.y);
        if (hit) {
          targetHoverPos.copy(hit);
          targetHoverStrength = 1.0;
        } else {
          targetHoverStrength = 0.0;
        }
      }
    }

    // Smoothly interpolate hover displacement & glow
    currentHoverStrength = lerp(currentHoverStrength, targetHoverStrength, 1 - Math.exp(-dt * 9.0));
    currentHoverPos.lerp(targetHoverPos, 1 - Math.exp(-dt * 12.0));
    bouquetMat.uniforms.uHoverStrength.value = currentHoverStrength;
    bouquetMat.uniforms.uHoverPos.value.copy(currentHoverPos);

    // Blue butterfly orbital flight: circles bouquet in bouquet mode, glides around «Аружан» in name mode
    const orbitAngle = elapsed * 0.58;
    const orbitR = 1.68 + Math.sin(elapsed * 0.9) * 0.16;
    butterflyBouquetPos.set(
      Math.cos(orbitAngle) * orbitR,
      0.72 + Math.sin(elapsed * 1.45) * 0.42 + Math.cos(orbitAngle * 2.0) * 0.16,
      Math.sin(orbitAngle) * orbitR
    );

    const nameAngle = elapsed * 0.72;
    butterflyNamePos.set(
      Math.sin(nameAngle) * 1.95,
      0.28 + Math.sin(elapsed * 1.55) * 0.62,
      Math.cos(nameAngle) * 0.65 + 0.15
    );

    nextButterflyPos.lerpVectors(butterflyBouquetPos, butterflyNamePos, morphEased);
    butterfly.points.position.copy(nextButterflyPos);

    if (elapsed > 0.05) {
      const tangent = nextButterflyPos.clone().sub(prevButterflyPos);
      if (tangent.lengthSq() > 1e-8) {
        tangent.normalize();
        const heading = Math.atan2(-tangent.x, -tangent.z);
        butterfly.points.rotation.set(tangent.y * 0.35, heading, Math.sin(elapsed * 1.6) * 0.14);
      }
    }
    prevButterflyPos.copy(nextButterflyPos);

    // Rapid natural wingbeat
    const rawFlap = Math.sin(elapsed * 9.2);
    butterfly.material.uniforms.uFlapAngle.value = rawFlap * 0.88 + 0.12;

    controls.update();
    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);
})();
