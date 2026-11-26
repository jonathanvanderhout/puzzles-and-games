// UI smoke test: pause/restart, keyboard on focused buttons, sound scheduling.
// node tests/ui.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
const port = process.argv[2] || process.env.PORT || 5192;
const b = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
const p = await b.newPage({viewport:{width:1300, height:800}});
const errs = []; p.on('pageerror', e=>errs.push(String(e)));
// count ticks handed to the audio graph + track the loudest sample in any tick voice
await p.addInitScript(()=>{
  window.__ticks = 0; window.__peak = 0;
  const st = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(...a){
    if(this.buffer && this.buffer.duration < 0.2){ window.__ticks++; const d=this.buffer.getChannelData(0); for(let i=0;i<d.length;i++) window.__peak=Math.max(window.__peak,Math.abs(d[i])); }
    return st.apply(this, a);
  };
});
await p.goto(`http://localhost:${port}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
const T = () => p.evaluate(()=>parseFloat(sTime.textContent));
const check = (name, ok, extra='') => console.log(`${ok?'PASS':'FAIL'} ${name} ${extra}`);
await p.mouse.click(400, 300);            // a gesture: unlocks audio
await p.waitForTimeout(3000);
const sound = await p.evaluate(()=>[soundBtn.textContent, __ticks, __peak]);
check('sound plays after a click', sound[1] > 5, JSON.stringify(sound));
await p.click('#pauseBtn'); const a = await T(); await p.waitForTimeout(1200);
check('pause freezes', await T() === a);
await p.click('#restartBtn'); await p.waitForTimeout(1500);
check('restart while paused runs again', await T() >= 1, `t=${await T()} btn=${await p.textContent('#pauseBtn')}`);
// Space with the pause button focused (old bug: double toggle)
await p.focus('#pauseBtn'); await p.keyboard.press('Space'); const b1 = await T(); await p.waitForTimeout(1200);
check('space pauses even with a button focused', await T() === b1);
await p.keyboard.press('Space'); await p.waitForTimeout(1200);
check('space resumes', await T() > b1);
await p.keyboard.press('KeyR'); await p.waitForTimeout(500);
check('R restarts', await T() <= 1);
await p.click('#soundBtn'); await p.waitForTimeout(100);
const n0 = await p.evaluate(()=>__ticks); await p.waitForTimeout(1500);
check('sound button mutes', await p.evaluate(()=>__ticks) === n0, await p.textContent('#soundBtn'));
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
