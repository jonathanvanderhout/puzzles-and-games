// Pause, drag metronome 3's weight out of step, play, watch it come back.
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from './out.mjs';
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
const b = await chromium.launch({channel:'chrome'});
const ctx = await b.newContext({viewport:{width:1600, height:900}, colorScheme:'dark'});
const p = await ctx.newPage(); const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
const set=(label,v)=>p.evaluate(([label,v])=>{ const f=[...document.querySelectorAll('.field')].find(f=>f.querySelector('.field-label')?.textContent.startsWith(label)); const i=f.querySelector('input'); i.value=v; i.dispatchEvent(new Event('input')); },[label,v]);
await set('Speed', 8);
for(let i=0;i<60;i++){ if(parseFloat(await p.evaluate(()=>sR.textContent)) > 0.97) break; await p.waitForTimeout(500); }
await set('Speed', 1); await p.waitForTimeout(1500);
console.log('locked:', await p.evaluate(()=>sR.textContent), await p.evaluate(()=>sTime.textContent));
await p.keyboard.press('Space'); await p.waitForTimeout(300);
// find metronome 3's weight on screen via the hit list the renderer exposes to main (read it through a pointer probe)
const box = await p.locator('#c').boundingBox();
// probe the canvas for a grabbable point: sweep the area above the middle case
let target = null;
for(let y = box.y + 300; y < box.y + 700 && !target; y += 6)
  for(let x = box.x + box.width*0.5 - 120; x < box.x + box.width*0.5 + 120 && !target; x += 6){
    await p.mouse.move(x, y);
    if(await p.evaluate(()=>document.getElementById('c').style.cursor) === 'grab') target = [x, y];
  }
check('found a weight to grab', !!target);
if(!target){ await b.close(); process.exit(1); }
await p.screenshot({path:`${OUT}/drag-hover.png`});
await p.mouse.down(); await p.mouse.move(target[0] - 140, target[1] + 40, {steps:8}); await p.mouse.up();
await p.waitForTimeout(300);
await p.screenshot({path:`${OUT}/drag-posed.png`});
console.log('after drag (paused):', await p.evaluate(()=>sR.textContent));
await p.keyboard.press('Space');
for(const t of [1, 4, 10, 20]){ await p.waitForTimeout(t === 1 ? 1000 : (t - (t===4?1:t===10?4:10))*1000); console.log(`  ${t} s after play: in step ${await p.evaluate(()=>sR.textContent)}`); }
await p.screenshot({path:`${OUT}/drag-after.png`});
const rEnd = parseFloat(await p.evaluate(()=>sR.textContent));
check('pulled back into step after 20 s', rEnd >= 0.9, `r=${rEnd}`);
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
