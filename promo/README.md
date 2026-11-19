# Offlead promo video

A 30-second vertical promo (1080 × 1920, 60 fps, 124 BPM) made with [Remotion](https://www.remotion.dev/)
from the brief in `tasks/promo-video-prompt.md`. It is its own small pnpm workspace, so the app's
install and CI never pull Remotion in.

```sh
cd promo
pnpm install
pnpm studio   # preview and scrub in the browser
pnpm render   # out/offlead-promo.mp4
```

- `scripts/assets.mjs` copies the real app screens, Teemo, the icon, the Play badge, the fonts and the
  living map's data (`park.json`, `map-mask.webp`) from `apps/web/brand/assets/` into `public/`.
  Nothing on screen is a mock-up.
- `scripts/audio.mjs` synthesises the music and sound effects (original, no samples, so YouTube
  ads can stay off and there is no music licence to track). To use a real track instead, put a
  124 BPM file at `public/music/track.mp3` and point the `<Audio>` in `src/Promo.tsx` at it: every
  cue is on the beat grid in `src/theme.ts` (`beatFrame`, `CUE`).
- `src/theme.ts` holds the colours, springs and beat grid; `src/parts.tsx` the pieces; `src/Promo.tsx`
  the scenes.

Outputs in use (2026-11-19):

- `docs/play-assets/promo/offlead-promo-1080x1920.mp4`: the master, for YouTube (the Play listing's
  preview video must be a YouTube link: public or unlisted, ads off, embeddable).
- `apps/web/brand/assets/promo/offlead-promo-720.mp4` and `offlead-promo-poster.webp`: the site's
  copy (720 × 1280, 30 fps, about 1.9 MB) in the "See it in 30 seconds" section, with captions in
  `apps/web/brand/public/promo/offlead-promo.en.vtt`. Re-encode with:
  `ffmpeg -i out/offlead-promo.mp4 -vf scale=720:1280 -r 30 -c:v libx264 -crf 25 -preset slow -c:a aac -b:a 128k -movflags +faststart ../apps/web/brand/assets/promo/offlead-promo-720.mp4`
