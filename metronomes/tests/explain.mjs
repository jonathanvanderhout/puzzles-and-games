// Click each canvas readout: its explanation opens. node tests/explain.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from './out.mjs';
const port = process.argv[2] || process.env.PORT || 5192, url = `http://localhost:${port}/`;
const b = await chromium.launch({channel:'chrome'});
const errs = []; const check = (n, ok, x='') => console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`);
for(const [name, opts] of [['desktop', {viewport:{width:1600, height:900}}],
                           ['phone', {viewport:{width:390, height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2}]]){
  const p = await (await b.newContext(opts)).newPage(); p.on('pageerror', e=>errs.push(String(e)));
  await p.goto(url); await p.waitForTimeout(1000); await p.click('#startBtn'); await p.waitForTimeout(2500);
  await p.screenshot({path:`${OUT}/explain-${name}.png`});
  // the canvas's own list of click spots (draw.js pushes them every frame)
  const spots = await p.evaluate(() => new Promise(res => requestAnimationFrame(() => res(window.__infoSpots?.() ?? null))));
  check(`${name}: four spots`, spots && spots.length === 4, JSON.stringify(spots?.map(s=>s.key)));
  for(const s of spots ?? []){
    const box = await p.locator('canvas').first().boundingBox();
    await p.mouse.click(box.x + s.x + s.w/2, box.y + s.y + Math.min(s.h/2, 20));
    await p.waitForTimeout(250);
    const h = await p.evaluate(() => explain.open ? explainBody.querySelector('h2').textContent : null);
    check(`${name}: ${s.key} opens`, !!h, h);
    if(s.key === 'dial') await p.screenshot({path:`${OUT}/explain-${name}-dial.png`});
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
  }
}
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
