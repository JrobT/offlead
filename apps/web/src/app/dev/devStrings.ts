// Copy for the dev pages. Kept out of src/strings.ts so that none of it is in
// the production bundle (production-build.test.ts checks).
export const devStrings = {
  indexTitle: 'Dev pages',
  indexIntro: 'Every file in src/dev becomes a page here. These are left out of production builds.',
  unknownTitle: 'No dev page with that name.',
} as const;
