import { chromium } from 'playwright';
const b=await chromium.launch({headless:true});const p=await b.newPage({viewport:{width:1080,height:1350}});
await p.goto('http://127.0.0.1:8853/index.html',{waitUntil:'networkidle'});await p.evaluate(()=>document.fonts.ready);
console.log(await p.evaluate(()=>{const h=document.querySelector('h1');const b=h.getBoundingClientRect();return JSON.stringify({h1r:Math.round(b.right),h1b:Math.round(b.bottom),over:h.scrollWidth>h.clientWidth,accL:Math.round(document.querySelector('.vaccent').getBoundingClientRect().left)})}));
await b.close();
