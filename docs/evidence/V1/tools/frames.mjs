const { chromium } = await import(new URL('../../../../apps/web/node_modules/@playwright/test/index.mjs', import.meta.url).href);
const [out, ...combos] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
p.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
for (const c of combos) {
  const [frame, theme, font = 'figtree'] = c.split(':');
  await p.goto(`http://localhost:5190/mockup/play-frames.html?frame=${frame}&theme=${theme}&font=${font}`);
  await p.waitForSelector('body[data-ready]');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/0${frame}-${theme}${font === 'figtree' ? '' : '-' + font}.png` });
}
await b.close();
