// Snap a rod, throw the piece at the end metronome hard, watch the board roll off and crash.
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
const ctx = await b.newContext({viewport:{width:1600, height:900}, colorScheme:'dark'});
const p = await ctx.newPage(); const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.addInitScript(()=>{ window.__starts = 0; const st=AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start=function(...a){ __starts++; return st.apply(this,a); }; });
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
await p.mouse.click(300, 300); await p.waitForTimeout(2500);
await p.keyboard.press('Space'); await p.waitForTimeout(300);
const box = await p.locator('#c').boundingBox();
let target = null;
for(let y = box.y + 300; y < box.y + 650 && !target; y += 5)
  for(let x = box.x + box.width*0.5 - 130; x < box.x + box.width*0.5 + 130 && !target; x += 5){
    await p.mouse.move(x, y); if(await p.evaluate(()=>document.getElementById('c').style.cursor) === 'grab') target = [x, y];
  }
await p.mouse.down();
const piv = [target[0], target[1] + 80], at = d => [piv[0] - Math.sin(d*Math.PI/180)*95, piv[1] - Math.cos(d*Math.PI/180)*95];
for(let d = 0; d <= 100; d += 4){ await p.mouse.move(...at(d)); await p.waitForTimeout(20); }
// wind up off to the right at case height, then fling it hard left into the rightmost case
const caseY = piv[1] + 10;
await p.mouse.move(box.x + box.width - 10, caseY, {steps:12});
await p.waitForTimeout(150);
await p.mouse.move(box.x + box.width - 90, caseY, {steps:3});
await p.mouse.up();
for(let i=0;i<24;i++){ await p.waitForTimeout(250); if(i===8) await p.screenshot({path:`${OUT}/timber-1.png`}); }
await p.screenshot({path:`${OUT}/timber-2.png`});
console.log('caption state:', await p.evaluate(()=>sTime.textContent), 'sounds', await p.evaluate(()=>__starts), 'errors', errs);
await b.close();
