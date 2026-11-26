// Tablets (iPad mini etc.): node tests/tablet.mjs [port]
import pw from 'playwright';
import { OUT } from './out.mjs';
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
const port = process.argv[2] || process.env.PORT || 5192;
const b = await pw.chromium.launch({channel:'chrome'});
for(const [name, w, h] of [['mini-portrait', 768, 1024], ['mini-landscape', 1024, 768], ['ipad-portrait', 820, 1180], ['ipad-landscape', 1180, 820]]){
  const ctx = await b.newContext({viewport:{width:w, height:h}, deviceScaleFactor:2, isMobile:true, hasTouch:true, colorScheme:'dark'});
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`http://localhost:${port}/`); await p.tap('#startBtn'); await p.waitForTimeout(1500);
  await p.screenshot({path:`${OUT}/tab-${name}.png`});
  // anything clipped: buttons whose right edge is past their container's, or past the window
  const cut = await p.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.offsetParent).map(b => {
    const r = b.getBoundingClientRect(), pr = b.parentElement.getBoundingClientRect();
    return {t: b.textContent.trim().slice(0, 20), r: Math.round(r.right), lim: Math.round(Math.min(innerWidth, pr.right)), w: b.scrollWidth > b.clientWidth + 1};
  }).filter(x => x.r > x.lim + 1 || x.w));
  check(`${name}: no clipped buttons, no errors`, cut.length === 0 && errs.length === 0, JSON.stringify(cut) + errs.join(' | '));
  await ctx.close();
}
await b.close();
