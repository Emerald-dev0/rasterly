import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true });
const p = await b.newPage({ viewport: { width: 1080, height: 1350 } });
await p.goto('http://127.0.0.1:8851/index.html', { waitUntil: 'networkidle' });
await p.evaluate(() => document.fonts.ready);
const r = await p.evaluate(() => {
  const box = (s) => { const e=document.querySelector(s); if(!e) return null; const b=e.getBoundingClientRect(); return {l:Math.round(b.left),t:Math.round(b.top),r:Math.round(b.right),b:Math.round(b.bottom),w:Math.round(b.width),h:Math.round(b.height)}; };
  const h1 = document.querySelector('h1');
  return {
    fonts: {
      anton: document.fonts.check('16px Anton'),
      archivo: document.fonts.check('16px Archivo'),
      mono: document.fonts.check('16px "JetBrains Mono"'),
      h1family: getComputedStyle(h1).fontFamily,
    },
    h1: box('h1'), sub: box('.sub'), disc: box('.disc'), band: box('.band'),
    kicker: box('.kicker'), header: box('header'),
    h1overflow: h1.scrollWidth > h1.clientWidth,
    docScrollW: document.documentElement.scrollWidth,
    artboardW: document.querySelector('.artboard').getBoundingClientRect().width,
    subOverflow: (()=>{const e=document.querySelector('.sub'); return e.scrollHeight>e.clientHeight;})(),
  };
});
console.log(JSON.stringify(r, null, 2));
await b.close();
