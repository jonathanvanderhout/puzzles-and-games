// Click a metronome / a can for its card; empty space closes it. Present mode
// restarts and holds still before starting. node tests/inspect.mjs [port]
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
  const cv = await p.locator('canvas').first().boundingBox();
  const st = () => p.evaluate(() => window.__pick());
  let s = await st();
  const mb = s.geo.metBoxes[1];
  await p.mouse.click(cv.x + mb.px, cv.y + mb.py - mb.h*0.3); await p.waitForTimeout(400);
  s = await st(); check(`${name}: metronome card`, s.selected?.type === 'met' && s.selected.i === 1, JSON.stringify(s.selected));
  await p.screenshot({path:`${OUT}/inspect-${name}-met.png`});
  const c = s.geo.canHits[1];
  await p.mouse.click(cv.x + c.x, cv.y + c.y); await p.waitForTimeout(400);
  s = await st(); check(`${name}: can card`, s.selected?.type === 'can', JSON.stringify(s.selected));
  await p.screenshot({path:`${OUT}/inspect-${name}-can.png`});
  await p.mouse.click(cv.x + cv.width/2, cv.y + 40 + (name === 'phone' ? 330 : 220)); await p.waitForTimeout(300);
  s = await st(); check(`${name}: empty space closes it`, s.selected === null, JSON.stringify(s.selected));
  if(name === 'desktop'){
    // present mode: restarts, holds ~5.4 s, then runs
    await p.waitForTimeout(1500);
    const before = (await st()).t;
    await p.keyboard.press('p'); await p.waitForTimeout(600);
    const t1 = (await st()).t; await p.waitForTimeout(3000); const t2 = (await st()).t;
    check('present: restarted and holding', before > 1 && t1 === 0 && t2 === 0, `${before.toFixed(1)} → ${t1} → ${t2}`);
    await p.screenshot({path:`${OUT}/inspect-present-hold.png`});
    await p.waitForTimeout(3500); const t3 = (await st()).t;
    check('present: then it runs', t3 > 0, `t=${t3.toFixed(2)}`);
  }
}
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
