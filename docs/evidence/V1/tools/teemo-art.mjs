import { writeFileSync } from 'node:fs';
const art = await import(new URL('../../../../apps/web/scripts/icons/art.mjs', import.meta.url).href);
const out = new URL('../mockup/assets/', import.meta.url).pathname;
const size = 240;
const discNode = art.disc(120, 120, 112, '#86DCA8');
const bustNode = art.onCanvas(art.bust('full'), { cx: 120, cy: 120, r: 112 });
writeFileSync(out + 'teemo-disc.svg', art.svgDocument(size, [discNode, bustNode], { title: 'Teemo' }).replace(/<svg /, '<svg overflow="hidden" '));
writeFileSync(out + 'teemo-sitting.svg', art.svgDocument(120, [art.sitting()], { title: 'Teemo' }));
console.log('ok');
