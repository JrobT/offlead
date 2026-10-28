# T25 (revised): Teemo as hand-made SVG with Motion

Teemo, the founder's black Labrador, drawn by the builder as SVG path data and
animated with Motion. It replaces the Rive plan (SPEC decision 50; Rive needs
editor-made art, and the founder asked for Teemo to be drawn for him). There
was no Rive dependency to remove.

- Drawing: `apps/web/src/ui/teemo/art.ts` (one source of path data)
- Component: `apps/web/src/ui/teemo/Teemo.tsx` (`pose`, `size`, `label`, `outline`)
- Canvas: `apps/web/src/ui/teemo/canvas.ts` (the share card draws the same paths with `Path2D`)
- Gallery: `/dev/teemo` (every pose at 120 and 48 px, the SVG sticker and the canvas sticker);
  `/dev/teemo?pose=celebrate&size=240` shows one pose large (tap to replay)
- Tokens: `--ol-teemo-*` in `apps/web/src/styles/tokens.css`

## Poses and where they are used

| Pose        | What moves                                                                                | Where                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `idle`      | two breaths, one wag, two blinks about 3 s apart; still by 5 s (WCAG 2.2.2)               | Home greeting (120 px)                                                                |
| `sniff`     | nose bobs (sniff, sniff, pause), tail wags; loops only while loading                      | Loops loading (96 px)                                                                 |
| `celebrate` | one hop that lands on `spring-teemo` (400 / 22), the shadow shrinks, the tail thumps; ~1.2 s | Walk summary (96 px); every share card and the Instagram sticker, outlined          |
| `rest`      | lying down, chin on his paws, two sleepy breaths                                          | Empty states: Walks, Stats (120 px)                                                   |
| `oops`      | the head tilts in on `spring-teemo`, worried brow, ears back                              | Loops error / no signal (96 px); not found, missing walk, missing summary (120 px)    |

Every use is decorative (`aria-hidden`), because the text beside him says the
same thing; `label` gives him `role="img"` and a name where that is not so.
Under reduced motion (`MotionConfig reducedMotion="user"`) each pose is a still.

## Screenshots

- Gallery, light and dark (120 px, 48 px, SVG sticker, canvas sticker per pose):
  [`gallery-light.png`](gallery-light.png), [`gallery-dark.png`](gallery-dark.png)
- Every pose large: [`poses-large-light.png`](poses-large-light.png),
  [`poses-large-dark.png`](poses-large-dark.png)
- Animation, all five poses: [`teemo-poses.gif`](teemo-poses.gif)
- In the app (412 px wide), light and dark: home
  ([light](app-home-light.png), [dark](app-home-dark.png)), Walks empty
  ([light](app-walks-empty-light.png), [dark](app-walks-empty-dark.png)), Stats empty
  ([light](app-stats-empty-light.png), [dark](app-stats-empty-dark.png)), not found
  ([light](app-not-found-light.png), [dark](app-not-found-dark.png))
- Share cards, all six (route, stats, Teemo-hero × graphic, photo):
  [`share-cards.png`](share-cards.png); the transparent sticker over grey:
  [`share-sticker.png`](share-sticker.png)

## Design choices

- **Shape language** (DESIGN.md §7, after Duolingo): about 20 rounded shapes
  per pose, nothing pointy, round geometric eyes with a catchlight, flat
  colour, a pill ground shadow, a quarter turn to the right. The head is about
  1.2× life size against the body so the face survives at 48 px.
- **Breed cues** (Kennel Club / UKC standards): broad skull with a defined
  stop, a deep square muzzle about as long as the skull, drop ears that hang
  close and are set back, a short-coupled body, and the thick, tapering otter
  tail (lying on the ground when he sits, up when he sniffs).
- **Black coat in both themes:** fur `#1B1E1C` with a one-step-darker
  `fur-deep` for the far legs and ear so limbs read as two; the coat's
  blue-grey sheen is tapered lens shapes (`sheen`), not lines, on the skull,
  back, thigh and ear. On dark, a 3 px `#CBD7CF` outline (a second, stroked
  copy of the silhouette behind him) keeps him from disappearing, per §7.
- **Brand:** pine collar (`#1F7A45`, lifted from `#14532D` so it reads on black
  fur) with a mint tag. It is left off where his head covers his neck (sniff,
  rest) rather than drawn as a stray green tuft.
- **Calm, not loud:** a closed smile at rest, one open-mouthed tongue only for
  the celebration, a small worried brow for errors (never alarm).

Iterations (scratch screenshots, not kept): v1 had a small head and thin
"wire" sheen lines and the near leg merged into the chest; v2 enlarged the
head (×1.2), made the sheen tapered shapes, moved the near foreleg ahead of the
chest, and lifted the tail tip; v3 removed the collar fragments on sniff and
rest.

## Performance

- No runtime: a pose is under 12 KB of markup (tested), and the Teemo code adds
  about 3.5 KB gzip to the app chunk (304,259 vs 300,705 bytes gzip, measured
  with `vite build` before and after).
- Only transforms on a few `<g>` groups animate; idle and rest stop by 5 s,
  celebrate and oops in about 1 s; only sniff loops, and only while loading.

## Tests

- `src/ui/teemo/Teemo.test.tsx` (22): every pose renders at the size asked;
  decorative by default, named with `label`; animates normally, still under
  reduced motion for every pose; outline token per mode; markup size; path data
  is plain (Path2D-safe); every pose has a face, sitting poses a collar; idle
  ends within 5 s with blinks ≥ 3 s apart; celebrate uses `spring-teemo` within
  `dur-celebrate`; only sniff loops; the canvas drawer outlines first, then the coat.
- `renderCard.test.ts`: small Teemo bottom-right on Route and Stats (x + size =
  990), large on Teemo-hero; drawn as paths, never an image.
- e2e, run once at the end (`PORT=5174 playwright test shell goal j1-find-loop j3-summary share-render`):
  178 listed, 168 passed, 10 skipped (the share goldens, skipped in every project; see below).
  `shell` now checks the dark-theme outline colour and the empty-state pose.

## Sources

Anatomy and pattern only; nothing traced or copied.

- [The Kennel Club: Labrador Retriever breed standard](https://thekennelclub.org.uk/breed-standards/gundog/retriever-labrador)
- [UKC: Labrador Retriever standard (PDF)](https://www.UKCDogs.com/docs/breeds/labrador-retriever.pdf)
- [Duolingo: shape language](https://blog.duolingo.com/shape-language-duolingos-art-style/) (already in SPEC §18)
- [Creative Bloq: recognisable characters through strong silhouettes](https://www.creativebloq.com/art/character-design/how-to-design-instantly-recognisable-characters-using-strong-silhouettes)

## Not done / follow-ups

- **Share goldens were not regenerated.** The golden tests in
  `e2e/share-render.spec.ts` run only in the `desktop-light` project, but since
  commit `0b67664` that project's `testMatch` (`shell|j1-find-loop`) no longer
  includes `share-render`, so they are skipped everywhere and
  `--project=desktop-light share-render` finds no tests. The committed PNGs
  still show the placeholder. After merge: add `share-render` to desktop-light's
  `testMatch` and run the "Update share goldens" workflow (ubuntu).
- DESIGN.md §7 lists "loops ready" and "milestones" as Teemo moments; no pose
  is wired there yet (the old Rive `point` state).
