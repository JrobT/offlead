/**
 * The PropaApps mark, drawn as data: the one place its shape lives. A redraw changes this file
 * and nothing else (the component, Settings, the legal pages and the static pages all read it).
 *
 * Shape (DESIGN.md section 6, "PropaApps mark"): a 24-unit rounded-square tile with a "P"
 * knocked out of it, then "PropaApps" in mixed case, 13.5 units tall in the capitals. Both are
 * outlines of Nunito at weight 700 (SIL OFL 1.1, the app's display font; "offlead" is 900),
 * turned into plain path data so the mark never waits on a font and renders the same on the
 * static pages without script. Drawn in `currentColor`: the place that uses it sets the colour
 * (always `text-muted`), so there is no colour in this file.
 *
 * To redraw: pin `wght` 700 on `src/assets/fonts/nunito-latin-wght-normal.woff2` (fontTools
 * `instancer`), write each glyph with `SVGPathPen` through `TransformPen`, cap height 13.5 units
 * (scale 13.5 / 705), +0.35 units between letters, the word 5 units right of the tile, the
 * tile's "P" 12.5 units tall and centred by its ink; round to 1 decimal.
 */
export const PROPAAPPS_MARK = {
  /** The accessible name, and the maker's name in the "made by" line. */
  name: 'PropaApps',
  /** The artboard: 24 units high, so 1 unit is 1 px at the 24 px size. */
  width: 131.4,
  height: 24,
  /** The tile, with the "P" knocked out (draw it with `fill-rule="evenodd"`). */
  tile:
    'M6 0H18A6 6 0 0 1 24 6V18A6 6 0 0 1 18 24H6A6 6 0 0 1 0 18V6A6 6 0 0 1 6 0ZM8.3 18.4' +
    'Q7.7 18.4 7.4 18.1Q7.1 17.8 7.1 17.2V6.9Q7.1 6.3 7.4 6Q7.7 5.7 8.3 5.7H12.6Q14.6 5.7 15.7 6.8' +
    'Q16.9 7.8 16.9 9.7Q16.9 11.5 15.7 12.5Q14.6 13.6 12.6 13.6H9.4V17.2Q9.4 17.8 9.1 18.1' +
    'Q8.8 18.4 8.3 18.4ZM9.4 11.8H12.2Q13.4 11.8 14 11.2Q14.7 10.7 14.7 9.7Q14.7 8.6 14 8.1' +
    'Q13.4 7.5 12.2 7.5H9.4Z',
  /** "PropaApps", the letters outlined and spaced, baseline at y 18.9. */
  word:
    'M31.7 18.9Q31.1 18.9 30.8 18.6Q30.5 18.2 30.5 17.6V6.5Q30.5 5.9 30.8 5.6Q31.1 5.2 31.7 5.2H36.3' +
    'Q38.6 5.2 39.8 6.4Q41 7.5 41 9.5Q41 11.5 39.8 12.6Q38.6 13.7 36.3 13.7H32.9V17.6' +
    'Q32.9 18.2 32.6 18.6Q32.3 18.9 31.7 18.9ZM32.9 11.8H36Q37.3 11.8 37.9 11.2Q38.6 10.6 38.6 9.5' +
    'Q38.6 8.3 37.9 7.8Q37.3 7.2 36 7.2H32.9ZM44.3 18.9Q43.7 18.9 43.4 18.6Q43.1 18.3 43.1 17.7V10.4' +
    'Q43.1 9.8 43.4 9.5Q43.7 9.2 44.2 9.2Q44.8 9.2 45.1 9.5Q45.4 9.8 45.4 10.4V11.6H45.2' +
    'Q45.5 10.5 46.3 9.9Q47.1 9.3 48.4 9.2Q48.8 9.2 49 9.4Q49.2 9.6 49.3 10.1Q49.3 10.6 49.1 10.9' +
    'Q48.8 11.2 48.3 11.3L47.9 11.3Q46.7 11.4 46.1 12Q45.5 12.6 45.5 13.7V17.7Q45.5 18.3 45.2 18.6' +
    'Q44.9 18.9 44.3 18.9ZM55.2 18.9Q53.8 18.9 52.7 18.3Q51.6 17.8 51 16.7Q50.4 15.6 50.4 14.1' +
    'Q50.4 12.9 50.8 12Q51.1 11.1 51.7 10.5Q52.4 9.9 53.2 9.5Q54.1 9.2 55.2 9.2Q56.7 9.2 57.7 9.8' +
    'Q58.8 10.4 59.4 11.5Q60 12.6 60 14.1Q60 15.2 59.7 16.1Q59.3 17 58.7 17.6Q58.1 18.3 57.2 18.6' +
    'Q56.3 18.9 55.2 18.9ZM55.2 17.1Q55.9 17.1 56.5 16.8Q57 16.4 57.3 15.8Q57.6 15.1 57.6 14.1' +
    'Q57.6 12.5 56.9 11.8Q56.3 11 55.2 11Q54.5 11 54 11.3Q53.4 11.7 53.1 12.4Q52.8 13 52.8 14.1' +
    'Q52.8 15.6 53.5 16.3Q54.1 17.1 55.2 17.1ZM63.5 22.4Q62.9 22.4 62.6 22Q62.3 21.7 62.3 21.1V10.4' +
    'Q62.3 9.8 62.6 9.5Q62.9 9.2 63.5 9.2Q64.1 9.2 64.4 9.5Q64.7 9.8 64.7 10.4V11.9L64.5 11.4' +
    'Q64.7 10.4 65.6 9.8Q66.5 9.2 67.7 9.2Q68.9 9.2 69.9 9.8Q70.8 10.4 71.3 11.5Q71.8 12.5 71.8 14.1' +
    'Q71.8 15.6 71.3 16.7Q70.8 17.8 69.9 18.3Q69 18.9 67.7 18.9Q66.5 18.9 65.7 18.4' +
    'Q64.8 17.8 64.5 16.8H64.7V21.1Q64.7 21.7 64.4 22Q64.1 22.4 63.5 22.4ZM67 17.1' +
    'Q67.8 17.1 68.3 16.8Q68.8 16.4 69.1 15.8Q69.4 15.1 69.4 14.1Q69.4 12.5 68.8 11.8Q68.1 11 67 11' +
    'Q66.3 11 65.8 11.3Q65.3 11.7 65 12.4Q64.7 13 64.7 14.1Q64.7 15.6 65.3 16.3Q66 17.1 67 17.1Z' +
    'M77.2 18.9Q76.2 18.9 75.4 18.5Q74.6 18.2 74.2 17.5Q73.7 16.8 73.7 16Q73.7 14.9 74.3 14.3' +
    'Q74.8 13.7 76 13.5Q77.2 13.2 79.2 13.2H80.2V14.6H79.3Q78.1 14.6 77.4 14.7Q76.7 14.8 76.4 15.1' +
    'Q76.1 15.4 76.1 15.9Q76.1 16.5 76.5 16.9Q77 17.3 77.7 17.3Q78.4 17.3 78.9 17Q79.3 16.7 79.6 16.2' +
    'Q79.9 15.7 79.9 15V12.8Q79.9 11.8 79.5 11.4Q79.1 11 78.1 11Q77.5 11 76.9 11.1' +
    'Q76.2 11.3 75.5 11.6Q75.2 11.8 74.9 11.7Q74.6 11.6 74.5 11.4Q74.3 11.1 74.3 10.8' +
    'Q74.3 10.6 74.5 10.3Q74.6 10 75 9.9Q75.9 9.5 76.7 9.3Q77.5 9.2 78.2 9.2Q79.5 9.2 80.4 9.6' +
    'Q81.3 10 81.8 10.9Q82.2 11.7 82.2 13.1V17.7Q82.2 18.3 81.9 18.6Q81.6 18.9 81.1 18.9' +
    'Q80.6 18.9 80.3 18.6Q80 18.3 80 17.7V16.8H80.1Q80 17.4 79.6 17.9Q79.2 18.4 78.6 18.7' +
    'Q78 18.9 77.2 18.9ZM85.3 18.9Q84.9 18.9 84.6 18.7Q84.3 18.5 84.3 18.1Q84.2 17.8 84.4 17.3' +
    'L89.5 6.1Q89.7 5.6 90.1 5.3Q90.4 5.1 90.9 5.1Q91.3 5.1 91.7 5.3Q92 5.6 92.3 6.1L97.4 17.3' +
    'Q97.6 17.8 97.5 18.1Q97.4 18.5 97.2 18.7Q96.9 18.9 96.5 18.9Q95.9 18.9 95.6 18.6' +
    'Q95.3 18.4 95.1 17.9L93.9 15L94.9 15.6H86.8L87.9 15L86.6 17.9Q86.4 18.4 86.1 18.7' +
    'Q85.8 18.9 85.3 18.9ZM90.8 7.9 88.2 14.3 87.7 13.7H94.1L93.6 14.3L90.9 7.9ZM100.8 22.4' +
    'Q100.2 22.4 99.9 22Q99.6 21.7 99.6 21.1V10.4Q99.6 9.8 99.9 9.5Q100.2 9.2 100.7 9.2' +
    'Q101.3 9.2 101.6 9.5Q101.9 9.8 101.9 10.4V11.9L101.7 11.4Q102 10.4 102.9 9.8Q103.8 9.2 105 9.2' +
    'Q106.2 9.2 107.1 9.8Q108.1 10.4 108.6 11.5Q109.1 12.5 109.1 14.1Q109.1 15.6 108.6 16.7' +
    'Q108.1 17.8 107.1 18.3Q106.2 18.9 105 18.9Q103.8 18.9 102.9 18.4Q102 17.8 101.7 16.8H102V21.1' +
    'Q102 21.7 101.7 22Q101.3 22.4 100.8 22.4ZM104.3 17.1Q105 17.1 105.6 16.8Q106.1 16.4 106.4 15.8' +
    'Q106.7 15.1 106.7 14.1Q106.7 12.5 106 11.8Q105.4 11 104.3 11Q103.6 11 103.1 11.3' +
    'Q102.5 11.7 102.2 12.4Q101.9 13 101.9 14.1Q101.9 15.6 102.6 16.3Q103.2 17.1 104.3 17.1Z' +
    'M112.6 22.4Q112 22.4 111.7 22Q111.4 21.7 111.4 21.1V10.4Q111.4 9.8 111.7 9.5Q112 9.2 112.6 9.2' +
    'Q113.2 9.2 113.5 9.5Q113.8 9.8 113.8 10.4V11.9L113.6 11.4Q113.8 10.4 114.7 9.8' +
    'Q115.6 9.2 116.8 9.2Q118 9.2 119 9.8Q119.9 10.4 120.4 11.5Q120.9 12.5 120.9 14.1' +
    'Q120.9 15.6 120.4 16.7Q119.9 17.8 119 18.3Q118.1 18.9 116.8 18.9Q115.6 18.9 114.8 18.4' +
    'Q113.9 17.8 113.6 16.8H113.8V21.1Q113.8 21.7 113.5 22Q113.2 22.4 112.6 22.4ZM116.1 17.1' +
    'Q116.9 17.1 117.4 16.8Q117.9 16.4 118.2 15.8Q118.5 15.1 118.5 14.1Q118.5 12.5 117.9 11.8' +
    'Q117.2 11 116.1 11Q115.4 11 114.9 11.3Q114.4 11.7 114.1 12.4Q113.8 13 113.8 14.1' +
    'Q113.8 15.6 114.4 16.3Q115.1 17.1 116.1 17.1ZM126.7 18.9Q125.9 18.9 124.9 18.8' +
    'Q124 18.6 123.3 18.2Q123 18 122.9 17.7Q122.7 17.5 122.8 17.2Q122.8 16.9 123 16.8' +
    'Q123.1 16.6 123.4 16.5Q123.6 16.5 123.9 16.6Q124.7 17 125.4 17.1Q126.1 17.3 126.7 17.3' +
    'Q127.6 17.3 128.1 16.9Q128.5 16.6 128.5 16.1Q128.5 15.7 128.2 15.4Q127.9 15.2 127.3 15.1' +
    'L125.4 14.7Q124.2 14.5 123.6 13.8Q123 13.2 123 12.2Q123 11.3 123.5 10.6Q124 9.9 124.9 9.6' +
    'Q125.8 9.2 127 9.2Q127.8 9.2 128.6 9.4Q129.3 9.6 130 9.9Q130.3 10.1 130.4 10.3' +
    'Q130.5 10.6 130.4 10.9Q130.4 11.1 130.2 11.3Q130 11.5 129.8 11.6Q129.5 11.6 129.2 11.5' +
    'Q128.6 11.1 128 11Q127.5 10.9 127 10.9Q126.1 10.9 125.6 11.2Q125.2 11.5 125.2 12.1' +
    'Q125.2 12.5 125.4 12.7Q125.7 13 126.2 13.1L128.2 13.5Q129.4 13.7 130 14.3Q130.7 14.9 130.7 16' +
    'Q130.7 17.4 129.6 18.1Q128.5 18.9 126.7 18.9Z',
} as const;

/** The sizes the mark is drawn at, in px at 100% text (it scales with the root font size). */
export const PROPAAPPS_SIZES = { sm: 16, md: 20, lg: 24, xl: 48 } as const;
export type PropaAppsSize = keyof typeof PROPAAPPS_SIZES;

/** The sentence the mark follows: "Offlead is made by" + the mark. */
export const MADE_BY = 'Offlead is made by';

/**
 * The mark as an inline SVG string, for the static pages built by vite.site.ts (no script runs
 * there, so the React component can't). `.propaapps` (site/site.css) sizes it in rem; the
 * width and height attributes are the 100% size, for anything that ignores the stylesheet.
 * Same shapes, name and attributes as `PropaAppsMark`; ui.test.tsx holds the two together.
 */
export function propaAppsMarkSvg(size: PropaAppsSize = 'md'): string {
  const h = PROPAAPPS_SIZES[size];
  const w = Math.round((h * PROPAAPPS_MARK.width) / PROPAAPPS_MARK.height);
  return (
    `<svg class="propaapps" viewBox="0 0 ${PROPAAPPS_MARK.width} ${PROPAAPPS_MARK.height}" width="${w}" height="${h}" ` +
    `fill="currentColor" role="img" aria-label="${PROPAAPPS_MARK.name}" focusable="false">` +
    `<path fill-rule="evenodd" d="${PROPAAPPS_MARK.tile}"/><path d="${PROPAAPPS_MARK.word}"/></svg>`
  );
}
