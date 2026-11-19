// Synthesises the promo's music and sound effects into public/audio/ (git-ignored): original,
// no samples, so the video has no third-party music rights and YouTube ads can stay off.
// 124 BPM, D major (Dmaj9, Bm7, Gmaj7, A6, one bar each). Beats 0–8: pad and plucks only;
// from beat 8 (the first cut) a soft lo-fi kit and bass; beat 48 a swell; beat 52 the final
// chord; fade out by 30 s.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 48000;
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/audio');
mkdirSync(out, { recursive: true });

const BPM = 124;
const BEAT = 60 / BPM;
const DURATION = 30;

/** A stereo buffer of `seconds`. */
const buffer = (seconds) => [
  new Float32Array(Math.ceil(seconds * SR)),
  new Float32Array(Math.ceil(seconds * SR)),
];

let seed = 7;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const noise = () => rand() * 2 - 1;
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

function add(buf, start, samples, pan = 0, gain = 1) {
  const i0 = Math.round(start * SR);
  const l = Math.cos(((pan + 1) * Math.PI) / 4) * gain;
  const r = Math.sin(((pan + 1) * Math.PI) / 4) * gain;
  for (let i = 0; i < samples.length; i++) {
    const j = i0 + i;
    if (j < 0 || j >= buf[0].length) continue;
    buf[0][j] += samples[i] * l;
    buf[1][j] += samples[i] * r;
  }
}

// ---- Voices --------------------------------------------------------------------------------

function kick() {
  const n = Math.round(0.4 * SR);
  const s = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 45 + 75 * Math.exp(-t * 30);
    ph += (2 * Math.PI * f) / SR;
    s[i] = Math.sin(ph) * Math.exp(-t * 9) * 0.9;
  }
  return s;
}

function clap() {
  const n = Math.round(0.25 * SR);
  const s = new Float32Array(n);
  let lp = 0;
  let lp2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    // three quick bursts, then a tail: hands, not a snare
    const env =
      [0, 0.012, 0.024].reduce((a, o) => a + (t >= o ? Math.exp(-(t - o) * 180) : 0), 0) * 0.5 +
      Math.exp(-t * 22) * 0.5;
    const x = noise();
    lp += 0.35 * (x - lp);
    lp2 += 0.06 * (lp - lp2);
    s[i] = (lp - lp2) * env * 0.9;
  }
  return s;
}

function hat(open = false) {
  const n = Math.round((open ? 0.18 : 0.05) * SR);
  const s = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const x = noise();
    lp += 0.5 * (x - lp);
    s[i] = (x - lp) * Math.exp(-t * (open ? 22 : 70)) * 0.35;
  }
  return s;
}

/** Karplus–Strong: a soft nylon-ish pluck. */
function pluck(freq, seconds = 1.2, bright = 0.5) {
  const n = Math.round(seconds * SR);
  const s = new Float32Array(n);
  const p = Math.max(2, Math.round(SR / freq));
  const line = new Float32Array(p);
  for (let i = 0; i < p; i++) line[i] = noise() * 0.5;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const k = i % p;
    const v = line[k];
    const avg = 0.5 * (v + prev) * (0.993 + bright * 0.004);
    prev = v;
    line[k] = avg;
    s[i] = v * Math.min(1, i / 60);
  }
  return s;
}

function pad(notes, seconds) {
  const n = Math.round(seconds * SR);
  const s = new Float32Array(n);
  const att = 0.35;
  const rel = 0.6;
  for (const note of notes) {
    const f = midi(note);
    for (const det of [-0.12, 0.12]) {
      const ff = f * 2 ** (det / 12);
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        const env = Math.min(1, t / att) * Math.min(1, (seconds - t) / rel);
        // triangle-ish: fundamental and a soft third harmonic
        const x = Math.sin(2 * Math.PI * ff * t) + 0.12 * Math.sin(2 * Math.PI * ff * 3 * t);
        s[i] += x * env * 0.045;
      }
    }
  }
  // gentle low-pass for warmth
  let lp = 0;
  for (let i = 0; i < n; i++) {
    lp += 0.18 * (s[i] - lp);
    s[i] = lp;
  }
  return s;
}

function bass(freq, seconds) {
  const n = Math.round(seconds * SR);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.01) * Math.exp(-t * 3.2);
    s[i] =
      (Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t)) * env * 0.42;
  }
  return s;
}

function riser(seconds) {
  const n = Math.round(seconds * SR);
  const s = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = t / seconds;
    lp += (0.01 + k * 0.25) * (noise() - lp);
    s[i] = lp * k * k * 0.5;
  }
  return s;
}

// ---- The track -----------------------------------------------------------------------------

// Dmaj9, Bm7, Gmaj7, A6 (midi notes), one bar each.
const CHORDS = [
  { root: 38, notes: [62, 66, 69, 73, 76] },
  { root: 35, notes: [59, 62, 66, 69, 74] },
  { root: 31, notes: [55, 59, 62, 66, 71] },
  { root: 33, notes: [57, 61, 64, 66, 69] },
];

const music = buffer(DURATION);
const bar = 4 * BEAT;
const bars = Math.ceil(62 / 4);
const k = kick();
const cl = clap();
const hc = hat(false);
const ho = hat(true);

for (let b = 0; b < bars; b++) {
  const t0 = b * bar;
  const beat0 = b * 4;
  const chord = CHORDS[b % 4];
  const last = beat0 >= 52;
  // pad: every bar; the last chord rings to the end
  add(music, t0, pad(chord.notes, last ? DURATION - t0 : bar + 0.4), 0, beat0 >= 48 ? 1.25 : 1);
  if (last) break;
  // plucked arpeggio in 8ths, up and down the chord, gently panned
  const arp = [0, 2, 4, 3, 1, 3, 4, 2];
  for (let e = 0; e < 8; e++) {
    const note = chord.notes[arp[e]] + 12 * (e % 4 === 3 ? 1 : 0);
    const swing = e % 2 ? BEAT * 0.06 : 0;
    add(
      music,
      t0 + e * (BEAT / 2) + swing,
      pluck(midi(note), 1.0, 0.4),
      e % 2 ? 0.35 : -0.35,
      0.33,
    );
  }
  // shaker-ish hats from beat 4
  if (beat0 + 4 > 4) {
    for (let e = 0; e < 8; e++) {
      const at = beat0 + e / 2;
      if (at < 4) continue;
      add(
        music,
        t0 + e * (BEAT / 2) + (e % 2 ? BEAT * 0.06 : 0),
        e === 7 ? ho : hc,
        0.25,
        at < 8 ? 0.5 : 0.8,
      );
    }
  }
  // the kit and bass from beat 8 (the first cut)
  if (beat0 >= 8) {
    for (const kb of [0, 2, 2.5]) add(music, t0 + kb * BEAT, k, 0, 0.85);
    for (const cb of [1, 3]) add(music, t0 + cb * BEAT, cl, -0.05, 0.6);
    for (const bb of [0, 1.5, 2, 3.5])
      add(music, t0 + bb * BEAT, bass(midi(chord.root + 12), BEAT * 1.2), 0, 0.8);
  }
}
// beat 44–48: a swell into the call to action
add(music, 44 * BEAT, riser(4 * BEAT), 0, 0.9);
// beat 52: the final hit
add(music, 52 * BEAT, k, 0, 1);
add(music, 52 * BEAT, cl, 0, 0.6);
add(music, 52 * BEAT, bass(midi(38 + 12), 3), 0, 0.9);

// Master: soft clip, fade the last 1.5 s, normalise to −1 dBFS.
const fadeFrom = (DURATION - 1.5) * SR;
let peak = 0;
for (const ch of music) {
  for (let i = 0; i < ch.length; i++) {
    let v = Math.tanh(ch[i] * 1.2);
    if (i > fadeFrom) v *= Math.max(0, 1 - (i - fadeFrom) / (1.5 * SR));
    ch[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
}
const norm = 0.89 / peak;
for (const ch of music) for (let i = 0; i < ch.length; i++) ch[i] *= norm;

// ---- Sound effects -------------------------------------------------------------------------

function sfx(seconds, fn) {
  const b = buffer(seconds);
  fn(b);
  return b;
}

const pop = sfx(0.15, (b) => {
  const s = new Float32Array(Math.round(0.15 * SR));
  let ph = 0;
  for (let i = 0; i < s.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (500 + 900 * Math.min(1, t / 0.05))) / SR;
    s[i] = Math.sin(ph) * Math.exp(-t * 38) * 0.8;
  }
  add(b, 0, s);
});

const pawTap = sfx(0.2, (b) => {
  const s = new Float32Array(Math.round(0.2 * SR));
  let lp = 0;
  for (let i = 0; i < s.length; i++) {
    const t = i / SR;
    lp += 0.2 * (noise() - lp);
    s[i] =
      (Math.sin(2 * Math.PI * 420 * t) * 0.7 + Math.sin(2 * Math.PI * 1260 * t) * 0.2) *
        Math.exp(-t * 45) +
      lp * Math.exp(-t * 300) * 0.6;
  }
  add(b, 0, s);
});

const swish = sfx(0.55, (b) => {
  for (const [pan, off] of [
    [-0.4, 0],
    [0.4, 0.02],
  ]) {
    const s = new Float32Array(Math.round(0.5 * SR));
    let lp = 0;
    let lp2 = 0;
    for (let i = 0; i < s.length; i++) {
      const t = i / SR;
      const k = t / 0.5;
      const cut = 0.02 + 0.3 * Math.sin(Math.PI * k);
      lp += cut * (noise() - lp);
      lp2 += 0.02 * (lp - lp2);
      s[i] = (lp - lp2) * Math.sin(Math.PI * k) ** 2 * 0.7;
    }
    add(b, off, s, pan);
  }
});

const chime = sfx(1.8, (b) => {
  for (const [note, at] of [
    [81, 0],
    [88, 0.13],
  ]) {
    const f = midi(note);
    const s = new Float32Array(Math.round(1.6 * SR));
    for (let i = 0; i < s.length; i++) {
      const t = i / SR;
      s[i] =
        (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 2.6) +
          0.35 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 6) +
          0.2 * Math.sin(2 * Math.PI * f * 5.4 * t) * Math.exp(-t * 11)) *
        Math.min(1, t / 0.004) *
        0.45;
    }
    add(b, at, s, note === 81 ? -0.2 : 0.2);
  }
});

// ---- WAV ----------------------------------------------------------------------------------

function wav(path, [l, r]) {
  const n = l.length;
  const data = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(l[i] * 32767))), i * 4);
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r[i] * 32767))), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(resolve(out, path), Buffer.concat([h, data]));
}

wav('music.wav', music);
wav('pop.wav', pop);
wav('paw-tap.wav', pawTap);
wav('leaf-swish.wav', swish);
wav('chime.wav', chime);
console.log('audio written to promo/public/audio');
