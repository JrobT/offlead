// node shoot.mjs <outdir> <name> <width> <height> <query> [full|hero|scroll:<y>]...
const { chromium } = await import(new URL('../../../../apps/web/node_modules/@playwright/test/index.mjs', import.meta.url).href);
const [out, name, w, h, q, ...modes] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const mobile = Number(w) < 600;
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile, isMobile: mobile });
p.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
await p.goto(`http://localhost:5190/mockup/index.html?shots&${q}`);
await p.evaluate(() => document.fonts.ready);
await p.waitForSelector('.hero.live');
await p.waitForTimeout(2800);
for (const mode of modes.length ? modes : ['hero']) {
  if (mode === 'full') { await p.screenshot({ path: `${out}/${name}-full.png`, fullPage: true }); continue; }
  if (mode.startsWith('scroll:')) {
    const [, sel, extra] = mode.split(':');
    await p.evaluate(([s, e]) => { const el = document.querySelector(s); scrollTo({ top: el.getBoundingClientRect().top + scrollY + Number(e || 0), behavior: 'instant' }); }, [sel, extra]);
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${out}/${name}-${sel.replace(/\W/g, '')}${extra ? '-' + extra : ''}.png` });
    continue;
  }
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/${name}-hero.png` });
}
await b.close();
