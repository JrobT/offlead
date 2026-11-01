// Teemo in 3D — a black Labrador built from ~15 rounded primitives (F12).
//
// Same breed cues and colour roles as the SVG Teemo (DESIGN.md §7): broad
// skull with a defined stop, deep square muzzle as long as the skull, ears
// that hang close and sit far back, short-coupled body, thick tapering otter
// tail. Quarter-turn pose facing right, one eye prominent.
//
// Materials: MeshToonMaterial with a 3-step DataTexture gradientMap so
// shading lands in two or three flat tones. Fur tokens from tokens.css:
//   fur #1B1E1C · fur-deep #0F1211 · sheen #4A5751 · muzzle #3A413C
//   nose/pupil #0A0C0B · eye #FFFFFF · tongue #E9798F · mouth #5A1F2C
//   collar #1F7A45 · tag #86DCA8 · shadow (12% text / 45% black).
//
// Dark mode: inverted-hull outline duplicates (BackSide, #CBD7CF, scale 1.04)
// visible only when dark is true. setDark toggles them and the shadow.
//
// Size: about 1 unit tall, origin at ground between his feet.
// Animation: damped springs (stiffness 400, damping 22) written by hand.

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Colour constants (from tokens.css --ol-teemo-* values)
// ---------------------------------------------------------------------------

const FUR = '#1B1E1C';
const FUR_DEEP = '#0F1211';
const SHEEN = '#4A5751';
const MUZZLE = '#3A413C';
const NOSE = '#0A0C0B';
const EYE = '#FFFFFF';
const PUPIL = '#0A0C0B';
const TONGUE = '#E9798F';
const COLLAR = '#1F7A45';
const TAG = '#86DCA8';
const OUTLINE = '#CBD7CF';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Shared 3-step toon gradient map (singleton). */
let _gradientMap: THREE.DataTexture | null = null;

function getGradientMap(): THREE.DataTexture {
  if (!_gradientMap) {
    /* One channel, three steps: a shade, a mid and a light tone (RGBFormat is gone from three). */
    _gradientMap = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
    _gradientMap.minFilter = THREE.NearestFilter;
    _gradientMap.magFilter = THREE.NearestFilter;
    _gradientMap.needsUpdate = true;
  }
  return _gradientMap;
}

function toonMat(color: string): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color, gradientMap: getGradientMap() });
}

function mat(color: string) {
  return toonMat(color);
}

// ---------------------------------------------------------------------------
// Simple damped spring (stiffness 400, damping 22 — spring-teemo)
// ---------------------------------------------------------------------------

interface Spring {
  value: number;
  target: number;
  velocity: number;
  stiffness: number;
  damping: number;
}

function spring(initial: number, s = 400, d = 22): Spring {
  return { value: initial, target: initial, velocity: 0, stiffness: s, damping: d };
}

function updateSpring(s: Spring, dt: number): void {
  const f = -s.stiffness * (s.value - s.target) - s.damping * s.velocity;
  s.velocity += f * dt;
  s.value += s.velocity * dt;
}

function setTarget(s: Spring, t: number): void {
  s.target = t;
}

// ---------------------------------------------------------------------------
// Build Teemo's group (~15 rounded primitives)
// ---------------------------------------------------------------------------

/** Build the base model and return named meshes by path. */
function buildBody(group: THREE.Group): Record<string, THREE.Mesh | THREE.Group> {
  const meshes: Record<string, THREE.Mesh | THREE.Group> = {};

  // Body: capsule, short-coupled.
  meshes.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.55, 8, 12), mat(FUR));
  meshes.body.position.set(0, 0.4, 0);
  // A capsule stands upright; Teemo's body runs nose to tail along x.
  meshes.body.rotation.z = Math.PI / 2;
  meshes.body.scale.set(0.9, 1, 0.85);
  group.add(meshes.body);

  // Chest: sphere ahead.
  meshes.chest = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), mat(FUR));
  meshes.chest.position.set(0.42, 0.45, 0.02);
  group.add(meshes.chest);

  // Head group (broad skull + square muzzle + eyes + ears).
  const head = new THREE.Group();
  head.position.set(0.5, 0.72, 0.02);
  head.rotation.y = -0.25; // quarter-turn right

  // Skull sphere.
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 12), mat(FUR));
  skull.position.set(0, 0, 0);
  head.add(skull);

  // Muzzle: scaled sphere, as long as the skull.
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), mat(MUZZLE));
  muzzle.position.set(0.2, -0.04, 0.08);
  muzzle.scale.set(1.3, 0.9, 0.85);
  head.add(muzzle);

  // Nose.
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), mat(NOSE));
  nose.position.set(0.34, -0.06, 0.12);
  head.add(nose);

  // Eyes: geometric spheres (not ovals) with pupils + highlight.
  const eyes = new THREE.Group();
  eyes.position.set(0.12, 0.06, 0.14);
  eyes.add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), mat(EYE)));
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), mat(PUPIL));
  pupil.position.set(0.02, -0.01, 0.045);
  eyes.add(pupil);
  const hl = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), mat(EYE));
  hl.position.set(0.03, 0.02, 0.055);
  eyes.add(hl);
  meshes.eyes = eyes;
  head.add(eyes);

  // Ears: hang close, set far back.
  const earGeo = new THREE.CapsuleGeometry(0.06, 0.22, 4, 8);
  const farEar = new THREE.Mesh(earGeo, mat(FUR_DEEP));
  farEar.position.set(-0.08, -0.02, -0.14);
  farEar.rotation.set(-0.2, 0, 0.3);
  head.add(farEar);
  const nearEar = new THREE.Mesh(earGeo.clone(), mat(FUR_DEEP));
  nearEar.position.set(-0.08, -0.02, 0.14);
  nearEar.rotation.set(0.2, 0, 0.3);
  head.add(nearEar);

  // Sheen highlight on skull.
  const sheen = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.1, 4, 8), mat(SHEEN));
  // Lies along the top of the skull (a vertical capsule here read as a horn).
  sheen.position.set(0.02, 0.165, 0.04);
  sheen.rotation.z = Math.PI / 2;
  head.add(sheen);

  meshes.head = head;
  group.add(head);

  // Legs (four: far legs in fur-deep).
  const legGeo = new THREE.CapsuleGeometry(0.065, 0.38, 4, 8);
  const legDefs = [
    { k: 'frontFar', x: 0.36, z: -0.12, color: FUR_DEEP },
    { k: 'frontNear', x: 0.36, z: 0.12, color: FUR },
    { k: 'hindFar', x: -0.34, z: -0.12, color: FUR_DEEP },
    { k: 'hindNear', x: -0.34, z: 0.12, color: FUR },
  ];
  for (const { k, x, z, color } of legDefs) {
    meshes[k] = new THREE.Mesh(legGeo.clone(), mat(color));
    meshes[k]!.position.set(x, 0.18, z);
    group.add(meshes[k]!);
  }

  // Tail (thick, tapering otter tail).
  const tail = new THREE.Group();
  tail.position.set(-0.55, 0.48, 0.02);
  const tailMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.3, 4, 8), mat(FUR));
  tailMesh.position.set(-0.15, 0, 0);
  tailMesh.rotation.z = 0.6;
  tail.add(tailMesh);
  meshes.tail = tail;
  group.add(tail);

  // Collar (torus) + tag (cylinder).
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 16), mat(COLLAR));
  collar.position.set(0.44, 0.62, 0);
  collar.rotation.y = Math.PI / 2;
  group.add(collar);
  const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.01, 10), mat(TAG));
  tag.position.set(0.52, 0.52, 0.1);
  tag.rotation.x = Math.PI / 2;
  group.add(tag);

  // Tongue (visible only in celebrate).
  const tongue = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 0.14, 4, 8), mat(TONGUE));
  tongue.position.set(0.35, -0.1, 0.12);
  tongue.visible = false;
  meshes.tongue = tongue;
  group.add(tongue);

  // Ground shadow (flat disc).
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.3, 20),
    new THREE.MeshBasicMaterial({
      color: 0x122117,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.001;
  meshes.shadow = shadow;
  group.add(shadow);

  return meshes;
}

/** Build dark-mode outline (BackSide, scale 1.04). */
function buildOutline(group: THREE.Group): THREE.Group {
  const outline = new THREE.Group();
  outline.visible = false;
  const oMat = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide });

  // Body outline.
  const oBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.55, 8, 12), oMat);
  oBody.position.set(0, 0.4, 0);
  oBody.rotation.z = Math.PI / 2;
  oBody.scale.set(0.94, 1.04, 0.89);
  outline.add(oBody);

  // Chest outline.
  const oChest = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), oMat);
  oChest.position.set(0.42, 0.45, 0.02);
  oChest.scale.setScalar(1.04);
  outline.add(oChest);

  // Head outline: its own group, which update() keeps on the head's transform so the outline
  // follows him when he looks round or sniffs.
  const oHead = new THREE.Group();
  oHead.name = 'oHead';
  oHead.position.set(0.5, 0.72, 0.02);
  oHead.rotation.y = -0.25;
  const oSkull = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 12), oMat);
  oSkull.scale.setScalar(1.04);
  oHead.add(oSkull);
  const oMuzzle = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), oMat);
  oMuzzle.position.set(0.2, -0.04, 0.08);
  oMuzzle.scale.set(1.35, 0.94, 0.89);
  oHead.add(oMuzzle);
  const oNose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), oMat);
  oNose.position.set(0.34, -0.06, 0.12);
  oNose.scale.setScalar(1.04);
  oHead.add(oNose);
  const oEarGeo = new THREE.CapsuleGeometry(0.06, 0.22, 4, 8);
  for (const [z, rx] of [
    [-0.14, -0.2],
    [0.14, 0.2],
  ] as const) {
    const oEar = new THREE.Mesh(oEarGeo, oMat);
    oEar.position.set(-0.08, -0.02, z);
    oEar.rotation.set(rx, 0, 0.3);
    oEar.scale.setScalar(1.04);
    oHead.add(oEar);
  }
  outline.add(oHead);

  // Legs outlines.
  const oLegGeo = new THREE.CapsuleGeometry(0.065, 0.38, 4, 8);
  for (const [x, z] of [
    [0.36, -0.12],
    [0.36, 0.12],
    [-0.34, -0.12],
    [-0.34, 0.12],
  ]) {
    const oLeg = new THREE.Mesh(oLegGeo.clone(), oMat);
    oLeg.position.set(x!, 0.18, z!);
    oLeg.scale.setScalar(1.04);
    outline.add(oLeg);
  }

  // Tail outline.
  const oTail = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.3, 4, 8), oMat);
  oTail.position.set(-0.7, 0.48, 0.02);
  oTail.rotation.z = 0.6;
  oTail.scale.setScalar(1.04);
  outline.add(oTail);

  // Collar outline.
  const oCollar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 16), oMat);
  oCollar.position.set(0.44, 0.62, 0);
  oCollar.rotation.y = Math.PI / 2;
  oCollar.scale.setScalar(1.04);
  outline.add(oCollar);

  group.add(outline);
  return outline;
}

// ---------------------------------------------------------------------------
// Blink timer (idle state)
// ---------------------------------------------------------------------------

function createBlinker(): { update(dt: number): boolean } {
  let next = 2 + Math.random() * 3;
  let blinking = false,
    bt = 0;
  return {
    update(dt: number): boolean {
      if (blinking) {
        bt += dt;
        if (bt >= 0.15) {
          blinking = false;
          next = 2 + Math.random() * 3;
        }
        return blinking;
      }
      next -= dt;
      if (next <= 0) {
        blinking = true;
        bt = 0;
      }
      return blinking;
    },
  };
}

// ---------------------------------------------------------------------------
// Animation state configs
// ---------------------------------------------------------------------------

type StateName = 'idle' | 'sniff' | 'celebrate' | 'rest' | 'hop';

const STATES: Record<
  StateName,
  { y: number; sy: number; hp: number; ta: number; tongue: boolean }
> = {
  idle: { y: 0, sy: 1, hp: 0, ta: 0, tongue: false },
  sniff: { y: -0.02, sy: 0.98, hp: 0.5, ta: 0.3, tongue: false },
  celebrate: { y: -0.08, sy: 1.03, hp: -0.1, ta: 0.5, tongue: true },
  rest: { y: -0.12, sy: 0.85, hp: 0.15, ta: -0.2, tongue: false },
  hop: { y: -0.15, sy: 1.05, hp: -0.05, ta: 0.4, tongue: true },
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface TeemoResult {
  group: THREE.Group;
  play(name: StateName): void;
  update(dt: number): void;
  lookAt(x: number, y: number): void;
  setDark(dark: boolean): void;
  dispose(): void;
}

export interface CreateTeemoOpts {
  dark: boolean;
}

/**
 * Create a 3D Teemo (black Labrador) built from ~15 rounded primitives.
 *
 * Returns a group rooted at ground level (y=0 between his feet), about 1 unit
 * tall, facing right in a slight quarter turn.
 */
export function createTeemo(opts: CreateTeemoOpts): TeemoResult {
  const { dark = false } = opts;
  const group = new THREE.Group();

  // Build meshes.
  const m = buildBody(group);
  const outline = buildOutline(group);
  outline.visible = dark;
  const oHead = outline.getObjectByName('oHead') as THREE.Group;

  // Springs.
  const sBodyY = spring(0);
  const sBodySY = spring(1);
  const sHeadPitch = spring(0);
  const sTailAngle = spring(0);
  const sShadowOp = spring(dark ? 0.45 : 0.12);
  const sHeadYaw = spring(0);
  const sGroupBounce = spring(0, 400, 22);

  // Blinker for idle.
  const blinker = createBlinker();

  // State tracking.
  let curState: StateName = 'idle';
  let tgtState: StateName = 'idle';
  let blend = 1;

  // --- Play: blend to a named state ---
  function play(name: StateName): void {
    tgtState = name;
    blend = 0;
    const cfg = STATES[name];
    setTarget(sBodyY, cfg.y);
    setTarget(sBodySY, cfg.sy);
    setTarget(sHeadPitch, cfg.hp);
    setTarget(sTailAngle, cfg.ta);
    setTarget(sShadowOp, dark ? 0.45 : 0.12);
    setTarget(sGroupBounce, Math.max(0, -cfg.y));
    if (m.tongue) m.tongue.visible = cfg.tongue;
  }

  // --- Update: advance springs and apply ---
  function update(dt: number): void {
    dt = Math.min(dt, 0.05);

    // Blend to target state.
    if (blend < 1) {
      blend = Math.min(1, blend + dt * 2);
      const cur = STATES[curState],
        tgt = STATES[tgtState];
      // Interpolate spring values.
      const interp = (curVal: number, tgtVal: number) => {
        const v = curVal + (tgtVal - curVal) * blend;
        setTarget(sBodyY, v);
        sBodyY.value = v;
        sBodyY.velocity = 0;
        setTarget(sBodySY, cur.sy + (tgt.sy - cur.sy) * blend);
        sBodySY.value = sBodySY.target;
        sBodySY.velocity = 0;
        setTarget(sHeadPitch, cur.hp + (tgt.hp - cur.hp) * blend);
        sHeadPitch.value = sHeadPitch.target;
        sHeadPitch.velocity = 0;
        setTarget(sTailAngle, cur.ta + (tgt.ta - cur.ta) * blend);
        sTailAngle.value = sTailAngle.target;
        sTailAngle.velocity = 0;
      };
      interp(cur.y, tgt.y);
      if (blend >= 1) {
        curState = tgtState;
        // After blend, reset bounce target to 0 so the spring bounces back to ground.
        setTarget(sGroupBounce, 0);
      }
    }

    // Advance springs.
    updateSpring(sBodyY, dt);
    updateSpring(sBodySY, dt);
    updateSpring(sHeadPitch, dt);
    updateSpring(sTailAngle, dt);
    updateSpring(sShadowOp, dt);
    updateSpring(sHeadYaw, dt);
    updateSpring(sGroupBounce, dt);

    // Apply body.
    (m.body as THREE.Mesh).position.y = 0.4 + sBodyY.value;
    group.position.y = sGroupBounce.value;
    (m.chest as THREE.Mesh).position.y = 0.45 + sBodyY.value;
    (m.chest as THREE.Mesh).scale.y = sBodySY.value;

    // Apply head.
    const head = m.head as THREE.Group;
    head.position.y = 0.72 + sBodyY.value;
    head.rotation.x = sHeadPitch.value;
    head.rotation.y = -0.25 + sHeadYaw.value;

    // Apply tail.
    const tail = m.tail as THREE.Group;
    tail.position.y = 0.48 + sBodyY.value;
    tail.rotation.z = sTailAngle.value;

    // Shadow.
    const shadow = m.shadow as THREE.Mesh;
    (shadow.material as THREE.MeshBasicMaterial).opacity = sShadowOp.value;
    const ss = 1 - Math.max(0, -sBodyY.value) * 0.3;
    shadow.scale.set(ss, ss, 1);

    // Blink (idle only).
    if (curState === 'idle') {
      const blinking = blinker.update(dt);
      const eyes = m.eyes as THREE.Group;
      if (eyes && eyes.children[0] instanceof THREE.Mesh) {
        (eyes.children[0] as THREE.Mesh).scale.y = blinking ? 0.1 : 1;
      }
    }

    // Idle animations: breathing + tail wag.
    if (curState === 'idle' && blend >= 1) {
      const t = performance.now() / 1000;
      const breath = Math.sin(t * 1.5) * 0.008;
      (m.body as THREE.Mesh).position.y = 0.4 + breath;
      (m.chest as THREE.Mesh).position.y = 0.45 + breath;
      (m.tail as THREE.Group).rotation.z = Math.sin(t * 3) * 0.08;
    }

    // Sniff: head bobs, tail wags.
    if (curState === 'sniff' && blend >= 1) {
      const t = performance.now() / 1000;
      (head as THREE.Group).rotation.x = 0.5 + Math.sin(t * 4) * 0.05;
      (tail as THREE.Group).rotation.z = 0.3 + Math.sin(t * 5) * 0.1;
    }

    // Celebrate: fast tail thump.
    if (curState === 'celebrate' && blend >= 1) {
      const t = performance.now() / 1000;
      (tail as THREE.Group).rotation.z = Math.sin(t * 12) * 0.15;
    }

    // Rest: slow breathing.
    if (curState === 'rest' && blend >= 1) {
      const t = performance.now() / 1000;
      const breath = Math.sin(t * 1.2) * 0.005;
      (m.body as THREE.Mesh).position.y = 0.4 + STATES.rest.y + breath;
    }

    // The outline's head follows the head, after every state has moved it.
    oHead.position.copy(head.position);
    oHead.rotation.copy(head.rotation);
  }

  // --- Look at: turn head towards pointer (clamped 25 degrees). ---
  function lookAt(x: number, y: number): void {
    void y; // reserved: the head only turns sideways for now
    const cx = Math.max(-25, Math.min(25, x * 25));
    setTarget(sHeadYaw, (cx / 25) * 0.3);
  }

  // --- Dark mode toggle. ---
  function setDark(isDark: boolean): void {
    outline.visible = isDark;
    const shadow = m.shadow as THREE.Mesh;
    if (shadow.material instanceof THREE.MeshBasicMaterial) {
      shadow.material.opacity = isDark ? 0.45 : 0.12;
    }
  }

  // --- Dispose: release geometries, materials, textures. ---
  function dispose(): void {
    group.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Mesh) {
        (child as THREE.Mesh).geometry.dispose();
        const mat = (child as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat instanceof THREE.Material) mat.dispose();
      }
    });
    if (_gradientMap) {
      _gradientMap.dispose();
      _gradientMap = null;
    }
  }

  return { group, play, update, lookAt, setDark, dispose };
}
