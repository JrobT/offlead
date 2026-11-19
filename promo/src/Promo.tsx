// Offlead's 30-second promo (tasks/promo-video-prompt.md). 1080 × 1920, 60 fps, 124 BPM.
// Every screen is a real app render; every line is the app's or the store listing's own copy.
import type { ReactNode } from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import {
  Caption,
  Chip,
  Fonts,
  MapView,
  Phone,
  PHONE_H,
  PHONE_W,
  Ripple,
  Teemo,
  usePark,
  useSpring,
  useTween,
  Words,
  type Park,
} from './parts';
import { beatFrame as B, C, CUE, FONT_BODY, FONT_DISPLAY, SPRING } from './theme';

/** A scene that is on screen between two frames and leaves in 12 frames (exits are quick, DESIGN.md §5). */
function Scene({ from, to, children }: { from: number; to: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  if (frame < from || frame >= to + 12) return null;
  const out = interpolate(frame, [to, to + 12], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return <AbsoluteFill style={{ opacity: out }}>{children}</AbsoluteFill>;
}

// ---- 1. Hook (beats 0–8) ----------------------------------------------------------------------

function Hook({ park }: { park: Park }) {
  const frame = useCurrentFrame();
  const push = interpolate(frame, [0, B(CUE.app)], [0.62, 0.68]);
  const tapped = frame >= B(CUE.tap40);
  return (
    <>
      <AbsoluteFill style={{ opacity: 0.55, filter: 'blur(2px)' }}>
        <MapView park={park} routes={[]} view={{ cx: 1580, cy: 900, scale: push }} />
      </AbsoluteFill>
      {/* beat 0 (frame 0): the hook */}
      <div style={{ position: 'absolute', top: 560, left: 80, right: 80 }}>
        <Words text="Morning! How long have you got?" start={4} size={124} />
      </div>
      {/* beats 4, 5, 6: the chips pop in, one a beat; beat 7: 40 min is tapped */}
      <div
        style={{
          position: 'absolute',
          top: 1080,
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
          gap: 28,
        }}
      >
        <Chip start={B(CUE.chip20)} size={50}>
          20 min
        </Chip>
        <div style={{ position: 'relative' }}>
          <Chip start={B(CUE.chip40)} size={50} selected={tapped}>
            40 min
          </Chip>
          <Ripple at={B(CUE.tap40)} x={120} y={50} />
        </div>
        <Chip start={B(CUE.chip60)} size={50}>
          60 min
        </Chip>
      </div>
    </>
  );
}

// ---- 2. The app (beats 8–22) ------------------------------------------------------------------

function AppReveal() {
  const tilt = useSpring(B(CUE.app), SPRING.enter);
  const frame = useCurrentFrame();
  const float = Math.sin((frame - B(CUE.app)) / 60) * 6;
  const teemoIn = useSpring(B(CUE.teemo), SPRING.teemo);
  return (
    <>
      <Caption
        title="Teemo's sniffing out loops near you…"
        start={B(CUE.sniff)}
        exitAt={B(CUE.toLoops) - 6}
      />
      <div style={{ position: 'absolute', inset: 0, perspective: 2400 }}>
        <Phone
          screens={[
            { src: 'dark/04-home.webp', from: 0 },
            { src: 'dark/05-loops.webp', from: B(CUE.toLoops) },
          ]}
          style={{
            left: (1080 - PHONE_W - 28) / 2,
            top: 560 + float,
            transform: `translateY(${(1 - tilt) * 260}px) rotateY(${(1 - tilt) * 14}deg)`,
            opacity: Math.min(1, tilt * 1.4),
          }}
        />
      </div>
      {/* beat 12: Teemo hops in beside the phone */}
      <div
        style={{
          position: 'absolute',
          left: 30,
          top: 1470,
          transform: `translateX(${(1 - teemoIn) * -320}px)`,
          opacity: Math.min(1, teemoIn * 2),
        }}
      >
        <Teemo size={300} hopAt={[B(CUE.teemo) + 4, B(CUE.teemo + 4)]} />
      </div>
    </>
  );
}

// ---- 3a. Three loops (beats 22–30) ------------------------------------------------------------

function Counter({
  to,
  decimals = 0,
  start,
  suffix,
}: {
  to: number;
  decimals?: number;
  start: number;
  suffix: string;
}) {
  const t = useTween(start, 40, 'expo');
  return (
    <span style={{ fontFamily: FONT_DISPLAY, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
      {(to * t).toFixed(decimals)}
      {suffix}
    </span>
  );
}

function Loops({ park }: { park: Park }) {
  const frame = useCurrentFrame();
  const phoneIn = useSpring(B(26), SPRING.enter);
  const scale = interpolate(frame, [B(CUE.loops), B(CUE.shuffle)], [0.98, 1.06]);
  return (
    <>
      {/* beat 22 (downbeat): the map, and the 40-minute loop draws itself */}
      <MapView
        park={park}
        routes={[{ loop: '40', drawAt: B(CUE.loops) + 6 }]}
        view={{ cx: 1585, cy: 930, scale }}
      />
      <Caption title="Three green loops that fit your time." start={B(CUE.loops)} />
      {/* beats 23–25: the first loop's own numbers (from the loops screen) */}
      <div
        style={{
          position: 'absolute',
          top: 1190,
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
          gap: 22,
          flexWrap: 'wrap',
          padding: '0 60px',
        }}
      >
        <Chip start={B(23)} size={46}>
          <Counter to={2.9} decimals={1} start={B(23)} suffix=" km" />
        </Chip>
        <Chip start={B(24)} size={46}>
          <Counter to={40} start={B(24)} suffix=" min" />
        </Chip>
        <Chip start={B(25)} size={46} color={C.primary}>
          <Counter to={84} start={B(25)} suffix="% green" />
        </Chip>
        <Chip start={B(25) + 14} size={42} color={C.accent}>
          Off-lead likely
          <span
            style={{
              color: C.textMuted,
              background: C.primarySoft,
              borderRadius: 999,
              padding: '6px 16px',
              fontSize: 34,
            }}
          >
            Estimate
          </span>
        </Chip>
      </div>
      {/* beat 26: the real loops screen rises */}
      <Phone
        screens={[{ src: 'dark/05-loops.webp', from: 0 }]}
        style={{
          left: (1080 - PHONE_W - 28) / 2,
          top: 1920 - PHONE_H * 0.36,
          transform: `translateY(${(1 - phoneIn) * 600}px)`,
        }}
      />
    </>
  );
}

// ---- 3b. New paths (beats 30–36) ---------------------------------------------------------------

function Shuffle({ park }: { park: Park }) {
  const frame = useCurrentFrame();
  const scale = interpolate(frame, [B(CUE.shuffle), B(CUE.pocket)], [1.06, 0.9]);
  const btn = useSpring(B(CUE.shuffle), SPRING.enter);
  return (
    <>
      <MapView
        park={park}
        routes={[
          { loop: '40', drawAt: -200, fadeAt: B(31) },
          { loop: '60', drawAt: B(31) + 8 },
        ]}
        view={{ cx: 1585, cy: 930, scale }}
      />
      <Caption
        title="New paths, new smells."
        line="Loops you walked this week drop down the list."
        start={B(CUE.shuffle)}
      />
      {/* beat 31: Shuffle is tapped, and a different loop draws */}
      <div
        style={{
          position: 'absolute',
          top: 1560,
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            transform: `translateY(${(1 - btn) * 200}px)`,
            opacity: btn,
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 18,
              padding: '30px 64px',
              borderRadius: 999,
              background: C.primarySoft,
              color: C.primary,
              fontFamily: FONT_BODY,
              fontWeight: 600,
              fontSize: 50,
            }}
          >
            <svg
              width="50"
              height="50"
              viewBox="0 0 256 256"
              fill="none"
              stroke="currentColor"
              strokeWidth="16"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M32 72h32c40 0 56 112 96 112h48M184 160l24 24-24 24M32 184h32c14 0 26-14 36-32M184 48l24 24-24 24M208 72h-48c-14 0-26 14-36 32" />
            </svg>
            Shuffle
          </div>
          <Ripple at={B(31)} x={200} y={56} />
        </div>
      </div>
    </>
  );
}

// ---- 3c. Pocket it (beats 36–42) ---------------------------------------------------------------

function Pocket() {
  const frame = useCurrentFrame();
  const enter = useSpring(B(CUE.pocket), SPRING.enter);
  const dim = interpolate(frame, [B(38), B(39)], [0, 0.9], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const sink = interpolate(frame, [B(38), B(CUE.done)], [0, 120], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pulse = (frame - B(39)) / 40;
  return (
    <>
      <Caption
        title="Pocket the phone."
        line="It keeps recording with the screen off."
        start={B(CUE.pocket)}
      />
      <Phone
        screens={[{ src: 'dark/07-walking.webp', from: 0 }]}
        dim={dim}
        style={{
          left: (1080 - PHONE_W - 28) / 2,
          top: 640 + sink,
          transform: `translateY(${(1 - enter) * 400}px) rotateX(${(sink / 120) * 8}deg)`,
        }}
      >
        {dim > 0.5 ? (
          <div
            style={{
              position: 'absolute',
              left: PHONE_W / 2 - 60,
              top: PHONE_H / 2 - 60,
              width: 120,
              height: 120,
            }}
          >
            {[0, 0.5].map((o) => {
              const p = (pulse + o) % 1;
              return (
                <div
                  key={o}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '50%',
                    border: `5px solid ${C.route}`,
                    transform: `scale(${0.3 + p})`,
                    opacity: (1 - p) * 0.8,
                  }}
                />
              );
            })}
            <div
              style={{
                position: 'absolute',
                left: 44,
                top: 44,
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: C.route,
              }}
            />
          </div>
        ) : null}
      </Phone>
    </>
  );
}

// ---- 3d. Walk done, share (beats 42–48) -------------------------------------------------------

function Done() {
  const enter = useSpring(B(CUE.done), SPRING.enter);
  return (
    <>
      <Caption
        title="Walk done."
        line="41 minutes, 2.8 km, and one very happy dog."
        start={B(CUE.done)}
        exitAt={B(CUE.share) - 4}
      />
      <Caption title="Share the walk, not your street." start={B(CUE.share) + 6} />
      <Phone
        screens={[
          { src: 'dark/08-summary.webp', from: 0 },
          { src: 'dark/11-share.webp', from: B(CUE.share) },
        ]}
        style={{
          left: (1080 - PHONE_W - 28) / 2,
          top: 640,
          transform: `scale(${0.92 + enter * 0.08})`,
          opacity: enter,
        }}
      />
    </>
  );
}

// ---- 4. Call to action (beats 48–62) ----------------------------------------------------------

const CASCADE = [
  { src: 'dark/04-home.webp', x: -330, r: -8 },
  { src: 'dark/05-loops.webp', x: -110, r: -3 },
  { src: 'dark/08-summary.webp', x: 110, r: 3 },
  { src: 'light/10-stats.webp', x: 330, r: 8 },
];

function Finale() {
  const frame = useCurrentFrame();
  const pull = useSpring(B(CUE.cta), SPRING.enter);
  const part = useSpring(B(CUE.logo), SPRING.enter);
  const logo = useSpring(B(CUE.logo) + 6, SPRING.enter);
  const cta = useSpring(B(CUE.logo) + 24, SPRING.pop);
  const push = interpolate(frame, [B(CUE.logo), B(CUE.end)], [1, 1.02]);
  return (
    <AbsoluteFill style={{ transform: `scale(${push})` }}>
      {/* beat 48 (downbeat): the camera pulls back into four real screens */}
      {CASCADE.map((p, i) => {
        const float = Math.sin((frame + i * 37) / 50) * 10;
        const s = 0.62 + (1 - pull) * 0.38;
        return (
          <Phone
            key={p.src}
            screens={[{ src: p.src, from: 0 }]}
            style={{
              left: (1080 - PHONE_W - 28) / 2,
              top: (1920 - PHONE_H - 28) / 2,
              transform: `translate(${p.x * 1.25 * pull + part * p.x * 1.2}px, ${float + part * 1100}px) rotate(${p.r * pull}deg) scale(${s})`,
              opacity: (i === 1 || i === 2 ? 1 : pull) * (1 - part),
              zIndex: i === 1 || i === 2 ? 2 : 1,
            }}
          />
        );
      })}
      {/* beat 52: the screens part, and the logo settles */}
      <div
        style={{
          position: 'absolute',
          top: 520,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          transform: `translateY(${(1 - logo) * 60}px)`,
          opacity: logo,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 26 }}>
          <Img src={staticFile('icon.png')} style={{ width: 170, height: 170, borderRadius: 40 }} />
          <Teemo size={190} hopAt={[B(CUE.hop)]} style={{ marginBottom: -6 }} />
        </div>
        <div
          style={{
            fontFamily: FONT_DISPLAY,
            fontWeight: 900,
            fontSize: 150,
            color: C.text,
            letterSpacing: '-0.02em',
            marginTop: 30,
          }}
        >
          Offlead
        </div>
      </div>
      <div style={{ position: 'absolute', top: 960, left: 90, right: 90 }}>
        <Words text="Dog walks that fit the time you have." start={B(CUE.logo) + 14} size={76} />
      </div>
      <div
        style={{
          position: 'absolute',
          top: 1230,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 34,
          transform: `scale(${0.85 + cta * 0.15})`,
          opacity: Math.min(1, cta * 1.4),
        }}
      >
        {/* Google's official badge, unmodified (it carries its own clear space). */}
        <Img src={staticFile('google-play-badge.png')} style={{ height: 190 }} />
        <div
          style={{
            fontFamily: FONT_BODY,
            fontWeight: 500,
            fontSize: 36,
            color: C.textMuted,
            textAlign: 'center',
            lineHeight: 1.5,
          }}
        >
          Free to download · No accounts, no ads
          <br />
          Offlead Unlock £4.99 once
        </div>
      </div>
    </AbsoluteFill>
  );
}

// ---- Sound ------------------------------------------------------------------------------------

/** Sound effects on the beat grid (generated by scripts/audio.mjs, original, no samples). */
const SFX: { src: string; at: number; volume: number }[] = [
  { src: 'audio/pop.wav', at: B(CUE.chip20), volume: 0.35 },
  { src: 'audio/pop.wav', at: B(CUE.chip40), volume: 0.35 },
  { src: 'audio/pop.wav', at: B(CUE.chip60), volume: 0.35 },
  { src: 'audio/paw-tap.wav', at: B(CUE.tap40), volume: 0.5 },
  { src: 'audio/leaf-swish.wav', at: B(CUE.app) - 8, volume: 0.35 },
  { src: 'audio/pop.wav', at: B(CUE.teemo) + 4, volume: 0.3 },
  { src: 'audio/leaf-swish.wav', at: B(CUE.loops) - 8, volume: 0.35 },
  { src: 'audio/pop.wav', at: B(23), volume: 0.25 },
  { src: 'audio/pop.wav', at: B(24), volume: 0.25 },
  { src: 'audio/pop.wav', at: B(25), volume: 0.25 },
  { src: 'audio/paw-tap.wav', at: B(31), volume: 0.5 },
  { src: 'audio/leaf-swish.wav', at: B(CUE.pocket) - 8, volume: 0.35 },
  { src: 'audio/chime.wav', at: B(CUE.done), volume: 0.45 },
  { src: 'audio/leaf-swish.wav', at: B(CUE.share) - 4, volume: 0.3 },
  { src: 'audio/leaf-swish.wav', at: B(CUE.cta) - 8, volume: 0.4 },
  { src: 'audio/pop.wav', at: B(CUE.logo) + 24, volume: 0.35 },
];

export function Promo() {
  const park = usePark();
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <Fonts />
      {park ? (
        <>
          <Scene from={0} to={B(CUE.app)}>
            <Hook park={park} />
          </Scene>
          <Scene from={B(CUE.app)} to={B(CUE.loops)}>
            <AppReveal />
          </Scene>
          <Scene from={B(CUE.loops)} to={B(CUE.shuffle)}>
            <Loops park={park} />
          </Scene>
          <Scene from={B(CUE.shuffle)} to={B(CUE.pocket)}>
            <Shuffle park={park} />
          </Scene>
          <Scene from={B(CUE.pocket)} to={B(CUE.done)}>
            <Pocket />
          </Scene>
          <Scene from={B(CUE.done)} to={B(CUE.cta)}>
            <Done />
          </Scene>
          <Scene from={B(CUE.cta)} to={B(CUE.end) + 60}>
            <Finale />
          </Scene>
        </>
      ) : null}
      <Audio src={staticFile('audio/music.wav')} volume={0.8} />
      {SFX.map((s, i) => (
        <Sequence key={i} from={s.at}>
          <Audio src={staticFile(s.src)} volume={s.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
