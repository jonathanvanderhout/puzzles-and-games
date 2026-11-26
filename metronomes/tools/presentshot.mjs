// Presentation mode: title card, mid-run, and the "In sync" moment. node tools/presentshot.mjs [port]
import pw from 'playwright';
const {chromium} = pw;
import { OUT } from '../tests/out.mjs';
const b = await chromium.launch({channel:'chrome'});
const ctx = await b.newContext({viewport:{width:1920, height:1080}, colorScheme:'dark'});
const p = await ctx.newPage(); const errs=[]; p.on('pageerror', e=>errs.push(String(e)));
await p.goto(`http://localhost:${process.argv[2]|| process.env.PORT || 5192}/`); await p.click('#startBtn').catch(()=>{}); /*__startCard*/
await p.keyboard.press('KeyP'); await p.waitForTimeout(1200);
await p.screenshot({path:`${OUT}/pr-title.png`});
await p.waitForTimeout(6000); await p.screenshot({path:`${OUT}/pr-run.png`});
// catch the sync moment: poll the agreement from the sim's history via the canvas text isn't possible,
// so read the hidden bar's value
for(let i=0;i<120;i++){ const r = parseFloat(await p.evaluate(()=>sR.textContent)); if(r > 0.95) break; await p.waitForTimeout(500); }
await p.waitForTimeout(3200); await p.screenshot({path:`${OUT}/pr-sync.png`});
console.log('t', await p.evaluate(()=>sTime.textContent), 'errors', errs);
await b.close();
