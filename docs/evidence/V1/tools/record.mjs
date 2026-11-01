const { chromium } = await import(new URL('../../../../apps/web/node_modules/@playwright/test/index.mjs', import.meta.url).href);
const [dir, theme] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir, size: { width: 1280, height: 800 } } });
const p = await ctx.newPage();
await p.goto(`http://localhost:5190/mockup/index.html?theme=${theme}`);
await p.addStyleTag({ content: '.review{display:none!important}' });
await p.waitForSelector('.hero.live');
await p.mouse.move(900, 400);
await p.waitForTimeout(2600);
for (const [x, y] of [[980, 360], [1080, 460], [1160, 380]]) { await p.mouse.move(x, y, { steps: 25 }); }
await p.getByRole('button', { name: '60 min' }).click();
await p.waitForTimeout(2800);
await p.getByRole('button', { name: '20 min' }).click();
await p.waitForTimeout(2600);
await p.getByRole('button', { name: '40 min' }).click();
await p.waitForTimeout(2400);
for (let y = 0; y <= 1100; y += 40) { await p.mouse.wheel(0, 40); await p.waitForTimeout(30); }
await p.waitForTimeout(1400);
await ctx.close(); await b.close();
