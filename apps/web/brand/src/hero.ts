/**
 * The living map (DESIGN section 10): a full-screen WebGL2 fragment shader over a baked mask of
 * Clapham Common (R green, G water, B built), with the paths and the loop in SVG on top, both
 * placed by one metres-to-pixels transform. Loaded lazily, after the page has painted; no three.js.
 * The baked data comes from `pipeline/site-map/` (see its README).
 */
import maskUrl from '../assets/map-mask.webp';
import parkUrl from '../assets/park.json?url';
import teemoDiscUrl from '../assets/teemo-disc.svg';

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes, uMapSize, uOffset, uMouse;
uniform float uScale, uTime, uDark, uFade, uMouseOn, uTexel;
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return v; }

vec3 hex(float r, float g, float b) { return vec3(r, g, b) / 255.0; }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 m = uOffset + px / uScale;              // metres on the map
  vec2 uv = m / uMapSize;
  float inMap = smoothstep(0.0, 0.06, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y) * 1.8));

  // Soft greens and water (a small blur), crisp built texture.
  vec2 t = vec2(uTexel) / uMapSize;
  vec3 c = texture(uTex, uv).rgb * 0.36;
  c += (texture(uTex, uv + vec2(t.x, 0)).rgb + texture(uTex, uv - vec2(t.x, 0)).rgb +
        texture(uTex, uv + vec2(0, t.y)).rgb + texture(uTex, uv - vec2(0, t.y)).rgb) * 0.12;
  c += (texture(uTex, uv + 2.5 * t).rgb + texture(uTex, uv - 2.5 * t).rgb) * 0.08;
  float built = texture(uTex, uv).b * inMap;
  float green = c.r * inMap, water = c.g * inMap;
  float wood = smoothstep(0.75, 1.0, c.r) * inMap;

  vec3 bg    = mix(hex(255., 255., 255.), hex(12., 20., 16.), uDark);
  vec3 land  = mix(hex(244., 247., 242.), hex(19., 29., 24.), uDark);
  vec3 bld   = mix(hex(226., 230., 224.), hex(33., 45., 38.), uDark);
  vec3 park  = mix(hex(201., 228., 207.), hex(29., 56., 40.), uDark);
  vec3 woodC = mix(hex(179., 213., 188.), hex(37., 70., 51.), uDark);
  vec3 wat   = mix(hex(205., 226., 240.), hex(32., 58., 72.), uDark);
  vec3 ink   = mix(hex(20., 83., 45.), hex(134., 220., 168.), uDark);

  vec3 col = mix(land, bld, built * 0.75);
  col = mix(col, park, smoothstep(0.2, 0.6, green));
  col = mix(col, woodC, wood);
  col = mix(col, wat, smoothstep(0.25, 0.7, water));

  // Contours: a slow height field; every fifth line a little stronger.
  float h = fbm(m * 0.0019 + vec2(uTime * 0.004, -uTime * 0.003)) * 16.0;
  float fh = fract(h);
  float line = 1.0 - smoothstep(0.5, 1.5, min(fh, 1.0 - fh) / fwidth(h));
  float h5 = h / 5.0, f5 = fract(h5);
  float major = 1.0 - smoothstep(0.6, 2.0, min(f5, 1.0 - f5) / fwidth(h5));

  // The pointer lights the map near it.
  float glow = uMouseOn * exp(-pow(distance(px, uMouse) / 420.0, 2.0));
  float ca = (0.05 + 0.07 * green + 0.10 * glow) * (1.0 - water);
  col = mix(col, ink, line * ca + major * (ca * 0.9));
  col = mix(col, mix(col * 1.03 + 0.015, col + ink * 0.05, uDark), glow * 0.6);

  // Fades: the text side, the bottom edge, outside the map.
  vec2 q = px / uRes;
  float side = uFade < 0.5 ? smoothstep(0.26, 0.56, q.x)
             : uFade < 1.5 ? smoothstep(0.22, 0.48, q.y)
             : smoothstep(0.10, 0.62, length((q - vec2(0.5, 0.47)) * vec2(1.0, 1.3)));
  float keep = mix(0.10, 1.0, side) * smoothstep(1.0, 0.86, q.y) * mix(0.25, 1.0, inMap);
  col = mix(bg, col, keep);

  col += (hash(px + fract(uTime)) - 0.5) * 0.018;   // grain
  o = vec4(col, 1.0);
}`;

const SVGNS = 'http://www.w3.org/2000/svg';

export type LoopKey = '20' | '40' | '60';
type Pt = [number, number];
interface Park {
  width: number;
  height: number;
  paths: Pt[][];
  loops: Record<LoopKey, { pts: Pt[]; lengthM: number }>;
}

export interface LivingMapOptions {
  /** True while motion is off (the pause button, reduced motion, a slow device): one still frame. */
  paused?: () => boolean;
  frame?: 'hero' | 'finale';
  loop?: LoopKey;
  /** Force the theme; `null` follows the system. */
  dark?: boolean | null;
}

export interface LivingMap {
  /** Redraw the loop at this length (animated or at once). Returns its length in metres. */
  setLoop(key: LoopKey, animate?: boolean): number;
  /** The median frame gap is over budget: the page calls this to stop animating. */
  frameGaps(): number[];
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

const pathData = (pts: Pt[], close = false): string =>
  'M' + pts.map((p) => p.join(' ')).join('L') + (close ? 'Z' : '');

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load ${src}`));
    img.src = src;
  });
}

/** Returns null when WebGL2 is not there (the caller keeps the poster). */
export async function livingMap(
  section: HTMLElement,
  { paused = () => false, frame: mode = 'hero', loop = '40', dark = null }: LivingMapOptions = {},
): Promise<LivingMap | null> {
  const finale = mode === 'finale';
  const canvas = section.querySelector('canvas');
  const svg = section.querySelector<SVGSVGElement>('svg.map-lines');
  if (!canvas || !svg) return null;
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) return null;
  const [park, img] = await Promise.all([
    fetch(parkUrl).then((r) => r.json() as Promise<Park>),
    loadImage(maskUrl),
  ]);

  const prog = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, FRAG],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const U: Record<string, WebGLUniformLocation | null> = {};
  for (const n of [
    'uTex',
    'uRes',
    'uMapSize',
    'uOffset',
    'uMouse',
    'uScale',
    'uTime',
    'uDark',
    'uFade',
    'uMouseOn',
    'uTexel',
  ])
    U[n] = gl.getUniformLocation(prog, n);
  gl.uniform2f(U.uMapSize!, park.width, park.height);
  gl.uniform1f(U.uTexel!, 1.5);

  // SVG: the Common's paths, the loop, its start, the walker.
  const g = svgEl('g');
  svg.append(g);
  const paths = svgEl('path', { class: 'paths', d: park.paths.map((p) => pathData(p)).join('') });
  const glow = svgEl('path', { class: 'route-glow', pathLength: '1' });
  const casing = svgEl('path', { class: 'route-casing', pathLength: '1' });
  const route = svgEl('path', { class: 'route', pathLength: '1' });
  const start = svgEl('g', { class: 'start' });
  start.append(
    svgEl('circle', { class: 'pulse', r: '10' }),
    svgEl('circle', { class: 'dot', r: '6' }),
  );
  const walker = svgEl('g', { class: 'walker' });
  walker.append(
    svgEl('circle', { r: '19', class: 'walker-disc' }),
    svgEl('image', { href: teemoDiscUrl, x: '-17', y: '-17', width: '34', height: '34' }),
  );
  g.append(paths, glow, casing, route, start, walker);

  let view = { s: 1, ox: 0, oy: 0, dpr: 1 };
  let startAt: Pt = [0, 0];
  let lapStart = performance.now();

  function setLoop(key: LoopKey, animate = true): number {
    const { pts, lengthM } = park.loops[key];
    const dd = pathData(pts, true);
    for (const el of [glow, casing, route]) {
      el.setAttribute('d', dd);
      el.classList.remove('drawn');
      if (!animate) el.classList.add('instant');
      void el.getBoundingClientRect();
      el.classList.add('drawn');
      if (!animate) requestAnimationFrame(() => el.classList.remove('instant'));
    }
    startAt = pts[0] ?? [0, 0];
    lapStart = performance.now() + 2200;
    return lengthM;
  }

  function layout(): void {
    const w = section.clientWidth;
    const h = section.clientHeight;
    const desk = w >= 900;
    // The Common's paths, framed on the right on desktop and low on phones.
    const F = finale
      ? [700, 420, 2380, 1700]
      : desk
        ? [760, 470, 2330, 1640]
        : [960, 470, 2300, 1560];
    const T = finale
      ? [0, 0, w, h]
      : desk
        ? [w * 0.55, h * 0.1, w * 0.995, h * 0.95]
        : [w * 0.02, h * 0.44, w * 0.98, h * 0.9];
    const fit = finale ? Math.max : Math.min;
    const s = fit((T[2]! - T[0]!) / (F[2]! - F[0]!), (T[3]! - T[1]!) / (F[3]! - F[1]!));
    const cx = (T[0]! + T[2]!) / 2;
    const cy = (T[1]! + T[3]!) / 2;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    view = { s, ox: (F[0]! + F[2]!) / 2 - cx / s, oy: (F[1]! + F[3]!) / 2 - cy / s, dpr };
    canvas!.width = Math.round(w * dpr);
    canvas!.height = Math.round(h * dpr);
    gl!.viewport(0, 0, canvas!.width, canvas!.height);
    svg!.setAttribute('viewBox', `0 0 ${w} ${h}`);
    gl!.uniform2f(U.uRes!, canvas!.width, canvas!.height);
    gl!.uniform1f(U.uScale!, s * dpr);
    gl!.uniform1f(U.uFade!, finale ? 2 : desk ? 0 : 1);
  }

  let mouse: Pt = [0, 0];
  let mouseOn = 0;
  let target = 0;
  section.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = section.getBoundingClientRect();
    mouse = [(e.clientX - r.left) * view.dpr, (e.clientY - r.top) * view.dpr];
    target = 1;
  });
  section.addEventListener('pointerleave', () => (target = 0));

  // Pauses off screen and in a hidden tab.
  let visible = true;
  new IntersectionObserver(([e]) => (visible = e?.isIntersecting ?? true)).observe(section);
  const t0 = performance.now();
  let frozenAt = 0;
  let lastFrame = 0;
  const gaps: number[] = [];

  function draw(now: number): void {
    const still = paused();
    const t = still ? frozenAt : (frozenAt = (now - t0) / 1000);
    mouseOn += (target - mouseOn) * 0.06;
    // A very slow drift, and a little parallax as the hero scrolls away.
    const drift = still ? 0 : Math.sin(t / 14) * 6;
    const par = finale ? 0 : (Math.min(window.scrollY, section.clientHeight) * 0.25) / view.s;
    const ox = view.ox + drift;
    const oy = view.oy + par + (still ? 0 : Math.cos(t / 17) * 4);
    gl!.uniform2f(U.uOffset!, ox, oy);
    gl!.uniform2f(U.uMouse!, mouse[0], mouse[1]);
    gl!.uniform1f(U.uMouseOn!, mouseOn);
    gl!.uniform1f(U.uTime!, t);
    const isDark = dark ?? (finale || window.matchMedia('(prefers-color-scheme: dark)').matches);
    gl!.uniform1f(U.uDark!, isDark ? 1 : 0);
    gl!.uniform1i(U.uTex!, 0);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    g.setAttribute('transform', `matrix(${view.s} 0 0 ${view.s} ${-ox * view.s} ${-oy * view.s})`);
    start.setAttribute('transform', `translate(${startAt[0]} ${startAt[1]}) scale(${1 / view.s})`);
    // Teemo walks the loop, one lap a minute. Paused (or a still): he waits part-way round.
    const len = route.getTotalLength();
    if (len) {
      const f = still ? 0.62 : Math.max(0, ((now - lapStart) / 60000) % 1);
      const p = route.getPointAtLength(f * len);
      walker.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${1 / view.s})`);
    }
  }

  function tick(now: number): void {
    requestAnimationFrame(tick);
    if (!visible || document.hidden) {
      lastFrame = 0;
      return;
    }
    if (lastFrame && gaps.length < 60) gaps.push(now - lastFrame);
    lastFrame = now;
    draw(now);
  }

  layout();
  window.addEventListener('resize', () => {
    layout();
    draw(performance.now());
  });
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => draw(performance.now()));
  setLoop(loop, false);
  draw(performance.now());
  requestAnimationFrame(tick);
  section.classList.add('live');
  return { setLoop, frameGaps: () => gaps };
}
