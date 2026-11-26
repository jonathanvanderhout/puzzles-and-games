// The easter egg, end to end: strain → warning → snap → hold → throw → fall → land.
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from './out.mjs';
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
const b = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
const ctx = await b.newContext({viewport:{width:1600, height:900}, colorScheme:'dark'});
const p = await ctx.newPage(); const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.addInitScript(()=>{ window.__snd = {snap:0, short:0}; const st=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...a){ if(this.buffer){ if(this.buffer.duration > 0.4) __snd.snap++; else __snd.short++; } return st.apply(this,a); }; });
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
await p.mouse.click(300, 300);                       // a gesture, for audio
await p.waitForTimeout(3000);
await p.keyboard.press('Space'); await p.waitForTimeout(300);
const box = await p.locator('#c').boundingBox();
let target = null;
for(let y = box.y + 300; y < box.y + 650 && !target; y += 5)
  for(let x = box.x + box.width*0.5 - 130; x < box.x + box.width*0.5 + 130 && !target; x += 5){
    await p.mouse.move(x, y); if(await p.evaluate(()=>document.getElementById('c').style.cursor) === 'grab') target = [x, y];
  }
check('found a weight to grab', !!target);
if(!target){ await b.close(); process.exit(1); }
// the pivot is ~below the weight; pull the weight around to the left, past the stop
await p.mouse.down();
const piv = [target[0], target[1] + 80];
const at = deg => [piv[0] - Math.sin(deg*Math.PI/180)*95, piv[1] - Math.cos(deg*Math.PI/180)*95];
for(let d = 0; d <= 82; d += 4){ await p.mouse.move(...at(d)); await p.waitForTimeout(30); }
await p.waitForTimeout(200); await p.screenshot({path:`${OUT}/egg-strain.png`});
check('bent past the stop: creaks, no snap yet', await p.evaluate(()=>__snd.snap) === 0);
for(let d = 82; d <= 100; d += 3){ await p.mouse.move(...at(d)); await p.waitForTimeout(30); }
await p.waitForTimeout(200);
check('pulled further: it snaps, once', await p.evaluate(()=>__snd.snap) === 1);
// carry it up and to the right, then throw
await p.mouse.move(piv[0] + 60, piv[1] - 260, {steps:10});
await p.screenshot({path:`${OUT}/egg-held.png`});
await p.mouse.move(piv[0] + 140, piv[1] - 300, {steps:3});
await p.mouse.up();
await p.waitForTimeout(450); await p.screenshot({path:`${OUT}/egg-falling.png`});
await p.waitForTimeout(3500); await p.screenshot({path:`${OUT}/egg-landed.png`});
check('thrown: the sim runs again', (await p.textContent('#pauseBtn')) === 'Pause');
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
