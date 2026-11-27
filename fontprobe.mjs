import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
const b = await chromium.launch({ headless: true });
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
await p.goto('http://127.0.0.1:8860/danfo/flyer-danfo.html', { waitUntil: 'networkidle' });
const measure = () => p.evaluate(() => {
  const h = document.querySelector('.h');
  const r = h.getBoundingClientRect();
  const cs = getComputedStyle(h);
  return { textW: Math.round(r.width), right: Math.round(r.right), font: cs.fontFamily, size: cs.fontSize, docW: document.documentElement.scrollWidth };
});
console.log('without Anton', await measure());
const anton = (await readFile('rasterly-campaign/assets/fonts/anton-latin.woff2')).toString('base64');
const inter = (await readFile('rasterly-campaign/assets/fonts/archivo-latin.woff2')).toString('base64');
await p.addStyleTag({ content: `@font-face{font-family:Anton;src:url(data:font/woff2;base64,${anton}) format('woff2')}@font-face{font-family:Inter;src:url(data:font/woff2;base64,${inter}) format('woff2')}` });
await p.evaluate(() => document.fonts.ready);
console.log('with Anton', await measure());
await b.close();
