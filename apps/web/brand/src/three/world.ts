/**
 * Offlead 'Friendly Field' world in three.js.
 *
 * A small low-poly diorama (~30×30 units) with flat colours or two-step toon
 * shading (MeshToonMaterial with a 3-step gradientMap). No textures.
 *
 * Colour rule: every material colour comes from the colourPairs table below;
 * no raw hex literals appear outside it.
 */
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Colour tokens — every colour the world uses, paired light/dark.
// No raw hex values appear outside this table.
// ---------------------------------------------------------------------------
const colourPairs = {
  meadow: ['#9ED9A6', '#1F4A33'] as [string, string],
  meadowDark: ['#7CC98C', '#1A3D2A'] as [string, string],
  hill: ['#8AD29A', '#2A5C40'] as [string, string],
  trunk: ['#6B4226', '#8B6242'] as [string, string],
  foliageA: ['#2E9E57', '#3AA862'] as [string, string],
  foliageB: ['#43BC6E', '#4CC078'] as [string, string],
  foliageC: ['#25894A', '#2EA850'] as [string, string],
  pond: ['#7EC8E3', '#2B5A6B'] as [string, string],
  pondRim: ['#5FB0CC', '#3A7080'] as [string, string],
  route: ['#C2185B', '#FF5C9A'] as [string, string],
  routeCasing: ['#FFFFFF', '#0C1410'] as [string, string],
  fence: ['#7A5C3E', '#8B6E52'] as [string, string],
  bench: ['#6B4226', '#8B6242'] as [string, string],
  bush: ['#3AA862', '#2EA850'] as [string, string],
  dogbin: ['#8A978F', '#6B7A71'] as [string, string],
  tap: ['#5B8A9A', '#4CC0D0'] as [string, string],
  /* The sky and the fog share one colour, so the ground fades into it at the horizon. */
  fog: ['#BFE3F2', '#1E3040'] as [string, string],
  cloud: ['#FFFFFF', '#3C5268'] as [string, string],
  firefly: ['#C8E650', '#C8E650'] as [string, string],
  grassTuft: ['#7EC87E', '#3AA862'] as [string, string],
  stone: ['#DCE5DD', '#283930'] as [string, string],
} as const;

type ColourKey = keyof typeof colourPairs;

function pairColor(key: ColourKey, dark: boolean): string {
  return dark ? colourPairs[key][1] : colourPairs[key][0];
}

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32) — deterministic across builds.
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Toon shading: every standard material becomes a three-step toon one, so the
// world reads as flat colour with a light, a mid and a shade tone (DESIGN §10).
// ---------------------------------------------------------------------------
function toonGradient(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function toonify(root: THREE.Object3D): void {
  const gradientMap = toonGradient();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !(child.material instanceof THREE.MeshStandardMaterial))
      return;
    const old = child.material;
    const toon = new THREE.MeshToonMaterial({
      color: old.color,
      gradientMap,
      transparent: old.transparent,
      opacity: old.opacity,
      side: old.side,
    });
    toon.userData = old.userData;
    old.dispose();
    child.material = toon;
  });
}

// ---------------------------------------------------------------------------
// World factory
// ---------------------------------------------------------------------------

export interface WorldOpts {
  dark: boolean;
}

export interface WorldResult {
  group: THREE.Group;
  lights: THREE.Group;
  fog: THREE.Fog;
  route: {
    curve: THREE.CatmullRomCurve3;
    setProgress(t: number): void;
    pointAt(t: number): THREE.Vector3;
    tangentAt(t: number): THREE.Vector3;
  };
  setDark(dark: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

/** World origin of the hill top where Teemo sits. */
export const HILL_TOP = new THREE.Vector3(0, 0, 0);

/** Height of the hill's flat top above the ground. */
export const HILL_SURFACE_Y = 0.9;

/** The path's height above the ground (the mounds stay below it). */
const PATH_Y = 0.28;

/** The pond sits by the fence (beat 3). */
const POND = { x: -9, z: 8.5 };

const TUBE_SEGMENTS = 64;

/** Morning light, then dusk (index 0 light, 1 dark): a warm low sun in the dark theme (DESIGN section 10). */
const HEMI_INTENSITY = [2.2, 1.5] as const;
const SUN_INTENSITY = [2.4, 1.6] as const;
const SUN_COLOUR = [0xfff4e0, 0xffd9b0] as const;
const SUN_POSITION = [new THREE.Vector3(12, 14, 8), new THREE.Vector3(14, 4, 6)] as const;

export function createWorld(opts: WorldOpts): WorldResult {
  const { dark } = opts;
  const group = new THREE.Group();
  const lights = new THREE.Group();
  const rand = mulberry32(42);

  // 1. Ground: one wide disc out to the horizon (the fog fades it into the sky), with a few
  // low mounds for variety. The mounds stay under the path (y 0.28), so it never sinks.
  const meadowGroup = new THREE.Group();
  const flat = new THREE.Mesh(
    new THREE.CircleGeometry(95, 32),
    new THREE.MeshStandardMaterial({ color: pairColor('meadow', dark) }),
  );
  (flat.material as THREE.Material).userData.colorKey = 'meadow' as ColourKey;
  flat.rotation.x = -Math.PI / 2;
  flat.receiveShadow = true;
  meadowGroup.add(flat);
  for (const m of [
    { x: -14, z: -4, w: 16, d: 14, h: 0.2, color: 'meadowDark' as ColourKey },
    { x: 14, z: 2, w: 14, d: 12, h: 0.2, color: 'meadowDark' as ColourKey },
    { x: 6, z: 12, w: 10, d: 10, h: 0.16, color: 'meadowDark' as ColourKey },
    { x: -2, z: -14, w: 18, d: 10, h: 0.2, color: 'meadowDark' as ColourKey },
  ]) {
    const mat = new THREE.MeshStandardMaterial({ color: pairColor(m.color, dark) });
    mat.userData.colorKey = m.color;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 8), mat);
    mesh.scale.set(m.w / 2, m.h, m.d / 2);
    mesh.position.set(m.x, 0, m.z);
    mesh.receiveShadow = true;
    meadowGroup.add(mesh);
  }
  group.add(meadowGroup);

  // 2. Hill at the start of the path with a flat top: Teemo sits on it (HILL_SURFACE_Y).
  const hillMat = new THREE.MeshStandardMaterial({ color: pairColor('hill', dark) });
  hillMat.userData.colorKey = 'hill' as ColourKey;
  const hill = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.6, HILL_SURFACE_Y, 16, 1), hillMat);
  hill.position.set(HILL_TOP.x, HILL_TOP.y + HILL_SURFACE_Y / 2, HILL_TOP.z);
  hill.receiveShadow = true;
  hill.castShadow = true;
  group.add(hill);

  // 3. Trees — about 14, 3 variants, varied scale and rotation.
  const trees: THREE.Group[] = [];
  const treeVariants: Array<{
    trunkH: number;
    trunkR: number;
    foliage: Array<{ r: number; yOff: number; color: ColourKey }>;
  }> = [
    { trunkH: 1.2, trunkR: 0.12, foliage: [{ r: 0.7, yOff: 0.9, color: 'foliageA' as ColourKey }] },
    {
      trunkH: 1.5,
      trunkR: 0.14,
      foliage: [
        { r: 0.8, yOff: 1.0, color: 'foliageB' as ColourKey },
        { r: 0.5, yOff: 1.5, color: 'foliageC' as ColourKey },
      ],
    },
    {
      trunkH: 0.9,
      trunkR: 0.1,
      foliage: [
        { r: 0.6, yOff: 0.7, color: 'foliageA' as ColourKey },
        { r: 0.45, yOff: 1.1, color: 'foliageB' as ColourKey },
        { r: 0.3, yOff: 1.45, color: 'foliageC' as ColourKey },
      ],
    },
  ];
  const treePositions: Array<{ x: number; z: number }> = [
    { x: 6.5, z: 3.5 },
    { x: 5, z: -3 },
    { x: -3, z: -4 },
    { x: 7, z: 2 },
    { x: -5, z: 3 },
    { x: 10, z: 8 },
    { x: -6, z: -2 },
    { x: 8, z: -6 },
    { x: -2, z: 6 },
    { x: 6, z: -8 },
    { x: -8, z: -7 },
    { x: 2, z: 9 },
    { x: -4, z: -8 },
    { x: 9, z: 1 },
  ];
  for (let i = 0; i < treePositions.length; i++) {
    const p = treePositions[i]!;
    const variant = treeVariants[i % treeVariants.length] ?? treeVariants[0]!;
    const scale = 0.7 + rand() * 0.6;
    const rotY = rand() * Math.PI * 2;
    const tree = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({
      color: pairColor('trunk', dark),
      roughness: 0.8,
      metalness: 0.0,
    });
    (trunkMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey =
      'trunk';
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(
        variant.trunkR * scale,
        variant.trunkR * scale,
        variant.trunkH * scale,
        6,
        1,
      ),
      trunkMat,
    );
    trunk.position.y = (variant.trunkH * scale) / 2;
    trunk.castShadow = true;
    tree.add(trunk);
    for (const f of variant.foliage) {
      const fMat = new THREE.MeshStandardMaterial({
        color: pairColor(f.color, dark),
        roughness: 0.8,
        metalness: 0.0,
      });
      (fMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = f.color;
      const fMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(f.r * scale, 1), fMat);
      fMesh.position.y = variant.trunkH * scale + f.yOff * scale;
      fMesh.castShadow = true;
      tree.add(fMesh);
    }
    tree.position.set(p.x, 0, p.z);
    tree.rotation.y = rotY;
    tree.userData.swayOffset = rand() * Math.PI * 2;
    trees.push(tree);
    group.add(tree);
  }

  // 4. Pond — flat disc with a slightly raised rim.
  const pondGroup = new THREE.Group();
  const pondMat = new THREE.MeshStandardMaterial({
    color: pairColor('pond', dark),
    roughness: 0.3,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  (pondMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'pond';
  const pondMesh = new THREE.Mesh(new THREE.CircleGeometry(2, 12), pondMat);
  pondMesh.rotation.x = -Math.PI / 2;
  pondMesh.position.set(POND.x, 0.22, POND.z);
  pondMesh.receiveShadow = true;
  pondGroup.add(pondMesh);
  const rimMat = new THREE.MeshStandardMaterial({
    color: pairColor('pondRim', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (rimMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'pondRim';
  const rim = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.08, 4, 12), rimMat);
  rim.position.set(POND.x, 0.25, POND.z);
  rim.rotation.x = -Math.PI / 2;
  pondGroup.add(rim);
  group.add(pondGroup);

  // 5. Short fence — posts with rails.
  const fenceGroup = new THREE.Group();
  const fenceMat = new THREE.MeshStandardMaterial({
    color: pairColor('fence', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (fenceMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'fence';
  const postGeo = new THREE.CylinderGeometry(0.04, 0.05, 0.8, 5);
  const railGeo = new THREE.CylinderGeometry(0.02, 0.02, 1.2, 4);
  for (let i = 0; i < 6; i++) {
    const post = new THREE.Mesh(postGeo, fenceMat);
    post.position.set(-12 + i * 1.2, 0.4, 12);
    post.castShadow = true;
    fenceGroup.add(post);
    if (i < 5) {
      const rail = new THREE.Mesh(railGeo, fenceMat);
      rail.position.set(-11.4 + i * 1.2, 0.55, 12);
      rail.rotation.z = Math.PI / 2;
      fenceGroup.add(rail);
      const rail2 = new THREE.Mesh(railGeo, fenceMat);
      rail2.position.set(-11.4 + i * 1.2, 0.25, 12);
      rail2.rotation.z = Math.PI / 2;
      fenceGroup.add(rail2);
    }
  }
  group.add(fenceGroup);

  // 6. Bench — simple low-poly bench.
  const benchGroup = new THREE.Group();
  const benchMat = new THREE.MeshStandardMaterial({
    color: pairColor('bench', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (benchMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'bench';
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.5), benchMat);
  seat.position.set(-3.5, 0.5, 10.5);
  seat.castShadow = true;
  benchGroup.add(seat);
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 0.08), benchMat);
  back.position.set(-3.5, 0.75, 10.25);
  back.castShadow = true;
  benchGroup.add(back);
  for (const lx of [-0.5, 0.5]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.4), benchMat);
    leg.position.set(-3.5 + lx, 0.25, 10.5);
    leg.castShadow = true;
    benchGroup.add(leg);
  }
  group.add(benchGroup);

  // 7. Bushes — low-poly icosahedrons.
  for (const b of [
    { x: -3, z: 5 },
    { x: 1, z: 11 },
    { x: -9, z: 0 },
    { x: 12, z: 5 },
    { x: -1, z: -7 },
  ]) {
    const bMat = new THREE.MeshStandardMaterial({
      color: pairColor('bush', dark),
      roughness: 0.8,
      metalness: 0.0,
    });
    (bMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'bush';
    const bMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4 + rand() * 0.2, 1), bMat);
    bMesh.position.set(b.x, 0.25, b.z);
    bMesh.castShadow = true;
    group.add(bMesh);
  }

  // 8. Dog-bin — small rounded prop matching map pins.
  const binMat = new THREE.MeshStandardMaterial({
    color: pairColor('dogbin', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (binMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'dogbin';
  const binMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.5, 6, 1), binMat);
  binMesh.position.set(3, 0.25, 12);
  binMesh.castShadow = true;
  group.add(binMesh);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 6), binMat);
  lid.position.set(3, 0.52, 12);
  group.add(lid);

  // 9. Water-tap pin — small rounded prop matching map pins.
  const tapMat = new THREE.MeshStandardMaterial({
    color: pairColor('tap', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (tapMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'tap';
  const tapMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.4, 6, 1), tapMat);
  tapMesh.position.set(-10, 0.2, -6);
  tapMesh.castShadow = true;
  group.add(tapMesh);
  const handle = new THREE.Mesh(new THREE.SphereGeometry(0.06, 4, 4), tapMat);
  handle.position.set(-10, 0.42, -6);
  group.add(handle);

  // Grass tufts — small accent green bumps.
  for (let i = 0; i < 20; i++) {
    const tuftMat = new THREE.MeshStandardMaterial({
      color: pairColor('grassTuft', dark),
      roughness: 0.8,
      metalness: 0.0,
    });
    (tuftMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey =
      'grassTuft';
    const tuft = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1 + rand() * 0.1, 0), tuftMat);
    const tx = (rand() - 0.5) * 26;
    const tz = (rand() - 0.5) * 26;
    tuft.position.set(tx, 0.05, tz);
    tuft.scale.y = 0.5;
    group.add(tuft);
  }

  // Route — closed loop CatmullRomCurve3 through ~10 points.
  const routePoints: THREE.Vector3[] = [
    new THREE.Vector3(0, PATH_Y, 4),
    new THREE.Vector3(4, PATH_Y, 3),
    new THREE.Vector3(6, PATH_Y, 0),
    new THREE.Vector3(8, PATH_Y, -4),
    new THREE.Vector3(10, PATH_Y, -8),
    new THREE.Vector3(8, PATH_Y, -12),
    new THREE.Vector3(4, PATH_Y, -13),
    new THREE.Vector3(0, PATH_Y, -11),
    new THREE.Vector3(-4, PATH_Y, -8),
    new THREE.Vector3(-6, PATH_Y, -4),
  ];
  routePoints.push(routePoints[0]!.clone());
  const curve = new THREE.CatmullRomCurve3(routePoints, false, 'catmullrom', 0.5);

  const tubeGeo = new THREE.TubeGeometry(curve, TUBE_SEGMENTS, 0.2, 6, false);
  const tubeMat = new THREE.MeshStandardMaterial({
    color: pairColor('route', dark),
    roughness: 0.8,
    metalness: 0.0,
  });
  (tubeMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey = 'route';
  const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
  tubeMesh.receiveShadow = true;
  group.add(tubeMesh);

  const casingGeo = new THREE.TubeGeometry(curve, TUBE_SEGMENTS, 0.3, 6, false);
  const casingMat = new THREE.MeshStandardMaterial({
    color: pairColor('routeCasing', dark),
    roughness: 0.8,
    metalness: 0.0,
    transparent: true,
    opacity: 0.4,
  });
  (casingMat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData.colorKey =
    'routeCasing';
  const casingMesh = new THREE.Mesh(casingGeo, casingMat);
  group.add(casingMesh);

  tubeGeo.setDrawRange(0, 0);
  casingGeo.setDrawRange(0, 0);

  const routeApi: WorldResult['route'] = {
    curve,
    setProgress(t: number) {
      const clamped = Math.max(0, Math.min(1, t));
      // The tube is indexed: each of its segments is 6 quads of 6 indices.
      const targetIndices = Math.floor(clamped * TUBE_SEGMENTS) * 36;
      tubeGeo.setDrawRange(0, targetIndices);
      casingGeo.setDrawRange(0, targetIndices);
    },
    pointAt(t: number): THREE.Vector3 {
      return curve.getPointAt(Math.max(0, Math.min(1, t)));
    },
    tangentAt(t: number): THREE.Vector3 {
      return curve.getTangentAt(Math.max(0, Math.min(1, t)));
    },
  };

  // Lighting — quiet morning light.
  const hemiLight = new THREE.HemisphereLight(
    pairColor('fog', dark),
    pairColor('meadowDark', dark),
    HEMI_INTENSITY[dark ? 1 : 0],
  );
  lights.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(
    SUN_COLOUR[dark ? 1 : 0],
    SUN_INTENSITY[dark ? 1 : 0],
  );
  dirLight.position.copy(SUN_POSITION[dark ? 1 : 0]);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  dirLight.shadow.camera.near = 0.5;
  dirLight.shadow.camera.far = 40;
  dirLight.shadow.camera.left = -18;
  dirLight.shadow.camera.right = 18;
  dirLight.shadow.camera.top = 18;
  dirLight.shadow.camera.bottom = -18;
  dirLight.shadow.bias = -0.001;
  dirLight.shadow.radius = 4;
  lights.add(dirLight);
  group.add(lights);

  // Fog — quiet morning atmosphere (near 18, far 55).
  const fog = new THREE.Fog(pairColor('fog', dark), 30, 90);

  // Fireflies — 20 small emissive spheres, hidden when light.
  const fireflies: THREE.Mesh[] = [];
  const fireflyData: Array<{ x: number; z: number; phase: number; speed: number; radius: number }> =
    [];
  for (let i = 0; i < 20; i++) {
    const fMat = new THREE.MeshBasicMaterial({
      color: pairColor('firefly', dark),
      transparent: true,
      opacity: 0,
    });
    const fMesh = new THREE.Mesh(new THREE.SphereGeometry(0.06, 4, 4), fMat);
    const fx = (rand() - 0.5) * 24;
    const fz = (rand() - 0.5) * 24;
    const fy = 0.5 + rand() * 2;
    fMesh.position.set(fx, fy, fz);
    group.add(fMesh);
    fireflies.push(fMesh);
    fireflyData.push({
      x: fx,
      z: fz,
      phase: rand() * Math.PI * 2,
      speed: 0.15 + rand() * 0.25,
      radius: 0.3 + rand() * 0.5,
    });
  }

  function setDark(darkVal: boolean) {
    fog.color.set(pairColor('fog', darkVal));
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          const ck = (mat as THREE.Material & { userData: { colorKey?: ColourKey } }).userData
            .colorKey;
          if (ck && ck !== 'firefly') {
            mat.color.set(pairColor(ck, darkVal));
          }
        }
      }
    });
    hemiLight.color.set(pairColor('fog', darkVal));
    hemiLight.groundColor.set(pairColor('meadowDark', darkVal));
    const i = darkVal ? 1 : 0;
    hemiLight.intensity = HEMI_INTENSITY[i]!;
    dirLight.color.set(SUN_COLOUR[i]!);
    dirLight.intensity = SUN_INTENSITY[i]!;
    dirLight.position.copy(SUN_POSITION[i]!);
    for (const ff of fireflies) {
      const mats = Array.isArray(ff.material) ? ff.material : [ff.material];
      for (const mat of mats) {
        (mat as THREE.MeshBasicMaterial).opacity = darkVal ? 0.8 : 0;
      }
    }
  }

  // Clouds: flat low-poly puffs that drift slowly.
  const clouds: THREE.Group[] = [];
  for (let i = 0; i < 6; i++) {
    const cloud = new THREE.Group();
    const cMat = new THREE.MeshBasicMaterial({
      color: pairColor('cloud', dark),
      fog: false,
    });
    cMat.userData.colorKey = 'cloud' as ColourKey;
    for (let k = 0; k < 3; k++) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6 - k * 0.3, 1), cMat);
      puff.position.set(k * 1.8 - 1.8, k === 1 ? 0.5 : 0, 0);
      puff.scale.y = 0.55;
      cloud.add(puff);
    }
    cloud.position.set(-40 + i * 16 + rand() * 6, 16 + rand() * 6, -22 - rand() * 18);
    cloud.userData.drift = 0.15 + rand() * 0.15;
    clouds.push(cloud);
    group.add(cloud);
  }

  // update(dt) — gentle ambient life.
  let lastTime = 0;
  function update(dt: number) {
    const t = lastTime + dt;
    lastTime = t;
    for (const tree of trees) {
      const offset = (tree.userData.swayOffset as number) ?? 0;
      const sway = Math.sin(t * 0.5 + offset) * 0.03;
      const swayZ = Math.cos(t * 0.4 + offset) * 0.02;
      for (let i = 1; i < tree.children.length; i++) {
        const child = tree.children[i];
        if (child && child instanceof THREE.Mesh) {
          child.rotation.x = sway;
          child.rotation.z = swayZ;
        }
      }
    }
    for (const cloud of clouds) {
      cloud.position.x += (cloud.userData.drift as number) * dt;
      if (cloud.position.x > 48) cloud.position.x = -48;
    }
    const pondMesh = pondGroup.children[0] as THREE.Mesh;
    if (pondMesh) {
      const pulse = 1 + Math.sin(t * 0.8) * 0.01;
      pondMesh.scale.set(pulse, 1, pulse);
    }
    for (let i = 0; i < fireflies.length; i++) {
      const fd = fireflyData[i]!;
      const ff = fireflies[i]!;
      ff.position.x = fd.x + Math.sin(t * fd.speed + fd.phase) * fd.radius;
      ff.position.z = fd.z + Math.cos(t * fd.speed * 0.7 + fd.phase) * fd.radius;
      ff.position.y = 0.5 + Math.sin(t * fd.speed * 0.5 + fd.phase) * 0.5;
    }
  }

  // Dispose — clean up all resources.
  function dispose() {
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const mat of mats) {
            mat.dispose();
            if (mat.map) mat.map.dispose();
            if ((mat as THREE.MeshToonMaterial).gradientMap) {
              (mat as THREE.MeshToonMaterial).gradientMap!.dispose();
            }
          }
        }
      }
    });
    group.clear();
    lights.clear();
  }

  toonify(group);

  return { group, lights, fog, route: routeApi, setDark, update, dispose };
}
